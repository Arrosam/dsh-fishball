/**
 * B06 "Incremental append must not overwrite the brief" (split task B06). Written from the lead's requirements alone:
 * the append tools and the card/queue code are black boxes; only the public tools, the board read/own read, the
 * system world with the fake core's task role port and the task-lane world's published queue view are observed.
 *
 * Requirement facts restated:
 * - B06-1 first input has a unique goal and a short owner answer; while A's task Session is busy, main appends X then
 *   Y sequentially. Rereading the card keeps title/goal/criteria/background/note/status/ownerWords (ownerWords deep
 *   equal, byte-for-byte) and lists additions [X, Y] in commit order; version rises; the success answer is
 *   {ok, revision, addition:{id:'ad_…', text, at}, task} with task the card view. Each addition of a card with its own
 *   Session queues one addition:<additionId> fact for A's task target, source fishball-taskboard, wake true, never main.
 * - B06-2 lifting busy: only A's lane holds the two increment facts, X then Y once each in order; their rendered text
 *   is the exact addition text alone (no brief, owner words, other task or extra prose); B and main receive no
 *   append-triggered message or turn.
 * - B06-3 after the previous batch is handed/admitted, append Z: a new queue fact only for Z (X/Y never resent); the
 *   card still keeps the original brief and X, Y, Z in order; a task's own append_own succeeds for its own card with
 *   {ok, task} only.
 * - B06-4 task A appending as/for task B (foreign, unknown or forged Agent) is refused task-not-owned before any
 *   write; forcing main's taskboard_append as a task is not-manager; both cards, additions, stored board and queue
 *   pending stay unchanged.
 * - Boundaries: unknown arguments -> invalid-input naming the key; blank/non-string text -> invalid-input on text;
 *   unknown task -> not-found; stale expectedVersion -> stale; done/dropped -> TASK_CLOSED; an ordinary
 *   taskboard_update note edit creates no addition and queues nothing; a refused call changes neither version,
 *   additions, facts, stored board nor queue pending.
 *
 * Techniques: EP (tool role, caller, text values, task states), BVA (expectedVersion v−1 / v / v+1, version boundary),
 * DT (caller × taskId × extra key; closed status done/dropped), ST (brief → append X → append Y → busy lifted →
 * admitted → append Z; refusal leaves state unchanged). Level: system world (real DSH, the fake core offering the task
 * role setup/guard/queue) for the acceptance and role rows, and the task-lane row over the fake core and the board's
 * registered source view for the exact block presentation. The core's own busy hand-over and admission settlement are
 * the wake-queue boundary covered by core's Q04/Q05/WGP suites; here the board publishes the task-targeted facts and
 * renders their exact text.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { inputs, row } from './system/cases.mjs'
import { DSH, FAKE_CORE, FIXTURE, STATUS, TOOL, WAIT, unique } from './system/constants.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { LANE, laneWorld } from './task-lane/world.mjs'

/** The B06 oracle (the lead's requirements, 2026-12-19). */
const B06 = Object.freeze({
  mainTool: 'taskboard_append',
  ownTool: 'taskboard_append_own',
  readOwn: 'taskboard_read_own',
  source: 'fishball-taskboard',
  keyPrefix: 'addition:',
  additionPrefix: 'ad_',
  code: Object.freeze({ invalidInput: 'invalid-input', notFound: 'not-found', stale: 'stale', closed: 'TASK_CLOSED', notOwned: 'task-not-owned', notManager: 'not-manager', taskNotInProject: 'task-not-in-project' }),
  field: Object.freeze({ text: 'text', expectedVersion: 'expectedVersion' }),
  answerKeys: Object.freeze(['ok', 'revision', 'addition', 'task']),
  additionKeys: Object.freeze(['id', 'text', 'at']),
  ownAnswerKeys: Object.freeze(['ok', 'task']),
  taskRole: 'task',
})

/** Test data and harness switches only. */
const DATA = Object.freeze({
  worldEnv: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' }),
  ownerAnswer: '好😀',
  briefNote: (label) => 'fbtest b06 ' + label + ' note',
  goal: (label) => 'fbtest b06 ' + label + ' unique goal ' + unique(),
  criteria: (label) => 'fbtest b06 ' + label + ' criteria ' + unique(),
  background: (label) => 'fbtest b06 ' + label + ' background ' + unique(),
  append: Object.freeze({ x: 'fbtest b06 addition X', y: 'fbtest b06 addition Y', z: 'fbtest b06 addition Z', foreign: 'fbtest b06 B cannot receive this' }),
  updateNote: 'fbtest b06 ordinary note edit',
})

const text = (value) => ({ type: DSH.textBlock, text: value })
const pickProtected = (card) => ({
  title: card.title, goal: card.goal, criteria: card.criteria, background: card.background,
  ownerWords: card.ownerWords, note: card.note, status: card.status,
})
const pickAddition = ({ id, text: body, at } = {}) => ({ id, text: body, at })
const additionsOf = (card) => (card.additions ?? []).map(pickAddition)

// --------------------------------------------------------------------------------------- system world (acceptance)

const world = sharedWorld('tb-b06-append', { env: DATA.worldEnv })

/** A task Session as core makes one: bound to taskId through the board's own port, its task setups run. */
async function taskSession(tb, taskId) {
  const sessionId = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId, taskId })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session of ' + taskId + ': ' + json(bound))
  return sessionId
}

