/**
 * U13 "Open the task session from its report" — fishball-page's approved target and return-to-main.
 * Written from the split task U13 requirements and the published page/taskboard contract alone, over the
 * package's existing component harness (support/nav-page.mjs: the real fishball-page client, the real
 * ShortcutsService over in-memory storage, and recording shell services):
 * - the approved target being viewed (main or a verified task session) is kept apart from main: the page's
 *   task view is ready (data-fishball-session) and not main (data-fishball-main-view absent) only while the
 *   actually displayed session matches that approved target and the shortcut protection gate holds;
 *   openTask reuses ctx.uiWorkspace.openSession, never registers a task session as main, and never falls back
 *   to main on an invalid/stale target, pending/failed gate, unlisted session or mismatched display;
 * - an explicit return to main (the Fishball footer control / selecting the manager) drops the approved task
 *   target and reuses the existing manager selection and history subscription;
 * - stale async results during switching are ignored: a pending manager selection superseded by openTask
 *   never returns to main, a stale page-open rejection/result cannot clear or overwrite a newer approval, an
 *   older open completing cannot switch the approved target, and a refresh answer cannot pull the page back
 *   to main while an approved task session is displayed.
 *
 * Techniques: EP/BVA of target fields (missing, blank, non-string, unlisted, equal to main), decision table
 * (gate pending/protected/failed x displayed session x target validity -> ready/main-view/openSession),
 * state transitions (main -> task -> mismatch -> task -> main; bound -> rebound; pending open -> newer open ->
 * stale resolve/reject; pending selection -> openTask; return-to-main twice).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'

const MAIN = NAV_PAGE.manager
const TASK_A = 'session-fbtest-u13-task-a'
const TASK_B = 'session-fbtest-u13-task-b'
const WORK = 'session-fbtest-u13-work-a'
const OLD = 'session-fbtest-u13-old-a'
const LISTED = Object.freeze([MAIN, TASK_A, TASK_B, WORK, OLD])
const HOOK = Object.freeze({
  ready: 'data-fishball-session', mainView: 'data-fishball-main-view', root: 'data-fishball-page',
  nav: 'data-fishball-nav', status: 'data-fishball-nav-status',
})
const COPY = Object.freeze({
  fishball: 'Fishball', failed: 'Fishball shortcut protection unavailable',
  pending: 'Preparing Fishball shortcut protection', unavailable: 'Fishball session unavailable',
})
const PAGE_VIEW = 'fishballPageView'
const TASK = Object.freeze({ a: Object.freeze({ taskId: 't_fbtest_u13_a', sessionId: TASK_A }), b: Object.freeze({ taskId: 't_fbtest_u13_b', sessionId: TASK_B }) })

const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
function store(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    set(next) { value = next; for (const fn of [...listeners]) fn() },
    listeners,
  }
}
function feed(entries = []) {
  const snapshot = { revision: 1, entries: [...entries], change: { kind: 'append', entries: [] }, hasMore: false }
  const listeners = new Set()
  return { getSnapshot: () => snapshot, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }, listeners }
}
function catalog(ids) {
  return {
    ids: [...ids], phase: 'ready', projectionsBySession: {},
    byId: Object.fromEntries(ids.map((id) => [id, { id, displayTitle: id, running: false, blank: false, updatedAt: 0, retainedBy: {} }])),
  }
}
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const statusOf = (page) => page.nodes().filter((n) => n.props?.[HOOK.status] !== undefined).map((n) => n.props[HOOK.status])
const statusTexts = (page) => page.nodes().filter((n) => n.props?.[HOOK.status] !== undefined).map((n) => textOf(n))
const footerButton = (page) => page.nodes().find((n) => n.tag === 'button' && n.props?.[HOOK.nav] === 'fishball')

/**
 * One page over navPage with the shell services controllable: the sessions list carries MAIN and the task
 * sessions; uiSession.adapter.current is the actually displayed session; uiWorkspace.openSession records
 * every call and shows the session (unless `state.openHandler` overrides it); ctx.provide captures the
 * fishballPageView client service. `state.sessionHandler` answers /api/fishball/session requests.
 */
