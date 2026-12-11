/**
 * Phone on the connector's settings page after the token-first redesign (ARCH §7.5, §8): items 1 (R1.6: no Pair phone
 * button, pair dialog, QR or pair request, no LAN or Internet link lines) and 5 (R5.4: the Advanced tab's Phone card
 * holds exactly one field, cloudflared — saved trimmed, a blank unsets it — and no Connection control, no Tunnel
 * hostname / Public MCP URL / Tunnel credentials file field, no "DSH trusts" line; R5.5: the kit copy keeps no key of
 * the removed controls, and the cloudflared tip is exactly the requirement's, EN and ZH). The tunnel (the lead's brief
 * P7, 2026-12-11) puts back one thing under the field: the tunnel status line of the state route's phone.tunnel (the
 * reveal panel's line, the off line included, ./tunnel-status.mjs), the card marked data-dsh-connector-phone=<state>,
 * and never a QR. The Phone tag on phone entries stays. Techniques: Equivalence Partitioning (tag by entry kind; field
 * value set / padded / blank; the removed controls on each tab, with and without a stale state block and stale saved
 * keys); a decision table of the card's status line (state × reason, en and zh).
 * Level: the real client.js in the scripted page of ../support/settings-world.mjs; the kit copy read as data from the
 * connector package's own client.settings-kit.js.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { set, stagedCard, unset } from '../support/staged.mjs'
import { ROUTE } from './constants.mjs'
import { withTokens } from './fixtures.mjs'
import { openPlugin } from './page.mjs'
import { TUNNEL, assertStatusWords, phoneBlock, statusWords, tunnel } from './tunnel-status.mjs'

const ID = Object.freeze({ gone: 'SET-PHONE-GONE-EP-01', tag: 'SET-PHONE-EP-01', card: 'SET-PHONE-ST-02', status: 'SET-PHONE-DT-01', kit: 'SET-PHONE-KIT-EP-01' })
const GONE = WORD.removedPhone
/** Fixture: what an older connector stored and answered for the phone. */
const F = Object.freeze({
  host: 'dsh.example.org',
  url: 'https://dsh.example.org/api/agent/mcp',
  credentials: '/Users/owner/.cloudflared/fbtest.json',
  tunnelHost: 'phone.example.org',
  program: '/opt/fbtest/cloudflared',
  programPadded: '  /opt/o w/cloudflared ',
  phoneKey: 'fbtest-phone-1',
  lanAddress: '192.0.2.20',
  lanPort: 47321,
})
/** The phone keys item 5 removed, still saved in the settings (a profile of an older build). */
const LEGACY_SAVED = Object.freeze({ publicMcpUrl: F.url, tunnelCredentialsFile: F.credentials, connection: 'internet', tunnelHostname: F.tunnelHost })
/**
 * A state route phone block as a connector before items 1 and 5 answered it (ready, the tunnel connected, an open link
 * with a LAN listener and its relay on). The page must draw none of it.
 */
const LEGACY_STATE = Object.freeze({
  publicMcpUrl: F.url, valid: true, host: F.host, trusted: true, credentialsSet: true, ready: true, reason: null,
  tunnel: { state: 'connected', reason: null, restarts: 0 },
  connection: 'internet', relay: true, tunnelHost: F.tunnelHost, pairings: [],
  link: { open: true, lan: { state: 'on', port: F.lanPort, addresses: [F.lanAddress] }, mdns: 'on', relay: 'on' },
})
const PHONE_ITEM = Object.freeze({ label: 'Fishball Mobile', enabled: true, key: F.phoneKey })
const OTHER_ITEM = Object.freeze({ label: 'Laptop', enabled: true, key: 'fbtest-laptop' })
/** The kit copy: the connector package's own copy table, read as data; the removed keys and the tip (R5.5). */
const KIT = Object.freeze({
  file: new URL('../../client.settings-kit.js', import.meta.url),
  removedKey: /"[lptwv]\.cn\.phone\.(?:connection[^"]*|tunnelHostname[^"]*|publicUrl[^"]*|credentials[^"]*)"/g,
  tipKey: 't.cn.phone.cloudflared',
  /** R5.5's tip, with the tunnel's sentence the lead added (2026-12-11): a changed program restarts the quick tunnel (ARCH §3.7). */
  tips: Object.freeze([
    'The cloudflared program. Empty: cloudflared from PATH. Changing it restarts the tunnel, which then has a new address.',
    'cloudflared 程序。留空：使用 PATH 中的 cloudflared。修改后隧道会重启，地址随之改变。',
  ]),
})

/** Opens the page; by default nothing phone-related is configured (a fresh install) and one ordinary entry exists. */
const open = (t, sdk, { list = [OTHER_ITEM], pairs = {}, ...rest } = {}) => openPlugin(t, sdk, { connector: withTokens(list), pairs, ...rest })

