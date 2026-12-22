// Round 5 (2026-12-23): what waits for a Project that has no working session is not lost in silence. Written from the rules
// alone: A main is told once that a start-failed or never started Project must be started when something waits for it, or
// when its start fails; B a Project's first turn that ends with an error is a failed start; C a watch of 1.3.1 that fires on a
// task without a session tells its manager. World: ./ps1-worker/world.mjs, whose core refuses a Project lane without an
// active session, as the real one does.
// Techniques: decision table (Project status x what waits), state transition (waiting -> told -> started -> failed again),
// EP (who started it, how a turn ended), BVA (three redeliveries).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { TB2A, pid, projectRecord, taskRecord, tid } from './tb2a/world.mjs'
import { P, T1, W1, accepted, clone, fixture, json, next, refused, until, world } from './ps1-worker/world.mjs'
import { seedArm, seedLegacyWatching } from './watch-seed.mjs'
import { HOOK_DEF } from './v4-support.mjs'

const S = TB2A.status
const PS = TB2A.session.status
const O = W1.outcome
const ROUTE = Object.freeze({ start: '/api/fishball-taskboard/project/start', remove: '/api/fishball-taskboard/project/delete', drop: '/api/fishball-taskboard/drop' })
const BRIEF = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
/** The code projectRecord stores for a failed start, and the codes the cases use. */
const SEEDED = 'fbtest-start-failure'
const CODE = 'QUOTA'
const FIRST_TURN = 'project-first-turn-failed'
/** One Project under OWN (whose session runs), with a task that needs its manager or none. */
const X = pid(71)
const XT = tid(71)
const X_NAME = 'fbtest ps1w Unstarted'
const quietTask = { status: S.blocked, block: { id: 'block:fbtest', reason: 'fbtest', hook: { kind: 'time', at: 4_070_908_800_000 } } }
/** Its failed start was its first turn's, which no recovery runs again (an ordinary failed start is another suite's subject). */
function unstarted(status, { waiting = true, name = X_NAME } = {}) {
  const doc = fixture({ led: [T1.own, T1.own2, T1.sib, T1.child, T1.def] })
  return {
    ...doc,
    projects: [...doc.projects, { ...projectRecord({ id: X, name, parent: P.own, status }), ...(status === PS.startFailed ? { firstTurn: 'failed' } : {}) }],
    tasks: [...doc.tasks, ...(waiting ? [taskRecord({ id: XT, projectId: X, title: 'fbtest waiting task' })] : [])],
  }
}
const UNSTARTED = Object.freeze({ 'start-failed': PS.startFailed, 'never started': 'legacy' })
const project = (w, id = X) => w.doc().projects.find((p) => p.id === id)
const shown = (w, r) => r.text ?? (w.io.view()?.present(r, [r]) ?? [{ text: r.summary }]).map((part) => part.text ?? '').join('\n')
/** Main's waking records that name Project id: every one is about the Project itself, since nothing of its tasks is main's. */
const toMain = (w, id = X) => w.io.project.filter((r) => r.wake && r.target.kind === 'main' && shown(w, r).includes(id))
/** Occurrences over several boots of one board: core's queue takes one per key and outlives a restart, this fake's does not. */
const occurrences = (worlds, id = X) => new Set(worlds.flatMap((w) => toMain(w, id).map((r) => r.key))).size
const toProject = (w, id = X) => w.io.project.filter((r) => r.delivery.projectId === id)
/** Something of another task happens, so the board looks at itself again. */
const stir = async (w) => { await w.taskTurn(T1.sib); await w.settle(12) }
const reread = async (w) => { for (let i = 0; i < 2; i += 1) { await w.leave(); await w.comeBack(); await w.observe() } await stir(w) }
const start = (w, args = {}, id = X) => w.manage(P.default, TB2A.tool.project, { action: 'start', id, ...args })
const startArgs = (status) => (status === 'legacy' ? BRIEF : {})
const deliverable = (w, id = X) => toMain(w, id).filter((r) => r.handed === null && w.io.view().isCurrent(r) && !w.io.view().isObsolete(r))

// ------------------------------------------------------------------------------------------- A: told to start it

