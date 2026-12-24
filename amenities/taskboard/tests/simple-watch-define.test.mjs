/**
 * Watches (docs/design/simple-watch): setting and changing one, from the requirement alone. A watch is a prompt and an interval on one
 * task: a watching task is only its watch and never has a session, a work task may carry one with or without a session.
 * World: ./simple-watch/world.mjs. Techniques: BVA (minutes, code points, version), EP (value types, fields, card kinds), DT (tool x page).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { CODE, HOUR, MINUTE, OLD, P, PROMPT, ROUTE, S, START, STATE, T1, TOOL, accepted, board, json, nothing, oldCards, refused, watchWorld } from './simple-watch/world.mjs'

const ASTRAL = '\u{1F4A1}'
const WORK = Object.freeze({ title: 'fbtest work', goal: 'g', criteria: 'c', background: 'b', status: S.inProgress })
const add = (w, watch, more, manager = P.own) => w.manage(manager, TOOL.add, { tasks: [{ kind: 'watching', watch, ...more }] })
const only = (out, label) => { accepted(out, label); assert.equal(out.created.length, 1, json(out)); return out.created[0] }
/** The manager's tool and the owner's page, each creating a watch in OWN or changing one. */
const WAYS = Object.freeze({
  tool: { create: (w, watch) => add(w, watch), edit: (w, id, watch, expectedVersion) => w.change(id, { watch, ...(expectedVersion === undefined ? {} : { expectedVersion }) }) },
  page: { create: (w, watch) => w.ownerPost(ROUTE.save, { project: P.own, ...watch }), edit: (w, id, watch, expectedVersion = w.task(id).version) => w.ownerPost(ROUTE.save, { taskId: id, ...watch, expectedVersion }) },
})

test('SW-DEF-01 a new watching task: only a prompt given, it checks every 60 minutes from a full interval on, has no session, and tool and page make and show the same', async (t) => {
  const w = await watchWorld(t)
  const seen = []
  for (const [way, { create }] of Object.entries(WAYS)) {
    const made = only(await create(w, way === 'tool' ? { prompt: PROMPT } : { prompt: PROMPT, everyMinutes: 60 }), way)
    const { id: _id, watch: { id: armId, ...stored }, ...task } = w.task(made.id)
    assert.match(armId, /^wa_/)
    assert.deepEqual([task.kind, task.status, task.title, task.project_id, task.taskSessionId], ['watching', S.watching, PROMPT, P.own, null])
    assert.deepEqual(stored, { prompt: PROMPT, everyMinutes: 60, state: STATE.armed, dueAt: START + HOUR })
    assert.deepEqual(made.watch, { model: 'prompt', id: armId, prompt: PROMPT, everyMinutes: 60, state: STATE.armed, turnsPerDay: 24, nextCheckAt: START + HOUR, lastCheck: null, found: null })
    assert.deepEqual([await w.view(made.id), Object.hasOwn(made, 'handoff')], [made.watch, false])
    seen.push(task)
  }
  assert.deepEqual(seen[1], seen[0])
  assert.deepEqual([w.taskCalls.reserve.length, w.taskCalls.ensure.length, w.runs.length], [0, 0, 0])
})

