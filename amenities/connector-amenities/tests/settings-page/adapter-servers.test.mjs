// The adapter's server list (R4 and the lead's list rules, PG-LS-*): one list editor with its own
// Save writing the whole list at the revision read, refusing drafts its schema or rules refuse.
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FORMS, PAGE } from './constants.mjs'
import { edit, lastMutation, opened, press, row, setOp, show } from './steps.mjs'

const form = FORMS.find((f) => f.lists.length > 0)
const list = form.lists[0]
const L = list.name
const [nameField, urlField] = list.item
const start = () => ({ users: { [form.row]: { [L]: structuredClone(list.start) } } })

/** The page steps over this list. */
function listOf(p, v) {
  const items = () => v.items(L)
  const inputs = (index) => {
    const item = items()[index]
    assert.ok(item, 'item ' + index + ' exists: ' + items().length)
    const by = (field) => v.inputs(item).find((i) => i.props['aria-label'] === p.text(PAGE.key.item(L, field)))
    return { [nameField]: by(nameField), [urlField]: by(urlField) }
  }
  /** A list-level button (outside every item). */
  const button = (key) => v.button(p.text(key), v.list(L)).find((b) => !items().some((it) => v.buttons(it).includes(b)))
  const save = () => v.button(p.text(PAGE.key.save), v.list(L))[0]
  const invalid = (index, field) => String(inputs(index)[field].props['aria-invalid']) === 'true'
  async function add(entry) {
    await press(p, button(PAGE.key.add))
    const at = items().length - 1
    for (const field of list.item) await edit(p, inputs(at)[field], entry[field])
    return at
  }
  return { items, inputs, button, save, invalid, add }
}

forEachVersion((sdk) => {
  row(sdk, 'PG-LS-EP-01/UC-01', L, 'one labelled item per stored entry and no Save before an edit; Add adds an empty item, filled and saved → one set of the whole list at the read revision', async (t) => {
    const { p, v } = await opened(t, sdk, form.row, start())
    const ls = listOf(p, v)
    assert.deepEqual(ls.items().map((_, i) => Object.fromEntries(list.item.map((f) => [f, ls.inputs(i)[f]?.props.value]))), list.start)
    assert.equal(ls.save(), undefined, 'no list Save before an edit')
    await press(p, ls.button(PAGE.key.add))
    assert.deepEqual(list.item.map((f) => ls.inputs(list.start.length)[f].props.value), ['', ''], 'an empty item')
    for (const field of list.item) await edit(p, ls.inputs(list.start.length)[field], list.added[field])
    assert.equal(ls.save()?.props.disabled, false, 'list Save enabled')
    await press(p, ls.save())
    assert.deepEqual(lastMutation(p, form.row)?.ops, setOp(L, [...list.start, list.added]))
    assert.equal(lastMutation(p, form.row).expected, PAGE.firstRevision)
    assert.deepEqual(p.host(form.row).user[L], [...list.start, list.added])
  })

  row(sdk, 'PG-LS-UC-02', L, 'edit-only Save updates the existing server; remove-only Save preserves the survivor, then writes [] on last removal', async (t) => {
    const { p, v } = await opened(t, sdk, form.row, start())
    const ls = listOf(p, v)
    async function saveList(value) {
      const before = p.host(form.row).mutations.length
      await press(p, ls.save())
      assert.equal(p.host(form.row).mutations.length, before + 1, 'one write for this Save')
      assert.deepEqual(lastMutation(p, form.row).ops, setOp(L, value))
    }
    const removeFirst = () => press(p, v.button(p.text(PAGE.key.remove), ls.items()[0])[0])
    const survivor = { ...list.start[1], [urlField]: list.added[urlField] }
    await edit(p, ls.inputs(1)[urlField], survivor[urlField])
    await saveList([list.start[0], survivor])
    await removeFirst()
    assert.equal(ls.items().length, list.start.length - 1)
    await saveList([survivor])
    await removeFirst()
    await saveList([])
  })

  row(sdk, 'PG-LS-DT-01', 'refused', `each refused new item blocks the list Save (${list.refused.map((r) => r.label).join(', ')}); a rule-refused field is aria-invalid`, async (t) => {
    const { p, v } = await opened(t, sdk, form.row, start())
    const ls = listOf(p, v)
    for (const rule of list.refused) {
      const at = await ls.add(rule.entry)
      const save = ls.save()
      assert.equal(save?.props.disabled, true, rule.label + ' (' + rule.why + ') blocks Save: ' + show(rule.entry))
      await press(p, save)
      if (rule.invalid) assert.ok(ls.invalid(at, rule.invalid), rule.label + ': ' + rule.invalid + ' marked invalid')
      await press(p, ls.button(PAGE.key.discard))
      assert.equal(ls.items().length, list.start.length, rule.label + ': discarded')
    }
    assert.deepEqual(p.host(form.row).mutations, [], 'nothing written')
  })

  row(sdk, 'PG-LS-DT-01', 'accepted', `each accepted new item saves (${list.accepted.map((r) => r.label).join(', ')})`, async (t) => {
    const { p, v } = await opened(t, sdk, form.row, start())
    const ls = listOf(p, v)
    const saved = [...list.start]
    for (const rule of list.accepted) {
      const at = await ls.add(rule.entry)
      for (const field of list.item) assert.equal(ls.invalid(at, field), false, rule.label + ': ' + field + ' not marked invalid')
      await press(p, ls.save())
      saved.push(rule.entry)
      assert.deepEqual(lastMutation(p, form.row)?.ops, setOp(L, saved), rule.label + ' (' + rule.why + ') is written')
    }
  })

  row(sdk, 'PG-LS-ST-01', 'refused', 'a save the Host refuses shows an error and keeps the draft; the next save lands', async (t) => {
    const { p, v } = await opened(t, sdk, form.row, start())
    const ls = listOf(p, v)
    await ls.add(list.added)
    p.refuseNext(form.row)
    await press(p, ls.save())
    assert.ok(v.alerts().length > 0, 'an error is shown: ' + show(v.text()))
    assert.equal(ls.inputs(list.start.length)[nameField].props.value, list.added[nameField], 'the draft is kept')
    assert.deepEqual(p.host(form.row).user[L], list.start, 'the Host is unchanged')
    await press(p, ls.save())
    assert.deepEqual(p.host(form.row).user[L], [...list.start, list.added], 'the retry lands')
  })

  row(sdk, 'PG-LS-ST-01', 'stale', 'another editor saved after editing began → the save carries the old revision, is refused, the draft is kept', async (t) => {
    const { p, v } = await opened(t, sdk, form.row, start())
    const ls = listOf(p, v)
    await ls.add(list.added)
    await p.external(form.row, setOp(list.otherField, list.otherValue))
    await press(p, ls.save())
    const m = lastMutation(p, form.row)
    assert.equal(m?.expected, PAGE.firstRevision, 'the revision read when editing began')
    assert.notEqual(m.liveRevision, m.expected, 'fixture: the Host moved on')
    assert.ok(v.alerts().length > 0, 'an error is shown')
    assert.equal(ls.items().length, list.start.length + 1, 'the draft is kept')
  })
})
