// Any Project can be archived, whatever its tasks do (owner, 2026-12-24), written by the test subagent from the requirements
// only: its sub-Projects go along in one core call, its tasks' sessions and work sessions are stopped and nothing reaches them
// until the restore, which tells each task that has something to do once. Main path; what the owner or the parent may archive is
// project-reclaim.test.mjs, the model's question to the owner project-archive-ask.test.mjs.
// World: ./project-archive/world.mjs. Techniques: decision table (kind of task x told at the restore), state transition (archived
// -> restarted -> restored; along / earlier alone), EP (stops that fail, starts the archive meets).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { P, QUESTION, T1, TARGET, W1, accepted, ensured, holdEnsures, json, next, refused, sessionsOf, until, withWords, work } from './ps1-worker/world.mjs'
import { viewOf } from './script-watch/world.mjs'
import { LED, ROUTE, aboutProject, archive, archiveWorld, current, natively, restores } from './project-archive/world.mjs'

const S = TB2A.status
const O = W1.outcome
const WORKER = 'session-fbtest-archive-any'
const REVIEW = Object.freeze({ whatToReview: 'fbtest what', howToVerify: 'fbtest how' })
const WATCH = Object.freeze({ prompt: 'fbtest look', everyMinutes: 60 })
/** Long enough for the archive to come first. */
const HOOK_MS = 1_200
const ID = T1.own
const change = async (w, id, args, manager = P.own) => accepted(await w.manage(manager, W1.update, { id, ...args }), json(args))
const blockedOn = (hook) => (w) => change(w, ID, { status: S.blocked, block: { reason: 'fbtest wait', hook: hook() } })
const unlocked = (w) => until(() => w.task(ID).block?.unlockedAt, 'the hook resolves')
const message = next('a message its session has not read')
const feedback = next('send back')

/**
 * The task before the archive (`before` may answer another id) and what happens meanwhile (`during`). `told`: how many messages of
 * the restore it gets; `held`: words that wait for the restore; `stays`: still stopped after it; `ownWakes`: all that wakes it then.
 */
