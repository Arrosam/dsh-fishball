/**
 * fishball-test-helpers ./event-source (the page tools it builds on are tested in dsh-test-support).
 * Techniques: ST for an EventSource's states (CONNECTING → OPEN → CONNECTING / CLOSED, page close),
 * EP for the delivered event kinds (message, named event).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { SOURCE_STATE, eventSourceClass } from '../event-source.mjs'

const FIXTURE = Object.freeze({ base: 'http://page.test/app/' })

test('HLP-ES-ST-01 CONNECTING → open OPEN → message → recoverable error CONNECTING → message OPEN → terminal error CLOSED', () => {
  const sources = eventSourceClass()
  const source = new sources.EventSource('api/events?x=1')
  const seen = []
  // Both receivers, as a browser calls them: the on<event> property and every listener.
  source.onmessage = (e) => seen.push(['prop', e.data])
  source.addEventListener('message', (e) => seen.push(['listener', e.data]))
  source.addEventListener('error', () => seen.push(['error', source.readyState]))
  source.addEventListener('open', () => seen.push(['open', source.readyState]))
  assert.equal(source.readyState, SOURCE_STATE.connecting)
  source.open()
  source.deliver({ a: 1 })
  source.fail()
  source.deliverRaw('not json')
  assert.equal(source.readyState, SOURCE_STATE.open, 'a message arrives on an open stream')
  source.fail({ closed: true })
  assert.equal(source.readyState, SOURCE_STATE.closed)
  assert.deepEqual(seen, [
    ['open', SOURCE_STATE.open],
    ['prop', '{"a":1}'], ['listener', '{"a":1}'],
    ['error', SOURCE_STATE.connecting],
    ['prop', 'not json'], ['listener', 'not json'],
    ['error', SOURCE_STATE.closed],
  ])
  assert.equal(sources.EventSource.CLOSED, SOURCE_STATE.closed)
})

test('HLP-ES-ST-02 a source the page closed is CLOSED and silent; live/at list only open ones by URL part and pathname', () => {
  const sources = eventSourceClass()
  const a = new sources.EventSource('api/stream?lang=en')
  const b = new sources.EventSource('http://page.test/app/api/other')
  let heard = 0
  a.onmessage = () => { heard += 1 }
  a.close()
  a.deliver({})
  a.fail()
  assert.equal(heard, 0)
  assert.equal(a.readyState, SOURCE_STATE.closed)
  assert.deepEqual(sources.live('api/'), [b])
  assert.deepEqual(sources.at('/app/api/other', FIXTURE.base), [b])
  assert.equal(sources.opened.length, 2)
})

test('HLP-ES-EP-01 deliverEvent sends a named event to its listeners only', () => {
  const sources = eventSourceClass()
  const s = new sources.EventSource('x')
  const got = []
  s.onmessage = () => got.push('message')
  s.addEventListener('snapshot', (e) => got.push(JSON.parse(e.data)))
  s.deliverEvent('snapshot', { v: 2 })
  assert.deepEqual(got, [{ v: 2 }])
})
