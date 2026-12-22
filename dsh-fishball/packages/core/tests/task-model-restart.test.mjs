/**
 * The owner's acceptance requirement for the Task-session model (2026-12-22; core setting `taskModel`, model AND effort), on
 * a booted DSH with core over one home that is closed and booted again. Black box, from the requirement:
 * - M1 a Task session keeps the chosen model and effort after a cold restart: its first request after the resume, whether
 *   the owner opens it and types, the board's lane wakes it (a board fact or its manager's words: one entry) or work pending at
 *   the crash is continued; the value in force then applies, also when it changed while the host was down or while the
 *   Session was cold;
 * - M2 the same for a Session made through the board's one creation entry (taskSessions.reserve + ensure), first request
 *   included, also when ensure is retried after a failure, in this process or after a restart, and the setting changed;
 * - M3 isolation both ways beside a live main and Project session: a task model or effort change never moves main or the
 *   Project; a change of main's default moves both and never a chosen task model or effort;
 * - M4 an unavailable chosen model is never replaced: no request on any model, the turn ends unsuccessfully, on a new task
 *   and after a cold restart; an available choice and a message recover the same Session.
 *
 * Techniques: state transition (created -> closed -> booted -> resumed; failed -> recovered), DT (resume trigger x when the
 * setting changed; who changes x who must move), EP (session kinds). TM-1..8 are ./task-model-setting.test.mjs. Observed
 * at S07's scripted provider, which records what DSH really sent; the child side is ./task-model-setting/restart-world.mjs.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { S07_LLM as L, S07_WORLD } from './model-follow/constants.mjs'
import { bootCore } from './support/core-world.mjs'

const { MODEL: M, EFFORT: E } = L
const NS = 'fishball-core'
const SETTING = 'taskModel'
const FIELDS = Object.freeze(['provider', 'model', 'reasoningEffort'])
const HOME = 'fbtest-task-model-restart'
const WAIT = Object.freeze({ ms: 45_000, pollMs: 100, quietMs: 1_500 })
const OPTIONS = Object.freeze({ timeout: 600_000 })
const pick = (model, reasoningEffort) => Object.freeze({ provider: L.provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) })
const route = ({ provider, model, reasoningEffort }) => ({ provider, model, effort: reasoningEffort ?? null })
const MAIN = pick(M.deep, E.depth3)
const CHOSEN = pick(M.lite, E.quick)
const OTHER = pick(M.noDefault, E.modeB)
const GONE = pick(M.unknown, E.depth3)
const json = JSON.stringify
const id = (label) => 'tr-' + label + '-' + crypto.randomUUID().slice(0, 8)
const quiet = () => new Promise((resolve) => setTimeout(resolve, WAIT.quietMs))

const W = { home: null, h: null, main: null, project: null }
const call = (op, args) => W.h.call(op, args)
const calls = (sessionId) => call('s07Calls', { sessionId })

async function boot(rows) {
  W.h = await bootCore(W.home, {
    extension: path.join(import.meta.dirname, 'task-model-setting', 'restart-world.mjs'),
    overlay: [{ insert: [{ id: L.row, name: path.join(import.meta.dirname, 'model-follow', 'effort-llm.mjs') }] }, { id: S07_WORLD.defaultModelRow, config: MAIN }],
  })
  await call('trPort', rows)
  await call('l08OpenBoard')
  W.main = (await call('ensure')).id
}
/** The host closed (or, `crash`, killed), `whileDown` run, and booted again on the same home with the board's rows. */
async function restart({ crash = false, whileDown } = {}) {
  const rows = await call('trBoard')
  await (crash ? W.h.kill() : W.h.stop())
  W.h = null
  await whileDown?.()
  await boot(rows)
}
async function setTaskModel(selection) {
  const ops = FIELDS.map((field) => (selection?.[field] === undefined ? { op: 'unset', path: [SETTING, field] } : { op: 'set', path: [SETTING, field], value: selection[field] }))
  assert.deepEqual(await call('mutate', { ns: NS, ops }), { ok: true }, 'harness: the setting is saved')
}
/** The stored setting rewritten on disk while no host runs. */
function editStored(from, to) {
  const files = fs.readdirSync(W.home, { recursive: true }).filter((file) => path.basename(file) === 'cordis.patch.yml').map((file) => path.join(W.home, file)).filter((file) => !file.includes('node_modules') && fs.readFileSync(file, 'utf8').includes(SETTING))
  assert.equal(files.length, 1, 'harness: one file stores the setting: ' + json(files))
  let text = fs.readFileSync(files[0], 'utf8')
  for (const field of ['model', 'reasoningEffort']) {
    assert.equal(text.split(from[field]).length, 2, 'harness: the stored ' + field + ' once: ' + text)
    text = text.replace(from[field], to[field])
  }
  fs.writeFileSync(files[0], text)
}

