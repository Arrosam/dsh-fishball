// Next steps on a Project's own board (the lead's requirements of 2026-12-24, PNS n = its numbered item): what one Project's
// round rests on, when it asks, that requests queue, and the section on that Project's page. State transitions and equivalence
// classes: the rules on a mocked clock (./suggestions/unit.mjs), the page on the scripted board. No implementation was read.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { deferred, settle } from 'fishball-test-helpers/wait'
import { STATUS } from './system/constants.mjs'
import { SUG, SUG_VIEW } from './suggestions/names.mjs'
import { ITEM, READY, buttonsOf, home } from './suggestions/page.mjs'
import { OWN, project, readable, task, unitFor } from './suggestions/unit.mjs'
import { norm, zoneOf } from './view/board-readers.mjs'
import { V3 } from './view/constants.mjs'
import { task as shownTask } from './view/page.mjs'
import { tbuiFrame, tbuiProject } from './view/tbui-page.mjs'

const { phase: PHASE, source: SOURCE } = SUG
const HOUR = 3_600_000
const LANG = 'en'
/** Test data: Alpha with its sub-Project Kid, and Beta beside them; each with a brief of its own. */
const briefed = (n, parent = null) => {
  const made = project(n)
  return { ...made, parent_project_id: parent, brief: { ...made.brief, goal: 'fbtest goal ' + n, criteria: 'fbtest criteria ' + n, background: 'fbtest background ' + n } }
}
const ALPHA = briefed('alpha')
const KID = briefed('kid', ALPHA.id)
const BETA = briefed('beta')
const PROJECTS = [ALPHA, KID, BETA]
const REPORT = 'fbtest report of the alpha work'
const DONE = Object.freeze({
  alpha: { ...task('alpha done', { project: ALPHA.id }), latestReport: { text: REPORT, at: 1 } },
  kid: task('kid done', { project: KID.id }),
  beta: task('beta done', { project: BETA.id }),
  default: task('default done'),
})
const MEMO = Object.freeze({ id: 'm_fbtest_main', text: 'fbtest memo of main', createdAt: 1, updatedAt: 1 })
const openIn = (p) => task('open', { project: p.id, status: STATUS.inProgress })
const closed = (opened, status = STATUS.done) => ({ ...opened, status, version: opened.version + 1 })
const answerOf = (title, source) => JSON.stringify({ suggestions: [{ title, sourceId: source.id }] })

/** openUnit over PROJECTS; `readAs(p)`: what Project p's own page reads, as [phase, titles]. OWN keeps Default's board open. */
async function projectUnit(t, options) {
  const u = await unitFor(t, { projects: PROJECTS, ...options })
  u.readAs = async (p) => {
    const view = await u.suggestions.read({ sessionId: p.projectSessionId, language: LANG })
    await settle()
    assert.equal(view.ok, true, JSON.stringify(view))
    return [view.phase, view.items.map((item) => item.title)]
  }
  return u
}

caseTest('TBNS-P-UC-01', 'its own records', 'PNS 2: a Project emptied while Default has open work asks once, ' + SUG.emptyMs + ' ms later, with its own and its sub-Project\'s briefs, done tasks and report alone (nothing of Default, another Project or main\'s memos); its page reads the answer, main\'s stays active, and a restart keeps it unasked', async (t) => {
  const opened = openIn(ALPHA)
  const u = await projectUnit(t, { tasks: [opened, ...Object.values(DONE)], answer: () => answerOf('fbtest go on', DONE.kid) })
  await u.store.change((doc) => ({ doc: { ...doc, memos: [MEMO] } }))
  assert.deepEqual(await u.readAs(ALPHA), [PHASE.active, []])
  await u.setTask(closed(opened))
  assert.deepEqual(await u.readAs(ALPHA), [PHASE.loading, []])
  await u.pass(SUG.emptyMs - 1)
  assert.equal(u.calls.length, 0, 'not before the wait ends')
  await u.pass(1)
  assert.equal(u.calls.length, 1)
  const [[, { data: { sources } }]] = u.calls
  assert.deepEqual(sources.map((s) => s.id).sort(), [opened, DONE.alpha, DONE.kid, ALPHA, KID].map((r) => r.id).sort())
  assert.equal(sources.find((s) => s.id === DONE.alpha.id).report, REPORT)
  for (const { id, brief: { goal, criteria, background } } of [ALPHA, KID]) {
    const { type, ...sent } = sources.find((s) => s.id === id)
    assert.deepEqual([type, sent.goal, sent.criteria, sent.background], [SOURCE.project, goal, criteria, background])
  }
  assert.deepEqual(await u.readAs(ALPHA), [PHASE.ready, ['fbtest go on']])
  assert.equal((await u.read()).phase, PHASE.active, 'main\'s board has open work')
  assert.equal(u.store.read().projectSuggestions[ALPHA.id].phase, PHASE.ready)
  await u.restart()
  await u.pass(HOUR)
  assert.deepEqual([await u.readAs(ALPHA), u.calls.length], [[PHASE.ready, ['fbtest go on']], 1])
})

