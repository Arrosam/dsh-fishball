// TBP3 procedure library (docs/design/taskboard-procedure/README.md §1, §3, §2.6 "Project folders", §5; the owner's
// answers Q2, Q9; the lead's fixed names of 2026-12-05): create / list / update / delete through taskboard_procedure
// and the owner route, the bounds of a procedure, unique names per scope, the 100-per-board ceiling, availability by
// Project ancestry, the three ways a task starts (library, temporary, none), copy on use, taskboard_update's procedure
// before work starts, and Project deletion removing the procedures it owns. Techniques: BVA (Q9 bounds, the ceiling),
// EP (scopes, procedure sources, tool vs route), DT (name collisions; update procedure × task history), ST (library
// edit / delete after use). No implementation file was read.
import assert from 'node:assert/strict'
import { FIXTURE, OWNER, PROCEDURE, PROJECT, ROUTE, STATUS, TARGET, TOOL, codePoints } from './system/constants.mjs'
import { inputs, refusedWith, row, worker } from './system/cases.mjs'
import { backToTodo, refusedRoute } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { MISSING_PROCEDURE, bodyOf, createProcedure, idsOf, listed, procedureRoute, procedureTask, procedureTool, stagesOf, staff, stepOf, stepsOf } from './system/procedures.mjs'

const world = sharedWorld('tb-procedure-library')
const { action, code, field, limit, state } = PROCEDURE
/** Test data: the smallest procedure (one stage of one step). */
const ONE = Object.freeze([['A']])
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const sorted = (list) => [...list].sort()
const namesOf = (stages) => stages.map((s) => s.steps.map((x) => x.name))
const create = (tb, body, extra = {}) => procedureTool(tb, { action: action.create, ...body, ...extra })
const remove = (tb, id) => procedureTool(tb, { action: action.delete, id })
/** A refusal names `expected` or a member inside it (e.g. stages[0].steps). */
function refusedAt(out, refusal, expected) {
  refusedWith(out, refusal)
  const f = String(out.field)
  assert.ok(f === expected || f.startsWith(expected + '[') || f.startsWith(expected + '.'), 'field ' + expected + ': ' + json(out))
}