/** One tool in a Session's scope: {value} or {threw}; missing is a harness failure. */
async function callTool(tb, sessionId, name, args, asSessionId) {
  const out = await tb.call('tool', { sessionId, name, args, ...(asSessionId === undefined ? {} : { asSessionId }) })
  assert.ok(!out.missing, name + ' is registered on ' + sessionId)
  return out
}
/** A refusal {ok:false, code, field?} either thrown by the task-tool guard or returned by the board. */
function assertRefusal(out, code, field, label = '') {
  const value = out.threw ?? out.value
  assert.equal(value?.code, code, (label ? label + ': ' : '') + 'refusal code ' + code + ': ' + json(value))
  if (out.threw === undefined) assert.equal(value?.ok, false, 'refused: ' + json(value))
  if (field !== undefined) assert.equal(value.field, field, 'field ' + field + ': ' + json(value))
  return value
}
/** Main's taskboard_append succeeding: asserts the public success shape and answers it. */
async function appendMain(tb, id, body, expectedVersion) {
  const out = await callTool(tb, tb.manager, B06.mainTool, { id, text: body, ...(expectedVersion === undefined ? {} : { expectedVersion }) })
  assert.ok(!out.threw, B06.mainTool + ' threw: ' + json(out.threw))
  const value = out.value
  assert.equal(value?.ok, true, B06.mainTool + ' succeeds: ' + json(value))
  return value
}
/** Task's own taskboard_append_own succeeding: asserts {ok, task} only and answers it. */
async function appendOwn(tb, sessionId, taskId, body, expectedVersion) {
  const out = await callTool(tb, sessionId, B06.ownTool, { taskId, text: body, ...(expectedVersion === undefined ? {} : { expectedVersion }) })
  assert.ok(!out.threw, B06.ownTool + ' threw: ' + json(out.threw))
  const value = out.value
  assert.equal(value?.ok, true, B06.ownTool + ' succeeds: ' + json(value))
  assert.deepEqual(Object.keys(value).sort(), [...B06.ownAnswerKeys].sort(), 'the own answer has only ok and task: ' + json(value))
  return value
}
/** The declared success shape of a main append, and its card view equals the card read back. */
async function assertMainAnswer(tb, value, id, body, beforeVersion) {
  assert.deepEqual(Object.keys(value).sort(), [...B06.answerKeys].sort(), 'success keys: ' + json(Object.keys(value)))
  assert.equal(value.ok, true)
  assert.equal(typeof value.addition?.id, 'string', 'addition id is a string: ' + json(value.addition))
  assert.ok(value.addition.id.startsWith(B06.additionPrefix), 'addition id prefix ' + B06.additionPrefix + ': ' + json(value.addition))
  assert.equal(value.addition.text, body, 'addition text is the exact appended text')
  assert.ok(Object.hasOwn(value.addition, 'at') && value.addition.at !== undefined, 'addition carries at: ' + json(value.addition))
  assert.deepEqual(Object.keys(value.addition).sort(), [...B06.additionKeys].sort(), 'addition keys: ' + json(Object.keys(value.addition)))
  const card = await tb.task(id)
  assert.deepEqual(value.task, card, 'the answer task is the card view main reads')
  const read = await tb.read()
  assert.deepEqual(value.revision, read.revision, 'the answer revision is the board revision')
  if (beforeVersion !== undefined) assert.equal(card.version, beforeVersion + 1, 'the card version rises by one')
  assert.equal(card.additions.at(-1).id, value.addition.id, 'the card lists the new addition last')
  assert.equal(card.additions.at(-1).text, body)
}
/** A card created by one owner turn, so the host stores the owner's short answer in ownerWords. */
async function ownerCreatesCard(tb, fields, owner) {
  const callId = 'fbtest-b06-add-' + unique().replace(/[^a-z0-9]/gi, '').slice(0, 18)
  const args = { tasks: [{ ...fields, status: STATUS.inProgress }] }
  const out = await tb.call('scriptedTurn', { sessionId: tb.manager, scripts: [[{ tool: TOOL.add, id: callId, args }]], content: [text(owner)] })
  const result = out.results.find((r) => r.callId === callId)
  assert.ok(result, 'precondition: the taskboard_add ran in the owner turn: ' + json(out))
  const parsed = JSON.parse(result.text)
  assert.equal(parsed?.ok, true, 'precondition: taskboard_add succeeded: ' + json(parsed))
  return parsed.created[0].id
}
/** Two open tasks A and B, each with its own task Session; answers their ids and Sessions. */
async function twoTasks(tb, label = '') {
  const a = await tb.addOne(FIXTURE.title('b06 A' + label), { goal: DATA.goal('A'), criteria: DATA.criteria('A'), background: DATA.background('A'), note: DATA.briefNote('A') })
  const b = await tb.addOne(FIXTURE.title('b06 B' + label), { goal: DATA.goal('B'), criteria: DATA.criteria('B'), background: DATA.background('B'), note: DATA.briefNote('B') })
  const [taskA, taskB] = [await taskSession(tb, a), await taskSession(tb, b)]
  await tb.quiet()
  return { a, b, taskA, taskB }
}
/** Starts a held model turn in sessionId (the task is busy), waits until the request is held. */
async function holdTurn(tb, sessionId) {
  assert.equal(await tb.call('startTurn', { sessionId, scripts: [[{ text: 'fbtest b06 busy turn' }]], holdAt: 1 }), true, 'precondition: the task turn started')
  const held = await until(() => tb.call('held', { sessionId }), WAIT.untilMs, WAIT.pollMs)
  assert.ok(held, 'precondition: the task turn is held at its model request')
}
/** Lifts a held turn and waits until the Session is idle. */
async function releaseTurn(tb, sessionId) {
  await tb.call('release', { sessionId })
  const idle = await until(() => tb.call('idle', { sessionId }), WAIT.untilMs, WAIT.pollMs)
  assert.ok(idle, 'precondition: the task turn ended and the Session is idle')
}
/** The queue calls and events since the call count mark. */
async function queueSince(tb, from) {
  const calls = await tb.call('coreTaskQueue', { from })
  return { calls, events: calls.flatMap((c) => c.events.map((event) => ({ taskId: c.taskId, event }))) }
}
/** Asserts new task-queue facts are exactly the addition facts for A in commit order, only to A, source board, wake true. */
async function assertAdditionQueue(tb, since, taskId, additionIds, label) {
  const events = since.events.filter(({ event }) => String(event.key).startsWith(B06.keyPrefix))
  assert.deepEqual(events.map(({ event }) => event.key), additionIds.map((id) => B06.keyPrefix + id), label + ': addition facts in commit order: ' + json(since))
  assert.deepEqual(since.calls.filter((c) => c.taskId !== taskId), [], label + ': no directed publication to another task: ' + json(since.calls))
  for (const { taskId: targetTask, event } of events) {
    assert.equal(targetTask, taskId, label + ': recipient task is ' + taskId)
    assert.equal(event.source, B06.source, label + ': producer is the board: ' + json(event))
    assert.equal(event.wake, true, label + ': waking fact: ' + json(event))
  }
  return events
}
/** Every lane record of taskId whose key is one of the addition keys, in lane order. */
async function additionLane(tb, taskId, additionIds) {
  const keys = new Set(additionIds.map((id) => B06.keyPrefix + id))
  return (await tb.call('coreTaskLane', { taskId })).filter((record) => keys.has(record.key))
}
/**
 * The new addition facts of A's lane render as exactly the addition text alone: exact equality already excludes any
 * brief/goal/owner words/other task/prose; target is A's task Session, delivery taskId A, current on the open card.
 */
