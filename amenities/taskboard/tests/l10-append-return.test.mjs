/**
 * L10 acceptance-during-append auto-return tests, written from the lead's L10 requirements alone (no product source of
 * the new behaviour read).
 *
 * Requirement facts restated:
 * - Baseline B06 taskboard_append / taskboard_append_own preserve the original brief, ownerWords and note, append
 *   additions in commit order and queue task-addressed addition:<additionId> facts to the card's own task Session.
 *   L10 adds: appending to a card awaiting FINAL acceptance immediately invalidates the old approval in the same board
 *   write: re-read current version, distinguish final awaiting_review (task.review kind final) from a task status
 *   awaiting_review derived only from a procedure step (no final task review), and for the final case move the task
 *   back to in_progress with the append, using the existing status-change bookkeeping to clear the pending review
 *   record while preserving requirements/ownerWords. It sends no separate user-opinion/send-back message or nudge; it
 *   reuses only the existing addition-targeted delivery, so while the task's own turn is busy the addition waits for
 *   that turn to finish. Only the next submission creates a new review identity.
 * - L10-1: A submits its final review; hold A's original turn busy; append X; re-read immediately: A is in_progress,
 *   additions include X, X is not inserted into the running turn; when the turn ends only A receives X once (B/main do not).
 * - L10-2: old approval page: after the append commits, approving with the old reviewId paired with the LATEST version
 *   is still refused, A is not archived/closed and no completion notification is produced; an old approval already in
 *   flight is refused at ownerClose's pre-write recheck when an append overtakes it.
 * - L10-3: then append Y and resubmit: after the original brief the additions are X then Y in order without resending
 *   the original brief; the new review can be decided, the old reviewId still fails, main and task B are not
 *   started/woken by the appends; the next submission supplies the new review identity.
 * - Final vs step-derived awaiting_review: appending to a step-derived awaiting_review must not auto-return the task
 *   or close the step review. Refused append writes no addition/status/version/fact. An ordinary note edit is not an
 *   append and does not auto-return.
 *
 * Techniques: EP (final awaiting_review, step-derived awaiting_review, in_progress, main/own append caller, text
 * partitions), BVA (expectedVersion v-1 / v / v+1, review ids old/new, empty/blank/non-string text), DT (card/review
 * source -> auto-return or unchanged; approval old/new reviewId x latest/stale version), ST (final awaiting_review +
 * append -> in_progress/review cleared/old approval dead -> append Y stays in_progress -> resubmit mints new review ->
 * new review decided; step review left intact; refusal leaves state unchanged).
 *
 * Observation level: real standalone DSH system rows with this package, the system fake core row wrapped by
 * ./l10/fake-core-close.mjs (adds only the published taskSessions.archive / withdrawInput / restoreInput and
 * taskCards.withdrawTask close members, preserving the base core's taskRoles taskPort and registerTaskSetup so real
 * task Sessions and own tools run). The fake core's directed task queue keeps lane records and never inserts them into
 * a task Session; delivery is observed through enqueueForTask calls and the board's lane view (as B06/L02), and owner
 * turns run through scriptedTurn so ownerWords are real. Isolated temporary home only; no browser/runtime acceptance or
 * lab slots.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { inputs, row, statusChange, worker } from './system/cases.mjs'
import { APPROVE, CODE, DSH, FAKE_CORE, FIXTURE, PROCEDURE, REVIEW_DECISION, ROUTE, SEND_BACK, STATUS, SUBJECT, TARGET, TOOL, WAIT, unique } from './system/constants.mjs'
import { approve, sessionOps } from './system/owner.mjs'
import { inReview, reviewStep, stepsOf, taskWith, waitingRow } from './system/procedures.mjs'
import { Taskboard, json } from './system/world.mjs'

/** The L10 oracle (the lead's requirements of 2026-12-19). */
const L10 = Object.freeze({
  mainAppend: 'taskboard_append',
  ownAppend: 'taskboard_append_own',
  submitOwn: 'taskboard_submit_own',
  readOwn: 'taskboard_read_own',
  keyPrefix: 'addition:',
  additionPrefix: 'ad_',
  reviewPrefix: 'review:',
  reviewKind: 'final',
  source: 'fishball-taskboard',
  answerKeys: Object.freeze(['ok', 'revision', 'addition', 'task']),
  ownAnswerKeys: Object.freeze(['ok', 'task']),
  additionKeys: Object.freeze(['id', 'text', 'at']),
  review: Object.freeze({ whatToReview: 'fbtest l10 final what to review', howToVerify: 'fbtest l10 final how to verify' }),
  resubmitted: Object.freeze({ whatToReview: 'fbtest l10 new what to review', howToVerify: 'fbtest l10 new how to verify' }),
  append: Object.freeze({ x: 'fbtest l10 addition X', y: 'fbtest l10 addition Y', z: 'fbtest l10 current addition Z' }),
  updateNote: 'fbtest l10 ordinary note edit',
  ownerAnswer: '好😀',
  field: Object.freeze({ text: 'text', expectedVersion: 'expectedVersion', taskId: 'taskId' }),
  code: Object.freeze({
    invalidInput: CODE.invalidInput, stale: CODE.stale, notFound: CODE.notFound, closed: CODE.taskClosed,
    notOwned: CODE.taskNotOwned, notManager: 'not-manager', taskNotInProject: 'task-not-in-project',
  }),
  /** Existing review-decision refusal codes (V3/L02): the old page is refused, not accepted. */
  reviewRefusal: Object.freeze([REVIEW_DECISION.statusChanged, REVIEW_DECISION.replaced]),
})

/** Test data and harness switches only. */
const DATA = Object.freeze({
  ownerAnswer: L10.ownerAnswer,
  fields: (label) => ({
    title: FIXTURE.title('l10 ' + label),
    goal: 'fbtest l10 ' + label + ' unique goal ' + unique(),
    criteria: 'fbtest l10 ' + label + ' criteria ' + unique(),
    background: 'fbtest l10 ' + label + ' background ' + unique(),
    note: 'fbtest l10 ' + label + ' original brief note',
  }),
})

const text = (value) => ({ type: DSH.textBlock, text: value })
const pickProtected = (card) => ({
  title: card.title, goal: card.goal, criteria: card.criteria, background: card.background,
  ownerWords: card.ownerWords, note: card.note,
})
const pickAddition = ({ id, text: body, at } = {}) => ({ id, text: body, at })
const additionsOf = (card) => (card.additions ?? []).map(pickAddition)

// --------------------------------------------------------------------------------- system world (one isolated home)

let mainWorld
let mainHome
after(async () => { await mainWorld?.then((t) => t.w.stop()).catch(() => {}); removeHome(mainHome, 'tb-l10-append-return') })
/** One real-DSH world with the board package, task roles and the L10 close-member stand-in over the system fake core. */
const getWorld = () => (mainWorld ??= (async () => {
  mainHome = newHome('tb-l10-append-return')
  const options = {
    packages: [SUBJECT.dir],
    extension: path.join(import.meta.dirname, 'l10', 'ext.mjs'),
    overlay: [
      { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'l10', 'fake-core-close.mjs') }] },
      { id: SUBJECT.name, config: { taskSessions: true } },
    ],
    env: { [FAKE_CORE.taskRolesEnv]: '1' },
  }
  const tb = new Taskboard(await bootWorld(mainHome, options))
  await tb.startManager()
  return tb
})())

