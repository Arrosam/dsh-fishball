// System rows of the contract changes of 2026-11-29 (commit 065e4eaf, the lead's message; C §2, §3, §5): an idle cycle
// spent once, the unaccepted reservation and re-attach after a reopen. See system/USE-CASES.md (TBR-*).
import assert from 'node:assert/strict'
import { FAKE_CORE, FIXTURE, STATUS, TARGET, TOOL, WAKE_TEXT } from './system/constants.mjs'
import { inProgressUnattached, inputs, row, sessionOf, worker } from './system/cases.mjs'
import { backToTodo } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-findings')
const isWake = (n) => n.wake === true && (String(n.text).includes(WAKE_TEXT.todo) || String(n.text).includes(WAKE_TEXT.inProgress))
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
// Updated, NTW (the user, 2026-12-02: a todo task never wakes): the woken task is in_progress with no attachment.
row(world, 'TBR-ST-04', 'reservation', '(updated, NTW: an in_progress task with no attachment) while core refuses a reserved wake, a manager stop does not debit a second one for that task; the retry keeps its dedupe key', async (tb) => {
  await tb.call('coreRefuse', { value: true })
  const id = await inProgressUnattached(tb, 'reserved')
  await tb.quiet()
  await tb.ownerTurn()
  const tried = await wakes(tb, id, 0)
  assert.ok(tried.length >= 1, 'a reserved wake was attempted')
  assert.equal(new Set(tried.map((n) => n.dedupeKey)).size, 1, 'one reservation, retried with its key: ' + json(tried.map((n) => n.dedupeKey)))
  await tb.call('coreRefuse', { value: false })
})
// Updated, ST31: closing detaches every session (C §3.1 Reopen: "status todo with no session attached"). The session's
// release is refused (outcome stopped) so it stays managed; re-attaching it is a new attachment (the old pair is not
// active: C §3 "an already-active pair is a no-op"), and it starts the task again.
row(world, 'TBR-ST-05', 're-attach', '(updated, ST31) done (the session stopped, its release refused) → the owner\'s Reopen (todo, no binding) → re-attaching the same session moves it to in_progress with a new binding, one active attachment', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('reattach'))
  const s = await worker(tb)
  const first = await tb.attach(id, s, TARGET.a.targetId)
  await tb.call('coreSessionOps', { sessionId: s, answers: { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse } })
  await backToTodo(tb, id)
  assert.deepEqual((await tb.task(id)).sessions, [], 'the reopened task has no binding')
  const again = await tb.attach(id, s, TARGET.a.targetId)
  assert.deepEqual([again.from, again.to], [STATUS.todo, STATUS.inProgress], json(again))
  assert.notEqual(again.bindingId, first.bindingId, 'a new attachment')
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.sessions.filter((x) => x.sessionId === s).length], [STATUS.inProgress, 1])
})
