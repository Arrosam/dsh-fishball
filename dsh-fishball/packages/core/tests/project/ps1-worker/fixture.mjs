/**
 * PS1-WORKER parent-side harness, shared by ../ps1-worker-*.test.mjs: one booted DSH 0.3 with core and the PS1-WORKER
 * world (./world.mjs: the W03 world plus a Project-aware board stand-in and Project Sessions created as the board creates
 * them). Fake targets, K1 mailbox events, the queue watch and the connector-call counting are the W03 fixture's
 * (../../w03/fixture.mjs), re-exported. Harness timing and fixture data only; every expected value is in the test files.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { connectorTools } from '../../support/targets-oracle.mjs'
import { bootCore } from '../../support/core-world.mjs'
import { HARNESS, json, nameOf, recordsOf } from '../../w03/fixture.mjs'
import { listLiveRequests } from '../../support/live-requests.mjs'
import { PS1W_WORLD } from './names.mjs'

export * from '../../w03/fixture.mjs'
export { PS1W_WORLD }
export const EXTENSION = path.join(import.meta.dirname, 'world.mjs')

/** One booted core DSH on `home` (fresh when omitted) with the PS1-WORKER world; `profileConfig` adds main-row settings. */
export const bootPs1w = (home, profileConfig = {}) => bootCore(home, { extension: EXTENSION, overlay: HARNESS.overlay, profileConfig: { ...HARNESS.profileConfig, ...profileConfig } })

/** A non-Default Project's Session created as the board creates it; answers its session id. */
export async function createProject(h, projectId, more = {}) {
  const out = await h.call('ps1wCreateProject', { projectId, ...more })
  assert.equal(out.ok, true, 'harness: the board creates the Project Session of ' + projectId + ': ' + json(out))
  return out.sessionId
}

/** A task Session created the way the board creates it (taskSessions.create through this world's port); answers its id. */
export async function createTaskSession(h, taskId) {
  const out = await h.call('ps1wCreateTask', { taskId })
  assert.equal(out.ok, true, 'harness: the board creates the task Session of ' + taskId + ': ' + json(out))
  return out.sessionId
}

/**
 * One fake target DSH listing `tools` (default: every connector tool). session_start answers a fresh worker id (or the
 * next of `box.next`) and lists it in sessions_list until released; approvals_list answers `box.requests` per worker
 * (none by default) and the live permissions the case enqueued (../../support/live-requests.mjs); `box.titles` names a listed session (session_start keeps its title there), `box.listGate` holds and
 * `box.listBroken` fails sessions_list (`box.approvalsBroken` approvals_list); `box.loseStart` drops the connection of the next session_start before it is answered; the follow-ups and both answer tools answer success. Every call is recorded by the fake (`calls`).
 */
export async function workerTarget(name, tools = connectorTools(K1.TOOLS)) {
  const box = { workers: new Set(), titles: new Map(), listBroken: false, approvalsBroken: false, requests: new Map(), next: [], n: 0, startGate: null, listGate: null, loseStart: false, sequence: 0 }
  const fake = await startFakeDsh({
    name, tools,
    onTool: async (tool, args) => {
      if (tool === K1.TOOL.sessionStart) { if (box.startGate) await box.startGate.promise; const sessionId = box.next.shift() ?? name + '-worker-' + ++box.n; box.workers.add(sessionId); box.titles.set(sessionId, args?.title); box.lastStarted = sessionId; if (box.loseStart) { box.loseStart = false; await fake.drop(); setTimeout(() => { void fake.restore() }, 300) } return { sessionId, managed: true, running: true } }
      if (tool === K1.TOOL.sessionsList && box.listGate) await box.listGate.promise
      if (tool === K1.TOOL.sessionsList && box.listBroken) throw new Error('fbtest: the list cannot be read')
      if (tool === K1.TOOL.sessionsList) return { sessions: [...box.workers].slice(0, args?.limit ?? 100).map((sessionId) => ({ sessionId, title: box.titles.get(sessionId) ?? 'fbtest-ps1w worker', workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: (box.requests.get(sessionId)?.length ?? 0) > 0 })) }
      if (tool === K1.TOOL.approvalsList && box.approvalsBroken) throw new Error('fbtest: the requests cannot be read')
      if (tool === K1.TOOL.approvalsList) return { approvals: structuredClone(box.requests.get(args?.sessionId) ?? []) }
      if (tool === K1.TOOL.sessionMessage || tool === K1.TOOL.sessionRedirect) return { status: 'delivered', running: true }
      if (tool === K1.TOOL.sessionRead) return { messages: [{ seq: 1, role: 'assistant', author: String(args?.sessionId), text: 'fbtest-ps1w read of ' + args?.sessionId, images: [] }], truncated: false }
      if (tool === K1.TOOL.sessionStop) return { stopped: true }
      if (tool === K1.TOOL.sessionRelease) { box.workers.delete(args?.sessionId); return { sessionId: args?.sessionId, managed: false } }
      if (tool === K1.TOOL.approvalAnswer || tool === K1.TOOL.questionAnswer) return { accepted: true }
      return undefined
    },
  })
  return Object.assign(listLiveRequests(fake), { box, label: name })
}

/** Waits until `sessionId`'s Agent resolves every name of `wanted`; answers every name it resolves. */
export async function waitTools(h, sessionId, wanted, where = 'tools') {
  let have = []
  const ok = await until(async () => { have = (await h.call('w03ToolNames', { sessionId })) ?? []; return wanted.every((n) => have.includes(n)) }, HARNESS.budget.toolsMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': ' + sessionId + ' resolves ' + json(wanted.filter((n) => !have.includes(n))) + ' (has ' + json(have) + ')')
  return have
}

/** The model names of `raws` on each target view. */
export const namesOn = (views, raws) => views.flatMap((v) => raws.map((raw) => nameOf(v, raw)))

export const isProjectTarget = (target, sessionId) => target?.kind === 'project' && target.sessionId === sessionId
export const isMainTarget = (target) => target?.kind === 'main'

/** Waits until the queue watch has seen a record of `eventId` whose target passes `accept`; answers the event's records. */
export async function recordedWhere(h, eventId, accept, where) {
  let seen = []
  const ok = await until(async () => { seen = await recordsOf(h, eventId); return seen.some((r) => accept(r.target)) }, HARNESS.budget.routeMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': a record of ' + eventId + ' on the expected lane (seen: ' + json(seen) + ')')
  return seen
}

/** Waits until every turn `sessionId` started has ended and at least `min` have; answers the count. */
export async function turnsEnded(h, sessionId, min, where) {
  let turns
  const ok = await until(async () => { turns = await h.call('ps1wTurns', { sessionId }); return turns.ended >= min && turns.ended === turns.started }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': ' + sessionId + ' ended its turns: ' + json(turns))
  return turns.ended
}
