/**
 * C04 "a task blocks on its own card question" (split task C04), the board's half. Black box, written from the lead's
 * requirements R1–R6 (restated below) alone: index.js and src/ were not read for expectations. Harness: the shared task
 * lane world (./task-lane/world.mjs: the real row over a fake Cordis context and a fake core on a mocked clock), with
 * the C04 members on: core's taskCards.isOpen answered from a card table each case fills (core.fileCard; the fake's
 * table stands for core's card store: open = filed by that Session for that task and neither answered, queued, claimed,
 * withdrawn nor settled) and fishballInstance.waiting (the board's projected owner questions). Nothing under test is
 * mocked: the own tools, the port's feedbackAnswered, the follow-ups and the worker overrides are the row's own.
 *
 * Requirement facts restated:
 * - R1 taskboard_block_own accepts hook {kind:'userFeedback', cardId, questionId} (exactly those keys, both non-blank
 *   strings) only when isOpen({sessionId: the task's bound Session, taskId, cardId, questionId}) is true; else
 *   QUESTION_NOT_OPEN on block.hook (also with no taskCards member), nothing written. Main's projected form
 *   {kind, question} or extra keys: invalid-input block.hook. B03 checks unchanged (stale, TASK_CLOSED,
 *   OWNER_QUESTION_PENDING, reason 1–500, a running worker).
 * - R2 accepted: blocked; block {id, reason, hook:{kind:'userFeedback', requestId: block id, card:{cardId, questionId}}};
 *   wakes nobody; not projected into main's deck (main's projected questions still are).
 * - R3 pending: no follow-up at the task's own completed turn ends, across a restart / re-bind and any time;
 *   block_own and submit_own refused OWNER_QUESTION_PENDING.
 * - R4 a waiting worker on a unit with a pending userFeedback hook (linked or main's) neither forces waiting_for_owner
 *   nor removes the block; back to idle the block stands, blocked. Unchanged: running → in_progress; a waiting worker on
 *   a unit without such a hook (in_progress, time hook) → blocked waiting_for_owner, then in_progress again.
 * - R5 taskPort.feedbackAnswered({taskId, sessionId, cardId, questionId, answer}) resolves {ok:true, resolved}: true
 *   only for the task bound to exactly sessionId with a pending linked hook on exactly that card question: unlocked
 *   (unlockedAt, resolution {kind:'userFeedback', at, answer:{selected, custom?}}), still blocked, NO board fact queued;
 *   later follow-ups only at the task's own completed turn ends (B05). Replay → resolved false, nothing; any mismatch →
 *   resolved false, nothing; malformed → a refusal value, never a rejection.
 * - R6 an in_progress task with only an ordinary pending card and no worker is still nudged per B05.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C04-B1 | DT (all true), BVA version | A's own open card question, expectedVersion = read version | {ok, task}; stored blocked, block {id block:…, reason, hook {userFeedback, requestId = id, card}}; version + 1; isOpen asked with A's Session and task; no waking record anywhere, main nothing; no projected question for A; main's own userFeedback block on C is projected (one question) |
 * | C04-B2 | DT (isOpen false) | unknown card; unknown question; B's card; main's card; B's Session's card for A's task; A's Session's card for B's task; A's question no longer open (answered / queued / claimed / withdrawn / settled); core without taskCards | QUESTION_NOT_OPEN block.hook; board, lanes and main unchanged; control: A's open one accepted |
 * | C04-B3 | EP/BVA shape | main's {question} form; extra requestId / card / question / note; the stored form; missing cardId / questionId; '', blank, number, null, array ids | invalid-input block.hook; nothing written; control accepted |
 * | C04-B4 | DT (B03 unchanged) | stale v−1 / v+1; reason '', blank, 501 code points; done task; running worker; main's pending question; own pending linked question (block_own time / other open question / same question; submit_own) | stale expectedVersion; invalid-input block.reason; TASK_CLOSED taskId; SESSIONS_STILL_RUNNING; OWNER_QUESTION_PENDING taskId; nothing written; reasons of 1 and 500 code points accepted |
 * | C04-1 | ST (acceptance) | A pending on its own question; 3 completed turn ends, 30 days, more turn ends, main's turns, restart, 30 more days, re-attach | no follow-up for A, main nothing about A; block id / hook / requestId / card identical; still blocked; still OWNER_QUESTION_PENDING after restart; nothing projected |
 * | C04-2 | ST (acceptance) | A pending, its worker waiting then idle; B's question answered; B's ids under A's task | A blocked, block identical, never waiting_for_owner; no follow-up; B resolved, A untouched; mismatched call resolved false |
 * | C04-2b | ST (R4, main's kind) | C blocked by main's userFeedback, its worker waiting then idle | block identical, question still projected, blocked, no waiting_for_owner |
 * | C04-2c | ST (R4 unchanged) | in_progress with a worker; a time hook with a worker; waiting then idle | blocked waiting_for_owner, then in_progress |
 * | C04-2d | ST (R4 unchanged) | A pending on its own question, its worker running | in_progress |
 * | C04-2e | ST (R4b, lead's clarification from review) | A's worker waits (host holds A blocked waiting_for_owner); A blocks on its own open card link; the worker idles; then exactly that question is answered | the own block is accepted over the hold; idle: still blocked, hook / requestId / card unchanged, no nudge; the answer: resolved true, no board record on A's lane or main right after, the block no longer pending (blocked and unlocked, or moved to in_progress) |
 * | C04-3 | ST/DT (acceptance) | mismatch rows; the matching answer; its replay; A's next completed turn ends; a new own block | resolved false per row, no change; resolved true once: unlocked, resolution with the answer, blocked; no record on A's lane or main; replay resolved false, nothing; exactly one follow-up per completed turn end; re-block accepted with a new id |
 * | C04-3b | BVA (custom) | answer without custom | resolution answer {selected} only |
 * | C04-3c | DT (non-linked units) | main's projected question by its own ids; in_progress without hook; time hook; dropped task | resolved false, nothing changes |
 * | C04-3d | EP malformed | undefined, null, string, array, {}, missing / non-string / blank ids, missing / null answer, selected not a list | resolves (no rejection), not resolved, nothing changes |
 * | C04-3e | regression (R6) | in_progress A with only an ordinary pending card, no worker | exactly one follow-up per completed turn end (×3) |
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { LANE, LANE_DATA, laneWorld, mainNothingAbout, noFollowUp, oneFollowUp, settle, show, toldTask } from './task-lane/world.mjs'
import { BLOCK, REVIEW, START, STATUS, json } from './v4-support.mjs'

/** The C04 oracle (the lead's requirements) and the names of B03 / L02 it keeps. */
const C04 = Object.freeze({
  tool: Object.freeze({ blockOwn: 'taskboard_block_own', submitOwn: 'taskboard_submit_own', update: LANE.tool.update }),
  kind: 'userFeedback',
  code: Object.freeze({
    notOpen: 'QUESTION_NOT_OPEN', invalid: 'invalid-input', pending: 'OWNER_QUESTION_PENDING', stale: 'stale',
    closed: 'TASK_CLOSED', running: 'SESSIONS_STILL_RUNNING',
  }),
  field: Object.freeze({ hook: 'block.hook', reason: 'block.reason', taskId: 'taskId', expectedVersion: 'expectedVersion' }),
  blockIdPrefix: 'block:', reasonMax: 500,
  waitingForOwner: 'waiting_for_owner',
  isOpenKeys: Object.freeze(['cardId', 'questionId', 'sessionId', 'taskId']),
})
/** Test data only. */
const DATA = Object.freeze({
  reason: 'fbtest c04 等主人回答', mainReason: 'fbtest c04 main asks the owner',
  mainQuestion: (name) => 'fbtest c04 may ' + name + ' go ahead?',
  option: 'fbtest c04 yes', custom: 'fbtest c04 go on',
  astral: '😀', repeats: 3, farMs: 30 * 24 * 3_600_000, minuteMs: 60_000, yearMs: 365 * 24 * 3_600_000,
  worker: (name) => LANE_DATA.worker('c04-' + name),
  card: (id, n) => 'fbtest-c04-card-' + id + '-' + n, question: (n) => 'fbtest-c04-q-' + n,
  unknown: 'fbtest-c04-unknown',
})
/** A time hook instant far beyond every clock step of a case. */
const far = () => new Date(START + DATA.yearMs).toISOString()

