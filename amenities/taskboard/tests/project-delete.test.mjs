// V3 Project deletion (docs/design/taskboard-v3/README.md "Project deletion is a close operation"; the lead's contract
// of 2026-12-04): a preview with no effects, a confirm bound to the previewed scope (stale on any member change, even
// with the same counts, and with no stop), the commit that drops every subtree task like the owner's Drop and keeps
// it in Default, per-binding outcomes, the replayed receipt and the owner route. Techniques: DT (mutations × confirm;
// stop / release outcomes; refusals), ST (preview → stale → fresh preview → commit → replay → reopen), EP (tool and
// route tokens, bodies). No implementation file was read.
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CODE, DEFAULT_DESTINATION, FAKE_CORE, FIXTURE, OWNER, PROCEDURE, PROJECT, ROUTE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { refusedWith, row, setWorker, sortedKeys, worker } from './system/cases.mjs'
import { assertStopThenRelease, closedTask, openTask, refusedRoute, reopen, reopenBodyOf, sessionOps } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { bodyOf as procedureBody, createProcedure, idsOf, listed, procedureTask, procedureTool, staff } from './system/procedures.mjs'

const world = sharedWorld('tb-project-delete')
const { action, code, field } = PROJECT
const del = (tb, args) => tb.project({ action: action.delete, ...args })
const sorted = (list) => [...list].sort()
const routeDelete = (tb, body) => tb.post(PROJECT.route, body)

/**
 * The scope under test: root R → C → G and an outside root X. R holds a todo, an in_progress (idle session), a dropped
 * and a done task; C an awaiting_review task (idle session); G an in_progress task whose session runs; X one todo task.
 */
async function scope(tb, label) {
  const [r, c, g] = await tb.chain([FIXTURE.name(label + ' R'), FIXTURE.name('C'), FIXTURE.name('G')])
  const x = await tb.createProject(FIXTURE.name(label + ' X'))
  const t = {
    todo: await openTask(tb, label + ' todo', STATUS.todo, { project: r.id }),
    working: await openTask(tb, label + ' working', STATUS.inProgress, { project: r.id }),
    dropped: await closedTask(tb, label + ' dropped', STATUS.dropped, { project: r.id }),
    done: await closedTask(tb, label + ' done', STATUS.done, { project: r.id }),
    review: await openTask(tb, label + ' review', STATUS.awaitingReview, { project: c.id }),
    running: await openTask(tb, label + ' running', STATUS.inProgress, { project: g.id }),
    outside: await openTask(tb, label + ' outside', STATUS.todo, { project: x.id }),
  }
  const [{ sessionId: runningSession }] = (await tb.task(t.running)).sessions
  await setWorker(tb, runningSession, { running: true })
  await tb.taskWhen(t.running, (task) => task.sessions[0]?.state === 'running', 'precondition: the G task\'s session runs')
  await tb.quiet()
  const members = [t.todo, t.working, t.dropped, t.done, t.review, t.running]
  return { r, c, g, x, t, members, projectIds: [r.id, c.id, g.id] }
}
/** V3 delete preview: the exact subtree by ID, its counts, the distinct attached sessions and the destination. */
function assertPreview(preview, f, members = f.members) {
  assert.deepEqual(sortedKeys(preview), PROJECT.previewKeys, json(preview))
  assert.deepEqual([preview.id, preview.project_path, preview.projects, preview.tasks, preview.sessions], [f.r.id, f.r.project_path, 3, members.length, 3], json(preview))
  assert.deepEqual([sorted(preview.project_ids), sorted(preview.task_ids)], [sorted(f.projectIds), sorted(members)])
  assert.deepEqual(preview.destination, DEFAULT_DESTINATION)
  assert.ok(typeof preview.confirm_token === 'string' && preview.confirm_token.length > 0, 'a confirm token')
}
/** Nothing was deleted: every folder listed, no session call since `bridge`, the member tasks as `before`. */
async function assertNotDeleted(tb, f, before, bridge) {
  const list = await tb.projects()
  for (const id of f.projectIds) assert.ok(list.has(id), 'the folder remains: ' + id)
  assert.deepEqual(await sessionOps(tb, bridge), [], 'no session stopped or released')
  for (const id of f.members) assert.equal((await tb.task(id)).status, before.get(id), 'task ' + id + ' keeps its status')
}
const statuses = async (tb, ids) => new Map(await Promise.all(ids.map(async (id) => [id, (await tb.task(id)).status])))

