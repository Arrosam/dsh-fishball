/**
 * The child-side row's exposure part (IMPLEMENTATION.md "Instance"; EXPOSURE in
 * src/native-runtime/constants.js). In the hosted child only:
 * - it reads core's published setting `exposure.url` through DSH's `settings.describe()` (as core
 *   reads `dsh-instance-child.targetUrl`), follows the events core follows, and reports
 *   `{exposedUrl}` to the host on the `child-exposure` channel at each wire and change; the host
 *   keeps it for the next launch. The Fishball port is the instance's own setting (host.js
 *   `childPort`), so nothing about it is reported from here;
 * - it serves two authenticated routes on DSH's Connection fetch registry (owner-only, Host/Origin
 *   fenced by DSH; core's page calls them page-relative):
 *   `GET api/dsh-instance-child/launch` → `{version, requestedPort, port, busy, trustedHost}`, and
 *   `POST api/dsh-instance-child/restart` → `{ok: true}` or `{ok: false, code}`: the host keeps the
 *   current Exposed URL, then restarts Fishball as the instance page's Restart does (host.js).
 * It imports no Fishball-side code.
 */
import { EXPOSURE, REFUSAL, RUNTIME_LIMITS } from '../native-runtime/constants.js'
import { childLaunch, createExposureClient, exposureOf } from '../native-runtime/exposure.js'
import { JSON_ROUTE, jsonResponse, registerGetRoute, registerPostRoute } from '../host/fetch-routes.js'

/**
 * @param ctx - the child-side row's context (`nativeRuntime`, `settings`, `connection`, `webServer`)
 * @param config - the row's config; `requestedPort` and `trustedHost` are the launch's (launch overlay)
 * @returns its disposer
 */
export function mountExposureTarget(ctx, config) {
  const requestedPort = config?.[EXPOSURE.requestedPortField] ?? null
  const trustedHost = config?.[EXPOSURE.trustedHostField] ?? null
  let client
  /** The last report sent on `client`, so an unrelated settings event sends nothing. */
  let sent
  const current = () => exposureOf(ctx.settings.describe({ redactSecrets: true }).find((row) => row.ns === EXPOSURE.settingsNamespace))
  function report() {
    if (client === undefined) return
    const exposure = current()
    const key = JSON.stringify(exposure)
    if (key === sent) return
    sent = key
    const reporter = client
    // The host accepts every report (each value normalized on its own); one the wire could not
    // deliver is sent again at the next change or wire.
    reporter.report(exposure).catch(() => { if (client === reporter && sent === key) sent = undefined })
  }
  const offTransport = ctx.nativeRuntime.onExposureTransport((transport) => {
    client?.close()
    // The host's request bound is not known here; the runtime default bounds the child's asks.
    client = createExposureClient(transport, { timeoutMs: RUNTIME_LIMITS.requestTimeoutMs })
    sent = undefined
    report()
  })
  const offEvents = EXPOSURE.events.map((event) => ctx.on(event, () => report()))
  const json = (value) => jsonResponse(JSON_ROUTE.http.ok, value)
  async function restart() {
    if (client === undefined) return { ok: false, code: REFUSAL.notReady }
    try { return await client.restart(current()) } catch { return { ok: false, code: REFUSAL.failed } }
  }
  const offRoutes = [
    registerGetRoute(ctx, { path: EXPOSURE.route.launch, fetch: () => json(childLaunch(requestedPort, trustedHost, ctx.webServer.getOrigin())) }),
    registerPostRoute(ctx, { path: EXPOSURE.route.restart, fetch: async () => json(await restart()) }),
  ]
  return () => {
    offTransport()
    for (const off of [...offEvents, ...offRoutes]) off()
    client?.close()
    client = undefined
  }
}
