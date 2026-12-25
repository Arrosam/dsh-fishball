// PS1 Project deletion rows through the booted DSH system world (design §6.3, lead deletion contract):
// preview snapshot project_session_ids/project_sessions, token snapshot staleness, archive-before-close,
// archive failure releases the claim with no task/session mutation or receipt and the same token retries,
// partial archive idempotence, and unchanged receipt shape. Written from requirements only.
import assert from 'node:assert/strict'
import { CODE, DEFAULT_DESTINATION, FIXTURE, PROJECT, ROUTE, STATUS, TOOL } from './system/constants.mjs'
import { refusedWith, row, sortedKeys } from './system/cases.mjs'
import { openTask } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { BOUND_STATES, EXPLICIT_STARTS, archiveFacts, archiveRoute, createSettledProject, ps1Calls, ps1Wait, refusedRoute, resetPs1, seedFailedStart, sessionCalls, setPs1, sorted, storedProject, storedProjects, unarchiveRoute } from './ps1/system-helpers.mjs'

const world = sharedWorld('tb-ps1-project-delete')
const { code, field } = PROJECT
const previewViaTool = async (tb, id) => { const out = await tb.ok(TOOL.project, { action: PROJECT.action.delete, id }); return out.preview ?? out }
const previewViaRoute = async (tb, id) => {
  const r = await tb.post(PROJECT.route, { id })
  assert.equal(r.status, ROUTE.status.ok, 'route preview: ' + r.text)
  return r.json.preview ?? r.json
}
const legacyIdOf = (label) => 'p_fbtest_ps1_del_' + label + '_' + FIXTURE.name('id').replace(/[^a-z0-9]/gi, '').slice(-8)
const UNBOUND = Object.freeze({ ensure: [{ action: 'reject', code: 'fbtest-del-unbound', repeat: true }] })
async function makeSubtree(tb, label) {
  const root = await createSettledProject(tb, FIXTURE.name(label + ' root'))
  const child = await createSettledProject(tb, FIXTURE.name(label + ' child'), root.id)
  const grand = await createSettledProject(tb, FIXTURE.name(label + ' grand'), child.id)
  const outside = await createSettledProject(tb, FIXTURE.name(label + ' outside'))
  const legacyId = legacyIdOf(label)
  await tb.call('boardSeedProject', { project: { id: legacyId, name: FIXTURE.name(label + ' legacy'), parent_project_id: root.id } })
  // A failed start is never retried by itself (owner, 2026-12-22): it stays failed/unbound until the row starts it. The
  // persistent reject makes any unexpected ensure fail too.
  await setPs1(tb, UNBOUND)
  const failed = (await tb.project({ action: PROJECT.action.create, name: FIXTURE.name(label + ' failed'), parent_project_id: child.id, goal: 'g', criteria: 'c', background: 'b' })).project
  assert.equal(failed.projectSessionStatus, PROJECT.status.startFailed)
  const task = await openTask(tb, label + ' task', STATUS.inProgress, { project: child.id })
  await tb.quiet()
  return { root, child, grand, outside, legacyId, failed, task }
}

