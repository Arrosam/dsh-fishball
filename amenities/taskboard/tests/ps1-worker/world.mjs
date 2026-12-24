/**
 * PS1-WORKER world: the taskboard row over the tb2a fake host, with the core members the manager <-> Task exchange uses.
 * The fake restates core's published contracts only (contracts/index.d.ts): the task and Project lanes of the board queue
 * (deduplicated by key, judged through the board's registered view, handed at the lane owner's next turn start), the turn
 * end facts of each role, taskSessions.stopActivity, the waiting registry (projected owner questions and their answers),
 * and a bridge whose session_stop answers and session states a case sets.
 */
import assert from 'node:assert/strict'
import { TB2A, clone, indexWorld, json, makeDoc, pid, projectRecord, taskRecord, tid } from '../tb2a/world.mjs'

export { clone, json }
/** The requirement's words. */
export const W1 = Object.freeze({
  task: 'taskboard_task', ask: 'taskboard_ask_project', giveUp: 'taskboard_give_up_own', update: 'taskboard_update', step: 'taskboard_step', read: 'taskboard_read',
  action: Object.freeze({ start: 'start', message: 'message', answer: 'answer', escalate: 'escalate', stop: 'stop', resume: 'resume' }),
  code: Object.freeze({
    invalid: 'invalid-input', notInProject: 'task-not-in-project', closed: 'TASK_CLOSED', noSession: 'TASK_SESSION_UNAVAILABLE',
    unavailable: 'task-session-unavailable', watch: 'watch-no-task-session', requestNotFound: 'REQUEST_NOT_FOUND',
    settled: 'REQUEST_SETTLED', notStopped: 'NOT_STOPPED_BY_MANAGER', ownerStopped: 'TASK_STOPPED_BY_OWNER', ownerPending: 'OWNER_QUESTION_PENDING', transition: 'STATUS_TRANSITION_NOT_ALLOWED',
    stepRequired: 'STEP_REQUIRED', stepNotFound: 'STEP_NOT_FOUND', limit: 'limit-reached', notOwned: 'task-not-owned',
  }),
  state: Object.freeze({ open: 'open', answered: 'answered', escalated: 'escalated', withdrawn: 'withdrawn' }),
  by: Object.freeze({ project: 'project', owner: 'owner' }),
  kind: Object.freeze({ message: 'message', request: 'request' }),
  outcome: Object.freeze({ completed: 'completed', stopped: 'stopped', teardown: 'teardown', interrupted: 'interrupted' }),
  limit: Object.freeze({ chars: 4000, open: 20, tells: 3 }),
})
/** Test data: Projects ROOT > OWN > CHILD and SIB beside OWN, and one connected target. */
export const P = Object.freeze({ root: pid(61), own: pid(62), sib: pid(63), child: pid(64), default: TB2A.defaultProjectId })
export const T1 = Object.freeze({ own: tid(61), own2: tid(62), sib: tid(63), child: tid(64), def: tid(65), done: tid(66), dropped: tid(67), review: tid(68) })
export const TARGET = Object.freeze({ targetId: 'tgt-fbtest-ps1w', endpointEpoch: 'epoch-fbtest-ps1w', serverName: 'fbtest-ps1w', name: 'fbtest-ps1w' })
export const QUESTION = Object.freeze({ question: 'fbtest may we delete the old data?', options: [{ label: 'fbtest yes' }, { label: 'fbtest no' }] })
export const seedSession = (taskId) => 'session-fishball-task-fbtest-' + taskId
let unique = 0
export const next = (label) => 'fbtest ' + label + ' ' + ++unique + '.'

