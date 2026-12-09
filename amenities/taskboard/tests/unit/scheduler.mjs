/**
 * The scheduler seam (src/scheduler.js createScheduler) over an in-memory store with an injected clock; evaluate(stopKey?)
 * names one settled Fishball turn end (no key re-evaluates against the last one). Shared by poll-watch and wake-persist.
 */
import { setImmediate } from 'node:timers/promises'
import { addTasks, armWatchingTask, updateTask } from '../../src/board.js'
import { createScheduler } from '../../src/scheduler.js'
import { emptyDoc } from '../../src/store.js'
import { saveWatch } from '../../src/watches.js'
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
  let scheduler
  const make = () => {
    scheduler = createScheduler({
      store, now: () => at, newId, stateOf: (binding) => states[binding.sessionId] ?? SESSION_STATE.idle,
      deliverable: () => true, settled, notify: async (notice) => { notices.push(notice); return { ok: true } }, logger: { warn: () => {} }, runPoll,
    })
  }
  make()
  t.after(() => scheduler.dispose())
  return {
    store, notices, states,
    now: () => at,
    advance: (ms) => { at += ms; t.mock.timers.tick(ms) },
    async evaluate(stop) { await scheduler.evaluate(stop); await setImmediate(); await scheduler.evaluate() },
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
  let tail = Promise.resolve()
  return {
    read: () => doc,
    canWrite: () => true,
    change(fn) {
      const update = tail.then(async () => {
        const before = doc
        const { doc: after = before, ...result } = await fn(before)
        doc = after
        onCommit?.(after)
        return { before, after, result }
      })
      tail = update.catch(() => {})
      return update
    },
  }
}

/** Test data: the kinds a fixture's tasks are created as (v4: a watching task is created armed; work in_progress). */
export const FIXTURE_KIND = Object.freeze({ watching: 'watching', work: 'work' })
/**
 * One task per title, as `kind`: a watching task armed with `hook` (taskboard_write_watch_hook's commit,
 * armWatchingTask), or work created in_progress (v4: there is no todo). Answers {doc, ids}.
 */
function seedTasks(doc, titles, kind, hook, at, newId) {
  if (kind === FIXTURE_KIND.work) {
    const added = addTasks(doc, { tasks: titles.map((title) => ({ title, status: 'in_progress' })) }, at, newId)
    return { doc: added.doc, ids: added.created.map(({ id }) => id) }
  }
  const ids = []
  for (const title of titles) {
    const armed = armWatchingTask(doc, { task: { title } }, hook, at, newId)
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
  const makeScheduler = () => {
    const made = createScheduler({
      store,
      now: () => at,
      newId,
      stateOf: () => 'idle',
      deliverable,
      settled,
      notify: async (notice) => {
        attempts.push(notice)
        if (refuse(attempts.length)) throw Object.assign(new Error(FAILURE.message), { code: FAILURE.code })
        notices.push(notice)
        return { ok: true }
      },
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
  /** Fishball's manual change of `id` to `status` (`extra` adds members, e.g. a block); watching re-arms the saved watch. */
  const update = async (status, id = taskIds[0], extra = {}) => {
    await store.change((doc) => updateTask(doc, {
      id, status, ...(status === 'watching' && { watch: { hookId: saved.hook.id } }), ...extra,
    }, at, () => [], { newId }))
    return read(id)
  }
  async function evaluate(stop) {
    await scheduler.evaluate(stop)
    // The public evaluate call does not await shell work. Yield once to let already settled fakes
    // reach their continuation, then drain the board's serialized maintenance and notification queue.
    await setImmediate()
    await scheduler.evaluate()
  }
  return {
    taskIds, calls, notices, attempts, read, update, evaluate,
    /** One evaluation of a settled stop as the host makes it, with no draining re-evaluation (cf. `evaluate`). */
    evaluateOnce: (stop) => scheduler.evaluate(stop),
    /** The stored board (C §2: its `outbox` holds reserved notices until core accepts them). */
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