const requestOf = async (taskId) => { const requestId = 'req-' + taskId; return { taskId, requestId, sessionId: await call('trReserve', { requestId }), text: 'brief ' + taskId } }
async function firstTurn(sessionId) {
  assert.ok(await until(async () => (await call('s07Ends', { sessionId })).length > 0, WAIT.ms, WAIT.pollMs), 'the brief\'s turn ends')
}
/** One card and its Session through the board's creation entry, its brief's turn ended. */
async function task(label) {
  const request = await requestOf(id(label))
  await call('trCard', { taskId: request.taskId })
  const made = await call('trEnsure', request)
  assert.deepEqual(made, { ok: true, sessionId: request.sessionId }, 'harness: ' + label + ' is created')
  await firstTurn(request.sessionId)
  return request
}
async function firstRequestOf(sessionId, where) {
  assert.ok(await until(async () => (await calls(sessionId)).length > 0, WAIT.ms, WAIT.pollMs), where + ': a request')
  await quiet()
  return calls(sessionId)
}
/** The board's lane entry, which carries board facts and a manager's words alike. */
async function wake(taskId) {
  const key = id('wake')
  assert.deepEqual(await call('l08Enqueue', { taskId, events: { source: S07_WORLD.board, key, wake: true, summary: 'manager message ' + key, payloadRef: { key } } }), { ok: true }, 'harness: queued on the task\'s lane')
}
const owner = (sessionId) => call('trTurn', { sessionId, text: id('owner') })
const allOn = (made, selection, where) => {
  assert.ok(made.length > 0, where + ': no request')
  for (const one of made) assert.deepEqual(one, route(selection), where)
}
/** The Session's turns run on `selection` once a change is applied (an effort check is asynchronous). */
async function settlesOn(sessionId, selection, where) {
  let last
  const ok = await until(async () => { last = (await owner(sessionId)).calls; return last.length > 0 && last.every((one) => json(one) === json(route(selection))) }, WAIT.ms, WAIT.pollMs)
  assert.ok(ok, where + ': expected ' + json(route(selection)) + ', last ' + json(last))
}
/** main and the Project each run their very next turn on `selection`. */
async function managersOn(selection, where) {
  for (const [who, sessionId] of [['main', W.main], ['Project', W.project]]) allOn((await owner(sessionId)).calls, selection, where + ', ' + who)
}

before(async () => {
  W.home = newHome(HOME)
  await boot()
  W.project = await call('trProject', { projectId: 'p_tr' })
  await firstTurn(W.project)
})
after(async () => {
  await W.h?.stop().catch(() => {})
  removeHome(W.home, HOME)
})

test('TR-M1-ST-01 closed and booted again: a Task session\'s first request after the resume runs on the chosen model and effort, whether the owner types there or its lane wakes it; main and the Project stay on main\'s', OPTIONS, async () => {
  await setTaskModel(CHOSEN)
  const typed = await task('typed')
  const woken = await task('woken')
  for (const one of [typed, woken]) allOn(await calls(one.sessionId), CHOSEN, 'before the restart')
  await restart()
  for (const one of [typed, woken]) assert.equal(await call('trLive', { sessionId: one.sessionId }), false, 'harness: cold after the boot')
  allOn((await owner(typed.sessionId)).calls, CHOSEN, 'the owner\'s message')
  await wake(woken.taskId)
  allOn(await firstRequestOf(woken.sessionId, 'lane wake'), CHOSEN, 'lane wake')
  await managersOn(MAIN, 'after the restart')
})

test('TR-M1-ST-02 crashed with a turn running and a message pending on the lane: what core continues after the boot runs on the chosen model and effort', OPTIONS, async () => {
  await setTaskModel(CHOSEN)
  const one = await task('crashed')
  await call('startTurn', { sessionId: one.sessionId, holdAt: 1 })
  assert.ok(await until(() => call('held', { sessionId: one.sessionId }), WAIT.ms, WAIT.pollMs), 'harness: the turn is held')
  await wake(one.taskId)
  await restart({ crash: true })
  allOn(await firstRequestOf(one.sessionId, 'pending work'), CHOSEN, 'pending work')
})

test('TR-M1-ST-03 changed while the host was down: a Task session woken by its lane runs its first request on the new model and effort; main and the Project stay', OPTIONS, async () => {
  await setTaskModel(CHOSEN)
  const woken = await task('down-woken')
  await restart({ whileDown: () => editStored(CHOSEN, OTHER) })
  await wake(woken.taskId)
  allOn(await firstRequestOf(woken.sessionId, 'lane wake'), OTHER, 'lane wake')
  await managersOn(MAIN, 'after the change')
})

