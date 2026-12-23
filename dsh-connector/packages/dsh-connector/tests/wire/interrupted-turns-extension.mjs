/**
 * Worker side of ./interrupted-turns-cases.mjs, on the running-subagents extension's ops: a held model answer here ends with DSH's
 * abort, as a real model's stream does (DSH then records how the turn ended), unless it is held as `deaf` (a step that does not
 * listen; DSH exits without an end of the turn). Drives DSH's own agents and rows only, never a connector part.
 */
import { randomUUID } from 'node:crypto'
import { FakeAdapter } from 'dsh-connector-test-helpers/dsh/fake-llm'
import { ops as subagentOps } from './running-subagents-extension.mjs'

export function ops(input) {
  const { ctx, model, agentOf } = input
  /** Sessions whose next answer waits: {deaf, held, release}. */
  const gates = new Map()
  const { stream } = FakeAdapter.prototype
  FakeAdapter.prototype.stream = async function* (options) {
    const gate = options.purpose ? undefined : gates.get(options.sessionId)
    if (gate && !gate.held) {
      gate.held = true
      await new Promise((resolve, reject) => {
        gate.release = resolve
        if (!gate.deaf) options.signal?.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      })
    }
    yield* stream.call(this, options)
  }
  /** DSH's handle of each session it makes or opens: disposing it closes that session's agent alone. */
  const handles = new Map()
  for (const method of ['create', 'resume']) {
    const original = ctx.agents[method]
    ctx.agents[method] = async function (...args) {
      const handle = await original.apply(this, args)
      if (handle?.agent) handles.set(handle.agent.id, handle)
      return handle
    }
  }
  return {
    ...subagentOps(input),
    gate({ sessionId, deaf = false }) { gates.set(sessionId, { deaf, held: false }); return true },
    gated: ({ sessionId }) => gates.get(sessionId)?.held === true,
    ungate({ sessionId }) { gates.get(sessionId)?.release?.(); gates.delete(sessionId); return true },
    failNext({ sessionId, code }) { model.queue(sessionId, [{ fail: code }]); return true },
    /** The owner's own words start a turn of the session; not waited for. */
    async ownerSays({ sessionId, text }) {
      await agentOf(sessionId)
      await ctx.sessionController.prompt({ sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text }] }, new AbortController().signal)
      return true
    },
    /** The owner's Stop of a running turn. */
    userStop({ sessionId }) { ctx.agents.get(sessionId).cancel({ kind: 'user' }); return true },
    /** DSH closes that session's agent while it runs on itself. */
    async closeAgent({ sessionId }) { await handles.get(sessionId).dispose(); return ctx.agents.get(sessionId) === undefined },
    /** Only this row's plugin is unloaded and applied again. */
    async reloadRow({ id }) { await [...ctx.loader.entries()].find((entry) => entry.options?.id === id).fiber.restart(); return true },
  }
}
