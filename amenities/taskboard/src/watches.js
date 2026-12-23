/** A saved definition is immutable; each task arm has its own ID and one consumption. */
import { LIMITS } from './constants/persistence.js'
import { FACT_RECIPIENT } from './constants/scheduling.js'
import { TOOL } from './constants/host.js'
import { isWatching, STATUS, WATCH_STATE } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { explicitInstant, extraKey, invalid, isRecord, nonblank, refusal, revisedTask, taskText } from './input.js'
import { factAddress, hasTaskSession, withNotice, withTask, withTasks } from './tasks.js'
import { opened, rearmed } from './procedures.js'
import { DEFAULT_LIMITS } from './limits.js'
import { isScheduledWatch, watchReplied } from './watch/classification.js'

export const WATCH_KIND = Object.freeze({ timer: 'timer', time: 'time', taskDone: 'taskDone', poll: 'poll' })
export const POLL = Object.freeze({ minIntervalMs: 60_000, maxIntervalMs: 86_400_000, maxScriptBytes: 16_384, attemptPrefix: 'wp_' })
export { WATCH_STATE, isScheduledWatch, watchReplied }
const FIELD = Object.freeze({
  output: 'hook', kind: 'hook.kind', arm: 'watch', hookId: 'watch.hookId', taskId: 'watch.taskId', hooks: 'watchHooks',
  delay: 'hook.delayMs', at: 'hook.at', title: 'hook.title', script: 'hook.script', interval: 'hook.intervalMs',
})
const WATCH = Object.freeze({
  hookPrefix: 'wh_', armPrefix: 'wa_', noticePrefix: 'watch:',
  fields: Object.freeze({
    [WATCH_KIND.timer]: ['title', 'kind', 'delayMs'],
    [WATCH_KIND.time]: ['title', 'kind', 'at'],
    [WATCH_KIND.taskDone]: ['title', 'kind'],
    [WATCH_KIND.poll]: ['title', 'kind', 'intervalMs', 'script'],
  }),
  arm: Object.freeze(['hookId', 'taskId']),
  // The arm's fact covers this edge; there is no second task nudge to supply the reaction.
  notice: (task, watch, evidence, led) =>
    `Task board: watch ${JSON.stringify(watch.title)} fired for watching task ${task.id} ${JSON.stringify(task.title)} (${watch.kind}): ${evidence}.`
    + (task.note ? ` Reaction (quoted): ${JSON.stringify(task.note)}` : ' React as its title says.')
    + (led ? ` Check the external state yourself, carry out the reaction, then re-arm with ${TOOL.watchOwn}.`
      : ` This task has no task session yet: start it with ${TOOL.task} {action: "start", taskId}; that session checks the external state, carries out the reaction and re-arms.`),
  timerEvidence: 'the timer reached its deadline',
  doneEvidence: (id) => `task ${id} was marked done`,
  pollEvidence: 'the script check matched',
})

export const savedWatches = (doc) => doc.watchHooks ?? []
/** An open watching task's live arm (only a watching task is ever armed, Task Board v4). */
export const armedWatch = (task) => isWatching(task) && !isScheduledWatch(task) && task.status === STATUS.watching && task.watch?.state === WATCH_STATE.armed ? task.watch : undefined
/** An open watching task whose watch fired, or that has no arm (new, A01, or reopened): it waits for its own task session to arm or re-arm it (or the owner/board to drop it). */
export const unarmedWatching = (task) => isWatching(task) && !isScheduledWatch(task) && task.status === STATUS.watching && armedWatch(task) === undefined
export const firedWatch = (task) => (unarmedWatching(task) && task.watch?.state === WATCH_STATE.fired ? task.watch : undefined)
/** Notice id of `task`'s current fired watch arm; undefined unless the watch fired and awaits its reaction. */
export const firedWatchNotice = (task) => {
  const watch = firedWatch(task)
  return watch === undefined ? undefined : WATCH.noticePrefix + watch.id
}
/** Fences notices superseded by another arm or an intervening status change. */
export const watchNoticeCurrent = (item, task) => !item.watchId || firedWatch(task)?.id === item.watchId
export const validPollScript = (script) => typeof script === 'string' && script.trim() !== ''
  && !script.includes('\0') && Buffer.byteLength(script) <= POLL.maxScriptBytes
