/**
 * Watches (docs/design/simple-watch): a work task whose own session set the watch, from the requirement alone. While the task ONLY waits for
 * that watch it is not reminded and not reported; anything else it needs its session for wakes that session as it would without a watch:
 * once at once, three reminders in all when nothing is done, then its manager is told once. Every row also runs without a watch (its control),
 * so what is expected of the watched task is the control's count, and that count is written out. World: ./simple-watch/world.mjs.
 * Techniques: decision table (need x who set the watch; who sets it again x when), state transition (worker, block, step, watch), EP, BVA (reminders, the hook's time).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { procedureTask, workerReturns } from './ps1-worker/world.mjs'
import { MINUTE, NOTHING, O, P, PROMPT, ROUTE, S, T1, TOOL, accepted, json, watchWorld } from './simple-watch/world.mjs'

const EVERY = 10
const STEP = EVERY * MINUTE
const HOOK_IN = 5 * MINUTE
const TOOLS = Object.freeze({ block: 'taskboard_block_own', step: 'taskboard_step', task: 'taskboard_task' })
const VIEW = Object.freeze({ waiting: 'waiting', running: 'running', due: 'due', nextStep: 'next-step' })
const watch = { prompt: PROMPT, everyMinutes: EVERY }
/** Who set the watch of the task; its session always is the one that would be reminded. */
const OWN = 'its own watch'
const NONE = 'no watch (control)'
const MANAGER = 'its manager\'s watch'
const SET = Object.freeze({
  [OWN]: async (w, id) => accepted(await w.own(id, TOOL.own, { taskId: id, watch })),
  [NONE]: async () => {},
  [MANAGER]: async (w, id) => accepted(await w.change(id, { watch })),
})
/** What a need comes to when its session does nothing: one reminder at once, three in all, its manager told once. */
const WOKEN = Object.freeze({ atOnce: 1, reminders: 3, reported: 1 })
const QUIET = Object.freeze({ atOnce: 0, reminders: 0, reported: 0 })

// ------------------------------------------------------------------------------------------------------- readers

const live = (w, id) => w.deliverable(w.io.task, (record) => record.wake && record.delivery.taskId === id).length
const reported = (w, id) => w.managerLane(P.own, id).filter((record) => record.payloadRef?.failure === 'unhandled').length
/** Five completed turns of the task's session, a check that finds nothing among them: what it is told from now on. */
async function told(w, id) {
  const [atOnce, before] = [live(w, id), reported(w, id)]
  let reminders = 0
  for (let i = 0; i < 5; i += 1) {
    reminders += (await w.taskTurn(id)).filter((record) => record.wake).length
    if (i !== 1) continue
    await w.pass(STEP)
    for (const run of w.open()) await run.end(NOTHING)
  }
  return { atOnce, reminders, reported: reported(w, id) - before }
}
/** The wake state of the card, and of the step that becomes due (none before its stage), as its manager reads them; the page shows the same. */
async function states(w, { id, next }) {
  const page = await (await w.state.routes.get('GET ' + ROUTE.board)(new Request('http://localhost' + ROUTE.board))).json()
  const steps = (task) => task.procedure?.stages.flatMap((stage) => stage.steps).filter((step) => step.id === next) ?? []
  const [read, shown] = [accepted(await w.manage(P.own, TOOL.read, { taskIds: [id] })).tasks, page.tasks].map((tasks) => tasks.filter((task) => task.id === id).flatMap((task) => [task, ...steps(task)]).map(({ wake }) => wake?.state))
  assert.deepEqual(shown, read, 'the page and the manager see the same')
  return read
}

// ------------------------------------------------------------------------------------------------------- what happens to a task

const [A, B] = ['session-fbtest-wait-a', 'session-fbtest-wait-b']
const run = (sessionId, more) => (w, { id }) => w.worker(id, sessionId, 'running', more)
/** It stops and no return of it ever arrives. */
const silent = (sessionId) => (w) => w.setWorker(sessionId, 'idle')
/** It stops and its return is delivered; `seen`: the board sees it idle a moment before the return. */
const returned = (sessionId, seen = false) => async (w) => {
  if (seen) await w.setWorker(sessionId, 'idle')
  else w.io.workers.set(sessionId, 'idle')
  await workerReturns(w, sessionId, { outcome: O.completed, finalMessage: { text: 'fbtest all done', truncated: false } })
  await w.observe()
}
const all = (...parts) => async (w, x) => { for (const part of parts) await part(w, x) }
const block = (hook) => async (w, { id }) => accepted(await w.own(id, TOOLS.block, { taskId: id, block: { reason: 'fbtest wait', hook: hook() } }))
const timeHook = block(() => ({ kind: 'time', at: Date.now() + HOOK_IN }))
const timeComes = async (w, { id }) => {
  await w.pass(HOOK_IN - 1)
  assert.equal(live(w, id), 0, 'not before its time')
  await w.pass(1)
}
/** A task of `stages` ([{name, review?}] each) led by its session, with one idle worker on its first step. */
const procedure = (...stages) => async (w) => {
  const item = { title: 'fbtest steps', goal: 'fbtest g', criteria: 'fbtest c', background: 'fbtest b', status: S.inProgress, procedure: { name: 'fbtest p', stages: stages.map((steps) => ({ steps })) } }
  const { id } = accepted(await w.manage(P.own, TOOL.add, { tasks: [item] })).created[0]
  if (!w.sessionOf(id)) accepted(await w.manage(P.own, TOOLS.task, { action: 'start', taskId: id }))
  const [first, next] = w.task(id).procedure.stages.map(({ steps }) => steps[0].id)
  await w.worker(id, A, 'idle', { stepId: first })
  return { id, first, next }
}
const stepDone = (stepId, more) => async (w, x) => accepted(await w.own(x.id, TOOLS.step, { taskId: x.id, action: 'done', stepId: x[stepId], ...more }))
const filed = stepDone('first', { review: { whatToReview: 'fbtest', howToVerify: 'fbtest' } })
const approved = async (w, { id, first }) => {
  const { version, procedure: { stages } } = w.task(id)
  const { review_record: review } = stages[0].steps.find((step) => step.id === first)
  accepted(await w.ownerPost('/api/fishball-taskboard/approve', { taskId: id, stepId: first, expectedVersion: version, reviewId: review.id }))
}
const REVIEWED = { name: 'fbtest one', review: true }

