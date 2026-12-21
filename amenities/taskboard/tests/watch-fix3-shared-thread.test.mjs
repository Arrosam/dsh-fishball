// WATCH-FIX3 BLOCKING shared-thread regression: distinct messages in one conversation-scoped
// thread_id must stay distinct canonical provider records and never alias each other's ids.
// Expectations come from docs/design/watch-redesign/AUDIT-REAUDIT2.md (commit 046706e24), not the fix.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fingerprintReply } from '../src/watch/dedupe.js'
import { resolveProviderId } from '../src/watch/trusted-provider-ids.js'
import { activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, ok } from './watch-reaudit-fix-helpers.mjs'
import { recordsFor, recordsFromCalls, replyOf } from './watch-fix3-helpers.mjs'

const THREAD = 'thread-shared'
const M1 = Object.freeze({
  message_id: 'msg-1',
  thread_id: THREAD,
  provider_message_id: 'alt-1',
  subject: 'Re: Offsite venue options',
  from: 'Mia Chen <mia@example.com>',
  date: '2026-12-19T08:12:00.000Z',
  conversation: 'Re: Offsite venue options',
})
const M2 = Object.freeze({
  message_id: 'msg-2',
  thread_id: THREAD,
  provider_message_id: 'alt-2',
  subject: 'Re: Offsite venue options',
  from: 'Mia Chen <mia@example.com>',
  date: '2026-12-19T09:30:00.000Z',
  conversation: 'Re: Offsite venue options',
})
const M1_REPLY = replyOf({
  conversation: 'Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-19T08:12:00.000Z',
  excerpt: 'First message: I have placed a hold on the Harbour Room.',
})
const M2_REPLY = replyOf({
  conversation: 'Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-19T09:30:00.000Z',
  excerpt: 'Second message: confirming the hold.',
})

const recordById = (records, id) => records.find((record) => record.id === id)

test('FIX3-B3 shared thread: m1 and m2 in one tool result or separate results stay two distinct canonical records', () => {
  for (const [label, records] of [
    ['one tool result', recordsFor([M1, M2])],
    ['separate tool results', recordsFromCalls([[M1], [M2]])],
  ]) {
    assert.equal(records.length, 2, label + ': two messages sharing thread_id must stay two records: ' + JSON.stringify(records))
    const one = recordById(records, 'msg-1')
    const two = recordById(records, 'msg-2')
    assert.ok(one, label + ': canonical record msg-1 exists: ' + JSON.stringify(records))
    assert.ok(two, label + ': canonical record msg-2 exists: ' + JSON.stringify(records))
    assert.equal(records.filter((record) => record.id === 'msg-1').length, 1, label + ': exactly one msg-1 record')
    assert.equal(records.filter((record) => record.id === 'msg-2').length, 1, label + ': exactly one msg-2 record')
    for (const record of records) {
      assert.ok(record.id === 'msg-1' || record.id === 'msg-2', label + ': canonical id is the per-message id, not the thread id: ' + record.id)
    }
    const aliases1 = one.aliases ?? []
    const aliases2 = two.aliases ?? []
    assert.ok(aliases1.includes('alt-1'), label + ': msg-1 keeps its provider-message alias: ' + JSON.stringify(one))
    assert.ok(aliases2.includes('alt-2'), label + ': msg-2 keeps its provider-message alias: ' + JSON.stringify(two))
    for (const foreign of ['msg-2', 'alt-2']) {
      assert.equal(aliases1.includes(foreign), false, label + ': msg-1 must not alias ' + foreign + ': ' + JSON.stringify(one))
    }
    for (const foreign of ['msg-1', 'alt-1']) {
      assert.equal(aliases2.includes(foreign), false, label + ': msg-2 must not alias ' + foreign + ': ' + JSON.stringify(two))
    }
    assert.equal(one.subject, M1.subject, label + ': msg-1 subject')
    assert.equal(one.sender, M1.from, label + ': msg-1 sender')
    assert.equal(one.date, M1.date, label + ': msg-1 date')
    assert.equal(two.subject, M2.subject, label + ': msg-2 subject')
    assert.equal(two.sender, M2.from, label + ': msg-2 sender')
    assert.equal(two.date, M2.date, label + ': msg-2 date differs from msg-1')
  }
})

