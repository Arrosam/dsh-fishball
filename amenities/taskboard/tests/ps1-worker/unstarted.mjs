/**
 * What the suites on Projects without a working session share (../ps1-worker-unstarted-projects.test.mjs and
 * ../ps1-worker-round6.test.mjs): one Project that failed to start or was never started, what main is told of it, a Project
 * whose first turn fails, and a watch of 1.3.1. Fixtures and readers only; expectations are in the suites.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { TB2A, evaluateContexts, pid, projectRecord, taskRecord, tid } from '../tb2a/world.mjs'
import { P, T1, W1, accepted, fixture, json, next, until, world } from './world.mjs'
import { seedArm, seedLegacyWatching } from '../watch-seed.mjs'
import { HOOK_DEF } from '../v4-support.mjs'

const S = TB2A.status
const PS = TB2A.session.status
const O = W1.outcome
export const ROUTE = Object.freeze({ start: '/api/fishball-taskboard/project/start', remove: '/api/fishball-taskboard/project/delete', drop: '/api/fishball-taskboard/drop' })
export const BRIEF = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
/** The code projectRecord stores for a failed start, and the codes the cases use. */
export const SEEDED = 'fbtest-start-failure'
export const CODE = 'QUOTA'
export const FIRST_TURN = 'project-first-turn-failed'
/** One Project under OWN (whose session runs), with a task that needs its manager or none. */
export const X = pid(71)
export const XT = tid(71)
export const X_NAME = 'fbtest ps1w Unstarted'
export const quietTask = { status: S.blocked, block: { id: 'block:fbtest', reason: 'fbtest', hook: { kind: 'time', at: 4_070_908_800_000 } } }
/** Its failed start was its first turn's, which no recovery runs again (an ordinary failed start is another suite's subject). */
export function unstarted(status, { waiting = true, name = X_NAME } = {}) {
  const doc = fixture({ led: [T1.own, T1.own2, T1.sib, T1.child, T1.def] })
  return {
    ...doc,
    projects: [...doc.projects, { ...projectRecord({ id: X, name, parent: P.own, status }), ...(status === PS.startFailed ? { firstTurn: 'failed' } : {}) }],
    tasks: [...doc.tasks, ...(waiting ? [taskRecord({ id: XT, projectId: X, title: 'fbtest waiting task' })] : [])],
  }
}
export const UNSTARTED = Object.freeze({ 'start-failed': PS.startFailed, 'never started': 'legacy' })
export const project = (w, id = X) => w.doc().projects.find((p) => p.id === id)
/** A record as main read it, or would read it; its summary once it was withdrawn, when nothing is presented any more. */
export const shown = (w, r) => r.text ?? ((w.io.view()?.present(r, [r]) ?? []).map((part) => part.text ?? '').join('\n') || r.summary)
/** Main's waking records that name Project id: every one is about the Project itself, since nothing of its tasks is main's. */
export const toMain = (w, id = X) => w.io.project.filter((r) => r.wake && r.target.kind === 'main' && shown(w, r).includes(id))
/** Occurrences over several boots of one board: core's queue takes one per key and outlives a restart, this fake's does not. */
export const occurrences = (worlds, id = X) => new Set(worlds.flatMap((w) => toMain(w, id).map((r) => r.key))).size
export const toProject = (w, id = X) => w.io.project.filter((r) => r.delivery.projectId === id)
/** Something of another task happens, so the board looks at itself again. */
export const stir = async (w) => { await w.taskTurn(T1.sib); await w.settle(12) }
export const reread = async (w) => { for (let i = 0; i < 2; i += 1) { await w.leave(); await w.comeBack(); await w.observe() } await stir(w) }
export const start = (w, args = {}, id = X) => w.manage(P.default, TB2A.tool.project, { action: 'start', id, ...args })
export const startArgs = (status) => (status === 'legacy' ? BRIEF : {})
export const deliverable = (w, id = X) => toMain(w, id).filter((r) => r.handed === null && w.io.view().isCurrent(r) && !w.io.view().isObsolete(r))

