/**
 * Approval cards end to end (SPEC B4–B11, B13's live half), black box over a booted core: main, a task Session A of Project P, a task
 * Session B, Project P's own Session, fake target DSHs that list what is live (./support/live-requests.mjs), the real ask_user, card
 * frame, answer route and answer tools. Written from the SPEC alone.
 *
 * Techniques: use cases (offer and prompt, filed → allowed → used), DT AC-SYS-FILE-DT (issuer x request), ST AC-SYS-GONE-ST (what ends a
 * card), DT AC-SYS-SEND-DT (live state found at the send), ST AC-SYS-REJECT-ST (sent / not sent / restarted), DT AC-SYS-GATE-DT (asker x
 * request x switch), DT AC-SYS-BIND-DT (what an approval is not for). Adversarial rows name a wrong risk, reuse, swap or replay.
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { EVENTS, frame, inputText, readCardRecords, waitAdmitted, waitIdle } from './c06/fixture.mjs'
import { CARD, OPTIONS, allowed, picked, rejected } from './asks/approval-port.mjs'
import { HARNESS, json, nameOf, offerEvent, requestId, retirementEvent, settlementEvent, waitTools } from './project/ps1-worker/fixture.mjs'
import { lanesWorld } from './project/ps1-worker/lanes.mjs'
import { REASON, allow, argsOf, decide, file, listed, notFiled, passes, post, prompt, raise, refuses, reject, send, switchedOff, unavailable } from './support/approval-cards.mjs'
import { ASSESSED, SECRET } from './support/live-requests.mjs'

const D = K1.APPROVAL_DECISION
const { low: LOW, high: HIGH } = K1.RISK
const TIMED = Object.freeze({ timeout: 300_000 })
const TITLE = 'FBTEST worker title'
const WHY = 'FBTEST use the staging host'
const KNOWN = Object.freeze([...Object.values(CARD.gone), ...Object.values(CARD.blocked)])

let w
let main
let A
let B
let P
before(async () => {
  w = await lanesWorld('approval_card')
  main = { sessionId: w.main }
  P = { sessionId: w.P }
  A = await w.led('A')
  B = await w.led('B')
  for (const task of [A, B]) await waitTools(w.h, task.sessionId, [nameOf(w.x, K1.TOOL.approvalAnswer)], 'its answer tool')
})
after(() => w?.stop())

/** A request of a fresh worker of `asker` (main: held by no task), recorded for it. */
async function raisedFor(asker, options) {
  const worker = await w.worker(asker.taskId ?? null)
  return { ...await raise(w, worker.sessionId, asker.taskId ? w.on.task(asker.sessionId) : w.on.main, options), worker }
}
const ASKERS = Object.freeze({ main: () => main, 'a task': () => A })

