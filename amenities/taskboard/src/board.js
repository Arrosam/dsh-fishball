/**
 * The board's task and memo rules (contract §2–§3): field bounds, the task tree, Fishball's add /
 * update / memo (the owner's whole-board save was removed on 2026-11-30: the board is read-only to the
 * owner but for Drop and Reopen, owner.js). Each takes the board document and returns the next
 * one, or the same object when nothing changes, so the store commits nothing for a no-op; the store
 * adds the revision. A refusal throws `{code, field?}`, or a transition refusal (rules.js) carried
 * whole. Pure: `at` (epoch ms), `newId(prefix)` and `sessionsOf(taskId)` (the observed state of the
 * task's active attached sessions) come from the caller.
 */
import { CLOSED_STATUSES, CODE, ID, LIMITS, STATUS, STATUSES, TASK_DEFAULTS, TRANSITION_CODE, TRANSITION_HINT } from './constants.js'
import { normalizeBlock } from './blocks.js'
import { transitionRefusal } from './rules.js'
import { normalizeReview } from './reviews.js'
import { armWatch } from './watches.js'

const FIELD = Object.freeze({
  memo: Object.freeze(['id', 'text', 'createdAt', 'updatedAt']),
  addItem: Object.freeze(['title', 'note', 'status', 'progress', 'subtasks']),
  addArgs: Object.freeze(['tasks', 'parentId']),
  update: Object.freeze(['title', 'note', 'status', 'progress']),
  updateArgs: Object.freeze(['id', 'title', 'note', 'status', 'progress', 'expectedVersion', 'block', 'review', 'watch']),
  memoArgs: Object.freeze(['id', 'text', 'delete']),
})

export const refusal = (code, field, cause) => Object.assign(new Error(code, { cause }), { code, ...(field === undefined ? {} : { field }) })
const refuse = (code, field) => { throw refusal(code, field) }
export const invalid = (field) => refuse(CODE.invalidInput, field)
/** A transition refusal (rules.js) as a thrown error that keeps its whole value. */
export const transitionError = (value) => Object.assign(new Error(value.code), { code: value.code, transition: value })

export const extraKey = (record, keys) => Object.keys(record).find((key) => !keys.includes(key))

function checkFields(record, keys, field) {
  if (!isRecord(record)) invalid(field)
  const extra = extraKey(record, keys)
  if (extra !== undefined) invalid(field ? field + '.' + extra : extra)
}
// Bounds count Unicode code points, not UTF-16 units.
export const codePoints = (text) => [...text].length
export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

export function taskText(value, bounds, field) {
  if (typeof value !== 'string') refuse(CODE.invalidInput, field)
  const trimmed = value.trim()
  const length = codePoints(trimmed)
  if (length < bounds.min || length > bounds.max) refuse(CODE.invalidInput, field)
  return trimmed
}
export const isProgress = (value) => Number.isInteger(value) && value >= LIMITS.progress.min && value <= LIMITS.progress.max
function progress(value, field) {
  if (!isProgress(value)) invalid(field)
  return value
}
function status(value, field) {
  if (!STATUSES.includes(value)) refuse(CODE.invalidInput, field)
  return value
}
const TASK_FIELD = Object.freeze({
  title: (value, field) => taskText(value, LIMITS.titleChars, field),
  note: (value, field) => taskText(value, LIMITS.noteChars, field),
  status,
  progress,
})

/** A refusal value as the tools and routes answer it; anything uncoded is a storage failure. */
export function refusalValue(error) {
  if (error?.transition) return error.transition
  const code = Object.values(CODE).includes(error?.code) ? error.code : CODE.unavailable
  return { ok: false, code, ...(error?.field === undefined ? {} : { field: error.field }) }
}
const itemPath = (field, index) => field + '[' + index + ']'

/** The depth of `id` (top level 1) in `tasks`; a parent cycle or a missing parent refuses at `field`. */
export function depthOf(tasks, id, field) {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const seen = new Set()
  for (let current = id; current !== null;) {
    const task = byId.get(current)
    if (task === undefined || seen.has(current)) refuse(CODE.invalidInput, field)
    seen.add(current)
    current = task.parentId
  }
  return seen.size
}

function checkCounts(tasks, memos) {
  if (tasks.length > LIMITS.tasks) refuse(CODE.limitReached, 'tasks')
  if (memos.length > LIMITS.memos) refuse(CODE.limitReached, 'memos')
}

/** A new task always starts todo (contract §3: INITIAL_STATUS_MUST_BE_TODO); in_progress comes only from the host. */
function initialStatus(value, field, taskId) {
  if (value === undefined || value === STATUS.todo) return STATUS.todo
  status(value, field)
  throw transitionError({
    ok: false, code: TRANSITION_CODE.initialTodo, field, ...(taskId === undefined ? {} : { taskId }), from: null, to: value,
    allowed: [STATUS.todo], hint: TRANSITION_HINT[TRANSITION_CODE.initialTodo],
  })
}

export const checkVersion = (task, expected) => {
  if (expected !== undefined && expected !== task.version) refuse(CODE.stale, 'expectedVersion')
}

/** The task with `changes` applied, its version raised; the same task when nothing differs. */
export function revisedTask(task, changes, at) {
  if (Object.entries(changes).every(([name, value]) => task[name] === value)) return task
  return { ...task, ...changes, version: task.version + 1, updatedAt: at }
}

