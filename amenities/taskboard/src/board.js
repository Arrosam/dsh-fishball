/**
 * The board's task and memo rules (contract §2–§3): field bounds, Fishball's add / update / move /
 * memo (the board is read-only to the owner but for Drop, Approve, Reopen and Project deletion).
 * Tasks are independent: no parent, child or depth (docs/design/taskboard-v3); each lives in one
 * Project (projects.js). Each function takes the board document and returns the next one, or the
 * same object when nothing changes, so the store commits nothing for a no-op; the store adds the
 * revision. A refusal throws `{code, field?}`, or a transition refusal (rules.js) carried whole.
 * Pure: `at` (epoch ms), `newId(prefix)` and `sessionsOf(taskId)` (the observed state of the
 * task's active attached sessions) come from the caller.
 */
import { ID, LIMITS } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { CLOSED_STATUSES, STATUS, STATUSES, TASK_DEFAULTS } from './constants/statuses.js'
import { CODE, TRANSITION_CODE, TRANSITION_HINT } from './constants/transitions.js'
import { normalizeBlock } from './blocks.js'
import { transitionRefusal } from './rules.js'
import { normalizeReview } from './reviews.js'
import { armWatch } from './watches.js'
import { projectById, projection, resolveProject } from './projects.js'
import { snapshotOf } from './procedures.js'

/**
 * Every accepted key. Anything else (the withdrawn `parentId`, `subtasks` and `progress` above all)
 * is refused by name before any value is read, so no normalization can drop it silently.
 */
const FIELD = Object.freeze({
  addItem: Object.freeze(['title', 'note', 'status', 'procedure']),
  addArgs: Object.freeze(['project', 'tasks']),
  update: Object.freeze(['title', 'note', 'status', 'procedure']),
  updateArgs: Object.freeze(['id', 'title', 'note', 'status', 'expectedVersion', 'block', 'review', 'watch', 'project_id', 'procedure']),
  /** A move is its own shape: only these may travel with `project_id`. */
  moveArgs: Object.freeze(['id', 'project_id', 'expectedVersion']),
  readArgs: Object.freeze(['taskIds', 'project']),
  memoArgs: Object.freeze(['id', 'text', 'delete']),
})

/** A refusal; `details` are extra answer fields (a near match, the status or session a decision met). */
export const refusal = (code, field, cause, details) => Object.assign(new Error(code, { cause }), {
  code, ...(field === undefined ? {} : { field }), ...(details === undefined ? {} : { details }),
})
const refuse = (code, field) => { throw refusal(code, field) }
export const invalid = (field) => refuse(CODE.invalidInput, field)
/** A transition refusal (rules.js) as a thrown error that keeps its whole value. */
export const transitionError = (value) => Object.assign(new Error(value.code), { code: value.code, transition: value })

export const extraKey = (record, keys) => Object.keys(record).find((key) => !keys.includes(key))

export function checkFields(record, keys, field) {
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
function status(value, field) {
  if (!STATUSES.includes(value)) refuse(CODE.invalidInput, field)
  return value
}
const TASK_FIELD = Object.freeze({
  title: (value, field) => taskText(value, LIMITS.titleChars, field),
  note: (value, field) => taskText(value, LIMITS.noteChars, field),
  status,
})

/** A refusal value as the tools and routes answer it; anything uncoded is a storage failure. */
export function refusalValue(error) {
  if (error?.transition) return error.transition
  if (!Object.values(CODE).includes(error?.code)) return { ok: false, code: CODE.unavailable }
  return { ok: false, code: error.code, ...(error.field === undefined ? {} : { field: error.field }), ...error.details }
}
const itemPath = (field, index) => field + '[' + index + ']'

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
 * taskboard_add: `args.tasks` (1+ items) into one Project, appended in item order. `args.project`
 * is a Project ID or exact path; only its omission selects Default (never the owner's open folder).
 * Every item's keys are checked before any value, and any invalid item refuses the whole batch.
 * @returns {{doc, project: {id, project_path}, created: {id, title, project_id}[]}}
 */
export function addTasks(doc, args, at, newId) {
  checkFields(args, FIELD.addArgs)
  if (!Array.isArray(args.tasks) || args.tasks.length === 0) invalid('tasks')
  args.tasks.forEach((item, index) => checkFields(item, FIELD.addItem, itemPath('tasks', index)))
  const view = projection(doc)
  const project = Object.hasOwn(args, 'project') ? resolveProject(doc, args.project, 'project', view) : view.byId.get(PROJECT.defaultId)
  const added = args.tasks.map((item, index) => {
    const path = itemPath('tasks', index)
    // An explicit `undefined` (a field the model left empty) reads as omitted.
    const given = Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined))
    const fields = { ...TASK_DEFAULTS, ...given }
    return {
      id: newId(ID.task), project_id: project.id,
      title: TASK_FIELD.title(fields.title, path + '.title'), note: TASK_FIELD.note(fields.note, path + '.note'),
      status: initialStatus(given.status, path + '.status'),
      ...(given.procedure === undefined ? {} : { procedure: snapshotOf(doc, project.id, given.procedure, newId, path + '.procedure') }),
      version: LIMITS.firstVersion, createdAt: at, updatedAt: at,
    }
  })
  const tasks = [...doc.tasks, ...added]
  checkCounts(tasks, doc.memos)
  return {
    doc: { ...doc, tasks }, project: view.ref(project.id),
    created: added.map(({ id, title, project_id }) => ({ id, title, project_id })),
  }
}

