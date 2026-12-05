import assert from 'node:assert/strict'
import { test } from 'node:test'
import { includesMail, LIVE, liveWorld, SECOND_MS, VERDICT, WAKE_REPLY as MANAGER } from './fixtures.mjs'

const FIRST_UID = 1
const EDGE_MS = 1
const POLL_MS = LIVE.pollSeconds * SECOND_MS
const DEBOUNCE_MS = 15_000
const SEND_GAP_MS = LIVE.sendGapMs
const MAX_BATCH = 10
test('Shadow or unconsented Live never wakes; even unsealed Shadow inventory stays out after consent', async (t) => {
  const { w, sent, select } = await liveWorld(t)
  const sealedShadow = w.add(FIRST_UID, { answer: VERDICT.important })
  await w.after(POLL_MS)
  assert.ok((await w.after(DEBOUNCE_MS)).batches.some(({ entries }) => entries.some(({ subject }) => subject === sealedShadow)))
  assert.deepEqual(sent, [])
  await select('live', false)
  const unconsented = w.add(FIRST_UID + 1, { answer: VERDICT.important })
  const heldShadow = w.add(FIRST_UID + 2, { answer: VERDICT.ambiguous })
  await w.after(POLL_MS)
  assert.deepEqual(sent, [])
  await select('live', true)
  const fresh = w.add(FIRST_UID + 3, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS)
  assert.equal(sent.length, 1)
  includesMail(sent[0], [fresh], [sealedShadow, unconsented, heldShadow])
})

test('important wakes at the normal debounce boundary; held and routine alone do not trigger it', async (t) => {
  const { w, sent } = await liveWorld(t, { initialMode: 'live' })
  const held = w.add(FIRST_UID, { answer: VERDICT.ambiguous })
  const routine = w.add(FIRST_UID + 1)
  await w.after(POLL_MS)
  assert.deepEqual(sent, [], 'held and routine headers alone do not open an important wake')
  const important = w.add(FIRST_UID + 2, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS - EDGE_MS)
  assert.deepEqual(sent, [], 'one millisecond before the debounce deadline')
  await w.after(EDGE_MS)
  assert.equal(sent.length, 1)
  includesMail(sent[0], [important, held], [routine])
})

test('a full important wake reserves room for the oldest held header and leaves overflow out', async (t) => {
  const { w, sent } = await liveWorld(t, { initialMode: 'live' })
  const oldest = w.add(FIRST_UID, { subject: 'First held fixture', answer: VERDICT.ambiguous })
  await w.after(POLL_MS)
  // Queue age, rather than a potentially out-of-order message timestamp, determines priority.
  const younger = w.add(FIRST_UID + 1, { subject: 'Second held fixture', receivedAt: w.now() - 2 * POLL_MS, answer: VERDICT.ambiguous })
  await w.after(POLL_MS)
  const important = Array.from({ length: MAX_BATCH }, (_, offset) => w.add(FIRST_UID + 2 + offset, {
    subject: 'Important fixture [' + offset + ']', answer: VERDICT.important,
  }))
  await w.after(POLL_MS)
  assert.equal(sent.length, 1, 'capacity seals the batch without waiting for debounce')
  includesMail(sent[0], [oldest], [younger])
  assert.equal(important.filter((subject) => sent[0].text.includes(subject)).length, MAX_BATCH - 1)
  const left = w.shadow.status().counts
  assert.ok(left.eligible + left.pending >= 1, 'the surplus important mail is retained for a later wake')
})

test('separate important wakes respect the persisted minimum gap', async (t) => {
  const { w, sent } = await liveWorld(t, { initialMode: 'live' })
  const first = w.add(FIRST_UID, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS)
  assert.equal(sent.length, 1)
  includesMail(sent[0], [first])
  const second = w.add(FIRST_UID + 1, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS)
  assert.equal(sent.length, 1, 'second batch is due but not paced yet')
  await w.reopen()
  await w.after(SEND_GAP_MS - (w.now() - sent[0].at) - EDGE_MS)
  assert.equal(sent.length, 1, 'restart cannot shorten pacing by even a millisecond')
  await w.after(EDGE_MS)
  assert.equal(sent.length, 2)
  assert.notEqual(sent[1].dedupeKey, sent[0].dedupeKey)
  includesMail(sent[1], [second], [first])
})

test('a pending Live wake stays parked through revocation and restart, then retries with the same ID', async (t) => {
  const { w, sent, sink, select } = await liveWorld(t, { initialMode: 'live' })
  sink.reply = MANAGER.pending
  const live = w.add(FIRST_UID, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS)
  assert.equal(sent.length, 1)
  const [original] = sent
  assert.match(original.dedupeKey, /^fishball-mail-triage:.+$/)
  includesMail(original, [live])
  await select('live', false)
  await w.reopen()
  const revoked = w.add(FIRST_UID + 1, { answer: VERDICT.important })
  await w.after(SEND_GAP_MS)
  await w.after(SEND_GAP_MS)
  assert.deepEqual(sent, [original], 'pending does not mean delivered or authorized to retry while revoked')
  await select('live', true)
  sink.reply = MANAGER.duplicateAdmitted
  await w.after(SEND_GAP_MS)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].dedupeKey, original.dedupeKey)
  assert.equal(sent[1].text, original.text)
  includesMail(sent[1], [live], [revoked])
  await w.reopen()
  await w.after(SEND_GAP_MS)
  assert.equal(sent.length, 2, 'a durably admitted wake is not retried after restart')
})

