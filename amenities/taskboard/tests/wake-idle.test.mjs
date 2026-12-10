// The wake idle trigger (the owner, 2026-12-10: "不应该是回合结束 30s 后这种固定的机制，重新设计，改成只要会话是 idle 状态就
// 发出"; wake-unified before it, 2026-12-09: "所有的持续唤醒功能应该都走同一套逻辑"): a board stop is evaluated as soon as
// Fishball is idle after its latest turn (no turn open and the manager agent reads idle; its 'agent/status' idle edge
// when it still reads running at turn/end) — no fixed wait, and no gap from the last wake. Nothing fires mid-turn. Over a
// real host; the timing boundaries are fishball-shared's IW-* rows (next tick, poke on the idle edge, turnStarted
// withdrawing), a stop withdrawn by a turn while its evaluation is in flight is R3-P2-stop (wake-delivery). OLD_GAP_MS
// (the retired 30 s) is only the bound that proves no fixed wait is left.
// TBWI-UC-01: every wake path routes through fishball-shared/idle-wake, and the board defines no gap of its own.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { SCHEDULE } from '../src/constants/scheduling.js'
import { BOARD_WAKE, OLD_GAP_MS, OWNER, ROUTE, STATUS, WAIT } from './system/constants.mjs'
import { assertWakes, inProgressUnattached, row } from './system/cases.mjs'
import { closedTask, reopen, reopenBodyOf } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-wake-idle')
/** Test data: how long a turn is held open (several harness quiet spells, so a wake mid-turn would show). */
const HELD_TURN_MS = 5_000
/** The wake idle trigger's text (the lead's wording, 2026-12-10). */
const clearsOf = (wake) => String(wake.text).split('\n').find((line) => line.startsWith(BOARD_WAKE.label.clears)) ?? ''
const oldWording = (text) => BOARD_WAKE.oldGaps.filter((old) => (typeof old === 'string' ? text.includes(old) : old.test(text)))

row(world, 'TBWI-BVA-01', 'idle at once', '(updated, wake idle trigger) a completed turn\'s stop: no wake while the turn is open; one wake as soon as Fishball is idle after it (after the release, well inside the old 30 s); its Clears-when says the board wakes you again as soon as you are idle after each of your turns (no 30 s wording); the prompt guide says it comes back as soon as you are idle after each of your turns; the stored board keeps no wokeAt', async (tb) => {
  const id = await inProgressUnattached(tb, 'idle at once')
  await tb.quiet()
  const mark = await tb.noticeMark()
  let releasedFrom
  await tb.whileTurnHeld(async () => {
    await sleep(HELD_TURN_MS)
    await assertWakes(tb, id, mark, 0)
    releasedFrom = Date.now()
  })
  await tb.quiet()
  const [wake] = await assertWakes(tb, id, mark, 1)
  const delay = wake.at - releasedFrom
  assert.ok(delay >= 0 && delay < OLD_GAP_MS, 'the wake came ' + delay + ' ms after the turn was released')
  const clears = clearsOf(wake)
  assert.ok(clears.includes(BOARD_WAKE.idleRule) && oldWording(clears).length === 0, clears)
  assert.equal(json(await tb.storedBoard()).includes('"wokeAt"'), false, 'the board doc keeps no wokeAt')
  const requests = await tb.call('requests', { sessionId: tb.manager })
  const system = String(requests.at(-1)?.system ?? '')
  assert.ok(system.includes(BOARD_WAKE.guideIdle), 'the prompt guide states the idle rule')
  assert.deepEqual(oldWording(system).filter((old) => typeof old === 'string'), [], 'no fixed-wait wording in the guide')
})

row(world, 'TBWI-ST-01', 'a long turn', '(updated) a wake accepted, then a turn held open: no wake while it runs; one wake as soon as Fishball is idle after its end (not measured from the last wake, no fixed wait)', async (tb) => {
  const id = await inProgressUnattached(tb, 'long turn')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 1)
  let releasedFrom
  await tb.whileTurnHeld(async () => {
    await sleep(HELD_TURN_MS)
    await assertWakes(tb, id, mark, 1)
    releasedFrom = Date.now()
  })
  await tb.quiet()
  const wakes = await assertWakes(tb, id, mark, 2)
  assert.ok(wakes[1].at >= releasedFrom && wakes[1].at - releasedFrom < OLD_GAP_MS, 'the wake came ' + (wakes[1].at - releasedFrom) + ' ms after the turn ended')
})

