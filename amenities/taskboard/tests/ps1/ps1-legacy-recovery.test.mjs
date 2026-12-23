// PS1 legacy Project migration, restart Project recovery, and deletion/recovery rows (design §2.1, §2.2, §6.2, §6.3).
// Service-level over the real store/service with the projectSessions boundary double: legacy records never mint
// silently, start migrates atomically, recoverProjects/recoverDeletion continue only interrupted starts (the owner's
// decision of 2026-12-22: a start recorded as failed waits for the owner or the manager), archive idempotently, and
// deletion claim failure releases without mutating tasks/sessions or minting a receipt.
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { PROJECT } from '../system/constants.mjs'
import { PS1_BRIEF, PS1_DEFAULTS, assertOwnerBlocksInOrder, clone, coreAnswer, domainWithProjects, json, memoryDomain, openPs1, ps1FakeCore, refused, reservedProjectSessionId, standingRecord, textOf } from './world.mjs'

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
const STATUS = PS1_DEFAULTS.status
const HANDOFF = PS1_DEFAULTS.handoff
/** Core answers that settle a start: the session is bound and the brief admitted. */
const SETTLES = Object.freeze({ admitted: true, briefAdmitted: true })
/** Cold starts (each with a startup recovery and a target refresh) after which a failed start must still be untouched. */
const COLD_STARTS = 3
const sortedIds = (calls) => calls.map((call) => call.request.projectId).sort()
/** The stored record after its start settled: same id, session, request and brief; active+admitted, no lastError. */
/** A record without the marks that main was told of its failed start (ps1-worker-unstarted-projects and -round6 cover them). */
const untold = ({ startNotice: _notice, startTold: _told, ...record }) => record
const settledRecord = (record) => ({ ...untold(record), projectSessionStatus: STATUS.active, projectHandoff: { requestId: record.projectHandoff.requestId, state: HANDOFF.admitted } })
/** Restart COLD_STARTS times over domain, running both recovery entry points: no core call and no board write. */
async function assertRecoveryIdle(t, domain, label) {
  for (let round = 1; round <= COLD_STARTS; round += 1) {
    const cold = await openPs1(t, { domain })
    const doc = domain.doc()
    const saved = clone(doc)
    await cold.recoverProjects()
    await cold.recoverDeletion()
    const at = label + ', cold start ' + round
    assert.deepEqual(sortedIds(cold.calls().ensure), [], at + ': no ensure call')
    assert.equal(cold.calls().reserve.length, 0, at + ': no reserve call')
    assert.deepEqual(clone(cold.store.read()), saved, at + ': board and revision unchanged')
    assert.equal(domain.doc(), doc, at + ': no board write at all')
  }
}
const deleteAnswer = (w, args) => coreAnswer(() => w.service.deleteProject(args))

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

