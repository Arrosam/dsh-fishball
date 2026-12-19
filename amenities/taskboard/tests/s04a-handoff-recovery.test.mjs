/**
 * S04a (防止建卡中断丢失交接 / an interrupted card creation must not lose its handoff), the task board's half:
 * request-id replay, the durable handoff journal, bind/queued/admitted transitions and cold-start recovery.
 * Written from the split task's requirement and the lead's planned public contract only; src/ is a black box.
 *
 * Requirement facts restated:
 * - taskboard_add hands the host-stable requestId (exec.rootCallId ?? exec.callId) to service.add(args, ownerWords,
 *   {requestId}). Replaying add with the same requestId answers the original created cards and only continues
 *   incomplete items; a new or absent requestId creates a new batch (never dedupes by title or body).
 * - The board document keeps `handoffs`: records {requestId, at, project, created:[{id,title,project_id}], items:[
 *   {position, taskId, sessionId, messageId, brief, state:'reserved'|'bound'|'queued'|'admitted', createdAt,
 *   boundAt?, queuedAt?, admittedAt?, lastError?}]}. The batch commit writes the cards and the record with reserved
 *   items; bindTaskSession writes the card binding and the item's `bound` state in the same board write.
 * - Core's taskSessions.reserve({requestId, position}) answers deterministically the Session id to reserve;
 *   ensure({taskId, sessionId, requestId, position, brief}) answers {sessionId, admitted, state}.
 * - A queued item settles to `admitted` when core reports the brief admitted through the held board port's
 *   briefAdmitted({taskId, sessionId, messageId}) -> {ok:true, settled:boolean}; a mismatch settles nothing.
 * - service.recoverHandoffs() retries incomplete journal items; the board row also runs it on attach.
 * - S04a-1: stop right after card creation persisted, cold-start retry of the original request reuses the original
 *   cards, with one binding and one brief per item. S04a-3: brief landed in session history but its receipt did not
 *   persist; retrying twice adds no second brief and leaves no stray running session. S04a-4: in one batch at
 *   different progress, recovery fills only each item's own gap.
 *
 * Level: service over the board's REAL store and service (./s04a/world.mjs), with core's taskSessions as a scripted
 * boundary double for orchestration only. Techniques: state transitions (reserved -> bound -> queued -> admitted,
 * failures), decision tables (same/new/absent requestId; matching/mismatched brief admission evidence), BVA around
 * one and two items in a batch, and cold start (a fresh store/service over the persisted document).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { S04A, expectedBrief, fakeCore, handoffOf, item, json, memoryDomain, openBoard, reservedSessionId } from './s04a/world.mjs'

const BUDGET = Object.freeze({ untilMs: 5_000, pollMs: 10 })
const R = Object.freeze({ one: 'fbtest-s04a-request-one', two: 'fbtest-s04a-request-two', three: 'fbtest-s04a-request-three' })
const briefOf = (core, taskId) => core.ensureCalls.find((call) => call.request.taskId === taskId)?.request.brief
const boundOf = (doc, taskId) => doc.tasks.find((task) => task.id === taskId)?.taskSessionId ?? null
const keysOf = (value) => Object.keys(value).sort()
const allowedItem = new Set(['position', 'taskId', 'sessionId', 'messageId', 'brief', 'state', 'createdAt', 'boundAt', 'queuedAt', 'admittedAt', 'lastError'])

/** Every journal item carries only the contract's fields, the required ones, and belongs to its created card. */
function assertRecordShape(record, created, reserveOf, where) {
  assert.equal(record.requestId, reserveOf.requestId, where + ': requestId')
  assert.equal(typeof record.at, 'number', where + ': at')
  assert.equal(record.project?.id ?? record.project, S04A.project, where + ': project')
  assert.deepEqual(record.created.map((entry) => ({ ...entry })), created, where + ': created is the batch cards')
  for (const entry of record.created) assert.deepEqual(keysOf(entry), ['id', 'project_id', 'title'], where + ': created entry keys')
  assert.equal(record.items.length, created.length, where + ': one item per created card')
  const positions = record.items.map((entry) => entry.position)
  assert.ok(positions.every((value) => Number.isSafeInteger(value) && value >= 0), where + ': positions are non-negative integers: ' + json(positions))
  assert.deepEqual(positions, created.map((_, index) => positions[0] + index), where + ': positions follow batch order')
  for (const [index, entry] of record.items.entries()) {
    assert.ok(keysOf(entry).every((key) => allowedItem.has(key)), where + ': item keys: ' + json(keysOf(entry)))
    assert.deepEqual(keysOf(entry).filter((key) => ['position', 'taskId', 'sessionId', 'messageId', 'brief', 'state', 'createdAt'].includes(key)).sort(), ['brief', 'createdAt', 'messageId', 'position', 'sessionId', 'state', 'taskId'], where + ': item required keys')
    assert.equal(entry.taskId, created[index].id, where + ': item taskId matches its card')
    assert.equal(entry.sessionId, reservedSessionId(reserveOf.requestId, entry.position), where + ': item sessionId is the reserved Session')
    assert.equal(entry.messageId, S04A.briefPrefix + entry.taskId, where + ': item messageId')
    assert.equal(typeof entry.createdAt, 'number', where + ': createdAt')
    assert.equal(typeof entry.brief, 'object', where + ': brief')
  }
}

