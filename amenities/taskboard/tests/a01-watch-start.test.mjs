/**
 * A new watching task is a watch with a prompt and an interval (docs/design/simple-watch): taskboard_add takes nothing of an
 * old watching card any more, neither one without a watch nor one with an old arm, nor a work brief beside the watch. Old cards
 * keep their trigger and read as before. These rows pin that at the manager tool boundary; the new watch itself is
 * tests/simple-watch's.
 */
import assert from 'node:assert/strict'
import { row } from './system/cases.mjs'
import { CODE, FIXTURE, KIND, STATUS, TOOL } from './system/constants.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { WORK_BRIEF } from './work-brief.mjs'

const world = sharedWorld('tb-a01-watch-start')
const legacyItem = (label) => ({ title: FIXTURE.title('legacy ' + label), kind: KIND.watching, status: STATUS.watching })
const PROMPT = Object.freeze({ prompt: 'fbtest look at the page', everyMinutes: 60 })
const legacyArm = (label) => ({ ...legacyItem(label), watch: { id: 'wa_legacy', hookId: 'wh_legacy', title: 'Legacy timer', kind: 'timer', state: 'armed' } })
const snapshot = async (tb) => {
  const board = await tb.read()
  return { revision: board.revision, tasks: board.tasks.map((task) => [task.id, task.version, task.kind, task.status]), hooks: board.watchHooks.map((hook) => hook.id) }
}

row(world, 'A01-LEGACY-REFUSED', 'legacy watching add refused', 'taskboard_add refuses a watching item without a watch (invalid-input tasks[0].watch), one carrying a legacy arm (tasks[0].watch…) and one with a work brief beside its watch (naming the field); nothing is written, no task Session or brief is created', async (tb) => {
  const brief = Object.entries(WORK_BRIEF).map(([field, text]) => [field, { ...legacyItem(field), watch: PROMPT, [field]: text }, new RegExp('^tasks\\[0\\]\\.' + field + '$')])
  for (const [label, task, field] of [['missing watch', legacyItem('missing'), /^tasks\[0\]\.watch$/], ['legacy arm', legacyArm('arm'), /^tasks\[0\]\.watch/], ...brief]) {
    const before = await snapshot(tb)
    const out = await tb.tool(TOOL.add, { tasks: [task] })
    assert.equal(out?.ok, false, label + ': ' + json(out))
    assert.equal(out.code, CODE.invalidInput, label + ': ' + json(out))
    assert.match(String(out.field), field, label + ': ' + json(out))
    assert.deepEqual(await snapshot(tb), before, label + ': nothing written, no session')
  }
})

row(world, 'A01-LEGACY-WHOLE', 'legacy item refuses batch', 'a mixed batch with a valid work item and a legacy watching item is refused whole (invalid-input tasks[1].watch): no card, hook or task Session is created', async (tb) => {
  const before = await snapshot(tb)
  const out = await tb.tool(TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title('work ok'), status: STATUS.inProgress }, legacyItem('mixed')] })
  assert.equal(out?.ok, false, json(out))
  assert.deepEqual([out.code, out.field], [CODE.invalidInput, 'tasks[1].watch'], json(out))
  assert.deepEqual(await snapshot(tb), before, 'whole batch refused, nothing written or started')
})

row(world, 'A01-LEGACY-READ', 'legacy card keeps old engine read model', 'an existing legacy watching card seeded from an older board reads as an old watch without a state, while no new legacy card can be authored through the tool', async (tb) => {
  const id = await tb.seedLegacyWatching({ ...WORK_BRIEF, title: FIXTURE.title('legacy existing'), note: 'fbtest reaction' })
  const card = await tb.task(id)
  assert.deepEqual([card.kind, card.status, card.watch, card.note], [KIND.watching, STATUS.watching, { model: 'old', state: null, title: null, kind: null }, 'fbtest reaction'], json(card))
})