/**
 * What the task needs its session for. `make`: the task (else T1.own) before the watch is set; `then`: after it; `was`: the card meanwhile;
 * `comes`: the need; `state`: the card then, and its step; `anew`: another need later.
 */
const NEEDS = Object.freeze({
  'the time hook of its block is reached': { then: timeHook, was: VIEW.waiting, comes: timeComes, anew: all(timeHook, timeComes) },
  'the task it depends on is done': {
    before: block(() => ({ kind: 'dependency', taskId: T1.own2 })), was: VIEW.waiting, comes: async (w) => accepted(await w.change(T1.own2, { status: S.done })),
  },
  'the owner approves a step and the next is due': {
    make: procedure([REVIEWED], [{ name: 'fbtest two' }]), then: filed, was: VIEW.waiting, comes: approved, state: VIEW.nextStep,
    anew: async (w, x) => { await w.worker(x.id, B, 'running', { stepId: x.next }); await silent(B)(w) },
  },
  'its session ends a stage and the next opens': {
    make: async (w) => { const { later: next, ...p } = await procedureTask(w); return { ...p, next } }, was: VIEW.waiting, comes: all(stepDone('left'), stepDone('right')), state: VIEW.nextStep,
  },
  'the owner approves the last step': { make: procedure([REVIEWED]), then: filed, was: VIEW.waiting, comes: approved },
  'a worker started before the watch stops silently': { before: run(A), was: VIEW.running, comes: silent(A), anew: async (w) => { await w.setWorker(A, 'running'); await silent(A)(w) } },
  'a worker started after the watch stops silently': { then: run(A), was: VIEW.running, comes: silent(A) },
  'a worker idle when the watch was set runs again and stops silently': { before: all(run(A), silent(A)), then: (w) => w.setWorker(A, 'running'), was: VIEW.running, comes: silent(A) },
  'a running worker disappears': { before: run(A), was: VIEW.running, comes: async (w) => { w.io.workers.delete(A); await w.observe() } },
  'a running worker is idle once its DSH is connected again': { before: run(A), was: VIEW.running, comes: async (w) => { await w.connect(false); w.io.workers.set(A, 'idle'); await w.look(); await w.connect(true) } },
  'one worker returned, then the other stops silently': { before: all(run(A), run(B)), then: returned(A), was: VIEW.running, comes: silent(B) },
  'one worker stopped silently, then the other returns': { before: all(run(A), run(B)), then: silent(A), was: VIEW.running, comes: returned(B) },
})
const [TIME, , APPROVED, , , STOPPED] = Object.keys(NEEDS)
/** A world whose task has come as far as `row` says, its watch set by `who`. */
async function arrange(t, row, who) {
  const w = await watchWorld(t)
  const x = await row.make?.(w) ?? { id: T1.own }
  await row.before?.(w, x)
  await SET[who](w, x.id)
  await row.then?.(w, x)
  await w.look()
  return { w, x }
}
async function needed(t, name, who) {
  const row = NEEDS[name]
  const { w, x } = await arrange(t, row, who)
  if (who === OWN) assert.deepEqual([(await states(w, x))[0], live(w, x.id)], [row.was, 0], 'before the need')
  await row.comes(w, x)
  return { w, x, row }
}
/** Every state shown is `state`, and the session and the manager are told `what`. */
const comesTo = async (w, x, state, what, label) => {
  await w.look()
  const seen = await states(w, x)
  assert.deepEqual({ states: seen, ...await told(w, x.id) }, { states: seen.map(() => state), ...what }, label)
}
/** One turn that reads the reminder and does only `during`. */
const reads = async (w, id, during) => assert.equal((await w.taskTurn(id, O.completed, during)).filter((record) => record.wake).length, 1, 'the session is reminded of the need')

