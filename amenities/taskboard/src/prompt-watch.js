/**
 * A watch (docs/design/simple-watch): `task.watch = {id, prompt, everyMinutes, state, own?, dueAt?, running?, lastCheck?, note?, found?, firedAt?}`.
 * When its countdown ends, its prompt runs once in a new Session of its own (core's check-session.js, run by check-runner.js), and a
 * full interval starts again. `running` is that check, at most one per watch: a round that comes due meanwhile is skipped. What the
 * next check knows of the earlier ones is `lastCheck`, `found` (the last report) and `note`. A watching task is nothing but its
 * watch; a work task may carry one too, and is not reminded while it only waits for one its own Session set (`own`; waitsForWatch).
 * `id` names the arm: every change of the watch gives it a new one, and the check of the one before is cancelled.
 * Checks are the board's bookkeeping, not changes of the task: they raise no version, so a short interval never makes an edit or
 * an approval stale.
 */
import { ID, LIMITS } from './constants/persistence.js'
import { CHECK_STATUS, PROMPT_WATCH as WATCH, WATCH_HOLD } from './constants/prompt-watch.js'
import { isClosed, isWatching, SESSION_STATE, STATUS, WATCH_STATE } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { checkFields, codePoints, explicitInstant, extraKey, invalid, isRecord, nonblank, refusal, revisedTask, taskText } from './input.js'
import { isComplete, runOf } from './procedures.js'
import { projectSessionArchived } from './project-handoff.js'
import { claimOf } from './projects.js'
import { hasTaskSession, managerAddress, withNotice, withTasks, withTaskWake } from './tasks.js'
import { halted, isPromptWatch } from './watch/classification.js'
import { isStopped, isUnlocked } from './wake.js'

const stateRefusal = () => refusal(CODE.watchStateConflict, 'watch', undefined, { hint: WATCH.hint.state })
const nextDue = (at, everyMinutes) => explicitInstant(at + everyMinutes * WATCH.minuteMs)
const counting = (task) => isPromptWatch(task) && task.watch.state === WATCH_STATE.armed && !isClosed(task)

const armed = ({ dueAt: _due, running: _running, reopened: _reopened, firedAt: _fired, ...watch }, { at, newId }) => ({
  ...watch, id: newId(ID.watchArm), state: WATCH_STATE.armed, dueAt: nextDue(at, watch.everyMinutes),
})

/**
 * The watch of `task` set or changed by `input` ({prompt, everyMinutes?}; what a change leaves out stays). A paused one stays
 * paused. `own`: the task's own Session sets it.
 */
export function definedWatch(task, input, { at, newId, own = false, field = 'watch' }) {
  checkFields(input, WATCH.fields, field)
  const current = isPromptWatch(task) ? task.watch : undefined
  const watch = { everyMinutes: WATCH.defaultMinutes, ...current, ...input, ...(own ? { own } : {}) }
  const { everyMinutes } = watch
  if (!Number.isSafeInteger(everyMinutes) || everyMinutes < WATCH.minMinutes || !Number.isFinite(nextDue(at, everyMinutes))) invalid(field + '.everyMinutes')
  const next = armed({ ...watch, prompt: taskText(watch.prompt, WATCH.promptChars, field + '.prompt') }, { at, newId })
  return current?.state === WATCH_STATE.paused && current.reopened !== true ? halted(next, WATCH_STATE.paused) : next
}

/** A watching task's title from its prompt: the first line with words, within the title's bound. */
export function titleOf(prompt) {
  const line = nonblank(prompt) ? prompt.split('\n').find(nonblank).trim() : ''
  return codePoints(line) > LIMITS.titleChars.max ? [...line].slice(0, LIMITS.titleChars.max - 1).join('') + '…' : line
}

export function pausedWatch(task) {
  if (!counting(task)) throw stateRefusal()
  return halted(task.watch, WATCH_STATE.paused)
}
export function resumedWatch(task, clock) {
  if (!isPromptWatch(task) || isClosed(task) || task.watch.state === WATCH_STATE.armed) throw stateRefusal()
  return armed(task.watch, clock)
}
/** The watch of a task that moves to another Project: whoever manages it now decides whether it goes on (the owner, 2026-12-24). */
export const movedWatch = (task) => (counting(task) ? { watch: pausedWatch(task) } : {})
/** The watch of a watching task the owner reopened: whoever leads it is told, with the owner's words, until it is set, resumed or dropped. */
export const reopenedWatch = (watch) => ({ ...halted(watch, WATCH_STATE.paused), reopened: true })

/** Whether `args` change nothing of `task` but its watch: all that main may write in another Project (service.js). */
export const isWatchWrite = (task, args) => (Object.hasOwn(args, 'watch') && extraKey(args, ['id', 'expectedVersion', 'watch']) === undefined)
  || (isWatching(task) && isPromptWatch(task) && args.status === STATUS.dropped && extraKey(args, ['id', 'expectedVersion', 'status']) === undefined)

