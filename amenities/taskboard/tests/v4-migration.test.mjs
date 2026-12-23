// The v3.2 → v4 migration (README §6, owner's answer 1, "Decisions taken in the build"; LEAD): every row of the mapping
// on a pure migrateV32, the report, the activity lines and the strict v4 reader; migrateBoard's byte-identical .bak
// beside the untouched v3.2 file, the stamp, no second migration, a board with no v3.2 file, and a backup that cannot be
// made; then the hosted board: migrated on first start, the retired domains still deleted, a restart that does not
// migrate again, 503 with no tools when the v3.2 file cannot be copied, and a stored v4 board the strict reader refuses.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { migrateBoard, migrateV32 } from '../src/migration.js'
import { emptyDoc } from '../src/store.js'
import { ROUTE, TOOLS, WAIT, FAKE_CORE } from './system/constants.mjs'
import { Taskboard, worldOptions } from './system/world.mjs'
import { KIND, KIND_STATUSES, START, STATUS, WAKE, json, memoryBoardStore, v4World } from './v4-support.mjs'
import { ids } from './unit/scheduler.mjs'

/** LEAD: the domains and file names. */
const FILE = Object.freeze({
  v32: 'fishball_task_scopes_v3_2', v4: 'fishball_task_scopes_v4', retired: 'fishball_task_scopes_v3_1', dir: 'storages', ext: '.json',
  backup: /^fishball_task_scopes_v3_2\.pre-v4-\d{8}T\d{6}Z\.json\.bak$/,
})
const MIGRATION = Object.freeze({
  from: 'v3_2', reportKeys: Object.freeze(['fired', 'split', 'steps', 'todo', 'unchanged', 'watching']),
  line: (from, to) => 'v4 migration: ' + from + ' → ' + to,
  linePrefix: (from) => 'v4 migration: ' + from + ' → ',
  splitReason: (title) => 'Waits for watch ' + JSON.stringify(title) + ' (v4 migration)',
  splitTitle: (title) => 'Watch: ' + title,
})
const AT = START + 1000

