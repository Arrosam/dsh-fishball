/**
 * B04 "route the board's derived facts to the task's own Session" (split task B04; the lead's requirements of
 * 2026-12-19, R1–R10 and acceptance B04-1…B04-4). Written from the requirements alone: src/board-context.js and
 * src/scheduler.js are black boxes (only the scheduler's public factory and the port shapes index.js wires are used).
 *
 * Requirement facts restated:
 * - R1 Every fact the board derives for a task WITH its own task Session (taskSessionId bound) goes only to that task's
 *   lane: core's boardQueue.enqueueForTask(thatTaskId, event), never manager.enqueueWake, never another task. This covers
 *   a time-hook release, a dependency release, all workers idle, no worker from the start, and a due step with no
 *   session. Eligibility, reasons and texts are unchanged (the presented text names the reason).
 * - R2 Exactly once per continuous need: re-evaluations, refreshes, the same worker state again, re-reads publish no
 *   second record; the fact key stays the same across retries.
 * - R3 Time: nothing before the deadline; at exactly clock == hook.at the block unlocks (unlockedAt == that time,
 *   resolution kind time) and the task receives one record; later observations add nothing.
 * - R4 Dependency: D in_progress → awaiting_review does not unlock A and gives A no WAKING record (a silent context
 *   record to A's lane is allowed, never to main); D → done unlocks A (resolution: task D is done), one waking record.
 * - R5 Main's completed turn ends while A is still due produce no main follow-up about A and no second record for A;
 *   a restart does not re-send A's admitted wake to main. Updated for S05-3: after the restart A's own lane gets the
 *   one recovery follow-up and later stops add none.
 * - R6 An unrelated bound task B whose state did not change receives nothing; main receives nothing for A.
 * - R7 A task WITHOUT its own Session keeps main: manager.enqueueWake, with main's turn-end repeats.
 * - R8 Bind race: a card created in_progress gets its first fact before its Session is bound; once bindTaskSession
 *   commits, that main record is obsolete / not current (main is never handed it) and A's lane gets the fact once.
 * - R9 A rejected enqueueForTask is retried by the board's retry timer to the SAME task with the SAME key; once accepted
 *   one record exists; nothing goes to main as a fallback; no wake activity line / lastAt before the record is admitted.
 * - R10 A hold (scheduler.hold) or the owner's Stop pause suspends the fact (isCurrent false) whatever its destination.
 *
 * Techniques: EP (bound vs unbound task; fact kinds), BVA (clock at hook.at − 1, hook.at, hook.at + 1), decision table
 * (dependency status in_progress / awaiting_review / done → unlock, waking record; hold / pause × lane / main), state
 * transitions (worker running → idle; created → bound; refused → retried → admitted; held → released; restart).
 *
 * Level: unit. The board's real store, service and scheduler over an in-memory storage domain with an injected clock and
 * mocked setTimeout (the board's retry timer). The only fake is core's side (restated from the contracts the lead gave
 * and from tests/system/fake-core.mjs): main's queue (manager.enqueueWake), the directed task lanes
 * (boardQueue.enqueueForTask, which, as core, refuses an unbound task) and the hand-over through the board's registered
 * source view (isObsolete / isCurrent / present / settle 'admitted').
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { WAKE_CLASS, WAKE_ORIGIN, wakeClassOf } from 'fishball-shared/wake-source'
import { createScheduler } from '../src/scheduler.js'
import { createService } from '../src/service.js'
import { completed, ids, importFacts } from './unit/scheduler.mjs'
import { withBrief } from './work-brief.mjs'
import { BLOCK, PROCEDURE, REVIEW, SESSION_STATE, START, STATUS, WITHDRAWING_CORE, answer, json, memoryBoardStore } from './v4-support.mjs'
import { BOARD_WAKE, WAKE_ENTRY } from './system/constants/wake.mjs'

/** The B04 oracle (the lead's requirements, 2026-12-19). */
const B04 = Object.freeze({
  source: 'fishball-taskboard',
  /** The reasons the lead named (the board's existing texts, unchanged by B04). */
  reason: Object.freeze({
    time: 'its time was reached',
    done: (id) => 'task ' + id + ' is done',
    attended: 'no attached session is running',
    unattended: 'no session is attached',
    step: 'no session',
  }),
  resolution: Object.freeze({ time: 'time', dependency: 'dependency' }),
  /** The settle outcome that records a wake; the one core gives an obsolete record (fake-core). */
  outcome: Object.freeze({ admitted: 'admitted', discarded: 'discarded' }),
  /** Core's receipt of an accepted directed call, and its refusal for an unbound task (contracts WAKE_REFUSAL). */
  queued: 'queued',
  invalid: 'wake-invalid',
  /** The activity kind of a recorded wake. */
  wakeActivity: 'wake',
})
/** Test data and harness switches. */
const DATA = Object.freeze({
  mockApis: Object.freeze(['setTimeout']),
  yields: 10,
  hookMs: 120_000,
  farMs: 30 * 24 * 3_600_000,
  stepMs: 1_000,
  retryWindowMs: 300_000,
  repeats: 2,
  transient: 'fbtest-task-lane-unavailable',
  target: Object.freeze({ targetId: 't-fbtestb04aaaaaaaaaa', endpointEpoch: 'e-fbtestb04aaaaaaaaaa', name: 'fbtest-b04' }),
  taskSession: (name) => 'session-fbtest-b04-task-' + name,
  worker: (name) => 'session-fbtest-b04-worker-' + name,
  title: (name) => 'fbtest b04 ' + name,
})

async function settle() { for (let i = 0; i < DATA.yields; i += 1) await setImmediate() }
const iso = (ms) => new Date(ms).toISOString()
const msOf = (value) => (typeof value === 'number' ? value : Date.parse(value))
/** True when the queue event / record / handed text concerns task id. */
const names = (value, id) => json(value).includes(id)

