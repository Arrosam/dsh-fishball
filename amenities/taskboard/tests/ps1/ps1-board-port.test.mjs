// PS1 board-port and project-service contract rows (design docs/design/project-session §2, §8; core contracts
// FishballProjectSessionPort / FishballProjectSessions). Service-level over the real store/service with the
// projectSessions boundary double: handoff state, bind/admit transitions, p_default dynamic main lookup,
// brief/ownerWords storage, ensure failure transitions and start retries. Written from requirements only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { PROJECT } from '../system/constants.mjs'
import { PS1_BRIEF, PS1_DEFAULTS, PS1_MAIN, assertOwnerBlocksInOrder, clone, domainWithProjects, json, openPs1, refused, reservedProjectSessionId, textOf } from './world.mjs'

const WAIT = Object.freeze({ untilMs: 5_000, pollMs: 10 })
let counter = 0
const nameOf = (label) => 'fbtest ps1 ' + label + ' ' + (++counter)
const createArgs = (name, extra = {}) => ({ action: 'create', name, ...PS1_BRIEF, ...extra })
function assertSettled(answer, settled, label) {
  assert.equal(answer?.ok, true, label + ': ' + json(answer))
  assert.equal(answer.settled, settled, label + ': ' + json(answer))
}
async function waitFor(fn, label) {
  let value
  const ok = await until(async () => { value = await fn(); return Boolean(value) }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, label)
  return value
}

