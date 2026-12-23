/**
 * One plugin tells one task that something changed (`manager.enqueueWake({taskId, key})`): what happens to the record
 * after it was taken, black box. Expectations come from docs/design/remove-script-watch/PLAN.md section 5, requirements
 * C4 (archived), C6 (the delivered message), C8/C9 (after it is finished), C10 (checked again before delivery, restart),
 * and the owner's changes of 2026-12-24 (A own Session gained, B a close in flight, D a lost settlement):
 * | before delivery | the record |
 * | grant removed, task moved (its own Session gained as well or not), closed | withdrawn: delivered nowhere, not queued again |
 * | its own Session gained | delivered once, to that Session, behind its brief |
 * | a close in flight | waits on every lane; the close refused: delivered once; completed: as closed |
 * | closed, the record on the task's own lane | held there, since a refused close changes back; withdrawn once reopened |
 * | board paused, task stopped, port gone | waits, and is delivered once after that ends |
 * | core restarts, also with its admission not yet recorded | delivered once |
 * | DSH killed between the hand-over and the reading, its own Session gained by the next start | delivered once, to that Session |
 * Level: end to end through core's composed main row (./task-wake/world.mjs): real main, Project and task Sessions, queue,
 * driver and logs, a scripted model, a stand-in board; the quiet window is 1 s. The call's contract: plugin-task-wake.test.mjs.
 */
import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { WAKE_ORIGIN, isWorkItem } from 'fishball-shared/wake-source'
import { P4, createTask, ensureProject, logDirOf, postMain, readLog, textBlock, waitIdle } from './project/p4-world.mjs'
import { R, TW, bootTaskWake, grant, internalKey, json, oldForm, refused, sleep, taskWakeBoard, waitFor, withP4, withTaskWake } from './task-wake/world.mjs'

/** Opens main, Project P and a Session for each of `own`, each idle after its first turn: {main, P, [taskId]: sessionId}. */
async function openSessions(w, own = []) {
  const sessions = { main: (await postMain(w.raw)).sessionId }
  w.board.seedProject(TW.P)
  sessions.P = (await ensureProject(w.raw, w.board, TW.P)).sessionId
  for (const id of own) sessions[id] = (await createTask(w.raw, id)).sessionId
  return sessions
}
const deliveredOnce = (w, sessions, id, key, home) => waitFor(async () => json(await w.places(sessions, internalKey(id, key))) === json({ [home]: 1 }),
  { label: id + ' delivered once, to ' + home })
/** Waits until (taskId, key) is finished and answers its receipt's outcome. */
async function outcomeOf(w, id, key) {
  await waitFor(() => w.pending(id, key).length === 0 && w.entries(id, key).length === 1, { label: id + ' is finished' })
  return w.entries(id, key)[0].outcome
}
/** Harness: from now on nothing this core writes reaches the durable queue; answers the write it had. */
function stopWrites(t, w) {
  const write = w.queueGlobal.set.bind(w.queueGlobal)
  t.mock.method(w.queueGlobal, 'set', async () => { throw new Error('fbtest: the process has stopped') })
  return write
}
/** Harness: the durable queue as a stop of the process left it, with the `records` still waiting; this core writes no more. */
async function stopWith(t, w, records) {
  const keys = new Set(records.map(({ key }) => key))
  await stopWrites(t, w)({ ...w.state(), pending: records, terminal: w.state().terminal.filter(({ key }) => !keys.has(key)), settled: [], awaitingRequests: [] })
}
/** Finished without being delivered; whether core discards it or takes it back at admission (dismissed) is its own. */
const withdrawn = async (w, id, key) => assert.notEqual(await outcomeOf(w, id, key), TW.outcome.admitted, id + ': withdrawn, not delivered')

