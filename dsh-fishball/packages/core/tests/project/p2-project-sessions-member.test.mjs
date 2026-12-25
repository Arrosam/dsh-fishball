/**
 * P2 manager/project-sessions-member tests: board-only capability methods, delegation,
 * standing/archived queries, archive/unarchive validation, registry calls/verification,
 * reopen-resume failure re-archive and owner instruction delivery.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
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
function makeRegistry({ archived = [], archiveImpl, unarchiveImpl, order } = {}) {
  const set = new Set(archived)
  const calls = []
  return {
    set, calls,
    get archivedSessionIds() { return [...set] },
    async archiveSession(id, options) {
      calls.push({ method: 'archiveSession', id, options })
      order?.push(['archiveSession', id, options])
      if (archiveImpl) return archiveImpl(id, options, set)
      set.add(id)
    },
    async unarchiveSession(id) {
      calls.push({ method: 'unarchiveSession', id })
      order?.push(['unarchiveSession', id])
      if (unarchiveImpl) return unarchiveImpl(id, set)
      set.delete(id)
    },
  }
}
/** Fake wake queue: captures every enqueue input and dedupes by the published identity (target, source, key). */
function makeQueue({ fail } = {}) {
  const calls = []
  const records = []
  const seen = new Map()
  return {
    calls, records,
    async enqueue(input) {
      for (const record of Array.isArray(input) ? input : [input]) {
        calls.push(structuredClone(record))
        if (fail !== undefined) throw fail
        const identity = JSON.stringify([record?.target?.kind, record?.target?.sessionId, record?.source, record?.key])
        const print = JSON.stringify(record)
        if (seen.has(identity)) {
          if (seen.get(identity) !== print) throw Object.assign(new Error('wake-conflict'), { code: 'wake-conflict' })
          continue
        }
        seen.set(identity, print)
        records.push(structuredClone(record))
      }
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
  const queue = Object.hasOwn(options, 'queue') ? options.queue : makeQueue()
  const warnings = []
  const logger = options.logger ?? { warn: (...args) => warnings.push(args) }
  const host = await callerHost(t)
  if (registry !== undefined) host.ctx.provide('workspaceRegistry', registry)
  const lives = live === undefined ? new Map() : new Map([['session', live]])
  if (agentsProvided) host.ctx.provide('agents', { get: (id) => lives.get(id) ?? lives.get('session')?.id === id ? live : lives.get(id) })
  const handoffCalls = []
  const h = handoff ?? {
    reserve: (request) => { handoffCalls.push(['reserve', request]); return { sessionId: request?.projectId ? S.a : S.a } },
    ensure: async (request) => { handoffCalls.push(['ensure', request]); return { sessionId: request?.sessionId ?? S.a, admitted: false, state: 'queued' } },
    checkReopen: async (request) => { handoffCalls.push(['checkReopen', request]) },
    resumeReopen: async (request) => { handoffCalls.push(['resumeReopen', request]); return { ok: true, projectId: request.projectId, sessionId: request.sessionId } },
  }
  const messageCalls = []
  const msg = messenger ?? { message: async (request) => { messageCalls.push(request); return { ok: true, tag: 'messenger', request } } }
  const member = createProjectSessionsMember(host.ctx, {
    handoff: h, port, mainSessionId: () => S.main, queue, archived, messenger: msg, logger,
  })
  host.publish({ projectSessions: member })
  const board = await host.load(BOARD)
  const other = await host.load(OTHER)
  return {
    host, board, other, member, port, registry, handoff: h, messenger: msg, queue, warnings,
    projectSessions: board.instance.projectSessions, handoffCalls, messageCalls,
  }
}

test('P2-member contracts and board-only gate: eight methods named by PROJECT_SESSIONS; every other caller wake-invalid before effects', async (t) => {
  assert.deepEqual(Object.keys(PROJECT_SESSIONS).sort(), ['archive', 'archived', 'conversation', 'ensure', 'member', 'message', 'reserve', 'standing', 'unarchive'])
  for (const name of ['reserve', 'ensure', 'archive', 'unarchive', 'standing', 'archived', 'message', 'conversation']) {
    assert.equal(PROJECT_SESSIONS[name], 'projectSessions.' + name)
  }
  const world = await memberWorld(t)
  for (const name of ['reserve', 'ensure', 'archive', 'unarchive', 'standing', 'archived', 'message', 'conversation']) {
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
    ['conversation', 'proj-A'],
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
    ['handoff bound', makePort(), undefined],
    ['handoff null', makePort(), undefined],
  ]
  const mutations = {
    'missing sessionId': (p) => p.setProject('proj-A', { sessionId: null }),
    'status starting': (p) => p.setProject('proj-A', { status: 'starting', handoff: { state: 'reserved' } }),
    'status start-failed': (p) => p.setProject('proj-A', { status: 'start-failed', handoff: { state: 'failed' } }),
    'handoff reserved': (p) => p.setProject('proj-A', { status: 'active', handoff: { state: 'reserved' } }),
    'handoff failed': (p) => p.setProject('proj-A', { status: 'active', handoff: { state: 'failed' } }),
    'handoff bound': (p) => p.setProject('proj-A', { status: 'active', handoff: { state: 'bound' } }),
    'handoff null': (p) => p.setProject('proj-A', { status: 'active', handoff: null }),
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
  // active + handoff admitted is also available.
  world.port.setProject('proj-A', { status: 'active', handoff: { requestId: 'req-A', state: 'admitted' } })
  assert.deepEqual(await world.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: true, projectId: 'proj-A', sessions: [S.a] })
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
    ['handoff bound', (p) => p.setProject('proj-A', { status: 'active', handoff: { state: 'bound' } })],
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
  assert.equal(world.queue.records.length, 0, 'refused unarchive queues nothing')
})

const UNARCHIVED_TEXT = 'Project unarchived'
const assertProjectLaneRecord = (record, { projectId, sessionId, wake, text, label }) => {
  assert.equal(record?.origin, WAKE_ORIGIN.plugin, label + ': origin is the plugin origin')
  assert.equal(record.origin, 'plugin', label + ': origin word')
  assert.deepEqual(record.target, { kind: 'project', sessionId }, label + ': target is the bound Project lane')
  assert.equal(record.wake, wake, label + ': wake flag')
  assert.equal(record.summary, text, label + ': summary is the exact text')
  assert.deepEqual(record.delivery, { projectId, taskId: null }, label + ': delivery stamp names the Project and no task')
  assert.equal(typeof record.key, 'string', label + ': key is a string')
  assert.ok(record.key.trim() !== '', label + ': key is nonblank')
}

test('P2-member unarchive success: unarchives verified requested sessions sequentially, verifies removal, calls resumeReopen({projectId,sessionId:bound}) and queues a plugin-origin Project-lane record only on a real archived -> unarchived transition, serialized per Project with a fresh cycle key', async (t) => {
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
  assert.deepEqual(world.handoffCalls, [
    ['checkReopen', { projectId: 'proj-A', sessionId: S.a }],
    ['resumeReopen', { projectId: 'proj-A', sessionId: S.a }],
  ], 'checkReopen then resumeReopen on the bound session')
  assert.equal(liveCalls.length, 0, 'the unarchive instruction never goes through live.followup/send/steer/inject')
  assert.equal(world.warnings.length, 0, 'no warning on a successful queue write')
  assert.equal(world.queue.calls.length, 1, 'one enqueue on the archived -> unarchived transition')
  assert.equal(world.queue.records.length, 1, 'one durable Project-lane record queued')
  const record = world.queue.records[0]
  assertProjectLaneRecord(record, { projectId: 'proj-A', sessionId: S.a, wake: true, text: instruction, label: 'instruction' })

  // Same-world repeat while already unarchived: no real transition, so nothing is enqueued or duplicated.
  const repeatInstruction = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child], instruction })
  assert.deepEqual(repeatInstruction, { ok: true, projectId: 'proj-A', sessions: [S.a, S.child] })
  assert.equal(world.queue.calls.length, 1, 'repeat while unarchived enqueues nothing')
  assert.equal(world.queue.records.length, 1, 'repeat while unarchived duplicates nothing')
  assert.equal(world.handoffCalls.filter(([name]) => name === 'resumeReopen').length, 1, 'repeat while unarchived does not resume over the live Agent')
  assert.deepEqual(world.warnings, [], 'repeat while unarchived logs no warning')

  // A fresh archived -> unarchived cycle enqueues again with a new fresh cycle identity in its key.
  registry.set.add(S.a)
  const secondCycle = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], instruction })
  assert.deepEqual(secondCycle, { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.equal(world.queue.calls.length, 2, 'fresh archive cycle enqueues again once')
  assert.equal(world.queue.records.length, 2, 'fresh archive cycle queues one new record')
  const secondInstruction = world.queue.records[1]
  assertProjectLaneRecord(secondInstruction, { projectId: 'proj-A', sessionId: S.a, wake: true, text: instruction, label: 'second-cycle instruction' })
  assert.notEqual(secondInstruction.key, record.key, 'fresh archive -> unarchive cycle uses a different key')

  // Same-world repeat without instruction while already unarchived enqueues no notice.
  const noTransitionNotice = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] })
  assert.deepEqual(noTransitionNotice, { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.equal(world.queue.calls.length, 2, 'omitted instruction while unarchived enqueues no notice')
  assert.equal(world.queue.records.length, 2)

  // Fresh notice cycles: each separate archive -> unarchive transition queues one notice with a new key.
  registry.set.add(S.a)
  const firstNoticeResult = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] })
  assert.deepEqual(firstNoticeResult, { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.equal(world.queue.calls.length, 3, 'first archived notice cycle enqueues once')
  assert.equal(world.queue.records.length, 3)
  const firstNotice = world.queue.records[2]
  assertProjectLaneRecord(firstNotice, { projectId: 'proj-A', sessionId: S.a, wake: false, text: UNARCHIVED_TEXT, label: 'first-cycle notice' })
  assert.notEqual(firstNotice.key, record.key, 'notice key differs from instruction key')
  assert.notEqual(firstNotice.key, secondInstruction.key, 'notice key differs from second-cycle instruction key')
  registry.set.add(S.a)
  const secondNoticeResult = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] })
  assert.deepEqual(secondNoticeResult, { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.equal(world.queue.calls.length, 4, 'second archived notice cycle enqueues once')
  assert.equal(world.queue.records.length, 4)
  const secondNotice = world.queue.records[3]
  assertProjectLaneRecord(secondNotice, { projectId: 'proj-A', sessionId: S.a, wake: false, text: UNARCHIVED_TEXT, label: 'second-cycle notice' })
  assert.notEqual(secondNotice.key, firstNotice.key, 'fresh notice cycle uses a different key')

  // Concurrent repeated unarchive requests on one archived Project are serialized: only the first enqueues.
  const concurrentRegistry = makeRegistry({ archived: [S.a] })
  const wConcurrent = await memberWorld(t, { registry: concurrentRegistry })
  const [concurrentA, concurrentB] = await Promise.all([
    wConcurrent.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], instruction }),
    wConcurrent.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], instruction }),
  ])
  assert.deepEqual(concurrentA, { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.deepEqual(concurrentB, { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.equal(wConcurrent.queue.calls.length, 1, 'concurrent repeated instruction unarchive enqueues only once')
  assert.equal(wConcurrent.queue.records.length, 1)
  assertProjectLaneRecord(wConcurrent.queue.records[0], { projectId: 'proj-A', sessionId: S.a, wake: true, text: instruction, label: 'concurrent instruction' })
  const concurrentNoticeRegistry = makeRegistry({ archived: [S.a] })
  const wConcurrentNotice = await memberWorld(t, { registry: concurrentNoticeRegistry })
  const [noticeA, noticeB] = await Promise.all([
    wConcurrentNotice.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }),
    wConcurrentNotice.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }),
  ])
  assert.deepEqual(noticeA, { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.deepEqual(noticeB, { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.equal(wConcurrentNotice.queue.calls.length, 1, 'concurrent repeated notice unarchive enqueues only once')
  assert.equal(wConcurrentNotice.queue.records.length, 1)
  assertProjectLaneRecord(wConcurrentNotice.queue.records[0], { projectId: 'proj-A', sessionId: S.a, wake: false, text: UNARCHIVED_TEXT, label: 'concurrent notice' })

  // No instruction / blank instruction on a fresh archived cycle: exactly one non-waking notice on the Project lane.
  for (const [index, blank] of [undefined, '', '   ', '\t\n'].entries()) {
    const w = await memberWorld(t, { registry: makeRegistry({ archived: [S.a] }) })
    const result = await w.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], ...(blank === undefined ? {} : { instruction: blank }) })
    assert.deepEqual(result, { ok: true, projectId: 'proj-A', sessions: [S.a] }, 'blank/omitted instruction ' + JSON.stringify(blank))
    assert.equal(w.queue.calls.length, 1, 'exactly one enqueue for ' + JSON.stringify(blank))
    assert.equal(w.queue.records.length, 1, 'exactly one queued notice for ' + JSON.stringify(blank))
    const notice = w.queue.records[0]
    assertProjectLaneRecord(notice, { projectId: 'proj-A', sessionId: S.a, wake: false, text: UNARCHIVED_TEXT, label: 'notice ' + index })
  }

  // No live resumed agent / no agents service: the instruction is still queued durably.
  for (const [label, options] of [['no agents service', { agentsProvided: false }], ['no live agent', { live: undefined }]]) {
    const wNoLive = await memberWorld(t, { registry: makeRegistry({ archived: [S.a] }), ...options })
    assert.deepEqual(await wNoLive.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], instruction: 'hello?' }), { ok: true, projectId: 'proj-A', sessions: [S.a] }, label)
    assert.equal(wNoLive.queue.calls.length, 1, label + ': one enqueue')
    assert.equal(wNoLive.queue.records.length, 1, label + ': instruction queued without a live agent')
    assertProjectLaneRecord(wNoLive.queue.records[0], { projectId: 'proj-A', sessionId: S.a, wake: true, text: 'hello?', label })
  }

  // active + handoff admitted is also available.
  const admittedPort = makePort()
  admittedPort.setProject('proj-A', { status: 'active', handoff: { requestId: 'req-A', state: 'admitted' } })
  const wAdmitted = await memberWorld(t, { port: admittedPort, registry: makeRegistry({ archived: [S.a] }) })
  assert.deepEqual(await wAdmitted.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: true, projectId: 'proj-A', sessions: [S.a] })
  // Prefix fallback when projectIdForSession is absent.
  const prefixPort = makePort()
  delete prefixPort.projectIdForSession
  const wPrefix = await memberWorld(t, { port: prefixPort, registry: makeRegistry({ archived: [S.a, S.main] }) })
  const prefixAnswer = await wPrefix.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.main, S.a, 'foreign-unbound'] })
  assert.deepEqual(prefixAnswer, { ok: true, projectId: 'proj-A', sessions: [S.a] })
})

