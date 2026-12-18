/**
 * C03a world (清空不撤卡): core's question cards composed the way main/index.js composes them, over the in-process DSH of
 * ../manager/inproc.mjs with core's REAL manager session, manager service (its private owner reset `clearSession()`, S06),
 * wake queue, driver and recipients (Q03/Q04 lanes and standing), the question-card store (createQuestionCards over
 * openQuestionCards' table), the S02 task-tool guard (createTaskTools) and the owner routes (registerAskRoutes, frame as
 * main/index.js builds it). Real DSH: agents, Sessions, JSONL persistence, tools, the agent loop. Task Sessions A and B
 * are ordinary DSH Sessions made through DSH's own `agents.create`, prepared and published on their own lanes as their
 * role setup and publication do (recipients.prepareTask / publishTask), with Fishball's guarded task card tools in their
 * own scope.
 *
 * Fakes, and only these (prerequisite state, never the behaviour under test): the model adapter (inproc), dsh-workspace's
 * registry (../manager/clear-session.mjs fakeRegistry, so the clear can archive the old main), and the board's task port
 * (taskSessionIdFor / taskIdForSession / taskStanding binding A -> SA, B -> SB, generation 1, open).
 *
 * Why not the booted DSH world (../support/core-world.mjs): there the private reset lives inside core's main row and no
 * public surface reaches it (fishballInstance.manager.clearSession() always rejects), so a clear cannot be driven there.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_REFUSAL, decodeWakeSource } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { INPROC, eventually } from '../manager/inproc.mjs'
import { activated, clearWorld } from '../manager/clear-session.mjs'
import { queuePorts } from '../support/queue-ports.mjs'
import { C03A } from './names.mjs'

const load = (...parts) => importBound(path.resolve(import.meta.dirname, '..', '..', 'src', ...parts))
const { MAIN_TARGET, taskTarget, wakeRefusal } = await load('wake-queue', 'store.js')
const { createWakeRecipients } = await load('wake-queue', 'recipients.js')
const { createQuestionCards, openQuestionCards } = await load('asks', 'questions.js')
const { createWaitingRows } = await load('asks', 'waiting.js')
const { registerAskRoutes } = await load('asks', 'routes.js')
const { createTaskTools } = await load('task-tools.js')

const SILENT = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} })
export const json = (value) => JSON.stringify(value)
const clone = (value) => (value === undefined ? undefined : JSON.parse(json(value)))
const parse = (text) => { try { return JSON.parse(text) } catch { return undefined } }
const CARD_ORIGINS = new Set(Object.values(C03A.origin))

/** The board's task port (fixture): one binding per task, read on every call. */
function boardPort(bindings) {
  const tasks = new Map(Object.entries(bindings))
  return {
    taskSessionIdFor: (taskId) => tasks.get(taskId) ?? null,
    taskIdForSession(sessionId) { for (const [taskId, owner] of tasks) if (owner === sessionId) return taskId; return null },
    taskStanding: (taskId) => (tasks.has(taskId) ? { taskSessionId: tasks.get(taskId), generation: C03A.generation, open: true } : null),
  }
}

/**
 * The wake ports main/index.js composes (inproc's `wake` option): queue and driver (the driver's activation and Q04
 * standing through the recipients), the recipients over the board port, and the question cards with C02's task entry
 * (`enqueueForTask` refuses unless the task's binding still names the issuing Session, as main/index.js does), their
 * wake sources registered before the driver starts.
 */
