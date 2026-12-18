/**
 * C03a system level (清空不撤卡 / clearing main never withdraws a task's card; split task C03a, owner-approved). Black box,
 * from the C03a requirements and DESIGN §41 S06/C01/C02/C03 only: in the composed world of ./c03a/world.mjs (core's real
 * manager session and its private owner reset, wake queue, driver, recipients, question-card store, task-tool guard and
 * owner routes over an in-process DSH with real Agents and Sessions), main M files a card, task A (Session SA) a
 * three-question card and task B (Session SB) a two-question card through their own ask_user; then main is cleared.
 *
 * Requirement facts restated (never read from the implementation):
 * - a clear gives main a NEW id and never withdraws, closes, answers, copies, hides or re-issues a task's card: the card
 *   keeps its id, question texts, per-question pending state, issuer {sessionId, taskId} and version; the task's round
 *   (deckId) is unchanged;
 * - after a reload (the asks frame read again) each of A's pending questions is listed exactly once, answerable from the
 *   NEW main's deck; answering / closing A's round delivers to SA exactly once (its answers and one close marker on A's
 *   lane), never to B, the old main or the new main, and starts no main turn;
 * - a repeated close answers {ok, closed: true} without a second marker; the same submission replayed answers its
 *   original result and delivers nothing more; a body naming a session that is not the card's issuer (the old or the new
 *   main) or a stale version is refused `expired` (409) and stages nothing.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C03a-1 | ST | A (3 q), B (2 q), M (1 q) open; clear | new main id; A's and B's listed card and durable record unchanged (id, texts, all pending, issuer, version); their rounds' deckId unchanged |
 * | C03a-2 | ST | clear; reload twice | A's 3 questions and B's 2 each listed once, decks name A's and B's rounds once (same deckIds); no lane holds anything, no Session admitted a card item, no withdrawal |
 * | C03a-3 | DT | after clear + reload: answer q1, q2 (held), q3 (closes); repeat close, replay q3 and q1 | 200 held/held/closed; SA admits one delivery: q1–q3 + one close; repeat close closed:true; replays original results; B, old/new main nothing, no main turn |
 * | C03a-3 | DT | after clear + reload: answer q1, q2 (held), explicit close; repeat close; replay q1 | closed:true; SA admits q1, q2 + one close once; q3 still listed pending; repeat close closed:true, no second marker |
 * | C03a-R1 | DT | after clear: A's card answered under the old main id / the new main id; deck-close naming the old main | 409 expired; A's round unchanged, nothing queued |
 * | C03a-R2 | BVA | after clear: A's card with a stale version vs its listed version | stale 409 expired, nothing staged; listed version held |
 * | C03a-R3 | ST | q1 held before the clear; clear; reload; q2 held; close | the frame keeps A's round with q1 counted; SA admits q1 and q2 + one close, once |
 * | C03a-R4 | ST | the clear held in its null-manager gap (archive gate); q1 posted from main's id change to none; then close | posted and answered while the frame names no main; held; SA admits it + one close, once; B and both mains nothing |
 * | C03a-R8 | ST | the asks stream open through a clear | frames: old main, then none (null), then the new main; every frame lists A's and B's cards once, unchanged, with unchanged rounds |
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { caseTest } from 'fishball-test-helpers/cases'
import { C03A } from './c03a/names.mjs'
import { json, openWorld } from './c03a/world.mjs'

/** This file's case data (test data only). */
const K = Object.freeze({
  options: Object.freeze({ timeout: C03A.wait.testMs }),
  /** How many questions each fixture card asks. */
  questions: Object.freeze({ A: [C03A.question.one, C03A.question.two, C03A.question.three], B: [C03A.question.one, C03A.question.two], M: [C03A.question.one] }),
  /** Who must never receive a task A round (besides the old and new main). */
  bystander: 'B',
  /** The explicit-close row leaves A's last question open: the close is the owner's own, not the last answer's. */
  explicitAnswered: Object.freeze([C03A.question.one, C03A.question.two]),
})
const R = C03A.route
const marker = (label) => 'fbtest-c03a:' + label + ':' + randomUUID()
const refused = (code) => ({ ok: false, code })
const reply = (out) => ({ status: out.status, json: out.json })

