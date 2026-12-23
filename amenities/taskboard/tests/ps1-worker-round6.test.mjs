// Round 6 (2026-12-23): the review and the live run of c2168c123, written from the required behaviour. S1 a Project that never
// starts is told of three times in a row at most; S2 a fired old watch is its task session's once there is one; S4 facts of an
// unstarted Project wait untried and go at once; S5 one "go on" counts; S6 main's live board names the Projects to start; S10 a
// first turn that ends while the Project is being deleted; F2 a worker's turn that was cut says so; R8-* the review's section 8.
// World: ./ps1-worker/world.mjs; fixtures and readers: ./ps1-worker/unstarted.mjs.
// Techniques: BVA (3 notices), state transition, decision table (who starts x what fails), EP (how a worker's turn ended).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, evaluateContexts, projectRecord } from './tb2a/world.mjs'
import { BRIEF, CODE, ERROR, ROUTE, SEEDED, UNSTARTED, WATCH_TITLE, X, XT, X_NAME, armed, base, created, deliverable, failFirst, fired, fires, led, project, reread, shown, standing, start, startArgs, stir, toMain, toProject, unstarted } from './ps1-worker/unstarted.mjs'
import { P, T1, TARGET, W1, accepted, clone, fixture, json, next, until, world } from './ps1-worker/world.mjs'

const A = W1.action
const S = TB2A.status
const PS = TB2A.session.status
const O = W1.outcome
const MOST = 3
const WORKER = 'session-fbtest-round6-worker'
/** A task that needs nobody now. */
const QUIET = Object.freeze({ status: S.blocked, block: { id: 'block:fbtest', reason: 'fbtest', hook: { kind: 'time', at: 4_070_908_800_000 } } })
const keysOf = (records) => new Set(records.map((r) => r.key)).size
const STARTERS = Object.freeze({ main: (w, id, args = {}) => start(w, args, id), 'the owner': (w, id, args = {}) => w.ownerPost(ROUTE.start, { projectId: id, ...args }) })

// ------------------------------------------------------------------------------- S1: three failed starts in a row

for (const [who, starts] of Object.entries(STARTERS)) {
  test('S1a a Project whose first turn fails again and again, ' + who + ' starting it each time: main is told three times, then no more; the page keeps the reason and Retry start still works', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    for (let i = 0; i < 7; i += 1) {
      await failFirst(w, id)
      await w.projectTurn(P.default)
      if (i < 6) accepted(await starts(w, id), 'start ' + i)
    }
    assert.equal(keysOf(toMain(w, id)), MOST)
    assert.deepEqual(standing(w, id), [PS.startFailed, CODE])
    accepted(await starts(w, id), 'it can still be started')
  })

  test('S1b a start that itself fails again and again, ' + who + ' starting it, with a task waiting below: main is told three times at most', async (t) => {
    const w = await world(t, { doc: unstarted('legacy') })
    await until(() => toMain(w).length > 0, 'told that it was never started')
    w.planEnsure(() => ({ reject: CODE }))
    for (let i = 0; i < 7; i += 1) {
      await w.projectTurn(P.default)
      await starts(w, X, i === 0 ? BRIEF : {})
      await w.port().projectWaiting({ projectId: X })
      await stir(w)
    }
    assert.ok(keysOf(toMain(w)) <= MOST + 1, 'one for never started, then three failed starts: ' + keysOf(toMain(w)))
    assert.ok(keysOf(toMain(w)) >= MOST, String(keysOf(toMain(w))))
    assert.deepEqual(standing(w, X), [PS.startFailed, CODE])
    const before = keysOf(toMain(w))
    const later = await world(t, { doc: w.doc(), member: (core) => ({ ...core, projectSessions: { ...core.projectSessions, ensure: async () => { throw Object.assign(new Error('fbtest'), { code: CODE }) } } }) })
    await later.port().projectWaiting({ projectId: X })
    await reread(later)
    assert.equal(keysOf([...toMain(w), ...toMain(later)]), before, 'nor after a restart')
  })
}

test('S1c a notice told again because main was stopped before reading it is the same notice: two more failed starts are still told', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  const [unread] = deliverable(w, id)
  unread.handed = 'dismissed'
  await w.io.view().settle(unread, 'dismissed')
  await stir(w)
  for (let i = 0; i < 5; i += 1) {
    await w.projectTurn(P.default)
    accepted(await start(w, {}, id))
    await failFirst(w, id)
  }
  assert.equal(keysOf(toMain(w, id)), MOST + 1)
})

