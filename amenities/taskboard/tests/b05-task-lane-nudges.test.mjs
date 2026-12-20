/**
 * B05 "区分无人执行与等待" / avoid idle wake loops (split task B05), the board's half. Written from the lead's requirements
 * of 2026-12-19 (B1–B8 below) alone: index.js and src/ are black boxes; only the row's apply and core's published
 * members (contracts index.d.ts, restated here as a fake core) are used.
 *
 * Requirement facts restated:
 * - B1 A task with its own Session, in_progress and unattended (no work session, or only idle ones) gets exactly one
 *   follow-up board fact through boardQueue.enqueueForTask(A, …) when its OWN Session ends a turn 'completed' (never
 *   manager.enqueueWake, never task B). The same turn end observed again adds none; every later completed A turn end
 *   (new seq) while A is still unattended adds exactly one more.
 * - B2 No follow-up when any of the unit's work sessions is running, waiting or unknown (each beside an idle one); when
 *   A is blocked on a future time hook (also short of the release) or an unmet dependency; awaiting_review; done; dropped.
 * - B3 A procedure task with two parallel due steps, one staffed by a running session and one without a session: the
 *   follow-up names only the unstaffed step. A step whose session waits makes neither itself nor its task nudge.
 * - B4 Main's and B's completed turn ends do not nudge A again; a turn end naming A but another sessionId gives A
 *   nothing; 'teardown' gives no follow-up and no stop. Superseded for 'interrupted' by the owner decision of
 *   2026-12-20 (B05a): an 'interrupted' turn end of A's own Session gives no stop and nothing on A's lane, but exactly
 *   one follow-up per interrupted turn end addressed to A's owning Project session (here Default: this fake core has no
 *   boardQueue.enqueueForProject, so a Default Project fact falls back to manager.enqueueWake, i.e. main's events),
 *   marked payloadRef.interrupted true; a nudge still queued on A's lane turns obsolete. b05a-interrupted-to-project
 *   covers the rest.
 * - B5 A's own 'stopped' turn end latches a stop for A only: A's records are held (isCurrent false, not obsolete, also
 *   a nudge queued before it), no follow-up while stopped, nothing restarts A (clock, B's / main's turn ends, the same
 *   stop again, re-attach, restart over the same store); durable; main and B unaffected; fenced synchronously.
 * - B6 Only the owner's admitted message typed in A's own Session or an admitted card answer on A's lane lifts it; then
 *   the held records are current again and completed A turn ends nudge again. A message to main, main's Resume route,
 *   Fishball's own wake message in A's Session, an owner message in B's Session do not; an owner message in A's Session
 *   does not lift main's board-wide pause.
 * - B7 A's card reads wake state 'paused' while A is stopped (the board's view and taskboard_read_own).
 * - B8 The task Session itself never counts as A's work session, even when a binding of A names it as a worker.
 * - Unchanged: main's own follow-ups for main-addressed tasks; main's Stop pauses the board; a core without
 *   onTaskTurnEnd still binds.
 *
 * Techniques: EP (worker state running / waiting / unknown / idle; task status; outcome; message source), BVA (clock at
 * hook.at − 1; one, two, three consecutive completed turn ends), decision tables (sessionId matches × outcome; lifting
 * message × Session), state transitions (unattended → told → nudged per turn → stopped → held across clock, turn ends,
 * re-attach, restart → lifted → nudged again).
 *
 * Level: unit, the real row (index.js apply) over a fake Cordis context and a fake core, with Date and the row's timers
 * mocked (./task-lane/world.mjs, shared with C04). The fake core restates core's contracts only: main's queue (manager.enqueueWake, manager.onTurnEnd), the task
 * lanes (boardQueue.enqueueForTask, refusing an unbound task wake-invalid), boardQueue.onTaskTurnEnd (B05),
 * taskSessions.create (binds through the board's own port, then runs the task setups), the role setups, the targets
 * and the bridge's sessions_list. A lane record is handed to its task Session at the start of that Session's next turn
 * (settled 'admitted' through the board's view when current, 'discarded' when obsolete), as core's driver does.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { WAKE_CLASS, WAKE_ORIGIN, decodeWakeSource, wakeClassOf, wakeSource } from 'fishball-shared/wake-source'
import { LANE as B05, LANE_DATA, laneWorld as b05World, iso, mainNothingAbout, names, noFollowUp, oneFollowUp, onlyLanes, settle, show, toldTask } from './task-lane/world.mjs'
import { BLOCK, PROCEDURE, REVIEW, START, STATUS, json } from './v4-support.mjs'

/** Test data only (the lane world's own data spread in). */
const DATA = Object.freeze({
  ...LANE_DATA,
  step: Object.freeze({ staffed: 'fbtest-b05-step-staffed', unstaffed: 'fbtest-b05-step-unstaffed', waiting: 'fbtest-b05-step-waiting', running: 'fbtest-b05-step-running' }),
  hookMs: 120_000, laterMs: 3_600_000, farMs: 30 * 24 * 3_600_000,
  repeats: 3,
  text: Object.freeze({ owner: 'fbtest b05 owner words', wake: 'fbtest b05 board wake', card: 'fbtest b05 card answer' }),
  key: Object.freeze({ wake: 'fbtest-b05-wake-key', card: 'fbtest-b05-card-key' }),
})

