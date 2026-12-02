import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codedError, INTERVAL, MAIL, VERDICT, world } from './fixtures.mjs'

const DEBOUNCE = 15_000
const MAX_ENTRIES = 10
const CAP = Object.freeze({ senderBytes: 254, subjectCodePoints: 160, reasonCodePoints: 100, batchBytes: 8 * 1024 })
const FIRST = 1
const MISSING_ID = 'not-a-fixture-email-id'
const FREE_TEXT = 'SYNTHETIC_RAW_MODEL_OUTPUT_9471'
const UNSAFE_HEADER = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u

const cases = Object.freeze([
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

for (const [label, answer, outcome] of cases) {
  test('strict verdict: ' + label + ' → ' + outcome, async (t) => {
    const w = await world(t)
    await w.tick()
    w.add(FIRST, { answer })
    const s = await w.after()
    for (const state of ['routine', 'eligible', 'held']) assert.equal(s.counts[state], Number(state === outcome), state)
    assert.deepEqual(s.batches, [], 'not dispatched or sealed immediately')
    const settled = await w.after(DEBOUNCE)
    assert.equal(settled.batches.filter(({ kind }) => kind === 'important').length, Number(outcome === 'eligible'))
  })
}

test('model outage continues discovery, holds work without fetching bodies, and opens no important batch', async (t) => {
  const w = await world(t)
  await w.tick()
  w.classifier.available = false
  w.add(FIRST)
  const a = await w.after()
  assert.equal(a.counts.held, 1)
  w.add(FIRST + 1)
  const b = await w.after()
  assert.equal(b.cursor.uid, FIRST + 1)
  assert.equal(b.counts.held, 2)
  assert.deepEqual(b.batches, [])
  assert.deepEqual(w.calls.body, [])
  assert.deepEqual(w.calls.classify, [])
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
  assert.equal(await w.shadow.lookup(MISSING_ID), null)
  await w.reopen()
  assert.deepEqual((await w.tick()).batches, [batch])
})

test('a full important batch reserves a held slot and retains overflow', async (t) => {
  const w = await world(t)
  await w.tick()
  const oldest = w.add(FIRST, { answer: VERDICT.ambiguous })
  w.add(FIRST + 1, { answer: VERDICT.ambiguous })
  await w.after()
  for (let offset = 0; offset < MAX_ENTRIES; offset++) w.add(FIRST + 2 + offset, { answer: VERDICT.important })
  await w.after()
  const s = await w.after(DEBOUNCE)
  const [batch] = s.batches
  assert.equal(s.batches.length, 1)
  assert.equal(batch.entries.length, MAX_ENTRIES)
  assert.deepEqual(batch.entries.filter(({ held }) => held).map(({ subject }) => subject), [oldest])
  assert.equal(s.counts.held, 1)
  assert.ok(s.counts.eligible + s.counts.pending >= 1, 'surplus eligible work was not lost')
})

test('durable state, lookup and would-wake payload contain only capped sanitized headers; not body or raw model text', async (t) => {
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
  const s = await w.after(DEBOUNCE)
  const [batch] = s.batches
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
  const lookup = await w.shadow.lookup(entry.email_id)
  assert.deepEqual([lookup.uid, lookup.sender, lookup.subject], [FIRST, entry.sender, entry.subject])
  await w.close()
  const durable = await w.storedFiles()
  assert.ok(durable.some((bytes) => bytes.includes(Buffer.from(entry.email_id))), 'check actual persisted records')
  for (const sensitive of [MAIL.body, FREE_TEXT, subject, 'UNTRUSTED_DISPLAY_NAME_8423']) {
    const visible = JSON.stringify({ batch, lookup })
    assert.ok(!visible.includes(sensitive), 'excluded from notices and lookup')
    assert.ok(durable.every((bytes) => !bytes.includes(Buffer.from(sensitive))), 'excluded from durable storage')
  }
})
