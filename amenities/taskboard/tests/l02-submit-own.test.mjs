/**
 * L02 "Return review feedback to its issuer" (split task L02, DESIGN §41.1 L02; docs/plugins/fishball-taskboard.md Roles):
 * the lead's requirements of 2026-12-19. Written from the requirements alone (no product source of the new behaviour
 * read); techniques: EP, BVA, decision tables (DT) and state transitions (ST), each named on its case. Two harnesses:
 * the v4 unit harness (the board's real service, store and scheduler with an injected clock) driving the task table's
 * own entries (src/task-entries.js) for the exact boundaries and the card-state table, and the system world (a real DSH
 * with this package and the fake core offering registerTaskSetup, taskTools with the S02 guard, taskPort and core's
 * directed queue boardQueue.enqueueForTask restated from the requirement) for the acceptance rows and the routing.
 *
 * Requirement facts restated:
 * - taskboard_submit_own {taskId, review, expectedVersion?} is the third task operation: the caller's own task to
 *   awaiting_review with a NEW review id ("review:…", kind final) in one board write, by main's taskboard_update rules
 *   (card open at expectedVersion, the review record, the status table, procedure, attached work sessions); it declares
 *   no status or id (passing either, or any undeclared field, is invalid-input); another task's id is task-not-owned.
 *   The answer is {ok, task} with task = taskboard_read_own's card. It wakes nobody; a refusal writes nothing.
 * - The owner's Send back of a task WITH its own Session publishes its fact (key owner:<reviewId>, wake, quoting the
 *   feedback) only through boardQueue.enqueueForTask(taskId, …), never manager.enqueueWake; a failed publication is
 *   retried to the same lane. A task WITHOUT one keeps main (manager.enqueueWake). Step reviews route the same way.
 * - Replaying an old send back after a resubmission is refused (REVIEW_REPLACED; REVIEW_STATUS_CHANGED when not
 *   awaiting review); blank feedback is invalid-input feedback; neither queues anything. A still-pending send-back fact
 *   becomes obsolete once the task resubmits.
 *
 * Case matrix (measured input → observation points → expected result):
 * L02-U1 (BVA review texts) '', blank, 2001 code points (also blank-padded) → invalid-input on the member; non-string or
 *   missing member → invalid-input (on review or the member); 1 and 2000 code points (astral, padded) accepted and
 *   stored as main's taskboard_update stores the same review (a twin card).
 * L02-U2 (DT review shape) review missing / null / string / array / number, an extra key (note, kind, id) → review.
 * L02-U3 (ST card state) stale expectedVersion (v − 1, v + 1) → stale; the read version accepted; done / dropped →
 *   TASK_CLOSED; a task the board does not hold → not-found; a watching task → STATUS_TRANSITION_NOT_ALLOWED;
 *   in_progress and blocked accepted; a submission while awaiting_review re-files with a new review id (the lead,
 *   2026-12-19), after which the owner's Send back or Approve of the old id is REVIEW_REPLACED.
 * L02-U4 (DT procedure) a running and an unopened procedure → PROCEDURE_INCOMPLETE.
 * L02-U5 (DT work sessions) an attached worker running / waiting / unknown → refused with the code main's
 *   taskboard_update gives for the same card (one of its documented codes); an idle worker and the task Session's own
 *   running turn are no busy worker: accepted.
 * L02-U8 (ST owner question) blocked on main's unanswered userFeedback hook → OWNER_QUESTION_PENDING taskId, no write.
 * L02-U6 (EP guard) status (every status), id (own, B), note, hooks, kind → invalid-input naming the key; B's taskId
 *   and no taskId → task-not-owned; nothing written.
 * L02-U7 (ST, a task without its own Session) submit → owner Send back (main's wake owner:<r1> quoting the feedback,
 *   once; one activity line) → resubmit (r2 ≠ r1); the r1 send back again → REVIEW_REPLACED, blank feedback →
 *   invalid-input feedback; no second wake, nothing written.
 * L02-1 (acceptance; ST awaiting_review → in_progress → awaiting_review) A and B bound to their own Sessions: A submits
 *   (no wake, no queue call), the owner sends back "补截图 X" + a marker → one enqueueForTask(A, owner:<r1>) carrying
 *   the marker, never main, nothing for B; two main turns completing before A's lane delivers leave A's copy current and
 *   tell main nothing about A or the feedback; A resubmits with a new review id; no duplicate.
 * L02-2 (acceptance; EP) A's submit with B's taskId, without taskId, with status (awaiting_review, done, dropped) or id
 *   → refused, nothing written, no wake or queue call; A's tool set is exactly read_own, block_own and submit_own (no
 *   approve, no management tool); main has none of them.
 * L02-3 (acceptance; ST) the r1 send back again while in_progress → REVIEW_STATUS_CHANGED; the pending send-back fact
 *   becomes obsolete on resubmission; the r1 send back → REVIEW_REPLACED; empty / blank / missing feedback → 400
 *   feedback; the new review stays awaiting_review; no second queue call.
 * L02-4 (EP routing) a task without its own Session: Send back → main's enqueueWake (owner:<r>), no enqueueForTask.
 * L02-5 (BVA feedback, reviewId) feedback missing, '', blank, 501 code points → 400 feedback; reviewId missing or '' →
 *   400 reviewId, a whitespace-only id → 409 REVIEW_REPLACED (names no review); 1 and 500 code points accepted, each
 *   published once to its own task's lane.
 * L02-6 (ST retry) core refuses enqueueForTask: the send back stands and the board retries the same key to the same task
 *   (never main) until core accepts it, once.
 * L02-7 (EP) a step review of a bound task: Send back → enqueueForTask(task, owner:<recordId>), never main.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { until } from 'fishball-test-helpers/wait'
import { inputs, row } from './system/cases.mjs'
import { CARD_ANSWER, FAKE_CORE, FIXTURE, PLUGIN_ID, ROUTE, SEND_BACK, STATUS, TOOL, TOOLS, WAIT, codePoints } from './system/constants.mjs'
import { inReview, reviewStep, taskWith } from './system/procedures.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { BLOCK, PROCEDURE, SESSION_STATE, answer, v4World } from './v4-support.mjs'

// The table module imports DSH's own packages (peers), so it is imported bound to the current DSH like the row.
const { taskEntries } = await importBound(path.join(import.meta.dirname, '..', 'src', 'task-entries.js'))

/** The L02 oracle (the lead's requirements of 2026-12-19; docs Roles). */
const L02 = Object.freeze({
  tool: 'taskboard_submit_own', read: 'taskboard_read_own', block: 'taskboard_block_own',
  /** A02: the task table's fourth entry, the own watch of a watching task. */
  watch: 'taskboard_watch_own',
  /** B06: the task table's fifth entry, the own ordered requirement addition. */
  append: 'taskboard_append_own',
  /** U12: the task table's report entry, the task's own latest report. */
  report: 'taskboard_report_own',
  /** PS1-WORKER (2026-12-22): the task's request to its manager. */
  ask: 'taskboard_ask_project',
  /** G1 (2026-12-23): the task's give-up. */
  giveUp: 'taskboard_give_up_own',
  /** B07: the task table's sixth entry, the restricted own step sharing main's taskboard_step name. */
  step: 'taskboard_step',
  /** Declared fields; board tool fields are free JSON, never schema-required (the lead): a missing review is refused at run time. */
  parameters: Object.freeze(['expectedVersion', 'review', 'taskId']),
  reviewIdPrefix: 'review:', kind: 'final', textMax: 2000,
  code: Object.freeze({
    invalidInput: 'invalid-input', notFound: 'not-found', stale: 'stale', closed: 'TASK_CLOSED', notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
    incomplete: 'PROCEDURE_INCOMPLETE', notOwned: 'task-not-owned', required: 'task-id-required',
    /** The lead (2026-12-19), as taskboard_block_own: main's userFeedback question on the card is still unanswered. */
    ownerQuestion: 'OWNER_QUESTION_PENDING',
    statusChanged: SEND_BACK.code.statusChanged, replaced: SEND_BACK.code.replaced,
  }),
  /** The codes main's taskboard_update already gives for an attached work session in each state. */
  busy: Object.freeze({
    [SESSION_STATE.running]: Object.freeze(['SESSIONS_STILL_RUNNING', SEND_BACK.code.busy]),
    [SESSION_STATE.waiting]: Object.freeze(['SESSIONS_WAITING_FOR_OWNER', SEND_BACK.code.busy]),
    [SESSION_STATE.unknown]: Object.freeze(['SESSION_STATE_UNKNOWN', SEND_BACK.code.unavailable]),
  }),
  field: Object.freeze({ taskId: 'taskId', review: 'review', what: 'review.whatToReview', how: 'review.howToVerify', status: 'status', id: 'id', feedback: SEND_BACK.field, reviewId: 'reviewId' }),
  answerKeys: Object.freeze(['ok', 'task']),
  /** The send-back fact's dedupe key ends with owner:<reviewId> (the board's existing key). */
  sendBackKey: SEND_BACK.dedupeEnd,
  /** The fake core's receipts of a directed-queue call (harness vocabulary). */
  receipt: Object.freeze({ queued: FAKE_CORE.receipt.queued, refused: FAKE_CORE.refused }),
})
/** Test data and harness switches only. */
const DATA = Object.freeze({
  worldEnv: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' }),
  session: Object.freeze({ prefix: 'session-fbtest-l02-' }), callId: 'fbtest-l02-call',
  review: Object.freeze({ whatToReview: 'fbtest l02 the screenshots', howToVerify: 'fbtest l02 open each one' }),
  resubmitted: Object.freeze({ whatToReview: 'fbtest l02 the screenshots incl. X', howToVerify: 'fbtest l02 open X too' }),
  /** The owner's feedback of acceptance L02-1, with a distinctive marker per case. */
  feedback: (marker) => '补截图 X ' + marker,
  marker: () => 'fbtest-l02-' + FIXTURE.remoteSession(),
  /** An astral character: one code point, two UTF-16 units; a one-code-point text. */
  astral: '😀', oneCodePoint: '鱼',
  blank: ' \t\n ', note: 'fbtest l02 note',
  unknownTask: FIXTURE.oldId(202),
  /** How long a retried publication may take: the board's retry timer starts at 5 s and doubles (docs "Retries"). */
  retryMs: 2 * WAIT.untilMs,
})

