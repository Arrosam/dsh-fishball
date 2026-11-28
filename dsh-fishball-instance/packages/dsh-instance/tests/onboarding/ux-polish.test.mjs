/**
 * UX-POLISH R5 / R6 black-box rows (the lead's requirements of 2026-11-29) for the first-run onboarding
 * (client.onboarding.js through client.js in ./page.mjs). No implementation file was read.
 *
 * Techniques:
 * - DT ONBOARD-UXP-DT-01 (R5): Fishball model × Watchdog model × memory plugin (2³ rules) × language → the
 *   Welcome copy: "Everything is ready…" only when all three are set; "Fishball is ready. Optional, and can be set up
 *   later in Plugins: …." (zh "Fishball 已就绪。以下为可选项，之后可在插件页设置：…。", items joined by "、") with the
 *   unset optional ones in order; "Almost ready. Not set up yet: …" with every unset one in order; each
 *   followed by the hand-over sentence;
 * - EP ONBOARD-UXP-EP-01 (R5): every memory recommendation counts as "memory set";
 * - DT ONBOARD-UXP-DT-02 (R6): Watchdog state (loading / ready / missing / disabled / error / unsupported) ×
 *   saved model → the forward button's label and variant; the missing hint names Plugins and dsh-connector-amenities;
 * - ST ONBOARD-UXP-ST-01 (R6): ready, unsaved "Skip for now" → a model saved "Next" → cleared "Skip for now";
 *   missing "Continue" → ready "Skip for now";
 * - DT ONBOARD-UXP-DT-03 (R6): the model and memory steps are unchanged (Skip for now until set, then Next).
 */
import assert from 'node:assert/strict'
import { describe } from 'node:test'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { textOf } from '@dsh-instance/test-helpers/react-shim'
import { FIXTURE, LANGS, MEMORY_PLUGINS, UI_ATTR, UI_STEP, WATCHDOG_NS, WATCHDOG_STATE } from './constants.mjs'
import { openOnboardingPage } from './page.mjs'

const ORDER = Object.freeze([UI_STEP.fishballModel, UI_STEP.watchdog, UI_STEP.memory, UI_STEP.welcome])
const VARIANT = 'data-fbtest-variant'
const COPY = Object.freeze({
  en: Object.freeze({
    all: 'Everything is ready for you.',
    fishball: (items) => 'Fishball is ready. Optional, and can be set up later in Plugins: ' + items + '.',
    almost: (items) => 'Almost ready. Not set up yet: ' + items + '.',
    handOver: 'Hand over any session whenever you want an extra pair of hands, and Fishball will keep watch, coordinate tasks, and nudge you only when it truly needs you.',
    items: Object.freeze({ fishball: 'Fishball model', watchdog: 'Watchdog', memory: 'memory' }),
    join: ', ',
    skip: 'Skip for now', next: 'Next', continue: 'Continue',
  }),
  zh: Object.freeze({
    skip: '暂不配置', next: '下一步', continue: '继续', allEn: 'Everything is ready',
    fishball: (items) => 'Fishball 已就绪。以下为可选项，之后可在插件页设置：' + items + '。',
    join: '、',
  }),
  missingHint: Object.freeze([/Plugins/, /dsh-connector-amenities/]),
  missingHintZh: Object.freeze([/插件|Plugins/, /dsh-connector-amenities/]),
  primary: 'primary',
})

async function waitForStep(page, step) {
  assert.ok(await page.until(() => page.byAttr(UI_ATTR.step, step).length === 1), 'expected step ' + step + '; text: ' + page.text())
}
async function advanceTo(page, step) {
  await waitForStep(page, ORDER[0])
  for (let i = 0; i < ORDER.indexOf(step); i += 1) {
    await page.press(page.byAttr(UI_ATTR.next)[0])
    await waitForStep(page, ORDER[i + 1])
  }
}
const nextButton = (page) => { const [node] = page.byAttr(UI_ATTR.next); assert.ok(node, 'no [data-onboarding-next]'); return node }
const label = (node) => textOf(node).replace(/\s+/g, ' ').trim()
const stateOf = (page) => page.byAttr(UI_ATTR.watchdogState)[0]?.props[UI_ATTR.watchdogState]