const TASKS = Object.freeze({
  'running, with a work session at work': { before: (w) => w.worker(ID, WORKER, 'running'), workers: [WORKER], told: 1, ownWakes: 1 },
  'in progress and idle, a message of its manager unread': { before: async (w) => accepted(await w.act(P.own, W1.action.message, { taskId: ID, text: message })), told: 1, held: message },
  'awaiting review': { before: (w) => change(w, ID, { status: S.awaitingReview, review: REVIEW }), told: 0, ownWakes: 0 },
  'awaiting review and sent back meanwhile': {
    before: (w) => change(w, ID, { status: S.awaitingReview, review: REVIEW }),
    during: async (w) => { accepted(await w.ownerPost(ROUTE.sendBack, { taskId: ID, reviewId: w.task(ID).review.id, feedback })); assert.equal(w.task(ID).status, S.inProgress, 'stored') },
    told: 1, held: feedback,
  },
  'blocked on a time that does not come': { before: blockedOn(() => ({ kind: 'time', at: '2099-01-01T00:00:00Z' })), told: 0, ownWakes: 0 },
  'blocked on a time that comes meanwhile': { before: blockedOn(() => ({ kind: 'time', at: new Date(Date.now() + HOOK_MS).toISOString() })), during: unlocked, told: 1 },
  'blocked on a task of another Project, done meanwhile': { before: blockedOn(() => ({ kind: 'dependency', taskId: T1.sib })), during: async (w) => { await change(w, T1.sib, { status: S.done }, P.sib); await unlocked(w) }, told: 1 },
  'blocked on the owner, who answers its card meanwhile': { before: blockedOn(() => ({ kind: 'userFeedback', question: QUESTION })), during: async (w) => { await w.ownerAnswers(); await unlocked(w) }, told: 1, held: QUESTION.options[0].label },
  'a watching task': { before: async (w) => accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [{ kind: 'watching', watch: WATCH }] })).created[0].id, unled: true, told: 0 },
  'only waiting for the watch its own session set': { before: async (w) => { accepted(await w.own(ID, 'taskboard_watch_own', { taskId: ID, watch: WATCH })) }, told: 0, ownWakes: 0 },
  'stopped by its manager': { before: async (w) => { accepted(await w.act(P.own, W1.action.stop, { taskId: ID })) }, stays: true, told: 0 },
  'stopped by the owner': { before: async (w) => { await w.taskTurn(ID, O.stopped) }, stays: true, told: 0 },
  'without a session': { led: LED.filter((id) => id !== ID), before: async () => {}, unled: true, told: 0 },
})
for (const [kind, { led, before, workers = [], during, unled = false, told, held, stays = false, ownWakes }] of Object.entries(TASKS)) {
  test('ARCHIVE-TASK-DT a task ' + kind + ': its status stays, it is held as a stopped one and nobody hears of it; restored it is told ' + (told ? 'once' : 'nothing') + (held ? ' and gets what was held' : '') + (stays ? ', and stays stopped' : ''), async (t) => {
    const w = await archiveWorld(t, { led })
    const made = await before(w)
    const id = kind === 'a watching task' ? made : ID
    const { status } = w.task(id)
    const managers = () => [P.own, P.root, P.default].map((manager) => w.managerLane(manager, id).filter((r) => r.wake).length)
    const [heard, { tasks: stopped, workers: ended }] = [managers(), w.stops()]
    await archive(w, P.own, { cut: unled ? [] : [id] })
    assert.deepEqual([w.archived(P.own), w.task(id).status, w.standing(id)], [true, status, true])
    const now = w.stops()
    // One that is stopped already may be stopped again or not.
    if (!stays) assert.equal(now.tasks.slice(stopped.length).filter((x) => x === id).length, unled ? 0 : 1, 'its session is stopped: ' + json(now.tasks))
    assert.deepEqual(now.workers.slice(ended.length), workers, 'and its work sessions')
    await during?.(w)
    if (!unled) await w.taskTurn(id)
    await w.settle(12)
    assert.deepEqual([w.standing(id), current(w, id), (await viewOf(w, id)).leadFailure, managers()], [true, [], undefined, heard], 'while it is archived')
    accepted(await w.restore(P.own), 'restore')
    assert.deepEqual([w.standing(id), restores(w, id).length], [stays, told])
    if (ownWakes !== undefined) assert.equal(current(w, id).length, ownWakes, 'nothing else wakes it')
    if (unled) return assert.deepEqual([w.laneOf(id), w.taskCalls.ensure], [[], []])
    const got = await w.taskTurn(id)
    if (held) assert.equal(withWords(got, held).length, 1, json(got.map((r) => r.text)))
    for (let i = 0; i < 2; i += 1) await w.taskTurn(id)
    assert.equal(restores(w, id).length, told, 'and never again')
  })
}

