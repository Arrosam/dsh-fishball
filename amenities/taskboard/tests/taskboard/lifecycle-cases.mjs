/**
 * Cases that need more than one boot of the same DSH home (fishball-test-helpers/dsh-world scenario,
 * run once per file and shared by its cases): the /goal takeover (SPEC 12), the native-goal import,
 * the legacy-board migration (SPEC 14), persistence across a restart, and manual mode when a gate is
 * unmet (SPEC 13). The steps only collect facts; each case asserts its own.
 *
 * An upgrade meets the old board at the new row's first start, so each legacy home first boots
 * without this package (only to make sessions with durable logs), is seeded, and then boots with it.
 * The legacy board is seeded the way the old row stored it: DSH's JSON storage unit of the domain
 * fishball_taskboard (`<home>/storages/fishball_taskboard.json`, a v1 bare board or a v2 {board,
 * auto} envelope), and core's manager record `<home>/fishball/chat.json` {"sessionId"}. Those
 * formats are the old design's published storage (DOC §10) and DSH's own JSON unit layout.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { FIXTURE, JUDGE, JUDGE_VIEW, LEGACY, LIMIT, OLD_PACKAGE, REVIEW, ROUTE, STATUS, SUBJECT, TAKEOVER, TOOL, WAIT } from './constants.mjs'
import { assertAwaiting, assertInvariant, byId, json, pick, row } from './oracle.mjs'
import { Taskboard, newTask, taskboardOptions } from './world.mjs'

/** Test data of the scenario. */
const DATA = Object.freeze({
  objective: (phase) => 'fbtest native goal ' + phase,
  legacyTitle: 'fbtest legacy task',
  legacyPending: 'fbtest legacy pending review',
  legacyMemo: 'fbtest legacy memo',
  persisted: 'fbtest persisted task',
  stamp: Date.UTC(2026, 0, 1),
  revision: 7,
  phases: Object.freeze([['active', 'keep', true], ['paused', 'pause', true], ['blocked', 'block', true], ['complete', 'complete', false]]),
})
const ID = (n) => 't_00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const legacyTask = (n, extra = {}) => ({ id: ID(n), parentId: null, title: DATA.legacyTitle + ' ' + n, note: '', status: STATUS.inProgress, progress: 40, createdAt: DATA.stamp, updatedAt: DATA.stamp, ...extra })
const legacyBoard = () => ({ revision: DATA.revision, tasks: [legacyTask(1), legacyTask(2, { status: STATUS.todo, progress: 0 })], memos: [{ id: 'm_00000000-0000-4000-8000-000000000001', text: DATA.legacyMemo, createdAt: DATA.stamp, updatedAt: DATA.stamp }] })
/** The old v2 envelope: the board plus auto state with one pending review and auto settings (a model route). */
const legacyEnvelope = () => ({
  board: legacyBoard(),
  auto: {
    model: { provider: 'fbtest-old', model: 'fbtest-old-model' }, generation: 3, batches: [], receipts: [], watermarks: [], sent: [], cooldownUntil: 0, counts: {},
    reviews: [{
      reviewId: 'fbtest-old-review', reviewVersion: 1, batchId: 'fbtest-old-batch', taskId: ID(2), title: DATA.legacyTitle + ' 2',
      source: { targetId: 'x', endpointEpoch: 1, eventId: 'e', sessionId: 's', assignmentId: 'a', turnId: 't', sequence: 1 },
      evidence: DATA.legacyPending, suggestion: { status: STATUS.done }, baseRevision: DATA.revision, status: LEGACY.oldReviewPending,
      snapshot: { parentId: null, title: DATA.legacyTitle + ' 2', createdAt: DATA.stamp, fields: { status: STATUS.todo, progress: 0 } },
    }],
  },
})
function seedLegacy(home, { version, global, manager, record }) {
  fs.mkdirSync(path.join(home, LEGACY.storagesDir), { recursive: true })
  fs.writeFileSync(path.join(home, LEGACY.storagesDir, LEGACY.unitFile(LEGACY.domain)), JSON.stringify({ unit: { name: LEGACY.domain, version }, global, tables: {} }, null, 2) + '\n')
  if (manager === undefined) return
  fs.mkdirSync(path.join(home, LEGACY.recordDir), { recursive: true })
  fs.writeFileSync(path.join(home, LEGACY.recordDir, LEGACY.recordFile), record ?? JSON.stringify({ sessionId: manager }))
}
const legacyFile = (home) => fs.readFileSync(path.join(home, LEGACY.storagesDir, LEGACY.unitFile(LEGACY.domain)), 'utf8')
const settle = () => sleep(WAIT.quietMs)
/** A valid continue on the task titled `title` (the scripted judge's $task: reference). */
const CONTINUE_ON = (title) => ({ decision: JUDGE.decision.continue, reason: JUDGE.reason.actionable, targetTaskId: '$task:' + title, continuationText: JUDGE.advance })