/**
 * taskboard_add: `args.tasks` (1+ items, each with optional `subtasks`) under `args.parentId` or at
 * the top level, appended in depth-first item order. Any invalid item refuses the whole call.
 * @returns {{doc, created: {id, parentId, title}[]}}
 */
export function addTasks(doc, args, at, newId) {
  checkFields(args, FIELD.addArgs)
  const parentId = args.parentId ?? null
  if (parentId !== null && typeof parentId !== 'string') refuse(CODE.invalidInput, 'parentId')
  if (parentId !== null && !doc.tasks.some((task) => task.id === parentId)) refuse(CODE.notFound, 'parentId')
  const added = []
  const build = (items, parent, depth, field) => {
    if (!Array.isArray(items) || items.length === 0) refuse(CODE.invalidInput, field)
    items.forEach((item, index) => {
      const path = itemPath(field, index)
      checkFields(item, FIELD.addItem, path)
      if (depth > LIMITS.depth) refuse(CODE.limitReached, 'depth')
      // An explicit `undefined` (a field the model left empty) reads as omitted.
      const given = Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined))
      const fields = { ...TASK_DEFAULTS, ...given }
      const task = {
        id: newId(ID.task), parentId: parent,
        title: TASK_FIELD.title(fields.title, path + '.title'), note: TASK_FIELD.note(fields.note, path + '.note'),
        status: initialStatus(given.status, path + '.status'), progress: progress(fields.progress, path + '.progress'),
        version: LIMITS.firstVersion, createdAt: at, updatedAt: at,
      }
      added.push(task)
      if (item.subtasks !== undefined) build(item.subtasks, task.id, depth + 1, path + '.subtasks')
    })
  }
  build(args.tasks, parentId, parentId === null ? 1 : depthOf(doc.tasks, parentId) + 1, 'tasks')
  const tasks = [...doc.tasks, ...added]
  checkCounts(tasks, doc.memos)
  return { doc: { ...doc, tasks }, created: added.map(({ id, parentId: parent, title }) => ({ id, parentId: parent, title })) }
}

/** taskboard_update: one task's title / note / status / progress under the status rules. */
export function updateTask(doc, args, at, sessionsOf, { newId } = {}) {
  checkFields(args, FIELD.updateArgs)
  if (typeof args.id !== 'string') refuse(CODE.invalidInput, 'id')
  const names = FIELD.update.filter((name) => Object.hasOwn(args, name))
  if (names.length === 0) refuse(CODE.invalidInput, FIELD.update.join('|'))
  const changes = Object.fromEntries(names.map((name) => [name, TASK_FIELD[name](args[name], name)]))
  const index = doc.tasks.findIndex((task) => task.id === args.id)
  if (index < 0) refuse(CODE.notFound, 'id')
  const previous = doc.tasks[index]
  checkVersion(previous, args.expectedVersion)
  if (changes.status !== undefined) {
    const refused = transitionRefusal({ task: previous, to: changes.status, sessions: sessionsOf(previous.id) })
    if (refused) throw transitionError(refused)
  }
  if (changes.status === STATUS.blocked) changes.block = normalizeBlock(doc, previous, args.block, at, newId)
  else if (Object.hasOwn(args, 'block')) invalid('block')
  if (changes.status === STATUS.awaitingReview) changes.review = normalizeReview(args.review, at, newId)
  else if (Object.hasOwn(args, 'review')) invalid('review')
  if (changes.status === STATUS.watching) changes.watch = armWatch(doc, previous, args.watch, { at, newId })
  else if (Object.hasOwn(args, 'watch')) invalid('watch')
  const task = revisedTask(previous, changes, at)
  return task === previous ? { doc, task } : { doc: { ...doc, tasks: doc.tasks.with(index, task) }, task }
}

/** taskboard_memo: add (no id), replace the text (id + text) or delete (id + delete: true). */
export function changeMemo(doc, args, at, newId) {
  checkFields(args, FIELD.memoArgs)
  if (args.id === undefined) {
    if (args.delete !== undefined) refuse(CODE.invalidInput, 'delete')
    const memo = { id: newId(ID.memo), text: text(args.text, LIMITS.memoChars, 'text'), createdAt: at, updatedAt: at }
    const memos = [...doc.memos, memo]
    checkCounts(doc.tasks, memos)
    return { doc: { ...doc, memos }, memo }
  }
  if (typeof args.id !== 'string') refuse(CODE.invalidInput, 'id')
  const deleting = args.delete !== undefined
  if (deleting ? args.delete !== true || args.text !== undefined : args.text === undefined) refuse(CODE.invalidInput, deleting ? 'delete' : 'text')
  const replacement = deleting ? undefined : text(args.text, LIMITS.memoChars, 'text')
  const index = doc.memos.findIndex((memo) => memo.id === args.id)
  if (index < 0) refuse(CODE.notFound, 'id')
  if (deleting) return { doc: { ...doc, memos: doc.memos.toSpliced(index, 1) }, deleted: args.id }
  const previous = doc.memos[index]
  if (previous.text === replacement) return { doc, memo: previous }
  const memo = { ...previous, text: replacement, updatedAt: at }
  return { doc: { ...doc, memos: doc.memos.with(index, memo) }, memo }
}

/** Unfinished = not done and not dropped (the guide's and the memo reminder's count). */
export const unfinishedCount = (doc) => doc.tasks.filter((task) => !CLOSED_STATUSES.includes(task.status)).length
