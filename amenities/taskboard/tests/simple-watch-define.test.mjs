/**
 * Simple watches (docs/design/simple-watch): setting and changing one, written from the requirement alone. A watch is a prompt and an
 * interval on one task: a watching task is only its watch, a work task that has its task session may carry one for that session.
 * World: ./simple-watch/world.mjs (the real board row, its tools and routes; the clock is the test's).
 * Techniques: BVA (minutes, code points, version), EP (value types, fields, card kinds), decision table (tool x owner route).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { CODE, HOUR, MINUTE, OLD, P, PROMPT, ROUTE, S, START, STATE, T1, TOOL, accepted, board, json, oldCards, refused, watchWorld } from './simple-watch/world.mjs'

const ASTRAL = '\u{1F4A1}'
const item = (watch, more = {}) => ({ tasks: [{ kind: 'watching', watch, ...more }] })
const add = (w, watch, more, manager = P.own) => w.manage(manager, TOOL.add, item(watch, more))
const update = (w, id, args, manager = P.own) => w.manage(manager, TOOL.update, { id, ...args })
/** The owner's page and the manager's tool, each creating a watch in OWN or editing one. */
const WAYS = Object.freeze({
  tool: { create: (w, watch) => add(w, watch), edit: (w, id, watch, expectedVersion) => update(w, id, { watch, ...(expectedVersion === undefined ? {} : { expectedVersion }) }), minutesField: 'tasks[0].watch.everyMinutes' },
  owner: { create: (w, watch) => w.ownerPost(ROUTE.save, { project: P.own, ...watch }), edit: (w, id, watch, expectedVersion = w.task(id).version) => w.ownerPost(ROUTE.save, { taskId: id, ...watch, expectedVersion }) },
})
const only = (out) => { assert.equal(out.created.length, 1, json(out)); return out.created[0] }
/** `call` is refused with `code` and leaves the stored board and every lane as they were. */
async function nothing(w, call, code, label, field) {
  const before = w.frozen()
  const out = refused(await call(), code, field, label)
  assert.equal(w.frozen(), before, label + ': wrote something')
  return out
}

test('SW-DEF-01 a new watching task: only prompt given; every 60 minutes, for its own session, status watching, a full interval ahead, and no session starts', async (t) => {
  const w = await watchWorld(t)
  const made = only(accepted(await add(w, { prompt: PROMPT })))
  const task = w.task(made.id)
  assert.deepEqual([task.kind, task.status, task.title, task.project_id, task.taskSessionId], ['watching', S.watching, PROMPT, P.own, null])
  const { id: armId, ...stored } = task.watch
  assert.match(armId, /^wa_/)
  assert.deepEqual(stored, { prompt: PROMPT, everyMinutes: 60, target: 'task', state: STATE.armed, dueAt: START + HOUR })
  assert.equal(Object.hasOwn(made, 'handoff'), false, 'no handoff in the answer')
  assert.deepEqual(made.watch, { model: 'prompt', id: armId, prompt: PROMPT, everyMinutes: 60, target: 'task', state: STATE.armed, turnsPerDay: 24, nextCheckAt: START + HOUR, lastCheck: null })
  assert.deepEqual(await w.view(made.id), made.watch, 'the page shows the same')
  assert.deepEqual([w.starts(made.id).length, w.checks(made.id).length, w.taskCalls.reserve.length], [0, 0, 0])
})

