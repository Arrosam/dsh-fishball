/**
 * FOLLOWMODEL + S07 (Fishball's manager and task sessions follow the hosting DSH's current default model
 * and reasoning effort), fishball-core's half: main and every board task
 * (`fishballInstance.taskSessions.create({taskId, brief})`) run on one effective selection read from DSH's
 * current default model (`agentDefaultModel` / the `agent-default-model` row), in a booted DSH with core
 * (real Agents, presets, session logs, DSH's settings and llm services). Written from the requirements
 * only; core's src/ is a black box. Child side: model-follow/world.mjs over S04's task world; the
 * observation point is model-follow/effort-llm.mjs, a scripted reasoning provider that records the
 * provider, model and reasoningEffort of every conversation request reaching it.
 *
 * Requirement facts restated:
 * - Fishball has no effective model setting of its own: a stale `fishball-core.model` value is ignored.
 * - Startup/restart and every live change of DSH's default model reach the manager session; the live
 *   selection is DSH's current default (provider/model and effort when set).
 * - One effective selection serves main and every task: an effort the default's model advertises is
 *   sent exactly; an omitted or unsupported effort is dropped (the model keeps its own default effort,
 *   observed through DSH's own no-effort control request); the model is kept and never replaced by
 *   another model. A default provider/model DSH reports is followed as reported.
 * - S07 rule for tasks: an idle task gets the new selection on its next turn without being woken and
 *   makes no request from the change; a busy task keeps its old selection until its current turn ends
 *   (also when the turn ends in an error or Stop, or the closing turn is steered into another step);
 *   the next turn of each uses the new selection; a new task uses the current default from its brief
 *   (first) input; a change made between taskSessions.create and its brief's first request reaches
 *   that first request; a disposed task Agent is not touched.
 *
 * Techniques: ST startup/restart/live/busy-idle/disposed/error/cancel/steering/back-to-back/creation;
 * DT + EP/BVA over DSH default effort support (least/middle/greatest advertised, omitted, other
 * model's, other letter case, unknown, on a model without reasoning or default) for main and an idle
 * task; ST rapid sequential changes with the last one winning.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { S07_LLM, S07_WORLD } from './model-follow/constants.mjs'
import { bootCore } from './support/core-world.mjs'

const L = S07_LLM
const E = L.EFFORT
const M = L.MODEL
/** A DSH default-model selection (provider/model and optional reasoningEffort). */
const sel = (model, reasoningEffort, provider = L.provider) => ({ provider, model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) })
/** What a request is expected to carry. */
const route = (model, effort, provider = L.provider) => ({ provider, model, effort: effort ?? null })
const routeOfSel = (s) => route(s.model, s.reasoningEffort, s.provider)

const S07 = Object.freeze({
  extension: path.join(import.meta.dirname, 'model-follow', 'world.mjs'),
  llmModule: path.join(import.meta.dirname, 'model-follow', 'effort-llm.mjs'),
  /** DSH's default at the first start: routable, an effort that is not the model's default. */
  seed: sel(M.deep, E.depth3),
  /** A stale stored fishball-core.model value: a different routable provider/model/effort, never effective. */
  stale: sel(M.lite, E.quick),
  port: 'ok',
  /** A tool no task declares: the model's call gets an error result and the turn goes on (a multi-step turn). */
  unknownTool: 'fbtest_s07_no_such_tool',
  /** A failure code outside DSH's retryable codes, so the turn ends in an error. */
  failCode: 'fbtest-s07-fatal',
  completed: 'completed',
  /** The busy turn: three tool steps then text (four requests); its second request is held open. */
  busyToolSteps: 3, holdAt: 2,
  slowMs: 3_000,
  kind: Object.freeze({ exact: 'exact', control: 'control' }),
  /** Harness waits only. */
  budget: Object.freeze({ applyMs: 30_000, pollMs: 250, quietMs: 2_000 }),
})
const OPTIONS = Object.freeze({ timeout: 300_000 })
const LONG = Object.freeze({ timeout: 900_000 })
const json = (value) => JSON.stringify(value)
const short = () => crypto.randomUUID().slice(0, 8)
const marker = (label) => 's07:' + label + ':' + crypto.randomUUID()