test('C5 C6 C8 C9 end to end: a task with its own Session, one of a Project and one of Default are each told once, in one place, as a plugin\'s news and never the owner\'s; the finished key adds nothing, a new key is news again', TW.options, async (t) => {
  const unstarted = 'proj_tw_unstarted'
  const tasks = {
    't-own': { home: 't-own', projectId: TW.P }, 't-own-unstarted': { home: 't-own-unstarted', projectId: unstarted },
    't-P': { home: 'P', projectId: TW.P }, 't-default': { home: 'main', projectId: TW.default },
  }
  const each = (run) => Promise.all(Object.entries(tasks).map(([id, row]) => run(id, row)))
  await withTaskWake(t, { quiet: TW.deliver, grants: Object.entries(tasks).map(([id, { projectId }]) => grant(id, projectId)) }, async (w) => {
    for (const [id, { projectId }] of Object.entries(tasks)) w.seed(id, { projectId })
    w.board.state.projects.set(unstarted, { projectId: unstarted, bound: false, sessionId: null, status: null, handoff: null })
    const sessions = await openSessions(w, ['t-own', 't-own-unstarted'])
    const manager = await w.managerOf(TW.plugin)
    await each((id) => w.wake(id, 'k1'))
    await each(async (id, { home, projectId }) => {
      await deliveredOnce(w, sessions, id, 'k1', home)
      const [{ item, message, turn }] = await w.delivered(sessions[home], internalKey(id, 'k1'))
      assert.deepEqual([item.origin, item.source, item.ref], [WAKE_ORIGIN.plugin, TW.plugin, { taskId: id, projectId, key: 'k1' }], id)
      assert.equal(isWorkItem(item), false, id + ': not a work item')
      assert.ok(json(message.content.slice(...item.blocks)).includes(id), id + ': the text names the task: ' + json(message.content))
      const agent = await waitFor(() => w.raw.ctx.agents.get(sessions[home]), { label: 'live Session ' + home })
      assert.deepEqual(await manager.ownerInputBlocks(agent.session, turn), [], id + ': no owner input in that turn')
      assert.equal(await outcomeOf(w, id, 'k1'), TW.outcome.admitted, id)
    })
    assert.ok(!json(manager.userTexts({ limit: 50, maxChars: 1_000 })).includes(TW.plugin), 'never among the owner\'s words')
    await each((id) => w.unchanged(() => w.wake(id, 'k1'), id + ': the finished key'))
    await each((id) => w.wake(id, 'k2'))
    await each((id, { home }) => deliveredOnce(w, sessions, id, 'k2', home))
    await each((id, { home }) => deliveredOnce(w, sessions, id, 'k1', home))
  })
})

test('C8 ST a finished key stays known: admitted on main and then the task got its own Session, or its outcome was dismissed: nothing is added; once its receipt was compacted it is news again', TW.options, async (t) => {
  const receipts = 1
  await withTaskWake(t, { quiet: TW.deliver, grants: [grant('t')], noticeJournal: { keys: receipts, slackPercent: 1 } }, async (w) => {
    w.seed('t')
    const { sessionId: main } = await postMain(w.raw)
    await w.wake('t', 'k')
    await deliveredOnce(w, { main }, 't', 'k', 'main')
    assert.equal(await outcomeOf(w, 't', 'k'), TW.outcome.admitted)
    w.patch('t', { taskSessionId: 'session-fbtest-tw-later' })
    await w.unchanged(() => w.wake('t', 'k'), 'admitted, now with its own Session')
    w.patch('t', { taskSessionId: null })
    // Harness: the receipt as a Stop of the claimed message leaves it.
    await w.queueGlobal.set({ ...w.state(), terminal: w.state().terminal.map((entry) => ({ ...entry, outcome: TW.outcome.dismissed })) })
    await w.unchanged(() => w.wake('t', 'k'), 'dismissed')
    await (await w.managerOf(TW.plugin)).enqueueWake(['a', 'b', 'c'].map((key) => oldForm(key)))
    await waitFor(() => w.state().pending.length === 0 && w.state().terminal.length === receipts, { label: 'the oldest receipts were compacted' })
    assert.equal(w.entries('t', 'k').length, 0, 'harness: the receipt is gone')
    await w.wake('t', 'k')
    await waitFor(async () => (await w.delivered(main, internalKey('t', 'k'))).length === 2, { label: 'the compacted key is delivered as new' })
  })
})

test('C4 ST an archived Session, the task\'s own or its Project\'s, refuses with wake-unavailable and queues nothing for anyone; unarchived it takes the call', TW.options, async (t) => {
  const tasks = { 't-own': 't-own', 't-P': 'P' }
  await withTaskWake(t, { quiet: TW.deliver, grants: Object.keys(tasks).map((id) => grant(id, TW.P)) }, async (w) => {
    for (const id of Object.keys(tasks)) w.seed(id, { projectId: TW.P })
    const sessions = await openSessions(w, ['t-own'])
    const registry = w.raw.ctx.get('workspaceRegistry')
    for (const [id, home] of Object.entries(tasks)) {
      await registry.archiveSession(sessions[home], { stopActivity: true })
      await w.unchanged(() => refused(() => w.wake(id, 'k'), R.unavailable, id + ' archived'), id + ' archived')
      await registry.unarchiveSession(sessions[home])
      await w.wake(id, 'k')
      await deliveredOnce(w, sessions, id, 'k', home)
    }
  })
})