test('P2-member unarchive queue failures are best effort: no queue, missing enqueue, or a throwing enqueue still unarchives and resumes with a warning and no live.followup fallback', async (t) => {
  const cases = [
    ['enqueue throws wake-unavailable', { queue: { async enqueue() { throw Object.assign(new Error('queue unavailable'), { code: 'wake-unavailable' }) } } }],
    ['enqueue throws generic error', { queue: { async enqueue() { throw new Error('fbtest queue failure') } } }],
    ['no queue option', { queue: undefined }],
    ['queue object without enqueue', { queue: {} }],
  ]
  for (const [label, options] of cases) {
    for (const instruction of [undefined, 'continue despite the queue failure']) {
      const warnings = []
      const liveCalls = []
      const registry = makeRegistry({ archived: [S.a] })
      const live = { id: S.a, followup: (message) => liveCalls.push(message) }
      const w = await memberWorld(t, { registry, live, logger: { warn: (...args) => warnings.push(args) }, ...options })
      const result = await w.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], ...(instruction === undefined ? {} : { instruction }) })
      assert.deepEqual(result, { ok: true, projectId: 'proj-A', sessions: [S.a] }, label + ' / ' + String(instruction))
      assert.ok(!registry.archivedSessionIds.includes(S.a), label + ': unarchive still completed')
      assert.equal(w.handoffCalls.filter(([name]) => name === 'resumeReopen').length, 1, label + ': resumeReopen still ran')
      assert.equal(liveCalls.length, 0, label + ': no live.followup fallback')
      assert.ok(warnings.length >= 1, label + ' / ' + String(instruction) + ': a warning was logged: ' + JSON.stringify(warnings))
    }
  }
})

