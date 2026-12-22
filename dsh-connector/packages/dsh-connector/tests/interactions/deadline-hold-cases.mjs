/**
 * RC4-HOLD: a managed session's question carrying DSH 0.3.0-rc.4's Host deadline (`request.timeout.id`) is
 * held by the connector, so the deadline does not expire it while the principal holds it. Requirements
 * (the lead's brief for the rc.4 fix, 2026-12-19):
 * R1 managed + timeout.id → `userQuestions.holdTimeout(req.agent, req.timeout.id)` right after the
 *    attachWait step, before the request is passed on; the question stays open past timeoutMs and the
 *    principal's question_answer (or the user's card) settles it; it is offered as a `question` event.
 * R2 unmanaged → holdTimeout is never called; the deadline applies (ASK_TIMED_OUT).
 * R3 no timeout (untimed, or ask_user_question's own wait.timed) → holdTimeout is never called.
 * R4 holdTimeout absent (rc.2) → routing as usual, no warning.
 * R5 holdTimeout throws → one warning logger.warn('%s (%s)', "domain: a question's Host deadline could not be held",
 *    <the thrown error's code>); the question still routes.
 *    A false return is no error (no warning).
 *
 * SIMULATED (deadline-hold-extension.mjs): the installed SDK is rc.2, which has no deadline and no
 * holdTimeout. DSH's side is simulated: the request is dispatched by rc.2's real userQuestions.ask with
 * `timeout: {id}` added, a test timer aborts it with ASK_TIMED_OUT after timeoutMs unless the stubbed
 * holdTimeout held that id. REAL: DSH's waterfall, the connector (unchanged, not read), its MCP surface
 * to a paired principal, the session's own card stand-in after the connector, ask_user_question.
 *
 * RV-C3 (the formal review of 2026-12-22, #3): a batch in which any question asks for an approval (intent.kind 'approval',
 * DSH's computer use) is the owner's alone: never offered to the managing principal, its deadline not held (R1 is for
 * the other questions), the session's own card unchanged and answerable there.
 *
 * Techniques: Decision Table (managed × timeout × holdTimeout behaviour), State Transition (open → past
 * the deadline → answered / timed out), BVA (observed at twice the deadline), EP (approval with
 * intent vs notice without intent; principal vs user answering).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { EVENT_TYPE, FIXTURE, IX, WORLD } from 'dsh-connector-test-helpers/connector-world/interactions-constants'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import {
  batchOf, cardOf, eventually, free, listed, managed, ofType, pending, principal, qAnswer, questioned, quiet, resultOf, session, sleep, tok, waitEvents, world,
} from 'dsh-connector-test-helpers/connector-world/interactions'
import { CUA, DEADLINE } from './deadline-hold-constants.mjs'

const M = DEADLINE.mode
const accepted = { ok: true, accepted: true }
const dlWorld = (sdk) => world(sdk, DEADLINE.scenario, { [WORLD.envKey]: path.join(import.meta.dirname, DEADLINE.extensionFile) })

/** Sets the holdTimeout stub (restored to rc.2's absent method after the case). */
async function mode(t, w, m) {
  t.after(() => w.call('deadlineMode', { mode: M.absent }))
  assert.equal(await w.call('deadlineMode', { mode: m }), m !== M.absent, 'harness: holdTimeout stub ' + m)
}
/** The connector-style warnings ('%s (%s)', line, code) logged since `from` log lines. */
const warnsSince = async (w, from) => (await w.call('logs')).slice(from).filter((l) => l.text.startsWith(DEADLINE.warnFormat + ' '))

