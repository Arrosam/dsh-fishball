// PS1 legacy Project migration, restart Project recovery, and deletion/recovery rows (design §2.1, §2.2, §6.2, §6.3).
// Service-level over the real store/service with the projectSessions boundary double: legacy records never mint
// silently, start migrates atomically, recoverProjects/recoverDeletion re-run ensure/archive idempotently, and
// deletion claim failure releases without mutating tasks/sessions or minting a receipt.
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { PROJECT } from '../system/constants.mjs'
import { PS1_BRIEF, assertOwnerBlocksInOrder, clone, domainWithProjects, json, memoryDomain, openPs1, ps1FakeCore, refused, reservedProjectSessionId, textOf } from './world.mjs'

const WAIT = Object.freeze({ untilMs: 5_000, pollMs: 10 })
let counter = 0
const nameOf = (label) => 'fbtest ps1 ' + label + ' ' + (++counter)
const createArgs = (name, extra = {}) => ({ action: 'create', name, ...PS1_BRIEF, ...extra })
async function waitFor(fn, label) {
  let value
  const ok = await until(async () => { value = await fn(); return Boolean(value) }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, label)
  return value
}
const withoutLastError = (handoff) => { const copy = { ...handoff }; delete copy.lastError; return copy }
/** service.deleteProject throws its typed refusal (error.code); normalise to the refusal value for assertions. */
async function deleteAnswer(w, args) {
  try {
    const value = await w.service.deleteProject(args)
    return value?.ok === false ? value : value
  } catch (error) {
    return { ok: false, code: error?.code ?? error?.message ?? String(error) }
  }
}

test('PS1-LEGACY-ST-01 start on a legacy non-default Project requires a complete brief + optional icon, migrates the same record atomically and never silently mints', async (t) => {
  const legacy = { id: 'p_fbtest_ps1_legacy_migrate', name: 'fbtest PS1 legacy migrate', parent_project_id: null }
  const w = await openPs1(t, { domain: domainWithProjects([legacy]) })
  const revision0 = w.store.read().revision
  const before = clone(w.store.read())
  const missing = [
    ['goal missing', { criteria: PS1_BRIEF.criteria, background: PS1_BRIEF.background }, 'goal'],
    ['goal blank', { goal: '   ', criteria: PS1_BRIEF.criteria, background: PS1_BRIEF.background }, 'goal'],
    ['criteria missing', { goal: PS1_BRIEF.goal, background: PS1_BRIEF.background }, 'criteria'],
    ['criteria empty', { goal: PS1_BRIEF.goal, criteria: '', background: PS1_BRIEF.background }, 'criteria'],
    ['background missing', { goal: PS1_BRIEF.goal, criteria: PS1_BRIEF.criteria }, 'background'],
    ['background blank', { goal: PS1_BRIEF.goal, criteria: PS1_BRIEF.criteria, background: ' \t\n ' }, 'background'],
    ['all missing', {}, undefined],
  ]
  for (const [label, brief, field] of missing) {
    refused(await w.start({ id: legacy.id, ...brief }), 'invalid-input', field)
    assert.deepEqual(clone(w.store.read()), before, label + ': invalid brief writes nothing')
    assert.equal(w.store.read().revision, revision0, label + ': no revision')
  }
  refused(await w.start({ id: legacy.id, ...PS1_BRIEF, icon: 'unknown-icon' }), 'invalid-input', 'icon')
  assert.deepEqual(clone(w.store.read()), before, 'invalid icon writes nothing')
  assert.equal(w.calls().reserve.length, 0, 'no reserve before a valid migration')
  assert.equal(w.calls().ensure.length, 0, 'no ensure before a valid migration')

  const requestId = 'fbtest-ps1-request-legacy'
  const ownerWords = [{ type: 'text', text: 'fbtest legacy owner words' }]
  const out = await w.start({ id: legacy.id, ...PS1_BRIEF, icon: 'book' }, { requestId, ownerWords })
  assert.equal(out?.ok, true, 'legacy migration succeeds: ' + json(out))
  const reserved = reservedProjectSessionId(requestId, 0)
  assert.deepEqual([out.project.id, out.project.icon, out.project.projectSessionId, out.project.projectSessionStatus, out.project.archived, out.project.running], [legacy.id, 'book', reserved, 'active', false, false])
  assert.deepEqual(out.session, { sessionId: reserved, status: 'active' })
  assert.deepEqual(out.handoff, { ok: true, sessionId: reserved })
  const stored = w.stored(legacy.id)
  assert.equal(stored.id, legacy.id, 'same record migrated')
  assert.equal(stored.name, legacy.name)
  assert.equal(stored.icon, 'book')
  assert.equal(stored.projectSessionId, reserved)
  assert.equal(stored.projectSessionStatus, 'active')
  assert.deepEqual(stored.projectHandoff, { requestId, state: 'queued' })
  assert.equal(stored.brief.goal, PS1_BRIEF.goal)
  assert.equal(stored.brief.criteria, PS1_BRIEF.criteria)
  assert.equal(stored.brief.background, PS1_BRIEF.background)
  assert.equal(stored.brief.messageId, PROJECT.briefPrefix + legacy.id)
  assert.deepEqual(stored.brief.ownerWords, ownerWords)
  assert.equal(w.storedProjects().length, 2, 'no second Project created')
  assert.equal(w.calls().reserve.length, 1)
  assert.deepEqual(w.calls().reserve[0].request, { requestId, position: 0 })
  assert.equal(w.calls().ensure.length, 1)
  const ensureReq = w.calls().ensure[0].request
  assert.deepEqual([ensureReq.projectId, ensureReq.sessionId, ensureReq.requestId, ensureReq.position], [legacy.id, reserved, requestId, 0])
  const ensureText = textOf(ensureReq.brief)
  for (const field of ['goal', 'criteria', 'background']) assert.ok(ensureText.includes(PS1_BRIEF[field]), 'legacy ensure brief carries ' + field + ': ' + ensureText)
  assertOwnerBlocksInOrder(ensureReq.brief, ownerWords)
  // After migration the Project has an existing session/brief/handoff: start refuses brief arguments.
  refused(await w.start({ id: legacy.id, goal: 'fbtest changed goal' }), 'invalid-input', 'goal')
  assert.deepEqual(w.stored(legacy.id), stored, 'refused start on migrated Project writes nothing')
})