test('TR-M1-ST-04 changed after the boot while the Task sessions were still cold: the lane wake\'s first request uses the value in force then; reset to unset, main\'s', OPTIONS, async () => {
  for (const [name, value] of [['changed', OTHER], ['reset', undefined]]) {
    await setTaskModel(CHOSEN)
    const one = await task('cold-' + name)
    await restart()
    await setTaskModel(value)
    await quiet()
    await wake(one.taskId)
    allOn(await firstRequestOf(one.sessionId, name), value ?? MAIN, name)
  }
})

for (const [index, [name, options, live]] of [
  ['changed while the host was down', { whileDown: () => editStored(CHOSEN, OTHER) }, false],
  ['changed after the boot, the Session still cold', {}, true],
].entries()) test('TR-M1-DT-0' + (index + 1) + ' ' + name + ': a cold Task session the owner opens and types in (DSH resolves it, no lane wake) runs its first request on the new model and effort, and follows a later change', OPTIONS, async () => {
  await setTaskModel(CHOSEN)
  const typed = await task('typed-' + index)
  await restart(options)
  if (live) { await setTaskModel(OTHER); await quiet() }
  allOn((await owner(typed.sessionId)).calls, OTHER, 'first request')
  await setTaskModel(CHOSEN)
  await settlesOn(typed.sessionId, CHOSEN, 'a later change')
})

test('TR-M2-ST-01 the board\'s creation entry: the first request runs on the chosen model and effort; an ensure refused at the bind sends nothing, and its retry after a change runs on the new value in the same reserved Session', OPTIONS, async () => {
  await setTaskModel(CHOSEN)
  allOn(await calls((await task('ensured')).sessionId), CHOSEN, 'first request')
  const request = await requestOf(id('retried'))
  const refused = await call('trEnsure', request)
  assert.equal(refused.ok, false, 'harness: the board does not know the card yet: ' + json(refused))
  await quiet()
  assert.deepEqual(await call('trRequests', { sessionId: request.sessionId }), [], 'a refused creation asks no model')
  await setTaskModel(OTHER)
  await call('trCard', { taskId: request.taskId })
  assert.deepEqual(await call('trEnsure', request), { ok: true, sessionId: request.sessionId })
  allOn(await firstRequestOf(request.sessionId, 'retried'), OTHER, 'retried after the change')
})

test('TR-M2-ST-02 the retry of a failed creation after a restart, the setting changed while the host was down, runs on the new value from the first request', OPTIONS, async () => {
  await setTaskModel(CHOSEN)
  const request = await requestOf(id('retried-cold'))
  assert.equal((await call('trEnsure', request)).ok, false, 'harness: refused at the bind')
  await restart({ whileDown: () => editStored(CHOSEN, OTHER) })
  await call('trCard', { taskId: request.taskId })
  assert.deepEqual(await call('trEnsure', request), { ok: true, sessionId: request.sessionId })
  allOn(await firstRequestOf(request.sessionId, 'retried'), OTHER, 'retried after the restart')
})

test('TR-M3-DT-01 isolation beside a live Project session: a task model change and an effort-only change move only the task; a change of main\'s model and of its effort only move main and the Project, never the chosen task model or effort', OPTIONS, async () => {
  await setTaskModel(CHOSEN)
  const one = await task('isolated')
  await managersOn(MAIN, 'start')
  for (const [name, value] of [['task model', pick(M.deep, E.depth1)], ['task effort only', pick(M.deep, E.depth2)]]) {
    await setTaskModel(value)
    await settlesOn(one.sessionId, value, name)
    await managersOn(MAIN, name)
  }
  await setTaskModel(CHOSEN)
  await settlesOn(one.sessionId, CHOSEN, 'back to the choice')
  try {
    for (const [name, value] of [['main model', pick(M.lite, E.steady)], ['main effort only', pick(M.lite)], ['main another model', OTHER]]) {
      await call('s07SetDefault', { selection: value })
      const expected = value.reasoningEffort ? value : pick(M.lite, E.steady)
      await settlesOn(W.main, expected, name + ', main')
      await settlesOn(W.project, expected, name + ', Project')
      allOn((await owner(one.sessionId)).calls, CHOSEN, name + ', task')
    }
  } finally { await call('s07SetDefault', { selection: MAIN }) }
  await settlesOn(W.main, MAIN, 'harness: main back')
  await settlesOn(W.project, MAIN, 'harness: Project back')
})

