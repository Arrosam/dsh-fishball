// Model settings: the settings page (client.js) the owner picks the consultant model on, observed
// through its rendered controls, statuses and the writes it sends to the row's config form.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { FORM, PAGE, encode, openPage } from './support/settings-page.mjs'

const EFFORTS = Object.freeze([{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }])
const CATALOG = Object.freeze({ groups: [
  { id: 'p', name: 'Provider', models: [{ id: 'm', name: 'Model', reasoning: { efforts: EFFORTS, defaultEffort: 'high' } }, { id: 'plain', name: 'Plain' }] },
] })
const ROUTE = Object.freeze({ provider: 'p', model: 'm', reasoningEffort: 'low' })
const MISSING = Object.freeze({ provider: 'gone', model: 'old' })
const ready = (value, writable = true) => ({ form: { status: FORM.ready, value: { [PAGE.field]: value }, writable } })

describe('saved route as the consultant reads it', () => {
  test('a padded saved route matches its catalog entry and keeps its effort control', async () => {
    const page = openPage(ready({ provider: ' p ', model: 'm  ', reasoningEffort: ' low ' }))
    await page.resolveCatalog(CATALOG)
    const [model, effort] = page.selects()
    assert.equal(model.props.value, encode('p', 'm'))
    assert.ok(!page.options(model).some(([, text]) => text.startsWith('stored')), 'not labelled missing')
    assert.equal(effort?.props.value, 'low')
    assert.deepEqual(page.roles(PAGE.status), ['ready'])
  })

  test('a non-string effort is a malformed route: the page reads off, as consultant_ask does', async () => {
    const page = openPage(ready({ provider: 'p', model: 'm', reasoningEffort: 5 }))
    await page.resolveCatalog(CATALOG)
    assert.deepEqual(page.roles(PAGE.status), ['off'])
  })
})

describe('loading and unknown states are not decisions', () => {
  for (const settings of [false, true]) {
    test('a loading form shows only a loading status' + (settings ? ' (editor)' : ''), async () => {
      const page = openPage({ settings, form: { status: FORM.loading, value: undefined, writable: false } })
      await page.resolveCatalog(CATALOG)
      assert.deepEqual(page.selects(), [])
      assert.deepEqual(page.roles(PAGE.status), ['formLoading'])
      await page.setForm(ready(ROUTE).form)
      assert.equal(page.selects()[0].props.value, encode('p', 'm'))
      assert.deepEqual(page.writes, [])
    })
  }

  test('an unavailable form shows only the unavailable status', () => {
    const page = openPage({ form: { status: FORM.unavailable, value: undefined, writable: false } })
    assert.deepEqual(page.selects(), [])
    assert.deepEqual(page.roles(PAGE.status), ['unavailable'])
  })

  for (const [name, settle] of [['loading', async () => {}], ['failed', (page) => page.failCatalog()]]) {
    test('a saved route is shown neutrally while the catalog is ' + name, async () => {
      const page = openPage(ready(MISSING))
      await settle(page)
      const [model] = page.selects()
      assert.equal(model.props.value, encode('gone', 'old'))
      assert.deepEqual(page.options(model).find(([value]) => value === model.props.value), [encode('gone', 'old'), 'gone / old', true])
      assert.deepEqual(page.writes, [])
    })
  }

  test('only a read catalog proves a saved route missing', async () => {
    const page = openPage(ready(MISSING))
    await page.resolveCatalog(CATALOG)
    const [model] = page.selects()
    assert.deepEqual(page.options(model).find(([value]) => value === model.props.value), [encode('gone', 'old'), 'stored gone / old', true])
  })
})
