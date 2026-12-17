// U04: LITE owns the host inputs. Only the shipped page may hide, animate or close anything.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { BROWSER, chromeBinary, keyFor } from 'fishball-test-helpers/browser'
import { liteDictionaries } from './support/lite-env.mjs'
import { liveFrame, stopFrameEnvironment } from './package/narrow-frame.mjs'
import { FRAME_LAYOUT as L } from './package/polish-constants.mjs'

const HOST = Object.freeze({
  manager: 'session-fishball-case', other: 'session-other-case',
  main: `[${L.conversationHook}]`, sidebar: '[data-slot="sidebar"]', toggle: '[data-fbtest-toggle]',
  opener: '[data-sidebar-opener]', initial: 'initial', live: 'live', neighbour: 'neighbour',
  normal: 'no-preference', reduced: 'reduce', escape: 'Escape', nativeSlow: '--ds-transition-duration-slow',
  // Observation budgets, not expected animation durations.
  quietFrames: 5, budgetMs: 4000,
})
const browser = { skip: chromeBinary() ? false : BROWSER.skipNoChrome }
after(stopFrameEnvironment)

// These native contributions straddle the dictionary switch. Repeating the same locale
// must not turn a hidden control into another visible removal.
function prepare({ ctx }, host, labels) {
  const main = document.querySelector(host.main)
  const sidebar = document.querySelector(host.sidebar).parentElement
  const toggle = sidebar.querySelector(host.toggle)
  const hits = []
  const button = (id, label) => {
    const node = document.createElement('button')
    node.id = id
    node.setAttribute('aria-label', label)
    node.textContent = id
    node.addEventListener('click', () => hits.push(id))
    main.append(node)
    return node
  }
  const initial = button(host.initial, labels.en)
  // Keep this control prohibited across the locale change; only one node should leave.
  ctx.locale.subscribe(() => initial.setAttribute('aria-label', labels.zh))
  const live = button(host.live, labels.zh)
  button(host.neighbour, host.neighbour)
  main.addEventListener('click', () => hits.push(host.main))
  const shown = el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  // Observe browser effects, not private animation names, selectors, properties or spring
  // parameters: a layer may move by transform, opacity, height or anything else.
  const changing = () => document.getAnimations().filter(animation => {
    if (!animation.effect?.target) return false
    const timing = animation.effect.getComputedTiming()
    return timing.duration > 0 && Number.isFinite(timing.endTime) && animation.playState === 'running'
  })
  // The readiness entrance (U04-1) is the conversation seat and its own occupants appearing
  // together; it is not a removal, which is an exit footprint or a reflow of what was beside it.
  const seat = main.parentElement
  const entrance = target => target.contains(seat) || target.parentElement === seat
  const frames = []
  const sample = () => {
    // prepareShell runs before LITE loads the page. Do not count pre-plugin host frames.
    if (!window.__lite.disposePage) return requestAnimationFrame(sample)
    const effects = changing()
    const sideEffects = effects.filter(({ effect: { target } }) => target.contains(sidebar) || sidebar.firstElementChild === target ||
      target.querySelector(host.sidebar) || target.querySelector(host.toggle))
    frames.push({
      ready: __lite.state().protectedMarker, shown: shown(main), initial: shown(initial), live: shown(live),
      side: sideEffects.length > 0,
      // The longest overlay effect's own timeline length (delay + duration), independent of frame rate.
      sideEnd: Math.max(0, ...sideEffects.map(a => a.effect.getComputedTiming().endTime)),
      entering: effects.some(a => a.effect.target.contains(main) || main.contains(a.effect.target)),
      moving: effects.length > 0,
      removal: effects.some(({ effect: { target } }) => !sidebar.contains(target) && !entrance(target)),
    })
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
  // Wait through consecutive quiet frames: awaiting one animation misses delayed work and reversals.
  async function collect() {
    const deadline = performance.now() + host.budgetMs
    let quiet = 0
    while (quiet < host.quietFrames) {
      await new Promise(requestAnimationFrame)
      if (performance.now() > deadline) throw new Error('motion never settled')
      quiet = frames.at(-1)?.moving ? 0 : quiet + 1
    }
    return frames.splice(0)
  }
  window.observation = {
    collect, hits, sidebar, toggle, live,
    publish: () => ctx.locale.setLocale('zh'),
    reset: () => { frames.length = 0 },
  }
}

async function scenario(t, motion, options = {}) {
  const dicts = liteDictionaries()
  const label = 'session.new.label'
  const labels = { en: dicts.sidebar.en[label], zh: dicts.sidebar.zh[label] }
  const live = await liveFrame(t, {
    motion, width: L.widths.desktop, ...options,
    start: { dicts, restoredSession: HOST.manager, ...options.start },
    prepareShell: `args => (${prepare})(args, ${JSON.stringify(HOST)}, ${JSON.stringify(labels)})`,
  })
  const evaluate = expression => live.tab.evaluate(expression)
  const collect = async () => {
    const frames = await evaluate('observation.collect()')
    assert.deepEqual(await evaluate('__lite.log.errors'), [])
    assert.ok(frames.length, 'frame recorder did not sample the page')
    return frames
  }
  const ready = async () => {
    const frames = await collect()
    assert.equal(frames.at(-1).ready, true, 'protected manager selected')
    assert.equal(frames.at(-1).shown, true, 'conversation exposed')
    assert.ok(frames.every(frame => !frame.initial), 'initially prohibited control flashed')
    return frames
  }
  return { ...live, evaluate, collect, ready }
}

// How the protected manager became the shown session before a removal (U04-2 EP).
const STARTS = Object.freeze({
  restored: Object.freeze({}),
  selected: Object.freeze({ restoredSession: HOST.other, holdOpen: true }),
})
// The live selection of the held manager after a foreign session (U04-1's trigger).
const selectManager = live => live.evaluate(`__lite.drift(${JSON.stringify(HOST.manager)}), __lite.heldOpens.shift().resolve(), true`)

// CSS and WAAPI both expose running effects. Count uninterrupted intervals rather than
// individual tracks: one transition may move and fade several elements together.
function intervals(frames, key) {
  return frames.filter((frame, i) => frame[key] && !frames[i - 1]?.[key]).length
}

for (const motion of [HOST.normal, HOST.reduced]) {
  const expected = motion === HOST.normal ? 1 : 0
  test(`U04-1 ST: wrong session → protected target → drift (${motion})`, browser, async t => {
    const live = await scenario(t, motion, { start: { restoredSession: HOST.other, holdOpen: true } })
    const pending = await live.collect()
    assert.ok(pending.every(f => !f.ready && !f.shown && !f.initial), 'foreign session was exposed')
    assert.equal(await live.evaluate('__lite.heldOpens[0]?.id'), HOST.manager)
    await selectManager(live)
    const entrance = await live.ready()
    assert.equal(intervals(entrance, 'entering'), expected, 'live readiness transitions')
    await live.evaluate('__lite.notifyList(), __lite.focusWindow(), true')
    assert.equal(intervals(await live.ready(), 'entering'), 0, 'same target replayed')
    await live.evaluate(`observation.reset(), __lite.drift(${JSON.stringify(HOST.other)}), true`)
    const lost = await live.collect()
    assert.ok(lost.every(f => !f.shown && !f.ready), 'drift must not fade out')
  })

  // EP over how readiness was reached: DSH already showing the manager (an entrance may or may not
  // play), or a live selection after a foreign session (the U04-1 entrance always plays). Neither
  // may change whether a control that was visible later gets its one exit.
  for (const [path, start] of Object.entries(STARTS)) test(`U04-2 EP: visible removal after ${path} startup, repeated dictionary publications (${motion})`, browser, async t => {
    const live = await scenario(t, motion, { start })
    if (start.holdOpen) {
      await live.collect()
      await selectManager(live)
    }
    const startup = await live.ready()
    assert.equal(intervals(startup, 'removal'), 0, 'restored selection or initially hidden item replayed')
    const before = await live.evaluate(`__lite.reach(${JSON.stringify(HOST.live)})`)
    assert.ok(before.visible && before.hit && before.focused, 'positive control before locale change')
    await live.evaluate('observation.reset(), observation.publish(), true')
    await live.tab.click(before.rect.x, before.rect.y)
    const removed = await live.collect()
    assert.ok(removed.every(f => !f.live), 'prohibited original remained visible')
    assert.equal(intervals(removed, 'removal'), expected, 'one exit or neighbour reflow')
    await live.tab.click(before.rect.x, before.rect.y)
    assert.equal(await live.evaluate(`observation.hits.includes(${JSON.stringify(HOST.live)})`), false)
    assert.equal(await live.evaluate('observation.live.focus(), document.activeElement === observation.live'), false)
    await live.evaluate('observation.reset(), observation.publish(), observation.publish(), true')
    const repeated = await live.collect()
    assert.ok(repeated.every(f => !f.live))
    assert.equal(intervals(repeated, 'removal'), 0, 'recalculation replayed removal')
  })
}

test('U04-1 DT: matching session alone cannot bypass shortcut protection', browser, async t => {
  const live = await scenario(t, HOST.normal, { start: { faults: { holdConfig: true } } })
  assert.ok((await live.collect()).every(f => !f.ready && !f.shown))
  await live.evaluate('__lite.facade.release(), true')
  await live.ready()
})

async function bar(live) {
  const { column, viewport, workspaces } = await live.probe()
  assert.equal(workspaces, false, 'expanded contents in closed bar')
  assert.ok(Math.abs(column.h - L.barHeight) <= L.epsilon, `bar height ${column.h}`)
  assert.ok(Math.abs(column.y + column.h - viewport.h) <= L.epsilon, 'bar not anchored')
  assert.equal(await live.evaluate('observation.toggle.focus(), document.activeElement === observation.toggle'), true, 'original button focusable')
}

// 481–767px: DSH's own closed drawer (no bar); the native opener is the button that stays focusable.
async function closedDrawer(live) {
  const { column, opener, workspaces } = await live.probe()
  assert.equal(workspaces, false, 'expanded contents in closed drawer')
  assert.equal(column.visibility, 'hidden', 'closed drawer still painted (ghost)')
  assert.equal(opener, true, 'native opener hidden')
  assert.equal(await live.evaluate('observation.sidebar.inert'), true, 'closed drawer still interactive')
  assert.equal(await live.evaluate(`(el => (el.focus(), document.activeElement === el))(document.querySelector(${JSON.stringify(HOST.opener)}))`), true, 'opener focusable')
}

const near = (a, b) => Math.abs(a - b) <= L.epsilon
// AppFrame eases its tracks after a toggle while the frame carries data-animating (until the tracks'
// transitionend, or its fallback timer when they never moved). Wait for DSH, never a fixed delay.
const HOST_TRACKS = 'data-animating'
const HOST_TRACKS_IDLE = `new Promise((resolve, reject) => {
  const frame = observation.sidebar.parentElement, deadline = performance.now() + ${HOST.budgetMs}
  const idle = () => !frame.hasAttribute('${HOST_TRACKS}') ? resolve(true) : performance.now() > deadline ? reject(new Error('host tracks never settled')) : requestAnimationFrame(idle)
  idle()
})`
// DSH's own drawer duration: AppFrame's transition token, as DSH's theme publishes it on the root.
const nativeSlowMs = live => live.evaluate(`(value => value.endsWith('ms') ? parseFloat(value) : parseFloat(value) * 1000)(getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(HOST.nativeSlow)}).trim())`)
// EP over the overlay kinds U04-3 names: the DSH drawer frame as Fishball's ≤480px bar and as DSH's
// own 481–767px drawer, and the narrow sheet of a frame without a drawer.
const OVERLAYS = [
  { label: 'drawer', width: L.widths.edge, drawerLayout: true, opener: HOST.opener, closed: bar },
  { label: 'drawer', width: L.widths.mid, drawerLayout: true, opener: HOST.opener, closed: closedDrawer },
  { label: 'sheet', width: L.widths.edge, drawerLayout: false, opener: HOST.toggle, closed: bar },
]

for (const { label, width, drawerLayout, opener, closed } of OVERLAYS) {
  const options = { width, drawerLayout }
  for (const motion of [HOST.normal, HOST.reduced]) {
    test(`U04-3 ST: ${label} ${width}px open → close → reverse → outside (${motion})`, browser, async t => {
      const live = await scenario(t, motion, options)
      await live.ready()
      await closed(live)
      const outside = [width - L.sheetGutter / 2, L.height / 2]
      const clickOutside = () => live.tab.click(...outside)
      await clickOutside()
      assert.deepEqual(await live.evaluate('observation.hits.splice(0)'), [HOST.main], 'outside point actually hits conversation')
      const transition = async (selector, phase) => {
        await live.evaluate('observation.reset(), true')
        await live.click(selector)
        const frames = await live.collect()
        assert.equal(frames.some(f => f.side), motion === HOST.normal, `${label} ${phase} motion`)
        // The card spring replaces DSH's own drawer slide: a motion no longer than DSH's slow
        // transition token would be DSH's slide (or nothing of the page's) still playing alone.
        if (motion === HOST.normal) {
          const longest = Math.max(...frames.map(f => f.sideEnd))
          assert.ok(longest > await nativeSlowMs(live), `${label} ${phase} plays DSH's own ${longest}ms transition, not the card spring`)
        }
      }
      await transition(opener, 'open')
      const opened = await live.probe()
      assert.equal(opened.workspaces, true)
      if (!drawerLayout) assert.ok(near(opened.column.w + L.sheetGutter, opened.viewport.w))
      await transition(HOST.toggle, 'close')
      await closed(live)

      // Rapid native layout notifications, not writes to the page's overlay state.
      await live.click(opener)
      await live.probe()
      await live.evaluate('__lite.toggleHost(), true')
      await live.probe()
      await live.evaluate('__lite.toggleHost(), true')
      await live.collect()
      assert.equal((await live.probe()).workspaces, true, 'stale close won')
      await clickOutside()
      await live.collect()
      assert.deepEqual(await live.evaluate('observation.hits'), [], 'outside click leaked to conversation')
      await closed(live)
      await clickOutside()
      assert.deepEqual(await live.evaluate('observation.hits'), [HOST.main], 'closed layer still intercepts')
    })
  }
}

// Resize across a breakpoint; no overlay effect may run (a crossing is a restyle). The layout after it.
async function crossInstantly(live, to, label) {
  await live.evaluate('observation.reset(), true')
  await live.resize(to)
  await live.evaluate(`new Promise(resolve => { const seen = () => innerWidth === ${to} ? resolve(true) : requestAnimationFrame(seen); seen() })`)
  const frames = await live.collect()
  assert.equal(frames.some(f => f.side), false, `crossing to ${to}px animated the ${label}`)
  const layout = await live.probe()
  assert.equal(layout.viewport.w, to)
  return layout
}

// U04-4 BVA 480 | 481 with the overlay open. 480px is Fishball's breakpoint, not DSH's (768 / 1024),
// so DSH keeps the overlay open across it. A crossing is a restyle, never an open or a close: it
// lands instantly, like DSH's own viewport updates. Close on either side of the edge.
for (const { label, width, drawerLayout, opener } of OVERLAYS.filter(o => o.width === L.widths.edge)) {
  for (const closeAt of [L.widths.edge, L.widths.above]) {
    test(`U04-4 BVA: open ${label} at 480px → 481px → 480px, closed at ${closeAt}px`, browser, async t => {
      const live = await scenario(t, HOST.normal, { width, drawerLayout })
      await live.ready()
      await live.click(opener)
      await live.collect()
      assert.equal((await live.probe()).workspaces, true)
      const cross = async (to) => {
        // A steady-state crossing: DSH's own toggle easing (data-animating) has ended. The crossing
        // inside that window is the separate row below.
        await live.evaluate(HOST_TRACKS_IDLE)
        return crossInstantly(live, to, label)
      }
      const close = async () => {
        await live.click(HOST.toggle)
        await live.collect()
      }
      const wider = await cross(L.widths.above)
      assert.ok(wider.column.h > L.barHeight, 'stale bottom bar above breakpoint')
      // DSH's own open sidebar at 481px: full height, its default width, interactive, not modal.
      assert.equal(wider.workspaces, true, 'crossing closed the overlay')
      assert.ok(near(wider.column.x, 0) && near(wider.column.w, L.wideWidth) && near(wider.column.h, wider.viewport.h), `native open sidebar geometry ${JSON.stringify(wider.column)}`)
      assert.equal(await live.evaluate('observation.sidebar.inert'), false, 'open sidebar inert')
      assert.equal(await live.evaluate(`observation.sidebar.matches('[role=dialog], [aria-modal=true]')`), false, 'Fishball modal role above its breakpoint')
      if (closeAt === L.widths.above) {
        await close()
        const shut = await live.probe()
        // DSH's own closed state at 481px: the hidden, inert drawer, or the rail of a frame without one.
        if (drawerLayout) {
          assert.equal(shut.workspaces, false, 'closed at 481px')
          assert.equal(await live.evaluate('observation.sidebar.inert'), true, 'native closed drawer interaction role')
        } else assert.ok(near(shut.column.w, L.railWidth), `native rail ${JSON.stringify(shut.column)}`)
        await cross(L.widths.edge)
      } else {
        const back = await cross(L.widths.edge)
        assert.equal(back.workspaces, true, 'crossing back closed the overlay')
        assert.ok(back.column.h > L.barHeight, 'open overlay drawn as the bar')
        await close()
      }
      await bar(live)
    })
  }
}

// U04-4 BVA at the time boundary: the crossing comes right after the open motion, while DSH still
// eases its tracks for that toggle (it holds data-animating up to its fallback timer when, as on
// Fishball's narrow layout, the tracks never moved). The crossing must still land instantly.
for (const { label, width, drawerLayout, opener } of OVERLAYS.filter(o => o.width === L.widths.edge)) {
  test(`U04-4 BVA: open ${label} at 480px → 481px inside DSH's toggle easing window`, browser, async t => {
    const live = await scenario(t, HOST.normal, { width, drawerLayout })
    await live.ready()
    await live.click(opener)
    await live.collect()
    if (!await live.evaluate(`observation.sidebar.parentElement.hasAttribute('${HOST_TRACKS}')`)) {
      t.skip('precondition lost: DSH ended its toggle easing before the open motion settled (a loaded machine)')
      return
    }
    assert.equal((await crossInstantly(live, L.widths.above, label)).workspaces, true, 'crossing closed the overlay')
  })
}

// LITE does not implement DSH's native drawer Escape/focus handlers. The non-drawer
// sheet must handle them itself; never supply a fallback key handler in this fixture.
test('U04-3 ST: Escape during sheet opening releases focus back to the original toggle', browser, async t => {
  const live = await scenario(t, HOST.normal, { width: L.widths.narrow, drawerLayout: false })
  await live.ready()
  await live.click(HOST.toggle)
  await live.probe()
  await live.tab.press(keyFor(HOST.escape))
  await live.collect()
  assert.equal(await live.evaluate('document.activeElement === observation.toggle'), true)
  await bar(live)
})
