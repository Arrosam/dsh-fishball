/**
 * The title bar and directory (TBD-*; DIR, the owner, 2026-12-05): Back and the directory nav on every child screen,
 * the current level its h2 (aria-current page, focused after a move); Back to the parent level or the place a screen was
 * opened from, restoring that place's scroll offset; forward moves open at the top; the "…" list's motion (DISCLOSE); the
 * current Project's quote (PQ). The fold's boundary is TBPV-BVA-02.
 */
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { DIR, DISCLOSE, FIXTURE, HOME, HOOK, MOTION, Q, TIP, V3 } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, layoutRoot, project, quoteSpy, task, throwingQuoteSpy } from './page.mjs'
import { POINTER, assertCloses, assertOpens, assertTip, assertTipLifetime, attrOn, clickBubbling, composerQuote, crumbs, current, norm, reducedMotion, show } from './board-readers.mjs'

const H = { ...V3.hook, sticky: HOME.hook.sticky, count: HOME.hook.count, procedure: DIR.procedure }
const A = DIR.action
/** Harness timing for the offset written back after render; never an oracle. */
const SETTLE = Object.freeze({ untilMs: 1000, pollMs: 20 })

// ------------------------------------------------------------------------------- the fixture (test data)
const R = project('p_dir_r', 'Root one')
const C = project('p_dir_c', 'Child two', R)
const G = project('p_dir_g', 'Grand three', C)
const K = project('p_dir_k', 'Knot four', G)
const PROJECTS = [DEFAULT_PROJECT, R, C, G, K]
const LIBRARY = Object.freeze({ id: 'pr_fbtest_dir', project_id: null, name: 'fbtest library procedure', stages: [{ steps: [{ name: 'fbtest step', instruction: '', review: false }] }], version: 1, createdAt: 1, updatedAt: 1, scope: null, tasks_using: 0 })
const FLOW_TASK = 2
const TASKS = () => [
  task(1, { project: R }),
  task(FLOW_TASK, { project: C, status: 'in_progress', procedure: { source: null, name: 'fbtest flow', stage: 0, complete: false, stages: [{ steps: [{ id: 'ps_fbtest_dir', name: 'fbtest step', instruction: '', review: false, status: 'in_progress', sessions: [] }] }] } }),
  task(3, { project: G }), task(4, { project: K }), task(5),
]
const frame = () => ({ ...board(TASKS(), PROJECTS), procedures: [LIBRARY] })
/** The tab at `open`; `media` the page's matchMedia (board-readers reducedMotion), when given. */
async function at(c, open, quotes = quoteSpy(), media = undefined) {
  const tab = await boardTab(c, { open, quotes, media })
  await tab.deliver(frame())
  return tab
}

// ------------------------------------------------------------------------------- readers
const sticky = (tab) => tab.byAttr(H.sticky)[0]
const back = (tab) => tab.action(A.back)
const nav = (tab) => tab.byAttr(H.breadcrumb)
const homeCrumb = (tab) => tab.byAttr(H.crumb, DIR.crumb.home)[0]
/** The current level: the h2 with aria-current page. */
const heading = (tab) => findAll(tab.tree(), (n) => n.tag === 'h2' && n.props?.[H.current] === DIR.page)[0]
const pressBack = (tab) => tab.press(back(tab)[0], 'Back')
/** The [data-fishball-taskboard] root's page element (the scrollport), with a browser's layout facts (page.mjs). */
const scrollport = (tab) => (tab.scrollport ??= layoutRoot(tab))
async function offsetIs(tab, value, why) {
  const ok = await until(() => scrollport(tab).scrollTop === value, SETTLE.untilMs, SETTLE.pollMs)
  assert.ok(ok, why + ': scrollTop ' + scrollport(tab).scrollTop + ', expected ' + value)
}
/** Every hosted element unfocused, so a later focus() is this move's. */
const blurAll = (tab) => { for (const e of tab.world.dom.hosted()) e.focused = false }
const headingFocused = (tab) => tab.world.dom.hosted().some((e) => e.localName === 'h2' && e.getAttribute(H.current) === DIR.page && e.focused)
/**
 * A child screen's title bar: one Back (aria-label "Back") and one directory nav, both in the same header, the nav
 * starting with the Home fish crumb (aria-label "Home", no visible text) and ending in the current h2 named `name`.
 */