const W = {}
before(async () => {
  W.h = await bootCore(undefined, {
    extension: S07.extension,
    overlay: [{ insert: [{ id: L.row, name: S07.llmModule }] }, { id: S07_WORLD.defaultModelRow, config: S07.seed }],
    // A stale Fishball-owned model setting is present from the first start; it must never override DSH's default.
    profileConfig: { [S07_WORLD.settingPath[0]]: S07.stale },
  })
  // Preconditions (harness): DSH's default is the seeded reasoning selection, the board port answers ok.
  const dshDefault = await call('s07Default')
  assert.deepEqual({ provider: dshDefault.provider, model: dshDefault.model, reasoningEffort: dshDefault.reasoningEffort }, S07.seed, "harness: DSH's default model")
  assert.deepEqual(await call('s04Port', { kind: S07.port }), { ok: true }, 'harness: the board stand-in port')
  W.mainId = (await call('ensure')).id
})
after(() => W.h?.stop())

const call = (op, args) => W.h.call(op, args)
const turnOf = (sessionId, label, scripts) => call('s07Turn', { sessionId, text: marker(label), ...(scripts ? { scripts } : {}) })
/** The selection one request for {provider, model} with no effort reaches the adapter with (DSH's own call). */
async function control(provider, model) {
  const c = await call('s07Control', { provider, model })
  assert.ok(c, 'harness: the control request reached the adapter for ' + provider + '/' + model)
  return c
}
function assertAll(calls, expected, where) {
  assert.ok(calls.length > 0, where + ': no model request reached the adapter')
  calls.forEach((c, i) => assert.deepEqual(c, expected, where + ': request #' + i + ' of ' + json(calls)))
}
/** Main's next turns, polled until every request of one carries `expected` (a live change, no restart). */
async function untilMain(expected, where) {
  let last = null
  const ok = await until(async () => {
    last = await turnOf(W.mainId, 'main-poll')
    return last.calls.length > 0 && last.calls.every((c) => json(c) === json(expected))
  }, S07.budget.applyMs, S07.budget.pollMs)
  assert.ok(ok, where + ': main never ran on ' + json(expected) + '; its last turn: ' + json(last))
}
/** Changes DSH's default model live and waits until main runs on `expected`. */
async function apply(selection, expected, where) {
  const live = await call('s07SetDefault', { selection })
  assert.equal(live.provider, selection.provider, where + ': harness: DSH took provider: ' + json(live))
  assert.equal(live.model, selection.model, where + ': harness: DSH took model: ' + json(live))
  assert.equal(live.reasoningEffort ?? undefined, selection.reasoningEffort, where + ': harness: DSH took effort: ' + json(live))
  await untilMain(expected, where)
}
/** A board task whose brief turn (its first turn) has ended; answers its id and its first request's selection. */
async function newTask(label) {
  const created = await call('s07Create', { taskId: 'fbtest-s07-' + label + '-' + short(), text: 'Fishball task brief ' + marker(label) })
  assert.equal(created.ok, true, label + ': harness: create ' + json(created))
  const first = await call('s04FirstTurn', { sessionId: created.sessionId })
  assert.deepEqual(first, { ended: true, idle: true }, label + ': the brief turn ended')
  return { sessionId: created.sessionId, first: (await call('s07Calls', { sessionId: created.sessionId }))[0] ?? null }
}
/** The next owner turn of a task runs entirely on `expected`. */
async function assertNextTurn(sessionId, expected, where) {
  const turn = await turnOf(sessionId, where)
  assert.equal(turn.idle, true, where + ': harness: the turn ended')
  assertAll(turn.calls, expected, where)
}
const kindOf = (reason) => (reason && typeof reason === 'object' ? reason.kind : reason) ?? null
const toolSteps = (n) => Array.from({ length: n }, () => [{ tool: S07.unknownTool, args: {} }])

