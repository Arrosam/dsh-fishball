/** Fishball's taskboard_project and the owner's deletion route: create, rename, list, and a deletion that closes each task as a Drop does. */
import { CLOSE_SOURCE, END_REASON, SESSION_OUTCOME } from './constants/closes.js'
import { ID, LIMITS } from './constants/persistence.js'
import { ACTIVITY } from './constants/presentation.js'
import { PROJECT } from './constants/projects.js'
import { SCHEDULE } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { checkFields, invalid, isRecord, refusal, revisedTask } from './input.js'
import { newId, taskIn } from './board-context.js'
import { withActivity, withNotice, withStatus } from './tasks.js'
import { sessionOut } from './close.js'
import { OWNER_TEXT } from './wake.js'
import { createProject, deletionScope, projectArgs, projection, renameProject } from './projects.js'
import { serialQueue } from './store.js'

const OWNER_DELETE_ARGS = Object.freeze(['id', 'confirm_token'])

/** One claimed task's close outcomes, with an interrupted close's ended bindings as `unknown`, on the claim. */
function recordDeleted(doc, taskId, results, at) {
  const claim = doc.deletion
  const handled = new Set(results.map(({ binding }) => binding.bindingId))
  const interrupted = doc.bindings.filter((binding) => binding.taskId === taskId && binding.endedAt !== null && binding.endedAt >= claim.at
    && binding.endReason === END_REASON.dropped && !handled.has(binding.bindingId))
  const outcomes = [...results.map(({ binding, outcome }) => sessionOut(binding, outcome)), ...interrupted.map((binding) => sessionOut(binding, SESSION_OUTCOME.unknown))]
  const next = withActivity(doc, taskId, ACTIVITY.project, PROJECT.activity(claim.project_path), at)
  return { ...next, deletion: { ...claim, closed: [...claim.closed, taskId], sessions: [...claim.sessions, ...outcomes] } }
}

/** The deletion's last commit: its tasks kept in Default Project, its Projects and their procedures removed, the receipt kept. */
function finalizeDeletion(doc, at) {
  const claim = doc.deletion
  const tasks = new Set(claim.task_ids)
  const removed = new Set(claim.project_ids)
  const deleted = {
    operation_id: claim.operation_id, id: claim.id, project_path: claim.project_path, removed_project_ids: claim.project_ids,
    task_ids: claim.task_ids, destination: projection(doc).ref(PROJECT.defaultId), sessions: claim.sessions,
  }
  const told = claim.caller === PROJECT.caller.owner || claim.sessions.some(({ outcome }) => outcome !== SESSION_OUTCOME.released)
  const next = {
    ...doc,
    tasks: doc.tasks.map((task) => (tasks.has(task.id) ? revisedTask(task, { project_id: PROJECT.defaultId }, at) : task)),
    projects: doc.projects.filter((item) => !removed.has(item.id)),
    procedures: doc.procedures.filter((item) => !removed.has(item.project_id)),
    deletion: null,
    deletions: [...doc.deletions, { token: claim.token, deleted }].slice(-LIMITS.deletionReceipts),
  }
  return {
    operationId: claim.operation_id,
    doc: told ? withNotice(next, {
      noticeId: SCHEDULE.notice.close + claim.operation_id, taskIds: [], text: OWNER_TEXT.deleteNotice(deleted), wake: false,
    }) : next,
  }
}

export function createProjectService({ board, closes, scheduler }) {
  // Deletions run one at a time (their own queue; each claim is taken on the close queue).
  const deletions = serialQueue()

  const projectWrite = (change) => board.writeEntry(change, (doc, id) => {
    const { direct: _direct, subtree: _subtree, ...project } = projection(doc).entry(doc.projects.find((item) => item.id === id))
    return { project }
  })

  function project(args) {
    projectArgs(args)
    switch (args.action) {
      case PROJECT.action.create: return projectWrite((doc) => createProject(doc, args, newId))
      case PROJECT.action.rename: return projectWrite((doc) => renameProject(doc, args))
      case PROJECT.action.list: {
        const doc = board.read()
        return { ok: true, revision: doc.revision, projects: projection(doc).entries() }
      }
      default: return deleteProject(args, PROJECT.caller.manager)
    }
  }

  /** Without a token the preview (no effects); with its token the cascade; a replayed token answers the finished receipt. */
  function deleteProject(args, caller) {
    if (!isRecord(args)) invalid()
    if (args.confirm_token === undefined) {
      const doc = board.read()
      return { ok: true, revision: doc.revision, preview: deletionScope(doc, args.id, caller) }
    }
    if (typeof args.confirm_token !== 'string') invalid('confirm_token')
    return deletions(() => confirmDeletion(args, caller))
  }

  const receiptOf = (token) => board.read().deletions.find((item) => item.token === token)
  async function confirmDeletion({ id, confirm_token: token }, caller) {
    // A replay of a claimed deletion (a retry after a failure) resumes it rather than claiming again.
    if (!receiptOf(token) && board.read().deletion?.token !== token) {
      // Claimed inside the close queue, so no individual close is between its stop and its commit.
      await closes.enqueue(() => board.change((doc) => {
        if (doc.deletion) throw refusal(CODE.projectDeleting)
        const scope = deletionScope(doc, id, caller)
        if (scope.confirm_token !== token) throw refusal(CODE.stale, 'confirm_token')
        const deletion = {
          operation_id: newId(ID.deletion), token, caller, id, project_path: scope.project_path,
          project_ids: scope.project_ids, task_ids: scope.task_ids, at: board.now(), closed: [], sessions: [],
        }
        return { doc: { ...doc, deletion }, operationId: deletion.operation_id }
      }))
    }
    if (!receiptOf(token)) await finishDeletion()
    return { ok: true, revision: board.read().revision, deleted: receiptOf(token).deleted }
  }

  /**
   * Close every claimed task through the shared close, then finalize in one commit. Each task's outcomes
   * are recorded with its close, so a restart closes the rest and reports an interrupted one's ended
   * bindings as `unknown` rather than repeating a remote effect.
   */
  async function finishDeletion() {
    const claim = board.read().deletion
    if (!claim) return undefined
    const unhold = claim.task_ids.map((taskId) => scheduler.hold(taskId))
    try {
      for (const taskId of claim.task_ids) {
        if (board.read().deletion.closed.includes(taskId)) continue
        await closes.closeTask({
          taskId, operationId: claim.operation_id, reason: PROJECT.reason, endReason: END_REASON.dropped, noticePrefix: SCHEDULE.notice.close,
          source: CLOSE_SOURCE.projectDelete,
          check: () => {},
          change: (doc, at) => {
            const task = taskIn(doc, taskId)
            return { doc: task.status === STATUS.dropped ? doc : withStatus(doc, task, STATUS.dropped, at) }
          },
          record: (doc, { results, at }) => recordDeleted(doc, taskId, results, at),
          notice: () => undefined,
        })
      }
      return await board.write((doc, at) => finalizeDeletion(doc, at))
    } finally {
      for (const release of unhold) release()
    }
  }

  return Object.freeze({
    project,
    deleteProject: (body) => { checkFields(body, OWNER_DELETE_ARGS); return deleteProject(body, PROJECT.caller.owner) },
    /** A deletion interrupted by a restart continues before anything else may touch its members. */
    recoverDeletion: () => (board.read().deletion ? deletions(finishDeletion) : Promise.resolve()),
  })
}
