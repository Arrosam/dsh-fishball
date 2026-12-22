// The owner's rule of 2026-12-22 for a failed task-session start: "No automatic retry; tell the Project session to deal
// with it." Rows F1-F7 are the rule's own points, written from it alone; world: ./ps1-worker/world.mjs (the real row over a
// fake core, whose lanes and calls are observed). A failure is a journal item with lastError; an item without one was only
// interrupted (F4, F5).
// Techniques: decision table (journal state x who started it x setting x recovery trigger), state transition, EP.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { P, T1, W1, accepted, clone, ensured, failureOf, fixture, holdEnsures, json, next, refused, sessionsOf, until, withWords, work, world } from './ps1-worker/world.mjs'

const A = W1.action
const S = TB2A.status
const FAILED = 'fbtest-start-refused'
const AGAIN = 'fbtest-refused-again'
const on = (t, options = {}) => world(t, { taskSessions: true, ...options })
const itemOf = (w, taskId) => w.doc().handoffs.flatMap((record) => record.items).find((item) => item.taskId === taskId)
const start = (w, taskId, manager = P.own) => w.act(manager, A.start, { taskId })
/** A record as its reader would see it; its summary while core is gone and no view stands. */
const present = (w, record) => (w.io.view()?.present(record, [record]) ?? [{ text: record.summary }]).map((part) => part.text ?? '').join('\n')
/** The waking notices that carry code, on every lane: [manager or 'task', record]. */
const noticesOf = (w, code) => [...w.io.project.map((r) => [r.delivery.projectId, r]), ...w.io.task.map((r) => ['task', r])]
  .filter(([, r]) => r.wake && present(w, r).includes(code))
/** Distinct occurrences over several boots: core's durable queue takes one per key, this fake's lanes start empty. */
const occurrences = (worlds, code) => new Set(worlds.flatMap((w) => noticesOf(w, code).map(([, r]) => r.key))).size

/** Every way recovery is run on a live board, twice each. */
async function recoverOften(w) {
  for (let i = 0; i < 2; i += 1) {
    await w.leave()
    await w.comeBack()
    await w.setWorker('session-fbtest-other-' + i, 'running')
    await w.observe()
  }
  await w.settle(12)
}

/** An ensure that binds the card and then fails. */
function failAfterBind(w, code) {
  const member = w.core.instance.taskSessions
  const { ensure } = member
  member.ensure = async (request) => { await ensure(request); throw Object.assign(new Error('fbtest after bind'), { code }) }
}
/** How a start fails before and after its session is bound. */
const FAILS = Object.freeze({
  reserved: (w) => { w.planTaskEnsure(() => ({ reject: FAILED })) },
  bound: (w) => failAfterBind(w, FAILED),
})
const STARTED_BY = Object.freeze({
  'automatic creation': async (w) => accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0].id,
  'its manager': async (w) => { refused(await start(w, T1.own), FAILED); return T1.own },
})

/** A board document whose one automatic item was left in state without a failure: the boot was cut there. */
async function interruptedDoc(t, state) {
  const w = await on(t)
  if (state === 'reserved') holdEnsures(w)
  if (state === 'bound') {
    const member = w.core.instance.taskSessions
    const { ensure } = member
    member.ensure = async (request) => { await ensure(request); return new Promise(() => {}) }
  }
  const adding = w.manage(P.own, TB2A.tool.add, { tasks: [work()] })
  adding.catch(() => {})
  await until(() => w.doc().handoffs?.[0]?.items[0].state === state, 'the item is ' + state)
  await w.settle(12)
  const doc = clone(w.doc())
  assert.deepEqual([doc.handoffs[0].items[0].state, doc.handoffs[0].items[0].lastError], [state, undefined], 'precondition')
  return { doc, item: doc.handoffs[0].items[0] }
}
/** The same item with a failure recorded before this rule: no mark of having been told. */
async function oldFailure(t, state) {
  const { doc, item } = await interruptedDoc(t, state)
  Object.assign(item, { lastError: FAILED, lastErrorAt: 1 })
  return { doc, item }
}
const STATES = Object.freeze(['reserved', 'bound', 'queued'])

// ------------------------------------------------------------------------------------------------------- F1

