/**
 * P4 independent tests: fake-DSH integration of fishball-core's main row wiring for Project sessions.
 *
 * Mounted over the real in-process DSH (tests/manager/ptc-host.mjs) with core's real main row and
 * session route, a scripted multi-model adapter and an in-memory board port. Techniques: EP/BVA over
 * refusals and ids, decision tables for callers/roles/presets, state transitions for handoff, brief,
 * archive/unarchive and model following. Written from the P4 requirements and landed contracts only;
 * the P4 implementation files were not read.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { HIGH_RISK } from '../../src/asks/high-risk.js'
import { PROJECT_BRIEF, PROJECT_MESSAGE, PROJECT_REFUSAL, PROJECT_SESSION, PROJECT_SESSIONS } from '../../contracts/constants.js'
import {
  P4, P4World, briefBlocks, briefCount, briefEvents, callTool, createBoard, eventsOfType, expectedProjectMessageId,
  findPaths, json, logDirOf, pageFrame, projectMessageEvents, readLog, userEvents, waitFor, waitIdle, withP4,
} from './p4-world.mjs'
import { worldFor } from '../asks/world.mjs'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const persona = await importBound(path.join(SRC, 'persona.js'))
const { MAIN } = await importBound(path.join(SRC, 'main', 'constants.js'))
const MAIN_DIRECT = MAIN.sessionDirectReply
const WAKE_INVALID = 'wake-invalid'
const MANAGER_UNAVAILABLE = 'MANAGER_UNAVAILABLE'
const DIRECT_CUTOVER = 'plugin:fishball/direct-reply-cutover'
const DIRECT_REPLY = 'plugin:fishball/direct-reply'
const COPY_RECORD = 'plugin:fishball/task-answer-copy'
const COPY_SOURCE = 'fishball-task-answer-copy'
const PNG = Object.freeze({ type: 'image', mediaType: 'image/png', name: 'p4.png', data: 'iVBORw0KGgo=' })
const textBlock = (text) => ({ type: P4.textBlock, text })
const textOfEvent = (event) => (event?.data?.content ?? []).filter((block) => block?.type === P4.textBlock).map((block) => block.text).join('\n')
/** Exact text of each rendered wake item (message.source.items[].blocks), or each text block for a raw message. */
const wakeItemTexts = (event) => {
  const content = event?.data?.content ?? []
  const blocksText = (range) => content.slice(range[0], range[1]).filter((block) => block?.type === P4.textBlock).map((block) => block.text).join('\n')
  if (event?.data?.source?.kind === 'fishball-wake' && Array.isArray(event.data.source.items)) {
    return event.data.source.items.filter((item) => Array.isArray(item.blocks)).map((item) => blocksText(item.blocks))
  }
  return content.filter((block) => block?.type === P4.textBlock).map((block) => block.text)
}
const turnsEnded = (agent) => agent.session.snapshotEvents().filter((event) => event.type === 'turn/end').length
const requestsOf = (w, sessionId) => w.requests.filter((request) => request.sessionId === sessionId)
const wakeEvents = (events) => events.filter((event) => event.type === 'user/message' && event.data?.source?.kind === 'fishball-wake')
const userSourceEvents = (events) => events.filter((event) => event.type === 'user/message' && event.data?.source?.kind === 'user')

async function postMain(w) {
  const response = await w.http('POST', P4.route)
  assert.equal(response.status, 200, 'POST /api/fishball/session: ' + response.text)
  assert.equal(typeof response.json?.sessionId, 'string', 'POST answers the manager session: ' + response.text)
  return response.json
}

async function ensureProject(w, board, projectId, { requestId = 'req-' + projectId, position = 0, brief = briefBlocks(projectId), wait = true } = {}) {
  const row = board.state.projects.get(projectId)
  assert.ok(row, 'harness: seeded project ' + projectId)
  const ps = w.boardCaller.instance.projectSessions
  const result = await ps.ensure({ projectId, sessionId: row.sessionId, requestId, position, brief })
  const sessionId = row.sessionId
  if (wait) {
    const agent = await waitFor(() => w.ctx.agents.get(sessionId), { label: 'live Project agent ' + projectId })
    const before = turnsEnded(agent)
    await waitFor(() => briefEvents(agent.session.snapshotEvents()).some((event) => event.data?.id === P4.briefPrefix + projectId), { label: 'brief admitted ' + projectId })
    await waitFor(() => turnsEnded(agent) > before, { label: 'brief turn end ' + projectId })
    await waitIdle(agent, 'brief turn idle ' + projectId)
    await waitFor(() => board.state.projects.get(projectId)?.handoff?.state === 'admitted', { label: 'projectBriefAdmitted ' + projectId })
  }
  return { sessionId, result }
}

async function createTask(w, taskId, text = 'P4 task brief ' + taskId) {
  const out = await w.boardCaller.instance.taskSessions.create({ taskId, brief: [textBlock(text)] })
  const agent = await waitFor(() => w.ctx.agents.get(out.sessionId), { label: 'live task agent ' + taskId })
  await waitFor(() => agent.session.snapshotEvents().some((event) => event.type === 'turn/end'), { label: 'task brief turn end ' + taskId })
  await waitIdle(agent, 'task brief idle ' + taskId)
  return { sessionId: out.sessionId, agent }
}

async function runTurn(w, agent, text) {
  await waitIdle(agent, 'idle before turn')
  const before = turnsEnded(agent)
  const { createUserMessage } = await w.sdk.host('dsh-llm')
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [textBlock(text)] }))
  await waitFor(() => turnsEnded(agent) > before, { label: 'turn end after ' + text })
  await waitIdle(agent, 'idle after turn ' + text)
  return turnsEnded(agent)
}

async function answerProjectCard(w, cardId, version, deckId, sessionId, answers, attachments) {
  return w.http('POST', P4.answerRoute, { body: {
    sessionId, deckId, submissionId: randomUUID(),
    cards: [{ cardId, version, answers }],
    ...(attachments === undefined ? {} : { attachments }),
  } })
}

async function logFileOf(w, sessionId) {
  const dir = await logDirOf(w, sessionId)
  assert.ok(dir, 'stored session log directory exists for ' + sessionId)
  const entries = await readdir(dir, { withFileTypes: true })
  const file = entries.find((entry) => entry.isFile() && entry.name.endsWith('.jsonl'))
  assert.ok(file, 'stored JSONL log file exists in ' + dir)
  return path.join(dir, file.name)
}

async function copyLog(w, fromSessionId, toSessionId) {
  const from = await logFileOf(w, fromSessionId)
  const to = await logFileOf(w, toSessionId)
  await writeFile(to, await readFile(from, 'utf8'))
}

// ---------------------------------------------------------------------------------------------
// 1. projectSessions member: exposed, board-only, reserve/standing/archived reads

test('P4-1 projectSessions member: exposed, board-only methods, deterministic reserve, standing/archived reads', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    await api.boot(async (w) => {
      const instance = w.instance
      const ps = instance.projectSessions
      assert.ok(ps && typeof ps === 'object', 'fishballInstance.projectSessions is exposed')
      for (const name of ['reserve', 'ensure', 'archive', 'unarchive', 'standing', 'archived', 'message']) {
        assert.equal(typeof ps[name], 'function', 'projectSessions.' + name)
      }
      const beforeAgents = w.ctx.agents.list().length
      // Board-only: every method refuses a traced non-board caller with wake-invalid before any effect.
      const other = await w.caller(P4.other)
      const otherPs = other.instance.projectSessions
      assert.ok(otherPs && typeof otherPs === 'object', 'another row sees the member but is refused')
      for (const [name, args] of [
        ['reserve', [{ requestId: 'r', position: 0 }]],
        ['standing', ['proj-A']], ['archived', ['proj-A']],
      ]) {
        assert.throws(() => otherPs[name](...args), (error) => error?.name === 'WakeRefusal' && error?.code === WAKE_INVALID, name + ' non-board caller')
      }
      const request = { projectId: 'proj-A', sessionId: reservedProjectSessionIdFor('r', 0), requestId: 'r', position: 0, brief: briefBlocks('proj-A') }
      await assert.rejects(() => otherPs.ensure(request), (error) => error?.code === WAKE_INVALID, 'ensure non-board caller')
      await assert.rejects(() => otherPs.archive({ projectId: 'proj-A', projectSessionIds: [] }), (error) => error?.code === WAKE_INVALID, 'archive non-board caller')
      await assert.rejects(() => otherPs.unarchive({ projectId: 'proj-A', projectSessionIds: [] }), (error) => error?.code === WAKE_INVALID, 'unarchive non-board caller')
      await assert.rejects(() => otherPs.message({ projectId: 'proj-A', text: 'x' }), (error) => error?.code === WAKE_INVALID, 'message non-board caller')
      assert.equal(w.ctx.agents.list().length, beforeAgents, 'refused callers created no session')
      const boardPs = w.boardCaller.instance.projectSessions
      // reserve is pure and deterministic; invalid boundary values are TypeErrors.
      const reserved = boardPs.reserve({ requestId: 'req-A', position: 0 })
      assert.deepEqual(reserved, { sessionId: reservedProjectSessionIdFor('req-A', 0) })
      assert.ok(reserved.sessionId.startsWith(PROJECT_SESSION.sessionPrefix), 'reserved id prefix')
      assert.deepEqual(boardPs.reserve({ requestId: 'req-A', position: 0 }), reserved, 'deterministic')
      assert.notEqual(boardPs.reserve({ requestId: 'req-A', position: 1 }).sessionId, reserved.sessionId, 'position changes id')
      assert.notEqual(boardPs.reserve({ requestId: 'req-B', position: 0 }).sessionId, reserved.sessionId, 'requestId changes id')
      for (const bad of [{ requestId: '', position: 0 }, { requestId: ' ', position: 0 }, { requestId: 'r', position: -1 }, { requestId: 'r', position: 1.5 }, { requestId: 'r', position: '0' }, undefined]) {
        assert.throws(() => boardPs.reserve(bad), TypeError, 'invalid reserve ' + json(bad))
      }
      assert.equal(w.ctx.agents.list().length, beforeAgents, 'reserve creates nothing')
      // Read-only standing/archived: Default and unknown are null/false; blank ids are wake-invalid.
      assert.equal(boardPs.standing('p_default'), null, 'Default Project has no separate standing')
      assert.equal(boardPs.standing('unknown-project'), null)
      assert.equal(boardPs.archived('p_default'), false)
      assert.equal(boardPs.archived('unknown-project'), false)
      for (const blank of ['', '   ', null, undefined, 42]) {
        assert.throws(() => boardPs.standing(blank), (error) => error?.code === WAKE_INVALID, 'standing blank ' + json(blank))
        assert.throws(() => boardPs.archived(blank), (error) => error?.code === WAKE_INVALID, 'archived blank ' + json(blank))
      }
      const row = board.seedProject('proj-A', { brief: briefBlocks('proj-A') })
      assert.deepEqual(boardPs.standing('proj-A'), {
        projectId: 'proj-A', projectSessionId: row.sessionId, status: PROJECT_SESSION.status.starting,
        handoff: { requestId: 'req-proj-A', state: PROJECT_SESSION.handoff.reserved },
      })
      assert.equal(boardPs.archived('proj-A'), false)
      // No method above created a Session or mutated the board.
      assert.equal(w.ctx.agents.list().length, beforeAgents)
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 2. ensure: blank ordinary Project session, bind before brief, once-only brief and admission

test('P4-2 ensure: reserved blank ordinary fishball-project session, bind before brief delivery, brief once, projectBriefAdmitted settles', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    let bindCalls = 0
    const baseBind = board.port.bindProjectSession
    board.port.bindProjectSession = async (args) => {
      bindCalls += 1
      entered.resolve()
      await release.promise
      return baseBind(args)
    }
    await api.boot(async (w) => {
      const row = board.seedProject('projA', { brief: briefBlocks('projA') })
      const ps = w.boardCaller.instance.projectSessions
      assert.deepEqual(ps.reserve({ requestId: 'req-projA', position: 0 }), { sessionId: row.sessionId }, 'reserved id matches the seeded record')
      const brief = briefBlocks('projA')
      const pending = ps.ensure({ projectId: 'projA', sessionId: row.sessionId, requestId: 'req-projA', position: 0, brief })
      await entered.promise
      assert.equal(bindCalls, 1, 'bind started')
      // The Session may exist, but no brief has been handed over before the binding commits.
      assert.equal(requestsOf(w, row.sessionId).length, 0, 'no model request before bind')
      const early = w.ctx.agents.get(row.sessionId)
      if (early) assert.deepEqual(briefEvents(early.session.snapshotEvents()), [], 'no brief admitted before bind')
      release.resolve()
      const result = await pending
      assert.deepEqual(result, { sessionId: row.sessionId, admitted: false, state: PROJECT_SESSION.state.queued }, 'fresh ensure queues the brief')
      const agent = await waitFor(() => w.ctx.agents.get(row.sessionId), { label: 'Project agent live' })
      const beforeTurns = turnsEnded(agent)
      await waitFor(() => briefEvents(agent.session.snapshotEvents()).length === 1, { label: 'brief admitted once' })
      await waitFor(() => turnsEnded(agent) > beforeTurns, { label: 'brief turn ended' })
      await waitIdle(agent, 'Project brief turn idle')
      await waitFor(() => board.state.projects.get('projA')?.handoff?.state === PROJECT_SESSION.handoff.admitted, { label: 'projectBriefAdmitted settled' })
      const header = agent.session.header
      assert.equal(header.id, row.sessionId, 'reserved id used')
      assert.equal(header.agentPreset, PROJECT_SESSION.preset, 'preset fishball-project recorded')
      assert.equal(agent.id, row.sessionId)
      assert.equal(w.ctx.agentPresets.composedPreset(agent.ctx), PROJECT_SESSION.preset, 'composed preset')
      assert.equal(w.ctx.agentPresets.presetForSession(agent.session), PROJECT_SESSION.preset)
      const expectedCwd = await realpath(path.join(w.home, 'fishball', 'projects', 'projA'))
      assert.equal(header.cwd, expectedCwd, 'Project internal folder cwd')
      assert.equal((await stat(expectedCwd)).isDirectory(), true, 'Project folder exists')
      for (const forbidden of ['parentSession', 'origin', 'fork', 'seed', 'isSeeded']) {
        assert.equal(header[forbidden] === true || header[forbidden] === 'fork' || header[forbidden] === 'seed' || (forbidden === 'parentSession' && header.parentSession !== undefined) || (forbidden === 'origin' && header.origin !== undefined), false, 'blank ordinary header has no ' + forbidden)
      }
      assert.equal(header.isSeeded, false, 'not seeded')
      const events = await readLog(w, row.sessionId)
      const briefs = briefEvents(events)
      assert.equal(briefs.length, 1, 'one brief user message')
      assert.equal(briefs[0].data.id, P4.briefPrefix + 'projA', 'brief message id')
      assert.equal(briefs[0].data.role, 'user')
      assert.deepEqual(briefs[0].data.source, { kind: P4.briefSource, projectId: 'projA' }, 'exact brief source')
      assert.deepEqual(briefs[0].data.content, brief, 'brief blocks verbatim')
      assert.equal(events.filter((event) => event.type === 'user/message' && event.data?.source?.kind === 'fishball-task-brief').length, 0, 'no task brief credential')
      const firstOrdinary = events.find((event) => event.type === 'user/message' && event.data?.source?.kind !== 'runtime-context')
      assert.equal(firstOrdinary?.data?.id, P4.briefPrefix + 'projA', 'brief is the first ordinary user message')
      const projectRequests = requestsOf(w, row.sessionId)
      assert.equal(projectRequests.length, 1, 'one brief turn model request')
      assert.equal(projectRequests[0].model, P4.models.a, 'Project follows main default before first input')
      assert.ok(projectRequests[0].text.includes('Goal: deliver projA'), 'model request carries the brief')
      // Board order: bind before admission, and exactly one settlement call for the admission.
      const calls = board.state.calls
      const bindIndex = calls.findIndex((call) => call.name === 'bindProjectSession' && call.args?.projectId === 'projA')
      const admittedCalls = calls.filter((call) => call.name === 'projectBriefAdmitted' && call.args?.projectId === 'projA')
      assert.ok(bindIndex >= 0, 'bindProjectSession called')
      assert.equal(admittedCalls.length, 1, 'projectBriefAdmitted once on admission')
      assert.ok(bindIndex < calls.findIndex((call) => call.name === 'projectBriefAdmitted' && call.args?.projectId === 'projA'), 'bind before admission')
      assert.deepEqual(admittedCalls[0].args, { projectId: 'projA', sessionId: row.sessionId, messageId: P4.briefPrefix + 'projA' }, 'exact admission args')
      assert.deepEqual(calls.find((call) => call.name === 'bindProjectSession' && call.args?.projectId === 'projA').args, { projectId: 'projA', projectSessionId: row.sessionId }, 'exact bind args')
      assert.equal(board.state.projects.get('projA').status, PROJECT_SESSION.status.active)
      // Re-ensure is admitted: no second session, no second brief, no extra turn/request.
      const requestsBefore = requestsOf(w, row.sessionId).length
      const turnsBefore = turnsEnded(agent)
      const again = await ps.ensure({ projectId: 'projA', sessionId: row.sessionId, requestId: 'req-projA', position: 0, brief })
      assert.deepEqual(again, { sessionId: row.sessionId, admitted: true, state: PROJECT_SESSION.state.admitted }, 're-ensure reports admitted')
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(briefEvents(await readLog(w, row.sessionId)).length, 1, 'brief still admitted once')
      assert.equal(requestsOf(w, row.sessionId).length, requestsBefore, 're-ensure starts no turn or request')
      assert.equal(turnsEnded(agent), turnsBefore, 're-ensure starts no turn')
      const agentsForSession = w.ctx.agents.list().filter((item) => item.id === row.sessionId)
      assert.equal(agentsForSession.length, 1, 'one live session for the reserved id')
      assert.equal(board.state.projects.get('projA').handoff.state, PROJECT_SESSION.handoff.admitted)
    }, { board })
  })
})

