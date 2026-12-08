/**
 * Task Board v4 on the board tab (TBV4-*; docs/design/taskboard-v4/README.md "Owner's final answers (2026-12-09)", §7 UI
 * impact; contract §8): Home's four numerals, no To do anywhere, a Project's Watching section (fired first), the watching
 * card (eye Watch badge, Watching / Fired chip, watch line), a dropped watching card, and Send back's field hint.
 * The stacked bar without watching is status-bar-cases' (TBBAR-BVA-01). Test data: one Project, every open status.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AP, BOUND, HOME, HOOK, Q, SHARE, TASKBOARD, THEME, V3, V4 } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, inChromium, project, task, watchOf } from './page.mjs'
import { attrOn, hasClass, id, norm, openCompleted, ownBy, pulseCount, pulseOf, rowOf, show, tr } from './board-readers.mjs'

const POST = project('p_v4_post', 'Watch post')
const PROJECTS = [DEFAULT_PROJECT, POST]
const FIRED = Object.freeze({ state: V4.state.fired })
/** [task number, status, more]: every open status, two armed and two fired watching tasks (armed first in creation order), closed work and a dropped watching task. */
const ROWS = Object.freeze([
  [1, 'in_progress', {}],
  [2, 'blocked', { block: { id: 'k_fbtest_v4', reason: 'fbtest wait for the deadline', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' }, createdAt: 1 } }],
  [3, 'awaiting_review', { review: { id: 'r_fbtest_v4', whatToReview: 'fbtest check', howToVerify: 'fbtest compare', createdAt: 1 } }],
  [4, 'watching', { note: 'fbtest then follow up' }],
  [5, 'watching', { watch: watchOf(5, FIRED), note: 'fbtest then reply' }],
  [6, 'watching', {}],
  [7, 'watching', { watch: watchOf(7, FIRED) }],
  [8, 'done', {}],
  [9, 'dropped', {}],
  [10, 'dropped', { kind: V4.kind.watching }],
])
const [ARMED, FIRED_N, WORK, DROPPED_WATCHING] = [[4, 6], [5, 7], [1, 2, 3, 8, 9], 10]
const tasksOf = () => ROWS.map(([n, status, more]) => task(n, { project: POST, status, ...more }))
const OPEN = Object.freeze({ in_progress: 1, blocked: 1, awaiting_review: 1, watching: ARMED.length + FIRED_N.length })
const SECTIONS = Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'done', 'dropped'])

/** The tab on Home (open null) or on Watch post, with the fixture's one frame. */
async function at(c, open, lang = 'en') {
  const tab = await boardTab(c, { open, lang })
  await tab.deliver(board(tasksOf(), PROJECTS))
  return tab
}
const chipsOf = (row) => ownBy(row, V4.hook.chip).filter((n) => n.props[V4.hook.chip] !== undefined)
const badgesOf = (row) => findAll([row], (n) => hasClass(n, V4.badge.cls))
const watchLine = (row) => ownBy(row, V4.hook.watch)[0]
const iconsIn = (node) => findAll([node], (n) => n.tag === HOOK.svg).map((n) => n.props[STAND_IN.primitive])
/** Every data-* attribute value drawn equal to "todo" (a To do numeral, section, legend, segment, chip or row). */
const todoHooks = (tab) => tab.all().flatMap((n) => Object.entries(n.props ?? {}).filter(([k, v]) => k.startsWith('data-') && v === V4.todo.status).map(([k]) => n.tag + '[' + k + ']'))
const cardOrder = (tab, section) => tab.byAttr(Q.hook.task, undefined, tab.byAttr(V3.hook.section, section)).map((n) => n.props[Q.hook.task])

/** One watching card's badge and chip (lang): an eye Watch badge, one chip of `chip` reading its copy, and the row's status still watching. */
function assertWatchingCard(row, chip, lang, what) {
  assert.ok(row, what + ' is drawn')
  assert.equal(row.props[Q.hook.status], 'watching', what + ': its status stays watching')
  const badges = badgesOf(row)
  assert.equal(badges.length, 1, what + ': one .' + V4.badge.cls + ': ' + norm(textOf(row)))
  assert.deepEqual(iconsIn(badges[0]), [V4.badge.icon], what + ': the eye icon in the badge')
  if (lang === 'en') assert.equal(norm(textOf(badges[0])), V4.badge.text, what + ': the badge reads ' + V4.badge.text)
  const chips = chipsOf(row)
  assert.deepEqual(chips.map((n) => n.props[V4.hook.chip]), [chip], what + ': its chip ' + show(chips.map((n) => n.props)))
  assert.equal(norm(textOf(chips[0])), V4.chip[lang][chip], what + ': the chip copy')
}

export function registerV4Cases() {
  // ================================================================ Home: four numerals (EP over the open statuses, BVA watching 4)
  for (const lang of SHARE.langs) {
    caseTest('TBV4-H-01', 'pulse ' + lang, '(' + lang + ') Home\'s pulse is exactly four numerals in the order ' + HOME.pulse.join(', ') + ' counting ' + show(OPEN) + ' (armed and fired watching tasks, no closed one), each labelled "<status> (<n>)"; the Watching numeral lists the four open watching tasks across Projects', async (c) => {
      const tab = await at(c, null, lang)
      assert.deepEqual(tab.byAttr(HOME.hook.pulse).map((n) => n.props[HOME.hook.pulse]), HOME.pulse, 'the numerals in order, no other')
      assert.deepEqual(Object.fromEntries(HOME.pulse.map((s) => [s, pulseCount(tab, s)])), OPEN, 'their counts')
      for (const s of HOME.pulse) assert.equal(pulseOf(tab, s).props[HOOK.ariaLabel], SHARE.countLabel[lang](SHARE.title[lang][s], OPEN[s]), s + ': its label')
      await tab.press(pulseOf(tab, 'watching'), 'the Watching numeral')
      const listed = tab.byAttr(HOME.hook.row, undefined, tab.byAttr(HOME.hook.zone, HOME.zone.filter)).map((n) => n.props[HOME.hook.row])
      assert.deepEqual([...listed].sort(), [...ARMED, ...FIRED_N].map(id).sort(), 'the open watching tasks listed')
    })
  }
  // ================================================================ no To do anywhere (EP: Home, a Project page with every section open; en / zh)
  for (const lang of SHARE.langs) {
    for (const [where, open] of [['Home', null], ['Project page', POST.id]]) {
      caseTest('TBV4-EP-01', where + ' ' + lang, '(' + lang + ') ' + where + ': no "' + V4.todo[lang] + '" text and no data-* hook valued "todo" (numeral, section, legend, segment, chip, row), with every section open', async (c) => {
        const tab = await at(c, open, lang)
        if (open) await openCompleted(tab)
        assert.ok(!tab.text().includes(V4.todo[lang]), 'the text shows "' + V4.todo[lang] + '": ' + norm(tab.text()).slice(0, 300))
        assert.deepEqual(todoHooks(tab), [], 'no todo hook')
      })
    }
  }
  // ================================================================ a Project's sections: Watching after Awaiting review, fired first
  caseTest('TBV4-P-01', 'Watching section', 'Watch post\'s sections are ' + SECTIONS.join(', ') + ' (no To do); the Watching section holds the four watching tasks, the fired ones (' + FIRED_N.join(', ') + ') before the armed ones (' + ARMED.join(', ') + '); the dropped watching task sits in Dropped', async (c) => {
    const tab = await at(c, POST.id)
    await openCompleted(tab)
    assert.deepEqual(tab.byAttr(V3.hook.section).map((n) => n.props[V3.hook.section]), SECTIONS, 'the section order')
    const watching = cardOrder(tab, 'watching')
    assert.deepEqual([...watching.slice(0, FIRED_N.length)].sort(), FIRED_N.map(id).sort(), 'fired first: ' + show(watching))
    assert.deepEqual([...watching.slice(FIRED_N.length)].sort(), ARMED.map(id).sort(), 'then armed: ' + show(watching))
    assert.ok(cardOrder(tab, 'dropped').includes(id(DROPPED_WATCHING)), 'the dropped watching task in Dropped')
  })
  // ================================================================ the watching card (DT armed × fired; en / zh)
  for (const lang of SHARE.langs) {
    caseTest('TBV4-C-01', 'armed ' + lang, '(' + lang + ') an armed watching card: one eye badge (' + V4.badge.icon + ', "' + V4.badge.text + '"), the chip [' + V4.hook.chip + '=watching] "' + V4.chip[lang].watching + '"' + (lang === 'en' ? ', its watch line [' + V4.hook.watch + '] "<hook title> · next <time>" and its note' : ''), async (c) => {
      const tab = await at(c, POST.id, lang)
      for (const n of ARMED) {
        const row = rowOf(tab, n)
        assertWatchingCard(row, 'watching', lang, 'task ' + n)
        if (lang !== 'en') continue
        const line = norm(textOf(watchLine(row) ?? { children: [] }))
        const head = V4.line.armed.head(watchOf(n).title)
        assert.ok(line.startsWith(head) && line.length > head.length, 'task ' + n + ': the watch line "' + head + '<time>": ' + show(line))
      }
      if (lang === 'en') assert.ok(norm(textOf(rowOf(tab, 4))).includes('fbtest then follow up'), 'the note (its reaction) shows')
    })
    caseTest('TBV4-C-02', 'fired ' + lang, '(' + lang + ') a fired watching card (status still watching): the eye badge, the chip [' + V4.hook.chip + '=fired] "' + V4.chip[lang].fired + '" and no Watching chip' + (lang === 'en' ? ', its watch line "Fired <time> · <hook title>" and its note' : ''), async (c) => {
      const tab = await at(c, POST.id, lang)
      for (const n of FIRED_N) {
        const row = rowOf(tab, n)
        assertWatchingCard(row, V4.state.fired, lang, 'task ' + n)
        if (lang !== 'en') continue
        const line = norm(textOf(watchLine(row) ?? { children: [] }))
        const [head, tail] = [V4.line.fired.head, V4.line.fired.tail(watchOf(n).title)]
        assert.ok(line.startsWith(head) && line.endsWith(tail) && line.length > head.length + tail.length, 'task ' + n + ': the watch line "' + head + '<time>' + tail + '": ' + show(line))
      }
      if (lang === 'en') assert.ok(norm(textOf(rowOf(tab, 5))).includes('fbtest then reply'), 'the note (its reaction) shows')
    })
  }
  caseTest('TBV4-C-03', 'dropped watching', 'a dropped watching task\'s row in the opened Dropped section is condensed ([' + V4.hook.condensed + ']), keeps its eye badge, has no Watching or Fired chip and offers Reopen', async (c) => {
    const tab = await at(c, POST.id)
    await openCompleted(tab)
    const row = rowOf(tab, DROPPED_WATCHING)
    assert.ok(row && attrOn(row.props[V4.hook.condensed]), 'a condensed row: ' + show(row?.props))
    assert.equal(badgesOf(row).length, 1, 'its Watch badge: ' + norm(textOf(row)))
    assert.deepEqual(chipsOf(row).map((n) => n.props[V4.hook.chip]).filter((s) => ['watching', V4.state.fired].includes(s)), [], 'no open watching chip')
    assert.equal(tab.byAttr(HOOK.action, Q.action.reopen, [row]).length, 1, 'Reopen')
  })
  caseTest('TBV4-EP-02', 'work cards', 'work cards (in_progress, blocked, awaiting_review, done, dropped) have no Watch badge, no watch line and no Watching or Fired chip', async (c) => {
    const tab = await at(c, POST.id)
    await openCompleted(tab)
    for (const n of WORK) {
      const row = rowOf(tab, n)
      assert.ok(row, 'task ' + n + ' is drawn')
      assert.deepEqual([badgesOf(row).length, ownBy(row, V4.hook.watch).length, chipsOf(row).filter((x) => ['watching', V4.state.fired].includes(x.props[V4.hook.chip])).length], [0, 0, 0], 'task ' + n + ': [badge, watch line, watching chip]')
    }
  })
  // ================================================================ Fired's tone (rendered): the accent, unlike Watching's
  tr('TBV4-DT-01', 'chip tone', 'rendered at ' + BOUND.tabPx + ' px (light): the Fired chip\'s computed colour or background differs from the Watching chip\'s', async (c) => {
    const tab = await at(c, POST.id)
    const probe = (sel) => [sel.watching, sel.fired].map((s) => { const el = document.querySelector(s); if (!el) return null; const cs = getComputedStyle(el); return [cs.color, cs.backgroundColor] })
    const sel = (chip, n) => '[' + Q.hook.task + '="' + id(n) + '"] [' + V4.hook.chip + '="' + chip + '"]'
    const [watching, fired] = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx }, (page) => page.evaluate(probe, { watching: sel('watching', ARMED[0]), fired: sel(V4.state.fired, FIRED_N[0]) }))
    assert.ok(watching && fired, 'both chips drawn: ' + show([watching, fired]))
    assert.notDeepEqual(fired, watching, 'Fired looks like Watching: ' + show(fired))
  })
  // ================================================================ Send back's hint (the chat waiting panel's review row)
  caseTest('TBV4-SB-01', 'send back hint', 'the published waiting-row slot\'s review row: Send back opens a field whose placeholder reads "' + V4.sendBack.hint + '"', async (c) => {
    const tab = await boardTab(c)
    const entry = tab.world.entries(AP.slot).find(({ options }) => options.id === TASKBOARD.moduleId)
    assert.ok(entry, 'the waiting-row slot')
    const row = { id: 'r_fbtest_v4_send', source: TASKBOARD.moduleId, taskId: id(3), title: 'fbtest v4 send back', version: 1, review: { id: 'r_fbtest_v4_send', kind: 'final', whatToReview: 'fbtest check', howToVerify: 'fbtest compare', createdAt: 1 } }
    const key = AP.slot + '-v4'
    tab.world.shim.mount(key, () => tab.world.renderEntry(entry, { row, expanded: true, stale: false, refresh() {} }))
    await tab.settle()
    const tree = () => tab.world.shim.treeOf(key)
    const sendBack = tab.byAttr(HOOK.action, V4.sendBack.action, tree())[0]
    assert.ok(sendBack, 'a Send back control')
    await tab.press(sendBack, 'Send back')
    const hints = findAll(tree(), (n) => n.props?.[V4.hook.placeholder] !== undefined).map((n) => n.props[V4.hook.placeholder])
    assert.deepEqual(hints, [V4.sendBack.hint], 'the field\'s placeholder')
  })
}
