/**
 * Task Board v4 oracle values and the unit harness of the v4-*.test.mjs rows. Sources: the approved design
 * docs/design/taskboard-v4/README.md ("Owner's final answers (2026-12-09)" and "Decisions taken in the build" win over
 * the rest) and the lead's precise requirements of 2026-12-09 (LEAD below). Test data is marked as such.
 *
 * The harness drives the board's own services over its real store (src/store.js openStore: the strict v4 reader and
 * the commit's own derivations) on an in-memory storage domain, with an injected clock:
 * src/service.js (taskboard_add, update, the watch hook commit, the owner's Send back and Reopen), src/scheduler.js
 * (fires, hooks, wakes) and src/tasks.js attach (a verified attach, as the attach tool commits it).
 */
import assert from 'node:assert/strict'
import { withBrief } from './work-brief.mjs'
import { setImmediate } from 'node:timers/promises'
import { createScheduler } from '../src/scheduler.js'
import { createService } from '../src/service.js'
import { emptyDoc, openStore } from '../src/store.js'
import { saveWatch } from '../src/watches.js'
import { seedArm, seedLegacyWatching } from './watch-seed.mjs'
import { refusalValue } from '../src/input.js'
import { START, ids, completed, importFacts, wakeHost } from './unit/scheduler.mjs'
import { BOARD_WAKE, WATCH_WAKE } from './system/constants/wake.mjs'
import { archiveStandIn } from './l03/archive-standin.mjs'

export { START }
export const json = (value) => JSON.stringify(value)