const world = (t, options = {}) => laneWorld(t, { taskCards: true, waiting: true, ...options })
const sessionOf = (w, id) => w.core.sessionOf(id)
const stored = (w, id) => structuredClone(w.domain.stored().tasks.find((task) => task.id === id))
/** One card question number n filed in the fake's table by sessionId for taskId (open unless open is false). */
function file(w, { sessionId, taskId, n = 1, open = true }) {
  const q = { sessionId, taskId, cardId: DATA.card(taskId ?? 'main', n), questionId: DATA.question(n) }
  w.core.fileCard(q, open)
  return q
}
/** Task id's own Session files its own open card question number n. */
const fileOwn = (w, id, n = 1) => file(w, { sessionId: sessionOf(w, id), taskId: id, n })
const linked = (q) => ({ kind: C04.kind, cardId: q.cardId, questionId: q.questionId })
const block = (hook, reason = DATA.reason) => ({ reason, hook })
const answerOf = (q, extra = { custom: DATA.custom }) => ({ id: q.questionId, selected: [DATA.option], ...extra })
/** The R5 port call for question q, named under taskId (default its own task; its issuer is q.sessionId). */
const answered = (q, taskId = q.taskId, extra) => ({ taskId, sessionId: q.sessionId, cardId: q.cardId, questionId: q.questionId, answer: answerOf(q, extra) })

