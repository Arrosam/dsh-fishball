// Project create replay by host request identity (lead, 2026-12-21; requirements R1-R5), written by the test subagent
// from the requirements only. taskboard_project create {name, parent_project_id, icon?, goal, criteria, background} is
// idempotent per host call id (exec.callId): a fresh call id creates one Project, reserves one session id, stores the
// brief and runs the handoff (R1); the same call id with the same arguments returns the committed Project and retries an
// unfinished handoff for the same reserved session id (R2); the same call id with ANY changed argument is refused
// invalid-input naming the changed field, returns no Project, continues no handoff and writes nothing (R3). A Project
// session cannot create, so it cannot replay either (R4, owner 2026-12-23). A missing or whitespace-only call id is no
// replay identity (R5).
// Level: the real board row over tb2a/world.mjs's fake core and host. Techniques: decision table (one changed field at a
// time x original handoff unfinished/finished), EP of callers (main / Project session), state transitions (create ->
// start-failed -> replay), BVA of the call id (missing / whitespace).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, json, makeDoc, pid, projectRecord } from './tb2a/world.mjs'

const C = TB2A.code
const T = TB2A.tool
const STATUS = TB2A.session.status
const ROOT = pid(1)
const OWN = pid(2)
const SIB = pid(3)
const FIELD = Object.freeze({ parent: 'parent_project_id', goal: 'goal', criteria: 'criteria', background: 'background', name: 'name', icon: 'icon' })
/** a/b: non-default icons; fallback: the icon an omitted (undefined) icon defaults to. */
const ICON = Object.freeze({ a: 'rocket', b: 'flag', fallback: 'folder' })
const ENSURE_FAILURE = 'project-session-unavailable'
const OWNER_WORDS = Object.freeze([{ type: 'text', text: 'fbtest RPL owner words' }])
const TURN = 3
const BLANK_CALL_ID = '  \t '
/** Original handoff states of the decision table. */
const HANDOFF = Object.freeze({ unfinished: 'unfinished (start-failed)', finished: 'finished (admitted)' })

const baseArgs = (more = {}) => ({
  action: 'create', name: 'fbtest RPL project', goal: 'fbtest RPL goal', criteria: 'fbtest RPL criteria', background: 'fbtest RPL background', ...more,
})
/** Build args, deleting keys whose value is undefined (an omitted argument). */
function args(more = {}) {
  const out = baseArgs(more)
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key]
  return out
}
let calls = 0
const callId = (label) => 'call-rpl-' + label + '-' + ++calls

async function world(t) {
  const { indexWorld } = await import('./tb2a/world.mjs')
  const doc = makeDoc({
    projects: [
      projectRecord({ id: ROOT, name: 'fbtest RPL Root' }),
      projectRecord({ id: OWN, name: 'fbtest RPL Own', parent: ROOT }),
      projectRecord({ id: SIB, name: 'fbtest RPL Sibling', parent: ROOT }),
    ],
  })
  const w = await indexWorld(t, { doc })
  // Let startup recovery of the seeded Projects settle before any snapshot.
  await new Promise((resolve) => setTimeout(resolve, 20))
  return w
}

const projectIds = (w) => w.doc().projects.map((p) => p.id)
const ensuresFor = (w, id) => w.projectCalls.ensure.filter((c) => c.request.projectId === id)
function snapshot(w, id) {
  return {
    doc: json(w.doc()), revision: w.revision(), writes: w.writes().length, ids: json(projectIds(w)),
    record: json(w.doc().projects.find((p) => p.id === id)), reserve: w.projectCalls.reserve.length,
    ensure: w.projectCalls.ensure.length, ensureFor: ensuresFor(w, id).length,
  }
}
/** R3/R4: a refusal returns no Project, continues no handoff and writes nothing. */
function refusedAndNothingWritten(w, out, before, id, code, field, label) {
  assert.equal(out?.ok, false, label + ': refused: ' + json(out))
  assert.equal(out.code, code, label + ': code: ' + json(out))
  assert.equal(out.field, field, label + ': field: ' + json(out))
  assert.equal(out.project?.id, undefined, label + ': the existing Project is not returned: ' + json(out))
  assert.equal(ensuresFor(w, id).length, before.ensureFor, label + ': the unfinished handoff was continued (ensure called)')
  assert.equal(w.projectCalls.ensure.length, before.ensure, label + ': core ensure was called')
  assert.equal(w.projectCalls.reserve.length, before.reserve, label + ': a session id was reserved')
  assert.equal(w.revision(), before.revision, label + ': board revision changed')
  assert.equal(w.writes().length, before.writes, label + ': the board was written')
  assert.equal(json(projectIds(w)), before.ids, label + ': project list changed')
  assert.equal(json(w.doc().projects.find((p) => p.id === id)), before.record, label + ': the existing Project record changed')
  assert.equal(json(w.doc()), before.doc, label + ': board changed')
}

