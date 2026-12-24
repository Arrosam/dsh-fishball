// An entry into a Project session (or into main for an archived Project the sidebar asks for) on DSH's own right sidebar (taskboard-child-persistence M1, M1b, M1c):
// exactly one board per session, displayed, where the owner had it; nothing opened or flashed when it is displayed already;
// a column the owner collapsed while the board's data was on its way stays collapsed. DSH's controller, layout store and tab
// information are the served client of the DSH under test (view/dsh-sidebar.mjs). EP / DT / ST, from the requirements alone.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIXTURE, TASKBOARD } from './view/constants.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, okJson, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, findControls, isDisabled, show } from './view/tbui-readers.mjs'
import { dshSidebar, savedLayouts } from './view/dsh-sidebar.mjs'
import { LIBRARY, TCP, docs, failBay, notes, shelf, frameOf, scene, visit, askMain, assertArchivedPage, openLibrary, assertClean, assertHome, rootOf, assertPlace } from './view/project-sessions.mjs'

/** The entry's session (docs, whose board is left at its procedure library), and main. */
const D = docs.projectSessionId
const M = FIXTURE.manager

/** A page on DSH's own right sidebar with `onScreen`'s session entered; its board is opened when the entry did not. */
async function onDsh(c, onScreen, { storage, tabsIn, ...options } = {}) {
  const s = await scene(c, { onScreen, kept: true, frame: frameOf(1, { procedures: [LIBRARY] }), sidebar: dshSidebar({ storage, tabsIn }), ...options })
  if (options.deliver !== false && s.sidebar.boards(onScreen).length === 0) { s.sidebar.owner.open(); await s.tab.settle() }
  return s
}
const moved = async (s, move) => { move(s.sidebar.owner); await s.tab.settle() }
/** What an entry must leave alone when the board is displayed already: the layout, the opens the board's tab has had, the flashes. */
const quiet = (s, sid) => ({ layout: s.sidebar.layoutOf(sid), opens: s.sidebar.opens(sid), flashes: s.sidebar.flashes(sid) })
/** Session `sid` holds one board, displayed; `where`: the pane and host it had. */
function assertOneBoard(s, sid, where, label) {
  const places = s.sidebar.places(sid).map(({ pane, host, displayed }) => ({ ...(where ? { pane, host } : {}), displayed }))
  assert.deepEqual(places, [{ ...where, displayed: true }], label + ': the boards in the session are ' + show(places) + ', expected one, displayed' + (where ? ', in ' + show(where) : ''))
}
const whereIs = (s, sid) => { const [{ pane, host }] = s.sidebar.places(sid); return { pane, host } }

/**
 * Where the owner left the board (EP over DSH's layouts): [label, moves, displayed there, the board keeps its place].
 * `behind`: another page is in front of it in its pane.
 */
const LEFT = [
  ['alone in its pane', () => {}, true],
  ['in the visible, non-active half of a split', (o, sid) => { o.split(sid) }, true],
  ['floating, the column expanded', (o, sid) => { o.float(sid) }, true],
  ['floating, the column collapsed', (o, sid) => { o.float(sid); o.collapse() }, true],
  ['behind another page', (o) => { o.openOther() }, false],
  ['behind another page in the non-active half of a split', (o, sid) => { o.openOther(); o.split(sid) }, false],
  ['in a collapsed column', (o) => { o.collapse() }, false],
  ['in the non-active half of a split, the column collapsed', (o, sid) => { o.split(sid); o.collapse() }, false],
]
const HIDDEN = LEFT.filter(([, , displayed]) => !displayed)
const SHOWN = LEFT.filter(([, , displayed]) => displayed)
const CLOSED = ['closed', (o, sid) => { o.close(sid) }, false]
const CLOSED_IN_SPLIT = ['closed, the other half of the split left', (o, sid) => { o.split(sid); o.close(sid) }, false]
/** The entries, each: session, browse away from the root, leave and enter again, root check. */
const ENTRIES = [
  ['docs\' session', D, openLibrary, async (s) => { await visit(s, notes.projectSessionId); await visit(s, D) }, (s, label) => assertPlace(s, rootOf(docs), label)],
  ['main asked for an archived Project', M, (s) => s.tab.openProject(docs.id), (s) => askMain(s, shelf), (s, label) => assertArchivedPage(s, shelf, label)],
]

