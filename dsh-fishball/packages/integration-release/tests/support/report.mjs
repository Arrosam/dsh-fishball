/** How rows report: values as JSON, long output by its tail, and a whole partition table as one row. */
import assert from 'node:assert/strict'
import { BUDGET } from '../constants.mjs'

export const show = (v) => JSON.stringify(v)
export const tail = (output) => String(output).slice(-BUDGET.tailChars)

/**
 * Run `check(partition)` for every partition (sequentially) and fail once, naming each failing
 * partition by `nameOf`. One row then covers a whole EP/BVA table without a first failure hiding the
 * others, and without registering a node:test case per value.
 */
export async function everyPartition(partitions, check, nameOf = (p) => p.title ?? show(p)) {
  const failed = []
  for (const p of partitions) {
    try { await check(p) } catch (error) { failed.push(`${nameOf(p)}: ${error.message}`) }
  }
  assert.deepEqual(failed, [], failed.join('\n'))
}
