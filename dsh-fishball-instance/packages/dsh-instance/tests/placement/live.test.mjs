/** Live placement through the same public composition API as default copy placement. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { cleanups } from '@dsh-instance/test-helpers/scratch'
import { AMENITY_PACKAGES, BUNDLES, CHILD, CODE, FAKE_REPO, MANIFEST, OVERLAY, RETIRED_BOARD, RETIRED_COPIES, SET } from './constants.mjs'
import { childProfile, composeWorld, deleteCopies, fakeFishball, fishballBundles, native, placedCopy, profileBundles, profileManifest, setProfileBundles, tracesOf, writeFile } from './subject.mjs'

const LIVE = Object.freeze({
  checkout: 'live checkout',
  consultant: 'fishball-consultant',
  sharedFolder: 'shared',
  unrelated: 'unrelated-plugin',
  missingRoot: 'no checkout',
  emptyRoot: 'empty checkout',
  movedCheckout: 'moved checkout',
  staleTarball: SET.core + '-' + SET.version + '.tgz',
})
const LIVE_PACKAGES = Object.freeze([
  [SET.core, FAKE_REPO.coreFolder],
  [SET.library, LIVE.sharedFolder],
  ...[SET.amenities, ...AMENITY_PACKAGES, LIVE.consultant].map((name) => [name, name]),
])
const [VENDOR, MODULES] = CHILD.copyDirs
const packages = (repo, ...segments) => path.join(repo, FAKE_REPO.packages, ...segments)
const linkSpec = (target) => 'link:' + target

async function liveWorld(t, sdk, { shadowShared = false } = {}) {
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
  writeFile(packages(liveRepo, LIVE.consultant, MANIFEST), { name: LIVE.consultant, version: SET.version })
  return { ...world, liveRepo, composeLive: () => world.compose({ fishballLiveRepo: liveRepo }) }
}

function fishballDependencies(mainHome) {
  return Object.fromEntries(Object.entries(profileManifest(mainHome).dependencies).filter(([name]) => name.startsWith(SET.prefix)))
}

const liveDependencySpecs = (repo) => Object.fromEntries(LIVE_PACKAGES.map(([name, folder]) => [name, linkSpec(packages(repo, folder))]))

function declareDependencies(mainHome, specs) {
  const manifest = profileManifest(mainHome)
  Object.assign(manifest.dependencies, specs)
  writeFile(path.join(childProfile(mainHome), MANIFEST), manifest)
  return manifest
}

function assertLiveResolution({ mainHome, liveRepo }) {
  assert.deepEqual(fishballDependencies(mainHome), liveDependencySpecs(liveRepo))
  for (const [name, folder] of LIVE_PACKAGES) {
    const target = packages(liveRepo, folder)
    assert.equal(fs.realpathSync(placedCopy(mainHome, name, MODULES)), fs.realpathSync(target), name + ' resolves to checkout')
  }
}

function assertDefaultPlacement({ mainHome }) {
  const names = [...BUNDLES, ...AMENITY_PACKAGES, SET.library]
  assert.deepEqual(fishballDependencies(mainHome), Object.fromEntries(names.map((name) => [name, CHILD.dependency(name)])))
  for (const dir of CHILD.copyDirs) {
    const core = placedCopy(mainHome, SET.core, dir)
    assert.ok(fs.lstatSync(core).isDirectory(), dir + ': core must be a real copy')
    assert.ok(fs.existsSync(path.join(core, native(FAKE_REPO.mustShip))), dir + ': included source must be copied')
    assert.equal(fs.existsSync(path.join(core, native(FAKE_REPO.excluded))), false, dir + ': release exclusion must still apply')
  }
}

/**
 * PLACE-RETIRED: how an earlier instance left fishball-board in the child. Each seed returns the
 * board entries a live start may leave: none for the dangling live link (it must go), the
 * pre-existing copies for the vendored board (live mode only forbids creating new ones). A default
 * (copy) start deletes the copies too, so it leaves none (BOARD_STARTS retiresCopies).
 */
