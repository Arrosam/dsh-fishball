/**
 * W16/TBROUTE owner routes: POST project/start route validation, migration, retry/idempotency and
 * refusals, plus the board frame/notify after project/archive and project/unarchive. Real taskboard
 * index.js over the booted DSH world and fake core (scripted projectSessions reserve/ensure/archive/
 * unarchive); written from the W16 requirements only.
 */
import assert from 'node:assert/strict'
import { CODE, FAKE_CORE, FIXTURE, PROJECT, ROUTE } from './system/constants.mjs'
import { refusedWith, row, sortedKeys } from './system/cases.mjs'
import { json, sharedWorld } from './system/world.mjs'
import {
  BRIEF, archiveRoute, createBody, createSettledProject, entryOf, firstTurnsDone, ps1Calls, ps1Wait, refusedRoute, resetPs1,
  sessionCalls, setPs1, sorted, startRoute, storedProject, storedProjects, unarchiveRoute,
} from './ps1/system-helpers.mjs'

const world = sharedWorld('tb-ps1-w16-routes')
const { code, field } = PROJECT
const briefBody = (projectId, brief = BRIEF) => ({ projectId, ...brief })
const START_KEYS = Object.freeze(['handoff', 'ok', 'project', 'revision', 'session'])
const PROJECT_ENTRY_KEYS = [...PROJECT.entryKeys].sort()

/** Core was asked to ensure projectId's session: the board does so just after it stores the starting Project. */
const askedCore = async (tb, projectId) => (await ps1Calls(tb)).ensure.some((call) => call.request.projectId === projectId)
async function seedLegacy(tb, id, label) {
  const name = FIXTURE.name(label)
  await tb.call('boardSeedProject', { project: { id, name, parent_project_id: null } })
  return name
}

/** Holds a Project deletion claim in the fake core (its archive call waits) so routes see project-deleting. */
async function holdDeletionClaim(tb, projectId) {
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
  }, 'precondition: deletion claim held')
  return { deleting, before }
}

async function failStart(tb, label) {
  await setPs1(tb, { ensure: [{ action: 'reject', code: 'fbtest-w16-start-failed' }] })
  const result = await tb.project(createBody(FIXTURE.name(label)))
  assert.equal(result?.ok, true, 'create fails start: ' + json(result))
  assert.equal(result.project.projectSessionStatus, PROJECT.status.startFailed)
  return { id: result.project.id, stored: await storedProject(tb, result.project.id) }
}
const briefOfStored = (stored) => ({ goal: stored.brief.goal, criteria: stored.brief.criteria, background: stored.brief.background })
const isBriefField = (value) => ['goal', 'criteria', 'background'].includes(value)
const refusedPartialBrief = (response, label) => {
  assert.equal(response.status, ROUTE.status.badRequest, label + ': status ' + response.text)
  assert.equal(response.json?.ok, false, label + ': refused ' + response.text)
  assert.equal(response.json?.code, CODE.invalidInput, label + ': code')
  assert.ok(isBriefField(response.json?.field), label + ': names a brief field: ' + JSON.stringify(response.json))
}