const HUGE = 5_000_000_000
for (const [way, { create, edit }] of Object.entries(WAYS)) {
  for (const [everyMinutes, turns] of [[1, 1440], [7, 206], [1439, 2], [1440, 1], [1441, undefined], [525_600, undefined], [HUGE, undefined]]) {
    test('SW-DEF-02 ' + way + ': every ' + everyMinutes + ' minutes is taken as it is, on creating and on editing, with a full interval', async (t) => {
      const w = await watchWorld(t)
      const { id, watch } = only(accepted(await create(w, { prompt: PROMPT, everyMinutes })))
      assert.deepEqual([w.watch(id).everyMinutes, w.watch(id).dueAt], [everyMinutes, START + everyMinutes * MINUTE])
      if (turns !== undefined) assert.equal(watch.turnsPerDay, turns)
      else assert.ok(watch.turnsPerDay >= 0 && watch.turnsPerDay <= 1, 'at most one a day: ' + watch.turnsPerDay)
      const other = await w.addWatch(P.own)
      accepted(await edit(w, other.id, { prompt: PROMPT, everyMinutes }))
      assert.deepEqual([w.watch(other.id).everyMinutes, w.watch(other.id).dueAt], [everyMinutes, START + everyMinutes * MINUTE])
    })
  }
  test('SW-DEF-03 ' + way + ': 0, negative, fractional, unrepresentable and non-numeric intervals are refused on creating and on editing; nothing is written', async (t) => {
    const w = await watchWorld(t)
    const { id } = await w.addWatch(P.own, { everyMinutes: 30 })
    for (const everyMinutes of [0, -1, -60, 1.5, 0.5, '60', '', null, true, [60], {}, 1e13, Number.MAX_SAFE_INTEGER, 2 ** 53, 1e300]) {
      await nothing(w, () => create(w, { prompt: PROMPT, everyMinutes }), CODE.invalid, 'create ' + json(everyMinutes))
      await nothing(w, () => edit(w, id, { prompt: PROMPT, everyMinutes }), CODE.invalid, 'edit ' + json(everyMinutes))
    }
  })
  test('SW-DEF-04 ' + way + ': the prompt is trimmed and 1 to 4000 characters long, counted in code points', async (t) => {
    const w = await watchWorld(t)
    for (const [given, kept] of [['x', 'x'], [ASTRAL, ASTRAL], ['a'.repeat(4000), 'a'.repeat(4000)], [ASTRAL.repeat(4000), ASTRAL.repeat(4000)], ['  \n look\n twice \t', 'look\n twice'], [' '.repeat(5) + 'a'.repeat(4000) + '\n', 'a'.repeat(4000)]]) {
      const { id } = only(accepted(await create(w, { prompt: given, everyMinutes: 60 }), given.length + ' units'))
      assert.equal(w.watch(id).prompt, kept)
      accepted(await edit(w, id, { prompt: 'other', everyMinutes: 60 }))
      accepted(await edit(w, id, { prompt: given, everyMinutes: 60 }))
      assert.equal(w.watch(id).prompt, kept)
    }
  })
  test('SW-DEF-05 ' + way + ': an empty, blank, too long or non-text prompt is refused, on creating and on editing', async (t) => {
    const w = await watchWorld(t)
    const { id } = await w.addWatch(P.own)
    for (const prompt of ['', ' ', '\n\t ', 'a'.repeat(4001), ASTRAL.repeat(4001), null, 7, ['look'], { text: 'look' }]) {
      const label = typeof prompt === 'string' ? prompt.length + ' units' : json(prompt)
      await nothing(w, () => create(w, { prompt, everyMinutes: 60 }), CODE.invalid, 'create ' + label)
      await nothing(w, () => edit(w, id, { prompt, everyMinutes: 60 }), CODE.invalid, 'edit ' + label)
    }
    await nothing(w, () => create(w, { everyMinutes: 60 }), CODE.invalid, 'no prompt at all')
  })
  test('SW-DEF-06 ' + way + ': an edit gives a new arm, a full interval from now, and the next version; an edit against an old version is refused as stale', async (t) => {
    const w = await watchWorld(t)
    const { id } = await w.addWatch(P.own, { everyMinutes: 60 })
    const { id: arm } = w.watch(id)
    const { version } = w.task(id)
    await w.pass(59 * MINUTE)
    accepted(await edit(w, id, { prompt: 'other words', everyMinutes: 60 }, version))
    assert.deepEqual([w.watch(id).prompt, w.watch(id).state, w.watch(id).dueAt, w.task(id).version], ['other words', STATE.armed, START + 59 * MINUTE + HOUR, version + 1])
    assert.notEqual(w.watch(id).id, arm)
    for (const old of [version, version + 2, 0]) await nothing(w, () => edit(w, id, { prompt: 'late', everyMinutes: 5 }, old), CODE.stale, 'version ' + old)
    await w.pass(MINUTE)
    assert.equal(w.starts(id).length, 0, 'the old countdown no longer ends')
  })
}

