/**
 * Sidebar Project tree: the state column, folded-row summaries, the rail badges, the theme and hover, the narrow
 * drawer / bar and no small print (the owner-approved requirements 3, 7, 8 and 9, relayed by the lead on
 * 2026-12-21; design note docs/design/sidebar-project-tree-v2). Black-box rows over ./support/tree-page.mjs (the
 * real fishball-page client in LITE's Chromium on DSH's real sidebar frame); fishball-page/client.js is not read.
 * Session state is DSH's ctx.uiSession.sessionStatus (scripted), with the sessions list's byId[id].running as the
 * fallback while running is undefined.
 *
 * Changed for the status lights (owner requirements, 2026-12-23; their own rows are sidebar-status-lights.test.mjs):
 * the red light is the session's own failed reply, no longer completionFailed; the compact waiting word is gone (the
 * time stays); the spinner's ink is the approved design's reply ink; a rail badge is the icon's own light, else the
 * highest below it. A folded row's trailing summary is unchanged, but for this: a running session that waits on DSH's
 * own request is waiting, not replying (the owner, 2026-12-23), so it lights yellow and spins nowhere.
 *
 * Techniques:
 * - decision tables: a session's {running, pendingInteraction kind, completionUnread, completionFailed, list
 *   fallback} -> its signal; hidden descendants -> the folded row's spinner / count / colour; own and descendant
 *   states -> the rail badge (own first); the saved main-session appearance x p_default.iconColor -> the
 *   theme colour;
 * - EP: waiting kinds x en / zh; the lane x at every level; the running spinner's stroke and tone; the hover rule
 *   and the hovered colour (normal and current rows, two themes); visible text pieces;
 * - BVA: the viewport at 769 / 768 (DSH's rail) and 767 / 481 / 480 / 390 px (drawer; bottom bar from 480) closed
 *   and opened (DSH's drawer starts below 768px, see WIDTHS).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { WCAG, backdrop, contrast, parseColour } from 'fishball-test-helpers/wcag'
import { stopFrameEnvironment } from './package/narrow-frame.mjs'
import { COLORS } from './main-appearance/constants.mjs'
import { SEED } from './project-icon/constants.mjs'
import { STATUS, TREE, ago, defaultProject, forest, node, pid, channels, sameColour, sid, treePage } from './support/tree-page.mjs'

after(stopFrameEnvironment)

const S = TREE.signal
const show = (v) => JSON.stringify(v)
const OLD = 72
/** The approved design's ink of the replying ring (docs/design/sidebar-status-lights/PLAN.md, Presentation). */
const REPLY_INK = Object.freeze({ light: '#465264', dark: '#D1D7E0' })
const BOLD = 600
const PX = Object.freeze({ epsilon: 0.5 })
/** The hover rule's background as the requirement writes it (whitespace removed for comparison). */
const HOVER = Object.freeze({ selector: '.fishball-session:hover', background: 'color-mix(in srgb,var(--fishball-row-tint) 30%,var(--fishball-row-bg))' })
const squash = (text) => String(text).replace(/ /g, '')

async function page(c, projects, options) {
  const p = await treePage(c, projects, options)
  if (!p) c.skip('no Chromium on this machine')
  return p
}
const byKey = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]))
const visible = async (p) => byKey(await p.rows())

