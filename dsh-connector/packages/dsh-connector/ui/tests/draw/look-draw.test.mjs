/**
 * The connected look in embed-UI's shell (docs/design/connected-look; lead, 2026-12-23), from the requirements:
 * - for a principal whose snapshot states an appearance, FishballIcon draws one tile carrying
 *   data-fishball-agent-look="<icon>" and data-fishball-agent-accent="<#rrggbb>" on the hosted row, on every quick
 *   access row and in their window headers, Open Fishball with the row hidden included; keyed by principal only, never
 *   by name, URL or position. On the sidebar it keeps the mark hook, the important wag, the light's dot and the label;
 * - the no-instance hint and its header stay the generic fish; before the first snapshot an empty seat
 *   (look-first-cases.mjs); while the page has no further frame or the agent is offline the last look stays; an older
 *   Fishball's icon is drawn as before (no look hooks);
 * - the page re-checks what it reads: an appearance that is no record draws the plain fish, an unknown icon fishball, an
 *   unknown colour magenta, malformed geometry fishball in its colour; received text never reaches markup or CSS.
 * Techniques: decision tables (seat x whose look; look x light), EP (icons, colours, tampered snapshots), state
 * transitions (LOOK-DRAW-ST-*). Level: integration in the U-DRAW world (world.mjs): the real UI backend and C-EXT, the
 * real client, a scripted page. Sizes and computed colours need a layout engine: ../layout/look-layout.test.mjs.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FISH } from 'dsh-connector-test-helpers/static/icon-set'
import { uncoerced, uncoercedColors } from '../../../tests/ui/icon-support.mjs'
import { INVALID_COLOR_VALUES, INVALID_ICON_KEYS, LOOK, NOT_OBJECTS, accentOf, lookOf, preset, uncoercedLooks } from '../../../tests/ui/appearance-support.mjs'
import { fakeTimers } from '../../../tests/oauth-web/fakes.mjs'
import { fishEntries, mountFish, mountHostedFish, mountMain, openThenLoseInstance, routePathOf, world } from './cases.mjs'
import { ATTR, FIXTURE, PORTAL, SLOT, TOOL, WAIT, WINDOW } from './constants.mjs'
import { BAD_ICONS, DRAWN, SEATS, assertNothingHostile, glyphNodes, hasFish, hostedOf, iconOf, json, mountSeat, seatNodes, setIcon, setIdentity, tamperedPage } from './drawn-icon-support.mjs'
import { registerLookFirstCases } from './look-first-cases.mjs'
import { HOOK, drawnLook, shows } from './look-support.mjs'
import { expectEntries, mountAccess, windowsWorld } from './window-cases.mjs'
import { attrOf, byTag, row, subtreeOf, textIn, withAttr } from './world.mjs'

const draw = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)
const online = (p) => [p, { online: true }]
const F = FIXTURE.fishball
/** Two Fishballs of one name: only their keys tell them apart. */
const [A, B] = [WINDOW.agent(1, F.name), WINDOW.agent(2, F.name)]
const classesOf = (node) => String(node?.props.className ?? '').split(/\s+/)

/** The hosted world (row and window of the paired Fishball) with one seat mounted: `expect(look, what)` reads it. */
async function hostedSeat(t, sdk, seat, { hosted = hostedOf(F.key), page: pageOptions } = {}) {
  const { w, page } = await world(t, sdk, { host: { hosted }, page: pageOptions, quickAccess: false })
  const view = await mountSeat(page, seat)
  return { w, page, view, expect: (look, what) => shows(page, () => seatNodes(view, seat), look, seat + ', ' + what) }
}
/** Two online quick access agents, no instance; `mounts()` answers readers of both rows and both window headers. */
async function twoAgents(t, sdk, options = {}) {
  const { w, page } = await windowsWorld(t, sdk, { agents: [online(A), online(B)], host: { child: null }, ...options })
  await expectEntries(page, [A.key, B.key], 'two entries')
  const expectAt = async (i, look, what) => {
    const fish = await mountFish(page, i)
    await shows(page, () => seatNodes(fish, 'fish'), look, what + ', row ' + i)
    await fish.unmount()
    const view = await mountAccess(page, i)
    await shows(page, () => seatNodes(view, 'header'), look, what + ', header ' + i)
    await view.unmount()
  }
  return { w, page, expectAt }
}