/** One L10 row; resets the L10 archive/withdraw records and any held session op afterwards. */
function l10Row(id, part, title, fn) {
  row(getWorld, id, part, title, async (tb) => {
    try { await tb.call('l10ArchiveReset'); await fn(tb) } finally {
      await tb.call('l10ArchiveReset').catch(() => {})
      await tb.call('coreSessionOpsReset').catch(() => {})
    }
  })
}

/** A task Session as core makes one: a new DSH session bound to taskId through the board's port, its task setups run. */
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
  const expected = Array.isArray(code) ? code : [code]
  assert.ok(expected.includes(value?.code), (label ? label + ': ' : '') + 'refusal code one of ' + json(expected) + ': ' + json(value))
  if (out.threw === undefined) assert.equal(value?.ok, false, 'refused: ' + json(value))
  if (field !== undefined) assert.equal(value.field, field, 'field ' + field + ': ' + json(value))
  return value
}

/** A card created by one owner turn, so the host stores the owner's short answer in ownerWords. */
async function ownerCreatesCard(tb, fields, owner) {
  const callId = 'fbtest-l10-add-' + unique().replace(/[^a-z0-9]/gi, '').slice(0, 18)
  const args = { tasks: [{ ...fields, status: STATUS.inProgress }] }
  const out = await tb.call('scriptedTurn', { sessionId: tb.manager, scripts: [[{ tool: TOOL.add, id: callId, args }]], content: [text(owner)] })
  const result = out.results.find((r) => r.callId === callId)
  assert.ok(result, 'precondition: the taskboard_add ran in the owner turn: ' + json(out))
  const parsed = JSON.parse(result.text)
  assert.equal(parsed?.ok, true, 'precondition: taskboard_add succeeded: ' + json(parsed))
  return parsed.created[0].id
}

/** Main's taskboard_append succeeding with the declared {ok, revision, addition, task} shape; answers the value. */
async function appendMain(tb, id, body, extra = {}) {
  const out = await callTool(tb, tb.manager, L10.mainAppend, { id, ...(body === undefined ? {} : { text: body }), ...extra })
  assert.ok(!out.threw, L10.mainAppend + ' threw: ' + json(out.threw))
  assert.equal(out.value?.ok, true, L10.mainAppend + ' succeeds: ' + json(out.value))
  return out.value
}

/** Task's own taskboard_append_own succeeding with {ok, task} only; answers the value. */
async function appendOwn(tb, sessionId, taskId, body) {
  const out = await callTool(tb, sessionId, L10.ownAppend, { taskId, ...(body === undefined ? {} : { text: body }) })
  assert.ok(!out.threw, L10.ownAppend + ' threw: ' + json(out.threw))
  assert.equal(out.value?.ok, true, L10.ownAppend + ' succeeds: ' + json(out.value))
  assert.deepEqual(Object.keys(out.value).sort(), [...L10.ownAnswerKeys].sort(), 'the own answer has only ok and task: ' + json(out.value))
  return out.value
}

/** The success shape of a main append, its card view equalling the card read back, and version rising by one. */
async function assertMainAnswer(tb, value, id, body, beforeVersion, expectedStatus) {
  assert.deepEqual(Object.keys(value).sort(), [...L10.answerKeys].sort(), 'success keys: ' + json(Object.keys(value)))
  assert.equal(value.ok, true)
  assert.equal(typeof value.addition?.id, 'string', 'addition id is a string: ' + json(value.addition))
  assert.ok(value.addition.id.startsWith(L10.additionPrefix), 'addition id prefix ' + L10.additionPrefix + ': ' + json(value.addition))
  assert.equal(value.addition.text, body, 'addition text is the exact appended text')
  assert.ok(Object.hasOwn(value.addition, 'at') && value.addition.at !== undefined, 'addition carries at: ' + json(value.addition))
  assert.deepEqual(Object.keys(value.addition).sort(), [...L10.additionKeys].sort(), 'addition keys: ' + json(Object.keys(value.addition)))
  const card = await tb.task(id)
  assert.deepEqual(value.task, card, 'the answer task is the card view main reads')
  const read = await tb.read()
  assert.deepEqual(value.revision, read.revision, 'the answer revision is the board revision')
  if (beforeVersion !== undefined) assert.equal(card.version, beforeVersion + 1, 'the card version rises by one')
  if (expectedStatus !== undefined) assert.equal(card.status, expectedStatus, 'the card status after append: ' + json(card.status))
  assert.equal(card.additions.at(-1).id, value.addition.id, 'the card lists the new addition last')
  assert.equal(card.additions.at(-1).text, body)
  return card
}

/** Task's own final submission accepted: {ok, task} awaiting_review with a new final review of texts; answers the card. */
async function submitFinal(tb, sessionId, taskId, texts) {
  const out = await callTool(tb, sessionId, L10.submitOwn, { taskId, review: texts })
  assert.ok(!out.threw, L10.submitOwn + ' threw: ' + json(out.threw))
  const value = out.value
  assert.equal(value?.ok, true, L10.submitOwn + ' succeeds: ' + json(value))
  assert.deepEqual(Object.keys(value).sort(), [...L10.ownAnswerKeys].sort(), 'the submission answer has only ok and task: ' + json(value))
  const card = value.task
  assert.equal(card.status, STATUS.awaitingReview, 'submission files awaiting_review: ' + json(card.status))
  assert.ok(String(card.review?.id).startsWith(L10.reviewPrefix), 'new review id: ' + json(card.review))
  assert.equal(card.review.kind, L10.reviewKind, 'final review kind: ' + json(card.review))
  assert.deepEqual([card.review.whatToReview, card.review.howToVerify], [texts.whatToReview, texts.howToVerify], 'the review texts are stored: ' + json(card.review))
  return card
}

/** The task's own read_own while the task Session's turn is held: returns the card view. */
async function readOwn(tb, sessionId, taskId) {
  const out = await callTool(tb, sessionId, L10.readOwn, { taskId })
  assert.ok(!out.threw, L10.readOwn + ' threw: ' + json(out.threw))
  assert.equal(out.value?.ok, true, L10.readOwn + ' succeeds: ' + json(out.value))
  return out.value.task
}

/** Starts a held model turn in sessionId (the task's own turn is busy), waits until the request is held. */
async function holdTurn(tb, sessionId) {
  assert.equal(await tb.call('startTurn', { sessionId, scripts: [[{ text: 'fbtest l10 busy turn' }]], holdAt: 1 }), true, 'precondition: the task turn started')
  const held = await until(() => tb.call('held', { sessionId }), WAIT.untilMs, WAIT.pollMs)
  assert.ok(held, 'precondition: the task turn is held at its model request')
}
/** Lifts a held turn and waits until the Session is idle. */
async function releaseTurn(tb, sessionId) {
  await tb.call('release', { sessionId })
  const idle = await until(() => tb.call('idle', { sessionId }), WAIT.untilMs, WAIT.pollMs)
  assert.ok(idle, 'precondition: the task turn ended and the Session is idle')
}

/** Marks of what an append must not disturb: directed queue length, notices, main inputs, B's Session log, close records. */
async function marks(tb, bSession) {
  return {
    notices: await tb.noticeMark(),
    queue: await tb.call('coreTaskQueueCount'),
    mainInputs: (await tb.call('coreInputs')).length,
    bTexts: bSession === undefined ? undefined : json(await tb.call('userTexts', { sessionId: bSession })),
    archive: await tb.call('l10ArchiveCount'),
    bridge: await tb.call('coreBridgeCount'),
  }
}