test('FIX3-B3 shared thread: resolving m1 then m2 with dates gives distinct ids/fingerprints and both finish found (no reject, no duplicate collision)', async (t) => {
  const records = recordsFor([M1, M2])
  const resolved1 = resolveProviderId({ ...M1_REPLY, evidence: 'message id: msg-1' }, records)
  assert.equal(resolved1.reject, undefined, 'm1 claim with matching date must not reject: ' + JSON.stringify(resolved1))
  assert.equal(resolved1.id, 'msg-1', 'm1 resolves to msg-1')
  const resolved2 = resolveProviderId({ ...M2_REPLY, evidence: 'message id: msg-2' }, records)
  assert.equal(resolved2.reject, undefined, 'm2 claim with matching date must not reject: ' + JSON.stringify(resolved2))
  assert.equal(resolved2.id, 'msg-2', 'm2 resolves to msg-2')
  const fp1 = fingerprintReply(M1_REPLY, resolved1.id)
  const fp2 = fingerprintReply(M2_REPLY, resolved2.id)
  assert.notEqual(fp1, fp2, 'distinct messages must produce distinct fingerprints')

  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, {
    input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }),
    occurrenceAt: '2026-12-24T20:00:00.000Z',
    messageId: 'msg-schedule-shared-1',
    sessionId: 'sess-shared-1',
  })
  const occ2 = '2026-12-24T21:00:00.000Z'
  const receipt2 = {
    scheduledAt: occ2,
    deliveredAt: '2026-12-24T21:00:05.000Z',
    messageId: 'msg-schedule-shared-2',
    targetSessionId: 'sess-shared-2',
  }
  h.setHistory({ records: [a.receipt, receipt2] })
  h.setClock(Date.parse('2026-12-24T20:01:00.000Z'))
  const first = await h.coordinator.finish({
    ...a.request(foundResult({ ...M1_REPLY, evidence: 'message id: msg-1' })),
    providerRecords: records,
  })
  ok(first, 'm1 finish')
  assert.equal(first.outcome, 'found', 'm1 finish is found')
  h.setClock(Date.parse('2026-12-24T21:01:00.000Z'))
  const second = await h.coordinator.finish({
    ...a.request(foundResult({ ...M2_REPLY, evidence: 'message id: msg-2' }), {
      occurrenceAt: occ2, messageId: 'msg-schedule-shared-2', sessionId: 'sess-shared-2',
    }),
    providerRecords: records,
  })
  ok(second, 'm2 finish')
  assert.equal(second.outcome, 'found', 'm2 finish must be found, not a duplicate collision with m1: ' + JSON.stringify(second))
  assert.equal(h.delivered.length, 2, 'both distinct replies notify')
  const watch = h.watch(a.taskId)
  const run1 = watch.runs.find((run) => run.occurrenceAt === Date.parse(a.occurrenceAt))
  const run2 = watch.runs.find((run) => run.occurrenceAt === Date.parse(occ2))
  assert.ok(run1?.reply?.fingerprint, 'm1 run has a fingerprint: ' + JSON.stringify(run1))
  assert.ok(run2?.reply?.fingerprint, 'm2 run has a fingerprint: ' + JSON.stringify(run2))
  assert.equal(run1.reply.fingerprint, fp1, 'm1 fingerprint uses trusted canonical msg-1')
  assert.equal(run2.reply.fingerprint, fp2, 'm2 fingerprint uses trusted canonical msg-2')
  assert.notEqual(run1.reply.fingerprint, run2.reply.fingerprint, 'm1 and m2 fingerprints differ')
  assert.equal(watch.notified.length, 2, 'both fingerprints recorded as notified')
  assert.deepEqual(watch.notified.map((entry) => entry.fingerprint).sort(), [fp1, fp2].sort(), 'notified holds both distinct fingerprints')
  assert.equal((watch.pending?.notifications ?? []).length, 0, 'no pending intents left')
})