row(world, 'PS1-DEL-PREVIEW-01', 'preview snapshot and token staleness', 'delete preview adds project_session_ids of the bound Project sessions in the subtree (skipping legacy/start-failed unbound descendants) and project_sessions count, writes nothing, and both tool and route previews agree; binding an unbound descendant Project after preview makes the old confirm_token stale with no archive call; a fresh preview names all bound sessions and confirm archives exactly that snapshot once, removes the whole subtree including legacy/unbound Projects, drops tasks to Default and keeps the receipt shape', async (tb) => {
  const f = await makeSubtree(tb, 'preview')
  const revision = (await tb.read()).revision
  const callsBefore = await ps1Calls(tb)
  const storedBefore = await storedProjects(tb)
  const preview = await previewViaTool(tb, f.root.id)
  assert.deepEqual(sortedKeys(preview), [...PROJECT.previewKeys].sort(), 'preview keys: ' + json(preview))
  const boundIds = sorted([f.root, f.child, f.grand].map((project) => project.projectSessionId))
  assert.deepEqual([preview.project_sessions, sorted(preview.project_session_ids)], [3, boundIds], 'bound Project sessions of the subtree: ' + json(preview))
  assert.deepEqual([preview.projects, preview.tasks, preview.sessions, sorted(preview.project_ids), sorted(preview.task_ids)], [5, 1, 1, sorted([f.root.id, f.child.id, f.grand.id, f.failed.id, f.legacyId]), [f.task]], 'subtree counts: ' + json(preview))
  assert.deepEqual(preview.destination, DEFAULT_DESTINATION)
  assert.ok(preview.confirm_token?.length > 0)
  const routePreview = await previewViaRoute(tb, f.root.id)
  assert.deepEqual(sortedKeys(routePreview), [...PROJECT.previewKeys].sort())
  assert.deepEqual([routePreview.project_sessions, sorted(routePreview.project_session_ids)], [3, boundIds])
  assert.deepEqual([(await tb.read()).revision, sessionCalls(await ps1Calls(tb)), await storedProjects(tb)], [revision, sessionCalls(callsBefore), storedBefore], 'preview writes nothing')

  // Bind the previously unbound start-failed descendant after preview: old token is stale.
  await setPs1(tb, {})
  const started = await tb.project({ action: PROJECT.action.start, id: f.failed.id })
  assert.equal(started?.ok, true, 'start the descendant: ' + json(started))
  assert.equal(started.project.projectSessionStatus, PROJECT.status.active)
  assert.equal((await storedProject(tb, f.failed.id)).projectSessionId, f.failed.projectSessionId)
  const archiveBefore = (await ps1Calls(tb)).archive.length
  const taskBefore = await tb.task(f.task)
  const stale = await tb.project({ action: PROJECT.action.delete, id: f.root.id, confirm_token: preview.confirm_token })
  refusedWith(stale, CODE.stale, field.token)
  assert.equal((await ps1Calls(tb)).archive.length, archiveBefore, 'stale token makes no archive call')
  assert.deepEqual([await tb.task(f.task), (await storedProjects(tb)).some((project) => project.id === f.root.id)], [taskBefore, true], 'stale confirm changes nothing')

  const fresh = await previewViaTool(tb, f.root.id)
  const allBound = sorted([f.root, f.child, f.grand].map((project) => project.projectSessionId).concat(f.failed.projectSessionId))
  assert.deepEqual([fresh.projects, fresh.project_sessions, sorted(fresh.project_session_ids)], [5, 4, allBound], 'fresh preview includes the newly bound session: ' + json(fresh))
  const out = await tb.ok(TOOL.project, { action: PROJECT.action.delete, id: f.root.id, confirm_token: fresh.confirm_token })
  const deleted = out.deleted
  assert.deepEqual(sortedKeys(deleted), [...PROJECT.deletedKeys].sort(), 'receipt shape unchanged: ' + json(deleted))
  assert.deepEqual([deleted.id, sorted(deleted.removed_project_ids), sorted(deleted.task_ids), deleted.destination], [f.root.id, sorted([f.root.id, f.child.id, f.grand.id, f.failed.id, f.legacyId]), [f.task], DEFAULT_DESTINATION])
  const archiveCalls = (await ps1Calls(tb)).archive.slice(archiveBefore)
  assert.equal(archiveCalls.length, 1, 'one projectSessions.archive call')
  assert.deepEqual([archiveCalls[0].request.projectId, sorted(archiveCalls[0].request.projectSessionIds)], [f.root.id, allBound], 'archives the confirmed snapshot')
  const archivedIds = await tb.call('corePs1ArchivedIds')
  for (const id of allBound) assert.ok(archivedIds.includes(id), 'archived ' + id)
  const list = await tb.projects()
  assert.deepEqual([f.root.id, f.child.id, f.grand.id, f.failed.id, f.legacyId].filter((id) => list.has(id)), [], 'whole subtree including legacy/unbound Projects removed')
  assert.equal(list.has(f.outside.id), true, 'outside sibling remains')
  const taskAfter = await tb.task(f.task)
  assert.deepEqual([taskAfter.status, taskAfter.project_id, taskAfter.sessions], [STATUS.dropped, PROJECT.defaultId, []], json(taskAfter))
})

