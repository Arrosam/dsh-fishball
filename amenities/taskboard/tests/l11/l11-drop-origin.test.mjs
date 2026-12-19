/**
 * L11 (区分放弃来源 / distinguishing the origin of a close), fishball-taskboard's half.
 * Black box, written from the lead's L11 requirements only (no close.js implementation read).
 *
 * Requirement facts restated:
 * - Only two trusted close origins exist: the user's board Drop (owner service drop -> close with source owner-drop)
 *   and main's tool closeApplying path (taskboard_update to done/dropped -> source tool-done/tool-drop). Task title,
 *   note or tool call arguments claiming a source never decide the origin.
 * - Only a SUCCESSFUL user Drop delivers exactly one notification to main, keyed by the committed close journal
 *   noticeId; wake === true (board origin => ordinary/waking in core's queue), text from OWNER_TEXT.dropNotice with
 *   the dropped task id and the owner-drop wording. It is neither an approval/completion fact nor an instruction
 *   (no instruction/closed/approval/completionPending/drop-success marker), and carries no approval wording.
 * - Main's own tool close never wakes main: the task closes normally, any cleanup/close fact is wake:false context,
 *   and main has no pending waking notification. An abnormal cleanup (a session failed to stop/release, was detached
 *   while closing, or its outcome is unknown/overtaken with handled sessions) is still recorded as wake:false context
 *   with inspectable detail, and wakes no one.
 * - Competing/overtaken requests that did not take effect never produce a success notification; an overtaken owner
 *   Drop keeps wake:false on its warning and sets no success drop marker.
 * - A successful user Drop whose session release fails still wakes main once, with OWNER_TEXT.dropNotice carrying
 *   the session cleanup outcomes.
 * - Other closes (owner approval, step close, Project deletion, procedure close, recovery of a non-owner-drop close)
 *   never inherit user-drop wake eligibility. Repeated publish/recovery of the same committed close fact keeps the
 *   same key and notifies main once.
 *
 * Techniques: EP (owner Drop / tool close / other close origins; normal release / release failure), DT (origin x
 * outcome -> waking drop notice or non-waking context; title/note/args forgery), ST (held release journal -> commit
 * -> one handover; overtaken warning; recovery; repeated feed/retry).
 *
 * Level: unit/service harness (./world.mjs): the board's real store, service and scheduler over an in-memory domain,
 * mocked timers, the published core wake-queue boundary (manager.enqueueWake, one record per key, hand-over through
 * the board's registered source view). No DSH profile and no browser/runtime acceptance.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { WAKE_CLASS } from 'fishball-shared/wake-source'
import { OWNER_TEXT } from '../../src/wake.js'
import { SCHEDULE } from '../../src/constants/scheduling.js'
import { STATUS } from '../v4-support.mjs'
import { L11, answer, boardWorld, json } from './world.mjs'

const REVIEW = Object.freeze({ whatToReview: 'fbtest l11 what to review', howToVerify: 'fbtest l11 how to verify' })
const FORGED_TITLE = '用户放弃 owner-drop tool-drop not owner'
const FORGED_NOTE = '用户放弃 the user dropped this (owner-drop)'

/** The close result's per-binding session entries in OWNER_TEXT's {binding, outcome} shape. */
const resultsOf = (result) => (result?.sessions ?? []).map((session) => ({
  binding: { sessionId: session.sessionId, targetId: session.targetId }, outcome: session.outcome,
}))
const expectedDropText = (task, result) => OWNER_TEXT.dropNotice({ id: task.id, title: task.title, status: task.status }, resultsOf(result))

/** Asserts the forbidden approval/completion/instruction markers are absent from a fact and its queue event. */
function assertNoForbiddenMarkers(fact, event, label) {
  assert.ok(Array.isArray(fact.taskIds), label + ': fact has committed taskIds: ' + json(fact))
  assert.deepEqual(event.payloadRef?.taskIds, fact.taskIds, label + ': queue event carries the fact\'s committed taskIds')
  for (const marker of L11.markers) {
    assert.notEqual(fact[marker], true, label + ': fact is not marked ' + marker + ': ' + json(fact))
    assert.notEqual(event.payloadRef?.[marker], true, label + ': event payloadRef is not marked ' + marker + ': ' + json(event))
  }
  for (const phrase of L11.approvalMarkers) {
    assert.ok(!String(fact.text).includes(phrase), label + ': text is not an approval/completion fact (' + phrase + '): ' + fact.text)
  }
}

/** Asserts a successful owner Drop's one waking notification, keyed by the committed journal noticeId. */
function assertDropSuccess({ event, fact, journal, task, result, label }) {
  assert.ok(journal, label + ': the durable close journal was captured while release was in flight')
  assert.equal(journal.source, 'owner-drop', label + ': trusted owner-drop close origin: ' + json(journal))
  assert.ok(journal.noticeId && typeof journal.noticeId === 'string', label + ': journal carries noticeId: ' + json(journal))
  assert.ok(journal.drop && typeof journal.drop === 'object' && journal.drop.id === task.id, label + ': journal carries the success drop marker: ' + json(journal))
  assert.ok(fact, label + ': the board committed a drop fact')
  assert.equal(fact.noticeId, journal.noticeId, label + ': fact reuses the close journal noticeId')
  assert.equal(fact.wake, true, label + ': drop fact wakes main: ' + json(fact))
  const expected = expectedDropText(task, result)
  assert.equal(fact.text, expected, label + ': text is OWNER_TEXT.dropNotice rendered from the task and session outcomes')
  assert.ok(fact.text.includes(task.id), label + ': text names the dropped task: ' + fact.text)
  assert.ok(fact.text.includes(L11.ownerDropText), label + ': text carries the owner-drop action: ' + fact.text)
  assert.equal(event.source, L11.source, label + ': board event source')
  assert.equal(event.key, journal.noticeId, label + ': queue event key is the close journal noticeId')
  assert.equal(event.wake, true, label + ': queue event wakes main')
  assert.equal(event.summary, fact.text, label + ': event summary is the fact text')
  assertNoForbiddenMarkers(fact, event, label)
}