test('FIX3-B3 shared thread: m2 without date metadata resolves by its own keyed claim and finish stays found, never collapsing to msg-1', async (t) => {
  const records = recordsFor([M1, M2])
  const { receivedAt: _omitted, ...m2NoDate } = M2_REPLY
  for (const evidence of ['message id: msg-2', 'provider-id: alt-2', 'provider_id=alt-2']) {
    const resolved = resolveProviderId({ ...m2NoDate, evidence }, records)
    assert.equal(resolved.reject, undefined, evidence + ': m2 without date must not reject: ' + JSON.stringify(resolved))
    assert.equal(resolved.id, 'msg-2', evidence + ': m2 without date must resolve to msg-2, not msg-1')
  }
  const unkeyed = resolveProviderId(m2NoDate, records)
  assert.notEqual(unkeyed.id, 'msg-1', 'unkeyed m2 without date must not collapse onto msg-1: ' + JSON.stringify(unkeyed))
  if (unkeyed.reject === undefined) assert.equal(unkeyed.id, 'msg-2', 'if unkeyed resolution succeeds it must identify msg-2')

  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, {
    input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }),
    occurrenceAt: '2026-12-24T20:00:00.000Z',
    messageId: 'msg-schedule-nodate-1',
    sessionId: 'sess-nodate-1',
  })
  const occ2 = '2026-12-24T21:00:00.000Z'
  const receipt2 = {
    scheduledAt: occ2,
    deliveredAt: '2026-12-24T21:00:05.000Z',
    messageId: 'msg-schedule-nodate-2',
    targetSessionId: 'sess-nodate-2',
  }
  h.setHistory({ records: [a.receipt, receipt2] })
  h.setClock(Date.parse('2026-12-24T20:01:00.000Z'))
  const first = await h.coordinator.finish({
    ...a.request(foundResult({ ...M1_REPLY, evidence: 'message id: msg-1' })),
    providerRecords: records,
  })
  ok(first, 'm1 finish')
  assert.equal(first.outcome, 'found')
  h.setClock(Date.parse('2026-12-24T21:01:00.000Z'))
  const noDateResult = foundResult({ ...m2NoDate, evidence: 'message id: msg-2' })
  delete noDateResult.reply.receivedAt
  const second = await h.coordinator.finish({
    ...a.request(noDateResult, { occurrenceAt: occ2, messageId: 'msg-schedule-nodate-2', sessionId: 'sess-nodate-2' }),
    providerRecords: records,
  })
  ok(second, 'm2 finish without date metadata')
  assert.equal(second.outcome, 'found', 'm2 without date must not collide with m1 or reject: ' + JSON.stringify(second))
  const watch = h.watch(a.taskId)
  const run1 = watch.runs.find((run) => run.occurrenceAt === Date.parse(a.occurrenceAt))
  const run2 = watch.runs.find((run) => run.occurrenceAt === Date.parse(occ2))
  assert.equal(run1?.reply?.fingerprint, fingerprintReply(M1_REPLY, 'msg-1'))
  assert.equal(run2?.reply?.fingerprint, fingerprintReply(m2NoDate, 'msg-2'), 'm2 fingerprint uses its own canonical id even without date')
  assert.notEqual(run1.reply.fingerprint, run2.reply.fingerprint)
  assert.equal(h.delivered.length, 2)
})

test('FIX3-B3 shared thread: explicitly keyed claims never rotate onto another message without metadata proof', () => {
  const records = recordsFor([M1, M2])
  const crossClaims = [
    ['m1 reply claiming msg-2', { ...M1_REPLY, evidence: 'message id: msg-2' }],
    ['m1 reply claiming alt-2', { ...M1_REPLY, evidence: 'provider-id: alt-2' }],
    ['m2 reply claiming msg-1', { ...M2_REPLY, evidence: 'message id: msg-1' }],
    ['m2 reply claiming alt-1', { ...M2_REPLY, evidence: 'provider-id: alt-1' }],
    ['m2 reply claiming an unrecorded id', { ...M2_REPLY, evidence: 'message id: msg-ghost' }],
  ]
  for (const [label, reply] of crossClaims) {
    const resolved = resolveProviderId(reply, records)
    assert.equal(resolved.reject, true, label + ' must reject: ' + JSON.stringify(resolved))
    assert.equal(resolved.id, undefined, label + ' must not rotate to any message id')
  }
  const threadOnM1 = resolveProviderId({ ...M1_REPLY, evidence: 'thread_id=thread-shared' }, records)
  assert.notEqual(threadOnM1.id, 'msg-2', 'thread_id claim on m1 reply must not rotate to msg-2: ' + JSON.stringify(threadOnM1))
  assert.ok(threadOnM1.reject === true || threadOnM1.id === 'msg-1', 'thread_id claim resolves msg-1 only with matching metadata or rejects: ' + JSON.stringify(threadOnM1))
  const threadOnM2 = resolveProviderId({ ...M2_REPLY, evidence: 'thread_id=thread-shared' }, records)
  assert.notEqual(threadOnM2.id, 'msg-1', 'thread_id claim on m2 reply must not rotate to msg-1: ' + JSON.stringify(threadOnM2))
  assert.ok(threadOnM2.reject === true || threadOnM2.id === 'msg-2', 'thread_id claim resolves msg-2 only with matching metadata or rejects: ' + JSON.stringify(threadOnM2))

  const threadOnlyM2 = {
    thread_id: THREAD,
    subject: M2.subject,
    from: M2.from,
    date: M2.date,
    conversation: M2.conversation,
  }
  const mixed = recordsFromCalls([[M1], [threadOnlyM2]])
  assert.equal(mixed.length, 2, 'm1 full record plus differing m2 thread-only record stay separate: ' + JSON.stringify(mixed))
  const claimedM1ForM2 = resolveProviderId({ ...M2_REPLY, evidence: 'message id: msg-1' }, mixed)
  assert.equal(claimedM1ForM2.reject, true, 'm2 reply claiming msg-1 must reject when date metadata disagrees: ' + JSON.stringify(claimedM1ForM2))
  assert.notEqual(claimedM1ForM2.id, 'msg-1')
})