row(world, 'PS1-DEL-ST-01', 'archives before task close and claim snapshot', 'while the confirm\'s projectSessions.archive is held: the deletion claim exists with project_session_ids, every task is still open/attached, no task session stop/release happened and the Projects remain; releasing completes the deletion, closes tasks to Default and removes the Projects', async (tb) => {
  const f = await makeSubtree(tb, 'held')
  const preview = await previewViaRoute(tb, f.root.id)
  const boundIds = sorted([f.root, f.child, f.grand].map((project) => project.projectSessionId))
  const before = { task: await tb.task(f.task), bridge: await tb.call('coreBridgeCount'), archive: (await ps1Calls(tb)).archive.length }
  await setPs1(tb, { ...UNBOUND, archive: [{ action: 'wait' }] })
  const deleting = tb.post(PROJECT.route, { id: f.root.id, confirm_token: preview.confirm_token })
  deleting.catch(() => {})
  try {
    await ps1Wait(tb, async () => (await ps1Calls(tb)).archive.length > before.archive && Boolean((await tb.storedBoard()).deletion), 'precondition: claim held in archive')
    const stored = await tb.storedBoard()
    assert.ok(stored.deletion, 'claim exists')
    assert.deepEqual(sorted(stored.deletion.project_session_ids ?? []), boundIds, 'claim stores the project_session_ids snapshot: ' + json(stored.deletion))
    assert.deepEqual([await tb.task(f.task), await tb.call('coreBridgeCount'), (await storedProjects(tb)).some((project) => project.id === f.root.id)], [before.task, before.bridge, true], 'tasks, sessions and Projects untouched while archive is in flight')
    await tb.call('corePs1Release', {})
    const done = await deleting
    assert.equal(done.status, ROUTE.status.ok, 'deletion completes: ' + done.text)
    assert.equal(done.json.ok, true)
  } finally { await resetPs1(tb); await deleting.catch(() => {}) }
  assert.equal((await storedProjects(tb)).some((project) => project.id === f.root.id), false, 'subtree removed')
  const task = await tb.task(f.task)
  assert.deepEqual([task.status, task.project_id, task.sessions], [STATUS.dropped, PROJECT.defaultId, []])
  const archivedIds = await tb.call('corePs1ArchivedIds')
  for (const id of boundIds) assert.ok(archivedIds.includes(id), 'archived ' + id)
})

