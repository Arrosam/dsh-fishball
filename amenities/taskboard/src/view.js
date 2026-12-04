/**
 * The board as Fishball's read tool, the owner's routes and the page-stream topic show it (contract
 * §3 TaskView, §4). Pure: the caller passes the clock, the observed session states and the zone.
 * Projects and their counts come from the one projection (projects.js) the tools also use.
 */
import { DELIVERY, PROJECT, SESSION_STATE, STATUS } from './constants.js'
import { unfinishedCount } from './board.js'
import { reviewOf } from './reviews.js'
import { armedWatch, publicWatch, savedWatches } from './watches.js'
import { allowedTargets, lockView } from './rules.js'
import { isEligible } from './wake.js'
import { HOOK, pendingHook } from './blocks.js'
import { activeBindings, anyIn, sessionKey, sessionsOf } from './tasks.js'
import { projection } from './projects.js'

/** The wake line's states (the UI's vocabulary). */
export const WAKE_STATE = Object.freeze({
  due: 'due', waiting: 'waiting', running: 'running', unknown: 'unknown', notActionable: 'not-actionable', paused: 'paused',
  /** An attached session waits on the owner: the task is blocked and never wakes (the card's "Waiting for you"). */
  waitingForOwner: 'waiting-for-owner',
})
function wakeOf(doc, task, sessions) {
  const wake = doc.wakes[task.id]
  const lastAt = wake?.lastAt ?? wake?.issued?.at(-1)
  const unconfirmed = doc.outbox.some((item) => item.unconfirmed && item.taskIds?.includes(task.id))
  const at = (state, nextAt) => ({
    state, reason: state, ...(nextAt === undefined ? {} : { nextAt }), ...(lastAt === undefined ? {} : { lastAt }),
    ...(unconfirmed ? { delivery: DELIVERY.unconfirmed } : {}),
  })
  // The owner's Reopen or Send back wakes Fishball while its task stays todo (scheduler.js plan).
  const ownerWaits = task.status === STATUS.todo && (wake?.owner !== undefined || doc.outbox.some((item) => item.instruction && item.taskIds?.includes(task.id)))
  if (anyIn(sessions, SESSION_STATE.waiting)) return at(WAKE_STATE.waitingForOwner)
  if (task.status === STATUS.todo && !ownerWaits) return at(WAKE_STATE.notActionable)
  if (anyIn(sessions, SESSION_STATE.running)) return at(WAKE_STATE.running)
  if (anyIn(sessions, SESSION_STATE.unknown)) return at(WAKE_STATE.unknown)
  if (doc.paused) return at(WAKE_STATE.paused)
  if (ownerWaits || isEligible({ task, sessions })) return at(WAKE_STATE.due)
  const watch = armedWatch(task)
  if (watch) return at(WAKE_STATE.waiting, watch.dueAt)
  const hook = pendingHook(task)
  return hook ? at(WAKE_STATE.waiting, hook.kind === HOOK.time ? hook.at : undefined) : at(WAKE_STATE.notActionable)
}
/** One task as the read tool and the UI show it, with its Project's current path. */
export function taskView(doc, task, { stateOf, projects = projection(doc) }) {
  const sessions = sessionsOf(doc, task.id, stateOf)
  const lock = lockView(task, sessions)
  const { review: _privateReview, ...fields } = task
  const review = reviewOf(task)
  return {
    ...fields, project_path: projects.path(task.project_id), sessions, allowed: allowedTargets(task, sessions),
    ...(review ? { review } : {}),
    ...(lock ? { lock } : {}),
    wake: wakeOf(doc, task, sessions),
    activity: doc.activity[task.id] ?? [],
  }
}

/**
 * The whole board: the Project forest in preorder with direct and subtree counts, and the tasks
 * (flat, each naming its Project). `taskIds` narrows the tasks; `project` (a resolved Project)
 * narrows them to that folder's direct tasks and adds its `scope`. No filter touches memos,
 * targets, hooks or the unassigned sessions. `listed`: the managed sessions the targets list now, so
 * the ones attached to no task show as unassigned (never as new tasks).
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
    /** Home's scope: every task on the board (hidden roots included), from the same projection. */
    home: projects.home,
    ...(scope ? { scope: { project: projects.ref(scope.id), direct: scope.direct, subtree: scope.subtree } } : {}),
    tasks: wanted.map((task) => taskView(doc, task, { stateOf, projects })),
  }
}
