/**
 * L07 (重开已验收任务 / reopen an accepted task), core's half: the board-only
 * fishballInstance.taskSessions.reopen({taskId, sessionId, generation}) member over the real DSH/task/card world. Black box,
 * written from the lead's L07 requirements and planned core contract only.
 *
 * Requirement facts restated:
 * - L07-1: after a host restart, an accepted/archived task Session A (status done, its original taskSessionId archived,
 *   history holding an old marker and its brief, main's model/effort changed to another routable selection) is reopened
 *   by the traced board producer: the same original Session ID is explicitly resumed (no replacement Session, no second
 *   brief), the old archive is lifted, the next model request for that same Session includes the old history marker and
 *   the delivered instruction '复查 X' exactly once, and the request uses main's current provider/model/effort
 *   selection (an unsupported effort falls back to the model's default effort). The task's history prefix is unchanged.
 *   Reopen itself creates no model request. Active schedules deleted by the earlier forced archive stay absent; paused
 *   schedules stay untouched and no schedule create/edit/run/delete is called by reopen.
 * - L07-2 / old generation: old-generation queued records and old parked inbox input do not revive on the reopened
 *   Session; the new-generation instruction is delivered once. Replaying reopen while the board no longer reports the
 *   task closed is refused without side effects (a valid generation request answers {ok:false, code, taskId, sessionId}).
 * - L07-3: after removing the isolated sample's original task-Session log file, reopen fails explicitly {ok:false,
 *   code, taskId, sessionId} with a non-empty typed code; no replacement Session is created, no model request is made,
 *   no instruction is admitted, and ordinary delivery/resume attempts remain blocked by the closed/archived gate.
 * - Failure during resume (not only a missing log: the unarchive boundary missing or throwing, agents.resume missing
 *   or throwing) leaves the task closed and restricted; ordinary resume/delivery attempts still fail. Restoring the log
 *   or boundary lets a later reopen resume the same original Session.
 * - Reopen is board-only: another traced producer row, the detached member and the harness context are wake-invalid
 *   before any side effect; malformed arguments are wake-invalid; the board binding must say this task is closed,
 *   non-closing and bound to sessionId (open, closing, unbound, mismatched or unknown task refuse with a typed code and
 *   no side effects).
 *
 * Level: system, a booted DSH with core (./support/core-world.mjs), the real board disabled, ./l07/world.mjs and the
 * S07 reasoning provider (./model-follow/effort-llm.mjs) to observe the provider/model/effort of every request. Task
 * Sessions are created by the traced board producer's taskSessions.create; the stand-in board port is preset
 * prerequisite state (binding/generation/open/closing); the archive, unarchive, resume, persistence, model selection,
 * wake queue/driver and scheduler are the product's real ones; failures are injected only at the DSH registry/resume
 * boundary. Oracles: the real workspaceRegistry archive set and an observing spy on unarchiveSession, the durable
 * Session logs, the scripted model's per-Session request digests and reasoning-provider records, DSH's own schedule
 * view and persisted Session list. No reopen behaviour is faked.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { S07_LLM, S07_WORLD } from './model-follow/constants.mjs'
import { L07 } from './l07/names.mjs'

const OPTIONS = Object.freeze({ timeout: L07.budget.testMs })
const D = Object.freeze({
  userMessage: 'user/message', turnStart: 'turn/start', turnEnd: 'turn/end', runtimeContext: 'runtime-context',
  briefKind: 'fishball-task-brief', briefPrefix: 'fb_brief_', taskPreset: 'fishball-task',
})
const json = (value) => JSON.stringify(value)
const short = () => randomUUID().slice(0, 8)
const marker = (label) => 'fbtest-l07:' + label + ':' + randomUUID()
const textOf = (content) => (Array.isArray(content) ? content.map((block) => block?.text ?? '').join('\n') : String(content ?? ''))
const countIn = (haystack, needle) => String(haystack ?? '').split(needle).length - 1
const ordinaryUsers = (events) => events.filter((e) => e.type === D.userMessage && e.data?.source?.kind !== D.runtimeContext)
const briefAdmissions = (events, taskId) => events.filter((e) => e.type === D.userMessage && e.data?.id === D.briefPrefix + taskId && e.data?.source?.kind === D.briefKind && e.data?.source?.taskId === taskId)
const usersWith = (events, needle) => events.filter((e) => e.type === D.userMessage && textOf(e.data?.content).includes(needle))
const carrying = (requests, mark) => requests.filter((request) => json(request).includes(mark))
const boardFact = (taskId, key, summary) => ({ source: L07.board, key, wake: true, summary, payloadRef: { taskId } })
const reopenRequest = (made, generation = L07.generation.first) => ({ taskId: made.taskId, sessionId: made.sessionId, generation })
const reopenedResult = (made, generation = L07.generation.reopened) => ({ ok: true, taskId: made.taskId, sessionId: made.sessionId, generation })

const BOOT = Object.freeze({
  extension: path.join(import.meta.dirname, 'l07', 'world.mjs'),
  overlay: [
    L07.boardOff,
    { insert: [{ id: S07_LLM.row, name: path.join(import.meta.dirname, 'model-follow', 'effort-llm.mjs') }] },
    { id: S07_WORLD.defaultModelRow, config: { provider: S07_LLM.provider, model: S07_LLM.MODEL.dshDefault } },
  ],
  profileConfig: { wake: { quietWindowSeconds: 0 } },
})

/** One isolated DSH home, hard restarts over the same home, cleanup in t.after. */
function l07World(t, label) {
  const home = newHome('fb-l07-' + label)
  const state = {
    home, h: null,
    async boot() { state.h = await bootCore(home, BOOT); return state.h },
    async restart() {
      assert.ok(state.h, 'harness: a world is running')
      await state.h.kill()
      state.h = null
      return state.boot()
    },
    call(op, args) { return state.h.call(op, args) },
  }
  t.after(async () => {
    try { await state.h?.stop().catch(() => {}) } finally { removeHome(home, 'fb-l07-' + label) }
  })
  return state
}

