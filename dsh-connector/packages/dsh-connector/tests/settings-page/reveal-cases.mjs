/**
 * The token-first reveal panel on the Access tokens tab (docs/design/phone-pairing-ui; the lead's brief P1–P6 and P8,
 * 2026-12-11; ARCH §7.5 where the brief is silent). Black box, from the requirements only, on the real client.js in the
 * scripted page of ../support/settings-world.mjs with a manual clock (the page's 1 s state poll runs only when a case
 * advances it) and a scripted POST phone/qr (ARCH §7.2). Techniques:
 * - state transitions of the toolbar's one button (New token → Cancel → New token; → Create → Done → closed) and of the
 *   panel (not chosen → chosen → waiting → QR(h) → QR(h') / not ready / paired / revoked; Advanced → Phone → Back);
 * - equivalence partitions of the panel's content (en, zh), of the phone/qr answers (accepted, refused, unreadable) and
 *   of the outcomes (paired chosen or not; switched off or deleted, chosen or not);
 * - a decision table of the tunnel status line (state × reason → tag, bold why, fix · retrying), en and zh;
 * - boundary values of the poll (999 ms: not yet; 1000 ms: followed) and of the requests in flight (at most one).
 * The lead's review refinements (2026-12-11): Revoked only once the state route has listed the entry; the QR only while
 * the last state read succeeded; role=status on the line itself; a create answer without a string entryKey is a failed
 * create; an unreadable phone/qr answer says request-failed.
 * LIMIT: the world has no layout: "under the token text" is the tree order.
 */
import assert from 'node:assert/strict'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { set, stagedCard, unset } from '../support/staged.mjs'
import { TOKENS, listWrites, withTokens } from './fixtures.mjs'
import { openPlugin } from './page.mjs'
import { TUNNEL, assertStatusWords, phoneBlock, tunnel } from './tunnel-status.mjs'

const A = PAGE.attr
const S = TUNNEL.state
const H = TUNNEL.host
const LANGS = Object.freeze(['en', 'zh'])
const ID = Object.freeze({
  toolbar: 'SET-REVEAL-ST-01', content: 'SET-REVEAL-EP-01', copy: 'SET-REVEAL-DT-01', choose: 'SET-REVEAL-ST-02', refused: 'SET-REVEAL-DT-02',
  status: 'SET-REVEAL-DT-03', qr: 'SET-REVEAL-ST-03', poll: 'SET-REVEAL-BVA-01', inFlight: 'SET-REVEAL-BVA-02', outcome: 'SET-REVEAL-ST-04',
  advanced: 'SET-REVEAL-ST-05', leak: 'SET-REVEAL-EP-02', noPairing: 'SET-REVEAL-EP-03', indep: 'SET-REVEAL-INDEP-01',
})
/** Fixture: the new token's name, a cloudflared path typed padded, a saved one, the paired phone agent, a refusal. */
const F = Object.freeze({
  label: 'Pocket phone', program: '  /opt/o w/cloudflared ', saved: '/opt/fbtest/cloudflared', agent: Object.freeze({ id: 'fbtest-mobile-1', name: 'Fishball Mobile' }),
  serverError: 500, operationFailed: 'operation-failed', requestFailed: 'request-failed', unreadable: 'not json {', removedHint: 'Copy it now',
})
const KEY = WORLD.createdKey(1)
const VALUE = WORLD.createdValue(1)
const SVG_A = WORLD.qr.svg(H.a)
const SVG_B = WORLD.qr.svg(H.b)

const shown = (v, nodes) => nodes.filter((n) => v.shown(n))
const nameOf = (v, n) => String(n.props['aria-label'] ?? v.text(n)).trim()
const toggle = (v) => v.one(shown(v, v.byAttr(A.panelToggle)), 'the toolbar panel button')
const forms = (v) => shown(v, v.byAttr(A.newToken))
const panels = (v) => shown(v, v.byAttr(A.reveal))
const panel = (v) => v.one(panels(v), 'reveal panel')
const inPanel = (v, attr) => shown(v, v.byAttr(attr, undefined, panel(v)))
const choice = (v) => v.one(inPanel(v, A.tunnelChoice), 'the Tunnel choice')
const lines = (v) => inPanel(v, A.tunnel)
const line = (v) => v.one(lines(v), 'the tunnel status line')
/** Every QR element in the whole page, shown or not (none may linger). */
const qrs = (v) => v.byAttr(A.phoneQr)
const pressed = (n) => String(n.props['aria-pressed']) === 'true'
const inTree = (v, text) => JSON.stringify(v.tree()).includes(text)
const qrPosts = (w) => w.posts(WORLD.route.phoneQr)
const BODY = Object.freeze({ entryKey: KEY, value: VALUE })

