import { existsSync, lstatSync } from 'node:fs'
import { mkdir, lstat, readdir, readFile, realpath, readlink, rename, rm, symlink } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { inside } from '../lib/files.js'
import { RUNTIME, PLACEMENT, fail } from './constants.js'
import { exists, jsonPrivate, writePrivate, writeProfileBundles, sameBundles } from './files.js'

/**
 * The child's placement of the plugin set and its libraries (I-PLACE;
 * constants.js PLACEMENT says where they go and why). Everything here reads source packages as
 * files: no module of the set is ever imported by the host (R-BND-01).
 */

/** dsh-instance's package root, the anchor of every source below. */
const INSTANCE_ROOT = fileURLToPath(new URL('../../', import.meta.url))

const posix = (file) => file.split(path.sep).join(path.posix.sep)
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))

/** An owned real directory, created private when missing. pnpm may have created it with its own mode. */
async function ownedDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: RUNTIME.privateDirectoryMode })
  const info = await lstat(directory)
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()) fail(PLACEMENT.code.unsafeDirectory)
}

/** Copy one source file, bytes unchanged; a link is refused, so nothing outside the source is read. */
async function copyFile(source, target) {
  const info = await lstat(source)
  if (info.isSymbolicLink() || !info.isFile()) fail(PLACEMENT.code.unsafe)
  await ownedDirectory(path.dirname(target))
  await writePrivate(target, await readFile(source), true)
}

/** Every regular file under `directory`, as paths relative to `root`; a link is refused. */
async function treeFiles(root, directory) {
  const info = await lstat(directory)
  if (info.isSymbolicLink()) fail(PLACEMENT.code.unsafe)
  if (!info.isDirectory()) return [path.relative(root, directory)]
  const files = []
  for (const entry of await readdir(directory)) files.push(...await treeFiles(root, path.join(directory, entry)))
  return files
}

/**
 * The files a package ships: its manifest and exactly its `files` entries (Q-21), so the child's
 * copy cannot drift from the package (core's `contracts/constants.js`, `vendor/` and
 * `client.settings.js` come with core because core lists them). A listed entry that is missing
 * means a broken source and is refused, naming the package.
 * @returns {Promise<string[]>} paths relative to `root`.
 */
export async function shippedFiles(root, manifest) {
  const files = [PLACEMENT.manifest]
  const entries = manifest.files ?? []
  const excluded = entries.filter((entry) => entry.startsWith(PLACEMENT.negation))
    .map((entry) => path.normalize(entry.slice(PLACEMENT.negation.length).replace(/\/+$/, '')))
  for (const entry of entries) {
    if (entry.startsWith(PLACEMENT.negation)) continue
    const relative = entry.replace(/\/+$/, '')
    const parent = path.join(root, path.dirname(relative))
    const base = path.basename(relative)
    const names = base.includes(PLACEMENT.wildcard)
      ? (await readdir(parent)).filter((name) => wildcard(base).test(name))
      : [base]
    for (const name of names) {
      const file = path.join(parent, name)
      if (!inside(root, file) || !await exists(file)) fail(PLACEMENT.code.missing, manifest.name)
      files.push(...await treeFiles(root, file))
    }
  }
  const kept = files.filter((file) => !excluded.some((prefix) => file === prefix || file.startsWith(prefix + path.sep)))
  return [...new Set(kept)]
}

/** A `files` wildcard segment as a whole-name pattern. */
function wildcard(segment) {
  const escaped = segment.split(PLACEMENT.wildcard).map((part) => part.replace(PLACEMENT.regexSpecial, PLACEMENT.regexEscape))
  return new RegExp('^' + escaped.join(PLACEMENT.wildcardPattern) + '$')
}

/**
 * The relative-import closure of `entries` (paths relative to `root`): each module and every module
 * it reaches through a relative static import, so a copy holds exactly the code its rows run.
 * Bare imports are left to the child's node_modules (the placed libraries).
 * @returns {Promise<string[]>} paths relative to `root`.
 */