for (const [label, status] of Object.entries(UNSTARTED)) {
  test('A1 a ' + label + ' Project whose task needs its manager: main alone gets one waking notice naming the Project, that it must be started and how' + (status === 'legacy' ? ', with a complete brief' : ', with the failure code') + '; nothing of what waits, nothing to its running parent', async (t) => {
    const w = await world(t, { doc: unstarted(status) })
    await until(() => toMain(w).length > 0, 'the notice')
    await stir(w)
    const got = (await w.projectTurn(P.default)).filter((r) => r.text.includes(X))
    assert.equal(got.length, 1, json(got.map((r) => r.text)))
    const { text } = got[0]
    assert.ok(text.includes(X_NAME), text)
    assert.match(text, /\bstart/i, text)
    assert.match(text, /taskboard_project\b[\s\S]*\bstart\b/, text)
    if (status === 'legacy') for (const part of ['goal', 'criteria', 'background']) assert.ok(text.includes(part), part + ': ' + text)
    else assert.ok(text.includes(SEEDED), text)
    for (const secret of [XT, 'fbtest waiting task']) assert.ok(!text.includes(secret), 'no content: ' + text)
    for (const other of [P.own, P.root]) assert.deepEqual(w.managerLane(other).filter((r) => shown(w, r).includes(X)).map((r) => r.summary), [], other)
  })

  test('A2 a ' + label + ' Project with nothing waiting: no notice, over re-attaches and a restart; core\'s projectWaiting then brings exactly one, however often it is called', async (t) => {
    const w = await world(t, { doc: unstarted(status, { waiting: false }) })
    await reread(w)
    assert.equal(toMain(w).length, 0)
    const waiting = (made) => made.port().projectWaiting({ projectId: X })
    accepted(await waiting(w))
    await until(() => toMain(w).length > 0, 'the notice')
    for (let i = 0; i < 3; i += 1) accepted(await waiting(w))
    await reread(w)
    const later = await world(t, { doc: w.doc() })
    accepted(await waiting(later))
    await reread(later)
    assert.equal(occurrences([w, later]), 1)
  })

  test('A3 one notice for a ' + label + ' Project however much waits: more board facts, core\'s waiting events, re-attaches, restarts, and main having read it', async (t) => {
    const w = await world(t, { doc: unstarted(status) })
    await until(() => toMain(w).length > 0, 'the notice')
    await w.projectTurn(P.default)
    accepted(await w.ownerPost(ROUTE.drop, { taskId: XT, expectedVersion: w.task(XT).version }), 'another waking fact')
    await w.port().projectWaiting({ projectId: X })
    await reread(w)
    await w.projectTurn(P.default)
    const later = await world(t, { doc: w.doc() })
    await later.port().projectWaiting({ projectId: X })
    await reread(later)
    assert.equal(occurrences([w, later]), 1)
  })

  test('A4 starting a ' + label + ' Project withdraws the unread notice and delivers what waited for it, once', async (t) => {
    const w = await world(t, { doc: unstarted(status) })
    await until(() => toMain(w).length > 0, 'the notice')
    assert.equal(toProject(w).length, 0, 'precondition: its own lane took nothing')
    accepted(await start(w, startArgs(status)))
    await until(() => toProject(w).some((r) => r.wake && json(r).includes(XT)), 'what waited is delivered', 8000)
    await w.settle(12)
    assert.deepEqual(deliverable(w).map((r) => shown(w, r)), [])
    const read = (await w.projectTurn(X)).filter((r) => r.wake && r.text.includes(XT))
    assert.equal(read.length, 1)
    assert.deepEqual((await w.projectTurn(P.default)).filter((r) => r.text.includes(X)), [])
  })
}

test('A5 a start that fails tells main at once although nothing waits: the owner\'s start of a never started Project; the failure code is in it', async (t) => {
  const w = await world(t, { doc: unstarted('legacy', { waiting: false }) })
  w.planEnsure(() => ({ reject: CODE }))
  await w.ownerPost(ROUTE.start, { projectId: X, ...BRIEF })
  assert.equal(project(w).projectSessionStatus, PS.startFailed, 'precondition')
  await until(() => toMain(w).length > 0, 'the notice')
  await reread(w)
  assert.equal(toMain(w).length, 1)
  assert.ok(shown(w, toMain(w)[0]).includes(CODE))
})

test('A6 main\'s own start that fails is told by its answer alone; the first thing that waits then brings one notice', async (t) => {
  const w = await world(t, { doc: unstarted('legacy', { waiting: false }) })
  w.planEnsure(() => ({ reject: CODE }))
  const out = await start(w, BRIEF)
  assert.ok(json(out).includes(CODE), 'the answer has the code: ' + json(out))
  await reread(w)
  assert.equal(toMain(w).length, 0)
  await w.port().projectWaiting({ projectId: X })
  await until(() => toMain(w).length > 0, 'the notice')
  await reread(w)
  assert.equal(toMain(w).length, 1)
})