/** Opens the Access tokens tab with the four fixture tokens, a phone block around `status` and the manual clock. */
async function open(t, sdk, { lang = LANGS[0], status = tunnel(S.starting), ...rest } = {}) {
  const { w, v } = await openPlugin(t, sdk, { connector: withTokens(TOKENS.list), pairs: TOKENS.pairs, lang, phone: phoneBlock(status), clock: true, ...rest })
  return { w, v, L: WORD.reveal[lang] }
}
/** New token → the name typed → Create: answers when the one reveal panel is shown. */
async function create(w, v, label = F.label) {
  await v.press(toggle(v))
  const input = v.one(shown(v, v.find((n) => n.tag === 'input', v.one(forms(v), 'the name form'))), 'the name input')
  await v.type(input, label)
  await v.submit(v.one(forms(v), 'the name form'))
  assert.ok(await w.until(() => panels(v).length === 1), 'no reveal panel after Create')
}
const setTunnel = (w, status) => { w.phone = phoneBlock(status) }
/** Advances the page's clock poll by poll until `predicate()` holds, at most `polls` polls (a harness wait). */
async function polls(w, predicate, count = 3) {
  for (let i = 0; i < count && !predicate(); i++) await w.tick(TUNNEL.pollMs)
  return predicate()
}
/** Create, choose the tunnel; with `ready`, the tunnel turns ready at host `ready` and its QR is drawn. */
async function chosen(w, v, ready) {
  await create(w, v)
  await v.press(choice(v))
  if (ready === undefined) return
  setTunnel(w, tunnel(S.ready, null, ready))
  assert.ok(await polls(w, () => qrs(v).length === 1), 'no QR for ' + ready)
}
/** The QR drawn for `hostname`: one element, an img named in `L`, holding that hostname's svg, after the value. */
function assertQr(v, L, hostname, svg) {
  const qr = v.one(qrs(v), 'QR')
  assert.equal(qr.props[A.phoneQr], hostname)
  assert.equal(qr.props.role, 'img')
  assert.equal(qr.props['aria-label'], L.qrLabel)
  assert.ok(JSON.stringify(qr).includes(svg), 'the QR does not hold the answer\'s svg')
  const order = v.find(() => true, panel(v))
  const value = v.one(inPanel(v, A.revealValue), 'value')
  assert.ok(order.indexOf(value) >= 0 && order.indexOf(value) < order.indexOf(qr), 'the QR is not under the token text')
  for (const word of [L.connected, L.hostnameCaption, hostname, L.waiting]) assert.ok(v.text(panel(v)).includes(word), 'no ' + JSON.stringify(word) + ' beside the QR')
}
/** The status line itself carries role=status (the lead, 2026-12-11: on the line, not on a wrapper). */
function assertStatusRegion(v) {
  assert.equal(line(v).props.role, WORLD.role.status, 'the status line is not role=status')
}