test('FIX3-B3 thread-only records merge across separate tool results only when metadata proves the same message', () => {
  const threadOnly = {
    thread_id: 'thread-only-1',
    subject: 'Re: Offsite venue options',
    from: 'Mia Chen <mia@example.com>',
    date: '2026-12-19T08:12:00.000Z',
    conversation: 'Re: Offsite venue options',
  }
  for (const [label, records] of [
    ['separate tool results', recordsFromCalls([[threadOnly], [clone(threadOnly)]])],
    ['same tool result', recordsFor([threadOnly, clone(threadOnly)])],
  ]) {
    assert.equal(records.length, 1, label + ': identical-metadata thread-only records prove one message and merge: ' + JSON.stringify(records))
    assert.equal(records[0].id, 'thread-only-1', label + ': canonical fallback is the thread id when no per-message id exists')
    assert.equal(records[0].subject, threadOnly.subject, label + ': subject preserved')
    assert.equal(records[0].sender, threadOnly.from, label + ': sender preserved')
    assert.equal(records[0].date, threadOnly.date, label + ': date preserved')
  }

  const differing = [
    ['date', { ...threadOnly, date: '2026-12-19T09:30:00.000Z' }],
    ['sender', { ...threadOnly, from: 'Eve <eve@example.com>' }],
    ['subject', { ...threadOnly, subject: 'Re: Quarterly budget review', conversation: 'Re: Quarterly budget review' }],
  ]
  for (const [field, other] of differing) {
    const signatures = [threadOnly, other]
      .map((item) => JSON.stringify([item.subject, item.from, item.date]))
      .sort()
    for (const [label, records] of [
      ['separate tool results', recordsFromCalls([[threadOnly], [other]])],
      ['same tool result', recordsFor([threadOnly, other])],
    ]) {
      assert.equal(records.length, 2, label + ': thread-only records with differing ' + field + ' must not merge: ' + JSON.stringify(records))
      const actual = records.map((record) => JSON.stringify([record.subject, record.sender, record.date])).sort()
      assert.deepEqual(actual, signatures, label + ': both metadata sets retained for differing ' + field)
    }
  }

  const threadSameM1 = {
    thread_id: THREAD,
    subject: M1.subject,
    from: M1.from,
    date: M1.date,
    conversation: M1.conversation,
  }
  for (const [label, records] of [
    ['full then thread-only', recordsFromCalls([[M1], [threadSameM1]])],
    ['thread-only then full', recordsFromCalls([[threadSameM1], [M1]])],
  ]) {
    assert.equal(records.length, 1, label + ': thread-only record with identical metadata folds into the per-message record: ' + JSON.stringify(records))
    assert.equal(records[0].id, 'msg-1', label + ': per-message id stays canonical over thread-only id')
    assert.ok((records[0].aliases ?? []).includes('alt-1'), label + ': provider-message alias retained')
    assert.ok((records[0].aliases ?? []).includes(THREAD), label + ': thread alias retained')
    assert.equal(records[0].date, M1.date, label + ': metadata is msg-1 metadata')
  }

  const threadOnlyM2 = {
    thread_id: THREAD,
    subject: M2.subject,
    from: M2.from,
    date: M2.date,
    conversation: M2.conversation,
  }
  const mixed = recordsFromCalls([[M1], [threadOnlyM2]])
  assert.equal(mixed.length, 2, 'thread-only record with differing metadata must not fold into another message in the same thread: ' + JSON.stringify(mixed))
  const msg1Record = recordById(mixed, 'msg-1')
  assert.ok(msg1Record, 'msg-1 record remains')
  assert.equal(msg1Record.date, M1.date, 'msg-1 keeps its own metadata')
  assert.equal(mixed.some((record) => record.date === M2.date), true, 'm2 thread-only metadata remains a separate record')

  const twin = { ...M1, message_id: 'msg-twin', provider_message_id: 'alt-twin' }
  for (const [label, records] of [
    ['same tool result', recordsFor([M1, twin])],
    ['separate tool results', recordsFromCalls([[M1], [twin]])],
  ]) {
    assert.equal(records.length, 2, label + ': distinct per-message ids must never fold even with identical metadata and shared thread: ' + JSON.stringify(records))
    assert.ok(recordById(records, 'msg-1'), label + ': msg-1 canonical record exists')
    assert.ok(recordById(records, 'msg-twin'), label + ': msg-twin canonical record exists')
  }
})
