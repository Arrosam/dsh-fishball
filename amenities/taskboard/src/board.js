/**
 * The board's task and memo rules (contract §2–§3): field bounds, the task tree, Fishball's add /
 * update / memo and the owner's whole-board save. Each takes the board document and returns the next
 * one, or the same object when nothing changes, so the store commits nothing for a no-op; the store
 * adds the revision. A refusal throws `{code, field?}`, or a transition refusal (rules.js) carried
 * whole. Pure: `at` (epoch ms), `newId(prefix)` and `sessionsOf(taskId)` (the observed state of the
 * task's active attached sessions) come from the caller.
 */
import { CODE, ID, LIMITS, STATUS, STATUSES, TASK_DEFAULTS, TRANSITION_CODE, TRANSITION_HINT } from './constants.js'
import { transitionRefusal } from './rules.js'

const FIELD = Object.freeze({
  memo: Object.freeze(['id', 'text', 'createdAt', 'updatedAt']),
  addItem: Object.freeze(['title', 'note', 'status', 'progress', 'subtasks']),
  addArgs: Object.freeze(['tasks', 'parentId']),
  update: Object.freeze(['title', 'note', 'status', 'progress']),
  updateArgs: Object.freeze(['id', 'title', 'note', 'status', 'progress', 'expectedVersion']),
  memoArgs: Object.freeze(['id', 'text', 'delete']),
  save: Object.freeze(['baseRevision', 'tasks', 'memos']),
  /** What a saved task item may carry; the server owns the times, the version and the flags. */
  savedTask: Object.freeze(['id', 'parentId', 'title', 'note', 'status', 'progress', 'createdAt', 'updatedAt']),
  savedMemo: Object.freeze(['id', 'text', 'createdAt', 'updatedAt']),
  /** The fields an owner save compares to decide whether a task changed. */
  editable: Object.freeze(['parentId', 'title', 'note', 'status', 'progress']),
})

export const refusal = (code, field, cause) => Object.assign(new Error(code, { cause }), { code, ...(field === undefined ? {} : { field }) })
const refuse = (code, field) => { throw refusal(code, field) }
/** A transition refusal (rules.js) as a thrown error that keeps its whole value. */
export const transitionError = (value) => Object.assign(new Error(value.code), { code: value.code, transition: value })

