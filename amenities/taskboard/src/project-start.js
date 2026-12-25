/**
 * A Project whose session does not run: its start or its first turn failed, or it was never started (it comes from a release
 * before Project sessions). What waits for it reaches nobody, so the one session that can start a Project hears of it once
 * per situation. That is main: a Project session neither creates nor starts one (project-entries.js), so a parent
 * Project is not told. The notice names the Project and the failure's code, never what waits, and main may not answer that.
 *
 * On the Project record: `startNotice` `{noticeId, again?}`, this situation's notice; `firstTurn` (PROJECT.firstTurn), kept from
 * the start until the session completed a turn. A record without `firstTurn` had one, or is from before this rule.
 * `startTold`: the notices given since the session last completed a turn. Main starts it again when told, so a cause that stays
 * would tell it forever; after EXCHANGE_LIMIT.tells it is told no more (the owner's three-reminders rule), and the page still shows it.
 */
import { randomUUID } from 'node:crypto'
import { TURN_OUTCOME } from 'fishball-shared/wake-source'
import { EXCHANGE_LIMIT } from './constants/exchanges.js'
import { FACT_RECIPIENT } from './constants/scheduling.js'
import { PROJECT } from './constants/projects.js'
import { claimOf } from './projects.js'
import { isHidden, isLegacyProject, projectSessionArchived, withProjectHandoff } from './project-handoff.js'
import { withNotice } from './tasks.js'

const { status: STATUS } = PROJECT.session
const { firstTurn: FIRST_TURN, start: START } = PROJECT
const projectIn = (doc, id) => doc.projects.find((item) => item.id === id)
const withProject = (doc, project, next) => ({ ...doc, projects: doc.projects.with(doc.projects.indexOf(project), next) })

/** Whether only a start by main or the owner lets `project`'s session run. One that is starting, archived (or below an archived one) or being deleted is not such. */
export const needsStart = (doc, project) => project !== undefined && project.id !== PROJECT.defaultId
  && (isLegacyProject(project) || project.projectSessionStatus === STATUS.startFailed)
  && !claimOf(doc)?.projects.has(project.id) && !isHidden(doc, project)

/** Whether `project`'s session cannot take anything yet: it was never started, failed to start or is starting; archived or not. */
export const notStarted = (project) => project !== undefined && project.id !== PROJECT.defaultId
  && (isLegacyProject(project) || project.projectSessionStatus === STATUS.startFailed || project.projectSessionStatus === STATUS.starting)

/** The notice as it is when read. */
export const startText = (project) => (isLegacyProject(project) ? START.never(project) : START.failed(project, project.projectHandoff?.lastError ?? PROJECT.run.failedCode))

/** Tells main that `projectId` needs a start, unless it was told of this situation, or as often as it is told in a row. */
export function tellNeedsStart(doc, projectId) {
  const project = projectIn(doc, projectId)
  if (!needsStart(doc, project) || project.startNotice !== undefined || (project.startTold ?? 0) >= EXCHANGE_LIMIT.tells) return doc
  return told(doc, project, 0)
}
function told(doc, project, again) {
  const noticeId = START.notice + project.id + START.separator + randomUUID()
  const marked = withProject(doc, project, {
    ...project, startNotice: { noticeId, unread: true, ...(again === 0 ? {} : { again }) },
    // Told again because it was not read is the same notice.
    startTold: (project.startTold ?? 0) + (again === 0 ? 1 : 0),
  })
  return withNotice(marked, { noticeId, taskIds: [], wake: true, needsStart: project.id, text: startText(project), recipient: FACT_RECIPIENT.project, projectId: PROJECT.defaultId })
}

/** The Projects main's live board lists as not running for want of a start: each that failed, and one never started once main was told; not
 * while its notice still waits to be read, or main would report it twice. */
