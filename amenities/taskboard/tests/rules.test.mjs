// rules.js (C §3.1, the user's status table of 2026-11-30; WAIT W1-W6): the full manual status-transition decision table
// (7 sources × 7 targets × every session mix, waiting included), allowedTargets and forcedInProgress; see USE-CASES.md
// (RL-*, RW-*). Oracle derived from the requirements only (unit/oracle.mjs).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { SESSION_MIXES, STATUSES, sessionsOf, taskOf } from './unit/constants.mjs'
import { assertTransition, expectedAllowed, expectedCode, expectedForced, sorted } from './unit/oracle.mjs'
import { rules } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const outcome = (from, to, states) => expectedCode(from, to, states) ?? (to === from ? 'no-op (allowed)' : 'allowed')

for (const from of STATUSES) {
  for (const [mix, states] of Object.entries(SESSION_MIXES)) {
    for (const to of STATUSES) {
      caseTest('RL-DT-01', from + ' → ' + to + ' / ' + mix, from + ' → ' + to + ' with sessions ' + mix + ': ' + outcome(from, to, states), () => {
        assertTransition(rules, from, to, states)
      })
    }
    caseTest('RL-DT-02', from + ' / ' + mix, 'allowedTargets of a ' + from + ' task with sessions ' + mix + ' = ' + json(expectedAllowed(from, states)), () => {
      assert.deepEqual(sorted(rules.allowedTargets(taskOf(from), sessionsOf(states))), sorted(expectedAllowed(from, states)))
    })
    caseTest('RL-DT-03', from + ' / ' + mix, 'forcedInProgress of a ' + from + ' task with sessions ' + mix + ' = ' + expectedForced(from, states), () => {
      assert.equal(rules.forcedInProgress(taskOf(from), sessionsOf(states)), expectedForced(from, states))
    })
  }
}
