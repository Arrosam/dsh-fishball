/**
 * Fishball's task and memo writes (contract §2–§3): add, update, move, memo. Tasks are independent
 * (no parent or child), each in one Project. Pure: each takes the document and returns the next one
 * (the same object for a no-op) or throws a refusal; `at`, `newId` and `sessionsOf(taskId)` come from the caller.
 */
import { ID, LIMITS } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { INITIAL_STATUSES_BY_KIND, isClosed, isWatching, STATUS, STATUSES, TASK_DEFAULTS, TASK_KIND } from './constants/statuses.js'
import { CODE, REMOVED_STATUS_HINT, TRANSITION_CODE, TRANSITION_HINT } from './constants/transitions.js'
import { FACT_RECIPIENT, SCHEDULE } from './constants/scheduling.js'
import { checkFields, checkVersion, invalid, isRecord, nonblank, refusal, revisedTask, taskText, transitionError, trimmedText } from './input.js'
import { HOOK, normalizeBlock } from './blocks.js'
import { transitionRefusal } from './rules.js'
import { normalizeReview, reviewOf } from './reviews.js'
import { armWatch, checkWatchAuthor, firedWatch } from './watches.js'
import { claimOf, projectById, projection, resolveProject } from './projects.js'
import { boundProjectSessionId, projectSessionArchived } from './project-handoff.js'
import { rearmed, snapshotOf } from './procedures.js'
import { DEFAULT_LIMITS } from './limits.js'
import { NO_OWNER_WORDS } from './owner-words.js'
import { hasTaskSession, withNotice, withTasks } from './tasks.js'
import { validateWatchInput } from './watch/validation.js'
import { isScheduledWatch } from './watch/classification.js'
import { WATCH_LIFECYCLE, WATCH_SCHEMA_VERSION } from './watch/constants.js'

const BRIEF_FIELDS = Object.freeze(['goal', 'criteria', 'background'])

/** Every accepted key: anything else (a withdrawn `parentId` or `progress`) is refused by name before any value is read. */
const FIELD = Object.freeze({
  addItem: Object.freeze(['title', ...BRIEF_FIELDS, 'note', 'status', 'block', 'procedure', 'kind', 'watch']),
  /** taskboard_write_watch_hook saves a hook and, with taskId, re-arms that watching task; it creates none (A01). */
  watchHookArgs: Object.freeze(['instruction', 'taskId', 'sourceTaskId']),
  addArgs: Object.freeze(['project', 'tasks']),
  update: Object.freeze(['title', 'note', 'status', 'procedure']),
  updateArgs: Object.freeze(['id', 'title', 'note', 'status', 'expectedVersion', 'block', 'review', 'watch', 'project_id', 'procedure']),
  /** taskboard_append: one ordered addition after the brief; never a replacement of any card field (B06). */
  appendArgs: Object.freeze(['id', 'text', 'expectedVersion']),
  /** taskboard_append_own: the same addition for the caller's own card, selected by its verified taskId (B06). */
  appendOwnArgs: Object.freeze(['taskId', 'text', 'expectedVersion']),
  /** taskboard_report_own: the latest report on the caller's own card, selected by its verified taskId (U12). */
  reportOwnArgs: Object.freeze(['taskId', 'text', 'expectedVersion']),
  /** A move is its own shape: only these may travel with `project_id`. */
  moveArgs: Object.freeze(['id', 'project_id', 'expectedVersion']),
  readArgs: Object.freeze(['taskIds', 'project']),
  memoArgs: Object.freeze(['id', 'text', 'delete']),
})

function status(value, field) {
  // A removed status names its replacement (v4 has no todo).
  if (Object.hasOwn(REMOVED_STATUS_HINT, value)) throw refusal(CODE.invalidInput, field, undefined, { hint: REMOVED_STATUS_HINT[value] })
  if (!STATUSES.includes(value)) invalid(field)
  return value
}
const TASK_FIELD = Object.freeze({
  title: (value, field) => taskText(value, LIMITS.titleChars, field),
  // Task-level notes carry no length cap (DESIGN.md §41 Q2), while keeping string and trim checks.
  note: trimmedText,
  status,
})

