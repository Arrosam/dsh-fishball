/**
 * L10 / L02 regression: a standing owner instruction must not be lost or made obsolete by an append.
 *
 * Requirement facts restated:
 * - (1) An owner Send back instruction fact (owner:<reviewId>) is committed to task A's own lane but not yet
 *   admitted (A's lane is busy/stopped). Main appends X to A before that instruction is admitted. The owner
 *   instruction must remain live (current, not obsolete, same key, same rendered text quoting the owner's feedback)
 *   and must still be delivered to A alone together with the addition X, which is queued independently in commit
 *   order after it. The append must not wake/start main or B, and B's lane receives nothing.
 * - (2) The same invariant for an owner Reopen instruction carrying the owner's instruction on an in_progress/open
 *   card where an append is accepted while the instruction is not yet admitted. The instruction is delivered only
 *   to its own recipient (currently main under B04's owner-instruction routing; the test also accepts a task-lane
 *   routing if present), keeps its rendered content quoting the owner's instruction, and is not overwritten or
 *   made obsolete by the append; the addition X goes to A's lane independently, with no new main/B wake from the append.
 *
 * Input / observation / expected are marked on each row. Techniques: state transition (instruction committed ->
 * unadmitted -> append commits addition -> instruction and addition still current -> recipient turn admits both ->
 * replay admits none), EP (Send back instruction on A's lane vs Reopen instruction on its route), DT (append must
 * not replace the owner wake edge nor emit a generic follow-up). Level: task-lane world (the board row over a fake
 * core that keeps records per task/main lane, judges current/obsolete via the board's registered view, and hands
 * records to their Session only at that Session's turn end; archived close stand-in from L03). No product source of
 * the fix was read; harness only.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { ROUTE, SEND_BACK, STATUS } from './system/constants.mjs'
import { json } from './system/world.mjs'
import { laneWorld } from './task-lane/world.mjs'

/** Test data only. */
const DATA = Object.freeze({
  review: Object.freeze({ whatToReview: 'fbtest l10 regression what', howToVerify: 'fbtest l10 regression how' }),
  feedback: 'fbtest l10 owner feedback marker 补截图 X',
  instruction: 'fbtest l10 owner reopen instruction marker 继续验收',
  appendX: 'fbtest l10 appended X during standing instruction',
  title: (label) => 'fbtest l10 ' + label,
  key: Object.freeze({ addition: (id) => 'addition:' + id }),
})

/** The instruction record on its committed store: task lane record or main record, with current/obsolete judged. */
function liveRecord(w, record, label) {
  assert.ok(record, label + ': the owner instruction record exists')
  assert.equal(record.handed ?? null, null, label + ': the instruction is committed but not yet admitted: ' + json({ key: record.key, handed: record.handed }))
  assert.equal(w.core.view.isCurrent(record), true, label + ': the instruction remains live/current after the append: ' + json({ key: record.key }))
  assert.equal(w.core.view.isObsolete(record), false, label + ': the instruction must not be made obsolete by the append: ' + json({ key: record.key }))
}

/** The instruction's rendered content still carries the owner's own words (feedback or reopen instruction). */
function assertRendered(w, record, ownerText, label) {
  const text = w.present(record)
  assert.ok(String(text).includes(ownerText), label + ': rendered instruction content still includes the owner words: ' + text)
  return text
}

