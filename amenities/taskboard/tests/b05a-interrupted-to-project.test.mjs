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
 * Code-review requirements (owner-approved feature, 2026-12-20), restated:
 * - RV1 A bound WATCHING task (kind watching, status watching, bound to its own Session) has its turn follow-ups
 *   superseded like any task's: a queued, undelivered completed-turn nudge on its own lane turns obsolete once an
 *   interrupted turn end routes the Project follow-up; conversely a still-queued Project interrupted follow-up turns
 *   obsolete once a later completed turn end of the task Session produces a newer follow-up (the reverse direction is
 *   also checked for a plain work task). The watch fire notice keeps its own rules (no new assertion here).
 * - RV2 (revised 2026-12-20; supersedes "pendingKey is not that key") After the interrupted turn end alone, the
 *   Project-addressed follow-up IS the task unit's pending delivery: the stored wake record doc.wakes[taskId] has both
 *   pendingKey and latest equal to the Project fact's key, and that key starts with the published prefix 'interrupted:'.
 *   Moving the task to Project B while that follow-up is still queued for Project A leaves no pendingKey naming the
 *   withdrawn fact (undefined, or a fact still in the stored facts), and Project A never receives the old follow-up.
 *   After the move and a restart with an eligible task and a quiet lane (taskRecovery true), one recovery follow-up
 *   reaches the task's own lane.
 * - RV4 (restart without a move) A bound task in Project A with an earlier task-lane follow-up already admitted (so a
 *   restart recovery would otherwise be possible: control) whose Session ends a turn interrupted while the Project A
 *   follow-up is queued but not yet admitted (Project A held): after a restart over the same stored doc with taskRecovery
 *   true, no recovery follow-up reaches the task's own lane (nor main, nor a second Project fact), the Project A
 *   follow-up is still current (not obsolete), and once the hold is released Project A receives it exactly once.
 * - RV5 (owner-repeat counter) A bound task carrying a standing owner instruction addressed to its own Session (its
 *   review sent back with feedback, admitted on its lane): two separate interrupted turn ends, each Project follow-up
 *   admitted before the next; the presented text of each carries "Task board: repeat N of the owner's instruction
 *   below" with the quoted feedback, and the second's N is exactly the first's N + 1.
 * - RV3 The interrupted follow-up's entry for the task (its own line(s); the shared head and tail are not counted)
 *   offers, per kind: plain work task: taskboard_append, ask_user, taskboard_update to "blocked" with a hook, "dropped";
 *   work task with an open procedure step: taskboard_append, ask_user, taskboard_step action "block", "dropped" and not
 *   taskboard_update to "blocked"; watching task: taskboard_append, ask_user, "dropped" and no blocked offer.
 *
 * Techniques: decision tables (Project Default / non-Default × outcome completed / interrupted / stopped / teardown ×
 * repaired × sessionId own / foreign; turn-end owner task / main / Project session), equivalence partitions (worker
 * state running / waiting / unknown / idle; task status; block kind; board pause / task Stop latch), boundary values
 * (1, 2, 3 consecutive interrupted turn ends; the same seq observed again), state transitions (completed nudge queued
 * → interrupted: nudge obsolete, Project fact latest → Project fact admitted → completed: nudge on the task lane again;
 * RV1 both supersession directions for a watching task; RV2 Project fact queued for A (pending + latest) → move to B →
 * restart → recovery on the task lane; RV4 Project fact queued for A → restart → still current, no recovery → hold
 * released → admitted once; RV4 control admitted lane follow-up → restart → one recovery), decision table RV3 (task
 * kind plain work / work with an open procedure step / watching × offered tool or status present / absent), decision
 * table RV4 (interrupted Project fact pending yes / no × restart → recovery no / yes), equivalence partitions RV1 (task
 * kind work / watching), boundary values RV5 (two consecutive admitted interrupted follow-ups: repeat N, N + 1).
 *
 * Levels: unit. Routing cases use the TB2b world (real store, service, scheduler and source view; core faked at the
 * published boundary, recording enqueueForProject per Project with the p_default → main target, enqueueForTask and
 * manager.enqueueWake). Turn ends are driven straight through scheduler.evaluate(fact) with the core fact shape
 * {sessionId, seq, outcome, taskId, admitted, ...}. A restart reopens the TB2b world over the stored doc with the same id
 * generator; for RV4 the harness's core-side Project record (core's durable queue, not the board's doc) is carried into
 * the restarted world unchanged, as core's queue survives a board restart. Eligibility gates use the task-lane world (the real row over a
 * fake core without boardQueue.enqueueForProject, so a Default task's Project fact falls back to manager.enqueueWake,
 * i.e. main's events), because it can model running / waiting / unknown work sessions.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { WAKE_ORIGIN, wakeClassOf, wakeSource } from 'fishball-shared/wake-source'
