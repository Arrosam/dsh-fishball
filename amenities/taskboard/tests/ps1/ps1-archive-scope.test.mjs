// Archive and starts beyond one Project and one moment (lead, 2026-12-23), written by the test subagent from the
// requirements only. F1: a Project whose session is already archived is started by nothing: its repeated create is
// refused project-archived and recovery passes it by until it is unarchived. F2: while the start of a bound child runs,
// the delete confirm of its parent and grandparent, and archive, unarchive and delete confirm of the child itself, are
// refused project-session-unavailable; a start that has not bound, or of an unrelated Project, blocks no delete. Archive and
// unarchive reach one Project alone (2026-12-24, project-reclaim.test.mjs). An archive still in core is ps1-archive-inflight.test.mjs.
// Level: the real store and service over ps1/world.mjs. Techniques: decision tables (standing x repeated create; running
// start x refused Project x how it ends), EP of starts that do not block, state transitions (unarchive, settle).
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { PS1_DEFAULTS, clone, coreAnswer, domainWithProjects, json, openPs1, ps1FakeCore, refused, standingRecord } from './world.mjs'

const WAIT = Object.freeze({ untilMs: 5_000, pollMs: 2 })
const { status: STATUS, handoff: HANDOFF } = PS1_DEFAULTS
const CODE = Object.freeze({ archived: 'project-archived', unavailable: 'project-session-unavailable' })
const SETTLES = Object.freeze({ admitted: true, briefAdmitted: true })
const record = (name, status, state, parent = null) => standingRecord({ id: 'p_fbtest_scope_' + name, status, state, parent })
/** A board over `records` whose core already holds the sessions of `archived` as archived. */
function open(t, records, archived = []) {
  const core = ps1FakeCore()
  for (const project of archived) core.ps1.archived.add(project.projectSessionId)
  return openPs1(t, { core, domain: domainWithProjects(records) })
}
const ensured = (w, from = 0) => w.calls().ensure.slice(from).map((call) => call.request.projectId).sort()
/** `run` makes no ensure, archive or unarchive call and no board write. */
async function withoutEffect(w, label, run) {
  const counts = () => { const { ensure, archive, unarchive } = w.calls(); return [ensure.length, archive.length, unarchive.length] }
  const [doc, before] = [w.domain.doc(), counts()]
  const out = await run()
  assert.deepEqual(counts(), before, label + ': no ensure, archive or unarchive call')
  assert.equal(w.domain.doc(), doc, label + ': no board write, so no claim')
  return out
}

// ------------------------------------------------------------------------------------------------ F1: already archived
/** Main repeats the create that made `project`: the same request id and arguments. */
const repeatCreate = (w, { name, icon, brief: { goal, criteria, background }, projectHandoff: { requestId } }) => w.project({ action: 'create', name, icon, goal, criteria, background }, { requestId })
for (const [status, state] of [[STATUS.starting, HANDOFF.bound], [STATUS.active, HANDOFF.queued], [STATUS.startFailed, HANDOFF.bound], [STATUS.startFailed, HANDOFF.queued], [STATUS.startFailed, HANDOFF.admitted]]) {
  test('PS1-ARCHIVED-REPEAT-DT-01 the repeated create of an archived ' + status + '+' + state + ' Project is refused project-archived with no ensure and no write; after unarchive the same call starts it', async (t) => {
    const project = record('repeat', status, state)
    const w = await open(t, [project], [project])
    refused(await withoutEffect(w, 'archived', () => repeatCreate(w, project)), CODE.archived)
    assert.equal((await w.unarchive(project.id))?.ok, true, 'precondition: unarchived')
    const out = await repeatCreate(w, project)
    assert.deepEqual([out?.ok, out?.project?.id, w.stored(project.id).projectSessionStatus], [true, project.id, STATUS.active], json(out))
    assert.deepEqual(ensured(w), [project.id], 'one ensure')
  })
}
test('PS1-ARCHIVED-REPEAT-DT-02 the repeated create of an archived active+admitted Project still answers that Project, starting and writing nothing', async (t) => {
  const project = record('settled', STATUS.active, HANDOFF.admitted)
  const w = await open(t, [project], [project])
  const out = await withoutEffect(w, 'settled', () => repeatCreate(w, project))
  assert.deepEqual([out?.ok, out?.project?.id, out?.project?.archived], [true, project.id, true], json(out))
})
const INTERRUPTED = Object.freeze([[STATUS.starting, HANDOFF.bound], [STATUS.active, HANDOFF.queued]])
const interrupted = (prefix) => INTERRUPTED.map(([status, state]) => record(prefix + '_' + state, status, state))
const idsOf = (projects) => projects.map((project) => project.id).sort()
for (const hook of ['recoverProjects', 'recoverDeletion']) {
  test('PS1-ARCHIVED-RECOVER-ST-01 ' + hook + ' after a cold start passes by interrupted Projects (starting+bound, active+queued) whose session is archived, and recovers the others; once unarchived, the next recovery continues them', async (t) => {
    const [archived, others] = [interrupted('archived'), interrupted('other')]
    const w = await open(t, [...archived, ...others], archived)
    w.core.ps1.ensure = [() => SETTLES]
    await w[hook]()
    assert.deepEqual(ensured(w), idsOf(others), 'only the others are ensured')
    for (const project of archived) assert.deepEqual(w.stored(project.id), project, project.id + ': record unchanged')
    await withoutEffect(w, 'only archived ones left', () => w[hook]())
    for (const project of archived) assert.equal((await w.unarchive(project.id))?.ok, true, 'precondition: unarchived')
    const from = w.calls().ensure.length
    await w[hook]()
    assert.deepEqual(ensured(w, from), idsOf(archived), 'recovered after unarchive')
  })
}

