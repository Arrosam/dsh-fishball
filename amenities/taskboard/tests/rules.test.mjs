// rules.js (C §3.1, the user's status table of 2026-11-30 as Task Board v4 rewrote it; WAIT W1-W6): the full manual
// status-transition decision table per kind (work: 5 sources, watching: 2 sources; × every status target × every session
// mix, waiting included), allowedTargets and forcedInProgress; see USE-CASES.md (RL-*). Oracle derived from the
// requirements only (unit/oracle.mjs).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { KIND, KIND_STATUSES, SESSION_MIXES, STATUSES, kindTaskOf, sessionsOf } from './unit/constants.mjs'
import { assertTransition, expectedAllowed, expectedCode, expectedForced, sorted } from './unit/oracle.mjs'
import { rules } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const outcome = (from, to, states, kind) => expectedCode(from, to, states, kind) ?? (to === from ? 'no-op (allowed)' : 'allowed')

for (const kind of Object.values(KIND)) {
  for (const from of KIND_STATUSES[kind]) {
    for (const [mix, states] of Object.entries(SESSION_MIXES)) {
      const cell = kind + ' ' + from
      for (const to of STATUSES) {
        caseTest('RL-DT-01', cell + ' → ' + to + ' / ' + mix, 'a ' + cell + ' task → ' + to + ' with sessions ' + mix + ': ' + outcome(from, to, states, kind), () => {
          assertTransition(rules, from, to, states, kind)
        })
      }
      caseTest('RL-DT-02', cell + ' / ' + mix, 'allowedTargets of a ' + cell + ' task with sessions ' + mix + ' = ' + json(expectedAllowed(from, states, kind)), () => {
        assert.deepEqual(sorted(rules.allowedTargets(kindTaskOf(kind, from), sessionsOf(states))), sorted(expectedAllowed(from, states, kind)))
      })
      caseTest('RL-DT-03', cell + ' / ' + mix, 'forcedInProgress of a ' + cell + ' task with sessions ' + mix + ' = ' + expectedForced(from, states, kind), () => {
        assert.equal(rules.forcedInProgress(kindTaskOf(kind, from), sessionsOf(states)), expectedForced(from, states, kind))
      })
    }
  }
}