/** Creates the task Session as the board does (traced producer), waits for its brief turn, adds a history turn. */
async function setupAccepted(state, label, { schedules = false, parked = null } = {}) {
  const call = (op, args) => state.call(op, args)
  const taskId = 't_l07_' + label + '_' + short()
  const { tasks } = await call('setup', { taskIds: [taskId] })
  const sessionId = tasks[taskId]
  assert.equal(typeof sessionId, 'string', 'harness: task Session: ' + json(tasks))
  const historyMarker = marker('history-' + label)
  const turnRequests = await call('turn', { sessionId, text: historyMarker })
  assert.ok(Array.isArray(turnRequests) && turnRequests.length > 0, 'precondition: the history turn made a model request: ' + json(turnRequests))
  let parkedInjected = null
  if (parked !== null) {
    parkedInjected = await call('l00Inject', { sessionId, marker: parked, sourceKind: 'schedule' })
    assert.deepEqual([parkedInjected.live, parkedInjected.injected], [true, true], 'precondition: parked inbox input inserted')
    assert.equal(await call('l00Flush', { sessionId }), true, 'precondition: parked input flushed to the Session log')
  }
  let schedule = null
  if (schedules) {
    const created = async (name, title, rrule) => {
      const out = await call('l03OwnCall', { sessionId, name: L07.ownTool.create, args: { [L07.taskArgument]: taskId, title, prompt: 'L07 ' + title + ' ' + marker(name), rrule } })
      assert.equal(out.isError, false, 'precondition: own_schedule_create ' + name + ': ' + json(out))
      assert.equal(typeof out.value?.id, 'string', 'precondition: schedule id ' + name + ': ' + json(out.value))
      return out.value.id
    }
    const activeId = await created('active', 'L07 active schedule', L07.rrule.active)
    const pausedId = await created('paused', 'L07 paused schedule', L07.rrule.paused)
    const pausedEdit = await call('l03OwnCall', { sessionId, name: L07.ownTool.edit, args: { [L07.taskArgument]: taskId, id: pausedId, action: 'update', active: false } })
    assert.equal(pausedEdit.isError, false, 'precondition: pause the paused schedule: ' + json(pausedEdit))
    assert.equal((await call('l03ScheduleView', { id: activeId }))?.status, L07.scheduleStatus.active, 'precondition: active schedule')
    assert.equal((await call('l03ScheduleView', { id: pausedId }))?.status, L07.scheduleStatus.paused, 'precondition: paused schedule')
    schedule = { activeId, pausedId }
  }
  // The accepted close: the board's owner approval archives the original task Session; the port is then preset closed.
  const archived = await call('l03Archive', { request: { taskId, sessionId } })
  assert.equal(archived.error, undefined, 'precondition: archive call resolves: ' + json(archived))
  assert.equal(archived.value?.ok, true, 'precondition: archive succeeds: ' + json(archived.value))
  assert.equal(archived.value?.archived, true, 'precondition: Session archived')
  assert.ok((await call('l00Archived')).includes(sessionId), 'precondition: DSH archive set lists the original Session')
  const closed = await call('l00SetStanding', { taskId, open: false, closing: false, generation: L07.generation.first, taskSessionId: sessionId })
  assert.deepEqual([closed.taskSessionId, closed.generation, closed.open, closed.closing], [sessionId, L07.generation.first, false, false], 'precondition: task closed in generation 1')
  if (schedule) {
    const activeAfter = await call('l03ScheduleView', { id: schedule.activeId })
    assert.deepEqual(activeAfter, { id: schedule.activeId, code: L07.scheduleNotFound }, 'precondition: the archive natively removed the active schedule: ' + json(activeAfter))
    const pausedAfter = await call('l03ScheduleView', { id: schedule.pausedId })
    assert.equal(pausedAfter?.status, L07.scheduleStatus.paused, 'precondition: the archive left the paused schedule paused: ' + json(pausedAfter))
    schedule.pausedBefore = JSON.parse(json(pausedAfter))
  }
  return { taskId, sessionId, historyMarker, schedule, parked, logAfterArchive: await call('logEvents', { sessionId }) }
}

/** Hard restart, restore the board's committed closed binding as the stand-in port, verify no live Session returned. */
async function restartClosed(state, made) {
  await state.restart()
  const call = (op, args) => state.call(op, args)
  const standing = await call('l00RegisterPort', { taskId: made.taskId, sessionId: made.sessionId, generation: L07.generation.first, open: false, closing: false })
  assert.deepEqual([standing.taskSessionId, standing.generation, standing.open, standing.closing], [made.sessionId, L07.generation.first, false, false], 'harness: closed binding restored after restart')
  assert.equal(await call('l07LiveOf', { sessionId: made.sessionId }), false, 'precondition: the task Session is cold after restart')
  return { call }
}

/** Saves main's model selection after restart and verifies main itself runs on the expected selection. */
async function applyModel(state, mainId, value, expected, label) {
  const call = (op, args) => state.call(op, args)
  const saved = await call('l07SetModel', { value })
  assert.equal(saved?.provider, value.provider, label + ': saved provider: ' + json(saved))
  assert.equal(saved?.model, value.model, label + ': saved model: ' + json(saved))
  const from = await call('l07Mark')
  const requests = await call('turn', { sessionId: mainId, text: marker('model-check-' + label) })
  assert.ok(Array.isArray(requests) && requests.length > 0, label + ': main ran its turn to observe the selection: ' + json(requests))
  const calls = await call('l07Calls', { sessionId: mainId, from })
  assert.ok(calls.length > 0, label + ': main request reached the reasoning adapter')
  for (const c of calls) assert.deepEqual(c, expected, label + ': main request selection: ' + json(calls))
}

