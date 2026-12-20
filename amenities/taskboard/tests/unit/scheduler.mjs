/**
 * The scheduler seam (src/scheduler.js createScheduler) over an in-memory store with an injected clock; evaluate(stopKey?)
 * names one settled Fishball turn end (no key re-evaluates against the last one). Shared by poll-watch and wake-persist.
 */
import { setImmediate } from 'node:timers/promises'
import { WORK_BRIEF } from '../work-brief.mjs'
import { addTasks, updateTask } from '../../src/board.js'
import { createScheduler } from '../../src/scheduler.js'
import { emptyDoc, serialQueue } from '../../src/store.js'
import { importBoardFacts } from '../../src/migration.js'
import { latchDependencyChanges } from '../../src/blocks.js'
import { boardEventKey } from '../../src/board-context.js'
import { saveWatch } from '../../src/watches.js'
import { seedArm, seedLegacyWatching } from '../watch-seed.mjs'
import { SESSION_STATE } from './constants.mjs'

/** Test data: one saved poll watch and the clock's start. */
export const WATCH = Object.freeze({
  title: 'Ready signal',
  kind: 'poll',
  intervalMs: 60_000,
  script: 'printf \'%s\\n\' \'{"matched":true}\' # private-script-marker',
})
export const START = Date.parse('2026-12-24T00:00:00Z')
/** Test data: a transient rejection by core's notify. */
const FAILURE = Object.freeze({ message: 'fbtest notify unavailable', code: 'fbtest-notify-unavailable' })

/**
 * The scheduler over `doc` (a board built with the board's own operations) on the injected clock, its timers mocked by
 * the caller (`t.mock.timers`): `states` maps a session id to its state (default idle); every notify is accepted and
 * recorded in `notices`; `restart()` replaces the scheduler over the same store (what a host restart keeps).
 * Wake-unified (2026-12-09, review dd5a24e8): `settled()` stands for the shared idle wake's quiet() (Fishball idle a
 * whole gap since its latest turn end); a stop is evaluated only once the idle wake fires, so here it reads true.
 */
export function boardScheduler(t, doc, { newId, states = {}, runPoll = async () => false, settled = () => true } = {}) {
  const store = memoryStore(doc)
  const notices = []
  let at = START
  const host = wakeHost(notices, { settled, now: () => at, taskSessionOf: (taskId) => store.read().tasks.find((task) => task.id === taskId)?.taskSessionId })
  let scheduler
  const make = () => {
    scheduler = createScheduler({
      store, now: () => at, newId, stateOf: (binding) => states[binding.sessionId] ?? SESSION_STATE.idle,
      ...host, logger: { warn: () => {} }, runPoll,
    })
  }
  make()
  t.after(() => scheduler.dispose())
  return {
    store, notices, states,
    laneOf: host.laneOf, laneCalls: host.laneCalls, present: host.present, isCurrent: host.isCurrent, isObsolete: host.isObsolete, settle: host.settle,
    now: () => at,
    advance: (ms) => { at += ms; t.mock.timers.tick(ms) },
    async evaluate(stop) { await scheduler.evaluate(host.end(stop)); await setImmediate(); await scheduler.evaluate() },
    restart: () => { scheduler.dispose(); make() },
  }
}

export function ids() {
  let count = 0
  return (prefix) => prefix + ++count
}

/** `onCommit(doc)`: the test's view of each committed document (e.g. Fishball turning busy right after a write). */
export function memoryStore(initial, onCommit) {
  let doc = initial
  if (!initial.facts) {
    const { outbox, ...board } = initial
    if (outbox.length) throw new Error('Legacy notices require importFacts')
    doc = { ...structuredClone(seed.read()), ...board }
  }
  return queuedStore(doc, onCommit)
}

