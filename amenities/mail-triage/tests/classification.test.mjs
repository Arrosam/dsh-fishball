import assert from 'node:assert/strict'
import { execFile as execFileCallback } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { createModel } from '../src/model.js'
import { codedError, INTERVAL, MAIL, OTHER_MODEL, OTHER_PROVIDER, PRIMARY, VERDICT, world } from './fixtures.mjs'
import { fakeLlm } from './host.mjs'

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

// Owner-selected route port: the saved route and its excerpt consent are re-read for every call.
const SUBJECT = 'Synthetic excerpt consent fixture'
const SECRET_TAIL = 'SYNTHETIC_OUTSIDE_EXCERPT'
const INPUT_BYTES = 2_048
const LARGE_BODY = MAIL.body + '🐟<"'.repeat(INPUT_BYTES) + SECRET_TAIL
const routeOf = ({ provider, model }) => ({ provider, model })

function ownerRoute(excerptConsent = true) {
  const sdk = fakeLlm()
  let selection = { route: PRIMARY, revision: 1, excerptConsent }
  // Stock DSH handles carry no physical destination attestation. Explicit route consent is sufficient.
  const model = createModel({ ctx: sdk.ctx, ownerSelection: () => selection })
  const signal = new AbortController().signal
  return {
    ...sdk,
    change(change) { selection = { ...selection, ...change, revision: selection.revision + 1 } },
    available: () => model.available(signal),
    classify: (body = MAIL.body) => model.classify({ mail: { sender: MAIL.sender, subject: SUBJECT, body }, rules: { instruction: '' }, signal }),
  }
}

test('unchecked route never receives mail; owner consent sends one bounded excerpt to the exact unverified DSH route', async () => {
  const s = ownerRoute(false)
  assert.equal(await s.available(), false)
  await assert.rejects(s.classify())
  assert.deepEqual(s.calls.streams, [])
  s.change({ excerptConsent: true })
  assert.equal(await s.available(), true, 'an unverified destination does not gate an expressly consented route')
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

for (const [label, change, consented] of [
  ['revoking consent', { excerptConsent: false }, PRIMARY],
  ['changing the selected model', { route: OTHER_MODEL, excerptConsent: false }, OTHER_MODEL],
  ['changing the selected provider', { route: OTHER_PROVIDER, excerptConsent: false }, OTHER_PROVIDER],
]) {
  test(label + ' during preparation sends nothing; only a fresh consent sends, on the selected route', async () => {
    const s = ownerRoute()
    s.controls.onPrepare = () => s.change(change)
    await assert.rejects(s.classify())
    assert.deepEqual(s.calls.streams, [])
    s.controls.onPrepare = null
    s.change({ excerptConsent: true })
    assert.equal(await s.classify(), VERDICT.important)
    assert.deepEqual(s.calls.streams.map(routeOf), [consented])
  })
}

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

// Config-pinned route port: an external destination needs the owner's acknowledgement or a local attestation.
const ROUTE = { provider: 'fixture-provider', model: 'fixture-model' }
const DESTINATION = 'https://triage.example.test'
const ACK = { ...ROUTE, destination: DESTINATION }
const INPUT = { mail: { sender: MAIL.sender, subject: 'Synthetic classification', body: MAIL.body }, rules: { instruction: 'Foil routine fixture mail.' } }
const RETRY = 1_234

function pinnedRoute({ route = ROUTE, disclosure, trust = () => ACK, finish, advertised = true } = {}) {
  const sdk = fakeLlm({ catalog: { [ROUTE.provider]: { name: 'Fixture pinned provider', models: [advertised ? ROUTE.model : 'different-model'] } }, finish })
  const attested = []
  const routeTrust = (request) => { attested.push(request); return trust(request) }
  const model = createModel({ ctx: sdk.ctx, config: { route, disclosure }, routeTrust })
  const signal = new AbortController().signal
  return { ...sdk.calls, attested, available: () => model.available(signal), classify: () => model.classify({ ...INPUT, signal }) }
}

for (const [name, options, code] of [
  ['no route attestation', { disclosure: ACK, trust: () => null }, 'route-unverified'],
  ['unacknowledged route', {}, 'privacy-denied'],
  ['changed destination', { disclosure: ACK, trust: () => ({ ...ACK, destination: 'https://different.example.test' }) }, 'privacy-denied'],
  ['saved model missing from catalog', { disclosure: ACK, advertised: false }, 'unavailable'],
]) {
  test('one-shot classifier blocks ' + name + ' without streaming or fallback', async () => {
    const stub = pinnedRoute(options)
    assert.equal(await stub.available(), false)
    await assert.rejects(stub.classify(), { code })
    assert.deepEqual(stub.streams, [])
    assert.ok(stub.modelLists.every((provider) => provider === ROUTE.provider))
  })
}

for (const [name, options] of [
  ['acknowledged external', { disclosure: ACK }],
  ['attested local', { trust: () => ({ ...ACK, local: true }) }],
]) {
  test('one-shot classifier streams once on the exact ' + name + ' prepared handle', async () => {
    const stub = pinnedRoute(options)
    assert.equal(await stub.available(), true)
    assert.deepEqual(stub.streams, [], 'availability does not send mail')
    assert.equal(await stub.classify(), VERDICT.important)
    assert.equal(stub.streams.length, 1)
    const [[call], [packet]] = [stub.dispatched, stub.streams]
    assert.ok(stub.attested.some((request) => request.call === call && request.provider === ROUTE.provider && request.model === ROUTE.model))
    assert.ok(JSON.stringify(packet).includes(MAIL.body), 'only the attested synthetic route sees the body')
  })
}

test('one-shot classifier returns a typed throttle, not a partial valid verdict or diagnostic', async () => {
  const privateMessage = 'SYNTHETIC_PRIVATE_PROVIDER_MESSAGE'
  const finish = { kind: 'error', failure: { status: 429, code: 'HTTP_429', providerRetryAfterMs: RETRY, message: privateMessage } }
  const stub = pinnedRoute({ disclosure: ACK, finish })
  await assert.rejects(stub.classify(), (error) => {
    assert.equal(error.code, 'rate-limited')
    assert.equal(error.retryAfterMs, RETRY)
    assert.ok(!error.message.includes(privateMessage))
    return true
  })
  assert.equal(stub.streams.length, 1, 'no retry inside a classification attempt')
})
