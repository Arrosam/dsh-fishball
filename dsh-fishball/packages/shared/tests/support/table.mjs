/**
 * fishball-shared's labelled table assertion, shared by every suite that checks one business rule over
 * many rows: one case per rule, and a failure lists every mismatching row by its label.
 */
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'

/** The observation recorded for a row whose `observe` throws: `throws <error name>`. */
export const THROWS = 'throws '

/** A value as JSON-ish text for a mismatch line (undefined stays visible). */
const show = (value) => (value === undefined ? 'undefined' : JSON.stringify(value))

/**
 * One labelled table assertion: `observe(row)` (sync or async) for every row, a throw recorded as
 * `throws <name>`; every row whose observation is not deep-equal to `expectedOf(row)` is listed as
 * "label: expected …, got …", and the list must be empty.
 */
export async function assertTable(rows, observe, expectedOf = (row) => row.expected) {
  const mismatches = []
  for (const row of rows) {
    let observed
    try {
      observed = await observe(row)
    } catch (error) {
      observed = THROWS + (error?.name ?? typeof error)
    }
    const expected = expectedOf(row)
    if (!isDeepStrictEqual(observed, expected)) mismatches.push(`${row.label}: expected ${show(expected)}, got ${show(observed)}`)
  }
  assert.deepEqual(mismatches, [])
}
