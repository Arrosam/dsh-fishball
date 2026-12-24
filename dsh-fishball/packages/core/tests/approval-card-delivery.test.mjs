/**
 * Approval cards when a DSH is slow, silent or refuses (SPEC-3 C2, C3), and the safety conditions no other file covers (C5): black box
 * over a booted core with fake target DSHs (./support/approval-cards.mjs, ./support/live-requests.mjs). Written from the contract alone.
 *
 * Techniques: ST AC-HANG-ST (a DSH hangs → others go on → the limit), BVA (an answer just inside the limit), DT AC-AFTER-DT (what core
 * learns during the read x decision), DT AC-UNUSABLE-DT (assessed low yet full access, or a mask that carries text), DT AC-UNTOLD-DT (how a
 * rejection fails x whose request), ST AC-ENDED-ROUND (over with no word to core → refused → skipped), ST AC-UNTOLD-ST (over as it fails; restarted while it was being sent).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { sleep, until } from 'fishball-test-helpers/wait'
import { frame, inputText, waitAdmitted, waitIdle } from './c06/fixture.mjs'
import { CARD, allowed, picked, rejected, upgradeNotices } from './asks/approval-port.mjs'
import { HARNESS, json, nameOf, settlementEvent, waitTools } from './project/ps1-worker/fixture.mjs'
import { lanesWorld } from './project/ps1-worker/lanes.mjs'
import { argsOf, file, fileRaw, listed, notFiled, passes, post, prompt, raise, refuses, reject, send, switchedOff, unavailable } from './support/approval-cards.mjs'
import { ASSESSED } from './support/live-requests.mjs'

const D = K1.APPROVAL_DECISION
const { low: LOW } = K1.RISK
const TIMED = Object.freeze({ timeout: 300_000 })
const WHY = 'FBTEST use the staging host'
/** The limit of the live read for a send (C2), an answer well inside it, and the slack of a busy machine. */
const READ = Object.freeze({ limitMs: 8_000, insideMs: 5_500, slackMs: 6_000 })
const HELD = Object.freeze({ close: false })
const ORDINARY = Object.freeze({ id: 'fbtest-q', question: 'FBTEST Which way?', options: Object.freeze([{ label: 'Left' }, { label: 'Right' }]) })

let w
let main
let A
let B
before(async () => {
  w = await lanesWorld('approval_delivery')
  main = { sessionId: w.main }
  A = await w.led('A')
  B = await w.led('B')
  for (const task of [A, B]) await waitTools(w.h, task.sessionId, [nameOf(w.x, K1.TOOL.approvalAnswer)], 'its answer tool')
})
after(() => w?.stop())

