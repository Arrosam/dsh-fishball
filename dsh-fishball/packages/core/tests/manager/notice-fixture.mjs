/**
 * Fixed names of the notice journal worlds (./notice-world.mjs and the entries that seed its files): the journal
 * file in the profile home, the legacy notifier's id, DSH's event and inbox words, and the journal refusal. Data only.
 */
export const NOTICE_WORLD = Object.freeze({
  journal: 'notify-keys.jsonl', fileMode: 0o600,
  legacyId: 'fbtest-legacy-notifier', noticeKind: 'fishball-notice',
  state: Object.freeze({ pending: 'pending', accepted: 'accepted' }),
  event: Object.freeze({ turn: 'turn/start', end: 'turn/end', message: 'user/message', splice: 'agent/inbox/spliced' }),
  inbox: 'next-turn',
  refusal: Object.freeze({ unavailable: 'durable-queue-unavailable' }),
})