/** One own tool in task id's Session; a thrown refusal is read as the value {ok:false, code, field}. */
async function own(w, id, name, args) {
  try { return await w.tool(name, args, sessionOf(w, id)) } catch (error) {
    await settle()
    return { ok: false, code: error?.code, field: error?.field, thrown: String(error?.message ?? error) }
  }
}
const blockOwn = (w, id, args) => own(w, id, C04.tool.blockOwn, args)
/** Everything a refusal or a no-op may not change: the stored board, every lane and main's queue. */
const frozen = (w) => json({ doc: w.domain.stored(), lanes: w.core.lanes, main: w.core.main.calls })
function refused(out, code, field, label) {
  assert.equal(out?.ok, false, label + ': refused: ' + json(out))
  assert.equal(out.code, code, label + ': code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, label + ': field: ' + json(out))
}
/** Each [label, id, args, code, field] row is refused and writes nothing; every failing row is reported together. */
async function refusedRows(w, rows) {
  const failures = []
  for (const [label, id, args, code, field] of rows) {
    const before = frozen(w)
    try {
      refused(await blockOwn(w, id, args), code, field, label)
      assert.equal(frozen(w), before, label + ': nothing written')
    } catch (error) { failures.push(error.message.split('\n')[0]) }
  }
  assert.deepEqual(failures, [], 'rows not refused as required')
}
/** The stored block of R2 for question q: id "block:…", the reason, the linked hook with requestId = id, pending. */
function assertLinked(task, q, reason = DATA.reason) {
  assert.equal(task.status, STATUS.blocked, 'blocked: ' + json(task))
  assert.ok(String(task.block?.id).startsWith(C04.blockIdPrefix), 'block id: ' + json(task.block))
  assert.equal(task.block.reason, reason)
  assert.deepEqual(task.block.hook, { kind: C04.kind, requestId: task.block.id, card: { cardId: q.cardId, questionId: q.questionId } }, 'the hook: ' + json(task.block.hook))
  assert.equal(task.block.unlockedAt ?? null, null, 'pending: ' + json(task.block))
}
/** Task id blocks itself on its own question q (accepted); answers the stored task. */
async function blockOn(w, id, q, extra = {}) {
  const out = await blockOwn(w, id, { taskId: id, block: block(linked(q)), ...extra })
  assert.equal(out?.ok, true, 'precondition: ' + id + ' blocks on its own question: ' + json(out))
  const task = stored(w, id)
  assertLinked(task, q)
  return task
}
/** Main blocks task id with its own projected userFeedback question (B03's main form). */
const mainAsks = (w, id, name) => w.ok(C04.tool.update, { id, status: STATUS.blocked, block: { reason: DATA.mainReason, hook: { kind: C04.kind, question: { question: DATA.mainQuestion(name), options: [{ label: DATA.option }] } } } })
const projectedTexts = (w) => w.core.projected().map((q) => q.question?.question)
/** taskPort.feedbackAnswered as core would call it; answers its value as given. */
async function feedback(w, args) {
  assert.equal(typeof w.core.port?.feedbackAnswered, 'function', 'the board\'s port offers feedbackAnswered')
  const out = await w.core.port.feedbackAnswered(args)
  await settle()
  return out
}
/**
 * R5's answer {ok: true, resolved}: only those two members are the requirement's (a port answer may carry more, as
 * bindTaskSession's revision), so they are compared alone.
 */
async function resolves(w, args, resolved, label) {
  const out = await feedback(w, args)
  assert.deepEqual({ ok: out?.ok, resolved: out?.resolved }, { ok: true, resolved }, label + ': ' + json(out))
  return out
}
/** count completed turn ends of task id's own Session give no follow-up and tell main nothing of it. */
async function quietTurns(w, id, label, count = DATA.repeats) {
  const m = w.mark()
  for (let i = 0; i < count; i += 1) await w.taskTurn(id)
  const s = w.since(m)
  noFollowUp(s, id, label)
  mainNothingAbout(s, id, label)
}
/** A bound in_progress task with an idle worker attached. */
async function withWorker(w, name) {
  const id = await w.add(name)
  const worker = DATA.worker(name)
  await w.attach(id, worker, LANE_DATA.state.idle)
  return { id, worker }
}

// ------------------------------------------------------------------------------------------- R1/R2: acceptance

test('C04-B1 (DT all true, BVA expectedVersion = read version): A blocks on its own open card question: blocked with {id, reason, hook {userFeedback, requestId = id, card}}, version + 1, isOpen asked with A\'s Session; wakes nobody; nothing projected for A while main\'s own question on C is', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  const c = await toldTask(w, 'C')
  const q = fileOwn(w, a)
  const before = stored(w, a)
  const m = w.mark()
  const out = await blockOwn(w, a, { taskId: a, block: block(linked(q)), expectedVersion: before.version })
  assert.equal(out?.ok, true, 'accepted: ' + json(out))
  assert.equal(out.task?.status, STATUS.blocked, 'the answer carries A\'s card: ' + json(out))
  const after = stored(w, a)
  assertLinked(after, q)
  assert.equal(after.version, before.version + 1, 'version + 1')
  const asked = w.core.isOpenCalls.filter((args) => json(Object.keys(args ?? {}).sort()) === json(C04.isOpenKeys))
  assert.ok(asked.some((args) => args.sessionId === sessionOf(w, a) && args.taskId === a && args.cardId === q.cardId && args.questionId === q.questionId), 'isOpen asked with exactly A\'s Session, task, card and question: ' + json(w.core.isOpenCalls))
  const s = w.since(m)
  assert.deepEqual(s.lanes.filter((r) => r.wake === true), [], 'no waking record on any lane: ' + show(s))
  mainNothingAbout(s, a, 'the own block')
  assert.deepEqual(w.core.projected(), [], 'not projected into main\'s deck: ' + json(w.core.projected()))
  await mainAsks(w, c, 'C')
  assert.deepEqual(projectedTexts(w), [DATA.mainQuestion('C')], 'main\'s own question is projected; A\'s is not')
})