test('PS1-PORT-EP-01 board port reads: unknown null; p_default dynamic main session id; committed Project handoff/standing/binding lookups and immutable brief/ownerWords', async (t) => {
  const w = await openPs1(t)
  const port = w.port()
  assert.equal(port.projectHandoffState('p_fbtest_missing'), null, 'unknown project handoff state')
  assert.equal(port.projectStanding('p_fbtest_missing'), null, 'unknown project standing')
  assert.equal(port.projectSessionIdFor('p_fbtest_missing'), null, 'unknown project session id')
  assert.equal(port.projectIdForSession('session-fishball-project-missing'), null, 'unknown reverse lookup')
  const def = port.projectHandoffState('p_default')
  assert.deepEqual([def?.projectId, def?.sessionId, def?.status, def?.handoff, def?.bound, def?.messageId, def?.brief], ['p_default', null, null, null, false, '', undefined], 'p_default handoff state: ' + json(def))
  assert.equal(port.projectSessionIdFor('p_default'), PS1_MAIN, 'p_default resolves main at call time')
  assert.equal(port.projectIdForSession(PS1_MAIN), null, 'main session never maps to p_default')
  assert.deepEqual(port.projectStanding('p_default'), { projectId: 'p_default', projectSessionId: PS1_MAIN, status: 'active', handoff: null })
  const nextMain = 'session-fbtest-ps1-main-after-clear'
  w.core.setMain(nextMain)
  assert.equal(port.projectSessionIdFor('p_default'), nextMain, 'p_default follows the current main id without storing it')
  assert.equal(port.projectStanding('p_default').projectSessionId, nextMain)
  assert.equal(port.projectIdForSession(nextMain), null, 'the new main id is never reversed to p_default')
  assert.equal(w.stored('p_default')?.projectSessionId ?? null, null, 'p_default stores no session id')

  const requestId = 'fbtest-ps1-request-committed'
  const name = nameOf('committed')
  const ownerWords = [{ type: 'text', text: 'fbtest owner words one' }, { type: 'image', text: 'fbtest owner image two', mediaType: 'image/png' }]
  const attachments = [{ kind: 'file', id: 'fbtest-att-1', name: 'notes.txt' }]
  const options = { requestId, ownerWords, attachments }
  const out = await w.project(createArgs(name, { icon: 'rocket' }), options)
  assert.equal(out?.ok, true, 'create succeeds: ' + json(out))
  assert.equal(typeof out.revision, 'number', 'revision')
  const p = out.project
  assert.deepEqual(Object.keys(p).sort(), [...PROJECT.entryKeys].sort(), 'view entry keys: ' + json(p))
  const reserved = reservedProjectSessionId(requestId, 0)
  assert.ok(reserved.startsWith(PS1_DEFAULTS.sessionPrefix))
  assert.deepEqual([p.id, p.name, p.parent_project_id, p.project_path, p.icon, p.projectSessionId, p.projectSessionStatus, p.archived, p.running], [p.id, name, null, name, 'rocket', reserved, 'active', false, false], json(p))
  assert.deepEqual(out.session, { sessionId: reserved, status: 'active' })
  assert.deepEqual(out.handoff, { ok: true, sessionId: reserved })
  const stored = w.stored(p.id)
  assert.equal(stored.icon, 'rocket')
  assert.equal(stored.projectSessionId, reserved)
  assert.equal(stored.projectSessionStatus, 'active')
  assert.deepEqual(stored.projectHandoff, { requestId, state: 'queued' }, 'single handoff record: ' + json(stored.projectHandoff))
  assert.equal(stored.brief.goal, PS1_BRIEF.goal, 'exact goal stored')
  assert.equal(stored.brief.criteria, PS1_BRIEF.criteria, 'exact criteria stored')
  assert.equal(stored.brief.background, PS1_BRIEF.background, 'exact background stored')
  assert.equal(stored.brief.messageId, PROJECT.briefPrefix + p.id, 'brief messageId')
  assert.equal(typeof stored.brief.createdAt, 'number', 'brief createdAt')
  assert.deepEqual(stored.brief.ownerWords, ownerWords, 'ownerWords stored')
  assert.deepEqual(stored.brief.attachments, attachments, 'attachments stored')
  const calls = w.calls()
  assert.equal(calls.reserve.length, 1, 'one reserve call')
  assert.deepEqual(calls.reserve[0].request, { requestId, position: 0 })
  assert.equal(calls.reserve[0].argCount, 1, 'reserve takes one request object')
  assert.equal(calls.ensure.length, 1, 'one ensure call')
  const ensureReq = calls.ensure[0].request
  assert.equal(calls.ensure[0].argCount, 1, 'ensure takes one request object')
  assert.deepEqual(Object.keys(ensureReq).sort(), ['brief', 'position', 'projectId', 'requestId', 'sessionId'], 'ensure request keys: ' + json(Object.keys(ensureReq)))
  assert.deepEqual([ensureReq.projectId, ensureReq.sessionId, ensureReq.requestId, ensureReq.position], [p.id, reserved, requestId, 0])
  assert.ok(Array.isArray(ensureReq.brief) && ensureReq.brief.length > 0, 'ensure brief blocks: ' + json(ensureReq.brief))
  const ensureText = textOf(ensureReq.brief)
  for (const field of ['goal', 'criteria', 'background']) assert.ok(ensureText.includes(PS1_BRIEF[field]), 'ensure brief carries ' + field + ': ' + ensureText)
  assertOwnerBlocksInOrder(ensureReq.brief, ownerWords)
  // Cloned storage: mutating the caller's arrays after the call changes neither the stored brief nor ensure request.
  const savedOwnerWords = clone(ownerWords)
  const savedAttachments = clone(attachments)
  options.ownerWords[0].text = 'fbtest mutated after call'
  options.attachments.push({ kind: 'file', id: 'fbtest-att-late' })
  assert.deepEqual(w.stored(p.id).brief.ownerWords, savedOwnerWords, 'stored ownerWords cloned')
  assert.deepEqual(w.stored(p.id).brief.attachments, savedAttachments, 'stored attachments cloned')
  assert.deepEqual(calls.ensure[0].request.brief, ensureReq.brief, 'recorded ensure brief unchanged')

  const hs = port.projectHandoffState(p.id)
  assert.equal(hs.projectId, p.id)
  assert.equal(hs.sessionId, reserved)
  assert.equal(hs.status, 'active')
  assert.deepEqual(hs.handoff, { requestId, state: 'queued' })
  assert.equal(hs.bound, true, 'bound true for a queued handoff')
  assert.equal(hs.messageId, PROJECT.briefPrefix + p.id)
  assert.deepEqual(hs.brief, w.stored(p.id).brief, 'committed handoff state carries the stored brief')
  assert.equal(port.projectSessionIdFor(p.id), reserved)
  assert.equal(port.projectIdForSession(reserved), p.id, 'committed reverse lookup')
  assert.equal(port.projectSessionIdFor('p_default'), nextMain, 'still dynamic after create')
  assert.equal(port.projectIdForSession(nextMain), null)
  const standing = port.projectStanding(p.id)
  assert.equal(standing.projectId, p.id)
  assert.equal(standing.projectSessionId, reserved)
  assert.equal(standing.status, 'active')
  assert.deepEqual(standing.handoff, { requestId, state: 'queued' })
})

