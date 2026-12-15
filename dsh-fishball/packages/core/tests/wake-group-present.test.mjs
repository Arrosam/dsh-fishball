// A wake that carries several members of one source presents them as one notice (the owner's mixed
// presentation, 2026-12-15): while the one message of a turn is built, each member's source sees every
// rendered member of its own origin in that message, through the driver's registered view as well as
// through assembleWake itself, so the source can head them with one summary and render one entry each.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { durableQueue } from './recon-queue.mjs'

const bound = (file) => importBound(resolve(import.meta.dirname, '../src/wake-queue', file))
const { buildWakeMessage } = await bound('message.js')
const { createWakeDriver } = await bound('driver.js')
const PLUGIN = 'plugin'
const input = (key, origin = PLUGIN, source = 'example') => ({ origin, source, key, wake: true, summary: key, payloadRef: { key } })
const keys = (records) => records.map((record) => record.key)

test('WGP-01: assembleWake hands each member the message\'s rendered members of its own origin, in seq order', async () => {
  const { queue } = durableQueue()
  await queue.enqueue([input('one'), input('two'), input('three')])
  const { messageId } = queue.take()
  const seen = []
  const message = buildWakeMessage(messageId, queue.members(messageId), (record, siblings) => {
    seen.push([record.key, keys(siblings)])
    return [{ type: 'text', text: record.key }]
  })
  assert.deepEqual(seen, [['one', ['one', 'two', 'three']], ['two', ['one', 'two', 'three']], ['three', ['one', 'two', 'three']]])
  assert.deepEqual(message.content.map((block) => block.text), ['one', 'two', 'three'], 'still one block range per member')
})

test('WGP-02: the driver passes the same-origin members through to a registered source view', async (t) => {
  // A clock past every ordinary deadline: this row is about presentation, not timing.
  const { queue } = durableQueue()
  const now = () => Number.MAX_SAFE_INTEGER
  const driver = createWakeDriver({ queue, now })
  t.after(driver.close)
  const seen = []
  driver.registerSource({
    origin: PLUGIN, isCurrent: () => true, settle: async () => {},
    present: (record, siblings) => { seen.push([record.key, keys(siblings ?? [])]); return [{ type: 'text', text: record.key }] },
  })
  const sends = []
  const listeners = new Map()
  const agent = {
    id: 'fbtest-manager', status: 'idle', session: {}, inbox: { nextStep: [], remove: () => false },
    ctx: { on: (name, fn) => listeners.set(name, [...listeners.get(name) ?? [], fn]) },
    whenIdle: () => new Promise(() => {}),
    runMaintenance: async (fn) => fn(new AbortController().signal),
    followup: (message) => sends.push(message),
  }
  await queue.enqueue([input('one'), input('two')])
  driver.bind(agent)
  await driver.start()
  for (let i = 0; i < 20 && sends.length === 0; i += 1) await setImmediate()
  assert.equal(sends.length, 1, 'one message for the turn')
  assert.deepEqual(seen, [['one', ['one', 'two']], ['two', ['one', 'two']]])
})