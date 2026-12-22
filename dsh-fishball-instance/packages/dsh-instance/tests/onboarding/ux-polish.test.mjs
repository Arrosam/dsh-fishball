/**
 * UX-POLISH R5 / R6 black-box rows (the lead's requirements of 2026-11-29) for the first-run onboarding
 * (client.onboarding.js through client.js in ./page.mjs). No implementation file was read.
 *
 * Techniques:
 * - DT ONBOARD-UXP-DT-01 (R5): Fishball model × memory plugin (2² rules) × language → the
 *   Welcome copy: "Everything is ready…" only when both are set; "Fishball is ready. Optional, and can be set up
 *   later in Plugins: …." (zh "Fishball 已就绪。以下为可选项，之后可在插件页设置：…。", items joined by "、") with the
 *   unset optional ones in order; "Almost ready. Not set up yet: …" with every unset one in order; each
 *   followed by the hand-over sentence;
 * - EP ONBOARD-UXP-EP-01 (R5): every memory recommendation counts as "memory set";
 * - DT ONBOARD-UXP-DT-03 (R6): the model and memory steps are unchanged (Skip for now until set, then Next).
 * The Watchdog rows (R5's Watchdog item, R6's ONBOARD-UXP-DT-02 / ST-01) left with the Watchdog step: the owner
 * removed dsh-connector-watchdog (PS1-ADVISOR, 2026-12-22).
 */
import assert from 'node:assert/strict'
import { describe } from 'node:test'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { textOf } from '@dsh-instance/test-helpers/react-shim'
import { FIXTURE, MEMORY_PLUGINS, UI_ATTR, UI_STEP } from './constants.mjs'
import { advanceTo, openOnboardingPage } from './page.mjs'

const COPY = Object.freeze({
  en: Object.freeze({
    all: 'Everything is ready for you.',
    fishball: (items) => 'Fishball is ready. Optional, and can be set up later in Plugins: ' + items + '.',
    almost: (items) => 'Almost ready. Not set up yet: ' + items + '.',
    handOver: 'Hand over any session whenever you want an extra pair of hands, and Fishball will keep watch, coordinate tasks, and nudge you only when it truly needs you.',
    items: Object.freeze({ fishball: 'Fishball default model', memory: 'memory' }),
    join: ', ',
    skip: 'Skip for now', next: 'Next',
  }),
  zh: Object.freeze({
    allEn: 'Everything is ready',
    fishball: (items) => 'Fishball 已就绪。以下为可选项，之后可在插件页设置：' + items + '。',
    join: '、',
  }),
})

const nextButton = (page) => { const [node] = page.byAttr(UI_ATTR.next); assert.ok(node, 'no [data-onboarding-next]'); return node }
const label = (node) => textOf(node).replace(/\s+/g, ' ').trim()

/** Options for one R5 rule: what is set before the Welcome page. */
function setup({ model, memory, lang = 'en', memoryPkg = MEMORY_PLUGINS[0] }) {
  return {
    lang,
    onboardingState: { ok: true, completed: false, needed: true, childReady: true, model: model ? FIXTURE.modelA : null, catalog: FIXTURE.catalog },
    installedFishballBundles: memory ? [{ name: memoryPkg, version: '1.0.0', enabled: true }] : [],
  }
}
/** The expected English lead sentence of R5 for one rule. */
function expectedLead({ model, memory }) {
  const { items, join } = COPY.en
  if (!model) return COPY.en.almost([items.fishball, ...(memory ? [] : [items.memory])].join(join))
  const optional = memory ? [] : [items.memory]
  return optional.length ? COPY.en.fishball(optional.join(join)) : COPY.en.all
}
const RULES = [true, false].flatMap((model) => [true, false].map((memory) => ({ model, memory })))
const ruleName = ({ model, memory }) => ['model', 'memory'].map((k, i) => k + '=' + [model, memory][i]).join(' ')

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
        const all = rule.model && rule.memory
        assert.equal(text.includes(COPY.en.all), all, 'says "Everything is ready" only when both are set: ' + text)
        for (const other of [COPY.en.all, 'Fishball is ready.', 'Almost ready.'].filter((s) => !lead.startsWith(s))) {
          assert.equal(text.includes(other), false, 'unexpected ' + JSON.stringify(other) + ' in: ' + text)
        }
        assert.deepEqual(page.world.errors, [])
      })
    }
    for (const memoryPkg of MEMORY_PLUGINS) {
      caseTest(sdk, 'ONBOARD-UXP-EP-01', memoryPkg, 'R5: any recommended memory plugin installed counts as memory set (' + memoryPkg + ')', async (t) => {
        const page = await openOnboardingPage(t, sdk, setup({ model: true, memory: true, memoryPkg }))
        await page.mountGate()
        await advanceTo(page, UI_STEP.welcome)
        assert.ok(textOf(page.byAttr(UI_ATTR.welcome)[0]).includes(COPY.en.all))
      })
    }
    caseTest(sdk, 'ONBOARD-UXP-DT-01', 'zh', 'R5 Chinese: the three variants have their own keys (no missing keys, Chinese text, not the English sentences)', async (t) => {
      const seen = new Set()
      for (const rule of [{ model: true, memory: true }, { model: true, memory: false }, { model: false, memory: false }]) {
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
    caseTest(sdk, 'ONBOARD-UXP-DT-01', 'zh optional list', 'R5 Chinese, Fishball model set, memory unset → "Fishball 已就绪。以下为可选项，之后可在插件页设置：<items>。" naming memory alone', async (t) => {
      const page = await openOnboardingPage(t, sdk, setup({ model: true, memory: false, lang: 'zh' }))
      await page.mountGate()
      await advanceTo(page, UI_STEP.welcome)
      const text = textOf(page.byAttr(UI_ATTR.welcome)[0]).replace(/\s+/g, ' ')
      const lead = /Fishball 已就绪。以下为可选项，之后可在插件页设置：([^。]+)。/.exec(text)
      assert.ok(lead, 'expected the zh optional sentence; got: ' + text)
      const items = lead[1].split(COPY.zh.join)
      assert.equal(items.length, 1, 'memory is the one optional item: ' + JSON.stringify(lead[1]))
      assert.ok(!items[0].includes(COPY.en.join.trim()), 'no English separator: ' + JSON.stringify(items))
      assert.match(items[0], /记忆/, 'the item is memory: ' + JSON.stringify(items))
      assert.equal(text.includes(COPY.zh.fishball(lead[1])), true)
      assert.deepEqual(page.missingKeys, [])
    })

    // ------------------------------------------------------------------ R6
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
