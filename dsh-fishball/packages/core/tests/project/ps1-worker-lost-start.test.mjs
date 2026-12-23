/**
 * PS1-WORKER, a session_start whose answer is lost (RV-C5, and its evidence rule RV-T2). Written from the lead's
 * requirements (2026-12-22 #7; 2026-12-23 T2, which replaces "the most recent unmatched start") only, black box:
 * - the Task is told that the start may have reached the DSH and not to start again blindly;
 * - a session of that target nobody knew before the start is that start's only when its TITLE equals the start's exactly.
 *   An offer names its session's title; for another event core reads sessions_list once while the event waits. Two open
 *   lost starts of different tasks with that title, another title, an unlisted session, an unreadable list: not claimed;
 * - RV2-R4 (the review of 5954a1130, N4) both titles are compared as DSH keeps them (one line, spaces collapsed, cut to 80
 *   UTF-8 bytes at a character): one that then fits several tasks' starts is not claimed; a restart before the worker's
 *   first event loses nothing;
 * - RV2-N9 only a session first seen within 10 minutes of the lost start is uncertain; a Default task's lost start makes none
 *   uncertain (main manages it); the refusal says how the owner frees the session: Take back, then Hand over;
 * - a claimed session is its task's manager's, later events and a restart included;
 * - an unclaimed one that raised an event while a lost start of that target is open is main's as any unowned one, but
 *   whose it is is not known: main may not answer, message or redirect it (nothing sent; the owner answers in that DSH),
 *   also after a restart; it may read, stop and release it; the owner's handover makes it main's;
 * - so is main's order to a silent session whose listed title equals an open lost start's;
 * - without an open lost start of that target everything is as before.
 *
 * Level: system (./ps1-worker/lanes.mjs), one fake target per case. Techniques: DT (evidence x title source; tool x
 * session), BVA (the title: exact, case, a prefix, 80 / 81 bytes; 9 / 11 minutes), state transitions (lost -> claimed / uncertain ->
 * restarted / handed over).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { importBound } from 'fishball-test-helpers/bind'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { HARNESS, PS1W_WORLD as PS, json, marker, messageEvent, nameOf, observed, offerEvent, recordedWhere, requestId, waitTools, workerId } from './ps1-worker/fixture.mjs'
import { handoverEvent, lanesWorld } from './ps1-worker/lanes.mjs'

const E = K1.EVENT_TYPE
const RAW = K1.TOOL
const OPTIONS = Object.freeze({ timeout: 400_000 })
/** DSH's own title rule and the byte budget its session-title row ships with. */
const TITLE_BYTES = 80
const { normalizeSessionTitle } = await importRuntime('dsh-session-title')
const asDshKeeps = (title) => normalizeSessionTitle(title, TITLE_BYTES)
const MINUTE = 60_000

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
    assert.match(json(value), /\bTake back\b.*\bHand over\b/is, where + ', ' + raw + ': how the owner frees it: ' + json(value))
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

