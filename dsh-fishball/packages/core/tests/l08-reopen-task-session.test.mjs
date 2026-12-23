/**
 * L08 (owner Reopen of a dropped task with its own ordinary task Session), fishball-core's half.
 * Black box, derived from the L08 requirements and the published taskSessions.reopen contract only.
 *
 * Restated facts:
 * - taskSessions.reopen({taskId, sessionId, generation}) is board-only. It verifies the stored original log
 *   (header, task folder, brief credential), unarchives the Session through DSH's workspace registry, then
 *   explicitly resumes that same ID (never creating a replacement), applying main's current effective model
 *   selection; an old live Agent is disposed first. It answers {ok:true, taskId, sessionId, generation:next} or
 *   {ok:false, taskId, sessionId, code} and queues no input.
 * - L08-1: after a model switch on main the next request of the reopened Session uses main's current effective
 *   selection (unsupported effort falls back to the new model's default). Its original ID, history, brief and
 *   owner words are unchanged; the board's new instruction becomes the appended new input, delivered once.
 * - L08-2: replaying the reopen/instruction does not deliver a second instruction; old generation pending wakes,
 *   awaitingRequest continuations, parked inbox input and old card answers do not deliver to or auto-continue the
 *   new generation; native schedules are neither recreated, re-enabled nor deleted by reopen.
 * - L08-3: a missing/corrupt log, unarchive failure or resume failure reports a failure, creates no replacement
 *   Session, makes no model request and leaves the card not executable (standing still closed).
 * - Invalid/non-board callers and mismatched standing are refused without side effects.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { sleep, until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { S07_LLM, S07_WORLD } from './model-follow/constants.mjs'
import { L08_CORE } from './l08/names.mjs'

const L = S07_LLM
const M = L.MODEL
const E = L.EFFORT
const B = L08_CORE.budget
const OPTIONS = Object.freeze({ timeout: L08_CORE.budget.testMs })
const json = JSON.stringify
const marker = (label) => 'l08:' + label + ':' + randomUUID()
const short = () => randomUUID().slice(0, 8)
const route = (model, effort) => ({ provider: L.provider, model, effort: effort ?? null })
const H = {}

before(async () => {
  H.h = await bootCore(undefined, {
    extension: path.join(import.meta.dirname, 'l08', 'world.mjs'),
    overlay: [
      { insert: [{ id: L.row, name: path.join(import.meta.dirname, 'model-follow', 'effort-llm.mjs') }] },
      { id: S07_WORLD.defaultModelRow, config: { provider: L.provider, model: M.deep, reasoningEffort: E.depth3 } },
    ],
    profileConfig: {
      wake: { quietWindowSeconds: L08_CORE.quietWindowSeconds },
    },
  })
  assert.equal((await call('l08PortInstall')).ok, true, 'harness: mutable board port installed')
  assert.equal(await call('l08OpenBoard'), true, 'harness: board producer queue opened')
  H.main = (await call('ensure')).id
  const spy = await call('l08SpyInstall')
  assert.equal(spy.installed, true, 'harness: agents/registry spy: ' + json(spy))
  assert.equal(spy.resume, true, 'harness: agents.resume wrapped')
  assert.equal(spy.unarchiveSession, true, 'harness: workspaceRegistry.unarchiveSession wrapped')
  await call('l08ScheduleSpyInstall')
})
after(async () => { await H.h?.stop() })

const call = (op, args) => H.h.call(op, args)
const callsOf = (sessionId, from = 0) => call('s07Calls', { sessionId, from })
const callsMark = async (sessionId) => (await callsOf(sessionId)).length
const sameRoute = (a, b) => json(a) === json(b)

async function controlRoute(model, effort) {
  if (effort !== undefined) return route(model, effort)
  const c = await call('s07Control', { provider: L.provider, model })
  return { provider: c.provider, model: c.model, effort: c.effort }
}

async function newTask(label, briefMarker = marker('brief-' + label)) {
  const taskId = 't_l08_' + label + '_' + short()
  const created = await call('s07Create', { taskId, text: briefMarker })
  assert.equal(created.ok, true, label + ': harness create: ' + json(created))
  const sessionId = created.sessionId
  const first = await call('s04FirstTurn', { sessionId })
  assert.deepEqual(first, { ended: true, idle: true }, label + ': brief turn ended')
  return { taskId, sessionId, briefMarker }
}

async function switchMain(setting, expected, label) {
  const live = await call('s07SetDefault', { selection: setting })
  assert.equal(live.provider, setting.provider, label + ': DSH default provider: ' + json(live))
  assert.equal(live.model, setting.model, label + ': DSH default model: ' + json(live))
  assert.equal(live.reasoningEffort ?? undefined, setting.reasoningEffort, label + ': DSH default effort: ' + json(live))
  let last = null
  const ok = await until(async () => {
    last = await call('s07Turn', { sessionId: H.main, text: marker('main-' + label) })
    return last.calls?.length > 0 && last.calls.every((c) => sameRoute(c, expected))
  }, B.applyMs, 250)
  assert.ok(ok, label + ': main never ran on ' + json(expected) + '; last ' + json(last))
}

async function closeTask(task, via = 'archiveTask') {
  await call('l08SetStanding', { taskId: task.taskId, open: false, generation: L08_CORE.generation.first, closing: false })
  let out
  if (via === 'archiveTask') {
    out = await call('l08TaskSessionCall', { member: 'archiveTask', args: [task.taskId] })
    assert.equal(out.value?.ok, true, 'harness: archiveTask: ' + json(out))
  } else {
    await call('l08Archive', { sessionId: task.sessionId, archived: true })
  }
  assert.ok((await call('l08Archived')).includes(task.sessionId), 'precondition: Session archived')
  return out
}

async function disposeIfLive(sessionId) {
  if (await call('l08Live', { sessionId })) await call('s07Dispose', { sessionId })
  assert.equal(await call('l08Live', { sessionId }), false, 'precondition: Session cold')
}

async function reopenOk(task, generation = L08_CORE.generation.first) {
  const out = await call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation })
  assert.ok(out?.value !== undefined, 'reopen resolves: ' + json(out))
  assert.equal(out.value.ok, true, 'reopen succeeds: ' + json(out.value))
  assert.deepEqual([out.value.taskId, out.value.sessionId, out.value.generation], [task.taskId, task.sessionId, generation + 1], 'reopen answer: ' + json(out.value))
  return out.value
}

function instructionEvent(taskId, key, text) {
  return {
    source: 'fishball-taskboard', key, wake: true,
    summary: 'Task board: the owner reopened this task. ' + text,
    payloadRef: { taskIds: [taskId], instruction: true, repeatText: text },
  }
}

async function enqueue(taskId, event) {
  const out = await call('l08Enqueue', { taskId, events: event })
  assert.equal(out.ok, true, 'harness: enqueueForTask: ' + json(out))
  return out
}

async function waitDelivered(sessionId, text, fromCalls) {
  const ok = await until(async () => {
    const messages = await call('l08UserMessages', { sessionId })
    const calls = await callsOf(sessionId)
    return messages.some((m) => m.text.includes(text)) && calls.length > fromCalls
  }, B.deliverMs, B.pollMs)
  assert.ok(ok, 'harness: instruction delivered and requested: ' + text)
  assert.equal(await call('idle', { sessionId }), true, 'harness: resumed Session idle after instruction')
}

const spySince = async (from) => call('l08SpyCalls', { from })
const spyNames = (calls) => calls.map((c) => c.name)
const countOf = (calls, name) => calls.filter((c) => c.name === name).length

// ================================================================= L08-C1: success, model refresh/fallback, history, one instruction, schedules
test('L08-C1 ST/DT: after main switches to a model lacking the set effort, reopening a dropped task A unarchives and explicitly resumes its original Session (no create), keeps its ID/history/brief/owner words, makes the first new request use main\'s effective fallback selection, appends the owner instruction once to the new generation, and leaves native schedules untouched', OPTIONS, async () => {
  const seed = await controlRoute(M.deep, E.depth3)
  const mainFirst = await call('s07Turn', { sessionId: H.main, text: marker('main-seed') })
  assert.ok(mainFirst.calls.length > 0 && mainFirst.calls.every((c) => sameRoute(c, seed)), 'harness: main runs the seeded model: ' + json(mainFirst.calls))
  const a = await newTask('c1')
  const briefMessages = await call('l08UserMessages', { sessionId: a.sessionId })
  assert.equal(briefMessages.filter((m) => m.source?.kind === L08_CORE.briefKind).length, 1, 'one brief credential')
  assert.equal(briefMessages.find((m) => m.source?.kind === L08_CORE.briefKind).id, 'fb_brief_' + a.taskId, 'brief credential id')
  const firstCalls = await callsOf(a.sessionId)
  assert.ok(firstCalls.length > 0 && firstCalls.every((c) => sameRoute(c, seed)), 'brief ran on the seeded model: ' + json(firstCalls))
  // A keeps history (an old owner message) before it is dropped.
  const oldWords = marker('old-owner-words')
  const oldTurn = await call('s07Turn', { sessionId: a.sessionId, text: oldWords })
  assert.equal(oldTurn.idle, true, 'precondition: history turn ended')
  assert.ok(oldTurn.calls.every((c) => sameRoute(c, seed)), 'old history turn on seed: ' + json(oldTurn.calls))
  const headerBefore = await call('header', { sessionId: a.sessionId })
  // One paused native schedule on the task.
  const made = await call('l08OwnCall', { sessionId: a.sessionId, name: L08_CORE.tool.scheduleCreate, args: { taskId: a.taskId, title: L08_CORE.schedule.title, prompt: L08_CORE.schedule.prompt, rrule: L08_CORE.schedule.rrule } })
  assert.equal(made.isError, false, 'precondition: task creates its own schedule: ' + made.text)
  const scheduleId = made.value?.id
  assert.equal(typeof scheduleId, 'string', 'precondition: schedule id: ' + made.text)
  const paused = await call('l08OwnCall', { sessionId: a.sessionId, name: L08_CORE.tool.scheduleEdit, args: { taskId: a.taskId, id: scheduleId, action: 'update', active: false } })
  assert.equal(paused.isError, false, 'precondition: task pauses its schedule: ' + paused.text)
  // Main switches to lite with an effort lite does not support: fallback is lite's default effort.
  const expected = await controlRoute(M.lite)
  await switchMain({ provider: L.provider, model: M.lite, reasoningEffort: E.unknown }, expected, 'c1')
  assert.ok(expected.effort !== null, 'harness: lite has a default effort control')
  // Drop/close precondition through L06 archiveTask.
  await closeTask(a)
  const archivedBefore = await call('l08Archived')
  assert.ok(archivedBefore.includes(a.sessionId), 'precondition: original Session archived')
  const liveAfterClose = await call('l08Live', { sessionId: a.sessionId })
  // Observation before reopen.
  const callsBeforeReopen = await callsMark(a.sessionId)
  const messagesBefore = (await call('l08UserMessages', { sessionId: a.sessionId })).length
  const turnsBefore = (await call('logEvents', { sessionId: a.sessionId })).filter((e) => e.type === 'turn/start').length
  const catalogBefore = await call('l08ScheduleCatalog')
  assert.equal(catalogBefore.filter((entry) => entry.id === scheduleId).length, 1, 'precondition: one schedule record')
  assert.equal(catalogBefore.find((entry) => entry.id === scheduleId).status, L08_CORE.schedule.status.paused, 'precondition: schedule paused')
  const scheduleMark = await call('l08ScheduleMark')
  const spyMark = await call('l08SpyMark')
  // Controlled reopen as the board producer.
  await reopenOk(a)
  const reopenedSpy = await spySince(spyMark)
  assert.equal(countOf(reopenedSpy, 'agents.create'), 0, 'no replacement Session created: ' + json(spyNames(reopenedSpy)))
  assert.equal(countOf(reopenedSpy, 'registry.unarchiveSession'), 1, 'unarchive called: ' + json(reopenedSpy))
  assert.deepEqual(reopenedSpy.find((c) => c.name === 'registry.unarchiveSession').args.sessionId, a.sessionId, 'unarchive names the original id')
  assert.equal(countOf(reopenedSpy, 'agents.resume'), 1, 'explicit resume called once: ' + json(reopenedSpy))
  assert.equal(reopenedSpy.find((c) => c.name === 'agents.resume').args.resumeSessionId, a.sessionId, 'resume names the original id')
  assert.equal((await call('l08Archived')).includes(a.sessionId), false, 'Session unarchived')
  assert.equal(await call('l08Live', { sessionId: a.sessionId }), true, 'original Session live')
  assert.equal(await callsMark(a.sessionId), callsBeforeReopen, 'reopen itself made no model request')
  assert.equal((await call('l08UserMessages', { sessionId: a.sessionId })).length, messagesBefore, 'reopen queued no input')
  assert.deepEqual(await call('l08ScheduleCalls', { from: scheduleMark }), [], 'reopen made no native schedule write')
  assert.deepEqual(await call('l08ScheduleCatalog'), catalogBefore, 'native schedule lifecycle unchanged by reopen')
  assert.equal(liveAfterClose === true || liveAfterClose === false, true, 'diagnostic live-after-close: ' + liveAfterClose)

  // The board commits the reopened card's standing at generation 2 and the instruction fact is handed over once.
  await call('l08SetStanding', { taskId: a.taskId, open: true, generation: L08_CORE.generation.reopened, closing: false })
  const instruction = '改用方案 Y ' + marker('instruction')
  const key = 'reopen:' + randomUUID()
  const fromCalls = await callsMark(a.sessionId)
  const fromRequests = await call('s04RequestCount')
  await enqueue(a.taskId, instructionEvent(a.taskId, key, instruction))
  await waitDelivered(a.sessionId, instruction, fromCalls)
  const newCalls = (await callsOf(a.sessionId)).slice(fromCalls)
  assert.ok(newCalls.length > 0, 'the new instruction produced a model request')
  assert.ok(newCalls.every((c) => sameRoute(c, expected)), 'next request uses main\'s current effective selection ' + json(expected) + ': ' + json(newCalls))
  // History, brief credential and owner words are unchanged; the instruction is appended after them.
  const messages = await call('l08UserMessages', { sessionId: a.sessionId })
  const briefMarkers = messages.filter((m) => m.id === 'fb_brief_' + a.taskId && m.source?.kind === L08_CORE.briefKind)
  assert.equal(briefMarkers.length, 1, 'one original brief credential')
  assert.ok(briefMarkers[0].text.includes(a.briefMarker), 'brief text unchanged')
  const oldIndex = messages.findIndex((m) => m.text.includes(oldWords) && m.source?.kind === 'user')
  const newMessages = messages.filter((m) => m.text.includes(instruction))
  assert.equal(newMessages.length, 1, 'instruction appended exactly once: ' + json(messages.map((m) => [m.id, m.source?.kind, m.text])))
  const newIndex = messages.findIndex((m) => m.text.includes(instruction))
  assert.ok(oldIndex >= 0 && briefMarkers[0] && messages.indexOf(briefMarkers[0]) < oldIndex && oldIndex < newIndex, 'brief, old owner words then new instruction in order')
  assert.deepEqual(await call('header', { sessionId: a.sessionId }), headerBefore, 'Session header/cwd/preset unchanged')
  const requests = await call('s04Requests', { sessionId: a.sessionId, from: fromRequests })
  const firstNew = requests[0]
  assert.ok(firstNew, 'a request digest for the new turn')
  assert.ok(firstNew.texts.includes(a.briefMarker), 'new request carries the original brief')
  assert.ok(firstNew.texts.includes(oldWords), 'new request carries the old history')
  assert.ok(firstNew.texts.includes(instruction), 'new request carries the new instruction')
  assert.ok(firstNew.messageCount > briefMessages.length, 'message history grew instead of restarting blank: ' + firstNew.messageCount)
  const liveIds = await call('l08LiveIds')
  assert.ok(liveIds.includes(a.sessionId), 'original id live after delivery')
  // Deliver the same fact/instruction again: no second admission or request.
  const callCountAfter = await callsMark(a.sessionId)
  const turnsAfter = (await call('logEvents', { sessionId: a.sessionId })).filter((e) => e.type === 'turn/start').length
  await enqueue(a.taskId, instructionEvent(a.taskId, key, instruction))
  await sleep(B.settleMs)
  assert.equal((await call('l08UserMessages', { sessionId: a.sessionId })).filter((m) => m.text.includes(instruction)).length, 1, 'replayed fact does not append a second instruction')
  assert.equal(await callsMark(a.sessionId), callCountAfter, 'replayed fact makes no second model request')
  assert.equal((await call('logEvents', { sessionId: a.sessionId })).filter((e) => e.type === 'turn/start').length, turnsAfter, 'replayed fact starts no second turn')
  // Replaying the old reopen operation once the board has advanced to generation 2 is refused without side effects.
  const replayMark = await call('l08SpyMark')
  const replayCalls = await callsMark(a.sessionId)
  const stale = await call('l08Reopen', { taskId: a.taskId, sessionId: a.sessionId, generation: L08_CORE.generation.first })
  assert.ok(stale?.value !== undefined, 'stale reopen answers: ' + json(stale))
  assert.equal(stale.value.ok, false, 'stale generation reopen refused: ' + json(stale.value))
  assert.equal(typeof stale.value.code, 'string', 'stale refusal carries a code')
  assert.ok(stale.value.code.trim() !== '', 'stale refusal code non-blank')
  const replaySpy = await spySince(replayMark)
  assert.equal(countOf(replaySpy, 'agents.create'), 0, 'stale replay creates nothing')
  assert.equal(await callsMark(a.sessionId), replayCalls, 'stale replay makes no model request')
  assert.equal(await call('l08Live', { sessionId: a.sessionId }), true, 'original Session remains live')
  const catalogAfter = await call('l08ScheduleCatalog')
  assert.deepEqual(catalogAfter, catalogBefore, 'schedules stay native/untouched after reopen and delivery')
  assert.equal(catalogAfter.find((entry) => entry.id === scheduleId)?.status, L08_CORE.schedule.status.paused, 'paused schedule stays paused')
})

// ================================================================= L08-C1b: supported effort exact
test('L08-C1b EP: when main switches to a routable model with a supported non-default effort, the reopened Session\'s next request carries exactly that provider/model/effort; the original ID and brief stay', OPTIONS, async () => {
  const expected = route(M.deep, E.depth2)
  const plain = await controlRoute(M.deep)
  assert.notEqual(expected.effort, plain.effort, 'harness: depth2 is not deep\'s default effort')
  const b = await newTask('c1b')
  await switchMain({ provider: L.provider, model: M.deep, reasoningEffort: E.depth2 }, expected, 'c1b')
  await closeTask(b)
  await disposeIfLive(b.sessionId)
  const spyMark = await call('l08SpyMark')
  await reopenOk(b)
  const spy = await spySince(spyMark)
  assert.equal(countOf(spy, 'agents.create'), 0, 'no replacement Session')
  assert.equal(countOf(spy, 'agents.resume'), 1, 'explicit resume of the same id')
  assert.equal(spy.find((c) => c.name === 'agents.resume').args.resumeSessionId, b.sessionId, 'resume id')
  await call('l08SetStanding', { taskId: b.taskId, open: true, generation: L08_CORE.generation.reopened, closing: false })
  const fromCalls = await callsMark(b.sessionId)
  const instruction = marker('supported-instruction')
  await enqueue(b.taskId, instructionEvent(b.taskId, 'reopen:' + randomUUID(), instruction))
  await waitDelivered(b.sessionId, instruction, fromCalls)
  const newCalls = (await callsOf(b.sessionId)).slice(fromCalls)
  assert.ok(newCalls.length > 0, 'next request recorded')
  assert.ok(newCalls.every((c) => sameRoute(c, expected)), 'next request exact supported selection: ' + json(newCalls))
  const brief = (await call('l08UserMessages', { sessionId: b.sessionId })).filter((m) => m.id === 'fb_brief_' + b.taskId)
  assert.equal(brief.length, 1, 'brief credential preserved')
})

// ================================================================= L08-C2: old continuation, pending wake, parked inbox
test('L08-C2 ST: closing retires generation-1 pending wakes and an awaitingRequest continuation; after reopen the new generation gets no old auto-continuation or old wake replay, while the new owner instruction is delivered once', OPTIONS, async () => {
  const c = await newTask('c2')
  // A gen-1 admitted wake while a model request is held leaves an awaitingRequest continuation.
  assert.equal(await call('l08HoldNextModel', { sessionId: c.sessionId, at: 1 }), true, 'harness: hold next task request')
  const continuationKey = 'fbtest-l08-cont:' + randomUUID()
  await enqueue(c.taskId, instructionEvent(c.taskId, continuationKey, marker('old-continuation')))
  assert.ok(await until(() => call('held', { sessionId: c.sessionId }), B.deliverMs, B.pollMs), 'precondition: gen-1 request held')
  assert.ok(await until(async () => {
    const q = (await call('l08QueueState')).state
    return (q?.awaitingRequests ?? []).some((entry) => entry.target?.sessionId === c.sessionId && entry.request?.delivery?.taskId === c.taskId && entry.request?.delivery?.generation === L08_CORE.generation.first)
  }, B.deliverMs, B.pollMs), 'precondition: gen-1 awaitingRequest continuation exists')
  // While closing, an old pending wake is queued on generation 1.
  await call('l08SetStanding', { taskId: c.taskId, open: false, generation: L08_CORE.generation.first, closing: true })
  const oldPendingKey = 'fbtest-l08-old-pending:' + randomUUID()
  const oldPendingText = marker('old-pending-wake')
  await enqueue(c.taskId, instructionEvent(c.taskId, oldPendingKey, oldPendingText))
  assert.ok(await until(async () => ((await call('l08QueueState')).state?.pending ?? []).some((record) => record.key === oldPendingKey && record.delivery?.taskId === c.taskId && record.delivery?.generation === L08_CORE.generation.first), B.deliverMs, B.pollMs), 'precondition: old gen-1 pending wake queued')
  // L06 close retires gen-1 wakes/continuation and archives the original Session.
  const closingMark = await call('l08SpyMark')
  const archival = call('l08TaskSessionCall', { member: 'archiveTask', args: [c.taskId] })
  await sleep(300)
  await call('release', { sessionId: c.sessionId })
  const archived = await archival
  assert.equal(archived.value?.ok, true, 'precondition: archiveTask ok: ' + json(archived))
  assert.ok((await call('l08Archived')).includes(c.sessionId), 'precondition: Session archived')
  await sleep(B.settleMs)
  const retired = (await call('l08QueueState')).state
  assert.deepEqual((retired.pending ?? []).filter((r) => r.key === oldPendingKey), [], 'old pending wake retired')
  assert.deepEqual((retired.awaitingRequests ?? []).filter((e) => e.target?.sessionId === c.sessionId), [], 'old continuation cleared')
  await call('l08SetStanding', { taskId: c.taskId, open: false, generation: L08_CORE.generation.first, closing: false })
  // Reopen; the board advances to generation 2 and opens the card.
  await reopenOk(c)
  await call('l08SetStanding', { taskId: c.taskId, open: true, generation: L08_CORE.generation.reopened, closing: false })
  const baselineCalls = await callsMark(c.sessionId)
  const baselineMessages = (await call('l08UserMessages', { sessionId: c.sessionId })).length
  const baselineTurns = (await call('logEvents', { sessionId: c.sessionId })).filter((e) => e.type === 'turn/start').length
  await sleep(B.settleMs)
  assert.equal(await callsMark(c.sessionId), baselineCalls, 'old continuation did not auto-continue the new generation')
  assert.equal((await call('logEvents', { sessionId: c.sessionId })).filter((e) => e.type === 'turn/start').length, baselineTurns, 'no old turn restarted after reopen')
  assert.equal((await call('l08UserMessages', { sessionId: c.sessionId })).length, baselineMessages, 'no old input delivered after reopen')
  // Replaying the old pending wake key after reopen stays excluded.
  await enqueue(c.taskId, instructionEvent(c.taskId, oldPendingKey, oldPendingText))
  await sleep(B.settleMs)
  assert.equal(await callsMark(c.sessionId), baselineCalls, 'replayed old wake makes no model request')
  assert.equal((await call('logEvents', { sessionId: c.sessionId })).filter((e) => e.type === 'turn/start').length, baselineTurns, 'replayed old wake starts no turn')
  const afterOldReplay = await call('l08UserMessages', { sessionId: c.sessionId })
  assert.equal(afterOldReplay.length, baselineMessages, 'replayed old wake appends nothing')
  assert.equal(afterOldReplay.some((m) => m.text.includes(oldPendingText)), false, 'old wake text never admitted')
  // The new owner instruction on generation 2 delivers exactly once.
  const instruction = marker('c2-new-instruction')
  const fromCalls = await callsMark(c.sessionId)
  await enqueue(c.taskId, instructionEvent(c.taskId, 'reopen:' + randomUUID(), instruction))
  await waitDelivered(c.sessionId, instruction, fromCalls)
  const afterNew = await call('l08UserMessages', { sessionId: c.sessionId })
  assert.equal(afterNew.filter((m) => m.text.includes(instruction)).length, 1, 'new instruction once')
  assert.equal(afterNew.some((m) => m.text.includes(oldPendingText)), false, 'old pending wake never delivered')
  assert.equal((await call('l08SpyCalls', { from: closingMark })).filter((x) => x.name === 'agents.create').length, 0, 'no replacement Session in the close/reopen path')
})

// ================================================================= L08-C3: parked old inbox input
test('L08-C3 ST: an old parked inbox input of generation 1 is not released as a turn in the reopened generation; the appended new instruction is the only new input', OPTIONS, async () => {
  const d = await newTask('c3')
  const parked = marker('parked-old-input')
  const callsBeforeInject = await callsMark(d.sessionId)
  const injected = await call('l08AgentInput', { sessionId: d.sessionId, marker: parked, how: 'inject' })
  assert.deepEqual([injected.live, injected.invoked], [true, true], 'precondition: old input injected: ' + json(injected))
  assert.equal(await call('l08Flush', { sessionId: d.sessionId }), true, 'precondition: inbox flushed')
  await sleep(400)
  assert.equal(await callsMark(d.sessionId), callsBeforeInject, 'precondition: parked input did not wake a turn')
  await closeTask(d)
  await disposeIfLive(d.sessionId)
  await reopenOk(d)
  await call('l08SetStanding', { taskId: d.taskId, open: true, generation: L08_CORE.generation.reopened, closing: false })
  const baselineCalls = await callsMark(d.sessionId)
  const baselineMessages = (await call('l08UserMessages', { sessionId: d.sessionId })).length
  const baselineTurns = (await call('logEvents', { sessionId: d.sessionId })).filter((e) => e.type === 'turn/start').length
  await sleep(B.settleMs)
  assert.equal(await callsMark(d.sessionId), baselineCalls, 'restored old parked input did not start a turn/request')
  assert.equal((await call('logEvents', { sessionId: d.sessionId })).filter((e) => e.type === 'turn/start').length, baselineTurns, 'no new turn from old parked input')
  assert.equal((await call('l08UserMessages', { sessionId: d.sessionId })).length, baselineMessages, 'no old user message admitted')
  const instruction = marker('c3-new-instruction')
  const fromCalls = await callsMark(d.sessionId)
  const fromRequests = await call('s04RequestCount')
  await enqueue(d.taskId, instructionEvent(d.taskId, 'reopen:' + randomUUID(), instruction))
  await waitDelivered(d.sessionId, instruction, fromCalls)
  const messages = await call('l08UserMessages', { sessionId: d.sessionId })
  assert.equal(messages.filter((m) => m.text.includes(instruction)).length, 1, 'new instruction admitted once')
  assert.equal(messages.some((m) => m.text.includes(parked)), false, 'old parked input never admitted')
  const requests = await call('s04Requests', { sessionId: d.sessionId, from: fromRequests })
  assert.ok(requests.length > 0 && requests[0].texts.includes(instruction), 'new request carries the instruction')
  assert.equal(requests[0].texts.includes(parked), false, 'old parked input never reaches a model request')
  assert.ok(requests[0].texts.includes(d.briefMarker), 'original brief remains in context')
})

// ================================================================= L08-C4: old card answer
async function frame() {
  const probe = await JsonSseProbe.world(H.h, '/api/fishball/asks/events')
  try {
    assert.ok(await probe.wait((messages) => messages.length > 0, 10_000), 'a frame on the asks events route')
    return probe.messages[0]
  } finally { await probe.close() }
}
async function cardState(sessionId, cardId) {
  let last
  for (let i = 0; i < 30; i += 1) {
    const f = await frame()
    const card = f.cards.find((c) => c.cardId === cardId)
    const deck = (f.decks ?? []).find((d) => d.sessionId === sessionId)
    if (card && deck) return { cardId, version: card.version, deckId: deck.deckId }
    last = f
    await sleep(100)
  }
  assert.fail('harness: card and round listed: ' + json(last))
}

test('L08-C4 ST: after a dropped task card is withdrawn and the task reopened at generation 2, a late answer from the old round is 409 expired, appends nothing and makes no model request', OPTIONS, async () => {
  const e = await newTask('c4')
  const filed = await call('l08CardCall', { sessionId: e.sessionId, args: { taskId: e.taskId, questions: [{ id: L08_CORE.questionId, question: marker('c4-question') }] } })
  assert.deepEqual([filed.resolved, filed.threw], [true, false], 'precondition: task files its card: ' + json(filed))
  const cardId = filed.value?.cardId
  assert.equal(typeof cardId, 'string', 'precondition: card id')
  const card = await cardState(e.sessionId, cardId)
  await call('l08SetStanding', { taskId: e.taskId, open: false, generation: L08_CORE.generation.first, closing: false })
  const withdrawn = await call('l08TaskCardsCall', { member: 'withdrawTask', args: [e.taskId] })
  assert.equal(withdrawn.value?.ok, true, 'precondition: cards withdrawn: ' + json(withdrawn))
  const archived = await call('l08TaskSessionCall', { member: 'archiveTask', args: [e.taskId] })
  assert.equal(archived.value?.ok, true, 'precondition: archived: ' + json(archived))
  await disposeIfLive(e.sessionId)
  await reopenOk(e)
  await call('l08SetStanding', { taskId: e.taskId, open: true, generation: L08_CORE.generation.reopened, closing: false })
  const baselineCalls = await callsMark(e.sessionId)
  const baselineTurns = (await call('logEvents', { sessionId: e.sessionId })).filter((event) => event.type === 'turn/start').length
  const late = marker('c4-late-old-answer')
  const body = { sessionId: e.sessionId, deckId: card.deckId, submissionId: randomUUID(), cards: [{ cardId, version: card.version, answers: [{ id: L08_CORE.questionId, selected: [], custom: late }] }] }
  const answer = await H.h.request(L08_CORE.route.answer, { method: L08_CORE.route.post, body })
  assert.deepEqual([answer.status, answer.json?.ok, answer.json?.code], [L08_CORE.route.status.conflict, false, 'expired'], 'late old-round answer refused expired: ' + answer.text)
  await sleep(B.settleMs)
  assert.equal(await callsMark(e.sessionId), baselineCalls, 'late old answer makes no model request')
  assert.equal((await call('logEvents', { sessionId: e.sessionId })).filter((event) => event.type === 'turn/start').length, baselineTurns, 'late old answer starts no turn')
  assert.equal((await call('l08UserMessages', { sessionId: e.sessionId })).some((m) => m.text.includes(late)), false, 'late old answer never admitted')
})

// ================================================================= L08-C5: failure modes
async function closedCold(label) {
  const task = await newTask(label)
  await closeTask(task)
  await disposeIfLive(task.sessionId)
  return task
}

function assertFailure(out, task, label) {
  assert.ok(out?.value !== undefined, label + ': reopen resolves: ' + json(out))
  assert.equal(out.value.ok, false, label + ': failed reopen: ' + json(out.value))
  assert.equal(out.value.taskId, task.taskId, label + ': taskId echoed')
  assert.equal(out.value.sessionId, task.sessionId, label + ': sessionId echoed')
  assert.equal(typeof out.value.code, 'string', label + ': failure code string: ' + json(out.value))
  assert.ok(out.value.code.trim() !== '', label + ': failure code non-blank')
}

async function assertNotExecutable(task, label) {
  const standing = await call('l08Standing', { taskId: task.taskId })
  assert.deepEqual([standing.open, standing.generation, standing.closing], [false, L08_CORE.generation.first, false], label + ': card remains closed at generation 1')
  const callsBefore = await callsMark(task.sessionId)
  const messagesBefore = (await call('l08UserMessages', { sessionId: task.sessionId }).catch(() => [])).length
  await enqueue(task.taskId, instructionEvent(task.taskId, 'fbtest-l08-blocked:' + randomUUID(), marker('blocked-' + label)))
  await sleep(B.settleMs)
  if (await call('l08Live', { sessionId: task.sessionId })) {
    assert.equal(await callsMark(task.sessionId), callsBefore, label + ': ordinary delivery to the closed card makes no model request')
    assert.equal((await call('l08UserMessages', { sessionId: task.sessionId })).length, messagesBefore, label + ': ordinary delivery appends nothing')
  }
}

test('L08-C5a DT: a missing or corrupt original Session log reports a failure, creates no replacement Session, makes no model request, does not unarchive/resume, and leaves the card closed and undeliverable', OPTIONS, async () => {
  for (const [label, damage] of [
    ['missing log', async (task) => call('l08HideSession', { sessionId: task.sessionId, hide: true })],
    ['corrupt log', async (task) => call('l08CorruptSession', { sessionId: task.sessionId })],
  ]) {
    const task = await closedCold('c5a-' + label.replace(/\s+/g, '-'))
    await damage(task)
    const idsBefore = await call('l08SessionIdsOnDisk')
    const liveBefore = await call('l08LiveIds')
    const callsBefore = await callsMark(task.sessionId)
    const queueBefore = await call('l08QueueState')
    const spyMark = await call('l08SpyMark')
    const out = await call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first })
    assertFailure(out, task, label)
    const spy = await spySince(spyMark)
    assert.equal(countOf(spy, 'agents.create'), 0, label + ': no replacement Session created: ' + json(spyNames(spy)))
    assert.equal(countOf(spy, 'agents.resume'), 0, label + ': no resume attempted: ' + json(spyNames(spy)))
    assert.equal(countOf(spy, 'registry.unarchiveSession'), 0, label + ': log verification fails before unarchive: ' + json(spyNames(spy)))
    assert.ok((await call('l08Archived')).includes(task.sessionId), label + ': Session stays archived')
    assert.deepEqual(await call('l08LiveIds'), liveBefore, label + ': no replacement live Agent')
    assert.deepEqual(await call('l08SessionIdsOnDisk'), idsBefore, label + ': no new Session files')
    assert.equal(await callsMark(task.sessionId), callsBefore, label + ': no model request')
    assert.deepEqual(await call('l08QueueState'), queueBefore, label + ': reopen queues nothing')
    await assertNotExecutable(task, label)
    if (label === 'missing log') await call('l08HideSession', { sessionId: task.sessionId, hide: false })
  }
})

test('L08-C5b DT: an unarchive failure reports a failure with no replacement, no resume and no model request, and leaves the Session archived and the card closed', OPTIONS, async () => {
  const task = await closedCold('c5b')
  const callsBefore = await callsMark(task.sessionId)
  const idsBefore = await call('l08SessionIdsOnDisk')
  const spyMark = await call('l08SpyMark')
  await call('l08Fault', { target: 'registry.unarchiveSession', mode: 'throw' })
  try {
    const out = await call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first })
    assertFailure(out, task, 'unarchive failure')
    const spy = await spySince(spyMark)
    assert.ok(countOf(spy, 'registry.unarchiveSession') >= 1, 'unarchive attempted: ' + json(spyNames(spy)))
    assert.equal(countOf(spy, 'agents.resume'), 0, 'unarchive failure stops before resume')
    assert.equal(countOf(spy, 'agents.create'), 0, 'no replacement Session')
    assert.ok((await call('l08Archived')).includes(task.sessionId), 'Session remains archived')
    assert.equal(await callsMark(task.sessionId), callsBefore, 'no model request')
    assert.deepEqual(await call('l08SessionIdsOnDisk'), idsBefore, 'no new Session files')
    await assertNotExecutable(task, 'unarchive failure')
  } finally { await call('l08Fault', { target: 'registry.unarchiveSession', mode: null }) }
})

test('L08-C5c DT: a resume throw or rejection reports a failure, creates no replacement Session and makes no model request; the card stays closed/undeliverable', OPTIONS, async () => {
  for (const mode of ['throw', 'reject']) {
    const task = await closedCold('c5c-' + mode)
    const callsBefore = await callsMark(task.sessionId)
    const idsBefore = await call('l08SessionIdsOnDisk')
    const spyMark = await call('l08SpyMark')
    await call('l08Fault', { target: 'agents.resume', mode })
    try {
      const out = await call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first })
      assertFailure(out, task, 'resume ' + mode)
      const spy = await spySince(spyMark)
      assert.ok(countOf(spy, 'registry.unarchiveSession') >= 1, mode + ': unarchive happened before resume: ' + json(spyNames(spy)))
      assert.ok(countOf(spy, 'agents.resume') >= 1, mode + ': resume attempted: ' + json(spyNames(spy)))
      assert.equal(countOf(spy, 'agents.create'), 0, mode + ': no replacement Session created: ' + json(spyNames(spy)))
      assert.equal(await call('l08Live', { sessionId: task.sessionId }), false, mode + ': no live Agent left behind')
      assert.equal(await callsMark(task.sessionId), callsBefore, mode + ': no model request')
      assert.deepEqual(await call('l08SessionIdsOnDisk'), idsBefore, mode + ': no new Session files')
      await assertNotExecutable(task, mode)
    } finally { await call('l08Fault', { target: 'agents.resume', mode: null }) }
  }
})

// ================================================================= L08-C6: validation and standing mismatches
test('L08-C6 EP/BVA/DT: non-board callers, missing/blank ids or an invalid generation are wake-invalid before any side effect; a request whose task/session/generation does not match the held standing, an unknown task or a closing card fails with a code and no unarchive/resume/create/request', OPTIONS, async () => {
  const task = await newTask('c6')
  const callsBefore = await callsMark(task.sessionId)
  const idsBefore = await call('l08SessionIdsOnDisk')
  const archivedBefore = await call('l08Archived')
  const valid = { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first }
  const spyMark = await call('l08SpyMark')
  for (const via of ['root', 'foreign']) {
    const out = await call('l08Reopen', { ...valid, via })
    assert.equal(out?.error?.code, L08_CORE.code.wakeInvalid, via + ' caller refused wake-invalid: ' + json(out))
  }
  const invalidRequests = [
    ['no request', []],
    ['null request', [null]],
    ['blank taskId', [{ ...valid, taskId: '' }]],
    ['spaces taskId', [{ ...valid, taskId: '   ' }]],
    ['null taskId', [{ ...valid, taskId: null }]],
    ['number taskId', [{ ...valid, taskId: 42 }]],
    ['missing taskId', [{ sessionId: valid.sessionId, generation: valid.generation }]],
    ['blank sessionId', [{ ...valid, sessionId: '' }]],
    ['spaces sessionId', [{ ...valid, sessionId: '   ' }]],
    ['null sessionId', [{ ...valid, sessionId: null }]],
    ['number sessionId', [{ ...valid, sessionId: 7 }]],
    ['missing sessionId', [{ taskId: valid.taskId, generation: valid.generation }]],
    ['generation 0', [{ ...valid, generation: 0 }]],
    ['generation -1', [{ ...valid, generation: -1 }]],
    ['generation 1.5', [{ ...valid, generation: 1.5 }]],
    ['generation string', [{ ...valid, generation: '1' }]],
    ['generation null', [{ ...valid, generation: null }]],
    ['generation MAX_SAFE+1', [{ ...valid, generation: Number.MAX_SAFE_INTEGER + 1 }]],
  ]
  for (const [label, args] of invalidRequests) {
    const out = await call('l08Call', { member: 'reopen', args, via: 'board' })
    assert.equal(out?.error?.code, L08_CORE.code.wakeInvalid, label + ': refused wake-invalid: ' + json(out))
  }
  const spy = await spySince(spyMark)
  assert.equal(spy.length, 0, 'refusals happened before any agents/registry read or effect: ' + json(spyNames(spy)))
  assert.equal(await callsMark(task.sessionId), callsBefore, 'refusals made no model request')
  assert.deepEqual(await call('l08SessionIdsOnDisk'), idsBefore, 'refusals created no Session')
  assert.deepEqual(await call('l08Archived'), archivedBefore, 'refusals changed no archive')

  const mismatches = [
    ['wrong sessionId', { taskId: task.taskId, sessionId: 'session-fishball-task-not-this-one', generation: 1 }],
    ['wrong generation', { taskId: task.taskId, sessionId: task.sessionId, generation: 2 }],
    ['unknown taskId', { taskId: 't_l08_unknown_' + short(), sessionId: task.sessionId, generation: 1 }],
  ]
  for (const [label, request] of mismatches) {
    const mark = await call('l08SpyMark')
    const out = await call('l08Call', { member: 'reopen', args: [request], via: 'board' })
    assert.ok(out?.value !== undefined, label + ': resolves: ' + json(out))
    assert.equal(out.value.ok, false, label + ': refused: ' + json(out.value))
    assert.equal(typeof out.value.code, 'string', label + ': code: ' + json(out.value))
    assert.ok(out.value.code.trim() !== '', label + ': code non-blank')
    const side = await spySince(mark)
    assert.equal(countOf(side, 'registry.unarchiveSession'), 0, label + ': no unarchive')
    assert.equal(countOf(side, 'agents.resume'), 0, label + ': no resume')
    assert.equal(countOf(side, 'agents.create'), 0, label + ': no create')
    assert.equal(await callsMark(task.sessionId), callsBefore, label + ': no model request')
  }
  // A closing card (unfinished close journal) is not reopened either.
  await call('l08SetStanding', { taskId: task.taskId, closing: true })
  const closingMark = await call('l08SpyMark')
  const closingOut = await call('l08Reopen', { ...valid })
  assert.equal(closingOut?.value?.ok, false, 'closing card refused: ' + json(closingOut))
  assert.equal(typeof closingOut.value.code, 'string', 'closing refusal code')
  const closingSide = await spySince(closingMark)
  assert.equal(closingSide.some((c) => ['registry.unarchiveSession', 'agents.resume', 'agents.create'].includes(c.name)), false, 'closing refusal has no archive/resume/create side effect: ' + json(spyNames(closingSide)))
  assert.equal(await callsMark(task.sessionId), callsBefore, 'closing refusal made no model request')
  await call('l08SetStanding', { taskId: task.taskId, closing: false })
})

// ================================================================================ C-R4: a Session whose old turn never ends
// The review of f08cff6b0: a reopen waited for that turn without a bound, and every other task's reopen waited behind it.
test('C-R4-ST reopening a task whose old turn does not end is refused task-reopen-still-running after 30 s; another task\'s reopen behind it then succeeds; once the old turn ended the first one reopens under its own Session, the only one', OPTIONS, async () => {
  const [stuck, other] = [await newTask('stuck'), await newTask('behind')]
  await closeTask(other)
  await call('startTurn', { sessionId: stuck.sessionId, holdAt: 1, text: marker('stuck-turn') })
  assert.ok(await until(() => call('held', { sessionId: stuck.sessionId }), B.applyMs, 100), 'harness: the old turn is held')
  const sessions = await call('sessions')
  await call('l08SetStanding', { taskId: stuck.taskId, open: false, generation: L08_CORE.generation.first, closing: false })
  const from = Date.now()
  const refused = await Promise.race([call('l08Reopen', { taskId: stuck.taskId, sessionId: stuck.sessionId, generation: L08_CORE.generation.first }), new Promise((resolve) => setTimeout(resolve, 60_000, 'no answer'))])
  const seconds = (Date.now() - from) / 1000
  try {
    assert.notEqual(refused, 'no answer', 'the reopen did not answer within 60 s')
    assert.equal((refused.value ?? refused.error)?.code, 'task-reopen-still-running', json(refused))
    assert.ok(seconds >= 28 && seconds <= 40, 'after about 30 s: ' + seconds)
    assert.equal(await call('held', { sessionId: stuck.sessionId }), true, 'harness: the old turn still runs')
    await reopenOk(other)
  } finally { await call('release', { sessionId: stuck.sessionId }) }
  let last
  assert.ok(await until(async () => { last = await call('l08Reopen', { taskId: stuck.taskId, sessionId: stuck.sessionId, generation: L08_CORE.generation.first }); return last.value?.ok === true }, B.applyMs, 500), 'reopens once the old turn ended: ' + json(last))
  assert.deepEqual([last.value.sessionId, last.value.generation], [stuck.sessionId, L08_CORE.generation.first + 1])
  assert.equal(await call('l08Live', { sessionId: stuck.sessionId }), true)
  assert.deepEqual((await call('sessions')).filter((id) => !sessions.includes(id) && id !== other.sessionId), [], 'no other Session was made')
})

// ================================================================================ RV6-F1: a Session DSH opened, not Fishball
// The live run of c2168c123: the owner spoke in it first after a restart. The idle case, end to end: project/ps1-worker-owner-first.
/** The task's Session, opened by the owner's words in DSH's page and still in that turn. */
async function openedByOwner(task, text) {
  await disposeIfLive(task.sessionId)
  await call('l08HoldNextModel', { sessionId: task.sessionId })
  await call('l08OwnerSays', { sessionId: task.sessionId, text })
  assert.ok(await until(() => call('held', { sessionId: task.sessionId }), B.applyMs, 100), 'harness: its turn runs')
  await call('l08SetStanding', { taskId: task.taskId, open: false, generation: L08_CORE.generation.first, closing: false })
}