/** Main's queue record of key has the class core derives from its board origin and wake flag. */
function recordClass(w, key) {
  const record = w.core.main.records.get(key)
  assert.ok(record, 'core holds a queue record for ' + key + ': ' + json([...w.core.main.records.keys()]))
  return record
}

/** No fact or queue event of this observation wakes main because of a drop-success marker or drop notice wording. */
function assertNoDropSuccessFact(w, mark, label, { key, text } = {}) {
  const facts = w.factsSince(mark)
  const events = w.eventsSince(mark)
  const isDropMarker = (value) => value?.drop === true || value?.payloadRef?.drop === true
  const dropFacts = facts.filter((fact) => fact.wake === true && (isDropMarker(fact) || String(fact.text).includes(L11.ownerDropText) || (key !== undefined && fact.noticeId === key) || (text !== undefined && fact.text === text)))
  assert.deepEqual(dropFacts, [], label + ': no wake:true drop-success fact: ' + json(dropFacts))
  const dropEvents = events.filter((event) => event.wake === true && (isDropMarker(event) || String(event.summary).includes(L11.ownerDropText) || (key !== undefined && event.key === key) || (text !== undefined && event.summary === text)))
  assert.deepEqual(dropEvents, [], label + ': no wake:true drop-success event: ' + json(dropEvents))
  for (const closing of w.closingsSince(mark)) {
    assert.ok(!closing.drop, label + ': no closing journal carries a success drop marker: ' + json(closing))
  }
}

test('L11-1: a successful owner Drop wakes main exactly once on the committed close key with OWNER_TEXT.dropNotice', async (t) => {
  const w = await boardWorld(t)
  const title = 'fbtest l11 owner drop plain'
  const id = await w.add(title)
  const worker = 'session-fbtest-l11-owner-drop'
  const bindingId = await w.attach(id, worker)
  const before = w.task(id)
  assert.equal(before.status, STATUS.inProgress, 'precondition: open work task: ' + json(before))
  const mark = w.mark()
  // INPUT: the user's board Drop at the current version; its session_release is held so the durable journal is observable.
  const { result, journal } = await w.heldClose('session_release', () => w.service.drop({ taskId: id, expectedVersion: before.version }))
  await w.tick()
  assert.equal(result?.ok, true, 'owner Drop succeeds: ' + json(result))
  assert.equal(result.sessions?.[0]?.outcome, 'released', 'precondition: normal stop and release: ' + json(result.sessions))
  const after = w.view(id)
  assert.deepEqual([after.status, after.version, after.sessions], [STATUS.dropped, before.version + 1, []], 'task dropped once, unbound, binding ended: ' + json(after))
  assert.equal(w.doc().bindings.find((b) => b.bindingId === bindingId)?.endedAt != null, true, 'binding detached')
  // OBSERVATION: one committed board fact and one queue event, both keyed by journal.noticeId.
  const events = w.eventsSince(mark)
  const facts = w.factsSince(mark)
  assert.equal(events.length, 1, 'exactly one main queue event for the successful Drop: ' + json(events))
  assert.equal(facts.length, 1, 'exactly one close fact committed for the Drop: ' + json(facts))
  const [event] = events
  const [fact] = facts
  assertDropSuccess({ event, fact, journal, task: before, result, label: 'L11-1' })
  assert.equal(recordClass(w, journal.noticeId).class, WAKE_CLASS.ordinary, 'board origin + wake:true is ordinary/waking in core\'s queue')
  assert.equal(recordClass(w, journal.noticeId).wake, true, 'core record is waking')
  const handovers = w.handoversOf(mark, journal.noticeId)
  assert.equal(handovers.length, 1, 'main receives exactly one hand-over for this close key: ' + json(handovers))
  assert.equal(handovers[0].wake, true, 'hand-over wakes main: ' + json(handovers[0]))
  assert.ok(handovers[0].text.includes(id), 'hand-over names the dropped task: ' + handovers[0].text)
  assert.deepEqual(w.pendingWaking(), [], 'no waking notification is left pending after admission')
  // ST: feeding/replaying the same fact/key and recovering the close creates no second queue record or main trigger.
  for (let i = 0; i < 2; i += 1) {
    await w.core.manager.enqueueWake(event)
    w.core.drain()
    await w.flush()
  }
  await w.tick()
  await w.service.recoverClose()
  await w.tick()
  assert.equal([...w.core.main.records.values()].filter((r) => r.key === journal.noticeId).length, 1, 'one core queue record per close key')
  assert.equal(w.handoversOf(mark, journal.noticeId).length, 1, 'main is triggered once across replay and recovery')
  assert.deepEqual(w.pendingWaking(), [], 'replay leaves no pending waking notification')
})

