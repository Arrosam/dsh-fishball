import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { attachedWorld, HANDOFF, includesMail, INTERVAL, MAIL, VERDICT, WAKE_REPLY as MANAGER, world } from './fixtures.mjs'

const FIRST_UID = 1
const EDGE_MS = 1
const STEP_MS = INTERVAL.standard
const DEBOUNCE_MS = 15_000
const SEND_GAP_MS = HANDOFF.sendGapMs
const MAX_BATCH = 10
const UNSETTLED_CAP = 200 // LIMITS.evidence: sealed, accepted and unresolved batches together
const NEXT_DIGEST = '2026-02-11T09:00:00Z' // default 09:00 owner time after the fixture start
const EXPIRED_TEXT = '"Expired unconfirmed batches":1'
/** The manager's admission check of a queued hand-off (its wake policy request phase). */
const ADMISSION = 'admission'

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
const sealedWith = (state, subject) => state.batches.find(({ entries }) => entries.some((entry) => entry.subject === subject))
/** A tick after the announced arrival, then the debounce of what it found. */
async function debounced(w) {
  await w.after(STEP_MS)
  await w.after(DEBOUNCE_MS)
}

// TS-13: [label, seeded batches, their delivery, the manager's reply, outcome of the next important seal]
for (const [label, count, delivery, reply, outcome] of [
  ['200 unconfirmed: the new seal expires the oldest; the next digest reports it, even after restart', UNSETTLED_CAP, 'unresolved', MANAGER.admitted, 'expires'],
  ['199 unconfirmed leave room: nothing expires', UNSETTLED_CAP - 1, 'unresolved', MANAGER.admitted, 'seals'],
  ['200 awaiting the manager, none unconfirmed: no seal, the mail stays eligible', UNSETTLED_CAP, 'accepted', MANAGER.pending, 'waits'],
]) {
  test('TS-13 cap of 200 unsettled batches: ' + label, async (t) => {
    const w = await attachedWorld(t)
    w.sink.reply = reply
    const seeded = await seedBatches(w, count, delivery)
    const evicted = w.store.read().evictedBatches ?? 0
    const subject = w.add(FIRST_UID, { subject: 'Fresh important mail', answer: VERDICT.important })
    await debounced(w)
    const state = w.store.read()
    const fresh = sealedWith(state, subject)
    assert.deepEqual([Boolean(fresh), w.sent.some(({ text }) => text.includes(subject))], [outcome !== 'waits', outcome !== 'waits'], 'sealed and handed over only when there is room')
    if (!fresh) assert.deepEqual(state.rows.filter((row) => row.subject === subject).map((row) => row.state), ['eligible'])
    const expires = outcome === 'expires'
    const oldest = state.batches.find(({ id }) => id === seeded[0].id)
    if (expires) assert.ok(oldest ? oldest.delivery === 'expired' && Number.isSafeInteger(oldest.expiredAt) : state.evictedBatches === evicted + 1,
      'the oldest unconfirmed batch expired (or was evicted and counted)')
    assert.deepEqual(state.batches.filter(({ id }) => seeded.slice(Number(expires)).some((batch) => batch.id === id)).map((batch) => batch.delivery),
      seeded.slice(Number(expires)).map(() => delivery), 'no other earlier batch expires or is evicted')
    assert.equal(state.expired?.count ?? null, expires ? 1 : null)
    if (!expires) return
    await w.reopen()
    await w.at(NEXT_DIGEST)
    assert.ok(w.sent.at(-1).text.includes(EXPIRED_TEXT), 'the digest reports one expired unconfirmed batch')
    const after = w.store.read()
    assert.deepEqual([after.batches.find(({ kind }) => kind === 'digest')?.expiredUnconfirmed, after.expired], [1, null])
  })
}

