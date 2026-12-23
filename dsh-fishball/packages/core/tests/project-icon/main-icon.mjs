/**
 * MAIN-ICON rows: `fishballInstance.mainIcon.set(value)` and core's status snapshot (the page stream's strip
 * frame source). Requirements (amenities/taskboard/docs/project-icon.md, contracts index.d.ts `MainIcon`):
 * value `{drawnIcon, iconColor, iconRevision}` or null; a malformed value is ignored (no change); a value
 * whose drawnIcon is null or absent is a versioned clear `{drawnIcon: null, iconColor: null, iconRevision}` when its
 * iconRevision is a safe integer ≥ 1 (any colour dropped), none (null) without an iconRevision, and ignored with an
 * invalid one ("Clearing (versioned)"); the snapshot's `mainIcon` is the latest value (null when none); listeners are
 * told only on an actual change.
 *
 * Techniques: EP (value classes: null / valid / drawnIcon null or absent / malformed by each field), BVA
 * (iconRevision 0 | 1 | MAX_SAFE_INTEGER; viewBox length 3 | 4 | 5; viewBox numbers finite / NaN / Infinity),
 * ST (none → icon → same icon → other icon → versioned clear → equal clear → icon → null → null → null).
 * System level: one standalone Fishball DSH with core (world.mjs) shared by the rows of this file.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { HARNESS, ICON, MAIN_ICON, clearAt } from './constants.mjs'
import { iconWorld, quiet } from './world.mjs'

const T = { timeout: HARNESS.boot + HARNESS.connectMs * 2 }
const show = (v) => JSON.stringify(v)
let shared
const world = () => (shared ??= iconWorld())
/** The snapshot's mainIcon as a plain value. */
const kept = async (w) => (await w.snapshot())?.[MAIN_ICON.member]
/** Sets `value` and waits until any change it causes has been emitted. */
async function setAndSettle(w, value) { await w.set(value); await quiet() }

/** Each field of an otherwise valid icon (ICON.a) replaced: the malformed partitions. */
const { nan, infinity, undefined: absent } = MAIN_ICON.special
const drawn = ICON.a.drawnIcon
const shape = drawn.shapes[0]
const withIcon = (drawnIcon) => ({ ...ICON.a, drawnIcon })
const MALFORMED = Object.freeze([
  ['a string', 'icon'], ['a number', 42], ['true', true], ['an array', [ICON.a]], ['undefined', absent],
  ['drawnIcon a string', withIcon('<svg/>')], ['drawnIcon an array', withIcon([drawn])], ['drawnIcon without viewBox', withIcon({ shapes: drawn.shapes })],
  ['viewBox of 3 numbers', withIcon({ ...drawn, viewBox: [0, 0, 24] })], ['viewBox of 5 numbers', withIcon({ ...drawn, viewBox: [0, 0, 24, 24, 1] })],
  ['viewBox a string', withIcon({ ...drawn, viewBox: '0 0 24 24' })], ['viewBox with a numeric string', withIcon({ ...drawn, viewBox: [0, 0, '24', 24] })],
  ['viewBox with NaN', withIcon({ ...drawn, viewBox: [0, 0, nan, nan] })], ['viewBox with Infinity', withIcon({ ...drawn, viewBox: [0, 0, infinity, infinity] })],
  ['shapes absent', withIcon({ viewBox: drawn.viewBox })], ['shapes not an array', withIcon({ ...drawn, shapes: shape })],
  ['a shape without tag', withIcon({ ...drawn, shapes: [{ attrs: shape.attrs }] })], ['a shape with a non-string attribute', withIcon({ ...drawn, shapes: [{ tag: 'circle', attrs: { ...shape.attrs, r: 8 } }] })],
  ['a shape whose attrs is not an object', withIcon({ ...drawn, shapes: [{ tag: 'circle', attrs: 'r=8' }] })],
  ['iconRevision 0', { ...ICON.a, iconRevision: 0 }], ['iconRevision -1', { ...ICON.a, iconRevision: -1 }], ['iconRevision 1.5', { ...ICON.a, iconRevision: 1.5 }],
  ['iconRevision a numeric string', { ...ICON.a, iconRevision: '2' }], ['iconRevision absent', { drawnIcon: drawn, iconColor: 'mint' }],
  // The contract's palette is blue | amber | violet | mint (index.d.ts MainIcon.iconColor); any other key is not a stored value.
  ['iconColor red (outside the palette)', { ...ICON.a, iconColor: 'red' }], ['iconColor Mint (other case)', { ...ICON.a, iconColor: 'Mint' }],
  ['iconColor a hex colour', { ...ICON.a, iconColor: '#009579' }], ['iconColor a number', { ...ICON.a, iconColor: 3 }], ['iconColor empty', { ...ICON.a, iconColor: '' }],
])