/** The queue calls and flattened events since the queue-count mark. */
async function queueSince(tb, from) {
  const calls = await tb.call('coreTaskQueue', { from })
  return { calls, events: calls.flatMap((call) => call.events.map((event) => ({ taskId: call.taskId, event, call }))) }
}

/**
 * The directed delivery of additions with bodies to taskId's own task Session:
 * - since has exactly one enqueueForTask call per addition, each carrying only its addition:<id> fact (source board,
 *   wake true, to taskId) in commit order; no separate send-back/opinion/other nudge and no call to another task/main;
 * - taskId's lane has one record per addition, targeted to taskSessionId, delivery taskId, current, presented text
 *   exactly the addition body alone (no brief/owner words/task id/other text leaks).
 */
async function assertAdditionDelivery(tb, since, taskId, taskSessionId, additions, bodies, leaks, label) {
  const keys = additions.map((addition) => L10.keyPrefix + addition.id)
  assert.deepEqual(since.events.map(({ event }) => event.key), keys, label + ': only the addition facts, in commit order: ' + json(since))
  assert.equal(since.calls.length, additions.length, label + ': one directed publication per addition, no extra send-back or nudge: ' + json(since.calls))
  assert.deepEqual(since.calls.filter((call) => call.taskId !== taskId), [], label + ': no directed publication to another task or main: ' + json(since.calls))
  for (const call of since.calls) {
    assert.equal(call.events.length, 1, label + ': exactly one event per call: ' + json(call.events))
    assert.ok(String(call.events[0].key).startsWith(L10.keyPrefix), label + ': no non-addition fact in the call: ' + json(call.events))
  }
  for (const { taskId: targetTask, event } of since.events) {
    assert.equal(targetTask, taskId, label + ': recipient task is ' + taskId)
    assert.equal(event.source, L10.source, label + ': producer is the board: ' + json(event))
    assert.equal(event.wake, true, label + ': waking fact: ' + json(event))
  }
  const keySet = new Set(keys)
  const records = (await tb.call('coreTaskLane', { taskId })).filter((record) => keySet.has(record.key))
  assert.equal(records.length, bodies.length, label + ': one lane record per addition: ' + json(records))
  for (const [i, record] of records.entries()) {
    assert.equal(record.wake, true, label + ': waking: ' + json(record))
    assert.deepEqual(record.target, { kind: FAKE_CORE.wake.taskLane, sessionId: taskSessionId }, label + ': recipient is the task Session, never main: ' + json(record.target))
    assert.equal(record.delivery?.taskId, taskId, label + ': delivery taskId is ' + taskId + ': ' + json(record.delivery))
    assert.equal(record.current, true, label + ': current on the open card: ' + json(record))
    assert.equal(record.text, bodies[i], label + ': rendered text is the exact addition text alone (index ' + i + '): ' + json(record.text))
    for (const leak of leaks) assert.equal(record.text.includes(leak), false, label + ': addition text leaks no brief/owner words/task id/other text (' + leak + '): ' + record.text)
  }
  return records
}

/** Main was neither started nor woken and got no message about the task/addition since mark. */
async function assertMainUntouched(tb, mark, taskId, extraLeaks = [], label = '') {
  const notices = await tb.notices(mark.notices)
  const relevant = notices.filter((n) => n.wake === true || json(n).includes(taskId) || extraLeaks.some((leak) => json(n).includes(leak)))
  assert.deepEqual(relevant, [], label + ': main receives no wake, start or notice: ' + json(relevant))
  assert.equal((await tb.call('coreInputs')).length, mark.mainInputs, label + ': main receives no message/turn')
}

/** B's lane has no addition fact and B's Session log is unchanged. */
async function assertBUntouched(tb, mark, b, bSession, label = '') {
  const records = (await tb.call('coreTaskLane', { taskId: b })).filter((record) => String(record.key).startsWith(L10.keyPrefix))
  assert.deepEqual(records, [], label + ': B lane receives no addition fact: ' + json(records))
  if (bSession !== undefined) assert.equal(json(await tb.call('userTexts', { sessionId: bSession })), mark.bTexts, label + ': B receives no append message')
}

/** Stable card fields a refusal must not change (review/approvedReview included for L10). */
const stableCard = (card) => ({
  id: card.id, version: card.version, status: card.status, title: card.title, goal: card.goal,
  criteria: card.criteria, background: card.background, note: card.note, ownerWords: card.ownerWords,
  additions: card.additions, activity: card.activity, review: card.review ?? null, approvedReview: card.approvedReview ?? null,
})

/** Snapshot of everything a refused append must not change: cards, stored board, queue, lanes, notices. */
async function snapshot(tb, ids) {
  const cards = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, stableCard(await tb.task(id))])))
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

/** A refused main/own append attempt: refusal code/field and every observable stays byte-identical. */
async function refusedAppend(tb, ids, invoke, code, field, label) {
  await tb.quiet()
  const before = await snapshot(tb, ids)
  assertRefusal(await invoke(), code, field, label)
  assert.deepEqual(await snapshot(tb, ids), before, label + ': no addition, status, version, stored board, queue, lane or notice change')
}

/** Final awaiting_review precondition: A submitted its own final review. */
async function finalAwaiting(tb, id) {
  const card = await tb.task(id)
  assert.equal(card.status, STATUS.awaitingReview, 'precondition: awaiting_review: ' + json(card.status))
  assert.equal(card.review?.kind, L10.reviewKind, 'precondition: final review kind: ' + json(card.review))
  assert.ok(String(card.review?.id).startsWith(L10.reviewPrefix), 'precondition: final review id: ' + json(card.review))
  return card
}

// ================================================================= L10-1 append X while the submitted task's own turn is busy

