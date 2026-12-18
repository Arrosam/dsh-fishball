// DESIGN §41.1 Q2: only the task note loses its cap. Exercise registered tools, not text validators.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { inputs, refusedWith, row } from './system/cases.mjs'
import { CODE, FAKE_CORE, FIXTURE, JUDGE, OWNER, PROCEDURE, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { finish, stepAct, stepsOf, taskWith, withoutWakes } from './system/procedures.mjs'
import { Taskboard, sharedWorld, worldOptions } from './system/world.mjs'
import { withBrief } from './work-brief.mjs'

const POINTS = Object.freeze({ original: 2_001, replacement: 10_000, title: 200, reason: JUDGE.redoNoteMax })
const NOTE = Object.freeze({ padded: '  first🐟\n  second\t ', trimmed: 'first🐟\n  second', blank: ' \t\n ' })
const STEP = 'prepare'
const world = sharedWorld('tb-note-limits')

function text(points, ending) {
  const value = OWNER.emoji.repeat(points - [...ending].length) + ending
  assert.equal([...value].length, points)
  return value
}

const original = text(POINTS.original, '\n甲')
const replacement = text(POINTS.replacement, '\n乙')
const roundTrip = scenario('tb-note-reload', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.id = await tb.addOne(FIXTURE.title('long note'), { note: original })
    assert.equal((await tb.task(f.id)).note, original)
    await tb.ok(TOOL.update, { id: f.id, note: replacement })
    assert.equal((await tb.task(f.id)).note, replacement)
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    assert.equal((await tb.task(f.id)).note, replacement)
  },
])
caseTest('T02-1', 'task note', '2,001 points ending 甲 survive add; replacement of 10,000 ending 乙 survives read and reload', { timeout: WAIT.testMs * 2 }, async () => {
  assert.ifError((await roundTrip()).error)
})

async function rejectAdd(tb, item) {
  const before = await tb.read()
  const tasks = [withBrief({ status: STATUS.inProgress, ...item })]
  refusedWith(await tb.tool(TOOL.add, { tasks }), CODE.invalidInput)
  const after = await tb.read()
  assert.equal(after.revision, before.revision)
  assert.deepEqual(after.tasks.map((t) => t.id), before.tasks.map((t) => t.id))
}

row(world, 'T02-2', 'title', '200 points ending in an emoji save intact; 201 create no extra task', async (tb) => {
  const title = text(POINTS.title, OWNER.emoji)
  const id = await tb.addOne(title)
  assert.equal((await tb.task(id)).title, title)
  await rejectAdd(tb, { title: text(POINTS.title + 1, OWNER.emoji) })
  assert.equal((await tb.task(id)).title, title)
})

row(world, 'T02-3', 'redo', '1,000 points reopen a done step; 1,001 leave the same eligible step and task note unchanged', async (tb) => {
  const id = await taskWith(tb, 'redo', [[STEP], ['verify']], { note: NOTE.trimmed })
  await finish(tb, id, STEP)
  const done = await tb.task(id)
  assert.equal(stepsOf(done)[STEP].status, PROCEDURE.status.done)
  const reason = text(POINTS.reason, '改')
  const redo = (note) => stepAct(tb, id, STEP, PROCEDURE.step.redo, { note })
  const accepted = await redo(reason)
  assert.equal(accepted.ok, true)
  const reopened = await tb.task(id)
  const step = stepsOf(reopened)[STEP]
  assert.deepEqual([step.status, step.run, step.note], [PROCEDURE.status.inProgress, 2, reason])
  assert.equal(reopened.note, NOTE.trimmed)

  // A current step can be redone again. A refusal must also preserve its nonempty prior reason.
  refusedWith(await redo(reason + OWNER.emoji), CODE.invalidInput, 'note')
  const unchanged = await tb.task(id)
  assert.equal(unchanged.version, reopened.version)
  assert.deepEqual(withoutWakes(unchanged.procedure), withoutWakes(reopened.procedure))
  assert.equal(unchanged.note, NOTE.trimmed)
})

row(world, 'T02-DT', 'task note', 'omitted on add means empty; omitted on edit preserves; both trim; empty or blank clears', async (tb) => {
  const empty = await tb.addOne(FIXTURE.title('omitted'))
  assert.equal((await tb.task(empty)).note, '')
  const id = await tb.addOne(FIXTURE.title('trim'), { note: NOTE.padded })
  assert.equal((await tb.task(id)).note, NOTE.trimmed)
  await inputs([
    ['omitted', { title: FIXTURE.title('renamed') }, NOTE.trimmed],
    ['empty', { note: '' }, ''],
    ['padded', { note: NOTE.padded }, NOTE.trimmed],
    ['blank', { note: NOTE.blank }, ''],
  ], async (_, edit, expected) => {
    await tb.ok(TOOL.update, { id, ...edit })
    assert.equal((await tb.task(id)).note, expected)
  })
})

row(world, 'T02-EP', 'task note', 'non-string JSON values neither create a task nor replace a note', async (tb) => {
  const title = FIXTURE.title('keep')
  const id = await tb.addOne(title, { note: NOTE.trimmed })
  const saved = await tb.task(id)
  await inputs([['null', null], ['number', 0], ['boolean', false], ['array', []], ['object', {}]], async (label, note) => {
    await rejectAdd(tb, { title: FIXTURE.title(label), note })
    refusedWith(await tb.tool(TOOL.update, { id, note }), CODE.invalidInput)
    const task = await tb.task(id)
    assert.deepEqual([task.version, task.note], [saved.version, NOTE.trimmed])
  })
})

row(world, 'T02-tools', 'task note', 'add and update descriptions advertise no task note limit or undefined value', async (tb) => {
  for (const [name, field] of [[TOOL.add, 'tasks'], [TOOL.update, 'note']]) {
    const scope = { sessionId: tb.manager, name }
    const description = await tb.call('toolDescription', scope)
    const parameter = (await tb.call('toolParameters', scope)).properties[field]
    if (process.env.FBTEST_T02_EVIDENCE) process.stdout.write(JSON.stringify({ name, description, parameter }) + '\n')
    assert.match(parameter.description, /note/i)
    assert.doesNotMatch(description + '\n' + parameter.description, /undefined|\b2[,_ ]?000\b|\bnote\s*[^,;.\n]*?\d+/i)
    assert.equal(parameter.maxLength, undefined)
  }
})
