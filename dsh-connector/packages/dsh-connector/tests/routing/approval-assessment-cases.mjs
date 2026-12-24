/**
 * Approval cards, server side, SPEC A9, A10 and A11 on the REAL session domain, routing, mailbox and storage
 * (review-x-cases.mjs `domainWorld`; DSH's sandbox mode and session directory are a stub the row sets):
 * - A9 (DT: assessed risk × decision × the model's own risk): what the settlement and DSH's log record, and which
 *   grants are refused;
 * - A10 (DT: a standing grant × what the later call adds; EP: the session's mode and directory; the byte bound);
 * - A11 (DT: an earlier connector's grant record, kind × state × whether storage deletes it; ST: start, another
 *   start, Take back and Hand over again, a succession);
 * and, from the third contract (SPEC-3), B1 (DT: a blocked request × each answer, both ways to answer), B2 (ST: the
 * session changes while an answer is being stored × whether storing succeeds) and B3 (an old grant before the sweep).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { sleep } from 'dsh-connector-test-helpers/wait'
import { APPROVAL_DECISION, GRANT_KIND, REFUSAL, RISK } from '../../mcp-schema/index.js'
import { quiet, until } from './cases.mjs'
import { REVIEW_X as RX } from './constants.mjs'
import { allow, answer, asked, domainWorld, ended, exactGrant, fateOf, grantFor, grantsUnit, highRiskLines, injected, listed, manage, moduleOf, offerFor, row } from './review-x-cases.mjs'

const S = RX.sessions.s
const D = RX.dsh
const FULL = Object.freeze({ sandbox_permissions: 'danger-full-access', justification: 'fixture' })
const LOW = RX.lowCommand(1)
/** Calls the connector does not assess low. [part, command, more arguments]. */
const NOT_LOW = Object.freeze([
  ['unknown', RX.command(1), {}],
  ['high: a recursive delete', 'rm -rf fbtest-rx-build', {}],
  ['high: a read-only command asking for full access', LOW, FULL],
])
const GRANTS = Object.freeze({
  [GRANT_KIND.exact]: () => ({ kind: GRANT_KIND.exact, expiresAt: Date.now() + RX.grantMs }),
  [GRANT_KIND.prefix]: (command) => ({ kind: GRANT_KIND.prefix, prefix: command, expiresAt: Date.now() + RX.grantMs }),
})
const grant = (kind, command) => ({ decision: APPROVAL_DECISION.grant, risk: RISK.low, reason: RX.allowReason, grant: GRANTS[kind](command) })

async function managedWorld(t, sdk, options) {
  const x = await domainWorld(t, sdk, options)
  await manage(x, S, x.A)
  return x
}
/** A standing prefix grant for `command`, made by answering its own call. */
async function prefixGranted(x, command) {
  const r = await asked(x, S, command)
  const reply = await answer(x, r, grant(GRANT_KIND.prefix, command))
  assert.equal(reply?.ok, true, 'the grant of a low request was refused: ' + JSON.stringify(reply))
  assert.equal(await r.outcome, D.outcome.allowed)
  return reply.grantId
}

// ------------------------------------------------------------------------------------------------ A9