test('S1d the first completed turn counts anew: a later failed start of that Project is told again', async (t) => {
  const w = await led(t)
  const id = await created(w)
  for (let i = 0; i < 5; i += 1) { await failFirst(w, id); await w.projectTurn(P.default); accepted(await start(w, {}, id)) }
  assert.equal(keysOf(toMain(w, id)), MOST, 'precondition: at the limit')
  await w.projectTurn(id)
  await w.settle(12)
  // Its brief was never reported taken in, so a re-attach asks core once more; that start fails.
  w.planEnsure((request) => (request.projectId === id ? { reject: CODE } : {}))
  await reread(w)
  assert.equal(standing(w, id)[0], PS.startFailed, 'precondition: failed again')
  assert.equal(keysOf(toMain(w, id)), MOST + 1)
})

// ----------------------------------------------------------------------------- S2: the fired watch goes to its session

for (const [who, manager] of [['its Project', P.own], ['main', P.default]]) for (const read of [true, false]) {
  test('S2 an old watch fired on a task without a session, ' + who + ' ' + (read ? 'read' : 'has not read') + ' the notice; once the task has a session that session hears of the fire with its own options, once, and the manager is not reminded', async (t) => {
    const { doc, id, armId } = armed(base(), manager)
    const w = await world(t, { doc })
    await fires(w, id)
    await until(() => fired(w.io.project, armId).length > 0, 'the manager is told')
    if (read) assert.equal(fired(await w.projectTurn(manager), armId).length, 1, 'precondition: read')
    accepted(await w.act(manager, A.start, { taskId: id }))
    await until(() => w.io.task.some((r) => r.delivery.taskId === id && r.wake), 'the task session is told')
    await w.settle(12)
    const got = (await w.taskTurn(id)).filter((r) => r.wake)
    assert.equal(got.length, 1, json(got.map((r) => r.text)))
    for (const part of [WATCH_TITLE, 'fired', 'taskboard_watch_own']) assert.ok(got[0].text.includes(part), part + ': ' + got[0].text)
    const later = []
    for (let i = 0; i < 5; i += 1) later.push(...await w.projectTurn(manager))
    assert.deepEqual(later.filter((r) => r.wake && r.text.includes(id)).map((r) => r.text), [], 'the manager hears no more')
  })
}

// --------------------------------------------------------------------------------- S4: untried, then delivered at once

for (const [label, status] of Object.entries(UNSTARTED)) {
  test('S4 while a ' + label + ' Project needs a start its facts are not even tried, however long; right after the start they go; another Project\'s are not held up', async (t) => {
    const w = await world(t, { doc: unstarted(status) })
    await until(() => toMain(w).length > 0, 'main is told')
    for (let i = 0; i < 3; i += 1) await reread(w)
    const triedFor = (id) => w.queueCalls.enqueueForProject.filter((call) => call.projectId === id).length
    assert.equal(triedFor(X), 0, 'not tried')
    accepted(await w.ownerPost(ROUTE.drop, { taskId: T1.own2, expectedVersion: w.task(T1.own2).version }))
    await until(() => toProject(w, P.own).some((r) => json(r).includes(T1.own2)), 'another Project gets its own at once', 1_000)
    accepted(await start(w, startArgs(status)))
    await until(() => toProject(w).some((r) => r.wake && json(r).includes(XT)), 'delivered at once', 1_500)
  })
}

// -------------------------------------------------------------------------------------------- S5: one "go on" counts

test('S5 of several "go on" notices only the newest is current; the Project reads one, and once it completed a turn none is', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  for (let i = 0; i < 4; i += 1) { await failFirst(w, id); accepted(await start(w, {}, id)); await w.settle(12) }
  const all = toProject(w, id).filter((r) => r.wake)
  assert.equal(all.length, 4, 'precondition: one per retry')
  const view = w.io.view()
  assert.deepEqual(all.map((r) => [view.isCurrent(r), view.isObsolete(r)]), [[false, true], [false, true], [false, true], [true, false]])
  assert.equal((await w.projectTurn(id)).filter((r) => r.wake).length, 1)
  await w.settle(12)
  assert.deepEqual(all.map((r) => w.io.view().isCurrent(r)), [false, false, false, false], 'after a completed turn')
})

