// PS1 owner routes in the booted DSH system world (design §2.1, §6.2, §7): POST project-icon, project/rename,
// project/archive, project/unarchive and GET project-session, plus live board/frame Project entries
// (icon, session binding, archived and running read live). Written from requirements only.
import assert from 'node:assert/strict'
import { CODE, FAKE_CORE, FIXTURE, PROJECT, ROUTE } from './system/constants.mjs'
import { refusedWith, row, sortedKeys } from './system/cases.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { BOUND_STATES, BRIEF, EXPLICIT_STARTS, archiveFacts, archiveRoute, createBody, createSettledProject, entryOf, firstTurnsDone, iconRoute, ps1Calls, ps1Wait, refusedRoute, renameRoute, resetPs1, seedFailedStart, sessionCalls, sessionRoute, setPs1, sorted, startRoute, storedProject, storedProjects, unarchiveRoute } from './ps1/system-helpers.mjs'

const world = sharedWorld('tb-ps1-owner-routes')
const { code, field } = PROJECT
const claimHelper = async (tb, projectId) => {
  const previewResponse = await tb.post(PROJECT.route, { id: projectId })
  assert.equal(previewResponse.status, ROUTE.status.ok, 'preview: ' + previewResponse.text)
  const preview = previewResponse.json.preview ?? previewResponse.json
  const before = await ps1Calls(tb)
  await setPs1(tb, { archive: [{ action: 'wait' }] })
  const deleting = tb.post(PROJECT.route, { id: projectId, confirm_token: preview.confirm_token })
  deleting.catch(() => {})
  await ps1Wait(tb, async () => {
    const calls = await ps1Calls(tb)
    return calls.archive.length > before.archive.length && Boolean((await tb.storedBoard()).deletion)
  }, 'precondition: deletion claim held before archive')
  // Do not return the pending promise directly from this async helper: it would await the held deletion.
  return { deleting }
}

