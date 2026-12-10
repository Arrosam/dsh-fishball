/**
 * Phone pairing on the connector's settings page (zero-config-pairing.md §2, §5, §6.3, superseding the M3 gate of
 * docs/design/connector-mcp-qr §3.3; the lead's relay of the page, 2026-12-10): the Pair phone button (always enabled
 * but while the page is read-only or a pairing dialog is open), the pair dialog (pending, refused, no-endpoint, the
 * QR, expired, Close, paired → Not you? Remove / Done, revoked), the Phone tag, and the Advanced tab's Phone card
 * (Connection, the four staged tunnel fields, the trust line, the tunnel line and the Internet line). Techniques: Decision Table
 * (button enabled by writable × dialog open × the old readiness; the tunnel line by state), State Transition
 * (dialog: closed → pending → shown → paired / expired → closed), Equivalence Partitioning (tag by entry kind; field
 * values set / padded / blank; Connection modes). Level: the real client.js in the scripted page of
 * ../support/settings-world.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { deferred } from 'dsh-test-support/wait'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { set, stagedCard, unset } from '../support/staged.mjs'
import { READY_REASON, TUNNEL_REASON, TUNNEL_STATE } from '../phone/constants.mjs'
import { listWrites, withTokens } from './fixtures.mjs'
import { openPlugin } from './page.mjs'

const ID = Object.freeze({ button: 'SET-PHONE-DT-01', dialog: 'SET-PHONE-ST-01', expiry: 'SET-PHONE-BVA-01', tag: 'SET-PHONE-EP-01', card: 'SET-PHONE-ST-02', line: 'SET-PHONE-DT-02', zh: 'SET-PHONE-EP-02', mode: 'SET-PHONE-EP-03', relay: 'SET-PHONE-DT-03' })
/** Fixture: what a paired phone shows, and how long the page's state poll may take (a harness wait). */
const F = Object.freeze({
  host: 'dsh.example.org',
  url: 'https://dsh.example.org/api/agent/mcp',
  credentials: '/Users/owner/.cloudflared/fbtest.json',
  credentialsSpaced: '  /Users/o w/creds.json ',
  tunnelHost: 'phone.example.org',
  program: '/opt/fbtest/cloudflared',
  dshName: 'Studio DSH',
  pairingId: 'fbtest-pairing-1',
  phoneKey: 'fbtest-phone-1',
  agentId: 'fbm-fbtest',
  agentName: 'Fishball Mobile',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" data-fbtest-qr="1"><path d="M0 0h1v1H0z"/></svg>',
  payload: 'fishball://pair?v=2&id=fbtest&eps=lan%40192.0.2.20%3A47321&fp=fbtestfp&code=fbtestcode&n=Studio%20DSH',
  validMs: 300000,
  pollMs: 20000,
  zh: 'zh',
})
const READY = Object.freeze({ ...WORLD.phone, publicMcpUrl: F.url, valid: true, host: F.host, trusted: true, credentialsSet: true, ready: true, reason: null, tunnel: Object.freeze({ state: TUNNEL_STATE.connected, reason: null, restarts: 0 }) })
/** The M3 not-ready phone blocks, one per reason: none of them gates Pair phone any more. */
const NOT_READY = Object.freeze({
  [READY_REASON.noUrl]: { ...WORLD.phone },
  [READY_REASON.invalidUrl]: { ...READY, publicMcpUrl: 'http://dsh.example.org/api/agent/mcp', valid: false, host: null, trusted: false, ready: false, reason: READY_REASON.invalidUrl },
  [READY_REASON.untrusted]: { ...READY, trusted: false, ready: false, reason: READY_REASON.untrusted },
  [READY_REASON.noCredentials]: { ...READY, credentialsSet: false, ready: false, reason: READY_REASON.noCredentials },
})
/** A pairing answer as the pair route gives it; `expiresAt` relative to now (the page compares with Date.now()). */
const okAnswer = (validMs = F.validMs) => ({ ok: true, pairingId: F.pairingId, payload: F.payload, svg: F.svg, expiresAt: Date.now() + validMs, endpoints: [{ type: 'lan', address: '192.0.2.20:47321' }], dshName: F.dshName })
/** The phone entry as the host lists it once the exchange made it. */
const PHONE_ITEM = Object.freeze({ label: F.agentName, enabled: true, key: F.phoneKey })
const OTHER_ITEM = Object.freeze({ label: 'Laptop', enabled: true, key: 'fbtest-laptop' })
const pairing = (state, entryKey = null) => ({ id: F.pairingId, state, entryKey, expiresAt: Date.now() + F.validMs })

