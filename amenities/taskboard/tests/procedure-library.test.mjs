// TBP3 procedure library (docs/design/taskboard-procedure/README.md §1, §3, §2.6, §5; Q2, Q9): the tool and owner route,
// the bounds, names per scope, the ceiling, availability by Project ancestry, how a task starts, copy on use, setting a
// task's procedure before work starts (once staffed: procedure-history) and Project deletion.
import assert from 'node:assert/strict'
import { WORK_BRIEF } from './work-brief.mjs'
import { AUTHORED, FIXTURE, JUDGE, JUDGE_FIXTURE, OWNER, PROCEDURE, PROJECT, ROUTE, STATUS, TOOL } from './system/constants.mjs'
import { inputs, refusedWith, row } from './system/cases.mjs'
import { refusedRoute } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { MISSING_PROCEDURE, withoutWakes, bodyOf, createProcedure, idsOf, listed, procedureRoute, procedureTask, procedureTool, stagesOf, staff, stepOf, stepsOf } from './system/procedures.mjs'

const world = sharedWorld('tb-procedure-library')
const { action, code, field, limit, status } = PROCEDURE
/** Test data: the smallest procedure (one stage of one step). */
const ONE = Object.freeze([['A']])
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const sorted = (list) => [...list].sort()
const namesOf = (stages) => stages.map((s) => s.steps.map((x) => x.name))
const create = (tb, body, extra = {}) => procedureTool(tb, { action: action.create, ...body, ...extra })
const remove = (tb, id) => procedureTool(tb, { action: action.delete, id })
const update = (tb, p, version, extra) => procedureTool(tb, { action: action.update, id: p.id, expectedVersion: version, ...extra })
// TB2a: main's procedure list is Default-scoped; the owner board view still lists every Project's procedure.
const entryOf = async (tb, id) => (await tb.board()).procedures.find((x) => x.id === id)

row(world, 'TBPR-UC-01', 'tool and copy on use', 'create (padded name) answers a global pr_ procedure, version 1, trimmed name, a new revision, listed (and in GET board) with scope null; a task started from it keeps its snapshot through a rename + stages update (version 2, tasks_using 1) and the delete (answer tasks_using 1); a stale update writes nothing; a second delete is PROCEDURE_NOT_FOUND', async (tb) => {
  const body = bodyOf('crud', [['A', 'B'], ['C']])
  const revision = (await tb.read()).revision
  const p = await createProcedure(tb, { ...body, name: '  ' + body.name + '  ' })
  assert.deepEqual([String(p.id).startsWith(PROCEDURE.idPrefix), p.name, p.project_id ?? null, p.version, namesOf(p.stages), (await tb.read()).revision > revision], [true, body.name, null, 1, [['A', 'B'], ['C']], true], json(p))
  const board = (await tb.board()).procedures.find((x) => x.id === p.id)
  assert.deepEqual([(await entryOf(tb, p.id))?.[PROCEDURE.scope], board?.name], [null, body.name])
  const id = await procedureTask(tb, 'copy', p.id)
  const snapshot = (await tb.task(id)).procedure
  const v2 = (await update(tb, p, 1, { name: FIXTURE.name('crud renamed'), stages: stagesOf([['X']]) }))?.procedure
  assert.deepEqual([v2?.version, namesOf(v2?.stages ?? []), (await entryOf(tb, p.id))?.[PROCEDURE.tasksUsing], withoutWakes((await tb.task(id)).procedure)], [2, [['X']], 1, withoutWakes(snapshot)])
  const now = (await tb.read()).revision
  refusedWith(await update(tb, p, 1, { name: FIXTURE.name('crud stale') }), code.stale)
  assert.equal((await tb.read()).revision, now, 'a stale update writes nothing')
  const out = await remove(tb, p.id)
  assert.equal(out?.ok, true, 'global procedure delete through its owner route: ' + json(out))
  assert.deepEqual([out[PROCEDURE.deleted], out[PROCEDURE.tasksUsing], withoutWakes((await tb.task(id)).procedure), idsOf(await listed(tb)).includes(p.id)], [p.id, 1, withoutWakes(snapshot), false])
  refusedWith(await remove(tb, p.id), code.notFound)
})
row(world, 'TBPR-UC-02', 'owner route', 'POST procedure: create in a Project 200 (list scope {project_id, project_path}); a stale update 409; stages [] 400; an unknown id 404; delete 200 {deleted, tasks_using 0}', async (tb) => {
  const project = await tb.createProject(FIXTURE.name('route owner'))
  const created = await procedureRoute(tb, { action: action.create, ...bodyOf('route', ONE), project_id: project.id })
  const p = created.json?.procedure
  assert.deepEqual([created.status, p?.project_id, (await entryOf(tb, p?.id))?.[PROCEDURE.scope]], [ROUTE.status.ok, project.id, { project_id: project.id, project_path: project.project_path }], created.text)
  assert.equal((await procedureRoute(tb, { action: action.update, id: p.id, expectedVersion: 1, name: FIXTURE.name('route renamed') })).status, ROUTE.status.ok)
  refusedRoute(await procedureRoute(tb, { action: action.update, id: p.id, expectedVersion: 1, name: FIXTURE.name('route stale') }), ROUTE.status.conflict, code.stale)
  refusedRoute(await procedureRoute(tb, { action: action.create, ...bodyOf('route empty', []) }), ROUTE.status.badRequest, code.invalidInput)
  refusedRoute(await procedureRoute(tb, { action: action.delete, id: MISSING_PROCEDURE }), ROUTE.status.notFound, code.notFound)
  const deleted = await procedureRoute(tb, { action: action.delete, id: p.id })
  assert.deepEqual([deleted.status, deleted.json?.[PROCEDURE.deleted], deleted.json?.[PROCEDURE.tasksUsing]], [ROUTE.status.ok, p.id, 0], deleted.text)
})

