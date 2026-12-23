// The board bound to core again while DSH keeps running (owner, 2026-12-23): a settings change or a core reload attaches the board
// anew, and that runs the same recovery as a restart. A start recorded as failed waits for an explicit retry and is never run by it;
// an interrupted one is finished once. Written from that rule alone, over the real row with a stand-in core (./ps1-worker/world.mjs).
// RL1 failed Projects; RL2 failed task starts; RL3 interrupted ones; RL4 a start still running when the board goes.
// Techniques: state transition (bound -> away -> bound), decision table (how it came back x taskSessions x state x answer).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { P, W1, accepted, ensured, fixture, json, next, until, work, world } from './ps1-worker/world.mjs'

const O = W1.outcome
const PS = TB2A.session.status
const REFUSED = 'QUOTA'
/** What core's start fails with when the board it was starting for is gone. */
const GONE = Object.freeze({ project: 'project-session-unavailable', task: 'task-session-unavailable' })
const BRIEF = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
const ADMITTED = Object.freeze({ admitted: true, briefAdmitted: true })
const WAYS = Object.freeze({
  'core left and came back': { away: (w) => w.leave(), back: (w, setting) => { w.config.taskSessions = setting; return w.comeBack() } },
  'the plugin was disposed and applied again': { away: (w) => w.unload(), back: (w, setting) => w.reload(setting) },
})
const SETTINGS = Object.freeze([[true, true], [true, false], [false, true], [false, false]])
const label = ([from, to]) => 'taskSessions ' + (from ? 'on' : 'off') + ' -> ' + (to ? 'on' : 'off')

async function boot(t, setting) {
  const config = { taskSessions: setting }
  const w = await world(t, { doc: fixture(), config })
  w.config = config
  w.rebind = async (way, to) => { await WAYS[way].away(w); await WAYS[way].back(w, to); await w.settle(12) }
  // The seeded Projects are finished first, so that every later ensure is the case's own.
  w.planEnsure(() => ADMITTED)
  await w.rebind('core left and came back', setting)
  return w
}
/** The two kinds of start, by the same verbs. A task is started by its creation, or by its manager while the setting is off. */
const KINDS = Object.freeze({
  Project: {
    gone: GONE.project,
    plan: (w, fn) => w.planEnsure((request) => (w.doc().projects.find((p) => p.id === request.projectId)?.name.startsWith('fbtest rebind') ? fn(request) : ADMITTED)),
    start: (w) => w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('rebind').replace('.', ''), ...BRIEF }),
    find: (w) => w.doc().projects.find((p) => p.name.startsWith('fbtest rebind'))?.id,
    retry: (w, id) => w.manage(P.default, TB2A.tool.project, { action: 'start', id }),
    ensures: (w, id) => w.projectCalls.ensure.filter((call) => call.request.projectId === id).length,
    failTurn: (w, id) => w.projectTurn(id, O.interrupted, { error: true, errorCode: REFUSED }),
    error: (w, id) => { const p = w.doc().projects.find((x) => x.id === id); return p.projectSessionStatus === PS.startFailed ? p.projectHandoff.lastError : undefined },
    running: (w, id) => { const p = w.doc().projects.find((x) => x.id === id); return p.projectSessionStatus === PS.active && p.projectHandoff.state === 'admitted' },
    state: (w, id) => { const p = w.doc().projects.find((x) => x.id === id); return [p.projectSessionStatus, p.projectHandoff.state] },
  },
  task: {
    gone: GONE.task,
    plan: (w, fn) => w.planTaskEnsure(fn),
    async start(w) {
      const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work({ title: 'fbtest rebind' })] })).created[0]
      if (!w.config.taskSessions) await w.act(P.own, W1.action.start, { taskId: id })
    },
    find: (w) => w.doc().tasks.find((x) => x.title === 'fbtest rebind' && itemOf(w, x.id))?.id,
    retry: (w, id) => w.act(P.own, W1.action.start, { taskId: id }),
    ensures: (w, id) => ensured(w).filter((x) => x === id).length,
    failTurn: (w, id) => w.taskTurn(id, O.interrupted, undefined, { errorCode: REFUSED }),
    error: (w, id) => itemOf(w, id).lastError,
    running: (w, id) => itemOf(w, id).state === 'admitted' && itemOf(w, id).lastError === undefined,
    state: (w, id) => [itemOf(w, id).state],
  },
})
function itemOf(w, id) { return w.doc().handoffs?.flatMap((record) => record.items).find((item) => item.taskId === id) }

// -------------------------------------------------------------------------- RL1, RL2: a failed start is never run

