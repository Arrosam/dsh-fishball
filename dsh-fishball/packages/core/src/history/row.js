/**
 * The history-trim preset row (ARCHITECTURE.md §1.3), exported as the package subpath `fishball-core/history-trim`
 * (a path row would be a second client source of the package). It only states whether this preset's agents may start
 * a NEW rotation; an absent service (another preset, an older profile, the row disabled) starts nothing new.
 *
 * The row isolates its own service: DSH's preset mount rejects root-realm preset services ("Preset services require
 * isolate realms", dsh-agent-preset-registry mount.ts) while `serviceFor` finds one by fiber ownership in any realm.
 * Isolating here, not in a `cordis:group`, keeps the patch row plain and leak-free wherever it is placed.
 */
import { HISTORY } from './constants.js'
import { Config } from './config.js'

export const name = HISTORY.row.id
// Cordis validates the row's config with this schema before apply (defaults and the loose switch).
export { Config }

/** @param {import('@deepseek-ai/cordis').Context} ctx @param {{enabled: boolean}} config */
export function apply(ctx, { enabled }) {
  ctx.isolate(HISTORY.row.service).provide(HISTORY.row.service, Object.freeze({ enabled }))
}