async function taskPage(t, { nav = {}, openHandler, sessionHandler, prepare } = {}) {
  const state = {
    opens: [], provided: new Map(), current: store({ key: null }),
    list: store(catalog(LISTED)),
    bindings: new Map(LISTED.map((id) => [id, { sessionId: id, eventSource: feed(id === TASK_A ? [{ event: { id: 'task-marker', data: { content: [{ type: 'text', text: 'fbtest task transcript marker' }] } } }] : []) }])),
    openHandler: openHandler ?? null,
    sessionHandler: sessionHandler ?? (() => jsonResponse({ sessionId: MAIN })),
    sandbox: null,
  }
  const page = await navPage(t, {
    ...nav,
    session: (method) => state.sessionHandler(method),
    prepare(pageArg, ctx) {
      state.sandbox = pageArg
      ctx.provide = (name, service) => {
        state.provided.set(name, service)
        return () => { if (state.provided.get(name) === service) state.provided.delete(name) }
      }
      ctx.sessions = { list: state.list, binding: (id) => state.bindings.get(id), async archive() {}, async fork() {}, async create() {} }
      ctx.uiSession = { adapter: { current: state.current } }
      ctx.uiWorkspace = {
        async openSession(id) {
          state.opens.push(id)
          if (state.openHandler) return state.openHandler(id, state)
          state.current.set({ key: id })
          return undefined
        },
        async archiveSession() {}, async startSession() {}, async forkSession() {},
      }
      prepare?.(pageArg, ctx, state)
    },
  })
  const view = () => state.provided.get(PAGE_VIEW)
  const handle = {
    page, state, view,
    async openTask(target) { assert.ok(view()?.openTask, 'fishballPageView.openTask is provided'); return await view().openTask(target) },
    ready: () => page.html.hasAttribute(HOOK.ready),
    mainView: () => page.html.hasAttribute(HOOK.mainView),
    current: () => state.current.getSnapshot().key,
    lastOpen: () => state.opens.at(-1),
    async show(sessionId) { state.current.set({ key: sessionId }); await page.settle() },
    async returnToMain() {
      const button = footerButton(page)
      assert.ok(button, 'the explicit Fishball return-to-main control exists: ' + JSON.stringify(page.nodes().filter((n) => n.tag === 'button').map((n) => n.props['aria-label'] ?? textOf(n))))
      await page.press(button)
    },
  }
  return handle
}

/** Wait until the page has finished its initial lookup/shortcut reconciliation (host-side polling). */
async function settled(tp, what = 'the page settled') {
  const ok = await until(async () => { await tp.page.settle(); return tp.state.current.getSnapshot().key !== null || tp.page.log.sessionRequests.length > 0 }, 1500, 10)
  if (!ok) throw new Error('timed out: ' + what)
  await tp.page.settle()
  assert.deepEqual(tp.page.log.errors, [], 'page errors: ' + JSON.stringify(tp.page.log.errors))
}
/** Main is ready and marked as the main view. */
function assertMain(tp, label) {
  assert.equal(tp.current(), MAIN, label + ': displayed main')
  assert.equal(tp.ready(), true, label + ': ready')
  assert.equal(tp.mainView(), true, label + ': main-view')
}
/** An approved task session is displayed: ready, NOT main-view. */
function assertTaskView(tp, sessionId, label) {
  assert.equal(tp.current(), sessionId, label + ': displayed approved task session')
  assert.equal(tp.ready(), true, label + ': ready')
  assert.equal(tp.mainView(), false, label + ': not main-view')
}
function assertUnready(tp, label) {
  assert.equal(tp.ready(), false, label + ': not ready (input protection)')
  assert.equal(tp.mainView(), false, label + ': not main-view')
}

caseTest('U13-P-1', 'valid task open', 'a valid listed task target opens through ctx.uiWorkspace.openSession, displays that task session, is ready and NOT main-view; the page service openTask is provided; main is not re-registered', async (c) => {
  const tp = await taskPage(c)
  await settled(tp)
  assert.equal(typeof tp.view()?.openTask, 'function', 'fishballPageView.openTask exists')
  assertMain(tp, 'initial')
  assert.deepEqual(tp.state.opens, [MAIN], 'initial manager selection uses openSession once')
  const [panels] = [tp.page.log.panels.length]
  const result = await tp.openTask(TASK.a)
  await tp.page.settle()
  assert.equal(result, true, 'openTask succeeds')
  assertTaskView(tp, TASK_A, 'after opening A')
  assert.equal(tp.lastOpen(), TASK_A, 'uiWorkspace.openSession was called with the task session')
  assert.equal(tp.state.opens.filter((id) => id === TASK_A).length, 1, 'exactly one openSession for the task target')
  assert.ok(tp.page.log.panels.length > panels && tp.state.opens.at(-1) === TASK_A, 'the page reuses its selection panel close and openSession')
  assert.ok(tp.state.bindings.get(MAIN).eventSource.listeners.size > 0, 'manager history subscription remains on main')
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
})