// ------------------------------------------------------------------------------------- S6: the Projects to start

const toStart = async (w) => { const text = evaluateContexts(await w.infoOf(P.default)).map((c) => c.text).join('\n'); const found = text.match(/\{"watching".*\}/); return found ? JSON.parse(found[0]).projectsToStart : undefined }

test('S6 main\'s live board lists a Project that failed to start, with its code, and a never started one once main was told of it; it wakes nobody, and they are gone when started, archived or deleted', async (t) => {
  let archivedNow = false
  const w = await world(t, { doc: unstarted(PS.startFailed, { waiting: false }), member: (core) => ({ ...core, projectSessions: { ...core.projectSessions, archived: (id) => archivedNow && id === X } }) })
  await stir(w)
  assert.deepEqual(await toStart(w), [{ projectId: X, name: X_NAME, code: SEEDED }])
  assert.equal(toMain(w).length, 0, 'no wake')
  archivedNow = true
  assert.deepEqual((await toStart(w)) ?? [], [], 'archived')
  archivedNow = false
  accepted(await start(w))
  assert.deepEqual((await toStart(w)) ?? [], [], 'started')
  const never = await world(t, { doc: unstarted('legacy', { waiting: false }) })
  await stir(never)
  assert.deepEqual((await toStart(never)) ?? [], [], 'never started, main not told')
  await never.port().projectWaiting({ projectId: X })
  await stir(never)
  await never.projectTurn(P.default)
  assert.deepEqual(await toStart(never), [{ projectId: X, name: X_NAME }], 'told, and read')
  const preview = accepted(await never.ownerPost(ROUTE.remove, { id: X }))
  accepted(await never.ownerPost(ROUTE.remove, { id: X, confirm_token: preview.preview.confirm_token }))
  assert.deepEqual((await toStart(never)) ?? [], [], 'deleted')
})

for (const read of [false, true]) {
  test('S6b main ' + (read ? 'read' : 'had not read') + ' the start notice when its Project was archived; unarchived, something waiting tells it ' + (read ? 'nothing: this situation was told' : 'once, and it does not count toward the three'), async (t) => {
    let archivedNow = false
    const w = await world(t, { doc: unstarted(PS.startFailed, { waiting: false }), member: (core) => ({ ...core, projectSessions: { ...core.projectSessions, archived: (id) => archivedNow && id === X } }) })
    const waits = async () => { accepted(await w.port().projectWaiting({ projectId: X })); await stir(w) }
    await waits()
    assert.equal(keysOf(toMain(w)), 1, 'precondition: told')
    if (read) await w.projectTurn(P.default)
    archivedNow = true
    accepted(await w.manage(P.own, W1.update, { id: T1.own, note: 'fbtest while archived' }))
    await stir(w)
    assert.equal(deliverable(w).length, 0, 'nothing waits for main while it is archived')
    archivedNow = false
    for (let i = 0; i < 3; i += 1) await waits()
    const got = (await w.projectTurn(P.default)).filter((r) => r.text.includes(X))
    assert.equal(got.length, read ? 0 : 1, json(got.map((r) => r.text)))
    if (read) return
    // Two more failed starts in a row are still told, and no third.
    w.planEnsure(() => ({ reject: CODE }))
    for (let i = 0; i < 5; i += 1) { await w.ownerPost(ROUTE.start, { projectId: X }); await stir(w); await w.projectTurn(P.default) }
    assert.equal(keysOf(toMain(w)), MOST + 1, 'three given, and the withdrawn one')
  })
}

// --------------------------------------------------------------------------------- S10: while it is being deleted

/** The deletion of Project id held at core's archive, to be refused there. */
async function heldDeletion(t, w, id) {
  const gate = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const member = w.core.instance.projectSessions
  const { archive } = member
  member.archive = async () => { entered.resolve(); await gate.promise; return { ok: false, code: 'fbtest-archive-refused' } }
  const preview = accepted(await w.ownerPost(ROUTE.remove, { id }), 'preview')
  const deleting = w.ownerPost(ROUTE.remove, { id, confirm_token: preview.preview.confirm_token })
  await entered.promise
  return { deleting, fail: async () => { gate.resolve(); const out = await deleting; member.archive = archive; await w.settle(12); return out } }
}

