/**
 * S04a (防止建卡中断丢失交接 / an interrupted task handoff must recover without duplicate briefs or reordered input),
 * fishball-core's half, in a real booted DSH with core (real Agents, presets, DSH's session persistence, session logs and
 * the scripted model; manager/task-handoff-world.mjs is the child side). Written from the split task's requirement and
 * the lead's planned public contract only; core's src/ is a black box.
 *
 * Planned public contract restated:
 * - taskSessions.reserve({requestId, position}) is synchronous and answers {sessionId} deterministically from the host
 *   requestId and the batch position.
 * - taskSessions.ensure({taskId, sessionId, requestId, position, brief}) answers {sessionId, admitted, state:
 *   'admitted'|'queued'}. It is idempotent and reentrant: it verifies the real persisted/live session record and the
 *   brief's history credential (user/message id 'fb_brief_' + taskId, source {kind:'fishball-task-brief', taskId},
 *   content exactly the brief). If the brief is already admitted it does NOT create, resume or deliver and answers
 *   admitted:true. If the session is missing it creates the original reserved sessionId; if it exists it resumes that
 *   original session with the same id, never a new random id. It binds the card through the held board port's
 *   bindTaskSession, delivers the brief once as the first ordinary message (never a second if pending/admitted), orders
 *   the brief before restored/later pending inputs and wakes the session. When core observes the brief admitted in
 *   session history it calls the port's optional briefAdmitted({taskId, sessionId, messageId}).
 * - While a task session has an armed pending handoff whose brief is not yet admitted, the task lane is held
 *   (reason 'brief-pending'): later queued records for that target are not handed over or admitted before the brief;
 *   after verified admission the gate clears and the driver delivers later records after the brief turn. Direct /
 *   restored pending inputs also order after the brief.
 *
 * Acceptance: S04a-2 (session id unchanged, brief precedes a later instruction inserted during recovery), S04a-3 (brief
 * landed in history, receipt incomplete, stop, retry twice: no extra brief and no stray running session), S04a-4 (same
 * batch two items at different progress, recovery fills only each item's own gap), S04a-1 replay semantics (same
 * request, no second brief/session).
 * Techniques: EP/BVA over requestId/position, state transitions of the brief (queued -> admitted -> replay) and task
 * lane (held brief-pending -> current), crash/restart over the same DSH profile home, and real session-log ordering.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'

const S04A = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'task-handoff-world.mjs'),
  home: 'fbtest-core-s04a',
  preset: 'fishball-task', briefKind: 'fishball-task-brief', briefPrefix: 'fb_brief_',
  userMessage: 'user/message', runtimeKind: 'runtime-context', role: 'user', idle: 'idle',
  /** Harness waits only (the wake driver's quiet window is real time here). */
  wait: Object.freeze({ ms: 30_000, pollMs: 25, quietMs: 400 }),
})
const OPTIONS = Object.freeze({ timeout: 240_000 })
const json = (value) => JSON.stringify(value)
const short = () => crypto.randomUUID().slice(0, 8)
const marker = (label) => 's04a:' + label + ':' + crypto.randomUUID()
const taskIdOf = (label) => 'fbtest-s04a-' + label + '-' + short()
const requestIdOf = (label) => 'fbtest-s04a-request-' + label + '-' + short()
const text = (value) => ({ type: 'text', text: value })
const count = (haystack, needle) => String(haystack ?? '').split(needle).length - 1

/** A brief of three text blocks (multi-line and unicode); `mark` appears only in the first block. */
function briefOf(label) {
  const mark = marker(label)
  return { mark, blocks: [text('Fishball task brief ' + mark + '\nGoal: do ' + label), text('\n验收 second block\n'), text('  trailing block ' + label + '  ')] }
}
const expectedBriefMessage = (taskId, blocks) => ({ id: S04A.briefPrefix + taskId, role: S04A.role, content: blocks, source: { kind: S04A.briefKind, taskId } })
const userMessages = (events) => events.filter((event) => event.type === S04A.userMessage)
const briefsOf = (events) => userMessages(events).filter((event) => event.data?.source?.kind === S04A.briefKind)
const ordinaryUsers = (events) => userMessages(events).filter((event) => event.data?.source?.kind !== S04A.runtimeKind)
const dataText = (event) => JSON.stringify(event?.data?.content ?? '')