export async function moduleClosure(root, entries) {
  const seen = new Set()
  const queue = [...entries]
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (seen.has(next)) continue
    seen.add(next)
    const file = path.join(root, next)
    if (!next.endsWith(PLACEMENT.script)) continue
    const source = await readFile(file, 'utf8')
    for (const [, specifier] of source.matchAll(PLACEMENT.specifiers)) {
      const target = path.resolve(path.dirname(file), specifier)
      if (!inside(root, target) || !await exists(target)) fail(PLACEMENT.code.missing, posix(next))
      queue.push(path.relative(root, target))
    }
  }
  return [...seen]
}

/** Write `files` (relative to `sourceRoot`) and `manifest` as one package directory `target`. */
async function writePackage(sourceRoot, files, manifest, target) {
  await mkdir(target, { mode: RUNTIME.privateDirectoryMode })
  for (const file of files) if (file !== PLACEMENT.manifest) await copyFile(path.join(sourceRoot, file), path.join(target, file))
  await writePrivate(path.join(target, PLACEMENT.manifest), manifest, true)
}

/**
 * Remove what an interrupted earlier replaceSlot of `name` left beside its slot
 * (`<name>.placing-*`, `<name>.previous-*`): full copies with a set member's manifest, which pnpm
 * and the preflight would otherwise scan forever. Only this user's own entries are removed; a link
 * is removed itself, never followed.
 */
async function removeLeftovers(parent, name) {
  const prefixes = [PLACEMENT.temporaryInfix, PLACEMENT.retiredInfix].map((infix) => name + infix)
  for (const entry of await readdir(parent)) {
    if (!prefixes.some((prefix) => entry.startsWith(prefix))) continue
    const info = await lstat(path.join(parent, entry))
    if (info.uid === process.getuid()) await rm(path.join(parent, entry), { recursive: true, force: true })
  }
}

/**
 * Replace `<parent>/<name>` with a fresh copy, built beside it and swapped in by rename: the slot
 * holds the old entry or the new one, and is empty only between the two renames. A previous slot may
 * be a real directory or a pnpm link; the link itself is moved aside and removed, never what it
 * points to.
 */
