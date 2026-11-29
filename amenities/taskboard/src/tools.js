/**
 * The board's tools (docs/plugins/fishball-taskboard.md §3), registered in every agent's own scope:
 * each call resolves the board of the calling agent's session (`exec.agent`), and refuses unless
 * that agent is still the registry's current agent for its session, so a board is never written
 * from another session or from a disposed agent. A refusal is the returned value
 * `{ok: false, code, field?}`; the tools never throw.
 * No entrance completes a task by itself: a done or 100% from a tool becomes a completion review
 * that only the board's owner (the user, in the UI) can confirm (reviews.js). Filing it moves the
 * task to awaiting_review, which the agent can neither set nor change; it may only withdraw it.
 */
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { AGENT_STATUSES, CODE, LIMITS, OPEN_STATUSES, STATUS, TASK_DEFAULTS, TOOL } from './constants.js'
import { addTasks, isAwaitingReview, isRecord, refusal, refusalValue, updateTask, changeMemo, viewOf, withRevision } from './board.js'
import { completionOf, fileReviews, publicReviews, pruneReviews, resolveReview, REVIEW_BY } from './reviews.js'

const statuses = AGENT_STATUSES.join(' | ')
const AWAITING = STATUS.awaitingReview
const TEXT = Object.freeze({
  read: `Read this session's task board: every task (a tree by parentId), every memo and the pending completion reviews (each task with one is ${AWAITING}). The board belongs to this session only; unfinished means ${OPEN_STATUSES.join(', ')}. The user can view and edit it at any time.`,
  add: `Add tasks to this session's task board. To break a goal into subtasks, pass the goal's id as parentId and the subtasks as tasks; each item may hold its own subtasks (at most ${LIMITS.depth} levels in all). One invalid item refuses the whole call and adds nothing. A done status or 100% progress is not written: it files a completion review for the user and the task becomes ${AWAITING}. You cannot set ${AWAITING} yourself.`,
  tasks: `A JSON array (not a string) of 1 or more items {title, note?, status?, progress?, subtasks?}: title 1–${LIMITS.titleChars.max} characters, note up to ${LIMITS.noteChars.max}, status ${statuses} (default todo), progress a whole number ${LIMITS.progress.min}–${LIMITS.progress.max} (default ${LIMITS.progress.min}).`,
  parentId: 'Optional: the id of an existing task to add these under; omit for the top level.',
  update: `Update one task's title, note, status or progress. Give the id and at least one field. Status and progress are independent; you cannot delete a task (set dropped), only the user can. Setting done or 100% does not complete the task: it files a completion review and the task becomes ${AWAITING} until the user confirms it (done) or it is rejected (back to its earlier status and progress). You cannot set ${AWAITING}, and a task that is ${AWAITING} cannot be updated (refused awaiting-review); withdraw its review with ${TOOL.resolveReview} first if the work is not finished.`,
  id: 'The task id (t_…).',
  required: 'Required. ',
  title: `1–${LIMITS.titleChars.max} characters.`,
  note: `Up to ${LIMITS.noteChars.max} characters; replaces the note.`,
  status: statuses + '.',
  progress: `A whole number ${LIMITS.progress.min}–${LIMITS.progress.max} (percent).`,
  memo: `Your memo pad: without id, add a memo (text); with id and text, replace that memo's text; with id and delete: true, delete it. Text 1–${LIMITS.memoChars.max} characters.`,
  memoId: 'The memo id (m_…); omit to add a memo.',
  memoText: 'The memo text.',
  memoDelete: 'true: delete the memo with this id.',
  review: `Withdraw a pending completion review (decision "reject") when its task is not actually finished: the task leaves ${AWAITING} and returns to the status and progress it had before. Only the user can confirm a review (the task then becomes done).`,
  reviewId: 'The reviewId from taskboard_read.',
  reviewVersion: 'The reviewVersion from taskboard_read.',
  baseRevision: 'The current board revision from taskboard_read.',
  decision: '"reject".',
})

// defineTool rejects schema violations before execute with its own ToolArgsError, not this tool's
// typed refusal. So no field is marked required and each is typed `json`: the board rules check them.
const FIELD = (description) => ({ type: 'json', description })
const JSON_OUTPUT = Object.freeze({ type: 'json' })
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
const newId = (prefix) => prefix + randomUUID()

