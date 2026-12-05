/**
 * F-PAIR black-box cases (v3-tasks.md row F-PAIR; .runtime/reports/v3-w3-briefs.md "F-PAIR test
 * brief"): AUTH-UC-05 (decisions; the page parts are E2E-CORE's), AUTH-DT-06, AUTH-ST-03 (the rows
 * that are not the warning's UI), NAME-UC-02 (core part), NAME-DT-03 (core reaction), and
 * `token-revoked` (F-PAIR owns it): AUTH-ST-03 row 10 and HOST-UC-04 main as core sees it. A token
 * core holds a paired record for, when refused, gives state `token-refused` with code
 * `token-revoked`; a token it never paired with gives `TOKEN_REFUSED` (K3 child.d.ts).
 * Requirements R-ID-02/05/07/10/13, R-OA-18/19, R-FB-04, R-NAME-02/03/05, R-HOST-10.
 *
 * Techniques, and only the five of the test-design README: Use Case first (AUTH-UC-05,
 * NAME-UC-02, HOST-UC-04: each test names its flow step), then EP (AUTH-EP-03 rows 2c/2d and the
 * `token-revoked` partitions), BVA (AUTH-BVA-02 at core's settings validator), Decision Table
 * (AUTH-DT-06, NAME-DT-03: one test per rule) and State Transition (AUTH-ST-03: one test per
 * transition, plus one invalid transition).
 *
 * Level: unit, as AUTH-DT-06 says ("core with a fake link"): core's pairing module (subject.mjs
 * names its assumed entry) driving core's own link against a fake connector on loopback
 * (fake-connector.mjs, F-PAIR's own copy of the F-LINK pattern) whose pair registry follows K1's
 * rules (fishball-test-helpers/fake-connector FakePairs). The NAME-UC-02 rows ran over C-PAIR's real
 * merged pair store; that store left with the connector (6b7c53bf), so they run over FakePairs too:
 * what is under test is core's reaction to K1's `set_name` answers, which FakePairs derives from
 * K1's rules (`checkName`, `nameKey`). The page rows (todo E2E-CORE / E2E-UI) are not ported: the
 * page is fishball-ui's. Registered once on the current DSH.
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { FakePairs, startFakeConnector } from 'fishball-test-helpers/fake-connector'
import { CODE, CUSTOM_TOKEN_FIELD, FIXTURE, HARNESS, IDENTITY, ID_ROWS, K1, NAME, OWN_NAMES, RELAYED, SETTING, STATE, UNNAMEABLE, WEB, mcpUrl, token } from './constants.mjs'
import { checkId, defer, pairingWorld, untilTrue } from './subject.mjs'

/** The fake token registry's entries: core's token, the "new token" of A2 / ST-03 row 7, another agent's. */
const ENTRY = Object.freeze({ core: FIXTURE.entry(1), next: FIXTURE.entry(2), other: FIXTURE.entry(9) })

/**
 * One world: core's token (ENTRY.core, under FIXTURE.ref) and a second, unbound token
 * (ENTRY.next, under FIXTURE.refNext) in the credential store, core's `identity.id` =
 * FIXTURE.coreId unless `settings` says otherwise. `bind` pre-binds entries before core starts:
 * `[entryKey, id, name?]` (another client paired them).
 */
async function world(t, { bind = [], settings = {}, store, coreEnabled = true, extraTokenFields, start = true } = {}) {
  const secrets = { core: token(), next: token(), other: token() }
  const entries = [
    { entryKey: ENTRY.core, secret: secrets.core, enabled: coreEnabled },
    { entryKey: ENTRY.next, secret: secrets.next },
    { entryKey: ENTRY.other, secret: secrets.other },
  ]
  const pairs = store ?? new FakePairs()
  for (const [entryKey, id, name] of bind) await pairs.pair(entryKey, id, name, FIXTURE.pairedAt)
  const w = await pairingWorld(t, {
    entries,
    refs: { [FIXTURE.ref]: secrets.core, [FIXTURE.refNext]: secrets.next },
    settings: { [IDENTITY.idKey]: FIXTURE.coreId, [SETTING.tokenRef]: FIXTURE.ref, ...settings },
    store: pairs,
    extraTokenFields,
    start,
  })
  return Object.assign(w, { secrets })
}

