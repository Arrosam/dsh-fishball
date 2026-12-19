/**
 * P2 manager/project-sessions-member tests: board-only capability methods, delegation,
 * standing/archived queries, archive/unarchive validation, registry calls/verification,
 * reopen-resume failure re-archive and owner instruction delivery.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { callerHost, rejectedCalls } from '../manager/traced-receiver.mjs'
import { PROJECT_SESSION, PROJECT_SESSIONS } from '../../contracts/constants.js'

const loadMember = (file) => importBound(resolve(import.meta.dirname, '../../src/manager', file))
const { createProjectSessionsMember } = await loadMember('project-sessions-member.js')
const BOARD = 'fishball-taskboard'
const OTHER = 'fbtest-p2-other-member'
const INVALID = 'wake-invalid'
const noop = () => {}
const PREFIX = PROJECT_SESSION.sessionPrefix
const sessionOf = (name) => PREFIX + name
const S = Object.freeze({ main: 'session-main', a: sessionOf('A'), child: sessionOf('child'), other: sessionOf('other'), task: 'session-fishball-task-A' })
const activeRecord = (overrides = {}) => ({
  sessionId: S.a, status: 'active', handoff: { requestId: 'req-A', state: 'queued' }, messageId: 'fb_project_brief_proj-A', bound: true, ...overrides,
})
function makePort(overrides = {}) {
  const records = new Map([
    ['proj-A', activeRecord()],
    ['proj-child', activeRecord({ sessionId: S.child, messageId: 'm-child' })],
    ['proj-other', activeRecord({ sessionId: S.other, messageId: 'm-other' })],
  ])
  const port = {
    records,
    projectHandoffState: (projectId) => { const r = records.get(projectId); return r ? structuredClone(r) : null },
    projectSessionIdFor: (projectId) => records.get(projectId)?.sessionId ?? null,
    projectIdForSession: (sessionId) => {
      for (const [projectId, record] of records) if (record.sessionId === sessionId) return projectId
      return null
    },
    projectStanding: (projectId) => {
      const r = records.get(projectId)
      return r ? { projectId, projectSessionId: r.sessionId, status: r.status, handoff: r.handoff } : null
    },
    setProject(projectId, change) { records.set(projectId, { ...records.get(projectId), ...change }) },
    deleteProject(projectId) { records.delete(projectId) },
    ...overrides,
  }
  return port
}
const emptyPort = () => ({
  projectHandoffState: () => null, projectSessionIdFor: () => null,
  projectIdForSession: () => null, projectStanding: () => null,
})
function makeRegistry({ archived = [], archiveImpl, unarchiveImpl } = {}) {
  const set = new Set(archived)
  const calls = []
  return {
    set, calls,
    get archivedSessionIds() { return [...set] },
    async archiveSession(id, options) {
      calls.push({ method: 'archiveSession', id, options })
      if (archiveImpl) return archiveImpl(id, options, set)
      set.add(id)
    },
    async unarchiveSession(id) {
      calls.push({ method: 'unarchiveSession', id })
      if (unarchiveImpl) return unarchiveImpl(id, set)
      set.delete(id)
    },
  }
}
async function memberWorld(t, options = {}) {
  const port = Object.hasOwn(options, 'port') ? options.port : makePort()
  const registry = Object.hasOwn(options, 'registry') ? options.registry : makeRegistry()
  const handoff = options.handoff
  const messenger = options.messenger
  const archived = options.archived
  const live = options.live
  const agentsProvided = options.agentsProvided ?? true
  const host = await callerHost(t)
  if (registry !== undefined) host.ctx.provide('workspaceRegistry', registry)
  const lives = live === undefined ? new Map() : new Map([['session', live]])
  if (agentsProvided) host.ctx.provide('agents', { get: (id) => lives.get(id) ?? lives.get('session')?.id === id ? live : lives.get(id) })
  const handoffCalls = []
  const h = handoff ?? {
    reserve: (request) => { handoffCalls.push(['reserve', request]); return { sessionId: request?.projectId ? S.a : S.a } },
    ensure: async (request) => { handoffCalls.push(['ensure', request]); return { sessionId: request?.sessionId ?? S.a, admitted: false, state: 'queued' } },
    resumeReopen: async (request) => { handoffCalls.push(['resumeReopen', request]); return { ok: true, projectId: request.projectId, sessionId: request.sessionId } },
  }
  const messageCalls = []
  const msg = messenger ?? { message: async (request) => { messageCalls.push(request); return { ok: true, tag: 'messenger', request } } }
  const member = createProjectSessionsMember(host.ctx, {
    handoff: h, port, mainSessionId: () => S.main, queue: {}, archived, messenger: msg,
  })
  host.publish({ projectSessions: member })
  const board = await host.load(BOARD)
  const other = await host.load(OTHER)
  return {
    host, board, other, member, port, registry, handoff: h, messenger: msg,
    projectSessions: board.instance.projectSessions, handoffCalls, messageCalls,
  }
}

test('P2-member contracts and board-only gate: seven methods named by PROJECT_SESSIONS; every other caller wake-invalid before effects', async (t) => {
  assert.deepEqual(Object.keys(PROJECT_SESSIONS).sort(), ['archive', 'archived', 'ensure', 'member', 'message', 'reserve', 'standing', 'unarchive'])
  for (const name of ['reserve', 'ensure', 'archive', 'unarchive', 'standing', 'archived', 'message']) {
    assert.equal(PROJECT_SESSIONS[name], 'projectSessions.' + name)
  }
  const world = await memberWorld(t)
  for (const name of ['reserve', 'ensure', 'archive', 'unarchive', 'standing', 'archived', 'message']) {
    assert.equal(typeof world.projectSessions[name], 'function', name + ' is a member function')
  }
  const calls = [
    ['reserve', { requestId: 'r', position: 0 }],
    ['ensure', { projectId: 'proj-A', sessionId: S.a, requestId: 'r', position: 0, brief: [{ type: 'text', text: 'g' }] }],
    ['archive', { projectId: 'proj-A', projectSessionIds: [S.a] }],
    ['unarchive', { projectId: 'proj-A', projectSessionIds: [S.a] }],
    ['standing', 'proj-A'],
    ['archived', 'proj-A'],
    ['message', { projectId: 'proj-A', text: 'hi' }],
  ]
  for (const [method, ...args] of calls) {
    const rows = await rejectedCalls(t, world.host, BOARD, 'projectSessions', world.member, method, ...args)
    for (const [label, call] of Object.entries(rows)) {
      await assert.rejects(async () => { await call() }, (error) => {
        assert.equal(error?.name, 'WakeRefusal', method + ' ' + label + ': WakeRefusal')
        assert.equal(error?.code, INVALID, method + ' ' + label + ': wake-invalid')
        return true
      }, method + ' via ' + label)
    }
    await assert.rejects(async () => { await world.other.instance.projectSessions[method](...args) }, (error) => error?.code === INVALID, method + ' other plugin row')
  }
  assert.deepEqual(world.handoffCalls, [], 'no handoff effect from refused callers')
  assert.deepEqual(world.messageCalls, [], 'no messenger effect from refused callers')
  assert.deepEqual(world.registry.calls, [], 'no registry effect from refused callers')
})

test('P2-member reserve/ensure/message delegation: forwards request fields, returns result, propagates failures', async (t) => {
  const world = await memberWorld(t)
  const reserveRequest = { requestId: 'req-1', position: 2 }
  assert.deepEqual(await world.projectSessions.reserve(reserveRequest), { sessionId: S.a })
  const ensureRequest = { projectId: 'proj-A', sessionId: S.a, requestId: 'req-1', position: 2, brief: [{ type: 'text', text: 'goal' }] }
  assert.deepEqual(await world.projectSessions.ensure(ensureRequest), { sessionId: S.a, admitted: false, state: 'queued' })
  assert.deepEqual(world.handoffCalls.slice(0, 2), [['reserve', reserveRequest], ['ensure', ensureRequest]])
  const messageRequest = { projectId: 'proj-A', text: 'hello project', messageId: 'msg-1' }
  assert.deepEqual(await world.projectSessions.message(messageRequest), { ok: true, tag: 'messenger', request: messageRequest })
  assert.deepEqual(world.messageCalls, [messageRequest])
  // Errors propagate unchanged.
  const refused = Object.assign(new Error('no'), { name: 'WakeRefusal', code: 'wake-unavailable' })
  const failing = await memberWorld(t, { handoff: { reserve() { throw refused }, ensure: async () => { throw refused }, resumeReopen: async () => { throw refused } } })
  await assert.rejects(async () => { await failing.projectSessions.ensure(ensureRequest) }, (error) => error === refused || error?.code === 'wake-unavailable')
  assert.throws(() => failing.projectSessions.reserve(reserveRequest), (error) => error === refused || error?.code === 'wake-unavailable')
  const messengerFailing = await memberWorld(t, { messenger: { message: async () => { throw refused } } })
  await assert.rejects(async () => { await messengerFailing.projectSessions.message(messageRequest) }, (error) => error === refused || error?.code === 'wake-unavailable')
})

test('P2-member standing(projectId): blank invalid, p_default null, unknown/unavailable null, available frozen normalized {projectId, projectSessionId, status, handoff}', async (t) => {
  const world = await memberWorld(t)
  for (const bad of [undefined, null, '', '   ', '\t\n', 0, 42, true, false, {}, []]) {
    await assert.rejects(async () => world.projectSessions.standing(bad), (error) => error?.code === INVALID, 'standing ' + JSON.stringify(bad))
  }
  assert.equal(await world.projectSessions.standing('p_default'), null)
  const answer = await world.projectSessions.standing('proj-A')
  assert.deepEqual(answer, { projectId: 'proj-A', projectSessionId: S.a, status: 'active', handoff: { requestId: 'req-A', state: 'queued' } })
  assert.deepEqual(Object.keys(answer).sort(), ['handoff', 'projectId', 'projectSessionId', 'status'])
  assert.equal(Object.isFrozen(answer), true)
  assert.equal(await world.projectSessions.standing('unknown'), null)
  world.port.setProject('proj-A', { status: 'start-failed', handoff: { requestId: 'req-A', state: 'failed' } })
  assert.deepEqual(await world.projectSessions.standing('proj-A'), { projectId: 'proj-A', projectSessionId: S.a, status: 'start-failed', handoff: { requestId: 'req-A', state: 'failed' } })
  world.port.deleteProject('proj-A')
  assert.equal(await world.projectSessions.standing('proj-A'), null)
  const noPort = await memberWorld(t, { port: undefined })
  assert.equal(await noPort.projectSessions.standing('proj-A'), null)
  assert.equal(await noPort.projectSessions.standing('p_default'), null)
  const throwing = await memberWorld(t, { port: { projectStanding() { throw new Error('unreadable') }, projectHandoffState() { throw new Error('unreadable') }, projectSessionIdFor() { throw new Error('unreadable') } } })
  assert.equal(await throwing.projectSessions.standing('proj-A'), null)
})

test('P2-member archived(projectId): blank invalid, p_default false, bound session through archived option or DSH archivedSessionIds', async (t) => {
  const seen = []
  let archived = false
  const port = makePort()
  const world = await memberWorld(t, { port, archived: (sessionId) => { seen.push(sessionId); return archived } })
  for (const bad of [undefined, null, '', '   ', 0, 42, true, {}, []]) {
    await assert.rejects(async () => world.projectSessions.archived(bad), (error) => error?.code === INVALID, 'archived ' + JSON.stringify(bad))
  }
  assert.equal(await world.projectSessions.archived('p_default'), false)
  assert.deepEqual(seen, [], 'p_default does not read the archive state')
  assert.equal(await world.projectSessions.archived('proj-A'), false)
  assert.deepEqual(seen, [S.a], 'archived called with the bound Project session id')
  archived = true
  assert.equal(await world.projectSessions.archived('proj-A'), true)
  assert.equal(await world.projectSessions.archived('unknown'), false)
  // Port with no bound session/unavailable -> false.
  port.setProject('proj-A', { sessionId: null })
  assert.equal(await world.projectSessions.archived('proj-A'), false)
  const noPort = await memberWorld(t, { port: undefined })
  assert.equal(await noPort.projectSessions.archived('proj-A'), false)
  // No archived option: reads DSH workspaceRegistry.archivedSessionIds for the bound session.
  const registry = makeRegistry({ archived: [] })
  const viaRegistry = await memberWorld(t, { port: makePort(), registry })
  assert.equal(await viaRegistry.projectSessions.archived('proj-A'), false)
  registry.set.add(S.a)
  assert.equal(await viaRegistry.projectSessions.archived('proj-A'), true)
  assert.equal(await viaRegistry.projectSessions.archived('proj-child'), false)
})

test('P2-member archive validation: invalid input, p_default, unknown, unavailable session, no registry/archiveSession; no side effects', async (t) => {
  const world = await memberWorld(t, { registry: makeRegistry() })
  const invalidProject = ['', '   ', null, 42, {}, []]
  for (const projectId of invalidProject) {
    const answer = await world.projectSessions.archive({ projectId, projectSessionIds: [S.a] })
    assert.equal(answer?.ok, false, 'projectId ' + JSON.stringify(projectId))
    assert.equal(answer.code, 'invalid-input')
  }
  for (const projectSessionIds of [undefined, null, 'session', 42, {}, [''], ['   '], [42], [null], [S.a, ''], [S.a, 7]]) {
    const answer = await world.projectSessions.archive({ projectId: 'proj-A', projectSessionIds })
    assert.equal(answer?.ok, false, 'ids ' + JSON.stringify(projectSessionIds))
    assert.equal(answer.code, 'invalid-input')
    assert.equal(answer.projectId, 'proj-A')
  }
  assert.deepEqual(await world.projectSessions.archive({ projectId: 'p_default', projectSessionIds: [S.a] }), { ok: false, code: 'default-project', projectId: 'p_default' })
  const unknown = await memberWorld(t, { port: emptyPort(), registry: makeRegistry() })
  assert.deepEqual(await unknown.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'project-not-found', projectId: 'proj-A' })
  const rows = [
    ['no port', makePort(), undefined],
    ['missing sessionId', makePort(), undefined],
    ['status starting', makePort(), undefined],
    ['status start-failed', makePort(), undefined],
    ['handoff reserved', makePort(), undefined],
    ['handoff failed', makePort(), undefined],
  ]
  const mutations = {
    'missing sessionId': (p) => p.setProject('proj-A', { sessionId: null }),
    'status starting': (p) => p.setProject('proj-A', { status: 'starting', handoff: { state: 'reserved' } }),
    'status start-failed': (p) => p.setProject('proj-A', { status: 'start-failed', handoff: { state: 'failed' } }),
    'handoff reserved': (p) => p.setProject('proj-A', { status: 'active', handoff: { state: 'reserved' } }),
    'handoff failed': (p) => p.setProject('proj-A', { status: 'active', handoff: { state: 'failed' } }),
  }
  for (const [label] of rows) {
    const port = label === 'no port' ? undefined : makePort()
    if (mutations[label]) mutations[label](port)
    const w = await memberWorld(t, { port, registry: makeRegistry() })
    const answer = await w.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a] })
    assert.equal(answer?.ok, false, label + ': refused ' + JSON.stringify(answer))
    assert.equal(answer.code, 'project-session-unavailable', label + ': code')
    assert.equal(answer.projectId, 'proj-A')
    assert.deepEqual(w.registry.calls, [], label + ': no registry call')
  }
  // No registry / no archiveSession -> archive-unavailable.
  for (const [label, registry] of [['no registry', undefined], ['registry without archiveSession', { archivedSessionIds: [] }], ['archiveSession not function', { archivedSessionIds: [], archiveSession: 'x' }]]) {
    const w = await memberWorld(t, { registry })
    const answer = await w.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a] })
    assert.deepEqual(answer, { ok: false, code: 'archive-unavailable', projectId: 'proj-A' }, label)
  }
})

test('P2-member archive success: filters non-project/main/task/unbound/default ids, calls archiveSession(id,{stopActivity:true}) sequentially, verifies archivedSessionIds, returns archived ids, idempotent', async (t) => {
  const registry = makeRegistry()
  const world = await memberWorld(t, { registry })
  const requested = [S.a, S.main, S.task, 'foreign-unbound', S.child, S.other]
  const answer = await world.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: requested })
  assert.deepEqual(answer, { ok: true, projectId: 'proj-A', sessions: [S.a, S.child, S.other] }, 'only verified non-Default Project sessions archived')
  assert.deepEqual(registry.calls.map(({ method, id, options }) => ({ method, id, options })), [
    { method: 'archiveSession', id: S.a, options: { stopActivity: true } },
    { method: 'archiveSession', id: S.child, options: { stopActivity: true } },
    { method: 'archiveSession', id: S.other, options: { stopActivity: true } },
  ], 'sequential archiveSession calls with stopActivity:true')
  for (const id of [S.a, S.child, S.other]) assert.ok(registry.archivedSessionIds.includes(id))
  // Idempotent repeat: still ok, same sessions, already-archived handled.
  const again = await world.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child, S.other] })
  assert.deepEqual(again, { ok: true, projectId: 'proj-A', sessions: [S.a, S.child, S.other] })
  for (const id of [S.a, S.child, S.other]) assert.ok(registry.archivedSessionIds.includes(id))
  // Filter out ids mapped to p_default as well.
  const defaultMap = makePort({ projectIdForSession: (sessionId) => sessionId === S.other ? 'p_default' : sessionId === S.a ? 'proj-A' : null })
  const wDefault = await memberWorld(t, { port: defaultMap, registry: makeRegistry() })
  assert.deepEqual(await wDefault.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a, S.other] }), { ok: true, projectId: 'proj-A', sessions: [S.a] })
  // Port without projectIdForSession: project-session prefix verification.
  const prefixPort = makePort()
  delete prefixPort.projectIdForSession
  const wPrefix = await memberWorld(t, { port: prefixPort, registry: makeRegistry() })
  const prefixAnswer = await wPrefix.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child, S.main, S.task, 'foreign-unbound'] })
  assert.deepEqual(prefixAnswer, { ok: true, projectId: 'proj-A', sessions: [S.a, S.child] }, 'fallback prefix verification ignores main/task/unbound')
  assert.deepEqual(wPrefix.registry.calls.map((c) => c.id), [S.a, S.child])
})

test('P2-member archive failure modes: archiveSession error -> archive-failed; missing from archivedSessionIds -> archive-unverified; sequential stop', async (t) => {
  const failing = makeRegistry({ archiveImpl: (id, options, set) => { if (id === S.child) throw new Error('archive failed'); set.add(id) } })
  const world = await memberWorld(t, { registry: failing })
  const answer = await world.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child, S.other] })
  assert.deepEqual(answer, { ok: false, code: 'archive-failed', projectId: 'proj-A' })
  assert.deepEqual(failing.calls.map((c) => c.id), [S.a, S.child], 'sequential stop at the failing call')
  assert.ok(failing.archivedSessionIds.includes(S.a))
  assert.ok(!failing.archivedSessionIds.includes(S.child))
  const unverified = makeRegistry({ archiveImpl: (id, options, set) => { if (id === S.a) set.add(id) } })
  const world2 = await memberWorld(t, { registry: unverified })
  const answer2 = await world2.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child] })
  assert.deepEqual(answer2, { ok: false, code: 'archive-unverified', projectId: 'proj-A' })
  assert.ok(unverified.archivedSessionIds.includes(S.a), 'the first was archived; the second did not verify')
  assert.ok(!unverified.archivedSessionIds.includes(S.child))
})

test('P2-member unarchive validation: invalid projectId/ids/instruction, p_default, unknown, unavailable; no side effects', async (t) => {
  const world = await memberWorld(t, { registry: makeRegistry() })
  for (const projectId of ['', '   ', null, 42, {}, []]) {
    const answer = await world.projectSessions.unarchive({ projectId, projectSessionIds: [S.a] })
    assert.equal(answer?.ok, false)
    assert.equal(answer.code, 'invalid-input')
  }
  for (const projectSessionIds of [undefined, null, 'session', 42, [''], ['  '], [42], [S.a, '']]) {
    const answer = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds })
    assert.equal(answer?.ok, false)
    assert.equal(answer.code, 'invalid-input')
    assert.equal(answer.projectId, 'proj-A')
  }
  for (const instruction of [null, 0, 42, true, false, {}, [], ['x']]) {
    const answer = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], instruction })
    assert.equal(answer?.ok, false, 'instruction ' + JSON.stringify(instruction))
    assert.equal(answer.code, 'invalid-input')
  }
  assert.deepEqual(await world.projectSessions.unarchive({ projectId: 'p_default', projectSessionIds: [S.a] }), { ok: false, code: 'default-project', projectId: 'p_default' })
  const unknown = await memberWorld(t, { port: emptyPort(), registry: makeRegistry() })
  assert.deepEqual(await unknown.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'project-not-found', projectId: 'proj-A' })
  for (const [label, change] of [
    ['missing sessionId', (p) => p.setProject('proj-A', { sessionId: null })],
    ['status starting', (p) => p.setProject('proj-A', { status: 'starting', handoff: { state: 'reserved' } })],
    ['handoff failed', (p) => p.setProject('proj-A', { status: 'active', handoff: { state: 'failed' } })],
  ]) {
    const port = makePort(); change(port)
    const w = await memberWorld(t, { port, registry: makeRegistry() })
    const answer = await w.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] })
    assert.equal(answer?.ok, false, label)
    assert.equal(answer.code, 'project-session-unavailable', label)
    assert.deepEqual(w.registry.calls, [], label + ': no registry call')
    assert.deepEqual(w.handoffCalls, [], label + ': no reopen call')
  }
  const noPort = await memberWorld(t, { port: undefined, registry: makeRegistry() })
  assert.equal((await noPort.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] })).code, 'project-session-unavailable')
})

test('P2-member unarchive success: unarchives verified requested sessions sequentially, verifies removal, calls resumeReopen({projectId,sessionId:bound}) and delivers nonblank instruction once as an owner message', async (t) => {
  const liveCalls = []
  const live = {
    id: S.a,
    followup: (message) => liveCalls.push(message),
    send: (message) => liveCalls.push(message), steer: (message) => liveCalls.push(message), inject: (message) => liveCalls.push(message),
  }
  const registry = makeRegistry({ archived: [S.a, S.child, S.other] })
  const world = await memberWorld(t, { registry, live })
  const instruction = 'Please continue the project.'
  const answer = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.main, S.task, 'foreign-unbound', S.child, S.other], instruction })
  assert.deepEqual(answer, { ok: true, projectId: 'proj-A', sessions: [S.a, S.child, S.other] })
  assert.deepEqual(registry.calls.map(({ method, id }) => ({ method, id })), [
    { method: 'unarchiveSession', id: S.a }, { method: 'unarchiveSession', id: S.child }, { method: 'unarchiveSession', id: S.other },
  ], 'only verified non-Default project sessions unarchived, sequentially')
  for (const id of [S.a, S.child, S.other]) assert.ok(!registry.archivedSessionIds.includes(id))
  assert.deepEqual(world.handoffCalls, [['resumeReopen', { projectId: 'proj-A', sessionId: S.a }]], 'reopen resumes the bound session')
  assert.equal(liveCalls.length, 1, 'one owner message delivered')
  const message = liveCalls[0]
  assert.equal(message.role, 'user')
  assert.ok(typeof message.id === 'string' && message.id.trim() !== '', 'message id nonblank')
  assert.deepEqual(message.content, [{ type: 'text', text: instruction }])
  assert.deepEqual(message.source, { kind: 'user' })
  // No instruction / blank instruction: no message delivered, still ok and idempotent.
  for (const blank of [undefined, '', '   ', '\t\n']) {
    const w = await memberWorld(t, { registry: makeRegistry({ archived: [S.a] }), live })
    const before = liveCalls.length
    const result = await w.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], ...(blank === undefined ? {} : { instruction: blank }) })
    assert.equal(result.ok, true, 'blank/omitted instruction ' + JSON.stringify(blank))
    assert.equal(liveCalls.length, before, 'no owner message for blank/omitted instruction')
  }
  // No live resumed agent: success without delivery.
  const wNoLive = await memberWorld(t, { registry: makeRegistry({ archived: [S.a] }), agentsProvided: false })
  assert.deepEqual(await wNoLive.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], instruction: 'hello?' }), { ok: true, projectId: 'proj-A', sessions: [S.a] })
  // Idempotent repeat unarchive.
  const repeat = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child] })
  assert.deepEqual(repeat, { ok: true, projectId: 'proj-A', sessions: [S.a, S.child] })
  // Prefix fallback when projectIdForSession is absent.
  const prefixPort = makePort()
  delete prefixPort.projectIdForSession
  const wPrefix = await memberWorld(t, { port: prefixPort, registry: makeRegistry({ archived: [S.a, S.main] }) })
  const prefixAnswer = await wPrefix.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.main, S.a, 'foreign-unbound'] })
  assert.deepEqual(prefixAnswer, { ok: true, projectId: 'proj-A', sessions: [S.a] })
})

test('P2-member unarchive failure modes: unarchiveSession error or still-archived -> archive-failed; resumeReopen failure returns error code/fallback and best-effort re-archives previously archived ids', async (t) => {
  const failing = makeRegistry({ archived: [S.a], unarchiveImpl: () => { throw new Error('unarchive failed') } })
  const world = await memberWorld(t, { registry: failing })
  assert.deepEqual(await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'archive-failed', projectId: 'proj-A' })
  assert.deepEqual(world.handoffCalls, [], 'no resume after unarchive failure')
  const stillArchived = makeRegistry({ archived: [S.a], unarchiveImpl: () => {} })
  const world2 = await memberWorld(t, { registry: stillArchived })
  assert.deepEqual(await world2.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'archive-failed', projectId: 'proj-A' })
  assert.deepEqual(world2.handoffCalls, [], 'no resume when unarchive not verified')
  // resumeReopen failure: custom code returned, previously archived ids best-effort re-archived.
  const liveCalls = []
  const live = { id: S.a, followup: (message) => liveCalls.push(message) }
  const registry = makeRegistry({ archived: [S.a] })
  const error = Object.assign(new Error('resume failed'), { name: 'ProjectSessionError', code: 'project-session-log-missing' })
  const handoff = {
    reserve() {}, ensure: async () => ({}),
    resumeReopen: async (request) => { world.handoffCallsForTest?.push(request); return Promise.reject(error) },
  }
  const w = await memberWorld(t, { registry, handoff, live })
  const answer = await w.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child], instruction: 'resume this' })
  assert.deepEqual(answer, { ok: false, code: 'project-session-log-missing', projectId: 'proj-A' })
  assert.ok(registry.archivedSessionIds.includes(S.a), 'previously archived sA re-archived')
  assert.ok(!registry.archivedSessionIds.includes(S.child), 'sChild was not previously archived and stays unarchived')
  const reArchive = registry.calls.filter((c) => c.method === 'archiveSession')
  assert.deepEqual(reArchive, [{ method: 'archiveSession', id: S.a, options: { stopActivity: true } }], 'best-effort re-archive of previously archived id')
  assert.equal(liveCalls.length, 0, 'no instruction delivered on failure')
  // Error without a code -> fallback code; re-archive failure does not replace the resume error.
  const registry2 = makeRegistry({ archived: [S.a, S.child], archiveImpl: (id) => { if (id === S.a) throw new Error('cannot restore') } })
  const noCode = new Error('generic resume failure')
  const handoff2 = { reserve() {}, ensure: async () => ({}), resumeReopen: async () => Promise.reject(noCode) }
  const w2 = await memberWorld(t, { registry: registry2, handoff: handoff2 })
  const answer2 = await w2.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child] })
  assert.deepEqual(answer2, { ok: false, code: 'project-reopen-resume-failed', projectId: 'proj-A' })
  const archives2 = registry2.calls.filter((c) => c.method === 'archiveSession')
  assert.deepEqual(archives2.map((c) => c.id), [S.a, S.child], 'best-effort tries each previously archived id even after one fails')
})