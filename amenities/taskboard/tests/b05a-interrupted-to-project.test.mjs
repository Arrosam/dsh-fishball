/**
 * B05a "Route an interrupted task turn" (owner decision 2026-12-20, 「用第 2 种修」), the board's half. Written from the
 * lead's requirements of 2026-12-20 (R1–R6 below) alone: src/ is a black box; only the published scheduler/service
 * surface the shared harnesses already drive (../tb2b/world.mjs, ./task-lane/world.mjs) is used.
 *
 * Requirement facts restated:
 * - R1 A bound task whose own Session ends a turn 'interrupted' while it has follow-up-eligible work (in_progress,
 *   unattended: no work session or only idle ones) gets exactly ONE waking follow-up addressed to its OWNING PROJECT
 *   session: enqueueForProject(task.project_id, events, taskId) (non-Default → that Project's lane; p_default → main at
 *   call time inside core). Nothing on the task's own lane (enqueueForTask) for that turn end, nothing to main
 *   (manager.enqueueWake) for a non-Default task.
 * - R2 Its presented text names the task id, says the task's own session (its session id) ended its last turn
 *   abnormally and is idle, and offers taskboard_append (resume), ask_user (ask the owner), taskboard_update to blocked
 *   (with a hook) or dropped. payloadRef.interrupted is true.
 * - R3 The same turn-end fact again (same sessionId + seq) adds nothing; each new interrupted turn end (new seq) while
 *   still eligible adds exactly one more; never a self-loop on the task lane.
 * - R4 No follow-up anywhere for: 'teardown'; 'stopped' (still latches the task's Stop); 'interrupted' with
 *   repaired: true; an interrupted fact whose sessionId is not the task's bound Session; interrupted while the board is
 *   paused (main's Stop) or the task's Stop latch is set; interrupted while the task is not eligible (a work session
 *   running / waiting / unknown, blocked on an unresolved hook, awaiting_review, done, dropped).
 * - R5 Main's own and a Project session's own 'interrupted' turn ends derive no follow-up (unchanged).
 * - R6 After the Project-addressed follow-up, a later 'completed' turn end of the task's own Session nudges it on its
 *   own lane as before (B05). A task-lane follow-up still queued when the interrupted turn end arrives turns obsolete:
 *   the Project fact takes over the unit's latest key.
 *
 * Techniques: decision tables (Project Default / non-Default × outcome completed / interrupted / stopped / teardown ×
 * repaired × sessionId own / foreign; turn-end owner task / main / Project session), equivalence partitions (worker
 * state running / waiting / unknown / idle; task status; block kind; board pause / task Stop latch), boundary values
 * (1, 2, 3 consecutive interrupted turn ends; the same seq observed again), state transitions (completed nudge queued
 * → interrupted: nudge obsolete, Project fact latest → Project fact admitted → completed: nudge on the task lane again).
 *
 * Levels: unit. Routing cases use the TB2b world (real store, service, scheduler and source view; core faked at the
 * published boundary, recording enqueueForProject per Project with the p_default → main target, enqueueForTask and
 * manager.enqueueWake). Turn ends are driven straight through scheduler.evaluate(fact) with the core fact shape
 * {sessionId, seq, outcome, taskId, admitted, ...}. Eligibility gates use the task-lane world (the real row over a
 * fake core without boardQueue.enqueueForProject, so a Default task's Project fact falls back to manager.enqueueWake,
 * i.e. main's events), because it can model running / waiting / unknown work sessions.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { WAKE_ORIGIN, wakeClassOf, wakeSource } from 'fishball-shared/wake-source'
import { TB2B, json, openTb2b } from './tb2b/world.mjs'
import { LANE, LANE_DATA, laneWorld, iso, show } from './task-lane/world.mjs'
import { BLOCK, REVIEW, START, STATUS } from './v4-support.mjs'

const A = TB2B.project.a.id
const P_DEFAULT = TB2B.defaultProject

/** The requirement's published names (R1–R4). */
const B05A = Object.freeze({
  producer: 'fishball-taskboard',
  outcome: Object.freeze({ completed: 'completed', interrupted: 'interrupted', stopped: 'stopped', teardown: 'teardown' }),
  settled: Object.freeze({ admitted: 'admitted' }),
  target: Object.freeze({ project: 'project', main: 'main' }),
  /** R2: what the Project session is offered. */
  tools: Object.freeze({ append: 'taskboard_append', ask: 'ask_user', update: 'taskboard_update' }),
  statuses: Object.freeze([STATUS.blocked, STATUS.dropped]),
  words: Object.freeze({ abnormal: /abnormal/i, idle: /idle/i, hook: /hook/i }),
})
/** Test data only. */
const DATA = Object.freeze({
  repeats: 3,
  firstSeq: 10_000,
  stepMs: 30_000,
  foreign: 'session-fbtest-b05a-foreign',
  laneHookMs: 120_000,
  owner: 'fbtest b05a owner words',
})

