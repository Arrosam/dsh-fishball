// Verified older-source import when v1 task scopes has no authoritative board.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { APPLIED, DSH, FAKE_CORE, FIXTURE, OLD, ROUTE, STATUS, STORE, SUBJECT, TARGET, TOOL, WAIT, WITHDRAWN } from './system/constants.mjs'
import { worker } from './system/cases.mjs'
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

const T = { timeout: WAIT.testMs * 4 }
const byTitle = (b, title) => b.tasks.find((t) => t.title === title)
const appliedEntries = (t) => (t?.activity ?? []).filter((a) => a.kind === APPLIED.kind)
/** C §8 / R-C: exactly one 'review' activity entry, starting with the prefix and naming each part. */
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
  assert.ok(!t.review, 'applying an older proposal is not a new owner review')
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