// The owner's decision of 2026-12-22: recovery continues only a start that was interrupted. A start recorded as failed
// (C before binding, D after binding) is never retried by itself; it waits for Retry start (PS1-RECOVER-RETRY-ST-01).
test('PS1-RECOVER-ST-01 (updated, owner 2026-12-22) recoverProjects re-runs ensure only for interrupted non-default Projects, leaves recorded start failures untouched, never creates a duplicate Project/session or rewrites the brief, and is idempotent', async (t) => {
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
  coldCore.ps1.ensure = [(request) => (request.projectId === B.project.id ? SETTLES : {})]
  const cold = await openPs1(t, { core: coldCore, domain: w.domain })
  await cold.recoverProjects()
  const callsAfter = cold.calls()
  assert.equal(callsAfter.reserve.length, 0, 'recovery reserves no new Project session id')
  const recoveredCalls = callsAfter.ensure
  assert.deepEqual(sortedIds(recoveredCalls), [B.project.id, E.id].sort(), 'only interrupted B and E are recovered; failed C and D, settled A and p_default are skipped')
  for (const call of recoveredCalls) assert.deepEqual(call.request, originalRequest.get(call.request.projectId), 'recovery reuses the stored projectId/sessionId/requestId/position/brief blocks: ' + call.request.projectId)
  const afterDoc = cold.store.read()
  assert.deepEqual(afterDoc.projects.map((p) => p.id), beforeDoc.projects.map((p) => p.id), 'no duplicate Project')
  assert.equal(afterDoc.projects.length, beforeDoc.projects.length)
  for (const id of ids) {
    const now = cold.stored(id)
    assert.equal(now.projectSessionId, sessionBefore.get(id), 'same session id: ' + id)
    assert.deepEqual(now.brief, briefBefore.get(id), 'brief unchanged: ' + id)
  }
  const untouched = [['settled active+admitted A', A.project.id], ['C failed before binding', C.project.id], ['D failed after binding', D.project.id]]
  const assertUntouched = () => { for (const [label, id] of untouched) assert.deepEqual(cold.stored(id), storedOf(id), label + ' untouched') }
  assertUntouched()
  const bNow = cold.stored(B.project.id)
  assert.equal(bNow.projectSessionStatus, 'active')
  assert.deepEqual(bNow.projectHandoff, { requestId: 'fbtest-ps1-rec-B', state: 'admitted' }, 'queued -> admitted success clears lastError')
  const eNow = cold.stored(E.id)
  assert.equal(eNow.projectSessionStatus, 'active')
  assert.deepEqual(eNow.projectHandoff, { requestId: 'fbtest-ps1-rec-E', state: 'queued' }, 'starting -> active/queued same reserved id')
  assert.equal(eNow.projectSessionId, sessionBefore.get(E.id))

  // A second recovery continues only E, still active+queued; B is now active+admitted.
  const ensureSecond = cold.calls().ensure.length
  const reserveSecond = cold.calls().reserve.length
  coldCore.ps1.ensure = [() => SETTLES]
  await cold.recoverProjects()
  const secondCalls = cold.calls().ensure.slice(ensureSecond)
  assert.deepEqual(sortedIds(secondCalls), [E.id], 'only the still-interrupted Project is recovered')
  for (const call of secondCalls) assert.deepEqual(call.request, originalRequest.get(call.request.projectId))
  assert.equal(cold.calls().reserve.length, reserveSecond)
  for (const id of [B.project.id, E.id]) assert.deepEqual(cold.stored(id), settledRecord(storedOf(id)), 'recovered Project settled active+admitted without lastError: ' + id)
  assertUntouched()
  // With only settled and failed Projects left, recovery makes no ensure calls at all.
  const ensureThird = cold.calls().ensure.length
  coldCore.ps1.ensure = [() => { throw new Error('fbtest: settled Project was recovered again') }]
  await cold.recoverProjects()
  assert.equal(cold.calls().ensure.length, ensureThird, 'settled and failed Projects are skipped')
  assert.equal(cold.storedProjects().length, beforeDoc.projects.length, 'still no duplicate Project')
})

/** Decision table: the recorded standing of a Project's start -> whether recovery continues it. */
const standing = (status, state, recovered) => Object.freeze({ id: 'p_fbtest_' + status + '_' + state, status, state, recovered })
const STANDINGS = Object.freeze([
  standing(STATUS.startFailed, HANDOFF.failed, false),
  standing(STATUS.startFailed, HANDOFF.bound, false),
  standing(STATUS.startFailed, HANDOFF.queued, false),
  standing(STATUS.startFailed, HANDOFF.admitted, false),
  standing(STATUS.starting, HANDOFF.reserved, true),
  standing(STATUS.starting, HANDOFF.bound, true),
  standing(STATUS.active, HANDOFF.queued, true),
  standing(STATUS.active, HANDOFF.admitted, false),
])
const LEGACY = Object.freeze({ id: 'p_fbtest_standing_legacy', name: 'fbtest standing legacy', parent_project_id: null })

