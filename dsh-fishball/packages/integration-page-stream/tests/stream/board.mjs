/**
 * fishball-taskboard on the carrier (PS-TB, the coverage gap of DESIGN §34): its one board topic while
 * bound, the board frame `{managerSessionId, board}` against GET /api/fishball-taskboard/board, a
 * committed change, and the topic's dependence on the binding.
 *
 * PS-TB is meaningful only if it fails where the condition is absent. `--against` cannot show that here
 * (it swaps only the package under test, this integration package), so a controlled world stands in:
 * the taskboard's row switched off through DSH's plugin manager (then on again) must carry no taskboard
 * topic while core's topics stay. A home without the taskboard no longer exists: fishball-core bundles it
 * and inserts its row (850350ec), so the former "not installed" row of PS-TB-DT-01 is withdrawn.
 */
import assert from 'node:assert/strict'
import { LANG, TASKBOARD, TOPIC, TOPICS } from '../constants.mjs'
import { NAMES } from '../support/names.mjs'
import { readBoard } from '../support/world.mjs'
import { atOpen, framesOf, hasTopics, quiet, show, topicsOf, withWire } from '../support/wire.mjs'
import { StreamArea } from './area.mjs'

/** A board view without its read-time clock (TASKBOARD.clock), so a frame and a GET of one revision compare equal. */
const timeless = (board) => { const { [TASKBOARD.clock]: _clock, ...rest } = board ?? {}; return rest }
const expected = (manager, board) => ({ managerSessionId: manager, board: timeless(board) })
const comparable = (frame) => ({ ...frame, board: timeless(frame?.board) })

export class BoardArea extends StreamArea {
  constructor() { super('board') }

  async collect(h, f, base) {
    await withWire(h, LANG.en, async (wire) => {
      await wire.wait((m) => hasTopics(m, TOPICS.builtIn))
      await quiet()
      f.atOpen = [...wire.messages]
      f.board = await readBoard(h)
      // The owner's board is read-only since e3c8ceaa: Fishball adds the task with its own tool. Counted
      // from just before the call; the quiet window after the first new frame lets any later one land.
      const before = framesOf(wire.messages, TOPIC.taskboard).length
      f.boardSave = await h.call('managerTool', { sessionId: base.manager, name: TASKBOARD.addTool, args: TASKBOARD.addArgs(TASKBOARD.title) })
      await wire.wait((m) => framesOf(m, TOPIC.taskboard).length > before)
      await quiet()
      f.boardAfter = await readBoard(h)
      f.boardFrames = framesOf(wire.messages, TOPIC.taskboard).slice(before)
    })
    await h.call('setRowEnabled', { id: NAMES.taskboardRow, enabled: false })
    f.offRows = await h.call('rows', { ids: [NAMES.taskboardRow] })
    f.whenOff = await atOpen(h, TOPICS.base)
    await h.call('setRowEnabled', { id: NAMES.taskboardRow, enabled: true })
    f.whenOn = await atOpen(h, TOPICS.builtIn)
  }

  /** The taskboard's row back on even when the off → on step failed, so the page area keeps its Task board. */
  async reset(h) {
    await h.call('setRowEnabled', { id: NAMES.taskboardRow, enabled: true })
    await super.reset(h)
  }

  rows() {
    this.test('PS-TB-DT-01', 'bound', 'fishball-taskboard bound: the carrier sends its board topic at open; the board frame equals GET /api/fishball-taskboard/board', async () => {
      const f = await this.read('atOpen', 'board')
      assert.ok(hasTopics(f.atOpen, [TOPIC.taskboard]), 'missing taskboard topic: ' + show(topicsOf(f.atOpen)))
      assert.deepEqual(comparable(framesOf(f.atOpen, TOPIC.taskboard)[0]), expected(f.manager, f.board))
    })
    this.test('PS-TB-ST-01', 'row off → on', "controlled world: fishball-taskboard's row off → a new carrier has only asks and strip; on again → the taskboard topic returns", async () => {
      const f = await this.read('whenOff', 'whenOn', 'offRows')
      assert.equal(f.offRows[0].disabled, true, 'precondition: the row is off ' + show(f.offRows))
      assert.deepEqual(topicsOf(f.whenOff.messages), TOPICS.base, 'row off')
      assert.deepEqual(topicsOf(f.whenOn.messages), TOPICS.builtIn, 'row back on')
    })
    this.test('PS-TB-ST-02', 'board change', `a committed board change (Fishball's ${TASKBOARD.addTool}) sends a new fishball-taskboard frame, each new one equal to the new GET body`, async () => {
      const f = await this.read('boardFrames', 'boardAfter', 'boardSave')
      assert.equal(f.boardSave.offered, true, show(f.boardSave))
      assert.equal(f.boardSave.value?.ok, true, show(f.boardSave))
      // The owner (2026-12-05): repeats of the new view are tolerated (fishball-taskboard re-emits an
      // unchanged view on every store write; its defect, fixed there); a stale or other view fails.
      assert.ok(f.boardFrames.length >= 1, 'no new board frame')
      for (const frame of f.boardFrames) assert.deepEqual(comparable(frame), expected(f.manager, f.boardAfter))
      assert.ok(f.boardAfter.tasks.some((t) => t.title === TASKBOARD.title), show(f.boardAfter))
    })
  }
}
