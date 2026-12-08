/**
 * The child's own routes (README "Fishball port and Exposed URL"; IMPLEMENTATION.md "Instance"),
 * owner-only on DSH's Connection fetch registry, page-relative for core's settings page:
 * - GET api/dsh-instance-child/launch → {version: 1, requestedPort: number|null, port: number, busy,
 *   trustedHost: string|null}: the launch's requested port and the authority it passed as
 *   --trusted-host (the child-side row's config), the port the child listens on, and busy when a port
 *   was requested and the actual one differs;
 * - POST api/dsh-instance-child/restart: the request `{op: 'restart', exposedUrl}` carries core's
 *   current Quick access URL (never a stale exposure.url; PLAN.md I3), which the host keeps first; → {ok: true}, then the host runs the instance
 *   page's queued Restart; or {ok: false, code} with the page's refusals (busy, recovery-required),
 *   not-ready with no wire to the host, operation-failed when the host cannot answer.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | XC-EP-01 | EP | the row applied | both routes on the Connection fetch registry, each with its one method |
 * | XC-DT-02 ×3 | DT | requested none / equal to the actual / other than the actual, with or without a trusted host | {version: 1, requestedPort, port, busy, trustedHost} |
 * | XC-ST-03 | ST (end to end) | the Quick access URL changed without a report, then the child asks the ready host to restart | {ok: true}; the new {exposedUrl} is kept before Fishball is stopped and started again, ready |
 * | XC-DT-04 ×2 | DT | the host refuses busy / recovery-required | the route answers that refusal; the request carried core's {exposedUrl} only |
 * | XC-DT-05 | DT | no wire to the host | not-ready |
 * | XC-DT-06 | DT | the wire is lost before the host answers | operation-failed |
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { until } from '@dsh-instance/test-helpers/wait'
import { CHANNEL, CHILD_ROUTE, FIXTURE, PORT, URLS } from './constants.mjs'
import { childWorld, hostWorld } from './world.mjs'

/** [part, requestedPort, trustedHost, busy]. */
const LAUNCHES = Object.freeze([
  ['automatic', null, null, false],
  ['requested and used', FIXTURE.childPort, URLS.plainAuthority, false],
  ['requested, other than the actual (busy is kept false for older readers)', PORT.fixed, URLS.withPortAuthority, false],
])
/** Core's settings at the restart (with a stale exposure.url, never carried), and the value its request carries. */
const CURRENT = Object.freeze({ core: Object.freeze({ url: URLS.token, staleUrl: URLS.plain }), kept: Object.freeze({ exposedUrl: URLS.token }) })
const restart = (child) => child.call(CHILD_ROUTE.post, CHILD_ROUTE.restart)
/** A host end answering every report ok and each restart with `restartAnswer` (undefined: no answer). */
const hostAnswering = (restartAnswer) => (request) => (request.op === CHANNEL.op.restart ? restartAnswer : CHANNEL.ok)
const refused = (code) => ({ ok: false, code })

eachSdk((sdk) => {
  caseTest(sdk, 'XC-EP-01', 'registry', 'launch (GET) and restart (POST) are routes on the owner-only Connection fetch registry, each with its one method', async (t) => {
    const child = await childWorld(t, sdk)
    const methodsOf = (routePath) => child.routes.filter((route) => route.path === routePath).map((route) => route.methods)
    assert.deepEqual(methodsOf(CHILD_ROUTE.launch), [[CHILD_ROUTE.get]])
    assert.deepEqual(methodsOf(CHILD_ROUTE.restart), [[CHILD_ROUTE.post]])
  })

  for (const [part, requestedPort, trustedHost, busy] of LAUNCHES) {
    caseTest(sdk, 'XC-DT-02', part, `requested ${requestedPort}, trusted ${trustedHost}, listening on ${FIXTURE.childPort} → busy ${busy}`, async (t) => {
      const child = await childWorld(t, sdk, { requestedPort, trustedHost })
      const out = await child.call(CHILD_ROUTE.get, CHILD_ROUTE.launch)
      assert.deepEqual(out.json, { version: CHILD_ROUTE.version, requestedPort, port: FIXTURE.childPort, busy, trustedHost })
    })
  }

  caseTest(sdk, 'XC-ST-03', 'restart', "the Quick access URL changed with no report yet: the restart keeps it first, then Fishball is stopped and started again on it, ready", async (t) => {
    const child = await childWorld(t, sdk)
    const host = await hostWorld(t, sdk, { onExposureWire: (wire) => child.attach(wire.child) })
    await until(() => host.ctl.saved.length > 0)
    child.change(CURRENT.core)
    assert.deepEqual((await restart(child)).json, CHANNEL.ok)
    await until(() => host.ctl.calls.start === 2)
    await host.untilReady()
    assert.ok(host.ctl.calls.stop + host.ctl.calls.shutdown >= 1, 'the running child was stopped first')
    assert.deepEqual(host.ctl.launches.at(-1).exposure, CURRENT.kept, 'the restarted launch had the restart\'s value kept')
  })

  for (const code of [CHILD_ROUTE.refusal.busy, CHILD_ROUTE.refusal.recovery]) {
    caseTest(sdk, 'XC-DT-04', code, `the host refuses the restart with ${code} → the route answers that refusal`, async (t) => {
      const child = await childWorld(t, sdk, { core: CURRENT.core })
      const { asked } = child.connect(hostAnswering(refused(code)))
      assert.deepEqual((await restart(child)).json, refused(code))
      assert.deepEqual(asked.filter((request) => request.op === CHANNEL.op.restart), [{ op: CHANNEL.op.restart, ...CURRENT.kept }])
    })
  }

  caseTest(sdk, 'XC-DT-05', 'no wire', 'with no wire to the host the route answers not-ready', async (t) => {
    const child = await childWorld(t, sdk)
    assert.deepEqual((await restart(child)).json, refused(CHILD_ROUTE.refusal.notReady))
  })

  caseTest(sdk, 'XC-DT-06', 'wire lost', 'the wire is lost before the host answers → operation-failed', async (t) => {
    const child = await childWorld(t, sdk)
    const { wire, asked } = child.connect(hostAnswering(undefined))
    const answer = restart(child)
    await until(() => asked.some((request) => request.op === CHANNEL.op.restart))
    wire.lose()
    assert.deepEqual((await answer).json, refused(CHILD_ROUTE.refusal.failed))
  })
})