test('P2-member unarchive failure modes: unarchiveSession error or still-archived -> archive-failed; resumeReopen failure returns error code/fallback and best-effort re-archives previously archived ids', async (t) => {
  const failing = makeRegistry({ archived: [S.a], unarchiveImpl: () => { throw new Error('unarchive failed') } })
  const world = await memberWorld(t, { registry: failing })
  assert.deepEqual(await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'archive-failed', projectId: 'proj-A' })
  assert.deepEqual(world.handoffCalls.filter(([name]) => name === 'resumeReopen'), [], 'no resume after unarchive failure')
  assert.deepEqual(world.handoffCalls.filter(([name]) => name === 'checkReopen'), [['checkReopen', { projectId: 'proj-A', sessionId: S.a }]], 'checkReopen ran before the registry attempt')
  const stillArchived = makeRegistry({ archived: [S.a], unarchiveImpl: () => {} })
  const world2 = await memberWorld(t, { registry: stillArchived })
  assert.deepEqual(await world2.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'archive-failed', projectId: 'proj-A' })
  assert.deepEqual(world2.handoffCalls.filter(([name]) => name === 'resumeReopen'), [], 'no resume when unarchive not verified')
  // resumeReopen failure: custom code returned, previously archived ids best-effort re-archived.
  const liveCalls = []
  const live = { id: S.a, followup: (message) => liveCalls.push(message) }
  const registry = makeRegistry({ archived: [S.a] })
  const error = Object.assign(new Error('resume failed'), { name: 'ProjectSessionError', code: 'project-session-log-missing' })
  const handoff = {
    reserve() {}, ensure: async () => ({}), checkReopen: async () => {},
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
  assert.equal(w.queue.records.length, 0, 'no instruction or notice queued on resume failure')
  // Error without a code -> fallback code; re-archive failure does not replace the resume error.
  const registry2 = makeRegistry({ archived: [S.a, S.child], archiveImpl: (id) => { if (id === S.a) throw new Error('cannot restore') } })
  const noCode = new Error('generic resume failure')
  const handoff2 = { reserve() {}, ensure: async () => ({}), checkReopen: async () => {}, resumeReopen: async () => Promise.reject(noCode) }
  const w2 = await memberWorld(t, { registry: registry2, handoff: handoff2 })
  const answer2 = await w2.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child] })
  assert.deepEqual(answer2, { ok: false, code: 'project-reopen-resume-failed', projectId: 'proj-A' })
  assert.equal(w2.queue.records.length, 0, 'no instruction or notice queued on fallback resume failure')
  const archives2 = registry2.calls.filter((c) => c.method === 'archiveSession')
  assert.deepEqual(archives2.map((c) => c.id), [S.a, S.child], 'best-effort tries each previously archived id even after one fails')
})