import { TB2B, docWithProjects, json, openTb2b } from './tb2b/world.mjs'
import { LANE, LANE_DATA, laneWorld, iso, show } from './task-lane/world.mjs'
import { ids } from './unit/scheduler.mjs'
import { seedLegacyWatching } from './watch-seed.mjs'
import { BLOCK, KIND, PROCEDURE, REVIEW, START, STATUS, WAKE, stepsOf } from './v4-support.mjs'

const A = TB2B.project.a.id
const B = TB2B.project.b.id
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
  /** RV3: a procedure task's step tool and its block action. */
  step: Object.freeze({ tool: 'taskboard_step', block: 'block' }),
  /** RV2 (revised): the published key prefix of an interrupted turn's Project-addressed follow-up. */
  interruptedPrefix: 'interrupted:',
})
/** RV5: the owner-repeat line's number in a presented text ("Task board: repeat N of the owner's instruction below"). */
const REPEAT = new RegExp(WAKE.repeat('\u0000').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\u0000', '(\\d+)'), 'g')
const repeatsIn = (text) => [...text.matchAll(REPEAT)].map((match) => Number(match[1]))
/** A status or action as the board's text offers it: quoted. */
const quoted = (name) => '"' + name + '"'
/** Test data only. */
const DATA = Object.freeze({
  repeats: 3,
  firstSeq: 10_000,
  stepMs: 30_000,
  foreign: 'session-fbtest-b05a-foreign',
  laneHookMs: 120_000,
  owner: 'fbtest b05a owner words',
  watchNote: 'fbtest b05a watch note',
  procedure: PROCEDURE([['fbtest b05a step']]),
  feedback: 'fbtest b05a rv5 send back feedback',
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
async function boundTask(t, projectId, label, scene, extra) {
  const w = scene?.w ?? await openTb2b(t)
  const taskId = await w.add(projectId, TB2B.title(label), extra)
  return bindTold(w, taskId, label, scene)
}

/** Binds stored task taskId to its own Session and settles admitted the first notice that Session was told. */
async function bindTold(w, taskId, label, scene) {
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

// ------------------------------------------------------------------------------- RV1: watching task supersession

/**
 * A bound, unarmed WATCHING task in Project A (kind watching, status watching): seeded as a stored card (taskboard_add
 * needs a scheduled watch now; watch-seed.mjs builds the card through the board's own work add), then bound to its own
 * Session, whose first notice is settled admitted (as boundTask does for a work task).
 */
async function boundWatching(t, label) {
  let n = 0
  const seeded = seedLegacyWatching(docWithProjects(), { title: TB2B.title(label), note: DATA.watchNote }, { at: START, newId: (prefix) => prefix + 'fbtest-b05a-' + (++n), project: A })
  const w = await openTb2b(t, { doc: seeded.doc })
  const scene = await bindTold(w, seeded.task.id, label)
  const card = w.task(scene.taskId)
  assert.deepEqual([card.kind, card.status, card.project_id, card.taskSessionId], [KIND.watching, STATUS.watching, A, scene.sessionId], 'precondition: a bound watching task in Project A: ' + json(card))
  return scene
}
/** The Project-lane record of a fact by key (the harness's core-side store). */
const projectRecordOf = (w, key) => [...w.projectRecords.values()].find((record) => record.key === key)

test('RV1-1 (ST watching: completed nudge queued → interrupted): the queued task-lane nudge of a bound watching task turns obsolete and the interrupted Project fact becomes the unit\'s latest and reaches Project A', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundWatching(t, 'rv1 watch forward')
  let m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.completed })
  const queued = w.since(m).laneRecords.filter((record) => record.delivery?.taskId === taskId && record.wake === true)
  assert.equal(queued.length, 1, 'precondition: a completed turn end queued one nudge on the watching task\'s lane: ' + json(w.since(m).laneRecords))
  assert.deepEqual([w.isCurrent(queued[0]), w.isObsolete(queued[0])], [true, false], 'precondition: the nudge is current and undelivered')
  m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  const s = w.since(m)
  const { event } = oneProjectFollowUp(s, { taskId, projectId: A }, 'watching task interrupted over a queued nudge')
  assert.deepEqual([w.isCurrent(queued[0]), w.isObsolete(queued[0])], [false, true], 'the queued nudge turned obsolete: ' + json(queued[0]))
  assert.equal(w.doc().wakes[taskId]?.latest, event.key, 'the Project fact holds the unit\'s latest key: ' + json(w.doc().wakes[taskId]))
  assert.equal(s.projectHanded.filter((item) => item.key === event.key).length, 1, 'the Project fact reached Project A once: ' + json(s.projectHanded))
})

for (const [kind, scene] of [
  [KIND.work, (t) => boundTask(t, A, 'rv1 work reverse')],
  [KIND.watching, (t) => boundWatching(t, 'rv1 watch reverse')],
]) {
  test('RV1-2 (ST ' + kind + ': Project fact queued → completed): a still-queued interrupted Project follow-up turns obsolete once a later completed turn end of the task Session queues a newer nudge on its own lane; Project A never receives the old one', async (t) => {
    const { w, taskId, sessionId, turnEnd } = await scene(t)
    w.holdProject(A)
    let m = w.mark()
    await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
    const { event } = oneProjectFollowUp(w.since(m), { taskId, projectId: A }, kind + ' interrupted, Project A held')
    const record = projectRecordOf(w, event.key)
    assert.ok(record, 'precondition: the Project fact is stored core-side: ' + json([...w.projectRecords.keys()]))
    assert.deepEqual([w.isCurrent(record), w.isObsolete(record)], [true, false], 'precondition: the held Project fact is current and undelivered')
    m = w.mark()
    await turnEnd({ sessionId, taskId, outcome: B05A.outcome.completed })
    const s = w.since(m)
    const nudges = laneAbout(s, taskId).filter((e) => e.wake === true)
    assert.equal(nudges.length, 1, 'the completed turn end queued one nudge on the task\'s own lane: ' + showTb(s))
    assert.notEqual(nudges[0].key, event.key, 'a newer fact: ' + json(nudges[0]))
    assert.deepEqual([w.isCurrent(record), w.isObsolete(record)], [false, true], 'the queued Project fact turned obsolete: ' + json(record))
    assert.equal(w.doc().wakes[taskId]?.latest, nudges[0].key, 'the nudge holds the unit\'s latest key: ' + json(w.doc().wakes[taskId]))
    w.holdProject(A, false)
    await w.tick()
    assert.deepEqual(w.projectHanded.filter((item) => item.key === event.key), [], 'Project A never receives the superseded follow-up: ' + json(w.projectHanded))
  })
}

// ------------------------------------------------------------------------------ RV2: a move does not strand recovery

test('RV2 (ST Project fact queued for A → move to B → restart; revised): pendingKey and latest both name the Project fact, whose key starts \'interrupted:\'; after the move no pendingKey names the withdrawn fact and Project A never receives it; after a restart one recovery follow-up reaches the task\'s own lane', async (t) => {
  // Production ids are never reissued across a restart; both worlds share one generator.
  const newId = ids()
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'rv2 move', { w: await openTb2b(t, { newId }) })
  w.holdProject(A)
  const m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  const { event } = oneProjectFollowUp(w.since(m), { taskId, projectId: A }, 'interrupted, Project A held')
  const record = projectRecordOf(w, event.key)
  assert.ok(record, 'precondition: the Project fact is stored core-side: ' + json([...w.projectRecords.keys()]))
  const before = w.doc().wakes[taskId]
  assert.equal(before?.latest, event.key, 'after the interrupted turn end alone, latest is the Project fact: ' + json(before))
  assert.equal(before?.pendingKey, event.key, 'after the interrupted turn end alone, pendingKey is the Project fact (the unit\'s pending delivery): ' + json(before))
  assert.ok(event.key.startsWith(B05A.interruptedPrefix), 'the Project fact\'s key starts with ' + B05A.interruptedPrefix + ': ' + event.key)

  await w.update({ id: taskId, project_id: B })
  assert.equal(w.task(taskId).project_id, B, 'precondition: the task moved to Project B')
  const after = w.doc().wakes[taskId]
  const facts = json(w.doc().facts ?? {})
  assert.notEqual(after?.pendingKey, event.key, 'after the move, pendingKey does not name the withdrawn Project fact: ' + json(after))
  assert.ok(after?.pendingKey === undefined || facts.includes(json(after.pendingKey).slice(1, -1)), 'after the move, pendingKey is undefined or names a stored fact: ' + json(after) + ' facts ' + facts)
  assert.equal(w.isCurrent(record), false, 'the old Project A follow-up is no longer current: ' + json(record))
  w.holdProject(A, false)
  await w.tick()
  const handed = w.since(m).projectHanded
  assert.deepEqual(handed.filter((item) => item.key === event.key || (item.projectId === A && item.taskId === taskId)), [], 'Project A never receives the old follow-up (nor anything else for the task) since the interrupted turn end: ' + json(handed))

  const snap = w.snapshot()
  w.dispose()
  const second = await openTb2b(t, { doc: snap, taskRecovery: () => true, newId })
  const m2 = second.mark()
  await second.tick()
  await second.flush()
  const s = second.since(m2)
  const recovered = laneAbout(s, taskId).filter((e) => e.wake === true)
  assert.equal(recovered.length, 1, 'after the restart one recovery follow-up on the task\'s own lane: ' + showTb(s))
  const [laneRecord] = s.laneRecords.filter((item) => item.key === recovered[0].key)
  assert.equal(laneRecord?.target?.sessionId, sessionId, 'addressed to the task\'s own Session: ' + json(laneRecord))
  assert.deepEqual(projectAbout(s, taskId), [], 'nothing on a Project lane for the task: ' + showTb(s))
  assert.deepEqual(mainAbout(s, taskId), [], 'nothing to main: ' + showTb(s))
})