/** Asks `questions` in `sid` (with an rc.4 deadline of `timeoutMs` when given); returns the ask id and, when `p` manages it, the question event. */
async function ask(w, sid, questions, text, { p, timeoutMs } = {}) {
  const seen = p ? new Set((await pending(p.client)).map((e) => e.eventId)) : null
  const { id } = await w.call('deadlineAsk', { sessionId: sid, questions, ...(timeoutMs !== undefined ? { timeoutMs } : {}) })
  let card
  assert.ok(await eventually(async () => { card = (await w.call('cards', { sessionId: sid })).find((c) => c.state === IX.card.open && JSON.stringify(c.questions).includes(text)); return card }), 'the session\'s own card did not open')
  if (!p) return { id, sid, card }
  const event = await waitEvents(p.client, (e) => ofType(e, EVENT_TYPE.question).find((x) => !seen.has(x.eventId) && JSON.stringify(x.payload.questions ?? []).includes(text)), 'a question event for ' + text)
  return { id, sid, card, event, d: event.payload, offer: event.offer }
}
const state = (w, r) => w.call('deadlineState', { id: r.id })
async function settled(w, r) {
  let s
  assert.ok(await eventually(async () => { s = await state(w, r); return s.settled }), 'the ask never settled')
  return s
}
/** Past twice the deadline: not timed out, unsettled, its card open. */
async function assertStillOpenPastDeadline(w, r) {
  await sleep(DEADLINE.shortMs * DEADLINE.pastFactor)
  await quiet()
  const s = await state(w, r)
  assert.deepEqual([s.fired, s.settled, s.error], [false, false, null], 'the deadline ended a held question: ' + JSON.stringify(s))
  assert.equal((await cardOf(w, r)).state, IX.card.open, 'the card closed')
}
/** Exactly one holdTimeout call, for this session's agent and this deadline id, made before the card opened. */
async function assertHeldOnce(w, r, { result = true } = {}) {
  const calls = await w.call('holdCalls')
  assert.equal(calls.length, 1, 'holdTimeout calls: ' + JSON.stringify(calls))
  const s = await state(w, r)
  assert.deepEqual([calls[0].agentId, calls[0].id], [r.sid, r.id], 'holdTimeout was not called with (req.agent, req.timeout.id)')
  assert.equal(calls[0].cardsAtCall, s.cardsAtStart, 'holdTimeout was called after the request was passed on to the card')
  if (result !== undefined) assert.equal(calls[0].result, result)
}
const noHoldCalls = async (w) => assert.deepEqual(await w.call('holdCalls'), [], 'holdTimeout was called')
/** The principal answers; the ask resolves with exactly that batch; the card closes. */
async function principalAnswers(w, p, r, answers) {
  assert.deepEqual(await qAnswer(p, r, { answers }), accepted)
  const s = await settled(w, r)
  assert.equal(s.error, null, JSON.stringify(s.error))
  assert.deepEqual(s.answer?.answers, answers)
  assert.ok(await eventually(async () => (await cardOf(w, r)).state !== IX.card.open), 'the card stayed open')
}

