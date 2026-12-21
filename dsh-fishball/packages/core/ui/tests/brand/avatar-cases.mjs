/**
 * GENTLE-TOOLS avatar rows (README.md "BRAND-AVATAR"): on the Fishball page, each Fishball reply row's ::before draws
 * an avatar. Re-baselined for the main-session appearance (the lead, 2026-12-21), which removes the Logo theme: the
 * main conversation's reply avatar is main's 24px tile (--fishball-main-avatar-light / -dark: that scheme's surface and
 * ink with the 16px glyph, the fish eye in the accent), light or dark by DSH's body[data-ds-dark-theme]; DSH's whale
 * (FISH_LOGO_PATH) is never drawn and <html data-fishball-page-brand> is never set. The look follows core's form
 * ('fishball-core' appearance / legacy brandStyle) live. What stays: the name label, the bubble and the rows the
 * rules must not reach (MSG-USER, U01).
 *
 * Techniques: EP (stored: nothing / the legacy brandStyle deepseek / a preset {rocket, violet} / a custom {chat,
 * #0AF}; scheme light / dark), state transitions (a live form change, no reload; teardown), and "nothing else
 * changes" rows. The drawing is measured in a headless Chromium (skipped where none exists); the <html> rows need no
 * browser. Expectations are the requirement's; fishball-page's client is not read.
 */
import assert from 'node:assert/strict'
import { AVATAR } from '../support/brand.mjs'
import { DEEPSEEK_HEX, HOOK, SCHEMES, holds, stored, tileOf } from '../main-appearance/constants.mjs'
import { avatarPage } from './avatar.mjs'
import { hasChrome } from './motion.mjs'

const show = (v) => JSON.stringify(v)
/** Stored sections and the shown look (icon, colour) each must give. */
const STORED = Object.freeze([
  ['nothing stored', {}, { icon: 'fishball', color: 'magenta' }],
  ['legacy deepseek', { brandStyle: 'deepseek' }, { icon: 'fishball', color: DEEPSEEK_HEX }],
  ['legacy other case', { brandStyle: 'DeepSeek' }, { icon: 'fishball', color: 'magenta' }],
  ['preset', stored('rocket', 'violet'), { icon: 'rocket', color: 'violet' }],
  ['custom', stored('chat', '#0AF'), { icon: 'chat', color: '#0AF' }],
])
/** Every decoded data: SVG layer the reply row's ::before paints (content, mask, background). */
const layers = (m, role = 'reply') => [m[role].before.contentSvg, m[role].before.maskSvg, m[role].before.backgroundSvg].filter(Boolean)

/** The reply avatar is the tile of `color` in `scheme`: a layer with its surface and ink; never DSH's mark. */
function assertTile(m, color, scheme, why) {
  const want = tileOf(color)[scheme]
  const svgs = layers(m)
  assert.ok(svgs.some((svg) => holds(svg, want.surface) && holds(svg, want.ink)), why + ': no ' + scheme + ' tile of ' + color + ' among ' + show(svgs))
  assert.equal(svgs.some((svg) => svg.includes(AVATAR.dshPath)), false, why + ': DSH\'s mark drawn')
  const other = tileOf(color)[SCHEMES.find((s) => s !== scheme)]
  if (other.surface !== want.surface) assert.equal(svgs.some((svg) => holds(svg, other.surface) && !holds(svg, want.surface)), false, why + ': the other scheme\'s tile is drawn')
}