function a9(sdk) {
  for (const [part, command, extra] of NOT_LOW) {
    row(sdk, 'APPR-A9', `DT (allow sent as low; ${part})`, 'accepted and the call runs; the settlement and one high-risk log line record it as high', async (t) => {
      const x = await managedWorld(t, sdk)
      const r = await asked(x, S, command, extra)
      assert.deepEqual(await answer(x, r, allow()), { ok: true })
      assert.equal(await r.outcome, D.outcome.allowed)
      assert.deepEqual(x.settlements.map((s) => [s.risk, s.reason]), [[RISK.high, RX.allowReason]])
      const lines = highRiskLines(x)
      assert.equal(lines.length, 1, 'not exactly one high-risk line')
      for (const word of [S, r.approvalId, x.A, RX.allowReason]) assert.ok(lines[0].text.includes(word), `the record lacks ${word}: ${lines[0].text}`)
    })
    row(sdk, 'APPR-A9', `DT (prompt_answer allow sent as low; ${part})`, 'accepted; one high-risk log line names the prompt', async (t) => {
      const x = await domainWorld(t, sdk)
      const c = x.call(S, command, extra)
      let prompt
      await until(async () => { prompt = (await x.d.interactions.listPrompts()).find((p) => p.sessionId === S); return prompt }, 'the stock prompt to show')
      const reply = await x.d.interactions.answerPrompt({ promptId: prompt.promptId, ...allow(), principalKey: x.A })
      assert.equal(reply?.ok, true, JSON.stringify(reply))
      assert.equal(await c.outcome, D.outcome.allowed)
      assert.deepEqual(highRiskLines(x).map((line) => line.text.includes(prompt.promptId)), [true])
    })
    for (const kind of Object.keys(GRANTS)) {
      row(sdk, 'APPR-A9', `DT (grant ${kind} sent as low; ${part})`, `→ ${REFUSAL.grantNeedsLowRisk}; nothing granted or stored; the offer stays live and an allow then decides it once`, async (t) => {
        const x = await managedWorld(t, sdk)
        const r = await asked(x, S, command, extra)
        assert.deepEqual(await answer(x, r, grant(kind, command)), { ok: false, code: REFUSAL.grantNeedsLowRisk })
        assert.deepEqual([await listed(x), x.seam.records(RX.grantsDomain), x.settlements], [[], [], []])
        assert.ok(offerFor(x, S, command), 'a refused grant ended the offer')
        assert.equal(r.settled(), false)
        assert.deepEqual(await answer(x, r, allow()), { ok: true })
        assert.equal(await r.outcome, D.outcome.allowed)
        assert.equal(await fateOf(x, S, command, extra), 'offered', 'an allow left a standing grant behind')
      })
    }
  }
  row(sdk, 'APPR-A9', 'DT (allow sent as low; assessed low)', 'recorded as low; no high-risk line', async (t) => {
    const x = await managedWorld(t, sdk)
    const r = await asked(x, S, LOW)
    assert.deepEqual(await answer(x, r, allow()), { ok: true })
    assert.equal(await r.outcome, D.outcome.allowed)
    assert.deepEqual([x.settlements.map((s) => s.risk), highRiskLines(x)], [[RISK.low], []])
  })
  for (const [part, at] of [['mode unknown', { mode: undefined }], ['directory unknown', { root: undefined }], ['a full-access session', { mode: FULL.sandbox_permissions }], ['another machine', { host: RX.host }]]) {
    row(sdk, 'APPR-A9', `EP (${part})`, `a read-only command is not assessed low: a grant → ${REFUSAL.grantNeedsLowRisk}`, async (t) => {
      const x = await managedWorld(t, sdk)
      Object.assign(x.policy, at)
      const r = await asked(x, S, LOW)
      assert.deepEqual(await answer(x, r, exactGrant()), { ok: false, code: REFUSAL.grantNeedsLowRisk })
    })
  }
  row(sdk, 'APPR-A9', 'EP (another machine: the offer)', 'the descriptor\'s workdir names the machine and the directory there', async (t) => {
    const x = await managedWorld(t, sdk)
    x.policy.host = RX.host
    const r = await asked(x, S, LOW)
    assert.equal(r.offer.descriptor.assessment?.workdir, `${RX.host.id}:${RX.host.cwd}`)
  })
}

// ------------------------------------------------------------------------------------------------ A10

