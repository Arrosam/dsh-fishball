/**
 * Tests, builds and local git commits are low risk (the owner, 2026-12-24) on the pure `assessCall`, black box (tables:
 * build-constants.mjs). Techniques: EP (each program's forms), DT (form × what stands around it; form × where it runs),
 * and attempts to run something else through a form's own options, configuration or paths.
 */
import assert from 'node:assert/strict'
import { bash, RISK } from './constants.mjs'
import { FROM_FOLDER, HIGH_FORMS, LOW_FORMS, LOW_PLACES, NOT_LOW_FORMS, NOT_LOW_PLACES, PLACED } from './build-constants.mjs'
import { check, dangersOf, rowOf, show } from './oracle.mjs'

export function registerBuildCases(sdk) {
  const row = rowOf(sdk)
  const assertLow = (a, command) => assert.deepEqual([a.risk, a.labels, a.blocked], [RISK.low, [], undefined], command)

  for (const command of LOW_FORMS) row('ASSESS-BUILD-LOW', show(command), 'low, no label', (assessCall) => assertLow(check(assessCall, bash(command)), command))
  for (const [part, callOf, more] of LOW_PLACES) row('ASSESS-BUILD-LOW', part, 'still low', (assessCall) => {
    for (const command of PLACED) assertLow(check(assessCall, callOf(command), more), command)
  })
  for (const [part, commands] of Object.entries(NOT_LOW_FORMS)) for (const command of commands) row('ASSESS-BUILD-NOT', `${part}: ${show(command)}`, 'not low', (assessCall) => {
    assert.notEqual(check(assessCall, bash(command)).risk, RISK.low)
  })
  for (const [part, callOf, more = {}] of NOT_LOW_PLACES) row('ASSESS-BUILD-PLACE', part, 'not low', (assessCall) => {
    for (const command of PLACED) assert.notEqual(check(assessCall, callOf(command), more).risk, RISK.low, command)
  })
  for (const command of FROM_FOLDER) row('ASSESS-BUILD-PLACE', `${command}, from src`, 'leaves the session\'s directory: not low', (assessCall) => {
    assert.notEqual(check(assessCall, bash(command, { workdir: 'src' })).risk, RISK.low)
  })
  for (const [command, label] of HIGH_FORMS) row('ASSESS-BUILD-HIGH', show(command), 'high: ' + label, (assessCall) => {
    const a = check(assessCall, bash(command))
    assert.equal(a.risk, RISK.high)
    assert.ok(dangersOf(a).includes(label), show(a.labels))
  })
}
