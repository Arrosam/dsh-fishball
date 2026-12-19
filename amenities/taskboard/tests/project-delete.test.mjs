// V3 Project deletion (docs/design/taskboard-v3/README.md "Project deletion is a close operation"): a preview with no
// effects, a confirm bound to the previewed scope, the commit that drops the subtree into Default, the receipt and route.
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CODE, DEFAULT_DESTINATION, FAKE_CORE, FIXTURE, OWNER, PROCEDURE, PROJECT, ROUTE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { inputs, refusedWith, row, setWorker, sortedKeys, worker } from './system/cases.mjs'
import { assertStopThenRelease, closedTask, openTask, refusedRoute, reopen, reopenBodyOf, sessionOps } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { bodyOf as procedureBody, createProcedure, idsOf, listed, procedureTask, procedureTool, staff } from './system/procedures.mjs'

const world = sharedWorld('tb-project-delete')
const { action, code, field } = PROJECT
const del = (tb, args) => tb.project({ action: action.delete, ...args })
const sorted = (list) => [...list].sort()
const routeDelete = (tb, body) => tb.post(PROJECT.route, body)

/**
 * R → C → G and an outside X: R a blocked task with no session (pending hook; v4: it replaced the todo), an in_progress
 * (idle), a dropped and a done task; C awaiting_review (idle); G a running task; X a blocked one with no session.
 */
async function scope(tb, label) {
  const [r, c, g] = await tb.chain([FIXTURE.name(label + ' R'), FIXTURE.name('C'), FIXTURE.name('G')])
  const x = await tb.createProject(FIXTURE.name(label + ' X'))
  const listed = await tb.projects()
  const projectSessionIds = [r, c, g].map((p) => listed.get(p.id).projectSessionId)
  const t = {
    blocked: await tb.addBlocked(FIXTURE.title(label + ' blocked'), {}, r.id),
    working: await openTask(tb, label + ' working', STATUS.inProgress, { project: r.id }),
    dropped: await closedTask(tb, label + ' dropped', STATUS.dropped, { project: r.id }),
    done: await closedTask(tb, label + ' done', STATUS.done, { project: r.id }),
    review: await openTask(tb, label + ' review', STATUS.awaitingReview, { project: c.id }),
    running: await openTask(tb, label + ' running', STATUS.inProgress, { project: g.id }),
    outside: await tb.addBlocked(FIXTURE.title(label + ' outside'), {}, x.id),
  }
  const [{ sessionId: runningSession }] = (await tb.task(t.running)).sessions
  await setWorker(tb, runningSession, { running: true })
  await tb.taskWhen(t.running, (task) => task.sessions[0]?.state === 'running', 'precondition: the G task\'s session runs')
  await tb.quiet()
  const members = [t.blocked, t.working, t.dropped, t.done, t.review, t.running]
  return { r, c, g, x, t, members, projectIds: [r.id, c.id, g.id], projectSessionIds }
}
/** V3 delete preview: the exact subtree by ID, its counts, the distinct attached sessions, the destination, a token. */
function assertPreview(preview, f) {
  assert.deepEqual([sortedKeys(preview), preview.id, preview.project_path, preview.projects, preview.tasks, preview.sessions, sorted(preview.project_ids), sorted(preview.task_ids), preview.destination, preview.confirm_token?.length > 0],
    [PROJECT.previewKeys, f.r.id, f.r.project_path, 3, f.members.length, 3, sorted(f.projectIds), sorted(f.members), DEFAULT_DESTINATION, true], json(preview))
  assert.deepEqual([preview.project_sessions, sorted(preview.project_session_ids)], [3, sorted(f.projectSessionIds)], 'PS1: the bound Project sessions of the subtree: ' + json(preview))
}
/** Nothing was deleted: every folder listed, no session call since `bridge`, the member tasks' statuses as `before`. */
async function assertNotDeleted(tb, f, before, bridge) {
  const list = await tb.projects()
  assert.deepEqual([f.projectIds.every((id) => list.has(id)), await sessionOps(tb, bridge), await statuses(tb, f.members)], [true, [], before])
}
const statuses = async (tb, ids) => Promise.all(ids.map(async (id) => (await tb.task(id)).status))