/** A refusal {ok: false, code, field?}; code or field may list the accepted values; no card record. */
function assertRefusal(value, code, field) {
  assert.equal(value?.ok, false, 'refused: ' + json(value))
  if (Array.isArray(code)) assert.ok(code.includes(value.code), 'code one of ' + json(code) + ': ' + json(value))
  else assert.equal(value.code, code, 'code: ' + json(value))
  if (Array.isArray(field)) assert.ok(field.includes(value.field), 'field one of ' + json(field) + ': ' + json(value))
  else if (field !== undefined) assert.equal(value.field, field, 'field: ' + json(value))
  assert.ok(!Object.hasOwn(value, 'task'), 'no card in a refusal: ' + json(value))
}
/** The success answer: exactly {ok: true, task}. */
function assertAnswer(value) {
  assert.equal(value?.ok, true, 'accepted: ' + json(value))
  assert.deepEqual(Object.keys(value).sort(), [...L02.answerKeys].sort(), 'only ok and task: ' + json(Object.keys(value)))
}
/** A filed final review: a "review:" id, kind final and the given texts. */
function assertReview(review, texts) {
  assert.ok(String(review?.id).startsWith(L02.reviewIdPrefix), 'review id: ' + json(review))
  assert.deepEqual([review.kind, review.whatToReview, review.howToVerify], [L02.kind, texts.whatToReview, texts.howToVerify], json(review))
}
/** The board document without the record and activity of id, the revision and the wake bookkeeping. */
function othersOf(doc, id) {
  const { revision: _revision, wakes: _wakes, tasks = [], activity = {}, ...rest } = JSON.parse(json(doc))
  delete activity[id]
  return { ...rest, tasks: tasks.filter((t) => t.id !== id), activity }
}
/** How many activity lines of the card carry text. */
const linesWith = (task, text) => (task?.activity ?? []).filter((a) => String(a.text ?? '').includes(text)).length

// ------------------------------------------------------------------------- unit harness (injected clock, exact bounds)

