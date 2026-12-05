/**
 * Projects as Fishball's taskboard_project and the owner's deletion route change them
 * (docs/design/taskboard-v3): create, rename, list, and a deletion that is a close operation (each
 * task closed on the one close queue, as an ordinary Drop is).
 */
import { END_REASON, SESSION_OUTCOME } from './constants/closes.js'
import { ID, LIMITS } from './constants/persistence.js'
import { ACTIVITY } from './constants/presentation.js'
import { PROJECT } from './constants/projects.js'
import { SCHEDULE } from './constants/scheduling.js'
import { STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { checkFields, invalid, isRecord, refusal } from './input.js'
import { revisedTask } from './revision.js'
import { newId, taskIn } from './board-context.js'
import { withActivity, withStatus } from './tasks.js'
import { sessionOut } from './close.js'
import { OWNER_TEXT } from './wake.js'
import { createProject, deletionScope, projectArgs, projection, renameProject } from './projects.js'
import { serialQueue } from './serial.js'

/** The owner route's Project deletion body: the manager tool's delete without its `action`. */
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
  const notice = { noticeId: newId(SCHEDULE.notice.close), taskIds: [], text: OWNER_TEXT.deleteNotice(deleted), wake: false }
  return {
    operationId: claim.operation_id,
    doc: {
      ...doc,
      tasks: doc.tasks.map((task) => (tasks.has(task.id) ? revisedTask(task, { project_id: PROJECT.defaultId }, at) : task)),
      projects: doc.projects.filter((item) => !removed.has(item.id)),
      procedures: doc.procedures.filter((item) => !removed.has(item.project_id)),
      deletion: null,
      deletions: [...doc.deletions, { token: claim.token, deleted }].slice(-LIMITS.deletionReceipts),
      outbox: told ? [...doc.outbox, notice] : doc.outbox,
    },
  }
}

/** @param deps.board - the Store; deps.closes - the close service; deps.scheduler - its `hold(taskId)`. */
export function createProjectService({ board, closes, scheduler }) {
  // Deletions run one at a time (their own queue; each claim is taken on the close queue).
  const deletions = serialQueue()

  const projectWrite = (change) => board.writeEntry(change, (doc, id) => {
    const { direct: _direct, subtree: _subtree, ...project } = projection(doc).entry(doc.projects.find((item) => item.id === id))
    return { project }
  })

  /** The manager's taskboard_project: create, rename, list, delete (preview, then confirm). */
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

  /**
   * A Project deletion (docs/design/taskboard-v3 "Project deletion is a close operation"): without a
   * token, the preview, with no effects; with the preview's token, the cascade. Deletions run one at a
   * time; a replayed token answers the finished deletion's receipt and does nothing more.
   */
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
   * Close every claimed task through the shared close as an ordinary Drop does, then, in one commit,
   * keep them in Default Project and remove the claimed Projects. Each task's outcomes are recorded
   * with its close, so after a restart the remaining tasks are closed and an interrupted one reports
   * its ended bindings as `unknown` rather than repeating a remote effect it cannot verify.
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
    /** The owner's deletion route: `{id}` previews, `{id, confirm_token}` commits. */
    deleteProject: (body) => { checkFields(body, OWNER_DELETE_ARGS); return deleteProject(body, PROJECT.caller.owner) },
    /** A deletion interrupted by a restart continues before anything else may touch its members. */
    recoverDeletion: () => (board.read().deletion ? deletions(finishDeletion) : Promise.resolve()),
  })
}