for (const [state, fail] of Object.entries(FAILS)) for (const [who, begin] of Object.entries(STARTED_BY)) {
  test('F1 a start by ' + who + ' that failed with its item ' + state + ' is not run again by re-attaches of core, target changes or restarts, with the setting on or off', async (t) => {
    const w = await on(t)
    fail(w)
    const taskId = await begin(w)
    const item = clone(itemOf(w, taskId))
    assert.deepEqual([item.state, item.lastError, w.taskCalls.ensure.length], [state, FAILED, 1], 'precondition: ' + json(item))
    w.planTaskEnsure(() => ({}))
    await recoverOften(w)
    assert.equal(w.taskCalls.ensure.length, 1, 'the live board')
    let doc = w.doc()
    for (const taskSessions of [true, false, true]) {
      const later = await world(t, { doc, taskSessions })
      await recoverOften(later)
      assert.deepEqual([ensured(later), itemOf(later, taskId).state, itemOf(later, taskId).lastError], [[], state, FAILED], 'restart, setting ' + taskSessions)
      doc = later.doc()
    }
  })
}

// --------------------------------------------------------------------------------------------------- F2, F3

for (const [label, manager] of [['its Project session', P.own], ['main for a Default task', P.default]]) for (const [state, fail] of Object.entries(FAILS)) {
  test('F2 a failed automatic start (item ' + state + ') wakes ' + label + ' alone, once: the task, core\'s code, that nothing retries it, and the choice to start it again or ask the owner', async (t) => {
    const w = await on(t)
    fail(w)
    const { id } = accepted(await w.manage(manager, TB2A.tool.add, { tasks: [work()] })).created[0]
    await w.settle(12)
    const notices = noticesOf(w, FAILED)
    assert.deepEqual(notices.map(([lane]) => lane), [manager], json(notices.map(([lane, r]) => [lane, r.key])))
    assert.deepEqual(notices[0][1].delivery, { projectId: manager, taskId: id })
    const text = present(w, notices[0][1])
    assert.ok(text.includes(id), text)
    assert.match(text, /\b(?:not|no|never|nothing)\b[^.]*\b(?:automatic|retr)|\bautomatic[^.]*\b(?:not|no|never)\b/i, text)
    assert.match(text, /taskboard_task\b[^.]*\bstart\b/, text)
    assert.match(text, /\bowner\b/i, text)
    assert.deepEqual(w.state.mainWakes.filter((x) => json(x).includes(FAILED)), [])
    const read = withWords([...await w.projectTurn(manager), ...await w.projectTurn(manager)], FAILED)
    assert.equal(read.filter((r) => r.key === notices[0][1].key).length, 1, 'read once')
  })
}

test('F3a one notice per failure: re-attaches, target changes, restarts and turn ends of its manager, main and another task add none', async (t) => {
  const w = await on(t, { doc: fixture({ led: [T1.own2] }) })
  w.planTaskEnsure(() => ({ reject: FAILED }))
  const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
  const turns = async (world) => { for (let i = 0; i < 2; i += 1) { await world.projectTurn(P.own); await world.projectTurn(P.default); await world.taskTurn(T1.own2) } }
  await turns(w)
  await recoverOften(w)
  await turns(w)
  const later = await on(t, { doc: w.doc() })
  await recoverOften(later)
  await turns(later)
  assert.equal(occurrences([w, later], FAILED), 1)
  assert.equal(itemOf(later, id).lastError, FAILED)
})

for (const state of STATES) for (const taskSessions of [true, false]) {
  test('F3b a failure recorded before this rule (item ' + state + ', setting ' + (taskSessions ? 'on' : 'off') + ') is told to its manager once at the next recovery and never run', async (t) => {
    const { doc, item } = await oldFailure(t, state)
    const w = await world(t, { doc, taskSessions })
    await until(() => noticesOf(w, FAILED).length > 0, 'the notice')
    await recoverOften(w)
    const later = await world(t, { doc: w.doc(), taskSessions })
    await recoverOften(later)
    assert.deepEqual([ensured(w), ensured(later)], [[], []], 'never run')
    assert.equal(occurrences([w, later], FAILED), 1)
    assert.deepEqual(noticesOf(w, FAILED).map(([lane, r]) => [lane, r.delivery.taskId]), [[P.own, item.taskId]])
  })
}

for (const [state, fail] of Object.entries(FAILS)) {
  test('F3c a failure its manager\'s own start call answered (item ' + state + ') gets no notice: not then, not after re-attaches, not after a restart', async (t) => {
    const w = await world(t)
    fail(w)
    refused(await start(w, T1.own), FAILED)
    await recoverOften(w)
    const later = await world(t, { doc: w.doc() })
    await recoverOften(later)
    assert.equal(occurrences([w, later], FAILED), 0)
  })
}

