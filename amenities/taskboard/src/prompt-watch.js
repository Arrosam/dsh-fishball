/**
 * A watch (docs/design/simple-watch): `task.watch = {id, prompt, everyMinutes, target, state, dueAt?, running?, taken?, lastCheck?, firedAt?}`:
 * `running` is the newest round, still queued; `taken` the one a turn has read, whose end `lastCheck` tells, however many rounds pass meanwhile.
 * When its countdown ends, the prompt wakes one session (`target`: the task's own, or its Project's) and a full interval starts
 * again, whether or not that check runs. A watching task is nothing but its watch; a work task may carry one for its own Session.
 * `id` names the arm: every change of the watch gives it a new one, so a prompt or a "found" of before counts no more.
 * Checks are the board's bookkeeping, not changes of the task: they raise no version, so a short interval never makes an edit or
 * an approval stale, and count towards no reminder. Whether the session is free is core's to tell at the hand-over (driver.js).
 */
import { TURN_OUTCOME } from 'fishball-shared/wake-source'
import { ID, LIMITS } from './constants/persistence.js'
import { PROMPT_WATCH as WATCH, WATCH_HOLD, WATCH_TARGET } from './constants/prompt-watch.js'
import { PROJECT } from './constants/projects.js'
import { FACT_RECIPIENT } from './constants/scheduling.js'
import { isClosed, isWatching, STATUS, WATCH_STATE } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { isStartFailed, openHandoffOf } from './handoff.js'
import { checkFields, codePoints, explicitInstant, extraKey, invalid, isRecord, nonblank, refusal, taskText } from './input.js'
import { projectSessionArchived, sessionArchived } from './project-handoff.js'
import { notStarted } from './project-start.js'
import { claimOf } from './projects.js'
import { hasTaskSession, managerAddress, withNotice } from './tasks.js'
import { halted, isPromptWatch } from './watch/classification.js'
import { isStopped } from './wake.js'

const stateRefusal = () => refusal(CODE.watchStateConflict, 'watch', undefined, { hint: WATCH.hint.state })
const nextDue = (at, everyMinutes) => explicitInstant(at + everyMinutes * WATCH.minuteMs)
const running = (task) => isPromptWatch(task) && task.watch.state === WATCH_STATE.armed && !isClosed(task)

const armed = ({ prompt, everyMinutes, target, lastCheck, taken }, { at, newId }) => ({
  id: newId(ID.watchArm), prompt, everyMinutes, target, state: WATCH_STATE.armed, dueAt: nextDue(at, everyMinutes), ...(lastCheck ? { lastCheck } : {}), ...(taken ? { taken } : {}),
})

/** The watch of `task` set or changed by `input` ({prompt, everyMinutes?, target?}; what a change leaves out stays). A paused one stays paused. */
export function definedWatch(task, input, { at, newId, field = 'watch' }) {
  checkFields(input, WATCH.fields, field)
  const current = isPromptWatch(task) ? task.watch : undefined
  const { prompt, everyMinutes, target } = { everyMinutes: WATCH.defaultMinutes, target: WATCH_TARGET.task, ...current, ...input }
  if (!Number.isSafeInteger(everyMinutes) || everyMinutes < WATCH.minMinutes || !Number.isFinite(nextDue(at, everyMinutes))) invalid(field + '.everyMinutes')
  if (!Object.values(WATCH_TARGET).includes(target) || (target === WATCH_TARGET.project && !isWatching(task))) invalid(field + '.target')
  const next = armed({ prompt: taskText(prompt, WATCH.promptChars, field + '.prompt'), everyMinutes, target, lastCheck: current?.lastCheck, taken: current?.taken }, { at, newId })
  return current?.state === WATCH_STATE.paused && current.reopened !== true ? halted(next, WATCH_STATE.paused) : next
}

/** A watching task's title from its prompt: the first line with words, within the title's bound. */
export function titleOf(prompt) {
  const line = nonblank(prompt) ? prompt.split('\n').find(nonblank).trim() : ''
  return codePoints(line) > LIMITS.titleChars.max ? [...line].slice(0, LIMITS.titleChars.max - 1).join('') + '…' : line
}

