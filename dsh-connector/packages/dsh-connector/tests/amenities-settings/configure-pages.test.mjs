// The members' Configure pages (the settings redesign: the same staged cards as the connector page's Watchdog tab
// and Advanced → Adapter). Techniques: a decision table of the served rows → the plugins.row.config entries
// (either member alone, both, none; the connector row not needed), EP of the view (summary / page) and of the
// form state (read-only disables the card). Registered once per DSH version of the run.
import assert from 'node:assert/strict'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { settingsWorld } from '../support/settings-world.mjs'
import { PAGE, WORD } from '../support/settings-constants.mjs'
import { ROW, openConfigure } from './page.mjs'

const CARDS = Object.freeze({ [ROW.watchdog]: [PAGE.card.watchdog, PAGE.card.wdlimits], [ROW.adapter]: [PAGE.card.adapter] })

forEachVersion((sdk) => {
  for (const served of [[], [ROW.adapter], [ROW.watchdog], [ROW.adapter, ROW.watchdog]]) {
    caseTest(sdk, 'CFG-DT-01', served.join(' + ') || 'none', `members served: ${JSON.stringify(served)} (the connector row not) → Configure entries ${JSON.stringify(served.map(PAGE.rowKey))}`, async (t) => {
      const w = await settingsWorld(t, { sdk, connector: null, members: Object.fromEntries(served.map((row) => [row, {}])) })
      assert.deepEqual(w.entries(PAGE.rowSlot).map((e) => e.options.key).sort(), served.map(PAGE.rowKey).sort())
      assert.deepEqual(w.entries(PAGE.pluginSlot), [], 'a Plugins page entry without the connector row')
      assert.deepEqual(w.errors, [])
    })
  }
  for (const row of Object.values(ROW)) {
    caseTest(sdk, 'CFG-EP-01', row, `${row}: the summary view is one line of text, no controls; the page view shows ${CARDS[row].join(', ')}`, async (t) => {
      const { w, v } = await openConfigure(t, sdk, row)
      const summary = await w.mount(PAGE.rowSlot, (e) => e.options.key === PAGE.rowKey(row), { view: PAGE.view.summary })
      assert.ok(summary.text().trim().length > 0)
      assert.deepEqual(summary.find((n) => ['button', 'input', 'select'].includes(n.tag)), [])
      assert.deepEqual(v.cards(), CARDS[row])
    })
  }
  caseTest(sdk, 'CFG-EP-02', 'read-only', 'a form that is not writable: the card says Read-only and its fields are disabled', async (t) => {
    const { w, v } = await openConfigure(t, sdk, ROW.adapter)
    await w.setWritable(false, ROW.adapter)
    const card = v.card(PAGE.card.adapter)
    assert.ok(v.text(card).includes(WORD.readOnly), v.text(card))
    assert.equal(v.field(WORD.metadataUrl, card).props.disabled, true)
  })
})
