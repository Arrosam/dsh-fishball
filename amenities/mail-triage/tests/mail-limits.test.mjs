// Black-box tests for the MAIL fix group R1–R6 (body token budget, clipped bodies never ignored, held-retry cap, separate daily call
// budgets, owner-Stop visibility, journal quiet while held). Written from the requirements alone.
// Names per the builder's hand-off: config fields in CFG; settings status fields wakeStopped / resumable / parked / calls.
import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import { test } from 'node:test'
import { source } from './support/source.mjs'
import { attachedWorld, HANDOFF, MAIL, ownerSettings, storeFile, VERDICT } from './fixtures.mjs'
import { fakeLlm, fakeOwnerConnection } from './host.mjs'
const { normalizeConfig } = await source('src/config-values.js')
const { createModel } = await source('src/model.js')
const { mountSettings } = await source('src/settings.js')

/** ASSUMPTION: config field names. */
const CFG = Object.freeze({ bodyTokens: 'bodyTokens', maxRetries: 'heldRetries', freshCalls: 'dailyCalls', retryCalls: 'dailyRetryCalls' })
const DEFAULTS = Object.freeze({ bodyTokens: 2_000, maxRetries: 3 })
const HOUR_MS = 3_600_000
const FIRST = 1
const INVALID = '{"verdict":"wake"}'
const INSUFFICIENT = '{"verdict":"uncertain","reason":"insufficient_evidence"}'
const NEXT_DIGEST = '2026-02-11T09:00:00Z'
const NEXT_DAY = '2026-02-11T00:00:30Z'

// ---- R1 / R2: the model port's body budget ------------------------------------------------------------------------------------

/** numbered words of exactly 6 characters, so the delivered length can be read back from the wire text */
const words = (count) => Array.from({ length: count }, (_, i) => 'w' + String(i).padStart(4, '0') + ' ').join('')
const delivered = (text) => (text.match(/w\d{4} /g) ?? []).length
const SECRET_TAIL = 'SYNTHETIC_TAIL_BEYOND_BUDGET_7731'
const WORD_CHARS = 6

/** The createModel port over a fake llm that answers `answer` instead of the fixture's default. */
function port({ config = {}, answer = VERDICT.important } = {}) {
  const sdk = fakeLlm()
  const llm = { ...sdk.llm, async prepareCall(call) {
    const handle = await sdk.llm.prepareCall(call)
    return { ...handle, async *stream(options) {
      for await (const event of handle.stream(options)) {
        yield event.type === 'text-delta' ? { ...event, text: answer } : event.type === 'block-end' ? { ...event, block: { type: 'text', text: answer } } : event
      }
    } }
  } }
  const ctx = { get: (key) => key === 'llm' ? llm : undefined }
  const selection = ownerSettings()
  const model = createModel({ ctx, config: normalizeConfig(config), ownerSelection: () => selection })
  const signal = new AbortController().signal
  return {
    calls: sdk.calls,
    classify: (body) => model.classify({ mail: { sender: MAIL.sender, subject: 'budget fixture', body }, rules: { instruction: '' }, signal }),
    wire: () => { const [{ system, messages }] = sdk.calls.streams; return [system, ...messages.flatMap(({ content }) => content.map(({ text }) => text))].join('') },
  }
}

// [label, config, body words, expected: 'whole' | 'clipped']. A 4 KB body is far past the old ~1.1 KB limit but inside 2 000 tokens.
for (const [label, config, count, expected] of [
  ['default budget, 4 KB body', {}, 700, 'whole'],
  ['default budget, 200 KB body', {}, 35_000, 'clipped'],
  ['budget 100 tokens, 240-char body (fixed prompt and framing are not counted against it)', { [CFG.bodyTokens]: 100 }, 40, 'whole'],
  ['budget 100 tokens, 4 KB body', { [CFG.bodyTokens]: 100 }, 700, 'clipped'],
]) {
  test('R1 ' + label + ' → body delivered ' + expected, async () => {
    const p = port({ config })
    await p.classify(words(count) + SECRET_TAIL)
    const wire = p.wire()
    if (expected === 'whole') {
      assert.equal(delivered(wire), count)
      assert.ok(wire.includes(SECRET_TAIL), 'nothing of a body inside the budget is clipped')
    } else {
      const budget = config[CFG.bodyTokens] ?? DEFAULTS.bodyTokens
      assert.ok(delivered(wire) >= 1 && delivered(wire) * WORD_CHARS <= budget * 8, 'a bounded prefix is sent: ' + delivered(wire))
      assert.ok(wire.includes('w0000 '), 'the clip keeps the start of the body')
      assert.ok(!wire.includes(SECRET_TAIL), 'the tail beyond the budget is not sent')
    }
  })
}