for (const hook of ['recoverProjects', 'recoverDeletion']) {
  test('PS1-RECOVER-DT-01 ' + hook + ' over every recorded start standing: starting+reserved, starting+bound and active+queued are continued once with the same session id, request id and stored brief; start-failed (failed, bound, queued, admitted), active+admitted, legacy and Default are skipped; later restarts do nothing', async (t) => {
    const domain = domainWithProjects([...STANDINGS.map(standingRecord), LEGACY])
    const core = ps1FakeCore()
    core.ps1.ensure = [() => SETTLES]
    const w = await openPs1(t, { core, domain })
    const before = clone(w.storedProjects())
    const recovered = STANDINGS.filter((row) => row.recovered).map((row) => row.id)
    await w[hook]()
    assert.deepEqual(sortedIds(w.calls().ensure), [...recovered].sort(), 'exactly the interrupted starts are ensured, once each')
    assert.equal(w.calls().reserve.length, 0, 'no second session is reserved')
    for (const { request } of w.calls().ensure) {
      const record = before.find((project) => project.id === request.projectId)
      assert.deepEqual([request.sessionId, request.requestId, request.position], [record.projectSessionId, record.projectHandoff.requestId, 0], record.id + ': same session id and request id')
      for (const field of ['goal', 'criteria', 'background']) assert.ok(textOf(request.brief).includes(record.brief[field]), record.id + ': the stored ' + field)
    }
    assert.deepEqual(clone(w.storedProjects()), before.map((record) => (recovered.includes(record.id) ? settledRecord(record) : record)), 'recovered Projects settle; every other record is unchanged and none is added')
    await assertRecoveryIdle(t, domain, 'after ' + hook)
  })
}

test('PS1-RECOVER-ST-03 a board whose only unsettled starts are recorded failures (before binding; bound, queued or admitted) stays byte-identical over repeated restarts and refreshes: no ensure, no reserve, no write, no revision', async (t) => {
  const failed = STANDINGS.filter((row) => row.status === STATUS.startFailed).map(standingRecord)
  const domain = domainWithProjects(failed)
  await assertRecoveryIdle(t, domain, 'failed starts')
  assert.deepEqual(clone(domain.doc().projects.slice(1)), failed, 'status, handoff with lastError, session id, request id and brief all kept')
})

test('PS1-RECOVER-ST-04 an interrupted start whose recovery fails (before or after binding) is recorded start-failed once with its lastError, does not block the other Projects, and is not retried by the next recovery', async (t) => {
  const FAIL = Object.freeze({ before: 'fbtest-recovery-before-bind', after: 'fbtest-recovery-after-bind' })
  // A start that never bound records failed; one that is or was bound keeps its progress.
  const failing = [
    { from: standing(STATUS.starting, HANDOFF.reserved), code: FAIL.before, state: HANDOFF.failed },
    { from: standing(STATUS.starting, HANDOFF.reserved), code: FAIL.after, state: HANDOFF.bound },
    { from: standing(STATUS.starting, HANDOFF.bound), code: FAIL.after, state: HANDOFF.bound },
    { from: standing(STATUS.active, HANDOFF.queued), code: FAIL.after, state: HANDOFF.queued },
  ].map((row, index) => ({ ...row, record: standingRecord({ ...row.from, id: row.from.id + '_' + index }) }))
  const healthy = standingRecord({ ...standing(STATUS.starting, HANDOFF.reserved), id: 'p_fbtest_healthy_last' })
  const domain = domainWithProjects([...failing.map((row) => row.record), healthy])
  const core = ps1FakeCore()
  core.ps1.ensure = [(request) => {
    const row = failing.find((item) => item.record.id === request.projectId)
    return row ? { action: 'reject', code: row.code, afterBind: row.code === FAIL.after } : SETTLES
  }]
  const w = await openPs1(t, { core, domain })
  await w.recoverProjects()
  assert.deepEqual(sortedIds(w.calls().ensure), [...failing.map((row) => row.record.id), healthy.id].sort(), 'each interrupted start is tried once')
  for (const { record, code, state } of failing) {
    assert.deepEqual(untold(w.stored(record.id)), { ...record, projectSessionStatus: STATUS.startFailed, projectHandoff: { requestId: record.projectHandoff.requestId, state, lastError: code } }, record.id + ': recorded failure')
  }
  assert.deepEqual(w.stored(healthy.id), settledRecord(healthy), 'the last Project still recovers')
  await assertRecoveryIdle(t, domain, 'after a failed recovery')
})