export const ERROR = Object.freeze({ error: true, errorCode: CODE })
/** Main creates a Project under `parent` whose session took its brief in or not; answers its id. */
export async function created(w, { admitted = false, parent = P.own } = {}) {
  w.planEnsure(() => (admitted ? { admitted: true, briefAdmitted: true } : {}))
  const out = accepted(await w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('created'), parent_project_id: parent, ...BRIEF }), 'create')
  const { id } = out.project
  assert.deepEqual([project(w, id).projectSessionStatus, project(w, id).projectHandoff.state], [PS.active, admitted ? 'admitted' : 'queued'], 'precondition')
  return id
}
export const led = (t, options = {}) => world(t, { doc: fixture({ led: [T1.own, T1.own2, T1.sib, T1.child, T1.def] }), ...options })
export const failFirst = async (w, id, more = ERROR) => { await w.projectTurn(id, O.interrupted, more); await w.settle(12) }
export const standing = (w, id) => [project(w, id).projectSessionStatus, project(w, id).projectHandoff.lastError]
export const ensures = (w, id) => w.projectCalls.ensure.filter((c) => c.request.projectId === id)
/** The Projects main's live board lists as waiting for a start. */
export async function toStart(w) {
  const found = evaluateContexts(await w.infoOf(P.default)).map((c) => c.text).join('\n').match(/\{"watching".*\}/)
  return (found ? JSON.parse(found[0]).projectsToStart : undefined) ?? []
}
export const pageEntry = async (w, id) => (await (await w.state.routes.get('GET /api/fishball-taskboard/board')(new Request('http://localhost/api/fishball-taskboard/board'))).json()).projects.find((p) => p.id === id)

export const WATCH_TITLE = 'fbtest old timer'
export const REACTION = 'fbtest call the supplier'
export const newId = (prefix) => prefix + randomUUID()
/** doc with a 1.3.1 watching task of Project projectId whose timer is due soon; led: with a task session of its own. */
export function armed(doc, projectId, { ledBy } = {}) {
  const at = Date.now() - 59_500
  const seeded = seedLegacyWatching(doc, { title: 'fbtest old watch', note: REACTION }, { at, newId, project: projectId })
  const { doc: next2, task } = seedArm(seeded.doc, seeded.task.id, { output: HOOK_DEF.timer(WATCH_TITLE) }, { at, newId })
  return { id: task.id, armId: task.watch.id, doc: { ...next2, tasks: next2.tasks.map((x) => (x.id === task.id && ledBy ? { ...x, taskSessionId: ledBy } : x)) } }
}
export const base = () => fixture({ led: [T1.own, T1.own2, T1.sib, T1.child, T1.def] })
export const fires = (w, id) => until(() => w.task(id).watch?.state === 'fired', 'the watch fires')
/** The fired watch's own notice on lane (its key ends with the arm's id). */
export const fired = (list, armId) => list.filter((r) => r.key.endsWith(armId))
/** The text of that notice, read once over the manager's next turns. */
export async function readsFire(w, manager, armId) {
  const got = []
  for (let i = 0; i < 3; i += 1) got.push(...fired(await w.projectTurn(manager), armId))
  assert.equal(got.length, 1, json(got.map((r) => r.text)))
  assert.equal(got[0].wake, true)
  for (const words of [WATCH_TITLE, REACTION]) assert.ok(got[0].text.includes(words), words + ': ' + got[0].text)
  // A manager starts the task's session, which reacts and arms again; it cannot arm the watch itself.
  assert.match(got[0].text, /taskboard_task\b[^.]*\bstart\b/, got[0].text)
  assert.doesNotMatch(got[0].text, /taskboard_watch_own/, got[0].text)
}

/** The deletion of Project id held at core's archive, to be refused there. */
export async function heldDeletion(w, id) {
  const gate = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const member = w.core.instance.projectSessions
  const { archive } = member
  member.archive = async () => { entered.resolve(); await gate.promise; return { ok: false, code: 'fbtest-archive-refused' } }
  const preview = accepted(await w.ownerPost(ROUTE.remove, { id }), 'preview')
  const deleting = w.ownerPost(ROUTE.remove, { id, confirm_token: preview.preview.confirm_token })
  await entered.promise
  return { deleting, fail: async () => { gate.resolve(); const out = await deleting; member.archive = archive; await w.settle(12); return out } }
}
