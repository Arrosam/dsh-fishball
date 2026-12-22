/** Live placement through the same public composition API as default copy placement. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { BUNDLES, CHILD, CODE, FAKE_REPO, MANIFEST, MEMBER_PACKAGES, OVERLAY, RETIRED_BOARD, RETIRED_CONSULTANT, RETIRED_COPIES, SET } from './constants.mjs'
import {
  LIVE, LIVE_PACKAGES, MODULES, VENDOR, assertDefaultPlacement, assertLiveResolution, declareDependencies, declareUnrelated, filesBelow, linkSpec, liveDependencySpecs,
  liveWorld, packages, writePackageFolder,
} from './live-world.mjs'
import { childProfile, deleteCopies, fishballBundles, native, placedCopy, profileBundles, profileManifest, setProfileBundles, tracesOf, writeFile } from './subject.mjs'

/** The member a live checkout can lack, and a managed slot can be mismatched for. */
const MEMBER = MEMBER_PACKAGES.at(-1)

/**
 * PLACE-RETIRED: how an earlier instance left a retired library (fishball-board; fishball-consultant,
 * removed 2026-12-22) in the child. Each seed returns the retired entries a live start may leave: none
 * for the dangling live link (it must go), the pre-existing copies for the vendored copy (live mode only
 * forbids creating new ones). A default (copy) start deletes the copies too, so it leaves none
 * (BOARD_STARTS retiresCopies).
 */
const retiredSeeds = (retired, [linkId, copyId]) => [
  [linkId, 'dangling live link', async (world) => {
    await world.composeLive()
    const target = path.join(world.liveRepo, ...retired.liveFolder)
    assert.equal(fs.existsSync(target), false, retired.name + ' is absent from the checkout')
    fs.symlinkSync(target, placedCopy(world.mainHome, retired.name, MODULES), 'dir')
    declareDependencies(world.mainHome, { [retired.name]: linkSpec(target) })
    return []
  }],
  [copyId, 'vendored copy', async (world) => {
    await world.compose()
    for (const dir of CHILD.copyDirs) writePackageFolder(placedCopy(world.mainHome, retired.name, dir), retired.name, RETIRED_COPIES.content)
    declareDependencies(world.mainHome, { [retired.name]: CHILD.dependency(retired.name) })
    return CHILD.copyDirs.map((dir) => dir + '/' + retired.name)
  }],
]
const RETIRED_SEEDS = [
  [RETIRED_BOARD, retiredSeeds(RETIRED_BOARD, ['PLACE-RETIRED-01', 'PLACE-RETIRED-02'])],
  [RETIRED_CONSULTANT, retiredSeeds(RETIRED_CONSULTANT, ['PLACE-RETIRED-06', 'PLACE-RETIRED-07'])],
]
/** The next start's placement mode, what it must place, and whether it deletes the board's copies (R1, R4). */
const BOARD_STARTS = [
  ['live start', (world) => world.composeLive(), assertLiveResolution, false],
  ['default start', (world) => world.compose(), assertDefaultPlacement, true],
]

/**
 * A folder named `entry` in one of the profile's copy folders. A board copy or swap leftover holds the
 * board's own manifest, as placement writes it (what makes it placement-owned); a near miss its own name.
 */
const writeBoardCopy = (mainHome, dir, entry, name = boardOwned(entry) ? RETIRED_BOARD.name : entry) => writePackageFolder(placedCopy(mainHome, entry, dir), name, RETIRED_COPIES.content)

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
  writePackageFolder(target, RETIRED_BOARD.name, RETIRED_COPIES.content)
  return target
}

/** PLACE-RETIRED-04, board slots placement does not own: [part, plant(world, slot) → the folder that must survive]. */
const FOREIGN_SLOTS = [
  ['symlink out of the profile', (world, slot) => {
    const target = outsideBoard(world)
    fs.symlinkSync(target, slot, 'dir')
    return target
  }],
  ['folder without package.json', (world, slot) => (writePackageFolder(slot, null, RETIRED_COPIES.content), slot)],
  ['folder of another package', (world, slot) => (writePackageFolder(slot, LIVE.unrelated, RETIRED_COPIES.content), slot)],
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
    writePackageFolder(path.join(kept, RETIRED_BOARD.name), RETIRED_BOARD.name, RETIRED_COPIES.content)
    const link = removeVendor(world.mainHome)
    fs.symlinkSync(kept, link, 'dir')
    return { kept, link }
  }, CODE.unsafeDirectory],
]

const nearMissCopies = (mainHome) => CHILD.copyDirs.flatMap((dir) => RETIRED_COPIES.nearMisses.map((entry) => path.join(placedCopy(mainHome, entry, dir), RETIRED_COPIES.content)))
const allLeftovers = (dir) => RETIRED_COPIES.leftovers.map((entry) => [dir, entry])