/** The next request(s) of sessionId after the reopen-delivered instruction: old marker present, instruction once, one request. */
async function assertDelivered(state, made, instruction, expectedRoute, label) {
  const call = (op, args) => state.call(op, args)
  const admitted = await until(async () => {
    const events = await call('logEvents', { sessionId: made.sessionId })
    const requests = await call('requests', { sessionId: made.sessionId })
    return usersWith(events, instruction).length > 0 && carrying(requests, instruction).length > 0
  }, L07.budget.deliverMs, L07.budget.pollMs)
  assert.ok(admitted, label + ': the instruction is admitted and reaches a model request')
  assert.equal(await call('idle', { sessionId: made.sessionId }), true, label + ': the resumed task turn settled idle')
  await sleep(L07.budget.settleMs)
  const requests = await call('requests', { sessionId: made.sessionId })
  assert.equal(requests.length, 1, label + ': exactly one model request after reopen for the instruction: ' + json(requests.map((r) => r.at)))
  const [request] = requests
  assert.ok(String(request.texts).includes(made.historyMarker), label + ': the next request carries the old history marker')
  assert.equal(countIn(request.texts, made.historyMarker), 1, label + ': old history marker present once')
  assert.equal(countIn(request.texts, instruction), 1, label + ': the instruction appears exactly once in the request')
  const events = await call('logEvents', { sessionId: made.sessionId })
  assert.equal(briefAdmissions(events, made.taskId).length, 1, label + ': no second brief is sent (exactly one fb_brief_<taskId> admission)')
  assert.equal(usersWith(events, made.historyMarker).length, 1, label + ': old history marker admitted once')
  assert.equal(usersWith(events, instruction).length, 1, label + ': the instruction is admitted exactly once')
  const initialMessages = ordinaryUsers(made.logAfterArchive).map((e) => ({ id: e.data?.id ?? null, text: textOf(e.data?.content) }))
  const afterMessages = ordinaryUsers(events).map((e) => ({ id: e.data?.id ?? null, text: textOf(e.data?.content) }))
  assert.deepEqual(afterMessages.slice(0, initialMessages.length), initialMessages, label + ': the task history prefix is unchanged')
  const calls = await call('l07Calls', { sessionId: made.sessionId, from: 0 })
  assert.ok(calls.length >= 1, label + ': the task request reached the reasoning adapter')
  for (const c of calls) assert.deepEqual(c, expectedRoute, label + ': the task request uses main\'s current model/effort: ' + json(calls))
  return { request, events, calls }
}

function assertFailureResult(out, taskId, sessionId, label) {
  assert.equal(out.missing, undefined, label + ': the member exists: ' + json(out))
  assert.equal(out.error, undefined, label + ': reopen resolves its failure result instead of throwing: ' + json(out))
  assert.equal(out.value?.ok, false, label + ': failure result ok:false: ' + json(out.value))
  assert.equal(typeof out.value?.code, 'string', label + ': typed failure code: ' + json(out.value))
  assert.ok(out.value.code.length > 0, label + ': non-empty failure code: ' + json(out.value))
  assert.equal(out.value.taskId, taskId, label + ': failure names the task')
  assert.equal(out.value.sessionId, sessionId, label + ': failure names the Session')
  assert.deepEqual(Object.keys(out.value).sort(), [...L07.failureKeys], label + ': failure result keys')
}