caseTest('TBNS-P-ST-01', 'work ends the round', 'PNS 1, 2: a task opened in a sub-Project while the request is in flight aborts it and the page reads active; the late answer is dropped', async (t) => {
  const [opened, late] = [openIn(ALPHA), deferred()]
  const u = await projectUnit(t, { tasks: [opened], answer: () => late.promise })
  await u.setTask(closed(opened))
  await u.pass(SUG.emptyMs)
  assert.equal(u.calls.length, 1, 'precondition: in flight')
  await u.setTask(task('interrupts', { project: KID.id, status: STATUS.inProgress }))
  assert.equal(u.calls[0][2].aborted, true)
  late.resolve(answerOf('fbtest late', opened))
  await u.pass(HOUR)
  assert.deepEqual([await u.readAs(ALPHA), u.calls.length], [[PHASE.active, []], 1])
})

caseTest('TBNS-P-EP-01', 'nothing finished', 'PNS 2: a Project whose only task was dropped reads none and never asks', async (t) => {
  const opened = openIn(ALPHA)
  const u = await projectUnit(t, { tasks: [opened, DONE.beta] })
  await u.setTask(closed(opened, STATUS.dropped))
  await u.pass(HOUR)
  assert.deepEqual([await u.readAs(ALPHA), u.calls.length], [[PHASE.none, []], 0])
  await u.pass(HOUR)
  assert.equal(u.calls.length, 0, 'the read asks nothing either')
})

caseTest('TBNS-P-ST-02', 'no stored record', 'PNS 3: Projects already empty with finished tasks and no record ask nothing by themselves or when main or another Project reads; each asks once when its own page reads', async (t) => {
  const u = await projectUnit(t, { tasks: [DONE.alpha, DONE.beta], answer: () => answerOf('fbtest first look', DONE.alpha) })
  await u.pass(HOUR)
  await u.read()
  await u.pass(HOUR)
  assert.equal(u.calls.length, 0)
  for (let i = 0; i < 2; i++) { await u.readAs(ALPHA); await u.pass(SUG.emptyMs) }
  assert.deepEqual([await u.readAs(ALPHA), u.calls.length], [[PHASE.ready, ['fbtest first look']], 1], 'Alpha alone, once')
  u.answer = () => answerOf('fbtest beta look', DONE.beta)
  await u.readAs(BETA)
  await u.pass(SUG.emptyMs)
  assert.deepEqual([await u.readAs(BETA), u.calls.length], [[PHASE.ready, ['fbtest beta look']], 2])
})

caseTest('TBNS-P-ST-03', 'one at a time', 'PNS 4: one closed task that empties a sub-Project, its parent and the whole board: three requests, each sent only after the one before was answered, and each page reads an answer of its own', async (t) => {
  const opened = openIn(KID)
  const requests = []
  const u = await projectUnit(t, { tasks: [opened], answer: () => { const held = deferred(); requests.push(held); return held.promise } })
  await u.setTask(closed(OWN))
  await u.setTask(closed(opened))
  for (let n = 1; n <= 3; n++) {
    await u.pass(SUG.emptyMs)
    await u.pass(SUG.emptyMs)
    assert.equal(requests.length, n, 'request ' + n + ' alone')
    requests[n - 1].resolve(answerOf('fbtest answer ' + n, opened))
    await settle()
  }
  await u.pass(HOUR)
  assert.equal(requests.length, 3)
  const main = await u.read()
  const views = [await u.readAs(KID), await u.readAs(ALPHA), [main.phase, main.items.map((item) => item.title)]]
  assert.deepEqual(views.map(([phase]) => phase), [PHASE.ready, PHASE.ready, PHASE.ready])
  assert.deepEqual(views.flatMap(([, titles]) => titles).sort(), [1, 2, 3].map((n) => 'fbtest answer ' + n))
})

