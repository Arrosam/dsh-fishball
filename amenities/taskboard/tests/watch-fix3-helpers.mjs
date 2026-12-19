// Shared fixtures for the WATCH-FIX3 regression tests (tests only).
import { collectTrustedProviderRecords } from '../src/watch/trusted-provider-ids.js'

export const SOURCE = 'gmail:personal'
export const GMAIL_METADATA_TOOL = 'mcp__gmail-imap__list_emails_metadata'

export function toolCallEvent(callId, name = GMAIL_METADATA_TOOL) {
  return { type: 'tool/call', data: { callId, name, arguments: { account_name: 'personal' } } }
}

export function toolResultEvent(callId, payload) {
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

export function metadataEvents(messages, { callId = 'call-gmail-1', name = GMAIL_METADATA_TOOL } = {}) {
  return [
    toolCallEvent(callId, name),
    toolResultEvent(callId, { account: 'personal', mailbox: 'INBOX', messages }),
  ]
}

export function recordsFor(messages) {
  return collectTrustedProviderRecords(metadataEvents(messages))
}

/** Capture records from several separate tool/call+tool/result exchanges in order. */
export function recordsFromCalls(calls) {
  const events = []
  calls.forEach((messages, index) => {
    events.push(...metadataEvents(messages, { callId: 'call-gmail-' + (index + 1) }))
  })
  return collectTrustedProviderRecords(events)
}

export function replyOf(overrides = {}) {
  return {
    source: SOURCE,
    conversation: 'Re: Offsite venue options',
    sender: 'Mia Chen <mia@example.com>',
    receivedAt: '2026-12-19T08:12:00.000Z',
    excerpt: 'The Harbour Room is available.',
    evidence: 'Seen in the mailbox',
    ...overrides,
  }
}