/** Options for one R5 rule: what is set before the Welcome page. */
function setup({ model, watchdog, memory, lang = 'en', memoryPkg = MEMORY_PLUGINS[0] }) {
  return {
    lang,
    onboardingState: { ok: true, completed: false, needed: true, childReady: true, model: model ? FIXTURE.modelA : null, catalog: FIXTURE.catalog },
    watchdogMode: WATCHDOG_STATE.ready,
    watchdogInitialModel: watchdog ? FIXTURE.modelA : undefined,
    installedFishballBundles: memory ? [{ name: memoryPkg, version: '1.0.0', enabled: true }] : [],
  }
}
/** The expected English lead sentence of R5 for one rule. */
function expectedLead({ model, watchdog, memory }) {
  const { items, join } = COPY.en
  if (!model) return COPY.en.almost([items.fishball, ...(watchdog ? [] : [items.watchdog]), ...(memory ? [] : [items.memory])].join(join))
  const optional = [...(watchdog ? [] : [items.watchdog]), ...(memory ? [] : [items.memory])]
  return optional.length ? COPY.en.fishball(optional.join(join)) : COPY.en.all
}
const RULES = [true, false].flatMap((model) => [true, false].flatMap((watchdog) => [true, false].map((memory) => ({ model, watchdog, memory }))))
const ruleName = ({ model, watchdog, memory }) => ['model', 'watchdog', 'memory'].map((k, i) => k + '=' + [model, watchdog, memory][i]).join(' ')

async function welcomeText(t, sdk, rule) {
  const page = await openOnboardingPage(t, sdk, setup(rule))
  await page.mountGate()
  await advanceTo(page, UI_STEP.welcome)
  const [welcome] = page.byAttr(UI_ATTR.welcome)
  assert.ok(welcome, 'no [data-onboarding-welcome]')
  return { page, text: textOf(welcome).replace(/\s+/g, ' ').trim() }
}