// ------------------------------------------------------------------------------------------------ C10

test('C10 DT what changed before delivery withdraws the record from each lane: grant removed, task moved, task closed (main and Project lanes); it reaches nobody, is not queued again and stays known', TW.options, async (t) => {
  const changes = {
    removed: { again: R.invalid },
    moved: { patch: ({ projectId }) => ({ projectId: projectId === TW.P ? TW.default : TW.P }), again: R.conflict },
    closed: { patch: () => ({ open: false }), again: R.taskClosed },
  }
  const lanes = { main: TW.default, P: TW.P, own: TW.default }
  // A closed task's own lane is held, not emptied: the next test.
  const elsewhere = ['own-closed']
  const rows = Object.entries(lanes).flatMap(([lane, projectId]) => Object.entries(changes)
    .filter(([change]) => !elsewhere.includes(lane + '-' + change)).map(([change, rest]) => ({ id: lane + '-' + change, lane, projectId, change, ...rest })))
  const grantsOf = (list) => list.flatMap(({ id }) => [grant(id), grant(id, TW.P)])
  await withTaskWake(t, { quiet: TW.deliver, grants: grantsOf(rows) }, async (w) => {
    for (const { id, projectId } of rows) w.seed(id, { projectId })
    const sessions = await openSessions(w, rows.filter(({ lane }) => lane === 'own').map(({ id }) => id))
    await Promise.all(rows.map(({ id }) => w.wake(id, 'k')))
    for (const { id } of rows) assert.equal(w.pending(id, 'k').length, 1, 'harness: ' + id + ' is still pending')
    for (const { id, patch, ...row } of rows) if (patch !== undefined) w.patch(id, patch(row))
    await w.setGrants(grantsOf(rows.filter(({ change }) => change !== 'removed')))
    for (const { id } of rows) await withdrawn(w, id, 'k')
    for (const { id, again } of rows) {
      await w.unchanged(() => refused(() => w.wake(id, 'k'), again, id + ' again'), id + ' again')
    }
    await w.windowPassed(sessions.main)
    for (const { id } of rows) {
      assert.deepEqual(await w.places(sessions, internalKey(id, 'k')), {}, id + ': delivered nowhere')
      assert.equal(w.entries(id, 'k').length, 1, id + ': not queued again')
    }
    // C9: the withdrawn one is settled, so the next change of that task is news.
    await w.wake('main-moved', 'k2')
    await deliveredOnce(w, sessions, 'main-moved', 'k2', 'P')
  })
})

test('C10 ST a task closed while its record waits on its own Session\'s lane: held there, delivered to nobody and moved nowhere; reopened, the old record is withdrawn and new news arrives', TW.options, async (t) => {
  await withTaskWake(t, { quiet: TW.deliver, grants: [grant('t')] }, async (w) => {
    w.seed('t')
    const sessions = await openSessions(w, ['t'])
    await w.wake('t', 'k')
    const [{ target }] = w.pending('t', 'k')
    w.patch('t', { open: false })
    w.boardChanged()
    await w.windowPassed(sessions.main)
    assert.deepEqual(w.entries('t', 'k').map((entry) => entry.target), [target], 'closed: the one record stays on its lane')
    assert.equal(w.pending('t', 'k').length, 1, 'closed: it is held')
    assert.deepEqual(await w.places(sessions, internalKey('t', 'k')), {}, 'closed: delivered to nobody')
    w.patch('t', { open: true, generation: 2 })
    w.boardChanged()
    await withdrawn(w, 't', 'k')
    await w.wake('t', 'k2')
    await deliveredOnce(w, sessions, 't', 'k2', 't')
    assert.deepEqual(await w.places(sessions, internalKey('t', 'k')), {}, 'reopened: the old record reached nobody')
  })
})