export function registerRevealCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, fn)

  // ---- P1: the toolbar's one button ----
  for (const lang of LANGS) {
    const L = WORD.reveal[lang]
    row(ID.toolbar, 'open, cancel ' + lang, `"${L.newToken}" → the name form, the button reads "${L.cancel}" → again: the form closes, "${L.newToken}"; nothing created or written`, async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      assert.equal(nameOf(v, toggle(v)), L.newToken)
      assert.deepEqual(forms(v), [], 'a name form while closed')
      await v.press(toggle(v))
      assert.equal(forms(v).length, 1, 'no name form')
      assert.equal(nameOf(v, toggle(v)), L.cancel)
      await v.press(toggle(v))
      assert.deepEqual([forms(v).length, panels(v).length, nameOf(v, toggle(v))], [0, 0, L.newToken])
      assert.deepEqual([w.posts(WORLD.route.create), w.writes()], [[], []])
    })
    row(ID.toolbar, 'Done ' + lang, `Create → the button reads "${L.done}"; the form has no Cancel or Done of its own → Done: the panel closes, no value in the page, the button reads "${L.newToken}"; no list write, the token stays switched on`, async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      await v.press(toggle(v))
      const own = v.find((n) => n.tag === 'button' && [L.cancel, L.done].includes(nameOf(v, n)), v.one(forms(v), 'the name form'))
      assert.deepEqual(own.map((n) => nameOf(v, n)), [], 'the name form has its own Cancel / Done')
      await v.type(v.one(v.find((n) => n.tag === 'input', forms(v)[0]), 'the name input'), F.label)
      await v.submit(forms(v)[0])
      assert.ok(await w.until(() => panels(v).length === 1), 'no reveal panel')
      assert.equal(nameOf(v, toggle(v)), L.done)
      await v.press(toggle(v))
      assert.deepEqual(panels(v), [])
      assert.equal(inTree(v, VALUE), false, 'the value is still in the page after Done')
      assert.equal(nameOf(v, toggle(v)), L.newToken)
      assert.deepEqual(w.writes(), [], 'Done wrote the settings')
      assert.deepEqual(w.tokens().find((i) => i.key === KEY), { label: F.label, enabled: true, key: KEY })
    })
  }
  row(ID.toolbar, 'Done with a QR', 'a QR shown → Done: no QR element, no svg and no value left in the page, no list write, the token stays switched on', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v, H.a)
    await v.press(toggle(v))
    assert.deepEqual([panels(v).length, qrs(v).length], [0, 0])
    assert.deepEqual([inTree(v, VALUE), inTree(v, SVG_A)], [false, false], 'the value or the QR is still in the page')
    assert.deepEqual(w.writes(), [])
    assert.equal(w.tokens().find((i) => i.key === KEY).enabled, true)
  })
  row(ID.noPairing, 'QR shown', 'with the tunnel chosen and its QR shown, the page has no Pair phone button or mark and no dialog', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v, H.a)
    assert.deepEqual(v.buttons(WORD.removedPhone.pairPhone), [])
    assert.deepEqual(v.byAttr(A.pairPhone), [])
    assert.deepEqual(v.find((n) => n.props.role === WORLD.role.dialog || n.props['data-primitive'] === 'Modal'), [])
  })

  // ---- P2: what Create shows ----
  for (const lang of LANGS) {
    const L = WORD.reveal[lang]
    row(ID.content, 'created ' + lang, 'Create → one panel keyed by the entry key: the label, the shown-once tag, the value, Copy, the phone zone with an unpressed Tunnel choice and Advanced → Phone; no phone/qr request, no status line, no QR, no warning paragraph', async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      await create(w, v)
      assert.deepEqual(w.posts(WORLD.route.create), [{ label: F.label }])
      assert.equal(panel(v).props[A.reveal], KEY)
      const text = v.text(panel(v))
      for (const word of [F.label, L.shownOnce, ...(L.tokenCaption ? [L.tokenCaption] : [])]) assert.ok(text.includes(word), 'no ' + JSON.stringify(word) + ' in ' + JSON.stringify(text))
      assert.equal(v.text(v.one(inPanel(v, A.revealValue), 'value')).trim(), VALUE)
      v.button(L.copy, panel(v))
      const zone = v.one(inPanel(v, A.phoneZone), 'phone zone')
      assert.ok(v.text(zone).includes(L.connectPhone))
      assert.equal(v.text(choice(v)).trim(), L.tunnel)
      assert.equal(String(choice(v).props['aria-pressed']), 'false')
      assert.notEqual(choice(v).props.disabled, true)
      v.button(L.advanced, zone)
      assert.deepEqual([qrPosts(w), lines(v).length, qrs(v).length], [[], 0, 0])
      assert.equal(text.includes(F.removedHint), false, 'the dropped warning paragraph is shown')
    })
  }
  for (const lang of LANGS) {
    const L = WORD.reveal[lang]
    row(ID.copy, 'copied ' + lang, `Copy → the clipboard holds the value; the button reads "${L.copied}"`, async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      await create(w, v)
      await v.press(v.button(L.copy, panel(v)))
      assert.deepEqual(w.clipboard, [VALUE])
      assert.equal(v.buttons(L.copied, panel(v)).length, 1, 'no ' + L.copied + ' button: ' + v.text(panel(v)))
    })
    row(ID.copy, 'refused ' + lang, `Copy with the clipboard refusing → "${L.copyFailed}", no "${L.copied}"; the value stays`, async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      await create(w, v)
      w.clipboardFails = true
      await v.press(v.button(L.copy, panel(v)))
      assert.ok(await w.until(() => v.text(panel(v)).includes(L.copyFailed)), 'no copy-failed line: ' + v.text(panel(v)))
      assert.deepEqual(v.buttons(L.copied, panel(v)), [])
      assert.equal(v.text(v.one(inPanel(v, A.revealValue), 'value')).trim(), VALUE)
    })
  }

  for (const [part, answer] of [['no entryKey', { ok: true, label: F.label, value: VALUE }], ['entryKey not a string', { ok: true, entryKey: 7, label: F.label, value: VALUE }]]) {
    row(ID.content, 'create answer: ' + part, 'a create answer without a string entryKey → "No token was created (<code>)." under the form; no reveal panel, the value nowhere in the page, the button not Done', async (t) => {
      const { w, v } = await open(t, sdk)
      w.answers[WORLD.route.create] = () => ({ ...answer })
      await v.press(toggle(v))
      await v.type(v.one(v.find((n) => n.tag === 'input', v.one(forms(v), 'the name form')), 'the name input'), F.label)
      await v.submit(forms(v)[0])
      const [head, tail] = WORD.createFailed('\u0000').split('\u0000')
      assert.ok(await w.until(() => v.alerts().some((a) => a.startsWith(head) && a.endsWith(tail))), 'no refusal line: ' + JSON.stringify(v.alerts()))
      assert.deepEqual(panels(v), [])
      assert.equal(inTree(v, VALUE), false, 'the value is in the page')
      assert.notEqual(nameOf(v, toggle(v)), WORD.reveal.en.done)
    })
  }

  // ---- P3: choosing the tunnel ----
  for (const lang of LANGS) {
    const L = WORD.reveal[lang]
    row(ID.choose, 'chosen ' + lang, `Tunnel → one POST phone/qr of exactly {entryKey, value} as JSON → "${L.tunnelChosen}", aria-pressed, disabled`, async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      await create(w, v)
      await v.press(choice(v))
      assert.deepEqual(qrPosts(w), [{ ...BODY }])
      assert.deepEqual(Object.keys(qrPosts(w)[0]).sort(), ['entryKey', 'value'])
      assert.ok(await w.until(() => pressed(choice(v))), 'the choice is not pressed')
      assert.equal(v.text(choice(v)).trim(), L.tunnelChosen)
      assert.equal(choice(v).props.disabled, true)
    })
  }
  for (const [part, answer, code] of [
    ['not-exposable', () => ({ ok: false, code: WORLD.qr.notExposable }), WORLD.qr.notExposable],
    ['operation-failed', () => ({ ok: false, code: F.operationFailed }), F.operationFailed],
    ['unreadable', () => new Response(F.unreadable, { status: WORLD.http.ok }), F.requestFailed],
  ]) {
    for (const lang of LANGS) {
      const L = WORD.reveal[lang]
      row(ID.refused, part + ' ' + lang, `a refused or unreadable phone/qr answer (${part}) → "${L.notOffered(code)}"; the choice stays unpressed and enabled; no QR`, async (t) => {
        const { w, v } = await open(t, sdk, { lang })
        await create(w, v)
        w.answers[WORLD.route.phoneQr] = answer
        await v.press(choice(v))
        const [head, tail] = L.notOffered('\u0000').split('\u0000')
        const said = () => { const text = v.text(panel(v)); const at = text.indexOf(head); return at >= 0 && text.indexOf(tail, at + head.length) > at }
        assert.ok(await w.until(said), 'no refusal line: ' + v.text(panel(v)))
        assert.ok(v.text(panel(v)).includes(L.notOffered(code)), 'not ' + JSON.stringify(L.notOffered(code)) + ': ' + v.text(panel(v)))
        assert.equal(pressed(choice(v)), false)
        assert.notEqual(choice(v).props.disabled, true)
        assert.equal(v.text(choice(v)).trim(), L.tunnel)
        await w.tick(TUNNEL.pollMs)
        assert.deepEqual(qrs(v), [])
      })
    }
  }

  // ---- P4: the status line, a decision table (state × reason), en and zh ----
  const table = [
    [S.starting, null], [S.off, null],
    ...TUNNEL.reasons.map((reason) => [S.failed, reason]),
    [S.restarting, TUNNEL.exited], [S.starting, 'cloudflared-missing'], [S.restarting, 'no-hostname'],
  ]
  for (const lang of LANGS) {
    for (const [state, reason] of table) {
      row(ID.status, `${state}/${reason ?? 'none'} ${lang}`, `tunnel ${state}, reason ${reason} → the line marked ${state} / ${reason ?? "''"} with its tag${reason ? ', the reason in bold and "<fix> · retrying"' : ''}; in a role=status region; no QR`, async (t) => {
        const status = tunnel(state, reason)
        const { w, v } = await open(t, sdk, { lang, status })
        await chosen(w, v)
        assert.ok(await polls(w, () => lines(v).length === 1 && line(v).props[A.tunnel] === state), 'no line marked ' + state)
        assert.equal(line(v).props[A.tunnelReason], reason ?? '')
        assertStatusWords(v, line(v), lang, status, 'line')
        assertStatusRegion(v)
        assert.deepEqual(qrs(v), [])
      })
    }
  }

  // ---- P4: ready, the QR, and leaving ready ----
  for (const lang of LANGS) {
    const L = WORD.reveal[lang]
    row(ID.qr, 'ready ' + lang, 'chosen while starting → ready at host A → phone/qr posted again with the same body → the QR for A under the value, with Tunnel connected, the hostname caption, A and Waiting for the phone to scan', async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      await chosen(w, v)
      assertStatusWords(v, line(v), lang, tunnel(S.starting), 'before ready')
      setTunnel(w, tunnel(S.ready, null, H.a))
      assert.ok(await polls(w, () => qrs(v).length === 1), 'no QR')
      assert.deepEqual(qrPosts(w), [{ ...BODY }, { ...BODY }])
      assertQr(v, L, H.a, SVG_A)
    })
  }
  row(ID.qr, 'ready at choice', 'the tunnel already ready when Tunnel is chosen → the QR for A is drawn; every phone/qr body is {entryKey, value}', async (t) => {
    const { w, v } = await open(t, sdk, { status: tunnel(S.ready, null, H.a) })
    await create(w, v)
    await v.press(choice(v))
    assert.ok(await polls(w, () => qrs(v).length === 1), 'no QR')
    assertQr(v, WORD.reveal.en, H.a, SVG_A)
    assert.ok(qrPosts(w).length >= 1)
    assert.deepEqual(qrPosts(w).filter((b) => JSON.stringify(b) !== JSON.stringify(BODY)), [])
  })
  for (const status of [tunnel(S.failed, 'no-hostname'), tunnel(S.restarting, TUNNEL.exited), tunnel(S.starting), tunnel(S.off)]) {
    row(ID.qr, 'ready → ' + status.state, `QR for A shown → the tunnel ${status.state} → one poll later no QR (no svg left) and the line marked ${status.state} again`, async (t) => {
      const { w, v } = await open(t, sdk)
      await chosen(w, v, H.a)
      setTunnel(w, status)
      await w.tick(TUNNEL.pollMs)
      assert.deepEqual(qrs(v), [], 'a stale QR')
      assert.equal(inTree(v, SVG_A), false, 'the old svg is still in the page')
      assert.equal(line(v).props[A.tunnel], status.state)
      assertStatusWords(v, line(v), LANGS[0], status, 'after ready')
    })
  }
  row(ID.qr, 'new hostname', 'QR for A shown → ready at host B → the QR for A goes, phone/qr is posted again, the QR for B is shown', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v, H.a)
    const before = qrPosts(w).length
    setTunnel(w, tunnel(S.ready, null, H.b))
    assert.ok(await polls(w, () => qrs(v).length === 1 && qrs(v)[0].props[A.phoneQr] === H.b), 'no QR for B')
    assert.ok(qrPosts(w).length > before, 'phone/qr was not posted again')
    assert.deepEqual(qrPosts(w).slice(before), qrPosts(w).slice(before).map(() => ({ ...BODY })))
    assert.equal(inTree(v, SVG_A), false, 'the QR for A is still in the page')
    assertQr(v, WORD.reveal.en, H.b, SVG_B)
  })
  row(ID.qr, 'ready again', 'QR for A → failed → ready at A again → the QR for A is drawn again (one poll later), the value unchanged', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v, H.a)
    setTunnel(w, tunnel(S.failed, 'no-hostname'))
    await w.tick(TUNNEL.pollMs)
    assert.deepEqual(qrs(v), [])
    setTunnel(w, tunnel(S.ready, null, H.a))
    assert.ok(await polls(w, () => qrs(v).length === 1), 'no QR after recovering')
    assertQr(v, WORD.reveal.en, H.a, SVG_A)
  })

  // ---- the poll (BVA) and the requests in flight ----
  row(ID.poll, '999 / 1000 ms', 'chosen, starting → the tunnel fails: 999 ms later the line still says starting; at 1000 ms it is marked failed', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v)
    assert.equal(line(v).props[A.tunnel], S.starting)
    setTunnel(w, tunnel(S.failed, 'cloudflared-missing'))
    await w.tick(TUNNEL.pollMs - 1)
    assert.equal(line(v).props[A.tunnel], S.starting, 'followed before a second passed')
    await w.tick(1)
    assert.equal(line(v).props[A.tunnel], S.failed, 'not followed after one second')
  })
  row(ID.inFlight, 'one request', 'ready while the second phone/qr is unanswered: four more polls send no other request, the panel says Starting and shows no QR; once answered, the QR', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v)
    let release
    const gate = new Promise((resolve) => { release = resolve })
    w.answers[WORLD.route.phoneQr] = (body) => gate.then(() => w.answerOf(WORLD.route.phoneQr, body))
    setTunnel(w, tunnel(S.ready, null, H.a))
    assert.ok(await polls(w, () => qrPosts(w).length === 2), 'no second phone/qr request')
    for (let i = 0; i < 4; i++) await w.tick(TUNNEL.pollMs)
    assert.equal(qrPosts(w).length, 2, 'more than one request in flight')
    assert.deepEqual(qrs(v), [])
    assert.ok(v.text(panel(v)).includes(WORD.reveal.en.starting), 'not Starting while waiting: ' + v.text(panel(v)))
    release()
    assert.ok(await polls(w, () => qrs(v).length === 1), 'no QR after the answer')
    assertQr(v, WORD.reveal.en, H.a, SVG_A)
  })

  row(ID.qr, 'state read fails', 'QR for A shown → a state read fails → no QR (no svg left) → the reads succeed again, still ready at A → the QR for A again', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v, H.a)
    w.answers[WORLD.route.state] = () => new Response('', { status: F.serverError })
    await w.tick(TUNNEL.pollMs)
    assert.deepEqual(qrs(v), [], 'a QR after a failed state read')
    assert.equal(inTree(v, SVG_A), false)
    delete w.answers[WORLD.route.state]
    assert.ok(await polls(w, () => qrs(v).length === 1), 'no QR once the state reads again')
    assertQr(v, WORD.reveal.en, H.a, SVG_A)
  })

  // ---- P5: outcomes ----
  const pairPhone = (w) => { w.pairs[KEY] = { ...w.pairs[KEY], ...F.agent, phone: true } }
  for (const lang of LANGS) {
    const L = WORD.reveal[lang]
    row(ID.outcome, 'paired, QR shown ' + lang, `QR shown → the entry paired as ${F.agent.name} → "${L.paired}", the name and "${L.notYou}" replace the value, the phone zone and the QR → ${L.notYou}: one list write without the entry`, async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      await chosen(w, v, H.a)
      pairPhone(w)
      assert.ok(await polls(w, () => v.text(panel(v)).includes(L.paired)), 'not paired: ' + v.text(panel(v)))
      assert.ok(v.text(panel(v)).includes(F.agent.name))
      assert.deepEqual([inPanel(v, A.revealValue).length, inPanel(v, A.phoneZone).length, qrs(v).length], [0, 0, 0])
      assert.deepEqual([inTree(v, VALUE), inTree(v, SVG_A)], [false, false])
      await v.press(v.button(L.notYou, panel(v)))
      assert.deepEqual(listWrites(w), [[...TOKENS.list]])
    })
  }
  row(ID.outcome, 'paired, waiting', 'chosen, the tunnel still starting → the entry paired → Paired with the agent\'s name, no value, no status line', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v)
    pairPhone(w)
    assert.ok(await polls(w, () => v.text(panel(v)).includes(WORD.reveal.en.paired)), 'not paired: ' + v.text(panel(v)))
    assert.ok(v.text(panel(v)).includes(F.agent.name))
    assert.deepEqual([inPanel(v, A.revealValue).length, inPanel(v, A.phoneZone).length, lines(v).length], [0, 0, 0])
    v.button(WORD.reveal.en.notYou, panel(v))
  })
  row(ID.outcome, 'paired, not chosen', 'the tunnel never chosen in this panel → the entry paired → no Paired line and no Not you? Delete in the panel', async (t) => {
    const { w, v } = await open(t, sdk)
    await create(w, v)
    w.pairs[KEY] = { ...F.agent }
    for (let i = 0; i < 3; i++) await w.tick(TUNNEL.pollMs)
    assert.ok(w.reads(WORLD.route.state) > 1, 'harness: the state route was not polled')
    assert.equal(v.text(panel(v)).includes(WORD.reveal.en.paired), false, 'Paired shown without the tunnel chosen')
    assert.deepEqual(v.buttons(WORD.reveal.en.notYou), [])
  })
  const others = TOKENS.list.map((i) => ({ ...i }))
  const created = { label: F.label, enabled: true, key: KEY }
  for (const [how, list] of [['switched off', [...others, { ...created, enabled: false }]], ['deleted', others]]) {
    for (const [stage, ready] of [['not chosen', null], ['chosen, waiting', undefined], ['QR shown', H.a]]) {
      row(ID.outcome, `${how}, ${stage}`, `${stage} → the entry ${how} → one poll later: Revoked with the label; no value, no QR`, async (t) => {
        const { w, v } = await open(t, sdk)
        if (ready === null) await create(w, v)
        else await chosen(w, v, ready)
        await w.replaceTokens(list)
        await w.tick(TUNNEL.pollMs)
        const text = v.text(panel(v))
        assert.ok(text.includes(WORD.reveal.en.revoked) && text.includes(F.label), 'not revoked: ' + text)
        assert.deepEqual([inPanel(v, A.revealValue).length, qrs(v).length], [0, 0])
        assert.deepEqual([inTree(v, VALUE), inTree(v, SVG_A)], [false, false])
      })
    }
  }
  row(ID.outcome, 'not listed yet', 'right after Create the state route does not list the entry yet (two polls) → the value, not Revoked → listed → the value → deleted → Revoked', async (t) => {
    const { w, v } = await open(t, sdk)
    let listed = false
    w.answers[WORLD.route.state] = () => {
      const answer = w.answerOf(WORLD.route.state)
      return listed ? answer : { ...answer, entries: answer.entries.filter((e) => e.key !== KEY) }
    }
    await chosen(w, v)
    const showsValue = (when) => {
      assert.equal(v.text(panel(v)).includes(WORD.reveal.en.revoked), false, when + ': Revoked')
      assert.equal(v.text(v.one(inPanel(v, A.revealValue), 'value')).trim(), VALUE, when + ': no value')
    }
    for (let i = 0; i < 2; i++) await w.tick(TUNNEL.pollMs)
    showsValue('not listed')
    listed = true
    await w.tick(TUNNEL.pollMs)
    showsValue('listed')
    await w.replaceTokens(others)
    await w.tick(TUNNEL.pollMs)
    assert.ok(v.text(panel(v)).includes(WORD.reveal.en.revoked), 'not revoked: ' + v.text(panel(v)))
    assert.equal(inTree(v, VALUE), false)
  })
  row(ID.outcome, 'switched off zh', 'zh: chosen → the entry switched off → 已撤销 with the label', async (t) => {
    const { w, v } = await open(t, sdk, { lang: 'zh' })
    await chosen(w, v)
    await w.replaceTokens([...others, { ...created, enabled: false }])
    await w.tick(TUNNEL.pollMs)
    assert.ok(v.text(panel(v)).includes(WORD.reveal.zh.revoked), v.text(panel(v)))
    assert.equal(inTree(v, VALUE), false)
  })
  // Independent rows (stage 5 testing, 2026-12-11; ARCH §7.5 "from any state → revoked", "shown(h)").
  row(ID.indep, 'paired, then switched off', 'QR shown → the entry paired (Paired, Not you? Delete) → then switched off elsewhere → one poll later: Revoked with the label replaces Paired; no Not you? Delete, no value, no QR', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v, H.a)
    pairPhone(w)
    assert.ok(await polls(w, () => v.text(panel(v)).includes(WORD.reveal.en.paired)), 'harness: not paired: ' + v.text(panel(v)))
    await w.replaceTokens([...others, { ...created, enabled: false }])
    await w.tick(TUNNEL.pollMs)
    const text = v.text(panel(v))
    assert.ok(text.includes(WORD.reveal.en.revoked) && text.includes(F.label), 'not revoked: ' + text)
    assert.equal(text.includes(WORD.reveal.en.paired), false, 'Paired still shown for a switched-off entry')
    assert.deepEqual(v.buttons(WORD.reveal.en.notYou), [])
    assert.deepEqual([inTree(v, VALUE), qrs(v).length], [false, 0])
  })
  row(ID.indep, 'a QR answer for another hostname', 'chosen; the state says ready at A while phone/qr answers a QR for B (the tunnel moved between the two reads) → no QR while the state says A; the state reaches B → the QR for B', async (t) => {
    const { w, v } = await open(t, sdk)
    await chosen(w, v)
    w.answers[WORLD.route.phoneQr] = (body) => ({ ...w.answerOf(WORLD.route.phoneQr, body), svg: SVG_B, hostname: H.b, mcpUrl: WORLD.qr.mcpUrl(H.b) })
    w.phone = phoneBlock(tunnel(S.ready, null, H.a))
    for (let i = 0; i < 3; i++) await w.tick(TUNNEL.pollMs)
    assert.ok(qrPosts(w).length >= 2, 'harness: phone/qr was not asked again once ready')
    assert.deepEqual(qrs(v), [], 'a QR drawn for a hostname the state does not show')
    assert.equal(inTree(v, SVG_B), false)
    setTunnel(w, tunnel(S.ready, null, H.b))
    assert.ok(await polls(w, () => qrs(v).length === 1), 'no QR once the state reaches B')
    assertQr(v, WORD.reveal.en, H.b, SVG_B)
  })

  // ---- P6: Advanced → Phone in the panel ----
  const phoneCard = (w, v) => stagedCard(w, v, PAGE.card.phone, WORLD.ns.connector, (card, name) => v.field(name, card))
  for (const lang of LANGS) {
    const L = WORD.reveal[lang]
    row(ID.advanced, 'open, save, back ' + lang, `"${L.advanced}" → the Phone card in the panel, the button reads "${L.back}", Tunnel disabled → a padded path saved: one write of phone.cloudflared trimmed → ${L.back}: no card, the choice enabled, the value kept`, async (t) => {
      const { w, v } = await open(t, sdk, { lang })
      await create(w, v)
      await v.press(v.button(L.advanced, panel(v)))
      const c = phoneCard(w, v)
      assert.equal(v.find((n) => n === c.card(), panel(v)).length, 1, 'the Phone card is not in the panel')
      v.button(L.back, panel(v))
      assert.deepEqual(v.buttons(L.advanced, panel(v)), [])
      assert.equal(choice(v).props.disabled, true, 'Tunnel is enabled while Advanced is shown')
      await c.type(WORD.cloudflared, F.program)
      await c.save()
      assert.deepEqual(c.writes(), [[set(PAGE.path.cloudflared, F.program.trim())]])
      await v.press(v.button(L.back, panel(v)))
      assert.deepEqual(v.byAttr(WORLD.mark.card, PAGE.card.phone, panel(v)), [])
      v.button(L.advanced, panel(v))
      assert.notEqual(choice(v).props.disabled, true)
      assert.equal(v.text(v.one(inPanel(v, A.revealValue), 'value')).trim(), VALUE)
    })
  }
  row(ID.advanced, 'blank unsets', 'a saved cloudflared cleared in the panel\'s Phone card → Save unsets phone.cloudflared only', async (t) => {
    const { w, v } = await open(t, sdk, { connector: withTokens(TOKENS.list, { phone: { cloudflared: F.saved } }) })
    await create(w, v)
    await v.press(v.button(WORD.reveal.en.advanced, panel(v)))
    const c = phoneCard(w, v)
    assert.equal(c.input(WORD.cloudflared).props.value, F.saved)
    await c.type(WORD.cloudflared, '   ')
    await c.save()
    assert.deepEqual(c.writes(), [[unset(PAGE.path.cloudflared)]])
  })
  row(ID.advanced, 'chosen survives', 'chosen, the tunnel failed (cloudflared-missing) → Advanced → Phone: the card replaces the status, the choice still pressed → Back: the failed line again, the value and the pressed choice kept', async (t) => {
    const { w, v } = await open(t, sdk, { status: tunnel(S.failed, 'cloudflared-missing') })
    await chosen(w, v)
    assert.ok(await polls(w, () => lines(v).length === 1 && line(v).props[A.tunnel] === S.failed), 'no failed line')
    await v.press(v.button(WORD.reveal.en.advanced, panel(v)))
    phoneCard(w, v).card()
    assert.equal(pressed(choice(v)), true)
    assert.equal(choice(v).props.disabled, true)
    await v.press(v.button(WORD.reveal.en.back, panel(v)))
    assert.deepEqual(v.byAttr(WORLD.mark.card, PAGE.card.phone, panel(v)), [])
    assert.equal(line(v).props[A.tunnel], S.failed)
    assert.equal(pressed(choice(v)), true)
    assert.equal(v.text(v.one(inPanel(v, A.revealValue), 'value')).trim(), VALUE)
    assert.deepEqual(qrPosts(w), [{ ...BODY }])
  })

  // ---- P8: where the value goes ----
  row(ID.leak, 'whole flow', 'create → Copy → Tunnel → QR(A) → QR(B) → Done: the value is only in the create answer, the phone/qr bodies and the clipboard; never in a settings write, the settings, a request URL or header, another request body, the console, storage or the location', async (t) => {
    const { w, v } = await open(t, sdk)
    await create(w, v)
    await v.press(v.button(WORD.reveal.en.copy, panel(v)))
    await v.press(choice(v))
    setTunnel(w, tunnel(S.ready, null, H.a))
    assert.ok(await polls(w, () => qrs(v).length === 1), 'no QR for A')
    setTunnel(w, tunnel(S.ready, null, H.b))
    assert.ok(await polls(w, () => qrs(v)[0]?.props[A.phoneQr] === H.b), 'no QR for B')
    await v.press(toggle(v))
    assert.ok(qrPosts(w).length >= 2)
    assert.deepEqual(qrPosts(w).filter((b) => JSON.stringify(b) !== JSON.stringify(BODY)), [])
    const elsewhere = {
      writes: w.mutations, settings: w.form().value, urls: w.fetches.map((f) => f.href), headers: w.fetches.map((f) => f.headers),
      otherBodies: w.fetches.filter((f) => f.path !== WORLD.route.phoneQr).map((f) => f.body), console: w.console, storage: w.storage, location: w.location(), page: v.tree(),
    }
    assert.deepEqual(Object.keys(elsewhere).filter((where) => JSON.stringify(elsewhere[where]).includes(VALUE)), [])
  })
}

