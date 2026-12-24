/**
 * The main row's settings (F-WIRE; F-SETTINGS `SETTINGS`, K3a `CONNECT.setting`).
 * Settings are volatile:
 * saves from core's settings page or instance onboarding take effect without a restart. DSH's
 * loader commits a volatile-only change into the running fiber's references and emits
 * `loader/volatile-update` (cordis-plugin-loader, both SDKs), and the row reads each value live
 * through `valueAt`. The nested shape is the one every design text uses
 * (`connect.clientMetadataUrl`, `identity.id`, `identity.name`). MULTI-1 removed
 * `target.url`: the targets are core's own records (src/targets/), added on the settings page.
 *
 * Main's model is not a setting here: it always follows this DSH's current default model through
 * DSH's `agentDefaultModel` service (src/model/selection.js). An old `model` value stored in the row
 * is an unknown key, kept by DSH and never read. `taskModel` is the task Sessions' own model
 * (settings/constants.js `TASK_MODEL_SETTING`); absent or incomplete, they follow main's.
 *
 * MAIN APPEARANCE (docs/design/main-session-appearance): `appearance.icon` and `appearance.color`, the main
 * session's icon and theme colour, saved together by core's settings card (one mutate) and read only by
 * the look rules (ui/src/main-appearance.js), which also validate them: in the browser parts, and in core's
 * stamped copy for the look it sends to a connected DSH (main-icon/look.js); `brandStyle` then only seeds the look of an
 * owner who has not saved one. Loose: a malformed stored value is presentation and never stops startup.
 *
 * HIGH-RISK (the user, 2026-11-30): `approvals.highRiskNeedsUser`, on by default: a high-risk allow
 * needs the user's answer on Fishball's own question card (asks/high-risk.js). Read at each call.
 *
 * WAKE: the queue reads `wake.quietWindowSeconds` at each ordinary wake. A save does not
 * change a deadline already in progress.
 *
 * SEC-M1 (security review 2026-12-08): `toolText.descriptionChars` and `toolText.schemaChars`, the bounds on a
 * target's own tool descriptions and input schemas before they reach Fishball's model (bridge/index.js). Read at
 * each (re)registration of a target's tools, so a save applies at its next tools list or reconnect.
 *
 * NOTICE-JOURNAL (review 2026-12-08 finding 7): `noticeJournal.keys`, `.slackPercent` and `.maxMiB`, the
 * notify journal's dedupe window, its compaction slack and its start-up read bound (manager/journal-limits.js).
 * Read at each notice and at start-up; the service checks the values again at its own boundary.
 *
 * PLUGIN-WAKES (docs/design/remove-script-watch §5): `pluginWakes`, which plugin may tell which task that something changed,
 * each by exact package name, Project id and task id. Empty by default; read at each call and again before the hand-over
 * (wake-queue/task-wakes.js). A malformed value or entry grants nothing.
 *
 * CHECK-TOOLS (the owner, 2026-12-24): `checkTools`, the connected MCP tools a watch's check may use, by exact public name, for all
 * watches. Empty by default. Read live, so a tool taken off is gone at once.
 *
 * Single sidebar URL: `exposure.url` is gone; a stored value is an unknown key, kept and never read. The
 * Fishball port is not core's: it is the instance's own setting (dsh-instance `childPort`, owner
 * 2026-12-06), which core's page only shows.
 */
import Schema from '@deepseek-ai/schemastery'
import { SEAM_BRAND } from 'fishball-shared/ui-seam'
import { WAKE_QUEUE } from '../../contracts/constants.js'
import { APPEARANCE, QUICK_ACCESS_FIELD, TASK_MODEL_SETTING } from '../settings/constants.js'
import { HIGH_RISK } from '../asks/high-risk.js'
import { TOOL_TEXT } from '../bridge/constants.js'
import { CHECK_SESSION } from '../manager/check-constants.js'
import { NOTICE_JOURNAL } from '../manager/journal-limits.js'

const text = () => Schema.string().volatile()
/** A string whose invalid stored value reads as absent-like data for its reader to judge, never a startup failure. */
const looseText = () => Schema.string().loose().volatile()
/** A whole number of at least `min`; an absent or invalid stored value reads as `fallback` (`loose`). */
const wholeAtLeast = (min, fallback) => Schema.natural().min(min).default(fallback).loose().volatile()

export const Config = Schema.object({
  connect: Schema.object({ clientMetadataUrl: text() }),
  identity: Schema.object({ id: text(), name: text() }),
  [QUICK_ACCESS_FIELD]: text(),
  // An invalid stored value is presentation, not a reason to abort core's startup.
  [SEAM_BRAND.setting]: looseText(),
  // The object itself is the live field, not its two members: DSH refuses every save of this row while a stored
  // value that is no object (`appearance: rocket`) sits above the live fields (dsh-settings `validatePaths`).
  [APPEARANCE.setting]: Schema.object({
    [APPEARANCE.field.icon]: Schema.string().loose(),
    [APPEARANCE.field.color]: Schema.string().loose(),
  }).loose().volatile(),
  // A malformed value is no selection (model/selection.js selectionOf), so task Sessions then follow main's model.
  [TASK_MODEL_SETTING.name]: Schema.object(Object.fromEntries(TASK_MODEL_SETTING.fields.map((field) => [field, looseText()]))),
  // HIGH-RISK: a malformed stored value reads as the default (on, `loose`): a safety switch fails
  // closed, and a bad value never stops core's startup.
  [HIGH_RISK.setting[0]]: Schema.object({
    [HIGH_RISK.setting[1]]: Schema.boolean().default(HIGH_RISK.default).loose().volatile(),
  }),
  // Only the delay is editable. Legacy batch limits and class overrides are ignored.
  wake: Schema.object({
    quietWindowSeconds: wholeAtLeast(WAKE_QUEUE.delay.minSeconds, WAKE_QUEUE.delay.defaultSeconds).max(WAKE_QUEUE.delay.maxSeconds),
  }),
  // Loose at every level, so one malformed entry grants nothing and takes nothing from the others.
  pluginWakes: Schema.array(Schema.object(Object.fromEntries(['package', 'projectId', 'taskId'].map((field) => [field, Schema.string().loose()]))).loose())
    .default([]).loose().volatile(),
  // CHECK-TOOLS: a malformed value or entry gives a check no tool (settings/check-tools.js checkToolsOf).
  [CHECK_SESSION.setting]: Schema.array(Schema.string().loose()).default([]).loose().volatile(),
  // SEC-M1: the bounds on a target's own tool text (bridge/constants.js TOOL_TEXT). A malformed stored value reads
  // as the default (`loose`), so a bad value neither stops startup nor lifts the bound.
  toolText: Schema.object(Object.fromEntries(Object.keys(TOOL_TEXT.defaults)
    .map((key) => [key, wholeAtLeast(TOOL_TEXT.bounds[key], TOOL_TEXT.defaults[key])]))),
  [NOTICE_JOURNAL.setting]: Schema.object(Object.fromEntries(Object.entries(NOTICE_JOURNAL.defaults)
    .map(([key, fallback]) => [key, wholeAtLeast(NOTICE_JOURNAL.bounds[key], fallback)]))),
})

/**
 * A volatile field arrives as a live reference (`.get()`); a plain value (a direct construction)
 * reads the same. A reference met along the path is read too, so a path may go inside a volatile
 * object (`model.provider`).
 */
export function valueAt(config, path) {
  const live = (node) => (node !== null && typeof node === 'object' && typeof node.get === 'function' ? node.get() : node)
  return path.reduce((node, key) => live(live(node)?.[key]), config)
}