/** README "v4 at a glance": the two kinds and their statuses. */
export const KIND = Object.freeze({ work: 'work', watching: 'watching' })
export const STATUS = Object.freeze({ inProgress: 'in_progress', blocked: 'blocked', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped', watching: 'watching' })
export const KIND_STATUSES = Object.freeze({
  work: Object.freeze([STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
  watching: Object.freeze([STATUS.watching, STATUS.dropped]),
})
/** Statuses v4 removed (README "The order"); every status name a request may carry. */
export const REMOVED = Object.freeze({ todo: 'todo' })
export const ALL_NAMES = Object.freeze([...new Set([...Object.values(STATUS), REMOVED.todo])])
/** LEAD: the manual tables per kind (same-status: blocked → blocked re-block, watching → watching re-arm with a watch). */
export const TABLE = Object.freeze({
  work: Object.freeze({
    in_progress: Object.freeze(['blocked', 'awaiting_review', 'done', 'dropped']),
    blocked: Object.freeze(['awaiting_review', 'done', 'dropped']),
    awaiting_review: Object.freeze(['dropped']),
    done: Object.freeze(['dropped']),
    dropped: Object.freeze(['done']),
  }),
  watching: Object.freeze({ watching: Object.freeze(['dropped']), dropped: Object.freeze([]) }),
})
export const INITIAL_ALLOWED = Object.freeze([STATUS.inProgress, STATUS.blocked])
export const CODE = Object.freeze({
  initialRequired: 'INITIAL_STATUS_REQUIRED', initialNotAllowed: 'INITIAL_STATUS_NOT_ALLOWED', taskKindWatching: 'TASK_KIND_WATCHING',
  notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED', inProgressViaRunning: 'IN_PROGRESS_VIA_RUNNING_SESSION',
  stillRunning: 'SESSIONS_STILL_RUNNING', waitingForOwner: 'SESSIONS_WAITING_FOR_OWNER', stateUnknown: 'SESSION_STATE_UNKNOWN',
  invalidInput: 'invalid-input', limitReached: 'limit-reached', notFound: 'not-found', watchNotWritten: 'WATCH_NOT_WRITTEN',
  /** A02 (the lead, 2026-12-19): only a watching card's own task Session may arm it; main's arming paths are refused. */
  taskNotOwned: 'task-not-owned',
  /** v3.2 codes v4 no longer has (LEAD: "START_VIA_ATTACH and INITIAL_STATUS_MUST_BE_TODO no longer exist"). */
  retired: Object.freeze(['START_VIA_ATTACH', 'INITIAL_STATUS_MUST_BE_TODO']),
})
export const SESSION_STATE = Object.freeze({ running: 'running', waiting: 'waiting', idle: 'idle', unknown: 'unknown' })
/** C §3.1 (unchanged by v4): the host's hold while a session waits on the owner. */
export const WAITING_FOR_OWNER = 'waiting_for_owner'
/** README §2.1, LEAD: the ID prefixes of a saved hook and of an arm. */
export const PREFIX = Object.freeze({ hook: 'wh_', arm: 'wa_', task: 't_' })
export const WATCH_STATE = Object.freeze({ armed: 'armed', fired: 'fired' })
/** LEAD: the fire's evidence by hook kind. */
export const EVIDENCE = Object.freeze({
  timer: 'the timer reached its deadline', done: (id) => 'task ' + id + ' was marked done', poll: 'the script check matched',
})
/** LEAD: the wake cause of a fire. */
export const WATCH_CAUSE = (armId) => 'watch:' + armId

/** LEAD and README "Fired wake": the exact pieces of the v4 wake entries. */
export const WAKE = Object.freeze({
  head: (id, title, status) => '- Task ' + id + ' ' + JSON.stringify(title) + ' (' + status,
  firedWhy: (hookTitle, hookKind) => 'Why: its watch ' + JSON.stringify(hookTitle) + ' (' + hookKind + ') fired ',
  evidence: (evidence) => ' ago: ' + evidence + '.',
  reaction: (note) => 'Your reaction when it fires (quoted): ' + JSON.stringify(note),
  noReaction: ' It has no reaction note: react as its title says.',
  reactNow: 'React now → start a new session with session_start or watchdog_session_start and its taskId and, on its procedure, its stepId (the start attaches it), or taskboard_attach an existing session not yet on the task, and brief it with the reaction.',
  reactWithSessions: (sessionIds) => 'React → prompt session ' + sessionIds,
  keepWatching: 'Reacted, keep watching → status "watching" with watch {hookId}',
  dropIt: 'No longer wanted → status "dropped".',
  /** Updated, A01 (the lead, 2026-12-19): a watching task without an arm is new (created unarmed by taskboard_add) or reopened. */
  unarmedWhy: 'it has no armed watch (it is new, or the owner reopened it).',
  unlockedByFire: 'the constraint you set was lifted',
  firedDependency: (id) => '(watching task ' + id + ' fired), but it is still blocked.',
  /** Updated, A01 (the lead, 2026-12-19): the watching task is created by taskboard_add. */
  mustWait: 'Must wait for an outside event → taskboard_add a watching task (kind and status "watching"), then status "blocked" with a "dependency" hook on it',
  migratedTodo: 'it was To do before Task Board v4 (no backlog status): start it, block it with a hook, or drop it; ',
  repeat: (k) => 'Task board: repeat ' + k + ' of the owner\'s instruction below',
  /** The owner's mixed presentation (2026-12-15): a fire whose task alone woke Fishball is its one sentence. */
  fireNotice: WATCH_WAKE.notice,
  /** The one heading of a turn that `n` tasks woke. */
  heading: BOARD_WAKE.heading,
  entries: (text) => {
    const out = []
    for (const line of String(text).split('\n')) {
      if (line.startsWith('- Task ')) out.push([line])
      else out.at(-1)?.push(line)
    }
    return out
  },
  /** The entries of task id (its head and the lines up to the next head), each joined. */
  entryOf: (text, id) => WAKE.entries(text).filter(([head]) => head.startsWith('- Task ' + id + ' ')).map((lines) => lines.join('\n')),
})

/** Test data: hook definitions a subagent might write (one per kind). */
export const HOOK_DEF = Object.freeze({
  timer: (title = 'fbtest timer', delayMs = 60_000) => ({ title, kind: 'timer', delayMs }),
  time: (title = 'fbtest time', at = START + 120_000) => ({ title, kind: 'time', at: new Date(at).toISOString() }),
  taskDone: (title = 'fbtest task done') => ({ title, kind: 'taskDone' }),
  poll: (title = 'fbtest poll', intervalMs = 60_000) => ({ title, kind: 'poll', intervalMs, script: 'printf \'%s\\n\' \'{"matched":true}\'' }),
})
/** Test data: an authored block per hook kind, a review payload and a procedure. */
export const FAR = '2099-01-01T00:00:00Z'
export const BLOCK = Object.freeze({
  time: (at = FAR) => ({ reason: 'fbtest wait', hook: { kind: 'time', at } }),
  dependency: (taskId) => ({ reason: 'fbtest after', hook: { kind: 'dependency', taskId } }),
  item: (item) => ({ reason: 'fbtest after item', hook: { kind: 'dependency', item } }),
  feedback: () => ({ reason: 'fbtest ask', hook: { kind: 'userFeedback', question: { question: 'fbtest go?' } } }),
})
export const REVIEW = Object.freeze({ whatToReview: 'fbtest result', howToVerify: 'fbtest compare' })
export const PROCEDURE = (names = [['A', 'B'], ['C']]) => ({ name: 'fbtest procedure', stages: names.map((steps) => ({ steps: steps.map((name) => ({ name })) })) })
/** Test data: the clock step before each stop (the board has no gap of its own: the wake idle trigger, 2026-12-10). */
export const TEST_INTERVAL_MS = 30_000
/** Test data: the one fake target sessions attach on. */
const TARGET = Object.freeze({ targetId: 't-fbtestv4aaaaaaaaaa', endpointEpoch: 'e-fbtestv4aaaaaaaaaa', name: 'fbtest-v4' })

/**
 * CORE C07 (contracts index.d.ts FishballInstance.taskCards): the bound core of these unit worlds. Its withdrawTask
 * answers {ok: true, taskId, cards: []}, so a whole-task close of a task with its own Session may proceed (C07 refuses
 * it board-unavailable without that answer); it offers no other member, as the null core these worlds had before.
 */
const WITHDRAWING_ARCHIVE = archiveStandIn()
/** L07 unit stand-in: the board-only reopen answers ok for the bound original pair (the unit world checks board commits). */
const WITHDRAWING_SESSIONS = Object.freeze({
  ...WITHDRAWING_ARCHIVE.taskSessions,
  async reopen(request) { return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId } },
})
export const WITHDRAWING_CORE = Object.freeze({
  taskCards: Object.freeze({ withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) }),
  taskSessions: WITHDRAWING_SESSIONS,
})
/** L03: the simulated archives recorded by WITHDRAWING_CORE's stand-in taskSessions.archive. */
export const WITHDRAWING_CORE_ARCHIVE = WITHDRAWING_ARCHIVE

/** A tool's answer: its value, or the refusal it returns instead of throwing. */
export async function answer(fn) {
  try { return await fn() } catch (error) { return refusalValue(error) }
}
/** A refusal {ok: false, code, field?} (field checked only when given). */
export function refused(out, code, field) {
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  assert.equal(out.code, code, 'code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, 'field: ' + json(out))
  return out
}
export const stepsOf = (task) => (task.procedure?.stages ?? []).flatMap((stage) => stage.steps)
export const stepNamed = (task, name) => stepsOf(task).find((step) => step.name === name)

/**
 * One board over an in-memory store with an injected clock: the service, the scheduler and Fishball's settled
 * stops. states maps a session id to its observed state (default idle); limits overrides the caps.
 */
/** The board's real store over an in-memory storage domain holding `doc` (test data); each commit passes the strict reader. */
export async function memoryBoardStore(doc = emptyDoc(), limits) {
  let value = doc
  const domain = { global: { get: () => value, set: async (next) => { value = next } }, close: () => {} }
  const ctx = { storage: { domain: { open: async () => domain } } }
  return openStore(ctx, { defineDomain: (spec) => spec, ...(limits ? { limits } : {}) })
}

export async function v4World(t, { limits = {}, states = {}, runPoll = async () => false, doc = emptyDoc() } = {}) {
  const newId = ids()
  const caps = Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500, ...limits })
  const store = await memoryBoardStore(doc, () => caps)
  const notices = []
  let at = START
  const host = wakeHost(notices, { now: () => at, taskSessionOf: (taskId) => store.read().tasks.find((task) => task.id === taskId)?.taskSessionId, taskGenerationOf: (taskId) => store.read().tasks.find((task) => task.id === taskId)?.generation ?? 1 })
  const stateOf = (binding) => states[binding.sessionId] ?? SESSION_STATE.idle
  await importFacts(store, stateOf, host.manager)
  const commits = []
  store.onChange((after) => commits.push(after))
  let stops = 0
  const scheduler = createScheduler({
    store, now: () => at, newId, stateOf, ...host, logger: { warn: () => {} }, runPoll,
  })
  t.after(() => scheduler.dispose())
  const sessions = {
    targets: () => [{ ...TARGET, state: 'connected' }], listed: () => [], refresh: async () => true,
    stateOf: () => SESSION_STATE.idle, memberTitle: () => 'fbtest worker', complete: () => true,
  }
  const service = createService({ store, sessions, stateOf, scheduler, instance: () => WITHDRAWING_CORE, model: { has: async () => false }, now: () => at, limits: () => caps, taskSessions: () => true })
  let sessionCount = 0
  const w = {
    store, service, scheduler, notices, states, newId, commits,
    now: () => at,
    advance: (ms) => { at += ms },
    doc: () => store.read(),
    task: (id) => store.read().tasks.find((task) => task.id === id),
    view: (id) => service.view({ taskIds: [id] }).tasks[0],
    /** One settled Fishball stop (a new stop key) TEST_INTERVAL_MS later, then the host's draining evaluation. */
    async stop() {
      at += TEST_INTERVAL_MS
      await scheduler.evaluate(completed(++stops))
      await setImmediate()
      await scheduler.evaluate()
      await setImmediate()
    },
    /** An evaluation with no new stop (an edge or a timer), ms later. */
    async tick(ms = 0) { at += ms; await scheduler.evaluate(); await setImmediate(); await scheduler.evaluate(); await setImmediate() },
    wakes: (from = 0) => notices.slice(from).filter((n) => n.wake === true),
    /** The wake texts from index from naming id. */
    wakesOf: (id, from = 0) => w.wakes(from).filter((n) => String(n.text).includes(id)).map((n) => String(n.text)),
    add: (tasks, project) => answer(() => service.add({ ...(project === undefined ? {} : { project }), tasks: tasks.map(withBrief) })),
    async addOne(title, extra = { status: STATUS.inProgress }) {
      const out = await w.add([{ title, ...extra }])
      assert.equal(out.ok, true, 'precondition: add ' + title + ': ' + json(out))
      // Publication and admission write asynchronously after the add commit.
      await setImmediate()
      return out.created[0].id
    },
    update: (args) => answer(() => service.update(args)),
    async ok(args) { const out = await w.update(args); assert.equal(out?.ok, true, 'update ' + json(args) + ': ' + json(out)); return out },
    /** A saved hook definition (taskboard_write_watch_hook with neither task nor taskId). */
    async saveHook(output) {
      const { result } = await store.change((d) => { const saved = saveWatch(d, output, { at, newId }); return { doc: saved.doc, hook: saved.hook } })
      return result.hook
    },
    /** taskboard_write_watch_hook once its subagent wrote output: the argument check, then the one commit. */
    writeWatch: (args, output) => answer(async () => { service.checkWatchHook(args); return service.saveWatchHook({ instruction: 'fbtest watch', ...args }, output, () => true) }),
    /**
     * An armed watching task. Updated, A01: taskboard_write_watch_hook no longer creates tasks, so the card (`task`:
     * note?, procedure?) is created unarmed by taskboard_add (kind and status watching). Updated, A02: only the card's
     * own task Session may arm it, so this fixture seeds the arm of `output` (extra.sourceTaskId: a taskDone source)
     * in the stored board (./watch-seed.mjs); the card stays unbound.
     */
    async watching(title, output = HOOK_DEF.timer(), task = {}, extra = {}) {
      const { task: card } = await w.legacyWatching(title, task)
      await w.seedArm(card.id, { output, ...extra })
      return card.id
    },
    /** Legacy watching fixture for tests of the existing armed engine (new watching cards are scheduled v2). */
    async legacyWatching(title, fields = {}) {
      const { result } = await store.change((d) => {
        const seeded = seedLegacyWatching(d, { ...fields, title }, { at, newId, maxOpen: caps.openTasks })
        return { doc: seeded.doc, task: seeded.task, created: seeded.created }
      })
      return result
    },
    /**
     * Updated, A02: the stored arm of the watching card `id` (./watch-seed.mjs): a new definition from `output`, or
     * the saved `hookId` (a re-arm main could do before A02); `sourceTaskId`: a taskDone source. Answers {hook, task}.
     */
    async seedArm(id, spec) {
      const { result } = await store.change((d) => { const seeded = seedArm(d, id, spec, { at, newId }); return { doc: seeded.doc, hook: seeded.hook, task: seeded.task } })
      return result
    },
    /** A04: bind taskId to its own task Session through the board's port (a precondition); answers the session id. */
    async bindTask(taskId, sessionId = 'session-fbtest-task-' + taskId) {
      const out = await w.service.taskPort.bindTaskSession({ taskId, taskSessionId: sessionId })
      assert.equal(out?.ok, true, 'precondition: bound ' + taskId + ' to its task Session: ' + json(out))
      return sessionId
    },
    /** taskboard_attach of a session on the fake target (the service verifies it is listed there). */
    attachTool: (taskId, { stepId, sessionId = 'session-fbtest-v4-' + ++sessionCount } = {}) => answer(() => service.attach({ taskId, sessionId, target: TARGET.targetId, ...(stepId === undefined ? {} : { stepId }) })),
    /** A successful attach of a new (or the given) session; answers the session id. */
    async attach(taskId, { stepId, sessionId = 'session-fbtest-v4-' + ++sessionCount, state } = {}) {
      if (state !== undefined) states[sessionId] = state
      const out = await w.attachTool(taskId, { stepId, sessionId })
      assert.equal(out?.ok, true, 'precondition: attach ' + sessionId + ' to ' + taskId + ': ' + json(out))
      await w.tick()
      return sessionId
    },
    /** The owner's Reopen at the current version, and Send back of the current review. */
    reopen: (taskId, instruction) => answer(() => service.reopen({ taskId, expectedVersion: store.read().tasks.find((x) => x.id === taskId).version, instruction })),
    sendBack: (taskId, feedback) => answer(() => service.sendBack({ taskId, reviewId: store.read().tasks.find((x) => x.id === taskId).review?.id, feedback })),
    async detachAll(taskId) {
      for (const b of store.read().bindings.filter((x) => x.taskId === taskId && x.endedAt === null)) await answer(() => service.detach({ taskId, bindingId: b.bindingId }))
      await w.tick()
    },
  }
  w.laneOf = host.laneOf
  w.laneCalls = host.laneCalls
  w.present = host.present
  w.isCurrent = host.isCurrent
  w.isObsolete = host.isObsolete
  w.settle = host.settle
  return w
}
