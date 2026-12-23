/**
 * The connected look, the connector's half (docs/design/connected-look; lead, 2026-12-23): a Fishball's `identity.set`
 * call may carry `appearance: {icon, color}` beside `icon`. Written from the requirements, not from src/ui:
 * - C1 validation: the whole call is refused and nothing changes. A bad `icon` answers `invalid-icon` (icon.test.mjs's
 *   whitelist, unchanged); a bad `appearance`, or one that does not match its payload, `invalid-appearance`. Hex colours
 *   are kept lowercase; preset colours as their keys. `appearance: null` or a non-object is never a call without one.
 * - C2 state per call.principal.key; the snapshot states `appearances` beside `icons`, both in ONE frame; a no-op none.
 * - C3 revisions: a stale call changes neither; an equal drawing or clear revision still updates the look; icon null
 *   drops the geometry and re-admits its revision; a versioned clear admits only higher ones.
 * - C4 a call without appearance (an older Fishball) drops the cached look, its own iconColor applying again at an equal
 *   revision; without a cached look the older rows (icon.test.mjs) hold unchanged.
 * - C5 offline and the end of the contribution keep both.
 * Techniques: EP (icons, colours, shapes, non-objects), BVA (hex bounds and lengths), a decision table (payload x look
 * kind), state transitions with the stream watched (LOOK-ST-*), two principals (LOOK-ST-05).
 * Level: unit over FakeHandover with a capturing register, and LOOK-UC-01 through the real contribution service. What
 * only a real DSH shows (tools/list, unpairing, a restart) is ../wire/appearance.test.mjs.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { COLOR_KEYS, INVALID_COLOR_VALUES, INVALID_ICON_KEYS, INVALID_SHAPES, LOOK, MISMATCHES, NOT_OBJECTS, VALID_COLORS, drawingAt, drawn, lookOf, preset, uncoercedDrawings, uncoercedLooks } from './appearance-support.mjs'
import { jsonAnswer, unit } from './cases.mjs'
import { FIXTURE, SURFACE, WAIT } from './constants.mjs'
import { row as principalRow } from './fakes.mjs'
import { ICON, INVALID_ICONS, VALID_ICONS, callBy, clearOf, iconOf, json, noFrame, oneFrame, pathWith, stored, streamed } from './icon-support.mjs'
import { contribWorld } from './world.mjs'

const row = (sdk, id, part, title, fn, timeout = WAIT.testMs) => test(caseName(sdk, id, part, title), { timeout }, fn)
const { p: P, q: Q } = FIXTURE
const R = ICON.clearing
const OTHER = pathWith({ d: ICON.other })

const send = (w, principal, args) => w.tools.byName(ICON.tool).execute(args, callBy(principal))
async function accepted(w, principal, args) {
  const result = await send(w, principal, args)
  assert.equal(result?.ok, true, 'refused: ' + json(result))
}
/** Refused with `code`; the snapshot is exactly as before. */
async function refused(w, principal, args, code) {
  const before = w.snapshot()
  const result = await send(w, principal, args)
  assert.equal(result?.ok, false, 'not refused: ' + json(args) + ' → ' + json(result))
  assert.equal(result.code, code, json(args))
  assert.deepEqual(w.snapshot(), before, 'a refused call changed the snapshot: ' + json(args))
}
const stateOf = (w) => { const { icons, appearances } = w.snapshot(); return { icons, appearances } }
/** The two maps the snapshot must state: `looks` and `icons` are [principal, value] pairs. */
const expectState = (w, { looks = [], icons = [] }, what) => assert.deepEqual(stateOf(w),
  { icons: Object.fromEntries(icons.map(([p, icon]) => [p.key, stored(icon)])), appearances: Object.fromEntries(looks.map(([p, look]) => [p.key, look])) }, what)
/** `n` principals of their own for a list of partitions in one world. */
const nth = (i) => ({ key: P.key + '-' + i, name: P.name })

/**
 * Walks one principal through `steps`: [what, arguments, outcome, look, icon]. `outcome` is 'frame' (accepted, exactly one
 * frame with both maps), 'no-op' (accepted, no frame) or a refusal code (no frame); look and icon are the state after it
 * (null: none), checked at every step.
 */