async function boardFacts(tb, sessionId) { const b = await tb.board(sessionId); return { tasks: b.tasks.map((t) => pick(t, ['id', 'title', 'status', 'progress'])), memos: b.memos.map((m) => m.text), reviews: b.reviews, revision: b.revision } }

/** Two sessions with durable logs, made by a DSH without this package. */
async function sessionsWithoutRow(tb, f, names) {
  for (const name of names) {
    f[name] = await tb.session()
    await tb.call('turn', { sessionId: f[name], scripts: [[{ text: FIXTURE.marker() }]] })
  }
  f.home = tb.w.home
}
const WITH_ROW = Object.freeze({ packages: taskboardOptions().packages })

const facts = scenario('tb-life', [
  // Boot 0 (no taskboard): the sessions; then the legacy v1 board naming `target` is seeded.
  async (boot, f) => {
    await sessionsWithoutRow(new Taskboard(await boot()), f, ['target', 'empty'])
    seedLegacy(f.home, { version: LEGACY.v1, global: legacyBoard(), manager: f.target })
    f.legacyBefore = legacyFile(f.home)
  },
  // Boot 1: the takeover surface, the legacy import, native goals of each phase.
  async (boot, f) => {
    const tb = new Taskboard(await boot(WITH_ROW))
    await settle()
    f.legacyTarget = await boardFacts(tb, f.target)
    f.legacyEmpty = await boardFacts(tb, f.empty)
    f.rows = await tb.call('rows', { ids: TAKEOVER.disabledRows.map((r) => r.id) })
    f.commands = await tb.call('commands', { sessionId: f.target, name: TAKEOVER.command })
    f.command = await tb.call('runCommand', { sessionId: f.target, line: TAKEOVER.commandLine })
    f.goalTools = await tb.call('visibleTools', { sessionId: f.target, names: TAKEOVER.goalTools })
    f.judge = await tb.judgeView(f.target)
    f.goals = {}
    for (const [phase, then] of DATA.phases) {
      const sessionId = await tb.session()
      const seeded = await tb.call('goalSeed', { sessionId, objective: DATA.objective(phase), then })
      f.goals[phase] = { sessionId, goalId: seeded.id, seededPhase: seeded.phase }
    }
    f.persisted = await tb.seeded([newTask(DATA.persisted, { status: STATUS.inProgress, progress: 20 })])
    await tb.ok(f.persisted, TOOL.memo, { text: DATA.legacyMemo })
    f.persistedBefore = await boardFacts(tb, f.persisted)
    // A pinned route and an off switch must survive a restart too.
    await tb.settings(f.persisted, { enabled: false })
    f.persistedJudgeBefore = (await tb.judgeView(f.persisted)).session
  },
  // Boot 2: the goal sessions opened again (live) import their native goals; persistence.
  async (boot, f) => {
    const tb = new Taskboard(await boot(WITH_ROW))
    // Each goal session is opened again (live), then has one human turn.
    f.imported = {}
    for (const [phase] of DATA.phases) {
      const { sessionId } = f.goals[phase]
      await tb.call('turn', { sessionId, scripts: [[{ text: FIXTURE.marker() }]] })
      await settle()
      f.imported[phase] = { board: await boardFacts(tb, sessionId), judge: await tb.judgeView(sessionId) }
    }
    f.legacyAfter = legacyFile(f.home)
    f.persistedAfter = await boardFacts(tb, f.persisted)
    f.persistedJudgeAfter = (await tb.judgeView(f.persisted)).session
    f.persistedRevisionNext = (await tb.ok(f.persisted, TOOL.update, { id: f.persistedBefore.tasks[0].id, progress: 30 })).revision
  },
  // Boot 3: idempotence of both imports.
  async (boot, f) => {
    const tb = new Taskboard(await boot(WITH_ROW))
    await settle()
    f.legacyTargetAgain = await boardFacts(tb, f.target)
    f.importedAgain = {}
    for (const [phase] of DATA.phases) {
      const { sessionId } = f.goals[phase]
      await tb.call('turn', { sessionId, scripts: [[{ text: FIXTURE.marker() }]] })
      await settle()
      f.importedAgain[phase] = await boardFacts(tb, f.goals[phase].sessionId)
    }
  },
  // Boot 4: the native rows enabled again by an overlay: the goal gate is unmet, so manual mode.
  async (boot, f) => {
    const tb = new Taskboard(await boot({ ...WITH_ROW, overlay: TAKEOVER.disabledRows.map((r) => ({ id: r.id, disabled: false })) }))
    const s = await tb.seeded([newTask(FIXTURE.title(0))])
    f.manualView = await tb.judgeView(s)
    const before = (await tb.calls()).length
    await tb.call('turn', { sessionId: s, scripts: [[{ text: FIXTURE.needle() }]] })
    await settle()
    f.manualCalls = (await tb.calls()).length - before
    f.manualContinuations = await tb.continuations(s)
    f.manualTool = await tb.tool(s, TOOL.add, { tasks: [{ title: FIXTURE.title(1) }] })
  },
], taskboardOptions({ packages: false }))