test('S10a a first turn that completes while its Project\'s deletion is running, which then fails: the Project counts as started, a later error is no failed start', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  const held = await heldDeletion(t, w, id)
  await w.projectTurn(id)
  await w.settle(12)
  assert.equal((await held.fail()).ok, false, 'precondition: the deletion failed')
  await stir(w)
  assert.ok(project(w, id), 'precondition: it is still there')
  await failFirst(w, id)
  await stir(w)
  assert.deepEqual([standing(w, id)[0], toMain(w, id).length], [PS.active, 0])
})

test('S10b a first turn that ends with an error then: start-failed afterwards, with its code, told once', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  const held = await heldDeletion(t, w, id)
  await failFirst(w, id)
  assert.equal((await held.fail()).ok, false)
  await stir(w)
  assert.deepEqual(standing(w, id), [PS.startFailed, CODE])
  assert.equal(keysOf(toMain(w, id)), 1)
})

test('S10c the rest of the write such a turn end makes is not lost: what another task needs is told as usual', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  const { id: request, question } = await w.ask(T1.own)
  const held = await heldDeletion(t, w, id)
  await w.projectTurn(id)
  await w.taskTurn(T1.own2)
  const read = (await w.projectTurn(P.own)).filter((r) => r.text.includes(question))
  assert.equal(read.length, 1, 'told during the deletion')
  accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: request, text: 'fbtest ok' }))
  await held.fail()
  assert.ok((await w.taskTurn(T1.own2)).some((r) => r.wake), 'followed up as usual')
})

// ------------------------------------------------------------------------------------- F2: a worker's turn that was cut