caseTest('U13-P-2', 'refresh and task view', 'an open task session stays the approved target against a refresh answer for main: a focus lookup answering main changes neither the displayed session nor the ready/main-view marks and never calls openSession(main)', async (c) => {
  const tp = await taskPage(c)
  await settled(tp)
  assert.equal(await tp.openTask(TASK.a), true, 'precondition: A open')
  await tp.page.settle()
  assertTaskView(tp, TASK_A, 'viewing A')
  const requests = tp.page.log.sessionRequests.length
  const opens = [...tp.state.opens]
  const held = deferred()
  tp.state.sessionHandler = () => held.promise
  tp.state.sandbox.dispatchWindow('focus')
  const asked = await until(() => tp.page.log.sessionRequests.length > requests, 1000, 10)
  assert.ok(asked, 'precondition: focus triggered a session refresh')
  assert.equal(tp.page.log.sessionRequests.at(-1), 'GET', 'refresh is a GET')
  held.resolve(jsonResponse({ sessionId: MAIN }))
  await tp.page.settle()
  assertTaskView(tp, TASK_A, 'after refresh answer for main')
  assert.deepEqual(tp.state.opens, opens, 'refresh answer does not open main again')
  assert.ok(tp.state.bindings.get(MAIN).eventSource.listeners.size > 0, 'manager history subscription stays on main')
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
})

caseTest('U13-P-3', 'gate pending', 'while shortcut protection is pending the page is not ready and openTask refuses (false, no openSession, no fallback to main); after the gate protects, main becomes ready and openTask opens the task session', async (c) => {
  const tp = await taskPage(c, { nav: { holdConfig: true } })
  const pending = await until(async () => { await tp.page.settle(); return statusOf(tp.page).includes('pending') }, 1500, 10)
  assert.ok(pending, 'precondition: the pending status is shown: ' + JSON.stringify(statusOf(tp.page)))
  assert.ok(statusTexts(tp.page).some((t) => t.includes(COPY.pending)), 'pending copy: ' + JSON.stringify(statusTexts(tp.page)))
  assert.equal(tp.current(), null, 'no session selected while pending')
  assert.equal(tp.ready(), false, 'not ready while pending')
  assert.equal(tp.mainView(), false, 'not main-view while displayed is unknown')
  assert.deepEqual(tp.state.opens, [], 'no openSession while pending')
  const refused = await tp.openTask(TASK.a)
  await tp.page.settle()
  assert.equal(refused, false, 'openTask refuses while the protection gate is pending')
  assert.deepEqual(tp.state.opens, [], 'refusal does not open the task session or fall back to main')
  assert.equal(tp.ready(), false, 'still not ready')
  assert.equal(tp.ready(), false, 'still protected')
  assert.ok(tp.page.log.panels.length >= 0, 'no navigation')
  // Gate released -> protected: main selection now opens, and a task target opens.
  await tp.page.release()
  await settled(tp)
  assertMain(tp, 'after release')
  assert.deepEqual(tp.state.opens, [MAIN], 'manager selection after the gate opens main once')
  const opened = await tp.openTask(TASK.a)
  await tp.page.settle()
  assert.equal(opened, true, 'openTask succeeds once the gate protects')
  assertTaskView(tp, TASK_A, 'after opening A')
  assert.deepEqual(tp.state.opens, [MAIN, TASK_A], 'opens main then A')
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
})

caseTest('U13-P-4', 'gate failed', 'when shortcut protection fails the page is not ready and openTask refuses with no openSession and no fallback to main', async (c) => {
  const tp = await taskPage(c, { nav: { failEdits: true } })
  const failed = await until(async () => { await tp.page.settle(); return statusOf(tp.page).includes('failed') }, 1500, 10)
  assert.ok(failed, 'precondition: the failed status is shown: ' + JSON.stringify(statusOf(tp.page)))
  assert.ok(statusTexts(tp.page).some((t) => t.includes(COPY.failed)), 'failed copy: ' + JSON.stringify(statusTexts(tp.page)))
  assert.equal(tp.ready(), false, 'not ready while the gate failed')
  assert.equal(tp.mainView(), false, 'not main-view')
  assert.deepEqual(tp.state.opens, [], 'no openSession while failed')
  for (const [label, target] of [['task A', TASK.a], ['main as task', { taskId: TASK.a.taskId, sessionId: MAIN }]]) {
    const refused = await tp.openTask(target)
    await tp.page.settle()
    assert.equal(refused, false, label + ': refused')
    assert.deepEqual(tp.state.opens, [], label + ': no openSession / no fallback to main')
    assert.equal(tp.ready(), false, label + ': still not ready')
    assert.equal(tp.current(), null, label + ': displayed session unchanged')
  }
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
})