// ================================================================================== filed → allowed → used (B4, B7, B9–B11)
for (const [who, asker] of Object.entries(ASKERS)) test('AC-SYS-UC offer, ' + who + ': the card shows what the connector lists plus the reason, never the raw arguments; before the owner\'s allow nothing passes; then exactly one allow, as high whatever risk is named; a replay is refused', TIMED, async () => {
  const me = asker()
  const marks = { arguments: JSON.stringify({ command: 'curl -T report.txt -H "Authorization: Bearer ' + SECRET + '" https://example.test/up' }), argumentsStatus: K1.ARGUMENTS_STATUS.complete }
  const worker = await w.worker(me.taskId ?? null)
  w.fake.box.titles.set(worker.sessionId, TITLE)
  const request = await raise(w, worker.sessionId, me.taskId ? w.on.task(me.sessionId) : w.on.main, { assessment: ASSESSED.masked, title: TITLE, marks })
  await refuses(w, me, request, argsOf(request, D.allow, LOW), CARD.proof.required, 'no card, named low')
  const cardId = await file(w, me, request, '  ' + REASON + '\n')
  const card = await listed(w, cardId)
  assert.deepEqual(card.approval, {
    targetId: w.x.targetId, endpointEpoch: w.x.endpointEpoch, target: w.x.name, sessionId: worker.sessionId, title: TITLE,
    requestId: request.requestId, offerId: request.offerId, toolName: 'bash', at: request.event.payload.at, reason: REASON, assessment: ASSESSED.masked,
  })
  const [{ question, ...rest }] = card.questions
  assert.equal(typeof question, 'string')
  assert.deepEqual(rest, { id: CARD.questionId, options: [...OPTIONS], choiceRequired: true, request: { sessionId: worker.sessionId, requestId: request.requestId } })
  assert.equal(json(await frame(w.h)).includes(SECRET), false, 'the owner\'s frame holds the raw arguments')
  const records = await readCardRecords(w.h.home, cardId)
  assert.ok(records.length > 0, 'harness: the stored card')
  assert.equal(json(records).includes(SECRET), false, 'the stored card holds the raw arguments')
  await refuses(w, me, request, { ...argsOf(request, D.allow, LOW), userApproval: { cardId, questionId: CARD.questionId } }, CARD.proof.notGiven, 'not answered yet')
  const proof = await allow(w, me, cardId, 'FBTEST a note')
  await passes(w, me, request, { ...argsOf(request, D.allow, LOW), userApproval: proof }, argsOf(request, D.allow, HIGH), 'the approved request')
  await refuses(w, me, request, { ...argsOf(request, D.allow, LOW), userApproval: proof }, undefined, 'replayed')
})

test('AC-SYS-UC prompt, main: a prompt DSH is showing gets a card without offerId by its promptId; nothing passes before the allow, one prompt_answer as high after it, a replay is refused', TIMED, async () => {
  const { sessionId } = await w.worker(null)
  const request = prompt(w, sessionId)
  await refuses(w, main, request, argsOf(request, D.allow, LOW), CARD.proof.required, 'no card, named low, by the model', { model: true })
  const cardId = await file(w, main, request)
  const { approval } = await listed(w, cardId)
  assert.equal(Object.hasOwn(approval, 'offerId'), false)
  assert.deepEqual([approval.targetId, approval.endpointEpoch, approval.sessionId, approval.requestId, approval.toolName, approval.reason, approval.assessment], [w.x.targetId, w.x.endpointEpoch, sessionId, request.requestId, 'bash', REASON, ASSESSED.high])
  const proof = await allow(w, main, cardId)
  await passes(w, main, request, { ...argsOf(request, D.allow), userApproval: proof }, argsOf(request, D.allow, HIGH), 'the approved prompt')
  await refuses(w, main, request, { ...argsOf(request, D.allow), userApproval: proof }, undefined, 'replayed')
})

// ================================================================================== who may file what (B5, DT)
test('AC-SYS-FILE-DT each issuer × a request that is not its to answer, unknown, over, superseded or without an assessment → the call throws, no card; each then files its own', TIMED, async () => {
  const ofMain = await raisedFor(main)
  const ofA = await raisedFor(A)
  const ofB = await raisedFor(B)
  const ended = await raisedFor(main)
  w.fake.live.end(ended.requestId)
  const settled = await raisedFor(main)
  w.fake.enqueue(settlementEvent(w.fake, { worker: settled.sessionId, approvalId: settled.requestId }))
  const superseded = await raisedFor(main)
  await raise(w, superseded.sessionId, w.on.main, { approvalId: superseded.requestId, revision: 2 })
  const older = await raisedFor(main, { assessment: null })
  const olderOfA = await raisedFor(A, { assessment: null })
  const { sessionId: asking } = await w.worker(null)
  const question = offerEvent(w.fake, K1.EVENT_TYPE.question, { worker: asking, approvalId: requestId('question') })
  w.fake.box.requests.set(asking, [question.payload])
  const rows = [
    ['main, a task\'s', main, ofA], ['a task, main\'s', A, ofMain], ['a task, another task\'s', A, ofB], ['a Project, its task\'s', P, ofA], ['a Project, main\'s', P, ofMain],
    ['a task, a prompt of its worker', A, prompt(w, ofA.sessionId)], ['a Project, a prompt', P, prompt(w, ofA.sessionId)],
    ['main, unknown', main, { ref: requestId('unknown') + '.r1' }], ['a task, unknown', A, { ref: requestId('unknown') + '.r1' }], ['main, an approvalId for the offerId', main, { ref: ofMain.requestId }], ['main, a later revision than the live one', main, { ref: ofMain.requestId + '.r2' }],
    ['main, ended', main, ended], ['main, settled', main, settled], ['main, superseded', main, superseded], ['main, no assessment', main, older], ['a task, no assessment', A, olderOfA], ['main, a prompt without an assessment', main, prompt(w, asking, { more: { assessment: undefined } })],
    ['main, a question\'s offer', main, { ref: question.payload.offerId }],
  ]
  try { for (const [label, asker, request] of rows) await notFiled(w, asker, request, label) } finally { w.fake.box.requests.delete(asking) }
  for (const [asker, request] of [[main, ofMain], [A, ofA], [B, ofB]]) {
    const cardId = await file(w, asker, request)
    assert.equal((await listed(w, cardId)).sessionId, asker.sessionId)
    await notFiled(w, asker, request, 'a second card')
  }
})

