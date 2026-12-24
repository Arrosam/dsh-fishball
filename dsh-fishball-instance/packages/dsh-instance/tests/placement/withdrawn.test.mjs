/**
 * The withdrawn fishball-amenities umbrella (owner decision 2026-12-05; constants.mjs WITHDRAWN): a
 * child an earlier instance set up may declare it (a registry spec, a file:./vendor copy or a link:
 * into the checkout) and/or select it among its bundles. Through the public composedProfile:
 *
 * - State transition PLACE-WITHDRAWN-01: placed with the umbrella → start → restart (idempotent).
 *   Decision table over its declaration × its selection (rows in SEEDS × SELECTIONS) × the start mode
 *   (copy or live): after every start it is neither declared nor selected, a managed live link is
 *   gone (its target untouched), owned copies are gone after a copy start (a live start may leave
 *   them, as for the retired fishball-board), the owner's other bundles keep their relative order with
 *   fishball-core last, and the owner's other packages stay;
 * - EP PLACE-WITHDRAWN-02: a child without the umbrella is unaffected (bundles and dependencies);
 * - EP PLACE-WITHDRAWN-03: of a node_modules slot of that name that placement does not own, an
 *   undeclared link out of the profile is removed (never what it leads to) and a folder of another
 *   package is left as it is.
 * - Decision table PLACE-RETIRED-07: the retired fishball-consultant, which could also be installed by
 *   itself, as a bundle of its own. How it was left (installed; or only its bundle name, as a start before
 *   this rule left it) × the start mode: it is neither declared nor selected, so the child's boot finds
 *   every bundle; the owner's bundle keeps its place and core is last.
 * The packed start (declaration removed before the packed install) is the release integration's row.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { show } from '@dsh-instance/test-helpers/json'
import { CHILD, FAKE_REPO, MANIFEST, RETIRED_CONSULTANT, RETIRED_COPIES, SET, WITHDRAWN } from './constants.mjs'
import { LIVE, MODULES, assertDefaultPlacement, assertLiveResolution, declareDependencies, declareUnrelated, filesBelow, linkSpec, liveWorld, writePackageFolder } from './live-world.mjs'
import { EMPTY_BUNDLE, childProfile, native, placedCopy, profileBundles, profileManifest, setProfileBundles, tracesOf, writePackage } from './subject.mjs'

const NAME = WITHDRAWN.name
const OWNER = WITHDRAWN.ownerBundle
const CONTENT = RETIRED_COPIES.content
const writeCopy = (mainHome, dir) => writePackageFolder(placedCopy(mainHome, NAME, dir), NAME, CONTENT)
const liveTarget = (world) => path.join(world.liveRepo, ...WITHDRAWN.liveFolder)
const linkSlot = (world, target) => fs.symlinkSync(target, placedCopy(world.mainHome, NAME, MODULES), 'dir')

/**
 * How an earlier instance left the umbrella: [part, first start (the mode that placed it), plant(world)
 * → { copies: the owned copy entries it left (dir/name), target: a live-link target that must survive
 * untouched, or null }].
 */
const SEEDS = [
  ['registry spec', (world) => world.compose(), ({ mainHome }) => {
    writeCopy(mainHome, MODULES)
    declareDependencies(mainHome, { [NAME]: SET.version })
    return { copies: [MODULES + '/' + NAME], target: null }
  }],
  ['vendored copy', (world) => world.compose(), ({ mainHome }) => {
    for (const dir of CHILD.copyDirs) writeCopy(mainHome, dir)
    declareDependencies(mainHome, { [NAME]: CHILD.dependency(NAME) })
    return { copies: CHILD.copyDirs.map((dir) => dir + '/' + NAME), target: null }
  }],
  ['dangling live link', (world) => world.composeLive(), (world) => {
    const target = liveTarget(world)
    assert.equal(fs.existsSync(target), false, 'the umbrella is absent from the checkout')
    linkSlot(world, target)
    declareDependencies(world.mainHome, { [NAME]: linkSpec(target) })
    return { copies: [], target: null }
  }],
  ['live link into an older checkout that still has it', (world) => world.composeLive(), (world) => {
    const target = liveTarget(world)
    writePackageFolder(target, NAME, CONTENT)
    linkSlot(world, target)
    declareDependencies(world.mainHome, { [NAME]: linkSpec(target) })
    return { copies: [], target }
  }],
  ['selected only (undeclared)', (world) => world.compose(), () => ({ copies: [], target: null })],
]

