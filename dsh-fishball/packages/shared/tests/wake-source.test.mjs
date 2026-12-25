import assert from 'node:assert/strict'
import test from 'node:test'
import { WAKE_ORIGIN_RULE, WAKE_PRODUCER, decodeWakeSource, isWorkItem, originOfProducer, wakeClassOf, wakeSource } from '../wake-source.js'

// Fixed classes, not configuration or whatever the renderer happens to print.
const cases = [
  ['ordinary', true, ['plugin', 'connector', 'schedule', 'board', 'pending-request']],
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

// Every origin's fixed rule (restated from the requirements, never read from the implementation).
const ORIGIN_RULES = Object.freeze({
  /** origin -> [wake class, context class, work, release, rendered, extension]; undefined: that pair is refused. */
  rules: Object.freeze({
    connector: ['ordinary', 'context', 'waking', 'with-next', true, false],
    board: ['ordinary', 'context', 'never', 'with-next', true, true],
    'pending-request': ['ordinary', undefined, 'never', 'with-next', true, false],
    schedule: ['ordinary', undefined, 'always', 'with-next', true, false],
    heartbeat: ['immediate', undefined, 'never', 'with-next', true, true],
    owner: ['immediate', undefined, 'always', 'with-next', false, false],
    channel: ['immediate', undefined, 'always', 'with-next', true, false],
    plugin: ['ordinary', 'context', 'never', 'with-next', true, true],
    'card-answer': [undefined, 'context', 'always', 'on-deck-close', true, false],
    'deck-close': ['immediate', undefined, 'never', 'with-next', false, false],
    'project-message': ['immediate', undefined, 'never', 'with-next', true, false],
    'task-permission': ['immediate', undefined, 'never', 'with-next', true, false],
  }),
  producers: Object.freeze({
    'fishball-taskboard': 'board', 'fishball-heartbeat': 'heartbeat', 'fishball-core-pending-requests': 'pending-request',
  }),
})

test('WS-RULE-DT-01 extension admission and rule per origin', () => {
  assert.deepEqual(Object.keys(WAKE_ORIGIN_RULE).sort(), Object.keys(ORIGIN_RULES.rules).sort(), 'the origin set changed')
  for (const [origin, [wake, context, work, release, rendered, extension]] of Object.entries(ORIGIN_RULES.rules)) {
    const rule = WAKE_ORIGIN_RULE[origin]
    assert.equal(rule.extension, extension, origin + ' extension')
    assert.deepEqual({ ...rule.classes }, { ...(wake ? { wake } : {}), ...(context ? { context } : {}) }, origin + ' classes')
    assert.equal(rule.work, work, origin + ' work')
    assert.equal(rule.release, release, origin + ' release')
    assert.equal(rule.rendered, rendered, origin + ' rendered')
  }
})

test('WS-RULE-EP-02 producer mapping; any other producer id is an ordinary plugin', () => {
  assert.deepEqual({ ...WAKE_PRODUCER }, ORIGIN_RULES.producers)
  for (const [producer, origin] of Object.entries(ORIGIN_RULES.producers)) assert.equal(originOfProducer(producer), origin, producer)
  for (const producer of ['fbtest-legacy-notifier', 'fishball-taskboard-x']) assert.equal(originOfProducer(producer), 'plugin', producer)
  for (const producer of ['', undefined]) assert.equal(originOfProducer(producer), undefined, String(producer))
})
