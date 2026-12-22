// Empty-board next steps over restarts (the lead's requirements of 2026-12-22, SUG 3, 4, 6, 11, 12): a waiting round goes on, one in
// flight is failed and never asked again, a settled one is kept, a board saved before the record existed, and writes that
// fail. State transitions over real host processes on one home; each case reads its scenario's facts.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { sleep } from 'fishball-test-helpers/wait'
import { STATUS, TOOL, WAIT } from './system/constants.mjs'
import { json } from './system/world.mjs'
import { SUG, SUG_WAIT } from './suggestions/names.mjs'
import {
  answerOf, bootBoard, callCount, close, heldRound, oneOf, openTask, round, settled, shown, sourcesOf, stored, storedWhen, titlesOf,
} from './suggestions/world.mjs'

const { phase: PHASE, stored: STORED } = SUG
const T = { timeout: WAIT.testMs * 3 }
/** What a restart did by itself: the record it found, then the record and requests past the time a due one would come. */
async function afterRestart(tb) {
  await sleep(SUG.emptyMs + SUG_WAIT.slackMs)
  return { record: await stored(tb), calls: await tb.call('judgeCalls', {}) }
}
const restarts = scenario('tb-suggest-restart', [
  async (boot, f) => {
    const tb = await bootBoard(boot)
    f.manager = tb.manager
    f.task = await openTask(tb, 'restart')
    await close(tb, f.task.id)
    f.pending = await stored(tb)
    f.pendingCalls = await callCount(tb)
    await tb.w.kill()
  },
  async (boot, f) => {
    // Main has no Agent in this process, and DSH's default model is another provider's.
    const tb = await bootBoard(boot, { manager: f.manager, inactive: true, rows: [{ id: 'agent-default-model', config: { provider: SUG.providers[1], model: 'test-model' } }] })
    f.inactive = !(await tb.call('sugLive', { sessionId: f.manager }))
    f.resumed = await afterRestart(tb)
    await tb.startManager(f.manager)
    f.ready = (await round(tb, oneOf('fbtest kept'))).record
  },
  async (boot, f) => {
    const tb = await bootBoard(boot, { manager: f.manager })
    f.readyAgain = await afterRestart(tb)
    f.readyView = await shown(tb)
    f.running = (await heldRound(tb, oneOf('fbtest never lands'))).epoch
    f.runningRecord = await storedWhen(tb, (s) => s.phase === STORED.running, 'the request in flight is recorded')
    await tb.w.kill()
  },
  async (boot, f) => {
    const tb = await bootBoard(boot, { manager: f.manager })
    f.cut = await afterRestart(tb)
    f.cutView = await shown(tb)
  },
  async (boot, f) => {
    const tb = await bootBoard(boot, { manager: f.manager })
    f.failedAgain = await afterRestart(tb)
    f.none = (await round(tb, answerOf())).record
  },
  async (boot, f) => {
    const tb = await bootBoard(boot, { manager: f.manager })
    f.noneAgain = await afterRestart(tb)
  },
])
const facts = async (run) => { const f = await run(); assert.ifError(f.error); return f }
caseTest('TBNS-RS-01', 'waiting round', 'SUG 4, 6: a round still waiting when the host died is asked once after the restart, in the same epoch; while main has no Agent it goes to DSH\'s default model', T, async () => {
  const f = await facts(restarts)
  assert.deepEqual([f.pending.phase, f.pendingCalls, f.inactive], [STORED.pending, 0, true], 'precondition: ' + json(f.pending))
  assert.deepEqual([f.resumed.calls.length, f.resumed.calls[0]?.provider, f.resumed.record.epoch], [1, SUG.providers[1], f.pending.epoch], json(f.resumed))
  assert.ok(sourcesOf(f.resumed.calls[0]).some((s) => s.title === f.task.title))
  assert.ok(STORED.settled.includes(f.resumed.record.phase), json(f.resumed.record))
})
caseTest('TBNS-RS-02', 'round in flight', 'SUG 4: a round whose request was in flight reads failed after the restart, in the same epoch, and is never asked again', T, async () => {
  const f = await facts(restarts)
  assert.equal(f.runningRecord.epoch, f.running)
  assert.deepEqual([f.cut.record.phase, f.cut.record.epoch, f.cut.calls.length], [PHASE.failed, f.running, 0], json(f.cut.record))
  assert.deepEqual(f.cutView, { ok: true, epoch: f.running, phase: PHASE.failed, items: [] })
})
caseTest('TBNS-RS-03', 'settled rounds', 'SUG 4: ready, failed and none survive a restart as they were, with no request', T, async () => {
  const f = await facts(restarts)
  assert.deepEqual([f.ready.phase, f.none.phase], [PHASE.ready, PHASE.none], 'precondition')
  for (const [was, is] of [[f.ready, f.readyAgain], [f.cut.record, f.failedAgain], [f.none, f.noneAgain]]) assert.deepEqual([is.record, is.calls.length], [was, 0])
  assert.deepEqual([f.readyView.phase, titlesOf(f.readyView)], [PHASE.ready, ['fbtest kept']])
})