// ------------------------------------------------------------------------------------------------ 3. own state
/** [row, status (null: no entry), list running fallback, expected signal, unread]. */
const OWN_ROWS = Object.freeze([
  ['idle', STATUS.idle, false, null, false],
  ['noentry', null, false, null, false],
  ['run', STATUS.running, false, S.ongoing, false],
  ['unknowntrue', STATUS.unknown, true, S.ongoing, false],
  ['unknownfalse', STATUS.unknown, false, null, false],
  ['falselisttrue', STATUS.idle, true, null, false],
  ['approval', STATUS.waiting(TREE.pending.approval), false, S.warning, false],
  ['plan', STATUS.waiting(TREE.pending.planReview), false, S.warning, false],
  ['question', STATUS.waiting(TREE.pending.question), false, S.warning, false],
  ['otherkind', STATUS.waiting('permission'), false, null, false],
  ['unread', STATUS.unread, false, S.done, true],
  ['failed', STATUS.failed, false, S.done, true],
  ['failedread', { failed: true }, false, null, false],
  ['all', { running: true, pending: TREE.pending.question, unread: true, failed: true }, false, S.warning, true],
  ['waitunread', { pending: TREE.pending.question, unread: true }, false, S.warning, true],
  ['rununread', { running: true, unread: true }, false, S.ongoing, true],
])
caseTest('STATE-DOT-DT-01', 'own signal', 'a row\u2019s own state: running -> ongoing over waiting (approval / plan-review / question) -> warning over unread -> done (changed for the status lights, 2026-12-23: completionFailed alone is an ordinary unread), a running session that waits on such a request -> warning, as it is not replying (the owner, 2026-12-23); idle, other pending kinds, a read failure -> nothing; running undefined falls back to the sessions list, an explicit false does not; the lane holds DSH StateDot with the same state; unread rows carry data-fishball-session-unread and a bold name; main has the same hooks', async (c) => {
  const ps = forest(OWN_ROWS.map(([k]) => node(k)))
  const status = { [TREE.main]: STATUS.unread }
  const running = {}
  const activity = {}
  for (const [k, st, list] of OWN_ROWS) { if (st) status[sid(k)] = st; running[sid(k)] = list; activity[sid(k)] = ago(OLD) }
  const p = await page(c, ps, { status, running, activity })
  if (!p) return
  const rows = await visible(p)
  const seen = OWN_ROWS.map(([k]) => { const r = rows[pid(k)]; return [k, r?.signal, r?.lane?.dot ?? null, r?.unread, (r?.nameWeight ?? 0) >= BOLD] })
  assert.deepEqual(seen, OWN_ROWS.map(([k, , , signal, unread]) => [k, signal, signal, unread, unread]))
  const main = rows[TREE.kind.main]
  assert.equal(main.signal, S.done, 'main unread signal')
  assert.equal(main.lane?.dot, S.done, 'main lane StateDot')
  assert.equal(main.unread, true, 'main unread hook')
})

caseTest('STATE-DOT-ST-01', 'live', 'a row\u2019s signal follows the status table live: idle -> running (ongoing) -> running and waiting on DSH\u2019s own request (warning; the owner, 2026-12-23) -> waiting (warning) -> unread (done) -> read (nothing)', async (c) => {
  const p = await page(c, forest([node('a')]), { activity: { [sid('a')]: ago(OLD) } })
  if (!p) return
  for (const [st, signal] of [[STATUS.idle, null], [STATUS.running, S.ongoing], [{ running: true, pending: TREE.pending.approval }, S.warning], [STATUS.waiting(), S.warning], [STATUS.unread, S.done], [null, null]]) {
    await p.status({ [sid('a')]: st })
    const r = await p.row(pid('a'))
    assert.equal(r.signal, signal, show(st))
    assert.equal(r.lane?.dot ?? null, signal, 'lane ' + show(st))
  }
})

for (const lang of ['en', 'zh']) {
  caseTest('STATE-WAIT-EP-01', lang, '(' + lang + ') while a row\u2019s own session waits (approval, plan-review, question) its time stays in place and no compact waiting word is drawn (changed for the status lights, 2026-12-23: the word replaced the time); another pending kind keeps the time too', async (c) => {
    const kinds = Object.values(TREE.pending)
    const ps = forest([...kinds.map((k) => node('w' + k)), node('other')])
    const status = Object.fromEntries(kinds.map((k) => [sid('w' + k), STATUS.waiting(k)]))
    status[sid('other')] = STATUS.waiting('permission')
    const activity = Object.fromEntries(ps.map((r) => [r.projectSessionId, ago(1)]))
    const p = await page(c, ps, { status, activity, lang })
    if (!p) return
    const rows = await visible(p)
    const time = rows[pid('other')].time
    assert.ok(time?.text, 'another kind keeps its time')
    assert.equal(rows[pid('other')].waiting, null, 'another kind is not waiting')
    for (const k of kinds) {
      const r = rows[pid('w' + k)]
      assert.equal(r.waiting, null, k + ' shows a compact waiting word')
      assert.deepEqual(r.time, time, k + ' keeps its time')
    }
  })
}

