/**
 * Watches (docs/design/simple-watch): what the task's own session is told, from the requirement alone. A find of a work task's watch, whoever
 * set it, reaches that task's session once, with the found text: as its reminder, begun anew, where nobody works on the task; by one record and
 * nothing after it where the task waits for something else or a work session is on it. And work the owner sent back while the task's own watch
 * runs is reminded of as without a watch, until its session answers. World: ./simple-watch/world.mjs.
 * Techniques: decision table (what the task is doing x who set the watch; what was sent back x the answer), state transition (find, Stop, close,
 * move, restart), BVA (reminders, tellings), EP.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { QUESTION, procedureTask, workerReturns } from './ps1-worker/world.mjs'
import { HOUR, MINUTE, NOTHING, O, P, PROMPT, ROUTE, S, STATE, T1, TOOL, accepted, clone, found, json, watchBoard, watchWorld } from './simple-watch/world.mjs'

const EVERY = 10
const watch = { prompt: PROMPT, everyMinutes: EVERY }
const LAMP = 'fbtest the lamp is in stock: https://example.com/lamp'
const WORKER = 'session-fbtest-found-a'
const [OWN, MANAGER, OWNER, NONE] = ['its session\'s watch', 'its manager\'s watch', 'the owner\'s watch', 'no watch (control)']
const SET = Object.freeze({
  [OWN]: async (w, id) => accepted(await w.own(id, TOOL.own, { taskId: id, watch })),
  [MANAGER]: async (w, id) => accepted(await w.change(id, { watch })),
  [OWNER]: async (w, id) => accepted(await w.ownerPost(ROUTE.save, { taskId: id, ...watch, expectedVersion: w.task(id).version })),
  [NONE]: async () => {},
})
/** What a need comes to when its session does nothing: one waking record at once, three in all, its manager told once that it is stuck. */
const WOKEN = Object.freeze({ atOnce: 1, reminders: 3, reported: 1 })
const QUIET = Object.freeze({ atOnce: 0, reminders: 0, reported: 0 })

// ------------------------------------------------------------------------------------------------------- readers

const textOf = (w, record) => record.text ?? w.io.view().present(record, [record]).map((part) => part.text ?? '').join('\n')
/** The waking records the task's session would get now. */
const live = (w, id) => w.deliverable(w.io.task, (record) => record.wake && record.delivery.taskId === id)
const reported = (w, id) => w.managerLane(w.task(id).project_id, id).filter((record) => record.payloadRef?.failure === 'unhandled').length
/** The notices of the find on the managers' lanes. */
const toManager = (w, id) => w.io.project.filter((record) => record.payloadRef?.foundId !== undefined && record.payloadRef.taskIds?.includes(id) && textOf(w, record).includes(LAMP)).length
/** One completed turn of the task's session: the texts it was woken with. */
const turn = async (w, id, during) => (await w.taskTurn(id, O.completed, during)).filter((record) => record.wake).map(({ text }) => text)
/** Five completed turns, a check that finds nothing among them where the watch runs: what the session is told from now on. */
async function told(w, id) {
  await w.look()
  const [atOnce, before] = [live(w, id).length, reported(w, id)]
  let reminders = 0
  for (let i = 0; i < 5; i += 1) {
    reminders += (await turn(w, id)).length
    if (i !== 1) continue
    await w.pass(EVERY * MINUTE)
    for (const check of w.open()) await check.end(NOTHING)
  }
  return { atOnce, reminders, reported: reported(w, id) - before }
}
/** One waking record waits for the task's session, and it carries `words`. */
const assertWaits = (w, id, words = LAMP, label = '') => assert.deepEqual(live(w, id).map((record) => textOf(w, record).includes(words)), [true], label + ' its session is told once: ' + json(w.laneOf(id).map(({ key, wake, handed }) => [key, wake, handed])))
const finds = async (w, id, words = LAMP) => { await w.round(id, found(words)); await w.look() }

// ------------------------------------------------------------------------------------------------------- what the task is doing