const FAILURES = Object.freeze({
  'before binding': async (w, kind) => { kind.plan(w, () => ({ reject: REFUSED })); await kind.start(w) },
  'after binding': async (w, kind) => { kind.plan(w, () => ({ afterBindReject: REFUSED })); await kind.start(w) },
  'in its first turn': async (w, kind) => { kind.plan(w, () => ({})); await kind.start(w); await w.settle(12); await kind.failTurn(w, kind.find(w)) },
  'and failed again when retried': async (w, kind) => { kind.plan(w, () => ({ reject: REFUSED })); await kind.start(w); await w.settle(12); await kind.retry(w, kind.find(w)) },
})
for (const [name, kind] of Object.entries(KINDS)) for (const [what, fail] of Object.entries(FAILURES)) for (const way of Object.keys(WAYS)) for (const setting of SETTINGS) {
  test((name === 'task' ? 'RL2' : 'RL1') + ' a ' + name + ' start that failed ' + what + '; ' + way + ' twice, ' + label(setting) + ': not run again, still failed; an explicit retry runs it once', async (t) => {
    const w = await boot(t, setting[0])
    await fail(w, kind)
    await w.settle(12)
    const id = kind.find(w)
    assert.ok(kind.error(w, id), 'precondition: failed: ' + json(kind.state(w, id)))
    const [error, before] = [kind.error(w, id), kind.ensures(w, id)]
    kind.plan(w, () => ADMITTED)
    await w.rebind(way, setting[1])
    await w.rebind(way, setting[0])
    assert.deepEqual([kind.ensures(w, id) - before, kind.error(w, id)], [0, error])
    accepted(await kind.retry(w, id), 'the retry')
    await w.settle(12)
    assert.deepEqual([kind.ensures(w, id) - before, kind.error(w, id)], [1, undefined])
  })
}

// ------------------------------------------------------------------------------ RL3: an interrupted one, once

const never = new Promise(() => {})
const STAGES = Object.freeze({ reserved: () => ({ wait: never }), bound: () => ({ waitAfterBind: never }), queued: () => ({}) })
for (const [name, kind] of Object.entries(KINDS)) for (const [stage, plan] of Object.entries(STAGES)) for (const way of Object.keys(WAYS)) for (const setting of SETTINGS) {
  // An automatic task start is not run while the setting is off (ps1-worker-default-on DT-01); it waits for the setting.
  const waits = name === 'task' && setting[0] && !setting[1]
  test('RL3 a ' + name + ' start interrupted while ' + stage + '; ' + way + ', ' + label(setting) + ': ' + (waits ? 'waits while the setting is off, then ' : '') + 'finished once, and not again at the next binding', async (t) => {
    const w = await boot(t, setting[0])
    kind.plan(w, plan)
    kind.start(w).catch(() => {})
    await until(() => kind.find(w) && kind.ensures(w, kind.find(w)) > 0, 'core is starting it')
    await w.settle(12)
    const id = kind.find(w)
    assert.equal(kind.state(w, id).at(-1), stage, 'precondition')
    const before = kind.ensures(w, id)
    kind.plan(w, () => ADMITTED)
    await w.rebind(way, setting[1])
    if (waits) {
      assert.equal(kind.ensures(w, id), before, 'not while off')
      await w.rebind(way, true)
    }
    assert.deepEqual([kind.ensures(w, id) - before, kind.running(w, id)], [1, true], json(kind.state(w, id)))
    await w.rebind(way, setting[1])
    assert.equal(kind.ensures(w, id) - before, 1, 'once')
  })
}

// ------------------------------------------------------------- RL4: still running when the board goes, answers later

/** answer(kind): what the old start ends with; again(kind): what core answers a new one; the end state. */
const ANSWERS = Object.freeze({
  'with success': [() => ADMITTED, () => ADMITTED, false],
  'with an error because the board was gone': [(kind) => ({ reject: kind.gone }), () => ADMITTED, false],
  'with a real refusal': [() => ({ reject: REFUSED }), () => ({ reject: REFUSED }), true],
})
for (const [name, kind] of Object.entries(KINDS)) for (const [how, [answer, again, fails]] of Object.entries(ANSWERS)) for (const way of Object.keys(WAYS)) for (const late of [false, true]) for (const retried of [false, true]) {
  test('RL4 a ' + name + (retried ? ' retry' : ' start') + ' still running when the board goes (' + way + ') ends ' + how + (late ? ' after' : ' before') + ' the next binding: ' + (retried ? 'nothing runs it again by itself' : fails ? 'start-failed, and not run again' : 'running, finished once at most'), async (t) => {
    const w = await boot(t, true)
    if (retried) { await FAILURES['before binding'](w, kind); await w.settle(12) }
    const gate = Promise.withResolvers()
    let held = false
    // The answer is decided when the start ends: core reads the board it has then.
    kind.plan(w, () => { if (held) return again(kind); held = true; return { get wait() { return gate.promise }, ...answer(kind) } })
    if (retried) kind.retry(w, kind.find(w)).catch(() => {})
    else kind.start(w).catch(() => {})
    await until(() => held, 'core is starting it')
    await w.settle(12)
    const id = kind.find(w)
    const before = kind.ensures(w, id)
    await WAYS[way].away(w)
    if (!late) { gate.resolve(); await w.settle(12) }
    await WAYS[way].back(w, true)
    await w.settle(12)
    if (late) { gate.resolve(); await w.settle(12) }
    const more = () => kind.ensures(w, id) - before
    if (retried) assert.equal(more(), 0, 'no try of its own: ' + json(kind.state(w, id)))
    else {
      assert.ok(more() <= 1, String(more()))
      assert.deepEqual([kind.error(w, id), kind.running(w, id)], fails ? [REFUSED, false] : [undefined, true], json(kind.state(w, id)))
    }
    const settled = [more(), kind.error(w, id)]
    await w.rebind(way, true)
    await w.rebind(way, true)
    assert.deepEqual([more(), kind.error(w, id)], settled, 'the bindings after change nothing')
    if (retried && !kind.running(w, id)) {
      kind.plan(w, () => ADMITTED)
      accepted(await kind.retry(w, id), 'an explicit retry still works')
      await w.settle(12)
      assert.equal(kind.running(w, id), true)
    }
  })
}