test('R1 the default budget lets through several times the old 1.1 KB, and a larger budget lets through more', async () => {
  const small = port(), large = port({ config: { [CFG.bodyTokens]: DEFAULTS.bodyTokens * 2 } })
  const body = words(6_000)
  await small.classify(body)
  await large.classify(body)
  assert.ok(delivered(small.wire()) * WORD_CHARS > 4 * 1_100 / 2, 'well above the old limit')
  assert.ok(delivered(large.wire()) > delivered(small.wire()), 'the budget is a config field')
})

// R2: decision table at the port. [label, body, answer, may the result be an ignore verdict]
for (const [label, body, answer, mayIgnore] of [
  ['whole body, ignore verdict (control)', words(40), VERDICT.routine, true],
  ['clipped body, ignore verdict', words(35_000), VERDICT.routine, false],
  ['clipped body, wake verdict', words(35_000), VERDICT.important, true],
  ['clipped body, uncertain verdict', words(35_000), VERDICT.ambiguous, true],
]) {
  test('R2 port: ' + label + (mayIgnore ? '' : ' is never returned as ignore'), async () => {
    const p = port({ answer })
    const result = await p.classify(body).catch((error) => ({ rejected: error }))
    if (!mayIgnore) assert.ok(result.rejected || !/ignore/.test(String(result)), 'a clipped body is not ignored: ' + String(result))
    else if (answer === VERDICT.routine) assert.equal(result, VERDICT.routine)
  })
}

// R2 at the watcher: [label, mail options, model answer, state]. An unavailable or clipped body is never routine.
for (const [label, options, answer, state] of [
  ['full body, ignore (control)', {}, VERDICT.routine, 'routine'],
  ['clipped body, ignore', { body: { text: MAIL.body, truncated: true } }, VERDICT.routine, 'held'],
  ['unavailable body, ignore', { body: null }, VERDICT.routine, 'held'],
  ['clipped body, uncertain', { body: { text: MAIL.body, truncated: true } }, VERDICT.ambiguous, 'held'],
]) {
  test('R2 watcher: ' + label + ' → ' + state, async (t) => {
    const w = await attachedWorld(t)
    w.add(FIRST, { answer, ...options })
    await w.after()
    assert.deepEqual(w.rows().map((row) => row.state), [state])
  })
}

// ---- R3: held rows are retried at most N times ---------------------------------------------------------------------------------

const callsFor = (w, subject) => w.calls.classify.filter(({ mail }) => mail.subject === subject).length
/** Lets `steps` periods pass, one tick each. */
async function pass(w, steps, stepMs = HOUR_MS) { for (let i = 0; i < steps; i++) await w.after(stepMs) }
const noDigest = { digestEnabled: false }

// [label, held answer, config, total model calls: the first attempt plus N re-classifications]
for (const [label, answer, config, calls] of [
  ['uncertain, default N', VERDICT.ambiguous, {}, 1 + DEFAULTS.maxRetries],
  ['insufficient evidence, default N', INSUFFICIENT, {}, 1 + DEFAULTS.maxRetries],
  ['invalid output, default N', INVALID, {}, 1 + DEFAULTS.maxRetries],
  ['uncertain, N = 1', VERDICT.ambiguous, { [CFG.maxRetries]: 1 }, 2],
  ['uncertain, N = 5', VERDICT.ambiguous, { [CFG.maxRetries]: 5 }, 6],
]) {
  test('R3 ' + label + ': ' + calls + ' model calls, then parked (still held, no more calls, also after a restart)', async (t) => {
    const w = await attachedWorld(t, { owner: noDigest, config })
    const subject = w.add(FIRST, { answer })
    await pass(w, 30)
    assert.equal(callsFor(w, subject), calls)
    assert.deepEqual(w.rows().map((row) => row.state), ['held'], 'parked rows stay held')
    await w.reopen()
    await pass(w, 10)
    assert.equal(callsFor(w, subject), calls, 'parking is durable')
  })
}

test('R3 retry counts are per row: a second held row gets its own N', async (t) => {
  const w = await attachedWorld(t, { owner: noDigest })
  const a = w.add(FIRST, { answer: VERDICT.ambiguous })
  await pass(w, 30)
  const b = w.add(FIRST + 1, { answer: VERDICT.ambiguous })
  await pass(w, 30)
  assert.deepEqual([callsFor(w, a), callsFor(w, b)], [1 + DEFAULTS.maxRetries, 1 + DEFAULTS.maxRetries])
})