/** One of each Project, their open tasks and Own's closed ones; led names the tasks that already have a task session. */
export function fixture({ led = [], tasks = [], patch = {}, ...extra } = {}) {
  const rows = [
    [T1.own, P.own], [T1.own2, P.own], [T1.sib, P.sib], [T1.child, P.child], [T1.def, P.default],
    [T1.done, P.own, TB2A.status.done], [T1.dropped, P.own, TB2A.status.dropped],
  ]
  const record = ([id, projectId, status]) => taskRecord({
    id, projectId, ...(status === undefined ? {} : { status, closedAt: 1 }), ...(led.includes(id) ? { taskSessionId: seedSession(id) } : {}), ...patch[id],
  })
  return makeDoc({
    projects: [
      projectRecord({ id: P.root, name: 'fbtest ps1w Root' }), projectRecord({ id: P.own, name: 'fbtest ps1w Own', parent: P.root }),
      projectRecord({ id: P.sib, name: 'fbtest ps1w Sibling', parent: P.root }), projectRecord({ id: P.child, name: 'fbtest ps1w Child', parent: P.own }),
    ],
    tasks: [...rows.map(record), ...tasks], ...extra,
  })
}

/** Core's queue numbers grow over restarts too: no world of a test starts them again. */
let queueSeq = 100
export const settle = async (rounds = 6) => { for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setTimeout(resolve, 6)) }
export async function until(check, label, timeoutMs = 4000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) { const value = check(); if (value) return value; await settle(1) }
  return assert.fail('timed out: ' + label)
}

/**
 * One booted board. taskSessions is the row's setting (off here: the default, on since the owner's 2026-12-22 decision, is
 * ps1-worker-default-on's), config the whole row config when a case gives one; member(instance) may drop or
 * replace members before the instance is published; workers are the sessions its DSH has from the start ([id, state]);
 * disk: a stored board (../script-watch/world.mjs) to start from instead of doc; archived, language: ../tb2a/world.mjs.
 */