test('C10 ST a paused board, a stopped task and a missing port only delay it: nothing is delivered or withdrawn meanwhile, the same call is refused, and it arrives once afterwards', TW.options, async (t) => {
  const rows = ['paused', 'stopped', 'port'].flatMap((hold) => ['main', 'P', 'own'].map((lane) => ({ id: lane + '-' + hold, hold, lane, projectId: lane === 'P' ? TW.P : TW.default })))
  const homeOf = ({ id, lane }) => (lane === 'own' ? id : lane)
  await withTaskWake(t, { quiet: TW.deliver, grants: rows.map(({ id, projectId }) => grant(id, projectId)) }, async (w) => {
    for (const { id, projectId } of rows) w.seed(id, { projectId })
    const sessions = await openSessions(w, rows.filter(({ lane }) => lane === 'own').map(({ id }) => id))
    const during = async (held, begin, end, label) => {
      await Promise.all(held.map(({ id }) => w.wake(id, 'k')))
      begin()
      await w.windowPassed(sessions.main)
      for (const { id } of held) {
        assert.deepEqual(await w.places(sessions, internalKey(id, 'k')), {}, id + ': nothing delivered while ' + label)
        assert.equal(w.pending(id, 'k').length, 1, id + ': waits while ' + label)
        await w.unchanged(() => refused(() => w.wake(id, 'k'), R.unavailable, id + ' while ' + label), id + ' while ' + label)
      }
      end()
      await Promise.all(held.map((row) => deliveredOnce(w, sessions, row.id, 'k', homeOf(row))))
    }
    const [portless, state] = [rows.filter(({ hold }) => hold === 'port'), rows.filter(({ hold }) => hold !== 'port')]
    const hold = (on) => {
      for (const { id, hold: kind } of state) {
        if (kind === 'stopped') w.patch(id, { stopped: on })
        else w.board.paused[on ? 'add' : 'delete'](id)
      }
      w.boardChanged()
    }
    await during(state, () => hold(true), () => hold(false), 'paused or stopped')
    await during(portless, () => w.raw.withdrawPort(), () => w.raw.registerPort(w.board.port), 'no port is held')
  })
})

test('C10 ST a restart keeps a waiting record and delivers it once, on its lane, the same key still known; one whose grant is gone by then is withdrawn', TW.options, async (t) => {
  const tasks = { 't-main': { projectId: TW.default, home: 'main' }, 't-P': { projectId: TW.P, home: 'P' }, 't-own': { projectId: TW.P, home: 't-own' }, 't-ungranted': { projectId: TW.default } }
  const grants = Object.entries(tasks).map(([id, { projectId }]) => grant(id, projectId))
  const board = taskWakeBoard()
  await withP4(t, async (api) => {
    const sessions = await bootTaskWake(api, { board, quiet: TW.deliver, grants }, async (w) => {
      for (const [id, { projectId }] of Object.entries(tasks)) w.seed(id, { projectId })
      const opened = await openSessions(w, ['t-own'])
      await Promise.all(Object.keys(tasks).map((id) => w.wake(id, 'k')))
      for (const id of Object.keys(tasks)) board.paused.add(id)
      await w.windowPassed(opened.main)
      for (const id of Object.keys(tasks)) assert.equal(w.pending(id, 'k').length, 1, 'harness: ' + id + ' waits at the restart')
      return opened
    })
    board.paused.clear()
    await bootTaskWake(api, { board, quiet: TW.deliver, grants: grants.filter(({ taskId }) => taskId !== 't-ungranted') }, async (w) => {
      for (const [id, { home }] of Object.entries(tasks)) if (home !== undefined) await deliveredOnce(w, sessions, id, 'k', home)
      await withdrawn(w, 't-ungranted', 'k')
      await w.unchanged(() => w.wake('t-main', 'k'), 'the same key after the restart')
      await w.windowPassed(sessions.main)
      for (const [id, { home }] of Object.entries(tasks)) {
        assert.deepEqual(await w.places(sessions, internalKey(id, 'k')), home === undefined ? {} : { [home]: 1 }, id + ': still in one place')
      }
    })
  })
})

// --------------------------------------------------------------- A: its own Session gained before the hand-over

