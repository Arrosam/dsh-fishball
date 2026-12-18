/**
 * U13 "Open the task session from its report" — taskboard browser-half rows (the published ./client in the
 * scripted page, no browser). Written from the split task U13 requirements and the published taskboard
 * contract alone:
 * - the latest report is a standalone keyboard-activatable entry (native button / semantic control), separate
 *   from the card's quote action: activating it never inserts a quote or shows the Quoted tip;
 * - activating it asks the owner-only task-session lookup BY TASK ID (never title, report text or work-session
 *   list order), checks the answer names this task and a non-blank session, then asks fishball-page's view
 *   service to open that pair; failures show one outcome line and open nothing, with no fallback to another
 *   card or main;
 * - only the latest report activation's answer is used (rapid switches and an unmounted board ignore stale
 *   answers), and a stale page-open result cannot overwrite a newer success;
 * - the report is absent for no/blank/malformed report data; a closed card's report works inside its details
 *   disclosure; the board tab and its header entry remain main-only (a task session gets neither).
 *
 * Techniques: EP/BVA (report text absent, empty, whitespace, non-string; lookup status/body fields),
 * decision table (lookup result x page-open result -> open / refusal), state transitions (pending lookup,
 * rapid A -> B -> A switches, unmount while pending, pending page-open result superseded).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { DISCLOSE, FIXTURE, HARNESS, HOOK, Q } from './view/constants.mjs'
import { P, clickBubbling, id, norm, onBoard, openCompleted, parentsOf, quoteOf, rowOf, show } from './view/board-readers.mjs'
import { boardTab, board } from './view/page.mjs'

const U13 = Object.freeze({
  report: 'data-fishball-report',
  reportTask: 'data-fishball-report-task',
  route: Object.freeze({ taskSession: '/api/fishball-taskboard/task-session', pathname: '/api/fishball-taskboard/task-session', param: 'taskId' }),
  pageService: 'fishballPageView',
  headerSlot: 'conversation.session.header.actions',
  headerId: 'fishball-taskboard',
  copy: Object.freeze({
    unavailable: 'Not done: this task session is not available right now.',
    foreign: 'The task board belongs to Fishball.',
    quoted: /^Quoted$/,
  }),
  session: Object.freeze({ a: 'session-fbtest-u13-task-a', b: 'session-fbtest-u13-task-b', c: 'session-fbtest-u13-task-c' }),
  status: Object.freeze({ ok: HARNESS.ok, badRequest: 400, conflict: 409, unavailable: 503 }),
  at: 1_765_000_000_000,
  title: 'fbtest u13 same title',
  marker: Object.freeze({
    a: 'fbtest u13 report alpha', b: 'fbtest u13 report beta', old: 'fbtest u13 old report',
    note: 'fbtest u13 note marker', activity: 'fbtest u13 activity marker', closed: 'fbtest u13 closed report',
  }),
})

const reportsIn = (nodes) => findAll(nodes, (n) => n.props?.[U13.report] !== undefined && n.props[U13.report] !== false)
const reportsFor = (nodes, taskId) => reportsIn(nodes).filter((n) => String(n.props?.[U13.reportTask]) === String(taskId))
const reportOf = (tab, n) => reportsFor(tab.tree(), id(n))[0]
const reportInRow = (tab, n) => reportsFor([rowOf(tab, n)], id(n))[0]
const plain = (value) => JSON.parse(JSON.stringify(value))
const summary = (n) => ({ tag: n?.tag, report: n?.props?.[U13.report], reportTask: n?.props?.[U13.reportTask], quote: n?.props?.[Q.hook.quote], role: n?.props?.role, type: n?.props?.type })
const outcomeLines = (tab) => [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm)
const unavailableShown = (tab) => outcomeLines(tab).some((line) => line.includes(norm(U13.copy.unavailable)))
const lookupCalls = (tab, from = 0) => tab.fetches().slice(from).filter((call) => call.path === U13.route.pathname)
const validAnswer = (taskId, sessionId) => () => ({ status: U13.status.ok, json: { ok: true, taskId, sessionId } })
const pointer = Object.freeze({ detail: 1, clientX: 120, clientY: 180 })
const detailsToggle = (row) => findAll([row], (n) => n.tag === HOOK.button && n.props?.[DISCLOSE.hook.expanded] !== undefined)[0]
const deferred = () => {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

/**
 * Install fishball-page's public client view service (the task board asks it to show a verified target).
 * Answers record every target; `state.result` is returned (a boolean or a promise), `state.throws` throws.
 */