/** Member changes that keep every count (DT row: the change, made after the preview). */
const STALE = Object.freeze([
  ['one task out, another in', async (tb, f) => {
    await tb.ok(TOOL.update, { id: f.t.blocked, project_id: f.x.id })
    await tb.ok(TOOL.update, { id: f.t.outside, project_id: f.r.id })
    f.members = f.members.map((id) => (id === f.t.blocked ? f.t.outside : id))
  }],
  ['a member\'s binding swapped', async (tb, f) => {
    const [{ bindingId }] = (await tb.task(f.t.working)).sessions
    await tb.ok(TOOL.detach, { taskId: f.t.working, bindingId })
    await tb.attach(f.t.working, await worker(tb), TARGET.a.targetId)
  }],
])
row(world, 'TBP-DEL-DT-01', 'stale', 'preview, then ' + STALE.map(([l]) => l).join(' / ') + ' (counts unchanged), then confirm: stale (field confirm_token) with no stop; a fresh preview confirms exactly its own tasks', async (tb) => {
  await inputs(STALE, async (label, mutate) => {
    const f = await scope(tb, 'stale')
    const { preview } = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id })
    await mutate(tb, f)
    await tb.quiet()
    const [bridge, before] = [await tb.call('coreBridgeCount'), await statuses(tb, f.members)]
    refusedWith(await del(tb, { id: f.r.id, confirm_token: preview.confirm_token }), CODE.stale, field.token)
    await assertNotDeleted(tb, f, before, bridge)
    const fresh = (await tb.ok(TOOL.project, { action: action.delete, id: f.r.id })).preview
    assert.ok(fresh.tasks === preview.tasks && fresh.confirm_token !== preview.confirm_token, 'the same count, a new token')
    const { deleted } = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id, confirm_token: fresh.confirm_token })
    assert.deepEqual(sorted(deleted.task_ids), sorted(fresh.task_ids), 'exactly the freshly confirmed tasks')
  })
})

row(world, 'TBP-DEL-ST-01', 'preview, commit and replay', 'delete {id} previews R\'s subtree (3 Projects, 6 tasks, 3 sessions, destination Default) and writes nothing; confirm drops every subtree task like Drop (stop then release each session, already dropped unchanged, done → dropped), keeps them in Default, removes only R, C and G and answers one receipt; a replayed token answers the same receipt and does nothing more; a dropped task reopens from Default', async (tb) => {
  const f = await scope(tb, 'commit')
  const before = new Map(await Promise.all([...f.members, f.t.outside].map(async (id) => [id, await tb.task(id)])))
  const sessionIds = f.members.flatMap((id) => before.get(id).sessions.map((s) => s.sessionId))
  const [revision0, bridge, mark] = [(await tb.read()).revision, await tb.call('coreBridgeCount'), await tb.noticeMark()]
  const { preview } = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id })
  assertPreview(preview, f)
  await assertNotDeleted(tb, f, await statuses(tb, f.members), bridge)
  assert.equal((await tb.read()).revision, revision0, 'a preview writes nothing')
  const { deleted } = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id, confirm_token: preview.confirm_token })
  assert.deepEqual([sortedKeys(deleted), deleted.id, deleted.project_path, deleted.destination, sorted(deleted.removed_project_ids), sorted(deleted.task_ids), deleted.operation_id?.length > 0, sorted(deleted.sessions.map((s) => s.sessionId))],
    [PROJECT.deletedKeys, f.r.id, f.r.project_path, DEFAULT_DESTINATION, sorted(f.projectIds), sorted(f.members), true, sorted(sessionIds)], json(deleted))
  for (const s of deleted.sessions) {
    assert.deepEqual([sortedKeys(s), s.outcome], [sorted([...OWNER.sessionKeys, 'taskId']), OWNER.outcome.released], json(s))
    assertStopThenRelease(await sessionOps(tb, bridge, s.sessionId), s.sessionId)
  }
  const list = await tb.projects()
  assert.deepEqual([f.projectIds.filter((id) => list.has(id)), list.has(f.x.id)], [[], true], 'only R, C and G are removed')
  for (const id of f.members) {
    const t = await tb.task(id)
    assert.deepEqual([t.status, t.project_id, t.sessions], [STATUS.dropped, DEFAULT_DESTINATION.id, []], json(t))
  }
  // An already dropped task is not closed again: only its move to Default (one version), no second "→ dropped" line.
  const alreadyDropped = await tb.task(f.t.dropped)
  assert.ok(alreadyDropped.version <= before.get(f.t.dropped).version + 1 && !json(alreadyDropped.activity).includes(OWNER.statusLine(STATUS.dropped, STATUS.dropped)), json(alreadyDropped))
  const outside = await tb.task(f.t.outside)
  assert.deepEqual([outside.status, outside.version, outside.project_id], [STATUS.blocked, before.get(f.t.outside).version, f.x.id])
  await tb.quiet()
  assert.deepEqual((await tb.wakes(mark)).filter((n) => f.members.some((id) => String(n.text).includes(id))), [], 'the delete is no action wake')

  const [revision, replayBridge] = [(await tb.read()).revision, await tb.call('coreBridgeCount')]
  const replay = await tb.ok(TOOL.project, { action: action.delete, id: f.r.id, confirm_token: preview.confirm_token })
  assert.deepEqual(replay.deleted, deleted, 'the same receipt')
  assert.deepEqual([(await tb.read()).revision, await sessionOps(tb, replayBridge)], [revision, []], 'a replay does nothing more')

  assert.equal((await reopen(tb, await reopenBodyOf(tb, f.t.done))).status, ROUTE.status.ok)
  const reopened = await tb.task(f.t.done)
  assert.deepEqual([reopened.status, reopened.project_id], [STATUS.inProgress, PROJECT.defaultId])
})

