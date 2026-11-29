/**
 * RUNNING-SUBAGENTS system rows on a real DSH (worker.mjs): sessions_list's `runningSubagents` and
 * `running` for a managed root whose real DSH subagents run (held at the fake model) or end.
 * Requirement (the lead's relay of the user's request, 2026-11-29), not the implementation:
 * runningSubagents = how many of the session's DIRECT subagents (its subagentCatalog children) have
 * a live agent whose status is 'running' now; a grandchild is not counted; an idle or ended child
 * counts 0; `running` keeps meaning the root's own turn; background jobs change neither field.
 *
 * Cases (technique → rows):
 * | Row | Technique | Expected {running, runningSubagents} |
 * |---|---|---|
 * | BVA 0 | BVA (no child) | idle root → {false, 0} |
 * | BVA 1 (reported bug) | BVA / DT (root idle × child running) | {false, 1} |
 * | BVA 2 | BVA (several) | two running children → {false, 2} |
 * | ST mixed | ST + EP (idle/ended child) | 2 running → one ends {false, 1} → the other ends {false, 0} |
 * | ST root + child | ST + DT (root running × child running) | {true, 1} → root's turn ends {false, 1} → child ends {false, 0} |
 * | DT direct only | DT (grandchild) | child + its child running → {false, 1}, not 2 |
 * | EP job | EP (background job) | a running job of an idle root → {false, 0}; with one running child → {false, 1} |
 *
 * Oracles: DSH's own agent status (the extension's agentStatus) confirms each precondition.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { BUDGET, ENV, K1 } from 'dsh-connector-test-helpers/connector-world/constants'
import { eventually, fresh, okCall, paired } from 'dsh-connector-test-helpers/connector-world/steps'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { RUNSUB as R } from './running-subagents-constants.mjs'

const { TOOL } = K1
const C = R.count
const world = (sdk) => scenario(sdk, R.scenario, { env: { [ENV.extension]: R.extension } })
const row = (sdk, part, title, fn) => test(caseName(sdk, R.id, part, title), { timeout: BUDGET.testMs }, async (t) => {
  const w = await world(sdk)
  const p = await paired(t, w)
  const held = { children: [], roots: [], jobs: [] }
  // Leave the shared DSH quiet for the next row: let every held model request answer.
  t.after(async () => {
    for (const sessionId of held.roots) await w.call('releaseHeld', { sessionId })
    for (const childId of held.children) await w.call('finishHeld', { childId })
    for (const jobId of held.jobs) await w.call('finishJob', { jobId })
  })
  await fn({ w, client: p.client, held })
})

/** A root the caller started and therefore manages, its first turn ended. */
async function managedRoot(w, client) {
  const folder = await w.call('folder', { name: fresh(R.folder) })
  const { sessionId } = await okCall(client, TOOL.sessionStart, { folder, title: R.title, message: R.message, attachments: [] })
  assert.equal(await w.call('waitIdle', { sessionId }), R.idle, 'harness: the first turn did not end')
  return sessionId
}
/** A held, running subagent of `parentId` (precondition checked on DSH's own agent). */
async function runningChild(w, held, parentId) {
  const childId = await w.call('spawnHeld', { parentId })
  held.children.push(childId)
  assert.ok(await eventually(async () => (await w.call('modelHeld', { sessionId: childId })) && (await w.call('agentStatus', { sessionId: childId })) === R.running), 'harness: the child is not running at the model gate')
  return childId
}
async function endChild(w, held, childId) {
  await w.call('finishHeld', { childId })
  held.children.splice(held.children.indexOf(childId), 1)
  assert.notEqual(await w.call('agentStatus', { sessionId: childId }), R.running, 'harness: the child still runs')
}
/** The two fields of the root's sessions_list summary. */
async function fieldsOf(client, sessionId) {
  const s = (await okCall(client, TOOL.sessionsList, { limit: R.listLimit })).sessions.find((x) => x.sessionId === sessionId)
  assert.ok(s, 'sessions_list does not list the managed root')
  return { running: s.running, runningSubagents: s.runningSubagents }
}
/** Waits until the summary reads `want`, then asserts it exactly. */
async function expectFields(client, sessionId, want, what) {
  await eventually(async () => JSON.stringify(await fieldsOf(client, sessionId)) === JSON.stringify(want))
  assert.deepEqual(await fieldsOf(client, sessionId), want, what)
}
const fields = (running, runningSubagents) => ({ running, runningSubagents })

