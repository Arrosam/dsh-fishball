/**
 * A suite file's own case count (the token-first test plan, ARCH §11: "Each new file asserts its own case count, so a
 * broken loader cannot pass by running nothing"). The cases modules register through `counter.caseTest` (the shared
 * naming of dsh-connector-test-helpers/cases), and the file's last case checks the total against the number the file
 * states per DSH version of the run. A table that silently empties, or a register function that stops early, then
 * fails the run instead of shrinking it.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName, caseTest } from 'dsh-connector-test-helpers/cases'
import { versions } from 'dsh-connector-test-helpers/sdk'

/** A counter whose `caseTest` registers one case (as dsh-connector-test-helpers/cases does) and counts it. */
export function caseCounter() {
  let count = 0
  return {
    caseTest(...args) {
      count += 1
      caseTest(...args)
    },
    /** A case named as caseTest names it, with node:test options (a timeout). */
    test(version, id, row, title, options, fn) {
      count += 1
      test(caseName(version, id, row, title), options, fn)
    },
    get count() { return count },
  }
}

/** The file's last case: exactly `perVersion` cases were registered for each DSH version of this run. */
export function assertCaseCount(counter, perVersion, id) {
  const runs = versions().length
  test(`${id} registered cases`, () => {
    assert.ok(runs > 0, 'no DSH version to run on')
    assert.equal(counter.count, perVersion * runs, `registered ${counter.count} cases, expected ${perVersion} for each of ${runs} DSH version(s)`)
  })
}
