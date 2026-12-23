/**
 * NO-DIRECT-TO-USER amendment, part 2 (the user, 2026-11-30, final: "Do not allow cards to go
 * directly to the user. Managed sessions' questions can only go to Fishball. Only Fishball may ask
 * the user."): a managed session's permission request goes only to its manager, which decides it
 * with allow, grant or reject. Replaces the automatic permission handoff rows (escalate, the
 * `autoEscalatePermissions` opt-in and the `permission-escalated` notice), which these rows now
 * pin as absent. Written from the requirements only; no connector module is read.
 *
 * Techniques:
 * - EP NODIRECT-PERM-EP-01: the offer: `choices` exactly allow, grant, reject; no
 *   `autoEscalatePermissions`; no stock prompt; no `permission-escalated` notice;
 * - EP NODIRECT-PERM-EP-02: `approval_answer` with `escalate` (alone, with risk and a reason, with an
 *   empty reason) → `invalid-arguments` at the schema; the request stays listed and waiting, no
 *   stock prompt; the manager's allow then decides it;
 * - DT NODIRECT-PERM-DT-01: allow / grant / reject × reason given empty → `reason-required`, nothing
 *   decided; × a valid reason → accepted, settled (a second answer → `already-settled`, unlisted);
 * - ST NODIRECT-PERM-ST-01: Offered → silence → still the manager's (listed, undecided, no stock
 *   prompt, no notice) → allow;
 * - EP NODIRECT-PERM-EP-03: a stored `requests.autoEscalatePermissions` (true / false) loads and
 *   changes nothing: the offer carries no opt-in, no stock prompt, the manager decides;
 * - EP NODIRECT-PERM-EP-04: questions and plan reviews carry no opt-in either and emit no notice.
 */
import assert from 'node:assert/strict'
import { row as interactionRow } from 'dsh-connector-test-helpers/connector-world/rows'
import { EVENT_TYPE, FIXTURE, IX, NO_DIRECT, REFUSAL, RELAYED, RISK } from 'dsh-connector-test-helpers/connector-world/interactions-constants'
import {
  A, answer, asked, batchOf, decided, exactGrant, free, isListed, lowCommand, managed, pending, permissionOption, planned, principal, qAnswer,
  questioned, quiet, resultOf, stockFor, world,
} from 'dsh-connector-test-helpers/connector-world/interactions'

const ID = Object.freeze({
  ep01: 'NODIRECT-PERM-EP-01', ep02: 'NODIRECT-PERM-EP-02', ep03: 'NODIRECT-PERM-EP-03', ep04: 'NODIRECT-PERM-EP-04',
  dt01: 'NODIRECT-PERM-DT-01', st01: 'NODIRECT-PERM-ST-01',
})
const ACCEPTED = { ok: true, accepted: true }
/** Any notice of the removed code, anywhere in the principal's mailbox. */
const handoffs = (events) => events.filter((e) => e.type === EVENT_TYPE.notice && e.payload.code === NO_DIRECT.permissionEscalated)

async function start(t, w, request) {
  const p = await principal(t, w)
  const r = await asked(w, p, await managed(w, p), request)
  t.after(() => free(w, r.sid))
  return { p, r }
}
/** Still the manager's alone: listed, the call undecided, no stock prompt, no handoff notice. */
async function assertManagersOnly(w, p, r) {
  assert.equal(await isListed(p, r), true, 'the request left approvals_list')
  assert.equal((await w.call('calls')).find((c) => c.text === r.text)?.outcome, null, 'the call was decided')
  assert.deepEqual(await stockFor(w, r.text), [], 'a managed request reached the stock prompt')
  assert.deepEqual(handoffs(await pending(p.client)), [], 'a permission-escalated notice was produced')
}
/** The manager's allow decides the call with the tool's own output. */
async function assertAllowDecides(w, p, r) {
  assert.deepEqual(await answer(p, r, A.allow()), ACCEPTED)
  assert.equal((await resultOf(w, r.sid, r.id)).text, IX.fixture.outcomeText(IX.outcome.allowed))
}

