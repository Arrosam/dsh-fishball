/**
 * C06 parent-side harness (shared by ../c06-approval-proof.test.mjs and ../c06-approval-proof-off.test.mjs): one booted
 * DSH with core (the W03 world extension: real task Sessions, real work tools, real question-card store and routes),
 * scriptable fake target DSHs, owner answer HTTP helpers, and a reader of the persisted question-card record. No core
 * behaviour is mocked: the fake target is only the connector boundary. Harness timing and fixture data only.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from '../support/core-world.mjs'
import { SEAM_TARGETS, connectorTools, credentialNamesOf } from '../support/targets-oracle.mjs'
import { ASSESSED, listLiveRequests } from '../support/live-requests.mjs'
import { C06 } from './names.mjs'
import { epochOf, json, marker, nameOf, offerEvent, requestId, workerId, observed, mark, since, quiet } from '../w03/fixture.mjs'

export { epochOf, json, marker, nameOf, offerEvent, requestId, workerId, observed, mark, since, quiet }
export const RAW = Object.freeze({ approval: K1.TOOL.approvalAnswer, question: K1.TOOL.questionAnswer, prompt: K1.TOOL.promptAnswer })
export const EVENTS = '/api/fishball/asks/events'
export const ANSWER_ROUTE = '/api/fishball/asks/answer'
export const CLOSE_ROUTE = '/api/fishball/asks/deck-close'
export const offerOf = (request, revision = K1.OFFER_ID.firstRevision) => K1.formatOfferId(request, revision)

/** Waits until main's offered tools include `view`'s tools `raws` (the target finished listing and connecting). */
export async function waitOffered(h, view, raws = [RAW.approval, RAW.question, RAW.prompt]) {
  const wanted = raws.map((raw) => nameOf(view, raw))
  const ok = await until(async () => { const have = (await h.call('managerTools')).map((t) => t.name); return wanted.every((n) => have.includes(n)) }, C06.budget.toolsMs, C06.budget.pollMs)
  assert.ok(ok, 'harness: target tools offered to main: ' + json(wanted))
}

/** One booted core DSH on `home` with the W03 world extension; `highRisk` sets approvals.highRiskNeedsUser when given. */
export const boot = (home, { highRisk } = {}) => bootCore(home, {
  extension: path.join(import.meta.dirname, '..', 'w03', 'world.mjs'),
  overlay: C06.overlay,
  profileConfig: Object.freeze({ wake: Object.freeze({ quietWindowSeconds: 1 }), ...(highRisk === undefined ? {} : { approvals: { highRiskNeedsUser: highRisk } }) }),
})

/** A task Session created the way the board creates it (S03/S04); waits until its brief turn ended and the Agent is idle. */
export async function createTask(h, taskId) {
  const out = await h.call('w03CreateTask', { taskId })
  assert.equal(out.ok, true, 'harness: the board creates task ' + taskId + ': ' + json(out))
  await h.call('w03BindTask', { taskId, sessionId: out.sessionId })
  return out.sessionId
}

/** One scriptable fake target: `box.workers` are its managed sessions (sessions_list); ordinary tool calls are accepted; box.script.hold holds a approval_answer, box.script.refuse answers the next approval_answer/prompt_answer with a connector refusal. */
export async function fakeTarget(name) {
  const box = { script: { hold: null, refuse: null }, sequence: 0, label: name, workers: new Set() }
  const fake = await startFakeDsh({
    name, tools: connectorTools(K1.TOOLS),
    onTool: async (tool, args) => {
      if (tool === K1.TOOL.sessionsList) return { sessions: [...box.workers].map((sessionId) => ({ sessionId, title: 'fbtest-c06 worker', workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: false })) }
      if (tool === K1.TOOL.approvalsList) return { approvals: [] }
      if (tool === RAW.approval) {
        const held = box.script.hold
        if (held) { box.script.hold = null; await held.promise }
        return { accepted: true }
      }
      if (tool === RAW.question) return { accepted: true }
      if (tool === RAW.prompt) return { promptId: args?.promptId, decision: args?.decision, managed: true }
      return undefined
    },
  })
  const original = fake.toolResult.bind(fake)
  fake.toolResult = async (caller, name, args) => {
    const refuse = box.script.refuse
    if (refuse !== null && (name === RAW.approval || name === RAW.prompt)) {
      box.script.refuse = null
      const result = await original(caller, name, args)
      const call = fake.calls.at(-1)
      if (call !== undefined) call.result = { ok: false, code: refuse }
      return K1.refusalResult(refuse)
    }
    return original(caller, name, args)
  }
  return Object.assign(listLiveRequests(fake), { box, label: name })
}