/** Split a write's completion fields off: they become a review, the rest is written. */
function withoutCompletion(fields) {
  const suggestion = completionOf(fields)
  if (suggestion === undefined) return { fields }
  const kept = { ...fields }
  if (suggestion.status !== undefined) delete kept.status
  if (suggestion.progress !== undefined) delete kept.progress
  return { fields: kept, suggestion }
}

/**
 * A value as the model meant it. Every parameter's schema is an unconstrained JSON node (so a wrong
 * shape gets this tool's typed refusal, not DSH's ToolArgsError), which exports no JSON type, and
 * some models then send every value JSON-encoded as a string (the lab model agnes-2.5-flash, the
 * 2026-11-29 E2E: `tasks: "[…]"`, `progress: "50"`, `delete: "true"`). A string is decoded only
 * when it encodes a value of the kind the field takes; text fields stay text, and anything else is
 * passed on and refused as before.
 */
const DECODES = Object.freeze({
  tasks: Array.isArray,
  progress: Number.isInteger,
  delete: (value) => typeof value === 'boolean',
})
function decoded(name, value) {
  const wanted = DECODES[name]
  if (wanted === undefined || typeof value !== 'string') return value
  try { const parsed = JSON.parse(value); return wanted(parsed) ? parsed : value } catch { return value }
}
/** Each argument decoded (decoded()); items of `tasks` and their subtasks too. */
function decodedArgs(args) {
  if (!isRecord(args)) return args
  const out = Object.fromEntries(Object.entries(args).map(([name, value]) => [name, decoded(name, value)]))
  if (Array.isArray(out.tasks)) out.tasks = out.tasks.map(decodedArgs)
  if (Array.isArray(out.subtasks)) out.subtasks = out.subtasks.map(decodedArgs)
  else if (Object.hasOwn(out, 'subtasks')) {
    const subtasks = decoded('tasks', out.subtasks)
    out.subtasks = Array.isArray(subtasks) ? subtasks.map(decodedArgs) : subtasks
  }
  return out
}

/** addTasks with each item's completion fields replaced by the defaults and collected as proposals. */
function addWithReviews(board, args, at) {
  const proposals = []
  // Pre-order (an item before its subtasks), the order addTasks appends the created tasks in.
  const strip = (items) => Array.isArray(items) ? items.map((item) => {
    if (!isRecord(item)) return item
    const { fields, suggestion } = withoutCompletion(item)
    proposals.push(suggestion)
    const next = { ...fields, ...(suggestion?.progress !== undefined ? { progress: TASK_DEFAULTS.progress } : {}) }
    if (item.subtasks !== undefined) next.subtasks = strip(item.subtasks)
    return next
  }) : items
  const tasks = strip(args?.tasks)
  const result = addTasks(board, isRecord(args) ? { ...args, ...(args.tasks === undefined ? {} : { tasks }) } : args, at, newId)
  const filed = result.board.tasks.slice(board.tasks.length).flatMap((task, index) => proposals[index] ? [{ taskId: task.id, suggestion: proposals[index] }] : [])
  return { ...result, filed }
}

function updateWithReview(board, args, at) {
  if (!isRecord(args)) throw refusal(CODE.invalidInput)
  if (typeof args.id !== 'string') throw refusal(CODE.invalidInput, 'id')
  // Awaiting review waits on the owner: the agent changes nothing of it (not even its title or a
  // second done), so what the owner confirms is what was filed. A reject reopens it.
  const current = board.tasks.find((task) => task.id === args.id)
  if (current !== undefined && isAwaitingReview(current)) throw refusal(CODE.awaitingReview, 'id')
  const { fields, suggestion } = withoutCompletion(args)
  const writes = Object.keys(fields).some((key) => key !== 'id')
  if (suggestion !== undefined && current === undefined) throw refusal(CODE.notFound, 'id')
  const result = writes || suggestion === undefined ? updateTask(board, fields, at) : { board, task: board.tasks.find((task) => task.id === args.id) }
  return { ...result, filed: suggestion === undefined ? [] : [{ taskId: args.id, suggestion }] }
}

/**
 * @param options.store - the row's store (store.js).
 * @param options.ownerOf - `(agent) => sessionId | undefined`: the session whose board the calling
 *   agent may use, or undefined when it is not the registry's current agent.
 * @param options.onWrite - `(sessionId, taskIds)` after a committed tool write (progress.js).
 * @param options.now - epoch milliseconds.
 */