export async function world(t, { doc = fixture(), taskSessions = false, config = { taskSessions }, member = (instance) => instance, workers = [], disk, archived, language } = {}) {
  const io = { task: [], project: [], waiting: new Map(), taskEnds: new Set(), projectEnds: new Set(), mainEnds: new Set(), targetListeners: new Set(), workers: new Map(workers), connected: true, stopPlan: new Map(), order: [], stopActivity: [], epoch: TARGET.endpointEpoch, get seq() { return queueSeq }, set seq(value) { queueSeq = value }, turns: new Map() }
  const subscribe = (set) => (fn) => { set.add(fn); return () => set.delete(fn) }
  const summary = ([sessionId, state]) => ({ sessionId, title: 'fbtest worker', workspaceId: null, running: state === 'running', runningSubagents: 0, pendingInteraction: state === 'waiting' })
  const targets = () => ({ version: 1, targets: [{ ...TARGET, endpointEpoch: io.epoch, kind: 'remote', state: io.connected ? 'connected' : 'failed', runningSessions: [...io.workers].filter(([, s]) => s !== 'idle').map(([sessionId, state]) => ({ sessionId, title: 'fbtest worker', state })) }] })
  function extend(instance, state) {
    const port = () => state.registeredPorts.at(-1)
    const view = () => state.queueCalls.setSource.at(-1)
    io.view = view
    // Core holds a stopped task's lane (contracts TaskStanding.stopped).
    const held = (record) => record.target.kind === 'task' && port()?.taskStanding?.(record.delivery.taskId)?.stopped === true
    io.held = held
    const lane = (list, delivery, target, input) => {
      for (const event of clone([input].flat())) {
        const same = (r) => r.key === event.key && r.delivery.taskId === delivery.taskId && r.delivery.projectId === delivery.projectId
        if (!list.some(same)) list.push({ ...event, origin: 'board', class: event.wake ? 'waking' : 'held', seq: ++io.seq, timeMs: Date.now(), target, delivery, handed: null })
      }
    }
    const queue = instance.boardQueue
    const sessions = instance.taskSessions
    return member({
      ...instance,
      manager: {
        ...instance.manager, onTurnEnd: subscribe(io.mainEnds),
        /** Main's own queue: one lane with what is addressed to Default. */
        async enqueueWake(input) { await instance.manager.enqueueWake(input); lane(io.project, { projectId: P.default, taskId: null }, { kind: 'main', sessionId: state.mainSessionId }, input) },
      },
      boardQueue: {
        ...queue,
        /** The board published a change: core settles what became obsolete as discarded at once, on every lane. */
        setSource(source) {
          queue.setSource(source)
          if (source === undefined) return // the board withdrew its view
          queueMicrotask(async () => {
            // All of them leave the queue first; then the board is told of those that really did.
            const gone = [...io.task, ...io.project].filter((record) => record.handed === null && source.isObsolete(record))
            for (const record of gone) record.handed = 'discarded'
            for (const record of gone) await source.settle(record, 'discarded')
          })
        },
        onTaskTurnEnd: subscribe(io.taskEnds), onProjectTurnEnd: subscribe(io.projectEnds),
        async enqueueForTask(taskId, input) {
          await queue.enqueueForTask(taskId, input)
          const sessionId = port()?.taskSessionIdFor(taskId) ?? null
          if (!sessionId) throw Object.assign(new Error('wake-invalid'), { code: 'wake-invalid' })
          lane(io.task, { taskId, generation: port().taskStanding?.(taskId)?.generation ?? 1 }, { kind: 'task', sessionId }, input)
        },
        async enqueueForProject(projectId, input, taskId) {
          await queue.enqueueForProject(projectId, input, taskId)
          const project = state.doc.projects.find((p) => p.id === projectId)
          // Core refuses a Project whose session is not there to read it (wake-queue recipients: active, brief delivered).
          if (projectId !== P.default && (project?.projectSessionStatus !== TB2A.session.status.active || !['queued', 'admitted'].includes(project.projectHandoff?.state))) throw Object.assign(new Error('wake-invalid'), { code: 'wake-invalid' })
          const sessionId = projectId === P.default ? state.mainSessionId : project.projectSessionId
          lane(io.project, { projectId, taskId: taskId ?? null }, { kind: projectId === P.default ? 'main' : 'project', sessionId }, input)
        },
      },
      taskSessions: {
        ...sessions,
        async stopActivity(taskId) {
          io.order.push(['stopActivity', taskId])
          const sessionId = port()?.taskSessionIdFor(taskId) ?? null
          const latched = io.task.filter((r) => r.handed === null && r.wake && r.delivery.taskId === taskId).map((r) => ({ key: r.key, deliverable: !held(r) && view().isCurrent(r) }))
          io.stopActivity.push({ taskId, sessionId, latched })
          return { ok: true, taskId, sessionId, stopped: sessionId !== null }
        },
      },
      taskCards: { isOpen: () => true, withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) },
      waiting: { register(source, provider) { io.waiting.set(source, provider); return () => io.waiting.delete(source) } },
      ui: { targets: { list: targets, onChange: subscribe(io.targetListeners) } },
      bridge: (_namespace, operations, target) => ({
        supports: (op) => (operations ?? []).includes(op) && target?.targetId === TARGET.targetId,
        async call(op, payload) {
          state.bridgeCalls.push({ method: op, payload: clone(payload), context: clone(target) })
          if (!io.connected) throw Object.assign(new Error('fbtest target is away'), { code: 'fbtest-disconnected' })
          if (op === 'sessions_list') return { ok: true, sessions: [...io.workers].map(summary) }
          if (op !== 'session_stop') return { ok: true }
          io.order.push(['session_stop', payload?.sessionId])
          const plan = io.stopPlan.get(payload?.sessionId)
          if (typeof plan === 'function') await plan()
          if (plan === 'throw') throw new Error('fbtest bridge failure')
          if (plan === 'refuse') return { ok: false, code: 'fbtest-op-refused' }
          io.workers.set(payload?.sessionId, 'idle')
          return { ok: true }
        },
      }),
    })
  }
  const base = await indexWorld(t, { doc, config, extend, disk, archived, language })
  const infos = new Map()
  const infoOf = async (manager) => {
    if (manager === P.default) return base.mainInfo()
    if (!infos.has(manager)) infos.set(manager, await base.projectInfo(manager))
    return infos.get(manager)
  }
  const taskInfos = new Map()
  const port = () => base.state.registeredPorts.at(-1)
  const sessionOf = (id) => port().taskSessionIdFor(id)
  /** Hands the lane records that owner may receive now, as core does at that session's turn start; answers their texts. */
  async function hand(list, mine) {
    const view = io.view()
    const got = []
    for (const record of list.filter((r) => r.handed === null && mine(r) && !io.held(r))) {
      if (view.isObsolete(record)) { record.handed = 'discarded'; await view.settle(record, 'discarded'); continue }
      if (!view.isCurrent(record)) continue
      record.text = view.present(record, [record]).map((part) => part.text ?? '').join('\n')
      record.handed = 'admitted'
      await view.settle(record, 'admitted')
      got.push(record)
    }
    return got
  }
  async function turn(set, sessionId, identity, outcome, take, during, more = {}) {
    const got = outcome === W1.outcome.completed ? await take() : []
    await during?.()
    const n = (io.turns.get(sessionId) ?? 0) + 1
    io.turns.set(sessionId, n)
    const at = Date.now()
    const fact = { ...identity, sessionId, turn: n, seq: ++io.seq, startedAtMs: at, endedAtMs: at, outcome, ...more, admitted: got.map(({ seq, origin, source, key, class: c }) => ({ seq, origin, source, key, class: c })) }
    for (const fn of [...set]) fn(clone(fact))
    await settle()
    return got
  }
  const w = {
    ...base, io, port, sessionOf, settle,
    task: (id) => base.doc().tasks.find((x) => x.id === id),
    exchanges: (id, kind) => (w.task(id)?.exchanges ?? []).filter((x) => kind === undefined || x.kind === kind),
    request: (id, requestId) => w.exchanges(id, W1.kind.request).find((x) => x.id === requestId),
    /** The tool of a manager: Project manager's session, or main for p_default. */
    async manage(manager, name, args, opts = {}) {
      const out = manager === P.default ? await base.callMain(name, args, opts) : await base.callProject(await infoOf(manager), name, args, opts)
      await settle()
      return out
    },
    act: (manager, action, args) => w.manage(manager, W1.task, { action, ...args }),
    infoOf,
    /** opts.signal: the turn's own cancellation, as DSH hands it to a tool. */
    async own(taskId, name, args, opts = {}) {
      const sessionId = sessionOf(taskId)
      const key = taskId + sessionId
      if (!taskInfos.has(key)) taskInfos.set(key, await base.taskInfo(taskId, sessionId))
      const out = await base.callProject(taskInfos.get(key), name, args, opts)
      await settle()
      return out
    },
    taskInfoOf: (taskId) => base.taskInfo(taskId, sessionOf(taskId)),
    /** The task session files a request; answers its id. */
    async ask(taskId, question = next('question'), extra = {}) {
      const before = new Set(w.exchanges(taskId).map((x) => x.id))
      const out = await w.own(taskId, W1.ask, { taskId, question, ...extra })
      assert.equal(out?.ok, true, 'precondition: ask_project: ' + json(out))
      const filed = w.exchanges(taskId, W1.kind.request).filter((x) => !before.has(x.id))
      assert.equal(filed.length, 1, 'precondition: one new request: ' + json(w.exchanges(taskId)))
      return { id: filed[0].id, question }
    },
    async worker(taskId, sessionId, state = 'idle', extra = {}) {
      io.workers.set(sessionId, state)
      const out = await port().attach({ taskId, ...extra, targetId: TARGET.targetId, endpointEpoch: io.epoch, sessionId })
      assert.equal(out?.ok, true, 'precondition: attach: ' + json(out))
      await w.observe()
      return out.bindingId
    },
    async observe() { for (const fn of [...io.targetListeners]) fn(targets()); await settle() },
    async setWorker(sessionId, state) { io.workers.set(sessionId, state); await w.observe() },
    /** One turn of the task's own session; during runs inside it, after its records were handed and before it ends; more: other fields of the end core reports (its error code). */
    taskTurn: (taskId, outcome = W1.outcome.completed, during, more) => turn(io.taskEnds, sessionOf(taskId), { taskId }, outcome, () => hand(io.task, (r) => r.delivery.taskId === taskId), during, more),
    /** more: other fields of the end core reports (error, errorCode). */
    projectTurn(projectId, outcome = W1.outcome.completed, more = {}) {
      const mine = (r) => r.delivery.projectId === projectId
      return projectId === P.default
        ? turn(io.mainEnds, base.state.mainSessionId, {}, outcome, () => hand(io.project, mine), undefined, more)
        : turn(io.projectEnds, base.doc().projects.find((p) => p.id === projectId).projectSessionId, { projectId }, outcome, () => hand(io.project, mine), undefined, more)
    },
    /** The owner continues a stopped task: typed words in its own session, or (card true) they send answers of its cards, which core reports. */
    async ownerSays(taskId, { card = false } = {}) {
      if (card) { accepted(await port().ownerContinued({ taskId, sessionId: sessionOf(taskId) })); return settle() }
      await w.says(taskId, { kind: 'user' })
    },
    /** A user message of source taken into taskId's own session. */
    async says(taskId, source) {
      const { agent, handlers } = await base.taskInfo(taskId, sessionOf(taskId))
      const data = { id: next('owner message'), role: 'user', content: [{ type: 'text', text: next('owner words') }], source }
      const event = { type: 'user/message', seq: ++io.seq, time: Date.now(), data }
      for (const { name, fn } of handlers) if (name === 'session/event') fn(agent.session, event)
      base.hostEmit('session/event', agent.session, event)
      await settle()
    },
    /**
     * Core drops records it had handed to a turn: that turn ended in an error (failed, their last settlement), or was stopped
     * before its session read them.
     */
    async drop(records, { failed = false } = {}) {
      for (const record of records) { record.handed = 'dismissed'; await (failed ? io.view().settle(record, 'dismissed', true) : io.view().settle(record, 'dismissed')) }
      await settle(12)
    },
    /** Core took these waking records of the task's lane into a turn that was stopped before the session read them. */
    async dismiss(taskId) {
      const taken = io.task.filter((r) => r.handed === null && r.wake && r.delivery.taskId === taskId && !io.held(r) && io.view().isCurrent(r))
      for (const record of taken) { record.handed = 'dismissed'; await io.view().settle(record, 'dismissed') }
      await settle()
      return taken
    },
    /** Core goes away and comes back over the same board: the row attaches again. */
    async leave() { base.provide(undefined); infos.clear(); taskInfos.clear(); await settle() },
    async comeBack() { base.provide(base.instance); await settle(12) },
    /** The board plugin is disposed; reload applies it again over the same stored board, with taskSessions as given. */
    async unload() { base.stopRow(); infos.clear(); taskInfos.clear(); await settle() },
    async reload(taskSessionsNow) { await base.applyRow({ ...config, taskSessions: taskSessionsNow }); await settle(12) },
    /** The connection to that DSH is lost or back. */
    async connect(connected) { io.connected = connected; await w.observe() },
    /** The same DSH at another address: a new endpoint epoch. */
    async repoint(epoch) { io.epoch = epoch; await w.observe() },
    /** One owner route of the page. */
    async ownerPost(route, body) {
      const fetch = base.state.routes.get('POST ' + route)
      assert.ok(fetch, 'harness: route ' + route)
      const response = await fetch(new Request('http://localhost' + route, { method: 'POST', body: json(body), headers: { 'content-type': 'application/json' } }))
      const out = await response.json()
      await settle()
      return out
    },
    /** Records on the lanes that a session would get now: not handed, judged current. */
    deliverable: (list, mine) => list.filter((r) => r.handed === null && mine(r) && !io.held(r) && io.view().isCurrent(r) && !io.view().isObsolete(r)),
    laneOf: (taskId) => io.task.filter((r) => r.delivery.taskId === taskId),
    managerLane: (projectId, taskId) => io.project.filter((r) => r.delivery.projectId === projectId && (taskId === undefined || r.delivery.taskId === taskId || json(r).includes(taskId))),
    questions: () => [...io.waiting.values()].flatMap((provider) => clone(provider.questions?.list?.() ?? [])),
    /** The owner answers the one projected question on its card, as core reports it to the provider that projected it. */
    async ownerAnswers(selected = [QUESTION.options[0].label], custom) {
      const provider = [...io.waiting.values()].find((x) => (x.questions?.list?.() ?? []).length > 0)
      assert.ok(provider, 'precondition: a projected owner question')
      const [item] = provider.questions.list()
      await provider.questions.onAnswer({ cardId: item.cardId, questionId: item.question.id, selected, ...(custom === undefined ? {} : { custom }) })
      await settle()
      return item
    },
    frozen: () => json({ doc: base.doc(), task: io.task.map((r) => r.key), project: io.project.map((r) => r.key), main: base.state.mainWakes, order: io.order, reserve: base.taskCalls.reserve.length, ensure: base.taskCalls.ensure.length }),
  }
  await settle()
  return w
}