test('A7 a new failed start is a new situation: told once more, whether the last notice was read or not', async (t) => {
  for (const read of [true, false]) {
    const w = await world(t, { doc: unstarted(PS.startFailed) })
    await until(() => toMain(w).length > 0, 'the first notice')
    if (read) await w.projectTurn(P.default)
    w.planEnsure(() => ({ reject: CODE }))
    await w.ownerPost(ROUTE.start, { projectId: X })
    await reread(w)
    const got = (await w.projectTurn(P.default)).filter((r) => r.text.includes(X))
    assert.equal(got.length, 1, 'read ' + read + ': ' + json(got.map((r) => r.text)))
    assert.ok(got[0].text.includes(CODE), got[0].text)
  }
})

test('A8 no notice for Default, an active, a starting or an archived Project, whatever waits; projectWaiting answers ok and writes nothing; an unknown id is refused', async (t) => {
  const w = await world(t, { doc: unstarted(PS.active) })
  for (const projectId of [P.default, X, P.own]) {
    const before = json(w.doc())
    accepted(await w.port().projectWaiting({ projectId }))
    assert.equal(json(w.doc()), before)
  }
  await reread(w)
  assert.equal(toMain(w).length, 0, 'active')
  const before = json(w.doc())
  for (const args of [{ projectId: 'p_fbtest-unknown' }, { projectId: 7 }, {}, undefined]) assert.equal((await w.port().projectWaiting(args))?.ok, false, json(args))
  assert.equal(json(w.doc()), before)
  const archived = await world(t, { doc: unstarted(PS.startFailed), member: (core) => ({ ...core, projectSessions: { ...core.projectSessions, archived: (id) => id === X } }) })
  accepted(await archived.port().projectWaiting({ projectId: X }))
  await reread(archived)
  assert.equal(toMain(archived).length, 0, 'archived')
  const starting = await world(t, { doc: unstarted('legacy') , member: (core) => ({ ...core, projectSessions: { ...core.projectSessions, ensure: () => new Promise(() => {}) } }) })
  await until(() => toMain(starting).length > 0, 'precondition: told while never started')
  start(starting, BRIEF).catch(() => {})
  await until(() => project(starting).projectSessionStatus === PS.starting, 'starting')
  await starting.settle(12)
  assert.deepEqual(deliverable(starting).map((r) => shown(starting, r)), [], 'withdrawn while it starts')
})

test('A9 deleting the Project withdraws its unread notice', async (t) => {
  const w = await world(t, { doc: unstarted('legacy') })
  await until(() => toMain(w).length > 0, 'the notice')
  const preview = accepted(await w.ownerPost(ROUTE.remove, { id: X }))
  accepted(await w.ownerPost(ROUTE.remove, { id: X, confirm_token: (preview.preview ?? preview).confirm_token }))
  await stir(w)
  assert.equal(project(w), undefined, 'precondition: deleted')
  assert.deepEqual((await w.projectTurn(P.default)).filter((r) => r.text.includes(X)).map((r) => r.text), [])
})

test('A10 a notice main was stopped before reading is told again, three times at most', async (t) => {
  const w = await world(t, { doc: unstarted(PS.startFailed) })
  await until(() => toMain(w).length > 0, 'the notice')
  const keys = new Set()
  for (let i = 0; i < 7; i += 1) {
    const [record] = deliverable(w)
    if (record) { keys.add(record.key); record.handed = 'dismissed'; await w.io.view().settle(record, 'dismissed') }
    await stir(w)
  }
  assert.equal(keys.size, 1 + 3)
})

// ---------------------------------------------------------------------------- B: the first turn ends with an error

const ERROR = Object.freeze({ error: true, errorCode: CODE })
/** Main creates a Project whose session took its brief in or not; answers its id. */
async function created(w, { admitted = false } = {}) {
  w.planEnsure(() => (admitted ? { admitted: true, briefAdmitted: true } : {}))
  const out = accepted(await w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('created'), parent_project_id: P.own, ...BRIEF }), 'create')
  const { id } = out.project
  assert.deepEqual([project(w, id).projectSessionStatus, project(w, id).projectHandoff.state], [PS.active, admitted ? 'admitted' : 'queued'], 'precondition')
  return id
}
const led = (t, options = {}) => world(t, { doc: fixture({ led: [T1.own, T1.own2, T1.sib, T1.child, T1.def] }), ...options })
const failFirst = async (w, id, more = ERROR) => { await w.projectTurn(id, O.interrupted, more); await w.settle(12) }
const standing = (w, id) => [project(w, id).projectSessionStatus, project(w, id).projectHandoff.lastError]
const ensures = (w, id) => w.projectCalls.ensure.filter((c) => c.request.projectId === id)
const pageEntry = async (w, id) => (await (await w.state.routes.get('GET /api/fishball-taskboard/board')(new Request('http://localhost/api/fishball-taskboard/board'))).json()).projects.find((p) => p.id === id)