row(world, 'PS1-ICON-DT-01', 'project-icon refusals and accepted states', 'POST project-icon refuses missing/nonstring/unknown icon invalid-input field icon, missing/blank/nonstring projectId invalid-input field projectId and an unknown Project 404 project-not-found field projectId, writing nothing; the same icon is a no-op; changing it at active/starting/start-failed/archived accepts, bumps revision/frame and returns {ok, revision, project} with every built-in icon accepted, changing no session id, brief, status, tasks, wakes, cards or history', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('ps1 icon active'))
  const revision0 = (await tb.read()).revision
  const stored0 = await storedProject(tb, p.id)
  const calls0 = await ps1Calls(tb)
  const bad = [
    ['missing icon', { projectId: p.id }, field.icon], ['null icon', { projectId: p.id, icon: null }, field.icon],
    ['number icon', { projectId: p.id, icon: 42 }, field.icon], ['empty icon', { projectId: p.id, icon: '' }, field.icon],
    ['blank icon', { projectId: p.id, icon: '   ' }, field.icon], ['unknown icon', { projectId: p.id, icon: 'not-a-project-icon' }, field.icon],
    ['missing projectId', { icon: 'flag' }, field.routeProjectId], ['null projectId', { projectId: null, icon: 'flag' }, field.routeProjectId],
    ['number projectId', { projectId: 42, icon: 'flag' }, field.routeProjectId], ['blank projectId', { projectId: '   ', icon: 'flag' }, field.routeProjectId],
  ]
  for (const [label, body, expectedField] of bad) {
    const r = await iconRoute(tb, body)
    refusedRoute(r, ROUTE.status.badRequest, CODE.invalidInput, expectedField)
    assert.deepEqual([(await tb.read()).revision, await storedProject(tb, p.id), sessionCalls(await ps1Calls(tb))], [revision0, stored0, sessionCalls(calls0)], label + ': writes nothing')
  }
  refusedRoute(await iconRoute(tb, { projectId: PROJECT.missingId, icon: 'flag' }), ROUTE.status.notFound, code.notFound, field.routeProjectId)
  assert.deepEqual([(await tb.read()).revision, await storedProject(tb, p.id)], [revision0, stored0], 'unknown Project writes nothing')
  const task = await tb.addOne(FIXTURE.title('ps1 icon task'), {}, p.id)
  await tb.quiet()
  const taskBefore = await tb.task(task)
  const readBefore = await tb.read()
  const mark = await tb.noticeMark()
  const callsBefore = await ps1Calls(tb)
  const revisionBefore = (await tb.read()).revision
  assert.ok(await tb.call('coreWatch', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic }), 'topic offers onChange')
  const framesBefore = await tb.call('coreWatchCount', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })
  const changed = await iconRoute(tb, { projectId: p.id, icon: 'rocket' })
  assert.equal(changed.status, ROUTE.status.ok, changed.text)
  const body = changed.json
  assert.deepEqual([body.ok, typeof body.revision, body.revision > revisionBefore], [true, 'number', true], json(body))
  assert.equal(body.revision, (await tb.read()).revision, 'response revision is the board revision')
  assert.deepEqual(sortedKeys(body.project), [...PROJECT.entryKeys].sort())
  assert.deepEqual([body.project.id, body.project.icon, body.project.projectSessionId, body.project.projectSessionStatus], [p.id, 'rocket', p.projectSessionId, PROJECT.status.active])
  const storedAfter = await storedProject(tb, p.id)
  assert.equal(storedAfter.icon, 'rocket')
  for (const key of ['projectSessionId', 'projectSessionStatus', 'brief', 'projectHandoff', 'id', 'name', 'parent_project_id']) assert.deepEqual(storedAfter[key], stored0[key], 'icon change keeps ' + key)
  const readAfterIcon = await tb.read()
  assert.deepEqual([await tb.task(task), readAfterIcon.tasks, readAfterIcon.memos, readAfterIcon.targets, readAfterIcon.watchHooks, readAfterIcon.unassigned, readAfterIcon.revision, await tb.noticeMark(), sessionCalls(await ps1Calls(tb))], [taskBefore, readBefore.tasks, readBefore.memos, readBefore.targets, readBefore.watchHooks, readBefore.unassigned, body.revision, mark, sessionCalls(callsBefore)], 'icon change touches no task, other read data, wake, card or session call')
  assert.ok((await tb.call('coreWatchCount', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })) > framesBefore, 'icon change republishes a frame')
  const frame = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
  assert.equal(frame.managerSessionId, tb.manager)
  const frameEntry = frame.board.projects.find((project) => project.id === p.id)
  assert.deepEqual(sortedKeys(frameEntry), [...PROJECT.entryKeys].sort())
  assert.equal(frameEntry.icon, 'rocket')
  const same = await iconRoute(tb, { projectId: p.id, icon: 'rocket' })
  assert.equal(same.status, ROUTE.status.ok, same.text)
  assert.deepEqual([same.json.ok, same.json.revision, same.json.project.icon, (await tb.read()).revision], [true, body.revision, 'rocket', body.revision], 'same icon is a revision-preserving no-op')
  for (const icon of PROJECT.icons.filter((item) => item !== 'rocket')) {
    const r = await iconRoute(tb, { projectId: p.id, icon })
    assert.equal(r.status, ROUTE.status.ok, icon + ': ' + r.text)
    assert.deepEqual([r.json.ok, r.json.project.icon], [true, icon], icon)
  }
  assert.equal((await storedProject(tb, p.id)).icon, PROJECT.icons.at(-1))

  // starting (committed before ensure resolves; reserved, not yet bound/active)
  try {
    await setPs1(tb, { ensure: [{ action: 'wait' }] })
    const name = FIXTURE.name('ps1 icon starting')
    const creating = tb.project(createBody(name))
    creating.catch(() => {})
    const starting = await ps1Wait(tb, async () => {
      const entry = (await tb.board()).projects.find((project) => project.name === name)
      return entry?.projectSessionStatus === PROJECT.status.starting ? entry : null
    }, 'precondition: Project committed in starting state while ensure is held')
    const r = await iconRoute(tb, { projectId: starting.id, icon: 'flag' })
    assert.equal(r.status, ROUTE.status.ok, 'starting accepts icon: ' + r.text)
    assert.deepEqual([r.json.project.icon, r.json.project.projectSessionStatus, r.json.project.projectSessionId], ['flag', PROJECT.status.starting, starting.projectSessionId], json(r.json))
    const storedStarting = await storedProject(tb, starting.id)
    assert.deepEqual([storedStarting.icon, storedStarting.projectSessionStatus, storedStarting.projectSessionId, storedStarting.projectHandoff.state], ['flag', PROJECT.status.starting, starting.projectSessionId, PROJECT.handoff.reserved])
    await tb.call('corePs1Release', {})
    const created = await creating
    assert.equal(created?.ok, true, 'create completes after release: ' + json(created))
    assert.deepEqual([created.project.icon, created.project.projectSessionId, created.project.projectSessionStatus], ['flag', starting.projectSessionId, PROJECT.status.active])
    assert.deepEqual(created.session, { sessionId: starting.projectSessionId, status: PROJECT.status.active })
  } finally { await resetPs1(tb) }

  // start-failed
  try {
    await setPs1(tb, { ensure: [{ action: 'reject', code: 'fbtest-icon-start-failed' }] })
    const failed = await tb.project(createBody(FIXTURE.name('ps1 icon start failed')))
    assert.equal(failed?.ok, true)
    assert.equal(failed.project.projectSessionStatus, PROJECT.status.startFailed)
    const r = await iconRoute(tb, { projectId: failed.project.id, icon: 'wrench' })
    assert.equal(r.status, ROUTE.status.ok, 'start-failed accepts icon: ' + r.text)
    assert.deepEqual([r.json.project.icon, r.json.project.projectSessionStatus], ['wrench', PROJECT.status.startFailed])
    const stored = await storedProject(tb, failed.project.id)
    assert.deepEqual([stored.icon, stored.projectSessionStatus, stored.projectSessionId, stored.projectHandoff.state, stored.projectHandoff.lastError], ['wrench', PROJECT.status.startFailed, failed.project.projectSessionId, PROJECT.handoff.failed, 'fbtest-icon-start-failed'])
  } finally { await resetPs1(tb) }

  // archived
  const archiveP = await tb.createProject(FIXTURE.name('ps1 icon archived'))
  const archived = await archiveRoute(tb, { projectId: archiveP.id })
  assert.equal(archived.status, ROUTE.status.ok, archived.text)
  assert.equal((await entryOf(tb, archiveP.id)).archived, true)
  const storedArchivedBefore = await storedProject(tb, archiveP.id)
  const r = await iconRoute(tb, { projectId: archiveP.id, icon: 'book' })
  assert.equal(r.status, ROUTE.status.ok, 'archived accepts icon: ' + r.text)
  assert.deepEqual([r.json.project.icon, r.json.project.archived], ['book', true])
  const storedArchivedAfter = await storedProject(tb, archiveP.id)
  assert.deepEqual([storedArchivedAfter.icon, storedArchivedAfter.projectSessionId, storedArchivedAfter.projectSessionStatus, storedArchivedAfter.brief, storedArchivedAfter.projectHandoff], ['book', storedArchivedBefore.projectSessionId, storedArchivedBefore.projectSessionStatus, storedArchivedBefore.brief, storedArchivedBefore.projectHandoff])
})