// ------------------------------------------------------------------- RV4: a restart keeps the queued Project follow-up

/**
 * A bound task in Project A (with a shared id generator for a later restart) whose own Session already ended a completed
 * turn and whose task-lane nudge for it was admitted: an earlier task-lane follow-up already admitted.
 */
async function admittedLaneScene(t, label, newId) {
  const scene = await boundTask(t, A, label, { w: await openTb2b(t, { newId }) })
  const { w, taskId, sessionId, turnEnd } = scene
  const m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.completed })
  const nudges = w.since(m).laneRecords.filter((record) => record.delivery?.taskId === taskId && record.wake === true)
  assert.equal(nudges.length, 1, 'precondition: a completed turn end queued one nudge on the task lane: ' + json(w.since(m).laneRecords))
  await w.settle(nudges[0], B05A.settled.admitted)
  await w.tick()
  assert.equal(w.doc().wakes[taskId]?.pendingKey, undefined, 'precondition: the admitted nudge leaves no pending delivery: ' + json(w.doc().wakes[taskId]))
  return scene
}

/** Restarts the board over `w`'s stored doc with taskRecovery true, Project A held; `carry` = core's durable records. */
async function restart(t, w, newId, carry = []) {
  const snap = w.snapshot()
  w.dispose()
  const second = await openTb2b(t, { doc: snap, taskRecovery: () => true, newId, holdProjects: [A] })
  for (const [id, record] of carry) second.projectRecords.set(id, structuredClone(record))
  const m = second.mark()
  await second.tick()
  await second.flush()
  return { second, m }
}

