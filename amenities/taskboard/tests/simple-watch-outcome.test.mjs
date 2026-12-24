/**
 * Watches (docs/design/simple-watch): what a check comes to, from the requirement alone. Nothing found or failed: only the card says so. A
 * find stops the watch, releases what waits for it and is told once to the session that manages the task. A work task whose own session set
 * the watch is not reminded while it runs. Old cards stay as they are. World: ./simple-watch/world.mjs.
 * Techniques: decision table (outcome x who manages the task; who set the watch), state transition, BVA (repeats, reminders), EP.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { failureOf } from './ps1-worker/world.mjs'
import { evaluateContexts, taskRecord } from './tb2a/world.mjs'
import { memoryBoardStore } from './v4-support.mjs'
import { CODE, HOUR, MINUTE, NOTHING, O, OLD, P, PROMPT, ROUTE, S, START, STATE, T1, TOOL, accepted, board, clone, failed, found, json, nothing, oldCards, refused, tid, watchWorld } from './simple-watch/world.mjs'

const EVERY = 10
const STEP = EVERY * MINUTE
const LAMP = 'fbtest the lamp is in stock: https://example.com/lamp'
const iso = (at) => new Date(at).toISOString()
const shown = (w, record) => record.text ?? w.io.view().present(record, [record]).map((part) => part.text ?? '').join('\n')
const set = async (w, id, manager) => { accepted(await w.change(id, { watch: { prompt: PROMPT, everyMinutes: EVERY } }, manager)); return id }
const own = async (w, id) => { accepted(await w.own(id, TOOL.own, { taskId: id, watch: { prompt: PROMPT, everyMinutes: EVERY } })); return id }
/** Per kind of task: its watch, and the Project whose session manages it. */
const KINDS = Object.freeze({
  'a watching task': { make: async (w) => (await w.addWatch(P.own, { everyMinutes: EVERY })).id, manager: P.own },
  'a watching task of Default': { make: async (w) => (await w.addWatch(P.default, { everyMinutes: EVERY })).id, manager: P.default },
  'a work task without a session': { make: (w) => set(w, T1.own2, P.own), manager: P.own },
  'a work task with its session': { make: (w) => own(w, T1.own), manager: P.own },
})
/** Everything a session could be woken with, and what the board counts of its wakes. */
const trace = (w, id) => json([w.io.task.length, w.io.project.length, w.state.mainWakes.length, w.doc().activity[id], w.doc().wakes[id]?.streak, w.doc().wakes[id]?.stall, w.task(id).version])