// The lead (2026-12-04): a claimed deletion holds its tasks from host-forced statuses and wakes; a retried confirm resumes.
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
    assert.equal((await tb.task(f.t.review)).status, STATUS.awaitingReview, 'a claimed task is not forced to in_progress')
    second = del(tb, { id: f.r.id, confirm_token: preview.confirm_token })
  } finally {
    // Release every stop as it is held (the answers table keeps holding each new stop).
    let settled = false
    Promise.allSettled([first, second].filter(Boolean)).then(() => { settled = true })
    while (!settled) { await tb.call('coreSessionOpsRelease'); await sleep(WAIT.pollMs) }
  }
  const [a, b] = [await first, await second]
  assert.ok(a?.ok && b?.ok && json(b.deleted) === json(a.deleted), 'the retried confirm resumes with the same receipt: ' + json([a, b]))
  await tb.quiet()
  assert.deepEqual((await tb.wakes(mark)).filter((n) => f.members.some((id) => String(n.text).includes(id))).map((n) => n.text), [], 'no member wakes')
  for (const id of f.members) assert.equal((await tb.task(id)).status, STATUS.dropped)
})

// R3 P2 (2026-12-06; C §3: writes to a claimed deletion's members are PROJECT_DELETING; TBP3 §2.6: its procedures are members).
row(world, 'R3-P2-claim:', 'procedure delete while claimed', 'while the confirm\'s session stop is held: deleting the Project\'s own procedure (used by the claimed task) is project-deleting with no revision and it stays listed; deleting an unrelated global procedure succeeds; once released the deletion completes and removes the Project\'s procedure', async (tb) => {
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
    assert.deepEqual([(await tb.read()).revision, idsOf(await listed(tb)).includes(local.id)], [revision, true], 'nothing written, still listed')
    assert.equal((await procedureTool(tb, { action: PROCEDURE.action.delete, id: global.id }))?.ok, true, 'an unrelated global procedure deletes')
  } finally {
    await tb.call('coreSessionOpsRelease')
    await pending
  }
  assert.equal((await pending)?.ok, true, json(await pending))
  const left = idsOf(await listed(tb))
  assert.deepEqual([local.id, global.id].filter((x) => left.includes(x)), [], 'both procedures are gone')
})