test('PS1-PORT-EP-02 legacy and Default views resolve icon folder and null session/status without a migration write', async (t) => {
  const legacy = { id: 'p_fbtest_ps1_legacy', name: 'fbtest PS1 legacy project', parent_project_id: null }
  const w = await openPs1(t, { domain: domainWithProjects([legacy]) })
  const port = w.port()
  const revision = w.store.read().revision
  for (const [id, expectedName] of [[legacy.id, legacy.name], ['p_default', 'Default Project']]) {
    const entry = w.entry(id)
    assert.ok(entry, 'entry exists for ' + id)
    assert.deepEqual(Object.keys(entry).sort(), [...PROJECT.entryKeys].sort(), 'entry keys: ' + json(entry))
    assert.deepEqual([entry.id, entry.name, entry.icon, entry.projectSessionId, entry.projectSessionStatus, entry.archived, entry.running], [id, expectedName, 'folder', null, null, false, false], json(entry))
  }
  const legacyState = port.projectHandoffState(legacy.id)
  assert.deepEqual([legacyState?.projectId, legacyState?.sessionId, legacyState?.status, legacyState?.handoff, legacyState?.messageId, legacyState?.brief], [legacy.id, null, null, null, '', undefined], 'legacy handoff state: ' + json(legacyState))
  assert.notEqual(legacyState?.bound, true, 'legacy handoff state is not bound: ' + json(legacyState))
  assert.equal(port.projectSessionIdFor(legacy.id), null, 'legacy has no session id')
  assert.equal(port.projectStanding(legacy.id)?.projectSessionId ?? null, null, 'legacy standing exposes no session')
  const before = clone(w.store.read())
  w.view(); w.entry(legacy.id); port.projectHandoffState(legacy.id); port.projectStanding(legacy.id); port.projectSessionIdFor(legacy.id)
  await w.recoverProjects()
  assert.deepEqual(clone(w.store.read()), before, 'view/port/recovery reads write nothing (no icon/session/brief migration)')
  assert.equal(w.calls().reserve.length, 0, 'legacy never silently reserves a session')
  assert.equal(w.calls().ensure.length, 0, 'legacy never silently ensures a session')
  assert.equal(w.store.read().revision, revision, 'no revision change on reads')
})

