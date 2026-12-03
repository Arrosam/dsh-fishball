// System rows of the cutover (C §8, CUT): the old general board is booted from git (commit 32160546) to
// write real taskboard_sessions rows for the verified manager session and for a private sibling; the
// original global fishball_taskboard v1 board is seeded beside it. This package then imports the
// manager's row once, holds every imported task until the owner enables them, never reads the sibling,
// never changes either old domain, and imports nothing on a restart. A second home has only the global v1
// board. A pending old review is applied to its task (C §8, e72c10de); a third home has a legacy v2
// envelope with pending reviews, a fourth a stored board that still carries the old reviews list.
// See system/USE-CASES.md (TBC-*).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { APPLIED, DSH, FAKE_CORE, FIXTURE, OLD, ROUTE, STATUS, STORE, SUBJECT, TARGET, TOOL, WAIT, WITHDRAWN } from './system/constants.mjs'
import { statusChange, worker } from './system/cases.mjs'
import { Taskboard, json, worldOptions } from './system/world.mjs'

/** OLD: this package at the general per-session board, extracted from git into a fresh temp folder. */
function oldPackage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), OLD.prefix))
  const archive = execFileSync('git', ['-C', SUBJECT.dir, 'archive', '--format=tar', OLD.rev, '--', OLD.here], { maxBuffer: OLD.maxBuffer })
  execFileSync('tar', ['-x', '-C', dir], { input: archive })
  return dir
}
const unitFile = (home, domain) => path.join(home, DSH.storagesDir, domain + DSH.json)
const readUnit = (home, domain) => (fs.existsSync(unitFile(home, domain)) ? fs.readFileSync(unitFile(home, domain), 'utf8') : null)
/** One global value in DSH's JSON storage unit layout. */
function seedUnit(home, domain, version, global) {
  fs.mkdirSync(path.join(home, DSH.storagesDir), { recursive: true })
  fs.writeFileSync(unitFile(home, domain), JSON.stringify({ unit: { name: domain, version }, global, tables: {} }, null, 2) + '\n')
}
const oldTask = (n, label, extra = {}) => ({ id: FIXTURE.oldId(n), parentId: null, title: FIXTURE.oldTitle(label), note: '', status: STATUS.todo, progress: 0, createdAt: FIXTURE.stamp, updatedAt: FIXTURE.stamp, ...extra })
/** OLD: the original global v1 board {revision, tasks, memos}. */
function seedGlobal(home) {
  const board = {
    revision: FIXTURE.oldRevision,
    tasks: [1, 2].map((n) => oldTask(n, 'global ' + n)),
    memos: [{ id: FIXTURE.oldMemoId, text: FIXTURE.oldMemo, createdAt: FIXTURE.stamp, updatedAt: FIXTURE.stamp }],
  }
  seedUnit(home, OLD.globalDomain, OLD.v1, board)
  return board
}
/** Core's manager record (<home>/fishball/chat.json {"sessionId"}). */
function seedRecord(home, sessionId) {
  fs.mkdirSync(path.join(home, OLD.recordDir), { recursive: true })
  fs.writeFileSync(path.join(home, OLD.recordDir, OLD.recordFile), JSON.stringify({ sessionId }) + '\n')
}
const facts = (b) => ({ tasks: b.tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, progress: t.progress, hold: t.hold ?? false, sessions: (t.sessions ?? []).length })), memos: b.memos.map((m) => m.text), revision: b.revision, imported: b.imported ?? null })

