// WATCH-FIX3 MINOR metadataMatch regression: legitimate wording (Subject: Re:, sender display/address
// variants) must not be rejected; genuine metadata mismatches still reject with a safe hint naming the field.
// Expectations come from docs/design/watch-redesign/AUDIT-REAUDIT2.md (commit 046706e24), not the fix.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveProviderId } from '../src/watch/trusted-provider-ids.js'
import { activeWatch, coordinatorHarness, foundResult, makeWatchInput, ok } from './watch-reaudit-fix-helpers.mjs'
import { recordsFor, replyOf } from './watch-fix3-helpers.mjs'

const RECORD = Object.freeze({
  message_id: 'meta-1',
  thread_id: 'thread-meta-1',
  subject: 'Offsite venue options',
  from: 'Mia <mia@example.com>',
  date: '2026-12-19T08:12:00.000Z',
  conversation: 'Offsite venue options',
})
const CLAIM = 'message id: meta-1'
const BASE_REPLY = replyOf({
  conversation: 'Offsite venue options',
  sender: 'Mia',
  receivedAt: '2026-12-19T08:12:00.000Z',
  evidence: CLAIM,
})
const recordOf = (overrides = {}) => ({ ...RECORD, ...overrides })

test('FIX3-M3 metadata acceptance: subject/conversation prefixes normalize and sender display/address variants match', () => {
  const acceptance = [
    ['Subject: label on reply', {}, { conversation: 'Subject: Offsite venue options' }],
    ['Subject: Re: on reply vs plain record subject', {}, { conversation: 'Subject: Re: Offsite venue options' }],
    ['Re: prefix on reply', {}, { conversation: 'Re: Offsite venue options' }],
    ['Fwd: prefix on reply', {}, { conversation: 'Fwd: Offsite venue options' }],
    ['Fw: prefix on reply', {}, { conversation: 'Fw: Offsite venue options' }],
    ['nested RE: Fwd: prefixes on reply', {}, { conversation: 'RE: Fwd: Offsite venue options' }],
    ['record Re: prefix vs plain reply', { subject: 'Re: Offsite venue options' }, { conversation: 'Offsite venue options' }],
    ['both record and reply carry Re: prefixes', { subject: 'Re: Offsite venue options' }, { conversation: 'Subject: Re: Offsite venue options' }],
    ['record conversation only vs Subject: Re: reply', { subject: undefined, conversation: 'Offsite venue options' }, { conversation: 'Subject: Re: Offsite venue options' }],
    ['reply display name only: Mia vs Mia <mia@example.com>', {}, { sender: 'Mia' }],
    ['reply bare address only', {}, { sender: 'mia@example.com' }],
    ['reply uppercase address', {}, { sender: 'Mia <MIA@EXAMPLE.COM>' }],
    ['record display+address vs reply address only', { from: 'Mia Chen <mia@example.com>' }, { sender: 'mia@example.com' }],
    ['record display+address vs reply display only', { from: 'Mia Chen <mia@example.com>' }, { sender: 'Mia Chen' }],
    ['record address only vs reply display+address', { from: 'mia@example.com' }, { sender: 'Mia <mia@example.com>' }],
    ['same address with different display name', { from: 'Mia Chen <mia@example.com>' }, { sender: 'Mia <mia@example.com>' }],
    ['whitespace around sender', { from: 'Mia Chen <mia@example.com>' }, { sender: '  Mia Chen <mia@example.com>  ' }],
  ]
  for (const [label, recordOverrides, replyOverrides] of acceptance) {
    const records = recordsFor([recordOf(recordOverrides)])
    const reply = { ...BASE_REPLY, ...replyOverrides }
    const resolved = resolveProviderId(reply, records)
    assert.equal(resolved.reject, undefined, label + ': legitimate wording must not reject: ' + JSON.stringify(resolved))
    assert.equal(resolved.id, 'meta-1', label + ': resolves to the corroborating record')
  }
})

test('FIX3-M3 metadata acceptance through finish: Subject: Re: wording and display-name sender variant are accepted as found', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, {
    input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }),
  })
  const records = recordsFor([RECORD])
  const reply = {
    ...BASE_REPLY,
    conversation: 'Subject: Re: Offsite venue options',
    sender: 'Mia',
    evidence: CLAIM,
  }
  const result = await h.coordinator.finish({
    ...a.request(foundResult(reply)),
    providerRecords: records,
  })
  ok(result, 'finish with normalized subject/sender wording')
  assert.equal(result.outcome, 'found', 'legitimate wording is a found reply: ' + JSON.stringify(result))
  assert.equal(h.delivered.length, 1, 'one report delivered')
})

const mismatches = [
  {
    label: 'sender',
    record: {},
    reply: { sender: 'Eve <eve@example.com>' },
    hintPattern: /sender/i,
    secrets: ['mia@example.com', 'eve@example.com', 'meta-1'],
  },
  {
    label: 'conversation',
    record: {},
    reply: { conversation: 'Quarterly budget review' },
    hintPattern: /conversation|subject/i,
    secrets: ['Offsite venue options', 'Quarterly budget review', 'meta-1'],
  },
  {
    label: 'date',
    record: {},
    reply: { receivedAt: '2026-12-19T09:45:00.000Z' },
    hintPattern: /date|received/i,
    secrets: ['08:12', '09:45', '2026-12-19T', 'meta-1'],
  },
]

for (const variant of mismatches) {
  test('FIX3-M3 metadata mismatch (' + variant.label + '): rejection still happens and refusal hint names ' + variant.label + ' safely', async (t) => {
    const records = recordsFor([recordOf(variant.record)])
    const reply = { ...BASE_REPLY, ...variant.reply }
    const resolved = resolveProviderId(reply, records)
    assert.equal(resolved.reject, true, variant.label + ' mismatch must reject: ' + JSON.stringify(resolved))

    const h = await coordinatorHarness(t)
    const a = await activeWatch(h, {
      input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }),
    })
    const result = await h.coordinator.finish({
      ...a.request(foundResult(reply)),
      providerRecords: records,
    })
    assert.equal(result.ok, false, variant.label + ' mismatch finish refuses: ' + JSON.stringify(result))
    assert.equal(result.code, 'invalid', variant.label + ' refusal code')
    assert.equal(typeof result.hint, 'string', variant.label + ' refusal must include a clearer hint: ' + JSON.stringify(result))
    assert.ok(result.hint.length > 0, variant.label + ' hint is non-empty')
    assert.match(result.hint, variant.hintPattern, variant.label + ' hint must name the mismatched metadata field: ' + result.hint)
    for (const secret of variant.secrets) {
      assert.equal(result.hint.includes(secret), false, variant.label + ' hint must not leak ' + secret + ': ' + result.hint)
    }
    assert.equal(result.field === 'result.reply.evidence' && !result.hint, false, 'refusal is not vague evidence-only')
    assert.equal(h.delivered.length, 0, variant.label + ' mismatch sends no notification')
    const watch = h.watch(a.taskId)
    assert.equal(watch.runs.length, 0, variant.label + ' mismatch commits no run')
    assert.equal((watch.pending?.notifications ?? []).length, 0, variant.label + ' mismatch queues no pending intent')
  })
}
