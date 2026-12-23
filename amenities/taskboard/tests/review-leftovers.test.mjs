/**
 * Small leftovers of the review round on the Task board tab, written from the requirements R3-R7 alone (no client source
 * is read), black-box over the rendered tab:
 *  R3 a report's late task-session answer (or a Delete preview) after the owner left the session or the board's place opens nothing and says nothing.
 *  R4 a board tab the owner closes while the board's data is loading stays closed until the next entry or the header button.
 *  R5 on a sub-Project's board, a failed Back lookup or Retry start of the PARENT names the parent; the page's own does not.
 *  R6 a line on screen follows the interface language, sentence and button, both ways; names, codes and hints stay.
 *  R7 a failed Retry leaves the keyboard focus on the new Retry (or where the owner put it), never on the Project title.
 * Techniques: ST (leave / move / return, close / re-enter, failure after failure), DT (board × way out × answer), EP (the
 * kinds of failed answer, of line). Controls (behaviour that must stay) are marked "control". Already covered elsewhere and
 * not repeated: a column collapsed or untouched while loading (TES-06 / TES-07), the own start's nameless line (PSF-DT-01).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { deferred } from 'fishball-test-helpers/wait'
import { AP, AUTO_JUDGE, DIR, FIXTURE, HARNESS, Q, V3 } from './view/constants.mjs'
import { boardTab, quoteSpy, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callsTo, installPageView, okJson, openTaskIn, patchedFrame, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { activeElementIs, briefFields, norm, openBrief, renameProject, show, submitBrief } from './view/tbui-readers.mjs'
import { P, actionIn, onBoard, quoteOf, rowOf } from './view/board-readers.mjs'
import { openOverflowDelete, previewAnswer } from './view/project-cases.mjs'
import { dshSidebar } from './view/dsh-sidebar.mjs'
import {
  DEFAULT, LIBRARY, TCP, api, assertClean, assertHome, bare, browse, docs, failBay, failKid, frameOf, inBoardBack, leaveAll, lineButton, lineText,
  notes, openLibrary, opensOf, pressBack, projectLines, release, scene, startBay, startDraft, tileOf, verified, visit,
} from './view/project-sessions.mjs'

/** The requirements' contract (hooks, routes, copy); test data, not read from the client. */
const RVL = Object.freeze({
  hook: Object.freeze({ report: 'data-fishball-report-task', lineName: 'data-fishball-project-line-name' }),
  route: Object.freeze({ taskSession: '/api/fishball-taskboard/task-session' }),
  action: Object.freeze({ retry: 'retry-project', title: 'rename-project', icon: 'change-icon', saveProcedure: 'save-procedure' }),
  code: 'fbtest-refused', hint: 'fbtest hint stays as it is.', os: 'EACCES',
  taskSession: 'session-fbtest-rvl-task',
  brief: Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' }),
})
const [D, M] = [docs.projectSessionId, FIXTURE.manager]
const refusal = () => refused(RVL.code, TBUI.http.conflict, { hint: RVL.hint })
const network = () => 'reject'
const startFailed = (p) => () => okJson({ project: { id: p.id }, session: {}, handoff: { ok: false, code: RVL.os } })
/** Every status and alert line of the board on screen. */
const linesOn = (tab) => [Q.role.status, Q.role.alert].flatMap((role) => tab.lines(role)).map(norm)

