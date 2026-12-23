// Main creates every Project (owner, 2026-12-23), written by the test subagent from the requirement only: in one turn, by
// separate calls, one, two and three levels (the outer one first, its ID as parent_project_id), several children each,
// under Home, Default or any existing Project, each node once with its parent; each call's own result says whether it
// failed; a repeated call creates nothing more; the model cannot pass itself off as another caller. Restarts, target
// refreshes and starts never change which Projects exist.
// Level: the real board row over tb2a/world.mjs. Techniques: decision table over the root's kind, tree of BVA levels 1-3,
// one-fault calls inside a turn, state transitions (replay, restart, refresh).
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { TB2A, clone, indexWorld, json, makeDoc, pid, projectRecord } from './tb2a/world.mjs'

const C = TB2A.code
const T = TB2A.tool
const STATUS = TB2A.session.status
const WAIT = Object.freeze({ untilMs: 3_000, pollMs: 5 })
const BRIEF = Object.freeze({ goal: 'fbtest MC goal', criteria: 'fbtest MC criteria', background: 'fbtest MC background' })
const TURN = 4
const OWNER_WORDS = Object.freeze([{ type: 'text', text: 'fbtest MC: create these Projects, three levels' }])
/** Children of the root, of each level-1 and of each level-2 Project. */
const FAN_OUT = Object.freeze([2, 2, 1])
const REFRESHES = 3
const ACTIVE = projectRecord({ id: pid(1), name: 'fbtest MC active' })
const FAILED = projectRecord({ id: pid(2), name: 'fbtest MC failed', status: STATUS.startFailed })
/** The kinds of root main hangs a tree under: the argument, the stored parent, and the tree's fan-out (four levels in all). */
const ROOTS = Object.freeze([
  ['Home (no parent)', undefined, null, FAN_OUT], ['Default', TB2A.defaultProjectId, TB2A.defaultProjectId, FAN_OUT],
  ['an existing active Project', ACTIVE.id, ACTIVE.id, FAN_OUT.slice(0, 2)], ['an existing start-failed Project', FAILED.id, FAILED.id, FAN_OUT.slice(0, 2)],
])
const world = (t, doc = makeDoc({ projects: [ACTIVE, FAILED] })) => indexWorld(t, { doc })
/** One main create in the owner's turn. */
const create = (w, callId, args) => w.callMain(T.project, { action: 'create', ...BRIEF, ...args }, { callId, turn: TURN, ownerWords: OWNER_WORDS })
const named = (w, name) => w.doc().projects.filter((project) => project.name === name)
const projectIds = (w) => w.doc().projects.map((project) => project.id)
/** Create `fanOut`'s tree under `root` level by level, outer first; answers its nodes with the calls that made them. */
async function createTree(w, root, fanOut = FAN_OUT) {
  const nodes = []
  let outer = [{ id: root, name: 'fbtest MC' }]
  for (const count of fanOut) {
    const level = []
    for (const parent of outer) for (let n = 0; n < count; n += 1) {
      const name = parent.name + '.' + n
      const call = ['call-mc ' + name, { name, ...(parent.id === undefined ? {} : { parent_project_id: parent.id }) }]
      const out = await create(w, ...call)
      assert.equal(out?.ok, true, name + ': ' + json(out))
      level.push({ name, id: out.project.id, parent: parent.id, call })
    }
    nodes.push(...level)
    outer = level
  }
  return nodes
}

