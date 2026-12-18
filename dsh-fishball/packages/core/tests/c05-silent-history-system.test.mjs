/**
 * C05 (写入主会话持久问答 / keep main informed silently; DESIGN §41.2 Q8, task book C05) on a booted DSH with core (main
 * row src/main/index.js and its real wiring of question cards, queue, driver and recipients), task Sessions made by the
 * board's taskSessions.create, a stand-in board port (bindings, Q04 standing and, by row, R6's taskTitle), the owner's
 * routes over HTTP and the scripted model. Written from the requirements only (black box): nothing here writes a copy
 * record or message; every copy is caused by a real round close of a real task card.
 *
 * Requirement facts restated:
 * - R1: when a task's round close commits (explicit deck-close, or the close a last answer completes), main's log gets,
 *   per answered question of that round, exactly one ignorable plugin record `plugin:fishball/task-answer-copy` with
 *   {version: 1, copyId, mainSessionId, taskId, title, sessionId, deckId, cardId, questionId, question, selected,
 *   custom?}; title from the port's taskTitle(taskId) at close time (null without it or without an answer); no main
 *   turn or model request; held answers write nothing; main's own cards never; a skip is copied (selected [], no custom).
 * - R2: manager.answerCopies(session): one item per copyId in record order {copyId, taskId, title, question, selected,
 *   custom?, recordSeq, nativeSeq}; nativeSeq null until converted; both phases merged into one item.
 * - R3: before main's next natural model request (an owner prompt, a wake, or a continuation step of a running turn),
 *   each unconverted copy becomes one user message (id 'fb_answer_copy_' + copyId, role user, source {kind:
 *   'fishball-task-answer-copy', copyId}, one text block with task id, title, question and answer) before the step's
 *   other messages; no extra request or turn, an in-flight request unchanged, no inbox entry.
 * - R4: across restarts (before and after conversion), retried submissions and repeated closes: one record and at most
 *   one native message per copyId; each copy is in the model input exactly once.
 * - R5: manager.ownerInputBlocks(session, turn) of a turn that carried copies answers only the owner's real input.
 *
 * Oracles: main's durable log (plugin records, user messages, turn starts) read through DSH's persistence, the model's
 * request digests per Session (texts, last messages with source kind), main's Agent inbox, and core's two published
 * readers (answerCopies, ownerInputBlocks). Copy counting in a request: the question text occurs in the request exactly
 * as often as in the one native copy (once per copy), never twice the native's count, and zero before conversion.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C05-1 | ST (zero turns -> crash restart -> first natural request), EP (option / free text answers) | main has no turns; A's 1-question card answered with an option, B's with free text (each last answer closes its round; B's close repeated); crash and restart | after each close one R1 record with every field, no main turn, request or inbox entry; after restart answerCopies lists both (record order, nativeSeq null) before any turn; the first owner request carries each once, before the owner's prompt; one native message each with the R3 shape; nativeSeq = its seq; ownerInputBlocks of that turn = the owner prompt only |
 * | C05-2a | ST (busy: held request -> continuation step), DT | main's turn held at its first request (scripted tool call next); C's question closes meanwhile | record written while busy; no inbox entry; the held request has no copy; the continuation request has it once; exactly one turn for the scenario, no request after; one native; ownerInputBlocks = the busy turn's owner text only (copy after it) |
 * | C05-2b | ST (busy: held final request -> next turn), DT | main's turn held at its only request; D's question closes meanwhile | that turn carries no copy and no new turn or request follows (nativeSeq null, no native, no inbox entry); the next owner turn's first request has it once, before the prompt; ownerInputBlocks = the prompt only |
 * | C05-3 | ST (idle; retry + repeated close; graceful restart before and after conversion), EP (multi-select + free text; skip), BVA (skip: 0 options, no text) | E's 2-question card answered in one submission (closes); same submission again and deck-close again, around each restart | 2 records (distinct copyIds; skip = selected [] without custom), unchanged by every retry and restart; no native before the owner turn; one native each after; the next requests carry each exactly once; answerCopies 2 merged items |
 * | C05-4 | ST (held -> explicit deck-close), BVA (1 of 2 questions answered), title read at close time | F answers 1 of 2 questions (staged), title renamed, then deck-close; renamed again | nothing while held; at close exactly one record (the answered question) with the title of close time; a later rename changes no copy |
 * | C05-4b | DT (taskTitle absent / answers undefined / answers null for the id) | three tasks, one per port shape, each closes a question | title null in the record and the query |
 * | C05-5 | EP (issuer = main) | main's own card answered (closes, main takes its answer turn) | no record, no native copy, no query item for it |
 * | C05-6 | EP (natural request = a wake), R5 empty | G's question closes; a plugin wake starts main's turn | that turn's first request carries the copy once, before the wake; ownerInputBlocks of that turn = [] (no owner input) |
 * | C05-7 | ST (main cold at the send) | P's card filed and its round read; graceful restart; nothing of the harness opens main (no ensure, page or prompt); the owner's answer closes P's round | one R1 record appears in main's log (core may open main to write it); no main turn, no model request, no inbox entry; after opening main the next owner request carries it once; one native message |
 * | C05-8 | ST (crash window: main cold, kill right after the close POST answers) | Q's card filed; graceful restart without opening main; the answer closes the round; the process is killed at once; restart and open main | exactly one record (written before the kill or on main's publication after the restart: which one is a diagnostic from the record's time), no turn from it; the first natural request carries it once; one native message |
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

const SYS = Object.freeze({ extension: path.join(import.meta.dirname, 'c05', 'world.mjs'), overlay: Object.freeze([C01.boardOff]) })
const R = C05.route
const B = C05.budget
const OPTIONS = Object.freeze({ timeout: B.testMs })
const json = (value) => JSON.stringify(value)
const short = () => randomUUID().slice(0, 8)
const marker = (label) => 'c05:' + label + ':' + randomUUID()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const count = (text, needle) => String(text ?? '').split(needle).length - 1
const text = (value) => ({ type: C05.dsh.text, text: value })

const H = { bindings: {}, titles: {}, mode: C05.titleMode.table }
const call = (op, args) => H.h.call(op, args)
const boot = (home) => bootCore(home, { extension: SYS.extension, overlay: SYS.overlay, profileConfig: C05.profileConfig })
const registerPort = async (mode = H.mode) => assert.deepEqual(await call('c05Port', { mode, bindings: H.bindings, titles: H.titles }), { ok: true }, 'harness: the stand-in port registers')

/**
 * A restart of the same home: a crash (kill) or DSH's own shutdown; the stand-in port is registered again. With `open`
 * (default) main is then opened through core's ensure and is the same Session; without it nothing of the harness opens
 * main (no ensure, page or owner prompt), so main stays cold unless core itself opens it.
 */
