/**
 * Phone on the connector's settings page after token-first item 1 (R1.6; ARCH §7.5, §8 "Pair phone"): no Pair phone
 * button, no pair dialog or its QR, no request to the former pair route, and no Same Wi-Fi (LAN) or Internet link
 * status lines; what stays until item 5 (the lead, 2026-12-11): the Phone tag, and the Advanced tab's Phone card with
 * its four staged tunnel fields, the trust line, the tunnel line and the Connection control. Techniques: Equivalence
 * Partitioning (tag by entry kind; field values set / padded / blank; Connection modes; the removed controls on each
 * tab), Decision Table (the tunnel line by state and reason; the trust line by readiness). Level: the real client.js
 * in the scripted page of ../support/settings-world.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { set, stagedCard, unset } from '../support/staged.mjs'
import { READY_REASON, TUNNEL_REASON, TUNNEL_STATE } from '../phone/constants.mjs'
import { ROUTE } from './constants.mjs'
import { withTokens } from './fixtures.mjs'
import { openPlugin } from './page.mjs'

const ID = Object.freeze({ gone: 'SET-PHONE-GONE-EP-01', tag: 'SET-PHONE-EP-01', card: 'SET-PHONE-ST-02', line: 'SET-PHONE-DT-02', zh: 'SET-PHONE-EP-02', mode: 'SET-PHONE-EP-03' })
/** Fixture: what a configured phone shows. */
const F = Object.freeze({
  host: 'dsh.example.org',
  url: 'https://dsh.example.org/api/agent/mcp',
  credentials: '/Users/owner/.cloudflared/fbtest.json',
  credentialsSpaced: '  /Users/o w/creds.json ',
  tunnelHost: 'phone.example.org',
  program: '/opt/fbtest/cloudflared',
  phoneKey: 'fbtest-phone-1',
  zh: 'zh',
  /** A LAN address and port a removed LAN line would have shown. */
  lanAddress: '192.0.2.20',
  lanPort: 47321,
})
const READY = Object.freeze({ ...WORLD.phone, publicMcpUrl: F.url, valid: true, host: F.host, trusted: true, credentialsSet: true, ready: true, reason: null, tunnel: Object.freeze({ state: TUNNEL_STATE.connected, reason: null, restarts: 0 }) })
/** The M3 not-ready phone blocks the trust line reads. */
const NOT_READY = Object.freeze({
  [READY_REASON.invalidUrl]: { ...READY, publicMcpUrl: 'http://dsh.example.org/api/agent/mcp', valid: false, host: null, trusted: false, ready: false, reason: READY_REASON.invalidUrl },
  [READY_REASON.untrusted]: { ...READY, trusted: false, ready: false, reason: READY_REASON.untrusted },
})
/**
 * A state route that still carries the removed zero-config blocks (a connector a version behind): an open link with a
 * LAN listener and its relay on, Connection internet. The page must draw none of it.
 */
const LEGACY_LINK = Object.freeze({
  ...READY, connection: 'internet', relay: true, tunnelHost: F.tunnelHost, pairings: [{ id: 'fbtest-pairing-1', state: 'waiting', entryKey: null, expiresAt: Date.now() + 300000 }],
  link: { open: true, lan: { state: 'on', port: F.lanPort, addresses: [F.lanAddress] }, mdns: 'on', relay: 'on' },
})
const PHONE_ITEM = Object.freeze({ label: 'Fishball Mobile', enabled: true, key: F.phoneKey })
const OTHER_ITEM = Object.freeze({ label: 'Laptop', enabled: true, key: 'fbtest-laptop' })

/** Opens the page; by default nothing phone-related is configured (a fresh install) and one ordinary entry exists. */
const open = (t, sdk, { phone = WORLD.phone, list = [OTHER_ITEM], pairs = {}, ...rest } = {}) => openPlugin(t, sdk, { connector: withTokens(list), pairs, phone, ...rest })

