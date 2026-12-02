export const MAIL_WORLD = Object.freeze({
  journal: 'notify-keys.jsonl', fileMode: 0o600,
  pluginId: 'fishball-mail-triage', legacyId: 'fbtest-legacy-notifier', noticeKind: 'fishball-notice',
  state: { pending: 'pending', accepted: 'accepted' },
  cut: { journalOnly: 'journal only', parked: 'parked', admitted: 'after admission', dismissed: 'dismissed', unknown: 'unresolved' },
  event: { turn: 'turn/start', end: 'turn/end', message: 'user/message', splice: 'agent/inbox/spliced' },
  inbox: 'next-turn', modes: { allow: 'allow', deny: 'deny', throws: 'throws', handoffOnly: 'handoff-only' },
})