/** Plan the core handoff so the original create ends unfinished (start-failed) or finished (admitted). */
function planHandoff(w, handoff) {
  w.planEnsure(handoff === HANDOFF.unfinished ? () => ({ reject: ENSURE_FAILURE }) : () => ({ briefAdmitted: true, admitted: true }))
}
/** Run the original create through `call`, check R1 and the planned handoff state, then reset the ensure plan. */
async function original(w, call, createArgs, id, handoff) {
  planHandoff(w, handoff)
  const reserveBefore = w.projectCalls.reserve.length
  const countBefore = w.doc().projects.length
  const out = await call(createArgs, id)
  w.planEnsure(null)
  assert.equal(out?.ok, true, 'original create: ' + json(out))
  const stored = w.doc().projects.find((p) => p.id === out.project?.id)
  assert.ok(stored, 'the original Project is stored')
  assert.equal(w.doc().projects.length, countBefore + 1, 'R1: one Project')
  assert.equal(w.projectCalls.reserve.length, reserveBefore + 1, 'R1: one reserved session id')
  assert.equal(ensuresFor(w, stored.id).length, 1, 'R1: one handoff')
  assert.equal(stored.brief?.goal, createArgs.goal, 'R1: brief stored')
  const wanted = handoff === HANDOFF.unfinished ? STATUS.startFailed : STATUS.active
  assert.equal(stored.projectSessionStatus, wanted, 'precondition: original handoff ' + handoff + ': ' + json(stored))
  return stored
}

const viaMain = (w) => (a, id) => w.callMain(T.project, a, { callId: id, turn: TURN, ownerWords: OWNER_WORDS })
const viaProject = (w, info) => (a, id) => w.callProject(info, T.project, a, { callId: id, turn: TURN, ownerWords: OWNER_WORDS })

// R3 decision table for main's create: [label, original overrides, replay overrides, changed field].
const MAIN_CHANGES = Object.freeze([
  ['parent none -> ROOT', {}, { parent_project_id: ROOT }, FIELD.parent],
  ['parent ROOT -> SIB', { parent_project_id: ROOT }, { parent_project_id: SIB }, FIELD.parent],
  ['goal', {}, { goal: 'fbtest RPL goal CHANGED' }, FIELD.goal],
  ['criteria', {}, { criteria: 'fbtest RPL criteria CHANGED' }, FIELD.criteria],
  ['background', {}, { background: 'fbtest RPL background CHANGED' }, FIELD.background],
  ['name', {}, { name: 'fbtest RPL project CHANGED' }, FIELD.name],
  ['icon omitted -> non-default', {}, { icon: ICON.a }, FIELD.icon],
  ['icon A -> B', { icon: ICON.a }, { icon: ICON.b }, FIELD.icon],
  ['icon given -> omitted', { icon: ICON.a }, { icon: undefined }, FIELD.icon],
])

for (const handoff of Object.values(HANDOFF)) {
  test('RPL-R2 main same call id + same arguments, original handoff ' + handoff + ': the committed Project is returned, no second Project or reserve; every ensure names the same session id (retried when unfinished)', async (t) => {
    const w = await world(t)
    const id = callId('same')
    const a = args({ parent_project_id: ROOT, icon: ICON.a })
    const stored = await original(w, viaMain(w), a, id, handoff)
    const count = w.doc().projects.length
    const reserve = w.projectCalls.reserve.length
    const ensureBefore = ensuresFor(w, stored.id).length
    const replay = await viaMain(w)(a, id)
    assert.equal(replay?.ok, true, 'replay: ' + json(replay))
    assert.equal(replay.project?.id, stored.id, 'the same Project')
    assert.equal(replay.project?.projectSessionId, stored.projectSessionId, 'the same reserved session id')
    assert.equal(w.doc().projects.length, count, 'no second Project')
    assert.equal(w.projectCalls.reserve.length, reserve, 'no second reserve')
    const ensures = ensuresFor(w, stored.id)
    assert.ok(ensures.every((c) => c.request.sessionId === stored.projectSessionId), 'every ensure names the one reserved session')
    if (handoff === HANDOFF.unfinished) {
      assert.equal(ensures.length, ensureBefore + 1, 'the unfinished handoff is retried once')
      assert.equal(w.doc().projects.find((p) => p.id === stored.id).projectSessionStatus, STATUS.active, 'the retried handoff succeeds')
    }
  })

  for (const [label, from, to, field] of MAIN_CHANGES) {
    test('RPL-R3 main same call id, changed ' + label + ', original handoff ' + handoff + ': invalid-input on ' + field + ', no Project returned, no ensure/reserve, nothing written', async (t) => {
      const w = await world(t)
      const id = callId('chg')
      const stored = await original(w, viaMain(w), args(from), id, handoff)
      const before = snapshot(w, stored.id)
      const out = await viaMain(w)(args({ ...from, ...to }), id)
      refusedAndNothingWritten(w, out, before, stored.id, C.invalidInput, field, label)
    })
  }
}

