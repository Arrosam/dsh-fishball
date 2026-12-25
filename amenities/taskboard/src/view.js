/** The board as the read tool, the owner's routes and the page stream show it (contract §3–§4). Pure. */
import { PROJECT } from './constants/projects.js'
import { isClosed, SESSION_STATE, isWatching, taskKind, WATCH_STATE } from './constants/statuses.js'
import { unfinishedCount } from './board.js'
import { reviewOf } from './reviews.js'
import { armedWatch, retiredWatch, savedWatches } from './watches.js'
import { allowedTargets, lockView } from './rules.js'
import { dueUnits, isStopped, isUnstaffed, ownerStands } from './wake.js'
import { libraryEntry, procedureView } from './procedures.js'
import { HOOK, pendingHook } from './blocks.js'
import { LEAD_FAILURE } from './constants/exchanges.js'
import { FAILURE } from './constants/failures.js'
import { gaveUp, incidentOf, turnFailed } from './failures.js'
import { codePoints } from './input.js'
import { openHandoffOf } from './handoff.js'
import { activeBindings, anyIn, sessionKey, sessionsOf, unitSessions, workersOf } from './tasks.js'
import { projection } from './projects.js'
import { isAtRest } from './project-suspend.js'
import { ownWatchRuns, waitsForWatch, watchView } from './prompt-watch.js'
import { isPromptWatch, isScheduledWatch } from './watch/classification.js'

const WAKE_STATE = Object.freeze({
  due: 'due', waiting: 'waiting', running: 'running', unknown: 'unknown', notActionable: 'not-actionable', paused: 'paused',
  /** An attached session waits on the owner: the task is blocked and never wakes (the card's "Waiting for you"). */
  waitingForOwner: 'waiting-for-owner',
  /** A due procedure step with no session (the card's "Needs a session"). */
  nextStep: 'next-step',
  /** A block on a retired script watch, which never resolves: its plan must change. */
  watchRetired: 'watch-retired',
})
/** A task's wake, or a `step`'s of its running procedure, read like its own task's (the owner, m06860): by its own sessions and last wake. */
function wakeOf(doc, task, sessions, step) {
  const unit = step ?? task
  const wake = doc.wakes[unit.id]
  const lastAt = wake?.lastAt ?? wake?.issued?.at(-1)
  const own = step ? unitSessions(task, step, sessions) : sessions
  const at = (state, nextAt) => ({
    state, reason: state, ...(nextAt === undefined ? {} : { nextAt }), ...(lastAt === undefined ? {} : { lastAt }),
  })
  const ownerWaits = ownerStands(doc, task, unit)
  // One that only waits for its own watch wakes nobody meanwhile; the watch's own lines say when it checks.
  const due = dueUnits({ task, sessions }).filter((item) => (!step || item.id === step.id)
    && !waitsForWatch(task, item, unitSessions(task, item, sessions), doc.wakes[item.id]))
  if (anyIn(own, SESSION_STATE.waiting)) return at(WAKE_STATE.waitingForOwner)
  if (anyIn(own, SESSION_STATE.running)) return at(WAKE_STATE.running)
  if (anyIn(own, SESSION_STATE.unknown)) return at(WAKE_STATE.unknown)
  // The owner's Stop: main's pauses the whole board, a task's own (B05) only that task. An archived Project's tasks rest too.
  if (doc.paused || isAtRest(doc, task.id)) return at(WAKE_STATE.paused)
  if (ownerWaits || due.length > 0) return at(due.some((item) => isUnstaffed(task, item, sessions)) ? WAKE_STATE.nextStep : WAKE_STATE.due)
  const watch = ownWatchRuns(task) ? task.watch : armedWatch(task)
  if (watch) return at(WAKE_STATE.waiting, watch.dueAt)
  const hook = pendingHook(unit)
  if (hook?.kind === HOOK.dependency && retiredWatch(doc.tasks.find((item) => item.id === hook.taskId))) return at(WAKE_STATE.watchRetired)
  return hook ? at(WAKE_STATE.waiting, hook.kind === HOOK.time ? hook.at : undefined) : at(WAKE_STATE.notActionable)
}
/**
 * Why nobody leads an open task that should be led (its Session): `start`, its handoff failed with core's `code`; `turn`,
 * the Session's last turn ended with an error (DSH's `code`, when known), such as an unavailable task model; `give-up`, the
 * Session gave the task up, with its `reason` (cut short); `unhandled`, it was reminded `count` times in vain. Undefined while none stands. Its manager retries with taskboard_task (start
 * or message); the owner by a message in the task's view.
 */
