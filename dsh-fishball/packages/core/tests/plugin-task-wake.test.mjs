/**
 * One plugin tells one task that something changed: `manager.enqueueWake({taskId, key})`, the call's contract, black box.
 * Expectations come from the approved plan (docs/design/remove-script-watch/PLAN.md section 5) and its requirements C1-C9, C11:
 * - C1 exactly {taskId, key}, key 1-128 of [A-Za-z0-9._:-]; C2 a live traced caller of origin plugin; C3 an exact operator
 *   grant (package, the task's Project now, task), read live, first of all checks and silent about what exists;
 * - C4 then the refusals in order: closed core, no answer from the board, not-found, closing, TASK_CLOSED, held or not
 *   deliverable now; C5 exactly one lane; C6 what is recorded; C7 the reserved key prefix; C8 one record per (package, task,
 *   key) whatever the lane; C9 one unsettled wake per package and task; C11 a failed write is safe to retry.
 * Delivery, withdrawal and restarts are in plugin-task-wake-delivery.test.mjs. Level: integration (./task-wake/world.mjs):
 * the composed main row, real Cordis callers, the real queue, a stand-in board; the quiet window never ends here.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { WAKE_CLASS, WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { rejectedCalls } from './manager/traced-receiver.mjs'
import { R, TW, bootTaskWake, grant, internalKey, json, oldForm, refused, startedProject, withP4, withTaskWake } from './task-wake/world.mjs'

const MAIN_LANE = Object.freeze({ kind: 'main' })
const taskLane = (sessionId) => ({ kind: 'task', sessionId })
const projectLane = (sessionId) => ({ kind: 'project', sessionId })
const SESSION = 'session-fbtest-tw-A'
/** Asserts that (taskId, key) is one pending record, on `target`. */
function onlyOn(w, taskId, key, target, label) {
  const entries = w.entries(taskId, key)
  assert.deepEqual(entries.map((entry) => entry.target), [target], label + ': one record, on its lane')
  return entries[0]
}

// ------------------------------------------------------------------------------------------------- C1

test('C1 BVA/EP a key of 1 and of 128 characters and each allowed character is accepted; the call resolves undefined', TW.options, async (t) => {
  const keys = ['k', 'k'.repeat(128), 'AZaz09._:-', '.', '_', ':', '-']
  await withTaskWake(t, { grants: keys.map((_, i) => grant('t' + i)) }, async (w) => {
    for (const [i, key] of keys.entries()) {
      w.seed('t' + i)
      assert.equal(await w.wake('t' + i, key), undefined, json(key))
      onlyOn(w, 't' + i, key, MAIN_LANE, json(key))
    }
  })
})

test('C1 EP/BVA anything but exactly {taskId, key} is wake-invalid and queues nothing', TW.options, async (t) => {
  const call = Object.freeze({ taskId: 't', key: 'k' })
  const invalid = [
    undefined, null, 't', 7, true, new Map(Object.entries(call)), {}, { taskId: 't' }, { key: 'k' },
    ...['', ' ', '\t\n', 7, null, ['t'], { id: 't' }].map((taskId) => ({ ...call, taskId })),
    ...['', 'k'.repeat(129), 7, null, ['k'], 'a b', 'a/b', 'a\\b', 'a,b', 'a[b', 'k\n', '\nk', 'k\u0000', '\u00e9', '\u90ae', '\ud83d\udce7'].map((key) => ({ ...call, key })),
    ...Object.entries({ summary: 'x', wake: true, source: TW.plugin, payloadRef: {}, projectId: TW.default, target: MAIN_LANE, delivery: { taskId: 't', generation: 1 }, extra: null })
      .map(([field, value]) => ({ ...call, [field]: value })),
    { ...oldForm('k'), ...call }, { ...oldForm('k'), taskId: 't' },
    [call], [call, { ...call, key: 'k2' }], [oldForm('beside'), call],
  ]
  await withTaskWake(t, { grants: [grant('t')] }, async (w) => {
    w.seed('t')
    const manager = await w.managerOf(TW.plugin)
    for (const [i, input] of invalid.entries()) {
      const label = '#' + i + ' ' + json(input)
      await w.unchanged(() => refused(() => manager.enqueueWake(input), R.invalid, label), label)
    }
    await manager.enqueueWake(call)
    onlyOn(w, 't', 'k', MAIN_LANE, 'control: the plain call')
  })
})

