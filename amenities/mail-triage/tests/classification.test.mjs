import assert from 'node:assert/strict'
import { execFile as execFileCallback } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { normalizeConfig } from '../src/config-values.js'
import { createModel } from '../src/model.js'
import { codedError, INTERVAL, MAIL, OTHER_MODEL, OTHER_PROVIDER, ownerSettings, PRIMARY, SECOND_MS, TIMEOUT, VERDICT, world } from './fixtures.mjs'
import { fakeLlm } from './host.mjs'
import { fakeDeadlines, observe, reached } from './support/deadlines.mjs'

const execFile = promisify(execFileCallback)
const STATUS_CLI = fileURLToPath(new URL('../status.js', import.meta.url))
const DEBOUNCE = 15_000
const CAP = Object.freeze({ senderBytes: 254, subjectCodePoints: 160, reasonCodePoints: 100, batchBytes: 8 * 1024 })
const FIRST = 1
const MISSING_ID = 'not-a-fixture-email-id'
const FREE_TEXT = 'SYNTHETIC_RAW_MODEL_OUTPUT_9471'
const UNSAFE_HEADER = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u

/** The documented operator lookup: node status.js DIR HOST PORT LOGIN INBOX [EMAIL_ID]. */
async function statusLookup(directory, id) {
  const { host, port, user, mailbox } = MAIL.binding
  const { stdout } = await execFile(process.execPath, [STATUS_CLI, directory, host, String(port), user, mailbox, id])
  return JSON.parse(stdout)
}

const VERDICTS = Object.freeze([
  ['valid routine', VERDICT.routine, 'routine'],
  ['valid important', VERDICT.important, 'eligible'],
  ['valid rule match', VERDICT.match, 'eligible'],
  ['valid both', VERDICT.both, 'eligible'],
  ['valid ambiguous', VERDICT.ambiguous, 'held'],
  ['valid insufficient evidence', '{"verdict":"uncertain","reason":"insufficient_evidence"}', 'held'],
  ['wrong reason for verdict', '{"verdict":"wake","reason":"routine"}', 'held'],
  ['unknown verdict', '{"verdict":"defer","reason":"ambiguous"}', 'held'],
  ['free-text reason', JSON.stringify({ verdict: 'wake', reason: FREE_TEXT }), 'held'],
  ['unexpected action field', '{"verdict":"wake","reason":"important","action":"send"}', 'held'],
  ['duplicate verdict key', '{"verdict":"wake","verdict":"wake","reason":"important"}', 'held'],
  ['duplicate escaped reason key', '{"verdict":"wake","reason":"important","r\\u0065ason":"important"}', 'held'],
  ['JSON array wrapper', '[' + VERDICT.important + ']', 'held'],
  ['markdown wrapper', '\x60\x60\x60json\n' + VERDICT.important + '\n\x60\x60\x60', 'held'],
  ['trailing JSON object', VERDICT.important + VERDICT.routine, 'held'],
  ['incomplete JSON', VERDICT.important.slice(0, -1), 'held'],
  ['embedded raw control', '{"verdict":"wake","reason":"impor\u0000tant"}', 'held'],
])

test('strict verdict table: only exact known verdict/reason pairs settle; everything else is held', async (t) => {
  const w = await world(t)
  await w.tick()
  VERDICTS.forEach(([label, answer], offset) => w.add(FIRST + offset, { subject: label, answer }))
  await w.after()
  const classified = await w.tick() // A tick classifies at most ten; the rest follow on the next tick.
  assert.deepEqual(Object.fromEntries(w.rows().map(({ subject, state }) => [subject, state])),
    Object.fromEntries(VERDICTS.map(([label, , outcome]) => [label, outcome])))
  assert.deepEqual(classified.batches, [], 'not dispatched or sealed immediately')
  const [batch, ...others] = (await w.after(DEBOUNCE)).batches
  assert.deepEqual(others, [])
  assert.deepEqual(batch.entries.filter(({ held }) => !held).map(({ subject }) => subject).sort(),
    VERDICTS.filter(([, , outcome]) => outcome === 'eligible').map(([label]) => label).sort())
})

test('model outage continues discovery, holds work without fetching bodies, and opens no important batch', async (t) => {
  const w = await world(t)
  await w.tick()
  w.classifier.available = false
  w.add(FIRST)
  assert.equal((await w.after()).counts.held, 1)
  w.add(FIRST + 1)
  const b = await w.after()
  assert.equal(b.cursor.uid, FIRST + 1)
  assert.equal(b.counts.held, 2)
  assert.deepEqual([b.batches, w.calls.body, w.calls.classify], [[], [], []])
})