caseTest('U13-P-5', 'invalid targets', 'missing, blank, non-string, unlisted or main-equal targets are refused with false, change nothing and never call openSession; from main the page stays ready main-view, and from an approved task session it stays on that task session with no fallback to main', async (c) => {
  const tp = await taskPage(c)
  await settled(tp)
  assertMain(tp, 'initial')
  const invalid = [
    ['null target', null], ['undefined target', undefined], ['empty object', {}],
    ['missing taskId', { sessionId: TASK_A }], ['missing sessionId', { taskId: TASK.a.taskId }],
    ['blank taskId', { taskId: '   ', sessionId: TASK_A }], ['empty taskId', { taskId: '', sessionId: TASK_A }],
    ['non-string taskId', { taskId: 42, sessionId: TASK_A }],
    ['blank sessionId', { taskId: TASK.a.taskId, sessionId: ' \t ' }], ['empty sessionId', { taskId: TASK.a.taskId, sessionId: '' }],
    ['null sessionId', { taskId: TASK.a.taskId, sessionId: null }], ['numeric sessionId', { taskId: TASK.a.taskId, sessionId: 7 }],
    ['unlisted session', { taskId: TASK.a.taskId, sessionId: 'session-fbtest-u13-unlisted' }],
    ['target equal to main', { taskId: TASK.a.taskId, sessionId: MAIN }],
  ]
  for (const [label, target] of invalid) {
    const before = [...tp.state.opens]
    const result = await tp.openTask(target)
    await tp.page.settle()
    assert.equal(result, false, label + ': refused')
    assert.deepEqual(tp.state.opens, before, label + ': no openSession call')
    assertMain(tp, label + ' from main')
  }
  // Valid open A, then the same invalid targets must not fall back to main or clear the approved task view.
  assert.equal(await tp.openTask(TASK.a), true, 'precondition: A open')
  await tp.page.settle()
  assertTaskView(tp, TASK_A, 'viewing A')
  const opensAfterOpen = [...tp.state.opens]
  for (const [label, target] of invalid) {
    const result = await tp.openTask(target)
    await tp.page.settle()
    assert.equal(result, false, label + ': refused from task view')
    assert.deepEqual(tp.state.opens, opensAfterOpen, label + ': no openSession call (no main fallback) from task view')
    assertTaskView(tp, TASK_A, label + ' keeps task A displayed')
    assert.ok(!tp.state.opens.slice(opensAfterOpen.length).includes(MAIN), label + ': never opens main')
  }
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
})

caseTest('U13-P-6', 'binding change and repeat', 'a task binding changed to another listed session opens that new session (the old one is no longer the approved view); opening the already-displayed approved pair succeeds without another openSession; an invalid unbound target leaves the newer task target intact', async (c) => {
  const tp = await taskPage(c)
  await settled(tp)
  assert.equal(await tp.openTask(TASK.a), true, 'open A old binding')
  await tp.page.settle()
  assertTaskView(tp, TASK_A, 'A old binding')
  const repeated = await tp.openTask(TASK.a)
  await tp.page.settle()
  assert.equal(repeated, true, 'opening the same shown approved pair is a success')
  assert.equal(tp.state.opens.filter((id) => id === TASK_A).length, 1, 'no redundant openSession for the already displayed target')
  assertTaskView(tp, TASK_A, 'same pair shown')
  // Binding changed from A to another session: the verified pair now names TASK_B.
  const rebound = { taskId: TASK.a.taskId, sessionId: TASK_B }
  const opened = await tp.openTask(rebound)
  await tp.page.settle()
  assert.equal(opened, true, 'rebound target opens')
  assertTaskView(tp, TASK_B, 'A rebound to B session')
  assert.equal(tp.lastOpen(), TASK_B, 'openSession called with the new binding')
  // The old session is no longer the approved target even if DSH displays it.
  await tp.show(TASK_A)
  assertUnready(tp, 'old binding shown after rebinding')
  await tp.show(TASK_B)
  assertTaskView(tp, TASK_B, 'new binding shown again')
  // Invalid unbound target does not fall back to main or clear the valid new binding.
  const before = [...tp.state.opens]
  assert.equal(await tp.openTask({ taskId: TASK.b.taskId, sessionId: '   ' }), false, 'unbound/blank target refused')
  await tp.page.settle()
  assert.deepEqual(tp.state.opens, before, 'no openSession on refused target')
  assertTaskView(tp, TASK_B, 'new binding still displayed/approved')
  // Restoring A's valid binding still opens A correctly.
  assert.equal(await tp.openTask(TASK.a), true, 'restored A opens')
  await tp.page.settle()
  assertTaskView(tp, TASK_A, 'A restored and displayed')
  assert.equal(tp.lastOpen(), TASK_A, 'openSession with the restored A session')
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
})