const FAILED_SHAPES = Object.freeze([
  { shape: 'failed before binding', plan: { action: 'reject', code: 'fbtest-retry-before' }, state: HANDOFF.failed },
  { shape: 'failed after binding', plan: { action: 'reject', afterBind: true, code: 'fbtest-retry-after' }, state: HANDOFF.bound },
])
const STARTERS = Object.freeze([
  { by: 'the owner\'s Retry start (startProjectRoute)', start: (w, projectId) => w.startRoute({ projectId }) },
  // The manager's tool call has its own host call id; the stored request id must win.
  { by: 'the manager\'s taskboard_project start', start: (w, id) => w.start({ id }, { requestId: 'fbtest-ps1-later-tool-call' }) },
])
/** An explicit start on a cold board settles the failed Project's own record by one ensure identical to `original`. */
async function assertExplicitStart(cold, start, failed, original) {
  cold.core.ps1.ensure = [() => SETTLES]
  const out = await start(cold, failed.id)
  assert.equal(out?.ok, true, 'start succeeds: ' + json(out))
  assert.deepEqual([out.session, out.handoff], [{ sessionId: failed.projectSessionId, status: STATUS.active }, { ok: true, sessionId: failed.projectSessionId }])
  assert.deepEqual(cold.calls().ensure.map((call) => call.request), [original], 'one ensure, identical to the original request')
  assert.equal(cold.calls().reserve.length, 0, 'no second session is reserved')
  assert.deepEqual(untold(cold.stored(failed.id)), settledRecord(failed), 'the same record settles and lastError is cleared')
  assert.equal(cold.storedProjects().length, 2, 'Default and the one Project')
}
for (const { shape, plan, state } of FAILED_SHAPES) for (const { by, start } of STARTERS) {
  test('PS1-RECOVER-RETRY-ST-01 after a restart left it alone, a Project ' + shape + ' starts by ' + by + ': one ensure with the original session id, request id and brief, then active without lastError', async (t) => {
    const domain = memoryDomain()
    const first = await openPs1(t, { domain })
    first.core.ps1.ensure = [plan]
    const created = await first.project(createArgs(nameOf('retry')), { requestId: 'fbtest-ps1-retry', ownerWords: [{ type: 'text', text: 'fbtest retry owner words' }] })
    const failed = clone(first.stored(created.project.id))
    assert.deepEqual([failed.projectSessionStatus, failed.projectHandoff], [STATUS.startFailed, { requestId: 'fbtest-ps1-retry', state, lastError: plan.code }], 'precondition: the recorded failure')
    const original = first.calls().ensure[0].request

    const cold = await openPs1(t, { domain })
    await cold.recoverDeletion()
    assert.equal(cold.calls().ensure.length, 0, 'the restart does not start it')
    await assertExplicitStart(cold, start, failed, original)
  })
}

