/**
 * Parent side of the suites that run the real core with the real fishball-taskboard row (./world.mjs, no stand-in between
 * them): one booted DSH per test file, tool calls through DSH, readers of the stored board and of what a session was given,
 * and Projects and tasks made through main's and a Project's own tools. Harness timing and fixture data only.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { until } from 'fishball-test-helpers/wait'
import { json } from '../../c06/fixture.mjs'
import { HARNESS } from '../../w03/fixture.mjs'
import { bootCore } from '../../support/core-world.mjs'

const BOARD = Object.freeze({ dir: path.dirname(fileURLToPath(import.meta.resolve('fishball-taskboard/package.json'))), name: 'fishball-taskboard', selected: false })
const EXTENSION = path.join(import.meta.dirname, 'world.mjs')
export const BUDGET = Object.freeze({ waitMs: 45_000, pollMs: 100, quietMs: 6_000 })
const BRIEF = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })

let h
let main
let booting
let unique = 0
export const next = (label) => 'fbtest ' + label + ' OA' + ++unique + 'Z'
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export async function when(check, label) {
  const value = await until(check, BUDGET.waitMs, BUDGET.pollMs)
  assert.ok(value, 'timed out: ' + label)
  return value
}
export async function call(sessionId, name, args) {
  const out = await h.call('call', { sessionId, name, via: 'native', args })
  assert.ok(!out.isError && out.value?.ok !== false, name + ' accepted: ' + json(out))
  return out.value
}
export const board = async () => { const raw = await when(() => h.call('oaBoard'), 'the stored board'); return raw.global?.value ?? raw.global ?? raw.value ?? raw }
export const taskOf = async (id) => (await board()).tasks.find((x) => x.id === id)
export const history = (sessionId) => h.call('oaHistory', { sessionId })
export const carrying = async (sessionId, words) => (await history(sessionId)).messages.filter((m) => m.text.includes(words))
export const idle = (sessionId) => when(async () => { const s = await history(sessionId); return s.started === s.ended && (s.live === null || s.live === 'idle') }, sessionId + ' idle')
/** Idle and staying so past the wake queue's quiet window. */
export async function quiet(...sessionIds) {
  const turns = async () => json(await Promise.all(sessionIds.map(async (id) => (await history(id)).started)))
  await when(async () => { for (const id of sessionIds) await idle(id); const first = await turns(); await sleep(2_500); return await turns() === first }, 'quiet')
}

/** Boots the one world of this test file (config: the board row's settings; `quietWindowSeconds`: core's, 1 unless given); answers its handle and main's session id. */
export async function boot(config, { quietWindowSeconds, extension = EXTENSION, overlay = [] } = {}) {
  booting = { packages: [BOARD], extension, profileConfig: quietWindowSeconds === undefined ? HARNESS.profileConfig : { ...HARNESS.profileConfig, wake: { quietWindowSeconds } }, overlay: [...overlay, ...(config === undefined ? [] : [{ id: BOARD.name, config }])] }
  h = await bootCore(undefined, booting)
  main = (await h.call('ensure')).id
  return { h, main }
}

/** The host closed and booted again on the same home; `whileDown(home)` runs in between; `kill`: at once, without a shutdown. Answers as `boot`. */
export async function restart(whileDown, { kill = false } = {}) {
  const { home } = h
  await (kill ? h.kill() : h.stop())
  await whileDown?.(home)
  h = await bootCore(home, booting)
  main = (await h.call('ensure')).id
  return { h, main }
}

export async function createProject() {
  const name = next('Project')
  await call(main, 'taskboard_project', { action: 'create', name, ...BRIEF })
  const project = await when(async () => (await board()).projects.find((p) => p.name === name && p.projectSessionStatus === 'active' && p.projectHandoff.state === 'admitted'), 'the Project session has its brief')
  await idle(project.projectSessionId)
  return { id: project.id, session: project.projectSessionId }
}
/** A work task of the manager, led by its own session; with step, one running a procedure (`parallel`: both its steps open at once; `during(task)`: done while its brief's turn may still run). */
export async function createTask(manager, step = false, { parallel = false, during } = {}) {
  const procedure = { name: 'fbtest inline', stages: parallel ? [{ steps: [{ name: 'One' }, { name: 'Two' }] }] : [{ steps: [{ name: 'One' }] }, { steps: [{ name: 'Two' }] }] }
  const out = await call(manager, 'taskboard_add', { tasks: [{ title: next('task'), ...BRIEF, status: 'in_progress', ...(step ? { procedure } : {}) }] })
  const task = await taskOf(out.created[0].id)
  assert.ok(task.taskSessionId, 'harness: led: ' + json(out.created))
  await during?.({ id: task.id, session: task.taskSessionId })
  await idle(task.taskSessionId)
  return { id: task.id, session: task.taskSessionId, ...(step ? { stepId: task.procedure.stages[0].steps[0].id } : {}) }
}