const block = (hook) => async (w, { id }) => accepted(await w.change(id, { status: S.blocked, block: { reason: 'fbtest wait', hook: hook() } }))
const run = (w, { id }) => w.worker(id, WORKER, 'running')
const returned = async (w) => {
  w.io.workers.set(WORKER, 'idle')
  await workerReturns(w, WORKER, { outcome: O.completed, finalMessage: { text: 'fbtest all done', truncated: false } })
}
const REVIEW = { whatToReview: 'fbtest what', howToVerify: 'fbtest how' }
const stepDone = async (w, { id }, stepId, more) => accepted(await w.own(id, 'taskboard_step', { taskId: id, action: 'done', stepId, ...more }))
/** A task whose first step, to be reviewed or not, has an idle worker. */
const procedure = (review) => async (w) => {
  const item = { title: 'fbtest steps', goal: 'fbtest g', criteria: 'fbtest c', background: 'fbtest b', status: S.inProgress, procedure: { name: 'fbtest p', stages: ['one', 'two'].map((name) => ({ steps: [{ name, review }] })) } }
  const { id } = accepted(await w.manage(P.own, TOOL.add, { tasks: [item] })).created[0]
  if (!w.sessionOf(id)) accepted(await w.act(P.own, 'start', { taskId: id }))
  const [{ id: first }] = w.task(id).procedure.stages[0].steps
  await w.worker(id, WORKER, 'idle', { stepId: first })
  return { id, first }
}
/** A task at a step that nobody has worked on yet. */
const nextStep = async (w) => { const { left, right, ...x } = await procedureTask(w); for (const step of [left, right]) await stepDone(w, x, step); return x }
/** `make`: the task (else T1.own), before `who` sets its watch; `then`: after it. */
async function arrange(t, { make, then }, who) {
  const w = await watchWorld(t)
  const x = await make?.(w) ?? { id: T1.own }
  await SET[who](w, x.id)
  await then?.(w, x)
  await w.look()
  return { w, x, id: x.id }
}

const inVain = async (w, { id }) => assert.deepEqual(await told(w, id), WOKEN, 'precondition: reminded in vain, its manager told')
for (const [doing, row, who] of [
  ['in progress', {}, OWN], ['in progress, its first reminder not read yet', {}, OWNER], ['in progress, reminded in vain before', { then: inVain }, MANAGER],
  ['at a step whose worker stands still', { make: procedure(false) }, OWN],
  ['at a due step, reminded in vain before', { make: nextStep, then: inVain }, MANAGER],
]) {
  test('SW-FND-01 ' + doing + ', ' + who + ' finds something: its session is reminded anew, at once with what was found, three times in all; then its manager is told that it is stuck', async (t) => {
    const { w, id } = await arrange(t, row, who)
    await finds(w, id)
    assertWaits(w, id)
    assert.deepEqual([await told(w, id), toManager(w, id)], [WOKEN, 1])
  })
}

test('SW-FND-01 in progress with its manager\'s words not read yet: the find is told beside them, once', async (t) => {
  const { w, id } = await arrange(t, {}, MANAGER)
  accepted(await w.act(P.own, 'message', { taskId: id, text: 'fbtest use the short form' }))
  await finds(w, id)
  const read = await turn(w, id)
  assert.deepEqual(['fbtest use the short form', LAMP].map((words) => read.filter((text) => text.includes(words)).length), [1, 1], json(read))
})

const BLOCKED = Object.freeze({ then: block(() => ({ kind: 'time', at: Date.now() + 5000 * HOUR })) })
const IN_REVIEW = Object.freeze({ then: async (w, { id }) => accepted(await w.own(id, 'taskboard_submit_own', { taskId: id, review: REVIEW })) })
const STEP_IN_REVIEW = Object.freeze({ make: procedure(true), then: (w, x) => stepDone(w, x, x.first, { review: REVIEW }) })
const standing = (w, id) => { const { status, block: wait, review, procedure: steps } = w.task(id); return clone({ status, wait, review, steps }) }
for (const [doing, row, other] of [
  ['blocked until a time far away', BLOCKED, MANAGER], ['blocked on an open task', { then: block(() => ({ kind: 'dependency', taskId: T1.own2 })) }, MANAGER],
  ['blocked on a question to the owner', { then: block(() => ({ kind: 'userFeedback', question: QUESTION })) }, MANAGER],
  ['awaiting the owner\'s review', IN_REVIEW, OWNER], ['awaiting the owner\'s review of a step', STEP_IN_REVIEW, OWNER],
]) for (const who of [OWN, other]) {
  test('SW-FND-02 ' + doing + ', ' + who + ' finds something: its session is told once and not reminded after it, nobody is told that it is stuck, and the task waits on as before', async (t) => {
    const { w, id } = await arrange(t, row, who)
    for (let i = 0; i < 2; i += 1) await turn(w, id)
    const before = standing(w, id)
    assert.equal(live(w, id).length, 0, 'precondition: it is not reminded')
    await finds(w, id)
    assertWaits(w, id)
    assert.deepEqual([(await turn(w, id)).length, await told(w, id), toManager(w, id), standing(w, id)], [1, QUIET, 1, before])
  })
}
for (const who of [OWN, MANAGER]) {
  test('SW-FND-03 a work session runs on the task, ' + who + ' finds something: its session is told once, at once, and reminded only when that one has returned', async (t) => {
    const { w, id } = await arrange(t, { then: run }, who)
    await turn(w, id)
    await finds(w, id)
    assertWaits(w, id)
    assert.deepEqual([(await turn(w, id)).length, await told(w, id)], [1, QUIET], 'while it runs')
    await returned(w)
    assert.deepEqual([await told(w, id), toManager(w, id)], [WOKEN, 1], 'once it returned')
  })
}
test('SW-FND-04 its session sets the watch again after a find, and that finds something too: it is told and reminded anew', async (t) => {
  const { w, id } = await arrange(t, {}, OWN)
  await finds(w, id)
  assert.deepEqual([(await turn(w, id, () => SET[OWN](w, id))).length, await told(w, id)], [1, QUIET], 'it waits for its watch again')
  await finds(w, id, 'fbtest a second lamp')
  assertWaits(w, id, 'fbtest a second lamp')
  assert.deepEqual(await told(w, id), WOKEN)
})
test('SW-FND-04 blocked, its manager resumes the watch after a find, and it finds the same words again: its session is told once more', async (t) => {
  const { w, id } = await arrange(t, BLOCKED, MANAGER)
  for (const count of [1, 2]) {
    await finds(w, id)
    assertWaits(w, id, LAMP, 'find ' + count)
    assert.deepEqual([(await turn(w, id)).length, await told(w, id), toManager(w, id)], [1, QUIET, count])
    accepted(await w.steer('resume', id))
  }
})

