// V3 destructive alpha upgrade (docs/design/taskboard-v3/README.md "Destructive alpha cutover"; TBP3 Q10; procedure §0
// P1-A): the old board-owned domain files are deleted, nothing imported, other domains left alone; a restart keeps the
// edits; a delete that fails keeps the board unavailable. Updated, Task Board v4 (§6, the lead's precise requirements):
// the board lives in fishball_task_scopes_v4; the v3.2 file is not retired: it is copied to a byte-identical .bak and
// never deleted or modified (its migration rows are covered in depth elsewhere). ST, EP.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { CODE, DSH, FAKE_CORE, FIXTURE, KIND, PROCEDURE, PROJECT, RETIRED_STATUS, ROUTE, STATUS, STORE, TOOL, TOOLS, WAIT } from './system/constants.mjs'
import { Taskboard, json, worldOptions } from './system/world.mjs'
import { finish, stepsOf, stepIdOf, taskWith } from './system/procedures.mjs'

/** Test data: what the seeded files hold, and a domain no board owns. */
const SEED = Object.freeze({ body: (domain) => JSON.stringify({ fbtest: 'old ' + domain, global: { tasks: [{ id: FIXTURE.oldId(1), title: 'fbtest old task' }] } }), unrelated: 'fbtest_unrelated' })
/** macOS's user-immutable flag makes an unlink fail for the owner too (the fail-closed row runs only where it exists). */
const IMMUTABLE = Object.freeze({ tool: '/usr/bin/chflags', on: 'uchg', off: 'nouchg' })
const fileOf = (home, domain) => path.join(home, DSH.storagesDir, domain + DSH.json)
function seed(home, domains) {
  fs.mkdirSync(path.join(home, DSH.storagesDir), { recursive: true })
  for (const domain of domains) fs.writeFileSync(fileOf(home, domain), SEED.body(domain))
}
const read = (home, domain) => (fs.existsSync(fileOf(home, domain)) ? fs.readFileSync(fileOf(home, domain), 'utf8') : null)
/** The v3.2 backups beside the v3.2 file (STORE.v32Backup's names). */
const backups = (home) => fs.readdirSync(path.join(home, DSH.storagesDir)).filter((name) => STORE.v32Backup.test(name)).sort()
const storedMigration = (home) => JSON.parse(read(home, STORE.domain)).global.migration
const T = { timeout: WAIT.testMs * 3 }

const upgrade = scenario('tb-fresh-install', [
  async (boot, f) => {
    seed(f.home, [...STORE.oldDomains, STORE.shared, SEED.unrelated])
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.first = await tb.board()
    f.files = Object.fromEntries([...STORE.oldDomains, STORE.shared, SEED.unrelated, STORE.domain, STORE.v32].map((d) => [d, read(f.home, d)]))
    f.migration = storedMigration(f.home)
    f.backups = backups(f.home)
    f.project = await tb.createProject(FIXTURE.name('kept'))
    f.task = await tb.addOne(FIXTURE.title('kept'), {}, f.project.id)
    f.edited = await tb.board()
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.again = await tb.board()
    f.migrationAgain = storedMigration(f.home)
  },
])
caseTest('TBV3-UP-ST-01', 'upgrade', '(updated, v4) with no v3.2 file the first start shows only the Default Project with no task, memo, procedure or session (nothing imported); the old board-owned domain files, fishball_task_scopes_v3 and v3_1 included, are deleted; taskboard_sessions and an unrelated domain are byte-identical; ' + STORE.domain + ' is written with migration {from: null, at} and no backup is made; a restart wipes nothing (the Project and task created after the upgrade, the same revision, the same stamp)', T, async () => {
  const f = await upgrade(); assert.ifError(f.error)
  assert.deepEqual(f.first.projects.map((p) => [p.id, p.name, p.parent_project_id, p.project_path]), [[PROJECT.defaultId, PROJECT.defaultName, null, PROJECT.defaultName]], json(f.first.projects))
  assert.deepEqual([f.first.tasks, f.first.memos, f.first.procedures, f.first.defaultProjectId], [[], [], [], PROJECT.defaultId])
  for (const d of STORE.oldDomains) assert.equal(f.files[d], null, d + ' is deleted')
  for (const d of [STORE.shared, SEED.unrelated]) assert.equal(f.files[d], SEED.body(d), d + ' is untouched')
  assert.ok(f.files[STORE.domain], 'the v4 domain exists')
  assert.deepEqual([f.files[STORE.v32], f.backups], [null, []], 'no v3.2 file is made and nothing is backed up')
  assert.deepEqual([f.migration?.from, Number.isFinite(f.migration?.at)], [null, true], 'the migration stamp: ' + json(f.migration))
  assert.deepEqual(f.migrationAgain, f.migration, 'a restart keeps the stamp')
  assert.ok(f.again.projects.some((p) => p.id === f.project.id && p.project_path === f.project.project_path), json(f.again.projects))
  assert.deepEqual(f.again.tasks.map((t) => [t.id, t.project_id]), [[f.task, f.project.id]])
  assert.equal(f.again.revision, f.edited.revision)
})

