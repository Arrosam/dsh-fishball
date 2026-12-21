// Watch slice A stop-rule decision table and fingerprint/dedupe tests.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateStop, stopRulesView } from '../../src/watch/stop.js'
import {
  fingerprintReply, isDuplicateFingerprint, normalizeSender, normalizeConversation,
  normalizeText, trustedMessageId, receivedAtMinute, notifyFingerprint, runForFingerprint,
} from '../../src/watch/dedupe.js'
import { NOW, makeWatchInput } from './helpers.mjs'

const watchWithStop = (stop, extra = {}) => ({ ...makeWatchInput({ stop }), id: 'w_1', ...extra })
const docOf = (...tasks) => ({ tasks })
const openWork = docOf({ id: 't_work', kind: 'work', status: 'in_progress' })
const doneWork = docOf({ id: 't_work', kind: 'work', status: 'done' })
const droppedWork = docOf({ id: 't_work', kind: 'work', status: 'dropped' })

test('evaluateStop decision table: reply condition is met by a newly accepted reply or an existing firstReplyAt', () => {
  const replyWatch = watchWithStop({ whenReplyReceived: true })
  assert.deepEqual(evaluateStop(replyWatch, { now: NOW }), { met: false, reason: null })
  assert.deepEqual(evaluateStop(replyWatch, { now: NOW, replyAccepted: false }), { met: false, reason: null })
  assert.deepEqual(evaluateStop(replyWatch, { now: NOW, replyAccepted: true }), { met: true, reason: 'reply_received' })
  assert.deepEqual(evaluateStop({ ...replyWatch, firstReplyAt: 123 }, { now: NOW }), { met: true, reason: 'reply_received' }, 'an already accepted reply remains a met stop condition')
  const noReplyWatch = watchWithStop({ notAfter: { date: '2026-12-31' } })
  assert.deepEqual(evaluateStop(noReplyWatch, { now: NOW, replyAccepted: true }), { met: false, reason: null }, 'replyAccepted without whenReplyReceived does not stop')
})

test('evaluateStop decision table: whenTaskClosed is met by done or dropped work task only', () => {
  const watch = watchWithStop({ whenTaskClosed: 't_work' })
  for (const [label, doc, expected] of [
    ['done', doneWork, { met: true, reason: 'task_closed' }],
    ['dropped', droppedWork, { met: true, reason: 'task_closed' }],
    ['still in progress', openWork, { met: false, reason: null }],
    ['task missing', docOf(), { met: false, reason: null }],
    ['watching task with same id', docOf({ id: 't_work', kind: 'watching', status: 'watching' }), { met: false, reason: null }],
  ]) assert.deepEqual(evaluateStop(watch, { now: NOW, doc }), expected, label)
  assert.deepEqual(evaluateStop(watch, { now: NOW, taskById: (id) => (id === 't_work' ? { id, kind: 'work', status: 'done' } : undefined) }), { met: true, reason: 'task_closed' }, 'taskById lookup is equivalent to doc.tasks')
})

test('evaluateStop decision table: notAfter date is inclusive in the Watch timezone and OR priority is reply > task > date', () => {
  const dateWatch = (date, timeZone = 'Pacific/Auckland') => watchWithStop({ notAfter: { date } }, { schedule: { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '17:00' }, timeZone } })
  assert.deepEqual(evaluateStop(dateWatch('2026-12-24'), { now: NOW }), { met: false, reason: null }, 'checks on the date itself remain allowed')
  assert.deepEqual(evaluateStop(dateWatch('2026-12-23'), { now: NOW }), { met: true, reason: 'date_reached' })
  assert.deepEqual(evaluateStop(dateWatch('2026-12-25'), { now: NOW }), { met: false, reason: null })
  // NOW is 2026-12-24T00:00Z = Dec 23 16:00 in Los Angeles.
  assert.deepEqual(evaluateStop(dateWatch('2026-12-23', 'America/Los_Angeles'), { now: NOW }), { met: false, reason: null })
  assert.deepEqual(evaluateStop(dateWatch('2026-12-22', 'America/Los_Angeles'), { now: NOW }), { met: true, reason: 'date_reached' })
  assert.deepEqual(evaluateStop(dateWatch('2026-12-23'), { now: Date.parse('2026-12-24T11:00:00Z') }), { met: true, reason: 'date_reached' }, 'past local midnight after Dec 24 ends')
  const all = watchWithStop({ whenReplyReceived: true, whenTaskClosed: 't_work', notAfter: { date: '2026-12-23' } })
  assert.deepEqual(evaluateStop(all, { now: NOW, doc: openWork, replyAccepted: true }), { met: true, reason: 'reply_received' })
  assert.deepEqual(evaluateStop(all, { now: NOW, doc: doneWork }), { met: true, reason: 'task_closed' })
  assert.deepEqual(evaluateStop(all, { now: NOW, doc: openWork }), { met: true, reason: 'date_reached' })
  assert.deepEqual(evaluateStop(watchWithStop({}), { now: NOW }), { met: false, reason: null }, 'no conditions is never met')
})