test('PS1-LEGACY-ST-02 a legacy start whose ensure fails keeps the same record with reserved id/start-failed/brief, answers top-level ok:true, and retries the same id/request without a second reserve', async (t) => {
  const legacy = { id: 'p_fbtest_ps1_legacy_fail', name: 'fbtest PS1 legacy fail', parent_project_id: null }
  const w = await openPs1(t, { domain: domainWithProjects([legacy]) })
  const requestId = 'fbtest-ps1-request-legacy-fail'
  w.core.ps1.ensure = [{ action: 'reject', code: 'fbtest-legacy-ensure-refused' }]
  const out = await w.start({ id: legacy.id, ...PS1_BRIEF }, { requestId })
  const reserved = reservedProjectSessionId(requestId, 0)
  assert.equal(out?.ok, true, 'ensure failure still answers ok:true: ' + json(out))
  assert.equal(out.project.projectSessionId, reserved)
  assert.equal(out.project.projectSessionStatus, 'start-failed')
  assert.deepEqual(out.session, { sessionId: reserved, status: 'start-failed' })
  assert.deepEqual(out.handoff, { ok: false, code: 'fbtest-legacy-ensure-refused' })
  const failed = w.stored(legacy.id)
  assert.equal(failed.id, legacy.id)
  assert.equal(failed.projectSessionId, reserved)
  assert.equal(failed.projectSessionStatus, 'start-failed')
  assert.deepEqual(failed.projectHandoff, { requestId, state: 'failed', lastError: 'fbtest-legacy-ensure-refused' })
  assert.equal(failed.brief.goal, PS1_BRIEF.goal)
  assert.equal(w.storedProjects().length, 2, 'still no duplicate Project')
  assert.equal(w.calls().reserve.length, 1)
  const briefBefore = clone(failed.brief)
  const retried = await w.start({ id: legacy.id })
  assert.equal(retried?.ok, true, 'retry without brief succeeds on the migrated record: ' + json(retried))
  assert.equal(retried.project.projectSessionId, reserved)
  assert.equal(retried.project.projectSessionStatus, 'active')
  assert.deepEqual(retried.handoff, { ok: true, sessionId: reserved })
  const active = w.stored(legacy.id)
  assert.deepEqual(active.projectHandoff, { requestId, state: 'queued' })
  assert.equal(active.projectSessionStatus, 'active')
  assert.deepEqual(active.brief, briefBefore, 'retry does not rewrite the brief')
  assert.equal(w.calls().reserve.length, 1, 'retry reserves no second session id')
  assert.equal(w.calls().ensure.length, 2)
  assert.deepEqual(w.calls().ensure[1].request, w.calls().ensure[0].request, 'retry uses the stored projectId/sessionId/requestId/position/brief')
  assert.equal(w.storedProjects().length, 2)
})