row(world, 'PS1-RENAME-EP-01', 'the owner\'s unseen characters', 'project/rename leaves bidi, zero-width and break marks out of the owner\'s name instead of refusing it, so Khmer, Thai and Burmese names work and a joined emoji stays whole; a name with nothing left to see is refused with that cause', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('ps1 unseen'))
  for (const [label, given, stored] of [['Khmer', '\u1797\u17B6\u179F\u17B6\u200B\u1781\u17D2\u1798\u17C2\u179A', '\u1797\u17B6\u179F\u17B6\u1781\u17D2\u1798\u17C2\u179A'], ['Thai', '\u0E07\u0E32\u0E19\u200B\u0E1A\u0E49\u0E32\u0E19', '\u0E07\u0E32\u0E19\u0E1A\u0E49\u0E32\u0E19'],
    ['Burmese', '\u1019\u103C\u1014\u103A\u200B\u1019\u102C', '\u1019\u103C\u1014\u103A\u1019\u102C'], ['an override', 'fbtest a\u202Eb', 'fbtest ab'], ['one that seems to belong until another goes', 'fbtest \uFE0F\u200C\u0645\u06CC', 'fbtest \u0645\u06CC'], ['an emoji', 'fbtest \u{1F469}\u200D\u{1F680}', 'fbtest \u{1F469}\u200D\u{1F680}']]) {
    const r = await renameRoute(tb, { projectId: p.id, name: given })
    assert.deepEqual([r.status, r.json?.project?.name], [200, stored.normalize('NFC')], label + ': ' + r.text)
  }
  const long = await renameRoute(tb, { projectId: p.id, name: 'fbtest long' + '\u180B'.repeat(PROJECT.nameMax) })
  assert.deepEqual([long.status, long.json?.code, long.json?.field], [400, 'invalid-input', 'name'], 'over the length as given: refused before any cleaning; ' + long.text)
  const blank = await renameRoute(tb, { projectId: p.id, name: '\u3164' })
  assert.deepEqual([blank.json?.ok, blank.json?.code, blank.json?.field, blank.json?.hint], [false, 'invalid-input', 'name', 'The name shows nothing.'], blank.text)
})
row(world, 'PS1-RENAME-DT-01', 'project/rename owner route', 'POST project/rename accepts {projectId,name} and legacy {id,name}, answers {ok,revision,project}, renames Default and nested Projects without touching the session/brief/status, treats the same name as a no-op, refuses bad/missing name invalid-input field name, missing/blank/nonstring projectId invalid-input field projectId (legacy id field id), unknown project-not-found field projectId/id and a sibling name project-name-taken field name', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('ps1 rename'))
  const sibling = await tb.createProject(FIXTURE.name('ps1 rename sibling'))
  const callsBefore = await ps1Calls(tb)
  const storedBefore = await storedProject(tb, p.id)
  const revisionBefore = (await tb.read()).revision
  const newName = FIXTURE.name('ps1 renamed')
  const r = await renameRoute(tb, { projectId: p.id, name: newName })
  assert.equal(r.status, ROUTE.status.ok, r.text)
  assert.equal(r.json.ok, true)
  assert.ok(r.json.revision > revisionBefore)
  assert.deepEqual(sortedKeys(r.json.project), [...PROJECT.entryKeys].sort())
  assert.deepEqual([r.json.project.id, r.json.project.name, r.json.project.parent_project_id, r.json.project.project_path, r.json.project.icon, r.json.project.projectSessionId, r.json.project.projectSessionStatus], [p.id, newName, null, newName, storedBefore.icon, storedBefore.projectSessionId, PROJECT.status.active])
  const storedAfter = await storedProject(tb, p.id)
  assert.equal(storedAfter.name, newName)
  for (const key of ['projectSessionId', 'projectSessionStatus', 'brief', 'projectHandoff', 'icon', 'parent_project_id']) assert.deepEqual(storedAfter[key], storedBefore[key], 'rename keeps ' + key)
  assert.deepEqual(sessionCalls(await ps1Calls(tb)), sessionCalls(callsBefore), 'rename starts/changes no Project session')
  const revisionAfter = (await tb.read()).revision
  const legacyBody = await renameRoute(tb, { id: p.id, name: FIXTURE.name('ps1 renamed legacy body') })
  assert.equal(legacyBody.status, ROUTE.status.ok, legacyBody.text)
  assert.equal(legacyBody.json.project.name, (await storedProject(tb, p.id)).name, 'legacy {id,name} body accepted')
  const same = await renameRoute(tb, { projectId: p.id, name: legacyBody.json.project.name })
  assert.equal(same.status, ROUTE.status.ok, same.text)
  assert.deepEqual([same.json.ok, same.json.revision, (await tb.read()).revision], [true, legacyBody.json.revision, legacyBody.json.revision], 'same name is a no-op')
  const beforeBad = { revision: (await tb.read()).revision, stored: await storedProject(tb, p.id), calls: sessionCalls(await ps1Calls(tb)) }
  for (const bad of ['   ', 'x'.repeat(PROJECT.nameMax + 1), 'fbtest a/b', '..', 42, undefined]) {
    const body = { projectId: p.id, ...(bad === undefined ? {} : { name: bad }) }
    refusedRoute(await renameRoute(tb, body), ROUTE.status.badRequest, CODE.invalidInput, field.name)
  }
  for (const [body, expectedField] of [
    [{ name: 'fbtest x' }, field.routeProjectId], [{ projectId: '', name: 'fbtest x' }, field.routeProjectId],
    [{ projectId: 42, name: 'fbtest x' }, field.routeProjectId], [{ id: '', name: 'fbtest x' }, field.id], [{ id: 42, name: 'fbtest x' }, field.id],
  ]) refusedRoute(await renameRoute(tb, body), ROUTE.status.badRequest, CODE.invalidInput, expectedField)
  refusedRoute(await renameRoute(tb, { projectId: PROJECT.missingId, name: FIXTURE.name('ps1 rename unknown') }), ROUTE.status.notFound, code.notFound, field.routeProjectId)
  refusedRoute(await renameRoute(tb, { id: PROJECT.missingId, name: FIXTURE.name('ps1 rename unknown legacy') }), ROUTE.status.notFound, code.notFound, field.id)
  refusedRoute(await renameRoute(tb, { projectId: p.id, name: sibling.name }), ROUTE.status.conflict, code.nameTaken, field.name)
  assert.deepEqual({ revision: (await tb.read()).revision, stored: await storedProject(tb, p.id), calls: sessionCalls(await ps1Calls(tb)) }, beforeBad, 'refused renames write nothing')
  // Default rename allowed, no session, restored afterwards.
  try {
    const defaultStored = await storedProject(tb, PROJECT.defaultId)
    const temp = FIXTURE.name('ps1 default renamed')
    const dr = await renameRoute(tb, { projectId: PROJECT.defaultId, name: temp })
    assert.equal(dr.status, ROUTE.status.ok, dr.text)
    assert.deepEqual([dr.json.project.id, dr.json.project.name, dr.json.project.projectSessionId, dr.json.project.projectSessionStatus, dr.json.project.icon], [PROJECT.defaultId, temp, null, null, 'folder'])
    assert.equal((await storedProject(tb, PROJECT.defaultId)).name, temp)
    assert.equal((await storedProject(tb, PROJECT.defaultId)).projectSessionId ?? null, null)
    assert.deepEqual(sessionCalls(await ps1Calls(tb)), sessionCalls(callsBefore), 'Default rename starts no Project session')
    assert.equal(defaultStored.projectSessionId ?? null, null)
  } finally {
    const restore = await renameRoute(tb, { projectId: PROJECT.defaultId, name: PROJECT.defaultName })
    assert.equal(restore.status, ROUTE.status.ok, 'restore Default name: ' + restore.text)
  }
})

