/**
 * The one-time cutover into Fishball's board (contract §8; cutover.md). It is a copy: it never
 * attaches a session, sends data to a model, starts a routine or wakes Fishball, and never changes
 * an old domain. Exactly one source is imported, in this order:
 * 1. the staging general board's row of the VERIFIED manager session (`taskboard_sessions`): core's
 *    durable manager record names it and that session's own log, read cold, names the same id;
 * 2. else the original Fishball-only board (`fishball_taskboard` v1 bare board or v2 `{board, auto}`).
 * Other sessions' rows are never read. Every imported task is held (no wake) until the owner enables
 * it; an imported in_progress is history with zero attachments; a pending review imports as the one
 * status awaiting_review with a review record. The import, its receipt and the cutover stamp are one
 * write, so a repeat imports nothing; a destination that already has content without a receipt is
 * a conflict and nothing is imported.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { CUTOVER, GENERAL, HOST, ID, IMPORT_SOURCE, LEGACY, LIMITS, LOG, NAMESPACE, REVIEW_BY, STATUS, STATUSES } from './constants.js'
import { GENERAL_SPEC, LEGACY_SPEC, isAbsentGlobal, readOld } from './store.js'
import { isRecord } from './board.js'

const WHY_NOT = Object.freeze({
  noRecord: 'no manager record', badRecord: 'unreadable manager record', noLog: 'the manager session log could not be verified',
  notEmpty: 'the board already has content without an import receipt', unreadable: 'an old board could not be read',
})
const FINGERPRINT = Object.freeze({ algorithm: 'sha256', encoding: 'hex' })
const TASK_KEYS = Object.freeze(['id', 'parentId', 'title', 'note', 'status', 'progress', 'createdAt', 'updatedAt'])
const hasContent = (board) => isRecord(board) && Array.isArray(board.tasks) && Array.isArray(board.memos) &&
  (board.tasks.length > 0 || board.memos.length > 0 || board.revision > LEGACY.emptyRevision)

/** The session id core's manager record names, or `{why}`. */
async function managerRecord(ctx) {
  const home = ctx.get(LEGACY.profileService)?.home
  if (typeof home !== 'string' || !path.isAbsolute(home)) return { why: WHY_NOT.noRecord }
  let text
  try { text = await readFile(path.join(home, LEGACY.record.directory, LEGACY.record.file), LEGACY.record.encoding) } catch { return { why: WHY_NOT.noRecord } }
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
  try { return await query.inspectSession(sessionId, (session) => session.header?.id === sessionId && session.seq > 0) === true } catch { return false }
}

/** One old task as a held board task; unknown fields are dropped, a structurally broken one is skipped by the caller. */
function heldTask(task, status, at) {
  return { ...Object.fromEntries(TASK_KEYS.map((key) => [key, task[key]])), status, version: LIMITS.firstVersion, hold: true, updatedAt: task.updatedAt ?? at }
}
const validTask = (task) => isRecord(task) && typeof task.id === 'string' && typeof task.title === 'string' && STATUSES.includes(task.status)

/** The import: tasks held, pending reviews as awaiting_review with a review record. */
function imported(board, pendingTaskIds, source, sourceRevision, at, newId) {
  const kept = board.tasks.filter(validTask)
  // A task whose parent was not importable keeps its place at the top level rather than dangling,
  // so the owner's later saves (which check every parent) still work.
  const ids = new Set(kept.map((task) => task.id))
  const tasks = kept.map((task) => (task.parentId === null || ids.has(task.parentId) ? task : { ...task, parentId: null })).map((task) => heldTask(task, pendingTaskIds.has(task.id) && task.status !== STATUS.done && task.status !== STATUS.dropped ? STATUS.awaitingReview : task.status, at))
  const reviews = tasks.filter((task) => task.status === STATUS.awaitingReview).map((task) => ({
    reviewId: newId(ID.review), taskId: task.id, taskVersion: task.version,
    snapshot: { title: task.title, note: task.note, progress: task.progress }, by: REVIEW_BY.import, at, resolved: null,
  }))
  const fingerprint = createHash(FINGERPRINT.algorithm).update(JSON.stringify(board)).digest(FINGERPRINT.encoding)
  return { tasks, memos: board.memos.filter((memo) => isRecord(memo) && typeof memo.id === 'string'), reviews, imported: { source, sourceRevision, fingerprint, at } }
}

