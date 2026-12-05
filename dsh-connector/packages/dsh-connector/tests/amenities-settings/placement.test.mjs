// Where the Adapter + Watchdog editors appear and when: the chunk the connector owns, its start by the
// connector's client.js, the identity each owner (bundleId) gives the entries, the served lifecycle,
// the summary, the controls and labels a served schema gives, and the two placements (Plugins row
// page, Fishball settings card). USE-CASES.md beside this file.
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { AMENITIES, FORMS, GAP, OWNERS, PAGE, VIA } from './constants.mjs'
import { openAmenitiesPage, servedFields, textOf } from './page.mjs'
import { edit, findLabel, formSave, inputOf, opened, openRow, press, row, show } from './steps.mjs'

const ROW_IDS = AMENITIES.rows.map((r) => r.id)
const [ADAPTER, WATCHDOG] = ROW_IDS
const isModelNode = (node) => node.type === 'object' && node.dict?.provider?.type === 'string' && node.dict?.model?.type === 'string'
/** Whether the page draws a control for a served field of `form` (FORMS undrawn: a known gap, a todo case). */
const drawnIn = (form) => (field) => !(form?.undrawn ?? []).includes(field.name)
/** A served field's control kind: a model selector, a list (array field) or a scalar setting. */
const kindOf = (node) => (isModelNode(node) ? 'model' : node.type === 'array' ? 'list' : 'setting')
/** The controls a served schema gives: model selectors first, then the form's scalar fields, then the lists, each in schema order. */
const expectedControls = (fields, form) => ['model', 'setting', 'list'].flatMap((kind) => fields.filter((f) => drawnIn(form)(f) && kindOf(f.node) === kind).map((f) => ({ kind, name: f.name })))
/** The live keys of a slot (Plugins slots by key, the settings card by id), sorted. */
const keysOf = (p, slot = PAGE.slot.row) => p.entries(slot).map((e) => e.options.key ?? e.options.id).sort()
/** Every string of every language of the owner's dictionary. */
const dictionaryTexts = (p) => Object.values(PAGE.lang).flatMap((lang) => Object.values(p.dictionary(lang) ?? {})).filter((v) => typeof v === 'string')