const execOf = (agent) => ({ callId: DATA.callId, rootCallId: DATA.callId, agent, signal: new AbortController().signal })
/** One task entry's execute; a throw fails the case (the operation returns its refusals). */
async function execute(entry, args, agent) {
  try { return await entry.execute(args, execOf(agent)) } catch (error) { return assert.fail(entry.name + ' threw: ' + (error?.code ?? '') + ' ' + error?.message) }
}
/** The own entries of the task taskId from the default task table, for a task Session bound (by identity) to it. */
function ownPort(w, taskId) {
  const agent = Object.freeze({ id: DATA.session.prefix + taskId })
  const identity = Object.freeze({ role: FAKE_CORE.role.task, sessionId: agent.id, taskId })
  const entries = taskEntries({ service: w.service, agent, identity })
  const entry = (name) => { const found = entries.find((e) => e.name === name); assert.ok(found, name + ' in the task table: ' + json(entries.map((e) => e.name))); return found }
  return {
    id: taskId, agent,
    submit: (args) => execute(entry(L02.tool), args, agent),
    async read() { const out = await execute(entry(L02.read), { taskId }, agent); assert.equal(out?.ok, true, json(out)); return out.task },
  }
}
/** The submission arguments of port: its own taskId, the review and any extra members. */
const own = (port, review = DATA.review, extra = {}) => ({ taskId: port.id, review, ...extra })
const state = (w) => ({ doc: json(w.doc()), commits: w.commits.length, notices: w.notices.length })
/** port.submit(args) is refused (code, field) with no commit, no notice and the board document unchanged. */
async function refusedUnit(w, port, args, code, field) {
  await w.tick()
  const before = state(w)
  const out = await port.submit(args)
  assertRefusal(out, code, field)
  await w.tick()
  assert.deepEqual(state(w), before, 'nothing written')
  return out
}
const refusedTable = (w, port, rows) => inputs(rows, (label, args, code, field) => refusedUnit(w, port, args, code, field))
/**
 * port.submit(args) succeeds: {ok, task} = the own read, ONE commit, stored awaiting_review with a new final review
 * (texts), version + 1, nothing else on the board changed, and no notice naming the task across a stop.
 */
async function submitsUnit(w, port, args, texts) {
  await w.tick()
  const [doc, card, commits, mark] = [JSON.parse(json(w.doc())), await port.read(), w.commits.length, w.notices.length]
  const out = await port.submit(args)
  assertAnswer(out)
  assert.equal(w.commits.length, commits + 1, 'one board write')
  const after = await port.read()
  assert.deepEqual(out.task, after, 'the answer is the card taskboard_read_own shows')
  const stored = w.task(port.id)
  assert.equal(stored.status, STATUS.awaitingReview, json(stored))
  assertReview(after.review, texts)
  assert.notEqual(stored.review.id, card.review?.id, 'a new review id')
  assert.equal(stored.version, card.version + 1, 'version + 1')
  assert.deepEqual(othersOf(w.doc(), port.id), othersOf(doc, port.id), 'only the caller\'s card changes')
  await w.stop()
  assert.deepEqual(w.notices.slice(mark).filter((n) => String(n.text).includes(port.id)), [], 'a submission wakes nobody')
  return stored
}
/** Main's taskboard_update of a twin card with the same review: the texts it stores (the twin is dropped afterwards). */
async function mainStores(w, review) {
  const twin = await w.addOne('fbtest l02 twin')
  await w.ok({ id: twin, status: STATUS.awaitingReview, review })
  const { whatToReview, howToVerify } = w.task(twin).review
  await w.ok({ id: twin, status: STATUS.dropped })
  return { whatToReview, howToVerify }
}
/** One new task (in_progress unless extra says otherwise), its start wake spent; answers its own port. */
async function fresh(w, label, extra) {
  const port = ownPort(w, await w.addOne('fbtest l02 ' + label, extra))
  await w.stop()
  return port
}

test('L02-U1 BVA review texts: each member nonblank and 1..2000 code points after trimming; outside refused on that member, inside stored as main stores it', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'bva')
  const over = DATA.astral.repeat(L02.textMax + 1)
  const max = DATA.astral.repeat(L02.textMax)
  const pad = (s) => ' \t' + s + '\n '
  const rows = []
  for (const [member, field] of [['whatToReview', L02.field.what], ['howToVerify', L02.field.how]]) {
    const at = (value) => own(A, { ...DATA.review, [member]: value })
    const { [member]: _gone, ...missing } = DATA.review
    rows.push(
      [member + ' empty', at(''), L02.code.invalidInput, field],
      [member + ' blank', at(DATA.blank), L02.code.invalidInput, field],
      [member + ' 2001 code points', at(over), L02.code.invalidInput, field],
      [member + ' 2001 code points, blank-padded', at(pad('x'.repeat(L02.textMax + 1))), L02.code.invalidInput, field],
      // Not text at all, or absent: refused, on the record or the member.
      [member + ' a number', at(42), L02.code.invalidInput, [L02.field.review, field]],
      [member + ' null', at(null), L02.code.invalidInput, [L02.field.review, field]],
      [member + ' missing', own(A, missing), L02.code.invalidInput, [L02.field.review, field]],
    )
  }
  await refusedTable(w, A, rows)
  await inputs([
    ['1 code point each', { whatToReview: 'x', howToVerify: DATA.oneCodePoint }],
    ['1 code point each, blank-padded', { whatToReview: pad('x'), howToVerify: pad(DATA.oneCodePoint) }],
    ['2000 code points each (4000 UTF-16 units)', { whatToReview: max, howToVerify: max }],
    ['2000 code points each, blank-padded', { whatToReview: pad(max), howToVerify: pad(max) }],
  ], async (label, review) => {
    const port = await fresh(w, label)
    const expected = await mainStores(w, review)
    assert.ok(codePoints(expected.whatToReview.trim()) <= L02.textMax, 'test data within the bound')
    await submitsUnit(w, port, own(port, review), expected)
  })
})