for (const [name, { state = VIEW.due }] of Object.entries(NEEDS)) for (const who of [OWN, NONE, ...(name === STOPPED ? [MANAGER] : [])]) {
  test('SW-WAIT-01 ' + name + ', ' + who + ': its session is reminded at once, three times in all, then its manager is told once; the card says so', async (t) => {
    const { w, x } = await needed(t, name, who)
    await comesTo(w, x, state, WOKEN)
  })
}

/** The task only waits for its watch: nothing here is a need. */
const NO_NEED = Object.freeze({
  'work without a worker': {},
  'a worker idle since before the watch': { before: all(run(A), silent(A)) },
  'a worker idle since before the watch, its DSH away for a while': { before: all(run(A), silent(A)), then: async (w) => { await w.connect(false); await w.look(); await w.connect(true) } },
  'a worker running when the watch was set returned': { before: run(A), then: returned(A) },
  'a worker started after the watch returned': { then: all(run(A), returned(A)) },
  'a worker seen idle just before its return came': { before: run(A), then: returned(A, true) },
  'two workers returned': { before: all(run(A), run(B)), then: all(returned(A), returned(B)) },
})
for (const [name, row] of Object.entries(NO_NEED)) for (const who of [OWN, NONE]) {
  test('SW-WAIT-02 ' + name + ', ' + who + ': ' + (who === OWN ? 'it only waits for its watch, so nobody is told' : 'it is reminded three times and reported'), async (t) => {
    const { w, x } = await arrange(t, row, who)
    await comesTo(w, x, ...(who === OWN ? [VIEW.waiting, QUIET] : [VIEW.due, WOKEN]))
  })
}

// ------------------------------------------------------------------------------------------------------- the watch is set again

const IN_TURN = 'in the turn that reads the reminder'
for (const name of [TIME, APPROVED, STOPPED]) {
  for (const when of [IN_TURN, 'after that turn']) {
    test('SW-WAIT-03 ' + name + '; its session answers by setting its watch again ' + when + ': it only waits again, until something new needs it', async (t) => {
      const { w, x, row } = await needed(t, name, OWN)
      const again = () => SET[OWN](w, x.id)
      await reads(w, x.id, when === IN_TURN ? again : undefined)
      if (when !== IN_TURN) await again()
      await comesTo(w, x, VIEW.waiting, QUIET, 'after its answer')
      await row.anew(w, x)
      await comesTo(w, x, VIEW.due, WOKEN, 'the new need')
    })
  }
  test('SW-WAIT-03 ' + name + ', ' + NONE + ': the new need is told as the first', async (t) => {
    const { w, x, row } = await needed(t, name, NONE)
    await reads(w, x.id)
    await row.anew(w, x)
    await comesTo(w, x, VIEW.due, WOKEN)
  })
  test('SW-WAIT-04 ' + name + '; its session sets the watch before it was handed the reminder: that one still comes, once', async (t) => {
    // The board follows a work session's run for a task with a watch of its session: that one sets it again here, the others anew.
    const { w, x } = await needed(t, name, name === STOPPED ? OWN : NONE)
    await w.look()
    assert.equal(live(w, x.id), 1, 'precondition: it waits')
    await SET[OWN](w, x.id)
    await w.look()
    assert.deepEqual(await told(w, x.id), { atOnce: 1, reminders: 1, reported: 0 })
    assert.equal((await states(w, x))[0], VIEW.waiting)
  })
}

const BY_MANAGER = Object.freeze({
  'changes the watch': async (w, id) => accepted(await w.change(id, { watch: { everyMinutes: EVERY + 1 } })),
  'pauses and resumes the watch': async (w, id) => { accepted(await w.steer('pause', id)); accepted(await w.steer('resume', id)) },
})
for (const name of [TIME, STOPPED]) for (const [what, act] of Object.entries(BY_MANAGER)) for (const who of [OWN, MANAGER]) {
  test('SW-WAIT-05 ' + name + ', ' + who + '; its manager ' + what + ': that is no answer of its session, which goes on being reminded', async (t) => {
    const { w, x } = await needed(t, name, who)
    await reads(w, x.id)
    await act(w, x.id)
    await comesTo(w, x, VIEW.due, WOKEN, 'a change of the card starts the count again, as every change does')
  })
}

for (const [what, start, end] of [['another worker, which returns', run(B), returned(B)], ['the same worker again, which returns', (w) => w.setWorker(A, 'running'), returned(A)]]) for (const who of [OWN, NONE]) {
  test('SW-WAIT-06 ' + STOPPED + ', ' + who + '; its session runs ' + what + ': ' + (who === OWN ? 'it only waits for its watch' : 'reminded as before'), async (t) => {
    const { w, x } = await needed(t, STOPPED, who)
    await reads(w, x.id, () => start(w, x))
    assert.equal(live(w, x.id), 0, 'its work goes on: ' + json(w.laneOf(x.id).map(({ key }) => key)))
    await end(w, x)
    await comesTo(w, x, ...(who === OWN ? [VIEW.waiting, QUIET] : [VIEW.due, WOKEN]))
  })
}