/** The chosen source: `{board, pending: Set<taskId>, source}`, `{none: true}`, or `{why}`. */
async function chooseSource(ctx, deps) {
  const record = await managerRecord(ctx)
  // A manager record whose session cannot be proved: its row may hold the canonical board, so no
  // other source may be imported in its place (cutover.md §1: without ownership proof, keep the data
  // untouched and retry); the next start tries again.
  if (record.why === WHY_NOT.badRecord) return { why: WHY_NOT.badRecord }
  if (!record.why && !await verifiedSession(ctx, record.sessionId)) return { why: WHY_NOT.noLog }
  if (!record.why) {
    const general = await readOld(ctx, deps, GENERAL_SPEC, (domain) => domain.table(GENERAL.table).get(record.sessionId))
    if (general.failed) return { why: WHY_NOT.unreadable }
    const row = general.value
    if (row !== undefined && hasContent(row.board)) {
      // The general board's own awaiting_review tasks already carry their single status; a review
      // stored before that change (no `before`) still names its task.
      const pending = new Set((row.reviews ?? []).map((review) => review?.taskId).filter((id) => typeof id === 'string'))
      return { board: row.board, pending, source: IMPORT_SOURCE.general }
    }
  }
  const legacy = await readOld(ctx, deps, LEGACY_SPEC, (domain) => domain.global.get())
  if (legacy.failed) return { why: WHY_NOT.unreadable }
  const value = legacy.value
  if (isAbsentGlobal(value)) return { none: true }
  const board = Object.hasOwn(value, 'board') ? value.board : value
  if (!hasContent(board)) return { none: true }
  const reviews = Array.isArray(value.auto?.reviews) ? value.auto.reviews : []
  const pending = new Set(reviews.filter((review) => review?.status === LEGACY.pendingReview).map((review) => review.taskId))
  return { board, pending, source: IMPORT_SOURCE.legacy }
}

/**
 * Run the cutover once (`doc.cutover` set means done). Never throws: a failure leaves everything as
 * it was, and the next start tries again.
 */
export async function cutover(ctx, store, { defineDomain, now, newId }) {
  const log = ctx.logger(NAMESPACE)
  if (store.read().cutover !== null) return
  let chosen
  try { chosen = await chooseSource(ctx, { defineDomain }) } catch { chosen = { why: WHY_NOT.unreadable } }
  // An unreadable or unproved source is retried at the next start rather than stamped (the owner's
  // data may still arrive); meanwhile the owner sees why (cutover.md §1: report the blocker).
  if (chosen.why) {
    log.warn(LOG.cutover, CUTOVER.blocked, chosen.why)
    await store.change((doc) => (doc.cutoverBlocked?.why === chosen.why ? {} : { doc: { ...doc, cutoverBlocked: { why: chosen.why, at: now() } } })).catch(() => {})
    return
  }
  try {
    await store.change((doc) => {
      if (doc.cutover !== null) return {}
      const at = now()
      if (chosen.none) return { doc: { ...doc, cutoverBlocked: null, cutover: { state: CUTOVER.empty, at } } }
      if (doc.tasks.length > 0 || doc.memos.length > 0) return { doc: { ...doc, cutover: { state: CUTOVER.conflict, why: WHY_NOT.notEmpty, at } } }
      const copy = imported(chosen.board, chosen.pending, chosen.source, chosen.board.revision, at, newId)
      return { doc: { ...doc, cutoverBlocked: null, tasks: copy.tasks, memos: copy.memos, reviews: copy.reviews, imported: copy.imported, cutover: { state: CUTOVER.imported, at } } }
    })
    const state = store.read().cutover
    // Both placeholders always get a word: an empty argument leaves the logger's %s unformatted.
    log.info(LOG.cutover, state?.state ?? CUTOVER.conflict, state?.why ?? store.read().imported?.source ?? state?.state ?? CUTOVER.conflict)
  } catch { /* storage refused: the next start tries again */ }
}