const BOARD_SEEDS = [
  ['PLACE-RETIRED-01', 'dangling live link', async (world) => {
    await world.composeLive()
    const target = path.join(world.liveRepo, ...RETIRED_BOARD.liveFolder)
    assert.equal(fs.existsSync(target), false, 'the board is absent from the checkout')
    fs.symlinkSync(target, placedCopy(world.mainHome, RETIRED_BOARD.name, MODULES), 'dir')
    declareDependencies(world.mainHome, { [RETIRED_BOARD.name]: linkSpec(target) })
    return []
  }],
  ['PLACE-RETIRED-02', 'vendored copy', async (world) => {
    await world.compose()
    for (const dir of CHILD.copyDirs) writeBoardCopy(world.mainHome, dir, RETIRED_BOARD.name)
    declareDependencies(world.mainHome, { [RETIRED_BOARD.name]: CHILD.dependency(RETIRED_BOARD.name) })
    return CHILD.copyDirs.map((dir) => dir + '/' + RETIRED_BOARD.name)
  }],
]
/** The next start's placement mode, what it must place, and whether it deletes the board's copies (R1, R4). */
const BOARD_STARTS = [
  ['live start', (world) => world.composeLive(), assertLiveResolution, false],
  ['default start', (world) => world.compose(), assertDefaultPlacement, true],
]

/** A package folder (its manifest and one file) at `at`; name null leaves the manifest out. */
function writePackageFolder(at, name) {
  if (name !== null) writeFile(path.join(at, MANIFEST), { name, version: SET.version })
  writeFile(path.join(at, RETIRED_COPIES.content), '// ' + path.basename(at) + '\n')
}

/**
 * A folder named `entry` in one of the profile's copy folders. A board copy or swap leftover holds the
 * board's own manifest, as placement writes it (what makes it placement-owned); a near miss its own name.
 */
const writeBoardCopy = (mainHome, dir, entry, name = boardOwned(entry) ? RETIRED_BOARD.name : entry) => writePackageFolder(placedCopy(mainHome, entry, dir), name)

/** Every file below a folder, relative and sorted: what "untouched" compares. */
const filesBelow = (at) => fs.readdirSync(at, { recursive: true }).sort()

/** Whether a copy-folder entry is one the copy start owns for the board (R1): the folder or a swap leftover. */
const boardOwned = (entry) => entry === RETIRED_BOARD.name || RETIRED_COPIES.swapMarks.some((mark) => entry.startsWith(RETIRED_BOARD.name + mark))

/** Every copy-folder entry the board does not own, per folder, and the non-board dependencies: what a start must keep (R2, R3). */
function otherState(mainHome) {
  const entries = Object.fromEntries(CHILD.copyDirs.map((dir) => {
    const at = path.join(childProfile(mainHome), dir)
    return [dir, fs.existsSync(at) ? fs.readdirSync(at).filter((entry) => !boardOwned(entry)).sort() : []]
  }))
  const { [RETIRED_BOARD.name]: board, ...dependencies } = profileManifest(mainHome).dependencies
  return { entries, dependencies }
}

/** A folder outside the profile under the temp root, holding a board-named package. */
function outsideBoard(world) {
  const target = path.join(world.root, RETIRED_COPIES.outside)
  writePackageFolder(target, RETIRED_BOARD.name)
  return target
}

/** PLACE-RETIRED-04, board slots placement does not own: [part, plant(world, slot) → the folder that must survive]. */
const FOREIGN_SLOTS = [
  ['symlink out of the profile', (world, slot) => {
    const target = outsideBoard(world)
    fs.symlinkSync(target, slot, 'dir')
    return target
  }],
  ['folder without package.json', (world, slot) => (writePackageFolder(slot, null), slot)],
  ['folder of another package', (world, slot) => (writePackageFolder(slot, LIVE.unrelated), slot)],
]