/** AUTH-UC-05 main: a fresh token pairs, the record is written and core works. */
async function pairedWorld(t, options) {
  const w = await world(t, options)
  await w.untilView('paired')
  await w.untilStatus(STATE.connected)
  return w
}
/** A world whose pre-bound entry `[entryKey, id, name?]` holds core in pairing state `view`. */
async function heldWorld(t, binding, view) {
  const w = await world(t, { bind: [binding] })
  await w.untilView(view)
  return w
}
/** A1 / DT-06 rule 2 / ST-03 row 2: the token is already bound to core's own id (core has no record). */
const warnMatchWorld = (t) => heldWorld(t, [ENTRY.core, FIXTURE.coreId, FIXTURE.boundName], 'warnMatch')
/** A3 / DT-06 rule 3 / ST-03 row 6: the token is bound to another id. */
const warnMismatchWorld = (t) => heldWorld(t, [ENTRY.core, FIXTURE.otherId, FIXTURE.boundName], 'warnMismatch')
/** A5 / DT-06 rule 10 / ST-03 row 12: another entry holds core's id. */
const needIdWorld = (t) => heldWorld(t, [ENTRY.other, FIXTURE.coreId], 'needId')

const pairCalls = (w) => w.f.callsOf(K1.TOOL.pair)
const setNameCalls = (w) => w.f.callsOf(K1.TOOL.setName)
const lastPairResult = (w) => pairCalls(w).at(-1)?.result
/** What core sent since request index `from`, as `METHOD path` lines. */
const sentSince = (w, from) => w.f.requests.slice(from).map((r) => `${r.method} ${r.path}`)

/** Nothing core stored (the records' files) holds a token value or an access token (R-ID-07: non-secret). */
function assertNoSecretKept(w) {
  const secrets = [...Object.values(w.secrets), ...w.f.issuedTokens()]
  const kept = w.storedText()
  assert.deepEqual(secrets.filter((s) => kept.includes(s)).map((s) => s.slice(0, K1.TOKEN_VALUE.generatedPrefix.length) + '…'), [], 'a secret is in a stored record')
}
/**
 * A refused name as core reports it (Fishball (c), R-NAME-03): the tool that refused it, the
 * code, and the name in use as K1 `principalLabel` (no name: `ID: <id>`, core's id here).
 */
const nameIssue = (source, code, nameInUse) => ({ source, code, inUse: K1.principalLabel(nameInUse, FIXTURE.coreId) })

/**
 * Every pairing hold (a warning, need-token, need-id, id-mismatch) shows TargetStatus
 * token-refused / TOKEN_REFUSED and sends nothing while held, a rename included (Fishball
 * answer 2, 2026-11-15; AUTH-UC-05 E1, DT-06 rule 8): one quiet window after the rename, counted
 * from request index `from` (default now).
 */
async function assertHeld(w, from = w.f.requests.length) {
  assert.deepEqual(w.status(), { state: STATE.refused, code: CODE.refused })
  w.settings.save(IDENTITY.nameKey, NAME.renamed)
  await sleep(HARNESS.quietMs)
  assert.deepEqual(sentSince(w, from), [], 'core sent requests while held')
}

/** How many paired records core holds for this target. */
const recordCount = async (w) => (await w.records()).length
/** How often core presented `secret` in token requests since token request index `from`. */
const usesSince = (w, from, secret) => w.f.tokenSecrets().slice(from).filter((s) => s === secret).length