/**
 * Trusted own-Project scope from a role setup (`{role, projectId}`), never a tool argument. Unscoped
 * callers (owner routes, internal work, a task's own-card entries) keep the pre-role rules.
 */
export function taskInScope(doc, taskId, field, scope) {
  if (typeof taskId !== 'string') invalid(field)
  const task = doc.tasks.find((item) => item.id === taskId)
  if (scope === undefined) {
    if (!task) throw refusal(CODE.notFound, field)
    return task
  }
  // A missing card and another Project's card are one refusal: a scoped caller learns nothing about foreign ids.
  if (!task || task.project_id !== scope.projectId) throw refusal(CODE.taskNotInProject, field)
  return task
}

/** The scoped caller's own Project, or a project selector that resolves to it; missing/foreign is project-not-owned. */
export function projectForScope(doc, value, field, view, scope) {
  const own = doc.projects.find((item) => item.id === scope.projectId)
  if (!own) throw refusal(CODE.projectNotOwned, field)
  if (value === undefined) return own
  let project
  try { project = resolveProject(doc, value, field, view) } catch (error) {
    if (error?.code === CODE.projectNotFound) throw refusal(CODE.projectNotOwned, field)
    throw error
  }
  if (project.id !== own.id) throw refusal(CODE.projectNotOwned, field)
  return project
}

/** A Project by id for a scoped write: missing or foreign is project-not-owned (no hint). */
export function projectInScope(doc, projectId, field, scope) {
  if (scope === undefined) return projectById(doc, projectId, field)
  if (projectId !== scope.projectId) throw refusal(CODE.projectNotOwned, field)
  const project = doc.projects.find((item) => item.id === scope.projectId)
  if (!project) throw refusal(CODE.projectNotOwned, field)
  return project
}

const itemPath = (field, index) => field + '[' + index + ']'
const isOpen = (task) => !isClosed(task)
/** Only open tasks count against the task cap (review 2026-12-08 F1); closed ones have their own pruned cap (prune.js). */
function checkOpenTasks(tasks, maxOpen) {
  if (tasks.filter(isOpen).length > maxOpen) throw refusal(CODE.limitReached, 'tasks')
}
function checkMemos(memos) {
  if (memos.length > LIMITS.memos) throw refusal(CODE.limitReached, 'memos')
}

/**
 * A new task's status is explicit (Task Board v4: there is no backlog status and no default), one of its kind's
 * (INITIAL_STATUSES_BY_KIND): work in_progress, started now, or blocked, waiting on a hook; a watching task watching.
 * Creation is the only way to choose in_progress directly.
 */
function initialStatus(value, kind, field) {
  const allowed = INITIAL_STATUSES_BY_KIND[kind]
  if (allowed.includes(value)) return value
  const code = value === undefined ? TRANSITION_CODE.initialRequired : TRANSITION_CODE.initialNotAllowed
  throw transitionError({ ok: false, code, field, from: null, to: value ?? null, allowed, hint: TRANSITION_HINT[code] })
}

/**
 * An add item's kind (omitted: work). A watching task is made here like work (split task A01, DESIGN §41.3 "External
 * monitoring": the watch and its Session exist before it is armed), unarmed: no subagent, saved hook or arm.
 */
function itemKind(value, field) {
  if (value === undefined) return TASK_KIND.work
  return Object.values(TASK_KIND).includes(value) ? value : invalid(field)
}

/** A batch-local dependency `{kind: "dependency", item: i}` names an earlier item of the same call; it is stored as that task's ID. */
function batchBlock(block, created, field) {
  const hook = isRecord(block) && isRecord(block.hook) ? block.hook : undefined
  if (hook?.kind !== HOOK.dependency || !Object.hasOwn(hook, BATCH_ITEM)) return block
  // Only an earlier item, so a batch never forms a cycle.
  if (Object.hasOwn(hook, 'taskId') || !Number.isSafeInteger(hook.item) || hook.item < 0 || hook.item >= created.length) invalid(field + '.hook.' + BATCH_ITEM)
  const { item, ...rest } = hook
  return { ...block, hook: { ...rest, taskId: created[item].id } }
}
const BATCH_ITEM = 'item'