test('S04a-JOURNAL-1 one batch commits its cards and a reserved handoff record before any handoff completes; ensure then queues each item with one binding and one brief', async (t) => {
  const domain = memoryDomain()
  const core = fakeCore()
  const gate = Promise.withResolvers()
  core.setPlan(() => ({ wait: gate.promise, admitted: false }))
  const w = await openBoard(t, domain, core, undefined, { taskSessions: true })
  const items = [item('journal one'), item('journal two')]
  const running = w.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  running.catch(() => {})
  const reserved = await until(() => {
    const record = handoffOf(w.doc(), R.one)
    return record && core.ensureCalls.length === 2 ? record : null
  }, BUDGET.untilMs, BUDGET.pollMs)
  assert.ok(reserved, 'the add commit persisted the handoff record and started both ensures while ensure was held')
  const docAtRest = w.doc()
  assert.equal(docAtRest.tasks.length, 2, 'both cards are persisted before any handoff completes')
  assert.equal(docAtRest.handoffs.length, 1, 'one handoff record for the batch')
  const created = docAtRest.tasks.map((task) => ({ id: task.id, title: task.title, project_id: task.project_id }))
  assertRecordShape(reserved, created, { requestId: R.one }, 'held batch')
  for (const entry of reserved.items) {
    assert.equal(entry.state, S04A.state.reserved, 'state before bind: ' + json(entry))
    assert.equal(Object.hasOwn(entry, 'boundAt'), false, 'no boundAt while reserved')
    assert.equal(Object.hasOwn(entry, 'queuedAt'), false, 'no queuedAt while reserved')
    assert.equal(Object.hasOwn(entry, 'admittedAt'), false, 'no admittedAt while reserved')
    assert.equal(boundOf(docAtRest, entry.taskId), null, 'no card binding while reserved')
  }
  assert.equal(core.reserveCalls.length, 2, 'reserve once per item')
  assert.deepEqual(core.reserveCalls.map((call) => call.request).sort((a, b) => a.position - b.position), reserved.items.map((entry) => ({ requestId: R.one, position: entry.position })), 'reserve receives the requestId and batch position')
  assert.equal(core.ensureCalls.length, 2, 'ensure once per item')
  for (const [index, entry] of reserved.items.entries()) {
    const call = core.ensureCalls.find((itemCall) => itemCall.request.taskId === entry.taskId)
    assert.ok(call, 'ensure for ' + entry.taskId)
    assert.equal(call.argCount, 1, 'ensure called with one request object')
    for (const key of ['taskId', 'sessionId', 'requestId', 'position', 'brief']) assert.equal(Object.hasOwn(call.request, key), true, 'ensure request has ' + key + ': ' + json(call.request))
    assert.equal(call.request.requestId, R.one, 'ensure requestId')
    assert.equal(call.request.sessionId, entry.sessionId, 'ensure uses the reserved sessionId')
    assert.equal(call.request.position, entry.position, 'ensure position')
    assert.deepEqual(call.request.brief, expectedBrief(docAtRest.tasks[index]), 'ensure brief is the stored card brief')
  }
  gate.resolve()
  const result = await running
  assert.equal(result.ok, true, 'add succeeds: ' + json(result))
  assert.deepEqual(keysOf(result), ['created', 'ok', 'project', 'revision'], 'add response shape')
  assert.equal(result.revision, w.doc().revision, 'revision after binds')
  assert.deepEqual(result.created.map((entry) => ({ id: entry.id, title: entry.title, project_id: entry.project_id })), created, 'same created cards')
  for (const entry of result.created) {
    assert.deepEqual(keysOf(entry), ['handoff', 'id', 'project_id', 'title'], 'created entry keys')
    assert.deepEqual(entry.handoff, { ok: true, taskSessionId: reservedSessionId(R.one, reserved.items.find((it) => it.taskId === entry.id).position) }, 'handoff')
  }
  const done = w.doc()
  const record = handoffOf(done, R.one)
  for (const entry of record.items) {
    assert.equal(entry.state, S04A.state.queued, 'state after bind and queue: ' + json(entry))
    assert.equal(typeof entry.boundAt, 'number', 'boundAt recorded')
    assert.equal(typeof entry.queuedAt, 'number', 'queuedAt recorded')
    assert.ok(entry.boundAt >= entry.createdAt, 'boundAt not before createdAt')
    assert.ok(entry.queuedAt >= entry.boundAt, 'queuedAt not before boundAt')
    assert.equal(Object.hasOwn(entry, 'admittedAt'), false, 'not admitted yet')
    assert.equal(boundOf(done, entry.taskId), entry.sessionId, 'card bound to its reserved Session')
    assert.equal(core.binds.filter((bind) => bind.taskId === entry.taskId).length, 1, 'one bind call per item')
    assert.equal(core.ensureCallsFor(entry.taskId).length, 1, 'one ensure call per item')
  }
})