test('an expunged message and a truncated negative verdict are held, not ignored', async (t) => {
  const w = await world(t)
  await w.tick()
  w.add(FIRST, { body: null })
  w.add(FIRST + 1, { body: { text: MAIL.body, truncated: true }, answer: VERDICT.routine })
  const s = await w.after()
  assert.equal(s.counts.held, 2)
  assert.equal(s.counts.routine, 0)
  assert.deepEqual(s.batches, [])
})

test('model rate limit is held; mailbox progresses during cooldown with no extra model charge', async (t) => {
  const w = await world(t)
  await w.tick()
  w.add(FIRST, { answer: codedError('rate-limited', { retryAfterMs: INTERVAL.standard * 4 }) })
  const limited = await w.after()
  assert.equal(limited.counts.held, 1)
  assert.ok(limited.health.nextModelAt > w.now() + INTERVAL.standard)
  w.add(FIRST + 1)
  const scanned = await w.after()
  assert.equal(scanned.cursor.uid, FIRST + 1)
  assert.equal(scanned.counts.held, 2)
  assert.equal(w.calls.classify.length, 1)
  assert.equal(w.calls.body.length, 1)
  assert.deepEqual(scanned.batches, [])
  assert.doesNotMatch(JSON.stringify(scanned), /PRIVATE_SYNTHETIC_PROVIDER_DIAGNOSTIC/)
})

test('important batch piggybacks the oldest held mail; routine work is excluded', async (t) => {
  const w = await world(t)
  await w.tick()
  const old = w.add(FIRST, { answer: VERDICT.ambiguous })
  const invalid = w.add(FIRST + 1, { answer: '{"verdict":"wake"}' })
  w.add(FIRST + 2)
  assert.deepEqual((await w.after()).batches, [], 'held and routine alone cannot open an important batch')
  const important = w.add(FIRST + 3, { answer: VERDICT.important })
  await w.after()
  assert.deepEqual((await w.after(DEBOUNCE - 1)).batches, [], 'debounce is not yet due')
  const sealed = await w.after(1)
  assert.equal(sealed.batches.length, 1)
  const [batch] = sealed.batches
  assert.equal(batch.kind, 'important')
  assert.equal(batch.occurrence, null)
  assert.deepEqual(batch.entries.filter((e) => !e.held).map((e) => e.subject), [important])
  assert.deepEqual(batch.entries.filter((e) => e.held).map((e) => e.subject), [old, invalid])
  assert.equal(sealed.counts.recorded, 3)
  assert.equal(sealed.counts.routine, 1)
  await w.reopen()
  assert.deepEqual((await w.tick()).batches, [batch])
})

test('durable state, operator lookup and would-wake payload hold only capped sanitized headers; not body or raw model text', async (t) => {
  const w = await world(t)
  await w.tick()
  const sender = 'UNTRUSTED_DISPLAY_NAME_8423 <fixture@example.test>'
  const subject = 'Fixture heading\r\n\u202e\u2066\u0000' + '🐟'.repeat(CAP.subjectCodePoints * 2)
  w.classifier.defaultReply = VERDICT.important
  w.add(FIRST, { sender, subject })
  w.add(FIRST + 1, { answer: JSON.stringify({ verdict: 'wake', reason: FREE_TEXT }) })
  await w.after()
  assert.equal(w.calls.classify.length, 2, 'exercised classification with a fixture body')
  assert.ok(JSON.stringify(w.calls.classify[0].mail).includes(MAIL.body), 'body reached the synthetic triager')
  const [batch] = (await w.after(DEBOUNCE)).batches
  assert.equal(batch.entries.length, 2)
  const entry = batch.entries.find(({ held }) => !held)
  assert.equal(entry.sender, MAIL.sender, 'address only, not display name')
  assert.ok(entry.subject.startsWith('Fixture heading'))
  for (const row of batch.entries) {
    assert.ok(Buffer.byteLength(row.sender, 'utf8') <= CAP.senderBytes)
    assert.ok([...row.subject].length <= CAP.subjectCodePoints)
    assert.ok([...row.reason].length <= CAP.reasonCodePoints)
    assert.doesNotMatch(row.sender + row.subject + row.reason, UNSAFE_HEADER)
  }
  assert.ok(Buffer.byteLength(batch.text, 'utf8') <= CAP.batchBytes)
  await w.close()
  const lookup = await statusLookup(w.directory, entry.email_id)
  assert.deepEqual([lookup.uid, lookup.sender, lookup.subject], [FIRST, entry.sender, entry.subject])
  assert.deepEqual(await statusLookup(w.directory, MISSING_ID), { status: 'not-found' })
  const durable = await w.storedFiles()
  assert.ok(durable.some((bytes) => bytes.includes(Buffer.from(entry.email_id))), 'check actual persisted records')
  const visible = JSON.stringify({ batch, lookup })
  for (const sensitive of [MAIL.body, FREE_TEXT, subject, 'UNTRUSTED_DISPLAY_NAME_8423']) {
    assert.ok(!visible.includes(sensitive), 'excluded from notices and lookup')
    assert.ok(durable.every((bytes) => !bytes.includes(Buffer.from(sensitive))), 'excluded from durable storage')
  }
})