/** A world with M's, A's and B's open cards (each question text a unique marker). */
async function threeIssuers(t) {
  const x = await openWorld(t)
  const cards = {}
  for (const label of ['M', 'A', 'B']) cards[label] = await x.ask(label, K.questions[label].map((id) => ({ id, question: marker(label + '-' + id) })))
  return { x, cards }
}
/** The round a frame names for task `label` (its decks entry), or undefined. */
const roundOf = (frame, label) => (frame.decks ?? []).find((d) => d.sessionId === C03A.session[label])
/** The listed card `cardId` of a frame, or undefined. */
const cardIn = (frame, cardId) => frame.cards.find((card) => card.cardId === cardId)
/** An owner answer body for A's card in the round the frame names (the issuer's round, never the page's). */
function bodyOf(frame, cardId, answers, { sessionId = C03A.session.A, deckId = roundOf(frame, 'A')?.deckId, version = cardIn(frame, cardId)?.version } = {}) {
  return { sessionId, deckId, submissionId: randomUUID(), cards: [{ cardId, version, answers: answers.map(([id, text]) => ({ id, selected: [], custom: text })) }] }
}
/** Clears main; asserts the id changed; answers the new main's Agent and the turn baselines of both mains. */
async function clearMain(x) {
  const oldTurns = x.turnStarts(x.oldMain)
  const newId = await x.clear()
  assert.equal(typeof newId, 'string', 'the clear resolved to a session id')
  assert.notEqual(newId, x.oldId, 'the main id changed')
  assert.equal(x.w.manager.sessionId(), newId, 'main is the new Session')
  const newMain = await x.agent('M')
  return { newId, newMain, turns: { old: oldTurns, new: x.turnStarts(newMain) } }
}
/** Nothing of A's round reached B, the old main or the new main; no main turn started since the clear; no lane but A's holds anything. */
function assertOnlyA(x, cleared, markers, note) {
  for (const [who, agent] of [[K.bystander, x.tasks[K.bystander]], ['the old main', x.oldMain], ['the new main', cleared.newMain]]) {
    assert.deepEqual(x.cardItems(agent), [], note + ': ' + who + ' admitted no card item')
    for (const text of markers) assert.equal(x.admissions(agent, text), 0, note + ': ' + who + ' never admitted ' + text)
  }
  assert.equal(x.turnStarts(x.oldMain), cleared.turns.old, note + ': no turn on the old main')
  assert.equal(x.turnStarts(cleared.newMain), cleared.turns.new, note + ': no turn on the new main')
  assert.deepEqual(x.pending('M'), [], note + ': main\'s lane holds nothing')
  assert.deepEqual(x.pending(K.bystander), [], note + ': B\'s lane holds nothing')
}
/**
 * SA admitted exactly one card delivery: one message carrying the answers to `questionIds` of `cardId` (each once, the
 * issuer SA) and exactly one close marker; each answer text in exactly one admitted message.
 */
function assertDeliveredOnceToA(x, cardId, questionIds, markers, note) {
  const messages = x.cardItems(x.tasks.A)
  assert.equal(messages.length, 1, note + ': SA admitted one card delivery: ' + json(messages))
  const items = messages[0]
  assert.equal(items.filter((i) => i.origin === C03A.origin.close).length, 1, note + ': one close marker: ' + json(items))
  const answers = items.filter((i) => i.origin === C03A.origin.answer)
  assert.deepEqual(answers.map((i) => i.ref?.questionId).sort(), [...questionIds].sort(), note + ': each answered question once: ' + json(answers))
  for (const i of answers) assert.deepEqual({ cardId: i.ref?.cardId, sessionId: i.ref?.sessionId }, { cardId, sessionId: C03A.session.A }, note + ': answers of A\'s card in A\'s round')
  for (const text of markers) assert.equal(x.admissions(x.tasks.A, text), 1, note + ': SA admitted ' + text + ' once')
}
/** Waits (harness only) until SA admitted a close marker, then a quiet window. */
async function deliveredToA(x) {
  assert.ok(await x.eventually(() => x.cardItems(x.tasks.A).some((items) => items.some((i) => i.origin === C03A.origin.close))), 'SA admitted the round')
  await x.quiet()
}

