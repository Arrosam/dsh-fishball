// The open board tab's label follows DSH's language, written from the requirements and DSH's contract alone
// (dsh-client-ui-sidebar-right contract/slots.d.ts: a chip, or a floating panel's header, shows the type's entry in the keyed
// seat sidebar.right.pane.tab.title, else the title captured when the tab was opened). The tab is neither reopened nor
// remounted for it. DSH's controller, layout store, tab registry and tab information are the served client of the DSH under
// test (view/dsh-sidebar.mjs). EP / BVA / DT / ST.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIXTURE, HOME, Q, TASKBOARD, V3 } from './view/constants.mjs'
import { task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { tbuiProject } from './view/tbui-page.mjs'
import { inputValue, show, truthy } from './view/tbui-readers.mjs'
import { pulseOf, sectionToggle, tileIds } from './view/board-readers.mjs'
import { TAB_SEAT, dshSidebar, savedLayouts } from './view/dsh-sidebar.mjs'
import { DONE, LIBRARY, TCP, api, assertClean, browse, docs, draftField, frameOf, heading, scene, startDraft, visit } from './view/project-sessions.mjs'

/** The package's own name of the tab (its dictionary's `title`), by language. */
const TITLE = Object.freeze({ en: 'Task board', zh: '任务板' })
/** Each language opened under, then switched to: the other, the same again, back, and the other once more. */
const SWITCHES = Object.freeze({ en: Object.freeze(['zh', 'zh', 'en', 'zh']), zh: Object.freeze(['en', 'en', 'zh', 'en']) })
const OTHER = Object.freeze({ en: 'zh', zh: 'en' })
const LANGS = Object.freeze(Object.keys(TITLE))
const [MAIN, PROJECT, FOREIGN] = [FIXTURE.manager, docs.projectSessionId, TCP.sid.foreign]
const SESSIONS = Object.freeze([['main', MAIN], ['a Project session', PROJECT], ['a session that is not Fishball\'s', FOREIGN]])
/** A root whose only task is done, for Home's Show completed. */
const past = tbuiProject('p_ttl_past', 'Past pier')
const FRAME = () => frameOf(1, { procedures: [LIBRARY], projects: [past], more: [DONE, task(5, { project: past, status: V3.closed[0] })] })

// ------------------------------------------------------------------------------- steps and readers
/** Session `sid` comes on screen with one board in its column and its tab titles drawn. */
async function enter(s, sid) {
  await visit(s, sid)
  if (s.sidebar.boards(sid).length === 0) s.sidebar.owner.open()
  s.sidebar.strip(s.tab, sid)
  await s.tab.settle()
}
async function opened(c, sid, { lang = 'en', storage, ...options } = {}) {
  const s = await scene(c, { onScreen: sid, kept: true, lang, frame: FRAME(), sidebar: dshSidebar({ storage }), ...options })
  await enter(s, sid)
  return s
}
async function switchTo(s, lang) { s.tab.world.setLang(lang); await s.tab.settle() }
async function moved(s, move) { move(s.sidebar.owner); await s.tab.settle() }
/** Every board of session `sid` is labelled with exactly the plain title of `lang`: one text, no icon, no element. */
function assertLabel(s, sid, lang, label) {
  const titles = s.sidebar.titles(s.tab, sid)
  const boards = s.sidebar.boards(sid)
  assert.ok(boards.length > 0, label + ': an open board tab')
  for (const { id } of boards) assert.deepEqual(titles.get(id), [TITLE[lang]], label + ': the tab\'s label in ' + lang + ' is ' + show(titles.get(id)) + ', expected ' + show([TITLE[lang]]))
}
/** What a language switch must leave alone: the column (tabs, panes, hosts), the opens each tab had, the flashes and the tabs' lifetimes. */
const column = (s, sid) => ({ layout: s.sidebar.layoutOf(sid), opens: s.sidebar.opens(sid), flashes: s.sidebar.flashes(sid), lifetimes: s.sidebar.lifetimes(sid) })
/** Switch through `langs`: the label follows each one, in the untouched column. */
async function assertFollows(s, sid, langs, label) {
  const before = column(s, sid)
  for (const lang of langs) {
    await switchTo(s, lang)
    assertLabel(s, sid, lang, label + ', switched to ' + lang)
    assert.deepEqual(column(s, sid), before, label + ', switched to ' + lang + ': the tab is the same, not opened again')
  }
  assertClean(s.tab, label)
}

export function registerTabLabelLanguage() {
  // ================================================================ the label follows, whichever language it was opened under
  for (const [session, sid] of SESSIONS) {
    for (const lang of LANGS) {
      caseTest('TTL-ST-01', session + ', opened in ' + lang, 'ST (' + session + '): the board tab opened under ' + lang + ' is labelled "' + TITLE[lang] + '"; switching ' + [lang, ...SWITCHES[lang]].join(' → ') + ' updates the label at once to exactly "' + TITLE.en + '" / "' + TITLE.zh + '"; same tab, no open, no flash, its navigation revision unchanged', async (c) => {
        const s = await opened(c, sid, { lang })
        assertLabel(s, sid, lang, 'opened')
        await assertFollows(s, sid, SWITCHES[lang], session)
      })
    }
  }
  caseTest('TTL-ST-02', 'before the board\'s data', 'ST: a tab opened before any board data is labelled in the language, follows a switch, and the first data leaves the label', async (c) => {
    const s = await opened(c, MAIN, { deliver: false })
    await assertFollows(s, MAIN, SWITCHES.en, 'no data yet')
    await s.tab.deliver(FRAME())
    assertLabel(s, MAIN, SWITCHES.en.at(-1), 'the first data')
  })

  // ================================================================ the body keeps its state
  const completed = (s) => s.tab.action(V3.action.toggleCompleted)[0]
  const section = (s) => sectionToggle(s.tab, DONE.status)
  /** [what the owner did, session, the act, its state as language-free data, that state]. */
  const STATES = [
    ['Home\'s Show completed pressed', MAIN, (s) => s.tab.press(completed(s), 'Show completed'), (s) => [truthy(completed(s)?.props[V3.hook.pressed]), tileIds(s.tab).includes(past.id)], [true, true]],
    ['Home\'s listed status', MAIN, (s) => s.tab.press(pulseOf(s.tab, Q.open[0]), 'the numeral'), (s) => [truthy(pulseOf(s.tab, Q.open[0])?.props[HOME.hook.pressed]), s.tab.byAttr(HOME.hook.zone, HOME.zone.filter).length], [true, 1]],
    ['a place browsed to', PROJECT, (s) => browse(s, api), (s) => heading(s.tab), api.name],
    ['an opened section', PROJECT, (s) => s.tab.press(section(s), 'the Done section'), (s) => truthy(section(s)?.props[V3.hook.expanded]), true],
    ['a half-typed procedure name', PROJECT, startDraft, (s) => inputValue(draftField(s)), TCP.draftName],
  ]
  for (const [label, sid, act, read, expected] of STATES) {
    caseTest('TTL-ST-03', label, 'ST (' + label + '): en → zh → en: the label follows and the body, not remounted, keeps it', async (c) => {
      const s = await opened(c, sid)
      await act(s)
      assert.deepEqual(read(s), expected, 'as the owner left it')
      for (const lang of [OTHER.en, OTHER.zh]) {
        await assertFollows(s, sid, [lang], label)
        assert.deepEqual(read(s), expected, 'kept after the switch to ' + lang)
      }
    })
  }

  // ================================================================ where the tab is (EP over DSH's layouts), beside another page
  const PLACES = [
    ['behind another page', (o) => { o.openOther() }],
    ['in the non-active half of a split', (o) => { o.split(PROJECT) }],
    ['floating, the column expanded', (o) => { o.openOther(); o.float(PROJECT) }],
    ['floating, the column collapsed', (o) => { o.openOther(); o.float(PROJECT); o.collapse() }],
    ['in a collapsed column', (o) => { o.openOther(); o.collapse() }],
  ]
  for (const [label, move] of PLACES) {
    caseTest('TTL-EP-01', label, 'EP (the board ' + label + '): the label follows en → zh → en there; the other page\'s title stays the text DSH captured', async (c) => {
      const s = await opened(c, PROJECT)
      await moved(s, move)
      const other = Object.values(s.sidebar.layoutOf(PROJECT).tabs).find((tab) => tab.kind === TAB_SEAT.other)
      const others = () => s.sidebar.titles(s.tab, PROJECT).get(other.id)
      assert.deepEqual(others(), [other.title], 'the other page\'s title')
      for (const lang of [OTHER.en, OTHER.zh]) {
        await assertFollows(s, PROJECT, [lang], label)
        assert.deepEqual(others(), [other.title], 'the other page\'s title after the switch to ' + lang)
      }
    })
  }
  caseTest('TTL-BVA-01', 'two boards in one session', 'BVA (2 board tabs, one per half of a split): both labels follow', async (c) => {
    const s = await opened(c, PROJECT)
    await moved(s, (o) => o.split(PROJECT))
    await moved(s, (o) => o.open())
    assert.equal(s.sidebar.boards(PROJECT).length, 2, 'two board tabs')
    await assertFollows(s, PROJECT, SWITCHES.en, 'two boards')
  })
  caseTest('TTL-EP-02', 'several sessions', 'EP/ST (the board open in main, in a Project session, floating, and in a foreign session): a switch in one session updates the labels of all, on screen or not; each is still right when its session comes back, and after the switch back', async (c) => {
    const s = await opened(c, MAIN)
    await enter(s, PROJECT)
    await moved(s, (o) => o.float(PROJECT))
    await enter(s, FOREIGN)
    for (const [there, lang] of [[FOREIGN, OTHER.en], [MAIN, OTHER.zh]]) {
      await visit(s, there)
      await switchTo(s, lang)
      for (const [session, sid] of SESSIONS) assertLabel(s, sid, lang, session + ', switched elsewhere')
      for (const [session, sid] of SESSIONS) { await visit(s, sid); assertLabel(s, sid, lang, session + ', on screen again') }
    }
    assertClean(s.tab, 'several sessions')
  })

  // ================================================================ a restored tab
  for (const [session, sid] of SESSIONS.slice(0, 2)) {
    for (const before of LANGS) {
      const now = OTHER[before]
      caseTest('TTL-DT-01', session + ', ' + before + ' → ' + now, 'DT (' + session + ', the tab opened under ' + before + ', the page reloaded under ' + now + '): the saved tab, whose captured title is "' + TITLE[before] + '", is labelled "' + TITLE[now] + '" and follows later switches', async (c) => {
        const storage = savedLayouts()
        const [saved] = (await opened(c, sid, { lang: before, storage })).sidebar.boards(sid)
        const s = await opened(c, sid, { lang: now, storage })
        const [{ id, title }, ...more] = s.sidebar.boards(sid)
        assert.deepEqual([id, title, more.length], [saved.id, TITLE[before], 0], 'the restored tab with its captured title')
        assertLabel(s, sid, now, 'restored')
        await assertFollows(s, sid, SWITCHES[now], 'restored')
      })
    }
  }

  // ================================================================ the registration
  const keys = (s, slot) => s.tab.world.entries(slot).map((entry) => entry.options.key)
  caseTest('TTL-EP-03', 'its key', 'EP: the board registers one title, under the key of its body, which is its tab definition\'s id; none for another tab type', async (c) => {
    const s = await opened(c, MAIN)
    const expected = [s.sidebar.tabs.get(TASKBOARD.moduleId).id]
    assert.deepEqual(keys(s, TAB_SEAT.title), expected, 'the ' + TAB_SEAT.title + ' entries are ' + show(keys(s, TAB_SEAT.title)) + ', expected ' + show(expected))
    assert.deepEqual(keys(s, TAB_SEAT.title), keys(s, TAB_SEAT.body), 'the same key as the body')
  })
  caseTest('TTL-ST-04', 'the plugin unloaded', 'ST: with the plugin disposed its title entry is gone, as its body and header entries are', async (c) => {
    const s = await opened(c, MAIN)
    const left = () => [TAB_SEAT.title, TAB_SEAT.body, TBUI.header.slot].map((slot) => s.tab.world.entries(slot).length)
    assert.deepEqual(left(), [1, 1, 1], 'title, body and header entries while loaded: ' + show(left()) + ', expected one of each')
    // DSH takes the page off with its plugin; the shim's roots are taken off by hand.
    for (const root of s.tab.world.shim.roots()) s.tab.world.shim.unmountRoot(root)
    for (const { fiber } of s.tab.world.plugins) await fiber.dispose()
    await s.tab.settle()
    assert.deepEqual(left(), [0, 0, 0], 'none once disposed')
  })
}

registerTabLabelLanguage()