/** Why `task`'s watch checks nothing now, or undefined. Only its own Project counts: each is archived and restored by itself. */
export function watchHold(doc, task) {
  if (doc.paused) return WATCH_HOLD.boardPaused
  if (isStopped(doc, task.id)) return WATCH_HOLD.stopped
  const project = doc.projects.find((item) => item.id === task.project_id)
  return project !== undefined && projectSessionArchived(project) ? WATCH_HOLD.archived : undefined
}

/** Whether `task`'s own Session has a watch on it. One somebody else set is none: the Session may not even know of it. */
const hasOwnWatch = (task) => !isWatching(task) && isPromptWatch(task) && !isClosed(task) && task.watch.own === true
export const ownWatchRuns = (task) => hasOwnWatch(task) && counting(task)

const reportedAt = (session) => session.lastReport?.at ?? 0
const atWork = (session) => session.state === SESSION_STATE.running || session.state === SESSION_STATE.waiting
/** Whether a work session that was at work (`since`: its last report then) is gone, or stopped without a report its task's Session got. */
const stoppedSilently = (session, since) => session === undefined || (session.state === SESSION_STATE.idle && reportedAt(session) <= since)
/**
 * What `unit` of `task` needs its Session for besides the watch, each named so that the same need later is another one: a hook that
 * resolved, a step that became due, a procedure to hand in, words of the owner nobody has acted on (`owner`: a review sent back, a
 * reopening), a work session of `out` that stopped without a report. Work that merely stands still is none: that is what the watch is
 * waited for.
 */
function needsOf(task, unit, own, { out = {}, owner }) {
  const due = isUnlocked(unit) ? unit.block.id
    : unit.status !== STATUS.inProgress ? undefined
      : unit !== task ? (own.length === 0 && unit.staffedRun !== runOf(unit) ? WATCH.need.step(runOf(unit)) : undefined)
        : task.procedure !== undefined && isComplete(task.procedure) ? WATCH.need.review : undefined
  const stopped = Object.entries(out).filter(([id, since]) => stoppedSilently(own.find(({ bindingId }) => bindingId === id), since))
  return [...(due === undefined ? [] : [due]), ...(owner === undefined ? [] : [owner.noticeId]), ...stopped.map(([id, since]) => WATCH.need.worker(id, since))]
}
/**
 * The wake record's `ownWatch` of `unit` (`wake`: that record, `own`: the unit's work sessions), or undefined for a task without a watch
 * of its Session. `out`: the work sessions that were at work and whose report is still to come, with the time of the one before. `over`:
 * the needs that stood when the Session set the watch, so it knew of them and chose to wait (ownWatchSet).
 */
export function ownWatchRecord(task, unit, own, wake) {
  if (!hasOwnWatch(task)) return undefined
  const { out: before = {}, over = [] } = wake.ownWatch ?? {}
  // Told of one that stopped, the Session put another to work: that one's report is what it goes on with.
  const replaced = wake.streak !== undefined && own.some(atWork)
  const out = Object.fromEntries(own.filter(atWork).map((session) => [session.bindingId, reportedAt(session)]))
  for (const [id, since] of Object.entries(before)) {
    const session = own.find(({ bindingId }) => bindingId === id)
    if ((session && atWork(session)) || (!replaced && !(session && reportedAt(session) > since))) out[id] = since
  }
  const needs = needsOf(task, unit, own, { out, owner: wake.owner })
  const known = over.filter((need) => needs.includes(need))
  return { ...(Object.keys(out).length === 0 ? {} : { out }), ...(known.length === 0 ? {} : { over: known }) }
}
/** The wake record's `ownWatch` of `unit` once the Session set its watch: what the unit needs at that moment is known to it. */
export function ownWatchSet(task, unit, own, wake) {
  const { over: _before, ...record } = ownWatchRecord(task, unit, own, wake) ?? {}
  const over = needsOf(task, unit, own, { out: record.out, owner: wake.owner })
  return over.length === 0 ? record : { ...record, over }
}
/**
 * Whether `unit` of `task` only waits for the watch its own Session set, so that Session is not reminded of it (the owner, 2026-12-24).
 * Whatever else it needs the Session for wakes it as without a watch; setting the watch again answers that too. `wake`: its wake record.
 */
export const waitsForWatch = (task, unit, own, { ownWatch: { out, over = [] } = {}, owner } = {}) => ownWatchRuns(task)
  && needsOf(task, unit, own, { out, owner }).every((need) => over.includes(need))

/**
 * The checks to start at `now`, the longest overdue first, as far as `PROMPT_WATCH.parallel` allows; each gets its next deadline.
 * `live`: the ids of the checks whose Session is not closed yet; a stored one that is not among them is over without an answer (a
 * former process ran it, or it was cancelled while its task took no write). `issue()`: a new check's id, live from then on.
 * However long the board was away, that is one check per watch. One that is held (watchHold) or finds no room keeps its past deadline,
 * so it checks as soon as that is over.
 */
