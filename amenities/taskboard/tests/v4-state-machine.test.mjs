// Task Board v4 status machines (README §1; LEAD): the manual table per kind as a full state-transition table, the
// same-status re-block and re-arm, IN_PROGRESS_VIA_RUNNING_SESSION, the session locks as a decision table (work tasks
// only: sessions never lock or move a watching task), payloads per kind and the removed todo status.
import assert from 'node:assert/strict'
import test from 'node:test'
import { allowedTargets, transitionRefusal } from '../src/rules.js'
import { BLOCK, CODE, HOOK_DEF, KIND, KIND_STATUSES, REMOVED, REVIEW, SESSION_STATE, STATUS, TABLE, WAITING_FOR_OWNER, WATCH_STATE, answer, json, refused, v4World } from './v4-support.mjs'

/** Test data: a stored task of one kind and status. */
const taskOf = (kind, status, extra = {}) => ({ id: 't_fbtest-sm', kind, project_id: 'p_default', title: 'fbtest sm', note: '', status, version: 1, createdAt: 0, updatedAt: 0, ...extra })
const sessionsOf = (states) => states.map((state, i) => ({ bindingId: 'b_fbtest_' + i, sessionId: 'session-fbtest-' + i, state }))
/** Every status name a request may carry, todo included (it is refused as input, never a table move). */
const TARGETS = Object.freeze([...KIND_STATUSES.work, STATUS.watching])
/** Same-status writes the requirements define: a re-block (work) and a re-arm (watching). */
const SAME_STATUS = Object.freeze({ work: Object.freeze([STATUS.blocked]), watching: Object.freeze([STATUS.watching]) })
/** The refusal LEAD names for a move outside the table: to in_progress on a work task, else not allowed. */
const refusalCode = (kind, to) => (kind === KIND.work && to === STATUS.inProgress ? CODE.inProgressViaRunning : CODE.notAllowed)

for (const kind of [KIND.work, KIND.watching]) {
  test('TB4-SM-ST-' + kind + ': the manual table of a ' + kind + ' task with no session, every from × to: allowed exactly as listed (and the defined same-status write), else the named refusal with from, to, allowed and a hint', () => {
    for (const from of KIND_STATUSES[kind]) {
      const task = taskOf(kind, from)
      assert.deepEqual([...allowedTargets(task, [])].sort(), [...TABLE[kind][from]].sort(), kind + ' ' + from + ' allowedTargets')
      for (const to of TARGETS) {
        if (to === from && !SAME_STATUS[kind].includes(to)) continue // a same-status no-op is not defined by the requirements
        const out = transitionRefusal({ task, to, sessions: [] })
        const label = kind + ' ' + from + ' → ' + to
        if (TABLE[kind][from].includes(to) || (to === from && SAME_STATUS[kind].includes(to))) { assert.equal(out, undefined, label + ' is allowed: ' + json(out)); continue }
        refused(out, refusalCode(kind, to))
        assert.deepEqual([out.from, out.to, [...out.allowed].sort(), typeof out.hint], [from, to, [...TABLE[kind][from]].sort(), 'string'], label + ': ' + json(out))
        assert.ok(!CODE.retired.includes(out.code), label + ' uses no retired code')
      }
    }
  })
}

/** C §3.1 rules (unchanged by v4) as a decision table over session mixes, for work tasks; watching tasks have no lock. */
const MIXES = Object.freeze({
  none: [], idle: [SESSION_STATE.idle], running: [SESSION_STATE.running], waiting: [SESSION_STATE.waiting], unknown: [SESSION_STATE.unknown],
  'running+idle': [SESSION_STATE.running, SESSION_STATE.idle], 'running+waiting': [SESSION_STATE.running, SESSION_STATE.waiting],
})
const LOCK = Object.freeze({ running: CODE.stillRunning, 'running+idle': CODE.stillRunning, waiting: CODE.waitingForOwner, 'running+waiting': CODE.waitingForOwner })
test('TB4-SM-DT-01: a work task in_progress → blocked / awaiting_review per session mix: none and idle allow it; running locks SESSIONS_STILL_RUNNING, waiting SESSIONS_WAITING_FOR_OWNER (waiting beats running), unknown SESSION_STATE_UNKNOWN; done and dropped stay allowed under every lock', () => {
  for (const [mix, states] of Object.entries(MIXES)) {
    const task = taskOf(KIND.work, STATUS.inProgress)
    const sessions = sessionsOf(states)
    const code = LOCK[mix] ?? (mix === 'unknown' ? CODE.stateUnknown : undefined)
    for (const to of [STATUS.blocked, STATUS.awaitingReview]) {
      const out = transitionRefusal({ task, to, sessions })
      if (code === undefined) assert.equal(out, undefined, mix + ' → ' + to + ': ' + json(out))
      else refused(out, code)
    }
    for (const to of [STATUS.done, STATUS.dropped]) assert.equal(transitionRefusal({ task, to, sessions }), undefined, mix + ' → ' + to + ' (closing) is never locked')
  }
})
test('TB4-SM-DT-02: a watching task (armed or fired) under every session mix: its sessions never lock it — watching → dropped and the re-arm stay allowed, every other target stays STATUS_TRANSITION_NOT_ALLOWED (never a session code)', () => {
  for (const [mix, states] of Object.entries(MIXES)) {
    for (const state of [WATCH_STATE.armed, WATCH_STATE.fired]) {
      const task = taskOf(KIND.watching, STATUS.watching, { watch: { id: 'wa_fbtest', hookId: 'wh_fbtest', title: 'fbtest', kind: 'timer', state, armedAt: 0, dueAt: 1 } })
      const sessions = sessionsOf(states)
      const label = mix + ' ' + state
      assert.deepEqual(allowedTargets(task, sessions), [STATUS.dropped], label)
      for (const to of [STATUS.dropped, STATUS.watching]) assert.equal(transitionRefusal({ task, to, sessions }), undefined, label + ' → ' + to)
      for (const to of [STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done]) refused(transitionRefusal({ task, to, sessions }), CODE.notAllowed)
    }
  }
})