// ---------------------------------------------------------------------------------------------------- messages

const message = (content, source) => ({ id: 'fbtest-b05-message-' + Math.random().toString(36).slice(2), role: 'user', content, source })
/** The owner typing in a Session (DSH's typed message: source kind user, no principal). */
const ownerMessage = () => message([{ type: 'text', text: DATA.text.owner }], { kind: B05.ownerKind })
/** Fishball's own board wake handed into a Session (core's composite wake source, a board item). */
const boardWakeMessage = () => message([{ type: 'text', text: DATA.text.wake }], wakeSource([{ seq: 1, origin: WAKE_ORIGIN.board, class: wakeClassOf(WAKE_ORIGIN.board, true), source: B05.producer, key: DATA.key.wake, blocks: [0, 1] }]))
/** An admitted card answer (core's composite wake source, a card-answer item covering its block). */
const cardAnswerMessage = () => message([{ type: 'text', text: DATA.text.card }], wakeSource([{ seq: 1, origin: WAKE_ORIGIN.cardAnswer, class: wakeClassOf(WAKE_ORIGIN.cardAnswer, false), source: B05.coreSource, key: DATA.key.card, blocks: [0, 1] }]))

/** A quiet bound bystander: blocked on a far time hook, with its own Session. */
const bystander = (w, name = 'B bystander') => w.add(name, { status: STATUS.blocked, block: BLOCK.time(iso(START + DATA.farMs)) })

/** A's waking records are held by its stop: neither current nor obsolete (they wait, they are not dropped). */
function held(w, records, label) {
  assert.ok(records.length > 0, label + ': precondition: records to judge')
  for (const item of records) assert.deepEqual([w.core.view.isCurrent(item), w.core.view.isObsolete(item)], [false, false], label + ': held (not current, not obsolete): ' + json(item))
}
/** The non-waking board records on A's lane (the stop notice is one). */
const contextOf = (w, a) => w.laneOf(a).filter((r) => r.wake === false)
/**
 * A stopped: its waking records held, its one stop notice still current and still alone, its card paused, and a
 * completed turn end of its Session (one that took no board record: taking the notice would lift the stop) derives no
 * follow-up.
 */
async function stillStopped(w, a, records, notice, label) {
  held(w, records, label)
  assert.equal(w.core.view.isCurrent(notice), true, label + ': the stop notice stays current: ' + json(notice))
  assert.deepEqual(contextOf(w, a).filter((r) => !r.handed).map((r) => r.key), [notice.key], label + ': still exactly one stop notice on A\'s lane')
  assert.equal((await w.card(a)).wake?.state, B05.pausedState, label + ': A\'s card reads paused')
  const m = w.mark()
  await w.taskTurn(a, { admit: false })
  noFollowUp(w.since(m), a, label + ': A\'s completed turn end while stopped')
}
/**
 * A's own Session's turn ends stopped (the owner's Stop; the turn took no board record): answers the fact and the one
 * non-waking stop notice it queued on A's lane (B5a).
 */
async function stopA(w, a) {
  const m = w.mark()
  const fact = await w.taskTurn(a, { outcome: B05.outcome.stopped })
  const s = w.since(m)
  noFollowUp(s, a, 'the stop')
  const notices = s.lane(a).filter((r) => r.wake === false)
  assert.equal(notices.length, 1, 'the stop queues exactly one non-waking notice on A\'s lane: ' + show(s))
  return { fact, notice: notices[0] }
}

// --------------------------------------------------------------------------------------------- B1: the follow-up

test('B05-1 (ST, BVA 1/2/3 turn ends): unattended A with its own Session: each completed turn end of A\'s own Session gives exactly one follow-up on A\'s lane, to A\'s Session; the same turn end observed again gives none; main and the quiet bound B get nothing', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A unattended')
  const b = await bystander(w)
  const keys = []
  for (let i = 1; i <= DATA.repeats; i += 1) {
    const m = w.mark()
    const f = await w.taskTurn(a)
    assert.ok(f.admitted.length >= 1, 'precondition: A\'s turn took its pending notice: ' + json(f))
    let s = w.since(m)
    const item = oneFollowUp(w, s, a, 'completed turn end ' + i)
    assert.ok(!keys.includes(item.key), 'a new fact per turn end: ' + json(keys))
    keys.push(item.key)
    onlyLanes(s, [a], 'turn end ' + i)
    assert.deepEqual(s.lane(b), [], 'B gets nothing')
    assert.deepEqual(s.mainEvents, [], 'turn end ' + i + ': no manager.enqueueWake: ' + show(s))
    await w.replayTask(f)
    await w.replayTask(f)
    s = w.since(m)
    assert.deepEqual(s.waking(a).map((r) => r.key), [item.key], 'turn end ' + i + ' observed again: no second fact: ' + show(s))
  }
})