// A7 (lead, 2026-12-22): core going away while ensure runs interrupts the start; it is not a failure of the start.
/** How core ends the held ensure: the handoff progress at the cut, and the state recorded when core is still attached. */
const CUTS = Object.freeze([
  { ends: 'rejects before binding', plan: { action: 'reject', code: 'fbtest-cut-before' }, progress: HANDOFF.reserved, recorded: HANDOFF.failed },
  { ends: 'rejects after binding', plan: { action: 'reject', afterBind: true, code: 'fbtest-cut-after' }, progress: HANDOFF.bound, recorded: HANDOFF.bound },
  { ends: 'answers nothing before binding', plan: { bind: false, answer: undefined }, progress: HANDOFF.reserved, recorded: HANDOFF.failed },
  { ends: 'answers another session after binding', plan: { afterBind: true, answer: { sessionId: 'session-fbtest-other', admitted: false, state: 'queued' } }, progress: HANDOFF.bound, recorded: HANDOFF.bound },
])
const CUT_REQUEST = 'fbtest-ps1-cut'
/** Start `begin(w)` with a held ensure and wait until core holds it (bound first when the plan says so). */
async function holdStart(w, plan, begin) {
  w.core.ps1.ensure = [{ ...plan, hold: true }]
  const pending = begin(w)
  await waitFor(() => w.core.held.length === 1, 'core holds the ensure')
  return async () => { w.release(); await Promise.allSettled([pending]) }
}
/** A board whose first Project start is held in ensure. */
async function heldFirstStart(t, { plan, progress }) {
  const w = await openPs1(t, { domain: memoryDomain() })
  const finish = await holdStart(w, plan, () => w.project(createArgs(nameOf('cut')), { requestId: CUT_REQUEST, ownerWords: [{ type: 'text', text: 'fbtest cut owner words' }] }))
  const record = clone(w.storedProjects().at(-1))
  assert.deepEqual([record.projectSessionStatus, record.projectHandoff], [STATUS.starting, { requestId: CUT_REQUEST, state: progress }], 'precondition: the start is in progress')
  return { w, finish, record }
}
/** Core goes away, then the held ensure ends: nothing is written. */
async function cutOff(w, finish) {
  const doc = w.domain.doc()
  const saved = clone(doc)
  w.core.instance = undefined
  await finish()
  assert.deepEqual(clone(w.domain.doc()), saved, 'the record stays as it was: no start-failed, no lastError')
  assert.equal(w.domain.doc(), doc, 'no board write at all')
}
for (const cut of CUTS) {
  test('PS1-RECOVER-CUT-DT-01 a first start whose ensure ' + cut.ends + ' after core went away stays starting+' + cut.progress + ' with no write, and the next restart recovers it with the same session id, request id and brief', async (t) => {
    const { w, finish, record } = await heldFirstStart(t, cut)
    const original = w.calls().ensure[0].request
    await cutOff(w, finish)
    const cold = await openPs1(t, { domain: w.domain })
    cold.core.ps1.ensure = [() => SETTLES]
    await cold.recoverProjects()
    assert.deepEqual(cold.calls().ensure.map((call) => call.request), [original], 'one recovery ensure, identical to the original request')
    assert.equal(cold.calls().reserve.length, 0, 'no second session is reserved')
    assert.deepEqual(cold.stored(record.id), settledRecord(record), 'the same record settles')
  })
  test('PS1-RECOVER-CUT-DT-02 contrast: a first start whose ensure ' + cut.ends + ' while core is still attached is recorded start-failed+' + cut.recorded + ' with its lastError and is not retried by itself', async (t) => {
    const { w, finish, record } = await heldFirstStart(t, cut)
    await finish()
    const { projectHandoff: { lastError, ...handoff }, ...rest } = untold(w.stored(record.id))
    assert.deepEqual({ ...rest, projectHandoff: handoff }, { ...record, projectSessionStatus: STATUS.startFailed, projectHandoff: { requestId: CUT_REQUEST, state: cut.recorded } }, 'recorded as failed')
    if (cut.plan.code) assert.equal(lastError, cut.plan.code, 'lastError is the rejection\'s code')
    else assert.ok(typeof lastError === 'string' && lastError.trim() !== '', 'a malformed answer records a lastError: ' + json(lastError))
    await assertRecoveryIdle(t, w.domain, 'after a recorded failure')
  })
}
// The owner's decision of 2026-12-22: a Retry cut off by a restart leaves the Project start-failed. Recovery does not
// continue it; it needs another Retry start or manager start.
const [FAILED_BEFORE, FAILED_AFTER] = FAILED_SHAPES
const CUT_RETRIES = Object.freeze([
  { ...FAILED_BEFORE, cut: 'before it bound', retry: FAILED_BEFORE.plan, left: { state: HANDOFF.failed, lastError: FAILED_BEFORE.plan.code } },
  { ...FAILED_AFTER, cut: 'while bound', retry: FAILED_AFTER.plan, left: { state: HANDOFF.bound, lastError: FAILED_AFTER.plan.code } },
  // Binding clears the recorded error, so only the status still says that this start failed.
  { ...FAILED_BEFORE, cut: 'after it had bound', retry: FAILED_AFTER.plan, left: { state: HANDOFF.bound } },
])
for (const { shape, plan, state, cut, retry, left } of CUT_RETRIES) for (const { by, start } of STARTERS) {
  const standing = 'start-failed+' + left.state + (left.lastError ? '' : ' without lastError')
  test('PS1-RECOVER-CUT-RETRY-01 a Project ' + shape + ' whose Retry by ' + by + ' is cut off ' + cut + ' stays ' + standing + ', is left alone by later recoveries, and settles on another explicit start with the same session id, request id and brief', async (t) => {
    const w = await openPs1(t, { domain: memoryDomain() })
    w.core.ps1.ensure = [plan]
    const created = await w.project(createArgs(nameOf('cut retry')), { requestId: CUT_REQUEST })
    const failed = clone(w.stored(created.project.id))
    assert.deepEqual(failed.projectHandoff, { requestId: CUT_REQUEST, state, lastError: plan.code }, 'precondition: the recorded failure')
    const original = w.calls().ensure[0].request
    const finish = await holdStart(w, { ...retry, code: 'fbtest-cut-retry' }, () => start(w, failed.id))
    await cutOff(w, finish)
    assert.deepEqual(w.stored(failed.id), { ...failed, projectHandoff: { requestId: CUT_REQUEST, ...left } }, 'the interrupted Retry leaves it start-failed')
    await assertRecoveryIdle(t, w.domain, 'after a cut-off Retry')
    await assertExplicitStart(await openPs1(t, { domain: w.domain }), start, failed, original)
  })
}

