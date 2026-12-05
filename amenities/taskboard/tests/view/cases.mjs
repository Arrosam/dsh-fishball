/**
 * The Task board tab's header corner (TBV-*; tests/USE-CASES.md "View: the header corner"), from the
 * user's requirements U1–U7 of 2026-11-29 and C §4 alone. page.mjs says how the tab is drawn and measured.
 * Techniques: UC (the gear), EP (forbidden controls, settings content), ST (board → settings → board),
 * (V3: the old "summary → task list" adjacency row TBV-EP-02 is superseded by the sticky breadcrumb + summary unit,
 * view/project-cases.mjs)
 * BVA (tab widths 360 / 320 px), DT (pseudo state × theme for U7).
 * The task detail and Edit rows (TBV-UC-02, TBV-ST-02, TBV-BVA-02) were withdrawn with those screens (the
 * lead's requirements of 2026-11-30, A 1 and A 4: the board is read-only and a task never opens).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { BROWSER, chromeBinary, stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, textOf } from 'fishball-test-helpers/react-shim'
import { parseColour } from 'fishball-test-helpers/wcag'
import { BOUND, COPY, DIR, FIXTURE, HARNESS, HOOK, PSEUDO, R3, THEME } from './constants.mjs'
import { board, boardTab, cornerProbe, inChromium, task } from './page.mjs'

const show = (v) => JSON.stringify(v)
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance
/** A rendered row: skipped, saying so, where no Chromium exists. */
const tr = (id, row, title, fn) => caseTest(id, row, title, async (c) => {
  if (!chromeBinary()) { c.skip(BROWSER.skipNoChrome); return }
  await fn(c)
})

/**
 * The tab at Home with one board delivered on the page stream (two tasks; the first's title optionally long). Updated,
 * DIR: the Settings gear is on Home only, so the corner rows start at Home (was the Default Project).
 */
async function onBoard(c, { title, lang } = {}) {
  const tab = await boardTab(c, { open: null, lang })
  await tab.deliver(board([task(1, title ? { title } : {}), task(2)]))
  assert.ok(tab.byAttr(DIR.hook.sticky).length === 1, 'precondition: Home is drawn: ' + tab.text().slice(0, 300))
  return tab
}
const gear = (tab) => tab.action(HOOK.settingsAction)
const back = (tab) => tab.action(HOOK.backAction)
const settingsScreen = (tab) => tab.byAttr(HOOK.settingsScreen)[0]
const openSettings = async (tab) => { await tab.press(gear(tab)[0], 'settings gear'); assert.ok(settingsScreen(tab), 'precondition: the settings screen opened') }

/** U1/U2: one icon-only button: aria-label `label`, svg content, no visible text; its tooltip on hover reads `label`. */
async function assertIconOnly(tab, nodes, label, what) {
  assert.equal(nodes.length, 1, what + ': exactly one, found ' + nodes.length)
  const [button] = nodes
  assert.equal(button.tag, HOOK.button, what + ' is a <button>')
  assert.equal(button.props[HOOK.ariaLabel], label, what + ' aria-label')
  assert.ok(tab.walk().some(({ node }) => node.tag === HOOK.svg && contains(button, node)), what + ' holds an svg icon')
  assert.equal(textOf(button).trim(), '', what + ' shows visible text: ' + show(textOf(button)))
  await tab.hover(button)
  const tips = tab.all().filter((n) => n.props.role === HOOK.tooltipRole)
  assert.ok(tips.some((n) => textOf(n).trim() === label), what + ': no tooltip "' + label + '" on hover: ' + show(tips.map(textOf)))
}
/** U2: the back controls of a screen: [data-fishball-action=back] and any button named or reading "back". */
const backControls = (tab) => tab.buttons().filter((b) => b.props[HOOK.action] === HOOK.backAction || COPY.backWord.test(String(b.props[HOOK.ariaLabel] ?? '')) || COPY.backWord.test(textOf(b)))
/** Back at Home: the tab's root, the cockpit band and the gear drawn, no settings screen (there is no edit mode any more, A 1). */
function assertBoard(tab, why) {
  assert.ok(tab.root(), why + ': the tab root is drawn')
  assert.equal(tab.byAttr(DIR.hook.sticky).length, 1, why + ': Home\'s cockpit band is drawn')
  assert.equal(settingsScreen(tab), undefined, why + ': the settings screen is gone')
  assert.equal(gear(tab).length, 1, why + ': the gear is back')
}

