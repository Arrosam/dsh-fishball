/**
 * A launch with the kept Fishball port and Exposed URL (README "Fishball port and Exposed URL",
 * "Hosted child permissions"; IMPLEMENTATION.md "Instance", Decisions 1 and 2), through the real host
 * row and native runtime up to the OS spawn boundary (host/launch-world.mjs; no process starts).
 * - a kept port is probed on 127.0.0.1: free → the launch's `--port` and the overlay's webserver
 *   row both name it; busy → the automatic port 0, recorded as busy; the child-side row's config
 *   carries the requested port either way;
 * - a missing or unreadable exposure.json is an automatic port and no extra trusted host; in a
 *   readable one each value is read on its own, an invalid one as unset;
 * - a non-loopback Exposed URL host → `--trusted-host <authority>`, which the child-side row's config
 *   also carries as trustedHost; loopback or none → no flag, trustedHost null;
 * - always: the child binds 127.0.0.1 only, the host's debugger flags are dropped, no TLS of its own,
 *   the overlay never patches the connection row;
 * - GET /api/dsh-instance/status carries launch {requestedPort, port, busy} (port null without a
 *   ready child, the ready child's port with one).
 *
 * | Case | Technique | Kept file | Expected launch |
 * |---|---|---|---|
 * | XL-DT-01 ×3 | DT (automatic) | missing / not JSON / format 2 | port 0, requestedPort null, no --trusted-host, launch not busy |
 * | XL-DT-02 | DT + ST | free port p | --port p = webserver port; requestedPort p; launch {p, null, false} |
 * | XL-DT-03 | DT + ST | port p held by another listener | port 0; requestedPort p; launch {p, null, true} |
 * | XL-DT-04 ×5 | DT + EP over the URL host | https / https with port / three loopback URLs | --trusted-host fb.example.com / fb.example.com:8443 / none |
 * | XL-DT-06 ×2 | DT (each value on its own) | port 1023 with https / free port with a URL carrying a user | automatic port with --trusted-host / the port with no flag |
 * | XL-EP-05 ×2 | EP | the fake runtime's ports, the child ready / switched off | status launch port = the ready child's port / null |
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import { once } from 'node:events'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { importSdk } from '@dsh-instance/test-helpers/sdk'
import { nativeLaunchWorld } from '../host/launch-world.mjs'
import { fakeFishball, insertedOf, useFishballRepo } from '../placement/subject.mjs'
import { until } from '@dsh-instance/test-helpers/wait'
import { ROW_CONFIG } from '../support/constants.mjs'
import { CHILD_ROUTE, FIXTURE, KEPT, LAUNCH_ARGS, NO_PORT, OVERLAY_ROW, PORT, URLS, YAML } from './constants.mjs'
import { homeOf, hostWorld, scopeOf } from './world.mjs'

const kept = (port, exposedUrl, format = KEPT.format) => JSON.stringify({ format, port, exposedUrl })
/** Each automatic row: [part, exposure.json text or undefined (missing)]. */
const AUTOMATIC = Object.freeze([
  ['missing', undefined],
  ['not JSON', FIXTURE.invalidJson],
  ['format 2', kept(PORT.fixed, URLS.plain, KEPT.format + 1)],
])
const TRUSTED = Object.freeze([
  [URLS.plain, URLS.plainAuthority],
  [URLS.withPort, URLS.withPortAuthority],
  ...URLS.loopback.map((url) => [url, undefined]),
])

/** A loopback port nothing listens on: the OS picks one, then it is released. */
async function freePort() {
  const server = net.createServer().listen(0, LAUNCH_ARGS.loopback)
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}
/** A loopback port another listener holds until the case ends. */
async function heldPort(t) {
  const server = net.createServer().listen(0, LAUNCH_ARGS.loopback)
  await once(server, 'listening')
  scopeOf(t).defer(() => new Promise((resolve) => server.close(resolve)))
  return server.address().port
}

/**
 * The launch on a canonical home with `file` as the kept exposure.json (undefined: none) and the
 * host running with debugger flags: answers the spawn's arguments, its overlay (read at spawn) and
 * the status after the start. A report is kept only once a start laid the runtime out, so a kept
 * file is written after a first start and read by the Retry's launch.
 */
async function launchWith(t, sdk, file) {
  const home = homeOf(t)
  useFishballRepo(scopeOf(t), fakeFishball(path.dirname(home)).repo)
  const planted = LAUNCH_ARGS.debuggerPlants.filter((flag) => !process.execArgv.includes(flag))
  process.execArgv.push(...planted)
  scopeOf(t).defer(() => { for (const flag of planted) process.execArgv.splice(process.execArgv.indexOf(flag), 1) })
  const { parse } = await importSdk(sdk, YAML.package, YAML.entry)
  let launch
  const world = await nativeLaunchWorld(t, sdk, home, {
    onSpawn: (command, args) => { launch = { args, overlay: parse(fs.readFileSync(args[args.indexOf(LAUNCH_ARGS.patch) + 1], 'utf8')) } },
  })
  let status = await world.start()
  if (file !== undefined) {
    fs.writeFileSync(path.join(home, ...KEPT.dirs, KEPT.file), file, { mode: KEPT.mode })
    launch = undefined
    status = await world.retry()
  }
  assert.ok(launch, 'the start reached the spawn boundary: ' + JSON.stringify(status))
  return { ...launch, status }
}
const flagValue = (args, flag) => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1] }