/** Two tasks without a Session, whose records wait on main's lane and on P's: {taskId: lane}. */
const SESSIONLESS = Object.freeze({ 't-main': 'main', 't-P': 'P' })
const idsOf = Object.keys(SESSIONLESS)
const projectOf = (id) => (SESSIONLESS[id] === 'P' ? TW.P : TW.default)
const sessionlessGrants = idsOf.map((id) => grant(id, projectOf(id)))
const each = (run) => Promise.all(idsOf.map(run))
const withSessionless = (t, scenario, grants = sessionlessGrants) => withTaskWake(t, { quiet: TW.deliver, grants }, async (w) => {
  for (const id of idsOf) w.seed(id, { projectId: projectOf(id) })
  await scenario(w, await openSessions(w))
})
const wakeEach = (w) => each((id) => w.wake(id, 'k'))
/** The board starts each task's own Session, as its manager would; {taskId: sessionId}. */
const startEach = async (w) => Object.fromEntries(await each(async (id) => [id, (await createTask(w.raw, id)).sessionId]))
const pauseEach = (w, on) => {
  for (const id of idsOf) w.board.paused[on ? 'add' : 'delete'](id)
  w.boardChanged()
}
/** Every record of the two waits and nobody has read it. */
async function waiting(w, sessions, label) {
  for (const id of idsOf) {
    assert.equal(w.pending(id, 'k').length, 1, id + ': waits ' + label)
    assert.deepEqual(await w.places(sessions, internalKey(id, 'k')), {}, id + ': read by nobody ' + label)
  }
}
/** Each task's own Session, and nobody else, reads its notice once; the same call then adds nothing. */
async function readByOwnSessions(w, sessions) {
  await each((id) => deliveredOnce(w, sessions, id, 'k', id))
  await each((id) => waitFor(() => w.pending(id, 'k').length === 0, { label: id + ' is settled' }))
  for (const id of idsOf) await w.unchanged(() => w.wake(id, 'k'), id + ' again')
  await w.windowPassed(sessions.main)
  for (const id of idsOf) assert.deepEqual(await w.places(sessions, internalKey(id, 'k')), { [id]: 1 }, id + ': still read once, by its own Session')
}

/** The board binds each Session but answers core only on `release`: the Session is the task's, its brief not yet sent. */
function holdBriefs(board) {
  const bind = board.port.bindTaskSession
  const gate = Promise.withResolvers()
  board.port.bindTaskSession = async (request) => {
    const result = await bind(request)
    await gate.promise
    return result
  }
  return gate.resolve
}

test('A ST a task without a Session gains its own before the hand-over: that Session reads the notice once, main and the Project never', TW.options, async (t) => {
  await withSessionless(t, async (w, sessions) => {
    await wakeEach(w)
    await waiting(w, sessions, 'when the Session starts')
    await readByOwnSessions(w, { ...sessions, ...await startEach(w) })
  })
})

test('A ST the Session is bound but its brief is still on its way when the notice falls due: the notice waits and is read behind the brief', TW.options, async (t) => {
  await withSessionless(t, async (w, sessions) => {
    const release = holdBriefs(w.board)
    await wakeEach(w)
    const starting = startEach(w)
    try {
      await each((id) => waitFor(() => w.board.state.tasks.get(id).taskSessionId, { label: id + ' bound' }))
      await w.windowPassed(sessions.main)
      await waiting(w, sessions, 'while the brief is on its way')
    } finally { release() }
    const own = await starting
    await readByOwnSessions(w, { ...sessions, ...own })
    for (const id of idsOf) {
      const inputs = (await readLog(w.raw, own[id])).filter(({ type }) => type === 'user/message').map(({ data }) => data)
      const brief = inputs.findIndex(({ source }) => source.kind === 'fishball-task-brief')
      const news = inputs.findIndex(({ source }) => source.items?.some(({ key }) => key === internalKey(id, 'k')))
      assert.ok(brief >= 0 && brief < news, id + ': the brief first: ' + json(inputs.map(({ source }) => source.kind)))
    }
  })
})

test('A ST the lane was busy past the window and the Session was gained meanwhile: once the lane is free, only the own Session reads the notice', TW.options, async (t) => {
  await withSessionless(t, async (w, sessions) => {
    const lanes = Object.values(SESSIONLESS).map((lane) => sessions[lane])
    const gate = Promise.withResolvers()
    const busy = new Set()
    w.raw.modelState.hook = async ({ sessionId }) => {
      if (!lanes.includes(sessionId)) return
      busy.add(sessionId)
      await gate.promise
    }
    try {
      const { createUserMessage } = await w.raw.sdk.host('dsh-llm')
      for (const id of lanes) w.raw.ctx.agents.get(id).followup(createUserMessage({ source: { kind: 'user' }, content: [textBlock('fbtest a long turn')] }))
      await waitFor(() => busy.size === lanes.length, { label: 'harness: both lanes run a turn' })
      await wakeEach(w)
      await sleep(TW.deliver * 1_500)
      await waiting(w, sessions, 'while its lane is busy')
      const own = await startEach(w)
      gate.resolve()
      await readByOwnSessions(w, { ...sessions, ...own })
    } finally { gate.resolve() }
  })
})