/** Test data: a v3.2 board with one task per row of README §6 (ids t_m_<row>). */
const ID = Object.freeze({
  todo: 't_m_todo', todoOwner: 't_m_todo_owner', todoProc: 't_m_todo_proc', stepTodo: 't_m_step_todo', watchFree: 't_m_watch_free',
  watchLive: 't_m_watch_live', fired: 't_m_fired', blocked: 't_m_blocked', review: 't_m_review', done: 't_m_done', dropped: 't_m_dropped',
})
const HOOKS = Object.freeze({ poll: { id: 'wh_m_poll', title: 'fbtest notice', kind: 'poll', intervalMs: 60_000, script: 'true' }, timer: { id: 'wh_m_timer', title: 'fbtest release', kind: 'timer', delayMs: 3_600_000 } })
const step = (id, name, status, extra = {}) => ({ id, name, instruction: '', review: false, autoJudge: '', status, ...(status === 'pending' ? {} : { run: 1 }), ...extra })
const proc = (stages) => ({ source: null, name: 'fbtest v3.2 procedure', stage: 0, complete: false, stages: stages.map((steps) => ({ steps })) })
const binding = (bindingId, taskId, sessionId, endedAt = null) => ({ bindingId, taskId, targetId: 't-fbtestaaaaaaaaaaaa', endpointEpoch: 'e-fbtestaaaaaaaaaaaa', sessionId, title: 'fbtest worker', stepId: null, attachedAt: START - 5000, endedAt, endReason: endedAt === null ? null : 'detached' })
const arm = (id, hook, extra = {}) => ({ id, hookId: hook.id, title: hook.title, kind: hook.kind, state: 'armed', armedAt: START - 9000, dueAt: START + 60_000, ...extra })
function v32Board() {
  const base = emptyDoc()
  delete base.migration
  const task = (id, status, extra = {}) => ({ id, project_id: 'p_default', title: 'fbtest ' + id, note: 'fbtest note ' + id, status, version: 3, createdAt: START - 10_000, updatedAt: START - 10_000, ...extra })
  return {
    ...base, revision: 42, watchHooks: [HOOKS.poll, HOOKS.timer],
    tasks: [
      task(ID.todo, 'todo'),
      task(ID.todoOwner, 'todo', { everAttached: true }),
      task(ID.todoProc, 'todo', { procedure: proc([[step('ps_m_a', 'A', 'todo'), step('ps_m_b', 'B', 'todo')], [step('ps_m_c', 'C', 'pending')]]) }),
      task(ID.stepTodo, 'in_progress', { procedure: proc([[step('ps_m_d', 'D', 'done'), step('ps_m_e', 'E', 'todo', { run: 2, note: 'fbtest fix it', workers: ['session-fbtest-m-old'] })]]) }),
      task(ID.watchFree, 'watching', { watch: arm('wa_m_poll', HOOKS.poll, { attemptId: 'wp_m_1' }) }),
      task(ID.watchLive, 'watching', { watch: arm('wa_m_timer', HOOKS.timer) }),
      task(ID.fired, 'in_progress', { watch: arm('wa_m_fired', HOOKS.timer, { state: 'fired', firedAt: START - 100 }) }),
      task(ID.blocked, 'blocked', { block: { id: 'block:m', reason: 'fbtest wait', hook: { kind: 'time', at: Date.parse('2099-01-01T00:00:00Z') } } }),
      task(ID.review, 'awaiting_review', { review: { id: 'r_m', whatToReview: 'fbtest', howToVerify: 'fbtest' } }),
      task(ID.done, 'done'),
      task(ID.dropped, 'dropped'),
    ],
    bindings: [binding('b_m_owner', ID.todoOwner, 'session-fbtest-m-1'), binding('b_m_free', ID.watchFree, 'session-fbtest-m-2', START - 4000), binding('b_m_live', ID.watchLive, 'session-fbtest-m-3')],
    wakes: {
      [ID.todoOwner]: { lastAt: START - 2000, owner: { since: START - 3000, count: 2 }, streak: { since: START - 3000, count: 4 } },
      [ID.todo]: { lastAt: START - 1500, streak: { since: START - 3000, count: 3 } },
    },
    outbox: [{ noticeId: 'watch:wa_m_timer', taskIds: [ID.watchLive], watchId: 'wa_m_timer', text: 'fbtest pending watch notice', owner: true, wake: true }],
  }
}
const byId = (doc, id) => doc.tasks.find((t) => t.id === id)
const lines = (doc, id) => (doc.activity[id] ?? []).map((a) => a.text)

