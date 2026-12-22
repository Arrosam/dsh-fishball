// PS1-WORKER B1 stop / resume and B3 (owner-approved model, 2026-12-22): the manager's stop of one task (its session and its
// workers), its resume, and the notice when a task session's turn ends abnormally. Black box, from the requirements only;
// world: ./ps1-worker/world.mjs. Techniques: ST (stop -> resume, owner's Stop kept apart), DT (turn end outcome x who
// stopped it x task state), EP (worker stop outcomes), BVA (resume text).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { P, T1, W1, accepted, fixture, json, next, refused, seedSession, withWords, world } from './ps1-worker/world.mjs'

const A = W1.action
const O = W1.outcome
const ALL = [T1.own, T1.own2, T1.sib, T1.def]
const led = (t) => world(t, { doc: fixture({ led: ALL }) })
const worker = (label) => 'session-fbtest-stop-' + label
const wakingNow = (w, id) => w.deliverable(w.io.task, (r) => r.delivery.taskId === id && r.wake)
const stopCalls = (w) => w.bridgeCalls.filter((c) => c.method === 'session_stop').map((c) => c.payload.sessionId).sort()
/** Every {sessionId, stopped} in an answer, by session (where the answer lists them is not pinned). */
function stoppedOf(value, found = {}) {
  if (value && typeof value === 'object') {
    if (typeof value.sessionId === 'string' && typeof value.stopped === 'boolean') found[value.sessionId] = value.stopped
    for (const item of Object.values(value)) stoppedOf(item, found)
  }
  return found
}
const bindings = (w, id) => w.doc().bindings.filter((b) => b.taskId === id && b.endedAt === null).map((b) => b.sessionId).sort()
/** Waking manager records about id queued since mark. */
const told = (w, projectId, id, mark) => w.managerLane(projectId, id).slice(mark).filter((r) => r.wake)

test('PS1W-STOP-ST-01 stop latches the task before its session is stopped, stops its session turn once and session_stops every attached worker, answers each one\'s real outcome, and keeps bindings, status and open requests; other tasks are untouched', async (t) => {
  const w = await led(t)
  const [ok, refusing, throwing, other] = ['ok', 'refusing', 'throwing', 'other'].map(worker)
  for (const id of [ok, refusing, throwing]) await w.worker(T1.own, id, 'running')
  await w.worker(T1.own2, other, 'running')
  w.io.stopPlan.set(refusing, 'refuse')
  w.io.stopPlan.set(throwing, 'throw')
  const request = await w.ask(T1.own)
  accepted(await w.act(P.own, A.message, { taskId: T1.own, text: next('queued') }))
  assert.ok(wakingNow(w, T1.own).length > 0, 'precondition: a waking record is queued')
  const before = { bindings: bindings(w, T1.own), status: w.task(T1.own).status }
  const out = accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  assert.deepEqual(w.io.stopActivity.map((c) => c.taskId), [T1.own], 'its session\'s turn is stopped once')
  assert.ok(w.io.stopActivity[0].latched.length > 0 && w.io.stopActivity[0].latched.every((r) => !r.deliverable), 'latched before the stop: ' + json(w.io.stopActivity))
  assert.deepEqual(stopCalls(w), [ok, refusing, throwing].sort())
  const stopped = stoppedOf(out)
  assert.deepEqual([stopped[ok], stopped[refusing], stopped[throwing], stopped[other]], [true, false, false, undefined], json(out))
  assert.deepEqual({ bindings: bindings(w, T1.own), status: w.task(T1.own).status }, before)
  assert.equal(w.request(T1.own, request.id).state, W1.state.open)
  assert.deepEqual(wakingNow(w, T1.own), [], 'nothing waking is deliverable')
})

test('PS1W-STOP-ST-02 while stopped, no waking record of the task is deliverable: not a message sent before or after the stop, not a follow-up; resume delivers exactly one resume message and the kept ones, and follow-ups return', async (t) => {
  const w = await led(t)
  const [early, late, go] = [next('early'), next('late'), next('go on')]
  accepted(await w.act(P.own, A.message, { taskId: T1.own, text: early }))
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  // Core ends the turn a manager stops as interrupted; stopped is the owner's Stop alone.
  await w.taskTurn(T1.own, O.interrupted)
  accepted(await w.act(P.own, A.message, { taskId: T1.own, text: late }))
  assert.deepEqual((await w.taskTurn(T1.own)).filter((r) => r.wake), [])
  assert.deepEqual(wakingNow(w, T1.own), [])
  accepted(await w.act(P.own, A.resume, { taskId: T1.own, text: go }))
  const got = [...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own)]
  assert.deepEqual([early, late, go].map((text) => withWords(got, text).length), [1, 1, 1], json(got.map((r) => r.text)))
  assert.ok(withWords(got, go)[0].wake)
  assert.ok((await w.taskTurn(T1.own)).some((r) => r.wake), 'followed up again: the manager\'s own stop is no owner Stop')
})