caseTest('STATE-LANE-EP-01', 'one column', 'the state lane sits at one x for main and every level (1..5) of the tree', async (c) => {
  const ps = forest([node('s1', {}, [node('s2', {}, [node('s3', {}, [node('s4', {}, [node('s5')])])])]), node('t')])
  const keys = ['s1', 's2', 's3', 's4', 's5', 't'].map(pid)
  const status = Object.fromEntries(keys.map((k, i) => [sid(k.slice(TREE.idPrefix.length)), i % 2 ? STATUS.running : STATUS.unread]))
  const p = await page(c, ps, { status, activity: { [sid('s5')]: ago(1) } })
  if (!p) return
  const g = await p.call('geometry', [TREE.kind.main, ...keys])
  const xs = Object.entries(g).map(([k, v]) => [k, v?.lane?.x])
  for (const [k, x] of xs) assert.ok(typeof x === 'number' && Math.abs(x - g[TREE.kind.main].lane.x) <= PX.epsilon, 'lane x of ' + k + ': ' + show(xs))
})

caseTest('STATE-SPIN-EP-01', 'spinner', 'the running StateDot in the lane is drawn with a 2px stroke (DSH StateDot --dsh-state-dot-stroke) in the approved design\u2019s reply ink, light and dark (changed for the status lights, 2026-12-23: PLAN.md Presentation; it was the label token one step dimmer than the row label)', async (c) => {
  const p = await page(c, forest([node('a')]), { status: { [sid('a')]: STATUS.running }, activity: { [sid('a')]: ago(OLD) } })
  if (!p) return
  for (const [theme, ink] of Object.entries(REPLY_INK)) {
    await p.call('darkTheme', theme === 'dark')
    const dot = await p.call('laneDot', pid('a'))
    assert.ok(dot, theme + ': a lane StateDot')
    assert.equal(dot.stroke, '2px', theme + ' stroke')
    assert.ok(sameColour(dot.color, await p.call('colour', ink)), theme + ' spinner colour ' + dot.color + ', expected ' + ink)
  }
})

// ------------------------------------------------------------------------------------------------ 3. folded rows
/** A parent per row, its descendants' statuses (all keys under the parent), the expected held summary. */
const HELD_ROWS = Object.freeze([
  Object.freeze({ key: 'hrun', tree: ['k1'], status: { k1: STATUS.running }, held: { running: true, count: null, state: null } }),
  Object.freeze({ key: 'hwait', tree: ['k1'], status: { k1: STATUS.waiting() }, held: { running: false, count: '1', state: S.warning } }),
  Object.freeze({ key: 'hrunwait', tree: ['k1'], status: { k1: { running: true, pending: TREE.pending.question } }, held: { running: false, count: '1', state: S.warning } }),
  Object.freeze({ key: 'hdone', tree: ['k1', 'k2'], status: { k1: STATUS.unread, k2: STATUS.unread }, held: { running: false, count: '2', state: S.done } }),
  Object.freeze({ key: 'herr', tree: ['k1', 'k2'], status: { k1: STATUS.failed, k2: STATUS.unread }, held: { running: false, count: '2', state: S.error } }),
  Object.freeze({ key: 'hmix', tree: ['k1', 'k2', 'k3', 'k1g'], status: { k1: STATUS.running, k2: STATUS.waiting(TREE.pending.planReview), k3: STATUS.failed, k1g: STATUS.unread }, held: { running: true, count: '3', state: S.warning } }),
  Object.freeze({ key: 'hdeep', tree: ['k1', 'k1g'], status: { k1g: STATUS.unread }, held: { running: false, count: '1', state: S.done } }),
  Object.freeze({ key: 'hidle', tree: ['k1'], status: {}, recent: true, held: null }),
])
/** The parent's children: k1 (with k1g below when listed), k2, k3. */
const heldNode = (row) => node(row.key, {}, row.tree.filter((k) => !k.endsWith('g')).map((k) => node(row.key + k, {}, row.tree.includes(k + 'g') ? [node(row.key + k + 'g')] : [])))
caseTest('HELD-DT-01', 'folded summary', 'a folded row shows, before its time, a spinner while a hidden descendant runs (one that waits on DSH\u2019s own request does not, the owner, 2026-12-23) and a count of hidden waiting or unread sessions coloured by the most urgent (warning > error > done); nothing when no hidden session runs or asks; an expanded row shows none', async (c) => {
  const ps = forest(HELD_ROWS.map(heldNode))
  const status = {}
  const activity = {}
  for (const row of HELD_ROWS) {
    activity[sid(row.key)] = ago(OLD)
    for (const k of row.tree) { activity[sid(row.key + k)] = row.recent ? ago(1) : ago(OLD + 1); if (row.status[k]) status[sid(row.key + k)] = row.status[k] }
  }
  const p = await page(c, ps, { status, activity })
  if (!p) return
  let rows = await visible(p)
  for (const row of HELD_ROWS) {
    assert.equal(rows[pid(row.key)].expanded, 'true', row.key + ' precondition: auto-expanded (an active descendant)')
    assert.equal(rows[pid(row.key)].held, null, row.key + ' expanded row shows a summary')
  }
  for (const row of HELD_ROWS) await p.click(pid(row.key), 'twistie')
  rows = await visible(p)
  const seen = HELD_ROWS.map((row) => { const h = rows[pid(row.key)].held; return [row.key, rows[pid(row.key)].expanded, h && { running: h.running, count: h.count, state: h.state }] })
  assert.deepEqual(seen, HELD_ROWS.map((row) => [row.key, 'false', row.held]))
  for (const row of HELD_ROWS.filter((r) => r.held)) assert.equal(rows[pid(row.key)].held.beforeTime, true, row.key + ' summary before the time')
})