row(world, 'PS1-DEL-FAIL-01', 'archive refusal releases claim and retry', 'when core projectSessions.archive refuses or throws, the confirm returns the refusal, releases deletion (board.deletion null), leaves tasks/bindings/Projects unmutated and writes no receipt; retrying the same confirm_token succeeds and archives once; a partial archive failure likewise releases the claim and the retry re-archives idempotently and finalizes', async (tb) => {
  const f = await makeSubtree(tb, 'refuse')
  const preview = await previewViaRoute(tb, f.root.id)
  const boundIds = sorted([f.root, f.child, f.grand].map((project) => project.projectSessionId))
  const before = { read: await tb.read(), task: await tb.task(f.task), bridge: await tb.call('coreBridgeCount'), stored: await storedProjects(tb), revisions: (await tb.storedBoard()).deletions?.length ?? 0, archive: (await ps1Calls(tb)).archive.length }
  try {
    await setPs1(tb, { ...UNBOUND, archive: [{ action: 'refuse', code: 'fbtest-del-refused' }] })
    const failed = await tb.post(PROJECT.route, { id: f.root.id, confirm_token: preview.confirm_token })
    refusedRoute(failed, ROUTE.status.conflict, 'fbtest-del-refused')
    const boardDoc = await tb.storedBoard()
    assert.equal(boardDoc.deletion ?? null, null, 'claim released')
    assert.equal((boardDoc.deletions ?? []).length, before.revisions, 'no receipt written')
    assert.deepEqual(await storedProjects(tb), before.stored, 'Project records unchanged')
    assert.deepEqual(await tb.task(f.task), before.task, 'task status/bindings unchanged')
    assert.equal(await tb.call('coreBridgeCount'), before.bridge, 'no task session stop/release')
    const archiveCalls = (await ps1Calls(tb)).archive.slice(before.archive)
    assert.equal(archiveCalls.length, 1)
    assert.deepEqual([archiveCalls[0].request.projectId, sorted(archiveCalls[0].request.projectSessionIds)], [f.root.id, boundIds])
    await setPs1(tb, UNBOUND)
    const retried = await tb.post(PROJECT.route, { id: f.root.id, confirm_token: preview.confirm_token })
    assert.equal(retried.status, ROUTE.status.ok, 'retry with the same token succeeds: ' + retried.text)
    assert.equal(retried.json.ok, true)
    assert.equal(retried.json.deleted?.id, f.root.id)
    assert.equal((await tb.storedBoard()).deletion ?? null, null)
    assert.equal((await storedProjects(tb)).some((project) => project.id === f.root.id), false)
    const task = await tb.task(f.task)
    assert.deepEqual([task.status, task.project_id, task.sessions], [STATUS.dropped, PROJECT.defaultId, []])
    const archivedIds = await tb.call('corePs1ArchivedIds')
    for (const id of boundIds) assert.ok(archivedIds.includes(id), 'archived ' + id)
  } finally { await resetPs1(tb) }

  // Partial archive failure: claim released, retry same token re-archives idempotently and finalizes.
  const p = await makeSubtree(tb, 'partial')
  const partialPreview = await previewViaRoute(tb, p.root.id)
  const partialIds = sorted([p.root, p.child, p.grand].map((project) => project.projectSessionId))
  // From the stored board: the tool shows no task of an archived Project, which the partial archive leaves behind.
  const storedTask = async () => (await tb.storedBoard()).tasks.find((task) => task.id === p.task)
  const partialBefore = { read: await tb.read(), task: await storedTask(), stored: await storedProjects(tb), receipts: ((await tb.storedBoard()).deletions ?? []).length, archive: (await ps1Calls(tb)).archive.length }
  try {
    await setPs1(tb, { ...UNBOUND, archive: [{ action: 'partial', archiveCount: 1, code: 'fbtest-del-partial' }] })
    const failed = await tb.post(PROJECT.route, { id: p.root.id, confirm_token: partialPreview.confirm_token })
    refusedRoute(failed, ROUTE.status.conflict, 'fbtest-del-partial')
    const boardDoc = await tb.storedBoard()
    assert.equal(boardDoc.deletion ?? null, null, 'claim released after partial archive')
    assert.equal((boardDoc.deletions ?? []).length, partialBefore.receipts, 'no receipt for partial failure')
    assert.deepEqual(await storedProjects(tb), partialBefore.stored)
    assert.deepEqual(await storedTask(), partialBefore.task)
    const archivedIdsAfterPartial = await tb.call('corePs1ArchivedIds')
    assert.equal(partialIds.filter((id) => archivedIdsAfterPartial.includes(id)).length, 1, 'one session archived before failure')
    await setPs1(tb, UNBOUND)
    const from = (await ps1Calls(tb)).archive.length
    const retried = await tb.post(PROJECT.route, { id: p.root.id, confirm_token: partialPreview.confirm_token })
    assert.equal(retried.status, ROUTE.status.ok, 'partial retry succeeds: ' + retried.text)
    const calls = (await ps1Calls(tb)).archive.slice(from)
    assert.equal(calls.length, 1)
    assert.deepEqual([calls[0].request.projectId, sorted(calls[0].request.projectSessionIds)], [p.root.id, partialIds], 'retry re-sends the same snapshot')
    assert.equal((await storedProjects(tb)).some((project) => project.id === p.root.id), false)
    assert.equal(((await tb.storedBoard()).deletions ?? []).length, partialBefore.receipts + 1, 'one receipt after successful retry')
    const archivedFinal = await tb.call('corePs1ArchivedIds')
    for (const id of partialIds) assert.ok(archivedFinal.includes(id), 'archived ' + id)
    const task = await tb.task(p.task)
    assert.deepEqual([task.status, task.project_id, task.sessions], [STATUS.dropped, PROJECT.defaultId, []])
  } finally { await resetPs1(tb) }
})

