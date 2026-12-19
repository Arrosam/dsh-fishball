// B3 re-audit tests: trusted provider ids captured from real-shaped DSH session events,
// metadata-bound alias resolution, finish-plugin/Host-port forwarding, and coordinator dedupe.
// Expectations are derived from the re-audit finding text, not from production implementation.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'

import { activeWatch, clone, coordinatorHarness, makeWatchInput, SCHEDULED_AT } from './watch-slice-a/helpers.mjs'
import { createWatchHostPort } from '../src/watch/host-port.js'
import {
  WATCH_FINISH_REFUSAL,
  WATCH_HOST_PORT,
  WATCH_SCHEDULE_MESSAGE,
  WATCH_SCHEDULE_MESSAGE_FIXTURES,
  WATCH_TOOL,
} from '../src/watch/contract.js'
import { claimedProviderId, collectTrustedProviderRecords, resolveProviderId } from '../src/watch/trusted-provider-ids.js'

const WATCH_DIR = path.join(import.meta.dirname, '..', 'src', 'watch')
let finishPlugin

before(async () => {
  finishPlugin = await importBound(path.join(WATCH_DIR, 'finish-plugin.js'))
})

const SOURCE = 'gmail:personal'
const GMAIL_METADATA_TOOL = 'mcp__gmail-imap__list_emails_metadata'
const MIA = Object.freeze({
  message_id: 'msg-1',
  thread_id: 'thread-1',
  email_id: 'email-1',
  subject: 'Re: Offsite venue options',
  from: 'Mia Chen <mia@example.com>',
  date: '2026-12-19T08:12:00.000Z',
  conversation: 'Re: Offsite venue options',
})
const NEWSLETTER = Object.freeze({
  message_id: 'other-msg-2',
  thread_id: 'other-thread-2',
  email_id: 'other-email-2',
  subject: 'Weekly newsletter',
  from: 'News Bot <news@example.com>',
  received_at: '2026-12-18T06:00:00.000Z',
  conversation: 'Weekly newsletter',
})
const MIA_REPLY = Object.freeze({
  source: SOURCE,
  conversation: 'Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-19T08:12:00.000Z',
  excerpt: 'The Harbour Room is available on 14 March; I have placed a hold.',
  evidence: 'Seen in the mailbox',
})
const NEWSLETTER_REPLY = Object.freeze({
  source: SOURCE,
  conversation: 'Weekly newsletter',
  sender: 'News Bot <news@example.com>',
  receivedAt: '2026-12-18T06:00:00.000Z',
  excerpt: 'This week in the neighbourhood.',
  evidence: 'Seen in the mailbox',
})

const miaReply = (overrides = {}) => ({ ...MIA_REPLY, ...overrides })
const newsletterReply = (overrides = {}) => ({ ...NEWSLETTER_REPLY, ...overrides })

function toolCallEvent(callId, name = GMAIL_METADATA_TOOL) {
  return { type: 'tool/call', data: { callId, name, arguments: { account_name: 'personal' } } }
}

function toolResultEvent(callId, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return {
    type: 'tool/result',
    data: {
      message: {
        role: 'tool',
        toolCallId: callId,
        content: [{ type: 'text', text }],
      },
    },
  }
}

function metadataEvents(messages, { callId = 'call-gmail-1', name = GMAIL_METADATA_TOOL } = {}) {
  return [
    toolCallEvent(callId, name),
    toolResultEvent(callId, { account: 'personal', mailbox: 'INBOX', messages }),
  ]
}

function recordsFor(messages) {
  return collectTrustedProviderRecords(metadataEvents(messages))
}

function recordById(records, id) {
  const found = records.find((record) => record.id === id || (Array.isArray(record.aliases) && record.aliases.includes(id)))
  assert.ok(found, 'record for ' + id + ' exists among ' + JSON.stringify(records))
  return found
}

function assertRecord(record, expected) {
  assert.ok(record && typeof record === 'object', 'provider record object')
  assert.equal(record.source, SOURCE, 'provider record source')
  assert.equal(record.id, expected.id, 'canonical provider id')
  assert.ok(Array.isArray(record.aliases), 'canonical record carries an aliases array: ' + JSON.stringify(record))
  assert.deepEqual([...record.aliases].sort(), [...expected.aliases].sort(), 'aliases for ' + expected.id)
  assert.equal(record.subject, expected.subject, 'subject metadata for ' + expected.id)
  assert.equal(record.sender, expected.sender, 'sender metadata for ' + expected.id)
  assert.equal(record.date, expected.date, 'date metadata for ' + expected.id)
  assert.equal(record.conversation, expected.conversation, 'conversation metadata for ' + expected.id)
}