// ------------------------------------------------------------------------------------------------- TB2b harness

const flatEvents = (calls) => calls.flatMap((call) => [call].flat())
const namesTask = (event, taskId) => (event?.payloadRef?.taskIds ?? []).includes(taskId)
/** Every Project-lane event naming taskId since a mark, with its call. */
const projectAbout = (s, taskId) => s.projectCalls.flatMap((call) => call.events.filter((event) => namesTask(event, taskId)).map((event) => ({ call, event })))
const projectWaking = (s, taskId) => projectAbout(s, taskId).filter(({ event }) => event.wake === true)
/** Every task-lane event of taskId since a mark. */
const laneAbout = (s, taskId) => s.laneCalls.filter((call) => call.taskId === taskId).flatMap((call) => call.events)
/** Every manager.enqueueWake event naming taskId since a mark. */
const mainAbout = (s, taskId) => flatEvents(s.mainCalls).filter((event) => json(event).includes(taskId))
const showTb = (s) => json({ project: s.projectCalls.map((c) => ({ projectId: c.projectId, taskId: c.taskId, events: c.events.map((e) => ({ key: e.key, wake: e.wake, payloadRef: e.payloadRef })) })), lane: s.laneCalls, main: s.mainCalls })

/** Feeds one core turn-end fact to the scheduler and lets the world settle (evaluate, flush, drain), as its helpers do. */
async function feed(w, fact) {
  await w.scheduler.evaluate(structuredClone(fact))
  await w.flush()
  await w.tick()
}

/**
 * Turn ends with this world's own strictly rising seq (above the TB2b helpers' small seqs, so no collision and never
 * older than an earlier one). Answers the fact as fed, so a case can observe the same turn end again.
 */
function turnEnds(w) {
  let seq = DATA.firstSeq
  return async ({ sessionId, outcome, taskId, ...extra }) => {
    w.advance(DATA.stepMs)
    const fact = { sessionId, seq: ++seq, outcome, ...(taskId === undefined ? {} : { taskId }), admitted: [], ...extra }
    await feed(w, fact)
    return fact
  }
}

/**
 * A bound, in_progress task in `projectId` with no worker whose first notice its own Session already took (settled
 * admitted): eligible for follow-up at its own turn ends. `scene` ({w, turnEnd}) adds it to an existing world.
 */
async function boundTask(t, projectId, label, scene) {
  const w = scene?.w ?? await openTb2b(t)
  const taskId = await w.add(projectId, TB2B.title(label))
  const sessionId = await w.bindTask(taskId, TB2B.taskSession(label))
  await w.tick()
  const told = w.laneOf(taskId).filter((record) => record.wake === true)
  assert.ok(told.length >= 1, 'precondition: ' + label + ' was told once on its own lane: ' + json(w.laneOf(taskId)))
  for (const record of told) await w.settle(record, B05A.settled.admitted)
  await w.tick()
  return { w, taskId, sessionId, turnEnd: scene?.turnEnd ?? turnEnds(w) }
}