const onlyKeys = (record, keys, field) => {
  const extra = Object.keys(record).find((key) => !keys.includes(key))
  if (extra !== undefined) refuse(CODE.invalidInput, field ? field + '.' + extra : extra)
}
// Bounds count Unicode code points, not UTF-16 units.
export const codePoints = (text) => [...text].length
export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function text(value, bounds, field) {
  if (typeof value !== 'string') refuse(CODE.invalidInput, field)
  const trimmed = value.trim()
  const length = codePoints(trimmed)
  if (length < bounds.min || length > bounds.max) refuse(CODE.invalidInput, field)
  return trimmed
}
function progress(value, field) {
  if (!Number.isInteger(value) || value < LIMITS.progress.min || value > LIMITS.progress.max) refuse(CODE.invalidInput, field)
  return value
}
function status(value, field) {
  if (!STATUSES.includes(value)) refuse(CODE.invalidInput, field)
  return value
}
const TASK_FIELD = Object.freeze({
  title: (value, field) => text(value, LIMITS.titleChars, field),
  note: (value, field) => text(value, LIMITS.noteChars, field),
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

/** Every task id under `id` (not itself), in board order. */
export function descendantsOf(tasks, id) {
  const found = []
  const walk = (parent) => { for (const task of tasks) if (task.parentId === parent) { found.push(task.id); walk(task.id) } }
  walk(id)
  return found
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
  if (!isRecord(args)) refuse(CODE.invalidInput)
  onlyKeys(args, FIELD.addArgs)
  const parentId = args.parentId ?? null
  if (parentId !== null && typeof parentId !== 'string') refuse(CODE.invalidInput, 'parentId')
  if (parentId !== null && !doc.tasks.some((task) => task.id === parentId)) refuse(CODE.notFound, 'parentId')
  const added = []
  const build = (items, parent, depth, field) => {
    if (!Array.isArray(items) || items.length === 0) refuse(CODE.invalidInput, field)
    items.forEach((item, index) => {
      const path = itemPath(field, index)
      if (!isRecord(item)) refuse(CODE.invalidInput, path)
      onlyKeys(item, FIELD.addItem, path)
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
export function updateTask(doc, args, at, sessionsOf) {
  if (!isRecord(args)) refuse(CODE.invalidInput)
  onlyKeys(args, FIELD.updateArgs)
  if (typeof args.id !== 'string') refuse(CODE.invalidInput, 'id')
  const names = FIELD.update.filter((name) => Object.hasOwn(args, name))
  if (names.length === 0) refuse(CODE.invalidInput, FIELD.update.join('|'))
  const changes = Object.fromEntries(names.map((name) => [name, TASK_FIELD[name](args[name], name)]))
  const index = doc.tasks.findIndex((task) => task.id === args.id)
  if (index < 0) refuse(CODE.notFound, 'id')
  const previous = doc.tasks[index]
  if (args.expectedVersion !== undefined && args.expectedVersion !== previous.version) refuse(CODE.stale, 'expectedVersion')
  if (changes.status !== undefined) {
    const refused = transitionRefusal({ task: previous, to: changes.status, sessions: sessionsOf(previous.id) })
    if (refused) throw transitionError(refused)
  }
  const task = revisedTask(previous, changes, at)
  return task === previous ? { doc, task } : { doc: { ...doc, tasks: doc.tasks.with(index, task) }, task }
}

/** taskboard_memo: add (no id), replace the text (id + text) or delete (id + delete: true). */
export function changeMemo(doc, args, at, newId) {
  if (!isRecord(args)) refuse(CODE.invalidInput)
  onlyKeys(args, FIELD.memoArgs)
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

const validId = (value, prefix) => typeof value === 'string' && value.startsWith(prefix) && ID.uuid.test(value.slice(prefix.length))

/** One list of an owner save: complete items, unique ids; a new id must be well formed. */
function savedItems(items, previous, { field, keys, prefix, check }) {
  if (!Array.isArray(items)) refuse(CODE.invalidInput, field)
  const before = new Map(previous.map((item) => [item.id, item]))
  const ids = new Set()
  return items.map((item, index) => {
    const path = itemPath(field, index)
    if (!isRecord(item)) refuse(CODE.invalidInput, path)
    onlyKeys(item, keys, path)
    const old = before.get(item.id)
    if (ids.has(item.id) || (!old && !validId(item.id, prefix))) refuse(CODE.invalidInput, path + '.id')
    ids.add(item.id)
    return { item, old, values: check(item, path, old), path }
  })
}

const TASK_LIST = Object.freeze({
  field: 'tasks', keys: FIELD.savedTask, prefix: ID.task,
  check: (item, path) => {
    if (!(item.parentId === null || typeof item.parentId === 'string')) refuse(CODE.invalidInput, path + '.parentId')
    return { parentId: item.parentId, ...Object.fromEntries(Object.entries(TASK_FIELD).map(([name, check]) => [name, check(item[name], path + '.' + name)])) }
  },
})
const MEMO_LIST = Object.freeze({
  field: 'memos', keys: FIELD.savedMemo, prefix: ID.memo,
  check: (item, path) => ({ text: text(item.text, LIMITS.memoChars, path + '.text') }),
})
const sameList = (left, right) => left.length === right.length && left.every((item, index) => item === right[index])

/**
 * The owner's save from the UI: `{baseRevision, tasks, memos}`, the complete wanted board. A
 * current id the body leaves out is deleted (with its subtasks: a kept subtask's parent must be in
 * the body). Every status change is checked by the same rules as Fishball's; the first refused one
 * refuses the whole save with its task id. A save against another revision is `stale`.
 * @returns {{doc, deleted: string[]}}
 */
export function saveBoard(doc, body, at, sessionsOf) {
  if (!isRecord(body)) refuse(CODE.invalidInput)
  onlyKeys(body, FIELD.save)
  if (!Number.isSafeInteger(body.baseRevision)) refuse(CODE.invalidInput, 'baseRevision')
  if (body.baseRevision !== doc.revision) refuse(CODE.stale)
  const tasks = savedItems(body.tasks, doc.tasks, TASK_LIST).map(({ item, old, values, path }) => {
    if (!old) return { id: item.id, parentId: values.parentId, title: values.title, note: values.note,
      status: initialStatus(values.status, path + '.status', undefined), progress: values.progress, version: LIMITS.firstVersion, createdAt: at, updatedAt: at }
    if (values.status !== old.status) {
      const refused = transitionRefusal({ task: old, to: values.status, sessions: sessionsOf(old.id) })
      if (refused) throw transitionError(refused)
    }
    return revisedTask(old, values, at)
  })
  const memos = savedItems(body.memos, doc.memos, MEMO_LIST).map(({ item, old, values }) =>
    old && old.text === values.text ? old : { id: item.id, text: values.text, createdAt: old?.createdAt ?? at, updatedAt: at })
  tasks.forEach((task, index) => {
    const parentField = itemPath(TASK_LIST.field, index) + '.parentId'
    if (task.parentId === task.id || (task.parentId !== null && !tasks.some((other) => other.id === task.parentId))) refuse(CODE.invalidInput, parentField)
    if (depthOf(tasks, task.id, parentField) > LIMITS.depth) refuse(CODE.limitReached, 'depth')
  })
  checkCounts(tasks, memos)
  const kept = new Set(tasks.map((task) => task.id))
  const deleted = doc.tasks.filter((task) => !kept.has(task.id)).map((task) => task.id)
  if (sameList(tasks, doc.tasks) && sameList(memos, doc.memos)) return { doc, deleted }
  return { doc: { ...doc, tasks, memos }, deleted }
}

/** Unfinished = not done and not dropped (the guide's and the memo reminder's count). */
export const unfinishedCount = (doc) => doc.tasks.filter((task) => task.status !== STATUS.done && task.status !== STATUS.dropped).length