for (const [kind, { make, manager }] of Object.entries(KINDS)) {
  test('SW-OUT-01 ' + kind + ': checks that find nothing or fail show on the card and nowhere else; none is repeated before its time', async (t) => {
    const w = await watchWorld(t)
    const id = await make(w)
    const before = trace(w, id)
    const reject = Object.assign(new Error('fbtest'), { code: 'fbtest-rejected' })
    for (const [end, lastCheck] of [
      [(run) => run.end(NOTHING), {}], [(run) => run.end(failed('QUOTA')), { failed: true, code: 'QUOTA' }], [(run) => run.reject(reject), { failed: true, code: 'fbtest-rejected' }],
      [(run) => run.reject(new Error('fbtest')), { failed: true }], [(run) => run.end(NOTHING), {}],
    ]) {
      const at = w.watch(id).dueAt
      await w.pass(at - Date.now())
      const runs = w.runs.length
      assert.equal((await w.view(id)).checking, true)
      await end(w.runs.at(-1))
      const view = await w.view(id)
      assert.deepEqual([view.lastCheck, view.checking, view.state, view.nextCheckAt], [{ at, ...lastCheck }, undefined, STATE.armed, at + STEP])
      await w.pass(STEP - 1)
      assert.equal(w.runs.length, runs)
    }
    assert.equal(trace(w, id), before)
    assert.equal(await failureOf(w, id, manager), undefined)
  })
  test('SW-OUT-02 ' + kind + ': a find stops the watch and is told once, to the session that manages the task alone; its reading leaves no trace on the task', async (t) => {
    const w = await watchWorld(t)
    const id = await make(w)
    const { version } = w.task(id)
    const { id: arm } = w.watch(id)
    await w.round(id, found(LAMP, { note: 'fbtest noted' }))
    const at = Date.now()
    assert.deepEqual([w.task(id).version, w.watch(id).dueAt, w.watch(id).running, w.watch(id).note], [version + 1, undefined, undefined, 'fbtest noted'])
    const view = await w.view(id)
    assert.deepEqual([view.state, view.firedAt, view.found, view.lastCheck, view.nextCheckAt], [STATE.fired, at, { text: LAMP, at }, { at }, undefined])
    assert.deepEqual(Object.keys(view).filter((key) => ['running', 'own', 'note', 'taken', 'target'].includes(key)), [])
    await w.look()
    const [record, ...more] = w.finds(id)
    assert.deepEqual([record.key, record.wake, record.delivery.projectId, more], ['watch-found:' + arm, true, manager, []])
    for (const words of [LAMP, id, w.task(id).title]) assert.ok(shown(w, record).includes(words), shown(w, record))
    const before = json([w.doc().activity[id], w.doc().wakes[id]])
    const got = await w.projectTurn(manager)
    assert.equal(got.filter(({ key }) => key === record.key).length, 1)
    if (kind.startsWith('a watching')) assert.equal(json([w.doc().activity[id], w.doc().wakes[id]]), before, 'no reminder, no activity')
    for (let i = 0; i < 3; i += 1) { await w.projectTurn(manager); await w.pass(STEP) }
    assert.deepEqual([w.finds(id).length, w.runs.length], [1, 1], 'told once, no further check')
  })
}

test('SW-OUT-03 what a check starts with: the prompt, the time, how the last one went, what was reported and the newest note; both last through edits, a pause and a find', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: 1 }, { title: 'fbtest title' })
  const next = async (outcome) => (await w.round(id, outcome)).text
  const has = (text, words, not = []) => { for (const one of words) assert.ok(text.includes(one), one + ': ' + text); for (const one of not) assert.ok(!text.includes(one), 'not ' + one + ': ' + text) }
  has(await next({ ...NOTHING, note: 'fbtest price 42' }), ['fbtest title', PROMPT, 'every 1 minute', iso(START + MINUTE), 'first check'], ['Last check', 'Already reported', 'fbtest price'])
  has(await next(NOTHING), [iso(START + 2 * MINUTE), 'Last check: ' + iso(START + MINUTE), 'fbtest price 42'], ['first check', 'failed'])
  has(await next(failed('X')), ['fbtest price 42'], ['failed'])
  has(await next({ ...NOTHING, note: 'fbtest price 41' }), ['Last check: ' + iso(START + 3 * MINUTE) + ', which failed', 'fbtest price 42'])
  accepted(await w.change(id, { watch: { prompt: 'fbtest other words' } }))
  accepted(await w.steer('pause', id))
  accepted(await w.steer('resume', id))
  has(await next(found(LAMP)), ['fbtest other words', 'fbtest price 41'], [PROMPT, 'fbtest price 42', 'Already reported'])
  const at = Date.now()
  accepted(await w.steer('resume', id))
  has(await next(NOTHING), ['Already reported on ' + iso(at), LAMP, 'fbtest price 41'])
  assert.deepEqual((await w.view(id)).found, { text: LAMP, at })
  has(await next(found('fbtest a second lamp')), [LAMP])
  accepted(await w.steer('resume', id))
  has(await next(NOTHING), ['fbtest a second lamp'], [LAMP])
})

// ------------------------------------------------------------------------------------------------------- the notice of a find