/** A later call under the prefix grant of LOW. [part, command, more arguments, fate]. `description: undefined` leaves it out. */
const LATER = Object.freeze([
  ['the same', LOW, {}, 'covered'], ['longer', LOW + ' more', {}, 'covered'], ['a read-only command after it', LOW + ' && ls src', {}, 'covered'],
  ['a publish after it', LOW + ' && git push', {}, 'offered'], ['a delete after it', LOW + '; rm -rf build', {}, 'offered'], ['into a file', LOW + ' > notes.txt', {}, 'offered'],
  ['a substitution', LOW + ' $(id)', {}, 'offered'], ['into a shell', LOW + ' | sh', {}, 'offered'], ['in the background', LOW + ' &', {}, 'offered'],
  ['a file outside the directory', LOW + ' && cat /etc/passwd', {}, 'offered'], ['asking for full access', LOW, FULL, 'offered'],
  ['run_in_background', LOW, { run_in_background: true }, 'offered'], ['without a description (the persistent shell)', LOW, { description: undefined }, 'offered'],
])
/** [the command granted as a prefix, later calls it covers, later calls it does not]. */
const BUILDS = Object.freeze([
  ['npm test', ['npm test'], ['npm test && fbtest-rx-x', 'npm test -- x', 'npm test > a.txt', 'npm test:x', 'npm test && ls']],
  ['git commit -m fix', ['git commit -m fix', 'git commit -m fix -m more'], ['git commit -m fix --amend', 'git commit -m fix --no-verify', 'git commit -m fix; git push']],
])
function a10(sdk) {
  for (const [part, command, extra, fate] of LATER) {
    row(sdk, 'APPR-A10', `DT (a prefix grant, then: ${part})`, fate, async (t) => {
      const x = await managedWorld(t, sdk)
      await prefixGranted(x, LOW)
      assert.equal(await fateOf(x, S, LOW), 'covered', 'the grant covers nothing')
      assert.equal(await fateOf(x, S, command, extra), fate)
    })
  }
  for (const [part, at] of [['the mode turns to full access', { mode: FULL.sandbox_permissions }], ['the mode is unknown', { mode: undefined }], ['the directory is unknown', { root: undefined }], ['the calls run on another machine', { host: RX.host }]]) {
    row(sdk, 'APPR-A10', `ST (exact and prefix grants; ${part}; back again)`, 'neither covers while the call is not assessed low; both cover again after', async (t) => {
      const x = await managedWorld(t, sdk)
      const exact = await grantFor(x, S, RX.lowCommand(2))
      await prefixGranted(x, LOW)
      Object.assign(x.policy, at)
      for (const command of [exact.command, LOW]) assert.equal(await fateOf(x, S, command), 'offered', command)
      Object.assign(x.policy, RX.policy)
      for (const command of [exact.command, LOW]) assert.equal(await fateOf(x, S, command), 'covered', command)
    })
  }
  // The owner, 2026-12-24: tests, builds and local commits are low, so a grant may be made for them.
  row(sdk, 'APPR-A10', 'DT (prefix grants of npm test and git commit × what follows)', 'covered only while the later call is low itself', async (t) => {
    const x = await managedWorld(t, sdk)
    for (const [prefix, covered, offered] of BUILDS) {
      await prefixGranted(x, prefix)
      for (const command of covered) assert.equal(await fateOf(x, S, command), 'covered', command)
      for (const command of offered) assert.equal(await fateOf(x, S, command), 'offered', command)
    }
  })
  row(sdk, 'APPR-A10', 'BVA (a covered command longer than the argument bound)', 'rejected before any grant and any offer; no use is counted', async (t) => {
    const x = await managedWorld(t, sdk)
    const grantId = await prefixGranted(x, LOW)
    const long = x.call(S, LOW + ' word'.repeat(RX.readLimits.argumentExcerptBytes))
    assert.equal(await long.outcome, D.outcome.rejected)
    assert.equal(long.stockShown(), false)
    assert.deepEqual(x.w.routing.liveOffers(S), [])
    await quiet()
    assert.equal((await x.d.interactions.listGrants()).find((g) => g.grantId === grantId).uses, 0)
  })
}

// ------------------------------------------------------------------------------------------------ A11