test('A ST the notice was handed to its lane and came back, the board being paused at that moment; the Session is gained during the pause: the own Session reads it once', TW.options, async (t) => {
  await withSessionless(t, async (w, sessions) => {
    const handed = new Set()
    for (const id of idsOf) {
      const agent = await waitIdle(w.raw.ctx.agents.get(sessions[SESSIONLESS[id]]), id + '\'s lane is idle')
      // An idle lane starts running because the notice was handed to it: the board pauses right then.
      agent.ctx.on('agent/status', ({ status }) => {
        if (status !== 'running' || handed.has(id)) return
        handed.add(id)
        w.board.paused.add(id)
      })
    }
    await wakeEach(w)
    await waitFor(() => handed.size === idsOf.length, { label: 'harness: both were handed over' })
    await w.windowPassed(sessions.main)
    await waiting(w, sessions, 'after it came back')
    const own = await startEach(w)
    pauseEach(w, false)
    await readByOwnSessions(w, { ...sessions, ...own })
  })
})

test('A ST core restarts while the notice waits and the Session was gained before: the own Session reads it once', TW.options, async (t) => {
  const board = taskWakeBoard()
  const options = { board, quiet: TW.deliver, grants: sessionlessGrants }
  await withP4(t, async (api) => {
    const sessions = await bootTaskWake(api, options, async (w) => {
      for (const id of idsOf) w.seed(id, { projectId: projectOf(id) })
      const opened = await openSessions(w)
      await wakeEach(w)
      const before = w.state().pending
      pauseEach(w, true)
      const all = { ...opened, ...await startEach(w) }
      // Core stopped before it did anything about the new Sessions.
      await stopWith(t, w, before)
      await waiting(w, all, 'at the restart')
      return all
    })
    board.paused.clear()
    await bootTaskWake(api, options, (w) => readByOwnSessions(w, sessions))
  })
})

// ------------------------------------------------------------------------------------ C: checked at that hand-over too

test('C DT gaining a Session does not carry a stale notice along: the task also moved, or the grant was removed while the Session started: withdrawn, read by nobody', TW.options, async (t) => {
  const both = [...sessionlessGrants, ...idsOf.map((id) => grant(id, projectOf(id) === TW.P ? TW.default : TW.P))]
  const changes = {
    moved: (w) => { for (const id of idsOf) w.patch(id, { projectId: projectOf(id) === TW.P ? TW.default : TW.P }) },
    'grant removed': (w) => w.setGrants([]),
  }
  for (const [label, change] of Object.entries(changes)) {
    await withSessionless(t, async (w, sessions) => {
      const release = holdBriefs(w.board)
      await wakeEach(w)
      const starting = startEach(w)
      try {
        await each((id) => waitFor(() => w.board.state.tasks.get(id).taskSessionId, { label: id + ' bound' }))
        await change(w)
      } finally { release() }
      const all = { ...sessions, ...await starting }
      w.boardChanged()
      await each((id) => waitFor(() => w.pending(id, 'k').length === 0, { label: id + ' withdrawn, ' + label }))
      await w.windowPassed(sessions.main)
      for (const id of idsOf) assert.deepEqual(await w.places(all, internalKey(id, 'k')), {}, id + ': read by nobody, ' + label)
    }, both)
  }
})

// ------------------------------------------------------------------------------------------- B: a close in flight