/** Core withdraws the notice unread: the owner stopped the turn that took it. Answers whether another one came. */
async function unread(w, id) {
  const record = w.finds(id).at(-1)
  const count = w.finds(id).length
  record.handed = 'dismissed'
  await w.io.view().settle(record, 'dismissed')
  await w.settle(12)
  await w.look()
  return w.finds(id).length > count
}
test('SW-OUT-04 a find withdrawn unread by the owner\'s Stop is told again, a bounded number of times; once read it is over', async (t) => {
  const w = await watchWorld(t)
  const ids = [await KINDS['a watching task'].make(w), await KINDS['a watching task'].make(w)]
  await w.pass(STEP)
  for (const run of w.open()) await run.end(found(LAMP))
  const [often, once] = ids
  let told = 1
  while (told < 20 && await unread(w, often)) told += 1
  assert.ok(told >= 2 && told <= 6, 'told ' + told + ' times')
  assert.equal(await unread(w, once), true)
  assert.ok(shown(w, w.finds(once).at(-1)).includes(LAMP))
  await w.projectTurn(P.own)
  await w.pass(HOUR)
  assert.equal(w.finds(once).length, 2)
})
const deliverable = (w, id) => w.finds(id).filter((record) => record.handed === null && w.io.view().isCurrent(record) && !w.io.view().isObsolete(record))
for (const [what, change] of Object.entries({ 'its task is dropped': (w, id) => w.change(id, { status: S.dropped }), 'the watch is resumed': (w, id) => w.steer('resume', id), 'the watch is changed': (w, id) => w.change(id, { watch: { prompt: 'x' } }) })) {
  test('SW-OUT-05 a find not read yet stands when ' + what + ', and is told again if that turn is stopped too', async (t) => {
    const w = await watchWorld(t)
    const id = await KINDS['a watching task'].make(w)
    await w.round(id, found(LAMP))
    accepted(await change(w, id))
    await w.look()
    assert.equal(deliverable(w, id).length, 1)
    assert.equal(await unread(w, id), true)
    assert.ok((await w.projectTurn(P.own)).some((record) => record.text.includes(LAMP)))
  })
}
test('SW-OUT-06 a find not handed to core yet follows its task to another Project', async (t) => {
  const w = await watchWorld(t)
  const id = await KINDS['a watching task'].make(w)
  const queue = w.core.instance.boardQueue
  const { enqueueForProject } = queue
  queue.enqueueForProject = async () => { throw Object.assign(new Error('fbtest'), { code: 'wake-unavailable' }) }
  await w.round(id, found(LAMP))
  accepted(await w.change(id, { project_id: P.sib }))
  queue.enqueueForProject = enqueueForProject
  await w.leave()
  await w.comeBack()
  assert.deepEqual(deliverable(w, id).map((record) => record.delivery.projectId), [P.sib])
})

test('SW-OUT-17 a find core has taken already is told by the session that managed the task when it was found, although the task moved since: once, and not by the new one', async (t) => {
  const w = await watchWorld(t)
  const id = await KINDS['a watching task'].make(w)
  await w.round(id, found(LAMP))
  accepted(await w.change(id, { project_id: P.sib }))
  await w.look()
  assert.deepEqual(deliverable(w, id).map((record) => record.delivery.projectId), [P.own])
  const told = []
  for (const project of [P.sib, P.own, P.sib, P.own]) told.push((await w.projectTurn(project)).filter((record) => record.text.includes(LAMP)).length)
  assert.deepEqual(told, [0, 1, 0, 0])
})