// ------------------------------------------------------------------ FOLLOWMODEL startup and stale setting
test('FOLLOW-1 ST startup: with DSH default model+effort set before the first start and a stale fishball-core.model present, the first request of main and of new tasks A and B carry DSH\'s default, not the stale setting', OPTIONS, async () => {
  const want = routeOfSel(S07.seed)
  const stale = routeOfSel(S07.stale)
  assert.notDeepEqual(want, stale, 'harness: the stale Fishball setting names a different selection')
  const plain = await control(L.provider, S07.seed.model)
  assert.notEqual(plain.effort, want.effort, 'harness: the seeded effort is not the model\'s default')
  await turnOf(W.mainId, 'main-first')
  const mainFirst = (await call('s07Calls', { sessionId: W.mainId }))[0]
  assert.deepEqual(mainFirst, want, "main's first request follows DSH's default")
  const [a, b] = await Promise.all([newTask('s07-1-a'), newTask('s07-1-b')])
  assert.deepEqual(a.first, want, "A's first request (its brief turn)")
  assert.deepEqual(b.first, want, "B's first request (its brief turn)")
  assert.equal((await call('s07Ends', { sessionId: a.sessionId })).length, 1, 'A: the first request belongs to its first turn')
})

// ------------------------------------------------------------------ S07-2 / S07-3: a change while A is busy and B idle
/**
 * A and B are created on `old`; A runs a held multi-step turn; DSH's default changes to `next` (live on main)
 * while A is held and B idle; A finishes; then each runs a next turn.
 */
async function busyIdleSwitch(label, { old, oldRoute, next, nextRoute }) {
  await apply(old, oldRoute, label + ' old')
  const [a, b] = await Promise.all([newTask(label + '-a'), newTask(label + '-b')])
  assert.deepEqual([a.first, b.first], [oldRoute, oldRoute], label + ': harness: A and B start on the old selection')
  const bFrom = await call('s07Mark')
  const bEnds = (await call('s07Ends', { sessionId: b.sessionId })).length
  const aEnds = (await call('s07Ends', { sessionId: a.sessionId })).length
  const aFrom = await call('s07Mark')
  await call('startTurn', { sessionId: a.sessionId, scripts: [...toolSteps(S07.busyToolSteps), [{ text: marker('a-done') }]], holdAt: S07.holdAt })
  assert.ok(await until(() => call('held', { sessionId: a.sessionId }), S07.budget.applyMs, S07.budget.pollMs), label + ': harness: A is held mid-turn')

  const live = await call('s07SetDefault', { selection: next })
  assert.equal(live.model, next.model, label + ': harness: DSH took the new default')
  await untilMain(nextRoute, label + ' new on main')
  await sleep(S07.budget.quietMs)
  assert.equal(await call('held', { sessionId: a.sessionId }), true, label + ': harness: A is still mid-turn when the change is live')
  await call('release', { sessionId: a.sessionId })
  assert.equal(await call('idle', { sessionId: a.sessionId }), true, label + ': harness: A finished its turn')

  const aTurn = await call('s07Calls', { sessionId: a.sessionId, from: aFrom })
  assert.equal(aTurn.length, S07.busyToolSteps + 1, label + ": A's current turn made all its requests: " + json(aTurn))
  assertAll(aTurn, oldRoute, label + ": A's current turn keeps the old selection to its end")
  await sleep(S07.budget.quietMs)
  assert.deepEqual(await call('s07Calls', { sessionId: b.sessionId, from: bFrom }), [], label + ': idle B made no model request from the change')
  assert.equal((await call('s07Ends', { sessionId: b.sessionId })).length, bEnds, label + ': idle B ran no turn from the change')
  assert.equal((await call('s07Agent', { sessionId: b.sessionId })).status, S07_WORLD.idle, label + ': B stays idle')
  assert.equal((await call('s07Ends', { sessionId: a.sessionId })).length, aEnds + 1, label + ': A ran no extra turn after its current one')
  assert.equal((await call('s07Calls', { sessionId: a.sessionId, from: aFrom })).length, S07.busyToolSteps + 1, label + ': A made no extra request')

  await assertNextTurn(a.sessionId, nextRoute, label + ": A's next turn")
  await assertNextTurn(b.sessionId, nextRoute, label + ": B's next turn")
}

test('S07-2 ST: a change of DSH\'s default while task A is mid multi-step turn and B is idle: A\'s remaining requests keep the old selection, B gets no turn or request, the next turn of each uses the new selection', OPTIONS, async () => {
  await busyIdleSwitch('s07-2', { old: S07.seed, oldRoute: routeOfSel(S07.seed), next: sel(M.lite, E.quick), nextRoute: route(M.lite, E.quick) })
})