function scheduleMessageEvent({ scheduleId, occurrenceAt, messageId, prompt = WATCH_SCHEDULE_MESSAGE_FIXTURES.prompt }) {
  const keys = WATCH_SCHEDULE_MESSAGE.lineKeys
  const text = [
    WATCH_SCHEDULE_MESSAGE.header,
    WATCH_SCHEDULE_MESSAGE.framing,
    keys.scheduleId + ': ' + JSON.stringify(scheduleId),
    keys.occurrenceAt + ': ' + occurrenceAt,
    keys.reminderPrompt + ': ' + JSON.stringify(prompt),
  ].join('\n')
  return {
    type: WATCH_SCHEDULE_MESSAGE.messageType,
    data: {
      id: messageId,
      role: 'user',
      source: { kind: WATCH_SCHEDULE_MESSAGE.sourceKind },
      content: [{ type: 'text', text }],
    },
  }
}

function makeExec(events, sessionId) {
  const session = {
    id: sessionId,
    header: { agentPreset: 'fishball-watch', isSeeded: false },
    snapshotEvents: () => events,
  }
  return {
    callId: 'call-watch-finish',
    rootCallId: 'call-watch-finish',
    agent: { id: sessionId, session },
    signal: new AbortController().signal,
  }
}

async function invoke(tool, args, exec) {
  try {
    return { threw: false, value: await tool.execute(args, exec) }
  } catch (error) {
    return { threw: true, value: error }
  }
}

// ---------------------------------------------------------------------------
// Requirements 1-2: real-shaped DSH events and canonical alias collapse
// ---------------------------------------------------------------------------

test('B3 trusted provider ids: collectTrustedProviderRecords reads real-shaped DSH tool/call and tool/result events and collapses aliases to one canonical record with metadata', () => {
  const events = metadataEvents([MIA])
  assert.equal(events[0].type, 'tool/call')
  assert.equal(events[0].data.name, 'mcp__gmail-imap__list_emails_metadata')
  assert.equal(events[1].type, 'tool/result')
  assert.equal(events[1].data.message.role, 'tool')
  assert.equal(events[1].data.message.toolCallId, events[0].data.callId)

  const records = collectTrustedProviderRecords(events)
  assert.equal(records.length, 1, 'message_id/email_id/thread_id on one object collapse to one record: ' + JSON.stringify(records))
  assertRecord(records[0], {
    id: 'msg-1',
    aliases: ['email-1', 'thread-1'],
    subject: 'Re: Offsite venue options',
    sender: 'Mia Chen <mia@example.com>',
    date: '2026-12-19T08:12:00.000Z',
    conversation: 'Re: Offsite venue options',
  })
})

test('B3 trusted provider ids: collectTrustedProviderRecords ignores unknown tools, raw names, other servers, orphan results, malformed JSON and unsupported result payloads', () => {
  const ignored = [
    ...metadataEvents([MIA], { callId: 'call-unknown-tool', name: 'mcp__gmail-imap__send_email' }),
    ...metadataEvents([MIA], { callId: 'call-other-server', name: 'mcp__slack__list_emails_metadata' }),
    ...metadataEvents([MIA], { callId: 'call-raw-name', name: 'list_emails_metadata' }),
    toolCallEvent('call-malformed', GMAIL_METADATA_TOOL),
    toolResultEvent('call-malformed', 'not-json{'),
    toolCallEvent('call-non-object', GMAIL_METADATA_TOOL),
    toolResultEvent('call-non-object', '42'),
    toolResultEvent('call-orphan', { messages: [MIA] }),
    {
      type: 'tool/result',
      data: {
        message: {
          role: 'tool',
          toolCallId: 'call-image-only',
          content: [{ type: 'image', data: 'AAAA' }],
        },
      },
    },
    toolCallEvent('call-image-only', GMAIL_METADATA_TOOL),
  ]
  assert.deepEqual(collectTrustedProviderRecords(ignored), [])
})

