/**
 * The live-placement world shared by the live and withdrawn-umbrella cases: a composition world
 * (subject.mjs composeWorld) plus a second fake checkout selected as `fishballLiveRepo`, and what a
 * placed child must look like after a live start (links into that checkout) or a default start (real
 * copies). Only the public composedProfile is driven.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { cleanups } from '@dsh-instance/test-helpers/scratch'
import { BUNDLES, CHILD, FAKE_REPO, MANIFEST, MEMBER_PACKAGES, SET } from './constants.mjs'
import { childProfile, composeWorld, fakeFishball, native, placedCopy, profileManifest, writeFile } from './subject.mjs'

export const LIVE = Object.freeze({
  checkout: 'live checkout',
  sharedFolder: 'shared',
  unrelated: 'unrelated-plugin',
  missingRoot: 'no checkout',
  emptyRoot: 'empty checkout',
  movedCheckout: 'moved checkout',
  staleTarball: SET.core + '-' + SET.version + '.tgz',
})
/** Every package a live start links: [name, its folder under the checkout's packages/]. */
export const LIVE_PACKAGES = Object.freeze([
  [SET.core, FAKE_REPO.coreFolder],
  [SET.library, LIVE.sharedFolder],
  ...MEMBER_PACKAGES.map((name) => [name, name]),
])
/** Every package a default start copies: the bundles, core's members and its library. */
const PLACED_NAMES = Object.freeze([...BUNDLES, ...MEMBER_PACKAGES, SET.library])
export const [VENDOR, MODULES] = CHILD.copyDirs
export const packages = (repo, ...segments) => path.join(repo, FAKE_REPO.packages, ...segments)
export const linkSpec = (target) => 'link:' + target

export async function liveWorld(t, sdk, { shadowShared = false } = {}) {
  const world = await composeWorld(cleanups(t), sdk)
  // Keep the configured live repo independent of the default copy source (FISHBALL_REPO).
  const { repo: liveRepo } = fakeFishball(path.join(world.root, LIVE.checkout))
  const sharedLookup = path.join(liveRepo, FAKE_REPO.modules, SET.library)
  const sharedRoot = packages(liveRepo, LIVE.sharedFolder)
  if (shadowShared) {
    fs.cpSync(sharedLookup, sharedRoot, { recursive: true })
  } else {
    // Workspace Node resolution and the child's live link must reach the same package root.
    fs.renameSync(sharedLookup, sharedRoot)
    fs.symlinkSync(sharedRoot, sharedLookup, 'dir')
  }
  return { ...world, liveRepo, composeLive: () => world.compose({ fishballLiveRepo: liveRepo }) }
}

export function fishballDependencies(mainHome) {
  return Object.fromEntries(Object.entries(profileManifest(mainHome).dependencies).filter(([name]) => name.startsWith(SET.prefix)))
}

export const liveDependencySpecs = (repo) => Object.fromEntries(LIVE_PACKAGES.map(([name, folder]) => [name, linkSpec(packages(repo, folder))]))

/** Add dependency specs to the child profile's manifest, as an earlier instance or the owner left them; returns the manifest. */
export function declareDependencies(mainHome, specs) {
  const manifest = profileManifest(mainHome)
  Object.assign(manifest.dependencies, specs)
  writeFile(path.join(childProfile(mainHome), MANIFEST), manifest)
  return manifest
}

export function assertLiveResolution({ mainHome, liveRepo }) {
  assert.deepEqual(fishballDependencies(mainHome), liveDependencySpecs(liveRepo))
  for (const [name, folder] of LIVE_PACKAGES) {
    const target = packages(liveRepo, folder)
    assert.equal(fs.realpathSync(placedCopy(mainHome, name, MODULES)), fs.realpathSync(target), name + ' resolves to checkout')
  }
}

export function assertDefaultPlacement({ mainHome }) {
  assert.deepEqual(fishballDependencies(mainHome), Object.fromEntries(PLACED_NAMES.map((name) => [name, CHILD.dependency(name)])))
  for (const name of PLACED_NAMES) {
    for (const dir of CHILD.copyDirs) assert.ok(fs.lstatSync(placedCopy(mainHome, name, dir)).isDirectory(), dir + ': ' + name + ' must be a real copy, not a link')
  }
  for (const dir of CHILD.copyDirs) {
    const core = placedCopy(mainHome, SET.core, dir)
    assert.ok(fs.existsSync(path.join(core, native(FAKE_REPO.mustShip))), dir + ': included source must be copied')
    assert.equal(fs.existsSync(path.join(core, native(FAKE_REPO.excluded))), false, dir + ': release exclusion must still apply')
  }
}

/** A package folder (its manifest and one file) at `at`; name null leaves the manifest out. */
export function writePackageFolder(at, name, content) {
  if (name !== null) writeFile(path.join(at, MANIFEST), { name, version: SET.version })
  writeFile(path.join(at, content), '// ' + path.basename(at) + '\n')
}

/** An unrelated plugin the owner installed in the child (a registry spec with its installed folder). */
export function declareUnrelated(mainHome) {
  writeFile(path.join(placedCopy(mainHome, LIVE.unrelated, MODULES), MANIFEST), { name: LIVE.unrelated, version: SET.version })
  declareDependencies(mainHome, { [LIVE.unrelated]: SET.version })
}

/** Every file below a folder, relative and sorted: what "untouched" compares. */
export const filesBelow = (at) => fs.readdirSync(at, { recursive: true }).sort()
