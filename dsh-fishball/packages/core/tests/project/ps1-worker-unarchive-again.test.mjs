/**
 * A second Unarchive of a Project that is already back (a double press, a repeated call) leaves its working Session alone
 * (final review of 1.4.0, core Medium 3). Black box through the board's projectSessions member on a booted DSH with core
 * (ps1-worker/fixture.mjs); the Project Session's model request is held open, which keeps its turn running.
 *
 * Technique: state transition (archived -> back, working -> asked again).
 * | id | input | expected |
 * |---|---|---|
 * | UNARCH-AGAIN-ST-01 | archive, unarchive, a turn is held open, unarchive again | ok; the same turn still runs, and completes once the model answers |
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { bootPs1w, createProject } from './ps1-worker/fixture.mjs'

const PROJECT = 'proj_unarch_again'
const TURN = Object.freeze({ start: 'turn/start', end: 'turn/end', completed: 'completed' })
const BUDGET = Object.freeze({ ms: 30_000, pollMs: 100, settleMs: 2_000 })

test('UNARCH-AGAIN-ST-01 a working Project asked to come back again keeps its running turn, which completes', { timeout: 180_000 }, async (t) => {
  const h = await bootPs1w()
  t.after(() => h.stop())
  await h.call('ensure')
  await h.call('ps1wPortRegister', {})
  const sessionId = await createProject(h, PROJECT)
  const archive = (archived) => h.call('ps1wArchive', { projectId: PROJECT, archived })
  assert.equal((await archive(true)).ok, true)
  assert.equal((await archive(false)).ok, true)
  const turns = async (type) => (await h.call('logEvents', { sessionId })).filter((e) => e.type === type)
  await until(async () => (await turns(TURN.start)).length === (await turns(TURN.end)).length, BUDGET.ms, BUDGET.pollMs)
  const before = (await turns(TURN.end)).length

  await h.call('startTurn', { sessionId, holdAt: 1 })
  assert.ok(await until(() => h.call('held', { sessionId }), BUDGET.ms, BUDGET.pollMs), 'the turn never reached the model')
  const again = archive(false)
  await new Promise((resolve) => setTimeout(resolve, BUDGET.settleMs))
  assert.equal((await turns(TURN.end)).length, before, 'the second unarchive ended the running turn')
  await h.call('ps1wRelease', { sessionId })
  assert.equal((await again).ok, true)
  assert.ok(await until(async () => (await turns(TURN.end)).length > before, BUDGET.ms, BUDGET.pollMs), 'the turn never ended')
  const [ended] = (await turns(TURN.end)).slice(before)
  assert.equal(ended.data?.reason?.kind, TURN.completed, JSON.stringify(ended))
})