// ================================================================== C03a-1 the card record survives the clear
caseTest('C03a-1', 'A 3 q, B 2 q, main 1 q', 'clearing main changes main\'s id and leaves A\'s and B\'s cards unchanged: same cardId, question texts, every question pending, issuer (SA, A / SB, B), version, durable record and round deckId', K.options, async (t) => {
  const { x, cards } = await threeIssuers(t)
  const before = x.frame()
  const kept = Object.fromEntries(['A', 'B'].map((label) => [label, { listed: x.listed(cards[label]), record: x.record(cards[label]), round: roundOf(before, label) }]))
  for (const label of ['A', 'B']) {
    const { listed, record, round } = kept[label]
    assert.ok(listed && record && round, 'precondition: ' + label + '\'s card, record and round: ' + json(kept[label]))
    assert.deepEqual({ sessionId: listed.sessionId, taskId: listed.taskId }, { sessionId: C03A.session[label], taskId: C03A.task[label] }, 'precondition: ' + label + '\'s issuer')
    assert.deepEqual(listed.questions.map((q) => q.id), K.questions[label], 'precondition: every question of ' + label + ' pending')
  }
  await clearMain(x)
  const after = x.frame()
  assert.notEqual(after.managerSessionId, x.oldId, 'the frame names the new main')
  for (const label of ['A', 'B']) {
    const listed = x.listed(cards[label])
    assert.ok(listed, label + '\'s card is still listed (not hidden, withdrawn or settled)')
    assert.equal(listed.cardId, kept[label].listed.cardId, label + ': same card id')
    assert.deepEqual(listed.questions.map((q) => [q.id, q.question]), kept[label].listed.questions.map((q) => [q.id, q.question]), label + ': same questions and texts, every one still pending')
    assert.deepEqual({ sessionId: listed.sessionId, taskId: listed.taskId }, { sessionId: C03A.session[label], taskId: C03A.task[label] }, label + ': same issuer')
    assert.equal(listed.version, kept[label].listed.version, label + ': same version')
    assert.deepEqual(listed, kept[label].listed, label + ': the listed card is unchanged')
    assert.deepEqual(x.record(cards[label]), kept[label].record, label + ': the durable card record is unchanged')
    assert.equal(after.cards.filter((card) => card.cardId === cards[label]).length, 1, label + ': listed once')
    assert.deepEqual(roundOf(after, label), kept[label].round, label + ': its round (deckId, nothing held) is unchanged')
  }
})

// ================================================================== C03a-2 reload and re-enter: listed once, nothing sent
caseTest('C03a-2', 'clear, reload, re-enter', 'after a clear the reloaded frame (read twice) names the new main and lists each of A\'s 3 and B\'s 2 pending questions exactly once in their unchanged rounds; nothing was withdrawn, closed, queued on any lane or admitted by any Session', K.options, async (t) => {
  const { x, cards } = await threeIssuers(t)
  const before = x.frame()
  const records = { A: x.record(cards.A), B: x.record(cards.B) }
  const cleared = await clearMain(x)
  for (const visit of ['reload', 're-enter']) {
    const f = await x.reload()
    assert.equal(f.managerSessionId, cleared.newId, visit + ': the frame names the new main')
    for (const label of ['A', 'B']) {
      const entries = f.cards.filter((card) => card.cardId === cards[label]).flatMap((card) => card.questions.map((q) => q.id))
      assert.deepEqual(entries, K.questions[label], visit + ': each of ' + label + '\'s pending questions listed once')
      const rounds = (f.decks ?? []).filter((d) => d.sessionId === C03A.session[label])
      assert.equal(rounds.length, 1, visit + ': ' + label + '\'s round named once: ' + json(f.decks))
      assert.deepEqual(rounds[0], roundOf(before, label), visit + ': ' + label + '\'s round unchanged')
    }
  }
  await x.quiet()
  for (const label of ['A', 'B']) {
    assert.deepEqual(x.record(cards[label]), records[label], label + ': nothing withdrawn, answered or closed')
    assert.deepEqual(x.pending(label), [], label + '\'s lane holds nothing (no answer, no close marker)')
    assert.deepEqual(x.cardItems(x.tasks[label]), [], label + '\'s Session admitted no card item')
  }
  assertOnlyA(x, cleared, [], 'clear and reload')
})

