/**
 * Drops a stored `exposure.port` once. The owner moved the Fishball port to the instance (dsh-instance
 * `childPort`, 2026-12-06), as a destructive upgrade with no compatibility layer, so core neither reads nor keeps
 * an older value. Core's schema no longer has the field, and DSH's settings service refuses to write a field
 * outside the schema, so the row's own entry is edited through DSH's config editor; the editor refuses a fiber that
 * is still loading, so the edit waits until the row is active. A failure is only logged: the value is unused.
 */
import { EXPOSURE } from './constants.js'

/**
 * @param ctx - core's main row context
 * @param config - the row's config as applied
 * @param rowId - the row's entry id
 * @param warn - `(error) => void`
 * @returns a promise settled once the cleanup ran, or undefined when there is nothing to drop
 */
export function dropStalePort(ctx, config, rowId, warn) {
  const group = config?.[EXPOSURE.setting.group]
  if (group === null || typeof group !== 'object' || !Object.hasOwn(group, EXPOSURE.stale.port)) return undefined
  return ctx.fiber.await().then(async () => {
    const editor = ctx.get(EXPOSURE.stale.editor)
    const entry = editor?.entries().find((row) => row.options.id === rowId)
    // No editor or no entry of its own: the value stays, so the failure is logged like a refused edit.
    if (entry === undefined) throw Object.assign(new Error(EXPOSURE.stale.unavailable), { code: EXPOSURE.stale.unavailable })
    await editor.edit(entry, (current) => {
      const { [EXPOSURE.stale.port]: dropped, ...rest } = current[EXPOSURE.setting.group] ?? {}
      return { ...current, [EXPOSURE.setting.group]: rest }
    })
  }).catch(warn)
}