for (const [way, { create, edit }] of Object.entries(WAYS)) {
  test('SW-DEF-02 ' + way + ': any whole number of minutes from 1 and a prompt of 1 to 4000 characters are taken, on creating and on editing', async (t) => {
    const w = await watchWorld(t)
    const other = (await w.addWatch(P.own)).id
    for (const [everyMinutes, turns] of [[1, 1440], [7, 206], [1439, 2], [1440, 1], [1441, 1], [2880, 0.5], [5_000_000_000, 0]]) {
      const { id, watch } = only(await create(w, { prompt: PROMPT, everyMinutes }))
      accepted(await edit(w, other, { prompt: PROMPT, everyMinutes }))
      for (const one of [id, other]) assert.deepEqual([w.watch(one).everyMinutes, w.watch(one).dueAt], [everyMinutes, START + everyMinutes * MINUTE])
      assert.equal(watch.turnsPerDay, turns, String(everyMinutes))
    }
    for (const [given, kept] of [['x', 'x'], [ASTRAL.repeat(4000), ASTRAL.repeat(4000)], ['  \n look\n twice \t', 'look\n twice'], ['     ' + 'a'.repeat(4000) + '\n', 'a'.repeat(4000)]]) {
      const { id } = only(await create(w, { prompt: given, everyMinutes: 60 }))
      accepted(await edit(w, other, { prompt: given, everyMinutes: 60 }))
      assert.deepEqual([w.watch(id).prompt, w.watch(other).prompt], [kept, kept])
    }
  })
  test('SW-DEF-03 ' + way + ': any other interval or prompt, and a field a watch does not have, are refused by name and write nothing', async (t) => {
    const w = await watchWorld(t)
    const { id } = await w.addWatch(P.own, { everyMinutes: 30 })
    const each = async (value, field, label) => {
      await nothing(w, () => create(w, { prompt: PROMPT, everyMinutes: 60, ...value }), CODE.invalid, 'create: ' + label, field)
      await nothing(w, () => edit(w, id, { prompt: PROMPT, everyMinutes: 60, ...value }), CODE.invalid, 'edit: ' + label, field)
    }
    for (const everyMinutes of [0, -1, 1.5, '60', null, true, [60], 1e13, Number.MAX_SAFE_INTEGER, 1e300]) await each({ everyMinutes }, 'everyMinutes', json(everyMinutes))
    for (const prompt of ['', ' \n\t', 'a'.repeat(4001), ASTRAL.repeat(4001), null, 7, ['look']]) await each({ prompt }, 'prompt', json(prompt).slice(0, 20))
    for (const stray of ['target', 'state', 'own', 'note', 'found', 'dueAt', 'hookId']) await each({ [stray]: 'task' }, stray, stray)
  })
  test('SW-DEF-04 ' + way + ': a change gives a new arm, a full interval from now and the next version; one against another version is stale', async (t) => {
    const w = await watchWorld(t)
    const { id } = await w.addWatch(P.own)
    const [{ id: arm }, { version }] = [w.watch(id), w.task(id)]
    await w.pass(59 * MINUTE)
    accepted(await edit(w, id, { prompt: 'other words', everyMinutes: 60 }, version))
    assert.deepEqual([w.watch(id).prompt, w.watch(id).state, w.watch(id).dueAt, w.task(id).version, w.task(id).title], ['other words', STATE.armed, START + 59 * MINUTE + HOUR, version + 1, PROMPT])
    assert.notEqual(w.watch(id).id, arm)
    for (const old of [version, version + 2, 0]) await nothing(w, () => edit(w, id, { prompt: 'late', everyMinutes: 5 }, old), CODE.stale, 'version ' + old)
  })
}

test('SW-DEF-05 the title: the prompt\'s first line with words, clipped to 200 code points; a given one wins, within its own bound', async (t) => {
  const w = await watchWorld(t)
  const titleOf = async (prompt, title) => w.task(only(await add(w, { prompt }, title === undefined ? {} : { title })).id).title
  assert.equal(await titleOf('\n   \n  the shop  \nsecond line'), 'the shop')
  assert.equal(await titleOf(ASTRAL.repeat(200)), ASTRAL.repeat(200))
  assert.equal(await titleOf(ASTRAL.repeat(201)), ASTRAL.repeat(199) + '…')
  assert.equal(await titleOf(PROMPT, 'b'.repeat(200)), 'b'.repeat(200))
  for (const title of ['b'.repeat(201), ' ', 5]) await nothing(w, () => add(w, { prompt: PROMPT }, { title }), CODE.invalid, 'title', 'title')
})