/** The Session's next turn end past the first `from`: unsuccessful, and no request ever reached any model since this boot. */
async function failsWithoutRequest(sessionId, from, where) {
  assert.ok(await until(async () => (await call('s07Ends', { sessionId })).length > from, WAIT.ms, WAIT.pollMs), where + ': the turn ends')
  await quiet()
  assert.deepEqual(await call('trRequests', { sessionId }), [], where + ': no request on any model')
  const reason = (await call('s07Ends', { sessionId })).at(-1)
  assert.ok(reason !== null && reason.kind !== 'completed', where + ': ends unsuccessfully: ' + json(reason))
}
const endsOf = async (sessionId) => (await call('s07Ends', { sessionId })).length
/** A new task made while the chosen model is unavailable: its Session exists, its brief's turn failed without a request. */
async function goneTask(label) {
  const request = await requestOf(id(label))
  await call('trCard', { taskId: request.taskId })
  assert.deepEqual(await call('trEnsure', request), { ok: true, sessionId: request.sessionId }, 'the Session itself is created')
  await failsWithoutRequest(request.sessionId, 0, label)
  return request
}
/** The recovered Session: every request on `selection`, the brief once in the same conversation, the last turn completed. */
async function recovered(one, selection, where) {
  allOn(await calls(one.sessionId), selection, where)
  assert.equal((await call('trRequests', { sessionId: one.sessionId })).at(-1).texts.split(one.text).length, 2, where + ': the same conversation, its brief once')
  assert.equal((await call('s07Ends', { sessionId: one.sessionId })).at(-1).kind, 'completed', where + ': completes')
}
/** The manager's message as the board delivers it when the failed turn never took the brief: the handoff is run again (ensure), the message waits on the lane behind the brief. */
async function managerMessage(one) {
  await wake(one.taskId)
  assert.deepEqual(await call('trEnsure', one), { ok: true, sessionId: one.sessionId }, 'the same Session is handed its brief again')
}
async function choose(selection) { await setTaskModel(selection); await quiet() }

test('TR-M4-ST-01 the chosen model is unavailable after a cold restart: a woken Task session asks no model and its turn ends unsuccessfully; main and the Project run on; an available choice and a manager\'s message recover it in the same Session', OPTIONS, async () => {
  await choose(CHOSEN)
  const one = await task('gone-old')
  await choose(GONE)
  await restart()
  const from = await endsOf(one.sessionId)
  await wake(one.taskId)
  await failsWithoutRequest(one.sessionId, from, 'woken after the restart')
  await managersOn(MAIN, 'while the task model is gone')
  await choose(OTHER)
  await wake(one.taskId)
  await firstRequestOf(one.sessionId, 'the manager\'s message')
  await recovered(one, OTHER, 'recovered')
})

test('TR-M4-ST-02 a new task on an unavailable model: no request, its turn ends unsuccessfully; an available choice and the owner\'s message recover it in the same Session', OPTIONS, async () => {
  await choose(GONE)
  const one = await goneTask('gone-new')
  await choose(OTHER)
  await owner(one.sessionId)
  await recovered(one, OTHER, 'recovered')
})

test('TR-M4-ST-03 a new task whose first turn failed on an unavailable model, then an available choice: the manager\'s message (the board hands the brief over again, core\'s lane holds the message until then) recovers it in the same Session', OPTIONS, async () => {
  await choose(GONE)
  const one = await goneTask('gone-managed')
  await choose(OTHER)
  await managerMessage(one)
  await firstRequestOf(one.sessionId, 'the manager\'s message')
  assert.ok(await until(async () => json(await call('l08UserMessages', { sessionId: one.sessionId })).includes('manager message'), WAIT.ms, WAIT.pollMs), 'the message itself is delivered after the brief')
  await call('trOpen', { sessionId: one.sessionId })
  await quiet()
  await recovered(one, OTHER, 'recovered')
})

test('TR-M4-ST-04 the same new task after a cold restart: the board\'s creation entry run again while the model is still gone asks no model and fails again; an available choice and the manager\'s message recover it in the same Session', OPTIONS, async () => {
  await choose(GONE)
  const one = await goneTask('gone-restarted')
  await restart()
  const from = await endsOf(one.sessionId)
  assert.deepEqual(await call('trEnsure', one), { ok: true, sessionId: one.sessionId })
  await failsWithoutRequest(one.sessionId, from, 'ensured again')
  await choose(OTHER)
  await managerMessage(one)
  await firstRequestOf(one.sessionId, 'the manager\'s message')
  assert.ok(await until(async () => json(await call('l08UserMessages', { sessionId: one.sessionId })).includes('manager message'), WAIT.ms, WAIT.pollMs), 'the message itself is delivered after the brief')
  await call('trOpen', { sessionId: one.sessionId })
  await quiet()
  await recovered(one, OTHER, 'recovered')
})