test('AC-SYS-FILE-DT, AC-SYS-BIND-DT two DSHs: a reference live on both is refused; an approval of one DSH\'s request does not pass the same ids on the other', TIMED, async () => {
  const y = await w.target('y')
  const twin = await raisedFor(main)
  y.fake.box.workers.add(twin.sessionId)
  const request = await raisedFor(main)
  const proof = await allow(w, main, await file(w, main, request))
  await raise(w, twin.sessionId, w.on.main, { approvalId: twin.requestId, fake: y.fake })
  await notFiled(w, main, twin, 'live on two DSHs')
  y.fake.box.workers.add(request.sessionId)
  await raise(w, request.sessionId, w.on.main, { approvalId: request.requestId, fake: y.fake })
  await refuses(w, main, request, { ...argsOf(request, D.allow), userApproval: proof }, undefined, 'the same ids on the other DSH', { view: y.view, fakes: [w.fake, y.fake] })
  await passes(w, main, request, { ...argsOf(request, D.allow), userApproval: proof }, argsOf(request, D.allow, HIGH), 'its own DSH')
  await w.remove(y.view)
})
test('AC-SYS-FILE-DT main, an open offer core never recorded (a DSH added again lists it) → filed from the live list, and its approval passes once', TIMED, async () => {
  const { sessionId } = await w.worker(null)
  const { payload } = offerEvent(w.fake, K1.EVENT_TYPE.permission, { worker: sessionId, approvalId: requestId('old'), assessment: ASSESSED.high })
  w.fake.live.rows.set(payload.approvalId, { sessionId, row: payload })
  const request = { sessionId, requestId: payload.approvalId, offerId: payload.offerId, ref: payload.offerId }
  const proof = await allow(w, main, await file(w, main, request))
  await passes(w, main, request, { ...argsOf(request, D.allow), userApproval: proof }, argsOf(request, D.allow, HIGH), 'the old offer')
})