for (const admitted of [false, true]) for (const [label, more, code] of [['with a code', ERROR, CODE], ['without one', { error: true }, FIRST_TURN]]) {
  test('B1 the first turn of a Project (brief ' + (admitted ? '' : 'not ') + 'taken in) ends with an error ' + label + ': start-failed with the reason, on the page too; main is told once', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted })
    await failFirst(w, id, more)
    assert.deepEqual(standing(w, id), [PS.startFailed, code])
    const entry = await pageEntry(w, id)
    assert.equal(entry.projectSessionStatus, PS.startFailed)
    assert.equal(entry.startError, code, 'the page gets the reason: ' + json(entry))
    await reread(w)
    const got = (await w.projectTurn(P.default)).filter((r) => r.text.includes(id))
    assert.equal(got.length, 1, json(got.map((r) => r.text)))
    assert.ok(got[0].text.includes(code), got[0].text)
  })
}

test('B2 nothing runs a failed first turn again: re-attaches, a restart and recovery make no ensure, send nothing to the Project and tell nobody again', async (t) => {
  for (const admitted of [false, true]) {
    const w = await led(t)
    const id = await created(w, { admitted })
    await failFirst(w, id)
    const calls = [ensures(w, id).length, toProject(w, id).length]
    await reread(w)
    assert.deepEqual([ensures(w, id).length, toProject(w, id).length], calls)
    const later = await world(t, { doc: w.doc() })
    await reread(later)
    assert.deepEqual([ensures(later, id).length, toProject(later, id).length, standing(later, id)], [0, 0, [PS.startFailed, CODE]])
    assert.equal(occurrences([w, later], id), 1)
  }
})

for (const admitted of [false, true]) for (const [who, retry] of [['main\'s start', (w, id) => start(w, {}, id)], ['the owner\'s Retry start', (w, id) => w.ownerPost(ROUTE.start, { projectId: id })]]) {
  test('B3 ' + who + ' tries again (brief ' + (admitted ? '' : 'not ') + 'taken in): the same session, ensured once' + (admitted ? ', and one waking notice that tells it to go on' : '') + '; a completed turn ends the matter for good', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted })
    const sessionId = project(w, id).projectSessionId
    await failFirst(w, id)
    const before = ensures(w, id).length
    accepted(await retry(w, id))
    await w.settle(12)
    assert.deepEqual(ensures(w, id).slice(before).map((c) => c.request.sessionId), [sessionId])
    assert.equal(toProject(w, id).filter((r) => r.wake).length, admitted ? 1 : 0, json(toProject(w, id).map((r) => r.summary)))
    assert.deepEqual(deliverable(w, id).map((r) => shown(w, r)), [], 'main\'s unread notice is withdrawn')
    await w.projectTurn(id)
    await w.settle(12)
    assert.deepEqual(standing(w, id), [PS.active, undefined])
    await failFirst(w, id)
    assert.deepEqual(standing(w, id), [PS.active, undefined], 'a later error changes nothing')
  })
}

test('B4 the retry\'s first turn failing again is told once more; the owner sees the new reason', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  await w.projectTurn(P.default)
  accepted(await start(w, {}, id))
  await failFirst(w, id, { error: true, errorCode: 'FBTEST_AGAIN' })
  assert.deepEqual(standing(w, id), [PS.startFailed, 'FBTEST_AGAIN'])
  await reread(w)
  const got = (await w.projectTurn(P.default)).filter((r) => r.text.includes(id))
  assert.equal(got.length, 1, json(got.map((r) => r.text)))
  assert.ok(got[0].text.includes('FBTEST_AGAIN'))
})