test('F3d a replayed taskboard_add answers a recorded failure {ok: false, code} without another ensure, and still finishes the item that was only interrupted', async (t) => {
  const first = await on(t)
  const member = first.core.instance.taskSessions
  const { ensure } = member
  let count = 0
  member.ensure = async (request) => { if ((count += 1) === 1) throw Object.assign(new Error('fbtest'), { code: FAILED }); await ensure(request); return new Promise(() => {}) }
  const args = { tasks: [work(), work()] }
  const opts = { callId: 'call-fbtest-failure-replay' }
  const adding = first.manage(P.own, TB2A.tool.add, args, opts)
  adding.catch(() => {})
  await until(() => first.doc().handoffs?.[0]?.items.some((x) => x.lastError) && first.doc().handoffs[0].items.some((x) => x.state === 'bound'), 'one failed, one cut')
  const [failed, cut] = ['lastError', 'boundAt'].map((key) => clone(first.doc().handoffs[0].items.find((x) => x[key] !== undefined)))
  // The setting is off, so only the replay itself could run either of them.
  const w = await world(t, { doc: first.doc() })
  assert.deepEqual(ensured(w), [], 'precondition')
  for (let i = 0; i < 2; i += 1) {
    const out = accepted(await w.manage(P.own, TB2A.tool.add, args, opts))
    const handoffOf = (id) => out.created.find((c) => c.id === id).handoff
    assert.deepEqual([handoffOf(failed.taskId), handoffOf(cut.taskId)], [{ ok: false, code: FAILED }, { ok: true, taskSessionId: cut.sessionId }])
  }
  assert.deepEqual([[...new Set(ensured(w))], sessionsOf([w], cut.taskId)], [[cut.taskId], [cut.sessionId]])
})

// ------------------------------------------------------------------------------------------------------- F4

for (const state of STATES) {
  test('F4a an automatic handoff only interrupted (' + state + ') is finished by a restart under its reserved id, once, with the setting on; not with it off; no failure, no notice', async (t) => {
    const { doc, item } = await interruptedDoc(t, state)
    const off = await world(t, { doc })
    await recoverOften(off)
    assert.deepEqual(ensured(off), [], 'off')
    const w = await on(t, { doc: off.doc() })
    await until(() => ensured(w).length > 0, 'recovery')
    await w.settle(12)
    assert.deepEqual([ensured(w), sessionsOf([w], item.taskId), w.sessionOf(item.taskId)], [[item.taskId], [item.sessionId], item.sessionId])
    assert.equal(itemOf(w, item.taskId).lastError, undefined)
    assert.equal(await failureOf(w, item.taskId), undefined)
  })
}

test('F4b a manager\'s own start only interrupted is finished by a restart with the setting off, under its reserved id', async (t) => {
  const first = await world(t)
  holdEnsures(first)
  start(first, T1.own).catch(() => {})
  const item = await until(() => first.doc().handoffs?.[0]?.items[0], 'journaled')
  const w = await world(t, { doc: first.doc() })
  await until(() => w.sessionOf(T1.own), 'recovery')
  await w.settle(12)
  assert.deepEqual([ensured(w), w.sessionOf(T1.own)], [[T1.own], item.sessionId])
})

// ------------------------------------------------------------------------------------------------------- F5

for (const [who, begin] of [
  ['an automatic start', (w) => w.manage(P.own, TB2A.tool.add, { tasks: [work()] })],
  ['its manager\'s start', (w) => start(w, T1.own)],
]) for (const back of ['re-attach', 'restart']) {
  test('F5 ' + who + ' whose ensure fails because core itself went away is an interruption: no failure recorded, no notice, finished under its reserved id at the ' + back, async (t) => {
    const w = await on(t)
    const gate = Promise.withResolvers()
    const member = w.core.instance.taskSessions
    const { ensure } = member
    member.ensure = async () => { await gate.promise; throw Object.assign(new Error('fbtest core is gone'), { code: FAILED }) }
    begin(w).catch(() => {})
    const { taskId, sessionId } = await until(() => w.doc().handoffs?.[0]?.items[0], 'journaled')
    await w.settle()
    await w.leave()
    gate.resolve()
    await w.settle(12)
    assert.equal(itemOf(w, taskId).lastError, undefined, 'nothing recorded')
    member.ensure = ensure
    let after = w
    if (back === 're-attach') await w.comeBack()
    else after = await on(t, { doc: w.doc() })
    await until(() => after.sessionOf(taskId), 'finished')
    await after.settle(12)
    assert.deepEqual([after.sessionOf(taskId), itemOf(after, taskId).lastError], [sessionId, undefined])
    assert.equal(occurrences([w, after], FAILED), 0)
  })
}

