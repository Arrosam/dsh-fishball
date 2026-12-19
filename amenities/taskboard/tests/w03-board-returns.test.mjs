/**
 * W03 (工作事件按绑定往返; DESIGN §41.1, §41.2), the task board's half R5 (board returns) and R1 through the registered port.
 * Written from the requirements only (black box; src/ was not read for expectations).
 *
 * Requirement facts restated (the lead's contract):
 * - R1: the port the board registers through fishballInstance.taskPort.register has a synchronous workOwner({targetId,
 *   endpointEpoch, sessionId}) -> {taskId, stepId, bindingId} of the worker's one active binding on that epoch, else null.
 * - R5: a bound worker's turn-finished is still intercepted by the board, which records the binding's lastReport as today.
 *   If the bound task has its own task Session (port.taskSessionIdFor non-null), the board writes NO report notice for
 *   main and releases the event to Fishball (ctl.release(event, {toFishball: true})) once, payload intact, so core routes
 *   it to the task lane. If the task has no own Session, today's behaviour: a non-waking report notice to main, the event
 *   closed (not released). If the release fails (answers false), the board falls back to writing the main report notice
 *   once.
 *
 * Level: system. A booted DSH with this package and the system rows' fake core wrapped by ../w02/fake-core-port.mjs (so the
 * board registers its real port); ./w03/ext.mjs offers each turn-finished with a controller whose release answer the case
 * sets and whose calls it records. Notices are core's manager.notify / enqueueWake records of the fake core.
 * Techniques: decision table (task has its own Session? x release answers true/false), state transition (two reports in a
 * row), EP for workOwner (bound / unbound).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { row, sessionOf, worker } from './system/cases.mjs'
import { FAKE_CORE, FIXTURE, PLUGIN_ID, SUBJECT, TARGET, TOOL } from './system/constants.mjs'
import { Taskboard, json } from './system/world.mjs'

const ID = 'W03-TB'
const RELEASE_OPTIONS = Object.freeze({ toFishball: true })

function w03World(label) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir], env: {},
      extension: path.join(import.meta.dirname, 'w03', 'ext.mjs'),
      overlay: [
        { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'w02', 'fake-core-port.mjs') }] },
        { id: SUBJECT.name, config: { taskSessions: true } },
      ],
    }
    const tb = new Taskboard(await bootWorld(home, options))
    await tb.startManager()
    return tb
  })())
}
const world = w03World('tb-w03')

/** A task with one attached worker on target a; with `ownSession` the task is bound to its own (real) DSH Session. */
async function boundWorker(tb, label, { ownSession }) {
  const taskId = await tb.addOne(FIXTURE.title(label))
  const sessionId = await worker(tb, { target: TARGET.a })
  const { bindingId } = await tb.attach(taskId, sessionId, TARGET.a.targetId)
  let taskSessionId = null
  if (ownSession) {
    taskSessionId = await tb.session()
    const bound = await tb.call('w03BindTaskSession', { taskId, taskSessionId })
    assert.equal(bound?.ok, true, 'precondition: the task is bound to its own Session: ' + json(bound))
  }
  assert.equal(await tb.call('w03TaskSessionIdFor', { taskId }), taskSessionId, 'precondition: taskSessionIdFor')
  return { taskId, sessionId, bindingId, taskSessionId }
}
/** One turn-finished of `sessionId` with a fresh report; answers where it went, the event as offered, and the report. */
async function finished(tb, sessionId, label) {
  const report = FIXTURE.reportText(label)
  const out = await tb.call('w03TurnFinished', { target: TARGET.a, sessionId, text: report, eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: 1 })
  return { ...out, report }
}
const releasesOf = async (tb, eventId) => (await tb.call('w03Controls')).released.filter((r) => r.eventId === eventId)
const reportNotices = async (tb, mark, report) => (await tb.notices(mark)).filter((n) => String(n.text).includes(report))
async function lastReport(tb, taskId, sessionId, report) {
  await tb.taskWhen(taskId, (x) => sessionOf(x, sessionId)?.lastReport?.text === report, 'the binding\'s lastReport')
}