test('TS-05 PUSH OFF → ON → OFF → ON: OFF closes the IMAP connection, does no mailbox, model or hand-off work and refuses admission at once; ON again reconnects, catches up and hands the same sealed batch over under the same key', async (t) => {
  const w = await world(t, { owner: null })
  w.sink.reply = MANAGER.pending
  const admits = (dedupeKey) => w.shadow.allowWake({ dedupeKey, phase: ADMISSION })
  const work = () => Object.values(w.calls).map((calls) => calls.length)
  const idle = work()
  await w.after(STEP_MS)
  assert.deepEqual(work(), idle, 'a fresh store is OFF')
  await w.set({})
  await w.tick()
  const important = w.add(FIRST_UID, { answer: VERDICT.important })
  await debounced(w)
  const [original, ...more] = w.sent
  assert.deepEqual([more, original.dedupeKey.startsWith(HANDOFF.keyPrefix)], [[], true])
  includesMail(original, [important])
  assert.deepEqual([admits(original.dedupeKey), admits(HANDOFF.keyPrefix + randomUUID())], [true, false], 'ON admits only the head batch')
  await w.set({ enabled: false })
  assert.equal(admits(original.dedupeKey), false, 'switching OFF refuses admission at once')
  await w.tick()
  assert.ok(w.mailbox.disconnects > 0, 'switching OFF closes the IMAP connection')
  const off = work()
  const whileOff = w.add(FIRST_UID + 1, { answer: VERDICT.important })
  await w.reopen()
  await w.after(SEND_GAP_MS)
  await w.after(SEND_GAP_MS)
  assert.deepEqual([work(), w.sent], [off, [original]], 'OFF: no mailbox or model call, no hand-off, not even a retry')
  await w.set({ enabled: true })
  assert.equal(admits(original.dedupeKey), true)
  w.sink.reply = MANAGER.duplicateAdmitted
  await w.after(SEND_GAP_MS)
  assert.deepEqual([w.sent.length, w.sent[1].dedupeKey, w.sent[1].text], [2, original.dedupeKey, original.text])
  includesMail(w.sent[1], [important], [whileOff])
  assert.ok(w.rows().some(({ subject }) => subject === whileOff), 'ON again reconnects and catches up the mail that arrived while OFF')
  await w.reopen()
  await w.after(SEND_GAP_MS)
  assert.equal(w.sent.filter(({ dedupeKey }) => dedupeKey === original.dedupeKey).length, 2, 'a durably admitted batch is not retried after restart')
})

test('a full important batch reserves room for the oldest held header and leaves overflow out', async (t) => {
  const w = await attachedWorld(t)
  const oldest = w.add(FIRST_UID, { subject: 'First held fixture', answer: VERDICT.ambiguous })
  await w.after(STEP_MS)
  // Queue age, rather than a potentially out-of-order message timestamp, determines priority.
  const younger = w.add(FIRST_UID + 1, { subject: 'Second held fixture', receivedAt: w.now() - 2 * STEP_MS, answer: VERDICT.ambiguous })
  await w.after(STEP_MS)
  const important = Array.from({ length: MAX_BATCH }, (_, offset) => w.add(FIRST_UID + 2 + offset, {
    subject: 'Important fixture [' + offset + ']', answer: VERDICT.important,
  }))
  await w.after(STEP_MS)
  assert.equal(w.sent.length, 1, 'capacity seals the batch without waiting for debounce')
  includesMail(w.sent[0], [oldest], [younger])
  const left = w.shadow.status().counts
  assert.deepEqual([important.filter((subject) => w.sent[0].text.includes(subject)).length, left.eligible + left.pending >= 1], [MAX_BATCH - 1, true],
    'the surplus important mail is retained for a later batch')
})

test('separate important batches respect the persisted minimum gap', async (t) => {
  const w = await attachedWorld(t)
  const first = w.add(FIRST_UID, { answer: VERDICT.important })
  await debounced(w)
  includesMail(w.sent[0], [first])
  const second = w.add(FIRST_UID + 1, { answer: VERDICT.important })
  await debounced(w)
  assert.equal(w.sent.length, 1, 'second batch is due but not paced yet')
  await w.reopen()
  await w.after(SEND_GAP_MS - (w.now() - w.sent[0].at) - EDGE_MS)
  assert.equal(w.sent.length, 1, 'restart cannot shorten pacing by even a millisecond')
  await w.after(EDGE_MS)
  assert.deepEqual([w.sent.length, w.sent[1].dedupeKey !== w.sent[0].dedupeKey], [2, true])
  includesMail(w.sent[1], [second], [first])
})
