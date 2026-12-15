import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { durableQueue } from './recon-queue.mjs'

const bound = (file) => importBound(resolve(import.meta.dirname, '../src/wake-queue', file))
const { buildWakeMessage } = await bound('message.js')
const { createWakeDriver } = await bound('driver.js')
const input = (key) => ({ origin: 'plugin', source: 'example', key, wake: true, summary: key, payloadRef: { nested: [key] } })

function agentWith(...nextStep) {
  const listeners = new Map()
  const sends = []
  const agent = {
    status: 'idle', session: {}, ctx: { on: (name, fn) => listeners.set(name, [...listeners.get(name) ?? [], fn]) },
    inbox: { nextStep, remove(id) {
      const index = nextStep.findIndex((message) => message.id === id)
      return index !== -1 && nextStep.splice(index, 1).length === 1
    } },
    runMaintenance: async (fn) => fn(new AbortController().signal),
    followup: (message) => sends.push(message),
    emit: (name, ...args) => Promise.all(listeners.get(name).map((fn) => fn(...args))),
    sends,
  }
  return agent
}

async function copy(t, { terminal = false, expanded = false } = {}) {
  const { now, open, queue } = durableQueue()
  await queue.enqueue([input('one'), input('two')])
  const { messageId } = queue.take()
  if (expanded) {
    await queue.enqueue(input('three'))
    queue.take({ messageId })
  }
  const message = structuredClone(buildWakeMessage(messageId, queue.members(messageId)))
  if (terminal) await queue.settle(messageId, 'admitted')
  const reopened = open()
  const driver = createWakeDriver({ queue: reopened, now })
  t.after(driver.close)
  const agent = agentWith(message)
  const prepare = () => { driver.prepare(agent); return agent.inbox.nextStep.length }
  return { message, items: message.source.items, prepare, agent, driver, reopened }
}

for (const terminal of [false, true]) {
  const state = terminal ? 'terminal' : 'pending'
  test(state + ': the exact composite is removed after restart', async (t) => {
    assert.equal((await copy(t, { terminal })).prepare(), 0)
  })
  test(state + ': an expanded composite still belongs to its original ID', async (t) => {
    assert.equal((await copy(t, { terminal, expanded: true })).prepare(), 0)
  })
  for (const [name, corrupt] of [
    ['changed reference', ([item]) => { item.ref.nested[0] = 'other' }],
    ['missing reference', ([item]) => { delete item.ref }],
    ['malformed additional member', (items) => items.push(null)],
    ['wrong sequence binding', ([a, b]) => { [a.key, b.key] = [b.key, a.key]; [a.ref, b.ref] = [b.ref, a.ref] }],
    ['invalid block range', ([item]) => { item.blocks[1]++ }],
  ]) test(state + ': preserve a look-alike with ' + name, async (t) => {
    const { items, prepare } = await copy(t, { terminal })
    corrupt(items)
    assert.equal(prepare(), 1)
  })
}

test('same-ID collision retained by prepare also survives due maintenance without being overwritten', async (t) => {
  const { items, prepare, agent, driver, reopened } = await copy(t)
  items[0].key = 'foreign'
  assert.equal(prepare(), 1)
  driver.bind(agent)
  await driver.start()
  await setImmediate()
  assert.equal(agent.inbox.nextStep.length, 1)
  assert.equal(agent.sends.length, 0)
  assert.equal(reopened.pending().length, 2)
})

test('untracked admission with a malformed extra member cannot settle pending work', async (t) => {
  const { message, items, driver, agent, reopened } = await copy(t)
  items.push({})
  driver.bind(agent)
  await agent.emit('session/event', agent.session, { type: 'user/message', data: message })
  await agent.emit('session/flush', agent.session)
  assert.equal(reopened.pending().length, 2)
})

test('same-agent republication leaves pending work for a fresh direct step', async (t) => {
  const { queue, now } = durableQueue()
  const agent = agentWith()
  agent.status = 'running'
  const driver = createWakeDriver({ queue, now, isDirectInput: () => true })
  t.after(driver.close)
  driver.bind(agent)
  await driver.start()
  await queue.enqueue(input('new'))
  const messages = [{ id: 'owner', source: { kind: 'user' } }]
  const step = () => agent.emit('agent/pre-step', { agent, messages }, () => ({ kind: 'enter', messages }))
  const stale = step()
  driver.bind(agent)
  assert.equal((await stale)[0].messages.length, 1)
  assert.equal((await step())[0].messages.length, 2)
})

test('a direct step can expand its carried message with an older held item and a new arrival', async (t) => {
  const { queue, open, now } = durableQueue()
  const agent = agentWith()
  const direct = { id: 'owner', source: { kind: 'user' } }
  const driver = createWakeDriver({ queue, now, isDirectInput: (m) => m === direct })
  t.after(driver.close)
  let hold = true
  driver.registerSource({ origin: 'plugin', isCurrent: (r) => !hold || r.key !== 'held' })
  await queue.enqueue([input('held'), input('first')])
  driver.bind(agent)
  await driver.start()
  await setImmediate()
  const [original] = agent.sends
  assert.deepEqual(original.source.items.map((item) => item.key), ['first'])
  agent.status = 'running'
  hold = false
  await queue.enqueue(input('new'))
  const messages = [original, direct]
  const [decision] = await agent.emit('agent/pre-step', { agent, messages }, () => ({ kind: 'enter', messages }))
  const [expanded] = decision.messages
  assert.equal(expanded.id, original.id)
  assert.deepEqual(expanded.source.items.map((item) => item.key), ['held', 'first', 'new'])
  const restored = agentWith(structuredClone(expanded))
  const next = createWakeDriver({ queue: open(), now })
  t.after(next.close)
  next.prepare(restored)
  assert.equal(restored.inbox.nextStep.length, 0)
})