/** Exactly one waking interrupted follow-up for taskId on projectId's lane since the mark, nothing else anywhere. */
function oneProjectFollowUp(s, { taskId, projectId }, label) {
  const waking = projectWaking(s, taskId)
  assert.equal(waking.length, 1, label + ': exactly one waking follow-up for the task on Project lanes: ' + showTb(s))
  const [{ call, event }] = waking
  assert.deepEqual([call.projectId, call.taskId], [projectId, taskId], label + ': enqueueForProject(owning Project, events, taskId): ' + json(call))
  assert.equal(event.source, B05A.producer, label + ': from the board: ' + json(event))
  assert.equal(event.payloadRef?.interrupted, true, label + ': payloadRef.interrupted is true: ' + json(event))
  assert.deepEqual(laneAbout(s, taskId), [], label + ': nothing on the task\'s own lane: ' + showTb(s))
  assert.deepEqual(mainAbout(s, taskId), [], label + ': nothing through manager.enqueueWake: ' + showTb(s))
  return { call, event }
}

/** No follow-up of any kind for taskId since the mark: no Project-lane event, no waking task-lane event, no main event. */
function nothingFor(s, taskId, label) {
  assert.deepEqual(projectAbout(s, taskId).map(({ event }) => event.key), [], label + ': no Project-lane event for the task: ' + showTb(s))
  assert.deepEqual(laneAbout(s, taskId).filter((event) => event.wake === true).map((event) => event.key), [], label + ': no waking task-lane event: ' + showTb(s))
  assert.deepEqual(mainAbout(s, taskId), [], label + ': nothing through manager.enqueueWake: ' + showTb(s))
}

// ------------------------------------------------------------------------------------------- R1 / R2: the route

test('B05a-1 (DT non-Default × interrupted): a bound task in Project A whose own Session ends a turn interrupted gets exactly one waking follow-up on Project A\'s lane, stamped {A, task}, marked interrupted; nothing on its own lane, nothing to main', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'r1 project')
  const m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  const s = w.since(m)
  const { event } = oneProjectFollowUp(s, { taskId, projectId: A }, 'Project A')
  assert.equal(event.payloadRef?.projectId, A, 'payloadRef names the owning Project: ' + json(event))
  assert.deepEqual(s.mainCalls, [], 'manager.enqueueWake not called at all: ' + showTb(s))
  assert.deepEqual(s.laneCalls, [], 'enqueueForTask not called at all: ' + showTb(s))
  const handed = s.projectHanded.filter((item) => item.key === event.key)
  assert.equal(handed.length, 1, 'the fact is current and handed once to Project A\'s session: ' + json(s.projectHanded))
  assert.deepEqual([handed[0].target, handed[0].delivery], [{ kind: B05A.target.project, sessionId: TB2B.project.a.sessionId }, { projectId: A, taskId }], 'Project A\'s own session, stamped to the task: ' + json(handed[0]))
})

test('B05a-2 (R2 presentation): the Project session reads the task id, its own session id, that it ended its last turn abnormally and is idle, and the options taskboard_append, ask_user, taskboard_update to blocked (with a hook) or dropped', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'r2 text')
  const m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  const s = w.since(m)
  const { event } = oneProjectFollowUp(s, { taskId, projectId: A }, 'presentation')
  const [handed] = s.projectHanded.filter((item) => item.key === event.key)
  assert.ok(handed, 'precondition: handed to Project A: ' + json(s.projectHanded))
  const text = handed.text
  assert.ok(text.includes(taskId), 'names the task id: ' + text)
  // The entry's own reason: the line(s) naming the task's own session (the shared head and tail are not counted).
  const why = text.split('\n').filter((line) => line.includes(sessionId))
  assert.ok(why.length >= 1, 'names the task\'s own session id: ' + text)
  const line = why.join('\n')
  assert.match(line, B05A.words.abnormal, 'says its last turn ended abnormally: ' + line)
  assert.match(line, B05A.words.idle, 'says the task session is idle: ' + line)
  for (const tool of Object.values(B05A.tools)) assert.ok(line.includes(tool), 'offers ' + tool + ': ' + line)
  for (const status of B05A.statuses) assert.ok(line.includes(status), 'offers ' + B05A.tools.update + ' to ' + status + ': ' + line)
  assert.match(line, B05A.words.hook, 'blocked with a hook: ' + line)
  // The same record as the board's view presents it directly.
  const record = [...w.projectRecords.values()].find((item) => item.key === event.key)
  assert.equal(w.present(record), text, 'the source view\'s present(record) is what the Project session read')
})