/** The connector's own words for each end (dsh-connector wire/constants.js STOP_TEXT), the first as a connector before 2026-12-23 said it. */
const ENDS = Object.freeze([
  ['cut by a restart, told by an older connector', { outcome: 'stopped', stop: { kind: 'aborted', message: 'the turn was cancelled (disposed)' } }, true],
  ['cut by a restart or a crash', { outcome: 'stopped', stop: { kind: 'interrupted', message: 'the turn was interrupted: its DSH stopped or restarted, and it did not finish' } }, true],
  ['stopped by the owner', { outcome: 'stopped', stop: { kind: 'aborted', message: 'the turn was cancelled (user)' } }, false, 'the turn was cancelled (user)'],
  ['failed', { outcome: 'stopped', stop: { kind: 'error', message: 'QUOTA: fbtest used up' } }, false, 'QUOTA: fbtest used up'],
  ['completed', { outcome: 'completed', finalMessage: { text: 'fbtest all done', truncated: false } }, false, 'fbtest all done'],
])
async function returns(w, payload) {
  const source = { targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, serverName: TARGET.serverName, name: TARGET.name }
  const event = { source, eventId: next('event'), mailboxGeneration: 'fbtest-mailbox', sequence: 1, type: 'turn-finished', at: Date.now(), sourceSessionId: WORKER, correlationId: null, payload: { sessionId: WORKER, ...payload }, payloadDigest: 'fbtest-digest' }
  const { handler } = w.state.intercepts.filter(({ registration }) => registration.types.includes(event.type) && (registration.filter?.(event) ?? true))[0]
  await handler(event, { accept: async () => true, commit: async (send) => send(), release: async () => true })
  await w.settle(12)
}
for (const [label, payload, cut, words] of ENDS) for (const own of [true, false]) {
  test('F2 a worker\'s turn ' + label + ': what ' + (own ? 'its task session\'s follow-up' : 'the manager\'s notice') + ' says of it ' + (cut ? 'is that the last turn was interrupted and did not finish' : 'keeps its words and claims no interruption'), async (t) => {
    const w = own ? await led(t) : await world(t)
    await w.worker(T1.own, WORKER, 'running')
    await returns(w, payload)
    await w.setWorker(WORKER, 'idle')
    let text
    if (own) { await w.taskTurn(T1.own); text = (await w.taskTurn(T1.own)).filter((r) => r.text.includes(WORKER)).map((r) => r.text).join('\n') }
    else text = (await w.projectTurn(P.own)).filter((r) => !r.wake && r.text.includes(WORKER)).map((r) => r.text).join('\n')
    assert.ok(text, 'precondition: told of the worker')
    if (cut) {
      assert.match(text, /\binterrupt/i, text)
      assert.match(text, /\b(?:did not|didn't|not) finish/i, text)
    } else {
      assert.ok(text.includes(words), text)
      assert.doesNotMatch(text, /\binterrupted\b|\bdid not finish\b/i, text)
    }
  })
}

test('F2b after Fishball restarted, the follow-up that recovers a task session says at each idle work session that a turn running then was interrupted and did not finish; not at a running one, nor in the follow-ups of its later turns', async (t) => {
  const first = await led(t)
  await first.worker(T1.own, WORKER, 'idle')
  await first.taskTurn(T1.own)
  const [record] = first.deliverable(first.io.task, (r) => r.delivery.taskId === T1.own && r.wake)
  record.handed = 'admitted'
  await first.io.view().settle(record, 'admitted')
  // The worker is idle from the start: its DSH lists it so before the board looks for the first time.
  const idle = { sessionId: WORKER, title: 'fbtest worker', workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: false }
  const w = await world(t, { doc: first.doc(), member: (core) => ({
    ...core,
    boardQueue: { ...core.boardQueue, open: async () => ({ ...await core.boardQueue.open(), taskRecoverable: () => true }) },
    bridge: (...args) => { const link = core.bridge(...args); return { ...link, call: async (op, payload) => (op === 'sessions_list' ? { ok: true, sessions: [idle] } : link.call(op, payload)) } },
  }) })
  await w.observe()
  await w.settle(20)
  const lineOf = (got) => got.filter((r) => r.wake).flatMap((r) => r.text.split('\n')).find((line) => line.includes(WORKER))
  const recovery = lineOf(await w.taskTurn(T1.own))
  assert.ok(recovery, 'precondition: the recovery names the worker: ' + json(w.io.task.map((r) => r.text)))
  assert.match(recovery, /\binterrupted\b[^.]*\bdid not finish\b/)
  assert.match(recovery, /restarted/i)
  const later = lineOf(await w.taskTurn(T1.own))
  assert.ok(later, 'precondition: a later follow-up names it')
  assert.doesNotMatch(later, /restarted/i)
})

// ------------------------------------------------------------------------------------- R8: the review's section 8

test('R8-4 the first turn failed, then the owner writes in that session and it fails again: no second notice, the first reason stays', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  await w.projectTurn(P.default)
  await failFirst(w, id, { error: true, errorCode: 'FBTEST_SECOND' })
  await stir(w)
  assert.deepEqual([keysOf(toMain(w, id)), standing(w, id)], [1, [PS.startFailed, CODE]])
})

test('R8-5 an explicit start that fails for the same reason is a new situation: told once more', async (t) => {
  const w = await world(t, { doc: unstarted('legacy', { waiting: false }) })
  w.planEnsure(() => ({ reject: CODE }))
  await w.ownerPost(ROUTE.start, { projectId: X, ...BRIEF })
  await until(() => toMain(w).length > 0, 'the first')
  await w.projectTurn(P.default)
  await w.ownerPost(ROUTE.start, { projectId: X })
  await stir(w)
  assert.equal(keysOf(toMain(w)), 2)
})

test('R8-6 a never started Project started with a brief whose first turn fails is a failed start', async (t) => {
  const w = await world(t, { doc: unstarted('legacy', { waiting: false }) })
  accepted(await start(w, BRIEF))
  await failFirst(w, X)
  assert.deepEqual([standing(w, X), keysOf(toMain(w))], [[PS.startFailed, CODE], 1])
})

test('R8-7 while a Project is being deleted, something waiting for it tells nobody, and the rest of the board is written as usual', async (t) => {
  const w = await world(t, { doc: unstarted(PS.startFailed) })
  await w.worker(XT, WORKER, 'idle')
  await until(() => Object.values(w.doc().facts).some((fact) => fact.projectId === X && fact.wake), 'something waits for it')
  // Its session never ran, so core has nothing to archive: the deletion waits for the task's worker instead.
  const gate = Promise.withResolvers()
  const entered = Promise.withResolvers()
  w.io.stopPlan.set(WORKER, () => { entered.resolve(); return gate.promise })
  const preview = accepted(await w.ownerPost(ROUTE.remove, { id: X }), 'preview')
  const deleting = w.ownerPost(ROUTE.remove, { id: X, confirm_token: preview.preview.confirm_token })
  await entered.promise
  // As after main's own failed start: what waits has not been told of yet.
  w.seed((doc) => { delete doc.projects.find((p) => p.id === X).startNotice })
  const before = keysOf(toMain(w))
  accepted(await w.manage(P.own, W1.update, { id: T1.own, note: 'fbtest during' }), 'another write')
  await w.port().projectWaiting({ projectId: X })
  await stir(w)
  assert.deepEqual([keysOf(toMain(w)), w.task(T1.own).note], [before, 'fbtest during'])
  gate.resolve()
  accepted(await deleting, 'the deletion')
})

test('R8-8 only something that wakes nobody waits, a worker\'s report: main is not told', async (t) => {
  const doc = unstarted(PS.startFailed)
  Object.assign(doc.tasks.find((x) => x.id === XT), QUIET)
  const w = await world(t, { doc })
  await w.worker(XT, WORKER, 'idle')
  await returns(w, { outcome: 'completed', finalMessage: { text: 'fbtest report', truncated: false } })
  assert.ok(json(w.doc().facts).includes('fbtest report'), 'precondition: it waits')
  await stir(w)
  assert.equal(toMain(w).length, 0)
})

test('R8-9a an ordinary failed start of a Project that had its brief, started again with success: no "go on"', async (t) => {
  const doc = unstarted(PS.startFailed, { waiting: false })
  const record = doc.projects.find((p) => p.id === X)
  delete record.firstTurn
  record.projectHandoff = { requestId: record.projectHandoff.requestId, state: 'admitted', lastError: SEEDED }
  const w = await world(t, { doc, member: (core) => ({ ...core, projectSessions: { ...core.projectSessions, async ensure(request) { const out = await core.projectSessions.ensure(request); return { ...out, admitted: true, state: 'admitted' } } } }) })
  await w.settle(12)
  if (project(w).projectSessionStatus !== PS.active) accepted(await start(w))
  await stir(w)
  assert.equal(standing(w, X)[0], PS.active)
  assert.deepEqual(toProject(w).map((r) => r.summary), [])
})

test('R8-9b core reporting the brief taken in twice in one retry brings one "go on"', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  accepted(await start(w, {}, id))
  const { brief, projectSessionId } = project(w, id)
  for (let i = 0; i < 2; i += 1) await w.port().projectBriefAdmitted({ projectId: id, sessionId: projectSessionId, messageId: brief.messageId })
  await w.settle(12)
  assert.equal(toProject(w, id).filter((r) => r.wake).length, 1)
})