export function registerPhonePageCases(sdk) {
  // ---- what item 1 removed (R1.6) ----
  /** The removed controls are absent from the current tab: no Pair phone mark or button, no QR, no shown dialog. */
  const assertNoPairing = (v, where) => {
    assert.deepEqual(v.byAttr(PAGE.attr.pairPhone), [], where + ': a Pair phone mark')
    assert.deepEqual(v.buttons(WORD.pairPhone), [], where + ': a Pair phone button')
    assert.deepEqual(v.byAttr(PAGE.attr.phoneQr), [], where + ': a pairing QR')
    assert.deepEqual(v.find((n) => n.props.role === WORLD.role.dialog).filter((n) => v.shown(n)), [], where + ': a dialog')
  }
  for (const [part, options] of [['fresh install', {}], ['ready phone, a phone entry', { phone: READY, list: [OTHER_ITEM, PHONE_ITEM], pairs: { [F.phoneKey]: { phone: true } } }], ['legacy link block', { phone: LEGACY_LINK }]]) {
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

  // ---- the Advanced tab's Phone card (kept until item 5) ----
  const phoneCard = async (t, { phone = READY, saved = {} } = {}) => {
    const { w, v } = await openPlugin(t, sdk, { tab: 'advanced', connector: { tokens: [], phone: saved }, phone })
    return { w, v, c: stagedCard(w, v, PAGE.card.phone, WORLD.ns.connector, (card, name) => v.field(name, card)) }
  }
  caseTest(sdk, ID.gone, 'no LAN or Internet line', 'a state carrying an open link (LAN on at an address and port, relay on, Connection internet): the Phone card shows neither the LAN address or port nor an "Internet: " line', async (t) => {
    const { v, c } = await phoneCard(t, { phone: LEGACY_LINK, saved: { connection: 'internet', tunnelHostname: F.tunnelHost } })
    const text = v.text(c.card())
    for (const word of [F.lanAddress, String(F.lanPort), WORD.relayPrefix]) assert.ok(!text.includes(word), JSON.stringify(word) + ' in: ' + text)
  })
  const FIELDS = Object.freeze([[WORD.tunnelHostname, PAGE.path.tunnelHostname], [WORD.publicUrl, PAGE.path.publicMcpUrl], [WORD.credentials, PAGE.path.tunnelCredentialsFile], [WORD.cloudflared, PAGE.path.cloudflared]])
  const byPath = (ops) => [...ops].sort((a, b) => a.path.join('.').localeCompare(b.path.join('.')))
  caseTest(sdk, ID.card, 'fields', 'four fields in order: Tunnel hostname, Public MCP URL, Tunnel credentials file, cloudflared', async (t) => {
    const { v, c } = await phoneCard(t)
    const labels = v.find((n) => n.tag === 'label', c.card()).map((n) => v.text(n).trim()).filter((l) => FIELDS.some(([name]) => name === l))
    assert.deepEqual(labels, FIELDS.map(([name]) => name))
  })
  caseTest(sdk, ID.card, 'save', 'the four typed, one Save → one write setting each path, trimmed (inner spaces kept)', async (t) => {
    const { c } = await phoneCard(t)
    const typed = [' ' + F.tunnelHost + ' ', ' ' + F.url + ' ', F.credentialsSpaced, F.program]
    for (const [i, [name]] of FIELDS.entries()) await c.type(name, typed[i])
    await c.save()
    assert.deepEqual(c.writes().map(byPath), [byPath(FIELDS.map(([, path], i) => set(path, typed[i].trim())))])
  })
  for (const [part, blank] of [['empty', ''], ['spaces', '   ']]) {
    caseTest(sdk, ID.card, 'blank ' + part, 'a field cleared (' + JSON.stringify(blank) + ') → Save unsets its path only', async (t) => {
      const { c } = await phoneCard(t, { saved: { tunnelHostname: F.tunnelHost, publicMcpUrl: F.url, tunnelCredentialsFile: F.credentials, cloudflared: F.program } })
      await c.type(WORD.cloudflared, blank)
      await c.save()
      assert.deepEqual(c.writes(), [[unset(PAGE.path.cloudflared)]])
    })
    caseTest(sdk, ID.card, 'tunnel hostname blank ' + part, 'the Tunnel hostname cleared (' + JSON.stringify(blank) + ') → Save unsets phone.tunnelHostname only', async (t) => {
      const { c } = await phoneCard(t, { saved: { tunnelHostname: F.tunnelHost, tunnelCredentialsFile: F.credentials } })
      await c.type(WORD.tunnelHostname, blank)
      await c.save()
      assert.deepEqual(c.writes(), [[unset(PAGE.path.tunnelHostname)]])
    })
  }
  caseTest(sdk, ID.card, 'no relayUrl field', 'the card has no relay URL field', async (t) => {
    const { v, c } = await phoneCard(t)
    assert.ok(!/relay url/i.test(v.text(c.card())), v.text(c.card()))
  })
  caseTest(sdk, ID.line, 'trusted', 'a set URL whose host is trusted: "DSH trusts <host>"', async (t) => {
    const { v, c } = await phoneCard(t, { saved: { publicMcpUrl: F.url } })
    assert.ok(v.text(c.card()).includes(WORD.trusts(F.host)), v.text(c.card()))
  })
  for (const reason of [READY_REASON.untrusted, READY_REASON.invalidUrl]) {
    caseTest(sdk, ID.line, reason, 'a set URL that is ' + reason + ': no "DSH trusts" line', async (t) => {
      const { v, c } = await phoneCard(t, { phone: NOT_READY[reason], saved: { publicMcpUrl: NOT_READY[reason].publicMcpUrl } })
      assert.ok(!v.text(c.card()).includes(WORD.trusts(F.host)), v.text(c.card()))
    })
  }
  for (const [state, reason, word] of [
    [TUNNEL_STATE.off, null, [WORD.tunnel.off]],
    [TUNNEL_STATE.starting, null, [WORD.tunnel.starting]],
    [TUNNEL_STATE.connected, null, [WORD.tunnel.connected]],
    [TUNNEL_STATE.restarting, TUNNEL_REASON.exited, WORD.tunnel.restarting],
    [TUNNEL_STATE.failed, TUNNEL_REASON.credentials, WORD.tunnel.failed],
    [TUNNEL_STATE.failed, TUNNEL_REASON.missing, WORD.tunnel.failed],
  ]) {
    caseTest(sdk, ID.line, `tunnel ${state}${reason ? ' (' + reason + ')' : ''}`, `tunnel ${state} → the card's line has ${JSON.stringify(word)}${reason ? ', the reason in words (not the code)' : ''}, and the card carries ${PAGE.attr.phone}=${state}`, async (t) => {
      const { v, c } = await phoneCard(t, { phone: { ...READY, tunnel: { state, reason, restarts: 1 } } })
      const text = v.text(c.card())
      for (const part of word) assert.ok(text.includes(part), part + ' not in: ' + text)
      if (reason) assert.ok(!text.includes(reason), 'the raw reason code is shown: ' + text)
      assert.equal(String(c.card().props[PAGE.attr.phone] ?? v.byAttr(PAGE.attr.phone, undefined, c.card())[0]?.props[PAGE.attr.phone]), state)
    })
  }

  // ---- Connection (kept until item 5) ----
  const radioGroup = (v, c) => v.one(v.find((n) => n.props.role === WORLD.role.radiogroup && n.props['aria-label'] === WORD.connection, c.card()), 'Connection control')
  const radios = (v, c) => v.find((n) => n.props.role === WORLD.role.radio, radioGroup(v, c))
  const checked = (v, c) => radios(v, c).filter((n) => n.props['aria-checked'] === true).map((n) => v.text(n).trim())
  const labelOf = (mode) => WORD.connectionModes.find(([m]) => m === mode)[1]
  caseTest(sdk, ID.mode, 'options', 'the Phone card has a Connection control: Automatic, Same Wi-Fi, Internet in this order; nothing saved → Automatic checked', async (t) => {
    const { v, c } = await phoneCard(t)
    assert.deepEqual(radios(v, c).map((n) => v.text(n).trim()), WORD.connectionModes.map(([, label]) => label))
    assert.deepEqual(checked(v, c), [labelOf('auto')])
  })
  for (const [mode, label] of WORD.connectionModes) {
    caseTest(sdk, ID.mode, 'saved ' + mode, 'phone.connection saved as ' + mode + ': ' + label + ' is checked', async (t) => {
      const { v, c } = await phoneCard(t, { saved: { connection: mode } })
      assert.deepEqual(checked(v, c), [label])
    })
  }
  for (const [mode, label] of WORD.connectionModes.filter(([m]) => m !== 'auto')) {
    caseTest(sdk, ID.mode, 'choose ' + mode, 'pressing ' + label + ' writes phone.connection = ' + mode + ' once (no Save needed) and checks it', async (t) => {
      const { w, v, c } = await phoneCard(t)
      await v.press(radios(v, c).find((n) => v.text(n).trim() === label))
      assert.deepEqual(c.writes(), [[set(PAGE.path.connection, mode)]])
      assert.ok(await w.until(() => checked(v, c)[0] === label), 'not checked after the write: ' + checked(v, c))
    })
  }
  caseTest(sdk, ID.mode, 'read-only', 'a read-only page: every Connection option is disabled', async (t) => {
    const { w, v, c } = await phoneCard(t)
    await w.setWritable(false)
    assert.deepEqual(radios(v, c).map((n) => n.props.disabled === true), WORD.connectionModes.map(() => true))
  })

  // ---- zh ----
  caseTest(sdk, ID.zh, 'words', 'in zh the card\'s field labels and the tunnel line are not the English words', async (t) => {
    const { v } = await open(t, sdk, { lang: F.zh })
    await v.selectTab('advanced')
    const text = v.text(v.card(PAGE.card.phone))
    for (const word of [WORD.tunnelHostname, WORD.publicUrl, WORD.credentials, 'retrying']) assert.ok(!text.includes(word), 'English in zh: ' + word)
  })
}