const older = scenario('tb-suggest-older', [
  async (boot, f) => {
    const tb = await bootBoard(boot)
    f.manager = tb.manager
    await round(tb, oneOf('fbtest before the upgrade'))
    f.had = await tb.call('sugStrip')
    await tb.w.kill()
  },
  async (boot, f) => {
    const tb = await bootBoard(boot, { manager: f.manager })
    f.empty = { ...(await afterRestart(tb)), view: await shown(tb) }
    await openTask(tb, 'open at the upgrade')
    f.hadOpen = await tb.call('sugStrip')
    await tb.w.kill()
  },
  async (boot, f) => {
    const tb = await bootBoard(boot, { manager: f.manager })
    f.active = { ...(await afterRestart(tb)), view: await shown(tb) }
    const [{ id, title }] = (await tb.read()).tasks.filter((t) => t.status === STATUS.inProgress)
    await tb.call('judgeAnswers', { answers: [oneOf('fbtest after the upgrade')({ title })] })
    await close(tb, id)
    await settled(tb, f.active.view.epoch + 1)
    f.emptied = { view: await shown(tb), calls: await callCount(tb) }
  },
])
caseTest('TBNS-ST-06', 'an older board', 'SUG 3, 11: a board saved without the record opens: already empty it reads none and asks nothing (although it has done tasks); with open work it reads active, and emptying it then starts the first round with one request', T, async () => {
  const f = await facts(older)
  assert.deepEqual([f.had, f.hadOpen], [true, true], 'precondition: both upgrades start without a record')
  assert.deepEqual([f.empty.view.phase, f.empty.view.items, f.empty.calls.length], [PHASE.none, [], 0])
  assert.deepEqual([f.active.view.phase, f.active.calls.length], [PHASE.active, 0])
  assert.deepEqual([titlesOf(f.emptied.view), f.emptied.calls], [['fbtest after the upgrade'], 1])
})

const unwritable = scenario('tb-suggest-unwritable', [
  async (boot, f) => {
    const tb = await bootBoard(boot)
    f.manager = tb.manager
    f.task = await openTask(tb, 'unwritable')
    await tb.call('sugFailWrites')
    f.refused = await tb.tool(TOOL.update, { id: f.task.id, status: STATUS.done })
    f.first = await afterRestart(tb)
  },
  async (boot, f) => {
    const tb = await bootBoard(boot, { manager: f.manager })
    await close(tb, f.task.id)
    f.pending = await stored(tb)
    await tb.call('sugFailWrites')
    f.second = await afterRestart(tb)
  },
])
caseTest('TBNS-ST-07', 'failed writes', 'SUG 12: when the closing write fails, or the write that marks the round as asking fails, no request leaves', T, async () => {
  const f = await facts(unwritable)
  assert.equal(f.refused.ok, false, json(f.refused))
  assert.equal(f.first.calls.length, 0, 'the close never committed')
  assert.deepEqual([f.pending.phase, f.second.calls.length], [STORED.pending, 0], 'the request was never recorded as sent')
})