const W = { home: null, h: null }
const call = (op, args) => W.h.call(op, args)
/** The real task board row is disabled here: this world owns the task-port stand-in and tests core's half alone. */
const BOARD_OFF = Object.freeze({ id: 'fishball-taskboard', disabled: true })
async function boot() { W.h = await bootCore(W.home, { extension: S04A.extension, overlay: [BOARD_OFF] }) }
before(async () => {
  W.home = newHome(S04A.home)
  await boot()
})
after(async () => {
  await W.h?.stop().catch(() => {})
  W.h = null
  removeHome(W.home, S04A.home)
})
/** Hard stop (the DSH process is killed without a shutdown) and a new DSH process over the same profile home. */
async function hardRestart() {
  assert.ok(W.h, 'harness: a world is running')
  await W.h.kill()
  W.h = null
  await boot()
}

async function waitFor(predicate, label, ms = S04A.wait.ms) {
  let last
  const ok = await until(async () => { last = await predicate(); return Boolean(last) }, ms, S04A.wait.pollMs)
  assert.ok(ok, label)
  return last
}
const reserveOf = (requestId, position) => call('s04aReserve', { requestId, position })
const ensureOf = (request) => call('s04aEnsure', { request })
const portState = () => call('s04aPortState')
const logOf = (sessionId) => call('logEvents', { sessionId })
const requestsOf = (sessionId, from = 0) => call('requests', { sessionId, from })
const setPort = async (options) => assert.deepEqual(await call('s04aPort', options), { ok: true }, 'harness: port ' + json(options))
const headerOf = (sessionId) => call('header', { sessionId })

/** The brief is the first non-runtime user message, with exactly the contract's credential and blocks, and only one brief exists. */
function assertFirstBrief(events, taskId, brief, where) {
  const briefs = briefsOf(events)
  assert.equal(briefs.length, 1, where + ': exactly one brief message: ' + json(briefs.map((event) => event.data?.source)))
  const first = ordinaryUsers(events)[0]
  assert.ok(first, where + ': a non-runtime user message exists')
  const message = first.data
  assert.deepEqual({ id: message.id, role: message.role, content: message.content, source: message.source }, expectedBriefMessage(taskId, brief.blocks), where + ': the first ordinary message is exactly the brief')
  assert.equal(first.type, S04A.userMessage, where + ': admitted as user/message')
  return first
}

test('S04A-CORE-1 reserve({requestId, position}) is synchronous and deterministic from requestId and batch position', OPTIONS, async () => {
  const requestId = requestIdOf('reserve')
  const first = await reserveOf(requestId, 0)
  assert.equal(first.status, 'fulfilled', 'reserve fulfilled: ' + json(first))
  assert.equal(first.thenable, false, 'reserve is synchronous (answers a plain value, not a promise)')
  assert.equal(typeof first.value?.sessionId, 'string', 'answers {sessionId}: ' + json(first.value))
  assert.ok(first.value.sessionId.length > 0, 'non-blank sessionId')
  const again = await reserveOf(requestId, 0)
  assert.equal(again.status, 'fulfilled', 'reserve again: ' + json(again))
  assert.equal(again.value.sessionId, first.value.sessionId, 'same requestId + position gives the same sessionId')
  const nextPosition = await reserveOf(requestId, 1)
  assert.equal(nextPosition.status, 'fulfilled', 'reserve position 1: ' + json(nextPosition))
  assert.notEqual(nextPosition.value.sessionId, first.value.sessionId, 'a different position gives a different sessionId')
  const otherRequest = await reserveOf(requestIdOf('reserve-other'), 0)
  assert.equal(otherRequest.status, 'fulfilled', 'reserve other request: ' + json(otherRequest))
  assert.notEqual(otherRequest.value.sessionId, first.value.sessionId, 'a different requestId gives a different sessionId')
})