export function pausedWatch(task) {
  if (!running(task)) throw stateRefusal()
  return halted(task.watch, WATCH_STATE.paused)
}
export function resumedWatch(task, clock) {
  if (!isPromptWatch(task) || isClosed(task) || task.watch.state === WATCH_STATE.armed) throw stateRefusal()
  return armed(task.watch, clock)
}
/** The changes of `task` whose session found what the watch waits for: the watch stops, and `text` is the task's latest report. */
export function foundChanges(task, { armId, text }, at) {
  if (!nonblank(text)) invalid('text')
  if (!running(task) || task.watch.id !== armId) throw stateRefusal()
  return { watch: { ...halted(task.watch, WATCH_STATE.fired), firedAt: at }, latestReport: { text, at } }
}
/** The watch of a watching task the owner reopened: whoever leads it is told, with the owner's words, until it is set, resumed or dropped. */
export const reopenedWatch = (watch) => ({ ...halted(watch, WATCH_STATE.paused), reopened: true })

/** Whether `args` change nothing of `task` but its watch: all that main may write in another Project (service.js). */
export const isWatchWrite = (task, args) => (Object.hasOwn(args, 'watch') && extraKey(args, ['id', 'expectedVersion', 'watch']) === undefined)
  || (isWatching(task) && isPromptWatch(task) && args.status === STATUS.dropped && extraKey(args, ['id', 'expectedVersion', 'status']) === undefined)

/**
 * Why the session `task`'s watch wakes cannot be woken now, or undefined. A watch never starts a session that failed to start,
 * nor wakes an archived one; only the first check of a watching task starts its Session.
 */
export function watchHold(doc, task) {
  if (doc.paused) return WATCH_HOLD.boardPaused
  if (task.watch.target === WATCH_TARGET.task) {
    if (isStopped(doc, task.id)) return WATCH_HOLD.stopped
    const pending = openHandoffOf(doc, task.id)
    if (pending !== undefined && isStartFailed(pending.item)) return WATCH_HOLD.startFailed
    return hasTaskSession(task) && sessionArchived(task.taskSessionId) ? WATCH_HOLD.archived : undefined
  }
  if (task.project_id === PROJECT.defaultId) return undefined
  const project = doc.projects.find(({ id }) => id === task.project_id)
  if (project === undefined || claimOf(doc)?.projects.has(project.id)) return WATCH_HOLD.deleted
  if (project.projectSessionStatus === PROJECT.session.status.startFailed) return WATCH_HOLD.startFailed
  if (notStarted(project)) return WATCH_HOLD.notStarted
  return projectSessionArchived(project) ? WATCH_HOLD.archived : undefined
}

/**
 * The watches whose countdown ended at `now`: each gets its next deadline and one check, as a fact for the session it wakes or,
 * for a watching task without a Session, as that Session's start (`starts`). However long the board was away, that is one check.
 * One that is held (watchHold) keeps its past deadline, so it checks once as soon as that is over.
 */
export function resolveChecks(doc, { now, held = new Set() }) {
  const deadlines = []
  const starts = []
  const notices = []
  const tasks = doc.tasks.map((task) => {
    if (!running(task) || held.has(task.id)) return task
    const { watch } = task
    const next = nextDue(now, watch.everyMinutes)
    const waits = watch.dueAt <= now && watchHold(doc, task) !== undefined
    deadlines.push(watch.dueAt > now ? watch.dueAt : next)
    if (watch.dueAt > now || waits) return task
    const noticeId = WATCH.notice(watch.id, watch.dueAt)
    if (watch.target === WATCH_TARGET.task && !hasTaskSession(task)) {
      if (openHandoffOf(doc, task.id) !== undefined) return { ...task, watch: { ...watch, dueAt: next } }
      starts.push(task.id)
      return { ...task, watch: { ...watch, dueAt: next, taken: { at: now } } }
    }
    notices.push({
      noticeId, taskIds: [task.id], checkId: watch.id, wake: true, text: WATCH.check(task, watch),
      ...(watch.target === WATCH_TARGET.project ? managerAddress(task) : { recipient: FACT_RECIPIENT.task }),
    })
    return { ...task, watch: { ...watch, dueAt: next, running: { key: noticeId, at: now } } }
  })
  const nextAt = deadlines.length === 0 ? undefined : Math.min(...deadlines)
  return tasks.every((task, index) => task === doc.tasks[index]) ? { doc, nextAt, starts }
    : { doc: notices.reduce(withNotice, { ...doc, tasks }), nextAt, starts }
}

