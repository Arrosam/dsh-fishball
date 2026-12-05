/**
 * Core's bundle patch as the current DSH reads, composes and resolves it (fishball-test-helpers/dsh-patch);
 * only which patch and the top-level row ops are this package's own.
 */
import { DshPatchHelper } from 'fishball-test-helpers/dsh-patch'
import { NAMES } from './names.mjs'
import { fileOf } from './packages.mjs'

export const CORE_PATCH = Object.freeze({ file: 'cordis.patch.yml', label: 'fbtest-int-core-ui' })
export const patches = new DshPatchHelper({ label: CORE_PATCH.label })
export const corePatch = () => patches.load(fileOf(NAMES.core, CORE_PATCH.file))
/** DSH's shipped bundles, core's patch, then `layers`, composed by DSH. */
export const composedWithCore = async (...layers) => patches.compose(await corePatch(), ...layers)
/** The top-level row ops of a patch list (no insert). */
export const rowOps = (ops) => ops.filter((op) => op && !Array.isArray(op.insert) && op.id !== undefined)
