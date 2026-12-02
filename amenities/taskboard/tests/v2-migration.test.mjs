// Acceptance row for docs/design/taskboard-v2.md §7. Seed the documented v1 storage format
// while stopped; observe the cutover and its restart through the installed package's public routes.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { APPROVE, BLOCKED_REASON, DSH, FAKE_CORE, FIXTURE, ROUTE, STATUS, STORE, TARGET, WAIT } from './system/constants.mjs'
import { sessionOps } from './system/owner.mjs'
import { Taskboard, connected, json, worldOptions } from './system/world.mjs'

const V2 = Object.freeze({ domain: 'fishball_task_scopes_v2', schema: 1, feedbackHook: 'userFeedback' })
const V1 = Object.freeze({
  version: 1, taskVersion: 4, zero: 0,
  working: FIXTURE.oldId(1), review: FIXTURE.oldId(2), blocked: FIXTURE.oldId(3),
  bindingIds: Object.freeze(['b_00000000-0000-4000-8000-000000000001', 'b_00000000-0000-4000-8000-000000000002']),
  outboxId: 'fbtest-v1-routine-reservation', oldNotice: 'legacy routine wake must not replay',
  requestSummary: 'No result summary was recorded.',
})
const target = { targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch }
const shared = { sessionId: FIXTURE.remoteSession(), title: FIXTURE.remoteTitle, running: false }
const legacyTask = (id, status, title, extra = {}) => ({
  id, status, title, parentId: null, note: '', progress: FIXTURE.oldProgress, version: V1.taskVersion,
  createdAt: FIXTURE.stamp, updatedAt: FIXTURE.stamp, ...extra,
})
const legacyBoard = {
  revision: FIXTURE.oldRevision,
  tasks: [
    legacyTask(V1.working, STATUS.inProgress, 'Previously shared work'),
    legacyTask(V1.review, STATUS.awaitingReview, 'Review the old output', { parentId: V1.working }),
    legacyTask(V1.blocked, STATUS.blocked, 'Expired routine', { blockedReason: BLOCKED_REASON.routineExpired }),
  ],
  memos: [{ id: FIXTURE.oldMemoId, text: FIXTURE.oldMemo, createdAt: FIXTURE.stamp, updatedAt: FIXTURE.stamp }],
  bindings: [V1.working, V1.review].map((taskId, index) => ({
    bindingId: V1.bindingIds[index], taskId, ...target, sessionId: shared.sessionId, title: shared.title,
    attachedAt: FIXTURE.stamp, endedAt: null, endReason: null,
  })),
  routines: {}, wakes: {}, activity: {}, receipts: [], stops: null, heldStop: null,
  paused: { reason: 'owner-stop', at: FIXTURE.stamp }, updater: { model: null }, timeZone: null,
  imported: null, cutover: null, cutoverBlocked: null,
  outbox: [{ noticeId: V1.outboxId, taskIds: [V1.working], text: V1.oldNotice, wake: true }],
}
const legacyText = JSON.stringify({ unit: { name: STORE.domain, version: V1.version }, global: legacyBoard, tables: {} }) + '\n'
const savedUnit = (tb, domain) => tb.call('storageUnit', { domain })
const task = (board, id) => board.tasks.find((t) => t.id === id)

async function startSubject(boot, { manager }) {
  const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: manager } })))
  tb.manager = manager
  // Populate inventory before advertising the target, so disappearance cannot be inferred from an empty fake listing.
  await tb.sessions(TARGET.a, [shared])
  await tb.call('coreStart', { sessionId: manager })
  await tb.call('coreTargets', { targets: [connected(TARGET.a)] })
  try { return { tb, board: await tb.board() } } catch (error) { error.message += '\nrow log: ' + json(await tb.rowProblems()); throw error }
}

const migrate = scenario('tb-v2-cutover', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ core: false, packages: [] })))
    f.manager = await tb.session()
  },
  async (boot, f) => {
    const dir = path.join(f.home, DSH.storagesDir)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, STORE.domain + DSH.json), legacyText)
    const { tb, board } = await startSubject(boot, f)
    f.first = board
    const review = task(f.first, V1.review)
    if (review?.review?.id) {
      f.approve = await tb.post(APPROVE.route, { taskId: review.id, reviewId: review.review.id, expectedVersion: review.version })
    }
    f.v1After = await savedUnit(tb, STORE.domain)
    f.v2After = await savedUnit(tb, V2.domain)
    f.added = await tb.addOne(FIXTURE.title('a write made after cutover'))
    await tb.quiet()
    f.sessionOps = await sessionOps(tb, V1.zero)
    f.notices = await tb.notices()
  },
  async (boot, f) => {
    const { tb, board } = await startSubject(boot, f)
    f.restarted = board
    f.v1Restarted = await savedUnit(tb, STORE.domain)
  },
], {})

test('TBV2-05: migrate unstamped v1 once, closing every conflicting claim without touching the worker', { timeout: WAIT.testMs }, async () => {
  const f = await migrate()
  assert.ifError(f.error)
  assert.ok(f.v2After, 'one durable v2 board exists before serving the owner route')
  assert.deepEqual(JSON.parse(f.v2After).unit, { name: V2.domain, version: V2.schema })
  assert.equal(f.v1After, legacyText, 'no changes to the source value')
  assert.equal(f.v1Restarted, legacyText)
  assert.ok(f.first.paused, 'owner Stop remains latched')
  assert.deepEqual(f.first.tasks.map(({ id, title, progress, parentId }) => ({ id, title, progress, parentId })),
    legacyBoard.tasks.map(({ id, title, progress, parentId }) => ({ id, title, progress, parentId })))
  assert.deepEqual(f.first.memos.map((memo) => memo.text), [FIXTURE.oldMemo])
  assert.equal(task(f.first, V1.working).status, STATUS.todo)
  assert.ok(f.first.tasks.every((t) => t.sessions.length === V1.zero), 'neither claimant keeps the shared root')
  assert.ok(f.first.unassigned.some((s) => s.sessionId === shared.sessionId), 'the root remains managed but unassigned')
  const conflict = f.first.migrationConflicts.find((c) => c.sessionId === shared.sessionId)
  assert.ok(conflict, 'the ambiguous claim is owner-visible')
  assert.deepEqual({ targetId: conflict.targetId, endpointEpoch: conflict.endpointEpoch }, target)
  assert.deepEqual(new Set(conflict.taskIds), new Set([V1.working, V1.review]))

  const blocked = task(f.first, V1.blocked)
  assert.equal(blocked.status, STATUS.blocked)
  assert.equal(blocked.block?.hook.kind, V2.feedbackHook)
  assert.ok(blocked.block.reason.trim())
  const review = task(f.first, V1.review)
  assert.equal(review.status, STATUS.awaitingReview)
  assert.equal(review.review?.resultSummary, V1.requestSummary)
  assert.equal(f.approve?.status, ROUTE.status.conflict, 'a legacy review without evidence requires resubmission before Approve')
  assert.deepEqual(f.sessionOps, [], 'cutover did not stop or release the root')
  assert.ok(!f.notices.some((n) => n.text.includes(V1.oldNotice)), 'old recurrence delivery is inert')

  assert.ok(task(f.restarted, f.added), 'restart did not replace the v2 board with a fresh v1 import')
  assert.deepEqual(f.restarted.migrationConflicts, f.first.migrationConflicts)
  assert.equal(task(f.restarted, V1.review).review?.id, review.review.id, 'restart does not mint replacement cards')
})
