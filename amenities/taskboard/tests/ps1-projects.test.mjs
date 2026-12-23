// PS1 Project create/start through the real taskboard tool in the booted DSH system world (design §2.1, §2.2):
// brief validation atomicity, reserved deterministic session id via fishballInstance.projectSessions.reserve,
// handoff ensure settle/failure/retry transitions, hr_ generated requestId, canonical lowercase refusals,
// legacy Project migration on start, and the PS1 board view entry shape. Written from requirements only.
import assert from 'node:assert/strict'
import { CODE, FIXTURE, PROJECT, TOOL } from './system/constants.mjs'
import { inputs, refusedWith, row, sortedKeys } from './system/cases.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { BRIEF, createBody, createSettledProject, entryOf, ps1Calls, ps1Wait, refusedRoute, resetPs1, sessionCalls, setPs1, storedProject, storedProjects } from './ps1/system-helpers.mjs'
import { reservedProjectSessionId } from './ps1/fake-project-sessions.mjs'

const world = sharedWorld('tb-ps1-projects')
const briefText = (blocks) => blocks.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('\n')
const { code, field } = PROJECT

row(world, 'PS1-CREATE-EP-01', 'create success', 'taskboard_project create with a complete brief commits the Project, reserved session id, brief and queued handoff atomically, reserves via core with the generated hr_ requestId at position 0, ensures once with the stored brief blocks, defaults icon folder, accepts every built-in icon and stores the brief strings exactly', async (tb) => {
  const name = FIXTURE.name('ps1 create')
  const beforeCalls = await ps1Calls(tb)
  const revision = (await tb.read()).revision
  const out = await tb.project(createBody(name, { icon: 'rocket' }))
  assert.equal(out?.ok, true, 'create succeeds: ' + json(out))
  assert.equal(typeof out.revision, 'number')
  assert.ok(out.revision > revision, 'create raises revision')
  const p = out.project
  assert.deepEqual(sortedKeys(p), [...PROJECT.entryKeys].sort(), 'view entry keys: ' + json(p))
  assert.ok(p.id.startsWith(PROJECT.idPrefix))
  assert.deepEqual([p.name, p.parent_project_id, p.project_path, p.icon, p.projectSessionStatus, p.archived, p.running], [name, null, name, 'rocket', PROJECT.status.active, false, false], json(p))
  assert.ok(p.projectSessionId.startsWith(PROJECT.sessionPrefix), 'reserved session prefix: ' + p.projectSessionId)
  assert.deepEqual(out.session, { sessionId: p.projectSessionId, status: 'active' })
  assert.deepEqual(out.handoff, { ok: true, sessionId: p.projectSessionId })
  const stored = await storedProject(tb, p.id)
  assert.equal(stored.icon, 'rocket')
  assert.equal(stored.projectSessionId, p.projectSessionId)
  assert.equal(stored.projectSessionStatus, 'active')
  // TB2a: the main tool passes the host-stable tool call id as the handoff requestId (no generated hr_ id).
  assert.ok(stored.projectHandoff.requestId.startsWith('fbtest-tb-call-'), 'tool create passes the host call requestId: ' + stored.projectHandoff.requestId)
  assert.deepEqual(stored.projectHandoff, { requestId: stored.projectHandoff.requestId, state: PROJECT.handoff.queued })
  assert.equal(stored.brief.goal, BRIEF.goal)
  assert.equal(stored.brief.criteria, BRIEF.criteria)
  assert.equal(stored.brief.background, BRIEF.background)
  assert.equal(stored.brief.messageId, PROJECT.briefPrefix + p.id)
  assert.equal(typeof stored.brief.createdAt, 'number')
  assert.deepEqual(stored.brief.ownerWords, [], 'tool create passes empty owner words')
  const calls = await ps1Calls(tb)
  const reserves = calls.reserve.slice(beforeCalls.reserve.length)
  const ensures = calls.ensure.slice(beforeCalls.ensure.length)
  assert.equal(reserves.length, 1, 'one reserve call')
  assert.deepEqual(reserves[0].request, { requestId: stored.projectHandoff.requestId, position: 0 })
  assert.equal(reserves[0].argCount, 1)
  assert.equal(p.projectSessionId, reservedProjectSessionId(stored.projectHandoff.requestId, 0), 'stored session id is core reserve(requestId, 0)')
  assert.equal(ensures.length, 1, 'one ensure call')
  assert.equal(ensures[0].argCount, 1)
  assert.deepEqual(sortedKeys(ensures[0].request), ['brief', 'position', 'projectId', 'requestId', 'sessionId'])
  assert.deepEqual([ensures[0].request.projectId, ensures[0].request.sessionId, ensures[0].request.requestId, ensures[0].request.position], [p.id, p.projectSessionId, stored.projectHandoff.requestId, 0])
  assert.ok(Array.isArray(ensures[0].request.brief) && ensures[0].request.brief.length > 0, 'brief blocks: ' + json(ensures[0].request.brief))
  const ensureText = briefText(ensures[0].request.brief)
  for (const key of ['goal', 'criteria', 'background']) assert.ok(ensureText.includes(BRIEF[key]), 'ensure brief carries ' + key + ': ' + ensureText)
  assert.deepEqual(await entryOf(tb, p.id), p, 'board view entry matches the tool project entry')
  assert.equal((await tb.project(createBody(FIXTURE.name('ps1 default icon')))).project.icon, PROJECT.iconDefault, 'default icon folder')
  for (const icon of PROJECT.icons) {
    const made = await tb.project(createBody(FIXTURE.name('ps1 icon ' + icon), { icon }))
    assert.deepEqual([made?.ok, made?.project?.icon, made?.handoff?.ok], [true, icon, true], icon + ': ' + json(made))
  }
  const padded = { goal: '  padded goal  ', criteria: 'criteria with\nnewline', background: '\tbackground padded ' }
  const paddedOut = await tb.project({ action: PROJECT.action.create, name: FIXTURE.name('ps1 padded brief'), ...padded })
  assert.equal(paddedOut?.ok, true, json(paddedOut))
  const paddedStored = await storedProject(tb, paddedOut.project.id)
  assert.deepEqual([paddedStored.brief.goal, paddedStored.brief.criteria, paddedStored.brief.background], [padded.goal, padded.criteria, padded.background], 'exact brief strings stored')
})

