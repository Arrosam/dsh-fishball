/**
 * IX-UC-05 (USE-CASES.md): prompts already showing in sessions the caller manages (`prompts_list`,
 * `prompt_answer`) on a real DSH. A prompt "already showing" is the user's stock prompt of a call
 * made while the session was the user's, which is then handed over. Gap-check (B) rows: FRZ-01, FRZ-02,
 * FRZ-04…07, rev11e-answer APR-01…07 (here APRP-*). The user: q7 "an escalated prompt is the user's";
 * "Agent不能回答不归自己管的会话，只能操作自己管的会话". Techniques: UC, EP, BVA, DT, ST.
 */
import assert from 'node:assert/strict'
import { APPROVAL_DECISION, ARGUMENTS_STATUS, DECISION_TEXT, FIXTURE, IX, NO_DIRECT, PAYLOAD_LIMITS, REFUSAL, RELAYED, RISK, SURFACE, TOOL } from 'dsh-connector-test-helpers/connector-world/interactions-constants'
import { row, withdrawn } from 'dsh-connector-test-helpers/connector-world/rows'
import {
  A, answer, asked, call, cid, decided, free, handOver, managed, managedOf, okCall, permissionsFor, principal, quiet, refusedCall, resultOf, session,
  permissionOption, setLimit, step, stockFor, titleOf, tok, untilStock, userClicks, world,
} from 'dsh-connector-test-helpers/connector-world/interactions'

const SET = RELAYED.setting
/** A call in the user's session `sid` whose stock prompt is showing; `{text, id}`. */
async function showing(w, sid, extra = {}) {
  const text = tok('frz')
  const id = cid('frz')
  await free(w, sid)
  await w.call('driveStart', { sessionId: sid, text: tok('u'), script: [step(IX.fixture.askTool, { text, ...extra }, id), [{ text: 'done' }]] })
  await untilStock(w, text)
  return { text, id, sid }
}
/** P's prompts_list entries for `sid`. */
const promptsOf = async (p, sid) => (await okCall(p.client, TOOL.promptsList, {})).prompts.filter((x) => !sid || x.sessionId === sid)
/** A session with a prompt showing, then handed over to P; returns `{w, p, sid, s, entry}`. */
async function heldPrompt(t, sdk, extra) {
  const w = await world(sdk)
  const p = await principal(t, w)
  const sid = await session(w)
  const s = await showing(w, sid, extra)
  await handOver(w, sid, p)
  const [entry] = await promptsOf(p, sid)
  assert.ok(entry, 'the showing prompt is not listed')
  return { w, p, sid, s, entry }
}
const promptAnswer = (p, entry, rest) => call(p.client, TOOL.promptAnswer, { sessionId: entry.sessionId, promptId: entry.promptId, ...rest })
const allow = (reason = FIXTURE.reason) => ({ decision: APPROVAL_DECISION.allow, risk: RISK.low, reason })
const reject = (reason = FIXTURE.otherReason) => ({ decision: APPROVAL_DECISION.reject, reason })