test('PS1W-STOP-EP-01 resume without text delivers one default waking message; text of 4000 is accepted, blank, non-string and 4001 are invalid-input on text and lift nothing', async (t) => {
  const w = await led(t)
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  for (const text of ['', '  ', 7, 'x'.repeat(W1.limit.chars + 1)]) {
    const before = w.frozen()
    refused(await w.act(P.own, A.resume, { taskId: T1.own, text }), W1.code.invalid, 'text')
    assert.equal(w.frozen(), before)
  }
  const kept = w.exchanges(T1.own, W1.kind.message).length
  accepted(await w.act(P.own, A.resume, { taskId: T1.own }))
  assert.ok(wakingNow(w, T1.own).length >= 1, 'a default message wakes the task')
  assert.ok(w.exchanges(T1.own, W1.kind.message).length <= kept + 1)
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  accepted(await w.act(P.own, A.resume, { taskId: T1.own, text: 'y'.repeat(W1.limit.chars) }))
})

test('PS1W-STOP-EP-02 a task without a session: stop reaches its workers only, for a Project and for main', async (t) => {
  const w = await world(t)
  for (const [manager, taskId] of [[P.own, T1.own], [P.default, T1.def]]) {
    const id = worker('unled-' + taskId)
    await w.worker(taskId, id, 'running')
    const out = accepted(await w.act(manager, A.stop, { taskId }))
    assert.equal(stoppedOf(out)[id], true, json(out))
    assert.ok(stopCalls(w).includes(id))
    assert.deepEqual(bindings(w, taskId), [id])
  }
  accepted(await w.act(P.own, A.stop, { taskId: T1.own2 }), 'no session and no worker')
})

/** The manager's resume is refused and changes nothing. */
async function resumeRefused(w, taskId, code, label) {
  const before = w.frozen()
  refused(await w.act(P.own, A.resume, { taskId }), code, 'taskId', label)
  assert.equal(w.frozen(), before, label + ': nothing changed')
}
const standing = (w, id) => w.port().taskStanding(id)?.stopped === true
const followUps = async (w, id) => (await w.taskTurn(id)).filter((r) => r.wake)

test('PS1W-STOP-ST-03 (regression) the owner\'s Stop replaces the manager\'s, in either order: resume is refused TASK_STOPPED_BY_OWNER, changes nothing and the task still gets no follow-up; resume of a running task is NOT_STOPPED_BY_MANAGER', async (t) => {
  const w = await led(t)
  await resumeRefused(w, T1.own2, W1.code.notStopped, 'running')
  assert.ok((await followUps(w, T1.own2)).length > 0, 'precondition: a task nobody stopped is followed up')
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  await w.taskTurn(T1.own, O.interrupted)
  await w.taskTurn(T1.own, O.stopped)
  await resumeRefused(w, T1.own, W1.code.ownerStopped, 'the owner stopped it after the manager')
  assert.deepEqual(await w.deliverable(w.io.task, (r) => r.delivery.taskId === T1.own && r.wake).map((r) => r.key), [], 'still stopped')
  await w.taskTurn(T1.own2, O.stopped)
  await resumeRefused(w, T1.own2, W1.code.ownerStopped, 'the owner stopped it, the manager never did')
})

test('PS1W-STOP-DT-01 (regression) the port\'s taskStanding carries stopped true only while a stop stands, the manager\'s or the owner\'s: not before, not after resume, never for another task', async (t) => {
  const w = await led(t)
  const at = () => [standing(w, T1.own), standing(w, T1.own2)]
  assert.deepEqual(at(), [false, false], 'nobody stopped')
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  assert.deepEqual(at(), [true, false], 'the manager stopped')
  await w.taskTurn(T1.own, O.interrupted)
  assert.deepEqual(at(), [true, false], 'its turn ended')
  accepted(await w.act(P.own, A.resume, { taskId: T1.own }))
  assert.deepEqual(at(), [false, false], 'resumed')
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  await w.taskTurn(T1.own, O.stopped)
  await w.taskTurn(T1.own2, O.stopped)
  assert.deepEqual(at(), [true, true], 'the owner\'s Stop holds the task too (the owner, 2026-12-22: ps1-worker-owner-rules S6)')
})