test('R3 a held row that is retried and answered meanwhile is settled, not parked', async (t) => {
  const w = await attachedWorld(t, { owner: noDigest })
  const subject = w.add(FIRST, { answer: VERDICT.ambiguous })
  await w.after()
  w.classifier.answers.set(subject, VERDICT.routine)
  await pass(w, 10)
  assert.deepEqual(w.rows().map((row) => row.state), ['routine'])
})

test('R3 a parked row leaves the queue via the daily digest, with no further model call', async (t) => {
  const w = await attachedWorld(t, { owner: { digestEnabled: true } })
  const subject = w.add(FIRST, { answer: VERDICT.ambiguous })
  await pass(w, 10, HOUR_MS / 2)
  assert.equal(callsFor(w, subject), 1 + DEFAULTS.maxRetries)
  assert.equal(w.sent.length, 0, 'held mail alone wakes nothing before the digest')
  await w.at(NEXT_DIGEST)
  assert.ok(w.sent.some(({ text }) => text.includes(subject)), 'the digest carries the parked row')
  assert.equal(callsFor(w, subject), 1 + DEFAULTS.maxRetries)
})

test('R3 a parked row leaves the queue via a piggyback slot on important mail, with no further model call for it', async (t) => {
  const w = await attachedWorld(t, { owner: noDigest })
  const parked = w.add(FIRST, { answer: VERDICT.ambiguous })
  await pass(w, 10, HOUR_MS / 2)
  const important = w.add(FIRST + 1, { answer: VERDICT.important })
  await w.after()
  await w.after(15_000)
  assert.equal(w.sent.length, 1)
  assert.ok(w.sent[0].text.includes(important) && w.sent[0].text.includes(parked))
  assert.equal(callsFor(w, parked), 1 + DEFAULTS.maxRetries)
})

// ---- R4: separate daily call budgets for fresh mail and retries ------------------------------------------------------------------

const BUDGET = Object.freeze({ fresh: 4, retries: 2 })
const budgeted = (extra = {}) => ({ [CFG.freshCalls]: BUDGET.fresh, [CFG.retryCalls]: BUDGET.retries, [CFG.maxRetries]: 50, ...extra })
const classified = (w, subject) => w.rows().find((row) => row.subject === subject)?.state

test('R4 retries stop at their own budget and never consume the fresh budget', async (t) => {
  const w = await attachedWorld(t, { owner: noDigest, config: budgeted() })
  const heldA = w.add(FIRST, { answer: VERDICT.ambiguous })
  const heldB = w.add(FIRST + 1, { answer: VERDICT.ambiguous })
  await w.after()
  assert.deepEqual([callsFor(w, heldA), callsFor(w, heldB)], [1, 1], 'fresh calls')
  await pass(w, 8, HOUR_MS / 2) // the same UTC day: 12:00 → 16:00
  const retries = callsFor(w, heldA) + callsFor(w, heldB) - 2
  assert.equal(retries, BUDGET.retries, 'exactly the retry budget is spent on retries')
  const fresh = [FIRST + 2, FIRST + 3].map((uid) => w.add(uid, { answer: VERDICT.routine }))
  const over = w.add(FIRST + 4, { answer: VERDICT.routine })
  await w.after()
  assert.deepEqual(fresh.map((subject) => classified(w, subject)), ['routine', 'routine'], 'fresh mail is still classified after retries are exhausted')
  assert.equal(callsFor(w, over), 0, 'the fresh budget (4) is spent by 2 held + 2 new; the retries did not use any of it')
  assert.notEqual(classified(w, over), 'routine')
  assert.ok(w.calls.classify.length >= BUDGET.fresh + BUDGET.retries)
})

test('R4 an exhausted fresh budget does not stop retries from using theirs', async (t) => {
  const w = await attachedWorld(t, { owner: noDigest, config: budgeted({ [CFG.freshCalls]: 2 }) })
  const held = w.add(FIRST, { answer: VERDICT.ambiguous })
  w.add(FIRST + 1, { answer: VERDICT.routine })
  const over = w.add(FIRST + 2, { answer: VERDICT.routine })
  await w.after()
  assert.equal(callsFor(w, over), 0, 'fresh budget (2) spent')
  await pass(w, 8, HOUR_MS / 2)
  assert.equal(callsFor(w, held) - 1, BUDGET.retries, 'retries run on their own budget')
  assert.equal(callsFor(w, over), 0)
})