// ================================================================ R3: a report's late lookup
const reportedTask = (n, p) => ({ ...task(n, { project: p }), latestReport: { text: 'fbtest report', at: 1 } })
/** The boards a report is pressed on: [label, its session, the task's Project, the way back to the report from the session's root]. */
const ON_MAIN = Object.freeze({ label: 'main\'s board', sid: M, project: release, toReport: (s) => s.tab.openProject(release.id) })
const ON_DOCS = Object.freeze({ label: 'a Project session\'s board', sid: D, project: docs, toReport: async () => {} })
const FOUND = (taskId) => () => ({ status: TBUI.http.ok, json: { ok: true, taskId, sessionId: RVL.taskSession } })
const pressReport = (r) => r.s.tab.press(r.s.tab.byAttr(RVL.hook.report, r.id)[0], 'the report')
/** The board `on` with a reported task in view and the page's openTask recorded in `opened`. */
async function withReport(c, on) {
  const reported = reportedTask(9, on.project)
  const s = await scene(c, { onScreen: on.sid, kept: true, frame: frameOf(1, { more: [reported], procedures: [LIBRARY] }) })
  const r = { s, id: reported.id, opened: [], rest: linesOn(s.tab) }
  s.tab.world.services[TBUI.pageService].openTask = (target) => { r.opened.push({ ...target }); return true }
  await on.toReport(s)
  return r
}
/** Press the report with its answer held. */
async function pendingReport(c, on) {
  const r = await withReport(c, on)
  const held = deferred()
  r.s.tab.answer(RVL.route.taskSession, () => held.promise)
  await pressReport(r)
  return { ...r, async answer(value) { held.resolve(value()); await r.s.tab.settle() } }
}
/** Pressing the report again opens the task. */
async function assertPressedAgain(r, label) {
  r.s.tab.answer(RVL.route.taskSession, FOUND(r.id))
  await pressReport(r)
  assert.deepEqual(r.opened, [{ taskId: r.id, sessionId: RVL.taskSession }], label + ': pressed again, the report opens its task, once')
}
const LATE = Object.freeze({ found: ['the session is found', (id) => FOUND(id)], refused: ['refused', () => refusal], failed: ['no answer', () => () => ({ status: TBUI.http.unavailable, text: 'fbtest' })] })
const elsewhere = (s) => visit(s, notes.projectSessionId)
for (const [on, way, leave, late] of [
  [ON_DOCS, 'to another session', elsewhere, LATE.found],
  [ON_DOCS, 'to none (a global panel)', leaveAll, LATE.refused],
  [ON_DOCS, 'to another session and back again', async (s) => { await elsewhere(s); await visit(s, D) }, LATE.found],
  [ON_MAIN, 'to another session', elsewhere, LATE.failed],
  [ON_MAIN, 'to none (a global panel)', leaveAll, LATE.found],
]) {
  const [answered, answerFor] = late
  caseTest('RVL-3-ST-01', on.label + ', ' + way + ', ' + answered, 'R3 DT/ST: the report on ' + on.label + ' is pressed and the owner goes ' + way + ' before the answer (' + answered + ') arrives: no task opens and no line shows, now or on coming back; the report pressed again then opens its task', async (c) => {
    const r = await pendingReport(c, on)
    await leave(r.s)
    const before = linesOn(r.s.tab)
    await r.answer(answerFor(r.id))
    assert.deepEqual([r.opened, linesOn(r.s.tab)], [[], before], 'the late answer: nothing opened, no line')
    await visit(r.s, on.sid)
    assert.deepEqual([r.opened, linesOn(r.s.tab)], [[], r.rest], 'back in the session: nothing opened, no line')
    await on.toReport(r.s)
    await assertPressedAgain(r, way)
    assertClean(r.s.tab, way)
  })
}
for (const [on, where, move, late] of [
  [ON_DOCS, 'a sub-Project\'s place', (s) => browse(s, api), LATE.found],
  [ON_DOCS, 'the Procedures screen', openLibrary, LATE.refused],
  [ON_MAIN, 'Home', async (s) => { await s.tab.press(s.tab.byAttr(V3.hook.crumb, V3.home)[0], 'Home'); assertHome(s, 'Home') }, LATE.found],
]) {
  const [answered, answerFor] = late
  caseTest('RVL-3-ST-02', on.label + ', ' + where + ', ' + answered, 'R3 ST: the report on ' + on.label + ' is pressed and the owner moves the board to ' + where + ' before the answer (' + answered + ') arrives: no task opens and no line shows', async (c) => {
    const r = await pendingReport(c, on)
    await move(r.s)
    const before = linesOn(r.s.tab)
    await r.answer(answerFor(r.id))
    assert.deepEqual([r.opened, linesOn(r.s.tab)], [[], before], 'the late answer: nothing opened, no line')
  })
}
for (const on of [ON_DOCS, ON_MAIN]) {
  caseTest('RVL-3-EP-01', 'control: staying put on ' + on.label, 'R3 control: the owner stays; a refused and a failed lookup each show their line and open nothing, a found one opens the task', async (c) => {
    for (const [answered, answerFor] of [LATE.refused, LATE.failed]) {
      const r = await pendingReport(c, on)
      const before = linesOn(r.s.tab)
      await r.answer(answerFor(r.id))
      const added = linesOn(r.s.tab).filter((line) => !before.includes(line))
      assert.deepEqual([r.opened, added.length], [[], 1], answered + ': one line, nothing opened: ' + show(added))
      await assertPressedAgain(r, answered)
    }
  })
}

