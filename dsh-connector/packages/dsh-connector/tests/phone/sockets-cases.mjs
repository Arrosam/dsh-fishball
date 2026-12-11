/**
 * TF-SOCKETS: the wired connector opens no phone listener of its own (token-first item 1, R1.8; ARCH §8 "LAN
 * listener", "mDNS"): in a real DSH (connector-world) with every phone setting filled, after the owner created a token
 * and asked the former Pair phone route, the DSH process holds no UDP socket, listens on no wildcard address, and
 * listens only on DSH's own port and the approval listener's port (so no HTTPS server, nor any other server, for the
 * phone). Observed from outside the process with lsof (the operating system's socket table), never by reading the
 * wiring. Use Case (one flow, observed after it).
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { BUDGET, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { freePort, scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { HTTP, LEGACY_PHONE, PAIR_ROUTE, PHONE_SETTINGS, WIRE } from './constants.mjs'

const ID = 'TF-SOCKETS-UC-01'
const T = { timeout: BUDGET.testMs }
/** lsof's own vocabulary (its -F-free listing: NODE is the protocol column, NAME ends with "(LISTEN)"). */
const LSOF = Object.freeze({
  program: 'lsof',
  args: (pid) => ['-nP', '-a', '-p', String(pid), '-i'],
  udp: 'UDP',
  tcp: 'TCP',
  listen: '(LISTEN)',
  /** lsof exits 1 when nothing matched. */
  nothingMatched: 1,
  wildcard: /^(?:\*|0\.0\.0\.0|\[::\]):\d+$/,
  loopback: /^(?:127\.0\.0\.1|\[::1\]|localhost):(\d+)$/,
})
/** A tunnel hostname setting (kept until item 5, read by nothing): the former link would have opened its relay for it. */
const TUNNEL_HOSTNAME = 'fbtest-sockets-tunnel.example'

/** The DSH process's internet sockets: [{protocol, name}] (NAME without the LISTEN mark, and whether it listens). */
function socketsOf(pid) {
  let text
  try { text = execFileSync(LSOF.program, LSOF.args(pid), { encoding: 'utf8' }) } catch (error) {
    if (error.status === LSOF.nothingMatched && String(error.stdout ?? '') === '') return []
    throw error
  }
  const [header, ...lines] = text.trim().split('\n')
  const columns = header.trim().split(/\s+/)
  const nodeAt = columns.indexOf('NODE')
  assert.ok(nodeAt > 0, 'harness: an lsof listing without NODE: ' + header)
  return lines.map((line) => {
    const parts = line.trim().split(/\s+/)
    const listening = parts.at(-1) === LSOF.listen
    return { protocol: parts[nodeAt], name: listening ? parts.at(-2) : parts.at(-1), listening, line }
  })
}

/** Registers the socket row through `counter` (../support/case-count.mjs). */
export function registerSocketCases(sdk, counter) {
  counter.test(sdk, ID, 'no phone sockets', 'every phone setting filled, a token created and the former Pair phone route asked: no UDP socket, no wildcard listener, and listeners only on DSH\'s port and the approval port', T, async () => {
    const approvalPort = await freePort()
    const w = await scenario(sdk, 'token-first-sockets', {
      rowConfig: () => ({
        approval: { port: approvalPort },
        // Item 5 removed these keys (R5.1); a profile that still stores them loads, and they open nothing.
        [PHONE_SETTINGS.section]: { ...LEGACY_PHONE, tunnelCredentialsFile: WIRE.missingCredentials, tunnelHostname: TUNNEL_HOSTNAME },
      }),
    })
    const created = await w.owner(HTTP.post, SURFACE.route.create, { label: 'fbtest sockets' })
    assert.equal(created.json?.ok, true, 'harness: no token was created: ' + created.text)
    // Whatever this answers (the route is gone, R1.6), asking it must open nothing.
    await w.owner(HTTP.post, PAIR_ROUTE.path, {})
    await new Promise((resolve) => setTimeout(resolve, BUDGET.quietMs))
    const { pid } = await w.call('info')
    const sockets = socketsOf(pid)
    assert.deepEqual(sockets.filter((s) => s.protocol === LSOF.udp).map((s) => s.line), [], 'UDP sockets (mDNS)')
    const listeners = sockets.filter((s) => s.protocol === LSOF.tcp && s.listening)
    assert.deepEqual(listeners.filter((s) => LSOF.wildcard.test(s.name)).map((s) => s.line), [], 'a listener on every address')
    const ports = listeners.map((s) => Number(LSOF.loopback.exec(s.name)?.[1] ?? NaN))
    assert.deepEqual(ports.filter((p) => p !== w.port && p !== approvalPort), [], 'a listener beyond DSH\'s port ' + w.port + ' and the approval port ' + approvalPort + ': ' + listeners.map((s) => s.line).join(' | '))
  })
}
