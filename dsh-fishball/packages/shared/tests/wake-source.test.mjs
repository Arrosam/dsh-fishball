import assert from 'node:assert/strict'
import test from 'node:test'
import { WAKE_CLASS, WAKE_ORIGIN, WAKE_ORIGIN_RULE, WAKE_PRODUCER, WAKE_RELEASE, WAKE_WORK, decodeWakeSource, isWorkItem, originOfProducer, wakeClassOf, wakeSource } from '../wake-source.js'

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

// F02 (DESIGN §41.3, R4): mail triage is removed without replacement. Its origin and producer mapping stay so stored
// records and old history still decode; its rule no longer admits an extension, so the producer cannot pass as a plugin.
// Every other origin keeps its rule exactly (restated from the requirements, never read from the implementation).
const F02 = Object.freeze({
  mail: Object.freeze({ origin: 'mail', producer: 'fishball-mail-triage' }),
  /** origin -> [wake class, context class, work, release, rendered, extension]; undefined: that pair is refused. */
  rules: Object.freeze({
    connector: ['ordinary', 'context', 'waking', 'with-next', true, false],
    board: ['ordinary', 'context', 'never', 'with-next', true, true],
    'pending-request': ['ordinary', undefined, 'never', 'with-next', true, false],
    schedule: ['ordinary', undefined, 'always', 'with-next', true, false],
    mail: ['ordinary', undefined, 'never', 'with-next', true, false],
    heartbeat: ['immediate', undefined, 'never', 'with-next', true, true],
    owner: ['immediate', undefined, 'always', 'with-next', false, false],
    channel: ['immediate', undefined, 'always', 'with-next', true, false],
    plugin: ['ordinary', 'context', 'never', 'with-next', true, true],
    'card-answer': [undefined, 'context', 'always', 'on-deck-close', true, false],
    'deck-close': ['immediate', undefined, 'never', 'with-next', false, false],
  }),
  producers: Object.freeze({
    'fishball-taskboard': 'board', 'fishball-heartbeat': 'heartbeat',
    'fishball-mail-triage': 'mail', 'fishball-core-pending-requests': 'pending-request',
  }),
})

test('F02-R4-EP-01 the mail origin and its producer mapping remain for stored records and old history', () => {
  assert.ok(Object.values(WAKE_ORIGIN).includes(F02.mail.origin), 'WAKE_ORIGIN lost mail')
  assert.equal(WAKE_PRODUCER[F02.mail.producer], F02.mail.origin)
  assert.equal(originOfProducer(F02.mail.producer), F02.mail.origin, 'the mail producer must not be read as an ordinary plugin')
  assert.equal(wakeClassOf(F02.mail.origin, true), WAKE_CLASS.ordinary)
  // A stored composite item of origin mail still decodes (old history keeps its meaning).
  const item = { seq: 1, origin: F02.mail.origin, class: WAKE_CLASS.ordinary, legacy: false, source: F02.mail.producer, key: F02.mail.producer + ':old' }
  assert.deepEqual(decodeWakeSource(message(JSON.parse(JSON.stringify(wakeSource([item]))))), [item])
})

test('F02-R4-DT-01 extension admission per origin: mail is closed, every other origin keeps its rule', () => {
  assert.deepEqual(Object.keys(WAKE_ORIGIN_RULE).sort(), Object.keys(F02.rules).sort(), 'the origin set changed')
  for (const [origin, [wake, context, work, release, rendered, extension]] of Object.entries(F02.rules)) {
    const rule = WAKE_ORIGIN_RULE[origin]
    assert.equal(rule.extension, extension, origin + ' extension')
    assert.deepEqual({ ...rule.classes }, { ...(wake ? { wake } : {}), ...(context ? { context } : {}) }, origin + ' classes')
    assert.equal(rule.work, work, origin + ' work')
    assert.equal(rule.release, release, origin + ' release')
    assert.equal(rule.rendered, rendered, origin + ' rendered')
  }
  assert.equal(WAKE_ORIGIN_RULE[F02.mail.origin].extension, false)
  assert.ok(Object.values(WAKE_WORK).includes(WAKE_ORIGIN_RULE.mail.work) && Object.values(WAKE_RELEASE).includes(WAKE_ORIGIN_RULE.mail.release))
})

test('F02-R4-EP-02 producer mapping is unchanged; any other producer id is an ordinary plugin', () => {
  assert.deepEqual({ ...WAKE_PRODUCER }, F02.producers)
  for (const [producer, origin] of Object.entries(F02.producers)) assert.equal(originOfProducer(producer), origin, producer)
  for (const producer of ['fbtest-legacy-notifier', 'fishball-mail-triage-x', 'mail']) assert.equal(originOfProducer(producer), 'plugin', producer)
  for (const producer of ['', undefined]) assert.equal(originOfProducer(producer), undefined, String(producer))
})