// ================================================================== C03a-3 answering from the new main's deck
/** DT: how A's round ends after the clear → which questions it delivers. */
const ENDINGS = Object.freeze([
  ['the last answer closes the round', K.questions.A, false],
  ['an explicit close after held answers', K.explicitAnswered, true],
])
for (const [row, answered, explicit] of ENDINGS) {
  caseTest('C03a-3', row, 'after a clear and a reload, A\'s answers posted from the new main\'s deck in A\'s round (' + row + ') reach SA as one delivery (answers + one close marker); a repeated close answers closed:true with no second marker; replayed submissions answer their original result; B, the old and the new main receive nothing, no main turn starts, B\'s card stays pending', K.options, async (t) => {
    const { x, cards } = await threeIssuers(t)
    const cleared = await clearMain(x)
    const f = await x.reload()
    const round = roundOf(f, 'A')
    assert.ok(round && cardIn(f, cards.A), 'precondition: A\'s card and round in the reloaded frame: ' + json(f))
    const turnsOfA = x.turnStarts(x.tasks.A)
    const markers = answered.map((id) => marker('answer-' + id))
    const bodies = answered.map((id, i) => bodyOf(f, cards.A, [[id, markers[i]]]))
    const results = []
    for (const body of bodies) results.push(reply(await x.post(R.answer, body)))
    const closesWithLast = !explicit
    const expected = bodies.map((_, i) => ({ status: R.status.ok, json: closesWithLast && i === bodies.length - 1 ? C03A.accepted.closed : C03A.accepted.held }))
    assert.deepEqual(results, expected, 'held until the round closes')
    const closeBody = { sessionId: C03A.session.A, deckId: round.deckId }
    if (explicit) {
      assert.deepEqual(reply(await x.post(R.deckClose, closeBody)), { status: R.status.ok, json: C03A.close.closed }, 'the explicit close')
    }
    await deliveredToA(x)
    // Positive control of the turn observation the 'no main turn' oracle relies on: SA's delivery ran a turn there.
    assert.ok(x.turnStarts(x.tasks.A) > turnsOfA, 'SA ran a turn for its delivery')
    assertDeliveredOnceToA(x, cards.A, answered, markers, row)
    assert.deepEqual(reply(await x.post(R.deckClose, closeBody)), { status: R.status.ok, json: C03A.close.closed }, 'a repeated close of the closed round')
    for (const [i, body] of [[bodies.length - 1, bodies.at(-1)], [0, bodies[0]]]) {
      assert.deepEqual(reply(await x.post(R.answer, body)), expected[i], 'the replayed submission answers its original result')
    }
    await x.quiet()
    assertDeliveredOnceToA(x, cards.A, answered, markers, row + ', after the repeats')
    assertOnlyA(x, cleared, markers, row)
    assert.deepEqual(x.listed(cards.B)?.questions.map((q) => q.id), K.questions.B, 'B\'s card stays pending')
    const left = K.questions.A.filter((id) => !answered.includes(id))
    assert.deepEqual(x.listed(cards.A)?.questions.map((q) => q.id) ?? [], left, 'A\'s unanswered questions stay listed')
  })
}

// ================================================================== extra rows
/** DT: a body that names a Session other than A's issuer for A's card, after the clear. */
const FOREIGN = Object.freeze([
  ['answer under the old main id', R.answer, (x, f, cards) => bodyOf(f, cards.A, [[C03A.question.one, marker('old-main')]], { sessionId: x.oldId })],
  ['answer under the new main id and main\'s round', R.answer, (x, f, cards) => bodyOf(f, cards.A, [[C03A.question.one, marker('new-main')]], { sessionId: f.managerSessionId, deckId: f.deckId })],
  ['deck-close naming the old main', R.deckClose, (x, f) => ({ sessionId: x.oldId, deckId: roundOf(f, 'A').deckId })],
])
for (const [row, route, bodyFor] of FOREIGN) {
  caseTest('C03a-R1', row, 'after a clear, ' + row + ' for A\'s card / round is refused 409 expired; A\'s round and card are unchanged and nothing is queued or admitted anywhere', K.options, async (t) => {
    const { x, cards } = await threeIssuers(t)
    const cleared = await clearMain(x)
    const f = await x.reload()
    const out = await x.post(route, bodyFor(x, f, cards))
    assert.deepEqual(reply(out), { status: R.status.conflict, json: refused(C03A.code.expired) })
    await x.quiet()
    const now = x.frame()
    assert.deepEqual(roundOf(now, 'A'), roundOf(f, 'A'), 'A\'s round unchanged (nothing held)')
    assert.deepEqual(x.listed(cards.A), cardIn(f, cards.A), 'A\'s card unchanged')
    assert.deepEqual(x.pending('A'), [], 'A\'s lane holds nothing')
    assert.deepEqual(x.cardItems(x.tasks.A), [], 'SA admitted nothing')
    assertOnlyA(x, cleared, [], row)
  })
}