/** The grants' durable layout before this change: the record's known members, without the new format mark. */
const LEGACY = Object.freeze({ version: 1, layout: 'per-record', id: 'grt_00000000000000000000000000000001' })
const LEGACY_STATES = Object.freeze(['active', 'pending', 'ended'])
/** Writes A's old grant for LOW in S straight into the grants' domain, as an earlier connector stored it. */
async function seedLegacy(sdk, w, A, kind, state) {
  const { argumentsDigest } = await moduleOf(sdk, path.join(path.dirname(RX.grantsEntry), 'call-log.js'), ['argumentsDigest'])
  const args = { description: RX.shellDescription, [RX.shellArgument]: LOW }
  const domain = await w.ctx.storageDomain.open(w.helpers.defineDomain({
    name: RX.grantsDomain.domain, version: LEGACY.version, layout: LEGACY.layout, tables: { [RX.grantsDomain.table]: w.helpers.domainTable({ parse: (value) => value }) },
  }))
  await domain.table(RX.grantsDomain.table).put(LEGACY.id, {
    sessionId: S, principalKey: A, toolName: RX.shellTool, kind, ...(kind === GRANT_KIND.exact ? { argumentsDigest: argumentsDigest(args) } : { prefix: LOW }),
    createdAt: Date.now(), expiresAt: Date.now() + RX.grantMs, uses: 0, ...(state === 'active' ? {} : { state }),
  })
  await domain.close()
}
/** Storage that refuses to delete grant records, and (`marks`) to write them too, until `stop()`. */
function refuseDeletes(seam, marks = false) {
  const faults = ['delete', 'deleteMany', ...(marks ? ['put', 'update'] : [])].map((op) => seam.fail({ ...RX.grantsDomain, op }))
  return () => { for (const fault of faults) fault.stop() }
}
/** A world whose connector starts over an earlier connector's grant, S managed by A already. */
function legacyWorld(t, sdk, { kind = GRANT_KIND.exact, state = 'active', arm = () => {} } = {}) {
  return domainWorld(t, sdk, { before: async (w, { seam, A }) => {
    assert.deepEqual(await w.managed.manage(S, A), { ok: true }, 'harness: manage refused')
    await seedLegacy(sdk, w, A, kind, state)
    arm(seam)
  } })
}
/** The old grant has no effect: its call is offered, and nobody lists it. */
async function assertDead(x, when) {
  assert.equal(await fateOf(x, S, LOW), 'offered', `the old grant covers ${when}`)
  assert.deepEqual(await listed(x), [], `the old grant is listed ${when}`)
}
const stored = (x) => x.seam.records(RX.grantsDomain).some(([id]) => id === LEGACY.id)