function pageView(tab) {
  const state = { calls: [], result: true, throws: false }
  tab.world.services[U13.pageService] = {
    openTask(target) {
      state.calls.push(target)
      if (state.throws) throw new Error('fbtest: page refused')
      return state.result
    },
  }
  tab.world.root.provide(U13.pageService, tab.world.services[U13.pageService])
  return state
}

/** The report entry is its own control, not the card or its quote button, and is keyboard-activatable. */
function assertReportControl(tab, node, taskId, text) {
  assert.ok(node, 'one report entry for ' + taskId + ': ' + show(reportsIn(tab.tree()).map(summary)))
  assert.ok(node.props?.[U13.report] !== undefined && node.props[U13.report] !== false, 'carries ' + U13.report + ': ' + show(summary(node)))
  assert.equal(String(node.props?.[U13.reportTask]), String(taskId), 'names its task id: ' + show(summary(node)))
  assert.notEqual(node, rowOf(tab, 1), 'the report is not the whole card')
  // Not inside the card's quote button and does not contain one.
  const parents = parentsOf(tab)
  for (let at = node; at; at = parents.get(at)) {
    assert.equal(at.props?.[Q.hook.quote], undefined, 'report sits outside the quote button: ' + show(summary(at)))
  }
  assert.deepEqual(findAll([node], (n) => n.props?.[Q.hook.quote] !== undefined).map((n) => n.props[Q.hook.quote]), [], 'no quote control inside the report')
  assert.notEqual(node.props.disabled, true, 'report control is not disabled')
  const nativeButton = node.tag === HOOK.button && !['submit', 'reset'].includes(String(node.props.type ?? ''))
  const semanticButton = node.props.role === 'button' && Number.isInteger(node.props.tabIndex) && node.props.tabIndex >= 0 && (typeof node.props.onKeyDown === 'function' || typeof node.props.onKeyUp === 'function')
  assert.ok(nativeButton || semanticButton, 'report is a keyboard-activatable native button or semantic button: ' + show(summary(node)))
  const shown = norm(textOf(node))
  assert.ok(shown.includes(norm(text)), 'report shows its latest text: ' + show(shown))
  return node
}

/** Browser-like keyboard activation: Enter/Space on a native button synthesize a click; a semantic control handles the key. */
async function activateReportByKey(tab, node, key) {
  assert.ok(node, 'a report control for keyboard ' + key)
  if (node.tag === HOOK.button) {
    // A native button's Enter and Space activation is a click, bubbling through the card.
    await clickBubbling(tab, node, { detail: 0, clientX: 0, clientY: 0 })
    return
  }
  let handled = false
  const event = {
    key, code: key, repeat: false, detail: 0, currentTarget: node, target: node, nativeEvent: { isComposing: false },
    preventDefault() { handled = true }, stopPropagation() { handled = true },
  }
  node.props.onKeyDown?.(event)
  if (key === ' ' || key === 'Space') node.props.onKeyUp?.(event)
  await tab.settle()
  assert.ok(handled, 'semantic report control handles ' + key)
}

function mountHeader(tab, sessionId) {
  const entry = tab.world.entries(U13.headerSlot).find((e) => e.options.id === U13.headerId || e.options.key === U13.headerId)
  assert.ok(entry, 'the task board registers its header entry: ' + show(tab.world.entries(U13.headerSlot).map((e) => e.options)))
  const key = 'u13-header-' + sessionId
  tab.world.shim.mount(key, () => tab.world.renderEntry(entry, { sessionId }))
  return {
    nodes: () => tab.world.shim.treeOf(key) ?? [],
    async unmount() { tab.world.shim.unmountRoot(key); await tab.settle() },
  }
}