/** The profile's vendor/ folder, removed with a guard: the copy folder directly inside the child profile. */
function removeVendor(mainHome) {
  const vendor = path.join(childProfile(mainHome), VENDOR)
  if (path.dirname(vendor) !== childProfile(mainHome)) throw new Error('unexpected vendor folder ' + vendor)
  fs.rmSync(vendor, { recursive: true, force: true })
  return vendor
}

/**
 * PLACE-RETIRED-05, vendor/ states: [part, prepare(world) → { kept, link } (the folder that must
 * survive and the link that must stay, or nulls), the refusal code, or null when the start succeeds].
 * A linked vendor/ is refused by copy placement's existing safety rule (lead's decision, 2026-11-30).
 */
const VENDOR_STATES = [
  ['missing', ({ mainHome }) => (removeVendor(mainHome), { kept: null, link: null }), null],
  ['a symlink to a folder with a board copy', (world) => {
    const kept = path.join(world.root, RETIRED_COPIES.outsideVendor)
    writePackageFolder(path.join(kept, RETIRED_BOARD.name), RETIRED_BOARD.name)
    const link = removeVendor(world.mainHome)
    fs.symlinkSync(kept, link, 'dir')
    return { kept, link }
  }, CODE.unsafeDirectory],
]

const nearMissCopies = (mainHome) => CHILD.copyDirs.flatMap((dir) => RETIRED_COPIES.nearMisses.map((entry) => path.join(placedCopy(mainHome, entry, dir), RETIRED_COPIES.content)))
const allLeftovers = (dir) => RETIRED_COPIES.leftovers.map((entry) => [dir, entry])

/**
 * PLACE-RETIRED-03 decision table, the board's on-disk state before a copy start: [part, copy-folder
 * entries ([folder, entry]), whether the profile declares it]. Absent and one-copy rows are R2's boundaries.
 */
const COPY_STATES = [
  ['absent', [], false],
  ['vendor copy only', [[VENDOR, RETIRED_BOARD.name]], true],
  ['node_modules copy only', [[MODULES, RETIRED_BOARD.name]], true],
  ['both copies, declared', CHILD.copyDirs.map((dir) => [dir, RETIRED_BOARD.name]), true],
  ['both copies, undeclared', CHILD.copyDirs.map((dir) => [dir, RETIRED_BOARD.name]), false],
  ['swap leftovers only', CHILD.copyDirs.flatMap(allLeftovers), false],
  ['both copies and swap leftovers', CHILD.copyDirs.flatMap((dir) => [[dir, RETIRED_BOARD.name], ...allLeftovers(dir)]), true],
]

/** An unrelated plugin the owner installed in the child (a registry spec with its installed folder). */
function declareUnrelated(mainHome) {
  writeFile(path.join(placedCopy(mainHome, LIVE.unrelated, MODULES), MANIFEST), { name: LIVE.unrelated, version: SET.version })
  declareDependencies(mainHome, { [LIVE.unrelated]: SET.version })
}

const INVALID_REPOS = [
  ['relative', () => LIVE.checkout, /fishballLiveRepo|absolute/i],
  ['missing', ({ root }) => path.join(root, LIVE.missingRoot), /fishballLiveRepo|no checkout/i],
  ['file, not a directory', ({ liveRepo }) => path.join(liveRepo, MANIFEST), /fishballLiveRepo|package[.]json/i],
  ['missing packages directory', ({ root }) => fs.mkdtempSync(path.join(root, LIVE.emptyRoot)), /fishballLiveRepo|packages/i],
  ['missing member', ({ liveRepo }) => {
    fs.renameSync(packages(liveRepo, LIVE.consultant, MANIFEST), packages(liveRepo, LIVE.consultant, MANIFEST + '.absent'))
    return liveRepo
  }, /fishball-consultant/i],
  ['wrong package identity', ({ liveRepo }) => {
    writeFile(packages(liveRepo, LIVE.sharedFolder, MANIFEST), { name: LIVE.unrelated, version: SET.version })
    return liveRepo
  }, /fishball-shared|unrelated-plugin/i],
]

