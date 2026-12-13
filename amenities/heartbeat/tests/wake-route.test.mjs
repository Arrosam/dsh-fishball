import test from 'node:test'
import assert from 'node:assert/strict'
import { TURN } from './support/constants.mjs'
import { config, HeartbeatScenarioHelper, ONE } from './support/scenario.mjs'

// A gap timer is not a second idle gate. Only core may wait on whenIdle().
test('D3: publish at the interval even when idle notification is stuck', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ONE))
  s.w.holdIdle()
  await s.w.turn(TURN.real)
  const tick = await s.expectFire()
  assert.ok(tick.key.includes(s.w.session.id))
  await s.w.releaseIdle()
  await s.expectSilent('no repeated submission for this gap')
})

for (const [origin, work] of [['board', false], ['schedule', true], ['card-answer', true]]) {
  test('D3: mixed heartbeat with ' + origin + ' at the count cap', async (t) => {
    const s = await HeartbeatScenarioHelper.open(t, config(ONE))
    const items = [['heartbeat', 'immediate'], [origin, origin === 'card-answer' ? 'context' : 'ordinary']]
      .map(([type, kind], index) => ({ seq: index + 1, key: type, origin: type, class: kind, source: 'fishball-' + type, legacy: false }))
    await s.w.turn([{ kind: 'fishball-wake', version: 1, items }])
    if (work) await s.expectFire()
    else await s.expectSilent('board work did not reset the consecutive count')
  })
}