test('RV4 control (DT no interrupted fact pending × restart): a bound task with an earlier admitted task-lane follow-up and a quiet lane gets one recovery follow-up on its own lane after a restart (recovery is otherwise possible)', async (t) => {
  const newId = ids()
  const { w, taskId, sessionId } = await admittedLaneScene(t, 'rv4 control', newId)
  const { second, m } = await restart(t, w, newId)
  const s = second.since(m)
  const recovered = laneAbout(s, taskId).filter((e) => e.wake === true)
  assert.equal(recovered.length, 1, 'one recovery follow-up on the task\'s own lane: ' + showTb(s))
  const [laneRecord] = s.laneRecords.filter((item) => item.key === recovered[0].key)
  assert.equal(laneRecord?.target?.sessionId, sessionId, 'addressed to the task\'s own Session: ' + json(laneRecord))
})

test('RV4 (ST Project fact queued for A, not admitted → restart → hold released): no recovery follow-up on the task\'s own lane, the Project A follow-up is still current, and Project A receives it exactly once', async (t) => {
  const newId = ids()
  const { w, taskId, sessionId, turnEnd } = await admittedLaneScene(t, 'rv4 restart', newId)
  w.holdProject(A)
  const m = w.mark()
  await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
  const { event } = oneProjectFollowUp(w.since(m), { taskId, projectId: A }, 'interrupted, Project A held')
  const stored = [...w.projectRecords.entries()].filter(([, record]) => record.key === event.key)
  assert.equal(stored.length, 1, 'precondition: the Project fact is stored core-side once: ' + json([...w.projectRecords.keys()]))
  assert.equal(stored[0][1].handed, undefined, 'precondition: not yet admitted by Project A: ' + json(stored[0][1]))
  assert.deepEqual(w.projectHanded.filter((item) => item.key === event.key), [], 'precondition: Project A has not received it: ' + json(w.projectHanded))
  assert.deepEqual([w.doc().wakes[taskId]?.pendingKey, w.doc().wakes[taskId]?.latest], [event.key, event.key], 'precondition (RV2): pending and latest: ' + json(w.doc().wakes[taskId]))

  const { second, m: m2 } = await restart(t, w, newId, stored)
  for (let i = 0; i < 2; i += 1) await second.tick()
  const s = second.since(m2)
  assert.deepEqual(laneAbout(s, taskId).filter((e) => e.wake === true).map((e) => e.key), [], 'no recovery follow-up on the task\'s own lane: ' + showTb(s))
  assert.deepEqual(mainAbout(s, taskId), [], 'nothing to main: ' + showTb(s))
  assert.deepEqual(projectAbout(s, taskId).map(({ event: e }) => e.key).filter((key) => key !== event.key), [], 'no other Project-lane fact for the task: ' + showTb(s))
  const record = projectRecordOf(second, event.key)
  assert.ok(record, 'precondition: core\'s queued record survived the restart: ' + json([...second.projectRecords.keys()]))
  assert.deepEqual([second.isCurrent(record), second.isObsolete(record)], [true, false], 'the Project A follow-up is still current, not obsolete: ' + json(record) + ' wake ' + json(second.doc().wakes[taskId]))

  second.holdProject(A, false)
  await second.tick()
  await second.tick()
  const handed = second.since(m2).projectHanded.filter((item) => item.key === event.key)
  assert.equal(handed.length, 1, 'Project A receives the follow-up exactly once: ' + json(second.since(m2).projectHanded))
  assert.deepEqual([handed[0].target, handed[0].delivery], [{ kind: B05A.target.project, sessionId: TB2B.project.a.sessionId }, { projectId: A, taskId }], 'Project A\'s own session, stamped to the task: ' + json(handed[0]))
  const after = second.since(m2)
  assert.deepEqual(laneAbout(after, taskId).filter((e) => e.wake === true).map((e) => e.key), [], 'still no recovery on the task\'s own lane after delivery: ' + showTb(after))
})