// Q9: one boundary pair per bound (code points; 200 emoji are 400 UTF-16 units) and one refusal per other rule.
const stepWith = (extra) => stagesOf([[{ ...stepOf('A'), ...extra }]])
const BOUNDS = Object.freeze([
  ['20 stages', (b) => ({ ...b, stages: stagesOf(times(limit.stages, (i) => ['S' + i])) })],
  ['21 stages', (b) => ({ ...b, stages: stagesOf(times(limit.stages + 1, (i) => ['S' + i])) }), field.stages],
  ['a stage with 5 steps', (b) => ({ ...b, stages: stagesOf([times(limit.steps, (i) => 'P' + i)]) })],
  ['a stage with 6 steps', (b) => ({ ...b, stages: stagesOf([times(limit.steps + 1, (i) => 'P' + i)]) }), field.stages],
  ['name 200 code points', (b) => ({ ...b, name: OWNER.emoji.repeat(limit.name) })],
  ['name 201 code points', (b) => ({ ...b, name: 'n'.repeat(limit.name + 1) }), field.name],
  ['instruction 2000 code points', (b) => ({ ...b, stages: stepWith({ instruction: 'i'.repeat(limit.instruction) }) })],
  ['instruction 2001 code points', (b) => ({ ...b, stages: stepWith({ instruction: 'i'.repeat(limit.instruction + 1) }) }), field.stages],
  ['no stage', (b) => ({ ...b, stages: [] }), field.stages],
  ['a blank name', (b) => ({ ...b, name: OWNER.blank }), field.name],
  ['an empty step name', (b) => ({ ...b, stages: stepWith({ name: '' }) }), field.stages],
  ['review not a boolean', (b) => ({ ...b, stages: stepWith({ review: 'yes' }) }), field.stages],
])
row(world, 'TBPR-BVA-01', 'bounds', 'create: ' + BOUNDS.map(([l, , f]) => l + (f ? ' refused' : ' accepted')).join(', ') + '; a refusal is invalid-input naming its field (or a member of it) and writes nothing; an accepted one is stored as given (updated, J §1: each step with autoJudge "")', async (tb) => {
  await inputs(BOUNDS, async (label, make, named) => {
    const body = make(bodyOf('bound ' + label, ONE))
    if (!named) {
      const p = await createProcedure(tb, body)
      // (updated, J §1) a stored step always carries autoJudge, '' when omitted.
      const stored = body.stages.map((s) => ({ ...s, steps: s.steps.map((x) => ({ autoJudge: '', ...x })) }))
      try { assert.deepEqual([p.name, p.stages], [body.name, stored]) } finally { await remove(tb, p.id) }
      return
    }
    const [revision, count] = [(await tb.read()).revision, (await listed(tb)).length]
    const out = await create(tb, body)
    refusedWith(out, code.invalidInput)
    assert.ok([named, named + '[', named + '.'].some((f) => String(out.field).startsWith(f)), 'field ' + named + ': ' + json(out))
    assert.deepEqual([(await tb.read()).revision, (await listed(tb)).length], [revision, count], 'nothing written')
  })
})
// The procedure auto-judge (2026-12-07, J §1): every step takes an optional autoJudge, a trimmed string of 0–1000 code
// points (omitted: ''); the refusal names stages[i].steps[j].autoJudge. Index 1 / 1 shows the indices are the step's.
const AJ = Object.freeze({ i: 1, j: 1 })
const withAutoJudge = (value) => [['A', 'B'], ['C', value === undefined ? stepOf('D') : { ...stepOf('D'), autoJudge: value }]]
const storedD = (stages) => stages?.[AJ.i]?.steps?.[AJ.j]?.autoJudge
const allStrings = (stages) => stages.every((s) => s.steps.every((x) => typeof x.autoJudge === 'string'))
/** [label, value (undefined: omitted), stored]. */
const AUTO_JUDGE_OK = Object.freeze([
  ['omitted', undefined, ''], ['empty', '', ''], ['whitespace only', JUDGE_FIXTURE.blank, ''],
  ['padded', '  fbtest judge  ', 'fbtest judge'],
  ['1000 emoji', OWNER.emoji.repeat(JUDGE.autoJudgeMax), OWNER.emoji.repeat(JUDGE.autoJudgeMax)],
  ['1000 CJK', '判'.repeat(JUDGE.autoJudgeMax), '判'.repeat(JUDGE.autoJudgeMax)],
])
const AUTO_JUDGE_BAD = Object.freeze([
  ['1001 code points', OWNER.emoji.repeat(JUDGE.autoJudgeMax + 1)], ['a number', 42], ['null', null], ['an object', {}],
])
row(world, 'TBPR-BVA-03', 'autoJudge bounds', 'J §1 create: autoJudge ' + AUTO_JUDGE_OK.map(([l]) => l).join(' / ') + ' is stored trimmed (every stored step carries a string); ' + AUTO_JUDGE_BAD.map(([l]) => l).join(' / ') + ' is invalid-input field "' + JUDGE.field.autoJudge(AJ.i, AJ.j) + '" and writes nothing', async (tb) => {
  await inputs(AUTO_JUDGE_OK, async (label, value, stored) => {
    const p = await createProcedure(tb, bodyOf('aj ' + label, withAutoJudge(value)))
    try { assert.deepEqual([storedD(p.stages), allStrings(p.stages)], [stored, true], json(p.stages)) } finally { await remove(tb, p.id) }
  })
  await inputs(AUTO_JUDGE_BAD, async (label, value) => {
    const [revision, count] = [(await tb.read()).revision, (await listed(tb)).length]
    refusedWith(await create(tb, bodyOf('aj bad ' + label, withAutoJudge(value))), code.invalidInput, JUDGE.field.autoJudge(AJ.i, AJ.j))
    assert.deepEqual([(await tb.read()).revision, (await listed(tb)).length], [revision, count], 'nothing written')
  })
})
row(world, 'TBPR-UC-04', 'autoJudge on every path', 'J §1: autoJudge is accepted and stored by update, the owner route, an inline procedure on taskboard_add and taskboard_update and revise; 1001 code points is refused on each (update / revise / route field "' + JUDGE.field.autoJudge(0, 0) + '", add "' + JUDGE.field.inline + JUDGE.field.autoJudge(0, 0) + '", update ending in it) and writes nothing; a task copy keeps its autoJudge through a library edit', async (tb) => {
  const [ok, bad] = [JUDGE_FIXTURE.autoJudge('path'), OWNER.emoji.repeat(JUDGE.autoJudgeMax + 1)]
  const one = (value) => stagesOf([[{ ...stepOf('A'), autoJudge: value }]])
  const field = JUDGE.field.autoJudge(0, 0)
  const refusedAt = (out, expected, exact = true) => {
    refusedWith(out, code.invalidInput)
    assert.ok(exact ? out.field === expected : String(out.field).endsWith(expected), 'field ' + expected + ': ' + json(out))
  }
  // the library: update and the owner route
  const p = await createProcedure(tb, { name: FIXTURE.name('aj path'), stages: one(ok) })
  const id = await procedureTask(tb, 'aj copy', p.id)
  let revision = (await tb.read()).revision
  refusedAt(await update(tb, p, 1, { stages: one(bad) }), field)
  assert.equal((await tb.read()).revision, revision, 'a refused update writes nothing')
  const v2 = (await update(tb, p, 1, { stages: one(ok + ' v2') })).procedure
  assert.deepEqual([v2?.stages[0].steps[0].autoJudge, stepsOf(await tb.task(id)).A.autoJudge], [ok + ' v2', ok], 'the copy keeps its autoJudge')
  const routed = await procedureRoute(tb, { action: action.create, name: FIXTURE.name('aj route'), stages: one(ok) })
  assert.deepEqual([routed.status, routed.json?.procedure?.stages?.[0]?.steps?.[0]?.autoJudge], [ROUTE.status.ok, ok], routed.text)
  revision = (await tb.read()).revision
  refusedRoute(await procedureRoute(tb, { action: action.create, name: FIXTURE.name('aj route bad'), stages: one(bad) }), ROUTE.status.badRequest, code.invalidInput, field)
  assert.equal((await tb.read()).revision, revision)
  // inline procedures
  const inline = (value) => ({ name: FIXTURE.name('aj inline'), stages: one(value) })
  const added = await procedureTask(tb, 'aj inline', inline(ok))
  assert.equal(stepsOf(await tb.task(added)).A.autoJudge, ok)
  const count = (await tb.read()).tasks.length
  refusedAt(await tb.tool(TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title('aj inline bad'), status: STATUS.inProgress, procedure: inline(bad) }] }), JUDGE.field.inline + field)
  assert.equal((await tb.read()).tasks.length, count, 'no task created')
  const fresh = await tb.addOne(FIXTURE.title('aj update'))
  await tb.ok(TOOL.update, { id: fresh, procedure: inline(ok) })
  assert.equal(stepsOf(await tb.task(fresh)).A.autoJudge, ok)
  const freshBefore = await tb.task(fresh)
  refusedAt(await tb.tool(TOOL.update, { id: fresh, procedure: inline(bad) }), field, false)
  assert.equal((await tb.task(fresh)).version, freshBefore.version, 'a refused update writes nothing')
  // revise (the stages after the current one)
  const working = await procedureTask(tb, 'aj revise', bodyOf('aj revise', [['A']]))
  await staff(tb, working, 'A')
  const reviseTo = (value) => tb.tool(TOOL.step, { taskId: working, action: PROCEDURE.step.revise, stages: stagesOf([[{ ...stepOf('X'), autoJudge: value }]]) })
  const workingBefore = await tb.task(working)
  refusedAt(await reviseTo(bad), field)
  assert.deepEqual(withoutWakes((await tb.task(working)).procedure), withoutWakes(workingBefore.procedure), 'a refused revise changes nothing')
  assert.equal((await reviseTo(ok))?.ok, true)
  assert.equal(stepsOf(await tb.task(working)).X.autoJudge, ok)
})