export function registerLookDrawCases(sdk) {
  // ================================================================ DT: whose look a seat draws
  for (const seat of SEATS) {
    for (const [label, key, owner] of [['its own look', F.key, F], ['another principal\'s look only', F.key, FIXTURE.navigator], ['hosted.key null', null, F]]) {
      const look = key === owner.key ? lookOf('rocket', 'violet') : null
      draw(sdk, 'LOOK-DRAW-DT-01', 'hosted ' + seat + ': ' + label, `the hosted ${seat}: ${label} → ${look ? 'the rocket tile' : 'the plain fish'}`, async (t) => {
        const s = await hostedSeat(t, sdk, seat, { hosted: hostedOf(key) })
        await s.expect(null, 'nothing stated yet')
        await setIdentity(s.w, owner, preset('rocket', 'violet'))
        await s.page.settle()
        await s.expect(look, label)
        assert.deepEqual(s.page.errors, [])
      })
    }
  }
  draw(sdk, 'LOOK-DRAW-DT-01', 'quick access', 'two agents of the same name, the first carrying the attention light: neither → fish both; the second sends a look → only its row and header; the first sends another → each its own', async (t) => {
    const { w, expectAt } = await twoAgents(t, sdk)
    for (const i of [0, 1]) await expectAt(i, null, 'no look')
    await setIdentity(w, B, preset('book', 'blue'))
    await expectAt(0, null, 'only B')
    await expectAt(1, lookOf('book', 'blue'), 'only B')
    await setIdentity(w, A, drawnLook('coral'))
    await expectAt(0, lookOf(LOOK.drawing, 'coral'), 'both')
    await expectAt(1, lookOf('book', 'blue'), 'both')
  })
  draw(sdk, 'LOOK-DRAW-DT-02', 'look x light', 'the hosted row as a tile: nothing → no dot, no wag; signal(false) → the dot; signal(true) → the dot and the wag; opened → neither; always the mark hook and the unchanged label', async (t) => {
    const s = await hostedSeat(t, sdk, 'fish')
    const entry = () => s.page.entries(SLOT.fish).find((e) => e.options.id === PORTAL.panelId)
    const label = () => (typeof entry().options.label === 'function' ? entry().options.label() : entry().options.label)
    const before = label()
    await setIdentity(s.w, F, preset('flag', 'leaf'))
    const state = async (light, dots, wag, what) => {
      assert.ok(await s.page.waitFor(() => attrOf(withAttr(s.view.tree(), ATTR.fishLight)[0], ATTR.fishLight) === light), what + ': the light')
      const tile = await s.expect(lookOf('flag', 'leaf'), what)
      const [mark, ...more] = withAttr(s.view.tree(), ATTR.fishMark)
      assert.equal(more.length, 0, what + ': several marks')
      assert.equal(mark, tile, what + ': the tile is not the mark')
      assert.ok(await s.page.waitFor(() => classesOf(withAttr(s.view.tree(), ATTR.fishMark)[0]).includes(HOOK.wag) === wag), what + ': wag')
      assert.equal(withAttr(s.view.tree(), HOOK.dot).length, dots, what + ': dots')
      assert.equal(label(), before, what + ': the label')
    }
    await state(ATTR.off, 0, false, 'nothing')
    await s.w.call(TOOL.signal, { important: false })
    await state(ATTR.on, 1, false, 'signal')
    await s.w.call(TOOL.signal, { important: true })
    await state(ATTR.on, 1, true, 'important')
    await (await mountMain(s.page)).unmount()
    await state(ATTR.off, 0, false, 'opened')
  })
  draw(sdk, 'LOOK-DRAW-DT-02', 'quick access light', 'two agents with looks, signal(true): only the first row\'s tile has the dot and the wag', async (t) => {
    const { w, page } = await twoAgents(t, sdk)
    for (const p of [A, B]) await setIdentity(w, p, preset('flask', 'slate'))
    await w.call(TOOL.signal, { important: true })
    const [first, second] = [await mountFish(page, 0), await mountFish(page, 1)]
    for (const [view, lit] of [[first, true], [second, false]]) {
      const tile = await shows(page, () => seatNodes(view, 'fish'), lookOf('flask', 'slate'), 'lit ' + lit)
      assert.ok(await page.waitFor(() => withAttr(view.tree(), HOOK.dot).length === Number(lit)), 'dots, lit ' + lit)
      assert.equal(classesOf(withAttr(view.tree(), HOOK.look)[0] ?? tile).includes(HOOK.wag), lit, 'wag, lit ' + lit)
    }
  })

  // ================================================================ EP: every icon and colour
  for (const seat of SEATS) {
    draw(sdk, 'LOOK-DRAW-EP-01', seat, `the ${seat} follows each of the nine icons and each colour (presets, a custom hex, black, white) live; the nine glyphs all differ`, async (t) => {
      const s = await hostedSeat(t, sdk, seat)
      const glyphs = new Map()
      for (const icon of [...LOOK.icons, LOOK.drawing]) {
        await setIdentity(s.w, F, icon === LOOK.drawing ? drawnLook('coral') : preset(icon, 'coral'))
        const tile = await s.expect(lookOf(icon, 'coral'), icon)
        glyphs.set(json(subtreeOf(tile).filter((n) => n.props?.d ?? n.props?.r ?? n.props?.points ?? n.props?.width).map((n) => [n.tag, n.props.d, n.props.points, n.props.x])), icon)
      }
      assert.equal(glyphs.size, LOOK.icons.length + 1, 'two icons draw the same: ' + json([...glyphs.values()]))
      for (const color of [...Object.keys(LOOK.colors), LOOK.custom, LOOK.black, LOOK.white]) {
        await setIdentity(s.w, F, preset('fishball', color))
        await s.expect(lookOf('fishball', color), color)
      }
      assertNothingHostile(s.page)
      assert.deepEqual(s.page.errors, [])
    })
  }

  // ================================================================ ST
  for (const seat of SEATS) {
    draw(sdk, 'LOOK-DRAW-ST-01', seat, `the ${seat}: fish → preset → recoloured → drawing → recoloured at its revision → an older Fishball's blue drawing (its palette tile, no look hooks) → its uncoloured one → null: the fish`, async (t) => {
      const s = await hostedSeat(t, sdk, seat)
      await s.expect(null, 'fish')
      for (const args of [preset('chat', 'amber'), preset('chat', LOOK.black), drawnLook('mint', 1), drawnLook(LOOK.white, 1)]) {
        await setIdentity(s.w, F, args)
        const tile = await s.expect(args.appearance, json(args.appearance))
        assert.equal(attrOf(tile, HOOK.legacy), undefined, 'the older drawing hook on a look tile')
      }
      for (const icon of [iconOf({ revision: 1 }), iconOf({ revision: 2, iconColor: null })]) {
        await setIcon(s.w, F, icon)
        const nodes = () => seatNodes(s.view, seat)
        const looks = () => nodes().filter((n) => n.props?.[HOOK.look] !== undefined).length
        assert.ok(await s.page.waitFor(() => looks() === 0 && glyphNodes(nodes()).length > 0), 'the older drawing: looks ' + looks())
        assert.ok(nodes().some((n) => n.props?.[HOOK.legacy] !== undefined), 'the older drawing lost ' + HOOK.legacy)
      }
      await setIcon(s.w, F, null)
      await s.expect(null, 'cleared')
    })
  }
  draw(sdk, 'LOOK-DRAW-ST-02', 'reordered', 'A and B (one name) with a look each swap places → each look moves with its agent, row and header; renamed and its URL changed → still its own', async (t) => {
    const { w, page, expectAt } = await twoAgents(t, sdk)
    await setIdentity(w, A, preset('rocket', 'violet'))
    await setIdentity(w, B, drawnLook('mint'))
    await expectAt(0, lookOf('rocket', 'violet'), 'A first')
    await expectAt(1, lookOf(LOOK.drawing, 'mint'), 'A first')
    w.handover.set({ principals: w.handover.principals().reverse() })
    await expectEntries(page, [B.key, A.key], 'swapped')
    await expectAt(0, lookOf(LOOK.drawing, 'mint'), 'B first')
    await expectAt(1, lookOf('rocket', 'violet'), 'B first')
    w.handover.patch(A.key, { name: FIXTURE.renamed })
    w.publishAccess(A.key, WINDOW.url + '/moved')
    await expectAt(1, lookOf('rocket', 'violet'), 'A renamed and moved')
  })
  draw(sdk, 'LOOK-DRAW-ST-03', 'the row hidden', 'show false: no hosted row, and Open Fishball\'s header draws the look', async (t) => {
    const { w, page } = await world(t, sdk, { host: { hosted: { ...hostedOf(F.key), show: false } }, quickAccess: false })
    await setIdentity(w, F, preset('wrench', LOOK.custom))
    const view = await mountSeat(page, 'header')
    await shows(page, () => seatNodes(view, 'header'), lookOf('wrench', LOOK.custom), 'header')
    assert.deepEqual(page.entries(SLOT.fish).filter((e) => e.options.id === PORTAL.panelId), [])
  })
  draw(sdk, 'LOOK-DRAW-ST-04', 'no instance', 'a cached look, the window open, the instance goes → the hint view and its header are the generic fish', async (t) => {
    const { w, page } = await world(t, sdk, { host: { hosted: hostedOf(F.key) }, quickAccess: false })
    await setIdentity(w, F, preset('rocket', 'violet'))
    const view = await openThenLoseInstance(page, w)
    assert.deepEqual(withAttr(view.tree(), HOOK.look), [], 'a look in the no-instance view')
    assert.ok(byTag(view.tree(), 'path').some((n) => n.props.d === FISH.body), 'no generic fish')
  })
  for (const seat of SEATS) {
    draw(sdk, 'LOOK-DRAW-ST-05', 'offline, ' + seat, `the ${seat}: the agent goes offline and comes back → its last look throughout`, async (t) => {
      const s = await hostedSeat(t, sdk, seat)
      await setIdentity(s.w, F, drawnLook('leaf'))
      await s.expect(lookOf(LOOK.drawing, 'leaf'), 'online')
      for (const isOnline of [false, true]) {
        s.w.handover.set({ principals: [row(F, { online: isOnline })] })
        await s.page.settle()
        await s.expect(lookOf(LOOK.drawing, 'leaf'), 'online ' + isOnline)
      }
    })
  }
  // The page has no frame: the tab is hidden, or the stream dropped (its retry pending) or closed.
  const NO_FRAME = [
    ['hidden tab', () => ({}), (page) => { page.setHidden(true); return () => page.setHidden(false) }],
    ['stream dropped', () => ({ timers: fakeTimers() }), async (page, { timers }) => {
      await page.streams.find((s) => new URL(s.url).pathname === routePathOf('events') && !s.closed).loseConnection()
      return () => { for (const ms of new Set(timers.delays())) timers.fire(ms) }
    }],
    ['stream closed for good', () => ({ timers: fakeTimers() }), (page, { timers }) => {
      const source = page.streams.find((s) => new URL(s.url).pathname === routePathOf('events') && !s.closed)
      source.close()
      source.deliver('error', {})
      return () => { for (const ms of new Set(timers.delays())) timers.fire(ms) }
    }],
  ]
  for (const [label, optionsOf, stop] of NO_FRAME) {
    const [before, after] = [lookOf('rocket', 'violet'), lookOf('flask', 'coral')]
    /** The look of `p` stays on every reader ([what, nodes]) while the page has no frame and `p` changes it; then the new one. */
    const keeps = async (w, page, options, p, readers) => {
      const all = async (look, what) => { for (const [seat, nodes] of readers) await shows(page, nodes, look, seat + ', ' + what) }
      await setIdentity(w, p, preset(before.icon, before.color))
      await all(before, 'framed')
      const resume = await stop(page, options)
      await setIdentity(w, p, preset(after.icon, after.color))
      await page.settle()
      await all(before, label)
      await resume()
      await all(after, 'framed again')
    }
    draw(sdk, 'LOOK-DRAW-ST-06', label + ', hosted', label + ': the hosted row and header keep the last look while the agent changes it; the next frame draws the new one', async (t) => {
      const options = optionsOf()
      const { w, page } = await world(t, sdk, { host: { hosted: hostedOf(F.key) }, page: options, quickAccess: false })
      const views = [await mountSeat(page, 'fish'), await mountSeat(page, 'header')]
      await keeps(w, page, options, F, SEATS.map((seat, i) => [seat, () => seatNodes(views[i], seat)]))
    })
    for (const [i, p] of [A, B].entries()) {
      draw(sdk, 'LOOK-DRAW-ST-06', label + ', quick access ' + i, label + ': quick access row ' + i + ' and its header keep the last look while the agent changes it; the next frame draws the new one', async (t) => {
        const options = optionsOf()
        const { w, page } = await twoAgents(t, sdk, { page: options })
        const [fish, view] = [await mountFish(page, i), await mountAccess(page, i)]
        await keeps(w, page, options, p, [['row', () => seatNodes(fish, 'fish')], ['header', () => seatNodes(view, 'header')]])
      })
    }
  }

  // ================================================================ EP: snapshots the connector never publishes
  const GOOD = lookOf('book', 'blue')
  const text = (list, except = []) => list.filter(([, value]) => !except.includes(value))
  const valuesDrawn = (base) => uncoerced(base).filter(([label]) => !label.startsWith('revision as '))
  /** [label, the principal's appearance, its icon, what is drawn (null: the plain fish)]. */
  const TAMPERED = [
    ...NOT_OBJECTS.map(([label, value]) => ['appearance ' + label, value, undefined, null]),
    ...INVALID_ICON_KEYS.map(([label, icon]) => ['icon ' + label, lookOf(icon, 'violet'), undefined, lookOf(LOOK.fallback.icon, 'violet')]),
    // A three-digit hex is a colour a Fishball's own settings accept; whether the page reads one is not stated.
    ...text(INVALID_COLOR_VALUES, ['#0af']).map(([label, color]) => ['color ' + label, lookOf('rocket', color), undefined, lookOf('rocket', LOOK.fallback.color)]),
    // Values of another type that convert to a valid one (lead, 2026-12-23). Not the revision: the shell never uses it.
    ...uncoercedLooks().map(([label, { appearance }]) => [label, appearance, undefined, lookOf(label.startsWith('appearance.icon') ? LOOK.fallback.icon : 'rocket', label.startsWith('appearance.icon') ? 'violet' : LOOK.fallback.color)]),
    ...valuesDrawn({ revision: 1, iconColor: null }).map(([label, icon]) => ['a drawing with ' + label, lookOf(LOOK.drawing, 'violet'), icon, lookOf(LOOK.fallback.icon, 'violet')]),
    ...valuesDrawn({ revision: 1 }).map(([label, icon]) => ['an older Fishball\'s icon with ' + label, undefined, icon, null]),
    // As an unknown colour text, a drawing's own iconColor of another type is no colour; a look never uses it.
    ...uncoercedColors().map(([label, iconColor]) => ['a drawing whose iconColor is ' + label, lookOf(LOOK.drawing, 'violet'), iconOf({ iconColor }), lookOf(LOOK.drawing, 'violet')]),
    ['neither known', lookOf(DRAWN.marker, 'url(' + DRAWN.marker + ')'), undefined, LOOK.fallback],
    ['a drawing without geometry', lookOf(LOOK.drawing, 'violet'), undefined, lookOf(LOOK.fallback.icon, 'violet')],
    ...BAD_ICONS.map(([label, icon]) => ['a drawing with ' + label, lookOf(LOOK.drawing, 'violet'), icon, lookOf(LOOK.fallback.icon, 'violet')]),
  ]
  /** Snapshots per page: the React shim takes a page of more than 200 renders for a render loop. */
  const PER_PAGE = 60
  for (const seat of SEATS) {
    draw(sdk, 'LOOK-DRAW-EP-02', seat, `the ${seat}: ${TAMPERED.length} tampered snapshots, each after a good one → the plain fish or the stated fallback; nothing hostile in markup or CSS, no error, and the next good look is drawn`, async (t) => {
      let s, now = {}
      const tamper = (state) => ({ ...state, hosted: hostedOf(F.key), ...now })
      const publish = (maps) => { now = maps; s.w.handover.fire() }
      for (const [i, [label, appearance, icon, want]] of TAMPERED.entries()) {
        if (i % PER_PAGE === 0) s = await hostedSeat(t, sdk, seat, { page: tamperedPage(tamper) })
        publish({ appearances: { [F.key]: GOOD }, icons: {} })
        await s.expect(GOOD, 'before ' + label)
        publish({ appearances: appearance === undefined ? {} : { [F.key]: appearance }, icons: icon === undefined ? {} : { [F.key]: icon } })
        await s.expect(want, label)
        assertNothingHostile(s.page)
        assert.deepEqual(s.page.errors, [], label)
      }
    })
  }
  for (const [label, appearances] of [['null', null], ['text', DRAWN.marker], ['a list', []], ['missing (an older connector)', undefined]]) {
    draw(sdk, 'LOOK-DRAW-EP-03', 'appearances ' + label, 'the snapshot\'s appearances ' + label + ' → the plain fish on the row and in the header; no error', async (t) => {
      for (const seat of SEATS) {
        const s = await hostedSeat(t, sdk, seat, { page: tamperedPage((state) => ({ ...state, hosted: hostedOf(F.key), appearances })) })
        await s.expect(null, label)
        assertNothingHostile(s.page)
        assert.deepEqual(s.page.errors, [])
      }
    })
  }
  for (const key of ['constructor', '__proto__', 'toString']) {
    draw(sdk, 'LOOK-DRAW-EP-04', key, 'a principal key every object answers (' + key + ') with nothing stated for it → the plain fish; no error', async (t) => {
      const s = await hostedSeat(t, sdk, 'fish', { hosted: hostedOf(key) })
      await s.expect(null, key)
      assert.deepEqual(s.page.errors, [])
    })
  }
}

forEachVersion((version) => {
  registerLookDrawCases(version)
  registerLookFirstCases(version)
})
