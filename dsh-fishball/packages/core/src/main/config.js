/**
 * The main row's settings (F-WIRE; F-SETTINGS `SETTINGS`, K3a `CONNECT.setting`, `FISHBALL_MODEL`).
 * PTC is selected at manager composition, not hot-switched. The other settings are volatile:
 * saves from core's settings page or instance onboarding take effect without a restart. DSH's
 * loader commits a volatile-only change into the running fiber's references and emits
 * `loader/volatile-update` (cordis-plugin-loader, both SDKs), and the row reads each value live
 * through `valueAt`. The nested shape is the one every design text uses
 * (`connect.clientMetadataUrl`, `identity.id`, `identity.name`, `model`). MULTI-1 removed
 * `target.url`: the targets are core's own records (src/targets/), added on the settings page.
 *
 * `model`'s fields are optional in the schema: an absent `model` must parse (it means "this DSH's
 * default model"), and schemastery applies an object's required fields to an absent value too.
 * Whether a stored selection is complete and routable is the manager session's rule
 * (src/manager/session.js), which reads an incomplete one as unset.
 *
 * LOGO-BUTTON: `brandStyle` is the sidebar logo's theme, a plain top-level field because DSH's
 * config form writes a scalar field by name (core's settings page's control uses
 * `form.set(SEAM_BRAND.setting, …)`). Absent means `SEAM_BRAND.default`; the status snapshot
 * normalizes an unknown stored word the same way, so an old or hand-written value cannot change the
 * art outside the two offered choices.
 *
 * HIGH-RISK (the user, 2026-11-30): `approvals.highRiskNeedsUser`, on by default: a high-risk allow
 * needs the user's answer on Fishball's own question card (asks/high-risk.js). Read at each call.
 *
 * WAKE: `wake.quietWindowSeconds`, `wake.maxBatch` and `wake.classes` (event type → `wake` |
 * `silent`), the batching of events to Fishball, written by core's settings page. Read at each
 * event, so a save applies to the next event without a restart.
 *
 * SEC-M1 (security review 2026-12-08): `toolText.descriptionChars` and `toolText.schemaChars`, the bounds on a
 * target's own tool descriptions and input schemas before they reach Fishball's model (bridge/index.js). Read at
 * each (re)registration of a target's tools, so a save applies at its next tools list or reconnect.
 *
 * NOTICE-JOURNAL (review 2026-12-08 finding 7): `noticeJournal.keys`, `.slackPercent` and `.maxMiB`, the
 * notify journal's dedupe window, its compaction slack and its start-up read bound (manager/journal-limits.js).
 * Read at each notice and at start-up; the service checks the values again at its own boundary.
 *
 * HISTORY-SIZE (owner, 2026-12-09): `historyTrim.thresholdMB`, the manager's stored-log size above which a completed
 * compaction switches it to a successor (history/config.js). Read at each attempt.
 *
 * Single sidebar URL: `exposure.url` is gone; a stored value is an unknown key, kept and never read. The
 * Fishball port is not core's: it is the instance's own setting (dsh-instance `childPort`, owner
 * 2026-12-06), which core's page only shows.
 */
import Schema from '@deepseek-ai/schemastery'
import { SEAM_BRAND } from 'fishball-shared/ui-seam'
import { WAKE } from '../../contracts/constants.js'
import { QUICK_ACCESS_FIELD } from '../settings/constants.js'
import { MANAGER_PTC } from '../manager/ptc.js'
import { HIGH_RISK } from '../asks/high-risk.js'
import { TOOL_TEXT } from '../bridge/constants.js'
import { NOTICE_JOURNAL } from '../manager/journal-limits.js'
import { HISTORY_SIZE } from '../history/config.js'

const text = () => Schema.string().volatile()
/** A whole number of at least `min`; an absent or invalid stored value reads as `fallback` (`loose`). */
const wholeAtLeast = (min, fallback) => Schema.natural().min(min).default(fallback).loose().volatile()
/** One object of whole numbers from a group's `defaults` and `bounds` (TOOL_TEXT, NOTICE_JOURNAL, HISTORY_SIZE). */
const wholeNumbers = ({ defaults, bounds }) => Schema.object(Object.fromEntries(Object.entries(defaults)
  .map(([key, fallback]) => [key, wholeAtLeast(bounds[key], fallback)])))

export const Config = Schema.object({
  [MANAGER_PTC.setting]: Schema.boolean().default(MANAGER_PTC.default),
  connect: Schema.object({ clientMetadataUrl: text() }),
  identity: Schema.object({ id: text(), name: text() }),
  [QUICK_ACCESS_FIELD]: text(),
  model: Schema.object({ provider: Schema.string(), model: Schema.string(), reasoningEffort: Schema.string() }).volatile(),
  // An invalid stored value is presentation, not a reason to abort core's startup.
  [SEAM_BRAND.setting]: Schema.string().loose().volatile(),
  // HIGH-RISK: a malformed stored value reads as the default (on, `loose`): a safety switch fails
  // closed, and a bad value never stops core's startup.
  [HIGH_RISK.setting[0]]: Schema.object({
    [HIGH_RISK.setting[1]]: Schema.boolean().default(HIGH_RISK.default).loose().volatile(),
  }),
  // WAKE: the batching of events to Fishball (events/delivery.js). One field per listed event type,
  // so a word that is no class reads as that type's own default (`loose`) and the others keep
  // theirs; the delivery list checks the values again at its own boundary (events/wake.js).
  wake: Schema.object({
    quietWindowSeconds: wholeAtLeast(WAKE.bounds.quietWindowSeconds, WAKE.defaults.quietWindowSeconds),
    maxBatch: wholeAtLeast(WAKE.bounds.maxBatch, WAKE.defaults.maxBatch),
    classes: Schema.object(Object.fromEntries(Object.entries(WAKE.defaults.classes)
      .map(([type, word]) => [type, Schema.union(Object.values(WAKE.class)).default(word).loose()]))).volatile(),
  }),
  // SEC-M1: the bounds on a target's own tool text (bridge/constants.js TOOL_TEXT). A malformed stored value reads
  // as the default (`loose`), so a bad value neither stops startup nor lifts the bound.
  toolText: wholeNumbers(TOOL_TEXT),
  [NOTICE_JOURNAL.setting]: wholeNumbers(NOTICE_JOURNAL),
  // HISTORY-SIZE: the stored-log size above which a compaction switches the manager (history/config.js).
  [HISTORY_SIZE.setting]: wholeNumbers(HISTORY_SIZE),
})

/**
 * A volatile field arrives as a live reference (`.get()`); a plain value (a direct construction)
 * reads the same. A reference met along the path is read too, so a path may go inside a volatile
 * object (`wake.classes.<type>`).
 */
export function valueAt(config, path) {
  const live = (node) => (node !== null && typeof node === 'object' && typeof node.get === 'function' ? node.get() : node)
  return path.reduce((node, key) => live(live(node)?.[key]), config)
}