// ------------------------------------------------------------------------------------------------ 3. rail
/** First-level branches: own status, descendants and their statuses, the expected corner badge (the own light, else the highest below). */
const RAIL_ROWS = Object.freeze([
  Object.freeze({ key: 'r1', own: STATUS.waiting(), kids: { k: STATUS.running }, badge: S.warning }),
  Object.freeze({ key: 'r2', kids: { k: STATUS.failed, kg: STATUS.unread }, badge: S.done }),
  Object.freeze({ key: 'r3', kids: { kg: STATUS.unread }, badge: S.done }),
  Object.freeze({ key: 'r4', kids: { k: STATUS.running }, badge: S.ongoing }),
  Object.freeze({ key: 'r5', kids: {}, badge: null }),
  Object.freeze({ key: 'r6', own: STATUS.running, kids: { kgg: STATUS.waiting(TREE.pending.question) }, badge: S.ongoing }),
  Object.freeze({ key: 'r7', own: STATUS.unread, kids: { k: STATUS.running }, badge: S.done }),
  Object.freeze({ key: 'r8', own: STATUS.failed, kids: {}, badge: S.done, underDefault: true }),
])
caseTest('RAIL-DT-01', 'badges', 'collapsed sidebar (rail): buttons for main and first-level Projects only (p_default children included, no deeper rows); each icon carries in its seat a corner badge of its own session\u2019s light, else the highest of its descendants\u2019 (running > failed > waiting > unread; changed for the status lights R15, 2026-12-23: it was the most urgent state of the whole branch, own and below alike), none when the branch is idle; main\u2019s from its own state', async (c) => {
  const ps = [defaultProject(), ...forest(RAIL_ROWS.map((r) => node(r.key, r.underDefault ? { parent_project_id: TREE.defaultProject } : {}, [node(r.key + 'k', {}, [node(r.key + 'kg', {}, [node(r.key + 'kgg')])])])))]
  const status = { [TREE.main]: STATUS.waiting() }
  for (const r of RAIL_ROWS) {
    if (r.own) status[sid(r.key)] = r.own
    for (const [k, st] of Object.entries(r.kids)) status[sid(r.key + k)] = st
  }
  const p = await page(c, ps, { status, collapsed: true })
  if (!p) return
  const d = await p.describe()
  assert.equal(d.view, TREE.view.rail, 'the rail view')
  assert.equal(d.rows[0]?.kind, TREE.kind.main, 'main first')
  assert.deepEqual(d.rows.slice(1).map((r) => r.key).sort(), RAIL_ROWS.map((r) => pid(r.key)).sort(), 'first-level rows only')
  for (const r of d.rows) assert.equal(r.tag, 'button', r.key + ' is a button')
  const rows = byKey(d.rows)
  assert.deepEqual(RAIL_ROWS.map((r) => [r.key, rows[pid(r.key)].badge]), RAIL_ROWS.map((r) => [r.key, r.badge]))
  for (const r of RAIL_ROWS.filter((x) => x.badge)) assert.equal(rows[pid(r.key)].badgeInSeat, true, r.key + ' badge in the icon seat')
  assert.equal(rows[TREE.kind.main].badge, S.warning, 'main badge')
})