caseTest('U13-V-1', 'report entry and click', 'the report is its own keyboard-activatable native/semantic control outside the quote button; clicking it with bubbling asks GET task-session by task id only (never title/report/session text), then opens the verified {taskId, sessionId} through fishballPageView and never quotes the card', async (c) => {
  const tab = await onBoard(c, [
    P(1, 'in_progress', { title: U13.title, note: U13.marker.note, latestReport: { text: U13.marker.a, at: U13.at }, activity: [{ kind: 'update', text: U13.marker.activity, at: 1 }] }),
    P(2, 'blocked', { title: U13.title, note: '', latestReport: { text: U13.marker.b, at: U13.at + 1 } }),
    P(3, 'in_progress', { title: U13.title, note: U13.marker.note }),
  ])
  const view = pageView(tab)
  assert.equal(reportsIn(tab.tree()).length, 2, 'one report per report-bearing task only: ' + show(reportsIn(tab.tree()).map((n) => n.props[U13.reportTask])))
  const reportA = assertReportControl(tab, reportOf(tab, 1), id(1), U13.marker.a)
  assertReportControl(tab, reportOf(tab, 2), id(2), U13.marker.b)
  assert.deepEqual(reportsFor(tab.tree(), id(3)), [], 'a task with no report has no report entry')
  for (const bad of [U13.marker.old, U13.marker.note, U13.marker.activity, U13.marker.b]) {
    assert.ok(!norm(textOf(reportA)).includes(norm(bad)), 'the report entry shows only its latest report text, not ' + show(bad))
  }
  tab.answer(U13.route.taskSession, validAnswer(id(1), U13.session.a))
  const before = tab.fetches().length
  await clickBubbling(tab, reportA, pointer)
  assert.deepEqual(tab.quotes.calls, [], 'activating the report never inserts a quote')
  assert.deepEqual(tab.lines(Q.role.status).filter((line) => U13.copy.quoted.test(norm(line))), [], 'no Quoted tip/line')
  const fetches = lookupCalls(tab, before)
  assert.equal(fetches.length, 1, 'one lookup request: ' + show(tab.fetches().slice(before).map((f) => f.method + ' ' + f.url)))
  const [call] = fetches
  assert.equal(call.method, 'GET', 'the lookup is a GET')
  const url = new URL(call.url)
  assert.equal(url.pathname, U13.route.pathname, 'lookup route')
  assert.equal(url.searchParams.get(U13.route.param), id(1), 'lookup names the task id: ' + call.url)
  assert.equal(url.search, '?' + U13.route.param + '=' + encodeURIComponent(id(1)), 'the lookup carries only the task id: ' + call.url)
  for (const bad of [U13.title, U13.marker.a, U13.marker.b, U13.session.a, U13.session.b, FIXTURE.manager, 'session-fbtest']) {
    assert.ok(!call.url.includes(bad), 'lookup URL never carries ' + show(bad) + ': ' + call.url)
  }
  assert.deepEqual(plain(view.calls), [{ taskId: id(1), sessionId: U13.session.a }], 'the verified pair is opened once through fishballPageView')
  assert.ok(!unavailableShown(tab), 'no refusal line on success: ' + show(outcomeLines(tab)))
  assert.ok(rowOf(tab, 1) && rowOf(tab, 2) && rowOf(tab, 3), 'the board remains on the same Project screen')
  // Control: the quote button still quotes.
  await tab.press(quoteOf(tab, 1), 'quote 1')
  assert.equal(tab.quotes.calls.length, 1, 'precondition: quoting itself still works')
})

for (const key of ['Enter', 'Space']) {
  caseTest('U13-V-2', 'keyboard ' + key, 'keyboard activation with ' + key + ' on the report entry opens the verified task session once and never quotes the card', async (c) => {
    const tab = await onBoard(c, [P(1, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.a, at: U13.at } })])
    const view = pageView(tab)
    const report = assertReportControl(tab, reportOf(tab, 1), id(1), U13.marker.a)
    tab.answer(U13.route.taskSession, validAnswer(id(1), U13.session.a))
    await activateReportByKey(tab, report, key)
    assert.deepEqual(tab.quotes.calls, [], key + ': never quotes')
    assert.equal(lookupCalls(tab).length, 1, key + ': one lookup')
    assert.deepEqual(plain(view.calls), [{ taskId: id(1), sessionId: U13.session.a }], key + ': opens the verified pair once')
    assert.ok(!unavailableShown(tab), key + ': no refusal line')
  })
}