async function assertAdditionPresentation(tb, taskA, taskId, records, bodies, label) {
  assert.equal(records.length, bodies.length, label + ': one record per addition: ' + json(records))
  for (const [i, record] of records.entries()) {
    assert.equal(record.wake, true, label + ': waking: ' + json(record))
    assert.deepEqual(record.target, { kind: FAKE_CORE.wake.taskLane, sessionId: taskA }, label + ': recipient is A\'s task Session, never main: ' + json(record.target))
    assert.equal(record.delivery?.taskId, taskId, label + ': delivery taskId A: ' + json(record.delivery))
    assert.equal(record.current, true, label + ': current on A\'s open card: ' + json(record))
    assert.equal(record.text, bodies[i], label + ': rendered text is the exact addition text alone (index ' + i + '): ' + json(record.text))
  }
}
/** The stable card fields a refusal must not change (the card view's wake text carries elapsed time, not a fact). */
const stableCard = (card) => ({ id: card.id, version: card.version, status: card.status, title: card.title, goal: card.goal, criteria: card.criteria, background: card.background, note: card.note, ownerWords: card.ownerWords, additions: card.additions, activity: card.activity })
/** Snapshot of everything a refused call must not change: both cards, stored board, queue records, notices. */
async function snapshot(tb, ids) {
  const cards = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, stableCard(await tb.task(id))])))
  // Rendered lane text carries the relative age of a task in the board context; the record identity and standing are the facts.
  const stableLane = (record) => ({ key: record.key, summary: record.summary, wake: record.wake, target: record.target, delivery: record.delivery, current: record.current, obsolete: record.obsolete })
  const lanes = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, (await tb.call('coreTaskLane', { taskId: id })).map(stableLane)])))
  return {
    cards,
    stored: await tb.storedBoard(),
    queue: await tb.call('coreTaskQueue'),
    lanes,
    notices: await tb.call('coreNotices', { from: 0 }),
  }
}