function composeWake(holder) {
  return async (ports, manager) => {
    const lanes = {}
    const base = await queuePorts({ ...ports, activate: (target) => lanes.recipients.activate(target), standing: (target) => lanes.recipients.standing(target) })
    const recipients = createWakeRecipients({ driver: base.driver, queue: base.queue, port: () => holder.port, activateMain: ports.activate, logger: SILENT })
    lanes.recipients = recipients
    const opened = await openQuestionCards(ports.ctx, ports.storage)
    const taskTools = createTaskTools({ port: () => holder.port })
    const waiting = createWaitingRows({ watchRows: () => () => {} })
    const agents = () => ports.ctx.get(INPROC.services.agents)
    const questions = createQuestionCards({
      table: opened.table, queue: base.queue, logger: SILENT, waiting: () => waiting,
      ownsSession: (id) => manager().ownsSession(id), managerSessionId: () => manager().sessionId(),
      taskOf: taskTools.taskOf,
      // Mirrors main/index.js: createQuestionCards' `enqueueForTask` option (the binding must still name the issuer).
      async enqueueForTask(taskId, events, sessionId) {
        if (recipients.targetOfTask(taskId).sessionId !== sessionId) throw wakeRefusal(WAKE_REFUSAL.unavailable)
        return recipients.enqueueForTask(taskId, events)
      },
      resolveAgent: (id) => manager().resolveAgent(id, () => agents()?.get(id)),
      imageDirectory: path.join(ports.ctx.get(INPROC.services.profileContext).home, C03A.dirs.images),
    })
    for (const source of questions.wakeSources) base.driver.registerSource(source)
    return {
      ...base, recipients, questions, taskTools, table: opened.table,
      async close() { base.driver.close(); await questions.close(); await base.close(); await opened.close() },
    }
  }
}

/** One call of `name` by `agent` through its own tool scope (DSH's batch executor, as a model step runs it). */
async function callTool(agent, name, args) {
  const batch = await agent.ctx.tools.execute({ agent, signal: new AbortController().signal, calls: [{ type: C03A.dsh.toolCall, id: randomUUID(), name, arguments: json(args) }] })
  const { result } = batch.results[0]
  const text = result.content.filter((b) => b.type === C03A.dsh.text).map((b) => b.text).join('')
  return { isError: Boolean(result.isError), text, value: parse(text) }
}

/** One SSE event's frame (its `data:` line), or undefined. */
function frameOfEvent(text) {
  const line = text.split(C03A.sse.line).find((l) => l.startsWith(C03A.sse.data))
  return line === undefined ? undefined : JSON.parse(line.slice(C03A.sse.data.length).trim())
}

/**
 * Reads an SSE response in the background: `frames` grows with every frame the route sends, in order (what an open page
 * receives); `stop()` cancels the stream and waits for the reader.
 */
function streamFrames(response) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const frames = []
  let buffer = ''
  const reading = (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      for (let end = buffer.indexOf(C03A.sse.end); end >= 0; end = buffer.indexOf(C03A.sse.end)) {
        const frame = frameOfEvent(buffer.slice(0, end))
        buffer = buffer.slice(end + C03A.sse.end.length)
        if (frame !== undefined) frames.push(frame)
      }
    }
  })()
  return { frames, async stop() { await reader.cancel().catch(() => {}); await reading.catch(() => {}) } }
}

/**
 * One case's world: main activated (M1), task Sessions A and B live, published and bound on the board. Answers `w`:
 * - `oldMain` / `oldId`: main's Agent and id before any clear; `clear()`: the private owner reset (S06), its new id;
 * - `ask(label, questions)`: a card filed by main ('M') or task A/B through its own ask_user tool; answers the cardId;
 * - `reload()`: the frame a (re)opened page reads first, over the events route; `watch()`: every frame an open page
 *   receives from now on (`{frames, stop}`); `post(route, body)`: an owner POST;
 * - `onManagerChange(fn)`: hears main's id change (core's manager session `onChange`, the frame's own trigger);
 * - `listed(cardId)`, `record(cardId)`: the owner's view of a card and its durable table record;
 * - `pending(who)`: the pending (held included) records of a lane ('M' = main's lane, 'A', 'B');
 * - `cardItems(agent)`: card-answer / deck-close items each admitted user message of `agent`'s Session carried;
 * - `turnStarts(agent)`: how many turns `agent`'s Session started.
 */