// ================================================================= L07-CORE-1: resume by original id after restart, current model, history/instruction once, schedules
test('L07-CORE-1 after a hard restart with main changed to another routable model+effort, board-only reopen resumes the archived original taskSessionId by id: archive lifted, no replacement Session or second brief, no model request from reopen itself; the next request for that same Session carries the old history marker and "复查 X" exactly once on main\'s current model/effort, history prefix unchanged; deleted active schedule stays absent and paused schedule untouched with no schedule write; old-generation queued record and old parked inbox input do not revive; replaying reopen while the board reports the task open is refused with no side effect', OPTIONS, async (t) => {
  const state = l07World(t, 'core1')
  await state.boot()
  const call = (op, args) => state.call(op, args)
  const parked = marker('old-parked-input')
  const made = await setupAccepted(state, 'core1', { schedules: true, parked })
  const oldQueuedMarker = marker('old-generation-record')
  assert.deepEqual(await call('l00Enqueue', { taskId: made.taskId, events: boardFact(made.taskId, 'l07-old-' + short(), 'old generation fact ' + oldQueuedMarker) }), { ok: true }, 'old-generation record queued while the task is closed')
  await call('logEvents', { sessionId: made.sessionId })

  const { call: c } = await restartClosed(state, made)
  const mainId = (await c('ensure')).id
  assert.equal(typeof mainId, 'string', 'main exists after restart')
  const persistedBefore = await c('l07PersistedSessions')
  const liveBefore = await c('l07Live')
  assert.ok(!liveBefore.includes(made.sessionId), 'precondition: task Session is not live after restart: ' + json(liveBefore))
  assert.ok((await c('l00Archived')).includes(made.sessionId), 'precondition: the original Session is archived after restart')
  assert.equal((await c('requests', { sessionId: made.sessionId })).length, 0, 'precondition: no model request yet for the task Session')

  const value = { provider: S07_LLM.provider, model: S07_LLM.MODEL.lite, reasoningEffort: S07_LLM.EFFORT.quick }
  const expectedRoute = { provider: S07_LLM.provider, model: S07_LLM.MODEL.lite, effort: S07_LLM.EFFORT.quick }
  await applyModel(state, mainId, value, expectedRoute, 'L07-CORE-1')

  assert.deepEqual(await c('l07SpyInstall'), { present: true }, 'harness: real workspaceRegistry.unarchiveSession is spyable')
  await c('l07SpyReset')
  assert.deepEqual(await c('l03ScheduleSpy'), { present: true }, 'harness: DSH schedule service is spyable')
  const scheduleFrom = await c('l03ScheduleCallCount')

  const out = await c('l07Reopen', { request: reopenRequest(made) })
  assert.equal(out.error, undefined, 'reopen resolves: ' + json(out))
  assert.deepEqual(out.value, reopenedResult(made), 'success result shape and values: ' + json(out.value))
  assert.deepEqual(Object.keys(out.value).sort(), [...L07.okKeys], 'success result keys: ' + json(Object.keys(out.value)))
  const spy = await c('l07SpyCalls', { from: 0 })
  assert.equal(spy.length, 1, 'unarchiveSession called once: ' + json(spy))
  assert.equal(spy[0].sessionId, made.sessionId, 'unarchiveSession names the original Session')
  assert.ok(!(await c('l00Archived')).includes(made.sessionId), 'successful reopen lifts the original archive')
  assert.ok(await until(() => c('l07LiveOf', { sessionId: made.sessionId }), L07.budget.untilMs, L07.budget.pollMs), 'the original Session is resumed live')
  assert.equal((await c('requests', { sessionId: made.sessionId })).length, 0, 'reopen by itself makes no model request')
  assert.equal((await c('l07Calls', { sessionId: made.sessionId, from: 0 })).length, 0, 'reopen by itself reaches no reasoning request')

  const persistedAfter = await c('l07PersistedSessions')
  const beforeIds = new Set(persistedBefore.map((s) => s.id))
  assert.deepEqual(persistedAfter.filter((s) => !beforeIds.has(s.id)), [], 'no replacement Session is created: ' + json({ before: persistedBefore.map((s) => s.id), after: persistedAfter.map((s) => s.id) }))
  const tasksStored = persistedAfter.filter((s) => s.agentPreset === D.taskPreset).map((s) => s.id)
  assert.deepEqual(tasksStored, [made.sessionId], 'the one persisted task Session is the original id')
  const logReopened = await c('logEvents', { sessionId: made.sessionId })
  assert.equal(briefAdmissions(logReopened, made.taskId).length, 1, 'the brief is not resent on resume (one fb_brief_<taskId>)')
  const initialMessages = ordinaryUsers(made.logAfterArchive).map((e) => ({ id: e.data?.id ?? null, text: textOf(e.data?.content) }))
  assert.deepEqual(ordinaryUsers(logReopened).map((e) => ({ id: e.data?.id ?? null, text: textOf(e.data?.content) })), initialMessages, 'history prefix unchanged immediately after resume')
  assert.equal(usersWith(logReopened, parked).length, 0, 'the old parked inbox input is not admitted by the resume')
  assert.equal(usersWith(logReopened, oldQueuedMarker).length, 0, 'the old-generation queued record is not admitted by the resume')

  // Schedules: no manual schedule write by reopen; deleted active absent; paused untouched.
  assert.deepEqual(await c('l03ScheduleCalls', { from: scheduleFrom }), [], 'reopen calls no schedule create/edit/run/delete')
  const activeNow = await c('l03ScheduleView', { id: made.schedule.activeId })
  assert.deepEqual(activeNow, { id: made.schedule.activeId, code: L07.scheduleNotFound }, 'the deleted active schedule is not recreated: ' + json(activeNow))
  const pausedNow = await c('l03ScheduleView', { id: made.schedule.pausedId })
  assert.deepEqual(pausedNow, made.schedule.pausedBefore, 'the paused schedule is left to DSH native lifecycle, unchanged: ' + json(pausedNow))

  // The board commits the reopen: open generation 2, then the single instruction reaches the same Session.
  const reopened = await c('l00SetStanding', { taskId: made.taskId, open: true, generation: L07.generation.reopened, closing: false })
  assert.deepEqual([reopened.taskSessionId, reopened.generation, reopened.open, reopened.closing], [made.sessionId, L07.generation.reopened, true, false], 'preset board commit of the reopen')
  const instruction = L07.instruction.first
  assert.deepEqual(await c('l00Enqueue', { taskId: made.taskId, events: boardFact(made.taskId, 'l07-instruction-' + short(), instruction) }), { ok: true }, 'the instruction enters the reopened lane')
  const delivered = await assertDelivered(state, made, instruction, expectedRoute, 'L07-CORE-1')
  const requests = await c('requests', { sessionId: made.sessionId })
  assert.deepEqual(carrying(requests, parked), [], 'no request carries the old parked input')
  assert.deepEqual(carrying(requests, oldQueuedMarker), [], 'no request carries the old-generation record')
  assert.equal(usersWith(delivered.events, oldQueuedMarker).length, 0, 'the old-generation record is not admitted to the log')
  assert.equal(usersWith(delivered.events, parked).length, 0, 'the old parked input is not admitted to the log')
  assert.deepEqual(await c('l03ScheduleCalls', { from: scheduleFrom }), [], 'reopen + delivery call no schedule write')
  assert.deepEqual(await c('l03ScheduleView', { id: made.schedule.pausedId }), made.schedule.pausedBefore, 'paused schedule still untouched after delivery')
  assert.deepEqual(await c('l03ScheduleView', { id: made.schedule.activeId }), { id: made.schedule.activeId, code: L07.scheduleNotFound }, 'active schedule still absent')

  // Replaying reopen while the board now reports the task open (generation 2): refused without side effects.
  const spyCount = (await c('l07SpyCalls', { from: 0 })).length
  const callsBefore = (await c('l07Calls', { sessionId: made.sessionId, from: 0 })).length
  const logCountBefore = (await c('logEvents', { sessionId: made.sessionId })).length
  const persistedBeforeReplay = await c('l07PersistedSessions')
  const replay = await c('l07Reopen', { request: reopenRequest(made, L07.generation.first) })
  assertFailureResult(replay, made.taskId, made.sessionId, 'replay after open')
  assert.equal((await c('l07SpyCalls', { from: 0 })).length, spyCount, 'replay lifts no archive again')
  assert.equal((await c('l07Calls', { sessionId: made.sessionId, from: 0 })).length, callsBefore, 'replay makes no model request')
  assert.equal((await c('logEvents', { sessionId: made.sessionId })).length, logCountBefore, 'replay appends nothing to the Session')
  assert.deepEqual(await c('l07PersistedSessions'), persistedBeforeReplay, 'replay creates no Session')
  t.diagnostic('L07-CORE-1 model=' + json(delivered.calls) + ' requests=' + requests.length + ' task=' + made.taskId + ' session=' + made.sessionId)
})