/**
 * Core's side. Main's queue: every enqueueWake call is recorded; one record per key; handed to main (presented and
 * settled 'admitted') only while main.open (Fishball idle). Task lanes: every enqueueForTask call is recorded with its
 * receipt; an unbound task (taskSessionIdFor null) is refused wake-invalid, lanes.refuse refuses transiently; one
 * record per (task, key); handed to the task's Session while lanes.open. Obsolete records are discarded unhanded.
 */
function fakeCore(now) {
  let view
  let seq = 0
  const main = { open: true, calls: [], records: new Map(), handed: [] }
  const lanes = { open: true, refuse: false, calls: [], records: new Map(), handed: [] }
  const core = { main, lanes, port: undefined, view: () => view }
  const record = (event, extra) => ({ ...event, origin: WAKE_ORIGIN.board, seq: ++seq, class: wakeClassOf(WAKE_ORIGIN.board, event.wake), timeMs: now(), ...extra })
  function handOver(queue, groupOf) {
    if (!view || !queue.open) return
    const groups = new Map()
    for (const item of queue.records.values()) {
      if (item.handed) continue
      if (view.isObsolete(item)) { item.handed = B04.outcome.discarded; void view.settle(item, B04.outcome.discarded); continue }
      if (!view.isCurrent(item)) continue
      const group = groupOf(item)
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push(item)
    }
    for (const [group, batch] of groups) {
      queue.handed.push({ group, keys: batch.map((r) => r.key), wake: batch.some((r) => r.wake), text: batch.flatMap((r) => view.present(r, batch)).map((p) => p.text).join('\n') })
      for (const item of batch) { item.handed = B04.outcome.admitted; void view.settle(item, B04.outcome.admitted) }
    }
  }
  core.drain = () => { handOver(main, () => 'main'); handOver(lanes, (item) => item.delivery.taskId) }
  core.manager = {
    async enqueueWake(input) {
      const events = structuredClone([input].flat())
      main.calls.push(events)
      for (const event of events) if (!main.records.has(event.key)) main.records.set(event.key, record(event))
      queueMicrotask(core.drain)
    },
  }
  core.enqueueForTask = async (taskId, input) => {
    const events = structuredClone([input].flat())
    const call = { taskId, events, receipt: B04.queued }
    lanes.calls.push(call)
    const sessionId = core.port?.taskSessionIdFor(taskId) ?? null
    if (lanes.refuse) call.receipt = DATA.transient
    else if (!sessionId) call.receipt = B04.invalid
    if (call.receipt !== B04.queued) throw Object.assign(new Error(call.receipt), { code: call.receipt })
    const generation = core.port.taskStanding?.(taskId)?.generation ?? 1
    for (const event of events) {
      const id = taskId + '\n' + event.key
      if (!lanes.records.has(id)) lanes.records.set(id, record(event, { target: { kind: 'task', sessionId }, delivery: { taskId, generation } }))
    }
    queueMicrotask(core.drain)
  }
  core.changed = (next) => { view = next; core.drain() }
  return core
}

/**
 * One board with B04's core fake: the real store, service and scheduler, an injected clock, mocked setTimeout.
 * restart() replaces the scheduler over the same store (what a host restart keeps).
 */
async function b04World(t, { doc, mainRecords = [], at: from = START, mainOpen = true, newId = ids() } = {}) {
  // A second world in the same case (a reopened board) shares the case's mocked timers, and its id generator: in
  // production ids are prefix + a random UUID, never reissued across a restart.
  if (doc === undefined) t.mock.timers.enable({ apis: DATA.mockApis })
  const store = await memoryBoardStore(doc)
  let at = from
  const states = {}
  const core = fakeCore(() => at)
  // Core's main queue persists across a host restart: records it already held before this board started.
  for (const item of mainRecords) core.main.records.set(item.key, { ...structuredClone(item), handed: undefined })
  core.main.open = mainOpen
  const stateOf = (binding) => states[binding.sessionId] ?? SESSION_STATE.idle
  await importFacts(store, stateOf, core.manager)
  const make = () => createScheduler({
    store, stateOf, manager: core.manager, enqueueForTask: core.enqueueForTask, changed: core.changed,
    now: () => at, newId, logger: { warn: () => {} }, runPoll: async () => false,
  })
  let scheduler = make()
  t.after(() => scheduler.dispose())
  // The service keeps the scheduler it was given: forward to the current one across a restart.
  const forward = new Proxy({}, { get: (_, key) => { const value = scheduler[key]; return typeof value === 'function' ? value.bind(scheduler) : value } })
  const sessions = {
    targets: () => [{ ...DATA.target, state: 'connected' }], listed: () => [], refresh: async () => true,
    stateOf: () => SESSION_STATE.idle, memberTitle: () => 'fbtest worker', complete: () => true,
  }
  const caps = Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500 })
  const service = createService({ store, sessions, stateOf, scheduler: forward, instance: () => WITHDRAWING_CORE, model: { has: async () => false }, now: () => at, limits: () => caps, taskSessions: () => true })
  core.port = service.taskPort
  let stops = 0
  const w = {
    store, service, core, states, newId,
    now: () => at,
    task: (id) => store.read().tasks.find((task) => task.id === id),
    /** The clock and the board's timers move by ms (no evaluation of its own). */
    async advance(ms) { at += ms; t.mock.timers.tick(ms); await settle() },
    /** One observation: an evaluation with no new stop (a refresh, an edge), then core's hand-over. */
    async tick() { await scheduler.evaluate(); await settle(); await scheduler.evaluate(); await settle(); core.drain(); await settle() },
    /** Main's completed turn end (a new stop key), as core reports it, then the draining evaluation. */
    async stop() { await scheduler.evaluate(completed(++stops)); await settle(); await w.tick() },
    /** n observations: a tick and a completed stop each. */
    async observe(n = DATA.repeats) { for (let i = 0; i < n; i += 1) { await w.tick(); await w.stop() } },
    async restart() { scheduler.dispose(); scheduler = make(); await w.tick() },
    /** The scheduler stops (no evaluation, publication or retry) while the store and service stay. */
    disposeScheduler: () => scheduler.dispose(),
    /** The stored board as a plain document (test data for a reopened board). */
    snapshot: () => JSON.parse(json(store.read())),
    async add(title, extra) {
      const out = await answer(() => service.add({ tasks: [withBrief({ title, ...extra })] }))
      assert.equal(out?.ok, true, 'precondition: add ' + title + ': ' + json(out))
      await settle()
      return out.created[0].id
    },
    async bind(taskId, name) {
      const out = await service.taskPort.bindTaskSession({ taskId, taskSessionId: DATA.taskSession(name) })
      assert.equal(out?.ok, true, 'precondition: bind ' + taskId + ': ' + json(out))
      await settle()
    },
    async ok(args) {
      const out = await answer(() => service.update(args))
      assert.equal(out?.ok, true, 'update ' + json(args) + ': ' + json(out))
      await settle()
      return out
    },
    /** A worker (work session) attached in state; answers its id. */
    async attach(taskId, name, state) {
      const sessionId = DATA.worker(name)
      states[sessionId] = state
      const out = await answer(() => service.attach({ taskId, sessionId, target: DATA.target.targetId }))
      assert.equal(out?.ok, true, 'precondition: attach ' + sessionId + ': ' + json(out))
      await w.tick()
      return sessionId
    },
    hold: (id) => scheduler.hold(id),
    /** Marks of every party's inputs, to count what is new since. */
    mark: () => ({ mainCalls: core.main.calls.length, mainHanded: core.main.handed.length, laneCalls: core.lanes.calls.length, laneKeys: new Set(core.lanes.records.keys()) }),
  }
  return w
}
const ORIGIN_MARK = Object.freeze({ mainCalls: 0, mainHanded: 0, laneCalls: 0, laneKeys: new Set() })