export async function openWorld(t) {
  const holder = { port: boardPort({ [C03A.task.A]: C03A.session.A, [C03A.task.B]: C03A.session.B }) }
  const { w, fake } = await clearWorld(t, {}, { service: true, wake: composeWake(holder) })
  const { questions, recipients, taskTools, table, queue } = w.wake
  // Main's card tool in main's role setup, as main/index.js registers it (so a clear's new main gets its own too).
  const offSetup = w.service.coreSetup.registerSetup(C03A.setupId, (agentCtx, live) => { agentCtx.tools.register(questions.toolFor(live.id)) })
  w.defer(() => offSetup?.())
  const { old: oldMain, oldId } = await activated(w)
  // Task Sessions: ordinary DSH Sessions, prepared and published on their own lanes, Fishball's guarded card tools in scope.
  const agentService = w.ctx.get(INPROC.services.agents)
  const cwd = path.join(w.root, C03A.dirs.tasks)
  fs.mkdirSync(cwd, { recursive: true })
  const tasks = {}
  for (const label of Object.keys(C03A.session)) {
    const handle = await agentService.create({ sessionId: C03A.session[label], meta: { cwd }, agentOptions: { provider: INPROC.provider, model: INPROC.models.dshDefault } })
    w.defer(() => handle.dispose())
    recipients.prepareTask(handle.agent.ctx, handle.agent)
    recipients.publishTask(handle.agent)
    for (const definition of questions.taskToolDefinitions()) taskTools.register(handle.agent.ctx.tools, definition)
    tasks[label] = handle.agent
  }

  // Mirrors main/index.js: the asks `frame` and its `onChange` (card changes and the manager session's id changes).
  const frame = () => ({ managerSessionId: w.manager.sessionId() ?? null, ...questions.deck(), cards: questions.list() })
  const onChange = (fn) => { const offCards = questions.onChange(fn); const offManager = w.manager.onChange(() => fn()); return () => { offCards(); offManager() } }
  const routes = new Map()
  const routeCtx = { connection: { fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } } } }
  const disposeRoutes = registerAskRoutes(routeCtx, { service: questions, frame, onChange })
  w.defer(async () => { await disposeRoutes?.() })
  const request = (route, init) => routes.get(route).fetch(new Request(C03A.route.origin + route, init))

  const out = {
    w, fake, oldMain, oldId, tasks, questions, queue,
    /** The Agent a label names now: 'M' is main's current Agent. */
    agent: async (label) => (label === 'M' ? w.manager.activate() : tasks[label]),
    async clear() { return w.service.clearSession() },
    async ask(label, list) {
      const agent = await out.agent(label)
      const args = label === 'M' ? { questions: clone(list) } : { [C03A.argument]: C03A.task[label], questions: clone(list) }
      const result = await callTool(agent, C03A.tools.ask, args)
      assert.equal(result.isError, false, 'harness: ' + label + ' filed no card: ' + result.text)
      assert.equal(typeof result.value?.cardId, 'string', 'harness: ' + label + ' filed no card: ' + result.text)
      return result.value.cardId
    },
    frame,
    async watch() { return streamFrames(await request(C03A.route.events, { method: C03A.route.get })) },
    async reload() {
      const stream = await out.watch()
      try {
        assert.ok(await eventually(() => stream.frames.length > 0), 'harness: no SSE frame on the events route')
        return stream.frames[0]
      } finally { await stream.stop() }
    },
    onManagerChange: (fn) => w.manager.onChange(fn),
    async post(route, body) {
      const response = await request(route, { method: C03A.route.post, body: json(body), headers: { 'content-type': C03A.route.json } })
      return { status: response.status, json: parse(await response.text()) }
    },
    listed: (cardId) => clone(questions.list()).find((card) => card.cardId === cardId) ?? null,
    record: (cardId) => clone([...table.entries()].find(([key]) => key === cardId)?.[1]),
    pending: (label) => clone(queue.forTarget(label === 'M' ? MAIN_TARGET : taskTarget(C03A.session[label])).pending()),
    cardItems(agent) {
      return agent.session.snapshotEvents().filter((e) => e.type === C03A.dsh.userMessage)
        .map((e) => decodeWakeSource(e.data).filter((item) => CARD_ORIGINS.has(item.origin)).map((item) => ({ origin: item.origin, ref: clone(item.ref) })))
        .filter((items) => items.length > 0)
    },
    /** Admitted user messages of `agent`'s Session whose content carries `marker`. */
    admissions: (agent, marker) => agent.session.snapshotEvents().filter((e) => e.type === C03A.dsh.userMessage && json(e.data?.content).includes(marker)).length,
    turnStarts: (agent) => agent.session.snapshotEvents().filter((e) => e.type === C03A.dsh.turnStart).length,
    /** Harness waits: until `predicate` holds, or the quiet window that shows nothing (more) arrived. */
    eventually,
    quiet: () => sleep(C03A.wait.quietMs),
  }
  return out
}