test('B05a-1b (DT Default × interrupted): a bound Default task\'s interrupted turn end goes through enqueueForProject(p_default, …, task), which resolves to main\'s target at call time; never manager.enqueueWake and never its own lane', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, P_DEFAULT, 'r1 default')
  const m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  const s = w.since(m)
  const { event } = oneProjectFollowUp(s, { taskId, projectId: P_DEFAULT }, 'Default')
  assert.equal(event.payloadRef?.projectId, P_DEFAULT, 'payloadRef names p_default: ' + json(event))
  const handed = s.projectHanded.filter((item) => item.key === event.key)
  assert.equal(handed.length, 1, 'handed once: ' + json(s.projectHanded))
  assert.deepEqual(handed[0].target, { kind: B05A.target.main, sessionId: TB2B.main }, 'p_default resolves to main\'s target: ' + json(handed[0]))
})

test('B05a-1c (EP only idle workers): a bound task in Project A with an idle work session is still unattended: one Project-addressed follow-up per interrupted turn end', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'r1 idle worker')
  await w.attach(taskId, TB2B.worker('b05a-idle'))
  const m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  oneProjectFollowUp(w.since(m), { taskId, projectId: A }, 'idle worker')
})

// ----------------------------------------------------------------------------------------------- R3: dedupe

test('B05a-3 (BVA 1/2/3 interrupted turn ends; same seq again): each new interrupted turn end adds exactly one Project follow-up with a new key; the same fact observed again adds none; never anything on the task lane', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'r3 dedupe')
  const first = w.mark()
  const keys = []
  for (let i = 1; i <= DATA.repeats; i += 1) {
    const m = w.mark()
    const fact = await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
    const { event } = oneProjectFollowUp(w.since(m), { taskId, projectId: A }, 'interrupted turn end ' + i)
    assert.ok(!keys.includes(event.key), 'turn end ' + i + ': a new fact: ' + json(keys))
    keys.push(event.key)
    await feed(w, fact)
    await feed(w, fact)
    const again = w.since(m)
    assert.deepEqual(projectWaking(again, taskId).map(({ event: e }) => e.key), [event.key], 'turn end ' + i + ' observed again: nothing more: ' + showTb(again))
  }
  const all = w.since(first)
  assert.deepEqual(projectWaking(all, taskId).map(({ event }) => event.key), keys, 'one per interrupted turn end, in order: ' + showTb(all))
  assert.deepEqual(laneAbout(all, taskId), [], 'never a self-loop on the task lane: ' + showTb(all))
  assert.deepEqual(mainAbout(all, taskId), [], 'never main: ' + showTb(all))
})

// ------------------------------------------------------------------------------------ R4: facts not routed (DT)

for (const [label, make] of [
  ['teardown', ({ sessionId, taskId }) => ({ sessionId, taskId, outcome: B05A.outcome.teardown })],
  ['interrupted repaired (crash repair)', ({ sessionId, taskId }) => ({ sessionId, taskId, outcome: B05A.outcome.interrupted, repaired: true })],
  ['interrupted from a foreign sessionId', ({ taskId }) => ({ sessionId: DATA.foreign, taskId, outcome: B05A.outcome.interrupted })],
]) {
  test('B05a-4 (DT ' + label + '): no follow-up anywhere, repeated; control: a plain interrupted turn end of the task\'s own Session afterwards is still routed once to Project A', async (t) => {
    const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'r4 ' + label)
    const m = w.mark()
    for (let i = 0; i < 2; i += 1) await turnEnd(make({ sessionId, taskId }))
    nothingFor(w.since(m), taskId, label)
    const m2 = w.mark()
    await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
    oneProjectFollowUp(w.since(m2), { taskId, projectId: A }, 'control after ' + label)
  })
}