/** Everything each party received since mark. */
function since(w, mark) {
  const { core } = w
  const mainEvents = core.main.calls.slice(mark.mainCalls).flat()
  const mainHanded = core.main.handed.slice(mark.mainHanded)
  const laneCalls = core.lanes.calls.slice(mark.laneCalls)
  const laneRecords = [...core.lanes.records].filter(([id]) => !mark.laneKeys.has(id)).map(([, item]) => item)
  return {
    mainEvents, mainHanded, laneCalls, laneRecords,
    /** New records on task id's lane (one per distinct key). */
    lane: (id) => laneRecords.filter((r) => r.delivery.taskId === id),
    waking: (id) => laneRecords.filter((r) => r.delivery.taskId === id && r.wake === true),
    /** Main's new inputs about id: queue events or hand-overs naming it. */
    mainAbout: (id) => [...mainEvents.filter((e) => names(e, id)), ...mainHanded.filter((h) => names(h, id))],
  }
}
/** The parties' inputs, for messages. */
const show = (s) => json({ main: s.mainEvents.map((e) => ({ key: e.key, taskIds: e.payloadRef?.taskIds, wake: e.wake })), lanes: s.laneRecords.map((r) => ({ taskId: r.delivery.taskId, key: r.key, wake: r.wake, payloadRef: r.payloadRef })) })

/** Main received nothing at all since the mark (every task concerned has its own Session). */
function mainNothing(s, label) {
  assert.deepEqual(s.mainEvents, [], label + ': no manager.enqueueWake event: ' + show(s))
  assert.deepEqual(s.mainHanded, [], label + ': nothing handed to main: ' + show(s))
}
/** Exactly one record among records (A's new lane records), waking, from the board, with a key and A in payloadRef. */
function oneWaking(records, id, s, label) {
  assert.equal(records.length, 1, label + ': exactly one record on the lane of ' + id + ': ' + show(s))
  const [item] = records
  assert.equal(item.wake, true, label + ': a waking record: ' + json(item))
  assert.equal(item.source, B04.source, label + ': the board producer: ' + json(item))
  assert.ok(typeof item.key === 'string' && item.key.length > 0, label + ': a fact key: ' + json(item))
  assert.ok(names(item.payloadRef, id), label + ': payloadRef names the task: ' + json(item))
  return item
}
/** No directed call since the mark went to a task outside allowed. */
function laneCallsOnlyTo(s, allowed, label) {
  assert.deepEqual(s.laneCalls.filter((c) => !allowed.includes(c.taskId)).map((c) => c.taskId), [], label + ': no directed publication to another task: ' + show(s))
}
/** The text the task Session was handed for item: the board's follow-up notice with the task's entry naming reason. */
function handedText(w, item, reason, label) {
  const handed = w.core.lanes.handed.filter((h) => h.keys.includes(item.key))
  assert.equal(handed.length, 1, label + ': handed to the task Session once: ' + json(w.core.lanes.handed))
  const { text } = handed[0]
  assert.ok(text.startsWith(BOARD_WAKE.heading(1)), label + ': the board\'s follow-up notice: ' + text)
  assert.equal(WAKE_ENTRY.ofTask(text, item.delivery.taskId).length, 1, label + ': its entry for the task: ' + text)
  assert.ok(text.includes(reason), label + ': names the reason ' + json(reason) + ': ' + text)
  return text
}
/** A quiet bound bystander B: blocked on a far time hook, with its own Session (R6). */
async function bystander(w) {
  const id = await w.add(DATA.title('B bystander'), { status: STATUS.blocked, block: BLOCK.time(iso(w.now() + DATA.farMs)) })
  await w.bind(id, 'B')
  return id
}
/** A bound task with a running worker (moved blocked → in_progress by its running session); answers {id, worker}. */
async function workingTask(w, name) {
  const id = await w.add(DATA.title(name), { status: STATUS.blocked, block: BLOCK.time(iso(w.now() + DATA.farMs)) })
  await w.bind(id, name)
  const worker = await w.attach(id, name, SESSION_STATE.idle)
  w.states[worker] = SESSION_STATE.running
  await w.tick()
  assert.equal(w.task(id).status, STATUS.inProgress, 'precondition: the running worker moved ' + name + ' to in_progress')
  return { id, worker }
}
/** The wake bookkeeping of task id: its lastAt and its count of wake activity lines. */
const recorded = (w, id) => ({ lastAt: w.store.read().wakes?.[id]?.lastAt, activity: (w.store.read().activity?.[id] ?? []).filter((x) => x.kind === B04.wakeActivity).length })

