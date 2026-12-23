/**
 * PS1 real-composition world for core W10/W11 and audit-gap tests.
 *
 * Mounts the REAL fishball-core main row (tests/project/p4-world.mjs) and the REAL fishball-taskboard row
 * (its index.js apply, loaded through a temp loader row named fishball-taskboard so Cordis traces the board
 * producer). The board therefore registers its real task+Project port and its real panels on core's waiting
 * deck and asks frame; no mapping, card provider or port is hand-built here. The only helper boundary is the
 * in-process DSH host and the scripted model. Test data is marked `fbtest`.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { packageByName } from 'fishball-test-helpers/packages'
import { P4, callTool, json, pageFrame, readLog, waitFor, waitIdle, withP4 } from './p4-world.mjs'

export const PS1 = Object.freeze({
  defaultProject: P4.defaultProject,
  routes: Object.freeze({ board: '/api/fishball-taskboard/board', answer: P4.answerRoute }),
  source: Object.freeze({ review: 'fishball-taskboard:review', feedback: 'fishball-taskboard:feedback' }),
  copy: Object.freeze({ event: 'plugin:fishball/task-answer-copy', source: 'fishball-task-answer-copy' }),
  brief: Object.freeze({ goal: 'fbtest PS1 goal', criteria: 'fbtest PS1 criteria', background: 'fbtest PS1 background' }),
  review: Object.freeze({ whatToReview: 'fbtest what to review', howToVerify: 'fbtest how to verify' }),
  quietMs: P4.wait.quietMs,
})

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The real asks UI model chunks (client.asks-resources.js + client.asks-model.js), loaded as the browser does. */
let modelOnce
export function uiModel() {
  if (modelOnce !== undefined) return modelOnce
  const dir = packageByName('fishball-ui').abs
  const load = (file) => {
    let registered
    const window = { __ModuleLoader__: { load(entry) { registered = entry } } }
    vm.runInThisContext('(function (window) {' + readFileSync(path.join(dir, file), 'utf8') + '\n})', { filename: file })(window)
    return registered.factory(() => { throw new Error('fbtest: UI chunk required a module') })
  }
  const resources = load('client.asks-resources.js').part()
  modelOnce = load('client.asks-model.js').part({ ASKS_UI: resources.ASKS_UI })
  return modelOnce
}

async function mountRealTaskboard(t, w, config) {
  const tbDir = packageByName('fishball-taskboard').abs
  const helper = packageByName('fishball-test-helpers').abs
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'fbtest-ps1-row-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  await writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'fishball-taskboard', type: 'module' }))
  await writeFile(path.join(tmp, 'index.mjs'), [
    'import { importBound } from ' + JSON.stringify(pathToFileURL(path.join(helper, 'bind.mjs')).href),
    'const mod = await importBound(' + JSON.stringify(path.join(tbDir, 'index.js')) + ')',
    'export const name = mod.name',
    'export const inject = mod.inject',
    'export const Config = mod.Config',
    'export const apply = mod.apply',
  ].join('\n'))
  const id = await w.ctx.loader.create({ name: pathToFileURL(path.join(tmp, 'index.mjs')).href, config })
  await w.ctx.loader.await()
  await waitFor(async () => (await w.http('GET', PS1.routes.board)).status === 200, { label: 'real taskboard row bound and board route ready' })
  return id
}

async function postMain(w) {
  const response = await w.http('POST', P4.route)
  assert.equal(response.status, 200, 'POST /api/fishball/session: ' + response.text)
  assert.equal(typeof response.json?.sessionId, 'string', 'main session id: ' + response.text)
  return response.json.sessionId
}

