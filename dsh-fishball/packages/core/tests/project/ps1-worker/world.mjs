/**
 * PS1-WORKER world ops (child side of ../ps1-worker-*.test.mjs). On top of the W03 world (../../w03/world.mjs: a tool call
 * through DSH's native execute or the definition's own execute with the caller's own or another Agent, tool names, the
 * wake queue file watch, each Session's admitted wakes) it registers its OWN board stand-in through
 * `fishballInstance.taskPort.register`, one that also holds Projects: tasks carry a projectId, Projects a reserved
 * Session, and a Project Session is created the way the board creates one (`fishballInstance.projectSessions.reserve`
 * then `ensure` by a traced `fishball-taskboard` row), so core's Project role setup runs on a real Agent.
 *
 * The stand-in is preset board state, never core's behaviour under test. It restates the board's answers from the
 * contracts: workSession (W01: that task's active binding of that worker on exactly that target epoch and step),
 * workOwner (W03 R1: the one active binding of the worker on that target epoch, else null), taskProjectId (the task's
 * Project, null for an unknown task), projectIdForSession (the Project whose committed Session it is, else null) and the
 * Project handoff members p4-world's board answers. `omit` drops methods (an older board), `throws` makes reads fail.
 * Every port call is logged in order with its arguments and time.
 */
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../../manager/traced-receiver.mjs'
import { ops as w03Ops } from '../../w03/world.mjs'
import { PS1W_WORLD } from './names.mjs'
export { prepare, ready } from '../../w03/world.mjs'

const W = PS1W_WORLD
/** This process's clock, loaded before DSH and core: `ps1wClock` moves what they read as now ahead; timers are untouched. */
const clock = { aheadMs: 0 }
const realNow = Date.now.bind(Date)
Date.now = () => realNow() + clock.aheadMs
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
/** The board's source view: every record current, shown by its summary. */
const VIEW_OF = () => ({ isCurrent: () => true, isObsolete: () => false, present: (record) => [{ type: 'text', text: String(record?.summary ?? '') }], settle: async () => {} })
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