test('B05a-4 (DT stopped, ST stop latch): the task\'s own stopped turn end routes nothing and latches its Stop: later interrupted turn ends of its Session route nothing either; another task in the same Project is still routed', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'r4 stopped')
  const other = await boundTask(t, A, 'r4 stopped bystander', { w, turnEnd })
  const m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.stopped })
  nothingFor(w.since(m), taskId, 'the stop')
  for (let i = 0; i < 2; i += 1) await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  nothingFor(w.since(m), taskId, 'interrupted while the task\'s Stop latch is set')
  const m2 = w.mark()
  await turnEnd({ sessionId: other.sessionId, taskId: other.taskId, outcome: B05A.outcome.interrupted })
  oneProjectFollowUp(w.since(m2), { taskId: other.taskId, projectId: A }, 'control: the other task')
  nothingFor(w.since(m2), taskId, 'the latched task during the other\'s turn end')
})

// --------------------------------------------------------------------------- R5: managers' own interrupted turns

test('B05a-5 (DT turn-end owner main / Project session): main\'s and Project A\'s own interrupted turn ends derive no follow-up for Default, Project A or bound tasks; control: Project A\'s completed turn end still follows up its unbound task', async (t) => {
  const { w, taskId: bound, turnEnd } = await boundTask(t, A, 'r5 bound')
  const unboundA = await w.add(A, TB2B.title('r5 unbound A'))
  const unboundDefault = await w.add(P_DEFAULT, TB2B.title('r5 unbound default'))
  await w.tick()
  const m = w.mark()
  for (let i = 0; i < 2; i += 1) {
    await turnEnd({ sessionId: TB2B.main, outcome: B05A.outcome.interrupted })
    await turnEnd({ sessionId: TB2B.project.a.sessionId, projectId: A, outcome: B05A.outcome.interrupted })
  }
  const s = w.since(m)
  for (const id of [bound, unboundA, unboundDefault]) nothingFor(s, id, 'managers\' interrupted turn ends, task ' + id)
  assert.deepEqual(s.projectCalls.flatMap((call) => call.events).filter((event) => event.payloadRef?.interrupted === true), [], 'no interrupted-marked fact at all: ' + showTb(s))
  const m2 = w.mark()
  await turnEnd({ sessionId: TB2B.project.a.sessionId, projectId: A, outcome: B05A.outcome.completed })
  const s2 = w.since(m2)
  assert.equal(projectWaking(s2, unboundA).length, 1, 'control: Project A\'s completed turn end follows up its unbound task: ' + showTb(s2))
  assert.notEqual(projectWaking(s2, unboundA)[0].event.payloadRef?.interrupted, true, 'control: an ordinary follow-up, not interrupted-marked')
})

// ---------------------------------------------------------------------------------------- R6: state transitions

test('B05a-6 (ST nudge queued → interrupted → Project fact admitted → completed): the queued task-lane nudge turns obsolete and the Project fact becomes the unit\'s latest; a later completed turn end nudges on the task\'s own lane again, not on the Project lane', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'r6 transitions')
  let m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.completed })
  const queued = w.since(m).laneRecords.filter((record) => record.delivery?.taskId === taskId && record.wake === true)
  assert.equal(queued.length, 1, 'precondition: a completed turn end queued one nudge on the task lane: ' + json(w.since(m).laneRecords))
  assert.equal(w.isCurrent(queued[0]), true, 'precondition: the nudge is current and undelivered')
  m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  const { event } = oneProjectFollowUp(w.since(m), { taskId, projectId: A }, 'interrupted over a queued nudge')
  assert.deepEqual([w.isCurrent(queued[0]), w.isObsolete(queued[0])], [false, true], 'the queued nudge turned obsolete: ' + json(queued[0]))
  assert.equal(w.doc().wakes[taskId]?.latest, event.key, 'the Project fact holds the unit\'s latest key: ' + json(w.doc().wakes[taskId]))
  assert.ok(w.since(m).projectHanded.some((item) => item.key === event.key), 'precondition: the Project fact was admitted by Project A: ' + json(w.since(m).projectHanded))
  m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.completed })
  const s = w.since(m)
  const nudges = laneAbout(s, taskId).filter((e) => e.wake === true)
  assert.equal(nudges.length, 1, 'a later completed turn end nudges once on the task\'s own lane: ' + showTb(s))
  assert.notEqual(nudges[0].payloadRef?.interrupted, true, 'an ordinary B05 nudge: ' + json(nudges[0]))
  assert.deepEqual(projectAbout(s, taskId), [], 'the completed turn end puts nothing on the Project lane: ' + showTb(s))
  assert.deepEqual(mainAbout(s, taskId), [], 'nor on main: ' + showTb(s))
})