caseTest('U13-V-3', 'closed task report', 'a closed card with a report and no note has a details disclosure whose opened report entry is a keyboard-activatable control that opens that task session and does not quote; a closed card without a report has none', async (c) => {
  const tab = await onBoard(c, [
    P(1, 'done', { title: U13.title, note: '', latestReport: { text: U13.marker.closed, at: U13.at }, activity: [{ kind: 'update', text: U13.marker.activity, at: 1 }] }),
    P(2, 'dropped', { title: U13.title, note: U13.marker.note, latestReport: { text: U13.marker.b, at: U13.at + 1 } }),
    P(3, 'done', { title: U13.title, note: '' }),
  ])
  const view = pageView(tab)
  await openCompleted(tab)
  const toggle = detailsToggle(rowOf(tab, 1))
  assert.ok(toggle, 'closed card with a report and no note has a details disclosure')
  assert.deepEqual(reportsFor([rowOf(tab, 1)], id(1)), [], 'before opening, the condensed row shows no report entry')
  await tab.press(toggle, 'details toggle')
  const region = findAll([rowOf(tab, 1)], (n) => n.props?.[DISCLOSE.hook.details] !== undefined)[0]
  assert.ok(region, 'details region of closed card 1 is open')
  const report = reportInRow(tab, 1)
  assert.ok(report, 'the opened closed card has its report entry: ' + show(ownTextOrEmpty(rowOf(tab, 1))))
  assertReportControl(tab, report, id(1), U13.marker.closed)
  assert.ok(!norm(textOf(report)).includes(norm(U13.marker.activity)), 'report shows only the latest report text')
  tab.answer(U13.route.taskSession, validAnswer(id(1), U13.session.c))
  await clickBubbling(tab, report, pointer)
  assert.deepEqual(tab.quotes.calls, [], 'closed report activation never quotes')
  assert.equal(lookupCalls(tab).length, 1, 'closed card lookup once')
  assert.deepEqual(plain(view.calls), [{ taskId: id(1), sessionId: U13.session.c }], 'closed card opens its task session')
  assert.ok(!unavailableShown(tab), 'no refusal line')
  // A closed card without a report renders no report entry (with or without opening its disclosure).
  const emptyRow = rowOf(tab, 3)
  const emptyToggle = detailsToggle(emptyRow)
  if (emptyToggle) {
    await tab.press(emptyToggle, 'details toggle 3')
    assert.deepEqual(reportsFor([rowOf(tab, 3)], id(3)), [], 'closed card without report renders none even when its details open')
  } else {
    assert.deepEqual(reportsFor([emptyRow], id(3)), [], 'closed card without report has no report entry')
  }
})
function ownTextOrEmpty(node) { return node ? textOf(node) : '' }

caseTest('U13-V-4', 'absent and blank reports', 'report missing, null, empty, whitespace-only or non-string text renders no report entry at all and no fetch/navigation is attempted', async (c) => {
  const tab = await onBoard(c, [
    P(1, 'in_progress', { title: U13.title }),
    P(2, 'in_progress', { title: U13.title, latestReport: { text: '', at: U13.at } }),
    P(3, 'in_progress', { title: U13.title, latestReport: { text: '   ', at: U13.at } }),
    P(4, 'blocked', { title: U13.title, latestReport: { text: ' \t\r\n ', at: U13.at }, note: U13.marker.note }),
    P(5, 'in_progress', { title: U13.title, latestReport: { text: null, at: U13.at } }),
    P(6, 'in_progress', { title: U13.title, latestReport: { at: U13.at } }),
    P(7, 'in_progress', { title: U13.title, latestReport: { text: 42, at: U13.at } }),
    P(8, 'in_progress', { title: U13.title, latestReport: null }),
  ])
  const view = pageView(tab)
  assert.deepEqual(reportsIn(tab.tree()).map((n) => n.props[U13.reportTask]), [], 'no report entry for absent/blank/malformed report data')
  for (let n = 1; n <= 8; n += 1) assert.deepEqual(reportsIn([rowOf(tab, n)]), [], 'task ' + n + ' has no report entry')
  assert.deepEqual(tab.fetches().filter((call) => call.path === U13.route.pathname), [], 'no lookup request')
  assert.deepEqual(view.calls, [], 'no page navigation')
  assert.ok(!unavailableShown(tab), 'no refusal line')
})