// ------------------------------------------------------------------------------------------------- C2

test('C2 DT only a live traced plugin row is a caller: detached, forged, foreign and unloaded ones, and the packages with an origin of their own, are wake-invalid though granted', TW.options, async (t) => {
  const special = ['fishball-taskboard', 'fishball-heartbeat', 'fishball-core-pending-requests']
  await withTaskWake(t, { grants: [TW.plugin, ...special].map((pkg) => grant('t', TW.default, pkg)) }, async (w) => {
    w.seed('t')
    const input = { taskId: 't', key: 'k' }
    const manager = await w.managerOf(TW.plugin)
    const service = manager[Symbol.for('cordis.original')]
    assert.equal(typeof service?.enqueueWake, 'function', 'harness: the untraced service')
    const calls = await rejectedCalls(t, { ctx: w.raw.ctx, load: w.raw.caller }, TW.plugin, 'manager', service, 'enqueueWake', input)
    for (const pkg of ['cordis:builtin', ...special]) {
      const other = await w.managerOf(pkg)
      calls['package ' + pkg] = () => other.enqueueWake(input)
    }
    for (const [label, call] of Object.entries(calls)) await w.unchanged(() => refused(call, R.invalid, label), label)
    await manager.enqueueWake(input)
    onlyOn(w, 't', 'k', MAIN_LANE, 'control: the live plugin row')
  })
})

// ------------------------------------------------------------------------------------------------- C3

test('C3 DT a call needs an entry equal in package, task and the task\'s Project now: every near miss is wake-invalid; without an entry for the task the refusal is the same whether it exists', TW.options, async (t) => {
  const misses = [
    ...[TW.other, TW.plugin.toUpperCase(), TW.plugin + ' ', '*', 'fbtest-*'].map((pkg) => grant('t', TW.default, pkg)),
    ...['T', ' t', 't2', '*'].map((id) => grant(id)),
  ]
  const otherProjects = [TW.P, '*', TW.default.toUpperCase()].map((projectId) => grant('t', projectId))
  await withTaskWake(t, { grants: misses }, async (w) => {
    w.seed('t')
    const known = await w.unchanged(() => refused(() => w.wake('t', 'k'), R.invalid, 'near misses only'), 'near misses only')
    // The entries come first: nothing about the task or the board shows through.
    const states = { unknown: () => w.board.state.tasks.delete('t'), closed: () => w.seed('t', { open: false }), paused: () => w.board.paused.add('t'), 'no board port': () => w.raw.withdrawPort() }
    for (const [label, change] of Object.entries(states)) {
      change()
      const error = await refused(() => w.wake('t', 'k'), R.invalid, label)
      assert.deepEqual([error.name, error.message, { ...error }], [known.name, known.message, { ...known }], label + ': the same refusal as for an open task')
    }
  })
  await withTaskWake(t, { grants: [...misses, ...otherProjects] }, async (w) => {
    for (const row of [{}, { taskSessionId: SESSION }, { closing: true }, { open: false }, { stopped: true }]) {
      w.seed('t', row)
      await w.unchanged(() => refused(() => w.wake('t', 'k'), R.invalid, 'granted in other Projects only, ' + json(row)), json(row))
    }
    w.seed('t')
    await w.setGrants([...misses, ...otherProjects, grant('t')])
    await w.wake('t', 'k')
    onlyOn(w, 't', 'k', MAIN_LANE, 'the exact entry, among the near misses')
    await refused(() => w.wake('t', 'k', 'fbtest-third'), R.invalid, 'a package with no entry')
  })
})

test('C3 ST the task\'s Project and the setting are read at each call: a move to a Project not granted, an added and a removed entry count at once; no setting grants nothing', TW.options, async (t) => {
  await withTaskWake(t, { grants: undefined }, async (w) => {
    w.seed('t', { taskSessionId: SESSION })
    await refused(() => w.wake('t', 'k0'), R.invalid, 'no setting')
    await w.setGrants([grant('t')])
    await w.wake('t', 'k')
    w.patch('t', { projectId: TW.P })
    await refused(() => w.wake('t', 'k'), R.invalid, 'moved to a Project not granted')
    w.patch('t', { projectId: TW.default })
    await w.wake('t', 'k')
    await w.setGrants([grant('t', TW.default, TW.other)])
    await refused(() => w.wake('t', 'k'), R.invalid, 'entry removed')
    onlyOn(w, 't', 'k', taskLane(SESSION), 'the accepted calls')
  })
})

