/**
 * PS1-WORKER, a session_start whose answer is lost (RV-C5, and its evidence rule RV-T2). Written from the lead's
 * requirements (2026-12-22 #7; 2026-12-23 T2, which replaces "the most recent unmatched start") only, black box:
 * - the Task is told that the start may have reached the DSH and not to start again blindly;
 * - a session of that target nobody knew before the start is that start's only when its TITLE equals the start's exactly.
 *   An offer names its session's title; for another event core reads sessions_list once while the event waits. Two open
 *   lost starts of different tasks with that title, another title, an unlisted session, an unreadable list: not claimed;
 * - a claimed session is its task's manager's, later events and a restart included;
 * - an unclaimed one that raised an event while a lost start of that target is open is main's as any unowned one, but
 *   whose it is is not known: main may not answer, message or redirect it (nothing sent; the owner answers in that DSH),
 *   also after a restart; it may read, stop and release it; the owner's handover makes it main's;
 * - so is main's order to a silent session whose listed title equals an open lost start's;
 * - without an open lost start of that target everything is as before.
 *
 * Level: system (./ps1-worker/lanes.mjs), one fake target per case. Techniques: DT (evidence x title source; tool x
 * session), BVA (the title: exact, case, a trailing space, a prefix), state transitions (lost -> claimed / uncertain ->
 * restarted / handed over).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { HARNESS, PS1W_WORLD as PS, json, marker, messageEvent, nameOf, observed, offerEvent, recordedWhere, requestId, waitTools, workerId } from './ps1-worker/fixture.mjs'
import { handoverEvent, lanesWorld } from './ps1-worker/lanes.mjs'

const E = K1.EVENT_TYPE
const RAW = K1.TOOL
const OPTIONS = Object.freeze({ timeout: 400_000 })

let w
before(async () => { w = await lanesWorld('ps1w_lost') })
after(() => w?.stop())

/** `task` starts a worker titled `title` on `target` whose answer is lost; answers {worker, title, answer}. */
async function lostStart(task, target, title = marker('title')) {
  const name = nameOf(target.view, RAW.sessionStart)
  await waitTools(w.h, task.sessionId, [name], 'the start tool')
  target.fake.box.loseStart = true
  const out = await w.h.call('call', { sessionId: task.sessionId, name, via: 'definition', args: { folder: '/tmp/fbtest-lost', title, message: 'fbtest-lost', attachments: [], taskId: task.taskId } })
  assert.equal(target.fake.box.loseStart, false, 'harness: the start arrived')
  await reconnected(target)
  return { worker: target.fake.box.lastStarted, title, answer: out.value }
}
const reconnected = async (target) => assert.ok(await until(async () => (await w.h.call('targets')).targets.find((t) => t.targetId === target.view.targetId)?.state === 'connected', HARNESS.budget.connectMs, HARNESS.budget.pollMs), 'harness: connected again')
/** A session X lists as managed under `title`, known to nobody yet. */
function stranger(target, title) {
  const sessionId = workerId('lost')
  target.fake.box.workers.add(sessionId)
  target.fake.box.titles.set(sessionId, title)
  return sessionId
}
/** An offer of `worker` naming its session's title, and an event without one. */
const offer = (target, worker, title, request = requestId('lost'), type = E.permission) => offerEvent(target.fake, type, { worker, approvalId: request, title })
const report = (target, worker) => messageEvent(target.fake, { worker })
async function lands(target, event, accept, where) {
  target.fake.enqueue(event)
  await recordedWhere(w.h, event.eventId, accept, where)
  await w.settle(0.5)
  await w.onlyOn(event.eventId, accept, where)
  return event
}