// ------------------------------------------------------------------------------------------------------- F6

for (const [state, fail] of Object.entries(FAILS)) {
  test('F6a the manager\'s retry of a failed start (item ' + state + ') uses the same reserved id; failing again it answers its code and stays failed with no notice of its own; succeeding it clears the failure', async (t) => {
    const w = await on(t)
    const { ensure } = w.core.instance.taskSessions
    fail(w)
    const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
    w.core.instance.taskSessions.ensure = ensure
    w.planTaskEnsure(() => ({ reject: AGAIN }))
    refused(await start(w, id), AGAIN)
    await recoverOften(w)
    assert.deepEqual([itemOf(w, id).lastError, noticesOf(w, AGAIN).length, ensured(w)], [AGAIN, 0, [id, id]])
    w.planTaskEnsure(() => ({}))
    const out = accepted(await start(w, id))
    assert.deepEqual([itemOf(w, id).lastError, out.session.sessionId, sessionsOf([w], id)], [undefined, w.sessionOf(id), [w.sessionOf(id)]])
  })
}

test('F6b a retry cut off by a restart is still that failure: it waits, tells nobody again and is not run; the next retry works under the same id', async (t) => {
  const w = await on(t)
  w.planTaskEnsure(() => ({ reject: FAILED }))
  const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
  await w.settle(12)
  holdEnsures(w)
  start(w, id).catch(() => {})
  await w.settle(12)
  const later = await on(t, { doc: w.doc() })
  await recoverOften(later)
  assert.deepEqual([ensured(later), await failureOf(later, id)], [[], { kind: 'start', code: FAILED }])
  assert.equal(occurrences([w, later], FAILED), 1, 'only the first notice')
  accepted(await start(later, id))
  assert.deepEqual([later.sessionOf(id), await failureOf(later, id)], [itemOf(w, id).sessionId, undefined])
})

// ------------------------------------------------------------------------------------------------------- F7

for (const state of STATES) {
  test('F7a leadFailure {kind start, code} shows for a failure recorded on a ' + state + ' item, is gone after a successful retry, and never shows on a closed task', async (t) => {
    const { doc, item } = await oldFailure(t, state)
    for (const end of ['retry', 'close']) {
      const w = await on(t, { doc: clone(doc) })
      assert.deepEqual(await failureOf(w, item.taskId), { kind: 'start', code: FAILED })
      if (end === 'retry') accepted(await start(w, item.taskId))
      else accepted(await w.manage(P.own, W1.update, { id: item.taskId, status: S.dropped }))
      assert.equal(await failureOf(w, item.taskId), undefined, end)
    }
  })
}

test('F7b a manager\'s message to a task whose brief must be sent again answers start {ok: false, code} when that fails, shows it as leadFailure, adds no notice and keeps the message; once it works the answer carries no failure', async (t) => {
  const w = await on(t)
  const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
  await w.taskTurn(id, W1.outcome.interrupted)
  w.planTaskEnsure(() => ({ reject: FAILED }))
  const text = next('please continue')
  const out = accepted(await w.act(P.own, A.message, { taskId: id, text }))
  assert.deepEqual(out.start, { ok: false, code: FAILED })
  assert.deepEqual(await failureOf(w, id), { kind: 'start', code: FAILED })
  await recoverOften(w)
  assert.deepEqual([noticesOf(w, FAILED).length, ensured(w), w.exchanges(id, W1.kind.message).map((x) => x.text)], [0, [id, id], [text]])
  w.planTaskEnsure(() => ({}))
  const again = accepted(await w.act(P.own, A.message, { taskId: id, text: next('and now') }))
  assert.notEqual(again.start?.ok, false, json(again.start))
  assert.deepEqual(await failureOf(w, id), { kind: 'turn' }, 'the start failure is gone; its last turn still ended abnormally')
  await w.taskTurn(id)
  assert.equal(await failureOf(w, id), undefined, 'after a completed turn')
})