test('TB4-MG-DT-01: migrateV32 maps every v3.2 row (README §6): todo → in_progress (migratedFrom todo, bindings and the owner wake kept), todo steps → in_progress (run, note, workers kept), watching without a live session → a watching task with the same arm, watching with one → split, a fired watch removed, the rest unchanged as kind work', () => {
  const old = v32Board()
  const { doc, report } = migrateV32(structuredClone(old), AT, ids())
  for (const id of [ID.todo, ID.todoOwner, ID.todoProc]) assert.deepEqual([byId(doc, id).kind, byId(doc, id).status, byId(doc, id).migratedFrom], [KIND.work, STATUS.inProgress, 'todo'], id)
  assert.deepEqual(byId(doc, ID.todoProc).procedure.stages.flatMap((s) => s.steps.map((x) => x.status)), [STATUS.inProgress, STATUS.inProgress, 'pending'])
  const e = byId(doc, ID.stepTodo).procedure.stages[0].steps[1]
  assert.deepEqual([e.status, e.run, e.note, e.workers], [STATUS.inProgress, 2, 'fbtest fix it', ['session-fbtest-m-old']], json(e))
  assert.equal(byId(doc, ID.stepTodo).status, STATUS.inProgress)
  const free = byId(doc, ID.watchFree)
  // Its check in flight is cleared by the retirement of script watches in the same start (TB4-MG-SYS-01), not here.
  const armed = ({ attemptId: _attempt, ...arm }) => arm
  const sameArm = armed(old.tasks.find((t) => t.id === ID.watchFree).watch)
  assert.deepEqual([free.kind, free.status, free.title, free.note, armed(free.watch)], [KIND.watching, STATUS.watching, 'fbtest ' + ID.watchFree, 'fbtest note ' + ID.watchFree, sameArm], json(free))
  const live = byId(doc, ID.watchLive)
  const watcher = doc.tasks.find((t) => t.id === live.block?.hook?.taskId)
  assert.deepEqual([live.kind, live.status, live.block.reason, live.block.hook.kind, live.watch], [KIND.work, STATUS.blocked, MIGRATION.splitReason(HOOKS.timer.title), 'dependency', undefined], json(live))
  assert.ok(watcher, 'the new watching task exists')
  assert.deepEqual([watcher.kind, watcher.status, watcher.title, watcher.project_id, watcher.watch], [KIND.watching, STATUS.watching, MIGRATION.splitTitle(HOOKS.timer.title), live.project_id, old.tasks.find((t) => t.id === ID.watchLive).watch])
  assert.ok(!old.tasks.some((t) => t.id === watcher.id), 'a new task id')
  assert.deepEqual(doc.outbox.find((i) => i.watchId === 'wa_m_timer').taskIds, [watcher.id], 'the pending watch notice names the new task')
  assert.deepEqual([byId(doc, ID.fired).status, byId(doc, ID.fired).watch], [STATUS.inProgress, undefined])
  for (const id of [ID.blocked, ID.review, ID.done, ID.dropped]) {
    const { kind, ...rest } = byId(doc, id)
    assert.deepEqual([kind, rest], [KIND.work, old.tasks.find((t) => t.id === id)], id + ' unchanged')
  }
  assert.deepEqual(doc.bindings, old.bindings, 'bindings kept (the live one stays on the work task)')
  assert.deepEqual(doc.wakes, { [ID.todoOwner]: { lastAt: START - 2000, owner: old.wakes[ID.todoOwner].owner }, [ID.todo]: { lastAt: START - 1500 } }, 'streaks reset; lastAt and owner kept')
  assert.deepEqual(doc.watchHooks, old.watchHooks)
  assert.deepEqual(Object.fromEntries(MIGRATION.reportKeys.map((k) => [k, report[k]])), { todo: 3, steps: 3, watching: 1, split: 1, fired: 1, unchanged: 5 }, json(report))
  for (const t of doc.tasks) assert.ok(KIND_STATUSES[t.kind ?? KIND.work].includes(t.status), t.id + ' is a v4 kind/status: ' + t.kind + '/' + t.status)
})

test('TB4-MG-DT-02: one activity line "v4 migration: <from> → <to>" per changed task (todo → in_progress, watching → …, the split pair); none on the unchanged rows', () => {
  const { doc } = migrateV32(v32Board(), AT, ids())
  for (const id of [ID.todo, ID.todoOwner, ID.todoProc]) assert.deepEqual(lines(doc, id).filter((l) => l.startsWith('v4 migration')), [MIGRATION.line('todo', STATUS.inProgress)], id)
  assert.deepEqual(lines(doc, ID.watchLive).filter((l) => l.startsWith('v4 migration')), [MIGRATION.line('watching', STATUS.blocked)])
  const watcher = byId(doc, ID.watchLive).block.hook.taskId
  for (const id of [ID.watchFree, watcher]) {
    const found = lines(doc, id).filter((l) => l.startsWith('v4 migration'))
    assert.ok(found.length === 1 && found[0].startsWith(MIGRATION.linePrefix('watching')), id + ': ' + json(found))
  }
  for (const id of [ID.blocked, ID.review, ID.done, ID.dropped]) assert.deepEqual(lines(doc, id).filter((l) => l.startsWith('v4 migration')), [], id)
})

test('TB4-MG-ST-01: the strict v4 reader accepts the migrated board and refuses a todo work task, a work task in watching and a watching task in in_progress (board-unavailable, nothing written)', async () => {
  const { doc } = migrateV32(v32Board(), AT, ids())
  const good = await memoryBoardStore()
  await good.change(() => ({ doc }))
  assert.equal(good.read().tasks.length, doc.tasks.length)
  for (const [label, bad] of [['todo', { kind: KIND.work, status: 'todo' }], ['work watching', { kind: KIND.work, status: STATUS.watching }], ['watching in_progress', { kind: KIND.watching, status: STATUS.inProgress }], ['no kind, watching', { status: STATUS.watching }]]) {
    const store = await memoryBoardStore()
    const before = store.read()
    const task = { id: 't_m_bad', project_id: 'p_default', title: 'fbtest bad', note: '', version: 1, createdAt: 0, updatedAt: 0, ...bad }
    await assert.rejects(store.change((d) => ({ doc: { ...d, tasks: [task] } })), { code: 'board-unavailable' }, label)
    assert.equal(store.read(), before, label + ': nothing written')
  }
})

