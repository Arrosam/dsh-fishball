// A Project session's board (taskboard-child-persistence, task t_e9a1064b, Scheme B), written from the owner-approved
// requirements alone (black-box over the rendered Task board tab, its conversation-header checklist entry and DSH's
// right-sidebar controller double): every entry into a Project session opens its board once (A1-A9), which offers no
// session button of its own Project (B), and every entry shows the session's board at its root although DSH keeps a
// visited tab body mounted while its session is off screen (D: R1-R8, `scene` with `kept`). EP / BVA / DT / ST.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep } from 'fishball-test-helpers/wait'
import { FIXTURE, HARNESS, V3 } from './view/constants.mjs'
import { mountHeaderEntry, patchedFrame, tbuiProject } from './view/tbui-page.mjs'
import { show, truthy } from './view/tbui-readers.mjs'
import { onHome, sectionToggle } from './view/board-readers.mjs'
import { TCP, release, docs, api, notes, shelf, startBay, frameOf, DONE, LIBRARY, scene, arrive, visit, enterBy, libraryRow, openLibrary, inBoardBack, draftField, startDraft, assertHome, askMain, assertArchivedPage, heading, opensOf, assertOpens, assertClean, placeOf, rootOf, placedAt, assertPlace, declared, LINE, ONE_LINE, PLAIN, holding, titleLine, titleGap } from './view/project-sessions.mjs'
import { cascadeOf } from './view/css-cascade.mjs'