test('PS1-RECOVER-ST-01 recoverProjects re-runs ensure only for unsettled non-default Projects, records failures without blocking, never creates a duplicate Project/session or rewrites the brief, and is idempotent', async (t) => {
  const w = await openPs1(t)
  w.core.ps1.ensure = [{ admitted: true, briefAdmitted: true }]
  const A = await w.project(createArgs(nameOf('rec settled')), { requestId: 'fbtest-ps1-rec-A' })
  assert.equal(w.stored(A.project.id).projectHandoff.state, 'admitted')
  const B = await w.project(createArgs(nameOf('rec queued')), { requestId: 'fbtest-ps1-rec-B' })
  w.core.ps1.ensure = [{ action: 'reject', code: 'fbtest-rec-C-fail' }]
  const C = await w.project(createArgs(nameOf('rec failed')), { requestId: 'fbtest-ps1-rec-C' })
  w.core.ps1.ensure = [{ action: 'reject', afterBind: true, code: 'fbtest-rec-D-fail' }]
  const D = await w.project(createArgs(nameOf('rec bound failed')), { requestId: 'fbtest-ps1-rec-D' })
  const nameE = nameOf('rec starting')
  w.core.ps1.ensure = [{ action: 'wait' }]
  const pendingE = w.project(createArgs(nameE), { requestId: 'fbtest-ps1-rec-E' })
  pendingE.catch(() => {})
  const E = await waitFor(() => w.storedProjects().find((p) => p.name === nameE && w.calls().ensure.some((call) => call.request.projectId === p.id)), 'E committed and held in ensure')
  assert.equal(E.projectSessionStatus, 'starting')
  assert.equal(E.projectHandoff.state, 'reserved')
  const beforeDoc = clone(w.store.read())
  const originalRequest = new Map()
  for (const call of w.calls().ensure) if (!originalRequest.has(call.request.projectId)) originalRequest.set(call.request.projectId, call.request)
  const storedOf = (id) => beforeDoc.projects.find((p) => p.id === id)
  const ids = [A.project.id, B.project.id, C.project.id, D.project.id, E.id]
  const sessionBefore = new Map(ids.map((id) => [id, storedOf(id).projectSessionId]))
  const briefBefore = new Map(ids.map((id) => [id, clone(storedOf(id).brief)]))

  // A real restart: a fresh store/service over the same persisted domain and a fresh core double.
  const coldCore = ps1FakeCore()
  coldCore.ps1.ensure = [(request) => {
    if (request.projectId === B.project.id) return { admitted: true, briefAdmitted: true }
    if (request.projectId === C.project.id) return { action: 'reject', code: 'fbtest-rec-C-again' }
    if (request.projectId === D.project.id) return { admitted: true, briefAdmitted: true }
    if (request.projectId === E.id) return {}
    throw new Error('unexpected recovery ensure for ' + request.projectId)
  }]
  const cold = await openPs1(t, { core: coldCore, domain: w.domain })
  await cold.recoverProjects()
  const callsAfter = cold.calls()
  assert.equal(callsAfter.reserve.length, 0, 'recovery reserves no new Project session id')
  const recoveredCalls = callsAfter.ensure
  assert.deepEqual(recoveredCalls.map((call) => call.request.projectId).sort(), [B.project.id, C.project.id, D.project.id, E.id].sort(), 'only unsettled non-default Projects are retried; settled A and p_default skipped')
  for (const call of recoveredCalls) assert.deepEqual(call.request, originalRequest.get(call.request.projectId), 'recovery reuses the stored projectId/sessionId/requestId/position/brief blocks: ' + call.request.projectId)
  const afterDoc = cold.store.read()
  assert.deepEqual(afterDoc.projects.map((p) => p.id), beforeDoc.projects.map((p) => p.id), 'no duplicate Project')
  assert.equal(afterDoc.projects.length, beforeDoc.projects.length)
  for (const id of ids) {
    const now = cold.stored(id)
    assert.equal(now.projectSessionId, sessionBefore.get(id), 'same session id: ' + id)
    assert.deepEqual(now.brief, briefBefore.get(id), 'brief unchanged: ' + id)
  }
  assert.deepEqual(cold.stored(A.project.id), storedOf(A.project.id), 'settled active+admitted Project untouched')
  const bNow = cold.stored(B.project.id)
  assert.equal(bNow.projectSessionStatus, 'active')
  assert.deepEqual(bNow.projectHandoff, { requestId: 'fbtest-ps1-rec-B', state: 'admitted' }, 'queued -> admitted success clears lastError')
  const cNow = cold.stored(C.project.id)
  assert.equal(cNow.projectSessionStatus, 'start-failed')
  assert.deepEqual(cNow.projectHandoff, { requestId: 'fbtest-ps1-rec-C', state: 'failed', lastError: 'fbtest-rec-C-again' }, 'failure recorded per Project')
  const dNow = cold.stored(D.project.id)
  assert.equal(dNow.projectSessionStatus, 'active')
  assert.deepEqual(dNow.projectHandoff, { requestId: 'fbtest-ps1-rec-D', state: 'admitted' }, 'bound failure recovered to admitted, lastError cleared')
  const eNow = cold.stored(E.id)
  assert.equal(eNow.projectSessionStatus, 'active')
  assert.deepEqual(eNow.projectHandoff, { requestId: 'fbtest-ps1-rec-E', state: 'queued' }, 'starting -> active/queued same reserved id')
  assert.equal(eNow.projectSessionId, sessionBefore.get(E.id))

  // A second recovery retries still-unsettled C and E only; B and D are now active+admitted.
  const ensureSecond = cold.calls().ensure.length
  const reserveSecond = cold.calls().reserve.length
  coldCore.ps1.ensure = [() => ({ admitted: true, briefAdmitted: true })]
  await cold.recoverProjects()
  const secondCalls = cold.calls().ensure.slice(ensureSecond)
  assert.deepEqual(secondCalls.map((call) => call.request.projectId).sort(), [C.project.id, E.id].sort(), 'only still-unsettled Projects retried')
  for (const call of secondCalls) assert.deepEqual(call.request, originalRequest.get(call.request.projectId))
  assert.equal(cold.calls().reserve.length, reserveSecond)
  for (const id of ids) {
    const now = cold.stored(id)
    assert.equal(now.projectSessionStatus, 'active', 'all recovered Projects active: ' + id)
    assert.deepEqual(withoutLastError(now.projectHandoff).state, 'admitted', 'all recovered Projects admitted: ' + id)
    assert.equal(Object.hasOwn(now.projectHandoff, 'lastError'), false, 'lastError cleared: ' + id)
    assert.deepEqual(now.brief, briefBefore.get(id), 'brief still unchanged: ' + id)
  }
  // Fully settled recovery makes no ensure calls at all.
  const ensureThird = cold.calls().ensure.length
  coldCore.ps1.ensure = [() => { throw new Error('fbtest: settled Project was recovered again') }]
  await cold.recoverProjects()
  assert.equal(cold.calls().ensure.length, ensureThird, 'settled Projects are skipped')
  assert.equal(cold.storedProjects().length, beforeDoc.projects.length, 'still no duplicate Project')
})