test('S07-3 ST: a change (A busy, B idle) to a DSH default model lacking the set effort keeps that model with the effort of a no-effort request for it', OPTIONS, async () => {
  const next = sel(M.lite, E.depth3)
  const nextRoute = await control(L.provider, M.lite)
  assert.equal(nextRoute.model, M.lite, 'harness: the control ran on the new model')
  assert.ok(nextRoute.effort !== null && nextRoute.effort !== E.depth3, 'harness: the control effort is the model\'s own default ' + json(nextRoute))
  await busyIdleSwitch('s07-3', { old: S07.seed, oldRoute: routeOfSel(S07.seed), next, nextRoute })
})

// ------------------------------------------------------------------ the effective-selection decision table
const K = S07.kind
/** [id, DSH default selection, expectation kind]. */
const ROWS = Object.freeze([
  ['EP-01 greatest advertised effort', sel(M.deep, E.depth3), K.exact],
  ['EP-02 least advertised effort (the adapter default, named)', sel(M.deep, E.depth1), K.exact],
  ['EP-03 middle advertised effort', sel(M.deep, E.depth2), K.exact],
  ['EP-04 effort omitted, model with a default effort', sel(M.deep), K.control],
  ['EP-05 advertised effort, model without a default effort', sel(M.noDefault, E.modeA), K.exact],
  ['EP-06 effort omitted, model without a default effort', sel(M.noDefault), K.control],
  ['EP-07 effort omitted, model without reasoning', sel(M.plain), K.control],
  ["DT-01 another model's effort", sel(M.lite, E.depth3), K.control],
  ['DT-02 an advertised effort in other letter case', sel(M.deep, E.depth3Upper), K.control],
  ['DT-03 an effort no model advertises', sel(M.deep, E.unknown), K.control],
  ['DT-04 an effort on a model without reasoning', sel(M.plain, E.depth3), K.control],
  ['DT-05 an unadvertised effort on a model without a default effort', sel(M.noDefault, E.depth3), K.control],
  ["DT-06 an unsupported effort on DSH's default model itself", sel(M.dshDefault, E.depth3), K.control],
])
const priorSelection = sel(M.lite, E.quick)

test('S07 DT effective selection (DSH default effort support), main live and an idle task\'s next turn alike', LONG, async (t) => {
  const task = await newTask('s07-dt')
  for (const [id, value, kind] of ROWS) {
    await t.test(id, async () => {
      await apply(priorSelection, routeOfSel(priorSelection), id + ' prior')
      const expected = kind === K.exact ? routeOfSel(value) : await control(value.provider, value.model)
      if (kind === K.control) assert.equal(expected.model, value.model, id + ': harness: the control ran on the set model; model kept')
      await apply(value, expected, id)
      await assertNextTurn(task.sessionId, expected, id + ' (idle task, next turn)')
    })
  }
})

// ------------------------------------------------------------------ rapid live changes: last one wins
test('S07 ST rapid live changes: the last DSH default change wins for main, an idle task and a new task', LONG, async () => {
  const task = await newTask('s07-last')
  const values = [sel(M.deep, E.depth2), sel(M.noDefault, E.modeB), sel(M.lite, E.quick)]
  const live = await call('s07SetDefaultMany', { selections: values })
  assert.deepEqual({ provider: live.provider, model: live.model, reasoningEffort: live.reasoningEffort }, values.at(-1), 'harness: DSH holds the last change')
  const want = routeOfSel(values.at(-1))
  await untilMain(want, 'last change (main)')
  await assertNextTurn(task.sessionId, want, 'last change (idle task)')
  const fresh = await newTask('s07-last-fresh')
  assert.deepEqual(fresh.first, want, 'a task created afterwards starts on the last change')
})