test('B ST DT a whole close in flight only delays the notice, on every lane; refused, it is read once; completed, main\'s and the Project\'s lanes withdraw it and the own lane holds it; with the grant removed meanwhile it is withdrawn though the close was refused', TW.options, async (t) => {
  const ends = {
    refused: { patch: { closing: false, open: true }, read: true },
    completed: { patch: { closing: false, open: false } },
    ungranted: { patch: { closing: false, open: true } },
  }
  const rows = Object.entries(ends).flatMap(([end, rest]) => ['main', 'P', 'own'].map((lane) => ({ id: lane + '-' + end, end, lane, projectId: lane === 'P' ? TW.P : TW.default, ...rest })))
  const homeOf = ({ id, lane }) => (lane === 'own' ? id : lane)
  const grantsOf = (list) => list.map(({ id, projectId }) => grant(id, projectId))
  await withTaskWake(t, { quiet: TW.deliver, grants: grantsOf(rows) }, async (w) => {
    for (const { id, projectId } of rows) w.seed(id, { projectId })
    const sessions = await openSessions(w, rows.filter(({ lane }) => lane === 'own').map(({ id }) => id))
    await Promise.all(rows.map(({ id }) => w.wake(id, 'k')))
    for (const { id } of rows) w.patch(id, { closing: true, open: false })
    w.boardChanged()
    await w.windowPassed(sessions.main)
    for (const { id } of rows) {
      assert.equal(w.pending(id, 'k').length, 1, id + ': waits while the close is in flight')
      assert.deepEqual(await w.places(sessions, internalKey(id, 'k')), {}, id + ': read by nobody while the close is in flight')
    }
    await w.setGrants(grantsOf(rows.filter(({ end }) => end !== 'ungranted')))
    for (const { id, patch } of rows) w.patch(id, patch)
    w.boardChanged()
    for (const row of rows) {
      if (row.read) await deliveredOnce(w, sessions, row.id, 'k', homeOf(row))
      else if (row.end !== 'completed' || row.lane !== 'own') await withdrawn(w, row.id, 'k')
    }
    await w.windowPassed(sessions.main)
    for (const row of rows) assert.deepEqual(await w.places(sessions, internalKey(row.id, 'k')), row.read ? { [homeOf(row)]: 1 } : {}, row.id + ': in the end')
    assert.equal(w.pending('own-completed', 'k').length, 1, 'own-completed: held on the closed task\'s own lane')
  })
})

// ------------------------------------------------------------------------------------------- D: a lost settlement

test('D ST the process stops after the notice was admitted but before that was recorded, and the board is paused at the next start: once the pause ends it was read once in all', TW.options, async (t) => {
  const tasks = { 't-main': 'main', 't-P': 'P', 't-own': 't-own' }
  const ids = Object.keys(tasks)
  const board = taskWakeBoard()
  const options = { board, quiet: TW.deliver, grants: ids.map((id) => grant(id, tasks[id] === 'P' ? TW.P : TW.default)) }
  await withP4(t, async (api) => {
    const sessions = await bootTaskWake(api, options, async (w) => {
      for (const id of ids) w.seed(id, { projectId: tasks[id] === 'P' ? TW.P : TW.default })
      const opened = await openSessions(w, ['t-own'])
      await Promise.all(ids.map((id) => w.wake(id, 'k')))
      const before = w.state().pending
      assert.equal(before.length, ids.length, 'harness: the three waiting records')
      await Promise.all(ids.map((id) => deliveredOnce(w, opened, id, 'k', tasks[id])))
      await waitFor(() => w.state().pending.length === 0, { label: 'settled' })
      for (const id of Object.values(opened)) await waitIdle(w.raw.ctx.agents.get(id))
      // The admission is in the Sessions' logs alone.
      await stopWith(t, w, before)
      return opened
    })
    for (const id of ids) board.paused.add(id)
    await bootTaskWake(api, options, async (w) => {
      await postMain(w.raw)
      await w.windowPassed(sessions.main)
      board.paused.clear()
      w.boardChanged()
      await w.windowPassed(sessions.main)
      for (const id of ids) assert.deepEqual(await w.places(sessions, internalKey(id, 'k')), { [tasks[id]]: 1 }, id + ': read once in all')
      await Promise.all(ids.map((id) => waitFor(() => w.pending(id, 'k').length === 0, { label: id + ' is settled at last' })))
    })
  })
})

// ------------------------------------------------------- E: killed between the hand-over and the record of the reading