// ----------------------------------------------------------------------------------- RV5: the owner-repeat counter

test('RV5 (BVA two admitted interrupted follow-ups): a bound task carrying the owner\'s sent-back feedback for its own Session shows repeat N then N + 1 of the owner\'s instruction in consecutive interrupted follow-ups to Project A', async (t) => {
  const { w, taskId, sessionId, turnEnd } = await boundTask(t, A, 'rv5 repeat')
  const reviewId = await w.fileReview(taskId)
  let m = w.mark()
  assert.equal((await w.sendBack(taskId, reviewId, DATA.feedback))?.ok, true, 'precondition: the owner sent the review back')
  await w.tick()
  const instruction = w.since(m).laneRecords.filter((record) => record.delivery?.taskId === taskId && record.wake === true && w.present(record).includes(JSON.stringify(DATA.feedback)))
  assert.equal(instruction.length, 1, 'precondition: one owner instruction on the task\'s own lane quoting the feedback: ' + json(w.since(m).laneRecords))
  assert.equal(instruction[0].target?.sessionId, sessionId, 'precondition: addressed to the task\'s own Session: ' + json(instruction[0]))
  await w.settle(instruction[0], B05A.settled.admitted)
  await w.tick()
  assert.equal(w.task(taskId).status, STATUS.inProgress, 'precondition: in_progress again')

  const numbers = []
  for (let i = 1; i <= 2; i += 1) {
    m = w.mark()
    await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
    const s = w.since(m)
    const { event } = oneProjectFollowUp(s, { taskId, projectId: A }, 'interrupted turn end ' + i)
    const handed = s.projectHanded.filter((item) => item.key === event.key)
    assert.equal(handed.length, 1, 'turn end ' + i + ': admitted by Project A before the next: ' + json(s.projectHanded))
    const { text } = handed[0]
    assert.ok(text.includes(JSON.stringify(DATA.feedback)), 'turn end ' + i + ': quotes the owner\'s standing instruction: ' + text)
    const found = repeatsIn(text)
    assert.equal(found.length, 1, 'turn end ' + i + ': one owner-repeat line: ' + text)
    numbers.push(found[0])
  }
  assert.equal(numbers[1], numbers[0] + 1, 'the second follow-up\'s repeat number is one higher than the first\'s: ' + json(numbers))
})