// ================================================================= L07-CORE-2: missing original log fails explicitly and stays closed
test('L07-CORE-3 after the isolated sample\'s original task-Session log file is moved away after a restart, owner reopen of the accepted task fails explicitly {ok:false, code, taskId, sessionId} with a non-empty typed code; no replacement Session is created, no model request or instruction occurs, ordinary delivery/resume attempts remain refused by the closed/archived gate; restoring the log lets the same reopen succeed on the same original Session', OPTIONS, async (t) => {
  const state = l07World(t, 'core2')
  await state.boot()
  let call = (op, args) => state.call(op, args)
  const made = await setupAccepted(state, 'core2')
  const archivedBefore = await call('l00Archived')
  assert.ok(archivedBefore.includes(made.sessionId), 'precondition: original Session archived')
  const { call: c0 } = await restartClosed(state, made)
  const c = c0
  const persistedBefore = await c('l07PersistedSessions')
  const markBefore = await c('l07Mark')
  assert.ok((await c('l00Archived')).includes(made.sessionId), 'precondition: archive persisted across restart')
  await c('logEvents', { sessionId: made.sessionId })
  const moved = await c('l07MoveSessionLog', { sessionId: made.sessionId })
  assert.ok(moved.found >= 1 && moved.moved === moved.found, 'precondition: the original log file was moved away: ' + json(moved))
  assert.equal(await c('l07SessionLogPresent', { sessionId: made.sessionId }), false, 'precondition: the log is absent')

  const out = await c('l07Reopen', { request: reopenRequest(made) })
  assertFailureResult(out, made.taskId, made.sessionId, 'missing log')
  assert.equal(await c('l07LiveOf', { sessionId: made.sessionId }), false, 'no Agent is created for the missing Session')
  const liveAfter = await c('l07Live')
  assert.equal(liveAfter.includes(made.sessionId), false, 'original Session not live: ' + json(liveAfter))
  const persistedAfter = await c('l07PersistedSessions')
  const beforeIds = new Set(persistedBefore.map((s) => s.id))
  assert.deepEqual(persistedAfter.filter((s) => !beforeIds.has(s.id)), [], 'no replacement Session is persisted: ' + json(persistedAfter))
  assert.equal((await c('requests', { sessionId: made.sessionId })).length, 0, 'no model request is made for the task Session')
  assert.equal(await c('l07Mark'), markBefore, 'no model request reaches the reasoning adapter at all')
  assert.equal(await c('l07SessionLogPresent', { sessionId: made.sessionId }), false, 'no new log/instruction is materialised')

  // Ordinary delivery/resume attempts remain refused by the closed/archived admission gate.
  const attempt1 = marker('resume-attempt')
  const attempt2 = marker('resolve-attempt')
  const resume = await c('l00AgentsResume', { sessionId: made.sessionId, continuation: attempt1, token: 'l07-missing-resume' })
  const resolve = await c('l00ResolveAgent', { sessionId: made.sessionId, continuation: attempt2 })
  try {
    const blocked = (result) => result?.outcome?.ok === false || result?.followup?.ok === false
    assert.ok(blocked(resume), 'raw agents.resume with continuation is refused for the closed task: ' + json(resume))
    assert.ok(blocked(resolve), 'resolveAgent with continuation is refused for the closed task: ' + json(resolve))
    assert.equal(await c('l07LiveOf', { sessionId: made.sessionId }), false, 'no Agent is live after the refused attempts')
    assert.equal(await c('l07Mark'), markBefore, 'the refused attempts make no model request')
    assert.equal((await c('requests', { sessionId: made.sessionId })).length, 0, 'no request for the task Session')
    const stillArchived = (await c('l00Archived')).includes(made.sessionId)
    assert.ok(stillArchived || (blocked(resume) && blocked(resolve)), 'the original Session remains archived or ordinary delivery stays blocked')
    const liveInput = await c('l00AgentInput', { sessionId: made.sessionId, marker: marker('live-attempt'), how: 'followup' })
    assert.equal(liveInput.invoked, false, 'live followup is not admitted: ' + json(liveInput))
  } finally {
    await c('l00DisposeToken', { token: 'l07-missing-resume' }).catch(() => {})
  }

  // Restore the original log: the same reopen now succeeds on the same original Session.
  const restored = await c('l07RestoreSessionLog', { sessionId: made.sessionId })
  assert.ok(restored.restored >= 1, 'precondition: original log restored')
  assert.equal(await c('l07SessionLogPresent', { sessionId: made.sessionId }), true, 'precondition: log present again')
  const retry = await c('l07Reopen', { request: reopenRequest(made) })
  assert.equal(retry.error, undefined, 'retry resolves: ' + json(retry))
  assert.deepEqual(retry.value, reopenedResult(made), 'retry succeeds on the original id: ' + json(retry.value))
  assert.ok(await until(() => c('l07LiveOf', { sessionId: made.sessionId }), L07.budget.untilMs, L07.budget.pollMs), 'retry resumes the original Session live')
  assert.ok(!(await c('l00Archived')).includes(made.sessionId), 'retry lifts the archive')
  const afterRetry = await c('l07PersistedSessions')
  assert.deepEqual(afterRetry.filter((s) => !new Set(persistedBefore.map((x) => x.id)).has(s.id)), [], 'retry creates no replacement Session')
  const log = await c('logEvents', { sessionId: made.sessionId })
  assert.equal(briefAdmissions(log, made.taskId).length, 1, 'retry sends no second brief')
  assert.equal(usersWith(log, made.historyMarker).length, 1, 'retry preserves the old history marker once')
  assert.equal(await c('l07Mark'), markBefore, 'retry itself makes no model request')
})