// The owner-selected route port: the saved route (and model timeout) are read for every call; no consent exists.
const SUBJECT = 'Synthetic triage port fixture'
const SECRET_TAIL = 'SYNTHETIC_OUTSIDE_EXCERPT'
const INPUT_BYTES = 2_048
const LARGE_BODY = MAIL.body + '🐟<"'.repeat(INPUT_BYTES) + SECRET_TAIL
const RETRY = 1_234
const MODEL_TIME = Object.freeze({ probeMs: 15_000, edgeMs: 1, savedSeconds: 45, configSeconds: 300, shortSeconds: 30, longerSeconds: 60 })
const PRIVACY_CODES = Object.freeze(['privacy-denied', 'route-unverified'])
const routeOf = ({ provider, model }) => ({ provider, model })
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** A call that ends only when its signal aborts, as an SDK stream does on cancellation. */
const untilAborted = (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))

/** The port over a fake DSH llm service. `saved`: changes to the ON owner settings; `config`: the row config. */
function ownerRoute({ saved = {}, config = {}, finish } = {}) {
  const sdk = fakeLlm({ finish })
  let selection = ownerSettings(saved)
  const model = createModel({ ctx: sdk.ctx, config: normalizeConfig(config), ownerSelection: () => selection })
  const signal = new AbortController().signal
  return {
    ...sdk,
    /** An owner Save as the port sees it: the next ownerSelection() snapshot. */
    change(changes) { selection = { ...selection, ...changes, revision: selection.revision + 1 } },
    available: () => model.available(signal),
    probe: () => model.probe(signal),
    classify: (body = MAIL.body) => model.classify({ mail: { sender: MAIL.sender, subject: SUBJECT, body }, rules: { instruction: '' }, signal }),
  }
}

/** Scripts every stream to answer after `answerMs` of fake time, or to stall until cancelled; `entered()` awaits the next stream. */
function streams(s, answerMs) {
  let entry = Promise.withResolvers()
  s.controls.onStream = (options) => {
    entry.resolve()
    return answerMs === undefined ? untilAborted(options.signal) : delay(answerMs)
  }
  return { async entered() { await entry.promise; entry = Promise.withResolvers() } }
}

test('TS-04 the saved route receives one bounded excerpt with no consent field anywhere', async () => {
  const s = ownerRoute()
  assert.equal(await s.available(), true)
  assert.deepEqual(s.calls.streams, [], 'a metadata probe contains no excerpts')
  assert.equal(await s.classify(LARGE_BODY), VERDICT.important)
  assert.deepEqual(s.calls.streams.map(routeOf), [PRIMARY])
  const [{ system, messages }] = s.calls.streams
  const wireText = [system, ...messages.flatMap(({ content }) => content.map(({ text }) => text))].join('')
  for (const expected of [MAIL.sender, SUBJECT, MAIL.body]) assert.ok(wireText.includes(expected), expected)
  assert.ok(!wireText.includes(SECRET_TAIL), 'clipping removes the unbounded remainder')
  assert.ok(Buffer.byteLength(wireText, 'utf8') <= INPUT_BYTES, 'budget counts UTF-8 and escaped characters')
  assert.ok(!wireText.includes('�'), 'clipping does not split a Unicode code point')
})

for (const [label, breakRoute] of [
  ['no longer advertised', (s) => s.controls.unavailable.add(PRIMARY.provider + '/' + PRIMARY.model)],
  ['unavailable during preparation', (s) => { s.controls.onPrepare = () => { throw new Error('Synthetic unavailable route') } }],
  ['different route returned by the SDK', (s) => { s.controls.onPrepare = (config) => ({ ...config, ...OTHER_PROVIDER }) }],
]) {
  test('an exact route ' + label + ' does not fall back to another available model', async () => {
    const s = ownerRoute()
    breakRoute(s)
    assert.equal(await s.available(), false)
    await assert.rejects(s.classify())
    assert.deepEqual(s.calls.streams, [])
    assert.ok(s.calls.prepares.every((route) => route.provider === PRIMARY.provider && route.model === PRIMARY.model))
  })
}