test('L02-U2 DT review shape: a record of exactly whatToReview and howToVerify; anything else is refused on review', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'shape')
  await refusedTable(w, A, [
    ['review missing', { taskId: A.id }, L02.code.invalidInput, L02.field.review],
    ['review null', own(A, null), L02.code.invalidInput, L02.field.review],
    ['review a string', own(A, DATA.review.whatToReview), L02.code.invalidInput, L02.field.review],
    ['review an array', own(A, [DATA.review]), L02.code.invalidInput, L02.field.review],
    ['review a number', own(A, 42), L02.code.invalidInput, L02.field.review],
    ['review with an extra note', own(A, { ...DATA.review, note: DATA.note }), L02.code.invalidInput, L02.field.review],
    ['review with its own kind', own(A, { ...DATA.review, kind: L02.kind }), L02.code.invalidInput, L02.field.review],
    ['review with its own id', own(A, { ...DATA.review, id: L02.reviewIdPrefix + 'fbtest' }), L02.code.invalidInput, L02.field.review],
  ])
  await submitsUnit(w, A, own(A), DATA.review)
})

test('L02-U3 ST card state: open at expectedVersion, from in_progress or blocked, re-filed while awaiting_review; stale, closed, unknown and watching are refused', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'state')
  const v = w.task(A.id).version
  await refusedTable(w, A, [
    ['expectedVersion v − 1', own(A, DATA.review, { expectedVersion: v - 1 }), L02.code.stale],
    ['expectedVersion v + 1', own(A, DATA.review, { expectedVersion: v + 1 }), L02.code.stale],
  ])
  const first = await submitsUnit(w, A, own(A, DATA.review, { expectedVersion: v }), DATA.review)
  // The lead (2026-12-19): a submission while awaiting_review re-files as taskboard_update does, with a NEW review id;
  // the owner's decision on the old id is then REVIEW_REPLACED and writes nothing.
  const refiled = await submitsUnit(w, A, own(A, DATA.resubmitted), DATA.resubmitted)
  assert.notEqual(refiled.review.id, first.review.id, 'a new review id')
  const before = json(w.doc())
  await inputs([
    ['Send back of the old id', () => w.service.sendBack({ taskId: A.id, reviewId: first.review.id, feedback: DATA.note })],
    ['Approve of the old id', () => w.service.approve({ taskId: A.id, expectedVersion: w.task(A.id).version, reviewId: first.review.id })],
  ], async (label, decide) => {
    const out = await answer(decide)
    assert.deepEqual([out?.ok, out?.code], [false, L02.code.replaced], json(out))
  })
  assert.equal(json(w.doc()), before, 'nothing written')

  const blocked = await fresh(w, 'blocked', { status: STATUS.blocked, block: BLOCK.time() })
  await submitsUnit(w, blocked, own(blocked), DATA.review)

  const closed = []
  for (const status of [STATUS.done, STATUS.dropped]) {
    const port = await fresh(w, status)
    await w.ok({ id: port.id, status })
    closed.push([status + ' card', port, L02.code.closed])
  }
  const watching = ownPort(w, await w.watching('fbtest l02 watching'))
  await inputs([
    ...closed,
    ['a task the board does not hold', ownPort(w, DATA.unknownTask), L02.code.notFound],
    ['a watching task', watching, L02.code.notAllowed],
  ], (label, port, code) => refusedUnit(w, port, own(port), code))
})

test('L02-U4 DT procedure: a running or an unopened procedure is PROCEDURE_INCOMPLETE', async (t) => {
  const w = await v4World(t)
  await inputs([
    ['running: stage 1 open', { status: STATUS.inProgress, procedure: PROCEDURE() }],
    ['unopened: blocked on a far time hook', { status: STATUS.blocked, block: BLOCK.time(), procedure: PROCEDURE([['A']]) }],
  ], async (label, extra) => {
    const port = await fresh(w, label, extra)
    await refusedUnit(w, port, own(port), L02.code.incomplete)
  })
})

test('L02-U5 DT work sessions: a running, waiting or unknown attached worker refuses with main\'s own code; an idle worker and the task Session\'s own running turn do not', async (t) => {
  const w = await v4World(t)
  await inputs([SESSION_STATE.running, SESSION_STATE.waiting, SESSION_STATE.unknown].map((s) => [s]), async (sessionState) => {
    const port = await fresh(w, sessionState + ' worker')
    await w.attach(port.id, { state: sessionState })
    await w.tick()
    const main = await w.update({ id: port.id, status: STATUS.awaitingReview, review: DATA.review })
    assert.equal(main?.ok, false, 'precondition: main\'s update refuses too: ' + json(main))
    assert.ok(L02.busy[sessionState].includes(main.code), 'main\'s documented code: ' + json(main))
    await refusedUnit(w, port, own(port), main.code)
  })
  const idle = await fresh(w, 'idle worker')
  await w.attach(idle.id, { state: SESSION_STATE.idle })
  await submitsUnit(w, idle, own(idle), DATA.review)

  // The caller's own turn is in progress while it calls the tool: its task Session is no attached work session.
  const self = await fresh(w, 'own turn')
  const bound = await w.service.taskPort.bindTaskSession({ taskId: self.id, taskSessionId: self.agent.id })
  assert.equal(bound?.ok, true, 'precondition: bound to its own Session: ' + json(bound))
  w.states[self.agent.id] = SESSION_STATE.running
  await submitsUnit(w, self, own(self), DATA.review)
})

test('L02-U8 ST owner question: while main\'s userFeedback block on the card is unanswered, a submission is OWNER_QUESTION_PENDING on taskId and writes nothing', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'owner question')
  await w.ok({ id: A.id, status: STATUS.blocked, block: BLOCK.feedback() })
  await inputs([
    ['a valid review', own(A)],
    ['a valid review at the read version', own(A, DATA.review, { expectedVersion: w.task(A.id).version })],
  ], (label, args) => refusedUnit(w, A, args, L02.code.ownerQuestion, L02.field.taskId))
  assert.equal(w.task(A.id).status, STATUS.blocked, 'still blocked on the question')
})

