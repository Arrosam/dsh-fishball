// Shared steps of the PS1 system rows: scripted fake-core projectSessions calls, brief fixture, polling
// and the stored/view Project readers. Harness helpers only; expectations stay in the row files.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { FIXTURE, PROJECT, WAIT } from '../system/constants.mjs'
import { projectRecord } from '../tb2a/world.mjs'

export const BRIEF = Object.freeze({ goal: 'fbtest PS1 project goal', criteria: 'fbtest PS1 project criteria', background: 'fbtest PS1 project background' })
export const createBody = (name, extra = {}) => ({ action: 'create', name, ...BRIEF, ...extra })

export async function ps1Wait(tb, fn, label) {
  let value
  const ok = await until(async () => { value = await fn(); return Boolean(value) }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, label)
  return value
}
export const ps1Calls = (tb) => tb.call('corePs1Calls')
/** The session-affecting core calls (reserve/ensure/archive/unarchive), ignoring live standing/archived reads. */
export const sessionCalls = (calls) => ({ reserve: calls.reserve, ensure: calls.ensure, archive: calls.archive, unarchive: calls.unarchive })
export const setPs1 = (tb, spec) => tb.call('corePs1Script', spec)
/** A Project created active+admitted (settled handoff so later automatic Project recovery skips it). */
export async function createSettledProject(tb, name, parent) {
  await setPs1(tb, { ensure: [{ admitted: true, briefAdmitted: true }] })
  return tb.createProject(name, parent)
}
/** Puts these Projects past their first turn: one archived before that is a failed start afterwards (ps1-worker-archived-first-turn). */
export async function firstTurnsDone(tb, projects) {
  const ids = projects.map((project) => project.id)
  await tb.quiet() // no write of the board may be under way: the seed goes past its queue
  await tb.call('boardFirstTurnsDone', { ids })
  assert.ok((await storedProjects(tb)).every((project) => !ids.includes(project.id) || project.firstTurn === undefined), 'precondition: past their first turn')
}
/** The handoff states in which a Project session is bound: a failed start in one of them still has its session. */
export const BOUND_STATES = Object.freeze([PROJECT.handoff.bound, PROJECT.handoff.queued, PROJECT.handoff.admitted])
/** A stored root Project whose start is recorded failed at the handoff `state` (never retried by itself). */
export async function seedFailedStart(tb, state) {
  const name = FIXTURE.name('failed start ' + state)
  const seeded = projectRecord({ id: 'p_fbtest_failed_' + name.replace(/[^a-z0-9]/gi, '_').toLowerCase(), name, status: PROJECT.status.startFailed })
  const project = { ...seeded, projectHandoff: { ...seeded.projectHandoff, state } }
  await tb.call('boardSeedProject', { project })
  await tb.quiet()
  assert.deepEqual(await storedProject(tb, project.id), project, 'precondition: the seeded failed start is left alone')
  return project
}
/** The explicit starts of an existing Project; each answers the refusal or result body. */
export const EXPLICIT_STARTS = Object.freeze([
  { by: 'the owner\'s Retry start', id: 'retry', start: async (tb, projectId) => (await startRoute(tb, { projectId })).json },
  { by: 'the manager\'s start', id: 'manager', start: (tb, id) => tb.project({ action: PROJECT.action.start, id }) },
])
/** The board and the core archive/unarchive calls: what a refused archive, unarchive or delete must not change. */
export async function archiveFacts(tb) {
  const { archive, unarchive } = await ps1Calls(tb)
  return { board: await tb.storedBoard(), archive: archive.length, unarchive: unarchive.length }
}
export async function resetPs1(tb) {
  await tb.call('corePs1Script', { ensure: [], archive: [], unarchive: [], standing: {} })
  await tb.call('corePs1Release', {})
}
export async function storedProject(tb, id) {
  const board = await tb.storedBoard()
  return board.projects.find((project) => project.id === id) ?? null
}
export async function storedProjects(tb) { return (await tb.storedBoard()).projects }
export async function entryOf(tb, id) { return (await tb.board()).projects.find((project) => project.id === id) ?? null }
export function refusedRoute(r, status, code, field) {
  assert.deepEqual([r.status, r.json?.ok, r.json?.code], [status, false, code], 'refusal: ' + r.status + ' ' + r.text)
  if (field !== undefined) assert.equal(r.json?.field, field, 'field: ' + r.text)
}
export const iconRoute = (tb, body) => tb.post(PROJECT.routes.icon, body)
export const renameRoute = (tb, body) => tb.post(PROJECT.routes.rename, body)
export const archiveRoute = (tb, body) => tb.post(PROJECT.routes.archive, body)
export const unarchiveRoute = (tb, body) => tb.post(PROJECT.routes.unarchive, body)
export const startRoute = (tb, body) => tb.post(PROJECT.routes.start, body)
export const sessionRoute = (tb, projectId) => tb.get(PROJECT.routes.session + '?projectId=' + encodeURIComponent(projectId))
export const projectSessionIds = (projects) => projects.map((project) => project.projectSessionId).filter((id) => typeof id === 'string').sort()
export const sorted = (list) => [...list].sort()