row(world, 'B06-1', 'append X then Y keeps brief and owner words', 'A is created in an owner turn with a unique brief and short answer; while A is busy main appends X then Y: each success is {ok, revision, addition ad_…, task}; both reads keep title/goal/criteria/background/note/status/ownerWords deep-equal and list [X, Y] in commit order; A\'s lane alone gets one addition:<id> fact per commit to A\'s task Session, never main', async (tb) => {
  const owner = DATA.ownerAnswer
  const fields = { title: FIXTURE.title('b06-1 A'), goal: DATA.goal('1A'), criteria: DATA.criteria('1A'), background: DATA.background('1A'), note: DATA.briefNote('1A') }
  const a = await ownerCreatesCard(tb, fields, owner)
  const b = await tb.addOne(FIXTURE.title('b06-1 B'), { goal: DATA.goal('1B'), criteria: DATA.criteria('1B'), background: DATA.background('1B'), note: DATA.briefNote('1B') })
  const [taskA, taskB] = [await taskSession(tb, a), await taskSession(tb, b)]
  await tb.quiet()
  const before = await tb.task(a)
  assert.deepEqual(before.ownerWords, [text(owner)], 'precondition: the card stored the short owner answer: ' + json(before.ownerWords))
  assert.equal(before.goal, fields.goal, 'precondition: the unique goal is stored')
  assert.deepEqual(additionsOf(before), [], 'precondition: no additions yet')
  const bBefore = await tb.task(b)
  const mark = { queue: await tb.call('coreTaskQueueCount'), notices: await tb.noticeMark(), mainInputs: (await tb.call('coreInputs')).length, bTexts: json(await tb.call('userTexts', { sessionId: taskB })) }

  await holdTurn(tb, taskA)
  let card = before
  const committed = []
  for (const [label, body] of [['X', DATA.append.x], ['Y', DATA.append.y]]) {
    const value = await appendMain(tb, a, body)
    await assertMainAnswer(tb, value, a, body, card.version)
    card = value.task
    committed.push(value.addition)
    assert.deepEqual(additionsOf(card), committed.map(pickAddition), label + ': additions list in commit order')
    assert.deepEqual(pickProtected(card), pickProtected(before), label + ': brief, requirements, note, status and ownerWords not overwritten')
    assert.deepEqual(card.ownerWords, before.ownerWords, label + ': ownerWords deep equal')
    assert.equal(json(card.ownerWords), json(before.ownerWords), label + ': ownerWords byte-for-byte unchanged')
    assert.notEqual(card.ownerWords, before.ownerWords, 'ownerWords is a fresh stored value, not mutated in place')
  }
  assert.deepEqual(additionsOf(card).map((x) => x.text), [DATA.append.x, DATA.append.y], 'X then Y on reread')
  const mainAdditionsSeen = additionsOf(await tb.task(a))
  assert.deepEqual(mainAdditionsSeen, [DATA.append.x, DATA.append.y].map((body, i) => ({ ...pickAddition(committed[i]) })), 'main reread shows X then Y')

  const since = await queueSince(tb, mark.queue)
  await assertAdditionQueue(tb, since, a, committed.map((x) => x.id), 'busy A')
  const laneRecords = await additionLane(tb, a, committed.map((x) => x.id))
  await assertAdditionPresentation(tb, taskA, a, laneRecords, [DATA.append.x, DATA.append.y], 'busy A')
  assert.deepEqual((await tb.call('coreTaskLane', { taskId: b })).filter((r) => String(r.key).startsWith(B06.keyPrefix)), [], 'B\'s lane receives no addition fact')
  assert.deepEqual((await tb.notices(mark.notices)).filter((n) => n.wake === true || json(n).includes(B06.keyPrefix)), [], 'main receives no append wake')
  assert.equal((await tb.call('coreInputs')).length, mark.mainInputs, 'main receives no append message while A is busy')

  await releaseTurn(tb, taskA)
  const own = await callTool(tb, taskA, B06.readOwn, { taskId: a })
  assert.equal(own.value?.ok, true, 'own read after the busy turn: ' + json(own))
  assert.deepEqual(own.value.task, card, 'A\'s own read is the same card view with [X, Y]')
  assert.deepEqual(additionsOf(own.value.task).map((x) => x.text), [DATA.append.x, DATA.append.y], 'A\'s own reread shows X then Y')
  assert.deepEqual((await tb.notices(mark.notices)).filter((n) => n.wake === true || json(n).includes(B06.keyPrefix)), [], 'lifting busy sends no main wake')
  assert.equal((await tb.call('coreInputs')).length, mark.mainInputs, 'lifting busy sends no main append message')
  assert.equal(json(await tb.call('userTexts', { sessionId: taskB })), mark.bTexts, 'B receives no append message')
  assert.deepEqual(pickProtected(await tb.task(b)), pickProtected(bBefore), 'B\'s card is untouched')
})

row(world, 'B06-2', 'only A\'s next increment carries X then Y, no brief or other party', 'A busy with X then Y pending: exactly two addition facts are published for A\'s task Session in order; their rendered text is the exact addition text alone (no original goal/criteria/background/note/owner words or B); B\'s lane, B\'s Session log and main\'s input/wake receive nothing before or after the busy turn is lifted', async (tb) => {
  const fieldsA = { title: FIXTURE.title('b06-2 A'), goal: DATA.goal('2A'), criteria: DATA.criteria('2A'), background: DATA.background('2A'), note: DATA.briefNote('2A') }
  const a = await tb.addOne(fieldsA.title, { goal: fieldsA.goal, criteria: fieldsA.criteria, background: fieldsA.background, note: fieldsA.note })
  const b = await tb.addOne(FIXTURE.title('b06-2 B'), { goal: DATA.goal('2B'), criteria: DATA.criteria('2B'), background: DATA.background('2B'), note: DATA.briefNote('2B') })
  const [taskA, taskB] = [await taskSession(tb, a), await taskSession(tb, b)]
  await tb.quiet()
  const mark = { queue: await tb.call('coreTaskQueueCount'), notices: await tb.noticeMark(), mainInputs: (await tb.call('coreInputs')).length, bTexts: json(await tb.call('userTexts', { sessionId: taskB })) }
  await holdTurn(tb, taskA)
  const x = await appendMain(tb, a, DATA.append.x)
  const y = await appendMain(tb, a, DATA.append.y)
  const ids = [x.addition.id, y.addition.id]
  const since = await queueSince(tb, mark.queue)
  const events = await assertAdditionQueue(tb, since, a, ids, 'next increment')
  assert.deepEqual(events.map(({ event }) => event.key), [x, y].map((v) => B06.keyPrefix + v.addition.id), 'only X then Y once each in order: ' + json(events))
  const records = await additionLane(tb, a, ids)
  await assertAdditionPresentation(tb, taskA, a, records, [DATA.append.x, DATA.append.y], 'next increment')
  for (const record of records) {
    assert.equal(record.text.includes(fieldsA.goal), false, 'no original goal in the increment: ' + record.text)
    assert.equal(record.text.includes(fieldsA.criteria), false, 'no criteria in the increment: ' + record.text)
    assert.equal(record.text.includes(fieldsA.background), false, 'no background in the increment: ' + record.text)
    assert.equal(record.text.includes(fieldsA.note), false, 'no note in the increment: ' + record.text)
    assert.equal(record.text.includes(a), false, 'no task id in the increment: ' + record.text)
    assert.equal(record.text.includes(b), false, 'no other task id in the increment: ' + record.text)
  }
  assert.deepEqual((await tb.notices(mark.notices)).filter((n) => n.wake === true || json(n).includes(B06.keyPrefix)), [], 'main receives no append wake')
  await releaseTurn(tb, taskA)
  assert.deepEqual((await tb.notices(mark.notices)).filter((n) => n.wake === true || json(n).includes(B06.keyPrefix)), [], 'still no main wake after lifting busy')
  assert.equal((await tb.call('coreInputs')).length, mark.mainInputs, 'main receives no append-triggered message')
  assert.equal(json(await tb.call('userTexts', { sessionId: taskB })), mark.bTexts, 'B receives no append-triggered message')
  assert.deepEqual((await tb.call('coreTaskLane', { taskId: b })).filter((r) => String(r.key).startsWith(B06.keyPrefix)), [], 'B\'s lane receives no addition fact')
  assert.equal((await queueSince(tb, mark.queue)).calls.filter((c) => c.taskId !== a).length, 0, 'no append fact is published for any task but A')
})