l10Row('L10-1', 'append X while submitted task turn busy', 'ST awaiting_review -> in_progress with append: A (owner turn, ownerWords stored) submits its final review; while A own turn is held, main appends X: answer and immediate re-read (main and own) show in_progress, review cleared, additions [X], original brief/ownerWords unchanged; X is not inserted in the running turn; only A lane gets one addition:<id> fact once (never B or main) before and after the turn ends', async (tb) => {
  const fields = DATA.fields('1A')
  const a = await ownerCreatesCard(tb, fields, DATA.ownerAnswer)
  const b = await tb.addOne(FIXTURE.title('l10 1B'), DATA.fields('1B'))
  const [taskA, taskB] = [await taskSession(tb, a), await taskSession(tb, b)]
  await tb.quiet()
  const initial = await tb.task(a)
  assert.deepEqual(initial.ownerWords, [text(DATA.ownerAnswer)], 'precondition: the owner short answer is stored as ownerWords: ' + json(initial.ownerWords))
  const submitted = await submitFinal(tb, taskA, a, L10.review)
  const beforeAppend = await finalAwaiting(tb, a)
  assert.deepEqual(submitted, beforeAppend, 'precondition: submission card read back')
  assert.deepEqual(pickProtected(beforeAppend), pickProtected(initial), 'precondition: submission keeps the original brief and ownerWords')
  assert.deepEqual(additionsOf(beforeAppend), [], 'precondition: no additions before X')
  const beforeB = await tb.task(b)

  await holdTurn(tb, taskA)
  const heldTexts = json(await tb.call('userTexts', { sessionId: taskA }))
  assert.equal(heldTexts.includes(L10.append.x), false, 'precondition: the running turn has not seen X yet')
  const mark = await marks(tb, taskB)

  // INPUT: main appends X while A own turn is running (held) and A is final awaiting_review.
  const value = await appendMain(tb, a, L10.append.x)
  // OBSERVATION: append answer and immediate re-read.
  const card = await assertMainAnswer(tb, value, a, L10.append.x, beforeAppend.version, STATUS.inProgress)
  assert.ok(card.review == null, 'the pending final review record is cleared: ' + json(card.review))
  assert.equal(card.approvedReview, undefined, 'no approval evidence is created by the return: ' + json(card.approvedReview))
  assert.deepEqual(additionsOf(card), [pickAddition(value.addition)], 'the card lists X in commit order')
  assert.deepEqual(additionsOf(card).map((x) => x.text), [L10.append.x], 'X is the only addition')
  assert.deepEqual(pickProtected(card), pickProtected(beforeAppend), 'original brief, note and ownerWords are preserved')
  assert.deepEqual(card.ownerWords, [text(DATA.ownerAnswer)], 'ownerWords deep equal after the auto-return')
  assert.equal(json(card.ownerWords), json(beforeAppend.ownerWords), 'ownerWords byte-for-byte unchanged')
  const reread = await tb.task(a)
  assert.deepEqual(reread, card, 'immediate main re-read is the returned card')
  const own = await readOwn(tb, taskA, a)
  assert.deepEqual(own, card, 'A own immediate re-read is the same in_progress card with X')
  assert.equal(own.status, STATUS.inProgress, 'own read status')
  assert.ok(own.review == null, 'own read shows the cleared final review')
  assert.deepEqual(additionsOf(own).map((x) => x.text), [L10.append.x], 'own read lists X')

  // OBSERVATION: X was not inserted into the still-running turn.
  assert.equal(await tb.call('held', { sessionId: taskA }), true, 'precondition: the original turn is still held at its model request')
  assert.equal(json(await tb.call('userTexts', { sessionId: taskA })), heldTexts, 'X is not inserted into the currently running turn')
  assert.equal((await tb.call('userTexts', { sessionId: taskA })).some((m) => String(m.text).includes(L10.append.x)), false, 'no X user message in the running turn')

  // OBSERVATION: only existing addition-targeted delivery, to A once; no send-back/nudge; B and main untouched.
  const since = await queueSince(tb, mark.queue)
  await assertAdditionDelivery(tb, since, a, taskA, [value.addition], [L10.append.x], [fields.title, fields.goal, fields.criteria, fields.background, fields.note, a, b], 'append X while A busy')
  await assertMainUntouched(tb, mark, a, [L10.append.x, value.addition.id, L10.keyPrefix], 'append X while A busy')
  await assertBUntouched(tb, mark, b, taskB, 'append X while A busy')
  assert.deepEqual(pickProtected(await tb.task(b)), pickProtected(beforeB), 'B card is untouched')

  // ST: the original turn ends; only A lane admits X, exactly once.
  await releaseTurn(tb, taskA)
  const afterReleaseQueue = await queueSince(tb, mark.queue)
  assert.equal(afterReleaseQueue.calls.length, 1, 'the busy turn ending publishes no second call: ' + json(afterReleaseQueue.calls))
  assert.deepEqual(afterReleaseQueue.events.map(({ event }) => event.key), [L10.keyPrefix + value.addition.id], 'X is delivered exactly once, not duplicated')
  const laneAfter = (await tb.call('coreTaskLane', { taskId: a })).filter((record) => record.key === L10.keyPrefix + value.addition.id)
  assert.equal(laneAfter.length, 1, 'A lane keeps X once after the turn ends')
  assert.deepEqual(laneAfter[0].target, { kind: FAKE_CORE.wake.taskLane, sessionId: taskA }, 'X still targets A own Session')
  assert.equal(laneAfter[0].current, true, 'X is current on the open in_progress card')
  await assertMainUntouched(tb, mark, a, [L10.append.x, value.addition.id, L10.keyPrefix], 'after the turn ends')
  await assertBUntouched(tb, mark, b, taskB, 'after the turn ends')
  assert.deepEqual(pickProtected(await tb.task(b)), pickProtected(beforeB), 'B is untouched after the turn ends')
  assert.equal((await tb.task(a)).status, STATUS.inProgress, 'A stays in_progress after the turn ends')
  assert.deepEqual(additionsOf(await tb.task(a)).map((x) => x.text), [L10.append.x], 'A keeps exactly X')
})

l10Row('L10-OWN', 'own append on final awaiting_review', 'EP/ST: taskboard_append_own on the task own final awaiting_review card also returns it to in_progress in the same write, clears the final review, keeps ownerWords and queues only the one addition fact to its own lane; main is not woken and no send-back is sent', async (tb) => {
  const fields = DATA.fields('own')
  const a = await ownerCreatesCard(tb, fields, DATA.ownerAnswer)
  const taskA = await taskSession(tb, a)
  await tb.quiet()
  await submitFinal(tb, taskA, a, L10.review)
  const before = await finalAwaiting(tb, a)
  const mark = await marks(tb)
  const value = await appendOwn(tb, taskA, a, L10.append.x)
  assert.deepEqual(Object.keys(value).sort(), [...L10.ownAnswerKeys].sort(), 'own answer shape')
  const card = await tb.task(a)
  assert.deepEqual(value.task, card, 'own answer task is the card view read back')
  assert.equal(card.version, before.version + 1, 'version rises once')
  assert.equal(card.status, STATUS.inProgress, 'own append auto-returns to in_progress')
  assert.ok(card.review == null, 'own append clears the final review: ' + json(card.review))
  assert.deepEqual(additionsOf(card).map((x) => x.text), [L10.append.x], 'own append adds X')
  assert.deepEqual(pickProtected(card), pickProtected(before), 'ownerWords, brief and note preserved')
  const since = await queueSince(tb, mark.queue)
  await assertAdditionDelivery(tb, since, a, taskA, [card.additions.at(-1)], [L10.append.x], [fields.title, fields.goal, fields.criteria, fields.background, fields.note, a], 'own append X')
  await assertMainUntouched(tb, mark, a, [L10.append.x, card.additions.at(-1).id, L10.keyPrefix], 'own append X')
})

// ================================================================= L10-2 old approval page refuses; pre-write recheck overtaken by append