test('SW-DEF-07 tool and page store and show the same watch', async (t) => {
  const w = await watchWorld(t)
  const ids = []
  for (const { create } of Object.values(WAYS)) ids.push(only(accepted(await create(w, { prompt: ' look \n again', everyMinutes: 90 }))).id)
  const plain = ({ id: _id, version: _version, watch: { id: _arm, ...watch }, ...task }) => ({ ...task, watch })
  const [byTool, byOwner] = ids.map((id) => plain(w.task(id)))
  assert.deepEqual(byOwner, byTool)
  const views = await Promise.all(ids.map(async (id) => { const { id: _arm, ...view } = await w.view(id); return view }))
  assert.deepEqual(views[1], views[0])
})

test('SW-DEF-08 the title: the prompt\'s first line with words, clipped to 200 code points; a given title wins, within its own bound', async (t) => {
  const w = await watchWorld(t)
  const titleOf = async (prompt, title) => w.task(only(accepted(await add(w, { prompt }, title === undefined ? {} : { title }))).id).title
  assert.equal(await titleOf('\n   \n  the shop  \nsecond line'), 'the shop')
  assert.equal(await titleOf('a'.repeat(200) + '\nmore'), 'a'.repeat(200))
  assert.equal(await titleOf(ASTRAL.repeat(200)), ASTRAL.repeat(200))
  for (const mark of ['a', ASTRAL]) {
    const clipped = [...await titleOf(mark.repeat(201))]
    assert.ok(clipped.length <= 200 && clipped.length >= 199, clipped.length + ' characters')
    assert.deepEqual([...new Set(clipped.slice(0, 199))], [mark], 'no character is cut in half')
  }
  assert.equal(await titleOf(PROMPT, 'fbtest my title'), 'fbtest my title')
  assert.equal(await titleOf(PROMPT, 'b'.repeat(200)), 'b'.repeat(200))
  for (const title of ['b'.repeat(201), ' ', 5]) await nothing(w, () => add(w, { prompt: PROMPT }, { title }), CODE.invalid, 'title ' + json(title).slice(0, 20))
  const { id } = await w.addWatch(P.own)
  accepted(await update(w, id, { watch: { prompt: 'quite another thing' } }))
  assert.equal(w.task(id).title, PROMPT, 'a later prompt does not rename the task')
})

for (const [field, value] of Object.entries({ goal: 'fbtest', criteria: 'fbtest', background: 'fbtest', note: 'fbtest', block: { reason: 'fbtest', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } }, procedure: { name: 'fbtest', stages: [{ steps: [{ name: 'A' }] }] } })) {
  test('SW-DEF-09 a watching item with ' + field + ' is refused by that name', async (t) => {
    const w = await watchWorld(t)
    const out = await nothing(w, () => add(w, { prompt: PROMPT }, { [field]: value }), CODE.invalid, field)
    assert.ok(String(out.field).endsWith(field), json(out))
  })
}