export function leadFailureOf(doc, task) {
  if (isClosed(task)) return undefined
  const code = openHandoffOf(doc, task.id)?.item.lastError
  if (code !== undefined) return { kind: LEAD_FAILURE.start, code }
  // While it is stopped the card says that instead: the stop, not the earlier error, is why nothing runs.
  if (isStopped(doc, task.id)) return undefined
  const incident = incidentOf(doc, task.id)
  if (gaveUp(doc, task.id)) {
    const { reason } = incident
    return { kind: LEAD_FAILURE.giveUp, reason: codePoints(reason) > FAILURE.shown ? [...reason].slice(0, FAILURE.shown).join('') + '…' : reason }
  }
  if (incident?.cause === FAILURE.cause.unhandled) return { kind: LEAD_FAILURE.unhandled, count: incident.count }
  return turnFailed(doc, task.id) ? { kind: LEAD_FAILURE.turn, ...(incident.code === undefined ? {} : { code: incident.code }) } : undefined
}
/** An old watching card's trigger: what it was, and what became of it; an old scheduled watch only ended. */
function oldWatchView(task) {
  const { watch = {} } = task
  if (isScheduledWatch(task)) return { model: 'old', state: 'ended', title: watch.waitFor ?? null, kind: 'scheduled' }
  const { state = null, title = null, kind = null, dueAt, firedAt } = watch
  return { model: 'old', state, title, kind, ...(state === WATCH_STATE.armed && dueAt !== undefined ? { dueAt } : {}), ...(firedAt === undefined ? {} : { firedAt }) }
}
/**
 * One card as the board shows it, computed from that card's own data: its bindings, procedure, review, wake and
 * activity. Nothing of another task enters it, so it is also the task role's whole read of itself (split task B02).
 */
export function taskView(doc, task, { stateOf, projects = projection(doc) } = {}) {
  const sessions = sessionsOf(doc, task.id, stateOf)
  // Wakes read the workers the board's wakes are decided by (B05: never the task's own Session).
  const workers = workersOf(doc, task, stateOf)
  const lock = lockView(task, sessions)
  const leadFailure = leadFailureOf(doc, task)
  // Host ownership and bookkeeping are not card fields. Only remote workers appear in sessions.
  const { taskSessionId: _owner, review: _privateReview, everAttached: _bookkeeping, statusAt: _statusAt, watch: _storedWatch, ...fields } = task
  const review = reviewOf(task)
  const watch = isPromptWatch(task) ? watchView(doc, task) : isWatching(task) ? oldWatchView(task) : undefined
  return {
    // A task saved without a kind is work (constants/statuses.js taskKind).
    ...fields, kind: taskKind(task), project_path: projects.path(task.project_id), sessions, allowed: allowedTargets(task, sessions),
    ...(watch ? { watch } : {}),
    ...(task.procedure ? { procedure: procedureView(task.procedure, sessions, (step) => wakeOf(doc, task, workers, step)) } : {}),
    ...(review ? { review } : {}),
    ...(lock ? { lock } : {}),
    ...(leadFailure ? { leadFailure } : {}),
    wake: wakeOf(doc, task, workers),
    activity: doc.activity[task.id] ?? [],
  }
}

/**
 * The whole board. `taskIds` narrows the tasks; `project` narrows them to that folder's direct tasks
 * and adds its `scope`. `listed`: the listed sessions, so unattached ones show as unassigned.
 * `shows(projectId)`: the Projects it holds, with their tasks, procedures and counts; every one unless given (the page).
 */
export function boardView(doc, { stateOf, now, timeZone, targets, listed, managerSessionId, taskIds, project, shows = () => true }) {
  const projects = projection(doc, shows)
  const attached = new Set(activeBindings(doc).map(sessionKey))
  const shown = doc.tasks.filter((task) => shows(task.project_id))
  const wanted = shown.filter((task) => (taskIds === undefined || taskIds.includes(task.id)) && (project === undefined || task.project_id === project.id))
  const scope = project && projects.entry(project)
  return {
    ok: true, revision: doc.revision, managerSessionId: managerSessionId ?? null, timeZone, now, paused: doc.paused,
    updater: doc.updater,
    targets: targets.map(({ targetId, name, state }) => ({ targetId, name: name ?? null, state })),
    unassigned: listed.filter((session) => !attached.has(sessionKey(session)))
      .map(({ targetId, sessionId, title, state }) => ({ targetId, sessionId, title, state })),
    unfinished: unfinishedCount({ tasks: shown }),
    memos: doc.memos, watchHooks: savedWatches(doc),
    defaultProjectId: PROJECT.defaultId,
    projects: projects.entries().filter(({ id }) => shows(id)),
    procedures: doc.procedures.filter((item) => item.project_id === null || shows(item.project_id)).map((item) => libraryEntry(doc, projects, item)),
    home: projects.home,
    ...(scope ? { scope: { project: projects.ref(scope.id), direct: scope.direct, subtree: scope.subtree } } : {}),
    tasks: wanted.map((task) => taskView(doc, task, { stateOf, projects })),
  }
}
