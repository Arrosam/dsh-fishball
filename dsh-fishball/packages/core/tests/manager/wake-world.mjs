import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { HOST } from './question-fixture.mjs'

export const START = Date.parse('2026-12-14T00:00:00Z')
export const SECOND = 1_000
export const WINDOW = 10 * SECOND
export const EDGE = 1
export const event = (key, wake = true, source = 'fixture-plugin') => ({ source, key, wake, summary: 'wake-marker:' + key })
export const keys = (message) => message.source.items.map(({ key }) => key)
export const composite = (message) => message.source?.kind === 'fishball-wake'

// Await actual session progress; advancing the application clock is always explicit.
export async function progress(predicate) {
  const limit = performance.now() + HOST.callBudget
  while (!predicate()) {
    assert.ok(performance.now() < limit, 'no host progress: ' + predicate)
    await setImmediate()
  }
}

export function observations(t, manager, requests, createUserMessage) {
  const tick = async (ms = 0) => { t.mock.timers.tick(ms); await setImmediate() }
  const inputs = () => manager.session.snapshotEvents().filter(({ type }) => type === HOST.userMessage).map(({ data }) => data)
    .filter((message) => composite(message) || message.source?.kind === HOST.user)
  const wakes = () => inputs().filter(composite)
  const direct = (channel, method = 'followup') => {
    const source = { kind: HOST.user }
    if (channel) source.principal = { kind: channel, id: channel }
    const input = createUserMessage({ source, content: [{ type: 'text', text: 'Direct from ' + (channel ?? 'owner') }] })
    manager[method](input)
    return input
  }
  const turns = async (count) => {
    await tick()
    if (count) await progress(() => requests.length >= count)
    await manager.whenIdle()
    await tick()
    assert.equal(requests.length, count)
  }
  return { inputs, wakes, direct, turns, tick }
}

export async function blockedFlush(w, enqueueSecond) {
  const held = Promise.withResolvers()
  const { sessions } = w.ctx
  const flush = sessions.flush.bind(sessions)
  let blocked = false
  const mock = w.t.mock.method(sessions, 'flush', async (...args) => {
    if (w.wakes().length && !blocked) { blocked = true; await held.promise }
    return flush(...args)
  })
  try {
    await w.enqueue(event('A'))
    await w.tick(WINDOW)
    await progress(() => blocked)
    await enqueueSecond()
    await w.tick(WINDOW - EDGE)
    await w.enqueue(event('C'))
    await w.tick(EDGE)
    assert.deepEqual(w.manager.inbox.nextTurn, [])
  } finally { mock.mock.restore(); held.resolve() }
  await w.turns(1)
  await w.tick(WINDOW - EDGE)
  await w.turns(2)
  assert.deepEqual(w.wakes().map(keys), [['A'], ['B', 'C']])
}