row(world, 'B06-3', 'a later append after admission sends only Z and keeps X, Y, Z', 'A has X then Y appended; after that batch has been handed over, main appends Z: a new queue fact appears only for Z (X/Y are not resent), the card still keeps the original brief and lists X, Y, Z in order, and no main/B append turn appears', async (tb) => {
  const fields = { title: FIXTURE.title('b06-3 A'), goal: DATA.goal('3A'), criteria: DATA.criteria('3A'), background: DATA.background('3A'), note: DATA.briefNote('3A') }
  const a = await tb.addOne(fields.title, { goal: fields.goal, criteria: fields.criteria, background: fields.background, note: fields.note })
  const b = await tb.addOne(FIXTURE.title('b06-3 B'), { goal: DATA.goal('3B'), criteria: DATA.criteria('3B'), background: DATA.background('3B'), note: DATA.briefNote('3B') })
  const [taskA, taskB] = [await taskSession(tb, a), await taskSession(tb, b)]
  await tb.quiet()
  const before = await tb.task(a)
  const x = await appendMain(tb, a, DATA.append.x)
  const y = await appendMain(tb, a, DATA.append.y)
  await assertMainAnswer(tb, y, a, DATA.append.y, before.version + 1)
  const afterXY = await tb.task(a)
  assert.deepEqual(additionsOf(afterXY).map((v) => v.text), [DATA.append.x, DATA.append.y], 'precondition: X then Y committed')
  // The previous batch is the X/Y facts already handed to A (the core queue boundary); a later append must publish only Z.
  const mark = { queue: await tb.call('coreTaskQueueCount'), notices: await tb.noticeMark(), mainInputs: (await tb.call('coreInputs')).length, bTexts: json(await tb.call('userTexts', { sessionId: taskB })) }
  const z = await appendMain(tb, a, DATA.append.z)
  await assertMainAnswer(tb, z, a, DATA.append.z, afterXY.version)
  const card = await tb.task(a)
  assert.deepEqual(additionsOf(card).map((v) => v.text), [DATA.append.x, DATA.append.y, DATA.append.z], 'the card keeps X, Y, Z in commit order')
  assert.deepEqual(additionsOf(card), [x, y, z].map((v) => pickAddition(v.addition)), 'ids and texts in commit order')
  assert.deepEqual(pickProtected(card), pickProtected(before), 'brief and owner fields still not overwritten after Z')
  const since = await queueSince(tb, mark.queue)
  await assertAdditionQueue(tb, since, a, [z.addition.id], 'after admission Z only')
  assert.equal(since.events.some(({ event }) => [x.addition.id, y.addition.id].some((id) => event.key === B06.keyPrefix + id)), false, 'X/Y facts are never re-published by the later append: ' + json(since))
  const laneRecords = await additionLane(tb, a, [z.addition.id])
  await assertAdditionPresentation(tb, taskA, a, laneRecords, [DATA.append.z], 'Z only')
  assert.deepEqual((await tb.notices(mark.notices)).filter((n) => n.wake === true || json(n).includes(B06.keyPrefix)), [], 'main gets no append wake for Z')
  assert.equal((await tb.call('coreInputs')).length, mark.mainInputs, 'main gets no append message for Z')
  assert.equal(json(await tb.call('userTexts', { sessionId: taskB })), mark.bTexts, 'B gets no append message for Z')
  assert.deepEqual((await tb.call('coreTaskLane', { taskId: b })).filter((r) => String(r.key).startsWith(B06.keyPrefix)), [], 'B\'s lane gets no addition fact')
})

row(world, 'B06-4', 'a task cannot append as or for B', 'A\'s own Session tries taskboard_append_own for B, an unknown task, and with forged Agents (B\'s, main\'s, an unbound Session) while holding A\'s own taskId; B\'s Session asks for A; A forces main\'s taskboard_append as B\'s or its own card: task-not-owned / not-manager before any write; both cards, additions, stored board, queue pending, lane records and notices stay byte-identical', async (tb) => {
  const { a, b, taskA, taskB } = await twoTasks(tb, ' 4')
  const x = await appendMain(tb, a, 'fbtest b06 A existing addition')
  const y = await appendMain(tb, b, 'fbtest b06 B existing addition')
  const unbound = await tb.session()
  await tb.quiet()
  const ids = [a, b]
  const initial = await snapshot(tb, ids)
  const initialTexts = { b: json(await tb.call('userTexts', { sessionId: taskB })), main: json(await tb.call('coreInputs')) }
  const foreign = DATA.append.foreign
  const attempts = [
    ['A own tool asks for B', () => callTool(tb, taskA, B06.ownTool, { taskId: b, text: foreign }), B06.code.notOwned],
    ['A own tool asks for an unknown task', () => callTool(tb, taskA, B06.ownTool, { taskId: FIXTURE.oldId(2), text: foreign }), B06.code.notOwned],
    ['A own tool holding A\'s taskId executed with B\'s Agent', () => callTool(tb, taskA, B06.ownTool, { taskId: a, text: foreign }, taskB), B06.code.notOwned],
    ['A own tool holding A\'s taskId executed with main\'s Agent', () => callTool(tb, taskA, B06.ownTool, { taskId: a, text: foreign }, tb.manager), B06.code.notOwned],
    ['A own tool holding A\'s taskId executed with an unbound Agent', () => callTool(tb, taskA, B06.ownTool, { taskId: a, text: foreign }, unbound), B06.code.notOwned],
    ['B own tool asks for A', () => callTool(tb, taskB, B06.ownTool, { taskId: a, text: foreign }), B06.code.notOwned],
    ['A forces main\'s taskboard_append for B', () => callTool(tb, tb.manager, B06.mainTool, { id: b, text: foreign }, taskA), B06.code.notManager],
    ['A forces main\'s taskboard_append for itself', () => callTool(tb, tb.manager, B06.mainTool, { id: a, text: foreign }, taskA), B06.code.notManager],
  ]
  await inputs(attempts, async (label, invoke, code) => {
    const before = await snapshot(tb, ids)
    assertRefusal(await invoke(), code, undefined, label)
    assert.deepEqual(await snapshot(tb, ids), before, label + ': nothing written or queued')
  })
  await tb.quiet()
  assert.deepEqual(await snapshot(tb, ids), initial, 'after all impersonations both cards, additions, stored board, queue, lanes and notices are unchanged')
  assert.deepEqual(additionsOf(await tb.task(a)).map((v) => v.id), [x.addition.id], 'A keeps only its own addition')
  assert.deepEqual(additionsOf(await tb.task(b)).map((v) => v.id), [y.addition.id], 'B keeps only its own addition')
  assert.equal(json(await tb.call('userTexts', { sessionId: taskB })), initialTexts.b, 'B\'s Session receives no forged message')
  assert.equal(json(await tb.call('coreInputs')), initialTexts.main, 'main receives no forced message or turn')
  const calls = await tb.call('coreTaskQueue')
  assert.equal(calls.some((c) => c.events.some((e) => json(e).includes(foreign))), false, 'the refused text never enters the queue')
})