/** Main's board at release with its Delete preview asked for and held: the scene, the dialogs shown, and the answer. */
async function pendingPreview(c) {
  const s = await scene(c, { onScreen: M, kept: true })
  const held = deferred()
  s.tab.answer(TBUI.route.delete, () => held.promise)
  await ON_MAIN.toReport(s)
  await openOverflowDelete(s.tab)
  assert.deepEqual(callsTo(s.tab, TBUI.route.delete).map((call) => call.json()), [{ id: release.id }], 'the preview alone is asked for')
  return { s, dialogs: () => s.tab.byAttr(V3.hook.deleteDialog).map((n) => n.props[V3.hook.deleteDialog]), async answer() { held.resolve(previewAnswer(release)); await s.tab.settle() } }
}
for (const [way, leave] of [['to another session', elsewhere], ['to none (a global panel)', leaveAll]]) {
  caseTest('RVL-3-ST-03', 'the Delete preview, ' + way, 'R3 ST: Delete project is pressed and the owner goes ' + way + ' before the preview answers: no confirmation dialog opens, now, on coming back or on the Project\'s page again', async (c) => {
    const r = await pendingPreview(c)
    await leave(r.s)
    await r.answer()
    assert.deepEqual(r.dialogs(), [], 'the late preview')
    await visit(r.s, M)
    assert.deepEqual(r.dialogs(), [], 'back in the session')
    await ON_MAIN.toReport(r.s)
    assert.deepEqual(r.dialogs(), [], 'on the Project\'s page again')
    assertClean(r.s.tab, way)
  })
}
caseTest('RVL-3-EP-02', 'control: the Delete preview, staying put', 'R3 control: the owner stays: the preview\'s answer opens the Project\'s confirmation dialog', async (c) => {
  const r = await pendingPreview(c)
  await r.answer()
  assert.deepEqual(r.dialogs(), [release.id])
})

// ================================================================ R3: the newest choice wins
/** docs' session browsed to api, whose reported task and Open Project session are both on screen. */
const ON_API = Object.freeze({ label: 'api browsed from docs', sid: D, project: api, toReport: (s) => browse(s, api) })
const pressOpen = (s) => s.tab.press(opensOf(s.tab)[0], 'Open Project session')
const reportThen = (press) => async (r) => { await pressReport(r); await press(r.s) }
/** Two lookups in a row: [the presses, the board, what is pressed (report pressed on it), the choice that wins]. */
const CHOICES = Object.freeze([
  ['a report, then Back', ON_DOCS, reportThen((s) => pressBack(s)), 'session'],
  ['a report, then Open Project session', ON_API, reportThen(pressOpen), 'session'],
  ['a report, then a Home tile', ON_MAIN, reportThen(async (s) => { await s.tab.press(s.tab.byAttr(V3.hook.crumb, V3.home)[0], 'Home'); await s.tab.press(tileOf(s, release), 'a tile') }), 'session'],
  ['Back, then a report', ON_DOCS, async (r) => { await pressBack(r.s); await pressReport(r) }, 'task'],
  ['control: a Home tile, then a report', ON_MAIN, async (r) => {
    await r.s.tab.press(r.s.tab.byAttr(V3.hook.crumb, V3.home)[0], 'Home')
    await r.s.tab.press(tileOf(r.s, release), 'a tile')
    await ON_MAIN.toReport(r.s)
    await pressReport(r)
  }, 'task'],
])
for (const [label, on, act, winner] of CHOICES) {
  caseTest('RVL-3-ST-04', label, 'R3 ST (' + label + ', both lookups pending): only the last choice opens, whichever answer comes first, and no line shows', async (c) => {
    const outcomes = {}
    for (const order of [['task', 'session'], ['session', 'task']]) {
      const r = await withReport(c, on)
      const held = { task: deferred(), session: deferred() }
      r.s.tab.answer(RVL.route.taskSession, () => held.task.promise)
      let asked
      r.s.tab.answer(TBUI.route.session, (call) => { asked = call; return held.session.promise })
      await act(r)
      const before = linesOn(r.s.tab)
      for (const which of order) {
        held[which].resolve(which === 'task' ? FOUND(r.id)() : verified('session-fbtest-rvl-project')(asked))
        await r.s.tab.settle()
      }
      outcomes[order.join(' first, then ')] = { task: r.opened.length, session: r.s.pageView.openCalls.length, lines: linesOn(r.s.tab).filter((line) => !before.includes(line)) }
    }
    const won = { task: Number(winner === 'task'), session: Number(winner === 'session'), lines: [] }
    assert.deepEqual(outcomes, { 'task first, then session': won, 'session first, then task': won })
  })
}