test('RV-T2-DT no evidence, never claimed -> main: another title, only its case, a prefix of it; for an event without a title: another listed title, an unlisted session, an unreadable list', OPTIONS, async () => {
  const target = await w.target('none')
  const { title } = await lostStart(await w.led('t2n'), target, 'Fbtest Lost Title')
  for (const [name, other] of [['another title', 'fbtest something else'], ['case', title.toLowerCase()], ['prefix', title.slice(0, -1)]]) {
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

test('RV-T2-DT main orders a session that raised no event: its listed title equals an open lost start\'s -> refused as not known whose, nothing sent; another title, or that title on a target without a lost start, or with a Default task\'s only (MUT C14) -> sent', OPTIONS, async () => {
  const [target, calm] = [await w.target('silent'), await w.target('calm')]
  const { worker, title } = await lostStart(await w.led('t2s'), target)
  const ofDefault = await w.target('silentdefault')
  const main = await lostStart(await w.led('t2sd', PS.defaultProject), ofDefault)
  for (const raw of ORDERS) {
    const { value, sent } = await mainCall(target, raw, argsFor(raw, worker))
    assert.deepEqual([value.ok, sent], [false, []], raw + ': ' + json(value))
    assert.match(json(value), NOT_KNOWN, raw + ': ' + json(value))
    await sentByMain(target, raw, argsFor(raw, stranger(target, 'fbtest another silent one')), 'another title')
    await sentByMain(calm, raw, argsFor(raw, stranger(calm, title)), 'no lost start there')
    await sentByMain(ofDefault, raw, argsFor(raw, main.worker), 'a Default task\'s lost start')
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

// ------------------------------------------------------------------------------------------- RV2-R4

test('RV2-R4-DT a lost start whose title DSH keeps differently is still found: 40 Chinese characters, 104 bytes of English, double spaces, a line break, outer spaces, exactly 80 bytes and 81: each session\'s offer names DSH\'s own form -> P\'s', OPTIONS, async () => {
  const target = await w.target('norm')
  const rows = [
    ['40 Chinese characters', '修复登录页面在弱网环境下反复刷新并丢失已经填写的表单内容这个长期存在的问题现在'.padEnd(40, '修').slice(0, 40)],
    ['104 bytes', 'Fix the login page that reloads again and again on a weak network and loses the form that was filled in!!'.padEnd(104, '.').slice(0, 104)],
    ['double spaces', 'Fix  the   login page'], ['a line break', 'Fix the\nlogin form'], ['outer spaces', '  Fix the login button '],
    ['80 bytes', 'b'.repeat(TITLE_BYTES)], ['81 bytes', 'c'.repeat(TITLE_BYTES + 1)],
  ]
  for (const [name, title] of rows) {
    const { worker } = await lostStart(await w.led('norm' + rows.findIndex((row) => row[0] === name)), target, title)
    if (name !== '80 bytes') assert.notEqual(asDshKeeps(title), title, 'harness: DSH changes ' + name)
    const event = await lands(target, offer(target, worker, asDshKeeps(title)), w.on.P, name)
    await w.never([event.eventId], 'main')
  }
})

test('RV2-R4-ST an event without a title: DSH\'s listed form of a long title is matched as well', OPTIONS, async () => {
  const target = await w.target('normlist')
  const { worker, title } = await lostStart(await w.led('normlist'), target, 'd'.repeat(TITLE_BYTES + 30))
  target.fake.box.titles.set(worker, asDshKeeps(title))
  await lands(target, report(target, worker), w.on.P, 'listed')
})

test('RV2-R4-DT two open lost starts of different tasks whose titles DSH keeps alike (only the spaces differ; one is the other\'s first 80 bytes; both are cut to the same start): not claimed -> main; with one of them alone it is', OPTIONS, async () => {
  const long = 'e'.repeat(TITLE_BYTES)
  for (const [i, [name, first, second]] of [['spaces', 'Fix  it now', 'Fix it  now'], ['one cut', long, long + ' and more'], ['both cut', long + ' one', long + ' two']].entries()) {
    const target = await w.target('alike' + i)
    const { worker } = await lostStart(await w.led('alikep' + i), target, first)
    const alone = i === 0
    if (alone) await lands(target, offer(target, worker, asDshKeeps(first)), w.on.P, name + ', alone')
    const again = alone ? await lostStart(await w.led('alikep2' + i), target, first) : { worker }
    await lostStart(await w.led('alikeq' + i, w.project.Q), target, second)
    assert.equal(asDshKeeps(first), asDshKeeps(second), 'harness: alike')
    await lands(target, offer(target, again.worker, asDshKeeps(first)), w.on.main, name)
  }
})

test('RV2-R4-ST a cold restart between the lost answer and the worker\'s first event: still claimed -> P, main nothing; a start matched before the restart stays matched: another session with its title is not claimed after it', OPTIONS, async () => {
  const target = await w.target('cold')
  const matched = await lostStart(await w.led('coldm'), target)
  await lands(target, offer(target, matched.worker, matched.title), w.on.P, 'matched before')
  const open = await lostStart(await w.led('coldo'), target)
  await w.restart()
  await reconnected(target)
  const event = await lands(target, offer(target, open.worker, open.title), w.on.P, 'its first event after the restart')
  await w.never([event.eventId], 'main')
  await lands(target, offer(target, stranger(target, matched.title), matched.title), w.on.main, 'another one with the matched title')
})

// ------------------------------------------------------------------------------------------- RV2-N9

test('RV2-N9-BVA an unmatched lost start: a session first seen 9 minutes after it is uncertain to main; one first seen 11 minutes after it is main\'s as any other (answer and message sent); the one with the exact title is still the Project\'s', OPTIONS, async () => {
  const target = await w.target('window')
  const { worker, title } = await lostStart(await w.led('window'), target)
  const seen = async (aheadMs, where) => {
    await w.h.call('ps1wClock', { aheadMs })
    const named = 'fbtest ' + where
    const sessionId = stranger(target, named)
    const request = requestId('window')
    await lands(target, offer(target, sessionId, named, request), w.on.main, where)
    return { worker: sessionId, request }
  }
  try {
    const near = await seen(9 * MINUTE, '9 minutes')
    await unknownToMain(target, near.worker, { [RAW.approvalAnswer]: near.request }, '9 minutes')
    const far = await seen(11 * MINUTE, '11 minutes')
    await sentByMain(target, RAW.approvalAnswer, argsFor(RAW.approvalAnswer, far.worker, far.request), '11 minutes')
    await sentByMain(target, RAW.sessionMessage, argsFor(RAW.sessionMessage, far.worker), '11 minutes')
    // The title is proof enough whenever its session first speaks.
    const event = await lands(target, offer(target, worker, title), w.on.P, 'the exact title, 11 minutes')
    await w.never([event.eventId], 'main')
  } finally { await w.h.call('ps1wClock', { aheadMs: 0 }) }
})

test('RV2-N9-DT a Default task\'s lost start locks nothing: main answers and messages an unknown session, one with that very title included', OPTIONS, async () => {
  const target = await w.target('ofdefault')
  const { worker, title } = await lostStart(await w.led('n9d', PS.defaultProject), target)
  for (const [name, sessionId, named] of [['another title', stranger(target, 'fbtest unrelated'), 'fbtest unrelated'], ['its title', worker, title]]) {
    const request = requestId('n9')
    await lands(target, offer(target, sessionId, named, request), w.on.main, name)
    await sentByMain(target, RAW.approvalAnswer, argsFor(RAW.approvalAnswer, sessionId, request), name)
    await sentByMain(target, RAW.sessionMessage, argsFor(RAW.sessionMessage, sessionId), name)
  }
})

// ------------------------------------------------------------------------------------------- C-R1, C11 (the review of f08cff6b0)
// Time passes by core's own clock: a start is lost with that clock set back, so it is that old once a restart sets it right.

const clockAt = (minutes) => w.h.call('ps1wClock', { aheadMs: minutes * MINUTE })
/** The stored starts file of this home as text ('' when there is none). */
function storedStarts(home = w.h.home) {
  const file = startsFile(home)
  return file === undefined ? '' : fs.readFileSync(file, 'utf8')
}
function startsFile(home) {
  const found = fs.readdirSync(home, { recursive: true }).map(String).find((file) => path.basename(file) === 'fishball_core_starts.json')
  return found === undefined ? undefined : path.join(home, found)
}
/** A new request of `sessionId` is main's, and main answers it. */
async function mainAnswers(target, sessionId, title, where) {
  const request = requestId('r1')
  await lands(target, offer(target, sessionId, title, request), w.on.main, where)
  await sentByMain(target, RAW.approvalAnswer, argsFor(RAW.approvalAnswer, sessionId, request), where)
}

test('C-R1-ST an unmatched start lost an hour ago, then a restart: the session main managed before it is still main\'s (answer and message sent), and so is one first seen after it', OPTIONS, async () => {
  const target = await w.target('hour')
  const managed = stranger(target, 'fbtest managed by main')
  try {
    await clockAt(-60)
    await lostStart(await w.led('hour'), target)
    await clockAt(-40)
    await mainAnswers(target, managed, 'fbtest managed by main', 'before the restart')
  } finally { await clockAt(0) }
  await w.restart()
  await reconnected(target)
  await mainAnswers(target, managed, 'fbtest managed by main', 'the same session after the restart')
  await sentByMain(target, RAW.sessionMessage, argsFor(RAW.sessionMessage, managed), 'the same session after the restart')
  await mainAnswers(target, stranger(target, 'fbtest new after it'), 'fbtest new after it', 'a new session')
})

test('C-R1-BVA a restart 4 minutes after the lost start keeps the other six: at 9 minutes a new session is uncertain to main, at 11 it is main\'s', OPTIONS, async () => {
  const target = await w.target('rest')
  try {
    await clockAt(-4)
    await lostStart(await w.led('rest'), target)
  } finally { await clockAt(0) }
  await w.restart()
  await reconnected(target)
  try {
    await clockAt(5)
    const near = stranger(target, 'fbtest nine')
    const request = requestId('r1')
    await lands(target, offer(target, near, 'fbtest nine', request), w.on.main, '9 minutes')
    await unknownToMain(target, near, { [RAW.approvalAnswer]: request }, '9 minutes')
    await clockAt(7)
    await mainAnswers(target, stranger(target, 'fbtest eleven'), 'fbtest eleven', '11 minutes')
  } finally { await clockAt(0) }
})

test('C-R1-ST an unmatched start older than the ledger\'s retention is gone from the stored table after a restart, and its title claims nothing; a younger one stays', OPTIONS, async () => {
  const { LEDGER } = await import('fishball-core/contracts')
  const target = await w.target('retention')
  const days = LEDGER.finishedRetentionMs / (24 * 60 * MINUTE)
  assert.ok(days >= 1, 'harness: the retention in days: ' + days)
  const old = []
  try {
    for (const [name, ago] of [['past', days + 1], ['within', days - 1]]) {
      await clockAt(-ago * 24 * 60)
      old.push(await lostStart(await w.led('keep' + name), target))
    }
  } finally { await clockAt(0) }
  const [past, within] = old
  for (const { title } of old) assert.ok(storedStarts().includes(title), 'harness: stored: ' + title)
  await w.restart()
  await reconnected(target)
  assert.ok(await until(() => !storedStarts().includes(past.title), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'the old one is cleaned up')
  assert.ok(storedStarts().includes(within.title), 'the younger one stays')
  await lands(target, offer(target, past.worker, past.title), w.on.main, 'past the retention')
  await lands(target, offer(target, within.worker, within.title), w.on.P, 'within it')
})

test('C11-ST a start whose answer came leaves nothing behind: its title is not stored; after a restart another session with that title is main\'s and main answers it, and no new session is uncertain', OPTIONS, async () => {
  const target = await w.target('answered')
  const task = await w.led('answered')
  const title = marker('answered')
  const name = nameOf(target.view, RAW.sessionStart)
  await waitTools(w.h, task.sessionId, [name], 'the start tool')
  const out = await w.h.call('call', { sessionId: task.sessionId, name, via: 'definition', args: { folder: '/tmp/fbtest-lost', title, message: 'fbtest-lost', attachments: [], taskId: task.taskId } })
  assert.equal(out.value?.ok, true, 'harness: the start is answered: ' + json(out))
  assert.ok(await until(() => !storedStarts().includes(title), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'not stored')
  await w.restart()
  await reconnected(target)
  await mainAnswers(target, stranger(target, title), title, 'the same title')
  await mainAnswers(target, stranger(target, 'fbtest unrelated'), 'fbtest unrelated', 'another title')
})

// ------------------------------------------------------------------------------------------- C-R7

/** Main's allow of `request` is refused, nothing sent. */
async function refusedToMain(target, sessionId, request, where) {
  const { value, sent } = await mainCall(target, RAW.approvalAnswer, argsFor(RAW.approvalAnswer, sessionId, request))
  assert.deepEqual([value.code, sent], ['forbidden', []], where + ': ' + json(value))
}

for (const [name, spoke] of [['before its worker ever spoke', false], ['after its first request was the Project\'s, never attached', true]]) {
  test('C-R7-ST a DSH removed and added again after a lost start, ' + name + ': under the new target id the session with the exact title is still the Project\'s, main gets no record and may not answer; the owner\'s handover there makes it main\'s', OPTIONS, async () => {
    const target = await w.target('again' + spoke)
    const { worker, title } = await lostStart(await w.led('again' + spoke), target)
    if (spoke) await lands(target, offer(target, worker, title), w.on.P, 'under the old target')
    const again = await w.readd(target.fake, target.view)
    const request = requestId('r7')
    const events = [await lands(again, offer(again, worker, title, request), w.on.P, 'under the new target'), await lands(again, report(again, worker), w.on.P, 'a later event')]
    await w.never(events.map((event) => event.eventId), 'main')
    await refusedToMain(again, worker, request, 'under the new target')
    await lands(again, handoverEvent(again.fake, worker), w.on.main, 'the handover')
    await mainAnswers(again, worker, title, 'after the handover')
  })
}

test('C-R7-DT two DSHs that are both listed are never mixed: a lost start on the first, unmatched or already claimed, gives the second one\'s session of that title, or of that very id, to main, who answers it', OPTIONS, async () => {
  const [first, second] = [await w.target('listedone'), await w.target('listedtwo')]
  const open = await lostStart(await w.led('listedopen'), first)
  await mainAnswers(second, stranger(second, open.title), open.title, 'unmatched, that title')
  await lands(first, offer(first, open.worker, open.title), w.on.P, 'claimed on the first')
  second.fake.box.workers.add(open.worker)
  second.fake.box.titles.set(open.worker, open.title)
  await mainAnswers(second, open.worker, open.title, 'claimed, that id and title')
  await lands(first, report(first, open.worker), w.on.P, 'the first keeps its own')
})

// ------------------------------------------------------------------------------------------- C-R9

test('C-R9-ST one malformed record among the stored starts: core starts, the good one is still claimed, exactly one log line names the bad one, whose content is not lost (in place or set aside)', OPTIONS, async (t) => {
  const own = await lanesWorld('ps1w_badstart')
  t.after(() => own.stop().catch(() => {}))
  const shared = w
  w = own
  try {
    const target = await w.target('bad')
    const { worker, title } = await lostStart(await w.led('bad'), target)
    const { home } = w.h
    const [key, mark] = ['fbtest-bad-start', 'fbtest-bad-content']
    await w.restart(() => {
      const file = startsFile(home)
      const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
      assert.equal(Object.keys(stored.tables.starts).length, 1, 'harness: one good record')
      stored.tables.starts[key] = { [mark]: true }
      fs.writeFileSync(file, JSON.stringify(stored))
    })
    await reconnected(target)
    assert.ok(await until(async () => json(await w.h.call('logs', {})).includes(key), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'a log line names it')
    const named = (await w.h.call('logs', {})).filter((line) => String(line.text ?? json(line)).includes(key))
    assert.equal(named.length, 1, 'one log line names it: ' + json(named))
    const kept = fs.readdirSync(home, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.includes('fishball_core_starts')).some((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8').includes(mark))
    assert.ok(kept, 'its content is not lost')
    await lands(target, offer(target, worker, title), w.on.P, 'the good one')
  } finally { w = shared }
})

test('C-R1-BVA at most STARTS.kept unmatched starts, the oldest dropped first, stored ones too: 100 stored are all kept over a restart, of 101 the oldest goes; live, one more start drops the oldest', async () => {
  const root = path.join(import.meta.dirname, '..', '..', 'src', 'events')
  const { createStarts } = await importBound(path.join(root, 'starts.js'))
  const { STARTS } = await importBound(path.join(root, 'constants.js'))
  assert.ok(Number.isSafeInteger(STARTS.kept) && STARTS.kept > 0, 'STARTS.kept')
  const source = { targetId: 'fbtest-t', endpointEpoch: 'fbtest-e' }
  const now = () => 10_000_000
  const storeOf = (count) => {
    const rows = new Map(Array.from({ length: count }, (_, i) => ['s' + i, { targetId: source.targetId, taskId: 'task' + i, title: 'title ' + i, startedAt: now() - (count - i) * 1_000 }]))
    return { rows, all: () => [...rows].map(([id, start]) => ({ id, ...start })), record: async (id, start) => { rows.set(id, start) }, forget: async (id) => { rows.delete(id) } }
  }
  const claimed = (starts, i) => starts.lostTask(source, 'worker' + i, 'title ' + i, () => false)?.task?.taskId
  const make = (store) => createStarts({ settled() {}, titles: async () => new Map(), store, now })
  const full = storeOf(STARTS.kept)
  const atLimit = make(full)
  assert.equal(full.rows.size, STARTS.kept)
  assert.equal(claimed(atLimit, 0), 'task0', 'at the limit the oldest is kept')
  const over = storeOf(STARTS.kept + 1)
  const past = make(over)
  await Promise.resolve()
  assert.deepEqual([over.rows.size, over.rows.has('s0')], [STARTS.kept, false], 'past it the oldest is gone from the store')
  assert.equal(claimed(past, 0), undefined)
  assert.equal(claimed(past, 1), 'task1')
  const live = storeOf(STARTS.kept)
  const running = make(live)
  for (const n of ['a', 'b']) running.begin(source, 'live-' + n, 'live ' + n)({ answerLost: true })
  await Promise.resolve()
  assert.equal(live.rows.has('s0'), false, 'live: the oldest is dropped once more start')
  assert.equal(running.lostTask(source, 'worker-live', 'live b', () => false)?.task?.taskId, 'live-b', 'the newest is kept')
})

// ------------------------------------------------------------------------------------------- RV6 (the review of c2168c123)

test('RV6-S3-ST a lost start\'s session, claimed for the Project, then handed over to Fishball, then its DSH removed and added again: still main\'s, who answers and messages it, also after a restart', OPTIONS, async () => {
  const target = await w.target('s3')
  const { worker, title } = await lostStart(await w.led('s3'), target)
  await lands(target, offer(target, worker, title), w.on.P, 'claimed')
  await lands(target, handoverEvent(target.fake, worker), w.on.main, 'handed over')
  const again = await w.readd(target.fake, target.view)
  await mainAnswers(again, worker, title, 'added again')
  await sentByMain(again, RAW.sessionMessage, argsFor(RAW.sessionMessage, worker), 'added again')
  await w.restart()
  await reconnected(again)
  await mainAnswers(again, worker, title, 'after the restart')
})

/** Sessions of `target` nobody knew are main's: one with `title`, one with another, and one that raised nothing yet. */
async function strangersAreMains(target, title, where) {
  await mainAnswers(target, stranger(target, title), title, where + ', that title')
  await mainAnswers(target, stranger(target, 'fbtest unrelated'), 'fbtest unrelated', where + ', another title')
  await sentByMain(target, RAW.sessionMessage, argsFor(RAW.sessionMessage, stranger(target, title)), where + ', silent, that title')
}

test('RV6-S7-ST a DSH with a lost start is removed: another DSH, listed since before that start, gets none of it (main\'s sessions there, of that title too, are answered and messaged), also after a restart; the removed one added again after it: the worker is the Project\'s, also after one more restart', OPTIONS, async () => {
  const other = await w.target('s7known')
  const gone = await w.target('s7gone')
  const spoken = await lostStart(await w.led('s7a'), gone)
  const silent = await lostStart(await w.led('s7b'), gone)
  await w.remove(gone.view)
  await strangersAreMains(other, spoken.title, 'removed')
  await w.restart()
  await reconnected(other)
  await strangersAreMains(other, spoken.title, 'after the restart')
  const again = await w.readd(gone.fake, gone.view, { removed: true })
  await lands(again, offer(again, spoken.worker, spoken.title), w.on.P, 'added again')
  await strangersAreMains(other, silent.title, 'the other one, now that it is back')
  await w.restart()
  await reconnected(again)
  await lands(again, offer(again, silent.worker, silent.title), w.on.P, 'added again, after a restart')
})

test('RV6-S7-EP a listed DSH whose record tells no time of adding (an older version\'s) is not taken for the removed one: the session with the lost start\'s title is main\'s', OPTIONS, async () => {
  const gone = await w.target('s7old')
  const { title } = await lostStart(await w.led('s7old'), gone)
  const again = await w.readd(gone.fake, gone.view)
  let stripped = 0
  const strip = (value) => {
    if (value === null || typeof value !== 'object') return
    if (value.targetId === again.view.targetId && Object.hasOwn(value, 'addedAt')) { delete value.addedAt; stripped += 1 }
    for (const [key, item] of Object.entries(value)) {
      if (key === again.view.targetId && item !== null && typeof item === 'object' && Object.hasOwn(item, 'addedAt')) { delete item.addedAt; stripped += 1 }
      strip(item)
    }
  }
  const { home } = w.h
  await w.restart(() => {
    for (const entry of fs.readdirSync(home, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const file = path.join(entry.parentPath, entry.name)
      const text = fs.readFileSync(file, 'utf8')
      if (!text.includes('addedAt') || !text.includes(again.view.targetId)) continue
      const stored = JSON.parse(text)
      const before = stripped
      strip(stored)
      if (stripped > before) fs.writeFileSync(file, JSON.stringify(stored))
    }
  })
  assert.ok(stripped > 0, 'its stored record tells when it was added (addedAt)')
  await reconnected(again)
  await mainAnswers(again, stranger(again, title), title, 'no time of adding')
})

test('RV6-MUT-C08 a worker that spoke before its DSH was removed and added again, then a restart: still the Project\'s, main refused', OPTIONS, async () => {
  const target = await w.target('c08')
  const { worker, title } = await lostStart(await w.led('c08'), target)
  await lands(target, offer(target, worker, title), w.on.P, 'spoke')
  const again = await w.readd(target.fake, target.view)
  await w.restart()
  await reconnected(again)
  const request = requestId('c08')
  await lands(again, offer(again, worker, title, request), w.on.P, 'after the restart')
  await refusedToMain(again, worker, request, 'after the restart')
})

test('RV6-MUT-C05 a started worker whose attach the board refused, silent until its DSH was removed and added again: its first event is the Project\'s, and so is one after a restart; main refused', OPTIONS, async () => {
  const target = await w.target('c05')
  const task = await w.led('c05')
  const title = marker('undone')
  const name = nameOf(target.view, RAW.sessionStart)
  await waitTools(w.h, task.sessionId, [name], 'the start tool')
  await w.h.call('ps1wScript', { attach: [{ ok: false, code: 'TASK_STOPPED', field: 'taskId' }] })
  const out = await w.h.call('call', { sessionId: task.sessionId, name, via: 'definition', args: { folder: '/tmp/fbtest-lost', title, message: 'fbtest-lost', attachments: [], taskId: task.taskId } })
  assert.notEqual(out.value?.ok, true, 'harness: refused: ' + json(out))
  const worker = target.fake.box.lastStarted
  const again = await w.readd(target.fake, target.view)
  const request = requestId('c05')
  await lands(again, offer(again, worker, title, request), w.on.P, 'its first event')
  await refusedToMain(again, worker, request, 'its first event')
  await w.restart()
  await reconnected(again)
  await lands(again, report(again, worker), w.on.P, 'after a restart')
})