test('S04a-REPLAY-1 a cold start retrying the same requestId after everything admitted returns the original cards and calls core for nothing', async (t) => {
  const domain = memoryDomain()
  const core = fakeCore()
  core.setPlan(() => ({ admitted: true, briefAdmitted: true }))
  const w = await openBoard(t, domain, core, undefined, { taskSessions: true })
  const itemEntry = item('replay admitted')
  const first = await w.service.add({ tasks: [itemEntry.task] }, [], { requestId: R.one })
  assert.equal(first.ok, true, 'precondition: add: ' + json(first))
  const firstDoc = JSON.parse(json(w.doc()))
  const record = handoffOf(firstDoc, R.one)
  assert.equal(record.items[0].state, S04A.state.admitted, 'precondition: brief admission settled the journal')
  assert.equal(typeof record.items[0].admittedAt, 'number', 'admittedAt recorded')
  assert.ok(record.items[0].admittedAt >= (record.items[0].queuedAt ?? record.items[0].boundAt ?? record.items[0].createdAt), 'admittedAt not before the earlier transition')
  const reserves = core.reserveCalls.length
  const ensures = core.ensureCalls.length
  const core2 = fakeCore()
  core2.setPlan(() => { throw new Error('fbtest: an admitted item was handed off again') })
  const cold = await openBoard(t, domain, core2, undefined, { taskSessions: true })
  const retried = await cold.service.add({ tasks: [itemEntry.task] }, [], { requestId: R.one })
  assert.equal(retried.ok, true, 'retry ok: ' + json(retried))
  assert.deepEqual(retried.created, first.created, 'the original created cards and handoffs')
  assert.equal(core2.reserveCalls.length, 0, 'no new Session reserved')
  assert.equal(core2.ensureCalls.length, 0, 'core was not asked to continue a completed item')
  assert.equal(core.reserveCalls.length, reserves, 'the first core reserved nothing more')
  assert.equal(core.ensureCalls.length, ensures, 'the first core ensured nothing more')
  const after = cold.doc()
  assert.equal(after.tasks.length, 1, 'no new card')
  assert.equal(after.handoffs.length, 1, 'no new handoff record')
  assert.deepEqual(json(handoffOf(after, R.one)), json(record), 'the admitted record is unchanged')
  assert.equal(after.tasks[0].taskSessionId, record.items[0].sessionId, 'one binding')
  // Same requestId with different content still replays the original cards; content is never a dedupe key.
  const changed = await cold.service.add({ tasks: [item('replay changed').task] }, [], { requestId: R.one })
  assert.equal(changed.ok, true, 'replay with changed content: ' + json(changed))
  assert.deepEqual(changed.created, first.created, 'still the original cards')
  assert.equal(cold.doc().tasks.length, 1, 'changed content created no card')
  assert.equal(core2.ensureCalls.length, 0, 'still no core call')
})