caseTest('U13-V-5', 'lookup verification', 'the report opens only after the lookup answer names THIS task id and a non-blank sessionId with HTTP 200 and ok:true; every refusal/invalid answer opens nothing and shows one outcome line, with no quote and no fallback; page-open false, throw, rejection or absence of the page view service likewise opens nothing and shows the refusal line', async (c) => {
  const tab = await onBoard(c, [
    P(1, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.a, at: U13.at } }),
    P(2, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.b, at: U13.at } }),
  ])
  const view = pageView(tab)
  const report = assertReportControl(tab, reportOf(tab, 1), id(1), U13.marker.a)
  // Pending lookup: nothing opens before the answer arrives.
  const held = deferred()
  tab.answer(U13.route.taskSession, () => held.promise)
  await clickBubbling(tab, report, pointer)
  assert.deepEqual(view.calls, [], 'pending lookup opens nothing')
  held.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: U13.session.a } })
  await tab.settle()
  assert.deepEqual(plain(view.calls), [{ taskId: id(1), sessionId: U13.session.a }], 'after the valid answer the verified pair opens')
  assert.ok(!unavailableShown(tab), 'no outcome line on the valid answer')

  // Decision table: lookup answer x expected result. Each row is fresh on the same board.
  const answers = [
    ['HTTP 503 board-unavailable', { status: U13.status.unavailable, json: { ok: false, code: 'board-unavailable' } }],
    ['HTTP 409 TASK_SESSION_UNAVAILABLE', { status: U13.status.conflict, json: { ok: false, code: 'TASK_SESSION_UNAVAILABLE' } }],
    ['HTTP 400 invalid-input', { status: U13.status.badRequest, json: { ok: false, code: 'invalid-input', field: 'taskId' } }],
    ['HTTP 200 ok:false', { status: U13.status.ok, json: { ok: false, code: 'TASK_SESSION_UNAVAILABLE' } }],
    ['HTTP 200 wrong task id', { status: U13.status.ok, json: { ok: true, taskId: id(2), sessionId: U13.session.b } }],
    ['HTTP 200 missing task id', { status: U13.status.ok, json: { ok: true, sessionId: U13.session.a } }],
    ['HTTP 200 missing session id', { status: U13.status.ok, json: { ok: true, taskId: id(1) } }],
    ['HTTP 200 empty session id', { status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: '' } }],
    ['HTTP 200 whitespace session id', { status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: ' \t ' } }],
    ['HTTP 200 null session id', { status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: null } }],
    ['HTTP 200 numeric session id', { status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: 42 } }],
    ['HTTP 200 array session id', { status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: [U13.session.a] } }],
    ['network failure', 'reject'],
  ]
  for (const [label, answer] of answers) {
    const before = [view.calls.length, lookupCalls(tab).length]
    tab.answer(U13.route.taskSession, () => answer)
    await clickBubbling(tab, report, pointer)
    assert.equal(view.calls.length, before[0], label + ': opens nothing')
    assert.equal(lookupCalls(tab).length, before[1] + 1, label + ': one lookup request')
    assert.ok(unavailableShown(tab), label + ': shows the unavailable outcome line: ' + show(outcomeLines(tab)))
    assert.deepEqual(tab.quotes.calls, [], label + ': never quotes')
    assert.equal(tab.byAttr(Q.hook.task).length, 2, label + ': board stays on its screen')
  }

  // Valid lookup, then fishball-page refuses / throws / rejects / is absent.
  const pageOutcomes = [
    ['page returns false', () => { view.result = false; view.throws = false; view.calls.length = 0 }],
    ['page returns Promise.resolve(false)', () => { view.result = Promise.resolve(false); view.throws = false; view.calls.length = 0 }],
    ['page throws', () => { view.result = true; view.throws = true; view.calls.length = 0 }],
    ['page returns a rejected promise', () => { view.result = Promise.reject(new Error('fbtest: page open rejected')); view.throws = false; view.calls.length = 0 }],
  ]
  for (const [label, arm] of pageOutcomes) {
    arm()
    tab.answer(U13.route.taskSession, validAnswer(id(1), U13.session.a))
    await clickBubbling(tab, report, pointer)
    assert.equal(view.calls.length, 1, label + ': the page was asked once')
    assert.ok(unavailableShown(tab), label + ': shows the unavailable outcome line: ' + show(outcomeLines(tab)))
    assert.deepEqual(tab.quotes.calls, [], label + ': never quotes')
  }
  // No fishballPageView service at all: no crash, refusal line, no quote.
  const bare = await onBoard(c, [P(1, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.a, at: U13.at } })])
  bare.answer(U13.route.taskSession, validAnswer(id(1), U13.session.a))
  await clickBubbling(bare, assertReportControl(bare, reportOf(bare, 1), id(1), U13.marker.a), pointer)
  assert.ok(unavailableShown(bare), 'missing page view service: shows the unavailable outcome line: ' + show(outcomeLines(bare)))
  assert.deepEqual(bare.quotes.calls, [], 'missing page view service: never quotes')
})

