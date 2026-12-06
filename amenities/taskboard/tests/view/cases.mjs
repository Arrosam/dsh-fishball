/**
 * The header corner and Settings (TBV-*; the user's U1–U7 of 2026-11-29, C §4; DIR: the gear is on Home only): Home's
 * icon-only gear opens Settings (the auto-update model picker, Resume while paused, the privacy note, no review or judge
 * control), whose one icon-only Back returns Home. Rendered: the corner (BVA 360 / 320 px) and the gear's look at rest
 * vs hovered or focused (DT theme × pseudo state).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, textOf } from 'fishball-test-helpers/react-shim'
import { parseColour } from 'fishball-test-helpers/wcag'
import { BOUND, COPY, DIR, HARNESS, HOME, HOOK, PSEUDO, R3, THEME, V3 } from './constants.mjs'
import { board, boardTab, inChromium, task } from './page.mjs'
import { evidence, show, tr } from './board-readers.mjs'

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance
/** The tab at Home with two tasks (paused: the board's pause view). */
async function onHome(c, { lang, paused = null } = {}) {
  const tab = await boardTab(c, { open: null, lang })
  await tab.deliver({ ...board([task(1), task(2)]), paused })
  assert.equal(tab.byAttr(HOME.hook.sticky).length, 1, 'precondition: Home is drawn')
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
const names = (nodes) => nodes.map((b) => textOf(b).trim() || String(b.props[HOOK.ariaLabel] ?? ''))

/**
 * Page-side (plain source): the corner control [data-fishball-action=arg.action]'s box, the screen root's content box
 * (padding and border excluded), the header row (the control's nearest ancestor holding the screen's h2) and that h2's
 * box; the control's computed colour and background.
 */
function cornerProbe(arg) {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }
  const el = document.querySelector('[data-fishball-action="' + arg.action + '"]')
  if (!el) return { missing: arg.action }
  const root = document.querySelector('[data-fishball-taskboard]')
  const [rs, rb] = [getComputedStyle(root), box(root)]
  const content = { left: rb.left + parseFloat(rs.paddingLeft) + parseFloat(rs.borderLeftWidth), right: rb.right - parseFloat(rs.paddingRight) - parseFloat(rs.borderRightWidth) }
  let header = el.parentElement
  while (header && header !== root && !header.querySelector('h2')) header = header.parentElement
  const heading = header?.querySelector('h2')
  const s = getComputedStyle(el)
  return { control: box(el), root: content, header: header ? box(header) : null, heading: heading ? box(heading) : null, color: s.color, bg: s.backgroundColor }
}