test('PS1-PORT-DT-01 bindProjectSession reserved->bound in one commit, idempotent same pair, refuses foreign/mismatched; projectBriefAdmitted settles exactly once and never downgrades', async (t) => {
  const w = await openPs1(t)
  const port = w.port()
  const requestId = 'fbtest-ps1-request-bind'
  const name = nameOf('bind')
  w.core.ps1.ensure = [{ action: 'wait' }]
  const pending = w.project(createArgs(name), { requestId })
  pending.catch(() => {})
  const p = await waitFor(() => w.storedProjects().find((record) => record.name === name), 'the Project committed before ensure resolved')
  const reserved = reservedProjectSessionId(requestId, 0)
  const revision0 = w.store.read().revision
  assert.equal(p.projectSessionId, reserved)
  assert.equal(p.projectSessionStatus, 'starting')
  assert.equal(p.projectHandoff.state, 'reserved')
  const initial = port.projectHandoffState(p.id)
  assert.deepEqual([initial.sessionId, initial.status, initial.handoff.state, initial.handoff.requestId, initial.bound === true, initial.messageId], [reserved, 'starting', 'reserved', requestId, false, PROJECT.briefPrefix + p.id])
  assert.deepEqual(initial.brief, p.brief)
  refused(await port.bindProjectSession({ projectId: 'p_fbtest_missing', projectSessionId: reserved }), 'project-not-found', 'projectId')
  refused(await port.bindProjectSession({ projectId: 'p_default', projectSessionId: reserved }), 'default-project', 'projectId')
  refused(await port.bindProjectSession({ projectId: p.id, projectSessionId: 'session-fishball-project-foreign' }), 'invalid-input', 'projectSessionId')
  assert.equal(w.store.read().revision, revision0, 'refused binds write nothing')
  assert.equal(w.stored(p.id).projectHandoff.state, 'reserved')

  const bound = await port.bindProjectSession({ projectId: p.id, projectSessionId: reserved })
  assert.equal(bound?.ok, true, 'bind succeeds: ' + json(bound))
  assert.equal(bound.revision, revision0 + 1, 'bind is one board commit')
  const afterBind = w.stored(p.id)
  assert.equal(afterBind.projectHandoff.state, 'bound')
  assert.equal(afterBind.projectSessionStatus, 'starting', 'bind alone does not mark the session active')
  assert.equal(afterBind.projectSessionId, reserved)
  assert.equal(port.projectHandoffState(p.id).handoff.state, 'bound')
  assert.equal(port.projectHandoffState(p.id).bound, true)
  const again = await port.bindProjectSession({ projectId: p.id, projectSessionId: reserved })
  assert.deepEqual([again.ok, again.revision], [true, bound.revision], 'same reserved pair is idempotent')
  assert.equal(w.store.read().revision, bound.revision, 'idempotent bind writes nothing')
  refused(await port.bindProjectSession({ projectId: p.id, projectSessionId: 'session-fishball-project-other' }), 'invalid-input', 'projectSessionId')
  assert.equal(w.store.read().revision, bound.revision)
  assert.deepEqual(w.stored(p.id).projectHandoff, { requestId, state: 'bound' })

  refused(await port.projectBriefAdmitted({ projectId: p.id, sessionId: reserved, messageId: '' }), 'invalid-input', 'messageId')
  refused(await port.projectBriefAdmitted({}), 'invalid-input', 'messageId')
  assert.equal(w.store.read().revision, bound.revision, 'blank admissions write nothing')
  for (const [label, args] of [
    ['wrong message id', { projectId: p.id, sessionId: reserved, messageId: PROJECT.briefPrefix + 'other' }],
    ['wrong session', { projectId: p.id, sessionId: 'session-fishball-project-other', messageId: PROJECT.briefPrefix + p.id }],
    ['unknown project', { projectId: 'p_fbtest_missing', sessionId: reserved, messageId: PROJECT.briefPrefix + p.id }],
  ]) {
    const revision = w.store.read().revision
    const answer = await port.projectBriefAdmitted(args)
    assertSettled(answer, false, label)
    assert.equal(w.store.read().revision, revision, label + ': no write')
    assert.equal(w.stored(p.id).projectHandoff.state, 'bound', label + ': remains bound')
  }

  const settled = await port.projectBriefAdmitted({ projectId: p.id, sessionId: reserved, messageId: PROJECT.briefPrefix + p.id })
  assertSettled(settled, true, 'matching admission settles once')
  const afterAdmit = w.stored(p.id)
  assert.equal(w.store.read().revision, bound.revision + 1, 'admission is one board commit')
  assert.equal(afterAdmit.projectHandoff.state, 'admitted')
  assert.equal(afterAdmit.projectSessionStatus, 'active')
  assert.equal(afterAdmit.projectSessionId, reserved)
  const repeat = await port.projectBriefAdmitted({ projectId: p.id, sessionId: reserved, messageId: PROJECT.briefPrefix + p.id })
  assertSettled(repeat, false, 'repeat admission is a settled no-op')
  assert.equal(w.store.read().revision, bound.revision + 1, 'repeat writes nothing')

  // Release the held ensure: it answers queued, but the already admitted record must not be downgraded.
  w.release()
  const out = await pending
  assert.equal(out?.ok, true, 'create resolves after release: ' + json(out))
  assert.deepEqual(out.session, { sessionId: reserved, status: 'active' })
  assert.deepEqual(out.handoff, { ok: true, sessionId: reserved })
  const finalStored = w.stored(p.id)
  assert.equal(finalStored.projectHandoff.state, 'admitted', 'queued success never downgrades admitted')
  assert.equal(finalStored.projectSessionStatus, 'active')
  assert.equal(Object.hasOwn(finalStored.projectHandoff, 'lastError'), false, 'success clears lastError')
})