export function registerPromptCases(sdk) {
  row(sdk, 'FRZ-01', 'EP (nothing showing)', 'prompts_list → [] for a principal with a managed session and no prompt', async (t) => {
    const w = await world(sdk)
    const p = await principal(t, w)
    await managed(w, p)
    assert.deepEqual(await promptsOf(p), [])
  })
  row(sdk, 'FRZ-02 / FRZ-04', 'UC (a prompt showing when the session was handed over)', `one entry of exactly {${RELAYED.promptKeys.join(', ')}}; no offer and no event for it; Q does not list it`, async (t) => {
    const { w, p, sid, s, entry } = await heldPrompt(t, sdk)
    const q = await principal(t, w, FIXTURE.label.q)
    assert.deepEqual(Object.keys(entry).sort(), [...RELAYED.promptKeys])
    assert.equal(entry.sessionId, sid)
    assert.equal(entry.toolName, IX.fixture.askTool)
    assert.equal(entry.argumentsStatus, ARGUMENTS_STATUS.complete)
    assert.equal(typeof entry.since, 'number')
    assert.equal(entry.title, await titleOf(p, sid))
    assert.equal(typeof entry.managed, 'boolean')
    await quiet()
    assert.deepEqual(await permissionsFor(p, s.text), [], 'a prompt already showing became an offer')
    assert.deepEqual(await promptsOf(q, sid), [], 'another principal lists it')
    await free(w, sid)
  })
  // Re-baselined by NO-DIRECT-TO-USER part 2 (the user, 2026-11-30): nothing is escalated, so q7's exclusion
  // has nothing left to exclude; a managed request makes no stock prompt, and escalate is refused.
  withdrawn(sdk, 'FRZ-q7', 'EP (a prompt the caller escalated)', `not listed (${DECISION_TEXT.q7})`, NO_DIRECT.quote)
  row(sdk, 'FRZ-NODIRECT-01', 'EP (a managed request, escalate refused)', `a managed session's request makes no stock prompt and prompts_list stays [] for it; approval_answer escalate → ${REFUSAL.invalidArguments}; still [] after it`, async (t) => {
    const w = await world(sdk)
    const p = await principal(t, w)
    const sid = await managed(w, p)
    const r = await asked(w, p, sid)
    await quiet()
    assert.deepEqual(await promptsOf(p, sid), [])
    const reply = await answer(p, r, A.escalate())
    assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.invalidArguments], JSON.stringify(reply))
    await quiet()
    assert.deepEqual(await promptsOf(p, sid), [])
    assert.deepEqual(await stockFor(w, r.text), [])
    await free(w, sid)
  })
  // prompts_list lists every prompt showing in a session the caller manages (no escalation filter): the stock
  // prompt of a request handed back by release is listed once the session is handed over again.
  row(sdk, 'FRZ-NODIRECT-02', 'ST (managed request → session_release → stock prompt → Hand over again)', 'the showing prompt is listed for P with its session and tool; prompt_answer allow decides the call', async (t) => {
    const w = await world(sdk)
    const p = await principal(t, w)
    const sid = await managed(w, p)
    const r = await asked(w, p, sid)
    await okCall(p.client, TOOL.sessionRelease, { sessionId: sid, reason: FIXTURE.reason })
    await untilStock(w, r.text)
    await handOver(w, sid, p)
    const [entry, ...more] = await promptsOf(p, sid)
    assert.ok(entry, 'the showing prompt is not listed')
    assert.deepEqual(more, [])
    assert.deepEqual([entry.sessionId, entry.toolName], [sid, IX.fixture.askTool])
    assert.deepEqual(await promptAnswer(p, entry, allow()), { ok: true, promptId: entry.promptId, decision: APPROVAL_DECISION.allow, managed: true })
    assert.equal((await decided(w, r.text)).outcome, IX.outcome.allowed)
  })
  row(sdk, 'FRZ-unmanaged', 'EP (a prompt in a session nobody manages)', `not listed; prompt_answer on it → ${REFUSAL.notManaged}; management unchanged (${DECISION_TEXT.own})`, async (t) => {
    const w = await world(sdk)
    const p = await principal(t, w)
    const sid = await session(w)
    const s = await showing(w, sid)
    assert.deepEqual(await promptsOf(p), [])
    const before = await managedOf(w)
    await refusedCall(p.client, TOOL.promptAnswer, { sessionId: sid, promptId: FIXTURE.unknownPrompt, ...allow() }, REFUSAL.notManaged)
    assert.deepEqual(await managedOf(w), before)
    await userClicks(w, s.text, IX.outcome.rejected)
  })

  // ------------------------------------------------------------------------- answers
  row(sdk, 'APRP-01', 'DT (allow + low + reason + complete)', '{promptId, decision: allow, managed: true}; the prompt closes; the call runs allowed once; the session stays managed by P', async (t) => {
    const { w, p, sid, s, entry } = await heldPrompt(t, sdk)
    assert.deepEqual(await promptAnswer(p, entry, allow()), { ok: true, promptId: entry.promptId, decision: APPROVAL_DECISION.allow, managed: true })
    assert.equal((await decided(w, s.text)).outcome, IX.outcome.allowed)
    assert.deepEqual(await promptsOf(p, sid), [])
    assert.ok((await managedOf(w)).some((m) => m.sessionId === sid && m.principal.key === p.principalKey))
  })
  row(sdk, 'APRP-HR-01', 'DT (allow + high + reason, the default setting)', '{promptId, decision: allow, managed: true}; the prompt closes; the call runs allowed once', async (t) => {
    const { w, p, sid, s, entry } = await heldPrompt(t, sdk)
    assert.deepEqual(await promptAnswer(p, entry, { ...allow(), risk: RISK.high }), { ok: true, promptId: entry.promptId, decision: APPROVAL_DECISION.allow, managed: true })
    assert.equal((await decided(w, s.text)).outcome, IX.outcome.allowed)
    assert.deepEqual(await promptsOf(p, sid), [])
  })
  // H1 (the user, 2026-11-30, final): prompt_answer has no owner switch either: a stored requests.allowHighRisk false
  // changes nothing, and allow + high + reason is accepted.
  row(sdk, 'APRP-HR-02', `DT (allow + high + reason, stored ${SURFACE.settings.removedAllowHighRisk} false)`, '{promptId, decision: allow, managed: true}; the prompt closes; the call runs allowed once', async (t) => {
    const w = await permissionOption(sdk, SURFACE.settings.removedAllowHighRisk, false)
    const p = await principal(t, w)
    const sid = await session(w)
    const s = await showing(w, sid)
    await handOver(w, sid, p)
    const [entry] = await promptsOf(p, sid)
    assert.ok(entry, 'the showing prompt is not listed')
    assert.deepEqual(await promptAnswer(p, entry, { ...allow(), risk: RISK.high }), { ok: true, promptId: entry.promptId, decision: APPROVAL_DECISION.allow, managed: true })
    assert.equal((await decided(w, s.text)).outcome, IX.outcome.allowed)
    assert.deepEqual(await promptsOf(p, sid), [])
  })
  row(sdk, 'APRP-02', 'DT (reject + reason)', '{promptId, decision: reject, managed: true}; the call is rejected and the agent sees the reason, not "the user rejected"', async (t) => {
    const { w, p, s, entry } = await heldPrompt(t, sdk)
    const why = tok('why')
    assert.deepEqual(await promptAnswer(p, entry, reject(why)), { ok: true, promptId: entry.promptId, decision: APPROVAL_DECISION.reject, managed: true })
    assert.equal((await decided(w, s.text)).outcome, IX.outcome.rejected)
    const result = await resultOf(w, s.sid, s.id)
    assert.ok(result.text.includes(why), result.text)
  })
  for (const [label, rest, code] of [
    ['no reason (schema)', { decision: APPROVAL_DECISION.allow, risk: RISK.low }, REFUSAL.invalidArguments],
    ['reason \'\'', allow(''), REFUSAL.reasonRequired],
    ['reason whitespace', allow('   '), REFUSAL.reasonRequired],
    ['reject with reason \'\'', reject(''), REFUSAL.reasonRequired],
    ['allow with no risk', { decision: APPROVAL_DECISION.allow, reason: FIXTURE.reason }, REFUSAL.riskRequired],
    // Re-baselined by HIGH-RISK-APPROVAL: allow + high + reason is accepted (APRP-HR below); without a reason it is not.
    ['allow with risk high and reason whitespace', { ...allow('   '), risk: RISK.high }, REFUSAL.reasonRequired],
    [`reason ${PAYLOAD_LIMITS.reasonChars + 1}`, allow('r'.repeat(PAYLOAD_LIMITS.reasonChars + 1)), REFUSAL.limitExceeded],
    ['decision escalate (schema: allow or reject only)', { decision: NO_DIRECT.escalate, reason: FIXTURE.reason }, REFUSAL.invalidArguments],
  ]) {
    row(sdk, 'APRP-05', `DT (${label})`, `→ ${code}; the prompt still shows and is listed`, async (t) => {
      const { w, p, sid, s, entry } = await heldPrompt(t, sdk)
      const reply = await promptAnswer(p, entry, rest)
      assert.deepEqual([reply.ok, reply.code], [false, code], JSON.stringify(reply))
      assert.equal((await promptsOf(p, sid)).length, 1)
      assert.equal((await w.call('calls')).find((c) => c.text === s.text).outcome, null)
      await free(w, sid)
    })
  }
  row(sdk, 'APRP-05', `BVA (reason ${PAYLOAD_LIMITS.reasonChars})`, 'accepted', async (t) => {
    const { p, entry } = await heldPrompt(t, sdk)
    assert.equal((await promptAnswer(p, entry, allow('r'.repeat(PAYLOAD_LIMITS.reasonChars)))).ok, true)
  })
  row(sdk, 'APRP-05', 'DT (allow on truncated arguments)', `the entry says truncated; allow → ${REFUSAL.argumentsIncomplete}; reject then answers`, async (t) => {
    const w = await world(sdk)
    await setLimit(t, w, SET.argumentExcerptBytes, FIXTURE.shortExcerpt)
    const p = await principal(t, w)
    const sid = await session(w)
    const s = await showing(w, sid, { pad: FIXTURE.padUnit.repeat(FIXTURE.wideBytesPad) })
    await handOver(w, sid, p)
    const [entry] = await promptsOf(p, sid)
    assert.equal(entry.argumentsStatus, ARGUMENTS_STATUS.truncated)
    const reply = await promptAnswer(p, entry, allow())
    assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.argumentsIncomplete])
    assert.equal((await promptAnswer(p, entry, reject())).ok, true)
    assert.equal((await decided(w, s.text)).outcome, IX.outcome.rejected)
  })
  row(sdk, 'APRP-05', 'EP (another principal answers)', `Q → ${REFUSAL.forbidden} (${DECISION_TEXT.own}); management unchanged`, async (t) => {
    const { w, p, sid, entry } = await heldPrompt(t, sdk)
    const q = await principal(t, w, FIXTURE.label.q)
    const reply = await promptAnswer(q, entry, allow())
    assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.forbidden])
    assert.ok((await managedOf(w)).some((m) => m.sessionId === sid && m.principal.key === p.principalKey))
    await free(w, sid)
  })
  row(sdk, 'APRP-06', 'ST (Answered → a second answer)', `→ ${REFUSAL.expired}`, async (t) => {
    const { p, entry } = await heldPrompt(t, sdk)
    assert.equal((await promptAnswer(p, entry, allow())).ok, true)
    const again = await promptAnswer(p, entry, reject())
    assert.deepEqual([again.ok, again.code], [false, REFUSAL.expired])
  })
  row(sdk, 'APRP-07 / FRZ-05 / FRZ-06', 'ST (the user clicks first)', `the user's own Allow once / Reject closes it: it leaves prompts_list; prompt_answer → ${REFUSAL.expired}`, async (t) => {
    const { w, p, sid, s, entry } = await heldPrompt(t, sdk)
    await userClicks(w, s.text, IX.outcome.allowed)
    assert.equal((await decided(w, s.text)).outcome, IX.outcome.allowed)
    assert.deepEqual(await promptsOf(p, sid), [])
    const late = await promptAnswer(p, entry, allow())
    assert.deepEqual([late.ok, late.code], [false, REFUSAL.expired])
  })
  row(sdk, 'FRZ-07', 'ST (the turn is stopped)', `the prompt closes; it leaves prompts_list; prompt_answer → ${REFUSAL.expired}`, async (t) => {
    const { w, p, sid, entry } = await heldPrompt(t, sdk)
    await w.call('cancel', { sessionId: sid })
    await w.call('idle', { sessionId: sid })
    assert.deepEqual(await promptsOf(p, sid), [])
    const late = await promptAnswer(p, entry, allow())
    assert.deepEqual([late.ok, late.code], [false, REFUSAL.expired])
  })

  withdrawn(sdk, 'APRP-10 / APRP-11', 'audit', 'a prompt answer is audited (decisions row answer-prompt)', DECISION_TEXT.q6)
  withdrawn(sdk, 'APRP-03 / APRP-04', 'prompt makes managed', 'answering a prompt of the user\'s session makes it managed', 'answering never changes management, and an unmanaged session is not-managed (' + DECISION_TEXT.own + ')')
}