test('L02-U6 EP guard: status, id and every undeclared field are invalid-input naming the key; another task\'s or no taskId is task-not-owned; nothing written', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'guard A')
  const B = await fresh(w, 'guard B')
  await refusedTable(w, A, [
    ...Object.values(STATUS).map((status) => ['status ' + status, own(A, DATA.review, { status }), L02.code.invalidInput, L02.field.status]),
    ['id of A', own(A, DATA.review, { id: A.id }), L02.code.invalidInput, L02.field.id],
    ['id of B', own(A, DATA.review, { id: B.id }), L02.code.invalidInput, L02.field.id],
    ['note', own(A, DATA.review, { note: DATA.note }), L02.code.invalidInput, 'note'],
    ['hooks', own(A, DATA.review, { hooks: [] }), L02.code.invalidInput, 'hooks'],
    ['kind', own(A, DATA.review, { kind: L02.kind }), L02.code.invalidInput, 'kind'],
    ['B\'s taskId', own(B), L02.code.notOwned],
    ['no taskId', { review: DATA.review }, L02.code.notOwned],
  ])
  assert.equal(w.task(B.id).status, STATUS.inProgress, 'B is untouched')
  await submitsUnit(w, A, own(A), DATA.review)
})

test('L02-U7 ST without its own Session: submit, the owner\'s Send back wakes main once (owner:<r1>, quoting the feedback), resubmit with a new review id; the r1 send back and blank feedback are refused and queue nothing', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'resubmit')
  const first = await submitsUnit(w, A, own(A), DATA.review)
  const mark = w.notices.length
  const feedback = DATA.feedback(DATA.marker())
  const back = await answer(() => w.service.sendBack({ taskId: A.id, reviewId: first.review.id, feedback }))
  assert.equal(back?.ok, true, 'Send back: ' + json(back))
  await w.stop()
  const keyed = (reviewId) => w.notices.slice(mark).filter((n) => String(n.dedupeKey).endsWith(L02.sendBackKey(reviewId)))
  const wakes = keyed(first.review.id)
  assert.equal(wakes.length, 1, 'one main wake: ' + json(w.notices.slice(mark)))
  assert.deepEqual([wakes[0].wake, String(wakes[0].text).includes(JSON.stringify(feedback))], [true, true], 'waking, quoting the feedback: ' + json(wakes[0]))
  const back1 = w.view(A.id)
  assert.deepEqual([back1.status, back1.review ?? null, linesWith(back1, feedback)], [STATUS.inProgress, null, 1], 'in_progress, review closed, one decision line: ' + json(back1))

  const second = await submitsUnit(w, A, own(A, DATA.resubmitted), DATA.resubmitted)
  assert.notEqual(second.review.id, first.review.id, 'the resubmission has its own review id')
  await w.tick()
  const before = state(w)
  await inputs([
    ['the r1 send back again', { reviewId: first.review.id, feedback }, L02.code.replaced],
    ['blank feedback on r2', { reviewId: second.review.id, feedback: DATA.blank }, L02.code.invalidInput, L02.field.feedback],
    ['empty feedback on r2', { reviewId: second.review.id, feedback: '' }, L02.code.invalidInput, L02.field.feedback],
  ], async (label, body, code, field) => {
    const out = await answer(() => w.service.sendBack({ taskId: A.id, ...body }))
    assert.equal(out?.ok, false, json(out))
    assert.equal(out.code, code, json(out))
    if (field !== undefined) assert.equal(out.field, field, json(out))
  })
  await w.stop()
  assert.equal(json(w.doc()), before.doc, 'nothing written')
  assert.deepEqual([keyed(first.review.id).length, keyed(second.review.id).length], [1, 0], 'no second wake')
  assert.deepEqual([w.task(A.id).status, w.task(A.id).review.id], [STATUS.awaitingReview, second.review.id])
})

// ---------------------------------------------------------------------------------- system world (acceptance)

const world = sharedWorld('tb-l02', { env: DATA.worldEnv })

/** A task Session as core makes one: a new DSH session bound to taskId through the board's port, its task setups run. */
async function taskSession(tb, taskId) {
  const sessionId = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId, taskId })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session: ' + json(bound))
  return sessionId
}
/** A quiet task (blocked on a far hook) bound to its own task Session: {id, session}. */
async function boundTask(tb, label) {
  const id = await tb.addBlocked(FIXTURE.title(label))
  return { id, session: await taskSession(tb, id) }
}
/** One own tool executed in the task Session's scope: {value} or {threw} (the S02 guard throws its refusal). */
async function ownTool(tb, sessionId, name, args) {
  const out = await tb.call('tool', { sessionId, name, args })
  assert.ok(!out.missing, name + ' is registered in the task Session')
  return out
}
/** A's own submission is accepted: {ok, task} awaiting_review with a new final review of texts; answers its id. */
async function submitted(tb, t, texts) {
  const out = await ownTool(tb, t.session, L02.tool, { taskId: t.id, review: texts })
  assert.ok(!out.threw, 'not thrown: ' + json(out.threw))
  assertAnswer(out.value)
  assert.equal(out.value.task.status, STATUS.awaitingReview, json(out.value.task))
  assertReview(out.value.task.review, texts)
  return out.value.task.review.id
}
/** A thrown S02 refusal or a returned one. */
function refusedOut(out, code, field) {
  if (out.threw) return assert.equal(out.threw.code, code, 'thrown refusal: ' + json(out.threw))
  assertRefusal(out.value, code, field)
}
const marks = async (tb) => ({ notices: await tb.noticeMark(), queue: await tb.call('coreTaskQueueCount') })
/** Every enqueueForTask call since from: {taskId, events, receipt}. */
const queued = (tb, from) => tb.call('coreTaskQueue', { from })
const keyed = (reviewId) => (event) => String(event?.key).endsWith(L02.sendBackKey(reviewId))
/** The calls whose events carry the send-back fact of reviewId. */
const callsFor = (calls, reviewId) => calls.filter((c) => c.events.some(keyed(reviewId)))
/** Main's notices (manager.enqueueWake or notify) of the send-back fact of reviewId since from. */
const mainFacts = async (tb, from, reviewId) => (await tb.notices(from)).filter((n) => String(n.dedupeKey).endsWith(L02.sendBackKey(reviewId)))
const sendBack = (tb, body) => tb.post(SEND_BACK.route, body)
/** The owner's accepted Send back: 200, the task in_progress. */
async function sentBack(tb, taskId, reviewId, feedback) {
  const r = await sendBack(tb, { taskId, reviewId, feedback })
  assert.deepEqual([r.status, r.json?.ok, r.json?.task?.status], [ROUTE.status.ok, true, STATUS.inProgress], 'Send back accepted: ' + r.text)
}
/** Waits until a call since from carries the send-back fact of reviewId with receipt; answers those calls. */
async function queuedFor(tb, from, reviewId, receipt = L02.receipt.queued, ms = WAIT.untilMs) {
  let calls = []
  const ok = await until(async () => { calls = callsFor(await queued(tb, from), reviewId); return calls.some((c) => c.receipt === receipt) }, ms, WAIT.pollMs)
  assert.ok(ok, 'enqueueForTask received owner:' + reviewId + ' (' + receipt + '): ' + json(await queued(tb, from)) + '; main: ' + json(await mainFacts(tb, 0, reviewId)))
  return calls
}
/** The one event of the send-back fact of reviewId in call. */
function factIn(call, reviewId) {
  const events = call.events.filter(keyed(reviewId))
  assert.equal(events.length, 1, 'one fact per call: ' + json(call.events))
  return events[0]
}
/** The task lane record of reviewId's fact, judged by the board's view ({current, obsolete, text}). */
const laneRecord = async (tb, taskId, reviewId) => (await tb.call('coreTaskLane', { taskId })).find(keyed(reviewId))
/** The fact (or its presentation) quotes text. */
async function quotes(tb, event, taskId, reviewId, text) {
  const record = await laneRecord(tb, taskId, reviewId)
  assert.ok(String(event.summary).includes(text), 'the fact quotes the complete feedback: ' + json({ event, record }))
  assert.ok(String(record?.text).includes(text), 'the task lane copy quotes the complete feedback: ' + json({ event, record }))
}
/** A refused Send back changes nothing: the status, version and review of the task. */
async function refusedSendBack(tb, taskId, body, status, code, field) {
  const before = await tb.task(taskId)
  const r = await sendBack(tb, body)
  assert.deepEqual([r.status, r.json?.ok, r.json?.code], [status, false, code], 'refusal of ' + json(body) + ': ' + r.text)
  if (field !== undefined) assert.equal(r.json?.field, field, 'field of ' + json(body) + ': ' + r.text)
  const after = await tb.task(taskId)
  assert.deepEqual([after.status, after.version, after.review?.id ?? null], [before.status, before.version, before.review?.id ?? null], 'nothing changed')
}

