// The write point of Project creation (owner, 2026-12-23), written by the test subagent from the requirement only:
// service.project create writes only for a trusted main caller, options.scope {role main, projectId p_default} and
// options.sessionId equal to core's current manager Session. Anyone else is refused project-create-main-only before
// validation and before the replay lookup, and nothing happens; the caller is checked again when the queued write runs.
// Level: the real store and service over ps1/world.mjs. Techniques: decision table over the caller, state transitions
// (Clear changes the manager Session, also while the write waits; core goes away), replay by a refused caller.
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { TB2A } from '../tb2a/world.mjs'
import { PS1_BRIEF, PS1_DEFAULTS, PS1_MAIN, clone, coreAnswer, domainWithProjects, gateWrites, json, openPs1, standingRecord } from './world.mjs'

const MAIN_ONLY = TB2A.code.projectCreateMainOnly
const WAIT = Object.freeze({ untilMs: 5_000, pollMs: 2 })
const { status: STATUS, handoff: HANDOFF, defaultProjectId: DEFAULT } = PS1_DEFAULTS
const NEXT_MAIN = 'session-fbtest-ps1-main-after-clear'
const REQUEST = 'fbtest-ps1-caller'
const OWN = standingRecord({ id: 'p_fbtest_caller_own', status: STATUS.active, state: HANDOFF.admitted })
const OTHER = standingRecord({ id: 'p_fbtest_caller_other', status: STATUS.active, state: HANDOFF.admitted })
const open = (t) => openPs1(t, { domain: domainWithProjects([OWN, OTHER]) })
const ARGS = Object.freeze({ action: 'create', name: 'fbtest caller create', parent_project_id: OWN.id, ...PS1_BRIEF })
const scope = (role, projectId = DEFAULT) => ({ role, projectId })
const mainAs = (sessionId, more = {}) => ({ scope: scope('main'), sessionId, requestId: REQUEST, ...more })
/** The service itself, with exactly these options. */
const create = (w, options, args = ARGS) => coreAnswer(() => (options === undefined ? w.service.project(clone(args)) : w.service.project(clone(args), options)))
const effects = (w) => ({ doc: clone(w.store.read()), reserve: w.calls().reserve.length, ensure: w.calls().ensure.length })
function assertMainOnly(out, label) {
  assert.deepEqual([label, out?.ok, out?.code, out?.project?.id], [label, false, MAIN_ONLY, undefined], json(out))
}
async function assertRefused(w, options, label, args) {
  const before = effects(w)
  const stored = w.domain.doc()
  assertMainOnly(await create(w, options, args), label)
  assert.deepEqual(effects(w), before, label + ': no Project, brief, revision, reserve or ensure')
  assert.equal(w.domain.doc(), stored, label + ': no board write')
}
async function assertCreates(w, options, label, args) {
  const out = await create(w, options, args)
  assert.equal(out?.ok, true, label + ': ' + json(out))
  return out
}