row(world, 'B06-BOUND', 'refusals: keys, text, lookup, version, closed, note edit', 'Unknown arguments are invalid-input naming the key; missing/blank/non-string text is invalid-input on text; an unknown id is not-found; expectedVersion v−1/v+1 is stale while v accepts; done/dropped is TASK_CLOSED; every refusal leaves both cards, stored board, queue pending, lane records and notices unchanged; an ordinary note update creates no addition and queues nothing', async (tb) => {
  const { a, b, taskA, taskB } = await twoTasks(tb, ' bound')
  const base = await appendMain(tb, a, 'fbtest b06 base addition')
  const done = await tb.addOne(FIXTURE.title('b06 done card'), { goal: DATA.goal('done'), criteria: DATA.criteria('done'), background: DATA.background('done') })
  const dropped = await tb.addOne(FIXTURE.title('b06 dropped card'), { goal: DATA.goal('dropped'), criteria: DATA.criteria('dropped'), background: DATA.background('dropped') })
  await tb.ok(TOOL.update, { id: done, status: STATUS.done })
  await tb.ok(TOOL.update, { id: dropped, status: STATUS.dropped })
  await tb.quiet()
  const baseCard = await tb.task(a)
  const v = baseCard.version
  const ids = [a, b, done, dropped]
  const initial = await snapshot(tb, ids)

  const main = (args) => callTool(tb, tb.manager, B06.mainTool, args)
  const own = (args) => callTool(tb, taskA, B06.ownTool, args)
  const badText = [['missing text', undefined], ['empty text', ''], ['blank text', '   '], ['tab/newline text', '\t\n'], ['null text', null], ['number text', 42], ['boolean text', true], ['array text', ['x']], ['record text', { text: 'x' }]]
  const textRows = []
  for (const [label, body] of badText) {
    const mainArgs = body === undefined ? { id: a } : { id: a, text: body }
    const ownArgs = body === undefined ? { taskId: a } : { taskId: a, text: body }
    textRows.push(['main ' + label, () => main(mainArgs), B06.code.invalidInput, B06.field.text], ['own ' + label, () => own(ownArgs), B06.code.invalidInput, B06.field.text])
  }
  const unknownKeyRows = [
    ['main unknown note argument', () => main({ id: a, text: 'fbtest refused key note', note: 'forged note' }), B06.code.invalidInput, 'note'],
    ['main forged ownerWords argument', () => main({ id: a, text: 'fbtest refused key ownerWords', ownerWords: [text('forged')] }), B06.code.invalidInput, 'ownerWords'],
    ['main forged status argument', () => main({ id: a, text: 'fbtest refused key status', status: STATUS.dropped }), B06.code.invalidInput, 'status'],
    ['main unknown priority argument', () => main({ id: a, text: 'fbtest refused key priority', priority: 1 }), B06.code.invalidInput, 'priority'],
    ['own unknown id argument', () => own({ taskId: a, text: 'fbtest refused key id', id: b }), B06.code.invalidInput, 'id'],
    ['own forged asManager argument', () => own({ taskId: a, text: 'fbtest refused key asManager', asManager: true }), B06.code.invalidInput, 'asManager'],
    ['own forged status argument', () => own({ taskId: a, text: 'fbtest refused key own status', status: STATUS.done }), B06.code.invalidInput, 'status'],
  ]
  const stateRows = [
    // TB2a: main's Default-pinned append refuses a missing/foreign task with task-not-in-project (not not-found).
    ['main unknown task id', () => main({ id: FIXTURE.oldId(3), text: 'fbtest unknown task' }), B06.code.taskNotInProject, undefined],
    ['main expectedVersion v − 1', () => main({ id: a, text: 'fbtest stale minus', expectedVersion: v - 1 }), B06.code.stale, B06.field.expectedVersion],
    ['main expectedVersion v + 1', () => main({ id: a, text: 'fbtest stale plus', expectedVersion: v + 1 }), B06.code.stale, B06.field.expectedVersion],
    ['own expectedVersion v − 1', () => own({ taskId: a, text: 'fbtest own stale minus', expectedVersion: v - 1 }), B06.code.stale, B06.field.expectedVersion],
    ['own expectedVersion v + 1', () => own({ taskId: a, text: 'fbtest own stale plus', expectedVersion: v + 1 }), B06.code.stale, B06.field.expectedVersion],
    ['main appends to a done card', () => main({ id: done, text: 'fbtest done append' }), B06.code.closed, undefined],
    ['main appends to a dropped card', () => main({ id: dropped, text: 'fbtest dropped append' }), B06.code.closed, undefined],
  ]
  const rows = [...textRows, ...unknownKeyRows, ...stateRows]
  await inputs(rows, async (label, invoke, code, field) => {
    const before = await snapshot(tb, ids)
    assertRefusal(await invoke(), code, field, label)
    assert.deepEqual(await snapshot(tb, ids), before, label + ': no version, additions, facts, stored board or queue change')
  })
  await tb.quiet()
  assert.deepEqual(await snapshot(tb, ids), initial, 'after every refusal the state is unchanged')
  assert.deepEqual(additionsOf(await tb.task(a)), additionsOf(baseCard), 'A keeps exactly its base addition')
  assert.deepEqual(additionsOf(await tb.task(b)), [], 'B has no additions')

  // Control: the current version accepts, then the old version is stale.
  const accepted = await appendOwn(tb, taskA, a, 'fbtest b06 versioned own addition', v)
  const after = await tb.task(a)
  assert.equal(after.version, v + 1, 'control: own append at the current expectedVersion rises the version')
  assert.deepEqual(additionsOf(after).map((x) => x.text), ['fbtest b06 base addition', 'fbtest b06 versioned own addition'], 'control: own append adds its text after the base')
  assert.deepEqual(accepted.task, after, 'control: own answer carries the card view')
  const queueAfterControl = await tb.call('coreTaskQueueCount')
  const cardBeforeStale = await tb.task(a)
  assertRefusal(await callTool(tb, taskA, B06.ownTool, { taskId: a, text: 'fbtest b06 old version', expectedVersion: v }), B06.code.stale, B06.field.expectedVersion, 'own expectedVersion the old v after the control append')
  assert.deepEqual(await tb.task(a), cardBeforeStale, 'the old version refusal writes nothing')
  assert.equal(await tb.call('coreTaskQueueCount'), queueAfterControl, 'the old version refusal queues nothing')

  // Ordinary note edit: no addition, no queue fact, brief/requirements/ownerWords unchanged.
  const editsBefore = { card: await tb.task(a), queue: await tb.call('coreTaskQueueCount'), notices: await tb.noticeMark(), mainInputs: (await tb.call('coreInputs')).length }
  const edited = await tb.ok(TOOL.update, { id: a, note: DATA.updateNote })
  assert.equal(edited.ok, true)
  const cardAfterEdit = await tb.task(a)
  assert.equal(cardAfterEdit.note, DATA.updateNote, 'the ordinary note edit is stored')
  assert.equal(cardAfterEdit.version, editsBefore.card.version + 1, 'the note edit is a normal card update')
  assert.deepEqual(additionsOf(cardAfterEdit), additionsOf(editsBefore.card), 'the note edit creates no addition')
  assert.deepEqual(pickProtected({ ...cardAfterEdit, note: editsBefore.card.note }), pickProtected(editsBefore.card), 'the note edit overwrites no brief, requirement or owner words')
  assert.equal(await tb.call('coreTaskQueueCount'), editsBefore.queue, 'the note edit queues no delivery')
  assert.deepEqual((await tb.notices(editsBefore.notices)).filter((n) => n.wake === true || json(n).includes(B06.keyPrefix)), [], 'the note edit wakes no main')
  assert.equal((await tb.call('coreInputs')).length, editsBefore.mainInputs, 'the note edit gives main no append message')
  assert.deepEqual((await tb.call('coreTaskLane', { taskId: b })).filter((record) => String(record.key).startsWith(B06.keyPrefix)), [], 'the note edit queues nothing on B\'s lane')
})