/** Whether a procedure given now opens at once: on work started now, or on a watching task whose watch fired (its reaction; never a new one). */
const opensNow = (task) => (isWatching(task) ? firedWatch(task) !== undefined : task.status === STATUS.inProgress)

const withRevised = (doc, index, previous, task) => (task === previous ? { doc, task } : { doc: { ...doc, tasks: doc.tasks.with(index, task) }, task })

// Work and watch cards start unbound. Only the host task port may supply a session.
const newTask = (newId, at) => ({
  id: newId(ID.task), taskSessionId: null, version: LIMITS.firstVersion, createdAt: at, updatedAt: at,
})

/**
 * taskboard_add: `args.tasks` into one Project (an ID or exact path; omitted: Default). Any invalid
 * item refuses the whole batch. `maxOpen`: the open-task cap (config.js). `ownerWords`: the host's snapshot of the
 * owner's input in this call's turn (owner-words.js), stored on every task of the batch apart from the brief.
 * A watching item is stored with no `watch`: it is armed later, and its note is the reaction its brief carries.
 * @returns {{doc, project: {id, project_path}, created: {id, title, project_id}[]}}
 */
export function addTasks(doc, args, at, newId, maxOpen = DEFAULT_LIMITS.openTasks, ownerWords = NO_OWNER_WORDS, scope, watchOptions = {}) {
  checkFields(args, FIELD.addArgs)
  if (!Array.isArray(args.tasks) || args.tasks.length === 0) invalid('tasks')
  args.tasks.forEach((item, index) => checkFields(item, FIELD.addItem, itemPath('tasks', index)))
  const view = projection(doc)
  const project = scope === undefined
    ? (Object.hasOwn(args, 'project') ? resolveProject(doc, args.project, 'project', view) : view.byId.get(PROJECT.defaultId))
    : projectForScope(doc, Object.hasOwn(args, 'project') ? args.project : undefined, 'project', view, scope)
  const added = []
  // Each item's block is checked against the board with the earlier items of this call (a batch-local dependency).
  let working = doc
  args.tasks.forEach((item, index) => {
    const path = itemPath('tasks', index)
    // An explicit `undefined` (a field the model left empty) reads as omitted.
    const given = Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined))
    const fields = { ...TASK_DEFAULTS, ...given }
    const kind = itemKind(given.kind, path + '.kind')
    const task = {
      ...newTask(newId, at), kind, project_id: project.id,
      title: TASK_FIELD.title(fields.title, path + '.title'), note: TASK_FIELD.note(fields.note, path + '.note'),
      status: initialStatus(given.status, kind, path + '.status'),
    }
    // Preserve the existing structural refusal order: a block on a status that takes none is named before watch/brief fields.
    const blockField = path + '.block'
    if ((task.status === STATUS.blocked) !== (given.block !== undefined)) invalid(blockField)
    const scheduledWatch = kind === TASK_KIND.watching
    if (scheduledWatch) {
      // A new scheduled Watch is a schedule, not a work card: full v2 input, no brief, no procedure, no task session.
      if (!Object.hasOwn(given, 'watch')) {
        throw refusal(CODE.invalidInput, path + '.watch', undefined, { hint: 'A new watching task requires a complete schema:2 watch {schedule, waitFor, lookIn, replyCriteria, stop}.' })
      }
      const watchId = newId(ID.watch)
      const definition = validateWatchInput(given.watch, {
        fieldPrefix: path + '.watch', task: { id: task.id, title: task.title, note: task.note }, doc: working,
        now: at, mode: 'create', watchId, noteField: path + '.note', ...watchOptions,
      })
      if (Object.hasOwn(given, 'procedure')) invalid(path + '.procedure')
      // A scheduled Watch is a schedule, not a work card: work brief fields are refused, never silently dropped.
      for (const field of BRIEF_FIELDS) if (Object.hasOwn(given, field)) invalid(path + '.' + field)
      task.watch = {
        ...definition, id: watchId,
        lifecycle: { state: WATCH_LIFECYCLE.states.starting, reason: WATCH_LIFECYCLE.reasons.created, changedAt: at },
        runs: [], notified: [], pending: {},
      }
    } else {
      if (Object.hasOwn(given, 'watch')) invalid(path + '.watch')
      // A copy per card: the blocks are kept exactly as admitted (no trim, summary or cap), and no later edit
      // of one card, update or reopen included, can reach another card's words.
      task.ownerWords = structuredClone(ownerWords)
      for (const field of BRIEF_FIELDS) {
        if (!nonblank(given[field])) invalid(path + '.' + field)
        task[field] = given[field]
      }
      if (given.procedure !== undefined) task.procedure = snapshotOf(doc, project.id, given.procedure, newId, path + '.procedure', opensNow(task))
    }
    // Block presence was checked before the kind-specific fields; a present block is normalized against the board here.
    if (given.block !== undefined) task.block = normalizeBlock(working, task, batchBlock(given.block, added, blockField), at, newId, blockField)
    added.push(task)
    working = { ...working, tasks: [...working.tasks, task] }
  })
  const { tasks } = working
  checkOpenTasks(tasks, maxOpen)
  return {
    doc: { ...doc, tasks }, project: view.ref(project.id),
    created: added.map(({ id, title, project_id }) => ({ id, title, project_id })),
  }
}