/** C §3.1 outcomes per session (the fake core's answers): a refused stop → failed; a refused release → stopped. */
const FAILURES = Object.freeze([[{ [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse }, OWNER.outcome.failed], [{ [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse }, OWNER.outcome.stopped]])
row(world, 'TBP-DEL-DT-02', 'outcomes', 'one task with two sessions whose stop / release is refused: the receipt names failed / stopped per binding; the task is still dropped with no binding and the folder removed', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('outcomes'))
  const id = await openTask(tb, 'outcomes', STATUS.inProgress, { project: p.id })
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  const sessions = (await tb.task(id)).sessions
  for (const [i, s] of sessions.entries()) await tb.call('coreSessionOps', { sessionId: s.sessionId, answers: FAILURES[i][0] })
  const { preview } = await tb.ok(TOOL.project, { action: action.delete, id: p.id })
  const { deleted } = await tb.ok(TOOL.project, { action: action.delete, id: p.id, confirm_token: preview.confirm_token })
  assert.deepEqual(new Map(deleted.sessions.map((s) => [s.sessionId, s.outcome])), new Map(sessions.map((s, i) => [s.sessionId, FAILURES[i][1]])), json(deleted.sessions))
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.sessions, (await tb.projects()).has(p.id)], [STATUS.dropped, [], false])
})

row(world, 'TBP-DEL-EP-02', 'tool refusals', 'delete of Default (default-project id), an unknown id (project-not-found id), with an extra key (invalid-input) or a token never issued (stale confirm_token) changes nothing', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('refusals'))
  const revision = (await tb.read()).revision
  refusedWith(await del(tb, { id: PROJECT.defaultId }), code.isDefault, field.id)
  refusedWith(await del(tb, { id: PROJECT.missingId }), code.notFound, field.id)
  refusedWith(await del(tb, { id: p.id, name: p.name }), CODE.invalidInput, field.name)
  refusedWith(await del(tb, { id: p.id, confirm_token: 'fbtest-never-issued' }), CODE.stale, field.token)
  assert.deepEqual([(await tb.read()).revision, (await tb.projects()).has(p.id)], [revision, true])
})

row(world, 'TBP-DEL-UC-01', 'owner route', 'POST project/delete previews like the tool; a tool token is stale on the route and a route token stale on the tool; the route confirm answers {ok, revision, deleted} and replays it; then the removed id is 404, Default and bad bodies 400; an empty folder deletes with zero tasks and sessions', async (tb) => {
  const f = await scope(tb, 'route')
  const previewed = await routeDelete(tb, { id: f.r.id })
  assert.equal(previewed.status, ROUTE.status.ok, previewed.text)
  const routeToken = (previewed.json.preview ?? previewed.json).confirm_token
  // TB2a: tool delete is removed from main (project-not-allowed); the owner route owns preview/confirm/replay.
  const removedTool = await tb.call('tool', { sessionId: tb.manager, name: TOOL.project, args: { action: action.delete, id: f.r.id } })
  assert.deepEqual([removedTool.value?.ok, removedTool.value?.code, removedTool.value?.field], [false, PROJECT.code.notAllowed, field.action], json(removedTool))
  const confirmed = await routeDelete(tb, { id: f.r.id, confirm_token: routeToken })
  assert.deepEqual([confirmed.status, confirmed.json.ok, typeof confirmed.json.revision, sorted(confirmed.json.deleted.task_ids)], [ROUTE.status.ok, true, 'number', sorted(f.members)], confirmed.text)
  const replay = await routeDelete(tb, { id: f.r.id, confirm_token: routeToken })
  assert.deepEqual([replay.status, replay.json.deleted], [ROUTE.status.ok, confirmed.json.deleted], 'the same receipt')
  refusedRoute(await routeDelete(tb, { id: f.c.id }), ROUTE.status.notFound, code.notFound)
  for (const body of [{ id: PROJECT.defaultId }, { id: 42 }]) assert.equal((await routeDelete(tb, body)).status, ROUTE.status.badRequest, 'bad body ' + json(body))
  const empty = await tb.createProject(FIXTURE.name('empty'))
  const zero = (await routeDelete(tb, { id: empty.id })).json
  const emptyPreview = zero.preview ?? zero
  assert.deepEqual([emptyPreview.projects, emptyPreview.tasks, emptyPreview.sessions], [1, 0, 0])
  assert.equal((await routeDelete(tb, { id: empty.id, confirm_token: emptyPreview.confirm_token })).status, ROUTE.status.ok)
  assert.equal((await tb.projects()).has(empty.id), false)
})