test('P2-member unarchive fail-closed: handoff.checkReopen runs before any registry.unarchiveSession; checkReopen error returns its code/fallback with zero registry calls; missing checkReopen/resumeReopen is project-reopen-unavailable', async (t) => {
  // Success ordering: checkReopen first, then registry unarchiveSession, then resumeReopen.
  const order = []
  const handoff = {
    reserve() {}, ensure: async () => ({}),
    checkReopen: async (request) => { order.push(['checkReopen', request]) },
    resumeReopen: async (request) => { order.push(['resumeReopen', request]); return { ok: true, projectId: request.projectId, sessionId: request.sessionId } },
  }
  const registry = makeRegistry({ archived: [S.a], order })
  const world = await memberWorld(t, { registry, handoff })
  assert.deepEqual(await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: true, projectId: 'proj-A', sessions: [S.a] })
  assert.deepEqual(order, [
    ['checkReopen', { projectId: 'proj-A', sessionId: S.a }],
    ['unarchiveSession', S.a],
    ['resumeReopen', { projectId: 'proj-A', sessionId: S.a }],
  ], 'checkReopen strictly before unarchiveSession and resumeReopen')
  // checkReopen throws before any registry mutation.
  for (const [label, error, expectedCode] of [
    ['error with code', Object.assign(new Error('mismatch'), { name: 'ProjectSessionError', code: 'project-reopen-mismatch' }), 'project-reopen-mismatch'],
    ['error without code', new Error('generic failure'), 'project-reopen-resume-failed'],
  ]) {
    const calls = []
    const registry2 = makeRegistry({ archived: [S.a] })
    const handoff2 = {
      reserve() {}, ensure: async () => ({}),
      checkReopen: async (request) => { calls.push(['checkReopen', request]); throw error },
      resumeReopen: async (request) => { calls.push(['resumeReopen', request]); return { ok: true, projectId: request.projectId, sessionId: request.sessionId } },
    }
    const w2 = await memberWorld(t, { registry: registry2, handoff: handoff2, live: { id: S.a, followup() { throw new Error('must not deliver') } } })
    const answer = await w2.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a], instruction: 'continue' })
    assert.deepEqual(answer, { ok: false, code: expectedCode, projectId: 'proj-A' }, label)
    assert.deepEqual(registry2.calls, [], label + ': zero unarchive/archive registry calls')
    assert.equal(w2.queue.records.length, 0, label + ': no instruction or notice queued')
    assert.deepEqual(calls, [['checkReopen', { projectId: 'proj-A', sessionId: S.a }]], label + ': only checkReopen ran; no resumeReopen')
    assert.ok(registry2.archivedSessionIds.includes(S.a), label + ': archive state untouched')
  }
  // Missing/non-function handoff methods refuse project-reopen-unavailable before registry mutation.
  for (const [label, handoff3] of [
    ['missing checkReopen', { reserve() {}, ensure: async () => ({}), resumeReopen: async () => ({ ok: true }) }],
    ['checkReopen not function', { reserve() {}, ensure: async () => ({}), checkReopen: 'x', resumeReopen: async () => ({ ok: true }) }],
    ['missing resumeReopen', { reserve() {}, ensure: async () => ({}), checkReopen: async () => {} }],
    ['resumeReopen not function', { reserve() {}, ensure: async () => ({}), checkReopen: async () => {}, resumeReopen: 'x' }],
  ]) {
    const registry3 = makeRegistry({ archived: [S.a] })
    const w3 = await memberWorld(t, { registry: registry3, handoff: handoff3 })
    const answer = await w3.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a] })
    assert.deepEqual(answer, { ok: false, code: 'project-reopen-unavailable', projectId: 'proj-A' }, label)
    assert.deepEqual(registry3.calls, [], label + ': zero registry mutation')
    assert.ok(registry3.archivedSessionIds.includes(S.a), label + ': archive state untouched')
  }
})