test('stopRulesView renders one rule per condition with detail and met flags', () => {
  const watch = watchWithStop({ whenReplyReceived: true, whenTaskClosed: 't_work', notAfter: { date: '2026-12-23' } })
  const view = stopRulesView(watch, { now: NOW, doc: doneWork })
  assert.deepEqual(view, [
    { kind: 'reply_received', detail: 'A reply is received', met: false },
    { kind: 'task_closed', detail: 't_work', met: true },
    { kind: 'date_reached', detail: '2026-12-23', met: true },
  ])
  const withReply = stopRulesView({ ...watch, firstReplyAt: NOW }, { now: NOW, doc: openWork })
  assert.deepEqual(withReply.map((r) => [r.kind, r.met]), [['reply_received', true], ['task_closed', false], ['date_reached', true]])
  assert.deepEqual(stopRulesView(watchWithStop({}), { now: NOW }), [], 'no stop conditions renders no rules')
})

test('dedupe normalization: whitespace/NFC text, sender address lowercase, conversation, receivedAt minute', () => {
  assert.equal(normalizeText('  Hello\t  WORLD \n'), 'Hello WORLD')
  assert.equal(normalizeText('e\u0301'), 'é')
  assert.equal(normalizeText(null), '')
  assert.equal(normalizeText(undefined), '')
  assert.equal(normalizeSender('Mia Chen <Mia@Example.COM>'), 'Mia Chen <mia@example.com>')
  assert.equal(normalizeSender('  Mia   Chen <mia@example.com> '), 'Mia Chen <mia@example.com>')
  assert.equal(normalizeSender('MIA@EXAMPLE.COM'), 'mia@example.com')
  assert.equal(normalizeSender('Mia Chen'), 'Mia Chen')
  assert.equal(normalizeSender(null), '')
  assert.equal(normalizeConversation('  Subject:   Re:   Offsite   options '), 'Subject: Re: Offsite options')
  assert.equal(normalizeConversation(null), '')
  assert.equal(receivedAtMinute('2026-12-24T08:12:33.000Z'), '2026-12-24T08:12')
  assert.equal(receivedAtMinute('2026-12-24T09:12:59+01:00'), '2026-12-24T08:12')
  assert.equal(receivedAtMinute('not-a-date'), 'not-a-date')
  assert.equal(receivedAtMinute(null), '')
})