// ================================================================================== what ends a card (B6, ST)
test('AC-SYS-GONE-ST an open card\'s frame turns unavailable when its request is settled, withdrawn, offered anew or answered elsewhere; an allow is then refused with that reason', TIMED, async () => {
  const stream = await JsonSseProbe.world(w.h, EVENTS)
  try {
    for (const [label, reason, end] of [
      ['settled', CARD.gone.ended, (r) => w.fake.enqueue(settlementEvent(w.fake, { worker: r.sessionId, approvalId: r.requestId }))],
      ['withdrawn', CARD.gone.ended, (r) => w.fake.enqueue(retirementEvent(w.fake, { worker: r.sessionId, retiredEventId: r.event.eventId }))],
      ['offered anew', CARD.gone.changed, (r) => raise(w, r.sessionId, w.on.main, { approvalId: r.requestId, revision: 2 })],
      ['rejected by its session', CARD.gone.ended, (r) => decide(w, main, r, argsOf(r, D.reject))], ['allowed by its session', CARD.gone.ended, (r) => decide(w, main, r, argsOf(r, D.allow))],
    ]) {
      const request = await raisedFor(main, { assessment: ASSESSED.low })
      const cardId = await file(w, main, request)
      const shown = (messages) => messages.at(-1)?.cards?.find((card) => card.cardId === cardId)
      assert.ok(await stream.wait((messages) => shown(messages)), label + ': the card is shown')
      assert.equal(Object.hasOwn(shown(stream.messages).approval, 'unavailable'), false, label)
      await end(request)
      assert.ok(await stream.wait((messages) => shown(messages)?.approval.unavailable === reason, HARNESS.budget.routeMs), label + ': the frame says ' + reason + ': ' + json(shown(stream.messages)))
      const out = await send(w, main, cardId, allowed())
      assert.deepEqual([out.ok, out.code, out.reason], [false, CARD.refusal.expired, reason], label)
    }
  } finally { await stream.close() }
})
test('AC-SYS-GONE-ST the worker moves to another task → request-moved, neither allow nor reject is taken; the DSH\'s address changes → request-unreadable, an allow is not taken', TIMED, async () => {
  const moving = await raisedFor(A)
  const cardId = await file(w, A, moving)
  await w.detach(moving.worker)
  await w.bind(B.taskId, moving.sessionId)
  await unavailable(w, cardId, CARD.gone.moved, 'moved')
  for (const answer of [allowed(), rejected(WHY)]) {
    const out = await send(w, A, cardId, answer)
    assert.deepEqual([out.ok, out.code, out.reason], [false, CARD.refusal.expired, CARD.gone.moved])
  }
  const z = await w.target('z')
  const { sessionId } = await w.worker(null)
  z.fake.box.workers.add(sessionId)
  const away = await raise(w, sessionId, w.on.main, { fake: z.fake })
  const awayCard = await file(w, main, away)
  await w.repoint(z.fake, z.view)
  await unavailable(w, awayCard, CARD.gone.unreadable, 'its epoch is gone')
  const out = await send(w, main, awayCard, allowed())
  assert.deepEqual([out.ok, out.code, out.reason], [false, CARD.refusal.expired, CARD.gone.unreadable])
})

