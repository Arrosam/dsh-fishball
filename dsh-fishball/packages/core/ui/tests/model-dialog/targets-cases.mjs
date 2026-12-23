/**
 * MULTI-3 black-box rows: the per-target frame `targetsView`, the sidebar target list that replaces
 * DSH's workspace browser on Fishball's page, the ask card's source / handle / voided state, and the
 * absence of the withdrawn chat-top card and pairing dock card. Requirements A–E and the lead's
 * follow-up (2026-11-18); ../support/b-targets.mjs names every source. README.md beside this file
 * lists every row with its technique.
 *
 * Levels: unit (the pure frame, bound to the current DSH), component (fishball-ui's real client alone
 * in the scripted DSH page, ../support/b-sidebar.mjs `sidebarPage`, frames from the real `targetsView`;
 * what core would serve is scripted: the page connection's frames and the target routes' answers).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ASK as ASK_CARD, askCard, askFrame, inRound, removedPermissionCard } from '../support/ask-card.mjs'
import { HEALTH_HOOK } from '../support/page-stream.mjs'
import { CHOICE, STATE as PAIR_STATE, coreView } from '../support/pairing.mjs'
import { isRow, sidebarPage } from '../support/b-sidebar.mjs'
import { ANSWERS, ASK_SOURCE, DOCK_GONE, FIXTURE, FRAME, KNOWN_LINE, SEAM_STATUS, SEAM_TARGETS, SIDEBAR, answerOf, plain, snapshotOf, targetView, viewModule } from '../support/b-targets.mjs'
import { browserZone } from '../support/page-stream.mjs'
import { SEAM_BRAND } from '../support/seam.mjs'
import { BOARD } from '../main-appearance/constants.mjs'

const [EN, ZH] = FRAME.langs
const show = (v) => JSON.stringify(v)
const ST = SEAM_TARGETS.state
const STATES = Object.freeze(Object.values(ST))
const zone = FIXTURE.zones[0]
const lineOf = (view, kind) => view.lines.filter((l) => l.kind === kind)
const LEGACY_GUARD = Object.freeze({
  report: Object.freeze({ status: 'guards-overridden', overridden: Object.freeze(['manager-tools']) }),
  hook: 'data-fishball-targets-notice',
})
const enabled = (n) => n.props.disabled !== true && n.props['aria-disabled'] !== true && n.props['aria-disabled'] !== 'true'
/** One target's frame from the real view, in `lang`. */
const oneFrame = async (overrides, lang = EN) => (await viewModule()).targetsView(snapshotOf([targetView(0, overrides)]), lang, zone)

