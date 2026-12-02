import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAIL, VERDICT, world, ZONE } from './fixtures.mjs'
import { PRIMARY } from './phase2-llm.mjs'

const FIRST_UID = 1
const EDGE_MS = 1
const POLL_SECONDS = 15
const POLL_MS = POLL_SECONDS * 1_000
const DEBOUNCE_MS = 15_000
const SEND_GAP_MS = 60_000
const MAX_BATCH = 10
const MAX_BYTES = 8_192
const DIGEST_DEFAULT = '09:00'
const MANAGER = Object.freeze({
  admitted: { status: 'queued', delivery: 'admitted' },
  pending: { status: 'queued', delivery: 'pending' },
  duplicateAdmitted: { status: 'duplicate', delivery: 'admitted' },
})

async function deliveryWorld(t, { start, timeZone = ZONE.utc, digestTime, initialMode } = {}) {
  let w
  let revision = 0
  const sent = []
  const sink = { reply: MANAGER.admitted }
  w = await world(t, {
    start,
    config: { timeZone, pollIntervalSeconds: POLL_SECONDS },
    wake: { async submit({ dedupeKey, text }) {
      sent.push({ at: w.now(), dedupeKey, text })
      return sink.reply
    } },
  })
  async function select(mode, wakeConsent, excerptConsent = true) {
    const settings = { revision: ++revision, mode, route: PRIMARY, excerptConsent, wakeConsent,
      pollIntervalSeconds: POLL_SECONDS, digestTime: digestTime ?? DIGEST_DEFAULT, timeZone }
    await w.store.change((draft) => { draft.ownerSettings = settings })
    await w.shadow.settingsChanged?.()
  }
  if (initialMode) await select(initialMode, true)
  await w.tick()
  return { w, sent, sink, select }
}

function includesMail({ text }, yes, no = []) {
  for (const subject of yes) assert.ok(text.includes(subject), 'expected wake header: ' + subject)
  for (const value of [MAIL.body, ...no]) assert.ok(!text.includes(value), 'must not send: ' + value)
  assert.ok(Buffer.byteLength(text, 'utf8') <= MAX_BYTES)
}

test('Shadow or unconsented Live never wakes; even unsealed Shadow inventory stays out after consent', async (t) => {
  const { w, sent, select } = await deliveryWorld(t)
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
  const { w, sent } = await deliveryWorld(t, { initialMode: 'live' })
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
  const { w, sent } = await deliveryWorld(t, { initialMode: 'live' })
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
})

for (const [label, digestTime, before, at, later, nextBefore, nextAt] of [
  ['default 09:00', undefined, '2026-02-10T13:59:59.999Z', '2026-02-10T14:00:00Z', '2026-02-10T15:00:00Z', '2026-02-11T13:59:59.999Z', '2026-02-11T14:00:00Z'],
  ['configured 10:25', '10:25', '2026-02-10T15:24:59.999Z', '2026-02-10T15:25:00Z', '2026-02-10T16:00:00Z', '2026-02-11T15:24:59.999Z', '2026-02-11T15:25:00Z'],
]) {
  test(label + ' held-only wake occurs once per owner-local day, even across restarts', async (t) => {
    const { w, sent } = await deliveryWorld(t, { start: '2026-02-10T13:00:00Z', timeZone: ZONE.newYork, digestTime, initialMode: 'live' })
    const held = w.add(FIRST_UID, { answer: VERDICT.ambiguous })
    const routine = w.add(FIRST_UID + 1)
    await w.after(POLL_MS)
    await w.at(before)
    assert.deepEqual(sent, [], 'not due in the configured timezone yet')
    await w.at(at)
    assert.equal(sent.length, 1)
    includesMail(sent[0], [held], [routine])
    await w.reopen()
    const another = w.add(FIRST_UID + 2, { answer: VERDICT.ambiguous })
    await w.at(later)
    await w.at(nextBefore)
    assert.equal(sent.length, 1, 'restart and newly held work cannot repeat the local daily wake')
    await w.at(nextAt)
    assert.equal(sent.length, 2)
    assert.notEqual(sent[1].dedupeKey, sent[0].dedupeKey)
    includesMail(sent[1], [another], [held, routine])
  })
}

test('separate important wakes respect the persisted minimum gap', async (t) => {
  const { w, sent } = await deliveryWorld(t, { initialMode: 'live' })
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
  const { w, sent, sink, select } = await deliveryWorld(t, { initialMode: 'live' })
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
