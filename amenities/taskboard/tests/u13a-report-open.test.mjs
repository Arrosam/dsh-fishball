/**
 * U13a task board report navigation: activating a report's task-session lookup calls fishballPageView.openTask
 * with the exact unchanged { taskId, sessionId }, then calls the page service's optional syncTasks with the live
 * bound task state [{ taskId, version, status, closed }]; board changes also sync the task state. Viewing the
 * report (open or closed/condensed, opened details) performs no reopen/unarchive request. Derived from the
 * corrected agreed interface contract only; no production source is read.
 *
 * Techniques: decision table (open vs done vs dropped vs awaiting_review task -> syncTasks closed false/true),
 * state transition (closed condensed row -> details opened -> report activated; board change -> syncTasks update),
 * read-only side-effect check (no reopen/reopen-message/unarchive request during view or activation).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { DISCLOSE, FIXTURE, HARNESS, HOOK } from './view/constants.mjs'
import { P, clickBubbling, id, onBoard, openCompleted, rowOf, show } from './view/board-readers.mjs'
import { board } from './view/page.mjs'

const U13A = Object.freeze({
  report: 'data-fishball-report', reportTask: 'data-fishball-report-task',
  route: Object.freeze({ taskSession: '/api/fishball-taskboard/task-session', pathname: '/api/fishball-taskboard/task-session', param: 'taskId' }),
  pageService: 'fishballPageView',
  status: Object.freeze({ ok: HARNESS.ok }),
  at: 1_765_000_000_000,
  copy: Object.freeze({ report: (label) => 'fbtest u13a report ' + label }),
  forbidden: /\/api\/fishball-taskboard\/(reopen-message|reopen|unarchive)(\/|$)/,
})
const pointer = Object.freeze({ detail: 1, clientX: 120, clientY: 180 })
const plain = (value) => JSON.parse(JSON.stringify(value))
const reportsIn = (nodes) => findAll(nodes, (n) => n.props?.[U13A.report] !== undefined && n.props[U13A.report] !== false)
const reportsFor = (nodes, taskId) => reportsIn(nodes).filter((n) => String(n.props?.[U13A.reportTask]) === String(taskId))
const detailsToggle = (row) => findAll([row], (n) => n.tag === HOOK.button && n.props?.[DISCLOSE.hook.expanded] !== undefined)[0]
const lookupCalls = (tab, from = 0) => tab.fetches().slice(from).filter((call) => call.path === U13A.route.pathname)
const forbiddenCalls = (tab, from = 0) => tab.fetches().slice(from).filter((call) => U13A.forbidden.test(call.path) || U13A.forbidden.test(String(call.url)))

function pageView(tab) {
  const state = { opens: [], syncs: [] }
  tab.world.services[U13A.pageService] = {
    openTask(target) { state.opens.push(plain(target)); return true },
    syncTasks(tasks) { state.syncs.push(plain(tasks)); return true },
  }
  tab.world.root.provide(U13A.pageService, tab.world.services[U13A.pageService])
  return state
}
const lastSync = (view, label) => {
  assert.ok(view.syncs.length > 0, label + ': syncTasks was called')
  return view.syncs.at(-1)
}

caseTest('U13A-RO-1', 'open report openTask and syncTasks', 'activating the report of an open task looks up GET task-session by task id (frozen answer { ok:true, taskId, sessionId }), calls fishballPageView.openTask with exact { taskId, sessionId }, then calls syncTasks with [{ taskId, version:7, status:in_progress, closed:false }]; a later board change syncs [{ taskId, version:8, status:done, closed:true }]; viewing, activating and syncing issue no reopen/reopen-message/unarchive request', async (c) => {
  const version = 7
  const status = 'in_progress'
  const sessionId = 'session-fbtest-u13a-open'
  const tab = await onBoard(c, [
    P(1, status, { version, title: 'fbtest u13a open title', note: '', latestReport: { text: U13A.copy.report('open'), at: U13A.at } }),
  ])
  const view = pageView(tab)
  assert.deepEqual(forbiddenCalls(tab), [], 'mounting/viewing the board issues no reopen or unarchive request')
  const report = reportsFor(tab.tree(), id(1))[0]
  assert.ok(report, 'report entry exists for the open task: ' + show(reportsIn(tab.tree()).map((n) => n.props)))
  tab.answer(U13A.route.taskSession, () => ({
    status: U13A.status.ok,
    json: { ok: true, taskId: id(1), sessionId },
  }))
  const before = tab.fetches().length
  await clickBubbling(tab, report, pointer)
  const lookups = lookupCalls(tab, before)
  assert.equal(lookups.length, 1, 'one task-session lookup: ' + show(tab.fetches().slice(before).map((f) => f.method + ' ' + f.url)))
  assert.equal(lookups[0].method, 'GET', 'lookup is a GET')
  assert.equal(new URL(lookups[0].url).searchParams.get(U13A.route.param), id(1), 'lookup asks by task id only')
  assert.deepEqual(plain(view.opens), [{ taskId: id(1), sessionId }], 'openTask receives the exact unchanged { taskId, sessionId }: ' + show(view.opens))
  assert.deepEqual(lastSync(view, 'open report'), [{ taskId: id(1), version, status, closed: false }], 'syncTasks receives the live task state after opening: ' + show(view.syncs))
  assert.deepEqual(forbiddenCalls(tab, before), [], 'activating the report issues no reopen or unarchive request')
  // The live manager board effect syncs the updated task state when the board changes.
  await tab.deliver(board([
    P(1, 'done', { version: 8, title: 'fbtest u13a open title', note: '', latestReport: { text: U13A.copy.report('open'), at: U13A.at } }),
  ]))
  assert.deepEqual(lastSync(view, 'board change'), [{ taskId: id(1), version: 8, status: 'done', closed: true }], 'board change syncs the updated live task state: ' + show(view.syncs))
  assert.deepEqual(forbiddenCalls(tab), [], 'board change sync issues no reopen or unarchive request')
})

caseTest('U13A-RO-2', 'closed reports openTask and syncTasks', 'closed done and dropped cards\' report entries (inside their opened details disclosure) call fishballPageView.openTask with exact { taskId, sessionId } and syncTasks with [{ taskId, version, status, closed:true }]; an awaiting_review open card syncs closed:false; no reopen/unarchive request is made', async (c) => {
  const tab = await onBoard(c, [
    P(1, 'done', { version: 12, note: '', latestReport: { text: U13A.copy.report('done'), at: U13A.at } }),
    P(2, 'dropped', { version: 9, note: '', latestReport: { text: U13A.copy.report('dropped'), at: U13A.at + 1 } }),
    P(3, 'awaiting_review', { version: 4, title: 'fbtest u13a review title', latestReport: { text: U13A.copy.report('review'), at: U13A.at + 2 } }),
  ])
  const view = pageView(tab)
  await openCompleted(tab)
  const expected = [
    { n: 1, sessionId: 'session-fbtest-u13a-done', version: 12, status: 'done', closed: true },
    { n: 2, sessionId: 'session-fbtest-u13a-dropped', version: 9, status: 'dropped', closed: true },
  ]
  for (const item of expected) {
    const row = rowOf(tab, item.n)
    assert.ok(row, 'closed row ' + item.n + ' is shown')
    const toggle = detailsToggle(row)
    assert.ok(toggle, 'closed row ' + item.n + ' has a details disclosure')
    await tab.press(toggle, 'details toggle ' + item.n)
    const report = reportsFor([rowOf(tab, item.n)], id(item.n))[0]
    assert.ok(report, 'opened closed row ' + item.n + ' shows its report entry')
    assert.ok(textOf(report).includes(U13A.copy.report(item.status)), 'report shows its text')
    tab.answer(U13A.route.taskSession, () => ({
      status: U13A.status.ok,
      json: { ok: true, taskId: id(item.n), sessionId: item.sessionId },
    }))
    const before = tab.fetches().length
    await clickBubbling(tab, report, pointer)
    assert.equal(lookupCalls(tab, before).length, 1, 'closed report ' + item.n + ' made one lookup')
    assert.deepEqual(plain(view.opens.at(-1)), { taskId: id(item.n), sessionId: item.sessionId }, 'closed report ' + item.n + ' openTask is exact { taskId, sessionId }')
    assert.deepEqual(lastSync(view, 'closed report ' + item.n), [{ taskId: id(item.n), version: item.version, status: item.status, closed: item.closed }], 'closed report ' + item.n + ' syncTasks carries live version/status/closed')
    assert.deepEqual(forbiddenCalls(tab, before), [], 'closed report ' + item.n + ' issues no reopen or unarchive request')
  }
  const openReport = reportsFor(tab.tree(), id(3))[0]
  assert.ok(openReport, 'awaiting_review card shows its report entry')
  tab.answer(U13A.route.taskSession, () => ({
    status: U13A.status.ok,
    json: { ok: true, taskId: id(3), sessionId: 'session-fbtest-u13a-review' },
  }))
  const beforeReview = tab.fetches().length
  await clickBubbling(tab, openReport, pointer)
  assert.deepEqual(plain(view.opens.at(-1)), { taskId: id(3), sessionId: 'session-fbtest-u13a-review' }, 'awaiting_review openTask is exact { taskId, sessionId }')
  assert.deepEqual(lastSync(view, 'awaiting_review report'), [{ taskId: id(3), version: 4, status: 'awaiting_review', closed: false }], 'awaiting_review open card syncs closed:false')
  assert.deepEqual(forbiddenCalls(tab, beforeReview), [], 'awaiting_review report activation issues no reopen or unarchive request')
  assert.deepEqual(forbiddenCalls(tab), [], 'viewing and navigating issued no reopen or unarchive request at all')
})
