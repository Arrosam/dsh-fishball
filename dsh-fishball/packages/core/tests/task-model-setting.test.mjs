/**
 * The owner's model for task Sessions (`fishball-core` setting `taskModel.{provider, model, reasoningEffort}`), on a
 * booted DSH with core. Black box, from the requirements:
 * - unset or incomplete: task Sessions run main's effective model and effort;
 * - model only: that model with its own default effort; a supported effort: both, exactly; an unsupported one
 *   (the owner, 2026-12-22): the task's turn ends in an error without any request, never on the model's default;
 * - an unavailable model is never replaced by main's: the task's turn fails in DSH's model error, no request is made;
 * - a change reaches an idle task at once without waking it, a running task after its turn, a reopened task on resume;
 * - main and Project Sessions never follow the setting; a retired `model` value is never read into it.
 *
 * Techniques: DT + EP over the setting's completeness, effort support and routability; ST for idle, running, new,
 * reopened and reset. Observed at S07's scripted provider, which records what DSH really sent.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { until } from 'fishball-test-helpers/wait'
import { S07_LLM as L, S07_WORLD } from './model-follow/constants.mjs'
import { bootCore } from './support/core-world.mjs'

const { MODEL: M, EFFORT: E } = L
const NS = 'fishball-core'
const SETTING = 'taskModel'
const FIELDS = ['provider', 'model', 'reasoningEffort']
const WAIT = Object.freeze({ ms: 30_000, pollMs: 100, quietMs: 1_500 })
const OPTIONS = Object.freeze({ timeout: 300_000 })
const MAIN_SEED = Object.freeze({ provider: L.provider, model: M.deep, reasoningEffort: E.depth3 })
const RETIRED = Object.freeze({ provider: L.provider, model: M.lite, reasoningEffort: E.quick })
const route = (model, effort) => ({ provider: L.provider, model, effort: effort ?? null })
const MAIN = route(M.deep, E.depth3)
const json = JSON.stringify
const id = (label) => 'tm-' + label + '-' + crypto.randomUUID().slice(0, 8)

let world
const call = (op, args) => world.call(op, args)
const calls = (sessionId) => call('s07Calls', { sessionId })
const turn = (sessionId, scripts) => call('s07Turn', { sessionId, text: id('turn'), ...(scripts ? { scripts } : {}) })
const control = (model) => call('s07Control', { provider: L.provider, model })

/** Saves the setting as the page does: every field, an absent one unset. */
async function setTaskModel(selection) {
  const ops = FIELDS.map((field) => (selection?.[field] === undefined ? { op: 'unset', path: [SETTING, field] } : { op: 'set', path: [SETTING, field], value: selection[field] }))
  assert.deepEqual(await call('mutate', { ns: NS, ops }), { ok: true }, 'harness: the setting is saved')
}
async function task(label) {
  const taskId = id(label)
  const made = await call('tmTask', { taskId, text: 'brief ' + taskId })
  assert.equal(made.ok, true, 'harness: task created: ' + json(made))
  assert.equal((await call('s04FirstTurn', { sessionId: made.sessionId })).ended, true, 'harness: brief turn ended')
  return { taskId, sessionId: made.sessionId }
}
async function runsOn(sessionId, expected, where) {
  const { calls: made } = await turn(sessionId)
  assert.ok(made.length > 0, where + ': no request')
  for (const one of made) assert.deepEqual(one, expected, where)
}
/** The session's turns run on `expected` once the change has been applied (an effort check is asynchronous). */
async function settlesOn(sessionId, expected, where) {
  let last
  const reached = await until(async () => { last = (await turn(sessionId)).calls; return last.length > 0 && last.every((one) => json(one) === json(expected)) }, WAIT.ms, WAIT.pollMs)
  assert.ok(reached, where + ': expected ' + json(expected) + ', last ' + json(last))
}
const quiet = () => new Promise((resolve) => setTimeout(resolve, WAIT.quietMs))