test('RV6-F1-ST a task\'s Session opened by DSH still runs its turn at the reopen: refused task-reopen-still-running after 30 s; the turn ended, it reopens under that Session', OPTIONS, async () => {
  const task = await newTask('ownerruns')
  await openedByOwner(task, marker('owner-first'))
  const from = Date.now()
  let refused
  try { refused = await call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first }) } finally { await call('release', { sessionId: task.sessionId }) }
  const seconds = (Date.now() - from) / 1000
  assert.equal((refused.value ?? refused.error)?.code, 'task-reopen-still-running', json(refused))
  assert.ok(seconds >= 28 && seconds <= 40, 'after about 30 s: ' + seconds)
  let last
  assert.ok(await until(async () => { last = await call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first }); return last.value?.ok === true }, B.applyMs, 500), 'reopens afterwards: ' + json(last))
  assert.deepEqual([last.value.sessionId, await call('l08Live', { sessionId: task.sessionId })], [task.sessionId, true])
})

test('RV6-F1-ST the same, its turn ends within the 30 s: that reopen succeeds', OPTIONS, async () => {
  const task = await newTask('ownerends')
  await openedByOwner(task, marker('owner-short'))
  const reopening = call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first })
  await new Promise((resolve) => setTimeout(resolve, 3_000))
  await call('release', { sessionId: task.sessionId })
  const out = await reopening
  assert.equal(out.value?.ok, true, json(out))
  assert.equal(out.value.sessionId, task.sessionId)
})