row(world, 'PS1-ARCHIVE-ST-01', 'archive/unarchive routes', 'POST project/archive archives the bound Project sessions of the current Project and its descendants once (skipping legacy/start-failed/unbound descendants and outside Projects), awaits core projectSessions.archive, returns its {ok, projectId, sessions}, changes no board revision/task/card/watch/work-session; unarchive passes an optional nonblank instruction and omits it when absent, validates instruction, is idempotent, and core refusal codes propagate canonical lowercase with mapped statuses', async (tb) => {
  try {
    const root = await createSettledProject(tb, FIXTURE.name('ps1 arch root'))
    const child = await createSettledProject(tb, FIXTURE.name('ps1 arch child'), root.id)
    const grand = await createSettledProject(tb, FIXTURE.name('ps1 arch grand'), child.id)
    const outside = await createSettledProject(tb, FIXTURE.name('ps1 arch outside'))
    // A failed start is never retried by itself (owner, 2026-12-22), so this unbound descendant stays start-failed; the
    // persistent reject makes any unexpected ensure fail too.
    const keepUnbound = { ensure: [{ action: 'reject', code: 'fbtest-arch-unbound', repeat: true }] }
    await setPs1(tb, keepUnbound)
    const failed = (await tb.project(createBody(FIXTURE.name('ps1 arch failed'), { parent_project_id: child.id }))).project
    assert.equal(failed.projectSessionStatus, PROJECT.status.startFailed)
    const legacyId = 'p_fbtest_ps1_arch_legacy'
    await tb.call('boardSeedProject', { project: { id: legacyId, name: FIXTURE.name('ps1 arch legacy'), parent_project_id: root.id } })
    await firstTurnsDone(tb, [root, child, grand])
    const expected = sorted([root, child, grand].map((project) => project.projectSessionId))
    const task = await tb.addOne(FIXTURE.title('ps1 archive task'), {}, child.id)
    await tb.quiet()
    const before = {
      revision: (await tb.read()).revision, read: await tb.read(), task: await tb.task(task), mark: await tb.noticeMark(),
      bridge: await tb.call('coreBridgeCount'), calls: await ps1Calls(tb), stored: await storedProjects(tb),
    }
    const archived = await archiveRoute(tb, { projectId: root.id })
    assert.equal(archived.status, ROUTE.status.ok, archived.text)
    assert.deepEqual(sortedKeys(archived.json), ['ok', 'projectId', 'sessions'])
    assert.deepEqual([archived.json.ok, archived.json.projectId, sorted(archived.json.sessions)], [true, root.id, expected], archived.text)
    const callsAfter = await ps1Calls(tb)
    const archiveCalls = callsAfter.archive.slice(before.calls.archive.length)
    assert.equal(archiveCalls.length, 1, 'one archive call')
    assert.equal(archiveCalls[0].argCount, 1)
    assert.deepEqual(sortedKeys(archiveCalls[0].request), ['projectId', 'projectSessionIds'])
    assert.equal(archiveCalls[0].request.projectId, root.id)
    assert.deepEqual(sorted(archiveCalls[0].request.projectSessionIds), expected, 'current and bound descendant sessions only')
    const archivedIds = await tb.call('corePs1ArchivedIds')
    for (const id of expected) assert.ok(archivedIds.includes(id), 'archived ' + id)
    assert.equal(archivedIds.includes(failed.projectSessionId), false, 'start-failed reserved session skipped')
    assert.equal(archivedIds.includes(outside.projectSessionId), false, 'outside Project skipped')
    for (const p of [root, child, grand]) assert.equal((await entryOf(tb, p.id)).archived, true, p.name + ' archived in view')
    for (const id of [failed.id, legacyId, outside.id]) assert.equal((await entryOf(tb, id)).archived, false, id + ' not archived')
    const readAfterArchive = await tb.read()
    assert.deepEqual({ revision: readAfterArchive.revision, tasks: readAfterArchive.tasks, memos: readAfterArchive.memos, targets: readAfterArchive.targets, watchHooks: readAfterArchive.watchHooks, unassigned: readAfterArchive.unassigned, task: await tb.task(task), mark: await tb.noticeMark(), bridge: await tb.call('coreBridgeCount'), stored: await storedProjects(tb) }, { revision: before.revision, tasks: before.read.tasks, memos: before.read.memos, targets: before.read.targets, watchHooks: before.read.watchHooks, unassigned: before.read.unassigned, task: before.task, mark: before.mark, bridge: before.bridge, stored: before.stored }, 'archive changes no board revision/task/wake/bridge/record')
    const again = await archiveRoute(tb, { id: root.id })
    assert.equal(again.status, ROUTE.status.ok, 'idempotent archive: ' + again.text)
    assert.deepEqual([again.json.ok, sorted(again.json.sessions)], [true, expected])
    assert.equal((await entryOf(tb, root.id)).archived, true)
    // unarchive with instruction (legacy id body), then without instruction.
    const unarchiveFrom = (await ps1Calls(tb)).unarchive.length
    const instruction = '  fbtest resume project words  '
    const un = await unarchiveRoute(tb, { id: root.id, instruction })
    assert.equal(un.status, ROUTE.status.ok, un.text)
    assert.deepEqual([un.json.ok, un.json.projectId, sorted(un.json.sessions)], [true, root.id, expected])
    const unarchiveCalls = (await ps1Calls(tb)).unarchive.slice(unarchiveFrom)
    assert.equal(unarchiveCalls.length, 1)
    assert.deepEqual(sortedKeys(unarchiveCalls[0].request), ['instruction', 'projectId', 'projectSessionIds'])
    assert.deepEqual([unarchiveCalls[0].request.projectId, unarchiveCalls[0].request.instruction, sorted(unarchiveCalls[0].request.projectSessionIds)], [root.id, instruction, expected])
    for (const p of [root, child, grand]) assert.equal((await entryOf(tb, p.id)).archived, false, p.name + ' unarchived')
    const unarchiveNoInstruction = (await ps1Calls(tb)).unarchive.length
    const un2 = await unarchiveRoute(tb, { projectId: root.id })
    assert.equal(un2.status, ROUTE.status.ok, 'idempotent unarchive without instruction: ' + un2.text)
    const call2 = (await ps1Calls(tb)).unarchive.slice(unarchiveNoInstruction)[0]
    assert.equal(Object.hasOwn(call2.request, 'instruction'), false, 'absent instruction omitted')
    assert.equal((await entryOf(tb, root.id)).archived, false)
    assert.deepEqual([(await tb.read()).revision, await tb.task(task)], [before.revision, before.task], 'unarchive changes no board revision/task')

    // input and state refusals
    const refusalBefore = { calls: sessionCalls(await ps1Calls(tb)), stored: await storedProjects(tb), revision: (await tb.read()).revision }
    for (const [label, body, expectedField] of [
      ['missing projectId', {}, field.routeProjectId], ['blank projectId', { projectId: '   ' }, field.routeProjectId],
      ['number projectId', { projectId: 42 }, field.routeProjectId], ['blank legacy id', { id: '' }, field.id], ['number legacy id', { id: 42 }, field.id],
    ]) {
      refusedRoute(await archiveRoute(tb, body), ROUTE.status.badRequest, CODE.invalidInput, expectedField)
      refusedRoute(await unarchiveRoute(tb, body), ROUTE.status.badRequest, CODE.invalidInput, expectedField)
    }
    for (const instruction of ['', '   ', 42, null]) {
      refusedRoute(await unarchiveRoute(tb, { projectId: root.id, instruction }), ROUTE.status.badRequest, CODE.invalidInput, field.instruction)
    }
    for (const action of [archiveRoute, unarchiveRoute]) {
      const r = await action(tb, { projectId: PROJECT.defaultId })
      refusedRoute(r, ROUTE.status.badRequest, code.isDefault)
      refusedRoute(await action(tb, { projectId: PROJECT.missingId }), ROUTE.status.notFound, code.notFound, field.routeProjectId)
      refusedRoute(await action(tb, { projectId: legacyId }), ROUTE.status.conflict, code.sessionUnavailable)
      refusedRoute(await action(tb, { projectId: failed.id }), ROUTE.status.conflict, code.sessionUnavailable)
    }
    assert.deepEqual({ calls: sessionCalls(await ps1Calls(tb)), stored: await storedProjects(tb), revision: (await tb.read()).revision }, refusalBefore, 'refusals write nothing and call no core archive/unarchive')
    // core result refusal codes propagate canonical lowercase with status mapping
    await setPs1(tb, { ...keepUnbound, archive: [{ action: 'refuse', code: 'PROJECT_DELETING' }] })
    refusedRoute(await archiveRoute(tb, { projectId: root.id }), ROUTE.status.conflict, code.deleting)
    await setPs1(tb, { ...keepUnbound, archive: [{ action: 'refuse', code: 'default-project' }] })
    refusedRoute(await archiveRoute(tb, { projectId: root.id }), ROUTE.status.badRequest, code.isDefault)
    await setPs1(tb, { ...keepUnbound, archive: [{ action: 'reject', code: 'project-archived' }] })
    refusedRoute(await archiveRoute(tb, { projectId: root.id }), ROUTE.status.conflict, code.archived)
    await setPs1(tb, { ...keepUnbound, unarchive: [{ action: 'refuse', code: 'fbtest-core-unarchive-fail' }] })
    refusedRoute(await unarchiveRoute(tb, { projectId: root.id }), ROUTE.status.conflict, 'fbtest-core-unarchive-fail')
    assert.deepEqual({ stored: await storedProjects(tb), revision: (await tb.read()).revision }, { stored: refusalBefore.stored, revision: refusalBefore.revision }, 'core refusals change no board state')
  } finally { await resetPs1(tb) }
})

