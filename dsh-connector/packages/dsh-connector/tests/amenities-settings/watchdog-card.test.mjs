// Watchdog's two staged cards on its Configure page (the same cards as the connector page's Watchdog tab). From the
// design's copy tips: patrol 60–86400 s, judgement 30–900 s, messages per check 1–100, bytes per check
// 1024–1048576; the judge model from DSH's catalog (with an effort when the model offers them); Supervise all
// starts; the default scope (empty unsets). Techniques: BVA of each limit (min−1, min, max, max+1), a state
// transition of the model (none → plain → with effort → another effort → none), DT of the Watchdog card's fields
// saved together. Registered once per DSH version of the run.
import assert from 'node:assert/strict'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { set, unset } from '../support/staged.mjs'
import { ROW, memberCard, openConfigure } from './page.mjs'

const LIMITS = Object.freeze([
  Object.freeze({ field: 'minCheckIntervalSeconds', min: 60, max: 86400 }),
  Object.freeze({ field: 'checkTimeoutSeconds', min: 30, max: 900 }),
  Object.freeze({ field: 'readMaxMessages', min: 1, max: 100 }),
  Object.freeze({ field: 'readMaxBytes', min: 1024, max: 1048576 }),
])
const [PROVIDER] = WORLD.catalog.groups
const choice = (model) => JSON.stringify([PROVIDER.id, model])

async function cards(t, sdk, values = {}) {
  const { w, v } = await openConfigure(t, sdk, ROW.watchdog, values)
  return { w, v, limits: memberCard(w, v, PAGE.card.wdlimits, ROW.watchdog, PAGE.attr.watchdogLimit), watchdog: memberCard(w, v, PAGE.card.watchdog, ROW.watchdog) }
}

forEachVersion((sdk) => {
  for (const { field, min, max } of LIMITS) {
    for (const [value, ok] of [[min - 1, false], [min, true], [max, true], [max + 1, false]]) {
      caseTest(sdk, 'WD-BVA-01', field + ' ' + value, `${field} ${value} → ${ok ? 'saved as a number' : '"' + WORD.invalid.range(min, max) + '", nothing written'}`, async (t) => {
        const { limits } = await cards(t, sdk)
        await limits.type(field, String(value))
        await limits.save()
        assert.deepEqual(limits.writes(), ok ? [[set([field], value)]] : [])
        if (!ok) assert.deepEqual(limits.phrases(), [WORD.invalid.range(min, max)])
      })
    }
  }

  caseTest(sdk, 'WD-ST-01', 'judge model', 'none → a plain model (Save writes it) → a model with efforts (its default effort) → another effort → none (Save unsets it)', async (t) => {
    const { v, watchdog } = await cards(t, sdk)
    const select = () => v.one(v.find((n) => n.tag === 'select', watchdog.card()), 'model select')
    const pick = async (value) => { await v.type(select(), value); await watchdog.save() }
    await pick(choice('plain'))
    await pick(choice('thinker'))
    await v.press(v.one(v.find((n) => n.props.role === WORLD.role.radio && v.text(n) === 'High', watchdog.card()), 'High'))
    await watchdog.save()
    await pick('')
    assert.deepEqual(watchdog.writes(), [
      [set(['model'], { provider: PROVIDER.id, model: 'plain' })],
      [set(['model'], { provider: PROVIDER.id, model: 'thinker', reasoningEffort: 'low' })],
      [set(['model'], { provider: PROVIDER.id, model: 'thinker', reasoningEffort: 'high' })],
      [unset(['model'])],
    ])
  })

  caseTest(sdk, 'WD-DT-01', 'supervise and scope', 'Supervise all starts switched on and a default scope typed → one Save writes both; the scope emptied and the switch off → one Save writes false and unsets the scope', async (t) => {
    const { v, watchdog } = await cards(t, sdk)
    const supervise = () => v.switchNamed(WORD.superviseAll, watchdog.card())
    await v.press(supervise())
    await watchdog.type(WORD.defaultScope, 'Read files under /work')
    assert.deepEqual(watchdog.writes(), [], 'saved before Save')
    await watchdog.save()
    await v.press(supervise())
    await watchdog.type(WORD.defaultScope, '')
    await watchdog.save()
    assert.deepEqual(watchdog.writes(), [
      [set(['superviseAllStarts'], true), set(['defaultScope'], 'Read files under /work')],
      [set(['superviseAllStarts'], false), unset(['defaultScope'])],
    ])
  })
})
