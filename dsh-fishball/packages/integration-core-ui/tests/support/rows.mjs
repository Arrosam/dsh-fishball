/**
 * The row-state oracle over the world's `activeRows` probe ({id, present, disabled, active}; DSH's base
 * `rows` op answers the same without `active`). A row the probe does not list counts as absent, so "off"
 * and "on" hold only for a row that exists: a missing guard or picker can never pass as switched off or
 * back on. Each expected state names only the fields it judges.
 */
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'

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
    return Object.entries(expected).some(([field, value]) => Boolean(row[field]) !== value)
  })
}

export function assertRows(rows, ids, expected) {
  assert.deepEqual(rowsNotIn(rows, ids, expected), [], 'rows not ' + JSON.stringify(expected) + ': ' + JSON.stringify(rows))
}

/** Polls `activeRows` until every id is in `expected`, asserts it at the budget and answers the rows. */
export async function waitRows(h, ids, expected, { budgetMs, pollMs }) {
  let rows = []
  await until(async () => { rows = await h.call('activeRows', { ids }); return rowsNotIn(rows, ids, expected).length === 0 }, budgetMs, pollMs)
  assertRows(rows, ids, expected)
  return rows
}
