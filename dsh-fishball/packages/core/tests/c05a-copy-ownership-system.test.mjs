/**
 * C05a (按发出时点归属知悉副本 / a task answer copy belongs to the main recorded at its round's first formal send;
 * split task C05a) on a booted DSH with core (main row src/main/index.js, its real wiring of question cards,
 * answer copies, commit gate, queue, driver and recipients), task Sessions from taskSessions.create, a
 * stand-in board port, the owner's routes over HTTP, the scripted model, real S06 Clear through the row's
 * private owner reset (captured by a loader shim, see ./c05a/world.mjs) and real restarts. Black box, from the
 * C05a requirements and C05/C03a facts only: nothing here writes a copy record, native message or model input.
 *
 * Requirement facts restated:
 * - A task round's close is its formal send; the copies belong to the main recorded at the send's durable commit
 *   (the first formal send). A Clear's commit switches main to a new Session (old one archived). Clear and send
 *   are serialized by one shared commit gate; whichever commits first decides ownership.
 * - Copies sent before a Clear stay with the old main only, even if main never opened a turn or converted them;
 *   copies sent after a Clear belong to the new main only; held answers write nothing.
 * - Retries, repeated closes, restart recovery, backfill and native conversion never re-read the active main:
 *   they stay with the pinned main; old + new hold exactly one copy; the task receives its answer once; no main
 *   starts a turn/step or gets an inbox entry from a copy; backfill writes into an archived old main's stored
 *   log without resuming/waking it.
 * - The owner's real input (T04) never includes a copy's native message (source kind fishball-task-answer-copy).
 *
 * Oracles: durable logs read through DSH persistence without opening an Agent (plugin records, native user
 * messages, turn/start and step events, admitted task messages), the scripted model's request digests per
 * Session, Agent create/resume/resolve attempts recorded by the world, core's published readers
 * (manager.answerCopies live and over a stored log, manager.ownerInputBlocks), and inboxes of live Agents.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C05a-1 | ST (send -> Clear before any natural turn) | task card answered/closes under M1; record written; real Clear to M2; owner turn on M2 | M1 log/query keep one record (no native); M2 log/query/request carry no copy; M1 no turn/step/backfill; M2 gets only its owner turn; ownerInputBlocks = owner only |
 * | C05a-2 | ST (held -> Clear -> explicit close), BVA (one of two questions) | M1: q1 staged held (no record); Clear; explicit deck-close on the unchanged round under M2 | no copy in M1 before/after; one record in M2 only; M2 first natural request carries it once before the prompt; task received q1 once; ownerInputBlocks excludes copy |
 * | C05a-3a | ST/DT (send commits before Clear), EP (multi-select+text and skip) | M1: two questions answered in one submission (closes); Clear; retry same submission + repeated close before and after crash restart | two copies pinned M1, unchanged by retries/restarts; M2 none; total one each; task admissions once; no new turns/steps/inboxes; no old Agent resume on restart |
 * | C05a-3b | ST/DT (Clear commits before send), state (main with a completed turn -> Clear) | M1 completes an owner turn; card filed; Clear; answer closes under M2; retries before/after restart | one copy pinned M2; M1 none (old turns untouched); retries/restart unchanged; M2 first request carries once; no extra turns/steps |
 * | C05a-3c delayed | ST/DT (send commits first; copy write paused at DSH sessionPersistence.open while real Clear is requested) | M1 cold; live task card closes; the copy persistence open(M1, write) is held; close delivered to the task; real Clear started while held; write released; retries and crash restart | M1 has no record before release; Clear completes after the send commit and archives M1; released write lands exactly one record in old M1 only (pinned mainSessionId M1), M1 no native/turn/step/inbox/Agent resume; M2 log/query/native/request carry none; retries/restart keep one; task answered once |
 * | C05a-3c concurrent | ST/concurrency (Clear and send started together; either commit order) | send POST and real Clear in flight together; retry same submission/close before and after crash restart; owner turn on M2 | one copy lands in exactly one main, the other main holds none; retries/restart copy nothing across; task answered once; no turn/step from the copy; if M2 owns it its first request carries it once, else M2 has no marker (deterministic orders are 3a/3b/3c delayed/3d) |
 * | C05a-3d | ST missing-record crash (copy write held at DSH sessionPersistence.open; SIGKILL before M1 has any record), real Clear, publication recovery | M1 cold; live task card closes (hold triggered, close delivered); kill while M1 record unwritten; restart cold; real Clear archives M1; open M2; retry and second restart | M1 stored log has 0 records before kill; after opening M2 publication recovery backfills exactly one record pinned M1; M1 Agent never created/resumed/resolved, no turn/step/inbox, no native; M2 no record/native/query/request; retries/second restart keep one; task admitted the answer once |
 * | C05a-4 | ST (state: main busy with a held request when Clear happens) | M1 turn held at first request; task closes -> record; real Clear cancels/rotates; release; owner turn on M2 | copy stays M1 only (in-flight request had none, no native in M1); M2 clean and its owner request has no copy; M1 no extra turn/step |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { C01 } from './c01/names.mjs'
import { C05 } from './c05/names.mjs'
import { C05A } from './c05a/names.mjs'

const SYS = Object.freeze({ extension: path.join(import.meta.dirname, 'c05a', 'world.mjs'), overlay: Object.freeze([C01.boardOff]) })
const R = C05.route
const B = C05A.budget
const OPTIONS = Object.freeze({ timeout: B.testMs })
const json = (value) => JSON.stringify(value)
const short = () => randomUUID().slice(0, 8)
const marker = (label) => 'fbtest-c05a:' + label + ':' + randomUUID()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const count = (text, needle) => String(text ?? '').split(needle).length - 1
const text = (value) => ({ type: C05.dsh.text, text: value })

const H = { bindings: {}, titles: {}, mode: C05.titleMode.table }
const call = (op, args) => H.h.call(op, args)
const boot = (home) => bootCore(home, { extension: SYS.extension, overlay: SYS.overlay, profileConfig: C05.profileConfig })
const registerPort = async (mode = H.mode) => assert.deepEqual(await call('c05Port', { mode, bindings: H.bindings, titles: H.titles }), { ok: true }, 'harness: the stand-in port registers')

/** A real boot of the same home (crash kill or graceful stop), port re-registered; with open, core's ensure opens the recorded main. */
async function restart(kind, { open = true } = {}) {
  const home = H.h.home
  if (kind === 'crash') await H.h.kill()
  else await H.h.stop()
  H.h = await boot(home)
  await registerPort()
  if (open) await openMain()
}
async function openMain() {
  const id = (await call('ensure')).id
  H.M = id
  return id
}
/** Real S06 owner Clear: the new main id, opened and current; old main id. */
async function clearMain() {
  const old = H.M
  const out = await call('c05aClear')
  assert.equal(out.ok, true, 'harness: real Clear succeeds: ' + json(out))
  assert.equal(out.oldId, old, 'harness: Clear started from the recorded main')
  assert.notEqual(out.id, old, 'Clear gave main a new Session id')
  H.M = out.id
  assert.equal((await call('managerId')), out.id, 'the manager names the new main')
  assert.equal(await openMain(), out.id, 'ensure opens the same new main')
  return { old, id: out.id }
}

/** A new board task with its own Session and a title in the stand-in table. */
async function newTask(label) {
  const taskId = 'fbtest-c05a-' + label + '-' + short()
  const title = 'C05a task ' + label + ' ' + short()
  H.titles[taskId] = title
  await call('c05SetTitle', { taskId, title })
  const out = await call('createTask', { taskId })
  assert.equal(out.live, true, 'harness: task ' + label + ' is live: ' + json(out))
  H.bindings[taskId] = out.sessionId
  return { taskId, sessionId: out.sessionId, title }
}

