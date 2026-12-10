/**
 * The history-trim preset row (docs/design/history-trim/ARCHITECTURE.md §1.3; block B8): core's patch
 * mounts it inside `preset-fishball.config.plugins` and package.json exports it as
 * `fishball-core/history-trim` (a package subpath, as `./main`: a path row would be a second client
 * source of the package). It only states whether this preset's agents may start a NEW rotation; the
 * coordinator reads it for the manager alone with `agentPresets.serviceFor(live, HISTORY.row.service)`.
 * An absent service (another preset, an older profile, the row disabled) starts nothing new, and
 * recovery of a started generation never reads it (config.js).
 *
 * Why the row isolates its own service: DSH's preset mount rejects any service a preset row publishes
 * into the root realm ("Preset services require isolate realms", dsh-agent-preset-registry
 * mount.ts), while `serviceFor` finds an implementation by the mount's fiber ownership whatever its
 * realm. Isolating here instead of wrapping the row in a `cordis:group` keeps the patch row the plain
 * `history-trim` row HISTORY.row names, and the row cannot leak wherever it is placed.
 */
import { HISTORY } from './constants.js'
import { Config } from './config.js'

export const name = HISTORY.row.id
// Cordis validates the row's config with this schema before apply (defaults and the loose switch).
export { Config }

/** @param {import('@deepseek-ai/cordis').Context} ctx @param {import('./types.js').HistoryTrimService} config */
export function apply(ctx, { enabled }) {
  ctx.isolate(HISTORY.row.service).provide(HISTORY.row.service, Object.freeze({ enabled }))
}