test('PS1W-STOP-ST-04 (regression) a stop while the start is in flight reaches the session once it is bound: the task is latched, core stopActivity is called for it and nothing waking is deliverable; resume works', async (t) => {
  const w = await world(t)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const member = w.core.instance.taskSessions
  const { ensure } = member
  member.ensure = async (request) => { await gate; return ensure(request) }
  const starting = w.act(P.own, A.start, { taskId: T1.own })
  await w.settle()
  assert.equal(w.sessionOf(T1.own), null, 'precondition: not bound yet')
  const stopping = w.act(P.own, A.stop, { taskId: T1.own })
  await w.settle()
  release()
  await starting
  accepted(await stopping, 'stop')
  await w.settle()
  assert.ok(w.sessionOf(T1.own), 'bound')
  assert.equal(standing(w, T1.own), true, 'latched')
  assert.ok(w.io.stopActivity.some((call) => call.taskId === T1.own && w.sessionOf(T1.own)), 'stopActivity reached it: ' + json(w.io.stopActivity))
  assert.deepEqual(wakingNow(w, T1.own), [])
  accepted(await w.act(P.own, A.resume, { taskId: T1.own }))
  assert.equal(standing(w, T1.own), false)
})

test('PS1W-STOP-BVA-01 (regression) a message undelivered while the task is stopped survives more than 40 settled entries on the card and is delivered once after resume', async (t) => {
  const w = await led(t)
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  const text = next('kept through a long stop')
  accepted(await w.act(P.own, A.message, { taskId: T1.own, text }))
  for (let i = 0; i < 41; i += 1) {
    const { id } = await w.ask(T1.own)
    accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: id, text: 'fbtest settled ' + i }))
  }
  accepted(await w.act(P.own, A.resume, { taskId: T1.own }))
  assert.equal(withWords([...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own)], text).length, 1)
})

for (const [label, manager, taskId] of [['its Project', P.own, T1.own], ['main for a Default task', P.default, T1.def]]) {
  test('PS1W-FAIL-EP-01 an abnormal end of a task session\'s turn tells ' + label + ' once (one waking record); the owner and every other lane hear nothing', async (t) => {
    const w = await led(t)
    const mark = w.managerLane(manager, taskId).length
    await w.taskTurn(taskId, O.interrupted)
    const got = [...await w.projectTurn(manager), ...await w.projectTurn(manager), ...await w.projectTurn(manager)].filter((r) => r.wake && r.text.includes(taskId))
    assert.equal(got.length, 1, json(got.map((r) => r.text)))
    assert.equal(told(w, manager, taskId, mark).length, 1)
    assert.match(got[0].text, /abnormal|error|interrupt/i)
    assert.deepEqual(w.questions(), [])
    for (const other of [P.root, P.sib, P.own, P.default].filter((x) => x !== manager)) assert.deepEqual(w.managerLane(other, taskId), [], other)
  })
}

test('PS1W-FAIL-DT-01 completed, stopped and teardown ends tell the manager nothing; nor does an interrupted end after the manager\'s stop, after the owner\'s Stop, or of a closed task', async (t) => {
  const w = await led(t)
  const quiet = async (label, id, projectId, run) => {
    const mark = w.managerLane(projectId, id).length
    await run()
    assert.deepEqual(told(w, projectId, id, mark).map((r) => r.summary), [], label)
  }
  for (const outcome of [O.completed, O.teardown, O.stopped]) await quiet(outcome, T1.own2, P.own, () => w.taskTurn(T1.own2, outcome))
  await quiet('after the owner\'s Stop', T1.own2, P.own, () => w.taskTurn(T1.own2, O.interrupted))
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  await quiet('after the manager\'s stop', T1.own, P.own, () => w.taskTurn(T1.own, O.interrupted))
  accepted(await w.manage(P.default, W1.update, { id: T1.def, status: TB2A.status.done }), 'close')
  assert.equal(w.task(T1.def).status, TB2A.status.done)
  await quiet('closed', T1.def, P.default, async () => {
    for (const fn of [...w.io.taskEnds]) fn({ taskId: T1.def, sessionId: seedSession(T1.def), turn: 9, seq: 900_000, startedAtMs: Date.now(), endedAtMs: Date.now(), outcome: O.interrupted, admitted: [] })
    await w.settle()
  })
})

