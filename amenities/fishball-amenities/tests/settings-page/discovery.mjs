/**
 * Collection discovery (R4, R5): how the umbrella's client presents the collection and its members on
 * DSH's pages, over the scripted page of page.mjs (client.js not read). The bundle hint, each
 * configurable row's two placements — the Plugins page's Configure entry and the Settings page's
 * editor — while DSH serves its namespace, the summary view, and the client manifest.
 *
 * Techniques: EP (PG-EP-01/02/03/07: the plugin's surface, the hint, the summary, the editor entry), DT
 * (PG-DT-01: which namespaces are served × which placements exist), ST (PG-ST-01: not served → served →
 * withdrawn → served; plugin disposed) and a manifest row (PG-MF-01).
 */
import assert from 'node:assert/strict'
import { UMBRELLA as UMBRELLA_PKG } from '../support/packages.mjs'
import { FORMS, PAGE, UMBRELLA } from './constants.mjs'
import { openUmbrellaPage, pageCase, show } from './page.mjs'

const ROW_IDS = UMBRELLA.rows.map((r) => r.id)
/** The live placements: Configure entry keys and Settings editor ids, sorted. */
const placements = (p) => ({ rows: p.entries(PAGE.slot.row).map((e) => e.options.key).sort(), editors: p.entries(PAGE.slot.editor).map((e) => e.options.id).sort() })
const NONE = Object.freeze({ rows: [], editors: [] })

export function registerDiscoveryCases() {
  pageCase('PG-EP-01', 1, `client.js registers one module ${UMBRELLA.id} whose plugin injects ${UMBRELLA.inject.join(', ')}`, async (t) => {
    const p = await openUmbrellaPage(t)
    const registrations = p.definition()
    assert.equal(registrations.length, 1, '__ModuleLoader__.load calls: ' + registrations.length)
    assert.equal(registrations[0].id, UMBRELLA.id)
    const plugin = p.plugin().default ?? p.plugin()
    assert.equal(typeof plugin.apply, 'function')
    const inject = Array.isArray(plugin.inject) ? plugin.inject : Object.keys(plugin.inject ?? {})
    for (const name of UMBRELLA.inject) assert.ok(inject.includes(name), 'inject has ' + name + ': ' + show(inject))
    assert.deepEqual([...new Set(p.required())].sort(), [PAGE.require.primitives, PAGE.require.react].sort(), "only React and DSH's primitives are required")
    assert.deepEqual(p.world.errors, [], 'no module error')
    assert.deepEqual(p.world.failedFibers, [], 'no failed fiber')
  })

  pageCase('PG-EP-02', 1, "the plugins.bundle.config hint stays, keyed by the umbrella's package name, and tells the user to open a component to configure it", async (t) => {
    const p = await openUmbrellaPage(t)
    assert.deepEqual(p.entries(PAGE.slot.bundle).map((e) => e.options.key), [UMBRELLA.id])
    const text = (await p.open(PAGE.slot.bundle, UMBRELLA.id)).text()
    assert.equal(text.trim(), p.text(PAGE.key.hint), "the hint text is the dictionary's")
    assert.match(text, PAGE.component, 'names a component: ' + show(text))
    assert.ok(p.text(PAGE.key.hint, PAGE.lang.zh)?.length > 0, 'a zh hint')
  })

  pageCase('PG-DT-01', 'excluded', `served ${show(UMBRELLA.excluded)} too: still no Configure entry or Settings editor for them`, async (t) => {
    const p = await openUmbrellaPage(t)
    for (const id of UMBRELLA.excluded) await p.serve(id)
    assert.deepEqual(placements(p), { rows: ROW_IDS.map(PAGE.rowKey).sort(), editors: [...ROW_IDS].sort() })
  })
  for (const id of ROW_IDS) {
    pageCase('PG-ST-01', id, `${id}: its Configure entry and Settings editor appear when DSH serves it, are withdrawn when it stops, and come back once`, async (t) => {
      const p = await openUmbrellaPage(t, { served: [] })
      const both = { rows: [PAGE.rowKey(id)], editors: [id] }
      assert.deepEqual(placements(p), NONE, 'not served')
      await p.serve(id)
      assert.deepEqual(placements(p), both, 'served')
      await p.serve(id, false)
      assert.deepEqual(placements(p), NONE, 'withdrawn')
      await p.serve(id)
      assert.deepEqual(placements(p), both, 'served again, no duplicate')
    })
    pageCase('PG-EP-03', id, `${id} {view: 'summary'}: one short line of text`, async (t) => {
      const p = await openUmbrellaPage(t)
      const v = await p.openRow(id, PAGE.view.summary)
      const text = v.text().trim()
      assert.ok(text.length > 0, 'non-empty')
      assert.ok(!text.includes('\n'), 'one line: ' + show(text))
      assert.equal(v.inputs().length, 0, 'the summary has no controls')
    })
  }
  pageCase('PG-ST-01', 'dispose', 'disposing the client plugin withdraws every entry it registered (hint, Configure entries, Settings editors)', async (t) => {
    const p = await openUmbrellaPage(t)
    await p.fiber().dispose()
    await p.settle()
    assert.deepEqual({ ...placements(p), hints: p.entries(PAGE.slot.bundle) }, { ...NONE, hints: [] })
  })

  for (const form of FORMS) {
    pageCase('PG-EP-07', form.row, `${form.row}: the Settings editor is labelled with the row's title and shows it over the same fields as the Configure page`, async (t) => {
      const p = await openUmbrellaPage(t)
      const entry = p.entry(PAGE.slot.editor, form.row)
      assert.ok(entry, 'an editor entry with id ' + form.row)
      const title = p.text(PAGE.key.title(form.row))
      assert.ok(title?.length > 0, 'the dictionary titles ' + form.row)
      assert.equal(entry.options.label(), title)
      const editor = await p.open(PAGE.slot.editor, form.row)
      assert.ok(editor.text().startsWith(title), 'titled: ' + show(editor.text()))
      assert.deepEqual(editor.controls(), (await p.openRow(form.row)).controls())
    })
  }

  pageCase('PG-MF-01', UMBRELLA.id, `${UMBRELLA.id}'s dsh.client.inject includes ${UMBRELLA.clientInject}`, () => {
    const manifest = UMBRELLA_PKG.manifest()
    assert.ok(manifest.dsh?.client?.inject?.includes(UMBRELLA.clientInject), show(manifest.dsh?.client))
  })
}