test('S04A-CORE-2 ensure creates the original reserved Session, binds before delivering, admits exactly one credential-exact first ordinary brief and reports its admission to the board port', OPTIONS, async () => {
  await setPort({ kind: 'ok' })
  const taskId = taskIdOf('fresh')
  const requestId = requestIdOf('fresh')
  const brief = briefOf('fresh')
  const reserved = await reserveOf(requestId, 0)
  assert.equal(reserved.status, 'fulfilled', 'precondition: reserve: ' + json(reserved))
  const sessionId = reserved.value.sessionId
  const from = await call('s04aRequestCount')
  const out = await ensureOf({ taskId, sessionId, requestId, position: 0, brief: brief.blocks })
  assert.equal(out.status, 'fulfilled', 'ensure fulfilled: ' + json(out))
  assert.equal(out.value?.sessionId, sessionId, 'ensure answers the original reserved sessionId')
  assert.equal(out.value?.admitted, false, 'a fresh brief is not yet admitted when ensure answers (queued)')
  assert.equal(out.value?.state, 'queued', 'fresh ensure state queued')
  const bound = (await portState()).calls.filter((entry) => entry.taskId === taskId)
  assert.equal(bound.length, 1, 'one bindTaskSession for the card')
  assert.deepEqual(bound[0].args, { taskId, taskSessionId: sessionId }, 'bind uses exactly the task and reserved Session')
  assert.equal(bound[0].argCount, 1, 'bindTaskSession called with one argument object')
  assert.equal(bound[0].live, true, 'the Agent is live at bind')
  assert.equal(bound[0].briefsAtBind, 0, 'no brief is in the session history before the bind')
  assert.equal(bound[0].result?.ok, true, 'bind answered ok')
  const header = await headerOf(sessionId)
  assert.ok(header, 'the Session has a durable header under the reserved id')
  assert.equal(header.agentPreset, S04A.preset, 'ordinary fishball-task Session')
  assert.equal(header.id ?? sessionId, sessionId, 'header id is the reserved id')
  await waitFor(async () => briefsOf(await logOf(sessionId)).length === 1, 'the brief reached the session history')
  const events = await logOf(sessionId)
  assertFirstBrief(events, taskId, brief, 'fresh ensure')
  const admitted = await waitFor(async () => (await portState()).briefAdmittedCalls.find((entry) => entry.args?.taskId === taskId), 'briefAdmitted reported to the board')
  assert.deepEqual(admitted.args, { taskId, sessionId, messageId: S04A.briefPrefix + taskId }, 'briefAdmitted carries the task, Session and brief message id')
  assert.equal(typeof admitted.answer?.ok, 'boolean', 'port answer read')
  const requests = await waitFor(async () => { const list = await requestsOf(sessionId, from); return list.length ? list : null }, 'the brief reached the model')
  await call('s04aIdle', { sessionId })
  for (const [index, request] of requests.entries()) {
    assert.equal(count(request.texts, brief.mark), 1, 'request ' + index + ': the brief appears once in the conversation')
  }
})

test('S04A-CORE-3 ensure on an admitted brief is idempotent: admitted:true with the same Session, no second brief, no new Agent or model turn, and each retry reports the admission again so an incomplete board receipt can settle', OPTIONS, async () => {
  await setPort({ kind: 'ok' })
  const taskId = taskIdOf('replay')
  const requestId = requestIdOf('replay')
  const brief = briefOf('replay')
  const reserved = await reserveOf(requestId, 0)
  const sessionId = reserved.value.sessionId
  const first = await ensureOf({ taskId, sessionId, requestId, position: 0, brief: brief.blocks })
  assert.equal(first.status, 'fulfilled', 'precondition: ensure: ' + json(first))
  await waitFor(async () => briefsOf(await logOf(sessionId)).length === 1 && (await portState()).briefAdmittedCalls.some((entry) => entry.args?.taskId === taskId), 'precondition: brief admitted and reported')
  await call('s04aIdle', { sessionId })
  const agentsBefore = (await call('s04aAgents')).map((agent) => agent.id).sort()
  const requestsBefore = await call('s04aRequestCount')
  const reportsBefore = (await portState()).briefAdmittedCalls.filter((entry) => entry.args?.taskId === taskId).length
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const out = await ensureOf({ taskId, sessionId, requestId, position: 0, brief: brief.blocks })
    assert.equal(out.status, 'fulfilled', 'attempt ' + attempt + ' fulfilled: ' + json(out))
    assert.equal(out.value?.sessionId, sessionId, 'attempt ' + attempt + ': same Session id, never a new one')
    assert.equal(out.value?.admitted, true, 'attempt ' + attempt + ': admitted true')
    assert.equal(out.value?.state, 'admitted', 'attempt ' + attempt + ': state admitted')
  }
  await sleep(S04A.wait.quietMs)
  const events = await logOf(sessionId)
  assertFirstBrief(events, taskId, brief, 'replay twice')
  assert.deepEqual((await call('s04aAgents')).map((agent) => agent.id).sort(), agentsBefore, 'no new Agent was created or resumed')
  assert.equal(await call('s04aRequestCount'), requestsBefore, 'no new model request/turn was started')
  const reports = (await portState()).briefAdmittedCalls.filter((entry) => entry.args?.taskId === taskId)
  assert.ok(reports.length > reportsBefore, 'admitted retries reported the admission to the board again so its receipt can settle')
  for (const report of reports) assert.deepEqual(report.args, { taskId, sessionId, messageId: S04A.briefPrefix + taskId }, 'every report carries the same exact credentials')
})

