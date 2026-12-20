/**
 * FOOTER-LOGO rows (README.md "FOOTER-LOGO"): on the Fishball page, fishball-page's return-to-main control draws
 * the logo theme's mark instead of always DSH's whale, and follows core's brandStyle setting live. Re-baselined
 * (sidebar Project sessions, 2026-12-20): the "Fishball" footer entry (fishball-page.return) is gone; the control
 * is now the main row of the page's Project sessions list (the button
 * [data-fishball-session-kind="main"][data-fishball-nav="fishball"]); since the lower-half placement that list is
 * mounted from the page's sidebar.footer.action entry fishball-page.sessions with its owner prop {wide}, and
 * these rows check its icon
 * (configForms 'fishball-core'): 'deepseek' -> DSH's FishLogo primitive; 'fishball', absent or anything
 * else -> Fishball's fish (<svg viewBox="0 0 24 24">, body filled currentColor, eye filled #EC0A6E) and no
 * FishLogo. Size: 16 in the wide sidebar row (owner prop wide true), 18 in the rail / bar (wide false).
 * Expectations are the lead's relayed requirement (2026-12-09); fishball-page's client is not read.
 *
 * Techniques: EP (stored brandStyle: fishball / deepseek / absent / unknown / other case / non-string),
 * BVA (the owner prop wide true / false -> 16 / 18, per theme, and a live wide -> rail -> wide re-render),
 * state transitions (fishball -> deepseek -> fishball and deepseek -> unknown, live through the form's
 * subscribe notification, with no slot re-registration; <html data-fishball-page-brand> follows each step).
 * Level: fishball-page's real client in navPage (avatar.mjs's avatarPage and its ConfigForm stand-in), with
 * the slot's owner props and brand-shell's FishLogo drawing (which records the size the page passed).
 */
import assert from 'node:assert/strict'
import { findAll } from 'fishball-test-helpers/react-shim'
import { AVATAR, DSH_MARK, FOOTER_LOGO, THEME } from '../support/brand.mjs'
import { withFishLogo } from '../support/brand-shell.mjs'
import { avatarPage } from './avatar.mjs'

const show = (v) => JSON.stringify(v)
const WIDTHS = Object.freeze([['wide', true], ['rail', false]])
const sizeOf = (wide) => (wide ? FOOTER_LOGO.size.wide : FOOTER_LOGO.size.rail)

/** One Fishball page whose footer actions get the owner prop 'wide'. */
const footerPage = (c, style, wide) => avatarPage(c, { style, page: { owner: { [FOOTER_LOGO.slot]: { wide } }, react: withFishLogo } })

/** The page's one main row (the return-to-main control of its Project sessions list), with the button's subtree. */
function footerButton(p) {
  const footer = p.page.log.registrations.filter((r) => r.name === FOOTER_LOGO.slot).map((r) => r.id)
  assert.deepEqual(footer, [FOOTER_LOGO.entryId], 'the footer action entries (the retired ' + FOOTER_LOGO.retiredEntryId + ' must be gone)')
  const buttons = p.page.nodes().filter((n) => n.tag === 'button' && String(n.props[FOOTER_LOGO.kindHook]) === FOOTER_LOGO.kind)
  assert.equal(buttons.length, 1, buttons.length + ' button[' + FOOTER_LOGO.kindHook + '="' + FOOTER_LOGO.kind + '"] (the main row)')
  assert.equal(String(buttons[0].props[FOOTER_LOGO.hook]), FOOTER_LOGO.value, 'the main row carries ' + FOOTER_LOGO.hook + '="' + FOOTER_LOGO.value + '"')
  return findAll(buttons, () => true)
}

/** Fishball's fish at 'size': one svg, viewBox 0 0 24 24, the body (currentColor) and the eye (#EC0A6E), no FishLogo. */
function assertFish(nodes, size, why) {
  assert.deepEqual(nodes.filter((n) => n.props['data-primitive'] === DSH_MARK.primitive).map((n) => n.tag), [], why + ': DSH\'s FishLogo is drawn')
  const svgs = nodes.filter((n) => n.tag === 'svg')
  assert.equal(svgs.length, 1, why + ': ' + svgs.length + ' svg elements, one expected')
  const [svg] = svgs
  assert.equal(svg.props.viewBox, AVATAR.fish.viewBox, why + ': viewBox')
  assert.deepEqual([String(svg.props.width), String(svg.props.height)], [String(size), String(size)], why + ': the fish is not sized ' + size)
  const paths = findAll([svg], (n) => n.tag === 'path').map((n) => [n.props.d, String(n.props.fill).toUpperCase()])
  assert.ok(paths.some(([d, fill]) => d === AVATAR.fish.body && fill === FOOTER_LOGO.bodyFill.toUpperCase()), why + ': no fish body filled ' + FOOTER_LOGO.bodyFill + ': ' + show(paths))
  assert.ok(paths.some(([d, fill]) => d === AVATAR.fish.eye && fill === FOOTER_LOGO.eyeFill.toUpperCase()), why + ': no eye filled ' + FOOTER_LOGO.eyeFill + ': ' + show(paths))
}
/** DSH's FishLogo primitive at 'size' as the only drawing; no fish body or eye. */
function assertDsh(nodes, size, why) {
  const logos = nodes.filter((n) => n.props['data-primitive'] === DSH_MARK.primitive)
  assert.deepEqual(logos.map((n) => String(n.props[DSH_MARK.sizeHandle])), [String(size)], why + ': DSH\'s FishLogo is not drawn once at size ' + size)
  assert.equal(nodes.filter((n) => n.tag === 'svg').length, 1, why + ': another svg beside FishLogo')
  const fish = nodes.filter((n) => n.tag === 'path' && [AVATAR.fish.body, AVATAR.fish.eye].includes(n.props.d))
  assert.deepEqual(fish.map((n) => n.props.d), [], why + ': the Fishball fish is drawn')
}
const assertTheme = (p, theme, wide, why) => (theme === THEME.deepseek ? assertDsh : assertFish)(footerButton(p), sizeOf(wide), why)

