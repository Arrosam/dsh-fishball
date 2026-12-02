/**
 * The one-time cutover into Fishball's board (contract §8; cutover.md). It is a copy: it never
 * attaches a session, sends data to a model, starts a routine or wakes Fishball, and never changes
 * an old domain. Exactly one source is imported, in this order:
 * 1. the staging general board's row of the VERIFIED manager session (`taskboard_sessions`): core's
 *    durable manager record names it and that session's own log, read cold, names the same id;
 * 2. else the original Fishball-only board (`fishball_taskboard` v1 bare board or v2 `{board, auto}`).
 * Other sessions' rows are never read. Every imported task is held (no wake) until the owner enables
 * it; an imported in_progress is history with zero attachments. There is no review queue any more
 * (the user, 2026-11-29: nothing waits for the owner's confirmation), so an old pending review is
 * resolved by applying its suggested change directly, logged in the task's activity
 * (`applyPendingReviews`); a board stored with a `reviews` list loses it the same way at open
 * (`settleStoredReviews`). The import, its receipt and the cutover stamp are one
 * write, so a repeat imports nothing; a destination that already has content without a receipt is
 * a conflict and nothing is imported.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ACTIVITY, CUTOVER, GENERAL, HOST, IMPORT_SOURCE, LEGACY, LIMITS, LOG, NAMESPACE, STATUSES, TEXT, STORE, STATUS, CLOSED_STATUSES, BLOCKED_REASON } from './constants.js'
import { GENERAL_SPEC, LEGACY_SPEC, emptyDoc, isAbsentGlobal, readOld, schemaOf } from './store.js'
import { isProgress, isRecord, revisedTask } from './board.js'
import { isActive, sessionKey, withActivity } from './tasks.js'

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

/** The task fields an old review suggested: a known status and/or a valid progress; anything else is ignored. */
function suggestedFields(review) {
  const suggestion = isRecord(review.suggestion) ? review.suggestion : {}
  const progress = suggestion.progress
  return {
    ...(STATUSES.includes(suggestion.status) ? { status: suggestion.status } : {}),
    ...(isProgress(progress) ? { progress } : {}),
  }
}

/**
 * Resolve old pending reviews by applying each one's suggested change to its task directly (the
 * user, 2026-11-29), with one activity line per review naming what changed ("kept" when it suggested
 * nothing new, e.g. a review that only recorded an awaiting_review the task keeps). A review whose
 * task is not on the board is dropped. Returns `{tasks, activity}` of the document.
 */
export function applyPendingReviews(doc, reviews, at) {
  let next = doc
  for (const review of reviews.filter((item) => isRecord(item) && typeof item.taskId === 'string')) {
    const index = next.tasks.findIndex((task) => task.id === review.taskId)
    if (index < 0) continue
    const task = next.tasks[index]
    const fields = suggestedFields(review)
    const changes = Object.entries(fields).filter(([name, value]) => task[name] !== value).map(([name, value]) => TEXT.reviewField(name, task[name], value))
    next = withActivity({ ...next, tasks: next.tasks.with(index, revisedTask(task, fields, at)) }, task.id, ACTIVITY.review, TEXT.reviewApplied(changes), at)
  }
  return next
}

/** The import: tasks held, the source's pending reviews applied directly. */
function imported(board, pendingReviews, source, sourceRevision, at) {
  const kept = board.tasks.filter(validTask)
  // A task whose parent was not importable keeps its place at the top level rather than dangling,
  // so the owner's later saves (which check every parent) still work.
  const ids = new Set(kept.map((task) => task.id))
  const tasks = kept.map((task) => (task.parentId === null || ids.has(task.parentId) ? task : { ...task, parentId: null })).map((task) => heldTask(task, task.status, at))
  const applied = applyPendingReviews({ tasks, activity: {} }, pendingReviews, at)
  const fingerprint = createHash(FINGERPRINT.algorithm).update(JSON.stringify(board)).digest(FINGERPRINT.encoding)
  return { tasks: applied.tasks, activity: applied.activity, memos: board.memos.filter((memo) => isRecord(memo) && typeof memo.id === 'string'), imported: { source, sourceRevision, fingerprint, at } }
}

/**
 * A board stored before the review queue was removed may still carry `reviews`: its open ones are
 * applied directly (applyPendingReviews) and the list is dropped, in one write. Runs at every open;
 * a board without the list is left as it is, so this is a no-op after the first run. Never throws.
 */
export async function settleStoredReviews(store, now) {
  await store.change((doc) => {
    if (!Object.hasOwn(doc, LEGACY.reviewsField)) return {}
    const open = Array.isArray(doc.reviews) ? doc.reviews.filter((review) => review?.resolved === null) : []
    const { reviews: _dropped, ...rest } = applyPendingReviews(doc, open, now())
    return { doc: rest }
  }).catch(() => { /* storage refused: the next start tries again */ })
}

/** The chosen source: `{board, pending: review[], source}`, `{none: true}`, or `{why}`. */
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
      // The general board kept only pending reviews (a decided one was removed); each carries its
      // `suggestion` (status done and/or progress 100), applied directly on import.
      const pending = Array.isArray(row.reviews) ? row.reviews : []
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
  const pending = reviews.filter((review) => review?.status === LEGACY.pendingReview)
  return { board, pending, source: IMPORT_SOURCE.legacy }
}