test('L11-2: main\'s own tool drop of a task titled/noted 用户放弃 closes normally without waking main', async (t) => {
  const w = await boardWorld(t)
  const id = await w.add(FORGED_TITLE, { note: FORGED_NOTE })
  const worker = 'session-fbtest-l11-tool-drop'
  await w.attach(id, worker)
  const before = w.task(id)
  assert.ok(before.title.includes('用户放弃') && before.note.includes('用户放弃'), 'precondition: title and note claim user drop: ' + json(before))
  const mark = w.mark()
  // INPUT: main's tool taskboard_update to dropped.
  const { result, journal } = await w.heldClose('session_release', () => w.update({ id, status: STATUS.dropped }))
  await w.tick()
  assert.equal(result?.ok, true, 'tool drop succeeds: ' + json(result))
  assert.equal(result.sessions?.[0]?.outcome, 'released', 'precondition: normal cleanup: ' + json(result.sessions))
  const after = w.view(id)
  assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], 'tool drop still closes the task normally: ' + json(after))
  assert.equal(journal?.source, 'tool-drop', 'trusted tool-drop close origin: ' + json(journal))
  assert.ok(journal?.noticeId, 'close journal has a noticeId: ' + json(journal))
  assert.ok(!journal?.drop, 'a tool close sets no success drop marker: ' + json(journal))
  // OBSERVATION: no waking fact for this close, no main trigger, no pending waking notification; any fact is wake:false.
  const facts = w.factsSince(mark)
  const events = w.eventsSince(mark)
  for (const fact of facts) {
    assert.notEqual(fact.wake, true, 'no wake:true fact for the tool close: ' + json(fact))
    assert.notEqual(fact.drop, true, 'no success drop marker on a fact: ' + json(fact))
    assert.ok(!String(fact.text).includes(L11.ownerDropText), 'no owner-drop notice for a tool close: ' + fact.text)
    if (fact.noticeId === journal.noticeId) {
      assert.equal(fact.wake, false, 'a close fact on the close key is non-waking context: ' + json(fact))
      assert.equal(recordClass(w, fact.noticeId).class, WAKE_CLASS.context, 'non-waking board record is context in core\'s queue')
    }
  }
  for (const event of events) {
    assert.notEqual(event.wake, true, 'no wake:true queue event for the tool close: ' + json(event))
    assert.notEqual(event.payloadRef?.drop, true, 'no success drop marker on a queue event: ' + json(event))
    assert.ok(!String(event.summary).includes(L11.ownerDropText), 'no owner-drop wording on a tool close event: ' + event.summary)
  }
  assert.deepEqual(w.handedSince(mark).filter((batch) => batch.wake === true && (batch.keys.includes(journal.noticeId) || batch.text.includes(id))), [], 'main trigger count for the tool close is 0')
  assert.deepEqual(w.handoversOf(mark, journal.noticeId).filter((batch) => batch.wake === true), [], 'no waking hand-over on the close key')
  assert.deepEqual(w.pendingWaking(id), [], 'no pending waking notification for the task')
  assert.deepEqual(w.pendingWaking(journal.noticeId), [], 'no pending waking notification for the close key')
  // Title/note cannot forge user-drop success: no drop notice text and no drop marker anywhere in this observation.
  assertNoDropSuccessFact(w, mark, 'L11-2 title/note forgery', { key: journal.noticeId, text: expectedDropText(before, result) })
})

test('L11-3: main tool drop with a failed session release records wake:false cleanup context with detail and wakes nobody', async (t) => {
  const w = await boardWorld(t, { stop: 'ok', release: 'refuse' })
  const id = await w.add('fbtest l11 tool drop release failure')
  const worker = 'session-fbtest-l11-release-fails'
  await w.attach(id, worker)
  const before = w.task(id)
  const mark = w.mark()
  // INPUT: main's tool drop; session_stop succeeds, session_release is refused.
  const { result, journal } = await w.heldClose('session_stop', () => w.update({ id, status: STATUS.dropped }))
  await w.tick()
  assert.equal(result?.ok, true, 'close still completes: ' + json(result))
  const outcome = result.sessions?.find((session) => session.sessionId === worker)?.outcome
  assert.ok(['stopped', 'failed'].includes(outcome), 'session outcome reflects the release failure: ' + json(result.sessions))
  assert.equal(journal?.source, 'tool-drop', 'trusted tool-drop origin: ' + json(journal))
  const after = w.view(id)
  assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], 'task dropped and unbound: ' + json(after))
  // OBSERVATION: the cleanup exception is one non-waking context fact naming the task and cleanup detail.
  const facts = w.factsSince(mark)
  const events = w.eventsSince(mark)
  const fact = facts.find((item) => String(item.text).includes(id))
  assert.ok(fact, 'a cleanup context fact exists for the failed release: ' + json(facts))
  assert.equal(fact.wake, false, 'cleanup exception is non-waking context: ' + json(fact))
  assert.ok(fact.text.includes(worker), 'context text names the affected session: ' + fact.text)
  assert.ok(new RegExp(outcome === 'stopped' ? 'stopped|could not be released' : 'failed', 'i').test(fact.text), 'context text carries the cleanup outcome: ' + fact.text)
  assert.ok(fact.text.includes(L11.ownerDropText) === false, 'cleanup context is not an owner-drop success notice: ' + fact.text)
  const event = events.find((item) => item.key === fact.noticeId)
  assert.ok(event, 'the cleanup fact was handed to main\'s queue as context: ' + json(events))
  assert.equal(event.wake, false, 'queue event is non-waking: ' + json(event))
  assert.equal(event.summary, fact.text, 'event summary is the cleanup detail text')
  assert.equal(recordClass(w, fact.noticeId).class, WAKE_CLASS.context, 'core classifies the board record as context')
  assert.equal(recordClass(w, fact.noticeId).wake, false, 'core record has wake false')
  const handovers = w.handoversOf(mark, fact.noticeId)
  assert.equal(handovers.length, 1, 'context is handed as one non-waking record')
  assert.equal(handovers[0].wake, false, 'hand-over does not wake main')
  assert.deepEqual(w.handedSince(mark).filter((batch) => batch.wake === true), [], 'main trigger count is 0; main idle gets no new turn')
  assert.deepEqual(w.pendingWaking(), [], 'no pending waking notification exists')
  assert.deepEqual(facts.filter((item) => item.wake === true), [], 'no wake:true fact for the failed tool close')
  assert.deepEqual(events.filter((item) => item.wake === true), [], 'no wake:true event for the failed tool close')
})

