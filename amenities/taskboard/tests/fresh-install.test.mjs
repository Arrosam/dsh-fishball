// V3 destructive alpha upgrade (docs/design/taskboard-v3/README.md "Destructive alpha cutover"; the lead's contract
// "Storage / upgrade"; updated, TBP3 Q10: the board moved to fishball_task_scopes_v3_1 and the v3 domain is retired): a profile whose v3 board was never initialized starts with only the Default Project after the
// old board-owned domain files are deleted (nothing imported, the shared per-session table and other domains left
// alone); a restart wipes nothing and keeps v3 edits; a delete that fails keeps the board unavailable. Two scenario
// homes. Technique: ST (seeded old files → first start → edits → restart), EP (deletable / undeletable). No
// implementation file was read.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { CODE, DSH, FAKE_CORE, FIXTURE, PROJECT, ROUTE, STORE, TOOLS, WAIT } from './system/constants.mjs'
import { Taskboard, json, worldOptions } from './system/world.mjs'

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
caseTest('TBV3-UP-ST-01', 'first start', '(updated, TBP3 Q10) the first start shows only the Default Project with no task, memo, procedure or session; nothing of the old files is imported', T, async () => {
  const f = await upgrade(); assert.ifError(f.error)
  assert.deepEqual(f.first.projects.map((p) => [p.id, p.name, p.parent_project_id, p.project_path]), [[PROJECT.defaultId, PROJECT.defaultName, null, PROJECT.defaultName]], json(f.first.projects))
  assert.deepEqual([f.first.tasks, f.first.memos, f.first.procedures, f.first.defaultProjectId], [[], [], [], PROJECT.defaultId])
})
caseTest('TBV3-UP-ST-01', 'old files', '(updated, TBP3 Q10) the old board-owned domain files, fishball_task_scopes_v3 included, are deleted; taskboard_sessions and an unrelated domain are byte-identical; the v3.1 domain is written', T, async () => {
  const f = await upgrade(); assert.ifError(f.error)
  for (const d of STORE.oldDomains) assert.equal(f.files[d], null, d + ' is deleted')
  for (const d of [STORE.shared, SEED.unrelated]) assert.equal(f.files[d], SEED.body(d), d + ' is untouched')
  assert.ok(f.files[STORE.domain], 'the v3 domain exists')
})
caseTest('TBV3-UP-ST-01', 'restart', 'a restart wipes nothing: the Project and the task created after the upgrade are there, with the same revision', T, async () => {
  const f = await upgrade(); assert.ifError(f.error)
  assert.ok(f.again.projects.some((p) => p.id === f.project.id && p.project_path === f.project.project_path), json(f.again.projects))
  assert.deepEqual(f.again.tasks.map((t) => [t.id, t.project_id]), [[f.task, f.project.id]])
  assert.equal(f.again.revision, f.edited.revision)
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