test('PS1W-FAIL-ST-01 the same turn end reported twice tells the manager once; a later abnormal end after a completed turn is told again', async (t) => {
  const w = await led(t)
  const mark = w.managerLane(P.own, T1.own).length
  const now = Date.now()
  const fact = { taskId: T1.own, sessionId: seedSession(T1.own), turn: 1, seq: 500_000, startedAtMs: now, endedAtMs: now, outcome: O.interrupted, admitted: [] }
  for (let i = 0; i < 2; i += 1) { for (const fn of [...w.io.taskEnds]) fn(structuredClone(fact)); await w.settle() }
  assert.equal(told(w, P.own, T1.own, mark).length, 1)
  await w.projectTurn(P.own)
  w.io.seq = 600_000
  await w.taskTurn(T1.own)
  await w.taskTurn(T1.own, O.interrupted)
  assert.equal(told(w, P.own, T1.own, mark).length, 2)
})

// --------------------------------------------------------- N5: the owner's Stop and the manager's words (2026-12-22)

const CONTINUES = Object.freeze([['the owner\'s typed message', { card: false }], ['the owner\'s card answer', { card: true }]])
for (const [label, manager, taskId] of [['a Project', P.own, T1.own], ['main', P.default, T1.def]]) {
  test('PS1W-OWNSTOP-DT-01 while the owner\'s Stop stands, message and answer from ' + label + ' are refused TASK_STOPPED_BY_OWNER on taskId with a hint, change nothing, and nothing of them arrives after the owner continues', async (t) => {
    const w = await led(t)
    const { id } = await w.ask(taskId)
    await w.taskTurn(taskId, O.stopped)
    const words = [next('refused message'), next('refused answer')]
    for (const [action, args] of [[A.message, { text: words[0] }], [A.answer, { requestId: id, text: words[1] }]]) {
      const before = w.frozen()
      const out = refused(await w.act(manager, action, { taskId, ...args }), W1.code.ownerStopped, 'taskId', action)
      assert.ok(typeof out.hint === 'string' && out.hint.trim(), action + ' hint: ' + json(out))
      assert.equal(w.frozen(), before, action + ': nothing changed')
    }
    assert.equal(w.request(taskId, id).state, W1.state.open)
    await w.ownerSays(taskId)
    const got = [...await w.taskTurn(taskId), ...await w.taskTurn(taskId)]
    for (const text of words) assert.deepEqual(withWords(got, text), [], text)
    accepted(await w.act(manager, A.answer, { taskId, requestId: id, text: words[1] }), 'accepted once the owner continued')
  })
}

for (const [label, how] of CONTINUES) {
  test('PS1W-OWNSTOP-ST-01 a message and an answer accepted before the owner\'s Stop but undelivered stay held during it and arrive exactly once after ' + label, async (t) => {
    const w = await led(t)
    const { id } = await w.ask(T1.own)
    const [message, answer] = [next('before the stop'), next('answer before the stop')]
    accepted(await w.act(P.own, A.message, { taskId: T1.own, text: message }))
    accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: id, text: answer }))
    await w.taskTurn(T1.own, O.stopped)
    assert.deepEqual(wakingNow(w, T1.own), [], 'held')
    // A turn that takes a board record while stopped: only the stop notice may be there.
    await w.projectTurn(P.own)
    assert.deepEqual(wakingNow(w, T1.own), [], 'still held')
    await w.ownerSays(T1.own, how)
    const got = [...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own)]
    assert.deepEqual([withWords(got, message).length, withWords(got, answer).length], [1, 1])
  })
}

test('PS1W-OWNSTOP-DT-02 under the owner\'s Stop escalate and stop keep their rules and resume is refused TASK_STOPPED_BY_OWNER; under the manager\'s own stop message and answer are accepted and held until resume', async (t) => {
  const w = await led(t)
  const [mine, theirs] = [await w.ask(T1.own), await w.ask(T1.own2)]
  await w.taskTurn(T1.own, O.stopped)
  refused(await w.act(P.own, A.resume, { taskId: T1.own }), W1.code.ownerStopped, 'taskId')
  accepted(await w.act(P.own, A.escalate, { taskId: T1.own, requestId: mine.id, reason: 'fbtest reason', ownerQuestion: { question: 'fbtest owner?' } }), 'escalate')
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }), 'stop')
  accepted(await w.act(P.own, A.stop, { taskId: T1.own2 }))
  await w.taskTurn(T1.own2, O.interrupted)
  const [message, answer] = [next('held message'), next('held answer')]
  accepted(await w.act(P.own, A.message, { taskId: T1.own2, text: message }))
  accepted(await w.act(P.own, A.answer, { taskId: T1.own2, requestId: theirs.id, text: answer }))
  assert.deepEqual(wakingNow(w, T1.own2), [], 'held')
  accepted(await w.act(P.own, A.resume, { taskId: T1.own2 }))
  const got = [...await w.taskTurn(T1.own2), ...await w.taskTurn(T1.own2)]
  assert.deepEqual([withWords(got, message).length, withWords(got, answer).length], [1, 1])
})