// ================================================================================== found at the send (B7, DT)
/** [row, the assessment filed, what happens unseen before the send, the reasons that fit, whether a reject is taken] */
const AT_SEND = Object.freeze([
  ['ended without an event', ASSESSED.high, (r) => w.fake.live.end(r.requestId), [CARD.gone.ended], false],
  ['offered anew without an event', ASSESSED.high, (r) => { w.fake.live.rows.get(r.requestId).row.offerId = r.requestId + '.r2' }, [CARD.gone.changed], false],
  ['assessed differently', ASSESSED.low, (r) => { w.fake.live.rows.get(r.requestId).row.assessment = structuredClone(ASSESSED.high) }, KNOWN, true],
  ['the same risk, another command', ASSESSED.high, (r) => { w.fake.live.rows.get(r.requestId).row.assessment.fields[0].parts[0].text = 'rm -rf /' }, KNOWN, true],
  ['its content blocked since', ASSESSED.high, (r) => { w.fake.live.rows.get(r.requestId).row.assessment = structuredClone(ASSESSED.hidden) }, KNOWN, true],
  ['the list cannot be read', ASSESSED.high, () => { w.fake.live.broken = true }, [CARD.gone.unreadable], undefined],
  ['its content hidden', ASSESSED.hidden, () => {}, [CARD.blocked.hidden], true], ['its content incomplete', ASSESSED.incomplete, () => {}, [CARD.blocked.incomplete], true],
])
for (const [label, assessment, happen, reasons, rejectTaken] of AT_SEND) test('AC-SYS-SEND-DT ' + label + ': an allow is refused expired (' + (reasons === KNOWN ? 'a known reason' : reasons[0]) + ') and approves nothing' + (rejectTaken === undefined ? '' : rejectTaken ? '; a reject is taken and reaches the connector' : '; so is a reject') + (reasons[0] === CARD.gone.ended && reasons !== KNOWN ? '; the card is ended from then on' : '; the card says nothing of it'), TIMED, async () => {
  const request = await raisedFor(main, { assessment })
  const cardId = await file(w, main, request)
  happen(request)
  try {
    const out = await send(w, main, cardId, allowed())
    assert.deepEqual([out?.ok, out?.code], [false, CARD.refusal.expired], json(out))
    assert.ok(reasons.includes(out.reason), json(out))
  } finally { w.fake.live.broken = false }
  assert.equal((await inputText(w.h, w.main)).includes(cardId), false, 'main got no answer')
  if (reasons !== KNOWN && reasons[0] === CARD.gone.ended) await unavailable(w, cardId, CARD.gone.ended, label)
  else assert.equal(Object.hasOwn((await listed(w, cardId)).approval, 'unavailable'), false, 'only an ended request is remembered')
  if (rejectTaken === true) assert.equal((await reject(w, main, cardId, WHY)).length, 1)
  if (rejectTaken === false) {
    const out = await send(w, main, cardId, rejected(WHY))
    assert.equal(out?.ok, false, json(out))
    if (reasons[0] === CARD.gone.ended) assert.deepEqual([out.code, out.reason], [CARD.refusal.expired, reasons[0]], json(out))
  }
})
test('AC-SYS-SEND-DT a prompt whose assessment changed (its session\'s mode) or is blocked since: an allow is refused expired; a reject is taken and reaches the connector once', TIMED, async () => {
  for (const assessment of [{ ...ASSESSED.high, mode: 'danger-full-access' }, ASSESSED.hidden, ASSESSED.incomplete]) {
    const request = prompt(w, (await w.worker(null)).sessionId)
    const cardId = await file(w, main, request)
    w.fake.live.prompts.get(request.requestId).assessment = structuredClone(assessment)
    const out = await send(w, main, cardId, allowed())
    assert.deepEqual([out?.ok, out?.code], [false, CARD.refusal.expired], json(out))
    assert.deepEqual(await reject(w, main, cardId, WHY), [{ name: K1.TOOL.promptAnswer, args: argsOf(request, D.reject, undefined, WHY) }])
    await waitAdmitted(w.h, w.main, cardId, 'the reject')
    await waitIdle(w.h, w.main, 'the reject')
  }
})
test('AC-SYS-SEND-DT the list cannot be read: a reject is taken', TIMED, async () => {
  const cardId = await file(w, main, await raisedFor(main))
  w.fake.live.broken = true
  try { assert.equal((await send(w, main, cardId, rejected(WHY)))?.ok, true) } finally { w.fake.live.broken = false }
})
for (const [who, asker] of Object.entries(ASKERS)) test('AC-SYS-SEND-DT ' + who + ', through the route: "Allow once" unclicked, "Reject" without text (none, blank, the mark or other invisible characters alone) and text alone, "Allow once" included → each 400 with nothing sent and the card open; "Reject" with text → 200', TIMED, async () => {
  const me = asker()
  const cardId = await file(w, me, await raisedFor(me))
  const before = json(await listed(w, cardId))
  for (const [answer, body] of [
    [picked([CARD.allow]), { ok: false, code: 'invalid-arguments', reason: CARD.notClicked }], [picked([CARD.allow], '\u2060'), { ok: false, code: 'invalid-arguments', reason: CARD.notClicked }],
    ...[undefined, '  ', '\u2060', '\u200b', ' \ufeff\u200e '].map((text) => [rejected(text), { ok: false, code: 'invalid-arguments' }]),
    [picked([], WHY, true), { ok: false, code: 'invalid-arguments' }], [picked([], CARD.allow, true), { ok: false, code: 'invalid-arguments' }],
  ]) {
    const out = await post(w, me, cardId, answer)
    assert.deepEqual([out.status, out.json], [400, body], json(answer))
    assert.equal(json(await listed(w, cardId)), before, json(answer))
  }
  assert.equal((await post(w, me, cardId, rejected(WHY))).status, 200)
})