export function registerPhonePageCases(sdk, counter) {
  const caseTest = (...args) => counter.caseTest(...args)
  // ---- what item 1 removed (R1.6) ----
  /** The removed pairing controls are absent from the current tab: no Pair phone mark or button, no QR, no shown dialog. */
  const assertNoPairing = (v, where) => {
    assert.deepEqual(v.byAttr(PAGE.attr.pairPhone), [], where + ': a Pair phone mark')
    assert.deepEqual(v.buttons(GONE.pairPhone), [], where + ': a Pair phone button')
    assert.deepEqual(v.byAttr(PAGE.attr.phoneQr), [], where + ': a pairing QR')
    assert.deepEqual(v.find((n) => n.props.role === WORLD.role.dialog).filter((n) => v.shown(n)), [], where + ': a dialog')
  }
  for (const [part, options] of [['fresh install', {}], ['a phone entry', { list: [OTHER_ITEM, PHONE_ITEM], pairs: { [F.phoneKey]: { phone: true } } }], ['stale phone block', { phone: LEGACY_STATE }]]) {
    caseTest(sdk, ID.gone, 'no Pair phone: ' + part, 'the Tokens tab and the Advanced tab show no Pair phone button, no pairing QR and no dialog; the page never requests the former pair route', async (t) => {
      const { w, v } = await open(t, sdk, options)
      assertNoPairing(v, 'tokens tab')
      await v.selectTab('advanced')
      assertNoPairing(v, 'advanced tab')
      assert.deepEqual(w.fetches.filter((f) => f.path === ROUTE.phonePair), [], 'a request to ' + ROUTE.phonePair)
    })
  }

  // ---- the Phone tag ----
  caseTest(sdk, ID.tag, 'tags', 'a phone entry\'s row shows the Phone tag; a hosted row keeps Hosted without it; a plain row has neither', async (t) => {
    const hostedItem = { label: 'Fishball', enabled: true, key: 'fbtest-hosted' }
    const { v } = await open(t, sdk, { list: [OTHER_ITEM, PHONE_ITEM, hostedItem], pairs: { [F.phoneKey]: { phone: true }, [hostedItem.key]: { hosted: true, id: 'fishball-1', name: 'Fishball' } } })
    const row = (key) => v.one(v.byAttr(PAGE.attr.row, key), 'row ' + key)
    const tag = v.byAttr(PAGE.attr.phone, undefined, row(F.phoneKey))
    assert.equal(tag.length, 1, 'no Phone tag')
    assert.equal(v.text(tag[0]).trim(), WORD.phoneTag)
    assert.deepEqual(v.byAttr(PAGE.attr.phone, undefined, row(hostedItem.key)), [])
    assert.ok(v.text(row(hostedItem.key)).includes(WORD.hosted))
    assert.deepEqual(v.byAttr(PAGE.attr.phone, undefined, row(OTHER_ITEM.key)), [])
  })

  // ---- the Advanced tab's Phone card: cloudflared only (R5.4) ----
  const phoneCard = async (t, { phone, saved = {}, lang } = {}) => {
    const { w, v } = await openPlugin(t, sdk, { tab: 'advanced', connector: { tokens: [], phone: saved }, phone, ...(lang ? { lang } : {}) })
    return { w, v, c: stagedCard(w, v, PAGE.card.phone, WORLD.ns.connector, (card, name) => v.field(name, card)) }
  }
  const labelsOf = (v, card) => v.find((n) => n.tag === 'label', card).map((n) => v.text(n).trim()).filter((l) => l !== '')
  for (const [part, options] of [['fresh install', {}], ['stale keys and state', { phone: LEGACY_STATE, saved: { ...LEGACY_SAVED, cloudflared: F.program } }]]) {
    caseTest(sdk, ID.card, 'one field: ' + part, 'the Phone card\'s only field is cloudflared: one label, one input; no Connection control, no other phone field', async (t) => {
      const { v, c } = await phoneCard(t, options)
      assert.deepEqual(labelsOf(v, c.card()), [WORD.cloudflared])
      assert.equal(v.find((n) => n.tag === 'input' || n.tag === 'textarea', c.card()).length, 1, 'inputs in the card')
      assert.deepEqual(v.find((n) => n.props.role === WORLD.role.radiogroup || n.props.role === WORLD.role.radio, c.card()), [], 'a Connection control')
    })
    caseTest(sdk, ID.card, 'no lines: ' + part, 'the Phone card draws no trust line, no LAN or Internet line, no former tunnel line frame, and none of the removed words or stored values', async (t) => {
      const { v, c } = await phoneCard(t, options)
      const text = v.text(c.card())
      const words = [GONE.connection, ...GONE.connectionModes, ...GONE.fields, GONE.trusts, GONE.relayPrefix, ...GONE.tunnel, F.host, F.tunnelHost, F.url, F.credentials, F.lanAddress, String(F.lanPort)]
      assert.deepEqual(words.filter((word) => text.includes(word)), [], 'in the card: ' + text)
    })
  }
  caseTest(sdk, ID.card, 'saved shown', 'a saved phone.cloudflared is the field\'s value', async (t) => {
    const { c } = await phoneCard(t, { saved: { cloudflared: F.program } })
    assert.equal(c.input(WORD.cloudflared).props.value, F.program)
  })
  caseTest(sdk, ID.card, 'save', 'a padded path typed, one Save → one write setting phone.cloudflared trimmed (inner spaces kept), nothing else', async (t) => {
    const { c } = await phoneCard(t)
    await c.type(WORD.cloudflared, F.programPadded)
    await c.save()
    assert.deepEqual(c.writes(), [[set(PAGE.path.cloudflared, F.programPadded.trim())]])
  })
  for (const [part, blank] of [['empty', ''], ['spaces', '   ']]) {
    caseTest(sdk, ID.card, 'blank ' + part, 'cloudflared cleared (' + JSON.stringify(blank) + ') → Save unsets phone.cloudflared only', async (t) => {
      const { c } = await phoneCard(t, { saved: { cloudflared: F.program } })
      await c.type(WORD.cloudflared, blank)
      await c.save()
      assert.deepEqual(c.writes(), [[unset(PAGE.path.cloudflared)]])
    })
  }

  // ---- the card's tunnel status line (brief P7): a decision table of state × reason, en and zh ----
  for (const [lang, status] of [
    ['en', tunnel(TUNNEL.state.off)], ['en', tunnel(TUNNEL.state.starting)], ['en', tunnel(TUNNEL.state.failed, 'cloudflared-missing')],
    ['en', tunnel(TUNNEL.state.restarting, TUNNEL.exited)], ['en', tunnel(TUNNEL.state.starting, 'door-unavailable')],
    ['zh', tunnel(TUNNEL.state.off)], ['zh', tunnel(TUNNEL.state.failed, 'spawn-failed')],
  ]) {
    caseTest(sdk, ID.status, `${status.state}/${status.reason ?? 'none'} ${lang}`, `state phone.tunnel ${status.state} / ${status.reason} → the Phone card is marked ${status.state} and says the tunnel line under the cloudflared field; no QR`, async (t) => {
      const { v, c } = await phoneCard(t, { phone: phoneBlock(status), lang })
      assert.equal(c.card().props[PAGE.attr.phone], status.state)
      assertStatusWords(v, c.card(), lang, status, 'Phone card')
      const order = v.find(() => true, c.card())
      const input = v.one(v.find((n) => n.tag === 'input', c.card()), 'the cloudflared input')
      const holders = order.filter((n) => v.text(n).includes(statusWords(lang, status).tag))
      assert.ok(order.indexOf(input) < order.indexOf(holders.at(-1)), 'the status line is not under the cloudflared field')
      assert.deepEqual(v.byAttr(PAGE.attr.phoneQr), [])
    })
  }
  caseTest(sdk, ID.status, 'ready en', 'state phone.tunnel ready at a hostname → the Phone card is marked ready; no QR and no svg on the Advanced tab', async (t) => {
    const { v, c } = await phoneCard(t, { phone: phoneBlock(tunnel(TUNNEL.state.ready, null, TUNNEL.host.a)) })
    assert.equal(c.card().props[PAGE.attr.phone], TUNNEL.state.ready)
    assert.deepEqual(v.byAttr(PAGE.attr.phoneQr), [])
    assert.equal(JSON.stringify(v.tree()).includes(WORLD.qr.svg(TUNNEL.host.a)), false)
  })

  // ---- the kit copy (R5.5) ----
  caseTest(sdk, ID.kit, 'removed keys', 'client.settings-kit.js holds no cn.phone.connection*, cn.phone.tunnelHostname, cn.phone.publicUrl or cn.phone.credentials key (EN or ZH)', async () => {
    const source = await readFile(KIT.file, 'utf8')
    assert.deepEqual(source.match(KIT.removedKey) ?? [], [])
  })
  caseTest(sdk, ID.kit, 'cloudflared tip', `the cloudflared tip is exactly ${JSON.stringify(KIT.tips[0])} (EN) and ${JSON.stringify(KIT.tips[1])} (ZH)`, async () => {
    const source = await readFile(KIT.file, 'utf8')
    const tips = [...source.matchAll(new RegExp('"' + KIT.tipKey.replaceAll('.', '\\.') + '"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")', 'g'))].map((m) => JSON.parse(m[1]))
    assert.deepEqual(tips, [...KIT.tips])
  })
}