// ================================================================ R4: the board closed while its data loads
const boardsIn = (s) => s.sidebar.places(D).map(({ displayed }) => displayed)
const reenter = async (s) => { await visit(s, notes.projectSessionId); await visit(s, D) }
const closeBoard = async (s) => { s.sidebar.owner.close(D); await s.tab.settle() }
/** docs' session entered with its column `arrange`d; the board's data is still on its way and the owner closes the tab. */
async function closedWhileLoading(c, arrange) {
  const s = await scene(c, { onScreen: D, kept: true, deliver: false, sidebar: dshSidebar() })
  arrange(s.sidebar.owner)
  await s.tab.settle()
  await reenter(s)
  assert.deepEqual(boardsIn(s), [true], 'precondition: the board is displayed, its data loading')
  await closeBoard(s)
  assert.deepEqual(boardsIn(s), [], 'precondition: the owner closed it')
  return s
}
const COLUMNS = Object.freeze([
  ['control: alone in the column', (o) => { o.open() }],
  ['beside another page in its pane', (o) => { o.openOther(); o.open() }],
  ['beside another page in the other half of a split', (o) => { o.open(); o.split(D) }],
])
for (const [label, arrange] of COLUMNS) {
  caseTest('RVL-4-ST-01', label, 'R4 ST (the board ' + label + '): closed by the owner while its data loads → the first data and later data open no board; the next entry opens it again; closed once more, the header checklist button opens it', async (c) => {
    const s = await closedWhileLoading(c, arrange)
    const column = s.sidebar.expanded(D)
    for (const revision of [1, 2]) {
      await s.tab.deliver(frameOf(revision))
      assert.deepEqual([boardsIn(s), s.sidebar.expanded(D)], [[], column], 'data ' + revision + ' opens no board and moves no column')
    }
    await reenter(s)
    assert.deepEqual(boardsIn(s), [true], 'the next entry shows the board again')
    await closeBoard(s)
    await s.tab.press(s.headers.get(D).buttons()[0], 'the header checklist button')
    assert.deepEqual(boardsIn(s), [true], 'the header button shows the board')
    assertClean(s.tab, label)
  })
}
caseTest('RVL-4-ST-02', 'control: a new entry before the data', 'R4 control ST: closed while loading, the session left and entered again, still without data: that entry\'s data shows the one board', async (c) => {
  const s = await closedWhileLoading(c, COLUMNS[1][1])
  await reenter(s)
  await s.tab.deliver(frameOf(1))
  assert.deepEqual(boardsIn(s), [true], 'the new entry\'s board')
})