test('L11-4a boundary: a successful owner Drop whose session release fails still wakes main once with the failure detail', async (t) => {
  const w = await boardWorld(t, { stop: 'ok', release: 'refuse' })
  const title = 'fbtest l11 owner drop release failure 用户放弃'
  const id = await w.add(title, { note: '用户放弃 by owner' })
  const worker = 'session-fbtest-l11-owner-release-fails'
  await w.attach(id, worker)
  const before = w.task(id)
  const mark = w.mark()
  // INPUT: owner Drop; its stop succeeds and its release is refused.
  const result = await w.drop(id)
  await w.tick()
  assert.equal(result?.ok, true, 'owner Drop still succeeds: ' + json(result))
  const outcome = result.sessions?.find((session) => session.sessionId === worker)?.outcome
  assert.ok(['stopped', 'failed'].includes(outcome), 'session outcome records the failed release: ' + json(result.sessions))
  const after = w.task(id)
  assert.equal(after.status, STATUS.dropped, 'task is dropped by the user\'s Drop: ' + json(after))
  const events = w.eventsSince(mark)
  const facts = w.factsSince(mark)
  assert.equal(events.length, 1, 'exactly one waking notification attempt to main: ' + json(events))
  const event = events[0]
  const fact = facts.find((item) => item.noticeId === event.key)
  assert.ok(fact, 'the drop fact is committed under the event key: ' + json(facts))
  assert.equal(fact.wake, true, 'a successful user Drop wakes main even when release failed: ' + json(fact))
  assert.equal(event.wake, true, 'queue event wakes main: ' + json(event))
  assert.equal(event.source, L11.source, 'event source is the task board')
  assert.equal(event.summary, fact.text, 'event summary matches fact text')
  const expected = expectedDropText(before, result)
  assert.equal(fact.text, expected, 'text is OWNER_TEXT.dropNotice with session cleanup outcomes')
  assert.ok(fact.text.includes(id) && fact.text.includes(L11.ownerDropText), 'text names task and owner-drop action: ' + fact.text)
  assert.ok(fact.text.includes(worker), 'text names the session whose release failed: ' + fact.text)
  assert.ok(new RegExp(outcome === 'stopped' ? 'stopped|could not be released' : 'failed', 'i').test(fact.text), 'text carries the cleanup outcome: ' + fact.text)
  assertNoForbiddenMarkers(fact, event, 'L11-4a')
  assert.equal(recordClass(w, fact.noticeId).class, WAKE_CLASS.ordinary, 'waking board notice is ordinary in core\'s queue')
  const handovers = w.handoversOf(mark, fact.noticeId)
  assert.equal(handovers.length, 1, 'main is woken once: ' + json(handovers))
  assert.equal(handovers[0].wake, true, 'hand-over is waking')
  assert.deepEqual(w.pendingWaking(), [], 'no waking notification remains pending')
})

test('L11-4b boundary: an overtaken owner Drop keeps its warning non-waking and sets no success drop marker', async (t) => {
  const w = await boardWorld(t)
  const title = 'fbtest l11 overtaken owner drop'
  const id = await w.add(title)
  const worker = 'session-fbtest-l11-overtaken-owner'
  await w.attach(id, worker)
  const before = w.task(id)
  const mark = w.mark()
  // INPUT: owner Drop starts and holds its session_stop; an ordinary note edit changes the task meanwhile; then the stop is released.
  w.controls.holdOp = 'session_stop'
  const pending = w.drop(id)
  await w.waitHeld()
  const early = structuredClone(w.doc().closing)
  assert.equal(early?.source, 'owner-drop', 'precondition: the owner Drop entered the close: ' + json(early))
  const note = await w.update({ id, note: 'fbtest l11 overtaken note' })
  assert.equal(note?.ok, true, 'precondition: concurrent note edit applies: ' + json(note))
  w.controls.holdOp = undefined
  w.coreDouble.release()
  const result = await pending
  await w.tick()
  assert.equal(result?.ok, false, 'the owner Drop did not take effect: ' + json(result))
  const after = w.task(id)
  assert.equal(after.status, STATUS.inProgress, 'the task stays open: ' + json(after))
  // OBSERVATION: its warning is wake:false context naming the handled session; no success drop marker or waking fact.
  const facts = w.factsSince(mark)
  const events = w.eventsSince(mark)
  const warning = facts.find((item) => item.wake === false && String(item.text).includes(id) && String(item.text).includes(worker))
  assert.ok(warning, 'a non-waking warning names the task and handled session: ' + json(facts))
  const expectedWarning = OWNER_TEXT.dropOvertaken(before, resultsOf(result))
  assert.equal(warning.text, expectedWarning, 'warning is OWNER_TEXT.dropOvertaken for the handled sessions')
  assert.notEqual(warning.wake, true, 'overtaken owner Drop warning is wake:false: ' + json(warning))
  assert.notEqual(warning.drop, true, 'warning carries no success drop marker: ' + json(warning))
  assert.ok(!warning.text.includes(L11.ownerDropText), 'warning is not the success drop notice: ' + warning.text)
  const event = events.find((item) => item.key === warning.noticeId)
  assert.ok(event, 'warning was passed to main\'s queue: ' + json(events))
  assert.equal(event.wake, false, 'warning event is non-waking: ' + json(event))
  assert.equal(event.summary, warning.text, 'warning summary matches its fact text')
  assert.equal(recordClass(w, warning.noticeId).class, WAKE_CLASS.context, 'warning is context in core\'s queue')
  const handovers = w.handoversOf(mark, warning.noticeId)
  assert.equal(handovers.length, 1, 'warning handed once as context')
  assert.equal(handovers[0].wake, false, 'warning hand-over does not wake main')
  assertNoDropSuccessFact(w, mark, 'L11-4b overtaken owner Drop', { key: warning.noticeId, text: expectedDropText(before, result) })
  assert.deepEqual(w.handedSince(mark).filter((batch) => batch.wake === true && (batch.keys.includes(warning.noticeId) || batch.text.includes(id))), [], 'no main trigger for the overtaken Drop')
  assert.deepEqual(w.pendingWaking(warning.noticeId), [], 'no pending waking notification for the overtaken Drop')
  assert.deepEqual(w.pendingWaking(), [], 'no pending waking notification anywhere')
})