test('P2-member unarchive rollback on partial failure: a later unarchiveSession throwing re-archives already-unarchived previously archived ids and returns archive-failed', async (t) => {
  const order = []
  const liveCalls = []
  const live = { id: S.a, followup: (message) => liveCalls.push(message) }
  const registry = makeRegistry({
    archived: [S.a, S.child], order,
    unarchiveImpl: (id, set) => {
      if (id === S.a) { set.delete(id); return }
      if (id === S.child) throw new Error('second unarchive failed')
    },
  })
  const world = await memberWorld(t, { registry, live })
  const answer = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child], instruction: 'continue' })
  assert.deepEqual(answer, { ok: false, code: 'archive-failed', projectId: 'proj-A' })
  assert.deepEqual(order.map(([method, id]) => [method, id]), [
    ['unarchiveSession', S.a], ['unarchiveSession', S.child], ['archiveSession', S.a],
  ], 'rollback re-archives the previously archived id already unarchived')
  const reArchive = registry.calls.find((call) => call.method === 'archiveSession')
  assert.deepEqual(reArchive?.options, { stopActivity: true }, 'rollback archive uses stopActivity:true')
  assert.ok(registry.archivedSessionIds.includes(S.a), 'sA is archived again')
  assert.ok(registry.archivedSessionIds.includes(S.child), 'sChild stayed archived after the throw')
  assert.ok(!world.handoffCalls.some(([name]) => name === 'resumeReopen'), 'no resumeReopen after failed unarchive')
  assert.equal(liveCalls.length, 0, 'no instruction delivered on rollback')
  assert.equal(world.queue.records.length, 0, 'no instruction or notice queued on rollback')
})

