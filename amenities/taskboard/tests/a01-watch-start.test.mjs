/**
 * A01 legacy watching-card creation is superseded by the approved Watch redesign (2026-12-20): a new watching
 * task is a scheduled schema:2 Watch created through taskboard_add with a complete watch, gets no task Session,
 * brief or procedure, and starts a Host schedule; a legacy schema-less arm is refused and only existing legacy
 * cards keep the old armed engine. These rows pin that removal at the manager tool boundary without replacing the
 * scheduled-Watch coverage in tests/watch-slice-a and tests/watch-integration.test.mjs.
 */
import assert from 'node:assert/strict'
import { row } from './system/cases.mjs'
import { CODE, FIXTURE, KIND, STATUS, TOOL } from './system/constants.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { WORK_BRIEF } from './work-brief.mjs'

const world = sharedWorld('tb-a01-scheduled-watch')
const legacyItem = (label) => ({ ...WORK_BRIEF, title: FIXTURE.title('legacy ' + label), kind: KIND.watching, status: STATUS.watching })
const legacyArm = (label) => ({ ...legacyItem(label), watch: { id: 'wa_legacy', hookId: 'wh_legacy', title: 'Legacy timer', kind: 'timer', state: 'armed' } })
const snapshot = async (tb) => {
  const board = await tb.read()
  return { revision: board.revision, tasks: board.tasks.map((task) => [task.id, task.version, task.kind, task.status]), hooks: board.watchHooks.map((hook) => hook.id), children: (await tb.call('fakeWatchCalls')).length }
}

row(world, 'A01-LEGACY-REFUSED', 'legacy watching add refused', 'taskboard_add refuses a watching item without a complete schema:2 watch and one carrying a legacy arm (invalid-input on tasks[0].watch); nothing is written, no task Session or brief is created and no subagent starts', async (tb) => {
  for (const [label, task] of [['missing watch', legacyItem('missing')], ['legacy arm', legacyArm('arm')]]) {
    const before = await snapshot(tb)
    const out = await tb.tool(TOOL.add, { tasks: [task] })
    assert.equal(out?.ok, false, label + ': ' + json(out))
    assert.equal(out.code, CODE.invalidInput, label + ': ' + json(out))
    if (label === 'missing watch') assert.equal(out.field, 'tasks[0].watch', label + ': ' + json(out))
    else assert.ok(String(out.field).startsWith('tasks[0].watch'), label + ': ' + json(out))
    assert.ok(String(out.hint ?? out.details?.hint ?? '').length > 0, label + ': actionable hint')
    assert.deepEqual(await snapshot(tb), before, label + ': nothing written, no session, no subagent')
  }
})

row(world, 'A01-LEGACY-WHOLE', 'legacy item refuses batch', 'a mixed batch with a valid work item and a legacy watching item is refused whole (invalid-input tasks[1].watch): no card, hook or task Session is created', async (tb) => {
  const before = await snapshot(tb)
  const out = await tb.tool(TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title('work ok'), status: STATUS.inProgress }, legacyItem('mixed')] })
  assert.equal(out?.ok, false, json(out))
  assert.deepEqual([out.code, out.field], [CODE.invalidInput, 'tasks[1].watch'], json(out))
  assert.deepEqual(await snapshot(tb), before, 'whole batch refused, nothing written or started')
})

row(world, 'A01-LEGACY-READ', 'legacy card keeps old engine read model', 'an existing legacy watching card seeded from an older board reads as model legacy with its unarmed state, while no new legacy card can be authored through the tool', async (tb) => {
  const id = await tb.seedLegacyWatching({ ...WORK_BRIEF, title: FIXTURE.title('legacy existing'), note: 'fbtest reaction' })
  const card = await tb.task(id)
  assert.deepEqual([card.kind, card.status, card.watch.model, card.watch.legacy.state, card.note], [KIND.watching, STATUS.watching, 'legacy', 'none', 'fbtest reaction'], json(card))
})