// ================================================================= the library through the tool and the owner route (UC)
row(world, 'TBPR-UC-01', 'tool', 'create (padded name) answers a pr_ procedure, global, version 1, the trimmed name, and raises the revision; list and GET board carry it with scope null and tasks_using 0; update with its version renames it (version 2), the same update again is stale and writes nothing, a stages update replaces them whole (version 3); delete answers {deleted, tasks_using 0}, list then misses it and a second delete is PROCEDURE_NOT_FOUND', async (tb) => {
  const body = bodyOf('crud', [['A', 'B'], ['C']])
  const before = (await tb.read()).revision
  const p = await createProcedure(tb, { ...body, name: '  ' + body.name + '  ' })
  assert.ok(String(p.id).startsWith(PROCEDURE.idPrefix), json(p))
  assert.deepEqual([p.name, p.project_id ?? null, p.version, namesOf(p.stages)], [body.name, null, 1, [['A', 'B'], ['C']]], json(p))
  assert.ok((await tb.read()).revision > before, 'a library change raises the revision')
  for (const [where, list] of [['list', await listed(tb)], ['GET board', (await tb.board()).procedures]]) {
    const e = (list ?? []).find((x) => x.id === p.id)
    assert.deepEqual([e?.name, e?.[PROCEDURE.scope], e?.[PROCEDURE.tasksUsing]], [body.name, null, 0], where + ': ' + json(e))
  }
  const renamed = FIXTURE.name('crud renamed')
  const v2 = (await tb.ok(TOOL.procedure, { action: action.update, id: p.id, expectedVersion: 1, name: renamed })).procedure
  assert.deepEqual([v2.id, v2.name, v2.version, v2.stages], [p.id, renamed, 2, p.stages], json(v2))
  const revision = (await tb.read()).revision
  refusedWith(await procedureTool(tb, { action: action.update, id: p.id, expectedVersion: 1, name: FIXTURE.name('crud stale') }), code.stale)
  assert.equal((await tb.read()).revision, revision, 'a stale update writes nothing')
  const v3 = (await tb.ok(TOOL.procedure, { action: action.update, id: p.id, expectedVersion: 2, stages: stagesOf([['X']]) })).procedure
  assert.deepEqual([v3.version, v3.name, namesOf(v3.stages)], [3, renamed, [['X']]], json(v3))
  const out = await tb.ok(TOOL.procedure, { action: action.delete, id: p.id })
  assert.deepEqual([out[PROCEDURE.deleted], out[PROCEDURE.tasksUsing]], [p.id, 0], json(out))
  assert.ok(!idsOf(await listed(tb)).includes(p.id), 'list misses the deleted procedure')
  refusedWith(await remove(tb, p.id), code.notFound)
})
row(world, 'TBPR-UC-02', 'owner route', 'POST procedure: create in a Project 200 (project_id; list scope {project_id, project_path}); update 200 (version 2); the same update again 409 stale; stages [] 400 invalid-input; update / delete of an unknown id 404 PROCEDURE_NOT_FOUND; delete 200 {deleted, tasks_using 0}', async (tb) => {
  const project = await tb.createProject(FIXTURE.name('route owner'))
  const body = bodyOf('route', ONE)
  const created = await procedureRoute(tb, { action: action.create, ...body, project_id: project.id })
  assert.equal(created.status, ROUTE.status.ok, created.text)
  const p = created.json?.procedure
  assert.deepEqual([p?.project_id, p?.name, p?.version], [project.id, body.name, 1], created.text)
  const e = (await listed(tb, project.id)).find((x) => x.id === p.id)
  assert.deepEqual(e?.[PROCEDURE.scope], { project_id: project.id, project_path: project.project_path }, json(e))
  const updated = await procedureRoute(tb, { action: action.update, id: p.id, expectedVersion: 1, name: FIXTURE.name('route renamed') })
  assert.deepEqual([updated.status, updated.json?.procedure?.version], [ROUTE.status.ok, 2], updated.text)
  refusedRoute(await procedureRoute(tb, { action: action.update, id: p.id, expectedVersion: 1, name: FIXTURE.name('route stale') }), ROUTE.status.conflict, code.stale)
  refusedRoute(await procedureRoute(tb, { action: action.create, ...bodyOf('route empty', []) }), ROUTE.status.badRequest, code.invalidInput)
  refusedRoute(await procedureRoute(tb, { action: action.update, id: MISSING_PROCEDURE, expectedVersion: 1, name: FIXTURE.name('route missing') }), ROUTE.status.notFound, code.notFound)
  refusedRoute(await procedureRoute(tb, { action: action.delete, id: MISSING_PROCEDURE }), ROUTE.status.notFound, code.notFound)
  const deleted = await procedureRoute(tb, { action: action.delete, id: p.id })
  assert.deepEqual([deleted.status, deleted.json?.[PROCEDURE.deleted], deleted.json?.[PROCEDURE.tasksUsing]], [ROUTE.status.ok, p.id, 0], deleted.text)
})