/**
 * PLACE-RETIRED-03 decision table, the board's on-disk state before a copy start: [part, copy-folder
 * entries ([folder, entry]), whether the profile declares it]. The restart checks the absent state after cleanup.
 */
const COPY_STATES = [
  ['vendor copy only', [[VENDOR, RETIRED_BOARD.name]], true],
  ['node_modules copy only', [[MODULES, RETIRED_BOARD.name]], true],
  ['both copies, undeclared', CHILD.copyDirs.map((dir) => [dir, RETIRED_BOARD.name]), false],
  ['both copies and swap leftovers', CHILD.copyDirs.flatMap((dir) => [[dir, RETIRED_BOARD.name], ...allLeftovers(dir)]), true],
]

const INVALID_REPOS = [
  ['relative', () => LIVE.checkout, /fishballLiveRepo|absolute/i],
  ['missing', ({ root }) => path.join(root, LIVE.missingRoot), /fishballLiveRepo|no checkout/i],
  ['file, not a directory', ({ liveRepo }) => path.join(liveRepo, MANIFEST), /fishballLiveRepo|package[.]json/i],
  ['missing packages directory', ({ root }) => fs.mkdtempSync(path.join(root, LIVE.emptyRoot)), /fishballLiveRepo|packages/i],
  ['missing member', ({ liveRepo }) => {
    fs.renameSync(packages(liveRepo, MEMBER, MANIFEST), packages(liveRepo, MEMBER, MANIFEST + '.absent'))
    return liveRepo
  }, new RegExp(MEMBER, 'i')],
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

  caseTest(sdk, 'LIVE-UC-01', 'fresh', 'links core, its members and its library from the checkout without making vendor copies or enabling extra bundles', async (t) => {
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
    assert.deepEqual(fishballBundles(world.mainHome), [])
    await world.compose()
    // assertDefaultPlacement also checks that no live link of a member survives copy placement.
    assertDefaultPlacement(world)
    assert.deepEqual(fishballBundles(world.mainHome), [])
  })

  caseTest(sdk, 'LIVE-ST-02', 'retry and restore', 'repairs a partially switched profile and restores copies after the checkout moves', async (t) => {
    const world = await liveWorld(t, sdk)
    const { mainHome, liveRepo } = world
    await world.compose()
    // Simulate an interruption after publishing the links, before repairing all package slots.
    declareDependencies(mainHome, liveDependencySpecs(liveRepo))
    deleteCopies(mainHome, MEMBER)
    assert.ok(fs.lstatSync(placedCopy(mainHome, SET.core, MODULES)).isDirectory(), 'core is still a snapshot')
    assert.ok(!fs.existsSync(placedCopy(mainHome, MEMBER, MODULES)), 'the member slot is still missing')
    await world.composeLive()
    assertLiveResolution(world)
    assert.deepEqual(fishballBundles(mainHome), BUNDLES)

    fs.renameSync(liveRepo, path.join(world.root, LIVE.movedCheckout))
    const coreSlot = placedCopy(mainHome, SET.core, MODULES)
    assert.ok(fs.lstatSync(coreSlot).isSymbolicLink() && !fs.existsSync(coreSlot), 'the managed core link is now dangling')
    await world.compose()
    // assertDefaultPlacement: every dangling managed link became a real copy again.
    assertDefaultPlacement(world)
    assert.deepEqual(fishballBundles(mainHome), BUNDLES)
  })

  for (const [retired, seeds] of RETIRED_SEEDS) for (const [id, seedTitle, seed] of seeds) {
    for (const [startTitle, start, assertPlaced, retiresCopies] of BOARD_STARTS) {
      caseTest(sdk, id, startTitle, 'ST placed → ' + seedTitle + ' of the removed ' + retired.name + ' declared → start → restart; EP ' + startTitle + ': both starts succeed, drop it and place the current set', async (t) => {
        const world = await liveWorld(t, sdk)
        const leftovers = await seed(world)
        declareUnrelated(world.mainHome)
        for (const round of ['start', 'restart']) {
          await start(world)
          assertPlaced(world)
          assert.deepEqual(fishballBundles(world.mainHome), BUNDLES, round)
          const traces = tracesOf(world.mainHome, retired.name)
          const allowed = retiresCopies ? [] : leftovers
          assert.deepEqual(traces.filter((trace) => !allowed.includes(trace)), [], round + ': ' + retired.name + ' traces')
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
    writeFile(path.join(target, MANIFEST), { name: MEMBER, version: SET.version })
    const slot = placedCopy(mainHome, MEMBER, MODULES)
    // The copy start placed the member as a real copy; an interrupted switch left a link to elsewhere in its slot.
    deleteCopies(mainHome, MEMBER)
    fs.symlinkSync(target, slot, 'dir')
    const before = declareDependencies(mainHome, liveDependencySpecs(liveRepo))
    await assert.rejects(world.composeLive(), new RegExp(MEMBER, 'i'))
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