test('the port returns a typed throttle, not a partial valid verdict or diagnostic', async () => {
  const privateMessage = 'SYNTHETIC_PRIVATE_PROVIDER_MESSAGE'
  const s = ownerRoute({ finish: { kind: 'error', failure: { status: 429, code: 'HTTP_429', providerRetryAfterMs: RETRY, message: privateMessage } } })
  await assert.rejects(s.classify(), (error) => {
    assert.equal(error.code, 'rate-limited')
    assert.equal(error.retryAfterMs, RETRY)
    assert.ok(!error.message.includes(privateMessage))
    return true
  })
  assert.equal(s.calls.streams.length, 1, 'no retry inside a classification attempt')
})

// TT-06 / TT-09 / TT-10: one classification (prepare + stream) is bounded by saved ▸ row config ▸ 120 s (BVA: limit − 1 ms / limit).
// [id, saved modelTimeoutSeconds (undefined: absent), row config modelTimeoutSeconds, effective seconds]
for (const [id, saved, configured, seconds] of [
  ['TT-06 TT-09', undefined, undefined, TIMEOUT.defaultSeconds],
  ['TT-06', undefined, MODEL_TIME.configSeconds, MODEL_TIME.configSeconds],
  ['TT-06', MODEL_TIME.savedSeconds, undefined, MODEL_TIME.savedSeconds],
  ['TT-06', MODEL_TIME.savedSeconds, MODEL_TIME.configSeconds, MODEL_TIME.savedSeconds],
  ['TT-10', MODEL_TIME.shortSeconds, undefined, MODEL_TIME.shortSeconds],
]) {
  const limitMs = seconds * SECOND_MS
  const options = { saved: saved === undefined ? {} : { modelTimeoutSeconds: saved }, config: configured === undefined ? {} : { modelTimeoutSeconds: configured } }
  test(id + ' model limit with saved ' + (saved ?? 'absent') + ', row config ' + (configured ?? 'absent') + ' is ' + seconds +
    ' s: an answer at limit − 1 ms is returned; a stream still running at the limit is a typed timeout and the SDK call is cancelled', async (t) => {
    const clock = fakeDeadlines(t)
    const s = ownerRoute(options)
    const answered = streams(s, limitMs - MODEL_TIME.edgeMs)
    const call = observe(s.classify())
    await reached(answered.entered(), call)
    await clock.advance(limitMs - MODEL_TIME.edgeMs)
    assert.deepEqual([call.status, call.value], ['fulfilled', VERDICT.important])
    const stalled = streams(s)
    const late = observe(s.classify())
    await reached(stalled.entered(), late)
    await clock.advance(limitMs - MODEL_TIME.edgeMs)
    assert.equal(late.status, 'pending')
    await clock.advance(MODEL_TIME.edgeMs)
    assert.deepEqual([late.status, late.value?.code], ['rejected', 'timeout'])
    assert.equal(s.calls.streams.at(-1).signal.aborted, true)
  })
}

test('TT-14 the port reads the limit for every call: after a Save from 30 s to 60 s the next call times out at 60 s', async (t) => {
  const clock = fakeDeadlines(t)
  const s = ownerRoute({ saved: { modelTimeoutSeconds: MODEL_TIME.shortSeconds } })
  const stream = streams(s)
  const first = observe(s.classify())
  await reached(stream.entered(), first)
  await clock.advance(MODEL_TIME.shortSeconds * SECOND_MS)
  assert.equal(first.value?.code, 'timeout')
  s.change({ modelTimeoutSeconds: MODEL_TIME.longerSeconds })
  const second = observe(s.classify())
  await reached(stream.entered(), second)
  await clock.advance(MODEL_TIME.longerSeconds * SECOND_MS - MODEL_TIME.edgeMs)
  assert.equal(second.status, 'pending')
  await clock.advance(MODEL_TIME.edgeMs)
  assert.equal(second.value?.code, 'timeout')
})

test('TT-11 the metadata probe keeps its own 15 s limit, regardless of a 5 s model timeout', async (t) => {
  const clock = fakeDeadlines(t)
  const s = ownerRoute({ saved: { modelTimeoutSeconds: TIMEOUT.minSeconds } })
  const entered = Promise.withResolvers()
  const stall = () => { entered.resolve(); return new Promise(() => {}) }
  Object.assign(s.controls, { onList: stall, onPrepare: stall })
  const probe = observe(s.probe())
  await reached(entered.promise, probe)
  await clock.advance(MODEL_TIME.probeMs - MODEL_TIME.edgeMs)
  assert.equal(probe.status, 'pending')
  await clock.advance(MODEL_TIME.edgeMs)
  assert.deepEqual([probe.status, probe.value?.code], ['rejected', 'timeout'])
  assert.deepEqual(s.calls.streams, [])
})