l10Row('L10-2', 'old approval page refused after append', 'EP/DT/BVA: after append X returns final awaiting_review to in_progress at latest version v, approving with the OLD reviewId and expectedVersion v (latest, not stale) is refused as a review-status refusal; nothing is archived, closed or completed, task stays in_progress with X and no completion notification or main wake is produced', async (tb) => {
  const fields = DATA.fields('2A')
  const a = await ownerCreatesCard(tb, fields, DATA.ownerAnswer)
  const taskA = await taskSession(tb, a)
  await tb.quiet()
  const submitted = await submitFinal(tb, taskA, a, L10.review)
  const oldReviewId = submitted.review.id
  const cardBefore = await finalAwaiting(tb, a)
  const x = await appendMain(tb, a, L10.append.x)
  const card = await assertMainAnswer(tb, x, a, L10.append.x, cardBefore.version, STATUS.inProgress)
  assert.equal(card.review ?? null, null, 'precondition: append cleared the pending review record')
  await tb.quiet()
  const mark = await marks(tb)
  const archiveBefore = await tb.call('l10ArchiveCount')
  const withdrawBefore = (await tb.call('l10WithdrawCalls')).length
  const bridgeBefore = await tb.call('coreBridgeCount')

  // INPUT: old reviewId from the pre-append approval page paired with the LATEST task version.
  const r = await approve(tb, { taskId: a, expectedVersion: card.version, reviewId: oldReviewId })
  // OBSERVATION: refused review decision (not stale: the version is current).
  assert.equal(r.status, ROUTE.status.conflict, 'old approval refused with 409 conflict (latest version): ' + r.text)
  assert.equal(r.json?.ok, false, 'old approval is not accepted: ' + r.text)
  assert.ok(L10.reviewRefusal.includes(r.json?.code), 'old approval refused as a review-decision refusal: ' + r.text)
  assert.notEqual(r.json?.code, L10.code.stale, 'the refusal is not stale: expectedVersion was the latest version')
  const after = await tb.task(a)
  assert.deepEqual(stableCard(after), stableCard(card), 'the refusal writes nothing to the card')
  assert.equal(after.status, STATUS.inProgress, 'A is still in_progress, not archived/closed')
  assert.ok(after.review == null, 'no review record is resurrected: ' + json(after.review))
  assert.equal(after.approvedReview, undefined, 'no approval evidence')
  assert.deepEqual(additionsOf(after).map((v) => v.text), [L10.append.x], 'additions stay [X]')
  assert.equal(await tb.call('l10ArchiveCount'), archiveBefore, 'approval never archives the task Session')
  assert.equal((await tb.call('l10WithdrawCalls')).length, withdrawBefore, 'refused approval never starts a close withdrawal')
  await tb.quiet()
  const stored = await tb.storedBoard()
  assert.equal(stored.tasks.find((t) => t.id === a)?.status, STATUS.inProgress, 'stored task stays in_progress')
  assert.ok(stored.closing == null, 'no close journal exists: ' + json(stored.closing))
  assert.deepEqual(await sessionOps(tb, bridgeBefore), [], 'no worker/session stop or release is called')
  await assertMainUntouched(tb, mark, a, [L10.append.x, oldReviewId, APPROVE.ownerText, 'Review approved'], 'old approval refusal')
  assert.equal(await tb.call('l10ArchiveCount'), mark.archive, 'archive call count unchanged from mark')
})