/**
 * Where the umbrella stands among the selected bundles: [part, the Fishball tail of the bundle list
 * before the start]. After it, the tail is always [OWNER, core]: the owner's bundle keeps its place
 * relative to the others and core stays last.
 */
const SELECTIONS = [
  ['selected before core', [NAME, OWNER, SET.core]],
  ['selected after core', [OWNER, SET.core, NAME]],
  ['not selected', [OWNER, SET.core]],
]
const EXPECTED_TAIL = Object.freeze([OWNER, SET.core])

/** The decision table rows: every seed with the umbrella selected before core, and the other selections on one declared seed each. */
const ROWS = [
  ...SEEDS.map((seed) => [seed, SELECTIONS[0]]),
  [SEEDS[1], SELECTIONS[1]],
  [SEEDS[1], SELECTIONS[2]],
  [SEEDS[2], SELECTIONS[1]],
]

/** The next start's mode: [part, start, what a placed child looks like, whether owned copies must be gone]. */
const STARTS = [
  ['copy start', (world) => world.compose(), assertDefaultPlacement, true],
  ['live start', (world) => world.composeLive(), assertLiveResolution, false],
]

/** An owner's bundle installed in the child (a registry spec with its installed folder, inserting no row). */
function declareOwnerBundle(mainHome) {
  writePackage(placedCopy(mainHome, OWNER, MODULES), OWNER, { ...EMPTY_BUNDLE, engines: FAKE_REPO.engines })
  declareDependencies(mainHome, { [OWNER]: SET.version })
}

/** Select `tail` after the child's non-Fishball bundles (and the owner's bundle), as the plugin manager writes the list. */
function selectTail(mainHome, tail) {
  const others = profileBundles(mainHome).filter((name) => ![SET.core, NAME, OWNER].includes(name))
  setProfileBundles(mainHome, [...others, ...tail])
  return others
}

/** The child's state a start must keep: its non-umbrella dependencies, minus the placed set's own specs (the mode decides those). */
function ownerDependencies(mainHome) {
  const { [NAME]: withdrawn, ...rest } = profileManifest(mainHome).dependencies
  return Object.fromEntries(Object.entries(rest).filter(([name]) => !name.startsWith(SET.prefix)))
}

