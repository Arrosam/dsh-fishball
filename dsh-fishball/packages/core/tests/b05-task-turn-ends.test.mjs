/**
 * B05 (区分无人执行与等待 / avoid idle wake loops; DESIGN §41.1 B05), core's half: the board-only member
 * fishballInstance.boardQueue.onTaskTurnEnd(listener). Written from the lead's requirements of 2026-12-19 only (core's
 * src/ is a black box).
 *
 * Requirement facts restated:
 * - C1 Only the board producer (traced caller package fishball-taskboard) may call it, authenticated like
 *   boardQueue.enqueueForTask / setSource: any other caller is refused WakeRefusal 'wake-invalid'. A listener that is not
 *   a function is a TypeError. It answers an unsubscribe function; the registration is also withdrawn when the
 *   registering plugin's context is disposed.
 * - C2 The listener is called once for every turn end of each task Session's own lane (a Session core initialised with
 *   the task identity, created through taskSessions.create), with the driver's turn fact plus that task's id:
 *   {taskId, sessionId, turn, seq, startedAtMs, endedAtMs, outcome, admitted}. Main's turn ends are not delivered;
 *   one task's turn end is reported only with that task's id. A throwing listener does not stop other listeners.
 *
 * Level: system. A booted DSH 0.3 with core (the W03/L02 boot: the board row disabled, a stand-in port, task Sessions A
 * and B created by a traced fishball-taskboard row; child ./b05/world.mjs). Observation points: each listener's
 * recorded facts and each Session's durable turn/end events.
 * Techniques: EP over callers and listener values, decision table over Sessions (main / A / B) × outcomes (completed /
 * stopped / interrupted), state transitions of a registration (registered → unsubscribed; registered → row unloaded).
 *
 * Case matrix:
 * B05-C1a the board registers a function → resolves to a function (the unsubscribe).
 * B05-C1b another plugin's row, the board's member detached, the service from the harness context → wake-invalid; their
 *   listeners never receive a fact.
 * B05-C1c the board registers null, undefined, a string, an object, a number → TypeError.
 * B05-C2a A completes a turn → exactly one fact {taskId: A, sessionId: A, turn, seq, startedAtMs ≤ endedAtMs, outcome
 *   completed, admitted: array}, matching A's turn/end event; a second turn → one more with a later seq.
 * B05-C2b main completes a turn → no fact; B completes a turn → one fact with taskId B only.
 * B05-C2c A's turn stopped by the owner → one fact outcome 'stopped'; A's turn failing → one fact 'interrupted'.
 * RV-T1 (the lead, 2026-12-23) a turn that ended in an error carries errorCode: DSH's code when it is a plain code word
 *   (letters, digits, . _ -, 1 to 64 of them), never the message; absent for every other outcome and any other code.
 * B05-C2d a listener registered before another throws on every fact → the other still gets each fact.
 * B05-C1d unsubscribe → no later fact for that listener (others still get theirs); a row that registered and was
 *   unloaded → its listener never gets a fact.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { HARNESS, json } from './w03/fixture.mjs'
import { B05_WORLD as BW } from './b05/names.mjs'

/** The B05 oracle (the lead's requirements of 2026-12-19; contracts WAKE_REFUSAL and fishball-shared TURN_OUTCOME). */
const B05 = Object.freeze({
  invalid: 'wake-invalid',
  typeError: 'TypeError',
  outcome: Object.freeze({ completed: 'completed', stopped: 'stopped', interrupted: 'interrupted' }),
  /** The fact's members (the driver's turn fact plus the task's id). */
  keys: Object.freeze(['taskId', 'sessionId', 'turn', 'seq', 'startedAtMs', 'endedAtMs', 'outcome', 'admitted']),
  functionType: 'function',
})
/** Test data. */
const TASK = Object.freeze({ A: 't_b05_core_A', B: 't_b05_core_B' })
const DATA = Object.freeze({ failure: 'fbtest-b05-model-failure', holdAt: 1 })
const OPTIONS = Object.freeze({ timeout: 300_000 })
const EXTENSION = path.join(import.meta.dirname, 'b05', 'world.mjs')
/** The labels of the listeners the cases register. */
const L = Object.freeze({
  board: 'board', other: 'other', detached: 'detached', root: 'root', thrower: 'thrower', after: 'after',
  dropped: 'dropped', unloaded: 'unloaded',
})