// --------------------------------------------------------------------- R4: eligibility gates (task-lane world)

/** A Default task in the lane world: its Project fact falls back to main's events (no enqueueForProject in this core). */
const routedToMain = (s, id) => s.mainAbout(id).filter((event) => event.wake === true && event.payloadRef?.interrupted === true)
function laneNothing(s, id, label) {
  assert.deepEqual(s.waking(id).map((record) => record.key), [], label + ': nothing waking on the task lane: ' + show(s))
  assert.deepEqual(s.mainAbout(id), [], label + ': no Project (main) follow-up: ' + show(s))
}
function laneOne(s, id, label) {
  assert.equal(routedToMain(s, id).length, 1, label + ': one interrupted follow-up to the owning (Default) Project session: ' + show(s))
  assert.deepEqual(s.waking(id).map((record) => record.key), [], label + ': nothing waking on the task lane: ' + show(s))
}
/** Two interrupted turn ends of the task's own Session after a completed one (which takes any pending notice). */
async function interruptedTwice(w, id) {
  await w.taskTurn(id)
  const m = w.mark()
  for (let i = 0; i < 2; i += 1) await w.taskTurn(id, { outcome: LANE.outcome.interrupted })
  return w.since(m)
}

for (const [label, setup, back] of [
  ['running', async (w, a, worker) => w.attach(a, worker, LANE_DATA.state.running, { target: 'y' }), async (w, worker) => w.setState(worker, LANE_DATA.state.idle, 'y')],
  ['waiting', async (w, a, worker) => w.attach(a, worker, LANE_DATA.state.waiting, { target: 'y' }), async (w, worker) => w.setState(worker, LANE_DATA.state.idle, 'y')],
  ['unknown', async (w, a, worker) => { await w.attach(a, worker, LANE_DATA.state.idle, { target: 'y' }); await w.connect('y', false) }, async (w) => w.connect('y', true)],
]) {
  test('B05a-4 (EP worker ' + label + ' beside an idle one; ST back to all idle): interrupted turn ends route nothing while one work session is ' + label + '; once every one is idle, one is routed again', async (t) => {
    const w = await laneWorld(t)
    const a = await w.add('b05a ' + label)
    await w.attach(a, LANE_DATA.worker('idle'), LANE_DATA.state.idle)
    const worker = LANE_DATA.worker(label)
    await setup(w, a, worker)
    laneNothing(await interruptedTwice(w, a), a, 'a work session ' + label)
    await back(w, worker)
    await w.taskTurn(a)
    const m = w.mark()
    await w.taskTurn(a, { outcome: LANE.outcome.interrupted })
    laneOne(w.since(m), a, 'control: all idle again')
  })
}

test('B05a-4 (BVA time hook): a task blocked on a time hook routes nothing at its interrupted turn ends now and at hook.at − 1 ms; control: at hook.at the block releases and the next interrupted turn end is routed once', async (t) => {
  const w = await laneWorld(t)
  const hookAt = START + DATA.laneHookMs
  const a = await w.add('b05a time hook', { status: STATUS.blocked, block: BLOCK.time(iso(hookAt)) })
  laneNothing(await interruptedTwice(w, a), a, 'blocked on a pending time hook')
  await w.advance(DATA.laneHookMs - 1)
  assert.equal(Date.now(), hookAt - 1, 'test data: 1 ms before the release')
  laneNothing(await interruptedTwice(w, a), a, 'at hook.at − 1 ms')
  await w.advance(1)
  await w.taskTurn(a)
  const m = w.mark()
  await w.taskTurn(a, { outcome: LANE.outcome.interrupted })
  laneOne(w.since(m), a, 'control: released at hook.at')
})

