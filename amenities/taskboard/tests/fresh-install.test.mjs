// V3 destructive alpha upgrade (docs/design/taskboard-v3/README.md "Destructive alpha cutover"; TBP3 Q10; procedure §0
// P1-A: the board is fishball_task_scopes_v3_2): the old board-owned domain files are deleted, nothing imported, other
// domains left alone; a restart keeps v3 edits; a delete that fails keeps the board unavailable. ST, EP. No
// implementation file was read.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { CODE, DSH, FAKE_CORE, FIXTURE, PROCEDURE, PROJECT, ROUTE, STORE, TOOL, TOOLS, WAIT } from './system/constants.mjs'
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
const T = { timeout: WAIT.testMs * 3 }

const upgrade = scenario('tb-fresh-install', [
  async (boot, f) => {
    seed(f.home, [...STORE.oldDomains, STORE.shared, SEED.unrelated])
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.first = await tb.board()
    f.files = Object.fromEntries([...STORE.oldDomains, STORE.shared, SEED.unrelated, STORE.domain].map((d) => [d, read(f.home, d)]))
    f.project = await tb.createProject(FIXTURE.name('kept'))
    f.task = await tb.addOne(FIXTURE.title('kept'), {}, f.project.id)
    f.edited = await tb.board()
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.again = await tb.board()
  },
])
caseTest('TBV3-UP-ST-01', 'upgrade', '(updated, TBP3 Q10, §0 P1-A) the first start shows only the Default Project with no task, memo, procedure or session (nothing imported); the old board-owned domain files, fishball_task_scopes_v3 and v3_1 included, are deleted; taskboard_sessions and an unrelated domain are byte-identical; the v3.2 domain is written; a restart wipes nothing (the Project and task created after the upgrade, the same revision)', T, async () => {
  const f = await upgrade(); assert.ifError(f.error)
  assert.deepEqual(f.first.projects.map((p) => [p.id, p.name, p.parent_project_id, p.project_path]), [[PROJECT.defaultId, PROJECT.defaultName, null, PROJECT.defaultName]], json(f.first.projects))
  assert.deepEqual([f.first.tasks, f.first.memos, f.first.procedures, f.first.defaultProjectId], [[], [], [], PROJECT.defaultId])
  for (const d of STORE.oldDomains) assert.equal(f.files[d], null, d + ' is deleted')
  for (const d of [STORE.shared, SEED.unrelated]) assert.equal(f.files[d], SEED.body(d), d + ' is untouched')
  assert.ok(f.files[STORE.domain], 'the v3 domain exists')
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
caseTest('TBPS-R-12', 'P2c legacy steps', 'P2c: a stored board whose steps carry no autoJudge or run (A done, B todo, C pending) reads autoJudge "" on every step and run 1 on A and B; a redo of A rewinds B (which ran) to pending, and B\'s next opening reads run 2', T, async () => {
  const f = await legacy(); assert.ifError(f.error)
  assert.deepEqual(f.left, [], 'precondition: the stored steps carry none of ' + LEGACY.fields.join(', '))
  const steps = stepsOf(f.read)
  assert.deepEqual(Object.fromEntries(Object.entries(steps).map(([n, s]) => [n, [s.status, s.autoJudge]])), { A: [PROCEDURE.status.done, ''], B: [PROCEDURE.status.todo, ''], C: [PROCEDURE.status.pending, ''] }, json(f.read.procedure))
  assert.deepEqual([steps.A.run, steps.B.run], [1, 1], 'run 1 on every opened step')
  assert.equal(f.redo?.ok, true, 'the redo of A: ' + json(f.redo))
  assert.deepEqual([stepsOf(f.after).B.status, stepsOf(f.after).B.run], [PROCEDURE.status.todo, 2], json(f.after.procedure))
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