// ================================================================ R5: whose failure the header line tells
/** The one line of the page: its name elements, and how often `name` is in its text. */
function namedIn(tab, name) {
  assert.equal(projectLines(tab).length, 1, 'one line: ' + show(lineText(tab)))
  return { names: tab.byAttr(RVL.hook.lineName).map((n) => norm(textOf(n))), times: lineText(tab).split(name).length - 1 }
}
const own = (p) => ({ onScreen: p.projectSessionId, kept: true })
/** failKid's board with the line its Back to the start-failed parent shows. */
async function parentStartLine(c) {
  const s = await scene(c, own(failKid))
  await pressBack(s)
  return s
}
for (const [label, answer] of [['a failed handoff', startFailed(failBay)], ['a refusal', refusal]]) {
  caseTest('RVL-5-EP-01', 'the parent\'s Retry start, ' + label, 'R5 EP: Back to a start-failed parent, its Retry start pressed and answered with ' + label + ': the line names the parent, once, in Home\'s name element', async (c) => {
    const s = await parentStartLine(c)
    s.tab.answer(TBUI.route.start, answer)
    await s.tab.press(s.tab.action(TCP.action.retryStart, projectLines(s.tab))[0], 'Retry start')
    assert.deepEqual(callsTo(s.tab, TBUI.route.start).map((call) => call.json().projectId), [failBay.id], 'the parent was started')
    assert.deepEqual(namedIn(s.tab, failBay.name), { names: [failBay.name], times: 1 }, show(lineText(s.tab)))
  })
}
for (const [label, answer] of [['refused', refusal], ['failed', network]]) {
  caseTest('RVL-5-EP-02', 'the parent\'s session lookup ' + label, 'R5 EP: Back whose lookup of the parent\'s session is ' + label + ': the line names the parent, once, in Home\'s name element', async (c) => {
    const s = await scene(c, own(api))
    s.tab.answer(TBUI.route.session, answer)
    await pressBack(s)
    assert.deepEqual(namedIn(s.tab, docs.name), { names: [docs.name], times: 1 }, show(lineText(s.tab)))
  })
}
caseTest('RVL-5-EP-04', 'a Default parent the page cannot return to', 'R5 EP: Back to the Default parent while the page offers no return to main: the line names that parent, once, in Home\'s name element', async (c) => {
  const s = await scene(c, own(notes))
  delete s.tab.world.services[TBUI.pageService].back
  await pressBack(s)
  assert.deepEqual(namedIn(s.tab, DEFAULT.name), { names: [DEFAULT.name], times: 1 }, show(lineText(s.tab)))
})
caseTest('RVL-5-EP-03', 'control: no name, or not twice', 'R5 control: a refused rename and a failed start of the page\'s OWN Project have no name element; the start-failed parent\'s prompt, whose sentence has the name, says it once and has no name element', async (c) => {
  const renamed = await scene(c, own(api))
  renamed.tab.answer(TBUI.route.rename, refusal)
  await renameProject(renamed.tab, api, 'fbtest new name', () => callsTo(renamed.tab, TBUI.route.rename).length > 0)
  assert.deepEqual(namedIn(renamed.tab, api.name), { names: [], times: 0 }, 'own rename: ' + show(lineText(renamed.tab)))
  const started = await scene(c, own(failBay))
  started.tab.answer(TBUI.route.start, startFailed(failBay))
  await started.tab.press(started.tab.action(TCP.action.retryStart)[0], 'the page\'s Retry start')
  assert.deepEqual(namedIn(started.tab, failBay.name), { names: [], times: 0 }, 'own start: ' + show(lineText(started.tab)))
  const { tab } = await parentStartLine(c)
  assert.deepEqual(namedIn(tab, failBay.name), { names: [], times: 1 }, 'the prompt: ' + show(lineText(tab)))
})

// ================================================================ R6: a line on screen follows the language
/**
 * `make(lang)` answers a page of that language with its line on screen, `read` the line's text (its button's too). The
 * oracle is the page that had the language from the start: switched, each page reads as the other one did, and switched
 * back as itself. `kept`: texts no language changes; `english`: words only the English line has.
 */