test('C3 EP a malformed stored setting grants nothing and core still starts; a good one saved later counts', TW.options, async (t) => {
  const { projectId, ...noProject } = grant('t')
  const malformed = ['*', 7, true, null, grant('t'), { t: grant('t') }, [null], ['t'], [[TW.plugin, projectId, 't']], [noProject], [grant('t', '')], [{ ...grant('t'), projectId: null }], [{ ...grant('t'), taskId: ['t'] }], [{ ...grant('t'), package: 7 }]]
  await withP4(t, async (api) => {
    for (const [i, grants] of malformed.entries()) {
      await bootTaskWake(api, { grants }, async (w) => {
        const label = json(grants)
        w.seed('t' + i)
        w.seed('t')
        await refused(() => w.wake('t', 'k'), R.invalid, label)
        await w.setGrants([grant('t' + i)])
        await w.wake('t' + i, 'k')
        onlyOn(w, 't' + i, 'k', MAIN_LANE, 'after ' + label)
      })
    }
  })
})

test('C3 DT malformed entries beside good ones grant nothing and take nothing from them, at startup and saved later', TW.options, async (t) => {
  const { projectId: _, ...noProject } = grant('t-bad')
  const bad = [null, 7, 't-bad', [], {}, noProject, { ...grant('t-bad'), projectId: null }, { ...grant('t-bad'), package: 7 }, grant('t-bad', '')]
  await withTaskWake(t, { grants: [...bad, grant('t1'), ...bad] }, async (w) => {
    for (const id of ['t1', 't2', 't-bad']) w.seed(id)
    await w.wake('t1', 'k')
    await refused(() => w.wake('t-bad', 'k'), R.invalid, 'at startup')
    await w.setGrants([grant('t1'), ...bad, grant('t2')])
    await w.wake('t2', 'k')
    await w.wake('t1', 'k')
    await refused(() => w.wake('t-bad', 'k'), R.invalid, 'saved later')
    for (const id of ['t1', 't2']) onlyOn(w, id, 'k', MAIN_LANE, id)
  })
})

// ------------------------------------------------------------------------------------------------- C4

test('C4 DT the task\'s state decides, in order: not-found, closing, TASK_CLOSED, then held; every refusal queues nothing, and once the state ends the same call is taken', TW.options, async (t) => {
  const open = { open: true, closing: false, stopped: false }
  const states = [
    ['closing', { closing: true }, false, R.unavailable], ['closing, already not open', { closing: true, open: false }, false, R.unavailable],
    ['closed', { open: false }, false, R.taskClosed], ['closed and stopped', { open: false, stopped: true }, false, R.taskClosed], ['closed and paused', { open: false }, true, R.taskClosed],
    ['stopped', { stopped: true }, false, R.unavailable], ['paused or its Project being deleted', {}, true, R.unavailable],
  ]
  const homes = [['own Session', { taskSessionId: SESSION }], ['Project', { projectId: TW.P }], ['Default Project', {}]]
  const rows = homes.flatMap(([home, seat], h) => states.map(([state, row, paused, code], s) => ({ label: home + ', ' + state, id: 't' + h + s, seat, row, paused, code })))
  await withTaskWake(t, { grants: [grant('t-none'), ...rows.map(({ id, seat }) => grant(id, seat.projectId))] }, async (w) => {
    for (const paused of [false, true]) {
      if (paused) w.board.paused.add('t-none')
      await w.unchanged(() => refused(() => w.wake('t-none', 'k'), R.notFound, 'unknown, paused ' + paused), 'unknown')
    }
    for (const { label, id, seat, row, paused, code } of rows) {
      const own = seat.taskSessionId === undefined ? {} : { taskSessionId: SESSION + id }
      w.seed(id, { ...seat, ...own, ...row })
      if (paused) w.board.paused.add(id)
      await w.unchanged(() => refused(() => w.wake(id, 'k'), code, label), label)
      w.patch(id, open)
      w.board.paused.delete(id)
      await w.wake(id, 'k')
      assert.equal(w.pending(id, 'k').length, 1, label + ': taken afterwards')
    }
    assert.deepEqual(w.board.waiting, [], 'no started Project is told to wait')
  })
})

