/**
 * WAKE-FAILED-TURN: what the end of a turn does with a message it had claimed and not read (the owner's rule, card question-f916811e,
 * 2026-12-24: what was part of a turn that ended in an error is dropped). Core's real wake driver and queue, a stand-in agent that puts
 * the unread message back into its inbox before the end is logged, as DSH does. From the mutation review of 2026-12-24.
 * - An error: everything in the message is dropped, also what the turn's step had taken along; no copy stays, and each source hears
 *   that the turn failed.
 * - The owner's Stop: dropped as well and no copy stays, but the source hears of no failure (the board sends such a fact again).
 *
 * Techniques: DT (how the turn ended x what the message held).
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { durableQueue } from './recon-queue.mjs'

const { createWakeDriver } = await importBound(resolve(import.meta.dirname, '../src/wake-queue/driver.js'))
const ORIGIN = 'plugin'
const KEY = Object.freeze({ first: 'first', held: 'held', later: 'later' })
const END = Object.freeze({ error: { kind: 'error', error: { code: 'QUOTA' } }, stop: { kind: 'aborted', reason: { kind: 'user' } } })
const DISMISSED = 'dismissed'
const input = (key) => ({ origin: ORIGIN, source: 'example', key, wake: true, summary: key, payloadRef: { nested: [key] } })
const keysOf = (message) => message.source.items.map(({ key }) => key)

function standInAgent() {
  const listeners = new Map()
  const nextStep = []
  const agent = {
    status: 'idle', session: {}, sends: [], ctx: { on: (name, fn) => listeners.set(name, [...listeners.get(name) ?? [], fn]) },
    inbox: { nextStep, remove(id) {
      const index = nextStep.findIndex((message) => message.id === id)
      return index !== -1 && nextStep.splice(index, 1).length === 1
    } },
    runMaintenance: async (fn) => fn(new AbortController().signal),
    followup: (message) => agent.sends.push(message),
    emit: (name, ...args) => Promise.all(listeners.get(name).map((fn) => fn(...args))),
  }
  return agent
}

/** One turn claims the message and ends with `reason`; `tookAlong`: its step had added what waited. Answers what is left and who heard what. */
async function turnEnds(t, reason, { tookAlong = false } = {}) {
  const { queue, now } = durableQueue()
  const agent = standInAgent()
  const owner = { id: 'owner', source: { kind: 'user' } }
  const driver = createWakeDriver({ queue, now, isDirectInput: (message) => message === owner })
  t.after(driver.close)
  let holding = tookAlong
  const settled = []
  driver.registerSource({
    origin: ORIGIN, isCurrent: (record) => !holding || record.key !== KEY.held,
    settle: (record, outcome, _reason, failed) => { settled.push([record.key, outcome, failed]) },
  })
  await queue.enqueue(tookAlong ? [input(KEY.held), input(KEY.first)] : input(KEY.first))
  driver.bind(agent)
  await driver.start()
  await setImmediate()
  const [message] = agent.sends
  assert.deepEqual(keysOf(message), [KEY.first], 'harness: handed over')
  agent.status = 'running'
  await agent.emit('agent/inbox/claimed', { agent, message })
  if (tookAlong) {
    holding = false
    await queue.enqueue(input(KEY.later))
    const messages = [message, owner]
    const [decision] = await agent.emit('agent/pre-step', { agent, messages }, () => ({ kind: 'enter', messages }))
    assert.deepEqual(keysOf(decision.messages[0]), [KEY.held, KEY.first, KEY.later], 'harness: the step took all three along')
  }
  agent.inbox.nextStep.push(message)
  await agent.emit('session/event', agent.session, { type: 'turn/end', data: { turn: 1, reason } })
  const pending = queue.pending().map(({ key }) => key)
  await setImmediate()
  return { settled: settled.toSorted(), copies: agent.inbox.nextStep.length, pending }
}

test('WAKE-FAILED-TURN-DT-01 the turn ended in an error: its unread message is dropped, no copy stays, its source hears that the turn failed', async (t) => {
  assert.deepEqual(await turnEnds(t, END.error), { settled: [[KEY.first, DISMISSED, true]], copies: 0, pending: [] })
})
test('WAKE-FAILED-TURN-DT-02 the owner stopped the turn: dropped too and no copy stays, but its source hears of no failure', async (t) => {
  assert.deepEqual(await turnEnds(t, END.stop), { settled: [[KEY.first, DISMISSED, false]], copies: 0, pending: [] })
})
test('WAKE-FAILED-TURN-DT-03 the turn ended in an error after its step had taken along what waited: all of it is dropped, nothing goes back to the queue', async (t) => {
  assert.deepEqual(await turnEnds(t, END.error, { tookAlong: true }), { settled: [KEY.first, KEY.held, KEY.later].map((key) => [key, DISMISSED, true]), copies: 0, pending: [] })
})