row(world, 'L02-1', 'submit, send back, resubmit', 'ST awaiting_review → in_progress → awaiting_review: A (own Session) submits without any wake; the owner\'s Send back "补截图 X" reaches only A\'s directed queue, once, never main or B; A resubmits with a new review id and nothing is queued twice', async (tb) => {
  const A = await boundTask(tb, 'l02 A')
  const B = await boundTask(tb, 'l02 B')
  await tb.quiet()
  const m = await marks(tb)
  const r1 = await submitted(tb, A, DATA.review)
  await tb.quiet()
  assert.deepEqual(await queued(tb, m.queue), [], 'a submission queues nothing for any task')
  assert.deepEqual(await tb.noticesOf(A.id, m.notices), [], 'and tells main nothing')

  const marker = DATA.marker()
  const feedback = DATA.feedback(marker)
  await sentBack(tb, A.id, r1, feedback)
  await queuedFor(tb, m.queue, r1)
  // The lead (2026-12-19): main turns completing BEFORE A's lane delivers (the fake never delivers to a task Session)
  // neither wake main about A nor make A's copy stale.
  await tb.ownerTurn()
  await tb.ownerTurn()
  const held = await laneRecord(tb, A.id, r1)
  assert.deepEqual([held?.current, held?.obsolete], [true, false], 'A\'s copy stays current across main\'s turns: ' + json(held))
  const calls = await queued(tb, m.queue)
  const sent = callsFor(calls, r1)
  assert.equal(sent.length, 1, 'published once: ' + json(calls))
  assert.deepEqual([sent[0].taskId, sent[0].receipt], [A.id, L02.receipt.queued], 'to A\'s own lane')
  const fact = factIn(sent[0], r1)
  assert.deepEqual([fact.source, fact.wake], [PLUGIN_ID, true], 'a waking board fact: ' + json(fact))
  await quotes(tb, fact, A.id, r1, marker)
  assert.deepEqual(calls.filter((c) => c.taskId !== A.id), [], 'B (or any other task) gets nothing')
  assert.deepEqual(await mainFacts(tb, m.notices, r1), [], 'manager.enqueueWake never receives it')
  // Checked last (after the resubmission) so the rest of the row is observed too.
  const mainSaw = (await tb.notices(m.notices)).filter((n) => String(n.text).includes(marker) || String(n.text).includes(A.id))
  const back = await tb.task(A.id)
  assert.deepEqual([back.status, back.review ?? null, linesWith(back, feedback)], [STATUS.inProgress, null, 1], 'in_progress, review closed, one decision line: ' + json(back))

  const r2 = await submitted(tb, A, DATA.resubmitted)
  assert.notEqual(r2, r1, 'the resubmission has its own review id')
  await tb.quiet()
  const after = await queued(tb, m.queue)
  assert.deepEqual([callsFor(after, r1).length, callsFor(after, r2).length], [1, 0], 'no duplicate, and the resubmission queues nothing: ' + json(after))
  assert.deepEqual(after.filter((c) => c.taskId === B.id), [], 'B gets nothing')
  assert.equal((await tb.task(B.id)).status, STATUS.blocked, 'B is untouched')
  assert.deepEqual(mainSaw, [], 'main never hears of A or its feedback (no enqueueWake mentioning A or X)')
  assert.deepEqual(await tb.noticesOf(A.id, m.notices), [], 'and still nothing after the resubmission')
})

