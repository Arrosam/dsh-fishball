// Watchdog's two staged cards on its Configure page (the same cards as the connector page's Watchdog tab). From the
// design's copy tips: patrol 60–86400 s, judgement 30–900 s, messages per check 1–100, bytes per check
// 1024–1048576; the judge model from DSH's catalog (with an effort when the model offers them); one switch
// "Supervise new sessions" (the owner, 2026-12-09: default on, replacing Supervise all starts and the Default scope
// row). Techniques: BVA of each limit (min−1, min, max, max+1), a state transition of the model (none → plain →
// with effort → another effort → none) and of the switch, DT of the stored switch value → shown state → the one
// op Save writes, EP of the card's rows (en and zh). Registered once per DSH version of the run.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
const SUPERVISE = 'superviseAllStarts'
const REMOVED = 'defaultScope'
/** The connector's bundled settings copy (en and zh tips ship there). */
const KIT_SOURCE = new URL('../../client.settings-kit.js', import.meta.url)
const supervise = (v, watchdog, name = WORD.superviseAll) => v.switchNamed(name, watchdog.card())
const checked = (v, watchdog) => supervise(v, watchdog).props['aria-checked']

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

  // DT: [label, stored member value, shown checked]. Unset or true reads on; only a stored false reads off; a stale
  // defaultScope changes nothing. One press then Save writes exactly one op: the opposite boolean, never defaultScope.
  const STORED = Object.freeze([
    ['unset', {}, true],
    ['true', { [SUPERVISE]: true }, true],
    ['false', { [SUPERVISE]: false }, false],
    ['unset, a stale defaultScope', { [REMOVED]: 'Read files under /work' }, true],
    ['false, a stale defaultScope', { [SUPERVISE]: false, [REMOVED]: 'Read files under /work' }, false],
  ])
  for (const [label, values, on] of STORED) {
    caseTest(sdk, 'WD-DT-01', 'stored ' + label, `stored ${label} → the switch reads ${on ? 'on' : 'off'}; pressed and saved → one op set ${SUPERVISE} ${!on}`, async (t) => {
      const { v, watchdog } = await cards(t, sdk, values)
      assert.equal(checked(v, watchdog), on)
      await v.press(supervise(v, watchdog))
      assert.equal(checked(v, watchdog), !on, 'the switch follows the press')
      assert.deepEqual(watchdog.writes(), [], 'saved before Save')
      await watchdog.save()
      assert.deepEqual(watchdog.writes(), [[set([SUPERVISE], !on)]])
    })
  }

  caseTest(sdk, 'WD-ST-02', 'supervise switch', 'unset (on) → off, Save writes false → on, Save writes true; pressed twice before a Save → nothing to save', async (t) => {
    const { v, watchdog } = await cards(t, sdk)
    await v.press(supervise(v, watchdog))
    await watchdog.save()
    assert.equal(checked(v, watchdog), false)
    await v.press(supervise(v, watchdog))
    await watchdog.save()
    assert.equal(checked(v, watchdog), true)
    await v.press(supervise(v, watchdog))
    await v.press(supervise(v, watchdog))
    assert.equal(watchdog.dirty(), false, 'back to the saved value: no Save shown')
    assert.deepEqual(watchdog.writes(), [[set([SUPERVISE], false)], [set([SUPERVISE], true)]])
  })

  caseTest(sdk, 'WD-EP-01', 'card rows', 'the Watchdog card shows the judge model and exactly one switch, "Supervise new sessions"; no "Default scope" row', async (t) => {
    const { v, watchdog } = await cards(t, sdk, { [REMOVED]: 'Read files under /work' })
    const card = watchdog.card()
    assert.equal(v.find((n) => n.tag === 'select', card).length, 1, 'the judge model select')
    assert.ok(v.text(card).includes(WORD.judgeModel), 'the judge model row')
    assert.deepEqual(v.switches(card).map((n) => n.props['aria-label']), [WORD.superviseAll])
    assert.equal(v.text(card).includes(WORD.removedScope), false, 'a Default scope row is shown')
    assert.deepEqual(v.find((n) => n.tag === 'input' && n.props['aria-label'] === WORD.removedScope, card), [])
  })

  caseTest(sdk, 'WD-EP-01', 'Chinese', 'in Chinese the one switch is named "监督新会话" and reads on when unset', async (t) => {
    const { w, v } = await openConfigure(t, sdk, ROW.watchdog, {}, { lang: 'zh' })
    const watchdog = memberCard(w, v, PAGE.card.watchdog, ROW.watchdog)
    assert.deepEqual(v.switches(watchdog.card()).map((n) => n.props['aria-label']), [WORD.superviseAllZh])
    assert.equal(supervise(v, watchdog, WORD.superviseAllZh).props['aria-checked'], true)
  })

  caseTest(sdk, 'WD-EP-01', 'tips', 'the settings copy ships the switch\'s English and Chinese tips once each', async () => {
    const source = await readFile(KIT_SOURCE, 'utf8')
    for (const tip of Object.values(WORD.superviseAllTip)) assert.equal(source.split(JSON.stringify(tip)).length - 1, 1, tip)
  })
})