test('TB4-SM-EP-01: taskboard_update with status "todo" is invalid-input on status with a hint naming the replacement, for a work and a watching task; nothing changes', async (t) => {
  const w = await v4World(t)
  const work = await w.addOne('fbtest todo work')
  const watching = await w.watching('fbtest todo watching')
  for (const id of [work, watching]) {
    const before = w.doc()
    const out = refused(await w.update({ id, status: REMOVED.todo }), CODE.invalidInput, 'status')
    assert.equal(typeof out.hint, 'string', 'a hint: ' + json(out))
    assert.equal(w.doc(), before, 'nothing written')
  }
})

test('TB4-SM-ST-02: re-block blocked → blocked replaces the hook and stays blocked; blocked → blocked and in_progress → blocked without a block are invalid-input block; a block on a non-blocked target is refused', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest reblock', { status: STATUS.blocked, block: BLOCK.time() })
  const other = await w.addOne('fbtest reblock target')
  await w.ok({ id, status: STATUS.blocked, block: BLOCK.dependency(other) })
  assert.deepEqual([w.task(id).status, w.task(id).block.hook.kind, w.task(id).block.hook.taskId], [STATUS.blocked, 'dependency', other])
  refused(await w.update({ id, status: STATUS.blocked }), CODE.invalidInput, 'block')
  refused(await w.update({ id: other, status: STATUS.blocked }), CODE.invalidInput, 'block')
  assert.equal(w.task(other).status, STATUS.inProgress)
  refused(await w.update({ id: other, status: STATUS.done, block: BLOCK.time() }), CODE.invalidInput, 'block')
  assert.equal(w.task(other).status, STATUS.inProgress)
})

test('TB4-SM-ST-03: a watching task: watching → watching without a watch, or with an unknown hook, is refused and the arm is kept; (A02) main\'s re-arm with its saved hook is task-not-owned, the arm kept; watching → dropped; dropped → watching refused', async (t) => {
  const w = await v4World(t)
  const id = await w.watching('fbtest rearm')
  const first = w.task(id).watch
  for (const bad of [{ id, status: STATUS.watching }, { id, status: STATUS.watching, watch: { hookId: 'wh_fbtest-unknown' } }]) {
    const out = await w.update(bad)
    assert.equal(out.ok, false, json(bad) + ': ' + json(out))
    assert.deepEqual(w.task(id).watch, first, 'the arm is kept')
  }
  // Updated, A02: main's re-arm with a saved hook is refused task-not-owned (only the card's own task Session arms it,
  // through taskboard_watch_own: the re-arm with a new arm id is a02-watch-own's A02-U3/U9) and the arm is kept.
  const before = w.doc()
  refused(await w.update({ id, status: STATUS.watching, watch: { hookId: first.hookId } }), CODE.taskNotOwned)
  assert.equal(w.doc(), before, 'nothing written')
  await w.ok({ id, status: STATUS.dropped })
  const reopened = await w.update({ id, status: STATUS.watching, watch: { hookId: first.hookId } })
  assert.ok(reopened?.ok === false && [CODE.notAllowed, CODE.taskNotOwned].includes(reopened.code), 'dropped → watching refused: ' + json(reopened))
  assert.equal(w.task(id).status, STATUS.dropped)
})

test('TB4-SM-EP-02: payloads by kind: a watch on a work task is refused (watch), a block or a review on a watching task is refused STATUS_TRANSITION_NOT_ALLOWED; nothing changes', async (t) => {
  const w = await v4World(t)
  const work = await w.addOne('fbtest payload work')
  const watching = await w.watching('fbtest payload watching')
  const hookId = w.task(watching).watch.hookId
  const before = w.doc()
  refused(await w.update({ id: work, status: STATUS.watching, watch: { hookId } }), CODE.notAllowed)
  refused(await w.update({ id: work, status: STATUS.blocked, block: BLOCK.time(), watch: { hookId } }), CODE.invalidInput, 'watch')
  refused(await w.update({ id: watching, status: STATUS.blocked, block: BLOCK.time() }), CODE.notAllowed)
  refused(await w.update({ id: watching, status: STATUS.awaitingReview, review: REVIEW }), CODE.notAllowed)
  refused(await w.update({ id: watching, status: STATUS.done }), CODE.notAllowed)
  refused(await w.update({ id: watching, status: STATUS.inProgress }), CODE.notAllowed)
  assert.equal(w.doc(), before, 'nothing written')
})