// ------------------------------------------------------------------------------------------------------- the find on its way

const PLACES = Object.freeze({ 'in progress': {}, blocked: BLOCKED })
/** Three turns of the session tell the find: once where the task waits, at least once in progress, where its reminders may repeat it. */
async function assertRead(w, id, doing) {
  const texts = []
  for (let i = 0; i < 3; i += 1) texts.push(...await turn(w, id))
  const count = texts.filter((text) => text.includes(LAMP)).length
  assert.ok(doing === 'blocked' ? count === 1 : count >= 1, 'read ' + count + ' times')
}
/** The owner stops the turn that took what waits, before the session read it, and then lets it go on. */
async function unread(w, id) {
  assert.equal((await w.dismiss(id)).length, 1, 'taken')
  await w.taskTurn(id, O.stopped)
  assert.equal(live(w, id).length, 0, 'nothing while it is stopped')
  await w.ownerSays(id)
  await w.look()
}
const STOPS = Object.freeze({
  'the owner': [(w, id) => w.taskTurn(id, O.stopped), (w, id) => w.ownerSays(id)],
  'its manager': [async (w, id) => accepted(await w.act(P.own, 'stop', { taskId: id })), async (w, id) => accepted(await w.act(P.own, 'resume', { taskId: id }))],
})
const find = async (t, doing, who = OWN) => { const all = await arrange(t, PLACES[doing], who); await finds(all.w, all.id); assertWaits(all.w, all.id); return all }
for (const doing of Object.keys(PLACES)) {
  test('SW-FND-05 ' + doing + ', the owner stops the turn that took the find, before it was read: it is told again once they let the task go on' + (doing === 'blocked' ? ', a bounded number of times' : ''), async (t) => {
    const { w, id } = await find(t, doing)
    await unread(w, id)
    await assertRead(w, id, doing)
    if (doing !== 'blocked') return
    accepted(await w.steer('resume', id))
    await finds(w, id)
    let times = 0
    for (; times < 20 && live(w, id).length === 1; times += 1) await unread(w, id)
    assert.ok(times >= 2 && times <= 6, 'told ' + times + ' times')
  })
  for (const [who, [stop, goOn]] of Object.entries(STOPS)) {
    test('SW-FND-06 ' + doing + ', ' + who + ' stops the task before the find was read: its session is told only once it is continued', async (t) => {
      const { w, id } = await find(t, doing, MANAGER)
      await stop(w, id)
      await w.look()
      assert.equal(live(w, id).length, 0, 'while it is stopped')
      await goOn(w, id)
      await assertRead(w, id, doing)
    })
  }
  test('SW-FND-07 ' + doing + ', the task is closed before the find was read: its session is not told, its manager still is', async (t) => {
    const { w, id } = await find(t, doing)
    accepted(await w.change(id, { status: doing === 'blocked' ? S.dropped : S.done }))
    await w.look()
    assert.deepEqual([live(w, id).length, (await w.projectTurn(P.own)).filter(({ text }) => text.includes(LAMP)).length], [0, 1])
  })
  test('SW-FND-08 ' + doing + ', the task moves to another Project before the find was read: its session is still told once', async (t) => {
    const { w, id } = await find(t, doing)
    accepted(await w.change(id, { project_id: P.sib }))
    await w.look()
    assertWaits(w, id)
    await assertRead(w, id, doing)
  })
  test('SW-FND-09 ' + doing + ', the board is opened again before the find was handed over: its session and its manager are told once, not again by one more start', async (t) => {
    const { w, id } = await arrange(t, PLACES[doing], OWN)
    const away = async () => { throw Object.assign(new Error('fbtest'), { code: 'wake-unavailable' }) }
    Object.assign(w.core.instance.boardQueue, { enqueueForTask: away, enqueueForProject: away })
    await finds(w, id)
    assert.deepEqual([w.watch(id).state, toManager(w, id)], [STATE.fired, 0], 'precondition: found, nothing handed over')
    w.stopRow()
    const later = await watchBoard(t, { doc: clone(w.doc()) })
    await later.look()
    assertWaits(later, id)
    assert.equal(toManager(later, id), 1)
    const [doc, keys] = [clone(later.doc()), later.laneOf(id).map(({ key }) => key)]
    await assertRead(later, id, doing)
    later.stopRow()
    // Core kept what it was handed, the fake's lanes start empty: the same key again is the same telling.
    const last = await watchBoard(t, { doc })
    await last.look()
    assert.deepEqual(live(last, id).filter(({ key }) => !keys.includes(key)), [])
  })
}
test('SW-FND-10 a watching task, and a work task without a session of its own: their find puts nothing on any task\'s lane', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY })
  await SET[MANAGER](w, T1.own2)
  const before = w.io.task.length
  await w.pass(EVERY * MINUTE)
  for (const check of w.open()) await check.end(found(LAMP))
  await w.look()
  assert.deepEqual([w.io.task.length, toManager(w, id), toManager(w, T1.own2)], [before, 1, 1])
})