// ================================================================= L07-CORE-4: failures during unarchive/resume leave the task closed and restricted
test('L07-CORE-4 a failure during reopen other than a missing log - the unarchive boundary missing or throwing, or agents.resume missing or throwing - resolves {ok:false, code, taskId, sessionId} with a non-empty typed code and leaves the task closed and restricted: no live Agent or replacement Session, no archive is claimed lifted by a failed unarchive, no model request, and ordinary raw resume/delivery attempts remain refused; once the boundary is restored a later reopen succeeds on the same original Session', OPTIONS, async (t) => {
  const state = l07World(t, 'core3')
  await state.boot()
  const call = (op, args) => state.call(op, args)
  const made = await setupAccepted(state, 'core3')
  const { call: c } = await restartClosed(state, made)
  const persistedBefore = await c('l07PersistedSessions')
  const markBefore = await c('l07Mark')
  assert.ok((await c('l00Archived')).includes(made.sessionId), 'precondition: original Session archived')

  const modes = Object.freeze([
    ['unarchive missing', L07.boundary.unarchive, L07.failMode.missing, true],
    ['unarchive throws', L07.boundary.unarchive, L07.failMode.throw, true],
    ['agents.resume throws', L07.boundary.resume, L07.failMode.throw, false],
    ['agents.resume missing', L07.boundary.resume, L07.failMode.missing, false],
  ])
  try {
    for (const [label, boundary, mode] of modes) {
      if (boundary === L07.boundary.resume) await c('l07FailMode', { boundary: L07.boundary.unarchive, mode: L07.failMode.real })
      const patched = await c('l07FailMode', { boundary, mode })
      assert.ok(patched.patched === mode, label + ': boundary patched: ' + json(patched))
      const out = await c('l07Reopen', { request: reopenRequest(made) })
      assertFailureResult(out, made.taskId, made.sessionId, label)
      assert.equal(await c('l07LiveOf', { sessionId: made.sessionId }), false, label + ': no Agent is created/live')
      const persistedAfter = await c('l07PersistedSessions')
      const beforeIds = new Set(persistedBefore.map((s) => s.id))
      assert.deepEqual(persistedAfter.filter((s) => !beforeIds.has(s.id)), [], label + ': no replacement Session')
      assert.equal(await c('l07Mark'), markBefore, label + ': no model request reaches the adapter')
      assert.equal((await c('requests', { sessionId: made.sessionId })).length, 0, label + ': no task model request')
      const standing = await c('l00Standing', { taskId: made.taskId })
      assert.deepEqual([standing?.taskSessionId, standing?.generation, standing?.open], [made.sessionId, L07.generation.first, false], label + ': board standing stays closed in generation 1')
      if (boundary === L07.boundary.unarchive) assert.ok((await c('l00Archived')).includes(made.sessionId), label + ': archive stays when unarchive itself fails')
      const resume = await c('l00AgentsResume', { sessionId: made.sessionId, continuation: marker('blocked-resume'), token: 'l07-fail-' + label.replace(/[^a-z]+/g, '-') })
      const resolve = await c('l00ResolveAgent', { sessionId: made.sessionId, continuation: marker('blocked-resolve') })
      try {
        const blocked = (result) => result?.outcome?.ok === false || result?.followup?.ok === false
        assert.ok(blocked(resume), label + ': raw resume refused while closed: ' + json(resume))
        assert.ok(blocked(resolve), label + ': resolveAgent refused while closed: ' + json(resolve))
        assert.equal(await c('l07LiveOf', { sessionId: made.sessionId }), false, label + ': still no live Agent after refused raw attempts')
        assert.equal(await c('l07Mark'), markBefore, label + ': refused raw attempts make no model request')
      } finally {
        await c('l00DisposeToken', { token: 'l07-fail-' + label.replace(/[^a-z]+/g, '-') }).catch(() => {})
      }
    }
  } finally {
    await c('l07FailMode', { boundary: L07.boundary.real })
  }
  const retry = await c('l07Reopen', { request: reopenRequest(made) })
  assert.equal(retry.error, undefined, 'retry resolves after restoring the boundaries: ' + json(retry))
  assert.deepEqual(retry.value, reopenedResult(made), 'retry succeeds: ' + json(retry.value))
  assert.ok(await until(() => c('l07LiveOf', { sessionId: made.sessionId }), L07.budget.untilMs, L07.budget.pollMs), 'retry resumes the original Session live')
  assert.ok(!(await c('l00Archived')).includes(made.sessionId), 'retry lifts the archive')
  const afterRetry = await c('l07PersistedSessions')
  assert.deepEqual(afterRetry.filter((s) => !new Set(persistedBefore.map((x) => x.id)).has(s.id)), [], 'retry creates no replacement Session')
  assert.equal(await c('l07Mark'), markBefore, 'retry itself makes no model request')
  const log = await c('logEvents', { sessionId: made.sessionId })
  assert.equal(briefAdmissions(log, made.taskId).length, 1, 'retry sends no second brief')
  assert.equal(usersWith(log, made.historyMarker).length, 1, 'retry preserves the old history marker once')
})