/** Adds a fake's URL as a target, enters its token, waits until connected; answers its view. */
export async function connect(h, fake) {
  const added = await h.call('targetAction', { op: 'add', args: [fake.url()] })
  assert.equal(added?.ok, true, 'harness: add ' + json(added))
  const viewOf = async () => (await h.call('targets')).targets.find((t) => t.targetId === added.targetId)
  await h.call('credSet', { ref: credentialNamesOf(await viewOf()).tokenRef, value: fake.addEntry().secret })
  return waitConnected(h, added.targetId)
}
export async function waitConnected(h, targetId, timeoutMs = C06.budget.connectMs) {
  let view
  const ok = await until(async () => {
    view = (await h.call('targets')).targets.find((t) => t.targetId === targetId)
    return view?.state === SEAM_TARGETS.state.connected && view?.name !== null
  }, timeoutMs, C06.budget.pollMs)
  assert.ok(ok, 'harness: target ' + targetId + ' never connected: ' + json(view))
  return view
}
/** After a restart: the stored target reconnects by itself, or its credential is refreshed through the owner surface; otherwise it is added again. */
export async function ensureTarget(h, fake, previousView) {
  const listed = (await h.call('targets')).targets.find((t) => t.targetId === previousView?.targetId)
  if (listed !== undefined) {
    try { return await waitConnected(h, listed.targetId, 8_000) } catch { /* refresh the credential below */ }
    await h.call('credSet', { ref: credentialNamesOf(listed).tokenRef, value: fake.addEntry().secret })
    return waitConnected(h, listed.targetId)
  }
  return connect(h, fake)
}

/** One allow/reject call's arguments for `raw` (the connector's own fields); `risk` null leaves it out. */
export function answerArgs(raw, { worker, request, offerId, decision = C06.decision.allow, risk = C06.decision.high, reason = marker('reason'), ref } = {}) {
  const base = raw === RAW.approval
    ? { sessionId: worker, approvalId: request, offerId: offerId ?? offerOf(request), answer: { decision, ...(risk === null ? {} : { risk }), reason } }
    : raw === RAW.prompt
      ? { sessionId: worker, promptId: request, decision, ...(risk === null ? {} : { risk }), reason }
      : { sessionId: worker, questionId: request, offerId: offerId ?? offerOf(request), answers: [] }
  return ref === undefined ? base : { ...base, [C06.argument]: ref }
}
export const withTask = (own, { taskId, stepId } = {}) => ({ ...own, ...(taskId === undefined ? {} : { taskId }), ...(stepId === undefined ? {} : { stepId }) })

/** One tool call through the definition path (exec.agent.id is the calling task session). */
export function callTool(h, sessionId, view, raw, args, { via = 'definition' } = {}) {
  return h.call('call', { sessionId, name: nameOf(view, raw), via, args })
}
/** The tool's value when it resolved without a throw or a pipeline refusal. */
export function valueOf(out, where) {
  assert.notEqual(out.resolved, false, where + ': the tool resolves: ' + json(out))
  assert.equal(out.threw ?? false, false, where + ': answered, not thrown: ' + json(out))
  assert.equal(out.info ?? null, null, where + ': not a pipeline refusal: ' + json(out))
  return out.value
}
export const refusalOf = (value) => Object.freeze({ ok: value?.ok, code: value?.code })

