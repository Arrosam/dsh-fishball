/**
 * MAIN-BOARD rows: core's status snapshot and the page stream's `strip` frame say with `mainIcon` whether a null means "no
 * drawing" (`mainIconBoard`; contracts README "Main identity"):
 * - `awaited`, mainIcon null: from core's start, and from a board's detach (null after a drawing or a versioned clear), until the
 *   board's next word, FIRST_WORD_MS at most;
 * - `spoken`: the board has handed over what it has: a drawing, a versioned clear or null, also when it speaks late;
 * - `absent`: no board spoke within FIRST_WORD_MS.
 *
 * Read twice: the frames of the owner's real page stream in order, and the status service's emissions with their times. A row
 * lists every state from the first frame on; one that ends before the wait does is watched beyond the wait's end.
 *
 * Techniques: ST (start → word | time; spoken → detached → word | time → …), EP (the word: drawing / clear / null), BVA (within
 * the wait / after it). System level: a real Fishball DSH, core started anew in it (world.mjs `coreOff`, `coreOn`); the board is
 * `mainIcon.set` from the case, or the stand-in row (./fixtures/board-row.mjs) that attaches by itself.
 */
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { caseTest } from 'fishball-test-helpers/cases'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { CLEAR, FIRST_WORD_MS, HARNESS, ICON, MAIN_ICON } from './constants.mjs'
import { iconWorld, quiet } from './world.mjs'

const T = { timeout: HARNESS.boot + HARNESS.connectMs * 2 }
const { awaited, spoken, absent } = MAIN_ICON.board
/** A state as [board, icon]. */
const AWAITED = Object.freeze([awaited, null])
const ABSENT = Object.freeze([absent, null])
const said = (icon) => [spoken, icon]
const words = (states) => states.map(([board, icon]) => board + ' ' + (icon === null ? 'null' : icon.drawnIcon ? 'drawing ' + icon.iconRevision : 'clear ' + icon.iconRevision)).join(' → ')
/** Without repeats: a frame or emission may also tell of something else (a target, the set check). */
const changes = (states) => states.filter((state, at) => at === 0 || !isDeepStrictEqual(state, states[at - 1]))

let shared
const plain = () => (shared ??= iconWorld())

/**
 * Core started anew in `w` with its page stream open: `frames()` and `told()` are the states since then; `deadline` is the
 * end of the running wait. Closed with the case `t`.
 */
async function begun(t, w) {
  await w.coreOff()
  await w.coreOn()
  await w.watch()
  const deadline = await w.providedAt() + FIRST_WORD_MS
  const page = await JsonSseProbe.world(w.h, SEAM_PAGE_STREAM.route)
  t.after(() => page.close())
  const { topic, frame } = SEAM_PAGE_STREAM.field
  const frames = () => changes(page.messages.filter((m) => m[topic] === SEAM_PAGE_STREAM.topic.strip).map((m) => [m[frame][MAIN_ICON.boardMember], m[frame][MAIN_ICON.member]]))
  const start = { w, page, frames, deadline }
  await seen(start, [AWAITED], 'the first frame')
  assert.ok(Date.now() < deadline, 'harness: the wait was over before the case could look')
  return start
}
/** The page has been told exactly `states` since the start, in this order, and the snapshot is the last of them. */
async function seen({ w, page, frames }, states, why) {
  await page.wait(() => frames().length >= states.length, FIRST_WORD_MS + HARNESS.lateMs)
  assert.deepEqual(frames(), states, why + ': ' + words(frames()))
  const snapshot = await w.snapshot()
  assert.deepEqual([snapshot[MAIN_ICON.boardMember], snapshot[MAIN_ICON.member]], states.at(-1), why + ': the snapshot')
}
/** The status service told `absent` at `deadline` (a row reaches it once). */
async function absentAt({ w }, deadline) {
  const late = (await w.told()).find(({ board }) => board === absent).at - deadline
  assert.ok(late >= 0 && late < HARNESS.lateMs, 'absent ' + late + ' ms from the wait\'s end')
}

