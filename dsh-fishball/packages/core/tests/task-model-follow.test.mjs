/**
 * S07 (task sessions follow main's model and reasoning effort), fishball-core's half: main and every board task
 * (`fishballInstance.taskSessions.create({taskId, brief})`) run on one effective selection made from core's
 * `fishball-core.model` setting, in a booted DSH with core (real Agents, presets, session logs, DSH's settings and llm
 * services). Written from the split task's requirements only; core's src/ is a black box. Child side:
 * model-follow/world.mjs over S04's task world; the observation point is model-follow/effort-llm.mjs, a scripted
 * reasoning provider that records the provider, model and reasoningEffort of every conversation request reaching it.
 * DSH's default model in this world is that provider's `fbs07-default` (no reasoning metadata).
 *
 * Requirement facts restated (never read from the implementation):
 * - Effective selection, one rule for main and every task: setting unset / incomplete / unreadable → DSH's default
 *   model; provider or model not routable → DSH's default model; routable with an advertised effort → exactly that;
 *   routable with an effort the model does not advertise → that model, effort dropped, i.e. the effort a request for
 *   that model with no effort gets (the model's default effort); effort omitted → that model on its default effort.
 * - S07-1: the first request of main, A and B carry the same provider/model/effort (a task's first request is its
 *   brief turn).
 * - S07-2: a change while A is in a multi-step turn and B is idle: the rest of A's current turn keeps the old
 *   selection; B gets no turn and no request from the change; the next turn of each uses the new selection.
 * - S07-3: a change to a model lacking the set effort (not DSH's default) keeps that model, effort = the control.
 * - Overlapping changes: the last saved wins; an older, slower check never overwrites a newer one (main and tasks).
 * - Main applies a change live (no restart). A disposed task Agent is not touched by a later change (no error, nothing
 *   appended, not revived). A task turn ending in an error or cancelled still lets the change apply before its next turn.
 * - Review follow-up: a step added to a closing turn by steering at 'agent/turn-stopping' belongs to that turn and keeps
 *   the old selection; a follow-up turn already queued while the turn runs (no idle between) uses the new one; a change
 *   between taskSessions.create and the brief's first request reaches that first request (the newest save).
 *
 * Assumptions (ambiguities, stated rather than read from the code):
 * - A save is checked asynchronously, so "applied" is observed on main first (its next turns are polled until they show
 *   the expected selection); a task's next turn is started only after that.
 * - The control for "the model's default effort" is one request DSH's own llm service prepares for that model with
 *   no effort (world op s07Control), so no effort level is assumed by the test either.
 * - DSH's default model means its agentDefaultModel selection, with that selection's own effort (or the control).
 * - An incomplete or malformed value the settings service refuses to save leaves the previous saved value, which then
 *   still applies ("the last saved setting wins"); a saved one means DSH's default model.
 * - An empty effort string is not partitioned (not specified).
 *
 * Techniques: decision table setting shape × routability × effort support (main and an idle task, every row from a
 * different prior selection), EP/BVA over the effort (least, middle, greatest, the adapter default, another model's,
 * other letter case, unknown, on a model with no reasoning or no default) and over incomplete shapes; state
 * transitions busy/idle task × change timing, turn ended by error or cancel, disposed task; overlapping saves with an
 * older slower check (two and three saves, and the slow one last).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { sleep, until } from 'fishball-test-helpers/wait'
import { S07_LLM, S07_WORLD } from './model-follow/constants.mjs'
import { bootCore } from './support/core-world.mjs'

const L = S07_LLM
const E = L.EFFORT
const M = L.MODEL
/** A setting value on the reasoning provider (effort omitted when undefined). */
const setting = (model, reasoningEffort, provider = L.provider) => ({ provider, model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) })
/** What a request is expected to carry. */
const route = (model, effort, provider = L.provider) => ({ provider, model, effort: effort ?? null })