async function restart(kind, { open = true } = {}) {
  const home = H.h.home
  if (kind === 'crash') await H.h.kill()
  else await H.h.stop()
  H.h = await boot(home)
  await registerPort()
  if (open) await openMain()
}
async function openMain() {
  assert.equal((await call('ensure')).id, H.M, 'harness: main is the same Session after the restart')
}

/** A new board task with its own Session (S03/S04) and, unless `untitled`, a title in the stand-in's table. */
async function newTask(label, { untitled = false } = {}) {
  const taskId = 'fbtest-c05-' + label + '-' + short()
  const title = 'C05 task ' + label + ' ' + short()
  if (!untitled) { H.titles[taskId] = title; await call('c05SetTitle', { taskId, title }) }
  const out = await call('createTask', { taskId })
  assert.equal(out.live, true, 'harness: task ' + label + ' is live: ' + json(out))
  H.bindings[taskId] = out.sessionId
  return { taskId, sessionId: out.sessionId, title: untitled ? null : title }
}

/** The first frame of core's asks events route. */
async function frame() {
  const probe = await JsonSseProbe.world(H.h, R.events)
  try {
    assert.ok(await probe.wait((messages) => messages.length > 0, B.frameMs), 'a frame on ' + R.events)
    return probe.messages[0]
  } finally { await probe.close() }
}
/** A task files one card through its own ask_user (C01's definition path); answers the card id. */
async function taskAsk(task, questions) {
  const out = await call('cardCall', { sessionId: task.sessionId, via: C01.via.definition, name: C05.tools.ask, args: { [C05.argument]: task.taskId, questions } })
  assert.equal(out.threw, false, 'harness: ' + task.taskId + ' files a card: ' + json(out))
  return out.value.cardId
}
/** The issuer round of `sessionId` and the card's version as the frame names them. */
async function roundOf(sessionId, cardId) {
  const f = await frame()
  const card = f.cards.find((c) => c.cardId === cardId)
  const deckId = sessionId === H.M ? f.deckId : (f.decks ?? []).find((d) => d.sessionId === sessionId)?.deckId
  assert.ok(card && deckId, 'harness: the frame names the card and its round: ' + json(f))
  return { deckId, version: card.version }
}
const post = async (route, body) => { const out = await H.h.request(route, { method: R.post, body }); return { status: out.status, json: out.json } }
/** One owner answer POST of `answers` for `cardId` filed by `sessionId`; answers {body, deckId, out}. */
async function answer(sessionId, cardId, answers) {
  const { deckId, version } = await roundOf(sessionId, cardId)
  const body = { sessionId, deckId, submissionId: randomUUID(), cards: [{ cardId, version, answers }] }
  return { body, deckId, out: await post(R.answer, body) }
}
const closeDeck = (sessionId, deckId) => post(R.deckClose, { sessionId, deckId })

const records = () => call('c05Records', { sessionId: H.M })
const natives = () => call('c05Natives', { sessionId: H.M })
const mainState = () => call('c05Main', { sessionId: H.M })
async function query() {
  const out = await call('c05Query', { sessionId: H.M })
  assert.ok(Array.isArray(out.value), 'answerCopies resolves to an array: ' + json(out))
  return out.value
}
const recordsOf = (all, question) => all.filter((r) => r.data?.question === question)
const nativesOf = (all, copyId) => all.filter((n) => n.data?.id === C05.native.idPrefix + copyId || n.data?.source?.copyId === copyId)
/** Waits (harness budget) until main's log holds a record of each question; answers main's records. */
async function recordsFor(questions) {
  return (await until(async () => { const all = await records(); return questions.every((q) => recordsOf(all, q).length > 0) && all }, B.writeMs, B.pollMs)) || records()
}
const idle = () => call('idle', { sessionId: H.M })
const requestsSince = (since) => call('requests', { sessionId: H.M, since })