const H = {}
before(async () => {
  H.h = await bootCore(undefined, { extension: EXTENSION, overlay: HARNESS.overlay, profileConfig: HARNESS.profileConfig })
  H.main = (await H.h.call('ensure')).id
  assert.deepEqual(await H.h.call('w03PortRegister', { kind: 'full' }), { ok: true }, 'harness: the stand-in is the only port')
  H.A = await createTask(TASK.A)
  H.B = await createTask(TASK.B)
  assert.equal(new Set([H.main, H.A, H.B]).size, 3, 'harness: three distinct Sessions')
  assert.deepEqual(await H.h.call('l02BoardReady'), { ok: true }, 'harness: the board opened its queue and registered its view')
  // Registered once, before any case turn: every case reads what these listeners got since its own mark.
  H.subscribed = await subscribe({ label: L.board })
})
after(() => H.h?.stop())

async function createTask(taskId) {
  const out = await H.h.call('l02CreateTask', { taskId })
  assert.equal(out?.ok, true, 'harness: the board creates the task Session of ' + taskId + ': ' + json(out))
  return out.sessionId
}
const subscribe = (args) => H.h.call('b05Subscribe', args)
const facts = async (label = L.board) => (await H.h.call('b05Facts', { label })).map((x) => x.fact)
/** Facts of `label` from index `from` that `pick` selects. */
const factsSince = async (from, pick = () => true, label = L.board) => (await facts(label)).slice(from).filter(pick)
const ofSession = (sessionId) => (f) => f.sessionId === sessionId