test('SW-DEF-06 a watching item is its watch: a brief, note, block or procedure is refused by name, as are another status, no watch and a watch on a work item; one bad item refuses the batch', async (t) => {
  const w = await watchWorld(t)
  const BLOCK = { reason: 'fbtest', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } }
  for (const [field, value] of Object.entries({ goal: 'x', criteria: 'x', background: 'x', note: 'x', block: BLOCK, procedure: { name: 'x', stages: [{ steps: [{ name: 'A' }] }] } })) await nothing(w, () => add(w, { prompt: PROMPT }, { [field]: value }), CODE.invalid, field, field)
  for (const status of [S.inProgress, S.blocked, S.done, S.dropped]) await nothing(w, () => add(w, { prompt: PROMPT }, { status }), 'INITIAL_STATUS_NOT_ALLOWED', status)
  for (const [label, tasks] of Object.entries({ 'no watch': [{ kind: 'watching', title: 'x' }], 'a work item': [{ ...WORK, watch: { prompt: PROMPT } }], 'one bad': [{ kind: 'watching', watch: { prompt: PROMPT } }, { kind: 'watching', watch: { prompt: ' ' } }] })) {
    await nothing(w, () => w.manage(P.own, TOOL.add, { tasks }), CODE.invalid, label)
  }
  accepted(await add(w, { prompt: PROMPT }, { status: S.watching }))
})
test('SW-DEF-07 work and watches in one call of their own Project: only the work gets a session; the same call replayed makes no second card', async (t) => {
  const w = await watchWorld(t)
  const call = () => w.manage(P.own, TOOL.add, { tasks: [{ kind: 'watching', watch: { prompt: 'first' } }, WORK, { kind: 'watching', watch: { prompt: 'third', everyMinutes: 2 } }] }, { callId: 'call-fbtest-watch-replay' })
  const { created: [first, work, third] } = accepted(await call())
  assert.equal(w.sessionOf(work.id), work.handoff.taskSessionId)
  assert.deepEqual([work.watch, first.handoff, third.handoff, first.watch.turnsPerDay, third.watch.turnsPerDay], [undefined, undefined, undefined, 24, 720])
  assert.deepEqual([first, work, third].map(({ id }) => w.taskCalls.ensure.filter((ensured) => ensured.request.taskId === id).length), [0, 1, 0])
  await w.pass(MINUTE)
  assert.deepEqual(accepted(await call()).created.map(({ id }) => id), [first.id, work.id, third.id])
})

test('SW-DEF-08 a partial change keeps what it leaves out; a paused watch that is changed stays paused, without a countdown', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: 30 })
  for (const [change, expected] of [[{ prompt: 'two' }, ['two', 30]], [{ everyMinutes: 5 }, ['two', 5]]]) {
    accepted(await w.change(id, { watch: change }))
    assert.deepEqual([w.watch(id).prompt, w.watch(id).everyMinutes], expected)
  }
  accepted(await w.steer('pause', id))
  const { id: arm } = w.watch(id)
  accepted(await w.change(id, { watch: { prompt: 'three' } }))
  assert.deepEqual([w.watch(id).state, w.watch(id).prompt, w.watch(id).dueAt, w.watch(id).id === arm], [STATE.paused, 'three', undefined, false])
  await w.pass(HOUR)
  assert.deepEqual([w.runs.length, (await w.view(id)).nextCheckAt], [0, undefined])
})

