/**
 * A launch with the instance's Fishball port and the kept Quick access URL (README "Fishball port and
 * Exposed URL", "Hosted child permissions"; IMPLEMENTATION.md "Instance", Decisions 1 and 2), through
 * the real host row and native runtime up to the OS spawn boundary (host/launch-world.mjs; no process
 * starts).
 * - the port is the row's config `childPort` (a whole number 1–65535, absent = automatic,
 *   volatile), read live at each launch; an invalid one is automatic. A set port is probed on
 *   127.0.0.1: free → the launch's `--port` and the overlay's webserver row both name it; busy or refused
 *   by the OS (EACCES) → the
 *   automatic port 0, recorded as busy; the child-side row's config carries the requested port
 *   either way;
 * - the kept exposure.json `{format: 1, exposedUrl}`: a missing or unreadable one adds no trusted
 *   host, an invalid URL counts as unset, and a stray `port` in an older file is ignored;
 * - a non-loopback URL host → `--trusted-host <authority>` (host, with a non-default port; PLAN.md I2), which the child-side row's config
 *   also carries as trustedHost; loopback or none → no flag, trustedHost null;
 * - always: the child binds 127.0.0.1 only, the host's debugger flags are dropped, no TLS of its own,
 *   the overlay never patches the connection row;
 * - GET /api/dsh-instance/status carries launch {requestedPort, port, busy, configuredPort} (port null
 *   without a ready child, the ready child's port with one; configuredPort the saved childPort or null).
 *
 * | Case | Technique | Input | Expected launch |
 * |---|---|---|---|
 * | XL-DT-01 ×5 | EP + BVA (automatic) | childPort absent / 0 / 65536 / 8080.5 / '8080' | port 0, requestedPort null, launch not busy (configuredPort null when absent) |
 * | XL-DT-02 | DT | childPort p, free | --port p = webserver port; requestedPort p; launch {p, null, false, p} |
 * | XL-DT-03 ×3 | DT + BVA | childPort held by another listener: an OS-picked port / 1 (held, or refused by the OS) / 65535 | port 0; requestedPort p; launch {p, null, true, p} |
 * | XL-DT-04 ×7 | DT + EP over the URL host | kept https / https with port / ?token= / http with port / three loopback URLs | --trusted-host fb.example.com / fb.example.com:8443 / fb.areel.org / h:8080 / none |
 * | XL-DT-06 ×5 | EP over the kept file | not JSON / format 2 / an older file with a free port and https / a URL carrying a user / blank | automatic port; trusted host none / none / fb.example.com / none / none |
 * | XL-ST-07 | ST (live read) | childPort absent → free p → absent, a launch at each | automatic → p → automatic, with no re-apply |
 * | XL-EP-05 ×3 | EP | the fake runtime's ports; ready with childPort / switched off with childPort / ready without | port = the ready child's port / null; configuredPort = childPort / childPort / null |
 * | XL-ST-08 | ST | childPort saved while running | configuredPort follows at once; requestedPort stays the running launch's |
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

const kept = (exposedUrl, extra = {}) => JSON.stringify({ format: KEPT.format, exposedUrl, ...extra })
const INVALID_PORTS = Object.freeze([PORT.belowMin, PORT.aboveMax, PORT.fraction, PORT.asText])
const TRUSTED = Object.freeze([
  [URLS.plain, URLS.plainAuthority],
  [URLS.withPort, URLS.withPortAuthority],
  [URLS.token, URLS.tokenAuthority],
  [URLS.httpPort, URLS.httpPortAuthority],
  ...URLS.loopback.map((url) => [url, undefined]),
])
/** A bind the OS refuses: the port is in use, or a low port this user may not bind. */
const REFUSED_BINDS = Object.freeze(['EADDRINUSE', 'EACCES'])

const listen = (port) => {
  const server = net.createServer().listen(port, LAUNCH_ARGS.loopback)
  return Promise.race([once(server, 'listening').then(() => server), once(server, 'error').then(([error]) => { throw error })])
}
/** A loopback port nothing listens on: the OS picks one, then it is released. */
async function freePort() {
  const server = await listen(PORT.zero)
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}
/** `port` (default: one the OS picks) held by another listener until the case ends; one already in use or refused by the OS is busy as it is. */
async function heldPort(t, port = PORT.zero) {
  try {
    const server = await listen(port)
    scopeOf(t).defer(() => new Promise((resolve) => server.close(resolve)))
    return server.address().port
  } catch (error) {
    if (!REFUSED_BINDS.includes(error.code)) throw error
    return port
  }
}