const S07 = Object.freeze({
  extension: path.join(import.meta.dirname, 'model-follow', 'world.mjs'),
  llmModule: path.join(import.meta.dirname, 'model-follow', 'effort-llm.mjs'),
  /** Seeded before the first start: routable, an effort that is not the model's default. */
  seed: setting(M.deep, E.depth3),
  port: 'ok',
  /** A tool no task declares: the model's call gets an error result and the turn goes on (a multi-step turn). */
  unknownTool: 'fbtest_s07_no_such_tool',
  /** A failure code outside DSH's retryable codes, so the turn ends in an error. */
  failCode: 'fbtest-s07-fatal',
  completed: 'completed',
  /** The busy turn: three tool steps then text (four requests); its second request is held open. */
  busyToolSteps: 3, holdAt: 2,
  slowMs: 3_000,
  kind: Object.freeze({ exact: 'exact', control: 'control', dshDefault: 'dsh-default', incomplete: 'incomplete' }),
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
    overlay: [{ insert: [{ id: L.row, name: S07.llmModule }] }, { id: S07_WORLD.defaultModelRow, config: { provider: L.provider, model: M.dshDefault } }],
    profileConfig: { [S07_WORLD.settingPath[0]]: S07.seed },
  })
  // Preconditions (harness): DSH's default model is the reasoning provider's plain default, the board port answers ok.
  const dshDefault = await call('s07Default')
  assert.deepEqual({ provider: dshDefault.provider, model: dshDefault.model }, { provider: L.provider, model: M.dshDefault }, "harness: DSH's default model")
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
/** DSH's default model with its own effort, or the effort a request for it with none gets. */
async function dshDefault() {
  const s = await call('s07Default')
  return s.reasoningEffort === undefined ? control(s.provider, s.model) : route(s.model, s.reasoningEffort, s.provider)
}
/** One save of core's model setting (S07_WORLD.unset unsets); answers its outcome and the saved value. */
async function save(value) {
  const { outcomes: [outcome], saved } = await call('s07SaveMany', { values: [value] })
  return { ...outcome, saved }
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
/** Saves `value` and waits until main runs on `expected`. */
async function apply(value, expected, where) {
  const outcome = await save(value)
  assert.equal(outcome.ok, true, where + ': harness: the save ' + json(outcome))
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

// ------------------------------------------------------------------ S07-1: first requests
test('S07-1 ST: with a routable model and a non-default effort set before the first start, the first request of main and of new tasks A and B (their brief turns) carry that provider, model and effort', OPTIONS, async () => {
  const want = route(S07.seed.model, S07.seed.reasoningEffort)
  const plain = await control(L.provider, S07.seed.model)
  assert.notEqual(plain.effort, want.effort, 'harness: the seeded effort is not the model\'s default')
  await turnOf(W.mainId, 'main-first')
  const mainFirst = (await call('s07Calls', { sessionId: W.mainId }))[0]
  assert.deepEqual(mainFirst, want, "main's first request")
  const [a, b] = await Promise.all([newTask('s07-1-a'), newTask('s07-1-b')])
  assert.deepEqual(a.first, want, "A's first request (its brief turn)")
  assert.deepEqual(b.first, want, "B's first request (its brief turn)")
  assert.equal((await call('s07Ends', { sessionId: a.sessionId })).length, 1, 'A: the first request belongs to its first turn')
})

// ------------------------------------------------------------------ S07-2 / S07-3: a change while A is busy and B idle
/**
 * A and B are created on `old`; A runs a held multi-step turn; the setting changes to `next` (applied on main) while
 * A is held and B idle; A finishes; then each runs a next turn.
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

  const saved = await save(next)
  assert.equal(saved.ok, true, label + ': harness: the save')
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

test('S07-2 ST: a change while task A is mid multi-step turn and B is idle: A\'s remaining requests keep the old selection, B gets no turn or request, the next turn of each uses the new selection', OPTIONS, async () => {
  await busyIdleSwitch('s07-2', { old: S07.seed, oldRoute: route(M.deep, E.depth3), next: setting(M.lite, E.quick), nextRoute: route(M.lite, E.quick) })
})

test('S07-3 ST: a change (A busy, B idle) to a model lacking the set effort and other than DSH\'s default keeps that model with the effort of a no-effort request for it', OPTIONS, async () => {
  const next = setting(M.lite, E.depth3)
  const nextRoute = await control(L.provider, M.lite)
  assert.equal(nextRoute.model, M.lite, 'harness: the control ran on the new model')
  assert.notEqual(nextRoute.model, (await dshDefault()).model, 'harness: the new model is not DSH\'s default')
  assert.ok(nextRoute.effort !== null && nextRoute.effort !== E.depth3, 'harness: the control effort is the model\'s own default ' + json(nextRoute))
  await busyIdleSwitch('s07-3', { old: S07.seed, oldRoute: route(M.deep, E.depth3), next, nextRoute })
})

// ------------------------------------------------------------------ the effective-selection decision table
const K = S07.kind
/** [id, setting value (or S07_WORLD.unset), expectation kind]. */
const ROWS = Object.freeze([
  ['EP-01 unset', S07_WORLD.unset, K.dshDefault],
  ['EP-02 greatest advertised effort', setting(M.deep, E.depth3), K.exact],
  ['EP-03 least advertised effort (the adapter default, named)', setting(M.deep, E.depth1), K.exact],
  ['EP-04 middle advertised effort', setting(M.deep, E.depth2), K.exact],
  ['EP-05 effort omitted', setting(M.deep), K.control],
  ['EP-06 advertised effort, model without a default effort', setting(M.noDefault, E.modeA), K.exact],
  ['EP-07 effort omitted, model without a default effort', setting(M.noDefault), K.control],
  ['EP-08 effort omitted, model without reasoning', setting(M.plain), K.control],
  ["DT-01 another model's effort", setting(M.lite, E.depth3), K.control],
  ['DT-02 an advertised effort in other letter case', setting(M.deep, E.depth3Upper), K.control],
  ['DT-03 an effort no model advertises', setting(M.deep, E.unknown), K.control],
  ['DT-04 an effort on a model without reasoning', setting(M.plain, E.depth3), K.control],
  ['DT-05 an unadvertised effort on a model without a default effort', setting(M.noDefault, E.depth3), K.control],
  ["DT-06 an unsupported effort on DSH's default model itself", setting(M.dshDefault, E.depth3), K.control],
  ['DT-07 unroutable provider with an effort', setting(M.deep, E.depth3, L.unroutableProvider), K.dshDefault],
  ['DT-08 unroutable provider without an effort', setting(M.deep, undefined, L.unroutableProvider), K.dshDefault],
  ['DT-09 routable provider, unknown model, with an effort', setting(M.unknown, E.depth3), K.dshDefault],
  ['DT-10 routable provider, unknown model, no effort', setting(M.unknown), K.dshDefault],
  ['BVA-01 provider only', { provider: L.provider }, K.incomplete],
  ['BVA-02 model and effort, no provider', { model: M.deep, reasoningEffort: E.depth3 }, K.incomplete],
  ['BVA-03 effort only', { reasoningEffort: E.depth3 }, K.incomplete],
  ['BVA-04 blank provider and model', { provider: '', model: '' }, K.incomplete],
  ['BVA-05 routable provider, blank model, an effort', { provider: L.provider, model: '', reasoningEffort: E.depth3 }, K.incomplete],
  ['BVA-06 empty object', {}, K.incomplete],
  ['BVA-07 not an object', 'fbtest-s07-not-a-selection', K.incomplete],
])
/** A routable prior selection other than the row's own model, so the row's outcome is a visible change. */
const priorOf = (value) => (value?.model === M.noDefault ? setting(M.lite, E.quick) : setting(M.noDefault, E.modeB))
const routeOfSetting = (s) => route(s.model, s.reasoningEffort, s.provider)

test('S07 DT effective selection (setting shape × routability × effort support), main live and an idle task\'s next turn alike', LONG, async (t) => {
  const task = await newTask('s07-dt')
  for (const [id, value, kind] of ROWS) {
    await t.test(id, async () => {
      const prior = priorOf(value)
      await apply(prior, routeOfSetting(prior), id + ' prior')
      const outcome = await save(value)
      const expected = kind === K.exact ? routeOfSetting(value)
        : kind === K.control ? await control(value.provider, value.model)
          : kind === K.dshDefault || outcome.ok ? await dshDefault()
            : routeOfSetting(prior)
      if (kind !== K.incomplete) assert.equal(outcome.ok, true, id + ': harness: the save ' + json(outcome))
      if (kind === K.control) assert.equal(expected.model, value.model, id + ': harness: the control ran on the set model')
      await untilMain(expected, id + ' (main)')
      await assertNextTurn(task.sessionId, expected, id + ' (idle task, next turn)')
    })
  }
})

// ------------------------------------------------------------------ overlapping saves
/** Saves `values` back to back (each started before the previous settled); the last saved one must win everywhere. */
async function overlapping(label, values, want, task) {
  const { outcomes, saved } = await call('s07SaveMany', { values })
  outcomes.forEach((o, i) => assert.equal(o.ok, true, label + ': harness: save #' + i + ' ' + json(o)))
  assert.deepEqual(saved, values.at(-1), label + ': harness: the settings service holds the last save')
  await untilMain(want, label + ' (main)')
  // The older, slower check has had time to finish: it must not have overwritten the newer selection.
  await sleep(S07.slowMs + S07.budget.quietMs)
  assertAll((await turnOf(W.mainId, label + '-main-after')).calls, want, label + ' (main, after the slow check)')
  await assertNextTurn(task.sessionId, want, label + ' (idle task, after the slow check)')
  const fresh = await newTask(label + '-fresh')
  assert.deepEqual(fresh.first, want, label + ': a task created afterwards starts on the last save')
}

test('S07 ST overlapping saves: the last saved selection wins for main and tasks; an older, slower check never overwrites a newer one', LONG, async () => {
  const task = await newTask('s07-race')
  const slow = setting(M.slow, E.depth3)
  try {
    await apply(setting(M.lite, E.quick), route(M.lite, E.quick), 'race prior')
    await call('s07Slow', { ms: S07.slowMs })
    await overlapping('race slow then fast', [slow, setting(M.noDefault, E.modeB)], route(M.noDefault, E.modeB), task)
    await call('s07Slow', { ms: S07.slowMs })
    await overlapping('race slow, unroutable, fast', [slow, setting(M.deep, E.depth3, L.unroutableProvider), setting(M.deep, E.depth2)], route(M.deep, E.depth2), task)
    await call('s07Slow', { ms: S07.slowMs })
    await overlapping('race fast then slow', [setting(M.lite, E.quick), slow], route(M.slow, E.depth3), task)
  } finally { await call('s07Slow', { ms: 0 }) }
})

// ------------------------------------------------------------------ disposed, errored and cancelled tasks
test('S07 ST disposed: a change after a task Agent is disposed leaves it untouched (not revived, nothing appended, no request, no error naming it) while a live task follows', OPTIONS, async () => {
  await apply(setting(M.lite, E.quick), route(M.lite, E.quick), 'disposed prior')
  const [gone, live] = await Promise.all([newTask('s07-gone'), newTask('s07-live')])
  assert.deepEqual(await call('s07Dispose', { sessionId: gone.sessionId }), { live: false }, 'harness: the Agent is disposed')
  const events = await call('s07EventCount', { sessionId: gone.sessionId })
  const from = await call('s07Mark')
  const logFrom = await call('s07LogMark')
  await apply(setting(M.deep, E.depth2), route(M.deep, E.depth2), 'disposed change')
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
  test('S07 ST: a change made while a task turn runs, the turn then ending in ' + ending + ': the task\'s next turn uses the new selection', OPTIONS, async () => {
    await apply(S07.seed, route(M.deep, E.depth3), ending + ' old')
    const task = await newTask('s07-end-' + finish)
    await call('startTurn', { sessionId: task.sessionId, scripts, holdAt: S07.holdAt })
    assert.ok(await until(() => call('held', { sessionId: task.sessionId }), S07.budget.applyMs, S07.budget.pollMs), 'harness: the turn is held')
    await apply(setting(M.lite, E.quick), route(M.lite, E.quick), ending + ' new')
    await call(finish, { sessionId: task.sessionId })
    assert.equal(await call('idle', { sessionId: task.sessionId }), true, 'harness: the task is idle again')
    const last = (await call('s07Ends', { sessionId: task.sessionId })).at(-1)
    assert.notEqual(kindOf(last), S07.completed, 'harness: the turn ended in ' + ending + ': ' + json(last))
    await assertNextTurn(task.sessionId, route(M.lite, E.quick), 'the next turn after ' + ending)
  })
}

// ------------------------------------------------------------------ review follow-up: turn boundaries and creation
const OLD = Object.freeze({ setting: S07.seed, route: route(M.deep, E.depth3) })
const NEW = Object.freeze({ setting: setting(M.lite, E.quick), route: route(M.lite, E.quick) })
/** A fresh task on the old selection (applied on main first), with its turn-end count and a record mark. */
async function taskOnOld(label) {
  await apply(OLD.setting, OLD.route, label + ' old')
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

// An async 'agent/turn-stopping' listener steers the closing turn once, so the loop runs another step of the SAME turn.
// wait: the listener holds the close until the change is live on main, then steers; otherwise the change is made while
// the turn is held mid-way and the listener steers at once. prepend: the listener runs before those already on the Agent.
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
      await apply(NEW.setting, NEW.route, variant + ' new')
      await call('s07StopRelease', { sessionId: a.sessionId })
    } else {
      await call('startTurn', { sessionId: a.sessionId, scripts: [...toolSteps(1), [{ text: marker('closing') }]], holdAt: S07.holdAt })
      assert.ok(await until(() => call('held', { sessionId: a.sessionId }), S07.budget.applyMs, S07.budget.pollMs), 'harness: the turn is held')
      await apply(NEW.setting, NEW.route, variant + ' new')
      await call('s07StopHook', { ...hook, wait: false })
      await call('release', { sessionId: a.sessionId })
    }
    assert.equal(await call('idle', { sessionId: a.sessionId }), true, 'harness: the turn ended')
    assert.equal((await call('s07StopState', { sessionId: a.sessionId })).steered, true, 'harness: the listener steered the closing turn')
    assert.equal((await call('s07Ends', { sessionId: a.sessionId })).length, a.ends + 1, 'the steered step ran in the same turn (one turn end)')
    // wait: the closing request + the steered step; otherwise: tool step, held request, steered step.
    const turnRequests = wait ? 2 : 3
    assertSplit(await call('s07Calls', { sessionId: a.sessionId, from: a.from }), { total: turnRequests, count: turnRequests, first: OLD.route }, variant)
    await assertNextTurn(a.sessionId, NEW.route, variant + ": A's next turn")
  })
}