row(world, 'TBP-DEL-EP-01', 'preview', 'delete {id} previews R\'s subtree (3 Projects, 6 tasks, 3 sessions, destination Default) and changes nothing', async (tb) => {
  const f = await scope(tb, 'preview')
  const [revision, bridge, before] = [(await tb.read()).revision, await tb.call('coreBridgeCount'), await statuses(tb, f.members)]
  const out = await del(tb, { id: f.r.id })
  assert.equal(out?.ok, true, json(out))
  assertPreview(out.preview, f)
  assert.equal((await tb.read()).revision, revision, 'a preview writes nothing')
  await assertNotDeleted(tb, f, before, bridge)
})

/** Member changes that keep every count (DT row: the change, made after the preview). */
const STALE = Object.freeze([
  ['a member\'s title', (tb, f) => tb.ok(TOOL.update, { id: f.t.todo, title: FIXTURE.title('renamed member') })],
  ['a subfolder\'s name', (tb, f) => tb.ok(TOOL.project, { action: action.rename, id: f.c.id, name: FIXTURE.name('C renamed') })],
  ['a new empty subfolder', (tb, f) => tb.createProject(FIXTURE.name('late child'), f.g.id)],
  ['one task out, another in', async (tb, f) => {
    await tb.ok(TOOL.update, { id: f.t.todo, project_id: f.x.id })
    await tb.ok(TOOL.update, { id: f.t.outside, project_id: f.r.id })
    f.members = f.members.map((id) => (id === f.t.todo ? f.t.outside : id))
  }],
  ['a member\'s binding swapped', async (tb, f) => {
    const [{ bindingId }] = (await tb.task(f.t.working)).sessions
    await tb.ok(TOOL.detach, { taskId: f.t.working, bindingId })
    await tb.attach(f.t.working, await worker(tb), TARGET.a.targetId)
  }],
])
for (const [label, mutate] of STALE) {
  row(world, 'TBP-DEL-DT-01', label, 'preview, then ' + label + ' (counts unchanged), then confirm: stale (field confirm_token) with no stop; a fresh preview confirms exactly its own tasks', async (tb) => {
    const f = await scope(tb, 'stale')
    const { preview } = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id })
    await mutate(tb, f)
    await tb.quiet()
    const [bridge, before] = [await tb.call('coreBridgeCount'), await statuses(tb, f.members)]
    refusedWith(await del(tb, { id: f.r.id, confirm_token: preview.confirm_token }), CODE.stale, field.token)
    await assertNotDeleted(tb, f, before, bridge)
    const fresh = (await tb.ok(TOOL.project, { action: action.delete, id: f.r.id })).preview
    assert.equal(fresh.tasks, preview.tasks, 'precondition: the same count')
    assert.notEqual(fresh.confirm_token, preview.confirm_token, 'a new token for the new scope')
    const { deleted } = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id, confirm_token: fresh.confirm_token })
    assert.deepEqual(sorted(deleted.task_ids), sorted(fresh.task_ids), 'exactly the freshly confirmed tasks')
  })
}