caseTest('U13-V-6', 'stale lookup and rapid switches', 'only the latest report activation answer is used: pending A then B resolves only B; A answered first is ignored; rapid A(old binding) -> B -> A(new binding) opens only the latest A pair; an unmounted board ignores a late answer; a stale page-open result cannot overwrite a newer success', async (c) => {
  const tasks = [
    P(1, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.a, at: U13.at } }),
    P(2, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.b, at: U13.at } }),
  ]
  // A then B, B answers first: only B opens; late A is ignored.
  {
    const tab = await onBoard(c, tasks)
    const view = pageView(tab)
    const [reportA, reportB] = [reportOf(tab, 1), reportOf(tab, 2)]
    const a = deferred(), b = deferred()
    tab.answer(U13.route.taskSession, (call) => {
      const taskId = new URL(call.url).searchParams.get(U13.route.param)
      return taskId === id(1) ? a.promise : b.promise
    })
    await clickBubbling(tab, reportA, pointer)
    await clickBubbling(tab, reportB, pointer)
    assert.equal(lookupCalls(tab).length, 2, 'both lookups in flight')
    assert.deepEqual(view.calls, [], 'nothing opens while both answers are pending')
    b.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(2), sessionId: U13.session.b } })
    await tab.settle()
    assert.deepEqual(plain(view.calls), [{ taskId: id(2), sessionId: U13.session.b }], 'the latest activation B opens')
    a.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: U13.session.a } })
    await tab.settle()
    assert.deepEqual(plain(view.calls), [{ taskId: id(2), sessionId: U13.session.b }], 'the older A answer is ignored after B opened')
    assert.ok(!unavailableShown(tab), 'no refusal line from the stale answer: ' + show(outcomeLines(tab)))
    assert.deepEqual(tab.quotes.calls, [], 'no quote')
  }
  // A then B, A answers first: still no open until B; late B? B answers opens; only B.
  {
    const tab = await onBoard(c, tasks)
    const view = pageView(tab)
    const a = deferred(), b = deferred()
    tab.answer(U13.route.taskSession, (call) => new URL(call.url).searchParams.get(U13.route.param) === id(1) ? a.promise : b.promise)
    await clickBubbling(tab, reportOf(tab, 1), pointer)
    await clickBubbling(tab, reportOf(tab, 2), pointer)
    a.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: U13.session.a } })
    await tab.settle()
    assert.deepEqual(view.calls, [], 'older A answered while B is the latest click opens nothing')
    b.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(2), sessionId: U13.session.b } })
    await tab.settle()
    assert.deepEqual(plain(view.calls), [{ taskId: id(2), sessionId: U13.session.b }], 'the latest activation B opens')
  }
  // Rapid A (old binding S_A) -> B -> A (binding changed to S_C): the first A and B answers are stale; only the latest A opens S_C.
  {
    const tab = await onBoard(c, tasks)
    const view = pageView(tab)
    const [first, second, third] = [deferred(), deferred(), deferred()]
    let call = 0
    tab.answer(U13.route.taskSession, () => [first.promise, second.promise, third.promise][call++])
    const reportA = assertReportControl(tab, reportOf(tab, 1), id(1), U13.marker.a)
    await clickBubbling(tab, reportA, pointer)
    await clickBubbling(tab, reportOf(tab, 2), pointer)
    await clickBubbling(tab, reportA, pointer)
    assert.equal(lookupCalls(tab).length, 3, 'three rapid clicks made three lookups')
    first.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: U13.session.a } })
    await tab.settle()
    assert.deepEqual(view.calls, [], 'the first (stale) A answer opens nothing')
    second.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(2), sessionId: U13.session.b } })
    await tab.settle()
    assert.deepEqual(view.calls, [], 'the stale B answer opens nothing')
    third.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: U13.session.c } })
    await tab.settle()
    assert.deepEqual(plain(view.calls), [{ taskId: id(1), sessionId: U13.session.c }], 'only the latest click opens the current binding')
    assert.ok(!unavailableShown(tab), 'no refusal line')
  }
  // Unmounted board: a late answer does nothing.
  {
    const tab = await onBoard(c, tasks)
    const view = pageView(tab)
    const a = deferred()
    tab.answer(U13.route.taskSession, () => a.promise)
    await clickBubbling(tab, reportOf(tab, 1), pointer)
    await tab.unmount()
    a.resolve({ status: U13.status.ok, json: { ok: true, taskId: id(1), sessionId: U13.session.a } })
    await tab.settle()
    assert.deepEqual(view.calls, [], 'an unmounted board opens nothing from the late answer')
  }
  // Page-open result race: A's page open stays pending while B opens; A's late false cannot replace B's success.
  {
    const tab = await onBoard(c, tasks)
    const view = pageView(tab)
    const held = deferred()
    let calls = 0
    view.result = undefined
    const impl = tab.world.services[U13.pageService]
    impl.openTask = (target) => {
      view.calls.push(target)
      calls += 1
      return calls === 1 ? held.promise : true
    }
    // First click A -> lookup answers immediately -> page openTask A returns held promise.
    tab.answer(U13.route.taskSession, (call) => {
      const taskId = new URL(call.url).searchParams.get(U13.route.param)
      return { status: U13.status.ok, json: { ok: true, taskId, sessionId: taskId === id(1) ? U13.session.a : U13.session.b } }
    })
    await clickBubbling(tab, reportOf(tab, 1), pointer)
    assert.equal(view.calls.length, 1, 'A opened the page once (pending)')
    await clickBubbling(tab, reportOf(tab, 2), pointer)
    assert.equal(view.calls.length, 2, 'B opened the page once')
    assert.ok(!unavailableShown(tab), 'B success shows no refusal')
    held.resolve(false)
    await tab.settle()
    assert.equal(view.calls.length, 2, 'no extra page open')
    assert.ok(!unavailableShown(tab), 'the stale A false result does not overwrite B success: ' + show(outcomeLines(tab)))
  }
})

