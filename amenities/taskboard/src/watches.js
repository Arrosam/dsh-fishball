/** A saved definition is immutable; each task arm has its own ID and one consumption. */
import { CODE, LIMITS, STATUS } from './constants.js'
import { extraKey, invalid, isRecord, refusal, revisedTask, taskText } from './board.js'
import { explicitInstant } from './time-zone.js'
import { withTasks } from './tasks.js'

export const WATCH_KIND = Object.freeze({ timer: 'timer', time: 'time', taskDone: 'taskDone' })
export const WATCH_STATE = Object.freeze({ armed: 'armed', fired: 'fired' })
const FIELD = Object.freeze({
  output: 'hook', arm: 'watch', hookId: 'watch.hookId', taskId: 'watch.taskId', hooks: 'watchHooks',
  delay: 'hook.delayMs', at: 'hook.at', title: 'hook.title',
})
const WATCH = Object.freeze({
  hookPrefix: 'wh_', armPrefix: 'wa_', noticePrefix: 'watch:', limit: LIMITS.tasks,
  fields: Object.freeze({
    [WATCH_KIND.timer]: ['title', 'kind', 'delayMs'],
    [WATCH_KIND.time]: ['title', 'kind', 'at'],
    [WATCH_KIND.taskDone]: ['title', 'kind'],
  }),
  arm: Object.freeze(['hookId', 'taskId']),
  notice: (task, watch, evidence) =>
    `Task board: watch ${JSON.stringify(watch.title)} fired for task ${task.id} ${JSON.stringify(task.title)}: ${evidence}.`,
  timerEvidence: 'the timer reached its deadline',
  doneEvidence: (id) => `task ${id} was marked done`,

})

export const savedWatches = (doc) => doc.watchHooks ?? []
export const armedWatch = (task) => task.status === STATUS.watching && task.watch?.state === WATCH_STATE.armed ? task.watch : undefined
/** Fences notices superseded by another arm or an intervening status change. */
export const watchNoticeCurrent = (item, task) => !item.watchId || (task.status === STATUS.inProgress && task.watch?.id === item.watchId)

/** The child can return only data; neither a callback nor a path is accepted as a definition. */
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
    const dueAt = hook.kind === WATCH_KIND.time ? hook.at : explicitInstant(at + hook.delayMs)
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

/** Use the scheduler's writer and deadline, without opening another timer or sending a model turn. */
export function resolveWatches(doc, { now, held = new Set() }) {
  let nextAt
  const notices = []
  const tasks = doc.tasks.map((task) => {
    const watch = armedWatch(task)
    if (!watch || task.hold || held.has(task.id)) return task
    const timer = watch.kind !== WATCH_KIND.taskDone
    if (timer && watch.dueAt > now) nextAt = Math.min(nextAt ?? watch.dueAt, watch.dueAt)
    if (timer ? !(watch.dueAt <= now) : watch.observedAt === undefined) return task
    const text = WATCH.notice(task, watch, timer ? WATCH.timerEvidence : WATCH.doneEvidence(watch.taskId))
    notices.push({ noticeId: WATCH.noticePrefix + watch.id, taskIds: [task.id], watchId: watch.id, text, owner: true, wake: true })
    return revisedTask(task, { status: STATUS.inProgress, watch: { ...watch, state: WATCH_STATE.fired, firedAt: now } }, now)
  })
  if (notices.length === 0) return { doc, nextAt }
  const next = withTasks(doc, tasks, { at: now })
  return { doc: { ...next, outbox: [...next.outbox, ...notices] }, nextAt }
}