test('C4 DT a board that is not there or cannot answer is wake-unavailable: no port, each read missing, throwing or malformed', TW.options, async (t) => {
  const boom = () => { throw new Error('fbtest: board read failed') }
  const broken = {
    taskStanding: [undefined, boom, () => undefined, () => 'open', () => ({}), () => ({ taskSessionId: 7, generation: 1, open: true }), () => ({ taskSessionId: null, generation: 'one', open: true }), () => ({ taskSessionId: null, generation: 1, open: 'yes' })],
    taskProjectId: [undefined, boom, () => 7, () => ''],
    taskHeld: [undefined, boom, () => undefined, () => 'no', () => null],
  }
  await withTaskWake(t, { grants: [grant('t')], noPort: true }, async (w) => {
    w.seed('t')
    await w.unchanged(() => refused(() => w.wake('t', 'k'), R.unavailable, 'no port yet'), 'no port yet')
    const holding = async (port, label) => {
      const withdraw = w.raw.registerPort(port)
      try { await w.unchanged(() => refused(() => w.wake('t', 'k'), R.unavailable, label), label) } finally { withdraw() }
    }
    for (const [method, answers] of Object.entries(broken)) {
      for (const answer of answers) await holding({ ...w.board.port, [method]: answer }, method + ' ' + String(answer))
    }
    const withdraw = w.raw.registerPort(w.board.port)
    await w.wake('t', 'k')
    onlyOn(w, 't', 'k', MAIN_LANE, 'the whole port')
    withdraw()
    await refused(() => w.wake('t', 'k'), R.unavailable, 'port withdrawn')
  })
})

test('C4 ST once core has closed a granted call is wake-closed, whatever the task\'s state', TW.options, async (t) => {
  await withTaskWake(t, { grants: [grant('t'), grant('t-closed'), grant('t-none')] }, async (w) => {
    w.seed('t')
    w.seed('t-closed', { open: false })
    await w.wake('t', 'k')
    await w.raw.ctx.loader.remove(w.raw.mainRow.options.id)
    // The loader does not wait for core's own effects to end, one after another.
    await setImmediate()
    for (const id of ['t', 't-closed', 't-none']) await refused(() => w.wake(id, 'k'), R.closed, id)
  })
})

test('C4 C5 DT a Project whose Session cannot take it: wake-unavailable, nothing for main, and the board is told once of the one that needs a start; a task there with its own Session is reached all the same', TW.options, async (t) => {
  const session = { sessionId: 'session-fishball-project-tw', messageId: 'fb_project_brief_tw' }
  const handoff = (state) => ({ requestId: 'fbtest-tw', state })
  const rows = [
    ['never started, or of an older board', { sessionId: null, status: null, handoff: null }, true],
    ['start failed', { ...session, status: 'start-failed', handoff: handoff('failed') }, true],
    ['starting', { ...session, status: 'starting', handoff: handoff('reserved') }, false],
  ]
  await withTaskWake(t, { grants: rows.flatMap((_, i) => ['t', 't-own'].map((id) => grant(id + i, 'proj_tw_' + i))) }, async (w) => {
    for (const [i, [label, row, told]] of rows.entries()) {
      const projectId = 'proj_tw_' + i
      w.board.state.projects.set(projectId, { projectId, bound: false, ...row })
      w.seed('t-own' + i, { projectId, taskSessionId: SESSION + i })
      await w.wake('t-own' + i, 'k')
      onlyOn(w, 't-own' + i, 'k', taskLane(SESSION + i), label + ', own Session')
      assert.deepEqual(w.board.waiting, [], label + ': nothing waits for a start')
      w.seed('t' + i, { projectId })
      for (const key of ['k', 'k', 'k2']) await w.unchanged(() => refused(() => w.wake('t' + i, key), R.unavailable, label), label)
      assert.deepEqual(w.board.waiting.splice(0), told ? [projectId] : [], label + ': what the board was told')
      const sessionId = startedProject(w.board, projectId)
      await w.wake('t' + i, 'k')
      onlyOn(w, 't' + i, 'k', projectLane(sessionId), label + ', then started')
    }
  })
})

// --------------------------------------------------------------------------------------------- C5, C6