test('B05-1b (EP only idle workers): A with two idle work sessions is unattended: one follow-up per completed turn end of its own Session; never main', async (t) => {
  const w = await b05World(t)
  const a = await w.add('A idle workers')
  await w.attach(a, DATA.worker('a1'), DATA.state.idle)
  await w.attach(a, DATA.worker('a2'), DATA.state.idle, { target: 'y' })
  for (let i = 1; i <= 2; i += 1) {
    const m = w.mark()
    await w.taskTurn(a)
    const s = w.since(m)
    oneFollowUp(w, s, a, 'idle workers, turn end ' + i)
    mainNothingAbout(s, a, 'idle workers')
  }
})

test('B05-1c (presentation): A\'s follow-up is handed to A\'s own Session at its next turn and names A', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A presented')
  const m = w.mark()
  await w.taskTurn(a)
  const item = oneFollowUp(w, w.since(m), a, 'follow-up')
  assert.equal(w.core.view.isCurrent(item), true, 'the follow-up is current for A\'s lane')
  assert.ok(w.present(item).includes(a), 'its text names A: ' + w.present(item))
  const next = await w.taskTurn(a)
  assert.ok(next.admitted.some((x) => x.key === item.key), 'A\'s next turn takes it: ' + json(next))
})

// ------------------------------------------------------------------------------------- B2: attended or not due

for (const [label, state, setup] of [
  ['running', DATA.state.running, async (w, a, worker) => w.attach(a, worker, DATA.state.running, { target: 'y' })],
  ['waiting', DATA.state.waiting, async (w, a, worker) => w.attach(a, worker, DATA.state.waiting, { target: 'y' })],
  ['unknown', DATA.state.unknown, async (w, a, worker) => { await w.attach(a, worker, DATA.state.idle, { target: 'y' }); await w.connect('y', false) }],
]) {
  test('B05-2 (EP worker ' + label + ' beside an idle one; ST back to all idle): A\'s completed turn ends give no follow-up while one work session is ' + label + '; once every one is idle, a completed turn end gives one again', async (t) => {
    const w = await b05World(t)
    const a = await w.add('A ' + label)
    await w.attach(a, DATA.worker('idle'), DATA.state.idle)
    const worker = DATA.worker(label)
    await setup(w, a, worker)
    const m = w.mark()
    for (let i = 0; i < 2; i += 1) await w.taskTurn(a)
    let s = w.since(m)
    noFollowUp(s, a, 'a work session ' + label)
    mainNothingAbout(s, a, label)
    // Control: the same card with every work session idle again is nudged at its next completed turn end.
    if (state === DATA.state.unknown) await w.connect('y', true)
    await w.setState(worker, DATA.state.idle, 'y')
    await w.taskTurn(a)
    const m2 = w.mark()
    await w.taskTurn(a)
    s = w.since(m2)
    oneFollowUp(w, s, a, 'control: all idle again')
  })
}

test('B05-2 (BVA time hook): A blocked on a time hook: no follow-up at its completed turn ends now and at hook.at − 1 ms; control: at hook.at the block releases and the next completed turn end gives one', async (t) => {
  const w = await b05World(t)
  const hookAt = START + DATA.hookMs
  const a = await w.add('A time', { status: STATUS.blocked, block: BLOCK.time(iso(hookAt)) })
  const m = w.mark()
  await w.taskTurn(a)
  await w.advance(DATA.hookMs - 1)
  assert.equal(Date.now(), hookAt - 1, 'test data: 1 ms before the release')
  await w.taskTurn(a)
  await w.taskTurn(a)
  let s = w.since(m)
  noFollowUp(s, a, 'blocked on a pending time hook')
  assert.deepEqual(s.lane(a), [], 'nothing at all on A\'s lane before the release: ' + show(s))
  await w.advance(1)
  await w.taskTurn(a)
  const m2 = w.mark()
  await w.taskTurn(a)
  s = w.since(m2)
  oneFollowUp(w, s, a, 'control: released')
})