async function replaceSlot(parent, name, populate, stage = true) {
  await ownedDirectory(parent)
  await removeLeftovers(parent, name)
  const target = path.join(parent, name)
  const temporary = target + PLACEMENT.temporaryInfix + randomUUID()
  const retired = target + PLACEMENT.retiredInfix + randomUUID()
  try {
    if (stage) await populate(temporary)
    const previous = await exists(target)
    if (previous && previous.uid !== process.getuid()) fail(PLACEMENT.code.unsafeDirectory)
    if (previous) await rename(target, retired)
    try { if (stage) await rename(temporary, target); else await populate(target) } catch (error) { if (previous) await rename(retired, target); throw error }
    if (previous) await rm(retired, { recursive: true })
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

/** Accept only the intended package: e.g. an installed instance can have an unrelated `core` sibling. */
async function namedManifest(root, name) {
  const file = path.join(root, PLACEMENT.manifest)
  if (!(await exists(file))?.isFile()) return undefined
  const manifest = await json(file)
  if (manifest.name === name) return manifest
}

/** Strip an exact layout suffix, by path component rather than string prefix or substring. */
function checkoutRootFor(directory, layoutPath) {
  let root = directory
  for (const segment of layoutPath.split(path.posix.sep).reverse()) {
    if (path.basename(root) !== segment) return undefined
    root = path.dirname(root)
  }
  return root
}

/** A set member's source from an explicitly selected or adjacent checkout. */
async function memberSource(bundle) {
  // The siblings are the checkout's, so they are found from the instance's real folder: a profile
  // that links the checkout (`link:`) loads this module through the link's path, whose `..` is
  // the profile's node_modules, not the checkout's packages folder (seen 2026-11-20).
  const instanceRoot = await realpath(INSTANCE_ROOT)
  const { checkout, parent } = PLACEMENT
  const workspace = path.join(instanceRoot, checkout.workspaceRoot)
  const override = process.env[checkout.overrideEnv]
  const candidates = [
    ...(override ? [path.join(override, checkout.packages, bundle.directory), path.join(override, bundle.monorepoDirectory)] : []),
    path.join(instanceRoot, parent, bundle.directory),
    path.join(workspace, checkout.fishballPackages, bundle.directory),
    path.join(workspace, bundle.monorepoDirectory),
  ]
  for (const root of new Set(candidates)) {
    const manifest = await namedManifest(root, bundle.name)
    if (manifest) return { name: bundle.name, root, files: await shippedFiles(root, manifest), manifest, monorepoRoot: checkoutRootFor(root, bundle.monorepoDirectory) }
  }
  fail(PLACEMENT.code.missing, bundle.name)
}

/**
 * The packed set (REL-PACK), or undefined in a checkout. The pack script writes `bundled/` only into
 * its staging copy of the instance, never into the checkout, so its presence alone marks a packed
 * instance; a tarball missing from it then fails the fallback, not the choice of path.
 * @returns {Promise<{version: string, tarball: (name: string) => string} | undefined>}
 */
async function packedSet() {
  const directory = path.join(INSTANCE_ROOT, PLACEMENT.packed)
  if (!(await exists(directory))?.isDirectory()) return undefined
  const { version } = await json(path.join(INSTANCE_ROOT, PLACEMENT.manifest))
  return { version, tarball: (name) => path.join(directory, PLACEMENT.tarball(name, version)) }
}

/** Whether the profile already holds package `name` at exactly `version`. */
async function installedAt(profile, name, version) {
  const file = path.join(profile, PLACEMENT.modules, name, PLACEMENT.manifest)
  return Boolean((await exists(file))?.isFile()) && (await json(file)).version === version
}

/**
 * A module of the running DSH installation, resolved from its own anchor as bootPath is. Also the
 * child plugin manager's way to DSH's plugin-manager modules (src/host/child-plugins.js).
 * @param installation - anything with the installation's `installAnchor`.
 */
export const hostModule = (installation, specifier) => import(pathToFileURL(createRequire(installation.installAnchor).resolve(specifier)).href)

/**
 * Install the packed set into the child profile with DSH's own plugin-manager operation
 * (PLACEMENT.install): nothing when every member is already at the instance's version; else the
 * exact npm specs; on any failure of that run, the bundled tarballs, copied into `vendor/` and added
 * offline. Bundles are not activated here: placeBundles writes the bundle list.
 * @param installation - resolveInstallation's result, with the host's `packageManager` when DSH
 *   supplies one (the plugin manager's own rule: that invocation, else `pnpmCommand`).
 */
async function installPackedSet(paths, boot, installation, set, signal) {
  const install = PLACEMENT.install
  const { dependencies } = boot.readProfileManifest(RUNTIME.profileName, paths.profile)
  const present = await Promise.all(install.order.map((name) => Object.hasOwn(dependencies ?? {}, name) && installedAt(paths.profile, name, set.version)))
  if (present.every(Boolean)) return
  const [{ runPluginCommand }, { PluginManager }] = await Promise.all([hostModule(installation, install.operations), hostModule(installation, install.manager)])
  const config = PluginManager.Config({})
  const manager = installation.packageManager ?? { command: config.pnpmCommand }
  const options = {
    ...manager,
    env: { ...manager.env, ...install.noRetries, [install.fetchTimeout]: String(config.inspectTimeoutMs) },
    ...(signal ? { signal } : {}),
    execution: install.execution,
    activateNewBundles: false,
    outputBytes: config.outputBytes,
    lockWaitMs: config.lockWaitMs,
    idleTimeoutMs: config.idleTimeoutMs,
    lookupTimeoutMs: config.inspectTimeoutMs,
  }
  const context = { profile: RUNTIME.profileName, dir: paths.profile, installAnchor: installation.installAnchor, cwd: paths.profile }
  // A throw (lock wait, pnpm missing, cancellation) counts as a failed run, as a non-zero exit does.
  const add = (specs, ...flags) => runPluginCommand(context, [install.command, ...specs, ...flags], options).catch((error) => ({ error }))
  if ((await add(install.order.map((name) => install.spec(name, set.version)))).exitCode === install.succeeded) return
  if (signal?.aborted) fail('START_INTERRUPTED')
  // Proven an owned real directory before anything in it is removed (R-FIX-INSTANCE F02): `vendor/`
  // is not one of the layout's checked directories, and a linked one would let the rm below delete
  // the link target's file. Its parent, the profile, is (files.js prepareLayout).
  const vendor = path.join(paths.profile, PLACEMENT.vendor)
  await ownedDirectory(vendor)
  const vendored = []
  for (const name of install.order) {
    const source = set.tarball(name)
    if (!(await exists(source))?.isFile()) fail(PLACEMENT.code.installFailed, PLACEMENT.installFailed('missing ' + source))
    const target = path.join(vendor, path.basename(source))
    await rm(target, { force: true })
    await copyFile(source, target)
    vendored.push(target)
  }
  const result = await add(vendored, install.offline)
  if (result.exitCode !== install.succeeded) fail(PLACEMENT.code.installFailed, PLACEMENT.installFailed(result.logPath ? 'see ' + result.logPath : String(result.error?.code ?? result.error?.message)))
}

/** One library package as its shipped files (Q-21), from its folder `root`. */
async function libraryPackage(name, root) {
  const manifest = await json(path.join(root, PLACEMENT.manifest))
  return { name, root, files: await shippedFiles(root, manifest), manifest }
}

/**
 * The folder of package `name` as a module beside `anchor` (a manifest path) resolves it. Needs the
 * package to export `./package.json`, as both libraries do.
 */
const packageRoot = (anchor, name) => path.dirname(createRequire(anchor).resolve(name + '/' + PLACEMENT.manifest))

/**
 * Locate a bundled workspace package for a checkout member: through Node resolution first, then
 * as a sibling folder, then at the library's known monorepo path in the same checkout.
 */
async function resolveBundledRoot(anchor, member, name) {
  try { return packageRoot(anchor, name) } catch (error) {
    if (error?.code !== PLACEMENT.unresolved) throw error
  }
  const sibling = path.join(path.dirname(member.root), name)
  if (await namedManifest(sibling, name)) return sibling
  // The renamed amenities and cross-component shared library need not be installed for a copy.
  // Derive the fallback from the selected bundle, not from the instance or another candidate checkout.
  if (member.monorepoRoot) {
    const library = PLACEMENT.checkout.libraries.find((library) => library.name === name)
    if (library) {
      const root = path.join(member.monorepoRoot, library.monorepoDirectory)
      if (await namedManifest(root, name)) return root
    }
  }
  fail(PLACEMENT.code.missing, name)
}

/**
 * A placed bundle's own libraries: the names in its `bundleDependencies`, each resolved from the
 * bundle's folder, as the bundle's modules resolve it (fishball-core's fishball-shared and its
 * bundled members fishball-heartbeat and fishball-taskboard). They come
 * from the bundle's dependency graph, never the instance's, because the instance depends on no
 * Fishball-side package (requirements 1.40, design §1.0b row 5); they are copied as files only.
 * Resolution walks up past the bundle's folder (with checkout-layout fallbacks), so
 * a copy found there must be the exact version the bundle pins; a missing or different one refuses
 * the start like a missing member.
 * Only the set's own libraries are copied: a bundled dependency pinned at the member's own version,
 * because the libraries move with the set's version (R-ARCH-08 rule 6). A third-party bundle (core's
 * @modelcontextprotocol/client, REL-PACK item 2) ships inside the packed tarball only, which the
 * packed path installs; a checkout's dev child runs without it, as before REL-PACK.
 */
async function bundledLibraries(member) {
  const anchor = path.join(member.root, PLACEMENT.manifest)
  const own = (member.manifest[PLACEMENT.bundledField] ?? []).filter((name) => member.manifest.dependencies?.[name] === member.manifest.version)
  return Promise.all(own.map(async (name) => {
    const library = await libraryPackage(name, await resolveBundledRoot(anchor, member, name))
    if (library.manifest.version !== member.manifest.dependencies?.[name]) fail(PLACEMENT.code.missing, name)
    return library
  }))
}

/**
 * One source per library name, the first found: a library two bundles both bundle (each at the
 * version it pins) is placed once.
 */
function distinctLibraries(libraries) {
  const byName = new Map()
  for (const library of libraries) if (!byName.has(library.name)) byName.set(library.name, library)
  return [...byName.values()]
}

/**
 * The placement record (3a): the names whose first placement is done. A damaged record refuses the
 * start with a typed code; deleting the file is a safe repair, because every placed name is also a
 * declared dependency of the profile, which keeps its on/off state the same way.
 */
async function readRecord(file) {
  if (!await exists(file)) return new Set()
  let record
  try { record = await jsonPrivate(file) } catch (error) { if (error instanceof SyntaxError) fail(PLACEMENT.code.record); throw error }
  if (record?.format !== PLACEMENT.recordFormat || !Array.isArray(record.placed) || record.placed.some((name) => typeof name !== 'string')) fail(PLACEMENT.code.record)
  return new Set(record.placed)
}

/** A checkout copy contains each set member and the libraries it bundles. */
async function copiedSources() {
  const members = await Promise.all(PLACEMENT.bundles.map(memberSource))
  const libraries = (await Promise.all(members.map(bundledLibraries))).flat()
  return [...members, ...distinctLibraries(libraries)]
}

/** The profile folders a copy placement writes each package into (both slots of replaceSlot). */
const copyParents = [PLACEMENT.vendor, PLACEMENT.modules]

/**
 * The packages no placement declares any more: the retired libraries and the withdrawn bundles
 * (constants.js PLACEMENT.withdrawnBundles). Their declarations, live links and copies are removed.
 */
const retiredPackages = [...PLACEMENT.checkout.retiredLibraries, ...PLACEMENT.withdrawnBundles]

/**
 * Delete what a copy placement left of a retired package (retiredPackages), library or bundle:
 * its `vendor/` and `node_modules/` copies and any interrupted swap beside them. Nothing loads or
 * declares them any more, but the files would stay forever (the user, 2026-11-30: delete them).
 * Only an owned real directory holding that package's manifest is removed: a link is the live-link
 * path's (retireLiveLinks) and is left as it is. A folder that is missing, linked or not this user's
 * is skipped rather than refused, so cleanup never blocks a start that placed nothing there (a
 * packed start). A missing slot is nothing to do, so every start may run it.
 */
async function removeRetiredCopies(profile) {
  const owned = (info) => info?.isDirectory() && info.uid === process.getuid()
  for (const parent of copyParents) {
    const directory = path.join(profile, parent)
    if (!owned(await exists(directory))) continue
    for (const { name } of retiredPackages) {
      await removeLeftovers(directory, name)
      const slot = path.join(directory, name)
      // lstat: a link is never a directory here, so its target is never reached.
      if (owned(await exists(slot)) && await namedManifest(slot, name)) await rm(slot, { recursive: true })
    }
  }
}

/** The only top-level profile slots live placement owns. */
const livePackages = [...PLACEMENT.bundles, ...PLACEMENT.checkout.libraries]
/** Slots an earlier instance may have declared: the current ones and the retired packages, which are only unlinked. */
const declaredPackages = [...livePackages, ...retiredPackages]

/** The managed live links a profile manifest's dependencies declare: package name to target. */
function liveDependencies(dependencies) {
  const { live, checkout } = PLACEMENT
  const links = new Map()
  for (const { name, directory, monorepoDirectory } of declaredPackages) {
    const spec = dependencies?.[name]
    if (typeof spec !== 'string' || !spec.startsWith(live.protocol)) continue
    const target = spec.slice(live.protocol.length)
    const legacyDirectory = path.posix.join(checkout.packages, directory)
    if (path.isAbsolute(target) && (checkoutRootFor(target, legacyDirectory) || checkoutRootFor(target, monorepoDirectory))) {
      links.set(name, path.normalize(target))
    }
  }
  return links
}

async function liveSources(repo) {
  const { checkout, code, live } = PLACEMENT
  if (typeof repo !== 'string' || !path.isAbsolute(repo)) fail(live.invalid, live.pathRequired)
  if (!(await exists(repo))?.isDirectory()) fail(live.invalid, live.unavailable(repo))
  const workspace = await realpath(repo)
  const packages = path.join(workspace, checkout.packages)
  // Choose one layout for the whole live set; a legacy checkout keeps its existing precedence.
  const legacy = (await exists(packages))?.isDirectory()
  if (!legacy && !(await exists(path.join(workspace, checkout.fishballComponent)))?.isDirectory()) {
    fail(live.invalid, live.unavailable(packages))
  }
  return Promise.all(livePackages.map(async ({ name, directory, monorepoDirectory }) => {
    const root = legacy ? path.join(packages, directory) : path.join(workspace, monorepoDirectory)
    // Monorepo paths have intermediate components; reject symlinked ancestors rather than
    // storing a noncanonical target.
    if (!(await exists(root))?.isDirectory() || (!legacy && await realpath(root) !== root) || !await namedManifest(root, name)) {
      fail(code.missing, live.unavailable(root) + ' (' + name + ')')
    }
    return { name, root, dependency: live.protocol + root }
  }))
}

async function linkSources(profile, sources) {
  const modules = path.join(profile, PLACEMENT.modules)
  await ownedDirectory(modules)
  for (const { name, root } of sources) {
    const slot = path.join(modules, name)
    if ((await exists(slot))?.isSymbolicLink() && path.resolve(modules, await readlink(slot)) === root) continue
    // The manifest already names the final slot, so an interrupted start leaves no undeclared link.
    await replaceSlot(modules, name, (target) => symlink(root, target), false)
  }
}

// Unlink an old live slot before changing its declaration, so an interrupted start never
// leaves an external link without its matching manifest entry. Unrelated slots are not touched.
async function retireLiveLinks(profile, previous, next) {
  if (!previous.size) return
  const modules = path.join(profile, PLACEMENT.modules)
  await ownedDirectory(modules)
  for (const [name, target] of previous) {
    if (next.get(name) === target) continue
    const slot = path.join(modules, name)
    const info = await exists(slot)
    if (info?.isSymbolicLink() && info.uid === process.getuid() && path.resolve(modules, await readlink(slot)) === target) await rm(slot)
  }
}

/** Whether package `name` is a link to a folder that no longer exists (moved or deleted). */
export function folderGone(profile, name) {
  const slot = path.join(profile, PLACEMENT.modules, name)
  return Boolean(lstatSync(slot, { throwIfNoEntry: false })?.isSymbolicLink()) && !existsSync(slot)
}

/**
 * Run `remove`, the pnpm removal of package `name`, with the link of a plugin installed from a folder
 * taken away first: in that same run pnpm can put another package's dependency of that name there,
 * and would move the linked folder's node_modules away (seen with pnpm 10.33). A failed removal puts
 * the link back.
 */
export async function removeUnlinked(profile, name, remove) {
  const slot = path.join(profile, PLACEMENT.modules, name)
  const target = (await exists(slot))?.isSymbolicLink() ? await readlink(slot) : undefined
  if (target !== undefined) await rm(slot)
  try { await remove() } catch (error) {
    if (target !== undefined && !await exists(slot)) await symlink(target, slot)
    throw error
  }
}

/**
 * Remove the links of plugins installed from a folder that the profile no longer declares: the link
 * itself, never what it points to. `pnpm remove` leaves such a link in place, and a later pnpm run
 * that puts a package of that name there moves the linked folder's own node_modules away (both seen
 * with pnpm 10.33). Links of declared packages stay; pnpm's own entries (`.bin`) and a
 * linked scope folder are left alone.
 */
export async function removeLeftoverLinks(profile) {
  const modules = path.join(profile, PLACEMENT.modules)
  const manifest = await json(path.join(profile, PLACEMENT.manifest))
  const declared = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies }
  const names = async (directory) => (await exists(directory))?.isDirectory() ? readdir(directory) : []
  for (const entry of await names(modules)) {
    if (entry.startsWith(PLACEMENT.hidden)) continue
    const packages = entry.startsWith(PLACEMENT.scope) ? (await names(path.join(modules, entry))).map((name) => path.posix.join(entry, name)) : [entry]
    for (const name of packages) {
      const slot = path.join(modules, name)
      if (!Object.hasOwn(declared, name) && (await exists(slot))?.isSymbolicLink()) await rm(slot)
    }
  }
}

/**
 * `manifest` without the declarations and `dsh.profile.bundles` entries of the packages no placement
 * declares any more (retiredPackages), or undefined when it holds none of them. A retired library may
 * be listed as a bundle too: fishball-consultant could be installed by itself, and DSH does not boot a
 * profile that lists a bundle it cannot find. Every other bundle keeps its place.
 * @returns {{manifest: object, bundles: string[]} | undefined}
 */
function withoutRetiredPackages(manifest) {
  const names = retiredPackages.map(({ name }) => name)
  const bundles = manifest.dsh?.profile?.bundles ?? []
  const held = (name) => Object.hasOwn(manifest.dependencies ?? {}, name) || bundles.includes(name)
  if (!names.some(held)) return undefined
  const dependencies = { ...manifest.dependencies }
  for (const name of names) delete dependencies[name]
  return { manifest: { ...manifest, dependencies }, bundles: bundles.filter((name) => !names.includes(name)) }
}

/**
 * Place the set and its libraries into the child profile, before it
 * loads (design §8.1). Every start installs or refreshes the set, then writes
 * `dsh.profile.bundles`:
 * - a bundle is switched on at its first placement only: a name the record holds, or one the
 *   profile already declared as a dependency before this start (a V2 profile's hand-installed
 *   copy, design §10), keeps the state the owner gave it, so a disable survives and a copy deleted
 *   while off returns off (R-BND-02). The manifest is read before the install, because the install
 *   itself declares the members;
 * - every other bundle keeps its place, and the placed ones follow in PLACEMENT.bundles order:
 *   fishball-core last so its guards apply to the preceding rows (R-FB-12);
 * - a retired package (retiredPackages) loses its managed live link
 *   first (retireLiveLinks), then its declaration and bundle entry, before anything is installed; a
 *   copy or packed start then deletes its owned copies like a retired library's.
 * Copy/packed placement completes before the final bundle selection is written.
 * Live placement declares the links first so a partial link swap is recoverable.
 * @param paths - the runtime layout (files.js pathsFor).
 * @param boot - the installation's dsh-app-boot module (readProfileManifest, writeProfileBundles).
 * @param installation - the running DSH installation (installation.js resolveInstallation).
 * @param [signal] - the start's abort signal; it cancels a packed install still running.
 * @param [fishballLiveRepo] - the trusted checkout's absolute root, or undefined for copies/releases.
 * @returns a map of live package names to canonical roots (empty for copies/releases).
 */
export async function placeBundles(paths, boot, installation, signal, fishballLiveRepo) {
  let before = boot.readProfileManifest(RUNTIME.profileName, paths.profile)
  const recordFile = path.join(paths.profile, PLACEMENT.record)
  const placed = await readRecord(recordFile)
  const linked = fishballLiveRepo !== undefined
  const live = linked ? await liveSources(fishballLiveRepo) : []
  const liveLinks = new Map(live.map(({ name, root }) => [name, root]))
  const previous = liveDependencies(before.dependencies)
  await retireLiveLinks(paths.profile, previous, liveLinks)
  // Withdraw retired packages before anything is installed: once the new fishball-core is in
  // place, a still-selected fishball-amenities would insert the same rows and stop the child's boot.
  const withdrawal = withoutRetiredPackages(before)
  if (withdrawal) {
    await writeProfileBundles(boot, paths.profile, withdrawal.manifest, withdrawal.bundles)
    before = boot.readProfileManifest(RUNTIME.profileName, paths.profile)
  }
  const set = linked ? undefined : await packedSet()
  // pnpm must not consume live specs or mistake a same-version link for a packed release.
  if (set && previous.size) {
    const dependencies = { ...before.dependencies }
    for (const name of previous.keys()) delete dependencies[name]
    await writeProfileBundles(boot, paths.profile, { ...before, dependencies }, before.dsh?.profile?.bundles ?? [])
  }
  // Before pnpm runs, and after the last change of the declarations above.
  await removeLeftoverLinks(paths.profile)
  // Packed archives already carry their libraries; only checkout copies need separate slots.
  if (set) await installPackedSet(paths, boot, installation, set, signal)
  const sources = linked ? live : set ? [] : await copiedSources()
  if (!linked) {
    for (const source of sources) {
      for (const parent of copyParents) {
        await replaceSlot(path.join(paths.profile, parent), source.name, (target) => writePackage(source.root, source.files, source.manifest, target))
      }
    }
  }
  const manifest = boot.readProfileManifest(RUNTIME.profileName, paths.profile)
  const declared = manifest.dependencies ?? {}
  const current = manifest.dsh?.profile?.bundles ?? []
  const names = PLACEMENT.bundles.map((bundle) => bundle.name)
  const enabled = names.filter((name) => current.includes(name) || !(placed.has(name) || Object.hasOwn(before.dependencies ?? {}, name)))
  const bundles = [...current.filter((name) => !names.includes(name)), ...enabled]
  const dependencies = { ...declared }
  if (!linked && !set) for (const name of previous.keys()) delete dependencies[name]
  // A retired library is never placed again; its old declaration (live link or vendored copy) goes.
  for (const { name } of retiredPackages) delete dependencies[name]
  for (const source of sources) dependencies[source.name] = source.dependency ?? PLACEMENT.dependency(source.name)
  const unchanged = sameBundles(current, bundles) && Object.keys(declared).length === Object.keys(dependencies).length
    && Object.entries(dependencies).every(([name, spec]) => declared[name] === spec)
  // Commit the live specs before creating external links. A missing slot can be retried.
  // Old vendor artifacts of current members remain inert.
  if (!unchanged) await writeProfileBundles(boot, paths.profile, { ...manifest, dependencies }, bundles)
  // After the declaration is gone, so an interrupted start never declares a deleted copy.
  if (!linked) await removeRetiredCopies(paths.profile)
  if (linked) await linkSources(paths.profile, live)
  if (names.some((name) => !placed.has(name))) await writePrivate(recordFile, { format: PLACEMENT.recordFormat, placed: names })
  return liveLinks
}

/**
 * The instance's lifecycle code for one child, in the profile (RUNTIME.snapshot and the
 * modules they reach), as copyChildCode always wrote it: exclusive, under the instance id.
 * @returns {Promise<string>} the lifecycle row's module path.
 */
export async function snapshotLifecycle(destination) {
  const { lifecycle, childRow, entries } = RUNTIME.snapshot
  for (const file of await moduleClosure(INSTANCE_ROOT, [lifecycle, childRow, ...entries])) await copyFile(path.join(INSTANCE_ROOT, file), path.join(destination, file))
  return path.join(destination, lifecycle)
}