// ================================================================= Q9 bounds (BVA)
const tooLong = 'n'.repeat(limit.name + 1)
const stepWith = (extra) => [[{ ...stepOf('A'), ...extra }]]
/** [label, make(body), the field named]: each refused invalid-input, nothing written. */
const REFUSED = Object.freeze([
  ['stages 0', (b) => ({ ...b, stages: [] }), field.stages],
  ['stages 21', (b) => ({ ...b, stages: stagesOf(times(limit.stages + 1, (i) => ['S' + i])) }), field.stages],
  ['a stage with 0 steps', (b) => ({ ...b, stages: [{ steps: [] }] }), field.stages],
  ['a stage with 6 steps', (b) => ({ ...b, stages: stagesOf([times(limit.steps + 1, (i) => 'P' + i)]) }), field.stages],
  ['name empty', (b) => ({ ...b, name: '' }), field.name],
  ['name blank', (b) => ({ ...b, name: OWNER.blank }), field.name],
  ['name 201 code points', (b) => ({ ...b, name: tooLong }), field.name],
  ['step name empty', (b) => ({ ...b, stages: stagesOf(stepWith({ name: '' })) }), field.stages],
  ['step name 201 code points', (b) => ({ ...b, stages: stagesOf(stepWith({ name: tooLong })) }), field.stages],
  ['instruction 2001 code points', (b) => ({ ...b, stages: stagesOf(stepWith({ instruction: 'i'.repeat(limit.instruction + 1) })) }), field.stages],
  ['review not a boolean', (b) => ({ ...b, stages: stagesOf(stepWith({ review: 'yes' })) }), field.stages],
])
row(world, 'TBPR-BVA-01', 'refused', 'create with ' + REFUSED.map(([label]) => label).join(' / ') + ': each refused invalid-input naming its field; no revision, nothing listed', async (tb) => {
  await inputs(REFUSED, async (label, make, named) => {
    const body = make(bodyOf('bound ' + label, ONE))
    const [revision, count] = [(await tb.read()).revision, (await listed(tb)).length]
    refusedAt(await create(tb, body), code.invalidInput, named)
    assert.deepEqual([(await tb.read()).revision, (await listed(tb)).length], [revision, count], 'nothing written')
  })
})
/** Test data at the upper bounds: 200 emoji are 200 code points (400 UTF-16 units). */
const cp200 = OWNER.emoji.repeat(limit.name)
/** [label, make(body)]: each accepted and stored as given. */
const ACCEPTED = Object.freeze([
  ['1 stage × 1 step × instruction 0', (b) => b],
  ['20 stages', (b) => ({ ...b, stages: stagesOf(times(limit.stages, (i) => ['S' + i])) })],
  ['a stage with 5 steps', (b) => ({ ...b, stages: stagesOf([times(limit.steps, (i) => 'P' + i)]) })],
  ['name 1 code point', (b) => ({ ...b, name: 'Ω' })],
  ['name 200 code points', (b) => ({ ...b, name: cp200 })],
  ['step name 200 code points', (b) => ({ ...b, stages: stagesOf(stepWith({ name: cp200 })) })],
  ['instruction 2000 code points', (b) => ({ ...b, stages: stagesOf(stepWith({ instruction: 'i'.repeat(limit.instruction) })) })],
])
row(world, 'TBPR-BVA-01', 'accepted', 'create with ' + ACCEPTED.map(([label]) => label).join(' / ') + ': each accepted and stored as given', async (tb) => {
  await inputs(ACCEPTED, async (label, make) => {
    const body = make(bodyOf('bound ' + label, ONE))
    assert.ok(codePoints(body.name) <= limit.name, 'test data within the bound')
    const p = await createProcedure(tb, body)
    try {
      assert.deepEqual([p.name, p.stages], [body.name, body.stages], json(p))
    } finally { await remove(tb, p.id) }
  })
})
row(world, 'TBPR-BVA-02', 'ceiling', 'seeded with 99 procedures, the 100th create is accepted; the 101st is limit-reached and writes nothing; a temporary procedure on a task is no library record and is still accepted; after one delete a create is accepted again', async (tb) => {
  const made = []
  try {
    for (let n = (await listed(tb)).length; n < limit.perBoard - 1; n += 1) made.push((await createProcedure(tb, bodyOf('fill ' + n, ONE))).id)
    assert.equal((await listed(tb)).length, limit.perBoard - 1, 'precondition: 99 procedures')
    made.push((await createProcedure(tb, bodyOf('100th', ONE))).id)
    assert.equal((await listed(tb)).length, limit.perBoard, 'the 100th is accepted')
    const revision = (await tb.read()).revision
    refusedWith(await create(tb, bodyOf('101st', ONE)), code.limitReached)
    assert.deepEqual([(await tb.read()).revision, (await listed(tb)).length], [revision, limit.perBoard], 'nothing written')
    const temporary = await procedureTask(tb, 'temporary at the ceiling', bodyOf('temporary at the ceiling', ONE))
    assert.equal((await tb.task(temporary)).procedure?.source, null, 'a temporary procedure')
    assert.equal((await listed(tb)).length, limit.perBoard, 'a temporary procedure is no library record')
    await tb.ok(TOOL.procedure, { action: action.delete, id: made.pop() })
    made.push((await createProcedure(tb, bodyOf('refill', ONE))).id)
  } finally { for (const id of made) await remove(tb, id) }
})