/** ask_user's approval form for the live request or prompt `requestRef` (SPEC B1). */
export const approvalForm = (requestRef) => ({ approval: { requestRef, reason: 'FBTEST-C06 needed for the task' } })

/** The first frame of core's asks events route. */
export async function frame(h) {
  const probe = await JsonSseProbe.world(h, EVENTS)
  try {
    assert.ok(await probe.wait((messages) => messages.length > 0, C06.budget.frameMs), 'a frame on ' + EVENTS)
    return probe.messages[0]
  } finally { await probe.close() }
}

/** Task `taskId`'s Session files a card through its guarded ask_user (`questions`, or a whole form); answers its cardId. */
export async function taskAsk(h, sessionId, taskId, questions) {
  const out = await h.call('call', { sessionId, name: 'ask_user', via: 'definition', args: { taskId, ...(Array.isArray(questions) ? { questions } : questions) } })
  assert.equal(out.threw, false, 'harness: task files a card: ' + json(out))
  assert.equal(typeof out.value?.cardId, 'string', 'harness: task cardId: ' + json(out))
  return out.value.cardId
}
/** Main files the approval card of `requestRef` through its own ask_user (native execution path); answers its cardId. */
export async function mainApproval(h, managerId, requestRef) {
  const out = await h.call('call', { sessionId: managerId, name: 'ask_user', via: 'native', args: approvalForm(requestRef) })
  assert.equal(out.isError, false, 'harness: main files a card: ' + json(out))
  const card = (await frame(h)).cards.find((c) => c.cardId === out.value?.cardId || c.approval?.requestId === requestRef)
  assert.ok(card, 'harness: main\'s card is listed')
  return card.cardId
}

/** POST one owner answer body for `sessionId`'s current round; optionally closes the round (explicit deck-close) when the answer did not. */
export async function answerRoute(h, { sessionId, cardId, answers, close = true, version, deckId, asSent = false }) {
  const f = await frame(h)
  const v = version ?? f.cards.find((c) => c.cardId === cardId)?.version
  assert.ok(v !== undefined, 'harness: the card is listed: ' + json(f.cards.map((c) => c.cardId)))
  const d = deckId ?? (f.decks ?? []).find((x) => x.sessionId === sessionId)?.deckId ?? (sessionId === f.managerSessionId ? f.deckId : undefined)
  assert.ok(typeof d === 'string' && d !== '', 'harness: the round exists for ' + sessionId + ': ' + json(f.decks))
  // The owner clicks the approving option: the wire answer then says so (clicked: true); `asSent` posts exactly `answers`.
  const sent = asSent ? answers : answers.map((answer) => (answer.selected.includes(C06.option.approve) ? { ...answer, clicked: true } : answer))
  const body = { sessionId, deckId: d, submissionId: randomUUID(), cards: [{ cardId, version: v, answers: sent }] }
  const out = await h.request(ANSWER_ROUTE, { method: 'POST', body })
  let closed = out.json?.closed
  if (out.status === 200 && out.json?.ok === true && close && !closed) {
    const done = await h.request(CLOSE_ROUTE, { method: 'POST', body: { sessionId, deckId: d } })
    assert.equal(done.status, 200, 'harness: deck-close accepted: ' + json(done.json))
    closed = done.json?.closed
  }
  return { status: out.status, json: out.json, version: v, deckId: d, closed }
}
/** POST deck-close for `sessionId`'s current round `deckId`. */
export async function closeDeckRoute(h, sessionId, deckId) {
  const out = await h.request(CLOSE_ROUTE, { method: 'POST', body: { sessionId, deckId } })
  return { status: out.status, json: out.json }
}

