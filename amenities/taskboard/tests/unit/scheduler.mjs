/**
 * The scheduler seam (src/scheduler.js createScheduler) over an in-memory store, with an injected clock: the lead's
 * seam of the poll-watch rows (createScheduler({store, stateOf, deliverable, notify, now, newId, logger, runPoll}),
 * evaluate(stopKey?): a key names one settled Fishball turn end whose reason is "completed"; no key re-evaluates
 * against the last one). Shared by poll-watch.test.mjs and wake-persist.test.mjs. Test data and harness only.
 */
import { setImmediate } from 'node:timers/promises'
import { addTasks, updateTask } from '../../src/board.js'
import { createScheduler } from '../../src/scheduler.js'
import { emptyDoc } from '../../src/store.js'
import { saveWatch } from '../../src/watches.js'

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

export function ids() {
  let count = 0
  return (prefix) => prefix + ++count
}

/** `onCommit(doc)`: the test's view of each committed document (e.g. Fishball turning busy right after a write). */
function memoryStore(initial, onCommit) {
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

/**
 * A board of `titles` (todo) and one saved poll watch; `run(attempt)` answers each poll; `deliverable()` stands for
 * "Fishball reads idle and is not paused"; `refuse(attempt)` (1-based over every notify call) makes core reject that
 * call (a transient failure; default none); `onCommit(doc)` sees each committed board. `notices` are the calls core
 * accepted, `attempts` every call. Answers the fixture's handles.
 */
export function schedulerFixture(t, { titles = ['Watchable task'], run, deliverable = () => true, refuse = () => false, onCommit } = {}) {
  const newId = ids()
  const saved = saveWatch(emptyDoc(), WATCH, { at: START, newId })
  const added = addTasks(saved.doc, { tasks: titles.map((title) => ({ title })) }, START, newId)
  const store = memoryStore(added.doc, onCommit)
  const taskIds = added.created.map(({ id }) => id)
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
  /** Fishball's manual change of `id` to `status` (`extra` adds members, e.g. a block); arms the saved watch for watching. */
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
    arm: (id) => update('watching', id),
    advance: (timeMs) => { at += timeMs },
    now: () => at,
    restart: () => { scheduler.dispose(); scheduler = makeScheduler() },
    dispose: () => scheduler.dispose(),
  }
}