for (const [label, root, storedRoot, fanOut] of ROOTS) {
  test('TB2A-MAIN-CREATE-DT-01 main creates ' + fanOut.length + ' levels with several children each under ' + label + ' in one turn: every node once, under its parent, with its own session; repeating every call creates nothing more', async (t) => {
    const w = await world(t)
    const before = projectIds(w)
    const nodes = await createTree(w, root, fanOut)
    const assertTree = () => {
      assert.deepEqual(projectIds(w), [...before, ...nodes.map((node) => node.id)], 'exactly the tree was added')
      for (const node of nodes) assert.deepEqual(named(w, node.name).map((project) => project.parent_project_id), [node.parent === root ? storedRoot : node.parent], node.name + ': once, under its parent')
    }
    assertTree()
    assert.equal(new Set(nodes.map((node) => named(w, node.name)[0].projectSessionId)).size, nodes.length, 'one session each')
    for (const node of nodes) assert.equal((await create(w, ...node.call))?.project?.id, node.id, node.name + ': the repeated call answers the same Project')
    assertTree()
  })
}
test('TB2A-MAIN-CREATE-ST-01 the session of each new Project, at every level, cannot create a Project itself', async (t) => {
  const w = await world(t)
  const nodes = await createTree(w, undefined)
  const ids = projectIds(w)
  for (const node of nodes) {
    const out = await w.callProject(await w.projectInfo(node.id), T.project, { action: 'create', name: 'fbtest MC own ' + node.name, parent_project_id: node.id, ...BRIEF }, { callId: 'call-mc own ' + node.name })
    assert.deepEqual([node.name, out?.ok, out?.code], [node.name, false, C.projectCreateMainOnly], json(out))
    assert.deepEqual(projectIds(w), ids, node.name + ': no Project added')
  }
})
test('TB2A-MAIN-CREATE-ST-02 failed inner calls leave the others: each result says whether its own Project was created and started', async (t) => {
  const w = await world(t)
  const outer = (await create(w, 'call-mc-outer', { name: 'fbtest MC outer' })).project.id
  const inner = (name, more = {}) => create(w, 'call-mc-inner ' + name + json(more), { name, parent_project_id: outer, ...more })
  const good = await inner('fbtest MC good')
  const taken = await inner('fbtest MC good', { goal: 'fbtest MC other goal' })
  const incomplete = await inner('fbtest MC incomplete', { goal: ' ' })
  w.planEnsure(() => ({ reject: 'fbtest-mc-start-refused' }))
  const notStarted = await inner('fbtest MC not started')
  w.planEnsure(null)
  const last = await inner('fbtest MC last')
  assert.deepEqual([taken, incomplete].map((out) => [out?.ok, out?.code, out?.field]), [[false, 'project-name-taken', 'name'], [false, C.invalidInput, 'goal']], 'the failed calls name their fault')
  assert.deepEqual([good, notStarted, last].map((out) => [out?.ok, out?.project?.projectSessionStatus, out?.handoff?.ok]), [[true, STATUS.active, true], [true, STATUS.startFailed, false], [true, STATUS.active, true]], 'the others exist; the one whose session did not start says so')
  assert.deepEqual(w.doc().projects.filter((project) => project.parent_project_id === outer).map((project) => project.name), ['fbtest MC good', 'fbtest MC not started', 'fbtest MC last'])
})
test('TB2A-MAIN-CREATE-EP-01 main\'s model cannot pass a caller: scope, sessionId and role as arguments are invalid-input naming them, with no effect', async (t) => {
  const w = await world(t)
  for (const [field, value] of [['scope', { role: 'main', projectId: TB2A.defaultProjectId }], ['sessionId', w.mainAgent.id], ['role', 'main']]) {
    const before = { doc: clone(w.doc()), reserve: w.projectCalls.reserve.length }
    const out = await create(w, 'call-mc-claim ' + field, { name: 'fbtest MC claim', [field]: value })
    assert.deepEqual([out?.ok, out?.code, out?.field], [false, C.invalidInput, field], json(out))
    assert.deepEqual({ doc: clone(w.doc()), reserve: w.projectCalls.reserve.length }, before, field + ': no effect')
  }
})
test('TB2A-MAIN-CREATE-ST-03 a restart, repeated target refreshes and the manager\'s start leave the same Projects', async (t) => {
  const first = await world(t)
  await createTree(first, FAILED.id, FAN_OUT.slice(0, 2))
  const ids = projectIds(first)
  const w = await world(t, first.doc())
  const passes = () => w.projectCalls.ensure.length
  for (let n = 0; n < REFRESHES; n += 1) {
    const count = passes()
    assert.ok(w.refreshTargets() > 0, 'precondition: the row listens for target changes')
    // Active+queued Projects are ensured again on every recovery pass, which shows the pass ran.
    assert.ok(await until(() => passes() > count, WAIT.untilMs, WAIT.pollMs), 'precondition: recovery ran')
    assert.deepEqual(projectIds(w), ids, 'after refresh ' + n)
  }
  assert.equal((await w.callMain(T.project, { action: 'start', id: FAILED.id }, { callId: 'call-mc-start' }))?.ok, true, 'precondition: the failed Project starts')
  assert.deepEqual(projectIds(w), ids, 'after the start')
  assert.equal(w.projectCalls.reserve.length, 0, 'no new session was reserved')
})