const waitFor = (taskId) => ({ title: 'fbtest waiting', goal: 'g', criteria: 'c', background: 'b', status: S.blocked, block: { reason: 'fbtest wait', hook: { kind: 'dependency', taskId } } })
const dependent = async (w, taskId) => accepted(await w.manage(P.own, TOOL.add, { tasks: [waitFor(taskId)] })).created[0].id
const lifted = (w, id) => w.task(id).block?.unlockedAt !== undefined
test('SW-OUT-07 a find releases the task that waits for a watching task, once; nothing else does, and one on a work task does not', async (t) => {
  const w = await watchWorld(t)
  const id = await KINDS['a watching task'].make(w)
  await set(w, T1.own2, P.own)
  const [waiting, onWork] = [await dependent(w, id), await dependent(w, T1.own2)]
  const wakes = () => [...w.io.task, ...w.io.project].filter((record) => record.wake && record.payloadRef.taskIds?.includes(waiting)).length
  await w.pass(STEP)
  for (const run of w.open()) await run.end(NOTHING)
  await w.pass(STEP)
  await w.runsOf(id).at(-1).end(failed('X'))
  assert.deepEqual([lifted(w, waiting), wakes()], [false, 0])
  await w.runsOf(T1.own2).at(-1).end(found('x'))
  await w.round(id, found(LAMP))
  await w.look()
  assert.deepEqual([lifted(w, waiting), lifted(w, onWork), wakes()], [true, false, 1])
  accepted(await w.steer('resume', id))
  await w.round(id, found('again'))
  await w.look()
  assert.equal(wakes(), 1)
})

// ------------------------------------------------------------------------------------------------------- a work task that waits for its watch

/** `turns` completed turns of the task's session, `STEP` apart, the checks finding nothing; answers how many reminders came. */
async function reminders(w, id, turns) {
  let count = 0
  for (let i = 0; i < turns; i += 1) {
    count += (await w.taskTurn(id)).filter((record) => record.wake).length
    await w.pass(STEP)
    for (const run of w.open()) await run.end(NOTHING)
  }
  return count
}
const unhandled = (w, id, manager) => w.managerLane(manager, id).filter((record) => record.payloadRef?.failure === 'unhandled').length
const wakeState = async (w, id, manager) => accepted(await w.manage(manager, TOOL.read, { taskIds: [id] })).tasks[0].wake.state
test('SW-OUT-08 a task whose own session set the watch is not reminded and never reported; one whose manager set it, or that has none, is reminded three times and then reported', async (t) => {
  const w = await watchWorld(t)
  await own(w, T1.own)
  await set(w, T1.sib, P.sib)
  const seen = []
  for (const [id, manager] of [[T1.own, P.own], [T1.sib, P.sib], [T1.def, P.default]]) seen.push([await reminders(w, id, 7), unhandled(w, id, manager)])
  assert.deepEqual(seen, [[0, 0], [3, 1], [3, 1]])
  assert.deepEqual([await wakeState(w, T1.own, P.own), w.doc().wakes[T1.own]?.stall], ['waiting', undefined])
})
test('SW-OUT-09 a manager\'s change of the watch the session set keeps it the session\'s; the owner\'s words not read yet still reach that session', async (t) => {
  const w = await watchWorld(t)
  accepted(await w.change(T1.own, { status: S.done }))
  accepted(await w.ownerPost(ROUTE.reopen, { taskId: T1.own, expectedVersion: w.task(T1.own).version, instruction: 'fbtest go on like this' }))
  await own(w, T1.own)
  accepted(await w.change(T1.own, { watch: { everyMinutes: 99 } }))
  const got = await w.taskTurn(T1.own)
  assert.equal(got.filter((record) => record.wake && record.text.includes('fbtest go on like this')).length, 1, json(w.laneOf(T1.own).map(({ key }) => key)))
  assert.equal(await reminders(w, T1.own, 4), 0)
})
for (const [how, stop, quote] of [
  ['found something', (w, id) => w.round(id, found(LAMP)), LAMP], ['was paused', async (w, id) => accepted(await w.steer('pause', id))], ['was ended', async (w, id) => accepted(await w.own(id, TOOL.own, { taskId: id, watch: null }))],
]) {
  test('SW-OUT-10 its watch ' + how + ': the session is reminded again, as if anew' + (quote ? ', with what was found' : ''), async (t) => {
    const w = await watchWorld(t)
    await own(w, T1.own)
    await reminders(w, T1.own, 4)
    await stop(w, T1.own)
    await w.look()
    const fresh = w.reminders(T1.own).filter((record) => record.handed === null && w.io.view().isCurrent(record))
    assert.equal(fresh.length, 1)
    const text = shown(w, fresh[0])
    assert.equal(text.includes('Its watch found: '), quote !== undefined, text)
    if (quote) assert.ok(text.includes(quote), text)
    assert.equal(await reminders(w, T1.own, 6), 3)
    assert.equal(unhandled(w, T1.own, P.own), 1)
  })
}