// ----------------------------------------------------------- task-lane world: exact rendered blocks and own append

/** The block texts of a task-lane source view for a batch of records, as core assembles one wake message. */
function batchBlocks(w, records) {
  return records.flatMap((record) => w.core.view.present(record, records))
}

test('B06-LANE blocks and next increment: X then Y render as one text block each, exact text; after the batch, Z appends only Z and is presented alone', async (t) => {
  const w = await laneWorld(t)
  const goal = DATA.goal('lane A')
  const criteria = DATA.criteria('lane A')
  const background = DATA.background('lane A')
  const a = await w.add('A', { goal, criteria, background })
  const b = await w.add('B', { goal: DATA.goal('lane B'), criteria: DATA.criteria('lane B'), background: DATA.background('lane B') })
  const taskA = w.core.sessionOf(a)
  const taskB = w.core.sessionOf(b)
  const before = await w.card(a)
  assert.deepEqual(before.additions ?? [], [], 'precondition: no additions yet')
  const mark = w.mark()

  const x = await w.tool(B06.mainTool, { id: a, text: DATA.append.x })
  assert.equal(x?.ok, true, 'append X: ' + json(x))
  const y = await w.tool(B06.mainTool, { id: a, text: DATA.append.y })
  assert.equal(y?.ok, true, 'append Y: ' + json(y))
  assert.deepEqual([x.addition.text, y.addition.text], [DATA.append.x, DATA.append.y])
  const cardXY = await w.card(a)
  assert.deepEqual((cardXY.additions ?? []).map((addition) => addition.text), [DATA.append.x, DATA.append.y], 'card lists X then Y')
  assert.deepEqual((await w.readOwn(a)).additions.map((addition) => addition.text), [DATA.append.x, DATA.append.y], 'own read lists X then Y')
  for (const field of ['title', 'goal', 'criteria', 'background', 'note', 'status']) assert.deepEqual(cardXY[field], before[field], field + ' unchanged after X/Y')

  const since = w.since(mark)
  const records = since.lane(a).filter((record) => String(record.key).startsWith(B06.keyPrefix))
  assert.deepEqual(records.map((record) => record.key), [x, y].map((value) => B06.keyPrefix + value.addition.id), 'X then Y addition facts in commit order: ' + json(since))
  assert.deepEqual(since.lane(b).filter((record) => String(record.key).startsWith(B06.keyPrefix)), [], 'B\'s lane gets no addition fact')
  assert.deepEqual(since.mainEvents, [], 'main receives no append wake')
  for (const record of records) {
    assert.equal(record.source, B06.source, 'source fishball-taskboard: ' + json(record))
    assert.equal(record.wake, true, 'wake true: ' + json(record))
    assert.deepEqual(record.target, { kind: B06.taskRole, sessionId: taskA }, 'target A\'s task Session: ' + json(record.target))
    assert.equal(record.delivery.taskId, a, 'delivery taskId A: ' + json(record.delivery))
    assert.equal(w.core.view.isCurrent(record), true, 'current on A\'s open card')
  }
  const blocks = batchBlocks(w, records)
  assert.deepEqual(blocks.map((block) => block.type), ['text', 'text'], 'one text content block per addition: ' + json(blocks))
  assert.deepEqual(blocks.map((block) => block.text), [DATA.append.x, DATA.append.y], 'exact addition text in order, no brief/owner words/other task/extra prose: ' + json(blocks))
  for (const [i, block] of blocks.entries()) {
    for (const leak of [goal, criteria, background, before.title, b, DATA.goal('lane B')]) assert.equal(block.text.includes(leak), false, 'block ' + i + ' leaks no brief/other task: ' + block.text)
  }

  // After the X/Y batch has been handed and admitted, a later append (here the task's own tool) publishes only Z.
  const mark2 = w.mark()
  const z = await w.tool(B06.ownTool, { taskId: a, text: DATA.append.z }, taskA)
  assert.equal(z?.ok, true, 'own append Z: ' + json(z))
  assert.deepEqual(Object.keys(z).sort(), [...B06.ownAnswerKeys].sort(), 'own success answer is {ok, task} only: ' + json(Object.keys(z)))
  assert.deepEqual((z.task.additions ?? []).map((addition) => addition.text), [DATA.append.x, DATA.append.y, DATA.append.z], 'own answer card lists X, Y, Z')
  assert.equal(z.task.additions.at(-1).id.slice(0, 3), B06.additionPrefix, 'addition id prefix: ' + z.task.additions.at(-1).id)
  const cardXYZ = await w.card(a)
  assert.deepEqual((cardXYZ.additions ?? []).map((addition) => addition.text), [DATA.append.x, DATA.append.y, DATA.append.z], 'card keeps X, Y, Z in order')
  for (const field of ['title', 'goal', 'criteria', 'background', 'note', 'status']) assert.deepEqual(cardXYZ[field], before[field], field + ' unchanged after Z')
  const since2 = w.since(mark2)
  const newRecords = since2.lane(a).filter((record) => String(record.key).startsWith(B06.keyPrefix))
  assert.deepEqual(newRecords.map((record) => record.key), [B06.keyPrefix + z.task.additions.at(-1).id], 'only Z is newly queued: ' + json(since2))
  assert.equal(newRecords.some((record) => [x, y].some((old) => record.key === B06.keyPrefix + old.addition.id)), false, 'X/Y are not resent: ' + json(newRecords))
  assert.deepEqual(since2.mainEvents, [], 'main receives no wake for Z')
  assert.deepEqual(since2.lane(b).filter((record) => String(record.key).startsWith(B06.keyPrefix)), [], 'B gets no addition fact for Z')
  assert.deepEqual(since2.lane(a).length, 1, 'one new record on A\'s lane')
  const zBlocks = batchBlocks(w, newRecords)
  assert.deepEqual(zBlocks.map((block) => ({ type: block.type, text: block.text })), [{ type: 'text', text: DATA.append.z }], 'the next increment presents only Z as one exact text block: ' + json(zBlocks))
  assert.equal(taskB, w.core.sessionOf(b), 'B\'s Session unchanged')
})