/** R1's record of one answered question (copyId taken from the record: its value is the implementation's). */
function assertRecord(record, expected, label) {
  assert.ok(record, label + ': a record exists')
  assert.equal(record.ignorable, true, label + ': an ignorable plugin record')
  assert.equal(typeof record.data.copyId, 'string', label + ': copyId is a string')
  assert.ok(record.data.copyId.length > 0, label + ': copyId is not blank')
  const want = { version: C05.record.version, copyId: record.data.copyId, mainSessionId: H.M, ...expected }
  if (want.custom === undefined) delete want.custom
  assert.deepEqual(record.data, want, label + ': the record data')
  assert.equal(Object.hasOwn(record.data, 'custom'), expected.custom !== undefined, label + ': custom present only when given')
}
/** R3's native message for `record`: id, role, source and one text block naming task id, title, question and answer. */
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
/** R2's item for `record` (the listed fields), nativeSeq as given. */
function assertItem(item, record, nativeSeq, label) {
  const d = record.data
  assert.ok(item, label + ': an answerCopies item')
  const picked = { copyId: item.copyId, taskId: item.taskId, title: item.title, question: item.question, selected: item.selected, recordSeq: item.recordSeq, nativeSeq: item.nativeSeq }
  assert.deepEqual(picked, { copyId: d.copyId, taskId: d.taskId, title: d.title, question: d.question, selected: d.selected, recordSeq: record.seq, nativeSeq }, label + ': the item')
  assert.equal(item.custom, d.custom, label + ': custom')
  assert.equal(Object.hasOwn(item, 'custom'), d.custom !== undefined, label + ': custom present only when given')
}
/** How many copies of one record a request holds: question occurrences over those of its single native message (1 before conversion). */
function copiesIn(request, record, native) {
  const perCopy = native ? count(native.data.content.map((b) => b.text ?? '').join('\n'), record.data.question) : 1
  return count(request?.texts, record.data.question) / perCopy
}
/** Index of the newest last-message holding `needle` (optionally of a source kind) in a request digest. */
const indexIn = (request, needle, source) => (request?.last ?? []).findLastIndex((m) => m.text.includes(needle) && (source === undefined || m.source === source))
/** Main's inbox holds no copy of `question` (R3: nothing queued for a next turn or step). */
function assertNoInbox(state, question, label) {
  assert.ok(![...state.nextTurn, ...state.nextStep].some((m) => m.text.includes(question) || String(m.id).startsWith(C05.native.idPrefix)), label + ': no inbox entry: ' + json({ nextTurn: state.nextTurn, nextStep: state.nextStep }))
}