export function ops(input) {
  const { ctx, world } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = {
    log: [], tasks: new Map(), projects: new Map(), work: [], bindings: 0, withdraw: null,
    script: { check: [], attach: [], work: [] }, options: { omit: [], throws: [] }, attachHold: null, turnEnds: [],
  }
  const record = (method, args) => state.log.push({ method, args: clone(args), at: Date.now() })

  const matches = (b, { targetId, endpointEpoch, sessionId }) => b.active && b.targetId === targetId && b.endpointEpoch === endpointEpoch && b.sessionId === sessionId
  function ownerAnswer(args) {
    if (!plain(args) || ![args.targetId, args.endpointEpoch, args.sessionId].every((v) => typeof v === 'string')) return null
    const b = state.work.find((x) => matches(x, args))
    return b ? { taskId: b.taskId, stepId: b.stepId, bindingId: b.bindingId } : null
  }
  /**
   * The newest ended binding of the worker whose task the board still has; without one on that exact epoch, its newest
   * binding (active or ended) under another epoch of the same target (contracts lastWork).
   */
  function lastAnswer(args) {
    const mine = state.work.filter((b) => state.tasks.has(b.taskId) && b.sessionId === args?.sessionId)
    const here = mine.filter((b) => b.targetId === args?.targetId)
    // The board's rule for a DSH removed and added again: with none here, the bindings of targets that are gone.
    const listed = new Set((instance().ui.targets.list()?.targets ?? []).map(({ targetId }) => targetId))
    const own = here.length > 0 || !listed.has(args?.targetId) ? here : mine.filter((b) => !listed.has(b.targetId))
    const newest = (list) => list.sort((x, y) => (y.endedAt ?? Infinity) - (x.endedAt ?? Infinity) || (y.order ?? 0) - (x.order ?? 0))[0]
    const b = newest(own.filter((x) => !x.active && x.endpointEpoch === args.endpointEpoch)) ?? newest(own.filter((x) => x.endpointEpoch !== args.endpointEpoch))
    return b ? { taskId: b.taskId, stepId: b.stepId, bindingId: b.bindingId, endedAt: b.endedAt ?? b.attachedAt } : null
  }
  function workAnswer(args) {
    // An order (a message or a redirect) is refused while the task is stopped (contracts TaskWorkTarget.order).
    if (args?.order === true && state.tasks.get(args.taskId)?.stopped === true) return { ok: false, code: W.stopped, field: W.field.taskId }
    const b = state.work.find((x) => x.taskId === args?.taskId && matches(x, args ?? {}))
    if (!b) return { ok: false, code: W.notBound, field: W.field.sessionId }
    const given = args.stepId === undefined ? null : args.stepId
    if (given !== b.stepId) return { ok: false, code: W.notBound, field: W.field.stepId }
    return { ok: true, bindingId: b.bindingId, stepId: b.stepId }
  }
  function seed(binding) {
    const bindingId = W.bindingPrefix + ++state.bindings
    state.work.push({ stepId: null, active: true, attachedAt: Date.now(), ...binding, bindingId })
    return bindingId
  }
  const sessionOfProject = (projectId) => state.projects.get(projectId)?.sessionId ?? null
  /** A read the options may make fail (`throws`). */
  const read = (method, fn) => (...args) => {
    record(method, args.length === 1 ? args[0] : args)
    if (state.options.throws.includes(method)) throw new Error(W.failure)
    return fn(...args)
  }

  function makePort() {
    const port = {
      async check(args) { record(W.method.check, args); return state.script.check.shift() ?? { ok: true } },
      async attach(args) {
        record(W.method.attach, args)
        if (state.attachHold) await state.attachHold.promise
        const refusal = state.script.attach.shift()
        if (refusal) return refusal
        return { ok: true, bindingId: seed({ taskId: args.taskId, stepId: args.stepId ?? null, targetId: args.targetId, endpointEpoch: args.endpointEpoch, sessionId: args.sessionId }) }
      },
      async workSession(args) { record(W.method.workSession, args); return state.script.work.length ? state.script.work.shift() : workAnswer(args) },
      workOwner: read(W.method.workOwner, ownerAnswer),
      lastWork: read(W.method.lastWork, lastAnswer),
      /** The board lifts the Stop: the standing first, then its view is published. */
      async ownerContinued(args) {
        record(W.method.ownerContinued, args)
        const row = state.tasks.get(args?.taskId)
        const resumed = row?.stopped === true
        if (resumed) { row.stopped = false; (await board()).instance.boardQueue.setSource(VIEW_OF()) }
        return { ok: true, resumed }
      },
      async bindTaskSession({ taskId, taskSessionId }) {
        const row = state.tasks.get(taskId) ?? { projectId: W.defaultProject, open: true, closing: false }
        state.tasks.set(taskId, { ...row, taskSessionId })
        return { ok: true, revision: state.tasks.size }
      },
      taskSessionIdFor: (taskId) => state.tasks.get(taskId)?.taskSessionId ?? null,
      taskIdForSession: read(W.method.lookup, (sessionId) => {
        for (const [taskId, row] of state.tasks) if (row.taskSessionId && row.taskSessionId === sessionId) return taskId
        return null
      }),
      taskStanding: read(W.method.taskStanding, (taskId) => {
        const row = state.tasks.get(taskId)
        if (!row) return null
        const withProject = !state.options.omit.includes(W.method.taskProjectId)
        return { taskSessionId: row.taskSessionId ?? null, generation: 1, open: row.open !== false, closing: row.closing === true, ...(row.stopped === undefined ? {} : { stopped: row.stopped }), ...(withProject ? { projectId: row.projectId } : {}) }
      }),
      taskProjectId: read(W.method.taskProjectId, (taskId) => state.tasks.get(taskId)?.projectId ?? null),
      projectHandoffState: (projectId) => { const row = state.projects.get(projectId); return row ? structuredClone(row) : null },
      async bindProjectSession({ projectId, projectSessionId } = {}) {
        const row = state.projects.get(projectId)
        if (!row) return { ok: false, code: 'project-not-found', field: 'projectId' }
        if (row.sessionId !== projectSessionId) return { ok: false, code: 'project-session-mismatch', field: 'projectSessionId' }
        if (row.bound !== true) { row.bound = true; row.handoff = { ...row.handoff, state: W.project.handoff.bound } }
        return { ok: true, revision: 1 }
      },
      async projectBriefAdmitted({ projectId, sessionId, messageId } = {}) {
        const row = state.projects.get(projectId)
        if (!row || row.sessionId !== sessionId || row.messageId !== messageId) return { ok: false, code: 'project-session-mismatch' }
        if (row.handoff.state === W.project.handoff.admitted) return { ok: true, settled: false }
        Object.assign(row, { bound: true, status: W.project.status.active, handoff: { ...row.handoff, state: W.project.handoff.admitted } })
        return { ok: true, settled: true }
      },
      async projectWaiting(args) {
        record(W.method.projectWaiting, args)
        const failure = state.script.waiting?.shift()
        if (failure === 'throws') throw new Error(W.failure)
        return failure ?? { ok: true, revision: 1 }
      },
      projectSessionIdFor: (projectId) => sessionOfProject(projectId),
      projectIdForSession: read(W.method.projectIdForSession, (sessionId) => {
        for (const [projectId, row] of state.projects) if (row.sessionId === sessionId) return projectId
        return null
      }),
      projectStanding: (projectId) => {
        const row = state.projects.get(projectId)
        return row ? { projectId, projectSessionId: row.sessionId, status: row.status, handoff: row.handoff } : null
      },
      projects: () => [...state.projects.values()].map((row) => ({ id: row.projectId, parent_project_id: row.parent ?? null, projectSessionId: row.sessionId })),
    }
    for (const method of state.options.omit) delete port[method]
    return port
  }

  let boardRow
  const board = async () => (boardRow ??= loadCaller(await rootContext(ctx), W.board))

  return {
    ...w03Ops(input),
    /** Registers the stand-in (`omit`: methods an older board lacks; `throws`: reads that fail), replacing any earlier one. */
    ps1wPortRegister({ omit = [], throws = [] } = {}) {
      state.withdraw?.()
      state.withdraw = null
      state.options = { omit, throws }
      try { state.withdraw = instance().taskPort.register(makePort()) } catch (error) { return { ok: false, error: failureOf(error) } }
      return { ok: true }
    },
    /** A live Session of the Task preset DSH made under a task-session id before any task holds it, then bound to `taskId`: never set up as a Task. */
    async ps1wOpenBare({ taskId, sessionId }) {
      const { sessionId: id } = await ctx.sessionController.create({ sessionId, cwd: world.cwd, agentPreset: 'fishball-task' })
      const live = ctx.agents.get(id)
      await world.whenIdle(live)
      state.tasks.get(taskId).taskSessionId = id
      return id === sessionId && live !== undefined
    },
    ps1wPortWithdraw() { state.withdraw?.(); state.withdraw = null; return true },
    /** A card as the board holds it: {projectId (default p_default), open, closing, stopped, taskSessionId}. */
    ps1wTask({ taskId, ...row }) { state.tasks.set(taskId, { projectId: W.defaultProject, open: true, closing: false, taskSessionId: null, ...state.tasks.get(taskId), ...row }); return true },
    /** A Project the board already committed (active, its handoff admitted) on Session `sessionId`, e.g. after a restart. */
    ps1wSeedProject({ projectId, sessionId, parent = null }) {
      state.projects.set(projectId, {
        projectId, parent, sessionId, status: W.project.status.active, bound: true,
        handoff: { requestId: 'fbtest-ps1w-req-' + projectId, state: W.project.handoff.admitted }, messageId: W.project.briefPrefix + projectId,
      })
      return true
    },
    ps1wProject({ projectId, ...change }) { const row = state.projects.get(projectId); if (!row) return false; Object.assign(row, change); return true },
    /** A Project whose session does not run, as the board answers it: `never` started, start-`failed` or still `starting`. */
    ps1wUnstarted({ projectId, how }) {
      const base = { projectId, parent: null, bound: false }
      state.projects.set(projectId, how === 'never' ? { ...base, sessionId: null, status: null, handoff: null, messageId: '' } : {
        ...base, sessionId: 'session-fishball-project-' + projectId, messageId: W.project.briefPrefix + projectId,
        ...(how === 'failed' ? { status: 'start-failed', handoff: { requestId: 'fbtest-ps1w-req-' + projectId, state: 'failed', lastError: 'QUOTA' } }
          : { status: W.project.status.starting, handoff: { requestId: 'fbtest-ps1w-req-' + projectId, state: W.project.handoff.reserved } }),
      })
      return true
    },
    ps1wScriptWaiting({ answers }) { state.script.waiting = answers; return true },
    /** Records every turn end core tells the board of, a task's and a Project's; ps1wTurnEnds answers them. */
    async ps1wWatchTurnEnds() {
      const { boardQueue } = (await board()).instance
      const note = (fact) => { state.turnEnds.push(clone(fact)) }
      await boardQueue.onTaskTurnEnd(note)
      await boardQueue.onProjectTurnEnd(note)
      return true
    },
    ps1wTurnEnds: ({ sessionId }) => state.turnEnds.filter((fact) => fact.sessionId === sessionId),
    /** Ends the running turn of a Session with a cancel of `kind`. */
    ps1wCancel({ sessionId, kind }) { ctx.agents.get(sessionId).cancel(kind === 'hook' ? { kind, reason: 'fbtest-hook' } : { kind }); input.model.holds?.get(sessionId)?.(); input.model.holds?.delete(sessionId); return true },
    /** A work binding as the board holds it ({taskId, stepId?, targetId, endpointEpoch, sessionId}); answers its bindingId. */
    ps1wSeed({ binding }) { return seed(binding) },
    ps1wDetach({ bindingId }) { const b = state.work.find((x) => x.bindingId === bindingId); if (b) Object.assign(b, { active: false, endedAt: Date.now(), order: ++state.bindings }); return Boolean(b) },
    /** Holds every attach until ps1wAttachRelease. */
    ps1wAttachHold() { state.attachHold = Promise.withResolvers(); return true },
    ps1wAttachRelease() { state.attachHold?.resolve(); state.attachHold = null; return true },
    /** The board's move of a task: its Project committed, the old Project's queued records of it withdrawn, the view changed. */
    async ps1wMove({ taskId, projectId }) {
      const row = state.tasks.get(taskId)
      const from = row.projectId
      row.projectId = projectId
      const { boardQueue } = (await board()).instance
      const withdrawn = clone(await boardQueue.withdrawProjectTask(from, taskId))
      boardQueue.setSource(VIEW_OF())
      return withdrawn
    },
    /** The owner's Stop of the Session's running turn; the board latches its Stop `latchAfterMs` after the turn ended. */
    async ps1wOwnerStop({ sessionId, taskId, latchAfterMs }) {
      const live = ctx.agents.get(sessionId)
      live.cancel({ kind: 'user' })
      input.model.holds?.get(sessionId)?.()
      input.model.holds?.delete(sessionId)
      await world.whenIdle(live)
      setTimeout(() => { state.tasks.get(taskId).stopped = true }, latchAfterMs)
      return true
    },
    /** Lets a held model turn go (the base op `release` is another world's here). */
    ps1wRelease: ({ sessionId }) => { const resolve = input.model.holds?.get(sessionId); input.model.holds?.delete(sessionId); resolve?.(); return typeof resolve === 'function' },
    /** A waking board fact of a task for its manager, as the board addresses one (Default Project's is main's lane). */
    async ps1wNotice({ taskId, key }) {
      const { instance: seen } = await board()
      const event = { source: 'fishball-taskboard', key, wake: true, summary: 'fbtest notice ' + key, payloadRef: { taskId } }
      await seen.boardQueue.enqueueForProject(state.tasks.get(taskId).projectId, event, taskId)
      return true
    },
    /** The board's waking words for a task's own Session, as it hands over a manager's message. */
    async ps1wTaskMessage({ taskId, key }) {
      await (await board()).instance.boardQueue.enqueueForTask(taskId, { source: 'fishball-taskboard', key, wake: true, summary: 'fbtest manager message ' + key, payloadRef: { taskId } })
      return true
    },
    ps1wClock({ aheadMs }) { clock.aheadMs = aheadMs; return true },
    /** The board publishes a change of its view, as after any committed write. */
    async ps1wChanged() { (await board()).instance.boardQueue.setSource(VIEW_OF()); return true },
    /** What the board holds durably, and the same given back to a new process. */
    ps1wDump: () => clone({ tasks: [...state.tasks], projects: [...state.projects], work: state.work, bindings: state.bindings }),
    ps1wLoad({ tasks, projects, work, bindings }) { Object.assign(state, { tasks: new Map(tasks), projects: new Map(projects), work, bindings }); return true },
    /** The acceptance ledger's record of `eventId` ({state, reason, workOwner?}); `strip` first rewrites it as a version without routing kept it. */
    async ps1wLedger({ eventId, strip = false }) {
      const table = ctx.storageDomain.get(W.ledger.domain)?.table(W.ledger.table)
      const found = () => [...(table?.entries() ?? [])].find(([, record]) => record.eventId === eventId)
      if (strip && found()) await table.update(found()[0], ({ workOwner: _owner, ...record }) => record)
      const record = found()?.[1]
      return record ? clone({ state: record.state, reason: record.reason ?? null, routed: Object.hasOwn(record, 'workOwner') }) : null
    },
    ps1wWork: () => state.work.map((b) => ({ ...b })),
    /** One-shot answers: the next check / attach / workSession answers these. */
    ps1wScript({ check = [], attach = [], work = [] } = {}) { state.script = { check: [...check], attach: [...attach], work: [...work] }; return true },
    ps1wLog: ({ method } = {}) => state.log.filter((e) => method === undefined || e.method === method),
    ps1wClearLog() { state.log = []; return true },
    /**
     * A non-Default Project's Session created as the board creates it: reserve, the committed record, then ensure (core binds
     * it through this port and hands it the brief); waits until the brief turn ended, the Agent is idle and the handoff is
     * admitted. Answers {ok, sessionId} or the failure.
     */
    async ps1wCreateProject({ projectId, parent = null, requestId = 'fbtest-ps1w-req-' + projectId, position = 0 }) {
      try {
        const ps = (await board()).instance.projectSessions
        const { sessionId } = ps.reserve({ requestId, position })
        state.projects.set(projectId, {
          projectId, parent, sessionId, status: W.project.status.starting, bound: false,
          handoff: { requestId, state: W.project.handoff.reserved }, messageId: W.project.briefPrefix + projectId,
        })
        await ps.ensure({ projectId, sessionId, requestId, position, brief: W.brief(projectId) })
        await until(async () => (await world.logEvents(sessionId)).some((e) => e.type === W.turnEnd), W.briefTurn.turnMs, W.briefTurn.pollMs)
        await until(() => state.projects.get(projectId).handoff.state === W.project.handoff.admitted, W.briefTurn.turnMs, W.briefTurn.pollMs)
        const agent = ctx.agents.get(sessionId)
        if (agent) await world.whenIdle(agent)
        return { ok: true, sessionId }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /**
     * fishballInstance.taskSessions.create({taskId, brief}) by the same traced board row (S04: core binds the new Session
     * through this port, then hands it the brief); waits until that turn ended and the Agent is idle. Answers {ok, sessionId}.
     */
    async ps1wCreateTask({ taskId }) {
      try {
        const out = await (await board()).instance.taskSessions.create({ taskId, brief: W.brief(taskId) })
        await until(async () => (await world.logEvents(out.sessionId)).some((e) => e.type === W.turnEnd), W.briefTurn.turnMs, W.briefTurn.pollMs)
        await world.whenIdle(out.handle.agent)
        return { ok: true, sessionId: out.sessionId }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** projectSessions.archive / unarchive of the Project's own Session by the traced board row. */
    async ps1wArchive({ projectId, archived }) {
      const ps = (await board()).instance.projectSessions
      const request = { projectId, projectSessionIds: [sessionOfProject(projectId)] }
      try { return clone(await (archived ? ps.archive(request) : ps.unarchive(request))) } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** DSH's own archive of a session, as the owner's page does it. */
    async ps1wNativeArchive({ sessionId, archived }) {
      if (archived) await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
      else await ctx.workspaceRegistry.unarchiveSession(sessionId)
      return ctx.workspaceRegistry.archivedSessionIds.includes(sessionId)
    },
    /** The traced board row opens its queue capability (fishballInstance.boardQueue.open()): a live board from now on. */
    async ps1wBoardOpen() {
      try { await (await board()).instance.boardQueue.open(); return { ok: true } } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** {started, ended}: the turn/start and turn/end events in `sessionId`'s log. */
    async ps1wTurns({ sessionId }) {
      const events = await world.logEvents(sessionId)
      return { started: events.filter((e) => e.type === 'turn/start').length, ended: events.filter((e) => e.type === W.turnEnd).length }
    },
  }
}