export const startsNeeded = (doc) => doc.projects.filter((project) => needsStart(doc, project) && project.startNotice?.unread !== true && (!isLegacyProject(project) || project.startNotice !== undefined))
  .map(({ id, name, projectHandoff }) => ({ projectId: id, name, ...(projectHandoff?.lastError === undefined ? {} : { code: projectHandoff.lastError }) }))

/** `doc` with main told of every Project that needs a start and has a waking fact of the board waiting. */
export const tellWaitingStarts = (doc) => [...new Set(Object.values(doc.facts ?? {})
  .filter((fact) => fact.wake === true && fact.recipient === FACT_RECIPIENT.project && fact.projectId !== PROJECT.defaultId)
  .map(({ projectId }) => projectId))].reduce(tellNeedsStart, doc)

/** The notice `key` is over: main read it, or it was dropped with a failed turn. */
export function startRead(doc, projectId, key) {
  const project = projectIn(doc, projectId)
  // A Project being deleted takes no write; `deletionReleased` settles it if it stays.
  if (project?.startNotice?.noticeId !== key || claimOf(doc)?.projects.has(projectId)) return doc
  const { unread: _read, ...startNotice } = project.startNotice
  return withProject(doc, project, { ...project, startNotice })
}
/** The claimed Projects stay after all: a start notice withdrawn meanwhile hides none of them from main's live board. */
export const deletionReleased = (doc) => [...claimOf(doc)?.projects ?? []].reduce((next, id) => {
  const { noticeId } = projectIn(next, id)?.startNotice ?? {}
  return noticeId === undefined ? next : startRead(next, id, noticeId)
}, { ...doc, deletion: null })

/** The notice `key` left the queue unread (main was stopped first): told again, a bounded number of times. */
export function startUnread(doc, projectId, key) {
  const project = projectIn(doc, projectId)
  // Withdrawn since the Project was archived meanwhile: nobody was told, so whatever waits once it is back tells it.
  if (project?.startNotice?.noticeId === key && isHidden(doc, project)) {
    const { startNotice: _untold, startTold = 1, ...rest } = project
    return withProject(doc, project, { ...rest, startTold: startTold - 1 })
  }
  const again = (project?.startNotice?.again ?? 0) + 1
  return needsStart(doc, project) && project.startNotice?.noticeId === key && again <= EXCHANGE_LIMIT.redeliveries ? told(doc, project, again) : startRead(doc, projectId, key)
}

/** Whether the board's queued fact `ref` about a Project's start (`needsStart`, `startedAgain`) still holds. */
export function startFactCurrent(doc, key, ref) {
  if (ref.startedAgain !== undefined) {
    const again = projectIn(doc, ref.startedAgain)
    return again?.firstTurn === FIRST_TURN.retried && again.goOn === key
  }
  const project = projectIn(doc, ref.needsStart)
  return needsStart(doc, project) && project.startNotice?.noticeId === key
}

/** `project` recorded as failed to start with `code`: a new situation, whose notice is still to be given. */
export function startFailed(project, handoff, code) {
  const { startNotice: _past, ...rest } = project
  return { ...rest, projectSessionStatus: STATUS.startFailed, projectHandoff: withProjectHandoff(project.projectHandoff, handoff, code) }
}

/** `project` started, its handoff at `state`. A first turn that has already failed meanwhile stands: only a new start clears it. */
function started(project, state) {
  if (project.firstTurn === FIRST_TURN.failed) return { ...project, projectHandoff: withProjectHandoff(project.projectHandoff, state, project.projectHandoff.lastError) }
  const { startNotice: _over, startTold, ...rest } = project
  // Only a completed turn shows that the cause is gone (`projectTurnEnded`); without one to wait for, the start itself does.
  return { ...rest, ...(project.firstTurn === undefined || startTold === undefined ? {} : { startTold }), projectSessionStatus: STATUS.active, projectHandoff: withProjectHandoff(project.projectHandoff, state) }
}

/**
 * `doc` with `project` started (`started`). Core reports an admitted brief before it answers the start, so whichever comes first
 * settles it. A first turn that failed after the brief was taken in left nothing that would run the session again: a new start
 * tells it to go on, on its own lane.
 */