caseTest('TBNS-P-EP-02', 'archived', 'PNS 6: an archived Project with finished tasks reads active without items and asks nothing', async (t) => {
  const u = await projectUnit(t, { tasks: [DONE.alpha], archive: readable(ALPHA.projectSessionId) })
  assert.deepEqual(await u.readAs(ALPHA), [PHASE.active, []])
  await u.pass(HOUR)
  assert.deepEqual([await u.readAs(ALPHA), u.calls.length], [[PHASE.active, []], 0])
})

// ---------------------------------------------------------------- the page
const PAGE = tbuiProject('p_fbtest_page', 'fbtest page')
const CHILD = tbuiProject('p_fbtest_child', 'fbtest child', { parent: PAGE })
const OTHER = tbuiProject('p_fbtest_other', 'fbtest other')
const DONE_SHOWN = shownTask(1, { project: PAGE, status: STATUS.done })
const frameWith = (...tasks) => tbuiFrame([DONE_SHOWN, ...tasks], [PAGE, CHILD, OTHER])
/** PAGE's own board, beside its Project session. */
const ownBoard = (c, tasks = []) => home(c, { sessionId: PAGE.projectSessionId, frame: frameWith(...tasks) })
const section = (tab) => zoneOf(tab, SUG_VIEW.zone)

caseTest('TBNS-P-V-UC-01', 'the section', 'PNS 1: an emptied Project\'s own board reads the route with its session and shows "' + SUG_VIEW.title[LANG] + '" with its suggestions above the sub-Projects and tasks, though another Project has open work', async (c) => {
  const tab = await ownBoard(c, [shownTask(2, { project: OTHER })])
  assert.ok(section(tab), 'the section shows')
  assert.ok(norm(textOf(section(tab))).includes(SUG_VIEW.title[LANG]))
  assert.equal(buttonsOf(tab).length, READY.json.items.length)
  const read = tab.fetches().filter((call) => call.path === SUG.route).at(-1)
  assert.deepEqual(Object.fromEntries(new URL(read.url).searchParams), { sessionId: PAGE.projectSessionId, lang: LANG })
  const at = [section(tab), tab.folder(CHILD.id), tab.byAttr(V3.hook.section)[0]].map((node) => tab.all().indexOf(node))
  assert.ok(at[0] >= 0 && at[0] < at[1] && at[0] < at[2], 'section, sub-Project, tasks: ' + at)
})
caseTest('TBNS-P-V-ST-01', 'open work', 'PNS 1: a task open in the Project or in its sub-Project takes the section away; closed again it is back', async (c) => {
  const tab = await ownBoard(c)
  for (const at of [PAGE, CHILD]) {
    await tab.deliver(frameWith(shownTask(2, { project: at })))
    assert.equal(section(tab), undefined, 'open in ' + at.name)
    await tab.deliver(frameWith(shownTask(2, { project: at, status: STATUS.done })))
    assert.ok(section(tab), 'closed in ' + at.name)
  }
})
caseTest('TBNS-P-V-ST-02', 'the words alone', 'PNS 5: a press puts exactly the suggestion\'s words into the composer, once, with no source line, and sends nothing', async (c) => {
  const tab = await ownBoard(c)
  const from = tab.fetches().length
  await tab.press(buttonsOf(tab)[0], 'suggestion')
  assert.deepEqual(tab.quotes.calls.map((q) => q.text), [ITEM.task.title])
  assert.deepEqual(tab.fetches().slice(from).filter((call) => call.method !== 'GET'), [])
})
