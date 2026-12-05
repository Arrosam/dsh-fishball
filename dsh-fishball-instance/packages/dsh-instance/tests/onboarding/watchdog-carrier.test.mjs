/**
 * The Watchdog step after the umbrellas were deleted (owner decision 2026-12-05, relayed by the lead;
 * constants.mjs WATCHDOG_CARRIER): Watchdog ships inside dsh-agent-connector, the bundle the step
 * checks by name; its copy names dsh-agent-connector and dsh-connector-watchdog, never the deleted
 * dsh-connector-amenities. client.onboarding.js runs unread in ./page.mjs.
 *
 * Techniques:
 * - DT ONBOARD-CARRIER-DT-01: the main DSH's bundle list (carrier present or not, enabled, with an
 *   error, with or without expanded rows, the retired umbrella's name) → the Watchdog state shown;
 * - EP ONBOARD-CARRIER-EP-01: each shown state × language → its exact copy (tip on ready, missing
 *   hint, not-enabled hint);
 * - EP ONBOARD-CARRIER-EP-02: no string the onboarding registers, in any language, names the retired umbrella.
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { LANGS, UI_ATTR, UI_STEP, WATCHDOG_CARRIER, WATCHDOG_NS, WATCHDOG_STATE } from './constants.mjs'
import { advanceTo, openOnboardingPage } from './page.mjs'

const CARRIER = WATCHDOG_CARRIER.name
/** A row of the connector that is not Watchdog's (an expanded bundle without it). */
const OTHER_ROW = Object.freeze({ rowId: 'dsh-connector-adapter', moduleName: 'dsh-connector-adapter' })
const WATCHDOG_ROW = Object.freeze({ rowId: WATCHDOG_NS, moduleName: WATCHDOG_NS })
const ERROR = Object.freeze({ code: 'FBTEST_CARRIER_BROKEN' })
const bundle = (name, extra) => ({ name, installed: true, ...extra })

/** [part, the main DSH's bundles, the state the step shows] — Watchdog's namespace is not served in any row. */
const RULES = [
  ['nothing installed', [], WATCHDOG_STATE.missing],
  ['carrier disabled, rows not expanded', [bundle(CARRIER, { enabled: false })], WATCHDOG_STATE.disabled],
  ['carrier disabled, rows include Watchdog', [bundle(CARRIER, { enabled: false, rows: [OTHER_ROW, WATCHDOG_ROW] })], WATCHDOG_STATE.disabled],
  ['carrier disabled, rows without Watchdog', [bundle(CARRIER, { enabled: false, rows: [OTHER_ROW] })], WATCHDOG_STATE.missing],
  ['carrier failed to load', [bundle(CARRIER, { enabled: true, error: ERROR })], WATCHDOG_STATE.error],
  ['only the retired umbrella, disabled', [bundle(WATCHDOG_CARRIER.retired, { enabled: false })], WATCHDOG_STATE.missing],
]
/** The copy each shown state carries (EP-01); the ready state is opened with Watchdog served. */
const COPY_OF_STATE = Object.freeze({ [WATCHDOG_STATE.ready]: 'tip', [WATCHDOG_STATE.missing]: 'missingHint', [WATCHDOG_STATE.disabled]: 'notEnabledHint' })

const stateOf = (page) => page.byAttr(UI_ATTR.watchdogState)[0]?.props[UI_ATTR.watchdogState]

/** Opens the onboarding on its Watchdog step and waits for `state`. */
async function watchdogStep(t, sdk, { lang = LANGS[0], state, mainBundles = [] }) {
  const page = await openOnboardingPage(t, sdk, { lang, watchdogMode: state === WATCHDOG_STATE.ready ? WATCHDOG_STATE.ready : WATCHDOG_STATE.missing, mainBundles, mainPlugins: [] })
  await page.mountGate()
  await advanceTo(page, UI_STEP.watchdog)
  assert.ok(await page.until(() => stateOf(page) === state), 'expected the Watchdog state ' + state + ', got ' + stateOf(page))
  return page
}

eachSdk((sdk) => {
  for (const [part, mainBundles, state] of RULES) {
    caseTest(sdk, 'ONBOARD-CARRIER-DT-01', part, `DT main DSH bundles (${part}) → the Watchdog step shows "${state}"`, async (t) => {
      const page = await watchdogStep(t, sdk, { state, mainBundles })
      assert.equal(page.byAttr(UI_ATTR.watchdogSelect).length, 0, 'no model select without a served Watchdog')
      assert.deepEqual(page.world.errors, [])
    })
  }

  for (const [state, key] of Object.entries(COPY_OF_STATE)) {
    const mainBundles = RULES.find((rule) => rule[2] === state)?.[1] ?? []
    for (const lang of LANGS) {
      const expected = WATCHDOG_CARRIER.copy[lang][key]
      caseTest(sdk, 'ONBOARD-CARRIER-EP-01', state + ' ' + lang, `(${lang}) the Watchdog step in state "${state}" shows its ${key}: ${expected}`, async (t) => {
        const page = await watchdogStep(t, sdk, { lang, state, mainBundles })
        const text = page.text()
        assert.ok(text.includes(expected), 'the step shows ' + JSON.stringify(expected) + '; text: ' + text)
        assert.equal(text.includes(WATCHDOG_CARRIER.retired), false, 'the step names ' + WATCHDOG_CARRIER.retired)
      })
    }
  }

  caseTest(sdk, 'ONBOARD-CARRIER-EP-02', 'dictionaries', `no string the onboarding page registers, in ${LANGS.join(' or ')}, names ${WATCHDOG_CARRIER.retired}`, async (t) => {
    const page = await watchdogStep(t, sdk, { state: WATCHDOG_STATE.missing })
    const strings = [...page.registeredDicts.entries()].flatMap(([ns, dicts]) => LANGS.flatMap((lang) => Object.entries(dicts?.[lang] ?? {}).map(([key, text]) => ({ ns, lang, key, text }))))
    assert.ok(strings.length > 0, 'precondition: the page registered its dictionaries')
    assert.deepEqual(strings.filter(({ text }) => String(text).includes(WATCHDOG_CARRIER.retired)), [])
  })
})