export function registerTaskboardChildPersistence() {
  // ================================================================ A1 / A4 / A5: an entry by session kind
  const KINDS = [
    ['root Project (release)', release.projectSessionId, 1, 1],
    ['non-root Project (api, grandchild of release)', api.projectSessionId, 1, 1],
    ['Project whose parent is Default (notes)', notes.projectSessionId, 1, 1],
    ['a starting Project\'s session', startBay.projectSessionId, 1, 1],
    ['main (managerSessionId)', FIXTURE.manager, 0, 1],
    ['a foreign session', TCP.sid.foreign, 0, 0],
  ]
  for (const order of ['screen-first', 'mount-first']) {
    for (const [label, sid, opens, buttons] of KINDS) {
      caseTest('TCP-01', label + ' (' + order + ')', 'A1/A4/A5 DT (' + label + ', ' + order + '): with the board loaded and nothing on screen, the session comes on screen: openTab(' + TCP.kind + ') is called ' + opens + ' time(s) and nothing else; its header entry draws ' + buttons + ' checklist button(s)', async (c) => {
        const s = await scene(c)
        assertOpens(s, 0, 'nothing on screen')
        await arrive(s, sid, order)
        assertOpens(s, opens, label)
        assert.equal(s.header.buttons().length, buttons, 'header checklist buttons')
        if (buttons === 0) assert.equal(s.tab.byAttr(TCP.hook.foreign).length, 1, 'the foreign note in the tab')
        assertClean(s.tab, label)
      })
    }
  }

  // ================================================================ A2: at most one open per entry
  caseTest('TCP-02', 'staying in the session never re-opens', 'A2 ST on api\'s session after its entry opened the board once: new board frames, the tab body unmounted (column collapsed) and mounted again, the header entry remounted, a mounted notification with the same session and a repeated switch to the same session call openTab no more (still 1)', async (c) => {
    const s = await scene(c, { onScreen: api.projectSessionId })
    assertOpens(s, 1, 'entry')
    await s.tab.deliver(patchedFrame(s.tab, release.id, { running: false }, 2))
    await s.tab.deliver(patchedFrame(s.tab, api.id, { name: 'api' }, 3))
    assertOpens(s, 1, 'new frames')
    await s.tab.unmount()
    await s.tab.remount(api.projectSessionId)
    assertOpens(s, 1, 'tab body collapsed and expanded')
    s.header.unmount()
    s.header = mountHeaderEntry(s.tab, api.projectSessionId)
    await s.tab.settle()
    assertOpens(s, 1, 'header remounted')
    s.sidebar.ping()
    s.sidebar.show(api.projectSessionId)
    await s.tab.settle()
    assertOpens(s, 1, 'same-session notifications')
    assert.equal(heading(s.tab), api.name, 'still api\'s board')
    assertClean(s.tab, 'staying')
  })

  // ================================================================ A3 / A4 / A8: leaving and coming back
  caseTest('TCP-03', 'each new entry opens again; one board re-rooted', 'A3/A4/A8 ST: api → main → api → docs → api → foreign → api → nothing on screen → api: each Project entry adds one openTab (1, 1, 2, 3, 4, 4, 5, 5, 6), main and the foreign session add none; the one tab body shows api\'s board on api, docs\' on docs, Home on main and the foreign note elsewhere; every sidebar call is openTab(' + TCP.kind + ')', async (c) => {
    const s = await scene(c)
    const steps = [
      [api.projectSessionId, 1, () => assert.equal(heading(s.tab), api.name, 'api\'s board')],
      [FIXTURE.manager, 1, () => assert.ok(onHome(s.tab), 'main shows Home')],
      [api.projectSessionId, 2, () => assert.equal(heading(s.tab), api.name, 'api\'s board again')],
      [docs.projectSessionId, 3, () => assert.equal(heading(s.tab), docs.name, 'docs\' board')],
      [api.projectSessionId, 4, () => assert.equal(heading(s.tab), api.name, 'api\'s board after docs')],
      [TCP.sid.foreign, 4, () => assert.equal(s.tab.byAttr(TCP.hook.foreign).length, 1, 'the foreign note')],
      [api.projectSessionId, 5, () => assert.equal(heading(s.tab), api.name, 'api after the foreign session')],
      [undefined, 5, () => {}],
      [api.projectSessionId, 6, () => assert.equal(heading(s.tab), api.name, 'api after nothing on screen')],
    ]
    for (const [sid, opens, check] of steps) {
      if (sid === undefined) { s.header?.unmount(); s.header = null; s.sidebar.show(undefined); await s.tab.settle() } else await arrive(s, sid)
      assertOpens(s, opens, 'on ' + String(sid))
      check()
    }
    assertClean(s.tab, 'switching')
  })

  // ================================================================ A6: the board arrives after the session
  for (const [label, sid] of [['root Project', release.projectSessionId], ['non-root Project', api.projectSessionId]]) {
    caseTest('TCP-04', label, 'A6 ST (' + label + '): the session is on screen (tab body and header mounted) before any board frame: no openTab; the first frame opens it once; later frames do not open again', async (c) => {
      const s = await scene(c, { onScreen: sid, deliver: false })
      assertOpens(s, 0, 'before the board')
      await s.tab.deliver(frameOf(1))
      assertOpens(s, 1, 'the board arrived')
      await s.tab.deliver(frameOf(2))
      await s.tab.deliver(frameOf(3))
      assertOpens(s, 1, 'later frames')
    })
  }

  // ================================================================ A7: the header checklist re-opens in place
  for (const [label, sid, entryOpens] of [['api\'s Project session', api.projectSessionId, 1], ['main', FIXTURE.manager, 0]]) {
    caseTest('TCP-05', label, 'A7 EP (' + label + '): after the entry (' + entryOpens + ' auto-open), each press of the header checklist button calls openTab(' + TCP.kind + ') once more and nothing else', async (c) => {
      const s = await scene(c, { onScreen: sid })
      assertOpens(s, entryOpens, 'entry')
      const [checklist] = s.header.buttons()
      assert.ok(checklist, 'the checklist button')
      await s.tab.press(checklist, 'checklist')
      assertOpens(s, entryOpens + 1, 'first press')
      await s.tab.press(s.header.buttons()[0], 'checklist again')
      assertOpens(s, entryOpens + 2, 'second press')
    })
  }

  // ================================================================ A9: DSH without `mounted`
  caseTest('TCP-06', 'no mounted observable', 'A9: a sidebarRight without `mounted`: arriving on api\'s and release\'s Project sessions, frames and remounts call no openTab and throw nothing; the header checklist still opens the board when pressed', async (c) => {
    const s = await scene(c, { onScreen: api.projectSessionId, mounted: false })
    await s.tab.deliver(frameOf(2))
    await arrive(s, release.projectSessionId)
    await arrive(s, api.projectSessionId)
    assertOpens(s, 0, 'no auto-open')
    assert.equal(heading(s.tab), api.name, 'api\'s board still drawn')
    assertClean(s.tab, 'without mounted')
    await s.tab.press(s.header.buttons()[0], 'checklist')
    assertOpens(s, 1, 'the checklist still opens')
  })

  // ================================================================ B: Open Project session only where the board is another's
  caseTest('TCP-12', 'Open Project session on main alone', 'B EP: a root Project\'s, a sub-Project\'s and a sub-sub-Project\'s own board offers no Open Project session; on main, Home has none, and the docs and api places do', async (c) => {
    const s = await scene(c, { onScreen: release.projectSessionId })
    for (const p of [release, docs, api]) { await arrive(s, p.projectSessionId); assertPlace(s, rootOf(p), p.name + '\'s session') }
    await arrive(s, FIXTURE.manager)
    assertHome(s, 'main')
    assert.deepEqual(opensOf(s.tab), [], 'none on Home')
    for (const p of [docs, api]) { await s.tab.openProject(p.id); assertPlace(s, placedAt(p), p.name + '\'s place on main') }
  })

  // ================================================================ D (R1-R8): an entry shows the board at its root, under keepMounted
  // R1: the ways into a session whose board was left at another screen (EP). Each row ends with docs' session on screen.
  const D = docs.projectSessionId
  const withLibrary = (more = {}) => ({ kept: true, frame: frameOf(1, { procedures: [LIBRARY] }), ...more })
  const sidebarFrom = (sid) => async (s) => { await visit(s, sid); await visit(s, D) }
  const ROUTES = [
    ['Open Project session on main\'s board', async (s) => { await visit(s, FIXTURE.manager); await s.tab.openProject(docs.id); await enterBy(s, opensOf(s.tab)[0], docs, 'Open Project session') }],
    ['the sidebar, from another Project\'s session', sidebarFrom(notes.projectSessionId)],
    ['the sidebar, from a foreign session', sidebarFrom(TCP.sid.foreign)],
    ['the sidebar, after no session was on screen', async (s) => { s.sidebar.show(undefined); await s.tab.settle(); await visit(s, D) }],
    ['the sidebar, its column collapsed meanwhile', async (s) => { s.sidebar.collapse(D); await sidebarFrom(FIXTURE.manager)(s) }],
  ]
  for (const [label, enter] of ROUTES) {
    caseTest('TCP-32', label, 'R1 EP (' + label + '): docs\' board left at the procedure library, then docs\' session entered by ' + label + ': its board is at docs', async (c) => {
      const s = await scene(c, withLibrary({ onScreen: D }))
      await openLibrary(s)
      await enter(s)
      assertPlace(s, rootOf(docs), 'entered by ' + label)
      assert.equal(libraryRow(s), undefined, 'not the library')
      assertClean(s.tab, label)
    })
  }

  // R4: where main's board was left (EP: Home itself, a Project's place, a screen of Home).
  const MAIN_AT = [
    ['Home', async () => {}],
    ['api\'s place', (s) => s.tab.openProject(api.id)],
    ['the procedure library', openLibrary],
  ]
  for (const [label, leave] of MAIN_AT) {
    caseTest('TCP-34', 'main left at ' + label, 'ST (main\'s board left at ' + label + '): from notes\' session the sidebar asks for an archived Project: main comes on screen with its board at that Project\'s archived page, with Unarchive; the same again the second time; a plain entry into main then leaves the board there', async (c) => {
      const s = await scene(c, withLibrary({ onScreen: FIXTURE.manager }))
      for (const time of ['first', 'second']) {
        if (time === 'second') await s.tab.goHome()
        await leave(s)
        await askMain(s, shelf)
        assertArchivedPage(s, shelf, time + ' time')
      }
      await visit(s, notes.projectSessionId)
      await visit(s, FIXTURE.manager)
      assertArchivedPage(s, shelf, 'entered plainly')
      assertClean(s.tab, label)
    })
  }

  // R5: what is not an entry (EP), on docs' board at its library after a second entry.
  const collapse = async (s) => { s.sidebar.collapse(D); await visit(s, D) }
  const checklist = (s) => s.tab.press(s.headers.get(D).buttons()[0], 'the header checklist')
  const NOT_ENTRIES = [
    ['the header checklist pressed', checklist],
    ['the column collapsed and reopened by the checklist', async (s) => { await collapse(s); await checklist(s); await s.tab.settle() }],
    ['live board updates', async (s) => { await s.tab.deliver(patchedFrame(s.tab, release.id, { running: false })); await s.tab.deliver(patchedFrame(s.tab, docs.id, { running: true })) }],
    ['the on-screen session announced again', async (s) => { s.sidebar.ping(); await s.tab.settle() }],
  ]
  for (const [label, act] of NOT_ENTRIES) {
    caseTest('TCP-35', label, 'R5 EP (' + label + '): docs\' session entered a second time, its procedure library then opened: ' + label + ' leaves the board there', async (c) => {
      const s = await scene(c, withLibrary({ onScreen: D }))
      await sidebarFrom(FIXTURE.manager)(s)
      await openLibrary(s)
      await act(s)
      assert.ok(libraryRow(s), label + ': still the library, not ' + show(placeOf(s.tab)))
      assertClean(s.tab, label)
    })
  }

  // R6: an entry that puts a board back to its root, and one that finds it there (EP).
  for (const [label, leave] of [['the library', openLibrary], ['docs', async () => {}]]) {
    caseTest('TCP-36', 'docs\' board left at ' + label, 'R6 ST (docs\' board left at ' + label + '): the conversation composer has the keyboard focus while the session comes on screen: the board is at its root and the composer still has the focus', async (c) => {
      const s = await scene(c, withLibrary({ onScreen: D, dom: true }))
      await leave(s)
      await visit(s, api.projectSessionId)
      const composer = s.tab.world.dom.createElement('textarea')
      s.tab.world.dom.body.append(composer)
      composer.focus()
      await visit(s, D)
      // A focus move may wait for an animation frame.
      await sleep(HARNESS.frameMs * 2)
      await s.tab.settle()
      assertPlace(s, rootOf(docs), 'entered')
      assert.ok(s.tab.activeElement() === composer, 'the composer keeps the focus; focused now: ' + s.tab.activeElement()?.localName + ' ' + show(Object.fromEntries(s.tab.activeElement()?.attributes ?? [])))
    })
  }

  caseTest('TCP-37', 'the disclosures at root are kept', 'R7 ST: docs\' board at docs, its Done section opened and its In progress section closed by the owner (each the opposite of how the board draws it at first); release\'s session, then docs\' again: still at docs, both sections as the owner left them', async (c) => {
    const s = await scene(c, { onScreen: docs.projectSessionId, kept: true, frame: frameOf(1, { more: [DONE] }) })
    const sections = () => [DONE.status, V3.order[0]].map((status) => truthy(sectionToggle(s.tab, status)?.props[V3.hook.expanded]))
    assert.deepEqual(sections(), [false, true], 'as drawn at first: Done closed, In progress open')
    for (const status of [DONE.status, V3.order[0]]) await s.tab.press(sectionToggle(s.tab, status), status + ' section')
    assert.deepEqual(sections(), [true, false], 'as the owner set them')
    await visit(s, release.projectSessionId)
    await visit(s, docs.projectSessionId)
    assertPlace(s, rootOf(docs), 'docs\' session entered again')
    assert.deepEqual(sections(), [true, false], 'Done open and In progress closed after the entry')
    assertClean(s.tab, 'the disclosures')
  })

  caseTest('TCP-38', 'a half-typed draft', 'R8 ST: a half-typed procedure name is still in the open editor after docs\' session is left and entered again; the board\'s own Back out of the editor (and its library) then leads to the board at its root', async (c) => {
    const s = await scene(c, withLibrary({ onScreen: D }))
    await startDraft(s)
    await sidebarFrom(FIXTURE.manager)(s)
    assert.ok(draftField(s), 'the draft is still in the editor; the board shows ' + show(placeOf(s.tab)))
    await inBoardBack(s)
    if (libraryRow(s)) await inBoardBack(s)
    assertPlace(s, rootOf(docs), 'after leaving the editor')
    assertClean(s.tab, 'the draft')
  })

  // ================================================================ E: the title row, and what is under it
  const WIDTHS = [TCP.strip.wide[0], TCP.strip.narrow.at(-1)]
  caseTest('TCP-45', 'main\'s Home', 'L3 regression: main\'s Home keeps ' + TCP.strip.homeGapPx + ' px between its title row and what follows, on a wide and a narrow board', async (c) => {
    const s = await scene(c, { onScreen: FIXTURE.manager, kept: true })
    assert.ok(onHome(s.tab), 'main\'s Home')
    for (const width of WIDTHS) assert.equal(titleGap(s, width), TCP.strip.homeGapPx, width + ' px board')
  })

  // The title row by the Project's own name (BVA), on its own session and on main's board. What fits in a row, at real widths:
  // taskboard-strip-layout.test.mjs.
  for (const [label, name] of Object.entries(TCP.names)) {
    const own = tbuiProject('p_tcp_titled', name, { parent: release })
    caseTest('TCP-49', label, 'title row BVA (own name ' + label + '): on the Project\'s own session, as at its place on main\'s board, the title is the whole name on one line cut with an ellipsis, in a row that does not wrap, on a wide and a narrow board; the strip under it shows the whole name uncut', async (c) => {
      const s = await scene(c, { onScreen: own.projectSessionId, kept: true, frame: frameOf(1, { projects: [own] }) })
      for (const place of ['its own session', 'main\'s board']) {
        if (place !== 'its own session') { await visit(s, FIXTURE.manager); await s.tab.openProject(own.id) }
        for (const width of WIDTHS) {
          const inStrip = holding(s.tab.byAttr(TCP.strip.hook)[0], name)
          assert.ok(inStrip, place + ': the strip shows the whole name')
          assert.deepEqual(declared(cascadeOf(s.tab, width), inStrip, LINE), PLAIN, place + ', ' + width + ' px: the strip\'s name is not cut')
          assert.deepEqual(titleLine(s, width, name), { row: 'nowrap', line: ONE_LINE, canShrink: true }, place + ', ' + width + ' px')
        }
      }
    })
  }
  caseTest('TCP-51', 'main\'s Home', 'title row regression: main\'s Home title is not cut: it wraps as before', async (c) => {
    const s = await scene(c, { onScreen: FIXTURE.manager, kept: true })
    assert.ok(onHome(s.tab), 'main\'s Home')
    for (const width of WIDTHS) assert.deepEqual(titleLine(s, width, heading(s.tab)).line, PLAIN, width + ' px board')
  })
}

registerTaskboardChildPersistence()