row(world, 'L02-2', 'refusals and tool set', 'EP: A\'s submit with B\'s taskId, no taskId, a status (awaiting_review, done, dropped) or an id is refused and writes, wakes and queues nothing; a task sees exactly the own read, block, submit and (A02) watch (no approve), main none of them', async (tb) => {
  const A = await boundTask(tb, 'l02 A')
  const B = await boundTask(tb, 'l02 B')
  await tb.quiet()
  const m = await marks(tb)
  const snapshot = async () => ({ stored: json(await tb.storedBoard()), card: json((await ownTool(tb, A.session, L02.read, { taskId: A.id })).value) })
  await inputs([
    ['B\'s taskId', { taskId: B.id, review: DATA.review }, L02.code.notOwned],
    ['no taskId', { review: DATA.review }, L02.code.required],
    ['no review', { taskId: A.id }, L02.code.invalidInput, L02.field.review],
    ['status awaiting_review', { taskId: A.id, review: DATA.review, status: STATUS.awaitingReview }, L02.code.invalidInput, L02.field.status],
    ['status done', { taskId: A.id, review: DATA.review, status: STATUS.done }, L02.code.invalidInput, L02.field.status],
    ['status dropped', { taskId: A.id, review: DATA.review, status: STATUS.dropped }, L02.code.invalidInput, L02.field.status],
    ['id of A', { taskId: A.id, review: DATA.review, id: A.id }, L02.code.invalidInput, L02.field.id],
    ['id of B', { taskId: A.id, review: DATA.review, id: B.id }, L02.code.invalidInput, L02.field.id],
  ], async (label, args, code, field) => {
    const before = await snapshot()
    refusedOut(await ownTool(tb, A.session, L02.tool, args), code, field)
    assert.deepEqual(await snapshot(), before, 'nothing written')
  })
  await tb.quiet()
  assert.deepEqual(await queued(tb, m.queue), [], 'no queue call')
  assert.deepEqual([...await tb.noticesOf(A.id, m.notices), ...await tb.noticesOf(B.id, m.notices)], [], 'no notice or wake')
  assert.deepEqual([(await tb.task(A.id)).status, (await tb.task(B.id)).status], [STATUS.blocked, STATUS.blocked])

  const params = await tb.call('toolParameters', { sessionId: A.session, name: L02.tool })
  assert.deepEqual(Object.keys(params?.properties ?? {}).sort(), [...L02.parameters], json(params))
  const ownTools = [L02.read, L02.block, L02.tool, L02.watch, L02.append, L02.report, L02.ask, L02.giveUp, L02.step]
  const names = [...new Set([...TOOLS, ...ownTools])]
  assert.deepEqual(await tb.call('visibleTools', { sessionId: A.session, names }), Object.fromEntries(names.map((n) => [n, ownTools.includes(n)])), 'a task: the own read, block, submit, (A02) watch, (B06) append, (U12) report and (B07) own step only')
  assert.deepEqual(await tb.call('visibleTools', { sessionId: tb.manager, names }), Object.fromEntries(names.map((n) => [n, TOOLS.includes(n)])), 'main: the eleven tools (own append and step included), no own-only tool')
  assert.deepEqual([...new Set((await tb.call('coreTaskRoles')).taskTools)].sort(), [...ownTools].sort(), 'every task tool registration (no approve operation exists)')
})

row(world, 'L02-3', 'replay and blank feedback', 'ST: the r1 send back again is REVIEW_STATUS_CHANGED while in_progress; the pending fact becomes obsolete when A resubmits; then the r1 send back is REVIEW_REPLACED and empty, blank or missing feedback 400 feedback; r2 stays awaiting_review and nothing is queued twice', async (tb) => {
  const A = await boundTask(tb, 'l02 replay')
  await tb.quiet()
  const m = await marks(tb)
  const r1 = await submitted(tb, A, DATA.review)
  const feedback = DATA.feedback(DATA.marker())
  await sentBack(tb, A.id, r1, feedback)
  await queuedFor(tb, m.queue, r1)
  await refusedSendBack(tb, A.id, { taskId: A.id, reviewId: r1, feedback }, ROUTE.status.conflict, L02.code.statusChanged)
  const pending = await laneRecord(tb, A.id, r1)
  assert.equal(pending?.obsolete, false, 'control: the pending fact is not obsolete before the resubmission: ' + json(pending))

  const r2 = await submitted(tb, A, DATA.resubmitted)
  const stale = await laneRecord(tb, A.id, r1)
  assert.deepEqual([stale?.obsolete, stale?.current], [true, false], 'the undelivered send-back fact is obsolete once A resubmits: ' + json(stale))
  await inputs([
    ['the r1 send back', { reviewId: r1, feedback }, ROUTE.status.conflict, L02.code.replaced],
    ['empty feedback', { reviewId: r2, feedback: '' }, ROUTE.status.badRequest, L02.code.invalidInput, L02.field.feedback],
    ['blank feedback', { reviewId: r2, feedback: DATA.blank }, ROUTE.status.badRequest, L02.code.invalidInput, L02.field.feedback],
    ['missing feedback', { reviewId: r2 }, ROUTE.status.badRequest, L02.code.invalidInput, L02.field.feedback],
  ], (label, body, status, code, field) => refusedSendBack(tb, A.id, { taskId: A.id, ...body }, status, code, field))
  await tb.quiet()
  const now = await tb.task(A.id)
  assert.deepEqual([now.status, now.review?.id], [STATUS.awaitingReview, r2], 'the new review stays pending')
  const calls = await queued(tb, m.queue)
  assert.deepEqual([calls.length, callsFor(calls, r1).length, callsFor(calls, r2).length], [1, 1, 0], 'only the first send back was queued: ' + json(calls))
  assert.deepEqual([...await mainFacts(tb, m.notices, r1), ...await mainFacts(tb, m.notices, r2)], [], 'never main')
})

row(world, 'L02-4', 'no own Session', 'EP: a task without its own Session keeps the pre-L02 routing: its Send back wakes main through manager.enqueueWake (owner:<reviewId>, quoting the feedback) and nothing goes to enqueueForTask', async (tb) => {
  const id = await tb.addBlocked(FIXTURE.title('l02 unbound'))
  await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview, review: DATA.review })
  const reviewId = (await tb.task(id)).review.id
  await tb.quiet()
  const m = await marks(tb)
  const marker = DATA.marker()
  await sentBack(tb, id, reviewId, DATA.feedback(marker))
  assert.ok(await until(async () => (await mainFacts(tb, m.notices, reviewId)).length > 0, WAIT.untilMs, WAIT.pollMs), 'main receives the fact')
  await tb.quiet()
  const facts = await mainFacts(tb, m.notices, reviewId)
  assert.equal(facts.length, 1, 'once: ' + json(facts))
  assert.deepEqual([facts[0].wake, String(facts[0].text).includes(marker)], [true, true], 'waking, quoting the feedback: ' + json(facts[0]))
  assert.deepEqual(await queued(tb, m.queue), [], 'no directed queue call')
})

