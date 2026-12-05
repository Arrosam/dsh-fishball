// Item 4 and 6 system regressions through the manager tools and connector inventory.
import assert from 'node:assert/strict'
import { listPage, refused, refusedWith, row, sessionOf, setWorker, statusChange, worker } from './system/cases.mjs'
import { CODE, FIXTURE, INVENTORY, SESSION_STATE, STATUS, TARGET, TOOL } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-pick-binding')
const DATA = Object.freeze({ time: '2099-01-01T00:00:00Z', reason: 'Wait until the fixture is available',
  review: Object.freeze({ whatToReview: 'Current fixture output', howToVerify: 'Compare the report totals' }) })
const add = (tb, label) => tb.addOne(FIXTURE.title(label))
const claim = (id, sessionId) => ({ taskId: id, sessionId, target: TARGET.a.targetId })

row(world, 'TBPICK-BIND-DT', '0 / 1 / 2 claims', 'allow one attachment; identical retry is idempotent; rival claim refused until detach', async (tb) => {
  const left = await add(tb, 'binding owner')
  const right = await add(tb, 'rival claim')
  const sessionId = await worker(tb)
  const first = await tb.attach(left, sessionId, TARGET.a.targetId)
  const before = await tb.task(left)
  const retry = await tb.attach(left, sessionId, TARGET.a.targetId)
  assert.equal(retry.bindingId, first.bindingId, 'retry keeps the original binding identity')
  const afterRetry = await tb.task(left)
  assert.deepEqual([afterRetry.version, afterRetry.status, afterRetry.sessions], [before.version, before.status, before.sessions])
  const refused = await tb.tool(TOOL.attach, claim(right, sessionId))
  assert.deepEqual([refused?.ok, refused?.code], [false, 'SESSION_ALREADY_BOUND'], JSON.stringify(refused))
  assert.equal((await tb.task(right)).status, STATUS.todo, 'rival claim is atomic')
  assert.deepEqual((await tb.task(right)).sessions, [])
  await tb.ok(TOOL.detach, { taskId: left, bindingId: first.bindingId })
  const second = await tb.attach(right, sessionId, TARGET.a.targetId)
  assert.notEqual(second.bindingId, first.bindingId, 'historical attachment no longer occupies the session')
  assert.deepEqual((await tb.task(left)).sessions, [])
  assert.equal(sessionOf(await tb.task(right), sessionId)?.bindingId, second.bindingId)
})

for (const [label, status, extra] of [
  ['locked blocker', STATUS.blocked, { block: { reason: DATA.reason, hook: { kind: 'time', at: DATA.time } } }],
  ['owner review', STATUS.awaitingReview, { review: DATA.review }],
]) {
  row(world, 'TBPICK-RUN-ST', label, 'verified running returns an open task to In progress even with a prior ' + label, async (tb) => {
    const id = await add(tb, label)
    const sessionId = await worker(tb, { pendingInteraction: false })
    await tb.attach(id, sessionId, TARGET.a.targetId)
    await tb.ok(TOOL.update, { id, status, ...extra })
    const before = await tb.task(id)
    assert.equal(before.status, status)
    // Harness: the attach left the task in_progress with an idle session for a moment; a wake the board took then (the
    // gap having elapsed) settles before the mark, so the mark counts only what the running state and the stop cause.
    await tb.quiet()
    const mark = await tb.noticeMark()
    await setWorker(tb, sessionId, { running: true, pendingInteraction: false })
    const after = await tb.taskWhen(id, (task) => task.status === STATUS.inProgress && sessionOf(task, sessionId)?.state === SESSION_STATE.running)
    assert.ok(after.version > before.version)
    await tb.ownerTurn()
    assert.deepEqual((await tb.noticesOf(id, mark)).filter(({ wake }) => wake), [], 'already-running task is not an active nudge candidate')
  })
}

// ================================================================= R3 P1-3: a cached idle session is no proof of membership
// The review of 2026-12-06 (P1-3; C §2 "Session state", §3 Attach): what an earlier read saw is history; only a fresh read
// proves a session is managed here. Left out of a shorter list it is not managed; left out of a full page it is
// unverifiable (TARGET_UNAVAILABLE, field sessionId); it never stays "idle" on the strength of the old read.
/** Fishball's unbound managed session `s` was seen idle by a verified read: a session listed beside it was attached. */
async function seenIdle(tb, label) {
  const s = await worker(tb)
  const beside = await worker(tb)
  await tb.attach(await add(tb, label + ' beside'), beside, TARGET.a.targetId)
  const seen = (await tb.read()).unassigned.find((u) => u.sessionId === s)
  assert.equal(seen?.state, SESSION_STATE.idle, 'precondition: the session was seen idle: ' + JSON.stringify(seen))
  return { s, beside }
}
/** [label, sessions listed without the absent one, the refusal]: BVA at the page size. */
const OMITTED = Object.freeze([
  ['99 listed (a complete list)', INVENTORY.pageLimit - 1, CODE.notManaged],
  ['100 listed (a full page)', INVENTORY.pageLimit, CODE.targetUnavailable],
])
for (const [label, count, code] of OMITTED) {
  row(world, 'R3-P1-3:', 'attach, ' + label, 'a session seen idle, then left out of ' + label + ': attach is refused ' + code + ' (field sessionId); no binding, the task stays todo, no revision', async (tb) => {
    const id = await add(tb, 'stale inventory attach')
    const { s, beside } = await seenIdle(tb, 'stale inventory attach')
    const page = await listPage(tb, count, [beside])
    try {
      const revision = (await tb.read()).revision
      refusedWith(await tb.tool(TOOL.attach, claim(id, s)), code, 'sessionId')
      const task = await tb.task(id)
      assert.deepEqual([task.status, task.sessions, (await tb.read()).revision], [STATUS.todo, [], revision], JSON.stringify(task))
    } finally { await page.restore() }
  })
}
row(world, 'R3-P1-3:', 'review, 100 listed (a full page)', 'an attached idle session left out of a full page reads unknown after a fresh read, so filing the review is refused SESSION_STATE_UNKNOWN; nothing changes', async (tb) => {
  const id = await add(tb, 'stale inventory review')
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  const page = await listPage(tb, INVENTORY.pageLimit)
  try {
    // A verified attach of a session on that page: a fresh read has seen it.
    await tb.attach(await add(tb, 'stale inventory fresh read'), page.ids[0], TARGET.a.targetId)
    const [before, revision] = [await tb.task(id), (await tb.read()).revision]
    assert.equal(sessionOf(before, s)?.state, SESSION_STATE.unknown, 'not verified idle by the old read: ' + JSON.stringify(before.sessions))
    refused(await tb.tool(TOOL.update, statusChange(id, STATUS.awaitingReview)), CODE.stateUnknown, { taskId: id, from: STATUS.inProgress, to: STATUS.awaitingReview })
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, (await tb.read()).revision], [STATUS.inProgress, before.version, revision], JSON.stringify(after))
  } finally { await page.restore() }
})