/**
 * A destination for a move: Default is active through main's root Project session; any other Project must be
 * live (not under deletion), unarchived and carry a bound active Project session. Legacy/starting/failed
 * Projects refuse project-session-unavailable rather than receiving a task no Project session can manage.
 */
function moveDestination(doc, destination, field, archivedOf) {
  if (destination.id === PROJECT.defaultId) return destination
  if (claimOf(doc)?.projects.has(destination.id)) throw refusal(CODE.projectDeleting, field)
  if (archivedOf ? archivedOf(destination) : projectSessionArchived(destination)) throw refusal(CODE.projectArchived, field)
  if (!nonblank(boundProjectSessionId(destination)) || destination.projectSessionStatus !== PROJECT.session.status.active) {
    throw refusal(CODE.projectSessionUnavailable, field)
  }
  return destination
}

/** A move to an existing Project ID (never a path): it keeps everything else, so it can never close, wake or re-arm a task. */
function moveTask(doc, args, at, scope, archivedOf) {
  checkFields(args, FIELD.moveArgs)
  if (typeof args.id !== 'string') invalid('id')
  const previous = taskInScope(doc, args.id, 'id', scope)
  checkVersion(previous, args.expectedVersion)
  const destination = moveDestination(doc, projectById(doc, args.project_id, 'project_id'), 'project_id', archivedOf)
  const index = doc.tasks.indexOf(previous)
  // Only project_id (with version/updatedAt) changes: the task session, generation, brief, owner words, additions,
  // note, review and work-session bindings stay exactly as they were; the new manager address follows project_id.
  const task = revisedTask(previous, { project_id: destination.id }, at)
  return withRevised(doc, index, previous, task)
}

function taskIndex(doc, args) {
  if (typeof args.id !== 'string') invalid('id')
  const index = doc.tasks.findIndex((task) => task.id === args.id)
  if (index < 0) throw refusal(CODE.notFound, 'id')
  return index
}

/**
 * A procedure set, replaced or removed (null) only on a task that never had a binding, else PROCEDURE_STARTED.
 * `everAttached` is the durable fact; the bounded binding history only still answers for a task attached before
 * that fact was recorded.
 */
function replacedProcedure(doc, task, value, newId) {
  const attached = task.everAttached || doc.bindings.some((binding) => binding.taskId === task.id)
  if (attached) throw refusal(CODE.procedureStarted, 'procedure')
  return value === null ? undefined : snapshotOf(doc, task.project_id, value, newId, 'procedure', opensNow(task))
}

/**
 * One task's edits or move. `author`: the id of the Session making the call, from its execution (never an argument);
 * an arm (status watching) is refused unless it is the card's own task Session (watches.js checkWatchAuthor, A02).
 * `feedback`: how a userFeedback block is taken (blocks.js normalizeBlock; main's projected question unless given, C04).
 */
