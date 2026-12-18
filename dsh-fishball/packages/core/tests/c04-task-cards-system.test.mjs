/**
 * C04 core half (a task blocks on its own card question; split task C04): fishball-core's taskCards.isOpen (R7) and
 * the board port's feedbackAnswered call when an owner's answer to a task-issued card question is admitted (R8).
 * Black box, written from the lead's requirements alone (core's src/ was not read for expectations). Level: system, a
 * booted DSH with core (main row src/main/index.js and its real wiring of the cards, queue, driver and recipients),
 * task Sessions A and B made by the board's taskSessions.create, a harness board port (./c04/sys-world.mjs) whose
 * feedbackAnswered resolves, rejects, refuses or is absent, the owner's answer and deck-close routes over HTTP, and a
 * DSH restart over the same home.
 *
 * Requirement facts restated:
 * - R7 taskCards.isOpen({sessionId, taskId, cardId, questionId}) → boolean: true only for a stored (non-projected) card
 *   filed by exactly that sessionId for exactly that taskId, not settled, whose question exists and is neither
 *   answered, withdrawn, nor has an answer queued / claimed. Malformed arguments → false.
 * - R8 an owner's answer to a task card question, once ADMITTED in the task Session, makes core call the held port's
 *   feedbackAnswered({taskId, sessionId: the issuer, cardId, questionId, answer:{id, selected, custom?}}) BEFORE the
 *   card settles, exactly once per admitted answer even when the outcome replays. A rejection or {ok:false} (or no
 *   port) leaves the outcome unapplied: the question stays claimed (not open, not re-answerable) and the card unsettled,
 *   retried when a port registers and on restart replay. A port without feedbackAnswered lets the card settle as
 *   before. Main's cards and outcomes that are not admitted never call it.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C04-CORE-R7 | DT/EP/BVA/ST | isOpen over A's two-question card (both, other Session / task, padded / unknown task, unknown card / question, B's and main's cards, a projected card, malformed arguments); then q1 answered but not sent (queued); q2 withdrawn | true only for A's own open questions (and B's under B); false for every other row and never a throw; q1 false once queued, q2 false once withdrawn |
 * | C04-CORE-R8-1 | ST/BVA (custom absent / present) | A's card: q1 (options) answered selected only, q2 free text; sent; admitted; another ok port registers; main's own card answered, a main turn | exactly one call per question with {taskId, sessionId, cardId, questionId, answer {id, selected[, custom]}}, only after admission; the card settles (A's withdraw reports both answered); no second call on a later registration; no call for main's card; isOpen false |
 * | C04-CORE-R8-2 | ST/DT (reject, refuse) | the port's feedbackAnswered rejects / answers {ok:false}; another failing port registers; an ok port registers; another ok port registers | after admission: called, isOpen false, a second answer refused; the failing registration is called again (unapplied); the ok one exactly once, then the card settles; the last one never |
 * | C04-CORE-R8-3 | EP (absent) | a port without feedbackAnswered | the admitted answer settles the card as before (withdraw reports it answered); an ok port registering later is not called |
 * | C04-CORE-R8-4 | ST (restart replay) | an unapplied answer (rejecting port) and the settled answers of R8-1; DSH restarts over the same home; a rejecting, then an ok, then another ok port registers | the settled answers are never offered again; the unapplied one is retried (not open) and applied by exactly one ok call, never after |
 *
 * Not observable here, so not asserted: "before settling" is shown by the retries (a failing port keeps the outcome
 * unapplied, so the call precedes the settlement); core's asks view hides a question once its answer is claimed, so the
 * view cannot tell claimed from settled. "No port held" at admission and dismissed / discarded outcomes need a crash or
 * a Stop inside the task's turn, which this booted world cannot place; they are left to an integration harness.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { C01 } from './c01/names.mjs'
import { C02 } from './c02/names.mjs'
import { C04 } from './c04/names.mjs'

const SYS = Object.freeze({ extension: path.join(import.meta.dirname, 'c04', 'sys-world.mjs'), overlay: Object.freeze([C01.boardOff]) })
const B = C04.budget
const R = C02.route
const T = C04.task
const Q = C04.question
const EVENTS = '/api/fishball/asks/events'
const OPTIONS = Object.freeze({ timeout: B.testMs })
const json = (value) => JSON.stringify(value)
const marker = (label) => 'c04-core:' + label + ':' + randomUUID()
const quiet = () => new Promise((resolve) => setTimeout(resolve, B.quietMs))
const free = (id, label) => ({ id, question: marker('question-' + label) })
const choice = (id, label) => ({ id, question: marker('question-' + label), options: [{ label: C04.option.yes }, { label: C04.option.no }] })

describe('C04 core system: a booted DSH with core', () => {
  const H = { home: newHome(C04.homeLabel), settled: [] }
  const boot = () => bootCore(H.home, { extension: SYS.extension, overlay: SYS.overlay })
  const bindings = () => ({ [T.A]: H.A, [T.B]: H.B })
  async function port(mode) {
    const out = await H.h.call('portC04', { bindings: bindings(), mode })
    assert.equal(out?.ok, true, 'harness: the port registers: ' + json(out))
    return out.generation
  }
  before(async () => {
    H.h = await boot()
    H.M = (await H.h.call('ensure')).id
    assert.equal((await H.h.call('portC04', { bindings: {} }))?.ok, true, 'harness: an empty port before the task creates')
    for (const label of ['A', 'B']) {
      const out = await H.h.call('createTask', { taskId: T[label] })
      assert.equal(out.live, true, 'harness: task ' + label + ' is live: ' + json(out))
      H[label] = out.sessionId
    }
    await port(C04.mode.ok)
  })
  after(async () => { try { await H.h?.stop() } finally { removeHome(H.home, C04.homeLabel) } })

  /** The first frame of core's asks events route. */
  async function frame() {
    const probe = await JsonSseProbe.world(H.h, EVENTS)
    try {
      assert.ok(await probe.wait((messages) => messages.length > 0, B.frameMs), 'a frame on ' + EVENTS)
      return probe.messages[0]
    } finally { await probe.close() }
  }
  const inputText = async (sessionId) => json((await H.h.call('logEvents', { sessionId })).filter((e) => e.type === C02.dsh.userMessage))
  const calls = async () => H.h.call('feedbackCalls')
  const callsFor = async (cardId, generation) => (await calls()).filter((c) => c.args?.cardId === cardId && (generation === undefined || c.generation === generation))
  const isOpen = async (args) => {
    const out = await H.h.call('isOpen', { args })
    assert.equal(out.offered, true, 'fishballInstance.taskCards.isOpen is offered')
    return out
  }
  /** label's task Session files a card; answers its cardId. */
  async function taskAsk(label, questions) {
    const out = await H.h.call('cardCall', { sessionId: H[label], via: C01.via.definition, name: C02.tools.ask, args: { [C02.argument]: T[label], questions } })
    assert.equal(out.threw, false, 'harness: ' + label + ' files a card: ' + json(out))
    return out.value.cardId
  }
  /** Main files a card; answers its cardId (found in the view by its first question's text). */
  async function mainAsk(questions) {
    const out = await H.h.call('cardCall', { sessionId: H.M, via: C01.via.native, name: C02.tools.ask, args: { questions } })
    assert.equal(out.isError, false, 'harness: main files a card: ' + json(out))
    const card = (await frame()).cards.find((c) => (c.questions ?? []).some((q) => q.question === questions[0].question))
    assert.ok(card, 'harness: main\'s card is listed')
    return card.cardId
  }
  /**
   * One owner answer body for issuer sessionId's current round; POSTs it. The card's version is read from the view, or
   * taken from an earlier answer (`known`) once a claimed question no longer lists it.
   */
  async function answer(sessionId, cardId, answers, known) {
    const f = await frame()
    const version = known?.version ?? f.cards.find((c) => c.cardId === cardId)?.version
    assert.ok(version !== undefined, 'harness: the card is listed: ' + json(f.cards.map((c) => c.cardId)))
    const deckId = sessionId === H.M ? f.deckId : (f.decks ?? []).find((d) => d.sessionId === sessionId)?.deckId
    const body = { sessionId, deckId, submissionId: randomUUID(), cards: [{ cardId, version, answers }] }
    const out = await H.h.request(R.answer, { method: R.post, body })
    return { status: out.status, json: out.json, deckId, version }
  }
  const accepted = (out, label) => assert.equal(out.status, R.status.ok, label + ': accepted: ' + json(out))
  /** Waits until the Session admitted text. */
  const admitted = async (sessionId, text, label) => assert.ok(await until(async () => (await inputText(sessionId)).includes(text), B.turnMs, B.pollMs), label + ': the Session admits the answer; its log: ' + json((await H.h.call('logEvents', { sessionId })).slice(-6).map((e) => ({ type: e.type, data: json(e.data).slice(0, 300) }))))
  const own = (cardId, questionId) => ({ sessionId: H.A, taskId: T.A, cardId, questionId })
  /** The card's answered questions settle: A's own withdraw of them reports each as answered (C01's report). */
  async function settledAll(cardId, ids, label) {
    let report
    const done = await until(async () => {
      const out = await H.h.call('cardCall', { sessionId: H.A, via: C01.via.definition, name: C02.tools.withdraw, args: { [C02.argument]: T.A, cardId, questionIds: ids } })
      report = out.value ?? out
      return json([...(report?.answered ?? [])].sort()) === json([...ids].sort())
    }, B.turnMs, B.pollMs)
    assert.ok(done, label + ': the card settled, its withdraw reports every question answered: ' + json(report))
  }
  /** Another ok port registering calls nothing more for cardId (its outcomes are applied). */
  async function noMoreCalls(cardId, label) {
    const generation = await port(C04.mode.ok)
    await quiet()
    assert.deepEqual(await callsFor(cardId, generation), [], label + ': no further call once applied')
  }

  test('C04-CORE-R7 isOpen is true only for an own stored card question that is still open; false for every other issuer, card kind, state and malformed argument, never a throw', OPTIONS, async () => {
    const cardA = await taskAsk('A', [free(Q.one, 'r7-a1'), free(Q.two, 'r7-a2')])
    const cardB = await taskAsk('B', [free(Q.one, 'r7-b1')])
    const cardM = await mainAsk([free(Q.one, 'r7-m1')])
    const projectedQ = free(Q.one, 'r7-projected')
    const projected = await H.h.call('project', { question: projectedQ })
    const a1 = own(cardA, Q.one)
    const rows = [
      ['A\'s own q1', a1, true],
      ['A\'s own q2', own(cardA, Q.two), true],
      ['B\'s own card under B', { sessionId: H.B, taskId: T.B, cardId: cardB, questionId: Q.one }, true],
      ['A\'s card under B\'s Session', { ...a1, sessionId: H.B }, false],
      ['A\'s card under main\'s Session', { ...a1, sessionId: H.M }, false],
      ['A\'s card under B\'s task', { ...a1, taskId: T.B }, false],
      ['A\'s card under an unknown task', { ...a1, taskId: T.unknown }, false],
      ['A\'s card, taskId padded', { ...a1, taskId: ' ' + T.A + ' ' }, false],
      ['A\'s card, sessionId padded', { ...a1, sessionId: ' ' + H.A }, false],
      ['an unknown question of A\'s card', { ...a1, questionId: Q.unknown }, false],
      ['an unknown card', { ...a1, cardId: C04.unknownCard }, false],
      ['B\'s card under A', { ...a1, cardId: cardB }, false],
      ['main\'s card under A', { ...a1, cardId: cardM }, false],
      ['main\'s card under main and A\'s task', { sessionId: H.M, taskId: T.A, cardId: cardM, questionId: Q.one }, false],
      ['main\'s card under main without a task', { sessionId: H.M, cardId: cardM, questionId: Q.one }, false],
      ...(projected === true ? [['a projected card', { ...a1, cardId: C04.projected.cardId, questionId: projectedQ.id }, false]] : []),
      ['null', null, false], ['a string', cardA, false], ['an array', [a1], false], ['{}', {}, false],
      ...['sessionId', 'taskId', 'cardId', 'questionId'].flatMap((key) => [
        [key + ' missing', Object.fromEntries(Object.entries(a1).filter(([k]) => k !== key)), false],
        [key + ' empty', { ...a1, [key]: '' }, false],
        [key + ' blank', { ...a1, [key]: '  ' }, false],
        [key + ' a number', { ...a1, [key]: 42 }, false],
      ]),
    ]
    const wrong = []
    for (const [label, args, expected] of rows) {
      const out = await isOpen(args)
      if (out.threw !== undefined || out.value !== expected) wrong.push(label + ': ' + json(out))
    }
    const none = await H.h.call('isOpen', { none: true })
    if (none.threw !== undefined || none.value !== false) wrong.push('no argument: ' + json(none))
    assert.deepEqual(wrong, [], 'rows answered otherwise')
    assert.equal(projected, true, 'harness: a projected question could be registered')

    // q1 answered but the round not sent: queued, no longer open; q2 still open.
    const text = marker('r7-queued')
    accepted(await answer(H.A, cardA, [{ id: Q.one, selected: [], custom: text }]), 'q1 staged')
    assert.equal((await isOpen(a1)).value, false, 'q1 with an answer queued is not open')
    assert.equal((await isOpen(own(cardA, Q.two))).value, true, 'q2 still open')
    const withdrawn = await H.h.call('cardCall', { sessionId: H.A, via: C01.via.definition, name: C02.tools.withdraw, args: { [C02.argument]: T.A, cardId: cardA, questionIds: [Q.two] } })
    assert.equal(withdrawn.threw, false, 'harness: A withdraws q2: ' + json(withdrawn))
    assert.equal((await isOpen(own(cardA, Q.two))).value, false, 'a withdrawn question is not open')
  })

  test('C04-CORE-R8-1 an admitted answer to each task question calls feedbackAnswered once with its ids and answer, before the card settles; main\'s card never does', OPTIONS, async () => {
    const generation = await port(C04.mode.ok)
    const cardA = await taskAsk('A', [choice(Q.one, 'r8-1-a1'), free(Q.two, 'r8-1-a2')])
    const text = marker('r8-1-a2')
    accepted(await answer(H.A, cardA, [{ id: Q.one, selected: [C04.option.yes] }, { id: Q.two, selected: [], custom: text }]), 'A\'s card answered (its round closes)')
    assert.deepEqual(await callsFor(cardA), [], 'nothing before the round is delivered')
    await admitted(H.A, text, 'A')
    assert.ok(await until(async () => (await callsFor(cardA)).length >= 2, B.turnMs, B.pollMs), 'called after admission')
    await quiet()
    const got = await callsFor(cardA)
    const byQuestion = (id) => got.filter((c) => c.args?.questionId === id)
    assert.deepEqual(got.map((c) => c.generation), [generation, generation], 'exactly one call per question, to the held port: ' + json(got))
    assert.deepEqual(byQuestion(Q.one).map((c) => c.args), [{ taskId: T.A, sessionId: H.A, cardId: cardA, questionId: Q.one, answer: { id: Q.one, selected: [C04.option.yes] } }], 'q1: selected only')
    assert.deepEqual(byQuestion(Q.two).map((c) => c.args), [{ taskId: T.A, sessionId: H.A, cardId: cardA, questionId: Q.two, answer: { id: Q.two, selected: [], custom: text } }], 'q2: the free text')
    assert.ok(got.every((c) => c.open === false), 'at the call the question is no longer open: ' + json(got))
    await settledAll(cardA, [Q.one, Q.two], 'A\'s card')
    for (const id of [Q.one, Q.two]) assert.equal((await isOpen(own(cardA, id))).value, false, id + ' settled: not open')
    await noMoreCalls(cardA, 'A\'s card')
    H.settled.push(cardA)

    const before = (await calls()).length
    const mainText = marker('r8-1-main')
    const cardM = await mainAsk([free(Q.one, 'r8-1-m1')])
    accepted(await answer(H.M, cardM, [{ id: Q.one, selected: [], custom: mainText }]), 'main\'s card answered')
    // This world's main runs a turn only when asked and its delivery of the answer is not observable here; the check is
    // that answering main's card and a main turn call the port for nothing.
    await H.h.call('managerTurn')
    await quiet()
    assert.deepEqual((await calls()).slice(before), [], 'no feedbackAnswered for main\'s card')
  })

  for (const mode of [C04.mode.reject, C04.mode.refuse]) {
    test('C04-CORE-R8-2 (' + mode + ') a port whose feedbackAnswered ' + mode + 's leaves the admitted answer unapplied (not open, not re-answerable, offered again to the next port); an ok port registering applies it exactly once and the card settles', OPTIONS, async () => {
      const failing = await port(mode)
      const cardA = await taskAsk('A', [free(Q.one, 'r8-2-' + mode)])
      const text = marker('r8-2-' + mode)
      const first = await answer(H.A, cardA, [{ id: Q.one, selected: [], custom: text }])
      accepted(first, 'answered')
      await admitted(H.A, text, mode)
      assert.ok(await until(async () => (await callsFor(cardA, failing)).length > 0, B.turnMs, B.pollMs), 'the ' + mode + 'ing port is called after admission')
      await quiet()
      assert.equal((await isOpen(own(cardA, Q.one))).value, false, 'claimed: not open')
      const again = await answer(H.A, cardA, [{ id: Q.one, selected: [], custom: marker('again') }], first)
      assert.ok(again.status !== R.status.ok && again.json?.ok === false, 'not re-answerable: ' + json(again))
      const failingAgain = await port(mode)
      assert.ok(await until(async () => (await callsFor(cardA, failingAgain)).length > 0, B.turnMs, B.pollMs), 'unapplied: a failing port registering is called again')
      const ok = await port(C04.mode.ok)
      assert.ok(await until(async () => (await callsFor(cardA, ok)).length > 0, B.turnMs, B.pollMs), 'retried when the ok port registered')
      await quiet()
      const retried = await callsFor(cardA, ok)
      assert.deepEqual(retried.map((c) => c.args), [{ taskId: T.A, sessionId: H.A, cardId: cardA, questionId: Q.one, answer: { id: Q.one, selected: [], custom: text } }], 'exactly one retry to the ok port')
      await settledAll(cardA, [Q.one], mode)
      await noMoreCalls(cardA, mode)
    })
  }

  test('C04-CORE-R8-3 a port without feedbackAnswered lets the admitted answer settle the card as before', OPTIONS, async () => {
    await port(C04.mode.absent)
    try {
      const cardA = await taskAsk('A', [free(Q.one, 'r8-3')])
      const text = marker('r8-3')
      accepted(await answer(H.A, cardA, [{ id: Q.one, selected: [], custom: text }]), 'answered')
      await admitted(H.A, text, 'absent')
      await settledAll(cardA, [Q.one], 'no feedbackAnswered')
      assert.equal((await isOpen(own(cardA, Q.one))).value, false, 'settled: not open')
      await noMoreCalls(cardA, 'settled without the method')
    } finally { await port(C04.mode.ok) }
  })

  test('C04-CORE-R8-4 restart replay: settled answers are never offered again; an unapplied one is retried when a port registers after the restart, and settles once an ok port answers', OPTIONS, async () => {
    const failing = await port(C04.mode.reject)
    const cardA = await taskAsk('A', [free(Q.one, 'r8-4')])
    const text = marker('r8-4')
    accepted(await answer(H.A, cardA, [{ id: Q.one, selected: [], custom: text }]), 'answered')
    await admitted(H.A, text, 'before the restart')
    assert.ok(await until(async () => (await callsFor(cardA, failing)).length > 0, B.turnMs, B.pollMs), 'precondition: called and rejected')

    await H.h.stop()
    H.h = await boot()
    await H.h.call('ensure')
    const rejecting = await port(C04.mode.reject)
    assert.ok(await until(async () => (await callsFor(cardA, rejecting)).length > 0, B.turnMs, B.pollMs), 'retried after the restart when the port registered')
    assert.equal((await isOpen(own(cardA, Q.one))).value, false, 'still claimed: not open')
    const ok = await port(C04.mode.ok)
    assert.ok(await until(async () => (await callsFor(cardA, ok)).length > 0, B.turnMs, B.pollMs), 'retried when the ok port registered')
    await quiet()
    assert.equal((await callsFor(cardA, ok)).length, 1, 'exactly one ok call for it')
    // A's card tools are a role setup of the board-made Session, not rerun in this board-less world after a restart, so
    // the applied outcome is read from the port alone: no later registration is offered it again.
    await noMoreCalls(cardA, 'after the restart')
    for (const settled of H.settled) assert.deepEqual(await callsFor(settled), [], 'an answer settled before the restart is not offered again: ' + settled)
  })
})
