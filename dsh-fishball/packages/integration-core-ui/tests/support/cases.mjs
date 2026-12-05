/** Case plumbing shared by every area of this package (no oracle of the code under test). */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'

export const show = (value) => JSON.stringify(value)

/**
 * A scenario's facts for one case. With `keys`, only those facts must have been collected (a later
 * failing step leaves the earlier facts usable); without, any failed step fails the case. Either way the
 * step's own error is what the case reports.
 */
export const factsOf = (source) => async (...keys) => {
  const facts = await source()
  const missing = keys.length ? keys.some((key) => facts[key] === undefined) : facts.error !== undefined
  if (missing) throw facts.error ?? new Error('facts not collected: ' + keys.join(', '))
  return facts
}

/** Polls `read()` until `matches` holds, asserts it at the budget (`description` when not) and answers the last value. */
export async function waitFor(read, matches, description, { budgetMs, pollMs }) {
  let last
  const met = await until(async () => { last = await read(); return matches(last) }, budgetMs, pollMs)
  assert.ok(met, description + ': ' + show(last))
  return last
}

/** `caseTest` with one node:test timeout for a booted area. */
export const timedCase = (timeout) => (id, row, title, fn) => caseTest(id, row, title, { timeout }, fn)