/** Registers the avatar rows on the brand suite's registrar 't'. */
export function registerAvatar(t) {
  const browserRow = (id, row, title, fn) => t(id, row, title, async (c) => {
    if (!hasChrome()) { c.skip('no Chromium binary (the contrast rows skip so too)'); return }
    await fn(c)
  })

  // ------------------------------------------------------------------ EP: the stored section -> <html> (no browser)
  for (const [label, settings, look] of STORED) {
    t('AVATAR-EP-01', label, 'stored ' + label + ' → <html ' + HOOK.mainIcon + '=' + look.icon + '> and both avatar tiles set; never ' + HOOK.pageBrand, async (c) => {
      const p = await avatarPage(c, { settings })
      assert.ok(p.page.html.hasAttribute(AVATAR.pageAttr))
      assert.equal(p.mainIcon(), look.icon)
      for (const scheme of SCHEMES) assert.ok(p.rootVar(HOOK.vars[scheme]).length > 0, HOOK.vars[scheme] + ' missing')
      assert.equal(p.htmlWrites().includes(HOOK.pageBrand), false, HOOK.pageBrand + ' written')
    })
  }
  t('AVATAR-EP-01', 'no value yet', 'a served form whose value is still undefined reads as the default: the fish', async (c) => {
    const p = await avatarPage(c, { value: false })
    assert.equal(p.mainIcon(), 'fishball')
  })

  // ------------------------------------------------------------------ EP: the drawing per stored section and scheme (browser)
  for (const [label, settings, look] of STORED) {
    browserRow('AVATAR-EP-02', label, 'stored ' + label + ': the reply avatar is main\'s tile of ' + look.color + ' — light under DSH\'s light theme, dark under body[data-ds-dark-theme] — never DSH\'s mark', async (c) => {
      const p = await avatarPage(c, { settings })
      assertTile(await p.measure(), look.color, 'light', label + ' light')
      assertTile(await p.measure({ dark: true }), look.color, 'dark', label + ' dark')
    })
  }

  // ------------------------------------------------------------------ nothing else changes (browser)
  browserRow('AVATAR-EP-03', 'unchanged', 'whatever is stored the name label ::after stays "Fishball" with the same box, the row box is the same, and rows that are not Fishball replies in main.conversation get no avatar', async (c) => {
    const seen = {}
    for (const [label, settings] of STORED) {
      const p = await avatarPage(c, { settings })
      const m = await p.measure()
      assert.equal(m.reply.after.content, '"' + AVATAR.name + '"', label + ': the name label')
      for (const role of ['expanded', 'other-part', 'outside', 'plain']) {
        assert.deepEqual(layers(m, role), [], label + ': ' + role + ' row has an avatar')
        assert.equal(m[role].after.content, 'none', label + ': ' + role + ' row has the name label')
      }
      seen[label] = { after: m.reply.after, row: m.reply.row, box: m.reply.before.box }
    }
    for (const [label] of STORED) assert.deepEqual(seen[label], seen[STORED[0][0]], label + ' changed more than the avatar drawing')
  })

  // ------------------------------------------------------------------ MSG-USER: the look moved to the message row (browser)
  browserRow('AVATAR-EP-05', 'native reply plain', 'whatever is stored the excluded assistant-step has no avatar, label or bubble, while the message row has a bubble', async (c) => {
    for (const [label, settings] of STORED) {
      const p = await avatarPage(c, { settings })
      const m = await p.measure()
      assert.equal(m.expanded.before.mask, 'none', label + ': the expanded reply has an avatar mask')
      assert.equal(m.expanded.before.backgroundImage, 'none', label + ': the expanded reply has an avatar layer')
      assert.ok(['none', 'normal'].includes(m.expanded.before.content), label + ': the expanded reply draws a ::before: ' + m.expanded.before.content)
      assert.ok(['none', 'normal'].includes(m.expanded.after.content), label + ': the expanded reply has the name label: ' + m.expanded.after.content)
      assert.deepEqual(m.expanded.bubble, m.plain.bubble, label + ': the expanded reply\'s content is styled as a bubble')
      assert.equal(m.expanded.row, m.plain.row, label + ': the expanded reply\'s row box was changed')
      assert.notDeepEqual(m.reply.bubble, m.plain.bubble, label + ': the message row has no bubble look: ' + show(m.reply.bubble))
    }
  })

  for (const reduced of [false, true]) {
    browserRow('U01', reduced ? 'reduced' : 'normal', 'only owner and bubble participate in layout; native process controls cannot take focus', async (c) => {
      const p = await avatarPage(c)
      const { live, chat, ordinary } = await p.measureChat(reduced)
      assert.deepEqual(live, { boxes: ['owner', 'outside', 'plain'], focus: [] })
      assert.deepEqual(chat, { boxes: ['owner', 'reply', 'outside', 'plain'], focus: [] })
      assert.deepEqual(ordinary, {
        boxes: ['owner', 'process', 'expanded', 'step', 'other-part', 'tool', 'reply', 'outside', 'plain'],
        focus: ['process', 'step'],
      }, 'ordinary DSH must still display and focus its native controls')
    })
    browserRow('U01-tail', reduced ? 'reduced' : 'normal', 'the hidden end clock stays out of flex layout and focus without disabling Copy', async (c) => {
      const p = await avatarPage(c)
      const { hidden, shown, hiddenAgain } = await p.measureTail(reduced)
      assert.deepEqual(hidden, { focused: true, display: 'none', timeFocused: false }, 'withheld end clock')
      assert.deepEqual(shown, { focused: true, display: 'flex', timeFocused: true }, 'selected final retains native actions')
      assert.deepEqual(hiddenAgain, hidden)
    })
  }

  // ------------------------------------------------------------------ state transitions: a live change of the setting
  t('AVATAR-ST-01', 'live round trip', 'the page follows an appearance change both ways ({} → {rocket, violet} → {}) without reinstalling', async (c) => {
    const p = await avatarPage(c, { settings: {} })
    const registrations = p.page.log.registrations.length
    assert.equal(p.mainIcon(), 'fishball')
    await p.configure(stored('rocket', 'violet'))
    assert.equal(p.mainIcon(), 'rocket', 'no live change')
    await p.configure({})
    assert.equal(p.mainIcon(), 'fishball', 'no live change back')
    assert.equal(p.page.log.registrations.length, registrations, 'the page registered its slots again (a reload)')
  })
  browserRow('AVATAR-ST-02', 'live drawing', 'the drawn avatar follows a live change nothing stored → {rocket, violet} → legacy deepseek, with no reload', async (c) => {
    const p = await avatarPage(c, { settings: {} })
    for (const [settings, color] of [[null, 'magenta'], [stored('rocket', 'violet'), 'violet'], [{ brandStyle: 'deepseek' }, DEEPSEEK_HEX]]) {
      if (settings) await p.configure(settings)
      assertTile(await p.measure(), color, 'light', color)
    }
  })

  // ------------------------------------------------------------------ EP: core's settings hook is not the page's (review fix)
  for (const [label, settings] of STORED.slice(0, 2)) {
    t('AVATAR-EP-04', 'settings hook ' + label, 'with a settings-section-like [data-fishball-brand] element in the same document (stored ' + label + ', a live change and back, then teardown): <html> never carries data-fishball-brand or ' + HOOK.pageBrand + ', and the section keeps its hook value untouched', async (c) => {
      const p = await avatarPage(c, { settings, section: true })
      const hook = () => p.section.element.getAttribute(AVATAR.settingsHook)
      const assertUntouched = (why) => {
        for (const name of [AVATAR.settingsHook, HOOK.pageBrand]) {
          assert.equal(p.page.html.hasAttribute(name), false, why + ': <html> carries ' + name)
          assert.equal(p.htmlWrites().includes(name), false, why + ': the page wrote ' + name + ' on <html>: ' + show(p.htmlWrites()))
        }
        assert.equal(hook(), AVATAR.settingsSection.value, why + ': the section hook changed')
        assert.deepEqual([...p.section.writes], [], why + ': the page wrote on the settings section: ' + show([...p.section.writes]))
      }
      assertUntouched('mounted')
      await p.configure(stored('book', 'leaf'))
      assert.equal(p.mainIcon(), 'book', 'no live change')
      assertUntouched('after a live change')
      await p.configure(settings)
      await p.page.unmount()
      assertUntouched('after teardown')
    })
  }

  // ------------------------------------------------------------------ teardown
  t('AVATAR-ST-03', 'teardown', 'unmounting the page removes <html ' + HOOK.mainIcon + '> and the avatar tiles, stops following the form (no listener left), and a later change writes nothing', async (c) => {
    const p = await avatarPage(c, { settings: stored('rocket', 'violet') })
    assert.equal(p.mainIcon(), 'rocket', 'precondition')
    await p.page.unmount()
    const left = () => [p.mainIcon(), ...SCHEMES.map((s) => p.rootVar(HOOK.vars[s]))]
    assert.deepEqual(left(), [null, '', ''], 'left after teardown')
    assert.equal(p.form.listeners, 0, 'a form subscription left after teardown')
    await p.configure(stored('chat', 'blue'))
    assert.deepEqual(left(), [null, '', ''], 'written after teardown')
  })
}