const confirmRoute = (tb, id, preview) => tb.post(PROJECT.route, { id, confirm_token: preview.confirm_token })
/** Preview and confirm delete the Project, archiving exactly `sessions` before the record goes. */
async function assertDeletes(tb, project, sessions) {
  const preview = await previewViaRoute(tb, project.id)
  assert.deepEqual(preview.project_session_ids, sessions, 'the preview names the bound session')
  const from = (await ps1Calls(tb)).archive.length
  const done = await confirmRoute(tb, project.id, preview)
  assert.equal(done.status, ROUTE.status.ok, 'delete: ' + done.text)
  assert.equal(done.json.deleted?.id, project.id, done.text)
  if (sessions.length) {
    assert.deepEqual((await ps1Calls(tb)).archive.slice(from).map((call) => call.request), [{ projectId: project.id, projectSessionIds: sessions, skipLost: true }], 'one core archive, skipping a lost session')
    assert.ok((await tb.call('corePs1ArchivedIds')).includes(project.projectSessionId), 'its session is archived')
  }
  assert.equal(await storedProject(tb, project.id), null, 'the Project is gone')
  assert.equal((await tb.storedBoard()).deletion ?? null, null, 'the claim is finished')
}
for (const state of BOUND_STATES) {
  row(world, 'PS1-DEL-FAILED-DT-01-' + state, 'delete a failed start that is ' + state, 'a Project at start-failed+' + state + ': core refusing the archive reaches the caller, releases the claim and changes nothing; then the delete archives the session (skipLost) while the Project is still stored, and removes the Project', async (tb) => {
    try {
      const project = await seedFailedStart(tb, state)
      const before = await tb.storedBoard()
      const preview = await previewViaRoute(tb, project.id)
      await setPs1(tb, { archive: [{ action: 'refuse', code: 'fbtest-del-core-refused' }] })
      refusedRoute(await confirmRoute(tb, project.id, preview), ROUTE.status.conflict, 'fbtest-del-core-refused')
      const after = await tb.storedBoard()
      assert.deepEqual([after.deletion ?? null, after.projects, after.tasks, after.deletions ?? []], [null, before.projects, before.tasks, before.deletions ?? []], 'claim released, nothing changed, no receipt')
      await setPs1(tb, { archive: [{ action: 'wait' }] })
      const deleting = assertDeletes(tb, project, [project.projectSessionId])
      deleting.catch(() => {})
      await ps1Wait(tb, async () => (await tb.call('corePs1Held')) === 1, 'core holds the archive')
      assert.deepEqual(await storedProject(tb, project.id), project, 'the session is archived first: the Project is still stored')
      await tb.call('corePs1Release', {})
      await deleting
    } finally { await resetPs1(tb) }
  })
}
row(world, 'PS1-DEL-FAILED-DT-01-unbound', 'delete a start that failed before binding', 'a Project at start-failed+failed is deleted by preview and confirm; it has no session to archive', async (tb) => {
  await assertDeletes(tb, await seedFailedStart(tb, PROJECT.handoff.failed), [])
})

/** How the start that is in flight ends. */
const ENDS = Object.freeze([
  { ends: 'succeeds', plan: { action: 'waitAfterBind' }, status: PROJECT.status.active },
  { ends: 'fails', plan: { action: 'reject', hold: true, afterBind: true, code: 'fbtest-del-retry-failed' }, status: PROJECT.status.startFailed },
])
for (const { by, id, start } of EXPLICIT_STARTS) for (const { ends, plan, status } of ENDS) {
  row(world, 'PS1-FAILED-INFLIGHT-ST-01-' + id + '-' + ends, 'archive, unarchive and delete during ' + by, 'while ' + by + ' of a start-failed+bound Project runs, archive, unarchive and the delete confirm are refused project-session-unavailable with no core archive/unarchive call, no claim and no board write; once it ' + ends + ' all three work', async (tb) => {
    try {
      const project = await seedFailedStart(tb, PROJECT.handoff.bound)
      const preview = await previewViaRoute(tb, project.id)
      await setPs1(tb, { ensure: [plan] })
      const running = start(tb, project.id)
      running.catch(() => {})
      await ps1Wait(tb, async () => (await tb.call('corePs1Held')) === 1, 'the start is held in ensure')
      const before = await archiveFacts(tb)
      for (const [label, attempt] of [
        ['archive', () => archiveRoute(tb, { projectId: project.id })], ['unarchive', () => unarchiveRoute(tb, { projectId: project.id })],
        ['delete confirm', () => confirmRoute(tb, project.id, preview)],
      ]) {
        const answer = await attempt()
        assert.deepEqual([label, answer.status, answer.json?.code], [label, ROUTE.status.conflict, code.sessionUnavailable], answer.text)
        assert.deepEqual(await archiveFacts(tb), before, label + ': no core call, no claim, no write')
      }
      await tb.call('corePs1Release', {})
      await running
      assert.equal((await storedProject(tb, project.id)).projectSessionStatus, status, 'the start ' + ends)
      for (const route of [archiveRoute, unarchiveRoute]) {
        const answer = await route(tb, { projectId: project.id })
        assert.equal(answer.status, ROUTE.status.ok, 'after it settled: ' + answer.text)
      }
      await assertDeletes(tb, project, [project.projectSessionId])
    } finally { await resetPs1(tb) }
  })
}