// ================================================================= names per scope (DT)
row(world, 'TBPR-DT-01', 'names per scope', 'a name is unique per scope after trimming and NFC: global same name, padded same name and NFD-vs-NFC are PROCEDURE_NAME_TAKEN, as is a rename onto it; a case variant and the same name in a Project are accepted; the same name twice in that Project is taken', async (tb) => {
  const project = await tb.createProject(FIXTURE.name('names'))
  const name = FIXTURE.name('Same')
  const stages = stagesOf(ONE)
  const mine = [await createProcedure(tb, { name, stages })]
  try {
    const revision = (await tb.read()).revision
    for (const taken of [name, '  ' + name + ' ']) refusedWith(await create(tb, { name: taken, stages }), code.nameTaken)
    const nfd = PROJECT.nfd + ' ' + name
    mine.push(await createProcedure(tb, { name: nfd, stages }))
    refusedWith(await create(tb, { name: PROJECT.nfc + ' ' + name, stages }), code.nameTaken)
    const other = await createProcedure(tb, { name: name.toUpperCase(), stages })
    mine.push(other)
    refusedWith(await procedureTool(tb, { action: action.update, id: other.id, expectedVersion: other.version, name }), code.nameTaken)
    mine.push(await createProcedure(tb, { name, stages }, project.id))
    refusedWith(await create(tb, { name, stages }, { project_id: project.id }), code.nameTaken)
    assert.ok((await tb.read()).revision > revision, 'the accepted creates wrote')
  } finally { for (const p of mine) await remove(tb, p.id) }
})

// ================================================================= Q2 availability by Project ancestry (EP)
row(world, 'TBPR-EP-01', 'availability', 'with A ⊃ B and a sibling C: list {project B} has the global, A\'s and B\'s procedures (each scoped), not C\'s; list {project A} lacks B\'s; list without a project has all; a task in B may use A\'s (inherited) and the global one; C\'s in B, B\'s in A and an unknown id are PROCEDURE_NOT_FOUND and create no task', async (tb) => {
  const [a, b] = await tb.chain([FIXTURE.name('avail A'), FIXTURE.name('avail B')])
  const c = await tb.createProject(FIXTURE.name('avail C'))
  const [pg, pa, pb, pc] = [
    await createProcedure(tb, bodyOf('global', ONE)), await createProcedure(tb, bodyOf('in A', ONE), a.id),
    await createProcedure(tb, bodyOf('in B', ONE), b.id), await createProcedure(tb, bodyOf('in C', ONE), c.id),
  ]
  const ofB = await listed(tb, b.id)
  assert.deepEqual([pg, pa, pb, pc].map((p) => idsOf(ofB).includes(p.id)), [true, true, true, false], json(idsOf(ofB)))
  const scopeOf = (list, p) => list.find((x) => x.id === p.id)?.[PROCEDURE.scope]
  assert.deepEqual([scopeOf(ofB, pg), scopeOf(ofB, pa), scopeOf(ofB, pb)], [null, { project_id: a.id, project_path: a.project_path }, { project_id: b.id, project_path: b.project_path }])
  const ofA = idsOf(await listed(tb, a.id))
  assert.deepEqual([pg, pa, pb, pc].map((p) => ofA.includes(p.id)), [true, true, false, false], json(ofA))
  const all = idsOf(await listed(tb))
  assert.ok([pg, pa, pb, pc].every((p) => all.includes(p.id)), json(all))
  for (const [p, project] of [[pa, b], [pg, b]]) {
    const id = await procedureTask(tb, 'available', p.id, project.id)
    assert.equal((await tb.task(id)).procedure?.source?.id, p.id)
  }
  for (const [label, procedure, project] of [['C\'s in B', pc.id, b], ['B\'s in A', pb.id, a], ['unknown', MISSING_PROCEDURE, b]]) {
    const count = (await tb.read()).tasks.length
    refusedWith(await tb.tool(TOOL.add, { project: project.id, tasks: [{ title: FIXTURE.title(label), procedure }] }), code.notFound)
    assert.equal((await tb.read()).tasks.length, count, label + ': no task created')
  }
})