// ------------------------------------------------------------------------------------------------ acceptance rows

test('B04-1 (BVA time, R1 R2 R3 R6): A blocked on a time hook with its own Session: at hook.at − 1 ms, observed twice, nothing anywhere; at exactly hook.at, observed twice, the block unlocks (unlockedAt == hook.at, resolution time) and A\'s lane alone gets one waking record naming "its time was reached"; at hook.at + 1 and after main\'s stops nothing more; main and the unrelated B get nothing', async (t) => {
  const w = await b04World(t)
  const hookAt = w.now() + DATA.hookMs
  const a = await w.add(DATA.title('A time'), { status: STATUS.blocked, block: BLOCK.time(iso(hookAt)) })
  await w.bind(a, 'A')
  const b = await bystander(w)
  await w.observe()
  const mark = w.mark()

  await w.advance(DATA.hookMs - 1)
  await w.observe()
  let s = since(w, mark)
  assert.equal(w.task(a).block.unlockedAt ?? undefined, undefined, 'still pending 1 ms before: ' + json(w.task(a).block))
  assert.deepEqual([s.laneRecords, s.laneCalls], [[], []], 'before the deadline: no directed publication: ' + show(s))
  mainNothing(s, 'before the deadline')

  await w.advance(1)
  assert.equal(w.now(), hookAt, 'test data: the clock is exactly at the deadline')
  await w.tick()
  await w.tick()
  const block = w.task(a).block
  assert.equal(w.task(a).status, STATUS.blocked, 'unlocked in place')
  assert.equal(msOf(block.unlockedAt), hookAt, 'unlockedAt is the deadline: ' + json(block))
  assert.equal(block.resolution?.kind, B04.resolution.time, json(block))
  s = since(w, mark)
  const item = oneWaking(s.lane(a), a, s, 'at the deadline')
  laneCallsOnlyTo(s, [a], 'at the deadline')
  assert.deepEqual(s.lane(b), [], 'B gets nothing')
  mainNothing(s, 'at the deadline')
  handedText(w, item, B04.reason.time, 'at the deadline')

  await w.advance(1)
  await w.observe()
  s = since(w, mark)
  assert.deepEqual(s.lane(a).map((r) => r.key), [item.key], 'after the deadline: still the one record (fact key ' + item.key + '): ' + show(s))
  assert.deepEqual(s.lane(b), [], 'B still nothing')
  mainNothing(s, 'after the deadline')
})

test('B04-2 (DT dependency, R1 R2 R4 R6 R8): A blocked on D, both with their own Sessions: D → awaiting_review leaves A pending and gives A no waking record, only exactly one silent context record on its own lane (main nothing); D → done unlocks A (resolution dependency D) and A\'s lane gets one waking record naming "task D is done"; repeated refreshes and stops add none; main nothing about A; B nothing', async (t) => {
  const w = await b04World(t)
  w.core.main.open = false // main busy across the bind window (R8): it must never be handed D's pre-bind fact
  const d = await w.add(DATA.title('D'), { status: STATUS.inProgress })
  await w.bind(d, 'D')
  const a = await w.add(DATA.title('A dep'), { status: STATUS.blocked, block: BLOCK.dependency(d) })
  await w.bind(a, 'A')
  const b = await bystander(w)
  w.core.main.open = true
  await w.observe()
  assert.deepEqual(w.core.main.handed, [], 'precondition (R8): main was never handed D\'s pre-bind fact: ' + json(w.core.main.handed))
  const mark = w.mark()

  await w.ok({ id: d, status: STATUS.awaitingReview, review: REVIEW })
  await w.observe()
  let s = since(w, mark)
  assert.deepEqual([w.task(a).status, w.task(a).block.unlockedAt ?? undefined], [STATUS.blocked, undefined], 'awaiting_review does not unlock A: ' + json(w.task(a).block))
  assert.deepEqual(s.waking(a), [], 'no waking record for A: ' + show(s))
  // The dependency change keeps its silent-context nature and goes to A's own lane: exactly one context record.
  const context = s.lane(a)
  assert.equal(context.length, 1, 'exactly one silent context record on A\'s lane: ' + show(s))
  assert.deepEqual([context[0].wake, context[0].class], [false, WAKE_CLASS.context], 'silent context: ' + json(context[0]))
  assert.ok(names(context[0].payloadRef, a), 'it concerns A: ' + json(context[0]))
  laneCallsOnlyTo(s, [a, d], 'D awaiting_review')
  mainNothing(s, 'D awaiting_review')

  const out = await answer(() => w.service.approve({ taskId: d, expectedVersion: w.task(d).version, reviewId: w.task(d).review.id }))
  assert.equal(out?.ok, true, 'precondition: the owner approves D: ' + json(out))
  await w.tick()
  assert.equal(w.task(d).status, STATUS.done, 'precondition: D done')
  const block = w.task(a).block
  assert.deepEqual([w.task(a).status, block.unlockedAt != null, block.resolution?.kind, block.resolution?.taskId], [STATUS.blocked, true, B04.resolution.dependency, d], 'done unlocks A: ' + json(block))
  s = since(w, mark)
  const item = oneWaking(s.waking(a), a, s, 'D done')
  handedText(w, item, B04.reason.done(d), 'D done')
  laneCallsOnlyTo(s, [a, d], 'D done')
  assert.deepEqual(s.lane(b), [], 'B gets nothing')
  // The owner's Approve of D may tell main that D is done (an owner decision notice, not a fact derived for A: outside
  // B04's list); nothing main receives may concern A.
  assert.deepEqual(s.mainAbout(a), [], 'D done: main hears nothing of A: ' + show(s))

  await w.observe()
  s = since(w, mark)
  assert.deepEqual(s.waking(a).map((r) => r.key), [item.key], 'refreshes and stops: no second delivery (fact key ' + item.key + '): ' + show(s))
  assert.deepEqual(s.lane(b), [], 'B still nothing')
  assert.deepEqual(s.mainAbout(a), [], 'after refreshes: main hears nothing of A: ' + show(s))
})

