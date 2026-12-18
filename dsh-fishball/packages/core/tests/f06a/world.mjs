/**
 * F06a world ops (child side of ../f06a-native-schedule-system.test.mjs): a booted DSH with core and DSH's REAL
 * scheduler (ctx.schedule, its own timer and delivery), on top of core's world ops (../support/core-world-ext.mjs) and
 * the dsh-world base ops (startTurn with holdAt / held / release, requests, logEvents). Every op only reads public
 * surfaces or plays a role the requirement allows to be pre-seeded; nothing here delivers, injects or stubs a schedule:
 * - `setup`: main (core's ensure) and task Sessions made the S03/S04 way: `fishballInstance.taskSessions.create({taskId,
 *   brief})` from a loader row named fishball-taskboard (the board producer), bound through a stand-in board port
 *   (bindTaskSession, the T03 lookups and Q04's taskStanding: generation 1, open) registered with
 *   `fishballInstance.taskPort.register`; waits until each brief's first turn ended and the Agent is idle.
 * - `ownCreate`: the session's own `own_schedule_create` call on DSH's step-less native tool entry
 *   (`agent.ctx.tools.execute` with the session's own Agent), so the schedule's text never enters model history and a
 *   model request carrying the marker can only be the delivery itself.
 * - `observe`: per Session (never activating one): live, status, inbox.nextTurn / inbox.nextStep, request count.
 * - `timeline`: a Session's durable log reduced to user messages and turn boundaries, each flagged per marker.
 * - `queueState`: core's durable wake queue snapshot, read from its storage file, and whether its text holds a marker.
 * - `scheduleView`: DSH's own record of a schedule (target, status, scheduledAt, lastDelivery).
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { F06A } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const D = F06A.dsh
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : String(content ?? ''))
const parse = (text) => { try { return JSON.parse(text) } catch { return null } }
const messageView = (m) => ({ id: m.id ?? null, role: m.role ?? null, source: m.source ?? null, text: textOf(m.content) })

export function ops(input) {
  const { ctx, world, model } = input
  const base = coreOps(input)
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = { board: null, bindings: new Map(), port: false, handles: new Map() }

  /** The stand-in board: binds what core asks it to and answers T03's lookups and Q04's standing from that table. */
  function ensurePort() {
    if (state.port) return
    const { bindings } = state
    instance().taskPort.register({
      async check() { return { ok: true } },
      async bindTaskSession({ taskId, taskSessionId }) { bindings.set(taskId, taskSessionId); return { ok: true, revision: bindings.size } },
      taskSessionIdFor: (taskId) => bindings.get(taskId) ?? null,
      taskIdForSession(sessionId) { for (const [taskId, owner] of bindings) if (owner === sessionId) return taskId; return null },
      taskStanding: (taskId) => (bindings.has(taskId) ? { taskSessionId: bindings.get(taskId), generation: F06A.generation, open: true } : null),
    })
    state.port = true
  }

  async function createTask(taskId) {
    state.board ??= loadCaller(await rootContext(ctx), F06A.board)
    const { instance: board } = await state.board
    const { sessionId, handle } = await board.taskSessions.create({ taskId, brief: F06A.brief(taskId) })
    state.handles.set(sessionId, handle)
    const ended = await until(async () => (await world.logEvents(sessionId)).some((e) => e.type === D.turnEnd), F06A.budget.turnMs, F06A.budget.pollMs)
    if (!ended) throw new Error('the brief turn of ' + sessionId + ' did not end')
    await world.whenIdle(handle.agent)
    return sessionId
  }

  function observeOne(sessionId) {
    const agent = ctx.agents.get(sessionId)
    const requests = model.requests.filter((r) => r.sessionId === sessionId).length
    if (!agent) return { sessionId, live: false, status: null, nextTurn: [], nextStep: [], requests }
    return {
      sessionId, live: true, status: agent.status, requests,
      nextTurn: (agent.inbox?.nextTurn ?? []).map(messageView), nextStep: (agent.inbox?.nextStep ?? []).map(messageView),
    }
  }

  async function queueFiles() {
    const home = ctx.profileContext.home
    const files = await Array.fromAsync(fs.promises.glob(F06A.queueGlob, { cwd: home }))
    return files.map((file) => fs.readFileSync(path.join(home, file), D.encoding))
  }

  return {
    ...base,
    /** Main's id and one task Session per id in `taskIds` (created one after another, each idle after its brief). */
    async setup({ taskIds }) {
      const { id: mainId } = await base.ensure()
      ensurePort()
      const tasks = {}
      for (const taskId of taskIds) tasks[taskId] = await createTask(taskId)
      return { mainId, tasks, bindings: Object.fromEntries(state.bindings) }
    },
    /** One own_schedule_create call by `sessionId`'s own Agent on DSH's native tool entry. */
    async ownCreate({ sessionId, args }) {
      const agent = await world.agentOf(sessionId)
      const batch = await agent.ctx.tools.execute({
        agent, signal: new AbortController().signal,
        calls: [{ type: D.callType, id: randomUUID(), name: F06A.createTool, arguments: JSON.stringify(args) }],
      })
      const [{ result }] = batch.results
      const text = textOf(result.content)
      return { isError: Boolean(result.isError), text, info: result.error?.info ?? null, value: parse(text) }
    },
    observe: ({ sessionIds }) => sessionIds.map(observeOne),
    /** `sessionId`'s durable user messages and turn boundaries in log order, `marks` flagged on each message. */
    async timeline({ sessionId, marks = [] }) {
      const events = await world.logEvents(sessionId)
      return events.flatMap((e, index) => {
        if (e.type === D.turnStart || e.type === D.turnEnd) return [{ index, type: e.type }]
        if (e.type !== D.userMessage) return []
        const text = textOf(e.data?.content)
        return [{ index, type: e.type, id: e.data?.id ?? null, source: e.data?.source ?? null, marks: marks.filter((m) => text.includes(m)) }]
      })
    },
    /** Whether `sessionId`'s whole durable log text holds any of `marks` (each answered separately). */
    async logHolds({ sessionId, marks }) {
      const text = JSON.stringify(await world.logEvents(sessionId))
      return Object.fromEntries(marks.map((m) => [m, text.includes(m)]))
    },
    async queueState({ marks = [] } = {}) {
      const texts = await queueFiles()
      const joined = texts.join('\n')
      const snapshot = texts.length ? parse(texts[0]) : null
      const s = snapshot?.global ?? null
      return {
        files: texts.length,
        state: s && { nextSeq: s.nextSeq, pending: s.pending, settled: s.settled, terminal: s.terminal, awaitingRequests: s.awaitingRequests },
        holds: Object.fromEntries(marks.map((m) => [m, joined.includes(m)])),
      }
    },
    async scheduleView({ id }) { return ctx.get(F06A.scheduleService).view({ id }) },
  }
}