test('PS1-PORT-DT-02 bind refuses a legacy Project with no handoff/brief as project-session-unavailable', async (t) => {
  const legacy = { id: 'p_fbtest_ps1_bind_legacy', name: 'fbtest PS1 bind legacy', parent_project_id: null }
  const w = await openPs1(t, { domain: domainWithProjects([legacy]) })
  const before = clone(w.store.read())
  refused(await w.port().bindProjectSession({ projectId: legacy.id, projectSessionId: reservedProjectSessionId('fbtest-legacy-request', 0) }), 'project-session-unavailable', 'projectId')
  assert.deepEqual(clone(w.store.read()), before, 'refused bind writes nothing')
})

test('PS1-PORT-ST-01 create/start handoff state transitions: ensure failure before/after bind, immutable brief on retry, no second id, start refusals', async (t) => {
  const w = await openPs1(t)
  const port = w.port()
  const requestId = 'fbtest-ps1-request-start'
  w.core.ps1.ensure = [{ action: 'reject', code: 'fbtest-ensure-refused' }]
  const name = nameOf('start')
  const created = await w.project(createArgs(name), { requestId })
  const reserved = reservedProjectSessionId(requestId, 0)
  assert.equal(created?.ok, true, 'ensure failure still answers top-level ok:true: ' + json(created))
  assert.equal(typeof created.revision, 'number')
  assert.deepEqual([created.project.id, created.project.name, created.project.icon, created.project.projectSessionId, created.project.projectSessionStatus, created.project.archived, created.project.running], [created.project.id, name, 'folder', reserved, 'start-failed', false, false])
  assert.deepEqual(created.session, { sessionId: reserved, status: 'start-failed' })
  assert.deepEqual(created.handoff, { ok: false, code: 'fbtest-ensure-refused' })
  const failed = w.stored(created.project.id)
  assert.equal(failed.projectSessionId, reserved)
  assert.equal(failed.projectSessionStatus, 'start-failed')
  assert.deepEqual(failed.projectHandoff, { requestId, state: 'failed', lastError: 'fbtest-ensure-refused' })
  assert.equal(failed.icon, 'folder')
  assert.equal(failed.brief.goal, PS1_BRIEF.goal)
  assert.equal(w.storedProjects().length, 2, 'one Default + one Project, no duplicate')
  assert.equal(w.calls().reserve.length, 1)
  assert.equal(w.calls().ensure.length, 1)
  const failedState = port.projectHandoffState(created.project.id)
  assert.deepEqual([failedState.status, failedState.handoff.state, failedState.handoff.lastError, failedState.bound === true], ['start-failed', 'failed', 'fbtest-ensure-refused', false])

  // start refusals: Default, unknown, brief fields on an existing session/brief/handoff Project, bad icon
  refused(await w.start({ id: 'p_default' }), 'default-project')
  refused(await w.start({ id: 'p_fbtest_missing' }), 'project-not-found', 'id')
  const beforeRetry = clone(w.store.read())
  for (const field of ['goal', 'criteria', 'background']) {
    refused(await w.start({ id: created.project.id, [field]: 'fbtest changed ' + field }), 'invalid-input', field)
  }
  refused(await w.start({ id: created.project.id, icon: 'not-an-icon' }), 'invalid-input', 'icon')
  assert.deepEqual(clone(w.store.read()), beforeRetry, 'refused start writes nothing')
  assert.equal(w.calls().reserve.length, 1, 'refused start reserves nothing')
  assert.equal(w.calls().ensure.length, 1, 'refused start calls no ensure')

  // successful retry with the same reserved id/request/brief, applying a valid icon
  const retried = await w.start({ id: created.project.id, icon: 'flask' })
  assert.equal(retried?.ok, true, 'start retry succeeds: ' + json(retried))
  assert.equal(retried.project.icon, 'flask')
  assert.equal(retried.project.projectSessionId, reserved)
  assert.equal(retried.project.projectSessionStatus, 'active')
  assert.deepEqual(retried.session, { sessionId: reserved, status: 'active' })
  assert.deepEqual(retried.handoff, { ok: true, sessionId: reserved })
  const active = w.stored(created.project.id)
  assert.equal(active.icon, 'flask')
  assert.equal(active.projectSessionId, reserved)
  assert.equal(active.projectSessionStatus, 'active')
  assert.deepEqual(active.projectHandoff, { requestId, state: 'queued' }, 'success clears lastError')
  assert.deepEqual(active.brief, failed.brief, 'brief immutable across retry')
  assert.equal(w.storedProjects().length, 2, 'retry creates no second Project')
  assert.equal(w.calls().reserve.length, 1, 'retry reserves no second session id')
  assert.equal(w.calls().ensure.length, 2, 'one retry ensure')
  assert.deepEqual(w.calls().ensure[1].request, w.calls().ensure[0].request, 'retry ensure uses the same stored projectId/sessionId/requestId/position/brief')

  // failure after bind preserves bound state (never failed) and records lastError; retry clears it
  const requestB = 'fbtest-ps1-request-after-bind'
  w.core.ps1.ensure = [{ action: 'reject', afterBind: true, code: 'fbtest-after-bind' }]
  const createdB = await w.project(createArgs(nameOf('after bind')), { requestId: requestB })
  const reservedB = reservedProjectSessionId(requestB, 0)
  assert.equal(createdB?.ok, true, 'top-level ok after post-bind failure: ' + json(createdB))
  assert.equal(createdB.project.projectSessionStatus, 'start-failed')
  assert.deepEqual(createdB.session, { sessionId: reservedB, status: 'start-failed' })
  assert.deepEqual(createdB.handoff, { ok: false, code: 'fbtest-after-bind' })
  const boundFail = w.stored(createdB.project.id)
  assert.equal(boundFail.projectSessionId, reservedB)
  assert.equal(boundFail.projectSessionStatus, 'start-failed')
  assert.deepEqual(boundFail.projectHandoff, { requestId: requestB, state: 'bound', lastError: 'fbtest-after-bind' }, 'post-bind failure preserves bound')
  assert.equal(port.projectHandoffState(createdB.project.id).bound, true)
  await port.bindProjectSession({ projectId: createdB.project.id, projectSessionId: reservedB }).then((answer) => assert.equal(answer?.ok, true, 'binding remains idempotent: ' + json(answer)))
  w.core.ps1.ensure = [{ action: 'reject', afterBind: true, code: 'fbtest-after-bind-again' }]
  const failedAgain = await w.start({ id: createdB.project.id })
  assert.equal(failedAgain?.ok, true, 'rejected start still answers the refusal handoff: ' + json(failedAgain))
  assert.deepEqual(failedAgain.handoff, { ok: false, code: 'fbtest-after-bind-again' })
  assert.deepEqual(w.stored(createdB.project.id).projectHandoff, { requestId: requestB, state: 'bound', lastError: 'fbtest-after-bind-again' }, 'bound state preserved on repeated failure')
  assert.equal(w.stored(createdB.project.id).projectSessionId, reservedB)
  const retriedB = await w.start({ id: createdB.project.id })
  assert.equal(retriedB?.ok, true, 'start after bound failure succeeds: ' + json(retriedB))
  assert.equal(retriedB.project.projectSessionStatus, 'active')
  assert.deepEqual(w.stored(createdB.project.id).projectHandoff, { requestId: requestB, state: 'queued' }, 'success clears lastError and keeps bound->queued')
  assert.equal(w.calls().reserve.length, 2, 'one reserve per Project total')

  // failure on an active+queued Project preserves queued (never failed) and marks start-failed; admitted is never downgraded
  const queued = await w.project(createArgs(nameOf('queued')), { requestId: 'fbtest-ps1-request-queued' })
  assert.equal(queued.project.projectSessionStatus, 'active')
  w.core.ps1.ensure = [{ action: 'reject', afterBind: true, code: 'fbtest-queued-fail' }]
  const queuedFail = await w.start({ id: queued.project.id })
  assert.equal(queuedFail?.ok, true)
  assert.deepEqual(queuedFail.handoff, { ok: false, code: 'fbtest-queued-fail' })
  const storedQueuedFail = w.stored(queued.project.id)
  assert.equal(storedQueuedFail.projectSessionStatus, 'start-failed')
  assert.deepEqual(storedQueuedFail.projectHandoff, { requestId: 'fbtest-ps1-request-queued', state: 'queued', lastError: 'fbtest-queued-fail' })
  const queuedRetry = await w.start({ id: queued.project.id })
  assert.equal(queuedRetry.project.projectSessionStatus, 'active')
  assert.deepEqual(w.stored(queued.project.id).projectHandoff, { requestId: 'fbtest-ps1-request-queued', state: 'queued' })

  const requestC = 'fbtest-ps1-request-admitted'
  w.core.ps1.ensure = [{ admitted: true, briefAdmitted: true }]
  const admitted = await w.project(createArgs(nameOf('admitted')), { requestId: requestC })
  assert.equal(admitted?.ok, true)
  assert.deepEqual(admitted.handoff, { ok: true, sessionId: reservedProjectSessionId(requestC, 0) })
  assert.deepEqual(w.stored(admitted.project.id).projectHandoff, { requestId: requestC, state: 'admitted' }, 'admitted create settles admitted')
  const ensureCallsBefore = w.calls().ensure.length
  const reserveCallsBefore = w.calls().reserve.length
  const originalAdmittedEnsure = w.calls().ensure.find((call) => call.request.projectId === admitted.project.id).request
  const startAgain = await w.start({ id: admitted.project.id })
  assert.equal(startAgain?.ok, true, 'start on an admitted Project is idempotent: ' + json(startAgain))
  assert.equal(w.stored(admitted.project.id).projectHandoff.state, 'admitted', 'queued answer never downgrades admitted')
  assert.equal(w.stored(admitted.project.id).projectSessionStatus, 'active')
  assert.equal(w.stored(admitted.project.id).projectSessionId, reservedProjectSessionId(requestC, 0), 'same reserved session id')
  assert.equal(w.calls().reserve.length, reserveCallsBefore, 'idempotent start reserves no second session id')
  const repeatedEnsures = w.calls().ensure.slice(ensureCallsBefore)
  assert.ok(repeatedEnsures.length <= 1, 'settled start repeats at most one idempotent ensure: ' + repeatedEnsures.length)
  for (const call of repeatedEnsures) assert.deepEqual(call.request, originalAdmittedEnsure, 'any repeated ensure uses the stored projectId/sessionId/requestId/position/brief')
})