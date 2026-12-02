/**
 * The board as Fishball's read tool, the owner's routes and the page-stream topic show it (contract
 * §3 TaskView, §4). Pure: the caller passes the clock, the observed session states and the zone.
 */
import { BLOCKED_REASON, DELIVERY, SESSION_STATE, WAKING_STATUSES } from './constants.js'
import { reminderView } from './task-reminders.js'
import { unfinishedCount } from './board.js'
import { allowedTargets, lockView } from './rules.js'
import { isEligible } from './wake.js'
import { isExpired, localDay, routineOpensAt, usedOn } from './routine.js'
import { activeBindings, anyIn, sessionKey, sessionsOf } from './tasks.js'

/** The wake line's states (the UI's vocabulary). */
export const WAKE_STATE = Object.freeze({
  due: 'due', waiting: 'waiting', running: 'running', unknown: 'unknown', notActionable: 'not-actionable',
  held: 'held', expired: 'expired', paused: 'paused',
  /** An attached session waits on the owner: the task is blocked and never wakes (the card's "Waiting for you"). */
  waitingForOwner: 'waiting-for-owner',
})

function wakeOf(doc, task, sessions, routine, { now, timeZone }) {
  const wake = doc.wakes[task.id] ?? { issued: [] }
  const lastAt = wake.issued.at(-1)
  // `reason` is the state itself, or the routine gate that holds a waiting task (contract §4: "the next eligible time and its reason").
  // A reserved wake that core has not confirmed is shown, not retried as a new one (proposal: "delivery unconfirmed").
  const unconfirmed = doc.outbox.some((item) => item.unconfirmed && item.taskIds?.includes(task.id))
  const at = (state, opening = {}) => ({
    state, reason: opening.reason ?? state, ...(opening.at === undefined ? {} : { nextAt: opening.at }), ...(lastAt === undefined ? {} : { lastAt }),
    ...(unconfirmed ? { delivery: DELIVERY.unconfirmed } : {}),
  })
  if (task.hold) return at(WAKE_STATE.held)
  if (anyIn(sessions, SESSION_STATE.waiting)) return at(WAKE_STATE.waitingForOwner)
  if (routine && isExpired(routine, now) || task.blockedReason === BLOCKED_REASON.routineExpired) return at(WAKE_STATE.expired)
  if (!WAKING_STATUSES.includes(task.status)) return at(WAKE_STATE.notActionable)
  if (anyIn(sessions, SESSION_STATE.running)) return at(WAKE_STATE.running)
  if (anyIn(sessions, SESSION_STATE.unknown)) return at(WAKE_STATE.unknown)
  if (doc.paused) return at(WAKE_STATE.paused)
  if (!isEligible({ task, sessions, todoVersion: wake.todoVersion })) return at(WAKE_STATE.notActionable)
  if (!routine) return at(WAKE_STATE.due)
  const opening = routineOpensAt(routine, { ...wake, eligibleSince: wake.eligibleSince ?? now }, now, timeZone)
  return opening.at <= now ? at(WAKE_STATE.due) : at(WAKE_STATE.waiting, opening)
}

const routineView = (routine, wake, { now, timeZone }) => ({
  ...routine,
  today: { date: localDay(now, timeZone), used: usedOn(wake?.issued ?? [], now, timeZone), limit: routine.maxWakesPerDay },
})

/** One task as the read tool and the UI show it. */
export function taskView(doc, task, { stateOf, now, timeZone }) {
  const sessions = sessionsOf(doc, task.id, stateOf)
  const routine = doc.routines[task.id]
  const lock = lockView(task, sessions)
  const { review, ...fields } = task
  const publicReview = review && Object.fromEntries(Object.entries(review).filter(([key]) => key !== 'work'))
  return {
    ...fields, ...(publicReview ? { review: publicReview } : {}), sessions, reminders: (doc.reminders ?? []).filter(({ taskId }) => taskId === task.id).map((reminder) => reminderView(reminder, task)),
    watches: (doc.watches ?? []).filter(({ taskId }) => taskId === task.id).map(({ grant, ...watch }) => watch), allowed: allowedTargets(task, sessions),
    ...(lock ? { lock } : {}),
    ...(routine ? { routine: routineView(routine, doc.wakes[task.id], { now, timeZone }) } : {}),
    wake: wakeOf(doc, task, sessions, routine, { now, timeZone }),
    activity: doc.activity[task.id] ?? [],
  }
}

/**
 * The whole board. `listed`: the managed sessions the targets list now, so the ones attached to no
 * task show as unassigned (never as new tasks).
 */
export function boardView(doc, { stateOf, now, timeZone, targets, listed, managerSessionId, taskIds, boardHost, boardOrigins }) {
  const attached = new Set(activeBindings(doc).map(sessionKey))
  const wanted = taskIds === undefined ? doc.tasks : doc.tasks.filter((task) => taskIds.includes(task.id))
  const held = doc.tasks.filter((task) => task.hold).length
  return {
    ok: true, revision: doc.revision, managerSessionId: managerSessionId ?? null, timeZone, now, paused: doc.paused,
    boardHost, boardOrigins, updater: doc.updater, migrationConflicts: doc.migrationConflicts,
    imported: doc.imported && { ...doc.imported, held },
    // The old board could not be imported yet (no ownership proof): shown to the owner, retried at each start.
    cutoverBlocked: doc.cutoverBlocked ?? null,
    targets: targets.map(({ targetId, name, state }) => ({ targetId, name: name ?? null, state })),
    unassigned: listed.filter((session) => !attached.has(sessionKey(session)))
      .map(({ targetId, sessionId, title, state }) => ({ targetId, sessionId, title, state })),
    unfinished: unfinishedCount(doc),
    memos: doc.memos,
    tasks: wanted.map((task) => taskView(doc, task, { stateOf, now, timeZone })),
  }
}