test('B04-3a (ST last worker running → idle, R1 R2 R5 R6): A keeps its task Session; its running worker goes idle: A\'s lane gets one waking record naming "no attached session is running"; the same idle state re-reported, refreshes and main\'s completed stops add nothing; main and B nothing', async (t) => {
  const w = await b04World(t)
  const { id: a, worker } = await workingTask(w, 'A')
  const b = await bystander(w)
  await w.observe()
  const mark = w.mark()

  w.states[worker] = SESSION_STATE.idle
  await w.tick()
  let s = since(w, mark)
  const item = oneWaking(s.lane(a), a, s, 'worker idle')
  handedText(w, item, B04.reason.attended, 'worker idle')
  laneCallsOnlyTo(s, [a], 'worker idle')
  mainNothing(s, 'worker idle')

  await w.observe(3)
  s = since(w, mark)
  assert.deepEqual(s.lane(a).map((r) => r.key), [item.key], 'one record per continuous need (fact key ' + item.key + '): ' + show(s))
  assert.deepEqual(s.lane(b), [], 'B gets nothing')
  mainNothing(s, 'after repeats')
  assert.equal(w.task(a).taskSessionId, DATA.taskSession('A'), 'A keeps its task Session')
})

test('B04-3b (EP no worker from the start, R1 R2 R8): A created in_progress with no worker, its Session bound while main is busy: main is never handed A\'s pre-bind fact (obsolete / not current) and A\'s lane gets "no session is attached" exactly once; refreshes and stops add nothing; B nothing', async (t) => {
  const w = await b04World(t)
  const b = await bystander(w)
  await w.observe()
  const mark = w.mark()
  w.core.main.open = false
  const a = await w.add(DATA.title('A fresh'), { status: STATUS.inProgress })
  await w.bind(a, 'A')
  await w.tick()
  for (const item of [...w.core.main.records.values()].filter((r) => names(r, a))) {
    assert.ok(w.core.view().isObsolete(item) || !w.core.view().isCurrent(item), 'A\'s pre-bind main record is obsolete or not current after the bind: ' + json(item))
  }
  w.core.main.open = true
  await w.observe()
  const s = since(w, mark)
  assert.deepEqual(s.mainHanded, [], 'main was handed nothing: ' + json(s.mainHanded))
  const item = oneWaking(s.lane(a), a, s, 'no worker')
  handedText(w, item, B04.reason.unattended, 'no worker')
  laneCallsOnlyTo(s, [a], 'no worker')
  assert.deepEqual(s.lane(b), [], 'B gets nothing')
  assert.deepEqual(s.mainEvents.filter((e) => !names(e, a)), [], 'main got nothing else: ' + show(s))
})

test('B04-4 (ST refused → retried → admitted, R9): core rejects A\'s directed publication: the board retries by its timer to A with the same fact key, never main; once accepted one record exists; no wake activity line or lastAt for A before the record is admitted; after admission they appear', async (t) => {
  const w = await b04World(t)
  const { id: a, worker } = await workingTask(w, 'A')
  await w.observe()
  const mark = w.mark()
  const before = recorded(w, a)
  w.core.lanes.refuse = true
  w.core.lanes.open = false
  w.states[worker] = SESSION_STATE.idle
  await w.tick()
  let s = since(w, mark)
  assert.ok(s.laneCalls.length >= 1, 'precondition: a directed attempt was made: ' + show(s))
  assert.deepEqual(s.laneRecords, [], 'refused: no record yet')
  const keys = () => [...new Set(since(w, mark).laneCalls.flatMap((c) => c.events.map((e) => e.key)))]
  assert.equal(keys().length, 1, 'one fact key: ' + json(s.laneCalls))
  const [key] = keys()
  assert.deepEqual(recorded(w, a), before, 'a refused publication is no delivery')
  mainNothing(s, 'refused')
  w.core.lanes.refuse = false
  for (let spent = 0; spent < DATA.retryWindowMs && !since(w, mark).lane(a).length; spent += DATA.stepMs) await w.advance(DATA.stepMs)
  s = since(w, mark)
  const item = oneWaking(s.lane(a), a, s, 'retried')
  assert.equal(item.key, key, 'the same fact key: ' + json(item))
  assert.deepEqual([...new Set(s.laneCalls.map((c) => c.taskId))], [a], 'every attempt to A: ' + json(s.laneCalls))
  assert.deepEqual(keys(), [key], 'every attempt with the same key')
  mainNothing(s, 'no fallback to main')
  await w.advance(DATA.retryWindowMs)
  s = since(w, mark)
  assert.deepEqual(s.lane(a).map((r) => r.key), [key], 'one record for the key after the retry window')
  assert.equal(s.laneCalls.filter((c) => c.receipt === B04.queued).length, 1, 'accepted once, no retry after acceptance: ' + json(s.laneCalls))
  assert.deepEqual(recorded(w, a), before, 'accepted but not yet admitted: still no delivery recorded')
  w.core.lanes.open = true
  w.core.drain()
  await settle()
  handedText(w, item, B04.reason.attended, 'admitted')
  const after = recorded(w, a)
  assert.ok(after.lastAt !== before.lastAt || after.activity > before.activity, 'control: admission records the wake (lastAt or an activity line): ' + json({ before, after }))
  mainNothing(since(w, mark), 'still nothing on main')
})