test('R8-9c a retry whose brief was not taken in before runs by its brief: core reporting it taken in afterwards brings no "go on"', async (t) => {
  const w = await led(t)
  const id = await created(w)
  await failFirst(w, id)
  accepted(await start(w, {}, id))
  assert.equal(project(w, id).projectHandoff.state, 'queued', 'precondition')
  const { brief, projectSessionId } = project(w, id)
  await w.port().projectBriefAdmitted({ projectId: id, sessionId: projectSessionId, messageId: brief.messageId })
  await w.settle(12)
  assert.equal(project(w, id).projectHandoff.state, 'admitted')
  assert.deepEqual(toProject(w, id).map((r) => r.summary), [])
})

test('R8-10 the late withdrawal of an older notice does not touch the newer one, nor is anything told again', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  const [old] = toMain(w, id)
  accepted(await start(w, {}, id))
  await failFirst(w, id, { error: true, errorCode: 'FBTEST_SECOND' })
  const before = keysOf(toMain(w, id))
  assert.equal(before, 2, 'precondition')
  old.handed = 'dismissed'
  await w.io.view().settle(old, 'dismissed')
  await stir(w)
  assert.equal(keysOf(toMain(w, id)), before)
  assert.deepEqual(deliverable(w, id).map((r) => shown(w, r).includes('FBTEST_SECOND')), [true])
})

for (const [who, manager] of [['its Project', P.own], ['main', P.default]]) {
  test('R8-12 an old watch fires while a worker runs on its task without a session: ' + who + ' gets one notice, also when the worker goes idle', async (t) => {
    const { doc, id, armId } = armed(base(), manager)
    const w = await world(t, { doc })
    await w.worker(id, WORKER, 'running')
    await fires(w, id)
    await until(() => fired(w.io.project, armId).length > 0, 'the notice')
    await w.setWorker(WORKER, 'idle')
    await stir(w)
    await w.observe()
    const got = (await w.projectTurn(manager)).filter((r) => r.wake && r.text.includes(id))
    assert.deepEqual(got.map((r) => r.key.endsWith(armId)), [true], json(got.map((r) => r.text)))
  })
}
