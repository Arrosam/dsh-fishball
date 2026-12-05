/**
 * Discovery (R4, R5 and the placement of 2026-12-05): how fishball-heartbeat's client presents its row
 * on DSH's pages, over the scripted page of page.mjs (client.js not read). The row's placements — the
 * Plugins page's Configure entry under each bundle that lists it (the package alone, or through
 * fishball-core) and the Settings page's editor — while DSH serves its namespace, no bundle hint, the
 * summary view, and the client manifest.
 *
 * Techniques: EP (PG-EP-01/02/03/07/08: the plugin's surface, no hint, the summary, the editor entry,
 * each Configure key), DT (PG-DT-01: which namespaces are served × which placements exist), ST
 * (PG-ST-01: not served → served → withdrawn → served; plugin disposed) and a manifest row (PG-MF-01).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { CLIENT, FORMS, PAGE } from './constants.mjs'
import { openHeartbeatPage, pageCase, show } from './page.mjs'

/** The live placements: Configure entry keys and Settings editor ids, sorted. */
const placements = (p) => ({ rows: p.entries(PAGE.slot.row).map((e) => e.options.key).sort(), editors: p.entries(PAGE.slot.editor).map((e) => e.options.id).sort() })
const servedPlacements = (ids) => ({ rows: ids.flatMap(PAGE.rowKeys).sort(), editors: [...ids].sort() })
const NONE = Object.freeze({ rows: [], editors: [] })

export function registerDiscoveryCases() {
  pageCase('PG-EP-01', 1, `client.js registers one module ${CLIENT.id} whose plugin injects ${CLIENT.inject.join(', ')}`, async (t) => {
    const p = await openHeartbeatPage(t)
    const registrations = p.definition()
    assert.equal(registrations.length, 1, '__ModuleLoader__.load calls: ' + registrations.length)
    assert.equal(registrations[0].id, CLIENT.id)
    const plugin = p.plugin().default ?? p.plugin()
    assert.equal(typeof plugin.apply, 'function')
    const inject = Array.isArray(plugin.inject) ? plugin.inject : Object.keys(plugin.inject ?? {})
    for (const name of CLIENT.inject) assert.ok(inject.includes(name), 'inject has ' + name + ': ' + show(inject))
    assert.deepEqual([...new Set(p.required())].sort(), [PAGE.require.primitives, PAGE.require.react].sort(), "only React and DSH's primitives are required")
    assert.deepEqual(p.world.errors, [], 'no module error')
    assert.deepEqual(p.world.failedFibers, [], 'no failed fiber')
  })

  pageCase('PG-EP-02', 'no hint', `no ${PAGE.slot.bundle} entry at all, with or without the other namespaces served`, async (t) => {
    const p = await openHeartbeatPage(t)
    assert.deepEqual(p.entries(PAGE.slot.bundle), [], 'served')
    for (const id of CLIENT.excluded) await p.serve(id)
    assert.deepEqual(p.entries(PAGE.slot.bundle), [], 'others served too')
  })

  pageCase('PG-DT-01', 'excluded', `served ${show(CLIENT.excluded)} too: still no Configure entry or Settings editor for them`, async (t) => {
    const p = await openHeartbeatPage(t)
    for (const id of CLIENT.excluded) await p.serve(id)
    assert.deepEqual(placements(p), servedPlacements(CLIENT.rows))
  })
  for (const id of CLIENT.rows) {
    pageCase('PG-ST-01', id, `${id}: its Configure entries (${PAGE.rowKeys(id).join(', ')}) and Settings editor appear when DSH serves it, are withdrawn when it stops, and come back once`, async (t) => {
      const p = await openHeartbeatPage(t, { served: [] })
      const all = servedPlacements([id])
      assert.deepEqual(placements(p), NONE, 'not served')
      await p.serve(id)
      assert.deepEqual(placements(p), all, 'served')
      await p.serve(id, false)
      assert.deepEqual(placements(p), NONE, 'withdrawn')
      await p.serve(id)
      assert.deepEqual(placements(p), all, 'served again, no duplicate')
    })
    for (const key of PAGE.rowKeys(id)) {
      pageCase('PG-EP-03', key, `${key} {view: 'summary'}: one short line of text`, async (t) => {
        const p = await openHeartbeatPage(t)
        const v = await p.openRow(id, PAGE.view.summary, key)
        const text = v.text().trim()
        assert.ok(text.length > 0, 'non-empty')
        assert.ok(!text.includes('\n'), 'one line: ' + show(text))
        assert.equal(v.inputs().length, 0, 'the summary has no controls')
      })
    }
  }
  pageCase('PG-ST-01', 'dispose', 'disposing the client plugin withdraws every entry it registered (Configure entries, Settings editors)', async (t) => {
    const p = await openHeartbeatPage(t)
    await p.fiber().dispose()
    await p.settle()
    assert.deepEqual({ ...placements(p), hints: p.entries(PAGE.slot.bundle) }, { ...NONE, hints: [] })
  })

  for (const form of FORMS) {
    pageCase('PG-EP-07', form.row, `${form.row}: the Settings editor (id ${CLIENT.editor.id}, order ${CLIENT.editor.order}) is labelled with the row's title and shows it over the same fields as the Configure page`, async (t) => {
      const p = await openHeartbeatPage(t)
      const entries = p.entries(PAGE.slot.editor)
      assert.deepEqual(entries.map((e) => [e.options.id, e.options.order]), [[CLIENT.editor.id, CLIENT.editor.order]])
      const title = p.text(PAGE.key.title(form.row))
      assert.ok(title?.length > 0, 'the dictionary titles ' + form.row)
      assert.equal(entries[0].options.label(), title)
      const editor = await p.open(PAGE.slot.editor, form.row)
      assert.ok(editor.text().startsWith(title), 'titled: ' + show(editor.text()))
      assert.deepEqual(editor.controls(), (await p.openRow(form.row)).controls())
    })
    // EP over the installation modes: the package alone and through fishball-core give one page over one namespace.
    for (const key of PAGE.rowKeys(form.row)) {
      const [field] = form.settings
      pageCase('PG-EP-08', key, `${key}: the Configure page shows the row's fields and a Save writes the row's own namespace`, async (t) => {
        const p = await openHeartbeatPage(t)
        const v = await p.openRow(form.row, PAGE.view.page, key)
        assert.deepEqual(v.controls().map((c) => c.name), form.order)
        await p.edit(v.input(field.name), String(field.min))
        await p.press(p.formSave(v))
        assert.deepEqual(p.host(form.row).mutations.map((m) => m.ops), [[{ op: PAGE.op.set, path: [field.name], value: field.min }]])
        assert.equal(p.host(form.row).user[field.name], field.min)
      })
    }
  }

  pageCase('PG-MF-01', CLIENT.id, `${CLIENT.id}'s manifest: dsh.client ${show(CLIENT.dshClient)}, exports ${CLIENT.exportKey} → ${CLIENT.exportFile}, files include ${CLIENT.shippedFile}`, () => {
    const manifest = JSON.parse(fs.readFileSync(CLIENT.manifest, 'utf8'))
    const client = manifest.dsh?.client
    assert.deepEqual({ platform: client?.platform, inject: [...(client?.inject ?? [])].sort() }, { platform: CLIENT.dshClient.platform, inject: [...CLIENT.dshClient.inject].sort() })
    assert.equal(manifest.exports?.[CLIENT.exportKey], CLIENT.exportFile)
    assert.ok(manifest.files?.includes(CLIENT.shippedFile), 'files: ' + show(manifest.files))
  })
}
