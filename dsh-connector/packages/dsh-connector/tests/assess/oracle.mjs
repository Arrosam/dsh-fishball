/** What holds for every assessment, whatever the row (cases.mjs, credential-cases.mjs), and how a row runs. */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { BLOCKED, DECLARED, DIR, KEYS, L, MARK, MODE, PROSE, RISK, STATUS } from './constants.mjs'

const MODULE = fileURLToPath(new URL('../../src/domain/assess.js', import.meta.url))
export const show = (value) => JSON.stringify(value)
const values = (words) => Object.values(words)

export const maskedParts = (field) => field.parts.filter((part) => part.mark === MARK.masked)
export const partsOf = (assessment) => assessment.fields.flatMap((field) => field.parts)
export const dangerText = (assessment) => partsOf(assessment).filter((part) => part.mark === MARK.danger).map((part) => part.text)
export const textOf = (assessment) => partsOf(assessment).map((part) => part.text ?? '').join('')
/** The parts with their danger marks dropped and neighbouring text joined: what A7 fixes. */
export function plainParts(field) {
  const plain = []
  for (const part of field.parts) {
    if (part.mark === MARK.masked) plain.push({ mark: MARK.masked })
    else if (typeof plain.at(-1) === 'string') plain[plain.length - 1] += part.text
    else plain.push(part.text)
  }
  return plain
}
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A1's closed shape and A6's rule, for any input. */
export function assertShape(a) {
  assert.ok(a !== null && typeof a === 'object' && !Array.isArray(a), 'not an object: ' + show(a))
  assert.deepEqual(Object.keys(a).filter((key) => !KEYS.includes(key)), [], 'a key the SPEC does not name')
  assert.ok(values(RISK).includes(a.risk), 'risk ' + show(a.risk))
  assert.ok(Array.isArray(a.labels) && a.labels.every((label) => values(L).includes(label)), 'labels ' + show(a.labels))
  assert.equal(new Set(a.labels).size, a.labels.length, 'a label twice: ' + show(a.labels))
  for (const key of ['mode', 'requestedMode', 'workdir', 'blocked']) if (Object.hasOwn(a, key)) assert.equal(typeof a[key], 'string', key)
  if (Object.hasOwn(a, 'blocked')) assert.ok(values(BLOCKED).includes(a.blocked), 'blocked ' + show(a.blocked))
  assert.ok(Array.isArray(a.fields), 'fields ' + show(a.fields))
  for (const field of a.fields) {
    assert.deepEqual(Object.keys(field).filter((key) => key !== 'extra').sort(), ['name', 'parts'])
    if (Object.hasOwn(field, 'extra')) assert.equal(field.extra, true)
    assert.equal(typeof field.name, 'string')
    for (const part of field.parts) {
      if (part.mark === MARK.masked) assert.deepEqual(part, { mark: MARK.masked }, 'a masked part says more than that it is masked')
      else {
        assert.equal(typeof part.text, 'string')
        assert.deepEqual(Object.keys(part).filter((key) => key !== 'text'), part.mark === undefined ? [] : ['mark'])
        if (part.mark !== undefined) assert.equal(part.mark, MARK.danger)
      }
    }
  }
  const dangers = a.labels.filter((label) => label !== L.unknown)
  if (a.risk === RISK.low) assert.deepEqual([a.labels, dangerText(a)], [[], []], 'low with a label or a danger mark')
  else if (a.risk === RISK.unknown) assert.deepEqual(a.labels, [L.unknown])
  assert.equal(a.risk === RISK.high, dangers.length > 0, `risk ${a.risk} with labels ${show(a.labels)}`)
}
/** Whether the call runs in its own `workdir`: only a one-shot shell takes one (SPEC-3 A6). */
const oneShot = (toolName, declared) => ['bash', 'pwsh'].includes(toolName) && ['workdir', 'description'].every((name) => declared.includes(name))
/**
 * A1, SPEC-3 A6 / A7: the fields are the call's arguments, in order, each argument's text whole around its masks; one
 * the tool does not declare is `extra`, whatever its name. run_code's description is left out of the comparison: the
 * contract does not say whether it is a field.
 */
export function assertFields(a, toolName, value, takes) {
  const own = Object.hasOwn(DECLARED, toolName)
  const declared = takes ?? (own ? DECLARED[toolName] : [])
  const omitted = (name) => own && declared.includes(name) && (PROSE.includes(name) || (name === 'workdir' && oneShot(toolName, declared)))
  const names = Object.keys(value).filter((name) => !omitted(name))
  const fields = a.fields.filter((field) => !(toolName === 'run_code' && field.name === 'description'))
  assert.deepEqual(fields.map((field) => [field.name, field.extra === true]), names.map((name) => [name, !declared.includes(name)]))
  for (const field of a.fields) {
    const argument = Object.getOwnPropertyDescriptor(value, field.name).value
    const sent = typeof argument === 'string' ? argument : JSON.stringify(argument)
    if (maskedParts(field).length === 0) assert.equal(field.parts.map((part) => part.text).join(''), sent, field.name)
    else {
      const pattern = field.parts.map((part) => (part.mark === MARK.masked ? '[\\s\\S]+?' : escaped(part.text))).join('')
      assert.match(sent, new RegExp('^' + pattern + '$'), `${field.name}: the text around the masks is not the argument's`)
    }
  }
}

/** Assesses one complete call in a workspace-write session (`more`: the rest of the input, an undefined member as unknown) and checks everything that holds for each. */
export function check(assessCall, { toolName, value }, more = {}) {
  const input = { toolName, args: { text: JSON.stringify(value), status: STATUS.complete, value }, mode: MODE.write, root: DIR.root, reason: '', ...more }
  const before = structuredClone(input)
  const a = assessCall(input)
  assertShape(a)
  assertFields(a, toolName, value, more.takes)
  assert.deepEqual(input, before, 'the input was changed')
  assert.notEqual(a.blocked, BLOCKED.incomplete, 'complete arguments read as incomplete')
  return a
}
export const dangersOf = (a) => a.labels.filter((label) => label !== L.unknown).sort()
/** No secret anywhere in the assessment, its keys and paths included (A7). */
export function assertAbsent(a, secrets) {
  const all = JSON.stringify(a)
  for (const secret of secrets) assert.equal(all.includes(secret), false, `${secret} is in ${all}`)
}
/** The call's masked values may not hide what runs: with a mask on it, it cannot be allowed (SPEC-3 A4). */
export function assertHidden(a, secrets) {
  assertAbsent(a, secrets)
  assert.ok(partsOf(a).some((part) => part.mark === MARK.masked), 'nothing is masked: ' + show(a.fields))
  assert.equal(a.blocked, BLOCKED.hidden)
}
/** Nothing in the call is a credential: no mask, and nothing to block it (SPEC-3 A3). */
export function assertPlain(a) {
  assert.deepEqual(a.fields.flatMap(maskedParts), [])
  assert.equal(a.blocked, undefined)
}
/** One row of these suites: `fn` gets the module's `assessCall`, bound to the DSH version of the run. */
export const rowOf = (sdk) => (id, part, title, fn) => caseTest(sdk, id, part, title, async () => {
  const { assessCall } = await importBound(sdk, MODULE)
  assert.equal(typeof assessCall, 'function', 'src/domain/assess.js exports no assessCall()')
  return fn(assessCall)
})