row(world, 'TBP-DEL-ST-01', 'commit and replay', 'confirm drops every subtree task like Drop (stop then release each session, already dropped unchanged, done → dropped), keeps them in Default, removes only R, C and G and answers one receipt; a replayed token answers the same receipt and does nothing more; a dropped task reopens from Default', async (tb) => {
  const f = await scope(tb, 'commit')
  const before = new Map(await Promise.all([...f.members, f.t.outside].map(async (id) => [id, await tb.task(id)])))
  const sessionIds = f.members.flatMap((id) => before.get(id).sessions.map((s) => s.sessionId))
  const { preview } = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id })
  assertPreview(preview, f)
  const [bridge, mark] = [await tb.call('coreBridgeCount'), await tb.noticeMark()]
  const out = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id, confirm_token: preview.confirm_token })
  const { deleted } = out
  assert.deepEqual(sortedKeys(deleted), PROJECT.deletedKeys, json(deleted))
  assert.deepEqual([deleted.id, deleted.project_path, deleted.destination], [f.r.id, f.r.project_path, DEFAULT_DESTINATION])
  assert.deepEqual([sorted(deleted.removed_project_ids), sorted(deleted.task_ids)], [sorted(f.projectIds), sorted(f.members)])
  assert.ok(typeof deleted.operation_id === 'string' && deleted.operation_id.length > 0, 'an operation id')
  assert.deepEqual(sorted(deleted.sessions.map((s) => s.sessionId)), sorted(sessionIds), 'one entry per binding: ' + json(deleted.sessions))
  for (const s of deleted.sessions) {
    assert.deepEqual(sortedKeys(s), sorted([...OWNER.sessionKeys, 'taskId']), json(s))
    assert.equal(s.outcome, OWNER.outcome.released, 'stopped then released: ' + json(s))
    assertStopThenRelease(await sessionOps(tb, bridge, s.sessionId), s.sessionId)
  }
  const list = await tb.projects()
  assert.deepEqual(f.projectIds.filter((id) => list.has(id)), [], 'R, C and G are removed')
  assert.ok(list.has(f.x.id), 'the outside folder stays')
  for (const id of f.members) {
    const t = await tb.task(id)
    assert.deepEqual([t.status, t.project_id, t.project_path, t.sessions], [STATUS.dropped, DEFAULT_DESTINATION.id, DEFAULT_DESTINATION.project_path, []], json(t))
  }
  // An already dropped task is not closed again: no second "→ dropped" line; only its move to Default (one version).
  const alreadyDropped = await tb.task(f.t.dropped)
  assert.ok(alreadyDropped.version <= before.get(f.t.dropped).version + 1, 'at most the move\'s version: ' + json(alreadyDropped))
  assert.equal(alreadyDropped.activity.filter((a) => String(a.text).includes(OWNER.statusLine(STATUS.dropped, STATUS.dropped))).length, 0, 'no second close')
  const outside = await tb.task(f.t.outside)
  assert.deepEqual([outside.status, outside.version, outside.project_id], [STATUS.todo, before.get(f.t.outside).version, f.x.id])
  await tb.quiet()
  assert.deepEqual((await tb.notices(mark)).filter((n) => n.wake === true && f.members.some((id) => String(n.text).includes(id))).map((n) => n.text), [], 'the delete is no action wake')

  const [revision, replayBridge] = [(await tb.read()).revision, await tb.call('coreBridgeCount')]
  const replay = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id, confirm_token: preview.confirm_token })
  assert.deepEqual(replay.deleted, deleted, 'the same receipt')
  assert.deepEqual([(await tb.read()).revision, await sessionOps(tb, replayBridge)], [revision, []], 'a replay does nothing more')

  const r = await reopen(tb, await reopenBodyOf(tb, f.t.done))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  const reopened = await tb.task(f.t.done)
  assert.deepEqual([reopened.status, reopened.project_id], [STATUS.todo, PROJECT.defaultId])
})

// The lead (2026-12-04): while a deletion is claimed its tasks are held from host-forced statuses and wakes, and a retried
// confirm with the same token resumes it and answers the same receipt.
row(world, 'TBP-DEL-ST-02', 'claimed', 'while the confirm\'s session stops are held in flight: a member\'s idle session starting to run does not force its awaiting_review task to in_progress, nothing wakes for the members, and a second confirm with the same token answers the same receipt as the first', async (tb) => {
  const f = await scope(tb, 'claimed')
  const sessions = (await Promise.all(f.members.map((id) => tb.task(id)))).flatMap((t) => t.sessions.map((s) => s.sessionId))
  for (const sessionId of sessions) await tb.call('coreSessionOps', { sessionId, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  const { preview } = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id })
  const mark = await tb.noticeMark()
  const first = del(tb, { id: f.r.id, confirm_token: preview.confirm_token })
  let second
  try {
    assert.ok(await until(() => tb.call('coreSessionOpsHeld'), WAIT.untilMs, WAIT.pollMs), 'precondition: a stop is held')
    const [{ sessionId: reviewSession }] = (await tb.task(f.t.review)).sessions
    await setWorker(tb, reviewSession, { running: true })
    await sleep(WAIT.quietMs)
    const held = await tb.task(f.t.review)
    assert.equal(held.status, STATUS.awaitingReview, 'a claimed task is not forced to in_progress: ' + json(held))
    second = del(tb, { id: f.r.id, confirm_token: preview.confirm_token })
  } finally {
    // Release every stop as it is held (the answers table keeps holding each new stop).
    let settled = false
    Promise.allSettled([first, second].filter(Boolean)).then(() => { settled = true })
    while (!settled) { await tb.call('coreSessionOpsRelease'); await sleep(WAIT.pollMs) }
  }
  const [a, b] = [await first, await second]
  assert.equal(a?.ok, true, json(a))
  assert.equal(b?.ok, true, 'the retried confirm resumes, not PROJECT_DELETING: ' + json(b))
  assert.deepEqual(b.deleted, a.deleted, 'the same receipt')
  await tb.quiet()
  assert.deepEqual((await tb.notices(mark)).filter((n) => n.wake === true && f.members.some((id) => String(n.text).includes(id))).map((n) => n.text), [], 'no member wakes')
  for (const id of f.members) assert.equal((await tb.task(id)).status, STATUS.dropped)
})