async function assertFollows(label, make, read, { kept = [], english }) {
  const [en, zh] = [await make('en'), await make('zh')]
  const words = { en: read(en), zh: read(zh) }
  for (const text of kept) for (const lang of ['en', 'zh']) assert.ok(show(words[lang]).includes(text), label + ': precondition (' + lang + '): ' + show(text) + ' in ' + show(words[lang]))
  assert.deepEqual([show(words.en).includes(english), show(words.zh).includes(english)], [true, false], label + ': precondition: the line in each language: ' + show(words))
  for (const [tab, langs] of [[en, ['zh', 'en']], [zh, ['en', 'zh']]]) {
    for (const lang of langs) {
      tab.world.setLang(lang)
      await tab.settle()
      assert.deepEqual(read(tab), words[lang], label + ': switched to ' + lang)
    }
  }
}
const mainHome = async (c, lang) => scene(c, { onScreen: M, kept: true, lang })
const pressTile = (s, p) => s.tab.press(tileOf(s, p), p.name + '\'s tile')
caseTest('RVL-6-EP-01', 'a Home tile\'s prompt', 'R6 EP: the prompt of a Starting, a Start failed and a session-less Project\'s Home tile follows the language, both ways, its button and sentence together; the Project\'s name stays', async (c) => {
  for (const [p, english] of [[startBay, 'is starting'], [failBay, TCP.copy.en.retryStart], [bare, 'has no Project session']]) {
    await assertFollows(p.name, async (lang) => { const s = await mainHome(c, lang); await pressTile(s, p); return s.tab }, lineText, { kept: [p.name], english })
  }
})
const LOOKUPS = Object.freeze({
  tile: ['a Home tile', mainHome, (s) => pressTile(s, release)],
  back: ['Back', (c, lang) => scene(c, { ...own(api), lang }), (s) => pressBack(s)],
  open: ['Open Project session', async (c, lang) => { const s = await scene(c, { ...own(docs), lang }); await s.tab.press(s.tab.folder(api.id), 'api row'); return s }, (s) => s.tab.press(opensOf(s.tab)[0], 'Open Project session')],
})
caseTest('RVL-6-DT-01', 'a failed session lookup', 'R6 DT: the line of a Home tile, Back and Open Project session whose lookup was refused or failed follows the language, both ways; the server\'s code and hint stay verbatim', async (c) => {
  const refusedLine = { kept: [RVL.code, RVL.hint], english: 'Refused' }
  const failedLine = { english: TCP.copy.en.unavailable }
  for (const [[label, open, press], answer, expected] of [
    [LOOKUPS.tile, refusal, refusedLine], [LOOKUPS.tile, network, failedLine], [LOOKUPS.back, refusal, refusedLine], [LOOKUPS.open, network, failedLine],
  ]) {
    await assertFollows(label, async (lang) => {
      const s = await open(c, lang)
      s.tab.answer(TBUI.route.session, answer)
      await press(s)
      return s.tab
    }, lineText, expected)
  }
})
const titled = FIXTURE.title(1)
const doneAnswer = (status) => () => okJson({ task: { ...P(1, status), sessions: [] }, sessions: [] })
const pressOn = (tab, name) => tab.press(actionIn(rowOf(tab, 1), name)[0], name)
const drop = async (tab) => { await pressOn(tab, Q.action.drop); await pressOn(tab, Q.action.confirmDrop) }
/** The board's outcome lines: [label, the page's options, what brings the line, what the helper expects of it]. */
const OUTCOMES = [
  ['a task approved', {}, async (tab) => { tab.answer(AP.route, doneAnswer('done')); await pressOn(tab, AP.action) }, { kept: [titled], english: 'Approved: ' }],
  ['a task dropped', {}, async (tab) => { tab.answer(Q.route.drop, doneAnswer('dropped')); await drop(tab) }, { english: Q.copy.dropped }],
  ['a refused write', {}, async (tab) => { tab.answer(Q.route.drop, refusal); await drop(tab) }, { kept: [RVL.code, RVL.hint], english: 'Refused' }],
  ['a write not sent', {}, async (tab) => { tab.answer(Q.route.drop, network); await drop(tab) }, { english: AP.network }],
  ['a task session not available', {}, async (tab) => { tab.answer(RVL.route.taskSession, network); await tab.press(tab.byAttr(RVL.hook.report, FIXTURE.id(1))[0], 'the report') }, { english: 'this task session is not available right now' }],
  ['a refused quote', { quotes: () => quoteSpy(false) }, (tab) => tab.press(quoteOf(tab, 1), 'the quote'), { english: Q.copy.quoteRefused }],
]
caseTest('RVL-6-EP-02', 'the board\'s outcome lines', 'R6 EP: the line of ' + OUTCOMES.map(([label]) => label).join(', ') + ' follows the language, both ways; the task\'s title, a server\'s code and hint stay', async (c) => {
  for (const [label, { quotes }, act, expected] of OUTCOMES) {
    await assertFollows(label, async (lang) => {
      const tab = await onBoard(c, [P(1, 'awaiting_review', { latestReport: { text: 'fbtest report', at: 1 } })], { lang, ...(quotes ? { quotes: quotes() } : {}) })
      await act(tab)
      return tab
    }, linesOn, expected)
  }
})
caseTest('RVL-6-EP-02', 'a saved procedure', 'R6 EP: the line of a saved procedure, back in the library, follows the language, both ways', (c) =>
  assertFollows('saved', async (lang) => {
    const s = await scene(c, { onScreen: M, kept: true, lang, frame: frameOf(1, { procedures: [LIBRARY] }) })
    await startDraft(s)
    s.tab.answer(AUTO_JUDGE.route, () => ({ status: HARNESS.ok, json: { ok: true, procedure: { ...LIBRARY, name: TCP.draftName, version: 2 } } }))
    await s.tab.press(s.tab.action(RVL.action.saveProcedure)[0], 'Save')
    if (!s.tab.byAttr(DIR.procedure, LIBRARY.id)[0]) await inBoardBack(s)
    return s.tab
  }, linesOn, { english: 'aved' }))