/** The launch's port and trusted host, and its invariants (README "Hosted child permissions"). */
function assertLaunch({ args, overlay, status }, { port, requestedPort, busy, trustedHost }) {
  const webserver = overlay.find((op) => op?.id === OVERLAY_ROW.webserver)
  const child = insertedOf(overlay).find((row) => row.id === OVERLAY_ROW.child)
  assert.deepEqual({
    port: flagValue(args, LAUNCH_ARGS.port), overlayPort: webserver?.config?.port, requestedPort: child?.config?.requestedPort,
    trustedHost: flagValue(args, LAUNCH_ARGS.trustedHost), childTrustedHost: child?.config?.trustedHost, launch: status.launch,
  }, { port: String(port), overlayPort: port, requestedPort, trustedHost, childTrustedHost: trustedHost ?? null, launch: { requestedPort, port: null, busy } })
  assert.equal(flagValue(args, LAUNCH_ARGS.host), LAUNCH_ARGS.loopback, 'the child binds 127.0.0.1 only')
  assert.equal(webserver.config.host, LAUNCH_ARGS.loopback)
  assert.equal(webserver.config.tls ?? null, null, 'no TLS of its own')
  assert.deepEqual(args.filter((arg) => LAUNCH_ARGS.debugger.test(arg) || LAUNCH_ARGS.tls.test(arg)), [], 'debugger or TLS flags')
  assert.deepEqual(overlay.filter((op) => op?.id === OVERLAY_ROW.connection), [], 'the overlay patches the connection row')
}
const automatic = Object.freeze({ port: LAUNCH_ARGS.automatic, requestedPort: null, busy: false, trustedHost: undefined })

eachSdk((sdk) => {
  for (const [part, file] of AUTOMATIC) {
    caseTest(sdk, 'XL-DT-01', part, `exposure.json ${part} → automatic port 0, no requested port, no --trusted-host`, async (t) => {
      assertLaunch(await launchWith(t, sdk, file), automatic)
    })
  }

  caseTest(sdk, 'XL-DT-02', 'free port', 'a kept free port: --port and the webserver row name it, the child row carries it, launch not busy', async (t) => {
    const port = await freePort()
    assertLaunch(await launchWith(t, sdk, kept(port, null)), { ...automatic, port, requestedPort: port })
  })

  caseTest(sdk, 'XL-DT-03', 'busy port', 'a kept port another listener holds: automatic port 0, the child row still carries it, launch busy', async (t) => {
    const port = await heldPort(t)
    assertLaunch(await launchWith(t, sdk, kept(port, null)), { ...automatic, requestedPort: port, busy: true })
  })

  for (const [url, trustedHost] of TRUSTED) {
    caseTest(sdk, 'XL-DT-04', url, `Exposed URL ${url} → ${trustedHost === undefined ? 'no --trusted-host' : '--trusted-host ' + trustedHost}`, async (t) => {
      assertLaunch(await launchWith(t, sdk, kept(null, url)), { ...automatic, trustedHost })
    })
  }

  caseTest(sdk, 'XL-DT-06', 'port invalid', 'kept port 1023 with an https URL: the port counts as unset (automatic), the URL host is still trusted', async (t) => {
    assertLaunch(await launchWith(t, sdk, kept(PORT.belowMin, URLS.plain)), { ...automatic, trustedHost: URLS.plainAuthority })
  })
  caseTest(sdk, 'XL-DT-06', 'URL invalid', 'kept free port with a URL carrying a user: the port is used, the URL counts as unset (no --trusted-host)', async (t) => {
    const port = await freePort()
    assertLaunch(await launchWith(t, sdk, kept(port, URLS.refused.user)), { ...automatic, port, requestedPort: port })
  })

  for (const [part, ready] of [['ready', true], ['switched off', false]]) {
    caseTest(sdk, 'XL-EP-05', part, `status launch: the runtime's requested port and busy, port = ${ready ? "the ready child's port" : 'null'}`, async (t) => {
      const ports = { requestedPort: PORT.fixed, busy: true }
      const host = await hostWorld(t, sdk, { ports })
      if (!ready) {
        host.setField(ROW_CONFIG.enabled, false)
        await until(() => host.state() === FIXTURE.disabled)
      }
      const { launch } = (await host.call(CHILD_ROUTE.get, FIXTURE.statusRoute)).json
      assert.deepEqual(launch, { ...ports, port: ready ? FIXTURE.childPort : NO_PORT.port })
    })
  }
})