test('S04a-1 crash right after the batch persisted: cold-start retry of the original request reuses the original cards, reserved sessions and briefs (one binding and one brief per item)', async (t) => {
  const domain = memoryDomain()
  const core1 = fakeCore()
  const never = new Promise(() => {})
  core1.setPlan(() => ({ wait: never, admitted: false }))
  const first = await openBoard(t, domain, core1, undefined, { taskSessions: true })
  const items = [item('crash add a'), item('crash add b')]
  const pending = first.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  pending.catch(() => {})
  const held = await until(() => {
    const record = handoffOf(first.doc(), R.one)
    return record && core1.ensureCalls.length === 2 ? record : null
  }, BUDGET.untilMs, BUDGET.pollMs)
  assert.ok(held, 'precondition: the batch was persisted and both ensures started before the stop')
  const before = JSON.parse(json(first.doc()))
  assert.deepEqual(before.handoffs[0].items.map((entry) => entry.state), [S04A.state.reserved, S04A.state.reserved], 'stopped before bind')
  const core2 = fakeCore()
  core2.setPlan(() => ({ admitted: true, briefAdmitted: true }))
  const cold = await openBoard(t, domain, core2, undefined, { taskSessions: true })
  const result = await cold.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(result.ok, true, 'retry ok: ' + json(result))
  assert.deepEqual(result.created.map((entry) => entry.id), before.tasks.map((task) => task.id), 'retry returns the original cards')
  assert.equal(cold.doc().tasks.length, 2, 'no new card')
  assert.equal(cold.doc().handoffs.length, 1, 'no second handoff record')
  assert.equal(core2.reserveCalls.length, 0, 'the original reserved sessionId is reused, not reserved again')
  assert.equal(core2.ensureCalls.length, 2, 'both incomplete items are continued')
  for (const itemEntry of before.handoffs[0].items) {
    const calls = core2.ensureCallsFor(itemEntry.taskId)
    assert.equal(calls.length, 1, itemEntry.taskId + ': one ensure attempt on recovery')
    assert.equal(calls[0].request.taskId, itemEntry.taskId, 'recovery ensure taskId')
    assert.equal(calls[0].request.sessionId, itemEntry.sessionId, 'recovery ensure reserved sessionId')
    assert.equal(calls[0].request.requestId, R.one, 'recovery ensure requestId')
    assert.equal(calls[0].request.position, itemEntry.position, 'recovery ensure position')
    assert.deepEqual(calls[0].request.brief, itemEntry.brief, 'recovery ensure brief')
    assert.equal(core2.binds.filter((bind) => bind.taskId === itemEntry.taskId).length, 1, itemEntry.taskId + ': one bind')
    assert.equal(cold.doc().tasks.find((task) => task.id === itemEntry.taskId).taskSessionId, itemEntry.sessionId, itemEntry.taskId + ': one binding to its original Session')
    const after = handoffOf(cold.doc(), R.one).items.find((entry) => entry.taskId === itemEntry.taskId)
    assert.equal(after.state, S04A.state.admitted, itemEntry.taskId + ': settled admitted')
    assert.equal(after.sessionId, itemEntry.sessionId, itemEntry.taskId + ': same reserved Session')
    assert.deepEqual(after.brief, itemEntry.brief, itemEntry.taskId + ': same brief')
    assert.equal(Object.hasOwn(after, 'lastError'), false, itemEntry.taskId + ': failure cleared after recovery')
  }
  assert.equal(core2.ensureCalls.length, 2, 'one brief request per item, no duplicates')
  assert.equal(core2.binds.length, 2, 'one binding per item, no duplicates')
})

test('S04a-REPLAY-2 absent or different requestIds always create new batches for identical content (no title/body dedupe)', async (t) => {
  const domain = memoryDomain()
  const core = fakeCore()
  core.setPlan(() => ({ admitted: true, briefAdmitted: true }))
  const w = await openBoard(t, domain, core, undefined, { taskSessions: true })
  const args = { tasks: [item('same content').task] }
  const a = await w.service.add(args, [], { requestId: R.one })
  const b = await w.service.add(args, [], { requestId: R.two })
  const c = await w.service.add(args, [])
  const d = await w.service.add(args, [])
  for (const [label, out] of [['request one', a], ['request two', b], ['absent one', c], ['absent two', d]]) assert.equal(out.ok, true, label + ': ' + json(out))
  const ids = [a, b, c, d].map((out) => out.created[0].id)
  assert.equal(new Set(ids).size, 4, 'four distinct cards for identical content: ' + json(ids))
  assert.equal(w.doc().tasks.length, 4, 'four stored cards')
  assert.equal(w.doc().handoffs.length, 4, 'four handoff records')
  assert.ok(handoffOf(w.doc(), R.one), 'record for request one')
  assert.ok(handoffOf(w.doc(), R.two), 'record for request two')
  assert.equal(core.reserveCalls.length, 4, 'each new batch reserves its own Sessions')
  assert.equal(core.ensureCalls.length, 4, 'each new batch hands its cards off')
  assert.equal(new Set(core.reserveCalls.map((call, index) => call.request.position)).size <= 2, true, 'positions are batch-relative')
  // Only the same requestId replays the original cards.
  const again = await w.service.add(args, [], { requestId: R.two })
  assert.deepEqual(again.created, b.created, 'same requestId two replays its original card')
  assert.equal(w.doc().tasks.length, 4, 'replay created no card')
  assert.equal(core.ensureCalls.length, 4, 'replay handed nothing off again')
})