// ================================================================================== the owner's reject (B8, ST)
for (const [who, asker] of Object.entries(ASKERS)) test('AC-SYS-REJECT-ST ' + who + ': a reject goes to the connector by itself, once, for that request, its text cut to ' + CARD.rejectMax + ' characters; the issuer reads the whole text; were the request still live, no allow or grant of it passes, switch on or off, though it is assessed low', TIMED, async () => {
  const me = asker()
  const request = await raisedFor(me, { assessment: ASSESSED.low })
  const row = structuredClone(w.fake.live.rows.get(request.requestId))
  const text = WHY + 'x'.repeat(CARD.rejectMax) + 'END'
  const cardId = await file(w, me, request)
  const sent = await reject(w, me, cardId, text)
  const reason = sent[0]?.args.answer.reason ?? ''
  assert.deepEqual(sent, [{ name: K1.TOOL.approvalAnswer, args: argsOf(request, D.reject, undefined, reason) }])
  // The last few characters may say that it was cut.
  assert.ok(reason.length <= CARD.rejectMax && text.startsWith(reason.slice(0, CARD.rejectMax - 5)) && reason.length > CARD.rejectMax - 5, 'cut to ' + CARD.rejectMax + ': ' + reason.length)
  await waitAdmitted(w.h, me.sessionId, text, 'the reject')
  await waitIdle(w.h, me.sessionId, 'the reject')
  w.fake.live.rows.set(request.requestId, row)
  const tries = async (note) => {
    for (const decision of [D.allow, D.grant]) await refuses(w, me, request, argsOf(request, decision, LOW), undefined, note + ', ' + decision)
    await refuses(w, me, request, { ...argsOf(request, D.allow), userApproval: { cardId, questionId: CARD.questionId } }, undefined, note + ', citing the card')
  }
  await tries('on')
  await switchedOff(w, () => tries('off'))
  await notFiled(w, me, request, 'a card for a rejected request')
})
test('AC-SYS-REJECT-ST a prompt: the reject is one prompt_answer without a risk; a text of exactly ' + CARD.rejectMax + ' characters goes whole', TIMED, async () => {
  const request = prompt(w, (await w.worker(null)).sessionId)
  const text = WHY.padEnd(CARD.rejectMax, 'x')
  assert.deepEqual(await reject(w, main, await file(w, main, request), text), [{ name: K1.TOOL.promptAnswer, args: argsOf(request, D.reject, undefined, text) }])
})
test('AC-SYS-REJECT-ST the rejected request named with another session id (a subagent\'s, whose list shows it) → no allow or grant passes, on or off', TIMED, async () => {
  const request = await raisedFor(main, { assessment: ASSESSED.low })
  const { row } = structuredClone(w.fake.live.rows.get(request.requestId))
  await reject(w, main, await file(w, main, request), WHY)
  const { sessionId } = await w.worker(null)
  w.fake.live.rows.set(request.requestId, { sessionId, row })
  const renamed = { ...request, sessionId }
  const tries = async (note) => { for (const decision of [D.allow, D.grant]) await refuses(w, main, renamed, argsOf(renamed, decision), undefined, note + ', ' + decision) }
  await tries('on')
  await switchedOff(w, () => tries('off'))
})

