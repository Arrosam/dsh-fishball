// Block hooks through the manager tools and the public Core waiting-provider seam. An unlocked block resolves in place;
// PW R1 b (the owner, 2026-12-05): it then wakes Fishball on its own, by the next completed stop at the latest, with the
// blocked entry (wake-delivery.test.mjs TBW-V3-02, TBW-ST-01).
import assert from 'node:assert/strict'
import { inProgressUnattached, row } from './system/cases.mjs'
import { FIXTURE, STATUS, TOOL, WAKE_TEXT } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-pick-hooks')
const DATA = Object.freeze({
  reason: 'Which data source should the fixture use?', replacement: 'Which source should replace the retired one?',
  answer: 'Use the second fixture source', future: '2099-01-01T00:00:00Z',
  oldInstant: '2000-01-01T00:00:00Z', missingTask: 't_fbtest_unknown',
  requestMs: 2_500, question: Object.freeze({ source: 'fishball-taskboard:feedback' }),
  prompt: Object.freeze({ question: 'Choose fixture sources', header: 'Source selection', multi_select: true,
    options: [{ label: 'Archive', description: 'Read historical records' }, { label: 'Current', description: 'Read recent records' }] }),
})
const K = Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' })
const feedback = Object.freeze({ kind: K.feedback, question: DATA.prompt })
const timed = Object.freeze({ kind: K.time, at: DATA.future })
const change = (tb, id, reason, hook) => tb.tool(TOOL.update, { id, status: STATUS.blocked, block: { reason, hook } })
const questions = (tb) => tb.call('coreWaitingQuestions', DATA.question)
const reply = Object.freeze({ selected: ['Current'], custom: DATA.answer })
const answer = (tb, card, response = reply) => tb.call('coreWaitingAnswer', { ...DATA.question, cardId: card.cardId, questionId: card.question.id, ...response })
const unlocked = (task) => task.status === STATUS.blocked && task.block?.unlockedAt
const wakes = async (tb, id, mark) => (await tb.noticesOf(id, mark)).filter(({ wake }) => wake === true)
/** PW R1 b: after the next completed stop, the newest wake naming the unlocked task carries the blocked entry. */
async function assertUnlockedWake(tb, id, mark) {
  await tb.ownerTurn()
  const last = (await wakes(tb, id, mark)).at(-1)
  assert.ok(String(last?.text).includes(WAKE_TEXT.blocked), 'the unlocked block wakes with its own entry: ' + last?.text)
}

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
    ['feedback lacks a question', { reason: DATA.reason, hook: { kind: K.feedback } }],
    ['feedback question blank', { reason: DATA.reason, hook: { kind: K.feedback, question: { question: ' ' } } }],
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

row(world, 'TBPICK-BLOCK-ST', 'timer', '(updated, PW R1 b) a future time hook unlocks in place at its deadline (not before) and the unlocked block then wakes Fishball with the blocked entry by the next stop', async (tb) => {
  const id = await inProgressUnattached(tb, 'time hook')
  await tb.quiet()
  await tb.wakeGap() // the owner turn below must not wait past the deadline
  const at = Date.now() + DATA.requestMs
  const accepted = await change(tb, id, DATA.reason, { kind: K.time, at })
  assert.equal(accepted?.ok, true, JSON.stringify(accepted))
  const before = await tb.task(id)
  assert.equal(before.status, STATUS.blocked, 'the deadline is not treated as already satisfied')
  const mark = await tb.noticeMark()
  await tb.ownerTurn() // supply an unspent cycle before the future deadline
  const after = await tb.taskWhen(id, unlocked, 'deadline unlocks without changing status')
  assert.ok(after.block.unlockedAt >= at, 'no premature unlock')
  assert.deepEqual([after.block.id, after.block.reason, after.block.resolution.kind], [before.block.id, DATA.reason, K.time])
  assert.ok(after.version > before.version)
  await tb.quiet()
  await assertUnlockedWake(tb, id, mark)
})

row(world, 'TBPICK-FEEDBACK-ST', 'replace → answer → replay', '(updated, PW R1 b) creates one question per current block; only the matching admitted reply unlocks (a stale one wakes nothing); a replay changes nothing; the unlocked block then wakes with the blocked entry by the next stop', async (tb) => {
  const id = await inProgressUnattached(tb, 'feedback block')
  const make = async (reason) => {
    const blocked = await change(tb, id, reason, feedback)
    assert.equal(blocked?.ok, true, JSON.stringify(blocked))
    const cards = await questions(tb)
    assert.equal(cards.length, 1, 'one open task question')
    const { question, header, multi_select, options } = cards[0].question
    assert.deepEqual({ question, header, multi_select, options }, DATA.prompt, 'the full prompt is projected, not substituted with the reason')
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
  // Core does request validation; this fake seam sees replies only after admission.
  assert.deepEqual(await tb.task(id), before, 'a stale admitted reply does not settle the current block')
  assert.deepEqual(await wakes(tb, id, mark), [])
  await answer(tb, current)
  const after = await tb.taskWhen(id, unlocked, 'current reply unlocks but remains blocked')
  assert.deepEqual(after.block.resolution.answer, reply)
  assert.deepEqual(await questions(tb), [], 'the answered question leaves the feed')
  await tb.quiet()
  assert.equal(after.block.resolution.kind, K.feedback, 'store the accepted answer for the Core question reply handoff')
  const replay = await tb.noticeMark()
  await answer(tb, current, { ...reply, custom: 'Unexpected replay payload' })
  await tb.quiet()
  assert.deepEqual(await wakes(tb, id, replay), [], 'answer replay does not trigger another immediate wake')
  assert.deepEqual((await tb.task(id)).block.resolution, after.block.resolution, 'replayed reply cannot overwrite the answer')
  await assertUnlockedWake(tb, id, mark)
})