test('B05-2 (EP dependency): A blocked on unfinished D: no follow-up at A\'s completed turn ends (also later on the clock); control: once D is done, A\'s next completed turn end gives one', async (t) => {
  const w = await b05World(t)
  const d = await w.add('D')
  const a = await w.add('A after D', { status: STATUS.blocked, block: BLOCK.dependency(d) })
  const m = w.mark()
  await w.taskTurn(a)
  await w.advance(DATA.laterMs)
  await w.taskTurn(a)
  noFollowUp(w.since(m), a, 'blocked on unfinished D')
  await w.ok(B05.tool.update, { id: d, status: STATUS.done })
  await w.taskTurn(a)
  const m2 = w.mark()
  await w.taskTurn(a)
  oneFollowUp(w, w.since(m2), a, 'control: D done')
})

for (const [label, change] of [
  ['awaiting_review', { status: STATUS.awaitingReview, review: REVIEW }],
  ['done', { status: STATUS.done }],
  ['dropped', { status: STATUS.dropped }],
]) {
  test('B05-2 (EP status ' + label + '): A with its own Session, once ' + label + ', gets no follow-up at its completed turn ends', async (t) => {
    const w = await b05World(t)
    const a = await toldTask(w, 'A ' + label)
    await w.ok(B05.tool.update, { id: a, ...change })
    assert.equal((await w.card(a)).status, change.status, 'precondition: A is ' + label)
    const sessionId = DATA.taskSession(1)
    assert.equal(w.core.taskSessions.get(sessionId), a, 'harness: A\'s Session')
    const m = w.mark()
    for (let i = 0; i < 2; i += 1) await w.taskTurn(a, { sessionId })
    const s = w.since(m)
    noFollowUp(s, a, label)
    mainNothingAbout(s, a, label)
  })
}

// ---------------------------------------------------------------------------------------- B3: procedure steps

/** The id of the step named `name` anywhere in a card view. */
function stepIdOf(card, name) {
  const found = []
  const walk = (value) => {
    if (Array.isArray(value)) { for (const v of value) walk(v); return }
    if (value === null || typeof value !== 'object') return
    if (value.name === name && typeof value.id === 'string') found.push(value.id)
    for (const v of Object.values(value)) walk(v)
  }
  walk(card?.procedure)
  assert.equal(new Set(found).size, 1, 'harness: one step named ' + name + ': ' + json(card?.procedure))
  return found[0]
}

test('B05-3 (EP step units): A\'s procedure has two parallel due steps, one staffed by a running session and one with none: the follow-up at A\'s completed turn end names only the unstaffed step', async (t) => {
  const w = await b05World(t)
  const a = await w.add('A steps', { procedure: PROCEDURE([[DATA.step.staffed, DATA.step.unstaffed]]) })
  const staffed = stepIdOf(await w.card(a), DATA.step.staffed)
  await w.attach(a, DATA.worker('staffed'), DATA.state.running, { stepId: staffed })
  await w.taskTurn(a)
  const m = w.mark()
  await w.taskTurn(a)
  const s = w.since(m)
  const item = oneFollowUp(w, s, a, 'one staffed, one unstaffed step')
  const text = w.present(item)
  assert.ok(text.includes(DATA.step.unstaffed), 'it names the unstaffed step: ' + text)
  assert.ok(!text.includes(DATA.step.staffed), 'it does not name the staffed (running) step: ' + text)
  mainNothingAbout(s, a, 'steps')
})

test('B05-3b (EP waiting step): A\'s parallel steps: one whose session waits, one whose session runs: no follow-up for A or either step at A\'s completed turn ends', async (t) => {
  const w = await b05World(t)
  const a = await w.add('A waiting step', { procedure: PROCEDURE([[DATA.step.waiting, DATA.step.running]]) })
  const card = await w.card(a)
  await w.attach(a, DATA.worker('step-running'), DATA.state.running, { stepId: stepIdOf(card, DATA.step.running) })
  await w.attach(a, DATA.worker('step-waiting'), DATA.state.waiting, { stepId: stepIdOf(card, DATA.step.waiting), target: 'y' })
  const m = w.mark()
  for (let i = 0; i < 2; i += 1) await w.taskTurn(a)
  const s = w.since(m)
  noFollowUp(s, a, 'a waiting step beside a running one')
  mainNothingAbout(s, a, 'waiting step')
})

// --------------------------------------------------------------------------------- B4: turn ends not A's own

test('B05-4 (EP whose turn end): A already told: main\'s and B\'s completed turn ends give A no follow-up; B\'s own turn end nudges only B', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A told')
  const b = await toldTask(w, 'B told')
  const m = w.mark()
  for (let i = 0; i < 2; i += 1) await w.mainTurn()
  let s = w.since(m)
  noFollowUp(s, a, 'main\'s completed turn ends')
  mainNothingAbout(s, a, 'main\'s turn ends')
  await w.taskTurn(b)
  s = w.since(m)
  noFollowUp(s, a, 'B\'s completed turn end')
  oneFollowUp(w, s, b, 'B\'s own turn end')
  onlyLanes(s, [b], 'B\'s turn end')
})

