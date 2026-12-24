/**
 * FOOTER-LOGO rows (README.md "FOOTER-LOGO"): fishball-page's return-to-main control is the main row of the page's
 * Project sessions list (the button [data-fishball-session-kind="main"][data-fishball-nav="fishball"], mounted from
 * the page's sidebar.footer.action entry fishball-page.sessions with its owner prop {wide}). Re-baselined for the
 * main-session appearance (the lead, 2026-12-21; it replaces the Logo theme rows of 2026-12-09, where 'deepseek' drew
 * DSH's FishLogo and the fish was 16 / 18px): the row shows main's tile (26px in the wide row since 2026-12-25, 24px in the rail), its glyph at two thirds, in the wide row AND the
 * rail, carries data-fishball-nav-icon = the shown icon key, never draws DSH's FishLogo, and the fish's eye is the
 * accent; it follows core's form ('fishball-core') live.
 *
 * Techniques: EP (stored: nothing / legacy deepseek / other case / unknown / a non-string / a preset / custom hex),
 * BVA (the owner prop wide true / false and a live wide → rail → wide re-render), state transitions (live form
 * changes with no slot re-registration). Level: fishball-page's real client in ../support/appearance-page.mjs.
 */
import assert from 'node:assert/strict'
import { findAll } from 'fishball-test-helpers/react-shim'
import { DSH_MARK, FOOTER_LOGO } from '../support/brand.mjs'
import { appearancePage } from '../support/appearance-page.mjs'
import { DEEPSEEK_HEX, FISH_EYE, HOOK, accentOf, rowGlyphs, stored } from '../main-appearance/constants.mjs'

const show = (v) => JSON.stringify(v)
const WIDTHS = Object.freeze([['wide', true], ['rail', false]])

/** The page's one main row and its subtree; the retired footer entry is gone. */
function rowOf(p) {
  const footer = p.page.log.registrations.filter((r) => r.name === FOOTER_LOGO.slot).map((r) => r.id)
  assert.deepEqual(footer, [FOOTER_LOGO.entryId], 'the footer action entries (the retired ' + FOOTER_LOGO.retiredEntryId + ' must be gone)')
  const row = p.mainRow()
  return { row, nodes: findAll([row], () => true) }
}
/** The main row shows `icon` as one glyph of its view's size (no DSH FishLogo); a fish's eye is filled with `color`'s accent. */
function assertRow(p, icon, color, why) {
  const { row, nodes } = rowOf(p)
  assert.equal(row.props[HOOK.navIcon], icon, why + ': ' + HOOK.navIcon)
  assert.deepEqual(nodes.filter((n) => n.props['data-primitive'] === DSH_MARK.primitive).map((n) => n.tag), [], why + ': DSH\'s FishLogo is drawn')
  const svgs = nodes.filter((n) => n.tag === 'svg').map((n) => [String(n.props.width), String(n.props.height)])
  const { side, count } = rowGlyphs(nodes)
  assert.equal(count, 1, why + ': no single ' + side + 'px glyph: ' + show(svgs))
  if (icon === 'fishball') assert.deepEqual(nodes.filter((n) => n.tag === 'path' && n.props.d === FISH_EYE).map((n) => String(n.props.fill).toLowerCase()), [accentOf(color)], why + ': the eye')
}

/** Registers the footer logo rows on the brand suite's registrar 't'. */
export function registerFooterLogo(t) {
  // ------------------------------------------------------------------ EP: the stored section -> the main row (wide row)
  for (const [label, settings, icon, color] of [
    ['nothing stored', {}, 'fishball', 'magenta'],
    ['legacy deepseek', { brandStyle: 'deepseek' }, 'fishball', DEEPSEEK_HEX],
    ['legacy other case', { brandStyle: 'DeepSeek' }, 'fishball', 'magenta'],
    ['legacy unknown', { brandStyle: 'orca' }, 'fishball', 'magenta'],
    ['legacy non-string', { brandStyle: 7 }, 'fishball', 'magenta'],
    ['preset', stored('flask', 'leaf'), 'flask', 'leaf'],
    ['custom', stored('fishball', '#0891B2'), 'fishball', '#0891B2'],
  ]) {
    t('FOOTER-LOGO-EP-01', label, 'stored ' + label + ': the main row shows ' + icon + ' (one glyph in the tile' + (icon === 'fishball' ? ', eye ' + accentOf(color) : '') + '), never DSH\'s FishLogo', async (c) => {
      const p = await appearancePage(c, { settings, mainIcon: null })
      assertRow(p, icon, color, label)
      assert.deepEqual(p.page.log.errors, [])
    })
  }

  // ------------------------------------------------------------------ BVA: wide true / false -> that view's tile and glyph
  for (const [where, wide] of WIDTHS) {
    t('FOOTER-LOGO-BVA-01', where, 'owner prop wide ' + wide + ': the main row\'s glyph is two thirds of its tile (26px in the wide row, 24px in the rail)', async (c) => {
      const p = await appearancePage(c, { settings: {}, mainIcon: null, wide })
      assertRow(p, 'fishball', 'magenta', where)
    })
  }
  t('FOOTER-LOGO-BVA-02', 'wide -> rail -> wide', 're-rendering the slot with wide true -> false -> true keeps the icon, its glyph at each view\'s size', async (c) => {
    const p = await appearancePage(c, { settings: stored('book', 'coral') })
    for (const wide of [true, false, true]) {
      await p.page.setOwner(FOOTER_LOGO.slot, { wide })
      assertRow(p, 'book', 'coral', 'wide ' + wide)
    }
  })

  // ------------------------------------------------------------------ ST: a live change of the setting (no remount)
  for (const [where, wide] of WIDTHS) {
    t('FOOTER-LOGO-ST-01', 'live ' + where, '(' + where + ') form notifications {} → legacy deepseek → {rocket, violet} → {} redraw the main row each time, and no slot is registered again', async (c) => {
      const p = await appearancePage(c, { settings: {}, mainIcon: null, wide })
      const registrations = p.page.log.registrations.length
      for (const [settings, icon, color] of [[null, 'fishball', 'magenta'], [{ brandStyle: 'deepseek' }, 'fishball', DEEPSEEK_HEX], [stored('rocket', 'violet'), 'rocket', 'violet'], [{}, 'fishball', 'magenta']]) {
        if (settings) await p.configure(settings)
        assertRow(p, icon, color, show(settings))
      }
      assert.equal(p.page.log.registrations.length, registrations, 'the page registered its slots again (a remount)')
      assert.deepEqual(p.page.log.errors, [])
    })
  }
  t('FOOTER-LOGO-ST-02', 'deepseek -> unknown', 'a live change from the legacy deepseek to an unknown brandStyle shows the fish with the magenta eye', async (c) => {
    const p = await appearancePage(c, { settings: { brandStyle: 'deepseek' }, mainIcon: null })
    assertRow(p, 'fishball', DEEPSEEK_HEX, 'at start')
    await p.configure({ brandStyle: 'orca' })
    assertRow(p, 'fishball', 'magenta', 'after the change')
  })
}
