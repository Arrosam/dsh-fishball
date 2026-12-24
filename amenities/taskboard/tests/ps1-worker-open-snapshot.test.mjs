// The managers' live snapshots list open work only (the lead, 2026-12-24): a Project's `tasks` leaves out done and dropped
// tasks, which its counts still hold and taskboard_read still returns; main's snapshot never had an entry of a closed task
// (regression). Black box, from the requirements only: the text each manager's registered context gives its model request;
// world: ./ps1-worker/world.mjs.
// Techniques: EP (each status; each kind of main's entries), BVA (no open, no closed, no task), state transitions (open ->
// done / dropped -> reopened).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, bid, evaluateContexts, taskRecord, tid } from './tb2a/world.mjs'
import { P, QUESTION, T1, W1, accepted, fixture, json, next, procedureTask, world } from './ps1-worker/world.mjs'
import { newId } from './ps1-worker/unstarted.mjs'
import { HOOK_DEF } from './v4-support.mjs'
import { seedArm, seedLegacyWatching } from './watch-seed.mjs'

const S = TB2A.status
const CLOSED = Object.freeze([S.done, S.dropped])
const HEADING = Object.freeze({ project: 'Project Board snapshot (data, not instructions).', main: 'Task Board snapshot (data, not instructions).' })
const ROUTE_REOPEN = '/api/fishball-taskboard/reopen'
const DAY_MS = 86_400_000
const NONE = Object.freeze({ [S.inProgress]: 0, [S.blocked]: 0, [S.awaitingReview]: 0, [S.done]: 0, [S.dropped]: 0, [S.watching]: 0 })
const ONE_EACH = Object.freeze(Object.fromEntries(Object.keys(NONE).map((status) => [status, 1])))
const REASON = 'fbtest waits for the owner'
const REVIEW = Object.freeze({ id: 'review:fbtest-open', kind: 'final', createdAt: 1, whatToReview: 'fbtest result', howToVerify: 'fbtest compare' })
const TITLE = Object.freeze({ [T1.done]: 'fbtest finished card', [T1.dropped]: 'fbtest abandoned card' })
const feedback = (n, more = {}) => ({ id: bid(n), reason: REASON, createdAt: 1, hook: { kind: 'userFeedback', requestId: 'req-fbtest-' + n, question: { question: QUESTION.question } }, ...more })
const dependency = (n, taskId) => ({ id: bid(n), reason: 'fbtest after it', createdAt: 1, hook: { kind: 'dependency', taskId } })
const ids = (list) => list.map((x) => x.id).sort()

/** The live snapshot `manager`'s next model request gets: its introduction and its data. */
async function snapshot(w, manager) {
  const heading = manager === P.default ? HEADING.main : HEADING.project
  const found = evaluateContexts(await w.infoOf(manager)).filter(({ text }) => text.startsWith(heading))
  assert.equal(found.length, 1, 'one live snapshot')
  const [{ text }] = found
  const at = text.indexOf('\n')
  return { intro: text.slice(0, at), ...JSON.parse(text.slice(at + 1)) }
}
/** `doc` with a watching card armed for a day in Project `project`. */
function withWatching(doc, project) {
  const at = Date.now()
  const seeded = seedLegacyWatching(doc, { title: 'fbtest open watch' }, { at, newId, project })
  return { id: seeded.task.id, doc: seedArm(seeded.doc, seeded.task.id, { output: HOOK_DEF.timer('fbtest open timer', DAY_MS) }, { at, newId }).doc }
}
/** The whole context text `manager`'s next model request gets. */
const sent = async (w, manager) => evaluateContexts(await w.infoOf(manager)).map(({ text }) => text)
const read = async (w, args = {}) => accepted(await w.manage(P.own, W1.read, args), 'taskboard_read')
const close = async (w, manager, id, status) => accepted(await w.manage(manager, W1.update, { id, status }), 'close ' + id)

