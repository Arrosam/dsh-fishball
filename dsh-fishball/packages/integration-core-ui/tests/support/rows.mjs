/**
 * The row-state oracle over the world's `activeRows` probe ({id, present, disabled, active}; DSH's base
 * `rows` op answers the same without `active`). A row the probe does not list counts as absent, so "off"
 * and "on" hold only for a row that exists: a missing guard or picker can never pass as switched off or
 * back on. Each expected state names only the fields it judges; a listed row without a judged field
 * (`active` read through the base `rows` op) is a mismatch, never a vacuous pass.
 */
import assert from 'node:assert/strict'
import { show, waitFor } from './cases.mjs'

export const ROW_STATE = Object.freeze({
  off: Object.freeze({ present: true, disabled: true }),
  on: Object.freeze({ present: true, disabled: false }),
  running: Object.freeze({ present: true, disabled: false, active: true }),
  stopped: Object.freeze({ active: false }),
  absent: Object.freeze({ present: false }),
})
const UNLISTED = Object.freeze({ present: false, disabled: false, active: false })

/** The ids among `ids` whose row in `rows` differs from `expected` in a field it names. */
export function rowsNotIn(rows, ids, expected) {
  return ids.filter((id) => {
    const row = rows.find((r) => r.id === id) ?? UNLISTED
    return Object.entries(expected).some(([field, value]) => !Object.hasOwn(row, field) || Boolean(row[field]) !== value)
  })
}

export function assertRows(rows, ids, expected) {
  assert.deepEqual(rowsNotIn(rows, ids, expected), [], 'rows not ' + show(expected) + ': ' + show(rows))
}

/** Polls `activeRows` until every id is in `expected`, asserts it at the budget and answers the rows. */
export const waitRows = (h, ids, expected, budget) => waitFor(() => h.call('activeRows', { ids }), (rows) => rowsNotIn(rows, ids, expected).length === 0, 'rows not ' + show(expected), budget)
