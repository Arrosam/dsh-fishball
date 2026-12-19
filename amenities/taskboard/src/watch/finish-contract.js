/**
 * watch_finish boundary contract. Identity is read from the host schedule message and delivery
 * receipt, never from model arguments. The receipt may commit after the tool call starts (the
 * host enqueues the message before flushing the receipt), so the tool waits/retries boundedly and
 * returns a retryable refusal until the matching receipt is durable.
 */
export const WATCH_FINISH_REFUSAL = Object.freeze({
  receiptPending: 'receipt-pending',
  unknownWatch: 'unknown-watch',
  paused: 'paused',
  stopped: 'stopped',
  duplicate: 'duplicate',
  invalid: 'invalid',
  sourceNotSelected: 'source-not-selected',
  coverageIncomplete: 'coverage-incomplete',
})

export const WATCH_FINISH_CONTRACT = Object.freeze({
  sourceKind: 'schedule',
  messageType: 'user/message',
  receiptFields: Object.freeze(['targetSessionId', 'scheduledAt', 'messageId']),
  ignoredArgumentKeys: Object.freeze([
    'watchId', 'runId', 'occurrenceAt', 'scheduleId', 'sessionId', 'messageId',
    'occurrence_at', 'schedule_id', 'schedule_id_json',
  ]),
  boundedRetry: true,
  retryableRefusals: Object.freeze([WATCH_FINISH_REFUSAL.receiptPending]),
  rules: Object.freeze([
    'read schedule_id_json/occurrence_at from the session user/message with source.kind=schedule',
    'match schedule.history receipt targetSessionId, scheduledAt and messageId',
    'ignore watch/run/session/occurrence ids supplied in model arguments',
    'reject duplicate, unknown, paused, stopped and invalid finishes',
    'reject reply source/coverage outside selected sources or missing selected coverage',
  ]),
})