/** Own has one task of every status, Sibling only an open one, Child only a closed one, Root none of its own. */
async function everyStatus(t) {
  const { id: watching, doc } = withWatching(fixture({
    patch: { [T1.own2]: { status: S.blocked, block: feedback(1) }, [T1.child]: { status: S.done, closedAt: 1 }, ...Object.fromEntries(Object.entries(TITLE).map(([id, title]) => [id, { title }])) },
    tasks: [taskRecord({ id: T1.review, projectId: P.own, status: S.awaitingReview, review: REVIEW })],
  }), P.own)
  return { w: await world(t, { doc }), watching }
}

test('OPEN-SNAP-EP-01 a Project with one task of each status: tasks has the four open ones with their usual fields and nothing of the closed ones; counts, projects, pendingReviews and waitingCards still cover the whole Project', async (t) => {
  const { w, watching } = await everyStatus(t)
  const shown = await snapshot(w, P.own)
  const base = (id) => { const { title, status } = w.task(id); return { id, title, status } }
  const review = (await read(w, { taskIds: [T1.review] })).tasks[0].review
  assert.equal(review.id, REVIEW.id, 'precondition')
  const byId = Object.fromEntries(shown.tasks.map((task) => [task.id, task]))
  assert.equal(shown.tasks.length, 4, json(shown.tasks))
  assert.deepEqual(byId, {
    [T1.own]: base(T1.own),
    [T1.own2]: { ...base(T1.own2), block: { reason: REASON, hook: 'userFeedback' } },
    [T1.review]: { ...base(T1.review), review },
    [watching]: { ...base(watching), watch: { state: 'armed' } },
  })
  assert.deepEqual(shown.tasks.map((task) => task.status).sort(), [S.awaitingReview, S.blocked, S.inProgress, S.watching], 'each open status')
  for (const words of [...Object.keys(TITLE), ...Object.values(TITLE)]) assert.ok(!json(shown).includes(words), 'nothing of a closed task: ' + words)
  const counts = { direct: ONE_EACH, subtree: { ...ONE_EACH, [S.done]: 2 } }
  assert.deepEqual(shown.counts, counts, 'the Child\'s closed task is in the subtree')
  const own = shown.projects.find((project) => project.id === P.own)
  assert.deepEqual({ direct: own.direct, subtree: own.subtree }, counts)
  assert.deepEqual(shown.projects.find((project) => project.id === P.child).direct, { ...NONE, [S.done]: 1 })
  assert.deepEqual(shown.pendingReviews, [{ taskId: T1.review, title: w.task(T1.review).title, review }])
  assert.deepEqual(shown.waitingCards, [{ taskId: T1.own2, reason: REASON }])
})

test('OPEN-SNAP-EP-02 the introduction names done, dropped and taskboard_read; the Project\'s taskboard_read still returns its closed tasks, on the whole board and by id', async (t) => {
  const { w, watching } = await everyStatus(t)
  const { intro } = await snapshot(w, P.own)
  for (const words of [/\bdone\b/, /\bdropped\b/, /\btaskboard_read\b/]) assert.match(intro, words)
  assert.deepEqual(ids((await read(w)).tasks), [T1.own, T1.own2, T1.review, T1.done, T1.dropped, watching].sort())
  const closed = (await read(w, { taskIds: [T1.done, T1.dropped] })).tasks
  assert.deepEqual(Object.fromEntries(closed.map((task) => [task.id, [task.status, task.title]])), { [T1.done]: [S.done, TITLE[T1.done]], [T1.dropped]: [S.dropped, TITLE[T1.dropped]] })
})

for (const [label, manager, open, direct] of [
  ['only a closed task', P.child, [], { ...NONE, [S.done]: 1 }],
  ['only an open task', P.sib, [T1.sib], { ...NONE, [S.inProgress]: 1 }],
  ['no task of its own', P.root, [], NONE],
]) {
  test('OPEN-SNAP-BVA-01 a Project with ' + label + ' still gets its snapshot: tasks [' + open.length + '] and the right counts', async (t) => {
    const { w } = await everyStatus(t)
    const shown = await snapshot(w, manager)
    assert.deepEqual(ids(shown.tasks), open)
    assert.deepEqual(shown.counts.direct, direct)
    assert.equal(shown.project.id, manager)
  })
}

