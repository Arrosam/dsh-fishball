import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeWakeSource, isWorkItem, wakeClassOf, wakeSource } from '../wake-source.js'

// Fixed classes, not configuration or whatever the renderer happens to print.
const cases = [
  ['ordinary', true, ['plugin', 'connector', 'schedule', 'board', 'pending-request', 'mail']],
  ['immediate', true, ['owner', 'channel', 'heartbeat', 'deck-close']],
  ['context', false, ['connector', 'board', 'plugin', 'card-answer']],
]
for (const [expected, wake, origins] of cases) {
  for (const origin of origins) test('fixed class: ' + origin + ' wake=' + wake, () => {
    assert.equal(wakeClassOf(origin, wake), expected)
  })
}

const message = (source) => ({ role: 'user', source })
test('one versioned source preserves independent bindings, ranges and work beside a tick', () => {
  const items = [
    ['heartbeat', 'immediate', false], ['board', 'ordinary', false], ['connector', 'context', false],
    ['connector', 'ordinary', true], ['schedule', 'ordinary', true], ['card-answer', 'context', true],
  ]
  const expected = items.map(([origin, kind], index) => ({
    seq: index + 1, origin, class: kind, legacy: false, source: 'fixture-' + origin,
    key: 'key-' + index, ref: { id: index }, blocks: [index, index + 1],
  }))
  const source = JSON.parse(JSON.stringify(wakeSource(expected)))
  assert.equal(source.kind, 'fishball-wake')
  assert.equal(source.version, 1)
  const decoded = decodeWakeSource(message(source))
  assert.deepEqual(decoded, expected)
  assert.deepEqual(decoded.map(isWorkItem), items.map(([, , work]) => work))
})

for (const [source, origin] of [
  [{ kind: 'user', principal: { kind: 'agent', id: 'other' } }, 'channel'],
  [{ kind: 'user' }, 'owner'], [{ kind: 'fishball-event' }, 'connector'],
]) test('legacy history: ' + origin, () => {
  const rows = decodeWakeSource(message(source))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].legacy, true)
  assert.equal(rows[0].class, null)
  assert.equal(rows[0].origin, origin)
  if (origin === 'connector') assert.ok(isWorkItem(rows[0]))
})