const MANAGED = Object.freeze({
  todo: Object.freeze({ title: FIXTURE.oldTitle('todo') }),
  progress: Object.freeze({ title: FIXTURE.oldTitle('in progress'), status: STATUS.inProgress, progress: FIXTURE.oldProgress }),
  review: Object.freeze({ title: FIXTURE.oldTitle('review'), status: STATUS.inProgress, progress: FIXTURE.oldProgress, filed: STATUS.done }),
})
const general = scenario('tb-cutover', [
  // Boot 1: the old general board (no fake core: the old row needs none). Its tools in the sessions' own scopes.
  async (boot, f) => {
    f.oldDir = oldPackage()
    const tb = new Taskboard(await boot({ ...worldOptions({ core: false, packages: [f.oldDir] }) }))
    f.manager = await tb.session()
    f.sibling = await tb.session()
    f.ids = {}
    for (const [key, t] of Object.entries(MANAGED)) {
      const value = await tb.tool(TOOL.add, { tasks: [{ title: t.title, ...(t.status ? { status: t.status, progress: t.progress } : {}) }] }, f.manager)
      f.ids[key] = value.created[0].id
      if (t.filed) await tb.tool(TOOL.update, { id: f.ids[key], status: t.filed }, f.manager)
    }
    await tb.tool(TOOL.memo, { text: FIXTURE.oldMemo }, f.manager)
    await tb.tool(TOOL.add, { tasks: [{ title: FIXTURE.privateTitle }] }, f.sibling)
    await tb.call('turn', { sessionId: f.manager })
    f.home = tb.w.home
    f.global = seedGlobal(f.home)
    seedRecord(f.home, f.manager)
  },
  // Boot 2: this package with the fake core naming the same manager session. The "before" snapshots are read
  // here, once boot 1 has stopped: the old package's own turn-end judge may still write its record while boot 1
  // runs (harness timing), and the oracle is about the import, not about the old package's own writes.
  async (boot, f) => {
    f.generalBefore = readUnit(f.home, OLD.generalDomain)
    f.globalBefore = readUnit(f.home, OLD.globalDomain)
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    await tb.quiet()
    f.firstBoard = await tb.board()
    f.first = facts(f.firstBoard)
    f.firstNotices = await tb.notices()
    f.firstCalls = await tb.call('updaterCallCount')
    f.siblingTools = await tb.call('visibleTools', { sessionId: f.sibling, names: [TOOL.read] })
    const mark = await tb.noticeMark()
    await tb.ownerTurn()
    f.heldStopNotices = await tb.notices(mark)
    const enabled = await tb.post(ROUTE.settings, { enableImported: true })
    f.enableStatus = enabled.status
    f.enabled = facts(await tb.board())
    f.generalAfter = readUnit(f.home, OLD.generalDomain)
    f.globalAfter = readUnit(f.home, OLD.globalDomain)
  },
  // Boot 3: a restart imports nothing again.
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    await tb.quiet()
    f.again = facts(await tb.board())
    fs.rmSync(f.oldDir, { recursive: true, force: true })
  },
], {})
const globalOnly = scenario('tb-cutover-global', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ core: false, packages: [] })))
    f.manager = await tb.session()
    await tb.call('turn', { sessionId: f.manager })
    f.home = tb.w.home
    f.global = seedGlobal(f.home)
    seedRecord(f.home, f.manager)
    f.globalBefore = readUnit(f.home, OLD.globalDomain)
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    await tb.quiet()
    f.first = facts(await tb.board())
    f.globalAfter = readUnit(f.home, OLD.globalDomain)
  },
], {})

/** Boots this package on `home` once, with the fake core naming `f.manager`; records the board and the stored unit. */
async function bootSubject(boot, f) {
  const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
  await tb.startManager(f.manager)
  await tb.quiet()
  // Diagnostics only: the row's own warnings when its board is not served.
  try { f.board = await tb.board() } catch (error) { error.message += '\nrow log: ' + json(await tb.rowProblems()); throw error }
  f.stored = readUnit(f.home, STORE.domain)
}
/** A fresh home with one DSH session as the manager (no package), then `seed(f)`, then this package. */
const seeded = (label, seed) => scenario(label, [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ core: false, packages: [] })))
    f.manager = await tb.session()
    await tb.call('turn', { sessionId: f.manager })
    f.home = tb.w.home
    seed(f)
  },
  bootSubject,
], {})
const V2 = Object.freeze({ done: 1, invalid: 2, untouched: 3 })
/** CUT / R-C: the legacy v2 envelope {board, auto} whose auto.reviews hold two pending suggestions (test data shape). */
const legacyV2 = seeded('tb-cutover-v2', (f) => {
  seedRecord(f.home, f.manager)
  const pending = (n, suggestion) => ({ reviewId: 'r_fbtest_v2_' + n, taskId: FIXTURE.oldId(n), status: STORE.pending, suggestion, createdAt: FIXTURE.stamp })
  seedUnit(f.home, OLD.globalDomain, STORE.v2, {
    board: {
      revision: FIXTURE.oldRevision, memos: [],
      tasks: [oldTask(V2.done, 'v2 done', { status: STATUS.inProgress, progress: FIXTURE.oldProgress }), oldTask(V2.invalid, 'v2 invalid', { status: STATUS.inProgress, progress: FIXTURE.oldProgress }), oldTask(V2.untouched, 'v2 untouched')],
    },
    auto: { reviews: [pending(V2.done, APPLIED.suggestion), pending(V2.invalid, APPLIED.invalid)] },
  })
})
/**
 * R-D: a board this package stored itself (boot 1: two tasks moved to awaiting_review by Fishball), to
 * whose stored value the old open reviews (C §2 Review before e72c10de, one with a suggestion, one without)
 * are added; boot 2 starts on it. Test data shape: the old Review record of C §2.
 */
