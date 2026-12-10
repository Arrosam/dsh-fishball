// Wake-unified (the owner, 2026-12-09: "所有的持续唤醒功能应该都走同一套逻辑"): a board stop is evaluated only once
// Fishball is truly idle — no turn open and WAKE_GAP_MS since its LATEST turn end. Every turn start stops the countdown,
// every turn end restarts it; there is no gap from the last wake any more (the bug: a turn longer than the gap used it up,
// so the next wake went right after the reply). Over a real host (the boundaries: fishball-shared IW-BVA-01; a failed
// turn restarting the gap: TBW-ST-06; the idle edge when the agent is busy at due: IW-DT-02, no host hook here).
// Times are bounded from outside: `startedAt` is before a turn's end, `endedAt` after it (world.mjs turnNow).
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { BOARD_WAKE, OWNER, ROUTE, STATUS, WAKE_GAP_MS, WAIT } from './system/constants.mjs'
import { assertWakes, inProgressUnattached, row } from './system/cases.mjs'
import { closedTask, reopen, reopenBodyOf } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-wake-idle')
/** Harness: a check this long before the earliest instant the stop could be due. */
const BEFORE_DUE_MS = 1_000
/** Test data: a turn kept open longer than the gap (the owner's bug: 50 s in the lead's example). */
const LONG_TURN_MS = WAKE_GAP_MS + 5_000
const sleepUntil = async (at) => { if (at > Date.now()) await sleep(at - Date.now()) }

row(world, 'TBWI-BVA-01', 'gap from the turn end', 'a completed turn\'s stop: no wake at its end nor just inside WAKE_GAP_MS after it; one wake after the gap, no sooner than WAKE_GAP_MS after the turn; its Clears-when says "once you have been idle for 30s" (not "at least 30s apart"); the stored board keeps no wokeAt', async (tb) => {
  const id = await inProgressUnattached(tb, 'idle gap edge')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.turnNow()
  await assertWakes(tb, id, mark, 0)
  await sleepUntil(tb.startedAt + WAKE_GAP_MS - BEFORE_DUE_MS)
  await assertWakes(tb, id, mark, 0)
  await tb.idleGap()
  const [wake] = await assertWakes(tb, id, mark, 1)
  assert.ok(wake.at - tb.startedAt >= WAKE_GAP_MS, 'the wake came ' + (wake.at - tb.startedAt) + ' ms after the turn started')
  const clears = String(wake.text).split('\n').find((line) => line.startsWith(BOARD_WAKE.label.clears)) ?? ''
  assert.ok(clears.includes(BOARD_WAKE.idleGap) && !clears.includes(BOARD_WAKE.oldGap), clears)
  assert.equal(json(await tb.storedBoard()).includes('"wokeAt"'), false, 'the board doc keeps no wokeAt')
  const requests = await tb.call('requests', { sessionId: tb.manager })
  const system = String(requests.at(-1)?.system ?? '')
  assert.ok(BOARD_WAKE.guideIdle.test(system) && !system.includes(BOARD_WAKE.oldGap), 'the prompt guide states the idle gap')
})

row(world, 'TBWI-ST-01', 'a turn longer than the gap', 'the owner\'s bug: a wake accepted, then a turn open longer than WAKE_GAP_MS: no wake while it runs nor right after its end (the gap is not measured from the last wake); one wake once Fishball has been idle WAKE_GAP_MS since that end', async (tb) => {
  const id = await inProgressUnattached(tb, 'long turn')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 1)
  let releasedFrom
  await tb.whileTurnHeld(async () => {
    await sleep(LONG_TURN_MS)
    await assertWakes(tb, id, mark, 1)
    releasedFrom = Date.now()
  })
  await tb.quiet()
  await assertWakes(tb, id, mark, 1)
  await tb.idleGap()
  const wakes = await assertWakes(tb, id, mark, 2)
  assert.ok(wakes[1].at - releasedFrom >= WAKE_GAP_MS, 'the wake came ' + (wakes[1].at - releasedFrom) + ' ms after the long turn ended')
})

row(world, 'TBWI-ST-02', 'a turn start withdraws', 'completed turn A, then turn B starts 10 s later inside A\'s gap and completes: no wake when A\'s stop would have been due; ONE wake a gap after B\'s end (A\'s stop withdrawn, B\'s evaluated)', async (tb) => {
  const id = await inProgressUnattached(tb, 'withdrawn stop')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.turnNow()
  const aEnded = tb.endedAt
  await sleepUntil(aEnded + 10_000)
  await tb.turnNow()
  assert.ok(tb.startedAt < aEnded + WAKE_GAP_MS - BEFORE_DUE_MS, 'precondition: B started inside A\'s gap')
  await sleepUntil(aEnded + WAKE_GAP_MS + WAIT.gapMarginMs)
  await assertWakes(tb, id, mark, 0)
  await tb.idleGap()
  const [wake] = await assertWakes(tb, id, mark, 1)
  assert.ok(wake.at - tb.startedAt >= WAKE_GAP_MS, 'a gap after B')
})

// The lead, 2026-12-10 (87126df8): a board wake core accepted (a stop's wake or the owner's first Reopen / Send back
// delivery) makes Fishball busy for the board: no further board wake until a manager turn ends and its own gap passes,
// however much time goes by (in production core's followup starts that turn at once).
row(world, 'TBWI-ST-03', 'an accepted wake supersedes a pending stop', 'a completed turn requests its stop; inside its gap a Reopen\'s first delivery is accepted at once: no stop wake even a whole gap later with no manager turn; the next completed turn wakes once after its gap, repeating the instruction', async (tb) => {
  const reopened = await closedTask(tb, 'superseding reopen', STATUS.done)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.turnNow()
  const instruction = OWNER.instruction('supersedes the stop')
  const r = await reopen(tb, await reopenBodyOf(tb, reopened, { instruction }))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  await tb.quiet()
  const [first] = await assertWakes(tb, reopened, mark, 1)
  assert.ok(first.at - tb.endedAt < WAKE_GAP_MS, 'precondition: delivered inside the stop\'s gap')
  await tb.idleGap(Date.now())
  await assertWakes(tb, reopened, mark, 1)
  await tb.ownerTurn()
  const wakes = await assertWakes(tb, reopened, mark, 2)
  assert.ok(wakes[1].text.includes(JSON.stringify(instruction)) && wakes[1].at - tb.startedAt >= WAKE_GAP_MS, wakes[1].text)
})