test('B5 (DT) an end that is no error changes nothing: cut by a restart, the owner\'s Stop, a teardown; nor does an error after one completed turn, or in a Project from before this version', async (t) => {
  const w = await led(t)
  for (const [outcome, more] of [[O.interrupted, {}], [O.interrupted, { error: false }], [O.stopped, {}], [O.teardown, {}]]) {
    const id = await created(w)
    const before = json(project(w, id))
    await w.projectTurn(id, outcome, more)
    await w.settle(12)
    assert.equal(json(project(w, id)), before, outcome + json(more))
    assert.equal(toMain(w, id).length, 0)
  }
  const worked = await created(w)
  await w.projectTurn(worked)
  await w.settle(12)
  await failFirst(w, worked)
  assert.equal(standing(w, worked)[0], PS.active, 'after a completed turn')
  const later = await world(t, { doc: w.doc() })
  await failFirst(later, worked)
  assert.equal(standing(later, worked)[0], PS.active, 'also after a restart')
  await failFirst(w, P.own)
  assert.deepEqual([standing(w, P.own), toMain(w, P.own).length], [[PS.active, undefined], 0], 'from before this version')
})

test('B6 a completed turn of a start-failed Project makes it active without a retry and withdraws main\'s unread notice', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  await w.projectTurn(id)
  await w.settle(12)
  assert.deepEqual(standing(w, id), [PS.active, undefined])
  assert.deepEqual(deliverable(w, id).map((r) => shown(w, r)), [])
})

test('B7 the Projects and tasks under it keep their state', async (t) => {
  const w = await led(t)
  const id = await created(w)
  const child = accepted(await w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('child'), parent_project_id: id, ...BRIEF })).project.id
  const made = accepted(await w.manage(id, TB2A.tool.add, { tasks: [{ title: next('task'), ...BRIEF, ...{ status: S.blocked, block: { reason: 'fbtest', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } } } }] })).created[0].id
  const before = json([project(w, child), w.task(made)])
  await failFirst(w, id)
  assert.equal(standing(w, id)[0], PS.startFailed)
  assert.equal(json([project(w, child), w.task(made)]), before)
})

test('B8 the error reported before ensure\'s answer is settled still ends start-failed, told once', async (t) => {
  const w = await led(t)
  const gate = Promise.withResolvers()
  const member = w.core.instance.projectSessions
  const { ensure } = member
  member.ensure = async (request) => { const answer = await ensure(request); await gate.promise; return answer }
  const creating = w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('racing'), ...BRIEF })
  const seeded = fixture().projects.map((p) => p.id)
  const id = await until(() => w.projectCalls.ensure.find((c) => c.bound?.ok && !seeded.includes(c.request.projectId))?.request.projectId, 'bound')
  await failFirst(w, id)
  gate.resolve()
  await creating
  await reread(w)
  assert.deepEqual(standing(w, id), [PS.startFailed, CODE])
  assert.equal(toMain(w, id).length, 1)
})

// ------------------------------------------------------------------------- C: a 1.3.1 watch without a task session

const WATCH_TITLE = 'fbtest old timer'
const REACTION = 'fbtest call the supplier'
const newId = (prefix) => prefix + randomUUID()
/** doc with a 1.3.1 watching task of Project projectId whose timer is due soon; led: with a task session of its own. */
function armed(doc, projectId, { ledBy } = {}) {
  const at = Date.now() - 59_500
  const seeded = seedLegacyWatching(doc, { title: 'fbtest old watch', note: REACTION }, { at, newId, project: projectId })
  const { doc: next2, task } = seedArm(seeded.doc, seeded.task.id, { output: HOOK_DEF.timer(WATCH_TITLE) }, { at, newId })
  return { id: task.id, armId: task.watch.id, doc: { ...next2, tasks: next2.tasks.map((x) => (x.id === task.id && ledBy ? { ...x, taskSessionId: ledBy } : x)) } }
}
const base = () => fixture({ led: [T1.own, T1.own2, T1.sib, T1.child, T1.def] })
const fires = (w, id) => until(() => w.task(id).watch?.state === 'fired', 'the watch fires')
/** The fired watch's own notice on lane (its key ends with the arm's id). */
const fired = (list, armId) => list.filter((r) => r.key.endsWith(armId))
/** The text of that notice, read once over the manager's next turns. */
async function readsFire(w, manager, armId) {
  const got = []
  for (let i = 0; i < 3; i += 1) got.push(...fired(await w.projectTurn(manager), armId))
  assert.equal(got.length, 1, json(got.map((r) => r.text)))
  assert.equal(got[0].wake, true)
  for (const words of [WATCH_TITLE, REACTION]) assert.ok(got[0].text.includes(words), words + ': ' + got[0].text)
  // A manager starts the task's session, which reacts and arms again; it cannot arm the watch itself.
  assert.match(got[0].text, /taskboard_task\b[^.]*\bstart\b/, got[0].text)
  assert.doesNotMatch(got[0].text, /taskboard_watch_own/, got[0].text)
}