/** label, the options; PS1_MAIN is the current manager Session. */
const UNTRUSTED = Object.freeze([
  ['no options', undefined],
  ['no scope', { requestId: REQUEST, sessionId: PS1_MAIN }],
  ['a null scope', { requestId: REQUEST, sessionId: PS1_MAIN, scope: null }],
  ['a Project scope', { requestId: REQUEST, sessionId: OWN.projectSessionId, scope: scope('project', OWN.id) }],
  ['a Project scope with main\'s session id', { requestId: REQUEST, sessionId: PS1_MAIN, scope: scope('project', OWN.id) }],
  ['a Project scope naming Default with main\'s session id', { requestId: REQUEST, sessionId: PS1_MAIN, scope: scope('project') }],
  ['a task scope', { requestId: REQUEST, sessionId: PS1_MAIN, scope: scope('task') }],
  ['an unknown role', { requestId: REQUEST, sessionId: PS1_MAIN, scope: scope('fbtest-role') }],
  ['a main scope without a session id', { requestId: REQUEST, scope: scope('main') }],
  ['a main scope with a blank session id', mainAs('   ')],
  ['a main scope with another session id', mainAs('session-fbtest-ps1-other')],
  ['the retired options.parents', { requestId: REQUEST, parents: [OWN.id, DEFAULT] }],
])
for (const [label, options] of UNTRUSTED) {
  test('PS1-CREATE-CALLER-DT-01 create with ' + label + ' is refused project-create-main-only with no effect', async (t) => { await assertRefused(await open(t), options, label) })
}
test('PS1-CREATE-CALLER-DT-02 the trusted main caller creates; options.parents no longer narrows where', async (t) => {
  const w = await open(t)
  await assertCreates(w, mainAs(PS1_MAIN), 'main')
  const out = await assertCreates(w, mainAs(PS1_MAIN, { requestId: REQUEST + '-parents', parents: [OWN.id] }), 'main with a leftover parents option', { ...ARGS, parent_project_id: OTHER.id })
  assert.equal(w.stored(out.project.id).parent_project_id, OTHER.id)
})
test('PS1-CREATE-CALLER-EP-01 the caller is checked before the arguments: an untrusted create with invalid arguments is project-create-main-only too', async (t) => {
  const w = await open(t)
  for (const args of [{ action: 'create' }, { ...ARGS, name: OWN.name, parent_project_id: null }, { ...ARGS, goal: ' ' }, { ...ARGS, parent_project_id: 'p_fbtest_missing' }]) {
    await assertRefused(w, { requestId: REQUEST, sessionId: OWN.projectSessionId, scope: scope('project', OWN.id) }, json(args), args)
  }
})
test('PS1-CREATE-CALLER-ST-01 after a Clear only the new manager Session is main; with no current manager Session nobody is, whatever is passed', async (t) => {
  const w = await open(t)
  w.core.setMain(NEXT_MAIN)
  await assertRefused(w, mainAs(PS1_MAIN), 'the old manager Session')
  await assertCreates(w, mainAs(NEXT_MAIN), 'the new manager Session')
  for (const [label, current] of [['undefined', undefined], ['empty', '']]) {
    w.core.setMain(current)
    await assertRefused(w, mainAs(current, { requestId: REQUEST + label }), 'manager Session ' + label, { ...ARGS, name: 'fbtest caller nobody' })
  }
})
test('PS1-CREATE-CALLER-ST-02 core gone: main\'s last session id no longer creates', async (t) => {
  const w = await open(t)
  w.core.instance = undefined
  await assertRefused(w, mainAs(PS1_MAIN), 'core gone')
})
test('PS1-CREATE-CALLER-ST-03 a Clear while the create\'s write is queued: the write is refused, no Project is stored and nothing starts', async (t) => {
  const w = await open(t)
  const gate = gateWrites(w.domain)
  const earlier = w.service.setProjectIcon({ projectId: OTHER.id, icon: 'rocket' })
  assert.ok(await until(() => gate.waiting, WAIT.untilMs, WAIT.pollMs), 'precondition: an earlier write is running')
  const creating = create(w, mainAs(PS1_MAIN))
  await new Promise((resolve) => setImmediate(resolve))
  w.core.setMain(NEXT_MAIN)
  gate.release()
  await earlier
  assertMainOnly(await creating, 'queued')
  assert.deepEqual(w.storedProjects().map((project) => project.id), [DEFAULT, OWN.id, OTHER.id], 'no Project stored')
  assert.equal(w.calls().ensure.length, 0, 'nothing starts')
})
test('PS1-CREATE-CALLER-ST-04 a refused caller repeating main\'s committed request gets no Project data and resumes no start; main\'s own repeat still does', async (t) => {
  const w = await open(t)
  w.core.ps1.ensure = [{ action: 'reject', code: 'fbtest-caller-start-failed' }]
  const made = await assertCreates(w, mainAs(PS1_MAIN), 'main')
  assert.equal(w.stored(made.project.id).projectSessionStatus, STATUS.startFailed, 'precondition: its start is unfinished')
  for (const [label, options] of UNTRUSTED) await assertRefused(w, options, label)
  const repeated = await assertCreates(w, mainAs(PS1_MAIN), 'main again')
  assert.deepEqual([repeated.project.id, w.stored(made.project.id).projectSessionStatus], [made.project.id, STATUS.active], 'the same Project, now started')
})
test('PS1-CREATE-COUNT-ST-01 cold starts, both recoveries and the owner\'s Retry start leave the same Projects in every start standing', async (t) => {
  const standings = [[STATUS.starting, HANDOFF.reserved], [STATUS.starting, HANDOFF.bound], [STATUS.active, HANDOFF.queued], [STATUS.active, HANDOFF.admitted], [STATUS.startFailed, HANDOFF.failed], [STATUS.startFailed, HANDOFF.bound]]
  const records = standings.map(([status, state]) => standingRecord({ id: 'p_fbtest_count_' + status + '_' + state, status, state }))
  const domain = domainWithProjects(records)
  const ids = [DEFAULT, ...records.map((record) => record.id)]
  for (const round of ['first', 'second']) {
    const w = await openPs1(t, { domain })
    await w.recoverProjects()
    await w.recoverDeletion()
    for (const record of records) await w.startRoute({ projectId: record.id })
    assert.deepEqual(w.storedProjects().map((project) => project.id), ids, round + ' cold start')
    assert.equal(w.calls().reserve.length, 0, round + ' cold start: no new session')
  }
})