test('B3 trusted provider ids: multiple messages produce distinct canonical records and every alias resolves to its own message', () => {
  const records = recordsFor([MIA, NEWSLETTER])
  assert.equal(records.length, 2, 'two messages produce two records, not six: ' + JSON.stringify(records))
  assertRecord(recordById(records, 'msg-1'), {
    id: 'msg-1',
    aliases: ['email-1', 'thread-1'],
    subject: 'Re: Offsite venue options',
    sender: 'Mia Chen <mia@example.com>',
    date: '2026-12-19T08:12:00.000Z',
    conversation: 'Re: Offsite venue options',
  })
  assertRecord(recordById(records, 'other-msg-2'), {
    id: 'other-msg-2',
    aliases: ['other-email-2', 'other-thread-2'],
    subject: 'Weekly newsletter',
    sender: 'News Bot <news@example.com>',
    date: '2026-12-18T06:00:00.000Z',
    conversation: 'Weekly newsletter',
  })

  for (const claim of ['message id: msg-1', 'email-id: email-1', 'thread_id=thread-1']) {
    const resolved = resolveProviderId(miaReply({ evidence: claim }), records)
    assert.equal(resolved.reject, undefined, 'alias claim must not reject: ' + claim + ' -> ' + JSON.stringify(resolved))
    assert.equal(resolved.id, 'msg-1', 'alias claim resolves to canonical id: ' + claim)
  }
  const newsletterResolved = resolveProviderId(newsletterReply({ evidence: 'email-id: other-email-2' }), records)
  assert.equal(newsletterResolved.reject, undefined, 'newsletter alias must not reject')
  assert.equal(newsletterResolved.id, 'other-msg-2', 'newsletter alias resolves to its canonical id')
})

// ---------------------------------------------------------------------------
// Requirements 3-5: metadata binding, omitted ids, and claim parsing
// ---------------------------------------------------------------------------

test('B3 trusted provider ids: claiming a recorded id resolves only with matching metadata and rejects another message or a mismatched sender, conversation/subject or date', () => {
  const records = recordsFor([MIA, NEWSLETTER])
  const match = resolveProviderId(miaReply({ evidence: 'message id: msg-1' }), records)
  assert.equal(match.reject, undefined, 'matching Mia reply must resolve')
  assert.equal(match.id, 'msg-1')

  const otherMessage = resolveProviderId(miaReply({ evidence: 'message id: other-msg-2' }), records)
  assert.equal(otherMessage.reject, true, 'Mia reply claiming the newsletter id must be rejected: ' + JSON.stringify(otherMessage))

  const mismatches = [
    ['sender', { sender: 'Eve <eve@example.com>' }],
    ['conversation/subject', { conversation: 'A completely different conversation' }],
    ['date', { receivedAt: '2026-12-20T08:13:00.000Z' }],
  ]
  for (const [label, overrides] of mismatches) {
    for (const claim of ['message id: msg-1', 'email-id: email-1']) {
      const rejected = resolveProviderId(miaReply({ ...overrides, evidence: claim }), records)
      assert.equal(rejected.reject, true, label + ' mismatch with ' + claim + ' must reject: ' + JSON.stringify(rejected))
    }
  }
  const newsletterClaimingMia = resolveProviderId(newsletterReply({ evidence: 'message id: msg-1' }), records)
  assert.equal(newsletterClaimingMia.reject, true, 'newsletter reply claiming Mia id must reject')

  const subjectOnly = recordsFor([{
    message_id: 'msg-subject-only',
    thread_id: 'thread-subject-only',
    subject: 'Re: Offsite venue options',
    from: 'Mia Chen <mia@example.com>',
    date: '2026-12-19T08:12:00.000Z',
  }])
  const subjectMatch = resolveProviderId(miaReply({ evidence: 'message id: msg-subject-only' }), subjectOnly)
  assert.equal(subjectMatch.reject, undefined, 'subject-only record matches by subject: ' + JSON.stringify(subjectMatch))
  assert.equal(subjectMatch.id, 'msg-subject-only')
  const subjectMismatch = resolveProviderId(
    miaReply({ conversation: 'Another subject entirely', evidence: 'message id: msg-subject-only' }),
    subjectOnly,
  )
  assert.equal(subjectMismatch.reject, true, 'subject mismatch must reject: ' + JSON.stringify(subjectMismatch))
})