function assertChildBar(tab, name, why) {
  const [b, moreBack] = back(tab)
  assert.ok(b && !moreBack, why + ': one Back')
  assert.equal(b.props['aria-label'], DIR.copy.back, why + ': Back\'s label')
  const [n, moreNav] = nav(tab)
  assert.ok(n && !moreNav, why + ': one directory nav')
  const home = homeCrumb(tab)
  assert.ok(home && contains(n, home), why + ': the Home crumb is in the nav')
  assert.deepEqual([home.props['aria-label'], norm(textOf(home)), findAll([home], (x) => x.tag === 'svg').length > 0], [DIR.copy.home, '', true], why + ': Home is the fish mark only')
  const h = heading(tab)
  assert.ok(h && contains(n, h), why + ': the current level is the h2 in the nav')
  if (name !== undefined) assert.equal(norm(textOf(h)), name, why + ': the current level')
  const header = findAll(tab.tree(), (x) => x !== n && contains(x, n) && contains(x, b)).at(-1)
  assert.ok(header, why + ': Back and the nav share the title bar')
}

// ------------------------------------------------------------------------------- PQ: the current Project's quote (feature 2)
/** Every quote control inside the directory nav. */
const navQuotes = (tab) => tab.byAttr(Q.hook.quote, undefined, nav(tab))
/** The composer's quote of Project `p`: its name's line, "— Project · id" and a summary with no label. */
const quoteOfProject = (p, lang = 'en') => composerQuote(p.id, p.name, Q.copy.projectLabel[lang], false)
/** The quote control of the current level: a native button in the current h2, reading and titled for Project `p`. */
function projectQuote(tab, p) {
  const [button, more] = findAll(heading(tab) ? [heading(tab)] : [], (n) => n.props?.[Q.hook.quote] !== undefined)
  assert.ok(button && !more, 'one quote control in the current h2')
  assert.deepEqual([button.tag, button.props[Q.hook.quote], norm(textOf(button)), button.props.title], ['button', p.id, p.name, DIR.copy.quoteTitle(p.name)], 'the current level\'s quote button')
  return button
}
/** Board lines of either role (the refusal is the alert line). */
const lines = (tab) => [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm)