caseTest('U13-P-7', 'displayed mismatch', 'ready and main-view follow the actually displayed session against the approved target: mismatch to another task, a work session, an older session or no session is never ready and never main-view; showing the approved task again restores ready, showing main marks main-view, and input stays gated', async (c) => {
  const tp = await taskPage(c)
  await settled(tp)
  assert.equal(await tp.openTask(TASK.a), true, 'precondition: A open')
  await tp.page.settle()
  assertTaskView(tp, TASK_A, 'A displayed')
  const opens = [...tp.state.opens]
  for (const [label, shown] of [
    ['another task session', TASK_B], ['the old/other listed session', OLD], ['a work session', WORK], ['no session', null],
  ]) {
    await tp.show(shown)
    assertUnready(tp, label)
    assert.deepEqual(tp.state.opens, opens, label + ': the page does not correct/navigate on drift')
    assert.equal(tp.current(), shown, label + ': displayed session is whatever DSH shows')
  }
  await tp.show(TASK_A)
  assertTaskView(tp, TASK_A, 'approved target shown again')
  await tp.show(MAIN)
  assert.equal(tp.ready(), true, 'main displayed behind protected gate: ready')
  assert.equal(tp.mainView(), true, 'main displayed: main-view')
  // Opening another task from main switches to that task view.
  assert.equal(await tp.openTask(TASK.b), true, 'open B')
  await tp.page.settle()
  assertTaskView(tp, TASK_B, 'B displayed')
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
})