test('B3 trusted provider ids: claiming an unrecorded id rejects whenever records exist for the source', () => {
  const records = recordsFor([MIA])
  for (const claim of ['message id: not-recorded-7', 'Message-ID: <not-recorded@example.com>', 'thread_id=ghost-thread']) {
    const resolved = resolveProviderId(miaReply({ evidence: claim }), records)
    assert.equal(resolved.reject, true, 'unrecorded claim must reject: ' + claim + ' -> ' + JSON.stringify(resolved))
  }
})

test('B3 trusted provider ids: omitted id uses a single canonical record or a unique metadata match, and rejects ambiguous, unmatched or bare multi-record cases', () => {
  const single = resolveProviderId(miaReply(), recordsFor([MIA]))
  assert.equal(single.reject, undefined, 'single canonical record is used when no id is claimed: ' + JSON.stringify(single))
  assert.equal(single.id, 'msg-1')

  const multiple = recordsFor([MIA, NEWSLETTER])
  const uniqueMia = resolveProviderId(miaReply(), multiple)
  assert.equal(uniqueMia.reject, undefined, 'unique metadata match resolves: ' + JSON.stringify(uniqueMia))
  assert.equal(uniqueMia.id, 'msg-1')
  const uniqueNewsletter = resolveProviderId(newsletterReply(), multiple)
  assert.equal(uniqueNewsletter.reject, undefined, 'unique newsletter metadata match resolves: ' + JSON.stringify(uniqueNewsletter))
  assert.equal(uniqueNewsletter.id, 'other-msg-2')

  const ambiguous = recordsFor([
    MIA,
    { ...MIA, message_id: 'msg-1-copy', thread_id: 'thread-1-copy', email_id: 'email-1-copy' },
  ])
  const ambiguousResult = resolveProviderId(miaReply(), ambiguous)
  assert.equal(ambiguousResult.reject, true, 'ambiguous metadata match must reject: ' + JSON.stringify(ambiguousResult))

  const unmatched = resolveProviderId(miaReply({
    sender: 'Unknown <unknown@example.com>',
    conversation: 'Unrelated thread',
    receivedAt: '2026-12-17T00:00:00.000Z',
  }), multiple)
  assert.equal(unmatched.reject, true, 'no matching record must reject: ' + JSON.stringify(unmatched))

  const bare = recordsFor([
    { message_id: 'bare-1' },
    { message_id: 'bare-2', email_id: 'bare-2-email', thread_id: 'bare-2-thread' },
  ])
  const bareResult = resolveProviderId(miaReply(), bare)
  assert.equal(bareResult.reject, true, 'omitted id with multiple metadata-free records must not rotate arbitrarily: ' + JSON.stringify(bareResult))
})

test('B3 trusted provider ids: claimed-id parsing recognizes only explicitly keyed provider ids, not display names or bare email addresses', () => {
  const keyed = [
    ['message id: abc', 'abc'],
    ['Message-ID: <abc@example.com>', 'abc@example.com'],
    ['thread_id=xyz', 'xyz'],
    ['email-id: 123', '123'],
    ['provider id: p', 'p'],
    ['message_id: <venue-1@example.com>', 'venue-1@example.com'],
  ]
  for (const [evidence, expected] of keyed) {
    assert.equal(claimedProviderId(evidence), expected, 'keyed provider id parses from: ' + evidence)
  }
  const notClaims = [
    'Mia <mia@example.com>',
    'Reply from Mia Chen <mia@example.com> about the venue',
    'mia@example.com',
    'Contact mia@example.com for details',
    'The message mentions <mia@example.com> as sender',
    'No identifier here',
  ]
  for (const evidence of notClaims) {
    assert.equal(claimedProviderId(evidence), '', 'display name or bare email must not parse as a claim: ' + evidence)
  }

  const records = recordsFor([MIA])
  for (const evidence of ['Mia <mia@example.com>', 'Reply from Mia Chen <mia@example.com> about the venue']) {
    const resolved = resolveProviderId(miaReply({ evidence }), records)
    assert.equal(resolved.reject, undefined, 'plain display-name evidence must not refuse a matching reply: ' + evidence + ' -> ' + JSON.stringify(resolved))
    assert.equal(resolved.id, 'msg-1')
  }
  const bracketedKeyed = resolveProviderId(miaReply({ evidence: 'Message-ID: <msg-1>' }), records)
  assert.equal(bracketedKeyed.reject, undefined, 'keyed angle-bracketed id resolves: ' + JSON.stringify(bracketedKeyed))
  assert.equal(bracketedKeyed.id, 'msg-1')
})