test('S04A-CORE-4 a later queued record inserted during the handoff waits for the verified brief admission and is admitted after the brief turn, after the brief in history; the brief appears once', OPTIONS, async () => {
  const later = { key: 'fbtest-s04a-later-' + short(), marker: marker('later') }
  await setPort({ kind: 'ok', later })
  const taskId = taskIdOf('later')
  const requestId = requestIdOf('later')
  const brief = briefOf('later')
  const reserved = await reserveOf(requestId, 0)
  const sessionId = reserved.value.sessionId
  const from = await call('s04aRequestCount')
  const out = await ensureOf({ taskId, sessionId, requestId, position: 0, brief: brief.blocks })
  assert.equal(out.status, 'fulfilled', 'ensure fulfilled: ' + json(out))
  assert.equal(out.value?.sessionId, sessionId, 'same Session')
  const bind = (await portState()).calls.find((entry) => entry.taskId === taskId)
  assert.equal(bind?.laterQueued, true, 'harness: the later record was queued during the bind: ' + json(bind))
  assert.equal(bind?.hookError, null, 'no hook error: ' + json(bind?.hookError))
  const laterEvents = await waitFor(async () => {
    const events = await logOf(sessionId)
    const found = ordinaryUsers(events).filter((event) => dataText(event).includes(later.marker))
    return found.length ? { events, found } : null
  }, 'the later record was admitted to the Session history')
  const briefs = briefsOf(laterEvents.events)
  assert.equal(briefs.length, 1, 'exactly one brief')
  const firstOrdinary = ordinaryUsers(laterEvents.events)[0]
  assert.equal(firstOrdinary.data?.id, S04A.briefPrefix + taskId, 'brief is the first ordinary user message')
  const briefEvent = briefs[0]
  const laterEvent = laterEvents.found[0]
  assert.ok(briefEvent.seq < laterEvent.seq, 'the brief precedes the later instruction in history: ' + json({ brief: briefEvent.seq, later: laterEvent.seq }))
  assert.equal(laterEvents.found.length, 1, 'the later instruction admitted once')
  await waitFor(async () => (await requestsOf(sessionId, from)).some((request) => String(request.texts).includes(later.marker)), 'the later instruction reached the model after the brief')
  await call('s04aIdle', { sessionId })
  const requests = await requestsOf(sessionId, from)
  assert.ok(requests.length >= 2, 'the later record was delivered after the brief turn (a later request): ' + json(requests.map((request) => ({ count: request.messageCount, later: count(request.texts, later.marker), brief: count(request.texts, brief.mark) }))))
  assert.equal(count(requests[0].texts, brief.mark), 1, 'the first request carries the brief once')
  assert.equal(count(requests[0].texts, later.marker), 0, 'the later record is not handed over before the brief is admitted/its first turn')
  for (const [index, request] of requests.entries()) {
    assert.equal(count(request.texts, brief.mark), 1, 'request ' + index + ': brief once, never duplicated')
    if (count(request.texts, later.marker) > 0) {
      assert.ok(String(request.texts).indexOf(brief.mark) < String(request.texts).indexOf(later.marker), 'request ' + index + ': brief precedes the later instruction in model input')
    }
  }
  const admitted = (await portState()).briefAdmittedCalls.find((entry) => entry.args?.taskId === taskId)
  assert.deepEqual(admitted?.args, { taskId, sessionId, messageId: S04A.briefPrefix + taskId }, 'briefAdmitted carried the exact credentials')
})