test('SW-DEF-10 status watching may be named; another status, an unknown target, a stray watch field, no watch, or a watch on a work item are refused', async (t) => {
  const w = await watchWorld(t)
  accepted(await add(w, { prompt: PROMPT }, { status: S.watching }))
  for (const status of [S.inProgress, S.blocked, S.done, S.dropped]) {
    const before = w.frozen()
    assert.equal((await add(w, { prompt: PROMPT }, { status })).ok, false, status)
    assert.equal(w.frozen(), before)
  }
  for (const target of ['main', '', null, P.own]) await nothing(w, () => add(w, { prompt: PROMPT, target }), CODE.invalid, 'target ' + json(target))
  for (const stray of ['dueAt', 'state', 'id', 'hookId', 'schedule', 'delayMs']) assert.ok(String((await nothing(w, () => add(w, { prompt: PROMPT, [stray]: 1 }), CODE.invalid, stray)).field).endsWith(stray))
  await nothing(w, () => w.manage(P.own, TOOL.add, { tasks: [{ kind: 'watching', title: 'fbtest' }] }), CODE.invalid, 'no watch')
  await nothing(w, () => w.manage(P.own, TOOL.add, { tasks: [{ title: 'fbtest', goal: 'g', criteria: 'c', background: 'b', status: S.inProgress, watch: { prompt: PROMPT } }] }), CODE.invalid, 'work item')
  await nothing(w, () => w.manage(P.own, TOOL.add, { tasks: [{ kind: 'watching', watch: { prompt: PROMPT } }, { kind: 'watching', watch: { prompt: ' ' } }] }), CODE.invalid, 'one bad item refuses all')
})

test('SW-DEF-11 a batch of a work item and watching items of the caller\'s own Project: the work gets its session now, each watch its view and none', async (t) => {
  const w = await watchWorld(t)
  const out = accepted(await w.manage(P.own, TOOL.add, { tasks: [
    { kind: 'watching', watch: { prompt: 'first' } }, { title: 'fbtest work', goal: 'g', criteria: 'c', background: 'b', status: S.inProgress }, { kind: 'watching', watch: { prompt: 'third', target: 'project', everyMinutes: 2 } },
  ] }))
  const [first, work, third] = out.created
  assert.deepEqual([first.title, work.title, third.title], ['first', 'fbtest work', 'third'])
  assert.equal(work.handoff?.ok, true, json(work))
  assert.equal(w.sessionOf(work.id), work.handoff.taskSessionId, 'the work item got its own session, not a neighbour\'s')
  assert.deepEqual([work.watch, first.handoff, third.handoff], [undefined, undefined, undefined])
  assert.deepEqual([first.watch.turnsPerDay, third.watch.turnsPerDay, third.watch.target], [24, 720, 'project'])
  assert.deepEqual([w.starts(first.id).length, w.starts(work.id).length, w.starts(third.id).length], [0, 1, 0])
})

test('SW-DEF-12 the same taskboard_add call replayed creates no second watch and answers the same card', async (t) => {
  const w = await watchWorld(t)
  const call = () => w.manage(P.own, TOOL.add, item({ prompt: PROMPT }), { callId: 'call-fbtest-watch-replay' })
  const first = only(accepted(await call()))
  await w.pass(MINUTE)
  const again = only(accepted(await call()))
  assert.equal(again.id, first.id)
  assert.deepEqual(again.watch, first.watch)
  assert.equal(w.doc().tasks.filter(({ watch }) => watch?.prompt === PROMPT).length, 1)
})

test('SW-DEF-13 a partial change keeps what it leaves out', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: 30, target: 'project' })
  for (const [change, expected] of [
    [{ prompt: 'two' }, ['two', 30, 'project']], [{ everyMinutes: 5 }, ['two', 5, 'project']], [{ target: 'task' }, ['two', 5, 'task']], [{ target: 'project', prompt: 'three' }, ['three', 5, 'project']],
  ]) {
    const { id: arm } = w.watch(id)
    await w.pass(MINUTE)
    accepted(await update(w, id, { watch: change }), json(change))
    const { prompt, everyMinutes, target, dueAt, id: next } = w.watch(id)
    assert.deepEqual([prompt, everyMinutes, target], expected)
    assert.equal(dueAt, Date.now() + everyMinutes * MINUTE, 'a full interval')
    assert.notEqual(next, arm, 'a new arm')
  }
  accepted(await w.ownerPost(ROUTE.save, { taskId: id, prompt: 'by the owner', everyMinutes: 9, expectedVersion: w.task(id).version }))
  assert.deepEqual([w.watch(id).prompt, w.watch(id).everyMinutes, w.watch(id).target], ['by the owner', 9, 'project'], 'the owner\'s edit keeps whom it wakes')
})