test('B05-4 (DT sessionId × outcome): a turn end reported for A whose sessionId is not A\'s bound Session gives A nothing: completed → no follow-up, stopped → no stop', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A foreign')
  await w.taskTurn(a)
  const pending = w.laneOf(a).filter((r) => !r.handed && r.wake)
  assert.ok(pending.length && pending.every((r) => w.core.view.isCurrent(r)), 'precondition: A has a current pending follow-up: ' + json(w.laneOf(a)))
  const m = w.mark()
  await w.taskTurn(a, { sessionId: DATA.foreign, admit: false })
  noFollowUp(w.since(m), a, 'a completed turn end of another Session')
  await w.taskTurn(a, { sessionId: DATA.foreign, outcome: B05.outcome.stopped })
  for (const item of pending) assert.equal(w.core.view.isCurrent(item), true, 'a stopped turn end of another Session stops nothing: ' + json(item))
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'A\'s card is not paused')
})

for (const outcome of [B05.outcome.teardown]) {
  test('B05-4 (EP outcome ' + outcome + ', repeated): A\'s own turn ends with outcome ' + outcome + ' give no follow-up, no notification anywhere and no stop; a later completed turn end still nudges', async (t) => {
    const w = await b05World(t)
    const a = await toldTask(w, 'A ' + outcome)
    await w.taskTurn(a)
    const pending = w.laneOf(a).filter((r) => !r.handed && r.wake)
    const m = w.mark()
    for (let i = 0; i < DATA.repeats; i += 1) await w.taskTurn(a, { outcome })
    const s = w.since(m)
    assert.deepEqual([s.lanes, s.mainEvents], [[], []], outcome + ' turn ends: no notification at all: ' + show(s))
    for (const item of pending) assert.equal(w.core.view.isCurrent(item), true, outcome + ' stops nothing: ' + json(item))
    assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'A\'s card is not paused')
    const m2 = w.mark()
    await w.taskTurn(a)
    oneFollowUp(w, w.since(m2), a, 'control: a completed turn end after them')
  })
}

test('B05-4 (EP outcome interrupted, repeated; owner decision 2026-12-20, B05a): A\'s own interrupted turn ends give nothing on A\'s lane and no stop, but exactly one follow-up per interrupted turn end to A\'s owning Project session (Default: main\'s events in this core), marked interrupted; the same turn end observed again adds none; A\'s queued nudge turns obsolete; a later completed turn end still nudges on A\'s lane', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A interrupted')
  await w.taskTurn(a)
  const pending = w.laneOf(a).filter((r) => !r.handed && r.wake)
  assert.ok(pending.length > 0 && pending.every((r) => w.core.view.isCurrent(r)), 'precondition: A has a current queued nudge: ' + json(w.laneOf(a)))
  const m = w.mark()
  const keys = []
  for (let i = 1; i <= DATA.repeats; i += 1) {
    const mi = w.mark()
    const f = await w.taskTurn(a, { outcome: B05.outcome.interrupted })
    let s = w.since(mi)
    assert.deepEqual(s.lanes, [], 'interrupted turn end ' + i + ': nothing on any task lane: ' + show(s))
    const about = s.mainAbout(a).filter((e) => e.wake === true)
    assert.equal(about.length, 1, 'interrupted turn end ' + i + ': exactly one waking follow-up about A to its owning (Default) Project session: ' + show(s))
    const [event] = about
    assert.equal(event.source, B05.producer, 'from the board: ' + json(event))
    assert.equal(event.payloadRef?.interrupted, true, 'marked interrupted: ' + json(event))
    assert.ok(!keys.includes(event.key), 'a new fact per interrupted turn end: ' + json(keys))
    keys.push(event.key)
    await w.replayTask(f)
    await w.replayTask(f)
    s = w.since(mi)
    assert.deepEqual([s.lanes, s.mainAbout(a).filter((e) => e.wake === true).map((e) => e.key)], [[], [event.key]], 'interrupted turn end ' + i + ' observed again: nothing more: ' + show(s))
  }
  const s = w.since(m)
  assert.equal(new Set(keys).size, DATA.repeats, 'one distinct follow-up per interrupted turn end: ' + show(s))
  for (const item of pending) assert.deepEqual([w.core.view.isCurrent(item), w.core.view.isObsolete(item)], [false, true], 'A\'s queued task-lane nudge turned obsolete: ' + json(item))
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'interrupted stops nothing: A\'s card is not paused')
  const m2 = w.mark()
  await w.taskTurn(a)
  const s2 = w.since(m2)
  oneFollowUp(w, s2, a, 'control: a completed turn end after them')
  mainNothingAbout(s2, a, 'control: the completed turn end')
})

// ---------------------------------------------------------------------------------------- B5–B7: A's own stop

/**
 * A, B (each told, own Session) and C (main's, no own Session); A's first completed turn end queued its follow-up, left
 * pending (A's Session has not started another turn): the nudge queued before the stop.
 */