export function updateTask(doc, args, at, sessionsOf, { newId, author, feedback, scope, archivedOf } = {}) {
  checkFields(args, FIELD.updateArgs)
  if (Object.hasOwn(args, 'project_id')) return moveTask(doc, args, at, scope, archivedOf)
  if (scope !== undefined) taskInScope(doc, args.id, 'id', scope)
  const names = FIELD.update.filter((name) => Object.hasOwn(args, name))
  if (names.length === 0) invalid(FIELD.update.join('|'))
  const changes = Object.fromEntries(names.filter((name) => name !== 'procedure').map((name) => [name, TASK_FIELD[name](args[name], name)]))
  const index = taskIndex(doc, args)
  const previous = doc.tasks[index]
  checkVersion(previous, args.expectedVersion)
  if (isScheduledWatch(previous) && Object.hasOwn(args, 'watch')) invalid('watch')
  if (Object.hasOwn(args, 'procedure')) changes.procedure = replacedProcedure(doc, previous, args.procedure, newId)
  if (changes.status !== undefined) {
    // A procedure set in the same call governs the status at once (its steps derive it): refused, never half applied.
    const task = Object.hasOwn(changes, 'procedure') ? { ...previous, procedure: changes.procedure } : previous
    const refused = transitionRefusal({ task, to: changes.status, sessions: sessionsOf(previous.id) })
    if (refused) throw transitionError(refused)
  }
  if (changes.status === STATUS.blocked) changes.block = normalizeBlock(doc, previous, args.block, at, newId, undefined, feedback)
  else if (Object.hasOwn(args, 'block')) invalid('block')
  if (changes.status === STATUS.awaitingReview) changes.review = normalizeReview(args.review, at, newId)
  else if (Object.hasOwn(args, 'review')) invalid('review')
  if (changes.status === STATUS.watching) {
    // A re-arm (only a watching task reaches here): its reaction procedure, if finished, waits for the next fire.
    // Every arm passes here, so this is the one in-write check of its author against the card's latest binding.
    checkWatchAuthor(previous, author)
    changes.watch = armWatch(doc, previous, args.watch, { at, newId })
    const procedure = rearmed(Object.hasOwn(changes, 'procedure') ? changes.procedure : previous.procedure)
    if (procedure !== previous.procedure) changes.procedure = procedure
  } else if (Object.hasOwn(args, 'watch')) invalid('watch')
  const task = revisedTask(previous, changes, at)
  return withRevised(doc, index, previous, task)
}

/**
 * taskboard_update's arm of a watching card (status watching), checked before its write starts (A02): `author` must be
 * the card's own task Session. Any other case is left to updateTask, which checks the arm's author again in the write.
 */
export function checkUpdateArm(doc, args, author) {
  if (!isRecord(args) || args.status !== STATUS.watching) return
  const task = doc.tasks.find((item) => item.id === args.id)
  if (task !== undefined && isWatching(task)) checkWatchAuthor(task, author)
}

/**
 * taskboard_write_watch_hook's arguments, checked before its subagent starts: `taskId` re-arms, which only that
 * watching card's own task Session (`author`) may (A02); without it the hook is only saved.
 */
export function watchHookArgs(doc, args, author) {
  checkFields(args, FIELD.watchHookArgs)
  if (args.taskId !== undefined) checkWatchAuthor(watchingTaskIn(doc, args.taskId), author)
  if (args.sourceTaskId !== undefined && (typeof args.sourceTaskId !== 'string' || args.taskId === undefined)) invalid('sourceTaskId')
  return args
}

/** The open watching task `taskId` names (a re-arm by taskboard_write_watch_hook). */
function watchingTaskIn(doc, taskId) {
  if (typeof taskId !== 'string') invalid('taskId')
  const task = doc.tasks.find((item) => item.id === taskId)
  if (!task) throw refusal(CODE.notFound, 'taskId')
  if (!isWatching(task)) throw refusal(CODE.taskKindWatching, 'taskId', undefined, { hint: TRANSITION_HINT[TRANSITION_CODE.taskKindWatching] })
  return task
}

/**
 * The second half of taskboard_write_watch_hook, in the commit that saved `hook` (the owner, 2026-12-09: one step):
 * the watching task `args.taskId` armed with it by `author` (the calling Session's id; updateTask refuses any but the
 * card's own task Session, A02). Creating a watching task is taskboard_add's (split task A01), so the arm never makes
 * a card. Also the arm of a task's own definition (service.js watchOwn). @returns {{doc, task?}}
 */
