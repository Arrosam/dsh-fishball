/**
 * The F-LINK-SAVE cases' shared arrange steps and oracles (no case is registered here): the
 * presented secrets, a hosted copy saved, a Connect approved, and the leak and attempt checks
 * every suite of this area reads. Each wraps the world of subject.mjs; expected values are the
 * requirements' (constants.mjs).
 */
import assert from 'node:assert/strict'
import { approvalBrowser } from 'fishball-test-helpers/fake-connector'
import { CONNECT, FIXTURE, HARNESS, K1, LINK, SUBJECT } from './constants.mjs'
import { linkSaveWorld, untilTrue } from './subject.mjs'

export const S = LINK.state
export const C = CONNECT.state
/** The grants a Connect-made credential authenticates with (never client_credentials). */
export const CODE_GRANTS = Object.freeze([K1.GRANT.authorizationCode, K1.GRANT.refreshToken])

/** The secrets core presented with client_credentials since index `from` (in order). */
export const presentedSince = (w, from = 0) => w.f.presented().slice(from).map((p) => p.secret)
/** How often `secret` was presented since index `from` (token requests, not attempts). */
export const timesPresented = (w, secret, from = 0) => presentedSince(w, from).filter((s) => s === secret).length
/**
 * The start times of connection attempts that presented `secret`: one attempt may send several
 * token requests close together (observed: two, a few ms apart), so requests nearer than
 * HARNESS.attemptGapMs to the previous one belong to the same attempt.
 */
export function attemptsOf(w, secret) {
  const at = w.f.presented().filter((p) => p.secret === secret).map((p) => p.at)
  return at.filter((v, i) => i === 0 || v - at[i - 1] >= HARNESS.attemptGapMs)
}

/** Waits until the hosted copy holds `secret` and the reference is cleared. */
export async function untilSaved(w, secret) {
  const ok = await untilTrue(async () => w.holdsValue(await w.hosted(), secret) && !(await w.refConfigured()))
  assert.ok(ok, `the accepted value was not saved and the reference cleared: hosted holds it ${w.holdsValue(await w.hosted(), secret)}, reference configured ${await w.refConfigured()}`)
}
/** A world whose hosted import (or standalone reference) holds an accepted token, saved and cleared. */
export async function hostedSaved(t, options = {}) {
  const w = await linkSaveWorld(t, { ...options, start: false })
  const a = w.f.addEntry()
  await w.importToken(a.secret)
  await w.start()
  await w.untilStatus(S.connected)
  await untilSaved(w, a.secret)
  return { w, a }
}

/** Connect begin → the owner approves on the page with `token` and `name` → Connect authorized. */
export async function authorize(w, { token, name = FIXTURE.pageName } = {}) {
  const b = await w.connect.begin()
  assert.equal(b?.outcome, SUBJECT.outcome.approvalUrl, `begin() answered ${JSON.stringify(b)}`)
  const followed = await approvalBrowser.approve(b.url, { token, name })
  await w.untilConnect(C.authorized)
  return { b, followed }
}
/** A standalone world authorized through Connect with a fresh entry's token, its link connected. */
export async function connected(t, options = {}) {
  const w = await linkSaveWorld(t, options)
  const e = w.f.addEntry()
  const flow = await authorize(w, { token: e.secret })
  await w.untilStatus(S.connected)
  return { w, e, ...flow }
}
/** Grants under core's scope whose payload holds any refresh token the fake issued. */
export const liveGrants = async (w) => (await w.grants()).filter((g) => w.f.refreshIssued.some((rt) => w.holdsValue(g.record, rt)))
/** The grant the open listen stream authenticated with (client_credentials or a code-path grant). */
export const lastListenVia = (w) => w.f.eventListens().at(-1)?.via

/**
 * Waits until the pending attempt ended without a grant (neither authorizing nor authorized). E4
 * and E5 alone check that it ended `failed` (connect.d.ts), so the other rows report their own
 * concern only.
 */
export async function untilAttemptEnded(w) {
  const ended = await untilTrue(() => ![C.authorizing, C.authorized].includes(w.connectStatus()?.state))
  assert.ok(ended, `the attempt did not end: ${JSON.stringify(w.connectStatus())}`)
}

/** Nothing the fake issued or saw is outside the credential store (R-SEC-02); `everywhere` not even in it. */
export function assertNoLeak(w, everywhere = []) {
  assert.deepEqual(w.leaks({ everywhere }), [], 'a token, code, verifier or grant value leaked')
}

/** begin() answers needs-configuration with `code`, Connect reads it, and no authorization request was made. */
export async function assertNeedsConfiguration(w, code) {
  assert.deepEqual(await w.connect.begin(), { outcome: SUBJECT.outcome.needsConfiguration, code })
  assert.deepEqual({ state: w.connectStatus()?.state, code: w.connectStatus()?.code }, { state: C.needsConfiguration, code })
  assert.deepEqual([...w.f.approvalRequests(), ...w.f.codeRequests()], [], 'an authorization request was made')
}
