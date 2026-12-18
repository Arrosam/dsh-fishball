/**
 * C07 system level (关闭任务前撤卡): a booted DSH with core (its main row's real wiring of the question cards, queue,
 * driver, recipients and fishballInstance.taskCards), task Sessions A and B made by the board's taskSessions.create, a
 * preset board port, the owner routes over HTTP and the asks events frame. Requirements as in
 * ./c07-close-withdraw.test.mjs, plus the gate: only the task board producer may call taskCards.withdrawTask (its traced
 * caller); anything else rejects with WakeRefusal code wake-invalid before any read or write.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C07-SYS-GATE | EP/DT | withdrawTask(A) by another plugin's row, by the board's member detached, by core's service from the harness context | each rejects wake-invalid; the frame (cards, decks) unchanged |
 * | C07-SYS-1 | ST | A files two cards, B one; the board's withdrawTask(A); repeat | ok, one entry per A card, all withdrawn; the frame lists no A card, B's card unchanged; the repeat reports the same |
 * | C07-SYS-2 | ST | the old page (A's old version and deckId) POSTs an answer; then B answers over the route | 409 expired, A's Session admits nothing of it; B's answer accepted and admitted by B only |
 * | C07-SYS-3 | BVA | the board's withdrawTask('') and ('   ') | resolves {ok: false, code: invalid-arguments} |
 * | C07-SYS-4 | DT/ST | A files a card; the port no longer binds A; withdrawTask(A); the port binds A again; withdrawTask(A) | task-not-owned and the card still listed; then ok and the card gone |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { C01 } from './c01/names.mjs'
import { C02 } from './c02/names.mjs'
import { C07 } from './c07/names.mjs'
import { cardReport, taskReport, normalized } from './c07/world.mjs'

const SYS = Object.freeze({ extension: path.join(import.meta.dirname, 'c07', 'sys-world.mjs'), overlay: Object.freeze([C01.boardOff]) })
const EVENTS = '/api/fishball/asks/events'
const R = C02.route
const Q = C02.question
const OPTIONS = Object.freeze({ timeout: C07.systemMs })
const json = (value) => JSON.stringify(value)
const marker = (label) => 'c07-sys:' + label + ':' + randomUUID()

describe('C07 system: a booted DSH with core', () => {
  const H = {}
  before(async () => {
    H.h = await bootCore(undefined, { extension: SYS.extension, overlay: SYS.overlay })
    H.M = (await H.h.call('ensure')).id
    assert.deepEqual(await H.h.call('portStanding', { bindings: {} }), { ok: true }, 'harness: an empty port before the task creates')
    for (const label of ['A', 'B']) {
      const out = await H.h.call('createTask', { taskId: C02.task[label] })
      assert.equal(out.live, true, 'harness: task ' + label + ' is live: ' + json(out))
      H[label] = out.sessionId
    }
    H.bound = { [C02.task.A]: H.A, [C02.task.B]: H.B }
    assert.deepEqual(await H.h.call('portStanding', { bindings: H.bound }), { ok: true })
  })
  after(() => H.h?.stop())

  async function frame() {
    const probe = await JsonSseProbe.world(H.h, EVENTS)
    try {
      assert.ok(await probe.wait((messages) => messages.length > 0, C07.frameMs), 'a frame on ' + EVENTS)
      return probe.messages[0]
    } finally { await probe.close() }
  }
  const cardsOf = async (sessionId) => (await frame()).cards.filter((c) => c.sessionId === sessionId)
  const inputText = async (sessionId) => json((await H.h.call('logEvents', { sessionId })).filter((e) => e.type === C02.dsh.userMessage))
  async function taskAsk(label, questions) {
    const out = await H.h.call('cardCall', { sessionId: H[label], via: C01.via.definition, name: C02.tools.ask, args: { [C02.argument]: C02.task[label], questions } })
    assert.equal(out.threw, false, 'harness: ' + label + ' files a card: ' + json(out))
    return out.value.cardId
  }
  const withdraw = (args) => H.h.call('c07Withdraw', args)
  /** The board producer's call: it must resolve; answers its normalized value. */
  async function boardWithdraw(taskId, label) {
    const out = await withdraw({ taskId })
    assert.ok(!out.missing && out.error === undefined, label + ': the board\'s withdrawTask resolves: ' + json(out))
    return normalized(out.value)
  }

  test('C07-SYS-GATE, C07-SYS-1, C07-SYS-2 only the board withdraws A\'s cards: other callers are wake-invalid with nothing changed; the board\'s call withdraws A\'s two cards only; an old page is 409 expired; B still answers normally', OPTIONS, async () => {
    const q = (id, label) => ({ id, question: marker(label) })
    const cardA1 = await taskAsk('A', [q(Q.one, 'a1-q1'), q(Q.two, 'a1-q2')])
    const cardA2 = await taskAsk('A', [q(Q.one, 'a2-q1')])
    const cardB = await taskAsk('B', [q(Q.one, 'b-q1')])
    const f = await frame()
    const card = f.cards.find((c) => c.cardId === cardA1)
    const entry = (f.decks ?? []).find((d) => d.sessionId === H.A)
    assert.ok(card && entry, 'precondition: A\'s card and round in the frame: ' + json(f))
    const before = json({ cards: f.cards, decks: f.decks })

    for (const [label, args] of [
      ['another plugin\'s row', { caller: C07.other }],
      ['the board\'s member detached', { how: C07.how.detached }],
      ['core\'s service from the harness context', { how: C07.how.root }],
    ]) {
      const out = await withdraw({ ...args, taskId: C02.task.A })
      assert.ok(!out.missing, label + ': the member exists: ' + json(out))
      assert.equal(out.error?.code, C07.code.wakeInvalid, label + ': rejects wake-invalid: ' + json(out))
    }
    const g = await frame()
    assert.equal(json({ cards: g.cards, decks: g.decks }), before, 'refused callers changed nothing in the frame')

    const expected = taskReport(C02.task.A, [cardReport(cardA1, { withdrawn: [Q.one, Q.two] }), cardReport(cardA2, { withdrawn: [Q.one] })])
    assert.deepEqual(await boardWithdraw(C02.task.A, 'board'), expected, 'the board\'s call withdraws every open question of A\'s cards')
    assert.deepEqual(await cardsOf(H.A), [], 'the frame lists no A card')
    assert.equal(json(await cardsOf(H.B)), json(f.cards.filter((c) => c.cardId === cardB)), 'B\'s card unchanged in the frame')
    assert.deepEqual(await boardWithdraw(C02.task.A, 'repeat'), expected, 'a repeat reports the same ids')

    const late = marker('old-page')
    const oldPage = { sessionId: H.A, deckId: entry.deckId, submissionId: randomUUID(), cards: [{ cardId: cardA1, version: card.version, answers: [{ id: Q.one, selected: [], custom: late }] }] }
    const refused = await H.h.request(R.answer, { method: R.post, body: oldPage })
    assert.deepEqual({ status: refused.status, json: refused.json }, { status: R.status.conflict, json: { ok: false, code: C07.code.expired } }, 'the old page is 409 expired')

    const fresh = await frame()
    assert.deepEqual(fresh.cards.map((c) => c.cardId), [cardB], 'a refreshed frame lists only B\'s card')
    const text = marker('b-answer')
    const deckB = (fresh.decks ?? []).find((d) => d.sessionId === H.B)?.deckId
    const body = { sessionId: H.B, deckId: deckB, submissionId: randomUUID(), cards: [{ cardId: cardB, version: fresh.cards[0].version, answers: [{ id: Q.one, selected: [], custom: text }] }] }
    const ok = await H.h.request(R.answer, { method: R.post, body })
    assert.deepEqual({ status: ok.status, json: ok.json }, { status: R.status.ok, json: C02.accepted.closed }, 'B\'s answer is accepted and closes B\'s round')
    assert.ok(await until(async () => (await inputText(H.B)).includes(text), C07.turnMs), 'B\'s Session admits its answer')
    await new Promise((resolve) => setTimeout(resolve, C07.quietMs))
    for (const s of [H.A, H.M]) assert.ok(!(await inputText(s)).includes(late) && !(await inputText(s)).includes(text), s + ' admits neither answer')
  })

  test('C07-SYS-3 a blank taskId from the board resolves invalid-arguments', OPTIONS, async () => {
    for (const taskId of ['', '   ']) {
      assert.deepEqual(await boardWithdraw(taskId, json(taskId)), { ok: false, code: C07.code.invalid }, json(taskId))
    }
  })

  test('C07-SYS-4 while the port does not bind A, the board\'s withdrawTask(A) is task-not-owned and A\'s open card stays; bound again it is withdrawn', OPTIONS, async () => {
    const cardA = await taskAsk('A', [{ id: Q.three, question: marker('unbound') }])
    assert.ok((await cardsOf(H.A)).some((c) => c.cardId === cardA), 'precondition: listed')
    assert.deepEqual(await H.h.call('portStanding', { bindings: { [C02.task.B]: H.B } }), { ok: true })
    try {
      assert.deepEqual(await boardWithdraw(C02.task.A, 'unbound'), { ok: false, code: C07.code.notOwned })
    } finally { assert.deepEqual(await H.h.call('portStanding', { bindings: H.bound }), { ok: true }) }
    assert.ok((await cardsOf(H.A)).some((c) => c.cardId === cardA), 'nothing was withdrawn: A\'s card is listed again once bound')
    const out = await boardWithdraw(C02.task.A, 'bound again')
    assert.equal(out.ok, true, json(out))
    assert.deepEqual(out.cards.find((c) => c.cardId === cardA), cardReport(cardA, { withdrawn: [Q.three] }), json(out))
    assert.deepEqual(await cardsOf(H.A), [], 'withdrawn')
  })
})