test('S04a-BIND-1 bindTaskSession writes the card binding and the journal item bound in the same board write, and a repeated pair is a no-op', async (t) => {
  const domain = memoryDomain()
  const core = fakeCore()
  core.setPlan(() => ({ bind: false, reject: { code: 'fbtest-s04a-down' } }))
  const w = await openBoard(t, domain, core, undefined, { taskSessions: true })
  const result = await w.service.add({ tasks: [item('bind write').task] }, [], { requestId: R.one })
  assert.equal(result.ok, true, 'card created despite failed handoff: ' + json(result))
  assert.deepEqual(result.created[0].handoff, { ok: false, code: 'fbtest-s04a-down' }, 'handoff carries the refusal code')
  const before = JSON.parse(json(w.doc()))
  const entry = before.handoffs[0].items[0]
  assert.equal(entry.state, S04A.state.reserved, 'precondition: reserved')
  assert.equal(before.tasks[0].taskSessionId ?? null, null, 'precondition: unbound card')
  const commits = []
  const stop = w.store.onChange((after) => commits.push(JSON.parse(json(after))))
  try {
    const bound = await w.service.taskPort.bindTaskSession({ taskId: entry.taskId, taskSessionId: entry.sessionId })
    assert.equal(bound?.ok, true, 'bind ok: ' + json(bound))
    assert.equal(commits.length, 1, 'one board write for the bind')
    assert.equal(bound.revision, w.doc().revision, 'answer names the committed revision')
    const after = commits[0]
    assert.equal(after.tasks[0].taskSessionId, entry.sessionId, 'the card binding is in that write')
    const itemAfter = handoffOf(after, R.one).items[0]
    assert.equal(itemAfter.state, S04A.state.bound, 'the journal bound state is in the same write')
    assert.equal(typeof itemAfter.boundAt, 'number', 'boundAt recorded')
    assert.ok(itemAfter.boundAt >= itemAfter.createdAt, 'boundAt not before createdAt')
    const snapshot = JSON.parse(json(w.doc()))
    const again = await w.service.taskPort.bindTaskSession({ taskId: entry.taskId, taskSessionId: entry.sessionId })
    assert.equal(again?.ok, true, 'same pair again ok: ' + json(again))
    assert.equal(commits.length, 1, 'the idempotent repeat wrote nothing')
    assert.deepEqual(w.doc(), snapshot, 'the board is unchanged by the repeat')
  } finally { stop() }
})

test('S04a-ADMIT-1 briefAdmitted with the exact credentials settles a queued item to admitted; mismatched evidence settles nothing; a repeat changes nothing', async (t) => {
  const domain = memoryDomain()
  const core = fakeCore()
  core.setPlan(() => ({ admitted: false }))
  const w = await openBoard(t, domain, core, undefined, { taskSessions: true })
  const result = await w.service.add({ tasks: [item('admit a').task, item('admit b').task] }, [], { requestId: R.one })
  assert.equal(result.ok, true, 'precondition: add: ' + json(result))
  const record = handoffOf(w.doc(), R.one)
  const [a, b] = record.items
  assert.deepEqual(record.items.map((entry) => entry.state), [S04A.state.queued, S04A.state.queued], 'precondition: both queued')
  const wrong = [
    { label: 'another session', args: { taskId: b.taskId, sessionId: 'session-fbtest-s04a-wrong', messageId: b.messageId } },
    { label: 'another message id', args: { taskId: b.taskId, sessionId: b.sessionId, messageId: S04A.briefPrefix + 'wrong' } },
    { label: 'another task', args: { taskId: 't_fbtest_s04a_unknown', sessionId: b.sessionId, messageId: b.messageId } },
  ]
  for (const { label, args } of wrong) {
    const out = await w.service.taskPort.briefAdmitted(args)
    assert.equal(out?.ok, true, label + ': ok: ' + json(out))
    assert.equal(typeof out.settled, 'boolean', label + ': settled boolean')
    assert.equal(out.settled, false, label + ': mismatched evidence settles nothing')
    assert.equal(handoffOf(w.doc(), R.one).items[1].state, S04A.state.queued, label + ': still queued')
  }
  const settledB = await w.service.taskPort.briefAdmitted({ taskId: b.taskId, sessionId: b.sessionId, messageId: b.messageId })
  assert.equal(settledB?.ok, true, 'valid admission ok: ' + json(settledB))
  assert.equal(typeof settledB.settled, 'boolean', 'settled boolean')
  let doc = w.doc()
  assert.equal(handoffOf(doc, R.one).items[1].state, S04A.state.admitted, 'B admitted')
  assert.equal(typeof handoffOf(doc, R.one).items[1].admittedAt, 'number', 'B admittedAt')
  assert.ok(handoffOf(doc, R.one).items[1].admittedAt >= b.queuedAt, 'B admittedAt not before queuedAt')
  assert.equal(handoffOf(doc, R.one).items[0].state, S04A.state.queued, 'A untouched by B\'s report')
  const snapshot = JSON.parse(json(doc))
  const repeat = await w.service.taskPort.briefAdmitted({ taskId: b.taskId, sessionId: b.sessionId, messageId: b.messageId })
  assert.equal(repeat?.ok, true, 'repeat ok: ' + json(repeat))
  assert.equal(typeof repeat.settled, 'boolean', 'repeat settled boolean')
  assert.deepEqual(w.doc(), snapshot, 'the repeat changed nothing')
  const settledA = await w.service.taskPort.briefAdmitted({ taskId: a.taskId, sessionId: a.sessionId, messageId: a.messageId })
  assert.equal(settledA?.ok, true, 'A admission ok: ' + json(settledA))
  doc = w.doc()
  assert.equal(handoffOf(doc, R.one).items[0].state, S04A.state.admitted, 'A admitted')
  assert.equal(boundOf(doc, a.taskId), a.sessionId, 'binding unchanged')
})