/** The crash scenario: its own home, so a failed crash step cannot hide the rows above. */
const crashFacts = scenario('tb-crash', [
  // Boot 1: two sessions left mid-delivery by a crash (SIGKILL, no shutdown): A's judgment in flight (its
  // receipt reserved), B's accepted continue already queued in its inbox (its intent not null).
  async (boot, f) => {
    const tb = new Taskboard(await boot(WITH_ROW))
    f.crash = { a: await tb.seeded([newTask(FIXTURE.title(0))]), b: await tb.seeded([newTask(FIXTURE.title(0))]), needleA: FIXTURE.needle(), needleB: FIXTURE.needle() }
    await tb.plan(f.crash.needleA, [{ value: CONTINUE_ON(FIXTURE.title(0)) }])
    await tb.plan(f.crash.needleB, [{ value: CONTINUE_ON(FIXTURE.title(0)) }])
    await tb.call('holdJudge')
    await tb.call('startTurn', { sessionId: f.crash.a, scripts: [[{ text: f.crash.needleA }]] })
    assert.ok(await until(() => tb.call('judgeHeld'), WAIT.settleMs, WAIT.pollMs), 'precondition: A\'s judgment is in flight')
    await tb.call('crashOnContinuation', { sessionId: f.crash.b })
    await tb.call('startTurn', { sessionId: f.crash.b, scripts: [[{ text: f.crash.needleB }], [{ text: FIXTURE.marker() }]] })
    f.crashed = Boolean(await until(() => tb.w.exited, WAIT.settleMs, WAIT.pollMs))
  },
  // Boot 2: after the crash.
  async (boot, f) => {
    const tb = new Taskboard(await boot(WITH_ROW))
    f.recovered = {}
    for (const key of ['a', 'b']) {
      const sessionId = f.crash[key]
      await tb.call('inbox', { sessionId })
      await tb.settled(sessionId)
      f.recovered[key] = { judge: await tb.judgeView(sessionId), continuations: await tb.continuations(sessionId), inbox: await tb.call('inbox', { sessionId }), calls: (await tb.calls(key === 'a' ? f.crash.needleA : f.crash.needleB)).length }
    }
  },
], taskboardOptions())

