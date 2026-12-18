/**
 * Fixed names of the notice journal worlds (./notice-world.mjs and the entries that seed its files): the journal
 * file in the profile home, the legacy notifier's id, DSH's event and inbox words, and the retired mail producer's
 * traces (DESIGN §41.3: mail triage is removed without replacement; old journal rows, queue records and session-log
 * records may still be on disk, nothing of mail registers, recovers or wakes). Data only.
 */
export const NOTICE_WORLD = Object.freeze({
  journal: 'notify-keys.jsonl', fileMode: 0o600, encoding: 'utf8',
  legacyId: 'fbtest-legacy-notifier', noticeKind: 'fishball-notice', noticeForm: 'plugin',
  state: Object.freeze({ pending: 'pending', accepted: 'accepted' }),
  cut: Object.freeze({ journalOnly: 'journal only', parked: 'parked', admitted: 'after admission' }),
  event: Object.freeze({ turn: 'turn/start', end: 'turn/end', message: 'user/message', splice: 'agent/inbox/spliced' }),
  inbox: 'next-turn',
  /** The durable wake queue's storage file under the home (DSH's JSON storage backend). */
  queueFile: '**/fishball_core_wake_queue.json',
  board: 'fishball-taskboard',
  refusal: Object.freeze({ invalid: 'wake-invalid', unavailable: 'durable-queue-unavailable' }),
  /** The retired mail producer and the words its removed hooks used (restated from the requirements). */
  mail: Object.freeze({
    pluginId: 'fishball-mail-triage', origin: 'mail', stopKind: 'mail-owner-stop',
    exposure: 'plugin:fishball/mail-exposure', section: 'fishball:mail-notice-policy',
    denial: 'Sensitive tools are disabled in this manager conversation because it contains untrusted mail notices.',
    incompatible: 'Cannot resume this Fishball conversation with mail history',
    /** Phrases of the removed mail-notice guidance; none may reach the manager's prompt. */
    guidance: /mail triage notices|untrusted email data|report them to the owner in this chat only|mail rule tool/i,
    /** Manager members that served only mail; fishballInstance.manager exposes none of them. */
    members: Object.freeze(['mailWakeStatus', 'registerMailWakePolicy', 'refreshMailWakePolicy', 'resumeMailWakeAfterOwnerStop', 'mailWakeStopped']),
  }),
})