const validPollInterval = (ms) => Number.isSafeInteger(ms) && ms >= POLL.minIntervalMs && ms <= POLL.maxIntervalMs
export const publicWatch = ({ script: _script, ...definition }) => definition

/**
 * The hook kinds a watching task's own Session may arm itself with (split task A02): a delay or an instant, the time
 * triggers A02's acceptance asks for. A poll is a check the host runs on the task's behalf, which the owner ruled out
 * (DESIGN §41.3 "External monitoring": the task checks external state itself). A taskDone hook (another card's
 * completion) is left out only because no requirement asks a task for it yet; offering it is the owner's call.
 */
export const OWN_WATCH_KINDS = Object.freeze([WATCH_KIND.timer, WATCH_KIND.time])

/** A task's own definition (A02) of another kind than OWN_WATCH_KINDS is refused on `hook.kind`; saveWatch checks the rest. */
export function checkOwnWatch(output) {
  if (isRecord(output) && !OWN_WATCH_KINDS.includes(output.kind)) invalid(FIELD.kind)
}

/**
 * Who may arm a watching task (split task A02, the owner: neither main nor a temporary subagent sets it on the task's
 * behalf): only the task Session its card is bound to (`taskSessionId`). `author` is the calling Agent's id taken
 * from the tool's execution, never an argument, so neither a task id nor a saved hook id authorises an arm. Main is
 * never a card's task Session, so every arm main or its watch-writing subagent asks for is refused, before its work
 * starts. The write that arms checks it again (board.js updateTask), against the card as it is then, so a binding that
 * changed while the call waited refuses the arm; for taskboard_watch_own that in-write check is the only one beyond
 * core's guard of the caller's binding (S02) and the task entry's guard of its setup (task-entries.js).
 */
export function checkWatchAuthor(task, author) {
  if (!nonblank(author) || task.taskSessionId !== author) throw refusal(CODE.taskNotOwned)
}

/** Hook IDs a task's watch (armed, or fired and still shown on its in_progress task) names: never pruned. */
const hooksInUse = (doc) => new Set(doc.tasks.map((task) => task.watch?.hookId).filter((id) => id !== undefined))

/**
 * The saved list with room for one more under `maxHooks` (config.js): the oldest definitions (list
 * order is save order) that no task's watch names are removed, as many as needed; when too few can go,
 * nothing is removed and the save is refused (review 2026-12-08 F1).
 */
function withRoomForHook(doc, maxHooks) {
  const hooks = savedWatches(doc)
  const excess = hooks.length + 1 - maxHooks
  if (excess <= 0) return hooks
  const used = hooksInUse(doc)
  const pruned = new Set(hooks.filter(({ id }) => !used.has(id)).slice(0, excess))
  if (pruned.size < excess) throw refusal(CODE.limitReached, FIELD.hooks)
  return hooks.filter((hook) => !pruned.has(hook))
}

/** Persist source as data; only the normal DSH tool executor may run it. `maxHooks`: the saved-hook cap. */
export function saveWatch(doc, output, { at, newId, maxHooks = DEFAULT_LIMITS.watchHooks }) {
  if (!isRecord(output) || typeof output.kind !== 'string' || !Object.hasOwn(WATCH.fields, output.kind)
      || extraKey(output, WATCH.fields[output.kind])) invalid(FIELD.output)
  const title = taskText(output.title, LIMITS.titleChars, FIELD.title)
  const { kind } = output
  let parameters
  if (kind === WATCH_KIND.timer) {
    if (!Number.isSafeInteger(output.delayMs) || output.delayMs <= 0 || !Number.isFinite(explicitInstant(at + output.delayMs))) invalid(FIELD.delay)
    parameters = { delayMs: output.delayMs }
  } else if (kind === WATCH_KIND.time) {
    const dueAt = explicitInstant(output.at)
    if (!Number.isFinite(dueAt) || dueAt <= at) invalid(FIELD.at)
    parameters = { at: dueAt }
  } else if (kind === WATCH_KIND.poll) {
    if (!validPollInterval(output.intervalMs)) invalid(FIELD.interval)
    if (!validPollScript(output.script)) invalid(FIELD.script)
    parameters = { intervalMs: output.intervalMs, script: output.script }
  }
  const previous = withRoomForHook(doc, maxHooks)
  const hook = { id: newId(WATCH.hookPrefix), title, kind, ...parameters }
  return { doc: { ...doc, watchHooks: [...previous, hook] }, hook }
}