test('S04a-ADMIT-2 core reporting the brief admitted through the board port during ensure settles the item to admitted', async (t) => {
  const domain = memoryDomain()
  const core = fakeCore()
  core.setPlan(() => ({ admitted: true, briefAdmitted: true }))
  const w = await openBoard(t, domain, core, undefined, { taskSessions: true })
  const result = await w.service.add({ tasks: [item('admit during').task] }, [], { requestId: R.one })
  assert.equal(result.ok, true, 'add ok: ' + json(result))
  const call = core.ensureCalls[0]
  assert.equal(call.briefAdmitted?.ok, true, 'core got an ok from the port: ' + json(call.briefAdmitted))
  assert.equal(call.briefAdmitted?.settled, true, 'core got settled from the port: ' + json(call.briefAdmitted))
  const entry = handoffOf(w.doc(), R.one).items[0]
  assert.equal(entry.state, S04A.state.admitted, 'journal admitted')
  assert.equal(typeof entry.admittedAt, 'number', 'admittedAt')
  assert.ok(entry.admittedAt >= (entry.queuedAt ?? entry.boundAt ?? entry.createdAt), 'admittedAt not before the earlier transition')
})

test('S04a-4 partial progress in one batch: after a stop only the incomplete item is continued with its own reserved Session and brief; the admitted item and its card are untouched', async (t) => {
  const domain = memoryDomain()
  const core1 = fakeCore()
  core1.setPlan((request) => request.position === 0
    ? { admitted: true, briefAdmitted: true }
    : { bind: false, reject: { code: 'fbtest-s04a-down' } })
  const first = await openBoard(t, domain, core1, undefined, { taskSessions: true })
  const items = [item('partial a'), item('partial b')]
  const added = await first.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(added.ok, true, 'precondition: add: ' + json(added))
  const [cardA, cardB] = added.created
  assert.equal(cardA.handoff.ok, true, 'precondition: A handed off: ' + json(cardA.handoff))
  assert.deepEqual(cardB.handoff, { ok: false, code: 'fbtest-s04a-down' }, 'precondition: B failed')
  const before = JSON.parse(json(first.doc()))
  const recordBefore = handoffOf(before, R.one)
  assert.deepEqual(recordBefore.items.map((entry) => entry.state), [S04A.state.admitted, S04A.state.reserved], 'precondition: different progress')
  assert.equal(recordBefore.items[1].lastError, 'fbtest-s04a-down', 'B remembers its failure')
  const admittedAtA = recordBefore.items[0].admittedAt
  const core2 = fakeCore()
  core2.setPlan((request) => {
    if (request.taskId === cardA.id) throw new Error('fbtest: admitted item A was continued again')
    return { admitted: true, briefAdmitted: true }
  })
  const cold = await openBoard(t, domain, core2, undefined, { taskSessions: true })
  const retried = await cold.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(retried.ok, true, 'retry ok: ' + json(retried))
  assert.deepEqual(retried.created.map((entry) => entry.id), [cardA.id, cardB.id], 'the original cards')
  assert.deepEqual(retried.created[0].handoff, cardA.handoff, 'A keeps its handoff')
  assert.deepEqual(retried.created[1].handoff, { ok: true, taskSessionId: recordBefore.items[1].sessionId }, 'B now hands off to its original reserved Session')
  assert.equal(core2.reserveCalls.length, 0, 'no new Session reserved for either item')
  assert.equal(core2.ensureCalls.length, 1, 'only the incomplete item is continued')
  const callB = core2.ensureCalls[0]
  assert.equal(callB.request.taskId, cardB.id, 'continued item is B')
  assert.equal(callB.request.sessionId, recordBefore.items[1].sessionId, 'B keeps its reserved Session')
  assert.equal(callB.request.position, recordBefore.items[1].position, 'B keeps its position')
  assert.equal(callB.request.requestId, R.one, 'same requestId')
  assert.deepEqual(callB.request.brief, expectedBrief(before.tasks.find((task) => task.id === cardB.id)), 'B gets only its own brief')
  assert.equal(core1.ensureCallsFor(cardB.id).length, 1, 'precondition: B was attempted once before the stop')
  assert.equal(core1.binds.filter((bind) => bind.taskId === cardB.id).length, 0, 'B had no bind before the stop')
  assert.equal(core2.binds.filter((bind) => bind.taskId === cardB.id).length, 1, 'B bound once on recovery')
  const after = cold.doc()
  assert.equal(after.tasks.length, 2, 'no new card')
  assert.equal(after.handoffs.length, 1, 'no second handoff record')
  const recordAfter = handoffOf(after, R.one)
  assert.equal(recordAfter.items[0].state, S04A.state.admitted, 'A stays admitted')
  assert.equal(recordAfter.items[0].admittedAt, admittedAtA, 'A admittedAt untouched')
  assert.equal(recordAfter.items[1].state, S04A.state.admitted, 'B admitted')
  assert.equal(Object.hasOwn(recordAfter.items[1], 'lastError'), false, 'B failure cleared')
  assert.equal(boundOf(after, cardA.id), recordBefore.items[0].sessionId, 'one binding for A')
  assert.equal(boundOf(after, cardB.id), recordBefore.items[1].sessionId, 'one binding for B')
  assert.deepEqual(after.tasks.map((task) => task.taskSessionId).sort(), [recordBefore.items[0].sessionId, recordBefore.items[1].sessionId].sort(), 'each card bound to its own Session')
})

