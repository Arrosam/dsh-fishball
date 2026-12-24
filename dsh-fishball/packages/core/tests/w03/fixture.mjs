/**
 * W03 parent-side harness, shared by ../w03-routing.test.mjs and ../w03-answers.test.mjs: one booted DSH 0.3 with core
 * (../support/core-world.mjs; the child side is ./world.mjs), fake target DSHs in this process (fishball-test-helpers
 * startFakeDsh) that list core's connector tools and hold a scripted mailbox, K1-shaped mailbox events, and waits on what
 * core wrote (its wake queue file, the Sessions' logs) and what the targets received. Harness timing only; every
 * expected value is in the test files.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { FAKE_DSH, startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from '../support/core-world.mjs'
import { CORE_TOOL_VISIBILITY, SEAM_TARGETS, connectorTools, credentialNamesOf, toolNameOf } from '../support/targets-oracle.mjs'
import { ASSESSED, listLiveRequests } from '../support/live-requests.mjs'
import { W03_WORLD } from './names.mjs'

export { W03_WORLD }
export const HARNESS = Object.freeze({
  extension: path.join(import.meta.dirname, 'world.mjs'),
  /** core's package tests may not install the board (TESTING.md Independence): its row is off, the port is the stand-in. */
  overlay: Object.freeze([Object.freeze({ id: 'fishball-taskboard', disabled: true })]),
  /** A 1 s quiet window: a record waits in the queue file long enough to be seen, and wakes still come due in a case. */
  profileConfig: Object.freeze({ wake: Object.freeze({ quietWindowSeconds: 1 }) }),
  preset: 'fishball-task',
  budget: Object.freeze({ connectMs: 60_000, toolsMs: 30_000, routeMs: 30_000, deliverMs: 45_000, quietMs: 800, quietBudgetMs: 15_000, pollMs: 100, settleMs: 4_000 }),
})
export const json = (value) => JSON.stringify(value)
const linkOwned = new Set(CORE_TOOL_VISIBILITY.linkOwned)

// ------------------------------------------------------------------------------------------------- boot

/** One booted core DSH on `home` (a fresh one when omitted) with the W03 extension. */
export const boot = (home) => bootCore(home, { extension: HARNESS.extension, overlay: HARNESS.overlay, profileConfig: HARNESS.profileConfig })

/** A task Session created the way the board creates it, for `taskId` (its role setup mounts the work tools). */
export async function createTask(h, taskId) {
  // S04: create({taskId, brief}); core binds the Session through the stand-in's port before the brief's first turn.
  const out = await h.call('w03CreateTask', { taskId })
  assert.equal(out.ok, true, 'harness: the board creates the task Session of ' + taskId + ': ' + json(out))
  await h.call('w03BindTask', { taskId, sessionId: out.sessionId })
  return out.sessionId
}

// ------------------------------------------------------------------------------------------------ fakes

/**
 * One fake target DSH: sessions_list lists `box.workers` (idle, nothing pending), approvals_list answers the live
 * permissions the case enqueued (../support/live-requests.mjs), and the
 * two answer tools answer accepted. Every call is recorded by the fake itself (`calls`).
 */
export async function fakeTarget(name) {
  const box = { workers: new Set(), sequence: 0 }
  const fake = await startFakeDsh({
    name, tools: connectorTools(K1.TOOLS),
    onTool: (tool) => {
      if (tool === K1.TOOL.sessionsList) return { sessions: [...box.workers].map((sessionId) => ({ sessionId, title: 'fbtest-w03 worker', workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: false })) }
      if (tool === K1.TOOL.approvalsList) return { approvals: [] }
      if (tool === K1.TOOL.approvalAnswer || tool === K1.TOOL.questionAnswer) return { accepted: true }
      return undefined
    },
  })
  return Object.assign(listLiveRequests(fake), { box, label: name })
}