/** Each arm keeps the evaluated deadline or the selected task, never the original model request. */
export function armWatch(doc, task, input, { at, newId }) {
  if (!isRecord(input) || extraKey(input, WATCH.arm) || typeof input.hookId !== 'string') invalid(FIELD.arm)
  const hook = savedWatches(doc).find(({ id }) => id === input.hookId)
  if (hook === undefined) throw refusal(CODE.notFound, FIELD.hookId)
  let selected
  if (hook.kind === WATCH_KIND.taskDone) {
    const source = doc.tasks.find(({ id }) => id === input.taskId)
    // A watching task is never done, so it can never be a taskDone source.
    if (!source || source.id === task.id || source.status === STATUS.done || isWatching(source)) invalid(FIELD.taskId)
    selected = { taskId: source.id }
  } else {
    if (Object.hasOwn(input, 'taskId')) invalid(FIELD.taskId)
    const delay = hook.kind === WATCH_KIND.poll ? hook.intervalMs : hook.delayMs
    const dueAt = hook.kind === WATCH_KIND.time ? hook.at : explicitInstant(at + delay)
    if (!Number.isFinite(dueAt) || dueAt <= at) invalid(FIELD.hookId)
    selected = { dueAt }
  }
  return { id: newId(WATCH.armPrefix), hookId: hook.id, title: hook.title, kind: hook.kind, state: WATCH_STATE.armed, armedAt: at, ...selected }
}

/** Record actual Done edges before the writer publishes them: a quick Reopen cannot erase one. */
export function recordWatchEvents(doc, before, at) {
  const completed = new Set(doc.tasks.filter(({ id, status }) => status === STATUS.done && before.has(id) && before.get(id).status !== status).map(({ id }) => id))
  if (completed.size === 0) return doc
  let changed = false
  const tasks = doc.tasks.map((task) => {
    const watch = armedWatch(task)
    if (watch?.kind !== WATCH_KIND.taskDone || watch.observedAt !== undefined || !completed.has(watch.taskId)) return task
    changed = true
    return revisedTask(task, { watch: { ...watch, observedAt: at } }, at)
  })
  return changed ? { ...doc, tasks } : doc
}

/** An exact arm remains eligible only while its task is watching and nothing has held it. */
export function nextPoll(doc, held, armId) {
  if (doc.paused) return undefined
  let next
  for (const task of doc.tasks) {
    const watch = armedWatch(task)
    if (watch?.kind === WATCH_KIND.poll && (armId === undefined || armId === watch.id) && Number.isFinite(watch.dueAt)
        && !held.has(task.id) && (!next || watch.dueAt < next.watch.dueAt)) {
      const hook = savedWatches(doc).find(({ id }) => id === watch.hookId)
      if (hook?.kind === WATCH_KIND.poll && validPollInterval(hook.intervalMs) && validPollScript(hook.script)) {
        next = { task, watch, hook }
      }
    }
  }
  return next
}

const fireNotice = (task, watch, evidence) => ({
  noticeId: WATCH.noticePrefix + watch.id, taskIds: [task.id], watchId: watch.id, wake: true,
  text: WATCH.notice(task, watch, evidence, hasTaskSession(task)), ...factAddress(task),
})
/**
 * `doc` with every fire notice still waiting here for a task session its task does not have addressed to the manager: a
 * release that addressed them to the session alone could never deliver them.
 */