const BEFORE_SCOPE = Object.freeze({
  name: STORE.previousDomain, version: STORE.version, tables: {},
  global: { schema: schemaOf((value) => { if (!isRecord(value)) throw new Error(WHY_NOT.unreadable); return value }), initial: {} },
})
const LEGACY_COPY = Object.freeze({
  detach: 'migration-conflict', feedback: 'userFeedback', legacyResult: 'No result summary was recorded.',
  wait: 'The attached session was waiting for the owner.', expired: 'The previous routine expired.',
  unblock: 'This legacy task had no unblock condition. Tell Fishball how to continue.',
})

function migrate(doc, source, at) {
  const claims = new Map()
  const open = new Set(doc.tasks.filter((task) => !CLOSED_STATUSES.includes(task.status)).map((task) => task.id))
  for (const binding of doc.bindings.filter(isActive)) {
    const key = sessionKey(binding)
    const group = claims.get(key) ?? []
    group.push(binding)
    claims.set(key, group)
  }
  const conflicts = [...claims.values()].filter((group) => new Set(group.map(({ taskId }) => taskId)).size > 1)
  const rejected = new Set(conflicts.flatMap((group) => group.map(({ bindingId }) => bindingId)))
  const affected = new Set(conflicts.flatMap((group) => group.map(({ taskId }) => taskId)))
  const bindings = doc.bindings.map((binding) => isActive(binding) && (rejected.has(binding.bindingId) || !open.has(binding.taskId))
    ? { ...binding, endedAt: at, endReason: LEGACY_COPY.detach } : binding)
  const tasks = doc.tasks.map((task) => {
    const attached = bindings.filter((binding) => binding.taskId === task.id && isActive(binding))
    const { blockedReason, ...base } = task
    if (task.status === STATUS.blocked) {
      const native = blockedReason === BLOCKED_REASON.waitingForOwner && attached.length > 0
      const id = 'legacy-block:' + task.id
      const reason = native ? LEGACY_COPY.wait : blockedReason === BLOCKED_REASON.routineExpired ? LEGACY_COPY.expired + ' ' + LEGACY_COPY.unblock : LEGACY_COPY.unblock
      return revisedTask(base, { block: { id, reason, hook: { kind: LEGACY_COPY.feedback, requestId: id, ...(native ? { native, bindingIds: attached.map(({ bindingId }) => bindingId) } : {}) } } }, at)
    }
    if (task.status === STATUS.awaitingReview) {
      const report = attached.map(({ lastReport }) => lastReport).filter((item) => item?.text?.trim() && !item.truncated).sort((a, b) => b.at - a.at)[0]
      return revisedTask(base, { review: { id: 'legacy-review:' + task.id, whatToReview: task.note?.trim() || task.title, resultSummary: report?.text ?? LEGACY_COPY.legacyResult, legacy: true, approvalBlocked: !report, createdAt: task.updatedAt ?? at } }, at)
    }
    return task.status === STATUS.inProgress && affected.has(task.id) && attached.length === 0 ? revisedTask(base, { status: STATUS.todo }, at) : base
  })
  return {
    ...doc, tasks, bindings, archivedRoutines: doc.routines, routines: {}, wakes: {}, stops: null, heldStop: null,
    outbox: doc.outbox.filter((item) => item.owner || !item.wake),
    migrationConflicts: conflicts.map(([binding, ...rest]) => ({ targetId: binding.targetId, endpointEpoch: binding.endpointEpoch, sessionId: binding.sessionId, taskIds: [...new Set([binding, ...rest].map(({ taskId }) => taskId))] })),
    migration: { source, sourceRevision: doc.revision, fingerprint: createHash(FINGERPRINT.algorithm).update(JSON.stringify(doc)).digest(FINGERPRINT.encoding), at },
  }
}

/** The v1 domain is only read. The v2 copy and its receipt are published in one write. */
export async function cutover(ctx, store, { defineDomain, now }) {
  if (store.read().migration !== null) return true
  const deps = { defineDomain }
  try {
    const old = await readOld(ctx, deps, BEFORE_SCOPE, (domain) => domain.global.get())
    if (old.failed) throw new Error(WHY_NOT.unreadable)
    const current = old.value
    const absent = isAbsentGlobal(current)
    if (!absent && (!Array.isArray(current.tasks) || !Array.isArray(current.memos) || !Array.isArray(current.bindings) || !Number.isSafeInteger(current.revision))) throw new Error(WHY_NOT.unreadable)
    const at = now()
    const base = emptyDoc()
    let source = STORE.previousDomain
    let copy
    if (!absent && (hasContent(current) || current.cutover)) {
      const { reviews, ...previous } = current
      copy = { ...base, ...previous }
      if (Array.isArray(reviews)) copy = applyPendingReviews(copy, reviews.filter((review) => review?.resolved === null), at)
    } else {
      const chosen = await chooseSource(ctx, deps)
      if (chosen.why) throw new Error(chosen.why)
      source = chosen.source ?? CUTOVER.empty
      copy = chosen.none ? base : { ...base, ...imported(chosen.board, chosen.pending, chosen.source, chosen.board.revision, at) }
    }
    const snapshot = migrate(copy, source, at)
    await store.change((doc) => {
      if (doc.migration !== null) return {}
      if (hasContent(doc)) throw new Error(WHY_NOT.notEmpty)
      return { doc: { ...snapshot, cutoverBlocked: null, cutover: { state: source === CUTOVER.empty ? CUTOVER.empty : CUTOVER.imported, at } }, initialRevision: snapshot.revision }
    })
    return true
  } catch (error) {
    ctx.logger(NAMESPACE).warn(LOG.cutover, CUTOVER.blocked, error.message)
    await store.change((doc) => ({ doc: { ...doc, cutoverBlocked: { why: error.message, at: now() } } })).catch(() => {})
    return false
  }
}