eachSdk((sdk) => {
  describe('dsh-instance onboarding UX polish R5/R6 (SDK ' + sdk + ')', () => {
    // ------------------------------------------------------------------ R5
    for (const rule of RULES) {
      caseTest(sdk, 'ONBOARD-UXP-DT-01', ruleName(rule), 'R5 Welcome copy for ' + ruleName(rule) + ' → "' + expectedLead(rule) + '" then the hand-over sentence', async (t) => {
        const { page, text } = await welcomeText(t, sdk, rule)
        const lead = expectedLead(rule)
        assert.ok(text.includes(lead + ' ' + COPY.en.handOver) || text.includes(lead + COPY.en.handOver),
          'expected ' + JSON.stringify(lead) + ' followed by the hand-over sentence; got: ' + text)
        const all = rule.model && rule.watchdog && rule.memory
        assert.equal(text.includes(COPY.en.all), all, 'says "Everything is ready" only when all three are set: ' + text)
        for (const other of [COPY.en.all, 'Fishball is ready.', 'Almost ready.'].filter((s) => !lead.startsWith(s))) {
          assert.equal(text.includes(other), false, 'unexpected ' + JSON.stringify(other) + ' in: ' + text)
        }
        assert.deepEqual(page.world.errors, [])
      })
    }
    for (const memoryPkg of MEMORY_PLUGINS) {
      caseTest(sdk, 'ONBOARD-UXP-EP-01', memoryPkg, 'R5: any recommended memory plugin installed counts as memory set (' + memoryPkg + ')', async (t) => {
        const page = await openOnboardingPage(t, sdk, setup({ model: true, watchdog: true, memory: true, memoryPkg }))
        await page.mountGate()
        await advanceTo(page, UI_STEP.welcome)
        assert.ok(textOf(page.byAttr(UI_ATTR.welcome)[0]).includes(COPY.en.all))
      })
    }
    caseTest(sdk, 'ONBOARD-UXP-DT-01', 'zh', 'R5 Chinese: the three variants have their own keys (no missing keys, Chinese text, not the English sentences)', async (t) => {
      const seen = new Set()
      for (const rule of [{ model: true, watchdog: true, memory: true }, { model: true, watchdog: false, memory: true }, { model: false, watchdog: false, memory: false }]) {
        const page = await openOnboardingPage(t, sdk, setup({ ...rule, lang: 'zh' }))
        await page.mountGate()
        await advanceTo(page, UI_STEP.welcome)
        const text = textOf(page.byAttr(UI_ATTR.welcome)[0]).replace(/\s+/g, ' ')
        assert.deepEqual(page.missingKeys, [], 'missing zh keys: ' + JSON.stringify(page.missingKeys))
        assert.match(text, /[\u4e00-\u9fff]/)
        for (const english of [COPY.zh.allEn, 'Fishball is ready.', 'Almost ready.', 'Not set up yet']) assert.equal(text.includes(english), false, 'English copy in zh: ' + text)
        seen.add(text)
      }
      assert.equal(seen.size, 3, 'the three zh Welcome variants must differ')
    })
    caseTest(sdk, 'ONBOARD-UXP-DT-01', 'zh optional list', 'R5 Chinese, Fishball model set, Watchdog and memory unset → "Fishball 已就绪。以下为可选项，之后可在插件页设置：<items>。" with the two items joined by "、"', async (t) => {
      const page = await openOnboardingPage(t, sdk, setup({ model: true, watchdog: false, memory: false, lang: 'zh' }))
      await page.mountGate()
      await advanceTo(page, UI_STEP.welcome)
      const text = textOf(page.byAttr(UI_ATTR.welcome)[0]).replace(/\s+/g, ' ')
      const lead = /Fishball 已就绪。以下为可选项，之后可在插件页设置：([^。]+)。/.exec(text)
      assert.ok(lead, 'expected the zh optional sentence; got: ' + text)
      const items = lead[1].split(COPY.zh.join)
      assert.equal(items.length, 2, 'two items joined by "、": ' + JSON.stringify(lead[1]))
      assert.ok(items.every((item) => item.trim().length > 0 && !item.includes(COPY.en.join.trim())), 'items must be separated by "、" only: ' + JSON.stringify(items))
      assert.match(items[0], /Watchdog/, 'Watchdog comes first: ' + JSON.stringify(items))
      assert.match(items[1], /记忆/, 'memory comes second: ' + JSON.stringify(items))
      assert.equal(text.includes(COPY.zh.fishball(lead[1])), true)
      assert.deepEqual(page.missingKeys, [])
    })

    // ------------------------------------------------------------------ R6
    const NOT_CONFIGURABLE = [
      [WATCHDOG_STATE.missing, { watchdogMode: WATCHDOG_STATE.missing, mainBundles: [], mainPlugins: [] }],
      [WATCHDOG_STATE.disabled, { watchdogMode: WATCHDOG_STATE.missing, mainBundles: [{ name: WATCHDOG_NS, installed: true, enabled: false }], mainPlugins: [] }],
      [WATCHDOG_STATE.error, { watchdogMode: WATCHDOG_STATE.missing, mainBundles: [{ name: WATCHDOG_NS, installed: true, enabled: true }], mainPlugins: [{ entryId: WATCHDOG_NS, moduleName: WATCHDOG_NS, enabled: true, fiberPhase: 'failed', diagnostic: 'fbtest failure' }] }],
      [WATCHDOG_STATE.unsupported, { watchdogMode: WATCHDOG_STATE.unsupported }],
    ]
    for (const [state, options] of NOT_CONFIGURABLE) {
      for (const lang of LANGS) {
        caseTest(sdk, 'ONBOARD-UXP-DT-02', state + ' ' + lang, '(' + lang + ') R6 Watchdog ' + state + ': the forward button reads "' + COPY[lang].continue + '" and is primary', async (t) => {
          const page = await openOnboardingPage(t, sdk, { lang, ...options })
          await page.mountGate()
          await advanceTo(page, UI_STEP.watchdog)
          assert.ok(await page.until(() => stateOf(page) === state), 'expected state ' + state + ', got ' + stateOf(page))
          const node = nextButton(page)
          assert.equal(label(node), COPY[lang].continue)
          assert.equal(node.props[VARIANT], COPY.primary, 'the Continue button must be primary')
          await page.press(node)
          await waitForStep(page, UI_STEP.memory)
          assert.deepEqual(page.world.errors, [])
        })
      }
    }
    for (const lang of LANGS) {
      caseTest(sdk, 'ONBOARD-UXP-DT-02', 'missing hint ' + lang, '(' + lang + ') R6: the missing hint says how to install later: Plugins and dsh-connector-amenities', async (t) => {
        const page = await openOnboardingPage(t, sdk, { lang, ...NOT_CONFIGURABLE[0][1] })
        await page.mountGate()
        await advanceTo(page, UI_STEP.watchdog)
        assert.ok(await page.until(() => stateOf(page) === WATCHDOG_STATE.missing))
        const text = textOf(page.byAttr(UI_ATTR.step, UI_STEP.watchdog)[0])
        for (const pattern of lang === 'en' ? COPY.missingHint : COPY.missingHintZh) assert.match(text, pattern)
      })
    }
    for (const [row, saved, expected] of [['ready, no model', false, 'skip'], ['ready, model saved', true, 'next']]) {
      for (const lang of LANGS) {
        caseTest(sdk, 'ONBOARD-UXP-DT-02', row + ' ' + lang, '(' + lang + ') R6 Watchdog ' + row + ' → "' + COPY[lang][expected] + '"', async (t) => {
          const page = await openOnboardingPage(t, sdk, { lang, watchdogMode: WATCHDOG_STATE.ready, watchdogInitialModel: saved ? FIXTURE.modelA : undefined })
          await page.mountGate()
          await advanceTo(page, UI_STEP.watchdog)
          assert.ok(await page.until(() => stateOf(page) === WATCHDOG_STATE.ready))
          assert.equal(label(nextButton(page)), COPY[lang][expected])
        })
      }
    }
    caseTest(sdk, 'ONBOARD-UXP-DT-02', 'loading', 'R6: while the Watchdog state is loading the forward button reads "Skip for now"', async (t) => {
      const page = await openOnboardingPage(t, sdk, {
        watchdogMode: WATCHDOG_STATE.missing,
        mainBundles: [{ name: WATCHDOG_NS, installed: true, enabled: true, availability: 'profile' }],
        mainPlugins: [{ entryId: WATCHDOG_NS, moduleName: WATCHDOG_NS, enabled: true, fiberPhase: 'pending' }],
      })
      await page.mountGate()
      await advanceTo(page, UI_STEP.watchdog)
      assert.ok(!Object.values(WATCHDOG_STATE).includes(stateOf(page)), 'precondition: the state is still loading, got ' + stateOf(page))
      assert.equal(label(nextButton(page)), COPY.en.skip)
    })
    caseTest(sdk, 'ONBOARD-UXP-ST-01', 'ready save / clear', 'R6 ST: ready "Skip for now" → model saved "Next" → model cleared "Skip for now"', async (t) => {
      const page = await openOnboardingPage(t, sdk, { watchdogMode: WATCHDOG_STATE.ready })
      await page.mountGate()
      await advanceTo(page, UI_STEP.watchdog)
      assert.ok(await page.until(() => page.byAttr(UI_ATTR.watchdogSelect).length === 1))
      assert.equal(label(nextButton(page)), COPY.en.skip)
      const select = page.byAttr(UI_ATTR.watchdogSelect)[0]
      const option = page.find((n) => n.tag === 'option' && String(n.props.value ?? '') !== '')[0]
      await page.select(select, String(option.props.value))
      assert.ok(await page.until(() => label(nextButton(page)) === COPY.en.next), 'after saving: ' + label(nextButton(page)))
      await page.select(page.byAttr(UI_ATTR.watchdogSelect)[0], '')
      assert.ok(await page.until(() => label(nextButton(page)) === COPY.en.skip), 'after clearing: ' + label(nextButton(page)))
    })
    caseTest(sdk, 'ONBOARD-UXP-ST-01', 'missing → ready', 'R6 ST: missing "Continue" → Watchdog becomes ready (live) → "Skip for now"', async (t) => {
      const page = await openOnboardingPage(t, sdk, NOT_CONFIGURABLE[0][1])
      await page.mountGate()
      await advanceTo(page, UI_STEP.watchdog)
      assert.ok(await page.until(() => stateOf(page) === WATCHDOG_STATE.missing))
      assert.equal(label(nextButton(page)), COPY.en.continue)
      await page.updateWatchdog({ mode: WATCHDOG_STATE.ready, mainBundles: [{ name: WATCHDOG_NS, installed: true, enabled: true }], mainPlugins: [{ entryId: WATCHDOG_NS, moduleName: WATCHDOG_NS, enabled: true, fiberPhase: 'active' }] })
      assert.ok(await page.until(() => stateOf(page) === WATCHDOG_STATE.ready))
      assert.equal(label(nextButton(page)), COPY.en.skip)
    })
    for (const [step, row, options, expected] of [
      [UI_STEP.fishballModel, 'model unset', setup({ model: false }), 'skip'],
      [UI_STEP.fishballModel, 'model saved', setup({ model: true }), 'next'],
      [UI_STEP.memory, 'no plugin', setup({ model: true, memory: false }), 'skip'],
      [UI_STEP.memory, 'plugin installed', setup({ model: true, memory: true }), 'next'],
    ]) {
      caseTest(sdk, 'ONBOARD-UXP-DT-03', step + ' ' + row, 'R6: other steps unchanged — ' + step + ' with ' + row + ' → "' + COPY.en[expected] + '"', async (t) => {
        const page = await openOnboardingPage(t, sdk, options)
        await page.mountGate()
        await advanceTo(page, step)
        assert.equal(label(nextButton(page)), COPY.en[expected])
      })
    }
  })
})