/**
 * The launch world on a canonical home, the host running with debugger flags and `childPort` as the
 * row's live config field: each step answers the spawn's arguments, its overlay (read at spawn) and
 * the status after it.
 */
async function launchWorld(t, sdk, childPort) {
  const home = homeOf(t)
  useFishballRepo(scopeOf(t), fakeFishball(path.dirname(home)).repo)
  const planted = LAUNCH_ARGS.debuggerPlants.filter((flag) => !process.execArgv.includes(flag))
  process.execArgv.push(...planted)
  scopeOf(t).defer(() => { for (const flag of planted) process.execArgv.splice(process.execArgv.indexOf(flag), 1) })
  const { parse } = await importSdk(sdk, YAML.package, YAML.entry)
  let port = childPort
  let launch
  const world = await nativeLaunchWorld(t, sdk, home, {
    onSpawn: (command, args) => { launch = { args, overlay: parse(fs.readFileSync(args[args.indexOf(LAUNCH_ARGS.patch) + 1], 'utf8')) } },
    config: { [ROW_CONFIG.childPort]: { get: () => port } },
  })
  const capture = async (step) => {
    launch = undefined
    const status = await step()
    assert.ok(launch, 'the start reached the spawn boundary: ' + JSON.stringify(status))
    return { ...launch, status }
  }
  return {
    start: () => capture(() => world.start()),
    retry: () => capture(() => world.retry()),
    /** The owner saves another childPort (a volatile field: no re-apply). */
    setChildPort: (next) => { port = next },
    keep: (text) => fs.writeFileSync(path.join(home, ...KEPT.dirs, KEPT.file), text, { mode: KEPT.mode }),
  }
}
/**
 * One launch with `childPort` and `file` as the kept exposure.json (undefined: none). A report is
 * kept only once a start laid the runtime out, so a kept file is written after a first start and
 * read by the Retry's launch.
 */
async function launchWith(t, sdk, { childPort, file } = {}) {
  const world = await launchWorld(t, sdk, childPort)
  const first = await world.start()
  if (file === undefined) return first
  world.keep(file)
  return world.retry()
}
const flagValue = (args, flag) => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1] }

/**
 * The launch's port and trusted host, and its invariants (README "Hosted child permissions").
 * `configuredPort` is compared only when the expectation names it.
 */
function assertLaunch({ args, overlay, status }, expected) {
  const { port, requestedPort, busy, trustedHost } = expected
  const webserver = overlay.find((op) => op?.id === OVERLAY_ROW.webserver)
  const child = insertedOf(overlay).find((row) => row.id === OVERLAY_ROW.child)
  const { configuredPort, ...launch } = status.launch
  assert.deepEqual({
    port: flagValue(args, LAUNCH_ARGS.port), overlayPort: webserver?.config?.port, requestedPort: child?.config?.requestedPort,
    trustedHost: flagValue(args, LAUNCH_ARGS.trustedHost), childTrustedHost: child?.config?.trustedHost,
    launch: Object.hasOwn(expected, 'configuredPort') ? { ...launch, configuredPort } : launch,
  }, {
    port: String(port), overlayPort: port, requestedPort, trustedHost, childTrustedHost: trustedHost ?? null,
    launch: { requestedPort, port: NO_PORT.port, busy, ...(Object.hasOwn(expected, 'configuredPort') ? { configuredPort: expected.configuredPort } : {}) },
  })
  assert.equal(flagValue(args, LAUNCH_ARGS.host), LAUNCH_ARGS.loopback, 'the child binds 127.0.0.1 only')
  assert.equal(webserver.config.host, LAUNCH_ARGS.loopback)
  assert.equal(webserver.config.tls ?? null, null, 'no TLS of its own')
  assert.deepEqual(args.filter((arg) => LAUNCH_ARGS.debugger.test(arg) || LAUNCH_ARGS.tls.test(arg)), [], 'debugger or TLS flags')
  assert.deepEqual(overlay.filter((op) => op?.id === OVERLAY_ROW.connection), [], 'the overlay patches the connection row')
}
const automatic = Object.freeze({ port: LAUNCH_ARGS.automatic, requestedPort: null, busy: false, trustedHost: undefined, configuredPort: null })
/** Automatic, without a claim on configuredPort (an invalid saved value). */
const { configuredPort: _unchecked, ...automaticAnyConfigured } = automatic
const fixed = (port, busy) => ({ ...automatic, port: busy ? LAUNCH_ARGS.automatic : port, requestedPort: port, busy, configuredPort: port })