// ================================================================= L07-CORE-5: unsupported effort falls back to model default on reopen
test('L07-CORE-5 after restart main\'s model is set to a different routable model with an effort that model does not support: reopen resumes the original Session and the next request keeps that model with the effort of DSH\'s own no-effort control request for it (the model default), carrying the old history marker and "复查 X" once', OPTIONS, async (t) => {
  const state = l07World(t, 'core4')
  await state.boot()
  const call = (op, args) => state.call(op, args)
  const made = await setupAccepted(state, 'core4')
  const { call: c } = await restartClosed(state, made)
  const mainId = (await c('ensure')).id
  assert.equal(typeof mainId, 'string', 'main exists after restart')
  const control = await c('l07Control', { provider: S07_LLM.provider, model: S07_LLM.MODEL.lite })
  assert.ok(control, 'harness: the no-effort control reached the adapter')
  assert.equal(control.model, S07_LLM.MODEL.lite, 'control ran on the chosen model')
  assert.notEqual(control.effort, S07_LLM.EFFORT.depth3, 'precondition: the chosen effort is not supported by the model: ' + json(control))
  const value = { provider: S07_LLM.provider, model: S07_LLM.MODEL.lite, reasoningEffort: S07_LLM.EFFORT.depth3 }
  const expectedRoute = { provider: S07_LLM.provider, model: S07_LLM.MODEL.lite, effort: control.effort }
  await applyModel(state, mainId, value, expectedRoute, 'L07-CORE-5')

  const out = await c('l07Reopen', { request: reopenRequest(made) })
  assert.equal(out.error, undefined, 'reopen resolves: ' + json(out))
  assert.deepEqual(out.value, reopenedResult(made), 'reopen succeeds: ' + json(out.value))
  assert.ok(await until(() => c('l07LiveOf', { sessionId: made.sessionId }), L07.budget.untilMs, L07.budget.pollMs), 'original Session resumed live')
  assert.equal((await c('requests', { sessionId: made.sessionId })).length, 0, 'reopen itself makes no model request')
  assert.ok(!(await c('l00Archived')).includes(made.sessionId), 'archive lifted')
  await c('l00SetStanding', { taskId: made.taskId, open: true, generation: L07.generation.reopened, closing: false })
  const instruction = L07.instruction.first
  assert.deepEqual(await c('l00Enqueue', { taskId: made.taskId, events: boardFact(made.taskId, 'l07-instruction-' + short(), instruction) }), { ok: true }, 'instruction enqueued')
  const delivered = await assertDelivered(state, made, instruction, expectedRoute, 'L07-CORE-5')
  assert.equal(delivered.calls.every((x) => x.effort !== S07_LLM.EFFORT.depth3), true, 'the unsupported effort is never sent: ' + json(delivered.calls))
})

