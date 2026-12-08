/**
 * HANDOVER-WAKE rows: the hand-over's busy retry (the user, 2026-12-08: with a slow model the Fishball
 * agent got redundant wakes). Written from the requirement relayed by the lead (R5) and handover.js's
 * exported signature only:
 * - when the agent is busy (`runMaintenance` throws), `handOver(agent, message)` returns undefined
 *   and arranges ONE retry for when `agent.whenIdle()` resolves, which calls the owner's `idle()`
 *   unless the owner is closed;
 * - however many refused hand-overs the same agent gets while it stays busy, at most one such retry is
 *   pending per agent per hand-over instance: at the idle edge `idle()` is called once from them;
 * - once that retry fired, a new refusal arms a new one; different agents each get their own.
 *
 * Techniques: BVA (1, 2 and many refusals in one busy spell), State Transition (busy → refused → idle
 * edge → busy again → refused → idle edge; an idle edge with no refusal since), Decision Table (agents
 * A / B × which reaches its idle edge; owner closed or not), EP (an idle agent: no refusal).
 *
 * Level: unit (unit-fakes.mjs `fakeAgent`, whose `whenIdle` is replaced so the idle edge emits no
 * live `agent/status`: only the retry can tell the owner). Oracle: how often the owner's `idle` ran.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { WAIT } from './constants.mjs'
import { eventsModule, fakeAgent, settle } from './unit-fakes.mjs'

const ID = Object.freeze({ refusals: 'HANDOVER-WAKE-BVA-01', spells: 'HANDOVER-WAKE-ST-01', agents: 'HANDOVER-WAKE-DT-01', idle: 'HANDOVER-WAKE-EP-01' })
const row = (id, part, title, fn) => caseTest(id, part, title, { timeout: WAIT.testMs }, fn)

/** Fixture data, not product values. */
const FIXTURE = Object.freeze({
  messageIdPrefix: 'fbtest-handover-',
  /** Refusals in one busy spell (BVA: one, two, many). */
  refusals: Object.freeze([1, 2, 5]),
})

let serial = 0
const nextMessage = () => ({ id: FIXTURE.messageIdPrefix + ++serial, role: 'user', content: [] })

/**
 * A busy agent: `runMaintenance` refuses until `idleEdge()`, which resolves every `whenIdle`
 * promise and emits nothing; `busyAgain()` starts the next busy spell.
 */
function busyAgent() {
  const agent = fakeAgent()
  const waiters = []
  agent.busy = true
  agent.whenIdle = () => new Promise((resolve) => waiters.push(resolve))
  agent.idleEdge = async () => {
    agent.busy = false
    for (const resolve of waiters.splice(0)) resolve()
    await settle()
  }
  agent.busyAgain = () => { agent.busy = true }
  return agent
}

/** One hand-over instance whose owner counts its `idle` calls; `owner.closed` is read live. */
async function counted() {
  const { createHandover } = await eventsModule('handover.js')
  const owner = { idles: 0, closed: false }
  const handover = createHandover({
    isMine: () => false, admitted() {}, dropped() {}, redeliver() {},
    idle: () => { owner.idles += 1 },
    closed: () => owner.closed,
  })
  /** `count` hand-overs to the busy `agent`, each refused (undefined). */
  async function refuse(agent, count) {
    for (let i = 0; i < count; i += 1) assert.equal(handover.handOver(agent, nextMessage()), undefined, 'a refused hand-over did not return undefined')
    await settle()
    assert.deepEqual(agent.followups, [], 'harness: a busy agent took a message')
  }
  return { owner, handover, refuse }
}

export function registerHandoverWakeCases() {
  for (const count of FIXTURE.refusals) {
    row(ID.refusals, String(count), count + ' refused hand-over(s) while the agent stays busy → nothing before the idle edge; at the edge the owner\'s idle() runs exactly once', async () => {
      const { owner, refuse } = await counted()
      const agent = busyAgent()
      await refuse(agent, count)
      assert.equal(owner.idles, 0, 'idle() before the idle edge')
      await agent.idleEdge()
      assert.equal(owner.idles, 1, 'idle() calls at the idle edge')
    })
  }

  row(ID.spells, 'two spells', 'refused ×2 → idle edge (idle once) → busy again → refused ×2 → idle edge: a new retry was armed after the first fired, idle() once more (2 in total)', async () => {
    const { owner, refuse } = await counted()
    const agent = busyAgent()
    const [, twice] = FIXTURE.refusals
    await refuse(agent, twice)
    await agent.idleEdge()
    assert.equal(owner.idles, 1, 'idle() after the first spell')
    agent.busyAgain()
    await refuse(agent, twice)
    assert.equal(owner.idles, 1, 'idle() before the second idle edge')
    await agent.idleEdge()
    assert.equal(owner.idles, 2, 'idle() after the second spell')
  })

  row(ID.spells, 'no refusal since', 'refused → idle edge (idle once) → busy again with no hand-over → idle edge: no retry is pending, idle() stays at 1', async () => {
    const { owner, refuse } = await counted()
    const agent = busyAgent()
    const [once] = FIXTURE.refusals
    await refuse(agent, once)
    await agent.idleEdge()
    agent.busyAgain()
    await agent.idleEdge()
    assert.equal(owner.idles, 1, 'idle() calls')
  })

  row(ID.spells, 'closed', 'refused ×2, then the owner closes before the idle edge → idle() never runs', async () => {
    const { owner, refuse } = await counted()
    const agent = busyAgent()
    const [, twice] = FIXTURE.refusals
    await refuse(agent, twice)
    owner.closed = true
    await agent.idleEdge()
    assert.equal(owner.idles, 0, 'idle() calls of a closed owner')
  })

  row(ID.agents, 'A then B', 'agents A and B each refused twice in one hand-over instance → each has its own retry: A\'s idle edge → idle() once; B\'s idle edge → once more (2)', async () => {
    const { owner, refuse } = await counted()
    const [a, b] = [busyAgent(), busyAgent()]
    const [, twice] = FIXTURE.refusals
    await refuse(a, twice)
    await refuse(b, twice)
    await a.idleEdge()
    assert.equal(owner.idles, 1, 'idle() after A\'s idle edge')
    await b.idleEdge()
    assert.equal(owner.idles, 2, 'idle() after B\'s idle edge')
  })

  row(ID.idle, 'idle agent', 'an idle agent: handOver returns the maintenance promise and the message is handed over once', async () => {
    const { handover } = await counted()
    const agent = fakeAgent()
    const message = nextMessage()
    const result = handover.handOver(agent, message)
    assert.equal(typeof result?.then, 'function', 'handOver on an idle agent returned no promise')
    await result
    await settle()
    assert.deepEqual(agent.followups.map((m) => m.id), [message.id], 'messages handed over')
  })
}