// ------------------------------------------------------------------------------------------------------- work the owner sent back

const WORDS = 'fbtest once more, with the blue lamp'
const sendBack = async (w, id, { id: reviewId }) => accepted(await w.ownerPost('/api/fishball-taskboard/send-back', { taskId: id, reviewId, feedback: WORDS }))
/** `make`, `then`: as above; `back`: the owner's words; `work`: its session puts a worker to it. */
const BACK = Object.freeze({
  'the owner sends the whole task back': { ...IN_REVIEW, back: (w, { id }) => sendBack(w, id, w.task(id).review), work: run },
  'the owner sends a step back': { ...STEP_IN_REVIEW, back: (w, { id }) => sendBack(w, id, w.task(id).procedure.stages[0].steps[0].review_record), work: (w) => w.setWorker(WORKER, 'running') },
  'the owner reopens the task and its manager resumes the watch': {
    then: async (w, { id }) => accepted(await w.change(id, { status: S.done })), work: run,
    async back(w, { id }) {
      accepted(await w.ownerPost(ROUTE.reopen, { taskId: id, expectedVersion: w.task(id).version, instruction: WORDS }))
      if (w.watch(id)) accepted(await w.steer('resume', id))
    },
  },
})
async function sentBack(t, row, who = OWN) {
  const { w, x, id } = await arrange(t, row, who)
  for (let i = 0; i < 2; i += 1) await turn(w, id)
  await row.back(w, x)
  await w.look()
  assertWaits(w, id, WORDS)
  assert.equal(w.watch(id)?.state, who === OWN ? STATE.armed : undefined, 'precondition')
  return { w, x, id }
}
for (const [what, row] of Object.entries(BACK)) {
  for (const who of [OWN, NONE]) {
    test('SW-FND-11 ' + what + ', ' + who + ', and its session does nothing: it is reminded three times in all, then its manager is told', async (t) => {
      const { w, id } = await sentBack(t, row, who)
      assert.deepEqual(await told(w, id), WOKEN)
    })
  }
  for (const [answer, act, after] of [['sets its watch again', (w, x) => SET[OWN](w, x.id)], ['puts a worker to it, which returns', row.work, returned]]) {
    test('SW-FND-12 ' + what + '; its session reads the words and ' + answer + ': it only waits for its watch from then on', async (t) => {
      const { w, x, id } = await sentBack(t, row)
      assert.equal((await turn(w, id, () => act(w, x))).length, 1)
      await after?.(w)
      assert.deepEqual(await told(w, id), QUIET)
    })
  }
  test('SW-FND-13 ' + what + ', and its session sets its watch before it read the words: they still reach it, once', async (t) => {
    const { w, id } = await sentBack(t, row)
    await SET[OWN](w, id)
    await w.look()
    assertWaits(w, id, WORDS)
    assert.deepEqual(await told(w, id), { atOnce: 1, reminders: 1, reported: 0 })
  })
}