/** Adds the fake's URL as a target, enters its token under the target's own reference, waits until connected with a name. */
export async function connect(h, fake) {
  const added = await h.call('targetAction', { op: 'add', args: [fake.url()] })
  assert.equal(added?.ok, true, 'harness: add ' + json(added))
  const viewOf = async () => (await h.call('targets')).targets.find((t) => t.targetId === added.targetId)
  await h.call('credSet', { ref: credentialNamesOf(await viewOf()).tokenRef, value: fake.addEntry().secret })
  return connected(h, added.targetId)
}
/** A known target's new address answers with its own token: entered as the owner does; waits until connected. */
export async function reauthorize(h, targetId, fake) {
  const view = (await h.call('targets')).targets.find((t) => t.targetId === targetId)
  await h.call('credSet', { ref: credentialNamesOf(view).tokenRef, value: fake.addEntry().secret })
  return connected(h, targetId)
}
/** Waits until target `targetId` is connected with a name; answers its view. */
export async function connected(h, targetId) {
  let view
  const ok = await until(async () => { view = (await h.call('targets')).targets.find((t) => t.targetId === targetId); return view?.state === SEAM_TARGETS.state.connected && view.name !== null }, HARNESS.budget.connectMs, HARNESS.budget.pollMs)
  assert.ok(ok, 'harness: target never connected: ' + json(view))
  return view
}
export const epochOf = (view) => ({ targetId: view.targetId, endpointEpoch: view.endpointEpoch })
/** The model name main's scope gets for that epoch's raw tool; mountWork offers a task the same name. */
export const nameOf = (view, raw) => toolNameOf({ targetId: view.targetId, endpointEpoch: view.endpointEpoch, serverName: view.serverName, name: view.name }, raw)

// ----------------------------------------------------------------------------------------------- events

let serial = 0
/** Test data: a unique marker, an approval id in the offer id's request alphabet, a worker session id. */
export const marker = (label) => 'fbtest-w03-' + label + '-' + ++serial + '-' + randomUUID()
export const requestId = (label) => 'apr_w03_' + label + '_' + ++serial + '_' + randomUUID().replaceAll('-', '').slice(0, 12)
export const workerId = (label) => 'fbtest-w03-worker-' + label + '-' + ++serial
const digest = (payload) => createHash('sha256').update(JSON.stringify(payload)).digest('hex')

/** One K1 mailbox event of the fake's mailbox (the next sequence of that fake). */
export function mailboxEvent(fake, type, { sourceSessionId, payload, offer }) {
  return {
    type, eventId: 'fbtest-w03-evt-' + randomUUID(), mailboxGeneration: FAKE_DSH.generation, sequence: ++fake.box.sequence,
    at: Date.now(), sourceSessionId, correlationId: null, payload, payloadDigest: digest(payload), ...(offer ? { offer } : {}),
  }
}
/** The K1 descriptor of an answerable event (permission: an approval; question / plan-review: a question). */
function descriptor(type, { approvalId, revision, prompt, title = prompt, assessment = ASSESSED.low, marks = {} }) {
  const offerId = K1.formatOfferId(approvalId, revision)
  const kind = K1.DECISION_KIND_OF[type] === K1.DECISION_KIND.approval ? K1.APPROVAL_KIND.approval : K1.APPROVAL_KIND.question
  const question = type === K1.EVENT_TYPE.planReview
    ? { id: 'fbtest-plan', question: prompt, intent: { kind: K1.PLAN_REVIEW, approve: 'Approve' } }
    : { id: 'fbtest-q', question: prompt }
  return {
    approvalId, offerId, kind, prompt, choices: kind === K1.APPROVAL_KIND.approval ? [...K1.ANSWER_DECISIONS] : [], title,
    at: Date.now(), toolName: 'bash', callId: null, reason: prompt, quotes: [], ...(kind === K1.APPROVAL_KIND.question ? { questions: [question] } : {}),
    // SPEC A1: the connector's assessment is on every permission; null leaves it out, as an older connector does.
    ...(type === K1.EVENT_TYPE.permission && assessment !== null ? { assessment } : {}), ...marks,
  }
}
/** An answerable event (permission, question, plan-review, ask) of request `approvalId` at `revision`, raised by `worker`; `marks` are more descriptor fields. */
export function offerEvent(fake, type, { worker, approvalId, revision = K1.OFFER_ID.firstRevision, prompt = marker('offer'), title, assessment, marks }) {
  const payload = descriptor(type, { approvalId, revision, prompt, title, assessment, marks })
  return mailboxEvent(fake, type, { sourceSessionId: worker, payload, offer: { offerId: payload.offerId, revision, decisionKind: K1.DECISION_KIND_OF[type] } })
}
/** The worker's turn-finished report carrying `text`. */
export const resultEvent = (fake, { worker, text = marker('result') }) => mailboxEvent(fake, K1.EVENT_TYPE.turnFinished, { sourceSessionId: worker, payload: { sessionId: worker, outcome: K1.TURN_OUTCOME.completed, finalMessage: { text, truncated: false } } })
export const settlementEvent = (fake, { worker, approvalId }) => mailboxEvent(fake, K1.EVENT_TYPE.settlement, { sourceSessionId: worker, payload: { approvalId, outcome: K1.SETTLEMENT_OUTCOME.allowed, by: K1.SETTLED_BY.user } })
export const retirementEvent = (fake, { worker, retiredEventId }) => mailboxEvent(fake, K1.EVENT_TYPE.retirement, { sourceSessionId: worker, payload: { retiredEventId, reason: K1.RETIREMENT_REASON.withdrawn } })
export const messageEvent = (fake, { worker = null, text = marker('message') } = {}) => mailboxEvent(fake, K1.EVENT_TYPE.message, { sourceSessionId: worker, payload: { text, images: [] } })

