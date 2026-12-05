import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeConfig } from '../src/config-values.js'
import { includesMail, LIVE, liveWorld, SECOND_MS, VERDICT, WAKE_REPLY, world, ZONE } from './fixtures.mjs'

const NY = { timeZone: ZONE.newYork }
const FIRST = 1
const POLL_MS = LIVE.pollSeconds * SECOND_MS
const at = (dateTime) => Date.parse(dateTime)
const digests = (s) => s.batches.filter(({ kind }) => kind === 'digest')

async function newDay(t, start, config, { addMail = true } = {}) {
  const w = await world(t, { start, config: { ...NY, ...config } })
  w.classifier.available = false
  assert.equal((await w.tick()).lastDigest, null, 'first enable does not replay a prior occurrence')
  if (addMail) w.add(FIRST)
  return w
}

function occurrence(s, date, scheduled, { skipped = false } = {}) {
  assert.deepEqual(s.lastDigest, { date, at: at(scheduled), skipped })
  if (!skipped) {
    const batch = digests(s).find((b) => b.occurrence === date)
    assert.ok(batch, 'one digest for local date ' + date)
    assert.ok(batch.entries.length > 0)
    assert.ok(batch.entries.every(({ held }) => held))
    return batch
  }
  assert.ok(!digests(s).some((b) => b.occurrence === date), 'empty occurrence is not a batch')
}

test('shadow requires an explicit, valid owner timezone', () => {
  assert.throws(() => normalizeConfig({ mode: 'shadow' }))
  assert.throws(() => normalizeConfig({ mode: 'shadow', timeZone: 'Not/AZone' }))
  assert.equal(normalizeConfig({ mode: 'shadow', ...NY }).digestTime, '09:00')
})

test('default digest is due at 09:00 owner time once; restart and newly held mail do not duplicate it', async (t) => {
  const w = await newDay(t, '2026-02-10T13:00:00.000Z')
  const scheduled = '2026-02-10T14:00:00.000Z' // 09:00 EST, not 09:00 UTC.
  assert.deepEqual((await w.at('2026-02-10T13:59:59.999Z')).batches, [])
  const first = await w.at(scheduled)
  const batch = occurrence(first, '2026-02-10', scheduled)
  assert.equal(batch.at, at(scheduled))
  assert.equal(batch.entries.length, 1)
  await w.reopen()
  w.add(FIRST + 1)
  const later = await w.at('2026-02-10T15:00:00.000Z')
  assert.deepEqual(digests(later), [batch])
  const tomorrow = '2026-02-11T14:00:00.000Z'
  const next = await w.at(tomorrow)
  assert.equal(digests(next).length, 2)
  assert.notEqual(occurrence(next, '2026-02-11', tomorrow).id, batch.id)
  const ids = digests(next).flatMap((b) => b.entries.map((e) => e.email_id))
  assert.equal(ids.length, new Set(ids).size, 'recorded items are not repeated in later digests')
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
  assert.equal(skipped.lastDigest, null)
  assert.deepEqual(digests(skipped), [])
  assert.equal(skipped.counts.held, 1, 'skipping a date does not discard mail')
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
  const latestMissed = '2026-02-13T14:00:00.000Z'
  const caughtUp = await w.at(resumedAt)
  const batch = occurrence(caughtUp, '2026-02-13', latestMissed)
  assert.deepEqual(digests(caughtUp), [batch])
  assert.equal(batch.at, at(resumedAt))
  await w.reopen()
  assert.deepEqual(digests(await w.tick()), [batch])
})

// Live delivery of the daily digest is the held-only wake, scheduled on the separate Live plan clock.
for (const [label, digestTime, before, due, later, nextBefore, nextDue] of [
  ['default 09:00', undefined, '2026-02-10T13:59:59.999Z', '2026-02-10T14:00:00Z', '2026-02-10T15:00:00Z', '2026-02-11T13:59:59.999Z', '2026-02-11T14:00:00Z'],
  ['configured 10:25', '10:25', '2026-02-10T15:24:59.999Z', '2026-02-10T15:25:00Z', '2026-02-10T16:00:00Z', '2026-02-11T15:24:59.999Z', '2026-02-11T15:25:00Z'],
]) {
  test(label + ' Live held-only wake occurs once per owner-local day, even across restarts', async (t) => {
    const { w, sent } = await liveWorld(t, { start: '2026-02-10T13:00:00Z', timeZone: ZONE.newYork, digestTime, initialMode: 'live' })
    const held = w.add(FIRST, { answer: VERDICT.ambiguous })
    const routine = w.add(FIRST + 1)
    await w.after(POLL_MS)
    await w.at(before)
    assert.deepEqual(sent, [], 'not due in the owner timezone yet')
    await w.at(due)
    assert.equal(sent.length, 1)
    includesMail(sent[0], [held], [routine])
    await w.reopen()
    const another = w.add(FIRST + 2, { answer: VERDICT.ambiguous })
    await w.at(later)
    await w.at(nextBefore)
    assert.equal(sent.length, 1, 'restart and newly held work cannot repeat the local daily wake')
    await w.at(nextDue)
    assert.equal(sent.length, 2)
    assert.notEqual(sent[1].dedupeKey, sent[0].dedupeKey)
    includesMail(sent[1], [another], [held, routine])
  })
}

test('disabling the daily digest parks a sealed digest without blocking important wakes; re-enabling retries it', async (t) => {
  const clock = { start: '2026-02-10T08:00:00Z', firstDue: '2026-02-10T09:00:00Z', nextDue: '2026-02-11T09:00:00Z' }
  const { w, sent, sink, select } = await liveWorld(t, { start: clock.start, initialMode: 'live' })
  sink.reply = WAKE_REPLY.pending
  const firstHeld = w.add(FIRST, { answer: VERDICT.ambiguous })
  await w.after(LIVE.sendGapMs)
  await w.at(clock.firstDue)
  assert.equal(sent.length, 1, 'enabled digest submits held mail')
  const [original] = sent
  assert.ok(original.text.includes(firstHeld))

  await select('live', true, { digestEnabled: false })
  w.add(FIRST + 1, { answer: VERDICT.ambiguous })
  await w.after(LIVE.sendGapMs)
  const disabled = await w.at(clock.nextDue)
  assert.equal(disabled.batches.filter(({ kind }) => kind === 'digest').length, 1, 'disabled digest does not seal again')
  assert.deepEqual(sent, [original], 'previously sealed digest remains parked')

  sink.reply = WAKE_REPLY.admitted
  const important = w.add(FIRST + 2, { answer: VERDICT.important })
  await w.after(LIVE.sendGapMs)
  await w.after(LIVE.sendGapMs)
  assert.equal(sent.length, 2, 'important mail still wakes without retrying the digest')
  includesMail(sent[1], [important])
  assert.notEqual(sent[1].dedupeKey, original.dedupeKey)

  await select('live', true, { digestEnabled: true })
  await w.after(LIVE.sendGapMs)
  assert.equal(sent.length, 3)
  assert.deepEqual([sent[2].dedupeKey, sent[2].text], [original.dedupeKey, original.text], 'reenabling retries the original sealed digest')
})