// ================================================================= L07-CORE-6: board-only gate, argument validation, binding decision table
test('L07-CORE-6 board-only reopen: another traced plugin row, the detached member and the harness context are wake-invalid before any unarchive/resume; malformed arguments (ids, missing/blank/invalid generation) are wake-invalid; the board binding must say closed, non-closing and bound to sessionId at the requested closed generation - open, closing, unbound, mismatched (either side), wrong generation, wrong session/generation and unknown tasks refuse with a typed non-empty code and no side effects; the board producer on the closed bound task then resumes the original Session and answers generation + 1', OPTIONS, async (t) => {
  const state = l07World(t, 'core6')
  await state.boot()
  const call = (op, args) => state.call(op, args)
  const made = await setupAccepted(state, 'core6')
  await call('l00Dispose', { sessionId: made.sessionId })
  assert.equal(await call('l07LiveOf', { sessionId: made.sessionId }), false, 'precondition: original Agent disposed (cold)')
  assert.deepEqual(await call('l07SpyInstall'), { present: true }, 'harness: unarchiveSession spy installed')
  await call('l07SpyReset')
  const requestsBefore = (await call('requests', { sessionId: made.sessionId })).length
  const markBefore = await call('l07Mark')
  const persistedBefore = await call('l07PersistedSessions')
  const beforeIds = new Set(persistedBefore.map((s) => s.id))
  const assertRefusedNoSideEffect = async (label, out, taskId, sessionId) => {
    assert.equal(out.missing, undefined, label + ': the member exists: ' + json(out))
    assert.equal(out.error?.code, L07.code.invalid, label + ': wake-invalid: ' + json(out.error))
    assert.equal(out.value, undefined, label + ': refused with no value: ' + json(out))
    assert.deepEqual(await call('l07SpyCalls', { from: 0 }), [], label + ': no unarchive call')
    assert.ok((await call('l00Archived')).includes(made.sessionId), label + ': archive not lifted')
    assert.equal(await call('l07LiveOf', { sessionId: made.sessionId }), false, label + ': original Session not live')
    assert.equal((await call('requests', { sessionId: made.sessionId })).length, requestsBefore, label + ': no model request')
    assert.equal(await call('l07Mark'), markBefore, label + ': no reasoning request')
    assert.deepEqual((await call('l07PersistedSessions')).filter((s) => !beforeIds.has(s.id)), [], label + ': no replacement Session')
  }
  const valid = { taskId: made.taskId, sessionId: made.sessionId, generation: L07.generation.first }

  // Invalid arguments: wake-invalid before any registry/resume side effect.
  const badRequests = Object.freeze([
    ['null request', null], ['array request', []], ['string request', 'fbtest'], ['number request', 42], ['boolean request', true],
    ['empty object', {}], ['only taskId', { taskId: made.taskId }], ['only sessionId', { sessionId: made.sessionId }],
    ['ids without generation', { taskId: made.taskId, sessionId: made.sessionId }],
    ['blank taskId', { taskId: '', sessionId: made.sessionId, generation: L07.generation.first }],
    ['whitespace taskId', { taskId: '   ', sessionId: made.sessionId, generation: L07.generation.first }],
    ['blank sessionId', { taskId: made.taskId, sessionId: '', generation: L07.generation.first }],
    ['whitespace sessionId', { taskId: made.taskId, sessionId: '   ', generation: L07.generation.first }],
    ['non-string taskId', { taskId: 42, sessionId: made.sessionId, generation: L07.generation.first }],
    ['null taskId', { taskId: null, sessionId: made.sessionId, generation: L07.generation.first }],
    ['non-string sessionId', { taskId: made.taskId, sessionId: 42, generation: L07.generation.first }],
    ['null sessionId', { taskId: made.taskId, sessionId: null, generation: L07.generation.first }],
    ['generation 0', { taskId: made.taskId, sessionId: made.sessionId, generation: 0 }],
    ['generation -1', { taskId: made.taskId, sessionId: made.sessionId, generation: -1 }],
    ['generation 1.5', { taskId: made.taskId, sessionId: made.sessionId, generation: 1.5 }],
    ['generation string', { taskId: made.taskId, sessionId: made.sessionId, generation: String(L07.generation.first) }],
    ['generation null', { taskId: made.taskId, sessionId: made.sessionId, generation: null }],
    ['generation MAX_SAFE_INTEGER + 1', { taskId: made.taskId, sessionId: made.sessionId, generation: Number.MAX_SAFE_INTEGER + 1 }],
  ])
  for (const [label, request] of badRequests) {
    const out = await call('l07Reopen', { request })
    await assertRefusedNoSideEffect('invalid ' + label, out, made.taskId, made.sessionId)
  }

  // Board-only gate: another producer row, the detached member, the harness/root context.
  for (const [label, extra] of [
    ['another plugin row', { caller: L07.other }], ['detached member', { how: 'detached' }], ['root context', { how: 'root' }],
  ]) {
    const out = await call('l07Reopen', { request: valid, ...extra })
    await assertRefusedNoSideEffect('caller ' + label, out, made.taskId, made.sessionId)
  }

  // Binding decision table: refusal categories resolve {ok:false, code, taskId, sessionId} with no side effects.
  const otherSession = 'session-fbtest-l07-other-' + short()
  const unknownId = 't_l07_unknown_' + short()
  const unknownSession = 'session-fbtest-l07-unknown-' + short()
  const gen1 = L07.generation.first
  const cases = Object.freeze([
    ['binding mismatch (board binds another)', { taskId: made.taskId, sessionId: made.sessionId, generation: gen1 }, (taskId) => call('l00SetStanding', { taskId, taskSessionId: otherSession, open: false, closing: false, generation: gen1 })],
    ['requested session not the bound one', { taskId: made.taskId, sessionId: otherSession, generation: gen1 }, (taskId) => call('l00SetStanding', { taskId, taskSessionId: made.sessionId, open: false, closing: false, generation: gen1 })],
    ['requested generation not the closed generation', { taskId: made.taskId, sessionId: made.sessionId, generation: L07.generation.reopened }, (taskId) => call('l00SetStanding', { taskId, taskSessionId: made.sessionId, open: false, closing: false, generation: gen1 })],
    ['task open (not closed)', { taskId: made.taskId, sessionId: made.sessionId, generation: gen1 }, (taskId) => call('l00SetStanding', { taskId, taskSessionId: made.sessionId, open: true, closing: false, generation: gen1 })],
    ['task closing (open false)', { taskId: made.taskId, sessionId: made.sessionId, generation: gen1 }, (taskId) => call('l00SetStanding', { taskId, taskSessionId: made.sessionId, open: false, closing: true, generation: gen1 })],
    ['task closing (open true)', { taskId: made.taskId, sessionId: made.sessionId, generation: gen1 }, (taskId) => call('l00SetStanding', { taskId, taskSessionId: made.sessionId, open: true, closing: true, generation: gen1 })],
    ['task unbound', { taskId: made.taskId, sessionId: made.sessionId, generation: gen1 }, (taskId) => call('l00SetStanding', { taskId, taskSessionId: null, open: false, closing: false, generation: gen1 })],
    ['unknown task', { taskId: unknownId, sessionId: unknownSession, generation: gen1 }, () => null],
  ])
  for (const [label, request, preset] of cases) {
    const beforeCalls = await call('l07SpyCalls', { from: 0 })
    await preset(made.taskId)
    const out = await call('l07Reopen', { request })
    assert.equal(out.missing, undefined, label + ': the member exists: ' + json(out))
    assert.equal(out.error, undefined, label + ': refusal resolves instead of throwing: ' + json(out))
    assert.equal(out.value?.ok, false, label + ': ok:false: ' + json(out.value))
    assert.equal(typeof out.value?.code, 'string', label + ': typed code: ' + json(out.value))
    assert.ok(out.value.code.length > 0, label + ': non-empty code: ' + json(out.value))
    assert.equal(out.value.taskId, request.taskId, label + ': taskId echoed')
    assert.equal(out.value.sessionId, request.sessionId, label + ': sessionId echoed')
    assert.deepEqual(Object.keys(out.value).sort(), [...L07.failureKeys], label + ': failure result keys')
    assert.deepEqual(await call('l07SpyCalls', { from: 0 }), beforeCalls, label + ': no unarchive call')
    assert.ok((await call('l00Archived')).includes(made.sessionId), label + ': archive not lifted')
    assert.equal(await call('l07LiveOf', { sessionId: made.sessionId }), false, label + ': original not live')
    assert.equal(await call('l07LiveOf', { sessionId: otherSession }), false, label + ': other Session not resumed')
    assert.equal((await call('requests', { sessionId: made.sessionId })).length, requestsBefore, label + ': no model request')
    assert.equal(await call('l07Mark'), markBefore, label + ': no reasoning request')
    assert.deepEqual((await call('l07PersistedSessions')).filter((s) => !beforeIds.has(s.id)), [], label + ': no replacement Session')
    await call('l00SetStanding', { taskId: made.taskId, taskSessionId: made.sessionId, open: false, closing: false, generation: L07.generation.first })
  }

  // Control: the board producer on the closed bound task resumes the original Session.
  await call('l07SpyReset')
  const ok = await call('l07Reopen', { request: valid })
  assert.equal(ok.error, undefined, 'control: reopen resolves: ' + json(ok))
  assert.deepEqual(ok.value, reopenedResult(made), 'control: success result: ' + json(ok.value))
  const spy = await call('l07SpyCalls', { from: 0 })
  assert.equal(spy.length, 1, 'control: unarchive called once')
  assert.equal(spy[0].sessionId, made.sessionId, 'control: unarchive names the original Session')
  assert.ok(await until(() => call('l07LiveOf', { sessionId: made.sessionId }), L07.budget.untilMs, L07.budget.pollMs), 'control: original Session resumed live')
  assert.ok(!(await call('l00Archived')).includes(made.sessionId), 'control: archive lifted')
  assert.deepEqual((await call('l07PersistedSessions')).filter((s) => !beforeIds.has(s.id)), [], 'control: no replacement Session')
  assert.equal(await call('l07Mark'), markBefore, 'control: reopen itself makes no model request')
})