/**
 * P2 manager/project-message tests: projectRecordOf normalization and createProjectMessage guards,
 * binding/archive checks, deterministic ids, queue enqueue shape and idempotency/conflict.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { storeModule, queueModule, boardPort, openWakeStore, createWakeQueue, MAIN_TARGET } from './p2-wake-world.mjs'

const loadManager = (file) => importBound(resolve(import.meta.dirname, '../../src/manager', file))
const { createProjectMessage, projectRecordOf } = await loadManager('project-message.js')
const projectTarget = storeModule.projectTarget
const { emptyQueueState } = storeModule
const SESSION = { main: 'session-main', project: 'session-fishball-project-A', other: 'session-fishball-project-B' }
const activeRecord = { sessionId: SESSION.project, status: 'active', handoff: { requestId: 'req-A', state: 'queued' }, messageId: 'fb_project_brief_proj-A', bound: true }
const projectPort = (overrides = {}) => ({ ...boardPort({ projects: { 'proj-A': activeRecord } }), ...overrides })
const recordPort = (record) => ({
  projectHandoffState: () => record,
  projectIdForSession: (sessionId) => record && record.sessionId === sessionId ? 'proj-A' : null,
  projectSessionIdFor: () => record?.sessionId ?? null,
})
function fakeStorage() {
  const disk = { value: emptyQueueState() }
  const ctx = { storage: { domain: { open: async () => ({ global: {
    get: () => structuredClone(disk.value),
    async set(next) { disk.value = structuredClone(next) },
  }, close() {} }) } } }
  return { disk, ctx }
}
async function world(t, options = {}) {
  const port = Object.hasOwn(options, 'port') ? options.port : projectPort()
  const archived = options.archived ?? (() => false)
  const mainSessionId = options.mainSessionId
  const { ctx } = fakeStorage()
  const store = await openWakeStore(ctx, { defineDomain: (spec) => spec })
  const queue = createWakeQueue({ store, now: () => 1_000_000, delaySeconds: () => 0 })
  t.after(() => queue.close())
  const state = { mainId: SESSION.main }
  const messenger = createProjectMessage({
    port, queue, archived,
    mainSessionId: mainSessionId ?? (() => state.mainId),
  })
  return { store, queue, messenger, state }
}
const pendingOf = (store, key) => store.read().pending.find((r) => r.key === key)

test('P2-manager projectRecordOf: ok normalized record, unknown project, unavailable port/malformed answers', () => {
  const raw = { sessionId: SESSION.project, status: 'active', handoff: { requestId: 'r', state: 'queued' }, messageId: 'm', bound: true }
  const ok = projectRecordOf(recordPort(raw), 'proj-A')
  assert.deepEqual(ok, { state: 'ok', record: { projectId: 'proj-A', sessionId: SESSION.project, status: 'active', handoff: { requestId: 'r', state: 'queued' }, bound: true, messageId: 'm' } })
  assert.deepEqual(Object.keys(ok.record).sort(), ['bound', 'handoff', 'messageId', 'projectId', 'sessionId', 'status'])
  const unbound = projectRecordOf(recordPort({ ...raw, bound: undefined }), 'proj-A')
  assert.equal(unbound.state, 'ok')
  assert.equal(unbound.record.bound, false, 'absent bound normalizes false')
  assert.deepEqual(projectRecordOf(recordPort(null), 'proj-A'), { state: 'unknown' })
  assert.deepEqual(projectRecordOf(recordPort(undefined), 'proj-A'), { state: 'unknown' })
  for (const [label, port] of [
    ['no port', undefined], ['null port', null], ['empty port', {}],
    ['projectHandoffState not function', { projectHandoffState: 'x' }],
    ['projectHandoffState throws', { projectHandoffState() { throw new Error('unreadable') } }],
    ['projectHandoffState non-object', recordPort('bad')],
    ['projectHandoffState array', recordPort([])],
  ]) {
    const answer = projectRecordOf(port, 'proj-A')
    assert.equal(answer.state, 'unavailable', label + ': ' + JSON.stringify(answer))
  }
})

test('P2-manager message input validation: non-object/malformed projectId/blank text/invalid messageId -> invalid-input with field text for blank text; no queue effects', async (t) => {
  const w = await world(t)
  const empty = JSON.stringify(w.store.read().pending)
  for (const request of [null, undefined, 'text', 42, true, []]) {
    const answer = await w.messenger.message(request)
    assert.equal(answer?.ok, false, 'non-object ' + JSON.stringify(request))
    assert.equal(answer?.code, 'invalid-input')
  }
  for (const projectId of [undefined, null, '', '   ', '\t\n', 0, 42, true, false, {}, [], ['proj-A']]) {
    const answer = await w.messenger.message({ projectId, text: 'hello' })
    assert.equal(answer?.ok, false, 'projectId ' + JSON.stringify(projectId))
    assert.equal(answer?.code, 'invalid-input')
  }
  for (const text of ['', '   ', '\t\n', ' \n ']) {
    const answer = await w.messenger.message({ projectId: 'proj-A', text })
    assert.deepEqual([answer?.ok, answer?.code, answer?.field], [false, 'invalid-input', 'text'], 'blank text ' + JSON.stringify(text))
  }
  for (const text of [undefined, null, 0, 42, true, false, {}, [], ['text']]) {
    const answer = await w.messenger.message({ projectId: 'proj-A', text })
    assert.deepEqual([answer?.ok, answer?.code], [false, 'invalid-input'], 'non-string text ' + JSON.stringify(text))
  }
  for (const messageId of ['', '   ', '\t', null, 0, 42, true, false, {}, [], ['m']]) {
    const answer = await w.messenger.message({ projectId: 'proj-A', text: 'hello', messageId })
    assert.equal(answer?.ok, false, 'messageId ' + JSON.stringify(messageId))
    assert.equal(answer?.code, 'invalid-input')
  }
  assert.equal(JSON.stringify(w.store.read().pending), empty, 'no record on invalid input')
})

test('P2-manager message decision table: p_default, unknown Project, missing/unreadable port, unbound/inactive/failed Project -> typed refusals without queueing', async (t) => {
  const cases = [
    ['p_default', projectPort(), { projectId: 'p_default', text: 'hello' }, 'default-project'],
    ['p_default with active record', recordPort({ ...activeRecord, sessionId: SESSION.main }), { projectId: 'p_default', text: 'hello' }, 'default-project'],
    ['unknown project', recordPort(null), { projectId: 'proj-A', text: 'hello' }, 'project-not-found'],
    ['missing port', undefined, { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['null port', null, { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['port without projectHandoffState', {}, { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['port throwing', { projectHandoffState() { throw new Error('unreadable') } }, { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['no session id', recordPort({ ...activeRecord, sessionId: null }), { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['blank session id', recordPort({ ...activeRecord, sessionId: '   ' }), { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['status starting', recordPort({ ...activeRecord, status: 'starting', handoff: { state: 'reserved' } }), { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['status start-failed', recordPort({ ...activeRecord, status: 'start-failed', handoff: { state: 'failed' } }), { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['status active handoff failed', recordPort({ ...activeRecord, status: 'active', handoff: { state: 'failed' } }), { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['status active handoff reserved', recordPort({ ...activeRecord, status: 'active', handoff: { state: 'reserved' } }), { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['status active handoff bound', recordPort({ ...activeRecord, status: 'active', handoff: { state: 'bound' } }), { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['binding mismatch', { ...recordPort(activeRecord), projectIdForSession: () => 'proj-B' }, { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['binding null', { ...recordPort(activeRecord), projectIdForSession: () => null }, { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
    ['binding throws', { ...recordPort(activeRecord), projectIdForSession() { throw new Error('unreadable') } }, { projectId: 'proj-A', text: 'hello' }, 'project-session-unavailable'],
  ]
  for (const [label, port, request, code] of cases) {
    const w = await world(t, { port })
    const answer = await w.messenger.message(request)
    assert.equal(answer?.ok, false, label + ': refused ' + JSON.stringify(answer))
    assert.equal(answer?.code, code, label + ': code')
    assert.equal(w.store.read().pending.length, 0, label + ': nothing queued')
  }
})

test('P2-manager message success: active bound Project queues exact project-message target/record, uses current mainSessionId and given or deterministic messageId', async (t) => {
  const port = projectPort()
  const w = await world(t, { port })
  const target = projectTarget(SESSION.project)
  const given = 'caller-given-1'
  const first = await w.messenger.message({ projectId: 'proj-A', text: 'exact project text\nline 2 🚀', messageId: given })
  assert.deepEqual(first, { ok: true, projectId: 'proj-A', sessionId: SESSION.project, state: 'queued' })
  const record = pendingOf(w.store, given)
  assert.ok(record, 'record key is request.messageId')
  assert.equal(record.origin, WAKE_ORIGIN.projectMessage)
  assert.deepEqual(record.target, target)
  assert.deepEqual({ ...record.delivery }, { projectId: 'proj-A', taskId: null })
  assert.deepEqual({ ...record.payloadRef }, { projectId: 'proj-A', fromSessionId: SESSION.main })
  assert.equal(record.summary, 'exact project text\nline 2 🚀')
  // mainSessionId is read at call time.
  w.state.mainId = 'session-main-2'
  await w.messenger.message({ projectId: 'proj-A', text: 'second text', messageId: 'caller-given-2' })
  assert.deepEqual({ ...pendingOf(w.store, 'caller-given-2').payloadRef }, { projectId: 'proj-A', fromSessionId: 'session-main-2' })
  // Deterministic fallback: same request without messageId -> one record; a fresh queue produces the same key.
  await w.messenger.message({ projectId: 'proj-A', text: 'fallback text' })
  await w.messenger.message({ projectId: 'proj-A', text: 'fallback text' })
  const fallbacks = w.store.read().pending.filter((r) => r.summary === 'fallback text')
  assert.equal(fallbacks.length, 1, 'same text fallback is idempotent')
  const fallbackKey = fallbacks[0].key
  assert.ok(typeof fallbackKey === 'string' && fallbackKey.trim() !== '', 'fallback key nonblank')
  assert.notEqual(fallbackKey, given)
  const fresh = await world(t, { port })
  fresh.state.mainId = 'session-main-2'
  await fresh.messenger.message({ projectId: 'proj-A', text: 'fallback text' })
  assert.ok(fresh.store.read().pending.some((r) => r.key === fallbackKey), 'fallback key is deterministic across fresh instances')
  // Binding check when provided passes for the matching Project; absent projectIdForSession also succeeds.
  const noBindingMethod = projectPort()
  delete noBindingMethod.projectIdForSession
  const w2 = await world(t, { port: noBindingMethod })
  assert.equal((await w2.messenger.message({ projectId: 'proj-A', text: 'no binding check' })).ok, true)
  // Handoff admitted is also available.
  const w3 = await world(t, { port: recordPort({ ...activeRecord, handoff: { requestId: 'r', state: 'admitted' } }) })
  assert.equal((await w3.messenger.message({ projectId: 'proj-A', text: 'admitted project' })).ok, true)
})

test('P2-manager message idempotency/conflict and archive: same id+text one record; same id different text invalid-input and unchanged; archived Project refuses project-archived', async (t) => {
  const w = await world(t)
  const first = await w.messenger.message({ projectId: 'proj-A', text: 'same text', messageId: 'same-id' })
  assert.equal(first.ok, true)
  const second = await w.messenger.message({ projectId: 'proj-A', text: 'same text', messageId: 'same-id' })
  assert.equal(second.ok, true, 'identical retry is idempotent')
  assert.equal(w.store.read().pending.filter((r) => r.key === 'same-id').length, 1, 'only one record')
  assert.equal(w.store.read().pending.find((r) => r.key === 'same-id').summary, 'same text')
  const conflict = await w.messenger.message({ projectId: 'proj-A', text: 'different text', messageId: 'same-id' })
  assert.deepEqual([conflict?.ok, conflict?.code], [false, 'invalid-input'])
  assert.equal(w.store.read().pending.filter((r) => r.key === 'same-id').length, 1)
  assert.equal(w.store.read().pending.find((r) => r.key === 'same-id').summary, 'same text', 'conflict leaves original record unchanged')
  // Archive read at call time via archived(sessionId).
  const seen = []
  let isArchived = false
  const w2 = await world(t, {
    archived: (sessionId) => { seen.push(sessionId); return isArchived },
  })
  assert.equal((await w2.messenger.message({ projectId: 'proj-A', text: 'before archive' })).ok, true)
  assert.deepEqual(seen, [SESSION.project], 'archived called with the bound Project session id')
  isArchived = true
  const archivedAnswer = await w2.messenger.message({ projectId: 'proj-A', text: 'after archive' })
  assert.deepEqual([archivedAnswer?.ok, archivedAnswer?.code], [false, 'project-archived'])
  assert.equal(w2.store.read().pending.filter((r) => r.summary === 'after archive').length, 0)
  // archived true wins over queueing even if messageId is provided.
  const again = await w2.messenger.message({ projectId: 'proj-A', text: 'after archive 2', messageId: 'arch-2' })
  assert.equal(again?.code, 'project-archived')
  assert.equal(pendingOf(w2.store, 'arch-2'), undefined)
})