test('PS1-RECOVER-ST-02 recoverProjects skips a Project under a deletion claim even when its handoff is unsettled', async (t) => {
  const w = await openPs1(t)
  const P = await w.project(createArgs(nameOf('claimed skip')), { requestId: 'fbtest-ps1-claimed-skip' })
  assert.equal(w.stored(P.project.id).projectHandoff.state, 'queued', 'precondition: unsettled queued handoff')
  const preview = await w.service.deleteProject({ id: P.project.id })
  assert.equal(preview?.ok, true, 'precondition: delete preview: ' + json(preview))
  const token = preview.preview?.confirm_token ?? preview.confirm_token
  assert.equal(typeof token, 'string')
  w.core.ps1.archive = [{ action: 'wait' }]
  const deleting = w.service.deleteProject({ id: P.project.id, confirm_token: token })
  deleting.catch(() => {})
  await waitFor(() => w.calls().archive.length === 1, 'precondition: deletion claim reached projectSessions.archive')
  assert.ok(w.store.read().deletion, 'precondition: deletion claim persisted')
  const ensureBefore = w.calls().ensure.length
  const reserveBefore = w.calls().reserve.length
  w.core.ps1.ensure = [() => { throw new Error('fbtest: claimed Project was recovered') }]
  await w.recoverProjects()
  assert.equal(w.calls().ensure.length, ensureBefore, 'recoverProjects skips the claimed Project')
  assert.equal(w.calls().reserve.length, reserveBefore)
  assert.equal(w.stored(P.project.id).projectHandoff.state, 'queued', 'claim release/resume leaves recovery to deletion path')
  w.release()
  const result = await deleting
  assert.equal(result?.ok, true, 'held deletion completes after release: ' + json(result))
  assert.equal(w.stored(P.project.id), null, 'Project removed')
})