// The watcher's side of the model timeout and of cancellation.
const SLOW_CLASSIFY_MS = 45_000
const SLOW_CALL_MS = 20_000
const MODEL_RETRY_MS = 60_000

test('TT-12 the watcher sets no 30 s deadline of its own: a 45 s classification (limit 120 s) is classified, not held invalid-output', { timeout: 5_000 }, async (t) => {
  const w = await world(t)
  await w.tick()
  const clock = fakeDeadlines(t)
  const entered = Promise.withResolvers()
  w.classifier.onClassify = ({ signal }) => { entered.resolve(); return Promise.race([delay(SLOW_CLASSIFY_MS), untilAborted(signal)]) }
  w.add(FIRST)
  const pass = observe(w.after())
  await reached(entered.promise, pass)
  await clock.advance(SLOW_CLASSIFY_MS)
  await pass.done
  assert.equal(pass.status, 'fulfilled', String(pass.value))
  assert.deepEqual(w.rows().map(({ state, reason }) => [state, reason]), [['routine', 'routine']])
})

test('TT-13 a classification past its limit is held model-unavailable for a retry after 60 s; the rest of the pass waits for the probe', async (t) => {
  const w = await world(t)
  await w.tick()
  w.classifier.defaultReply = codedError('timeout')
  w.add(FIRST)
  w.add(FIRST + 1)
  const s = await w.after()
  const retryAt = w.now() + MODEL_RETRY_MS
  assert.equal(w.calls.classify.length, 1)
  assert.deepEqual(w.rows().map((row) => [row.state, row.reason, row.retryAt]), [['held', 'model-unavailable', retryAt], ['held', 'model-unavailable', retryAt]])
  assert.deepEqual([s.health.model, s.health.nextModelAt], ['model-unavailable', retryAt])
})

// TS-14 / TT-14: a Save (any field) or shutdown cancels a running call at once; no verdict, no invalid-output, no privacy code.
// [id, label, the action during the call, the watcher must be reopened after it]
for (const [id, label, act, reopens] of [
  ['TS-14', 'a Save that changes the model', (w) => w.set({ route: OTHER_MODEL }), false],
  ['TT-14', 'a Save of the check interval', (w) => w.set({ pollIntervalSeconds: INTERVAL.custom / SECOND_MS }), false],
  ['TT-14', 'a Save of the model timeout', (w) => w.set({ modelTimeoutSeconds: MODEL_TIME.configSeconds }), false],
  ['TT-14', 'shutdown', (w) => w.close(), true],
]) {
  test(id + ' ' + label + ' during a model call cancels it at once, with no verdict; the next pass classifies the mail', { timeout: 5_000 }, async (t) => {
    const w = await world(t)
    await w.tick()
    const entered = Promise.withResolvers()
    w.classifier.onClassify = ({ signal }) => { entered.resolve(signal); return untilAborted(signal) }
    w.add(FIRST)
    const pass = observe(w.after())
    await reached(entered.promise, pass)
    assert.equal(pass.status, 'pending', 'the call is running: ' + String(pass.value))
    const signal = await entered.promise
    await act(w)
    assert.equal(signal.aborted, true, 'cancelled at once')
    await pass.done
    // A pass cut short by shutdown may end either way; a Save only ends this unit of work.
    if (!reopens) assert.equal(pass.status, 'fulfilled', String(pass.value))
    w.classifier.onClassify = null
    if (reopens) await w.reopen()
    assert.deepEqual(w.rows().map(({ state, reason }) => [state, reason]), [['pending', null]], 'no verdict and no invalid-output')
    assert.ok(!PRIVACY_CODES.includes(w.store.read().health.model))
    await w.after()
    assert.deepEqual(w.rows().map(({ state }) => state), ['routine'])
  })
}

test('TT-16 a batch that falls due during a slow pass is handed over between two model calls', async (t) => {
  const w = await world(t)
  await w.tick()
  const handedBeforeCall = []
  w.classifier.onClassify = () => { handedBeforeCall.push(w.sent.length); w.elapse(SLOW_CALL_MS) }
  w.add(FIRST, { answer: VERDICT.important })
  for (let uid = FIRST + 1; uid <= FIRST + 3; uid++) w.add(uid)
  await w.after()
  assert.deepEqual(handedBeforeCall, [0, 0, 1, 1], 'the important batch went out after the second call, before the third')
})