const STORED = Object.freeze({ suggested: 'stored suggested', bare: 'stored bare' })
const storedReviews = scenario('tb-stored-reviews', [
  async (boot, f) => {
    f.manager = await new Taskboard(await boot(worldOptions({ core: false, packages: [] }))).session()
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.home = tb.w.home
    f.ids = {}
    for (const [key, label] of Object.entries(STORED)) {
      const id = await tb.addOne(FIXTURE.title(label))
      await tb.attach(id, await worker(tb), TARGET.a.targetId)
      await tb.ok(TOOL.update, { id, progress: FIXTURE.oldProgress })
      await tb.ok(TOOL.update, statusChange(id, STATUS.awaitingReview))
      f.ids[key] = id
    }
    await tb.quiet()
  },
  async (boot, f) => {
    const unit = JSON.parse(readUnit(f.home, STORE.domain))
    const review = (key, extra = {}) => {
      const t = unit.global.tasks.find((x) => x.id === f.ids[key])
      return { reviewId: 'r_fbtest_stored_' + key, taskId: t.id, taskVersion: t.version, snapshot: { title: t.title, note: t.note, progress: t.progress }, by: 'fishball', at: FIXTURE.stamp, resolved: null, ...extra }
    }
    // The historical queue had no per-task review cards.
    for (const task of unit.global.tasks) delete task.review
    unit.global.reviews = [review('suggested', { suggestion: APPLIED.suggestion }), review('bare')]
    fs.writeFileSync(unitFile(f.home, STORE.domain), JSON.stringify(unit, null, 2) + '\n')
    await bootSubject(boot, f)
  },
], {})
const byId = (board, n) => board.tasks.find((t) => t.id === FIXTURE.oldId(n))

