/**
 * Core's bundle patch as the current DSH reads, composes and resolves it (fishball-test-helpers/dsh-patch);
 * only which patch, the top-level row ops and inserts, and the `hmr` service are this package's own.
 */
import { DshPatchHelper } from 'fishball-test-helpers/dsh-patch'
import { NAMES } from './names.mjs'
import { fileOf } from './packages.mjs'

export const CORE_PATCH = Object.freeze({ file: 'cordis.patch.yml', label: 'fbtest-int-core-ui', hmr: 'hmr' })

/** DSH's Loader also provides `hmr` while HMR is on; a value is resolved with it when `hmr` is true. */
class CorePatchHelper extends DshPatchHelper {
  async contextFor(profileContext, hmr = false) {
    const ctx = await super.contextFor(profileContext)
    if (hmr) ctx.provide(CORE_PATCH.hmr, Object.freeze({}))
    return ctx
  }
}

export const patches = new CorePatchHelper({ label: CORE_PATCH.label })
export const corePatch = () => patches.load(fileOf(NAMES.core, CORE_PATCH.file))
/** DSH's shipped bundles, core's patch, then `layers`, composed by DSH. */
export const composedWithCore = async (...layers) => patches.compose(await corePatch(), ...layers)
/** The top-level row ops of a patch list (no insert). */
export const rowOps = (ops) => ops.filter((op) => op && !Array.isArray(op.insert) && op.id !== undefined)
/**
 * The rows core's patch inserts at the top level. Presence and path checks use these, so a row nested in a
 * group or a preset's plugins (a different, broken patch) fails them; absence checks use the recursive
 * `patches.insertedRows`, which is stricter there.
 */
export const topLevelInserts = (ops) => ops.flatMap((op) => (Array.isArray(op?.insert) ? op.insert : []))