forEachVersion((sdk) => {
  row(sdk, 'PG-EP-01', 'chunk', `${AMENITIES.chunkName} registers under ${AMENITIES.loaderId} as chunk ${AMENITIES.chunkName}, exports ${AMENITIES.exportName}, whose plugin injects ${AMENITIES.inject.join(', ')}`, async (t) => {
    const p = await openAmenitiesPage(t, { sdk })
    assert.deepEqual([p.definition.id, p.definition.chunk], [AMENITIES.loaderId, AMENITIES.chunkName])
    assert.equal(typeof (p.plugin.default ?? p.plugin).apply, 'function', 'amenitiesPart(bundleId) is a cordis plugin')
    for (const name of AMENITIES.inject) assert.ok(p.injected.includes(name), 'inject has ' + name + ': ' + show(p.injected))
    assert.deepEqual([...new Set(p.required)].sort(), [PAGE.require.primitives, PAGE.require.react].sort(), 'only React and DSH\'s primitives are required')
    assert.deepEqual(p.errors, [], 'no page error')
  })

  // The connector's client.js starts the part as a sub-plugin while its row runs (as it starts client.marks.js).
  row(sdk, 'PG-ST-04', 'connector entry', `the connector's client.js requests ./${AMENITIES.chunkName} and starts ${AMENITIES.exportName}('${OWNERS.connector.bundleId}'): its entries live while the connector's plugin runs, gone when it stops`, async (t) => {
    const p = await openAmenitiesPage(t, { sdk, via: VIA.entry })
    assert.deepEqual([p.definition.id, p.definition.chunk], [AMENITIES.loaderId, undefined], 'the page loaded the connector\'s entry')
    assert.ok(p.chunks().includes('./' + AMENITIES.chunkName), 'requested chunks: ' + show(p.chunks()))
    assert.deepEqual(keysOf(p), ROW_IDS.map(p.rowKey).sort())
    assert.deepEqual(keysOf(p, PAGE.slot.editor), [...ROW_IDS].sort())
    assert.ok(p.dictionaries.has(OWNERS.connector.locale), 'the part\'s dictionary namespace: ' + show([...p.dictionaries.keys()]))
    await p.fiber.dispose()
    await p.settle()
    assert.deepEqual([...keysOf(p), ...keysOf(p, PAGE.slot.editor)], [], 'stopping the connector\'s plugin withdraws the part\'s entries')
  })

  // Decision table: which namespaces DSH serves → plugins.bundle.config entries. The key
  // dsh-agent-connector there belongs to the connector's own settings page (row dsh-connector);
  // the part adds none (the umbrella's "installs the amenities" hint is gone).
  for (const [rule, served, expected] of [
    [1, [ADAPTER, WATCHDOG], []],
    [2, ['dsh-connector'], [OWNERS.connector.bundleId]],
    [3, ['dsh-connector', ADAPTER, WATCHDOG], [OWNERS.connector.bundleId]],
  ]) {
    row(sdk, 'PG-DT-03', rule, `connector entry, served ${show(served)} → plugins.bundle.config keys ${show(expected)}`, async (t) => {
      const p = await openAmenitiesPage(t, { sdk, via: VIA.entry, served })
      assert.deepEqual(keysOf(p, PAGE.slot.bundle), expected)
    })
  }

  for (const owner of Object.values(OWNERS)) {
    row(sdk, 'PG-DT-02', owner.label, `${AMENITIES.exportName}('${owner.bundleId}'): row keys ${owner.bundleId}#<row>, card ids = row ids at orders ${AMENITIES.rows.map((r) => r.order).join(' / ')} and priority ${owner.priority}, dictionary ${owner.locale}; no plugins.bundle.config entry and no amenities hint`, async (t) => {
      const p = await openAmenitiesPage(t, { sdk, owner })
      assert.deepEqual(keysOf(p), ROW_IDS.map((id) => PAGE.rowKey(owner.bundleId, id)).sort())
      for (const { id, order } of AMENITIES.rows) {
        const card = p.entry(PAGE.slot.editor, id)
        assert.ok(card, 'a settings-card editor for ' + id)
        assert.equal(card.options.order, order, id + ' card order')
        assert.equal(card.options.priority ?? PAGE.defaultPriority, owner.priority, id + ' card priority')
      }
      assert.deepEqual(keysOf(p, PAGE.slot.bundle), [], 'no plugins.bundle.config entry')
      for (const lang of Object.values(PAGE.lang)) assert.ok(p.dictionary(lang), 'a ' + lang + ' dictionary in ' + owner.locale + ': ' + show([...p.dictionaries.keys()]))
      assert.ok(!dictionaryTexts(p).some((text) => AMENITIES.withdrawnHint.test(text)), 'no amenities hint text')
      assert.deepEqual(p.errors, [], 'no page error')
    })

    row(sdk, 'PG-DT-01/ST-01', owner.label + ' served lifecycle', 'Configure entries track served member rows independently, ignoring other namespaces; no bundle entry in any state; disposal withdraws them', async (t) => {
      const p = await openAmenitiesPage(t, { sdk, owner, served: [] })
      const both = ROW_IDS.map(p.rowKey).sort()
      const expectState = (rowKeys, cardIds, state) => {
        assert.deepEqual(keysOf(p), rowKeys, state + ': row entries')
        assert.deepEqual(keysOf(p, PAGE.slot.editor), cardIds, state + ': card entries')
        assert.deepEqual(keysOf(p, PAGE.slot.bundle), [], state + ': no bundle entry')
      }
      expectState([], [], 'none served')
      for (const id of AMENITIES.excluded) await p.serve(id)
      expectState([], [], 'only excluded namespaces served')
      await p.serve(ADAPTER)
      expectState([p.rowKey(ADAPTER)], [ADAPTER], 'adapter served')
      await p.serve(WATCHDOG)
      expectState(both, [...ROW_IDS].sort(), 'both served')
      await p.serve(ADAPTER, false)
      expectState([p.rowKey(WATCHDOG)], [WATCHDOG], 'adapter withdrawn')
      await p.serve(ADAPTER)
      expectState(both, [...ROW_IDS].sort(), 'adapter served again')
      await p.fiber.dispose()
      await p.settle()
      expectState([], [], 'disposed')
    })
  }

  row(sdk, 'PG-EP-03', 'both rows', "{view: 'summary'}: one short line of text, no controls", async (t) => {
    const p = await openAmenitiesPage(t, { sdk })
    for (const id of ROW_IDS) {
      const v = await openRow(p, id, PAGE.view.summary)
      const text = v.text().trim()
      assert.ok(text.length > 0 && !text.includes('\n'), id + ': one non-empty line: ' + show(text))
      assert.equal(v.inputs().length, 0, id + ': the summary has no controls')
    }
  })

  for (const form of FORMS) {
    row(sdk, 'PG-EP-04/05', form.row, `${form.row}: one control per served field in schema order (models, scalars, lists), each labelled by the dictionary in en and zh, hinted by its description`, async (t) => {
      for (const lang of [PAGE.lang.en, PAGE.lang.zh]) {
        const { p, v } = await opened(t, sdk, form.row, { lang })
        const fields = servedFields(p.host(form.row).view.schema)
        assert.deepEqual(fields.map((f) => f.name), form.order, 'fixture: the served schema order')
        assert.deepEqual(v.controls(), expectedControls(fields, form))
        for (const { name, node } of fields.filter(drawnIn(form))) {
          // A known unlabelled field shows under its own name (R4's fallback); its label is a todo case.
          const expected = form.unlabelled.includes(name) ? name : p.text(PAGE.key.field(name), lang)
          assert.ok(expected?.length > 0, 'the dictionary labels ' + name + ' in ' + lang)
          const control = v[kindOf(node)](name)
          const shown = textOf(control)
          if (node.type !== 'array') assert.equal(findLabel(control), expected, name + ' label')
          else assert.ok(shown.includes(expected), name + ' list title: ' + show(shown))
          // Watchdog's newer settings carry no description by the owner's choice (no model-written UI text).
          if (node.meta?.description) assert.ok(shown.includes(node.meta.description), name + ' hint is its description: ' + show(shown))
        }
      }
    })

    for (const name of form.undrawn) test(caseName(sdk, 'PG-EP-04/05', form.row + ' ' + name, `${form.row}: the served field ${name} gets a labelled control`), { todo: GAP.undrawn(name) }, () => {})
    for (const name of form.unlabelled) test(caseName(sdk, 'PG-EP-04/05', form.row + ' ' + name, `${form.row}: the dictionary labels ${name} in en and zh`), { todo: GAP.unlabelled(name) }, () => {})

    row(sdk, 'PG-ST-02/03', form.row, `${form.row}: writable false disables every control, true enables them again; status 'unavailable' then replaces them with the unavailable message`, async (t) => {
      const { p, v } = await opened(t, sdk, form.row)
      const controls = () => [...v.inputs(), ...v.selects()]
      await p.setWritable(false)
      assert.ok(v.inputs().length > 0)
      for (const control of [...controls(), ...v.buttons()]) assert.equal(control.props.disabled, true, 'disabled: ' + textOf(control) + show(control.props))
      await p.setWritable(true)
      for (const control of controls()) assert.notEqual(control.props.disabled, true, 'enabled again: ' + show(control.props))
      await p.setStatus(form.row, PAGE.status.unavailable)
      assert.equal(controls().length, 0, 'no control: ' + v.text())
      assert.ok(v.text().includes(p.text(PAGE.key.unavailable)), 'the unavailable message: ' + show(v.text()))
    })

    row(sdk, 'PG-EP-04/06', form.row + ' appended', 'an unlabelled scalar field appended to the served schema renders under its own name after the other scalars and before any list', async (t) => {
      const extend = { [form.row]: (Schema, Config) => Schema.object({ ...Config.dict, [PAGE.unlabelledField]: Schema.natural().min(1).volatile().description('fbtest unlabelled') }) }
      const { p, v } = await opened(t, sdk, form.row, { extend })
      const fields = servedFields(p.host(form.row).view.schema)
      assert.equal(fields.at(-1).name, PAGE.unlabelledField, 'fixture: appended last')
      assert.deepEqual(v.controls(), expectedControls(fields, form))
      assert.equal(p.text(PAGE.key.field(PAGE.unlabelledField)), undefined, 'fixture: no label')
      assert.equal(findLabel(v.setting(PAGE.unlabelledField)), PAGE.unlabelledField)
    })
  }

  const adapter = FORMS.find((f) => f.lists.length > 0)
  row(sdk, 'PG-EP-07', 'two placements', 'the settings card frames the editor under its heading with labelled list inputs and no hints, the row page hints its inputs; the two keep independent drafts', async (t) => {
    const [setting] = adapter.settings
    const list = adapter.lists[0]
    const p = await openAmenitiesPage(t, { sdk, users: { [adapter.row]: { [list.name]: structuredClone(list.start) } } })
    const card = await openRow(p, adapter.row, PAGE.view.page, PAGE.slot.editor)
    const page = await openRow(p, adapter.row)
    const section = card.tree().find((n) => n.tag === 'section')
    const heading = section?.children?.find((n) => n.tag === 'h2')
    assert.ok(heading && textOf(heading).length > 0, 'the card is headed: ' + show(card.text()))
    assert.equal(section.props['aria-labelledby'], heading.props.id, 'the card is labelled by its heading')
    assert.deepEqual(card.controls(), page.controls(), 'both placements show the same controls')
    const label = p.text(PAGE.key.item(list.name, list.item[0]))
    assert.equal(findLabel(card.items(list.name)[0]), label, 'card list inputs carry visible labels')
    const [cardInput] = card.inputs(card.items(list.name)[0])
    assert.deepEqual([cardInput.props.placeholder, cardInput.props.title], [undefined, undefined], 'no placeholder or title hint on the card')
    const [rowInput] = page.inputs(page.items(list.name)[0])
    assert.equal(rowInput.props.placeholder, label, 'the row page uses the label as placeholder')
    assert.ok(rowInput.props.title?.length > 0, 'the row page hints the item field with its description')
    const description = servedFields(p.host(adapter.row).view.schema).find((f) => f.name === setting.name).node.meta.description
    assert.ok(page.text().includes(description) && !card.text().includes(description), 'hints show on the row page only')
    await edit(p, inputOf(card, setting.name), setting.sample)
    assert.notEqual(inputOf(page, setting.name).props.value, setting.sample, 'the row page keeps its own draft')
    assert.equal(formSave(p, page)?.props.disabled, true, 'the row page has nothing to save')
    await press(p, formSave(p, card))
    assert.deepEqual(p.host(adapter.row).user[setting.name], setting.sample, 'the card saves its draft')
  })
})