test('C5 C6 DT one record on the one right lane with its stamp: the task\'s own Session first, else its Project\'s, Default\'s being main; origin, class, source, key, reference and summary are core\'s', TW.options, async (t) => {
  const key = 'mail:2026-12-23'
  const rows = [
    { id: 't-own', projectId: TW.default, own: SESSION + 1 }, { id: 't-own-P', projectId: TW.P, own: SESSION + 2, generation: 3 },
    { id: 't-P', projectId: TW.P }, { id: 't-Q', projectId: TW.Q }, { id: 't-default', projectId: TW.default },
  ]
  await withTaskWake(t, { grants: rows.map(({ id, projectId }) => grant(id, projectId)) }, async (w) => {
    for (const { id, projectId, own, generation = 1 } of rows) {
      w.seed(id, { projectId, generation, taskSessionId: own ?? null })
      await w.wake(id, key)
      const target = own !== undefined ? taskLane(own) : projectId === TW.default ? MAIN_LANE : projectLane(w.board.state.projects.get(projectId).sessionId)
      const record = onlyOn(w, id, key, target, id)
      const { summary, origin, source, class: kind, payloadRef, delivery } = record
      assert.deepEqual({ key: record.key, origin, source, kind, payloadRef, delivery }, {
        key: internalKey(id, key), origin: WAKE_ORIGIN.plugin, source: TW.plugin, kind: WAKE_CLASS.ordinary, payloadRef: { taskId: id, projectId, key },
        delivery: own === undefined ? { projectId, taskId: id } : { taskId: id, generation },
      }, id)
      for (const word of [TW.plugin, id]) assert.ok(summary.includes(word), id + ': the summary names ' + word + ': ' + summary)
      for (const word of [/\bnot\b/i, /instruction/i, /approval/i]) assert.match(summary, word, id + ': not an instruction, not an approval')
    }
    assert.equal(w.state().pending.length, rows.length, 'one record per call')
  })
})

// ------------------------------------------------------------------------------------- C7, the old forms

test('C7 BVA the old forms refuse a key of the reserved prefix, all or none; keys beside it and every other old call stay as they were, on main', TW.options, async (t) => {
  await withTaskWake(t, { grants: [grant('t')] }, async (w) => {
    w.seed('t', { taskSessionId: SESSION })
    const manager = await w.managerOf(TW.plugin)
    const notice = (dedupeKey) => ({ pluginId: TW.plugin, dedupeKey, text: 'fbtest notice', wake: true })
    for (const key of [TW.keyPrefix, TW.keyPrefix + 'x', internalKey('t', 'k')]) {
      const calls = { object: () => manager.enqueueWake(oldForm(key)), array: () => manager.enqueueWake([oldForm('beside'), oldForm(key)]), notify: () => manager.notify(notice(key)) }
      for (const [form, call] of Object.entries(calls)) await w.unchanged(() => refused(call, R.invalid, form + ' ' + key), form + ' ' + key)
    }
    const near = ['fishball-task-wake', 'x' + TW.keyPrefix, 'Fishball-task-wake:x', 'k']
    const ref = { payloadRef: { taskId: 't' } }
    assert.equal(await manager.enqueueWake(near.map((key) => oldForm(key, ref))), undefined)
    assert.equal(await manager.enqueueWake(oldForm('single', { wake: false })), undefined)
    await manager.enqueueWake(oldForm('single', { wake: false }))
    await refused(() => manager.enqueueWake(oldForm('single')), R.conflict, 'same key, other content')
    for (const key of ['n1', 'fishball-task-wake']) assert.deepEqual(await manager.notify(notice('notify-' + key)), { status: 'queued' })
    await w.wake('t', 'k')
    const old = w.state().pending.filter(({ key }) => key !== internalKey('t', 'k'))
    assert.deepEqual(old.map(({ key }) => key), [...near, 'single', 'notify-n1', 'notify-fishball-task-wake'])
    for (const record of old) assert.deepEqual([record.target, record.delivery], [MAIN_LANE, undefined], record.key + ': main, unstamped')
    onlyOn(w, 't', 'k', taskLane(SESSION), 'beside the old key of the same text')
  })
})

// ----------------------------------------------------------------------------------------- C8, C9, C11