caseTest('U13-V-8', 'same-title invalid binding then restore', "with same-title tasks A and B and A invalid binding, clicking A report (a 409 TASK_SESSION_UNAVAILABLE lookup for A) enters neither B nor main and shows the refusal line; after A valid binding is restored, selecting A again opens A current session, not B", async (c) => {
  const tab = await onBoard(c, [
    P(1, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.a, at: U13.at } }),
    P(2, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.b, at: U13.at } }),
  ])
  const view = pageView(tab)
  const reportA = assertReportControl(tab, reportOf(tab, 1), id(1), U13.marker.a)
  const reportB = assertReportControl(tab, reportOf(tab, 2), id(2), U13.marker.b)
  tab.answer(U13.route.taskSession, (call) => {
    const taskId = new URL(call.url).searchParams.get(U13.route.param)
    // A has no valid binding now; B is valid. The answer is keyed on the requested task id.
    return taskId === id(1)
      ? { status: U13.status.conflict, json: { ok: false, code: 'TASK_SESSION_UNAVAILABLE', field: 'taskId' } }
      : validAnswer(id(2), U13.session.b)()
  })
  await clickBubbling(tab, reportA, pointer)
  assert.deepEqual(view.calls, [], 'an unbound same-title A enters neither B nor main')
  assert.ok(unavailableShown(tab), 'one refusal line: ' + show(outcomeLines(tab)))
  assert.deepEqual(tab.quotes.calls, [], 'never quotes')
  const [lookup] = lookupCalls(tab)
  assert.equal(new URL(lookup.url).searchParams.get(U13.route.param), id(1), 'only A was looked up')
  assert.ok(!lookup.url.includes(encodeURIComponent(id(2))), 'B was never asked for')
  // Restore A's valid binding: selecting A again opens A's current session, never B's or main's.
  tab.answer(U13.route.taskSession, (call) => {
    const taskId = new URL(call.url).searchParams.get(U13.route.param)
    return taskId === id(1) ? validAnswer(id(1), U13.session.c)() : validAnswer(id(2), U13.session.b)()
  })
  await clickBubbling(tab, reportA, pointer)
  assert.deepEqual(plain(view.calls), [{ taskId: id(1), sessionId: U13.session.c }], "restored A opens A valid session")
  assert.ok(!unavailableShown(tab), 'the refusal line clears on success: ' + show(outcomeLines(tab)))
  assert.deepEqual(tab.quotes.calls, [], 'never quotes')
  // A same-title B still resolves its own report independently.
  await clickBubbling(tab, reportB, pointer)
  assert.deepEqual(plain(view.calls), [
    { taskId: id(1), sessionId: U13.session.c },
    { taskId: id(2), sessionId: U13.session.b },
  ], "B report opens B own session")
})