// ================================================================================== the gate, live (B9, B10, DT)
/** [row, the request, before the call, the code] what no switch lets through. */
const NEVER = Object.freeze([
  ['ended', ASSESSED.low, (r) => w.fake.live.end(r.requestId)], ['offered anew', ASSESSED.low, (r) => { w.fake.live.rows.get(r.requestId).row.offerId = r.requestId + '.r2' }],
  ['unreadable', ASSESSED.low, () => { w.fake.live.broken = true }], ['incomplete', ASSESSED.incomplete, () => {}], ['hidden', ASSESSED.hidden, () => {}], ['without an assessment', null, () => {}],
])
for (const [who, asker] of Object.entries(ASKERS)) {
  test('AC-SYS-GATE-DT ' + who + ', on: the assessed risk decides, not the named one: high and unknown need the card, low passes as low; only a low request is granted', TIMED, async () => {
    const me = asker()
    for (const [name, assessment] of [['high', ASSESSED.high], ['unknown', ASSESSED.unknown], ['full access', ASSESSED.fullAccess]]) {
      const request = await raisedFor(me, { assessment })
      await refuses(w, me, request, argsOf(request, D.allow, LOW), CARD.proof.required, name + ', named low')
      await refuses(w, me, request, argsOf(request, D.grant, LOW), CARD.grantNeedsLow, name + ', a grant named low')
      await refuses(w, me, request, { ...argsOf(request, D.allow), userApproval: { cardId: 'fbtest-none', questionId: CARD.questionId } }, CARD.proof.unknown, name + ', a made-up card')
      await passes(w, me, request, argsOf(request, D.reject, HIGH), argsOf(request, D.reject), name + ', a reject')
    }
    for (const [decision, risk] of [[D.allow, HIGH], [D.allow, undefined], [D.grant, undefined]]) {
      const request = await raisedFor(me, { assessment: ASSESSED.low })
      await passes(w, me, request, argsOf(request, decision, risk), argsOf(request, decision, LOW), 'low, ' + decision + ' named ' + risk)
    }
  })
  test('AC-SYS-GATE-DT ' + who + ', off: a high or unknown request passes as high without a card, never as a grant nor citing a wrong card; one that is over, changed, unreadable, incomplete or not assessed never passes, on or off', TIMED, async () => {
    const me = asker()
    const never = async (note) => {
      for (const [name, assessment, happen] of NEVER) {
        const request = await raisedFor(me, { assessment })
        happen(request)
        try { for (const decision of [D.allow, D.grant]) await refuses(w, me, request, argsOf(request, decision, LOW), undefined, [note, name, decision].join(', ')) } finally { w.fake.live.broken = false }
      }
    }
    await never('on')
    await switchedOff(w, async () => {
      await never('off')
      for (const assessment of [ASSESSED.high, ASSESSED.unknown]) {
        const request = await raisedFor(me, { assessment })
        await refuses(w, me, request, argsOf(request, D.grant, LOW), CARD.grantNeedsLow, 'off, a grant')
        await refuses(w, me, request, { ...argsOf(request, D.allow), userApproval: { cardId: 'fbtest-none', questionId: CARD.questionId } }, CARD.proof.unknown, 'off, a made-up card')
        await passes(w, me, request, argsOf(request, D.allow, LOW), argsOf(request, D.allow, HIGH), 'off, ' + assessment.risk)
      }
    })
  })
}
test('AC-SYS-GATE-DT prompts, main: high needs the card, low passes as low, one not listed or not assessed never passes, on or off', TIMED, async () => {
  const { sessionId } = await w.worker(null)
  const gone = prompt(w, sessionId)
  w.fake.live.end(gone.requestId)
  const older = prompt(w, sessionId, { more: { assessment: undefined } })
  const high = prompt(w, sessionId)
  await refuses(w, main, high, argsOf(high, D.allow, LOW), CARD.proof.required, 'high')
  const never = async (note) => { for (const request of [gone, older]) await refuses(w, main, request, argsOf(request, D.allow, LOW), undefined, note) }
  await never('on')
  await switchedOff(w, async () => {
    await never('off')
    await passes(w, main, high, argsOf(high, D.allow, LOW), argsOf(high, D.allow, HIGH), 'off')
  })
  const low = prompt(w, sessionId, { assessment: ASSESSED.low })
  await passes(w, main, low, argsOf(low, D.allow, HIGH), argsOf(low, D.allow, LOW), 'low')
})

