/**
 * The managed-request lifecycle fix (requirements R1…R8, relayed by the lead 2026-11-21; the K1
 * contract half R9 is in contract/k1-mcp-schema/k1c-cases.mjs):
 * - R1 / R3 (a question's or plan review's toUser) were withdrawn by NO-DIRECT-TO-USER (the user,
 *   2026-11-30): question_answer has no toUser; question-cases.mjs FLW-12 covers its refusal;
 * - R2 a permission request's escalate was withdrawn by NO-DIRECT-TO-USER part 2 (the user, 2026-11-30):
 *   escalate is refused invalid-arguments and the request stays the principal's alone (no stock prompt);
 * - R4 an asking call ended by its own run_code program (the program's deadline, or the program
 *   finishing with the ask unawaited) keeps the question open: one notice question-call-ended, no
 *   retirement; the principal's later answer is delivered into the session as a message;
 * - R5 the user's own Stop or dismissal still withdraws the question (the lead, 2026-11-21: "the
 *   user's Stop, session_stop and session_redirect are deliberate turn ends and keep the OLD behaviour");
 * - R6 release, Take back and revocation retire an unanswered permission like any live offer, and only
 *   then the user's stock prompt decides it;
 * - R7 no timer settles an unanswered permission; R8 a delegate's pass still reaches the manager.
 * Written from the requirements only; no connector module is read. Techniques: UC, EP, DT, ST.
 */
import assert from 'node:assert/strict'
import {
  EVENT_TYPE, FIXTURE, IX, LIFECYCLE as L, NO_DIRECT, RELAYED, REFUSAL, RETIREMENT_REASON, RISK, SETTLED_BY, TOOL, WORLD,
} from 'dsh-connector-test-helpers/connector-world/interactions-constants'
import { row, withdrawn } from 'dsh-connector-test-helpers/connector-world/rows'
import {
  A, answer, asked, call, decided, eventually, jsonOf, listed, managed, ofType, okCall, pending, planned, principal, qAnswer,
  questioned, quiet, reconnect, resultOf, retirement, retirementsOf, setEnabled, settlementsOf, step, stockFor, takeBack,
  tok, turn, untilStock, userClicks, waitEvents, world,
} from 'dsh-connector-test-helpers/connector-world/interactions'

const ASK = IX.preset.ask
const accepted = { ok: true, accepted: true }
const ANSWER = FIXTURE.answer

/** A refused reply, with one of `codes` when given. */
function assertRefused(reply, codes) {
  assert.equal(reply.ok, false, 'accepted: ' + JSON.stringify(reply))
  if (codes) assert.ok(codes.includes(reply.code), 'code ' + reply.code + ', wanted one of ' + codes)
}
/** Still the principal's: approvals_list lists it under the same offer id. */
async function assertStillOffered(p, r) {
  const entry = (await listed(p, r.sid)).find((x) => x.approvalId === r.d.approvalId)
  assert.ok(entry, 'no longer listed')
  assert.equal(entry.offerId, r.offer.offerId, 'the offer id changed')
}
const noticesFor = (events, r) => ofType(events, EVENT_TYPE.notice).filter((e) => e.correlationId === r.offer.offerId)
const withdrawalsOf = (events, r) => retirementsOf(events, r.event.eventId).filter((e) => e.payload.reason === RETIREMENT_REASON.withdrawn)

/** The retirement of `r` with `reason`; a revoked principal is re-enabled and reads it through a new client (as APR-15r). */
async function assertRetired(t, w, p, r, reason) {
  const revoked = reason === RETIREMENT_REASON.revoked
  if (revoked) await setEnabled(w, p, true)
  const reader = revoked ? await reconnect(t, w, p) : p
  if (revoked) assert.ok(await eventually(async () => (await call(reader.client, TOOL.inboxPoll, {})).ok), 'the re-enabled box stayed held')
  assert.equal((await retirement(reader.client, r.event)).payload.reason, reason)
}
/** The user's own end of a question (R5): one retirement {withdrawn}, no notice, a late answer refused. */
async function assertWithdrawnNoNotice(p, r, late) {
  assert.equal((await retirement(p.client, r.event)).payload.reason, RETIREMENT_REASON.withdrawn)
  await quiet()
  const events = await pending(p.client)
  assert.equal(withdrawalsOf(events, r).length, 1, 'not exactly one withdrawal')
  assert.deepEqual(noticesFor(events, r), [], 'a deliberate end produced a question-call-ended notice')
  assertRefused(await qAnswer(p, r, late))
}