test('TB4-MG-ST-02: a migrated board wakes as v4: the todo tasks (in_progress) wake with "it was To do before Task Board v4 …" leading their Why; a status change removes migratedFrom', async (t) => {
  const { doc } = migrateV32(v32Board(), AT, ids())
  const w = await v4World(t, { doc: { ...doc, migration: { from: MIGRATION.from, at: AT } } })
  const mark = w.notices.length
  await w.stop()
  const [text] = w.wakesOf(ID.todo, mark)
  const entry = WAKE.entryOf(text ?? '', ID.todo).join('\n')
  assert.ok(entry.includes('Why: ' + WAKE.migratedTodo), 'the migrated Why: ' + entry)
  assert.ok(WAKE.entryOf(text, ID.watchFree).length === 0, 'the armed watching task is quiet')
  await w.ok({ id: ID.todo, status: STATUS.dropped })
  assert.equal(w.task(ID.todo).migratedFrom, undefined)
})

// ---- migrateBoard: the backup and the stamp (unit, a temporary profile home)
const unitFile = (body) => JSON.stringify({ unit: { name: FILE.v32, version: 1 }, global: body, tables: {} }, null, 2)
function profileHome(t, content) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fbtest-v4-migration-'))
  t.after(() => { for (const f of fs.readdirSync(path.join(home, FILE.dir))) fs.chmodSync(path.join(home, FILE.dir, f), 0o644); fs.rmSync(home, { recursive: true, force: true }) })
  fs.mkdirSync(path.join(home, FILE.dir))
  if (content !== undefined) fs.writeFileSync(path.join(home, FILE.dir, FILE.v32 + FILE.ext), content)
  return { home, ctx: { get: (key) => (key === 'profileContext' ? { home } : undefined) }, files: () => fs.readdirSync(path.join(home, FILE.dir)).sort(), read: (name) => fs.readFileSync(path.join(home, FILE.dir, name)) }
}
test('TB4-MG-ST-03: migrateBoard copies the v3.2 file to a byte-identical .pre-v4-<UTC>.json.bak beside it, leaves the v3.2 file untouched, commits once with migration {from v3_2, at, report, backup}; a second run migrates nothing', async (t) => {
  const bytes = unitFile(v32Board())
  const p = profileHome(t, bytes)
  const store = await memoryBoardStore()
  await migrateBoard(p.ctx, store, () => AT, ids())
  const backups = p.files().filter((f) => FILE.backup.test(f))
  assert.equal(backups.length, 1, json(p.files()))
  assert.ok(p.read(backups[0]).equals(Buffer.from(bytes)), 'the backup is byte-identical')
  assert.ok(p.read(FILE.v32 + FILE.ext).equals(Buffer.from(bytes)), 'the v3.2 file is untouched')
  const { migration, tasks } = store.read()
  assert.deepEqual([migration.from, migration.at, migration.backup, Object.keys(migration.report).sort()], [MIGRATION.from, AT, backups[0], MIGRATION.reportKeys], json(migration))
  assert.equal(tasks.length, v32Board().tasks.length + 1, 'the split adds one task')
  const after = store.read()
  await migrateBoard(p.ctx, store, () => AT + 60_000, ids())
  assert.equal(store.read(), after, 'no second migration')
  assert.deepEqual(p.files().filter((f) => FILE.backup.test(f)), backups, 'no second backup')
})
test('TB4-MG-ST-04: without a v3.2 file the stamp is {from: null, at} and no backup is made', async (t) => {
  const p = profileHome(t)
  const store = await memoryBoardStore()
  await migrateBoard(p.ctx, store, () => AT, ids())
  assert.deepEqual(store.read().migration, { from: null, at: AT })
  assert.deepEqual(p.files(), [])
})
test('TB4-MG-EP-01: a v3.2 file that cannot be copied (unreadable) makes migrateBoard fail: no stamp, no task, no backup, the v3.2 file unchanged', { skip: process.getuid?.() === 0 && 'root reads anything' }, async (t) => {
  const bytes = unitFile(v32Board())
  const p = profileHome(t, bytes)
  fs.chmodSync(path.join(p.home, FILE.dir, FILE.v32 + FILE.ext), 0o000)
  const store = await memoryBoardStore()
  const before = store.read()
  await assert.rejects(migrateBoard(p.ctx, store, () => AT, ids()))
  assert.equal(store.read(), before)
  fs.chmodSync(path.join(p.home, FILE.dir, FILE.v32 + FILE.ext), 0o644)
  assert.deepEqual(p.files(), [FILE.v32 + FILE.ext])
  assert.ok(p.read(FILE.v32 + FILE.ext).equals(Buffer.from(bytes)))
})