export function resolveChecks(doc, { now, held = new Set(), live = new Set(), issue }) {
  const next = new Map()
  const ready = doc.tasks.filter((task) => counting(task) && !held.has(task.id)).map((task) => {
    if (task.watch.running === undefined || live.has(task.watch.running.id)) return task
    const { running: _over, ...watch } = task.watch
    next.set(task.id, watch)
    return { ...task, watch }
  })
  const starts = []
  const deadlines = []
  const free = []
  for (const task of ready) {
    const { watch } = task
    const later = nextDue(now, watch.everyMinutes)
    if (watch.dueAt > now) deadlines.push(watch.dueAt)
    // Its own check still runs: this round is skipped.
    else if (watch.running !== undefined) { next.set(task.id, { ...watch, dueAt: later }); deadlines.push(later) }
    // What ends a hold is not always a write here (an archive): it is looked at again after one interval at the latest.
    else if (watchHold(doc, task) !== undefined) deadlines.push(later)
    else free.push(task)
  }
  for (const task of free.sort((a, b) => a.watch.dueAt - b.watch.dueAt).slice(0, Math.max(WATCH.parallel - live.size, 0))) {
    const id = issue()
    const dueAt = nextDue(now, task.watch.everyMinutes)
    starts.push({ id, taskId: task.id, text: WATCH.check(task, task.watch, now) })
    next.set(task.id, { ...task.watch, dueAt, running: { id, at: now } })
    deadlines.push(dueAt)
  }
  return {
    doc: next.size === 0 ? doc : { ...doc, tasks: doc.tasks.map((task) => (next.has(task.id) ? { ...task, watch: next.get(task.id) } : task)) },
    nextAt: deadlines.length === 0 ? undefined : Math.min(...deadlines), starts,
  }
}

/** Whether the running check `id` is still wanted: its arm stands, and nothing holds the watch. */
export function checkWanted(doc, { id, taskId }) {
  const task = doc.tasks.find((item) => item.id === taskId)
  return task !== undefined && counting(task) && task.watch.running?.id === id && !claimOf(doc)?.tasks.has(taskId) && watchHold(doc, task) === undefined
}

const withWatch = (doc, task, watch) => ({ ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), { ...task, watch }) })
/**
 * `doc` with how the check `id` ended (core's outcome, or cancelled). A failed one is only shown: the next comes on time (the owner,
 * 2026-12-24). A find stops the watch and is told once to whoever manages the task, for the owner to hear, and to the task's own
 * Session, whoever set the watch and whatever the task waits for (`found` on its wake record: board-context.js derive tells it).
 */
export function checkEnded(doc, { id, taskId }, { status, text, note, code }, at) {
  const task = doc.tasks.find((item) => item.id === taskId)
  // A Project deletion that claimed the task fences every other write to it (projects.js fenceDeletion).
  if (task?.watch?.running?.id !== id || claimOf(doc)?.tasks.has(taskId)) return doc
  const { running: _over, ...stored } = task.watch
  const watch = { ...stored, ...(note === undefined ? {} : { note }) }
  if (status === CHECK_STATUS.cancelled) return withWatch(doc, task, stored)
  if (status === CHECK_STATUS.nothing) return withWatch(doc, task, { ...watch, lastCheck: { at } })
  if (status !== CHECK_STATUS.found) return withWatch(doc, task, { ...watch, lastCheck: { at, failed: true, ...(code === undefined ? {} : { code }) } })
  const found = { text, at }
  const next = revisedTask(task, { watch: { ...halted(watch, WATCH_STATE.fired), firedAt: at, lastCheck: { at }, found } }, at)
  const stopped = withTasks(doc, doc.tasks.with(doc.tasks.indexOf(task), next), { at })
  return withNotice(hasTaskSession(task) ? withTaskWake(stopped, taskId, (record) => ({ ...record, found: watch.id })) : stopped, {
    noticeId: WATCH.notice(watch.id), taskIds: [taskId], foundId: watch.id, wake: true, text: WATCH.foundNotice(task, found, hasTaskSession(task)), ...managerAddress(task),
  })
}

/** The watch as the page and the tools show it. */
export function watchView(doc, task) {
  const { id, prompt, everyMinutes, state, dueAt, firedAt, lastCheck, running, found } = task.watch
  const hold = counting(task) ? watchHold(doc, task) : undefined
  return {
    model: 'prompt', id, prompt, everyMinutes, state, turnsPerDay: WATCH.turnsPerDay(everyMinutes),
    ...(state === WATCH_STATE.armed && hold === undefined ? { nextCheckAt: dueAt } : {}), ...(running === undefined ? {} : { checking: true }),
    ...(hold === undefined ? {} : { hold }), ...(state === WATCH_STATE.fired ? { firedAt } : {}), lastCheck: lastCheck ?? null, found: found ?? null,
  }
}
/** A stored watch as a later start may read it: anything else is a damaged board (store.js). */
export const validWatch = (task) => !isRecord(task.watch) || task.watch.prompt === undefined
  || (nonblank(task.watch.prompt) && nonblank(task.watch.id) && Number.isSafeInteger(task.watch.everyMinutes) && task.watch.everyMinutes >= WATCH.minMinutes
    && [WATCH_STATE.armed, WATCH_STATE.paused, WATCH_STATE.fired].includes(task.watch.state)
    && (task.watch.state !== WATCH_STATE.armed || Number.isFinite(task.watch.dueAt)))