test('C04-B2 (DT isOpen false): a card question that is not A\'s own open one is QUESTION_NOT_OPEN on block.hook and writes nothing; control: A\'s own open question is accepted', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  const b = await toldTask(w, 'B')
  const [sA, sB] = [sessionOf(w, a), sessionOf(w, b)]
  const mine = fileOwn(w, a, 1)
  const rows = [
    ['an unknown card', { ...mine, cardId: DATA.unknown }],
    ['an unknown question of A\'s card', { ...mine, questionId: DATA.unknown }],
    ['B\'s own card question', fileOwn(w, b, 2)],
    ['main\'s card question', file(w, { sessionId: LANE_DATA.main, taskId: undefined, n: 3 })],
    ['B\'s Session\'s card for A\'s task', file(w, { sessionId: sB, taskId: a, n: 4 })],
    ['A\'s Session\'s card for B\'s task', file(w, { sessionId: sA, taskId: b, n: 5 })],
    // From the board's side every closed state is one partition: core's isOpen answers false.
    ['A\'s question no longer open (answered, queued, claimed, withdrawn or settled)', file(w, { sessionId: sA, taskId: a, n: 6, open: false })],
  ]
  await refusedRows(w, rows.map(([label, q]) => [label, a, { taskId: a, block: block(linked(q)) }, C04.code.notOpen, C04.field.hook]))
  await blockOn(w, a, mine)
})

test('C04-B2 (EP core without taskCards): any linked question is QUESTION_NOT_OPEN on block.hook, nothing written', async (t) => {
  const w = await world(t, { taskCards: false })
  assert.equal(w.core.instance.taskCards, undefined, 'harness: the member is absent')
  const a = await toldTask(w, 'A')
  const q = fileOwn(w, a)
  await refusedRows(w, [['no taskCards member', a, { taskId: a, block: block(linked(q)) }, C04.code.notOpen, C04.field.hook]])
})

test('C04-B3 (EP/BVA shape): main\'s projected form, an extra key, a missing, blank or non-string cardId / questionId are invalid-input on block.hook and write nothing', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  const q = fileOwn(w, a)
  const hook = linked(q)
  const without = (key) => { const copy = { ...hook }; delete copy[key]; return copy }
  const rows = [
    ['main\'s projected form', { kind: C04.kind, question: { question: DATA.mainQuestion('A') } }],
    ['main\'s form beside the ids', { ...hook, question: { question: DATA.mainQuestion('A') } }],
    ['an extra requestId', { ...hook, requestId: DATA.unknown }],
    ['an extra card', { ...hook, card: { cardId: q.cardId, questionId: q.questionId } }],
    ['an extra note', { ...hook, note: DATA.reason }],
    ['the stored form', { kind: C04.kind, requestId: DATA.unknown, card: { cardId: q.cardId, questionId: q.questionId } }],
    ['cardId missing', without('cardId')], ['questionId missing', without('questionId')],
    ['cardId empty', { ...hook, cardId: '' }], ['cardId blank', { ...hook, cardId: ' \t ' }],
    ['cardId a number', { ...hook, cardId: 42 }], ['cardId null', { ...hook, cardId: null }],
    ['questionId empty', { ...hook, questionId: '' }], ['questionId blank', { ...hook, questionId: '  ' }],
    ['questionId a number', { ...hook, questionId: 7 }], ['questionId an array', { ...hook, questionId: [q.questionId] }],
  ]
  await refusedRows(w, rows.map(([label, h]) => [label, a, { taskId: a, block: block(h) }, C04.code.invalid, C04.field.hook]))
  await blockOn(w, a, q)
})

