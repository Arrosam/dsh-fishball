/**
 * PS1 independent tests: manager/project-handoff.js over fake sessions, port, agent registry, persistence,
 * fs and profileContext (no real files, no DSH home, no network). Written from the PS1 requirements and
 * contracts/index.d.ts; covers the reentrant once-only Project brief handoff and fail-closed paths.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { PROJECT_BRIEF, PROJECT_SESSION } from '../../contracts/constants.js'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (rel) => importBound(path.join(SRC, rel))
const json = (value) => JSON.stringify(value)
const PREFIX = PROJECT_SESSION.sessionPrefix
const PRESET = PROJECT_SESSION.preset
const expectedReserved = (requestId, position) =>
  PREFIX + createHash('sha256').update(requestId + '\u0000' + String(position)).digest('hex').slice(0, 32)
const runtimeEvent = () => ({ type: 'user/message', data: { id: 'rt-handoff', role: 'user', content: [{ type: 'text', text: 'runtime' }], source: { kind: 'runtime-context' } } })

async function makeWorld(t, options = {}) {
  const { createProjectBriefGate } = await load('manager/project-brief-gate.js')
  const home = options.home ?? '/virtual/fbtest-ps1-handoff-home'
  const projectId = options.projectId ?? 'proj-A'
  const requestId = options.requestId ?? 'req-A'
  const position = options.position ?? 0
  const reserved = expectedReserved(requestId, position)
  const messageId = PROJECT_BRIEF.messageIdPrefix + projectId
  const brief = options.brief ?? [{ type: 'text', text: 'Goal: ship the Project' }]
  const cwd = path.join(home, 'fishball', 'projects', projectId)
  const clock = { n: 0 }
  const state = {
    home, projectId, requestId, position, reserved, messageId, brief, cwd, clock,
    createCalls: [], resumeCalls: [], stateCalls: [], bindCalls: [], admittedCalls: [], followups: [], disposed: [], warnings: [],
    lives: new Map(), logs: new Map(), handles: new Map(), openCalls: [], closeCalls: 0,
    followupError: options.followupError,
  }
  const step = (name, extra = {}) => { const entry = { name, seq: ++clock.n, ...extra }; return entry.seq }
  const makeHeader = (over = {}) => ({ id: reserved, cwd, agentPreset: PRESET, ...over })
  const makeRecord = (over = {}) => ({
    sessionId: reserved, status: 'starting',
    handoff: over.handoff !== undefined ? over.handoff : { requestId, state: 'reserved' },
    messageId, ...over,
  })
  const briefEvent = ({ content = brief, id = messageId, projectId: pid = projectId, kind = PROJECT_BRIEF.sourceKind, role = 'user', type = 'user/message' } = {}) => ({
    type, data: { id, role, content: structuredClone(content), source: { kind, projectId: pid } },
  })
  const makeInbox = ({ nextStep = [], nextTurn = [] } = {}) => {
    const laneOf = (lane) => (lane === 'next-step' ? 'nextStep' : 'nextTurn')
    return {
      nextStep: [...nextStep], nextTurn: [...nextTurn], ops: [],
      remove(id) {
        let removed = false
        for (const lane of ['nextStep', 'nextTurn']) {
          const before = this[lane].length
          this[lane] = this[lane].filter((item) => item?.id !== id)
          if (before !== this[lane].length) removed = true
        }
        this.ops.push({ op: 'remove', id, removed })
        return removed
      },
      prepend(lane, item) { this[laneOf(lane)].unshift(item); this.ops.push({ op: 'prepend', lane, id: item.id }) },
      append(lane, item) { this[laneOf(lane)].push(item); this.ops.push({ op: 'append', lane, id: item.id }) },
    }
  }
  function makeLive(sessionId, { events = [], status = 'idle', inbox = makeInbox() } = {}) {
    const box = { events: [...events], delivered: [], inbox }
    const live = {
      id: sessionId, status,
      session: { id: sessionId, header: makeHeader({ id: sessionId }), snapshotEvents: () => [...box.events] },
      inbox,
      followup(message) {
        if (state.followupError) throw state.followupError
        const seq = step('followup', { id: message?.id })
        state.followups.push({ message, seq })
        box.delivered.push(message)
      },
      _box: box,
    }
    return live
  }
  const persistence = {
    async open(sessionId, mode) {
      state.openCalls.push({ sessionId, mode })
      const entry = state.logs.get(sessionId)
      if (entry === undefined) { const error = new Error('no session log ' + sessionId); error.name = 'SessionPersistenceNotFoundError'; throw error }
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
      const live = makeLive(id)
      const handle = {
        agent: live,
        async dispose() { state.disposed.push(id); step('dispose', { sessionId: id }); state.lives.delete(id) },
      }
      state.handles.set(id, handle)
      state.lives.set(id, live)
      return { sessionId: id, handle }
    },
    async resume(request) {
      state.resumeCalls.push({ request, seq: step('sessions.resume', { sessionId: request?.sessionId }) })
      const id = request?.sessionId
      const live = state.lives.get(id) ?? makeLive(id)
      const handle = {
        agent: live,
        async dispose() { state.disposed.push(id); step('dispose', { sessionId: id }); state.lives.delete(id) },
      }
      state.handles.set(id, handle)
      state.lives.set(id, live)
      return { sessionId: id, handle }
    },
  }
  const port = {
    projectHandoffState(pid) {
      state.stateCalls.push({ projectId: pid })
      step('projectHandoffState')
      return state.record
    },
    async bindProjectSession(args) {
      state.bindCalls.push({ args, seq: step('bindProjectSession', { projectId: args?.projectId }) })
      if (options.bindThrows) throw options.bindThrows
      return options.bindAnswer !== undefined ? options.bindAnswer : { ok: true, revision: 1 }
    },
    async projectBriefAdmitted(args) {
      state.admittedCalls.push({ args, seq: step('projectBriefAdmitted') })
      return options.admittedAnswer !== undefined ? options.admittedAnswer : { ok: true, settled: true }
    },
  }
  state.port = port
  state.record = options.record === null ? null : makeRecord(options.record ?? {})
  if (options.log !== undefined) state.logs.set(reserved, options.log)
  const services = new Map([
    ['profileContext', { home }],
    ['fs', { resolve: async (p) => p, processPath: (p) => p }],
    ['sessionPersistence', persistence],
    ['agents', { get: (id) => state.lives.get(id) }],
  ])
  const ctx = { get(name) { return services.get(name) } }
  const gate = options.omitGate ? undefined : createProjectBriefGate()
  const handoff = createProjectHandoff(ctx, {
    sessions, port: options.portFactory ?? (() => state.port), gate, logger: { warn: (...args) => state.warnings.push(args) },
  })
  const request = (over = {}) => ({ projectId, sessionId: reserved, requestId, position, brief: structuredClone(brief), ...over })
  const expectedBriefMessage = (pid = projectId) => ({
    id: PROJECT_BRIEF.messageIdPrefix + pid, role: 'user', content: brief, source: { kind: PROJECT_BRIEF.sourceKind, projectId: pid },
  })
  state.sessions = sessions
  state.persistence = persistence
  state.ctx = ctx
  state.gate = gate
  state.handoff = handoff
  state.request = request
  state.makeHeader = makeHeader
  state.makeRecord = makeRecord
  state.briefEvent = briefEvent
  state.expectedBriefMessage = expectedBriefMessage
  state.makeLive = makeLive
  return state
}

let createProjectHandoff
before(async () => {
  const mod = await load('manager/project-handoff.js')
  createProjectHandoff = mod.createProjectHandoff
  assert.ok('PROJECT_HANDOFF' in mod, 'project-handoff exports PROJECT_HANDOFF')
  assert.equal(typeof mod.createProjectHandoff, 'function')
  assert.equal(Object.isFrozen(mod.PROJECT_HANDOFF), true)
})

test('PS1 project handoff shape/reserve: frozen {reserve,ensure,resumeForProject,checkReopen,resumeReopen,readLog}; reserve is deterministic under the reserved Project id', async (t) => {
  const world = await makeWorld(t)
  assert.equal(Object.isFrozen(world.handoff), true)
  assert.deepEqual(Object.keys(world.handoff).sort(), ['checkReopen', 'ensure', 'readLog', 'reserve', 'resumeForProject', 'resumeReopen'])
  for (const [name, fn] of Object.entries(world.handoff)) assert.equal(typeof fn, 'function', name)
  assert.deepEqual(world.handoff.reserve({ requestId: 'req-A', position: 0 }), { sessionId: world.reserved })
  assert.deepEqual(world.handoff.reserve({ requestId: 'req-A', position: 3 }), { sessionId: expectedReserved('req-A', 3) })
  assert.deepEqual(world.handoff.reserve({ requestId: ' req-A ', position: 0 }), { sessionId: expectedReserved(' req-A ', 0) })
  for (const [label, request] of [['blank requestId', { requestId: ' ', position: 0 }], ['negative position', { requestId: 'r', position: -1 }], ['fractional position', { requestId: 'r', position: 0.5 }]]) {
    assert.throws(() => world.handoff.reserve(request), TypeError, label)
  }
})

test('PS1 project handoff happy path: reserved or start-failed/failed with no log creates, binds before delivering, reports queued; exact brief message and reserved id; no sandbox/model here', async (t) => {
  const rows = [
    ['reserved/starting', { status: 'starting', handoff: { requestId: 'req-A', state: 'reserved' } }],
    ['failed/start-failed retry', { status: 'start-failed', handoff: { requestId: 'req-A', state: 'failed', lastError: 'project-session-unbound' } }],
  ]
  for (const [label, record] of rows) {
    const world = await makeWorld(t, { record })
    const result = await world.handoff.ensure(world.request())
    assert.deepEqual(result, { sessionId: world.reserved, admitted: false, state: 'queued' }, label)
    assert.ok(world.stateCalls.length >= 1, label + ': projectHandoffState read')
    assert.equal(world.stateCalls[0].projectId, world.projectId, label + ': state read for the Project')
    assert.equal(world.createCalls.length, 1, label + ': one blank session created')
    const created = world.createCalls[0].request
    assert.equal(created.sessionId, world.reserved, label + ': reserved id used')
    assert.equal(created.projectId, world.projectId, label + ': projectId passed')
    if (Object.hasOwn(created, 'cwd')) assert.equal(created.cwd, world.cwd, label + ': project folder cwd')
    assert.equal(created.taskId, undefined, label + ': no taskId on a project session request')
    assert.equal(world.resumeCalls.length, 0, label + ': no resume on fresh create')
    assert.equal(world.bindCalls.length, 1, label + ': bound once')
    assert.deepEqual(world.bindCalls[0].args, { projectId: world.projectId, projectSessionId: world.reserved }, label + ': bindProjectSession args')
    assert.deepEqual(Object.keys(world.bindCalls[0].args).sort(), ['projectId', 'projectSessionId'], label + ': exact bind keys')
    assert.equal(world.followups.length, 1, label + ': brief followed up once')
    const delivered = world.followups[0].message
    assert.deepEqual({ id: delivered.id, role: delivered.role, content: delivered.content, source: { ...delivered.source } }, world.expectedBriefMessage(), label + ': exact project brief message')
    assert.equal(delivered.id, PROJECT_BRIEF.messageIdPrefix + world.projectId, label + ': message id prefix + projectId')
    assert.equal(delivered.source.kind, 'fishball-project-brief', label + ': source kind')
    assert.equal(delivered.source.projectId, world.projectId, label + ': source projectId')
    assert.ok(world.bindCalls[0].seq < world.followups[0].seq, label + ': bind before delivering the brief')
    assert.equal(world.admittedCalls.length, 0, label + ': queued is not reported admitted')
    assert.equal(world.disposed.length, 0, label)
  }
})

test('PS1 project handoff gate omitted: default gate still arms/settles and the same once-only handoff works', async (t) => {
  const world = await makeWorld(t, { omitGate: true })
  const result = await world.handoff.ensure(world.request())
  assert.deepEqual(result, { sessionId: world.reserved, admitted: false, state: 'queued' })
  assert.equal(world.createCalls.length, 1)
  assert.equal(world.followups.length, 1)
})

test('PS1 project handoff retry/restart admitted: an exact brief credential already in live or stored history returns admitted once without create/resume/re-send, and reports projectBriefAdmitted', async (t) => {
  // Live retry after the first queued ensure: the brief is admitted in the live history.
  {
    const world = await makeWorld(t)
    const first = await world.handoff.ensure(world.request())
    assert.deepEqual(first, { sessionId: world.reserved, admitted: false, state: 'queued' })
    const live = world.lives.get(world.reserved)
    live._box.events.push(world.briefEvent())
    const second = await world.handoff.ensure(world.request())
    assert.deepEqual(second, { sessionId: world.reserved, admitted: true, state: 'admitted' }, 'retry returns admitted')
    assert.equal(world.createCalls.length, 1, 'no second session created')
    assert.equal(world.resumeCalls.length, 0, 'no resume needed for a live agent')
    assert.equal(world.followups.length, 1, 'brief is not re-sent after admission')
    assert.equal(world.disposed.length, 0)
    assert.equal(world.admittedCalls.length, 1, 'admission reported to the port')
    assert.deepEqual(world.admittedCalls[0].args, { projectId: world.projectId, sessionId: world.reserved, messageId: world.messageId })
    assert.deepEqual(Object.keys(world.admittedCalls[0].args).sort(), ['messageId', 'projectId', 'sessionId'])
    for (const bind of world.bindCalls) assert.deepEqual(bind.args, { projectId: world.projectId, projectSessionId: world.reserved })
  }
  // Restart over a stored log with the exact brief already admitted: no live agent, no create, no resume, no brief.
  const rows = [
    ['starting/queued', { status: 'starting', handoff: { requestId: 'req-A', state: 'queued' } }],
    ['starting/reserved-with-admitted-log', { status: 'starting', handoff: { requestId: 'req-A', state: 'reserved' } }],
    ['active/admitted', { status: 'active', handoff: { requestId: 'req-A', state: 'admitted' } }],
  ]
  for (const [label, record] of rows) {
    const world = await makeWorld(t, { record })
    world.logs.set(world.reserved, { header: world.makeHeader(), events: [runtimeEvent(), world.briefEvent()] })
    const result = await world.handoff.ensure(world.request())
    assert.deepEqual(result, { sessionId: world.reserved, admitted: true, state: 'admitted' }, label)
    assert.equal(world.createCalls.length, 0, label + ': no recreation on restart')
    assert.equal(world.resumeCalls.length, 0, label + ': admitted log needs no resume')
    assert.equal(world.followups.length, 0, label + ': no second send')
    assert.equal(world.disposed.length, 0, label)
    assert.equal(world.admittedCalls.length, 1, label + ': admission reported')
    assert.deepEqual(world.admittedCalls[0].args, { projectId: world.projectId, sessionId: world.reserved, messageId: world.messageId }, label)
    for (const bind of world.bindCalls) assert.deepEqual(bind.args, { projectId: world.projectId, projectSessionId: world.reserved }, label)
  }
})

test('PS1 project handoff lost log fails closed: bound/queued/admitted record or active status with no log rejects and never creates (zero create)', async (t) => {
  const rows = [
    ['starting/bound', { status: 'starting', handoff: { requestId: 'req-A', state: 'bound' } }],
    ['starting/queued', { status: 'starting', handoff: { requestId: 'req-A', state: 'queued' } }],
    ['starting/admitted', { status: 'starting', handoff: { requestId: 'req-A', state: 'admitted' } }],
    ['starting/failed-without-start-failed-status', { status: 'starting', handoff: { requestId: 'req-A', state: 'failed' } }],
    ['active/reserved', { status: 'active', handoff: { requestId: 'req-A', state: 'reserved' } }],
    ['active/bound', { status: 'active', handoff: { requestId: 'req-A', state: 'bound' } }],
    ['active/queued', { status: 'active', handoff: { requestId: 'req-A', state: 'queued' } }],
    ['active/admitted', { status: 'active', handoff: { requestId: 'req-A', state: 'admitted' } }],
  ]
  for (const [label, record] of rows) {
    const world = await makeWorld(t, { record })
    await assert.rejects(world.handoff.ensure(world.request()), Error, label)
    assert.equal(world.createCalls.length, 0, label + ': never calls sessions.create')
    assert.equal(world.resumeCalls.length, 0, label + ': never resumes')
    assert.equal(world.bindCalls.length, 0, label + ': never binds')
    assert.equal(world.followups.length, 0, label + ': no brief delivered')
    assert.equal(world.admittedCalls.length, 0, label + ': nothing reported admitted')
  }
})

test('PS1 project handoff existing log in reserved/start-failed never recreates: verifies header and resumes the same id, binds before delivering the brief', async (t) => {
  const rows = [
    ['reserved/starting', { status: 'starting', handoff: { requestId: 'req-A', state: 'reserved' } }],
    ['failed/start-failed', { status: 'start-failed', handoff: { requestId: 'req-A', state: 'failed' } }],
  ]
  for (const [label, record] of rows) {
    const world = await makeWorld(t, { record })
    world.logs.set(world.reserved, { header: world.makeHeader(), events: [runtimeEvent()] })
    const result = await world.handoff.ensure(world.request())
    assert.deepEqual(result, { sessionId: world.reserved, admitted: false, state: 'queued' }, label)
    assert.equal(world.createCalls.length, 0, label + ': an existing log is never recreated')
    assert.equal(world.resumeCalls.length, 1, label + ': existing reserved session is resumed')
    const resumed = world.resumeCalls[0].request
    assert.equal(resumed.sessionId, world.reserved, label + ': same reserved id resumed')
    assert.equal(resumed.projectId, world.projectId, label + ': projectId passed to resume')
    assert.equal(world.bindCalls.length, 1, label + ': bound')
    assert.deepEqual(world.bindCalls[0].args, { projectId: world.projectId, projectSessionId: world.reserved }, label)
    assert.equal(world.followups.length, 1, label + ': brief delivered once')
    const delivered = world.followups[0].message
    assert.deepEqual({ id: delivered.id, role: delivered.role, content: delivered.content, source: { ...delivered.source } }, world.expectedBriefMessage(), label)
    assert.ok(world.bindCalls[0].seq < world.followups[0].seq, label + ': bind precedes brief')
    assert.equal(world.admittedCalls.length, 0, label)
  }
})

test('PS1 project handoff foreign/mismatched log header fails closed with project-session-mismatch: never create/resume/bind/deliver/report', async (t) => {
  const base = (world) => world.makeHeader()
  const headerRows = [
    ['other session id', (world) => ({ ...base(world), id: expectedReserved('req-other', 0) })],
    ['another project cwd', (world) => ({ ...base(world), cwd: path.join(world.home, 'fishball', 'projects', 'proj-other') })],
    ['task folder cwd', (world) => ({ ...base(world), cwd: path.join(world.home, 'fishball', 'tasks', 'task-1') })],
    ['relative cwd', (world) => ({ ...base(world), cwd: path.join('relative', 'fishball', 'projects', world.projectId) })],
    ['task preset', (world) => ({ ...base(world), agentPreset: 'fishball-task' })],
    ['main preset', (world) => ({ ...base(world), agentPreset: 'fishball' })],
    ['seeded header', (world) => ({ ...base(world), isSeeded: true })],
    ['parent session', (world) => ({ ...base(world), parentSession: 'session-fishball-main' })],
    ['origin set', (world) => ({ ...base(world), origin: 'subagent' })],
  ]
  for (const [label, headerOf] of headerRows) {
    const world = await makeWorld(t)
    world.logs.set(world.reserved, { header: headerOf(world), events: [] })
    await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.mismatch, label + ': mismatch code')
    assert.equal(world.createCalls.length, 0, label)
    assert.equal(world.resumeCalls.length, 0, label)
    assert.equal(world.bindCalls.length, 0, label)
    assert.equal(world.followups.length, 0, label)
    assert.equal(world.admittedCalls.length, 0, label)
  }
  // A foreign header with an exact brief event still fails closed: no admission reported.
  const world = await makeWorld(t)
  world.logs.set(world.reserved, { header: { ...world.makeHeader(), agentPreset: 'fishball-task' }, events: [world.briefEvent()] })
  await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.mismatch)
  assert.equal(world.createCalls.length, 0)
  assert.equal(world.resumeCalls.length, 0)
  assert.equal(world.followups.length, 0)
  assert.equal(world.admittedCalls.length, 0)
})

test('PS1 project handoff existing brief credential that is not exact fails closed with mismatch: never create/resume/bind/deliver/report', async (t) => {
  const variants = [
    ['changed text', [{ type: 'text', text: 'changed brief' }]],
    ['extra block', [{ type: 'text', text: 'Goal: ship the Project' }, { type: 'text', text: 'extra' }]],
    ['empty content', []],
  ]
  for (const [label, content] of variants) {
    const world = await makeWorld(t)
    world.logs.set(world.reserved, { header: world.makeHeader(), events: [runtimeEvent(), world.briefEvent({ content })] })
    await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.mismatch, label)
    assert.equal(world.createCalls.length, 0, label)
    assert.equal(world.resumeCalls.length, 0, label)
    assert.equal(world.bindCalls.length, 0, label)
    assert.equal(world.followups.length, 0, label)
    assert.equal(world.admittedCalls.length, 0, label)
  }
})

test('PS1 project handoff bind failure disposes the new session and sends no brief; refusal code passed through, missing/malformed bind is unbound/unavailable', async (t) => {
  const rows = [
    ['refusal code', { bindAnswer: { ok: false, code: 'project-not-found' } }, 'project-not-found'],
    ['refusal unbound code', { bindAnswer: { ok: false, code: PROJECT_BRIEF.refusal.unbound } }, PROJECT_BRIEF.refusal.unbound],
    ['refusal with field', { bindAnswer: { ok: false, code: 'project-not-allowed', field: 'project' } }, 'project-not-allowed'],
    ['malformed null', { bindAnswer: null }, PROJECT_BRIEF.refusal.unbound],
    ['malformed ok string', { bindAnswer: { ok: 'true' } }, PROJECT_BRIEF.refusal.unbound],
    ['malformed empty object', { bindAnswer: {} }, PROJECT_BRIEF.refusal.unbound],
    ['throwing bind', { bindThrows: new Error('bind boom') }, PROJECT_BRIEF.refusal.unbound],
  ]
  for (const [label, options, expectedCode] of rows) {
    const world = await makeWorld(t, options)
    await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === expectedCode, label + ': expected code ' + expectedCode)
    assert.equal(world.createCalls.length, 1, label + ': session was created first')
    assert.equal(world.bindCalls.length, 1, label + ': bind attempted once')
    assert.deepEqual(world.bindCalls[0].args, { projectId: world.projectId, projectSessionId: world.reserved }, label)
    assert.deepEqual(world.disposed, [world.reserved], label + ': the unbound new session was disposed once')
    assert.equal(world.followups.length, 0, label + ': no brief delivered')
    assert.equal(world.admittedCalls.length, 0, label)
    const live = world.lives.get(world.reserved)
    if (live !== undefined) {
      assert.deepEqual(live._box.delivered, [], label + ': no followup reached the agent')
      assert.equal(live._box.events.some((event) => event?.data?.id === world.messageId), false, label + ': no brief event admitted')
    }
  }
  // No bindProjectSession on the port: unavailable, the created session is disposed, no brief.
  {
    const world = await makeWorld(t)
    delete world.port.bindProjectSession
    await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.unavailable, 'missing bind method')
    assert.equal(world.createCalls.length, 1)
    assert.deepEqual(world.disposed, [world.reserved])
    assert.equal(world.followups.length, 0)
    assert.equal(world.admittedCalls.length, 0)
  }
})

test('PS1 project handoff refusal/p_default/input EP/BVA: p_default refused default-project; blanks, unsafe ids, bad brief/reservation rejected before any session work', async (t) => {
  // p_default is refused with default-project before any session or brief work, even when the port has a matching record.
  {
    const world = await makeWorld(t, { projectId: 'p_default' })
    await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === 'default-project', 'p_default refusal')
    assert.equal(world.createCalls.length, 0)
    assert.equal(world.resumeCalls.length, 0)
    assert.equal(world.bindCalls.length, 0)
    assert.equal(world.followups.length, 0)
    assert.equal(world.admittedCalls.length, 0)
  }
  const invalidProjectIds = ['', ' ', ' \t\n ', '.', '..', 'a/b', 'a\\b', '/', '\\', '../escape', '/tmp/ps', 7, null, true, {}, ['p']]
  for (const projectId of invalidProjectIds) {
    const world = await makeWorld(t)
    await assert.rejects(world.handoff.ensure(world.request({ projectId })), (error) => error instanceof TypeError, 'projectId ' + json(projectId))
    assert.equal(world.createCalls.length, 0, 'projectId ' + json(projectId))
    assert.equal(world.resumeCalls.length, 0)
    assert.equal(world.bindCalls.length, 0)
    assert.equal(world.followups.length, 0)
  }
  for (const brief of [[], 'brief', null, undefined, { type: 'text', text: 'x' }]) {
    const world = await makeWorld(t)
    await assert.rejects(world.handoff.ensure(world.request({ brief })), (error) => error instanceof TypeError, 'brief ' + json(brief))
    assert.equal(world.createCalls.length, 0, 'brief ' + json(brief))
    assert.equal(world.resumeCalls.length, 0)
    assert.equal(world.bindCalls.length, 0)
  }
  const badReservations = [
    ['wrong reserved id', { sessionId: expectedReserved('req-A', 1) }],
    ['other request reserved id', { sessionId: expectedReserved('req-other', 0) }],
    ['blank requestId', { requestId: ' ' }],
    ['negative position', { position: -1 }],
    ['fractional position', { position: 1.5 }],
    ['unsafe position', { position: Number.MAX_SAFE_INTEGER + 1 }],
  ]
  for (const [label, over] of badReservations) {
    const world = await makeWorld(t)
    await assert.rejects(world.handoff.ensure(world.request(over)), (error) => error instanceof TypeError, label)
    assert.equal(world.createCalls.length, 0, label)
    assert.equal(world.resumeCalls.length, 0, label)
    assert.equal(world.bindCalls.length, 0, label)
    assert.equal(world.followups.length, 0, label)
  }
})

test('PS1 project handoff record verification DT: missing/malformed/mismatched committed state rejects with no session work; missing port is project-session-unavailable', async (t) => {
  const recordRows = [
    ['null state record', (world) => null],
    ['undefined state record', () => undefined],
    ['null sessionId', (world) => world.makeRecord({ sessionId: null })],
    ['other sessionId', (world) => world.makeRecord({ sessionId: expectedReserved('req-A', 1) })],
    ['null handoff', (world) => world.makeRecord({ handoff: null })],
    ['other requestId', (world) => world.makeRecord({ handoff: { requestId: 'req-other', state: 'reserved' } })],
    ['unknown handoff state', (world) => world.makeRecord({ handoff: { requestId: 'req-A', state: 'bogus' } })],
    ['handoff missing state', (world) => world.makeRecord({ handoff: { requestId: 'req-A' } })],
    ['handoff missing requestId', (world) => world.makeRecord({ handoff: { state: 'reserved' } })],
    ['wrong messageId', (world) => world.makeRecord({ messageId: PROJECT_BRIEF.messageIdPrefix + 'other' })],
    ['missing messageId', (world) => world.makeRecord({ messageId: undefined })],
    ['unknown status', (world) => world.makeRecord({ status: 'bogus' })],
  ]
  for (const [label, recordOf] of recordRows) {
    const world = await makeWorld(t)
    world.record = recordOf(world)
    await assert.rejects(world.handoff.ensure(world.request()), Error, label)
    assert.equal(world.createCalls.length, 0, label + ': no create')
    assert.equal(world.resumeCalls.length, 0, label + ': no resume')
    assert.equal(world.bindCalls.length, 0, label + ': no bind')
    assert.equal(world.followups.length, 0, label + ': no brief')
    assert.equal(world.admittedCalls.length, 0, label + ': no admitted report')
  }
  {
    const world = await makeWorld(t, { portFactory: () => undefined })
    await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.unavailable, 'no port')
    assert.equal(world.createCalls.length, 0, 'no port')
    assert.equal(world.resumeCalls.length, 0, 'no port')
    assert.equal(world.bindCalls.length, 0, 'no port')
    assert.equal(world.followups.length, 0, 'no port')
  }
  {
    const world = await makeWorld(t)
    delete world.port.projectHandoffState
    await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.unavailable, 'port without projectHandoffState')
    assert.equal(world.createCalls.length, 0, 'no projectHandoffState')
    assert.equal(world.resumeCalls.length, 0, 'no projectHandoffState')
    assert.equal(world.bindCalls.length, 0, 'no projectHandoffState')
    assert.equal(world.followups.length, 0, 'no projectHandoffState')
  }
})

test('PS1 project handoff undelivered brief: bind ok but followup throws rejects project-brief-undelivered with no admission report and no second session', async (t) => {
  const world = await makeWorld(t)
  world.followupError = new Error('followup refused')
  await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.undelivered)
  assert.equal(world.createCalls.length, 1)
  assert.equal(world.bindCalls.length, 1)
  assert.equal(world.admittedCalls.length, 0)
  assert.equal(world.followups.length, 0)
})

test('PS1 project handoff bound marker: failed/start-failed + bound:true with no log fails closed project-session-log-missing (zero create/bind/followup/report); bound absent retries once; post-bind states bound/queued/admitted never recreate', async (t) => {
  // A committed bound marker with a failed/start-failed record is a post-bind lost log: fail closed, never recreate.
  {
    const world = await makeWorld(t, { record: { status: 'start-failed', handoff: { requestId: 'req-A', state: 'failed', lastError: 'project-session-unbound' }, bound: true } })
    await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.logMissing, 'bound:true lost log code project-session-log-missing')
    assert.equal(world.createCalls.length, 0, 'no sessions.create with bound:true')
    assert.equal(world.resumeCalls.length, 0, 'no sessions.resume')
    assert.equal(world.bindCalls.length, 0, 'no bind')
    assert.equal(world.followups.length, 0, 'no brief delivered')
    assert.equal(world.admittedCalls.length, 0, 'no admission report')
    assert.equal(world.disposed.length, 0)
  }
  // Without the marker the same failed/start-failed record is the retryable pre-bind case: one creation, one bind, one brief.
  {
    const world = await makeWorld(t, { record: { status: 'start-failed', handoff: { requestId: 'req-A', state: 'failed', lastError: 'project-session-unbound' } } })
    const result = await world.handoff.ensure(world.request())
    assert.deepEqual(result, { sessionId: world.reserved, admitted: false, state: 'queued' }, 'pre-bind retry creates and queues once')
    assert.equal(world.createCalls.length, 1, 'exactly one create')
    assert.equal(world.bindCalls.length, 1, 'bound once after create')
    assert.equal(world.followups.length, 1, 'brief delivered once')
    assert.equal(world.admittedCalls.length, 0)
    assert.ok(world.bindCalls[0].seq < world.followups[0].seq, 'bind precedes brief')
  }
  // Post-bind failures keep handoff.state at bound/queued/admitted (with or without the explicit bound marker):
  // a missing log in those states is never the retryable pre-bind case and never calls create/bind/followup/report.
  for (const state of ['bound', 'queued', 'admitted']) {
    for (const bound of [undefined, true]) {
      for (const status of ['starting', 'active', 'start-failed']) {
        const label = `state=${state} status=${status} bound=${String(bound)}`
        const record = { status, handoff: { requestId: 'req-A', state }, ...(bound === undefined ? {} : { bound }) }
        const world = await makeWorld(t, { record })
        await assert.rejects(world.handoff.ensure(world.request()), (error) => error?.code === PROJECT_BRIEF.refusal.logMissing, label + ': project-session-log-missing')
        assert.equal(world.createCalls.length, 0, label + ': no create')
        assert.equal(world.resumeCalls.length, 0, label + ': no resume')
        assert.equal(world.bindCalls.length, 0, label + ': no bind')
        assert.equal(world.followups.length, 0, label + ': no brief')
        assert.equal(world.admittedCalls.length, 0, label + ': no admitted report')
      }
    }
  }
})