/** Registers the footer logo rows on the brand suite's registrar 't'. */
export function registerFooterLogo(t) {
  // ------------------------------------------------------------------ EP: the stored theme -> the footer mark (wide row)
  for (const [label, style, theme] of [
    ['fishball', THEME.fishball, THEME.fishball],
    ['deepseek', THEME.deepseek, THEME.deepseek],
    ['absent', AVATAR.absent, THEME.fishball],
    ['unknown', 'orca', THEME.fishball],
    ['other case', 'DeepSeek', THEME.fishball],
    ['non-string', 7, THEME.fishball],
  ]) {
    t('FOOTER-LOGO-EP-01', label, 'stored brandStyle ' + label + ': the Fishball footer entry draws the ' + theme + ' mark at ' + FOOTER_LOGO.size.wide + ' in the wide row, and <html data-fishball-page-brand> is ' + theme, async (c) => {
      const p = await footerPage(c, style, true)
      assertTheme(p, theme, true, label)
      assert.equal(p.brand(), theme, 'the page theme attribute')
      assert.deepEqual(p.page.log.errors, [])
    })
  }

  // ------------------------------------------------------------------ BVA: wide true / false -> 16 / 18, per theme
  for (const theme of [THEME.fishball, THEME.deepseek]) {
    for (const [where, wide] of WIDTHS) {
      t('FOOTER-LOGO-BVA-01', theme + ' ' + where, theme + ', owner prop wide ' + wide + ': the ' + theme + ' mark sized ' + sizeOf(wide), async (c) => {
        const p = await footerPage(c, theme, wide)
        assertTheme(p, theme, wide, theme + ' ' + where)
      })
    }
    t('FOOTER-LOGO-BVA-02', theme + ' wide -> rail -> wide', theme + ': re-rendering the slot with wide true -> false -> true resizes the mark ' + FOOTER_LOGO.size.wide + ' -> ' + FOOTER_LOGO.size.rail + ' -> ' + FOOTER_LOGO.size.wide + ' and keeps the theme', async (c) => {
      const p = await footerPage(c, theme, true)
      for (const wide of [true, false, true]) {
        await p.page.setOwner(FOOTER_LOGO.slot, { wide })
        assertTheme(p, theme, wide, 'wide ' + wide)
      }
    })
  }

  // ------------------------------------------------------------------ ST: a live change of the setting (no remount)
  for (const [where, wide] of WIDTHS) {
    t('FOOTER-LOGO-ST-01', 'fishball -> deepseek -> fishball ' + where, '(' + where + ') a form notification fishball -> deepseek -> fishball redraws the footer mark each time, keeps the size ' + sizeOf(wide) + ', <html data-fishball-page-brand> follows, and no slot is registered again', async (c) => {
      const p = await footerPage(c, THEME.fishball, wide)
      const registrations = p.page.log.registrations.length
      for (const [step, theme] of [['at start', THEME.fishball], ['after the change', THEME.deepseek], ['after the change back', THEME.fishball]]) {
        if (step !== 'at start') await p.restyle(theme)
        assertTheme(p, theme, wide, step)
        assert.equal(p.brand(), theme, step + ': the page theme attribute')
      }
      assert.equal(p.page.log.registrations.length, registrations, 'the page registered its slots again (a remount)')
      assert.deepEqual(p.page.log.errors, [])
    })
  }
  t('FOOTER-LOGO-ST-02', 'deepseek -> unknown', 'a live change from deepseek to an unknown value draws the Fishball fish, the attribute reads fishball', async (c) => {
    const p = await footerPage(c, THEME.deepseek, true)
    assertTheme(p, THEME.deepseek, true, 'at start')
    await p.restyle('orca')
    assertTheme(p, THEME.fishball, true, 'after the change')
    assert.equal(p.brand(), THEME.fishball)
  })
  t('FOOTER-LOGO-ST-02', 'deepseek -> absent', 'a live change from deepseek to a section without brandStyle draws the Fishball fish', async (c) => {
    const p = await footerPage(c, THEME.deepseek, false)
    await p.restyle(AVATAR.absent)
    assertTheme(p, THEME.fishball, false, 'after the change')
    assert.equal(p.brand(), THEME.fishball)
  })
}
