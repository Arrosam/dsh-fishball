/**
 * One-time imports into the per-session boards, never guessed:
 * - The old Fishball board (domain `fishball_taskboard`) goes only to the session named by core's
 *   durable manager record `<home>/fishball/chat.json`, and only after that session's own log is
 *   read cold and names the same id. Anything else keeps the old data untouched and imports
 *   nothing (quarantine). The target must still be empty, so a board is never merged into.
 *   Pending old completion reviews become reviews marked `legacy`, their tasks awaiting_review;
 *   the old automation settings are not carried over.
 * - A stored per-session row from before awaiting_review existed: each pending review's task moves
 *   to awaiting_review (reviews.js awaitStoredReviews), so no task keeps its old status beside a
 *   pending review. A converted review carries its `before` record, so this runs once per review.
 * - A native /goal of a live session becomes one task of that session's board (goal-takeover.md):
 *   keyed by (sessionId, goalId), so a repeated import never adds a second task, and the import
 *   latches a pause, because an imported goal is never permission to run.
 * Both imports write their stamp in the same commit as the data, so they are idempotent.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { GOAL, HOST, ID, LEGACY, LIMITS, LOG, NAMESPACE, STATUS, TASK_DEFAULTS } from './constants.js'
import { PAUSE } from './judge-constants.js'
import { assertDocument, codePoints } from './board.js'
import { readLegacy } from './store.js'
import { REVIEW_BY, awaitStoredReviews, fileReviews } from './reviews.js'

export const LEGACY_STATE = Object.freeze({ imported: 'imported', quarantined: 'quarantined', empty: 'empty' })
const WHY_NOT = Object.freeze({
  noRecord: 'no manager record', badRecord: 'unreadable manager record', noLog: 'the manager session log could not be verified',
  notEmpty: 'the manager session already has a board', unreadable: 'the old board could not be read',
})
/** The old auto-update's pending review status (its v2 envelope). */
const PENDING = LEGACY.pendingReview
const isEmptyRow = (row) => row.board.tasks.length === 0 && row.board.memos.length === 0 && row.board.revision === 0

/** The session id core's manager record names, or undefined. */
async function managerRecord(ctx) {
  const home = ctx.get(LEGACY.profileService)?.home
  if (typeof home !== 'string' || !path.isAbsolute(home)) return { why: WHY_NOT.noRecord }
  let text
  try { text = await readFile(path.join(home, LEGACY.record.directory, LEGACY.record.file), LEGACY.record.encoding) }
  catch { return { why: WHY_NOT.noRecord } }
  try {
    if (text.length > LEGACY.record.maxChars) throw new Error()
    const { sessionId } = JSON.parse(text)
    if (typeof sessionId !== 'string' || !HOST.sessionIdPattern.test(sessionId)) throw new Error()
    return { sessionId }
  } catch { return { why: WHY_NOT.badRecord } }
}

/** Whether the session's own durable log exists and names that id (a cold read: no agent is made). */
async function verifiedSession(ctx, sessionId) {
  const query = ctx.get(HOST.sessionQuery)
  if (typeof query?.inspectSession !== 'function') return false
  try { return await query.inspectSession(sessionId, (session) => session.header?.id === sessionId && session.seq > 0) === true }
  catch { return false }
}

/** Old pending reviews (v2 `auto.reviews`), as legacy reviews against the imported board: `{board, reviews}`. */
function legacyReviews(auto, board, at) {
  const pending = Array.isArray(auto?.reviews) ? auto.reviews.filter((review) => review?.status === PENDING && typeof review.taskId === 'string') : []
  const proposals = pending.map((review) => ({
    taskId: review.taskId,
    suggestion: Object.fromEntries(['status', 'progress'].filter((name) => review.suggestion?.[name] !== undefined).map((name) => [name, review.suggestion[name]])),
    ...(typeof review.evidence === 'string' ? { evidence: review.evidence } : {}),
  })).filter((item) => Object.keys(item.suggestion).length > 0)
  return fileReviews([], board, proposals, { by: REVIEW_BY.legacy, at, key: LEGACY.domain })
}

/**
 * Import the old Fishball board once. Never throws: a failure leaves the old data and the stamp
 * as they were, so the next start tries again.
 */