test('RV6-F1-EP a live Session under the card\'s id that is not the task\'s own (another folder, no brief) is refused and left alone', OPTIONS, async () => {
  const [taskId, sessionId] = ['t_l08_foreign_' + short(), 'session-fishball-task-' + short()]
  assert.equal(await call('l08ForeignLive', { taskId, sessionId }), sessionId, 'harness')
  const out = await call('l08Reopen', { taskId, sessionId, generation: L08_CORE.generation.first })
  assert.equal(out.value?.ok ?? false, false, json(out))
  assert.match(String((out.value ?? out.error)?.code), /^task-reopen-/)
  assert.equal(await call('l08Live', { sessionId }), true, 'still open')
})

test('RV7-ROW6 the reopen waits for the turn of the Session DSH opened; meanwhile that copy is closed and another one opened under the same id: refused, and the live one is left alone', OPTIONS, async () => {
  const task = await newTask('ownerswaps')
  await openedByOwner(task, marker('owner-swap'))
  const reopening = call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first })
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  // A closed task's Session cannot be opened; it is open for the moment another copy comes up.
  await call('l08SetStanding', { taskId: task.taskId, open: true })
  assert.equal(await call('l08ReplaceLive', { sessionId: task.sessionId, text: marker('owner-again') }), true, 'harness: another copy is live')
  await call('l08SetStanding', { taskId: task.taskId, open: false })
  const out = await reopening
  assert.equal(out.value?.ok ?? false, false, json(out))
  assert.equal((out.value ?? out.error)?.code, 'task-reopen-resume-failed', json(out))
  assert.equal(await call('l08Live', { sessionId: task.sessionId }), true, 'still open')
})