/** Opens the page; by default nothing phone-related is configured and no phone entry exists (a fresh install). */
const open = (t, sdk, { phone = WORLD.phone, list = [OTHER_ITEM], pairs = {}, ...rest } = {}) => openPlugin(t, sdk, { connector: withTokens(list), pairs, phone, ...rest })
/** The Pair phone button (the marked node, or the button inside it). */
function pairButton(v) {
  const marked = v.one(v.byAttr(PAGE.attr.pairPhone), 'Pair phone mark')
  return marked.tag === 'button' ? marked : v.one(v.find((n) => n.tag === 'button', marked), 'Pair phone button')
}
const dialogs = (v) => v.find((n) => n.props.role === WORLD.role.dialog).filter((n) => v.shown(n))
const dialog = (v) => v.one(dialogs(v), 'pair dialog')
const qrNodes = (v) => v.byAttr(PAGE.attr.phoneQr)
/** Presses Pair phone with the route answering `answer` (a value or a promise). */
async function pressPair(w, v, answer) {
  w.answers[WORLD.route.phonePair] = () => answer
  await v.press(pairButton(v))
}

export function registerPhonePageCases(sdk) {
  // ---- the button ----
  caseTest(sdk, ID.button, 'fresh install', 'nothing configured (empty phone settings, no phone entry) and a writable page: Pair phone is enabled', async (t) => {
    const { v } = await open(t, sdk)
    const button = pairButton(v)
    assert.notEqual(button.props.disabled, true)
    assert.equal((button.props['aria-label'] ?? v.text(button)).trim(), WORD.pairPhone)
  })
  caseTest(sdk, ID.button, 'old reasons', 'each M3 not-ready phone block (no URL, invalid URL, untrusted host, no credentials) leaves Pair phone enabled', async (t) => {
    for (const [reason, phone] of Object.entries(NOT_READY)) {
      const { v } = await open(t, sdk, { phone })
      assert.notEqual(pairButton(v).props.disabled, true, reason + ' disabled Pair phone')
    }
  })
  caseTest(sdk, ID.button, 'not writable', 'the settings are read-only: Pair phone is disabled', async (t) => {
    const { w, v } = await open(t, sdk)
    await w.setWritable(false)
    assert.equal(pairButton(v).props.disabled, true)
  })

  // ---- the dialog ----
  caseTest(sdk, ID.dialog, 'pending → shown → Close', 'one POST {} to the pair route; "Pair phone" dialog pending (Making a pairing code…), then the QR (the answer\'s SVG, marked with its pairing id), the DSH name and "Waiting for the phone…", only Close; Pair phone disabled meanwhile; Close drops it (no second POST, the QR gone, Pair phone enabled)', async (t) => {
    const { w, v } = await open(t, sdk)
    const later = deferred()
    await pressPair(w, v, later.promise)
    assert.deepEqual(w.posts(WORLD.route.phonePair), [{}])
    assert.ok(v.text(dialog(v)).includes(WORD.pairPhone), 'the dialog is not titled Pair phone')
    assert.ok(v.text(dialog(v)).includes(WORD.creatingPhone), 'no pending line: ' + v.text(dialog(v)))
    assert.equal(pairButton(v).props.disabled, true, 'Pair phone enabled while its request is pending')
    assert.equal(v.buttons(WORD.done, dialog(v)).length, 0)
    for (const closer of v.buttons(WORD.close, dialog(v))) await v.press(closer)
    assert.equal(dialogs(v).length, 1, 'the pending dialog closed')
    later.resolve(okAnswer())
    assert.ok(await w.until(() => qrNodes(v).length === 1), 'no QR shown')
    const qr = v.one(qrNodes(v), 'QR')
    assert.equal(qr.props[PAGE.attr.phoneQr], F.pairingId)
    assert.equal(qr.props.dangerouslySetInnerHTML?.__html, F.svg, 'the QR is not the answer\'s SVG')
    const text = v.text(dialog(v))
    for (const word of [F.dshName, WORD.waitingPhone]) assert.ok(text.includes(word), 'the dialog does not show ' + word + ': ' + text)
    assert.ok(!text.includes(WORD.expired), 'a fresh code shows expired')
    assert.deepEqual([v.buttons(WORD.done, dialog(v)).length, v.buttons(WORD.notYou, dialog(v)).length], [0, 0], 'Done or Remove before pairing')
    assert.equal(pairButton(v).props.disabled, true, 'Pair phone enabled while its dialog is open')
    await v.press(v.buttons(WORD.close, dialog(v))[0])
    assert.deepEqual(dialogs(v), [])
    assert.ok(!JSON.stringify(v.tree()).includes(F.svg), 'the QR is still in the page')
    assert.equal(w.posts(WORLD.route.phonePair).length, 1)
    assert.notEqual(pairButton(v).props.disabled, true, 'Pair phone stays disabled after Close')
  })
  caseTest(sdk, ID.dialog, 'refused', '{ok: false, code: operation-failed} → "No pairing code was made (operation-failed).", no QR', async (t) => {
    const { w, v } = await open(t, sdk)
    await pressPair(w, v, { ...WORLD.pairUnscripted })
    assert.ok(await w.until(() => v.text(dialog(v)).includes(WORD.phoneFailed(WORLD.pairUnscripted.code))), 'no refusal line: ' + v.text(dialog(v)))
    assert.deepEqual(qrNodes(v), [])
  })
  caseTest(sdk, ID.dialog, 'no endpoint', '{ok: false, code: no-endpoint} → its own message (reach this computer / choose another Connection), no QR', async (t) => {
    const { w, v } = await open(t, sdk)
    await pressPair(w, v, { ok: false, code: 'no-endpoint' })
    assert.ok(await w.until(() => v.text(dialog(v)).includes(WORD.noEndpoint)), 'no no-endpoint message: ' + v.text(dialog(v)))
    assert.deepEqual(qrNodes(v), [])
  })
  caseTest(sdk, ID.expiry, 'past expiresAt', 'the answer\'s expiresAt has passed and no entry was paired: "This code has expired"; no Done', async (t) => {
    const { w, v } = await open(t, sdk)
    await pressPair(w, v, okAnswer(-1))
    assert.ok(await w.until(() => dialogs(v).length === 1 && v.text(dialog(v)).includes(WORD.expired), F.pollMs), 'no expired line: ' + v.text(dialog(v)))
    assert.equal(v.buttons(WORD.done, dialog(v)).length, 0)
  })
  caseTest(sdk, ID.expiry, 'left the list unpaired', 'the code was listed waiting, then left state.phone.pairings without pairing: "This code has expired"', async (t) => {
    const { w, v } = await open(t, sdk)
    w.phone.pairings = [pairing('waiting')]
    await pressPair(w, v, okAnswer())
    assert.ok(await w.until(() => qrNodes(v).length === 1), 'no QR shown')
    await w.until(() => w.reads(WORLD.route.state) > 1, F.pollMs)
    w.phone.pairings = []
    assert.ok(await w.until(() => v.text(dialog(v)).includes(WORD.expired), F.pollMs), 'no expired line: ' + v.text(dialog(v)))
  })
  /** Opens the dialog with the QR shown, then the host reports the code paired with a new phone entry. */
  async function pairedDialog(t) {
    const opened = await open(t, sdk)
    const { w, v } = opened
    await pressPair(w, v, okAnswer())
    assert.ok(await w.until(() => qrNodes(v).length === 1), 'no QR shown')
    w.pairs[F.phoneKey] = { phone: true, id: F.agentId, name: F.agentName, connected: true }
    w.phone.pairings = [pairing('paired', F.phoneKey)]
    await w.serveAgain(WORLD.ns.connector, withTokens([OTHER_ITEM, PHONE_ITEM]))
    assert.ok(await w.until(() => v.text(dialog(v)).includes(WORD.paired(F.agentName)), F.pollMs), 'the dialog never showed Paired: ' + v.text(dialog(v)))
    return opened
  }
  caseTest(sdk, ID.dialog, 'paired → Done', 'state.phone.pairings lists the code paired with an entry that is paired: "Paired: <name>", Not you? Remove and Done; Done closes and writes nothing', async (t) => {
    const { w, v } = await pairedDialog(t)
    assert.equal(v.buttons(WORD.notYou, dialog(v)).length, 1)
    await v.press(v.button(WORD.done, dialog(v)))
    assert.deepEqual(dialogs(v), [])
    assert.deepEqual(w.writes(), [])
  })
  caseTest(sdk, ID.dialog, 'paired → Not you? Remove', 'Remove writes the token list once without the phone entry and closes', async (t) => {
    const { w, v } = await pairedDialog(t)
    await v.press(v.button(WORD.notYou, dialog(v)))
    assert.deepEqual(listWrites(w), [[OTHER_ITEM]])
    assert.ok(await w.until(() => dialogs(v).length === 0), 'the dialog stayed open')
  })
  caseTest(sdk, ID.dialog, 'paired → revoked', 'the paired phone entry is deleted while the dialog is open: the revoked line and only Close', async (t) => {
    const { w, v } = await pairedDialog(t)
    await w.serveAgain(WORLD.ns.connector, withTokens([OTHER_ITEM]))
    assert.ok(await w.until(() => v.text(dialog(v)).includes(WORD.revoked), F.pollMs), 'no revoked line: ' + v.text(dialog(v)))
    assert.deepEqual([v.buttons(WORD.done, dialog(v)).length, v.buttons(WORD.notYou, dialog(v)).length], [0, 0])
    assert.ok(v.buttons(WORD.close, dialog(v)).length > 0, 'no Close')
  })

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

  // ---- the Advanced tab's Phone card ----
  const phoneCard = async (t, { phone = READY, saved = {} } = {}) => {
    const { w, v } = await openPlugin(t, sdk, { tab: 'advanced', connector: { tokens: [], phone: saved }, phone })
    return { w, v, c: stagedCard(w, v, PAGE.card.phone, WORLD.ns.connector, (card, name) => v.field(name, card)) }
  }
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
  caseTest(sdk, ID.card, 'no relayUrl field', 'the card has no relay URL field (phone.tunnelHostname replaced phone.relayUrl)', async (t) => {
    const { v, c } = await phoneCard(t)
    assert.ok(!/relay url/i.test(v.text(c.card())), v.text(c.card()))
  })

  // ---- the Internet (Cloudflare tunnel) line (zero-config-pairing.md §6.3) ----
  const linkOpen = (relay) => ({ ...WORLD.phone.link, open: true, lan: { state: 'on', port: 47321, addresses: ['192.0.2.20'] }, mdns: 'on', relay })
  const RELAY_LINES = Object.freeze([
    ['on', 'auto', WORD.relayLine.on],
    ['starting', 'auto', WORD.relayLine.starting],
    ['failed', 'auto', WORD.relayLine.failed],
    ['on', 'internet', WORD.relayLine.on],
    ['unavailable', 'internet', WORD.relayLine.unavailable],
    ['unavailable', 'auto', null],
    ['off', 'lan', null],
    ['off', 'auto', null],
  ])
  for (const [relay, connection, line] of RELAY_LINES) {
    caseTest(sdk, ID.relay, relay + ' in ' + connection, `the link open, its relay ${relay}, Connection ${connection} → ${line === null ? 'no Internet line' : JSON.stringify(line)}`, async (t) => {
      const { v, c } = await phoneCard(t, { phone: { ...READY, connection, link: linkOpen(relay) } })
      const text = v.text(c.card())
      if (line === null) assert.ok(!text.includes(WORD.relayPrefix), 'an Internet line: ' + text)
      else assert.ok(text.includes(line), line + ' not in: ' + text)
    })
  }
  caseTest(sdk, ID.relay, 'link closed', 'the link closed (relay off): no Internet line', async (t) => {
    const { v, c } = await phoneCard(t, { phone: { ...READY, connection: 'internet' } })
    assert.ok(!v.text(c.card()).includes(WORD.relayPrefix), v.text(c.card()))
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

  // ---- Connection (zero-config-pairing.md §6.3) ----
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
  caseTest(sdk, ID.zh, 'words', 'in zh the button, the card\'s field labels and the tunnel line are not the English words', async (t) => {
    const { v } = await open(t, sdk, { lang: F.zh })
    const name = (pairButton(v).props['aria-label'] ?? v.text(pairButton(v))).trim()
    assert.ok(name !== '' && name !== WORD.pairPhone, 'Pair phone in zh: ' + name)
    await v.selectTab('advanced')
    const text = v.text(v.card(PAGE.card.phone))
    for (const word of [WORD.tunnelHostname, WORD.publicUrl, WORD.credentials, 'retrying', WORD.waitingPhone]) assert.ok(!text.includes(word), 'English in zh: ' + word)
  })
  caseTest(sdk, ID.zh, 'Internet line', 'in zh the Internet line (link open, relay on) is not the English words', async (t) => {
    const { v } = await open(t, sdk, { lang: F.zh, phone: { ...READY, link: { ...WORLD.phone.link, open: true, relay: 'on' } } })
    await v.selectTab('advanced')
    const text = v.text(v.card(PAGE.card.phone))
    for (const word of Object.values(WORD.relayLine)) assert.ok(!text.includes(word), 'English in zh: ' + word)
  })
}