/** A request of a fresh worker of `asker`, recorded for it. */
async function raisedFor(asker, options) {
  const worker = await w.worker(asker.taskId ?? null)
  return { ...await raise(w, worker.sessionId, asker.taskId ? w.on.task(asker.sessionId) : w.on.main, options), worker }
}
const promptOf = async (options) => prompt(w, (await w.worker(null)).sessionId, options)
/** An ordinary question of `asker`. */
async function ordinary(asker = main) {
  const out = await fileRaw(w, asker, { questions: [ORDINARY] })
  assert.equal(typeof out.value?.cardId, 'string', 'harness: ' + json(out))
  return out.value.cardId
}
const left = { id: ORDINARY.id, selected: ['Left'] }
/** Runs `work` while the lists of `live` wait after they were read; `release()` lets them answer. */
async function listsHeld(live, work) {
  const gate = Promise.withResolvers()
  live.listGate = gate.promise
  const release = () => { live.listGate = null; gate.resolve() }
  try { return await work(release) } finally { release() }
}
/** Starts sending `answer`; resolves once core reads the request, with `{out, done(), ms()}`. */
async function sending(asker, cardId, answer, live = w.fake.live) {
  const before = live.listing
  const started = Date.now()
  let ms
  const out = post(w, asker, cardId, answer, HELD).then(({ json: body }) => { ms = Date.now() - started; return body })
  assert.ok(await until(() => live.listing > before, HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: the request is being read')
  return { out, done: () => ms !== undefined, ms: () => ms }
}

// ================================================================================== a DSH that does not answer (C2)
test('AC-HANG-ST one DSH hangs while its card is sent: an ordinary answer, a new question and an allow of another DSH\'s card all go through first; the send then ends as request-unreadable at the limit, its card still open', TIMED, async () => {
  const y = await w.target('y')
  const { sessionId } = await w.worker(null)
  y.fake.box.workers.add(sessionId)
  const healthy = await file(w, main, await raise(w, sessionId, w.on.main, { fake: y.fake }))
  const hung = await file(w, main, await raisedFor(main))
  const question = await ordinary()
  await listsHeld(w.fake.live, async () => {
    const sent = await sending(main, hung, allowed())
    const others = await Promise.all([post(w, main, question, left, HELD), post(w, main, healthy, allowed(), HELD), ordinary()])
    assert.deepEqual(others.slice(0, 2).map(({ json: body }) => body.ok), [true, true], json(others))
    assert.equal(sent.done(), false, 'the others waited for the DSH that hangs')
    const out = await sent.out
    assert.deepEqual([out.ok, out.code, out.reason], [false, CARD.refusal.expired, CARD.gone.unreadable], json(out))
    assert.ok(sent.ms() < READ.limitMs + READ.slackMs, 'after ' + sent.ms() + ' ms')
  })
  assert.ok(await listed(w, hung), 'still open')
  assert.equal((await send(w, main, hung, allowed()))?.ok, true, 'and answered once its DSH is back')
  await w.remove(y.view)
})
test('AC-HANG-ST a DSH that answers inside the limit is waited for: the allow is taken', TIMED, async () => {
  const cardId = await file(w, main, await raisedFor(main))
  await listsHeld(w.fake.live, async (release) => {
    const sent = await sending(main, cardId, allowed())
    await sleep(READ.insideMs)
    assert.equal(sent.done(), false, 'not given up')
    release()
    assert.equal((await sent.out).ok, true)
  })
})

// ================================================================================== what core learns while it reads (C2, C5, DT)
const LEARNT = Object.freeze([
  ['settled', () => main, CARD.gone.ended, (r) => w.fake.enqueue(settlementEvent(w.fake, { worker: r.sessionId, approvalId: r.requestId }))],
  ['offered anew', () => main, CARD.gone.changed, (r) => raise(w, r.sessionId, undefined, { approvalId: r.requestId, revision: 2 })],
  ['given to another task', () => A, CARD.gone.moved, async (r) => { await w.detach(r.worker); await w.bind(B.taskId, r.sessionId) }],
])
for (const [label, asker, reason, happen] of LEARNT) test('AC-AFTER-DT the request is ' + label + ' after the DSH read it as live → allow and reject are refused as ' + reason + ', nothing sent', TIMED, async () => {
  for (const answer of [allowed(), rejected(WHY)]) {
    const request = await raisedFor(asker())
    const cardId = await file(w, asker(), request)
    const answers = w.fake.callsOf(K1.TOOL.approvalAnswer).length
    await listsHeld(w.fake.live, async (release) => {
      const sent = await sending(asker(), cardId, answer)
      await happen(request)
      await unavailable(w, cardId, reason, label)
      release()
      const out = await sent.out
      assert.deepEqual([out.ok, out.code, out.reason], [false, CARD.refusal.expired, reason], json(out))
    })
    assert.equal(w.fake.callsOf(K1.TOOL.approvalAnswer).length, answers)
  }
})

// ================================================================================== an assessment core does not believe (C5, DT)
const FULL = 'danger-full-access'
const sandboxed = (mode) => ({ arguments: JSON.stringify({ command: 'ls -la src', sandbox_permissions: mode }), argumentsStatus: K1.ARGUMENTS_STATUS.complete })
const TEXT_IN_MASK = Object.freeze({ ...ASSESSED.low, fields: [{ name: 'command', parts: [{ text: 'ls ' }, { mark: 'masked', text: 'src' }] }] })
/** [row, the request's options, whether it may be used] */
const BELIEVED = Object.freeze([
  ['the session runs with full access', { marks: { sandboxMode: FULL } }, false], ['DSH\'s reason asks for it', { marks: { reason: 'escalate sandbox to ' + FULL + ': fbtest needs it' } }, false],
  ['the call asks for it', { marks: sandboxed(FULL) }, false], ['a masked part carries text', { assessment: TEXT_IN_MASK }, false],
  ['workspace-write everywhere', { marks: { sandboxMode: 'workspace-write', reason: 'escalate sandbox to workspace-write: not ' + FULL, ...sandboxed('workspace-write') } }, true],
  ['the command only mentions it', { marks: { reason: 'fbtest: what does ' + FULL + ' mean', arguments: JSON.stringify({ command: 'grep sandbox_permissions=' + FULL + ' notes.txt' }), argumentsStatus: K1.ARGUMENTS_STATUS.complete } }, true],
])
for (const [label, options, usable] of BELIEVED) test('AC-UNUSABLE-DT assessed low, ' + label + ' → ' + (usable ? 'allowed and granted as low' : 'no card, no allow, no grant, on or off'), TIMED, async () => {
  const low = { assessment: ASSESSED.low, ...options }
  const request = await raisedFor(main, low)
  if (usable) {
    await passes(w, main, request, argsOf(request, D.allow), argsOf(request, D.allow, LOW), 'allow')
    const other = await raisedFor(main, low)
    return passes(w, main, other, argsOf(other, D.grant), argsOf(other, D.grant, LOW), 'grant')
  }
  await notFiled(w, main, request, label)
  const never = async (note) => { for (const decision of [D.allow, D.grant]) await refuses(w, main, request, argsOf(request, decision, LOW), undefined, note + ', ' + decision) }
  await never('on')
  await switchedOff(w, () => never('off'))
})
test('AC-UNUSABLE-DT a prompt: a masked part that carries text → no card and no allow; its id named with another session → no allow, on or off', TIMED, async () => {
  const masked = await promptOf({ assessment: TEXT_IN_MASK })
  await notFiled(w, main, masked, 'text in the mask')
  const shown = await promptOf({ assessment: ASSESSED.low })
  const elsewhere = { ...shown, sessionId: (await w.worker(null)).sessionId }
  const never = async (note) => { for (const request of [masked, elsewhere]) await refuses(w, main, request, argsOf(request, D.allow, LOW), undefined, note) }
  await never('on')
  await switchedOff(w, () => never('off'))
  await passes(w, main, shown, argsOf(shown, D.allow), argsOf(shown, D.allow, LOW), 'its own session')
})

// ================================================================================== a rejection the DSH did not get (C3, C5)
const undelivered = async (request) => (await frame(w.h)).cards.filter(({ approval }) => approval?.requestId === request.requestId && approval.unavailable === CARD.undelivered)
/** Waits for the one card that says the rejection of `request` did not arrive. */
async function untoldCard(request, note) {
  let cards = []
  assert.ok(await until(async () => (cards = await undelivered(request)).length > 0, HARNESS.budget.routeMs, HARNESS.budget.pollMs), note + ': shown as ' + CARD.undelivered)
  assert.equal(cards.length, 1, note)
  return cards[0]
}
const gone = (request, note) => until(async () => (await undelivered(request)).length === 0, HARNESS.budget.routeMs, HARNESS.budget.pollMs).then((ok) => assert.ok(ok, note + ': the card goes'))
/** No allow or grant of `request` passes, on or off. */
async function staysRejected(asker, request, note) {
  const never = async (when) => { for (const decision of request.offerId ? [D.allow, D.grant] : [D.allow]) await refuses(w, asker, request, argsOf(request, decision, LOW), undefined, [note, when, decision].join(', ')) }
  await never('on')
  await switchedOff(w, () => never('off'))
}
/** Lets the next answer of a request fail at the fake. */
const FAILS = Object.freeze({
  refused: () => { w.fake.live.refuse = K1.REFUSAL.operationFailed },
  unanswered: () => { w.fake.live.onAnswer = () => { w.fake.live.onAnswer = null; throw new Error('fbtest: it does not arrive') } },
})
const WHOSE = Object.freeze({ 'an offer, main': [() => main, () => raisedFor(main, { assessment: ASSESSED.low })], 'an offer, a task': [() => A, () => raisedFor(A, { assessment: ASSESSED.low })], 'a prompt, main': [() => main, () => promptOf({ assessment: ASSESSED.low })] })
for (const [whose, [asker, request$]] of Object.entries(WHOSE)) for (const [how, fail] of Object.entries(FAILS)) test('AC-UNTOLD-DT ' + whose + ', ' + how + ': the rejection\'s text reaches the issuer, its card is back with the same approval as ' + CARD.undelivered + ' and takes only a skip; the request stays rejected; ' + (how === 'refused' ? 'skipped' : 'over at the DSH') + ' → it goes', TIMED, async () => {
  const me = asker()
  const request = await request$()
  const cardId = await file(w, me, request)
  const { approval } = await listed(w, cardId)
  fail()
  assert.equal((await reject(w, me, cardId, WHY)).length, 1, 'tried once')
  await waitAdmitted(w.h, me.sessionId, cardId, 'the reject')
  await waitIdle(w.h, me.sessionId, 'the reject')
  const card = await untoldCard(request, how)
  assert.deepEqual([card.sessionId, card.taskId, card.approval], [me.sessionId, me.taskId, { ...approval, unavailable: CARD.undelivered }])
  for (const answer of [allowed(), rejected(WHY), picked([], WHY)]) assert.equal((await send(w, me, card.cardId, answer))?.ok, false, json(answer))
  await staysRejected(me, request, how)
  await notFiled(w, me, request, 'still rejected')
  if (how === 'refused') assert.equal((await send(w, me, card.cardId, picked([])))?.ok, true, 'skipped')
  else if (request.offerId) w.fake.enqueue(settlementEvent(w.fake, { worker: request.sessionId, approvalId: request.requestId }))
  else return assert.equal((await send(w, me, card.cardId, picked([])))?.ok, true, 'a prompt ends without an event: skipped')
  await gone(request, how)
})
test('AC-UNTOLD-ST the request ends as its rejection arrives and is refused → no such card', TIMED, async () => {
  for (const request of [await raisedFor(main), await promptOf()]) {
    const cardId = await file(w, main, request)
    w.fake.live.onAnswer = () => { w.fake.live.onAnswer = null; w.fake.live.end(request.requestId); w.fake.live.refuse = K1.REFUSAL.expired }
    assert.equal((await reject(w, main, cardId, WHY)).length, 1)
    await sleep(HARNESS.budget.settleMs)
    assert.deepEqual(await undelivered(request), [], request.ref)
  }
})
test('AC-UNTOLD-ST a rejection still held in an open round, and refused by the DSH, counts at once: no allow or grant, on or off, also with another session id', TIMED, async () => {
  const question = await ordinary()
  const request = await raisedFor(main, { assessment: ASSESSED.low })
  const row = structuredClone(w.fake.live.rows.get(request.requestId))
  const cardId = await file(w, main, request)
  FAILS.refused()
  const { json: out } = await post(w, main, cardId, rejected(WHY), HELD)
  assert.deepEqual([out.ok, out.closed], [true, false], 'harness: held: ' + json(out))
  assert.equal((await inputText(w.h, w.main)).includes(cardId), false, 'harness: main has not got it')
  await staysRejected(main, request, 'held')
  const { sessionId } = await w.worker(null)
  w.fake.live.rows.set(request.requestId, { ...row, sessionId })
  await staysRejected(main, { ...request, sessionId }, 'another session id')
  await send(w, main, question, left)
})

const openCards = async ({ sessionId }) => (await frame(w.h)).cards.filter((card) => card.sessionId === sessionId)
/** The owner skips every card `asker` still has open: any of them, of whatever earlier row, would hold its next round. */
async function clearDeck(asker) {
  for (const { cardId, questions } of await openCards(asker)) {
    const out = await send(w, asker, cardId, { id: questions[0].id, selected: [] })
    assert.equal(out?.ok, true, 'harness: skipped: ' + json(out))
  }
  assert.ok(await until(async () => (await openCards(asker)).length === 0, HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: an empty deck: ' + json(await openCards(asker)))
  await waitIdle(w.h, asker.sessionId, 'the skips')
}
/** The messages `asker`'s Session has taken in, as text. */
const inputsOf = async ({ sessionId }) => (await w.h.call('logEvents', { sessionId })).filter(({ type }) => type === 'user/message').map(json)
/** One send refused because the request is over. */
async function refusedAsEnded(asker, cardId, answer, note) {
  const { json: out } = await post(w, asker, cardId, answer, HELD)
  assert.deepEqual([out.ok, out.code, out.reason], [false, CARD.refusal.expired, CARD.gone.ended], note + ': ' + json(out))
}
for (const [who, asker] of [['main', () => main], ['a task', () => A]]) test('AC-ENDED-ROUND ' + who + ': the request is gone from its DSH\'s list and core heard no end → allow and reject are refused as request-ended, the card says so and holds the round; its skip sends the answer held in it, once', TIMED, async () => {
  const me = asker()
  await clearDeck(me)
  const question = await ordinary(me)
  const request = await raisedFor(me)
  const cardId = await file(w, me, request)
  const { json: out } = await post(w, me, question, left, HELD)
  assert.deepEqual([out.ok, out.closed], [true, false], 'held by the approval card: ' + json(out))
  w.fake.live.end(request.requestId)
  for (const answer of [allowed(), rejected(WHY)]) {
    await refusedAsEnded(me, cardId, answer, json(answer.selected))
    await unavailable(w, cardId, CARD.gone.ended, json(answer.selected))
  }
  assert.deepEqual((await openCards(me)).map(({ cardId: id }) => id), [cardId], 'held by that card alone')
  await sleep(HARNESS.budget.settleMs)
  assert.equal((await inputText(w.h, me.sessionId)).includes(question), false, 'nothing is sent yet')
  const { json: skipped } = await post(w, me, cardId, picked([]), HELD)
  assert.deepEqual([skipped.ok, skipped.closed], [true, true], 'the skip ends the round: ' + json(skipped))
  await waitAdmitted(w.h, me.sessionId, question, 'the round')
  await waitIdle(w.h, me.sessionId, 'the round')
  await sleep(HARNESS.budget.settleMs)
  assert.equal((await inputsOf(me)).filter((text) => text.includes(question)).length, 1, 'sent once')
  assert.deepEqual(w.fake.callsOf(K1.TOOL.approvalAnswer).filter(({ args }) => args.approvalId === request.requestId), [], 'the DSH was told nothing')
})
for (const [who, asker] of [['main', () => main], ['a task', () => A]]) test('AC-UNTOLD-ROUND ' + who + ': the DSH refuses the rejection of A, its undelivered card holds the round, B is answered in it → nothing is sent until core learns A\'s request is over and that card goes; then both answers go to the issuer once, with no send of the owner\'s', TIMED, async () => {
  const me = asker()
  await clearDeck(me)
  const question = await ordinary(me)
  const request = await raisedFor(me)
  const cardId = await file(w, me, request)
  FAILS.refused()
  assert.equal((await post(w, me, cardId, rejected(WHY), HELD)).json.ok, true)
  const untold = await untoldCard(request, 'refused')
  const { json: out } = await post(w, me, question, left, HELD)
  assert.deepEqual([out.ok, out.closed], [true, false], 'held by the undelivered card: ' + json(out))
  assert.deepEqual((await openCards(me)).map(({ cardId: id }) => id), [untold.cardId], 'by that card alone')
  await sleep(HARNESS.budget.settleMs)
  const before = await inputText(w.h, me.sessionId)
  assert.deepEqual([before.includes(cardId), before.includes(question)], [false, false], 'nothing is sent yet')
  w.fake.enqueue(settlementEvent(w.fake, { worker: request.sessionId, approvalId: request.requestId }))
  await gone(request, 'over')
  for (const id of [cardId, question]) await waitAdmitted(w.h, me.sessionId, id, 'the round')
  await waitIdle(w.h, me.sessionId, 'the round')
  await sleep(HARNESS.budget.settleMs)
  const inputs = await inputsOf(me)
  for (const id of [cardId, question]) assert.equal(inputs.filter((text) => text.includes(id)).length, 1, 'sent once')
  assert.ok(inputs.some((text) => text.includes(WHY)), 'with the rejection\'s text')
  assert.equal(w.fake.callsOf(K1.TOOL.approvalAnswer).filter(({ args }) => args.approvalId === request.requestId).length, 1, 'the DSH was told once')
})

// Last: it restarts core.
test('AC-UNTOLD-ST restarted: the card stays, one skipped does not come back, one appears for a rejection core was still sending when it stopped, and a card found ended at a send (an offer, a prompt) is still so', TIMED, async () => {
  const ended = []
  for (const request of [await raisedFor(main), await promptOf()]) {
    const card = await file(w, main, request)
    w.fake.live.end(request.requestId)
    await refusedAsEnded(main, card, allowed(), request.ref)
    ended.push(card)
  }
  const [told, skipped, sendingOne] = [await raisedFor(main), await raisedFor(main), await raisedFor(main, { assessment: ASSESSED.low })]
  for (const request of [told, skipped]) {
    const cardId = await file(w, main, request)
    FAILS.refused()
    await reject(w, main, cardId, WHY)
    await untoldCard(request, 'refused')
  }
  assert.equal((await send(w, main, (await undelivered(skipped))[0].cardId, picked([])))?.ok, true)
  const cardId = await file(w, main, sendingOne)
  const arrived = Promise.withResolvers()
  w.fake.live.onAnswer = () => { arrived.resolve(); return new Promise(() => {}) }
  void post(w, main, cardId, rejected(WHY), HELD).catch(() => {})
  await arrived.promise
  await w.restart(() => { w.fake.live.onAnswer = null })
  for (const request of [told, sendingOne]) await untoldCard(request, 'restarted')
  assert.deepEqual(await undelivered(skipped), [], 'skipped')
  for (const card of ended) {
    await unavailable(w, card, CARD.gone.ended, 'restarted')
    for (const answer of [allowed(), rejected(WHY)]) await refusedAsEnded(main, card, answer, 'restarted')
  }
  await staysRejected(main, sendingOne, 'restarted')
  // C4: this home was never an earlier build's.
  assert.deepEqual(upgradeNotices((await frame(w.h)).cards), [])
})
