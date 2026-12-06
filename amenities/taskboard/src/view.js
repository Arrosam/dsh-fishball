/** The board as the read tool, the owner's routes and the page stream show it (contract §3–§4). Pure. */
import { PROJECT } from './constants/projects.js'
import { DELIVERY } from './constants/scheduling.js'
import { SESSION_STATE, STATUS } from './constants/statuses.js'
import { unfinishedCount } from './board.js'
import { reviewOf } from './reviews.js'
import { armedWatch, publicWatch, savedWatches } from './watches.js'
import { allowedTargets, lockView } from './rules.js'
import { dueSubjects, isUnstaffed, ownerStands } from './wake.js'
import { libraryEntry, procedureView } from './procedures.js'
import { HOOK, pendingHook } from './blocks.js'
import { activeBindings, anyIn, sessionKey, sessionsOf } from './tasks.js'
import { projection } from './projects.js'

const WAKE_STATE = Object.freeze({
  due: 'due', waiting: 'waiting', running: 'running', unknown: 'unknown', notActionable: 'not-actionable', paused: 'paused',
  /** An attached session waits on the owner: the task is blocked and never wakes (the card's "Waiting for you"). */
  waitingForOwner: 'waiting-for-owner',
  /** A procedure's step gate that wakes Fishball until a session is attached (the card's "Needs a session"). */
  nextStep: 'next-step',
})
/** A task's wake, or an open current `step`'s, read like its own task's (the owner, m06828): by its own sessions and last wake. */
function wakeOf(doc, task, sessions, step) {
  const wake = doc.wakes[task.id]
  const lastAt = step ? wake?.steps?.[step.id] : wake?.lastAt ?? wake?.issued?.at(-1)
  const own = step ? sessions.filter((session) => session.stepId === step.id) : sessions
  const unconfirmed = doc.outbox.some((item) => item.unconfirmed && item.taskIds?.includes(task.id))
  const at = (state, nextAt) => ({
    state, reason: state, ...(nextAt === undefined ? {} : { nextAt }), ...(lastAt === undefined ? {} : { lastAt }),
    ...(unconfirmed ? { delivery: DELIVERY.unconfirmed } : {}),
  })
  // The owner's Reopen or Send back is the task's, never a step's.
  const ownerWaits = !step && ownerStands(doc, task)
  if (anyIn(own, SESSION_STATE.waiting)) return at(WAKE_STATE.waitingForOwner)
  if (task.status === STATUS.todo && !ownerWaits) return at(WAKE_STATE.notActionable)
  if (anyIn(own, SESSION_STATE.running)) return at(WAKE_STATE.running)
  if (anyIn(own, SESSION_STATE.unknown)) return at(WAKE_STATE.unknown)
  if (doc.paused) return at(WAKE_STATE.paused)
  const due = dueSubjects({ task, sessions }).filter((item) => !step || item === step)
  if (ownerWaits || due.length > 0) return at(due.some((item) => isUnstaffed(item, sessions)) ? WAKE_STATE.nextStep : WAKE_STATE.due)
  const watch = armedWatch(task)
  if (watch) return at(WAKE_STATE.waiting, watch.dueAt)
  const hook = pendingHook(task)
  return hook ? at(WAKE_STATE.waiting, hook.kind === HOOK.time ? hook.at : undefined) : at(WAKE_STATE.notActionable)
}
function taskView(doc, task, { stateOf, projects = projection(doc) }) {
  const sessions = sessionsOf(doc, task.id, stateOf)
  const lock = lockView(task, sessions)
  // `everAttached` is the board's own bookkeeping (tasks.js attach), not a task field the contract shows.
  const { review: _privateReview, everAttached: _bookkeeping, ...fields } = task
  const review = reviewOf(task)
  return {
    ...fields, project_path: projects.path(task.project_id), sessions, allowed: allowedTargets(task, sessions),
    ...(task.procedure ? { procedure: procedureView(task.procedure, sessions, (step) => wakeOf(doc, task, sessions, step)) } : {}),
    ...(review ? { review } : {}),
    ...(lock ? { lock } : {}),
    wake: wakeOf(doc, task, sessions),
    activity: doc.activity[task.id] ?? [],
  }
}

/**
 * The whole board. `taskIds` narrows the tasks; `project` narrows them to that folder's direct tasks
 * and adds its `scope`. `listed`: the listed sessions, so unattached ones show as unassigned.
 */
export function boardView(doc, { stateOf, now, timeZone, targets, listed, managerSessionId, taskIds, project }) {
  const projects = projection(doc)
  const attached = new Set(activeBindings(doc).map(sessionKey))
  const wanted = doc.tasks.filter((task) => (taskIds === undefined || taskIds.includes(task.id)) && (project === undefined || task.project_id === project.id))
  const scope = project && projects.entry(project)
  return {
    ok: true, revision: doc.revision, managerSessionId: managerSessionId ?? null, timeZone, now, paused: doc.paused,
    updater: doc.updater,
    targets: targets.map(({ targetId, name, state }) => ({ targetId, name: name ?? null, state })),
    unassigned: listed.filter((session) => !attached.has(sessionKey(session)))
      .map(({ targetId, sessionId, title, state }) => ({ targetId, sessionId, title, state })),
    unfinished: unfinishedCount(doc),
    memos: doc.memos, watchHooks: savedWatches(doc).map(publicWatch),
    defaultProjectId: PROJECT.defaultId,
    projects: projects.entries(),
    procedures: doc.procedures.map((item) => libraryEntry(doc, projects, item)),
    home: projects.home,
    ...(scope ? { scope: { project: projects.ref(scope.id), direct: scope.direct, subtree: scope.subtree } } : {}),
    tasks: wanted.map((task) => taskView(doc, task, { stateOf, projects })),
  }
}