test('C04-B4 (DT, B03 unchanged): stale versions, invalid reasons, a done task, a running worker, main\'s pending question and A\'s own pending question are refused with B03\'s codes and write nothing; reasons of 1 and 500 code points are accepted', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  const q = fileOwn(w, a)
  const v = stored(w, a).version
  const args = (extra = {}, reason = DATA.reason) => ({ taskId: a, block: block(linked(q), reason), ...extra })
  await refusedRows(w, [
    ['expectedVersion v − 1', a, args({ expectedVersion: v - 1 }), C04.code.stale, C04.field.expectedVersion],
    ['expectedVersion v + 1', a, args({ expectedVersion: v + 1 }), C04.code.stale, C04.field.expectedVersion],
    ['reason empty', a, args({}, ''), C04.code.invalid, C04.field.reason],
    ['reason blank', a, args({}, ' \n\t '), C04.code.invalid, C04.field.reason],
    ['reason 501 code points', a, args({}, DATA.astral.repeat(C04.reasonMax + 1)), C04.code.invalid, C04.field.reason],
  ])
  for (const [label, reason] of [['one', 'x'], ['max', DATA.astral.repeat(C04.reasonMax)]]) {
    const id = await toldTask(w, 'reason ' + label)
    const mine = fileOwn(w, id)
    const out = await blockOwn(w, id, { taskId: id, block: block(linked(mine), reason) })
    assert.equal(out?.ok, true, label + ': accepted: ' + json(out))
    assertLinked(stored(w, id), mine, reason)
  }
  const done = await toldTask(w, 'done')
  const doneQ = fileOwn(w, done)
  await w.ok(C04.tool.update, { id: done, status: STATUS.done })
  const { id: running, worker } = await withWorker(w, 'running')
  await w.setState(worker, LANE_DATA.state.running)
  const runningQ = fileOwn(w, running)
  const asked = await toldTask(w, 'asked')
  const askedQ = fileOwn(w, asked)
  await mainAsks(w, asked, 'asked')
  await refusedRows(w, [
    ['a done task', done, { taskId: done, block: block(linked(doneQ)) }, C04.code.closed, C04.field.taskId],
    ['a running worker', running, { taskId: running, block: block(linked(runningQ)) }, C04.code.running, undefined],
    ['main\'s pending userFeedback question', asked, { taskId: asked, block: block(linked(askedQ)) }, C04.code.pending, C04.field.taskId],
  ])
  // A's own pending linked question.
  await blockOn(w, a, q)
  const other = fileOwn(w, a, 2)
  await refusedRows(w, [
    ['own pending: a valid time hook', a, { taskId: a, block: BLOCK.time(far()) }, C04.code.pending, C04.field.taskId],
    ['own pending: another open own question', a, { taskId: a, block: block(linked(other)) }, C04.code.pending, C04.field.taskId],
    ['own pending: the same question again', a, { taskId: a, block: block(linked(q)) }, C04.code.pending, C04.field.taskId],
  ])
  const before = frozen(w)
  refused(await own(w, a, C04.tool.submitOwn, { taskId: a, review: REVIEW }), C04.code.pending, C04.field.taskId, 'submit_own while pending')
  assert.equal(frozen(w), before, 'submit_own: nothing written')
})

// ------------------------------------------------------------------------------------------------ R3: pending