function queuedStore(doc, onCommit) {
  const queue = serialQueue()
  const listeners = new Set()
  let deriveFacts
  return {
    read: () => doc,
    canWrite: () => true,
    bindFacts(derive) {
      if (!doc.facts || deriveFacts) throw new Error('board-unavailable')
      deriveFacts = derive
      return () => { if (deriveFacts === derive) deriveFacts = undefined }
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    change(fn) {
      return queue(async () => {
        const before = doc
        const { doc: next = before, ...result } = await fn(before)
        const proposed = latchDependencyChanges(before, next)
        const changed = proposed.tasks !== before.tasks || proposed.bindings !== before.bindings
        const after = deriveFacts && changed ? deriveFacts(proposed) : proposed
        if (after !== before) {
          doc = after
          onCommit?.(after)
          for (const listener of listeners) listener(after, before)
        }
        return { before, after, result }
      })
    },
  }
}

// No journal entries in the memory host. Keep collected legacy events for handoff.
export async function importFacts(store, stateOf, manager) {
  const migration = { async importSource({ collect, cleanup }) {
    const { events, quarantined } = await collect()
    for (const { event } of events) await manager.enqueueWake(event)
    await cleanup({ mapping: events.map(({ legacyId, event }) => ({ legacyId, key: event.key })), quarantined })
  } }
  await importBoardFacts(store, { migration, stateOf, journal: () => false, pendingOwned: () => false })
}

// Synchronous fixture builders seed tasks on the same imported empty board shape.
const seed = queuedStore(emptyDoc())
await importFacts(seed)

export const completed = (seq) => seq == null ? undefined : { sessionId: 'fbtest-manager', seq, outcome: 'completed' }

/** Memory manager: accept occurrences, then render and settle through the board's live source. */
export function wakeHost(notices, { attempts = [], refuse = () => false, deliverable = () => true, settled = () => true, now, taskSessionOf = () => undefined, taskGenerationOf = () => 1 } = {}) {
  let source
  let seq = 0
  const accepted = new Set()
  const pending = new Map()
  // A04: core's directed task lanes (boardQueue.enqueueForTask), restated: by card id, a bound Session or wake-invalid.
  const laneCalls = []
  const laneRecords = []
  // One idle handoff can carry several distinct, independently settled records.
  function drain() {
    if (!source || !deliverable() || !settled()) return
    const batch = []
    for (const [key, record] of pending) {
      if (source.isObsolete(record)) pending.delete(key)
      else if (source.isCurrent(record)) {
        pending.delete(key)
        batch.push(record)
      }
    }
    if (!batch.length) return
    notices.push({
      wake: batch.some(record => record.wake), dedupeKey: boardEventKey(batch[0].key), keys: batch.map(record => record.key),
      // As core's assembleWake: each member sees the message's board members (the mixed presentation, 2026-12-15).
      text: batch.flatMap(record => source.present(record, batch)).map(part => part.text).join('\n'),
    })
    for (const record of batch) void source.settle(record, 'admitted')
  }
  const manager = { async enqueueWake(input) {
    attempts.push(input)
    if (refuse(attempts.length)) throw Object.assign(new Error(FAILURE.message), { code: FAILURE.code })
    for (const event of [input].flat()) {
      if (accepted.has(event.key)) continue
      accepted.add(event.key)
      // As core's queue: the time a record was added (its unprocessed age starts there), when the fixture has a clock.
      pending.set(event.key, { ...event, seq: ++seq, ...(now ? { timeMs: now() } : {}) })
    }
    queueMicrotask(drain)
  } }
  // The manager publishes each session end once, even across board rebindings.
  const ends = new Map()
  function end(key) {
    if (key == null || ends.has(key)) return
    ends.set(key, ends.size + 1)
    return completed(ends.get(key))
  }
  async function enqueueForTask(taskId, input) {
    const events = structuredClone([input].flat())
    laneCalls.push({ taskId, events })
    const sessionId = taskSessionOf(taskId)
    if (!sessionId) throw Object.assign(new Error('wake-invalid'), { code: 'wake-invalid' })
    for (const event of events) {
      if (laneRecords.some((record) => record.delivery.taskId === taskId && record.key === event.key)) continue
      laneRecords.push({ ...event, seq: ++seq, target: { kind: 'task', sessionId }, delivery: { taskId, generation: taskGenerationOf(taskId) } })
    }
  }
  return {
    manager, end, changed(current) { source = current; drain() },
    enqueueForTask, laneCalls, laneRecords,
    laneOf: (taskId) => laneRecords.filter((record) => record.delivery.taskId === taskId),
    present: (record) => (source ? source.present(record, [record]).map((part) => part.text).join('\n') : ''),
    isCurrent: (record) => source?.isCurrent(record) ?? false,
    isObsolete: (record) => source?.isObsolete(record) ?? false,
    settle: async (record, outcome) => { await source?.settle(record, outcome); drain() },
  }
}


/** Test data: the kinds a fixture's tasks are created as (an armed watching task; work in_progress). */
export const FIXTURE_KIND = Object.freeze({ watching: 'watching', work: 'work' })
/**
 * An armed watching task. Updated, A01 (create the watching task before its trigger): taskboard_write_watch_hook no
 * longer creates tasks, so the card (`task`: title, note?, procedure?) is created unarmed by addTasks (taskboard_add's
 * commit, kind and status watching). Updated, A02: only the card's own task Session may arm it, so the arm with the
 * saved `hook` (`sourceTaskId`: a taskDone source) is seeded in the document (../watch-seed.mjs); the card stays
 * unbound. `maxOpen`: addTasks' open-task cap (omitted: its default). Answers {doc, task} (the armed card), or the
 * refusal {ok: false, …} the add answered; an arm the board refuses throws.
 */
export function addArmedWatching(doc, task, hook, at, newId, { sourceTaskId, maxOpen } = {}) {
  const added = seedLegacyWatching(doc, { ...WORK_BRIEF, ...task }, { at, newId, ...(maxOpen === undefined ? {} : { maxOpen }) })
  const armed = seedArm(added.doc, added.task.id, { hookId: hook.id, sourceTaskId }, { at, newId })
  return { doc: armed.doc, task: armed.task }
}
/**
 * One task per title, as `kind`: an armed watching task (addArmedWatching with `hook`), or work created in_progress
 * (v4: there is no todo). Answers {doc, ids}.
 */
function seedTasks(doc, titles, kind, hook, at, newId) {
  if (kind === FIXTURE_KIND.work) {
    const added = addTasks(doc, { tasks: titles.map((title) => ({ ...WORK_BRIEF, title, status: 'in_progress' })) }, at, newId)
    return { doc: added.doc, ids: added.created.map(({ id }) => id) }
  }
  const ids = []
  for (const title of titles) {
    const armed = addArmedWatching(doc, { title }, hook, at, newId)
    doc = armed.doc
    ids.push(armed.task.id)
  }
  return { doc, ids }
}
/**
 * A board of `titles` and one saved poll watch. Updated, Task Board v4: each title is a watching task armed with that
 * watch at START (`kind` 'work': an in_progress work task instead); `run(attempt)` answers each poll; `deliverable()` stands for
 * "Fishball reads idle and is not paused"; `refuse(attempt)` (1-based over every notify call) makes core reject that
 * call (a transient failure; default none); `onCommit(doc)` sees each committed board. `notices` are the calls core
 * accepted, `attempts` every call. `settled()` (wake-unified): the shared idle wake's quiet(), default true (see
 * boardScheduler). Answers the fixture's handles.
 */
export function schedulerFixture(t, { titles = ['Watchable task'], kind = FIXTURE_KIND.watching, run, deliverable = () => true, settled = () => true, refuse = () => false, onCommit } = {}) {
  const newId = ids()
  const saved = saveWatch(emptyDoc(), WATCH, { at: START, newId })
  const seeded = seedTasks(saved.doc, titles, kind, saved.hook, START, newId)
  const store = memoryStore(seeded.doc, onCommit)
  const taskIds = seeded.ids
  const calls = []
  const notices = []
  const attempts = []
  let at = START
  const host = wakeHost(notices, { attempts, refuse, deliverable, settled, now: () => at, taskSessionOf: (taskId) => store.read().tasks.find((task) => task.id === taskId)?.taskSessionId })
  const makeScheduler = () => {
    const made = createScheduler({
      store,
      now: () => at,
      newId,
      stateOf: () => 'idle',
      ...host,
      logger: { warn: () => {} },
      runPoll: ({ armId, script, signal }) => {
        calls.push({ armId, script, signal })
        return run(calls.length)
      },
    })
    t.after(() => made.dispose())
    return made
  }
  let scheduler = makeScheduler()
  const read = (id = taskIds[0]) => store.read().tasks.find((task) => task.id === id)
  /**
   * Fishball's manual change of `id` to `status` (`extra` adds members, e.g. a block). Watching re-arms the saved
   * watch; updated, A02: only the card's own task Session may arm it, so that re-arm is seeded (../watch-seed.mjs).
   * (updated, FIX-WAKELOOP) status undefined: a change of `extra` alone (e.g. a note edit, a turn that handled it).
   */
  const update = async (status, id = taskIds[0], extra = {}) => {
    await store.change((doc) => (status === FIXTURE_KIND.watching
      ? seedArm(doc, id, { hookId: saved.hook.id }, { at, newId })
      : updateTask(doc, { id, ...(status === undefined ? {} : { status }), ...extra }, at, () => [], { newId })))
    return read(id)
  }
  async function evaluate(stop) {
    await scheduler.evaluate(host.end(stop))
    // The public evaluate call does not await shell work. Yield once to let already settled fakes
    // reach their continuation, then drain the board's serialized maintenance and notification queue.
    await setImmediate()
    await scheduler.evaluate()
  }
  return {
    taskIds, calls, notices, attempts, read, update, evaluate,
    /** A04: bind taskId to its own task Session in the stored board (a precondition). */
    async bind(taskId, sessionId) {
      await store.change((doc) => ({ doc: { ...doc, tasks: doc.tasks.map((task) => (task.id === taskId ? { ...task, taskSessionId: sessionId } : task)) } }))
    },
    laneOf: host.laneOf, laneCalls: host.laneCalls, present: host.present, isCurrent: host.isCurrent, isObsolete: host.isObsolete, settle: host.settle,
    /** One evaluation of a settled stop as the host makes it, with no draining re-evaluation (cf. `evaluate`). */
    evaluateOnce: (stop) => scheduler.evaluate(host.end(stop)),
    /** The stored board, including facts awaiting queue acceptance. */
    doc: () => store.read(),
    /** The scheduler's hold of one task (a close holds its task); answers the release. */
    hold: (id) => scheduler.hold(id),
    /** v4: re-arms the watching task `id` with the saved watch (a new arm; it was created armed at START). */
    arm: (id) => update('watching', id),
    advance: (timeMs) => { at += timeMs },
    now: () => at,
    restart: () => { scheduler.dispose(); scheduler = makeScheduler() },
    dispose: () => scheduler.dispose(),
  }
}