const requestOf = (request) => ({ offerId: K1.formatOfferId(request, K1.OFFER_ID.firstRevision) })
const argsFor = (raw, sessionId, request = requestId('lost')) => ({
  [RAW.approvalAnswer]: { sessionId, approvalId: request, ...requestOf(request), answer: { decision: 'allow', risk: 'low', reason: 'fbtest lost' } },
  [RAW.questionAnswer]: { sessionId, questionId: request, ...requestOf(request), answers: [{ id: 'fbtest-q', selected: [], custom: 'fbtest lost' }] },
  [RAW.promptAnswer]: { sessionId, promptId: request, decision: 'allow', risk: 'low', reason: 'fbtest lost' },
  [RAW.sessionMessage]: { sessionId, message: 'fbtest lost', attachments: [] },
  [RAW.sessionRedirect]: { sessionId, message: 'fbtest lost', attachments: [] },
  [RAW.sessionRead]: { sessionId, maxMessages: 5, maxBytes: 4096 },
  [RAW.sessionStop]: { sessionId, reason: 'fbtest lost' },
  [RAW.sessionRelease]: { sessionId },
})[raw]
const ORDERS = Object.freeze([RAW.sessionMessage, RAW.sessionRedirect])
async function mainCall(target, raw, args) {
  const { result, calls } = await observed([target.fake], () => w.h.call('managerCall', { tool: nameOf(target.view, raw), args }))
  return { value: JSON.parse(result.result.text), sent: calls.filter((c) => c.name === raw).map((c) => c.args) }
}
/** The refusal's words that nobody can tell whose the session is (the wording is core's). */
const NOT_KNOWN = /\b(?:not known|unknown|cannot be told|nothing proves)\b[^.]*\bwhose\b|\bwhose\b[^.]*\b(?:not known|unknown|cannot be told)\b/i
/** Main's answers and orders to `sessionId` are refused as not known whose, nothing sent. */
async function unknownToMain(target, sessionId, requests, where) {
  for (const raw of [RAW.approvalAnswer, RAW.questionAnswer, RAW.promptAnswer, ...ORDERS]) {
    const { value, sent } = await mainCall(target, raw, argsFor(raw, sessionId, requests[raw]))
    assert.equal(value.ok, false, where + ', ' + raw + ': ' + json(value))
    assert.deepEqual(sent, [], where + ', ' + raw + ': nothing sent')
    assert.match(json(value), NOT_KNOWN, where + ', ' + raw + ': whose it is is not known: ' + json(value))
    assert.match(json(value), /\bowner\b/i, where + ', ' + raw + ': the owner answers there: ' + json(value))
  }
}
async function sentByMain(target, raw, args, where) {
  const { value, sent } = await mainCall(target, raw, args)
  assert.equal(value.ok, true, where + ', ' + raw + ': ' + json(value))
  assert.deepEqual(sent, [args], where + ', ' + raw)
}

// ------------------------------------------------------------------------------------------- claimed