async function walk(t, sdk, steps, principal = P) {
  const w = await unit(t, sdk)
  const sse = await streamed(w)
  for (const [what, args, outcome, look, icon] of steps) {
    if (outcome === 'frame') await oneFrame(sse, w, () => accepted(w, principal, args), what)
    else await noFrame(sse, () => (outcome === 'no-op' ? accepted(w, principal, args) : refused(w, principal, args, outcome)))
    expectState(w, { looks: look ? [[principal, look]] : [], icons: icon ? [[principal, icon]] : [] }, what)
  }
  return w
}
const DRAWN = lookOf(LOOK.drawing, 'violet')
const ROCKET = lookOf('rocket', 'violet')
const legacy = (icon) => ({ icon })

export function registerAppearanceCases(sdk) {
  // ================================================================ EP: what is accepted and how it is stored
  row(sdk, 'LOOK-EP-01', 'surface', 'before any call the snapshot states appearances {} beside icons {}', async (t) => {
    expectState(await unit(t, sdk), {})
  })
  for (const icon of LOOK.icons) {
    row(sdk, 'LOOK-EP-02', icon, icon + ' with icon null → ok; the look stated under the caller\'s key, no geometry', async (t) => {
      const w = await unit(t, sdk)
      await accepted(w, P, preset(icon, 'violet'))
      expectState(w, { looks: [[P, lookOf(icon, 'violet')]] })
    })
  }
  for (const [label, sent, kept] of VALID_COLORS) {
    row(sdk, 'LOOK-EP-03', label, json(sent) + ' → stored as ' + json(kept) + ', beside a preset and beside a drawing', async (t) => {
      const w = await unit(t, sdk)
      await accepted(w, P, preset('fishball', sent))
      await accepted(w, Q, drawn(sent))
      expectState(w, { looks: [[P, lookOf('fishball', kept)], [Q, lookOf(LOOK.drawing, kept)]], icons: [[Q, drawingAt()]] })
    })
  }
  row(sdk, 'LOOK-EP-04', 'every valid drawing', 'each drawing the icon whitelist accepts is accepted beside {drawing, coral} and stored as sent, iconColor null', async (t) => {
    const w = await unit(t, sdk)
    const want = { looks: [], icons: [] }
    for (const [i, [, icon]] of VALID_ICONS.entries()) {
      const drawing = { ...icon, iconColor: null }
      await accepted(w, nth(i), { icon: drawing, appearance: lookOf(LOOK.drawing, 'coral') })
      want.looks.push([nth(i), lookOf(LOOK.drawing, 'coral')])
      want.icons.push([nth(i), drawing])
    }
    expectState(w, want)
  })

  // ================================================================ EP / DT: what is refused, over a cached look
  const cached = drawn('mint', R.a)
  /** Every refused call of `list` ([label, arguments]) over a cached drawing and look: `code` each, nothing changed, no frame. */
  const refusals = (id, part, title, list, code) => row(sdk, id, part, title + ' → ' + code + ' each; the cached look and drawing kept; no frame', async (t) => {
    const w = await unit(t, sdk)
    await accepted(w, P, cached)
    const sse = await streamed(w)
    await noFrame(sse, async () => { for (const [, args] of list) await refused(w, P, args, code) })
    expectState(w, { looks: [[P, cached.appearance]], icons: [[P, cached.icon]] })
  })
  const withLook = (list, of) => list.map(([label, value]) => [label, of(value)])
  refusals('LOOK-EP-05', 'icon', 'an unknown appearance.icon (' + INVALID_ICON_KEYS.length + ' texts and non-strings)', withLook(INVALID_ICON_KEYS, (v) => ({ icon: null, appearance: lookOf(v, 'violet') })), LOOK.invalid)
  refusals('LOOK-EP-05', 'icon beside geometry', 'an unknown appearance.icon beside a valid drawing', withLook(INVALID_ICON_KEYS, (v) => ({ icon: drawingAt(R.b), appearance: lookOf(v, 'violet') })), LOOK.invalid)
  refusals('LOOK-EP-06', 'color', 'an unknown appearance.color (' + INVALID_COLOR_VALUES.length + ' texts and non-strings)', withLook(INVALID_COLOR_VALUES, (v) => preset('rocket', v)), LOOK.invalid)
  refusals('LOOK-EP-06', 'color beside geometry', 'an unknown appearance.color beside a newer valid drawing', withLook(INVALID_COLOR_VALUES, (v) => drawn(v, R.b)), LOOK.invalid)
  refusals('LOOK-EP-07', 'shape', 'an appearance that is not exactly {icon, color}', withLook(INVALID_SHAPES, (appearance) => ({ icon: null, appearance })), LOOK.invalid)
  refusals('LOOK-DT-01', 'payload mismatch', 'a payload that does not go with its look (' + MISMATCHES.map(([label]) => label).join('; ') + ')', MISMATCHES, LOOK.invalid)
  refusals('LOOK-EP-08', 'bad icon, drawing', 'every icon the whitelist refuses, beside a valid {drawing, coral}', withLook(INVALID_ICONS.map(([label, icon]) => [label, icon && typeof icon === 'object' && !Array.isArray(icon) && icon.iconColor === ICON.colors[0] && icon.drawnIcon ? { ...icon, iconColor: null } : icon]), (icon) => ({ icon, appearance: lookOf(LOOK.drawing, 'coral') })), ICON.code.invalid)
  refusals('LOOK-EP-08', 'bad clear, preset', 'an invalid versioned clear beside a valid preset', withLook([['revision 0', clearOf(0)], ['revision 1.5', clearOf(1.5)], ['a colour', { ...clearOf(R.b), iconColor: 'blue' }], ['no revision', { drawnIcon: null, iconColor: null }]], (icon) => ({ icon, appearance: ROCKET })), ICON.code.invalid)
  const EACH_WAY = ['sent', 'inProcess']
  refusals('LOOK-EP-11', 'look not coerced', 'an icon or colour of another type that converts to a valid one', uncoercedLooks(EACH_WAY), LOOK.invalid)
  refusals('LOOK-EP-11', 'drawing not coerced', 'a drawing look whose icon has a value of another type that converts to a valid one', uncoercedDrawings(R.b, EACH_WAY), ICON.code.invalid)
  for (const [label, appearance] of NOT_OBJECTS) {
    row(sdk, 'LOOK-EP-09', label, 'appearance ' + json(appearance) + ' beside a valid legacy payload → refused, never taken as a call without an appearance; no frame', async (t) => {
      const w = await unit(t, sdk)
      await accepted(w, P, cached)
      const sse = await streamed(w)
      await noFrame(sse, () => refused(w, P, { icon: null, appearance }, LOOK.invalid))
      await noFrame(sse, () => refused(w, P, { icon: iconOf({ revision: R.b }), appearance }, LOOK.invalid))
    })
  }
  row(sdk, 'LOOK-EP-10', 'no plain object', 'icon and color inherited from a prototype → invalid-appearance', async (t) => {
    await refused(await unit(t, sdk), P, { icon: null, appearance: Object.create(ROCKET) }, LOOK.invalid)
  })

  // ================================================================ ST: one principal's look and drawing
  row(sdk, 'LOOK-ST-01', 'presets', 'none → rocket violet → the same (no frame) → rocket coral → flask coral → flask #0891b2 → the same in capitals (no frame) → an invalid colour (no frame)', async (t) => {
    const last = lookOf('flask', LOOK.custom)
    await walk(t, sdk, [
      ['rocket violet', preset('rocket', 'violet'), 'frame', ROCKET, null],
      ['the same', preset('rocket', 'violet'), 'no-op', ROCKET, null],
      ['another colour', preset('rocket', 'coral'), 'frame', lookOf('rocket', 'coral'), null],
      ['another icon', preset('flask', 'coral'), 'frame', lookOf('flask', 'coral'), null],
      ['a custom hex', preset('flask', LOOK.custom), 'frame', last, null],
      ['the same hex in capitals', preset('flask', LOOK.custom.toUpperCase()), 'no-op', last, null],
      ['a bad colour', preset('flask', 'red'), LOOK.invalid, last, null],
    ])
  })
  row(sdk, 'LOOK-ST-02', 'a drawing', 'drawing@7 violet → the same (no frame) → coral at the same revision → @6 mint stale, neither changes → a redraw @8 mint: drawing and look in one frame', async (t) => {
    const a = drawn('violet', R.a), redraw = drawn('mint', R.clear, OTHER)
    await walk(t, sdk, [
      ['drawing@7', a, 'frame', DRAWN, a.icon],
      ['the same', a, 'no-op', DRAWN, a.icon],
      ['another colour, equal revision', drawn('coral', R.a), 'frame', lookOf(LOOK.drawing, 'coral'), a.icon],
      ['an older drawing in another colour', drawn('mint', R.below), ICON.code.stale, lookOf(LOOK.drawing, 'coral'), a.icon],
      ['a redraw in another colour', redraw, 'frame', lookOf(LOOK.drawing, 'mint'), redraw.icon],
    ])
  })
  row(sdk, 'LOOK-ST-03', 'icon null re-admits', 'drawing@7 → rocket with icon null (one frame, geometry gone) → drawing@6 stale (rocket stays) → drawing@7 again, geometry and look in one frame', async (t) => {
    const a = drawn('violet', R.a)
    await walk(t, sdk, [
      ['drawing@7', a, 'frame', DRAWN, a.icon],
      ['rocket, icon null', preset('rocket', 'violet'), 'frame', ROCKET, null],
      ['drawing@6', drawn('coral', R.below), ICON.code.stale, ROCKET, null],
      ['drawing@7 again', a, 'frame', DRAWN, a.icon],
    ])
  })
  row(sdk, 'LOOK-ST-03', 'a versioned clear', 'drawing@7 → fishball + clear@7 stale (neither changes) → fishball + clear@8 (one frame) → the same (no frame) → flask + the same clear@8 → drawing@7 and @8 stale → clear@7 stale → drawing@9', async (t) => {
    const a = drawn('violet', R.a), b = drawn('mint', R.b, OTHER)
    const fish = lookOf('fishball', 'violet'), flask = lookOf('flask', 'coral')
    await walk(t, sdk, [
      ['drawing@7', a, 'frame', DRAWN, a.icon],
      ['clear@7', preset('fishball', 'violet', R.a), ICON.code.stale, DRAWN, a.icon],
      ['clear@8', preset('fishball', 'violet', R.clear), 'frame', fish, null],
      ['clear@8 again', preset('fishball', 'violet', R.clear), 'no-op', fish, null],
      ['another look with the same clear', preset('flask', 'coral', R.clear), 'frame', flask, null],
      ['a replayed drawing@7', a, ICON.code.stale, flask, null],
      ['another drawing@8', drawn('mint', R.clear), ICON.code.stale, flask, null],
      ['an older clear', preset('rocket', 'mint', R.a), ICON.code.stale, flask, null],
      ['drawing@9', b, 'frame', lookOf(LOOK.drawing, 'mint'), b.icon],
    ])
  })

  // ================================================================ ST: an older Fishball's call after a look (C4)
  const own = iconOf({ revision: R.a })
  const LEGACY = [
    ['a coloured drawing at the equal revision', drawn('violet', R.a), own, 'frame', own],
    ['an uncoloured drawing at the equal revision', drawn('violet', R.a), drawingAt(R.a), 'frame', drawingAt(R.a)],
    ['a newer drawing', drawn('violet', R.a), iconOf({ revision: R.clear }, OTHER), 'frame', iconOf({ revision: R.clear }, OTHER)],
    ['null over a drawing', drawn('violet', R.a), null, 'frame', null],
    ['a newer versioned clear over a drawing', drawn('violet', R.a), clearOf(R.clear), 'frame', null],
    ['null over a preset', preset('rocket', 'violet'), null, 'frame', null],
    ['the equal versioned clear over a preset', preset('rocket', 'violet', R.a), clearOf(R.a), 'frame', null],
    ['a first drawing over a preset', preset('rocket', 'violet'), own, 'frame', own],
  ]
  for (const [label, before, icon, outcome, after] of LEGACY) {
    row(sdk, 'LOOK-ST-04', label, 'a cached look, then {icon} alone: ' + label + ' → the look is dropped, the icon as an older Fishball sends it, in one frame; repeated → no frame', async (t) => {
      const first = before.icon?.drawnIcon ? before.icon : null
      await walk(t, sdk, [
        ['the look', before, 'frame', before.appearance, first],
        [label, legacy(icon), outcome, null, after],
        [label + ' again', legacy(icon), 'no-op', null, after],
      ])
    })
  }
  row(sdk, 'LOOK-ST-04', 'stale and invalid', 'a cached drawing@7: {icon: drawing@6}, {icon: clear@7} stale and an invalid {icon} change nothing, the look included', async (t) => {
    const a = drawn('violet', R.a)
    await walk(t, sdk, [
      ['drawing@7', a, 'frame', DRAWN, a.icon],
      ['drawing@6', legacy(iconOf({ revision: R.below })), ICON.code.stale, DRAWN, a.icon],
      ['clear@7', legacy(clearOf(R.a)), ICON.code.stale, DRAWN, a.icon],
      ['an invalid icon', legacy(iconOf({ revision: R.b, iconColor: 'red' })), ICON.code.invalid, DRAWN, a.icon],
    ])
  })
  row(sdk, 'LOOK-ST-04', 'down and up again', 'drawing@7 violet → {icon: @7 blue} → drawing@7 violet again: its colour gone and the look back, one frame each', async (t) => {
    const a = drawn('violet', R.a)
    await walk(t, sdk, [['the look', a, 'frame', DRAWN, a.icon], ['down', legacy(own), 'frame', null, own], ['up', a, 'frame', DRAWN, a.icon]])
  })

  // ================================================================ ST: principals, offline, the end of the contribution
  row(sdk, 'LOOK-ST-05', 'two principals', 'P draws @7, Q (the same name) picks a preset, then draws @1 (not stale: its own floor); Q\'s stale, invalid and legacy calls leave P\'s look and drawing', async (t) => {
    const w = await unit(t, sdk)
    const q = { ...Q, name: P.name }
    const p7 = drawn('violet', R.a), q1 = drawn('coral', ICON.revision.first, OTHER)
    await accepted(w, P, p7)
    await accepted(w, q, preset('book', LOOK.black))
    expectState(w, { looks: [[P, DRAWN], [q, lookOf('book', LOOK.black)]], icons: [[P, p7.icon]] })
    await accepted(w, q, q1)
    await refused(w, q, preset('rocket', 'mint', ICON.revision.first), ICON.code.stale)
    await refused(w, q, preset('Rocket', 'mint'), LOOK.invalid)
    expectState(w, { looks: [[P, DRAWN], [q, q1.appearance]], icons: [[P, p7.icon], [q, q1.icon]] })
    await accepted(w, q, legacy(null))
    expectState(w, { looks: [[P, DRAWN]], icons: [[P, p7.icon]] })
  })
  row(sdk, 'LOOK-ST-06', 'offline and contribution end', 'P online sets a drawing look → offline → kept → online → kept → the contribution ends → kept; the state route states both maps', async (t) => {
    const w = await unit(t, sdk)
    w.handover.set({ principals: [principalRow(P, { online: true })] })
    const a = drawn(LOOK.custom, R.a)
    await accepted(w, P, a)
    const kept = { looks: [[P, a.appearance]], icons: [[P, a.icon]] }
    for (const online of [false, true]) { w.handover.patch(P.key, { online }); expectState(w, kept, 'online ' + online) }
    w.dispose()
    expectState(w, kept, 'the contribution ended')
    const { state } = await jsonAnswer(await w.route('state'), SURFACE.status.ok)
    assert.deepEqual({ icons: state.icons, appearances: state.appearances }, stateOf(w))
  })

  // ================================================================ UC: through the real contribution service
  row(sdk, 'LOOK-UC-01', 'main', LOOK.publicTool + ' through C-EXT: a look is stored for the caller; its refusals keep their codes; an unknown top-level argument and a non-object appearance are error results that store nothing', async (t) => {
    const w = await contribWorld(t, sdk)
    assert.equal(w.publicName(ICON.tool), LOOK.publicTool)
    const { key } = FIXTURE.caller
    const call = async (args) => { const result = await w.call(ICON.tool, args); return { error: result.isError, ...result.structuredContent } }
    const a = drawn('coral', R.a)
    assert.equal((await call(a)).ok, true)
    const want = { icons: { [key]: stored(a.icon) }, appearances: { [key]: a.appearance } }
    const states = () => { const { icons, appearances } = w.backend.snapshot(); return { icons, appearances } }
    assert.deepEqual(states(), want)
    for (const [args, code] of [[preset('Rocket', 'coral'), LOOK.invalid], [preset('rocket', 'red'), LOOK.invalid], [drawn('coral', R.below), ICON.code.stale], [{ icon: iconOf({ revision: 0, iconColor: null }), appearance: DRAWN }, ICON.code.invalid]]) {
      const answer = await call(args)
      assert.deepEqual([answer.error, answer.ok, answer.code], [true, false, code], json(args))
    }
    for (const args of [{ ...preset('rocket', 'coral'), principalKey: Q.key }, { appearance: ROCKET }, ...NOT_OBJECTS.map(([, appearance]) => ({ icon: null, appearance }))]) {
      const answer = await call(args)
      assert.deepEqual([answer.error, answer.ok], [true, false], json(args))
    }
    assert.deepEqual(states(), want, 'a refused call changed the state')
  }, WAIT.routeTestMs)
  row(sdk, 'LOOK-DT-02', 'icon x colour', 'icon and colour are chosen independently: each of the nine icons goes with each preset colour', async (t) => {
    const w = await unit(t, sdk)
    for (const color of COLOR_KEYS) {
      for (const icon of LOOK.icons) await accepted(w, P, preset(icon, color))
      await accepted(w, P, drawn(color))
      assert.deepEqual(w.snapshot().appearances, { [P.key]: lookOf(LOOK.drawing, color) })
    }
  })
}

forEachVersion((version) => {
  registerAppearanceCases(version)
})