/** Legacy scenarios: one home per partition of chat.json × format. */
function legacyScenario(label, seed) {
  return scenario(label, [
    async (boot, f) => {
      await sessionsWithoutRow(new Taskboard(await boot()), f, ['live', 'other'])
      const manager = seed.manager === 'live' ? f.live : seed.manager === 'unknown' ? 'session-fbtest-no-such-log' : undefined
      seedLegacy(f.home, { version: seed.version, global: seed.global(), manager, record: seed.record })
      f.legacyBefore = legacyFile(f.home)
    },
    async (boot, f) => {
      const tb = new Taskboard(await boot(WITH_ROW))
      await settle()
      f.live1 = await boardFacts(tb, f.live)
      f.other1 = await boardFacts(tb, f.other)
      f.judge1 = await tb.judgeView(f.live)
      f.legacyAfter = legacyFile(f.home)
    },
  ], taskboardOptions({ packages: false }))
}
const legacyRows = [
  ['v2 envelope into the named live session', { version: LEGACY.v2, global: legacyEnvelope, manager: 'live' }, true],
  ['no chat.json (quarantined)', { version: LEGACY.v1, global: legacyBoard, manager: undefined }, false],
  ['chat.json names a session with no log (quarantined)', { version: LEGACY.v1, global: legacyBoard, manager: 'unknown' }, false],
  ['chat.json is not JSON (quarantined)', { version: LEGACY.v1, global: legacyBoard, manager: 'live', record: LEGACY.badRecord }, false],
  ['chat.json names no sessionId (quarantined)', { version: LEGACY.v1, global: legacyBoard, manager: 'live', record: LEGACY.noSessionRecord }, false],
]
const legacyFacts = legacyRows.map(([, seed], i) => legacyScenario('tb-legacy-' + i, seed))

/**
 * AR 9: this package before the awaiting-review change (OLD_PACKAGE.rev), extracted from git into a fresh
 * temp folder: under it a completion review left its task open (todo / in_progress / blocked).
 */
function oldPackage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), OLD_PACKAGE.prefix))
  const archive = execFileSync('git', ['-C', SUBJECT.dir, 'archive', '--format=tar', OLD_PACKAGE.rev, '--', OLD_PACKAGE.here], { maxBuffer: OLD_PACKAGE.maxBuffer })
  execFileSync('tar', ['-x', '-C', dir], { input: archive })
  return dir
}
/** The migration rows' open tasks before filing: their status and progress (test data). */
const MIGRATE = Object.freeze({
  rejected: Object.freeze({ title: 'fbtest migrated, then rejected', status: STATUS.inProgress, progress: FIXTURE.progressMid, filed: Object.freeze({ status: STATUS.done }) }),
  confirmed: Object.freeze({ title: 'fbtest migrated, then confirmed', status: STATUS.blocked, progress: FIXTURE.progressLate, filed: Object.freeze({ progress: LIMIT.progress.max }) }),
  todo: Object.freeze({ title: 'fbtest migrated todo', status: STATUS.todo, progress: 0, filed: Object.freeze({ status: STATUS.done }) }),
})
const reviewArgs = (board, taskId, decision) => { const review = board.reviews.find((r) => r.taskId === taskId); return { reviewId: review.reviewId, expectedReviewVersion: review.reviewVersion, baseRevision: board.revision, decision } }
const migrationFacts = scenario('tb-migrate-awaiting', [
  // Boot 1: the old package; each open task files a completion review (the old rule left it open).
  async (boot, f) => {
    f.oldDir = oldPackage()
    const tb = new Taskboard(await boot({ packages: [f.oldDir] }))
    f.session = await tb.session()
    f.ids = {}
    for (const [key, m] of Object.entries(MIGRATE)) {
      const [created] = await tb.add(f.session, [{ title: m.title, status: m.status, progress: m.progress }])
      await tb.ok(f.session, TOOL.update, { id: created.id, ...m.filed })
      f.ids[key] = created.id
    }
    f.old = await tb.board(f.session)
  },
  // Boot 2: this package migrates; then the owner rejects one review.
  async (boot, f) => {
    const tb = new Taskboard(await boot(WITH_ROW))
    await settle()
    f.migrated = await tb.board(f.session)
    const r = await tb.review(f.session, reviewArgs(f.migrated, f.ids.rejected, REVIEW.decision.reject))
    f.rejectStatus = r.status
    f.afterReject = await tb.board(f.session)
  },
  // Boot 3: idempotent; then the owner confirms the other.
  async (boot, f) => {
    const tb = new Taskboard(await boot(WITH_ROW))
    await settle()
    f.again = await tb.board(f.session)
    const r = await tb.review(f.session, reviewArgs(f.again, f.ids.confirmed, REVIEW.decision.confirm))
    f.confirmStatus = r.status
    f.afterConfirm = await tb.board(f.session)
    fs.rmSync(f.oldDir, { recursive: true, force: true })
  },
], taskboardOptions({ packages: false }))