/** The first frame of core's asks events route. */
async function frame() {
  const probe = await JsonSseProbe.world(H.h, R.events)
  try {
    assert.ok(await probe.wait((messages) => messages.length > 0, B.frameMs), 'a frame on ' + R.events)
    return probe.messages[0]
  } finally { await probe.close() }
}
/** A task files one card through its own ask_user. */
async function taskAsk(task, questions) {
  const out = await call('cardCall', { sessionId: task.sessionId, via: C01.via.definition, name: C05.tools.ask, args: { [C05.argument]: task.taskId, questions } })
  assert.equal(out.threw, false, 'harness: ' + task.taskId + ' files a card: ' + json(out))
  return out.value.cardId
}
/** The issuer round of sessionId and the card's version as a frame names them. */
async function roundOf(sessionId, cardId) {
  const f = await frame()
  const card = f.cards.find((c) => c.cardId === cardId)
  const deckId = sessionId === H.M ? f.deckId : (f.decks ?? []).find((d) => d.sessionId === sessionId)?.deckId
  assert.ok(card && deckId, 'harness: the frame names the card and its round: ' + json(f))
  return { deckId, version: card.version }
}
const post = async (route, body) => { const out = await H.h.request(route, { method: R.post, body }); return { status: out.status, json: out.json } }
/** One owner answer POST of answers for cardId filed by sessionId; answers {body, deckId, out}. */
async function answer(sessionId, cardId, answers) {
  const { deckId, version } = await roundOf(sessionId, cardId)
  const body = { sessionId, deckId, submissionId: randomUUID(), cards: [{ cardId, version, answers }] }
  return { body, deckId, out: await post(R.answer, body) }
}
const closeDeck = (sessionId, deckId) => post(R.deckClose, { sessionId, deckId })
/** A prepared owner answer body for task cardId (answers held in the frame's round, not sent yet). */
async function answerBody(task, cardId, answers) {
  const { deckId, version } = await roundOf(task.sessionId, cardId)
  return { sessionId: task.sessionId, deckId, submissionId: randomUUID(), cards: [{ cardId, version, answers }] }
}

const records = (sessionId = H.M) => call('c05Records', { sessionId })
const natives = (sessionId = H.M) => call('c05Natives', { sessionId })
const mainState = (sessionId = H.M) => call('c05aMain', { sessionId })
async function queryLive(sessionId = H.M) {
  const out = await call('c05Query', { sessionId })
  assert.ok(Array.isArray(out.value), 'answerCopies resolves to an array: ' + json(out))
  return out.value
}
async function queryStored(sessionId) {
  const out = await call('c05aQueryStored', { sessionId })
  assert.ok(Array.isArray(out.value), 'stored answerCopies resolves to an array: ' + json(out))
  return out.value
}
const recordsOf = (all, question) => all.filter((r) => r.data?.question === question)
const nativesOf = (all, copyId) => all.filter((n) => n.data?.id === C05.native.idPrefix + copyId || n.data?.source?.copyId === copyId)
/** Waits (harness budget) until sessionId's log holds a record of each question. */
async function recordsFor(sessionId, questions) {
  return (await until(async () => { const all = await records(sessionId); return questions.every((q) => recordsOf(all, q).length > 0) && all }, B.writeMs, B.pollMs)) || records(sessionId)
}
const requestsSince = (since, sessionId = H.M) => call('requests', { sessionId, since })
const admissions = (sessionId, markerText) => call('c05aTaskAdmissions', { sessionId, marker: markerText })
const ownerInput = (turn, sessionId = H.M) => call('c05OwnerInput', { sessionId, turn })

/** R1's copy record of one answered question (copyId taken from the record). */
function assertRecord(record, expected, label) {
  assert.ok(record, label + ': a record exists')
  assert.equal(record.ignorable, true, label + ': an ignorable plugin record')
  assert.equal(typeof record.data.copyId, 'string', label + ': copyId is a string')
  assert.ok(record.data.copyId.length > 0, label + ': copyId is not blank')
  const want = { version: C05.record.version, copyId: record.data.copyId, ...expected }
  if (want.custom === undefined) delete want.custom
  assert.deepEqual(record.data, want, label + ': the record data')
  assert.equal(Object.hasOwn(record.data, 'custom'), expected.custom !== undefined, label + ': custom present only when given')
}
/** R3's native message for record. */
function assertNative(native, record, label) {
  const d = record.data
  assert.equal(native.data.id, C05.native.idPrefix + d.copyId, label + ': message id')
  assert.equal(native.data.role, C05.native.role, label + ': role')
  assert.deepEqual(native.data.source, { kind: C05.native.sourceKind, copyId: d.copyId }, label + ': source')
  assert.equal(native.data.content.length, 1, label + ': one block: ' + json(native.data.content))
  const [block] = native.data.content
  assert.equal(block.type, C05.dsh.text, label + ': a text block')
  const parts = [d.taskId, d.question, ...d.selected, ...(d.custom === undefined ? [] : [d.custom]), ...(d.title === null ? [] : [d.title])]
  for (const part of parts) assert.ok(block.text.includes(part), label + ': the text names ' + json(part) + ': ' + json(block.text))
}
/** R2's item for record, nativeSeq as given. */
function assertItem(item, record, nativeSeq, label) {
  const d = record.data
  assert.ok(item, label + ': an answerCopies item')
  const picked = { copyId: item.copyId, taskId: item.taskId, title: item.title, question: item.question, selected: item.selected, recordSeq: item.recordSeq, nativeSeq: item.nativeSeq }
  assert.deepEqual(picked, { copyId: d.copyId, taskId: d.taskId, title: d.title, question: d.question, selected: d.selected, recordSeq: record.seq, nativeSeq }, label + ': the item')
  assert.equal(item.custom, d.custom, label + ': custom')
  assert.equal(Object.hasOwn(item, 'custom'), d.custom !== undefined, label + ': custom present only when given')
}
/** How many copies of one record a request holds. */
function copiesIn(request, record, native) {
  const perCopy = native ? count(native.data.content.map((b) => b?.text ?? '').join('\n'), record.data.question) : 1
  return count(request?.texts, record.data.question) / perCopy
}
const indexIn = (request, needle, source) => (request?.last ?? []).findLastIndex((m) => m.text.includes(needle) && (source === undefined || m.source === source))
/** A main's live inbox holds no copy of question (nothing queued for a next turn or step). */
function assertNoInbox(state, question, label) {
  assert.ok(![...state.nextTurn, ...state.nextStep].some((m) => m.text.includes(question) || String(m.id).startsWith(C05.native.idPrefix)), label + ': no inbox entry: ' + json({ nextTurn: state.nextTurn, nextStep: state.nextStep }))
}
/** A stored main log still holds exactly the given copy records and no natives, turns or steps beyond the baselines. */
async function assertMainKeeps(sessionId, expectedRecords, { turns, steps, label }) {
  const all = await records(sessionId)
  assert.deepEqual(all, expectedRecords, label + ': copy records unchanged')
  assert.deepEqual(await natives(sessionId), [], label + ': no native copy in that main')
  const s = await mainState(sessionId)
  assert.equal(s.turns.length, turns, label + ': no new turn')
  assert.equal(s.stepStarts, steps, label + ': no new step starts')
  assert.equal(s.requests, 0, label + ': no model request in this process')
}
/** No copy of any of questions in this main's log, natives, live query or inbox. */
async function assertNoCopyIn(sessionId, questions, label) {
  const all = await records(sessionId)
  for (const q of questions) assert.deepEqual(recordsOf(all, q.question), [], label + ': no record for ' + q.id)
  const ns = await natives(sessionId)
  for (const q of questions) assert.ok(!json(ns).includes(q.question), label + ': no native copy for ' + q.id)
  if (sessionId === H.M) {
    const items = await queryLive(sessionId)
    for (const q of questions) assert.equal(items.some((i) => i.question === q.question), false, label + ': query has no item for ' + q.id)
    const state = await mainState(sessionId)
    for (const q of questions) assertNoInbox(state, q.question, label + ' ' + q.id)
  }
}