l10Row('L10-2-RECHECK', 'old approval overtaken at pre-write recheck', 'ST race: an approval that passed its initial check while the task is final awaiting_review and is held in its worker session_stop has an addition appended before it commits; on release ownerClose pre-write recheck refuses the old approval, leaving the task in_progress with X, not done/closed/archived, no close journal and no completion notification', async (tb) => {
  const fields = DATA.fields('recheck')
  const id = await tb.addOne(FIXTURE.title('l10 recheck'), fields)
  const s = await worker(tb, { pendingInteraction: false })
  await tb.attach(id, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, { id, ...statusChange(id, STATUS.awaitingReview), review: L10.review })
  await tb.quiet()
  const before = await finalAwaiting(tb, id)
  const reviewId = before.review.id
  const mark = await marks(tb)
  await tb.call('coreSessionOps', { sessionId: s, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  const pending = approve(tb, { taskId: id, expectedVersion: before.version, reviewId })
  pending.catch(() => {})
  try {
    assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the approval session_stop is in flight')
    // INPUT: append X to the still-awaiting_review task while the old approval is in its close path before the write.
    const x = await appendMain(tb, id, L10.append.x)
    await assertMainAnswer(tb, x, id, L10.append.x, before.version, STATUS.inProgress)
    assert.ok((await tb.task(id)).review == null, 'append clears the final review while approval is in flight')
  } finally {
    await tb.call('coreSessionOps', { sessionId: s, answers: {} })
    await tb.call('coreSessionOpsRelease')
  }
  const r = await pending
  // OBSERVATION: the old approval is refused at the pre-write commit, never becomes done/closed/archived.
  assert.equal(r.status, ROUTE.status.conflict, 'pre-write recheck refuses the old approval with conflict: ' + r.text)
  assert.equal(r.json?.ok, false, 'the old approval does not succeed: ' + r.text)
  assert.ok([L10.code.stale, ...L10.reviewRefusal].includes(r.json?.code), 'refusal code is stale/review-status at the pre-write recheck: ' + r.text)
  await tb.quiet()
  const xCard = await tb.task(id)
  assert.equal(xCard.status, STATUS.inProgress, 'the task stays in_progress after the overtaken approval: ' + json(xCard.status))
  assert.ok(xCard.review == null, 'the final review remains cleared: ' + json(xCard.review))
  assert.equal(xCard.approvedReview, undefined, 'no approval evidence is written')
  assert.deepEqual(additionsOf(xCard).map((v) => v.text), [L10.append.x], 'the committed X remains the only addition')
  assert.equal(xCard.version, before.version + 1, 'only the append wrote a version; refused approval wrote none')
  assert.equal(xCard.activity.some((a) => String(a.text ?? '').includes(APPROVE.ownerText)), false, 'no approval activity line is written: ' + json(xCard.activity))
  const stored = await tb.storedBoard()
  assert.equal(stored.tasks.find((t) => t.id === id)?.status, STATUS.inProgress, 'stored task is in_progress, not closed')
  assert.ok(stored.closing == null, 'no close journal remains: ' + json(stored.closing))
  assert.equal(await tb.call('l10ArchiveCount'), mark.archive, 'the task Session is not archived')
  const notices = await tb.notices(mark.notices)
  const completion = notices.filter((n) => json(n).includes(APPROVE.decisionNotice(fields.title, id)) || String(n.text ?? '').includes('Review approved'))
  assert.deepEqual(completion, [], 'no completion notification is produced: ' + json(completion))
  assert.deepEqual(await tb.noticesOf(id, mark.notices).then((list) => list.filter((n) => n.wake === true && String(n.text ?? '').includes('Review approved'))), [], 'no waking completion notice names the task')
})


// ================================================================= L10-3 append Y, resubmit: X then Y after brief, new review works, old still fails

l10Row('L10-3', 'append Y then resubmit and decide new review', 'ST/EP: after X auto-returned A to in_progress, main appends Y (stays in_progress, additions [X, Y], brief/ownerWords kept, only Y is newly queued as exact addition text, original brief not resent); A resubmits with a NEW review id, old reviewId still fails while pending (approve and send-back), the new review can be approved to done and archives once; appends never wake main or B', async (tb) => {
  const fields = DATA.fields('3A')
  const a = await ownerCreatesCard(tb, fields, DATA.ownerAnswer)
  const b = await tb.addOne(FIXTURE.title('l10 3B'), DATA.fields('3B'))
  const [taskA, taskB] = [await taskSession(tb, a), await taskSession(tb, b)]
  await tb.quiet()
  const initial = await tb.task(a)
  const beforeB = await tb.task(b)
  const r1 = await submitFinal(tb, taskA, a, L10.review)
  const oldReviewId = r1.review.id
  const xValue = await appendMain(tb, a, L10.append.x)
  assert.equal(xValue.task.status, STATUS.inProgress, 'precondition: X returned A to in_progress')
  const afterX = await tb.task(a)
  assert.deepEqual(additionsOf(afterX).map((v) => v.text), [L10.append.x], 'precondition: X committed')
  assert.ok(afterX.review == null, 'precondition: no pending review after X')
  await tb.quiet()

  // ---- append Y in_progress: stays in_progress, X then Y, only Y newly delivered, original brief not resent.
  const markY = await marks(tb, taskB)
  const yValue = await appendMain(tb, a, L10.append.y)
  const afterY = await assertMainAnswer(tb, yValue, a, L10.append.y, afterX.version, STATUS.inProgress)
  assert.ok(afterY.review == null, 'append Y does not create a review: ' + json(afterY.review))
  assert.deepEqual(additionsOf(afterY).map((v) => v.text), [L10.append.x, L10.append.y], 'additions after the original brief are X then Y in order')
  assert.deepEqual(additionsOf(afterY), [xValue.addition, yValue.addition].map(pickAddition), 'addition ids and texts are X then Y')
  assert.deepEqual(pickProtected(afterY), pickProtected(afterX), 'Y preserves original brief/note/ownerWords')
  assert.equal(json(afterY.ownerWords), json([text(DATA.ownerAnswer)]), 'ownerWords byte-for-byte preserved')
  const sinceY = await queueSince(tb, markY.queue)
  await assertAdditionDelivery(tb, sinceY, a, taskA, [yValue.addition], [L10.append.y], [fields.title, fields.goal, fields.criteria, fields.background, fields.note, L10.append.x, a, b], 'append Y in_progress')
  assert.equal(sinceY.events.some(({ event }) => event.key === L10.keyPrefix + xValue.addition.id), false, 'X addition fact is not resent with Y: ' + json(sinceY))
  await assertMainUntouched(tb, markY, a, [L10.append.x, L10.append.y, yValue.addition.id, L10.keyPrefix], 'append Y')
  await assertBUntouched(tb, markY, b, taskB, 'append Y')
  assert.deepEqual(pickProtected(await tb.task(b)), pickProtected(beforeB), 'B card untouched by appends')
  assert.equal(await tb.call('l10ArchiveCount'), markY.archive, 'appends archive nothing')

  // ---- resubmit: the next submission mints a new review identity.
  const markSubmit = await marks(tb, taskB)
  const submitted2 = await submitFinal(tb, taskA, a, L10.resubmitted)
  const newReviewId = submitted2.review.id
  assert.notEqual(newReviewId, oldReviewId, 'resubmission supplies a NEW review identity')
  assert.equal((await tb.task(a)).review.id, newReviewId, 'the task now carries the new review id')
  const afterSubmit = await tb.task(a)
  assert.deepEqual(additionsOf(afterSubmit).map((v) => v.text), [L10.append.x, L10.append.y], 'resubmission keeps additions X then Y')
  assert.deepEqual(pickProtected(afterSubmit), pickProtected(initial), 'resubmission still keeps original brief/note/ownerWords')
  const sinceSubmit = await queueSince(tb, markSubmit.queue)
  assert.deepEqual(sinceSubmit.calls, [], 'resubmission queues no delivery')
  await assertMainUntouched(tb, markSubmit, a, [L10.append.x, L10.append.y, oldReviewId, newReviewId, L10.keyPrefix], 'resubmission')
  await assertBUntouched(tb, markSubmit, b, taskB, 'resubmission')

  // ---- old reviewId still fails while the new review is pending.
  const markOld = await marks(tb, taskB)
  const current = await tb.task(a)
  const oldApprove = await approve(tb, { taskId: a, expectedVersion: current.version, reviewId: oldReviewId })
  assert.equal(oldApprove.status, ROUTE.status.conflict, 'old reviewId approval refused: ' + oldApprove.text)
  assert.equal(oldApprove.json?.ok, false, 'old approval not accepted: ' + oldApprove.text)
  assert.equal(oldApprove.json?.code, REVIEW_DECISION.replaced, 'old reviewId after resubmission is REVIEW_REPLACED: ' + oldApprove.text)
  const oldSendBack = await tb.post(SEND_BACK.route, { taskId: a, reviewId: oldReviewId, feedback: 'fbtest l10 old page send back' })
  assert.equal(oldSendBack.status, ROUTE.status.conflict, 'old reviewId send back refused: ' + oldSendBack.text)
  assert.equal(oldSendBack.json?.code, REVIEW_DECISION.replaced, 'old send back after resubmission is REVIEW_REPLACED: ' + oldSendBack.text)
  assert.equal((await tb.task(a)).status, STATUS.awaitingReview, 'the new review stays awaiting_review')
  assert.equal((await tb.task(a)).review.id, newReviewId, 'the new review id remains pending')
  assert.equal(await tb.call('l10ArchiveCount'), markOld.archive, 'refused old decisions archive nothing')
  await assertMainUntouched(tb, markOld, a, [L10.append.x, L10.append.y, oldReviewId, 'owner:' + oldReviewId], 'old decisions while new review pending')
  await assertBUntouched(tb, markOld, b, taskB, 'old decisions while new review pending')

  // ---- decide the new review: approval succeeds, archives once, keeps brief/additions/approved evidence.
  const archiveFrom = await tb.call('l10ArchiveCount')
  const current2 = await tb.task(a)
  const r = await approve(tb, { taskId: a, expectedVersion: current2.version, reviewId: newReviewId })
  assert.equal(r.status, ROUTE.status.ok, 'the new review can be decided: ' + r.text)
  assert.equal(r.json?.ok, true, 'new approval accepted: ' + r.text)
  const done = await tb.task(a)
  assert.equal(done.status, STATUS.done, 'new approval closes the task done: ' + json(done.status))
  assert.ok(done.review == null, 'pending review cleared on done: ' + json(done.review))
  assert.deepEqual(done.approvedReview, L10.resubmitted, 'approved review evidence carries the new texts')
  assert.deepEqual(additionsOf(done).map((v) => v.text), [L10.append.x, L10.append.y], 'done card keeps additions X then Y')
  assert.deepEqual(pickProtected(done), pickProtected(initial), 'done card keeps original brief/ownerWords')
  const archives = await tb.call('l10ArchiveCalls', { from: archiveFrom })
  assert.equal(archives.length, 1, 'the successful new approval archives once: ' + json(archives))
  assert.deepEqual([archives[0].taskId, archives[0].sessionId], [a, taskA], 'it archives A own task Session: ' + json(archives))
})

// ================================================================= DT: final awaiting_review vs step-derived awaiting_review

l10Row('L10-STEP', 'step-derived awaiting_review not auto-returned', 'DT/EP/ST: a task whose status awaiting_review comes only from a procedure step review (no final task review; step review_record kind step) is appended X by main and Y by its own tool: each append keeps task awaiting_review with no final review, keeps the step awaiting_review with the same open review_record and waiting card, preserves brief and queues only the addition facts; final awaiting_review differs and auto-returns', async (tb) => {
  const id = await taskWith(tb, 'l10 step', [[reviewStep('R')], ['N']])
  const taskS = await taskSession(tb, id)
  await inReview(tb, id, 'R')
  await tb.quiet()
  const recordId = stepsOf(await tb.task(id)).R.review_record?.id
  const before = await tb.task(id)
  const stepBefore = stepsOf(before).R
  assert.equal(before.status, STATUS.awaitingReview, 'precondition: task awaiting_review derived from the step: ' + json(before.status))
  assert.ok(before.review == null, 'precondition: no final task review: ' + json(before.review))
  assert.equal(stepBefore.status, STATUS.awaitingReview, 'precondition: step R awaiting_review: ' + json(stepBefore.status))
  assert.equal(stepBefore.review_record?.id, recordId, 'precondition: step review record: ' + json(stepBefore.review_record))
  assert.equal(stepBefore.review_record?.kind, PROCEDURE.reviewKind.step, 'precondition: step record kind: ' + json(stepBefore.review_record?.kind))
  assert.equal((await waitingRow(tb, id))?.cardId, recordId, 'precondition: the step review waiting card is open')
  const mark = await marks(tb)

  // INPUT: main appends X to the step-derived awaiting_review card.
  const xValue = await appendMain(tb, id, L10.append.x)
  const afterX = await assertMainAnswer(tb, xValue, id, L10.append.x, before.version, STATUS.awaitingReview)
  assert.ok(afterX.review == null, 'append to step-derived awaiting_review creates no final review')
  const stepAfterX = stepsOf(afterX).R
  assert.equal(stepAfterX.status, STATUS.awaitingReview, 'the step review is not auto-returned/closed by the append: ' + json(stepAfterX))
  assert.equal(stepAfterX.review_record?.id, recordId, 'the step review record stays open with the same id: ' + json(stepAfterX.review_record))
  assert.equal((await waitingRow(tb, id))?.cardId, recordId, 'the step waiting card stays open after the append')
  assert.deepEqual(pickProtected(afterX), pickProtected(before), 'append keeps the task brief/requirements/ownerWords')
  assert.deepEqual(additionsOf(afterX).map((v) => v.text), [L10.append.x], 'main append adds X')
  const sinceX = await queueSince(tb, mark.queue)
  await assertAdditionDelivery(tb, sinceX, id, taskS, [xValue.addition], [L10.append.x], [before.title, before.goal, before.criteria, before.background, recordId, id], 'step-derived main append X')
  await assertMainUntouched(tb, mark, id, [L10.append.x, xValue.addition.id, recordId, L10.keyPrefix], 'step-derived append X')

  // INPUT: the task own append_own Y on the same step-derived awaiting_review card.
  const yValue = await appendOwn(tb, taskS, id, L10.append.y)
  const afterY = await tb.task(id)
  assert.equal(afterY.status, STATUS.awaitingReview, 'own append to step-derived awaiting_review also keeps awaiting_review')
  assert.ok(afterY.review == null, 'own append creates no final review')
  assert.equal(stepsOf(afterY).R.status, STATUS.awaitingReview, 'own append leaves the step awaiting_review')
  assert.equal(stepsOf(afterY).R.review_record?.id, recordId, 'own append leaves the step review record open')
  assert.deepEqual(additionsOf(afterY).map((v) => v.text), [L10.append.x, L10.append.y], 'additions are X then Y')
  const sinceY = await queueSince(tb, mark.queue + sinceX.calls.length)
  await assertAdditionDelivery(tb, sinceY, id, taskS, [yValue.task.additions.at(-1)], [L10.append.y], [before.title, before.goal, before.criteria, before.background, recordId, id], 'step-derived own append Y')
  await assertMainUntouched(tb, mark, id, [L10.append.y, yValue.task.additions.at(-1).id, recordId, L10.keyPrefix], 'step-derived own append Y')
})

// ================================================================= Refusals & ordinary edit boundary

l10Row('L10-BOUND', 'refused appends and ordinary note edit on final awaiting_review', 'BVA/EP/DT: on a final awaiting_review card, invalid/missing/blank/non-string text, unknown task, foreign own task and stale expectedVersion v-1 / v+1 are refused and leave card, review, additions, version, stored board, queue, lanes and notices unchanged (no auto-return, no fact); an ordinary taskboard_update note edit changes only note/version, keeps awaiting_review and the review record with no addition/fact; the current expectedVersion v then accepts the append and auto-returns', async (tb) => {
  const fields = DATA.fields('bound')
  const a = await ownerCreatesCard(tb, fields, DATA.ownerAnswer)
  const b = await tb.addOne(FIXTURE.title('l10 bound B'), DATA.fields('boundB'))
  const taskA = await taskSession(tb, a)
  await tb.quiet()
  const submitted = await submitFinal(tb, taskA, a, L10.review)
  const reviewId = submitted.review.id
  const before = await finalAwaiting(tb, a)
  const v = before.version
  const ids = [a, b]
  await tb.quiet()
  const initial = await snapshot(tb, ids)
  const main = (args) => callTool(tb, tb.manager, L10.mainAppend, args)
  const own = (args) => callTool(tb, taskA, L10.ownAppend, args)
  const rows = [
    ['main missing text', () => main({ id: a }), L10.code.invalidInput, L10.field.text],
    ['main empty text', () => main({ id: a, text: '' }), L10.code.invalidInput, L10.field.text],
    ['main blank text', () => main({ id: a, text: '  \t\n ' }), L10.code.invalidInput, L10.field.text],
    ['main non-string text', () => main({ id: a, text: 42 }), L10.code.invalidInput, L10.field.text],
    ['own blank text', () => own({ taskId: a, text: '   ' }), L10.code.invalidInput, L10.field.text],
    ['own missing text', () => own({ taskId: a }), L10.code.invalidInput, L10.field.text],
    // TB2a: main's Default-pinned append refuses a missing/foreign task with task-not-in-project.
    ['main unknown task', () => main({ id: FIXTURE.oldId(1010), text: 'fbtest l10 unknown task' }), L10.code.taskNotInProject, undefined],
    ['own tool asking for B', () => own({ taskId: b, text: 'fbtest l10 foreign append' }), L10.code.notOwned, undefined],
    ['main tool forced as task A', () => callTool(tb, tb.manager, L10.mainAppend, { id: a, text: 'fbtest l10 forced manager' }, taskA), L10.code.notManager, undefined],
    ['main expectedVersion v - 1', () => main({ id: a, text: 'fbtest l10 stale minus', expectedVersion: v - 1 }), L10.code.stale, L10.field.expectedVersion],
    ['main expectedVersion v + 1', () => main({ id: a, text: 'fbtest l10 stale plus', expectedVersion: v + 1 }), L10.code.stale, L10.field.expectedVersion],
    ['own expectedVersion v - 1', () => own({ taskId: a, text: 'fbtest l10 own stale minus', expectedVersion: v - 1 }), L10.code.stale, L10.field.expectedVersion],
    ['own expectedVersion v + 1', () => own({ taskId: a, text: 'fbtest l10 own stale plus', expectedVersion: v + 1 }), L10.code.stale, L10.field.expectedVersion],
  ]
  await inputs(rows, async (label, invoke, code, field) => {
    await refusedAppend(tb, ids, invoke, code, field, label)
  })
  await tb.quiet()
  assert.deepEqual(await snapshot(tb, ids), initial, 'after every refused append the card, review, additions, stored board, queue, lanes and notices are unchanged')
  const still = await tb.task(a)
  assert.deepEqual([still.status, still.review?.id, still.version], [STATUS.awaitingReview, reviewId, v], 'control: refusals did not auto-return or clear the final review')
  assert.deepEqual(additionsOf(still), [], 'control: refusals wrote no addition')

  // Ordinary note edit is not an append: note/version change, task stays awaiting_review with its review, no addition/fact.
  const markNote = await marks(tb)
  const edited = await tb.ok(TOOL.update, { id: a, note: L10.updateNote })
  assert.equal(edited.ok, true)
  const afterNote = await tb.task(a)
  assert.equal(afterNote.note, L10.updateNote, 'ordinary note edit stores the note')
  assert.equal(afterNote.version, v + 1, 'ordinary note edit rises the version once')
  assert.equal(afterNote.status, STATUS.awaitingReview, 'ordinary note edit does NOT auto-return the task')
  assert.equal(afterNote.review?.id, reviewId, 'ordinary note edit keeps the pending final review')
  assert.deepEqual(additionsOf(afterNote), [], 'ordinary note edit creates no addition')
  assert.deepEqual(pickProtected({ ...afterNote, note: before.note }), pickProtected(before), 'ordinary note edit overwrites no brief/requirements/ownerWords')
  assert.equal(await tb.call('coreTaskQueueCount'), markNote.queue, 'ordinary note edit queues no delivery/fact')
  await assertMainUntouched(tb, markNote, a, [reviewId, L10.keyPrefix], 'ordinary note edit')

  // BVA accepted control: the current expectedVersion (after the ordinary note edit) accepts and auto-returns, with the old version stale.
  const current = afterNote.version
  const mark = await marks(tb)
  const value = await appendMain(tb, a, L10.append.z, { expectedVersion: current })
  const card = await assertMainAnswer(tb, value, a, L10.append.z, current, STATUS.inProgress)
  assert.ok(card.review == null, 'control: accepted append clears the final review')
  assert.equal(card.status, STATUS.inProgress, 'control: accepted append auto-returns to in_progress')
  assert.deepEqual(pickProtected(card), { ...pickProtected(before), note: L10.updateNote }, 'control: brief/ownerWords preserved, edited note kept')
  const since = await queueSince(tb, mark.queue)
  await assertAdditionDelivery(tb, since, a, taskA, [value.addition], [L10.append.z], [fields.title, fields.goal, fields.criteria, fields.background, fields.note, L10.updateNote, a], 'accepted current-version append Z')
  await assertMainUntouched(tb, mark, a, [L10.append.z, value.addition.id, L10.keyPrefix], 'accepted current-version append Z')
  assert.equal(await tb.call('l10ArchiveCount'), mark.archive, 'append still archives nothing')
  await refusedAppend(tb, ids, () => main({ id: a, text: 'fbtest l10 old version after accept', expectedVersion: current }), L10.code.stale, L10.field.expectedVersion, 'old expectedVersion after acceptance stale')
})

l10Row('L10-BOUND-FINAL', 'final vs in_progress partition', 'EP/DT partition: a final awaiting_review card returns to in_progress on append (review kind final, cleared), an in_progress card stays in_progress with no review ever created, and a step-derived awaiting_review task (task.review absent, step record kind step) stays awaiting_review; ordinary note edits on each do not auto-return', async (tb) => {
  const fields = DATA.fields('partition')
  const finalId = await ownerCreatesCard(tb, fields, DATA.ownerAnswer)
  const inProgId = await tb.addOne(FIXTURE.title('l10 partition in_progress'), DATA.fields('partitionInProgress'))
  const stepId = await taskWith(tb, 'l10 partition step', [[reviewStep('R')], ['N']])
  const [taskFinal, taskInProg] = [await taskSession(tb, finalId), await taskSession(tb, inProgId)]
  const taskStep = await taskSession(tb, stepId)
  const { recordId } = await inReview(tb, stepId, 'R')
  await tb.quiet()
  await submitFinal(tb, taskFinal, finalId, L10.review)
  const finalCard = await finalAwaiting(tb, finalId)
  const inProgBefore = await tb.task(inProgId)
  const stepBefore = await tb.task(stepId)
  assert.deepEqual([finalCard.status, finalCard.review?.kind], [STATUS.awaitingReview, L10.reviewKind], 'partition: final awaiting_review has review kind final')
  assert.equal(inProgBefore.status, STATUS.inProgress, 'partition: in_progress has no final review')
  assert.ok(inProgBefore.review == null, 'partition: in_progress review absent')
  assert.equal(stepBefore.status, STATUS.awaitingReview, 'partition: step-derived awaiting_review task status')
  assert.ok(stepBefore.review == null, 'partition: step-derived awaiting_review has no final task review')
  assert.equal(stepsOf(stepBefore).R.review_record?.kind, PROCEDURE.reviewKind.step, 'partition: its review lives on the step')
  assert.equal(stepsOf(stepBefore).R.review_record?.id, recordId, 'partition: its step review id')

  // Decision table inputs: append to each status/review-source row via main; observe resulting status/review.
  await inputs([
    ['final awaiting_review -> in_progress', finalId, taskFinal, STATUS.inProgress, finalCard.version],
    ['in_progress (no review) -> in_progress', inProgId, taskInProg, STATUS.inProgress, inProgBefore.version],
  ], async (label, id, sessionId, expectedStatus, beforeVersion) => {
    const mark = await marks(tb)
    const value = await appendMain(tb, id, L10.append.x)
    const card = await assertMainAnswer(tb, value, id, L10.append.x, beforeVersion, expectedStatus)
    assert.ok(card.review == null, label + ': no pending review after append: ' + json(card.review))
    const since = await queueSince(tb, mark.queue)
    await assertAdditionDelivery(tb, since, id, sessionId, [value.addition], [L10.append.x], [id, L10.keyPrefix], label)
    await assertMainUntouched(tb, mark, id, [L10.append.x, value.addition.id, L10.keyPrefix], label)
  })
  // Step-derived row: append keeps awaiting_review and open step record.
  const markStep = await marks(tb)
  const stepX = await appendMain(tb, stepId, L10.append.x)
  const stepAfter = await assertMainAnswer(tb, stepX, stepId, L10.append.x, stepBefore.version, STATUS.awaitingReview)
  assert.ok(stepAfter.review == null, 'step-derived waiting: no final review created')
  assert.equal(stepsOf(stepAfter).R.status, STATUS.awaitingReview, 'step-derived waiting: step still awaiting_review')
  assert.equal(stepsOf(stepAfter).R.review_record?.id, recordId, 'step-derived waiting: step record still open with the same id')
  assert.equal((await waitingRow(tb, stepId))?.cardId, recordId, 'step-derived waiting: waiting card still open')
  const stepCalls = await queueSince(tb, markStep.queue)
  assert.equal(stepCalls.calls.length, 1, 'step-derived append publishes only its one addition call')
  await assertAdditionDelivery(tb, stepCalls, stepId, taskStep, [stepX.addition], [L10.append.x], [stepId, L10.keyPrefix], 'step-derived waiting append')

  // Ordinary note edits on a fresh final awaiting_review and on an in_progress card never auto-return.
  const noteFinal = await ownerCreatesCard(tb, DATA.fields('noteFinal'), DATA.ownerAnswer)
  const taskNote = await taskSession(tb, noteFinal)
  await submitFinal(tb, taskNote, noteFinal, L10.review)
  const noteBefore = await finalAwaiting(tb, noteFinal)
  await tb.quiet()
  const markNote = await marks(tb)
  await tb.ok(TOOL.update, { id: noteFinal, note: L10.updateNote })
  const noteAfter = await tb.task(noteFinal)
  assert.deepEqual([noteAfter.status, noteAfter.review?.id, noteAfter.version], [STATUS.awaitingReview, noteBefore.review.id, noteBefore.version + 1], 'note edit on final awaiting_review keeps status/review and only rises version')
  assert.deepEqual(additionsOf(noteAfter), [], 'note edit on final awaiting_review adds no addition')
  assert.equal(await tb.call('coreTaskQueueCount'), markNote.queue, 'note edit queues no delivery')
  await assertMainUntouched(tb, markNote, noteFinal, [noteBefore.review.id, L10.keyPrefix], 'note edit on final awaiting_review')
  const markInProg = await marks(tb)
  await tb.ok(TOOL.update, { id: inProgId, note: L10.updateNote })
  const inProgAfter = await tb.task(inProgId)
  assert.equal(inProgAfter.status, STATUS.inProgress, 'note edit on in_progress stays in_progress')
  assert.ok(inProgAfter.review == null, 'note edit creates no review')
  assert.equal(await tb.call('coreTaskQueueCount'), markInProg.queue, 'note edit on in_progress queues no delivery')
})