test('C04-1 (ST acceptance): A pending on its own question: no follow-up at its completed turn ends, after 30 days, a restart and a re-attach; block id, hook, requestId and card link intact; still OWNER_QUESTION_PENDING; nothing projected', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  const q = fileOwn(w, a)
  await w.taskTurn(a)
  const initial = await blockOn(w, a, q)
  const intact = (label) => {
    const now = stored(w, a)
    assert.deepEqual([now.status, now.block], [STATUS.blocked, initial.block], label + ': block intact: ' + json(now.block))
    assert.deepEqual(w.core.projected(), [], label + ': nothing projected for A')
  }
  await quietTurns(w, a, 'pending')
  intact('turn ends')
  await w.advance(DATA.farMs)
  await quietTurns(w, a, '30 days later')
  intact('30 days later')
  const m = w.mark()
  for (let i = 0; i < DATA.repeats; i += 1) await w.mainTurn()
  mainNothingAbout(w.since(m), a, 'main\'s turn ends')
  noFollowUp(w.since(m), a, 'main\'s turn ends')
  await w.restart()
  intact('restarted')
  await quietTurns(w, a, 'after the restart')
  await w.advance(DATA.farMs)
  await quietTurns(w, a, 'after the restart and 30 more days')
  await w.reattach()
  await quietTurns(w, a, 'after a re-attach')
  intact('re-attached')
  const before = frozen(w)
  refused(await blockOwn(w, a, { taskId: a, block: BLOCK.time(far()) }), C04.code.pending, C04.field.taskId, 'block_own after the restart')
  assert.equal(frozen(w), before, 'nothing written')
})

// --------------------------------------------------------------------------------------- R4: worker overrides

test('C04-2 (ST acceptance): A pending on its own question; its worker waits then idles: A stays blocked with the same block, never waiting_for_owner, no follow-up; B\'s question answered resolves B only, never A', async (t) => {
  const w = await world(t)
  const { id: a, worker } = await withWorker(w, 'A')
  const q = fileOwn(w, a)
  const initial = await blockOn(w, a, q)
  const intact = (label) => {
    const now = stored(w, a)
    assert.deepEqual([now.status, now.block], [STATUS.blocked, initial.block], label + ': blocked, same block: ' + json(now))
    assert.notEqual(now.blockedReason, C04.waitingForOwner, label + ': not forced waiting_for_owner')
  }
  await w.setState(worker, LANE_DATA.state.waiting)
  intact('worker waiting')
  await quietTurns(w, a, 'worker waiting', 2)
  await w.setState(worker, LANE_DATA.state.idle)
  intact('worker idle again')
  await quietTurns(w, a, 'worker idle again', 2)

  const b = await toldTask(w, 'B')
  const qB = fileOwn(w, b)
  await blockOn(w, b, qB)
  const beforeA = frozen(w)
  await resolves(w, answered(qB, a), false, 'B\'s question under A\'s task resolves nothing')
  assert.equal(frozen(w), beforeA, 'nothing changed')
  await resolves(w, answered(qB), true, 'B\'s own answer resolves B')
  assert.ok(stored(w, b).block.unlockedAt != null, 'B unlocked')
  intact('after B\'s answer')
  assert.equal(stored(w, a).block.resolution ?? null, null, 'A has no resolution')
})

test('C04-2b (ST R4, main\'s projected kind): C blocked by main\'s userFeedback question; its worker waits then idles: the block and its question stand, never waiting_for_owner', async (t) => {
  const w = await world(t)
  const { id: c, worker } = await withWorker(w, 'C')
  await mainAsks(w, c, 'C')
  const initial = stored(w, c)
  for (const state of [LANE_DATA.state.waiting, LANE_DATA.state.idle]) {
    await w.setState(worker, state)
    const now = stored(w, c)
    assert.deepEqual([now.status, now.block], [STATUS.blocked, initial.block], state + ': same block: ' + json(now))
    assert.notEqual(now.blockedReason, C04.waitingForOwner, state + ': not forced waiting_for_owner')
    assert.deepEqual(projectedTexts(w), [DATA.mainQuestion('C')], state + ': main\'s question still projected')
  }
})

for (const [label, name, prepare] of [
  ['in_progress', 'plain', async () => {}],
  ['blocked on a time hook', 'timed', (w, id) => w.ok(C04.tool.update, { id, status: STATUS.blocked, block: BLOCK.time(far()) })],
]) {
  test('C04-2c (ST R4 unchanged, ' + label + '): a waiting worker on a unit without a pending userFeedback hook forces blocked waiting_for_owner; the wait\'s end gives in_progress', async (t) => {
    const w = await world(t)
    const { id, worker } = await withWorker(w, name)
    await prepare(w, id)
    await w.setState(worker, LANE_DATA.state.waiting)
    const waiting = stored(w, id)
    assert.deepEqual([waiting.status, waiting.blockedReason], [STATUS.blocked, C04.waitingForOwner], 'forced: ' + json(waiting))
    await w.setState(worker, LANE_DATA.state.idle)
    assert.equal(stored(w, id).status, STATUS.inProgress, 'back to in_progress: ' + json(stored(w, id)))
  })
}