row(world, ID + '-R1', 'workOwner through the registered port', 'the board registers a port whose workOwner answers synchronously {taskId, stepId: null, bindingId} for an attached worker on target a\'s epoch, and null for an unattached worker, another epoch or a detached binding', async (tb) => {
  assert.equal((await tb.call('w02Port')).held, true, 'harness: the board registered its port')
  const { taskId, sessionId, bindingId } = await boundWorker(tb, 'w03 owner', { ownSession: false })
  const at = { targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch }
  const ask = async (args) => {
    const out = await tb.call('w03WorkOwner', { args })
    assert.equal(out.offered, true, 'the port offers workOwner')
    assert.equal(out.thenable, false, 'synchronous: ' + json(args))
    return out.value
  }
  assert.deepEqual(await ask({ ...at, sessionId }), { taskId, stepId: null, bindingId }, 'the attached worker')
  assert.equal(await ask({ ...at, sessionId: await worker(tb, { target: TARGET.a }) }), null, 'an unattached worker')
  assert.equal(await ask({ ...at, endpointEpoch: TARGET.b.endpointEpoch, sessionId }), null, 'another epoch')
  assert.equal(await ask({ targetId: TARGET.b.targetId, endpointEpoch: TARGET.a.endpointEpoch, sessionId }), null, 'another target')
  assert.equal(await ask(null), null, 'malformed')
  await tb.ok(TOOL.detach, { taskId, bindingId })
  assert.equal(await ask({ ...at, sessionId }), null, 'detached')
})

row(world, ID + '-R5-1', 'own Session: released', 'a worker of a task with its own Session finishes: intercepted by the board, lastReport recorded, released to Fishball exactly once with {toFishball: true} and the event unchanged; no report notice for main', async (tb) => {
  await tb.call('w03ReleaseAnswer', { value: true })
  const { taskId, sessionId } = await boundWorker(tb, 'w03 own', { ownSession: true })
  const mark = await tb.noticeMark()
  const out = await finished(tb, sessionId, 'own')
  assert.equal(out.to, PLUGIN_ID, 'intercepted by the board: ' + json(out))
  await lastReport(tb, taskId, sessionId, out.report)
  await tb.quiet()
  const released = await releasesOf(tb, out.original.eventId)
  assert.equal(released.length, 1, 'released exactly once: ' + json(released))
  assert.deepEqual(released[0].options, RELEASE_OPTIONS, 'released to Fishball')
  assert.deepEqual(released[0].event, out.original, 'the released event is the event as offered (payload intact)')
  assert.deepEqual(await reportNotices(tb, mark, out.report), [], 'no report notice for main')
})

row(world, ID + '-R5-2', 'no own Session: today', 'a worker of a task without its own Session finishes: intercepted, lastReport recorded, never released; exactly one non-waking report notice for main', async (tb) => {
  await tb.call('w03ReleaseAnswer', { value: true })
  const { taskId, sessionId } = await boundWorker(tb, 'w03 no session', { ownSession: false })
  const mark = await tb.noticeMark()
  const out = await finished(tb, sessionId, 'no session')
  assert.equal(out.to, PLUGIN_ID, 'intercepted by the board: ' + json(out))
  await lastReport(tb, taskId, sessionId, out.report)
  await tb.quiet()
  assert.deepEqual(await releasesOf(tb, out.original.eventId), [], 'not released')
  const notices = await reportNotices(tb, mark, out.report)
  assert.equal(notices.length, 1, 'one report notice: ' + json(notices))
  assert.equal(notices[0].wake, false, 'non-waking')
})

row(world, ID + '-R5-3', 'own Session, release fails', 'the release answers false: lastReport recorded, released once, then the main report notice is written exactly once as the fallback', async (tb) => {
  await tb.call('w03ReleaseAnswer', { value: false })
  try {
    const { taskId, sessionId } = await boundWorker(tb, 'w03 fenced', { ownSession: true })
    const mark = await tb.noticeMark()
    const out = await finished(tb, sessionId, 'fenced')
    assert.equal(out.to, PLUGIN_ID, 'intercepted by the board: ' + json(out))
    await lastReport(tb, taskId, sessionId, out.report)
    await tb.quiet()
    assert.equal((await releasesOf(tb, out.original.eventId)).length, 1, 'release tried once')
    const notices = await reportNotices(tb, mark, out.report)
    assert.equal(notices.length, 1, 'exactly one fallback report notice: ' + json(notices))
  } finally { await tb.call('w03ReleaseAnswer', { value: true }) }
})

row(world, ID + '-R5-ST', 'two reports in a row', 'own Session: two successive turn-finished of the worker are each released once, lastReport follows the latest, and neither writes a report notice', async (tb) => {
  await tb.call('w03ReleaseAnswer', { value: true })
  const { taskId, sessionId } = await boundWorker(tb, 'w03 twice', { ownSession: true })
  const mark = await tb.noticeMark()
  const first = await finished(tb, sessionId, 'first')
  await lastReport(tb, taskId, sessionId, first.report)
  const second = await finished(tb, sessionId, 'second')
  await lastReport(tb, taskId, sessionId, second.report)
  await tb.quiet()
  for (const out of [first, second]) {
    assert.equal(out.to, PLUGIN_ID)
    assert.equal((await releasesOf(tb, out.original.eventId)).length, 1, 'released once: ' + out.report)
    assert.deepEqual(await reportNotices(tb, mark, out.report), [], 'no report notice: ' + out.report)
  }
})
