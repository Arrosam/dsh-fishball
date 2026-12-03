// Selective v2: taskboard tools, a booted legacy JSON fixture and the public Core waiting-provider seam.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { inProgressUnattached, row } from './system/cases.mjs'
import { DSH, FIXTURE, PLUGIN_ID, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { DESTINATION, MIGRATION, TASK, unitBytes } from './system/rollback-fixture.mjs'
import { sharedWorld, Taskboard, worldOptions } from './system/world.mjs'

const world = sharedWorld('tb-pick-hooks')
const DATA = Object.freeze({
  reason: 'Which data source should the fixture use?', replacement: 'Which source should replace the retired one?',
  answer: 'Use the second fixture source', future: '2099-01-01T00:00:00Z',
  oldInstant: '2000-01-01T00:00:00Z', missingTask: 't_fbtest_unknown',
  requestMs: 2_500, question: Object.freeze({ source: PLUGIN_ID }),
})
const K = Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' })
const feedback = Object.freeze({ kind: K.feedback })
const timed = Object.freeze({ kind: K.time, at: DATA.future })
const change = (tb, id, reason, hook) => tb.tool(TOOL.update, { id, status: STATUS.blocked, block: { reason, hook } })
const questions = (tb) => tb.call('coreWaitingQuestions', DATA.question)
const answer = (tb, card, custom = DATA.answer) => tb.call('coreWaitingAnswer', { ...DATA.question, cardId: card.cardId, questionId: card.question.id, custom })
const wakes = async (tb, id, mark) => (await tb.noticesOf(id, mark)).filter(({ wake }) => wake === true)

row(world, 'TBPICK-BLOCK-DT', 'nonblank × exactly one hook', 'bad reason, missing/unknown/multiple hook or malformed fields are atomic refusals; each single hook kind accepts', async (tb) => {
  const id = await inProgressUnattached(tb, 'block validation')
  const dep = await tb.addOne(FIXTURE.title('real dependency'))
  const before = await tb.task(id)
  const rejected = [
    ['missing payload', undefined],
    ...[undefined, '', ' \n\t'].map((reason) => ['blank reason', { reason, hook: timed }]),
    ['zero hooks', { reason: DATA.reason }],
    ['two hooks', { reason: DATA.reason, hook: [timed, { kind: K.dependency, taskId: dep }] }],
    ['mixed hook branches', { reason: DATA.reason, hook: { ...timed, taskId: dep } }],
    ['unknown hook', { reason: DATA.reason, hook: { kind: 'unsupported' } }],
    ['elapsed time', { reason: DATA.reason, hook: { kind: K.time, at: DATA.oldInstant } }],
    ['missing dependency', { reason: DATA.reason, hook: { kind: K.dependency, taskId: DATA.missingTask } }],
    ['self dependency', { reason: DATA.reason, hook: { kind: K.dependency, taskId: id } }],
  ]
  for (const [label, block] of rejected) {
    const result = await tb.tool(TOOL.update, { id, status: STATUS.blocked, block })
    assert.equal(result?.ok, false, label + ': ' + JSON.stringify(result))
    assert.deepEqual(await tb.task(id), before, label + ' has no partial write')
  }
  for (const hook of [timed, { kind: K.dependency, taskId: dep }, feedback]) {
    const result = await change(tb, id, ' R ', hook)
    assert.equal(result?.ok, true, JSON.stringify(result))
    const task = await tb.task(id)
    assert.equal(task.status, STATUS.blocked)
    assert.deepEqual([task.block.reason, task.block.hook.kind], ['R', hook.kind], 'one-character boundary and the single requested hook')
  }
})

row(world, 'TBPICK-BLOCK-ST', 'timer', 'a future one-shot time hook stays blocked before due, releases to Todo and cannot wake again', async (tb) => {
  const id = await inProgressUnattached(tb, 'time hook')
  await tb.quiet()
  const at = Date.now() + DATA.requestMs
  const accepted = await change(tb, id, DATA.reason, { kind: K.time, at })
  assert.equal(accepted?.ok, true, JSON.stringify(accepted))
  const before = await tb.task(id)
  assert.equal(before.status, STATUS.blocked, 'the deadline is not treated as already satisfied')
  const mark = await tb.noticeMark()
  await tb.ownerTurn() // supply an unspent cycle before the future deadline
  const after = await tb.taskWhen(id, (task) => task.status === STATUS.todo, 'deadline releases the task')
  assert.ok(Date.now() >= at, 'no premature release')
  assert.ok(after.version > before.version)
  await tb.quiet()
  assert.equal((await wakes(tb, id, mark)).length, 1)
  const delivered = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, id, delivered), [])
})