export function registerLifecycleCases() {
  // ---------------------------------------------------------------------------- SPEC 12: /goal takeover
  row('TB-GOAL-EP-01', 'rows', 'the loader shows goal-round-driver and ui-goal disabled', async () => {
    const f = await facts(); assert.ifError(f.error)
    for (const r of f.rows) assert.deepEqual([r.id, r.present, r.disabled], [r.id, true, true], json(r))
  })
  row('TB-GOAL-EP-01', 'command', '/goal in an agent scope resolves to the stand-in fishball-taskboard:goal, and running it succeeds with a text pointing to the task board', async () => {
    const f = await facts(); assert.ifError(f.error)
    assert.deepEqual(f.commands.map((c) => c.definitionId), [TAKEOVER.definitionId])
    assert.equal(f.command?.result?.kind, TAKEOVER.success)
    assert.match(f.command.result.text, TAKEOVER.pointsTo)
  })
  row('TB-GOAL-EP-01', 'tools', 'get_goal, create_goal and update_goal are not visible in the agent scope', async () => {
    const f = await facts(); assert.ifError(f.error)
    assert.deepEqual(f.goalTools, Object.fromEntries(TAKEOVER.goalTools.map((n) => [n, false])))
  })
  row('TB-GOAL-EP-01', 'gate', 'gates.goal.ok is true in a default web world (mode automatic)', async () => {
    const f = await facts(); assert.ifError(f.error)
    assert.deepEqual(f.judge.gates.goal, { ok: true, missing: [] })
    assert.equal(f.judge.mode, JUDGE_VIEW.mode.automatic)
  })
  for (const [phase, , imported] of DATA.phases) {
    row('TB-GOAL-DT-01', phase, 'a live session\'s ' + phase + ' native goal is ' + (imported ? 'imported once as one task and latches pause goal-import' : 'not imported (complete goals stay native history)'), async () => {
      const f = await facts(); assert.ifError(f.error)
      assert.equal(f.goals[phase].seededPhase, phase, 'precondition: the native goal is ' + phase)
      const { board, judge } = f.imported[phase]
      const titles = board.tasks.map((t) => t.title)
      if (!imported) { assert.ok(!titles.includes(DATA.objective(phase)), json(titles)); assert.notEqual(judge.pause?.reason, JUDGE_VIEW.pause.goalImport); return }
      assert.deepEqual(titles.filter((t) => t === DATA.objective(phase)), [DATA.objective(phase)], 'one task: ' + json(titles))
      assert.equal(judge.pause?.reason, JUDGE_VIEW.pause.goalImport)
    })
  }
  row('TB-GOAL-ST-01', 'idempotent', 'a restart and another turn import no native goal a second time', async () => {
    const f = await facts(); assert.ifError(f.error)
    for (const [phase] of DATA.phases) assert.deepEqual(f.importedAgain[phase].tasks, f.imported[phase].board.tasks, phase)
  })
  row('TB-GOAL-ST-02', 'manual', 'with the native rows enabled again, mode is manual with gates.goal unmet (missing listed): no judge call, no wake; the tools still work', async () => {
    const f = await facts(); assert.ifError(f.error)
    assert.equal(f.manualView.mode, JUDGE_VIEW.mode.manual)
    assert.equal(f.manualView.gates.goal.ok, false)
    assert.ok(f.manualView.gates.goal.missing.length > 0)
    assert.equal(f.manualCalls, 0)
    assert.deepEqual(f.manualContinuations, [])
    assert.equal(f.manualTool?.ok, true, json(f.manualTool))
  })

  // ---------------------------------------------------------------------------- crash recovery
  for (const [key, label] of [['a', 'a receipt left reserved (judgment in flight)'], ['b', 'an intent left set (continuation queued in the inbox)']]) {
    row('TB-REC-ST-01', key, 'after a crash with ' + label + ': pause delivery-unknown; no judge request is resent; no continuation is ever admitted; inbox empty and idle', async () => {
      const f = await crashFacts(); assert.ifError(f.error)
      assert.ok(f.crashed, 'precondition: the DSH process was killed mid-delivery')
      const r = f.recovered[key]
      assert.equal(r.judge.pause?.reason, JUDGE_VIEW.pause.deliveryUnknown, 'pause: ' + json(r.judge.pause) + '; last: ' + json(r.judge.last) + '; intent: ' + json(r.judge.intent))
      assert.equal(r.calls, 0, 'no judge request after the restart')
      assert.deepEqual(r.continuations, [], 'no continuation admitted')
      assert.deepEqual([r.inbox.status, r.inbox.turn, r.inbox.step], ['idle', [], []])
    })
  }

  // ---------------------------------------------------------------------------- persistence
  row('TB-UC-03', 'main', 'a session\'s board, memos and judge switch survive a restart, and its revision continues', async () => {
    const f = await facts(); assert.ifError(f.error)
    assert.deepEqual(f.persistedAfter, f.persistedBefore)
    assert.deepEqual(f.persistedJudgeAfter, f.persistedJudgeBefore)
    assert.equal(f.persistedRevisionNext, f.persistedBefore.revision + 1)
  })

  // ---------------------------------------------------------------------------- SPEC 14: legacy migration
  row('TB-MIG-UC-01', 'v1 into the named session', 'the old v1 global board is imported into the session chat.json names (tasks, memos), not into another session; the old domain is not written', async () => {
    const f = await facts(); assert.ifError(f.error)
    const expected = legacyBoard()
    assert.deepEqual(f.legacyTarget.tasks.map((t) => [t.id, t.title, t.status, t.progress]), expected.tasks.map((t) => [t.id, t.title, t.status, t.progress]))
    assert.deepEqual(f.legacyTarget.memos, [DATA.legacyMemo])
    assert.deepEqual(f.legacyEmpty.tasks, [], 'another session gets nothing')
    assert.equal(f.legacyAfter, f.legacyBefore, 'the old domain file is untouched')
  })
  // ---------------------------------------------------------------------------- AR 9: stored reviews of open tasks
  row('TB-MIG-AR-ST-01', 'precondition', 'under the old package each filed review left its task open (todo / in_progress / blocked) with one pending review', async () => {
    const f = await migrationFacts(); assert.ifError(f.error)
    for (const [key, m] of Object.entries(MIGRATE)) assert.deepEqual(pick(byId(f.old, f.ids[key]), ['status', 'progress']), { status: m.status, progress: m.progress }, key)
    assert.equal(f.old.reviews.length, Object.keys(MIGRATE).length)
  })
  row('TB-MIG-AR-ST-01', 'migrated', 'at start each task with a pending review moves to awaiting_review, progress and review kept; the invariant holds', async () => {
    const f = await migrationFacts(); assert.ifError(f.error)
    for (const [key, m] of Object.entries(MIGRATE)) {
      const old = f.old.reviews.find((r) => r.taskId === f.ids[key])
      const review = assertAwaiting(f.migrated, f.ids[key], REVIEW.by.tool, old.suggestion, m.progress)
      assert.deepEqual(pick(review, ['reviewId', 'reviewVersion']), pick(old, ['reviewId', 'reviewVersion']), key + ': the same review')
    }
    assertInvariant(f.migrated)
  })
  row('TB-MIG-AR-ST-01', 'reject', 'a reject after the migration returns the task to the status and progress it had at migration time (in_progress 30%)', async () => {
    const f = await migrationFacts(); assert.ifError(f.error)
    assert.equal(f.rejectStatus, ROUTE.status.ok)
    assert.deepEqual(pick(byId(f.afterReject, f.ids.rejected), ['status', 'progress']), pick(MIGRATE.rejected, ['status', 'progress']))
    assertInvariant(f.afterReject)
  })
  row('TB-MIG-AR-ST-01', 'idempotent', 'a restart migrates nothing again: the board is as the reject left it', async () => {
    const f = await migrationFacts(); assert.ifError(f.error)
    assert.deepEqual(f.again.tasks, f.afterReject.tasks)
    assert.deepEqual(f.again.reviews, f.afterReject.reviews)
  })
  row('TB-MIG-AR-ST-01', 'confirm', 'the owner\'s confirm of a migrated review suggesting progress 100 makes the task done at 100%', async () => {
    const f = await migrationFacts(); assert.ifError(f.error)
    assert.equal(f.confirmStatus, ROUTE.status.ok)
    assert.deepEqual(pick(byId(f.afterConfirm, f.ids.confirmed), ['status', 'progress']), { status: STATUS.done, progress: LIMIT.progress.max })
    assertInvariant(f.afterConfirm)
  })
  row('TB-MIG-ST-01', 'idempotent', 'a restart after the import imports nothing again', async () => {
    const f = await facts(); assert.ifError(f.error)
    assert.deepEqual(f.legacyTargetAgain.tasks, f.legacyTarget.tasks)
    assert.deepEqual(f.legacyTargetAgain.memos, f.legacyTarget.memos)
  })
  legacyRows.forEach(([label, seed, imported], i) => {
    row('TB-MIG-DT-01', i + 1, label + ': ' + (imported ? 'imported, pending old reviews become proposedBy legacy, old auto settings not enabled' : 'not imported; the old data is kept untouched'), async () => {
      const f = await legacyFacts[i](); assert.ifError(f.error)
      assert.equal(f.legacyAfter, f.legacyBefore, 'the old domain file is untouched')
      assert.deepEqual(f.other1.tasks, [], 'an unnamed session gets nothing')
      const titles = f.live1.tasks.map((t) => t.title)
      if (!imported) {
        assert.ok(!titles.some((t) => t.startsWith(DATA.legacyTitle)), 'nothing imported: ' + json(titles))
        return
      }
      assert.deepEqual(f.live1.tasks.map((t) => t.id), legacyBoard().tasks.map((t) => t.id))
      const legacyReviews = f.live1.reviews.filter((r) => r.proposedBy === REVIEW.by.legacy)
      assert.equal(legacyReviews.length, 1, 'one legacy review: ' + json(f.live1.reviews))
      assert.equal(legacyReviews[0].taskId, ID(2))
      assert.deepEqual(legacyReviews[0].suggestion, { status: STATUS.done })
      // AR 9: the legacy pending review lands as an awaiting_review task (its progress as it was), not done.
      assert.deepEqual(pick(f.live1.tasks.find((t) => t.id === ID(2)), ['status', 'progress']), { status: STATUS.awaitingReview, progress: 0 }, 'the old suggestion is not applied; the task awaits review')
      assert.deepEqual(f.judge1.session.route, JUDGE_VIEW.follow, 'the old auto model route is not carried over')
    })
  })
}