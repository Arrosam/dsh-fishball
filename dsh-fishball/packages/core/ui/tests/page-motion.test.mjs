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
  normal: 'no-preference', reduced: 'reduce', escape: 'Escape',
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
  // Observe browser effects, not private animation names, selectors or spring parameters.
  const changing = () => document.getAnimations().filter(animation => {
    if (!animation.effect?.target) return false
    const timing = animation.effect.getComputedTiming()
    return timing.duration > 0 && Number.isFinite(timing.endTime) && animation.playState === 'running' &&
      animation.effect.getKeyframes().some(frame => 'transform' in frame || 'opacity' in frame || 'translate' in frame || 'scale' in frame)
  })
  const frames = []
  const sample = () => {
    // prepareShell runs before LITE loads the page. Do not count pre-plugin host frames.
    if (!window.__lite.disposePage) return requestAnimationFrame(sample)
    const effects = changing()
    frames.push({
      ready: __lite.state().protectedMarker, shown: shown(main), initial: shown(initial), live: shown(live),
      side: effects.some(({ effect: { target } }) => target.contains(sidebar) || sidebar.firstElementChild === target ||
        target.querySelector(host.sidebar) || target.querySelector(host.toggle)),
      entering: effects.some(a => a.effect.target.contains(main) || main.contains(a.effect.target)),
      moving: effects.length > 0,
      removal: effects.some(a => !sidebar.contains(a.effect.target)),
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
    await live.evaluate(`__lite.drift(${JSON.stringify(HOST.manager)}), __lite.heldOpens.shift().resolve(), true`)
    const entrance = await live.ready()
    assert.equal(intervals(entrance, 'entering'), expected, 'live readiness transitions')
    await live.evaluate('__lite.notifyList(), __lite.focusWindow(), true')
    assert.equal(intervals(await live.ready(), 'entering'), 0, 'same target replayed')
    await live.evaluate(`observation.reset(), __lite.drift(${JSON.stringify(HOST.other)}), true`)
    const lost = await live.collect()
    assert.ok(lost.every(f => !f.shown && !f.ready), 'drift must not fade out')
  })

  test(`U04-2 EP: visible removal vs startup, repeated dictionary publications (${motion})`, browser, async t => {
    const live = await scenario(t, motion)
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

for (const drawerLayout of [true, false]) {
  const label = drawerLayout ? 'drawer' : 'sheet'
  const opener = drawerLayout ? HOST.opener : HOST.toggle
  const options = { width: L.widths.edge, drawerLayout }
  for (const motion of [HOST.normal, HOST.reduced]) {
    test(`U04-3 ST: ${label} open → close → reverse → outside (${motion})`, browser, async t => {
      const live = await scenario(t, motion, options)
      await live.ready()
      await bar(live)
      const outside = [L.widths.edge - L.sheetGutter / 2, L.height / 2]
      const clickOutside = () => live.tab.click(...outside)
      await clickOutside()
      assert.deepEqual(await live.evaluate('observation.hits.splice(0)'), [HOST.main], 'outside point actually hits conversation')
      const transition = async (selector, phase) => {
        await live.evaluate('observation.reset(), true')
        await live.click(selector)
        const frames = await live.collect()
        assert.equal(frames.some(f => f.side), motion === HOST.normal, `${label} ${phase} motion`)
      }
      await transition(opener, 'open')
      const opened = await live.probe()
      assert.equal(opened.workspaces, true)
      if (!drawerLayout) assert.ok(Math.abs(opened.column.w + L.sheetGutter - opened.viewport.w) <= L.epsilon)
      await transition(HOST.toggle, 'close')
      await bar(live)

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
      await bar(live)
      await clickOutside()
      assert.deepEqual(await live.evaluate('observation.hits'), [HOST.main], 'closed layer still intercepts')
    })
  }

  test(`U04-4 BVA: open ${label} at 480px → 481px → 480px`, browser, async t => {
    const live = await scenario(t, HOST.normal, options)
    await live.ready()
    await live.click(opener)
    await live.collect()
    assert.equal((await live.probe()).workspaces, true)
    await live.resize(L.widths.above)
    await live.collect()
    const wider = await live.probe()
    assert.equal(wider.viewport.w, L.widths.above)
    assert.ok(wider.column.h > L.barHeight, 'stale bottom bar above breakpoint')
    assert.equal(await live.evaluate('observation.sidebar.inert'), drawerLayout, 'native collapsed interaction role')
    assert.equal(await live.evaluate(`observation.sidebar.matches('[role=dialog], [aria-modal=true]')`), false, 'no modal remains')
    await live.resize(L.widths.edge)
    await live.collect()
    await bar(live)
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