test('P2-member unarchive rollback when an id remains archived after the loop: previously archived unarchived ids are re-archived and archive-failed returned', async (t) => {
  const order = []
  const registry = makeRegistry({
    archived: [S.a, S.child], order,
    unarchiveImpl: (id, set) => { if (id === S.a) set.delete(id) /* S.child remains in archivedSessionIds */ },
  })
  const world = await memberWorld(t, { registry })
  const answer = await world.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child] })
  assert.deepEqual(answer, { ok: false, code: 'archive-failed', projectId: 'proj-A' })
  assert.deepEqual(order.slice(0, 2).map(([method, id]) => [method, id]), [
    ['unarchiveSession', S.a], ['unarchiveSession', S.child],
  ], 'both verified ids were attempted in order')
  const rollbacks = order.slice(2)
  assert.ok(rollbacks.length >= 1 && rollbacks.every(([method]) => method === 'archiveSession'), 'rollback re-archives archived ids: ' + JSON.stringify(rollbacks))
  assert.ok(rollbacks.some(([, id]) => id === S.a), 'rollback re-archives the previously archived id that was actually removed')
  for (const call of registry.calls.filter((entry) => entry.method === 'archiveSession')) {
    assert.deepEqual(call.options, { stopActivity: true }, 'rollback archive uses stopActivity:true')
  }
  assert.ok(registry.archivedSessionIds.includes(S.a), 'sA restored to archived')
  assert.ok(registry.archivedSessionIds.includes(S.child), 'sChild still archived')
  assert.ok(!world.handoffCalls.some(([name]) => name === 'resumeReopen'), 'no resumeReopen on verification failure')
  assert.equal(world.queue.records.length, 0, 'no instruction or notice queued on verification failure')
})

// C3: a start that failed after its Session was bound. The Project is start-failed and its handoff stays bound/queued/admitted.
const BOUND_STATES = Object.freeze(['bound', 'queued', 'admitted'])
const failedStart = (state, overrides = {}) => ({ status: 'start-failed', handoff: { requestId: 'req-A', state, lastError: 'project-brief-undelivered' }, bound: BOUND_STATES.includes(state), ...overrides })
/** C3 decision table: every (Project status, handoff state) whose Session is not available to archive or unarchive. */
const UNAVAILABLE = Object.freeze([
  ...[...BOUND_STATES, 'reserved', 'failed'].map((state) => ['starting', state]),
  ['start-failed', 'reserved'], ['start-failed', 'failed'],
  ['active', 'bound'], ['active', 'reserved'], ['active', 'failed'],
])
const portWith = (changes) => {
  const port = makePort()
  for (const [projectId, change] of Object.entries(changes)) port.setProject(projectId, change)
  return port
}
const idsOf = (registry, method) => registry.calls.filter((call) => call.method === method).map((call) => call.id)
/** C4: DSH's registry refuses a Session it has no log of (SDK error name). */
const unknownSession = (id) => Object.assign(new Error('unknown session ' + id), { name: 'WorkspaceUnknownSessionError' })
/** A registry whose archiveSession throws `errorOf(id)` for the `refused` ids and archives the others. */
const refusingRegistry = (refused, errorOf = unknownSession) => makeRegistry({ archiveImpl: (id, options, set) => { if (refused.includes(id)) throw errorOf(id); set.add(id) } })