before(async () => {
  world = await bootCore(undefined, {
    extension: path.join(import.meta.dirname, 'task-model-setting', 'world.mjs'),
    overlay: [{ insert: [{ id: L.row, name: path.join(import.meta.dirname, 'model-follow', 'effort-llm.mjs') }] }, { id: S07_WORLD.defaultModelRow, config: MAIN_SEED }],
    // The retired core model value, and a malformed value of the new one: neither selects anything nor stops core.
    profileConfig: { model: RETIRED, [SETTING]: { provider: 7, model: M.lite } },
  })
  await call('tmPort')
  world.mainId = (await call('ensure')).id
  world.projectId = (await call('tmProject', { projectId: 'p_tm' })).sessionId
  assert.equal((await call('s04FirstTurn', { sessionId: world.projectId })).ended, true, 'harness: Project brief turn ended')
})
after(() => world?.stop())

test('TM-1 EP unset, malformed and incomplete settings: a task runs on main\'s effective model and effort', OPTIONS, async () => {
  const a = await task('unset')
  assert.deepEqual((await calls(a.sessionId))[0], MAIN, 'malformed provider, retired model value present')
  for (const [name, value] of [['unset', undefined], ['provider only', { provider: L.provider }], ['model only', { model: M.lite }], ['effort only', { reasoningEffort: E.quick }]]) {
    await setTaskModel(value)
    await quiet()
    await runsOn(a.sessionId, MAIN, name)
  }
})

test('TM-2 DT the task model and effort reach idle and new tasks; main and the Project stay on main\'s model', OPTIONS, async () => {
  const a = await task('dt')
  const rows = [
    ['model only', { model: M.lite }, await control(M.lite)],
    ['supported effort', { model: M.lite, reasoningEffort: E.quick }, route(M.lite, E.quick)],
  ]
  for (const [name, value, expected] of rows) {
    await setTaskModel({ provider: L.provider, ...value })
    await settlesOn(a.sessionId, expected, name + ', idle task')
    const fresh = await task('fresh')
    assert.deepEqual((await calls(fresh.sessionId))[0], expected, name + ', first request of a new task')
    await runsOn(world.mainId, MAIN, name + ', main')
    await runsOn(world.projectId, MAIN, name + ', Project')
  }
})

/** RV-S10: the owner's chosen effort its model does not support. */
const UNSUPPORTED = Object.freeze([
  ['effort of another model', { provider: L.provider, model: M.lite, reasoningEffort: E.depth3 }],
  ['effort on a model without efforts', { provider: L.provider, model: M.plain, reasoningEffort: E.quick }],
  ['effort on a model without a default effort', { provider: L.provider, model: M.noDefault, reasoningEffort: E.unknown }],
])

test('RV-S10-DT a task model with an effort it does not support: an idle and a new task\'s turn end in an error with no request on any model; main and the Project run on; corrected, the next turn runs on the choice', OPTIONS, async () => {
  await setTaskModel(undefined)
  const a = await task('effort')
  for (const [name, value] of UNSUPPORTED) {
    await setTaskModel(value)
    await quiet()
    const failed = await turn(a.sessionId)
    assert.deepEqual(failed.calls, [], name + ': no request')
    assert.equal(failed.ends.length, 1, name)
    assert.equal(failed.ends[0].kind, 'error', name + ': ' + json(failed.ends))
    assert.equal(failed.ends[0].error?.code, 'UNSUPPORTED_REASONING_EFFORT', name + ' (RV2-N12): ' + json(failed.ends))
    for (const word of [value.provider, value.model, value.reasoningEffort]) assert.ok(failed.ends[0].error.message.includes(word), name + ', the error names ' + word + ': ' + json(failed.ends))
    const taskId = id('effort-new')
    const made = await call('tmTask', { taskId, text: 'brief ' + taskId })
    assert.equal(made.ok, true, name + ', the Session itself is created: ' + json(made))
    assert.ok(await until(async () => (await call('s07Ends', { sessionId: made.sessionId })).length > 0, WAIT.ms, WAIT.pollMs), name + ', new task: its turn ends')
    assert.deepEqual([await calls(made.sessionId), (await call('s07Ends', { sessionId: made.sessionId })).at(-1).kind], [[], 'error'], name + ', new task')
    await runsOn(world.mainId, MAIN, name + ', main')
    await runsOn(world.projectId, MAIN, name + ', Project')
    await setTaskModel({ provider: L.provider, model: M.lite, reasoningEffort: E.quick })
    await quiet()
    for (const sessionId of [a.sessionId, made.sessionId]) await runsOn(sessionId, route(M.lite, E.quick), name + ', corrected')
  }
})