async function stopScene(w) {
  const a = await toldTask(w, 'A stops')
  const b = await toldTask(w, 'B keeps going')
  const c = await w.add('C main', {}, { ownSession: false })
  await w.taskTurn(a)
  const pending = w.laneOf(a).filter((r) => !r.handed && r.wake === true)
  assert.ok(pending.length > 0 && pending.every((r) => w.core.view.isCurrent(r)), 'precondition: A\'s queued nudge is current: ' + json(w.laneOf(a)))
  assert.ok(w.mainRecordOf(c) && w.core.view.isCurrent(w.mainRecordOf(c)), 'precondition: C\'s fact is on main and current: ' + json(w.core.main.records))
  return { a, b, c, pending }
}

test('B05-5 (ST stop fence): A\'s own stopped turn end holds A\'s queued nudge synchronously, before any write commits; B\'s and main\'s records stay current', async (t) => {
  const w = await b05World(t)
  const { a, b, c, pending } = await stopScene(w)
  const bPending = w.laneOf(b).filter((r) => !r.handed)
  const f = await w.core.taskTurnFact(a, { outcome: B05.outcome.stopped })
  w.core.emitTask(f)
  // No await between the report and this check: the fence must already stand.
  for (const item of pending) assert.equal(w.core.view.isCurrent(item), false, 'held at once: ' + json(item))
  await settle()
  held(w, pending, 'after the stop')
  for (const item of bPending) assert.equal(w.core.view.isCurrent(item), true, 'B\'s record stays current: ' + json(item))
  assert.equal(w.core.view.isCurrent(w.mainRecordOf(c)), true, 'main\'s record (C) stays current')
  const board = await w.board()
  assert.equal(board.paused ?? null, null, 'main\'s board is not paused by A\'s stop: ' + json(board.paused))
})

test('B05-5a (stop notice): A\'s stop queues exactly one non-waking board fact on A\'s own lane, to A\'s Session, current despite the stop, telling A its turn was stopped; replaying the stop queues no second one; main and B get nothing', async (t) => {
  const w = await b05World(t)
  const { a, b } = await stopScene(w)
  const m = w.mark()
  const { fact, notice } = await stopA(w, a)
  assert.equal(notice.source, B05.producer, 'from the board: ' + json(notice))
  assert.equal(notice.class, WAKE_CLASS.context, 'a context record (it does not wake A by itself): ' + json(notice))
  assert.equal(notice.target.sessionId, w.core.sessionOf(a), 'to A\'s own Session: ' + json(notice))
  assert.ok(names(notice.payloadRef, a), 'it concerns A: ' + json(notice))
  assert.equal(w.core.view.isCurrent(notice), true, 'current despite the stop')
  assert.match(w.present(notice), /stop/i, 'it tells A its turn was stopped: ' + w.present(notice))
  await w.replayTask(fact)
  await w.replayTask(fact)
  const s = w.since(m)
  assert.deepEqual(s.lane(a).map((r) => r.key), [notice.key], 'the same stop again: no second notice: ' + show(s))
  onlyLanes(s, [a], 'the stop')
  assert.deepEqual(s.lane(b), [], 'B gets nothing')
  assert.deepEqual(s.mainEvents, [], 'no manager.enqueueWake: ' + show(s))
})

test('B05-5 (ST stopped holds): after A\'s own stop nothing restarts A: its completed turn ends, the clock, B\'s and main\'s completed turn ends, the same stop again, a re-attach and a restart over the same store; B and main keep their nudges', async (t) => {
  const w = await b05World(t)
  const { a, b, c, pending } = await stopScene(w)
  const { fact: stop, notice } = await stopA(w, a)
  await stillStopped(w, a, pending, notice, 'stopped')
  await w.advance(DATA.laterMs)
  await stillStopped(w, a, pending, notice, 'an hour later')
  let m = w.mark()
  await w.taskTurn(b)
  let s = w.since(m)
  oneFollowUp(w, s, b, 'B still gets its nudge')
  noFollowUp(s, a, 'B\'s turn end')
  await stillStopped(w, a, pending, notice, 'after B\'s turn end')
  m = w.mark()
  await w.mainTurn()
  s = w.since(m)
  assert.ok(s.mainAbout(c).length >= 1, 'main still follows up on its own task C: ' + show(s))
  noFollowUp(s, a, 'main\'s turn end')
  mainNothingAbout(s, a, 'main\'s turn end')
  await stillStopped(w, a, pending, notice, 'after main\'s turn end')
  await w.replayTask(stop)
  await stillStopped(w, a, pending, notice, 'the same stop observed again')
  await w.reattach()
  await stillStopped(w, a, pending, notice, 'after a re-attach')
  await w.restart()
  await stillStopped(w, a, pending, notice, 'after a restart over the same store')
  assert.equal(w.core.taskTurnEnds.size, 1, 'harness: one subscription after the restart')
  m = w.mark()
  await w.taskTurn(b)
  oneFollowUp(w, w.since(m), b, 'B after the restart')
})