export function registerCornerCases() {
  after(stopBrowser)

  caseTest('TBV-UC-01', 'gear', '(DIR) Home\'s title bar is the fish and "' + DIR.copy.title + '" in the cockpit band, with no directory, Back or Delete project; one icon-only gear [data-fishball-action=settings] there (aria-label and tooltip "' + COPY.settings + '", svg, no visible text); no text button ' + show(COPY.forbiddenButtons), async (c) => {
    const tab = await onHome(c)
    const band = tab.byAttr(HOME.hook.sticky)[0]
    assert.ok(tab.walk().some(({ node }) => node.tag === HOOK.svg && contains(band, node)) && textOf(band).includes(DIR.copy.title), 'the fish and the title: ' + textOf(band).slice(0, 120))
    assert.deepEqual([tab.byAttr(V3.hook.breadcrumb).length, back(tab).length, tab.action(DIR.action.deleteProject).length], [0, 0, 0], 'no directory, Back or Delete project on Home')
    assert.ok(gear(tab)[0] && contains(band, gear(tab)[0]), 'the gear sits in Home\'s cockpit band')
    await assertIconOnly(tab, gear(tab), COPY.settings, 'the settings gear')
    assert.deepEqual(names(tab.buttons()).filter((n) => COPY.forbiddenButtons.includes(n)), [], 'forbidden text buttons')
  })
  caseTest('TBV-ST-01', 'Home → Settings → Home', 'the gear opens [data-fishball-settings] (paused board): the model picker and Resume, no "' + COPY.imported + '", no [data-fishball-review], no "' + COPY.judge + '"; its one back control is icon-only "Back", which returns to Home', async (c) => {
    const tab = await onHome(c, { paused: { reason: 'owner-stop', at: 1 } })
    await openSettings(tab)
    const screen = [settingsScreen(tab)]
    assert.equal(tab.byAttr(HOOK.updaterModel, undefined, screen).length, 1, 'the auto-update model picker')
    const buttons = names(tab.buttons(screen))
    assert.ok(buttons.includes(COPY.resume) && !buttons.includes(COPY.imported), 'Resume, no imported tasks: ' + show(buttons))
    assert.equal(tab.byAttr(HOOK.review).length, 0, 'a [' + HOOK.review + '] control in settings')
    assert.ok(!tab.text().includes(COPY.judge), 'settings mentions "' + COPY.judge + '"')
    await assertIconOnly(tab, back(tab), COPY.back, 'the settings back button')
    assert.deepEqual(names(backControls(tab)), [COPY.back], 'one back control')
    await tab.press(back(tab)[0], 'back button')
    assert.deepEqual([tab.byAttr(HOME.hook.sticky).length, settingsScreen(tab), gear(tab).length], [1, undefined, 1], 'Home again')
  })
  // R3-P2 (the owner, 2026-12-06): the auto-update's privacy note says the bound procedure step goes to the model too
  // (auto-update.test.mjs R3-P2-updater checks the request itself), in both locales.
  for (const lang of Object.keys(R3.stepDisclosure)) {
    caseTest('R3-P2-updater', 'disclosure ' + lang, '(' + lang + ') the settings screen\'s auto-update privacy note names the bound procedure step: "' + R3.stepDisclosure[lang] + '"', async (c) => {
      const tab = await onHome(c, { lang })
      await openSettings(tab)
      assert.ok(textOf(settingsScreen(tab)).includes(R3.stepDisclosure[lang]), 'the note: ' + textOf(settingsScreen(tab)))
    })
  }

  // ------------------------------------------------------------------ rendered: U3 the gear's corner; DIR Back starts the title bar
  /** U3: the gear's right edge at the content's, its top at the header row, not below the heading, with a size. */
  function cornerViolations(p) {
    const out = []
    if (!near(p.control.right, p.root.right, BOUND.cornerPx)) out.push('gear right ' + p.control.right + ', content right ' + p.root.right)
    if (!p.header) out.push('the gear has no header row')
    else if (!near(p.control.top, p.header.top, BOUND.cornerPx)) out.push('gear top ' + p.control.top + ', header row top ' + p.header.top)
    if (p.heading && p.control.top > p.heading.bottom) out.push('gear top ' + p.control.top + ' below the heading ' + p.heading.bottom)
    if (!(p.control.width > 0 && p.control.height > 0)) out.push('the gear has no size: ' + show(p.control))
    return out
  }
  /** DIR (the owner, 2026-12-05): Back's left edge at the content's, the directory nav after it on the same row. */
  function startViolations(p, nav) {
    const out = []
    if (!near(p.control.left, p.root.left, BOUND.cornerPx)) out.push('back left ' + p.control.left + ', content left ' + p.root.left)
    if (!nav) out.push('back: no directory nav')
    else {
      if (nav.left < p.control.right - BOUND.samePx) out.push('the nav starts at ' + nav.left + ', before Back\'s right edge ' + p.control.right)
      if (nav.top > p.control.bottom || nav.bottom < p.control.top) out.push('the nav ' + show(nav) + ' is not on Back\'s row ' + show(p.control))
    }
    if (!(p.control.width > 0 && p.control.height > 0)) out.push('back has no size: ' + show(p.control))
    return out
  }
  for (const width of BOUND.widths) {
    tr('TBV-BVA-01', width + ' px', 'at a ' + width + ' px tab Home\'s gear is in the header\'s top-right corner (±' + BOUND.cornerPx + ' px); Settings\' Back starts its title bar with the directory nav after it on the same row', async (c) => {
      const tab = await onHome(c)
      const shoot = (name) => (width === BOUND.tabPx ? evidence(name) : null)
      const probe = (action, shot) => inChromium(tab, { theme: THEME.light, width }, async (page) => {
        const p = await page.evaluate(cornerProbe, { action })
        if (shot) await page.screenshot(shot)
        return action === HOOK.backAction ? { ...p, nav: await page.box('[' + V3.hook.breadcrumb + ']') } : p
      })
      const g = await probe(HOOK.settingsAction, shoot(HARNESS.evidence.board))
      await openSettings(tab)
      const b = await probe(HOOK.backAction, shoot(HARNESS.evidence.settings))
      assert.ok(!g.missing && !b.missing, 'not drawn: ' + show([g, b]))
      assert.deepEqual([...cornerViolations(g), ...startViolations(b, b.nav)], [], 'gear ' + show(g.control) + ' back ' + show(b.control) + ' nav ' + show(b.nav))
    })
  }
  // ------------------------------------------------------------------ rendered: U7 quiet until hovered
  for (const theme of [THEME.light, THEME.dark]) {
    for (const state of PSEUDO) {
      tr('TBV-DT-01', theme.id + ' :' + state, theme.id + ': the gear\'s computed colour or background at rest differs from its :' + state + ' one (forced with CSS.forcePseudoState)', async (c) => {
        const tab = await onHome(c)
        const [rest, forced] = await inChromium(tab, { theme, width: BOUND.tabPx }, async (page) => {
          const a = await page.evaluate(cornerProbe, { action: HOOK.settingsAction })
          await page.forcePseudo('[' + HOOK.action + '="' + HOOK.settingsAction + '"]', [state])
          return [a, await page.evaluate(cornerProbe, { action: HOOK.settingsAction })]
        })
        const same = (x, y) => { const a = parseColour(x); const b = parseColour(y); return ['r', 'g', 'b', 'a'].every((k) => near(a[k], b[k], BOUND.channel)) }
        assert.ok(!(same(rest.color, forced.color) && same(rest.bg, forced.bg)), 'the gear looks the same at rest and :' + state + ': colour ' + rest.color + ', background ' + rest.bg)
      })
    }
  }
}
