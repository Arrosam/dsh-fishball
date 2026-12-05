// Model settings: the row's Config (parsed by the installed DSH's schemastery) and the settings page
// (client.js) the owner picks the consultant model on, observed through its rendered controls,
// statuses and the writes it sends to the row's config form.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { SDK } from './support/sdk.mjs'
import { FORM, PAGE, encode, openPage } from './support/settings-page.mjs'

const { Config, readModel } = await import('../src/config.js')

const EFFORTS = Object.freeze([{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }])
const CATALOG = Object.freeze({ groups: [
  { id: 'p', name: 'Provider', models: [{ id: 'm', name: 'Model', reasoning: { efforts: EFFORTS, defaultEffort: 'high' } }, { id: 'plain', name: 'Plain' },
    { id: 'first', name: 'First', reasoning: { efforts: EFFORTS } }] },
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
describe('the row Config', () => {
  test('EP: the volatile model field parses unset, a route with or without effort, and the retired string as unset', { skip: SDK.skip }, () => {
    assert.equal(Config.dict?.[PAGE.field]?.meta?.volatile, true)
    assert.equal(typeof Config({ model: ROUTE })[PAGE.field].get, 'function', 'a live reference')
    for (const [model, read] of [[undefined, {}], [MISSING, MISSING], [ROUTE, ROUTE], ['review-provider/review-model', {}]]) {
      assert.deepEqual(readModel(Config(model === undefined ? {} : { model })), read, JSON.stringify(model))
    }
  })

  test('DT: readModel reads a live reference at each call, a plain value, or undefined', () => {
    let current = MISSING
    const live = { model: { get: () => current } }
    assert.equal(readModel(live), MISSING)
    current = ROUTE
    assert.equal(readModel(live), ROUTE)
    assert.equal(readModel({ model: ROUTE }), ROUTE)
    assert.equal(readModel({}), undefined)
    assert.equal(readModel(undefined), undefined)
  })
})

describe('picking writes the whole field', () => {
  const p = (model, reasoningEffort) => ({ provider: 'p', model, ...(reasoningEffort && { reasoningEffort }) })
  /** [saved route, select (0 model, 1 effort), picked value, expected writes]. */
  const rows = [
    [p('plain', 'low'), 0, encode('p', 'm'), [['set', PAGE.field, p('m', 'low')]], 'keeps a saved effort the new model offers'],
    [p('plain', 'max'), 0, encode('p', 'm'), [['set', PAGE.field, p('m', 'high')]], 'else takes the model default'],
    [p('plain'), 0, encode('p', 'first'), [['set', PAGE.field, p('first', 'low')]], 'else the first effort'],
    [ROUTE, 0, encode('p', 'plain'), [['set', PAGE.field, p('plain')]], 'a model without efforts drops the effort'],
    [ROUTE, 0, '', [['unset', PAGE.field]], 'clearing unsets the field'],
    [ROUTE, 0, encode('gone', 'old'), [], 'a value outside the catalog writes nothing'],
    [ROUTE, 1, 'high', [['set', PAGE.field, p('m', 'high')]], 'an offered effort'],
    [ROUTE, 1, 'max', [], 'an effort the model does not offer writes nothing'],
  ]
  for (const [saved, index, value, writes, name] of rows) {
    test(name, async () => {
      const page = openPage(ready(saved))
      await page.resolveCatalog(CATALOG)
      await page.pick(page.selects()[index], value)
      assert.deepEqual(page.writes, writes)
    })
  }

  for (const [name, answer] of [['refused', false], ['failed', () => { throw new Error('transport') }]]) {
    test('a ' + name + ' save shows the not-confirmed alert; the next accepted save clears it', async () => {
      let next = answer
      const page = openPage({ ...ready(ROUTE), answer: () => (typeof next === 'function' ? next() : next) })
      await page.resolveCatalog(CATALOG)
      await page.pick(page.selects()[0], '')
      assert.deepEqual(page.roles(PAGE.alert), ['saveFailed'])
      next = true
      await page.pick(page.selects()[0], '')
      assert.deepEqual(page.roles(PAGE.alert), [])
    })
  }

  test('a read-only deployment disables both controls; the editor says read-only', async () => {
    const page = openPage({ ...ready(ROUTE, false), settings: true })
    await page.resolveCatalog(CATALOG)
    assert.deepEqual(page.selects().map((select) => select.props.disabled), [true, true])
    assert.deepEqual(page.roles(PAGE.status), ['readOnly'])
  })
})