test('PS1-RECOVER-DEL-01 recoverDeletion startup hook runs recoverProjects first (skipping the claimed Project) then resumes deletion with the stored snapshot, archives idempotently and never double-applies across restart', async (t) => {
  const domain = memoryDomain()
  const core1 = ps1FakeCore()
  const w1 = await openPs1(t, { core: core1, domain })
  // C: start-failed/failed; P: active queued (will be claimed by deletion); E: starting/reserved held in ensure.
  core1.ps1.ensure = [{ action: 'reject', code: 'fbtest-cold-fail' }]
  const C = await w1.project(createArgs(nameOf('cold C')), { requestId: 'fbtest-ps1-cold-C' })
  core1.ps1.ensure = []
  const P = await w1.project(createArgs(nameOf('cold P')), { requestId: 'fbtest-ps1-cold-P' })
  const nameE = nameOf('cold E')
  core1.ps1.ensure = [{ action: 'wait' }]
  const pendingE = w1.project(createArgs(nameE), { requestId: 'fbtest-ps1-cold-E' })
  pendingE.catch(() => {})
  const E = await waitFor(() => w1.storedProjects().find((p) => p.name === nameE && core1.calls.ensure.some((call) => call.request.projectId === p.id)), 'E committed and held')
  const preview = await w1.service.deleteProject({ id: P.project.id })
  assert.equal(preview?.ok, true, 'precondition: delete preview: ' + json(preview))
  const token = preview.preview?.confirm_token ?? preview.confirm_token
  core1.ps1.archive = [{ action: 'wait' }]
  const deleting = w1.service.deleteProject({ id: P.project.id, confirm_token: token })
  deleting.catch(() => {})
  await waitFor(() => core1.calls.archive.length === 1, 'precondition: deletion claim reached archive')
  const snapshot = clone(w1.store.read())
  assert.ok(snapshot.deletion, 'precondition: claim persisted')
  const snapshotIds = clone(snapshot.deletion.project_session_ids ?? snapshot.deletion.projectSessionIds ?? [w1.stored(P.project.id).projectSessionId])
  const pSession = w1.stored(P.project.id).projectSessionId
  assert.deepEqual(snapshotIds, [pSession], 'claim snapshot stores the bound Project session ids: ' + json(snapshot.deletion))
  const briefsBefore = new Map(snapshot.projects.map((p) => [p.id, clone(p.brief ?? null)]))
  const sessionsBefore = new Map(snapshot.projects.map((p) => [p.id, p.projectSessionId ?? null]))
  const receiptCountBefore = (snapshot.deletions ?? []).length

  const core2 = ps1FakeCore()
  core2.ps1.ensure = [(request) => {
    if (request.projectId === C.project.id || request.projectId === E.id) return { admitted: true, briefAdmitted: true }
    throw new Error('unexpected ensure during startup recovery for ' + request.projectId)
  }]
  const w2 = await openPs1(t, { core: core2, domain })
  const ensure2Before = core2.calls.ensure.length
  const archive2Before = core2.calls.archive.length
  await w2.recoverDeletion()
  const calls2 = core2.calls
  const recoveredEnsures = calls2.ensure.slice(ensure2Before)
  assert.deepEqual(recoveredEnsures.map((call) => call.request.projectId).sort(), [C.project.id, E.id].sort(), 'startup hook recovers unsettled Projects, skipping the claimed P and p_default')
  assert.equal(calls2.reserve.length, 0, 'cold recovery reserves no new session id')
  const archives = calls2.archive.slice(archive2Before)
  assert.equal(archives.length, 1, 'deletion recovery archives the claimed Project once')
  assert.deepEqual(archives[0].request, { projectId: P.project.id, projectSessionIds: [pSession] }, 'archive uses the stored claim snapshot')
  assert.ok(Math.min(...recoveredEnsures.map((call) => call.seq)) < archives[0].seq, 'recoverProjects runs before deletion archive recovery')
  assert.equal(core2.ps1.archived.has(pSession), true, 'Project session archived')
  const after = w2.store.read()
  assert.equal(after.deletion ?? null, null, 'deletion claim finalized')
  assert.equal(after.projects.some((p) => p.id === P.project.id), false, 'removed Project gone')
  assert.deepEqual(after.projects.map((p) => p.id), snapshot.projects.filter((p) => p.id !== P.project.id).map((p) => p.id), 'no duplicate or new Projects')
  for (const id of [C.project.id, E.id]) {
    const now = w2.stored(id)
    assert.equal(now.projectSessionStatus, 'active')
    assert.equal(now.projectSessionId, sessionsBefore.get(id))
    assert.deepEqual(now.brief, briefsBefore.get(id))
  }
  assert.equal(after.deletions.length, receiptCountBefore + 1, 'one receipt recorded')
  assert.ok(after.deletions.some((receipt) => receipt.token === token), 'the receipt names the token')
  // A second startup recovery does nothing more.
  const ensureAfter = core2.calls.ensure.length
  const archiveAfter = core2.calls.archive.length
  const docAfter = clone(w2.store.read())
  await w2.recoverDeletion()
  assert.equal(core2.calls.ensure.length, ensureAfter, 'no ensure on a settled restart')
  assert.equal(core2.calls.archive.length, archiveAfter, 'no second archive on a finalized deletion')
  assert.equal(w2.store.read().deletions.length, after.deletions.length, 'no duplicate receipt')
  assert.deepEqual(w2.store.read().tasks, docAfter.tasks, 'tasks unchanged')
  assert.deepEqual(w2.store.read().bindings, docAfter.bindings, 'bindings unchanged')
})

