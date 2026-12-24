/**
 * A child profile whose plugins come from the owner's folders, driven only through public surfaces:
 * composedProfile (everything a start does before its launch) and createChildPlugins (the Fishball
 * tab's operations) on the installed pnpm. pnpm runs offline, or against a case's loopback registry.
 *
 * `plant` lays out by hand what `pnpm add <folder>` leaves (measured on pnpm 10.33): a relative link
 * in the package's slot, a `link:` declaration and the command's link in node_modules/.bin.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { FOLDER_PLUGIN, packFolder, rowOf, treeState, writeFolderPlugin } from '@dsh-instance/test-helpers/folder-plugin'
import { childPluginsOf, scopeOf } from '../host/worlds.mjs'
import { CHILD, MANIFEST } from '../placement/constants.mjs'
import { childProfile, composeWorld, placedCopy, profileBundles, profileManifest, setProfileBundles, writeFile } from '../placement/subject.mjs'

export const FOLDER = Object.freeze({
  ...FOLDER_PLUGIN,
  owner: 'owner folder', moved: 'moved away', packed: 'packed', sources: 'sources',
  other: 'fbtest-other-plugin', copy: 'fbtest-private-copy',
  workspace: Object.freeze([...CHILD.runtime, 'workspace']),
  binFolder: '.bin', linkProtocol: 'link:',
  pnpm: 'pnpm', offline: Object.freeze({ npm_config_offline: 'true' }),
})
const [, MODULES] = CHILD.copyDirs

/** Links are looked at themselves, never followed. */
export const linkAt = (file) => (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ? fs.readlinkSync(file) : undefined)
export const absent = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) === undefined

export function plantLink(target, link) {
  fs.mkdirSync(path.dirname(link), { recursive: true })
  fs.symlinkSync(path.relative(path.dirname(link), target), link)
}

/** One placed child on `sdk`; `registry`: a loopback registry's URL, else pnpm is offline. */
export async function folderWorld(t, sdk, { registry } = {}) {
  const world = await composeWorld(scopeOf(t), sdk)
  const { root, mainHome } = world
  await world.compose()
  const { plugins, warnings } = await childPluginsOf(t, sdk, mainHome, {
    packageManager: { command: FOLDER.pnpm, args: [], env: registry ? { npm_config_registry: registry } : FOLDER.offline },
  })
  let requests = 0
  const succeeds = (answer) => { assert.equal(answer.ok, true, JSON.stringify([answer, warnings])); return answer }
  const slot = (name) => placedCopy(mainHome, name, MODULES)
  const w = {
    ...world, plugins, slot, modules: path.join(childProfile(mainHome), MODULES),
    binLink: path.join(childProfile(mainHome), MODULES, FOLDER.binFolder, FOLDER.command),
    manifest: () => profileManifest(mainHome),
    /** An owner's plugin folder, outside the runtime unless `parent` says so. */
    folder: (name, { parent = path.join(root, FOLDER.owner), ...options } = {}) => writeFolderPlugin(path.join(parent, rowOf(name)), name, options),
    /** A package of `name` packed as a tarball, with these `dependencies`. */
    tarball: (name, { version = FOLDER.published, dependencies = {} } = {}) => packFolder(
      writeFolderPlugin(path.join(root, FOLDER.sources, rowOf(name) + version), name, { version, installed: false, manifest: { dependencies } }),
      path.join(root, FOLDER.packed)),
    /** The ids of the rows a start would run. */
    start: async () => (await world.compose()).entries.map(({ id }) => id),
    install: async (spec) => succeeds(await plugins.install({ spec, requestId: 'fbtest-folder-' + ++requests })),
    uninstall: async (name) => succeeds(await plugins.uninstall(name)),
    listed: async (name) => succeeds(await plugins.list()).bundles.some((bundle) => bundle.name === name),
    /** `field`: the manifest field declaring it (none: a leftover); `enabled`: selected in the child. */
    plant(folder, name, { field, enabled = false } = {}) {
      plantLink(folder, slot(name))
      if (absent(w.binLink)) plantLink(path.join(slot(name), FOLDER.bin), w.binLink)
      if (field) {
        const manifest = w.manifest()
        manifest[field] = { ...manifest[field], [name]: FOLDER.linkProtocol + folder }
        writeFile(path.join(childProfile(mainHome), MANIFEST), manifest)
      }
      if (enabled) w.enable(name)
      return linkAt(slot(name))
    },
    enable: (name) => setProfileBundles(mainHome, [...profileBundles(mainHome), name]),
  }
  return w
}

/** Move `folder` away; answers the function that moves it back. */
export function moveAway(folder) {
  const away = folder + ' ' + FOLDER.moved
  fs.renameSync(folder, away)
  return () => fs.renameSync(away, folder)
}

/** `check()` fails when anything below `folder` changed since this call. */
export function guard(folder) {
  const before = treeState(folder)
  return (step) => assert.deepEqual(treeState(folder), before, step + ': the owner\'s folder changed')
}