/** BVA of the card version an answer names after the clear: the listed one (kept across the clear) vs one it never had. */
const VERSIONS = Object.freeze([
  ['a stale version', () => C03A.staleVersion, { status: R.status.conflict, json: refused(C03A.code.expired) }, 0],
  ['the listed version', (f, cardId) => cardIn(f, cardId).version, { status: R.status.ok, json: C03A.accepted.held }, 1],
])
for (const [row, versionOf, expected, held] of VERSIONS) {
  caseTest('C03a-R2', row, 'after a clear, A\'s answer naming ' + row + ' → ' + expected.status + '; A\'s round then holds ' + held, K.options, async (t) => {
    const { x, cards } = await threeIssuers(t)
    await clearMain(x)
    const f = await x.reload()
    const out = await x.post(R.answer, bodyOf(f, cards.A, [[C03A.question.one, marker('version')]], { version: versionOf(f, cards.A) }))
    assert.deepEqual(reply(out), expected)
    assert.equal(roundOf(x.frame(), 'A')?.queuedCount, held, 'A\'s held answers')
  })
}

caseTest('C03a-R3', 'clear between two answers', 'A\'s q1 held before the clear; after the clear the reloaded frame keeps A\'s round (same deckId, 1 held) with q1 no longer pending; q2 held, then the close → SA admits q1 and q2 with one close marker, once; B and both mains nothing', K.options, async (t) => {
  const { x, cards } = await threeIssuers(t)
  const before = x.frame()
  const first = marker('before-clear')
  assert.deepEqual(reply(await x.post(R.answer, bodyOf(before, cards.A, [[C03A.question.one, first]]))), { status: R.status.ok, json: C03A.accepted.held }, 'precondition: q1 held')
  const cleared = await clearMain(x)
  const f = await x.reload()
  assert.deepEqual(roundOf(f, 'A'), { ...roundOf(before, 'A'), queuedCount: 1 }, 'A\'s round keeps its held answer across the clear')
  assert.deepEqual(cardIn(f, cards.A)?.questions.map((q) => q.id), [C03A.question.two, C03A.question.three], 'q1 is held, q2 and q3 pending, each once')
  const second = marker('after-clear')
  assert.deepEqual(reply(await x.post(R.answer, bodyOf(f, cards.A, [[C03A.question.two, second]]))), { status: R.status.ok, json: C03A.accepted.held })
  assert.deepEqual(reply(await x.post(R.deckClose, { sessionId: C03A.session.A, deckId: roundOf(f, 'A').deckId })), { status: R.status.ok, json: C03A.close.closed })
  await deliveredToA(x)
  assertDeliveredOnceToA(x, cards.A, [C03A.question.one, C03A.question.two], [first, second], 'across the clear')
  assertOnlyA(x, cleared, [first, second], 'across the clear')
})