test('PS1-DELETE-FAIL-01 deletion archive refusal/rejection releases the claim before task/session mutation, writes no receipt, and retrying the same confirm_token works (partial archive idempotent)', async (t) => {
  const w = await openPs1(t)
  const makeProject = async (label) => {
    const out = await w.project(createArgs(nameOf(label)), { requestId: 'fbtest-ps1-del-' + label })
    assert.equal(out?.ok, true, 'precondition: create ' + label + ': ' + json(out))
    return { id: out.project.id, sessionId: out.project.projectSessionId }
  }
  for (const [label, plan, code] of [
    ['refuse', { action: 'refuse', code: 'fbtest-archive-refused' }, 'fbtest-archive-refused'],
    ['reject', { action: 'reject', code: 'fbtest-archive-threw' }, 'fbtest-archive-threw'],
  ]) {
    const p = await makeProject(label)
    const preview = await w.service.deleteProject({ id: p.id })
    assert.equal(preview?.ok, true, label + ': preview: ' + json(preview))
    const token = preview.preview?.confirm_token ?? preview.confirm_token
    assert.equal(preview.preview?.project_sessions ?? preview.project_sessions, 1, label + ': project_sessions count')
    assert.deepEqual(preview.preview?.project_session_ids ?? preview.project_session_ids, [p.sessionId], label + ': project_session_ids')
    const docBefore = clone(w.store.read())
    w.core.ps1.archive = [plan]
    const failed = await deleteAnswer(w, { id: p.id, confirm_token: token })
    assert.equal(failed?.ok, false, label + ': archive failure returns a refusal: ' + json(failed))
    assert.equal(failed.code, code, label + ': refusal code: ' + json(failed))
    const released = w.store.read()
    assert.equal(released.deletion ?? null, null, label + ': claim released')
    assert.equal(released.projects.some((project) => project.id === p.id), true, label + ': Project remains')
    assert.equal(released.deletions.length, docBefore.deletions.length, label + ': no receipt written')
    assert.deepEqual(released.tasks, docBefore.tasks, label + ': tasks not mutated')
    assert.deepEqual(released.bindings, docBefore.bindings, label + ': bindings/sessions not mutated')
    assert.deepEqual(w.stored(p.id), docBefore.projects.find((project) => project.id === p.id), label + ': Project records not mutated')
    // Retry with the same confirm_token succeeds once core archive accepts.
    w.core.ps1.archive = []
    const archiveBefore = w.calls().archive.length
    const retried = await deleteAnswer(w, { id: p.id, confirm_token: token })
    assert.equal(retried?.ok, true, label + ': retry with the same token succeeds: ' + json(retried))
    assert.equal(w.store.read().deletion ?? null, null, label + ': final claim cleared')
    assert.equal(w.stored(p.id), null, label + ': Project removed')
    assert.equal(w.store.read().deletions.length, docBefore.deletions.length + 1, label + ': one receipt')
    const archiveCall = w.calls().archive.slice(archiveBefore).at(-1)
    assert.deepEqual(archiveCall.request, { projectId: p.id, projectSessionIds: [p.sessionId] }, label + ': archive once with snapshot')
    assert.equal(w.core.ps1.archived.has(p.sessionId), true, label + ': session archived')
    assert.deepEqual(Object.keys(retried.deleted ?? {}).sort(), [...PROJECT.deletedKeys].sort(), label + ': receipt shape unchanged: ' + json(retried.deleted))
  }

  // Partial archive: core archives some ids then refuses; retry re-runs archive idempotently and finalizes.
  const p = await makeProject('partial')
  const preview = await w.service.deleteProject({ id: p.id })
  const token = preview.preview?.confirm_token ?? preview.confirm_token
  w.core.ps1.archive = [{ action: 'partial', archiveCount: 1, code: 'fbtest-archive-partial' }]
  const failed = await deleteAnswer(w, { id: p.id, confirm_token: token })
  assert.equal(failed?.ok, false, 'partial archive refusal: ' + json(failed))
  assert.equal(failed.code, 'fbtest-archive-partial')
  assert.equal(w.store.read().deletion ?? null, null, 'claim released after partial archive')
  assert.equal(w.stored(p.id)?.id, p.id, 'Project still present')
  assert.equal(w.core.ps1.archived.has(p.sessionId), true, 'precondition: partial archive applied the first id')
  assert.equal(w.store.read().deletions.length, 2, 'no receipt for the failed confirm')
  const archiveFrom = w.calls().archive.length
  w.core.ps1.archive = []
  const retried = await deleteAnswer(w, { id: p.id, confirm_token: token })
  assert.equal(retried?.ok, true, 'retry after partial archive succeeds: ' + json(retried))
  const archiveCalls = w.calls().archive.slice(archiveFrom)
  assert.equal(archiveCalls.length, 1)
  assert.deepEqual(archiveCalls[0].request, { projectId: p.id, projectSessionIds: [p.sessionId] }, 'retry re-sends the same snapshot idempotently')
  assert.equal(w.stored(p.id), null, 'Project removed after retry')
  assert.equal(w.store.read().deletions.length, 3, 'one receipt after successful retry')
  assert.equal(w.core.ps1.archived.has(p.sessionId), true, 'session remains archived')
})