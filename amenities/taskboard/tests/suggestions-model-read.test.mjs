// Empty-board next steps when main's model cannot be read (the lead's review requirement R2, 2026-12-22). State transitions
// on a mocked clock, and one round in a real DSH whose main session fails to tell its model.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { MODEL } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'
import { SUG } from './suggestions/names.mjs'
import { pickOwn, unitFor } from './suggestions/unit.mjs'
import { SUG_WORLD, callCount, oneOf, round, shown, stillCalls, suggestRow, titlesOf } from './suggestions/world.mjs'

const { phase: PHASE } = SUG
const HOUR = 3_600_000

caseTest('TBNS-ST-10', 'model unreadable', 'R2: main\'s model throwing when the ' + SUG.emptyMs + ' ms end settles the round as failed, stored and read, with no request then, an hour later or once the model is readable again; the next emptying is a new round that asks once', async (t) => {
  const u = await unitFor(t, { mainModel: () => { throw new Error('fbtest session not readable') } })
  await u.empty()
  const { epoch } = u.record()
  assert.equal((await u.read()).phase, PHASE.loading, 'precondition: waiting')
  await u.pass(SUG.emptyMs)
  const failed = async () => assert.deepEqual([u.record().phase, u.record().epoch, (await u.read()).phase, u.calls.length], [PHASE.failed, epoch, PHASE.failed, 0])
  await failed()
  await u.pass(HOUR)
  await failed()
  u.mainModel = () => ({ ...MODEL })
  await u.pass(HOUR)
  await failed()
  assert.deepEqual(await u.answered(JSON.stringify({ suggestions: [pickOwn('fbtest again')] })), [PHASE.ready, ['fbtest again']])
  assert.deepEqual([u.record().epoch, u.calls.length], [epoch + 1, 1])
})

const world = sharedWorld('tb-suggest-model-read', SUG_WORLD)
suggestRow(world, 'TBNS-ST-11', 'model unreadable in DSH', 'R2: in a real DSH a main session that throws when asked for its model ends the round as failed without a request; readable again, the next round asks once', async (tb) => {
  await tb.call('sugBreakModel', { sessionId: tb.manager, broken: true })
  try {
    const { record, from } = await round(tb, oneOf('fbtest never asked'))
    assert.deepEqual([record.phase, (await shown(tb)).phase], [PHASE.failed, PHASE.failed])
    await stillCalls(tb, from, 0, 'nothing is asked')
  } finally { await tb.call('sugBreakModel', { sessionId: tb.manager, broken: false }) }
  const next = await round(tb, oneOf('fbtest asked'))
  assert.deepEqual([titlesOf(await shown(tb)), next.calls.length, await callCount(tb)], [['fbtest asked'], 1, next.from + 1])
})