// R3 P2 (the review of 2026-12-06; C §3 Projects "While a deletion is claimed, other writes to its members are refused
// PROJECT_DELETING"; TBP3 §2.6: the procedures a subtree owns are part of its deletion): deleting a claimed Project's own
// procedure removes a member, so it is refused while the claim stands; an unrelated global procedure is no member.
row(world, 'R3-P2-claim:', 'procedure delete while claimed', 'while the confirm\'s session stop is held: deleting the Project\'s own procedure (used by the claimed task) is PROJECT_DELETING with no revision and it stays listed; deleting an unrelated global procedure succeeds; once released the deletion completes and removes the Project\'s procedure', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('claim procedures'))
  const local = await createProcedure(tb, procedureBody('claim local', [['A']]), p.id)
  const global = await createProcedure(tb, procedureBody('claim global', [['A']]))
  const id = await procedureTask(tb, 'claimed procedure', local.id, p.id)
  const { s } = await staff(tb, id, 'A')
  await tb.quiet()
  await tb.call('coreSessionOps', { sessionId: s, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  const { preview } = await tb.ok(TOOL.project, { action: action.delete, id: p.id })
  assert.deepEqual(preview.procedure_ids, [local.id], 'precondition: the Project owns its procedure: ' + json(preview))
  const pending = del(tb, { id: p.id, confirm_token: preview.confirm_token })
  try {
    assert.ok(await until(() => tb.call('coreSessionOpsHeld'), WAIT.untilMs, WAIT.pollMs), 'precondition: the claimed task\'s stop is held')
    const revision = (await tb.read()).revision
    refusedWith(await procedureTool(tb, { action: PROCEDURE.action.delete, id: local.id }), code.deleting)
    assert.equal((await tb.read()).revision, revision, 'a refused delete writes nothing')
    assert.ok(idsOf(await listed(tb)).includes(local.id), 'the claimed procedure stays')
    const out = await procedureTool(tb, { action: PROCEDURE.action.delete, id: global.id })
    assert.equal(out?.ok, true, 'an unrelated global procedure deletes: ' + json(out))
  } finally {
    await tb.call('coreSessionOpsRelease')
    await pending
  }
  assert.equal((await pending)?.ok, true, json(await pending))
  const left = idsOf(await listed(tb))
  assert.deepEqual([local.id, global.id].filter((x) => left.includes(x)), [], 'both procedures are gone')
})

/** C §3.1 outcomes (the fake core's answers per session): a refused stop → failed; a refused release → stopped. */
const FAILURES = Object.freeze([
  [{ [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse }, OWNER.outcome.failed],
  [{ [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse }, OWNER.outcome.stopped],
  [{}, OWNER.outcome.released],
])
row(world, 'TBP-DEL-DT-02', 'outcomes', 'one task with three sessions whose stop is refused / release refused / both fine: the receipt names failed / stopped / released per binding; the task is still dropped with no binding and the folder removed', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('outcomes'))
  const id = await openTask(tb, 'outcomes', STATUS.inProgress, { project: p.id })
  for (let i = 1; i < FAILURES.length; i += 1) await tb.attach(id, await worker(tb), TARGET.a.targetId)
  const sessions = (await tb.task(id)).sessions
  assert.equal(sessions.length, FAILURES.length, 'precondition: three bindings')
  const expected = new Map(sessions.map((s, i) => [s.sessionId, FAILURES[i][1]]))
  for (const [i, s] of sessions.entries()) await tb.call('coreSessionOps', { sessionId: s.sessionId, answers: FAILURES[i][0] })
  const { preview } = await tb.ok(TOOL.project, { action: action.delete, id: p.id })
  assert.deepEqual([preview.tasks, preview.sessions], [1, FAILURES.length])
  const { deleted } = await tb.ok(TOOL.project, { action: action.delete, id: p.id, confirm_token: preview.confirm_token })
  assert.deepEqual(new Map(deleted.sessions.map((s) => [s.sessionId, s.outcome])), expected, json(deleted.sessions))
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.sessions, t.project_id], [STATUS.dropped, [], PROJECT.defaultId])
  assert.equal((await tb.projects()).has(p.id), false)
})