/**
 * The unanswered requests of R6 / R7 (NO-DIRECT-TO-USER, 2026-11-30: nothing is handed to the user
 * any more, neither a question's toUser nor a permission's escalate), with their steps: `open` (a
 * managed session asks), `byUser` (the user decides in the stock prompt, once the session left
 * management) and `byPrincipal` (the principal's later answer decides the call).
 */
const KINDS = Object.freeze({
  permission: Object.freeze({
    open: async (w, p) => asked(w, p, await managed(w, p)),
    async byUser(w, r) {
      await untilStock(w, r.text)
      await userClicks(w, r.text, IX.outcome.allowed)
      assert.equal((await decided(w, r.text)).outcome, IX.outcome.allowed)
    },
    async byPrincipal(w, p, r) {
      assert.deepEqual(await answer(p, r, A.allow()), accepted)
      assert.equal((await decided(w, r.text)).outcome, IX.outcome.allowed)
    },
  }),
})
/** Requests the R5 rows open that are never handed to the user: a managed session's question. */
const OPENS = Object.freeze({ question: async (w, p) => questioned(w, p, await managed(w, p, ASK)) })
/** The ends of management (R6): label, the end, the retirement reason. */
const ENDS = Object.freeze([
  ['session_release', (w, p, sid) => okCall(p.client, TOOL.sessionRelease, { sessionId: sid, reason: FIXTURE.reason }), RETIREMENT_REASON.released],
  ['Take back', (w, p, sid) => takeBack(w, sid), RETIREMENT_REASON.released],
  ['the principal\'s entry disabled', (w, p) => setEnabled(w, p, false), RETIREMENT_REASON.revoked],
])

// ------------------------------------------------------------------------------------------------ run_code (R4)

/** A managed ask session in the PTC world with run_code offered, or null where the SDK offers none. */
async function ptcSession(t, sdk) {
  const w = await world(sdk, WORLD.scenario.ptc, IX.dsh.ptcEnv)
  const p = await principal(t, w)
  const sid = await managed(w, p, ASK)
  await turn(w, sid, [[{ text: tok('warm') }]])
  if (!(await w.call('requestTools', { sessionId: sid })).at(-1).map((x) => x.name).includes(IX.dsh.runCode)) return null
  await w.call('setSandbox', { sessionId: sid, mode: IX.dsh.fullAccess })
  return { w, p, sid }
}
const askCall = (args) => 'tools.' + IX.dsh.askTool + '(' + JSON.stringify(args) + ')'
/** A model step whose run_code program asks; `body(ask)` is the program around the ask expression. */
const inProgram = (body, controls = {}) => (args, id) => step(IX.dsh.runCode, { code: body(askCall(args)), description: tok('ptc'), ...controls }, id)
/** The ways a program ends its own ask call while its turn goes on (the lead, 2026-11-21). */
const PROGRAM_ENDS = Object.freeze([
  ['its timeoutMs deadline while awaiting the ask', inProgram((ask) => 'await ' + ask, { timeoutMs: L.deadlineMs })],
  ['it finishes with the ask unawaited', inProgram((ask) => ask + '.catch(() => {}); await new Promise((r) => setTimeout(r, ' + L.unawaitedMs + '))')],
])
/** The connector's message carrying the principal's answer to an ended question (R4). */
async function deliveredAnswer(w, sid) {
  let found
  const ok = await eventually(async () => {
    found = (await w.call('events', { sessionId: sid })).filter((e) => e.type === IX.dsh.userMessage).map(jsonOf).find((j) => j?.kind === L.endedAnswerKind)
    return found
  })
  assert.ok(ok, 'no ' + L.endedAnswerKind + ' message reached the session')
  return found
}