test('C8 ST a pending wake is recorded once: repeated, raced, and repeated after the task got its own Session; in another granted Project the same key is wake-conflict', TW.options, async (t) => {
  const ids = ['t-again', 't-race', 't-moves', 't-session', 't-session-race']
  await withTaskWake(t, { grants: ids.flatMap((id) => [grant(id), grant(id, TW.P)]) }, async (w) => {
    for (const id of ids) w.seed(id)
    await w.wake('t-again', 'k')
    await w.unchanged(() => w.wake('t-again', 'k'), 'repeated')

    await Promise.all(Array.from({ length: 5 }, () => w.wake('t-race', 'k')))
    onlyOn(w, 't-race', 'k', MAIN_LANE, 'raced')

    await w.wake('t-session', 'k')
    w.patch('t-session', { taskSessionId: SESSION })
    await w.wake('t-session', 'k')
    assert.equal(w.pending('t-session', 'k').length, 1, 'the task got its own Session: still one waiting record')

    const first = w.wake('t-session-race', 'k')
    w.patch('t-session-race', { taskSessionId: SESSION + 2 })
    await Promise.all([first, w.wake('t-session-race', 'k')])
    assert.equal(w.pending('t-session-race', 'k').length, 1, 'raced across the two lanes: one waiting record')

    await w.wake('t-moves', 'k')
    w.patch('t-moves', { projectId: TW.P })
    await refused(() => w.wake('t-moves', 'k'), R.conflict, 'moved to another granted Project')
    assert.equal(w.entries('t-moves', 'k').length, 1, 'the conflict adds nothing')
  })
})

test('C8 DT what stays apart: another package, another task, an old key of the same text, and a board fact with one key on two lanes', TW.options, async (t) => {
  await withTaskWake(t, { grants: [grant('t1'), grant('t2', TW.P), grant('t1', TW.default, TW.other)] }, async (w) => {
    w.seed('t1')
    w.seed('t2', { projectId: TW.P })
    await w.wake('t1', 'k')
    await w.wake('t2', 'k')
    await w.wake('t1', 'k', TW.other)
    await (await w.managerOf(TW.plugin)).enqueueWake(oldForm('k'))
    const { boardQueue } = w.raw.instance
    const fact = oldForm('fact', { source: 'fishball-taskboard' })
    await boardQueue.enqueueForProject(TW.default, fact, 't1')
    await boardQueue.enqueueForProject(TW.P, fact, 't2')
    assert.deepEqual(w.state().pending.map(({ source, key, target }) => [source, key, target.kind]), [
      [TW.plugin, internalKey('t1', 'k'), 'main'], [TW.plugin, internalKey('t2', 'k'), 'project'], [TW.other, internalKey('t1', 'k'), 'main'],
      [TW.plugin, 'k', 'main'], ['fishball-taskboard', 'fact', 'main'], ['fishball-taskboard', 'fact', 'project'],
    ])
  })
})

test('C9 ST one unsettled wake per package and task: another key waits (also of two raced ones), the same key still resolves, other packages, tasks and old-form notices are not counted', TW.options, async (t) => {
  await withTaskWake(t, { grants: [grant('t1'), grant('t2'), grant('t-race'), grant('t1', TW.default, TW.other)] }, async (w) => {
    for (const id of ['t1', 't2', 't-race']) w.seed(id)
    await (await w.managerOf(TW.plugin)).enqueueWake([oldForm('o1'), oldForm('o2')])
    await w.wake('t1', 'k1')
    await w.unchanged(() => refused(() => w.wake('t1', 'k2'), R.unavailable, 'a second key'), 'a second key')
    await w.unchanged(() => w.wake('t1', 'k1'), 'the first key again')
    await w.wake('t1', 'k2', TW.other)
    await w.wake('t2', 'k2')
    const raced = await Promise.allSettled(['r1', 'r2'].map((key) => w.wake('t-race', key)))
    assert.deepEqual(raced.map(({ status, reason }) => reason?.code ?? status).sort(), ['fulfilled', R.unavailable], 'one of two raced keys')
    assert.equal(w.pending('t-race', 'r1').length + w.pending('t-race', 'r2').length, 1)
  })
})

test('C11 ST a write that fails is wake-unavailable and leaves nothing; the same call again is taken once', TW.options, async (t) => {
  await withTaskWake(t, { grants: [grant('t')] }, async (w) => {
    w.seed('t')
    const failing = t.mock.method(w.queueGlobal, 'set', async () => { throw new Error('fbtest: queue write refused') })
    try { await w.unchanged(() => refused(() => w.wake('t', 'k'), R.unavailable, 'write refused'), 'write refused') } finally { failing.mock.restore() }
    await w.wake('t', 'k')
    await w.wake('t', 'k')
    onlyOn(w, 't', 'k', MAIN_LANE, 'the retry')
  })
})