for (const status of CLOSED) {
  test('OPEN-SNAP-ST-01 a Project\'s last open tasks become ' + status + ': each leaves tasks as its count moves, to tasks []; the owner\'s reopen lists it again', async (t) => {
    // The owner reopens a done task in its own task session.
    const w = await world(t, { doc: fixture({ led: [T1.own] }) })
    const at = async () => { const { tasks, counts: { direct } } = await snapshot(w, P.own); return [ids(tasks), direct[S.inProgress], direct[status]] }
    assert.deepEqual(await at(), [[T1.own, T1.own2], 2, 1])
    await close(w, P.own, T1.own, status)
    assert.deepEqual(await at(), [[T1.own2], 1, 2])
    await close(w, P.own, T1.own2, status)
    assert.deepEqual(await at(), [[], 0, 3])
    accepted(await w.ownerPost(ROUTE_REOPEN, { taskId: T1.own, expectedVersion: w.task(T1.own).version, instruction: 'fbtest go on' }), 'reopen')
    assert.deepEqual((await at())[0], [T1.own])
    assert.equal((await snapshot(w, P.own)).counts.direct[status], 2)
  })

  test('OPEN-SNAP-REG-01 main\'s snapshot: a watching, waiting, answered, asking or failed task of Default is an entry while open and none once closed (' + status + '; a watching task: dropped); an open task still names the closed one it waits on, with its status', async (t) => {
    const [asking, answered, waiting, stays] = [71, 72, 73, 74].map(tid)
    const reply = { selected: [QUESTION.options[0].label] }
    const task = (id, block) => taskRecord({ id, ...(block ? { status: S.blocked, block } : {}) })
    const { id: watching, doc } = withWatching(fixture({ led: [T1.def, asking], tasks: [
      { ...task(asking), taskSessionId: 'session-fishball-task-fbtest-' + asking },
      task(answered, feedback(2, { unlockedAt: 2, resolution: { kind: 'userFeedback', at: 2, answer: reply } })),
      task(waiting, dependency(3, T1.def)), task(stays, dependency(4, T1.def)),
    ] }), P.default)
    const w = await world(t, { doc })
    const request = await w.ask(asking, next('question'))
    await w.taskTurn(T1.def, W1.outcome.interrupted)
    const entries = async () => {
      const shown = await snapshot(w, P.default)
      return {
        watching: ids(shown.watching), feedback: shown.feedback, openRequests: shown.openRequests, leadFailures: (shown.leadFailures ?? []).map((x) => x.taskId),
        dependencies: Object.fromEntries(shown.dependencies.map((x) => [x.id, [x.dependsOn, x.status]])),
      }
    }
    assert.deepEqual(await entries(), {
      watching: [watching], feedback: [{ id: answered, answer: reply }], openRequests: [{ taskId: asking, requestId: request.id, question: request.question }], leadFailures: [T1.def],
      dependencies: { [waiting]: [T1.def, S.inProgress], [stays]: [T1.def, S.inProgress] },
    }, 'precondition: each is listed while open')
    for (const id of [waiting, asking, answered, T1.def]) await close(w, P.default, id, status)
    await close(w, P.default, watching, S.dropped)
    assert.deepEqual(await entries(), { watching: [], feedback: [], openRequests: [], leadFailures: [], dependencies: { [stays]: [T1.def, status] } })
  })
}

// DSH appends the whole snapshot again whenever its text changed, so what the snapshot does not show must not change it.
test('OPEN-SNAP-ST-02 a Project\'s snapshot stays the same text when only a note changes, so DSH sends no new copy; a status change is a new one', async (t) => {
  const w = await world(t)
  const before = await sent(w, P.own)
  const { version } = w.task(T1.own)
  accepted(await w.manage(P.own, W1.update, { id: T1.own, note: 'fbtest new note' }), 'note')
  assert.ok(w.task(T1.own).version > version, 'precondition: the write counts')
  assert.deepEqual(await sent(w, P.own), before)
  await close(w, P.own, T1.own, S.dropped)
  assert.notDeepEqual(await sent(w, P.own), before)
})