const T = { timeout: WAIT.testMs * 4 }
const byTitle = (b, title) => b.tasks.find((t) => t.title === title)
const appliedEntries = (t) => (t?.activity ?? []).filter((a) => a.kind === APPLIED.kind)
/** C §8 / R-C: exactly one 'review' activity entry, starting with the prefix and naming each part. */
function assertApplied(t, parts) {
  const entries = appliedEntries(t)
  assert.equal(entries.length, 1, 'one review activity entry: ' + json(t?.activity))
  const [{ text }] = entries
  assert.ok(String(text).startsWith(APPLIED.prefix), 'prefix: ' + text)
  for (const part of parts) assert.ok(part instanceof RegExp ? part.test(text) : text.includes(part), 'names ' + part + ': ' + text)
}
/** C §3, §4 (e72c10de): no reviews list and no task review in the board view. */
function assertNoReview(board) {
  assert.ok(!Object.hasOwn(board, WITHDRAWN.readKey), 'no reviews list: ' + json(Object.keys(board)))
  for (const t of board.tasks) assert.ok(!Object.hasOwn(t, WITHDRAWN.taskKey), 'no review on ' + t.id)
}
caseTest('TBC-UC-01', 'precondition', 'the old general package wrote the manager\'s and the sibling\'s rows (taskboard_sessions)', T, async () => {
  // Boot 1's facts only: a failure of a later boot must not hide whether the old data exists.
  const f = await general()
  assert.ok(f.generalBefore?.includes(MANAGED.todo.title) && f.generalBefore.includes(FIXTURE.privateTitle), 'old rows exist')
})
caseTest('TBC-UC-01', 'imported', 'the verified manager\'s row is imported: its tasks by id, titles, statuses and progress, and its memo', T, async () => {
  const f = await general(); assert.ifError(f.error)
  for (const key of Object.keys(MANAGED)) assert.ok(f.first.tasks.some((t) => t.id === f.ids[key]), key + ' imported by id: ' + json(f.first.tasks))
  assert.equal(byTitle(f.first, MANAGED.todo.title).status, STATUS.todo)
  assert.deepEqual([byTitle(f.first, MANAGED.progress.title).status, byTitle(f.first, MANAGED.progress.title).progress, byTitle(f.first, MANAGED.progress.title).sessions], [STATUS.inProgress, FIXTURE.oldProgress, 0], 'imported in_progress stays as history with zero attachments')
  assert.ok(f.first.memos.includes(FIXTURE.oldMemo))
  assert.ok(f.first.imported, 'an import receipt')
})
// OLD: a filed done suggests status done only (staging's view fixture: suggestion {status: 'done'}), so progress is kept.
caseTest('TBC-UC-01', 'review applied', 'the task with a pending old review (a filed done) imports with the suggestion applied: done, its progress kept, one activity entry "pending review applied: status … → done", still held, no review anywhere', T, async () => {
  const f = await general(); assert.ifError(f.error)
  const t = f.firstBoard.tasks.find((x) => x.title === MANAGED.review.title)
  assert.deepEqual([t.status, t.progress, t.hold], [APPLIED.suggestion.status, FIXTURE.oldProgress, true], json(t))
  assertApplied(t, [new RegExp('status \\S+ → ' + APPLIED.suggestion.status)])
  assertNoReview(f.firstBoard)
})
caseTest('TBC-EP-01', 'one source', 'the manager\'s row is canonical: the global v1 board is not appended; the sibling\'s private board is never read', T, async () => {
  const f = await general(); assert.ifError(f.error)
  const titles = f.first.tasks.map((t) => t.title)
  for (const t of f.global.tasks) assert.ok(!titles.includes(t.title), 'no global task: ' + json(titles))
  assert.ok(!titles.includes(FIXTURE.privateTitle), 'no private task')
  assert.equal(f.siblingTools[TOOL.read], false, 'the sibling has no board tool')
})
caseTest('TBC-ST-01', 'held', 'every imported task is held: no wake at the import or at a manager stop, and zero model calls', T, async () => {
  const f = await general(); assert.ifError(f.error)
  assert.ok(f.first.tasks.every((t) => t.hold === true), 'hold: ' + json(f.first.tasks))
  const naming = (list) => list.filter((n) => n.wake === true && f.first.tasks.some((t) => String(n.text).includes(t.id)))
  assert.deepEqual([naming(f.firstNotices), naming(f.heldStopNotices)], [[], []])
  assert.equal(f.firstCalls, 0)
})
caseTest('TBC-ST-01', 'enable', 'Enable imported tasks clears every hold (and starts no task)', T, async () => {
  const f = await general(); assert.ifError(f.error)
  assert.equal(f.enableStatus, ROUTE.status.ok)
  assert.ok(f.enabled.tasks.every((t) => t.hold === false), json(f.enabled.tasks))
  assert.equal(byTitle(f.enabled, MANAGED.todo.title).status, STATUS.todo)
})
caseTest('TBC-EP-02', 'old domains', 'neither old domain is changed by the import', T, async () => {
  const f = await general(); assert.ifError(f.error)
  assert.equal(f.generalAfter, f.generalBefore)
  assert.equal(f.globalAfter, f.globalBefore)
})
caseTest('TBC-ST-02', 'repeat', 'a restart imports nothing again: same tasks, memos and receipt', T, async () => {
  const f = await general(); assert.ifError(f.error)
  assert.deepEqual(f.again.tasks.map((t) => t.id).sort(), f.enabled.tasks.map((t) => t.id).sort())
  assert.deepEqual(f.again.memos, f.enabled.memos)
  assert.deepEqual(f.again.imported, f.enabled.imported)
})
caseTest('TBC-EP-03', 'global v1', 'with no manager row, the original global v1 board is imported (ids, memo), held, the old domain untouched', T, async () => {
  const f = await globalOnly(); assert.ifError(f.error)
  assert.deepEqual(f.first.tasks.map((t) => t.id).sort(), f.global.tasks.map((t) => t.id).sort())
  assert.ok(f.first.memos.includes(FIXTURE.oldMemo))
  assert.ok(f.first.tasks.every((t) => t.hold === true))
  assert.equal(f.globalAfter, f.globalBefore)
})
caseTest('TBC-UC-02', 'v2 applied', 'a legacy v2 pending review suggesting done at 100 is applied: done, 100, one "pending review applied: status in_progress → done, progress 30 → 100" entry; the task is held', T, async () => {
  const f = await legacyV2(); assert.ifError(f.error)
  const t = byId(f.board, V2.done)
  assert.ok(t, 'imported: ' + json(f.board.tasks.map((x) => x.id)))
  assert.deepEqual([t.status, t.progress, t.hold], [APPLIED.suggestion.status, APPLIED.suggestion.progress, true], json(t))
  assertApplied(t, [APPLIED.status(STATUS.inProgress, APPLIED.suggestion.status), APPLIED.progress(FIXTURE.oldProgress, APPLIED.suggestion.progress)])
})
caseTest('TBC-UC-02', 'v2 invalid suggestion', 'a legacy v2 pending review with an unknown status and progress 150 changes nothing: its one entry says kept', T, async () => {
  const f = await legacyV2(); assert.ifError(f.error)
  const t = byId(f.board, V2.invalid)
  assert.deepEqual([t.status, t.progress], [STATUS.inProgress, FIXTURE.oldProgress], json(t))
  assertApplied(t, [APPLIED.kept])
})
caseTest('TBC-UC-02', 'v2 no review', 'a v2 task without a pending review gets no review entry; no review shows anywhere', T, async () => {
  const f = await legacyV2(); assert.ifError(f.error)
  assert.deepEqual(appliedEntries(byId(f.board, V2.untouched)), [])
  assertNoReview(f.board)
})
caseTest('TBC-ST-03', 'stored reviews settled', 'a stored board with open reviews is settled at start: the suggested one done at 100 (one applied entry), the bare one kept, the list dropped from the view and the stored value', T, async () => {
  const f = await storedReviews(); assert.ifError(f.error)
  const [suggested, bare] = [f.board.tasks.find((t) => t.id === f.ids.suggested), f.board.tasks.find((t) => t.id === f.ids.bare)]
  assert.deepEqual([suggested?.status, suggested?.progress], [APPLIED.suggestion.status, APPLIED.suggestion.progress], json(f.board.tasks))
  assertApplied(suggested, [APPLIED.status(STATUS.awaitingReview, APPLIED.suggestion.status), APPLIED.progress(FIXTURE.oldProgress, APPLIED.suggestion.progress)])
  assert.deepEqual([bare.status, bare.progress], [STATUS.awaitingReview, FIXTURE.oldProgress])
  assertApplied(bare, [APPLIED.kept])
  assert.equal(suggested.review, undefined, 'the applied review is closed')
  assert.equal(bare.review?.legacy, true, 'the unresolved status-only review remains visible as legacy')
  assert.equal(bare.review?.howToVerify, undefined, 'the board does not invent verification instructions')
  assert.ok(!Object.hasOwn(f.board, WITHDRAWN.readKey), 'the board has no retired review queue')
  const stored = JSON.parse(f.stored).global
  assert.ok(!Object.hasOwn(stored, WITHDRAWN.readKey), 'the stored value has no retired review queue')
  assert.equal(stored.tasks.find((task) => task.id === bare.id).review, undefined, 'the view does not fabricate persisted evidence')
})