// ---------------------------------------------------------------------------
// Requirement 6: finish-plugin and Host-port forwarding
// ---------------------------------------------------------------------------

test('B3 finish-plugin: watch_finish sends canonical providerRecords with aliases and metadata to the Host port', async () => {
  const events = [
    scheduleMessageEvent({
      scheduleId: WATCH_SCHEDULE_MESSAGE_FIXTURES.scheduleId,
      occurrenceAt: WATCH_SCHEDULE_MESSAGE_FIXTURES.occurrenceAt,
      messageId: WATCH_SCHEDULE_MESSAGE_FIXTURES.messageId,
    }),
    WATCH_SCHEDULE_MESSAGE_FIXTURES.runtimeContextEvent,
    ...metadataEvents([MIA, NEWSLETTER]),
  ]
  const finishCalls = []
  const port = {
    async inspect(query) {
      return {
        ok: true,
        detail: {
          sources: [{ id: SOURCE, kind: 'gmail', label: 'Gmail (personal)', health: 'available', selected: true }],
        },
      }
    },
    async finish(request) {
      finishCalls.push(clone(request))
      return { ok: true, watchId: 'w_fixture', taskId: 't_fixture', runId: 'wr_fixture', identity: request.identity, outcome: 'found', stop: null }
    },
  }
  const registered = []
  const ctx = {
    get(name) { return name === WATCH_HOST_PORT.service ? port : undefined },
    tools: { register(definition) { registered.push(definition); return () => {} } },
  }
  const disposer = finishPlugin.apply(ctx)
  assert.equal(registered.length, 1, 'watch_finish is registered once')
  assert.equal(registered[0].name, WATCH_TOOL.finish)
  const outcome = await invoke(
    registered[0],
    {
      status: 'found',
      reply: miaReply({ evidence: 'message id: msg-1' }),
      coverage: [SOURCE],
    },
    makeExec(events, WATCH_SCHEDULE_MESSAGE_FIXTURES.sessionId),
  )
  assert.equal(outcome.threw, false, 'watch_finish should not throw: ' + String(outcome.value))
  assert.equal(outcome.value?.ok, true, 'watch_finish returns the port acknowledgement: ' + JSON.stringify(outcome.value))
  assert.equal(finishCalls.length, 1, 'port.finish called once')
  const request = finishCalls[0]
  assert.equal(request.identity.scheduleId, WATCH_SCHEDULE_MESSAGE_FIXTURES.scheduleId)
  assert.equal(request.messageId, WATCH_SCHEDULE_MESSAGE_FIXTURES.messageId)
  assert.equal(request.sessionId, WATCH_SCHEDULE_MESSAGE_FIXTURES.sessionId)
  assert.equal(request.result.reply.evidence, 'message id: msg-1')
  assert.ok(Array.isArray(request.providerRecords), 'providerRecords forwarded as an array')
  assert.equal(request.providerRecords.length, 2, 'two messages forwarded as two canonical records: ' + JSON.stringify(request.providerRecords))
  assertRecord(recordById(request.providerRecords, 'msg-1'), {
    id: 'msg-1',
    aliases: ['email-1', 'thread-1'],
    subject: 'Re: Offsite venue options',
    sender: 'Mia Chen <mia@example.com>',
    date: '2026-12-19T08:12:00.000Z',
    conversation: 'Re: Offsite venue options',
  })
  assertRecord(recordById(request.providerRecords, 'other-msg-2'), {
    id: 'other-msg-2',
    aliases: ['other-email-2', 'other-thread-2'],
    subject: 'Weekly newsletter',
    sender: 'News Bot <news@example.com>',
    date: '2026-12-18T06:00:00.000Z',
    conversation: 'Weekly newsletter',
  })
  if (typeof disposer === 'function') disposer()
})