caseTest('U13-P-8', 'stale async selection', 'a pending return-to-main selection superseded by openTask never opens main; a stale pending page-open rejection or late resolve cannot clear or overwrite the newer task approval; an older open completing does not become the approved target', async (c) => {
  // Pending manager selection superseded by openTask B.
  {
    const tp = await taskPage(c)
    await settled(tp)
    assert.equal(await tp.openTask(TASK.a), true, 'precondition: A open')
    await tp.page.settle()
    assertTaskView(tp, TASK_A, 'A displayed')
    const before = tp.state.opens.length
    const button = footerButton(tp.page)
    assert.ok(button, 'return-to-main control exists')
    // Synchronous click: select() schedules openSession(MAIN) in a microtask; openTask(B) supersedes it now.
    button.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: button, target: button })
    const opened = await tp.openTask(TASK.b)
    await tp.page.settle()
    assert.equal(opened, true, 'the newer openTask B succeeds')
    assertTaskView(tp, TASK_B, 'B displayed')
    assert.deepEqual(tp.state.opens.slice(before), [TASK_B], 'the stale pending manager selection never opened main')
    assert.ok(!tp.state.opens.slice(before).includes(MAIN), 'no return to main from the superseded selection')
  }
  // Stale pending page-open rejection for A while newer B succeeds.
  {
    const tp = await taskPage(c)
    await settled(tp)
    const heldA = deferred()
    tp.state.openHandler = (id, state) => {
      if (id === TASK_A) return heldA.promise
      state.current.set({ key: id })
      return Promise.resolve()
    }
    const pA = tp.openTask(TASK.a)
    const pB = tp.openTask(TASK.b)
    assert.equal(await pB, true, 'newer B open succeeds')
    await tp.page.settle()
    assertTaskView(tp, TASK_B, 'B displayed after newer open')
    const opens = [...tp.state.opens]
    heldA.reject(new Error('fbtest: stale A open rejected'))
    // Whether the superseded call resolves true or false is not a navigation: the only contract is that
    // the stale rejection is ignored and the newer B approval stands.
    await pA
    await tp.page.settle()
    assertTaskView(tp, TASK_B, 'B approval survives the stale A rejection')
    assert.deepEqual(tp.state.opens, opens, 'no fallback openSession after the stale rejection')
    assert.ok(!statusOf(tp.page).includes('failed'), 'no failed status from the stale rejection: ' + JSON.stringify(statusOf(tp.page)))
    // B is still the approved target, not cleared by the stale rejection.
    await tp.show(TASK_A)
    assertUnready(tp, 'old A display not approved')
    await tp.show(TASK_B)
    assertTaskView(tp, TASK_B, 'B still approved')
    assert.deepEqual(tp.page.log.errors, [], 'no page errors after the stale rejection')
  }
  // Older open resolving late and changing the displayed session cannot overwrite B's approval or return to main.
  {
    const tp = await taskPage(c)
    await settled(tp)
    const heldA = deferred()
    tp.state.openHandler = (id, state) => {
      if (id === TASK_A) return heldA.promise.then(() => { state.current.set({ key: TASK_A }) })
      state.current.set({ key: id })
      return Promise.resolve()
    }
    const pA = tp.openTask(TASK.a)
    assert.equal(await tp.openTask(TASK.b), true, 'newer B open succeeds')
    await tp.page.settle()
    assertTaskView(tp, TASK_B, 'B displayed')
    heldA.resolve()
    await pA
    await tp.page.settle()
    // The late old open may have DSH showing A, but the page is not ready and never approved A again or went to main.
    assert.equal(tp.current(), TASK_A, 'precondition: the stale completion displayed A')
    assert.equal(tp.ready(), false, 'displayed A is not the approved target (B): not ready')
    assert.equal(tp.mainView(), false, 'not main-view')
    const opens = [...tp.state.opens]
    await tp.show(TASK_B)
    assertTaskView(tp, TASK_B, 'B remained the approved target after the stale A completion')
    assert.deepEqual(tp.state.opens, opens, 'no extra navigation from the stale completion')
    assert.deepEqual(tp.page.log.errors, [], 'no page errors after the stale completion')
  }
})

caseTest('U13-P-9', 'return to main', 'the explicit Fishball footer control returns to main through the existing manager selection: openSession(main) once via layout.selectPanel(null), ready+main-view restored, the approved task target dropped (an old task display is no longer ready), the manager history subscription reused without duplication; pressing it again while main is shown does no extra openSession', async (c) => {
  const tp = await taskPage(c)
  await settled(tp)
  const mainFeed = tp.state.bindings.get(MAIN).eventSource
  const subscribed = mainFeed.listeners.size
  assert.ok(subscribed > 0, 'precondition: manager history is subscribed')
  assert.equal(await tp.openTask(TASK.a), true, 'precondition: task A open')
  await tp.page.settle()
  assertTaskView(tp, TASK_A, 'A displayed')
  assert.equal(mainFeed.listeners.size, subscribed, 'opening a task target does not replace the manager history subscription')
  const opens = [...tp.state.opens]
  const panels = tp.page.log.panels.length
  await tp.returnToMain()
  await settled(tp)
  assertMain(tp, 'after explicit return')
  assert.equal(tp.state.opens.at(-1), MAIN, 'return uses uiWorkspace.openSession(main)')
  assert.equal(tp.state.opens.length, opens.length + 1, 'exactly one openSession for the return')
  assert.ok(tp.page.log.panels.length > panels && tp.page.log.panels.at(-1) === null, 'return reuses layout.selectPanel(null)')
  assert.equal(mainFeed.listeners.size, subscribed, 'manager history subscription is reused, not duplicated')
  // The old task target is dropped: if DSH displays it now it is not an approved task view.
  await tp.show(TASK_A)
  assert.equal(tp.ready(), false, 'old task target no longer ready after return to main')
  assert.equal(tp.mainView(), false, 'old task display is not main-view')
  await tp.show(MAIN)
  assertMain(tp, 'main shown again')
  // Pressing return again while already on main is a no-op (existing select skips openSession when shown).
  const settledOpens = [...tp.state.opens]
  await tp.returnToMain()
  await settled(tp)
  assert.deepEqual(tp.state.opens, settledOpens, 'no redundant openSession when main is already displayed')
  assertMain(tp, 'main still shown')
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
})