export function registerMainIconCases() {
  caseTest('MAIN-ICON-EP-01', 'member and initial snapshot', 'fishballInstance.mainIcon.set is a function; before any set the status snapshot has exactly {fishball, set, targets, brand, mainIcon, mainIconBoard} with mainIcon null and no board said to have spoken', T, async () => {
    const w = await world()
    assert.equal(await w.member(), 'function', 'fishballInstance.mainIcon.set')
    const snap = await w.snapshot()
    assert.deepEqual(Object.keys(snap).sort(), [...MAIN_ICON.snapshotKeys].sort())
    assert.equal(snap[MAIN_ICON.member], null)
    assert.ok([MAIN_ICON.board.awaited, MAIN_ICON.board.absent].includes(snap[MAIN_ICON.boardMember]), show(snap[MAIN_ICON.boardMember]))
  })

  caseTest('MAIN-ICON-ST-01', 'none → icon → … → none', 'null → A (one emission, snapshot A) → an equal copy of A (no emission) → B (one) → {drawnIcon: null, iconColor, iconRevision: 4} (versioned clear {drawnIcon: null, iconColor: null, iconRevision: 4}: one) → {iconColor, iconRevision: 4} without drawnIcon (equal clear: no emission) → C (one) → null (one: the board detached) → null (one: a board spoke and has none) → null (no emission); every emission carries the new value', T, async () => {
    const w = await world()
    await setAndSettle(w, null)
    await w.watch()
    const steps = [
      ['A', ICON.a, ICON.a, true],
      ['an equal copy of A', structuredClone(ICON.a), ICON.a, false],
      ['B', ICON.b, ICON.b, true],
      ['drawnIcon null with a colour (versioned clear, colour dropped)', { drawnIcon: null, iconColor: 'blue', iconRevision: 4 }, clearAt(4), true],
      ['drawnIcon absent with a colour, same revision (equal clear)', { iconColor: 'amber', iconRevision: 4 }, clearAt(4), false],
      ['C (viewBox size 512)', ICON.c, ICON.c, true],
      ['null', null, null, true],
      // While a board is awaited null is a board's word: the icon stays null, mainIconBoard becomes spoken (./board-word.mjs).
      ['null again', null, null, true],
      ['null a third time', null, null, false],
    ]
    let emitted = 0
    for (const [label, value, expected, emits] of steps) {
      await setAndSettle(w, value)
      assert.deepEqual(await kept(w), expected, label + ': snapshot mainIcon')
      const seen = await w.emits()
      emitted += emits ? 1 : 0
      assert.equal(seen.length, emitted, label + ': emissions ' + show(seen))
      if (emits) assert.deepEqual(seen.at(-1), expected, label + ': the emission carries the new value')
    }
  })

  caseTest('MAIN-ICON-EP-02', 'iconColor absent', 'a value without iconColor is kept with its drawnIcon and iconRevision, and no colour (iconColor null or absent)', T, async () => {
    const w = await world()
    const value = { drawnIcon: ICON.b.drawnIcon, iconRevision: 7 }
    await setAndSettle(w, value)
    const got = await kept(w)
    assert.deepEqual([got?.drawnIcon, got?.iconRevision], [value.drawnIcon, value.iconRevision], show(got))
    assert.ok(got.iconColor === null || got.iconColor === undefined, 'a colour appeared: ' + show(got.iconColor))
    await setAndSettle(w, null)
  })

  for (const color of ['blue', 'amber', 'violet', 'mint']) {
    caseTest('MAIN-ICON-EP-03', 'iconColor ' + color, 'each palette key is kept as given: iconColor ' + color, T, async () => {
      const w = await world()
      const value = { ...ICON.b, iconColor: color, iconRevision: 10 }
      await setAndSettle(w, value)
      assert.deepEqual(await kept(w), value)
      await setAndSettle(w, null)
    })
  }

  caseTest('MAIN-ICON-BVA-01', 'iconRevision 1 and MAX_SAFE_INTEGER', 'iconRevision 1 (the lowest) and Number.MAX_SAFE_INTEGER are kept; 0 is not (MAIN-ICON-EP-04)', T, async () => {
    const w = await world()
    for (const iconRevision of [1, Number.MAX_SAFE_INTEGER]) {
      const value = { ...ICON.a, iconRevision }
      await setAndSettle(w, value)
      assert.deepEqual(await kept(w), value, 'iconRevision ' + iconRevision)
    }
    await setAndSettle(w, null)
  })

  // Versioned clear partitions (drawnIcon null | absent) × iconRevision boundaries (1 | MAX_SAFE_INTEGER) × colour given or not.
  const CLEARS = Object.freeze([
    ['drawnIcon null, revision 1', { drawnIcon: null, iconColor: null, iconRevision: 1 }, 1],
    ['drawnIcon null with a colour, revision 6', { drawnIcon: null, iconColor: 'violet', iconRevision: 6 }, 6],
    ['drawnIcon absent, revision MAX_SAFE_INTEGER', { iconRevision: Number.MAX_SAFE_INTEGER }, Number.MAX_SAFE_INTEGER],
    ['drawnIcon absent with a colour, revision 9', { iconColor: 'mint', iconRevision: 9 }, 9],
  ])
  for (const [label, value, revision] of CLEARS) {
    caseTest('MAIN-ICON-EP-05', label, 'from icon A, set(' + label + ') keeps the versioned clear {drawnIcon: null, iconColor: null, iconRevision: ' + revision + '} with one emission', T, async () => {
      const w = await world()
      await setAndSettle(w, ICON.a)
      await w.watch()
      await setAndSettle(w, value)
      assert.deepEqual(await kept(w), clearAt(revision), 'snapshot mainIcon')
      assert.deepEqual(await w.emits(), [clearAt(revision)], 'one emission carrying the clear')
      await setAndSettle(w, null)
    })
  }

  caseTest('MAIN-ICON-EP-06', 'clear without a revision', 'from icon A, set({drawnIcon: null}) with no iconRevision is none: snapshot null, one emission (null)', T, async () => {
    const w = await world()
    await setAndSettle(w, ICON.a)
    await w.watch()
    await setAndSettle(w, { drawnIcon: null })
    assert.equal(await kept(w), null)
    assert.deepEqual(await w.emits(), [null])
  })

  for (const [label, iconRevision] of [['0', 0], ['-1', -1], ['1.5', 1.5], ["'2'", '2']]) for (const [priorLabel, prior] of [['icon A', ICON.a], ['a versioned clear at 3', clearAt(3)]]) {
    caseTest('MAIN-ICON-EP-07', 'clear with iconRevision ' + label + ' from ' + priorLabel, 'from ' + priorLabel + ', set({drawnIcon: null, iconRevision: ' + label + '}) is ignored: the previous value is kept, nothing emitted', T, async () => {
      const w = await world()
      await setAndSettle(w, prior)
      await w.watch()
      await setAndSettle(w, { drawnIcon: null, iconColor: null, iconRevision })
      assert.deepEqual(await kept(w), prior, 'the kept value changed')
      assert.deepEqual(await w.emits(), [], 'an invalid clear was emitted')
      await setAndSettle(w, null)
    })
  }

  for (const [label, value] of MALFORMED) {
    caseTest('MAIN-ICON-EP-04', label, 'from icon A, set(' + label + ') does not throw, leaves the snapshot A and emits nothing', T, async () => {
      const w = await world()
      await setAndSettle(w, ICON.a)
      await w.watch()
      await setAndSettle(w, value)
      assert.deepEqual(await kept(w), ICON.a, 'the kept value changed')
      assert.deepEqual(await w.emits(), [], 'a malformed value was emitted')
    })
  }
}