// ------------------------------------------------------------------ disposed, errored and cancelled tasks
test('S07 ST disposed: a change after a task Agent is disposed leaves it untouched (not revived, nothing appended, no request, no error naming it) while a live task follows', OPTIONS, async () => {
  await apply(sel(M.lite, E.quick), route(M.lite, E.quick), 'disposed prior')
  const [gone, live] = await Promise.all([newTask('s07-gone'), newTask('s07-live')])
  assert.deepEqual(await call('s07Dispose', { sessionId: gone.sessionId }), { live: false }, 'harness: the Agent is disposed')
  const events = await call('s07EventCount', { sessionId: gone.sessionId })
  const from = await call('s07Mark')
  const logFrom = await call('s07LogMark')
  await apply(sel(M.deep, E.depth2), route(M.deep, E.depth2), 'disposed change')
  await sleep(S07.budget.quietMs)
  assert.equal((await call('s07Agent', { sessionId: gone.sessionId })).live, false, 'the disposed task is not revived')
  assert.equal(await call('s07EventCount', { sessionId: gone.sessionId }), events, 'nothing was appended to its log')
  assert.deepEqual(await call('s07Calls', { sessionId: gone.sessionId, from }), [], 'it made no model request')
  const problems = await call('s07Problems', { from: logFrom })
  assert.deepEqual(problems.filter((p) => p.text.includes(gone.sessionId) || /fishball/i.test(p.name ?? '')), [], 'no error or warning from the change: ' + json(problems))
  await assertNextTurn(live.sessionId, route(M.deep, E.depth2), 'the live task (positive control)')
})

for (const [ending, scripts, finish] of [
  ['an error', [...toolSteps(1), [{ fail: S07.failCode }]], 'release'],
  ['a cancel', [...toolSteps(1), [{ text: marker('never') }]], 'stopTurn'],
]) {
  test('S07 ST: a DSH default change made while a task turn runs, the turn then ending in ' + ending + ': the task\'s next turn uses the new selection', OPTIONS, async () => {
    await apply(S07.seed, routeOfSel(S07.seed), ending + ' old')
    const task = await newTask('s07-end-' + finish)
    await call('startTurn', { sessionId: task.sessionId, scripts, holdAt: S07.holdAt })
    assert.ok(await until(() => call('held', { sessionId: task.sessionId }), S07.budget.applyMs, S07.budget.pollMs), 'harness: the turn is held')
    await apply(sel(M.lite, E.quick), route(M.lite, E.quick), ending + ' new')
    await call(finish, { sessionId: task.sessionId })
    assert.equal(await call('idle', { sessionId: task.sessionId }), true, 'harness: the task is idle again')
    const last = (await call('s07Ends', { sessionId: task.sessionId })).at(-1)
    assert.notEqual(kindOf(last), S07.completed, 'harness: the turn ended in ' + ending + ': ' + json(last))
    await assertNextTurn(task.sessionId, route(M.lite, E.quick), 'the next turn after ' + ending)
  })
}

// ------------------------------------------------------------------ review follow-up: turn boundaries and creation
const OLD = Object.freeze({ selection: S07.seed, route: routeOfSel(S07.seed) })
const NEW = Object.freeze({ selection: sel(M.lite, E.quick), route: route(M.lite, E.quick) })
/** A fresh task on the old selection (applied on main first), with its turn-end count and a record mark. */
async function taskOnOld(label) {
  await apply(OLD.selection, OLD.route, label + ' old')
  const task = await newTask(label)
  assert.deepEqual(task.first, OLD.route, label + ': harness: the task starts on the old selection')
  return { ...task, ends: (await call('s07Ends', { sessionId: task.sessionId })).length, from: await call('s07Mark') }
}
/** The first `count` requests since `from` carry `first`, the rest `rest`; exactly `total` were made. */
function assertSplit(calls, { total, count, first, rest }, where) {
  assert.equal(calls.length, total, where + ': requests ' + json(calls))
  assertAll(calls.slice(0, count), first, where + ' (the current turn)')
  if (total > count) assertAll(calls.slice(count), rest, where + ' (the next turn)')
}