caseTest('C03a-R4', 'answer in the null-manager gap', 'the clear held inside its switch (the old main unpublished, its archive waiting, no new main yet); A\'s q1 posted from main\'s id change to none, while the frame names no main, and answered before any main is named again → held (200, closed:false); after the clear the close delivers it to SA once with one close marker; B and both mains nothing', K.options, async (t) => {
  const { x, cards } = await threeIssuers(t)
  const before = x.frame()
  const text = marker('null-manager-gap')
  const oldTurns = x.turnStarts(x.oldMain)
  // The fake registry's archive waits on this gate: the clear stays in the gap after the old main is unpublished.
  const gap = Promise.withResolvers()
  x.fake.archiveHold = gap.promise
  const seen = {}
  const off = x.onManagerChange((id) => {
    if (id !== undefined || seen.post) return
    seen.frame = x.frame()
    seen.post = x.post(R.answer, bodyOf(before, cards.A, [[C03A.question.one, text]])).then((out) => { seen.out = out; seen.frameAfter = x.frame() })
  })
  const clearing = x.clear()
  clearing.catch(() => {})
  try {
    assert.ok(await x.eventually(() => seen.out !== undefined), 'the answer posted in the gap was answered while the clear was held there')
  } finally { off(); gap.resolve() }
  const newId = await clearing
  assert.notEqual(newId, x.oldId, 'the main id changed')
  assert.equal(seen.frame.managerSessionId, null, 'posted while the frame named no main')
  assert.equal(seen.frameAfter.managerSessionId, null, 'answered before any main was named again')
  assert.deepEqual(reply(seen.out), { status: R.status.ok, json: C03A.accepted.held }, 'the answer is held in A\'s round')
  const newMain = await x.agent('M')
  const cleared = { newId, newMain, turns: { old: oldTurns, new: x.turnStarts(newMain) } }
  const f = await x.reload()
  assert.deepEqual(roundOf(f, 'A'), { ...roundOf(before, 'A'), queuedCount: 1 }, 'A\'s round holds it')
  assert.deepEqual(reply(await x.post(R.deckClose, { sessionId: C03A.session.A, deckId: roundOf(f, 'A').deckId })), { status: R.status.ok, json: C03A.close.closed })
  await deliveredToA(x)
  assertDeliveredOnceToA(x, cards.A, [C03A.question.one], [text], 'in the null-manager gap')
  assertOnlyA(x, cleared, [text], 'in the null-manager gap')
})

caseTest('C03a-R8', 'every frame through the clear', 'a page with the asks stream open through a clear receives the old main\'s frame, then a frame naming no main, then the new main\'s; EVERY frame lists A\'s and B\'s cards once and unchanged (ids, texts, pending questions, issuer, version) and their rounds\' unchanged deckIds', K.options, async (t) => {
  const { x, cards } = await threeIssuers(t)
  const before = await x.reload()
  const kept = Object.fromEntries(['A', 'B'].map((label) => [label, { card: cardIn(before, cards[label]), round: roundOf(before, label) }]))
  for (const label of ['A', 'B']) assert.ok(kept[label].card && kept[label].round, 'precondition: ' + label + '\'s card and round: ' + json(before))
  const stream = await x.watch()
  let newId
  try {
    assert.ok(await x.eventually(() => stream.frames.length > 0), 'precondition: the open page has its first frame')
    newId = await x.clear()
    assert.ok(await x.eventually(() => stream.frames.some((f) => f.managerSessionId === newId)), 'the open page hears the new main')
    await x.quiet()
  } finally { await stream.stop() }
  const ids = stream.frames.map((f) => f.managerSessionId)
  assert.equal(ids[0], x.oldId, 'the first frame names the old main: ' + json(ids))
  const gapAt = ids.indexOf(null)
  assert.ok(gapAt > 0, 'a frame names no main while the clear switches: ' + json(ids))
  assert.ok(ids.indexOf(newId, gapAt) > gapAt, 'then a frame names the new main: ' + json(ids))
  assert.deepEqual(ids.filter((id) => ![x.oldId, null, newId].includes(id)), [], 'no other main named: ' + json(ids))
  for (const [i, f] of stream.frames.entries()) {
    const at = 'frame ' + i + ' (main ' + json(f.managerSessionId) + ')'
    for (const label of ['A', 'B']) {
      assert.equal(f.cards.filter((card) => card.cardId === cards[label]).length, 1, at + ': ' + label + '\'s card listed once')
      assert.deepEqual(cardIn(f, cards[label]), kept[label].card, at + ': ' + label + '\'s card unchanged')
      assert.deepEqual(roundOf(f, label), kept[label].round, at + ': ' + label + '\'s round unchanged')
    }
  }
})
