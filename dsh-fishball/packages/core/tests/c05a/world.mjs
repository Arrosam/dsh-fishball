/**
 * C05a world ops (child side of ../c05a-copy-ownership-system.test.mjs, booted DSH with core): C05's ops
 * (../c05/world.mjs: C01/C02 task Sessions, task cards by path, owner HTTP routes, scripted model, durable
 * log observers) plus:
 * - a loader shim (./wrappers/service.mjs) redirecting only main row's import of the manager service so this
 *   world can invoke the real private owner reset (`c05aClear`);
 * - `c05aMain`: a Session's durable turn starts, step starts, model requests, live Agent, archived flag,
 *   Agent create/resume/resolve attempts and inbox; `c05aQueryStored`: manager.answerCopies over a stored
 *   log read through DSH's persistence with no Agent opened; `c05aTaskAdmissions`: admitted user messages
 *   of a task Session carrying a marker;
 * - a host-boundary timing seam over DSH's public sessionPersistence service: `c05aHoldWrite` pauses the
 *   next non-read `open(sessionId, access)` of one Session's stored log before the real open runs, so a case
 *   can keep a copy's durable log write pending after the send commit and after Clear, or kill the process
 *   while it is still missing; `c05aWriteHeld`/`c05aReleaseWrite` observe and release it. No Fishball
 *   implementation module (gate, answer copies, questions, main) is wrapped or replaced.
 * Nothing here writes a copy record, native message or model input.
 */
import path from 'node:path'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { C05A } from './names.mjs'
import { ops as c05Ops } from '../c05/world.mjs'

const SERVICE_WRAPPER = path.join(import.meta.dirname, 'wrappers', 'service.mjs')
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (String(context.parentURL ?? '').endsWith('/src/main/index.js') && specifier === '../manager/service.js') return { url: pathToFileURL(SERVICE_WRAPPER).href, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})

export { prepare, ready } from '../support/core-world-ext.mjs'
const D = C05A.base.dsh
const thrown = (error) => ({ thrown: String(error?.message ?? error) })

