/**
 * MA-WAIT rows: fishball-page before core's settings have answered. Requirements (the lead, 2026-12-23), black-box; the
 * page's code is not read. DSH's form is 'loading' until its first settings read answers, and stays so when that read
 * fails, which only configForms.describe() shows (../support/appearance-page.mjs settingsRead). Until the answer the page
 * publishes no look at all, so a refresh never flashes the default before the saved one: <html> carries no
 * data-fishball-main-icon and none of the four custom properties, the main row keeps an empty 24px icon seat, and the
 * main conversation's reply avatar paints nothing. A read that failed, a missing form, an unserved namespace and a
 * configForms without describe() show the default (Fishball, magenta) instead.
 * Techniques: ST (unanswered → ready / failed → ready; shown → loading; unmount while waiting), DT (view × scheme; the
 * settings faces without an answer), EP (wide / rail; a drawing before the answer). Computed styles and boxes are
 * Chromium's; those rows skip without one.
 */
import assert from 'node:assert/strict'
import { documentOf, measure } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { hasChrome } from '../brand/motion.mjs'
import { FOOTER_LOGO } from '../support/brand.mjs'
import { appearancePage, openProject, settingsRead } from '../support/appearance-page.mjs'
import { ICON } from '../project-icon/constants.mjs'
import { DRAWING, HOOK, SCHEMES, SIZE, accentOf, stored, tileOf } from './constants.mjs'
import { MAIN_VIEW_HOOK, OTHER_VIEWS, PROJECT_VIEW_HOOK, TASK, VARS, assertLook, assertTileAvatar, avatarOf, nodesOf, pathOf, rootSnapshot } from './page.mjs'

const show = (v) => JSON.stringify(v)
const DEFAULT = Object.freeze({ icon: 'fishball', color: 'magenta' })
const SAVED = Object.freeze({ icon: 'rocket', color: 'violet' })
const SETTINGS = stored(SAVED.icon, SAVED.color)
const NOTHING = Object.freeze({ icon: null, vars: VARS.map(() => '') })
const PUBLISHED = Object.freeze([HOOK.mainIcon, ...VARS])

/** A page whose settings read is still unanswered. */
async function waitingPage(c, options = {}) {
  const read = settingsRead()
  return { read, p: await appearancePage(c, { forms: read.forms, ...options }) }
}
/** Nothing published now nor before, and the main row there with an empty icon seat. */
function assertNoLook(p, why) {
  assert.deepEqual(rootSnapshot(p), NOTHING, why + ': <html>')
  for (const name of PUBLISHED) assert.deepEqual(p.published(name), [], why + ': ' + name + ' was published')
  const row = p.mainRow()
  assert.equal(row.props[HOOK.navIcon], undefined, why + ': ' + HOOK.navIcon)
  assert.deepEqual(nodesOf(row).filter((n) => ['svg', 'path', 'img'].includes(n.tag)).map((n) => n.tag), [], why + ': a drawing in the icon seat')
}
const browserRow = (id, row, title, fn) => caseTest(id, row, title, async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  await fn(c)
})

/** The main row's button, its icon seat (its first element) and its name, as laid out; the seat's own drawing counted. */
const ROW_BOXES = String(function rowBoxes(arg) {
  const row = document.querySelector('[' + arg.kind + '="' + arg.main + '"]')
  const seat = row.firstElementChild
  const from = row.getBoundingClientRect()
  const box = (el) => { const r = el.getBoundingClientRect(); return [r.left - from.left, r.top - from.top, r.width, r.height] }
  const name = [...row.children].find((el) => el !== seat && el.textContent.trim() !== '')
  return { row: [from.width, from.height], seat: box(seat), name: name ? box(name) : null, svgs: seat.querySelectorAll('svg').length }
})
/** React writes a numeric width / height as px; the HTML writer (test-helpers htmlOf) leaves the bare number, which CSS drops. */
const inPx = (style) => Object.fromEntries(Object.entries(style).map(([name, value]) => [name, ['width', 'height'].includes(name) && typeof value === 'number' ? value + 'px' : value]))
const sized = (node) => (typeof node === 'string' ? node : { ...node, props: node.props.style ? { ...node.props, style: inPx(node.props.style) } : node.props, children: (node.children ?? []).map(sized) })
const rowBoxes = (p) => measure(documentOf({ tree: [sized(p.mainRow())], sheets: p.page.styles() }), ROW_BOXES, { kind: FOOTER_LOGO.kindHook, main: FOOTER_LOGO.kind })

