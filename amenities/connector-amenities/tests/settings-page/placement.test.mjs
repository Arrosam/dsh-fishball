// Where the umbrella's editors appear and when (R4): the client module, the bundle hint, the served
// lifecycle of the configure entries, the summary, the controls and labels a served schema gives,
// and the two placements (Plugins row page, Fishball settings card). USE-CASES.md beside this file.
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FORMS, PAGE, UMBRELLA } from './constants.mjs'
import { openUmbrellaPage, servedFields, textOf } from './page.mjs'
import { edit, findLabel, formSave, inputOf, opened, openRow, press, row, show } from './steps.mjs'

const ROW_IDS = UMBRELLA.rows.map((r) => r.id)
const isModelNode = (node) => node.type === 'object' && node.dict?.provider?.type === 'string' && node.dict?.model?.type === 'string'
/** A served field's control kind: a model selector, a list (array field) or a scalar setting. */
const kindOf = (node) => (isModelNode(node) ? 'model' : node.type === 'array' ? 'list' : 'setting')
/** The controls a served schema gives: model selectors first, then the form's scalar fields, then the lists, each in schema order. */
const expectedControls = (fields) => ['model', 'setting', 'list'].flatMap((kind) => fields.filter((f) => kindOf(f.node) === kind).map((f) => ({ kind, name: f.name })))

forEachVersion((sdk) => {
  row(sdk, 'PG-EP-01', 1, `client.js registers one module ${UMBRELLA.id} whose settings plugin injects ${UMBRELLA.inject.join(', ')}`, async (t) => {
    const p = await openUmbrellaPage(t, { sdk })
    assert.equal(p.definition.id, UMBRELLA.id)
    assert.equal(typeof (p.plugin.default ?? p.plugin).apply, 'function')
    for (const name of UMBRELLA.inject) assert.ok(p.injected.includes(name), 'inject has ' + name + ': ' + show(p.injected))
    assert.deepEqual([...new Set(p.required)].sort(), [PAGE.require.primitives, PAGE.require.react].sort(), 'only React and DSH\'s primitives are required')
    assert.deepEqual(p.errors, [], 'no page error')
  })

  row(sdk, 'PG-EP-02', 1, 'the plugins.bundle.config hint stays, keyed by the umbrella\'s package name, and tells the user to open a component', async (t) => {
    const p = await openUmbrellaPage(t, { sdk })
    assert.deepEqual(p.entries(PAGE.slot.bundle).map((e) => e.options.key), [UMBRELLA.id])
    const text = (await p.open(PAGE.slot.bundle, UMBRELLA.id)).text()
    assert.equal(text.trim(), p.text(PAGE.key.hint), 'the hint text is the dictionary\'s')
    assert.match(text, /component/i, 'names a component: ' + show(text))
    assert.ok(p.text(PAGE.key.hint, PAGE.lang.zh)?.length > 0, 'a zh hint')
  })

  row(sdk, 'PG-DT-01/ST-01', 'served lifecycle', 'Configure entries track served member rows independently, ignoring other namespaces; disposal withdraws them', async (t) => {
    const p = await openUmbrellaPage(t, { sdk, served: [] })
    const keys = (slot = PAGE.slot.row) => p.entries(slot).map((e) => e.options.key ?? e.options.id).sort()
    const both = ROW_IDS.map(PAGE.rowKey).sort()
    const [adapter, watchdog] = ROW_IDS
    assert.deepEqual(keys(), [])
    for (const id of UMBRELLA.excluded) await p.serve(id)
    assert.deepEqual(keys(), [])
    await p.serve(adapter)
    assert.deepEqual(keys(), [PAGE.rowKey(adapter)])
    await p.serve(watchdog)
    assert.deepEqual(keys(), both)
    assert.deepEqual(keys(PAGE.slot.editor), [...ROW_IDS].sort(), 'one settings-card editor per served row')
    await p.serve(adapter, false)
    assert.deepEqual(keys(), [PAGE.rowKey(watchdog)])
    assert.deepEqual(keys(PAGE.slot.editor), [watchdog])
    await p.serve(adapter)
    assert.deepEqual(keys(), both)
    await p.fiber.dispose()
    await p.settle()
    assert.deepEqual([...keys(), ...keys(PAGE.slot.editor)], [], 'disposal withdraws every entry')
  })

  row(sdk, 'PG-EP-03', 'both rows', "{view: 'summary'}: one short line of text, no controls", async (t) => {
    const p = await openUmbrellaPage(t, { sdk })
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
        assert.deepEqual(v.controls(), expectedControls(fields))
        for (const { name, node } of fields) {
          const expected = p.text(PAGE.key.field(name), lang)
          assert.ok(expected?.length > 0, 'the dictionary labels ' + name + ' in ' + lang)
          const control = v[kindOf(node)](name)
          const shown = textOf(control)
          if (node.type !== 'array') assert.equal(findLabel(control), expected, name + ' label')
          else assert.ok(shown.includes(expected), name + ' list title: ' + show(shown))
          assert.ok(shown.includes(node.meta.description), name + ' hint is its description: ' + show(shown))
        }
      }
    })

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
      assert.deepEqual(v.controls(), expectedControls(fields))
      assert.equal(p.text(PAGE.key.field(PAGE.unlabelledField)), undefined, 'fixture: no label')
      assert.equal(findLabel(v.setting(PAGE.unlabelledField)), PAGE.unlabelledField)
    })
  }

  const adapter = FORMS.find((f) => f.lists.length > 0)
  row(sdk, 'PG-EP-07', 'two placements', 'the settings card frames the editor under its heading with labelled list inputs and no hints, the row page hints its inputs; the two keep independent drafts', async (t) => {
    const [setting] = adapter.settings
    const list = adapter.lists[0]
    const p = await openUmbrellaPage(t, { sdk, users: { [adapter.row]: { [list.name]: structuredClone(list.start) } } })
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