/** A task of Own running a two-step parallel stage, with its own session and an idle worker on each step. */
export async function procedureTask(w) {
  const out = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [{ title: next('procedure task'), goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background', status: 'in_progress', procedure: { name: 'fbtest inline', stages: [{ steps: [{ name: 'Left' }, { name: 'Right' }] }, { steps: [{ name: 'Later' }] }] } }] }), 'precondition: add')
  const id = out.created[0].id
  accepted(await w.act(P.own, W1.action.start, { taskId: id }), 'precondition: start')
  const [left, right] = w.task(id).procedure.stages[0].steps.map((s) => s.id)
  const workers = { left: 'session-fbtest-left-' + id, right: 'session-fbtest-right-' + id }
  await w.worker(id, workers.left, 'idle', { stepId: left })
  await w.worker(id, workers.right, 'idle', { stepId: right })
  await w.taskTurn(id)
  await w.taskTurn(id)
  return { id, left, right, workers, later: w.task(id).procedure.stages[1].steps[0].id }
}
/** A new work task's arguments. */
export const work = (extra = {}) => ({ title: next('work'), goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background', status: TB2A.status.inProgress, ...extra })
/** The tasks core was asked to ensure a session for, in order. */
export const ensured = (w) => w.taskCalls.ensure.map((call) => call.request.taskId)
/** Every session id core was ever asked for, for one task (over several boots of one board). */
export const sessionsOf = (worlds, taskId) => [...new Set(worlds.flatMap((w) => w.taskCalls.ensure.filter((c) => c.request.taskId === taskId).map((c) => c.request.sessionId)))]
/** Holds every ensure of world w until the returned release; core's own work then runs. */
export function holdEnsures(w) {
  const gate = Promise.withResolvers()
  const member = w.core.instance.taskSessions
  const { ensure } = member
  member.ensure = async (request) => { await gate.promise; return ensure(request) }
  return gate.resolve
}
const BOARD_ROUTE = '/api/fishball-taskboard/board'
/** leadFailure as the page's board and taskboard_read show it (undefined: absent); both must agree. */
export async function failureOf(w, id, manager = P.own) {
  const response = await w.state.routes.get('GET ' + BOARD_ROUTE)(new Request('http://localhost' + BOARD_ROUTE))
  const views = [(await response.json()).tasks, accepted(await w.manage(manager, W1.read, { taskIds: [id] })).tasks].map((tasks) => tasks.find((x) => x.id === id))
  for (const view of views) assert.ok(view, 'the task is shown')
  assert.deepEqual(views[0].leadFailure, views[1].leadFailure, 'the board and taskboard_read agree')
  return views[0].leadFailure
}
export function refused(out, code, field, label = '') {
  assert.equal(out?.ok, false, label + ' refused: ' + json(out))
  assert.equal(out.code, code, label + ' code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, label + ' field: ' + json(out))
  return out
}
export function accepted(out, label = '') { assert.equal(out?.ok, true, label + ' accepted: ' + json(out)); return out }
/** The records among got whose shown text carries words. */
export const withWords = (got, words) => got.filter((r) => r.text.includes(words))

/** The turn-finished event of worker session workerId, offered to the board as core does. */
export async function workerReturns(w, workerId, payload) {
  const source = { targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, serverName: TARGET.serverName, name: TARGET.name }
  const event = { source, eventId: next('event'), mailboxGeneration: 'fbtest-mailbox', sequence: 1, type: 'turn-finished', at: Date.now(), sourceSessionId: workerId, correlationId: null, payload: { sessionId: workerId, ...payload }, payloadDigest: 'fbtest-digest' }
  const { handler } = w.state.intercepts.filter(({ registration }) => registration.types.includes(event.type) && (registration.filter?.(event) ?? true))[0]
  await handler(event, { accept: async () => true, commit: async (send) => send(), release: async () => true })
  await w.settle(12)
}
