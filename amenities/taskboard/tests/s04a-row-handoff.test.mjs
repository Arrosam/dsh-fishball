/**
 * S04a taskboard row tests: taskboard_add passes the host-stable requestId (tools.js hostRequestId) into the
 * board's add, and the row runs the handoff journal's recovery when it attaches on a cold start.
 * Final review of 1.4.0, Medium 5 (S04a-ROW-4..): a model server may repeat its call ids, so the identity of a call DSH logged
 * is its place in the session log; a call DSH logged nothing for keeps the id alone, as above.
 * Level: the real row (index.js apply) over a fake Cordis context and core boundary double (./s04a/row-world.mjs)
 * with the board's real store and tools. Written from the requirement and the lead's planned public contract only.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { S04A, cutBatch, expectedBrief, handoffOf, item, json } from './s04a/world.mjs'
import { boardDomain, logCall, mountRow, rowCore } from './s04a/row-world.mjs'

const BUDGET = Object.freeze({ untilMs: 5_000, pollMs: 10 })
const R = Object.freeze({ root: 'fbtest-s04a-root', other: 'fbtest-s04a-root-other', call: 'fbtest-s04a-call' })
const positionsOf = (record) => record.items.map((entry) => entry.position)
const idOf = (result) => result.created.map((entry) => entry.id)

test('S04a-ROW-1 taskboard_add keys the handoff request by exec.callId (preferred), falling back to exec.rootCallId: same callId replays the original cards, a new callId creates a new batch even under the same root', async (t) => {
  const domain = boardDomain()
  const core = rowCore()
  core.setPlan(() => ({ admitted: true, briefAdmitted: true }))
  const mounted = await mountRow(t, domain, core, { taskSessions: true })
  const args = { tasks: [item('row request id').task] }
  const first = await mounted.tool('taskboard_add', args, { callId: 'call-1', rootCallId: R.root })
  assert.equal(first.ok, true, 'first add ok: ' + json(first))
  const doc = domain.doc
  assert.equal(doc.tasks.length, 1, 'one card')
  assert.equal(doc.handoffs.length, 1, 'one handoff record')
  const firstRecord = handoffOf(doc, 'call-1')
  assert.ok(firstRecord, 'the journal names the call\'s own callId as requestId, not rootCallId')
  assert.equal(handoffOf(doc, R.root), undefined, 'rootCallId is not the request id when callId exists')
  assert.equal(firstRecord.items[0].state, S04A.state.admitted, 'first brief admitted')
  assert.deepEqual(first.created[0].handoff, { ok: true, taskSessionId: firstRecord.items[0].sessionId }, 'handoff')
  // Same callId with another rootCallId replays the same request (callId is the call's own identity).
  const replay = await mounted.tool('taskboard_add', args, { callId: 'call-1', rootCallId: R.other })
  assert.equal(replay.ok, true, 'replay ok: ' + json(replay))
  assert.deepEqual(idOf(replay), idOf(first), 'same original card')
  assert.deepEqual(replay.created[0].handoff, first.created[0].handoff, 'same handoff')
  assert.equal(domain.doc.tasks.length, 1, 'no new card on replay')
  assert.equal(domain.doc.handoffs.length, 1, 'no new journal record on replay')
  assert.equal(core.ensureCalls.length, 1, 'no second core handoff on replay')
  assert.equal(core.reserveCalls.length, 1, 'no second reservation on replay')
  // A new callId creates a new batch for the same content, even under the same rootCallId.
  const other = await mounted.tool('taskboard_add', args, { callId: 'call-2', rootCallId: R.root })
  assert.equal(other.ok, true, 'new callId ok: ' + json(other))
  assert.notDeepEqual(idOf(other), idOf(first), 'a new card id')
  assert.equal(domain.doc.tasks.length, 2, 'two cards')
  assert.ok(handoffOf(domain.doc, 'call-2'), 'a record for the new callId')
  assert.equal(core.ensureCalls.length, 2, 'two handoffs')
  assert.equal(core.reserveCalls.length, 2, 'two reservations')
  // Without callId, rootCallId is the stable request id.
  const byRoot = await mounted.tool('taskboard_add', args, { callId: null, rootCallId: R.call })
  assert.equal(byRoot.ok, true, 'rootCallId fallback ok: ' + json(byRoot))
  const rootRecord = handoffOf(domain.doc, R.call)
  assert.ok(rootRecord, 'the journal names rootCallId when no callId exists')
  const rootReplay = await mounted.tool('taskboard_add', args, { callId: null, rootCallId: R.call })
  assert.deepEqual(idOf(rootReplay), idOf(byRoot), 'same rootCallId replays the original card')
  assert.equal(domain.doc.tasks.length, 3, 'no new card on rootCallId replay')
  assert.equal(core.ensureCalls.length, 3, 'no new handoff on rootCallId replay')
  // callId takes precedence over rootCallId when both exist: a new callId under the same root is a new batch.
  const callWins = await mounted.tool('taskboard_add', args, { callId: 'call-9', rootCallId: R.call })
  assert.equal(callWins.ok, true, 'callId precedence ok: ' + json(callWins))
  assert.ok(handoffOf(domain.doc, 'call-9'), 'the journal names callId, not rootCallId')
  assert.equal(handoffOf(domain.doc, R.call)?.created[0]?.id, byRoot.created[0].id, 'the rootCallId record still names the earlier fallback batch')
  const callWinsReplay = await mounted.tool('taskboard_add', args, { callId: 'call-9', rootCallId: 'fbtest-s04a-root-other-2' })
  assert.deepEqual(idOf(callWinsReplay), idOf(callWins), 'same callId with another root replays')
  assert.equal(domain.doc.tasks.length, 4, 'four batches in all')
  assert.equal(core.ensureCalls.length, 4, 'four handoffs in all')
  for (const record of domain.doc.handoffs) assert.equal(record.items[0].state, S04A.state.admitted, 'each record admitted')
})

test('S04a-ROW-2 cold-start attach automatically recovers incomplete journal items (S04a-4): only the item with a gap is continued, the admitted item is untouched', async (t) => {
  const domain = boardDomain()
  const core1 = rowCore()
  core1.setPlan((request) => request.position === 0
    ? { admitted: true, briefAdmitted: true }
    : { wait: new Promise(() => {}) })
  const first = await mountRow(t, domain, core1, { taskSessions: true })
  const callArgs = { tasks: [item('row recover a').task, item('row recover b').task] }
  await cutBatch(() => domain.doc, R.root, () => first.tool('taskboard_add', callArgs, { callId: R.root, rootCallId: R.other }), [S04A.state.admitted, S04A.state.reserved])
  const recordBefore = handoffOf(domain.doc, R.root)
  assert.deepEqual(recordBefore.items.map((entry) => entry.state), [S04A.state.admitted, S04A.state.reserved], 'precondition: partial progress')
  const cardsBefore = domain.doc.tasks.map((task) => ({ id: task.id, title: task.title, project_id: task.project_id }))
  const tasksBefore = JSON.parse(json(domain.doc.tasks))
  first.dispose()
  // The host starts again: a new core process and a new board row over the same stored document.
  const core2 = rowCore()
  core2.setPlan((request) => {
    if (request.taskId === recordBefore.items[0].taskId) throw new Error('fbtest: attach recovery continued the admitted item')
    return { admitted: true, briefAdmitted: true }
  })
  const second = await mountRow(t, domain, core2, { taskSessions: true })
  const settled = await until(() => {
    const record = handoffOf(domain.doc, R.root)
    return record && record.items.every((entry) => entry.state === S04A.state.admitted) ? record : null
  }, BUDGET.untilMs, BUDGET.pollMs)
  assert.ok(settled, 'attach recovery completed the journal without another taskboard_add; warnings: ' + json(second.warnings))
  assert.equal(core2.reserveCalls.length, 0, 'recovery reserves no new Session')
  assert.equal(core2.ensureCalls.length, 1, 'only the incomplete item is continued')
  const call = core2.ensureCalls[0]
  assert.equal(call.request.taskId, recordBefore.items[1].taskId, 'the incomplete item B')
  assert.equal(call.request.sessionId, recordBefore.items[1].sessionId, 'B\'s original reserved Session')
  assert.equal(call.request.requestId, R.root, 'original requestId')
  assert.equal(call.request.position, recordBefore.items[1].position, 'B\'s position')
  assert.deepEqual(call.request.brief, expectedBrief(tasksBefore.find((task) => task.id === recordBefore.items[1].taskId)), 'B\'s own brief')
  assert.equal(core2.binds.filter((bind) => bind.taskId === recordBefore.items[1].taskId).length, 1, 'B bound once on recovery')
  assert.equal(core2.binds.filter((bind) => bind.taskId === recordBefore.items[0].taskId).length, 0, 'A was not bound again')
  const doc = domain.doc
  assert.equal(doc.tasks.length, 2, 'no new card on recovery')
  assert.deepEqual(doc.tasks.map((task) => ({ id: task.id, title: task.title, project_id: task.project_id })), cardsBefore, 'original cards unchanged')
  assert.equal(doc.handoffs.length, 1, 'one journal record')
  assert.equal(doc.handoffs[0].requestId, R.root, 'same record')
  const recordAfter = handoffOf(doc, R.root)
  assert.equal(recordAfter.items[0].admittedAt, recordBefore.items[0].admittedAt, 'A admittedAt untouched')
  assert.equal(Object.hasOwn(recordAfter.items[1], 'lastError'), false, 'B failure cleared')
  assert.deepEqual(doc.tasks.map((task) => task.taskSessionId).sort(), recordBefore.items.map((entry) => entry.sessionId).sort(), 'each card has its own one binding')
  const replayed = await second.tool('taskboard_add', callArgs, { callId: R.root, rootCallId: R.other })
  assert.deepEqual(idOf(replayed), cardsBefore.map((card) => card.id), 'retrying the original request after recovery returns the original cards')
  assert.equal(core2.ensureCalls.length, 1, 'nothing handed off again')
})

test('S04a-ROW-3 cold-start attach recovers a batch stopped after its cards were persisted (reserved, no bind yet), reusing every original reserved Session and brief once', async (t) => {
  const domain = boardDomain()
  const core1 = rowCore()
  const never = new Promise(() => {})
  core1.setPlan(() => ({ wait: never, admitted: false }))
  const first = await mountRow(t, domain, core1, { taskSessions: true })
  const callArgs = { tasks: [item('row cold a').task, item('row cold b').task] }
  const pending = first.tool('taskboard_add', callArgs, { callId: R.root, rootCallId: R.other })
  pending.catch(() => {})
  const held = await until(() => {
    const record = handoffOf(domain.doc, R.root)
    return record && core1.ensureCalls.length === 2 ? record : null
  }, BUDGET.untilMs, BUDGET.pollMs)
  assert.ok(held, 'precondition: cards and reserved handoff record persisted; both ensures started')
  assert.deepEqual(held.items.map((entry) => entry.state), [S04A.state.reserved, S04A.state.reserved], 'precondition: no item bound yet')
  const cardsBefore = domain.doc.tasks.map((task) => ({ id: task.id, title: task.title, project_id: task.project_id }))
  first.dispose()
  const core2 = rowCore()
  core2.setPlan(() => ({ admitted: true, briefAdmitted: true }))
  const second = await mountRow(t, domain, core2, { taskSessions: true })
  const settled = await until(() => {
    const record = handoffOf(domain.doc, R.root)
    return record && record.items.every((entry) => entry.state === S04A.state.admitted) ? record : null
  }, BUDGET.untilMs, BUDGET.pollMs)
  assert.ok(settled, 'attach recovery resumed the stopped batch; warnings: ' + json(second.warnings))
  assert.equal(core2.reserveCalls.length, 0, 'the original reserved Sessions are reused, none reserved again')
  assert.equal(core2.ensureCalls.length, 2, 'one ensure per item, no duplicates')
  for (const entry of held.items) {
    const calls = core2.ensureCallsFor(entry.taskId)
    assert.equal(calls.length, 1, entry.taskId + ': one recovery ensure')
    assert.equal(calls[0].request.taskId, entry.taskId, entry.taskId + ': recovery taskId')
    assert.equal(calls[0].request.sessionId, entry.sessionId, entry.taskId + ': recovery sessionId')
    assert.equal(calls[0].request.requestId, R.root, entry.taskId + ': recovery requestId')
    assert.equal(calls[0].request.position, entry.position, entry.taskId + ': recovery position')
    assert.deepEqual(calls[0].request.brief, entry.brief, entry.taskId + ': recovery brief')
    assert.equal(core2.binds.filter((bind) => bind.taskId === entry.taskId).length, 1, entry.taskId + ': one bind')
    assert.equal(domain.doc.tasks.find((task) => task.id === entry.taskId).taskSessionId, entry.sessionId, entry.taskId + ': one binding to its original Session')
  }
  assert.equal(domain.doc.tasks.length, 2, 'no new card')
  assert.deepEqual(domain.doc.tasks.map((task) => ({ id: task.id, title: task.title, project_id: task.project_id })), cardsBefore, 'original cards')
  assert.equal(domain.doc.handoffs.length, 1, 'one record')
  assert.equal(core2.ensureCalls.length, 2, 'one brief request per item in the journal')
})

/** A mounted row whose handoffs are all admitted. */
async function admittingRow(t, domain) {
  const core = rowCore()
  core.setPlan(() => ({ admitted: true, briefAdmitted: true }))
  return mountRow(t, domain, core, { taskSessions: true })
}
/** [calls, the first call's ids, the second's, whether the model asked again (a second log entry), cards in all]. */
const LOGGED = Object.freeze([
  ['the server repeats its id in a later call', { callId: 'call_0' }, { callId: 'call_0' }, true, 2],
  ['the same logged call runs again', { callId: 'call_0' }, { callId: 'call_0' }, false, 1],
  ['two programs with the same repeated id, their first nested calls', { callId: 'call_0:ptc:1', rootCallId: 'call_0' }, { callId: 'call_0:ptc:1', rootCallId: 'call_0' }, true, 2],
  ['two nested calls of one program', { callId: 'call_0:ptc:1', rootCallId: 'call_0' }, { callId: 'call_0:ptc:2', rootCallId: 'call_0' }, false, 2],
])
for (const [label, one, two, askedAgain, cards] of LOGGED) {
  for (const restarted of [false, true]) {
    test('S04a-ROW-4 ' + label + (restarted ? ', the host restarted in between' : '') + ': ' + cards + ' card(s) in all', async (t) => {
      const domain = boardDomain()
      const args = ['first', 'second'].map((name) => ({ tasks: [item('row logged ' + name).task] }))
      let mounted = await admittingRow(t, domain)
      logCall(domain, one.rootCallId ?? one.callId)
      const first = await mounted.tool('taskboard_add', args[0], one)
      if (restarted) { mounted.dispose(); mounted = await admittingRow(t, domain) }
      if (askedAgain) logCall(domain, two.rootCallId ?? two.callId)
      const second = await mounted.tool('taskboard_add', args[cards - 1], two)
      assert.deepEqual([first.ok, second.ok], [true, true], json([first, second]))
      assert.equal(domain.doc.tasks.length, cards)
      assert.equal(new Set([...idOf(first), ...idOf(second)]).size, cards, 'the second answer names ' + (cards === 1 ? 'the first card' : 'its own card'))
      assert.equal(second.created[0].title, args[cards - 1].tasks[0].title)
    })
  }
}