test('C3-member archive/unarchive refusal DT: starting (any state), start-failed never bound, and active bound/reserved/failed stay project-session-unavailable with no registry, reopen or queue call', async (t) => {
  for (const [status, state] of UNAVAILABLE) {
    for (const method of ['archive', 'unarchive']) {
      const label = [method, status, state].join(' ')
      const w = await memberWorld(t, { port: portWith({ 'proj-A': { status, handoff: { requestId: 'req-A', state } } }), registry: makeRegistry({ archived: method === 'unarchive' ? [S.a] : [] }) })
      assert.deepEqual(await w.projectSessions[method]({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'project-session-unavailable', projectId: 'proj-A' }, label)
      assert.deepEqual(w.registry.calls, [], label + ': no registry call')
      assert.deepEqual(w.handoffCalls, [], label + ': no handoff call')
      assert.equal(w.queue.calls.length, 0, label + ': nothing queued')
    }
  }
})

test('C3-member archive a failed but bound start: same registry call and verification as an active Project, without having run a brief', async (t) => {
  for (const state of BOUND_STATES) {
    const w = await memberWorld(t, { port: portWith({ 'proj-A': failedStart(state) }) })
    assert.deepEqual(await w.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a, S.main, S.child] }), { ok: true, projectId: 'proj-A', sessions: [S.a, S.child] }, state)
    assert.deepEqual(w.registry.calls, [S.a, S.child].map((id) => ({ method: 'archiveSession', id, options: { stopActivity: true } })), state + ': archiveSession(id,{stopActivity:true}) in order')
    assert.deepEqual(w.handoffCalls, [], state + ': no start, check or resume')
    // Verification is not relaxed for a failed start.
    const unverified = await memberWorld(t, { port: portWith({ 'proj-A': failedStart(state) }), registry: makeRegistry({ archiveImpl: () => {} }) })
    assert.deepEqual(await unverified.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'archive-unverified', projectId: 'proj-A' }, state + ': unverified')
    const failing = await memberWorld(t, { port: portWith({ 'proj-A': failedStart(state) }), registry: refusingRegistry([S.a], () => new Error('archive failed')) })
    assert.deepEqual(await failing.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a] }), { ok: false, code: 'archive-failed', projectId: 'proj-A' }, state + ': archive error')
  }
})

test('C3-member unarchive a failed but bound start: lifts and verifies the archive without checkReopen/resumeReopen; the instruction or notice is queued once per real transition; archive -> unarchive -> archive is reversible', async (t) => {
  for (const state of BOUND_STATES) {
    for (const [kind, instruction, wake, text] of [['instruction', 'continue after the retry', true, 'continue after the retry'], ['notice', undefined, false, UNARCHIVED_TEXT]]) {
      const label = state + ' ' + kind
      const w = await memberWorld(t, { port: portWith({ 'proj-A': failedStart(state) }) })
      const request = { projectId: 'proj-A', projectSessionIds: [S.a, S.child], ...(instruction === undefined ? {} : { instruction }) }
      const expected = { ok: true, projectId: 'proj-A', sessions: [S.a, S.child] }
      assert.deepEqual(await w.projectSessions.archive(request), expected, label + ': archived')
      assert.deepEqual(await w.projectSessions.unarchive(request), expected, label + ': unarchived')
      assert.deepEqual(idsOf(w.registry, 'unarchiveSession'), [S.a, S.child], label + ': lifted in order')
      assert.deepEqual(w.registry.archivedSessionIds, [], label + ': nothing stays archived')
      assert.equal(w.queue.records.length, 1, label + ': one record')
      assertProjectLaneRecord(w.queue.records[0], { projectId: 'proj-A', sessionId: S.a, wake, text, label })
      assert.deepEqual(await w.projectSessions.unarchive(request), expected, label + ': repeat while unarchived')
      assert.equal(w.queue.calls.length, 1, label + ': no transition, no second record')
      assert.deepEqual(await w.projectSessions.archive(request), expected, label + ': archived again')
      assert.deepEqual(await w.projectSessions.unarchive(request), expected, label + ': second cycle')
      assert.equal(w.queue.records.length, 2, label + ': a new transition queues a new record')
      assert.notEqual(w.queue.records[1].key, w.queue.records[0].key, label + ': with its own key')
      assert.deepEqual(w.handoffCalls, [], label + ': no checkReopen, resumeReopen or ensure')
    }
  }
})