test('RV-S10-ST a turn already running when the unsupported effort is chosen finishes on what it began with; the next one ends in an error', OPTIONS, async () => {
  await setTaskModel({ provider: L.provider, model: M.lite, reasoningEffort: E.quick })
  const a = await task('effort-busy')
  const from = (await calls(a.sessionId)).length
  const step = [{ tool: 'fbtest_tm_no_such_tool', args: {} }]
  await call('startTurn', { sessionId: a.sessionId, scripts: [step, [{ text: 'done' }]], holdAt: 1 })
  assert.ok(await until(() => call('held', { sessionId: a.sessionId }), WAIT.ms, WAIT.pollMs), 'harness: the turn is held')
  await setTaskModel(UNSUPPORTED[0][1])
  await quiet()
  await call('release', { sessionId: a.sessionId })
  assert.equal(await call('idle', { sessionId: a.sessionId }), true)
  assert.deepEqual((await calls(a.sessionId)).slice(from), [route(M.lite, E.quick), route(M.lite, E.quick)], 'the running turn')
  const failed = await turn(a.sessionId)
  assert.deepEqual([failed.calls, failed.ends.map((end) => end.kind)], [[], ['error']])
})

test('TM-3 ST a change records the model on an idle task without waking it', OPTIONS, async () => {
  await setTaskModel(undefined)
  const a = await task('idle')
  const before = { calls: (await calls(a.sessionId)).length, ends: (await call('s07Ends', { sessionId: a.sessionId })).length }
  const selected = async () => (await call('logEvents', { sessionId: a.sessionId })).filter((event) => event.type === 'model/selection').at(-1)?.data
  await setTaskModel({ provider: L.provider, model: M.lite, reasoningEffort: E.quick })
  assert.ok(await until(async () => json(await selected()) === json(RETIRED), WAIT.ms, WAIT.pollMs), 'selected at once: ' + json(await selected()))
  await quiet()
  assert.deepEqual({ calls: (await calls(a.sessionId)).length, ends: (await call('s07Ends', { sessionId: a.sessionId })).length }, before, 'no request and no turn')
})

test('TM-4 ST a running task finishes its turn on the old model and starts the next on the new one', OPTIONS, async () => {
  await setTaskModel(undefined)
  const a = await task('busy')
  const from = (await calls(a.sessionId)).length
  const step = [{ tool: 'fbtest_tm_no_such_tool', args: {} }]
  await call('startTurn', { sessionId: a.sessionId, scripts: [step, step, [{ text: 'done' }]], holdAt: 2 })
  assert.ok(await until(() => call('held', { sessionId: a.sessionId }), WAIT.ms, WAIT.pollMs), 'harness: the turn is held')
  await setTaskModel({ provider: L.provider, model: M.lite, reasoningEffort: E.quick })
  await quiet()
  await call('release', { sessionId: a.sessionId })
  assert.equal(await call('idle', { sessionId: a.sessionId }), true)
  assert.deepEqual((await calls(a.sessionId)).slice(from), [MAIN, MAIN, MAIN], 'every request of the running turn')
  await runsOn(a.sessionId, route(M.lite, E.quick), 'next turn')
})

