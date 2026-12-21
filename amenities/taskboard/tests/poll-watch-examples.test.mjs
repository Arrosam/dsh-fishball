// The shipped poll example (poll-holiday.sh) runs with fixture instants.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const EXAMPLES = Object.freeze({
  holiday: fileURLToPath(new URL('../examples/poll-holiday.sh', import.meta.url)),
  deadlineMs: 5_000,
})
const HOLIDAY = Object.freeze({ zone: 'Pacific/Auckland', date: '12-25' })

function runExample(path, args, options = {}) {
  const result = spawnSync('/bin/bash', [path, ...args], { encoding: 'utf8', timeout: EXAMPLES.deadlineMs, ...options })
  assert.ok(!result.error && result.signal === null, String(result.error))
  return result
}
function assertMatch(result, matched, name) {
  assert.equal(result.status, 0, name + ': ' + result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), { matched }, name)
}

test('annual date example: the supplied local calendar date, no catch-up; fails closed without a valid zone and date', () => {
  // In Auckland (UTC+13 in December) the date starts on the preceding UTC day.
  for (const [name, now, matched] of [
    ['one second before local midnight', '2026-12-24T10:59:59Z', false],
    ['local midnight, still the previous UTC day', '2026-12-24T11:00:00Z', true],
    ['last second of the local date', '2026-12-25T10:59:59Z', true],
    ['local next day, still the same UTC date', '2026-12-25T11:00:00Z', false],
    ['the same local date in another year', '2027-12-24T22:00:00Z', true],
  ]) assertMatch(runExample(EXAMPLES.holiday, [HOLIDAY.zone, HOLIDAY.date, now]), matched, name)
  for (const [name, args] of [['missing date and zone', []], ['invalid IANA time zone', ['Not/A_Zone', HOLIDAY.date]], ['impossible month/day', [HOLIDAY.zone, '02-30']]]) {
    assert.notEqual(runExample(EXAMPLES.holiday, args).status, 0, name)
  }
})
