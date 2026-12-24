/**
 * A parent Project reclaims one of its direct child Projects (docs/design/project-reclaim, main path): the child's short
 * final status goes to the parent's session (main for Default) and the child's own Project session is archived.
 * Pure: project-service.js archives in between. The status is written from the board, not by the child's model, so a
 * reclaim waits for no turn and cannot be left half done by one.
 */
import { randomUUID } from 'node:crypto'
import { MESSAGE } from './constants/presentation.js'
import { PROJECT } from './constants/projects.js'
import { FACT_RECIPIENT } from './constants/scheduling.js'
import { STATUS, isClosed } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { codePoints, refusal } from './input.js'
import { projection } from './projects.js'
import { withNotice } from './tasks.js'
import { isOnlyWatch } from './watch/classification.js'

const { reclaim: RECLAIM } = PROJECT

/** The Project whose session manages `project`'s parent level: Home's Projects are Default Project's, that is main's. */
export const parentIdOf = (project) => project.parent_project_id ?? PROJECT.defaultId

/** Refuses while `project` still has open work, so a reclaim never has to move or drop any. Its watching tasks stay: archived, they check nothing (docs/design/simple-watch). `archived`, `running`: the live state of a Project. */
export function requireNoOpenWork(doc, project, { archived, running }) {
  const refuse = (reason, count) => { throw refusal(CODE.projectOpenWork, undefined, undefined, { reason, count, hint: RECLAIM.hint[reason] }) }
  const children = doc.projects.filter((item) => item.parent_project_id === project.id && !archived(item)).length
  if (children > 0) refuse(RECLAIM.reason.projects, children)
  const open = doc.tasks.filter((task) => task.project_id === project.id && !isClosed(task) && !isOnlyWatch(task)).length
  if (open > 0) refuse(RECLAIM.reason.tasks, open)
  if (running(project)) refuse(RECLAIM.reason.running, 1)
}

/** `text`, cut with an ellipsis past `max` code points. */
export const shortened = (text, max) => (codePoints(text) > max ? [...text].slice(0, max - 1).join('') + MESSAGE.ellipsis : text)

/** What was done in `project` and in the sub-Projects it reclaimed before. */
function finalStatus(doc, project) {
  const inside = new Set(projection(doc).descendants(project.id))
  const having = (status) => doc.tasks.filter((task) => inside.has(task.project_id) && task.status === status)
  const done = having(STATUS.done)
  return shortened([
    RECLAIM.head(project),
    RECLAIM.goal(shortened(project.brief.goal, PROJECT.goalChars)),
    RECLAIM.counts(done.length, having(STATUS.dropped).length),
    ...done.map((task) => RECLAIM.task(task.title, task.latestReport?.text)),
  ].join('\n'), RECLAIM.statusChars)
}

/** `doc` with the parent's session told once of `project`'s final status. */
export const withFinalStatus = (doc, project) => withNotice(doc, {
  noticeId: RECLAIM.notice + randomUUID(), taskIds: [], wake: true, text: finalStatus(doc, project),
  recipient: FACT_RECIPIENT.project, projectId: parentIdOf(project),
})