for (const [who, manager] of [['its Project session', P.own], ['main, for a Default task', P.default]]) {
  test('C1 an old watch that fires on a task without a session tells ' + who + ' once, waking, with the watch\'s text; also when it fired before a restart', async (t) => {
    const { doc, id, armId } = armed(base(), manager)
    const w = await world(t, { doc })
    await fires(w, id)
    await until(() => fired(w.io.project, armId).length > 0, 'the notice')
    await stir(w)
    assert.deepEqual([...new Set(fired(w.io.project, armId).map((r) => r.delivery.projectId))], [manager])
    await readsFire(w, manager, armId)
    const later = await world(t, { doc: w.doc() })
    await stir(later)
    assert.equal(fired(later.io.project, armId).filter((r) => !fired(w.io.project, armId).some((x) => x.key === r.key)).length, 0, 'not again under another key')
  })

  test('C2 one that fired in the earlier build, its notice stuck for the missing task session, reaches ' + who + ' once after the update', async (t) => {
    const { doc, id, armId } = armed(base(), manager, { ledBy: 'session-fishball-task-fbtest-old' })
    const old = await world(t, { doc })
    old.core.instance.boardQueue.enqueueForTask = async () => { throw Object.assign(new Error('wake-invalid'), { code: 'wake-invalid' }) }
    await fires(old, id)
    await old.settle(12)
    const stuck = clone(old.doc())
    assert.equal(Object.values(stuck.facts).filter((fact) => fact.watchId === armId && fact.recipient === 'task').length, 1, 'precondition: stuck: ' + json(stuck.facts))
    for (const task of stuck.tasks) if (task.id === id) delete task.taskSessionId
    const w = await world(t, { doc: stuck })
    await until(() => fired(w.io.project, armId).length > 0, 're-addressed', 8000)
    await readsFire(w, manager, armId)
    assert.equal(fired(w.io.task, armId).length, 0)
  })
}

test('C3 one with a task session of its own tells that session alone, as before', async (t) => {
  const { doc, id, armId } = armed(base(), P.own, { ledBy: 'session-fishball-task-fbtest-old' })
  const w = await world(t, { doc })
  await fires(w, id)
  await until(() => fired(w.io.task, armId).length > 0, 'its lane')
  await stir(w)
  assert.deepEqual([fired(w.io.task, armId).length, fired(w.io.project, armId).length], [1, 0])
})

test('C4 its Project was never started: main is told once to start it, not of the watch; after the start the Project reads the watch\'s notice once', async (t) => {
  const { doc, id, armId } = armed(unstarted('legacy', { waiting: false }), X)
  const w = await world(t, { doc })
  await fires(w, id)
  await until(() => toMain(w).length > 0, 'the notice to start it')
  await stir(w)
  assert.equal(toMain(w).length, 1)
  assert.ok(!shown(w, toMain(w)[0]).includes(WATCH_TITLE))
  accepted(await start(w, BRIEF))
  await until(() => fired(toProject(w), armId).length > 0, 'delivered after the start', 8000)
  await readsFire(w, X, armId)
})

for (const [label, meanwhile] of [
  ['armed again', (doc, id) => seedArm(doc, id, { output: HOOK_DEF.timer('fbtest new timer', 3_600_000) }, { at: Date.now(), newId }).doc],
  ['closed', (doc, id) => ({ ...doc, tasks: doc.tasks.map((x) => (x.id === id ? { ...x, status: S.dropped, closedAt: Date.now() } : x)) })],
]) {
  test('C5 a fired watch whose task was ' + label + ' before its notice was delivered is not told to anybody', async (t) => {
    const { doc, id, armId } = armed(unstarted('legacy', { waiting: false }), X)
    const w = await world(t, { doc })
    await fires(w, id)
    await w.settle(12)
    const later = await world(t, { doc: meanwhile(clone(w.doc()), id) })
    accepted(await start(later, BRIEF))
    await stir(later)
    await later.projectTurn(X)
    await stir(later)
    assert.deepEqual([...later.io.project, ...later.io.task].filter((r) => r.key.endsWith(armId) && r.handed === 'admitted').map((r) => r.text), [])
    assert.deepEqual([...later.io.project].filter((r) => r.key.endsWith(armId) && later.io.view().isCurrent(r)).map((r) => r.summary), [])
  })
}