export function registerRunningSubagentsWireCases(sdk) {
  row(sdk, 'BVA 0', 'an idle managed root with no subagent → running false, runningSubagents 0', async ({ w, client }) => {
    const root = await managedRoot(w, client)
    await expectFields(client, root, fields(false, C.none), 'idle, no child')
  })
  row(sdk, 'BVA 1 (reported bug)', 'the root\'s turn ended while one direct subagent runs → running false, runningSubagents 1', async ({ w, client, held }) => {
    const root = await managedRoot(w, client)
    await runningChild(w, held, root)
    assert.equal(await w.call('agentStatus', { sessionId: root }), R.idle, 'harness: the root runs')
    await expectFields(client, root, fields(false, C.one), 'root idle, one child running')
  })
  row(sdk, 'BVA 2', 'two direct subagents run under an idle root → running false, runningSubagents 2', async ({ w, client, held }) => {
    const root = await managedRoot(w, client)
    await runningChild(w, held, root)
    await runningChild(w, held, root)
    await expectFields(client, root, fields(false, C.two), 'two children running')
  })
  row(sdk, 'ST mixed', 'two running subagents → one ends (running false, 1) → the other ends (running false, 0)', async ({ w, client, held }) => {
    const root = await managedRoot(w, client)
    const first = await runningChild(w, held, root)
    const second = await runningChild(w, held, root)
    await expectFields(client, root, fields(false, C.two), 'both running')
    await endChild(w, held, first)
    await expectFields(client, root, fields(false, C.one), 'one ended, one running')
    await endChild(w, held, second)
    await expectFields(client, root, fields(false, C.none), 'both ended')
  })
  row(sdk, 'ST root + child', 'root turn and a subagent run (true, 1) → the root\'s turn ends, the child still runs (false, 1) → the child ends (false, 0)', async ({ w, client, held }) => {
    const root = await managedRoot(w, client)
    await w.call('holdModel', { sessionId: root })
    held.roots.push(root)
    await okCall(client, TOOL.sessionMessage, { sessionId: root, message: R.nextMessage, attachments: [] })
    assert.ok(await eventually(() => w.call('modelHeld', { sessionId: root })), 'harness: the root\'s turn did not reach the model gate')
    const child = await runningChild(w, held, root)
    await expectFields(client, root, fields(true, C.one), 'root and child running')
    await w.call('releaseHeld', { sessionId: root })
    held.roots.splice(held.roots.indexOf(root), 1)
    assert.equal(await w.call('waitIdle', { sessionId: root }), R.idle, 'harness: the root\'s turn did not end')
    assert.equal(await w.call('agentStatus', { sessionId: child }), R.running, 'harness: the child stopped with the root\'s turn')
    await expectFields(client, root, fields(false, C.one), 'root ended, child running')
    await endChild(w, held, child)
    await expectFields(client, root, fields(false, C.none), 'child ended')
  })
  row(sdk, 'DT direct only', 'a running subagent and its own running subagent (a grandchild) → runningSubagents 1, not 2', async ({ w, client, held }) => {
    const root = await managedRoot(w, client)
    const child = await runningChild(w, held, root)
    await runningChild(w, held, child)
    await expectFields(client, root, fields(false, C.one), 'child + grandchild running')
  })
  row(sdk, 'EP job', 'a running background job of an idle root → running false, 0; with one running subagent too → running false, 1', async ({ w, client, held }) => {
    const root = await managedRoot(w, client)
    const jobId = await w.call('startJob', { sessionId: root })
    held.jobs.push(jobId)
    assert.equal(await w.call('jobStatus', { sessionId: root, jobId }), R.running, 'harness: the job is not running')
    await expectFields(client, root, fields(false, C.none), 'job only')
    await runningChild(w, held, root)
    await expectFields(client, root, fields(false, C.one), 'job + one child')
  })
}