test('SW-DEF-14 a paused watch that is changed stays paused, with a new arm and no countdown; resumed it runs with what it was changed to', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: 1 })
  accepted(await w.manage(P.own, TOOL.watch, { id, action: 'pause' }))
  const paused = w.watch(id)
  accepted(await update(w, id, { watch: { prompt: 'changed' } }))
  assert.deepEqual([w.watch(id).state, w.watch(id).prompt, w.watch(id).dueAt], [STATE.paused, 'changed', undefined])
  assert.notEqual(w.watch(id).id, paused.id)
  const view = await w.view(id)
  assert.deepEqual([view.state, view.nextCheckAt, view.hold], [STATE.paused, undefined, undefined])
  await w.pass(HOUR)
  assert.equal(w.starts(id).length, 0)
  accepted(await w.manage(P.own, TOOL.watch, { id, action: 'resume' }))
  assert.deepEqual([w.watch(id).state, w.watch(id).dueAt], [STATE.armed, START + HOUR + MINUTE])
})

test('SW-DEF-15 a work task with its own session: a watch is added, changed and ended; its brief, status and session stay', async (t) => {
  const w = await watchWorld(t)
  const { watch: _none, version, updatedAt: _at, ...before } = w.task(T1.own)
  accepted(await update(w, T1.own, { watch: { prompt: PROMPT, everyMinutes: 10 } }))
  const { watch, version: next, updatedAt: _next, ...after } = w.task(T1.own)
  assert.deepEqual([after, next], [before, version + 1])
  assert.deepEqual([watch.state, watch.target, watch.dueAt], [STATE.armed, 'task', START + 10 * MINUTE])
  assert.equal((await w.view(T1.own)).model, 'prompt')
  accepted(await update(w, T1.own, { watch: { everyMinutes: 20 } }))
  assert.deepEqual([w.watch(T1.own).prompt, w.watch(T1.own).everyMinutes], [PROMPT, 20])
  accepted(await update(w, T1.own, { watch: null }))
  assert.equal(w.watch(T1.own), undefined)
  assert.equal(await w.view(T1.own), undefined)
  await w.pass(HOUR)
  assert.deepEqual(w.checks(T1.own), [])
})

test('SW-DEF-16 a work task\'s watch wakes its own session only, and needs that session: target project is refused, and so is a work task without a session or a closed task', async (t) => {
  const w = await watchWorld(t)
  await nothing(w, () => update(w, T1.own, { watch: { prompt: PROMPT, target: 'project' } }), CODE.invalid, 'target project')
  await nothing(w, () => update(w, T1.own2, { watch: { prompt: PROMPT } }), CODE.noSession, 'no session')
  await nothing(w, () => w.ownerPost(ROUTE.save, { taskId: T1.own2, prompt: PROMPT, everyMinutes: 60, expectedVersion: w.task(T1.own2).version }), CODE.noSession, 'no session, owner')
  await nothing(w, () => update(w, T1.done, { watch: { prompt: PROMPT } }), CODE.closed, 'closed')
  accepted(await update(w, T1.own, { watch: { prompt: PROMPT } }))
  await nothing(w, () => update(w, T1.own, { watch: { target: 'project' } }), CODE.invalid, 'changed to project')
})

test('SW-DEF-17 a watching task cannot lose its watch, and a dropped one takes no change of it', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own)
  await nothing(w, () => update(w, id, { watch: null }), CODE.invalid, 'null')
  for (const watch of ['look', 5, [], { hookId: 'wh_1' }]) await nothing(w, () => update(w, id, { watch }), CODE.invalid, json(watch))
  accepted(await update(w, id, { status: S.dropped }))
  await nothing(w, () => update(w, id, { watch: { prompt: 'late' } }), CODE.closed, 'dropped')
})