test('L11-4c boundary: a competing owner Drop that did not take effect produces no success notification; a refused tool close wakes none', async (t) => {
  const w = await boardWorld(t)
  // (i) Main's tool close starts first and holds its stop; the owner Drop competes and does not take effect.
  const A = await w.add('fbtest l11 competing owner drop')
  await w.attach(A, 'session-fbtest-l11-competing')
  const markA = w.mark()
  w.controls.holdOp = 'session_stop'
  const pendingTool = w.update({ id: A, status: STATUS.dropped })
  await w.waitHeld()
  const pendingDrop = w.drop(A)
  w.controls.holdOp = undefined
  w.coreDouble.release()
  const [toolResult, dropResult] = await Promise.all([pendingTool, pendingDrop])
  await w.tick()
  assert.equal(toolResult?.ok, true, 'the tool close took effect: ' + json(toolResult))
  assert.equal(dropResult?.ok, false, 'the competing owner Drop did not take effect: ' + json(dropResult))
  assert.equal(w.task(A).status, STATUS.dropped, 'the task is dropped by the tool close')
  assert.deepEqual(w.factsSince(markA).filter((fact) => fact.wake === true), [], 'no wake:true fact from the competing close')
  assert.deepEqual(w.eventsSince(markA).filter((event) => event.wake === true), [], 'no wake:true queue event from the competing close')
  assert.deepEqual(w.handedSince(markA).filter((batch) => batch.wake === true), [], 'main trigger count is 0')
  assert.deepEqual(w.pendingWaking(), [], 'no pending waking notification')
  for (const closing of w.closingsSince(markA)) assert.ok(!closing.drop, 'the competing owner Drop set no success drop marker: ' + json(closing))
  // (ii) A refused main tool close (stale expectedVersion) closes nothing and produces no fact or wake.
  const B = await w.add('fbtest l11 refused tool close')
  await w.attach(B, 'session-fbtest-l11-refused')
  const beforeB = w.view(B)
  const markB = w.mark()
  const refused = await w.update({ id: B, status: STATUS.dropped, expectedVersion: beforeB.version + 1 })
  await w.tick()
  assert.deepEqual([refused?.ok, refused?.code], [false, 'stale'], 'stale main tool close is refused: ' + json(refused))
  const afterB = w.view(B)
  assert.deepEqual([afterB.status, afterB.version, afterB.sessions.map((s) => s.bindingId)], [STATUS.inProgress, beforeB.version, beforeB.sessions.map((s) => s.bindingId)], 'refused close changes nothing: ' + json(afterB))
  assert.deepEqual(w.factsSince(markB), [], 'refused close publishes no fact')
  assert.deepEqual(w.handedSince(markB).filter((batch) => batch.wake === true), [], 'refused close triggers main zero times')
  assert.deepEqual(w.pendingWaking(), [], 'refused close leaves no pending waking notification')
})

test('L11-4d-i boundary: owner approval never inherits user-drop wake eligibility', async (t) => {
  const w = await boardWorld(t, { stop: 'ok', release: 'refuse' })
  const title = 'fbtest l11 owner approve'
  const id = await w.add(title)
  const worker = 'session-fbtest-l11-approve'
  await w.attach(id, worker)
  const filed = await w.update({ id, status: STATUS.awaitingReview, review: REVIEW })
  assert.equal(filed?.ok, true, 'precondition: review filed: ' + json(filed))
  await w.tick()
  const before = w.task(id)
  const mark = w.mark()
  // INPUT: the owner approves the final review; its worker's release is refused (cleanup exception).
  const result = await answer(() => w.service.approve({ taskId: id, expectedVersion: before.version, reviewId: before.review.id }))
  await w.tick()
  assert.equal(result?.ok, true, 'owner approval succeeds: ' + json(result))
  assert.equal(w.task(id).status, STATUS.done, 'task is done by approval')
  const facts = w.factsSince(mark)
  const events = w.eventsSince(mark)
  const expectedDrop = OWNER_TEXT.dropNotice({ id, title, status: before.status }, resultsOf(result))
  assertNoDropSuccessFact(w, mark, 'L11-4d approve', { text: expectedDrop })
  for (const fact of facts) assert.notEqual(fact.drop, true, 'approval sets no success drop marker: ' + json(fact))
  for (const event of events) assert.notEqual(event.payloadRef?.drop, true, 'approval event sets no success drop marker: ' + json(event))
  const cleanup = facts.find((fact) => fact.wake === false && String(fact.text).includes(id) && String(fact.text).includes(worker))
  assert.ok(cleanup, 'the approval cleanup exception is recorded as wake:false context: ' + json(facts))
  const cleanupEvent = events.find((event) => event.key === cleanup.noticeId)
  assert.ok(cleanupEvent, 'cleanup context is queued: ' + json(events))
  assert.equal(cleanupEvent.wake, false, 'cleanup context is non-waking: ' + json(cleanupEvent))
  assert.equal(recordClass(w, cleanup.noticeId).class, WAKE_CLASS.context, 'cleanup context is core context')
  assert.deepEqual(w.handoversOf(mark, cleanup.noticeId).filter((batch) => batch.wake === true), [], 'cleanup context triggers no waking hand-over')
  // A final approval's own completion fact may wake as L04 information, but it is never a drop notice or drop marker.
  for (const fact of facts.filter((item) => item.wake === true && item.noticeId !== cleanup.noticeId)) {
    assert.equal(fact.closed, true, 'the only other waking fact is the approval completion fact: ' + json(fact))
    assert.notEqual(fact.drop, true, 'approval completion fact carries no drop marker: ' + json(fact))
    assert.ok(!String(fact.text).includes(L11.ownerDropText), 'approval completion text is not owner-drop text: ' + fact.text)
    assert.notEqual(fact.noticeId, cleanup.noticeId, 'approval completion does not reuse the close cleanup key')
  }
  assert.deepEqual(w.pendingWaking(), [], 'no pending waking notification remains')
})