export function registerDirectoryCases() {
  // ================================================================ title bars (EP; Home's is cases.mjs TBV-UC-01)
  for (const [label, p, ancestors, deletable] of [['Default Project', DEFAULT_PROJECT, [], false], ['a root', R, [], true], ['a nested Project', C, [R], true]]) {
    caseTest('TBD-EP-02', label, label + ': Back and the directory (Home fish' + (ancestors.length ? ', ' + ancestors.map((x) => x.name).join(', ') : '') + ', then the h2 "' + p.name + '") in the sticky header with the summary counts; no "Task board" title, no Settings gear; Procedures' + (deletable ? ' and Delete project' : ', no Delete project') + '; no breadcrumb outside the header', async (c) => {
      const tab = await at(c, p.id)
      assertChildBar(tab, p.name, label)
      const band = sticky(tab)
      assert.ok(band && contains(band, nav(tab)[0]) && contains(band, back(tab)[0]), 'the title bar is in the sticky header')
      assert.ok(tab.byAttr(H.count).some((n) => contains(band, n)), 'the summary counts in the sticky header')
      assert.deepEqual(crumbs(tab), [DIR.crumb.home, ...ancestors.map((x) => x.id)], 'the crumbs')
      assert.ok(!norm(textOf(band)).includes(DIR.copy.title), 'no "Task board" title on a Project')
      assert.deepEqual([tab.action(A.settings).length, tab.action(A.procedures).length, tab.action(A.deleteProject).length], [0, 1, 0], 'the corner tools: no direct Delete')
      const more = findAll(tab.tree(), (n) => n.tag === HOOK.button && n.props?.['aria-haspopup'] === 'menu' && !attrOn(n.props.hidden))[0]
      if (deletable) {
        assert.ok(more, 'an active Project has the overflow trigger')
        await tab.press(more, 'Project overflow')
        assert.equal(tab.action(A.deleteProject).length, 1, 'Delete lives in the overflow menu')
      } else assert.equal(more, undefined, 'Default Project has no overflow Delete')
    })
  }

  // ================================================================ the fold's list (ST; the fold's boundary 3 / 4 levels is TBPV-BVA-02)
  // Updated, DISCLOSE: run with reduced motion, where the list closes at once (with motion it stays for the exit: TBM-ST-03).
  caseTest('TBD-ST-01', 'ancestors list', '(updated, DISCLOSE: reduced motion) at 5 levels the "…" control opens the list of the folded levels in order (aria-expanded true); Escape closes it; opened again, a press outside closes it', async (c) => {
    const tab = await at(c, K.id, quoteSpy(), reducedMotion)
    const more = () => tab.action(A.ancestors)[0]
    const folded = () => crumbs(tab).filter((id) => [R.id, C.id].includes(id))
    assert.deepEqual([String(more().props[H.expanded]), folded()], ['false', []], 'closed at rest')
    await tab.press(more(), '…')
    assert.deepEqual([String(more().props[H.expanded]), folded()], ['true', [R.id, C.id]], 'open, the folded levels in order')
    await escape(tab, more())
    assert.deepEqual([String(more().props[H.expanded]), folded()], ['false', []], 'Escape closes it')
    await tab.press(more(), '…')
    await outsidePress(tab)
    assert.deepEqual([String(more().props[H.expanded]), folded()], ['false', []], 'a press outside closes it')
  })

  // DISCLOSE (change A): the list's motion per way of closing it (DT closer × motion; the reduced-motion rule does not depend
  // on the closer, so one closer stands for it).
  const CLOSERS = Object.freeze({
    toggle: (tab) => tab.press(tab.action(A.ancestors)[0], '…'),
    Escape: (tab) => escape(tab, tab.action(A.ancestors)[0]),
    'press outside': (tab) => outsidePress(tab),
  })
  for (const [closer, reduced] of [['toggle', false], ['Escape', false], ['press outside', false], ['press outside', true]]) {
    caseTest('TBM-ST-03', closer + (reduced ? ', reduced motion' : ''), 'at 5 levels the "…" list opens ' + (reduced ? '' : 'wearing ' + MOTION.cls.expand + ' ') + 'and closes by ' + closer + ': aria-expanded false at once, ' + (reduced ? 'hidden at once' : 'still visible wearing ' + MOTION.cls.collapse + ', then hidden'), async (c) => {
      const tab = await at(c, K.id, quoteSpy(), reduced ? reducedMotion : undefined)
      const listId = () => tab.action(A.ancestors)[0]?.props[DISCLOSE.hook.controls]
      const list = () => tab.byAttr(DISCLOSE.hook.id, listId())[0]
      const hidden = () => attrOn(list()?.props[DISCLOSE.hook.hidden])
      const d = {
        what: 'the "…" list', control: () => tab.action(A.ancestors)[0], region: () => [DISCLOSE.hook.id, listId()],
        shown: () => Boolean(list()) && !hidden(), closed: () => Boolean(list()) && hidden(),
      }
      await assertOpens(tab, d, () => tab.press(d.control(), '…'), reduced)
      await assertCloses(tab, d, () => CLOSERS[closer](tab), reduced)
    })
  }

  // ================================================================ moves (ST)
  caseTest('TBD-ST-04', 'child screens', '(updated, ZONE: the library from Home\'s corner Procedures button, titled "' + HOME.libraryTitle + '") Settings (from Home), the library (from Home and from Child two), the editor (from the library; its "procedures" crumb) and a task\'s procedure flow (from Child two) each show Back and the directory, and Back returns to the place each was opened from (the editor to the library)', async (c) => {
    const tab = await at(c, null)
    await tab.press(tab.action(A.settings)[0], 'gear')
    assertChildBar(tab, undefined, 'Settings')
    await pressBack(tab)
    await tab.press(tab.action(A.procedures)[0], 'Home\'s corner Procedures')
    assertChildBar(tab, HOME.libraryTitle, 'the library from Home')
    const row = () => tab.byAttr(H.procedure, LIBRARY.id)[0]
    assert.ok(row(), 'the library lists the procedure')
    await tab.press(row(), 'the procedure')
    assertChildBar(tab, undefined, 'the editor')
    assert.ok(tab.byAttr(H.crumb, DIR.crumb.procedures).length === 1, 'the editor\'s "procedures" crumb')
    await pressBack(tab)
    assert.ok(row(), 'editor → the library')
    await tab.press(row(), 'the procedure again')
    await tab.press(tab.byAttr(H.crumb, DIR.crumb.procedures)[0], 'procedures crumb')
    assert.ok(row(), 'the procedures crumb → the library')
    await pressBack(tab)
    assert.deepEqual([nav(tab).length, Boolean(sticky(tab))], [0, true], 'the library → Home')
    const inC = await at(c, C.id)
    await inC.press(inC.action(A.procedures)[0], 'Procedures')
    assertChildBar(inC, undefined, 'the library from Child two')
    await pressBack(inC)
    assert.equal(current(inC), C.name, 'the library → Child two')
    const link = findAll(inC.byAttr(H.procedure, FIXTURE.id(FLOW_TASK)), (n) => n.props?.['data-fishball-action'] === A.taskProcedure)[0]
    await inC.press(link, 'the task\'s Procedure link')
    assertChildBar(inC, undefined, 'the task flow')
    await pressBack(inC)
    assert.equal(current(inC), C.name, 'the task flow → Child two')
  })
  caseTest('TBD-ST-05', 'Back and scroll', '(updated, taskboard-project-entry: a root\'s Home tile enters its Project session, so the root is entered through a task row\'s Project path) forward moves (a row\'s Project path, a folder row) open at the top; Back goes to the parent level, focuses its current h2 and restores each place\'s offset (Child two → Root one 300 → Home 250, no Back or directory); a crumb jump back restores Home\'s offset; a later forward move to Root one opens at the top again; Settings\' Back restores Home\'s offset', async (c) => {
    const tab = await at(c, null)
    scrollport(tab).scrollTop = 250
    await tab.openProject(R.id)
    await offsetIs(tab, 0, 'a row\'s Project path opens at the top')
    scrollport(tab).scrollTop = 300
    await tab.press(tab.folder(C.id), 'folder Child two')
    await offsetIs(tab, 0, 'a folder row opens at the top')
    blurAll(tab)
    await pressBack(tab)
    assert.ok(current(tab) === R.name && headingFocused(tab), 'Back → Root one, its h2 focused: ' + current(tab))
    await offsetIs(tab, 300, 'Back restores Root one')
    await pressBack(tab)
    assert.deepEqual([nav(tab).length, back(tab).length, Boolean(sticky(tab))], [0, 0, true], 'Back → Home')
    await offsetIs(tab, 250, 'Back restores Home')
    await tab.openProject(R.id)
    await offsetIs(tab, 0, 'a forward move opens at the top, not at the old offset')
    await tab.press(tab.folder(C.id), 'folder Child two')
    await tab.press(homeCrumb(tab), 'Home crumb')
    await offsetIs(tab, 250, 'a crumb jump restores Home')
    scrollport(tab).scrollTop = 180
    await tab.press(tab.action(A.settings)[0], 'gear')
    await offsetIs(tab, 0, 'Settings opens at the top')
    await pressBack(tab)
    await offsetIs(tab, 180, 'Settings\' Back restores Home')
  })

  // ================================================================ PQ: the directory bar quotes the current Project (feature 2)
  for (const [label, p] of [['Default Project', DEFAULT_PROJECT], ['a root', R], ['a nested Project', C]]) {
    caseTest('TBD-UC-01', label, label + ': the current level holds a native button [data-fishball-quote=' + p.id + '] "' + p.name + '" titled "' + DIR.copy.quoteTitle(p.name) + '"; a click inserts one quote (the name, then "— Project · id"; summary {title, detail: id, body}, no label) and shows the "Quoted" tip; no request, no line, no move', async (c) => {
      const tab = await at(c, p.id)
      const before = [current(tab), crumbs(tab), tab.fetches().length]
      await clickBubbling(tab, projectQuote(tab, p), POINTER)
      assert.deepEqual(tab.quotes.calls, [quoteOfProject(p)], 'the Project\'s quote')
      assertTip(tab)
      assert.deepEqual(lines(tab).filter((l) => l === norm(Q.copy.quoteRefused)), [], 'no refusal line')
      assert.deepEqual([current(tab), crumbs(tab), tab.fetches().length], before, 'the same screen, no request')
    })
  }
  caseTest('TBD-ST-06', 'Project quote tip', 'the Project quote\'s tip lives as a task quote\'s: still there at ' + TIP.presentMs + ' ms, gone by ' + TIP.goneMs + ' ms', async (c) => {
    const tab = await at(c, R.id)
    const started = Date.now()
    await clickBubbling(tab, projectQuote(tab, R), POINTER)
    await assertTipLifetime(tab, started)
  })
  for (const [label, quotes] of [['insert false', () => quoteSpy(false)], ['insert throws', throwingQuoteSpy]]) {
    caseTest('TBD-DT-03', label, label + ': a Project quote shows the alert line "' + Q.copy.quoteRefused + '" and no tip; the screen unchanged', async (c) => {
      const spy = quotes()
      const tab = await at(c, R.id, spy)
      const before = [current(tab), crumbs(tab), tab.fetches().length]
      await clickBubbling(tab, projectQuote(tab, R), POINTER)
      assert.equal(spy.calls.length, 1, 'insertQuote was asked once')
      assert.ok(tab.lines(Q.role.alert).map(norm).includes(norm(Q.copy.quoteRefused)), 'the alert line: ' + show(lines(tab)))
      assert.deepEqual(tab.byAttr(TIP.hook), [], 'no tip')
      assert.deepEqual([current(tab), crumbs(tab), tab.fetches().length], before, 'the same screen, no request')
    })
  }
  caseTest('TBD-EP-03', 'ancestors', 'at 5 levels only the current level quotes: the Home fish, the parent and the folded levels (the "…" list open) carry no quote, and pressing a crumb moves without quoting', async (c) => {
    const tab = await at(c, K.id)
    assert.deepEqual(navQuotes(tab).map((n) => n.props[Q.hook.quote]), [K.id], 'closed list')
    await tab.press(tab.action(A.ancestors)[0], '…')
    assert.deepEqual(navQuotes(tab).map((n) => n.props[Q.hook.quote]), [K.id], 'the "…" list open')
    await tab.press(tab.byAttr(H.crumb, R.id)[0], R.name)
    await tab.press(tab.byAttr(H.crumb, DIR.crumb.home)[0], 'Home')
    assert.deepEqual([tab.quotes.calls, nav(tab).length], [[], 0], 'crumbs moved to Root one, then Home, and quoted nothing')
  })
  caseTest('TBD-EP-03', 'child screens', 'the procedure library, the editor, a task\'s flow and Settings: no quote in the directory', async (c) => {
    const tab = await at(c, C.id)
    const none = (why) => assert.deepEqual([nav(tab).length, navQuotes(tab).length], [1, 0], why + ': the directory with no quote')
    await tab.press(tab.action(A.procedures)[0], 'Procedures')
    none('the library')
    await tab.press(tab.byAttr(H.procedure, LIBRARY.id)[0], 'the procedure')
    none('the editor')
    await tab.press(tab.byAttr(H.crumb, C.id)[0], C.name)
    await tab.press(findAll(tab.byAttr(H.procedure, FIXTURE.id(FLOW_TASK)), (n) => n.props?.['data-fishball-action'] === A.taskProcedure)[0], 'the task\'s Procedure link')
    none('the task flow')
    await tab.press(homeCrumb(tab), 'Home')
    await tab.press(tab.action(A.settings)[0], 'gear')
    none('Settings')
  })
}

/** Escape pressed with focus on the node: React's bubbling handlers, then the document's and window's listeners. */
async function escape(tab, node) {
  await tab.keyBubbling(node, DIR.key.escape)
  if (String(node.props?.[H.expanded]) !== 'false') await tab.dispatchDocument('keydown', { key: DIR.key.escape, code: DIR.key.escape, target: tab.world.dom.body })
}
/** A press outside the list: pointerdown and mousedown on the page body, to the document's and window's listeners. */
async function outsidePress(tab) {
  for (const type of DIR.outsidePress) await tab.dispatchDocument(type, { button: 0, target: tab.world.dom.body })
}