test('B05a-4 (EP blocked on an unfinished dependency; control done): interrupted turn ends route nothing; once the dependency is done, one is routed', async (t) => {
  const w = await laneWorld(t)
  const d = await w.add('b05a dependency')
  const a = await w.add('b05a after dependency', { status: STATUS.blocked, block: BLOCK.dependency(d) })
  laneNothing(await interruptedTwice(w, a), a, 'blocked on unfinished D')
  await w.ok(LANE.tool.update, { id: d, status: STATUS.done })
  await w.taskTurn(a)
  const m = w.mark()
  await w.taskTurn(a, { outcome: LANE.outcome.interrupted })
  laneOne(w.since(m), a, 'control: D done')
})

for (const [label, change] of [
  ['awaiting_review', { status: STATUS.awaitingReview, review: REVIEW }],
  ['done', { status: STATUS.done }],
  ['dropped', { status: STATUS.dropped }],
]) {
  test('B05a-4 (EP status ' + label + '): a bound task once ' + label + ' gets no follow-up from its own Session\'s interrupted turn ends', async (t) => {
    const w = await laneWorld(t)
    const a = await w.add('b05a ' + label)
    const sessionId = w.core.sessionOf(a)
    await w.taskTurn(a)
    await w.ok(LANE.tool.update, { id: a, ...change })
    assert.equal((await w.card(a)).status, change.status, 'precondition: ' + label)
    const m = w.mark()
    for (let i = 0; i < 2; i += 1) await w.taskTurn(a, { outcome: LANE.outcome.interrupted, sessionId })
    laneNothing(w.since(m), a, label)
  })
}

test('B05a-4 (EP board paused by main\'s Stop; ST resumed): interrupted turn ends of a bound task route nothing while the board is paused; after the owner\'s message to main resumes it, one is routed', async (t) => {
  const w = await laneWorld(t)
  const a = await w.add('b05a paused')
  await w.taskTurn(a)
  await w.mainTurn(LANE.outcome.stopped)
  assert.ok((await w.board()).paused, 'precondition: main\'s Stop pauses the board')
  const m = w.mark()
  for (let i = 0; i < 2; i += 1) await w.taskTurn(a, { outcome: LANE.outcome.interrupted })
  laneNothing(w.since(m), a, 'board paused')
  const owner = { id: 'fbtest-b05a-owner', role: 'user', content: [{ type: 'text', text: DATA.owner }], source: { kind: LANE.ownerKind } }
  await w.say(LANE_DATA.main, owner)
  assert.equal((await w.board()).paused ?? null, null, 'precondition: the owner\'s message to main resumed the board')
  const m2 = w.mark()
  await w.taskTurn(a, { outcome: LANE.outcome.interrupted })
  laneOne(w.since(m2), a, 'control: resumed')
})

test('B05a-4 (EP task Stop latch; ST lifted): after the task Session\'s own stopped turn end, its interrupted turn ends route nothing; an admitted card answer on its lane lifts the latch and the next interrupted turn end is routed once', async (t) => {
  const w = await laneWorld(t)
  const a = await w.add('b05a latched')
  await w.taskTurn(a)
  await w.taskTurn(a, { outcome: LANE.outcome.stopped })
  const m = w.mark()
  for (let i = 0; i < 2; i += 1) await w.taskTurn(a, { outcome: LANE.outcome.interrupted })
  laneNothing(w.since(m), a, 'task Stop latch set')
  const card = { id: 'fbtest-b05a-card', role: 'user', content: [{ type: 'text', text: DATA.owner }], source: wakeSource([{ seq: 1, origin: WAKE_ORIGIN.cardAnswer, class: wakeClassOf(WAKE_ORIGIN.cardAnswer, false), source: LANE.coreSource, key: 'fbtest-b05a-card-key', blocks: [0, 1] }]) }
  await w.say(w.core.sessionOf(a), card)
  assert.notEqual((await w.card(a)).wake?.state, LANE.pausedState, 'precondition: the latch is lifted')
  const m2 = w.mark()
  await w.taskTurn(a, { outcome: LANE.outcome.interrupted })
  laneOne(w.since(m2), a, 'control: latch lifted')
})