test('C3-member unarchive a failed but bound start: a throwing or unverified unarchive rolls back to archived and queues nothing', async (t) => {
  for (const [label, unarchiveImpl] of [
    ['second unarchive throws', (id, set) => { if (id === S.child) throw new Error('unarchive failed'); set.delete(id) }],
    ['second stays archived', (id, set) => { if (id !== S.child) set.delete(id) }],
  ]) {
    const registry = makeRegistry({ archived: [S.a, S.child], unarchiveImpl })
    const w = await memberWorld(t, { port: portWith({ 'proj-A': failedStart('bound') }), registry })
    assert.deepEqual(await w.projectSessions.unarchive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child], instruction: 'continue' }), { ok: false, code: 'archive-failed', projectId: 'proj-A' }, label)
    assert.deepEqual([...registry.archivedSessionIds].sort(), [S.a, S.child].sort(), label + ': both archived again')
    assert.equal(w.queue.calls.length, 0, label + ': nothing queued')
    assert.deepEqual(w.handoffCalls, [], label + ': no reopen')
  }
})

test('C4-member archive skipLost: a Session DSH does not know is skipped and left out of the answer only for a start-failed owner; the others are still archived and verified', async (t) => {
  const failed = { 'proj-A': failedStart('bound') }
  const childFailed = { 'proj-child': failedStart('bound', { handoff: { requestId: 'req-child', state: 'bound' } }) }
  const rows = [
    ['only Session lost', failed, [S.a], [S.a], []],
    ['first lost, the rest archived', failed, [S.a, S.child, S.other], [S.a], [S.child, S.other]],
    ['active root, failed child lost', childFailed, [S.a, S.child, S.other], [S.child], [S.a, S.other]],
    ['two failed owners lost', { ...failed, ...childFailed }, [S.a, S.child, S.other], [S.a, S.child], [S.other]],
    ['nothing lost', failed, [S.a, S.child], [], [S.a, S.child]],
  ]
  for (const [label, changes, requested, lost, sessions] of rows) {
    const w = await memberWorld(t, { port: portWith(changes), registry: refusingRegistry(lost) })
    assert.deepEqual(await w.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: requested, skipLost: true }), { ok: true, projectId: 'proj-A', sessions }, label)
    assert.deepEqual(w.registry.calls, requested.map((id) => ({ method: 'archiveSession', id, options: { stopActivity: true } })), label + ': every Session tried once, with DSH\'s own options')
    assert.deepEqual(w.registry.archivedSessionIds, sessions, label + ': the others are archived')
  }
  const unverified = await memberWorld(t, { port: portWith(failed), registry: makeRegistry({ archiveImpl: (id) => { if (id === S.a) throw unknownSession(id) } }) })
  assert.deepEqual(await unverified.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child], skipLost: true }), { ok: false, code: 'archive-unverified', projectId: 'proj-A' }, 'a skipped Session does not relax verification of the others')
})

test('C4-member archive skipLost DT: without skipLost, for an active owner\'s Session or for any other error a refused Session is archive-failed', async (t) => {
  const failed = { 'proj-A': failedStart('bound') }
  const rows = [
    ['no skipLost', failed, S.a, {}, unknownSession],
    ['skipLost false', failed, S.a, { skipLost: false }, unknownSession],
    ['active root lost', {}, S.a, { skipLost: true }, unknownSession],
    ['failed root, active child lost', failed, S.child, { skipLost: true }, unknownSession],
    ['another error', failed, S.a, { skipLost: true }, () => new Error('archive failed')],
    ['another named error', failed, S.a, { skipLost: true }, () => Object.assign(new Error('busy'), { name: 'WorkspaceBusyError' })],
    ['only the message names it', failed, S.a, { skipLost: true }, () => new Error('WorkspaceUnknownSessionError')],
  ]
  for (const [label, changes, refused, options, errorOf] of rows) {
    const w = await memberWorld(t, { port: portWith(changes), registry: refusingRegistry([refused], errorOf) })
    assert.deepEqual(await w.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a, S.child], ...options }), { ok: false, code: 'archive-failed', projectId: 'proj-A' }, label)
  }
  for (const [status, state] of UNAVAILABLE) {
    const w = await memberWorld(t, { port: portWith({ 'proj-A': { status, handoff: { requestId: 'req-A', state } } }), registry: refusingRegistry([S.a]) })
    assert.deepEqual(await w.projectSessions.archive({ projectId: 'proj-A', projectSessionIds: [S.a], skipLost: true }), { ok: false, code: 'project-session-unavailable', projectId: 'proj-A' }, status + ' ' + state + ': skipLost makes no Project available')
    assert.deepEqual(w.registry.calls, [], status + ' ' + state + ': no registry call')
  }
})