test('SW-OUT-11 what managers and the task\'s session are shown of the board does not change with a check, and tells no time of one', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY })
  await set(w, T1.def, P.default)
  await w.addWatch(P.default, { everyMinutes: EVERY })
  const texts = async () => { const all = []; for (const project of [P.default, P.own]) all.push(...evaluateContexts(await w.infoOf(project)).map(({ text }) => text)); return all.join('\n') }
  const before = await texts()
  assert.ok(before.includes(id), 'harness: the watch is in there')
  assert.doesNotMatch(before, /nextCheckAt|lastCheck/)
  await w.pass(STEP)
  assert.equal(await texts(), before, 'while they run')
  for (const [n, run] of w.open().entries()) await run.end(n === 0 ? failed('X') : { ...NOTHING, note: 'x' })
  assert.equal(await texts(), before, 'after them')
})

// ------------------------------------------------------------------------------------------------------- close and reopen, stored boards

const reopen = (w, id, instruction) => w.ownerPost(ROUTE.reopen, { taskId: id, expectedVersion: w.task(id).version, instruction })
test('SW-OUT-12 a closed task\'s watch is paused; reopened it stays so until it is resumed, and whoever leads the task gets the owner\'s words', async (t) => {
  const w = await watchWorld(t)
  const id = await KINDS['a watching task'].make(w)
  const fired = await KINDS['a watching task'].make(w)
  await set(w, T1.own, P.own)
  await w.pass(STEP)
  for (const run of w.open()) await run.end(run.taskId === fired ? found(LAMP) : NOTHING)
  for (const [task, status, lane] of [[id, S.dropped, () => w.managerLane(P.own, id)], [fired, S.dropped, () => w.managerLane(P.own, fired)], [T1.own, S.done, () => w.laneOf(T1.own)]]) {
    accepted(await w.change(task, { status }))
    assert.equal(w.watch(task).dueAt, undefined, 'does not run')
    await nothing(w, () => w.steer('resume', task), CODE.conflict, 'closed')
    const words = 'fbtest look again ' + task
    accepted(await reopen(w, task, words))
    assert.equal(w.watch(task).state, STATE.paused)
    assert.equal(lane().filter((record) => record.wake && record.handed === null && w.io.view().isCurrent(record) && shown(w, record).includes(words)).length, 1, json(lane().map(({ key }) => key)))
  }
  const { length } = w.runs
  await w.pass(3 * STEP)
  assert.equal(w.runs.length, length)
  accepted(await w.steer('resume', id))
  assert.equal(w.watch(id).dueAt, Date.now() + STEP)
})

