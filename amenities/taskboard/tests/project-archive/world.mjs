/**
 * What the suites on archiving a Project with any tasks share (../project-archive-any.test.mjs, ../project-archive-ask.test.mjs):
 * the real board row over ../ps1-worker/world.mjs (ROOT > OWN > CHILD, SIB beside OWN, every task with a session of its own) on a
 * board file, so that it can stop and start again while DSH keeps what is archived. Calls and readers only; expectations are in
 * the suites.
 */
import assert from 'node:assert/strict'
import { P, T1, accepted, fixture, json, world } from '../ps1-worker/world.mjs'
import { project, shown } from '../ps1-worker/unstarted.mjs'
import { storedBoard } from '../script-watch/world.mjs'
import { PROJECT } from '../system/constants/projects.mjs'

export const ROUTE = Object.freeze({ archive: PROJECT.routes.archive, unarchive: PROJECT.routes.unarchive, remove: PROJECT.route, sendBack: '/api/fishball-taskboard/send-back' })
export const LED = Object.freeze([T1.own, T1.own2, T1.sib, T1.child, T1.def])

/** options: `disk` (an earlier board's), `led` (the tasks with a session), and those of ../ps1-worker/world.mjs. */
export async function archiveWorld(t, { led = LED, doc = fixture({ led }), disk = storedBoard(t, doc), archived = [], ...options } = {}) {
  const w = await world(t, { disk, archived, ...options })
  await w.settle(12)
  return Object.assign(w, {
    session: (id) => project(w, id).projectSessionId,
    archived: (id) => w.state.archivedProjects.has(project(w, id).projectSessionId),
    byOwner: (projectId) => w.ownerPost(ROUTE.archive, { projectId }),
    async restore(projectId, more = {}) { const out = await w.ownerPost(ROUTE.unarchive, { projectId, ...more }); await w.settle(12); return out },
    requests: (kind) => w.projectCalls[kind].map((call) => call.request),
    stops: () => ({ tasks: w.io.stopActivity.map((call) => call.taskId), workers: w.bridgeCalls.filter((call) => call.method === 'session_stop').map((call) => call.payload.sessionId) }),
    standing: (id) => w.port().taskStanding(id)?.stopped === true,
    /** The board stops and starts again; DSH kept its archive. */
    async restarted() { w.stopRow(); await w.settle(2); return archiveWorld(t, { disk, archived: [...w.state.archivedProjects], ...options }) },
  })
}
/** DSH's own archive of Project `id`'s session, past the board (`archived` false: its restore, announced before it is one). */
export async function natively(w, id, archived) {
  const sessionId = w.session(id)
  if (archived) w.state.archivedProjects.add(sessionId)
  w.hostEmit(archived ? 'workspace/session-archived' : 'workspace/session-unarchiving', { sessionId })
  if (!archived) w.state.archivedProjects.delete(sessionId)
  await w.settle(12)
}
/**
 * The owner archives `id` (`by`: another way), and core ends the turn its archive cut in each of `running` Projects' sessions and `cut`
 * tasks' sessions; `busy`: the tasks whose session DSH shows in a turn when the archive comes.
 */
export async function archive(w, id, { running = [], cut = [], busy = [], by = async () => accepted(await w.byOwner(id), 'archive') } = {}) {
  for (const each of running) w.runningProject(each)
  for (const each of busy) w.state.runningSessions.add(w.sessionOf(each))
  const out = await by()
  for (const each of busy) w.state.runningSessions.delete(w.sessionOf(each))
  for (const each of running) { w.runningProject(each, false); await w.projectTurn(each, 'interrupted') }
  for (const each of cut) await w.taskTurn(each, 'interrupted')
  await w.settle(12)
  return out
}
const RESTORED = [/archived/i, /restored/i]
/** The waking messages on a task's own lane that tell it of the restore. */
export const restores = (w, taskId) => w.laneOf(taskId).filter((r) => r.wake && RESTORED.every((words) => words.test(shown(w, r))))
/** What would wake the session of `taskId` now, by the board's own view of its lane (core's hold of a stopped one aside). */
export const current = (w, taskId) => w.laneOf(taskId).filter((r) => r.wake && r.handed === null && !w.io.view().isObsolete(r) && w.io.view().isCurrent(r))
/** The waking records about a Project itself, not one of its tasks, on the lane of `projectId`'s session (main's for Default). */
export const aboutProject = (w, projectId) => w.managerLane(projectId).filter((r) => r.wake && r.delivery.taskId === null)
export async function removed(w, id) {
  const { preview } = accepted(await w.ownerPost(ROUTE.remove, { id }), 'preview')
  accepted(await w.ownerPost(ROUTE.remove, { id, confirm_token: preview.confirm_token }), 'delete')
  await w.settle(12)
  assert.equal(project(w, id), undefined, 'precondition: deleted: ' + json(w.doc().projects.map((item) => item.id)))
}