for (const [variant, wait, prepend] of [
  ['the change made while the closing turn waits in the listener, listener appended', true, false],
  ['the change made while the closing turn waits in the listener, listener prepended', true, true],
  ['the change made mid-turn, the listener steering at once, listener appended', false, false],
  ['the change made mid-turn, the listener steering at once, listener prepended', false, true],
]) {
  test('S07 ST steer at turn close (' + variant + '): the extra step of the same turn keeps the old selection; the next turn uses the new one', OPTIONS, async () => {
    const a = await taskOnOld('s07-close')
    const hook = { sessionId: a.sessionId, prepend, text: marker('steer-at-close') }
    if (wait) {
      await call('s07StopHook', { ...hook, wait: true })
      await call('startTurn', { sessionId: a.sessionId, scripts: [[{ text: marker('closing') }]] })
      assert.ok(await until(async () => (await call('s07StopState', { sessionId: a.sessionId })).waiting === 1, S07.budget.applyMs, S07.budget.pollMs), 'harness: the turn waits at its close')
      await apply(NEW.selection, NEW.route, variant + ' new')
      await call('s07StopRelease', { sessionId: a.sessionId })
    } else {
      await call('startTurn', { sessionId: a.sessionId, scripts: [...toolSteps(1), [{ text: marker('closing') }]], holdAt: S07.holdAt })
      assert.ok(await until(() => call('held', { sessionId: a.sessionId }), S07.budget.applyMs, S07.budget.pollMs), 'harness: the turn is held')
      await apply(NEW.selection, NEW.route, variant + ' new')
      await call('s07StopHook', { ...hook, wait: false })
      await call('release', { sessionId: a.sessionId })
    }
    assert.equal(await call('idle', { sessionId: a.sessionId }), true, 'harness: the turn ended')
    assert.equal((await call('s07StopState', { sessionId: a.sessionId })).steered, true, 'harness: the listener steered the closing turn')
    assert.equal((await call('s07Ends', { sessionId: a.sessionId })).length, a.ends + 1, 'the steered step ran in the same turn (one turn end)')
    const turnRequests = wait ? 2 : 3
    assertSplit(await call('s07Calls', { sessionId: a.sessionId, from: a.from }), { total: turnRequests, count: turnRequests, first: OLD.route }, variant)
    await assertNextTurn(a.sessionId, NEW.route, variant + ": A's next turn")
  })
}

for (const [variant, followupFirst] of [['follow-up queued before the change', true], ['follow-up queued after the change', false]]) {
  test('S07 ST back-to-back turns (' + variant + '): the current turn\'s remaining requests keep the old selection, the queued next turn uses the new one', OPTIONS, async () => {
    const a = await taskOnOld('s07-b2b')
    await call('s07Watch', { sessionId: a.sessionId })
    await call('startTurn', { sessionId: a.sessionId, scripts: [...toolSteps(S07.busyToolSteps), [{ text: marker('current') }]], holdAt: S07.holdAt })
    assert.ok(await until(() => call('held', { sessionId: a.sessionId }), S07.budget.applyMs, S07.budget.pollMs), 'harness: the turn is held')
    const followup = () => call('s07Followup', { sessionId: a.sessionId, text: marker('queued-next') })
    if (followupFirst) await followup()
    await apply(NEW.selection, NEW.route, variant + ' new')
    if (!followupFirst) await followup()
    await call('release', { sessionId: a.sessionId })
    assert.ok(await until(async () => (await call('s07Ends', { sessionId: a.sessionId })).length === a.ends + 2, S07.budget.applyMs, S07.budget.pollMs), 'harness: both turns ended')
    assert.equal(await call('idle', { sessionId: a.sessionId }), true, 'harness: A is idle after both')
    const seen = await call('s07Watched', { sessionId: a.sessionId })
    const ends = seen.flatMap((s, i) => (s === S07_WORLD.turnEnd ? [i] : []))
    assert.ok(ends.length >= 2 && !seen.slice(ends[0], ends[1]).includes(S07_WORLD.idle), 'harness: the queued turn started without A going idle: ' + json(seen))
    const current = S07.busyToolSteps + 1
    assertSplit(await call('s07Calls', { sessionId: a.sessionId, from: a.from }), { total: current + 1, count: current, first: OLD.route, rest: NEW.route }, variant)
  })
}