export async function importLegacy(ctx, store, { defineDomain, now }) {
  const log = ctx.logger(NAMESPACE)
  if (store.settings().legacy?.state === LEGACY_STATE.imported || store.settings().legacy?.state === LEGACY_STATE.empty) return
  const quarantine = (why) => {
    log.warn(LOG.legacyQuarantined, why)
    return store.change(undefined, (row, global) => ({ global: { ...global, legacy: { state: LEGACY_STATE.quarantined, why, at: now() } } })).catch(() => {})
  }
  let legacy
  try { legacy = await readLegacy(ctx, { defineDomain }) } catch { return quarantine(WHY_NOT.unreadable) }
  const { board, auto } = legacy
  if (board.revision === LEGACY.emptyRevision && board.tasks.length === 0 && board.memos.length === 0) {
    return store.change(undefined, (row, global) => ({ global: { ...global, legacy: { state: LEGACY_STATE.empty, at: now() } } })).catch(() => {})
  }
  const record = await managerRecord(ctx)
  if (record.why) return quarantine(record.why)
  if (!await verifiedSession(ctx, record.sessionId)) return quarantine(WHY_NOT.noLog)
  try {
    await store.change(record.sessionId, (row, global) => {
      if (!isEmptyRow(row)) return { global: { ...global, legacy: { state: LEGACY_STATE.quarantined, why: WHY_NOT.notEmpty, at: now() } } }
      const imported = assertDocument({ revision: board.revision + 1, tasks: board.tasks, memos: board.memos })
      const filed = legacyReviews(auto, imported, now())
      return {
        row: { ...row, board: filed.board, reviews: filed.reviews },
        global: { ...global, legacy: { state: LEGACY_STATE.imported, sessionId: record.sessionId, revision: board.revision, at: now() } },
      }
    })
    if (store.settings().legacy?.state === LEGACY_STATE.imported) log.info(LOG.legacyImported, record.sessionId)
    else log.warn(LOG.legacyQuarantined, WHY_NOT.notEmpty)
  } catch { /* storage refused: the old data stays and the next start tries again */ }
}

/**
 * Convert every stored row whose reviews predate awaiting_review (awaitStoredReviews). Runs at
 * start, before the routes and tools see a row. Never throws: a row storage refuses stays as it
 * is and is converted on the next start.
 */
export async function awaitPendingReviews(store, now) {
  for (const sessionId of store.sessions()) {
    try {
      await store.change(sessionId, (row) => {
        const next = awaitStoredReviews(row, now())
        return next === row ? {} : { row: next }
      })
    } catch { /* storage refused: converted on the next start */ }
  }
}

const clip = (text, max) => [...text].slice(0, max).join('')

/** The task a native goal becomes; its full objective stays in the note when the title is cut. */
function goalTask(goal, at) {
  const objective = goal.objective.trim()
  const title = clip(objective, LIMITS.titleChars.max)
  const facts = GOAL.importNote(goal.phase, goal.roundsStarted, goal.maxGoalRounds, goal.blockedReason?.message)
  const note = clip(codePoints(objective) > LIMITS.titleChars.max ? facts + '\n' + objective : facts, LIMITS.noteChars.max)
  const status = goal.phase === GOAL.blocked ? STATUS.blocked : TASK_DEFAULTS.status
  return { id: ID.task + randomUUID(), parentId: null, title, note, status, progress: TASK_DEFAULTS.progress, createdAt: at, updatedAt: at }
}

/**
 * Import the live session's native goal once (by goal id). A complete goal stays native history;
 * an active, paused or blocked one becomes a task and pauses the board's automation.
 */
export async function importGoal(ctx, store, agent, now) {
  const sessionId = agent.session.id
  // The goal is read inside the store queue, so a goal changed several times in a row (created and
  // completed at once, say) is imported by what it is when the import runs, not when it was asked.
  const read = () => { try { return ctx.get(GOAL.service)?.get(agent) } catch { return undefined } }
  try {
    await store.change(sessionId, (row) => {
      const goal = read()
      if (!goal || ![GOAL.active, GOAL.paused, GOAL.blocked].includes(goal.phase)) return {}
      const key = GOAL.importKey(goal.id)
      if (row.imports.includes(key) || row.board.tasks.length + 1 > LIMITS.tasks) return {}
      const at = now()
      const board = { ...row.board, revision: row.board.revision + 1, tasks: [...row.board.tasks, goalTask(goal, at)] }
      const control = { ...row.control, pause: { reason: PAUSE.goalImport, at }, generation: row.control.generation + 1, intent: null }
      return { row: { ...row, board, control, imports: [...row.imports, key] } }
    })
  } catch { /* storage refused: imported on the next attach */ }
}