export function registerDeadlineHoldCases(sdk) {
  const setup = async (t, m, { manage = true, preset = IX.preset.bare } = {}) => {
    const w = await dlWorld(sdk)
    const p = await principal(t, w)
    await mode(t, w, m)
    const sid = manage ? await managed(w, p, preset) : await session(w, preset)
    return { w, p, sid }
  }

  row(sdk, 'RC4-HOLD-01', 'DT/ST (managed, a question without intent, timeoutMs, holdTimeout holds; the principal answers)', 'one question event; holdTimeout(agent, timeout.id) once, before the card; still open at twice timeoutMs; the principal\'s answer is the ask\'s result', async (t) => {
    const { w, p, sid } = await setup(t, M.hold)
    const name = tok('app')
    const r = await ask(w, sid, CUA.notice(name), name, { p, timeoutMs: DEADLINE.shortMs })
    assert.equal(r.event.type, EVENT_TYPE.question)
    assert.equal(r.d.questions[0].id, CUA.notice(name)[0].id)
    await assertHeldOnce(w, r)
    await assertStillOpenPastDeadline(w, r)
    await principalAnswers(w, p, r, CUA.noticeAnswer)
  })

  row(sdk, 'RC4-HOLD-02', 'EP/ST (managed, first-use notice: one question, no intent, timeoutMs; the user answers in the card)', 'offered as a question event; held once; still open at twice timeoutMs; the user\'s card answer is the ask\'s result', async (t) => {
    const { w, p, sid } = await setup(t, M.hold)
    const text = tok('notice')
    const r = await ask(w, sid, CUA.notice(text), text, { p, timeoutMs: DEADLINE.shortMs })
    await assertHeldOnce(w, r)
    await assertStillOpenPastDeadline(w, r)
    assert.equal(await w.call('cardAnswer', { sessionId: sid, answers: CUA.noticeAnswer }), true)
    const s = await settled(w, r)
    assert.deepEqual([s.error, s.answer?.answers], [null, CUA.noticeAnswer])
  })

  row(sdk, 'RC4-HOLD-03', 'DT (unmanaged session, approval with timeoutMs; control)', `holdTimeout never called; no question event; the deadline ends it: ${DEADLINE.timedOutCode}, the card closes`, async (t) => {
    const { w, p, sid } = await setup(t, M.hold, { manage: false })
    const name = tok('free')
    const r = await ask(w, sid, CUA.appAccess(name), name, { timeoutMs: DEADLINE.shortMs })
    const s = await settled(w, r)
    assert.equal(s.fired, true)
    assert.equal(s.error?.code, DEADLINE.timedOutCode, JSON.stringify(s.error))
    assert.ok(await eventually(async () => (await cardOf(w, r)).state !== IX.card.open), 'the card stayed open')
    await noHoldCalls(w)
    assert.deepEqual(ofType(await pending(p.client), EVENT_TYPE.question).filter((e) => JSON.stringify(e.payload.questions).includes(name)), [])
  })

  row(sdk, 'RC4-HOLD-04', 'DT (managed, a question with no timeout)', 'holdTimeout never called; offered; the principal\'s answer is the result', async (t) => {
    const { w, p, sid } = await setup(t, M.hold)
    const name = tok('untimed')
    const r = await ask(w, sid, CUA.notice(name), name, { p })
    await quiet()
    await noHoldCalls(w)
    await principalAnswers(w, p, r, CUA.noticeAnswer)
  })

  for (const [label, preset, extra] of [['untimed ask_user_question', IX.preset.ask, {}], ['timed ask_user_question (wait.timed)', IX.preset.askTimed, { timeout: FIXTURE.timedSeconds }]]) {
    row(sdk, 'RC4-HOLD-05', `DT (managed, ${label}: no request.timeout)`, 'holdTimeout never called; the question stays open past its own timeout (attachWait unchanged) and the principal\'s answer is the result', async (t) => {
      const { w, p, sid } = await setup(t, M.hold, { preset })
      const r = await questioned(w, p, sid, { extra })
      await sleep(FIXTURE.timedSeconds * FIXTURE.secondMs * DEADLINE.pastFactor)
      await quiet()
      assert.equal((await cardOf(w, r)).state, IX.card.open, 'the card closed')
      await noHoldCalls(w)
      assert.deepEqual(await qAnswer(p, r, { answers: FIXTURE.answer.blue }), accepted)
      assert.deepEqual(batchOf(await resultOf(w, sid, r.id)), FIXTURE.answer.blue)
      await free(w, sid)
    })
  }

  // R4 / R5: the deadline is long here, so any end of the question is the principal's answer.
  for (const [label, m, warns, result] of [
    ['holdTimeout absent (rc.2)', M.absent, 0, null],
    ['holdTimeout throws', M.throw, 1, null],
    ['holdTimeout answers false', M.false, 0, false],
  ]) {
    row(sdk, 'RC4-HOLD-06', `DT (managed, a question with timeoutMs, ${label})`, `${warns ? `one warning '${DEADLINE.warnFormat}' ("${DEADLINE.holdFailedLine}", ${DEADLINE.throwCode})` : `no '${DEADLINE.warnFormat}' warning`}; offered, its card open; the principal\'s answer is the result`, async (t) => {
      const { w, p, sid } = await setup(t, m)
      const from = (await w.call('logs')).length
      const name = tok('r45')
      const r = await ask(w, sid, CUA.notice(name), name, { p, timeoutMs: DEADLINE.longMs })
      t.after(() => w.call('deadlineEnd', { id: r.id }))
      assert.equal(r.card.state, IX.card.open)
      if (m === M.absent) await noHoldCalls(w)
      else await assertHeldOnce(w, r, { result: m === M.throw ? null : result })
      await quiet()
      const lines = await warnsSince(w, from)
      assert.equal(lines.length, warns, 'warnings: ' + JSON.stringify(lines))
      if (m === M.throw) {
        assert.equal(lines[0].type, DEADLINE.warnType, JSON.stringify(lines[0]))
        assert.equal(lines[0].text, DEADLINE.loggedWarn(DEADLINE.holdFailedLine, DEADLINE.throwCode), 'not the deadline-hold warning with the thrown code')
      }
      await principalAnswers(w, p, r, CUA.noticeAnswer)
    })
  }

  // RV-C3: any approval intent in the batch keeps the whole batch with the owner.
  const approval = (name, remember) => { const [q] = CUA.appAccess(name); const { remember: kept, ...intent } = q.intent; return { ...q, intent: remember ? { ...intent, remember: kept } : intent } }
  const plain = (name) => ({ ...CUA.notice(name)[0], id: 'fbtest-plain' })
  for (const [label, batch, answers] of [
    ['remember', (name) => [approval(name, true)], CUA.allowAnswer],
    ['no remember', (name) => [approval(name, false)], CUA.allowAnswer],
    ['the second question of a batch', (name) => [plain(name), approval(name, true)], [{ id: 'fbtest-plain', selected: ['OK'] }, ...CUA.allowAnswer]],
  ]) for (const timeoutMs of [undefined, DEADLINE.longMs]) {
    row(sdk, 'RV-C3-01', `DT (managed, approval intent: ${label}, ${timeoutMs === undefined ? 'blocking' : 'with timeoutMs'})`, 'no event for the principal, not in approvals_list, question_answer by its session refused; the own card shows the questions unchanged, holdTimeout never called; the owner\'s answer is the ask\'s result', async (t) => {
      const { w, p, sid } = await setup(t, M.hold)
      const name = tok('cua')
      const questions = batch(name)
      const before = new Set((await pending(p.client)).map((e) => e.eventId))
      const r = await ask(w, sid, questions, name, { timeoutMs })
      t.after(() => w.call('deadlineEnd', { id: r.id }))
      await quiet()
      assert.deepEqual((await pending(p.client)).filter((e) => !before.has(e.eventId) && JSON.stringify(e).includes(name)), [], 'offered to the principal')
      assert.deepEqual(await listed(p, sid), [], 'listed as answerable')
      await noHoldCalls(w)
      const guess = { sid, d: { approvalId: 'qst_00000000000000000000000000000000' }, offer: { offerId: 'qst_00000000000000000000000000000000.r1' } }
      assert.equal((await qAnswer(p, guess, { answers })).ok, false)
      const card = await cardOf(w, r)
      assert.equal(card.state, IX.card.open)
      assert.deepEqual(card.questions, questions, 'the card is not the asked one')
      assert.equal(await w.call('cardAnswer', { sessionId: sid, answers }), true)
      const s = await settled(w, r)
      assert.deepEqual([s.error, s.answer?.answers], [null, answers])
      await quiet()
      assert.deepEqual((await pending(p.client)).filter((e) => !before.has(e.eventId) && JSON.stringify(e).includes(name)), [], 'told afterwards')
    })
  }
  row(sdk, 'RV-C3-02', 'DT (managed, approval intent, short timeoutMs, nobody answers)', `the deadline is not held: ${DEADLINE.timedOutCode}, the card closes; still no event`, async (t) => {
    const { w, p, sid } = await setup(t, M.hold)
    const name = tok('cuat')
    const r = await ask(w, sid, CUA.appAccess(name), name, { timeoutMs: DEADLINE.shortMs })
    const s = await settled(w, r)
    assert.equal(s.error?.code, DEADLINE.timedOutCode, JSON.stringify(s))
    await noHoldCalls(w)
    assert.deepEqual((await pending(p.client)).filter((e) => JSON.stringify(e).includes(name)), [])
  })
}