export function registerLifecycleCases(sdk) {
  const asking = async (t, kind) => { const w = await world(sdk); const p = await principal(t, w); return { w, p, r: await (OPENS[kind] ?? KINDS[kind].open)(w, p) } }

  // R1 / R3 (toUser) withdrawn by NO-DIRECT-TO-USER (the user, 2026-11-30): question-cases.mjs FLW-12.

  // ------------------------------------------------------------------------- R2: escalate (withdrawn)
  // NO-DIRECT-TO-USER part 2 (the user, 2026-11-30): escalate is refused at the schema; the request stays
  // the principal's alone (auto-permission-handoff-cases.mjs NODIRECT-PERM-EP-02). The principal's later
  // answer still decides it (R7 below) and high risk still needs a reason.
  row(sdk, L.id.escalate, 'ST (Offered → escalate refused → allow with risk high and blank reason → allow)', `escalate → ${REFUSAL.invalidArguments}; still listed under the same offerId, no stock prompt; ${REFUSAL.reasonRequired} still applies; the valid allow is accepted and the call runs with the tool's own output`, async (t) => {
    const { w, p, r } = await asking(t, 'permission')
    assertRefused(await answer(p, r, A.escalate()), [REFUSAL.invalidArguments])
    await assertStillOffered(p, r)
    assert.deepEqual(await stockFor(w, r.text), [], 'a managed request reached the stock prompt')
    assert.equal((await w.call('calls')).find((c) => c.text === r.text).outcome, null, 'the refused escalate decided the call')
    assertRefused(await answer(p, r, { ...A.allow(' '), risk: RISK.high }), [REFUSAL.reasonRequired])
    await KINDS.permission.byPrincipal(w, p, r)
    assert.equal((await resultOf(w, r.sid, r.id)).text, IX.fixture.outcomeText(IX.outcome.allowed))
  })
  row(sdk, L.id.escalate, 'ST (Offered → reject with a reason)', `accepted; the call is rejected; the agent reads "${RELAYED.rejected('<reason>')}"; no stock prompt ever showed`, async (t) => {
    const { w, p, r } = await asking(t, 'permission')
    const why = tok('why')
    assert.deepEqual(await answer(p, r, A.reject(why)), accepted)
    assert.equal((await decided(w, r.text)).outcome, IX.outcome.rejected)
    const result = await resultOf(w, r.sid, r.id)
    assert.equal(result.isError, true)
    assert.ok(result.text.includes(RELAYED.rejected(why)), result.text)
    assert.deepEqual(await stockFor(w, r.text), [])
  })
  for (const outcome of [IX.outcome.allowed, IX.outcome.rejected]) {
    withdrawn(sdk, L.id.escalate, `ST (Offered → escalate → the user clicks ${outcome} first)`, 'the user\'s click on an escalated request decides it', NO_DIRECT.quote)
  }

  // ------------------------------------------------------------------------- R7: no timer; R6: ends of management
  for (const kind of Object.keys(KINDS)) {
    row(sdk, L.id.silence, `ST (${kind}: unanswered → silence)`, 'past a quiet period it is still listed under the same offerId, undecided, no stock prompt, and the principal\'s answer then decides it', async (t) => {
      const { w, p, r } = await asking(t, kind)
      await quiet(); await quiet()
      await assertStillOffered(p, r)
      assert.deepEqual(await stockFor(w, r.text), [])
      await KINDS[kind].byPrincipal(w, p, r)
    })
    for (const [label, end, reason] of ENDS) {
      row(sdk, L.id.ended, `ST (${kind}: unanswered → ${label})`, `one retirement {${reason}}; only then the user's own stock prompt shows and decides the call`, async (t) => {
        const { w, p, r } = await asking(t, kind)
        assert.deepEqual(await stockFor(w, r.text), [], 'the stock prompt showed while managed')
        await end(w, p, r.sid)
        // The retirement is read first: the end applies asynchronously (APR-15r), and a user answer
        // racing it would rightly settle the request instead.
        await assertRetired(t, w, p, r, reason)
        await KINDS[kind].byUser(w, r)
      })
    }
  }

  // ------------------------------------------------------------------------- R8: delegates
  row(sdk, L.id.delegate, 'DT (a delegate passes → the manager allows)', 'a pass still reaches the manager as an offer and stays listed (no stock prompt); the manager\'s allow decides the call; no delegate settlement', async (t) => {
    const w = await world(sdk)
    const p = await principal(t, w)
    const sid = await managed(w, p)
    await w.call('delegateScript', { name: IX.delegate.name, sessionId: sid, verdict: { verdict: L.delegatePass } })
    t.after(() => w.call('delegateScript', { name: IX.delegate.name, sessionId: sid, verdict: null }))
    const r = await asked(w, p, sid)
    await assertStillOffered(p, r)
    assert.deepEqual(await stockFor(w, r.text), [])
    await KINDS.permission.byPrincipal(w, p, r)
    assert.deepEqual(ofType(await pending(p.client), EVENT_TYPE.settlement).filter((s) => s.payload.by === SETTLED_BY.delegate && s.sourceSessionId === sid), [])
  })

  // ------------------------------------------------------------------------- R4: the asking call ends, its turn goes on
  for (const [label, asks] of PROGRAM_ENDS) {
    row(sdk, L.id.callEnded, `ST (a run_code program's ask: Open → ${label} → the principal answers → answers again)`, `no retirement {withdrawn}; one notice {${L.noticeCode}} correlated to the offerId saying it stays open; still listed; the answer is accepted and reaches the session as an ${L.endedAnswerKind} message; no settlement for it; a second answer → ${REFUSAL.alreadySettled}`, async (t) => {
      const s = await ptcSession(t, sdk)
      if (s === null) return t.skip(L.noRunCode)
      const { w, p, sid } = s
      const r = await questioned(w, p, sid, { asks })
      const notice = await waitEvents(p.client, (e) => noticesFor(e, r)[0], 'a ' + L.noticeCode + ' notice')
      assert.equal(notice.payload.code, L.noticeCode)
      assert.equal(notice.sourceSessionId, sid)
      assert.match(notice.payload.text, L.noticeOpen)
      await quiet()
      const events = await pending(p.client)
      assert.equal(noticesFor(events, r).length, 1, 'not exactly one notice')
      assert.deepEqual(withdrawalsOf(events, r), [], 'the ended call\'s question was withdrawn')
      await assertStillOffered(p, r)
      assert.deepEqual(await qAnswer(p, r, { answers: ANSWER.blue }), accepted)
      const m = await deliveredAnswer(w, sid)
      assert.equal(m.callId, r.d.callId)
      assert.deepEqual(m.answers, ANSWER.blue)
      assert.ok(Object.values(m).includes(IX.dsh.askTool), 'the message does not name the tool: ' + JSON.stringify(m))
      assert.deepEqual(m.questions.map((q) => q.id), r.questions.map((q) => q.id))
      await quiet()
      assert.deepEqual(settlementsOf(await pending(p.client), r.d.approvalId), [], 'the principal\'s own answer produced a settlement')
      assertRefused(await qAnswer(p, r, { answers: ANSWER.red }), [REFUSAL.alreadySettled])
    })
  }

  // ------------------------------------------------------------------------- R5: the user's own end still withdraws
  row(sdk, L.id.userEnds, 'ST (question: Open → the user stops the turn)', 'one retirement {withdrawn}; no notice; a late answer is refused', async (t) => {
    const { w, p, r } = await asking(t, 'question')
    await w.call('cancel', { sessionId: r.sid })
    await assertWithdrawnNoNotice(p, r, { answers: ANSWER.blue })
  })
  row(sdk, L.id.userEnds, 'ST (a run_code program\'s ask: Open → the user stops the turn)', 'one retirement {withdrawn}; no notice; a late answer is refused', async (t) => {
    const s = await ptcSession(t, sdk)
    if (s === null) return t.skip(L.noRunCode)
    const r = await questioned(s.w, s.p, s.sid, { asks: inProgram((ask) => 'await ' + ask) })
    await s.w.call('cancel', { sessionId: s.sid })
    await assertWithdrawnNoNotice(s.p, r, { answers: ANSWER.blue })
  })
  row(sdk, L.id.userEnds, 'ST (question: Open → the user dismisses the card)', 'the call goes on with the dismissal; one retirement {withdrawn}; no notice; a late answer is refused', async (t) => {
    const { w, p, r } = await asking(t, 'question')
    assert.equal(await w.call('cardDiscuss', { sessionId: r.sid }), true)
    await resultOf(w, r.sid, r.id)
    await assertWithdrawnNoNotice(p, r, { answers: ANSWER.blue })
  })
  row(sdk, L.id.userEnds, 'ST (plan review: Open → the user\'s Discuss)', 'one retirement {withdrawn}; no notice; a late approve is refused', async (t) => {
    const w = await world(sdk)
    const p = await principal(t, w)
    const r = await planned(w, p, await managed(w, p, IX.dsh.standardPreset))
    assert.equal(await w.call('cardDiscuss', { sessionId: r.sid }), true)
    await w.call('idle', { sessionId: r.sid })
    await assertWithdrawnNoNotice(p, r, { approve: true })
    await w.call('planCommand', { sessionId: r.sid, off: true })
  })

}