test('B05-5 (durable): A\'s stop is in the stored board document: the row restarted over the stored document still holds A', async (t) => {
  const w = await b05World(t)
  const { a, pending } = await stopScene(w)
  const before = json(w.domain.stored())
  const { notice } = await stopA(w, a)
  assert.notEqual(json(w.domain.stored()), before, 'the stop changed the stored document')
  await w.restart()
  await stillStopped(w, a, pending, notice, 'restarted')
})

test('B05-7 (view): while A is stopped its card reads wake state paused on the board, in taskboard_read and in taskboard_read_own; B\'s does not; after the lift A\'s does not', async (t) => {
  const w = await b05World(t)
  const { a, b } = await stopScene(w)
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'control: not paused before')
  await stopA(w, a)
  assert.equal((await w.card(a)).wake?.state, B05.pausedState, 'board view')
  assert.equal((await w.readOwn(a)).wake?.state, B05.pausedState, 'taskboard_read_own')
  const read = await w.ok(B05.tool.read, { taskIds: [a, b] })
  assert.equal(read.tasks.find((x) => x.id === a).wake?.state, B05.pausedState, 'taskboard_read')
  assert.notEqual((await w.card(b)).wake?.state, B05.pausedState, 'B is not paused')
  await w.say(w.core.sessionOf(a), ownerMessage())
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'lifted: not paused')
})

// --------------------------------------------------------------------------------------------- B6: the lift

/** After a lift: A's held records are current again and, from the next completed turn end on, A is nudged again. */
async function lifted(w, a, pending, label) {
  for (const item of pending) assert.equal(w.core.view.isCurrent(item), true, label + ': current again: ' + json(item))
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, label + ': A\'s card is not paused')
  await w.taskTurn(a)
  const m = w.mark()
  await w.taskTurn(a)
  oneFollowUp(w, w.since(m), a, label + ': nudged again after the lift')
}

for (const [label, make] of [['the owner\'s message typed in A\'s Session', ownerMessage], ['an admitted card answer on A\'s lane', cardAnswerMessage]]) {
  test('B05-6 (DT lift: ' + label + '): it lifts A\'s stop: A\'s held records are current again and the next completed turn end nudges A again', async (t) => {
    const w = await b05World(t)
    const { a, pending } = await stopScene(w)
    await stopA(w, a)
    held(w, pending, 'stopped')
    await w.say(w.core.sessionOf(a), make())
    await lifted(w, a, pending, label)
  })
}

test('B05-6a (ST lift: the stop notice admitted): A\'s Session takes the stop notice (settled admitted on A\'s lane): the stop lifts; held records current again; later completed turn ends nudge A', async (t) => {
  const w = await b05World(t)
  const { a, pending } = await stopScene(w)
  const { notice } = await stopA(w, a)
  assert.equal(w.core.view.isCurrent(notice), true, 'precondition: the notice is current')
  notice.handed = B05.settled.admitted
  await w.core.view.settle(notice, B05.settled.admitted)
  await settle()
  await lifted(w, a, pending, 'the stop notice admitted')
})

test('B05-6b (ST no lift: the stop notice dismissed): a dismissed settlement of the stop notice leaves A stopped', async (t) => {
  const w = await b05World(t)
  const { a, pending } = await stopScene(w)
  const { notice } = await stopA(w, a)
  notice.handed = B05.settled.dismissed
  await w.core.view.settle(notice, B05.settled.dismissed)
  await settle()
  held(w, pending, 'the notice dismissed')
  assert.equal((await w.card(a)).wake?.state, B05.pausedState, 'A\'s card still reads paused')
  const m = w.mark()
  await w.taskTurn(a, { admit: false })
  noFollowUp(w.since(m), a, 'A\'s completed turn end after the dismissal')
})

test('B05-6 (DT no lift): a message to main, main\'s Resume route, Fishball\'s own wake in A\'s Session and the owner\'s message in B\'s Session leave A stopped', async (t) => {
  const w = await b05World(t)
  const { a, b, pending } = await stopScene(w)
  const { notice } = await stopA(w, a)
  await w.say(DATA.main, ownerMessage())
  await stillStopped(w, a, pending, notice, 'the owner\'s message to main')
  const resumed = await w.request('POST', B05.route.settings, { resume: true })
  assert.equal(resumed?.ok, true, 'precondition: the Resume route answers ok: ' + json(resumed))
  await stillStopped(w, a, pending, notice, 'main\'s Resume route')
  await w.say(w.core.sessionOf(a), boardWakeMessage())
  await stillStopped(w, a, pending, notice, 'Fishball\'s own wake message in A\'s Session')
  assert.equal(decodeWakeSource(ownerMessage())[0]?.origin, WAKE_ORIGIN.owner, 'test data: the owner message decodes as the owner\'s')
  await w.say(w.core.sessionOf(b), ownerMessage())
  await stillStopped(w, a, pending, notice, 'the owner\'s message in B\'s Session')
})

