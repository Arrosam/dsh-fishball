/**
 * A Project is archived whatever it still has to do (the owner, 2026-12-24): it goes back to its parent, whose session (main for
 * Default) is told its short final status, and it takes its active sub-Projects along. Its tasks are suspended (project-suspend.js)
 * and go on once it is restored. The parent's session may archive a finished child by itself; for one with unfinished tasks the
 * owner is asked first, on a card (panels.js).
 * On the Project record: `archivedWith`, the Project it was archived along with and comes back with; `cut`, the archive ended a turn
 * of its session; `cutTasks`, the ids of its tasks whose session's turn it ended; `archiveRequest` `{id, at}`, its parent's session
 * asked the owner to archive it.
 * Pure: project-service.js archives in between. The status is written from the board, not by the child's model, so an archive waits
 * for no turn and cannot be left half done by one.
 */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { MESSAGE } from './constants/presentation.js'
import { PROJECT } from './constants/projects.js'
import { FACT_RECIPIENT } from './constants/scheduling.js'
import { STATUS, isClosed } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { sendMessage } from './exchanges.js'
import { codePoints, refusal } from './input.js'
import { ownWatchRuns } from './prompt-watch.js'
import { claimOf, projection } from './projects.js'
import { hasTaskSession, withNotice } from './tasks.js'
import { awaitsFishball, isStopped, isUnlocked, resolvedText } from './wake.js'
import { isOnlyWatch } from './watch/classification.js'

const { reclaim: RECLAIM } = PROJECT

/** The Project whose session manages `project`'s parent level: Home's Projects are Default Project's, that is main's. */
export const parentIdOf = (project) => project.parent_project_id ?? PROJECT.defaultId

/** The Projects below `project` that are archived along with it: the active ones, and those an earlier try already archived with it. */
export const takenAlong = (doc, project, archived) => {
  const view = projection(doc)
  return view.descendants(project.id).map((id) => view.byId.get(id))
    .filter((item) => item.id !== project.id && (!archived(item) || item.archivedWith === project.id))
}
/** The Projects that come back with `project`: those that were archived along with it. */
export const broughtBack = (doc, project, archived) => doc.projects.filter((item) => item.archivedWith === project.id && archived(item))

const inside = (projects) => { const ids = new Set(projects.map(({ id }) => id)); return (task) => ids.has(task.project_id) }
/** The open tasks of `projects`, watching ones too. */
export const openTasksOf = (doc, projects) => doc.tasks.filter((task) => !isClosed(task) && inside(projects)(task))
/** The open tasks of `projects` that are work, not only a watch. */
export const unfinishedOf = (doc, projects) => openTasksOf(doc, projects).filter((task) => !isOnlyWatch(task))

/** A finished Project's session may still be writing its last reply: its parent's session, which archives without the owner, waits for that. */
export function requireIdle(projects, running) {
  const count = projects.filter(running).length
  if (count > 0) throw refusal(CODE.projectOpenWork, undefined, undefined, { reason: RECLAIM.reason, count, hint: RECLAIM.hint })
}

const changedProjects = (doc, change) => {
  const projects = doc.projects.map(change)
  return projects.every((item, at) => item === doc.projects[at]) ? doc : { ...doc, projects }
}
/** The ids of `project`'s open tasks whose session is in a turn now (`running(task)`). */
export const busyTasks = (doc, project, running) => openTasksOf(doc, [project]).filter((task) => hasTaskSession(task) && running(task)).map(({ id }) => id)
/** `project` with `ids` as the tasks whose turn its archive ends. */
const withCutTasks = (project, ids) => {
  const { cutTasks: before = [], ...rest } = project
  return isDeepStrictEqual(before, ids) ? project : { ...rest, ...(ids.length > 0 ? { cutTasks: ids } : {}) }
}
/** `doc` with that alone marked: DSH itself archived `projectId`'s session. */
export const withTasksCut = (doc, projectId, ids) => changedProjects(doc, (item) => (item.id === projectId ? withCutTasks(item, ids) : item))
/**
 * `doc` with what the archive of `project` and `along` leaves on their records. `running`, `taskRunning`: whether a Project's or a
 * task's session is in a turn now; what an earlier try of the same archive marked stays.
 */
export const withArchiveMarks = (doc, project, along, running, taskRunning) => {
  const with_ = new Set(along.map(({ id }) => id))
  return changedProjects(doc, (record) => {
    if (record.id !== project.id && !with_.has(record.id)) return record
    const archivedWith = with_.has(record.id) ? project.id : undefined
    const again = record.archivedWith !== undefined && record.archivedWith === archivedWith
    const item = withCutTasks(record, [...new Set([...(again ? record.cutTasks ?? [] : []), ...busyTasks(doc, record, taskRunning)])])
    const { archivedWith: before, cut: wasCut, ...rest } = item
    const cut = running(item) || (again && wasCut === true)
    return before === archivedWith && (wasCut === true) === cut ? item
      : { ...rest, ...(archivedWith === undefined ? {} : { archivedWith }), ...(cut ? { cut } : {}) }
  })
}