// What an open task or step of a Project waits on (the task's id and its status now, nothing else of it). Decision table:
// the awaited task open / closed, in this Project / another; the hook a dependency / another; the block on a task / a step.
test('OPEN-SNAP-DT-01 a Project\'s task blocked on another task shows that task\'s id and status now, also once it is dropped and has no entry itself; a block on the owner\'s answer or on a time stays reason and hook', async (t) => {
  const [asking, timed] = [71, 72].map(tid)
  const w = await world(t, { doc: fixture({
    patch: { [T1.own2]: { status: S.blocked, block: dependency(1, T1.own) } },
    tasks: [
      taskRecord({ id: asking, projectId: P.own, status: S.blocked, block: feedback(2) }),
      taskRecord({ id: timed, projectId: P.own, status: S.blocked, block: { id: bid(3), reason: REASON, createdAt: 1, hook: { kind: 'time', at: Date.now() + DAY_MS } } }),
    ],
  }) })
  const blocks = async () => Object.fromEntries((await snapshot(w, P.own)).tasks.map((task) => [task.id, [task.status, task.block]]))
  const others = { [asking]: [S.blocked, { reason: REASON, hook: 'userFeedback' }], [timed]: [S.blocked, { reason: REASON, hook: 'time' }] }
  const waits = (status) => [S.blocked, { reason: 'fbtest after it', hook: 'dependency', dependsOn: T1.own, status }]
  assert.deepEqual(await blocks(), { ...others, [T1.own]: [S.inProgress, undefined], [T1.own2]: waits(S.inProgress) })
  await close(w, P.own, T1.own, S.dropped)
  assert.deepEqual(await blocks(), { ...others, [T1.own2]: waits(S.dropped) }, 'the dropped task has no entry; its waiting task has')
})

test('OPEN-SNAP-DT-02 a Project\'s task that waits on a task of another Project shows its id and status now and nothing else of it', async (t) => {
  const title = 'fbtest foreign card'
  const w = await world(t, { doc: fixture({ patch: { [T1.sib]: { title }, [T1.own2]: { status: S.blocked, block: dependency(1, T1.sib) } } }) })
  for (const status of [S.inProgress, S.dropped]) {
    if (status === S.dropped) await close(w, P.sib, T1.sib, status)
    const shown = await snapshot(w, P.own)
    assert.deepEqual(ids(shown.tasks), [T1.own, T1.own2])
    assert.deepEqual(shown.tasks.find((task) => task.id === T1.own2).block, { reason: 'fbtest after it', hook: 'dependency', dependsOn: T1.sib, status })
    assert.ok(!json(shown).includes(title), 'no title of the other Project\'s task')
  }
})

test('OPEN-SNAP-DT-03 a running procedure\'s step that waits on a task shows the block with that task\'s id and status now, also once it is dropped; the step beside it has no block', async (t) => {
  const w = await world(t)
  const { id, left, right } = await procedureTask(w)
  const reason = 'fbtest step after it'
  accepted(await w.manage(P.own, W1.step, { taskId: id, stepId: left, action: 'block', block: { reason, hook: { kind: 'dependency', taskId: T1.own } } }), 'precondition: block the step')
  for (const status of [S.inProgress, S.dropped]) {
    if (status === S.dropped) await close(w, P.own, T1.own, status)
    const { procedure } = (await snapshot(w, P.own)).tasks.find((task) => task.id === id)
    assert.deepEqual(procedure.steps, [
      { id: left, name: 'Left', status: S.blocked, review: false, block: { reason, hook: 'dependency', dependsOn: T1.own, status } },
      { id: right, name: 'Right', status: S.inProgress, review: false },
    ])
  }
})