// ------------------------------------------------------------------------------------------ observation

/** Whether a stored queue record or a delivered item belongs to `eventId` (the id appears in it). */
export const mentions = (value, eventId) => json(value).includes(eventId)
export const isTaskTarget = (target, sessionId) => target?.kind === 'task' && target.sessionId === sessionId
/** The records the queue watch has seen for `eventId`. */
export async function recordsOf(h, eventId) { return (await h.call('w03Watched')).filter((r) => mentions(r, eventId)) }
/** Waits until the watch has seen a record of `eventId` on `sessionId`'s task lane; answers the event's records. */
export async function routedTo(h, eventId, sessionId, where) {
  let seen = []
  const ok = await until(async () => { seen = await recordsOf(h, eventId); return seen.some((r) => isTaskTarget(r.target, sessionId)) }, HARNESS.budget.routeMs, HARNESS.budget.pollMs)
  assert.ok(ok, (where ?? eventId) + ': a record on the task lane of ' + sessionId + ' (seen: ' + json(seen) + ')')
  return seen
}
/** Waits until the watch has seen any record of `eventId`; answers them (empty after the budget). */
export async function anyRecord(h, eventId, ms = HARNESS.budget.routeMs) {
  let seen = []
  await until(async () => { seen = await recordsOf(h, eventId); return seen.length > 0 }, ms, HARNESS.budget.pollMs)
  return seen
}
/** The connector items `sessionId`'s log admitted that belong to `eventId`. */
export async function admitted(h, sessionId, eventId) {
  const { deliveries } = await h.call('w03Deliveries', { sessionId })
  return deliveries.flatMap((d) => d.items).filter((i) => mentions(i, eventId))
}
/** Waits until `sessionId` admitted every one of `eventIds` (each at least once). */
export async function admittedAll(h, sessionId, eventIds, where) {
  let missing = eventIds
  const ok = await until(async () => {
    const { deliveries } = await h.call('w03Deliveries', { sessionId })
    const items = deliveries.flatMap((d) => d.items)
    missing = eventIds.filter((id) => !items.some((i) => mentions(i, id)))
    return missing.length === 0
  }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': ' + sessionId + ' admitted every event; missing ' + json(missing))
}
export const turnsOf = async (h, sessionId) => (await h.call('w03Deliveries', { sessionId })).turns

// --------------------------------------------------------------------------------------- connector calls

/** The calls a fake received that count: every tool call but the link's own mailbox and pairing tools. */
const counted = (fake) => fake.calls.filter((c) => !linkOwned.has(c.name))
export const mark = (fakes) => new Map(fakes.map((f) => [f, counted(f).length]))
/** The counted calls since the mark, each {target, name, args}. */
export const since = (m) => [...m.keys()].flatMap((f) => counted(f).slice(m.get(f)).map((c) => ({ target: f.label, name: c.name, args: c.args })))
/** Waits until no fake received a counted call for quietMs. */
export async function quiet(fakes) {
  let last = -1
  let stable = Date.now()
  const end = Date.now() + HARNESS.budget.quietBudgetMs
  while (Date.now() < end) {
    const n = fakes.reduce((sum, f) => sum + counted(f).length, 0)
    if (n !== last) { last = n; stable = Date.now() } else if (Date.now() - stable >= HARNESS.budget.quietMs) return
    await sleep(HARNESS.budget.pollMs)
  }
}
/** Runs `work` between two quiet windows; answers its result and the counted connector calls it caused. */
export async function observed(fakes, work) {
  await quiet(fakes)
  const m = mark(fakes)
  const result = await work()
  await quiet(fakes)
  return { result, calls: since(m) }
}