test('L10-REG-SENDBACK: a standing unadmitted Send back instruction stays live and is delivered to A with appended X', async (t) => {
  const w = await laneWorld(t)
  // INPUT: A and B each with their own task Session; A submits its final review and the owner sends it back with feedback.
  const a = await w.add('reg sendback A', { title: DATA.title('sendback A') })
  const b = await w.add('reg sendback B', { title: DATA.title('sendback B') })
  const sessionA = w.core.sessionOf(a)
  const sessionB = w.core.sessionOf(b)
  assert.ok(sessionA && sessionB, 'precondition: A and B have their own task Sessions')
  await w.ok('taskboard_update', { id: a, status: STATUS.awaitingReview, review: DATA.review })
  const reviewId = (await w.card(a)).review?.id
  assert.ok(reviewId, 'precondition: A has a pending final review')
  const mark = w.mark()
  const sent = await w.request('POST', SEND_BACK.route, { taskId: a, reviewId, feedback: DATA.feedback })
  assert.deepEqual([sent?.ok, sent?.task?.status], [true, STATUS.inProgress], 'precondition: owner Send back accepted: ' + json(sent))
  // OBSERVATION: committed to A's lane (task-addressed), not admitted yet (A's turn has not ended); not on main/B.
  const ownerKey = SEND_BACK.dedupeEnd(reviewId)
  const ownerRecords = w.since(mark).lane(a).filter((record) => String(record.key).endsWith(ownerKey))
  assert.equal(ownerRecords.length, 1, 'exactly one owner instruction fact on A lane: ' + json(w.since(mark).lane(a).map((r) => r.key)))
  const owner = ownerRecords[0]
  assert.deepEqual(owner.target, { kind: 'task', sessionId: sessionA }, 'the Send back instruction targets A\'s own Session: ' + json(owner.target))
  liveRecord(w, owner, 'after Send back')
  assertRendered(w, owner, DATA.feedback, 'after Send back')
  assert.deepEqual(w.since(mark).mainEvents, [], 'Send back of a bound task does not wake main')
  assert.deepEqual(w.since(mark).lane(b), [], 'B lane receives nothing from Send back')

  // INPUT: main appends X to A while the owner instruction is still unadmitted (A has not taken a turn yet).
  const markAppend = w.mark()
  const appended = await w.ok('taskboard_append', { id: a, text: DATA.appendX })
  assert.equal(appended?.task?.status, STATUS.inProgress, 'append on the returned in_progress card is accepted: ' + json(appended?.task?.status))
  assert.deepEqual(appended.task.additions?.map((x) => x.text), [DATA.appendX], 'the appended addition X is on the card')
  const additionKey = DATA.key.addition(appended.addition.id)
  // OBSERVATION: addition queued independently to A; owner instruction remains current/not obsolete/not overwritten.
  const appendDelta = w.since(markAppend)
  assert.deepEqual(appendDelta.mainEvents, [], 'the append emits no main wake/start')
  assert.deepEqual(appendDelta.lane(b), [], 'the append emits no B lane fact')
  const additionRecord = appendDelta.lane(a).find((record) => record.key === additionKey)
  assert.ok(additionRecord, 'the append queues its addition:<id> fact on A lane: ' + json(appendDelta.lane(a).map((r) => r.key)))
  assert.equal(additionRecord.handed ?? null, null, 'the addition is also not admitted while A is busy')
  assert.equal(w.core.view.isCurrent(additionRecord), true, 'the addition is current on the open in_progress card')
  assert.equal(w.present(additionRecord), DATA.appendX, 'the addition renders as its exact text alone')
  const ownerAfter = w.laneOf(a).find((record) => record.key === owner.key)
  liveRecord(w, ownerAfter, 'after append X')
  assert.equal(appendDelta.lane(a).some((record) => record.key === owner.key), false, 'append does not re-queue/replace the owner instruction')
  assert.equal(ownerAfter.key, owner.key, 'the owner instruction keeps its dedupe key/identity')
  assertRendered(w, ownerAfter, DATA.feedback, 'after append X')

  // ST: A's turn ends; only A admits both records once, instruction content intact, addition X alongside, in order.
  const fact = await w.taskTurn(a)
  const admitted = fact.admitted.map((item) => item.key)
  assert.equal(admitted.filter((key) => key === owner.key).length, 1, 'A admits the owner instruction exactly once: ' + json(fact.admitted))
  assert.equal(admitted.filter((key) => key === additionKey).length, 1, 'A admits addition X exactly once: ' + json(fact.admitted))
  assert.ok(admitted.indexOf(owner.key) < admitted.indexOf(additionKey), 'commit order: owner instruction then appended X: ' + json(fact.admitted))
  assert.equal(ownerAfter.handed, 'admitted', 'the owner instruction record is marked admitted')
  assert.equal(additionRecord.handed, 'admitted', 'the addition record is marked admitted')
  const next = await w.taskTurn(a)
  assert.deepEqual(next.admitted.filter((item) => [owner.key, additionKey].includes(item.key)), [], 'a second turn admits neither record again')
  const mainFact = await w.mainTurn()
  assert.deepEqual(mainFact.admitted.filter((item) => [owner.key, additionKey].includes(item.key)), [], 'main never receives A\'s owner instruction or addition')
  assert.deepEqual(w.since(mark).mainEvents, [], 'main never received a wake from Send back or append')
  assert.deepEqual(w.since(mark).lane(b), [], 'B lane receives nothing from Send back, append or A\'s turn end')
  assert.equal(w.core.sessionOf(b), sessionB, 'B Session untouched')
})