describe('C05 system: a task\'s closed Q&A reaches main silently', () => {
  before(async () => {
    H.h = await boot()
    H.M = (await call('ensure')).id
    await registerPort()
    H.A = await newTask('A')
    H.B = await newTask('B')
  })
  after(async () => {
    if (H.M) await H.h?.call('release', { sessionId: H.M }).catch(() => {})
    await H.h?.stop()
  })

  test('C05-1 main with no turns: two task questions closed, then a crash restart: both copies are queryable before any turn and the first natural request carries each once', OPTIONS, async (t) => {
    const s0 = await mainState()
    assert.deepEqual(s0.turns, [], 'precondition: main has no turns yet')
    const yes = 'Approve ' + short()
    const no = 'Decline ' + short()
    const qa = { id: 'c05-q-a', question: marker('C05-1 A asks'), options: [{ label: yes }, { label: no }] }
    const qb = { id: 'c05-q-b', question: marker('C05-1 B asks') }
    const cardA = await taskAsk(H.A, [qa])
    const cardB = await taskAsk(H.B, [qb])

    const a = await answer(H.A.sessionId, cardA, [{ id: qa.id, selected: [yes] }])
    assert.deepEqual(a.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: A\'s last answer closes its round')
    const afterA = await recordsFor([qa.question])
    assert.equal(recordsOf(afterA, qa.question).length, 1, 'R1: one record at A\'s close: ' + json(afterA))
    assertRecord(recordsOf(afterA, qa.question)[0], { taskId: H.A.taskId, title: H.A.title, sessionId: H.A.sessionId, deckId: a.deckId, cardId: cardA, questionId: qa.id, question: qa.question, selected: [yes] }, 'A')

    const freeText = 'C05-1 B free answer ' + short()
    const b = await answer(H.B.sessionId, cardB, [{ id: qb.id, selected: [], custom: freeText }])
    assert.deepEqual(b.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: B\'s last answer closes its round too')
    t.diagnostic('B repeated deck-close: ' + json(await closeDeck(H.B.sessionId, b.deckId)))
    const afterB = await recordsFor([qa.question, qb.question])
    assert.equal(recordsOf(afterB, qb.question).length, 1, 'R1: one record at B\'s close')
    assertRecord(recordsOf(afterB, qb.question)[0], { taskId: H.B.taskId, title: H.B.title, sessionId: H.B.sessionId, deckId: b.deckId, cardId: cardB, questionId: qb.id, question: qb.question, selected: [], custom: freeText }, 'B')
    assert.ok(recordsOf(afterB, qa.question)[0].seq < recordsOf(afterB, qb.question)[0].seq, 'records in close order')

    await sleep(B.quietMs)
    const s1 = await mainState()
    assert.deepEqual(s1.turns, [], 'R1: no main turn started')
    assert.equal(s1.requests, s0.requests, 'R1: no main model request')
    for (const q of [qa, qb]) assertNoInbox(s1, q.question, 'before restart')
    assert.deepEqual(await natives(), [], 'nothing converted without a natural request')
    const beforeCrash = await records()

    await restart('crash')
    const s2 = await mainState()
    assert.deepEqual(s2.turns, [], 'still no main turn after the restart')
    const kept = await records()
    assert.deepEqual(kept.map((r) => r.seq), beforeCrash.map((r) => r.seq), 'R4: the records survive the crash unchanged')
    const [ra] = recordsOf(kept, qa.question)
    const [rb] = recordsOf(kept, qb.question)
    const items = await query()
    const mine = items.filter((i) => i.question === qa.question || i.question === qb.question)
    assert.equal(mine.length, 2, 'R2: both copies queryable before any main turn: ' + json(items))
    assertItem(mine[0], ra, null, 'A (record order)')
    assertItem(mine[1], rb, null, 'B (record order)')

    const ownerText = 'C05-1 owner prompt ' + short()
    const requests = await call('turn', { sessionId: H.M, text: ownerText })
    const all = await natives()
    assert.equal(nativesOf(all, ra.data.copyId).length, 1, 'R3: one native message for A: ' + json(all))
    assert.equal(nativesOf(all, rb.data.copyId).length, 1, 'R3: one native message for B')
    const [na] = nativesOf(all, ra.data.copyId)
    const [nb] = nativesOf(all, rb.data.copyId)
    assertNative(na, ra, 'A native')
    assertNative(nb, rb, 'B native')
    const [first] = requests
    assert.equal(copiesIn(first, ra, na), 1, 'R3/R4: the first natural request carries A once')
    assert.equal(copiesIn(first, rb, nb), 1, 'R3/R4: the first natural request carries B once')
    for (const [q, r] of [[qa, ra], [qb, rb]]) {
      const at = indexIn(first, q.question, C05.native.sourceKind)
      assert.ok(at >= 0 && at < indexIn(first, ownerText), 'R3: copy ' + r.data.questionId + ' before the owner\'s prompt: ' + json(first.last))
    }
    for (const request of requests) {
      assert.equal(copiesIn(request, ra, na), 1, 'R4: every request of the turn holds A once')
      assert.equal(copiesIn(request, rb, nb), 1, 'R4: every request of the turn holds B once')
    }
    const s3 = await mainState()
    assert.equal(s3.turns.length, 1, 'R3: exactly the owner\'s turn, no extra turn')
    const again = (await query()).filter((i) => i.question === qa.question || i.question === qb.question)
    assert.equal(again.length, 2, 'R2: still one item per copy after the conversion')
    assertItem(again[0], ra, na.seq, 'A merged')
    assertItem(again[1], rb, nb.seq, 'B merged')
    assert.deepEqual(await call('c05OwnerInput', { sessionId: H.M, turn: s3.turns[0].turn }), { value: [text(ownerText)] }, 'R5: only the owner\'s prompt')
    t.diagnostic(json({ case: 'C05-1', records: [ra.seq, rb.seq], natives: [na.seq, nb.seq], firstRequest: { A: copiesIn(first, ra, na), B: copiesIn(first, rb, nb) }, turns: s3.turns }))
  })

  test('C05-2a main busy (its request held, a tool step next): the in-flight request is unchanged, the continuation step carries the copy once, no extra turn', OPTIONS, async (t) => {
    const C = await newTask('C')
    const q = { id: 'c05-q-c', question: marker('C05-2a C asks') }
    const cardId = await taskAsk(C, [q])
    const s0 = await mainState()
    const since = await call('now')
    const busyText = 'C05-2a owner busy prompt ' + short()
    const scripts = [[{ tool: C05.busyTool.name, args: C05.busyTool.args, id: 'c05-busy-call-' + short() }], [{ text: 'C05-2a done' }]]
    await call('startTurn', { sessionId: H.M, scripts, holdAt: 1, text: busyText })
    assert.ok(await until(() => call('held', { sessionId: H.M }), B.turnMs, B.pollMs), 'harness: main\'s first request is held')
    const freeText = 'C05-2a answer ' + short()
    let out
    try {
      out = await answer(C.sessionId, cardId, [{ id: q.id, selected: [], custom: freeText }])
      assert.deepEqual(out.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: the round closes')
      assert.equal(recordsOf(await recordsFor([q.question]), q.question).length, 1, 'R1: the record is written while main is busy')
      assert.equal(await call('held', { sessionId: H.M }), true, 'main\'s request is still in flight')
      assertNoInbox(await mainState(), q.question, 'busy')
    } finally {
      await call('release', { sessionId: H.M })
    }
    assert.ok(await idle(), 'harness: main idle after its turn')
    await sleep(B.quietMs)
    const [record] = recordsOf(await records(), q.question)
    assertRecord(record, { taskId: C.taskId, title: C.title, sessionId: C.sessionId, deckId: out.deckId, cardId, questionId: q.id, question: q.question, selected: [], custom: freeText }, 'C')
    const found = nativesOf(await natives(), record.data.copyId)
    assert.equal(found.length, 1, 'R3: one native message')
    assertNative(found[0], record, 'C native')
    const requests = await requestsSince(since)
    assert.equal(requests.length, 2, 'the busy turn made exactly its two requests, no extra one: ' + requests.length)
    assert.equal(copiesIn(requests[0], record, found[0]), 0, 'R3: the in-flight request is unchanged (no copy)')
    assert.equal(copiesIn(requests[1], record, found[0]), 1, 'R3: the continuation step carries the copy once')
    const s1 = await mainState()
    assert.equal(s1.turns.length, s0.turns.length + 1, 'only the busy turn started')
    assert.deepEqual(await call('c05OwnerInput', { sessionId: H.M, turn: s1.turns.at(-1).turn }), { value: [text(busyText)] }, 'R5: only the busy turn\'s owner prompt (copy after it excluded)')
    assertItem((await query()).find((i) => i.copyId === record.data.copyId), record, found[0].seq, 'C merged')
    t.diagnostic(json({ case: 'C05-2a', record: record.seq, native: found[0].seq, perRequest: requests.map((r) => copiesIn(r, record, found[0])), turns: [s0.turns.length, s1.turns.length] }))
  })

  test('C05-2b main busy on its final request: that turn stays unchanged and starts nothing; the next owner turn carries the copy once', OPTIONS, async (t) => {
    const D = await newTask('D')
    const opt = 'Option ' + short()
    const q = { id: 'c05-q-d', question: marker('C05-2b D asks'), options: [{ label: opt }, { label: 'Other ' + short() }] }
    const cardId = await taskAsk(D, [q])
    const s0 = await mainState()
    const since = await call('now')
    await call('startTurn', { sessionId: H.M, scripts: [[{ text: 'C05-2b final' }]], holdAt: 1, text: 'C05-2b owner busy prompt ' + short() })
    assert.ok(await until(() => call('held', { sessionId: H.M }), B.turnMs, B.pollMs), 'harness: main\'s request is held')
    let out
    try {
      out = await answer(D.sessionId, cardId, [{ id: q.id, selected: [opt] }])
      assert.deepEqual(out.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: the round closes')
      await recordsFor([q.question])
    } finally {
      await call('release', { sessionId: H.M })
    }
    assert.ok(await idle(), 'harness: main idle')
    await sleep(B.quietMs)
    const [record] = recordsOf(await records(), q.question)
    assertRecord(record, { taskId: D.taskId, title: D.title, sessionId: D.sessionId, deckId: out.deckId, cardId, questionId: q.id, question: q.question, selected: [opt] }, 'D')
    const busyRequests = await requestsSince(since)
    assert.equal(busyRequests.length, 1, 'the busy turn made only its one request')
    assert.equal(copiesIn(busyRequests[0], record, null), 0, 'R3: the in-flight request is unchanged')
    const s1 = await mainState()
    assert.equal(s1.turns.length, s0.turns.length + 1, 'R3: no extra turn for the copy')
    assertNoInbox(s1, q.question, 'idle after the busy turn')
    assert.deepEqual(nativesOf(await natives(), record.data.copyId), [], 'not converted without a natural request')
    assertItem((await query()).find((i) => i.copyId === record.data.copyId), record, null, 'D before the next turn')

    const ownerText = 'C05-2b owner next prompt ' + short()
    const requests = await call('turn', { sessionId: H.M, text: ownerText })
    const found = nativesOf(await natives(), record.data.copyId)
    assert.equal(found.length, 1, 'R3: one native message')
    assertNative(found[0], record, 'D native')
    assert.equal(copiesIn(requests[0], record, found[0]), 1, 'R3: the next natural request carries it once')
    const at = indexIn(requests[0], q.question, C05.native.sourceKind)
    assert.ok(at >= 0 && at < indexIn(requests[0], ownerText), 'R3: before the owner\'s prompt: ' + json(requests[0].last))
    const s2 = await mainState()
    assert.equal(s2.turns.length, s1.turns.length + 1, 'only the owner\'s turn')
    assert.deepEqual(await call('c05OwnerInput', { sessionId: H.M, turn: s2.turns.at(-1).turn }), { value: [text(ownerText)] }, 'R5: only the owner\'s prompt (copy before it excluded)')
    t.diagnostic(json({ case: 'C05-2b', record: record.seq, native: found[0].seq, busy: copiesIn(busyRequests[0], record, null), next: copiesIn(requests[0], record, found[0]) }))
  })

  test('C05-3 main idle: one submission closes two questions (multi-select + text, and a skip); retries and repeated closes around a restart before and after conversion keep one record, one native message and one model copy per id', OPTIONS, async (t) => {
    const E = await newTask('E')
    const labels = ['First ' + short(), 'Second ' + short(), 'Third ' + short()]
    const q1 = { id: 'c05-q-e1', question: marker('C05-3 E multi'), options: labels.map((label) => ({ label })), multi_select: true }
    const q2 = { id: 'c05-q-e2', question: marker('C05-3 E skip'), options: [{ label: 'Only ' + short() }] }
    const cardId = await taskAsk(E, [q1, q2])
    const freeText = 'C05-3 note ' + short()
    const first = await answer(E.sessionId, cardId, [{ id: q1.id, selected: [labels[0], labels[2]], custom: freeText }, { id: q2.id, selected: [] }])
    assert.deepEqual(first.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: the submission closes the round')
    const retry = async (label) => {
      assert.deepEqual(await post(R.answer, first.body), first.out, 'precondition (C02): ' + label + ' the same submission answers the original result')
      t.diagnostic(label + ' repeated deck-close: ' + json(await closeDeck(E.sessionId, first.deckId)))
    }
    const expected = {
      [q1.question]: { taskId: E.taskId, title: E.title, sessionId: E.sessionId, deckId: first.deckId, cardId, questionId: q1.id, question: q1.question, selected: [labels[0], labels[2]], custom: freeText },
      [q2.question]: { taskId: E.taskId, title: E.title, sessionId: E.sessionId, deckId: first.deckId, cardId, questionId: q2.id, question: q2.question, selected: [] },
    }
    const mine = (all) => all.filter((r) => Object.hasOwn(expected, r.data?.question))
    await recordsFor([q1.question, q2.question])
    await retry('before the restart:')
    await sleep(B.quietMs)
    const original = mine(await records())
    assert.equal(original.length, 2, 'R1/R4: one record per answered question despite the retry and close: ' + json(original))
    for (const r of original) assertRecord(r, expected[r.data.question], r.data.questionId)
    assert.notEqual(original[0].data.copyId, original[1].data.copyId, 'distinct copyIds per question')
    const ids = original.map((r) => r.data.copyId)
    const nativesNow = async () => (await natives()).filter((n) => ids.some((id) => nativesOf([n], id).length > 0))
    assert.deepEqual(await nativesNow(), [], 'no native copy before a natural request')
    const s0 = await mainState()

    await restart('stop')
    await retry('after the first restart:')
    await sleep(B.quietMs)
    assert.deepEqual(mine(await records()), original, 'R4: the records unchanged across the restart, retry and close')
    assert.deepEqual(await nativesNow(), [], 'R4: still no native copy')
    const listed = (await query()).filter((i) => ids.includes(i.copyId))
    assert.equal(listed.length, 2, 'R2: one item per copy: ' + json(listed))
    for (const [i, r] of original.entries()) assertItem(listed[i], r, null, 'before conversion ' + r.data.questionId)
    assert.equal((await mainState()).turns.length, s0.turns.length, 'no turn from the restart or retries')

    const requests = await call('turn', { sessionId: H.M, text: 'C05-3 owner prompt ' + short() })
    const converted = await nativesNow()
    for (const r of original) {
      const own = nativesOf(converted, r.data.copyId)
      assert.equal(own.length, 1, 'R3/R4: one native message for ' + r.data.questionId)
      assertNative(own[0], r, r.data.questionId + ' native')
      for (const request of requests) assert.equal(copiesIn(request, r, own[0]), 1, 'R4: each request holds ' + r.data.questionId + ' once')
    }

    await restart('stop')
    await retry('after the second restart:')
    await sleep(B.quietMs)
    assert.deepEqual(mine(await records()), original, 'R4: the records unchanged after conversion and restart')
    assert.deepEqual(await nativesNow(), converted, 'R4: the native messages unchanged after the restart')
    const merged = (await query()).filter((i) => ids.includes(i.copyId))
    assert.equal(merged.length, 2, 'R2: one visible item per copy')
    for (const [i, r] of original.entries()) assertItem(merged[i], r, nativesOf(converted, r.data.copyId)[0].seq, 'merged ' + r.data.questionId)
    const later = await call('turn', { sessionId: H.M, text: 'C05-3 later prompt ' + short() })
    for (const r of original) {
      const [own] = nativesOf(converted, r.data.copyId)
      for (const request of later) assert.equal(copiesIn(request, r, own), 1, 'R4: a later request still holds ' + r.data.questionId + ' exactly once')
    }
    assert.deepEqual(await nativesNow(), converted, 'R4: no second native message')
    t.diagnostic(json({ case: 'C05-3', records: original.map((r) => r.seq), natives: converted.map((n) => n.seq), turns: (await mainState()).turns.length }))
  })

  test('C05-4 a held answer writes nothing; the close copies only the answered question, with the title the board names at the close', OPTIONS, async () => {
    const F = await newTask('F')
    const q1 = { id: 'c05-q-f1', question: marker('C05-4 F answered') }
    const q2 = { id: 'c05-q-f2', question: marker('C05-4 F open') }
    const cardId = await taskAsk(F, [q1, q2])
    const freeText = 'C05-4 answer ' + short()
    const staged = await answer(F.sessionId, cardId, [{ id: q1.id, selected: [], custom: freeText }])
    assert.deepEqual(staged.out, { status: R.ok, json: R.staged }, 'precondition: held, not closed')
    await sleep(B.quietMs)
    for (const q of [q1, q2]) assert.deepEqual(recordsOf(await records(), q.question), [], 'R1: holding writes nothing (' + q.id + ')')
    const renamed = 'C05 task F renamed ' + short()
    H.titles[F.taskId] = renamed
    await call('c05SetTitle', { taskId: F.taskId, title: renamed })
    assert.deepEqual(await closeDeck(F.sessionId, staged.deckId), { status: R.ok, json: R.closed }, 'precondition: the explicit close')
    const all = await recordsFor([q1.question])
    assert.equal(recordsOf(all, q1.question).length, 1, 'R1: one record for the answered question')
    assert.deepEqual(recordsOf(all, q2.question), [], 'R1: none for the unanswered question')
    const [record] = recordsOf(all, q1.question)
    assertRecord(record, { taskId: F.taskId, title: renamed, sessionId: F.sessionId, deckId: staged.deckId, cardId, questionId: q1.id, question: q1.question, selected: [], custom: freeText }, 'F (title at close time)')
    const later = 'C05 task F renamed again ' + short()
    H.titles[F.taskId] = later
    await call('c05SetTitle', { taskId: F.taskId, title: later })
    assert.equal((await query()).find((i) => i.copyId === record.data.copyId)?.title, renamed, 'R1/R2: a later rename changes no copy')
  })

  for (const [row, mode, untitled] of [['the port lacks taskTitle', C05.titleMode.absent, false], ['taskTitle answers undefined', C05.titleMode.undefined, false], ['taskTitle answers null for the task', C05.titleMode.table, true]]) {
    test('C05-4b title null when ' + row, OPTIONS, async () => {
      await registerPort(mode)
      try {
        const T = await newTask('T' + mode, { untitled })
        const q = { id: 'c05-q-t', question: marker('C05-4b ' + mode) }
        const cardId = await taskAsk(T, [q])
        const out = await answer(T.sessionId, cardId, [{ id: q.id, selected: [] }])
        assert.deepEqual(out.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: a skip closes the round')
        const [record] = recordsOf(await recordsFor([q.question]), q.question)
        assertRecord(record, { taskId: T.taskId, title: null, sessionId: T.sessionId, deckId: out.deckId, cardId, questionId: q.id, question: q.question, selected: [] }, row)
        assert.equal((await query()).find((i) => i.copyId === record.data.copyId)?.title, null, 'R2: title null')
      } finally {
        await registerPort()
      }
    })
  }

  test('C05-5 main\'s own card answered and closed produces no copy', OPTIONS, async () => {
    const q = { id: 'c05-q-main', question: marker('C05-5 main asks') }
    const out = await call('cardCall', { sessionId: H.M, via: C01.via.definition, name: C05.tools.ask, args: { questions: [q] } })
    assert.equal(out.threw, false, 'harness: main files a card: ' + json(out))
    const freeText = 'C05-5 main answer ' + short()
    const sent = await answer(H.M, out.value.cardId, [{ id: q.id, selected: [], custom: freeText }])
    assert.deepEqual(sent.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: main\'s round closes')
    const admitted = await until(async () => json((await call('logEvents', { sessionId: H.M })).filter((e) => e.type === C05.dsh.userMessage)).includes(freeText), B.turnMs, B.pollMs)
    assert.ok(admitted, 'precondition: main admitted its own answer')
    assert.ok(await idle(), 'harness: main idle')
    await sleep(B.quietMs)
    assert.deepEqual(recordsOf(await records(), q.question), [], 'R1: no record for main\'s own card')
    assert.ok(!json(await natives()).includes(q.question), 'R3: no native copy of it')
    assert.ok(!(await query()).some((i) => i.question === q.question), 'R2: no item for it')
  })

  test('C05-6 a plugin wake is a natural request: its first request carries the copy once, before the wake; ownerInputBlocks of that turn is []', OPTIONS, async (t) => {
    const G = await newTask('G')
    const q = { id: 'c05-q-g', question: marker('C05-6 G asks') }
    const cardId = await taskAsk(G, [q])
    const out = await answer(G.sessionId, cardId, [{ id: q.id, selected: [], custom: 'C05-6 answer ' + short() }])
    assert.deepEqual(out.out, { status: R.ok, json: R.closedByAnswer }, 'precondition: the round closes')
    const [record] = recordsOf(await recordsFor([q.question]), q.question)
    assert.ok(record, 'R1: the record')
    assert.ok(await idle(), 'harness: main idle')
    const s0 = await mainState()
    const since = await call('now')
    const notice = marker('C05-6 notice')
    assert.ok(await call('managerNotify', { pluginId: C05.notifier, dedupeKey: notice, text: 'plugin notice ' + notice, wake: true }), 'harness: the wake is accepted')
    const turned = await until(async () => { const s = await mainState(); return s.turns.length > s0.turns.length && s.status === C05.dsh.idle && s }, B.turnMs, B.pollMs)
    assert.ok(turned, 'harness: the wake ran a main turn')
    const requests = await requestsSince(since)
    const found = nativesOf(await natives(), record.data.copyId)
    assert.equal(found.length, 1, 'R3: one native message')
    assertNative(found[0], record, 'G native')
    assert.equal(copiesIn(requests[0], record, found[0]), 1, 'R3: the wake\'s first request carries it once')
    const at = indexIn(requests[0], q.question, C05.native.sourceKind)
    assert.ok(at >= 0 && at < indexIn(requests[0], notice), 'R3: before the wake: ' + json(requests[0].last))
    assert.equal(turned.turns.length, s0.turns.length + 1, 'only the wake\'s turn')
    assert.deepEqual(await call('c05OwnerInput', { sessionId: H.M, turn: turned.turns.at(-1).turn }), { value: [] }, 'R5: no owner input in a turn of copies and a wake')
    t.diagnostic(json({ case: 'C05-6', record: record.seq, native: found[0].seq, first: copiesIn(requests[0], record, found[0]) }))
  })
  /** A task card filed while everything is open; its round and version read then, so a later answer needs no page. */
  async function coldCard(label) {
    const task = await newTask(label)
    const q = { id: 'c05-q-' + label.toLowerCase(), question: marker(label + ' asks') }
    const cardId = await taskAsk(task, [q])
    return { task, q, cardId, round: await roundOf(task.sessionId, cardId) }
  }
  /** The owner's answer POST for a coldCard (one free-text answer), with the round and version read before the restart. */
  const coldAnswer = ({ task, q, cardId, round }, custom) => post(R.answer, { sessionId: task.sessionId, deckId: round.deckId, submissionId: randomUUID(), cards: [{ cardId, version: round.version, answers: [{ id: q.id, selected: [], custom }] }] })
  const coldExpected = ({ task, q, cardId, round }, custom) => ({ taskId: task.taskId, title: task.title, sessionId: task.sessionId, deckId: round.deckId, cardId, questionId: q.id, question: q.question, selected: [], custom })
  /** After main is open: the next owner turn carries the copy of `record` once and main's log holds one native message for it. */
  async function convertedOnce(record, label) {
    const ownerText = label + ' owner prompt ' + short()
    const requests = await call('turn', { sessionId: H.M, text: ownerText })
    const found = nativesOf(await natives(), record.data.copyId)
    assert.equal(found.length, 1, 'R3/R4: one native message')
    assertNative(found[0], record, label + ' native')
    assert.equal(copiesIn(requests[0], record, found[0]), 1, 'R3/R4: the first natural request carries it once')
    const at = indexIn(requests[0], record.data.question, C05.native.sourceKind)
    assert.ok(at >= 0 && at < indexIn(requests[0], ownerText), 'R3: before the owner\'s prompt: ' + json(requests[0].last))
    assert.deepEqual(recordsOf(await records(), record.data.question), [record], 'R4: still the one record')
    return { found, requests }
  }

  test('C05-7 main cold at the send: a task question closes after a restart before anything opens main; the record appears with no turn, request or inbox entry, and the next natural request carries it once', OPTIONS, async (t) => {
    const card = await coldCard('C05-7')
    const turnsBefore = (await mainState()).turns.length
    await restart('stop', { open: false })
    const cold = await mainState()
    t.diagnostic('main live before the close (core\'s own doing, not the harness): ' + cold.live)
    const freeText = 'C05-7 answer ' + short()
    const out = await coldAnswer(card, freeText)
    assert.deepEqual(out, { status: R.ok, json: R.closedByAnswer }, 'precondition: the answer closes the round (round read before the restart)')
    const all = await recordsFor([card.q.question])
    assert.equal(recordsOf(all, card.q.question).length, 1, 'R1: one record in main\'s log while main was cold: ' + json(all.slice(-3)))
    const [record] = recordsOf(all, card.q.question)
    assertRecord(record, coldExpected(card, freeText), 'C05-7')
    await sleep(B.quietMs)
    const s = await mainState()
    t.diagnostic('main live after the record: ' + s.live)
    assert.equal(s.turns.length, turnsBefore, 'R1: no main turn')
    assert.equal(s.requests, 0, 'R1: no main model request in this process')
    assertNoInbox(s, card.q.question, 'cold send')
    assert.deepEqual(recordsOf(await records(), card.q.question), [record], 'R4: still one record')
    assert.deepEqual(nativesOf(await natives(), record.data.copyId), [], 'not converted without a natural request')
    await openMain()
    assertItem((await query()).find((i) => i.copyId === record.data.copyId), record, null, 'C05-7 before conversion')
    const { found } = await convertedOnce(record, 'C05-7')
    assertItem((await query()).find((i) => i.copyId === record.data.copyId), record, found[0].seq, 'C05-7 merged')
    t.diagnostic(json({ case: 'C05-7', record: record.seq, native: found[0].seq, coldBefore: !cold.live, liveAfterRecord: s.live }))
  })

  test('C05-8 crash window: with main cold, the process is killed right after the close POST answers; after the restart exactly one record and one native copy in the first natural request', OPTIONS, async (t) => {
    const card = await coldCard('C05-8')
    const turnsBefore = (await mainState()).turns.length
    await restart('stop', { open: false })
    const freeText = 'C05-8 answer ' + short()
    const out = await coldAnswer(card, freeText)
    const crashAt = Date.now()
    await restart('crash', { open: false })
    assert.deepEqual(out, { status: R.ok, json: R.closedByAnswer }, 'precondition: the answer closed the round before the crash')
    const early = recordsOf(await records(), card.q.question)
    await openMain()
    const atOpen = recordsOf(await recordsFor([card.q.question]), card.q.question)
    await sleep(B.quietMs)
    const mine = recordsOf(await records(), card.q.question)
    assert.equal(mine.length, 1, 'R1/R4: exactly one record after the crash and main\'s publication: ' + json(mine))
    const [record] = mine
    assertRecord(record, coldExpected(card, freeText), 'C05-8')
    const s = await mainState()
    assert.equal(s.turns.length, turnsBefore, 'R1: no main turn from the record')
    assert.equal(s.requests, 0, 'R1: no main model request from the record')
    assertNoInbox(s, card.q.question, 'after the crash')
    const { found } = await convertedOnce(record, 'C05-8')
    const window = record.time > crashAt ? 'written after the crash (on main\'s publication)' : 'written before the crash'
    t.diagnostic(json({ case: 'C05-8', window, recordTime: record.time, crashAt, beforeOpen: early.length, afterOpen: atOpen.length, record: record.seq, native: found[0].seq }))
  })
})
