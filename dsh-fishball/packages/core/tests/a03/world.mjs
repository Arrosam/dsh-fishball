/**
 * A03 world ops (child side of ../a03-task-local-check.test.mjs), composed from existing worlds, nothing new where
 * one exists: the T06 world (../t06/world.mjs: the S04 board create of a task Session with its stand-in port and first
 * turn, plus `t06Direct`, a step-less tools.execute on a live Agent) and the F04 world (../manager/scoped-tools-world.mjs:
 * probe tools mounted in the Host scope or one Agent's scope, and `exercise`, a model step plus a step-less batch).
 * A03 adds reads of public surfaces only: DSH's sandbox policy for a Session (ctx.sandboxPolicy.resolve and its
 * `sandbox/mode` log events), the shell executor's deployment mode, which names an Agent's scope resolves, and one
 * model-driven tool call traced in the Session's own log (the assistant message's call id → its tool/result).
 */
import fs from 'node:fs'
import os from 'node:os'
import { ops as t06Ops } from '../t06/world.mjs'
import { ops as scopedOps } from '../manager/scoped-tools-world.mjs'
import { A03 } from './names.mjs'
export { prepare, ready } from '../t06/world.mjs'

const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : String(content ?? ''))
const real = (dir) => (typeof dir === 'string' && fs.existsSync(dir) ? fs.realpathSync(dir) : null)

export function ops(input) {
  const { ctx, world, model } = input
  const policy = () => ctx.get(A03.services.policy)
  return {
    ...scopedOps(input),
    ...t06Ops(input),
    /** The deployment: the sandbox policy's default mode and the mounted shell executor's (a confining one has one). */
    a03Deployment: () => ({
      defaultMode: policy()?.defaultMode ?? null,
      shell: ctx.get(A03.services.shell) !== undefined, shellMode: ctx.get(A03.services.shell)?.sandboxMode ?? null,
      /** DSH's filesystem service (ctx.fs) the file tools write through: a confining one reports its sandboxMode. */
      fs: ctx.get(A03.services.fs) !== undefined, fsMode: ctx.get(A03.services.fs)?.sandboxMode ?? null,
    }),
    /**
     * The platform temp areas DSH's workspace-write grants besides the workspace (dsh-sandbox: canonical /tmp and this
     * process's os.tmpdir(); dsh-sandbox-local Seatbelt/bwrap the same): a folder inside one cannot show the boundary.
     */
    a03TempAreas: () => [...new Set(A03.tempAreas.map((dir) => (dir === null ? os.tmpdir() : dir)).filter((dir) => fs.existsSync(dir)).map((dir) => fs.realpathSync(dir)))],
    /** The policy DSH resolves for one Session, its own override, its `sandbox/mode` events, and its working directory. */
    async a03Policy({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      const resolved = policy().resolve({ session: agent.session })
      const events = (await world.logEvents(sessionId)).filter((e) => e.type === A03.event.sandboxMode).map((e) => e.data?.mode ?? null)
      const cwd = agent.session.header?.cwd ?? null
      return { mode: resolved.mode, workspaceRoot: resolved.workspaceRoot, realRoot: real(resolved.workspaceRoot), cwd, realCwd: real(cwd), override: policy().overrideOf(agent.session) ?? null, modeEvents: events, additionalWritableRoots: resolved.additionalWritableRoots ?? [] }
    },
    /** Per name: whether the Agent's scope resolves it (registry get) and how often its getAll lists it. */
    async a03Resolve({ sessionId, names }) {
      const agent = await world.agentOf(sessionId)
      const all = agent.ctx.tools.getAll(agent).map((t) => t.name)
      return Object.fromEntries(names.map((name) => [name, { get: agent.ctx.tools.get(name, agent) !== undefined, listed: all.filter((n) => n === name).length }]))
    },
    /**
     * The model calls `tool` once (call id `id`) in one turn of `sessionId`. Answers whether the turn's first request
     * declared it, the tool-role message the next request carried, and the Session log's trace of that id: the
     * assistant message holding the call and every tool/result for it.
     */
    async a03Call({ sessionId, tool, args, id }) {
      const from = model.requests.length
      await world.turn(sessionId, [[{ tool, args, id }]])
      const requests = model.requests.slice(from).filter((r) => r.sessionId === sessionId)
      const step = requests[1]?.last.filter((m) => m.role === A03.toolRole).at(-1) ?? null
      const events = await world.logEvents(sessionId)
      const calls = events.filter((e) => e.type === A03.event.assistant).flatMap((e) => (e.data?.message?.content ?? [])
        .filter((b) => b?.type === A03.event.toolCall && b.id === id).map((b) => ({ seq: e.seq, name: b.name, arguments: b.arguments })))
      const results = events.filter((e) => e.type === A03.event.toolResult && e.data?.message?.toolCallId === id)
        .map((e) => ({ seq: e.seq, isError: Boolean(e.data.message.isError), text: textOf(e.data.message.content) }))
      return {
        declared: requests[0]?.tools.map((t) => t.name).filter((n) => n === tool).length ?? 0,
        step: step === null ? null : { text: step.text, isError: Boolean(step.isError) },
        trace: { sessionId, calls, results },
      }
    },
  }
}