caseTest('U13-V-7', 'main-only tab and header', 'the task board tab and its conversation header entry belong to the main session only: a task session sees the foreign-board notice with no task rows, report entry or quote button, and its header entry renders nothing; the manager conversation gets both and its header entry opens the board tab', async (c) => {
  const tasks = [P(1, 'in_progress', { title: U13.title, latestReport: { text: U13.marker.a, at: U13.at } })]
  // Main conversation: board and header entry are present; the header button opens the board tab.
  const main = await boardTab(c, { sessionId: FIXTURE.manager })
  await main.deliver(board(tasks))
  assert.equal(main.byAttr(Q.hook.task).length, 1, 'main sees the task row')
  assert.ok(reportOf(main, 1), 'main sees the report entry')
  const headerMain = mountHeader(main, FIXTURE.manager)
  await main.settle()
  const mainButtons = findAll(headerMain.nodes(), (n) => n.tag === HOOK.button)
  assert.equal(mainButtons.length, 1, 'main conversation has the header entry button: ' + show(headerMain.nodes().map((n) => [n.tag, n.props])))
  const opened = []
  main.world.services.sidebarRight.openTab = (kind) => opened.push(kind)
  await main.press(mainButtons[0], 'header entry')
  assert.deepEqual(opened, ['fishball-taskboard'], 'the header entry opens the task board tab in main')
  await headerMain.unmount()

  // Task session (not main): no board data, no report entry/quote, foreign notice, no header entry.
  const taskTab = await onBoard(c, tasks, { sessionId: U13.session.a, open: null })
  const view = pageView(taskTab)
  assert.equal(taskTab.byAttr(Q.hook.task).length, 0, 'task session sees no task row')
  assert.deepEqual(reportsIn(taskTab.tree()), [], 'task session sees no report entry')
  assert.equal(taskTab.byAttr(Q.hook.quote).length, 0, 'task session sees no quote button')
  assert.deepEqual(taskTab.byAttr(HOOK.action), [], 'task session sees no board action controls')
  assert.ok(norm(taskTab.text()).includes(norm(U13.copy.foreign)), 'task session shows the foreign-board notice: ' + show(norm(taskTab.text()).slice(0, 200)))
  assert.ok(!norm(taskTab.text()).includes(norm(U13.marker.a)), 'task session shows no report text from main board data')
  const headerTask = mountHeader(taskTab, U13.session.a)
  await taskTab.settle()
  assert.deepEqual(headerTask.nodes(), [], 'task session has no header entry: ' + show(headerTask.nodes().map((n) => [n.tag, n.props])))
  assert.deepEqual(view.calls, [], 'no page navigation on mount')
})