test('TB4-SM-ST-04: attaching never changes a status by itself: an idle session on an in_progress, a blocked and a watching task leaves each as it was', async (t) => {
  const w = await v4World(t)
  const ids = [await w.addOne('fbtest attach ip'), await w.addOne('fbtest attach blocked', { status: STATUS.blocked, block: BLOCK.time() }), await w.watching('fbtest attach watching')]
  const before = ids.map((id) => w.task(id).status)
  for (const id of ids) await w.attach(id)
  assert.deepEqual(ids.map((id) => w.task(id).status), before)
})

test('TB4-SM-ST-05: host rules by kind: a running session moves a blocked work task to in_progress and a waiting one holds it blocked (waiting_for_owner); on a watching task neither moves its status, armed or fired', async (t) => {
  const w = await v4World(t)
  const work = await w.addOne('fbtest host blocked', { status: STATUS.blocked, block: BLOCK.time() })
  const running = await w.attach(work, { state: SESSION_STATE.idle })
  w.states[running] = SESSION_STATE.running
  await w.tick()
  assert.equal(w.task(work).status, STATUS.inProgress, 'rule 1')
  w.states[running] = SESSION_STATE.waiting
  await w.tick()
  assert.deepEqual([w.task(work).status, w.task(work).blockedReason], [STATUS.blocked, WAITING_FOR_OWNER], 'rule 0')
  const watching = await w.watching('fbtest host watching', HOOK_DEF.timer('fbtest host timer', 60_000))
  const session = await w.attach(watching)
  for (const state of [SESSION_STATE.running, SESSION_STATE.waiting, SESSION_STATE.unknown, SESSION_STATE.idle]) {
    w.states[session] = state
    await w.tick()
    assert.equal(w.task(watching).status, STATUS.watching, 'armed, ' + state)
  }
  await w.tick(60_000)
  assert.equal(w.task(watching).watch.state, WATCH_STATE.fired, 'precondition: the timer fired')
  for (const state of [SESSION_STATE.running, SESSION_STATE.waiting, SESSION_STATE.idle]) {
    w.states[session] = state
    await w.tick()
    assert.equal(w.task(watching).status, STATUS.watching, 'fired, ' + state)
  }
  w.states[session] = SESSION_STATE.running
  await w.tick()
  await w.ok({ id: watching, status: STATUS.dropped })
})

test('TB4-SM-EP-03: Fishball never sets in_progress: from blocked, awaiting_review, done and dropped it is IN_PROGRESS_VIA_RUNNING_SESSION through taskboard_update too', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest never ip', { status: STATUS.blocked, block: BLOCK.time() })
  refused(await w.update({ id, status: STATUS.inProgress }), CODE.inProgressViaRunning)
  await w.ok({ id, status: STATUS.awaitingReview, review: REVIEW })
  refused(await w.update({ id, status: STATUS.inProgress }), CODE.inProgressViaRunning)
  await w.ok({ id, status: STATUS.dropped })
  refused(await w.update({ id, status: STATUS.inProgress }), CODE.inProgressViaRunning)
  await w.ok({ id, status: STATUS.done })
  refused(await w.update({ id, status: STATUS.inProgress }), CODE.inProgressViaRunning)
})
test('TB4-SM-ST-06: the owner\'s moves by kind: Drop closes an armed watching task and an in_progress work task; Reopen moves done and dropped work to in_progress and a dropped watching task to watching with no arm; Reopen of an open task is refused STATUS_TRANSITION_NOT_ALLOWED', async (t) => {
  const w = await v4World(t)
  const drop = (id) => answer(() => w.service.drop({ taskId: id, expectedVersion: w.task(id).version }))
  const watching = await w.watching('fbtest owner watching')
  const work = await w.addOne('fbtest owner work')
  await w.bindTask(watching)
  await w.bindTask(work)
  for (const id of [watching, work]) {
    const out = await drop(id)
    assert.equal(out.ok, true, json(out))
    assert.equal(w.task(id).status, STATUS.dropped)
  }
  assert.equal((await w.reopen(watching, 'fbtest watch again')).ok, true)
  assert.deepEqual([w.task(watching).status, w.task(watching).watch?.state === WATCH_STATE.armed], [STATUS.watching, false], json(w.task(watching)))
  assert.equal((await w.reopen(work, 'fbtest work again')).ok, true)
  assert.equal(w.task(work).status, STATUS.inProgress)
  await w.ok({ id: work, status: STATUS.done })
  assert.equal((await w.reopen(work, 'fbtest once more')).ok, true)
  assert.equal(w.task(work).status, STATUS.inProgress)
  for (const id of [work, watching]) refused(await w.reopen(id, 'fbtest open'), CODE.notAllowed)
})