// --------------------------------------------------------------------------- RV3: Project-facing text per task kind

/** The task's own entry in a presented notice: the line naming the task id and the indented lines under it. */
function entryOf(text, taskId) {
  const lines = text.split('\n')
  const at = lines.findIndex((line) => line.includes(taskId))
  if (at < 0) return ''
  const end = lines.findIndex((line, i) => i > at && !/^\s/.test(line))
  return lines.slice(at, end < 0 ? lines.length : end).join('\n')
}

for (const { label, scene, offers, never } of [
  {
    label: 'plain work task',
    scene: (t) => boundTask(t, A, 'rv3 plain'),
    offers: [B05A.tools.append, B05A.tools.ask, B05A.tools.update, quoted(STATUS.blocked), quoted(STATUS.dropped)],
    never: [],
  },
  {
    label: 'work task with an open procedure step',
    scene: async (t) => {
      const scene = await boundTask(t, A, 'rv3 procedure', undefined, { procedure: DATA.procedure })
      const steps = stepsOf(scene.w.task(scene.taskId))
      assert.ok(steps.some((step) => step.status === STATUS.inProgress), 'precondition: a procedure step is open: ' + json(scene.w.task(scene.taskId).procedure))
      return scene
    },
    offers: [B05A.tools.append, B05A.tools.ask, B05A.step.tool, quoted(B05A.step.block), quoted(STATUS.dropped)],
    never: [quoted(STATUS.blocked)],
  },
  {
    label: 'watching task',
    scene: (t) => boundWatching(t, 'rv3 watching'),
    offers: [B05A.tools.append, B05A.tools.ask, quoted(STATUS.dropped)],
    never: [quoted(STATUS.blocked), B05A.step.tool, quoted(B05A.step.block)],
  },
]) {
  test('RV3 (DT ' + label + '): the interrupted follow-up\'s entry for the task offers ' + offers.join(', ') + (never.length ? ' and never ' + never.join(', ') : ''), async (t) => {
    const { w, taskId, sessionId, turnEnd } = await scene(t)
    const m = w.mark()
    await turnEnd({ sessionId, taskId, outcome: B05A.outcome.interrupted })
    const s = w.since(m)
    const { event } = oneProjectFollowUp(s, { taskId, projectId: A }, label)
    const [handed] = s.projectHanded.filter((item) => item.key === event.key)
    assert.ok(handed, 'precondition: handed to Project A: ' + json(s.projectHanded))
    const entry = entryOf(handed.text, taskId)
    assert.ok(entry.includes(sessionId), 'precondition: the entry names the task\'s own session: ' + handed.text)
    assert.match(entry, B05A.words.abnormal, 'says its last turn ended abnormally: ' + entry)
    for (const item of offers) assert.ok(entry.includes(item), label + ' offers ' + item + ': ' + entry)
    for (const item of never) assert.ok(!entry.includes(item), label + ' never offers ' + item + ': ' + entry)
    if (offers.includes(quoted(STATUS.blocked))) assert.match(entry, B05A.words.hook, 'blocked with a hook: ' + entry)
  })
}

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