for (const [label, manager, led1, unled] of [['a Project', P.own, T1.own, T1.own2], ['main', P.default, T1.def, null]]) {
  test('PS1W-OWNSTOP-DT-03 taskboard_append by ' + label + ' to a task whose session the owner stopped is refused TASK_STOPPED_BY_OWNER with nothing written, and accepted again once the owner continues; a task without a session takes it', async (t) => {
    const w = await world(t, { doc: fixture({ led: [led1] }) })
    await w.taskTurn(led1, O.stopped)
    const text = next('addition')
    const append = (id) => w.manage(manager, TB2A.tool.append, { id, text })
    const before = w.frozen()
    const out = refused(await append(led1), W1.code.ownerStopped)
    assert.ok(out.hint?.trim(), json(out))
    assert.equal(w.frozen(), before)
    if (unled) accepted(await append(unled), 'without a session')
    await w.ownerSays(led1)
    accepted(await append(led1), 'after the owner continued')
  })
}

// ------------------------------------------------- words a stopped turn took but did not read (review, 2026-12-22)

/** The lane records of taskId that carry words, in queue order. */
const carrying = (w, taskId, words) => w.laneOf(taskId).filter((r) => w.io.view().present(r, [r]).some((part) => String(part.text).includes(words)))
const WORDS = Object.freeze({
  message: (w, text) => w.act(P.own, A.message, { taskId: T1.own, text }),
  addition: (w, text) => w.manage(P.own, TB2A.tool.append, { id: T1.own, text }),
})
for (const [label, say] of Object.entries(WORDS)) {
  test('PS1W-REDELIVER-ST-01 a manager ' + label + ' a stopped turn had taken but not read is queued again under a new key, held by the owner\'s Stop and delivered exactly once after it lifts', async (t) => {
    const w = await led(t)
    const text = next('unread ' + label)
    accepted(await say(w, text))
    const [first] = carrying(w, T1.own, text)
    assert.ok(first, 'precondition: queued')
    assert.ok((await w.dismiss(T1.own)).includes(first), 'precondition: taken and dismissed')
    await w.taskTurn(T1.own, O.stopped)
    const again = carrying(w, T1.own, text).filter((r) => r !== first)
    assert.equal(again.length, 1, 'queued again once: ' + json(again.map((r) => r.key)))
    assert.notEqual(again[0].key, first.key)
    assert.deepEqual(wakingNow(w, T1.own), [], 'held by the owner\'s Stop')
    await w.ownerSays(T1.own)
    const got = [...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own)]
    assert.equal(withWords(got, text).length, 1)
  })

  test('PS1W-REDELIVER-BVA-01 a manager ' + label + ' dismissed again and again is queued again at most three times', async (t) => {
    const w = await led(t)
    const text = next('always unread ' + label)
    accepted(await say(w, text))
    for (let i = 0; i < 6; i += 1) await w.dismiss(T1.own)
    const records = carrying(w, T1.own, text)
    assert.equal(records.length, 1 + 3, json(records.map((r) => r.key)))
    assert.equal(new Set(records.map((r) => r.key)).size, records.length, 'each under its own key')
  })
}

test('PS1W-REDELIVER-DT-01 a dismissal of a closed task\'s words queues nothing again; a request to the manager is not redelivered that way but told again at the manager\'s turn ends until it has read it three times', async (t) => {
  const w = await led(t)
  const text = next('closed before it was read')
  accepted(await w.act(P.own, A.message, { taskId: T1.own, text }))
  const [record] = carrying(w, T1.own, text)
  accepted(await w.manage(P.own, W1.update, { id: T1.own, status: TB2A.status.done }), 'close')
  record.handed = 'dismissed'
  await w.io.view().settle(record, 'dismissed')
  await w.settle()
  assert.equal(w.laneOf(T1.own).filter((r) => r.payloadRef?.exchangeId === record.payloadRef?.exchangeId).length, 1, 'closed: nothing more')
  const { id, question } = await w.ask(T1.own2)
  const lane = () => w.managerLane(P.own, T1.own2).filter((r) => json(r).includes(id))
  const [told] = lane()
  told.handed = 'dismissed'
  await w.io.view().settle(told, 'dismissed')
  await w.settle()
  assert.equal(lane().length, 1, 'a request is not queued again by its dismissal')
  const got = []
  for (let i = 0; i < 5; i += 1) got.push(...await w.projectTurn(P.own))
  assert.equal(withWords(got, question).length, W1.limit.tells, 'an unread telling does not count: the manager still reads it three times')
})
