// Shared steps of the PS1 system rows: scripted fake-core projectSessions calls, brief fixture, polling
// and the stored/view Project readers. Harness helpers only; expectations stay in the row files.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { PROJECT, WAIT } from '../system/constants.mjs'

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