for (const [variant, changes] of [
  ['one change', [NEW.selection]],
  ['two changes, the newest wins', [sel(M.noDefault, E.modeA), NEW.selection]],
]) {
  test('S07 ST change during task creation (' + variant + '): the task\'s first (brief) request uses DSH\'s newest default', OPTIONS, async () => {
    await apply(OLD.selection, OLD.route, variant + ' old')
    const key = 'create-' + short()
    try {
      await call('s07GatePort', { on: true })
      await call('s07CreateStart', { key, taskId: 'fbtest-s07-creating-' + short(), text: 'Fishball task brief ' + marker('creating') })
      assert.ok(await until(async () => (await call('s07GateState')).waiting === 1, S07.budget.applyMs, S07.budget.pollMs), 'harness: the create is held at its bind')
      const sessionId = (await call('s07GateState')).bound.at(-1)
      assert.deepEqual(await call('s07Calls', { sessionId }), [], 'harness: the task made no request yet')
      const live = await call('s07SetDefaultMany', { selections: changes })
      assert.deepEqual({ provider: live.provider, model: live.model, reasoningEffort: live.reasoningEffort }, changes.at(-1), 'harness: DSH holds the newest default')
      await untilMain(NEW.route, variant + ' new')
      await call('s07GateOpen')
      const created = await call('s07CreateSettle', { key })
      assert.deepEqual(created, { ok: true, sessionId }, 'harness: the create answered that Session')
      assert.deepEqual(await call('s04FirstTurn', { sessionId }), { ended: true, idle: true }, 'the brief turn ended')
      assert.deepEqual((await call('s07Calls', { sessionId }))[0] ?? null, NEW.route, "the task's first request")
    } finally {
      await call('s07GateOpen')
      await call('s07GatePort', { on: false })
      assert.deepEqual(await call('s04Port', { kind: S07.port }), { ok: true }, 'harness: the board stand-in port is back')
    }
  })
}

// ------------------------------------------------------------------ FOLLOWMODEL restart
test('FOLLOW-2 ST restart: after a hard restart on the same home the manager and new tasks use DSH\'s new current default (including effort), not the stale fishball-core.model persisted from before', OPTIONS, async () => {
  const label = 'fbs07-restart'
  const home = newHome(label)
  const first = sel(M.deep, E.depth2)
  const second = sel(M.noDefault, E.modeB)
  let h = null
  try {
    const boot = async (selection) => {
      h = await bootCore(home, {
        extension: S07.extension,
        overlay: [{ insert: [{ id: L.row, name: S07.llmModule }] }, { id: S07_WORLD.defaultModelRow, config: selection }],
        profileConfig: { [S07_WORLD.settingPath[0]]: S07.stale },
      })
      const c = (op, args) => h.call(op, args)
      const live = await c('s07Default')
      assert.deepEqual({ provider: live.provider, model: live.model, reasoningEffort: live.reasoningEffort }, selection, 'harness: DSH default at this start')
      assert.deepEqual(await c('s04Port', { kind: S07.port }), { ok: true }, 'harness: the board stand-in port')
      return c
    }
    let c = await boot(first)
    const main1 = (await c('ensure')).id
    const turn1 = await c('s07Turn', { sessionId: main1, text: marker('restart-first-main') })
    assertAll(turn1.calls, routeOfSel(first), 'first start: main')
    const task1 = await c('s07Create', { taskId: 'fbtest-s07-restart-a-' + short(), text: 'Fishball task brief ' + marker('restart-a') })
    assert.equal(task1.ok, true, 'harness: first task created')
    assert.deepEqual(await c('s04FirstTurn', { sessionId: task1.sessionId }), { ended: true, idle: true }, 'first task brief ended')
    assert.deepEqual((await c('s07Calls', { sessionId: task1.sessionId }))[0] ?? null, routeOfSel(first), 'first start: task brief')
    await h.stop()
    h = null

    c = await boot(second)
    const main2 = (await c('ensure')).id
    const turn2 = await c('s07Turn', { sessionId: main2, text: marker('restart-second-main') })
    assertAll(turn2.calls, routeOfSel(second), 'restart: main follows the new DSH default')
    const task2 = await c('s07Create', { taskId: 'fbtest-s07-restart-b-' + short(), text: 'Fishball task brief ' + marker('restart-b') })
    assert.equal(task2.ok, true, 'harness: second task created')
    assert.deepEqual(await c('s04FirstTurn', { sessionId: task2.sessionId }), { ended: true, idle: true }, 'second task brief ended')
    assert.deepEqual((await c('s07Calls', { sessionId: task2.sessionId }))[0] ?? null, routeOfSel(second), 'restart: task brief follows the new DSH default')
  } finally {
    await h?.stop().catch(() => {})
    removeHome(home, label)
  }
})
