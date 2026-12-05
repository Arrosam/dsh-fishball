/**
 * F-LINK-SAVE, the saved credential of one origin (USE-CASES.md): the hosted import or a pasted
 * reference token is presented, saved once on first acceptance and reused; a refused or new value
 * in the reference (Q-LS1); the origin change (R9); and R-FIX-CORE F01, the pending token's origin
 * binding. Rows: REM-UC-04 hosted main, A2, E2, E8; REM-ST-01 2–10; FLS-EP-03 1, FLS-EP-05,
 * FLS-DT-01 rule 4, FLS-DT-02 rules 2 and 4, FLS-BVA-01; RFIX-F01-*.
 *
 * Level: integration, the world of subject.mjs (DSH's real credential store and authorization,
 * F-PAIR's pairing, the helpers' Connect fake). Rows that share one setup run as one walk; table
 * rows with a quiet window run side by side (link-driver sideBySide), each in its own world.
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { sideBySide } from '../link/link-driver.mjs'
import { TARGETS } from '../support/targets-oracle.mjs'
import { FIXTURE, HARNESS, HOSTED_IMPORT, K1, LINK, LINK_BACKOFF, MCP, RFIX, mcpUrl } from './constants.mjs'
import { C, S, assertNoLeak, attemptsOf, hostedSaved, presentedSince, timesPresented, untilSaved } from './flows.mjs'
import { PARENT_SOURCE, linkSaveWorld, untilTrue } from './subject.mjs'

/** The pending binding record's payload, or undefined (DSH's public record read). */
const pendingBinding = async (w) => (await w.ctx.credentials.readRecord(w.names().pendingOrigin))?.payload
/** client_credentials requests that presented `secret` to the listener under `host`. */
const presentedTo = (w, host, secret) => w.f.presented().filter((p) => p.host === `${host}:${w.f.port}` && p.secret === secret)

/**
 * F01: a world whose target is origin A (`FIXTURE.host.other` on another fake that is down, so A
 * never accepts), core running when a token T of the world's fake (origin B = `FIXTURE.host.first`)
 * arrives in the reference (bound by the reference event).
 */
async function pendingForA(t) {
  const w = await linkSaveWorld(t, { start: false })
  const a = await w.otherConnector()
  const aUrl = a.url(FIXTURE.host.other)
  await a.stop()
  w.settings.set('target', aUrl)
  const token = w.f.addEntry()
  await w.start()
  await w.importToken(token.secret)
  await w.untilStatus(S.unreachable)
  return { w, token, aOrigin: new URL(aUrl).origin, bUrl: w.f.url(FIXTURE.host.first) }
}