// ------------------------------------------------------------------------------------------------ 7. theme and hover
/** [label, the saved main-session appearance (null: nothing saved), the theme colour the list shows]. */
const THEMES = Object.freeze([
  ...Object.entries(COLORS).map(([key, hex]) => [key, { icon: 'chat', color: key }, hex]),
  ['custom #0891B2', { icon: 'chat', color: '#0891B2' }, '#0891B2'],
  ['nothing saved', null, TREE.defaultTheme],
])
caseTest('THEME-DT-01', 'theme colour', 'the list reads --fishball-theme from the page (the main session\u2019s saved colour: each preset, a Custom colour, else #EC0A6E) and sets none of its own; it follows each save, and the p_default record\u2019s iconColor never decides it', async (c) => {
  const ps = forest([node('a')])
  const p = await page(c, ps)
  if (!p) return
  for (const [label, saved, hex] of THEMES) {
    await p.appearance(saved)
    for (const iconColor of [undefined, ...Object.keys(SEED)]) {
      await p.deliver([defaultProject(iconColor ? { iconColor } : {}), ...ps])
      const { theme, ownTheme } = await p.describe()
      assert.deepEqual([theme.toLowerCase(), ownTheme], [hex.toLowerCase(), ''], label + ', p_default ' + iconColor)
    }
  }
})

caseTest('HOVER-EP-01', 'rule', 'the page\u2019s stylesheet holds a .fishball-session:hover rule whose background is color-mix(in srgb,var(--fishball-row-tint) 30%,var(--fishball-row-bg))', async (c) => {
  const p = await page(c, forest([node('a')]))
  if (!p) return
  const rules = (await p.call('rules')).filter((r) => r.selector.includes(HOVER.selector))
  assert.ok(rules.some((r) => squash(r.text).includes(squash(HOVER.background))), 'no hover rule with the mix: ' + show(rules))
})

for (const [label, saved] of [['default theme', { icon: 'fishball', color: 'magenta' }], ['blue theme', { icon: 'fishball', color: 'blue' }]]) {
  caseTest('HOVER-EP-02', label, label + ': a hovered row (an ordinary one and the current one) paints its own background mixed with 30% of the theme colour; no element or pseudo-element layer is added', async (c) => {
    const ps = [defaultProject(), ...forest([node('a'), node('b')])]
    const p = await page(c, ps, { activity: { [sid('a')]: ago(1), [sid('b')]: ago(2) } })
    if (!p) return
    await p.appearance(saved)
    await p.click(pid('b'))
    assert.equal((await p.row(pid('b'))).current, 'true', 'precondition: b current')
    const theme = (await p.describe()).theme
    assert.equal(theme.toLowerCase(), COLORS[saved.color].toLowerCase(), 'precondition: the theme')
    for (const key of [pid('a'), pid('b')]) {
      const before = await p.call('background', key)
      const layers = await p.call('layers', key)
      await p.hover(key)
      const hovered = await p.call('background', key)
      const expected = await p.call('colour', 'color-mix(in srgb, ' + theme + ' 30%, ' + before + ')')
      assert.ok(sameColour(hovered, expected), key + ' hovered ' + hovered + ', expected ' + expected + ' (own ' + before + ', theme ' + theme + ')')
      assert.deepEqual(await p.call('layers', key), layers, key + ' gained a layer on hover')
    }
  })
}