eachSdk((sdk) => {
  caseTest(sdk, 'XL-DT-01', 'childPort absent', 'no childPort → automatic port 0, no requested port, configuredPort null', async (t) => {
    assertLaunch(await launchWith(t, sdk), automatic)
  })
  for (const childPort of INVALID_PORTS) {
    caseTest(sdk, 'XL-DT-01', 'childPort ' + JSON.stringify(childPort), `childPort ${JSON.stringify(childPort)} is invalid → automatic port 0, no requested port`, async (t) => {
      assertLaunch(await launchWith(t, sdk, { childPort }), automaticAnyConfigured)
    })
  }

  caseTest(sdk, 'XL-DT-02', 'free port', 'a free childPort: --port and the webserver row name it, the child row carries it, launch not busy', async (t) => {
    const port = await freePort()
    assertLaunch(await launchWith(t, sdk, { childPort: port }), fixed(port, false))
  })

  for (const [part, wanted] of [['OS-picked', PORT.zero], ['min 1', PORT.min], ['max 65535', PORT.max]]) {
    caseTest(sdk, 'XL-DT-03', part, 'a childPort another listener holds: automatic port 0, the child row still carries it, launch busy', async (t) => {
      const port = await heldPort(t, wanted)
      assertLaunch(await launchWith(t, sdk, { childPort: port }), fixed(port, true))
    })
  }

  for (const [url, trustedHost] of TRUSTED) {
    caseTest(sdk, 'XL-DT-04', url, `kept URL ${url} → ${trustedHost === undefined ? 'no --trusted-host' : '--trusted-host ' + trustedHost}`, async (t) => {
      assertLaunch(await launchWith(t, sdk, { file: kept(url) }), { ...automatic, trustedHost })
    })
  }

  for (const [part, file, trustedHost] of [
    ['not JSON', () => FIXTURE.invalidJson, undefined],
    ['format 2', () => JSON.stringify({ format: KEPT.format + 1, exposedUrl: URLS.plain }), undefined],
    ['older file with a port', async () => kept(URLS.plain, { port: await freePort() }), URLS.plainAuthority],
    ['URL with a user', () => kept(URLS.refused.user), undefined],
    ['blank URL', () => kept(''), undefined],
  ]) {
    caseTest(sdk, 'XL-DT-06', part, `kept exposure.json ${part}, no childPort → automatic port, ${trustedHost === undefined ? 'no --trusted-host' : '--trusted-host ' + trustedHost}`, async (t) => {
      assertLaunch(await launchWith(t, sdk, { file: await file() }), { ...automatic, trustedHost })
    })
  }

  caseTest(sdk, 'XL-ST-07', 'live read', 'childPort is read at each launch: absent → a free port → absent gives automatic → that port → automatic, with no re-apply', async (t) => {
    const world = await launchWorld(t, sdk)
    assertLaunch(await world.start(), automatic)
    const port = await freePort()
    world.setChildPort(port)
    assertLaunch(await world.retry(), fixed(port, false))
    world.setChildPort(undefined)
    assertLaunch(await world.retry(), automatic)
  })

  for (const [part, ready, childPort] of [['ready, childPort', true, PORT.other], ['switched off, childPort', false, PORT.other], ['ready, no childPort', true, undefined]]) {
    caseTest(sdk, 'XL-EP-05', part, `status launch: the runtime's requested port and busy, port = ${ready ? "the ready child's port" : 'null'}, configuredPort = ${childPort ?? null}`, async (t) => {
      const ports = { requestedPort: PORT.fixed, busy: true }
      const host = await hostWorld(t, sdk, { ports, childPort })
      if (!ready) {
        host.setField(ROW_CONFIG.enabled, false)
        await until(() => host.state() === FIXTURE.disabled)
      }
      const { launch } = (await host.call(CHILD_ROUTE.get, FIXTURE.statusRoute)).json
      assert.deepEqual(launch, { ...ports, port: ready ? FIXTURE.childPort : NO_PORT.port, configuredPort: childPort ?? null })
    })
  }

  caseTest(sdk, 'XL-ST-08', 'saved while running', 'a childPort saved while Fishball runs shows as configuredPort at once; requestedPort stays the running launch\'s', async (t) => {
    const host = await hostWorld(t, sdk)
    const launchNow = async () => (await host.call(CHILD_ROUTE.get, FIXTURE.statusRoute)).json.launch
    assert.deepEqual(await launchNow(), { ...NO_PORT, port: FIXTURE.childPort, configuredPort: null })
    host.setField(ROW_CONFIG.childPort, PORT.fixed)
    assert.deepEqual(await launchNow(), { ...NO_PORT, port: FIXTURE.childPort, configuredPort: PORT.fixed })
  })
})