row(world, 'PS1-CREATE-DT-01', 'create refusals', 'create refuses missing/blank goal, criteria or background atomically with invalid-input naming the field; an unknown icon is invalid-input field icon; a missing parent is project-not-found field parent_project_id; a duplicate sibling (NFD) is project-name-taken field name; invalid names are invalid-input field name; no Project, session reservation, ensure, revision or wake is made', async (tb) => {
  const parent = await tb.createProject(FIXTURE.name('ps1 refusal parent'))
  const sibling = await tb.createProject(FIXTURE.name('ps1 refusal sibling'), parent.id)
  const nfcName = FIXTURE.name(PROJECT.nfc)
  await tb.createProject(nfcName, parent.id)
  const cases = []
  for (const key of ['goal', 'criteria', 'background']) {
    cases.push([key + ' missing', (() => { const body = createBody(FIXTURE.name('ps1 ' + key + ' missing')); delete body[key]; return body })(), CODE.invalidInput, key])
    cases.push([key + ' blank', createBody(FIXTURE.name('ps1 ' + key + ' blank'), { [key]: ' \t ' }), CODE.invalidInput, key])
    cases.push([key + ' empty', createBody(FIXTURE.name('ps1 ' + key + ' empty'), { [key]: '' }), CODE.invalidInput, key])
  }
  cases.push(['unknown icon', createBody(FIXTURE.name('ps1 bad icon'), { icon: 'not-a-project-icon' }), CODE.invalidInput, field.icon])
  cases.push(['missing parent', createBody(FIXTURE.name('ps1 missing parent'), { parent_project_id: PROJECT.missingId }), code.notFound, field.parent])
  cases.push(['duplicate sibling', createBody(sibling.name, { parent_project_id: parent.id }), code.nameTaken, field.name])
  cases.push(['NFD sibling spelling', createBody(nfcName.replace(PROJECT.nfc, PROJECT.nfd), { parent_project_id: parent.id }), code.nameTaken, field.name])
  for (const bad of ['   ', 'x'.repeat(PROJECT.nameMax + 1), 'fbtest a/b', '..', PROJECT.uuidId, 42]) {
    cases.push(['invalid name ' + json(bad), createBody(bad), CODE.invalidInput, field.name])
  }
  await inputs(cases, async (label, body, expectedCode, expectedField) => {
    const before = { revision: (await tb.read()).revision, projects: (await tb.projects()).size, mark: await tb.noticeMark(), calls: await ps1Calls(tb) }
    refusedWith(await tb.project(body), expectedCode, expectedField)
    const after = await ps1Calls(tb)
    assert.deepEqual([(await tb.read()).revision, (await tb.projects()).size, await tb.noticeMark()], [before.revision, before.projects, before.mark], label)
    assert.deepEqual([after.reserve.length, after.ensure.length], [before.calls.reserve.length, before.calls.ensure.length], label + ': no session reserve/ensure')
  })
})

