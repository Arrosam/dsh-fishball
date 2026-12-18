/**
 * The asks area after NO-DIRECT-TO-USER, part 2 (the user, 2026-11-30, final: "Do not allow cards to
 * go directly to the user. Managed sessions' questions can only go to Fishball. Only Fishball may ask
 * the user. Delete ALL code for managed sessions asking the user directly."). Requirement R2:
 * - the Waiting-for-you feed lists only Fishball's own question cards (kind 'question'), oldest first;
 * - GET /api/fishball/asks/events frames are `{managerSessionId, cards}` (the first at once, then one per
 *   change);
 * - POST /api/fishball/asks/answer takes `{cards: [{cardId, answers}]}` (the merged send, staging 2026-11-30)
 *   or the one-card `{cardId, answers}` (the same send with one card) and passes the cards to the question
 *   service; statuses 200 ok, 404 unknown-target, 400 invalid-arguments or an unreadable body, 409 any
 *   other refusal; a body with neither field (the removed `{handle, choice, text}`) is 400 invalid-arguments;
 * - the permission card store (src/asks/index.js, store.js) is gone.
 * Written from the requirements; the modules are driven through their exports only.
 *
 * Techniques: UC (ASKQ-UC-01 the feed, ASKQ-UC-02 the routes), EP (ASKQ-EP-01 card kind and fields,
 * ASKQ-EP-02 answer bodies), BVA (ASKQ-BVA-01 cards 0 / 1 / 3 and their order), DT (ASKQ-DT-01 the
 * service's answer → status), ST (ASKQ-ST-01 a card through ask → partial answer… → withdraw → restart).
 *
 * Level: integration (the question cards over a real dsh-storage-domain table; the routes over a fake
 * Fetch registry with real Request / Response objects).
 */
import { accepted, submission } from './submission.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { CARD, CODE, FIXTURE, REMOVED, ROUTE, SUBJECT, WAIT } from './constants.mjs'
import { AdmittingManager, frames, json, request, routesFor, row, turns, worldFor } from './world.mjs'

const Q = FIXTURE.question
const ID = Object.freeze({
  uc01: 'ASKQ-UC-01', uc02: 'ASKQ-UC-02', ep01: 'ASKQ-EP-01', ep02: 'ASKQ-EP-02', bva01: 'ASKQ-BVA-01', dt01: 'ASKQ-DT-01', st01: 'ASKQ-ST-01',
})
const refused = (code) => ({ ok: false, code })

/** A stand-in question service: records each answer call and answers `result`. */
export function recordingService(result) {
  const calls = []
  return {
    calls,
    submission: (cards, parts) => submission({ managerSessionId: FIXTURE.managerSession, deckId: 'recording', cards: cards.map(({ cardId }) => ({ cardId, version: 'served' })) }, cards, parts),
    list: () => [],
    onChange: () => () => {},
    async answer(...args) { calls.push(structuredClone(args)); return result },
  }
}
/** POST the answer route with `body` (a string is sent raw). */
export async function post(routes, body) {
  const response = await routes.get(ROUTE.answer).fetch(request(ROUTE.answer, ROUTE.post, body))
  return { status: response.status, json: await response.json() }
}