test('TM-5 DT an unavailable model or provider is never replaced: the turn fails without a request, and a new choice recovers', OPTIONS, async () => {
  await setTaskModel(undefined)
  const a = await task('gone')
  for (const [name, value] of [
    ['unknown model', { provider: L.provider, model: M.unknown }],
    ['unknown model with an effort', { provider: L.provider, model: M.unknown, reasoningEffort: E.depth3 }],
    ['unknown provider', { provider: L.unroutableProvider, model: M.deep }],
  ]) {
    await setTaskModel(value)
    await quiet()
    const failed = await turn(a.sessionId)
    assert.deepEqual(failed.calls, [], name + ': no request on any model')
    assert.equal(failed.ends.length, 1, name)
    assert.match(json(failed.ends), /error/, name + ': the turn ends in an error')
    await runsOn(world.mainId, MAIN, name + ', main')
    await runsOn(world.projectId, MAIN, name + ', Project')
  }
  await setTaskModel({ provider: L.provider, model: M.lite, reasoningEffort: E.quick })
  await settlesOn(a.sessionId, route(M.lite, E.quick), 'recovered')
})

test('TM-6 ST a reopened task uses the value in force at the reopen', OPTIONS, async () => {
  await setTaskModel(undefined)
  const a = await task('reopen')
  await call('tmStanding', { taskId: a.taskId, open: false })
  assert.equal((await call('l08Call', { member: 'archiveTask', args: [a.taskId] })).value?.ok, true, 'harness: archived')
  await setTaskModel({ provider: L.provider, model: M.lite, reasoningEffort: E.quick })
  const reopened = await call('l08Reopen', { taskId: a.taskId, sessionId: a.sessionId, generation: 1 })
  assert.equal(reopened.value?.ok, true, json(reopened))
  await call('tmStanding', { taskId: a.taskId, open: true, generation: reopened.value.generation })
  await runsOn(a.sessionId, route(M.lite, E.quick), 'first turn after the reopen')
})

// Last: it moves DSH's default model for the rest of the world.
test('TM-7 ST a main model change reaches main and the Project but not a set task model; reset inherits the new one', OPTIONS, async () => {
  await setTaskModel({ provider: L.provider, model: M.lite, reasoningEffort: E.quick })
  const a = await task('isolated')
  const next = route(M.noDefault, E.modeB)
  await call('s07SetDefault', { selection: { provider: L.provider, model: M.noDefault, reasoningEffort: E.modeB } })
  await settlesOn(world.mainId, next, 'main')
  await settlesOn(world.projectId, next, 'Project')
  await runsOn(a.sessionId, route(M.lite, E.quick), 'task')
  await setTaskModel(undefined)
  await settlesOn(a.sessionId, next, 'task after the reset')
})

test('TM-8 EP an answer\'s image is judged by the receiving agent\'s model, not main\'s', async () => {
  const { createAnswerAttachments } = await importBound(path.join(import.meta.dirname, '..', 'src', 'asks', 'attachments.js'))
  const [reads, blind] = [{ id: 'reads' }, { id: 'blind' }]
  const { admit } = createAnswerAttachments({
    attachments: () => ({ admitPromptContent: async (parts) => parts }), fileUploads: () => undefined,
    imagesSupported: async ({ agent }) => agent === reads,
  })
  const image = [{ type: 'image', mediaType: 'image/png', data: 'AA==' }]
  assert.equal((await admit(reads, image)).ok, true)
  assert.equal((await admit(blind, image)).ok, false)
})

test('RV-S10-EP control, main\'s own default with an unsupported effort: main, the Project and a task that follows main all run on the model\'s default effort, as before', OPTIONS, async () => {
  await setTaskModel(undefined)
  const a = await task('effort-main')
  const expected = await control(M.lite)
  await call('s07SetDefault', { selection: { provider: L.provider, model: M.lite, reasoningEffort: E.depth3 } })
  for (const [who, sessionId] of [['main', world.mainId], ['Project', world.projectId], ['task', a.sessionId]]) await settlesOn(sessionId, expected, who)
})