export function registerCornerCases() {
  after(stopBrowser)

  // ------------------------------------------------------------------ U1: the gear
  caseTest('TBV-UC-01', 'gear', '(updated, DIR: Home only) Home has one icon-only [data-fishball-action=settings] in its cockpit band: aria-label and tooltip "Task board settings", svg content, no visible text', async (c) => {
    const tab = await onBoard(c)
    const [button] = gear(tab)
    assert.ok(button, 'no settings gear on Home')
    assert.ok(contains(tab.byAttr(DIR.hook.sticky)[0], button), 'the gear sits in Home\'s cockpit band')
    await assertIconOnly(tab, gear(tab), COPY.settings, 'the settings gear')
  })
  for (const label of COPY.forbiddenButtons) {
    caseTest('TBV-EP-01', label, `no text button labelled "${label}" anywhere on the board screen`, async (c) => {
      const tab = await onBoard(c)
      const found = tab.buttons().filter((b) => textOf(b).trim() === label || b.props[HOOK.ariaLabel] === label)
      assert.deepEqual(found.map((b) => textOf(b).trim() || b.props[HOOK.ariaLabel]), [], 'a "' + label + '" button on the board screen')
    })
  }
  // ------------------------------------------------------------------ U2, U6: settings and its way back
  caseTest('TBV-ST-01', 'board → settings → board', '(updated, DIR: "Back") pressing the gear opens [data-fishball-settings]; its one back control is icon-only [data-fishball-action=back] "Back"; pressing it returns to Home', async (c) => {
    const tab = await onBoard(c)
    await openSettings(tab)
    await assertIconOnly(tab, back(tab), COPY.back, 'the settings back button')
    assert.deepEqual(backControls(tab).map((b) => b.props[HOOK.ariaLabel] ?? textOf(b)), [COPY.back], 'the settings screen has more than one back control')
    await tab.press(back(tab)[0], 'back button')
    assertBoard(tab, 'after Back')
  })
  // R3-P2 (the owner's decision of 2026-12-06, relayed by the lead): the auto-update's privacy note says the bound
  // procedure step goes to the model too (auto-update.test.mjs R3-P2-updater checks the request itself), in both locales.
  for (const lang of Object.keys(R3.stepDisclosure)) {
    caseTest('R3-P2-updater', 'disclosure ' + lang, '(' + lang + ') the settings screen\'s auto-update privacy note names the bound procedure step: "' + R3.stepDisclosure[lang] + '"', async (c) => {
      const tab = await onBoard(c, { lang })
      await openSettings(tab)
      const text = textOf(settingsScreen(tab))
      assert.ok(text.includes(R3.stepDisclosure[lang]), 'the note: ' + text)
    })
  }
  caseTest('TBV-EP-03', 'settings content', 'settings holds the auto-update model picker [data-fishball-updater-model] and no review or judge control (no [data-fishball-review], no text "Turn-end judge")', async (c) => {
    const tab = await onBoard(c)
    await openSettings(tab)
    const screen = [settingsScreen(tab)]
    assert.equal(tab.byAttr(HOOK.updaterModel, undefined, screen).length, 1, 'no auto-update model picker in settings')
    assert.equal(tab.byAttr(HOOK.review).length, 0, 'a [' + HOOK.review + '] control in settings')
    assert.ok(!tab.text().includes(COPY.judge), 'settings mentions "' + COPY.judge + '"')
  })

  // ------------------------------------------------------------------ U3: the gear's corner; DIR: Back starts the title bar (rendered)
  /** U3's corner clauses for one probe; the list of those broken. */
  function cornerViolations(p, what) {
    const out = []
    if (!near(p.control.right, p.root.right, BOUND.cornerPx)) out.push(`${what} right ${p.control.right}, screen content right ${p.root.right} (±${BOUND.cornerPx})`)
    if (!p.header) out.push(what + ' has no header row')
    else if (!near(p.control.top, p.header.top, BOUND.cornerPx)) out.push(`${what} top ${p.control.top}, header row top ${p.header.top} (±${BOUND.cornerPx})`)
    if (p.heading && p.control.top > p.heading.bottom) out.push(`${what} top ${p.control.top} is below the heading's bottom ${p.heading.bottom}`)
    if (!(p.control.width > 0 && p.control.height > 0)) out.push(what + ' has no size: ' + show(p.control))
    return out
  }
  /**
   * DIR (the owner, 2026-12-05; supersedes U3's "Back in the gear's spot"): a child screen's Back starts its title bar —
   * its left edge at the screen's content left edge (±BOUND.cornerPx), the directory nav after it on the same row.
   */
  function startViolations(p, what) {
    const out = []
    if (!near(p.control.left, p.root.left, BOUND.cornerPx)) out.push(`${what} left ${p.control.left}, screen content left ${p.root.left} (±${BOUND.cornerPx})`)
    if (!p.nav) out.push(what + ': no directory nav')
    else {
      if (p.nav.left < p.control.right - BOUND.samePx) out.push(`the nav starts at ${p.nav.left}, before ${what}'s right edge ${p.control.right}`)
      if (p.nav.top > p.control.bottom || p.nav.bottom < p.control.top) out.push(`the nav ${show(p.nav)} is not on ${what}'s row ${show(p.control)}`)
    }
    if (!(p.control.width > 0 && p.control.height > 0)) out.push(what + ' has no size: ' + show(p.control))
    return out
  }
  /** Page-side: the box of the directory nav (plain source). */
  const navProbe = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } }
  const probe = (tab, width, action, shot) => inChromium(tab, { theme: THEME.light, width }, async (page) => {
    const p = await page.evaluate(cornerProbe, { action })
    if (shot) await page.screenshot(shot)
    return p
  })
  const evidence = (name) => (process.env[HARNESS.evidenceEnv] ? path.join(process.env[HARNESS.evidenceEnv], name) : null)
  for (const width of BOUND.widths) {
    tr('TBV-BVA-01', width + ' px', `(updated, DIR) at a ${width} px tab Home's gear is in the header's top-right corner (right edge ±${BOUND.cornerPx} px of the screen's content edge, top at the header row); Settings' Back starts its title bar (left edge ±${BOUND.cornerPx} px of the content edge) with the directory nav after it on the same row`, async (c) => {
      const tab = await onBoard(c)
      const shoot = width === BOUND.tabPx
      const g = await probe(tab, width, HOOK.settingsAction, shoot && evidence(HARNESS.evidence.board))
      await openSettings(tab)
      const b = await probe(tab, width, HOOK.backAction, shoot && evidence(HARNESS.evidence.settings))
      const nav = await inChromium(tab, { theme: THEME.light, width }, (page) => page.evaluate(navProbe, '[' + DIR.hook.breadcrumb + ']'))
      assert.ok(!g.missing && !b.missing, 'not drawn: ' + show([g, b]))
      assert.deepEqual([...cornerViolations(g, 'gear'), ...startViolations({ ...b, nav }, 'settings back')], [], 'gear ' + show(g.control) + ' back ' + show(b.control) + ' nav ' + show(nav))
    })
  }

  // ------------------------------------------------------------------ U7: quiet until hovered (rendered)
  for (const theme of [THEME.light, THEME.dark]) {
    for (const state of PSEUDO) {
      tr('TBV-DT-01', theme.id + ' :' + state, `${theme.id}: the gear's computed colour or background at rest differs from its :${state} one (forced with CSS.forcePseudoState)`, async (c) => {
        const tab = await onBoard(c)
        const selector = '[' + HOOK.action + '="' + HOOK.settingsAction + '"]'
        const [rest, forced] = await inChromium(tab, { theme, width: BOUND.tabPx }, async (page) => {
          const a = await page.evaluate(cornerProbe, { action: HOOK.settingsAction })
          await page.forcePseudo(selector, [state])
          return [a, await page.evaluate(cornerProbe, { action: HOOK.settingsAction })]
        })
        const same = (x, y) => { const a = parseColour(x); const b = parseColour(y); return ['r', 'g', 'b', 'a'].every((k) => near(a[k], b[k], BOUND.channel)) }
        assert.ok(!(same(rest.color, forced.color) && same(rest.bg, forced.bg)), `the gear looks the same at rest and :${state}: colour ${rest.color}, background ${rest.bg}`)
      })
    }
  }
}