export function registerFPairCases() {
  // ================================================================ Use Cases (first)
  // ---------------------------------------------------------------- AUTH-UC-05
  caseTest('AUTH-UC-05', 'main 1', `no record: core authenticates as identity.id and calls pair({name: identity.name}), default "${IDENTITY.defaultName}"`, async (t) => {
    const w = await pairedWorld(t)
    assert.deepEqual(pairCalls(w).map((c) => ({ clientId: c.clientId, entryKey: c.entryKey, name: c.args?.name })), [{ clientId: FIXTURE.coreId, entryKey: ENTRY.core, name: IDENTITY.defaultName }])
    assert.deepEqual([...new Set(w.f.tokenClientIds())], [FIXTURE.coreId], 'a token request used a client id other than identity.id (R-FB-04)')
  })

  // WarnMatch: an unconfirmed Continue and the open warning send nothing (E1, ST-03 row 3), then
  // a confirmed Continue writes the record (A1).
  caseTest('AUTH-UC-05', 'E1, A1 (Continue) / AUTH-ST-03 3 (core)', 'while the warning is open core sends nothing (no tool call, subscription or set_name) and an unconfirmed Continue is not-confirmed (stays WarnMatch, no record); Continue then writes the record and core works, without another pair call', async (t) => {
    const w = await warnMatchWorld(t)
    const from = w.f.requests.length
    assert.deepEqual(await w.choose('continue', false), { ok: false, code: RELAYED.refusal.notConfirmed })
    await assertHeld(w, from)
    assert.equal(w.view().state, w.state('warnMatch'))
    assert.equal(await recordCount(w), 0)
    await w.choose('continue')
    await w.untilView('paired')
    await w.untilStatus(STATE.connected)
    assert.equal(await recordCount(w), 1)
    assert.equal(pairCalls(w).length, 1, 'Continue sent pair again')
    assert.ok(await untilTrue(() => w.f.eventListens().length > 0), 'core does not listen after Continue')
    assertNoSecretKept(w)
  })

  caseTest('AUTH-UC-05', 'A2 / AUTH-ST-03 5 (match)', 'Use a new token and a new id: NeedToken with no record, the old token is no longer used; core pairs again with the new reference and id', async (t) => {
    const w = await warnMatchWorld(t)
    assert.deepEqual(await w.choose('newTokenAndId'), { ok: true })
    await w.untilView('needToken')
    assert.equal(await recordCount(w), 0)
    const from = w.f.tokenRequests().length
    await assertHeld(w)
    w.settings.save(SETTING.tokenRef, FIXTURE.refNext)
    w.settings.save(IDENTITY.idKey, FIXTURE.coreIdNext)
    await w.untilView('paired')
    const last = pairCalls(w).at(-1)
    assert.deepEqual({ entryKey: last.entryKey, clientId: last.clientId }, { entryKey: ENTRY.next, clientId: FIXTURE.coreIdNext })
    assert.equal(usesSince(w, from, w.secrets.core), 0, 'core used the old token after choosing a new one')
  })

  // ---------------------------------------------------------------- NAME-UC-02 (core part; FakePairs, K1's rules)
  /** HF paired as "Fishball", while another principal holds "Ops" (the connector's real store is dsh-connector's subject). */
  async function namedWorld(t) {
    const store = new FakePairs()
    const w = await pairedWorld(t, { store, bind: [[ENTRY.other, FIXTURE.otherId, NAME.other]] })
    assert.equal(store.pairOf(ENTRY.core)?.name, IDENTITY.defaultName, 'precondition: HF is paired as "Fishball"')
    return Object.assign(w, { name: () => store.pairOf(ENTRY.core)?.name })
  }
  /** The owner saves `identity.name`; resolves once core's set_name for it has been answered. */
  async function rename(w, value) {
    const before = setNameCalls(w).length
    w.settings.save(IDENTITY.nameKey, value)
    assert.ok(await untilTrue(() => setNameCalls(w).slice(before).some((c) => c.result !== undefined)), `no set_name after setting identity.name = ${JSON.stringify(value)}`)
    return setNameCalls(w).slice(before)
  }

  // F-OWN-SCHEMA: exercise normalization through pairing, not its private sameName helper.
  for (const name of OWN_NAMES) {
    caseTest('OWN-NAME', JSON.stringify(name), 'EP normalized-equivalent setting sends no set_name after reconnect', async (t) => {
      const normalized = K1.normaliseName(name)
      const w = await namedWorld(t)
      // Normalisation does not validate: controls survive it and whitespace may become empty.
      // Empty raw setting is separately the documented request to become nameless.
      if (name === IDENTITY.cleared || normalized === IDENTITY.cleared || UNNAMEABLE.test(normalized)) {
        await rename(w, name)
        if (name === IDENTITY.cleared) assert.equal(w.name(), null)
        else {
          assert.ok(await untilTrue(() => w.view().nameIssue?.code === K1.REFUSAL.nameInvalid), 'name-invalid was not reported')
          assert.equal(w.view().nameIssue?.code, K1.REFUSAL.nameInvalid)
        }
        return
      }
      await rename(w, normalized)
      const before = setNameCalls(w).length
      w.settings.edit(IDENTITY.nameKey, name)
      await w.pairing.link.reconnect()
      assert.equal(setNameCalls(w).length, before, 'normalization-equivalent name was sent again')
      assert.equal(w.name(), normalized)
    })
  }

  caseTest('NAME-UC-02', 'main 1–2', `identity.name = "${NAME.renamed}": core calls set_name with it and the connector holds it`, async (t) => {
    const w = await namedWorld(t)
    const calls = await rename(w, NAME.renamed)
    assert.deepEqual(calls.map((c) => c.args), [{ name: NAME.renamed }])
    assert.equal(w.name(), NAME.renamed)
    assert.equal(w.view().nameIssue, null)
  })

  caseTest('NAME-UC-02', 'A2', 'the link was down during the change: after the reconnect core calls set_name with the current setting', async (t) => {
    const w = await namedWorld(t)
    await w.f.drop()
    await w.untilStatus(STATE.unreachable)
    w.settings.save(IDENTITY.nameKey, NAME.renamed)
    await w.f.restore()
    await w.untilStatus(STATE.connected)
    assert.ok(await untilTrue(() => w.name() === NAME.renamed), `the connector still holds ${JSON.stringify(w.name())}`)
    assert.deepEqual(setNameCalls(w).at(-1)?.args, { name: NAME.renamed })
  })

  // E1: "ops" folds onto the held "Ops" (name-taken); E2: 65 characters, one over the maximum (name-invalid).
  const refusedNames = [['E1', `"${NAME.otherFolded}"`, NAME.otherFolded, K1.REFUSAL.nameTaken], ['E2', 'a 65-character name', NAME.tooLong, K1.REFUSAL.nameInvalid]]
  for (const [row, label, value, code] of refusedNames) {
    caseTest('NAME-UC-02', row, `${label} is ${code}: the issue names "${IDENTITY.defaultName}" (in use) with its reason, the name stays and core keeps working`, async (t) => {
      const w = await namedWorld(t)
      const [call] = await rename(w, value)
      assert.equal(call.result.code, code)
      assert.ok(await untilTrue(() => w.view().nameIssue !== null))
      assert.deepEqual(w.view().nameIssue, nameIssue(K1.TOOL.setName, code, IDENTITY.defaultName))
      assert.equal(w.name(), IDENTITY.defaultName)
      assert.equal(w.status().state, STATE.connected)
    })
  }

  caseTest('NAME-UC-02', 'E3', 'clearing identity.name: core calls set_name({name: null}) and the principal is nameless', async (t) => {
    const w = await namedWorld(t)
    const calls = await rename(w, IDENTITY.cleared)
    assert.deepEqual(calls.map((c) => c.args), [{ name: null }])
    assert.equal(w.name(), null)
  })

  // ---------------------------------------------------------------- HOST-UC-04 (main, as core sees it) and token-revoked (R-HOST-10, K3 child.d.ts)
  caseTest('HOST-UC-04', `main / TOKEN-REVOKED EP 2, EP 3`, `the paired entry is switched off: ${STATE.refused} / ${CODE.revoked}, still ${CODE.revoked} after a restart (the record survives; Q-10: core cannot tell why); re-enabling restores the same principal with no pair`, async (t) => {
    const w = await pairedWorld(t)
    const principal = w.f.store.pairOf(ENTRY.core).principalKey
    w.f.setEnabled(ENTRY.core, false)
    assert.equal((await w.untilStatus(STATE.refused)).code, CODE.revoked)
    await w.restart()
    assert.equal((await w.untilStatus(STATE.refused)).code, CODE.revoked)
    w.f.setEnabled(ENTRY.core, true)
    await w.untilStatus(STATE.connected)
    assert.equal(w.f.store.pairOf(ENTRY.core).principalKey, principal)
    assert.equal(pairCalls(w).length, 1, 'core paired again after re-enabling')
  })

  caseTest('TOKEN-REVOKED', 'EP 1', `a token core never paired with is refused → ${STATE.refused} / ${CODE.refused}`, async (t) => {
    const w = await world(t, { coreEnabled: false })
    const status = await w.untilStatus(STATE.refused)
    assert.equal(status.code, CODE.refused)
    assert.equal(await recordCount(w), 0)
    assert.deepEqual(pairCalls(w), [])
  })

  caseTest('TOKEN-REVOKED', 'EP 4', `a refused token under another reference than the paired one → ${CODE.refused} (the record is per target and reference)`, async (t) => {
    const w = await pairedWorld(t)
    w.f.setEnabled(ENTRY.next, false)
    w.settings.save(SETTING.tokenRef, FIXTURE.refNext)
    await untilTrue(() => w.f.tokenSecrets().includes(w.secrets.next))
    assert.equal((await w.untilStatus(STATE.refused)).code, CODE.refused)
  })

  caseTest('AUTH-UC-05', 'main 1 (per target)', 'a record for one target does not skip pair at another target with the same reference', async (t) => {
    const w = await pairedWorld(t)
    const other = await startFakeConnector({ store: new FakePairs(), entries: [{ entryKey: ENTRY.core, secret: w.secrets.core }] })
    defer(t, () => other.stop())
    await w.stop()
    w.settings.save(SETTING.url, mcpUrl(other.port))
    await w.start()
    assert.ok(await untilTrue(() => other.callsOf(K1.TOOL.pair).length === 1), 'core did not pair at the second target')
  })

  // ================================================================ Equivalence Partitioning / Boundary Value Analysis
  // ---------------------------------------------------------------- identity.id (R-ID-10, AUTH-EP-03 rows 2c, 2d)
  caseTest('AUTH-EP-03', '2d (first start)', 'no identity.id: core generates one at first start, authenticates with it and keeps it across a restart', async (t) => {
    const w = await world(t, { settings: { [IDENTITY.idKey]: undefined } })
    await w.untilView('paired')
    const id = w.settings.get(IDENTITY.idKey)
    assert.match(id ?? '', IDENTITY.generated)
    assert.deepEqual([...new Set(w.f.tokenClientIds())], [id])
    await w.restart()
    await w.untilStatus(STATE.connected)
    assert.equal(w.settings.get(IDENTITY.idKey), id, 'the id was generated again')
    assert.equal(pairCalls(w).length, 1)
  })

  caseTest('AUTH-EP-03', '2c', 'saving identity.id = "fb.1" is refused id-invalid; the previous id stays and core never sends fb.1', async (t) => {
    const w = await pairedWorld(t)
    const dotted = ID_ROWS.invalid[0][2]
    assert.deepEqual(w.settings.save(IDENTITY.idKey, dotted), { ok: false, code: IDENTITY.idInvalid })
    assert.equal(w.settings.get(IDENTITY.idKey), FIXTURE.coreId)
    await w.f.drop()
    await w.f.restore()
    await w.untilStatus(STATE.connected)
    assert.ok(!w.f.tokenClientIds().includes(dotted), 'core sent the refused id')
    assert.equal(pairCalls(w).length, 1)
  })

  // Every EP class and boundary of the id grammar (lengths 0, 1, 2, 63, 64, 65; 64 with a dot) at
  // core's settings validator: one labelled table (ID_ROWS).
  caseTest('AUTH-EP-03', '1–6 / AUTH-BVA-02 1–7', "core's checkId accepts every valid id class and length 1–64 and refuses every invalid one (dots, spaces, separators, non-ASCII, controls, length 0 and 65) with id-invalid", async () => {
    const rows = [...ID_ROWS.valid.map((r) => [...r, { ok: true }]), ...ID_ROWS.invalid.map((r) => [...r, { ok: false, code: IDENTITY.idInvalid }])]
    const observed = await Promise.all(rows.map(async ([row, what, value]) => [row, what, await checkId(value, FIXTURE.coreId)]))
    assert.deepEqual(observed, rows.map(([row, what, , expected]) => [row, what, expected]))
  })

  // ================================================================ Decision Tables
  // ---------------------------------------------------------------- AUTH-DT-06
  caseTest('AUTH-DT-06', 'rule 5', 'present, pair-only → no pair; status says a new token is needed', async (t) => {
    const w = await pairedWorld(t)
    w.settings.save(IDENTITY.idKey, FIXTURE.coreIdNext)
    await w.restart()
    await w.untilView('idMismatch')
    await assertHeld(w)
    assert.equal(pairCalls(w).length, 1)
  })

  caseTest('AUTH-DT-06', 'rule 7', 'absent, pair lost to a race → already-paired (mismatch) → New token only', async (t) => {
    const w = await world(t, { start: false })
    w.f.bindBeforeNextPair(ENTRY.core, FIXTURE.otherId)
    await w.start()
    await w.untilView('warnMismatch')
    assert.equal(lastPairResult(w).bound.idMatches, false)
    assert.deepEqual(w.view().choices, [w.choice('newToken')])
    assert.equal(await recordCount(w), 0)
  })

  caseTest('AUTH-DT-06', 'rule 9 (scope only)', 'a custom token-response field claiming "paired" is ignored: pairing state comes from scope and pair only', async (t) => {
    const w = await world(t, { extraTokenFields: CUSTOM_TOKEN_FIELD })
    await w.untilView('paired')
    assert.equal(pairCalls(w).length, 1, 'core skipped pair on a custom field')
  })

  // ---------------------------------------------------------------- NAME-DT-03 (core reaction): pair refuses the name, core works nameless
  caseTest('NAME-DT-03', 'rule 2', 'pair: name-taken → clash shown as ID: <id> for now (no name in use); core keeps working nameless', async (t) => {
    const w = await pairedWorld(t, { bind: [[ENTRY.other, FIXTURE.otherId, IDENTITY.defaultName]] })
    assert.equal(lastPairResult(w).nameRefused, K1.REFUSAL.nameTaken)
    assert.deepEqual(w.view().nameIssue, nameIssue(K1.TOOL.pair, K1.REFUSAL.nameTaken, null))
    assert.equal(w.f.store.pairOf(ENTRY.core).name, null)
  })

  caseTest('NAME-DT-03', 'rule 3', 'pair: name-invalid → clash with the reason; core keeps working nameless', async (t) => {
    const w = await pairedWorld(t, { settings: { [IDENTITY.nameKey]: NAME.tooLong } })
    assert.deepEqual(w.view().nameIssue, nameIssue(K1.TOOL.pair, K1.REFUSAL.nameInvalid, null))
    assert.equal(w.f.store.pairOf(ENTRY.core).name, null)
  })

  // ================================================================ State Transitions
  // ---------------------------------------------------------------- AUTH-ST-03
  // One walk through WarnMismatch and NeedToken: the invalid Continue, the decline, a restart, the
  // same reference again, then the new reference.
  caseTest('AUTH-ST-03', 'invalid (Continue on mismatch), 5 (mismatch), 5 (restart), 7 (same value), 7', 'WarnMismatch → Continue (not offered) → stays, no record, nothing sent; → Use a new token → NeedToken, kept across a restart; the same reference saved again → stays NeedToken, nothing sent; a new reference → Paired with the same id, and the declined token is never used', async (t) => {
    const w = await warnMismatchWorld(t)
    const before = w.f.requests.length
    assert.deepEqual(await w.choose('continue'), { ok: false, code: RELAYED.refusal.notOffered })
    await sleep(HARNESS.quietMs)
    assert.equal(w.view().state, w.state('warnMismatch'))
    assert.equal(await recordCount(w), 0)
    assert.deepEqual(sentSince(w, before), [], 'a refused Continue sent something')
    await w.choose('newToken')
    await w.untilView('needToken')
    const from = w.f.tokenRequests().length
    await w.restart()
    await w.untilView('needToken')
    const held = w.f.requests.length
    w.settings.save(SETTING.tokenRef, FIXTURE.ref)
    await sleep(HARNESS.quietMs)
    assert.equal(w.view().state, w.state('needToken'))
    assert.deepEqual(sentSince(w, held), [], 'the same reference saved again sent something')
    w.settings.save(SETTING.tokenRef, FIXTURE.refNext)
    await w.untilView('paired')
    const last = pairCalls(w).at(-1)
    assert.deepEqual({ entryKey: last.entryKey, clientId: last.clientId }, { entryKey: ENTRY.next, clientId: FIXTURE.coreId })
    assert.equal(await recordCount(w), 1)
    assert.equal(usesSince(w, from, w.secrets.core), 0, 'the declined token was used')
  })
  caseTest('AUTH-ST-03', '8 / AUTH-DT-06 rule 9 (grant)', 'Paired → reconnect and restart → Paired, no pair; core only ever uses client_credentials (no other grant, no browser authorization request)', async (t) => {
    const w = await pairedWorld(t)
    await w.f.drop()
    await w.f.restore()
    await w.untilStatus(STATE.connected)
    await w.restart()
    await w.untilStatus(STATE.connected)
    await w.untilView('paired')
    assert.equal(pairCalls(w).length, 1)
    const grants = w.f.tokenRequests().map((r) => new URLSearchParams(r.body).get(WEB.formGrant))
    assert.ok(grants.length > 0)
    assert.deepEqual([...new Set(grants)], [K1.GRANT.clientCredentials])
    assert.deepEqual(w.f.requests.filter((r) => r.path.startsWith(K1.PATHS.authorize)).map((r) => r.path), [])
  })
  caseTest('AUTH-ST-03', 13, 'NeedId → new identity.id set → NoRecord → Paired', async (t) => {
    const w = await needIdWorld(t)
    w.settings.save(IDENTITY.idKey, FIXTURE.coreIdNext)
    await w.untilView('paired')
    assert.equal(pairCalls(w).at(-1).clientId, FIXTURE.coreIdNext)
  })
}