/**
 * `doc` with everything that was at work in the restored `projects` told once to go on: each task its Session leads, unless it waits
 * for something (its own watch too, if the archive cut no turn of it) or was stopped before, and a Project's
 * session whose turn the archive cut. `instructed`: the Project whose session the owner's instruction sets going.
 */
export function withRestored(doc, projects, { at, newId, instructed }) {
  const isIn = inside(projects)
  const cutTasks = new Set(doc.projects.filter((item) => projects.some(({ id }) => id === item.id)).flatMap((item) => item.cutTasks ?? []))
  const told = doc.tasks
    .filter((task) => isIn(task) && !isClosed(task) && hasTaskSession(task) && awaitsFishball(task) && !isOnlyWatch(task) && (!ownWatchRuns(task) || cutTasks.has(task.id)) && !isStopped(doc, task.id))
    // In the one message, since it takes the place of the reminder that would have told how the task's block was lifted.
    .reduce((next, { id }) => {
      const task = next.tasks.find((item) => item.id === id)
      return sendMessage(next, task, { text: RECLAIM.taskGoOn(isUnlocked(task) ? resolvedText(task.block.resolution) : undefined) }, at, newId).doc
    }, doc)
  const cut = told.projects.filter((item) => projects.some(({ id }) => id === item.id) && item.cut === true)
  return cut.filter((item) => item.id !== instructed && item.projectSessionStatus === PROJECT.session.status.active).reduce((next, { id }) => withNotice(next, {
    noticeId: RECLAIM.restoredNotice + randomUUID(), taskIds: [], wake: true, text: RECLAIM.projectGoOn, recipient: FACT_RECIPIENT.project, projectId: id,
  }), changedProjects(told, (item) => {
    if (!projects.some(({ id }) => id === item.id) || (item.cut === undefined && item.archivedWith === undefined && item.archiveRequest === undefined && item.cutTasks === undefined)) return item
    const { cut: _cut, cutTasks: _tasks, archivedWith: _with, archiveRequest: _asked, ...rest } = item
    return rest
  }))
}

/** `doc` with the owner asked whether `project` may be archived; one request at a time. */
export const withArchiveRequest = (doc, project, id, at) => changedProjects(doc, (item) => (item.id === project.id && item.archiveRequest === undefined ? { ...item, archiveRequest: { id, at } } : item))
/** `doc` without the requests on `projects`, which are archived now. */
export const withoutRequests = (doc, projects) => changedProjects(doc, (item) => {
  if (item.archiveRequest === undefined || !projects.some(({ id }) => id === item.id)) return item
  const { archiveRequest: _asked, ...rest } = item
  return rest
})
/** The archive requests the owner has not answered: `{project, unfinished}`. */
export const archiveRequests = (doc, archived) => doc.projects
  .filter((project) => project.archiveRequest !== undefined && !archived(project) && !claimOf(doc)?.projects.has(project.id))
  .map((project) => ({ project, unfinished: unfinishedOf(doc, [project, ...takenAlong(doc, project, archived)]) }))
/** `doc` with that request declined, and the parent's session told so, with the owner's `words` if any. */
export const withDeclined = (doc, project, words) => withNotice(withoutRequests(doc, [project]), { noticeId: RECLAIM.declinedNotice + project.archiveRequest.id, taskIds: [], wake: true, text: RECLAIM.declined(project, words), recipient: FACT_RECIPIENT.project, projectId: parentIdOf(project) })

/** `text`, cut with an ellipsis past `max` code points. */
export const shortened = (text, max) => (codePoints(text) > max ? [...text].slice(0, max - 1).join('') + MESSAGE.ellipsis : text)

/** What was done in `project` and in the Projects below it, and how much of it is unfinished. */
function finalStatus(doc, project) {
  const view = projection(doc)
  const all = view.descendants(project.id).map((id) => view.byId.get(id))
  const having = (status) => doc.tasks.filter((task) => inside(all)(task) && task.status === status)
  const done = having(STATUS.done)
  return shortened([
    RECLAIM.head(project),
    RECLAIM.goal(shortened(project.brief.goal, PROJECT.goalChars)),
    RECLAIM.counts(done.length, having(STATUS.dropped).length, unfinishedOf(doc, all).length),
    ...done.map((task) => RECLAIM.task(task.title, task.latestReport?.text)),
  ].join('\n'), RECLAIM.statusChars)
}

/** `doc` with the parent's session told once of `project`'s final status. */
export const withFinalStatus = (doc, project) => withNotice(doc, {
  noticeId: RECLAIM.notice + randomUUID(), taskIds: [], wake: true, text: finalStatus(doc, project),
  recipient: FACT_RECIPIENT.project, projectId: parentIdOf(project),
})
