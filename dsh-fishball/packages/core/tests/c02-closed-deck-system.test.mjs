/**
 * C02 system level (关闭卡片直接送答): a booted DSH with core (main row src/main/index.js, its real wiring of the question
 * cards, queue, driver and recipients), task Sessions A and B made by the board's taskSessions.create, a preset board port
 * with taskStanding, and the owner routes over HTTP. Requirements as in ./c02-closed-deck.test.mjs.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C02-SYS-1 | ST | A files a 2-question card; POST answer for one question; then POST deck-close for A's round | staged (200, closed:false), A's round in the asks frame's decks with queuedCount 1; nothing enters A's or main's Session; after the close A's Session admits its answer, main's never does; the question leaves the view |
 * | C02-SYS-3 | DT | the board's taskSessionIdFor(t_A) names another Session / none while taskIdForSession(A) still names t_A; POST answer for A's card | refused (not 200, ok:false), nothing queued: A's staged count unchanged; once the board agrees again the same question is accepted (count 1) and A's Session admits only that later answer |
 * | C02-SYS-2 | DT | POST answer naming main's session for A's card; B's session for A's card | 409 expired; the frame's decks unchanged |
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

const SYS = Object.freeze({ extension: path.join(import.meta.dirname, 'c02', 'sys-world.mjs'), overlay: Object.freeze([C01.boardOff]), frameMs: 10_000, turnMs: 60_000, quietMs: 1_500, testMs: 300_000 })
const EVENTS = '/api/fishball/asks/events'
const R = C02.route
const OPTIONS = Object.freeze({ timeout: SYS.testMs })
const json = (value) => JSON.stringify(value)
const marker = (label) => 'c02-sys:' + label + ':' + randomUUID()

describe('C02 system: a booted DSH with core', () => {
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
    assert.deepEqual(await H.h.call('portStanding', { bindings: { [C02.task.A]: H.A, [C02.task.B]: H.B } }), { ok: true })
  })
  after(() => H.h?.stop())

  /** The first frame of core's asks events route. */
  async function frame() {
    const probe = await JsonSseProbe.world(H.h, EVENTS)
    try {
      assert.ok(await probe.wait((messages) => messages.length > 0, SYS.frameMs), 'a frame on ' + EVENTS)
      return probe.messages[0]
    } finally { await probe.close() }
  }
  /** Admitted user messages of a Session (its input), as JSON text. */
  const inputText = async (sessionId) => json((await H.h.call('logEvents', { sessionId })).filter((e) => e.type === C02.dsh.userMessage))
  async function taskAsk(label, questions) {
    const out = await H.h.call('cardCall', { sessionId: H[label], via: C01.via.definition, name: C02.tools.ask, args: { [C02.argument]: C02.task[label], questions } })
    assert.equal(out.threw, false, 'harness: ' + label + ' files a card: ' + json(out))
    return out.value.cardId
  }

  test('C02-SYS-1 a task card answered through the owner route is staged, reaches no Session until the round is sent, then only the task Session admits it; main never does', OPTIONS, async () => {
    const q = [{ id: C02.question.one, question: marker('q1') }, { id: C02.question.two, question: marker('q2') }]
    const cardId = await taskAsk('A', q)
    const f = await frame()
    const card = f.cards.find((c) => c.cardId === cardId)
    assert.ok(card, 'A\'s card in the view: ' + json(f.cards))
    const entry = (f.decks ?? []).find((d) => d.sessionId === H.A)
    assert.ok(entry, 'the frame names A\'s round: ' + json(f))
    const text = marker('answer')
    const body = { sessionId: H.A, deckId: entry.deckId, submissionId: randomUUID(), cards: [{ cardId, version: card.version, answers: [{ id: C02.question.one, selected: [], custom: text }] }] }
    const staged = await H.h.request(R.answer, { method: R.post, body })
    assert.deepEqual({ status: staged.status, json: staged.json }, { status: R.status.ok, json: C02.accepted.staged })
    const held = (await frame()).decks?.find((d) => d.sessionId === H.A)
    assert.deepEqual(held, { ...entry, queuedCount: 1 }, 'staged and queryable')
    await new Promise((resolve) => setTimeout(resolve, SYS.quietMs))
    assert.ok(!(await inputText(H.A)).includes(text), 'not delivered to A before the close')
    assert.ok(!(await inputText(H.M)).includes(text), 'never to main')

    const closed = await H.h.request(R.deckClose, { method: R.post, body: { sessionId: H.A, deckId: entry.deckId } })
    assert.deepEqual({ status: closed.status, json: closed.json }, { status: R.status.ok, json: C02.close.closed })
    assert.ok(await until(async () => (await inputText(H.A)).includes(text), SYS.turnMs), 'A\'s Session admits its answer')
    assert.ok(await until(async () => !((await frame()).cards.find((c) => c.cardId === cardId)?.questions ?? []).some((x) => x.id === C02.question.one), SYS.turnMs), 'the answered question leaves the view')
    assert.ok(!(await inputText(H.M)).includes(text), 'main never admits it')
    assert.ok(!(await inputText(H.B)).includes(text), 'B never admits it')
    const occurrences = (await inputText(H.A)).split(text).length - 1
    assert.ok(occurrences >= 1, 'A admitted it')
    const again = await H.h.request(R.answer, { method: R.post, body })
    assert.deepEqual({ status: again.status, json: again.json }, { status: R.status.ok, json: C02.accepted.staged }, 'an identical retry answers the original result')
  })

  test('C02-SYS-2 a body naming main\'s or B\'s session for A\'s card is 409 expired and changes no round', OPTIONS, async () => {
    const cardId = await taskAsk('A', [{ id: C02.question.one, question: marker('cross') }])
    const f = await frame()
    const card = f.cards.find((c) => c.cardId === cardId)
    const decks = json(f.decks)
    for (const [label, sessionId, deckId] of [['main', H.M, f.deckId], ['B', H.B, (f.decks ?? []).find((d) => d.sessionId === H.B)?.deckId ?? C02.unknownDeck]]) {
      const body = { sessionId, deckId, submissionId: randomUUID(), cards: [{ cardId, version: card.version, answers: [{ id: C02.question.one, selected: [], custom: marker(label) }] }] }
      const out = await H.h.request(R.answer, { method: R.post, body })
      assert.deepEqual({ status: out.status, json: out.json }, { status: R.status.conflict, json: { ok: false, code: C02.code.expired } }, label)
    }
    assert.equal(json((await frame()).decks), decks, 'no round changed')
  })

  for (const [row, other] of [['another Session', 'fbtest-c02-elsewhere'], ['no Session', null]]) {
    test('C02-SYS-3 ' + row + ': a task round is refused and nothing is queued when taskSessionIdFor(task) no longer names the issuing Session though taskIdForSession(session) still names the task', OPTIONS, async () => {
      const bound = { [C02.task.A]: H.A, [C02.task.B]: H.B }
      const cardId = await taskAsk('A', [{ id: C02.question.one, question: marker('n2-q1') }, { id: C02.question.two, question: marker('n2-q2') }])
      const f = await frame()
      const card = f.cards.find((c) => c.cardId === cardId)
      const entry = (f.decks ?? []).find((d) => d.sessionId === H.A)
      assert.ok(card && entry, 'precondition: A\'s card and round: ' + json(f))
      const refusedText = marker('n2-refused')
      assert.deepEqual(await H.h.call('portStanding', { bindings: bound, sessionFor: { [C02.task.A]: other } }), { ok: true })
      try {
        const body = { sessionId: H.A, deckId: entry.deckId, submissionId: randomUUID(), cards: [{ cardId, version: card.version, answers: [{ id: C02.question.one, selected: [], custom: refusedText }] }] }
        const out = await H.h.request(R.answer, { method: R.post, body })
        assert.notEqual(out.status, R.status.ok, 'refused: ' + json(out.json))
        assert.equal(out.json?.ok, false, 'refused: ' + json(out.json))
      } finally {
        assert.deepEqual(await H.h.call('portStanding', { bindings: bound }), { ok: true })
      }
      const now = (await frame()).decks?.find((d) => d.sessionId === H.A)
      assert.equal(now?.queuedCount, entry.queuedCount, 'nothing was staged for A: ' + json(now))
      const text = marker('n2-accepted')
      const fresh = await frame()
      const body = { sessionId: H.A, deckId: entry.deckId, submissionId: randomUUID(), cards: [{ cardId, version: fresh.cards.find((c) => c.cardId === cardId).version, answers: [{ id: C02.question.one, selected: [], custom: text }] }] }
      const ok = await H.h.request(R.answer, { method: R.post, body })
      assert.deepEqual({ status: ok.status, json: ok.json }, { status: R.status.ok, json: C02.accepted.staged }, 'the question was not claimed by the refused send')
      assert.equal((await frame()).decks?.find((d) => d.sessionId === H.A)?.queuedCount, entry.queuedCount + 1, 'exactly the later answer is staged')
      const closed = await H.h.request(R.deckClose, { method: R.post, body: { sessionId: H.A, deckId: entry.deckId } })
      assert.deepEqual({ status: closed.status, json: closed.json }, { status: R.status.ok, json: C02.close.closed })
      assert.ok(await until(async () => (await inputText(H.A)).includes(text), SYS.turnMs), 'A\'s Session admits the later answer')
      assert.ok(!(await inputText(H.A)).includes(refusedText), 'A never admits the refused answer')
      assert.ok(!(await inputText(H.M)).includes(refusedText) && !(await inputText(H.M)).includes(text), 'main admits neither')
    })
  }
})
