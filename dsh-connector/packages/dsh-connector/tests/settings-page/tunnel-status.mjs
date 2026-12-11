/**
 * The tunnel status line the reveal panel and the Advanced tab's Phone card share (the lead's brief P4, P7, 2026-12-11;
 * ARCH §3.7 states and reasons): fixture tunnels, the state route's phone block, and what the line must say for a
 * tunnel that is not ready, en and zh. Shared by reveal-cases.mjs and phone-page-cases.mjs.
 */
import assert from 'node:assert/strict'
import { WORD } from '../support/settings-constants.mjs'

/** ARCH §3.7: the states and reasons of TunnelStatus. */
export const TUNNEL = Object.freeze({
  state: Object.freeze({ off: 'off', starting: 'starting', ready: 'ready', restarting: 'restarting', failed: 'failed' }),
  reasons: Object.freeze(['cloudflared-missing', 'exited', 'spawn-failed', 'config-unwritable', 'no-hostname', 'door-unavailable']),
  exited: 'exited',
  /** The page polls the state route every second (brief P4; ARCH §7.5 "the existing 1 s state poll"). */
  pollMs: 1000,
  /** Fixture: when a fixture tunnel became ready, and the quick-tunnel hostnames it is given. */
  since: 1765400000000,
  host: Object.freeze({ a: 'fbtest-alpha.trycloudflare.com', b: 'fbtest-bravo.trycloudflare.com' }),
  /** The tags that only a ready line, or only a line with a reason, carries (bold: the reason's why). */
  bold: Object.freeze(['b', 'strong']),
})

/** A TunnelStatus (ARCH §7.2): hostname and since only while ready. */
export const tunnel = (state, reason = null, hostname = null) => ({ state, reason, hostname, since: hostname === null ? null : TUNNEL.since, restarts: reason === null ? 0 : 1 })
/** The state route's phone block around a tunnel. */
export const phoneBlock = (status) => ({ tunnel: status, cloudflaredSet: false })

/** The words a not-ready line shows: its tag, and with a reason its why (bold) and "<fix> · retrying automatically". */
export function statusWords(lang, { state, reason }) {
  const L = WORD.reveal[lang]
  if (state === TUNNEL.state.off) return { tag: L.off }
  if (reason === null) return { tag: L.starting }
  const [why, fix] = L.reasons[reason]
  return { tag: reason === TUNNEL.exited ? L.disconnected : L.failed, why, fix: L.retrying(fix) }
}

/** `node` (a status line, or a card holding one) says what statusWords says, and nothing of another kind of line. */
export function assertStatusWords(v, node, lang, status, where) {
  const L = WORD.reveal[lang]
  const words = statusWords(lang, status)
  const text = v.text(node)
  assert.ok(text.includes(words.tag), where + ': no ' + JSON.stringify(words.tag) + ' in ' + JSON.stringify(text))
  const others = [L.off, L.starting, L.failed, L.disconnected, L.connected].filter((tag) => tag !== words.tag && !words.tag.includes(tag))
  assert.deepEqual(others.filter((tag) => text.includes(tag)), [], where + ': another line\'s tag in ' + JSON.stringify(text))
  if (words.why === undefined) {
    assert.ok(!text.includes(L.retrying('')), where + ': retrying without a reason: ' + JSON.stringify(text))
    return
  }
  const bold = v.find((n) => TUNNEL.bold.includes(n.tag) && v.text(n).trim() === words.why, node)
  assert.equal(bold.length, 1, where + ': the reason ' + JSON.stringify(words.why) + ' is not in bold once: ' + JSON.stringify(text))
  assert.ok(text.includes(words.fix), where + ': no ' + JSON.stringify(words.fix) + ' in ' + JSON.stringify(text))
}
