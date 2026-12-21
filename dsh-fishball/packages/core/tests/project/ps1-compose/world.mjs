/**
 * PS1 native-open compose world, child side (loaded in the booted DSH as the dsh-world extension). Core's own world
 * ops (../../support/core-world-ext.mjs) plus:
 * - pscOpen: open a session through DSH's own session controller: `create` (a named id and preset, as the Remote
 *   session.create does) or `resolveAgent` (as opening or resuming it in the GUI does, the path DSH reopens a session
 *   through after a restart). Never ctx.agents.resume from the harness.
 * - pscSurface: the live Agent's tool names (DSH's tool registry) and its assembled system prompt (DSH's prompt
 *   service), and whether it is still the very Agent the first open returned (no reopen).
 * - pscRegisterPort / pscWithdrawPort: a board stand-in registered through fishballInstance.taskPort.register: preset
 *   board state only (the Project <-> Session bindings the case chooses, and which reverse lookups it cannot answer yet;
 *   pscResolve makes one answerable), never core's behaviour under test.
 * - pscArchive: DSH's own archive of one session (workspaceRegistry.archiveSession).
 * - pscMessage: the board's guarded coordinator message to a Project (fishballInstance.projectSessions.message) by a
 *   traced `fishball-taskboard` row.
 * With FBTEST_PSC_CORE_OFF set (core's main row disabled for that boot) `ready` does not wait for core.
 */
import { importRuntime } from 'fishball-test-helpers/runtime'
import { ops as coreOps, prepare, ready as coreReady } from '../../support/core-world-ext.mjs'
import { loadCaller, rootContext } from '../../manager/traced-receiver.mjs'
import { PSC } from './names.mjs'

export { prepare }

export function ready(input) {
  return process.env[PSC.env.coreOff] ? true : coreReady(input)
}

const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })

export function ops(input) {
  const { ctx, world } = input
  const base = coreOps(input)
  const instance = () => ctx.get(PSC.services.instance)
  const first = new Map()
  const state = { projects: new Map(), unresolved: new Set(), withdraw: null, calls: [] }
  let board = null

  /** The board stand-in: committed Project <-> Session bindings, every Project active and its handoff admitted. */
  function makePort() {
    const sessionOf = (projectId) => state.projects.get(projectId) ?? null
    const record = (method, args) => state.calls.push({ method, args: JSON.parse(JSON.stringify(args ?? null)) })
    return {
      async check() { return { ok: true } },
      async attach() { return { ok: true, bindingId: 'b-fbtest-psc' } },
      async workSession() { return { ok: false, code: 'WORK_SESSION_NOT_BOUND', field: 'sessionId' } },
      async bindTaskSession() { return { ok: false, code: 'task-not-found', field: 'taskId' } },
      taskSessionIdFor: () => null,
      taskIdForSession: () => null,
      taskStanding: () => null,
      projectHandoffState(projectId) {
        record('projectHandoffState', projectId)
        const sessionId = sessionOf(projectId)
        if (sessionId === null) return null
        return { projectId, sessionId, status: 'active', bound: true, handoff: { requestId: 'req-' + projectId, state: 'admitted' }, messageId: 'fb_project_brief_' + projectId }
      },
      async bindProjectSession({ projectId, projectSessionId }) {
        record('bindProjectSession', { projectId, projectSessionId })
        return sessionOf(projectId) === projectSessionId ? { ok: true, revision: 1 } : { ok: false, code: 'project-not-found', field: 'projectId' }
      },
      async projectBriefAdmitted(args) { record('projectBriefAdmitted', args); return { ok: true, settled: false } },
      projectSessionIdFor: (projectId) => sessionOf(projectId),
      projectIdForSession(sessionId) {
        record('projectIdForSession', sessionId)
        if (state.unresolved.has(sessionId)) return null
        for (const [projectId, id] of state.projects) if (id === sessionId) return projectId
        return null
      },
      projectStanding(projectId) {
        const sessionId = sessionOf(projectId)
        return sessionId === null ? null : { projectId, projectSessionId: sessionId, status: 'active', handoff: { requestId: 'req-' + projectId, state: 'admitted' } }
      },
      projects: () => [...state.projects].map(([id, projectSessionId]) => ({ id, parent_project_id: null, projectSessionId })),
    }
  }

  async function systemOf(agent) {
    const { assembleContextFor } = await importRuntime('dsh-agent')
    const { renderPrompt } = await importRuntime('dsh-system-prompt')
    return renderPrompt(await agent.ctx.systemPrompt.assemble(assembleContextFor(agent)))
  }

  return {
    ...base,
    async pscOpen({ sessionId, via, agentPreset }) {
      try {
        let agent
        if (via === 'create') {
          const created = await ctx.sessionController.create({ sessionId, cwd: world.cwd, ...(agentPreset ? { agentPreset } : {}) })
          agent = ctx.agents.get(created.sessionId)
        } else agent = await world.agentOf(sessionId)
        if (!first.has(agent.id)) first.set(agent.id, agent)
        await world.whenIdle(agent)
        return { ok: true, sessionId: agent.id, preset: ctx.agentPresets?.presetForSession?.(agent.session) ?? null }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    async pscSurface({ sessionId }) {
      const agent = ctx.agents.get(sessionId)
      if (agent === undefined) return { live: false }
      return { live: true, same: first.get(sessionId) === agent, tools: ctx.tools.getAll(agent).map((tool) => tool.name), system: await systemOf(agent) }
    },
    /** `projects` {projectId: sessionId}; `unresolved` sessions whose reverse lookup (projectIdForSession) the board does not answer. */
    pscRegisterPort({ projects, unresolved = [] }) {
      state.projects = new Map(Object.entries(projects))
      state.unresolved = new Set(unresolved)
      try { state.withdraw = instance().taskPort.register(makePort()); return { ok: true } } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** The board's reverse index now answers `sessionId` (its bindings finished loading after the registration). */
    pscResolve({ sessionId }) { state.unresolved.delete(sessionId); return true },
    pscWithdrawPort() { state.withdraw?.(); state.withdraw = null; return true },
    pscPortCalls: () => state.calls,
    async pscArchive({ sessionId }) {
      try { await ctx.workspaceRegistry.archiveSession(sessionId); return { ok: true, archived: ctx.workspaceRegistry.archivedSessionIds.includes(sessionId) } } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    async pscMessage({ projectId, text }) {
      try {
        board ??= await loadCaller(await rootContext(ctx), PSC.row.board)
        return { ok: true, value: await board.instance.projectSessions.message({ projectId, text }) }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
  }
}