/**
 * The notify journal's limits (`notify-keys.jsonl`, manager/service.js; DESIGN.md §20, review
 * 2026-12-08 finding 7). Typed settings of core's row (`noticeJournal.*`, main/config.js), shown on
 * core's settings page; read at each use, so a save applies from the next notice on, no restart.
 * Since the wake queue (docs/design/wake-queue) the journal holds no deliveries: it is notify's
 * bounded dedupe and stable notification ids, the notices not yet handed to the queue, mail's
 * hand-off evidence and the Stop. The limits are unchanged.
 *
 * - `keys`: accepted, evictable notice keys kept for dedupe (mail notices, and notices the queue
 *   does not hold yet, never evict).
 * - `slackPercent`: the slack, `keys`×S% (at least one): how far past `keys` the evictable set may grow,
 *   and how many superseded records the file may hold, before one compaction rewrites it (trimming
 *   the keys back to `keys`). Without slack every notice past the limit evicted one key and rewrote
 *   and fsynced the whole journal. With it a full rewrite of about `keys` entries is paid for by at
 *   least `keys`×S% appends: with live entries near `keys`, about 100/S entry writes per notice (4 at
 *   the default 25%) instead of `keys` (many retained mail entries or a small `keys` cost more), at the price of S% more dedupe keys and records on disk and in memory.
 * - `maxMiB`: the largest journal start-up reads. The file holds the live entries (kept keys, open
 *   mail, held notices) plus at most the slack in superseded records; notice text has no bound of its
 *   own, so this is the backstop. A larger file is not read: core keeps running, but every journal
 *   use (notify, mail wake status and Stop, the Stop record) is refused and logged until a restart
 *   with a smaller file or a higher bound, and the file is left untouched.
 *
 * The page restates the defaults (client.settings.js `SHARED.noticeJournal`; a browser chunk cannot
 * import this module): keep them in step.
 */
export const NOTICE_JOURNAL = Object.freeze({
  setting: 'noticeJournal',
  defaults: Object.freeze({ keys: 10_000, slackPercent: 25, maxMiB: 128 }),
  bounds: Object.freeze({ keys: 1, slackPercent: 1, maxMiB: 1 }),
  percent: 100,
  bytesPerMiB: 1024 * 1024,
})

const { defaults: DEFAULTS, bounds: BOUNDS } = NOTICE_JOURNAL
const whole = (raw, key) => (Number.isSafeInteger(raw?.[key]) && raw[key] >= BOUNDS[key] ? raw[key] : DEFAULTS[key])

/**
 * Check the raw settings at this boundary: anything absent or out of bounds reads as its default, the
 * rule the row's schema applies to a bad stored value.
 *
 * @param {{keys?: unknown, slackPercent?: unknown, maxMiB?: unknown} | undefined} raw
 * @returns {Readonly<{keys: number, slack: number, compactAbove: number, maxBytes: number}>} the keys
 *   to keep, the slack (at least 1), the evictable count that triggers a compaction (`keys` + slack),
 *   and the start-up byte bound.
 */
export function journalLimits(raw) {
  const keys = whole(raw, 'keys')
  // ceil keeps at least one key of slack whatever `keys` is, so the trigger is always above the limit.
  const slack = Math.ceil(keys * whole(raw, 'slackPercent') / NOTICE_JOURNAL.percent)
  return Object.freeze({ keys, slack, compactAbove: keys + slack, maxBytes: whole(raw, 'maxMiB') * NOTICE_JOURNAL.bytesPerMiB })
}