export function readdressFires(doc) {
  const stuck = Object.values(doc.facts ?? {}).filter(({ watchId, recipient }) => watchId !== undefined && recipient === FACT_RECIPIENT.task)
  return stuck.reduce((next, { noticeId, watchId }) => {
    const task = next.tasks.find((item) => firedWatch(item)?.id === watchId)
    if (task === undefined || hasTaskSession(task)) return next
    const { [noticeId]: _stuck, ...facts } = next.facts
    return withNotice({ ...next, facts }, fireNotice(task, task.watch, task.watch.evidence))
  }, doc)
}

/**
 * A fire keeps the task watching (the owner, 2026-12-09): its arm records when and why it fired (the wake quotes
 * `evidence`), and its procedure, the reaction, opens. A reaction finished after the re-arm (done, skipped or approved
 * while it was still in flight then) is reset here as a re-arm resets it, so this fire opens its next run; one still
 * in flight continues (review 2026-12-12). Like the re-arm's reset, this pure scheduler write stops no session: a
 * rework binding (no step) attached after the reaction finished stays bound until it is detached or the task closes.
 *
 * The fire fact is addressed to the card's own task Session (split task A04), or, while it has none (a watch armed before
 * tasks had sessions), to its manager, who starts one (factAddress; owner, 2026-12-23). The
 * projection's watchNoticeCurrent rule rejects it before handoff once the watch was re-armed or the card closed.
 * The text carries the trigger reason and the card's reaction/response requirement (its note).
 */
function fire(task, watch, now, evidence) {
  const notice = fireNotice(task, watch, evidence)
  const procedure = task.procedure && opened(rearmed(task.procedure))
  return { notice, task: revisedTask(task, { watch: { ...watch, state: WATCH_STATE.fired, firedAt: now, evidence }, ...(procedure ? { procedure } : {}) }, now) }
}

const setPoll = (doc, task, watch) => withTask(doc, task, { ...task, watch })

/** Reserve cadence before dispatch so a crash or cancelled attempt cannot replay immediately. */
export function reservePoll(doc, { armId, held, now, attemptId }) {
  const poll = nextPoll(doc, held, armId)
  if (!poll || poll.watch.dueAt > now) return {}
  const { task, watch, hook } = poll
  return { doc: setPoll(doc, task, { ...watch, dueAt: now + hook.intervalMs, attemptId }), script: hook.script }
}

/** Failed or unmatched reads only advance that same arm's deadline, without editing the task version. */
export function completePoll(doc, { armId, attemptId, held, now, matched }) {
  const current = nextPoll(doc, held, armId)
  if (!current || current.watch.attemptId !== attemptId) return doc
  const { task, watch: { attemptId: _attemptId, ...watch }, hook } = current
  if (!matched) return setPoll(doc, task, { ...watch, dueAt: now + hook.intervalMs })
  const fired = fire(task, watch, now, WATCH.pollEvidence)
  return withNotice(withTasks(doc, withTask(doc, task, fired.task).tasks, { at: now }), fired.notice)
}

/** Built-in watches share the scheduler's writer and deadline; they need no execution. */
export function resolveWatches(doc, { now, held = new Set() }) {
  let nextAt
  const notices = []
  const tasks = doc.tasks.map((task) => {
    const watch = armedWatch(task)
    if (!watch || watch.kind === WATCH_KIND.poll || held.has(task.id)) return task
    const timer = watch.kind !== WATCH_KIND.taskDone
    if (timer && watch.dueAt > now) nextAt = Math.min(nextAt ?? watch.dueAt, watch.dueAt)
    if (timer ? !(watch.dueAt <= now) : watch.observedAt === undefined) return task
    const fired = fire(task, watch, now, timer ? WATCH.timerEvidence : WATCH.doneEvidence(watch.taskId))
    notices.push(fired.notice)
    return fired.task
  })
  if (notices.length === 0) return { doc, nextAt }
  const next = withTasks(doc, tasks, { at: now })
  return { doc: notices.reduce(withNotice, next), nextAt }
}
