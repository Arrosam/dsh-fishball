/**
 * The board's caps as the owner's settings (the user's rule: every behaviour limit is a typed config
 * field with a default; review 2026-12-08 F1, docs/plugins/fishball-taskboard.md "Caps").
 *
 * Each field is `.volatile()`: DSH's settings service serves and writes only volatile fields, so this
 * is what puts them on the row's settings page. A volatile field arrives as a live reference, so the
 * board reads the current value at each check (`boardLimits`) and a change applies at the next write
 * without remounting the row. `loose` (as consultant's Config) reads a stored value the schema refuses
 * as unset instead of failing the row's parse, so a bad value never stops the board from loading.
 */
import Schema from '@deepseek-ai/schemastery'
import { LIMIT_SETTINGS } from './limits.js'

export const Config = Schema.object(Object.fromEntries(Object.values(LIMIT_SETTINGS).map(({ field, defaultValue, min, description }) => [
  field, Schema.natural().min(min).default(defaultValue).loose().description(description).volatile(),
])))