test('S04a-4 two incomplete items at different progress: recovery attempts each item for its own gap only, never crossing sessions or briefs', async (t) => {
  const domain = memoryDomain()
  const core1 = fakeCore()
  core1.setPlan((request) => request.position === 0
    ? { admitted: false }
    : { reject: { code: 'fbtest-s04a-late', afterBind: true } })
  const first = await openBoard(t, domain, core1, undefined, { taskSessions: true })
  const items = [item('gap a'), item('gap b')]
  const added = await first.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(added.ok, true, 'precondition: add: ' + json(added))
  const before = JSON.parse(json(first.doc()))
  const recordBefore = handoffOf(before, R.one)
  assert.deepEqual(recordBefore.items.map((entry) => entry.state), [S04A.state.queued, S04A.state.bound], 'precondition: queued vs bound-and-failed')
  assert.equal(recordBefore.items[1].lastError, 'fbtest-s04a-late', 'B remembers the late failure')
  const core2 = fakeCore()
  core2.setPlan((request) => ({ admitted: true, briefAdmitted: request.position === 0 }))
  const cold = await openBoard(t, domain, core2, undefined, { taskSessions: true })
  const retried = await cold.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(retried.ok, true, 'retry ok: ' + json(retried))
  assert.deepEqual(retried.created, added.created.map((entry, index) => ({ ...entry, handoff: { ok: true, taskSessionId: recordBefore.items[index].sessionId } })), 'each card its original handoff')
  assert.equal(core2.reserveCalls.length, 0, 'no new reservation')
  assert.deepEqual(core2.ensureCalls.map((call) => call.request.taskId).sort(), recordBefore.items.map((entry) => entry.taskId).sort(), 'both incomplete items are continued, each once')
  for (const entry of recordBefore.items) {
    const calls = core2.ensureCallsFor(entry.taskId)
    assert.equal(calls.length, 1, entry.taskId + ': one recovery call')
    assert.equal(calls[0].request.sessionId, entry.sessionId, entry.taskId + ': its own reserved Session')
    assert.equal(calls[0].request.position, entry.position, entry.taskId + ': its own position')
    assert.deepEqual(calls[0].request.brief, entry.brief, entry.taskId + ': its own brief')
  }
  assert.notDeepEqual(core2.ensureCalls[0].request.brief, core2.ensureCalls[1].request.brief, 'the two briefs are each card\'s own')
  const after = cold.doc()
  assert.equal(after.tasks.length, 2, 'no extra card')
  const recordAfter = handoffOf(after, R.one)
  assert.deepEqual(recordAfter.items.map((entry) => entry.state), [S04A.state.admitted, S04A.state.admitted], 'both settled')
  assert.equal(core2.binds.filter((bind) => bind.taskId === recordBefore.items[1].taskId).length, 1, 'B bound once (not twice)')
  assert.equal(after.tasks.find((task) => task.id === recordBefore.items[0].taskId).taskSessionId, recordBefore.items[0].sessionId, 'A binding unchanged')
  assert.equal(after.tasks.find((task) => task.id === recordBefore.items[1].taskId).taskSessionId, recordBefore.items[1].sessionId, 'B binding kept')
})

