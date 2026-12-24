/**
 * The DSH targets are one line until opened, and the Projects take the room (owner, 2026-12-25: all connected devices
 * folded by default, one line only, can be opened; more room for the Projects).
 *
 * Techniques: ST (load, open, fold, sidebar collapsed and widened, a fresh page), DT (which target the line speaks of),
 * EP (no target, one, several; stale stream; en, zh), BVA (none and all of the targets connected).
 * The line runs fishball-ui's real client in the scripted sidebar (support/target-strip-motion.mjs, `folded`); its room
 * is measured in Chromium on DSH's own sidebar sheets (support/tree-page.mjs, `dsh`), a box carrying the line's hook in
 * the targets' seat.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { stopFrameEnvironment } from './package/narrow-frame.mjs'
import { SIDEBAR } from './support/b-targets.mjs'
import { BROWSER } from './support/deck-live.mjs'
import { STATE as PAIR_STATE, coreView } from './support/pairing.mjs'
import { U09, stripFrame, stripPage } from './support/target-strip-motion.mjs'
import { TREE, forest, node, treePage } from './support/tree-page.mjs'

after(stopFrameEnvironment)

const { connected: OK, connecting: BUSY, failed: BAD } = U09.state
const UNSET = U09.state.notSet
const { en: EN, zh: ZH } = U09.lang
const TITLE = Object.freeze({ en: 'DSH targets', zh: 'DSH 目标' })
const SUMMARY = 'data-fishball-targets-summary'
const show = (v) => JSON.stringify(v)
const rowsOf = (states) => states.map((state, i) => ({ i, ...(typeof state === 'string' ? { state } : state) }))

async function foldedPage(t, states, { lang = EN, wide = true } = {}) {
  const p = await stripPage(t, { lang, wide, folded: true })
  if (states !== null) await p.deliver(await stripFrame(rowsOf(states), lang))
  await p.rest()
  return p
}
const isFolded = (p) => p.viewRoot().props[SIDEBAR.foldedHook] !== undefined
const summary = (p) => p.nodes().find((n) => n.props[SUMMARY] !== undefined)
const label = (p) => p.foldButton().props['aria-label']

caseTest('TOL-ST-01', 'load, open, fold', 'the list loads as one line: a button named "DSH targets · Connected 2/2", collapsed, over the folded content; pressed → open, named "DSH targets", its rows as before; pressed again → one line', async (t) => {
  const p = await foldedPage(t, [OK, OK])
  assert.equal(isFolded(p), true, 'folded at load')
  assert.equal(p.foldButton().tag, 'button')
  assert.equal(label(p), 'DSH targets · Connected 2/2')
  assert.equal(String(p.foldButton().props['aria-expanded']), 'false')
  const body = p.nodes().find((n) => n.props.id !== undefined && n.props.id === p.foldButton().props['aria-controls'])
  assert.ok(body && p.below(body).some((n) => n.props[U09.hook.target] !== undefined), 'the button controls the rows')
  await p.press(p.foldButton())
  assert.equal(isFolded(p), false, 'opened')
  assert.deepEqual([label(p), String(p.foldButton().props['aria-expanded'])], ['DSH targets', 'true'])
  assert.equal(summary(p), undefined, 'the rows say it now')
  assert.equal(p.targetIds().length, 2)
  await p.press(p.foldButton())
  assert.equal(isFolded(p), true, 'folded again')
  assert.deepEqual(p.targetPosts(), [], 'nothing is sent')
  assert.deepEqual(p.errors(), [])
})

/** What the line says: the most urgent state among the targets, and how many of them are in it. */
const waiting = { state: OK, pairing: coreView(PAIR_STATE.warnMatch) }
const LINES = Object.freeze([
  ['no target', [], null, null],
  ['one connected', [OK], 'connected', 'Connected'],
  ['all connected', [OK, OK, OK], 'connected', 'Connected 3/3'],
  ['one failed', [BAD], 'failed', 'Failed'],
  ['failed beside every other state', [OK, UNSET, BUSY, BAD], 'failed', 'Failed 1/4'],
  ['connecting over not set', [OK, UNSET, BUSY], 'connecting', 'Connecting 1/3'],
  ['not set over connected', [OK, UNSET, UNSET], 'not-set', 'Not set 2/3'],
  ['a pairing warning over a failure', [BAD, waiting], 'waiting', null],
])
for (const [row, states, key, text] of LINES) {
  caseTest('TOL-DT-01', row, row + ' → the folded line says ' + (key === null ? 'nothing' : text ?? 'that one waits'), async (t) => {
    const p = await foldedPage(t, states)
    const said = summary(p)
    if (key === null) { assert.equal(said, undefined); assert.equal(label(p), TITLE.en); return }
    assert.equal(said.props[SUMMARY], key)
    if (text !== null) assert.equal(label(p), TITLE.en + ' · ' + text)
    else assert.match(label(p), / 1\/2$/)
    assert.ok(p.text(said).length > 0)
  })
}
caseTest('TOL-EP-01', 'zh', '(zh) the line reads "DSH 目标 · 失败 1/2"', async (t) => {
  assert.equal(label(await foldedPage(t, [OK, BAD], { lang: ZH })), 'DSH 目标 · 失败 1/2')
})
caseTest('TOL-ST-02', 'a change while folded', 'folded, a target fails → the line says so with one replacement; the page connection lost → "Out of date"', async (t) => {
  const p = await foldedPage(t, [OK, OK])
  const from = p.mark()
  await p.deliver(await stripFrame(rowsOf([OK, BAD])))
  await p.rest()
  assert.equal(label(p), 'DSH targets · Failed 1/2')
  assert.ok(p.log.styles.slice(from.styles).some((w) => w.prop === U09.transform && w.value !== ''), 'the line moved')
  assert.equal(isFolded(p), true, 'it stays folded')
  await p.fail(false)
  assert.equal(label(p), 'DSH targets · ' + U09.staleWord.en)
})