// ================================================================================ F10: a copy DSH opened is closing slowly
// The final review of 2026-12-24, finding 10: a copy that is being closed is idle and still listed until its teardown is over.
/** A dropped task whose Session DSH opened for the owner's words; its turn is over, the copy idle. */
async function idleCopyOf(label) {
  const task = await newTask(label)
  await openedByOwner(task, marker('owner-' + label))
  await call('release', { sessionId: task.sessionId })
  assert.ok(await until(async () => (await call('s07Agent', { sessionId: task.sessionId })).status === 'idle', B.applyMs, 50), 'harness: idle')
  return task
}
const reopenOf = (task) => call('l08Reopen', { taskId: task.taskId, sessionId: task.sessionId, generation: L08_CORE.generation.first })
/** The board's instruction after the reopen is read once. */
async function instructed(task) {
  const instruction = marker('instruction')
  await enqueue(task.taskId, instructionEvent(task.taskId, 'reopen:' + randomUUID(), instruction))
  const read = async () => (await call('l08UserMessages', { sessionId: task.sessionId })).filter((message) => message.text.includes(instruction)).length
  assert.ok(await until(async () => await read() > 0, B.applyMs, 100), 'the instruction is read')
  await sleep(2_000)
  assert.equal(await read(), 1, 'once')
}