/** Waits until `label` has `count` facts of `sessionId` since `from`, then a settle spell; answers them. */
async function factsOf(sessionId, from, count, label = L.board) {
  await until(async () => (await factsSince(from, ofSession(sessionId), label)).length >= count, HARNESS.budget.routeMs, HARNESS.budget.pollMs)
  await sleep(HARNESS.budget.settleMs)
  return factsSince(from, ofSession(sessionId), label)
}
/** One completed turn of a Session (the fake model answers plain text). */
const turn = (sessionId) => H.h.call('turn', { sessionId })
/** The owner's Stop of a running turn of a Session. */
async function stoppedTurn(sessionId) {
  await H.h.call('startTurn', { sessionId, holdAt: DATA.holdAt })
  assert.ok(await until(() => H.h.call('held', { sessionId }), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: the turn is running')
  await H.h.call('stopTurn', { sessionId })
}
/** A turn whose model request fails (an error end). */
async function failedTurn(sessionId, code = DATA.failure) {
  await H.h.call('queue', { sessionId, scripts: [[{ fail: code }]] })
  await turn(sessionId)
}
/** The fact has exactly the members of the contract, for task taskId's Session sessionId, ending with outcome. */
function factShape(f, { taskId, sessionId, outcome, errorCode }, label) {
  // An interrupted turn here is always one that ended in its own error (RV5-B).
  const error = outcome === B05.outcome.interrupted
  assert.deepEqual(Object.keys(f).sort(), [...B05.keys, ...(error ? ['error'] : []), ...(errorCode === undefined ? [] : ['errorCode'])].sort(), label + ': the members: ' + json(f))
  assert.equal(f.taskId, taskId, label + ': taskId')
  assert.equal(f.sessionId, sessionId, label + ': sessionId')
  assert.equal(f.outcome, outcome, label + ': outcome')
  assert.equal(f.errorCode, errorCode, label + ': errorCode')
  assert.equal(f.error, error ? true : undefined, label + ': error')
  for (const key of ['turn', 'seq']) assert.ok(Number.isSafeInteger(f[key]) && f[key] >= 0, label + ': ' + key + ' an integer: ' + json(f))
  for (const key of ['startedAtMs', 'endedAtMs']) assert.ok(Number.isFinite(f[key]), label + ': ' + key + ' a time: ' + json(f))
  assert.ok(f.startedAtMs <= f.endedAtMs, label + ': started before it ended: ' + json(f))
  assert.ok(Array.isArray(f.admitted), label + ': admitted is a list: ' + json(f))
}
/** The fact names the newest turn/end event of the Session's log (its seq, and its turn number). */
async function matchesLog(f, sessionId, label) {
  const ends = await H.h.call('b05TurnEnds', { sessionId })
  const end = ends.find((e) => e.seq === f.seq)
  assert.ok(end, label + ': the fact\'s seq is a turn/end of ' + sessionId + ': ' + json({ fact: f, ends }))
  if (end.turn !== null) assert.equal(f.turn, end.turn, label + ': the turn number of that turn/end')
}

// ---------------------------------------------------------------------------------------------- C1: who may call

test('B05-C1a the board registers a listener: resolved, answering a function (its unsubscribe)', OPTIONS, async () => {
  assert.deepEqual(H.subscribed, { ok: true, returns: B05.functionType }, 'the board\'s registration: ' + json(H.subscribed))
})

test('B05-C1b only the board producer: another plugin, the board\'s member detached and the service from the harness context are wake-invalid; their listeners never get a fact', OPTIONS, async () => {
  for (const [label, args] of [
    [L.other, { caller: BW.other }],
    [L.detached, { how: BW.how.detached }],
    [L.root, { how: BW.how.root }],
  ]) {
    const out = await subscribe({ label, ...args })
    assert.equal(out?.ok, false, label + ': refused: ' + json(out))
    assert.equal(out.error?.code, B05.invalid, label + ': code: ' + json(out))
  }
  const from = (await facts()).length
  await turn(H.A)
  assert.equal((await factsOf(H.A, from, 1)).length, 1, 'control: the board\'s listener got A\'s turn end')
  for (const label of [L.other, L.detached, L.root]) assert.deepEqual(await facts(label), [], label + ': never called')
})

test('B05-C1c EP listener: the board registering a value that is not a function gets a TypeError', OPTIONS, async () => {
  for (const kind of Object.keys(BW.notFunction)) {
    const out = await H.h.call('b05SubscribeValue', { kind })
    assert.equal(out?.ok, false, kind + ': refused: ' + json(out))
    assert.equal(out.error?.name, B05.typeError, kind + ': a TypeError: ' + json(out))
  }
})

// ------------------------------------------------------------------------------------------- C2: the turn ends

test('B05-C2a A\'s own completed turn ends: one fact per turn end, the driver\'s fact plus A\'s id, matching A\'s turn/end; a later turn a later seq', OPTIONS, async () => {
  const from = (await facts()).length
  await turn(H.A)
  const [first, ...more] = await factsOf(H.A, from, 1)
  assert.deepEqual(more, [], 'exactly one fact for one turn end: ' + json([first, ...more]))
  factShape(first, { taskId: TASK.A, sessionId: H.A, outcome: B05.outcome.completed }, 'first')
  await matchesLog(first, H.A, 'first')
  await turn(H.A)
  const both = await factsOf(H.A, from, 2)
  assert.equal(both.length, 2, 'one more fact for one more turn end: ' + json(both))
  factShape(both[1], { taskId: TASK.A, sessionId: H.A, outcome: B05.outcome.completed }, 'second')
  await matchesLog(both[1], H.A, 'second')
  assert.ok(both[1].seq > first.seq, 'a later turn end has a later seq: ' + json(both))
  assert.ok(both[1].turn > first.turn, 'and a later turn: ' + json(both))
})

test('B05-C2b DT Session: main\'s completed turn end is not delivered; B\'s is delivered with B\'s id only', OPTIONS, async () => {
  const from = (await facts()).length
  await turn(H.main)
  await sleep(HARNESS.budget.settleMs)
  assert.deepEqual(await factsSince(from), [], 'main\'s turn end: no fact: ' + json(await factsSince(from)))
  await turn(H.B)
  const got = await factsOf(H.B, from, 1)
  assert.equal(got.length, 1, 'one fact for B\'s turn end: ' + json(got))
  factShape(got[0], { taskId: TASK.B, sessionId: H.B, outcome: B05.outcome.completed }, 'B')
  const all = await factsSince(from)
  assert.deepEqual(all.map((f) => [f.taskId, f.sessionId]), [[TASK.B, H.B]], 'nothing else, nothing with A\'s id: ' + json(all))
})

test('B05-C2c DT outcome: the owner\'s Stop of A\'s turn gives one fact with outcome stopped; a failing turn of A one with outcome interrupted', OPTIONS, async () => {
  let from = (await facts()).length
  await stoppedTurn(H.A)
  let got = await factsOf(H.A, from, 1)
  assert.equal(got.length, 1, 'one fact for the stopped turn: ' + json(got))
  factShape(got[0], { taskId: TASK.A, sessionId: H.A, outcome: B05.outcome.stopped }, 'stopped')
  await matchesLog(got[0], H.A, 'stopped')
  from = (await facts()).length
  await failedTurn(H.A)
  got = await factsOf(H.A, from, 1)
  assert.equal(got.length, 1, 'one fact for the failed turn: ' + json(got))
  factShape(got[0], { taskId: TASK.A, sessionId: H.A, outcome: B05.outcome.interrupted, errorCode: DATA.failure }, 'interrupted')
  await matchesLog(got[0], H.A, 'interrupted')
})

test('RV-T1-BVA errorCode of a failing turn: a plain code word of 1 and 64 characters and one with every allowed sign is given as is; 65 characters, a path, a text, a non-ASCII letter, a line end are dropped; the message never appears', OPTIONS, async () => {
  const kept = ['E', 'x'.repeat(64), 'Rate_limit.v2-429']
  // DSH itself replaces an empty code (by UNKNOWN), so none can end a turn.
  const dropped = ['x'.repeat(65), '/Users/fbtest/secret', 'the model said no', 'Zugriff_verwehrt_ü', 'CODE\n']
  for (const code of [...kept, ...dropped]) {
    const from = (await facts()).length
    await failedTurn(H.A, code)
    const got = await factsOf(H.A, from, 1)
    assert.equal(got.length, 1, json(code) + ': one fact')
    const end = (await H.h.call('b05TurnEnds', { sessionId: H.A })).find((e) => e.seq === got[0].seq)
    assert.equal(end?.reason?.kind, 'error', 'harness: ended in an error: ' + json(end))
    if (kept.includes(code)) assert.equal(end.reason.error?.code, code, 'harness: DSH\'s own code')
    factShape(got[0], { taskId: TASK.A, sessionId: H.A, outcome: B05.outcome.interrupted, errorCode: kept.includes(code) ? code : undefined }, json(code))
    if (end.reason.error?.message) assert.equal(json(got[0]).includes(end.reason.error.message), false, json(code) + ': no message')
  }
})

test('B05-C2d a listener that throws does not stop the next one: both are called for each turn end', OPTIONS, async () => {
  assert.deepEqual(await subscribe({ label: L.thrower, throwing: true }), { ok: true, returns: B05.functionType })
  assert.deepEqual(await subscribe({ label: L.after }), { ok: true, returns: B05.functionType })
  for (let i = 1; i <= 2; i += 1) {
    await turn(H.B)
    assert.equal((await factsOf(H.B, 0, i, L.after)).length, i, 'turn end ' + i + ': the listener after the thrower still called')
    assert.equal((await factsSince(0, ofSession(H.B), L.thrower)).length, i, 'turn end ' + i + ': the thrower called too')
  }
  assert.equal(await H.h.call('b05Unsubscribe', { label: L.thrower }), true)
  assert.equal(await H.h.call('b05Unsubscribe', { label: L.after }), true)
})

test('B05-C1d ST registration: unsubscribed → no later fact for it (the board\'s still gets one); a row that registered and was unloaded → never called', OPTIONS, async () => {
  assert.deepEqual(await subscribe({ label: L.dropped }), { ok: true, returns: B05.functionType })
  assert.deepEqual(await H.h.call('b05SubscribeThenUnload', { label: L.unloaded }), { ok: true, returns: B05.functionType }, 'precondition: the loaded board row registered')
  await turn(H.A)
  assert.equal((await factsOf(H.A, 0, 1, L.dropped)).length, 1, 'control: registered, it is called')
  assert.equal(await H.h.call('b05Unsubscribe', { label: L.dropped }), true, 'harness: unsubscribed')
  const from = (await facts()).length
  await turn(H.A)
  assert.equal((await factsOf(H.A, from, 1)).length, 1, 'control: the board\'s listener got the later turn end')
  assert.equal((await factsSince(0, () => true, L.dropped)).length, 1, 'unsubscribed: no later fact')
  assert.deepEqual(await facts(L.unloaded), [], 'its row unloaded: never called')
})