caseTest('TOL-ST-03', 'the rail', 'folded, the collapsed sidebar shows one dot named as the line; pressed → the sidebar widens and the list is open; collapsed again → one dot per target', async (t) => {
  const p = await foldedPage(t, [OK, BAD, OK], { wide: false })
  const dots = () => p.below(p.viewRoot()).filter((n) => n.tag === 'button')
  assert.deepEqual(dots().map((n) => n.props['aria-label']), ['DSH targets · Failed 1/3'])
  await p.press(dots()[0])
  assert.equal(p.mounts.expands, 1, 'the sidebar widens')
  await p.setWide(true)
  assert.equal(isFolded(p), false)
  await p.setWide(false)
  assert.equal(dots().length, 3)
})
caseTest('TOL-ST-04', 'memory', 'opened, it stays open while the page lives (the sidebar drawn anew); a fresh page starts folded', async (t) => {
  const p = await foldedPage(t, [OK])
  await p.press(p.foldButton())
  await p.remount()
  assert.equal(isFolded(p), false)
  assert.equal(isFolded(await foldedPage(t, [OK])), true)
})

// ------------------------------------------------------------------------------------------------ the room
/** Page-side: a box `px` high in the targets' seat, with the line's hook or without; the halves' heights then. */
const SEAT = String(function seat(hooks, folded, px) {
  const root = document.querySelector('[data-slot="sidebar.workspaces"]')
  root.innerHTML = '<section style="flex:none;height:' + px + 'px"></section>'
  if (folded !== null) root.firstElementChild.setAttribute(folded, '')
  const section = document.querySelector('section[' + hooks.list + ']')
  const column = document.querySelector('[data-slot=sidebar]').firstElementChild
  const foot = [...column.children].find((n) => n.contains(section))
  const box = (n) => n.getBoundingClientRect()
  const seat = box(root.firstElementChild)
  return { column: box(column).height, foot: box(foot).height, gap: box(foot).top - seat.bottom, bottom: box(column).bottom - box(foot).bottom }
})
const LINE_PX = 44
const TALL_PX = 900
for (const [where, options] of [['column', { collapsed: false }], ['drawer', { width: 600, collapsed: false }], ['rail', { collapsed: true }]]) {
  caseTest('TOL-DT-02', where, '(' + where + ') one line: the Projects start right under it and fill the rest; opened: they keep half of the sidebar, however long the targets', async (t) => {
    if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
    const p = await treePage(t, forest(Array.from({ length: 24 }, (_, i) => node('n' + i))), { ...options, dsh: true })
    await p.settle()
    const at = (folded, px) => p.tab.evaluate('(' + SEAT + ')(' + [TREE.hooks, folded, px].map(show).join(', ') + ')')
    const open = await at(null, TALL_PX)
    const line = await at(SIDEBAR.foldedHook, LINE_PX)
    assert.ok(Math.abs(open.foot - open.column / 2) <= 16, 'opened, half: ' + show(open))
    assert.ok(line.foot > open.foot + 60, 'one line leaves the Projects more: ' + show({ open, line }))
    assert.ok(line.gap >= 0 && line.gap <= 8, 'the Projects start under the line: ' + show(line))
    assert.equal(Math.round(line.bottom), Math.round(open.bottom), 'the foot still ends at the bottom')
    const capped = await at(SIDEBAR.foldedHook, TALL_PX)
    assert.equal(Math.round(capped.foot), Math.round(open.foot), 'content above taller than half never takes more than half')
  })
}