/** The per-boot test helpers over one fresh real core+taskboard host. */
async function ps1WorldOf(raw, taskSessions) {
  const mainId = await postMain(raw)
  const mainAgent = await waitFor(() => raw.ctx.agents.get(mainId), { label: 'main agent live' })
  const projects = new Map()
  const requestsOf = (sessionId) => raw.requests.filter((request) => request.sessionId === sessionId).length
  const viewOf = async () => {
    const response = await raw.http('GET', PS1.routes.board)
    assert.equal(response.status, 200, 'board view: ' + response.text)
    return response.json
  }
  const taskOf = async (taskId) => (await viewOf()).tasks.find((task) => task.id === taskId) ?? null
  const ownerSessionOf = (projectId) => (projectId === PS1.defaultProject ? mainId : projects.get(projectId)?.sessionId ?? null)
  function actorOf(projectId) {
    if (projectId === PS1.defaultProject) return mainAgent
    const sessionId = projects.get(projectId)?.sessionId
    assert.ok(sessionId, 'precondition: known Project ' + projectId)
    const agent = raw.ctx.agents.get(sessionId)
    assert.ok(agent, 'precondition: Project session agent live for ' + projectId)
    return agent
  }
  const world = {
    raw, mainId, mainAgent, projects, taskSessions,
    ownerSessionOf, requestsOf, viewOf, taskOf,
    async createProject(name, parentId) {
      const out = await callTool(mainAgent, 'taskboard_project', {
        action: 'create', name, ...PS1.brief, ...(parentId === undefined ? {} : { parent_project_id: parentId }),
      })
      assert.equal(out.isError, false, 'taskboard_project create ' + name + ': ' + out.text)
      assert.equal(out.value?.ok, true, 'taskboard_project create ' + name + ': ' + out.text)
      const { id, projectSessionId } = out.value.project
      assert.equal(typeof projectSessionId, 'string', 'created Project has a reserved Project session: ' + out.text)
      projects.set(id, { id, name, parent: parentId ?? null, sessionId: projectSessionId, agent: null })
      const agent = await waitFor(() => raw.ctx.agents.get(projectSessionId), { label: 'Project agent live for ' + name })
      await waitFor(() => requestsOf(projectSessionId) > 0, { label: 'Project brief turn requested for ' + name })
      await waitIdle(agent, 'Project brief idle for ' + name)
      projects.get(id).agent = agent
      return projects.get(id)
    },
    async addTask(projectId, title, extra = {}) {
      const actor = actorOf(projectId)
      await waitIdle(actor, 'actor idle before add ' + title)
      const spec = { ...PS1.brief, title, status: 'in_progress', ...extra }
      const out = await callTool(actor, 'taskboard_add', { tasks: [spec] })
      assert.equal(out.isError, false, 'taskboard_add ' + title + ': ' + out.text)
      assert.equal(out.value?.ok, true, 'taskboard_add ' + title + ': ' + out.text)
      const created = out.value.created[0]
      let taskSessionId = null
      if (taskSessions && created.handoff?.ok === true) {
        taskSessionId = created.handoff.taskSessionId
        assert.equal(typeof taskSessionId, 'string', 'opt-in task session id: ' + json(created))
        const agent = await waitFor(() => raw.ctx.agents.get(taskSessionId), { label: 'task agent live for ' + title })
        await waitFor(() => requestsOf(taskSessionId) > 0, { label: 'task brief turn requested for ' + title })
        await waitIdle(agent, 'task brief idle for ' + title)
      }
      return { taskId: created.id, taskSessionId, title }
    },
    async updateTask(projectId, taskId, patch) {
      const actor = actorOf(projectId)
      await waitIdle(actor, 'actor idle before update ' + taskId)
      const current = await taskOf(taskId)
      assert.ok(current, 'precondition: task ' + taskId + ' on the board')
      const args = { id: taskId, ...(Object.hasOwn(patch, 'expectedVersion') ? {} : { expectedVersion: current.version }), ...patch }
      const out = await callTool(actor, 'taskboard_update', args)
      assert.equal(out.isError, false, 'taskboard_update ' + taskId + ': ' + out.text)
      assert.equal(out.value?.ok, true, 'taskboard_update ' + taskId + ': ' + out.text)
      return out.value.task
    },
    async fileReview(projectId, taskId, review = PS1.review) {
      const task = await world.updateTask(projectId, taskId, { status: 'awaiting_review', review })
      assert.equal(typeof task.review?.id, 'string', 'precondition: review id exists')
      return task.review.id
    },
    async addFeedbackTask(projectId, title) {
      const task = await world.addTask(projectId, title, { status: 'blocked', block: { reason: 'fbtest ask', hook: { kind: 'userFeedback', question: { question: 'fbtest feedback ' + title } } } })
      const stored = await taskOf(task.taskId)
      const cardId = stored?.block?.hook?.requestId
      assert.equal(typeof cardId, 'string', 'precondition: feedback card id on task ' + task.taskId + ': ' + json(stored?.block))
      return { ...task, cardId }
    },
    async projectCard(projectId, question) {
      const actor = actorOf(projectId)
      await waitIdle(actor, 'actor idle before card ' + question)
      const out = await callTool(actor, 'ask_user', { questions: [{ id: 'pq-' + randomUUID(), question }] })
      assert.equal(out.isError, false, 'Project ask_user: ' + out.text)
      assert.equal(typeof out.value?.cardId, 'string', 'Project cardId: ' + out.text)
      return out.value.cardId
    },
    async taskCard(task, question) {
      const agent = raw.ctx.agents.get(task.taskSessionId)
      assert.ok(agent, 'precondition: task session agent live')
      await waitIdle(agent, 'task idle before card ' + question)
      const out = await callTool(agent, 'ask_user', { taskId: task.taskId, questions: [{ id: 'q-' + randomUUID(), question }] })
      assert.equal(out.isError, false, 'task ask_user: ' + out.text)
      assert.equal(typeof out.value?.cardId, 'string', 'task cardId: ' + out.text)
      return out.value.cardId
    },
    async mainCard(question) {
      await waitIdle(mainAgent, 'main idle before card ' + question)
      const out = await callTool(mainAgent, 'ask_user', { questions: [{ id: 'mq-' + randomUUID(), question }] })
      assert.equal(out.isError, false, 'main ask_user: ' + out.text)
      assert.equal(typeof out.value?.cardId, 'string', 'main cardId: ' + out.text)
      return out.value.cardId
    },
    async frame(accept) {
      if (accept === undefined) return pageFrame(raw, { timeoutMs: 10_000 })
      return waitFor(async () => {
        const candidate = await pageFrame(raw, { timeoutMs: 10_000 })
        return accept(candidate) ? candidate : null
      }, { label: 'asks frame condition' })
    },
    async answer(card, deckId, answers, submissionId = randomUUID()) {
      assert.equal(typeof deckId, 'string', 'answer needs the issuer round deckId: ' + json(card))
      return raw.http('POST', PS1.routes.answer, { body: {
        sessionId: card.sessionId, deckId, submissionId, cards: [{ cardId: card.cardId, version: card.version, answers }],
      } })
    },
    async logOf(sessionId) { return readLog(raw, sessionId) },
    async waitRequest(sessionId, before, label) {
      await waitFor(() => requestsOf(sessionId) > before, { label })
      await waitIdle(raw.ctx.agents.get(sessionId), label + ' idle')
      return requestsOf(sessionId)
    },
    async quiet() { await sleep(PS1.quietMs) },
  }
  return world
}