export function registerPermissionHandoffCases(sdk) {
  const row = (id, part, title, run) => interactionRow(sdk, id, part, title, run)

  row(ID.ep01, 'offer', `a managed permission offer: choices exactly [${RELAYED.approvalChoices.join(', ')}]; no ${NO_DIRECT.autoEscalatePermissions}; no stock prompt; no ${NO_DIRECT.permissionEscalated} notice (${NO_DIRECT.quote})`, async (t) => {
    const w = await world(sdk)
    const { p, r } = await start(t, w)
    assert.deepEqual(r.d.choices, [...RELAYED.approvalChoices])
    assert.equal(r.d.choices.includes(NO_DIRECT.escalate), false)
    assert.equal(Object.hasOwn(r.d, NO_DIRECT.autoEscalatePermissions), false, 'the offer still carries the removed opt-in')
    await quiet()
    await assertManagersOnly(w, p, r)
  })

  for (const [label, rest] of [
    ['alone', {}],
    ['with risk and a reason', { risk: RISK.high, reason: FIXTURE.reason }],
    ['with risk and an empty reason (was REG-01)', { risk: RISK.high, reason: '' }],
  ]) {
    row(ID.ep02, `escalate ${label}`, `approval_answer {decision: escalate} ${label} → ${REFUSAL.invalidArguments}; the request stays the manager's (listed, undecided, no stock prompt, no notice); allow then decides it`, async (t) => {
      const w = await world(sdk)
      const { p, r } = await start(t, w)
      const reply = await answer(p, r, A.escalate(rest))
      assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.invalidArguments], JSON.stringify(reply))
      await quiet()
      await assertManagersOnly(w, p, r)
      await assertAllowDecides(w, p, r)
    })
  }

  // Every accepted answer settles its request; each needs its non-empty reason. A grant also needs a call the
  // connector assesses low (approval cards, SPEC A9), so these rows ask with a read-only command.
  const lowRequest = () => ({ tool: IX.fixture.shell, text: lowCommand('dt01') })
  const DECISIONS = Object.freeze([
    ['allow', (reason) => A.allow(reason), IX.outcome.allowed],
    ['grant', (reason) => A.grant(exactGrant(), reason), IX.outcome.allowed],
    ['reject', (reason) => A.reject(reason), IX.outcome.rejected],
  ])
  for (const [label, make, outcome] of DECISIONS) {
    row(ID.dt01, `${label} × reason ''`, `${label} with a given empty reason → ${REFUSAL.reasonRequired}; still listed and undecided, no stock prompt`, async (t) => {
      const w = await world(sdk)
      const { p, r } = await start(t, w, lowRequest())
      const reply = await answer(p, r, make(''))
      assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.reasonRequired], JSON.stringify(reply))
      await assertManagersOnly(w, p, r)
    })
    row(ID.dt01, `${label} × reason given`, `${label} with a reason → accepted and settled: the call ends ${outcome}; unlisted; a second answer → ${REFUSAL.alreadySettled}; no stock prompt`, async (t) => {
      const w = await world(sdk)
      const { p, r } = await start(t, w, lowRequest())
      assert.equal((await answer(p, r, make(FIXTURE.reason))).accepted, true)
      assert.equal((await decided(w, r.text)).outcome, outcome)
      assert.equal(await isListed(p, r), false, 'an accepted answer left the request listed')
      const second = await answer(p, r, A.reject())
      assert.deepEqual([second.ok, second.code], [false, REFUSAL.alreadySettled], JSON.stringify(second))
      assert.deepEqual(await stockFor(w, r.text), [])
    })
  }

  row(ID.st01, 'silence', 'Offered → two quiet periods → still the manager\'s alone (listed, undecided, no stock prompt, no notice) → its allow decides it', async (t) => {
    const w = await world(sdk)
    const { p, r } = await start(t, w)
    await quiet(); await quiet()
    await assertManagersOnly(w, p, r)
    await assertAllowDecides(w, p, r)
  })

  for (const stored of [true, false]) {
    row(ID.ep03, `stored ${stored}`, `a stored requests.${NO_DIRECT.autoEscalatePermissions} ${stored} loads; the offer carries no opt-in, no stock prompt, no notice; the manager's allow decides it`, async (t) => {
      const w = await permissionOption(sdk, NO_DIRECT.autoEscalatePermissions, stored)
      const { p, r } = await start(t, w)
      assert.equal(Object.hasOwn(r.d, NO_DIRECT.autoEscalatePermissions), false)
      await quiet()
      await assertManagersOnly(w, p, r)
      await assertAllowDecides(w, p, r)
    })
  }

  // Re-baselined by NO-DIRECT-TO-USER (the user, 2026-11-30): question_answer has no toUser, so a question
  // or plan review cannot be handed to the user at all; it carries no opt-in and emits no permission signal.
  row(ID.ep04, 'other card kinds', 'question and plan reviews carry no opt-in; a toUser handoff is refused invalid-arguments, the principal\'s answers decide them, and no permission-escalated notice is emitted', async (t) => {
    const w = await world(sdk)
    const p = await principal(t, w)
    const q = await questioned(w, p, await managed(w, p, IX.preset.ask))
    const plan = await planned(w, p, await managed(w, p, IX.dsh.standardPreset))
    for (const r of [q, plan]) {
      assert.equal(Object.hasOwn(r.d, NO_DIRECT.autoEscalatePermissions), false)
      const refused = await qAnswer(p, r, { [NO_DIRECT.removed[0]]: true })
      assert.deepEqual([refused.ok, refused.code], [false, REFUSAL.invalidArguments], JSON.stringify(refused))
    }
    assert.deepEqual(await qAnswer(p, q, { answers: FIXTURE.answer.red }), ACCEPTED)
    assert.deepEqual(batchOf(await resultOf(w, q.sid, q.id)), FIXTURE.answer.red)
    assert.deepEqual(await qAnswer(p, plan, { approve: true }), ACCEPTED)
    assert.match((await resultOf(w, plan.sid, plan.id)).text, IX.dsh.planApproved)
    await quiet()
    assert.deepEqual(handoffs(await pending(p.client)), [])
  })
}