export function registerEntrySidebar() {
  // ================================================================ the harness itself: DSH's rules these cases stand on
  caseTest('TES-00', 'DSH\'s own sidebar', 'harness check on the DSH under test: openTab(kind) with the board in the other half of a split adds a second board there; naming the board\'s own tab in replaceTab reveals it where it is; revealing a displayed board flashes its pane once', async (c) => {
    const s = await onDsh(c, D)
    await moved(s, (o) => o.split(D))
    const flashes = s.sidebar.flashes(D)
    s.sidebar.controller.openTab(TCP.kind, { replaceTab: s.sidebar.boards(D)[0].id })
    assert.deepEqual([s.sidebar.boards(D).length, s.sidebar.flashes(D)], [1, flashes + 1], 'revealed in place, one flash')
    await moved(s, (o) => o.openOther())
    s.sidebar.controller.focus(s.sidebar.controller.tabsIn(D).find((tab) => tab.kind !== TCP.kind).id)
    s.sidebar.controller.openTab(TCP.kind)
    assert.equal(s.sidebar.boards(D).length, 2, 'a second board in the other pane')
  })

  for (const [session, sid, browseAway, enter, assertRoot] of ENTRIES) {
    // ============================================================== M1: one board, displayed, where it was
    for (const [label, leave, , keepsNothing] of [...HIDDEN, CLOSED, CLOSED_IN_SPLIT].map((row) => [...row.slice(0, 3), row === CLOSED || row === CLOSED_IN_SPLIT])) {
      caseTest('TES-01', session + ', the board ' + label, 'M1 ST (' + session + '; the board ' + label + '): on each of ' + TCP.rounds.length + ' entries, the owner putting it back there before each, the session holds exactly one board, displayed' + (keepsNothing ? '' : ' in the pane it had') + ' and at its root', async (c) => {
        const s = await onDsh(c, sid)
        for (const round of TCP.rounds) {
          if (round === TCP.rounds[0]) await browseAway(s)
          await moved(s, (o) => leave(o, sid))
          const where = keepsNothing ? null : whereIs(s, sid)
          await enter(s)
          assertOneBoard(s, sid, where, 'entry ' + round)
          assertRoot(s, 'entry ' + round)
          if (label.includes('split')) break // A split column cannot be split again: one entry, then the repeat below.
        }
        await enter(s)
        assertOneBoard(s, sid, null, 'entered once more')
        assertClean(s.tab, label)
      })
    }
    // ============================================================== M1b: displayed already
    for (const [label, leave] of SHOWN) {
      caseTest('TES-02', session + ', the board ' + label, 'M1b ST (' + session + '; the board displayed ' + label + ' and browsed away from its root): two entries change nothing in the column, open nothing and flash nothing; the board is at its root', async (c) => {
        const s = await onDsh(c, sid)
        await browseAway(s)
        await moved(s, (o) => leave(o, sid))
        const [before, where] = [quiet(s, sid), whereIs(s, sid)]
        for (const entry of ['first entry', 'second entry']) {
          await enter(s)
          assertOneBoard(s, sid, where, entry)
          assert.deepEqual(quiet(s, sid), before, entry + ': the column, the opens and the flashes are as before')
          assertRoot(s, entry)
        }
        assertClean(s.tab, label)
      })
    }
  }

  caseTest('TES-03', 'an earlier page\'s layout', 'M1/M1b EP (the page reloaded: DSH restores the saved column, no board body is mounted yet): the board left in the visible half of a split is still the one board, and nothing flashes; left in a collapsed column, or behind another page of the non-active half, it is displayed where it was', async (c) => {
    for (const [label, leave, displayed] of [SHOWN[1], ...HIDDEN.slice(1)]) {
      const storage = savedLayouts()
      const first = await onDsh(c, D, { storage })
      await moved(first, (o) => leave(o, D))
      const where = whereIs(first, D)
      const s = await scene(c, { onScreen: D, kept: true, sidebar: dshSidebar({ storage }) })
      assertOneBoard(s, D, where, label + ', reloaded')
      if (displayed) assert.equal(s.sidebar.flashes(D), 0, label + ', reloaded: no flash')
      assertClean(s.tab, label)
    }
  })

  // ================================================================ the sidebar's archived list, main on screen already
  for (const [label, leave] of [['displayed', () => {}], ['closed', (o) => { o.close(M) }]]) {
    caseTest('TES-08', 'the board ' + label, 'EP (main on screen, its board ' + label + '): the sidebar asks for an archived Project: main holds exactly one board, displayed, at that Project\'s archived page; Unarchive posts project/unarchive for it', async (c) => {
      const s = await onDsh(c, M)
      await moved(s, leave)
      await s.tab.openProject(shelf.id)
      assertOneBoard(s, M, null, 'asked')
      assertArchivedPage(s, shelf, 'asked')
      s.tab.answer(TBUI.route.unarchive, () => okJson({ projectId: shelf.id, sessions: [] }))
      await s.tab.press(findControls(s.tab, PATTERN.unarchive)[0], 'Unarchive project')
      assert.deepEqual(callsTo(s.tab, TBUI.route.unarchive).map(callShape), [{ method: 'POST', path: TBUI.route.unarchive, body: { projectId: shelf.id } }], 'one unarchive')
      assertClean(s.tab, label)
    })
  }

  // ================================================================ the sidebar's main row
  caseTest('TES-10', 'openRoot', 'ST (main\'s board at an archived Project\'s page): openRoot for main, asked from another session or with main on screen, puts the board back at its top, Default Project; with the board closed by the owner it opens none', async (c) => {
    const s = await onDsh(c, M)
    const openRoot = async () => { s.tab.world.root.get(TASKBOARD.service).openRoot({ sessionId: M }); await s.tab.settle() }
    await askMain(s, shelf)
    await openRoot()
    assertHome(s, 'main on screen')
    await askMain(s, shelf)
    await visit(s, notes.projectSessionId)
    await openRoot()
    await visit(s, M)
    assertHome(s, 'asked from notes\' session')
    await moved(s, (o) => o.close(M))
    await openRoot()
    assert.deepEqual(s.sidebar.boards(M), [], 'the closed board stays closed')
    assertClean(s.tab, 'openRoot')
  })

  // ================================================================ a Project without a running session
  const bare = tbuiProject('p_tes_bare', 'Bare bay', { legacy: true })
  /** [what the Project is, the Project, the action its page offers]. */
  const SESSIONLESS = [['never had a session', bare, 'start-with-brief'], ['failed to start', failBay, TCP.action.retryStart]]
  for (const [label, project, start] of SESSIONLESS) {
    caseTest('TES-09', label, 'EP (a Project that ' + label + '; asked for while main is on screen, and from another session): main\'s board shows its page, with ' + start + ', and Delete project in its menu', async (c) => {
      const s = await onDsh(c, M, { frame: frameOf(1, { projects: [bare] }) })
      for (const [from, ask] of [['main', () => s.tab.openProject(project.id)], ['another session', () => askMain(s, project)]]) {
        await s.tab.goHome()
        await ask()
        assertOneBoard(s, M, null, 'from ' + from)
        assertPlace(s, { board: project.name, open: [] }, 'from ' + from)
        assert.deepEqual(s.tab.action(start).map(isDisabled), [false], from + ': ' + start)
        await s.tab.press(s.tab.action('more-project')[0], 'More project actions')
        assert.equal(s.tab.action('delete-project').length, 1, from + ': Delete project')
      }
      assertClean(s.tab, label)
    })
  }

  // ================================================================ M1: the header checklist
  for (const [session, sid] of ENTRIES) {
    for (const [label, leave] of [...LEFT, CLOSED, CLOSED_IN_SPLIT]) {
      const gone = label.startsWith(CLOSED[0])
      caseTest('TES-04', session + ', the board ' + label, 'M1 EP (' + session + ' on screen, the board ' + label + '): the header checklist pressed twice leaves exactly one board, displayed' + (gone ? '' : ' in the pane it had'), async (c) => {
        const s = await onDsh(c, sid)
        await moved(s, (o) => leave(o, sid))
        const where = gone ? null : whereIs(s, sid)
        for (const press of ['first press', 'second press']) {
          await s.tab.press(s.headers.get(sid).buttons()[0], 'the header checklist')
          assertOneBoard(s, sid, where, press)
        }
        assertClean(s.tab, label)
      })
    }
  }

  // ================================================================ M1: a host without tabsIn (it is not in ISidebarRight)
  for (const [label, leave] of [LEFT[0], LEFT[6], CLOSED]) {
    caseTest('TES-05', 'the board ' + label, 'M1 EP (sidebarRight without tabsIn, the board ' + label + '): the entry still leaves the session\'s board displayed at docs; no page error', async (c) => {
      const s = await onDsh(c, D, { tabsIn: false })
      assert.equal(s.sidebar.service.tabsIn, undefined, 'the host offers no tabsIn')
      await openLibrary(s)
      await moved(s, (o) => leave(o, D))
      await visit(s, notes.projectSessionId)
      await visit(s, D)
      assertOneBoard(s, D, null, 'entered')
      assertPlace(s, rootOf(docs), 'entered')
      assertClean(s.tab, label)
    })
  }

  // ================================================================ M1c: the board's data comes after the entry
  /** docs' session entered with its column `arrange`d and no board data on the page yet. */
  async function enteredWithoutData(c, arrange) {
    const s = await onDsh(c, D, { deliver: false })
    await moved(s, arrange)
    await visit(s, notes.projectSessionId)
    await visit(s, D)
    return s
  }
  const EXPANDED = [
    ['another page in front', (o) => { o.openOther() }],
    ['the board in front', (o) => { o.open() }],
  ]
  for (const [label, arrange] of EXPANDED) {
    caseTest('TES-06', 'collapsed while waiting, ' + label, 'M1c ST (the column expanded on arrival, ' + label + '): the owner collapses it before the first board data: the data leaves it collapsed, and later data too; the next entry displays the board', async (c) => {
      const s = await enteredWithoutData(c, arrange)
      assert.equal(s.sidebar.expanded(D), true, 'expanded on arrival')
      await moved(s, (o) => o.collapse())
      for (const revision of [1, 2]) {
        await s.tab.deliver(frameOf(revision))
        assert.equal(s.sidebar.expanded(D), false, 'data ' + revision + ' leaves the column collapsed')
      }
      await visit(s, notes.projectSessionId)
      await visit(s, D)
      assertOneBoard(s, D, null, 'the next entry')
      assertClean(s.tab, label)
    })
  }
  for (const [label, arrange] of [...EXPANDED, ['collapsed, another page in it', (o) => { o.openOther(); o.collapse() }], ['collapsed, never opened', () => {}]]) {
    caseTest('TES-07', 'untouched while waiting, ' + label, 'M1c EP (the column on arrival: ' + label + '; not touched since): the first board data displays the session\'s one board; later data opens nothing more', async (c) => {
      const s = await enteredWithoutData(c, arrange)
      await s.tab.deliver(frameOf(1))
      assertOneBoard(s, D, null, 'the first data')
      const before = quiet(s, D)
      await s.tab.deliver(frameOf(2))
      assert.deepEqual(quiet(s, D), before, 'later data changes nothing in the column')
      assertClean(s.tab, label)
    })
  }
}

registerEntrySidebar()