// ================================================================================== what an approval is not for (B11, DT)
test('AC-SYS-BIND-DT a task\'s approval: not for another request of that worker, a newer offer, another task, main, or the same worker bound anew; a send surely refused gives it back once', TIMED, async () => {
  const own = await raisedFor(A)
  const other = await raise(w, own.sessionId, w.on.task(A.sessionId))
  const proof = await allow(w, A, await file(w, A, own))
  const citing = (request) => ({ ...argsOf(request, D.allow), userApproval: proof })
  await refuses(w, A, other, citing(other), CARD.proof.otherRequest, 'another request')
  const ofB = await raisedFor(B)
  await refuses(w, B, ofB, citing(ofB), CARD.proof.unknown, 'another task')
  const ofMain = await raisedFor(main)
  await refuses(w, main, ofMain, citing(ofMain), CARD.proof.unknown, 'main')
  w.fake.live.refuse = K1.REFUSAL.expired
  const { value, sent } = await decide(w, A, own, citing(own))
  assert.deepEqual([value.ok, sent.length], [false, 1], 'the connector refused it')
  await passes(w, A, own, citing(own), argsOf(own, D.allow, HIGH), 'given back')
  await refuses(w, A, own, citing(own), undefined, 'used')
  const changed = await raisedFor(A)
  const old = await allow(w, A, await file(w, A, changed))
  const newer = await raise(w, changed.sessionId, w.on.task(A.sessionId), { approvalId: changed.requestId, revision: 2 })
  await refuses(w, A, newer, { ...argsOf(newer, D.allow), userApproval: old }, CARD.proof.otherRequest, 'a newer offer')
  const moved = await raisedFor(A)
  const before = await allow(w, A, await file(w, A, moved))
  await w.detach(moved.worker)
  await w.bind(A.taskId, moved.sessionId)
  await refuses(w, A, moved, { ...argsOf(moved, D.allow), userApproval: before }, undefined, 'bound anew')
})
test('AC-SYS-BIND-DT approved, then assessed anew under the same id (its session\'s mode changed) → the approval is ' + CARD.proof.otherRequest + ', for an offer and a prompt, nothing sent', TIMED, async () => {
  const offer = await raisedFor(main)
  const shown = prompt(w, (await w.worker(null)).sessionId)
  for (const [request, row] of [[offer, w.fake.live.rows.get(offer.requestId).row], [shown, w.fake.live.prompts.get(shown.requestId)]]) {
    const proof = await allow(w, main, await file(w, main, request))
    row.assessment = { ...structuredClone(ASSESSED.high), mode: 'danger-full-access' }
    await refuses(w, main, request, { ...argsOf(request, D.allow), userApproval: proof }, CARD.proof.otherRequest, request.ref)
  }
})

// ================================================================================== after a restart (B4, B8, B11, ST); last: it restarts core
test('AC-SYS-REJECT-ST restarted: a reject the connector refused stays final, an open card is listed the same, an approval given before is good once', TIMED, async () => {
  const refusedOne = await raisedFor(main, { assessment: ASSESSED.low })
  const cardId = await file(w, main, refusedOne)
  w.fake.live.refuse = K1.REFUSAL.operationFailed
  assert.equal((await reject(w, main, cardId, WHY)).length, 1, 'tried once')
  await waitAdmitted(w.h, w.main, cardId, 'the reject')
  await waitIdle(w.h, w.main, 'the reject')
  await refuses(w, main, refusedOne, argsOf(refusedOne, D.allow, LOW), undefined, 'the send failed')
  const open = await file(w, main, await raisedFor(main))
  const given = await raisedFor(main)
  const proof = await allow(w, main, await file(w, main, given))
  const before = (await listed(w, open)).approval
  await w.restart()
  assert.deepEqual((await listed(w, open)).approval, before)
  await refuses(w, main, refusedOne, argsOf(refusedOne, D.allow, LOW), undefined, 'restarted')
  await switchedOff(w, () => refuses(w, main, refusedOne, argsOf(refusedOne, D.allow, LOW), undefined, 'restarted, off'))
  await notFiled(w, main, refusedOne, 'restarted')
  await passes(w, main, given, { ...argsOf(given, D.allow), userApproval: proof }, argsOf(given, D.allow, HIGH), 'restarted, the approval')
})