test('S04A-CORE-5 a direct pending input inserted during recovery is admitted after the brief in the same Session, and the brief stays first', OPTIONS, async () => {
  const direct = { marker: marker('direct') }
  await setPort({ kind: 'ok', direct })
  const taskId = taskIdOf('direct')
  const requestId = requestIdOf('direct')
  const brief = briefOf('direct')
  const reserved = await reserveOf(requestId, 0)
  const sessionId = reserved.value.sessionId
  const from = await call('s04aRequestCount')
  const out = await ensureOf({ taskId, sessionId, requestId, position: 0, brief: brief.blocks })
  assert.equal(out.status, 'fulfilled', 'ensure fulfilled: ' + json(out))
  assert.equal(out.value?.sessionId, sessionId, 'same Session id')
  const bind = (await portState()).calls.find((entry) => entry.taskId === taskId)
  assert.equal(bind?.directSteered, true, 'harness: the direct input was inserted during the bind: ' + json(bind))
  assert.equal(bind?.hookError, null, 'no hook error: ' + json(bind?.hookError))
  const admitted = await waitFor(async () => {
    const events = await logOf(sessionId)
    const directUsers = ordinaryUsers(events).filter((event) => dataText(event).includes(direct.marker))
    return briefsOf(events).length && directUsers.length ? { events, directEvent: directUsers[0] } : null
  }, 'both the brief and the direct input were admitted to the Session history')
  const briefEvent = assertFirstBrief(admitted.events, taskId, brief, 'direct during recovery')
  assert.ok(briefEvent.seq < admitted.directEvent.seq, 'the brief precedes the direct input in history: ' + json({ brief: briefEvent.seq, direct: admitted.directEvent.seq }))
  assert.equal(admitted.events.filter((event) => event.type === S04A.userMessage && dataText(event).includes(direct.marker)).length, 1, 'the direct input admitted once')
  await waitFor(async () => (await requestsOf(sessionId, from)).some((request) => String(request.texts).includes(direct.marker)), 'the direct input reached the model')
  await call('s04aIdle', { sessionId })
  const requests = await requestsOf(sessionId, from)
  assert.ok(requests.length > 0, 'the brief/direct reached the model')
  assert.equal(count(requests[0].texts, brief.mark), 1, 'the first request carries the brief once')
  for (const [index, request] of requests.entries()) {
    assert.equal(count(request.texts, brief.mark), 1, 'request ' + index + ': brief once')
    if (count(request.texts, direct.marker) > 0) {
      assert.ok(String(request.texts).indexOf(brief.mark) < String(request.texts).indexOf(direct.marker), 'request ' + index + ': brief precedes the direct input')
    }
  }
})