/** Every way core can end one ensure (a plan, or core going away while a plan is held). */
const ENDINGS = Object.freeze([
  { ends: 'queued', plan: {} }, { ends: 'admitted', plan: SETTLES },
  ...CUTS.flatMap(({ ends, plan }) => [{ ends, plan }, { ends: ends + ', core gone', plan, gone: true }]),
])
const WALK_LEGACY = Object.freeze({ id: 'p_fbtest_walk_legacy', name: 'fbtest walk legacy', parent_project_id: null })
const FIRST_STARTS = Object.freeze([
  ['create', (w) => w.project(createArgs(nameOf('walk')), { requestId: CUT_REQUEST })],
  ['legacy start', (w) => w.start({ id: WALK_LEGACY.id, ...PS1_BRIEF }, { requestId: CUT_REQUEST })],
])
const NEXT_EVENTS = Object.freeze([...STARTERS.map(({ by, start }) => [by, start]), ['recovery', (w) => w.recoverProjects()]])
/** A board domain that keeps every document it was given, not only the last. */
function recordedDomain(projects) {
  const domain = domainWithProjects(projects)
  const store = domain.domain.global
  const set = store.set
  const writes = []
  store.set = async (next) => { writes.push(clone(next)); return set(next) }
  return { domain, writes }
}
/** Run one event on a fresh cold board whose ensure ends as given (an event that makes no ensure just ends). */
async function runEvent(t, domain, event, { plan, gone }) {
  const w = await openPs1(t, { domain })
  w.core.ps1.ensure = [gone ? { ...plan, hold: true } : plan]
  let ended = false
  const running = Promise.allSettled([event(w)]).then(() => { ended = true })
  if (gone) {
    await waitFor(() => ended || w.core.held.length === 1, 'the event ends or core holds its ensure')
    w.core.instance = undefined
    w.release()
  }
  await running
  return w
}
for (const [begin, first] of FIRST_STARTS) {
  test('PS1-FAILED-STATUS-ST-01 over every path ' + begin + ' -> (Retry start | manager start | recovery) with every ending of both ensures, a stored handoff \'failed\' always has status start-failed, and recovery never ensures a start-failed Project', async (t) => {
    const seen = new Set()
    for (const one of ENDINGS) for (const [nextLabel, next] of NEXT_EVENTS) for (const two of ENDINGS) {
      const path = [begin, one.ends, nextLabel, two.ends].join(' -> ')
      const { domain, writes } = recordedDomain([WALK_LEGACY])
      const isWalked = (project) => project.projectHandoff !== undefined
      await runEvent(t, domain, first, one)
      const { id, projectSessionStatus: before } = domain.doc().projects.find(isWalked)
      const w = await runEvent(t, domain, (board) => next(board, id), two)
      if (nextLabel === 'recovery' && before === STATUS.startFailed) assert.equal(w.calls().ensure.length, 0, path + ': recovery leaves a failed start alone')
      for (const project of writes.flatMap((doc) => doc.projects).filter(isWalked)) {
        const { projectSessionStatus: status, projectHandoff: { state } } = project
        seen.add(status + '+' + state)
        if (state === HANDOFF.failed) assert.equal(status, STATUS.startFailed, path + ': a failed handoff under status ' + status)
      }
    }
    for (const wanted of [HANDOFF.failed, HANDOFF.bound, HANDOFF.queued]) assert.ok(seen.has(STATUS.startFailed + '+' + wanted), 'the walk reached start-failed+' + wanted + ': ' + json([...seen]))
  })
}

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