export function registerUnansweredCases() {
  // ================================================================ (a) not answered: nothing is shown
  caseTest('MA-WAIT-ST-01', 'unanswered', 'the settings read is running: no look on <html>, the main row there without an icon or ' + HOOK.navIcon + ', and pressing it still returns from a Project to main', async (c) => {
    const { p } = await waitingPage(c)
    assert.equal(p.html.hasAttribute(MAIN_VIEW_HOOK), true, 'not the main view')
    assertNoLook(p, 'main view')
    await openProject(p, {})
    assert.equal(p.html.hasAttribute(PROJECT_VIEW_HOOK), true, 'the Project did not open')
    assert.notEqual(p.mainRow().props.disabled, true, 'the main row is disabled')
    await p.page.press(p.mainRow())
    assert.equal(p.html.hasAttribute(MAIN_VIEW_HOOK), true, 'the main row did not return to main')
    assertNoLook(p, 'back in main')
  })
  for (const [where, wide] of [['wide', true], ['rail', false]]) {
    browserRow('MA-WAIT-EP-01', where, '(Chromium, ' + where + ') the empty icon seat is ' + SIZE.tile + 'px square, and the row, its seat and its name keep their boxes when the look arrives', async (c) => {
      const { read, p } = await waitingPage(c, { wide })
      const waiting = await rowBoxes(p)
      assert.deepEqual(waiting.seat.slice(2), [SIZE.tile, SIZE.tile], 'the seat: ' + show(waiting))
      assert.equal(waiting.name !== null, wide, 'the name: ' + show(waiting))
      read.answer(SETTINGS)
      await p.page.settle()
      const answered = await rowBoxes(p)
      assert.deepEqual([waiting.svgs, answered.svgs], [0, 1], 'drawings in the seat before and after')
      assert.deepEqual({ ...waiting, svgs: 1 }, answered, 'the row jumped')
    })
  }
  for (const scheme of SCHEMES) {
    browserRow('MA-WAIT-ST-02', scheme, '(Chromium, ' + scheme + ') the main conversation\'s reply avatar paints nothing while waiting, then the saved tile in the same box', async (c) => {
      const { read, p } = await waitingPage(c)
      assert.equal(p.html.hasAttribute(MAIN_VIEW_HOOK), true, 'not the main view')
      const waiting = await avatarOf(p, scheme)
      assert.deepEqual([waiting.backgroundImage, waiting.backgroundColor, waiting.contentSvg], ['none', 'rgba(0, 0, 0, 0)', null], 'painted while waiting: ' + show(waiting))
      read.answer(SETTINGS)
      await p.page.settle()
      const answered = await avatarOf(p, scheme)
      assertTileAvatar(answered, tileOf(SAVED.color)[scheme], pathOf(SAVED.icon), 'answered')
      assert.equal(waiting.box, answered.box, 'the avatar\'s box')
    })
  }

  // ================================================================ (b) the saved look is the first one; (e) a drawing before the answer
  const FIRST = [
    ['a preset saved', undefined, SETTINGS, SAVED],
    ['a preset saved, a drawing first', ICON.colored('mint', 1), SETTINGS, SAVED],
    ['the drawing saved, a drawing first', ICON.colored('mint', 1), stored(DRAWING, 'leaf'), { icon: DRAWING, color: 'leaf' }],
    ['nothing saved, a drawing first', ICON.colored('mint', 1), {}, { icon: DRAWING, color: 'mint' }],
  ]
  for (const [label, drawing, settings, look] of FIRST) {
    caseTest('MA-WAIT-ST-03', label, label + ': nothing is published until the form is ready, then ' + show(look) + ' is the first and only look <html> ever carries', async (c) => {
      const { read, p } = await waitingPage(c)
      if (drawing) {
        await p.strip(drawing)
        assertNoLook(p, 'a drawing arrived')
        await p.strip(null)
        await p.strip(drawing)
        assertNoLook(p, 'the drawing went and came back')
      }
      read.answer(settings)
      await p.page.settle()
      assertLook(p, look, 'answered')
      assert.deepEqual([...new Set(p.published(HOOK.mainIcon))], [look.icon], 'icons published')
      for (const name of VARS) assert.deepEqual([...new Set(p.published(name))], [p.rootVar(name)], name + ' published')
    })
  }

  // ================================================================ (c) a failed read
  caseTest('MA-WAIT-ST-04', 'failed, then answered', 'the read fails (the form stays loading): the default Fishball in magenta on <html> and in the row; a later successful read replaces it with the saved look', async (c) => {
    const { read, p } = await waitingPage(c)
    assertNoLook(p, 'before the failure')
    read.fail()
    await p.page.settle()
    assert.equal(read.form.getSnapshot().status, 'loading', 'the fixture: DSH leaves the form loading')
    assertLook(p, DEFAULT, 'failed')
    read.answer(SETTINGS)
    await p.page.settle()
    assertLook(p, SAVED, 'answered later')
  })
  for (const scheme of SCHEMES) {
    browserRow('MA-WAIT-ST-05', scheme, '(Chromium, ' + scheme + ') the main reply avatar: the default tile once the read failed, the saved tile once a later one answers', async (c) => {
      const { read, p } = await waitingPage(c)
      read.fail()
      await p.page.settle()
      assertTileAvatar(await avatarOf(p, scheme), tileOf(DEFAULT.color)[scheme], pathOf(DEFAULT.icon), 'failed')
      read.answer(SETTINGS)
      await p.page.settle()
      assertTileAvatar(await avatarOf(p, scheme), tileOf(SAVED.color)[scheme], pathOf(SAVED.icon), 'answered later')
    })
  }

  // ================================================================ (d) faces that will never answer with a section
  const FACES = [
    ['no form', () => ({ forms: (native) => ({ ...settingsRead().forms(native), get: (id) => (id === 'fishball-core' ? undefined : native.get(id)) }) })],
    ['a namespace the Host does not serve', () => { const read = settingsRead(); read.unserved(); return read }],
    ['a section the form cannot decode', () => { const read = settingsRead(); read.answer(null); return read }],
    ['no describe()', () => settingsRead({ describe: false })],
  ]
  for (const [label, make] of FACES) {
    caseTest('MA-WAIT-DT-01', label, label + ' → the default Fishball in magenta on <html> and in the main row, never an empty seat', async (c) => {
      const p = await appearancePage(c, { forms: make().forms })
      assertLook(p, DEFAULT, label)
    })
  }
  caseTest('MA-WAIT-ST-06', 'unserved after waiting', 'the read answers late and serves no core namespace: nothing while waiting, then the default', async (c) => {
    const { read, p } = await waitingPage(c)
    assertNoLook(p, 'waiting')
    read.unserved()
    await p.page.settle()
    assertLook(p, DEFAULT, 'unserved')
  })

  // ================================================================ (f) the other views while waiting
  for (const scheme of SCHEMES) {
    for (const [view, open, marker, assertAvatar] of OTHER_VIEWS) {
      browserRow('MA-WAIT-DT-02', [view, scheme].join(', '), '(Chromium, ' + scheme + ') still waiting, the view "' + view + '" draws its own avatar', async (c) => {
        const { p } = await waitingPage(c, { sessions: [TASK.sessionId] })
        await open(p)
        assert.deepEqual([p.html.hasAttribute(MAIN_VIEW_HOOK), p.html.hasAttribute(PROJECT_VIEW_HOOK)], [false, marker === PROJECT_VIEW_HOOK], 'the view markers')
        assertNoLook(p, view)
        assertAvatar(await avatarOf(p, scheme), scheme, view)
      })
    }
  }

  // ================================================================ (g) a look once shown stays; unmount
  caseTest('MA-WAIT-ST-07', 'loading again', 'the saved look is shown; the form then reads loading again, without a value: an icon stays in the row and on <html>', async (c) => {
    const { read, p } = await waitingPage(c)
    read.answer(SETTINGS)
    await p.page.settle()
    assertLook(p, SAVED, 'answered')
    read.mirror.set({ status: 'loading', view: undefined, error: null })
    read.form.set({ ...read.form.getSnapshot(), status: 'loading', value: undefined })
    await p.page.settle()
    assert.notEqual(p.html.getAttribute(HOOK.mainIcon), null, HOOK.mainIcon + ' was removed')
    assert.ok(VARS.every((name) => p.rootVar(name) !== ''), 'a custom property was removed: ' + show(rootSnapshot(p)))
    assert.equal(typeof p.mainRow().props[HOOK.navIcon], 'string', HOOK.navIcon + ' was removed')
    assert.equal(nodesOf(p.mainRow()).filter((n) => n.tag === 'svg').length, 1, 'the row\'s icon was removed')
  })
  caseTest('MA-WAIT-ST-08', 'unmounted while waiting', 'the page unmounts before the answer: no listener is left on the form, and the late answer publishes nothing', async (c) => {
    const { read, p } = await waitingPage(c)
    const own = read.mirror.listeners
    assert.ok(own > 1, 'the page does not follow the read')
    await p.unmount()
    // One listener is the fixture's own: the form deriving from the read.
    assert.deepEqual([read.form.listeners, read.mirror.listeners], [0, 1], 'listeners left')
    read.answer(SETTINGS)
    assert.deepEqual(rootSnapshot(p), NOTHING, 'published after unmount')
  })
}