test('RV-C5-ST a start whose answer is lost: the Task is told it may have reached the DSH and not to start again blindly; the session with that very title is its Project\'s, from its first offer on, later events and those after a cold restart too; never main', OPTIONS, async () => {
  const target = await w.target('claimed')
  const { worker, title, answer } = await lostStart(await w.led('c5'), target)
  assert.equal(answer.code, 'operation-failed', json(answer))
  assert.match(json(answer), /\bmay (?:have|be)\b/i)
  assert.match(json(answer), /\b(?:do not|don't|never)\b[^.]*\bstart\b[^.]*\b(?:again|another)\b/i, 'not again blindly: ' + json(answer))
  const events = [await lands(target, offer(target, worker, title), w.on.P, 'the first offer'), await lands(target, report(target, worker), w.on.P, 'a later event')]
  await w.restart()
  events.push(await lands(target, report(target, worker), w.on.P, 'after the restart'))
  await w.never(events.map((event) => event.eventId), 'main')
})

test('RV-T2-ST an event that names no title: it waits, recorded nowhere, while core reads that DSH\'s sessions_list; the listed title equals the lost start\'s -> the Project\'s, once', OPTIONS, async () => {
  const target = await w.target('listed')
  const { worker } = await lostStart(await w.led('t2l'), target)
  target.fake.box.listGate = Promise.withResolvers()
  const event = report(target, worker)
  try {
    target.fake.enqueue(event)
    await w.settle()
    await w.nothingRecorded(event.eventId, 'while the list is read')
  } finally {
    target.fake.box.listGate.resolve()
    target.fake.box.listGate = null
  }
  await recordedWhere(w.h, event.eventId, w.on.P, 'listed')
  await w.settle()
  await w.onlyOn(event.eventId, w.on.P, 'listed')
  await w.never([event.eventId], 'main')
})

test('RV-T2-DT two open lost starts on one target with different titles: each session is its own title\'s, whichever speaks first (the older start\'s first); each keeps its owner', OPTIONS, async () => {
  const target = await w.target('two')
  const ofP = await lostStart(await w.led('t2p'), target)
  const ofQ = await lostStart(await w.led('t2q', w.project.Q), target)
  await lands(target, offer(target, ofP.worker, ofP.title), w.on.P, 'P\'s, first')
  await lands(target, offer(target, ofQ.worker, ofQ.title), w.on.Q, 'Q\'s')
  await lands(target, report(target, ofP.worker), w.on.P, 'P\'s again')
  await lands(target, report(target, ofQ.worker), w.on.Q, 'Q\'s again')
})

test('RV-C5-DT whose session it is: a Default task\'s lost start -> main; a lost start on another target does not count, even with that title -> main; a session known before the start -> main, even with that title', OPTIONS, async () => {
  const [one, other] = [await w.target('dtone'), await w.target('dtother')]
  const title = marker('title')
  const known = stranger(one, title)
  await lands(one, offer(one, known, title), w.on.main, 'before any start')
  await lostStart(await w.led('c5p'), one, title)
  await lands(one, offer(one, known, title), w.on.main, 'known before the start')
  await lands(other, offer(other, stranger(other, title), title), w.on.main, 'another target')
  const ofDefault = await lostStart(await w.led('c5d', PS.defaultProject), other)
  await lands(other, offer(other, ofDefault.worker, ofDefault.title), w.on.main, 'Default')
})

// ---------------------------------------------------------------------------------------- not claimed

test('RV-T2-DT no evidence, never claimed -> main: another title, only its case, a trailing space, a prefix of it; for an event without a title: another listed title, an unlisted session, an unreadable list', OPTIONS, async () => {
  const target = await w.target('none')
  const { title } = await lostStart(await w.led('t2n'), target, 'Fbtest Lost Title')
  for (const [name, other] of [['another title', 'fbtest something else'], ['case', title.toLowerCase()], ['trailing space', title + ' '], ['prefix', title.slice(0, -1)]]) {
    const worker = stranger(target, other)
    await lands(target, offer(target, worker, other), w.on.main, 'offer, ' + name)
    await lands(target, report(target, stranger(target, other)), w.on.main, 'listed, ' + name)
  }
  await lands(target, report(target, workerId('unlisted')), w.on.main, 'unlisted')
  const unread = stranger(target, title)
  target.fake.box.listBroken = true
  try { await lands(target, report(target, unread), w.on.main, 'unreadable list') } finally { target.fake.box.listBroken = false }
})

test('RV-T2-DT two open lost starts of different tasks with the same title: a session with that title is claimed by neither -> main, whose tools refuse it as not known whose', OPTIONS, async () => {
  const target = await w.target('same')
  const { worker, title } = await lostStart(await w.led('t2a'), target)
  await lostStart(await w.led('t2b', w.project.Q), target, title)
  const request = requestId('same')
  await lands(target, offer(target, worker, title, request), w.on.main, 'an offer')
  await unknownToMain(target, worker, { [RAW.approvalAnswer]: request }, 'same title')
})

test('RV-T2-ST an uncertain session: main\'s approval, question and prompt answers, message and redirect are refused as not known whose, nothing sent, also after a cold restart; read and stop are sent; after the owner\'s handover its orders and answers are main\'s; release is sent', OPTIONS, async () => {
  const target = await w.target('uncertain')
  await lostStart(await w.led('t2u'), target)
  const title = 'fbtest a stranger'
  const worker = stranger(target, title)
  const requests = { [RAW.approvalAnswer]: requestId('u-a'), [RAW.questionAnswer]: requestId('u-q') }
  await lands(target, offer(target, worker, title, requests[RAW.approvalAnswer]), w.on.main, 'a permission')
  await lands(target, offer(target, worker, title, requests[RAW.questionAnswer], E.question), w.on.main, 'a question')
  await unknownToMain(target, worker, requests, 'before the restart')
  await w.restart()
  await reconnected(target)
  await unknownToMain(target, worker, requests, 'after the restart')
  for (const raw of [RAW.sessionRead, RAW.sessionStop]) await sentByMain(target, raw, argsFor(raw, worker), 'uncertain')
  await lands(target, handoverEvent(target.fake, worker), w.on.main, 'the handover')
  const later = requestId('u-later')
  await lands(target, offer(target, worker, title, later), w.on.main, 'after the handover')
  await sentByMain(target, RAW.sessionMessage, argsFor(RAW.sessionMessage, worker), 'handed over')
  await sentByMain(target, RAW.approvalAnswer, argsFor(RAW.approvalAnswer, worker, later), 'handed over')
  await sentByMain(target, RAW.sessionRelease, argsFor(RAW.sessionRelease, worker), 'handed over')
})

test('RV-T2-DT main orders a session that raised no event: its listed title equals an open lost start\'s -> refused as not known whose, nothing sent; another title, or that title on a target without a lost start -> sent', OPTIONS, async () => {
  const [target, calm] = [await w.target('silent'), await w.target('calm')]
  const { worker, title } = await lostStart(await w.led('t2s'), target)
  for (const raw of ORDERS) {
    const { value, sent } = await mainCall(target, raw, argsFor(raw, worker))
    assert.deepEqual([value.ok, sent], [false, []], raw + ': ' + json(value))
    assert.match(json(value), NOT_KNOWN, raw + ': ' + json(value))
    await sentByMain(target, raw, argsFor(raw, stranger(target, 'fbtest another silent one')), 'another title')
    await sentByMain(calm, raw, argsFor(raw, stranger(calm, title)), 'no lost start there')
  }
})

test('RV-T2-EP control, no lost start open on the target: an unknown session\'s request is main\'s and main answers and messages it as before', OPTIONS, async () => {
  const target = await w.target('control')
  const worker = stranger(target, 'fbtest ordinary')
  const request = requestId('control')
  await lands(target, offer(target, worker, 'fbtest ordinary', request), w.on.main, 'an offer')
  await sentByMain(target, RAW.approvalAnswer, argsFor(RAW.approvalAnswer, worker, request), 'control')
  await sentByMain(target, RAW.sessionMessage, argsFor(RAW.sessionMessage, worker), 'control')
})