// ------------------------------------------------------------------------------------------------ partitions

test('B04-R5 (ST main stops and restart; updated S05-3): A due on its own lane and admitted: main\'s completed turn ends neither tell main about A nor add a record for A; a restart gives A\'s own lane one recovery follow-up (never main) and later stops do not re-send A\'s wake to main or duplicate it', async (t) => {
  const w = await b04World(t)
  const first = w.mark()
  const { id: a, worker } = await workingTask(w, 'A')
  w.states[worker] = SESSION_STATE.idle
  await w.tick()
  await w.observe()
  const [item] = [...w.core.lanes.records.values()].filter((r) => r.delivery.taskId === a && r.wake)
  assert.equal(item?.handed, B04.outcome.admitted, 'precondition: A\'s record was admitted: ' + json(item))
  const mark = w.mark()
  for (let i = 0; i < 3; i += 1) await w.stop()
  let s = since(w, mark)
  assert.deepEqual(s.mainAbout(a), [], 'no main follow-up about A after completed turns: ' + show(s))
  assert.deepEqual(s.lane(a), [], 'no second record for A: ' + show(s))
  await w.restart()
  await w.observe()
  s = since(w, mark)
  assert.deepEqual(s.mainAbout(a), [], 'restart: A\'s admitted wake is not re-sent to main: ' + show(s))
  const recovered = oneWaking(s.lane(a), a, s, 'restart recovery')
  handedText(w, recovered, B04.reason.attended, 'restart recovery')
  assert.deepEqual(s.lane(a).map((r) => r.key), [recovered.key], 'restart and later stops: one recovery follow-up only on A\'s lane: ' + show(s))
  mainNothing(s, 'restart recovery')
  assert.deepEqual(since(w, first).mainAbout(a), [], 'main never heard of A')
})

test('B04-R7 (EP regression: no own Session): an unbound in_progress task C keeps main: its fact goes through manager.enqueueWake (never enqueueForTask) and main\'s completed stops still repeat it with new keys; beside it, bound and due A gets its lane only and is never in main\'s inputs', async (t) => {
  const w = await b04World(t)
  const { id: a, worker } = await workingTask(w, 'A')
  w.states[worker] = SESSION_STATE.idle
  await w.tick()
  const mark = w.mark()
  const c = await w.add(DATA.title('C legacy'), { status: STATUS.inProgress })
  await w.tick()
  const cEvents = () => since(w, mark).mainEvents.filter((e) => e.payloadRef?.taskIds?.includes(c))
  let s = since(w, mark)
  assert.ok(cEvents().length >= 1, 'C\'s fact goes to main: ' + show(s))
  assert.ok(cEvents().every((e) => e.wake === true && e.source === B04.source), json(cEvents()))
  assert.ok(s.mainHanded.some((h) => names(h, c)), 'main is handed C: ' + json(s.mainHanded))
  assert.deepEqual(s.laneCalls.filter((call) => call.taskId === c), [], 'never enqueueForTask for C')
  const keys = new Set(cEvents().map((e) => e.key))
  // (updated, FIX-WAKELOOP) each stop follows a main turn that handled C (its note edited): a manager-lane wake answered
  // by a completed turn that changes nothing backs off instead of repeating (docs/design/wake-loop-guard).
  for (let i = 0; i < 2; i += 1) {
    await w.ok({ id: c, note: 'fbtest handled ' + i })
    await w.stop()
  }
  s = since(w, mark)
  const repeated = new Set(cEvents().map((e) => e.key))
  assert.ok(repeated.size >= keys.size + 2, 'main\'s completed stops repeat C with new keys: ' + json([...repeated]))
  assert.deepEqual(s.mainAbout(a), [], 'A is never in main\'s inputs: ' + show(s))
  assert.deepEqual(s.lane(a), [], 'and gets no second record on its lane: ' + show(s))
  assert.deepEqual(s.laneCalls.filter((call) => call.taskId !== a), [], 'no directed call but A\'s')
})

test('B04-R8 (ST bind race): A created in_progress is published to main before its Session exists (current then); once bound, that main record is obsolete / not current and main is never handed it; A\'s lane gets the fact once', async (t) => {
  const w = await b04World(t)
  w.core.main.open = false
  const mark = w.mark()
  const a = await w.add(DATA.title('A race'), { status: STATUS.inProgress })
  await w.tick()
  const pre = [...w.core.main.records.values()].filter((r) => names(r, a))
  assert.ok(pre.length >= 1, 'precondition: an unbound card\'s fact goes to main (R7): ' + show(since(w, mark)))
  assert.ok(pre.some((r) => w.core.view().isCurrent(r)), 'control: before the bind it is current')
  await w.bind(a, 'A')
  await w.tick()
  for (const item of pre) assert.ok(w.core.view().isObsolete(item) || !w.core.view().isCurrent(item), 'after the bind: obsolete or not current: ' + json(item))
  w.core.main.open = true
  await w.observe()
  const s = since(w, mark)
  assert.deepEqual(s.mainHanded, [], 'main is never handed it: ' + json(s.mainHanded))
  assert.deepEqual(s.mainEvents.filter((e) => !pre.some((r) => r.key === e.key)), [], 'no later main event: ' + show(s))
  const item = oneWaking(s.lane(a), a, s, 'bound')
  handedText(w, item, B04.reason.unattended, 'bound')
})

