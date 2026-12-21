/**
 * PROJECT_WORK system world, child side (loaded in the booted DSH as the dsh-world extension): core's own world ops
 * (../../support/core-world-ext.mjs) plus
 * - pwRegisterPort: a board stand-in registered through fishballInstance.taskPort.register. It is preset board state
 *   only: the Project <-> Session bindings, each task's Project (taskProjectId) and the work bindings (workOwner /
 *   workSession), never core's behaviour under test. Every check, attach and workSession is logged with its arguments.
 * - pwBind / pwMoveTask: the board re-binds a Project's Session or moves a task (preset state changes between calls).
 * - pwOpen: a Project session opened through DSH's own session controller (named id, the Project preset).
 * - pwCall: one call of a tool by a session, natively (DSH's tools.execute with that session's Agent) or through the
 *   resolved definition with another session's Agent as the exec.
 */
import { ops as coreOps } from '../../support/core-world-ext.mjs'
export { prepare, ready } from '../../support/core-world-ext.mjs'

const NOT_BOUND = 'WORK_SESSION_NOT_BOUND'
const PRESET = 'fishball-project'
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : null)
const parsed = (text) => { try { return JSON.parse(text) } catch { return text } }

export function ops(input) {
  const { ctx, world } = input
  const instance = () => ctx.get('fishballInstance')
  const state = { projects: new Map(), tasks: new Map(), owners: [], log: [], withdraw: null }
  const record = (method, args) => state.log.push({ method, args: clone(args) })
  const sessionOf = (projectId) => state.projects.get(projectId) ?? null
  const ownerOf = ({ targetId, endpointEpoch, sessionId } = {}) => state.owners.find((o) => o.targetId === targetId && o.endpointEpoch === endpointEpoch && o.sessionId === sessionId) ?? null

  function makePort() {
    return {
      async check(args) { record('check', args); return { ok: true } },
      async attach(args) {
        record('attach', args)
        state.owners.push({ targetId: args.targetId, endpointEpoch: args.endpointEpoch, sessionId: args.sessionId, taskId: args.taskId })
        return { ok: true, bindingId: 'b-fbtest-pw-' + state.owners.length }
      },
      async workSession(args) {
        record('workSession', args)
        const owner = ownerOf(args)
        return owner?.taskId === args.taskId ? { ok: true, bindingId: 'b-fbtest-pw', stepId: null } : { ok: false, code: NOT_BOUND, field: 'sessionId' }
      },
      workOwner(args) { const owner = ownerOf(args); return owner ? { taskId: owner.taskId, stepId: null, bindingId: 'b-fbtest-pw' } : null },
      taskProjectId: (taskId) => state.tasks.get(taskId) ?? null,
      async bindTaskSession() { return { ok: false, code: 'task-not-found', field: 'taskId' } },
      taskSessionIdFor: () => null,
      taskIdForSession: () => null,
      taskStanding: (taskId) => (state.tasks.has(taskId) ? { taskSessionId: null, generation: 1, open: true, projectId: state.tasks.get(taskId) } : null),
      projectHandoffState(projectId) {
        const sessionId = sessionOf(projectId)
        if (sessionId === null) return null
        return { projectId, sessionId, status: 'active', bound: true, handoff: { requestId: 'req-' + projectId, state: 'admitted' }, messageId: 'fb_project_brief_' + projectId }
      },
      async bindProjectSession({ projectId, projectSessionId }) {
        return sessionOf(projectId) === projectSessionId ? { ok: true, revision: 1 } : { ok: false, code: 'project-not-found', field: 'projectId' }
      },
      async projectBriefAdmitted() { return { ok: true, settled: false } },
      projectSessionIdFor: (projectId) => sessionOf(projectId),
      projectIdForSession(sessionId) {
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

  return {
    ...coreOps(input),
    /** `projects` {projectId: sessionId}; `tasks` {taskId: projectId}; `owners` [{targetId, endpointEpoch, sessionId, taskId}]. */
    pwRegisterPort({ projects = {}, tasks = {}, owners = [] }) {
      state.withdraw?.()
      state.projects = new Map(Object.entries(projects))
      state.tasks = new Map(Object.entries(tasks))
      state.owners = clone(owners)
      try { state.withdraw = instance().taskPort.register(makePort()); return { ok: true } } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    pwBind({ projectId, sessionId }) { if (sessionId === null) state.projects.delete(projectId); else state.projects.set(projectId, sessionId); return true },
    pwMoveTask({ taskId, projectId }) { state.tasks.set(taskId, projectId); return true },
    pwLog: () => state.log,
    pwClearLog() { state.log = []; return true },
    async pwOpen({ sessionId }) {
      try {
        const created = await ctx.sessionController.create({ sessionId, cwd: world.cwd, agentPreset: PRESET })
        const agent = ctx.agents.get(created.sessionId)
        await world.whenIdle(agent)
        return { ok: true, sessionId: agent.id }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    async pwToolNames({ sessionId }) { const agent = await world.agentOf(sessionId); return ctx.tools.getAll(agent).map((t) => t.name) },
    async pwParameters({ sessionId, names }) {
      const agent = await world.agentOf(sessionId)
      return Object.fromEntries(names.map((name) => [name, ctx.tools.get(name, agent)?.parameters ?? null]))
    },
    /** `execAs` another session: the definition is run with that session's Agent as the exec (not the model's path). */
    async pwCall({ sessionId, name, args, execAs }) {
      const agent = await world.agentOf(sessionId)
      if (execAs === undefined) {
        const batch = await agent.ctx.tools.execute({ agent, signal: new AbortController().signal, calls: [{ type: 'tool-call', id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }] })
        const [{ result }] = batch.results
        return { isError: Boolean(result.isError), message: result.error?.message ?? null, value: parsed(textOf(result.content)) }
      }
      const definition = ctx.tools.get(name, agent)
      if (!definition) return { resolved: false }
      try { return { value: await definition.execute(structuredClone(args), { agent: await world.agentOf(execAs), signal: new AbortController().signal }) } } catch (error) { return { threw: failureOf(error) } }
    },
  }
}