row(world, 'TBP-DEL-EP-02', 'tool refusals', 'delete of Default (DEFAULT_PROJECT id), an unknown id (PROJECT_NOT_FOUND id), with an extra key (invalid-input) or a token never issued (stale confirm_token) changes nothing', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('refusals'))
  const revision = (await tb.read()).revision
  refusedWith(await del(tb, { id: PROJECT.defaultId }), code.isDefault, field.id)
  refusedWith(await del(tb, { id: PROJECT.missingId }), code.notFound, field.id)
  refusedWith(await del(tb, { id: p.id, name: p.name }), CODE.invalidInput, field.name)
  refusedWith(await del(tb, { id: p.id, confirm_token: 'fbtest-never-issued' }), CODE.stale, field.token)
  assert.equal((await tb.read()).revision, revision)
  assert.ok((await tb.projects()).has(PROJECT.defaultId) && (await tb.projects()).has(p.id))
})

row(world, 'TBP-DEL-UC-01', 'owner route', 'POST project/delete previews like the tool; a tool token is stale on the route and a route token stale on the tool; the route confirm answers {ok, revision, deleted} and replays it; then the removed id is 404, Default and bad bodies 400; an empty folder deletes with zero tasks and sessions', async (tb) => {
  const f = await scope(tb, 'route')
  const viaTool = (await tb.ok(TOOL.project, { action: action.delete, id: f.r.id })).preview
  const previewed = await routeDelete(tb, { id: f.r.id })
  assert.equal(previewed.status, ROUTE.status.ok, previewed.text)
  assertPreview(previewed.json.preview ?? previewed.json, f)
  const routeToken = (previewed.json.preview ?? previewed.json).confirm_token
  refusedRoute(await routeDelete(tb, { id: f.r.id, confirm_token: viaTool.confirm_token }), ROUTE.status.conflict, CODE.stale)
  refusedWith(await del(tb, { id: f.r.id, confirm_token: routeToken }), CODE.stale, field.token)
  const confirmed = await routeDelete(tb, { id: f.r.id, confirm_token: routeToken })
  assert.equal(confirmed.status, ROUTE.status.ok, confirmed.text)
  assert.deepEqual([confirmed.json.ok, typeof confirmed.json.revision], [true, 'number'])
  assert.deepEqual(sorted(confirmed.json.deleted.task_ids), sorted(f.members))
  const replay = await routeDelete(tb, { id: f.r.id, confirm_token: routeToken })
  assert.equal(replay.status, ROUTE.status.ok, replay.text)
  assert.deepEqual(replay.json.deleted, confirmed.json.deleted, 'the same receipt')
  refusedRoute(await routeDelete(tb, { id: f.c.id }), ROUTE.status.notFound, code.notFound)
  for (const body of [{ id: PROJECT.defaultId }, null, { id: 42 }, {}]) assert.equal((await routeDelete(tb, body)).status, ROUTE.status.badRequest, 'bad body ' + json(body))
  const empty = await tb.createProject(FIXTURE.name('empty'))
  const zero = await routeDelete(tb, { id: empty.id })
  const emptyPreview = zero.json.preview ?? zero.json
  assert.deepEqual([zero.status, emptyPreview.projects, emptyPreview.tasks, emptyPreview.sessions], [ROUTE.status.ok, 1, 0, 0], zero.text)
  assert.equal((await routeDelete(tb, { id: empty.id, confirm_token: emptyPreview.confirm_token })).status, ROUTE.status.ok)
  assert.equal((await tb.projects()).has(empty.id), false)
})