// TBPS-R-01 (P1-A, the owner: no backward compatibility in alpha): a staging board in fishball_task_scopes_v3_1 whose
// procedure steps use the old `state` field ('open', 'review' with a pending review record) and blockedReason
// next_step / step_review is deleted on first start like the v3 wipe, never read.
/** Test data: the staging board's shape (a stored domain's {global: board}). */
const STAGING = Object.freeze({
  domain: 'fishball_task_scopes_v3_1',
  body: () => JSON.stringify({ global: {
    revision: 7, defaultProjectId: PROJECT.defaultId, projects: [{ id: PROJECT.defaultId, name: PROJECT.defaultName, parent_project_id: null }], memos: [], procedures: [], bindings: [], outbox: [],
    tasks: [
      { id: FIXTURE.oldId(11), project_id: PROJECT.defaultId, title: 'fbtest staging gate', status: 'blocked', blockedReason: 'next_step', version: 3,
        procedure: { source: null, name: 'fbtest staging', stage: 1, complete: false, stages: [{ steps: [{ id: 'ps_fbtest_old_a', name: 'A', instruction: '', review: false, state: 'done' }] }, { steps: [{ id: 'ps_fbtest_old_b', name: 'B', instruction: '', review: false, state: 'open' }] }] } },
      { id: FIXTURE.oldId(12), project_id: PROJECT.defaultId, title: 'fbtest staging review', status: 'blocked', blockedReason: 'step_review', version: 4,
        procedure: { source: null, name: 'fbtest staging', stage: 0, complete: false, stages: [{ steps: [{ id: 'ps_fbtest_old_r', name: 'R', instruction: '', review: true, state: 'review', review_record: { id: 'r_fbtest_old', whatToReview: 'fbtest', howToVerify: 'fbtest' } }] }] } },
    ],
  } }),
})
const staging = scenario('tb-fresh-install-staging', [
  async (boot, f) => {
    fs.mkdirSync(path.join(f.home, DSH.storagesDir), { recursive: true })
    fs.writeFileSync(fileOf(f.home, STAGING.domain), STAGING.body())
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.first = await tb.board()
    f.files = { old: read(f.home, STAGING.domain), current: read(f.home, STORE.domain) }
    f.task = await tb.addOne(FIXTURE.title('after the wipe'))
    f.edited = await tb.board()
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.again = await tb.board()
  },
])
caseTest('TBPS-R-01', 'staging board wiped', 'P1-A: a staging board in ' + STAGING.domain + ' (old step state open / review, next_step / step_review) is deleted on first start: the board starts empty (Default Project only), nothing thrown, the tools and the board route work, ' + STORE.domain + ' is written; a restart wipes nothing', T, async () => {
  const f = await staging(); assert.ifError(f.error)
  assert.deepEqual([f.first.projects.map((p) => p.id), f.first.tasks, f.first.procedures], [[PROJECT.defaultId], [], []], json(f.first))
  assert.deepEqual([f.files.old, Boolean(f.files.current)], [null, true], 'the staging domain is deleted, the new one written')
  assert.deepEqual(f.edited.tasks.map((t) => t.id), [f.task])
  assert.deepEqual([f.again.tasks.map((t) => t.id), f.again.revision], [[f.task], f.edited.revision], 'a restart wipes nothing')
})

