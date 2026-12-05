/** A saved definition is immutable; each task arm has its own ID and one consumption. */
import { LIMITS } from './constants/persistence.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { extraKey, invalid, isRecord, refusal, taskText } from './input.js'
import { revisedTask } from './revision.js'
import { explicitInstant } from './time-zone.js'
import { withTasks } from './tasks.js'

export const WATCH_KIND = Object.freeze({ timer: 'timer', time: 'time', taskDone: 'taskDone', poll: 'poll' })
export const POLL = Object.freeze({ minIntervalMs: 60_000, maxIntervalMs: 86_400_000, maxScriptBytes: 16_384, attemptPrefix: 'wp_' })
export const WATCH_STATE = Object.freeze({ armed: 'armed', fired: 'fired' })
const FIELD = Object.freeze({
  output: 'hook', arm: 'watch', hookId: 'watch.hookId', taskId: 'watch.taskId', hooks: 'watchHooks',
  delay: 'hook.delayMs', at: 'hook.at', title: 'hook.title', script: 'hook.script', interval: 'hook.intervalMs',
})
const WATCH = Object.freeze({
  hookPrefix: 'wh_', armPrefix: 'wa_', noticePrefix: 'watch:', limit: LIMITS.tasks,
  fields: Object.freeze({
    [WATCH_KIND.timer]: ['title', 'kind', 'delayMs'],
    [WATCH_KIND.time]: ['title', 'kind', 'at'],
    [WATCH_KIND.taskDone]: ['title', 'kind'],
    [WATCH_KIND.poll]: ['title', 'kind', 'intervalMs', 'script'],
  }),
  arm: Object.freeze(['hookId', 'taskId']),
  notice: (task, watch, evidence) =>
    `Task board: watch ${JSON.stringify(watch.title)} fired for task ${task.id} ${JSON.stringify(task.title)}: ${evidence}.`,
  timerEvidence: 'the timer reached its deadline',
  doneEvidence: (id) => `task ${id} was marked done`,
  pollEvidence: 'the script check matched',
})

export const savedWatches = (doc) => doc.watchHooks ?? []
export const armedWatch = (task) => task.status === STATUS.watching && task.watch?.state === WATCH_STATE.armed ? task.watch : undefined
/** Fences notices superseded by another arm or an intervening status change. */
export const watchNoticeCurrent = (item, task) => !item.watchId || (task.status === STATUS.inProgress && task.watch?.id === item.watchId)

export const validPollScript = (script) => typeof script === 'string' && script.trim() !== ''
  && !script.includes('\0') && Buffer.byteLength(script) <= POLL.maxScriptBytes
const validPollInterval = (ms) => Number.isSafeInteger(ms) && ms >= POLL.minIntervalMs && ms <= POLL.maxIntervalMs
export const publicWatch = ({ script: _script, ...definition }) => definition

/** Persist source as data; only the normal DSH tool executor may run it. */
export function saveWatch(doc, output, { at, newId }) {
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
  const previous = savedWatches(doc)
  if (previous.length >= WATCH.limit) throw refusal(CODE.limitReached, FIELD.hooks)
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
    if (!source || source.id === task.id || source.status === STATUS.done) invalid(FIELD.taskId)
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

function fire(task, watch, now, evidence) {
  const text = WATCH.notice(task, watch, evidence)
  const notice = { noticeId: WATCH.noticePrefix + watch.id, taskIds: [task.id], watchId: watch.id, text, owner: true, wake: true }
  return { notice, task: revisedTask(task, { status: STATUS.inProgress, watch: { ...watch, state: WATCH_STATE.fired, firedAt: now } }, now) }
}

const setPoll = (doc, task, watch) => ({ ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), { ...task, watch }) })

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
  const index = doc.tasks.indexOf(task)
  if (!matched) return setPoll(doc, task, { ...watch, dueAt: now + hook.intervalMs })
  const fired = fire(task, watch, now, WATCH.pollEvidence)
  const changed = withTasks(doc, doc.tasks.with(index, fired.task), { at: now })
  return { ...changed, outbox: [...doc.outbox, fired.notice] }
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
  return { doc: { ...next, outbox: [...next.outbox, ...notices] }, nextAt }
}