export function registerTargetsCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  // ====================================================================== targetsView: the frame (unit)
  t('TGT-VIEW-EP-01', 'shape', `the frame has exactly ${FRAME.keys.join(', ')}; each target exactly ${FRAME.targetKeys.join(', ')}`, async () => {
    const { targetsView } = await viewModule()
    const v = plain(targetsView(snapshotOf([targetView(0), targetView(1)]), EN, zone))
    assert.deepEqual(Object.keys(v).sort(), [...FRAME.keys].sort())
    assert.equal(v.on, true)
    assert.ok(Array.isArray(v.notices) && Array.isArray(v.targets))
    assert.equal(v.targets.length, 2)
    for (const target of v.targets) assert.deepEqual(Object.keys(target).sort(), [...FRAME.targetKeys].sort())
  })
  t('TGT-VIEW-EP-01', 'order and identity', 'targets keep the snapshot order; targetId, kind and url are the TargetView\'s', async () => {
    const { targetsView } = await viewModule()
    const list = [targetView(0), targetView(1, { kind: SEAM_TARGETS.kind.parent }), targetView(2)]
    const v = targetsView(snapshotOf(list), EN, zone)
    assert.deepEqual(v.targets.map((x) => [x.targetId, x.kind, x.url]), list.map((x) => [x.targetId, x.kind, x.url]))
  })
  t('TGT-VIEW-EP-03', 'brand', 'core\'s snapshot brand (absent, fishball, deepseek) never reaches the frame, core on or off: the same keys and the same frame', async () => {
    const { targetsView } = await viewModule()
    for (const fishball of [SEAM_STATUS.fishball.on, SEAM_STATUS.fishball.off]) {
      const frame = (brand) => plain(targetsView(snapshotOf([targetView(0)], { brand, fishball }), EN, zone))
      const without = frame(undefined)
      // An off core's frame says so for the board too; this snapshot, without the board's word, is an older core's.
      assert.deepEqual(Object.keys(without).sort(), [...FRAME.keys, ...(fishball === SEAM_STATUS.fishball.off ? [BOARD.field] : [])].sort(), fishball)
      for (const style of Object.values(SEAM_BRAND.style)) assert.deepEqual(frame({ style }), without, fishball + ', ' + style)
    }
  })
  t('TGT-VIEW-DT-01', 'off and absent', 'an off core cannot expose even a supplied target; an absent snapshot also projects off', async () => {
    const { targetsView } = await viewModule()
    const off = snapshotOf([targetView(0)], { fishball: SEAM_STATUS.fishball.off })
    const summary = (snapshot) => {
      const { on, notices, targets, empty } = targetsView(snapshot, EN, zone)
      return plain({ on, kinds: notices.map((n) => n.kind), targets, empty })
    }
    const expected = { on: false, kinds: [FRAME.notice.off], targets: [], empty: null }
    assert.deepEqual(summary(off), expected)
    assert.deepEqual(summary(undefined), expected)
  })
  t('TGT-VIEW-DT-02', 'incomplete and complete', 'only an incomplete plugin set adds a notice, including the missing member', async () => {
    const { targetsView } = await viewModule()
    const missingName = 'fbtest-member'
    const notices = (set) => targetsView(snapshotOf([targetView(0)], { set }), EN, zone).notices
    const [notice, ...rest] = notices({ status: SEAM_STATUS.set.incomplete, missing: [{ name: missingName, reason: SEAM_STATUS.reason.failed, code: null }] })
    assert.equal(notice.kind, FRAME.notice.set)
    assert.ok(notice.text.includes(missingName))
    assert.deepEqual(rest, [])
    assert.deepEqual(plain(notices({ status: SEAM_STATUS.set.ok, missing: [] })), [])
  })
  t('TGT-VIEW-BVA-01', 'empty and uncapped', 'an empty list has localized guidance; a large list is not truncated', async () => {
    const { targetsView } = await viewModule()
    const draw = (targets, lang = EN) => targetsView(snapshotOf(targets), lang, zone)
    const empty = draw([])
    assert.deepEqual(plain(empty.targets), [])
    assert.ok(empty.empty.startsWith(FRAME.emptyStart.en))
    const zh = draw([], ZH).empty
    assert.ok(zh && zh !== empty.empty)
    const many = draw(Array.from({ length: FIXTURE.many }, (_x, i) => targetView(i)))
    assert.equal(many.targets.length, FIXTURE.many)
    assert.equal(many.empty, null)
  })
  t('TGT-VIEW-EP-02', 'state and badges', 'a mixed frame separates the four states in both locales and maps an unknown state to failed', async () => {
    const { targetsView } = await viewModule()
    const snapshot = snapshotOf([...STATES, FIXTURE.unknownState].map((state, i) => targetView(i, { state })))
    const [en, zh] = FRAME.langs.map((lang) => targetsView(snapshot, lang, zone).targets)
    for (const rows of [en, zh]) {
      assert.deepEqual(plain(rows.map((v) => v.state)), [...STATES, ST.failed])
      assert.equal(new Set(rows.slice(0, STATES.length).map((v) => v.badge)).size, STATES.length)
      assert.equal(rows.at(-1).badge, rows[STATES.indexOf(ST.failed)].badge)
    }
    assert.ok(STATES.every((_state, i) => en[i].badge && zh[i].badge && en[i].badge !== zh[i].badge))
  })
  t('TGT-VIEW-DT-03', 'name and address', 'names stay verbatim; lacking a name, an address rather than the connection state chooses the placeholder', async () => {
    const { targetsView } = await viewModule()
    const rows = [
      targetView(0, { state: ST.notSet, name: null, url: FIXTURE.url(0) }),
      targetView(1, { state: ST.notSet, name: null, url: '' }),
      targetView(2, { state: ST.connected, name: '', url: FIXTURE.url(0) }),
      targetView(3, { state: ST.failed, name: null }),
      targetView(4, { name: FIXTURE.names.markup }),
    ]
    delete rows[3].url
    for (const lang of FRAME.langs) {
      const { targets } = targetsView(snapshotOf(rows), lang, zone)
      const { unnamed, unset } = FRAME.placeholder
      assert.deepEqual(plain(targets.map(({ name, placeholder }) => [name, placeholder])), [
        [null, unnamed[lang]], [null, unset[lang]], [null, unnamed[lang]], [null, unset[lang]], [FIXTURE.names.markup, null],
      ])
    }
  })
  t('TGT-VIEW-EP-03', 'details', 'detail lines have why, tools and identity in order; the address stays in its own field', async () => {
    const v = (await oneFrame({})).targets[0]
    assert.equal(v.url, FIXTURE.url(0))
    assert.deepEqual(v.lines.map((l) => l.kind), [...FRAME.lineOrder])
    for (const { text } of v.lines) assert.ok(text && !text.includes(v.url), show(v.lines))
  })
  t('TGT-VIEW-EP-04', 'translated reasons', 'known reasons draw meaningful and different copy in both locales', async () => {
    const { targetsView } = await viewModule()
    const snapshot = snapshotOf(KNOWN_LINE.map((kind, i) => targetView(i, { line: { kind, code: null } })))
    const [en, zh] = FRAME.langs.map((lang) => targetsView(snapshot, lang, zone).targets.map((v) => lineOf(v, 'why')[0]?.text))
    for (const [i, kind] of KNOWN_LINE.entries()) {
      assert.ok(en[i]?.trim() && zh[i]?.trim(), kind)
      assert.notEqual(en[i].trim(), kind)
      assert.notEqual(zh[i].trim(), kind)
      assert.notEqual(en[i], zh[i], kind)
    }
  })
  t('TGT-VIEW-EP-04', 'unknown reason and code', 'an unknown reason is shown verbatim and a supplied code accompanies either known or unknown copy', async () => {
    const { targetsView } = await viewModule()
    const reasons = [
      { kind: SEAM_STATUS.link.unreachable, code: FIXTURE.code },
      { kind: FIXTURE.unknownLine, code: FIXTURE.code },
      { kind: FIXTURE.unknownLine, code: null },
    ]
    const snapshot = snapshotOf(reasons.map((line, i) => targetView(i, { line })))
    const [known, unknown, uncoded] = targetsView(snapshot, EN, zone).targets.map((v) => lineOf(v, 'why')[0]?.text)
    assert.equal(uncoded, FIXTURE.unknownLine, 'an uncoded unknown reason is shown verbatim')
    assert.ok(known.includes(FIXTURE.code))
    assert.ok(unknown.includes(FIXTURE.unknownLine) && unknown.includes(FIXTURE.code))
  })
  t('TGT-VIEW-BVA-02', 'tool counts', 'missing count has no line; zero, one and many have numeric text with singular/plural copy', async () => {
    const { targetsView } = await viewModule()
    const counts = [null, 0, 1, 7]
    const snapshot = snapshotOf(counts.map((contributedTools, i) => targetView(i, { contributedTools })))
    const [absent, zero, one, many] = targetsView(snapshot, EN, zone).targets.map((v) => lineOf(v, 'contributed-tools').map((l) => l.text))
    assert.deepEqual(plain([absent.length, zero.length, one.length, many.length]), [0, 1, 1, 1])
    for (const [i, text] of [zero[0], one[0], many[0]].entries()) assert.ok(text.includes(String(counts[i + 1])))
    assert.notEqual(one[0].replace('1', '#'), many[0].replace('7', '#'))
  })
  t('TGT-VIEW-EP-05', 'localized identities', 'each identity capability has one distinct line in each locale', async () => {
    const { targetsView } = await viewModule()
    const snapshot = snapshotOf(Object.values(SEAM_TARGETS.identity).map((identity, i) => targetView(i, { identity })))
    for (const lang of FRAME.langs) {
      const lines = targetsView(snapshot, lang, zone).targets.map((v) => lineOf(v, 'identity'))
      assert.ok(lines.every((l) => l.length === 1 && l[0].text), show(lines))
      assert.equal(new Set(lines.map((l) => l[0].text)).size, lines.length, lang)
    }
  })
  t('TGT-VIEW-DT-04', 'controls and retry', 'a mixed frame carries localized connect/cancel, no connected action and retry only for failed', async () => {
    const { targetsView } = await viewModule()
    const controls = [['connect', ST.notSet], ['cancel', ST.connecting], [null, ST.connected], ['connect', ST.failed]]
    const snapshot = snapshotOf(controls.map(([control, state], i) => targetView(i, { control, state })))
    for (const lang of FRAME.langs) {
      const rows = targetsView(snapshot, lang, zone).targets
      assert.deepEqual(plain(rows.map((v) => v.control)), controls.map(([action]) => action && { action, label: FRAME.control[action][lang] }))
      assert.deepEqual(plain(rows.filter((v) => v.retry).map((v) => v.state)), [ST.failed])
    }
  })
  t('TGT-VIEW-EP-06', 'pairing projection', 'the carrier keeps one target’s warning/localized time separate from a different target’s token requirement', async () => {
    const { targetsView, pairingView } = await viewModule()
    const pairs = [coreView(PAIR_STATE.warnMatch), coreView(PAIR_STATE.needToken)]
    const snapshot = snapshotOf(pairs.map((pairing, i) => targetView(i, { pairing })))
    const lang = ZH
    assert.deepEqual(plain(targetsView(snapshot, lang, zone).targets.map((v) => v.pairing)), pairs.map((view) => plain(pairingView(view, lang, zone))))
  })
  t('TGT-VIEW-EP-07', 'title and words en/zh', 'title and words are non-empty and differ between en and zh', async () => {
    const { targetsView } = await viewModule()
    const [en, zh] = FRAME.langs.map((lang) => plain(targetsView(snapshotOf([targetView(0)]), lang, zone)))
    assert.ok(en.title && zh.title && en.title !== zh.title)
    assert.notDeepEqual(en.words, zh.words)
  })

  // ====================================================================== the sidebar (component)
  t('TGT-SB-EP-01', 'priority', `fishball-ui registers ${SIDEBAR.slot} at a priority below fishball-page's Empty (${SIDEBAR.emptyShadowPriority}) and DSH's (${SIDEBAR.dshPriority})`, async (c) => {
    const p = await sidebarPage(c)
    const entries = p.entries()
    assert.ok(entries.length >= 1, `no ${SIDEBAR.slot} entry`)
    const priorities = entries.map((e) => e.options.priority)
    assert.ok(priorities.some((x) => Number.isFinite(x) && x < SIDEBAR.emptyShadowPriority), show(priorities))
    assert.deepEqual(p.world.errors, []); assert.deepEqual(p.world.failedFibers, [])
  })
  t('TGT-SB-ST-01', 'not the Fishball page', `without <html ${SIDEBAR.pageMark}> the sidebar shows no target list (DSH's own browser stays)`, async (c) => {
    const p = await sidebarPage(c, { mark: false })
    if (p.streams().length > 0) await p.deliver((await viewModule()).targetsView(snapshotOf([targetView(0)]), EN, zone))
    assert.deepEqual(p.rows().map((r) => p.textOf(r)), [])
  })
  t('TGT-SB-ST-01', 'mark set later', `<html ${SIDEBAR.pageMark}> set after load → the target list appears; removed → it goes`, async (c) => {
    const p = await sidebarPage(c, { mark: false })
    await p.setMark(true)
    await p.deliver((await viewModule()).targetsView(snapshotOf([targetView(0)]), EN, zone))
    assert.equal(p.rows().length, 1, 'no target row after the mark was set')
    await p.setMark(false)
    assert.deepEqual(p.rows().map((r) => p.textOf(r)), [], 'a target row outside the Fishball page')
  })
  // Re-baselined (the image-loop fix, 2026-11-22): the sidebar's frames arrive on the page's one
  // connection, so the one source the page opens is /api/fishball/page/events?lang&tz (it was
  // /api/fishball/strip?lang&tz).
  for (const lang of FRAME.langs) {
    t('TGT-SB-EP-02', `stream url ${lang}`, `(${lang}) the sidebar opens one source, ${SIDEBAR.streamPath}?lang=${lang}&tz=<the browser zone>`, async (c) => {
      const p = await sidebarPage(c, { lang })
      const open = p.sources.opened.filter((x) => !x.closed)
      assert.deepEqual(open.map((x) => new URL(x.url, p.world.base).pathname), [SIDEBAR.streamPath], show(open.map((x) => x.url)))
      const [s] = p.streams()
      const url = new URL(s.url, p.world.base)
      assert.equal(url.searchParams.get('lang'), lang)
      assert.equal(url.searchParams.get('tz'), browserZone())
    })
  }
  t('TGT-SB-BVA-01', 'uncapped collapsed rows', 'all targets render as collapsed buttons with badges and no visible addresses', async (c) => {
    const p = await sidebarPage(c)
    const list = Array.from({ length: FIXTURE.many }, (_x, i) => targetView(i, { state: STATES[i % STATES.length] }))
    const frame = (await viewModule()).targetsView(snapshotOf(list), EN, zone)
    await p.deliver(frame)
    assert.equal(p.rows().length, list.length)
    for (const { name, url, badge } of frame.targets) {
      assert.equal(String(p.row(name).props['aria-expanded']), 'false', name)
      assert.ok(p.text(p.item(name)).includes(badge), name)
      assert.ok(!p.strings(p.item(name)).some((s) => s.includes(url)), name)
    }
  })
  for (const lang of FRAME.langs) {
    t('TGT-SB-EP-03', `placeholders ${lang}`, `(${lang}) name null: a row with no URL shows ${show(FRAME.placeholder.unset[lang])}, a row with a URL ${show(FRAME.placeholder.unnamed[lang])}`, async (c) => {
      const p = await sidebarPage(c, { lang })
      await p.deliver((await viewModule()).targetsView(snapshotOf([targetView(0, { name: null, serverName: null, state: ST.notSet, url: '' }), targetView(1, { name: null, serverName: null, state: ST.failed })]), lang, zone))
      p.row(FRAME.placeholder.unset[lang])
      p.row(FRAME.placeholder.unnamed[lang])
    })
  }
  t('TGT-SB-EP-04', 'plain text names', 'markup-like, Unicode and long names in the same frame render as verbatim text', async (c) => {
    const p = await sidebarPage(c)
    const names = [FIXTURE.names.markup, FIXTURE.names.unicode, FIXTURE.names.long]
    await p.deliver((await viewModule()).targetsView(snapshotOf(names.map((name, i) => targetView(i, { name }))), EN, zone))
    for (const name of names) assert.ok(p.strings(p.item(name)).includes(name), name)
    assert.ok(!p.sidebarNodes().some((n) => n.tag === 'b' || n.props.dangerouslySetInnerHTML !== undefined))
  })
  t('TGT-SB-EP-05', 'empty', `zero targets → the empty text and a Fishball settings button [${SIDEBAR.settingsHook}] that opens core's settings`, async (c) => {
    const p = await sidebarPage(c)
    const frame = (await viewModule()).targetsView(snapshotOf([]), EN, zone)
    await p.deliver(frame)
    assert.ok(p.text(p.sidebarNodes()).includes(frame.empty), 'no empty text')
    const [button] = p.byHook(SIDEBAR.settingsHook, p.sidebarNodes())
    assert.ok(button, 'no settings button')
    await p.press(button)
    assert.deepEqual(p.world.openBundle, [SIDEBAR.coreBundle])
  })
  t('TGT-SB-EP-05', 'off', 'fishball off → no target rows, the off notice shown', async (c) => {
    const p = await sidebarPage(c)
    const frame = (await viewModule()).targetsView({ fishball: SEAM_STATUS.fishball.off }, EN, zone)
    await p.deliver(frame)
    assert.deepEqual(p.rows().map((r) => p.textOf(r)), [])
    const notice = frame.notices[0]
    assert.ok(Object.values(notice).filter((x) => typeof x === 'string' && x !== notice.kind).some((x) => p.text(p.sidebarNodes()).includes(x)), 'the off notice is not shown')
  })
  t('GUARD-SILENT', 'sidebar', 'ignoring a legacy manager-tools guard field leaves the Fishball sidebar running without a guard notice', async (c) => {
    const p = await sidebarPage(c)
    const { targetsView } = await viewModule()
    const targets = [targetView(0)]
    await p.deliver(targetsView(snapshotOf(targets), EN, zone))
    const before = p.text(p.sidebarNodes())
    assert.ok(p.row(targets[0].name), 'the default sidebar did not render')

    const { report, hook } = LEGACY_GUARD
    await p.deliver(targetsView({ ...snapshotOf(targets), guards: report }, EN, zone))
    assert.ok(p.row(targets[0].name), 'the overridden sidebar did not render')
    assert.deepEqual(p.byHook(hook, p.sidebarNodes()).map((node) => p.textOf(node)), [], 'the guard override rendered a notice')
    assert.equal(p.text(p.sidebarNodes()), before, 'the guard override changed the visible sidebar text')
  })
  // State transition: closed → open → closed; inline, not modal; others stay; no request.
  t('TGT-SB-ST-02', 'inline disclosure without side effects', 'the row disclosure toggles inline details without a modal, changing another row, making a request or writing settings', async (c) => {
    const p = await sidebarPage(c)
    const frame = (await viewModule()).targetsView(snapshotOf([targetView(0, { contributedTools: 0 }), targetView(1)]), EN, zone)
    await p.deliver(frame)
    const [a, b] = frame.targets
    const expanded = (name) => String(p.row(name).props['aria-expanded'])
    const fetches = p.world.fetches.length
    const overlays = p.world.entries(SIDEBAR.overlaySlot).length
    assert.equal(expanded(a.name), 'false')
    await p.toggle(a.name)
    assert.equal(expanded(a.name), 'true')
    assert.equal(expanded(b.name), 'false')
    const details = p.item(a.name)
    for (const line of a.lines) assert.ok(p.text(details).includes(line.text), line.kind)
    assert.ok(p.text(details).includes(frame.words.address))
    const urls = p.byHook(SIDEBAR.urlHook, details)
    assert.deepEqual(urls.map((node) => p.textOf(node).trim()), [a.url])
    assert.ok(!p.nodes().some((n) => SIDEBAR.dialogRoles.includes(n.props.role) || n.props['aria-modal'] !== undefined))
    assert.equal(p.world.entries(SIDEBAR.overlaySlot).length, overlays)
    await p.toggle(a.name)
    assert.equal(expanded(a.name), 'false')
    assert.ok(!p.strings(p.item(a.name)).some((s) => s.includes(a.url)))
    assert.equal(p.world.fetches.length, fetches)
    assert.deepEqual(p.world.mutations, [])
    assert.deepEqual(p.world.credentialSets, [])
  })
  t('TGT-SB-ST-03', 'selection survives a frame', 'an open row stays open when a new frame for the same target arrives', async (c) => {
    const p = await sidebarPage(c)
    const { targetsView } = await viewModule()
    await p.deliver(targetsView(snapshotOf([targetView(0), targetView(1)]), EN, zone))
    await p.toggle(targetView(0).name)
    await p.deliver(targetsView(snapshotOf([targetView(0, { contributedTools: 9 }), targetView(1)]), EN, zone))
    assert.equal(String(p.row(targetView(0).name).props['aria-expanded']), 'true')
  })
  t('TGT-SB-DT-01', 'target actions', 'Connect, Cancel and Retry from different target details post to their own current endpoints with that target’s ID', async (c) => {
    const p = await sidebarPage(c, { lang: ZH })
    const actions = ['connect', 'cancel', 'retry']
    const entries = [targetView(0, { control: 'connect', state: ST.notSet }), targetView(1, { control: 'cancel', state: ST.connecting }), targetView(2, { state: ST.failed })]
    const frame = (await viewModule()).targetsView(snapshotOf(entries), ZH, zone)
    for (const [i, v] of frame.targets.entries()) {
      await p.deliver(frame)
      await p.toggle(v.name)
      const [button] = p.control(p.item(v.name), v.control?.label ?? v.retry)
      assert.ok(button, actions[i])
      await p.press(button)
    }
    assert.deepEqual(p.posts.map((x) => [x.method, x.path, x.json]), frame.targets.map((v, i) => [SEAM_TARGETS.route.method, SIDEBAR.routePath[actions[i]], { [SEAM_TARGETS.route.targetIdField]: v.targetId }]))
    assert.ok(!p.world.fetches.some((f) => SIDEBAR.withdrawn.includes(new URL(f.url).pathname)))
  })
  t('TGT-SB-DT-01', 'no retry connected', 'a connected target with no control: no Retry, Connect or Cancel in its details', async (c) => {
    const p = await sidebarPage(c)
    const v = targetView(0)
    await p.deliver((await viewModule()).targetsView(snapshotOf([v]), EN, zone))
    await p.toggle(v.name)
    const labels = [FRAME.control.connect.en, FRAME.control.cancel.en, FRAME.retryWord]
    assert.deepEqual(p.item(v.name).filter((n) => n.tag === 'button' && labels.includes(p.textOf(n).trim())).map((n) => p.textOf(n)), [])
  })
  for (const lang of FRAME.langs) {
    t('TGT-SB-ST-04', `approval ${lang}`, `(${lang}) Connect answers {outcome: approval-url, url} → window.open(url) in a new tab and a link ${show(SIDEBAR.approvalLabel[lang])} to it`, async (c) => {
      const p = await sidebarPage(c, { lang, answer: () => ({ status: SEAM_TARGETS.http.ok, json: { outcome: SIDEBAR.approvalOutcome, url: FIXTURE.approvalUrl } }) })
      const v = targetView(0, { control: 'connect', state: ST.notSet })
      await p.deliver((await viewModule()).targetsView(snapshotOf([v]), lang, zone))
      await p.toggle(v.name)
      await p.press(p.control(p.item(v.name), FRAME.control.connect[lang])[0])
      assert.ok(p.world.opened.some((args) => args[0] === FIXTURE.approvalUrl && args[1] === SIDEBAR.newTab), show(p.world.opened))
      // The attempt is then pending: core's next frame has the target connecting with Cancel (UIPF-STRIP-ST-01's flow).
      await p.deliver((await viewModule()).targetsView(snapshotOf([{ ...v, state: ST.connecting, control: 'cancel', line: { kind: SEAM_STATUS.connect.authorizing, code: null } }]), lang, zone))
      const links = p.sidebarNodes().filter((n) => n.tag === 'a' && n.props.href === FIXTURE.approvalUrl)
      assert.equal(links.length, 1, 'no approval link')
      assert.equal(p.textOf(links[0]).trim(), SIDEBAR.approvalLabel[lang])
    })
  }
  t('TGT-SB-ST-04', 'approval not http', 'Connect answers a javascript: URL → no link to it and nothing opened with it', async (c) => {
    const p = await sidebarPage(c, { answer: () => ({ status: SEAM_TARGETS.http.ok, json: { outcome: SIDEBAR.approvalOutcome, url: FIXTURE.unsafeApprovalUrl } }) })
    const v = targetView(0, { control: 'connect', state: ST.notSet })
    await p.deliver((await viewModule()).targetsView(snapshotOf([v]), EN, zone))
    await p.toggle(v.name)
    await p.press(p.control(p.item(v.name), FRAME.control.connect.en)[0])
    assert.deepEqual(p.sidebarNodes().filter((n) => n.tag === 'a' && String(n.props.href).startsWith(FIXTURE.unsafeScheme)).length, 0)
    assert.ok(!p.world.opened.some((args) => String(args[0]).startsWith(FIXTURE.unsafeScheme)), show(p.world.opened))
  })
  // Pairing inside the details.
  t('TGT-SB-ST-05', 'pairing warn-match', 'warn-match: lines and a confirmation box in the details; Continue disabled until ticked; pressed → POST pairing {targetId, choice: continue, confirmed: true}', async (c) => {
    const p = await sidebarPage(c)
    const v = targetView(0, { pairing: coreView(PAIR_STATE.warnMatch) })
    const frame = (await viewModule()).targetsView(snapshotOf([v]), EN, zone)
    await p.deliver(frame)
    await p.toggle(v.name)
    const pairing = frame.targets[0].pairing
    for (const line of pairing.lines) assert.ok(p.text(p.item(v.name)).includes(line.text), 'pairing line missing')
    const label = pairing.choices.find((x) => x.choice === CHOICE.continue).label
    const cont = () => p.control(p.item(v.name), label)[0]
    assert.ok(cont(), 'no Continue')
    assert.equal(enabled(cont()), false, 'Continue enabled before the box is ticked')
    await p.tick(p.item(v.name))
    assert.equal(enabled(cont()), true, 'Continue still disabled after ticking')
    await p.press(cont())
    assert.deepEqual(p.posts.map((x) => [x.path, x.json]), [[SIDEBAR.routePath.pairing, { targetId: v.targetId, choice: CHOICE.continue, confirmed: true }]])
  })
  t('TGT-SB-ST-05', 'pairing other choice', 'warn-match: new-token-and-id unticked → POST pairing {targetId, choice: new-token-and-id, confirmed: false}', async (c) => {
    const p = await sidebarPage(c)
    const v = targetView(0, { pairing: coreView(PAIR_STATE.warnMatch) })
    const frame = (await viewModule()).targetsView(snapshotOf([v]), EN, zone)
    await p.deliver(frame)
    await p.toggle(v.name)
    const label = frame.targets[0].pairing.choices.find((x) => x.choice === CHOICE.newTokenAndId).label
    await p.press(p.control(p.item(v.name), label)[0])
    assert.deepEqual(p.posts.map((x) => [x.path, x.json]), [[SIDEBAR.routePath.pairing, { targetId: v.targetId, choice: CHOICE.newTokenAndId, confirmed: false }]])
  })
  // Fishball settings link: openBundle, else the Plugins panel.
  for (const [label, navigation] of [['pluginNavigation', true], ['no pluginNavigation', false]]) {
    t('TGT-SB-EP-06', label, `the details' Fishball settings link → ${navigation ? `pluginNavigation.openBundle('${SIDEBAR.coreBundle}')` : `layout.selectPanel('${SIDEBAR.pluginsPanel}')`}`, async (c) => {
      const p = await sidebarPage(c, { navigation })
      const v = targetView(0)
      const frame = (await viewModule()).targetsView(snapshotOf([v]), EN, zone)
      await p.deliver(frame)
      await p.toggle(v.name)
      const [link] = p.control(p.item(v.name), frame.words.settings)
      assert.ok(link, `no ${show(frame.words.settings)} control in the details`)
      await p.press(link)
      if (navigation) assert.deepEqual(p.world.openBundle, [SIDEBAR.coreBundle])
      else assert.deepEqual(p.world.selectPanel, [SIDEBAR.pluginsPanel])
    })
  }
  t('TGT-SB-DT-02', 'success and refusal copy', 'successful Connect is silent; a refused Connect shows one accessible, status-specific alert and appends any response code', async (c) => {
    const v = targetView(0, { control: 'connect', state: ST.notSet })
    const frame = await oneFrame({ control: 'connect', state: ST.notSet })
    let response
    const p = await sidebarPage(c, { answer: () => response })
    await p.deliver(frame)
    await p.toggle(v.name)
    const texts = []
    for (const [label, answer, refused, code] of ANSWERS) {
      response = answer
      await p.press(p.control(p.item(v.name), FRAME.control.connect.en)[0])
      const alerts = p.byHook(SIDEBAR.refusedHook, p.sidebarNodes())
      assert.equal(alerts.length, refused ? 1 : 0, label)
      if (!refused) continue
      assert.equal(alerts[0].props.role, SIDEBAR.alertRole, label)
      const text = p.textOf(alerts[0]).trim()
      assert.ok(text.length > (code?.length ?? 0) + 10, label)
      if (code) assert.ok(text.includes(code), label)
      if (['400', '404', '409 no code', '503', 'network'].includes(label)) texts.push(code ? text.replace(code, '') : text)
    }
    assert.equal(new Set(texts).size, texts.length, show(texts))
  })
  t('TGT-SB-DT-02', ZH, '(zh) a 409 refusal → a zh sentence, not the en one', async (c) => {
    const sentence = async (lang) => {
      const p = await sidebarPage(c, { lang, answer: () => answerOf('409')[1] })
      const v = targetView(0, { control: 'connect', state: ST.notSet })
      await p.deliver((await viewModule()).targetsView(snapshotOf([v]), lang, zone))
      await p.toggle(v.name)
      await p.press(p.control(p.item(v.name), FRAME.control.connect[lang])[0])
      return p.byHook(SIDEBAR.refusedHook, p.sidebarNodes()).map((n) => p.textOf(n)).join('')
    }
    const [en, zh] = [await sentence(EN), await sentence(ZH)]
    assert.ok(zh.length > 0 && zh !== en, show([en, zh]))
  })
  t('TGT-SB-DT-02', 'refused then ok', 'a refused Retry then an ok Retry → the alert goes', async (c) => {
    let next = answerOf('409')[1]
    const p = await sidebarPage(c, { answer: () => next })
    const v = targetView(0, { state: ST.failed })
    const frame = (await viewModule()).targetsView(snapshotOf([v]), EN, zone)
    await p.deliver(frame)
    await p.toggle(v.name)
    await p.press(p.control(p.item(v.name), frame.targets[0].retry)[0])
    assert.equal(p.byHook(SIDEBAR.refusedHook, p.sidebarNodes()).length, 1, 'precondition')
    next = ANSWERS[0][1]
    await p.press(p.control(p.item(v.name), frame.targets[0].retry)[0])
    assert.deepEqual(p.byHook(SIDEBAR.refusedHook, p.sidebarNodes()).map((n) => p.textOf(n)), [])
  })
  // Review amendment (d): Connect answering needs-configuration is a refusal with its sentence and code.
  for (const lang of FRAME.langs) {
    t('TGT-SB-DT-04', `needs-configuration ${lang}`, `(${lang}) Connect answers 200 {outcome: needs-configuration, code} → the refused alert reads ${show(SIDEBAR.needsConfiguration[lang])} with the code`, async (c) => {
      const p = await sidebarPage(c, { lang, answer: () => ({ status: SEAM_TARGETS.http.ok, json: { outcome: SIDEBAR.needsConfiguration.outcome, code: FIXTURE.code } }) })
      const v = targetView(0, { control: 'connect', state: ST.notSet })
      await p.deliver((await viewModule()).targetsView(snapshotOf([v]), lang, zone))
      await p.toggle(v.name)
      await p.press(p.control(p.item(v.name), FRAME.control.connect[lang])[0])
      const alerts = p.byHook(SIDEBAR.refusedHook, p.sidebarNodes())
      assert.equal(alerts.length, 1)
      assert.ok(p.textOf(alerts[0]).includes(SIDEBAR.needsConfiguration[lang]), p.textOf(alerts[0]))
      assert.ok(p.textOf(alerts[0]).includes(FIXTURE.code), p.textOf(alerts[0]))
    })
  }
  // Review amendment (c): press state is per target and survives collapse / reopen and remount.
  const refusedOf = (p, name) => p.byHook(SIDEBAR.refusedHook, p.item(name)).map((n) => p.textOf(n).trim()).filter(Boolean)
  for (const [label, act] of [['collapse and reopen', async (p, name) => { await p.toggle(name); await p.toggle(name) }], ['remount', async (p, name) => { await p.remount(); if (String(p.row(name).props['aria-expanded']) !== 'true') await p.toggle(name) }]]) {
    t('TGT-SB-ST-07', `refusal survives ${label}`, `A's Connect refused (409) → ${label} → A's refused alert still shown; B shows none`, async (c) => {
      const p = await sidebarPage(c, { answer: () => answerOf('409')[1] })
      const a = targetView(0, { control: 'connect', state: ST.notSet })
      const b = targetView(1, { control: 'connect', state: ST.notSet })
      const frame = (await viewModule()).targetsView(snapshotOf([a, b]), EN, zone)
      await p.deliver(frame)
      await p.toggle(a.name)
      await p.press(p.control(p.item(a.name), FRAME.control.connect.en)[0])
      assert.equal(refusedOf(p, a.name).length, 1, 'precondition: A refused')
      await act(p, a.name)
      if (p.streams().length > 0 && label === 'remount') await p.deliver(frame)
      assert.equal(refusedOf(p, a.name).length, 1, `A's refusal was lost after ${label}`)
      if (String(p.row(b.name).props['aria-expanded']) !== 'true') await p.toggle(b.name)
      assert.deepEqual(refusedOf(p, b.name), [], 'B shows A\'s refusal')
    })
  }
  t('TGT-SB-ST-07', 'sending lock per target', 'A\'s Connect pending → A\'s Connect disabled; B\'s Connect enabled; A reopened still locked', async (c) => {
    let release
    const pending = new Promise((resolve) => { release = resolve })
    const p = await sidebarPage(c, { answer: async (call) => { if (JSON.parse(call.body).targetId === FIXTURE.ids[0]) await pending; return { status: SEAM_TARGETS.http.ok, json: { ok: true } } } })
    const a = targetView(0, { control: 'connect', state: ST.notSet })
    const b = targetView(1, { control: 'connect', state: ST.notSet })
    await p.deliver((await viewModule()).targetsView(snapshotOf([a, b]), EN, zone))
    // Rows may open one at a time (an accordion keeps every other row visible), so each is opened in turn.
    const open = async (name) => { if (String(p.row(name).props['aria-expanded']) !== 'true') await p.toggle(name) }
    await open(a.name)
    await p.press(p.control(p.item(a.name), FRAME.control.connect.en)[0])
    assert.equal(enabled(p.control(p.item(a.name), FRAME.control.connect.en)[0]), false, 'A\'s Connect not locked while sending')
    await open(b.name)
    assert.equal(enabled(p.control(p.item(b.name), FRAME.control.connect.en)[0]), true, 'B\'s Connect locked by A\'s press')
    await open(a.name)
    assert.equal(enabled(p.control(p.item(a.name), FRAME.control.connect.en)[0]), false, 'A\'s lock was lost by closing and reopening it')
    release()
    await p.settle()
  })
  t('TGT-SB-ST-07', 'latest press opens', 'two Connect presses on A, the first answering after the second → only the second\'s approval URL is opened', async (c) => {
    const gates = []
    const p = await sidebarPage(c, { answer: () => new Promise((resolve) => { gates.push(resolve) }) })
    const a = targetView(0, { control: 'connect', state: ST.notSet })
    await p.deliver((await viewModule()).targetsView(snapshotOf([a]), EN, zone))
    await p.toggle(a.name)
    const connect = () => p.control(p.item(a.name), FRAME.control.connect.en)[0]
    await p.press(connect())
    // The first press may lock the button; a second press is then made after the first settles only if allowed.
    if (enabled(connect())) {
      await p.press(connect())
      gates[1]?.({ status: SEAM_TARGETS.http.ok, json: { outcome: SIDEBAR.approvalOutcome, url: FIXTURE.approvalUrl + '-second' } })
      await p.settle()
      gates[0]({ status: SEAM_TARGETS.http.ok, json: { outcome: SIDEBAR.approvalOutcome, url: FIXTURE.approvalUrl + '-first' } })
      await p.settle()
      assert.deepEqual(p.world.opened.map((args) => args[0]), [FIXTURE.approvalUrl + '-second'])
    } else {
      gates[0]({ status: SEAM_TARGETS.http.ok, json: { outcome: SIDEBAR.approvalOutcome, url: FIXTURE.approvalUrl } })
      await p.settle()
      assert.deepEqual(p.world.opened.map((args) => args[0]), [FIXTURE.approvalUrl], 'the one press did not open its page once')
    }
  })
  // Follow-up (2): a pairing choice's refusal shows in the details as [data-fishball-pairing-failed].
  for (const [label, answer, refused, code] of ANSWERS.filter(([l]) => ['200 ok', '409', 'network'].includes(l))) {
    t('TGT-SB-DT-03', `pairing ${label}`, `a pairing choice answered ${label} → ${refused ? `a role=alert [${SIDEBAR.pairingFailedHook}] in the details${code ? ` with ${code}` : ''}` : 'no pairing alert'}`, async (c) => {
      const p = await sidebarPage(c, { answer: () => answer })
      const v = targetView(0, { pairing: coreView(PAIR_STATE.warnMismatch) })
      const frame = (await viewModule()).targetsView(snapshotOf([v]), EN, zone)
      await p.deliver(frame)
      await p.toggle(v.name)
      await p.press(p.control(p.item(v.name), frame.targets[0].pairing.choices[0].label)[0])
      const alerts = p.byHook(SIDEBAR.pairingFailedHook, p.item(v.name)).filter((n) => p.textOf(n).trim() !== '')
      if (!refused) { assert.deepEqual(alerts.map((n) => p.textOf(n)), []); return }
      assert.equal(alerts.length, 1, show(alerts.map((n) => p.textOf(n))))
      assert.equal(alerts[0].props.role, SIDEBAR.alertRole)
      if (code) assert.ok(p.textOf(alerts[0]).includes(code), p.textOf(alerts[0]))
    })
  }
  // Stream health: stale / closed lock every control; one Reconnect reopens the sidebar and ask streams.
  for (const [health, closed] of [['stale', false], ['closed', true]]) {
    t('TGT-SB-ST-06', health, `stream ${health} → the list marked stale, every action control disabled, the pairing warning still readable${closed ? ', the shared Reconnect' : ''}`, async (c) => {
      const p = await sidebarPage(c)
      const v = targetView(0, { state: ST.failed, control: 'connect', pairing: coreView(PAIR_STATE.warnMatch) })
      const frame = (await viewModule()).targetsView(snapshotOf([v]), EN, zone)
      await p.deliver(frame)
      await p.toggle(v.name)
      const actions = () => p.item(v.name).filter((n) => (n.tag === 'button' || n.tag === 'input') && !isRow(n) && n.props[HEALTH_HOOK.retry] === undefined && p.textOf(n).trim() !== frame.words.settings)
      assert.ok(actions().some(enabled), 'precondition: an enabled action')
      await p.fail(closed)
      assert.ok(p.byHook(HEALTH_HOOK.notice, p.sidebarNodes()).length >= 1, 'no stream notice in the sidebar')
      assert.deepEqual(actions().filter(enabled).map((n) => n.tag + ':' + p.textOf(n)), [], 'an action stayed enabled')
      // Review amendment (e): the pairing warning stays readable, locked.
      for (const line of frame.targets[0].pairing.lines) assert.ok(p.text(p.item(v.name)).includes(line.text), 'the pairing warning was hidden while ' + health)
      assert.equal(p.byHook(HEALTH_HOOK.retry, p.sidebarNodes()).length, closed ? 1 : 0)
    })
  }
  t('TGT-SB-ST-06', 'Reconnect reopens', 'sidebar and asks streams closed → one Reconnect press reopens both (old ones closed)', async (c) => {
    const p = await sidebarPage(c, { dock: true })
    await p.deliver((await viewModule()).targetsView(snapshotOf([targetView(0)]), EN, zone))
    const old = p.sources.opened.filter((s) => !s.closed)
    for (const s of old) s.fail({ closed: true })
    await p.settle()
    const [retry] = p.byHook(HEALTH_HOOK.retry, p.sidebarNodes())
    assert.ok(retry, 'no Reconnect in the sidebar')
    await p.press(retry)
    assert.ok(old.every((s) => s.closed))
    assert.equal(p.streams().length, 1)
    assert.equal(p.askStreams().length, 1)
  })

  // ====================================================================== the dock (requirement D)
  t('TGT-DOCK-EP-01', 'no strip', `no ${ASK_SOURCE.slot} entry has id ${DOCK_GONE.stripId}; no dock draws a status card`, async (c) => {
    const p = await sidebarPage(c, { dock: true })
    assert.deepEqual(p.world.entries(ASK_SOURCE.slot).filter((e) => (e.options.id ?? e.options.key) === DOCK_GONE.stripId).map((e) => e.options), [])
  })
  t('TGT-DOCK-EP-01', 'no pairing card', `no dock entry draws [${DOCK_GONE.pairingHook}] or opens the pairing stream`, async (c) => {
    const p = await sidebarPage(c, { dock: true })
    // A pairing frame as every open view's frame (the sidebar's and the ask cards', both on the page connection).
    for (const s of [...p.streams(), ...p.askStreams()]) s.deliver({ state: PAIR_STATE.warnMatch, title: 'x', lines: [{ kind: 'warn-match', text: 'fbtest' }], confirm: 'x', choices: [], failed: 'x' })
    await p.settle()
    assert.deepEqual(p.byHook(DOCK_GONE.pairingHook).map((n) => n.tag), [])
    assert.deepEqual(p.sources.opened.filter((s) => new URL(s.url, p.world.base).pathname.endsWith('/' + DOCK_GONE.pairingStream)).map((s) => s.url), [])
  })

  // ====================================================================== the ask card (requirement E)
  // Re-baselined by NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, R5): a target permission card is never drawn,
  // so its DSH source line, its {handle, choice, text} post and its voided state are gone. TGT-ASK-EP-01/02/03 and
  // TGT-ASK-ST-01 now pin the absence; an own question card is drawn and carries no source line. TGT-ASK-DT-01
  // (the card's answer refusals) is withdrawn: an own card's refusals are ASK-BATCH-ST-05 / ASK-WITHDRAW-UI-02.
  const askPage = async (c, cards, { lang = EN } = {}) => {
    const p = await sidebarPage(c, { lang, dock: true })
    p.world.fetchOther = async (call) => { const at = new URL(call.url).pathname; p.posts.push({ ...call, path: at, json: JSON.parse(call.body ?? 'null') }); return { status: SEAM_TARGETS.http.ok, json: { ok: true } } }
    for (const s of p.askStreams()) s.deliver(inRound(askFrame(cards, FIXTURE.managerSession)))
    await p.settle()
    // The question deck (design v9, 2026-12-10): an own card is an entry of the closed pile, counted by
    // [data-fishball-asks-count]; a card that is not drawn adds no entry (no pile at all when it is alone).
    const cardsDrawn = () => p.nodes().filter((n) => n.props[ASK_CARD.pileCount] !== undefined && n.props[ASK_CARD.pileCount] !== false)
    return { ...p, cardsDrawn }
  }
  const sourceOf = (name = FIXTURE.names.plain) => ({ targetId: FIXTURE.ids[0], endpointEpoch: FIXTURE.epoch, serverName: name, name })
  const permission = (overrides = {}) => removedPermissionCard({ sessionId: FIXTURE.managerSession, handle: FIXTURE.handles[0], source: sourceOf(), ...overrides })
  const own = () => askCard({ sessionId: FIXTURE.managerSession })
  for (const lang of FRAME.langs) {
    t('TGT-ASK-EP-01', `no source ${lang}`, `(${lang}) a target permission card (with its source) draws no card, no ${show(ASK_SOURCE.sourcePrefix[lang])} source line and no [${ASK_SOURCE.sourceHook}]; an own question card beside it is drawn without a source line`, async (c) => {
      const mine = own()
      const p = await askPage(c, [permission({ source: sourceOf(FIXTURE.names.markup) }), mine], { lang })
      assert.deepEqual(p.cardsDrawn().map((n) => String(n.props[ASK_CARD.pileCount])), ['1'], 'only the own card is an entry')
      assert.ok(p.text(p.nodes()).includes(mine.questions[0].question), 'the own card\'s question is on the pile line')
      assert.deepEqual(p.nodes().filter((n) => n.props[ASK_SOURCE.sourceHook] !== undefined).map((n) => n.tag), [], 'a DSH source line')
      assert.equal(p.text(p.nodes()).includes(FIXTURE.names.markup), false, 'the permission\'s source name is shown')
    })
  }
  t('TGT-ASK-EP-02', 'nothing to post', `a target permission card offers nothing to press: no Allow once / Reject, and no POST to ${ASK_SOURCE.answerPath}`, async (c) => {
    const p = await askPage(c, [permission()])
    assert.deepEqual(p.nodes().filter((n) => n.tag === 'button' && [ASK_CARD.removed.allowOnce, ASK_CARD.removed.reject].includes(p.textOf(n).trim())).map((n) => p.textOf(n)), [])
    assert.deepEqual(p.posts.filter((x) => x.path === ASK_SOURCE.answerPath), [])
  })
  t('TGT-ASK-EP-03', 'equal approvalId', 'two target permission cards with the same approvalId from two targets → neither is drawn', async (c) => {
    const a = permission({ approvalId: FIXTURE.approvalId })
    const b = permission({ approvalId: FIXTURE.approvalId, handle: FIXTURE.handles[1], source: { ...sourceOf(FIXTURE.names.suffixed), targetId: FIXTURE.ids[1] } })
    const p = await askPage(c, [a, b])
    assert.deepEqual(p.cardsDrawn(), [])
  })
  for (const state of [ASK_CARD.state.open, ASK_CARD.state.voided]) {
    t('TGT-ASK-ST-01', `permission ${state}`, `a target permission card in state ${state} is not drawn`, async (c) => {
      const p = await askPage(c, [permission({ state })])
      assert.deepEqual(p.cardsDrawn(), [])
    })
  }
}