export function registerSavedCredentialCases() {
  // ================================================================ REM-UC-04 hosted main flow (first)
  caseTest('REM-UC-04', 'main (hosted) 1–3, 5 / FLS-EP-03 1', 'the hosted import is used as client secret with identity.id; once accepted it is saved once and the reference is cleared; after a restart the saved copy connects with no pair, no second write; no token or access token in any log, status, setting, pairing record or home file', async (t) => {
    const { w, a } = await hostedSaved(t)
    const first = w.f.presented()[0]
    assert.deepEqual({ secret: first.secret === a.secret, clientId: first.clientId }, { secret: true, clientId: FIXTURE.coreId })
    assert.equal(w.recordWrites(HOSTED_IMPORT.savedRecord.key), 1, 'the hosted copy was not written exactly once')
    assert.equal((await w.hosted()).kind, HOSTED_IMPORT.savedRecord.kind)
    assert.equal(await w.holdsCredential(), true, 'the child does not hold a credential (link.d.ts)')
    await w.untilView('paired')
    assertNoLeak(w)
    const pairs = w.f.callsOf(K1.TOOL.pair).length
    const from = w.f.presented().length
    const events = w.events.length
    await w.restart()
    await w.untilStatus(S.connected)
    await w.untilView('paired')
    await sleep(HARNESS.quietMs)
    assert.deepEqual([...new Set(presentedSince(w, from))].map((s) => s === a.secret), [true], 'after restart core presented something other than the saved value')
    assert.equal(w.f.callsOf(K1.TOOL.pair).length, pairs, 'pair was called again for the same token value')
    assert.equal(w.recordWrites(HOSTED_IMPORT.savedRecord.key, events), 0, 'the hosted copy was written again')
    assert.equal(await w.refConfigured(), false)
    assertNoLeak(w)
  })

  caseTest('REM-UC-04', 'A2 (Q-LS1 accepted)', 'a saved credential works and a different token arrives in the reference: core tries the new one first; accepted, it replaces the saved copy once and the reference is cleared', async (t) => {
    const { w, a } = await hostedSaved(t)
    const b = w.f.addEntry()
    const from = w.f.presented().length
    const events = w.events.length
    await w.importToken(b.secret)
    await untilSaved(w, b.secret)
    assert.equal(presentedSince(w, from)[0] === b.secret, true, 'the new reference value was not tried first')
    assert.equal(w.holdsValue(await w.hosted(), a.secret), false, 'the old value is still saved for this origin')
    assert.equal(w.recordWrites(HOSTED_IMPORT.savedRecord.key, events), 1)
    // A different value is a different credential (F-PAIR keyed on its non-secret id): core asks pair for it.
    assert.ok(await untilTrue(() => w.f.callsOf(K1.TOOL.pair).some((c) => c.entryKey === b.entryKey)), 'a different token value was not treated as a different credential (no pair on it)')
  })

  // Saved → a different value refused (E2, ST row 6) → SavedRefusedRef, which neither a reconnect
  // nor the same value written again moves (rows 7) → a restart tries the value again (row 9).
  caseTest('REM-UC-04', 'E2 (Q-LS1 refused) / REM-ST-01 6, 7, 7 (same value), 9', 'a different token arrives and is refused: nothing saved, the token stays, core goes back to the saved credential; neither a reconnect nor the same value written again sends it again; after a restart it is tried again once', async (t) => {
    const { w, a } = await hostedSaved(t)
    const x = w.f.unknownToken()
    const from = w.f.presented().length
    await w.importToken(x)
    assert.ok(await untilTrue(() => timesPresented(w, x, from) > 0), 'the new reference value was never tried')
    assert.ok(await untilTrue(() => presentedSince(w, from).at(-1) === a.secret && w.status()?.state === S.connected), `core did not go back to the saved credential: ${JSON.stringify(w.status())}`)
    assert.equal(w.holdsValue(await w.hosted(), a.secret), true)
    assert.equal(w.holdsValue(await w.hosted(), x), false, 'the refused value was saved')
    assert.equal(await w.refValue() === x, true, 'the refused value left the reference')
    await w.untilConnect(C.authorized)
    const sent = timesPresented(w, x)
    const before = w.f.presented().length
    await w.importToken(x)
    w.link.reconnect()
    w.f.dropAccess()
    await untilTrue(() => w.f.presented().length > before)
    await w.untilStatus(S.connected)
    await sleep(HARNESS.quietMs)
    assert.equal(timesPresented(w, x), sent, 'the refused reference value was sent again with no change (reconnect, or the same value written again)')
    await w.restart()
    assert.ok(await untilTrue(() => timesPresented(w, x) > sent), 'after a restart the reference value was not tried again')
    await w.untilStatus(S.connected)
  })

  caseTest('REM-UC-04', 'E8 (R9 origin)', 'the target origin changes: a new first connection; the value saved for the old origin is never sent to the new one', async (t) => {
    const { w, a } = await hostedSaved(t)
    w.retarget(mcpUrl(FIXTURE.host.other, w.f.port))
    await untilTrue(() => w.status()?.state !== S.connected)
    await sleep(HARNESS.quietMs)
    const otherHost = `${FIXTURE.host.other}:${w.f.port}`
    assert.deepEqual(w.f.presented().filter((p) => p.host === otherHost && p.secret === a.secret).length, 0, 'the old origin\'s value went to the new origin')
    assert.notEqual(w.status()?.state, S.connected)
    assert.ok(await untilTrue(() => w.connectStatus()?.state !== C.authorized), `Connect is still authorized for an origin with no saved credential: ${JSON.stringify(w.connectStatus())}`)
    const b = w.f.addEntry()
    await w.importToken(b.secret)
    await untilSaved(w, b.secret)
    assert.ok(w.f.presented().some((p) => p.host === otherHost && p.secret === b.secret), 'the new origin\'s accepted value was not the one saved')
  })

  // ================================================================ State Transition REM-ST-01 (the saved credential)
  caseTest('REM-ST-01', '2–3', `RefPending → refused → RefRefused (${S.refused}, nothing saved, the value stays) → a different value accepted → Saved (the refused value is never saved)`, async (t) => {
    const w = await linkSaveWorld(t)
    const x = w.f.unknownToken()
    await w.importToken(x)
    await w.untilStatus(S.refused)
    assert.equal(await w.hostedConfigured(), false)
    assert.equal(await w.refValue() === x, true)
    const a = w.f.addEntry()
    await w.importToken(a.secret)
    await untilSaved(w, a.secret)
    await w.untilStatus(S.connected)
    assert.equal(w.holdsValue(await w.hosted(), x), false)
  })

  caseTest('REM-ST-01', 10, `Saved → the saved copy is refused (revoked) → SavedRefused: ${S.refused} / ${LINK.code.revoked}; the copy stays; Connect not authorized`, async (t) => {
    const { w, a } = await hostedSaved(t)
    await w.untilView('paired')
    w.f.setEnabled(a.entryKey, false)
    const status = await w.untilStatus(S.refused)
    assert.equal(status.code, LINK.code.revoked)
    assert.ok(await untilTrue(() => w.connectStatus()?.state !== C.authorized), `Connect still ${JSON.stringify(w.connectStatus())}`)
    assert.equal(w.holdsValue(await w.hosted(), a.secret), true, 'R9: a refused copy is replaced only once a different value is accepted')
  })

  // ================================================================ EP / DT / BVA
  caseTest('FLS-EP-05', 1, 'target unreachable with a reference token: nothing saved, the reference keeps the value', async (t) => {
    const w = await linkSaveWorld(t, { start: false })
    const a = w.f.addEntry()
    await w.importToken(a.secret)
    await w.f.stop()
    await w.start()
    await w.untilStatus(S.unreachable)
    await sleep(HARNESS.quietMs)
    assert.equal(await w.hostedConfigured(), false)
    assert.equal(await w.refValue() === a.secret, true)
  })

  caseTest('FLS-DT-01', 'rule 4', 'a saved copy, the same value in the reference → that value only; no new pair', async (t) => {
    const { w, a } = await hostedSaved(t)
    await w.untilView('paired')
    const pairs = w.f.callsOf(K1.TOOL.pair).length
    const from = w.f.presented().length
    await w.importToken(a.secret)
    w.f.dropAccess()
    await untilTrue(() => w.f.presented().length > from)
    await w.untilStatus(S.connected)
    await sleep(HARNESS.quietMs)
    assert.deepEqual([...new Set(presentedSince(w, from))].map((s) => s === a.secret), [true])
    assert.equal(w.f.callsOf(K1.TOOL.pair).length, pairs, 'the same token value was paired again')
  })

  // FLS-DT-02: pairing after a save (F-PAIR keyed on origin and the credential's non-secret id).
  caseTest('FLS-DT-02', 'rule 2', 'a different value accepted (old entry retired) → a different credential: pair on it, then paired', async (t) => {
    const { w, a } = await hostedSaved(t)
    await w.untilView('paired')
    w.f.retireEntry(a.entryKey)
    const b = w.f.addEntry()
    await w.importToken(b.secret)
    await untilSaved(w, b.secret)
    await w.untilView('paired')
    assert.ok(w.f.callsOf(K1.TOOL.pair).some((c) => c.entryKey === b.entryKey && c.result?.ok === true))
  })
  caseTest('FLS-DT-02', 'rule 4', 'a hosted token whose entry is already bound to core\'s id (not Connect) → F-PAIR\'s warning still shows', async (t) => {
    const w = await linkSaveWorld(t, { start: false })
    const a = w.f.addEntry()
    await w.f.pairs.pair(a.entryKey, FIXTURE.coreId, undefined, FIXTURE.t0)
    await w.importToken(a.secret)
    await w.start()
    await w.untilView('warnMatch')
  })

  // FLS-BVA-01: a refused reference token with nothing saved is retried with LINK_BACKOFF (1 s, 2 s, …).
  caseTest('FLS-BVA-01', 1, `refused reference, nothing saved: retries no sooner than ${LINK_BACKOFF.initialMs} ms, then at least ${LINK_BACKOFF.initialMs * LINK_BACKOFF.factor} ms apart`, async (t) => {
    const w = await linkSaveWorld(t, { start: false })
    const x = w.f.unknownToken()
    await w.importToken(x)
    await w.start()
    await sleep(HARNESS.backoffWindowMs)
    const at = attemptsOf(w, x)
    assert.ok(at.length >= 2, `retried ${at.length - 1} times in ${HARNESS.backoffWindowMs} ms`)
    const gaps = at.slice(1).map((v, i) => v - at[i])
    gaps.forEach((gap, n) => assert.ok(gap >= Math.min(LINK_BACKOFF.initialMs * LINK_BACKOFF.factor ** n, LINK_BACKOFF.maxMs) - HARNESS.backoffSlackMs, `gap ${n} was ${gap} ms (${JSON.stringify(gaps)})`))
  })

  // ================================================================ R-FIX-CORE F01: the pending token's origin
  // T is bound to origin A when core first sees it; B comes into force live (retarget) or across a
  // restart, side by side. Either way T never goes to B; then A again offers T (back to A), and the
  // same value written again rebinds it to B (rebind). MULTI-0 security amendment: the binding is
  // the full TargetCredentialBinding {targetId, endpointEpoch, origin, agentId}.
  const BINDING = TARGETS.credentials.bindingField
  const F01_ROWS = [
    { label: 'bound by event, then back to A', toB: async ({ w, bUrl }) => { w.retarget(bUrl) }, then: async ({ w, token, aOrigin }) => {
      w.retarget(aOrigin + MCP.paths.mcp)
      // A is down, so "offered" is the link trying A (unreachable) rather than target-unset.
      await w.untilStatus(S.unreachable)
      assert.equal((await pendingBinding(w))?.[BINDING]?.origin, aOrigin, 'the binding moved off A')
      assert.deepEqual(presentedTo(w, FIXTURE.host.first, token.secret), [])
    } },
    { label: 'restart with B, then rebind (same value)', toB: async ({ w, bUrl }) => { await w.stop(); w.settings.set('target', bUrl); await w.restart() }, then: async ({ w, token }) => {
      await w.importToken(token.secret)
      await w.untilStatus(S.connected)
      assert.ok(presentedTo(w, FIXTURE.host.first, token.secret).length > 0, 'B never got the rewritten value')
    } },
  ]
  caseTest('RFIX-F01-ST-01', 'bound by event, back to A, restart, rebind (same value) / RFIX-F01-EP-01 record', `T bound to origin A is durable in ${RFIX.pendingTokenOrigin} {v: ${RFIX.pendingVersion}, ref, binding: {targetId: parent, endpointEpoch, origin: A, agentId: identity.id}} (ref is not the value); with B in force (live or after a restart) T is never sent to B (${S.unset}); A again is offered T; the same value written again rebinds it to B`, (t) => sideBySide(F01_ROWS, async (row) => {
    const world = await pendingForA(t)
    const { w, token, aOrigin } = world
    const payload = await pendingBinding(w)
    assert.ok(payload !== undefined, `no ${RFIX.pendingTokenOrigin} record`)
    assert.deepEqual({ v: payload.v, binding: payload[BINDING], refType: typeof payload.ref }, { v: RFIX.pendingVersion, binding: { ...PARENT_SOURCE, origin: aOrigin, agentId: FIXTURE.coreId }, refType: 'string' })
    assert.notEqual(payload.ref, token.secret)
    assert.equal(JSON.stringify(payload).includes(token.secret), false, 'the binding record holds the token value')
    await row.toB(world)
    await w.untilStatus(S.unset)
    await sleep(HARNESS.quietMs)
    assert.deepEqual(presentedTo(w, FIXTURE.host.first, token.secret), [], 'the value bound to A was sent to B')
    await row.then(world)
  }))
}
