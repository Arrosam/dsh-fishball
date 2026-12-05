/**
 * Heartbeat editing (R4): the user edits a configurable member row's settings on its page, over the
 * scripted page of page.mjs whose Host serves the member's real Config through DSH's own dsh-settings
 * and whose form primitives are DSH's own (client.js not read).
 *
 * Techniques: EP (PG-EP-04/05/06: controls, order, labels, hints, an unlabelled field), BVA (PG-BVA-01:
 * each number field's min/max edges), UC (PG-UC-02/03: two fields in one Save; emptied → unset, one
 * field per unset partition) and ST (PG-ST-02/03: ready → unavailable, writable → read-only; PG-ST-04:
 * two placements' drafts across a save and a schema change).
 */
import assert from 'node:assert/strict'
import { FORMS, PAGE } from './constants.mjs'
import { openUmbrellaPage, pageCase, servedFields, show, textOf } from './page.mjs'

/** A served schema with one more scalar field no dictionary labels, appended last. */
const withUnlabelled = (Schema, Config) => Schema.object({ ...Config.dict, [PAGE.unlabelledField]: Schema.natural().min(1).volatile().description(PAGE.unlabelledDescription) })
const lastMutation = (p, rowId) => p.host(rowId).mutations.at(-1)
const set = (field, value) => ({ op: PAGE.op.set, path: [field], value })
const byPath = (x, y) => x.path[0].localeCompare(y.path[0])
/** The text of the first <label> under a node. */
const labelOf = (node) => {
  const stack = [node]
  while (stack.length) { const n = stack.shift(); if (typeof n === 'string') continue; if (n.tag === 'label') return textOf(n); stack.push(...(n.children ?? [])) }
  return undefined
}
/** Opens one row's Configure page. */
async function opened(t, rowId, options) {
  const p = await openUmbrellaPage(t, options)
  return { p, v: await p.openRow(rowId) }
}
/**
 * The controls a served schema gives (R4 as the requirement owner corrected it on 2026-11-22): the
 * number/string fields inside DSH's SettingsForm in schema order, then the array-of-objects (list)
 * fields after that form, in schema order (SettingsForm draws its one Save after its children, and a
 * list has its own Save).
 */
function expectedControls(fields) {
  const isList = (f) => f.node.type === 'array'
  return [...fields.filter((f) => !isList(f)), ...fields.filter(isList)].map((f) => ({ kind: isList(f) ? 'list' : 'setting', name: f.name }))
}