async function bootPs1(t, api, { taskSessions = false, wakeQuietSeconds, ...hostOptions } = {}, scenario) {
  let result
  await api.boot(async (raw) => {
    await mountRealTaskboard(t, raw, { taskSessions })
    const world = await ps1WorldOf(raw, taskSessions)
    result = await scenario(world)
  }, { ...hostOptions, ...(wakeQuietSeconds === undefined ? {} : { mainConfig: { wake: { quietWindowSeconds: wakeQuietSeconds } } }) })
  return result
}

/** One booted real core+taskboard world; `taskSessions` is the taskboard row's opt-in config (default off); `executor` and `scriptedRuntime` are ../manager/ptc-host.mjs's. */
export async function withPs1World(t, options = {}, scenario) {
  return withP4(t, async (api) => {
    // The taskboard's reset check expects the profile's storages directory to exist before its first open.
    await mkdir(path.join(api.home, 'storages'), { recursive: true })
    return bootPs1(t, api, options, scenario)
  })
}

/**
 * Two cold boots over one home: `first` runs in the first host, its result is handed to `second` in a fresh host
 * over the same persisted DSH and taskboard storage. The first host is fully closed before the second starts.
 */
export async function withPs1Restart(t, options = {}, first, second) {
  return withP4(t, async (api) => {
    await mkdir(path.join(api.home, 'storages'), { recursive: true })
    const firstResult = await bootPs1(t, api, options, first)
    return bootPs1(t, api, options, (world) => second(world, firstResult))
  })
}

/** Waits until a Project's committed real-taskboard record has settled: active, admitted and its first turn completed (`firstTurn` gone), the last of the start's writes. */
export async function waitProjectSettled(w, projectId) {
  return waitFor(async () => {
    const storage = w.raw.ctx.storage ?? w.raw.ctx.get?.('storage')
    const domain = storage?.domain?.get?.('fishball_task_scopes_v4')
    const record = domain?.global?.get?.().projects?.find((project) => project.id === projectId)
    return record?.projectSessionStatus === 'active' && record?.projectHandoff?.state === 'admitted' && record.firstTurn === undefined ? record : null
  }, { label: 'Project handoff admitted and board writes settled' })
}

/** A frame's issuer round for `sessionId` (asserts one is listed). */
export function roundOf(frame, sessionId) {
  const round = (frame.decks ?? []).find((item) => item.sessionId === sessionId)
  assert.ok(round, 'frame lists a round for ' + sessionId + ': ' + json(frame.decks))
  return round
}
/** The frame card with `cardId` (asserts it is listed). */
export function frameCardOf(frame, cardId, label = 'card') {
  const card = frame.cards.find((item) => item.cardId === cardId)
  assert.ok(card, label + ' listed in the real frame: ' + json(frame.cards.map((item) => item.cardId)))
  return card
}
/** Sorted cardIds of the UI model's entries for `viewer`. */
export const entryCardIds = (frame, viewer) => uiModel().entriesOf(frame, viewer).map((entry) => entry.card.cardId).sort()
/** Copy records of a session's durable log (C05 record events). */
export const copyRecordsOf = (log) => log.filter((event) => event.type === PS1.copy.event).map((event) => event.data)
/** Native silent-copy user messages in a session's durable log. */
export const nativeCopiesOf = (log) => log.filter((event) => event.type === 'user/message' && event.data?.source?.kind === PS1.copy.source)