// R4 (owner, 2026-12-23: only main creates Projects; it replaces the Project session's own parent rule and replay): a
// Project session repeating main's call id is refused as any other create of its own, before the replay lookup.
// [label, the replay's overrides of main's original arguments].
const PROJECT_REPLAYS = Object.freeze([
  ['the same arguments', {}], ['a changed goal', { goal: 'fbtest RPL goal CHANGED' }],
  ['its own Project as parent', { parent_project_id: OWN }], ['the parent omitted', { parent_project_id: undefined }], ['parent null', { parent_project_id: null }],
])
for (const [label, more] of PROJECT_REPLAYS) {
  test('RPL-R4 a Project session repeats main\'s call id with ' + label + ': project-create-main-only; no Project returned, the unfinished handoff is not continued, nothing written', async (t) => {
    const w = await world(t)
    const id = callId('r4')
    const from = { parent_project_id: SIB }
    const stored = await original(w, viaMain(w), args(from), id, HANDOFF.unfinished)
    const info = await w.projectInfo(OWN)
    const before = snapshot(w, stored.id)
    refusedAndNothingWritten(w, await viaProject(w, info)(args({ ...from, ...more }), id), before, stored.id, C.projectCreateMainOnly, undefined, label)
  })
}

// R5: no replay identity -> each call is a fresh create. The harness omits exec.callId with callId: null. Project names
// must be unique (project-name-taken), so the second call changes the name: with a replay identity that change would be
// refused invalid-input (R3); without one it is simply a second fresh create.
for (const [label, id] of [['whitespace-only', BLANK_CALL_ID], ['missing', null]]) {
  test('RPL-R5 a ' + label + ' call id is no replay identity: two creates (second with another name) make two Projects with two reserved sessions', async (t) => {
    const w = await world(t)
    const count = w.doc().projects.length
    const reserve = w.projectCalls.reserve.length
    const first = await viaMain(w)(args(), id)
    const second = await viaMain(w)(args({ name: 'fbtest RPL project second' }), id)
    assert.equal(first?.ok, true, 'first: ' + json(first))
    assert.equal(second?.ok, true, 'second: ' + json(second))
    assert.notEqual(second.project?.id, first.project?.id, 'a fresh Project each time')
    assert.notEqual(second.project?.projectSessionId, first.project?.projectSessionId, 'a fresh session id each time')
    assert.equal(w.doc().projects.length, count + 2, 'two Projects')
    assert.equal(w.projectCalls.reserve.length, reserve + 2, 'two reserves')
  })
}

// EP of the replay icon against an original that omitted it (stored with the default icon): null is not "omitted" (a
// fresh create with icon null is refused invalid-input), so it is a changed icon (R3); undefined is the same argument (R2).
test('RPL-R3 main same call id, original icon omitted (default), replay icon explicit null: invalid-input naming icon; no Project returned, the unfinished handoff is not continued, nothing written; replay with icon omitted still returns the same Project', async (t) => {
  const w = await world(t)
  const id = callId('icon-null')
  const a = args({ icon: undefined })
  const stored = await original(w, viaMain(w), a, id, HANDOFF.unfinished)
  assert.equal(stored.icon, ICON.fallback, 'precondition: an omitted icon is stored as the default icon: ' + json(stored))
  const before = snapshot(w, stored.id)
  const nullIcon = await viaMain(w)({ ...a, icon: null }, id)
  refusedAndNothingWritten(w, nullIcon, before, stored.id, C.invalidInput, FIELD.icon, 'icon omitted -> null')
  const replay = await viaMain(w)(a, id)
  assert.equal(replay?.ok, true, 'icon omitted replay: ' + json(replay))
  assert.equal(replay.project?.id, stored.id, 'the same Project')
  assert.equal(replay.project?.projectSessionId, stored.projectSessionId, 'the same reserved session id')
  assert.equal(ensuresFor(w, stored.id).length, before.ensureFor + 1, 'the unfinished handoff is retried once')
  assert.equal(w.projectCalls.reserve.length, before.reserve, 'no second reserve')
  assert.equal(w.doc().projects.length, JSON.parse(before.ids).length, 'no second Project')
})
