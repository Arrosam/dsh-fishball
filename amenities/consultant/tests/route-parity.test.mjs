// Route parity: client.js (a browser factory that cannot import Node modules) restates src/consultant.js `modelOf`
// as `routeOf`, and src/constants.js MODEL_SETTING.field as `FIELD`. White-box by nature: the browser copy is cut out
// of the shipped client.js text and run next to the Node original on one input table, so a change to either is caught
// by behaviour (the table's results), not by comparing source text.
// Techniques: EP over the value's kinds, BVA over blank/trimmed strings and the effort's presence, DT over (provider, model, effort).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { MODEL_SETTING } from '../src/constants.js'
import { modelOf } from '../src/consultant.js'

const CLIENT = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const PARTS = Object.freeze({
  field: /^\s*const FIELD = '([^']*)'\s*$/m,
  trimmed: /^\s*const trimmed = .*$/m,
  routeOf: /^ {4}function routeOf\(value\) \{\n[\s\S]*?\n {4}\}$/m,
})
const pick = (pattern, what) => {
  const match = CLIENT.match(pattern)
  assert.ok(match, 'client.js: could not find ' + what + '; update this parity test if the browser copy was reshaped or stamped')
  return match
}
const browserRouteOf = new Function(pick(PARTS.trimmed, 'trimmed')[0] + '\n' + pick(PARTS.routeOf, 'routeOf')[0] + '\nreturn routeOf')()

const BASE = Object.freeze({ provider: 'p', model: 'm' })
const TABLE = Object.freeze([
  ['EP undefined', undefined],
  ['EP null', null],
  ['EP string', 'p/m'],
  ['EP number', 7],
  ['EP array', ['p', 'm']],
  ['EP empty object', {}],
  ['EP route without effort', { ...BASE }],
  ['EP route with effort', { ...BASE, reasoningEffort: 'low' }],
  ['EP extra keys are dropped', { ...BASE, reasoningEffort: 'low', other: 1 }],
  ['BVA provider missing', { model: 'm' }],
  ['BVA model missing', { provider: 'p' }],
  ['BVA provider blank', { provider: '   ', model: 'm' }],
  ['BVA model blank', { provider: 'p', model: '' }],
  ['BVA provider not a string', { provider: 1, model: 'm' }],
  ['BVA model not a string', { provider: 'p', model: null }],
  ['BVA values are trimmed', { provider: ' p ', model: '\tm\n', reasoningEffort: ' high ' }],
  ['BVA effort empty', { ...BASE, reasoningEffort: '' }],
  ['BVA effort blank', { ...BASE, reasoningEffort: '  ' }],
  ['BVA effort undefined', { ...BASE, reasoningEffort: undefined }],
  ['DT effort null is malformed', { ...BASE, reasoningEffort: null }],
  ['DT effort number is malformed', { ...BASE, reasoningEffort: 3 }],
  ['DT effort object is malformed', { ...BASE, reasoningEffort: {} }],
  ['DT effort false is malformed', { ...BASE, reasoningEffort: false }],
])

for (const [title, input] of TABLE) {
  test('CO-PAR-EP-01 routeOf and modelOf agree: ' + title, () => {
    assert.deepEqual(browserRouteOf(input), modelOf(input))
  })
}

test('CO-PAR-DT-01 the table exercises both outcomes (a route and no route), so agreement is not vacuous', () => {
  const outcomes = TABLE.map(([, input]) => modelOf(input) === undefined)
  assert.ok(outcomes.includes(true) && outcomes.includes(false))
})

test('CO-PAR-EP-02 the browser copy restates the model field name from MODEL_SETTING', () => {
  assert.equal(pick(PARTS.field, 'FIELD')[1], MODEL_SETTING.field)
})