test('fingerprintReply trusts only a host-supplied provider id; free-form evidence is ignored and the fallback uses normalized reply content', () => {
  const base = {
    source: 'slack:fixture', conversation: 'Re: venue', sender: 'Mia <mia@example.com>',
    receivedAt: '2026-12-24T08:12:00Z', excerpt: 'Hello', evidence: 'message-id:<abc@example>',
  }
  assert.equal(trustedMessageId('message-id:<abc@example>'), 'abc@example')
  assert.equal(trustedMessageId('Message-ID: <abc@example>'), 'abc@example')
  assert.equal(trustedMessageId('<abc@example>'), 'abc@example')
  assert.equal(trustedMessageId('permalink https://example.test/message/1'), '')
  assert.equal(trustedMessageId(null), '')
  const fp = fingerprintReply(base, 'abc@example')
  assert.match(fp, /^sha256:[0-9a-f]{64}$/)
  assert.equal(fp, fingerprintReply({ ...base, evidence: 'varying free-form evidence', conversation: 'Different subject', sender: 'Someone <other@example.com>', receivedAt: '2020-01-01T00:00:00Z', excerpt: 'Different text' }, 'abc@example'), 'the same host-trusted provider id dominates wording and model evidence')
  assert.notEqual(fp, fingerprintReply({ ...base, evidence: 'message-id:<abc@example>' }, 'other@example'), 'a different host-trusted provider id is a different fingerprint')
  assert.notEqual(fingerprintReply(base), fp, 'free-form evidence alone is never treated as a trusted provider id')
  assert.equal(fingerprintReply({ ...base, evidence: 'message-id:<abc@example>' }), fingerprintReply({ ...base, evidence: 'message-id:<other@example>' }), 'fallback does not hash model-supplied evidence')
  const fallback = { ...base, evidence: 'permalink https://example.test/thread/7' }
  const fallbackFp = fingerprintReply(fallback)
  assert.match(fallbackFp, /^sha256:[0-9a-f]{64}$/)
  assert.equal(fallbackFp, fingerprintReply({
    ...fallback, conversation: '  Re:   venue ', sender: '  Mia  <MIA@EXAMPLE.COM> ',
    receivedAt: '2026-12-24T08:12:59Z', excerpt: '  Hello  ',
  }), 'fallback canonicalizes whitespace, address case and receivedAt minute')
  assert.notEqual(fallbackFp, fingerprintReply({ ...fallback, excerpt: 'Hello!' }))
  assert.notEqual(fallbackFp, fingerprintReply({ ...fallback, receivedAt: '2026-12-24T08:13:00Z' }))
  assert.notEqual(fallbackFp, fingerprintReply({ ...fallback, sender: 'Other <mia@example.com>' }))
  assert.notEqual(fallbackFp, fingerprintReply({ ...fallback, source: 'slack:second' }))
})

test('dedupe ledger: isDuplicateFingerprint, runForFingerprint and bounded notifyFingerprint (latest 100)', () => {
  const watch = { notified: [{ fingerprint: 'fp1', runId: 'wr_1', at: 1 }], pending: { notification: { fingerprint: 'fp2', reportId: 'wn_1', at: 2 } } }
  assert.equal(isDuplicateFingerprint(watch, 'fp1'), true)
  assert.equal(isDuplicateFingerprint(watch, 'fp2'), true, 'pending notification also suppresses duplicate notification')
  assert.equal(isDuplicateFingerprint(watch, 'fp3'), false)
  assert.equal(isDuplicateFingerprint({}, 'fp1'), false)
  assert.equal(isDuplicateFingerprint(watch, undefined), false)
  const runs = { runs: [{ runId: 'wr_1', reply: { fingerprint: 'fp1' } }, { runId: 'wr_2', reply: { fingerprint: 'fp2' } }] }
  assert.equal(runForFingerprint(runs, 'fp2')?.runId, 'wr_2')
  assert.equal(runForFingerprint(runs, 'missing'), undefined)
  assert.equal(runForFingerprint({ runs: [] }, 'fp1'), undefined)
  let list = []
  for (let i = 0; i < 3; i += 1) list = notifyFingerprint(list, { fingerprint: 'f' + i, runId: 'wr_' + i, at: i }, 3)
  assert.deepEqual(list.map((entry) => entry.fingerprint), ['f0', 'f1', 'f2'])
  list = notifyFingerprint(list, { fingerprint: 'f3', runId: 'wr_3', at: 3 }, 3)
  assert.deepEqual(list.map((entry) => entry.fingerprint), ['f1', 'f2', 'f3'], 'oldest entry is dropped at the limit')
  const deduped = notifyFingerprint(list, { fingerprint: 'f2', runId: 'wr_dup', at: 99 }, 3)
  assert.equal(deduped.filter((entry) => entry.fingerprint === 'f2').length, 1, 'existing fingerprint is not duplicated')
  assert.equal(deduped.find((entry) => entry.fingerprint === 'f2').runId, 'wr_2', 'first ledger entry is kept')
  let big = []
  for (let i = 0; i < 105; i += 1) big = notifyFingerprint(big, { fingerprint: 'k' + i, runId: 'wr_' + i, at: i })
  assert.equal(big.length, 100, 'default limit keeps the latest 100 fingerprints')
  assert.equal(big[0].fingerprint, 'k5')
  assert.equal(big[99].fingerprint, 'k104')
  assert.notEqual(big, list, 'notifyFingerprint returns a new array')
})