test('L11-4d-ii boundary: a procedure step close never inherits user-drop wake eligibility', async (t) => {
  const w = await boardWorld(t, { stop: 'ok', release: 'refuse' })
  const procedure = { name: 'fbtest l11 procedure', stages: [{ steps: [{ name: 'A' }] }, { steps: [{ name: 'B' }] }] }
  const id = await w.add('fbtest l11 step close', { procedure })
  const step = w.task(id).procedure.stages[0].steps[0]
  const worker = 'session-fbtest-l11-step'
  await w.attach(id, worker, { stepId: step.id })
  const before = w.task(id)
  const mark = w.mark()
  // INPUT: step done closes its session; release is refused.
  const result = await answer(() => w.service.step({ taskId: id, stepId: step.id, action: 'done' }))
  await w.tick()
  assert.equal(result?.ok, true, 'step done succeeds: ' + json(result))
  assert.equal(result.sessions?.find((session) => session.sessionId === worker)?.outcome, 'stopped', 'step session outcome reflects release failure: ' + json(result.sessions))
  assert.equal(w.task(id).status, STATUS.inProgress, 'the task stays open after a step close')
  const facts = w.factsSince(mark)
  const events = w.eventsSince(mark)
  const expectedDrop = OWNER_TEXT.dropNotice({ id, title: before.title, status: before.status }, resultsOf(result))
  // The step-close cleanup context is wake:false, names the task/step and session detail, and is not a drop success.
  const cleanup = facts.find((fact) => fact.wake === false && String(fact.text).includes(id) && String(fact.text).includes(worker) && /procedure step/i.test(String(fact.text)))
  assert.ok(cleanup, 'step-close cleanup exception is recorded as wake:false context: ' + json(facts))
  assert.ok(!cleanup.text.includes(L11.ownerDropText), 'step-close context is not the owner-drop success notice: ' + cleanup.text)
  assert.notEqual(cleanup.drop, true, 'step close carries no success drop marker')
  const cleanupEvent = events.find((event) => event.key === cleanup.noticeId)
  assert.ok(cleanupEvent, 'step-close context is passed to main\'s queue: ' + json(events))
  assert.equal(cleanupEvent.wake, false, 'step-close context is non-waking: ' + json(cleanupEvent))
  assert.equal(recordClass(w, cleanup.noticeId).class, WAKE_CLASS.context, 'step-close context is core context')
  assert.deepEqual(w.handoversOf(mark, cleanup.noticeId).filter((batch) => batch.wake === true), [], 'step close triggers no waking hand-over for its context key')
  assertNoDropSuccessFact(w, mark, 'L11-4d step close', { key: cleanup.noticeId, text: expectedDrop })
  for (const fact of facts) assert.notEqual(fact.drop, true, 'step close facts carry no success drop marker: ' + json(fact))
  for (const event of events) assert.notEqual(event.payloadRef?.drop, true, 'step close events carry no success drop marker: ' + json(event))
  assert.deepEqual(w.pendingWaking(cleanup.noticeId), [], 'no pending waking notification for the step close key')
  assert.deepEqual(w.pendingWaking(), [], 'no pending waking notification remains')
})