function reservedProjectSessionIdFor(requestId, position) {
  return PROJECT_SESSION.sessionPrefix + createHash('sha256').update(requestId + '\u0000' + String(position)).digest('hex').slice(0, 32)
}

// ---------------------------------------------------------------------------------------------
// 10a. Project cards: answer routed to Project lane, live attachment resolution, withdraw

test('P4-10a Project cards: issue/answer from Project lane not main, attachments resolve live Project agent, withdraw', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject('projA', { brief: briefBlocks('projA') })
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId = main.sessionId
      const { sessionId } = await ensureProject(w, board, 'projA')
      const projectAgent = w.ctx.agents.get(sessionId)
      const mainAgent = w.ctx.agents.get(mainId)
      const mainRequests = requestsOf(w, mainId).length
      const ask1 = await callTool(projectAgent, 'ask_user', { questions: [{ id: 'pq1', question: 'P4 project question?', options: [{ label: 'Yes' }, { label: 'No' }] }] })
      assert.equal(ask1.isError, false, ask1.text)
      const card1 = ask1.value?.cardId
      let frame = await pageFrame(w)
      const item1 = frame.cards.find((card) => card.cardId === card1)
      assert.ok(item1, 'Project card listed')
      assert.deepEqual({ sessionId: item1.sessionId, projectId: item1.projectId, taskId: item1.taskId }, { sessionId, projectId: 'projA', taskId: undefined }, 'Project issuer')
      const round1 = frame.decks.find((round) => round.sessionId === sessionId)
      assert.ok(round1 && typeof round1.deckId === 'string', 'Project round in deck: ' + json(frame.decks))
      const beforeTurns = turnsEnded(projectAgent)
      const answered = await answerProjectCard(w, card1, item1.version, round1.deckId, sessionId, [{ id: 'pq1', selected: ['Yes'] }])
      assert.equal(answered.status, 200, 'Project card answer accepted: ' + answered.text)
      assert.deepEqual(answered.json, { ok: true, queued: true, closed: true }, 'answer accepted on Project lane')
      await waitFor(() => turnsEnded(projectAgent) > beforeTurns, { label: 'Project answer turn end' })
      await waitIdle(projectAgent, 'Project idle after answer')
      const log1 = await readLog(w, sessionId)
      assert.ok(wakeEvents(log1).some((event) => textOfEvent(event).includes('P4 project question?') || textOfEvent(event).includes('Yes')), 'answer delivered to Project session')
      assert.equal(requestsOf(w, mainId).length, mainRequests, 'main not woken or given the answer')
      assert.equal(projectMessageEvents(await readLog(w, mainId)).length, 0, 'main log has no project card traffic')
      await waitFor(async () => !(await pageFrame(w)).cards.some((card) => card.cardId === card1), { label: 'Project card settled' })
      // Attachment answer resolves the live Project agent and admits its attachments.
      const ask2 = await callTool(projectAgent, 'ask_user', { questions: [{ id: 'pq2', question: 'P4 project attachment question?' }] })
      assert.equal(ask2.isError, false, ask2.text)
      const card2 = ask2.value?.cardId
      frame = await pageFrame(w)
      const item2 = frame.cards.find((card) => card.cardId === card2)
      assert.ok(item2, 'second Project card listed')
      const round2 = frame.decks.find((round) => round.sessionId === sessionId)
      const turns2 = turnsEnded(projectAgent)
      const attached = await answerProjectCard(w, card2, item2.version, round2.deckId, sessionId, [{ id: 'pq2', selected: [], custom: 'P4 image answer' }], [PNG])
      assert.equal(attached.status, 200, 'Project attachment answer accepted: ' + attached.text)
      assert.equal(attached.json?.ok, true, 'attachment answer ok: ' + attached.text)
      assert.equal(w.attachmentCalls.length, 1, 'attachments admitted once for the Project agent')
      assert.equal(w.attachmentCalls[0][0].name, 'p4.png')
      await waitFor(() => turnsEnded(projectAgent) > turns2, { label: 'Project attachment answer turn end' })
      await waitIdle(projectAgent, 'Project idle after attachment answer')
      const log2 = await readLog(w, sessionId)
      assert.ok(wakeEvents(log2).some((event) => textOfEvent(event).includes('P4 image answer') || textOfEvent(event).includes('p4.png admitted #0')), 'attachment answer delivered to Project')
      assert.equal(requestsOf(w, mainId).length, mainRequests, 'main untouched by attachment answer')
      await waitFor(async () => !(await pageFrame(w)).cards.some((card) => card.cardId === card2), { label: 'attachment Project card settled' })
      // Withdraw from the Project session's own tool.
      const ask3 = await callTool(projectAgent, 'ask_user', { questions: [{ id: 'pq3', question: 'P4 withdraw me?' }] })
      assert.equal(ask3.isError, false, ask3.text)
      const card3 = ask3.value?.cardId
      const withdrawn = await callTool(projectAgent, 'ask_user_withdraw', { cardId: card3 })
      assert.equal(withdrawn.isError, false, withdrawn.text)
      assert.equal(withdrawn.value?.ok, true)
      assert.deepEqual(withdrawn.value.withdrawn, ['pq3'])
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 10b. task card answer copies: owning Project session, native install; Default/legacy -> main

test('P4-10b task card copies: non-Default task copy pinned to owning Project session log and installed on natural step, never main; Default and legacy task copies pin to main at send time', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject('projA', { brief: briefBlocks('projA') })
    board.seedTask('taskA', { projectId: 'projA', title: 'P4 task A title' })
    board.seedTask('taskDefault', { projectId: P4.defaultProject, title: 'P4 default task title' })
    board.seedTask('taskLegacy', { projectId: null, title: 'P4 legacy task title' })
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId = main.sessionId
      const { sessionId: projectSessionId } = await ensureProject(w, board, 'projA')
      const projectAgent = w.ctx.agents.get(projectSessionId)
      const mainAgent = w.ctx.agents.get(mainId)
      const taskA = await createTask(w, 'taskA')
      const cardA = await fileTaskCard(w, taskA.agent, 'taskA', 'tq-a', 'P4 task project question?')
      const frame = await pageFrame(w)
      const listedA = frame.cards.find((card) => card.cardId === cardA)
      assert.ok(listedA, 'task card listed')
      assert.deepEqual({ sessionId: listedA.sessionId, taskId: listedA.taskId, projectId: listedA.projectId }, { sessionId: taskA.sessionId, taskId: 'taskA', projectId: 'projA' }, 'task card scope')
      const mainReqsBefore = requestsOf(w, mainId).length
      const answeredA = await answerTaskCard(w, taskA.sessionId, cardA, 'tq-a', [{ id: 'tq-a', selected: [], custom: 'Project Alpha' }])
      assert.equal(answeredA.status, 200, 'task A answer accepted: ' + answeredA.text)
      await waitFor(() => eventsOfType(projectAgent.session.snapshotEvents(), COPY_RECORD).some((event) => event.data?.taskId === 'taskA'), { label: 'task A copy in Project session log' })
      const copyA = eventsOfType(await readLog(w, projectSessionId), COPY_RECORD).find((event) => event.data?.taskId === 'taskA')
      assert.ok(copyA, 'copy record persisted in owning Project log')
      assert.equal(copyA.data.mainSessionId, projectSessionId, 'copy pinned to owning Project session, never main')
      assert.equal(copyA.data.projectId, 'projA', 'non-Default Project copy carries projectId')
      assert.equal(copyA.data.taskId, 'taskA')
      assert.equal(copyA.data.question, 'P4 task project question?')
      assert.equal(eventsOfType(mainAgent.session.snapshotEvents(), COPY_RECORD).some((event) => event.data?.taskId === 'taskA'), false, 'main receives no non-Default task copy')
      // Answer-copy install is mounted on the Project session: next natural step carries the native copy message.
      await runTurn(w, projectAgent, 'P4 project natural step for copies')
      const nativeCopy = userEvents(await readLog(w, projectSessionId)).find((event) => event.data?.source?.kind === COPY_SOURCE && event.data?.source?.copyId === copyA.data.copyId)
      assert.ok(nativeCopy, 'native task-answer-copy installed into the Project session log')
      assert.ok(textOfEvent(nativeCopy).includes('P4 task project question?') && textOfEvent(nativeCopy).includes('Project Alpha'), 'copy carries question and answer')
      assert.equal(userEvents(await readLog(w, mainId)).some((event) => event.data?.source?.kind === COPY_SOURCE && event.data?.source?.copyId === copyA.data.copyId), false, 'main never gets the Project copy')
      assert.equal(requestsOf(w, mainId).length, mainReqsBefore, 'main not woken by Project copy')
      // Default and legacy tasks copy to main at send time, without waking main.
      const taskDefault = await createTask(w, 'taskDefault')
      const taskLegacy = await createTask(w, 'taskLegacy')
      const cardDefault = await fileTaskCard(w, taskDefault.agent, 'taskDefault', 'tq-default', 'P4 default task question?')
      const cardLegacy = await fileTaskCard(w, taskLegacy.agent, 'taskLegacy', 'tq-legacy', 'P4 legacy task question?')
      const frameDefault = await pageFrame(w)
      assert.equal(frameDefault.cards.find((card) => card.cardId === cardDefault)?.projectId, P4.defaultProject, 'Default task card scope')
      assert.equal(frameDefault.cards.find((card) => card.cardId === cardLegacy)?.projectId, P4.defaultProject, 'Legacy task card scope resolves to p_default')
      const answerD = await answerTaskCard(w, taskDefault.sessionId, cardDefault, 'tq-default', [{ id: 'tq-default', selected: [], custom: 'Default Beta' }])
      assert.equal(answerD.status, 200, 'Default task answer accepted: ' + answerD.text)
      const answerL = await answerTaskCard(w, taskLegacy.sessionId, cardLegacy, 'tq-legacy', [{ id: 'tq-legacy', selected: [], custom: 'Legacy Gamma' }])
      assert.equal(answerL.status, 200, 'Legacy task answer accepted: ' + answerL.text)
      await waitFor(() => {
        const copies = eventsOfType(mainAgent.session.snapshotEvents(), COPY_RECORD)
        return copies.some((event) => event.data?.taskId === 'taskDefault') && copies.some((event) => event.data?.taskId === 'taskLegacy')
      }, { label: 'Default and legacy copies in main log' })
      const mainCopies = eventsOfType(mainAgent.session.snapshotEvents(), COPY_RECORD)
      for (const taskId of ['taskDefault', 'taskLegacy']) {
        const copy = mainCopies.find((event) => event.data?.taskId === taskId)
        assert.equal(copy.data.mainSessionId, mainId, taskId + ' copy pinned to current main at call time')
        assert.equal(eventsOfType(await readLog(w, projectSessionId), COPY_RECORD).some((event) => event.data?.taskId === taskId), false, taskId + ' copy never lands in a Project log')
      }
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(requestsOf(w, mainId).length, mainReqsBefore, 'copy writes do not wake main')
      assert.equal(mainAgent.status, P4.idle, 'main stays idle after copies')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 10c. cold resumed Project agent resolves cards with attachments and current model

test('P4-10c cold Project card attachment answer: resolveAgent resumes the original Project session under its id with main current model', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    let sid, cardId
    await api.boot(async (w) => {
      board.seedProject('projA', { brief: briefBlocks('projA') })
      await postMain(w);
      ({ sessionId: sid } = await ensureProject(w, board, 'projA'));
      const projectAgent = w.ctx.agents.get(sid)
      const ask = await callTool(projectAgent, 'ask_user', { questions: [{ id: 'cold-q', question: 'P4 cold attachment question?' }] })
      assert.equal(ask.isError, false, ask.text)
      cardId = ask.value?.cardId
    }, { board })
    await api.boot(async (w) => {
      await postMain(w)
      assert.equal(w.ctx.agents.get(sid), undefined, 'cold Project session after restart')
      w.setModel(P4.models.b)
      const frame = await pageFrame(w)
      const card = frame.cards.find((item) => item.cardId === cardId)
      assert.ok(card, 'cold Project card listed after restart')
      const round = frame.decks.find((item) => item.sessionId === sid)
      assert.ok(round, 'Project round listed after restart: ' + json(frame.decks))
      const answered = await answerProjectCard(w, cardId, card.version, round.deckId, sid, [{ id: 'cold-q', selected: [], custom: 'Cold resume answer' }], [PNG])
      assert.equal(answered.status, 200, 'cold Project attachment answer accepted: ' + answered.text)
      assert.equal(answered.json?.ok, true, 'cold attachment answer ok: ' + answered.text)
      assert.equal(w.attachmentCalls.length, 1, 'attachments admitted for the resumed Project agent')
      const resumed = await waitFor(() => w.ctx.agents.get(sid), { label: 'Project agent resumed for attachment answer' })
      assert.equal(resumed.id, sid, 'resumed via resolveAgent under the same id')
      await waitFor(() => wakeEvents(resumed.session.snapshotEvents()).some((event) => textOfEvent(event).includes('Cold resume answer') || textOfEvent(event).includes('p4.png admitted #0')), { label: 'cold answer delivered' })
      await waitFor(() => resumed.session.snapshotEvents().some((event) => event.type === 'turn/end'), { label: 'cold answer turn end' })
      await waitIdle(resumed, 'resumed Project idle')
      assert.equal(requestsOf(w, sid)[0]?.model, P4.models.b, 'resumed Project follows main current model B')
      assert.equal(briefEvents(await readLog(w, sid)).length, 1, 'brief not resent on resume')
      const warm = await w.http('GET', P4.route, { query: 'sessionId=' + encodeURIComponent(sid) })
      assert.equal(warm.json?.directReply?.sessionId, sid, 'route has the resumed Project boundary')
      await waitFor(async () => !(await pageFrame(w)).cards.some((item) => item.cardId === cardId), { label: 'cold attachment card settled' })
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 10d. archived Project: card accepted from main but held, task copy written to stored Project log without waking

test('P4-10d archived Project: Project card remains answerable from main (accepted, delivery held, no wake); task card copy installs into archived Project stored log without resuming it', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedTask('taskA', { projectId: 'projA', title: 'P4 archived copy task' })
    let sid, projectCard, taskCard, mainId
    await api.boot(async (w) => {
      board.seedProject('projA', { brief: briefBlocks('projA') })
      const main = await postMain(w)
      mainId = main.sessionId;
      ({ sessionId: sid } = await ensureProject(w, board, 'projA'));
      const projectAgent = w.ctx.agents.get(sid)
      const pAsk = await callTool(projectAgent, 'ask_user', { questions: [{ id: 'arch-p', question: 'P4 archived Project card?' }] })
      assert.equal(pAsk.isError, false, pAsk.text)
      projectCard = pAsk.value?.cardId
      const taskA = await createTask(w, 'taskA')
      taskCard = await fileTaskCard(w, taskA.agent, 'taskA', 'arch-t', 'P4 archived copy question?')
    }, { board })
    await api.boot(async (w) => {
      const main = await postMain(w)
      assert.equal(main.sessionId, mainId, 'same main session after restart')
      assert.equal(w.ctx.agents.get(sid), undefined, 'Project session cold at restart')
      const ps = w.boardCaller.instance.projectSessions
      const archived = await ps.archive({ projectId: 'projA', projectSessionIds: [sid] })
      assert.deepEqual(archived, { ok: true, projectId: 'projA', sessions: [sid] }, 'archive cold Project session')
      assert.equal(ps.archived('projA'), true)
      const frame = await pageFrame(w)
      const pItem = frame.cards.find((item) => item.cardId === projectCard)
      assert.ok(pItem, 'archived Project card remains listed/answerable from main')
      const tItem = frame.cards.find((item) => item.cardId === taskCard)
      assert.ok(tItem, 'task card of archived Project task listed')
      const pRound = frame.decks.find((item) => item.sessionId === sid)
      assert.ok(pRound, 'archived Project round listed')
      const pAnswer = await answerProjectCard(w, projectCard, pItem.version, pRound.deckId, sid, [{ id: 'arch-p', selected: [], custom: 'Archived project answer' }])
      assert.equal(pAnswer.status, 200, 'archived Project card answer accepted from main: ' + pAnswer.text)
      assert.equal(pAnswer.json?.ok, true, 'answer accepted: ' + pAnswer.text)
      assert.equal(pAnswer.json?.queued, true)
      const taskSessionId = tItem.sessionId
      const tRound = frame.decks.find((item) => item.sessionId === taskSessionId)
      assert.ok(tRound, 'task round listed')
      const tAnswer = await answerProjectCard(w, taskCard, tItem.version, tRound.deckId, taskSessionId, [{ id: 'arch-t', selected: [], custom: 'Archived task answer' }])
      assert.equal(tAnswer.status, 200, 'task card answer accepted: ' + tAnswer.text)
      // The task answer copy is written into the archived Project's stored log without resuming it.
      const copy = await waitFor(async () => eventsOfType(await readLog(w, sid), COPY_RECORD).find((event) => event.data?.taskId === 'taskA'), { label: 'task copy written to archived Project stored log' })
      assert.equal(copy.data.mainSessionId, sid, 'copy pinned to archived Project session')
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(w.ctx.agents.get(sid), undefined, 'archived Project session was not resumed or woken')
      assert.equal(requestsOf(w, sid).length, 0, 'archived Project made no model request')
      const projectLog = await readLog(w, sid)
      assert.equal(wakeEvents(projectLog).some((event) => textOfEvent(event).includes('Archived project answer')), false, 'archived Project answer delivery held')
      assert.equal(wakeEvents(await readLog(w, mainId)).some((event) => textOfEvent(event).includes('Archived project answer')), false, 'main did not take the Project answer')
      assert.equal(eventsOfType(await readLog(w, mainId), COPY_RECORD).some((event) => event.data?.taskId === 'taskA'), false, 'archived Project task copy never enters main')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 10e. archived cold Project attachment answer fails closed; plain answer held; unarchive resumes

test('P4-10e archived cold Project attachment answer: refused expired with card open, no Agent composed/resumed, no Project log appended; plain answer accepted/held; unarchive resumes original id with current model and delivers it', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    let sid, cardId
    await api.boot(async (w) => {
      board.seedProject('projA', { brief: briefBlocks('projA') })
      await postMain(w);
      ({ sessionId: sid } = await ensureProject(w, board, 'projA'));
      const projectAgent = w.ctx.agents.get(sid)
      const ask = await callTool(projectAgent, 'ask_user', { questions: [{ id: 'arch-att-q', question: 'P4 archived attachment question?' }] })
      assert.equal(ask.isError, false, ask.text)
      cardId = ask.value?.cardId
    }, { board })
    await api.boot(async (w) => {
      const main = await postMain(w)
      assert.equal(w.ctx.agents.get(sid), undefined, 'Project session cold at restart')
      const ps = w.boardCaller.instance.projectSessions
      const archived = await ps.archive({ projectId: 'projA', projectSessionIds: [sid] })
      assert.deepEqual(archived, { ok: true, projectId: 'projA', sessions: [sid] }, 'archive cold Project session')
      const file = await logFileOf(w, sid)
      const beforeBytes = await readFile(file, 'utf8')
      const beforeEvents = await readLog(w, sid)
      let frame = await pageFrame(w)
      const card = frame.cards.find((item) => item.cardId === cardId)
      assert.ok(card, 'archived cold Project card remains listed/answerable from main')
      const versionBefore = card.version
      const round = frame.decks.find((item) => item.sessionId === sid)
      assert.ok(round && typeof round.deckId === 'string', 'archived cold Project round listed')
      // Attachment answer must fail closed before resolving/composing the archived Project session.
      const refused = await answerProjectCard(w, cardId, card.version, round.deckId, sid, [{ id: 'arch-att-q', selected: [], custom: 'Archived attachment answer' }], [PNG])
      assert.equal(refused.status, 409, 'archived cold Project attachment answer refused cleanly: ' + refused.text)
      assert.equal(refused.json?.ok, false, 'attachment answer not accepted: ' + refused.text)
      assert.equal(refused.json?.code, 'expired', 'attachment answer refusal code is expired: ' + refused.text)
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(w.ctx.agents.get(sid), undefined, 'archived Project Agent was not created or resumed')
      assert.equal(w.attachmentCalls.length, 0, 'attachments never admitted for the archived Project')
      assert.equal(requestsOf(w, sid).length, 0, 'archived Project made no model request')
      assert.equal(await readFile(file, 'utf8'), beforeBytes, 'no Project log events appended by the refused attachment answer')
      assert.equal((await readLog(w, sid)).length, beforeEvents.length, 'stored Project log length unchanged')
      frame = await pageFrame(w)
      const stillOpen = frame.cards.find((item) => item.cardId === cardId)
      assert.ok(stillOpen, 'card remains open after refused attachment answer')
      assert.equal(stillOpen.version, versionBefore, 'open card version unchanged')
      // A plain answer to the same open card is still accepted and held on the archived Project lane.
      const plain = await answerProjectCard(w, cardId, stillOpen.version, round.deckId, sid, [{ id: 'arch-att-q', selected: [], custom: 'Archived plain answer' }])
      assert.equal(plain.status, 200, 'plain answer accepted while archived: ' + plain.text)
      assert.deepEqual(plain.json, { ok: true, queued: true, closed: true }, 'plain answer accepted/held')
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(w.ctx.agents.get(sid), undefined, 'archived Project still not resumed by plain answer')
      assert.equal(requestsOf(w, sid).length, 0, 'plain answer held without any Project request')
      assert.equal(await readFile(file, 'utf8'), beforeBytes, 'plain held answer appends no Project log events while archived')
      // Unarchive resumes the original session under its id with main's current model and delivers the held plain answer.
      w.setModel(P4.models.b)
      const unarchived = await ps.unarchive({ projectId: 'projA', projectSessionIds: [sid] })
      assert.deepEqual(unarchived, { ok: true, projectId: 'projA', sessions: [sid] }, 'unarchive resumes')
      const resumed = await waitFor(() => w.ctx.agents.get(sid), { label: 'original Project session resumed after unarchive' })
      assert.equal(resumed.id, sid, 'same original Project session id')
      assert.equal(w.ctx.agentPresets.presetForSession(resumed.session), PROJECT_SESSION.preset, 'original role composition restored')
      await waitFor(() => wakeEvents(resumed.session.snapshotEvents()).some((event) => textOfEvent(event).includes('Archived plain answer')), { label: 'held plain answer delivered after unarchive' })
      await waitFor(() => turnsEnded(resumed) > 0, { label: 'resumed Project turn end' })
      await waitIdle(resumed, 'resumed Project idle')
      const resumedRequests = requestsOf(w, sid)
      assert.ok(resumedRequests.length >= 1, 'resumed Project made a request')
      assert.equal(resumedRequests[0].model, P4.models.b, 'resumed Project follows main current model B')
      const log = await readLog(w, sid)
      assert.equal(briefEvents(log).length, 1, 'brief not resent on unarchive')
      assert.equal(wakeEvents(log).some((event) => textOfEvent(event).includes('Archived attachment answer')), false, 'refused attachment answer never entered the Project log')
      assert.equal(log.some((event) => event.type === 'user/message' && textOfEvent(event).includes('Archived attachment answer')), false, 'no attachment answer text in Project log')
      assert.equal(w.attachmentCalls.length, 0, 'no attachment was ever admitted for the archived Project')
      await waitFor(async () => !(await pageFrame(w)).cards.some((item) => item.cardId === cardId), { label: 'plain answer settled after unarchive' })
      assert.ok(main.sessionId.length > 0)
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 14. copy fail-closed: Project-capable board exposing projectStanding without task project data

test('P4-14 copy fail-closed: Project-capable board exposing projectStanding without task project data writes no copy at all (never pinned to main)', { timeout: 180000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject('projA', { brief: briefBlocks('projA') })
    board.seedTask('taskA', { projectId: 'projA', title: 'P4 no-task-project-data task' })
    delete board.port.taskProjectId
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId = main.sessionId
      const { sessionId: projectSessionId } = await ensureProject(w, board, 'projA')
      const mainAgent = w.ctx.agents.get(mainId)
      const taskA = await createTask(w, 'taskA')
      const cardA = await fileTaskCard(w, taskA.agent, 'taskA', 'nq-a', 'P4 no project data question?')
      const frame = await pageFrame(w)
      const card = frame.cards.find((item) => item.cardId === cardA)
      assert.ok(card, 'task card still listed without task project data')
      const round = frame.decks.find((item) => item.sessionId === taskA.sessionId)
      assert.ok(round && typeof round.deckId === 'string', 'task round still listed: ' + json(frame.decks))
      const mainRequestsBefore = requestsOf(w, mainId).length
      const answered = await answerProjectCard(w, cardA, card.version, round.deckId, taskA.sessionId, [{ id: 'nq-a', selected: [], custom: 'No-project-data answer' }])
      assert.equal(answered.status, 200, 'task card answer accepted: ' + answered.text)
      assert.equal(answered.json?.ok, true, 'task card answer ok: ' + answered.text)
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      const mainLog = mainAgent.session.snapshotEvents()
      assert.equal(eventsOfType(mainLog, COPY_RECORD).some((event) => event.data?.taskId === 'taskA'), false, 'no copy pinned to main')
      assert.equal(userEvents(mainLog).some((event) => event.data?.source?.kind === COPY_SOURCE), false, 'no native copy message in main')
      assert.deepEqual(await w.boardCaller.instance.manager.answerCopies(mainAgent.session), [], 'manager.answerCopies(main) reports no copies')
      assert.equal(eventsOfType(await readLog(w, projectSessionId), COPY_RECORD).some((event) => event.data?.taskId === 'taskA'), false, 'no copy invented for the Project session either')
      assert.equal(requestsOf(w, mainId).length, mainRequestsBefore, 'main not woken by the failed copy')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 11. C06 regression: Project card is never high-risk approval proof

test('P4-11 C06: a Project-issued card is refused as high-risk approval proof (projectCard refusal) unchanged', { timeout: 60000 }, async (t) => {
  const w = await worldFor(t, { cards: {
    projectOf: (sessionId) => sessionId === 'session-p4-project' ? 'proj-A' : null,
    projectSessionOf: (projectId) => projectId === 'proj-A' ? 'session-p4-project' : null,
  } })
  // A Project can file no approval card (SPEC B5); what it still files is an ordinary question, however it reads.
  const approve = { id: 'p4-hr-q', question: 'P4 allow high risk?', about: { sessionId: 'p4-worker', requestId: 'p4-req-1' }, options: [{ label: 'Allow once' }, { label: 'Reject' }] }
  const tool = w.questions.projectToolFor({ sessionId: 'session-p4-project', projectId: 'proj-A' })
  const out = await tool.execute({ questions: [approve] }, { signal: new AbortController().signal })
  assert.equal(typeof out?.cardId, 'string', 'Project card filed: ' + json(out))
  const request = { sessionId: 'p4-worker', requestId: 'p4-req-1' }
  const refused = await w.questions.useApproval({ cardId: out.cardId, questionId: approve.id }, request)
  assert.deepEqual(refused, { ok: false, code: HIGH_RISK.refusal.projectCard }, 'Project card proof refused')
  const refusedGive = await w.questions.useApproval({ cardId: out.cardId, questionId: approve.id }, request, true)
  assert.deepEqual(refusedGive, { ok: false, code: HIGH_RISK.refusal.projectCard }, 'Project card give-back also refused')
})

// ---------------------------------------------------------------------------------------------
// 12. main/task regression: main tools/persona unchanged, task has no main-only tools, task lane delivers

test('P4-12 main/task unchanged: main keeps message_user/persona/ask/copies/private skills/own schedules; task keeps only task tools/persona and its lane wake still delivers to the task, never main', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedTask('taskA', { projectId: P4.defaultProject, title: 'P4 regression task' })
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId = main.sessionId
      const mainAgent = w.ctx.agents.get(mainId)
      const mainTools = w.toolsOf(mainAgent)
      for (const name of ['message_user', 'ask_user', 'ask_user_withdraw', 'private_skill_list', 'private_skill_create', 'own_schedule_create', 'own_schedule_list', 'own_schedule_view', 'own_schedule_edit']) {
        assert.ok(mainTools.includes(name), 'main still declares ' + name + ': ' + json(mainTools))
      }
      const mainSystem = await w.systemOf(mainAgent)
      assert.ok(mainSystem.includes(persona.PERSONA_ROLE), 'main persona intact')
      assert.equal(mainSystem.includes(persona.PROJECT_PERSONA_ROLE), false, 'main is not Project persona')
      const task = await createTask(w, 'taskA')
      const taskTools = w.toolsOf(task.agent)
      for (const name of ['ask_user', 'ask_user_withdraw', 'private_skill_list', 'private_skill_read', 'own_schedule_create', 'own_schedule_list', 'own_schedule_view', 'own_schedule_edit']) {
        assert.ok(taskTools.includes(name), 'task declares ' + name + ': ' + json(taskTools))
      }
      for (const name of ['message_user', 'private_skill_create', 'private_skill_update', 'private_skill_remove', 'private_skill_reload', 'ask_user_question', 'run_code']) {
        assert.equal(taskTools.includes(name), false, 'task must not declare main-only tool ' + name + ': ' + json(taskTools))
      }
      const taskSystem = await w.systemOf(task.agent)
      assert.ok(taskSystem.includes(persona.TASK_PERSONA_ROLE), 'task persona intact')
      assert.equal(taskSystem.includes(persona.PERSONA_ROLE), false, 'task is not main')
      assert.equal(taskSystem.includes(persona.PROJECT_PERSONA_ROLE), false, 'task is not Project')
      // Task lane: a board fact for the task reaches the task session, not main.
      const mainRequests = requestsOf(w, mainId).length
      const beforeTurns = turnsEnded(task.agent)
      await w.boardCaller.instance.boardQueue.enqueueForTask('taskA', { source: P4.board, key: 'p4-task-fact-1', wake: true, summary: 'P4 task lane fact', payloadRef: { purpose: 'p4' } })
      await waitFor(() => wakeEvents(task.agent.session.snapshotEvents()).some((event) => textOfEvent(event).includes('P4 task lane fact')), { label: 'task lane fact admitted' })
      await waitFor(() => turnsEnded(task.agent) > beforeTurns, { label: 'task lane fact turn end' })
      await waitIdle(task.agent, 'task idle after lane fact')
      assert.equal(wakeEvents(await readLog(w, mainId)).some((event) => textOfEvent(event).includes('P4 task lane fact')), false, 'task fact never delivered to main')
      assert.equal(requestsOf(w, mainId).length, mainRequests, 'main not woken by task fact')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 13. session route contract: GET without query, named read-only lookup, errors, POST ensure

test('P4-13 session route: GET without query unchanged, GET named lookup read-only echo/null/503, POST remains manager ensure ignoring body/query, lookup member', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    await api.boot(async (w) => {
      assert.equal(MAIN.sessionDirectReply, 'sessionDirectReply')
      const lookup = w.instance[MAIN.sessionDirectReply]
      assert.equal(typeof lookup, 'function', 'lookup member exposed by its MAIN constant name')
      const before = await w.http('GET', P4.route)
      assert.equal(before.status, 200, before.text)
      assert.deepEqual(before.json, { sessionId: null, directReply: null }, 'GET without query before manager exists')
      assert.equal(w.ctx.agents.list().length, 0, 'GET is read-only and activates nothing')
      const opened = await w.http('POST', P4.route, { query: 'sessionId=not-the-manager', body: { sessionId: 'not-the-manager' } })
      assert.equal(opened.status, 200, opened.text)
      const mainId = opened.json.sessionId
      assert.ok(typeof mainId === 'string' && mainId !== 'not-the-manager', 'POST ensures the manager and ignores body/query')
      const boundary = opened.json.directReply
      assert.equal(boundary?.version, 1)
      assert.equal(boundary?.sessionId, mainId)
      const after = await w.http('GET', P4.route)
      assert.deepEqual(after.json, { sessionId: mainId, directReply: boundary }, 'GET without query after ensure')
      const named = await w.http('GET', P4.route, { query: 'sessionId=' + encodeURIComponent(mainId) })
      assert.equal(named.status, 200, named.text)
      assert.deepEqual(named.json, { sessionId: mainId, directReply: boundary }, 'named main lookup returns the boundary')
      const unknown = await w.http('GET', P4.route, { query: 'sessionId=unknown-session' })
      assert.equal(unknown.status, 200, unknown.text)
      assert.deepEqual(unknown.json, { sessionId: 'unknown-session', directReply: null }, 'unknown id echoes and has null boundary')
      for (const query of ['sessionId=', 'sessionId=%20%20', 'sessionId', 'sessionId=%09', 'sessionId=%0A']) {
        const bad = await w.http('GET', P4.route, { query })
        assert.equal(bad.status, 503, 'blank/malformed query status for ' + query + ': ' + bad.text)
        assert.equal(bad.json?.code, MANAGER_UNAVAILABLE, 'blank/malformed query code for ' + query + ': ' + bad.text)
      }
      assert.deepEqual(lookup(mainId), boundary, 'lookup member returns main boundary')
      assert.equal(lookup('unknown-session'), null, 'lookup member null for unknown')
      assert.equal(lookup(''), null, 'lookup member null for blank')
      const again = await w.http('POST', P4.route)
      assert.equal(again.status, 200)
      assert.equal(again.json.sessionId, mainId, 'POST is idempotent manager ensure')
    }, { board: createBoard() })
  })
})

async function fileTaskCard(w, agent, taskId, questionId, question) {
  const ask = await callTool(agent, 'ask_user', { taskId, questions: [{ id: questionId, question }] })
  assert.equal(ask.isError, false, 'task ask_user: ' + ask.text)
  assert.equal(typeof ask.value?.cardId, 'string', 'task cardId: ' + ask.text)
  return ask.value.cardId
}

async function answerTaskCard(w, taskSessionId, cardId, questionId, answers) {
  const frame = await pageFrame(w)
  const card = frame.cards.find((item) => item.cardId === cardId)
  assert.ok(card, 'task card listed: ' + json(frame.cards.map((item) => item.cardId)))
  const round = frame.decks.find((item) => item.sessionId === taskSessionId)
  assert.ok(round, 'task round in decks: ' + json(frame.decks))
  return answerProjectCard(w, cardId, card.version, round.deckId, taskSessionId, answers)
}

// ---------------------------------------------------------------------------------------------
// 6. Project message delivery: durable idempotent id, exact source, idle wake, busy queue, exclusions

test('P4-6 project message: queued project-message exact source/idempotent id, delivered once to idle Project, queued busy, never owner words or reportable reply, no main copy', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject('projA', { brief: briefBlocks('projA') })
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId = main.sessionId
      const { sessionId } = await ensureProject(w, board, 'projA')
      const projectAgent = w.ctx.agents.get(sessionId)
      const mainAgent = w.ctx.agents.get(mainId)
      const ps = w.boardCaller.instance.projectSessions
      const mainRequests = requestsOf(w, mainId).length
      const revisionBefore = board.state.revision
      const mutationsBefore = board.state.calls.filter((call) => call.name === 'bindProjectSession' || call.name === 'projectBriefAdmitted').length
      const turnsBefore = turnsEnded(projectAgent)
      const sent = await ps.message({ projectId: 'projA', text: 'P4 coordinator text', messageId: 'p4-msg-1' })
      assert.deepEqual(sent, { ok: true, projectId: 'projA', sessionId, state: PROJECT_MESSAGE.state.queued }, 'message result')
      assert.equal(board.state.revision, revisionBefore, 'message commits no board change')
      assert.equal(board.state.calls.filter((call) => call.name === 'bindProjectSession' || call.name === 'projectBriefAdmitted').length, mutationsBefore, 'message writes no board binding')
      const expectedId = expectedProjectMessageId(sessionId, 'p4-msg-1')
      await waitFor(() => projectMessageEvents(projectAgent.session.snapshotEvents()).some((event) => textOfEvent(event) === 'P4 coordinator text'), { label: 'project message admitted' })
      await waitFor(() => turnsEnded(projectAgent) > turnsBefore, { label: 'project message turn end' })
      await waitIdle(projectAgent, 'Project idle after message')
      const log = await readLog(w, sessionId)
      const delivered = projectMessageEvents(log).filter((event) => textOfEvent(event) === 'P4 coordinator text')
      assert.equal(delivered.length, 1, 'delivered exactly once')
      assert.equal(delivered[0].data.id, expectedId, 'deterministic message id from caller messageId')
      assert.equal(delivered[0].data.role, 'user')
      assert.deepEqual(delivered[0].data.source, { kind: P4.projectMessageSource, projectId: 'projA', fromSessionId: mainId }, 'exact coordinator source')
      assert.equal(log.some((event) => event.type === 'user/message' && event.data?.source?.kind === P4.projectMessageSource && textOfEvent(event) === 'P4 coordinator text' && event.seq !== delivered[0].seq), false, 'no second delivery')
      // Never owner words, never reportable as an owner reply.
      const messageSeq = delivered[0].seq
      const start = log.filter((event) => event.type === 'turn/start' && event.seq < messageSeq).at(-1)
      assert.ok(start, 'turn start before project message')
      const turn = start.data.turn
      assert.deepEqual(await w.boardCaller.instance.manager.ownerInputBlocks(projectAgent.session, turn), [], 'project message is not owner words')
      assert.equal(eventsOfType(log, DIRECT_REPLY).some((event) => event.data?.turn === turn), false, 'project-message turn selects no direct reply')
      // An owner control turn does select a direct reply.
      const ownerTurn = await runTurn(w, projectAgent, 'P4 owner control turn')
      await waitFor(async () => eventsOfType(await readLog(w, sessionId), DIRECT_REPLY).some((event) => event.data?.turn === ownerTurn), { label: 'owner control direct reply' })
      // Idempotent retry: same caller id + text accepted, no second admission/turn; same id + other text conflicts.
      const requestsBeforeRetry = requestsOf(w, sessionId).length
      const retry = await ps.message({ projectId: 'projA', text: 'P4 coordinator text', messageId: 'p4-msg-1' })
      assert.equal(retry.ok, true, 'idempotent retry accepted: ' + json(retry))
      const conflict = await ps.message({ projectId: 'projA', text: 'P4 different text', messageId: 'p4-msg-1' })
      assert.deepEqual([conflict.ok, conflict.code], [false, PROJECT_MESSAGE.refusal.invalidInput], 'same id other text refused')
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      const afterRetry = await readLog(w, sessionId)
      assert.equal(projectMessageEvents(afterRetry).filter((event) => textOfEvent(event) === 'P4 coordinator text').length, 1, 'retry does not duplicate admission')
      assert.equal(afterRetry.some((event) => textOfEvent(event) === 'P4 different text'), false, 'conflict queued nothing')
      assert.equal(requestsOf(w, sessionId).length, requestsBeforeRetry, 'retry starts no turn or request')
      // Busy Project: the message waits for the current turn to end, then delivers once.
      const reached = Promise.withResolvers()
      const release = Promise.withResolvers()
      let held = false
      w.modelState.hook = async (record) => {
        if (!held && record.sessionId === sessionId && record.text.includes('P4 busy owner turn')) {
          held = true
          reached.resolve()
          await release.promise
        }
        return undefined
      }
      const beforeBusyTurns = turnsEnded(projectAgent)
      const beforeBusyRequests = requestsOf(w, sessionId).length
      const { createUserMessage } = await w.sdk.host('dsh-llm')
      projectAgent.followup(createUserMessage({ source: { kind: 'user' }, content: [textBlock('P4 busy owner turn')] }))
      await reached.promise
      const busy = await ps.message({ projectId: 'projA', text: 'P4 queued while busy', messageId: 'p4-busy-1' })
      assert.equal(busy.ok, true, 'message accepted while busy: ' + json(busy))
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(projectMessageEvents(projectAgent.session.snapshotEvents()).some((event) => textOfEvent(event) === 'P4 queued while busy'), false, 'busy project does not receive mid-turn')
      release.resolve()
      await waitFor(() => turnsEnded(projectAgent) > beforeBusyTurns, { label: 'busy turn ended' })
      await waitFor(() => projectMessageEvents(projectAgent.session.snapshotEvents()).some((event) => textOfEvent(event) === 'P4 queued while busy'), { label: 'queued message delivered after busy turn' })
      await waitFor(() => turnsEnded(projectAgent) > beforeBusyTurns + 1, { label: 'queued message turn ended' })
      await waitIdle(projectAgent, 'Project idle after queued message')
      w.modelState.hook = undefined
      const events = projectAgent.session.snapshotEvents()
      const queuedEvent = events.find((event) => event.type === 'user/message' && event.data?.source?.kind === P4.projectMessageSource && textOfEvent(event) === 'P4 queued while busy')
      assert.ok(queuedEvent, 'queued message admitted once')
      const queuedSeq = queuedEvent.seq
      const lastEndBefore = events.filter((event) => event.type === 'turn/end' && event.seq < queuedSeq).at(-1)
      assert.ok(lastEndBefore, 'queued message came after the busy turn ended')
      assert.equal(projectMessageEvents(await readLog(w, sessionId)).filter((event) => textOfEvent(event) === 'P4 queued while busy').length, 1, 'busy message delivered exactly once')
      assert.ok(requestsOf(w, sessionId).length >= beforeBusyRequests + 1, 'queued message ran its own turn')
      // Main never received any project message and was not woken by them.
      assert.equal(projectMessageEvents(await readLog(w, mainId)).length, 0, 'main log carries no project message')
      assert.equal(requestsOf(w, mainId).length, mainRequests, 'main made no request from project messages')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 7. Project message cold resume through project lane activation and deterministic id across restart

test('P4-7 project message cold resume: idle cold Project session resumes same id via project lane activation, follows main current model, no brief resent, deterministic id stable across restart', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    let sid, mainId1
    await api.boot(async (w) => {
      board.seedProject('projA', { brief: briefBlocks('projA') })
      const main = await postMain(w)
      mainId1 = main.sessionId;
      ({ sessionId: sid } = await ensureProject(w, board, 'projA'));
    }, { board })
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId2 = main.sessionId
      assert.equal(w.ctx.agents.get(sid), undefined, 'Project session is cold after restart')
      w.setModel(P4.models.b)
      const cold = await w.http('GET', P4.route, { query: 'sessionId=' + encodeURIComponent(sid) })
      assert.equal(cold.status, 200, cold.text)
      assert.deepEqual(cold.json, { sessionId: sid, directReply: null }, 'cold Project lookup has null boundary')
      assert.equal(w.instance[MAIN_DIRECT](sid), null, 'cold lookup member null')
      const ps = w.boardCaller.instance.projectSessions
      const sent = await ps.message({ projectId: 'projA', text: 'P4 wake cold project', messageId: 'p4-cold-1' })
      assert.deepEqual(sent, { ok: true, projectId: 'projA', sessionId: sid, state: PROJECT_MESSAGE.state.queued }, 'cold message queued')
      const agent = await waitFor(() => w.ctx.agents.get(sid), { label: 'cold Project resumed by project lane' })
      await waitFor(() => projectMessageEvents(agent.session.snapshotEvents()).some((event) => textOfEvent(event) === 'P4 wake cold project'), { label: 'cold project message admitted' })
      await waitFor(() => turnsEnded(agent) > 0, { label: 'resumed Project turn end' })
      await waitIdle(agent, 'resumed Project idle')
      assert.equal(agent.id, sid, 'resumed original session id')
      assert.equal(agent.session.header.id, sid)
      assert.equal(w.ctx.agentPresets.presetForSession(agent.session), PROJECT_SESSION.preset, 'resumed with fishball-project')
      const log = await readLog(w, sid)
      assert.equal(briefEvents(log).length, 1, 'brief is not resent on resume')
      const delivered = projectMessageEvents(log).filter((event) => textOfEvent(event) === 'P4 wake cold project')
      assert.equal(delivered.length, 1, 'cold message delivered once')
      assert.equal(delivered[0].data.id, expectedProjectMessageId(sid, 'p4-cold-1'), 'deterministic id stable across restart')
      assert.deepEqual(delivered[0].data.source, { kind: P4.projectMessageSource, projectId: 'projA', fromSessionId: mainId2 })
      const resumedRequests = requestsOf(w, sid)
      assert.ok(resumedRequests.length >= 1, 'resumed Project made its turn request')
      assert.equal(resumedRequests[0].model, P4.models.b, 'resumed Project follows main current model B before first input')
      const warm = await w.http('GET', P4.route, { query: 'sessionId=' + encodeURIComponent(sid) })
      assert.equal(warm.status, 200, warm.text)
      assert.equal(warm.json.sessionId, sid)
      assert.equal(warm.json.directReply?.sessionId, sid, 'live Project boundary available after resume')
      assert.deepEqual(warm.json.directReply, w.instance[MAIN_DIRECT](sid), 'route matches lookup member')
      assert.equal(warm.json.directReply.version, 1)
      // Idempotent retry after restart: the durable queue record still yields one admission.
      const retry = await ps.message({ projectId: 'projA', text: 'P4 wake cold project', messageId: 'p4-cold-1' })
      assert.equal(retry.ok, true, 'retry accepted: ' + json(retry))
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(projectMessageEvents(await readLog(w, sid)).filter((event) => textOfEvent(event) === 'P4 wake cold project').length, 1, 'restart retry delivered nothing twice')
      assert.equal(projectMessageEvents(await readLog(w, mainId2)).length, 0, 'main got no project message')
      assert.equal(projectMessageEvents(await readLog(w, sid)).filter((event) => event.data?.source?.kind !== P4.projectMessageSource).length, 0)
      assert.ok(typeof mainId1 === 'string' && mainId2.length > 0)
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 8. Project message refusals, archive/unarchive member, archived lane hold, unarchive resume

test('P4-8 archive/unarchive: message refusals, archive filters bound sessions and holds archived lane, unarchive resumes same id with current model and delivers optional instruction as a queued wake message, while unarchive without instruction queues one non-waking Project unarchived notice delivered on the next natural step', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject('projA', { brief: briefBlocks('projA') })
    board.seedProject('projB', { brief: briefBlocks('projB') })
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId = main.sessionId
      const { sessionId } = await ensureProject(w, board, 'projA')
      const projectAgent = w.ctx.agents.get(sessionId)
      const ps = w.boardCaller.instance.projectSessions
      // Refusals: default, unknown, unavailable, archived; no queue or board effect.
      const defaultMsg = await ps.message({ projectId: 'p_default', text: 'x' })
      assert.deepEqual([defaultMsg.ok, defaultMsg.code], [false, PROJECT_MESSAGE.refusal.defaultProject], 'p_default message refused')
      const unknownMsg = await ps.message({ projectId: 'unknown', text: 'x' })
      assert.deepEqual([unknownMsg.ok, unknownMsg.code], [false, PROJECT_MESSAGE.refusal.projectNotFound], 'unknown message refused')
      const unavailableMsg = await ps.message({ projectId: 'projB', text: 'x' })
      assert.deepEqual([unavailableMsg.ok, unavailableMsg.code], [false, PROJECT_MESSAGE.refusal.projectSessionUnavailable], 'starting/unbound Project message refused')
      await assert.rejects(() => ps.ensure({ projectId: 'p_default', sessionId: reservedProjectSessionIdFor('r', 0), requestId: 'r', position: 0, brief: briefBlocks('p_default') }), (error) => error?.code === PROJECT_REFUSAL.defaultProject, 'ensure p_default refused')
      await assert.rejects(() => ps.ensure({ projectId: 'unknown', sessionId: reservedProjectSessionIdFor('r', 0), requestId: 'r', position: 0, brief: briefBlocks('unknown') }), (error) => error?.code === PROJECT_REFUSAL.projectNotFound, 'ensure unknown refused')
      for (const [row, expected] of [
        [{ projectId: '', projectSessionIds: [] }, { ok: false, code: PROJECT_REFUSAL.invalidInput, projectId: '' }],
        [{ projectId: 'projA', projectSessionIds: 'not-an-array' }, { ok: false, code: PROJECT_REFUSAL.invalidInput, projectId: 'projA' }],
        [{ projectId: 'p_default', projectSessionIds: [] }, { ok: false, code: PROJECT_REFUSAL.defaultProject, projectId: 'p_default' }],
        [{ projectId: 'unknown', projectSessionIds: [] }, { ok: false, code: PROJECT_REFUSAL.projectNotFound, projectId: 'unknown' }],
      ]) {
        const result = await ps.archive(row)
        assert.equal(result.ok, false, 'archive refusal ' + json(result))
        assert.equal(result.code, expected.code, 'archive code for ' + json(row))
        if (expected.projectId !== undefined) assert.equal(result.projectId, expected.projectId)
      }
      const badInstruction = await ps.unarchive({ projectId: 'projA', projectSessionIds: [sessionId], instruction: 42 })
      assert.deepEqual([badInstruction.ok, badInstruction.code, badInstruction.field], [false, PROJECT_REFUSAL.invalidInput, 'instruction'], 'non-string instruction refused')
      // Archive filters the given ids to the bound non-Default Project session.
      const archiveResult = await ps.archive({ projectId: 'projA', projectSessionIds: [sessionId, 'not-a-project-session', reservedProjectSessionIdFor('req-unseeded', 0)] })
      assert.deepEqual(archiveResult, { ok: true, projectId: 'projA', sessions: [sessionId] }, 'archive returns the bound session only')
      const registry = w.ctx.get('workspaceRegistry')
      assert.ok(registry.archivedSessionIds.includes(sessionId), 'registry archives the Project session')
      assert.equal(ps.archived('projA'), true, 'archived(project) true')
      assert.equal(ps.archived('projB'), false, 'other Project not archived')
      assert.deepEqual(ps.standing('projA'), { projectId: 'projA', projectSessionId: sessionId, status: 'active', handoff: { requestId: 'req-projA', state: 'admitted' } }, 'standing remains the committed binding')
      const archivedMsg = await ps.message({ projectId: 'projA', text: 'archived' })
      assert.deepEqual([archivedMsg.ok, archivedMsg.code], [false, PROJECT_MESSAGE.refusal.projectArchived], 'archived Project message refused')
      // Archived Project lane is held by standing: a queued board fact does not deliver.
      const beforeTurns = turnsEnded(projectAgent)
      const beforeRequests = requestsOf(w, sessionId).length
      await w.boardCaller.instance.boardQueue.enqueueForProject('projA', { source: P4.board, key: 'p4-board-fact-1', wake: true, summary: 'P4 board fact while archived', payloadRef: { purpose: 'p4' } })
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      const archivedLog = await readLog(w, sessionId)
      assert.equal(wakeEvents(archivedLog).some((event) => textOfEvent(event).includes('P4 board fact while archived')), false, 'archived lane held')
      assert.equal(requestsOf(w, sessionId).length, beforeRequests, 'archived lane made no request')
      assert.equal(turnsEnded(projectAgent), beforeTurns, 'archived lane ran no turn')
      // Unarchive resumes the original session under the same id with main's current model and delivers the instruction.
      w.setModel(P4.models.b)
      const requestsBeforeUnarchive = requestsOf(w, sessionId).length
      const unarchiveResult = await ps.unarchive({ projectId: 'projA', projectSessionIds: [sessionId], instruction: 'P4 unarchive instruction' })
      assert.deepEqual(unarchiveResult, { ok: true, projectId: 'projA', sessions: [sessionId] }, 'unarchive result')
      assert.equal(registry.archivedSessionIds.includes(sessionId), false, 'registry unarchived the Project session')
      assert.equal(ps.archived('projA'), false, 'archived(project) false after unarchive')
      const resumed = await waitFor(() => w.ctx.agents.get(sessionId), { label: 'Project session resumed under same id' })
      assert.equal(resumed.id, sessionId, 'same original id, no replacement')
      assert.equal(w.ctx.agentPresets.presetForSession(resumed.session), PROJECT_SESSION.preset, 'role composition restored')
      const instructionEvent = (events) => events.find((event) => event.type === 'user/message' && wakeItemTexts(event).includes('P4 unarchive instruction'))
      await waitFor(() => instructionEvent(resumed.session.snapshotEvents()), { label: 'unarchive instruction admitted with exact text' })
      await waitFor(() => wakeEvents(resumed.session.snapshotEvents()).some((event) => textOfEvent(event).includes('P4 board fact while archived')), { label: 'held board fact delivered after unarchive' })
      await waitFor(() => resumed.session.snapshotEvents().some((event) => event.type === 'model/selection' && event.data?.model === P4.models.b), { label: 'resumed Project has main current model B' })
      await waitIdle(resumed, 'resumed Project idle')
      const unarchivedLog = await readLog(w, sessionId)
      assert.equal(briefEvents(unarchivedLog).length, 1, 'brief not resent on unarchive')
      const deliveredInstructions = unarchivedLog.filter((event) => event.type === 'user/message' && wakeItemTexts(event).includes('P4 unarchive instruction'))
      assert.equal(deliveredInstructions.length, 1, 'instruction delivered once')
      assert.equal(deliveredInstructions[0].data?.role, 'user', 'instruction arrives as a user-role wake message')
      assert.notEqual(deliveredInstructions[0].data?.source?.kind, 'user', 'instruction is queued on the wake lane, not delivered as a live owner followup')
      const instructionItems = wakeItemTexts(deliveredInstructions[0])
      assert.equal(instructionItems.filter((text) => text === 'P4 unarchive instruction').length, 1, 'the wake item text equals the exact instruction text (even beside the held board fact): ' + json(instructionItems))
      const factDelivered = wakeEvents(unarchivedLog).filter((event) => textOfEvent(event).includes('P4 board fact while archived'))
      assert.equal(factDelivered.length, 1, 'held board fact delivered once')
      const resumedReqs = requestsOf(w, sessionId).slice(requestsBeforeUnarchive)
      assert.ok(resumedReqs.length >= 1, 'resumed Project made requests')
      for (const request of resumedReqs) assert.equal(request.model, P4.models.b, 'resumed Project runs on main current model B')
      // Unarchive without an instruction resumes the same id, queues one non-waking 'Project unarchived' notice,
      // does not wake by itself, and delivers the notice on the next natural step.
      const userBefore = userSourceEvents(await readLog(w, sessionId)).length
      const reArchive = await ps.archive({ projectId: 'projA', projectSessionIds: [sessionId] })
      assert.deepEqual(reArchive, { ok: true, projectId: 'projA', sessions: [sessionId] }, 'second archive')
      const requestsBeforeReUnarchive = requestsOf(w, sessionId).length
      const reUnarchive = await ps.unarchive({ projectId: 'projA', projectSessionIds: [sessionId] })
      assert.deepEqual(reUnarchive, { ok: true, projectId: 'projA', sessions: [sessionId] }, 'unarchive without instruction')
      const resumedAgain = await waitFor(() => w.ctx.agents.get(sessionId), { label: 'Project resumable again' })
      await waitIdle(resumedAgain, 'Project idle after unarchive without instruction')
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      const noticeEvents = (events) => events.filter((event) => event.type === 'user/message' && textOfEvent(event).includes('Project unarchived'))
      const beforeStepLog = await readLog(w, sessionId)
      assert.equal(noticeEvents(beforeStepLog).length, 0, 'the non-waking notice does not deliver or wake by itself')
      assert.equal(requestsOf(w, sessionId).length, requestsBeforeReUnarchive, 'unarchive without instruction runs no model turn for the notice')
      assert.equal(userSourceEvents(beforeStepLog).length, userBefore, 'no owner instruction message without an instruction')
      // The owner's next natural prompt is the next step: the pending context notice rides with it.
      await runTurn(w, resumedAgain, 'P4 natural step after unarchive')
      const finalLog = await readLog(w, sessionId)
      assert.equal(noticeEvents(finalLog).length, 1, 'exactly one Project unarchived notice delivered on the next natural step')
      assert.equal(userSourceEvents(finalLog).length, userBefore + 1, 'the natural owner prompt is the only owner-source message')
      assert.equal(briefEvents(finalLog).length, 1, 'brief still once')
      assert.equal(wakeEvents(finalLog).filter((event) => textOfEvent(event).includes('P4 board fact while archived')).length, 1, 'board fact not duplicated')
      assert.equal(mainId.length > 0, true)
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 9. p_default resolves at call time to main: board facts and task copies go to main, never stored

test('P4-9 p_default: resolves at call time to main current session (board fact on main lane, Default/legacy task card copies into main log), no separate Project session, refusals default-project', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedTask('taskDefault', { projectId: P4.defaultProject, title: 'P4 default task' })
    board.seedTask('taskLegacy', { projectId: null, title: 'P4 legacy task' })
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId = main.sessionId
      const mainAgent = w.ctx.agents.get(mainId)
      const ps = w.boardCaller.instance.projectSessions
      assert.equal(ps.standing('p_default'), null, 'Default has no separate standing')
      assert.equal(ps.archived('p_default'), false)
      for (const [name, fn] of [
        ['message', () => ps.message({ projectId: 'p_default', text: 'x' })],
        ['archive', () => ps.archive({ projectId: 'p_default', projectSessionIds: [] })],
        ['unarchive', () => ps.unarchive({ projectId: 'p_default', projectSessionIds: [] })],
      ]) {
        const result = await fn()
        assert.equal(result.ok, false, name + ' p_default refused: ' + json(result))
        assert.equal(result.code, PROJECT_REFUSAL.defaultProject, name + ' p_default code')
      }
      // A Default Project board fact is addressed to main's lane at call time.
      const turnsBefore = turnsEnded(mainAgent)
      await w.boardCaller.instance.boardQueue.enqueueForProject('p_default', { source: P4.board, key: 'p4-default-fact', wake: true, summary: 'P4 Default board fact', payloadRef: { purpose: 'p4' } })
      await waitFor(() => wakeEvents(mainAgent.session.snapshotEvents()).some((event) => textOfEvent(event).includes('P4 Default board fact')), { label: 'Default board fact delivered to main' })
      await waitFor(() => turnsEnded(mainAgent) > turnsBefore, { label: 'main turn after Default fact' })
      await waitIdle(mainAgent, 'main idle after Default fact')
      assert.equal(w.ctx.agents.list().some((agent) => agent.id.startsWith(PROJECT_SESSION.sessionPrefix)), false, 'no separate Project session exists for p_default')
      // Default and legacy task cards copy into main's current log; main is not woken by the copy.
      const mainRequests = requestsOf(w, mainId).length
      const taskDefault = await createTask(w, 'taskDefault')
      const taskLegacy = await createTask(w, 'taskLegacy')
      const cardDefault = await fileTaskCard(w, taskDefault.agent, 'taskDefault', 'q-default', 'P4 default question?')
      const cardLegacy = await fileTaskCard(w, taskLegacy.agent, 'taskLegacy', 'q-legacy', 'P4 legacy question?')
      const frameDefault = await pageFrame(w)
      const listedDefault = frameDefault.cards.find((card) => card.cardId === cardDefault)
      assert.ok(listedDefault, 'Default task card listed')
      assert.equal(listedDefault.projectId, P4.defaultProject, 'Default task card scope is p_default')
      const listedLegacy = frameDefault.cards.find((card) => card.cardId === cardLegacy)
      assert.ok(listedLegacy, 'Legacy task card listed')
      assert.equal(listedLegacy.projectId, P4.defaultProject, 'Legacy task card scope resolves to p_default')
      const deadlineDefault = await answerTaskCard(w, taskDefault.sessionId, cardDefault, 'q-default', [{ id: 'q-default', selected: [], custom: 'Default answer' }])
      assert.equal(deadlineDefault.status, 200, 'Default card answer accepted: ' + deadlineDefault.text)
      const answerLegacy = await answerTaskCard(w, taskLegacy.sessionId, cardLegacy, 'q-legacy', [{ id: 'q-legacy', selected: [], custom: 'Legacy answer' }])
      assert.equal(answerLegacy.status, 200, 'Legacy card answer accepted: ' + answerLegacy.text)
      await waitFor(() => {
        const copies = eventsOfType(mainAgent.session.snapshotEvents(), COPY_RECORD)
        return copies.some((event) => event.data?.taskId === 'taskDefault') && copies.some((event) => event.data?.taskId === 'taskLegacy')
      }, { label: 'Default and legacy copies in main log' })
      const copies = eventsOfType(mainAgent.session.snapshotEvents(), COPY_RECORD)
      for (const taskId of ['taskDefault', 'taskLegacy']) {
        const copy = copies.find((event) => event.data?.taskId === taskId)
        assert.equal(copy.data.mainSessionId, mainId, taskId + ' copy pinned to main current session id')
        assert.equal(Object.hasOwn(copy.data, 'projectId'), false, taskId + ' copy preserves the pre-Project record shape (no projectId)')
      }
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(requestsOf(w, mainId).length, mainRequests, 'copy writes do not wake main')
      assert.equal(mainAgent.status, P4.idle, 'main stays idle after copies')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 3. fail closed: lost log and foreign log never create a replacement or send the brief

test('P4-3 handoff fail-closed: lost log and foreign header/credential refuse with no replacement session and no brief', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    const briefA = briefBlocks('projA')
    const briefB = briefBlocks('projB')
    let sidA, sidB
    await api.boot(async (w) => {
      board.seedProject('projA', { brief: briefA })
      board.seedProject('projB', { brief: briefB })
      await postMain(w);
      ({ sessionId: sidA } = await ensureProject(w, board, 'projA'));
      ({ sessionId: sidB } = await ensureProject(w, board, 'projB'));
    }, { board })
    await api.boot(async (w) => {
      const ps = w.boardCaller.instance.projectSessions
      const requestA = { projectId: 'projA', sessionId: sidA, requestId: 'req-projA', position: 0, brief: briefA }
      assert.equal(w.ctx.agents.get(sidA), undefined, 'cold after restart')
      const dirA = await logDirOf(w, sidA)
      assert.ok(dirA, 'Project A stored log directory exists')
      const fileA = await logFileOf(w, sidA)
      const ownContent = await readFile(fileA, 'utf8')
      const beforeRequests = w.requests.length
      // Lost log after the record was bound: refuse project-session-log-missing, never recreate.
      await rm(dirA, { recursive: true, force: true })
      await assert.rejects(() => ps.ensure(requestA), (error) => error?.code === PROJECT_BRIEF.refusal.logMissing, 'lost log refusal')
      assert.equal(w.ctx.agents.get(sidA), undefined, 'lost log created no replacement session')
      assert.equal(await logDirOf(w, sidA), undefined, 'lost log created no replacement log')
      assert.equal(w.requests.length, beforeRequests, 'lost log sent no brief')
      // Foreign header: A's stored log carries another Project's folder and preset.
      await mkdir(dirA, { recursive: true })
      const ownLines = ownContent.split('\n').filter(Boolean)
      const ownHeader = JSON.parse(ownLines[0])
      assert.equal(ownHeader.type, 'session')
      ownHeader.agentPreset = 'fishball-task'
      ownLines[0] = JSON.stringify(ownHeader)
      await writeFile(fileA, ownLines.join('\n') + '\n')
      await assert.rejects(() => ps.ensure(requestA), (error) => error?.code === PROJECT_BRIEF.refusal.mismatch, 'foreign header refusal')
      assert.equal(w.ctx.agents.get(sidA), undefined, 'foreign header created no replacement session')
      assert.equal(w.requests.length, beforeRequests, 'foreign header sent no brief')
      // Foreign brief credential: A's own log carries another Project's brief source.
      await writeFile(fileA, ownContent)
      const lines = (await readFile(fileA, 'utf8')).split('\n').filter(Boolean)
      assert.equal(JSON.parse(lines[0]).type, 'session', 'first JSONL line is the session header')
      let altered = false
      const changed = lines.map((line, index) => {
        if (index === 0) return line
        const parsed = JSON.parse(line)
        if (parsed.data?.source?.kind === P4.briefSource) {
          altered = true
          parsed.data.source = { ...parsed.data.source, projectId: 'projB' }
          return JSON.stringify(parsed)
        }
        return line
      })
      assert.equal(altered, true, 'harness: brief event found in the stored log')
      await writeFile(fileA, changed.join('\n') + '\n')
      await assert.rejects(() => ps.ensure(requestA), (error) => error?.code === PROJECT_BRIEF.refusal.mismatch, 'foreign brief credential refusal')
      assert.equal(w.ctx.agents.get(sidA), undefined, 'foreign credential created no replacement session')
      assert.equal(w.requests.length, beforeRequests, 'foreign credential sent no brief')
      assert.equal(board.state.calls.filter((call) => call.name === 'projectBriefAdmitted' && call.args?.projectId === 'projA').length, 1, 'failures never settled admission again')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 4. Project role setup contributions: persona, direct replies + route lookup, tools, turn ends

test('P4-4 Project role setup: fixed persona, direct replies/cutover route lookup, message_user and card tools with trusted identity, no native ask/schedules/private skills, turn ends through onProjectTurnEnd', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    await api.boot(async (w) => {
      const main = await postMain(w)
      const mainId = main.sessionId
      board.seedProject('projA', { brief: briefBlocks('projA') })
      const { sessionId } = await ensureProject(w, board, 'projA')
      const projectAgent = w.ctx.agents.get(sessionId)
      const mainAgent = w.ctx.agents.get(mainId)
      const projectTools = w.toolsOf(projectAgent)
      for (const name of ['message_user', 'ask_user', 'ask_user_withdraw', 'read', 'read_image']) {
        assert.ok(projectTools.includes(name), 'Project declares ' + name + ': ' + json(projectTools))
      }
      for (const name of ['ask_user_question', 'run_code', 'write', 'edit', 'apply_patch', 'bash', 'pwsh', 'own_schedule_create', 'own_schedule_list', 'own_schedule_view', 'own_schedule_edit']) {
        assert.equal(projectTools.includes(name), false, 'Project must not declare ' + name + ': ' + json(projectTools))
      }
      for (const name of projectTools) assert.equal(/^private_skill_/.test(name), false, 'Project must not declare private-skill tool ' + name)
      const mainTools = w.toolsOf(mainAgent)
      assert.ok(mainTools.includes('message_user') && mainTools.includes('private_skill_list') && mainTools.includes('own_schedule_create'), 'control: main still has its tools: ' + json(mainTools))
      const projectSystem = await w.systemOf(projectAgent)
      assert.ok(projectSystem.includes(persona.PROJECT_PERSONA_ROLE), 'Project composes the fixed Project persona')
      assert.equal(projectSystem.includes(persona.PERSONA_ROLE), false, 'Project does not compose main persona')
      const mainSystem = await w.systemOf(mainAgent)
      assert.ok(mainSystem.includes(persona.PERSONA_ROLE), 'main persona unchanged')
      // Direct replies installed for the Project session; boundary readable through lookup and route GET.
      const projectLog = await readLog(w, sessionId)
      const cutover = eventsOfType(projectLog, DIRECT_CUTOVER).at(-1)
      assert.ok(cutover, 'Project log has a direct-reply cutover marker: ' + json(projectLog.map((event) => event.type)))
      assert.equal(cutover.data.version, 1)
      assert.equal(cutover.data.sessionId, sessionId)
      const lookup = w.instance[MAIN_DIRECT]
      assert.equal(typeof lookup, 'function', 'fishballInstance.' + MAIN_DIRECT + ' lookup exposed')
      assert.deepEqual(lookup(sessionId), cutover.data, 'lookup returns the Project cutover boundary')
      assert.equal(lookup('unknown-session-id'), null, 'unknown session lookup is null')
      const projectRoute = await w.http('GET', P4.route, { query: 'sessionId=' + encodeURIComponent(sessionId) })
      assert.equal(projectRoute.status, 200, projectRoute.text)
      assert.deepEqual(projectRoute.json, { sessionId, directReply: cutover.data }, 'route GET echoes requested id and Project boundary')
      const mainLog = await readLog(w, mainId)
      const mainCutover = eventsOfType(mainLog, DIRECT_CUTOVER).at(-1)
      assert.ok(mainCutover, 'main has its own cutover boundary')
      assert.deepEqual(lookup(mainId), mainCutover.data, 'main lookup works')
      const mainRoute = await w.http('GET', P4.route, { query: 'sessionId=' + encodeURIComponent(mainId) })
      assert.deepEqual(mainRoute.json, { sessionId: mainId, directReply: mainCutover.data })
      const postWithJunk = await w.http('POST', P4.route, { query: 'sessionId=' + encodeURIComponent(sessionId), body: { sessionId } })
      assert.equal(postWithJunk.status, 200, postWithJunk.text)
      assert.equal(postWithJunk.json.sessionId, mainId, 'POST remains manager ensure and ignores body/query')
      assert.deepEqual(postWithJunk.json.directReply, mainCutover.data)
      // Project turn ends are published to the board through boardQueue.onProjectTurnEnd.
      const facts = []
      const unsubscribe = w.boardCaller.instance.boardQueue.onProjectTurnEnd((fact) => facts.push(fact))
      assert.equal(typeof unsubscribe, 'function', 'onProjectTurnEnd returns unsubscribe')
      const turn = await runTurn(w, projectAgent, 'P4 project setup owner turn')
      await waitFor(() => facts.some((fact) => fact.projectId === 'projA' && fact.sessionId === sessionId), { label: 'Project turn end fact' })
      const fact = facts.find((item) => item.projectId === 'projA' && item.sessionId === sessionId)
      assert.equal(fact.outcome, 'completed', 'completed outcome')
      assert.equal(fact.turn, turn, 'turn number')
      unsubscribe()
      // Direct-reply handling actively selects this owner turn in the Project log.
      await waitFor(async () => eventsOfType(await readLog(w, sessionId), DIRECT_REPLY).some((event) => event.data?.turn === turn), { label: 'Project direct-reply selected' })
      // ask_user/ask_user_withdraw are bound to the trusted Project identity, never arguments.
      const ask = await callTool(projectAgent, 'ask_user', { questions: [{ id: 'pq1', question: 'P4 trusted Project identity?', options: [{ label: 'Yes' }, { label: 'No' }] }] })
      assert.equal(ask.isError, false, ask.text)
      const cardId = ask.value?.cardId
      assert.equal(typeof cardId, 'string', 'ask_user answers a cardId')
      const frame = await pageFrame(w)
      const listed = frame.cards.find((card) => card.cardId === cardId)
      assert.ok(listed, 'Project card listed: ' + json(frame.cards))
      assert.equal(listed.sessionId, sessionId, 'issuer is the Project session')
      assert.equal(listed.projectId, 'projA', 'issuer carries the Project binding')
      assert.equal(listed.taskId, undefined, 'Project card has no task binding')
      const withdrawn = await callTool(projectAgent, 'ask_user_withdraw', { cardId })
      assert.equal(withdrawn.isError, false, withdrawn.text)
      assert.equal(withdrawn.value?.ok, true, 'withdraw ok: ' + withdrawn.text)
      assert.deepEqual(withdrawn.value.withdrawn, ['pq1'], 'question withdrawn')
      const after = await pageFrame(w)
      assert.equal(after.cards.some((card) => card.cardId === cardId), false, 'withdrawn card leaves the deck')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 5. model follower: first input, idle immediate, busy catches up at turn end

test('P4-5 model follower: Project follows main default before first input, idle gets change immediately without waking, busy keeps turn then catches up at turn end', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject('projA', { brief: briefBlocks('projA') })
    board.seedProject('projB', { brief: briefBlocks('projB') })
    await api.boot(async (w) => {
      await postMain(w)
      const { sessionId: sidA } = await ensureProject(w, board, 'projA')
      const agentA = w.ctx.agents.get(sidA)
      const firstA = requestsOf(w, sidA)[0]
      assert.equal(firstA?.model, P4.models.a, 'first input (brief) starts on main effective model A')
      // Idle Project gets a live change immediately, with no turn or request.
      const requestCount = requestsOf(w, sidA).length
      const turnCount = turnsEnded(agentA)
      w.setModel(P4.models.b)
      await waitFor(() => agentA.session.snapshotEvents().some((event) => event.type === 'model/selection' && event.data?.model === P4.models.b), { label: 'idle Project applied B' })
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(agentA.status, P4.idle, 'idle Project stays idle')
      assert.equal(requestsOf(w, sidA).length, requestCount, 'model change starts no request')
      assert.equal(turnsEnded(agentA), turnCount, 'model change starts no turn')
      // A new Project's first input uses main's current model B.
      const { sessionId: sidB } = await ensureProject(w, board, 'projB')
      const firstB = requestsOf(w, sidB)[0]
      assert.equal(firstB?.model, P4.models.b, 'new Project first input follows current main model B')
      // A's next turn uses B.
      const beforeIdleNext = requestsOf(w, sidA).length
      await runTurn(w, agentA, 'p4 model idle turn')
      const idleReqs = requestsOf(w, sidA).slice(beforeIdleNext)
      assert.ok(idleReqs.length >= 1, 'Project A ran a turn')
      for (const request of idleReqs) assert.equal(request.model, P4.models.b, 'idle Project next turn uses B')
      // Busy Project: hold its model request with B, change default to C, release, then verify catch-up.
      const reached = Promise.withResolvers()
      const release = Promise.withResolvers()
      let held = false
      w.modelState.hook = async (record) => {
        if (!held && record.sessionId === sidA && record.text.includes('p4 model busy turn')) {
          held = true
          reached.resolve()
          await release.promise
        }
        return undefined
      }
      const beforeBusyReq = requestsOf(w, sidA).length
      const beforeBusyTurns = turnsEnded(agentA)
      const { createUserMessage } = await w.sdk.host('dsh-llm')
      agentA.followup(createUserMessage({ source: { kind: 'user' }, content: [textBlock('p4 model busy turn')] }))
      await reached.promise
      const heldRequest = requestsOf(w, sidA).at(-1)
      assert.equal(heldRequest.model, P4.models.b, 'busy turn is held on B')
      w.setModel(P4.models.c)
      await new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))
      assert.equal(held ? true : true, true)
      const lastSelection = agentA.session.snapshotEvents().filter((event) => event.type === 'model/selection').at(-1)
      assert.equal(lastSelection?.data?.model, P4.models.b, 'busy Project does not apply C mid-turn')
      release.resolve()
      await waitFor(() => turnsEnded(agentA) > beforeBusyTurns, { label: 'busy turn end' })
      await waitFor(() => agentA.session.snapshotEvents().some((event) => event.type === 'model/selection' && event.data?.model === P4.models.c), { label: 'busy Project caught up to C after turn end' })
      await waitIdle(agentA, 'idle after busy turn')
      const busyReqs = requestsOf(w, sidA).slice(beforeBusyReq)
      assert.ok(busyReqs.length >= 1, 'busy turn made requests')
      for (const request of busyReqs) assert.equal(request.model, P4.models.b, 'all requests of the busy turn keep B')
      w.modelState.hook = undefined
      const beforeNext = requestsOf(w, sidA).length
      await runTurn(w, agentA, 'p4 model after busy')
      const nextReqs = requestsOf(w, sidA).slice(beforeNext)
      assert.ok(nextReqs.length >= 1, 'next turn ran')
      for (const request of nextReqs) assert.equal(request.model, P4.models.c, 'next turn uses C')
    }, { board })
  })
})

// ---------------------------------------------------------------------------------------------
// 15. A Project start that failed after its Session was bound (C3, C4)

/** Commits a failed start on the board stand-in: the Session stays bound, as the board records a failure after binding. */
function failBoundStart(board, projectId, state) {
  const row = board.state.projects.get(projectId)
  Object.assign(row, { status: 'start-failed', bound: true, handoff: { ...row.handoff, state, lastError: PROJECT_BRIEF.refusal.mismatch } })
}
const quiet = () => new Promise((resolve) => setTimeout(resolve, P4.wait.quietMs))

/** Cuts the stored log just before its first line naming the brief, as a stop before the brief was written leaves it. */
async function cutLogBeforeBrief(w, projectId, sessionId) {
  const file = await logFileOf(w, sessionId)
  const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean)
  const at = lines.findIndex((line) => line.includes(P4.briefPrefix + projectId))
  assert.ok(at > 0, 'harness: the header and earlier events precede the brief')
  await writeFile(file, lines.slice(0, at).join('\n') + '\n')
}

/**
 * C3 over the real queue and registry: archive and unarchive a failed but bound start, then retry it.
 * `briefInHistory` false is a start that stopped before its brief was written, so the retry delivers it.
 */
async function failedStartRoundTrip(t, { briefInHistory }) {
  await withP4(t, async (api) => {
    const board = createBoard()
    const brief = briefBlocks('projA')
    const instruction = 'P4 instruction for a failed start'
    board.seedProject('projA', { brief })
    let sessionId
    await api.boot(async (w) => {
      await postMain(w);
      ({ sessionId } = await ensureProject(w, board, 'projA', { brief }))
    }, { board })
    failBoundStart(board, 'projA', briefInHistory ? 'queued' : 'bound')
    await api.boot(async (w) => {
      if (!briefInHistory) await cutLogBeforeBrief(w, 'projA', sessionId)
      await postMain(w)
      const ps = w.boardCaller.instance.projectSessions
      const target = { projectId: 'projA', projectSessionIds: [sessionId] }
      const answer = { ok: true, projectId: 'projA', sessions: [sessionId] }
      const deliveriesOf = async () => (await readLog(w, sessionId)).filter((event) => event.type === 'user/message' && wakeItemTexts(event).includes(instruction))
      assert.deepEqual(await ps.archive(target), answer, 'archived')
      assert.equal(ps.archived('projA'), true)
      assert.deepEqual(await ps.unarchive({ ...target, instruction }), answer, 'unarchived')
      assert.equal(ps.archived('projA'), false)
      await quiet()
      assert.equal(w.ctx.agents.get(sessionId), undefined, 'the failed start is not resumed')
      assert.equal((await deliveriesOf()).length, 0, 'the instruction waits')
      assert.equal(board.state.projects.get('projA').status, 'start-failed', 'the Project still waits for Retry start')
      const message = await ps.message({ projectId: 'projA', text: 'x' })
      assert.deepEqual([message.ok, message.code], [false, PROJECT_MESSAGE.refusal.projectSessionUnavailable], 'a failed start still takes no coordinator message')
      const retried = await ps.ensure({ projectId: 'projA', sessionId, requestId: 'req-projA', position: 0, brief })
      assert.deepEqual(retried, briefInHistory ? { sessionId, admitted: true, state: 'admitted' } : { sessionId, admitted: false, state: 'queued' }, 'Retry start succeeds')
      await waitFor(async () => (await deliveriesOf()).length > 0, { label: 'instruction delivered after the start succeeded' })
      await waitIdle(w.ctx.agents.get(sessionId), 'Project idle after the instruction')
      await quiet()
      assert.equal((await deliveriesOf()).length, 1, 'delivered once')
      const log = await readLog(w, sessionId)
      assert.equal(briefEvents(log).length, 1, 'one brief in history')
      assert.ok(log.indexOf(briefEvents(log)[0]) < log.findIndex((event) => event.type === 'user/message' && wakeItemTexts(event).includes(instruction)), 'the brief comes before the instruction')
    }, { board })
  })
}

test('P4-15b C3 a failed but bound start archives and unarchives with no resume; the unarchive instruction waits on the Project lane and is delivered once, after the brief a later Retry start delivers', { timeout: 120000 }, async (t) => {
  await failedStartRoundTrip(t, { briefInHistory: false })
})

test('P4-15d C3 the same when the Retry start only finds its brief already in history: the waiting unarchive instruction is delivered once', { timeout: 120000 }, async (t) => {
  await failedStartRoundTrip(t, { briefInHistory: true })
})

test('P4-15c C4 real DSH registry: a bound Session whose log was never written is skipped only with skipLost and a start-failed owner; the known Session beside it is archived', { timeout: 120000 }, async (t) => {
  await withP4(t, async (api) => {
    const board = createBoard()
    board.seedProject('projA')
    const lost = board.seedProject('projLost').sessionId
    failBoundStart(board, 'projLost', 'bound')
    await api.boot(async (w) => {
      await postMain(w)
      const { sessionId } = await ensureProject(w, board, 'projA')
      const ps = w.boardCaller.instance.projectSessions
      const registry = w.ctx.get('workspaceRegistry')
      await assert.rejects(async () => registry.archiveSession(lost, { stopActivity: true }), { name: 'WorkspaceUnknownSessionError' }, 'precondition: DSH does not know the Session')
      const target = { projectId: 'projLost', projectSessionIds: [lost, sessionId] }
      assert.deepEqual(await ps.archive(target), { ok: false, code: 'archive-failed', projectId: 'projLost' }, 'without skipLost')
      assert.equal(registry.archivedSessionIds.includes(sessionId), false, 'stopped at the lost Session')
      assert.deepEqual(await ps.archive({ ...target, skipLost: true }), { ok: true, projectId: 'projLost', sessions: [sessionId] }, 'with skipLost')
      assert.equal(registry.archivedSessionIds.includes(sessionId), true, 'the known Session is archived')
      board.state.projects.get('projLost').status = 'active'
      board.state.projects.get('projLost').handoff.state = 'admitted'
      assert.deepEqual(await ps.archive({ ...target, skipLost: true }), { ok: false, code: 'archive-failed', projectId: 'projLost' }, 'an active Project never loses a Session silently')
    }, { board })
  })
})