test('L10-REG-REOPEN: a standing unadmitted Reopen instruction stays live when X is appended to the reopened open card', async (t) => {
  const w = await laneWorld(t)
  // INPUT: A with its own task Session is closed done then reopened by the owner with an instruction; no admission yet.
  const a = await w.add('reg reopen A', { title: DATA.title('reopen A') })
  const b = await w.add('reg reopen B', { title: DATA.title('reopen B') })
  const sessionA = w.core.sessionOf(a)
  assert.ok(sessionA, 'precondition: A has its own task Session')
  await w.ok('taskboard_update', { id: a, status: STATUS.done })
  const closed = await w.card(a)
  const mark = w.mark()
  const reopened = await w.request('POST', ROUTE.reopen, { taskId: a, expectedVersion: closed.version, instruction: DATA.instruction })
  assert.deepEqual([reopened?.ok, reopened?.task?.status], [true, STATUS.inProgress], 'precondition: owner Reopen accepted: ' + json(reopened))
  // Locate the instruction record on whichever public recipient route committed it (B04: owner instructions keep
  // their lane; currently main for Reopen, task lane if routed there). Exactly one record carries it.
  const laneInstruction = w.since(mark).lane(a).filter((record) => w.present(record).includes(DATA.instruction))
  const mainInstructionEvents = w.since(mark).mainEvents.filter((event) => w.present(event).includes(DATA.instruction))
  assert.equal(laneInstruction.length + mainInstructionEvents.length, 1, 'exactly one Reopen instruction record is committed: ' + json({ lane: laneInstruction.map((r) => r.key), main: mainInstructionEvents.map((e) => e.key) }))
  const onTaskLane = laneInstruction.length === 1
  const instructionKey = onTaskLane ? laneInstruction[0].key : mainInstructionEvents[0].key
  const instructionRecord = onTaskLane
    ? laneInstruction[0]
    : w.core.main.records.find((record) => record.key === instructionKey)
  assert.ok(instructionRecord, 'the committed Reopen instruction record is readable')
  liveRecord(w, instructionRecord, 'after Reopen')
  assertRendered(w, instructionRecord, DATA.instruction, 'after Reopen')
  assert.deepEqual(w.since(mark).lane(b), [], 'B lane receives nothing from Reopen')

  // INPUT: main appends X to the reopened in_progress/open card while the owner instruction is still unadmitted.
  const markAppend = w.mark()
  const appended = await w.ok('taskboard_append', { id: a, text: DATA.appendX })
  assert.equal(appended?.task?.status, STATUS.inProgress, 'appending to the reopened in_progress card is accepted')
  assert.deepEqual(appended.task.additions?.map((x) => x.text), [DATA.appendX], 'the appended addition X is on the card')
  const additionKey = DATA.key.addition(appended.addition.id)
  // OBSERVATION: append creates no new main/B wake; owner instruction stays live; X queued independently to A.
  const appendDelta = w.since(markAppend)
  assert.deepEqual(appendDelta.mainEvents, [], 'the append emits no main wake/start after Reopen')
  assert.deepEqual(appendDelta.lane(b), [], 'the append emits no B lane fact')
  const additionRecord = appendDelta.lane(a).find((record) => record.key === additionKey)
  assert.ok(additionRecord, 'the append queues its addition:<id> fact on A lane: ' + json(appendDelta.lane(a).map((r) => r.key)))
  assert.equal(additionRecord.handed ?? null, null, 'the addition is not admitted while A\'s lane waits')
  assert.equal(w.core.view.isCurrent(additionRecord), true, 'the addition is current on the open card')
  assert.equal(w.present(additionRecord), DATA.appendX, 'the addition renders as its exact text alone')
  const instructionAfter = onTaskLane
    ? w.laneOf(a).find((record) => record.key === instructionKey)
    : w.core.main.records.find((record) => record.key === instructionKey)
  liveRecord(w, instructionAfter, 'after append X')
  assertRendered(w, instructionAfter, DATA.instruction, 'after append X')
  assert.equal(appendDelta.lane(a).some((record) => record.key === instructionKey), false, 'append does not replace/re-queue the Reopen instruction')
  const carrying = onTaskLane
    ? w.laneOf(a).filter((record) => w.present(record).includes(DATA.instruction))
    : w.core.main.records.filter((record) => w.present(record).includes(DATA.instruction))
  assert.equal(carrying.length, 1, 'the owner instruction is neither duplicated nor lost after append')

  // ST: each recipient admits only its own record once; instruction content intact; no duplicate on replay.
  const mainFact = await w.mainTurn()
  const taskFact = await w.taskTurn(a)
  if (onTaskLane) {
    assert.equal(taskFact.admitted.filter((item) => item.key === instructionKey).length, 1, 'A admits the Reopen instruction once: ' + json(taskFact.admitted))
    assert.ok(taskFact.admitted.some((item) => item.key === additionKey), 'A admits addition X too: ' + json(taskFact.admitted))
    assert.equal(mainFact.admitted.some((item) => item.key === instructionKey), false, 'main never receives the task-addressed Reopen instruction')
  } else {
    assert.equal(mainFact.admitted.filter((item) => item.key === instructionKey).length, 1, 'main admits the Reopen instruction once: ' + json(mainFact.admitted))
    assert.equal(taskFact.admitted.some((item) => item.key === instructionKey), false, 'A never receives main\'s Reopen instruction')
    assert.ok(taskFact.admitted.some((item) => item.key === additionKey), 'A admits addition X: ' + json(taskFact.admitted))
  }
  assert.equal(instructionAfter.handed, 'admitted', 'the Reopen instruction record is marked admitted on its lane')
  assert.equal(additionRecord.handed, 'admitted', 'addition X is marked admitted on A\'s lane')
  const mainNext = await w.mainTurn()
  const taskNext = await w.taskTurn(a)
  assert.deepEqual(mainNext.admitted.concat(taskNext.admitted).filter((item) => [instructionKey, additionKey].includes(item.key)), [], 'replayed turn ends admit neither record again')
  assert.deepEqual(w.since(mark).lane(b), [], 'B lane receives nothing from Reopen, append or A\'s turn end')
})
