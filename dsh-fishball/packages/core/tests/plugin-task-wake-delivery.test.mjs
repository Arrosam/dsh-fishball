/**
 * One plugin tells one task that something changed (`manager.enqueueWake({taskId, key})`): what happens to the record
 * after it was taken, black box. Expectations come from docs/design/remove-script-watch/PLAN.md section 5, requirements
 * C4 (archived), C6 (the delivered message), C8/C9 (after it is finished), C10 (checked again before delivery, restart):
 * | before delivery | the record |
 * | grant removed, task moved, closed, or now with its own Session | withdrawn: delivered nowhere, not queued again |
 * | closed, the record on the task's own lane | held there, since a refused close changes back; withdrawn once reopened |
 * | board paused, task stopped, port gone | waits, and is delivered once after that ends |
 * | core restarts | delivered once |
 * Level: end to end through core's composed main row (./task-wake/world.mjs): real main, Project and task Sessions, queue,
 * driver and logs, a scripted model, a stand-in board; the quiet window is 1 s. The call's contract: plugin-task-wake.test.mjs.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WAKE_ORIGIN, isWorkItem } from 'fishball-shared/wake-source'
import { createTask, ensureProject, postMain } from './project/p4-world.mjs'
import { R, TW, bootTaskWake, grant, internalKey, json, oldForm, refused, taskWakeBoard, waitFor, withP4, withTaskWake } from './task-wake/world.mjs'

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

test('C10 DT what changed before delivery withdraws the record from each lane: grant removed, task moved, task closed (main and Project lanes), its own Session gained; it reaches nobody, is not queued again and stays known', TW.options, async (t) => {
  const changes = {
    removed: { again: R.invalid },
    moved: { patch: ({ projectId }) => ({ projectId: projectId === TW.P ? TW.default : TW.P }), again: R.conflict },
    closed: { patch: () => ({ open: false }), again: R.taskClosed },
    gained: { patch: () => ({ taskSessionId: 'session-fbtest-tw-gained' }), again: undefined },
  }
  const lanes = { main: TW.default, P: TW.P, own: TW.default }
  // A closed task's own lane is held, not emptied: the next test.
  const elsewhere = ['own-gained', 'own-closed']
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
      await w.unchanged(() => (again === undefined ? w.wake(id, 'k') : refused(() => w.wake(id, 'k'), again, id + ' again')), id + ' again')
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