// ------------------------------------------------------------------------------- F2: a descendant's start is running
const GRAND = record('grand', STATUS.active, HANDOFF.admitted)
const PARENT = record('parent', STATUS.active, HANDOFF.admitted, GRAND.id)
const OUTSIDE = record('outside', STATUS.startFailed, HANDOFF.bound)
const failedChild = (state) => record('child', STATUS.startFailed, state, PARENT.id)
const retry = (w, child) => w.startRoute({ projectId: child.id })
const firstStart = (w) => w.create('fbtest scope new child', { parent_project_id: PARENT.id }, { requestId: 'fbtest-scope-first' })
/** The starts that are bound while they run: the stored child before it (none: this start creates it). */
const BOUND_STARTS = Object.freeze([
  { by: 'the owner\'s Retry of a start-failed+bound child', child: failedChild(HANDOFF.bound), start: retry },
  { by: 'the manager\'s start of a start-failed+bound child', child: failedChild(HANDOFF.bound), start: (w, child) => w.start({ id: child.id }) },
  { by: 'a Retry that has bound a child failed before binding', child: failedChild(HANDOFF.failed), start: retry },
  { by: 'a child\'s first start that has bound', start: firstStart },
])
const ENDS = Object.freeze([
  { ends: 'succeeds', plan: { action: 'waitAfterBind' }, status: STATUS.active },
  { ends: 'fails', plan: { action: 'reject', hold: true, afterBind: true, code: 'fbtest-scope-start-failed' }, status: STATUS.startFailed },
])
/** Run `start` until core holds its ensure; answers the started Project's id and how to let it end. */
async function running(t, { child, start }, plan) {
  const w = await open(t, [GRAND, PARENT, OUTSIDE, ...(child ? [child] : [])])
  w.core.ps1.ensure = [plan]
  const started = start(w, child)
  assert.ok(await until(() => w.core.held.length === 1, WAIT.untilMs, WAIT.pollMs), 'precondition: the start waits in core')
  const [{ request: { projectId: id } }] = w.calls().ensure
  return { w, id, end: async () => { w.core.release(1); return started } }
}
const confirmDelete = async (w, id) => {
  const { preview } = await w.service.deleteProject({ id })
  return () => coreAnswer(() => w.service.deleteProject({ id, confirm_token: preview.confirm_token }))
}
/** `actions`, then the delete of `id` work. */
async function assertAllWork(w, id, label, actions = []) {
  for (const action of actions) { const out = await w[action](id); assert.equal(out?.ok, true, label + ', ' + action + ': ' + json(out)) }
  const out = await (await confirmDelete(w, id))()
  assert.equal(out?.ok, true, label + ', delete: ' + json(out))
  assert.equal(w.stored(id), null, label + ': deleted')
}
for (const { by, ...started } of BOUND_STARTS) for (const { ends, plan, status } of ENDS) for (const target of ['parent', 'grandparent', 'the child itself']) {
  // Archive and unarchive of an ancestor do not reach the child's session.
  const actions = target === 'the child itself' ? ['archive', 'unarchive'] : []
  test('PS1-ARCHIVE-SUBTREE-DT-01 while ' + by + ' runs, ' + [...actions, 'delete confirm'].join(', ') + ' of ' + target + ' refused project-session-unavailable with no core call, claim or write; once it ' + ends + ' they work', async (t) => {
    const { w, id, end } = await running(t, started, plan)
    assert.equal(w.stored(id).projectHandoff.state, HANDOFF.bound, 'precondition: the child is bound')
    const targetId = { parent: PARENT.id, grandparent: GRAND.id }[target] ?? id
    const confirm = await confirmDelete(w, targetId)
    for (const [label, attempt] of [...actions.map((action) => [action, () => w[action](targetId)]), ['delete confirm', confirm]]) {
      const out = await withoutEffect(w, label, attempt)
      assert.deepEqual([label, out?.ok, out?.code], [label, false, CODE.unavailable], json(out))
    }
    await end()
    assert.equal(w.stored(id).projectSessionStatus, status, 'precondition: the start ' + ends)
    await assertAllWork(w, targetId, 'after the start', actions)
  })
}
/** Starts that block nothing above PARENT: the plan holds them before core binds, or they are elsewhere. */
const FREE_STARTS = Object.freeze([
  { by: 'a child\'s first start that has not bound', start: firstStart, plan: { action: 'wait' }, survives: false },
  { by: 'a Retry that has not bound a child failed before binding', child: failedChild(HANDOFF.failed), start: retry, plan: { action: 'wait' }, survives: false },
  { by: 'an unrelated Project\'s bound start', start: (w) => w.startRoute({ projectId: OUTSIDE.id }), plan: { action: 'waitAfterBind' }, survives: true },
])
for (const { by, plan, survives, ...started } of FREE_STARTS) for (const [target, targetId] of [['parent', PARENT.id], ['grandparent', GRAND.id]]) {
  test('PS1-ARCHIVE-SUBTREE-EP-01 ' + by + ' does not block the delete of the ' + target + '; afterwards only an unrelated Project is still there', async (t) => {
    const { w, id, end } = await running(t, started, plan)
    const before = clone(w.stored(id))
    assert.ok(before, 'precondition: the started Project is stored')
    await assertAllWork(w, targetId, 'during the start')
    await end()
    assert.equal(w.stored(id)?.projectSessionStatus, survives ? STATUS.active : undefined, 'the started Project after its start ended')
  })
}