row(world, 'TBWI-ST-02', 'back-to-back turns', '(new, wake idle trigger) three completed turns in a row: one wake after each, a new key each, each as soon as Fishball is idle after its own turn — consecutive wakes are not spaced by any gap', async (tb) => {
  const id = await inProgressUnattached(tb, 'back to back')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ends = []
  for (let n = 0; n < 3; n += 1) {
    await tb.ownerTurn()
    ends.push(tb.endedAt)
  }
  const wakes = await assertWakes(tb, id, mark, 3)
  assert.equal(new Set(wakes.map((n) => n.dedupeKey)).size, 3, 'a new key each')
  for (let i = 1; i < wakes.length; i += 1) {
    const apart = wakes[i].at - wakes[i - 1].at
    assert.ok(wakes[i].at >= ends[i - 1] && apart < OLD_GAP_MS, 'wake ' + i + ' came ' + apart + ' ms after the previous (no gap between wakes)')
  }
})

// The lead, 2026-12-10 (87126df8): a board wake core accepted (a stop's wake or the owner's first Reopen / Send back
// delivery) makes Fishball busy for the board: no further board wake until a manager turn ends, however much time goes by
// (in production core's followup starts that turn at once).
row(world, 'TBWI-ST-03', 'an accepted wake waits for a turn', '(updated, wake idle trigger) a Reopen\'s first delivery is accepted at once while Fishball is idle: no further board wake with no manager turn (a quiet spell and a margin later); the next completed turn wakes once as soon as Fishball is idle after it, repeating the instruction', async (tb) => {
  const reopened = await closedTask(tb, 'accepted reopen', STATUS.done)
  await tb.quiet()
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('waits for a turn')
  const r = await reopen(tb, await reopenBodyOf(tb, reopened, { instruction }))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  await tb.quiet()
  await assertWakes(tb, reopened, mark, 1)
  await sleep(WAIT.gapMarginMs)
  await tb.quiet()
  await assertWakes(tb, reopened, mark, 1)
  await tb.ownerTurn()
  const wakes = await assertWakes(tb, reopened, mark, 2)
  assert.ok(wakes[1].text.includes(JSON.stringify(instruction)) && wakes[1].at - tb.endedAt < OLD_GAP_MS, wakes[1].text)
})

// ---------------------------------------------------------------- the one shared trigger (static, this package's source)
const PACKAGE = path.join(import.meta.dirname, '..')
/** The package's own source files: index.js and src/**. */
function sources() {
  const out = [path.join(PACKAGE, 'index.js')]
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.js')) out.push(full)
    }
  }
  walk(path.join(PACKAGE, 'src'))
  return out.map((file) => ({ file: path.relative(PACKAGE, file), code: stripComments(readFileSync(file, 'utf8')) }))
}
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const SHARED = Object.freeze({ module: 'fishball-shared/idle-wake', names: Object.freeze(['createIdleWake', 'onAgentIdle']) })
const importsFrom = (code, name) => new RegExp('import\\s*\\{[^}]*\\b' + name + '\\b[^}]*\\}\\s*from\\s*[\'"]' + SHARED.module + '[\'"]').test(code)
/** A gap of the board's own: a *gapMs / *GapMs name (the retired SCHEDULE.wakeGapMs) in code. */
const OWN_GAP = /\b\w*[gG]apMs\b/

test('TBWI-UC-01: (new, wake idle trigger) the board wakes through fishball-shared/idle-wake: its source imports createIdleWake and onAgentIdle from \'fishball-shared/idle-wake\' (the manager agent\'s idle state and idle edge); no source names a gap of its own (no *gapMs) and SCHEDULE has no wakeGapMs', () => {
  const files = sources()
  for (const name of SHARED.names) assert.ok(files.some(({ code }) => importsFrom(code, name)), name + ' is not imported from ' + SHARED.module)
  assert.deepEqual(files.filter(({ code }) => OWN_GAP.test(code)).map(({ file, code }) => file + ': ' + code.match(OWN_GAP)[0]), [], 'a gap of its own')
  assert.equal(Object.hasOwn(SCHEDULE, 'wakeGapMs'), false, 'SCHEDULE.wakeGapMs: ' + json(SCHEDULE))
})