export function registerAskCases() {
  // ============================================================== the removed store
  row(ID.ep01, 'store removed', 'the permission card store (src/asks/index.js, store.js) is gone', () => {
    for (const file of SUBJECT.removedStore) assert.equal(fs.existsSync(file), false, file + ' still exists')
  })

  // ============================================================== ASKQ-UC-01 / -EP-01 / -BVA-01: the feed
  row(ID.ep01, 'card fields', "a card in the feed is Fishball's own question card: kind 'question', its cardId as handle, the manager session, its pending questions, state open, and no permission field", async (t) => {
    const w = await worldFor(t)
    const cardId = await w.ask(Q.headed, Q.bare)
    const [card, ...more] = w.questions.list()
    assert.deepEqual(more, [])
    assert.equal(card.kind, CARD.kind)
    assert.equal(card.cardId, cardId)
    assert.equal(card.handle, cardId)
    assert.equal(card.sessionId, FIXTURE.managerSession)
    assert.equal(card.state, CARD.open)
    assert.deepEqual(card.questions.map((q) => q.id), [Q.headed.id, Q.bare.id])
    assert.equal(typeof card.askedAt, 'number')
    for (const field of ['approvalId', 'offerId', 'source', 'choices', 'arguments']) assert.equal(Object.hasOwn(card, field), false, 'a permission field: ' + field)
  })
  for (const count of [0, 1, 3]) {
    row(ID.bva01, `${count} card(s)`, `${count} ask_user call(s) → ${count} card(s), every one kind question, oldest first`, async (t) => {
      const w = await worldFor(t)
      const asked = []
      for (const q of [Q.headed, Q.bare, Q.third].slice(0, count)) {
        asked.push(await w.ask(q))
        // Distinct askedAt values (ms clock), so "oldest first" is observable.
        await sleep(2)
      }
      const cards = w.questions.list()
      assert.deepEqual(cards.map((c) => c.cardId), asked)
      assert.ok(cards.every((c) => c.kind === CARD.kind))
      assert.deepEqual(cards.map((c) => c.askedAt), [...cards.map((c) => c.askedAt)].sort((a, b) => a - b))
    })
  }
  row(ID.uc01, 'onChange', 'onChange is called after each ask_user and withdrawal; its disposer stops the calls', async (t) => {
    const w = await worldFor(t)
    const seen = []
    const off = w.questions.onChange(() => seen.push(w.questions.list().length))
    const cardId = await w.ask(Q.headed)
    await w.ask(Q.bare)
    await w.withdraw(cardId)
    await turns()
    assert.deepEqual(seen, [1, 2, 1])
    off()
    await w.ask(Q.third)
    await turns()
    assert.deepEqual(seen, [1, 2, 1])
  })

  // ============================================================== ASKQ-ST-01: one card's life
  row(ID.st01, 'ask → withdraw one → restart → withdraw rest', 'a 2-question card: withdrawing one leaves one pending row; after a restart the card is listed the same; withdrawing the rest removes it from the feed', async (t) => {
    const w = await worldFor(t)
    const cardId = await w.ask(Q.headed, Q.bare)
    assert.equal((await w.withdraw(cardId, [Q.headed.id]))?.ok, true)
    assert.deepEqual(w.questions.list().map((c) => c.questions.map((q) => q.id)), [[Q.bare.id]])
    await w.restart()
    assert.deepEqual(w.questions.list().map((c) => [c.cardId, c.questions.map((q) => q.id)]), [[cardId, [Q.bare.id]]])
    assert.equal((await w.withdraw(cardId))?.ok, true)
    assert.deepEqual(w.questions.list(), [])
  })

  // ============================================================== ASKQ-UC-02: the routes
  // Question card images (2026-12-10) add the third owner-only route, GET image.
  row(ID.uc02, 'registration', 'registerAskRoutes registers exactly GET events, POST answer, POST deck-close and GET image; its disposer withdraws all four and ends an open stream', async (t) => {
    const w = await worldFor(t)
    const r = await routesFor(w.questions)
    assert.deepEqual([...r.routes.keys()].sort(), [ROUTE.answer, ROUTE.deckClose, ROUTE.events, ROUTE.image].sort())
    assert.deepEqual(r.routes.get(ROUTE.events).methods, [ROUTE.get])
    assert.deepEqual(r.routes.get(ROUTE.deckClose).methods, [ROUTE.post])
    assert.deepEqual(r.routes.get(ROUTE.answer).methods, [ROUTE.post])
    assert.deepEqual(r.routes.get(ROUTE.image).methods, [ROUTE.get])
    const response = await r.routes.get(ROUTE.events).fetch(request(ROUTE.events, ROUTE.get))
    const stream = frames(response)
    await stream.next()
    await r.dispose()
    assert.equal(r.disposed(), 4)
    await assert.rejects(stream.next(WAIT.frameMs), /the SSE stream ended/, 'the stream did not end with the routes')
  })
  row(ID.uc02, 'unbuildable frame', 'GET events: a frame that cannot be built ends that stream and its subscription; the card store\'s change listener does not throw', async (t) => {
    let failing = false
    let listener
    let unsubscribed = 0
    const service = {
      deck: () => ({ deckId: 'fbtest-deck', queuedCount: 0 }),
      list() { if (failing) throw new Error('fbtest: unreadable cards'); return [] },
      onChange(fn) { listener = fn; return () => { unsubscribed += 1 } },
    }
    const r = await routesFor(service)
    t.after(() => r.dispose())
    const stream = frames(await r.routes.get(ROUTE.events).fetch(request(ROUTE.events, ROUTE.get)))
    assert.deepEqual(await stream.next(), { managerSessionId: FIXTURE.managerSession, ...service.deck(), cards: [] })
    failing = true
    assert.doesNotThrow(() => listener())
    assert.equal(unsubscribed, 1)
    await assert.rejects(stream.next(WAIT.frameMs), /the SSE stream ended/, 'the stream did not end')
  })
  row(ID.uc02, 'events', 'GET events: an SSE stream; the first frame is {managerSessionId, cards} at once; each ask_user or withdrawal adds one frame with only question cards', async (t) => {
    const w = await worldFor(t)
    const r = await routesFor(w.questions)
    t.after(() => r.dispose())
    const response = await r.routes.get(ROUTE.events).fetch(request(ROUTE.events, ROUTE.get))
    assert.equal(response.status, ROUTE.status.ok)
    assert.match(response.headers.get(ROUTE.contentType) ?? '', new RegExp(ROUTE.sse))
    const stream = frames(response)
    t.after(() => stream.cancel())
    assert.deepEqual(await stream.next(), { managerSessionId: FIXTURE.managerSession, ...w.questions.deck(), cards: [] })
    const cardId = await w.ask(Q.headed)
    const frame = await stream.next()
    // C02: the frame also carries `decks`, one entry per current issuer with an open listed question or staged answers;
    // here only main's own round (no taskId), mirroring the frame's main deckId with nothing staged.
    assert.deepEqual(Object.keys(frame).sort(), ['cards', 'deckId', 'decks', 'managerSessionId', 'queuedCount'])
    assert.deepEqual(frame.decks, [{ sessionId: FIXTURE.managerSession, deckId: frame.deckId, queuedCount: 0 }])
    assert.deepEqual(frame.cards.map((c) => [c.kind, c.cardId]), [[CARD.kind, cardId]])
    await w.withdraw(cardId)
    assert.deepEqual((await stream.next()).cards, [])
  })

  // ============================================================== ASKQ-EP-02: answer bodies
  // Every body that is not {cardId, answers} is refused 400 invalid-arguments and never reaches a card.
  for (const [label, body] of [
    ['the removed {handle, choice, text}', { [REMOVED.handleField]: 'fbtest-handle', choice: REMOVED.choices[1], text: FIXTURE.text }],
    ['{answers} without cardId', { answers: [] }],
    ['{cards: []}', { cards: [] }],
    ['unreadable JSON', FIXTURE.unreadableBody],
  ]) {
    row(ID.ep02, label, `POST answer ${label} → 400 {ok: false, code: ${CODE.invalidArguments}}; an open card stays pending`, async (t) => {
      const w = await worldFor(t)
      const cardId = await w.ask(Q.headed)
      const r = await routesFor(w.questions)
      t.after(() => r.dispose())
      const reply = await post(r.routes, body)
      assert.deepEqual(reply, { status: ROUTE.status.badRequest, json: refused(CODE.invalidArguments) })
      assert.deepEqual(w.questions.list().map((c) => c.cardId), [cardId])
    })
  }
  row(ID.ep02, 'unknown cardId', `POST answer {cardId never filed, answers} → 404 {ok: false, code: ${CODE.unknownTarget}}`, async (t) => {
    const w = await worldFor(t)
    const r = await routesFor(w.questions)
    t.after(() => r.dispose())
    const reply = await post(r.routes, w.submission([{ cardId: FIXTURE.unknownCard, answers: [{ id: Q.bare.id, selected: [] }] }]))
    assert.deepEqual(reply, { status: ROUTE.status.notFound, json: refused(CODE.unknownTarget) })
  })
  row(ID.ep02, 'one-card body', 'one versioned submission reaches the service without attachments or legacy fields', async () => {
    const service = recordingService({ ok: true })
    const r = await routesFor(service)
    const answers = [{ id: Q.bare.id, selected: [], custom: FIXTURE.text }]
    const body = service.submission([{ cardId: FIXTURE.unknownCard, answers }])
    const reply = await post(r.routes, body)
    await r.dispose()
    assert.equal(reply.status, ROUTE.status.ok)
    assert.deepEqual(service.calls, [[body]])
  })
  row(ID.ep02, 'merged body', 'POST answer {cards: [two cards]}: the question service gets ONE send of exactly those cards, in order, and no attachments in the submission', async () => {
    const service = recordingService({ ok: true })
    const r = await routesFor(service)
    const cards = [{ cardId: FIXTURE.unknownCard, answers: [{ id: Q.bare.id, selected: [] }] }, { cardId: FIXTURE.otherCard, answers: [{ id: Q.headed.id, selected: ['Stable'] }] }]
    const body = service.submission(cards)
    const reply = await post(r.routes, body)
    await r.dispose()
    assert.equal(reply.status, ROUTE.status.ok)
    assert.deepEqual(service.calls, [[body]])
  })
  row(ID.uc02, 'offline submission', 'a text answer survives restart without a manager and is recoverable exactly once', async (t) => {
    const w = await worldFor(t)
    const cardId = await w.ask(Q.bare)
    const r = await routesFor(w.questions)
    t.after(() => r.dispose())
    const answers = [{ id: Q.bare.id, selected: [], custom: FIXTURE.text }]
    const body = w.submission([{ cardId, answers }])
    assert.deepEqual(await post(r.routes, body), { status: ROUTE.status.ok, json: accepted })
    assert.deepEqual(w.questions.list(), [])
    const manager = new AdmittingManager()
    await w.restart(manager)
    const message = w.take()
    assert.ok(message.content.some(({ text }) => text?.endsWith(json({ cards: [{ cardId, answers }] }))))
    await manager.admit(message)
    assert.deepEqual(await w.questions.answer(body), accepted)
    assert.equal(w.queue.take(), null)
    assert.deepEqual(w.questions.list(), [])
  })

  // ============================================================== ASKQ-DT-01: the service's answer → the route's status
  for (const [label, result, status] of [
    ['ok', { ok: true }, ROUTE.status.ok],
    [CODE.expired, refused(CODE.expired), ROUTE.status.conflict],
    ['operation-failed', refused('operation-failed'), ROUTE.status.conflict],
  ]) {
    row(ID.dt01, label, `the question service answers ${json(result)} → HTTP ${status} with that body`, async () => {
      const service = recordingService(result)
      const r = await routesFor(service)
      const reply = await post(r.routes, { cards: [{ cardId: FIXTURE.unknownCard, answers: [] }] })
      await r.dispose()
      assert.deepEqual(reply, { status, json: result })
    })
  }
}
