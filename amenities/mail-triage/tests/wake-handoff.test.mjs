import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { HANDOFF, includesMail, INTERVAL, MAIL, VERDICT, WAKE_REPLY as MANAGER, world } from './fixtures.mjs'

const FIRST_UID = 1
const EDGE_MS = 1
const POLL_MS = INTERVAL.standard
const DEBOUNCE_MS = 15_000
const SEND_GAP_MS = HANDOFF.sendGapMs
const MAX_BATCH = 10
const UNSETTLED_CAP = 200 // LIMITS.evidence: sealed, accepted and unresolved batches together
const NEXT_DIGEST = '2026-02-11T09:00:00Z' // default 09:00 owner time after the fixture start
const EXPIRED_TEXT = '"Expired unconfirmed batches":1'
/** The manager's admission check of a queued hand-off (its wake policy request phase). */
const ADMISSION = 'admission'

/** A watcher switched ON and attached to the mailbox. */
async function onWorld(t) {
  const w = await world(t)
  await w.tick()
  return w
}
/** Earlier batches already in the store, oldest first, each the shape plan() seals. */
async function seedBatches(w, count, delivery) {
  const batches = Array.from({ length: count }, (_, offset) => ({
    id: randomUUID(), kind: 'important', at: w.now() - count + offset, occurrence: null, delivery,
    entries: [{ email_id: randomUUID(), held: false, sender: MAIL.sender, subject: 'Seeded wake ' + offset, reason: 'Clearly important' }],
    text: 'Seeded wake ' + offset,
  }))
  await w.store.change((draft) => { draft.batches.push(...batches) })
  return batches
}
const unresolvedIds = (state) => state.batches.filter(({ delivery }) => delivery === 'unresolved').map(({ id }) => id)
const sealedWith = (state, subject) => state.batches.find(({ entries }) => entries.some((entry) => entry.subject === subject))
/** One fresh important mail, past its debounce. */
async function importantArrives(w, subject) {
  w.add(FIRST_UID, { subject, answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS)
}

test('TS-13 at the cap of 200 unsettled batches, a new seal expires the oldest unconfirmed one; the next digest reports it, even after restart', async (t) => {
  const w = await onWorld(t)
  const seeded = await seedBatches(w, UNSETTLED_CAP, 'unresolved')
  const evicted = w.store.read().evictedBatches ?? 0
  const subject = 'Fresh wake at the cap'
  await importantArrives(w, subject)
  const state = w.store.read()
  const fresh = sealedWith(state, subject)
  assert.ok(fresh, 'the new important mail is sealed despite 200 unconfirmed batches')
  assert.deepEqual(w.sent.map(({ dedupeKey }) => dedupeKey), [HANDOFF.keyPrefix + fresh.id], 'the new batch is handed to the manager')
  const oldest = state.batches.find(({ id }) => id === seeded[0].id)
  assert.ok(oldest ? oldest.delivery === 'expired' && Number.isSafeInteger(oldest.expiredAt) : state.evictedBatches === evicted + 1,
    'the oldest unconfirmed batch expired (or was evicted and counted)')
  assert.deepEqual(unresolvedIds(state), seeded.slice(1).map(({ id }) => id), 'the other 199 stay unconfirmed')
  assert.equal(state.expired.count, 1)
  await w.reopen()
  await w.at(NEXT_DIGEST)
  assert.equal(w.sent.length, 2)
  assert.ok(w.sent[1].text.includes(EXPIRED_TEXT), 'the digest reports one expired unconfirmed batch')
  const after = w.store.read()
  assert.equal(after.batches.find(({ kind }) => kind === 'digest')?.expiredUnconfirmed, 1)
  assert.equal(after.expired, null)
})

for (const [label, count, delivery, reply, seals] of [
  ['199 unconfirmed batches leave room: nothing expires', UNSETTLED_CAP - 1, 'unresolved', MANAGER.admitted, true],
  ['200 batches still awaiting the manager, none unconfirmed: no seal, the mail stays eligible', UNSETTLED_CAP, 'accepted', MANAGER.pending, false],
]) {
  test('TS-13 cap boundary: ' + label, async (t) => {
    const w = await onWorld(t)
    w.sink.reply = reply
    const seeded = await seedBatches(w, count, delivery)
    const subject = 'Fresh wake at the boundary'
    await importantArrives(w, subject)
    const state = w.store.read()
    assert.equal(Boolean(sealedWith(state, subject)), seals, 'a new batch is sealed only when there is room')
    assert.equal(w.sent.some(({ text }) => text.includes(subject)), seals)
    if (!seals) assert.deepEqual(state.rows.filter((row) => row.subject === subject).map((row) => row.state), ['eligible'])
    assert.deepEqual(state.batches.filter(({ id }) => seeded.some((batch) => batch.id === id)).map(({ delivery }) => delivery),
      seeded.map(() => delivery), 'no earlier batch expires or is evicted')
    assert.equal(state.expired ?? null, null)
  })
}

test('TS-05 OFF → ON → OFF → ON: OFF does no mailbox, model or hand-off work and refuses admission at once; ON again hands the same sealed batch over under the same key', async (t) => {
  const w = await world(t, { owner: null })
  w.sink.reply = MANAGER.pending
  const admits = (dedupeKey) => w.shadow.allowWake({ dedupeKey, phase: ADMISSION })
  const work = () => Object.values(w.calls).map((calls) => calls.length)
  const idle = work()
  await w.after(POLL_MS)
  assert.deepEqual(work(), idle, 'a fresh store is OFF')
  await w.set({})
  await w.tick()
  const important = w.add(FIRST_UID, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS)
  assert.equal(w.sent.length, 1)
  const [original] = w.sent
  assert.match(original.dedupeKey, /^fishball-mail-triage:.+$/)
  includesMail(original, [important])
  assert.deepEqual([admits(original.dedupeKey), admits(HANDOFF.keyPrefix + randomUUID())], [true, false], 'ON admits only the head batch')
  await w.set({ enabled: false })
  assert.equal(admits(original.dedupeKey), false, 'switching OFF refuses admission at once')
  const off = work()
  const whileOff = w.add(FIRST_UID + 1, { answer: VERDICT.important })
  await w.reopen()
  await w.after(SEND_GAP_MS)
  await w.after(SEND_GAP_MS)
  assert.deepEqual(work(), off, 'OFF: no mailbox or model call')
  assert.deepEqual(w.sent, [original], 'OFF: no hand-off, not even a retry')
  await w.set({ enabled: true })
  assert.equal(admits(original.dedupeKey), true)
  w.sink.reply = MANAGER.duplicateAdmitted
  await w.after(SEND_GAP_MS)
  assert.equal(w.sent.length, 2)
  assert.deepEqual([w.sent[1].dedupeKey, w.sent[1].text], [original.dedupeKey, original.text])
  includesMail(w.sent[1], [important], [whileOff])
  await w.reopen()
  await w.after(SEND_GAP_MS)
  assert.equal(w.sent.filter(({ dedupeKey }) => dedupeKey === original.dedupeKey).length, 2, 'a durably admitted batch is not retried after restart')
})

test('important mail is handed over at the normal debounce boundary; held and routine alone do not trigger it', async (t) => {
  const w = await onWorld(t)
  const held = w.add(FIRST_UID, { answer: VERDICT.ambiguous })
  const routine = w.add(FIRST_UID + 1)
  await w.after(POLL_MS)
  assert.deepEqual(w.sent, [], 'held and routine headers alone do not open an important batch')
  const important = w.add(FIRST_UID + 2, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS - EDGE_MS)
  assert.deepEqual(w.sent, [], 'one millisecond before the debounce deadline')
  await w.after(EDGE_MS)
  assert.equal(w.sent.length, 1)
  includesMail(w.sent[0], [important, held], [routine])
})

test('a full important batch reserves room for the oldest held header and leaves overflow out', async (t) => {
  const w = await onWorld(t)
  const oldest = w.add(FIRST_UID, { subject: 'First held fixture', answer: VERDICT.ambiguous })
  await w.after(POLL_MS)
  // Queue age, rather than a potentially out-of-order message timestamp, determines priority.
  const younger = w.add(FIRST_UID + 1, { subject: 'Second held fixture', receivedAt: w.now() - 2 * POLL_MS, answer: VERDICT.ambiguous })
  await w.after(POLL_MS)
  const important = Array.from({ length: MAX_BATCH }, (_, offset) => w.add(FIRST_UID + 2 + offset, {
    subject: 'Important fixture [' + offset + ']', answer: VERDICT.important,
  }))
  await w.after(POLL_MS)
  assert.equal(w.sent.length, 1, 'capacity seals the batch without waiting for debounce')
  includesMail(w.sent[0], [oldest], [younger])
  assert.equal(important.filter((subject) => w.sent[0].text.includes(subject)).length, MAX_BATCH - 1)
  const left = w.shadow.status().counts
  assert.ok(left.eligible + left.pending >= 1, 'the surplus important mail is retained for a later batch')
})

test('separate important batches respect the persisted minimum gap', async (t) => {
  const w = await onWorld(t)
  const first = w.add(FIRST_UID, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS)
  assert.equal(w.sent.length, 1)
  includesMail(w.sent[0], [first])
  const second = w.add(FIRST_UID + 1, { answer: VERDICT.important })
  await w.after(POLL_MS)
  await w.after(DEBOUNCE_MS)
  assert.equal(w.sent.length, 1, 'second batch is due but not paced yet')
  await w.reopen()
  await w.after(SEND_GAP_MS - (w.now() - w.sent[0].at) - EDGE_MS)
  assert.equal(w.sent.length, 1, 'restart cannot shorten pacing by even a millisecond')
  await w.after(EDGE_MS)
  assert.equal(w.sent.length, 2)
  assert.notEqual(w.sent[1].dedupeKey, w.sent[0].dedupeKey)
  includesMail(w.sent[1], [second], [first])
})