test('B04-R10 (DT hold / pause × lane / main): a pending fact on A\'s lane and one on main (unbound C) are not current while held (scheduler.hold) or while the owner\'s Stop pause stands, and current again after release / resume', async (t) => {
  const w = await b04World(t)
  w.core.main.open = false
  w.core.lanes.open = false
  const { id: a, worker } = await workingTask(w, 'A')
  const c = await w.add(DATA.title('C legacy'), { status: STATUS.inProgress })
  w.states[worker] = SESSION_STATE.idle
  await w.tick()
  const laneItem = [...w.core.lanes.records.values()].find((r) => r.delivery.taskId === a && r.wake)
  const mainItem = [...w.core.main.records.values()].find((r) => r.payloadRef?.taskIds?.includes(c))
  assert.ok(laneItem && mainItem, 'precondition: one pending record each: ' + show(since(w, ORIGIN_MARK)))
  const current = () => [w.core.view().isCurrent(laneItem), w.core.view().isCurrent(mainItem)]
  assert.deepEqual(current(), [true, true], 'control: both current')
  const releases = [w.hold(a), w.hold(c)]
  await settle()
  assert.deepEqual(current(), [false, false], 'held: neither current')
  for (const release of releases) release()
  await w.tick()
  assert.deepEqual(current(), [true, true], 'released: current again')
  await w.store.change((doc) => ({ doc: { ...doc, paused: { at: w.now() } } }))
  await w.tick()
  assert.deepEqual(current(), [false, false], 'paused (the owner\'s Stop): neither current')
  await w.store.change((doc) => ({ doc: { ...doc, paused: null } }))
  await w.tick()
  assert.deepEqual(current(), [true, true], 'resumed: current again')
})

test('B04-R1-step (EP step unit): a bound task whose running procedure has due steps with no session: every fact goes to its own lane, naming the due steps and "no session"; repeats add no key; main is handed nothing', async (t) => {
  const w = await b04World(t)
  w.core.main.open = false
  const mark = w.mark()
  const a = await w.add(DATA.title('A procedure'), { status: STATUS.inProgress, procedure: PROCEDURE([['Alpha', 'Beta'], ['Gamma']]) })
  await w.bind(a, 'A')
  w.core.main.open = true
  await w.tick()
  let s = since(w, mark)
  assert.deepEqual(s.mainHanded, [], 'main is handed nothing: ' + json(s.mainHanded))
  assert.ok(s.waking(a).length >= 1, 'the due steps are published to A\'s lane: ' + show(s))
  laneCallsOnlyTo(s, [a], 'steps')
  const text = w.core.lanes.handed.filter((h) => h.group === a).map((h) => h.text).join('\n')
  for (const part of ['Alpha', 'Beta', B04.reason.step]) assert.ok(text.includes(part), json(part) + ' in A\'s handed text: ' + text)
  assert.ok(!text.includes('Gamma'), 'the later stage is not due: ' + text)
  const keys = s.lane(a).map((r) => r.key)
  await w.observe()
  s = since(w, mark)
  assert.deepEqual(s.lane(a).map((r) => r.key), keys, 'repeats add no record: ' + show(s))
  assert.deepEqual(s.mainEvents.filter((e) => !names(e, a)), [], 'main got nothing else')
  assert.deepEqual(s.mainHanded, [], 'and was handed nothing')
})

// ------------------------------------------------------------------------------------------------ review extension

test('B04-3a-2 (ST two workers, R1 R2): A with its own Session has two running workers: the first going idle while the other still runs gives A nothing and main nothing; the last going idle gives A exactly one record naming "no attached session is running"', async (t) => {
  const w = await b04World(t)
  const { id: a, worker: first } = await workingTask(w, 'A')
  const second = await w.attach(a, 'A2', SESSION_STATE.running)
  await w.observe()
  const mark = w.mark()
  w.states[first] = SESSION_STATE.idle
  await w.tick()
  await w.observe()
  let s = since(w, mark)
  assert.deepEqual([s.laneRecords, s.laneCalls], [[], []], 'one worker still runs: nothing for A: ' + show(s))
  mainNothing(s, 'one worker idle')
  w.states[second] = SESSION_STATE.idle
  await w.tick()
  await w.observe()
  s = since(w, mark)
  const item = oneWaking(s.lane(a), a, s, 'both idle')
  handedText(w, item, B04.reason.attended, 'both idle')
  laneCallsOnlyTo(s, [a], 'both idle')
  mainNothing(s, 'both idle')
})

test('B04-3c (EP two bound tasks due together, R1 R2 R5 R6): A and B, each with its own Session, lose their last running worker in the same evaluation, then main completes a turn: each gets exactly one record on its own lane, naming only itself; no record is shared; main hears of neither', async (t) => {
  const w = await b04World(t)
  const A = await workingTask(w, 'A')
  const B = await workingTask(w, 'B')
  await w.observe()
  const mark = w.mark()
  w.states[A.worker] = SESSION_STATE.idle
  w.states[B.worker] = SESSION_STATE.idle
  await w.tick()
  await w.stop()
  let s = since(w, mark)
  const [ra, rb] = [oneWaking(s.lane(A.id), A.id, s, 'A'), oneWaking(s.lane(B.id), B.id, s, 'B')]
  assert.ok(!names(ra.payloadRef, B.id) && !names(rb.payloadRef, A.id), 'each record names only its own task: ' + show(s))
  assert.notEqual(ra.key, rb.key, 'no shared key')
  for (const call of s.laneCalls) assert.ok(!names(call.events, call.taskId === A.id ? B.id : A.id), 'no call carries the other task: ' + json(call))
  for (const [item, id] of [[ra, A.id], [rb, B.id]]) {
    const handed = w.core.lanes.handed.filter((h) => h.keys.includes(item.key))
    assert.equal(handed.length, 1, 'handed once: ' + json(handed))
    assert.equal(handed[0].group, id, 'handed to its own task Session')
    assert.ok(!handed[0].text.includes(id === A.id ? B.id : A.id), 'the handed text names only its own task: ' + handed[0].text)
  }
  mainNothing(s, 'both due')
  await w.stop()
  s = since(w, mark)
  assert.deepEqual([s.lane(A.id).length, s.lane(B.id).length], [1, 1], 'a further stop adds nothing: ' + show(s))
  mainNothing(s, 'after the stops')
})