row(world, 'TBPICK-FEEDBACK-ST', 'replace → answer → replay', 'creates one question per current block, stale/blank replies do nothing, current answer unblocks and reaches coordinator once', async (tb) => {
  const id = await inProgressUnattached(tb, 'feedback block')
  const make = async (reason) => {
    const blocked = await change(tb, id, reason, feedback)
    assert.equal(blocked?.ok, true, JSON.stringify(blocked))
    const cards = await questions(tb)
    assert.equal(cards.length, 1, 'one open task question')
    assert.equal(cards[0].question.question, reason)
    assert.ok(cards[0].cardId && cards[0].question.id, 'stable card and question identity')
    return cards[0]
  }
  const stale = await make(DATA.reason)
  const current = await make(DATA.replacement)
  assert.notEqual(stale.cardId, current.cardId)
  const before = await tb.task(id)
  await tb.ownerTurn()
  const mark = await tb.noticeMark()
  await answer(tb, stale)
  await answer(tb, current, ' \t')
  assert.deepEqual(await tb.task(id), before, 'stale and blank replies do not settle a current block')
  assert.deepEqual(await wakes(tb, id, mark), [])
  await answer(tb, current)
  await tb.taskWhen(id, (task) => task.status === STATUS.todo, 'current reply returns task to Todo')
  assert.deepEqual(await questions(tb), [], 'the answered question leaves the feed')
  await tb.quiet()
  const admitted = await wakes(tb, id, mark)
  assert.equal(admitted.length, 1, 'one coordinator wake for the resolved block')
  // Core delivers the answer through its normal reply path; the board writer may also record it.
  const after = await tb.task(id)
  assert.ok(JSON.stringify([after.activity, admitted]).includes(DATA.answer), 'the answer is visible to the coordinator')
  const replay = await tb.noticeMark()
  await answer(tb, current)
  await tb.ownerTurn()
  assert.deepEqual(await wakes(tb, id, replay), [], 'answer replay does not wake or re-open the task')
})

test('TBPICK-BLOCK-EP: status-only legacy block remains readable without inventing an unblock', { timeout: WAIT.testMs }, async (t) => {
  const label = 'tb-pick-legacy-block'
  const home = newHome(label)
  const legacy = { ...TASK.stale, status: STATUS.blocked, note: DATA.reason }
  const dir = path.join(home, DSH.storagesDir)
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, MIGRATION.v1 + DSH.json), unitBytes(MIGRATION.v1, { ...DESTINATION, tasks: [legacy] }))
  let tb
  t.after(async () => { try { await tb?.w.stop() } finally { removeHome(home, label) } })
  tb = new Taskboard(await bootWorld(home, worldOptions()))
  await tb.startManager()
  const assertLegacy = async () => {
    const task = await tb.task(legacy.id)
    assert.deepEqual([task.id, task.status, task.note, task.version], [legacy.id, legacy.status, legacy.note, legacy.version])
    assert.ok(!task.block, 'no fabricated hook')
  }
  await assertLegacy()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertLegacy()
  assert.deepEqual(await wakes(tb, legacy.id, mark), [])
  assert.deepEqual(await questions(tb), [])
})