eachSdk((sdk) => {
  caseTest(sdk, 'LIVE-DT-01', 'default and live', 'keeps server HMR off in default placement and enables it for a live checkout', async (t) => {
    const world = await liveWorld(t, sdk)
    const hmrOf = ({ overlay }) => overlay.find(({ id }) => id === OVERLAY.hmr)
    assert.equal(hmrOf(await world.compose())?.disabled, true, 'server HMR must stay off in default placement')
    const liveHmr = hmrOf(await world.composeLive())
    assert.equal(liveHmr?.disabled, false, 'the live overlay must enable server HMR')
    const roots = liveHmr.config?.root
    assert.ok(Array.isArray(roots), 'server HMR must have a list of watch roots')
    for (const [name, folder] of LIVE_PACKAGES) {
      const realRoot = fs.realpathSync(packages(world.liveRepo, folder))
      assert.ok(roots.includes(realRoot), name + ' checkout root must be watched by server HMR')
    }
  })

  caseTest(sdk, 'LIVE-UC-01', 'fresh', 'links the six checkout packages without making vendor copies or enabling extra bundles', async (t) => {
    const world = await liveWorld(t, sdk)
    await world.composeLive()
    assertLiveResolution(world)
    assert.deepEqual(fishballBundles(world.mainHome), BUNDLES)
    for (const [name] of LIVE_PACKAGES) {
      assert.equal(fs.lstatSync(placedCopy(world.mainHome, name, VENDOR), { throwIfNoEntry: false }), undefined, name + ' made a vendor copy')
    }
    assert.ok(fs.existsSync(path.join(placedCopy(world.mainHome, SET.core, MODULES), native(FAKE_REPO.excluded))), 'live core exposes checkout files excluded from a release copy')
  })

  caseTest(sdk, 'LIVE-ST-01', 'copy → live → copy', 'preserves a disabled bundle, ignores the stale core tarball in live mode and restores release copies', async (t) => {
    const world = await liveWorld(t, sdk)
    await world.compose()
    assertDefaultPlacement(world)
    setProfileBundles(world.mainHome, profileBundles(world.mainHome).filter((name) => name !== SET.core))
    // A prior packed child can leave a tarball. Its presence must not select it in live mode.
    writeFile(placedCopy(world.mainHome, LIVE.staleTarball, VENDOR), 'not a usable tarball')
    await world.composeLive()
    assertLiveResolution(world)
    assert.deepEqual(fishballBundles(world.mainHome), [SET.amenities])
    await world.compose()
    assertDefaultPlacement(world)
    assert.deepEqual(fishballBundles(world.mainHome), [SET.amenities])
    assert.equal(fs.lstatSync(placedCopy(world.mainHome, LIVE.consultant, MODULES), { throwIfNoEntry: false }), undefined, 'live-only consultant link must not survive copy placement')
  })

  caseTest(sdk, 'LIVE-ST-02', 'retry and restore', 'repairs a partially switched profile and restores copies after the checkout moves', async (t) => {
    const world = await liveWorld(t, sdk)
    const { mainHome, liveRepo } = world
    await world.compose()
    // Simulate an interruption after publishing the links, before repairing all package slots.
    declareDependencies(mainHome, liveDependencySpecs(liveRepo))
    deleteCopies(mainHome, SET.amenities)
    assert.ok(fs.lstatSync(placedCopy(mainHome, SET.core, MODULES)).isDirectory(), 'core is still a snapshot')
    assert.ok(!fs.existsSync(placedCopy(mainHome, SET.amenities, MODULES)), 'the amenities slot is still missing')
    await world.composeLive()
    assertLiveResolution(world)
    assert.deepEqual(fishballBundles(mainHome), BUNDLES)

    fs.renameSync(liveRepo, path.join(world.root, LIVE.movedCheckout))
    const coreSlot = placedCopy(mainHome, SET.core, MODULES)
    assert.ok(fs.lstatSync(coreSlot).isSymbolicLink() && !fs.existsSync(coreSlot), 'the managed core link is now dangling')
    await world.compose()
    assertDefaultPlacement(world)
    assert.deepEqual(fishballBundles(mainHome), BUNDLES)
    assert.equal(fs.lstatSync(placedCopy(mainHome, LIVE.consultant, MODULES), { throwIfNoEntry: false }), undefined, 'default placement removes the dangling live-only link')
  })

  for (const [id, seedTitle, seed] of BOARD_SEEDS) {
    for (const [startTitle, start, assertPlaced, retiresCopies] of BOARD_STARTS) {
      caseTest(sdk, id, startTitle, 'ST placed → ' + seedTitle + ' of the removed fishball-board declared → start → restart; EP ' + startTitle + ': both starts succeed, drop the board and place the current set', async (t) => {
        const world = await liveWorld(t, sdk)
        const leftovers = await seed(world)
        declareUnrelated(world.mainHome)
        for (const round of ['start', 'restart']) {
          await start(world)
          assertPlaced(world)
          assert.deepEqual(fishballBundles(world.mainHome), BUNDLES, round)
          const traces = tracesOf(world.mainHome, RETIRED_BOARD.name)
          const allowed = retiresCopies ? [] : leftovers
          assert.deepEqual(traces.filter((trace) => !allowed.includes(trace)), [], round + ': fishball-board traces')
          assert.equal(profileManifest(world.mainHome).dependencies[LIVE.unrelated], SET.version, round + ': unrelated dependency kept')
          assert.ok(fs.existsSync(path.join(placedCopy(world.mainHome, LIVE.unrelated, MODULES), MANIFEST)), round + ': unrelated package kept')
        }
      })
    }
  }

  for (const [part, entries, declared] of COPY_STATES) {
    caseTest(sdk, 'PLACE-RETIRED-03', part, 'DT board copy state × near misses → copy start → restart: deletes every board-owned copy and leftover, keeps everything else', async (t) => {
      const world = await liveWorld(t, sdk)
      await world.compose()
      declareUnrelated(world.mainHome)
      for (const dir of CHILD.copyDirs) for (const entry of RETIRED_COPIES.nearMisses) writeBoardCopy(world.mainHome, dir, entry)
      for (const [dir, entry] of entries) writeBoardCopy(world.mainHome, dir, entry)
      if (declared) declareDependencies(world.mainHome, { [RETIRED_BOARD.name]: CHILD.dependency(RETIRED_BOARD.name) })
      const kept = otherState(world.mainHome)
      for (const round of ['start', 'restart']) {
        await world.compose()
        assertDefaultPlacement(world)
        assert.deepEqual(fishballBundles(world.mainHome), BUNDLES, round)
        assert.deepEqual(otherState(world.mainHome), kept, round + ': other packages and dependencies unchanged')
        for (const file of nearMissCopies(world.mainHome)) assert.ok(fs.existsSync(file), round + ': near miss kept ' + file)
        const nearMissTraces = CHILD.copyDirs.flatMap((dir) => RETIRED_COPIES.nearMisses.map((entry) => dir + '/' + entry))
        assert.deepEqual(tracesOf(world.mainHome, RETIRED_BOARD.name).filter((trace) => !nearMissTraces.includes(trace)), [], round + ': fishball-board traces')
      }
    })
  }

  for (const dir of CHILD.copyDirs) {
    for (const [part, plant] of FOREIGN_SLOTS) {
      caseTest(sdk, 'PLACE-RETIRED-04', dir + ' ' + part, 'EP a board slot placement does not own → copy start: it is left untouched (a link is not followed, its target keeps its contents)', async (t) => {
        const world = await liveWorld(t, sdk)
        await world.compose()
        const kept = plant(world, placedCopy(world.mainHome, RETIRED_BOARD.name, dir))
        const before = filesBelow(kept)
        // Only that nothing is deleted is required here; whether the start accepts the foreign slot is not.
        await Promise.allSettled([world.compose()])
        assert.ok(fs.lstatSync(kept).isDirectory(), 'the foreign folder is still a real folder')
        assert.deepEqual(filesBelow(kept), before, 'the foreign folder keeps every entry')
      })
    }
  }

  for (const [part, prepare, refusal] of VENDOR_STATES) {
    caseTest(sdk, 'PLACE-RETIRED-05', part, 'BV vendor/ ' + part + ' with a node_modules board copy → copy start: ' + (refusal ?? 'succeeds and places the set') + '; nothing through a link is deleted', async (t) => {
      const world = await liveWorld(t, sdk)
      await world.compose()
      writeBoardCopy(world.mainHome, MODULES, RETIRED_BOARD.name)
      const { kept, link } = prepare(world)
      const before = kept && filesBelow(kept)
      if (refusal) {
        await assert.rejects(world.compose(), { code: refusal })
      } else {
        await world.compose()
        assert.deepEqual(fishballBundles(world.mainHome), BUNDLES)
        assert.equal(fs.lstatSync(placedCopy(world.mainHome, RETIRED_BOARD.name, MODULES), { throwIfNoEntry: false }), undefined, 'the node_modules board copy is deleted')
      }
      if (kept) assert.deepEqual(filesBelow(kept), before, 'the folder vendor/ links to keeps every entry')
      if (link) assert.equal(fs.readlinkSync(link), kept, 'the vendor/ link is still there')
    })
  }

  for (const [part, invalidRepo, diagnostic] of INVALID_REPOS) {
    caseTest(sdk, 'LIVE-EP-01', part, 'rejects an invalid live repo instead of falling back to an available copy source', async (t) => {
      const world = await liveWorld(t, sdk)
      await assert.rejects(world.compose({ fishballLiveRepo: invalidRepo(world) }), diagnostic)
    })
  }

  caseTest(sdk, 'LIVE-EP-02', 'workspace shadow', 'refuses a separate node_modules copy that shadows the selected shared checkout package', async (t) => {
    const world = await liveWorld(t, sdk, { shadowShared: true })
    await assert.rejects(world.composeLive(), /fishball-shared/i)
  })

  caseTest(sdk, 'LIVE-EP-02', 'mismatched managed link', 'rejects a managed profile slot that points to an undeclared checkout location without replacing it', async (t) => {
    const world = await liveWorld(t, sdk)
    const { mainHome, liveRepo } = world
    await world.compose()
    const target = packages(liveRepo, LIVE.unrelated)
    writeFile(path.join(target, MANIFEST), { name: LIVE.consultant, version: SET.version })
    const slot = placedCopy(mainHome, LIVE.consultant, MODULES)
    fs.symlinkSync(target, slot, 'dir')
    const before = declareDependencies(mainHome, liveDependencySpecs(liveRepo))
    await assert.rejects(world.composeLive(), /fishball-consultant/i)
    assert.equal(fs.readlinkSync(slot), target, 'the mismatched link must not be replaced')
    assert.deepEqual(profileManifest(mainHome), before)
    assert.ok(fs.lstatSync(placedCopy(mainHome, SET.core, MODULES)).isDirectory(), 'other managed slots must not be replaced')
  })

  caseTest(sdk, 'LIVE-EP-02', 'unrelated link', 'refuses an unrelated external profile link even inside the selected checkout', async (t) => {
    const world = await liveWorld(t, sdk)
    await world.compose()
    const target = packages(world.liveRepo, LIVE.unrelated)
    writeFile(path.join(target, MANIFEST), { name: LIVE.unrelated, version: SET.version })
    fs.symlinkSync(target, placedCopy(world.mainHome, LIVE.unrelated, MODULES), 'dir')
    declareDependencies(world.mainHome, { [LIVE.unrelated]: linkSpec(target) })
    await assert.rejects(world.composeLive(), /unrelated-plugin/i)
  })
})