// System rows of the contract changes of 2026-11-29 (commit 065e4eaf, the lead's message; C §5): an idle cycle spent
// once and the unaccepted reservation. See system/USE-CASES.md (TBR-*).
import assert from 'node:assert/strict'
import { FAKE_CORE, FIXTURE, STATUS, TARGET, TOOL, WAKE_ENTRY } from './system/constants.mjs'
import { inProgressUnattached, inputs, row, sessionOf, worker } from './system/cases.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-findings')
const isWake = (n) => n.wake === true && WAKE_ENTRY.has(n.text, STATUS.inProgress)
const wakes = async (tb, id, from) => (await tb.noticesOf(id, from)).filter(isWake)
let sequence = 0
const finish = (tb, sessionId) => tb.call('coreTurnFinished', { target: TARGET.a, sessionId, outcome: FAKE_CORE.outcome.completed, text: FIXTURE.reportText('edge'), eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: ++sequence })
const EDGES = Object.freeze([
  ['an attached session\'s return', async (tb, id, s) => { await finish(tb, s) }],
  ['a closed binding', async (tb, id, s) => { await tb.ok(TOOL.detach, { taskId: id, bindingId: sessionOf(await tb.task(id), s).bindingId }) }],
])

row(world, 'TBR-ST-03', 'idle cycle', EDGES.map(([label]) => label).join(' or ') + ' cannot spend an idle cycle twice, but the next stop includes the eligible task', async (tb) => {
  const tasks = []
  for (const [label, act] of EDGES) {
    const id = await tb.addOne(FIXTURE.title('edge'))
    const s = await worker(tb)
    await tb.attach(id, s, TARGET.a.targetId)
    tasks.push([label, act, id, s])
  }
  await tb.quiet()
  const mark = await tb.noticeMark()
  for (const [, act, id, s] of tasks) await act(tb, id, s)
  await tb.quiet()
  await inputs(tasks, async (label, act, id) => assert.deepEqual(await wakes(tb, id, mark), [], 'the current idle cycle is already spent'))
  await tb.ownerTurn()
  await inputs(tasks, async (label, act, id) => assert.equal((await wakes(tb, id, mark)).length, 1, 'eligible work joins the next stop'))
})
row(world, 'TBR-ST-04', 'independent retry', 'one refusal retries once with the original key without blocking another task', async (tb) => {
  const mark = await tb.noticeMark()
  await tb.call('coreRefuse', { value: true })
  const id = await inProgressUnattached(tb, 'retry')
  const [refused] = await tb.wakesUntil(id, mark, 1)
  assert.equal(refused.receipt, FAKE_CORE.refused)
  await tb.call('coreRefuse', { value: false })
  const other = await inProgressUnattached(tb, 'independent')
  const [ready] = await tb.wakesUntil(other, mark, 1)
  assert.equal(ready.receipt, FAKE_CORE.receipt.queued)
  assert.deepEqual(await tb.wakesOf(id, mark), [refused], 'other task publishes during backoff')
  await tb.wakesUntil(id, mark, 2)
  await tb.quiet()
  const tried = await tb.wakesOf(id, mark)
  assert.deepEqual(tried.map((n) => n.receipt), [FAKE_CORE.refused, FAKE_CORE.receipt.queued])
  assert.equal(new Set(tried.map((n) => n.dedupeKey)).size, 1, json(tried))
  const input = await tb.boardInput()
  for (const n of [ready, refused]) assert.equal(input.keys.filter((key) => key === n.dedupeKey).length, 1)
})