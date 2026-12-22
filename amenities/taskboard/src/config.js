/**
 * The board's settings as the owner's config: the caps (the user's rule: every behaviour limit is a typed
 * config field with a default; review 2026-12-08 F1, docs/plugins/fishball-taskboard.md "Caps") and
 * the switch for automatic task sessions (on by default since 2026-12-22, the owner). DSH stores only a field the owner
 * changed, so a stored `false` is an explicit choice and always wins over this default.
 *
 * Each field is `.volatile()`: DSH's settings service serves and writes only volatile fields, so this
 * is what lets them be changed there at all (`taskSessions` has no control of its own in Fishball's settings: it is a value of
 * this row's config). A volatile field arrives as a live reference, so the
 * board reads the current value at each check (`boardLimits`) and a change applies at the next write
 * without remounting the row. `loose` (as core's own settings) reads a stored value the schema refuses
 * as unset instead of failing the row's parse, so a bad value never stops the board from loading.
 */
import Schema from '@deepseek-ai/schemastery'
import { LIMIT_SETTINGS, settingValue } from './limits.js'

export const TASK_SESSIONS_SETTING = Object.freeze({
  field: 'taskSessions',
  defaultValue: true,
  description: 'Give each new work task its own Fishball task session, its engineering lead, when it is created. Off creates board cards only; the task\'s manager then starts its session when the work should begin. Existing tasks are not changed by this setting.',
})

export const Config = Schema.object({
  ...Object.fromEntries(Object.values(LIMIT_SETTINGS).map(({ field, defaultValue, min, description }) => [
    field, Schema.natural().min(min).default(defaultValue).loose().description(description).volatile(),
  ])),
  [TASK_SESSIONS_SETTING.field]: Schema.boolean().default(TASK_SESSIONS_SETTING.defaultValue).loose()
    .description(TASK_SESSIONS_SETTING.description).volatile(),
})

/** Whether automatic task sessions are enabled now; unset or malformed reads as the default. */
export function taskSessionsEnabled(config) {
  const stored = settingValue(config?.[TASK_SESSIONS_SETTING.field])
  return typeof stored === 'boolean' ? stored : TASK_SESSIONS_SETTING.defaultValue
}