for (const state of BOUND_STATES) {
  row(world, 'PS1-ARCHIVE-FAILED-DT-01-' + state, 'archive a failed start that is ' + state, 'a Project at start-failed+' + state + ' has a session: archive and unarchive reach core once with exactly that session (no skipLost) and succeed, writing nothing', async (tb) => {
    try {
      const project = await seedFailedStart(tb, state)
      const board = await tb.storedBoard()
      for (const [action, route] of [['archive', archiveRoute], ['unarchive', unarchiveRoute]]) {
        const from = (await ps1Calls(tb))[action].length
        const answer = await route(tb, { projectId: project.id })
        assert.equal(answer.status, ROUTE.status.ok, action + ': ' + answer.text)
        assert.deepEqual(answer.json, { ok: true, projectId: project.id, sessions: [project.projectSessionId] }, action)
        assert.deepEqual((await ps1Calls(tb))[action].slice(from).map((call) => call.request), [{ projectId: project.id, projectSessionIds: [project.projectSessionId] }], action + ': one core call')
        assert.equal((await tb.call('corePs1ArchivedIds')).includes(project.projectSessionId), action === 'archive', action + ': the session in core')
      }
      assert.deepEqual(await tb.storedBoard(), board, 'no board write')
    } finally { await resetPs1(tb) }
  })
}
row(world, 'PS1-ARCHIVE-FAILED-DT-01-unbound', 'archive a start that failed before binding', 'a Project at start-failed+failed has no session: archive and unarchive are refused project-session-unavailable without a core call or a board write', async (tb) => {
  try {
    const project = await seedFailedStart(tb, PROJECT.handoff.failed)
    const before = await archiveFacts(tb)
    for (const route of [archiveRoute, unarchiveRoute]) refusedRoute(await route(tb, { projectId: project.id }), ROUTE.status.conflict, code.sessionUnavailable)
    assert.deepEqual(await archiveFacts(tb), before, 'no core call, no write')
  } finally { await resetPs1(tb) }
})