// P2c (the review findings, 2026-12-07): a v3_2 board stored before the procedure auto-judge has steps without autoJudge
// and run. It reads with autoJudge '' on every step and run 1 on every step ever opened; a rewound step that ran reopens
// with run 2. The legacy board is the real board of a first boot with those fields removed from its stored file.
const LEGACY = Object.freeze({ fields: Object.freeze(['autoJudge', 'run', 'note', 'handoff']) })
function stripLegacy(home) {
  const file = fileOf(home, STORE.domain)
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
  const stepsIn = (board) => [...(board?.tasks ?? []).map((t) => t.procedure?.stages), ...(board?.procedures ?? []).map((p) => p.stages)].flatMap((stages) => (stages ?? []).flatMap((s) => s.steps ?? []))
  for (const step of stepsIn(doc.global)) for (const k of LEGACY.fields) delete step[k]
  fs.writeFileSync(file, JSON.stringify(doc))
  const stored = stepsIn(JSON.parse(fs.readFileSync(file, 'utf8')).global)
  return LEGACY.fields.filter((k) => stored.some((step) => Object.hasOwn(step, k)))
}
const legacy = scenario('tb-fresh-install-legacy', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.task = await taskWith(tb, 'legacy', [['A'], ['B'], ['C']])
    await finish(tb, f.task, 'A')
  },
  async (boot, f) => {
    f.left = stripLegacy(f.home)
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.read = await tb.task(f.task)
    f.redo = await tb.tool(TOOL.step, { taskId: f.task, stepId: stepIdOf(f.read, 'A'), action: PROCEDURE.step.redo })
    await finish(tb, f.task, 'A')
    f.after = await tb.task(f.task)
  },
])
caseTest('TBPS-R-12', 'P2c legacy steps', 'P2c: a stored board whose steps carry no autoJudge or run (A done, B in_progress (v4: no todo), C pending) reads autoJudge "" on every step and run 1 on A and B; a redo of A rewinds B (which ran) to pending, and B\'s next opening reads run 2', T, async () => {
  const f = await legacy(); assert.ifError(f.error)
  assert.deepEqual(f.left, [], 'precondition: the stored steps carry none of ' + LEGACY.fields.join(', '))
  const steps = stepsOf(f.read)
  assert.deepEqual(Object.fromEntries(Object.entries(steps).map(([n, s]) => [n, [s.status, s.autoJudge]])), { A: [PROCEDURE.status.done, ''], B: [PROCEDURE.status.inProgress, ''], C: [PROCEDURE.status.pending, ''] }, json(f.read.procedure))
  assert.deepEqual([steps.A.run, steps.B.run], [1, 1], 'run 1 on every opened step')
  assert.equal(f.redo?.ok, true, 'the redo of A: ' + json(f.redo))
  assert.deepEqual([stepsOf(f.after).B.status, stepsOf(f.after).B.run], [PROCEDURE.status.inProgress, 2], json(f.after.procedure))
})