eachSdk((sdk) => {
  for (const [[seedPart, first, plant], [selectionPart, tail]] of ROWS) {
    for (const [startPart, start, assertPlaced, removesCopies] of STARTS) {
      caseTest(sdk, 'PLACE-WITHDRAWN-01', `${seedPart}, ${selectionPart}, ${startPart}`, `ST placed with ${NAME} (${seedPart}, ${selectionPart}) → ${startPart} → restart: it is neither declared nor selected, its managed link is gone${removesCopies ? ' and its owned copies too' : ''}, the owner's bundle keeps its place and core is last`, async (t) => {
        const world = await liveWorld(t, sdk)
        await first(world)
        declareUnrelated(world.mainHome)
        declareOwnerBundle(world.mainHome)
        const { copies, target } = plant(world)
        const targetFiles = target && filesBelow(target)
        const others = selectTail(world.mainHome, tail)
        const kept = ownerDependencies(world.mainHome)
        for (const round of ['start', 'restart']) {
          await start(world)
          assertPlaced(world)
          assert.deepEqual(profileBundles(world.mainHome), [...others, ...EXPECTED_TAIL], round + ': bundles')
          assert.deepEqual(ownerDependencies(world.mainHome), kept, round + ': the owner\'s other dependencies')
          const allowed = removesCopies ? [] : copies
          assert.deepEqual(tracesOf(world.mainHome, NAME).filter((trace) => !allowed.includes(trace)), [], round + ': ' + NAME + ' traces')
          for (const entry of allowed) assert.notEqual(fs.lstatSync(path.join(childProfile(world.mainHome), native(entry)), { throwIfNoEntry: false })?.isSymbolicLink(), true, round + ': a leftover is an inert copy, never a link: ' + entry)
          if (target) assert.deepEqual(filesBelow(target), targetFiles, round + ': the link target is untouched')
        }
      })
    }
  }

  caseTest(sdk, 'PLACE-WITHDRAWN-02', 'absent', `EP a child without ${NAME} → copy start → restart: bundles and the owner's dependencies unchanged, core last`, async (t) => {
    const world = await liveWorld(t, sdk)
    await world.compose()
    declareUnrelated(world.mainHome)
    declareOwnerBundle(world.mainHome)
    const before = [...selectTail(world.mainHome, EXPECTED_TAIL), ...EXPECTED_TAIL]
    const kept = ownerDependencies(world.mainHome)
    for (const round of ['start', 'restart']) {
      await world.compose()
      assertDefaultPlacement(world)
      assert.deepEqual(profileBundles(world.mainHome), before, round + ': ' + show(profileBundles(world.mainHome)))
      assert.deepEqual(ownerDependencies(world.mainHome), kept, round)
    }
  })

  const { name: consultant } = RETIRED_CONSULTANT
  for (const installed of [true, false]) {
    for (const [startPart, start, assertPlaced] of STARTS) {
      const left = installed ? 'installed by itself' : 'only its bundle name left'
      caseTest(sdk, 'PLACE-RETIRED-07', `${left}, ${startPart}`, `DT ${consultant} ${left} → ${startPart} → restart: neither declared nor selected, the owner's bundle keeps its place and core is last`, async (t) => {
        const world = await liveWorld(t, sdk)
        await world.compose()
        declareOwnerBundle(world.mainHome)
        const others = selectTail(world.mainHome, [consultant, ...EXPECTED_TAIL])
        const kept = ownerDependencies(world.mainHome)
        if (installed) {
          writePackageFolder(placedCopy(world.mainHome, consultant, MODULES), consultant, CONTENT)
          declareDependencies(world.mainHome, { [consultant]: SET.version })
        }
        for (const round of ['start', 'restart']) {
          await start(world)
          assertPlaced(world)
          assert.deepEqual(profileBundles(world.mainHome), [...others, ...EXPECTED_TAIL], round + ': bundles')
          assert.deepEqual(ownerDependencies(world.mainHome), kept, round + ': the owner\'s other dependencies')
          assert.equal(Object.hasOwn(profileManifest(world.mainHome).dependencies, consultant), false, round + ': not declared')
        }
      })
    }
  }

  /** Slots of the umbrella's name placement does not own: [part, plant(world, slot) → the folder that must keep its files, whether the slot stays]. */
  const FOREIGN = [
    ['symlink out of the profile', (world, slot) => {
      const kept = path.join(world.root, RETIRED_COPIES.outside)
      writePackageFolder(kept, NAME, CONTENT)
      fs.symlinkSync(kept, slot, 'dir')
      return kept
    }, false],
    ['folder of another package', (world, slot) => (writePackageFolder(slot, LIVE.unrelated, CONTENT), slot), true],
  ]
  for (const [part, plantSlot, stays] of FOREIGN) {
    caseTest(sdk, 'PLACE-WITHDRAWN-03', part, `EP an undeclared ${MODULES}/${NAME} slot placement does not own (${part}) → copy start: ${stays ? 'left as it is' : 'the link is removed, never followed'}`, async (t) => {
      const world = await liveWorld(t, sdk)
      await world.compose()
      const slot = placedCopy(world.mainHome, NAME, MODULES)
      const kept = plantSlot(world, slot)
      const before = filesBelow(kept)
      await world.compose()
      assert.equal(fs.lstatSync(slot, { throwIfNoEntry: false })?.isDirectory() ?? false, stays)
      assert.deepEqual(filesBelow(kept), before, 'the foreign folder keeps every entry')
    })
  }
})