/** Each light's outline ink (docs/design/sidebar-status-lights/PLAN.md, Presentation): replying, failed, needs an answer, unread. */
const OUTLINE = Object.freeze({
  light: Object.freeze({ reply: '#465264', failed: '#B51C36', answer: '#765000', unread: '#006F40' }),
  dark: Object.freeze({ reply: '#D1D7E0', failed: '#FF858E', answer: '#FFD455', unread: '#4DDF99' }),
})
/** Custom colours at every corner and middle of the RGB cube: black, white, pure red, green, blue, yellow and the rest. */
const EXTREMES = Object.freeze(['00', '80', 'ff'].flatMap((r) => ['00', '80', 'ff'].flatMap((g) => ['00', '80', 'ff'].map((b) => '#' + r + g + b))))
for (const scheme of Object.keys(OUTLINE)) for (const width of [undefined, 767]) {
  const where = scheme + (width ? ', drawer' : '')
  caseTest('HOVER-BVA-01', where, '(' + where + ') whatever the Custom colour (' + EXTREMES.length + ' over the RGB cube, its corners included), every light keeps ' + WCAG.shape + ':1 on a hovered ordinary and current row, and --fishball-theme stays the owner\u2019s colour; each preset\u2019s hover fill stays exactly 30% of it', async (c) => {
    const p = await page(c, forest([node('a')]), { width })
    if (!p) return
    if (width) await p.toggleSidebar()
    await p.call('darkTheme', scheme === 'dark')
    const low = []
    for (const key of [TREE.kind.main, pid('a')]) {
      await p.appearance({ icon: 'chat', color: 'slate' })
      const rest = await p.call('background', key)
      await p.hover(key)
      for (const [color, hex] of [...Object.entries(COLORS), ...EXTREMES.map((custom) => [custom, custom])]) {
        await p.appearance({ icon: 'chat', color })
        assert.equal((await p.describe()).theme.toLowerCase(), hex.toLowerCase(), color + ': the theme colour')
        const fill = backdrop(await p.call('ground', key))
        for (const [light, ink] of Object.entries(OUTLINE[scheme])) { const ratio = contrast(parseColour(ink), fill); if (ratio < WCAG.shape) low.push([key, color, light, ratio.toFixed(2)]) }
        if (color === hex) continue
        const want = await p.call('colour', 'color-mix(in srgb, ' + hex + ' 30%, ' + rest + ')')
        assert.equal(await p.call('background', key), want, key + ' ' + color + ': the preset\u2019s hover fill')
      }
    }
    assert.deepEqual(low, [], 'lights under ' + WCAG.shape + ':1')
  })
}

/** DSH's own row fills; a missing token would make every comparison below pass on transparent. */
const FILL = Object.freeze({ hover: 'var(--dsw-alias-interactive-bg-hover)', active: 'var(--dsw-alias-interactive-bg-active)' })
for (const dark of [false, true]) {
  caseTest('HOVER-ST-01', dark ? 'dark' : 'light', '(' + (dark ? 'dark' : 'light') + ') a delayed settings answer: until the saved look is known the hovered current row keeps DSH\u2019s active fill and a hovered ordinary row takes DSH\u2019s hover fill, with no theme colour; the answer then tints both with the saved colour, never the default one', async (c) => {
    const p = await page(c, forest([node('a')]), { heldSettings: true })
    if (!p) return
    await p.call('darkTheme', dark)
    const fills = { hover: await p.call('colour', FILL.hover), active: await p.call('colour', FILL.active) }
    assert.ok(Object.values(fills).every((fill) => channels(fill)?.[3] > 0) && fills.hover !== fills.active, 'precondition: DSH\u2019s fills: ' + show(fills))
    assert.equal((await p.describe()).theme, '', 'precondition: no theme colour yet')
    const rows = [[TREE.kind.main, fills.active, fills.active], [pid('a'), 'rgba(0, 0, 0, 0)', fills.hover]]
    for (const [key, rest, waiting] of rows) {
      assert.equal(await p.call('background', key), rest, key + ' at rest')
      await p.hover(key)
      assert.equal(await p.call('background', key), waiting, key + ' hovered while waiting')
    }
    await p.answerSettings({ icon: 'rocket', color: 'violet' })
    for (const [key, rest] of rows) {
      await p.hover(key)
      const want = await p.call('colour', 'color-mix(in srgb, ' + COLORS.violet + ' 30%, ' + rest + ')')
      assert.ok(sameColour(await p.call('background', key), want), key + ' hovered once answered, want ' + want)
    }
  })
}