/** The next turn of `agent` that takes a wake message stops in its preparation: `taken` resolves then, `release` lets it go on. */
function holdWakeTurn(agent) {
  const taken = Promise.withResolvers()
  const go = Promise.withResolvers()
  agent.ctx.on('agent/pre-step', async (payload, next) => {
    if (payload.messages.some(({ source }) => source?.kind === 'fishball-wake')) {
      taken.resolve()
      payload.signal.addEventListener('abort', go.resolve, { once: true })
      await go.promise
    }
    return next()
  })
  return { taken: taken.promise, release: go.resolve }
}
/** Harness: the Session log in `dir` as a kill left it: it ends where a turn took the message out of the inbox. */
async function cutAtClaim(dir) {
  const file = path.join(dir, (await readdir(dir)).find((name) => name.endsWith('.jsonl')))
  const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean)
  const claim = lines.map((line) => JSON.parse(line)).map((line) => line.event ?? line)
    .findLastIndex(({ type, data }) => type === 'agent/inbox/spliced' && data.removedCount === 1)
  assert.ok(claim >= 0, 'harness: the log holds the claim')
  await writeFile(file, lines.slice(0, claim + 1).join('\n') + '\n')
}
/** Main is open and `lane`'s Session has run a turn, so whatever a restart left in their inboxes was dealt with. */
async function lanesRan(w, sessions, lane) {
  await postMain(w.raw)
  if (lane === 'P') {
    const key = 'fbtest-lane-control'
    await w.raw.instance.boardQueue.enqueueForProject(TW.P, oldForm(key, { source: P4.board }))
    await waitFor(async () => (await w.delivered(sessions.P, key)).length === 1, { label: 'the control fact reached the Project' })
  }
  await w.windowPassed(sessions.main)
}

const KILLED = [
  { row: 'main\'s turn had taken it', lane: 'main', places: { t: 1 } },
  { row: 'the Project\'s turn had taken it', lane: 'P', places: { t: 1 } },
  { row: 'main had read it and only the record of that was lost', lane: 'main', read: true, places: { main: 1 } },
  { row: 'main\'s turn had taken it, a close is in flight at the next start and is then refused', lane: 'main', closeEnds: { closing: false, open: true }, places: { t: 1 } },
  { row: 'main\'s turn had taken it, a close is in flight at the next start and then completes', lane: 'main', closeEnds: { closing: false, open: false }, places: {} },
]
for (const { row, lane, read = false, closeEnds, places } of KILLED) test('E ST DSH is killed and the task has its own Session at the next start; ' + row + ': read in all ' + json(places), TW.options, async (t) => {
  const projectId = lane === 'P' ? TW.P : TW.default
  const board = taskWakeBoard()
  const options = { board, quiet: TW.deliver, grants: [grant('t', projectId)] }
  await withP4(t, async (api) => {
    const { dir, ...sessions } = await bootTaskWake(api, options, async (w) => {
      w.seed('t', { projectId })
      const opened = await openSessions(w)
      const turn = holdWakeTurn(await waitIdle(w.raw.ctx.agents.get(opened[lane])))
      await w.wake('t', 'k')
      await turn.taken
      if (read) {
        stopWrites(t, w)
        turn.release()
        await deliveredOnce(w, opened, 't', 'k', lane)
      }
      const { sessionId: own } = await createTask(w.raw, 't')
      if (!read) stopWrites(t, w)
      assert.equal(w.pending('t', 'k').length, 1, 'harness: the durable queue still holds it')
      return { ...opened, t: own, dir: await logDirOf(w.raw, opened[lane]) }
    })
    if (!read) await cutAtClaim(dir)
    if (closeEnds !== undefined) Object.assign(board.state.tasks.get('t'), { closing: true, open: false })
    await bootTaskWake(api, options, async (w) => {
      const settled = () => waitFor(() => w.pending('t', 'k').length === 0, { label: 'settled' })
      if (closeEnds !== undefined) {
        await lanesRan(w, sessions, lane)
        assert.equal(w.pending('t', 'k').length, 1, 'not withdrawn while the close is in flight')
        assert.deepEqual(await w.places(sessions, internalKey('t', 'k')), {}, 'read by nobody while the close is in flight')
        w.patch('t', closeEnds)
        w.boardChanged()
      }
      if (places.t === 1) await waitFor(async () => (await w.places(sessions, internalKey('t', 'k'))).t === 1, { label: 'its own Session read it' })
      await lanesRan(w, sessions, lane)
      if (closeEnds?.open !== false) await settled()
      await sleep(P4.wait.quietMs)
      assert.deepEqual(await w.places(sessions, internalKey('t', 'k')), places)
    })
  })
})