export function withStarted(doc, project, state) {
  const settled = withProject(doc, project, started(project, state))
  return project.projectSessionStatus === STATUS.startFailed && project.firstTurn === FIRST_TURN.retried && state === PROJECT.session.handoff.admitted
    ? tellStartedAgain(settled, project.id) : settled
}

/** An explicit start of a Project whose first turn failed. It stays failed on the record until the start has settled. */
export const retried = (project) => (project.firstTurn === FIRST_TURN.failed ? { ...project, firstTurn: FIRST_TURN.retried } : project)
function tellStartedAgain(doc, projectId) {
  const project = projectIn(doc, projectId)
  const noticeId = START.again + projectId + START.separator + randomUUID()
  // Only the newest holds (`startFactCurrent`): one an earlier try left unread must not give the session another turn.
  return withNotice(withProject(doc, project, { ...project, goOn: noticeId }), {
    noticeId, taskIds: [], wake: true, startedAgain: projectId, text: START.goOn, recipient: FACT_RECIPIENT.project, projectId,
  })
}

/**
 * A turn of a Project's session ended (core's fact). An error before it ever completed one is a failed start; the first
 * completed one makes it started for good. A cut or stopped turn (a restart, the owner's Stop) says nothing, unless the
 * session was archived, here or in DSH itself: that ended the turn, and nothing runs it again (`unarchiving`).
 */
export function projectTurnEnded(doc, { projectId, sessionId, outcome, error, errorCode }) {
  const project = projectIn(doc, projectId)
  if (project?.firstTurn === undefined || project.projectSessionId !== sessionId) return doc
  if (outcome === TURN_OUTCOME.completed) {
    const { firstTurn: _done, startTold: _told, goOn: _goOn, ...rest } = project
    return withProject(doc, project, rest.projectSessionStatus === STATUS.startFailed ? started(rest, project.projectHandoff.state) : rest)
  }
  if (error !== true && project.projectSessionStatus === STATUS.active && projectSessionArchived(project)) return firstTurnLost(doc, project, START.archivedCode)
  return error !== true || project.firstTurn === FIRST_TURN.failed ? doc
    : tellNeedsStart(firstTurnLost(doc, project, errorCode ?? START.firstTurnCode), projectId)
}
const firstTurnLost = (doc, project, code) => withProject(doc, project,
  { ...startFailed(project, project.projectHandoff.state, code), firstTurn: FIRST_TURN.failed })

/**
 * The archived Projects of `sessionIds` are about to be active again. Archiving ends a running turn, and nothing runs a first
 * turn again by itself, so one that has not completed its first turn has failed to start: its page offers Retry start.
 * Recorded before core unarchives, so no stop in between leaves it active for good; main is told afterwards (`tellUnarchived`),
 * since a notice about an archived Project is withdrawn. `instructed`: the Project whose session the owner's instruction runs; an
 * earlier unarchive that did not go through may have recorded it as failed already.
 */
export const unarchiving = (doc, sessionIds, instructed) => doc.projects
  .filter((project) => project.id !== instructed && project.firstTurn !== undefined && project.projectSessionStatus === STATUS.active && sessionIds.includes(project.projectSessionId))
  .reduce((next, project) => firstTurnLost(next, project, START.archivedCode), runsAgain(doc, projectIn(doc, instructed), sessionIds))
const runsAgain = (doc, project, sessionIds) => (sessionIds.includes(project?.projectSessionId) && project.firstTurn === FIRST_TURN.failed && project.projectHandoff.lastError === START.archivedCode
  ? withProject(doc, project, started({ ...project, firstTurn: FIRST_TURN.awaited }, project.projectHandoff.state)) : doc)
export const tellUnarchived = (doc, sessionIds) => doc.projects
  .filter((project) => project.firstTurn === FIRST_TURN.failed && sessionIds.includes(project.projectSessionId))
  .reduce((next, project) => tellNeedsStart(next, project.id), doc)
