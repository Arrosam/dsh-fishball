// The Project strip at real widths (taskboard-child-persistence M3, L1, L4), laid out by headless Chromium (page.mjs
// `inChromium`) from the drawn board, its own sheet and DSH's sheets; DSH's Button is drawn by a stand-in, so its rules are
// read from the DSH version under test. BVA.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { dshPackageDir } from 'fishball-test-helpers/dsh'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { FIXTURE, THEME } from './view/constants.mjs'
import { inChromium } from './view/page.mjs'
import { tr } from './view/board-readers.mjs'
import { tbuiProject } from './view/tbui-page.mjs'
import { show } from './view/tbui-readers.mjs'
import { TCP, release, frameOf, scene } from './view/project-sessions.mjs'

/** Widths are the board container's (its content box: what @container measures). */
const SL = Object.freeze({
  /** 366: a 390 px window; 380 / 381: around the narrow breakpoint; the rest: M3's range. */
  widths: Object.freeze([366, 380, 381, 405, 440, 480, 520, 576]),
  /** The name area's least width (M3), and a pane height to fill. */
  namePx: 160, paneHeight: 700,
  /** Within a CSS px is the same place. */
  samePx: 1,
  names: Object.freeze({ en: 'API samples', zh: '接口示例' }),
  /** DSH's Button rules (its CSS module's classes) → the harness stand-in that draws it; the board's buttons are small. */
  button: Object.freeze({ package: 'dsh-client-ui-primitives', file: path.join('src', 'client', 'Button.module.css'), classes: Object.freeze({ button: '', sm: '', primary: 'primary', ghost: 'ghost', outline: 'outline' }) }),
})
const buttonSheet = () => fs.readFileSync(path.join(dshPackageDir(SL.button.package), SL.button.file), 'utf8')
  .replace(/^\.(button|sm|primary|ghost|outline)\b/gm, (_all, name) => '[' + STAND_IN.primitive + '="Button"]' + (SL.button.classes[name] ? '[' + STAND_IN.variant + '="' + name + '"]' : ''))

/** Page-side (plain source): the boxes of the board, its strip and what is in it. */
const measure = (arg) => {
  const pane = document.querySelector('[' + arg.pane + ']')
  const one = (selector) => document.querySelector(selector)
  const board = one('[' + arg.board + ']')
  // A pane of a given height; the harness's own wrappers in between pass it on, as DSH's tab body does.
  pane.style.height = arg.height + 'px'
  for (let el = board.parentElement; el !== pane; el = el.parentElement) el.style.height = '100%'
  const box = (el) => { const r = el.getBoundingClientRect(); const at = board.getBoundingClientRect(); return { left: r.left - at.left, right: r.right - at.left, top: r.top - at.top, bottom: r.bottom - at.top, width: r.width, height: r.height } }
  const css = getComputedStyle(board)
  const strip = one('[' + arg.strip + ']')
  const name = one('[' + arg.name + ']')
  const text = document.createRange()
  text.selectNodeContents(name)
  const actions = [...strip.children].at(-1)
  const area = [...strip.children].find((el) => el.contains(name))
  const px = (el, ...names) => names.reduce((sum, key) => sum + parseFloat(getComputedStyle(el)[key]), 0)
  return {
    container: board.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
    board: box(board), pane: box(pane), overflowX: [board, strip].some((el) => el.scrollWidth > el.clientWidth) ,
    out: [...strip.querySelectorAll('*')].filter((el) => box(el).right > box(strip).right + 0.5 || box(el).left < box(strip).left - 0.5).map((el) => el.outerHTML.slice(0, 80)),
    lines: new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size,
    area: box(area), button: box(one(arg.button)), archive: box(one(arg.archive)), last: box([...actions.children].at(-1)),
    inner: box(strip).right - px(strip, 'paddingRight', 'borderRightWidth'),
  }
}
const action = (name) => '[data-fishball-action="' + name + '"]'
const ARG = Object.freeze({ pane: 'data-fbtest-tab', board: 'data-fishball-taskboard', strip: TCP.strip.hook, name: 'data-fishball-project-name', archive: action(TCP.strip.archive), height: SL.paneHeight })
/** The strip's boxes with the board container `width` px wide. */
async function boxesAt(s, width, button) {
  const styled = { tree: s.tab.tree, sheets: () => [buttonSheet(), ...s.tab.sheets()] }
  const at = (outer) => inChromium(styled, { theme: THEME.light, width: outer, reducedMotion: true }, (page) => page.evaluate(measure, { ...ARG, button: action(button) }))
  // The board's own padding is around its container.
  const padding = width - (await at(width)).container
  const boxes = await at(width + padding)
  assert.equal(boxes.container, width, 'the board container\'s width')
  return boxes
}
const middle = (box) => (box.top + box.bottom) / 2
const near = (a, b) => Math.abs(a - b) <= SL.samePx
/** What M3 and L4 ask of one drawn strip, as facts to compare. */
const factsOf = (m) => ({
  nameLines: m.lines, nameAreaAtLeast160: m.area.width >= SL.namePx - SL.samePx,
  oneRow: near(middle(m.button), middle(m.archive)) && m.button.right <= m.archive.left,
  toTheRight: near(m.last.right, m.inner), clear: m.button.top >= m.area.bottom || m.area.right <= m.button.left + SL.samePx,
  overflow: m.overflowX || m.out.length > 0, fillsPane: near(m.board.width, m.pane.width) && near(m.board.height, m.pane.height),
})
const GOOD = Object.freeze({ nameLines: 1, nameAreaAtLeast160: true, oneRow: true, toTheRight: true, clear: true, overflow: false, fillsPane: true })

export function registerStripLayout() {
  after(stopBrowser)
  for (const [lang, name] of Object.entries(SL.names)) {
    const own = tbuiProject('p_tcp_drawn', name, { parent: release })
    const onMain = async (c) => { const s = await scene(c, { onScreen: FIXTURE.manager, kept: true, lang, frame: frameOf(1, { projects: [own] }) }); await s.tab.openProject(own.id); return s }
    for (const width of SL.widths) {
      tr(width <= TCP.strip.narrow.at(-1) ? 'TCP-46' : 'TCP-47', lang + ', ' + width + ' px', 'M3/L4 BVA (' + lang + ', a ' + width + ' px board container): the short name "' + name + '" is on one line in an area of at least ' + SL.namePx + ' px, Open Project session and Archive share a row, the actions end at the strip\'s right edge clear of the name, nothing overflows sideways and the board fills its pane', async (c) => {
        const boxes = await boxesAt(await onMain(c), width, TCP.action.open)
        const facts = factsOf(boxes)
        assert.deepEqual(facts, GOOD, width + ' px: ' + show({ ...facts, name: Math.round(boxes.area.width), button: Math.round(boxes.button.width) }))
      })
    }
  }
}

registerStripLayout()