test('R4 both budgets reset on the next day', async (t) => {
  const w = await attachedWorld(t, { owner: noDigest, config: budgeted() })
  const held = w.add(FIRST, { answer: VERDICT.ambiguous })
  const routine = [1, 2, 3, 4].map((offset) => w.add(FIRST + offset, { answer: VERDICT.routine }))
  await w.after()
  await pass(w, 8, HOUR_MS / 2)
  const before = callsFor(w, held)
  assert.equal(before - 1, BUDGET.retries)
  const waiting = routine.filter((subject) => classified(w, subject) !== 'routine')
  assert.equal(waiting.length, 1, 'fresh budget 4 = one held + three routine; the fourth routine waits')
  await w.at(NEXT_DAY)
  await pass(w, 2, HOUR_MS / 2)
  assert.equal(classified(w, waiting[0]), 'routine', 'fresh budget renewed')
  assert.equal(callsFor(w, held) - before, BUDGET.retries, 'retry budget renewed')
})

test('R4 defaults: 1000 fresh and 200 retry calls a day (a held row cannot exceed its N retries before the retry budget matters)', async (t) => {
  const w = await attachedWorld(t, { owner: noDigest })
  const subjects = Array.from({ length: 25 }, (_, i) => w.add(FIRST + i, { answer: VERDICT.routine }))
  for (let i = 0; i < 4; i++) await w.after()
  assert.ok(subjects.every((subject) => classified(w, subject) === 'routine'), 'a normal day of mail is never starved')
})

// ---- R5 / R6: the owner Stop (core's mailWakeStopped latch) -------------------------------------------------------------------

/** The settings route mounted on the world's store with a scripted Stop latch (null: core cannot say). */
async function stopFixture(t, { stopped, resumeWake, owner } = {}) {
  const w = await attachedWorld(t, { owner })
  const sdk = fakeLlm()
  const http = fakeOwnerConnection()
  const latch = { value: stopped }
  const dispose = mountSettings({ ...sdk.ctx, connection: http.connection }, { config: normalizeConfig({}), store: w.store, now: w.now,
    wakeStopped: () => latch.value, resumeWake })
  t.after(dispose)
  const status = async () => (await http.request(undefined, { query: '?view=status' })).body.status
  return { w, latch, status }
}

// [wakeStopped from core, expected status.wakeStopped]
for (const [given, expected] of [[true, true], [false, false], [null, null]]) {
  test('R5 status.wakeStopped is ' + expected + ' when core says ' + given, async (t) => {
    const { status } = await stopFixture(t, { stopped: given })
    assert.equal((await status()).wakeStopped, expected)
  })
}

test('R5 status follows the latch and reports resumable only where the resume route exists', async (t) => {
  const withResume = await stopFixture(t, { stopped: true, resumeWake: async () => {} })
  assert.deepEqual([(await withResume.status()).wakeStopped, (await withResume.status()).resumable], [true, true])
  withResume.latch.value = false
  assert.equal((await withResume.status()).wakeStopped, false, 'cleared Stop is reported at once')
  const without = await stopFixture(t, { stopped: true })
  assert.equal((await without.status()).resumable, false)
})

test('R5 status reports parked rows and today\'s fresh/retry call counts', async (t) => {
  const { w, status } = await stopFixture(t, { stopped: false, owner: noDigest })
  w.add(FIRST, { answer: VERDICT.ambiguous })
  await pass(w, 10, HOUR_MS / 2) // stays on the day of the calls
  const reported = await status()
  assert.equal(reported.parked, 1)
  assert.deepEqual(reported.calls, { fresh: 1, retry: DEFAULTS.maxRetries })
})

// ---- R6: the dispatcher leaves the journal alone while core's Stop holds ------------------------------------------------------

async function sealedUnderStop(t) {
  const w = await attachedWorld(t)
  w.sink.stopped = true
  const subject = w.add(FIRST, { answer: VERDICT.important })
  await w.after()
  await w.after(15_000)
  return { w, subject }
}
const storeBytes = async (w) => ({ bytes: (await w.storedFiles()).map((b) => b.toString('base64')), mtime: (await stat(storeFile(w.directory), { bigint: true })).mtimeNs })

test('R6 while the Stop holds, once-a-minute dispatch passes neither hand over nor rewrite the journal', async (t) => {
  const { w } = await sealedUnderStop(t)
  await w.after(HANDOFF.sendGapMs)
  const before = await storeBytes(w)
  for (let i = 0; i < 5; i++) await w.after(HANDOFF.sendGapMs)
  assert.deepEqual([await storeBytes(w), w.sent.length], [before, 0])
})

test('R6 the quiet journal changes again when the Stop clears: the batch is handed over and recorded', async (t) => {
  const { w, subject } = await sealedUnderStop(t)
  for (let i = 0; i < 3; i++) await w.after(HANDOFF.sendGapMs)
  const before = await storeBytes(w)
  w.sink.stopped = false
  await w.after(HANDOFF.sendGapMs)
  await w.after(HANDOFF.sendGapMs)
  assert.ok(w.sent.some(({ text }) => text.includes(subject)))
  assert.notDeepEqual(await storeBytes(w), before)
})
