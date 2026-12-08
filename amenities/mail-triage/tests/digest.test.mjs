import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attachedWorld, HANDOFF, includesMail, VERDICT, WAKE_REPLY, world, ZONE } from './fixtures.mjs'

const NY = { timeZone: ZONE.newYork }
const FIRST = 1
const at = (dateTime) => Date.parse(dateTime)
const digests = (s) => s.batches.filter(({ kind }) => kind === 'digest')

/** An ON world in New York whose model is down, so new mail is held for the digest. */
async function newDay(t, start, owner, { addMail = true } = {}) {
  const w = await world(t, { start, owner: { ...NY, ...owner } })
  w.classifier.available = false
  assert.equal((await w.tick()).lastDigest, null, 'first enable does not replay a prior occurrence')
  if (addMail) w.add(FIRST)
  return w
}

/** The recorded occurrence; unless skipped, its one digest batch of held mail. */
function occurrence(s, date, scheduled, { skipped = false } = {}) {
  assert.deepEqual(s.lastDigest, { date, at: at(scheduled), skipped })
  const batch = digests(s).find((b) => b.occurrence === date)
  assert.equal(Boolean(batch), !skipped, 'one digest for local date ' + date + ' unless the occurrence was empty')
  if (batch) assert.ok(batch.entries.length > 0 && batch.entries.every(({ held }) => held))
  return batch
}

test('default digest is due at 09:00 owner time once and handed over; restart and newly held mail do not duplicate it', async (t) => {
  const w = await newDay(t, '2026-02-10T13:00:00.000Z')
  const scheduled = '2026-02-10T14:00:00.000Z' // 09:00 EST, not 09:00 UTC.
  assert.deepEqual((await w.at('2026-02-10T13:59:59.999Z')).batches, [])
  const batch = occurrence(await w.at(scheduled), '2026-02-10', scheduled)
  assert.deepEqual([batch.at, batch.entries.length, w.sent.length], [at(scheduled), 1, 1], 'the digest is handed to Fishball')
  includesMail(w.sent[0], [batch.entries[0].subject])
  await w.reopen()
  w.add(FIRST + 1)
  assert.deepEqual(digests(await w.at('2026-02-10T15:00:00.000Z')), [batch])
  const tomorrow = '2026-02-11T14:00:00.000Z'
  const next = await w.at(tomorrow)
  assert.notEqual(occurrence(next, '2026-02-11', tomorrow).id, batch.id)
  const ids = digests(next).flatMap((b) => b.entries.map((e) => e.email_id))
  assert.deepEqual([digests(next).length, new Set(w.sent.map(({ dedupeKey }) => dedupeKey)).size, new Set(ids).size], [2, 2, ids.length],
    'one hand-off per local date; recorded items are not repeated in later digests')
})

test('configured owner digest skips an empty occurrence durably; late mail waits until the next local date', async (t) => {
  const w = await newDay(t, '2026-07-17T13:00:00.000Z', { digestTime: '18:25' }, { addMail: false })
  assert.equal((await w.at('2026-07-17T22:24:59.999Z')).lastDigest, null)
  const scheduled = '2026-07-17T22:25:00.000Z' // 18:25 EDT.
  occurrence(await w.at(scheduled), '2026-07-17', scheduled, { skipped: true })
  await w.reopen()
  w.add(FIRST)
  occurrence(await w.at('2026-07-17T23:00:00.000Z'), '2026-07-17', scheduled, { skipped: true })
  const next = '2026-07-18T22:25:00.000Z'
  occurrence(await w.at(next), '2026-07-18', next)
})

test('spring daylight transition skips nonexistent 02:30, not shifted to 03:00 or 03:30', async (t) => {
  const w = await newDay(t, '2026-03-08T06:00:00.000Z', { digestTime: '02:30' })
  const skipped = await w.at('2026-03-08T08:00:00.000Z')
  assert.deepEqual([skipped.lastDigest, digests(skipped), skipped.counts.held], [null, [], 1], 'skipping a date does not discard mail')
  const next = '2026-03-09T06:30:00.000Z'
  occurrence(await w.at(next), '2026-03-09', next)
})

