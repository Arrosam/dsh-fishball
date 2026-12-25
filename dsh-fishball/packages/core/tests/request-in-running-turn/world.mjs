/**
 * Running-turn world ops (child side of ../request-in-running-turn.test.mjs), on top of the PS1-WORKER world
 * (../project/ps1-worker/world.mjs): a gated tool the scripted model calls, so one real DSH turn spans steps the case
 * paces, and where in the session log's turns a wake was admitted. Harness only.
 */
import { importRuntime } from 'fishball-test-helpers/runtime'
import { WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
import { ops as ps1wOps } from '../project/ps1-worker/world.mjs'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { W03_WORLD } from '../w03/names.mjs'
import { RUNNING } from './names.mjs'
export { prepare, ready } from '../project/ps1-worker/world.mjs'

/** What the cases follow: connector events and the owner's card answers, not the notices that name the same card or request. */
const FOLLOWED = Object.freeze([WAKE_ORIGIN.connector, WAKE_ORIGIN.cardAnswer])

export function ops(input) {
  const { ctx, world } = input
  /** sessionId → {entered: calls so far, gate: the waiting call's resolver or null}. */
  const slow = new Map()
  return {
    ...ps1wOps(input),
    /** Gives the session's Agent the slow tool: each call waits until rtRelease; a Stop aborts it, as it kills a `sleep`. */
    async rtSlowTool({ sessionId }) {
      const { defineTool } = await importRuntime(CORE_WORLD.tools)
      const state = { entered: 0, gate: null }
      slow.set(sessionId, state)
      ctx.agents.get(sessionId).ctx.tools.register(defineTool({
        name: RUNNING.tool, description: 'fbtest: waits', parameters: {},
        output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
        execute: (_args, { signal }) => new Promise((resolve, reject) => {
          state.entered += 1
          state.gate = () => { state.gate = null; resolve(RUNNING.waited) }
          signal.addEventListener('abort', () => { state.gate = null; reject(signal.reason) }, { once: true })
        }),
      }))
      return true
    },
    rtSlow: ({ sessionId }) => { const { entered, gate } = slow.get(sessionId); return { entered, waiting: gate !== null } },
    rtRelease: ({ sessionId }) => { const { gate } = slow.get(sessionId); gate?.(); return gate !== null },
    /**
     * The session's turns so far ({started, ended}) and every admitted connector event or card answer that names `needle`, each with the
     * turns started and ended when it was admitted.
     */
    async rtAdmissions({ sessionId, needle }) {
      const turns = { started: 0, ended: 0 }
      const items = []
      for (const { type, data } of await world.logEvents(sessionId)) {
        if (type === W03_WORLD.turnStart) turns.started += 1
        if (type === W03_WORLD.turnEnd) turns.ended += 1
        if (type !== W03_WORLD.userMessage) continue
        const content = data.content ?? []
        for (const { key, origin, ref, blocks } of decodeWakeSource(data)) {
          if (FOLLOWED.includes(origin) && JSON.stringify([key, ref, blocks ? content.slice(...blocks) : content]).includes(needle)) items.push({ ...turns })
        }
      }
      return { turns, items }
    },
  }
}
