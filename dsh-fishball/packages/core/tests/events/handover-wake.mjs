/** The driver owns one manager binding. Exercise synchronous maintenance refusal
 * without a status edge: only its coalesced whenIdle continuation can deliver. */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { WAIT, DSH, EVENT_TYPE, SOURCE, WAKE_CONTRACT } from './constants.mjs'
import { makeEvent } from './world.mjs'
import { openDelivery, eventIdsOf, settle } from './unit-fakes.mjs'

const ID = Object.freeze({ refusals: 'HANDOVER-WAKE-BVA-01', spells: 'HANDOVER-WAKE-ST-01', agents: 'HANDOVER-WAKE-DT-01', idle: 'HANDOVER-WAKE-EP-01' })
const row = (id, part, title, fn) => caseTest(id, part, title, { timeout: WAIT.testMs }, fn)

/** Fixture data, not product values. */
const FIXTURE = Object.freeze({
  /** Refusals in one busy spell (BVA: one, two, many). */
  refusals: Object.freeze([1, 2, 5]),
})

let serial = 0
async function fixture(t) {
  const { agent, driver, delivery, record } = await openDelivery({ batching: WAKE_CONTRACT.immediate })
  t.after(() => driver.close())
  const waiters = []
  const expected = []
  let attempts = 0
  const maintenance = agent.runMaintenance
  agent.runMaintenance = (job) => { attempts++; return maintenance(job) }
  // Maintenance may be unavailable even though status reads idle.
  Object.defineProperty(agent, 'status', { get: () => DSH.idle })
  agent.whenIdle = () => new Promise((resolve) => waiters.push(resolve))
  async function publish() {
    const event = makeEvent(EVENT_TYPE.message, ++serial)
    expected.push(event.eventId)
    return delivery.publish(await record(event, SOURCE.a))
  }
  return {
    agent, driver, publish, expected,
    async refuse(count) {
      agent.busy = true
      const before = agent.followups.length
      const start = attempts
      for (let i = 0; i < count; i++) {
        await publish()
        await settle()
        assert.equal(agent.followups.length, before)
        assert.equal(waiters.length, 1)
      }
      assert.equal(attempts - start, count)
    },
    async idleEdge(delivered = expected) {
      agent.busy = false
      for (const resolve of waiters.splice(0)) resolve()
      await settle()
      assert.deepEqual(agent.followups.flatMap(eventIdsOf), delivered)
    },
  }
}

export function registerHandoverWakeCases() {
  for (const count of FIXTURE.refusals) {
    row(ID.refusals, String(count), count + ' refused hand-over(s) while the agent stays busy → nothing before the idle edge; at the edge the owner\'s handoff runs exactly once', async (t) => {
      const { agent, refuse, idleEdge } = await fixture(t)
      await refuse(count)
      assert.equal(agent.followups.length, 0, 'handoff before the idle edge')
      await idleEdge()
      assert.equal(agent.followups.length, 1, 'handoff calls at the idle edge')
    })
  }

  row(ID.spells, 'two spells', 'refused ×2 → idle edge (idle once) → busy again → refused ×2 → idle edge: a new retry was armed after the first fired, handoff once more (2 in total)', async (t) => {
    const { agent, refuse, idleEdge } = await fixture(t)
    const [, twice] = FIXTURE.refusals
    await refuse(twice)
    await idleEdge()
    assert.equal(agent.followups.length, 1, 'handoff after the first spell')
    agent.busy = true
    await refuse(twice)
    assert.equal(agent.followups.length, 1, 'handoff before the second idle edge')
    await idleEdge()
    assert.equal(agent.followups.length, 2, 'handoff after the second spell')
  })

  row(ID.spells, 'no refusal since', 'refused → idle edge (idle once) → busy again with no hand-over → idle edge: no retry is pending, handoff stays at 1', async (t) => {
    const { agent, refuse, idleEdge } = await fixture(t)
    const [once] = FIXTURE.refusals
    await refuse(once)
    await idleEdge()
    agent.busy = true
    await idleEdge()
    assert.equal(agent.followups.length, 1, 'handoff calls')
  })

  row(ID.spells, 'closed', 'refused ×2, then the owner closes before the idle edge → handoff never runs', async (t) => {
    const { agent, driver, refuse, idleEdge } = await fixture(t)
    const [, twice] = FIXTURE.refusals
    await refuse(twice)
    await driver.close()
    await idleEdge([])
    assert.equal(agent.followups.length, 0, 'handoff calls of a closed owner')
  })

  row(ID.agents, 'A then B', 'each manager binding retries independently', async (t) => {
    const a = await fixture(t)
    const b = await fixture(t)
    const [, twice] = FIXTURE.refusals
    await a.refuse(twice)
    await b.refuse(twice)
    await a.idleEdge()
    assert.deepEqual([a.agent.followups.length, b.agent.followups.length], [1, 0])
    await b.idleEdge()
    assert.deepEqual([a.agent.followups.length, b.agent.followups.length], [1, 1])
  })

  row(ID.idle, 'idle agent', 'publication returns a promise and hands over once', async (t) => {
    const { agent, publish, expected } = await fixture(t)
    const result = publish()
    assert.equal(typeof result.then, 'function')
    await result
    await settle()
    assert.deepEqual(agent.followups.map(eventIdsOf), [expected])
  })
}