for (const ms of [300, 600, 1_500]) test('F10-BVA the Session copy DSH opened is closing, its teardown takes ' + ms + ' ms: the reopen is refused task-reopen-resume-failed and the card stays closed; once the copy is gone the next one works, the instruction is read once', OPTIONS, async () => {
  const task = await idleCopyOf('closing' + ms)
  assert.equal(await call('l08SlowClose', { sessionId: task.sessionId, ms }), true)
  assert.equal(await call('l08Live', { sessionId: task.sessionId }), true, 'harness: still listed while it closes')
  const refused = await reopenOf(task)
  assert.equal((refused.value ?? refused.error)?.code, 'task-reopen-resume-failed', json(refused))
  assert.equal((await call('l08Standing', { taskId: task.taskId })).open, false, 'the card stays closed')
  assert.equal(await call('l08Closed', { sessionId: task.sessionId }), true, 'harness: gone')
  const out = await reopenOf(task)
  assert.equal(out.value?.ok, true, json(out))
  assert.equal(out.value.sessionId, task.sessionId)
  await call('l08SetStanding', { taskId: task.taskId, open: true, generation: out.value.generation })
  await instructed(task)
})

test('F10-EP control: the copy DSH opened is open and idle: the reopen takes that very copy over, the instruction is read once', OPTIONS, async () => {
  const task = await idleCopyOf('idlecopy')
  const mark = await call('l08SpyMark')
  const out = await reopenOf(task)
  assert.equal(out.value?.ok, true, json(out))
  assert.equal(countOf(await spySince(mark), 'agents.resume'), 0, 'no other copy is opened')
  await call('l08SetStanding', { taskId: task.taskId, open: true, generation: out.value.generation })
  await instructed(task)
})