test('B3 host-port: normalization preserves provider record aliases and conversation through to coordinator.finish', async () => {
  const receipt = {
    scheduledAt: WATCH_SCHEDULE_MESSAGE_FIXTURES.occurrenceAt,
    deliveredAt: '2026-12-19T12:51:59.000Z',
    messageId: WATCH_SCHEDULE_MESSAGE_FIXTURES.messageId,
    targetSessionId: WATCH_SCHEDULE_MESSAGE_FIXTURES.sessionId,
  }
  const historyCalls = []
  const schedule = {
    async history(query) {
      historyCalls.push(clone(query))
      return { records: [receipt] }
    },
  }
  const coordinators = []
  const service = () => ({
    watch: {
      async finish(request) {
        coordinators.push(clone(request))
        return { ok: true, outcome: 'found' }
      },
    },
  })
  const port = createWatchHostPort({ get(name) { return name === 'schedule' ? schedule : undefined } }, { service })
  const inputRecord = {
    source: SOURCE,
    id: 'msg-1',
    aliases: ['email-1', 'thread-1'],
    subject: 'Re: Offsite venue options',
    sender: 'Mia Chen <mia@example.com>',
    date: '2026-12-19T08:12:00.000Z',
    conversation: 'Re: Offsite venue options',
  }
  const result = await port.finish({
    identity: {
      scheduleId: WATCH_SCHEDULE_MESSAGE_FIXTURES.scheduleId,
      occurrenceAt: WATCH_SCHEDULE_MESSAGE_FIXTURES.occurrenceAt,
    },
    sessionId: WATCH_SCHEDULE_MESSAGE_FIXTURES.sessionId,
    messageId: WATCH_SCHEDULE_MESSAGE_FIXTURES.messageId,
    result: {
      status: 'found',
      reply: miaReply({ evidence: 'message id: msg-1' }),
      coverage: [SOURCE],
    },
    providerRecords: [inputRecord],
  })
  assert.equal(result.ok, true, 'port.finish returns coordinator result: ' + JSON.stringify(result))
  assert.equal(historyCalls.length, 1, 'history checked once')
  assert.equal(coordinators.length, 1, 'coordinator.finish called once')
  const forwarded = coordinators[0]
  assert.equal(forwarded.receiptVerified, true)
  assert.deepEqual(forwarded.verifiedReceipt, receipt)
  assert.equal(forwarded.providerRecords?.length, 1, 'provider record count preserved: ' + JSON.stringify(forwarded.providerRecords))
  assertRecord(forwarded.providerRecords[0], {
    id: 'msg-1',
    aliases: ['email-1', 'thread-1'],
    subject: 'Re: Offsite venue options',
    sender: 'Mia Chen <mia@example.com>',
    date: '2026-12-19T08:12:00.000Z',
    conversation: 'Re: Offsite venue options',
  })
})

test('B3 finish path: watch_finish through Host port and real coordinator rejects evidence claiming another message id with invalid/result.reply.evidence and no notification', async (t) => {
  const h = await coordinatorHarness(t)
  const input = makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } })
  const delivery = await activeWatch(h, {
    input,
    occurrenceAt: SCHEDULED_AT,
    messageId: 'msg-schedule-b3',
    sessionId: 'sess-schedule-b3',
  })
  const events = [
    scheduleMessageEvent({
      scheduleId: delivery.scheduleId,
      occurrenceAt: delivery.occurrenceAt,
      messageId: delivery.receipt.messageId,
    }),
    WATCH_SCHEDULE_MESSAGE_FIXTURES.runtimeContextEvent,
    ...metadataEvents([MIA, NEWSLETTER]),
  ]
  const hostCtx = { get(name) { return name === 'schedule' ? h.schedule : undefined } }
  const port = createWatchHostPort(hostCtx, { service: () => h.service })
  const registered = []
  const finishCtx = {
    get(name) { if (name === WATCH_HOST_PORT.service) return port; if (name === 'schedule') return h.schedule; return undefined },
    tools: { register(definition) { registered.push(definition); return () => {} } },
  }
  finishPlugin.apply(finishCtx)
  assert.equal(registered.length, 1)
  const outcome = await invoke(
    registered[0],
    {
      status: 'found',
      reply: miaReply({ evidence: 'message id: other-msg-2' }),
      coverage: [SOURCE],
    },
    makeExec(events, delivery.receipt.targetSessionId),
  )
  assert.equal(outcome.threw, false, 'finish refusal must be returned, not thrown: ' + String(outcome.value))
  assert.equal(outcome.value?.ok, false, 'misattributed evidence refuses: ' + JSON.stringify(outcome.value))
  assert.equal(outcome.value?.code, WATCH_FINISH_REFUSAL.invalid)
  assert.equal(outcome.value?.field, 'result.reply.evidence')
  assert.equal(h.delivered.length, 0, 'refused finish must not deliver a notification')
  const watch = h.watch(delivery.taskId)
  const runs = [...(watch.runs ?? []), ...(watch.lastRun ? [watch.lastRun] : [])]
  assert.equal(runs.some((run) => run.occurrenceAt === Date.parse(delivery.occurrenceAt)), false, 'refused finish must not commit a found run')
})