const GOOD = Object.freeze({ id: 'wa_fbtest', prompt: PROMPT, everyMinutes: 60, state: STATE.armed, dueAt: START + HOUR })
const stored = (watch) => ({ ...clone(board()), tasks: [{ ...clone(taskRecord({ id: tid(90), projectId: P.own, status: S.watching })), kind: 'watching', note: '', taskSessionId: null, watch: clone(watch) }] })
/** Whether the board's strict reader takes that stored watch (DSH reads the domain through the same check, which the memory domain leaves out). */
const reads = async (watch) => (await memoryBoardStore(stored(watch))).restamp().then(() => true, ({ code }) => (code === 'board-unavailable' ? false : code))
test('SW-OUT-13 a stored watch in each of its states is read; a damaged one makes the board refuse, never repair', async () => {
  const { dueAt: _due, ...still } = GOOD
  const { id: _id, ...noId } = GOOD
  for (const watch of [GOOD, { ...still, state: STATE.paused }, { ...still, state: STATE.fired, firedAt: 5, found: { text: 'x', at: 5 } }, { ...GOOD, own: true, note: 'x', lastCheck: { at: 5, failed: true, code: 'X' }, running: { id: 'wc_1', at: 1 } }]) assert.equal(await reads(watch), true, json(watch))
  for (const [label, watch] of Object.entries({
    'a blank prompt': { ...GOOD, prompt: ' ' }, 'no arm': noId, 'an unknown state': { ...GOOD, state: 'retired' }, 'zero minutes': { ...GOOD, everyMinutes: 0 }, 'half a minute': { ...GOOD, everyMinutes: 0.5 },
    'minutes as text': { ...GOOD, everyMinutes: '60' }, 'armed without a deadline': still, 'a deadline as text': { ...GOOD, dueAt: 'soon' },
  })) assert.equal(await reads(watch), false, label)
})
test('SW-OUT-14 old cards on a board in use do not change and are never checked, but an old timer still fires at its time and tells its manager', async (t) => {
  const cards = oldCards().map((card) => (card.id === OLD.armed ? { ...card, watch: { ...card.watch, dueAt: START + 100 * HOUR } } : card))
  const w = await watchWorld(t, { doc: board({ tasks: cards }) })
  const before = json(Object.values(OLD).map((id) => w.task(id)))
  for (let i = 0; i < 4; i += 1) await w.pass(24 * HOUR)
  assert.equal(json(Object.values(OLD).map((id) => w.task(id))), before)
  await w.pass(4 * HOUR)
  assert.deepEqual([w.watch(OLD.armed).state, w.runs.length], [STATE.fired, 0])
  assert.ok(w.managerLane(P.own, OLD.armed).some(({ wake }) => wake))
})
test('SW-OUT-15 an old scheduled watch that had found its reply still satisfies what waits for it, one that had not does not; nothing new may wait for either', async (t) => {
  const waits = (id, on) => clone(taskRecord({ id, projectId: P.own, status: S.blocked, block: { id: 'block:' + id, reason: 'fbtest', hook: { kind: 'dependency', taskId: on } } }))
  const [met, unmet] = [tid(91), tid(92)]
  const w = await watchWorld(t, { doc: board({ tasks: [...oldCards(), waits(met, OLD.replied), waits(unmet, OLD.scheduled)] }) })
  await w.look()
  assert.deepEqual([lifted(w, met), lifted(w, unmet)], [true, false])
  for (const on of [OLD.scheduled, OLD.replied, OLD.retired]) {
    await nothing(w, () => w.manage(P.own, TOOL.add, { tasks: [waitFor(on)] }), [CODE.invalid, 'SCRIPT_WATCH_RETIRED'], on)
    await nothing(w, () => w.change(T1.own, { status: S.blocked, block: waitFor(on).block }), [CODE.invalid, 'SCRIPT_WATCH_RETIRED'], on)
  }
  accepted(await w.change(unmet, { status: S.blocked, block: waitFor((await w.addWatch(P.own)).id).block }), 'relinked to a new watch')
})
test('SW-OUT-16 an old card\'s own session still arms it with a hook, and cannot give it a prompt', async (t) => {
  const cards = oldCards().map((card) => (card.id === OLD.fired ? { ...card, taskSessionId: 'session-fishball-task-fbtest-old' } : card))
  const w = await watchWorld(t, { doc: board({ tasks: cards }) })
  const call = (args) => w.own(OLD.fired, TOOL.own, { taskId: OLD.fired, ...args })
  refused(await call({ watch: { prompt: PROMPT } }), CODE.conflict)
  accepted(await call({ hook: { title: 'fbtest again', kind: 'timer', delayMs: 60_000 } }))
  assert.deepEqual([w.watch(OLD.fired).state, w.watch(OLD.fired).dueAt], [STATE.armed, START + 60_000])
})