// A follow-up turn is already queued while A's turn runs, so the next turn starts without A going idle.
for (const [variant, followupFirst] of [['follow-up queued before the change', true], ['follow-up queued after the change', false]]) {
  test('S07 ST back-to-back turns (' + variant + '): the current turn\'s remaining requests keep the old selection, the queued next turn uses the new one', OPTIONS, async () => {
    const a = await taskOnOld('s07-b2b')
    await call('s07Watch', { sessionId: a.sessionId })
    await call('startTurn', { sessionId: a.sessionId, scripts: [...toolSteps(S07.busyToolSteps), [{ text: marker('current') }]], holdAt: S07.holdAt })
    assert.ok(await until(() => call('held', { sessionId: a.sessionId }), S07.budget.applyMs, S07.budget.pollMs), 'harness: the turn is held')
    const followup = () => call('s07Followup', { sessionId: a.sessionId, text: marker('queued-next') })
    if (followupFirst) await followup()
    await apply(NEW.setting, NEW.route, variant + ' new')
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

// The setting changes after taskSessions.create was called and before the brief's first request: the board port's bind
// is held (board state), so the Session exists and its brief is not yet delivered.
for (const [variant, saves] of [
  ['one save', [NEW.setting]],
  ['two saves, the newest wins', [setting(M.noDefault, E.modeA), NEW.setting]],
]) {
  test('S07 ST change during task creation (' + variant + '): the task\'s first (brief) request uses the newest saved setting', OPTIONS, async () => {
    await apply(OLD.setting, OLD.route, variant + ' old')
    const key = 'create-' + short()
    try {
      await call('s07GatePort', { on: true })
      await call('s07CreateStart', { key, taskId: 'fbtest-s07-creating-' + short(), text: 'Fishball task brief ' + marker('creating') })
      assert.ok(await until(async () => (await call('s07GateState')).waiting === 1, S07.budget.applyMs, S07.budget.pollMs), 'harness: the create is held at its bind')
      const sessionId = (await call('s07GateState')).bound.at(-1)
      assert.deepEqual(await call('s07Calls', { sessionId }), [], 'harness: the task made no request yet')
      const { outcomes, saved } = await call('s07SaveMany', { values: saves })
      outcomes.forEach((o, i) => assert.equal(o.ok, true, 'harness: save #' + i + ' ' + json(o)))
      assert.deepEqual(saved, NEW.setting, 'harness: the newest save is held')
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
