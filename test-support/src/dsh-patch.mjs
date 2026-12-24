/**
 * A bundle patch as an installed DSH reads it, for the static rows of several packages: parsed by
 * dsh-app-boot `loadOverlayPatches`, composed after DSH's shipped bundles by `composeEntries`
 * (`bundlePatchPaths` of dsh-base and dsh-web-app), walked through nested group and preset rows, and a
 * row value resolved by DSH's own loader (cordis-plugin-loader `interpolate`) against a real Cordis
 * Context that provides `profileContext` as DSH's Loader does at entry activation.
 *
 * Variation is by subclass:
 * - which DSH: this package has no DSH discovery, so a side's helpers bind the class to their DSH by
 *   overriding `dshModule(name)` and `dshPackageDir(name)` (`name` without the `@deepseek-ai/` scope);
 * - a suite that needs more services in the Context (e.g. `hmr`) overrides `contextFor`, calls
 *   super and provides them.
 * Which patch, which row and which labels stay local.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const DSH_PATCH = Object.freeze({
  label: 'fbtest-dsh-patch', unbound: 'DshPatchHelper is not bound to a DSH: override dshModule and dshPackageDir', manifest: 'package.json', encoding: 'utf8', fileScheme: 'file:', profileContext: 'profileContext',
  /** DSH's shipped bundles every profile composes before a package's own bundle, in order. */
  shipped: Object.freeze(['dsh-base', 'dsh-web-app']),
})

/** The rows nested in one row: a group's config list, else a preset's plugins, else none. */
const childrenOf = (row) => (row?.group && Array.isArray(row.config) ? row.config : Array.isArray(row?.config?.plugins) ? row.config.plugins : [])

export class DshPatchHelper {
  /** @param {{label?: string, shipped?: readonly string[]}} [options] - the patch label DSH records, the shipped bundles composed first. */
  constructor({ label = DSH_PATCH.label, shipped = DSH_PATCH.shipped } = {}) {
    this.label = label
    this.shipped = shipped
  }

  /** One installed DSH package's module (`name` without its scope, e.g. `dsh-app-boot`). Bind by overriding. */
  async dshModule(name) { throw new Error(DSH_PATCH.unbound + ' (' + name + ')') }
  /** One installed DSH package's folder. Bind by overriding. */
  dshPackageDir(name) { throw new Error(DSH_PATCH.unbound + ' (' + name + ')') }

  /** One patch file as the bound DSH parses it. */
  async load(file) { return (await this.dshModule('dsh-app-boot')).loadOverlayPatches(this.label, file) }

  /** The patch files one shipped bundle composes (its manifest's `dsh.bundle`), in order. Override to leave some out. */
  async bundlePatchFiles(name) {
    const boot = await this.dshModule('dsh-app-boot')
    const dir = this.dshPackageDir(name)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, DSH_PATCH.manifest), DSH_PATCH.encoding))
    return boot.bundlePatchPaths(dir, manifest.dsh.bundle)
  }

  /** One diagnostic of a patch DSH's applier skipped during `compose` (e.g. its target entry is missing). Ignored; override to keep. */
  skippedPatch() {}

  /**
   * The entry list DSH composes from its shipped bundles, then `layers` (patch lists) in order. It reads each
   * bundle's files through `bundlePatchFiles` and `load`, and reports skipped patches to `skippedPatch`, so an
   * override of any of them changes what `compose` returns.
   */
  async compose(...layers) {
    const boot = await this.dshModule('dsh-app-boot')
    const bundlePatches = async (name) => (await Promise.all((await this.bundlePatchFiles(name)).map((file) => this.load(file)))).flat()
    const shipped = await Promise.all(this.shipped.map(bundlePatches))
    return boot.composeEntries([...shipped, ...layers], (message) => this.skippedPatch(message))
  }

  /** Every row of `rows` matching `predicate`, depth first, nested group and preset rows included. */
  walk(rows, predicate) { return rows.flatMap((row) => [...(predicate(row) ? [row] : []), ...this.walk(childrenOf(row), predicate)]) }
  /** Every row with `id` in a composed entry list. */
  findRows(rows, id) { return this.walk(rows, (row) => row?.id === id) }
  /** Every row a patch list inserts, nested rows included. */
  insertedRows(patches) { return this.walk(patches.flatMap((op) => (Array.isArray(op?.insert) ? op.insert : [])), () => true) }

  /** A row module name as a file path (a `file:` URL or an absolute path), or null for a package name or subpath. */
  rowFile(name) {
    if (typeof name !== 'string') return null
    if (name.startsWith(DSH_PATCH.fileScheme)) return fileURLToPath(name)
    return path.isAbsolute(name) ? name : null
  }

  /** The Cordis Context a value is resolved in; `profileContext` null provides none. Override to provide more. */
  async contextFor(profileContext) {
    const { Context } = await this.dshModule('cordis')
    const ctx = new Context()
    if (profileContext !== null) ctx.provide(DSH_PATCH.profileContext, Object.freeze({ ...profileContext }))
    return ctx
  }

  /** A row value (a `!!js` expression or a plain value) as DSH's loader resolves it in `contextFor(profileContext)`. */
  async resolve(value, profileContext, ...more) {
    const ctx = await this.contextFor(profileContext, ...more)
    try { return (await this.dshModule('cordis-plugin-loader')).interpolate(ctx, { value }).value } finally { await ctx.fiber?.dispose?.() }
  }

  /** A `profileContext` value: the bundles already started and the absolute paths of the launch's `--patch` files. */
  profileContextOf(startedBundles, overlayPaths = []) { return { startedBundles: Object.freeze([...startedBundles]), overlayPaths: Object.freeze([...overlayPaths]) } }
}