// ================================================================= how a task starts (EP) and the batch (EP)
row(world, 'TBPR-EP-02', 'start', 'taskboard_add with a library ID, an inline temporary procedure and none: every task todo; the library task\'s procedure is {source {id, version 1, name, project_id null}, name, stage 0, complete false} with ps_ steps, the first stage open, the later pending and copied name / instruction / review; the temporary one has source null and is not listed; the plain task has no procedure; list shows tasks_using 1', async (tb) => {
  const lib = await createProcedure(tb, { name: FIXTURE.name('start lib'), stages: stagesOf([[stepOf('A', { instruction: 'fbtest do A' }), stepOf('B', { review: true })], ['C']]) })
  const temporary = bodyOf('start temporary', [['T']])
  const [libId, tmpId, plainId] = [await procedureTask(tb, 'library', lib.id), await procedureTask(tb, 'temporary', temporary), await tb.addOne(FIXTURE.title('plain'))]
  const [t, tmp, plain] = [await tb.task(libId), await tb.task(tmpId), await tb.task(plainId)]
  for (const x of [t, tmp, plain]) assert.equal(x.status, STATUS.todo, json(x))
  const v = t.procedure
  for (const key of PROCEDURE.viewKeys) assert.ok(Object.hasOwn(v ?? {}, key), 'procedure has ' + key + ': ' + json(v))
  assert.deepEqual([v.source, v.name, v.stage, v.complete], [{ id: lib.id, version: 1, name: lib.name, project_id: null }, lib.name, 0, false], json(v))
  const steps = stepsOf(t)
  for (const s of Object.values(steps)) {
    for (const key of PROCEDURE.stepKeys) assert.ok(Object.hasOwn(s, key), 'step has ' + key + ': ' + json(s))
    assert.ok(String(s.id).startsWith(PROCEDURE.stepPrefix), json(s))
    assert.deepEqual(s.sessions, [])
  }
  assert.equal(new Set(Object.values(steps).map((s) => s.id)).size, 3, 'distinct step ids')
  assert.deepEqual([steps.A.state, steps.B.state, steps.C.state], [state.open, state.open, state.pending])
  assert.deepEqual([steps.A.instruction, steps.A.review, steps.B.review], ['fbtest do A', false, true])
  assert.deepEqual([tmp.procedure?.source, tmp.procedure?.name, stepsOf(tmp).T?.state], [null, temporary.name, state.open], json(tmp.procedure))
  assert.ok(!(await listed(tb)).some((p) => p.name === temporary.name), 'a temporary procedure is not in the library')
  assert.equal(plain.procedure ?? null, null, json(plain))
  assert.equal((await listed(tb)).find((p) => p.id === lib.id)?.[PROCEDURE.tasksUsing], 1)
})
row(world, 'TBPR-EP-03', 'batch', 'the add batch is validated whole: a good item beside an unknown procedure ID (PROCEDURE_NOT_FOUND) or an invalid inline procedure (invalid-input) creates no task and no revision', async (tb) => {
  const lib = await createProcedure(tb, bodyOf('batch', ONE))
  for (const [label, procedure, refusal] of [['unknown ID', MISSING_PROCEDURE, code.notFound], ['inline with no stage', bodyOf('batch bad', []), code.invalidInput]]) {
    const before = await tb.read()
    refusedWith(await tb.tool(TOOL.add, { tasks: [{ title: FIXTURE.title('batch good'), procedure: lib.id }, { title: FIXTURE.title('batch bad'), procedure }] }), refusal)
    const after = await tb.read()
    assert.deepEqual([after.revision, after.tasks.length], [before.revision, before.tasks.length], label + ': nothing written')
  }
})