/**
 * A move: only `project_id` (an existing Project ID, never a path) with the ordinary edit version.
 * It keeps the task's status, bindings, review, hooks and notices, so it can never close, wake or
 * re-arm a task; the same destination is a no-op.
 */
function moveTask(doc, args, at) {
  checkFields(args, FIELD.moveArgs)
  const index = taskIndex(doc, args)
  const previous = doc.tasks[index]
  checkVersion(previous, args.expectedVersion)
  const task = revisedTask(previous, { project_id: projectById(doc, args.project_id, 'project_id').id }, at)
  return task === previous ? { doc, task } : { doc: { ...doc, tasks: doc.tasks.with(index, task) }, task }
}

function taskIndex(doc, args) {
  if (typeof args.id !== 'string') refuse(CODE.invalidInput, 'id')
  const index = doc.tasks.findIndex((task) => task.id === args.id)
  if (index < 0) refuse(CODE.notFound, 'id')
  return index
}

/**
 * A procedure set, replaced or removed (null) before work starts: only on a todo task that never had a
 * binding (the design §3); afterwards PROCEDURE_STARTED, and taskboard_step revise changes what remains.
 * `everAttached` (tasks.js attach) is the durable fact; the binding history is bounded, so it only
 * still answers for a task attached before that fact was recorded.
 */
function replacedProcedure(doc, task, value, newId) {
  const attached = task.everAttached || doc.bindings.some((binding) => binding.taskId === task.id)
  if (task.status !== STATUS.todo || attached) refuse(CODE.procedureStarted, 'procedure')
  return value === null ? undefined : snapshotOf(doc, task.project_id, value, newId, 'procedure')
}

/** taskboard_update: one task's title / note / status under the status rules, or a move. */
export function updateTask(doc, args, at, sessionsOf, { newId } = {}) {
  checkFields(args, FIELD.updateArgs)
  if (Object.hasOwn(args, 'project_id')) return moveTask(doc, args, at)
  const names = FIELD.update.filter((name) => Object.hasOwn(args, name))
  if (names.length === 0) refuse(CODE.invalidInput, FIELD.update.join('|'))
  const changes = Object.fromEntries(names.filter((name) => name !== 'procedure').map((name) => [name, TASK_FIELD[name](args[name], name)]))
  const index = taskIndex(doc, args)
  const previous = doc.tasks[index]
  checkVersion(previous, args.expectedVersion)
  if (Object.hasOwn(args, 'procedure')) changes.procedure = replacedProcedure(doc, previous, args.procedure, newId)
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

/** taskboard_read's request: only these keys, checked before the read. */
export const readArgs = (args) => { checkFields(args, FIELD.readArgs); return args }

/** taskboard_memo: add (no id), replace the text (id + text) or delete (id + delete: true). */
export function changeMemo(doc, args, at, newId) {
  checkFields(args, FIELD.memoArgs)
  if (args.id === undefined) {
    if (args.delete !== undefined) refuse(CODE.invalidInput, 'delete')
    const memo = { id: newId(ID.memo), text: taskText(args.text, LIMITS.memoChars, 'text'), createdAt: at, updatedAt: at }
    const memos = [...doc.memos, memo]
    checkCounts(doc.tasks, memos)
    return { doc: { ...doc, memos }, memo }
  }
  if (typeof args.id !== 'string') refuse(CODE.invalidInput, 'id')
  const deleting = args.delete !== undefined
  if (deleting ? args.delete !== true || args.text !== undefined : args.text === undefined) refuse(CODE.invalidInput, deleting ? 'delete' : 'text')
  const replacement = deleting ? undefined : taskText(args.text, LIMITS.memoChars, 'text')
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