test('B04-R8-upgrade (ST standing main edge from before B04): a board document whose in_progress card got its derived fact published to main while unbound, then bound through bindTaskSession while no B04 scheduler ran; reopened with core still holding that main record: after the next evaluation main\'s record is obsolete or not current, main is never handed it, and A\'s lane gets exactly one record', async (t) => {
  const old = await b04World(t)
  old.core.main.open = false
  const a = await old.add(DATA.title('A upgraded'), { status: STATUS.inProgress })
  await old.tick()
  const standing = [...old.core.main.records.values()].filter((r) => names(r, a))
  assert.ok(standing.length >= 1 && standing.some((r) => old.core.view().isCurrent(r)), 'precondition: a standing main edge for A: ' + show(since(old, ORIGIN_MARK)))
  old.disposeScheduler()
  await old.bind(a, 'A')
  assert.equal(old.task(a).taskSessionId, DATA.taskSession('A'), 'precondition: bound')

  // Main stays busy from the reopening on: the board's first evaluation decides before main could be handed anything.
  const w = await b04World(t, { doc: old.snapshot(), mainRecords: standing, at: old.now(), mainOpen: false, newId: old.newId })
  const mark = w.mark()
  await w.tick()
  for (const item of standing) {
    const held = w.core.main.records.get(item.key)
    assert.ok(w.core.view().isObsolete(held) || !w.core.view().isCurrent(held), 'the standing main edge is obsolete or not current: ' + json(held) + '; board wake of A: ' + json(w.snapshot().wakes?.[a]) + '; A\'s lane: ' + show(since(w, mark)))
  }
  w.core.main.open = true
  await w.observe()
  const s = since(w, mark)
  assert.deepEqual(w.core.main.handed, [], 'main is never handed it: ' + json(w.core.main.handed))
  assert.deepEqual(s.mainAbout(a), [], 'no new main event about A: ' + show(s))
  const item = oneWaking(s.lane(a), a, s, 'upgraded')
  handedText(w, item, B04.reason.unattended, 'upgraded')
})

test('B04-4b (ST refused → restart → accepted, R9): enqueueForTask refuses A\'s fact, the scheduler is disposed and recreated over the same store with a working lane: the same fact key reaches A exactly once, main nothing', async (t) => {
  const w = await b04World(t)
  const { id: a, worker } = await workingTask(w, 'A')
  await w.observe()
  const mark = w.mark()
  w.core.lanes.refuse = true
  w.states[worker] = SESSION_STATE.idle
  await w.tick()
  let s = since(w, mark)
  const refusedKeys = [...new Set(s.laneCalls.flatMap((c) => c.events.map((e) => e.key)))]
  assert.equal(refusedKeys.length, 1, 'precondition: one refused fact key: ' + json(s.laneCalls))
  assert.deepEqual(s.laneRecords, [], 'precondition: no record')
  await w.restart()
  w.core.lanes.refuse = false
  await w.tick()
  for (let spent = 0; spent < DATA.retryWindowMs && !since(w, mark).lane(a).length; spent += DATA.stepMs) await w.advance(DATA.stepMs)
  await w.observe()
  s = since(w, mark)
  const item = oneWaking(s.lane(a), a, s, 'after the restart')
  assert.equal(item.key, refusedKeys[0], 'the same fact key: ' + json(item))
  assert.deepEqual([...new Set(s.laneCalls.map((c) => c.taskId))], [a], 'every attempt to A: ' + json(s.laneCalls))
  assert.equal(s.laneCalls.filter((c) => c.receipt === B04.queued).length, 1, 'accepted once: ' + json(s.laneCalls))
  handedText(w, item, B04.reason.attended, 'after the restart')
  mainNothing(s, 'no fallback to main')
})

test('B04-L02 (ST owner Send back of a bound task, R1 R5): A awaiting_review with its own Session; the owner sends it back with feedback: A\'s lane gets the owner instruction quoting the feedback (once); no derived fact adds a main record; following completed main turns add nothing to main about A and no second record for A', async (t) => {
  const w = await b04World(t)
  const a = await w.add(DATA.title('A review'), { status: STATUS.blocked, block: BLOCK.time(iso(w.now() + DATA.farMs)) })
  await w.bind(a, 'A')
  await w.ok({ id: a, status: STATUS.awaitingReview, review: REVIEW })
  await w.observe()
  const mark = w.mark()
  const feedback = 'fbtest b04 add screenshot X ' + a
  const out = await answer(() => w.service.sendBack({ taskId: a, reviewId: w.task(a).review.id, feedback }))
  assert.equal(out?.ok, true, 'precondition: the owner sends A back: ' + json(out))
  await w.tick()
  assert.equal(w.task(a).status, STATUS.inProgress, 'precondition: A in_progress again')
  let s = since(w, mark)
  const owner = s.waking(a).filter((r) => w.core.lanes.handed.some((h) => h.keys.includes(r.key) && h.text.includes(feedback)))
  assert.equal(owner.length, 1, 'A\'s lane gets the owner instruction quoting the feedback once: ' + show(s) + ' handed ' + json(w.core.lanes.handed.filter((h) => h.group === a)))
  laneCallsOnlyTo(s, [a], 'send back')
  mainNothing(s, 'send back')
  const keys = s.lane(a).map((r) => r.key)
  for (let i = 0; i < 3; i += 1) await w.stop()
  s = since(w, mark)
  assert.deepEqual(s.mainAbout(a), [], 'completed main turns tell main nothing about A: ' + show(s))
  mainNothing(s, 'after the stops')
  assert.deepEqual(s.lane(a).map((r) => r.key), keys, 'no second record for A: ' + show(s))
})