function a11(sdk) {
  for (const kind of Object.keys(GRANTS)) for (const state of LEGACY_STATES) {
    row(sdk, 'APPR-A11', `DT (an old ${kind} grant, ${state})`, 'covers and lists nothing from the first start on; its record is deleted', async (t) => {
      const x = await legacyWorld(t, sdk, { kind, state })
      await assertDead(x, 'after the start')
      await until(() => !stored(x), 'the old record to be deleted')
      await x.restart()
      await assertDead(x, 'after another start')
    })
    for (const marks of [false, true]) {
      row(sdk, 'APPR-A11', `ST (an old ${kind} grant, ${state}; storage refuses its delete${marks ? ' and every write' : ''} on two starts)`, 'the connector starts; the grant never covers or lists; once storage works again it is deleted', async (t) => {
        const x = await legacyWorld(t, sdk, { kind, state, arm: (seam) => refuseDeletes(seam, marks) })
        await assertDead(x, 'though its delete failed')
        await x.restart((again) => refuseDeletes(again.seam, marks))
        await assertDead(x, 'after a second start whose delete failed')
        await x.restart()
        await assertDead(x, 'after a start whose delete worked')
        await until(() => !stored(x), 'the old record to be deleted')
      })
    }
  }
  row(sdk, 'APPR-A11', 'ST (delete refused → Take back → Hand over again)', 'the old grant does not revive', async (t) => {
    const x = await legacyWorld(t, sdk, { arm: refuseDeletes })
    assert.deepEqual(await x.w.handover.takeBack(S), { ok: true })
    await manage(x, S, x.A)
    await quiet()
    await assertDead(x, 'after Take back and Hand over')
  })
  row(sdk, 'APPR-A11', 'ST (delete refused → succession A → B)', 'the old grant does not move to B: it covers and lists nothing', async (t) => {
    const x = await legacyWorld(t, sdk, { arm: refuseDeletes })
    assert.equal((await x.w.routing.succeedPrincipal(x.A, x.B, async () => ({ ok: true })))?.ok, true)
    await x.w.routing.afterChanges?.(async () => {})
    await quiet()
    assert.equal(x.w.managed.managerOf(S), x.B)
    await assertDead(x, 'under its successor')
  })
  row(sdk, 'APPR-A11', 'EP (a new grant beside an old one whose delete is refused)', 'the new grant covers, is the only one listed, survives a restart with its uses, and once revoked nothing covers', async (t) => {
    let stop
    const x = await legacyWorld(t, sdk, { arm: (seam) => { stop = refuseDeletes(seam) } })
    await assertDead(x, 'before the new grant')
    const { grantId } = await grantFor(x, S, LOW)
    assert.deepEqual(await listed(x), [grantId])
    await until(async () => (await x.d.interactions.listGrants())[0]?.uses === 1, 'the use to be counted')
    stop()
    await x.restart()
    assert.deepEqual((await x.d.interactions.listGrants()).map((g) => [g.grantId, g.uses]), [[grantId, 1]])
    assert.equal(await fateOf(x, S, LOW), 'covered', 'a new grant did not survive the restart')
    assert.deepEqual(await x.d.interactions.revokeGrant({ grantId, reason: RX.reason, principalKey: x.A }), { ok: true })
    await assertDead(x, 'after the new grant was revoked')
  })
  row(sdk, 'APPR-A11', 'BVA (a new grant at its end time)', 'covers before it, not after, a restart between', async (t) => {
    const x = await managedWorld(t, sdk)
    const r = await asked(x, S, LOW)
    const reply = await answer(x, r, exactGrant(Date.now() + RX.shortGrantMs))
    assert.equal(reply?.ok, true, JSON.stringify(reply))
    await r.outcome
    await x.restart()
    assert.equal(await fateOf(x, S, LOW), 'covered')
    await sleep(reply.expiresAt - Date.now() + RX.tickMs)
    await assertDead(x, 'past its end')
  })
}

// ------------------------------------------------------------------------------------------------ SPEC-3 B1