test('B05-6 (DT converse): main\'s Stop pauses the whole board; the owner\'s message in A\'s Session does not lift that pause; the owner\'s message to main does', async (t) => {
  const w = await b05World(t)
  const { a, c } = await stopScene(w)
  await w.mainTurn(B05.outcome.stopped)
  let board = await w.board()
  assert.ok(board.paused, 'main\'s Stop pauses the board: ' + json(board.paused))
  const mainItem = w.mainRecordOf(c)
  assert.equal(w.core.view.isCurrent(mainItem), false, 'main\'s record is held by the pause')
  await w.say(w.core.sessionOf(a), ownerMessage())
  board = await w.board()
  assert.ok(board.paused, 'still paused after the owner\'s message in A\'s Session: ' + json(board.paused))
  assert.equal(w.core.view.isCurrent(mainItem), false, 'main\'s record still held')
  await w.say(DATA.main, ownerMessage())
  board = await w.board()
  assert.equal(board.paused ?? null, null, 'control: the owner\'s message to main resumes the board')
  assert.equal(w.core.view.isCurrent(mainItem), true, 'control: main\'s record current again')
})

// --------------------------------------------------------------------------------- B8: the task Session itself

for (const [label, state, after] of [
  ['running', DATA.state.running, async () => {}],
  ['waiting', DATA.state.waiting, async () => {}],
  ['unknown', DATA.state.idle, async (w) => w.connect('x', false)],
]) {
  test('B05-8 (EP self-binding ' + label + '): a binding of A naming A\'s own task Session as a worker, observed ' + label + ', does not make A attended: each completed turn end still nudges A', async (t) => {
    const w = await b05World(t)
    const a = await toldTask(w, 'A self ' + label)
    const own = w.core.sessionOf(a)
    await w.attach(a, own, state)
    await after(w)
    for (let i = 1; i <= 2; i += 1) {
      const m = w.mark()
      await w.taskTurn(a)
      const s = w.since(m)
      const card = await w.card(a)
      oneFollowUp(w, s, a, 'self-binding ' + label + ', turn end ' + i + ' (A ' + card.status + ', wake ' + json(card.wake) + ')')
      mainNothingAbout(s, a, 'self-binding')
    }
  })
}

// ------------------------------------------------------------------------------------- unchanged, wiring, older core

test('B05-main (regression): a card without its own Session keeps main\'s follow-ups at main\'s completed turn ends (new keys each), never on a task lane', async (t) => {
  const w = await b05World(t)
  const c = await w.add('C main only', {}, { ownSession: false })
  const m = w.mark()
  const keys = new Set()
  for (let i = 0; i < 2; i += 1) {
    const before = w.mark()
    await w.mainTurn()
    const about = w.since(before).mainAbout(c)
    assert.ok(about.length >= 1 && about.every((e) => e.wake === true), 'main follows up on C: ' + show(w.since(before)))
    for (const e of about) keys.add(e.key)
  }
  assert.ok(keys.size >= 2, 'new keys per turn end: ' + json([...keys]))
  assert.deepEqual(w.since(m).lane(c), [], 'never on a task lane')
})

test('B05-wiring (C1 board side): with core\'s onTaskTurnEnd the row subscribes exactly once per binding; a re-attach replaces it; disposing the row withdraws it', async (t) => {
  const w = await b05World(t)
  assert.equal(w.core.taskTurnEnds.size, 1, 'subscribed once')
  await w.reattach()
  assert.equal(w.core.taskTurnEnds.size, 1, 'one subscription after a re-attach')
  w.mount.provide(undefined)
  await settle()
  assert.equal(w.core.taskTurnEnds.size, 0, 'core gone: withdrawn')
  w.mount.provide(w.core.instance)
  await settle()
  w.mount.dispose()
  await settle()
  assert.equal(w.core.taskTurnEnds.size, 0, 'row disposed: withdrawn')
})

test('B05-older-core (EP core without onTaskTurnEnd): the board still binds: main\'s tools work, a new bound card is told once on its own lane (B04) and nothing fails', async (t) => {
  const w = await b05World(t, { taskTurnEnds: false })
  assert.equal(w.core.instance.boardQueue.onTaskTurnEnd, undefined, 'harness: the member is absent')
  const a = await toldTask(w, 'A older core')
  const m = w.mark()
  await w.mainTurn()
  mainNothingAbout(w.since(m), a, 'main\'s turn end')
  assert.deepEqual(w.core.setupErrors.map((e) => e?.message ?? String(e)), [], 'no setup failed')
})