row(world, 'PS1-CREATE-MAIN-ONLY-01', 'only main creates', 'in a real DSH the Project session\'s taskboard_project create, with complete, incomplete or name-taken arguments, is refused project-create-main-only with a hint and reserves, ensures and writes nothing; main then creates the same Project under it', async (tb) => {
  const own = await createSettledProject(tb, FIXTURE.name('ps1 main only'))
  const child = await createSettledProject(tb, FIXTURE.name('ps1 main only child'), own.id)
  const wanted = createBody(FIXTURE.name('ps1 main only wanted'), { parent_project_id: own.id })
  await tb.quiet()
  const facts = async () => ({ board: await tb.storedBoard(), calls: sessionCalls(await ps1Calls(tb)) })
  const before = await facts()
  for (const [label, body] of [['complete', wanted], ['name taken', { ...wanted, name: child.name }], ['action alone', { action: PROJECT.action.create }]]) {
    const out = await tb.projectTool(own.id, TOOL.project, body)
    assert.deepEqual([label, out?.ok, out?.code, typeof out?.hint], [label, false, code.createMainOnly, 'string'], json(out))
    assert.deepEqual(await facts(), before, label + ': no effect')
  }
  const made = await tb.project(wanted)
  assert.deepEqual([made?.ok, made?.project?.parent_project_id], [true, own.id], json(made))
})