for (const taskSessions of [true, false]) {
  test('SW-DEF-09 task sessions ' + (taskSessions ? 'on' : 'off') + ': watches are made and checked all the same; a work task carries one with or without a session, keeps everything else, and null ends it', async (t) => {
    const w = await watchWorld(t, { taskSessions })
    const { id } = only(await add(w, { prompt: PROMPT, everyMinutes: 1 }))
    for (const task of [T1.own, T1.own2]) {
      const { version, updatedAt: _at, ...before } = w.task(task)
      accepted(await w.change(task, { watch: { prompt: PROMPT, everyMinutes: 1 } }))
      const { version: next, updatedAt: _next, watch, ...after } = w.task(task)
      assert.deepEqual([after, next, watch.state], [before, version + 1, STATE.armed])
    }
    await w.pass(MINUTE)
    assert.deepEqual([id, T1.own, T1.own2].map((task) => w.runsOf(task).length), [1, 1, 1])
    accepted(await w.change(T1.own2, { watch: null }))
    assert.deepEqual([w.watch(T1.own2), await w.view(T1.own2), w.sessionOf(T1.own2)], [undefined, undefined, null])
  })
  test('SW-DEF-10 task sessions ' + (taskSessions ? 'on' : 'off') + ': a watching task takes no task session and no worker', async (t) => {
    const w = await watchWorld(t, { taskSessions, workers: [['session-fbtest-worker', 'idle']] })
    const { id } = await w.addWatch(P.own)
    await nothing(w, () => w.act(P.own, 'start', { taskId: id }), CODE.noSession, 'start')
    await nothing(w, () => w.port().bindTaskSession({ taskId: id, taskSessionId: 'session-fbtest-own' }), CODE.noSession, 'bind')
    await nothing(w, () => w.port().attach({ taskId: id, targetId: 'tgt-fbtest-ps1w', endpointEpoch: 'epoch-fbtest-ps1w', sessionId: 'session-fbtest-worker' }), CODE.notAttachable, 'attach')
    await nothing(w, () => w.manage(P.own, 'taskboard_attach', { taskId: id, sessionId: 'session-fbtest-worker', target: 'tgt-fbtest-ps1w' }), CODE.notAttachable, 'taskboard_attach')
  })
}
test('SW-DEF-11 a watching task cannot lose its watch; a closed task takes none', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own)
  for (const watch of [null, 'look', 5, []]) await nothing(w, () => w.change(id, { watch }), CODE.invalid, json(watch))
  accepted(await w.change(id, { status: S.dropped }))
  for (const closed of [id, T1.done]) await nothing(w, () => w.change(closed, { watch: { prompt: 'late' } }), CODE.closed, 'closed')
})

test('SW-DEF-12 old watching cards take no prompt watch, pause or resume, from the tools or the page, and are not rewritten', async (t) => {
  const w = await watchWorld(t, { doc: board({ tasks: oldCards() }) })
  for (const [name, id] of Object.entries(OLD)) {
    const before = json(w.task(id))
    refused(await w.change(id, { watch: { prompt: PROMPT, everyMinutes: 60 } }), CODE.conflict, undefined, name)
    refused(await w.ownerPost(ROUTE.save, { taskId: id, prompt: PROMPT, everyMinutes: 60, expectedVersion: 3 }), CODE.conflict, undefined, name)
    for (const action of ['pause', 'resume']) {
      refused(await w.steer(action, id), CODE.conflict, undefined, name)
      refused(await w.ownerPost(ROUTE[action], { taskId: id, expectedVersion: 3 }), CODE.conflict, undefined, name)
    }
    assert.equal(json(w.task(id)), before, name)
  }
})
test('SW-DEF-13 the page\'s routes take their own fields, a version that is current, and a task or Project that is there', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own)
  const { version: expectedVersion } = w.task(id)
  await nothing(w, () => w.ownerPost(ROUTE.save, { taskId: 't_nowhere', prompt: PROMPT, everyMinutes: 60, expectedVersion }), CODE.notFound, 'no task')
  await nothing(w, () => w.ownerPost(ROUTE.save, { project: 'p_nowhere', prompt: PROMPT, everyMinutes: 60 }), ['project-not-found', CODE.invalid], 'no Project')
  for (const action of ['pause', 'resume']) {
    await nothing(w, () => w.ownerPost(ROUTE[action], { taskId: id, expectedVersion, text: 'x' }), CODE.invalid, action, 'text')
    await nothing(w, () => w.ownerPost(ROUTE[action], { taskId: id, expectedVersion: expectedVersion + 1 }), CODE.stale, action)
  }
  assert.equal(w.task(only(await w.ownerPost(ROUTE.save, { project: P.default, prompt: PROMPT, everyMinutes: 60 })).id).project_id, P.default)
})