export function ops(input) {
  const { ctx, world, model } = input
  const base = c05Ops(input)
  const instance = () => ctx.get('fishballInstance')
  const liveIds = new Set()
  const agentCalls = { create: [], resume: [], resolve: [] }
  // Record every DSH Agent create/resume/resolve call this process makes (to show an archived main is never woken).
  {
    const agents = ctx.get('agents')
    for (const op of ['create', 'resume']) {
      if (typeof agents?.[op] === 'function') {
        const original = agents[op].bind(agents)
        agents[op] = (o, ...rest) => { agentCalls[op].push(o?.sessionId ?? o?.resumeSessionId ?? null); return original(o, ...rest) }
      }
    }
    const controller = ctx.sessionController
    if (typeof controller?.resolveAgent === 'function') {
      const original = controller.resolveAgent.bind(controller)
      controller.resolveAgent = (id, ...rest) => { agentCalls.resolve.push(id ?? null); return original(id, ...rest) }
    }
  }
  for (const a of ctx.agents.list()) liveIds.add(a.id ?? a.session?.id)
  // Host-boundary timing seam (DSH sessionPersistence.open): hold the next non-read open of one stored log.
  const writeHold = { target: null, triggered: false, release: null }
  {
    const persistence = ctx.get('sessionPersistence')
    if (persistence && typeof persistence.open === 'function' && !persistence.__fbtestC05aPatched) {
      const original = persistence.open.bind(persistence)
      persistence.open = async (id, access, ...rest) => {
        if (writeHold.target !== null && id === writeHold.target && access !== 'read' && !writeHold.triggered) {
          writeHold.triggered = true
          await new Promise((resolve) => { writeHold.release = resolve })
        }
        return original(id, access, ...rest)
      }
      persistence.__fbtestC05aPatched = true
    }
  }
  return {
    ...base,
    /** Real S06 owner Clear through the manager row's private reset; answers the new main id and old id. */
    async c05aClear() {
      const service = globalThis[Symbol.for(C05A.symbols.service)]
      if (!service) return { ok: false, error: 'C05a clear seam missed: the test loader shim (wrappers/service.mjs) did not capture the manager service created by main row (is the main row import changed or the shim not loaded?)' }
      if (typeof service.clearSession !== 'function') return { ok: false, error: 'C05a clear seam broken: the captured manager service exposes no clearSession (available keys: ' + Object.keys(service).join(', ') + ')' }
      const oldId = service.manager?.sessionId?.() ?? null
      try { const id = await service.clearSession(); return { ok: true, oldId, id } } catch (error) { return { ok: false, oldId, error: String(error?.message ?? error), name: error?.name ?? null, code: error?.code ?? null } }
    },
    /** Arms the host-boundary write hold for sessionId (its next non-read stored-log open pauses before the real open). */
    c05aHoldWrite({ sessionId }) { writeHold.target = sessionId; writeHold.triggered = false; writeHold.release = null; return true },
    c05aWriteHeld() { return writeHold.triggered },
    c05aReleaseWrite() { writeHold.target = null; if (writeHold.release) { const r = writeHold.release; writeHold.release = null; r() } return true },
    /** Whether an Agent for sessionId is live now (reads the registry only; opens nothing). */
    c05aLive({ sessionId }) { return Boolean(ctx.agents.get(sessionId)) },
    /** A main Session's state read from the durable log / DSH registry without opening an Agent. */
    async c05aMain({ sessionId }) {
      const log = await world.logEvents(sessionId)
      const agent = ctx.agents.get(sessionId) ?? null
      if (agent) liveIds.add(sessionId)
      const registry = ctx.get('workspaceRegistry')
      return {
        id: sessionId,
        live: Boolean(agent), status: agent?.status ?? null, everLive: liveIds.has(sessionId),
        archived: Boolean(registry?.archivedSessionIds?.includes?.(sessionId)),
        agentCalls: { create: agentCalls.create.filter((id) => id === sessionId).length, resume: agentCalls.resume.filter((id) => id === sessionId).length, resolve: agentCalls.resolve.filter((id) => id === sessionId).length },
        turns: log.filter((e) => e.type === D.turnStart).map((e) => ({ seq: e.seq, turn: e.data?.turn ?? null })),
        stepStarts: log.filter((e) => e.type === 'step/start').length,
        stepEvents: log.filter((e) => /^step(\/|$)|^turn\/step/.test(String(e.type))).length,
        requests: model.requests.filter((r) => r.sessionId === sessionId).length,
        eventCount: log.length, lastSeq: log.at(-1)?.seq ?? 0,
        nextTurn: (agent?.inbox?.nextTurn ?? []).map((m) => ({ id: m?.id ?? null, role: m?.role ?? null, source: m?.source ?? null, text: Array.isArray(m?.content) ? m.content.map((b) => b?.text ?? '').join('\n') : String(m?.content ?? '') })),
        nextStep: (agent?.inbox?.nextStep ?? []).map((m) => ({ id: m?.id ?? null, role: m?.role ?? null, source: m?.source ?? null, text: Array.isArray(m?.content) ? m.content.map((b) => b?.text ?? '').join('\n') : String(m?.content ?? '') })),
      }
    },
    /** manager.answerCopies over the stored log of `sessionId` (no Agent opened; session-shaped reader). */
    async c05aQueryStored({ sessionId }) {
      const log = await world.logEvents(sessionId)
      const sessionLike = { id: sessionId, inheritedEventCount: 0, async readEvents() { return log } }
      try { return { value: await instance().manager.answerCopies(sessionLike) } } catch (error) { return thrown(error) }
    },
    /** Admitted user messages of a LIVE task Session carrying `marker`, read from its in-memory snapshot (no flush/open; safe while a stored-log write is held). */
    async c05aTaskAdmissionsLive({ sessionId, marker }) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) return { live: false, items: [] }
      const log = agent.session.snapshotEvents()
      const items = log.filter((e) => e.type === D.userMessage && JSON.stringify(e.data?.content ?? '').includes(marker)).map((e) => ({ seq: e.seq, kind: e.data?.source?.kind ?? null, text: (e.data?.content ?? []).map((b) => b?.text ?? '').join('\n') }))
      return { live: true, items }
    },
    /** Admitted user messages of `sessionId` whose content JSON carries `marker`, read from the durable log. */
    async c05aTaskAdmissions({ sessionId, marker }) {
      const log = await world.logEvents(sessionId)
      return log.filter((e) => e.type === D.userMessage && JSON.stringify(e.data?.content ?? '').includes(marker)).map((e) => ({ seq: e.seq, kind: e.data?.source?.kind ?? null, text: (e.data?.content ?? []).map((b) => b?.text ?? '').join('\n') }))
    },
  }
}