test('S04A-CORE-6 crash recovery: an admitted brief is not recreated or delivered again (two retries), no stray running Session appears, and an interrupted item resumes its original Session with the brief before a later instruction inserted during recovery (S04a-2, S04a-3, S04a-4)', OPTIONS, async () => {
  await setPort({ kind: 'ok' })
  const requestId = requestIdOf('crash')
  const taskA = taskIdOf('crash-a')
  const taskB = taskIdOf('crash-b')
  const briefA = briefOf('crash-a')
  const briefB = briefOf('crash-b')
  const resA = await reserveOf(requestId, 0)
  const resB = await reserveOf(requestId, 1)
  const sidA = resA.value.sessionId
  const sidB = resB.value.sessionId
  const requestY = requestIdOf('crash-y')
  const taskY = taskIdOf('crash-y')
  const briefY = briefOf('crash-y')
  const resY = await reserveOf(requestY, 0)
  const sidY = resY.value.sessionId
  // Before the crash: A and Y complete their briefs (same batch as B for A; separate request for Y).
  const outA = await ensureOf({ taskId: taskA, sessionId: sidA, requestId, position: 0, brief: briefA.blocks })
  assert.equal(outA.status, 'fulfilled', 'precondition: ensure A: ' + json(outA))
  await waitFor(async () => briefsOf(await logOf(sidA)).length === 1 && (await portState()).briefAdmittedCalls.some((entry) => entry.args?.taskId === taskA), 'precondition: A brief admitted and reported')
  await call('s04aIdle', { sessionId: sidA })
  const outY = await ensureOf({ taskId: taskY, sessionId: sidY, requestId: requestY, position: 0, brief: briefY.blocks })
  assert.equal(outY.status, 'fulfilled', 'precondition: ensure Y: ' + json(outY))
  await waitFor(async () => briefsOf(await logOf(sidY)).length === 1 && (await portState()).briefAdmittedCalls.some((entry) => entry.args?.taskId === taskY), 'precondition: Y brief admitted and reported')
  await call('s04aIdle', { sessionId: sidY })
  const sessionsBefore = (await call('s04aSessions')).map((session) => session.id)
  assert.ok(sessionsBefore.includes(sidA), 'precondition: A persisted under its reserved id')
  assert.ok(sessionsBefore.includes(sidY), 'precondition: Y persisted under its reserved id')
  // B is interrupted during its bind, before the brief is delivered.
  await setPort({ kind: 'ok', hangTask: taskB })
  const started = await call('s04aEnsureStart', { key: 'b', request: { taskId: taskB, sessionId: sidB, requestId, position: 1, brief: briefB.blocks } })
  assert.equal(started.started, true, 'precondition: B ensure started')
  const hung = await waitFor(async () => { const calls = (await portState()).calls; return calls.find((entry) => entry.taskId === taskB && entry.result === 'hung') ?? null }, 'precondition: B reached its bind and the process is interrupted there')
  assert.equal(hung.briefsAtBind, null, 'interrupted before bind completed; no brief delivered')
  assert.deepEqual(briefsOf(await logOf(sidB)), [], 'precondition: no brief in B history before the stop')
  // Hard stop, then a new DSH process over the same home (the port stand-in and its memory are gone).
  await hardRestart()
  assert.equal((await reserveOf(requestId, 0)).value.sessionId, sidA, 'reserve stays deterministic for A across the restart')
  assert.equal((await reserveOf(requestId, 1)).value.sessionId, sidB, 'reserve stays deterministic for B across the restart')
  assert.equal((await reserveOf(requestY, 0)).value.sessionId, sidY, 'reserve stays deterministic for Y across the restart')
  const later = { key: 'fbtest-s04a-later-' + short(), marker: marker('crash-later') }
  await setPort({ kind: 'ok', later, laterTask: taskB })
  const sessionsAtBoot = (await call('s04aSessions')).map((session) => session.id)
  // S04a-3: Y's brief landed before the stop; retrying twice appends nothing and creates no running Session.
  const requestsYBefore = (await call('s04aRequestCount'))
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const out = await ensureOf({ taskId: taskY, sessionId: sidY, requestId: requestY, position: 0, brief: briefY.blocks })
    assert.equal(out.status, 'fulfilled', 'Y retry ' + attempt + ' fulfilled: ' + json(out))
    assert.equal(out.value?.sessionId, sidY, 'Y retry ' + attempt + ': same original Session id')
    assert.equal(out.value?.admitted, true, 'Y retry ' + attempt + ': admitted true')
    assert.equal(out.value?.state, 'admitted', 'Y retry ' + attempt + ': state admitted')
  }
  assertFirstBrief(await logOf(sidY), taskY, briefY, 'Y retry twice after restart')
  const agentsAfterY = (await call('s04aAgents')).map((agent) => agent.id)
  assert.ok(!agentsAfterY.includes(sidY), 'Y retry started no Agent (no stray running Session): ' + json(agentsAfterY))
  assert.equal(await call('s04aRequestCount'), requestsYBefore, 'Y retry started no model request')
  const reportsY = (await portState()).briefAdmittedCalls.filter((entry) => entry.args?.taskId === taskY)
  assert.ok(reportsY.length >= 1, 'a retry after the restart reports Y\'s landed brief to the board again so its journal can settle')
  for (const report of reportsY) assert.deepEqual(report.args, { taskId: taskY, sessionId: sidY, messageId: S04A.briefPrefix + taskY }, 'Y report credentials')
  // S04a-4: A (same batch, admitted before the stop) is a complete item: it is not created, resumed or delivered again.
  const outAAfter = await ensureOf({ taskId: taskA, sessionId: sidA, requestId, position: 0, brief: briefA.blocks })
  assert.equal(outAAfter.status, 'fulfilled', 'A after restart fulfilled: ' + json(outAAfter))
  assert.deepEqual(outAAfter.value, { sessionId: sidA, admitted: true, state: 'admitted' }, 'A is already admitted')
  assertFirstBrief(await logOf(sidA), taskA, briefA, 'A after restart')
  assert.ok(!(await call('s04aAgents')).map((agent) => agent.id).includes(sidA), 'A was not resumed as a running Session')
  // S04a-2: B (same batch, interrupted after bind before delivery) resumes its original Session; the later instruction
  // inserted during recovery is held until the brief is admitted and comes after the brief in history and model input.
  const fromB = await call('s04aRequestCount')
  const outB = await ensureOf({ taskId: taskB, sessionId: sidB, requestId, position: 1, brief: briefB.blocks })
  assert.equal(outB.status, 'fulfilled', 'B recovery fulfilled: ' + json(outB))
  assert.equal(outB.value?.sessionId, sidB, 'B keeps its original reserved Session id (never a random new one)')
  assert.equal(outB.value?.admitted, false, 'B brief was queued, not admitted at return')
  assert.equal(outB.value?.state, 'queued', 'B state queued')
  const bindB = (await portState()).calls.find((entry) => entry.taskId === taskB && entry.result?.ok === true)
  assert.ok(bindB, 'B bound on recovery: ' + json((await portState()).calls))
  assert.equal(bindB.laterQueued, true, 'harness: later instruction queued during B recovery: ' + json(bindB))
  assert.equal(bindB.hookError, null, 'no hook error: ' + json(bindB.hookError))
  const laterEvents = await waitFor(async () => {
    const events = await logOf(sidB)
    const found = ordinaryUsers(events).filter((event) => dataText(event).includes(later.marker))
    return briefsOf(events).length && found.length ? { events, found } : null
  }, 'B brief and later instruction admitted after recovery')
  const briefEvent = assertFirstBrief(laterEvents.events, taskB, briefB, 'B recovery')
  assert.ok(briefEvent.seq < laterEvents.found[0].seq, 'B brief precedes the later instruction in history: ' + json({ brief: briefEvent.seq, later: laterEvents.found[0].seq }))
  assert.equal(laterEvents.found.length, 1, 'later instruction admitted once')
  await waitFor(async () => (await requestsOf(sidB, fromB)).some((request) => String(request.texts).includes(later.marker)), 'B later instruction reached the model')
  await call('s04aIdle', { sessionId: sidB })
  const requestsB = await requestsOf(sidB, fromB)
  assert.ok(requestsB.length >= 2, 'B later instruction was delivered after the brief turn: ' + json(requestsB.map((request) => ({ later: count(request.texts, later.marker), brief: count(request.texts, briefB.mark) }))))
  assert.equal(count(requestsB[0].texts, briefB.mark), 1, 'B first request carries the brief once')
  assert.equal(count(requestsB[0].texts, later.marker), 0, 'B later instruction is not in the brief turn')
  for (const [index, request] of requestsB.entries()) {
    assert.equal(count(request.texts, briefB.mark), 1, 'B request ' + index + ': brief once')
    if (count(request.texts, later.marker) > 0) assert.ok(String(request.texts).indexOf(briefB.mark) < String(request.texts).indexOf(later.marker), 'B request ' + index + ': brief before later instruction')
  }
  const agentsAfterB = (await call('s04aAgents')).map((agent) => agent.id)
  assert.ok(agentsAfterB.includes(sidB), 'B is the live task Session')
  assert.ok(!agentsAfterB.includes(sidA), 'A is not a stray running Session')
  assert.ok(!agentsAfterB.includes(sidY), 'Y is not a stray running Session')
  // No stray persisted task Session was created: the only new ids after the restart are among the reserved ones.
  const sessionsAfter = (await call('s04aSessions')).map((session) => session.id)
  const added = sessionsAfter.filter((id) => !sessionsAtBoot.includes(id))
  assert.ok(added.every((id) => [sidA, sidB, sidY].includes(id)), 'no stray persisted Session: ' + json({ sessionsAtBoot, added }))
  assert.ok(sessionsAfter.includes(sidB), 'B persisted under its original reserved id')
  // Retrying B once more answers admitted and appends no second brief.
  const againB = await ensureOf({ taskId: taskB, sessionId: sidB, requestId, position: 1, brief: briefB.blocks })
  assert.equal(againB.status, 'fulfilled', 'B replay fulfilled: ' + json(againB))
  assert.equal(againB.value?.sessionId, sidB, 'B replay same Session id')
  assert.equal(againB.value?.admitted, true, 'B replay admitted true')
  assert.equal(againB.value?.state, 'admitted', 'B replay state admitted')
  assertFirstBrief(await logOf(sidB), taskB, briefB, 'B replay after admission')
  assert.ok(!(await call('s04aAgents')).map((agent) => agent.id).includes(sidA), 'still no A running Session')
  assert.ok(!(await call('s04aAgents')).map((agent) => agent.id).includes(sidY), 'still no Y running Session')
})