// ---- the hosted board
const T = { timeout: WAIT.testMs * 3 }
const storages = (home) => path.join(home, FILE.dir)
const fileIn = (home, name) => path.join(storages(home), name)
const readOrNull = (home, name) => (fs.existsSync(fileIn(home, name)) ? fs.readFileSync(fileIn(home, name)) : null)
/** The hosted fixture: the v3.2 board without its live split binding (the fake target lists no such session). */
const HOSTED = unitFile(v32Board())
const upgraded = scenario('tb-v4-migration', [
  async (boot, f) => {
    fs.mkdirSync(storages(f.home), { recursive: true })
    fs.writeFileSync(fileIn(f.home, FILE.v32 + FILE.ext), HOSTED)
    fs.writeFileSync(fileIn(f.home, FILE.retired + FILE.ext), JSON.stringify({ global: { fbtest: 'retired' } }))
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.board = await tb.board()
    f.stored = JSON.parse(String(readOrNull(f.home, FILE.v4 + FILE.ext))).global
    f.files = fs.readdirSync(storages(f.home))
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.again = JSON.parse(String(readOrNull(f.home, FILE.v4 + FILE.ext))).global
    f.filesAgain = fs.readdirSync(storages(f.home))
    f.v32After = readOrNull(f.home, FILE.v32 + FILE.ext)
  },
])
caseTest('TB4-MG-SYS-01', 'hosted upgrade', 'first start of a v3.2 board: the board shows the migrated tasks (kind on every task), the v4 domain holds migration {from v3_2, at, report, backup}, the .bak beside the v3.2 file is byte-identical, the v3.2 file is kept untouched, the retired v3_1 file is deleted; a restart does not migrate again (same stamp, one backup)', T, async () => {
  const f = await upgraded(); assert.ifError(f.error)
  const tasks = new Map(f.board.tasks.map((x) => [x.id, x]))
  assert.deepEqual([tasks.get(ID.todo)?.status, tasks.get(ID.watchFree)?.kind, tasks.get(ID.watchFree)?.status, tasks.get(ID.done)?.kind], [STATUS.inProgress, KIND.watching, STATUS.watching, KIND.work], json([...tasks.values()].map((x) => [x.id, x.kind, x.status])))
  assert.ok(f.board.tasks.every((x) => x.kind === KIND.work || x.kind === KIND.watching), 'kind on every task')
  assert.equal(f.stored.migration?.from, MIGRATION.from, json(f.stored.migration))
  assert.deepEqual(Object.keys(f.stored.migration.report).sort(), MIGRATION.reportKeys)
  const backups = f.files.filter((x) => FILE.backup.test(x))
  assert.deepEqual(backups, [f.stored.migration.backup], json(f.files))
  assert.ok(readOrNull(f.home, backups[0]).equals(Buffer.from(HOSTED)), 'byte-identical backup')
  assert.ok(f.v32After.equals(Buffer.from(HOSTED)), 'the v3.2 file is untouched')
  assert.ok(!f.files.includes(FILE.retired + FILE.ext), 'the retired v3_1 domain is deleted')
  const { watch: retired } = f.stored.tasks.find((x) => x.id === ID.watchFree)
  assert.deepEqual([f.stored.watchHooks.map((hook) => hook.kind), retired.state, Object.hasOwn(retired, 'attemptId')], [['timer'], 'retired', false], 'its script watch is retired in the same start (script-watch-retired.test.mjs)')
  assert.deepEqual(f.again.migration, f.stored.migration, 'no second migration')
  assert.deepEqual(f.filesAgain.filter((x) => FILE.backup.test(x)), backups, 'no second backup')
})