test('PS1-RECOVER-DEL-01 (updated, owner 2026-12-22) recoverDeletion startup hook runs recoverProjects first (skipping the claimed Project and leaving failed starts alone) then resumes deletion with the stored snapshot, archives idempotently and never double-applies across restart', async (t) => {
  const domain = memoryDomain()
  const core1 = ps1FakeCore()
  const w1 = await openPs1(t, { core: core1, domain })
  // C: start-failed/failed; D: start-failed/bound; P: active queued (will be claimed by deletion); E: starting/reserved held in ensure.
  core1.ps1.ensure = [{ action: 'reject', code: 'fbtest-cold-fail' }]
  const C = await w1.project(createArgs(nameOf('cold C')), { requestId: 'fbtest-ps1-cold-C' })
  core1.ps1.ensure = [{ action: 'reject', afterBind: true, code: 'fbtest-cold-bound-fail' }]
  const D = await w1.project(createArgs(nameOf('cold D')), { requestId: 'fbtest-ps1-cold-D' })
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
  const before = (id) => snapshot.projects.find((p) => p.id === id)
  const receiptCountBefore = (snapshot.deletions ?? []).length

  const core2 = ps1FakeCore()
  core2.ps1.ensure = [() => SETTLES]
  const w2 = await openPs1(t, { core: core2, domain })
  const ensure2Before = core2.calls.ensure.length
  const archive2Before = core2.calls.archive.length
  await w2.recoverDeletion()
  const calls2 = core2.calls
  const recoveredEnsures = calls2.ensure.slice(ensure2Before)
  assert.deepEqual(sortedIds(recoveredEnsures), [E.id], 'startup hook recovers only the interrupted E, skipping failed C and D, the claimed P and p_default')
  assert.equal(calls2.reserve.length, 0, 'cold recovery reserves no new session id')
  const archives = calls2.archive.slice(archive2Before)
  assert.equal(archives.length, 1, 'deletion recovery archives the claimed Project once')
  assert.deepEqual(archives[0].request, { projectId: P.project.id, projectSessionIds: [pSession], skipLost: true }, 'archive uses the stored claim snapshot')
  assert.ok(Math.min(...recoveredEnsures.map((call) => call.seq)) < archives[0].seq, 'recoverProjects runs before deletion archive recovery')
  assert.equal(core2.ps1.archived.has(pSession), true, 'Project session archived')
  const after = w2.store.read()
  assert.equal(after.deletion ?? null, null, 'deletion claim finalized')
  assert.equal(after.projects.some((p) => p.id === P.project.id), false, 'removed Project gone')
  assert.deepEqual(after.projects.map((p) => p.id), snapshot.projects.filter((p) => p.id !== P.project.id).map((p) => p.id), 'no duplicate or new Projects')
  assert.deepEqual(w2.stored(E.id), settledRecord(before(E.id)), 'E settles with the same session and brief')
  for (const id of [C.project.id, D.project.id]) assert.deepEqual(w2.stored(id), before(id), 'failed start untouched: ' + id)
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
    assert.deepEqual(archiveCall.request, { projectId: p.id, projectSessionIds: [p.sessionId], skipLost: true }, label + ': archive once with snapshot')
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
  assert.deepEqual(archiveCalls[0].request, { projectId: p.id, projectSessionIds: [p.sessionId], skipLost: true }, 'retry re-sends the same snapshot idempotently')
  assert.equal(w.stored(p.id), null, 'Project removed after retry')
  assert.equal(w.store.read().deletions.length, 3, 'one receipt after successful retry')
  assert.equal(w.core.ps1.archived.has(p.sessionId), true, 'session remains archived')
})