export function createTools({ store, ownerOf, onWrite = () => {}, now = Date.now }) {
  const guarded = (work) => async (args, exec) => {
    const sessionId = ownerOf(exec?.agent)
    if (sessionId === undefined) return { ok: false, code: CODE.noSession }
    try { return await work(sessionId, decodedArgs(args ?? {})) } catch (error) { return refusalValue(error) }
  }
  /** Report a committed write's changed tasks (progress.js counts only this turn's own writes). */
  const reportWrite = (sessionId, before, after) => {
    const touched = after.board.tasks.filter((task) => before.board.tasks.find((old) => old.id === task.id) !== task).map((task) => task.id)
    if (touched.length > 0) onWrite(sessionId, touched)
  }
  /** One change of the session's row: the rule returns `{board, filed?, ...result}`. */
  const changing = (rule) => guarded(async (sessionId, args) => {
    const at = now()
    const { before, after, result } = await store.change(sessionId, (row) => {
      const { board: written, filed = [], ...rest } = rule(row.board, args, at)
      if (written === row.board && filed.length === 0) return rest
      // The write and its review filing (the task to awaiting_review) commit as one revision.
      const next = fileReviews(row.reviews, written, filed, { by: REVIEW_BY.tool, at, key: [written.revision, at] })
      const board = withRevision(row.board, next.board)
      // A completion of a closed or awaiting task files nothing: then nothing is written at all.
      if (board === row.board && next.reviews === row.reviews) return rest
      // The returned task is the committed one (awaiting_review once its review is filed).
      const task = rest.task && board.tasks.find((item) => item.id === rest.task.id)
      return { row: { ...row, board, reviews: pruneReviews(next.reviews, board) }, ...rest, ...(task ? { task } : {}), reviewRequested: filed.map((item) => item.taskId).filter((id) => board.tasks.some((item) => item.id === id && isAwaitingReview(item))) }
    })
    reportWrite(sessionId, before, after)
    const { reviewRequested = [], ...rest } = result
    return { ok: true, revision: after.board.revision, ...rest, ...(reviewRequested.length ? { reviewRequested } : {}) }
  })
  const tool = (name, description, parameters, execute) => defineTool({ name, description, parameters, output: { schema: JSON_OUTPUT, render }, execute })
  return [
    tool(TOOL.read, TEXT.read, {}, guarded(async (sessionId, args) => {
      if (Object.keys(args).length) throw refusal(CODE.invalidInput, Object.keys(args)[0])
      const row = store.row(sessionId)
      return { ok: true, ...viewOf(row.board), reviews: publicReviews(row.reviews) }
    })),
    tool(TOOL.add, TEXT.add, { tasks: FIELD(TEXT.required + TEXT.tasks), parentId: FIELD(TEXT.parentId) }, changing(addWithReviews)),
    tool(TOOL.update, TEXT.update, {
      id: FIELD(TEXT.required + TEXT.id), title: FIELD(TEXT.title), note: FIELD(TEXT.note), status: FIELD(TEXT.status), progress: FIELD(TEXT.progress),
    }, changing(updateWithReview)),
    tool(TOOL.memo, TEXT.memo, { id: FIELD(TEXT.memoId), text: FIELD(TEXT.memoText), delete: FIELD(TEXT.memoDelete) }, changing((board, args, at) => changeMemo(board, args, at, newId))),
    tool(TOOL.resolveReview, TEXT.review, { reviewId: FIELD(TEXT.reviewId), expectedReviewVersion: FIELD(TEXT.reviewVersion),
      baseRevision: FIELD(TEXT.baseRevision), decision: FIELD(TEXT.decision) }, guarded(async (sessionId, args) => {
      // The executor never approves its own work: the model may only withdraw a review.
      const { before, after, result } = await store.change(sessionId, (row) => {
        const resolved = resolveReview(row.board, row.reviews, args, { at: now(), owner: false })
        return { row: { ...row, board: resolved.board, reviews: resolved.reviews }, reviewId: resolved.reviewId }
      })
      reportWrite(sessionId, before, after)
      return { ok: true, revision: after.board.revision, ...result }
    })),
  ]
}