export function registerEditingCases() {
  for (const form of FORMS) {
    pageCase('PG-EP-04', form.row, `${form.row} {view: 'page'}: one control per top-level served field: the scalar fields in schema order, then the list fields in schema order`, async (t) => {
      const { p, v } = await opened(t, form.row)
      const fields = servedFields(p.host(form.row).view.schema)
      assert.deepEqual(fields.map((f) => f.name), form.order, 'fixture: the served schema order')
      assert.deepEqual(v.controls(), expectedControls(fields))
    })
    for (const lang of Object.values(PAGE.lang)) {
      pageCase('PG-EP-05', form.row + ' ' + lang, `${form.row} in ${lang}: each label is the umbrella dictionary's, each hint the field's schema description`, async (t) => {
        const { p, v } = await opened(t, form.row, { lang })
        for (const { name, node } of servedFields(p.host(form.row).view.schema)) {
          const expected = p.text(PAGE.key.field(name), lang)
          assert.ok(expected?.length > 0, 'the dictionary labels ' + name + ' in ' + lang)
          const control = node.type === 'array' ? v.list(name) : v.setting(name)
          assert.ok(control, 'a control for ' + name)
          const shown = textOf(control)
          if (node.type !== 'array') assert.equal(labelOf(control), expected, name + ' label')
          else assert.ok(shown.includes(expected), name + ' list title: ' + show(shown))
          assert.ok(shown.includes(node.meta.description), name + ' hint is its description: ' + show(shown))
        }
      })
    }
    pageCase('PG-EP-06', form.row, `${form.row}: a served field the dictionary has no label for still renders, labelled with its name`, async (t) => {
      const { p, v } = await opened(t, form.row, { extend: { [form.row]: withUnlabelled } })
      assert.equal(p.text(PAGE.key.field(PAGE.unlabelledField)), undefined, 'fixture: no label')
      assert.equal(labelOf(v.setting(PAGE.unlabelledField)), PAGE.unlabelledField)
      const fields = servedFields(p.host(form.row).view.schema)
      assert.equal(fields.at(-1).name, PAGE.unlabelledField, 'fixture: appended last')
      assert.deepEqual(v.controls(), expectedControls(fields))
    })

    const numbers = form.settings.filter((s) => s.kind === PAGE.kind.number)
    for (const f of numbers) {
      const max = f.max === undefined ? [] : [f.max]
      const invalid = [f.min - 1, ...max.map((m) => m + 1), f.min + PAGE.fraction, PAGE.text]
      pageCase('PG-BVA-01', f.name, f.name + ': invalid drafts block writes; the legal boundaries save a number', async (t) => {
        const { p, v } = await opened(t, form.row)
        for (const value of invalid) {
          await p.edit(v.input(f.name), String(value))
          assert.equal(p.formSave(v)?.props.disabled, true, 'Save is disabled for ' + show(value))
          await p.press(p.formSave(v))
        }
        assert.equal(p.host(form.row).mutations.length, 0, 'no invalid values were written')
        for (const value of [f.min, ...max]) {
          await p.edit(v.input(f.name), String(value))
          assert.equal(p.formSave(v)?.props.disabled, false, 'Save is enabled for ' + value)
          await p.press(p.formSave(v))
          const mutation = lastMutation(p, form.row)
          assert.deepEqual(mutation?.ops, [set(f.name, value)])
          if (value === f.min) assert.equal(mutation.expected, PAGE.firstRevision, 'the initial revision is sent')
          assert.equal(p.host(form.row).user[f.name], value, 'the host stored a number')
        }
      })
    }
    const [a, b] = numbers
    pageCase('PG-UC-02', form.row, `${form.row}: two fields staged are written together by one Save (one mutate, two ops)`, async (t) => {
      const { p, v } = await opened(t, form.row)
      await p.edit(v.input(a.name), String(a.min))
      await p.edit(v.input(b.name), String(b.min))
      await p.press(p.formSave(v))
      assert.equal(p.host(form.row).mutations.length, 1)
      assert.deepEqual(lastMutation(p, form.row).ops.sort(byPath), [set(a.name, a.min), set(b.name, b.min)].sort(byPath))
    })
    for (const f of numbers.filter((s) => form.unsetPartitions.includes(s.name))) {
      pageCase('PG-UC-03', f.name, `${f.name} set by the user, emptied and saved → mutate([{op: 'unset', path: ['${f.name}']}])`, async (t) => {
        const { p, v } = await opened(t, form.row, { users: { [form.row]: { [f.name]: f.min } } })
        assert.equal(v.input(f.name).props.value, String(f.min), 'shows the stored value')
        await p.edit(v.input(f.name), '')
        await p.press(p.formSave(v))
        assert.deepEqual(lastMutation(p, form.row)?.ops, [{ op: PAGE.op.unset, path: [f.name] }])
        assert.equal(Object.hasOwn(p.host(form.row).user, f.name), false)
      })
    }

    pageCase('PG-ST-02', form.row, `${form.row}: status 'unavailable' shows the unavailable message instead of controls`, async (t) => {
      const { p, v } = await opened(t, form.row)
      assert.ok(v.inputs().length > 0, 'controls while ready')
      await p.setStatus(form.row, PAGE.status.unavailable)
      assert.equal(v.inputs().length, 0, 'no control: ' + v.text())
      assert.ok(v.text().includes(p.text(PAGE.key.unavailable)), 'the unavailable message: ' + show(v.text()))
    })
    pageCase('PG-ST-03', form.row, `${form.row}: writable false disables every control`, async (t) => {
      const { p, v } = await opened(t, form.row)
      await p.setWritable(false)
      assert.ok(v.inputs().length > 0)
      for (const input of v.inputs()) assert.equal(input.props.disabled, true, 'disabled: ' + show(input.props))
      for (const button of v.buttons()) assert.equal(button.props.disabled, true, 'button disabled: ' + textOf(button))
    })
    pageCase('PG-ST-04', form.row, `${form.row}: each placement keeps its own draft; saving one leaves the other's draft across the equivalent re-served schema, and a changed schema rebuilds it`, async (t) => {
      const { p, v: configure } = await opened(t, form.row)
      const editor = await p.open(PAGE.slot.editor, form.row)
      await p.edit(configure.input(a.name), String(a.min))
      await p.edit(editor.input(b.name), String(b.min))
      assert.equal(configure.input(b.name).props.value, '', 'the drafts are per placement')
      await p.press(p.formSave(configure))
      assert.deepEqual(lastMutation(p, form.row).ops, [set(a.name, a.min)])
      assert.equal(editor.input(b.name).props.value, String(b.min), 'the other draft survives the refresh')
      await p.reschema(form.row, withUnlabelled)
      assert.equal(editor.input(b.name).props.value, '', 'a changed schema rebuilds the draft')
      assert.ok(editor.setting(PAGE.unlabelledField), 'and shows the new field')
    })
  }
}