describe('C05a system: a task answer copy keeps the main recorded at its first formal send across a real Clear', () => {
  before(async () => {
    H.h = await boot()
    H.M = (await call('ensure')).id
    await registerPort()
  })
  after(async () => {
    if (H.M) await H.h?.call('release', { sessionId: H.M }).catch(() => {})
    await H.h?.stop()
  })

  test('C05a-1 send and close under M1 before any natural turn, then real Clear: the copy stays in the old main only; M2 gets none and no main gets a turn from it', OPTIONS, async (t) => {
    const M1 = H.M
    const s0 = await mainState(M1)
    assert.deepEqual(s0.turns, [], 'precondition: fresh main M1 has no turns')
    const A = await newTask('A')
    const q = { id: 'c05a-q-a', question: marker('C05a-1 A asks') }
    const cardId = await taskAsk(A, [q])
    const freeText = 'C05a-1 answer ' + short()
    const out = await answer(A.sessionId, cardId, [{ id: q.id, selected: [], custom: freeText }])
    assert.deepEqual(out.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: A\'s last answer closes (formal send) under M1')
    const [record] = recordsOf(await recordsFor(M1, [q.question]), q.question)
    assertRecord(record, { mainSessionId: M1, taskId: A.taskId, title: A.title, sessionId: A.sessionId, deckId: out.deckId, cardId, questionId: q.id, question: q.question, selected: [], custom: freeText }, 'A record pinned M1')
    const m1Before = await mainState(M1)
    assert.deepEqual(m1Before.turns, [], 'no main turn from the send')
    assert.equal(m1Before.requests, 0, 'no main model request from the send')
    assertNoInbox(m1Before, q.question, 'M1 after send')
    assert.deepEqual(await natives(M1), [], 'not converted without a natural request')
    assertItem((await queryLive(M1)).find((i) => i.copyId === record.data.copyId), record, null, 'M1 live query before Clear')
    assertItem((await queryStored(M1)).find((i) => i.copyId === record.data.copyId), record, null, 'M1 stored query before Clear')
    const m1EventsBefore = m1Before.eventCount

    const cleared = await clearMain()
    assert.equal(cleared.old, M1, 'precondition: Clear rotated M1')
    assert.equal(H.M, cleared.id, 'M2 is the current main')
    await sleep(B.quietMs)

    const m1After = await mainState(M1)
    assert.equal(m1After.archived, true, 'M1 is archived by the real Clear')
    assert.equal(m1After.eventCount, m1EventsBefore, 'M1 log gained nothing after Clear')
    await assertMainKeeps(M1, [record], { turns: 0, steps: 0, label: 'old M1 after Clear' })
    assert.equal((await mainState(M1)).agentCalls.resume, 0, 'M1 Agent was never resumed for the copy')
    assert.equal((await mainState(M1)).agentCalls.resolve, 0, 'M1 Agent was never resolved for the copy')
    assertItem((await queryStored(M1)).find((i) => i.copyId === record.data.copyId), record, null, 'M1 stored query after Clear')
    await assertNoCopyIn(H.M, [q], 'new M2 after Clear')

    const ownerText = 'C05a-1 owner fresh prompt ' + short()
    const sM2 = await mainState(H.M)
    const since = await call('now')
    const requests = await call('turn', { sessionId: H.M, text: ownerText })
    const m2After = await mainState(H.M)
    assert.equal(m2After.turns.length, sM2.turns.length + 1, 'M2 starts only the owner\'s one turn, nothing from the old copy')
    assert.equal(requests.length, 1, 'one natural request for the owner turn')
    assert.ok(!requests[0].texts.includes(q.question), 'M2\'s first natural request carries no marker of the old copy: ' + json(requests[0].texts))
    assert.ok(!requests[0].last.some((m) => m.source === C05.native.sourceKind), 'no native copy message in M2\'s request')
    assert.deepEqual(await natives(H.M), [], 'M2 log has no native copy')
    assert.deepEqual(recordsOf(await records(H.M), q.question), [], 'M2 log has no record of the old copy')
    assertNoInbox(m2After, q.question, 'M2 after owner turn')
    assert.deepEqual(await ownerInput(m2After.turns.at(-1).turn, H.M), { value: [text(ownerText)] }, 'T04: M2 owner input is only the owner\'s prompt')
    const m1Final = await mainState(M1)
    assert.equal(m1Final.turns.length, 0, 'old M1 still never started a turn')
    assert.equal(m1Final.stepStarts, 0, 'old M1 started no step')
    assert.equal(m1Final.eventCount, m1EventsBefore, 'old M1 log remained frozen through M2\'s turn')
    t.diagnostic(json({ case: 'C05a-1', old: M1, new: H.M, record: record.seq, m1Turns: m1Final.turns.length, m2Turns: m2After.turns.length, requests: requests.length }))
  })

  test('C05a-2 a held answer before Clear occupies no main; the explicit close after Clear sends one copy to the new main only, carried once before the new main\'s next natural prompt; the task is answered once', OPTIONS, async (t) => {
    await clearMain()
    const M1 = H.M
    const Btask = await newTask('B')
    const q1 = { id: 'c05a-q-b1', question: marker('C05a-2 B answered') }
    const q2 = { id: 'c05a-q-b2', question: marker('C05a-2 B open') }
    const cardId = await taskAsk(Btask, [q1, q2])
    const freeText = 'C05a-2 held answer ' + short()
    const staged = await answer(Btask.sessionId, cardId, [{ id: q1.id, selected: [], custom: freeText }])
    assert.deepEqual(staged.out, { status: R.ok, json: R.staged }, 'precondition: q1 staged held, round not closed')
    await sleep(B.quietMs)
    await assertNoCopyIn(M1, [q1], 'old M1 while held before Clear')
    assert.deepEqual(await queryStored(M1), [], 'no copy stored for the old main while held')
    assert.deepEqual(await natives(M1), [], 'no native copy while held')

    const cleared = await clearMain()
    assert.equal(cleared.old, M1, 'precondition: Clear rotated M1 while the answer was held')
    await assertNoCopyIn(M1, [q1], 'old M1 after Clear, still held')
    const m1Frozen = await mainState(M1)
    const closed = await closeDeck(Btask.sessionId, staged.deckId)
    assert.deepEqual(closed, { status: R.ok, json: R.closed }, 'precondition: explicit deck-close closes the unchanged round under M2')
    const [record] = recordsOf(await recordsFor(H.M, [q1.question]), q1.question)
    assertRecord(record, { mainSessionId: H.M, taskId: Btask.taskId, title: Btask.title, sessionId: Btask.sessionId, deckId: staged.deckId, cardId, questionId: q1.id, question: q1.question, selected: [], custom: freeText }, 'B record pinned M2')
    assert.deepEqual(recordsOf(await records(H.M), q2.question), [], 'the unanswered question gets no record')
    await sleep(B.quietMs)
    await assertNoCopyIn(M1, [q1], 'old M1 after send under M2')
    assert.deepEqual(await queryStored(M1), [], 'old main has no copy of the answer sent after Clear')
    const m1AfterSend = await mainState(M1)
    assert.equal(m1AfterSend.eventCount, m1Frozen.eventCount, 'old M1 durable log stayed frozen (nothing appended by the send under M2)')
    assert.equal(m1AfterSend.turns.length, m1Frozen.turns.length, 'old M1 started no turn')
    assert.equal(m1AfterSend.stepStarts, m1Frozen.stepStarts, 'old M1 started no step')
    const m2Before = await mainState(H.M)
    assert.deepEqual(m2Before.turns, [], 'M2 started no turn for the record')
    assert.equal(m2Before.requests, 0, 'M2 made no request for the record')
    assert.deepEqual(await natives(H.M), [], 'not converted before a natural request')
    assertItem((await queryLive(H.M)).find((i) => i.copyId === record.data.copyId), record, null, 'M2 live query before natural request')

    assert.ok(await until(async () => (await admissions(Btask.sessionId, freeText)).length > 0, B.turnMs, B.pollMs), 'the task Session admitted its answer')
    await sleep(B.quietMs)
    assert.equal((await admissions(Btask.sessionId, freeText)).length, 1, 'the original task received its answer exactly once')
    assert.equal((await admissions(Btask.sessionId, q2.question)).length, 0, 'unanswered question not delivered')

    const ownerText = 'C05a-2 owner next prompt ' + short()
    const requests = await call('turn', { sessionId: H.M, text: ownerText })
    const found = nativesOf(await natives(H.M), record.data.copyId)
    assert.equal(found.length, 1, 'one native message in M2')
    assertNative(found[0], record, 'B native')
    assert.equal(copiesIn(requests[0], record, found[0]), 1, 'M2\'s first natural request carries the copy once')
    const at = indexIn(requests[0], q1.question, C05.native.sourceKind)
    assert.ok(at >= 0 && at < indexIn(requests[0], ownerText), 'copy before the owner\'s prompt: ' + json(requests[0].last))
    assert.ok(!requests[0].texts.includes(q2.question), 'open question never in the request')
    const m2After = await mainState(H.M)
    assert.equal(m2After.turns.length, m2Before.turns.length + 1, 'only the owner\'s natural turn started')
    assert.equal(m2After.requests, 1, 'exactly one model request, no extra step from the copy')
    assert.equal(m2After.stepStarts, m2Before.stepStarts + 1, 'only the owner\'s one step started')
    assert.deepEqual(await ownerInput(m2After.turns.at(-1).turn, H.M), { value: [text(ownerText)] }, 'T04: copy excluded from the owner\'s input blocks')
    assert.equal((await mainState(M1)).turns.length, 0, 'old M1 never started a turn')
    assert.equal((await mainState(M1)).stepStarts, 0, 'old M1 started no step')
    t.diagnostic(json({ case: 'C05a-2', old: M1, new: H.M, record: record.seq, native: found[0].seq, taskAdmissions: 1 }))
  })

  test('C05a-3a send commits under M1, then Clear to M2; retries of the same submission and repeated closes before and after a crash restart keep the two copies in M1 only (multi-select+text and skip), answer the task once and start no extra turn', OPTIONS, async (t) => {
    await clearMain()
    const M1 = H.M
    const Ctask = await newTask('C')
    const labels = ['First ' + short(), 'Second ' + short()]
    const q1 = { id: 'c05a-q-c1', question: marker('C05a-3a C multi'), options: labels.map((label) => ({ label })), multi_select: true }
    const q2 = { id: 'c05a-q-c2', question: marker('C05a-3a C skip'), options: [{ label: 'Only ' + short() }] }
    const cardId = await taskAsk(Ctask, [q1, q2])
    const note = 'C05a-3a note ' + short()
    const first = await answer(Ctask.sessionId, cardId, [{ id: q1.id, selected: [labels[0]], custom: note }, { id: q2.id, selected: [] }])
    assert.deepEqual(first.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: the submission closes the round under M1')
    const expected = {
      [q1.question]: { mainSessionId: M1, taskId: Ctask.taskId, title: Ctask.title, sessionId: Ctask.sessionId, deckId: first.deckId, cardId, questionId: q1.id, question: q1.question, selected: [labels[0]], custom: note },
      [q2.question]: { mainSessionId: M1, taskId: Ctask.taskId, title: Ctask.title, sessionId: Ctask.sessionId, deckId: first.deckId, cardId, questionId: q2.id, question: q2.question, selected: [] },
    }
    const mine = (all) => all.filter((r) => Object.hasOwn(expected, r.data?.question))
    const original = mine(await recordsFor(M1, [q1.question, q2.question]))
    assert.equal(original.length, 2, 'R1: two records at the send')
    for (const r of original) assertRecord(r, expected[r.data.question], r.data.questionId)
    assert.notEqual(original[0].data.copyId, original[1].data.copyId, 'distinct copyIds')
    const m1Before = await mainState(M1)
    assert.deepEqual(m1Before.turns, [], 'no main turn from the send')
    assert.equal(m1Before.requests, 0, 'no main model request from the send')
    const retry = async (label) => {
      assert.deepEqual(await post(R.answer, first.body), first.out, label + ': the same submission answers its original result')
      assert.deepEqual(await closeDeck(Ctask.sessionId, first.deckId), { status: R.ok, json: R.closed }, label + ': repeated deck-close answers closed')
    }
    await retry('before Clear:')
    await sleep(B.quietMs)
    assert.deepEqual(mine(await records(M1)), original, 'retries before Clear added no record')
    assert.deepEqual(await natives(M1), [], 'no native before a natural request')

    const cleared = await clearMain()
    assert.equal(cleared.old, M1, 'precondition: Clear rotated M1')
    const M2 = H.M
    await retry('after Clear:')
    await sleep(B.quietMs)
    assert.equal((await mainState(M1)).archived, true, 'old M1 archived')
    await assertMainKeeps(M1, original, { turns: 0, steps: 0, label: 'old M1 after Clear and retry' })
    assert.equal((await mainState(M1)).eventCount, m1Before.eventCount, 'retry after Clear appended nothing to old M1 log')
    const stored = await queryStored(M1)
    assert.equal(stored.length, 2, 'old M1 stored query holds both copies')
    for (const r of original) assertItem(stored.find((i) => i.copyId === r.data.copyId), r, null, 'old M1 before conversion ' + r.data.questionId)
    await assertNoCopyIn(M2, [q1, q2], 'new M2 before any turn')
    assert.equal((await mainState(M2)).turns.length, 0, 'M2 started no turn for the old copies')

    await restart('crash')
    assert.equal(H.M, M2, 'the new main survives the crash restart')
    const m1Cold = await mainState(M1)
    assert.equal(m1Cold.live, false, 'old M1 was not opened by the restart')
    assert.equal(m1Cold.everLive, false, 'old M1 was never resumed in the restarted process')
    assert.equal(m1Cold.agentCalls.resume, 0, 'no DSH agent resume of old M1 after restart')
    assert.equal(m1Cold.agentCalls.resolve, 0, 'no DSH agent resolve of old M1 after restart')
    await retry('after crash restart:')
    await sleep(B.quietMs)
    await assertMainKeeps(M1, original, { turns: 0, steps: 0, label: 'old M1 after crash restart and retry' })
    assert.equal((await mainState(M1)).eventCount, m1Before.eventCount, 'old M1 log unchanged after crash restart retry')
    await assertNoCopyIn(M2, [q1, q2], 'new M2 after retry and restart')
    assert.deepEqual(await queryLive(M2), [], 'M2 live query has no copy')
    assert.ok(await until(async () => (await admissions(Ctask.sessionId, note)).length > 0, B.turnMs, B.pollMs), 'the task Session admitted the answer')
    await sleep(B.quietMs)
    assert.equal((await admissions(Ctask.sessionId, note)).length, 1, 'the task received its answer exactly once across retries and restart')

    const ownerText = 'C05a-3a owner prompt ' + short()
    const sM2 = await mainState(M2)
    const requests = await call('turn', { sessionId: M2, text: ownerText })
    assert.ok(!requests[0].texts.includes(q1.question) && !requests[0].texts.includes(q2.question), 'M2 first natural request carries none of the old copies')
    assert.ok(!requests[0].last.some((m) => m.source === C05.native.sourceKind), 'no native copy message in M2 request')
    const m2After = await mainState(M2)
    assert.equal(m2After.turns.length, sM2.turns.length + 1, 'only the owner turn on M2')
    assert.equal(m2After.requests, 1, 'one model request on M2')
    assert.equal(m2After.stepStarts, sM2.stepStarts + 1, 'one step on M2')
    assert.deepEqual(await ownerInput(m2After.turns.at(-1).turn, M2), { value: [text(ownerText)] }, 'T04: owner input is only the owner prompt')
    const m1Final = await mainState(M1)
    assert.equal(m1Final.turns.length, 0, 'old M1 never started a turn')
    assert.equal(m1Final.stepStarts, 0, 'old M1 never started a step')
    assert.equal(m1Final.eventCount, m1Before.eventCount, 'old M1 log frozen')
    t.diagnostic(json({ case: 'C05a-3a', old: M1, new: M2, records: original.map((r) => r.seq), retryRounds: 3, retryHttpRequests: 6, taskAdmissions: 1 }))
  })

  test('C05a-3b main has a completed turn, then Clear before the send: the close under M2 writes one copy pinned to M2 only; retries and a crash restart keep it there, and M2\'s first request carries it once', OPTIONS, async (t) => {
    await clearMain()
    const M1 = H.M
    const warmText = 'C05a-3b warm owner turn ' + short()
    const warmRequests = await call('turn', { sessionId: M1, text: warmText })
    assert.equal(warmRequests.length, 1, 'precondition: M1 completed a natural owner turn')
    const m1Warm = await mainState(M1)
    assert.equal(m1Warm.turns.length, 1, 'precondition: M1 has one turn')
    assert.equal(m1Warm.stepStarts, 1, 'precondition: M1 has one step')
    assert.equal(m1Warm.requests, 1, 'precondition: M1 made one request')
    const Dtask = await newTask('D')
    const q = { id: 'c05a-q-d', question: marker('C05a-3b D asks') }
    const cardId = await taskAsk(Dtask, [q])
    const { deckId, version } = await roundOf(Dtask.sessionId, cardId)
    const cleared = await clearMain()
    assert.equal(cleared.old, M1, 'precondition: Clear rotated the warm M1')
    const M2 = H.M
    const m1AfterClear = await mainState(M1)
    assert.equal(m1AfterClear.turns.length, 1, 'old M1 keeps its one completed turn, no new turn from Clear')
    assert.equal(m1AfterClear.stepStarts, 1, 'old M1 started no step from Clear')
    assert.equal(m1AfterClear.eventCount, m1Warm.eventCount, 'Clear appended nothing to old M1')
    assert.equal((await queryStored(M1)).length, 0, 'old M1 has no copy before the send')
    const freeText = 'C05a-3b answer ' + short()
    const body = { sessionId: Dtask.sessionId, deckId, submissionId: randomUUID(), cards: [{ cardId, version, answers: [{ id: q.id, selected: [], custom: freeText }] }] }
    const posted = await post(R.answer, body)
    assert.deepEqual(posted, { status: R.ok, json: R.closedByAnswer }, 'precondition: the answer closes the round under M2')
    const [record] = recordsOf(await recordsFor(M2, [q.question]), q.question)
    assertRecord(record, { mainSessionId: M2, taskId: Dtask.taskId, title: Dtask.title, sessionId: Dtask.sessionId, deckId, cardId, questionId: q.id, question: q.question, selected: [], custom: freeText }, 'D record pinned M2')
    await assertNoCopyIn(M1, [q], 'old warm M1 after send under M2')
    assert.equal((await mainState(M1)).turns.length, 1, 'old M1 still has its one old turn')
    assert.equal((await mainState(M1)).eventCount, m1Warm.eventCount, 'old M1 log unchanged by a send after Clear')
    const m2Before = await mainState(M2)
    assert.deepEqual(m2Before.turns, [], 'M2 started no turn from the send')
    assert.equal(m2Before.requests, 0, 'M2 made no request from the send')
    assertItem((await queryLive(M2)).find((i) => i.copyId === record.data.copyId), record, null, 'M2 before natural request')
    const retry = async (label) => {
      assert.deepEqual(await post(R.answer, body), posted, label + ': replay answers its original result')
      assert.deepEqual(await closeDeck(Dtask.sessionId, deckId), { status: R.ok, json: R.closed }, label + ': repeated close answers closed')
    }
    await retry('before restart:')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(M2), q.question), [record], 'retry before restart kept one record')
    await assertNoCopyIn(M1, [q], 'old warm M1 after retry')
    assert.equal((await mainState(M1)).eventCount, m1Warm.eventCount, 'retry appended nothing to old M1')

    await restart('crash')
    assert.equal(H.M, M2, 'the new main survives the crash restart')
    const m1Cold = await mainState(M1)
    assert.equal(m1Cold.live, false, 'old M1 was not opened by the restart')
    assert.equal(m1Cold.everLive, false, 'old M1 was never resumed in the restarted process')
    assert.equal(m1Cold.agentCalls.resume, 0, 'no agent resume of old M1 after restart')
    assert.equal(m1Cold.agentCalls.resolve, 0, 'no agent resolve of old M1 after restart')
    assert.equal(m1Cold.turns.length, 1, 'old M1 keeps its one pre-Clear turn after restart')
    await retry('after crash restart:')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(M2), q.question), [record], 'retry after restart kept one record in M2')
    await assertNoCopyIn(M1, [q], 'old warm M1 after restart retry')
    assert.equal((await mainState(M1)).eventCount, m1Warm.eventCount, 'old M1 log still unchanged')
    assert.deepEqual(await natives(M2), [], 'M2 has no native before a natural prompt')
    assertItem((await queryLive(M2)).find((i) => i.copyId === record.data.copyId), record, null, 'M2 still unconverted before the natural prompt')
    assert.ok(await until(async () => (await admissions(Dtask.sessionId, freeText)).length > 0, B.turnMs, B.pollMs), 'task admitted the answer')
    await sleep(B.quietMs)
    assert.equal((await admissions(Dtask.sessionId, freeText)).length, 1, 'answer admitted by the task exactly once')

    const ownerText = 'C05a-3b owner prompt ' + short()
    const requests = await call('turn', { sessionId: M2, text: ownerText })
    const found = nativesOf(await natives(M2), record.data.copyId)
    assert.equal(found.length, 1, 'one native message in M2')
    assertNative(found[0], record, 'D native')
    assert.equal(copiesIn(requests[0], record, found[0]), 1, 'M2 first natural request carries it once')
    const at = indexIn(requests[0], q.question, C05.native.sourceKind)
    assert.ok(at >= 0 && at < indexIn(requests[0], ownerText), 'before the owner prompt')
    const m2After = await mainState(M2)
    assert.equal(m2After.turns.length, 1, 'only the owner\'s one turn on M2')
    assert.equal(m2After.requests, 1, 'one model request on M2')
    assert.equal(m2After.stepStarts, 1, 'one step on M2')
    assert.deepEqual(await ownerInput(m2After.turns.at(-1).turn, M2), { value: [text(ownerText)] }, 'T04: copy excluded from owner input')
    const m1Final = await mainState(M1)
    assert.equal(m1Final.turns.length, 1, 'old M1 still has only its one pre-Clear turn')
    assert.equal(m1Final.stepStarts, 1, 'old M1 started no step')
    assert.equal(m1Final.eventCount, m1Warm.eventCount, 'old M1 log frozen through M2 turn')
    t.diagnostic(json({ case: 'C05a-3b', old: M1, new: M2, oldTurns: m1Final.turns.length, record: record.seq, native: found[0].seq }))
  })

  test('C05a-3c delayed write: send commits under cold M1 (task receives the close) while the copy\'s M1 log write is held at DSH sessionPersistence.open; real Clear is started during that pending write and archives M1; the released write still lands only in old M1, never M2', OPTIONS, async (t) => {
    await clearMain()
    const M1 = H.M
    await restart('stop', { open: false })
    assert.equal(H.M, M1, 'the recorded main is M1 while cold')
    assert.equal(await call('c05aLive', { sessionId: M1 }), false, 'harness: M1 is cold at the send')
    const Itask = await newTask('I')
    await registerPort()
    const q = { id: 'c05a-q-i', question: marker('C05a-3c delayed I asks') }
    const cardId = await taskAsk(Itask, [q])
    const freeText = 'C05a-3c delayed answer ' + short()
    const body = await answerBody(Itask, cardId, [{ id: q.id, selected: [], custom: freeText }])
    await call('c05aHoldWrite', { sessionId: M1 })
    const answerP = post(R.answer, body).catch((e) => ({ error: String(e?.message ?? e) }))
    let clearOut = null
    let released = false
    let answered = null
    try {
      assert.ok(await until(() => call('c05aWriteHeld'), B.writeMs, B.pollMs), 'harness: the send committed and reached the copy write into M1\'s stored log (DSH sessionPersistence.open held)')
      // The task Session is live; read its in-memory log snapshot (no stored-log flush) to see the close delivery
      // while M1's persistence write is held.
      assert.ok(await until(async () => (await call('c05aTaskAdmissionsLive', { sessionId: Itask.sessionId, marker: freeText })).items.length > 0, B.turnMs, B.pollMs), 'harness: the close is durable and delivered to the live task while M1\'s copy write is still held')
      const recHeld = await records(M1)
      assert.deepEqual(recordsOf(recHeld, q.question), [], 'harness: M1 record is not yet written while the write is held')
      // Start the real Clear while the send's M1 log write is still held. The send's formal commit already
      // happened (close durable and delivered). Whatever order Clear and the pending write take, ownership
      // was fixed at the send: a copy must land only in old M1, never be redirected to the active new main.
      // (The current shared serialization lets Clear commit only after this send's release; a wrong
      // implementation allowing Clear to commit first and re-querying the active main would land in M2 and fail.)
      const clearP = call('c05aClear')
      await sleep(150)
      assert.deepEqual(recordsOf(await records(M1), q.question), [], 'harness: M1 record still unwritten while its open is held and Clear is requested')
      await call('c05aReleaseWrite')
      released = true
      answered = await answerP
      clearOut = await clearP
      assert.equal(clearOut.ok, true, 'real Clear completes after the send commit: ' + json(clearOut))
      assert.notEqual(clearOut.id, M1, 'Clear gave a new main id')
      H.M = clearOut.id
      assert.equal(await openMain(), clearOut.id, 'the new main opens after Clear')
      assert.deepEqual(answered, { status: R.ok, json: R.closedByAnswer }, 'the held send completes and answers its original result')
    } finally {
      if (!released) await call('c05aReleaseWrite').catch(() => {})
      if (!answered) await answerP.catch(() => {})
    }
    const M2 = clearOut.id
    const [record] = recordsOf(await recordsFor(M1, [q.question]), q.question)
    assertRecord(record, { mainSessionId: M1, taskId: Itask.taskId, title: Itask.title, sessionId: Itask.sessionId, deckId: body.deckId, cardId, questionId: q.id, question: q.question, selected: [], custom: freeText }, 'delayed write landed in the first-send main M1')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(M1), q.question), [record], 'exactly one M1 record after the delayed write')
    assert.deepEqual(await natives(M1), [], 'no native copy in archived M1')
    const m1After = await mainState(M1)
    assert.equal(m1After.archived, true, 'old M1 archived by Clear')
    assert.equal(m1After.live, false, 'the delayed write did not resume M1 Agent')
    assert.equal(m1After.everLive, false, 'M1 Agent was never live in this process')
    assert.equal(m1After.agentCalls.create, 0, 'no DSH agent create of M1')
    assert.equal(m1After.agentCalls.resume, 0, 'no DSH agent resume of M1')
    assert.equal(m1After.agentCalls.resolve, 0, 'no DSH agent resolve of M1')
    assert.deepEqual(m1After.turns, [], 'M1 started no turn')
    assert.equal(m1After.stepStarts, 0, 'M1 started no step')
    assert.deepEqual(m1After.nextTurn, [], 'M1 inbox holds no copy for a next turn')
    assert.deepEqual(m1After.nextStep, [], 'M1 inbox holds no copy for a next step')
    assertItem((await queryStored(M1)).find((i) => i.copyId === record.data.copyId), record, null, 'M1 stored query after delayed write')
    await assertNoCopyIn(M2, [q], 'new M2 after delayed write')
    assert.deepEqual(await queryStored(M2), [], 'M2 stored query has no copy')
    assert.deepEqual(await natives(M2), [], 'M2 has no native copy')
    assert.equal((await mainState(M2)).turns.length, 0, 'M2 started no turn for the old copy')
    assert.equal((await mainState(M2)).requests, 0, 'M2 made no request for the old copy')
    assert.equal((await admissions(Itask.sessionId, freeText)).length, 1, 'the task received its answer exactly once')

    const replay = await post(R.answer, body)
    assert.deepEqual(replay, { status: R.ok, json: R.closedByAnswer }, 'the same submission after Clear answers its original result')
    assert.deepEqual(await closeDeck(Itask.sessionId, body.deckId), { status: R.ok, json: R.closed }, 'repeated close after Clear answers closed')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(M1), q.question), [record], 'retries after Clear added no M1 record')
    await assertNoCopyIn(M2, [q], 'new M2 after post-Clear retries')
    const m1Retry = await mainState(M1)
    assert.equal(m1Retry.live, false, 'retries did not resume old M1')
    assert.equal(m1Retry.agentCalls.resume, 0, 'retries did not resume M1 Agent')
    assert.equal(m1Retry.turns.length, 0, 'retries started no turn on old M1')
    assert.equal(m1Retry.stepStarts, 0, 'retries started no step on old M1')

    await restart('crash')
    assert.equal(H.M, M2, 'the new main survives the crash restart')
    const m1Cold = await mainState(M1)
    assert.equal(m1Cold.live, false, 'old M1 not opened by restart')
    assert.equal(m1Cold.everLive, false, 'old M1 never live after restart')
    assert.equal(m1Cold.agentCalls.create, 0, 'no agent create of old M1 after restart')
    assert.equal(m1Cold.agentCalls.resume, 0, 'no agent resume of old M1 after restart')
    assert.equal(m1Cold.agentCalls.resolve, 0, 'no agent resolve of old M1 after restart')
    await post(R.answer, body)
    await closeDeck(Itask.sessionId, body.deckId)
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(M1), q.question), [record], 'retry after restart added no M1 record')
    await assertNoCopyIn(M2, [q], 'new M2 after restart retry')
    assert.equal((await admissions(Itask.sessionId, freeText)).length, 1, 'task still received its answer once across restart')

    const ownerText = 'C05a-3c delayed owner prompt ' + short()
    const requests = await call('turn', { sessionId: M2, text: ownerText })
    assert.ok(!requests[0].texts.includes(q.question), 'M2 first natural request has no marker of the old M1 copy')
    assert.ok(!requests[0].last.some((m) => m.source === C05.native.sourceKind), 'no native copy in M2 request')
    const m2After = await mainState(M2)
    assert.equal(m2After.turns.length, 1, 'only the owner turn on M2')
    assert.equal(m2After.requests, 1, 'one request on M2')
    assert.equal(m2After.stepStarts, 1, 'one step on M2')
    assert.deepEqual(await ownerInput(m2After.turns.at(-1).turn, M2), { value: [text(ownerText)] }, 'T04: owner input is only the owner prompt')
    assert.equal((await mainState(M1)).turns.length, 0, 'old M1 still never started a turn')
    assert.equal((await mainState(M1)).agentCalls.resume, 0, 'old M1 still never resumed')
    t.diagnostic(json({ case: 'C05a-3c-delayed-write', old: M1, new: M2, record: record.seq, clearStartedWhileWriteHeld: true, taskAdmissionWhileHeld: 1, landed: 'old' }))
  })

  test('C05a-3c concurrent Clear and send: whichever commits first owns the one copy (old M1 or new M2); retries and a crash restart keep it in that main only; the task is answered once and neither main gets an extra turn', OPTIONS, async (t) => {
    await clearMain()
    const M1 = H.M
    const Etask = await newTask('E')
    const q = { id: 'c05a-q-e', question: marker('C05a-3c E asks') }
    const cardId = await taskAsk(Etask, [q])
    const freeText = 'C05a-3c answer ' + short()
    const body = await answerBody(Etask, cardId, [{ id: q.id, selected: [], custom: freeText }])
    // Both operations start together, neither awaited first; the shared serialization decides the commit order.
    const answerP = post(R.answer, body)
    const clearP = call('c05aClear')
    const [posted, clearOut] = await Promise.all([answerP, clearP])
    assert.equal(clearOut.ok, true, 'real Clear succeeds: ' + json(clearOut))
    assert.equal(clearOut.oldId, M1, 'Clear rotated M1')
    const M2 = clearOut.id
    assert.notEqual(M2, M1, 'Clear gave a new main id')
    assert.deepEqual(posted, { status: R.ok, json: R.closedByAnswer }, 'the send closes the round despite the concurrent Clear')
    H.M = M2
    assert.equal(await openMain(), M2, 'the new main opens after Clear')
    const landed = await until(async () => {
      if (recordsOf(await records(M1), q.question).length > 0) return 'old'
      if (recordsOf(await records(M2), q.question).length > 0) return 'new'
      return false
    }, B.writeMs, B.pollMs)
    assert.ok(landed === 'old' || landed === 'new', 'the copy landed in exactly one main: ' + json(landed))
    const ownerMain = landed === 'old' ? M1 : M2
    const otherMain = landed === 'old' ? M2 : M1
    const [record] = recordsOf(await records(ownerMain), q.question)
    assertRecord(record, { mainSessionId: ownerMain, taskId: Etask.taskId, title: Etask.title, sessionId: Etask.sessionId, deckId: body.deckId, cardId, questionId: q.id, question: q.question, selected: [], custom: freeText }, 'copy pinned to ' + (landed === 'old' ? 'old M1' : 'new M2'))
    assert.deepEqual(recordsOf(await records(otherMain), q.question), [], 'the other main has no copy')
    assert.deepEqual(await natives(M1), [], 'no native copy in M1 yet')
    assert.deepEqual(await natives(M2), [], 'no native copy in M2 yet')
    assertItem((await queryStored(ownerMain)).find((i) => i.copyId === record.data.copyId), record, null, 'owner stored query')
    assert.equal((await queryStored(otherMain)).some((i) => i.question === q.question), false, 'other stored query has no item')
    await sleep(B.quietMs)
    assert.equal((await mainState(M1)).turns.length, 0, 'old M1 started no turn')
    assert.equal((await mainState(M1)).stepStarts, 0, 'old M1 started no step')
    assert.equal((await mainState(M2)).turns.length, 0, 'new M2 started no turn')
    assert.equal((await mainState(M2)).requests, 0, 'new M2 made no request for the copy')
    const retry = async (label) => {
      assert.deepEqual(await post(R.answer, body), posted, label + ': the same submission answers its original result')
      assert.deepEqual(await closeDeck(Etask.sessionId, body.deckId), { status: R.ok, json: R.closed }, label + ': repeated close answers closed')
    }
    await retry('before restart:')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(ownerMain), q.question), [record], 'retry before restart kept one copy in its owner')
    assert.deepEqual(recordsOf(await records(otherMain), q.question), [], 'retry before restart copied nothing to the other main')
    await restart('crash')
    assert.equal(H.M, M2, 'the new main survives the crash restart')
    const m1Cold = await mainState(M1)
    assert.equal(m1Cold.live, false, 'old M1 is cold after restart')
    assert.equal(m1Cold.agentCalls.resume, 0, 'old M1 was not resumed after restart')
    assert.equal(m1Cold.agentCalls.resolve, 0, 'old M1 was not resolved after restart')
    await retry('after crash restart:')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(ownerMain), q.question), [record], 'retry after restart kept one copy in its owner')
    assert.deepEqual(recordsOf(await records(otherMain), q.question), [], 'retry after restart copied nothing to the other main')
    assert.ok(await until(async () => (await admissions(Etask.sessionId, freeText)).length > 0, B.turnMs, B.pollMs), 'task admitted the answer')
    await sleep(B.quietMs)
    assert.equal((await admissions(Etask.sessionId, freeText)).length, 1, 'task received the answer exactly once')
    const ownerText = 'C05a-3c owner prompt ' + short()
    const sM2 = await mainState(M2)
    const requests = await call('turn', { sessionId: M2, text: ownerText })
    if (landed === 'new') {
      const found = nativesOf(await natives(M2), record.data.copyId)
      assert.equal(found.length, 1, 'one native copy in M2 after the natural prompt')
      assertNative(found[0], record, 'E native')
      assert.equal(copiesIn(requests[0], record, found[0]), 1, 'M2 first natural request carries it once')
      const at = indexIn(requests[0], q.question, C05.native.sourceKind)
      assert.ok(at >= 0 && at < indexIn(requests[0], ownerText), 'before the owner prompt')
    } else {
      assert.ok(!requests[0].texts.includes(q.question), 'M2 first natural request carries no marker of the old M1 copy')
      assert.ok(!requests[0].last.some((m) => m.source === C05.native.sourceKind), 'no native copy in M2 request')
      assert.deepEqual(await natives(M2), [], 'M2 has no native copy of the old M1 copy')
    }
    const m2After = await mainState(M2)
    assert.equal(m2After.turns.length, sM2.turns.length + 1, 'only the owner\'s one turn on M2')
    assert.equal(m2After.requests, 1, 'one request on M2')
    assert.equal(m2After.stepStarts, sM2.stepStarts + 1, 'one step on M2')
    assert.deepEqual(await ownerInput(m2After.turns.at(-1).turn, M2), { value: [text(ownerText)] }, 'T04: owner input is only the owner prompt')
    const m1Final = await mainState(M1)
    assert.equal(m1Final.turns.length, 0, 'old M1 never started a turn')
    assert.equal(m1Final.stepStarts, 0, 'old M1 never started a step')
    assert.deepEqual(await natives(M1), [], 'old M1 still has no native copy')
    t.diagnostic(json({ case: 'C05a-3c', old: M1, new: M2, landed, record: record.seq, total: 1 }))
  })

  test('C05a-3d missing-record crash: cold M1\'s copy write is held at DSH sessionPersistence.open after the close is durable and delivered; SIGKILL before M1 has any record; restart cold, real Clear archives M1, opening M2 backfills exactly one record into M1\'s stored log without resuming M1 Agent; M2 never gets the copy', OPTIONS, async (t) => {
    await clearMain()
    const M1 = H.M
    await restart('stop', { open: false })
    assert.equal(H.M, M1, 'the recorded main is still M1 while cold')
    assert.equal((await mainState(M1)).live, false, 'harness: M1 is cold at the send')
    const Jtask = await newTask('J')
    const q = { id: 'c05a-q-j', question: marker('C05a-3d J asks') }
    const cardId = await taskAsk(Jtask, [q])
    const freeText = 'C05a-3d answer ' + short()
    const body = await answerBody(Jtask, cardId, [{ id: q.id, selected: [], custom: freeText }])
    await call('c05aHoldWrite', { sessionId: M1 })
    const answerP = post(R.answer, body).catch((e) => ({ error: String(e?.message ?? e) }))
    let beforeKill = -1
    try {
      assert.ok(await until(() => call('c05aWriteHeld'), B.writeMs, B.pollMs), 'harness: the send committed and reached the copy write into M1\'s stored log (DSH sessionPersistence.open held before the real write)')
      assert.ok(await until(async () => (await call('c05aTaskAdmissionsLive', { sessionId: Jtask.sessionId, marker: freeText })).items.length > 0, B.turnMs, B.pollMs), 'harness: the close is durable and delivered to the live task while the M1 copy write is still held')
      beforeKill = recordsOf(await records(M1), q.question).length
      assert.equal(beforeKill, 0, 'harness: M1 stored log has no copy record before the kill')
      await H.h.kill()
      const dead = await answerP
      assert.ok(dead.error || dead.status === undefined, 'the held answer POST did not complete before the kill: ' + json(dead))
    } finally {
      await call('c05aReleaseWrite').catch(() => {})
      await answerP.catch(() => {})
    }
    H.h = await boot(H.h.home)
    await registerPort()
    assert.equal(H.M, M1, 'the recorded main is still M1 after the crash restart')
    const coldM1 = await mainState(M1)
    assert.equal(coldM1.live, false, 'harness: M1 is cold after the crash restart')
    assert.deepEqual(recordsOf(await records(M1), q.question), [], 'no M1 record survived the crash (the held write never ran)')
    assert.deepEqual(await natives(M1), [], 'no native copy before Clear')
    const clearOut = await call('c05aClear')
    assert.equal(clearOut.ok, true, 'the real Clear executes on the cold M1 after restart: ' + json(clearOut))
    const M2 = clearOut.id
    assert.notEqual(M2, M1, 'Clear rotated the cold M1 the send pinned and gave a new main id')
    H.M = M2
    assert.equal(await openMain(), M2, 'the new main opens after Clear (publication recovery runs)')
    const [record] = recordsOf(await recordsFor(M1, [q.question]), q.question)
    assertRecord(record, { mainSessionId: M1, taskId: Jtask.taskId, title: Jtask.title, sessionId: Jtask.sessionId, deckId: body.deckId, cardId, questionId: q.id, question: q.question, selected: [], custom: freeText }, 'backfilled record pinned M1')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(M1), q.question), [record], 'exactly one M1 record after publication recovery backfill')
    assert.deepEqual(await natives(M1), [], 'backfill wrote no native copy into archived M1')
    const m1After = await mainState(M1)
    assert.equal(m1After.archived, true, 'old M1 archived by Clear')
    assert.equal(m1After.live, false, 'backfill did not resume M1 Agent')
    assert.equal(m1After.everLive, false, 'M1 Agent was never live in the restarted process')
    assert.equal(m1After.agentCalls.create, 0, 'no DSH agent create of M1')
    assert.equal(m1After.agentCalls.resume, 0, 'no DSH agent resume of M1')
    assert.equal(m1After.agentCalls.resolve, 0, 'no DSH agent resolve of M1')
    assert.deepEqual(m1After.turns, [], 'M1 started no turn during backfill')
    assert.equal(m1After.stepStarts, 0, 'M1 started no step during backfill')
    assert.deepEqual(m1After.nextTurn, [], 'M1 inbox holds no copy for a next turn')
    assert.deepEqual(m1After.nextStep, [], 'M1 inbox holds no copy for a next step')
    assertItem((await queryStored(M1)).find((i) => i.copyId === record.data.copyId), record, null, 'M1 stored query after backfill')
    await assertNoCopyIn(M2, [q], 'new M2 after backfill')
    assert.deepEqual(await queryStored(M2), [], 'M2 stored query has no copy')
    assert.deepEqual(await natives(M2), [], 'M2 has no native copy')
    assert.equal((await mainState(M2)).turns.length, 0, 'M2 started no turn for the backfill')
    assert.equal((await mainState(M2)).requests, 0, 'M2 made no request for the backfill')

    const replay = await post(R.answer, body)
    assert.deepEqual(replay, { status: R.ok, json: R.closedByAnswer }, 'the same submission after restart answers its original result')
    assert.deepEqual(await closeDeck(Jtask.sessionId, body.deckId), { status: R.ok, json: R.closed }, 'repeated close after restart answers closed')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(M1), q.question), [record], 'retries after backfill added no record')
    await assertNoCopyIn(M2, [q], 'new M2 after post-restart retries')
    const m1Retry = await mainState(M1)
    assert.equal(m1Retry.live, false, 'retries did not resume old M1')
    assert.equal(m1Retry.agentCalls.resume, 0, 'retries did not resume old M1 Agent')
    assert.equal(m1Retry.turns.length, 0, 'retries started no turn on old M1')
    assert.equal(m1Retry.stepStarts, 0, 'retries started no step on old M1')
    assert.equal((await admissions(Jtask.sessionId, freeText)).length, 1, 'the task received its answer exactly once across crash, backfill and retries')

    const ownerText = 'C05a-3d owner prompt ' + short()
    const requests = await call('turn', { sessionId: M2, text: ownerText })
    assert.ok(!requests[0].texts.includes(q.question), 'M2 first natural request carries no marker of the archived M1 copy')
    assert.ok(!requests[0].last.some((m) => m.source === C05.native.sourceKind), 'no native copy in M2 request')
    const m2After = await mainState(M2)
    assert.equal(m2After.turns.length, 1, 'only the owner\'s one turn on M2')
    assert.equal(m2After.requests, 1, 'one request on M2')
    assert.equal(m2After.stepStarts, 1, 'one step on M2')
    assert.deepEqual(await ownerInput(m2After.turns.at(-1).turn, M2), { value: [text(ownerText)] }, 'T04: owner input is only the owner prompt')
    const m1Final = await mainState(M1)
    assert.equal(m1Final.turns.length, 0, 'old M1 still never started a turn')
    assert.equal(m1Final.stepStarts, 0, 'old M1 still never started a step')
    assert.equal(m1Final.live, false, 'old M1 still not live')
    assert.equal(m1Final.agentCalls.resume, 0, 'old M1 still never resumed')
    await restart('stop')
    assert.equal(H.M, M2, 'the new main survives the graceful restart')
    const m1Cold = await mainState(M1)
    assert.equal(m1Cold.live, false, 'old M1 still cold after the second restart')
    assert.equal(m1Cold.agentCalls.create, 0, 'no create of old M1 on the second restart')
    assert.equal(m1Cold.agentCalls.resume, 0, 'no resume of old M1 on the second restart')
    assert.equal(m1Cold.agentCalls.resolve, 0, 'no resolve of old M1 on the second restart')
    assert.deepEqual(recordsOf(await records(M1), q.question), [record], 'M1 backfilled record stays single across restart')
    assert.deepEqual(await natives(M1), [], 'no native in archived M1 after restart')
    await assertNoCopyIn(M2, [q], 'M2 after second restart')
    t.diagnostic(json({ case: 'C05a-3d', old: M1, new: M2, record: record.seq, recordBeforeKill: beforeKill, missingAtKill: true, backfilledOnPublication: true, taskAdmissionWhileHeld: 1, m1Turns: 0 }))
  })

  test('C05a-4 main busy on a held request when the send commits and Clear happens: the in-flight request has no copy, the copy stays in old M1 only, and new M2 is clean', OPTIONS, async (t) => {
    await clearMain()
    const M1 = H.M
    const Htask = await newTask('H')
    const q = { id: 'c05a-q-h', question: marker('C05a-4 H asks') }
    const cardId = await taskAsk(Htask, [q])
    const freeText = 'C05a-4 answer ' + short()
    const body = await answerBody(Htask, cardId, [{ id: q.id, selected: [], custom: freeText }])
    const busyText = 'C05a-4 owner busy prompt ' + short()
    const scripts = [[{ tool: C05.busyTool.name, args: C05.busyTool.args, id: 'c05a-busy-' + short() }], [{ text: 'C05a-4 done' }]]
    await call('startTurn', { sessionId: M1, scripts, holdAt: 1, text: busyText })
    assert.ok(await until(() => call('held', { sessionId: M1 }), B.turnMs, B.pollMs), 'harness: M1 first request is held')
    const posted = await post(R.answer, body)
    assert.deepEqual(posted, { status: R.ok, json: R.closedByAnswer }, 'precondition: the task round closes while M1 is busy')
    const [record] = recordsOf(await recordsFor(M1, [q.question]), q.question)
    assertRecord(record, { mainSessionId: M1, taskId: Htask.taskId, title: Htask.title, sessionId: Htask.sessionId, deckId: body.deckId, cardId, questionId: q.id, question: q.question, selected: [], custom: freeText }, 'H record pinned M1 while busy')
    assert.deepEqual(await natives(M1), [], 'in-flight request carries no native copy')
    const s1 = await mainState(M1)
    const clearP = call('c05aClear')
    await call('release', { sessionId: M1 })
    const clearOut = await clearP
    assert.equal(clearOut.ok, true, 'real Clear cancels and rotates the busy M1: ' + json(clearOut))
    assert.equal(clearOut.oldId, M1, 'Clear rotated M1')
    const M2 = clearOut.id
    assert.notEqual(M2, M1, 'Clear gave a new main id')
    H.M = M2
    assert.equal(await openMain(), M2, 'the new main opens after Clear')
    await sleep(B.quietMs)
    assert.equal((await mainState(M1)).archived, true, 'old M1 archived')
    const m1Requests = await call('requests', { sessionId: M1, from: 0 })
    for (const request of m1Requests) assert.ok(!request.texts.includes(q.question), 'the busy request never carried the copy: ' + json(request.texts))
    assert.deepEqual(recordsOf(await records(M1), q.question), [record], 'old M1 keeps its record')
    assert.deepEqual(await natives(M1), [], 'old M1 has no native copy')
    const m1After = await mainState(M1)
    assert.equal(m1After.turns.length, s1.turns.length, 'no new turn on old M1 after Clear')
    assert.equal(m1After.stepStarts, s1.stepStarts, 'no new step on old M1 after Clear')
    await assertNoCopyIn(M2, [q], 'new M2 after busy Clear')
    assert.equal((await mainState(M2)).turns.length, 0, 'M2 started no turn from the old copy')
    const ownerText = 'C05a-4 owner next prompt ' + short()
    const requests = await call('turn', { sessionId: M2, text: ownerText })
    assert.ok(!requests[0].texts.includes(q.question), 'M2 first natural request has no marker of the old copy')
    assert.ok(!requests[0].last.some((m) => m.source === C05.native.sourceKind), 'no native copy in M2 request')
    const m2After = await mainState(M2)
    assert.equal(m2After.turns.length, 1, 'only the owner turn on M2')
    assert.equal(m2After.requests, 1, 'one request on M2')
    assert.deepEqual(await ownerInput(m2After.turns.at(-1).turn, M2), { value: [text(ownerText)] }, 'T04: owner input is only the owner prompt')
    t.diagnostic(json({ case: 'C05a-4', old: M1, new: M2, record: record.seq, busyRequests: m1Requests.length }))
  })
})
