/**
 * The board as Fishball's read tool, the owner's routes and the page-stream topic show it (contract
 * §3 TaskView, §4). Pure: the caller passes the clock, the observed session states and the zone.
 */
import { DELIVERY, SESSION_STATE, STATUS } from './constants.js'
import { unfinishedCount } from './board.js'
import { reviewOf } from './reviews.js'
import { armedWatch, publicWatch, savedWatches } from './watches.js'
import { allowedTargets, lockView } from './rules.js'
import { isEligible } from './wake.js'
import { HOOK, pendingHook } from './blocks.js'
import { activeBindings, anyIn, sessionKey, sessionsOf } from './tasks.js'

/** The wake line's states (the UI's vocabulary). */
export const WAKE_STATE = Object.freeze({
  due: 'due', waiting: 'waiting', running: 'running', unknown: 'unknown', notActionable: 'not-actionable',
  held: 'held', paused: 'paused',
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
  if (task.hold) return at(WAKE_STATE.held)
  if (anyIn(sessions, SESSION_STATE.waiting)) return at(WAKE_STATE.waitingForOwner)
  if (task.status === STATUS.todo) return at(WAKE_STATE.notActionable)
  if (anyIn(sessions, SESSION_STATE.running)) return at(WAKE_STATE.running)
  if (anyIn(sessions, SESSION_STATE.unknown)) return at(WAKE_STATE.unknown)
  if (doc.paused) return at(WAKE_STATE.paused)
  if (isEligible({ task, sessions })) return at(WAKE_STATE.due)
  const watch = armedWatch(task)
  if (watch) return at(WAKE_STATE.waiting, watch.dueAt)
  const hook = pendingHook(task)
  return hook ? at(WAKE_STATE.waiting, hook.kind === HOOK.time ? hook.at : undefined) : at(WAKE_STATE.notActionable)
}
/** One task as the read tool and the UI show it. */
export function taskView(doc, task, { stateOf }) {
  const sessions = sessionsOf(doc, task.id, stateOf)
  const lock = lockView(task, sessions)
  const { review: _privateReview, ...fields } = task
  const review = reviewOf(task)
  return {
    ...fields, sessions, allowed: allowedTargets(task, sessions),
    ...(review ? { review } : {}),
    ...(lock ? { lock } : {}),
    wake: wakeOf(doc, task, sessions),
    activity: doc.activity[task.id] ?? [],
  }
}

/**
 * The whole board. `listed`: the managed sessions the targets list now, so the ones attached to no
 * task show as unassigned (never as new tasks).
 */
export function boardView(doc, { stateOf, now, timeZone, targets, listed, managerSessionId, taskIds }) {
  const attached = new Set(activeBindings(doc).map(sessionKey))
  const wanted = taskIds === undefined ? doc.tasks : doc.tasks.filter((task) => taskIds.includes(task.id))
  const held = doc.tasks.filter((task) => task.hold).length
  return {
    ok: true, revision: doc.revision, managerSessionId: managerSessionId ?? null, timeZone, now, paused: doc.paused,
    updater: doc.updater,
    imported: doc.imported && { ...doc.imported, held },
    // The old board could not be imported yet (no ownership proof): shown to the owner, retried at each start.
    cutoverBlocked: doc.cutoverBlocked ?? null,
    targets: targets.map(({ targetId, name, state }) => ({ targetId, name: name ?? null, state })),
    unassigned: listed.filter((session) => !attached.has(sessionKey(session)))
      .map(({ targetId, sessionId, title, state }) => ({ targetId, sessionId, title, state })),
    unfinished: unfinishedCount(doc),
    memos: doc.memos, watchHooks: savedWatches(doc).map(publicWatch),
    tasks: wanted.map((task) => taskView(doc, task, { stateOf })),
  }
}