/** [row, the steps after the first frame]; a step: a word of the board, or `wait` (nothing said until the wait is over). */
const wait = Symbol('wait')
const redrawn = (icon, iconRevision) => ({ ...icon, iconRevision })
const STEPS = Object.freeze([
  ['a drawing', [[ICON.a, said(ICON.a)]]],
  ['a versioned clear', [[CLEAR.value, said(CLEAR.value)]]],
  ['null', [[null, said(null)]]],
  ['no board, then a late drawing', [[wait, ABSENT], [ICON.a, said(ICON.a)]]],
  ['no board, then a late clear', [[wait, ABSENT], [CLEAR.value, said(CLEAR.value)]]],
  ['no board, then a late null', [[wait, ABSENT], [null, said(null)]]],
  ['drawn anew, then cleared', [[ICON.a, said(ICON.a)], [ICON.b, said(ICON.b)], [CLEAR.value, said(CLEAR.value)]]],
  ['detached, no board again', [[ICON.a, said(ICON.a)], [null, AWAITED], [wait, ABSENT]]],
  ['detached after a clear, no board again', [[CLEAR.value, said(CLEAR.value)], [null, AWAITED], [wait, ABSENT]]],
  ['detached, the same drawing again', [[ICON.a, said(ICON.a)], [null, AWAITED], [ICON.a, said(ICON.a)]]],
  ['detached, another drawing', [[ICON.a, said(ICON.a)], [null, AWAITED], [redrawn(ICON.c, 6), said(redrawn(ICON.c, 6))]]],
  ['detached, a clear', [[ICON.a, said(ICON.a)], [null, AWAITED], [CLEAR.value, said(CLEAR.value)]]],
  ['detached, a board only after the wait', [[ICON.a, said(ICON.a)], [null, AWAITED], [wait, ABSENT], [ICON.a, said(ICON.a)]]],
  ['detached twice', [[ICON.a, said(ICON.a)], [null, AWAITED], [ICON.a, said(ICON.a)], [null, AWAITED], [wait, ABSENT]]],
])

export function registerBoardWordCases() {
  for (const [row, steps] of STEPS) {
    const path = [AWAITED, ...steps.map(([, state]) => state)]
    caseTest('MAIN-BOARD-ST-01', row, 'the page and the snapshot are told: ' + words(path) + '; absent comes ' + FIRST_WORD_MS + ' ms after the start or the last detach, and never after a word', T, async (t) => {
      const start = await begun(t, await plain())
      let { deadline } = start
      for (const [at, [word, state]] of steps.entries()) {
        if (word !== wait) {
          if (state === AWAITED) deadline = Date.now() + FIRST_WORD_MS
          await start.w.set(word)
        }
        await seen(start, path.slice(0, at + 2), 'step ' + (at + 1))
        if (word === wait) await absentAt(start, deadline)
      }
      // A word ends the wait: its end tells nothing.
      await quiet(Math.max(0, deadline - Date.now()) + HARNESS.lateMs)
      await seen(start, path, 'after the wait\'s end')
      assert.deepEqual(changes([AWAITED, ...(await start.w.told()).map(({ board, icon }) => [board, icon])]), path, 'the status emissions')
    })
  }

  for (const [row, boardAfterMs, path] of [
    ['within the wait', FIRST_WORD_MS - 2 * HARNESS.lateMs, [AWAITED, said(ICON.a)]],
    ['after the wait', FIRST_WORD_MS + HARNESS.lateMs, [AWAITED, ABSENT, said(ICON.a)]],
  ]) {
    caseTest('MAIN-BOARD-BVA-01', row, 'a board row that attaches with core and hands its drawing over ' + boardAfterMs + ' ms later: ' + words(path), T, async (t) => {
      const start = await begun(t, await iconWorld({ board: ICON.a, boardAfterMs }))
      await seen(start, path, 'the board\'s drawing')
      if (path.includes(ABSENT)) await absentAt(start, start.deadline)
      await quiet(Math.max(0, start.deadline - Date.now()) + HARNESS.lateMs)
      await seen(start, path, 'after the wait\'s end')
    })
  }
}