// ---------------------------------------------------------------------------
// Requirement 7: coordinator end-to-end alias dedupe and rejection
// ---------------------------------------------------------------------------

test('B3 coordinator dedupe: canonical id then alias resolve to one fingerprint and one notification; claiming another message id rejects invalid', async (t) => {
  const h = await coordinatorHarness(t)
  const input = makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } })
  const delivery = await activeWatch(h, {
    input,
    occurrenceAt: SCHEDULED_AT,
    messageId: 'msg-schedule-1',
    sessionId: 'sess-b3-1',
  })
  const providerRecords = recordsFor([MIA, NEWSLETTER])
  const occ2 = '2026-12-24T21:00:00.000Z'
  const occ3 = '2026-12-24T22:00:00.000Z'
  const receipt2 = {
    scheduledAt: occ2,
    deliveredAt: '2026-12-24T21:00:05.000Z',
    messageId: 'msg-schedule-2',
    targetSessionId: 'sess-b3-2',
  }
  const receipt3 = {
    scheduledAt: occ3,
    deliveredAt: '2026-12-24T22:00:05.000Z',
    messageId: 'msg-schedule-3',
    targetSessionId: 'sess-b3-3',
  }
  h.setHistory({ records: [delivery.receipt, receipt2, receipt3] })
  const found = (evidence) => ({
    status: 'found',
    reply: miaReply({ evidence }),
    coverage: [SOURCE],
  })

  const first = await h.coordinator.finish({
    ...delivery.request(found('message id: msg-1')),
    providerRecords,
  })
  assert.equal(first.ok, true, 'first finish accepted: ' + JSON.stringify(first))
  assert.equal(first.outcome, 'found', 'first finish outcome found: ' + JSON.stringify(first))
  assert.equal(h.delivered.length, 1, 'first find delivers one notification')

  const second = await h.coordinator.finish({
    ...delivery.request(found('email-id: email-1'), {
      occurrenceAt: occ2,
      messageId: receipt2.messageId,
      sessionId: receipt2.targetSessionId,
    }),
    providerRecords,
  })
  assert.equal(second.ok, true, 'second finish accepted as duplicate: ' + JSON.stringify(second))
  assert.equal(second.outcome, 'duplicate', 'alias claim resolves to same canonical id and dedupes: ' + JSON.stringify(second))
  assert.equal(h.delivered.length, 1, 'duplicate does not deliver another notification')

  const watch = h.watch(delivery.taskId)
  const allRuns = [...(watch.runs ?? []), ...(watch.lastRun ? [watch.lastRun] : [])]
  const run1 = allRuns.find((run) => run.occurrenceAt === Date.parse(delivery.occurrenceAt))
  const run2 = allRuns.find((run) => run.occurrenceAt === Date.parse(occ2))
  assert.ok(run1?.reply?.fingerprint, 'first run records a fingerprint: ' + JSON.stringify(run1))
  assert.equal(run2?.outcome, 'duplicate', 'second run recorded duplicate')
  assert.equal(run2?.reply?.fingerprint, run1.reply.fingerprint, 'canonical id and alias produce the same fingerprint')

  const third = await h.coordinator.finish({
    ...delivery.request(found('message id: other-msg-2'), {
      occurrenceAt: occ3,
      messageId: receipt3.messageId,
      sessionId: receipt3.targetSessionId,
    }),
    providerRecords,
  })
  assert.equal(third.ok, false, 'misattributed message id refuses invalid: ' + JSON.stringify(third))
  assert.equal(third.code, WATCH_FINISH_REFUSAL.invalid)
  assert.equal(third.field, 'result.reply.evidence')
  assert.equal(h.delivered.length, 1, 'rejected claim does not notify')
  const after = h.watch(delivery.taskId)
  const afterRuns = [...(after.runs ?? []), ...(after.lastRun ? [after.lastRun] : [])]
  assert.equal(afterRuns.some((run) => run.occurrenceAt === Date.parse(occ3)), false, 'rejected claim does not commit a run for that occurrence')
})