// ------------------------------------------------------------------------------------------------ 8. narrow
/**
 * [viewport, DSH drawer, Fishball bottom bar] around DSH's drawer edge and 480. The requirement says 768px or below;
 * DSH's own AppFrame makes the drawer below 768px (narrow-frame.mjs hostState), and that mode is DSH's, so the
 * drawer side of the edge is 767px here; 768px itself is DSH's rail (NARROW-BVA-02).
 */
const WIDTHS = Object.freeze([[767, true, false], [481, true, false], [480, true, true], [390, true, true]])
const reachable = (panel) => panel.present && panel.shown && panel.onScreen && !panel.inert
for (const [width, , bar] of WIDTHS) {
  caseTest('NARROW-BVA-01', width + 'px', width + 'px: closed, the list is not reachable' + (bar ? ' (the bottom bar holds no list)' : '') + '; the open drawer holds the list view with the tree under the same rules (rows, step, a triangle folds)', async (c) => {
    const ps = forest([node('a', {}, [node('a1')]), node('b')])
    const p = await page(c, ps, { width, activity: { [sid('a1')]: ago(1), [sid('b')]: ago(2) } })
    if (!p) return
    const closed = await p.call('panel')
    assert.equal(reachable(closed), false, 'the list is reachable while closed: ' + show(closed))
    await p.toggleSidebar()
    const open = await p.call('panel')
    assert.ok(reachable(open), 'the open drawer shows the list: ' + show(open))
    assert.equal(open.view, TREE.view.list, 'list view in the drawer')
    assert.equal(open.hit, true, 'the first tree row is hit-testable')
    const d = await p.describe()
    assert.equal(d.step, '12')
    assert.deepEqual(d.rows.filter((r) => r.role === 'treeitem').map((r) => [r.key, r.level]), [[pid('a'), '1'], [pid('a1'), '2'], [pid('b'), '1']])
    await p.click(pid('a'), 'twistie')
    assert.equal((await p.row(pid('a'))).expanded, 'false', 'the triangle folds in the drawer')
  })
}
for (const width of [768, 769]) {
  caseTest('NARROW-BVA-02', width + 'px', width + 'px (not DSH\u2019s drawer, below 1024px): DSH\u2019s rail; the list root is the rail view', async (c) => {
    const p = await page(c, forest([node('a')]), { width })
    if (!p) return
    assert.equal((await p.call('panel')).view, TREE.view.rail)
  })
}

// ------------------------------------------------------------------------------------------------ 9. no small print
caseTest('PRINT-EP-01', 'visible text', 'every visible text piece of the list is a title or datum: the list title, main\u2019s label, a name, a time, a held count or a starting / start-failed word (screen-reader-only text excluded; a waiting word is no longer one, status lights 2026-12-23)', async (c) => {
  const ps = forest([node('a', {}, [node('a1'), node('a2')]), node('g', { projectSessionId: null }, [node('g1')]), node('s', { projectSessionStatus: TREE.projectStatus.starting }), node('f', { projectSessionStatus: TREE.projectStatus.failed }), node('w')])
  const p = await page(c, ps, { activity: { [sid('a1')]: ago(1), [sid('a2')]: ago(30), [sid('g1')]: ago(2), [sid('w')]: ago(3) }, status: { [sid('w')]: STATUS.waiting(), [sid('a2')]: STATUS.unread, [sid('a1')]: STATUS.running } })
  if (!p) return
  await p.click(pid('a'), 'twistie')
  const allowed = new Set(Object.values(TREE.copy.en))
  const extra = (await p.call('texts')).filter((t) => !(t.inName || t.inTime || t.inHeld || allowed.has(t.text)))
  assert.deepEqual(extra.map((t) => t.text), [], 'explanatory text shown')
})