// ================================================================ R7: where the focus is after a failed Retry
const legacy = tbuiProject('p_rvl_legacy', 'Legacy pier', { icon: 'flask', legacy: true })
const plain = tbuiProject('p_rvl_plain', 'Plain pier', { icon: 'book' })
const onTitle = (tab) => activeElementIs(tab, tab.action(RVL.action.title))
const focusOn = (tab, action) => { const [node] = tab.action(action); assert.ok(node, action + ' is shown'); tab.elementOf(node).focus(); return node }
const pressFocused = async (tab, action) => tab.press(focusOn(tab, action), action)
/** The keyboard focus is on the one `action` button, which is then pressed as Enter would. */
function assertFocused(tab, action, label) {
  const [button] = tab.action(action)
  assert.ok(button, label + ': ' + action + ' is shown')
  assert.deepEqual([tab.elementOf(button) === tab.activeElement(), onTitle(tab)], [true, false], label + ': the focus is on ' + action + ', not on the title')
  return button
}
async function pageOf(c, p) {
  const tab = await boardTab(c, { open: null, dom: true })
  installPageView(tab)
  await tab.deliver(tbuiFrame([openTaskIn(1, p)], [DEFAULT, p, failBay]))
  await tab.openProject(p.id)
  return tab
}
/** legacy's brief typed and started, answered with `answer`. */
async function briefSent(c, answer) {
  const tab = await pageOf(c, legacy)
  await openBrief(tab)
  for (const [name, value] of Object.entries(RVL.brief)) await tab.type(briefFields(tab)[name], value)
  tab.answer(TBUI.route.start, answer)
  await submitBrief(tab, () => callsTo(tab, TBUI.route.start).length > 0)
  return tab
}
const formOpen = (tab) => Boolean(briefFields(tab).goal)
caseTest('RVL-7-ST-01', 'failure after failure', 'R7 ST: the first start failure closes the brief form and focuses the title; then a failed handoff, a refusal, a network failure and a failed handoff again, each Retry pressed where the focus is: after every one the focus is on the new Retry', async (c) => {
  const tab = await briefSent(c, startFailed(legacy))
  assert.deepEqual([formOpen(tab), onTitle(tab)], [false, true], 'the first failure: no form, the title focused')
  let retry = focusOn(tab, RVL.action.retry)
  for (const [i, answer] of [startFailed(legacy), refusal, network, startFailed(legacy)].entries()) {
    tab.answer(TBUI.route.start, answer)
    await tab.press(retry, 'Retry')
    assert.equal(callsTo(tab, TBUI.route.start).length, i + 2, 'the retry was sent')
    retry = assertFocused(tab, RVL.action.retry, 'failed Retry ' + (i + 1))
  }
})
/** DSH's composer as Chrome has it: a contenteditable text box outside the board. */
function focusComposer(tab) {
  const composer = new tab.world.dom.Element('div')
  for (const [name, value] of [['contenteditable', 'true'], ['role', 'textbox']]) composer.setAttribute(name, value)
  tab.world.dom.body.append(composer)
  composer.focus()
}
for (const [where, focus] of [['the icon button', (tab) => { focusOn(tab, RVL.action.icon) }], ['DSH\'s composer', focusComposer]]) {
  caseTest('RVL-7-ST-02', 'the owner is in ' + where, 'R7 ST: the owner focuses ' + where + ' while the Retry runs (the start-failed frame arriving too): its failure leaves the focus there', async (c) => {
    const tab = await briefSent(c, startFailed(legacy))
    const held = deferred()
    tab.answer(TBUI.route.start, () => held.promise)
    await pressFocused(tab, RVL.action.retry)
    focus(tab)
    const focused = tab.activeElement()
    await tab.deliver(patchedFrame(tab, legacy.id, { projectSessionId: 'session-fishball-project-' + legacy.id, projectSessionStatus: 'start-failed' }))
    held.resolve(startFailed(legacy)())
    await tab.settle()
    assert.equal(tab.action(RVL.action.retry).length, 1, 'the failure\'s Retry is shown')
    assert.ok(focused !== tab.world.document.body && tab.activeElement() === focused, 'the focus stayed on ' + where)
  })
}
caseTest('RVL-7-ST-03', 'first refused, then a start failure', 'R7 ST: the first write is refused (the form stays); its Retry ends as a start failure: the form closes and the focus is on Retry, not the title', async (c) => {
  const tab = await briefSent(c, refusal)
  assert.equal(formOpen(tab), true, 'precondition: the form is still open')
  tab.answer(TBUI.route.start, startFailed(legacy))
  await pressFocused(tab, RVL.action.retry)
  assert.equal(formOpen(tab), false, 'the form closed')
  assertFocused(tab, RVL.action.retry, 'the start failure')
})
caseTest('RVL-7-ST-04', 'control: a successful Retry', 'R7 control: a Retry that succeeds leaves no line and focuses the title', async (c) => {
  const tab = await briefSent(c, startFailed(legacy))
  tab.answer(TBUI.route.start, () => okJson({ project: { id: legacy.id }, session: {}, handoff: { ok: true } }))
  await pressFocused(tab, RVL.action.retry)
  assert.deepEqual([projectLines(tab).length, onTitle(tab)], [0, true], 'no line, the title focused')
})
for (const [label, action, route, open] of [
  ['a rename', RVL.action.retry, TBUI.route.rename, async (c) => {
    const tab = await pageOf(c, plain)
    tab.answer(TBUI.route.rename, refusal)
    await renameProject(tab, plain, 'fbtest new name', () => callsTo(tab, TBUI.route.rename).length > 0)
    return tab
  }],
  ['Home\'s Retry start', TCP.action.retryStart, TBUI.route.start, async (c) => {
    const tab = await pageOf(c, plain)
    await tab.goHome()
    await tab.press(tab.folder(failBay.id), 'the Start failed tile')
    return tab
  }],
]) {
  caseTest('RVL-7-ST-05', label, 'R7 ST: ' + label + ' retried twice, refused each time: the focus stays on the retry button', async (c) => {
    const tab = await open(c)
    tab.answer(route, refusal)
    let button = focusOn(tab, action)
    for (const n of [1, 2]) {
      await tab.press(button, label)
      button = assertFocused(tab, action, 'failed retry ' + n)
    }
  })
}
for (const [label, sid, press] of [['Back', api.projectSessionId, (s) => pressBack(s)], ['Open Project session', D, async (s) => { await browse(s, api); await pressOpen(s) }]]) {
  caseTest('RVL-7-ST-06', label + '\'s session lookup', 'R7 ST: the Retry of ' + label + '\'s refused session lookup is refused again, twice; a browser drops the focus of a button it disables: each time the focus is on Retry afterwards', async (c) => {
    const s = await scene(c, { onScreen: sid, kept: true, dom: true })
    const retry = () => { const button = lineButton(s.tab, TCP.copy.en.retry); assert.ok(button, 'Retry is shown'); return button }
    s.tab.answer(TBUI.route.session, refusal)
    await press(s)
    s.tab.elementOf(retry()).focus()
    for (const n of [1, 2]) {
      const held = deferred()
      s.tab.answer(TBUI.route.session, () => held.promise)
      await s.tab.press(retry(), 'Retry')
      const running = lineButton(s.tab, TCP.copy.en.retry)
      if (running?.props.disabled) s.tab.elementOf(running).blur()
      held.resolve(refusal())
      await s.tab.settle()
      assert.ok(s.tab.elementOf(retry()) === s.tab.activeElement(), 'failed Retry ' + n + ': the focus is on Retry, not on ' + show([s.tab.activeElement().localName, s.tab.activeElement().className]))
    }
  })
}