/** Whether the queued check `key` is still wanted: its arm stands, and it is that arm's newest check. */
export function checkCurrent(doc, { taskIds: [taskId], checkId }, key) {
  const task = doc.tasks.find(({ id }) => id === taskId)
  return task !== undefined && running(task) && task.watch.id === checkId && task.watch.running?.key === key
}

// A Project deletion that claimed the task fences every other write to it (projects.js fenceDeletion).
const withWatch = (doc, task, watch) => (claimOf(doc)?.tasks.has(task.id) ? doc : { ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), { ...task, watch }) })
/**
 * The round `key` left the queue: read by a turn (`admitted`), left out for other work, or `failed` (its session could not run, or
 * its turn failed before reading it; `until`: no turn that began later was its own). None is tried again.
 */
export function checkSettled(doc, { taskIds: [taskId] }, key, at, { admitted = false, failed = false }) {
  const task = doc.tasks.find(({ id }) => id === taskId)
  if (task?.watch?.running?.key !== key) return doc
  const { running: round, ...watch } = task.watch
  if (admitted) return withWatch(doc, task, { ...watch, taken: { at: round.at } })
  return withWatch(doc, task, failed ? { ...watch, taken: { at: round.at, until: at }, lastCheck: { at, failed } } : watch)
}
/** Whether the turn `end` (core's fact) is of the session `task`'s watch wakes, and began while `round` was its check. */
const ranRound = (task, { taskId, projectId = PROJECT.defaultId, startedAtMs }, round) => round !== undefined && startedAtMs >= round.at && !(startedAtMs > round.until)
  && (taskId === undefined ? task.watch.target === WATCH_TARGET.project && task.project_id === projectId : task.watch.target === WATCH_TARGET.task && task.id === taskId)
// The end of a turn that failed before reading its check may be told before the check itself is settled: hence `running` too.
const ranCheck = (task, end) => isPromptWatch(task) && (ranRound(task, end, task.watch.taken) || ranRound(task, end, task.watch.running))
/** Whether the failed turn `end` was a check of its task: the watch shows it and goes on, so it is no failure of the task (failures.js). */
export const wasCheck = (doc, end) => doc.tasks.some((task) => task.id === end.taskId && openHandoffOf(doc, task.id) === undefined && ranCheck(task, end))
/** `doc` with how the checks taken in the turn `end` went; a stopped turn says nothing about the check. */
export const checksEnded = (doc, end, at) => doc.tasks.filter((task) => ranCheck(task, end)).reduce((next, task) => {
  const { taken: _over, running: round, ...watch } = task.watch
  const lastCheck = end.outcome === TURN_OUTCOME.completed ? { at }
    : end.outcome === TURN_OUTCOME.interrupted ? { at, failed: true, ...(end.errorCode === undefined ? {} : { code: end.errorCode }) } : undefined
  return withWatch(next, task, { ...watch, ...(round === undefined || ranRound(task, end, round) ? {} : { running: round }), ...(lastCheck ? { lastCheck } : {}) })
}, doc)

/** The watch as the page and the tools show it. */
export function watchView(doc, task) {
  const { id, prompt, everyMinutes, target, state, dueAt, firedAt, lastCheck } = task.watch
  const hold = running(task) ? watchHold(doc, task) : undefined
  return {
    model: 'prompt', id, prompt, everyMinutes, target, state, turnsPerDay: WATCH.turnsPerDay(everyMinutes),
    ...(state === WATCH_STATE.armed && hold === undefined ? { nextCheckAt: dueAt } : {}), ...(hold === undefined ? {} : { hold }),
    ...(state === WATCH_STATE.fired ? { firedAt } : {}), lastCheck: lastCheck ?? null,
  }
}
/** A stored watch as a later start may read it: anything else is a damaged board (store.js). */
export const validWatch = (task) => !isRecord(task.watch) || task.watch.prompt === undefined
  || (nonblank(task.watch.prompt) && nonblank(task.watch.id) && Number.isSafeInteger(task.watch.everyMinutes) && task.watch.everyMinutes >= WATCH.minMinutes
    && Object.values(WATCH_TARGET).includes(task.watch.target) && [WATCH_STATE.armed, WATCH_STATE.paused, WATCH_STATE.fired].includes(task.watch.state)
    && (task.watch.state !== WATCH_STATE.armed || Number.isFinite(task.watch.dueAt)))