test('C04-2d (ST R4 unchanged): a running worker still forces in_progress, also on a task pending on its own question', async (t) => {
  const w = await world(t)
  const { id: a, worker } = await withWorker(w, 'A')
  await blockOn(w, a, fileOwn(w, a))
  await w.setState(worker, LANE_DATA.state.running)
  assert.equal(stored(w, a).status, STATUS.inProgress, 'running forces in_progress: ' + json(stored(w, a)))
})

test('C04-2e (ST R4b): over the host\'s waiting_for_owner hold A blocks on its own card link; the worker idles: the link stands, no nudge; the answer to exactly that question resolves it with no board fact right after and the block no longer pending', async (t) => {
  const w = await world(t)
  const { id: a, worker } = await withWorker(w, 'A')
  await w.setState(worker, LANE_DATA.state.waiting)
  const held = stored(w, a)
  assert.deepEqual([held.status, held.blockedReason], [STATUS.blocked, C04.waitingForOwner], 'precondition: the host holds A blocked waiting_for_owner: ' + json(held))
  const q = fileOwn(w, a)
  const linkedBlock = await blockOn(w, a, q)
  await w.setState(worker, LANE_DATA.state.idle)
  const idle = stored(w, a)
  assert.deepEqual([idle.status, idle.block], [STATUS.blocked, linkedBlock.block], 'the worker idle: still blocked, the link unchanged: ' + json(idle))
  await quietTurns(w, a, 'linked over the hold, worker idle')

  const m = w.mark()
  await resolves(w, answered(q), true, 'exactly that question')
  await w.advance(DATA.minuteMs)
  const s = w.since(m)
  assert.deepEqual(s.lane(a), [], 'no board record on A\'s lane right after the answer: ' + show(s))
  mainNothingAbout(s, a, 'the answer')
  const after = stored(w, a)
  const unlocked = after.status === STATUS.blocked && after.block?.id === linkedBlock.block.id && typeof after.block?.unlockedAt === 'number'
  assert.ok(unlocked || after.status === STATUS.inProgress, 'no longer pending: blocked and unlocked, or in_progress: ' + json(after))
})

// ----------------------------------------------------------------------------------- R5: the answer's unlock

test('C04-3 (ST/DT acceptance): mismatched answers resolve nothing; A\'s own answer unlocks A once (resolution with the answer, still blocked, no board fact); its replay resolves nothing; then one follow-up per completed turn end; A may block on a new question', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  const b = await toldTask(w, 'B')
  const q = fileOwn(w, a)
  await w.taskTurn(a)
  const initial = await blockOn(w, a, q)
  const exact = answered(q)
  const rows = [
    ['another task', { ...exact, taskId: b }],
    ['an unknown task', { ...exact, taskId: DATA.unknown }],
    ['another Session (B\'s)', { ...exact, sessionId: sessionOf(w, b) }],
    ['main\'s Session', { ...exact, sessionId: LANE_DATA.main }],
    ['another card', { ...exact, cardId: DATA.card(a, 9) }],
    ['another question', { ...exact, questionId: DATA.question(9) }],
  ]
  for (const [label, args] of rows) {
    const before = frozen(w)
    await resolves(w, args, false, label)
    assert.equal(frozen(w), before, label + ': nothing changed')
  }
  const m = w.mark()
  await resolves(w, exact, true, 'A\'s own answer')
  const unlocked = stored(w, a)
  assert.equal(unlocked.status, STATUS.blocked, 'still blocked')
  assert.equal(unlocked.block.id, initial.block.id, 'the same block')
  assert.equal(typeof unlocked.block.unlockedAt, 'number', 'unlocked: ' + json(unlocked.block))
  const { resolution } = unlocked.block
  assert.equal(resolution?.kind, C04.kind, 'resolution kind: ' + json(resolution))
  assert.equal(typeof resolution.at, 'number', 'resolution at: ' + json(resolution))
  assert.deepEqual(resolution.answer, { selected: [DATA.option], custom: DATA.custom }, 'the owner\'s answer')
  await w.advance(DATA.minuteMs)
  let s = w.since(m)
  assert.deepEqual(s.lane(a), [], 'no board record on A\'s lane after the unlock: ' + show(s))
  mainNothingAbout(s, a, 'the unlock')

  const replay = frozen(w)
  await resolves(w, exact, false, 'the replay')
  await w.advance(DATA.minuteMs)
  assert.equal(frozen(w), replay, 'the replay changes nothing and queues nothing')

  for (let i = 1; i <= DATA.repeats; i += 1) {
    const mi = w.mark()
    await w.taskTurn(a)
    s = w.since(mi)
    oneFollowUp(w, s, a, 'completed turn end ' + i + ' after the unlock')
    mainNothingAbout(s, a, 'turn end ' + i)
  }
  const next = fileOwn(w, a, 2)
  const out = await blockOwn(w, a, { taskId: a, block: block(linked(next)) })
  assert.equal(out?.ok, true, 'an unlocked A blocks on a new own question: ' + json(out))
  const reblocked = stored(w, a)
  assertLinked(reblocked, next)
  assert.notEqual(reblocked.block.id, initial.block.id, 'a new request id')
})