const OWN_WATCH = (w) => w.own(ID, 'taskboard_watch_own', { taskId: ID, watch: WATCH }).then((out) => accepted(out, 'precondition: its own watch'))
/** How the archive came and went for a task with a watch of its own that was in the middle of a turn. */
const CUT = Object.freeze({
  'on the page': {},
  'on the page, with a restart in between': { restart: true },
  'in DSH itself': { native: true },
})
for (const [how, { restart = false, native = false }] of Object.entries(CUT)) {
  test('ARCHIVE-WATCH-ST archived ' + how + ' in the middle of its turn, a task whose own watch runs is told once at the restore, one that only waits for its watch is told nothing; idle at the next archive it is told nothing more', async (t) => {
    const first = await archiveWorld(t)
    await OWN_WATCH(first)
    accepted(await first.own(T1.own2, 'taskboard_watch_own', { taskId: T1.own2, watch: WATCH }))
    await archive(first, P.own, { busy: [ID], cut: [ID], ...(native ? { by: () => natively(first, P.own, true) } : {}) })
    assert.deepEqual([restores(first, ID).length, current(first, ID)], [0, []], 'at rest')
    const w = restart ? await first.restarted() : first
    const back = async () => {
      if (!native) return accepted(await w.restore(P.own))
      await natively(w, P.own, false)
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
    const told = () => [ID, T1.own2].map((id) => restores(w, id).length)
    await back()
    if (native) await until(() => told()[0], 'the task is told')
    assert.deepEqual(told(), [1, 0])
    for (let i = 0; i < 3; i += 1) await w.taskTurn(ID)
    await archive(w, P.own, native ? { by: () => natively(w, P.own, true) } : {})
    await back()
    assert.deepEqual(told(), [1, 0], 'idle the next time')
  })
}

const never = () => new Promise(() => {})
/** What the stops meet: the archive neither waits for them nor fails with them. */
const STOPS = Object.freeze({
  'a work session\'s DSH never answers': (w) => w.io.stopPlan.set(WORKER, never),
  'a work session\'s stop throws': (w) => w.io.stopPlan.set(WORKER, 'throw'),
  'a work session\'s DSH is away': (w) => w.connect(false),
  'core cannot stop a task\'s session': (w) => { w.core.instance.taskSessions.stopActivity = async () => { throw new Error('fbtest stop failure') } },
  'core never answers a task\'s stop': (w) => { w.core.instance.taskSessions.stopActivity = never },
})
for (const [label, plan] of Object.entries(STOPS)) {
  test('ARCHIVE-STOP-EP ' + label + ': the archive is answered and stands all the same, and the task is told once at the restore', async (t) => {
    const w = await archiveWorld(t)
    await w.worker(ID, WORKER, 'running')
    await plan(w)
    const answer = {}
    void w.byOwner(P.own).then((out) => Object.assign(answer, { out }))
    await until(() => answer.out, 'the route answers')
    assert.equal(answer.out.ok, true, json(answer.out))
    assert.deepEqual([w.archived(P.own), w.standing(ID)], [true, true])
    accepted(await w.restore(P.own), 'restore')
    assert.equal(restores(w, ID).length, 1)
  })
}

test('ARCHIVE-WORK-ST no work session is started, attached by a start or given new work for a task of an archived Project; another Project\'s is, and the task\'s again after the restore', async (t) => {
  const w = await archiveWorld(t)
  const at = { targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch }
  const other = WORKER + '-new'
  await w.worker(ID, WORKER)
  w.io.workers.set(other, 'idle')
  const calls = [() => w.port().check({ taskId: ID }), () => w.port().workSession({ taskId: ID, ...at, sessionId: WORKER, order: true }), () => w.port().attach({ taskId: ID, ...at, sessionId: other })]
  await archive(w, P.own)
  const before = json(w.doc())
  for (const call of calls) refused(await call(), 'TASK_STOPPED')
  assert.equal(json(w.doc()), before, 'nothing written')
  accepted(await w.port().check({ taskId: T1.sib }), 'another Project\'s task')
  accepted(await w.restore(P.own))
  for (const call of calls) accepted(await call(), 'restored')
})

test('ARCHIVE-START-ST a start core is still busy with when its Project is archived: the session is stopped once it is there, gets nothing, and is told once at the restore', async (t) => {
  const w = await archiveWorld(t, { led: LED.filter((id) => id !== ID) })
  const release = holdEnsures(w)
  const starting = w.act(P.own, W1.action.start, { taskId: ID })
  await w.settle()
  assert.equal(w.sessionOf(ID), null, 'precondition: not there yet')
  await archive(w, P.own)
  release()
  await starting
  await w.settle(12)
  const session = w.sessionOf(ID)
  assert.ok(session, 'bound')
  assert.ok(w.io.stopActivity.some((call) => call.taskId === ID && call.sessionId === session), json(w.io.stopActivity))
  assert.deepEqual([w.standing(ID), current(w, ID)], [true, []])
  accepted(await w.restore(P.own))
  assert.equal(restores(w, ID).length, 1)
})

test('ARCHIVE-START-ST (restart) a start that had not reached its session is not run by the board started again while its Project is archived, another Project\'s is; the restore runs it, in the one session reserved for it', async (t) => {
  const w = await archiveWorld(t, { taskSessions: true })
  holdEnsures(w)
  for (const manager of [P.own, P.sib]) void w.manage(manager, TB2A.tool.add, { tasks: [work()] })
  await w.settle(12)
  const added = (projectId) => w.doc().tasks.findLast((task) => task.project_id === projectId).id
  const [mine, other] = [added(P.own), added(P.sib)]
  assert.ok(![...LED].includes(mine) && ![...LED].includes(other), 'precondition: added')
  accepted(await w.byOwner(P.own), 'archive')
  const later = await w.restarted()
  assert.deepEqual(ensured(later), [other])
  accepted(await later.restore(P.own))
  const session = later.sessionOf(mine)
  assert.ok(session, 'started')
  assert.deepEqual(sessionsOf([w, later], mine), [session], 'in the session reserved for it')
})

test('ARCHIVE-ALONG-ST the restore brings back the sub-Projects archived along with the Project, not one archived earlier on its own; one of them can be restored alone first, and then only its tasks are told', async (t) => {
  const w = await archiveWorld(t)
  await archive(w, P.sib)
  const { sessions } = await archive(w, P.root)
  const [{ projectId, projectSessionIds }] = w.requests('archive').slice(1)
  assert.deepEqual([w.requests('archive').length, projectId, projectSessionIds.at(-1), [...projectSessionIds].sort()], [2, P.root, w.session(P.root), [P.root, P.own, P.child].map(w.session).sort()], 'one call, the selected one last')
  assert.deepEqual([...sessions].sort(), [...projectSessionIds].sort())
  const told = () => [T1.own, T1.own2, T1.child, T1.sib].map((id) => restores(w, id).length)
  accepted(await w.restore(P.child))
  assert.deepEqual([w.requests('unarchive').at(-1).projectSessionIds, told(), w.standing(T1.own)], [[w.session(P.child)], [0, 0, 1, 0], true], 'one alone')
  accepted(await w.restore(P.root))
  assert.deepEqual([w.requests('unarchive').length, w.requests('unarchive').at(-1).projectSessionIds, told()], [2, [P.root, P.own].map(w.session), [1, 1, 1, 0]], 'the rest')
  assert.deepEqual([P.root, P.own, P.child, P.sib].map(w.archived), [false, false, false, true])
  accepted(await w.restore(P.sib))
  assert.deepEqual([w.requests('unarchive').at(-1).projectSessionIds, told()], [[w.session(P.sib)], [1, 1, 1, 1]])
})

test('ARCHIVE-RESTART-ST the board stops and starts while a Project is archived: its tasks stay held and none is started; the restore still knows what was archived along and which session was at work, and tells each once, also over another restart', async (t) => {
  const w = await archiveWorld(t)
  await archive(w, P.sib)
  await archive(w, P.root, { running: [P.root], cut: [ID] })
  const later = await w.restarted()
  await later.taskTurn(ID)
  assert.deepEqual([[T1.own, T1.child, T1.sib, T1.def].map(later.standing), current(later, ID), ensured(later)], [[true, true, true, false], [], []])
  accepted(await later.restore(P.root))
  const [{ projectSessionIds }] = later.requests('unarchive')
  assert.deepEqual([projectSessionIds[0], [...projectSessionIds].sort()], [w.session(P.root), [P.root, P.own, P.child].map(w.session).sort()])
  const last = await later.restarted()
  const occurrences = (records) => new Set([later, last].flatMap(records).map((r) => r.key)).size
  assert.deepEqual([T1.own, T1.own2, T1.child, T1.sib].map((id) => occurrences((each) => restores(each, id))), [1, 1, 1, 0])
  assert.deepEqual([P.root, P.own].map((id) => occurrences((each) => aboutProject(each, id))), [1, 0])
})

for (const [label, running, more, count] of [['was at work', [P.own], {}, 1], ['was idle', [], {}, 0], ['was at work, restored with an instruction', [P.own], { instruction: 'fbtest do this next' }, 0]]) {
  test('ARCHIVE-SESSION-DT a Project session that ' + label + ' is told ' + (count ? 'once to go on' : 'nothing more') + ' at the restore, and its parent of no failure', async (t) => {
    const w = await archiveWorld(t)
    const facts = () => [P.own, P.root, P.default].map((id) => aboutProject(w, id).length)
    await archive(w, P.own, { running })
    assert.deepEqual(facts(), [0, 1, 0], 'archived: the final status alone')
    accepted(await w.restore(P.own, more))
    assert.deepEqual([facts(), w.requests('unarchive').at(-1).instruction], [[count, 1, 0], more.instruction])
    const got = await w.projectTurn(P.own)
    assert.equal(got.filter((r) => r.wake && r.delivery.taskId === null).length, count)
    await archive(w, P.own)
    accepted(await w.restore(P.own))
    assert.equal(aboutProject(w, P.own).length, count, 'idle at the next archive: not again')
  })
}
