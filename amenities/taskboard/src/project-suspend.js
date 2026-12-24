/**
 * A task is suspended while its own Project is archived (the owner, 2026-12-24): nothing reaches its Session, as with a stopped
 * task. Read live from the archive and never stored on the task, so nothing that lifts a stop (the owner's answer to a card, their
 * words in its Session) sets it going before the Project is restored. Each Project counts by itself: one can be restored alone.
 */
import { projectSessionArchived } from './project-handoff.js'
import { isStopped } from './wake.js'

export function isSuspended(doc, task) {
  const project = doc.projects.find(({ id }) => id === task?.project_id)
  return project !== undefined && projectSessionArchived(project)
}
/** Whether nothing may set `taskId` going now: stopped, or suspended with its Project. */
export const isAtRest = (doc, taskId) => isStopped(doc, taskId) || isSuspended(doc, doc.tasks.find(({ id }) => id === taskId))