// v4 §6 cutover: the v3.2 board is kept and backed up, never retired. Test data: a v3.2 file in the single layout with
// one todo task (the smallest board that migrates), and the retired domains beside it.
const V32 = Object.freeze({
  taskId: FIXTURE.oldId(32),
  body: () => JSON.stringify({ unit: { name: STORE.v32, version: 1 }, global: {
    revision: 5, projects: [{ id: PROJECT.defaultId, name: PROJECT.defaultName, parent_project_id: null }], procedures: [], memos: [], bindings: [],
    wakes: {}, activity: {}, watchHooks: [], receipts: [], outbox: [], stops: null, heldStop: null, paused: null, updater: { model: null },
    timeZone: null, deletion: null, closing: null, deletions: [], reset: null,
    tasks: [{ id: FIXTURE.oldId(32), project_id: PROJECT.defaultId, title: 'fbtest v3.2 todo', note: '', status: RETIRED_STATUS.todo, version: 2, createdAt: 1, updatedAt: 1 }],
  }, tables: {} }),
})
const cutover = scenario('tb-fresh-install-v4', [
  async (boot, f) => {
    seed(f.home, STORE.oldDomains)
    f.seeded = V32.body()
    fs.writeFileSync(fileOf(f.home, STORE.v32), f.seeded)
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.first = await tb.board()
    f.files = Object.fromEntries([...STORE.oldDomains, STORE.v32].map((d) => [d, read(f.home, d)]))
    f.backups = backups(f.home)
    f.backupBytes = f.backups.map((name) => fs.readFileSync(path.join(f.home, DSH.storagesDir, name), 'utf8'))
    f.migration = storedMigration(f.home)
    f.edited = (await tb.ok(TOOL.update, { id: V32.taskId, status: STATUS.dropped })).revision
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.again = await tb.board()
    f.v32Again = read(f.home, STORE.v32)
    f.backupsAgain = backups(f.home)
    f.migrationAgain = storedMigration(f.home)
  },
])
caseTest('TBV4-UP-ST-01', 'v3.2 kept', 'v4 §6: with a v3.2 file the first start copies it to exactly one ' + STORE.v32 + '.pre-v4-<YYYYMMDDTHHMMSSZ>.json.bak holding the same bytes, leaves the v3.2 file byte-identical, still deletes the retired domains, and migrates its todo task to in_progress (kind work) with migration {from: "v3_2", backup: that name}; a restart migrates nothing again: no new backup, the same stamp, the v3.2 file untouched, and the edit made under v4 (dropped) kept', T, async () => {
  const f = await cutover(); assert.ifError(f.error)
  assert.equal(f.backups.length, 1, 'one backup: ' + json(f.backups))
  assert.equal(f.backupBytes[0], f.seeded, 'the backup holds the v3.2 bytes')
  assert.equal(f.files[STORE.v32], f.seeded, 'the v3.2 file is untouched')
  for (const d of STORE.oldDomains) assert.equal(f.files[d], null, d + ' is deleted')
  const task = f.first.tasks.find((t) => t.id === V32.taskId)
  assert.deepEqual([task?.kind, task?.status], [KIND.work, STATUS.inProgress], 'todo → in_progress: ' + json(task))
  assert.deepEqual([f.migration?.from, f.migration?.backup, Number.isFinite(f.migration?.at)], ['v3_2', f.backups[0], true], json(f.migration))
  assert.deepEqual([f.backupsAgain, f.migrationAgain, f.v32Again], [f.backups, f.migration, f.seeded], 'a restart migrates nothing again')
  assert.deepEqual([f.again.tasks.find((t) => t.id === V32.taskId)?.status, f.again.revision], [STATUS.dropped, f.edited], 'the v4 edit is kept')
})

const immutable = process.platform === 'darwin' && fs.existsSync(IMMUTABLE.tool)
const blocked = scenario('tb-fresh-install-blocked', [
  async (boot, f) => {
    if (!immutable) return
    seed(f.home, STORE.oldDomains)
    const locked = fileOf(f.home, STORE.oldDomains.at(-1))
    execFileSync(IMMUTABLE.tool, [IMMUTABLE.on, locked])
    try {
      const tb = new Taskboard(await boot(worldOptions()))
      await tb.startManager()
      f.board = await tb.get(ROUTE.board)
      f.del = await tb.post(PROJECT.route, { id: PROJECT.missingId })
      f.tools = await tb.call('visibleTools', { sessionId: tb.manager, names: TOOLS })
    } finally { execFileSync(IMMUTABLE.tool, [IMMUTABLE.off, locked]) }
  },
])
caseTest('TBV3-UP-EP-01', 'undeletable old file', 'an old board file that cannot be deleted leaves the board unavailable: GET board and POST project/delete answer 503 board-unavailable and the manager has no board tool', T, async (c) => {
  if (!immutable) { c.skip('needs ' + IMMUTABLE.tool); return }
  const f = await blocked(); assert.ifError(f.error)
  for (const r of [f.board, f.del]) assert.deepEqual([r.status, r.json?.code], [ROUTE.status.unavailable, CODE.unavailable], r.text)
  assert.deepEqual(f.tools, Object.fromEntries(TOOLS.map((n) => [n, false])))
})