row(world, 'L02-5', 'feedback and reviewId bounds', 'BVA: feedback missing, empty or blank and reviewId missing or empty are 400 invalid-input on that field, a blank reviewId REVIEW_REPLACED, none queues anything; 1, 500, 501 and 620 code points (blank-padded, astral, multibyte) are accepted and published once to the task\'s own lane with the complete trimmed feedback (no length cap)', async (tb) => {
  const A = await boundTask(tb, 'l02 bounds A')
  const C = await boundTask(tb, 'l02 bounds C')
  const D = await boundTask(tb, 'l02 bounds D')
  const E = await boundTask(tb, 'l02 bounds E')
  const rA = await submitted(tb, A, DATA.review)
  const rC = await submitted(tb, C, DATA.review)
  const rD = await submitted(tb, D, DATA.review)
  const rE = await submitted(tb, E, DATA.review)
  await tb.quiet()
  const m = await marks(tb)
  const valid = DATA.feedback(DATA.marker())
  const bad = (status, field) => [status === undefined ? ROUTE.status.badRequest : status, L02.code.invalidInput, field]
  await inputs([
    ['feedback missing', { reviewId: rA }, ...bad(undefined, L02.field.feedback)],
    ['feedback empty', { reviewId: rA, feedback: '' }, ...bad(undefined, L02.field.feedback)],
    ['feedback blank', { reviewId: rA, feedback: DATA.blank }, ...bad(undefined, L02.field.feedback)],
    ['reviewId missing', { feedback: valid }, ...bad(undefined, L02.field.reviewId)],
    ['reviewId empty', { reviewId: '', feedback: valid }, ...bad(undefined, L02.field.reviewId)],
    // The lead (2026-12-19, the existing owner-route contract): a whitespace-only id names no review: REVIEW_REPLACED.
    ['reviewId blank', { reviewId: DATA.blank, feedback: valid }, ROUTE.status.conflict, L02.code.replaced],
  ], (label, body, status, code, field) => refusedSendBack(tb, A.id, { taskId: A.id, ...body }, status, code, field))
  await tb.quiet()
  assert.deepEqual(await queued(tb, m.queue), [], 'no refusal queues anything')

  const max = DATA.astral.repeat(CARD_ANSWER.legacyMax)
  const boundary = CARD_ANSWER.make('l02 501', CARD_ANSWER.legacyMax + 1)
  const long = CARD_ANSWER.make('l02 long')
  await inputs([
    ['1 code point', A, rA, DATA.oneCodePoint, DATA.oneCodePoint],
    ['500 code points, blank-padded', C, rC, ' ' + max + '\n', max],
    ['501 code points, multibyte/astral, blank-padded', D, rD, ' \n' + boundary + '\t ', boundary],
    ['620 code points, multibyte/astral', E, rE, long, long],
  ], async (label, t, reviewId, feedback, trimmed) => {
    assert.equal(codePoints(feedback.trim()), codePoints(trimmed), 'test data')
    await sentBack(tb, t.id, reviewId, feedback)
    const calls = await queuedFor(tb, m.queue, reviewId)
    assert.deepEqual(calls.map((c) => c.taskId), [t.id], 'once, to its own lane')
    const record = await laneRecord(tb, t.id, reviewId)
    assert.equal(record?.summary, factIn(calls[0], reviewId).summary, 'the lane record keeps the fact\'s summary')
    await quotes(tb, factIn(calls[0], reviewId), t.id, reviewId, trimmed)
    assert.deepEqual(await mainFacts(tb, m.notices, reviewId), [], 'never main')
  })
})

row(world, 'L02-6', 'retry to the same lane', 'ST: core refuses enqueueForTask: the Send back stands (in_progress), the board retries the same key to the same task and never to main, until core accepts it once', async (tb) => {
  const A = await boundTask(tb, 'l02 retry')
  const r1 = await submitted(tb, A, DATA.review)
  await tb.quiet()
  const m = await marks(tb)
  try {
    await tb.call('coreTaskRefuse', { value: true })
    await sentBack(tb, A.id, r1, DATA.feedback(DATA.marker()))
    await queuedFor(tb, m.queue, r1, L02.receipt.refused)
    assert.equal((await tb.task(A.id)).status, STATUS.inProgress, 'the decision stands')
  } finally { await tb.call('coreTaskRefuse', { value: false }) }
  await queuedFor(tb, m.queue, r1, L02.receipt.queued, DATA.retryMs)
  await tb.quiet()
  const calls = callsFor(await queued(tb, m.queue), r1)
  assert.deepEqual([...new Set(calls.map((c) => c.taskId))], [A.id], 'every attempt to A: ' + json(calls))
  assert.equal(calls.filter((c) => c.receipt === L02.receipt.queued).length, 1, 'accepted once: ' + json(calls))
  assert.deepEqual(await mainFacts(tb, m.notices, r1), [], 'never main')
})

row(world, 'L02-7', 'step review', 'EP: the owner\'s Send back of a step review of a task with its own Session is published only to that task\'s lane (owner:<recordId>), never main', async (tb) => {
  const id = await taskWith(tb, 'l02 step', [[reviewStep('R')], ['N']])
  await taskSession(tb, id)
  const { recordId } = await inReview(tb, id, 'R')
  await tb.quiet()
  const m = await marks(tb)
  const marker = DATA.marker()
  const r = await sendBack(tb, { taskId: id, reviewId: recordId, feedback: DATA.feedback(marker) })
  assert.deepEqual([r.status, r.json?.ok], [ROUTE.status.ok, true], r.text)
  const calls = await queuedFor(tb, m.queue, recordId)
  await tb.quiet()
  assert.deepEqual(callsFor(await queued(tb, m.queue), recordId).map((c) => c.taskId), [id], 'once, to the task: ' + json(calls))
  assert.deepEqual(await mainFacts(tb, m.notices, recordId), [], 'never main')
})