test('B06-LANE note edit: taskboard_update note adds no addition and queues no delivery', async (t) => {
  const w = await laneWorld(t)
  const a = await w.add('A', { goal: DATA.goal('note A'), criteria: DATA.criteria('note A'), background: DATA.background('note A') })
  const x = await w.tool(B06.mainTool, { id: a, text: DATA.append.x })
  assert.equal(x?.ok, true, 'precondition: append X: ' + json(x))
  const before = await w.card(a)
  assert.deepEqual(before.additions.map((addition) => addition.text), [DATA.append.x], 'precondition: one addition')
  const mark = w.mark()
  const edited = await w.tool('taskboard_update', { id: a, note: DATA.updateNote })
  assert.equal(edited?.ok, true, 'precondition: ordinary note edit succeeds: ' + json(edited))
  const after = await w.card(a)
  assert.equal(after.note, DATA.updateNote, 'the note is updated')
  assert.equal(after.version, before.version + 1, 'the ordinary update rose the version')
  assert.deepEqual(after.additions, before.additions, 'the note edit created no addition')
  for (const field of ['title', 'goal', 'criteria', 'background', 'status']) assert.deepEqual(after[field], before[field], field + ' unchanged by the note edit')
  const since = w.since(mark)
  assert.deepEqual(since.lanes.filter((record) => String(record.key).startsWith(B06.keyPrefix)), [], 'the note edit queues no addition delivery: ' + json(since))
  assert.deepEqual(since.mainEvents, [], 'the note edit queues no main wake')
})