/** Every user/message of a Session, as JSON text (its admitted input). */
export async function inputText(h, sessionId) {
  return json((await h.call('logEvents', { sessionId })).filter((e) => e.type === C06.event.userMessage))
}
/** Waits until the Session admitted `text` (an answer summary carries the card question's unique marker). */
export async function waitAdmitted(h, sessionId, text, label) {
  const ok = await until(async () => (await inputText(h, sessionId)).includes(text), C06.budget.turnMs, C06.budget.pollMs)
  assert.ok(ok, label + ': the Session admits the answer: ' + (await inputText(h, sessionId)).slice(-1200))
}
/** Waits until the Agent is idle (e.g. after the turn a card answer woke). */
export async function waitIdle(h, sessionId, label) {
  const ok = await until(async () => h.call('idle', { sessionId }), C06.budget.idleMs, C06.budget.pollMs)
  assert.ok(ok, label + ': the Session is idle')
}

/** Seeds one active work binding of task `taskId` to `worker` on `view`'s target epoch. */
export async function seedWork(h, taskId, view, worker) {
  return h.call('w03Seed', { binding: { taskId, ...epochOf(view), stepId: null, sessionId: worker } })
}
/** Enqueues one permission offer of `worker`/`approvalId` and waits until it is routed to `owner` task Session. */
export async function raised(h, fake, owner, { type = K1.EVENT_TYPE.permission, worker, approvalId, revision = K1.OFFER_ID.firstRevision, label, assessment = ASSESSED.high } = {}) {
  const event = offerEvent(fake, type, { worker, approvalId, revision, assessment })
  fake.enqueue(event)
  let seen = []
  const ok = await until(async () => {
    seen = (await h.call('w03Watched')).filter((r) => JSON.stringify(r).includes(event.eventId))
    return seen.some((r) => r.target?.kind === 'task' && r.target.sessionId === owner)
  }, C06.budget.routeMs, C06.budget.pollMs)
  if (!ok) {
    const watched = await h.call('w03Watched')
    throw new Error((label ?? type + ' ' + approvalId) + ': not routed to ' + owner + '; seen=' + json(seen) + ' watched=' + json(watched).slice(0, 1200) + ' fakeCalls=' + json(fake.calls.map((c) => c.name)) + ' requests=' + json(fake.requests.map((q) => q.path)).slice(0, 600) + ' work=' + json(await h.call('w03Work')) + ' sessions=' + json(await h.call('w03Log', { method: 'lookup' })))
  }
  return event
}

// ------------------------------------------------------------------------------------------ persisted card record

function collectCards(value, into, depth = 0) {
  if (depth > 14 || value === null || typeof value !== 'object') return
  if (Array.isArray(value)) { for (const v of value) collectCards(v, into, depth + 1); return }
  if (typeof value.cardId === 'string' && (Array.isArray(value.questions) || Array.isArray(value.approvedIds) || Array.isArray(value.usedApprovalIds) || value.settled === true)) into.push(value)
  for (const v of Object.values(value)) collectCards(v, into, depth + 1)
}
/** The persisted question-card records found under `home` for `cardId` (storage files only: no core service or in-memory state). */
export async function readCardRecords(home, cardId) {
  const found = []
  async function visit(dir) {
    let entries
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue
        await visit(full)
        continue
      }
      if (!entry.isFile()) continue
      let stat
      try { stat = await fs.promises.stat(full) } catch { continue }
      if (stat.size > 8_000_000) continue
      let text
      try { text = await fs.promises.readFile(full, 'utf8') } catch { continue }
      if (!text.includes(cardId)) continue
      const parsed = []
      try { collectCards(JSON.parse(text), parsed) } catch {
        for (const line of text.split('\n')) { try { collectCards(JSON.parse(line), parsed) } catch { /* not JSON */ } }
      }
      for (const record of parsed) if (record.cardId === cardId) found.push(record)
    }
  }
  await visit(home)
  return found
}
/** Waits until a persisted card record of `cardId` satisfies `predicate`. */
export async function waitCardRecord(home, cardId, predicate, label, timeoutMs = 15_000) {
  let seen = []
  const ok = await until(async () => {
    seen = await readCardRecords(home, cardId)
    return seen.some(predicate)
  }, timeoutMs, 150)
  assert.ok(ok, label + ': persisted question record for ' + cardId + ': ' + json(seen))
  return seen.find(predicate)
}