row(world, 'PS1-W16-START-DT-01', 'project/start input validation', 'POST project/start refuses malformed/missing/blank/nonstring projectId invalid-input field projectId, unknown Project 404 project-not-found field projectId, Default Project 400 default-project, and a legacy Project brief with missing/blank/nonstring goal/criteria/background 400 invalid-input naming that field; every refusal writes nothing and makes no reserve/ensure/session call', async (tb) => {
  try {
    const legacyId = 'p_fbtest_w16_start_validation_legacy'
    const legacyName = await seedLegacy(tb, legacyId, 'w16 start validation legacy')
    const baseline = {
      revision: (await tb.read()).revision,
      stored: await storedProjects(tb),
      calls: sessionCalls(await ps1Calls(tb)),
    }
    const refuseUnchanged = async (label, body, status, expectedCode, expectedField) => {
      const r = await startRoute(tb, body)
      refusedRoute(r, status, expectedCode, expectedField)
      assert.deepEqual({
        revision: (await tb.read()).revision,
        stored: await storedProjects(tb),
        calls: sessionCalls(await ps1Calls(tb)),
      }, baseline, label + ': refusal writes nothing and reserves/ensures nothing')
    }
    for (const [label, body] of [
      ['missing projectId', { ...BRIEF }],
      ['null projectId', { projectId: null, ...BRIEF }],
      ['number projectId', { projectId: 42, ...BRIEF }],
      ['boolean projectId', { projectId: true, ...BRIEF }],
      ['empty projectId', { projectId: '', ...BRIEF }],
      ['blank projectId', { projectId: '   ', ...BRIEF }],
    ]) await refuseUnchanged(label, body, ROUTE.status.badRequest, CODE.invalidInput, field.routeProjectId)
    await refuseUnchanged('unknown Project', briefBody(PROJECT.missingId), ROUTE.status.notFound, code.notFound, field.routeProjectId)
    await refuseUnchanged('Default Project', briefBody(PROJECT.defaultId), ROUTE.status.badRequest, code.isDefault, undefined)
    await refuseUnchanged('legacy with no brief at all', { projectId: legacyId }, ROUTE.status.badRequest, CODE.invalidInput, field.goal)
    // A legacy Project needs all three nonblank string brief fields; each missing/blank/nonstring names its field.
    const invalidValues = [undefined, null, '', '   ', '\t\n', 42, 0, true, false, {}, []]
    for (const name of ['goal', 'criteria', 'background']) {
      for (const value of invalidValues) {
        const body = briefBody(legacyId)
        if (value === undefined) delete body[name]
        else body[name] = value
        await refuseUnchanged('legacy ' + name + '=' + JSON.stringify(value), body, ROUTE.status.badRequest, CODE.invalidInput, field[name])
      }
    }
    assert.deepEqual(await storedProject(tb, legacyId), baseline.stored.find((p) => p.id === legacyId), 'legacy record unchanged after invalid briefs')
    assert.equal((await storedProject(tb, legacyId)).projectSessionId ?? null, null, 'legacy Project gained no reserved session')
    assert.equal((await storedProject(tb, legacyId)).brief ?? null, null, 'legacy Project gained no brief')
    assert.deepEqual((await entryOf(tb, legacyId)).projectSessionId ?? null, null, 'legacy still unavailable in board view')
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-W16-START-LEGACY-01', 'project/start legacy migration and replay', 'POST project/start on a legacy Project with a complete flat brief reserves and commits once, runs the shared core start path (ensure) with the reserved session id and stored brief, answers {ok, revision, project, session, handoff} with the projection Project entry, and an identical sequential repeat returns the same projectSessionId/session/brief with no second Project/reserve/brief', async (tb) => {
  try {
    const legacyId = 'p_fbtest_w16_start_legacy'
    const legacyName = await seedLegacy(tb, legacyId, 'w16 start legacy')
    await setPs1(tb, { ensure: [{ action: 'wait' }] })
    const before = {
      revision: (await tb.read()).revision, projects: (await storedProjects(tb)).length,
      calls: { reserve: (await ps1Calls(tb)).reserve.length, ensure: (await ps1Calls(tb)).ensure.length },
    }
    const first = startRoute(tb, briefBody(legacyId, { ...BRIEF, goal: '  fbtest W16 goal  ' }))
    first.catch(() => {})
    const starting = await ps1Wait(tb, async () => {
      const stored = await storedProject(tb, legacyId)
      return stored?.projectSessionStatus === PROJECT.status.starting && await askedCore(tb, stored.id) ? stored : null
    }, 'legacy start committed the reserved starting Project')
    assert.equal(starting.id, legacyId)
    assert.match(starting.projectSessionId, new RegExp('^' + PROJECT.sessionPrefix))
    assert.deepEqual({ goal: starting.brief.goal, criteria: starting.brief.criteria, background: starting.brief.background }, {
      goal: '  fbtest W16 goal  ', criteria: BRIEF.criteria, background: BRIEF.background,
    }, 'brief fields kept verbatim')
    assert.equal(starting.brief.messageId, PROJECT.briefPrefix + legacyId)
    assert.equal(typeof starting.brief.createdAt, 'number')
    assert.equal(starting.projectHandoff.state, PROJECT.handoff.reserved)
    assert.equal(typeof starting.projectHandoff.requestId, 'string')
    assert.ok(starting.projectHandoff.requestId.trim() !== '')
    const callsDuring = await ps1Calls(tb)
    assert.equal(callsDuring.reserve.length, before.calls.reserve + 1, 'exactly one reserve for the legacy migration')
    assert.deepEqual(sortedKeys(callsDuring.reserve.at(-1).request), ['position', 'requestId'])
    assert.equal(callsDuring.reserve.at(-1).request.requestId, starting.projectHandoff.requestId)
    assert.equal(callsDuring.reserve.at(-1).request.position, 0)
    const ensureCall = callsDuring.ensure.at(-1)
    assert.equal(ensureCall.request.projectId, legacyId)
    assert.equal(ensureCall.request.sessionId, starting.projectSessionId)
    assert.equal(ensureCall.request.requestId, starting.projectHandoff.requestId)
    assert.equal(ensureCall.request.position, 0)
    assert.ok(Array.isArray(ensureCall.request.brief) && ensureCall.request.brief.some((block) => block?.text?.includes('fbtest W16 goal')), 'ensure carries the stored brief blocks')
    await tb.call('corePs1Release', {})
    const response = await first
    assert.equal(response.status, ROUTE.status.ok, response.text)
    const body = response.json
    assert.deepEqual(sortedKeys(body), START_KEYS, 'top-level response shape matches the shared start path')
    assert.equal(body.ok, true)
    assert.equal(body.revision, (await tb.read()).revision)
    assert.ok(body.revision > before.revision, 'migration bumps the board revision')
    assert.deepEqual(sortedKeys(body.project), PROJECT_ENTRY_KEYS, 'project entry is the board projection')
    assert.deepEqual([body.project.id, body.project.name, body.project.parent_project_id, body.project.icon, body.project.projectSessionId, body.project.projectSessionStatus, body.project.archived], [legacyId, legacyName, null, 'folder', starting.projectSessionId, PROJECT.status.active, false])
    assert.deepEqual(body.session, { sessionId: starting.projectSessionId, status: PROJECT.status.active })
    assert.deepEqual(body.handoff, { ok: true, sessionId: starting.projectSessionId })
    const storedAfter = await storedProject(tb, legacyId)
    assert.equal(storedAfter.projectSessionId, starting.projectSessionId)
    assert.equal(storedAfter.projectSessionStatus, PROJECT.status.active)
    assert.deepEqual(storedAfter.brief, starting.brief, 'stored brief unchanged after ensure settles')
    assert.ok([PROJECT.handoff.queued, PROJECT.handoff.admitted].includes(storedAfter.projectHandoff.state))
    assert.equal(storedAfter.projectHandoff.requestId, starting.projectHandoff.requestId)
    assert.equal(Object.hasOwn(storedAfter.projectHandoff, 'lastError'), false)
    assert.equal((await storedProjects(tb)).length, before.projects, 'no second Project was created')
    // Sequential identical repeat after success is an identical replay: same ids, brief, no new reserve/Project/revision.
    const replay = await startRoute(tb, briefBody(legacyId, { ...BRIEF, goal: '  fbtest W16 goal  ' }))
    assert.equal(replay.status, ROUTE.status.ok, 'identical sequential replay succeeds: ' + replay.text)
    assert.equal(replay.json.ok, true)
    assert.deepEqual(sortedKeys(replay.json), START_KEYS)
    assert.equal(replay.json.revision, body.revision, 'replay bumps no revision')
    assert.equal(replay.json.project.id, legacyId)
    assert.equal(replay.json.project.projectSessionId, starting.projectSessionId)
    assert.deepEqual(replay.json.session, body.session)
    assert.deepEqual(replay.json.handoff, body.handoff)
    assert.deepEqual(replay.json.project, body.project)
    assert.equal((await storedProjects(tb)).length, before.projects, 'still one Project')
    assert.deepEqual((await ps1Calls(tb)).reserve.length, before.calls.reserve + 1, 'replay reserves nothing')
    assert.deepEqual(await storedProject(tb, legacyId), storedAfter, 'replay rewrites nothing')
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-W16-START-DOUBLE-01', 'project/start concurrent double click', 'Two identical project/start requests for a legacy Project (and for a start-failed retry) issued while the first ensure is in flight both succeed, yield the same projectSessionId/session/project, reserve once, create no second Project and send no second brief', async (tb) => {
  try {
    const legacyId = 'p_fbtest_w16_start_double_legacy'
    await seedLegacy(tb, legacyId, 'w16 start double legacy')
    await setPs1(tb, { ensure: [{ action: 'wait' }] })
    const reserveBefore = (await ps1Calls(tb)).reserve.length
    const body = briefBody(legacyId)
    const first = startRoute(tb, body)
    const second = startRoute(tb, body)
    first.catch(() => {})
    second.catch(() => {})
    await ps1Wait(tb, async () => {
      const stored = await storedProject(tb, legacyId)
      const calls = await ps1Calls(tb)
      return stored?.projectSessionStatus === PROJECT.status.starting && calls.ensure.some((call) => call.request.projectId === legacyId) ? stored : null
    }, 'first legacy start committed and ensure in flight')
    const starting = await storedProject(tb, legacyId)
    await tb.call('corePs1Release', {})
    const [a, b] = await Promise.all([first, second])
    for (const [label, response] of [['first', a], ['second', b]]) {
      assert.equal(response.status, ROUTE.status.ok, label + ' succeeds: ' + response.text)
      assert.equal(response.json?.ok, true, label + ' ok: ' + response.text)
      assert.deepEqual(sortedKeys(response.json), START_KEYS)
      assert.equal(response.json.project.id, legacyId)
      assert.equal(response.json.project.projectSessionId, starting.projectSessionId)
      assert.equal(response.json.session.sessionId, starting.projectSessionId)
      assert.deepEqual(response.json.handoff, { ok: true, sessionId: starting.projectSessionId })
    }
    assert.equal(a.json.project.projectSessionId, b.json.project.projectSessionId)
    assert.equal(a.json.session.sessionId, b.json.session.sessionId)
    assert.equal(a.json.project.id, b.json.project.id)
    assert.deepEqual(a.json.project, b.json.project)
    const calls = await ps1Calls(tb)
    assert.equal(calls.reserve.length, reserveBefore + 1, 'concurrent double click reserves once')
    assert.equal((await storedProjects(tb)).filter((p) => p.id === legacyId).length, 1, 'one Project record')
    const stored = await storedProject(tb, legacyId)
    assert.equal(stored.projectSessionId, starting.projectSessionId)
    assert.deepEqual(stored.brief, starting.brief, 'brief is not rewritten or duplicated')
    const ensures = calls.ensure.filter((call) => call.request.projectId === legacyId)
    assert.ok(ensures.length >= 1)
    for (const call of ensures) {
      assert.equal(call.request.sessionId, starting.projectSessionId)
      assert.equal(call.request.requestId, starting.projectHandoff.requestId)
      assert.deepEqual(call.request.brief, ensures[0].request.brief, 'every ensure sends the same brief')
    }
    // Concurrent start-failed retry double click: first ensure held; both identical {projectId} retries succeed.
    await resetPs1(tb)
    await setPs1(tb, { ensure: [{ action: 'reject', code: 'fbtest-w16-double-failed' }] })
    const failed = await tb.project(createBody(FIXTURE.name('w16 start double failed')))
    assert.equal(failed?.project?.projectSessionStatus, PROJECT.status.startFailed)
    const failedId = failed.project.id
    const failedStored = await storedProject(tb, failedId)
    const reserveBeforeRetry = (await ps1Calls(tb)).reserve.length
    await setPs1(tb, { ensure: [{ action: 'wait' }] })
    const r1 = startRoute(tb, { projectId: failedId })
    const r2 = startRoute(tb, { projectId: failedId })
    r1.catch(() => {})
    r2.catch(() => {})
    await ps1Wait(tb, async () => {
      const calls = await ps1Calls(tb)
      return calls.ensure.length > 0 && calls.ensure.at(-1).request.projectId === failedId ? true : null
    }, 'start-failed retry ensure in flight')
    await tb.call('corePs1Release', {})
    const [retryA, retryB] = await Promise.all([r1, r2])
    for (const [label, response] of [['retry first', retryA], ['retry second', retryB]]) {
      assert.equal(response.status, ROUTE.status.ok, label + ' succeeds: ' + response.text)
      assert.equal(response.json.ok, true)
      assert.deepEqual(sortedKeys(response.json), START_KEYS)
      assert.equal(response.json.project.id, failedId)
      assert.equal(response.json.project.projectSessionId, failedStored.projectSessionId)
      assert.equal(response.json.session.sessionId, failedStored.projectSessionId)
    }
    assert.equal(retryA.json.project.projectSessionId, retryB.json.project.projectSessionId)
    assert.deepEqual(await storedProject(tb, failedId).then((p) => p.brief), failedStored.brief)
    assert.equal((await ps1Calls(tb)).reserve.length, reserveBeforeRetry, 'retry reserves no new session')
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-W16-START-FAILED-01', 'project/start start-failed retry', 'POST project/start {projectId} on a start-failed Project retries the same stored reserved projectSessionId/requestId/brief, runs ensure with those values, settles active and clears lastError; a bare retry after settling active is refused 409 project-session-unavailable, writing nothing', async (tb) => {
  try {
    await setPs1(tb, { ensure: [{ action: 'reject', code: 'fbtest-w16-start-failed' }] })
    const failed = await tb.project(createBody(FIXTURE.name('w16 start failed retry')))
    assert.equal(failed?.ok, true, json(failed))
    const projectId = failed.project.id
    assert.equal(failed.project.projectSessionStatus, PROJECT.status.startFailed)
    const failedStored = await storedProject(tb, projectId)
    assert.equal(failedStored.projectHandoff.state, PROJECT.handoff.failed)
    assert.equal(failedStored.projectHandoff.lastError, 'fbtest-w16-start-failed')
    const revisionFailed = (await tb.read()).revision
    const reservesBefore = (await ps1Calls(tb)).reserve.length
    const ensuresBefore = (await ps1Calls(tb)).ensure.length
    await setPs1(tb, { ensure: [] })
    const retry = await startRoute(tb, { projectId })
    assert.equal(retry.status, ROUTE.status.ok, 'retry succeeds: ' + retry.text)
    assert.deepEqual(sortedKeys(retry.json), START_KEYS)
    assert.equal(retry.json.ok, true)
    assert.ok(retry.json.revision > revisionFailed, 'settling from start-failed bumps the revision')
    assert.equal(retry.json.revision, (await tb.read()).revision)
    assert.deepEqual(sortedKeys(retry.json.project), PROJECT_ENTRY_KEYS)
    assert.deepEqual([retry.json.project.id, retry.json.project.projectSessionId, retry.json.project.projectSessionStatus], [projectId, failedStored.projectSessionId, PROJECT.status.active])
    assert.deepEqual(retry.json.session, { sessionId: failedStored.projectSessionId, status: PROJECT.status.active })
    assert.deepEqual(retry.json.handoff, { ok: true, sessionId: failedStored.projectSessionId })
    const stored = await storedProject(tb, projectId)
    assert.equal(stored.projectSessionId, failedStored.projectSessionId, 'same stored reserved session id')
    assert.equal(stored.projectHandoff.requestId, failedStored.projectHandoff.requestId, 'same stored requestId')
    assert.deepEqual(stored.brief, failedStored.brief, 'same stored brief')
    assert.equal(stored.projectSessionStatus, PROJECT.status.active)
    assert.ok([PROJECT.handoff.queued, PROJECT.handoff.admitted].includes(stored.projectHandoff.state))
    assert.equal(Object.hasOwn(stored.projectHandoff, 'lastError'), false, 'lastError cleared on successful retry')
    const calls = await ps1Calls(tb)
    assert.equal(calls.reserve.length, reservesBefore, 'retry reserves nothing')
    assert.equal(calls.ensure.length, ensuresBefore + 1, 'retry runs one ensure')
    const retryEnsure = calls.ensure.at(-1).request
    assert.equal(retryEnsure.projectId, projectId)
    assert.equal(retryEnsure.sessionId, failedStored.projectSessionId)
    assert.equal(retryEnsure.requestId, failedStored.projectHandoff.requestId)
    assert.equal(retryEnsure.position, 0)
    // Once the retry settled active, a bare {projectId} is no longer a start-failed retry and is refused 409;
    // idempotency covers concurrent in-flight retries (PS1-W16-START-DOUBLE-01) and identical legacy brief replay (PS1-W16-START-LEGACY-01).
    const replayBefore = { revision: (await tb.read()).revision, stored: await storedProject(tb, projectId), calls: sessionCalls(await ps1Calls(tb)) }
    refusedRoute(await startRoute(tb, { projectId }), ROUTE.status.conflict, code.sessionUnavailable)
    assert.deepEqual({ revision: (await tb.read()).revision, stored: await storedProject(tb, projectId), calls: sessionCalls(await ps1Calls(tb)) }, replayBefore, 'refused bare retry writes nothing and calls no session op')

    // Start-failed retry with the complete unchanged stored brief (flat) is the same retry, without rewriting.
    const flatFailed = await failStart(tb, 'w16 start failed flat brief')
    const flatReservesBefore = (await ps1Calls(tb)).reserve.length
    const flatChangedBefore = { stored: await storedProject(tb, flatFailed.id), calls: sessionCalls(await ps1Calls(tb)) }
    for (const nameField of ['goal', 'criteria', 'background']) {
      const body = { projectId: flatFailed.id, ...briefOfStored(flatFailed.stored), [nameField]: 'fbtest changed ' + nameField }
      refusedRoute(await startRoute(tb, body), ROUTE.status.badRequest, CODE.invalidInput, field[nameField])
    }
    assert.deepEqual({ stored: await storedProject(tb, flatFailed.id), calls: sessionCalls(await ps1Calls(tb)) }, flatChangedBefore, 'changed flat brief on start-failed writes nothing and calls no ensure')
    await setPs1(tb, { ensure: [] })
    const flatRetry = await startRoute(tb, { projectId: flatFailed.id, ...briefOfStored(flatFailed.stored) })
    assert.equal(flatRetry.status, ROUTE.status.ok, 'start-failed unchanged flat brief retry succeeds: ' + flatRetry.text)
    assert.deepEqual(sortedKeys(flatRetry.json), START_KEYS)
    assert.equal(flatRetry.json.ok, true)
    assert.equal(flatRetry.json.project.id, flatFailed.id)
    assert.equal(flatRetry.json.project.projectSessionId, flatFailed.stored.projectSessionId)
    assert.equal(flatRetry.json.project.projectSessionStatus, PROJECT.status.active)
    assert.deepEqual(flatRetry.json.session, { sessionId: flatFailed.stored.projectSessionId, status: PROJECT.status.active })
    assert.deepEqual(flatRetry.json.handoff, { ok: true, sessionId: flatFailed.stored.projectSessionId })
    const flatStored = await storedProject(tb, flatFailed.id)
    assert.equal(flatStored.projectSessionId, flatFailed.stored.projectSessionId)
    assert.equal(flatStored.projectHandoff.requestId, flatFailed.stored.projectHandoff.requestId)
    assert.deepEqual(flatStored.brief, flatFailed.stored.brief)
    assert.equal(flatStored.projectSessionStatus, PROJECT.status.active)
    assert.equal(Object.hasOwn(flatStored.projectHandoff, 'lastError'), false)
    assert.equal((await ps1Calls(tb)).reserve.length, flatReservesBefore, 'unchanged flat brief retry reserves nothing')

    // Same for a complete unchanged nested brief; changed nested fields and partial briefs refuse without effects.
    const nestedFailed = await failStart(tb, 'w16 start failed nested brief')
    const nestedBase = briefOfStored(nestedFailed.stored)
    const nestedChangedBefore = { stored: await storedProject(tb, nestedFailed.id), calls: sessionCalls(await ps1Calls(tb)) }
    for (const nameField of ['goal', 'criteria', 'background']) {
      const body = { projectId: nestedFailed.id, brief: { ...nestedBase, [nameField]: 'fbtest nested changed ' + nameField } }
      refusedRoute(await startRoute(tb, body), ROUTE.status.badRequest, CODE.invalidInput, field[nameField])
    }
    refusedPartialBrief(await startRoute(tb, { projectId: nestedFailed.id, goal: nestedBase.goal }), 'start-failed flat partial brief')
    refusedPartialBrief(await startRoute(tb, { projectId: nestedFailed.id, brief: { goal: nestedBase.goal } }), 'start-failed nested partial brief')
    assert.deepEqual({ stored: await storedProject(tb, nestedFailed.id), calls: sessionCalls(await ps1Calls(tb)) }, nestedChangedBefore, 'changed/partial nested brief on start-failed writes nothing and calls no ensure')
    await setPs1(tb, { ensure: [] })
    const nestedReservesBefore = (await ps1Calls(tb)).reserve.length
    const nestedRetry = await startRoute(tb, { projectId: nestedFailed.id, brief: nestedBase })
    assert.equal(nestedRetry.status, ROUTE.status.ok, 'start-failed unchanged nested brief retry succeeds: ' + nestedRetry.text)
    assert.deepEqual(sortedKeys(nestedRetry.json), START_KEYS)
    assert.equal(nestedRetry.json.ok, true)
    assert.equal(nestedRetry.json.project.id, nestedFailed.id)
    assert.equal(nestedRetry.json.project.projectSessionId, nestedFailed.stored.projectSessionId)
    assert.equal(nestedRetry.json.project.projectSessionStatus, PROJECT.status.active)
    assert.deepEqual(nestedRetry.json.session, { sessionId: nestedFailed.stored.projectSessionId, status: PROJECT.status.active })
    assert.deepEqual(nestedRetry.json.handoff, { ok: true, sessionId: nestedFailed.stored.projectSessionId })
    const nestedStored = await storedProject(tb, nestedFailed.id)
    assert.equal(nestedStored.projectSessionId, nestedFailed.stored.projectSessionId)
    assert.equal(nestedStored.projectHandoff.requestId, nestedFailed.stored.projectHandoff.requestId)
    assert.deepEqual(nestedStored.brief, nestedFailed.stored.brief)
    assert.equal(nestedStored.projectSessionStatus, PROJECT.status.active)
    assert.equal(Object.hasOwn(nestedStored.projectHandoff, 'lastError'), false)
    assert.equal((await ps1Calls(tb)).reserve.length, nestedReservesBefore, 'unchanged nested brief retry reserves nothing')
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-W16-START-STATE-01', 'project/start state and brief refusals', 'POST project/start refuses an active or starting Project without an identical replay (409 project-session-unavailable), refuses changed brief fields on an already-started Project (400 invalid-input naming the field, writes nothing), refuses an archived Project 409 project-archived and a deleting claim 409 project-deleting; each refusal writes nothing, reserves nothing and calls no ensure', async (tb) => {
  try {
    const active = await createSettledProject(tb, FIXTURE.name('w16 start state active'))
    const activeStored = await storedProject(tb, active.id)
    const activeBrief = { goal: activeStored.brief.goal, criteria: activeStored.brief.criteria, background: activeStored.brief.background }
    const revision0 = (await tb.read()).revision
    const baseline = async () => ({ revision: (await tb.read()).revision, stored: await storedProject(tb, active.id), calls: sessionCalls(await ps1Calls(tb)) })
    const before = await baseline()
    refusedRoute(await startRoute(tb, { projectId: active.id }), ROUTE.status.conflict, code.sessionUnavailable)
    for (const name of ['goal', 'criteria', 'background']) {
      const body = { projectId: active.id, ...activeBrief, [name]: 'fbtest changed ' + name }
      refusedRoute(await startRoute(tb, body), ROUTE.status.badRequest, CODE.invalidInput, field[name])
      const nested = { projectId: active.id, brief: { ...activeBrief, [name]: 'fbtest nested changed ' + name } }
      refusedRoute(await startRoute(tb, nested), ROUTE.status.badRequest, CODE.invalidInput, field[name])
    }
    refusedPartialBrief(await startRoute(tb, { projectId: active.id, goal: activeBrief.goal }), 'active flat partial brief')
    refusedPartialBrief(await startRoute(tb, { projectId: active.id, goal: activeBrief.goal, criteria: activeBrief.criteria }), 'active flat missing background')
    refusedPartialBrief(await startRoute(tb, { projectId: active.id, brief: { goal: activeBrief.goal } }), 'active nested partial brief')
    refusedPartialBrief(await startRoute(tb, { projectId: active.id, brief: { goal: activeBrief.goal, criteria: activeBrief.criteria } }), 'active nested missing background')
    assert.deepEqual(await baseline(), before, 'non-identical active starts write nothing/call no session op')
    assert.deepEqual(await storedProject(tb, active.id), activeStored, 'active brief unchanged')

    // Starting Project: a retry without an identical replay is refused 409; a changed brief names the field.
    await setPs1(tb, { ensure: [{ action: 'wait' }] })
    const name = FIXTURE.name('w16 start state starting')
    const creating = tb.project(createBody(name))
    creating.catch(() => {})
    const starting = await ps1Wait(tb, async () => {
      const entry = (await tb.board()).projects.find((project) => project.name === name)
      return entry?.projectSessionStatus === PROJECT.status.starting ? entry : null
    }, 'precondition: Project in starting state while ensure held')
    const startingStored = await storedProject(tb, starting.id)
    const callsBefore = sessionCalls(await ps1Calls(tb))
    refusedRoute(await startRoute(tb, { projectId: starting.id }), ROUTE.status.conflict, code.sessionUnavailable)
    for (const nameField of ['goal', 'criteria', 'background']) {
      const body = { projectId: starting.id, ...BRIEF, [nameField]: 'fbtest changed ' + nameField }
      refusedRoute(await startRoute(tb, body), ROUTE.status.badRequest, CODE.invalidInput, field[nameField])
      const nested = { projectId: starting.id, brief: { ...BRIEF, [nameField]: 'fbtest nested changed ' + nameField } }
      refusedRoute(await startRoute(tb, nested), ROUTE.status.badRequest, CODE.invalidInput, field[nameField])
    }
    refusedPartialBrief(await startRoute(tb, { projectId: starting.id, goal: BRIEF.goal }), 'starting flat partial brief')
    refusedPartialBrief(await startRoute(tb, { projectId: starting.id, brief: { goal: BRIEF.goal } }), 'starting nested partial brief')
    assert.deepEqual(sessionCalls(await ps1Calls(tb)), callsBefore, 'starting refusals call no session op')
    assert.deepEqual(await storedProject(tb, starting.id), startingStored, 'starting record unchanged by refusals')
    await tb.call('corePs1Release', {})
    const created = await creating
    assert.equal(created?.ok, true, 'held create settles: ' + json(created))

    // Archived Project: 409 project-archived.
    const archived = await createSettledProject(tb, FIXTURE.name('w16 start state archived'))
    const archivedResponse = await archiveRoute(tb, { projectId: archived.id })
    assert.equal(archivedResponse.status, ROUTE.status.ok, archivedResponse.text)
    const archivedBefore = { revision: (await tb.read()).revision, stored: await storedProject(tb, archived.id), calls: sessionCalls(await ps1Calls(tb)) }
    refusedRoute(await startRoute(tb, { projectId: archived.id }), ROUTE.status.conflict, code.archived)
    assert.deepEqual({ revision: (await tb.read()).revision, stored: await storedProject(tb, archived.id), calls: sessionCalls(await ps1Calls(tb)) }, archivedBefore, 'archived refusal writes nothing')

    // Held deletion claim: 409 project-deleting.
    const doomed = await createSettledProject(tb, FIXTURE.name('w16 start state deleting'))
    let deleting
    try {
      deleting = (await holdDeletionClaim(tb, doomed.id)).deleting
      const deletingBefore = { revision: (await tb.read()).revision, stored: await storedProject(tb, doomed.id), calls: sessionCalls(await ps1Calls(tb)) }
      refusedRoute(await startRoute(tb, { projectId: doomed.id }), ROUTE.status.conflict, code.deleting)
      assert.deepEqual({ revision: (await tb.read()).revision, stored: await storedProject(tb, doomed.id), calls: sessionCalls(await ps1Calls(tb)) }, deletingBefore, 'deleting refusal writes nothing')
    } finally {
      await tb.call('corePs1Release', {})
      if (deleting) await deleting.catch(() => {})
    }
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-W16-START-NESTED-01', 'project/start nested brief support and validation', 'POST project/start accepts {projectId, brief:{goal,criteria,background}} for a legacy migration with the same response/session/brief as the flat form; missing/blank/nonstring nested fields are 400 invalid-input naming goal/criteria/background (never an undefined field), unknown brief keys are rejected naming the key, and every refusal writes nothing and reserves/ensures nothing', async (tb) => {
  try {
    const legacyId = 'p_fbtest_w16_start_nested_legacy'
    const legacyName = await seedLegacy(tb, legacyId, 'w16 start nested legacy')
    await setPs1(tb, { ensure: [{ action: 'wait' }] })
    const reservesBefore = (await ps1Calls(tb)).reserve.length
    const responsePromise = startRoute(tb, { projectId: legacyId, brief: { ...BRIEF } })
    responsePromise.catch(() => {})
    const starting = await ps1Wait(tb, async () => {
      const stored = await storedProject(tb, legacyId)
      return stored?.projectSessionStatus === PROJECT.status.starting && await askedCore(tb, stored.id) ? stored : null
    }, 'nested legacy start committed starting Project')
    assert.deepEqual({ goal: starting.brief.goal, criteria: starting.brief.criteria, background: starting.brief.background }, { ...BRIEF })
    const callsDuring = await ps1Calls(tb)
    assert.equal(callsDuring.reserve.length, reservesBefore + 1, 'nested migration reserves once')
    assert.equal(callsDuring.reserve.at(-1).request.requestId, starting.projectHandoff.requestId)
    const ensure = callsDuring.ensure.at(-1).request
    assert.equal(ensure.projectId, legacyId)
    assert.equal(ensure.sessionId, starting.projectSessionId)
    assert.equal(ensure.requestId, starting.projectHandoff.requestId)
    assert.equal(ensure.position, 0)
    await tb.call('corePs1Release', {})
    const response = await responsePromise
    assert.equal(response.status, ROUTE.status.ok, 'nested migration succeeds: ' + response.text)
    assert.deepEqual(sortedKeys(response.json), START_KEYS)
    assert.equal(response.json.ok, true)
    assert.equal(response.json.project.id, legacyId)
    assert.equal(response.json.project.name, legacyName)
    assert.equal(response.json.project.projectSessionId, starting.projectSessionId)
    assert.equal(response.json.project.projectSessionStatus, PROJECT.status.active)
    assert.deepEqual(response.json.session, { sessionId: starting.projectSessionId, status: PROJECT.status.active })
    assert.deepEqual(response.json.handoff, { ok: true, sessionId: starting.projectSessionId })
    const stored = await storedProject(tb, legacyId)
    assert.equal(stored.projectSessionId, starting.projectSessionId)
    assert.deepEqual(stored.brief, starting.brief)

    // Nested brief validation on a second legacy Project: missing/blank/nonstring fields name that field, never undefined.
    await resetPs1(tb)
    const invalidId = 'p_fbtest_w16_start_nested_invalid'
    await seedLegacy(tb, invalidId, 'w16 start nested invalid')
    const baseline = { revision: (await tb.read()).revision, stored: await storedProjects(tb), calls: sessionCalls(await ps1Calls(tb)) }
    const refuseNested = async (label, body, expectedField) => {
      const r = await startRoute(tb, body)
      refusedRoute(r, ROUTE.status.badRequest, CODE.invalidInput, expectedField)
      assert.equal(typeof r.json.field, 'string', label + ': field is a string, never undefined')
      assert.ok(r.json.field.trim() !== '', label + ': field is nonblank')
      assert.deepEqual({ revision: (await tb.read()).revision, stored: await storedProjects(tb), calls: sessionCalls(await ps1Calls(tb)) }, baseline, label + ': refusal writes nothing and calls no reserve/ensure')
    }
    await refuseNested('nested empty brief', { projectId: invalidId, brief: {} }, field.goal)
    for (const name of ['goal', 'criteria', 'background']) {
      for (const value of [undefined, null, '', '   ', '\t\n', 42, 0, true, false, {}, []]) {
        const brief = { ...BRIEF }
        if (value === undefined) delete brief[name]
        else brief[name] = value
        await refuseNested('nested ' + name + '=' + JSON.stringify(value), { projectId: invalidId, brief }, field[name])
      }
    }
    const unknownBody = { projectId: invalidId, brief: { ...BRIEF, fbtest_extra: 'x' } }
    const unknown = await startRoute(tb, unknownBody)
    assert.equal(unknown.status, ROUTE.status.badRequest, 'unknown nested key refused 400: ' + unknown.text)
    assert.equal(unknown.json?.ok, false)
    assert.equal(unknown.json?.code, CODE.invalidInput)
    assert.equal(typeof unknown.json?.field, 'string', 'unknown nested key names a field')
    assert.ok(unknown.json.field.includes('fbtest_extra'), 'unknown nested key field names the key: ' + JSON.stringify(unknown.json))
    assert.deepEqual({ revision: (await tb.read()).revision, stored: await storedProjects(tb), calls: sessionCalls(await ps1Calls(tb)) }, baseline, 'unknown nested key writes nothing')
    assert.equal((await storedProject(tb, invalidId)).projectSessionId ?? null, null, 'invalid legacy Project gained no session')
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-W16-ARCHIVE-FRAME-01', 'archive/unarchive publish a live board frame', 'POST project/archive and project/unarchive publish a new board/page-topic frame after the core call so an open page sees archived true/false without reload, while the board revision, tasks, cards, memos and watch hooks stay unchanged', async (tb) => {
  try {
    const p = await createSettledProject(tb, FIXTURE.name('w16 archive frame'))
    await firstTurnsDone(tb, [p])
    const task = await tb.addOne(FIXTURE.title('w16 archive frame task'), {}, p.id)
    await tb.quiet()
    const before = {
      revision: (await tb.read()).revision, read: await tb.read(), task: await tb.task(task),
    }
    assert.ok(await tb.call('coreWatch', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic }), 'taskboard page topic offers onChange')
    const count0 = await tb.call('coreWatchCount', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })
    const archived = await archiveRoute(tb, { projectId: p.id })
    assert.equal(archived.status, ROUTE.status.ok, archived.text)
    assert.deepEqual(archived.json, { ok: true, projectId: p.id, sessions: [p.projectSessionId] })
    await ps1Wait(tb, async () => (await tb.call('coreWatchCount', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })) > count0, 'archive notifies the board page topic')
    const frameArchived = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
    assert.equal(frameArchived.board.revision, before.revision, 'archive frame keeps the board revision')
    assert.equal(frameArchived.board.projects.find((project) => project.id === p.id)?.archived, true, 'new frame carries archived true')
    const count1 = await tb.call('coreWatchCount', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })
    const unarchived = await unarchiveRoute(tb, { projectId: p.id })
    assert.equal(unarchived.status, ROUTE.status.ok, unarchived.text)
    await ps1Wait(tb, async () => (await tb.call('coreWatchCount', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })) > count1, 'unarchive notifies the board page topic')
    const frameUnarchived = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
    assert.equal(frameUnarchived.board.revision, before.revision, 'unarchive frame keeps the board revision')
    assert.equal(frameUnarchived.board.projects.find((project) => project.id === p.id)?.archived, false, 'new frame carries archived false')
    const afterRead = await tb.read()
    assert.deepEqual({
      revision: afterRead.revision, tasks: afterRead.tasks, memos: afterRead.memos, targets: afterRead.targets,
      watchHooks: afterRead.watchHooks, unassigned: afterRead.unassigned, task: await tb.task(task),
      view: (await entryOf(tb, p.id)).archived,
    }, {
      revision: before.read.revision, tasks: before.read.tasks, memos: before.read.memos, targets: before.read.targets,
      watchHooks: before.read.watchHooks, unassigned: before.read.unassigned, task: before.task, view: false,
    }, 'archive/unarchive mutate no board revision/task/card data')
  } finally { await resetPs1(tb) }
})
