/**
 * The fixed Fishball port after the child is spawned (owner's revised Decision 1, 2026-12-08), through a
 * real NativeRuntime over a stand-in ready child (ready-child.mjs; no process starts):
 * - the ready child listens on the fixed port: the start is ready and `launchPorts()` is
 *   {requestedPort: p, busy: false};
 * - the ready child reports another port than the fixed one (taken between the check and its listen):
 *   the start rejects CHILD_PORT_BUSY and the child is stopped (nothing left running);
 * - no fixed port: any reported port is ready (automatic);
 * - a restart (stop, then start) while another process holds the fixed port rejects CHILD_PORT_BUSY with no
 *   second child; once freed the next start is ready on it.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | PBR-DT-01 | DT | fixed p, child reports p | ready; ports {p, false} |
 * | PBR-DT-02 ×2 | DT + BVA | fixed p, child reports p+1 / p-1 | rejects CHILD_PORT_BUSY, the child is not alive, ports.busy false |
 * | PBR-DT-03 | DT | no fixed port, child reports any port | ready |
 * | PBR-ST-04 | ST | ready on p, stop, another process takes p, start | rejects CHILD_PORT_BUSY, no new child; freed, start ready on p |
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { freePort, holdPort } from './ports.mjs'
import { readyChildWorld } from './ready-child.mjs'

const CODE = 'CHILD_PORT_BUSY'
const READY = 'ready'
const rejection = (promise) => promise.then((value) => ({ value }), (error) => ({ error }))

eachSdk((sdk) => {
  caseTest(sdk, 'PBR-DT-01', 'listens on the fixed port', 'a ready child on the fixed port: ready, launchPorts {p, busy false}', async (t) => {
    const port = await freePort()
    const world = await readyChildWorld(t, sdk, { childPort: () => port })
    const health = await world.runtime.start()
    assert.equal(health.state, READY)
    assert.deepEqual(world.runtime.launchPorts(), { requestedPort: port, busy: false })
  })

  for (const [part, shift] of [['one above', 1], ['one below', -1]]) {
    caseTest(sdk, 'PBR-DT-02', part, `the ready child reports a port ${part} the fixed one → CHILD_PORT_BUSY, the child is stopped`, async (t) => {
      const port = await freePort()
      const world = await readyChildWorld(t, sdk, { childPort: () => port, reportedPort: (wanted) => wanted + shift })
      const { value, error } = await rejection(world.runtime.start())
      assert.equal(value, undefined, 'the start succeeded on another port: ' + JSON.stringify(value))
      assert.equal(error.code, CODE)
      assert.equal(world.children.length, 1)
      assert.deepEqual(world.aliveChildren(), [], 'the child is still running')
      assert.deepEqual(world.runtime.launchPorts(), { requestedPort: port, busy: false })
    })
  }

  caseTest(sdk, 'PBR-DT-03', 'automatic', 'no fixed port: a ready child on whatever port it reports is ready', async (t) => {
    const world = await readyChildWorld(t, sdk, { reportedPort: () => 43999 })
    assert.equal((await world.runtime.start()).state, READY)
    assert.deepEqual(world.runtime.launchPorts(), { requestedPort: null, busy: false })
  })

  caseTest(sdk, 'PBR-ST-04', 'restart', 'ready on p, stopped, another process takes p, the restart → CHILD_PORT_BUSY with no second child; freed, the next start is ready on p', async (t) => {
    const port = await freePort()
    const world = await readyChildWorld(t, sdk, { childPort: () => port })
    assert.equal((await world.runtime.start()).state, READY)
    await world.runtime.stop()
    assert.deepEqual(world.aliveChildren(), [])
    const taker = await holdPort(t, port)
    assert.equal(taker.port, port)
    const refused = await rejection(world.runtime.start())
    assert.equal(refused.error?.code, CODE, JSON.stringify(refused))
    assert.equal(world.children.length, 1, 'a second child was spawned on the busy port')
    await taker.release()
    assert.equal((await world.runtime.start()).state, READY)
    assert.equal(world.children.length, 2)
    assert.deepEqual(world.runtime.launchPorts(), { requestedPort: port, busy: false })
  })
})
