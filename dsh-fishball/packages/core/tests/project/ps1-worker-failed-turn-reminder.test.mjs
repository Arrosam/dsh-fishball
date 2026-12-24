/**
 * A turn that read a permission request and then failed (joint review 2026-12-24, finding 4; the owner's decision, question-919409f3),
 * real core and real board: the reminder after it names the request at once, and a model that always fails ends in a fixed number of
 * turns (the owner insists: no endless loop). Written from the rule alone, before the change; the decision table is
 * ../pending-failed-turn.test.mjs. The failing model answers every request of every session with QUOTA: such a turn has taken its
 * messages in. A task here is blocked until 2099, so the board's own follow-ups add no turn.
 *
 * Techniques: ST (request -> failed -> reminder -> failed -> quiet -> model back -> new work -> named -> answered), one path cut by a
 * restart, EP (a Project's session, which has no such reminder).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { connect, json, nameOf, offerEvent, requestId, resultEvent, waitTools, workerTarget } from './ps1-worker/fixture.mjs'
import { boot, call, carrying, createProject, history, idle, next, quiet, restart, sleep, taskOf, when } from './owner-answer/harness.mjs'

const RAW = K1.TOOL
const OPTIONS = Object.freeze({ timeout: 400_000 })
const FAR = '2099-01-01T00:00:00Z'
const QUOTA = 'QUOTA'
/** Core's quiet window here: long enough to stop the host while a reminder waits for it. */
const QUIET_SECONDS = 4
const WINDOWS = 3
const CARD = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
const BLOCKED = Object.freeze({ status: 'blocked', block: { reason: 'fbtest', hook: { kind: 'time', at: FAR } } })
let h
let main
let fake
let target
let project
before(async () => {
  ({ h, main } = await boot({ taskSessions: false }, { quietWindowSeconds: QUIET_SECONDS }))
  fake = await workerTarget('fbtest-failed-turn')
  target = await connect(h, fake)
  project = await createProject()
  await h.call('oaOwnerSays', { sessionId: main, text: next('hello') })
  await still()
}, OPTIONS)
after(async () => { await h?.stop(); await fake?.stop().catch(() => {}) })

/** Every session of `more`, main and the Project idle, and nothing more in `WINDOWS` quiet windows. */
async function still(...more) {
  const all = [main, project.session, ...more]
  const seen = async () => json(await Promise.all(all.map(async (id) => (await history(id)).started)))
  await quiet(...all)
  await when(async () => { const before = await seen(); await sleep(WINDOWS * QUIET_SECONDS * 1000 + 1_000); for (const id of all) await idle(id); return await seen() === before }, 'nothing more happens')
}
const failing = (on) => h.call('oaFailProjects', { code: on ? QUOTA : null, prefix: '' })
function newWorker() {
  const id = 'fbtest-worker-' + next('w').replace(/\W+/g, '-')
  fake.box.workers.add(id)
  return id
}
const attach = (taskId, worker) => call(project.session, 'taskboard_attach', { taskId, sessionId: worker, target: target.targetId })
/** A blocked card of the Project with a worker, led by its own session or not. */
async function blockedTask({ led }) {
  const { created: [{ id }] } = await call(project.session, 'taskboard_add', { tasks: [{ title: next('task'), ...CARD, ...(led ? { status: 'in_progress' } : BLOCKED) }] })
  if (led) {
    await call(project.session, 'taskboard_task', { action: 'start', taskId: id })
    await idle((await taskOf(id)).taskSessionId)
    await call(project.session, 'taskboard_update', { id, ...BLOCKED })
  }
  const worker = newWorker()
  await attach(id, worker)
  return { id, worker, session: (await taskOf(id)).taskSessionId }
}
const request = (worker) => offerEvent(fake, K1.EVENT_TYPE.permission, { worker, approvalId: requestId('failed') })
/** The reminders of undecided requests a session took in, as {key, text}. */
const reminders = async (sessionId) => (await h.call('w03Deliveries', { sessionId })).deliveries.flatMap((one) => one.all.filter(({ origin }) => origin === WAKE_ORIGIN.pendingRequest).map((item) => ({ key: item.key, text: item.text || one.text })))
const naming = async (sessionId, event) => (await reminders(sessionId)).filter(({ text }) => text.includes(event.payload.approvalId))
/** {turns, reminders} of each session so far. */
const counted = async (sessions) => Object.fromEntries(await Promise.all(Object.entries(sessions).map(async ([name, id]) => [name, { turns: (await history(id)).ended, reminders: (await reminders(id)).length }])))
/** What each session did since `before`. */
const since = async (sessions, before) => Object.fromEntries(Object.entries(await counted(sessions)).map(([name, now]) => [name, { turns: now.turns - before[name].turns, reminders: now.reminders - before[name].reminders }]))
/** `session` allows `event` with its own tool, and that reaches the DSH once. */
async function answers(session, event, worker, taskId) {
  const name = nameOf(target, RAW.approvalAnswer)
  await waitTools(h, session, [name], 'its answer tool')
  const { approvalId, offerId } = event.payload
  const out = await h.call('call', { sessionId: session, name, via: 'native', args: { sessionId: worker, approvalId, offerId, answer: { decision: 'allow', reason: 'fbtest' }, ...(taskId ? { taskId } : {}) } })
  assert.equal(out.value?.ok, true, json(out))
  assert.equal(fake.callsOf(RAW.approvalAnswer).filter(({ args }) => args.approvalId === approvalId).length, 1, 'sent once')
}

/** What one request costs while every model request fails: its own turn and the reminder's. */
const COST = Object.freeze({ turns: 2, reminders: 1 })
/**
 * The same when the host is killed before that reminder is given. What a task was told of is in memory only, so after the restart it is
 * told once more, after the turn of the reminder that had waited: 1 further turn for main, 2 for a task's session.
 */