row(world, 'TBPR-BVA-02', 'ceiling', 'with 99 procedures the 100th create is accepted, the 101st is limit-reached and writes nothing; a temporary procedure on a task is no library record and still accepted; after one delete a create is accepted again', async (tb) => {
  const made = []
  try {
    for (let n = (await listed(tb)).length; n < limit.perBoard; n += 1) made.push((await createProcedure(tb, bodyOf('fill ' + n, ONE))).id)
    const revision = (await tb.read()).revision
    refusedWith(await create(tb, bodyOf('101st', ONE)), code.limitReached)
    const temporary = await procedureTask(tb, 'temporary at the ceiling', bodyOf('temporary at the ceiling', ONE))
    assert.deepEqual([(await listed(tb)).length, (await tb.task(temporary)).procedure?.source, (await tb.read()).revision > revision], [limit.perBoard, null, true])
    await remove(tb, made.pop())
    made.push((await createProcedure(tb, bodyOf('refill', ONE))).id)
  } finally { for (const id of made) await remove(tb, id) }
})
row(world, 'TBPR-DT-01', 'names per scope', 'a name is unique per scope after trimming and NFC: a padded same name and NFD-vs-NFC are PROCEDURE_NAME_TAKEN, as is a rename onto it; a case variant and the same name in a Project are accepted; twice in that Project it is taken', async (tb) => {
  const project = await tb.createProject(FIXTURE.name('names'))
  const [name, stages] = [FIXTURE.name('Same'), stagesOf(ONE)]
  const mine = [await createProcedure(tb, { name, stages }), await createProcedure(tb, { name: PROJECT.nfd + ' ' + name, stages })]
  try {
    for (const taken of ['  ' + name + ' ', PROJECT.nfc + ' ' + name]) refusedWith(await create(tb, { name: taken, stages }), code.nameTaken)
    const other = await createProcedure(tb, { name: name.toUpperCase(), stages })
    mine.push(other, await createProcedure(tb, { name, stages }, project.id))
    refusedWith(await update(tb, other, other.version, { name }), code.nameTaken)
    refusedWith(await create(tb, { name, stages }, { project_id: project.id }), code.nameTaken)
  } finally { for (const p of mine) await remove(tb, p.id) }
})
row(world, 'TBPR-EP-01', 'availability', 'with A ⊃ B and a sibling C: list {project B} has the global, A\'s and B\'s procedures (scoped), not C\'s; list {project A} lacks B\'s; a task in B may use A\'s and the global one; C\'s in B, B\'s in A and an unknown id are PROCEDURE_NOT_FOUND and create no task', async (tb) => {
  const [a, b] = await tb.chain([FIXTURE.name('avail A'), FIXTURE.name('avail B')])
  const c = await tb.createProject(FIXTURE.name('avail C'))
  const all = [await createProcedure(tb, bodyOf('global', ONE)), ...await Promise.all([a, b, c].map(async (p) => createProcedure(tb, bodyOf('in ' + p.name, ONE), p.id)))]
  const [pg, pa, pb, pc] = all
  const ofB = await listed(tb, b.id)
  assert.deepEqual([all.map((p) => idsOf(ofB).includes(p.id)), ofB.find((x) => x.id === pa.id)?.[PROCEDURE.scope]], [[true, true, true, false], { project_id: a.id, project_path: a.project_path }])
  const ofA = idsOf(await listed(tb, a.id))
  assert.deepEqual(all.map((p) => ofA.includes(p.id)), [true, true, false, false])
  for (const p of [pa, pg]) assert.equal((await tb.task(await procedureTask(tb, 'available', p.id, b.id))).procedure?.source?.id, p.id)
  const count = (await tb.read()).tasks.length
  for (const [procedure, project] of [[pc.id, b], [pb.id, a], [MISSING_PROCEDURE, b]]) refusedWith(await tb.tool(TOOL.add, { project: project.id, tasks: [{ ...WORK_BRIEF, title: FIXTURE.title('unavailable'), status: STATUS.inProgress, procedure }] }), code.notFound)
  assert.equal((await tb.read()).tasks.length, count, 'no task created')
})
row(world, 'TBPR-EP-02', 'start', 'taskboard_add with a library ID, an inline temporary procedure and none, each in_progress (v4): every task in_progress; the library task\'s procedure is {source {id, version 1, name, project_id null}, name, stage 0, complete false} with distinct ps_ steps, (v4 §4) the first stage open (in_progress, no session), the later pending, name / instruction / review copied; the temporary one has source null and is not listed; the plain one has none; (v4) one created blocked with a hook keeps its procedure unopened (every step pending, the task blocked); a batch with one bad procedure creates no task', async (tb) => {
  const lib = await createProcedure(tb, { name: FIXTURE.name('start lib'), stages: stagesOf([[stepOf('A', { instruction: 'fbtest do A' }), stepOf('B', { review: true })], ['C']]) })
  const temporary = bodyOf('start temporary', [['T']])
  const [t, tmp, plain] = await Promise.all([await procedureTask(tb, 'library', lib.id), await procedureTask(tb, 'temporary', temporary), await tb.addOne(FIXTURE.title('plain'))].map((id) => tb.task(id)))
  assert.deepEqual([t.status, tmp.status, plain.status, plain.procedure ?? null], [STATUS.inProgress, STATUS.inProgress, STATUS.inProgress, null])
  const v = t.procedure
  assert.deepEqual([PROCEDURE.viewKeys.every((k) => Object.hasOwn(v, k)), v.source, v.name, v.stage, v.complete], [true, { id: lib.id, version: 1, name: lib.name, project_id: null }, lib.name, 0, false], json(v))
  const steps = stepsOf(t)
  for (const s of Object.values(steps)) assert.deepEqual([PROCEDURE.stepKeys.every((k) => Object.hasOwn(s, k)), String(s.id).startsWith(PROCEDURE.stepPrefix), s.sessions], [true, true, []], json(s))
  assert.deepEqual([new Set(Object.values(steps).map((s) => s.id)).size, steps.A.status, steps.B.status, steps.C.status, steps.A.instruction, steps.A.review, steps.B.review], [3, status.inProgress, status.inProgress, status.pending, 'fbtest do A', false, true])
  assert.deepEqual([tmp.procedure?.source, tmp.procedure?.name, stepsOf(tmp).T?.status, (await listed(tb)).some((p) => p.name === temporary.name)], [null, temporary.name, status.inProgress, false])
  const held = await tb.task(await procedureTask(tb, 'held', lib.id, undefined, { status: STATUS.blocked, block: AUTHORED.block }))
  assert.deepEqual([held.status, Object.values(stepsOf(held)).map((s) => s.status), held.sessions], [STATUS.blocked, [status.pending, status.pending, status.pending], []], json(held))
  const before = await tb.read()
  refusedWith(await tb.tool(TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title('batch good'), status: STATUS.inProgress, procedure: lib.id }, { ...WORK_BRIEF, title: FIXTURE.title('batch bad'), status: STATUS.inProgress, procedure: bodyOf('batch bad', []) }] }), code.invalidInput)
  assert.deepEqual([(await tb.read()).revision, (await tb.read()).tasks.length], [before.revision, before.tasks.length], 'the batch is checked whole')
})
row(world, 'TBPR-DT-02', 'update procedure', 'taskboard_update on a never-attached task (v4: in_progress, no binding) sets a procedure by ID, replaces it inline (source null) and removes it; on an in_progress procedure task it is PROCEDURE_STARTED and changes nothing (a reopened task: procedure-history)', async (tb) => {
  const lib = await createProcedure(tb, bodyOf('update', [['A'], ['B']]))
  const fresh = await tb.addOne(FIXTURE.title('fresh'))
  const inline = bodyOf('update inline', [['T']])
  const procedureOf = async (procedure) => { await tb.ok(TOOL.update, { id: fresh, procedure }); return (await tb.task(fresh)).procedure ?? null }
  assert.equal((await procedureOf(lib.id))?.source?.id, lib.id)
  assert.deepEqual((({ source, name }) => [source, name])(await procedureOf(inline)), [null, inline.name])
  assert.equal(await procedureOf(null), null)
  const working = await procedureTask(tb, 'working', lib.id)
  await staff(tb, working, 'A')
  const before = await tb.task(working)
  refusedWith(await tb.tool(TOOL.update, { id: working, procedure: null }), code.started)
  const after = await tb.task(working)
  assert.deepEqual([after.status, after.version, withoutWakes(after.procedure)], [before.status, before.version, withoutWakes(before.procedure)])
})
row(world, 'TBPR-UC-03', 'project delete', 'deleting Project R (child C) previews R\'s and C\'s procedures (procedures 2); the commit removes them, keeps an outside Project\'s, and the task that used C\'s keeps its snapshot in Default', async (tb) => {
  const [r, c] = await tb.chain([FIXTURE.name('pdel R'), FIXTURE.name('pdel C')])
  const x = await tb.createProject(FIXTURE.name('pdel X'))
  const [pr, pc, px] = await Promise.all([r, c, x].map((p) => createProcedure(tb, bodyOf('pdel ' + p.name, ONE), p.id)))
  const id = await procedureTask(tb, 'pdel', pc.id, c.id)
  const before = (await tb.task(id)).procedure
  const { preview } = await tb.ok(TOOL.project, { action: PROJECT.action.delete, id: r.id })
  assert.deepEqual([sorted(preview.procedure_ids ?? []), preview.procedures], [sorted([pr.id, pc.id]), 2], json(preview))
  await tb.ok(TOOL.project, { action: PROJECT.action.delete, id: r.id, confirm_token: preview.confirm_token })
  const all = idsOf(await listed(tb))
  const t = await tb.task(id)
  assert.deepEqual([[pr, pc, px].map((p) => all.includes(p.id)), t.status, t.project_id, withoutWakes(t.procedure)], [[false, false, true], STATUS.dropped, PROJECT.defaultId, withoutWakes(before)])
})
