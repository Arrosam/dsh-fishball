/**
 * Fishball's task and memo writes (contract §2–§3): add, update, move, memo. Tasks are independent
 * (no parent or child), each in one Project. Pure: each takes the document and returns the next one
 * (the same object for a no-op) or throws a refusal; `at`, `newId` and `sessionsOf(taskId)` come from the caller.
 */
import { ID, LIMITS } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { isClosed, STATUS, STATUSES, TASK_DEFAULTS } from './constants/statuses.js'
import { CODE, TRANSITION_CODE, TRANSITION_HINT } from './constants/transitions.js'
import { checkFields, checkVersion, invalid, refusal, revisedTask, taskText, transitionError } from './input.js'
import { normalizeBlock } from './blocks.js'
import { transitionRefusal } from './rules.js'
import { normalizeReview } from './reviews.js'
import { armWatch } from './watches.js'
import { projectById, projection, resolveProject } from './projects.js'
import { snapshotOf } from './procedures.js'
import { DEFAULT_LIMITS } from './limits.js'

/** Every accepted key: anything else (a withdrawn `parentId` or `progress`) is refused by name before any value is read. */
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

function status(value, field) {
  if (!STATUSES.includes(value)) invalid(field)
  return value
}
const TASK_FIELD = Object.freeze({
  title: (value, field) => taskText(value, LIMITS.titleChars, field),
  note: (value, field) => taskText(value, LIMITS.noteChars, field),
  status,
})

const itemPath = (field, index) => field + '[' + index + ']'
const isOpen = (task) => !isClosed(task)
/** Only open tasks count against the task cap (review 2026-12-08 F1); closed ones have their own pruned cap (prune.js). */
function checkOpenTasks(tasks, maxOpen) {
  if (tasks.filter(isOpen).length > maxOpen) throw refusal(CODE.limitReached, 'tasks')
}
function checkMemos(memos) {
  if (memos.length > LIMITS.memos) throw refusal(CODE.limitReached, 'memos')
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

const withRevised = (doc, index, previous, task) => (task === previous ? { doc, task } : { doc: { ...doc, tasks: doc.tasks.with(index, task) }, task })

/**
 * taskboard_add: `args.tasks` into one Project (an ID or exact path; omitted: Default). Any invalid
 * item refuses the whole batch. `maxOpen`: the open-task cap (config.js).
 * @returns {{doc, project: {id, project_path}, created: {id, title, project_id}[]}}
 */
export function addTasks(doc, args, at, newId, maxOpen = DEFAULT_LIMITS.openTasks) {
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
  checkOpenTasks(tasks, maxOpen)
  return {
    doc: { ...doc, tasks }, project: view.ref(project.id),
    created: added.map(({ id, title, project_id }) => ({ id, title, project_id })),
  }
}

/** A move to an existing Project ID (never a path): it keeps everything else, so it can never close, wake or re-arm a task. */
function moveTask(doc, args, at) {
  checkFields(args, FIELD.moveArgs)
  const index = taskIndex(doc, args)
  const previous = doc.tasks[index]
  checkVersion(previous, args.expectedVersion)
  const task = revisedTask(previous, { project_id: projectById(doc, args.project_id, 'project_id').id }, at)
  return withRevised(doc, index, previous, task)
}

function taskIndex(doc, args) {
  if (typeof args.id !== 'string') invalid('id')
  const index = doc.tasks.findIndex((task) => task.id === args.id)
  if (index < 0) throw refusal(CODE.notFound, 'id')
  return index
}

/**
 * A procedure set, replaced or removed (null) only on a todo task that never had a binding, else
 * PROCEDURE_STARTED. `everAttached` is the durable fact; the bounded binding history only still
 * answers for a task attached before that fact was recorded.
 */
function replacedProcedure(doc, task, value, newId) {
  const attached = task.everAttached || doc.bindings.some((binding) => binding.taskId === task.id)
  if (task.status !== STATUS.todo || attached) throw refusal(CODE.procedureStarted, 'procedure')
  return value === null ? undefined : snapshotOf(doc, task.project_id, value, newId, 'procedure')
}

export function updateTask(doc, args, at, sessionsOf, { newId } = {}) {
  checkFields(args, FIELD.updateArgs)
  if (Object.hasOwn(args, 'project_id')) return moveTask(doc, args, at)
  const names = FIELD.update.filter((name) => Object.hasOwn(args, name))
  if (names.length === 0) invalid(FIELD.update.join('|'))
  const changes = Object.fromEntries(names.filter((name) => name !== 'procedure').map((name) => [name, TASK_FIELD[name](args[name], name)]))
  const index = taskIndex(doc, args)
  const previous = doc.tasks[index]
  checkVersion(previous, args.expectedVersion)
  if (Object.hasOwn(args, 'procedure')) changes.procedure = replacedProcedure(doc, previous, args.procedure, newId)
  if (changes.status !== undefined) {
    // A procedure set in the same call governs the status at once (its steps derive it): refused, never half applied.
    const task = Object.hasOwn(changes, 'procedure') ? { ...previous, procedure: changes.procedure } : previous
    const refused = transitionRefusal({ task, to: changes.status, sessions: sessionsOf(previous.id) })
    if (refused) throw transitionError(refused)
  }
  if (changes.status === STATUS.blocked) changes.block = normalizeBlock(doc, previous, args.block, at, newId)
  else if (Object.hasOwn(args, 'block')) invalid('block')
  if (changes.status === STATUS.awaitingReview) changes.review = normalizeReview(args.review, at, newId)
  else if (Object.hasOwn(args, 'review')) invalid('review')
  if (changes.status === STATUS.watching) changes.watch = armWatch(doc, previous, args.watch, { at, newId })
  else if (Object.hasOwn(args, 'watch')) invalid('watch')
  const task = revisedTask(previous, changes, at)
  return withRevised(doc, index, previous, task)
}

export const readArgs = (args) => { checkFields(args, FIELD.readArgs); return args }
export function changeMemo(doc, args, at, newId) {
  checkFields(args, FIELD.memoArgs)
  if (args.id === undefined) {
    if (args.delete !== undefined) invalid('delete')
    const memo = { id: newId(ID.memo), text: taskText(args.text, LIMITS.memoChars, 'text'), createdAt: at, updatedAt: at }
    const memos = [...doc.memos, memo]
    checkMemos(memos)
    return { doc: { ...doc, memos }, memo }
  }
  if (typeof args.id !== 'string') invalid('id')
  const deleting = args.delete !== undefined
  if (deleting ? args.delete !== true || args.text !== undefined : args.text === undefined) invalid(deleting ? 'delete' : 'text')
  const replacement = deleting ? undefined : taskText(args.text, LIMITS.memoChars, 'text')
  const index = doc.memos.findIndex((memo) => memo.id === args.id)
  if (index < 0) throw refusal(CODE.notFound, 'id')
  if (deleting) return { doc: { ...doc, memos: doc.memos.toSpliced(index, 1) }, deleted: args.id }
  const previous = doc.memos[index]
  if (previous.text === replacement) return { doc, memo: previous }
  const memo = { ...previous, text: replacement, updatedAt: at }
  return { doc: { ...doc, memos: doc.memos.with(index, memo) }, memo }
}

export const unfinishedCount = (doc) => doc.tasks.filter(isOpen).length