const COST_RESTARTED = Object.freeze({ main: COST, task: Object.freeze({ turns: 3, reminders: 2 }) })

test('FAILED-BOOT-ST every model request fails, one permission request comes for main and one for a task\'s session: each session ends after exactly ' + COST.turns + ' turns and ' + COST.reminders + ' reminder that names its request, then nothing in ' + WINDOWS + ' quiet windows; what else the failed turn held is not given again; the model back, the next work names the request again, and it is answered once', OPTIONS, async () => {
  const task = await blockedTask({ led: true })
  const own = newWorker()
  const sessions = { main, task: task.session }
  await still(task.session)
  const before = await counted(sessions)
  const events = { main: request(own), task: request(task.worker) }
  await failing(true)
  try {
    fake.enqueue(...Object.values(events))
    await when(async () => Object.values(await since(sessions, before)).every(({ turns }) => turns > 0), 'each request\'s turn fails')
    await still(task.session)
    assert.deepEqual(await since(sessions, before), { main: COST, task: COST })
    for (const [name, event] of Object.entries(events)) {
      assert.equal((await naming(sessions[name], event)).length, 1, name + ': its reminder names it')
      assert.ok((await history(sessions[name])).ends.slice(before[name].turns).every(({ kind, code }) => kind === 'error' && code === QUOTA), 'harness: ' + name + '\'s turns failed')
    }
    // Then more than the request: a worker's return, read by a turn that fails too, and with it the undecided request once more.
    const results = { main: resultEvent(fake, { worker: own }), task: resultEvent(fake, { worker: task.worker }) }
    fake.enqueue(...Object.values(results))
    await still(task.session)
    const words = async () => Object.fromEntries(await Promise.all(Object.entries(results).map(async ([name, event]) => [name, (await carrying(sessions[name], event.payload.finalMessage.text)).length])))
    const given = await words()
    await failing(false)
    const asked = { main: (await naming(main, events.main)).length, task: (await naming(task.session, events.task)).length }
    for (const sessionId of Object.values(sessions)) await h.call('oaOwnerSays', { sessionId, text: next('the owner says') })
    for (const [name, event] of Object.entries(events)) await when(async () => (await naming(sessions[name], event)).length === asked[name] + 1, name + ': named again after new work')
    await still(task.session)
    assert.deepEqual(await words(), given, 'the returns are not given again')
    await answers(main, events.main, own)
    await answers(task.session, events.task, task.worker, task.id)
  } finally { await failing(false) }
})

test('FAILED-BOOT-ST the host is killed while the reminders after two failed turns still wait, and the model goes on failing: after the restart main has exactly 1 more turn (that reminder\'s) and the task\'s session 2 (that reminder\'s and one more), then nothing in ' + WINDOWS + ' quiet windows', OPTIONS, async () => {
  const task = await blockedTask({ led: true })
  const own = newWorker()
  const sessions = { main, task: task.session }
  await still(task.session)
  const events = { main: request(own), task: request(task.worker) }
  const before = await counted(sessions)
  await failing(true)
  fake.enqueue(...Object.values(events))
  const queued = async (name) => (await h.call('w03Queue')).filter((record) => record.origin === WAKE_ORIGIN.pendingRequest && record.key.startsWith(sessions[name] + ':') && record.outcome === undefined && json(record).includes(events[name].payload.approvalId))
  await when(async () => (await queued('main')).length > 0 && (await queued('task')).length > 0, 'both reminders wait')
  assert.deepEqual(await since(sessions, before), { main: { turns: 1, reminders: 0 }, task: { turns: 1, reminders: 0 } }, 'harness: not given yet')
  ;({ h, main } = await restart((home) => fs.writeFileSync(path.join(home, 'fbtest-next-turns.json'), json({ always: QUOTA })), { kill: true }))
  try {
    await when(async () => Object.values(await since(sessions, before)).every(({ reminders: n }) => n > 0), 'the reminders are given')
    await still(task.session)
    assert.deepEqual(await since(sessions, before), COST_RESTARTED)
  } finally { await failing(false) }
  fake.live.end(events.main.payload.approvalId)
  fake.live.end(events.task.payload.approvalId)
})

test('FAILED-BOOT-EP a Project\'s session has no such reminder: the request of its task without a session, read by its failed turn, is named to nobody, also not after its next work; the task started, its session is reminded once and answers it', OPTIONS, async () => {
  const task = await blockedTask({ led: false })
  assert.equal(task.session ?? null, null, 'harness: no session')
  await still()
  const sessions = { main, project: project.session }
  const before = await counted(sessions)
  const event = request(task.worker)
  await failing(true)
  try {
    fake.enqueue(event)
    await when(async () => (await since(sessions, before)).project.turns > 0, 'the Project\'s turn fails')
    await still()
  } finally { await failing(false) }
  assert.ok((await carrying(project.session, event.payload.approvalId)).length > 0, 'harness: that turn had taken it in')
  for (const sessionId of Object.values(sessions)) await h.call('oaOwnerSays', { sessionId, text: next('the owner says') })
  await still()
  for (const sessionId of Object.values(sessions)) assert.deepEqual(await naming(sessionId, event), [], 'named to nobody')
  await call(project.session, 'taskboard_task', { action: 'start', taskId: task.id })
  const { taskSessionId: session } = await taskOf(task.id)
  await when(async () => (await naming(session, event)).length > 0, 'the task\'s session is reminded')
  await still(session)
  assert.equal((await naming(session, event)).length, 1, 'once')
  await answers(session, event, task.worker, task.id)
})