// ================================================================= copy on use (ST)
row(world, 'TBPR-ST-01', 'copy on use', 'a task started from a library procedure keeps its snapshot when the procedure is renamed and its stages replaced (list tasks_using 1), and after it is deleted (answer tasks_using 1); the source stays as provenance', async (tb) => {
  const lib = await createProcedure(tb, bodyOf('copy', [['A'], ['B']]))
  const id = await procedureTask(tb, 'copy', lib.id)
  const before = (await tb.task(id)).procedure
  await tb.ok(TOOL.procedure, { action: action.update, id: lib.id, expectedVersion: 1, name: FIXTURE.name('copy renamed'), stages: stagesOf([['X']]) })
  assert.deepEqual((await tb.task(id)).procedure, before, 'a library update changes no task')
  assert.equal((await listed(tb)).find((p) => p.id === lib.id)?.[PROCEDURE.tasksUsing], 1)
  const out = await tb.ok(TOOL.procedure, { action: action.delete, id: lib.id })
  assert.deepEqual([out[PROCEDURE.deleted], out[PROCEDURE.tasksUsing]], [lib.id, 1], json(out))
  assert.deepEqual((await tb.task(id)).procedure, before, 'a library delete changes no task')
})

// ================================================================= taskboard_update procedure × task history (DT)
row(world, 'TBPR-DT-02', 'update procedure', 'on a todo task that never had a binding taskboard_update sets a procedure by ID, replaces it inline (source null) and removes it (null); on an in_progress procedure task and on a todo task reopened after a binding it is PROCEDURE_STARTED and changes nothing', async (tb) => {
  const lib = await createProcedure(tb, bodyOf('update', [['A'], ['B']]))
  const fresh = await tb.addOne(FIXTURE.title('fresh'))
  await tb.ok(TOOL.update, { id: fresh, procedure: lib.id })
  assert.equal((await tb.task(fresh)).procedure?.source?.id, lib.id)
  const inline = bodyOf('update inline', [['T']])
  await tb.ok(TOOL.update, { id: fresh, procedure: inline })
  assert.deepEqual([(await tb.task(fresh)).procedure?.source, (await tb.task(fresh)).procedure?.name], [null, inline.name])
  await tb.ok(TOOL.update, { id: fresh, procedure: null })
  assert.equal((await tb.task(fresh)).procedure ?? null, null)
  const working = await procedureTask(tb, 'working', lib.id)
  await staff(tb, working, 'A')
  const reopened = await tb.addOne(FIXTURE.title('reopened'))
  await tb.attach(reopened, await worker(tb), TARGET.a.targetId)
  await backToTodo(tb, reopened)
  for (const [label, id, procedure] of [['in_progress', working, null], ['reopened todo', reopened, lib.id]]) {
    const before = await tb.task(id)
    refusedWith(await tb.tool(TOOL.update, { id, procedure }), code.started)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.procedure], [before.status, before.version, before.procedure], label + ': unchanged')
  }
})

// ================================================================= Project deletion (§2.6, §5)
row(world, 'TBPR-UC-03', 'project delete', 'deleting Project R (child C) previews procedure_ids = R\'s and C\'s procedures and procedures 2; the commit removes them, keeps an outside Project\'s, and the task that used C\'s procedure keeps its snapshot in Default', async (tb) => {
  const [r, c] = await tb.chain([FIXTURE.name('pdel R'), FIXTURE.name('pdel C')])
  const x = await tb.createProject(FIXTURE.name('pdel X'))
  const [pr, pc, px] = [await createProcedure(tb, bodyOf('pdel R', ONE), r.id), await createProcedure(tb, bodyOf('pdel C', ONE), c.id), await createProcedure(tb, bodyOf('pdel X', ONE), x.id)]
  const id = await procedureTask(tb, 'pdel', pc.id, c.id)
  const before = (await tb.task(id)).procedure
  const { preview } = await tb.ok(TOOL.project, { action: PROJECT.action.delete, id: r.id })
  assert.deepEqual([sorted(preview.procedure_ids ?? []), preview.procedures], [sorted([pr.id, pc.id]), 2], json(preview))
  await tb.ok(TOOL.project, { action: PROJECT.action.delete, id: r.id, confirm_token: preview.confirm_token })
  const all = idsOf(await listed(tb))
  assert.deepEqual([pr, pc, px].map((p) => all.includes(p.id)), [false, false, true], json(all))
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.project_id, t.procedure], [STATUS.dropped, PROJECT.defaultId, before], json(t))
})