const ARCHIVE_FAILS = Object.freeze({ action: 'refuse', hold: true, code: 'fbtest-archive-inflight-failed' })
for (const { by, id, start } of EXPLICIT_STARTS) {
  row(world, 'PS1-ARCHIVE-INFLIGHT-ROUTE-01-' + id, by + ' right after the archive request', 'POST project/archive of a start-failed+bound Project has not answered yet: ' + by + ' is refused project-archived with no ensure and no board write; when core\'s archive then fails, ' + by + ' works', async (tb) => {
    try {
      const project = await seedFailedStart(tb, PROJECT.handoff.bound)
      await setPs1(tb, { archive: [ARCHIVE_FAILS] })
      const before = { board: await tb.storedBoard(), ensure: (await ps1Calls(tb)).ensure.length }
      const archiving = archiveRoute(tb, { projectId: project.id })
      archiving.catch(() => {})
      await ps1Wait(tb, async () => (await tb.call('corePs1Held')) === 1, 'the archive waits in core')
      refusedWith(await start(tb, project.id), code.archived)
      assert.deepEqual({ board: await tb.storedBoard(), ensure: (await ps1Calls(tb)).ensure.length }, before, 'no ensure, no write')
      await tb.call('corePs1Release', {})
      refusedRoute(await archiving, ROUTE.status.conflict, ARCHIVE_FAILS.code)
      assert.equal((await start(tb, project.id))?.ok, true, 'the start works once the archive failed')
      assert.equal((await storedProject(tb, project.id)).projectSessionStatus, PROJECT.status.active)
    } finally { await resetPs1(tb) }
  })
}
row(world, 'PS1-ARCHIVE-INFLIGHT-ROUTE-02', 'archive and Retry requested together', 'POST project/archive and Retry start of a start-failed+bound Project sent back to back, neither awaited: only one of them reaches core, the other is refused at once', async (tb) => {
  try {
    const project = await seedFailedStart(tb, PROJECT.handoff.bound)
    await setPs1(tb, { archive: [ARCHIVE_FAILS], ensure: [{ action: 'waitAfterBind' }] })
    const answers = []
    const requests = [archiveRoute, startRoute].map((route) => route(tb, { projectId: project.id }).then((answer) => { answers.push(answer) }))
    const held = () => tb.call('corePs1Held')
    await ps1Wait(tb, async () => answers.length + (await held()) === requests.length, 'each request is answered or waits in core')
    assert.deepEqual([await held(), answers.length], [1, 1], 'one waits in core, the other is answered')
    assert.equal(answers[0].status, ROUTE.status.conflict, answers[0].text)
    assert.ok([code.archived, code.sessionUnavailable].includes(answers[0].json.code), 'start refused by the archive, or archive by the start: ' + answers[0].text)
    await tb.call('corePs1Release', {})
    await Promise.all(requests)
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-SESSION-EP-01', 'project-session lookup', 'GET project-session refuses missing/blank projectId 400 invalid-input field projectId; unknown, legacy, unbound/start-failed, starting and Default answer 409 project-session-unavailable; a bound active Project (including archived) answers 200 {ok, projectId, sessionId} with its committed projectSessionId, never main or a task/arbitrary session', async (tb) => {
  try {
    for (const path of [PROJECT.routes.session, PROJECT.routes.session + '?projectId=', PROJECT.routes.session + '?projectId=%20%20']) {
      const r = await tb.get(path)
      refusedRoute(r, ROUTE.status.badRequest, CODE.invalidInput, field.routeProjectId)
    }
    refusedRoute(await sessionRoute(tb, PROJECT.missingId), ROUTE.status.conflict, code.sessionUnavailable)
    refusedRoute(await sessionRoute(tb, PROJECT.defaultId), ROUTE.status.conflict, code.sessionUnavailable)
    const p = await tb.createProject(FIXTURE.name('ps1 session'))
    const found = await sessionRoute(tb, p.id)
    assert.equal(found.status, ROUTE.status.ok, found.text)
    assert.deepEqual(sortedKeys(found.json), ['ok', 'projectId', 'sessionId'])
    assert.deepEqual(found.json, { ok: true, projectId: p.id, sessionId: p.projectSessionId })
    assert.notEqual(found.json.sessionId, tb.manager, 'never main')
    assert.ok(found.json.sessionId.startsWith(PROJECT.sessionPrefix))
    const archived = await archiveRoute(tb, { projectId: p.id })
    assert.equal(archived.status, ROUTE.status.ok, archived.text)
    const archivedLookup = await sessionRoute(tb, p.id)
    assert.deepEqual([archivedLookup.status, archivedLookup.json], [ROUTE.status.ok, { ok: true, projectId: p.id, sessionId: p.projectSessionId }], 'archived Project still answers its committed session')
    assert.equal((await unarchiveRoute(tb, { projectId: p.id })).status, ROUTE.status.ok)

    const legacyId = 'p_fbtest_ps1_session_legacy'
    await tb.call('boardSeedProject', { project: { id: legacyId, name: FIXTURE.name('ps1 session legacy'), parent_project_id: null } })
    refusedRoute(await sessionRoute(tb, legacyId), ROUTE.status.conflict, code.sessionUnavailable)
    await setPs1(tb, { ensure: [{ action: 'reject', code: 'fbtest-session-failed' }] })
    const failed = await tb.project(createBody(FIXTURE.name('ps1 session failed')))
    assert.equal(failed?.ok, true)
    await setPs1(tb, {})
    refusedRoute(await sessionRoute(tb, failed.project.id), ROUTE.status.conflict, code.sessionUnavailable)
    try {
      await setPs1(tb, { ensure: [{ action: 'wait' }] })
      const name = FIXTURE.name('ps1 session starting')
      const creating = tb.project(createBody(name))
      creating.catch(() => {})
      const starting = await ps1Wait(tb, async () => {
        const entry = (await tb.board()).projects.find((project) => project.name === name)
        return entry?.projectSessionStatus === PROJECT.status.starting ? entry : null
      }, 'precondition: Project committed in starting state while ensure is held')
      assert.equal((await storedProject(tb, starting.id)).projectHandoff.state, PROJECT.handoff.reserved)
      refusedRoute(await sessionRoute(tb, starting.id), ROUTE.status.conflict, code.sessionUnavailable)
      await tb.call('corePs1Release', {})
      const created = await creating
      assert.equal(created?.ok, true, json(created))
      const active = await sessionRoute(tb, starting.id)
      assert.deepEqual([active.status, active.json], [ROUTE.status.ok, { ok: true, projectId: starting.id, sessionId: starting.projectSessionId }], 'active bound session answers after ensure settles')
    } finally { await resetPs1(tb) }
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-VIEW-ST-01', 'live board and frame entries', 'board view and page frame Project entries expose icon, projectSessionId, projectSessionStatus, archived and running live: archived from core projectSessions.archived(projectId), running from core standing; Default/legacy/unbound always archived/running false; legacy missing icon resolves folder without a migration write and view reads never rewrite records', async (tb) => {
  const legacyId = 'p_fbtest_ps1_view_legacy'
  const legacyName = FIXTURE.name('ps1 view legacy')
  await tb.call('boardSeedProject', { project: { id: legacyId, name: legacyName, parent_project_id: null } })
  const storedLegacy = await storedProject(tb, legacyId)
  const p = await tb.createProject(FIXTURE.name('ps1 view live'))
  const revision = (await tb.read()).revision
  try {
    for (const id of [PROJECT.defaultId, legacyId]) {
      await setPs1(tb, { standing: { [id]: { running: true } } })
      const entry = await entryOf(tb, id)
      assert.deepEqual(sortedKeys(entry), [...PROJECT.entryKeys].sort())
      assert.deepEqual([entry.icon, entry.projectSessionId, entry.projectSessionStatus, entry.archived, entry.running], ['folder', null, null, false, false], id + ': Default/legacy never archived/running')
    }
    assert.equal((await tb.read()).revision, revision, 'view reads do not bump revision')
    assert.deepEqual(await storedProject(tb, legacyId), storedLegacy, 'legacy record receives no migration fields')
    await setPs1(tb, { standing: { [p.id]: { running: true } } })
    const runningEntry = await entryOf(tb, p.id)
    assert.deepEqual([runningEntry.running, runningEntry.archived], [true, false], 'running read live from core standing')
    const frameRunning = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
    assert.equal(frameRunning.managerSessionId, tb.manager)
    assert.equal(frameRunning.board.projects.find((project) => project.id === p.id)?.running, true, 'frame entry running live')
    await setPs1(tb, { standing: { [p.id]: { running: false } } })
    assert.equal((await entryOf(tb, p.id)).running, false, 'running false when standing says not running')
    const archived = await archiveRoute(tb, { projectId: p.id })
    assert.equal(archived.status, ROUTE.status.ok, archived.text)
    assert.equal((await entryOf(tb, p.id)).archived, true, 'archived read live from core')
    assert.equal((await tb.call('coreFrame', { topic: FAKE_CORE.topic })).board.projects.find((project) => project.id === p.id)?.archived, true)
    assert.equal((await unarchiveRoute(tb, { projectId: p.id })).status, ROUTE.status.ok)
    assert.equal((await entryOf(tb, p.id)).archived, false, 'unarchived read live')
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-CLAIM-DT-01', 'deleting refusals', 'while a deletion claim is held: project-icon, project/rename, project/archive, project/unarchive answer 409 project-deleting and start refuses project-deleting, changing nothing; releasing the held archive completes the deletion', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('ps1 deleting refusals'))
  let deleting
  try {
    deleting = (await claimHelper(tb, p.id)).deleting
    const storedBefore = await storedProject(tb, p.id)
    const revision = (await tb.read()).revision
    refusedRoute(await iconRoute(tb, { projectId: p.id, icon: 'flag' }), ROUTE.status.conflict, code.deleting)
    refusedRoute(await renameRoute(tb, { projectId: p.id, name: FIXTURE.name('ps1 deleting renamed') }), ROUTE.status.conflict, code.deleting)
    refusedRoute(await archiveRoute(tb, { projectId: p.id }), ROUTE.status.conflict, code.deleting)
    refusedRoute(await unarchiveRoute(tb, { projectId: p.id }), ROUTE.status.conflict, code.deleting)
    refusedWith(await tb.project({ action: PROJECT.action.start, id: p.id }), code.deleting)
    assert.deepEqual([(await tb.read()).revision, await storedProject(tb, p.id)], [revision, storedBefore], 'deleting refusals write nothing')
    await tb.call('corePs1Release', {})
    const done = await deleting
    assert.equal(done.status, ROUTE.status.ok, 'deletion completes: ' + done.text)
    assert.equal(done.json.ok, true)
    assert.equal(await entryOf(tb, p.id), null, 'Project removed after claim release')
  } finally { await resetPs1(tb); if (deleting) await deleting.catch(() => {}) }
})

row(world, 'PS1-DEFAULT-EDIT-01', 'Default icon and rename', 'Default Project icon and name are editable through the owner routes like any other Project (revision/frame update, no session/brief), and remain sessionless', async (tb) => {
  try {
    const icon = await iconRoute(tb, { projectId: PROJECT.defaultId, icon: 'flag' })
    assert.equal(icon.status, ROUTE.status.ok, icon.text)
    assert.deepEqual([icon.json.ok, icon.json.project.id, icon.json.project.icon, icon.json.project.projectSessionId, icon.json.project.projectSessionStatus], [true, PROJECT.defaultId, 'flag', null, null])
    assert.equal((await storedProject(tb, PROJECT.defaultId)).icon, 'flag')
    assert.equal((await storedProject(tb, PROJECT.defaultId)).projectSessionId ?? null, null)
    const temp = FIXTURE.name('ps1 default editable')
    const renamed = await renameRoute(tb, { projectId: PROJECT.defaultId, name: temp })
    assert.equal(renamed.status, ROUTE.status.ok, renamed.text)
    assert.deepEqual([renamed.json.ok, renamed.json.project.id, renamed.json.project.name, renamed.json.project.projectSessionId, renamed.json.project.projectSessionStatus, renamed.json.project.icon], [true, PROJECT.defaultId, temp, null, null, 'flag'])
    assert.equal((await storedProject(tb, PROJECT.defaultId)).name, temp)
    assert.equal((await storedProject(tb, PROJECT.defaultId)).projectSessionId ?? null, null)
  } finally {
    const icon = await iconRoute(tb, { projectId: PROJECT.defaultId, icon: 'folder' })
    assert.equal(icon.status, ROUTE.status.ok, 'restore Default icon: ' + icon.text)
    const name = await renameRoute(tb, { projectId: PROJECT.defaultId, name: PROJECT.defaultName })
    assert.equal(name.status, ROUTE.status.ok, 'restore Default name: ' + name.text)
  }
})