const unreadable = scenario('tb-v4-migration-unreadable', [
  async (boot, f) => {
    if (process.getuid?.() === 0) return
    fs.mkdirSync(storages(f.home), { recursive: true })
    const file = fileIn(f.home, FILE.v32 + FILE.ext)
    fs.writeFileSync(file, HOSTED)
    fs.chmodSync(file, 0o000)
    try {
      const tb = new Taskboard(await boot(worldOptions()))
      await tb.startManager()
      f.board = await tb.get(ROUTE.board)
      f.tools = await tb.call('visibleTools', { sessionId: tb.manager, names: TOOLS })
    } finally { fs.chmodSync(file, 0o644) }
    f.v32After = readOrNull(f.home, FILE.v32 + FILE.ext)
    f.files = fs.readdirSync(storages(f.home))
  },
])
caseTest('TB4-MG-SYS-02', 'backup impossible', 'a v3.2 file that cannot be copied (unreadable) leaves the board unavailable: GET board is 503 board-unavailable, the manager has no board tool, the v3.2 file is unchanged and no backup exists', T, async (c) => {
  if (process.getuid?.() === 0) { c.skip('root reads anything'); return }
  const f = await unreadable(); assert.ifError(f.error)
  assert.deepEqual([f.board.status, f.board.json?.code], [ROUTE.status.unavailable, 'board-unavailable'], f.board.text)
  assert.deepEqual(f.tools, Object.fromEntries(TOOLS.map((name) => [name, false])))
  assert.ok(f.v32After.equals(Buffer.from(HOSTED)))
  assert.deepEqual(f.files.filter((x) => FILE.backup.test(x)), [])
})

const strict = scenario('tb-v4-migration-strict', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.fresh = await tb.board()
    f.freshStamp = JSON.parse(String(readOrNull(f.home, FILE.v4 + FILE.ext))).global.migration
  },
  async (boot, f) => {
    const file = fileIn(f.home, FILE.v4 + FILE.ext)
    const unit = JSON.parse(fs.readFileSync(file, 'utf8'))
    unit.global.tasks.push({ id: 't_m_stored_todo', kind: KIND.work, project_id: 'p_default', title: 'fbtest stored todo', note: '', status: 'todo', version: 1, createdAt: START, updatedAt: START })
    fs.writeFileSync(file, JSON.stringify(unit))
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.refused = await tb.get(ROUTE.board)
    f.tools = await tb.call('visibleTools', { sessionId: tb.manager, names: TOOLS })
    f.kept = JSON.parse(fs.readFileSync(file, 'utf8')).global.tasks.some((x) => x.id === 't_m_stored_todo')
  },
])
// The contract names no answer for a stored board the reader refuses: it is not served (no 200, no tools) and not repaired.
caseTest('TB4-MG-SYS-03', 'strict reader', 'a fresh v4 board (no v3.2 file) starts empty with migration {from: null, at}; a stored v4 board holding a todo task is refused by the strict reader: the board is not served (GET board is not 200), the manager has no board tool, and the stored file is not repaired', T, async () => {
  const f = await strict(); assert.ifError(f.error)
  assert.deepEqual(f.fresh.tasks, [])
  assert.deepEqual([f.freshStamp?.from, typeof f.freshStamp?.at], [null, 'number'], 'no v3.2 file: only the stamp ' + json(f.freshStamp))
  assert.ok(!ROUTE.success(f.refused.status), 'not served: ' + f.refused.status + ' ' + f.refused.text)
  assert.deepEqual(f.tools, Object.fromEntries(TOOLS.map((name) => [name, false])))
  assert.equal(f.kept, true, 'not repaired')
})