test('S04a-RECOVER-1 service.recoverHandoffs() continues only incomplete journal items after a cold start; a later replay of the request adds nothing', async (t) => {
  const domain = memoryDomain()
  const core1 = fakeCore()
  core1.setPlan((request) => request.position === 0
    ? { admitted: true, briefAdmitted: true }
    : { bind: false, reject: { code: 'fbtest-s04a-down' } })
  const first = await openBoard(t, domain, core1, undefined, { taskSessions: true })
  const items = [item('recover a'), item('recover b')]
  const added = await first.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(added.ok, true, 'precondition: add: ' + json(added))
  const before = JSON.parse(json(first.doc()))
  const recordBefore = handoffOf(before, R.one)
  const core2 = fakeCore()
  core2.setPlan((request) => {
    if (request.taskId === recordBefore.items[0].taskId) throw new Error('fbtest: admitted item continued by recoverHandoffs')
    return { admitted: true, briefAdmitted: true }
  })
  const cold = await openBoard(t, domain, core2, undefined, { taskSessions: true })
  assert.equal(typeof cold.service.recoverHandoffs, 'function', 'the service exports recoverHandoffs()')
  await cold.service.recoverHandoffs()
  assert.equal(core2.reserveCalls.length, 0, 'recovery reserves nothing new')
  assert.equal(core2.ensureCalls.length, 1, 'recovery continues only the incomplete item')
  assert.equal(core2.ensureCalls[0].request.taskId, recordBefore.items[1].taskId, 'the incomplete item')
  assert.equal(core2.ensureCalls[0].request.sessionId, recordBefore.items[1].sessionId, 'with its reserved Session')
  assert.deepEqual(core2.ensureCalls[0].request.brief, recordBefore.items[1].brief, 'with its own brief')
  const after = cold.doc()
  assert.equal(after.tasks.length, 2, 'cards unchanged')
  assert.equal(after.handoffs.length, 1, 'one record')
  assert.equal(handoffOf(after, R.one).items[0].state, S04A.state.admitted, 'A admitted')
  assert.equal(handoffOf(after, R.one).items[0].admittedAt, recordBefore.items[0].admittedAt, 'A admittedAt unchanged')
  assert.equal(handoffOf(after, R.one).items[1].state, S04A.state.admitted, 'B recovered to admitted')
  const replayed = await cold.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(replayed.ok, true, 'later replays okay: ' + json(replayed))
  assert.deepEqual(replayed.created.map((entry) => entry.id), added.created.map((entry) => entry.id), 'original cards returned')
  assert.equal(core2.ensureCalls.length, 1, 'nothing more is handed off after recovery')
  assert.equal(core2.binds.length, 1, 'no extra bind')
})

test('S04a-3 brief landed in the session but its receipt was incomplete at stop: two retries after a cold start add no second brief, settle once and start no stray session', async (t) => {
  const domain = memoryDomain()
  const core1 = fakeCore()
  core1.setPlan(() => ({ admitted: false }))
  const first = await openBoard(t, domain, core1, undefined, { taskSessions: true })
  const items = [item('receipt a'), item('receipt b')]
  const added = await first.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(added.ok, true, 'precondition: add: ' + json(added))
  const before = JSON.parse(json(first.doc()))
  const recordBefore = handoffOf(before, R.one)
  assert.deepEqual(recordBefore.items.map((entry) => entry.state), [S04A.state.queued, S04A.state.queued], 'precondition: briefs queued, receipt never reported')
  const core2 = fakeCore()
  // First retry: core verifies the brief in session history and answers admitted (no new brief); second retry must not call core.
  let retry = 0
  core2.setPlan(() => { retry += 1; return { bind: false, admitted: true } })
  const cold = await openBoard(t, domain, core2, undefined, { taskSessions: true })
  const firstRetry = await cold.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(firstRetry.ok, true, 'first retry ok: ' + json(firstRetry))
  assert.deepEqual(firstRetry.created, added.created, 'first retry returns the original cards and handoffs')
  assert.equal(core2.ensureCalls.length, 2, 'first retry continues both incomplete items once each')
  assert.equal(core2.binds.length, 0, 'an item whose brief already landed is not bound again')
  const afterFirst = JSON.parse(json(cold.doc()))
  for (const entry of recordBefore.items) {
    const call = core2.ensureCallsFor(entry.taskId)[0]
    assert.equal(call.request.taskId, entry.taskId, entry.taskId + ': retry taskId')
    assert.equal(call.request.sessionId, entry.sessionId, entry.taskId + ': retry sessionId')
    assert.equal(call.request.requestId, R.one, entry.taskId + ': retry requestId')
    assert.equal(call.request.position, entry.position, entry.taskId + ': retry position')
    assert.deepEqual(call.request.brief, entry.brief, entry.taskId + ': retry brief')
    const itemAfter = handoffOf(afterFirst, R.one).items.find((itemEntry) => itemEntry.taskId === entry.taskId)
    assert.equal(itemAfter.state, S04A.state.admitted, entry.taskId + ': admitted after core verified the landed brief')
    assert.equal(typeof itemAfter.admittedAt, 'number', entry.taskId + ': admittedAt')
    assert.ok(itemAfter.admittedAt >= (itemAfter.queuedAt ?? itemAfter.boundAt ?? itemAfter.createdAt), entry.taskId + ': admittedAt not before the earlier transition')
  }
  assert.equal(afterFirst.tasks.length, 2, 'no new card')
  assert.equal(afterFirst.handoffs.length, 1, 'one handoff record')
  const secondRetry = await cold.service.add({ tasks: items.map((entry) => entry.task) }, [], { requestId: R.one })
  assert.equal(secondRetry.ok, true, 'second retry ok: ' + json(secondRetry))
  assert.deepEqual(secondRetry.created, added.created, 'second retry returns the original cards')
  assert.equal(core2.ensureCalls.length, 2, 'second retry calls core for nothing: no second brief')
  assert.equal(core2.reserveCalls.length, 0, 'no Session reserved for any retry')
  assert.deepEqual(cold.doc(), afterFirst, 'the second retry changed nothing (no extra admission, no stray record)')
  assert.equal(core2.binds.length, 0, 'still no extra bind')
})