test('fall daylight transition picks the earlier 01:30, with no repeat after restart', async (t) => {
  const w = await newDay(t, '2026-11-01T04:00:00.000Z', { digestTime: '01:30' })
  assert.deepEqual(digests(await w.at('2026-11-01T05:29:59.999Z')), [])
  const earlier = '2026-11-01T05:30:00.000Z' // 01:30 EDT, before 01:30 EST.
  const batch = occurrence(await w.at(earlier), '2026-11-01', earlier)
  await w.reopen()
  w.add(FIRST + 1)
  const repeated = await w.at('2026-11-01T06:30:00.000Z')
  assert.deepEqual(digests(repeated), [batch])
  occurrence(repeated, '2026-11-01', earlier)
})

test('offline catch-up records only the latest missed occurrence, even before today’s due time', async (t) => {
  const w = await newDay(t, '2026-02-10T13:00:00.000Z')
  await w.at('2026-02-10T13:30:00.000Z')
  await w.reopen()
  const resumedAt = '2026-02-14T13:00:00.000Z'
  const caughtUp = await w.at(resumedAt)
  const batch = occurrence(caughtUp, '2026-02-13', '2026-02-13T14:00:00.000Z')
  assert.deepEqual([digests(caughtUp), batch.at], [[batch], at(resumedAt)])
  await w.reopen()
  assert.deepEqual(digests(await w.tick()), [batch])
})

test('disabling the daily digest parks a sealed digest without blocking important wakes; re-enabling retries it', async (t) => {
  const clock = { start: '2026-02-10T08:00:00Z', firstDue: '2026-02-10T09:00:00Z', nextDue: '2026-02-11T09:00:00Z' }
  const w = await attachedWorld(t, { start: clock.start })
  const { sent } = w
  w.sink.reply = WAKE_REPLY.pending
  const firstHeld = w.add(FIRST, { answer: VERDICT.ambiguous })
  await w.after(HANDOFF.sendGapMs)
  await w.at(clock.firstDue)
  assert.equal(sent.length, 1, 'enabled digest submits held mail')
  const [original] = sent
  assert.ok(original.text.includes(firstHeld))
  await w.set({ digestEnabled: false })
  w.add(FIRST + 1, { answer: VERDICT.ambiguous })
  await w.after(HANDOFF.sendGapMs)
  assert.deepEqual([digests(await w.at(clock.nextDue)).length, sent], [1, [original]], 'disabled: no new seal; the sealed digest stays parked')
  w.sink.reply = WAKE_REPLY.admitted
  const important = w.add(FIRST + 2, { answer: VERDICT.important })
  await w.after(HANDOFF.sendGapMs)
  await w.after(HANDOFF.sendGapMs)
  assert.equal(sent.length, 2, 'important mail still wakes without retrying the digest')
  includesMail(sent[1], [important])
  assert.notEqual(sent[1].dedupeKey, original.dedupeKey)
  await w.set({ digestEnabled: true })
  await w.after(HANDOFF.sendGapMs)
  assert.deepEqual([sent.length, sent[2].dedupeKey, sent[2].text], [3, original.dedupeKey, original.text], 'reenabling retries the original sealed digest')
})

test('TS-11 ON with no saved time zone reads and classifies; the daily request budget counts UTC dates (23:59:59.999 / 00:00:00.000 UTC)', async (t) => {
  const BUDGET = Object.freeze({ firstPass: 10, rest: 1 })
  const w = await attachedWorld(t, { start: '2026-02-10T23:59:29.999Z', owner: { timeZone: null, digestEnabled: false } })
  for (let uid = FIRST; uid <= BUDGET.firstPass + BUDGET.rest; uid++) w.add(uid)
  await w.at('2026-02-10T23:59:59.999Z') // the announced mail is read; one pass classifies ten
  assert.deepEqual(w.store.read().budget, { date: '2026-02-10', calls: BUDGET.firstPass, retryCalls: 0 })
  await w.at('2026-02-11T00:00:00.000Z') // the eleventh is classified on the next UTC date
  assert.deepEqual([w.store.read().budget, w.calls.classify.length], [{ date: '2026-02-11', calls: BUDGET.rest, retryCalls: 0 }, BUDGET.firstPass + BUDGET.rest])
})