export function armWatchingTask(doc, args, hook, at, newId, author) {
  if (args.taskId === undefined) return { doc }
  const arm = { hookId: hook.id, ...(args.sourceTaskId === undefined ? {} : { taskId: args.sourceTaskId }) }
  watchingTaskIn(doc, args.taskId)
  const next = updateTask(doc, { id: args.taskId, status: STATUS.watching, watch: arm }, at, () => [], { newId, author })
  return { doc: next.doc, task: next.task }
}

export const readArgs = (args) => { checkFields(args, FIELD.readArgs); return args }
/**
 * One explicit incremental addition to a card (split task B06): appended in commit order with its own stable id,
 * beside the original brief, owner's words and note (never replacing them, and never reusing the brief as input).
 * `own` selects the task-role shape (taskId, already guarded to the caller's binding); main uses id. Every committed
 * addition of a card with its own task Session becomes one task-addressed queue fact keyed by its addition id, so
 * only still-pending additions are handed over, in commit order, and a later append never resends an admitted one.
 */
export function appendTask(doc, args, at, newId, { own = false, scope } = {}) {
  checkFields(args, own ? FIELD.appendOwnArgs : FIELD.appendArgs)
  const field = own ? 'taskId' : 'id'
  const taskId = args[field]
  if (typeof taskId !== 'string') invalid(field)
  if (!nonblank(args.text)) invalid('text')
  if (!own && scope !== undefined) taskInScope(doc, taskId, field, scope)
  const index = doc.tasks.findIndex((task) => task.id === taskId)
  if (index < 0) throw refusal(CODE.notFound, field)
  const previous = doc.tasks[index]
  checkVersion(previous, args.expectedVersion)
  if (isClosed(previous)) throw refusal(CODE.taskClosed, field)
  const addition = { id: newId(ID.addition), text: args.text, at }
  // L10: only a task's own pending final review (reviewOf) is invalidated by an appended requirement; an
  // awaiting_review status derived from a procedure step keeps its step review. Returning to in_progress in this
  // same commit uses withTasks' status-change cleanup to drop task.review and record the closed review, so a
  // decision carrying the old review id can no longer pass ownerClose's pre-write recheck.
  const awaitingFinal = reviewOf(previous) !== undefined
  const task = revisedTask(previous, {
    additions: [...(previous.additions ?? []), addition],
    ...(awaitingFinal ? { status: STATUS.inProgress } : {}),
  }, at)
  const revised = withRevised(doc, index, previous, task)
  const committed = awaitingFinal ? withTasks(doc, revised.doc.tasks, { at }) : revised.doc
  // Without a task Session there is no task lane to address; the card keeps the addition and main is not woken.
  const finalTask = committed.tasks[index]
  if (!hasTaskSession(finalTask)) return { doc: committed, task: finalTask, addition }
  const noticeId = SCHEDULE.notice.addition + addition.id
  const notice = { noticeId, taskIds: [finalTask.id], additionId: addition.id, text: addition.text, wake: true, recipient: FACT_RECIPIENT.task }
  return { doc: withNotice(committed, notice), task: finalTask, addition }
}
/**
 * One task's latest report (split task U12): an explicit publish replaces only this task's previous report, in commit
 * order. It is the caller's verified binding (taskId) on its own open card; ordinary updates, notes, reviews, activity
 * and process output never create or replace it. No history is kept, and an older card without one keeps none.
 */
export function reportTask(doc, args, at) {
  checkFields(args, FIELD.reportOwnArgs)
  const taskId = args.taskId
  if (typeof taskId !== 'string') invalid('taskId')
  if (!nonblank(args.text)) invalid('text')
  const index = doc.tasks.findIndex((task) => task.id === taskId)
  if (index < 0) throw refusal(CODE.notFound, 'taskId')
  const previous = doc.tasks[index]
  checkVersion(previous, args.expectedVersion)
  if (isClosed(previous)) throw refusal(CODE.taskClosed, 'taskId')
  const task = revisedTask(previous, { latestReport: { text: args.text, at } }, at)
  return withRevised(doc, index, previous, task)
}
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