const SECRET = 'hunter2Fake'
/** A mask may cover what this unknown program does, and holds white space, so it is blocked; curl's is certainly data. */
const BLOCKED = `fbtest-rx-deploy --token '${SECRET} more'`
const DATA = `curl -u u:${SECRET} https://h.example`
const high = () => ({ ...allow(), risk: RISK.high })
const reject = () => ({ decision: APPROVAL_DECISION.reject, reason: RX.reason })
/** Every answer that would let the call run. */
const LETTING = Object.freeze({ 'allow, low sent': allow, 'allow, high sent': high, 'grant exact': () => grant(GRANT_KIND.exact, BLOCKED), 'grant prefix': () => grant(GRANT_KIND.prefix, BLOCKED) })
/** The stock prompt of an unmanaged call. */
async function promptOf(x) {
  let prompt
  await until(async () => { prompt = (await x.d.interactions.listPrompts()).find((p) => p.sessionId === S); return prompt }, 'the stock prompt to show')
  return prompt
}
function b1(sdk) {
  row(sdk, 'APPR3-B1', `DT (approval_answer: ${Object.keys(LETTING).join('; ')}; reject)`, `each that lets it run → ${REFUSAL.argumentsIncomplete}, nothing stored or recorded, the offer live; reject then decides`, async (t) => {
    const x = await managedWorld(t, sdk)
    const r = await asked(x, S, BLOCKED)
    assert.equal(r.offer.descriptor.assessment.blocked, 'hidden')
    for (const [label, make] of Object.entries(LETTING)) assert.deepEqual(await answer(x, r, make()), { ok: false, code: REFUSAL.argumentsIncomplete }, label)
    assert.ok(offerFor(x, S, BLOCKED), 'a refused answer ended the offer')
    assert.equal(r.settled(), false)
    assert.deepEqual([x.settlements, x.seam.records(RX.grantsDomain), highRiskLines(x)], [[], [], []])
    assert.deepEqual(await answer(x, r, reject()), { ok: true })
    assert.equal(await r.outcome, D.outcome.rejected)
  })
  row(sdk, 'APPR3-B1', 'DT (prompt_answer: allow, low and high sent; reject)', `allow → ${REFUSAL.argumentsIncomplete}, the prompt still shows; reject then decides`, async (t) => {
    const x = await domainWorld(t, sdk)
    const c = x.call(S, BLOCKED)
    const { promptId } = await promptOf(x)
    for (const make of [allow, high]) assert.deepEqual(await x.d.interactions.answerPrompt({ promptId, ...make(), principalKey: x.A }), { ok: false, code: REFUSAL.argumentsIncomplete })
    assert.equal((await promptOf(x)).promptId, promptId)
    assert.equal(c.settled(), false)
    assert.deepEqual(highRiskLines(x), [])
    assert.equal((await x.d.interactions.answerPrompt({ promptId, ...reject(), principalKey: x.A })).ok, true)
    assert.equal(await c.outcome, D.outcome.rejected)
  })
  row(sdk, 'APPR3-B1', 'EP (a masked credential that is certainly data)', `a grant → ${REFUSAL.grantNeedsLowRisk}; an allow is accepted, recorded as high; the log never holds the secret`, async (t) => {
    const x = await managedWorld(t, sdk)
    const r = await asked(x, S, DATA)
    assert.equal(r.offer.descriptor.assessment.blocked, undefined)
    assert.deepEqual(await answer(x, r, exactGrant()), { ok: false, code: REFUSAL.grantNeedsLowRisk })
    assert.deepEqual(await answer(x, r, allow()), { ok: true })
    assert.equal(await r.outcome, D.outcome.allowed)
    assert.equal(highRiskLines(x).length, 1)
    assert.equal(x.w.logger.lines.some((line) => line.text.includes(SECRET)), false, 'the secret is in the log')
  })
}

// ------------------------------------------------------------------------------------------------ SPEC-3 B2