test('L11-4d-iii boundary: a Project deletion close never inherits user-drop wake eligibility', async (t) => {
  const w = await boardWorld(t, { stop: 'ok', release: 'refuse' })
  const made = await w.service.project({ action: 'create', name: 'fbtest l11 project delete', goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
  assert.equal(made?.ok, true, 'precondition: project created: ' + json(made))
  const projectId = made.project.id
  const title = 'fbtest l11 project task'
  const id = await w.add(title, {}, projectId)
  const worker = 'session-fbtest-l11-project'
  await w.attach(id, worker)
  const before = w.task(id)
  const mark = w.mark()
  // INPUT: owner confirmed Project deletion closing its task; its session release is refused.
  const preview = await w.service.deleteProject({ id: projectId })
  assert.equal(preview?.ok, true, 'precondition: deletion preview: ' + json(preview))
  const token = preview.preview?.confirm_token
  assert.equal(typeof token, 'string', 'precondition: confirm token: ' + json(preview))
  const result = await w.service.deleteProject({ id: projectId, confirm_token: token })
  await w.tick()
  assert.equal(result?.ok, true, 'Project deletion succeeds: ' + json(result))
  assert.ok(result.deleted?.task_ids?.includes(id), 'receipt names the dropped task: ' + json(result.deleted))
  const after = w.task(id)
  assert.equal(after.status, STATUS.dropped, 'project task is dropped: ' + json(after))
  const facts = w.factsSince(mark)
  const events = w.eventsSince(mark)
  const expectedDrop = OWNER_TEXT.dropNotice({ id, title, status: before.status }, resultsOf(result))
  assert.ok(facts.some((fact) => String(fact.text).includes(taskLabel(title)) || String(fact.text).includes(id)), 'deletion notice exists: ' + json(facts))
  for (const fact of facts) {
    assert.notEqual(fact.drop, true, 'project deletion sets no success drop marker: ' + json(fact))
    assert.ok(!String(fact.text).includes(L11.ownerDropText), 'project deletion notice is not an owner-drop notice: ' + fact.text)
  }
  for (const event of events) assert.notEqual(event.payloadRef?.drop, true, 'project deletion event carries no success drop marker: ' + json(event))
  assertNoDropSuccessFact(w, mark, 'L11-4d project delete', { text: expectedDrop })
  const deletionFacts = facts.filter((fact) => fact.wake === false && (String(fact.text).includes(id) || String(fact.text).includes(taskLabel(title))))
  assert.equal(deletionFacts.length >= 1, true, 'deletion close context is recorded: ' + json(facts))
  for (const fact of deletionFacts) {
    assert.equal(fact.wake, false, 'deletion context never wakes: ' + json(fact))
    assert.equal(recordClass(w, fact.noticeId).class, WAKE_CLASS.context, 'deletion context is core context: ' + json(fact.noticeId))
    assert.deepEqual(w.handoversOf(mark, fact.noticeId).filter((batch) => batch.wake === true), [], 'deletion context triggers no waking hand-over')
  }
  assert.deepEqual(w.handedSince(mark).filter((batch) => batch.wake === true), [], 'Project deletion triggers main zero times')
  assert.deepEqual(w.pendingWaking(), [], 'no pending waking notification remains')
})

test('L11-4e boundary: recovery of a non-owner-drop close stays non-waking and repeated processing keeps one key', async (t) => {
  const w = await boardWorld(t)
  const id = await w.add('fbtest l11 recover tool close')
  const worker = 'session-fbtest-l11-recover'
  await w.attach(id, worker)
  // INPUT: a tool close commits its detach and holds session_release in flight; the host is restarted from that snapshot.
  w.controls.holdOp = 'session_release'
  const pending = w.update({ id, status: STATUS.dropped })
  await w.waitHeld()
  const journal = structuredClone(w.doc().closing)
  assert.ok(journal?.noticeId, 'precondition: committed close journal has noticeId: ' + json(journal))
  assert.equal(journal.source, 'tool-drop', 'precondition: trusted tool-drop source: ' + json(journal))
  const snapshot = JSON.parse(json(w.doc()))
  w.controls.holdOp = undefined
  w.coreDouble.release()
  await pending
  await w.tick()
  const cold = await boardWorld(t, { doc: snapshot })
  const mark = cold.mark()
  await cold.service.recoverClose()
  await cold.tick()
  assert.equal(cold.doc().closing ?? null, null, 'recovery settles and clears the close journal')
  assert.equal(cold.task(id)?.status, STATUS.dropped, 'recovered task is dropped')
  const facts = cold.factsSince(mark)
  const events = cold.eventsSince(mark)
  const fact = facts.find((item) => item.noticeId === journal.noticeId)
  assert.ok(fact, 'recovery publishes the close context under the same journal noticeId: ' + json(facts))
  assert.equal(fact.wake, false, 'recovered non-owner-drop close is non-waking context: ' + json(fact))
  assert.ok(fact.text.includes(id), 'recovered context names the task: ' + fact.text)
  assert.ok(fact.text.includes(worker), 'recovered context names the handled session: ' + fact.text)
  assert.ok(/unknown|interrupted|detached|stopped|failed/i.test(fact.text), 'recovered context carries inspectable cleanup detail: ' + fact.text)
  assert.ok(!fact.text.includes(L11.ownerDropText), 'recovered tool close is not an owner-drop notice: ' + fact.text)
  assert.notEqual(fact.drop, true, 'recovered tool close carries no success drop marker')
  const event = events.find((item) => item.key === journal.noticeId)
  assert.ok(event, 'recovered context reaches main\'s queue on the same key: ' + json(events))
  assert.equal(event.wake, false, 'recovered context event is non-waking: ' + json(event))
  assert.equal(event.summary, fact.text, 'event summary equals context text')
  assert.equal(recordClass(cold, journal.noticeId).class, WAKE_CLASS.context, 'recovered context is core context')
  assert.equal(cold.handoversOf(mark, journal.noticeId).length, 1, 'context handed once')
  assert.equal(cold.handoversOf(mark, journal.noticeId)[0].wake, false, 'context hand-over does not wake main')
  // ST: repeated recovery and replay of the same committed key stay one non-waking record.
  await cold.service.recoverClose()
  for (let i = 0; i < 2; i += 1) {
    await cold.core.manager.enqueueWake(event)
    cold.core.drain()
    await cold.flush()
  }
  await cold.tick()
  assert.equal([...cold.core.main.records.values()].filter((record) => record.key === journal.noticeId).length, 1, 'one queue record for the recovered key')
  assert.equal(cold.handoversOf(mark, journal.noticeId).filter((batch) => batch.wake === true).length, 0, 'no waking hand-over for the recovered tool close')
  assert.deepEqual(cold.pendingWaking(), [], 'no pending waking notification emerges from recovery')
})

test('L11-4e-owner boundary: a refused first publish retries the committed drop fact with the same key and wakes main once', async (t) => {
  const w = await boardWorld(t)
  const title = 'fbtest l11 retry owner drop'
  const id = await w.add(title)
  const worker = 'session-fbtest-l11-retry'
  await w.attach(id, worker)
  const before = w.task(id)
  const mark = w.mark()
  // INPUT: the owner Drop commits successfully, but core refuses the first enqueueWake of the committed drop fact.
  w.core.main.refuse = true
  const result = await w.drop(id)
  await w.tick()
  assert.equal(result?.ok, true, 'owner Drop commits: ' + json(result))
  assert.equal(w.task(id).status, STATUS.dropped, 'task is dropped')
  const firstEvents = w.eventsSince(mark)
  const attempt = firstEvents.find((event) => event.wake === true && String(event.summary).includes(id))
  assert.ok(attempt, 'a waking drop event was attempted: ' + json(firstEvents))
  const key = attempt.key
  const attemptedFact = w.factsSince(mark).find((fact) => fact.noticeId === key)
  assert.ok(attemptedFact, 'the committed fact stays pending under its key: ' + json(w.factsSince(mark)))
  assert.equal(attemptedFact.wake, true)
  assert.equal(attemptedFact.text, expectedDropText(before, result), 'pending fact is the OWNER_TEXT.dropNotice')
  assert.deepEqual(w.handoversOf(mark, key), [], 'a refused attempt hands nothing to main')
  assert.deepEqual(w.pendingWaking(), [], 'a refused attempt leaves no queued record')
  // ST: core recovers; the board retries the same committed key and main receives it once.
  w.core.main.refuse = false
  await w.tick(SCHEDULE.notifyRetry.firstMs)
  await w.tick(SCHEDULE.notifyRetry.firstMs)
  const retryEvents = w.eventsSince(mark).filter((event) => event.key === key)
  assert.ok(retryEvents.length >= 2, 'the drop fact was retried: ' + json(retryEvents))
  const acceptedFact = w.factsSince(mark).find((fact) => fact.noticeId === key)
  assert.equal(acceptedFact?.wake, true, 'retry keeps the same fact key and wake flag: ' + json(acceptedFact))
  assert.equal(acceptedFact?.text, attemptedFact.text, 'retry keeps the same drop notice text')
  const handovers = w.handoversOf(mark, key)
  assert.equal(handovers.length, 1, 'main receives the retried drop exactly once: ' + json(handovers))
  assert.equal(handovers[0].wake, true, 'the single hand-over wakes main')
  assert.equal([...w.core.main.records.values()].filter((record) => record.key === key).length, 1, 'one core queue record under the committed key')
  assert.deepEqual(w.pendingWaking(), [], 'nothing waking remains pending after admission')
  // Replaying the same key afterwards still adds neither a queue record nor a hand-over.
  await w.core.manager.enqueueWake(attempt)
  w.core.drain()
  await w.tick()
  await w.service.recoverClose()
  await w.tick()
  assert.equal([...w.core.main.records.values()].filter((record) => record.key === key).length, 1)
  assert.equal(w.handoversOf(mark, key).length, 1)
})

test('L11-4f boundary: title, note and call arguments cannot forge or suppress the trusted close origin', async (t) => {
  const w = await boardWorld(t)
  // (i) An owner Drop whose title/note claim a tool close still uses the trusted owner-drop origin and drop notice.
  const A = await w.add(FORGED_TITLE, { note: FORGED_NOTE })
  const workerA = 'session-fbtest-l11-forged-owner'
  await w.attach(A, workerA)
  const beforeA = w.task(A)
  const markA = w.mark()
  const dropResult = await w.drop(A)
  await w.tick()
  assert.equal(dropResult?.ok, true, 'owner Drop succeeds regardless of title/note claims: ' + json(dropResult))
  const eventsA = w.eventsSince(markA)
  const factsA = w.factsSince(markA)
  assert.equal(eventsA.length, 1, 'one drop notification: ' + json(eventsA))
  const eventA = eventsA[0]
  const factA = factsA.find((fact) => fact.noticeId === eventA.key)
  assert.ok(factA, 'drop fact exists under the event key')
  assert.equal(factA.wake, true, 'trusted owner Drop wakes main even with hostile title/note: ' + json(factA))
  assert.equal(factA.text, expectedDropText(beforeA, dropResult), 'drop text is OWNER_TEXT.dropNotice with the stored hostile title as quoted data')
  assert.ok(factA.text.includes(L11.ownerDropText) && factA.text.includes(A), 'drop notice names task and owner action: ' + factA.text)
  assertNoForbiddenMarkers(factA, eventA, 'L11-4f owner title/note')
  const handoversA = w.handoversOf(markA, eventA.key)
  assert.equal(handoversA.length, 1, 'owner Drop wakes main once')
  assert.equal(handoversA[0].wake, true)
  // (ii) Main's tool close with hostile title/note and arguments claiming owner-drop must not produce a drop wake.
  const B = await w.add(FORGED_TITLE, { note: FORGED_NOTE })
  const workerB = 'session-fbtest-l11-forged-tool'
  await w.attach(B, workerB)
  const beforeB = w.task(B)
  const markB = w.mark()
  const forgedArgs = await w.update({
    id: B, status: STATUS.dropped,
    source: 'owner-drop', closeSource: 'owner-drop', drop: true, wake: true, instruction: true, approval: true,
  })
  await w.tick()
  const factsB = w.factsSince(markB)
  const eventsB = w.eventsSince(markB)
  if (forgedArgs?.ok === true) {
    assert.equal(w.task(B).status, STATUS.dropped, 'if unknown source-claiming arguments are ignored the task closes normally')
    for (const fact of factsB) assert.notEqual(fact.wake, true, 'any close fact from forged-argument tool close is non-waking: ' + json(fact))
    for (const event of eventsB) assert.notEqual(event.wake, true, 'any event from forged-argument tool close is non-waking: ' + json(event))
  } else {
    assert.equal(forgedArgs?.ok, false, 'or source-claiming arguments are refused: ' + json(forgedArgs))
    assert.notEqual(w.task(B).status, STATUS.dropped, 'a refused forged-argument close leaves the task open')
    assert.deepEqual(factsB, [], 'a refused forged-argument close publishes no fact')
    assert.deepEqual(eventsB, [], 'a refused forged-argument close queues no event')
  }
  assertNoDropSuccessFact(w, markB, 'L11-4f tool args', { text: expectedDropText(beforeB, dropResult) })
  assert.deepEqual(w.handedSince(markB).filter((batch) => batch.wake === true), [], 'forged-argument tool close triggers main zero times')
  assert.deepEqual(w.pendingWaking(), [], 'forged-argument tool close leaves no pending waking notification')
})

/** The project deletion notice names the deleted project path; helper keeps its quoted JSON spelling explicit. */
function taskLabel(title) { return JSON.stringify(title) }