for (const [name, id] of Object.entries(OLD)) {
  test('SW-DEF-18 an old watching card (' + name + ') takes no prompt watch, from the tool or the page, and is not rewritten', async (t) => {
    const w = await watchWorld(t, { doc: board({ tasks: oldCards() }) })
    const before = json(w.task(id))
    refused(await update(w, id, { watch: { prompt: PROMPT, everyMinutes: 60 } }), CODE.conflict)
    refused(await w.ownerPost(ROUTE.save, { taskId: id, prompt: PROMPT, everyMinutes: 60, expectedVersion: 3 }), CODE.conflict)
    for (const action of ['pause', 'resume']) {
      refused(await w.manage(P.own, TOOL.watch, { id, action }), CODE.conflict)
      refused(await w.ownerPost(ROUTE[action], { taskId: id, expectedVersion: 3 }), CODE.conflict)
    }
    assert.equal(json(w.task(id)), before)
  })
}

test('SW-DEF-19 taskSessions off: a watch for its own session is refused task-sessions-disabled, from the tool and the page; one for the Project is taken', async (t) => {
  const w = await watchWorld(t, { taskSessions: false })
  for (const manager of [P.own, P.default]) {
    await nothing(w, () => add(w, { prompt: PROMPT }, {}, manager), CODE.sessionsOff, 'default target')
    await nothing(w, () => add(w, { prompt: PROMPT, target: 'task' }, {}, manager), CODE.sessionsOff, 'task')
    const { id, watch } = only(accepted(await add(w, { prompt: PROMPT, target: 'project', everyMinutes: 1 }, {}, manager)))
    assert.equal(watch.target, 'project')
    await w.pass(MINUTE)
    assert.deepEqual([w.checks(id).length, w.starts(id).length], [1, 0])
  }
  await nothing(w, () => w.ownerPost(ROUTE.save, { project: P.own, prompt: PROMPT, everyMinutes: 60 }), CODE.sessionsOff, 'the page')
  await nothing(w, () => w.manage(P.own, TOOL.add, { tasks: [{ kind: 'watching', watch: { prompt: PROMPT, target: 'project' } }, { kind: 'watching', watch: { prompt: PROMPT } }] }), CODE.sessionsOff, 'one of two')
  accepted(await update(w, T1.own, { watch: { prompt: PROMPT } }), 'a work task that has its session')
})

test('SW-DEF-21 taskSessions off: a watch that wakes the Project cannot be changed to wake a session of the task\'s own that does not exist', async (t) => {
  const w = await watchWorld(t, { taskSessions: false })
  const { id } = await w.addWatch(P.own, { target: 'project' })
  await nothing(w, () => update(w, id, { watch: { target: 'task' } }), CODE.sessionsOff, 'change')
})

test('SW-DEF-20 the owner\'s routes take their own fields only, and a taskId or a Project that is there', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own)
  const { version: expectedVersion } = w.task(id)
  for (const stray of ['target', 'title', 'status', 'watch', 'note']) await nothing(w, () => w.ownerPost(ROUTE.save, { project: P.own, prompt: PROMPT, everyMinutes: 60, [stray]: 'task' }), CODE.invalid, stray, stray)
  await nothing(w, () => w.ownerPost(ROUTE.save, { taskId: 't_nowhere', prompt: PROMPT, everyMinutes: 60, expectedVersion }), CODE.notFound, 'no such task')
  assert.equal((await w.ownerPost(ROUTE.save, { project: 'p_nowhere', prompt: PROMPT, everyMinutes: 60 })).ok, false)
  for (const action of ['pause', 'resume']) {
    await nothing(w, () => w.ownerPost(ROUTE[action], { taskId: id, expectedVersion, text: 'x' }), CODE.invalid, action, 'text')
    await nothing(w, () => w.ownerPost(ROUTE[action], { taskId: id, expectedVersion: expectedVersion + 1 }), CODE.stale, action + ' stale')
  }
  const inDefault = only(accepted(await w.ownerPost(ROUTE.save, { project: P.default, prompt: PROMPT, everyMinutes: 60 })))
  assert.equal(w.task(inDefault.id).project_id, P.default)
})