/** How a waiting session changes. [part, its new place, DSH's log event, what the new description says]. */
const CHANGES = Object.freeze([
  ['the mode', { mode: 'danger-full-access' }, D.modeEvent, (a) => assert.equal(a.mode, 'danger-full-access')],
  ['the directory', { root: '/fbtest/rx/moved' }, D.directoryEvent, (a) => assert.equal(a.workdir, '/fbtest/rx/moved')],
])
/** Answers `r` and holds the answer while it is being stored: `finish(error)` lets it land, or fail with `error`. */
async function storing(x, r, a) {
  const reached = Promise.withResolvers()
  const opened = Promise.withResolvers()
  x.switches.storing = async () => { x.switches.storing = undefined; reached.resolve(); await opened.promise }
  const reply = ended(answer(x, r, a))
  await reached.promise
  return (error) => { if (error === undefined) opened.resolve(); else opened.reject(error); return reply }
}
function change(x, r, at, type) {
  Object.assign(x.policy, at)
  x.w.ctx.emit(D.sessionEvent, r.session, { type, data: {} })
}
function b2(sdk) {
  for (const [part, at, type, assertNew] of CHANGES) for (const [label, make] of [['allow', allow], ['grant', exactGrant], ['reject', reject]]) {
    row(sdk, 'APPR3-B2', `ST (${label} being stored → ${part} changes → storing fails)`, 'no success; one new offer with the new description, the old id expired, no grant; the new one decides the call', async (t) => {
      const x = await managedWorld(t, sdk)
      const r = await asked(x, S, LOW)
      const finish = await storing(x, r, make())
      change(x, r, at, type)
      const end = await finish(injected())
      assert.ok(end.error !== undefined || end.value?.ok === false, 'an answer that was not stored succeeded: ' + JSON.stringify(end.value))
      await until(() => { const now = offerFor(x, S, LOW); return now !== undefined && now.descriptor.approvalId !== r.approvalId }, 'the request offered again')
      const offers = x.w.routing.liveOffers(S)
      assert.equal(offers.length, 1)
      const [{ descriptor }] = offers
      assertNew(descriptor.assessment)
      assert.equal(r.settled(), false)
      assert.deepEqual(await answer(x, r, allow()), { ok: false, code: REFUSAL.expired })
      assert.deepEqual([await listed(x), x.seam.records(RX.grantsDomain)], [[], []])
      assert.deepEqual(await answer(x, { approvalId: descriptor.approvalId }, allow()), { ok: true })
      assert.equal(await r.outcome, D.outcome.allowed)
    })
  }
  row(sdk, 'APPR3-B2', 'ST (allow being stored → nothing changes → storing fails)', 'the same offer stays and its answer can be sent again', async (t) => {
    const x = await managedWorld(t, sdk)
    const r = await asked(x, S, LOW)
    const end = await (await storing(x, r, allow()))(injected())
    assert.ok(end.error !== undefined || end.value?.ok === false)
    await quiet()
    assert.deepEqual(x.w.routing.liveOffers(S).map((o) => o.descriptor.approvalId), [r.approvalId])
    assert.deepEqual(await answer(x, r, allow()), { ok: true })
    assert.equal(await r.outcome, D.outcome.allowed)
  })
  row(sdk, 'APPR3-B2', 'ST (allow being stored → the mode changes → stored)', 'the answer stands: the call runs once and is not offered again', async (t) => {
    const x = await managedWorld(t, sdk)
    const r = await asked(x, S, LOW)
    const finish = await storing(x, r, allow())
    change(x, r, CHANGES[0][1], CHANGES[0][2])
    assert.deepEqual(await finish(), { value: { ok: true } })
    assert.equal(await r.outcome, D.outcome.allowed)
    await quiet()
    assert.deepEqual(x.w.routing.liveOffers(S), [])
  })
}

// ------------------------------------------------------------------------------------------------ SPEC-3 B3

/** The members an earlier connector's record had: no format mark among them. */
const OLD_MEMBERS = Object.freeze(['sessionId', 'principalKey', 'toolName', 'kind', 'argumentsDigest', 'createdAt', 'expiresAt', 'uses'])
function b3(sdk) {
  for (const kind of Object.keys(GRANTS)) {
    row(sdk, 'APPR3-B3', `ST (an old ${kind} grant: before the sweep → its delete fails → restart, before and after the sweep)`, 'it covers and lists nothing at any point', async () => {
      const u = await grantsUnit(sdk)
      assert.equal(u.covers(), u.id, 'harness: a new grant does not cover')
      const record = u.table.get(u.id)
      const old = Object.fromEntries(OLD_MEMBERS.filter((name) => record[name] !== undefined).map((name) => [name, record[name]]))
      if (kind === GRANT_KIND.prefix) { delete old.argumentsDigest; Object.assign(old, { kind, prefix: u.args[RX.shellArgument] }) }
      await u.table.put(u.id, old)
      u.table.failDeletes = true
      for (const sweep of [false, true, false, true]) {
        await u.restart({ sweep })
        assert.deepEqual([u.covers(), u.listedIds()], [undefined, []], sweep ? 'after the sweep' : 'before the sweep')
      }
      assert.ok(u.table.deleteCalls > 0, 'harness: no delete was tried')
      u.grants.stop()
    })
  }
}

export function registerApprovalAssessmentCases(sdk) {
  a9(sdk)
  a10(sdk)
  a11(sdk)
  b1(sdk)
  b2(sdk)
  b3(sdk)
}