test('C04-3b (BVA custom absent): an answer with selected only is stored as {selected}', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  const q = fileOwn(w, a)
  await blockOn(w, a, q)
  await resolves(w, answered(q, a, {}), true, 'selected only')
  assert.deepEqual(stored(w, a).block.resolution?.answer, { selected: [DATA.option] }, json(stored(w, a).block))
})

test('C04-3c (DT non-linked units): main\'s projected question by its own ids, an in_progress task, a time hook and a dropped task resolve nothing and change nothing', async (t) => {
  const w = await world(t)
  const c = await toldTask(w, 'C')
  await mainAsks(w, c, 'C')
  const [projected] = w.core.projected()
  assert.ok(projected?.cardId, 'harness: main\'s question is projected: ' + json(w.core.projected()))
  const projectedQ = projected.question?.id ?? projected.cardId
  const p = await toldTask(w, 'plain')
  const timed = await toldTask(w, 'timed')
  await w.ok(C04.tool.update, { id: timed, status: STATUS.blocked, block: BLOCK.time(far()) })
  const dropped = await toldTask(w, 'dropped')
  const qd = fileOwn(w, dropped)
  await blockOn(w, dropped, qd)
  await w.ok(C04.tool.update, { id: dropped, status: STATUS.dropped })
  const rows = [
    ['main\'s projected question', { taskId: c, sessionId: sessionOf(w, c), cardId: projected.cardId, questionId: projectedQ, answer: { id: projectedQ, selected: [DATA.option] } }],
    ['an in_progress task without a hook', answered(fileOwn(w, p))],
    ['a task blocked on a time hook', answered(fileOwn(w, timed))],
    ['a dropped task', answered(qd)],
  ]
  for (const [label, args] of rows) {
    const before = frozen(w)
    await resolves(w, args, false, label)
    assert.equal(frozen(w), before, label + ': nothing changed')
  }
  assert.equal(stored(w, c).block.unlockedAt ?? null, null, 'main\'s question still pending')
  assert.deepEqual(projectedTexts(w), [DATA.mainQuestion('C')], 'and still projected')
})

test('C04-3d (EP malformed): feedbackAnswered never rejects a malformed call: a refusal value or resolved false, nothing changes', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  const q = fileOwn(w, a)
  await blockOn(w, a, q)
  const exact = answered(q)
  const without = (key) => { const copy = { ...exact }; delete copy[key]; return copy }
  const rows = [
    ['undefined', undefined], ['null', null], ['a string', 'answer'], ['an array', [exact]], ['{}', {}],
    ['taskId missing', without('taskId')], ['taskId a number', { ...exact, taskId: 42 }], ['taskId blank', { ...exact, taskId: ' ' }],
    ['sessionId missing', without('sessionId')], ['cardId missing', without('cardId')], ['questionId null', { ...exact, questionId: null }],
    ['answer missing', without('answer')], ['answer null', { ...exact, answer: null }], ['answer.selected not a list', { ...exact, answer: { id: q.questionId, selected: DATA.option } }],
  ]
  for (const [label, args] of rows) {
    const before = frozen(w)
    let out
    await assert.doesNotReject(async () => { out = await feedback(w, args) }, label + ': no rejection')
    assert.ok(out !== null && typeof out === 'object' && out.resolved !== true, label + ': not resolved: ' + json(out))
    assert.ok(out.ok === false || (out.ok === true && out.resolved === false), label + ': a refusal value or resolved false: ' + json(out))
    assert.equal(frozen(w), before, label + ': nothing changed')
  }
  assert.equal(stored(w, a).block.unlockedAt ?? null, null, 'A still pending')
})

// --------------------------------------------------------------------------------------------- R6: regression

test('C04-3e (regression R6): an in_progress task with only an ordinary pending card and no worker gets exactly one follow-up per completed turn end (while its reminders last: three in vain, 2026-12-22)', async (t) => {
  const w = await world(t)
  const a = await toldTask(w, 'A')
  fileOwn(w, a)
  for (let i = 1; i < DATA.repeats; i += 1) {
    const m = w.mark()
    await w.taskTurn(a)
    const s = w.since(m)
    oneFollowUp(w, s, a, 'turn end ' + i)
    mainNothingAbout(s, a, 'turn end ' + i)
  }
  assert.equal(stored(w, a).status, STATUS.inProgress)
})