row(world, 'PS1-CREATE-ST-01', 'create failure and start retry', 'when core ensure rejects the tool answers top-level ok:true with the Project at start-failed, handoff failed+lastError and the same reserved id; start retries with the same stored request (no second reserve/session), clears lastError and becomes active/queued; repeated failure updates lastError and a later retry starts the same record', async (tb) => {
  try {
    const before = await ps1Calls(tb)
    await setPs1(tb, { ensure: [{ action: 'reject', code: 'fbtest-tool-ensure-fail' }] })
    const failed = await tb.project(createBody(FIXTURE.name('ps1 create fail'), { icon: 'flag' }))
    assert.equal(failed?.ok, true, 'ensure failure answers top-level ok:true: ' + json(failed))
    assert.ok(failed.revision > 0)
    const p = failed.project
    // A start-failed Project's entry alone says why (2026-12-23).
    assert.deepEqual(sortedKeys(p), [...PROJECT.entryKeys, 'startError'].sort())
    assert.equal(p.startError, 'fbtest-tool-ensure-fail')
    assert.deepEqual([p.icon, p.projectSessionStatus, p.archived, p.running], ['flag', PROJECT.status.startFailed, false, false], json(p))
    assert.ok(p.projectSessionId.startsWith(PROJECT.sessionPrefix))
    assert.deepEqual(failed.session, { sessionId: p.projectSessionId, status: PROJECT.status.startFailed })
    assert.deepEqual(failed.handoff, { ok: false, code: 'fbtest-tool-ensure-fail' })
    const storedFailed = await storedProject(tb, p.id)
    const requestId = storedFailed.projectHandoff.requestId
    assert.ok(requestId.startsWith('fbtest-tb-call-'), 'host call requestId: ' + requestId)
    assert.equal(storedFailed.projectSessionId, p.projectSessionId)
    assert.equal(storedFailed.projectSessionStatus, PROJECT.status.startFailed)
    assert.deepEqual(storedFailed.projectHandoff, { requestId, state: PROJECT.handoff.failed, lastError: 'fbtest-tool-ensure-fail' })
    assert.equal(storedFailed.brief.goal, BRIEF.goal)
    const callsAfterCreate = await ps1Calls(tb)
    const firstEnsure = callsAfterCreate.ensure.slice(before.ensure.length)[0]
    assert.equal(callsAfterCreate.reserve.length - before.reserve.length, 1, 'one reserve')
    assert.equal(callsAfterCreate.ensure.length - before.ensure.length, 1, 'one ensure')
    assert.equal(firstEnsure.bound, null, 'ensure failed before bind')
    const projectsBeforeRetry = (await storedProjects(tb)).length
    const revisionBefore = (await tb.read()).revision
    const callsBeforeRetry = await ps1Calls(tb)
    const retried = await tb.project({ action: PROJECT.action.start, id: p.id, icon: 'flask' })
    assert.equal(retried?.ok, true, 'start retry succeeds: ' + json(retried))
    assert.ok(retried.revision > revisionBefore)
    assert.deepEqual([retried.project.id, retried.project.icon, retried.project.projectSessionId, retried.project.projectSessionStatus], [p.id, 'flask', p.projectSessionId, PROJECT.status.active])
    assert.deepEqual(retried.session, { sessionId: p.projectSessionId, status: PROJECT.status.active })
    assert.deepEqual(retried.handoff, { ok: true, sessionId: p.projectSessionId })
    const storedActive = await storedProject(tb, p.id)
    assert.equal(storedActive.icon, 'flask')
    assert.equal(storedActive.projectSessionStatus, PROJECT.status.active)
    assert.deepEqual(storedActive.projectHandoff, { requestId, state: PROJECT.handoff.queued }, 'success clears lastError')
    assert.deepEqual(storedActive.brief, storedFailed.brief, 'brief immutable across retry')
    assert.equal((await storedProjects(tb)).length, projectsBeforeRetry, 'retry creates no second Project')
    const callsAfterRetry = await ps1Calls(tb)
    assert.equal(callsAfterRetry.reserve.length, callsBeforeRetry.reserve.length, 'retry reserves no second session id')
    const retryEnsure = callsAfterRetry.ensure.slice(callsBeforeRetry.ensure.length)
    assert.equal(retryEnsure.length, 1)
    assert.deepEqual(retryEnsure[0].request, firstEnsure.request, 'retry ensure uses the same stored projectId/sessionId/requestId/position/brief')

    await setPs1(tb, { ensure: [{ action: 'reject', code: 'fbtest-tool-fail-again' }] })
    const failedAgain = await tb.project(createBody(FIXTURE.name('ps1 fail again')))
    assert.equal(failedAgain?.ok, true, 'second ensure failure answers ok:true: ' + json(failedAgain))
    assert.equal(failedAgain.project.projectSessionStatus, PROJECT.status.startFailed)
    assert.deepEqual(failedAgain.handoff, { ok: false, code: 'fbtest-tool-fail-again' })
    const failedAgainStored = await storedProject(tb, failedAgain.project.id)
    assert.deepEqual(failedAgainStored.projectHandoff, { requestId: failedAgainStored.projectHandoff.requestId, state: PROJECT.handoff.failed, lastError: 'fbtest-tool-fail-again' }, 'failure records lastError')
    const callsBeforeStart2 = await ps1Calls(tb)
    const retried2 = await tb.project({ action: PROJECT.action.start, id: failedAgain.project.id })
    assert.equal(retried2?.ok, true, 'start after repeated failure succeeds: ' + json(retried2))
    assert.equal(retried2.project.projectSessionStatus, PROJECT.status.active)
    const stored2 = await storedProject(tb, failedAgain.project.id)
    assert.deepEqual(stored2.projectHandoff, { requestId: failedAgainStored.projectHandoff.requestId, state: PROJECT.handoff.queued }, 'retry clears lastError')
    assert.equal(stored2.projectSessionId, failedAgain.project.projectSessionId)
    const callsAfterStart2 = await ps1Calls(tb)
    assert.equal(callsAfterStart2.reserve.length, callsBeforeStart2.reserve.length)
    assert.equal(callsAfterStart2.ensure.length, callsBeforeStart2.ensure.length + 1)
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-START-DT-01', 'start refusals', 'start on Default is default-project; an unknown id is project-not-found field id; an existing session/brief/handoff Project refuses goal/criteria/background invalid-input naming the field and an invalid icon invalid-input field icon; nothing is written, reserved or ensured', async (tb) => {
  try {
    await setPs1(tb, { ensure: [{ action: 'reject', code: 'fbtest-start-refusal-seed' }] })
    const failed = await tb.project(createBody(FIXTURE.name('ps1 start refusals')))
    await setPs1(tb, {})
    assert.equal(failed?.ok, true)
    const id = failed.project.id
    refusedWith(await tb.project({ action: PROJECT.action.start, id: PROJECT.defaultId }), PROJECT.code.isDefault)
    refusedWith(await tb.project({ action: PROJECT.action.start, id: PROJECT.missingId }), code.notFound, field.id)
    const before = await ps1Calls(tb)
    const storedBefore = await storedProject(tb, id)
    const revision = (await tb.read()).revision
    for (const key of ['goal', 'criteria', 'background']) {
      refusedWith(await tb.project({ action: PROJECT.action.start, id, [key]: 'fbtest changed ' + key }), CODE.invalidInput, key)
    }
    refusedWith(await tb.project({ action: PROJECT.action.start, id, icon: 'not-an-icon' }), CODE.invalidInput, field.icon)
    const after = await ps1Calls(tb)
    assert.deepEqual([(await tb.read()).revision, await storedProject(tb, id)], [revision, storedBefore], 'refused start writes nothing')
    assert.deepEqual([after.reserve.length, after.ensure.length], [before.reserve.length, before.ensure.length], 'refused start reserves/ensures nothing')
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-LEGACY-ST-01', 'legacy tool start', 'a seeded legacy non-default Project reads icon folder and null session/status without a migration write; start without a complete brief or with an invalid icon refuses atomically and never mints; start with a complete brief migrates the same record with a generated hr_ requestId and reserved session id, stores the brief, and creates no second Project or session', async (tb) => {
  const legacyId = 'p_fbtest_ps1_legacy_tool'
  const legacyName = FIXTURE.name('ps1 legacy tool')
  await tb.call('boardSeedProject', { project: { id: legacyId, name: legacyName, parent_project_id: null } })
  const entry = await entryOf(tb, legacyId)
  assert.ok(entry, 'legacy entry exists')
  assert.deepEqual(sortedKeys(entry), [...PROJECT.entryKeys].sort())
  assert.deepEqual([entry.icon, entry.projectSessionId, entry.projectSessionStatus, entry.archived, entry.running], ['folder', null, null, false, false], json(entry))
  const revision = (await tb.read()).revision
  const storedLegacy = await storedProject(tb, legacyId)
  const before = await ps1Calls(tb)
  await tb.board()
  assert.deepEqual([(await tb.read()).revision, await storedProject(tb, legacyId)], [revision, storedLegacy], 'view read writes no migration fields')
  const withoutBrief = await tb.project({ action: PROJECT.action.start, id: legacyId })
  refusedWith(withoutBrief, CODE.invalidInput)
  assert.ok([field.goal, field.criteria, field.background].includes(withoutBrief.field), 'start without a brief names a required brief field: ' + json(withoutBrief))
  refusedWith(await tb.project({ action: PROJECT.action.start, id: legacyId, goal: BRIEF.goal, criteria: BRIEF.criteria }), CODE.invalidInput, field.background)
  refusedWith(await tb.project({ action: PROJECT.action.start, id: legacyId, ...BRIEF, icon: 'nope' }), CODE.invalidInput, field.icon)
  const afterRefusals = await ps1Calls(tb)
  assert.deepEqual([afterRefusals.reserve.length, afterRefusals.ensure.length], [before.reserve.length, before.ensure.length], 'refused legacy start mints nothing')
  assert.deepEqual(await storedProject(tb, legacyId), storedLegacy, 'invalid legacy brief/icon writes nothing')
  const projectsBefore = (await storedProjects(tb)).length
  const made = await tb.project({ action: PROJECT.action.start, id: legacyId, ...BRIEF, icon: 'book' })
  assert.equal(made?.ok, true, 'legacy start migrates: ' + json(made))
  const p = made.project
  assert.equal(p.id, legacyId)
  assert.equal(p.icon, 'book')
  assert.equal(p.projectSessionStatus, PROJECT.status.active)
  assert.ok(p.projectSessionId.startsWith(PROJECT.sessionPrefix))
  assert.deepEqual(made.session, { sessionId: p.projectSessionId, status: PROJECT.status.active })
  assert.deepEqual(made.handoff, { ok: true, sessionId: p.projectSessionId })
  const stored = await storedProject(tb, legacyId)
  const requestId = stored.projectHandoff.requestId
  assert.ok(requestId.startsWith('fbtest-tb-call-'), 'legacy start passes the host call requestId: ' + requestId)
  assert.equal(stored.projectSessionId, p.projectSessionId)
  assert.equal(p.projectSessionId, reservedProjectSessionId(requestId, 0))
  assert.deepEqual(stored.projectHandoff, { requestId, state: PROJECT.handoff.queued })
  assert.deepEqual([stored.brief.goal, stored.brief.criteria, stored.brief.background, stored.brief.messageId], [BRIEF.goal, BRIEF.criteria, BRIEF.background, PROJECT.briefPrefix + legacyId])
  assert.equal((await storedProjects(tb)).length, projectsBefore, 'no second Project')
  const calls = await ps1Calls(tb)
  const reserves = calls.reserve.slice(before.reserve.length)
  const ensures = calls.ensure.slice(before.ensure.length)
  assert.equal(reserves.length, 1)
  assert.deepEqual(reserves[0].request, { requestId, position: 0 })
  assert.equal(ensures.length, 1)
  assert.deepEqual(sortedKeys(ensures[0].request), ['brief', 'position', 'projectId', 'requestId', 'sessionId'])
  assert.deepEqual([ensures[0].request.projectId, ensures[0].request.sessionId, ensures[0].request.requestId, ensures[0].request.position], [legacyId, p.projectSessionId, requestId, 0])
  const text = briefText(ensures[0].request.brief)
  for (const key of ['goal', 'criteria', 'background']) assert.ok(text.includes(BRIEF[key]), 'legacy ensure brief carries ' + key)
})

row(world, 'PS1-DEFAULT-01', 'Default sessionless', 'the Default Project entry has icon folder and null session/status, archived/running false; start on Default refuses default-project and reserves nothing', async (tb) => {
  const entry = await entryOf(tb, PROJECT.defaultId)
  assert.ok(entry)
  assert.deepEqual(sortedKeys(entry), [...PROJECT.entryKeys].sort())
  assert.deepEqual([entry.id, entry.name, entry.parent_project_id, entry.project_path, entry.icon, entry.projectSessionId, entry.projectSessionStatus, entry.archived, entry.running], [PROJECT.defaultId, PROJECT.defaultName, null, PROJECT.defaultName, 'folder', null, null, false, false], json(entry))
  const stored = await storedProject(tb, PROJECT.defaultId)
  assert.equal(stored.projectSessionId ?? null, null, 'Default stores no session id')
  const before = await ps1Calls(tb)
  refusedWith(await tb.project({ action: PROJECT.action.start, id: PROJECT.defaultId }), PROJECT.code.isDefault)
  const after = await ps1Calls(tb)
  assert.deepEqual([after.reserve.length, after.ensure.length], [before.reserve.length, before.ensure.length])
})
