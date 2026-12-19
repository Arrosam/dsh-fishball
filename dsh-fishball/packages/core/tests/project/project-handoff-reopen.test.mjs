/**
 * PS1 review follow-up tests: project-handoff.js resumeForProject/checkReopen/resumeReopen over fake
 * agents, sessionPersistence, port and sessions (no real files/DSH home/network).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { PROJECT_BRIEF, PROJECT_SESSION, TASK_BRIEF } from '../../contracts/constants.js'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (rel) => importBound(path.join(SRC, rel))
const json = (value) => JSON.stringify(value)
const PREFIX = PROJECT_SESSION.sessionPrefix
const REOPEN = PROJECT_SESSION.reopenError
const expectedReserved = (requestId, position) =>
  PREFIX + createHash('sha256').update(requestId + '\u0000' + String(position)).digest('hex').slice(0, 32)
const missingLogError = () => Object.assign(new Error('session log not found'), { name: 'SessionPersistenceNotFoundError' })
const runtimeEvent = () => ({ type: 'user/message', data: { id: 'rt-ps1', role: 'user', content: [{ type: 'text', text: 'runtime' }], source: { kind: 'runtime-context' } } })

let createProjectHandoff, ProjectSessionError
before(async () => {
  const handoffMod = await load('manager/project-handoff.js')
  createProjectHandoff = handoffMod.createProjectHandoff
  ProjectSessionError = (await load('manager/project-session.js')).ProjectSessionError
})

function makeReopenWorld(t, options = {}) {
  const home = options.home ?? '/virtual/fbtest-ps1-reopen-home'
  const projectId = options.projectId ?? 'proj-A'
  const sessionId = options.sessionId ?? expectedReserved('req-A', 0)
  const messageId = PROJECT_BRIEF.messageIdPrefix + projectId
  const brief = options.brief ?? [{ type: 'text', text: 'Goal: reopen the Project' }]
  const cwd = path.join(home, 'fishball', 'projects', projectId)
  const clock = { n: 0 }
  const state = {
    home, projectId, sessionId, messageId, brief, cwd, clock,
    createCalls: [], resumeCalls: [], stateCalls: [], bindCalls: [], admittedCalls: [], followed: [], disposed: [], openCalls: [], closeCalls: 0,
    lives: new Map(), logs: new Map(), handles: new Map(), warnings: [],
    resumeError: undefined, resumeEvents: undefined, disposeError: undefined,
  }
  const step = (name, extra = {}) => { const seq = ++clock.n; state.order.push({ name, seq, ...extra }); return seq }
  state.order = []
  const makeHeader = (over = {}) => ({ id: sessionId, cwd, agentPreset: PROJECT_SESSION.preset, ...over })
  const makeRecord = (over = {}) => ({
    sessionId, status: 'active', handoff: { requestId: 'req-A', state: 'queued' }, messageId, ...over,
  })
  const briefEvent = ({ content = brief, id = messageId, projectId: pid = projectId, kind = PROJECT_BRIEF.sourceKind, role = 'user', type = 'user/message' } = {}) => ({
    type, data: { id, role, content: structuredClone(content), source: { kind, projectId: pid } },
  })
  function makeLive(id = sessionId, { events = [] } = {}) {
    return {
      id, status: 'idle',
      session: { id, header: makeHeader({ id }), snapshotEvents: () => [...events] },
      inbox: { nextStep: [], nextTurn: [], remove: () => false, prepend() {}, append() {} },
      followup(message) { state.followed.push(message) },
    }
  }
  const persistence = {
    async open(openedId, mode) {
      state.openCalls.push({ sessionId: openedId, mode })
      const entry = state.logs.get(openedId)
      if (entry === undefined) throw missingLogError()
      if (entry.openError) throw entry.openError
      return {
        header: entry.header,
        async read() { if (entry.readError) throw entry.readError; return { events: (entry.events ?? []).map((event) => event) } },
        async close() { state.closeCalls++ },
      }
    },
  }
  const sessions = {
    async create(request) {
      state.createCalls.push({ request, seq: step('sessions.create', { sessionId: request?.sessionId }) })
      const id = request?.sessionId
      const live = makeLive(id, { events: [] })
      const handle = {
        agent: live,
        async dispose() { state.disposed.push(id); step('dispose', { sessionId: id }); state.lives.delete(id); if (state.disposeError) throw state.disposeError },
      }
      state.handles.set(id, handle)
      state.lives.set(id, live)
      return { sessionId: id, handle }
    },
    async resume(request) {
      state.resumeCalls.push({ request, seq: step('sessions.resume', { sessionId: request?.sessionId }) })
      if (state.resumeError) throw state.resumeError
      const id = request?.sessionId
      const events = state.resumeEvents !== undefined ? state.resumeEvents : [runtimeEvent(), briefEvent()]
      const live = makeLive(id, { events })
      const handle = {
        agent: live,
        async dispose() { state.disposed.push(id); step('dispose', { sessionId: id }); state.lives.delete(id); if (state.disposeError) throw state.disposeError },
      }
      state.handles.set(id, handle)
      state.lives.set(id, live)
      return { sessionId: id, handle }
    },
  }
  const port = {
    projectHandoffState(pid) {
      state.stateCalls.push({ projectId: pid })
      return state.record
    },
    projectSessionIdFor(pid) {
      state.lookups.push({ kind: 'projectSessionIdFor', pid })
      return state.record?.sessionId ?? null
    },
    projectIdForSession(sid) {
      state.lookups.push({ kind: 'projectIdForSession', sid })
      return state.record?.sessionId === sid ? projectId : null
    },
    projectStanding(pid) {
      state.lookups.push({ kind: 'projectStanding', pid })
      if (state.record === null || state.record === undefined) return null
      return {
        projectId, projectSessionId: state.record.sessionId ?? null, status: state.record.status,
        handoff: state.record.handoff ?? null,
      }
    },
    async bindProjectSession(args) { state.bindCalls.push(args); return { ok: true, revision: 1 } },
    async projectBriefAdmitted(args) { state.admittedCalls.push(args); return { ok: true, settled: true } },
  }
  state.lookups = []
  state.port = port
  state.record = options.record === null ? null : makeRecord(options.record ?? {})
  state.sessions = sessions
  state.persistence = persistence
  state.services = new Map([
    ['profileContext', { home }],
    ['fs', { resolve: async (p) => p, processPath: (p) => p }],
    ['sessionPersistence', persistence],
    ['agents', { get: (id) => state.lives.get(id) }],
  ])
  if (options.omitPersistence) state.services.delete('sessionPersistence')
  const ctx = { get(name) { return state.services.get(name) } }
  state.ctx = ctx
  state.handoff = createProjectHandoff(ctx, {
    sessions, port: options.portFactory ?? (() => state.port), logger: { warn: (...args) => state.warnings.push(args) },
  })
  state.makeHeader = makeHeader
  state.makeRecord = makeRecord
  state.briefEvent = briefEvent
  state.makeLive = makeLive
  state.setValidLog = (over = {}) => {
    state.logs.set(sessionId, { header: makeHeader(), events: [runtimeEvent(), briefEvent()], ...over })
  }
  state.ensureRequest = (over = {}) => ({ projectId, sessionId, requestId: 'req-A', position: 0, brief: structuredClone(brief), ...over })
  // Default stored log/record for reopen checks; tests override explicitly when needed.
  state.setValidLog()
  return state
}

const reopenArgs = (world, over = {}) => ({ projectId: world.projectId, sessionId: world.sessionId, ...over })
const assertNoMutation = (world, label) => {
  assert.equal(world.createCalls.length, 0, label + ': no sessions.create')
  assert.equal(world.bindCalls.length, 0, label + ': no bind')
  assert.equal(world.admittedCalls.length, 0, label + ': no admission report')
}
const assertReopenError = async (promise, code, label) => {
  await assert.rejects(promise, (error) => {
    assert.equal(error?.name, 'ProjectSessionError', label + ': ProjectSessionError: ' + json(error?.stack))
    assert.equal(error instanceof ProjectSessionError, true, label + ': ProjectSessionError instance')
    assert.equal(error?.code, code, label + ': code ' + code + ', got ' + json(error?.code))
    return true
  }, label)
}

test('PS1 resumeForProject refusals: invalid/unsafe projectId, p_default, bad sessionId prefix, no port/projectHandoffState, bad record/status/state all return undefined with no storage or session work', async (t) => {
  const world = await makeReopenWorld(t)
  for (const projectId of ['', ' ', ' \t\n ', '.', '..', 'a/b', 'a\\b', '/', '\\', '../escape', '/tmp/ps', 7, null, undefined, true, {}, ['p']]) {
    assert.equal(await world.handoff.resumeForProject(reopenArgs(world, { projectId })), undefined, 'projectId ' + json(projectId))
  }
  assert.equal(await world.handoff.resumeForProject(reopenArgs(world, { projectId: 'p_default' })), undefined, 'p_default')
  for (const sessionId of ['', ' ', 'x', 'session-fishball-task-abc', 'session-fishball-other-a', null, 42, {}]) {
    assert.equal(await world.handoff.resumeForProject(reopenArgs(world, { sessionId })), undefined, 'sessionId ' + json(sessionId))
  }
  assert.equal(world.openCalls.length, 0, 'no storage opened for invalid arguments')
  assert.equal(world.resumeCalls.length, 0, 'no resume for invalid arguments')
  assertNoMutation(world, 'invalid arguments')
  // No port, and a port without projectHandoffState.
  {
    const noPort = await makeReopenWorld(t)
    noPort.port = undefined
    assert.equal(await noPort.handoff.resumeForProject(reopenArgs(noPort)), undefined, 'no port')
    assertNoMutation(noPort, 'no port')
    const noState = await makeReopenWorld(t)
    delete noState.port.projectHandoffState
    assert.equal(await noState.handoff.resumeForProject(reopenArgs(noState)), undefined, 'no projectHandoffState')
    assertNoMutation(noState, 'no projectHandoffState')
    assert.equal(noState.resumeCalls.length, 0)
  }
  // Unknown/wrong record, status start-failed or handoff reserved/failed.
  const recordRows = [
    ['null record', () => null],
    ['undefined record', () => undefined],
    ['wrong record.sessionId', (w) => w.makeRecord({ sessionId: expectedReserved('req-B', 0) })],
    ['null record.sessionId', (w) => w.makeRecord({ sessionId: null })],
    ['status start-failed', (w) => w.makeRecord({ status: 'start-failed', handoff: { requestId: 'req-A', state: 'queued' } })],
    ['handoff reserved', (w) => w.makeRecord({ handoff: { requestId: 'req-A', state: 'reserved' } })],
    ['handoff failed', (w) => w.makeRecord({ handoff: { requestId: 'req-A', state: 'failed' } })],
    ['handoff null', (w) => w.makeRecord({ handoff: null })],
  ]
  for (const [label, recordOf] of recordRows) {
    const w = await makeReopenWorld(t)
    w.record = recordOf(w)
    assert.equal(await w.handoff.resumeForProject(reopenArgs(w)), undefined, label)
    assertNoMutation(w, label)
    assert.equal(w.resumeCalls.length, 0, label + ': no resume')
  }
})

test('PS1 resumeForProject stored evidence: available+missing log returns undefined; foreign header or missing/foreign brief credential returns undefined', async (t) => {
  {
    const world = await makeReopenWorld(t)
    world.logs.clear()
    assert.equal(await world.handoff.resumeForProject(reopenArgs(world)), undefined, 'available store with no log')
    assert.equal(world.openCalls.length, 1, 'store was consulted')
    assert.equal(world.resumeCalls.length, 0, 'no resume without log evidence')
    assertNoMutation(world, 'missing log')
  }
  const headerRows = [
    ['missing header', (w) => undefined],
    ['null header', () => null],
    ['wrong id', (w) => w.makeHeader({ id: expectedReserved('req-B', 0) })],
    ['wrong project cwd', (w) => w.makeHeader({ cwd: path.join(w.home, 'fishball', 'projects', 'proj-other') })],
    ['task cwd', (w) => w.makeHeader({ cwd: path.join(w.home, 'fishball', 'tasks', 'task-1') })],
    ['relative cwd', (w) => w.makeHeader({ cwd: path.join('relative', 'fishball', 'projects', w.projectId) })],
    ['task preset', (w) => w.makeHeader({ agentPreset: 'fishball-task' })],
    ['main preset', (w) => w.makeHeader({ agentPreset: 'fishball' })],
    ['seeded', (w) => w.makeHeader({ isSeeded: true })],
    ['parent session', (w) => w.makeHeader({ parentSession: 'session-fishball-main' })],
    ['origin', (w) => w.makeHeader({ origin: 'subagent' })],
  ]
  for (const [label, headerOf] of headerRows) {
    const world = await makeReopenWorld(t)
    world.logs.set(world.sessionId, { header: headerOf(world), events: [world.briefEvent()] })
    assert.equal(await world.handoff.resumeForProject(reopenArgs(world)), undefined, label)
    assert.equal(world.resumeCalls.length, 0, label + ': no resume for a foreign header')
    assertNoMutation(world, label)
  }
  const credentialRows = [
    ['empty events', []],
    ['runtime only', [runtimeEvent()]],
    ['foreign project credential', (w) => [w.briefEvent({ projectId: 'proj-other' })]],
    ['foreign message id', (w) => [w.briefEvent({ id: PROJECT_BRIEF.messageIdPrefix + 'proj-other' })]],
    ['task brief kind', (w) => [w.briefEvent({ kind: TASK_BRIEF.sourceKind }) ]],
    ['assistant role', (w) => [w.briefEvent({ role: 'assistant' })]],
    ['wrong event type', (w) => [{ ...w.briefEvent(), type: 'assistant/message' }]],
  ]
  for (const [label, eventsOf] of credentialRows) {
    const world = await makeReopenWorld(t)
    const events = typeof eventsOf === 'function' ? eventsOf(world) : eventsOf
    world.logs.set(world.sessionId, { header: world.makeHeader(), events })
    assert.equal(await world.handoff.resumeForProject(reopenArgs(world)), undefined, label)
    assert.equal(world.resumeCalls.length, 0, label + ': no resume without the project brief credential')
    assertNoMutation(world, label)
  }
})

test('PS1 resumeForProject success: a live Project Agent is returned as-is without resuming; a valid stored log resumes the same id (no create) after header+credential verification', async (t) => {
  {
    const world = await makeReopenWorld(t)
    world.logs.clear()
    const live = world.makeLive(world.sessionId)
    world.lives.set(world.sessionId, live)
    assert.equal(await world.handoff.resumeForProject(reopenArgs(world)), live, 'live agent returned')
    assert.equal(world.resumeCalls.length, 0, 'live agent not resumed again')
    assertNoMutation(world, 'live agent')
  }
  for (const [label, handoffState] of [['queued', 'queued'], ['admitted', 'admitted']]) {
    const world = await makeReopenWorld(t, { record: { status: 'active', handoff: { requestId: 'req-A', state: handoffState } } })
    world.setValidLog()
    const resumed = await world.handoff.resumeForProject(reopenArgs(world))
    assert.ok(resumed, label + ': resumed agent returned')
    assert.equal(resumed.id, world.sessionId, label + ': same session id')
    assert.equal(resumed, world.lives.get(world.sessionId), label + ': live agent returned')
    assert.equal(world.resumeCalls.length, 1, label + ': sessions.resume called once')
    assert.equal(world.resumeCalls[0].request.sessionId, world.sessionId, label + ': resumes the same id')
    assert.equal(world.resumeCalls[0].request.projectId, world.projectId, label + ': role projectId passed')
    assert.equal(world.createCalls.length, 0, label + ': never creates a replacement')
  }
})

test('PS1 resumeForProject resume errors: non-logMissing errors propagate unchanged; SessionPersistenceNotFoundError returns undefined without create', async (t) => {
  {
    const world = await makeReopenWorld(t)
    const boom = new Error('resume failed unexpectedly')
    world.resumeError = boom
    await assert.rejects(world.handoff.resumeForProject(reopenArgs(world)), (error) => error === boom, 'non-logMissing resume error propagates')
    assert.equal(world.createCalls.length, 0, 'no create after resume failure')
  }
  {
    const world = await makeReopenWorld(t)
    world.resumeError = missingLogError()
    assert.equal(await world.handoff.resumeForProject(reopenArgs(world)), undefined, 'logMissing resume error returns undefined')
    assert.equal(world.resumeCalls.length, 1)
    assertNoMutation(world, 'logMissing resume')
  }
})

test('PS1 checkReopen success: active record with queued or admitted handoff and a valid stored log + project brief credential resolves void (no resume/create)', async (t) => {
  const rows = [
    ['active/queued', { status: 'active', handoff: { requestId: 'req-A', state: 'queued' } }],
    ['active/admitted', { status: 'active', handoff: { requestId: 'req-A', state: 'admitted' } }],
    ['active/queued bound:true', { status: 'active', handoff: { requestId: 'req-A', state: 'queued' }, bound: true }],
  ]
  for (const [label, record] of rows) {
    const world = await makeReopenWorld(t, { record })
    world.setValidLog()
    const result = await world.handoff.checkReopen(reopenArgs(world))
    assert.equal(result, undefined, label + ': void success')
    assert.equal(world.openCalls.length, 1, label + ': stored log read')
    assert.equal(world.resumeCalls.length, 0, label + ': no resume')
    assert.equal(world.createCalls.length, 0, label + ': no create')
  }
})

test('PS1 checkReopen mismatch: invalid/p_default projectId, bad sessionId, record session mismatch, status starting/start-failed or not-delivered handoff throw project-reopen-mismatch', async (t) => {
  for (const projectId of ['', ' ', ' \t\n ', '.', '..', 'a/b', 'a\\b', '/', '/tmp/ps', 7, null, undefined, true, {}, ['p']]) {
    const world = await makeReopenWorld(t)
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world, { projectId })), REOPEN.mismatch, 'projectId ' + json(projectId))
    assertNoMutation(world, 'projectId ' + json(projectId))
  }
  {
    const world = await makeReopenWorld(t)
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world, { projectId: 'p_default' })), REOPEN.mismatch, 'p_default mismatch')
    assertNoMutation(world, 'p_default')
  }
  for (const sessionId of ['', ' ', 'x', 'session-fishball-task-abc', null, 42, {}]) {
    const world = await makeReopenWorld(t)
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world, { sessionId })), REOPEN.mismatch, 'sessionId ' + json(sessionId))
    assertNoMutation(world, 'sessionId ' + json(sessionId))
  }
  const recordRows = [
    ['null record', (w) => null],
    ['undefined record', () => undefined],
    ['wrong record.sessionId', (w) => w.makeRecord({ sessionId: expectedReserved('req-B', 0) })],
    ['null record.sessionId', (w) => w.makeRecord({ sessionId: null })],
    ['status starting', (w) => w.makeRecord({ status: 'starting', handoff: { requestId: 'req-A', state: 'queued' } })],
    ['status start-failed', (w) => w.makeRecord({ status: 'start-failed', handoff: { requestId: 'req-A', state: 'queued' } })],
    ['handoff reserved', (w) => w.makeRecord({ handoff: { requestId: 'req-A', state: 'reserved' } })],
    ['handoff failed', (w) => w.makeRecord({ handoff: { requestId: 'req-A', state: 'failed' } })],
    ['handoff bound', (w) => w.makeRecord({ handoff: { requestId: 'req-A', state: 'bound' } })],
    ['handoff null', (w) => w.makeRecord({ handoff: null })],
  ]
  for (const [label, recordOf] of recordRows) {
    const world = await makeReopenWorld(t)
    world.record = recordOf(world)
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.mismatch, label)
    assertNoMutation(world, label)
  }
})

test('PS1 checkReopen port/persistence errors: missing port or projectHandoffState is project-reopen-unavailable; missing persistence service is project-reopen-log-unavailable', async (t) => {
  {
    const world = await makeReopenWorld(t)
    world.port = undefined
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.unavailable, 'no port')
    assertNoMutation(world, 'no port')
  }
  {
    const world = await makeReopenWorld(t)
    delete world.port.projectHandoffState
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.unavailable, 'port lacks projectHandoffState')
    assertNoMutation(world, 'missing projectHandoffState')
  }
  for (const [label, persistenceService] of [['service absent', undefined], ['service without open', {}]]) {
    const world = await makeReopenWorld(t)
    if (persistenceService === undefined) world.services.delete('sessionPersistence')
    else world.services.set('sessionPersistence', persistenceService)
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.logUnavailable, label)
    assertNoMutation(world, label)
  }
})

test('PS1 checkReopen logMissing/logUnreadable: missing log or open rejecting SessionPersistenceNotFoundError is log-missing; missing/wrong/foreign header, absent/foreign credential and persistence read/open failures are log-unreadable', async (t) => {
  // logMissing: no log entry (open throws SessionPersistenceNotFoundError) and explicit SessionPersistenceNotFoundError openError.
  {
    const world = await makeReopenWorld(t)
    world.logs.clear()
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.logMissing, 'missing log entry')
    assertNoMutation(world, 'missing log entry')
  }
  {
    const world = await makeReopenWorld(t)
    world.logs.set(world.sessionId, { openError: missingLogError() })
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.logMissing, 'open rejects SessionPersistenceNotFoundError')
    assertNoMutation(world, 'open logMissing')
  }
  const headerRows = [
    ['missing header', () => undefined],
    ['null header', () => null],
    ['wrong id', (w) => w.makeHeader({ id: expectedReserved('req-B', 0) })],
    ['wrong project cwd', (w) => w.makeHeader({ cwd: path.join(w.home, 'fishball', 'projects', 'proj-other') })],
    ['task cwd', (w) => w.makeHeader({ cwd: path.join(w.home, 'fishball', 'tasks', 'task-1') })],
    ['relative cwd', (w) => w.makeHeader({ cwd: path.join('relative', 'fishball', 'projects', w.projectId) })],
    ['task preset', (w) => w.makeHeader({ agentPreset: 'fishball-task' })],
    ['main preset', (w) => w.makeHeader({ agentPreset: 'fishball' })],
    ['seeded', (w) => w.makeHeader({ isSeeded: true })],
    ['parent session', (w) => w.makeHeader({ parentSession: 'session-fishball-main' })],
    ['origin', (w) => w.makeHeader({ origin: 'subagent' })],
  ]
  for (const [label, headerOf] of headerRows) {
    const world = await makeReopenWorld(t)
    world.logs.set(world.sessionId, { header: headerOf(world), events: [world.briefEvent()] })
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.logUnreadable, label)
    assertNoMutation(world, label)
  }
  const credentialRows = [
    ['credential absent', []],
    ['runtime only', [runtimeEvent()]],
    ['foreign project credential', (w) => [w.briefEvent({ projectId: 'proj-other' })]],
    ['foreign message id', (w) => [w.briefEvent({ id: PROJECT_BRIEF.messageIdPrefix + 'proj-other' })]],
    ['task brief kind', (w) => [w.briefEvent({ kind: TASK_BRIEF.sourceKind })]],
  ]
  for (const [label, eventsOf] of credentialRows) {
    const world = await makeReopenWorld(t)
    const events = typeof eventsOf === 'function' ? eventsOf(world) : eventsOf
    world.logs.set(world.sessionId, { header: world.makeHeader(), events })
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.logUnreadable, label)
    assertNoMutation(world, label)
  }
  {
    const world = await makeReopenWorld(t)
    world.logs.set(world.sessionId, { header: world.makeHeader(), readError: new Error('read failed') })
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.logUnreadable, 'persistence read throws')
    assertNoMutation(world, 'read throws')
  }
  {
    const world = await makeReopenWorld(t)
    world.logs.set(world.sessionId, { openError: new Error('open failed') })
    await assertReopenError(world.handoff.checkReopen(reopenArgs(world)), REOPEN.logUnreadable, 'persistence open throws')
    assertNoMutation(world, 'open throws')
  }
})

test('PS1 resumeReopen success: returns {ok:true, projectId, sessionId} and resumes the same id when valid (no create)', async (t) => {
  for (const [label, handoffState] of [['queued', 'queued'], ['admitted', 'admitted']]) {
    const world = await makeReopenWorld(t, { record: { status: 'active', handoff: { requestId: 'req-A', state: handoffState } } })
    world.setValidLog()
    const result = await world.handoff.resumeReopen(reopenArgs(world))
    assert.deepEqual(result, { ok: true, projectId: world.projectId, sessionId: world.sessionId }, label)
    assert.equal(world.resumeCalls.length, 1, label + ': resumed once')
    assert.equal(world.resumeCalls[0].request.sessionId, world.sessionId, label + ': same id resumed')
    assert.equal(world.resumeCalls[0].request.projectId, world.projectId, label + ': projectId passed')
    assert.equal(world.createCalls.length, 0, label + ': never creates a replacement')
    assert.deepEqual(world.disposed, [], label + ': nothing to dispose')
  }
})

test('PS1 resumeReopen owned live Agent: disposes the owned handle before resuming; refuses project-reopen-resume-failed when the live Agent is not the owned handle (never disposes or resumes)', async (t) => {
  // Owned live Agent created by handoff ensure: disposed before resume, then the same id is resumed.
  {
    const world = await makeReopenWorld(t, { record: { status: 'starting', handoff: { requestId: 'req-A', state: 'reserved' } } })
    world.logs.clear()
    const ensured = await world.handoff.ensure(world.ensureRequest())
    assert.deepEqual(ensured, { sessionId: world.sessionId, admitted: false, state: 'queued' }, 'harness: ensure created the owned session')
    assert.equal(world.createCalls.length, 1)
    const createdLive = world.lives.get(world.sessionId)
    world.record = world.makeRecord({ status: 'active', handoff: { requestId: 'req-A', state: 'queued' } })
    world.setValidLog()
    const result = await world.handoff.resumeReopen(reopenArgs(world))
    assert.deepEqual(result, { ok: true, projectId: world.projectId, sessionId: world.sessionId }, 'owned live disposed and resumed')
    assert.deepEqual(world.disposed, [world.sessionId], 'owned handle disposed once')
    const disposeSeq = world.order.findLast((entry) => entry.name === 'dispose').seq
    const resumeSeq = world.order.findLast((entry) => entry.name === 'sessions.resume').seq
    assert.ok(disposeSeq < resumeSeq, 'dispose precedes resume')
    assert.equal(world.resumeCalls.length, 1, 'resumed once after disposal')
    assert.equal(world.resumeCalls[0].request.sessionId, world.sessionId)
    assert.notEqual(world.lives.get(world.sessionId), createdLive, 'a new Agent resumed the same id')
    assert.equal(world.createCalls.length, 1, 'no replacement session created by reopen')
  }
  // A live Agent with no handle owned by this handoff is refused resumeFailed; it is neither disposed nor replaced.
  {
    const world = await makeReopenWorld(t)
    world.setValidLog()
    const foreignLive = world.makeLive(world.sessionId)
    world.lives.set(world.sessionId, foreignLive)
    await assertReopenError(world.handoff.resumeReopen(reopenArgs(world)), REOPEN.resumeFailed, 'live agent without an owned handle')
    assert.equal(world.resumeCalls.length, 0, 'foreign live is not resumed over')
    assert.deepEqual(world.disposed, [], 'foreign live is never disposed')
    assert.equal(world.lives.get(world.sessionId), foreignLive, 'foreign live Agent left in place')
    assertNoMutation(world, 'foreign live')
  }
  // A live Agent that differs from the owned handle's agent is also refused resumeFailed without disposing or resuming.
  {
    const world = await makeReopenWorld(t, { record: { status: 'starting', handoff: { requestId: 'req-A', state: 'reserved' } } })
    world.logs.clear()
    await world.handoff.ensure(world.ensureRequest())
    world.record = world.makeRecord({ status: 'active', handoff: { requestId: 'req-A', state: 'queued' } })
    world.setValidLog()
    const otherLive = world.makeLive(world.sessionId)
    world.lives.set(world.sessionId, otherLive)
    await assertReopenError(world.handoff.resumeReopen(reopenArgs(world)), REOPEN.resumeFailed, 'live agent is not the owned handle')
    assert.equal(world.resumeCalls.length, 0, 'not resumed')
    assert.deepEqual(world.disposed, [], 'nothing disposed when the live agent is not the owned handle')
    assert.equal(world.lives.get(world.sessionId), otherLive)
  }
})

test('PS1 resumeReopen errors: resume error or post-resume credential verification failure rejects project-reopen-resume-failed; SessionPersistenceNotFoundError maps to project-reopen-log-missing; missing sessions.resume is project-reopen-unavailable', async (t) => {
  {
    const world = await makeReopenWorld(t)
    world.setValidLog()
    world.resumeError = new Error('resume exploded')
    await assertReopenError(world.handoff.resumeReopen(reopenArgs(world)), REOPEN.resumeFailed, 'generic resume error')
    assert.equal(world.resumeCalls.length, 1)
    assert.equal(world.createCalls.length, 0)
  }
  {
    const world = await makeReopenWorld(t)
    world.setValidLog()
    world.resumeError = missingLogError()
    await assertReopenError(world.handoff.resumeReopen(reopenArgs(world)), REOPEN.logMissing, 'SessionPersistenceNotFoundError resume error')
    assert.equal(world.createCalls.length, 0)
  }
  for (const [label, resumeEvents] of [['no credential after resume', []], ['runtime only after resume', [runtimeEvent()]], ['foreign project credential after resume', (w) => [w.briefEvent({ projectId: 'proj-other' })]], ['foreign kind after resume', (w) => [w.briefEvent({ kind: TASK_BRIEF.sourceKind })]]]) {
    const world = await makeReopenWorld(t)
    world.setValidLog()
    world.resumeEvents = typeof resumeEvents === 'function' ? resumeEvents(world) : resumeEvents
    await assertReopenError(world.handoff.resumeReopen(reopenArgs(world)), REOPEN.resumeFailed, label)
    assert.equal(world.resumeCalls.length, 1, label + ': resumed once')
    assert.equal(world.createCalls.length, 0, label + ': no replacement')
  }
  {
    const world = await makeReopenWorld(t)
    world.setValidLog()
    delete world.sessions.resume
    await assertReopenError(world.handoff.resumeReopen(reopenArgs(world)), REOPEN.unavailable, 'sessions.resume absent')
    assert.equal(world.createCalls.length, 0)
  }
})
