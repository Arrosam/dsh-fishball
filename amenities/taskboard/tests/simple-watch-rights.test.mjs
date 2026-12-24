/**
 * Simple watches (docs/design/simple-watch): who may set, change, pause, resume, drop or finish which watch, written from the requirement
 * alone. A Project session acts in its own Project only; main acts there for Default and, for watches alone, in every Project; a task
 * session on its own task; the owner everywhere. Every refusal leaves the stored board and all lanes as they were.
 * World: ./simple-watch/world.mjs. Techniques: decision table (who x what x where), state transition (armed, paused, fired), EP.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { pid, projectRecord } from './tb2a/world.mjs'
import { heldDeletion } from './ps1-worker/unstarted.mjs'
import { CODE, HOUR, MINUTE, OLD, P, PROMPT, ROUTE, S, START, STATE, T1, TOOL, accepted, board, json, oldCards, refused, watchWorld } from './simple-watch/world.mjs'

const PLACES = Object.freeze({ Default: P.default, Own: P.own, Sibling: P.sib, Child: P.child })
const MANAGERS = Object.freeze({ main: P.default, 'the session of Own': P.own, 'the session of Sibling': P.sib })
/** Whether `manager` may touch the watches of `place`: its own Project, and main every one. */
const may = (manager, place) => manager === P.default || manager === place
const GONE = 't_60000000-0000-4000-8000-000000000001'
const WORK = Object.freeze({ title: 'fbtest work', goal: 'g', criteria: 'c', background: 'b', status: S.inProgress })
const WATCHING = Object.freeze({ kind: 'watching', watch: { prompt: PROMPT } })
const start = (t) => watchWorld(t, { doc: board({ tasks: oldCards() }) })
async function nothing(w, call, codes, label) {
  const before = w.frozen()
  const out = await call()
  assert.equal(out?.ok, false, label + ' refused: ' + json(out))
  assert.ok([codes].flat().includes(out.code), label + ' code: ' + json(out))
  assert.equal(w.frozen(), before, label + ': wrote something')
  return out
}
/** One watch in every Project, made by main: {placeName: id}. */
async function everywhere(w, watch) {
  const ids = {}
  for (const [name, project] of Object.entries(PLACES)) ids[name] = (await w.addWatch(P.default, watch, { project })).id
  return ids
}
const act = (w, manager, action, id, more = {}) => w.manage(manager, TOOL.watch, { action, id, ...more })

for (const [who, manager] of Object.entries(MANAGERS)) {
  test('SW-RGT-01 ' + who + ' creates watching tasks: in its own Project, main in every active one; elsewhere project-not-owned', async (t) => {
    const w = await start(t)
    for (const [name, project] of Object.entries(PLACES)) for (const target of ['task', 'project']) {
      const call = () => w.manage(manager, TOOL.add, { project, tasks: [{ kind: 'watching', watch: { prompt: PROMPT, target } }, WATCHING] })
      if (!may(manager, project)) { await nothing(w, call, CODE.projectNotOwned, name); continue }
      const out = accepted(await call(), name)
      assert.deepEqual(out.created.map(({ id }) => [w.task(id).project_id, w.watch(id).state]), [[project, STATE.armed], [project, STATE.armed]])
      assert.equal(out.project.id, project)
    }
  })
  test('SW-RGT-02 ' + who + ' changes, pauses, resumes and drops watches: in its own Project, main in every one; elsewhere task-not-in-project', async (t) => {
    const w = await start(t)
    const ids = await everywhere(w, { everyMinutes: 60 })
    for (const [name, project] of Object.entries(PLACES)) {
      const id = ids[name]
      const calls = {
        change: [() => w.manage(manager, TOOL.update, { id, watch: { everyMinutes: 5 }, expectedVersion: w.task(id).version }), () => assert.equal(w.watch(id).everyMinutes, 5)],
        pause: [() => act(w, manager, 'pause', id), () => assert.equal(w.watch(id).state, STATE.paused)],
        resume: [() => act(w, manager, 'resume', id, { expectedVersion: w.task(id).version }), () => assert.equal(w.watch(id).state, STATE.armed)],
        drop: [() => w.manage(manager, TOOL.update, { id, status: S.dropped, expectedVersion: w.task(id).version }), () => assert.equal(w.task(id).status, S.dropped)],
      }
      for (const [what, [call, done]] of Object.entries(calls)) {
        if (!may(manager, project)) await nothing(w, call, CODE.taskNotInProject, what + ' in ' + name)
        else { accepted(await call(), what + ' in ' + name); done() }
      }
    }
  })
  test('SW-RGT-03 ' + who + ' sets, changes and ends the watch of a work task that has its session: in its own Project, main in every one', async (t) => {
    const w = await start(t)
    for (const [project, id] of [[P.default, T1.def], [P.own, T1.own], [P.sib, T1.sib]]) {
      const update = (watch) => () => w.manage(manager, TOOL.update, { id, watch })
      if (!may(manager, project)) { await nothing(w, update({ prompt: PROMPT }), CODE.taskNotInProject, 'set in ' + project); continue }
      accepted(await update({ prompt: PROMPT })())
      accepted(await act(w, manager, 'pause', id))
      accepted(await act(w, manager, 'resume', id))
      assert.equal(w.watch(id).state, STATE.armed)
      accepted(await update(null)())
      assert.equal(w.watch(id), undefined)
    }
  })
}

test('SW-RGT-04 main in another Project may change nothing but the watch: any further field, or another write, is refused and nothing is written', async (t) => {
  const w = await start(t)
  const { id } = await w.addWatch(P.default, {}, { project: P.own })
  const further = { title: 'x', note: 'x', status: S.dropped, block: { reason: 'x', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } }, review: { whatToReview: 'x', howToVerify: 'y' }, project_id: P.default, procedure: { name: 'x', stages: [{ steps: [{ name: 'A' }] }] } }
  for (const task of [id, T1.own]) {
    for (const [field, value] of Object.entries(further)) await nothing(w, () => w.manage(P.default, TOOL.update, { id: task, watch: { prompt: 'x' }, [field]: value }), CODE.taskNotInProject, 'watch and ' + field)
    for (const [field, value] of Object.entries(further)) {
      if (field === 'status') continue
      await nothing(w, () => w.manage(P.default, TOOL.update, { id: task, [field]: value }), CODE.taskNotInProject, field + ' alone')
    }
  }
  for (const more of [{ title: 'x' }, { note: 'x' }, { project_id: P.sib }]) await nothing(w, () => w.manage(P.default, TOOL.update, { id, status: S.dropped, ...more }), CODE.taskNotInProject, 'drop and ' + json(more))
  for (const status of [S.dropped, S.done, S.blocked, S.awaitingReview]) await nothing(w, () => w.manage(P.default, TOOL.update, { id: T1.own, status }), CODE.taskNotInProject, 'a work task to ' + status)
  accepted(await w.manage(P.default, TOOL.update, { id: T1.own, watch: { prompt: PROMPT } }))
  await nothing(w, () => w.manage(P.default, TOOL.update, { id: T1.own, status: S.dropped }), CODE.taskNotInProject, 'a work task with a watch')
  for (const old of Object.values(OLD)) await nothing(w, () => w.manage(P.default, TOOL.update, { id: old, status: S.dropped }), CODE.taskNotInProject, 'an old watching card')
  await nothing(w, () => w.manage(P.default, 'taskboard_append', { id, text: 'x' }), CODE.taskNotInProject, 'append')
  await nothing(w, () => w.manage(P.default, 'taskboard_task', { action: 'start', taskId: id }), CODE.taskNotInProject, 'start')
})

test('SW-RGT-05 main\'s batch for another Project must be all watching: work alone, or work beside watches in either order, is refused project-not-owned', async (t) => {
  const w = await start(t)
  for (const [label, tasks] of Object.entries({ work: [WORK], 'work first': [WORK, WATCHING], 'work last': [WATCHING, WATCHING, WORK], 'named work': [WATCHING, { ...WORK, kind: 'work' }] })) {
    await nothing(w, () => w.manage(P.default, TOOL.add, { project: P.own, tasks }), CODE.projectNotOwned, label)
  }
  await nothing(w, () => w.manage(P.default, TOOL.add, { project: P.own, tasks: [] }), [CODE.invalid, CODE.projectNotOwned], 'none')
})

/** Core never finishes starting a Project. */
const starting = (instance) => ({ ...instance, projectSessions: { ...instance.projectSessions, ensure: () => new Promise(() => {}) } })
const NOT_ACTIVE = Object.freeze({ legacy: CODE.unavailable, starting: CODE.unavailable, 'start-failed': CODE.unavailable })
for (const [status, code] of Object.entries(NOT_ACTIVE)) {
  test('SW-RGT-06 a Project whose session does not run (' + status + ') takes no watch, from main or the owner', async (t) => {
    const doc = board()
    const id = pid(77)
    const w = await watchWorld(t, { doc: { ...doc, projects: [...doc.projects, { ...projectRecord({ id, name: 'fbtest not active', status }), ...(status === 'start-failed' ? { firstTurn: 'failed' } : {}) }] }, member: starting })
    if (w.doc().projects.find((project) => project.id === id).projectSessionStatus === 'active') return assert.fail('harness: the Project was started')
    for (const target of ['task', 'project']) await nothing(w, () => w.manage(P.default, TOOL.add, { project: id, tasks: [{ kind: 'watching', watch: { prompt: PROMPT, target } }] }), code, target)
    await nothing(w, () => w.ownerPost(ROUTE.save, { project: id, prompt: PROMPT, everyMinutes: 60 }), code, 'owner')
  })
}
test('SW-RGT-07 an archived Project takes no watch from main (project-archived); one being deleted none either (project-deleting), and after a refused deletion it does again', async (t) => {
  const w = await start(t)
  w.archiveProject(P.child)
  const add = (project) => w.manage(P.default, TOOL.add, { project, tasks: [WATCHING] })
  await nothing(w, () => add(P.child), CODE.archived, 'archived')
  const held = await heldDeletion(w, P.sib)
  await nothing(w, () => add(P.sib), CODE.deleting, 'deleting')
  await held.fail()
  accepted(await add(P.sib), 'the deletion was refused')
})

// --------------------------------------------------------------------------------------------- pause, resume, found

const ACTORS = Object.freeze({ manager: (w, action, id, more) => act(w, P.own, action, id, more), main: (w, action, id, more) => act(w, P.default, action, id, more), owner: (w, action, id) => w.ownerPost(ROUTE[action], { taskId: id, expectedVersion: w.task(id).version }) })
for (const [who, run] of Object.entries(ACTORS)) {
  test('SW-RGT-08 ' + who + ': pause fits an armed watch only, resume a paused or a finished one only; a resumed one has a new arm and a full interval', async (t) => {
    const w = await start(t)
    const { id } = await w.addWatch(P.own, { everyMinutes: 60, target: 'project' })
    const arms = new Set([w.watch(id).id])
    await nothing(w, () => run(w, 'resume', id), CODE.conflict, 'resume armed')
    await w.pass(30 * MINUTE)
    accepted(await run(w, 'pause', id))
    assert.deepEqual([w.watch(id).state, w.watch(id).dueAt], [STATE.paused, undefined])
    await nothing(w, () => run(w, 'pause', id), CODE.conflict, 'pause paused')
    await w.pass(3 * HOUR)
    accepted(await run(w, 'resume', id))
    assert.deepEqual([w.watch(id).state, w.watch(id).dueAt, w.checks(id).length], [STATE.armed, START + 4.5 * HOUR, 0])
    arms.add(w.watch(id).id)
    accepted(await act(w, P.own, 'found', id, { armId: w.watch(id).id, text: 'it is there' }))
    await nothing(w, () => run(w, 'pause', id), CODE.conflict, 'pause finished')
    accepted(await run(w, 'resume', id))
    arms.add(w.watch(id).id)
    assert.deepEqual([w.watch(id).state, w.watch(id).dueAt, w.watch(id).firedAt, arms.size], [STATE.armed, START + 4.5 * HOUR, undefined, 3])
  })
}

test('SW-RGT-09 who may report a watch as found: only the session it wakes', async (t) => {
  const w = await start(t)
  const forProject = await everywhere(w, { target: 'project' })
  const forTask = await everywhere(w, { target: 'task' })
  for (const [who, manager] of Object.entries(MANAGERS)) for (const [name, project] of Object.entries(PLACES)) {
    const found = (id) => () => act(w, manager, 'found', id, { armId: w.watch(id).id, text: 'found by ' + who })
    const label = who + ' in ' + name
    if (manager !== project) {
      await nothing(w, found(forProject[name]), CODE.taskNotInProject, label)
      await nothing(w, found(forTask[name]), CODE.taskNotInProject, label + ', the task\'s own')
      continue
    }
    await nothing(w, found(forTask[name]), [CODE.taskNotOwned, CODE.conflict], label + ', the task\'s own')
    accepted(await found(forProject[name])(), label)
    const task = w.task(forProject[name])
    assert.deepEqual([task.watch.state, task.watch.firedAt, task.watch.dueAt, task.latestReport, task.status], [STATE.fired, START, undefined, { text: 'found by ' + who, at: START }, S.watching])
  }
})

test('SW-RGT-10 found needs the current arm and a text; an earlier arm, a paused or a finished watch is watch-state-conflict', async (t) => {
  const w = await start(t)
  const { id } = await w.addWatch(P.own, { target: 'project' })
  const first = w.watch(id).id
  const found = (more) => () => act(w, P.own, 'found', id, { armId: w.watch(id).id, text: 'x', ...more })
  for (const text of ['', '  \n', 5]) await nothing(w, found({ text }), CODE.invalid, 'text ' + json(text))
  await nothing(w, () => act(w, P.own, 'found', id, { armId: first }), CODE.invalid, 'no text')
  await nothing(w, () => act(w, P.own, 'found', id, { text: 'x' }), [CODE.conflict, CODE.invalid], 'no arm')
  await nothing(w, found({ armId: 'wa_nowhere' }), CODE.conflict, 'unknown arm')
  await nothing(w, found({ expectedVersion: w.task(id).version + 1 }), CODE.stale, 'stale')
  accepted(await w.manage(P.own, TOOL.update, { id, watch: { everyMinutes: 10 } }))
  await nothing(w, found({ armId: first }), CODE.conflict, 'the arm before the change')
  accepted(await act(w, P.own, 'pause', id))
  await nothing(w, found(), CODE.conflict, 'paused')
  accepted(await act(w, P.own, 'resume', id))
  accepted(await found()())
  await nothing(w, found(), CODE.conflict, 'twice')
  await nothing(w, () => w.manage(P.own, TOOL.watch, { id, action: 'stop' }), CODE.invalid, 'an unknown action')
  await nothing(w, () => act(w, P.own, 'pause', id, { text: 'x' }), CODE.invalid, 'pause with a text')
  await nothing(w, () => act(w, P.own, 'pause', GONE), [CODE.notFound, CODE.taskNotInProject], 'no such task')
  await nothing(w, () => act(w, P.own, 'pause', T1.own), CODE.conflict, 'a task without a watch')
})

// --------------------------------------------------------------------------------------------- the task's own session

const own = (w, taskId, args, session = taskId) => w.own(session, TOOL.own, { taskId, ...args })
test('SW-RGT-11 a task session sets, changes, ends and finishes the watch of its own work task, never another task\'s', async (t) => {
  const w = await start(t)
  accepted(await own(w, T1.own, { watch: { prompt: PROMPT, everyMinutes: 3 } }))
  assert.deepEqual([w.watch(T1.own).target, w.watch(T1.own).state, w.watch(T1.own).dueAt], ['task', STATE.armed, START + 3 * MINUTE])
  accepted(await own(w, T1.own, { watch: { prompt: 'other' } }))
  assert.deepEqual([w.watch(T1.own).prompt, w.watch(T1.own).everyMinutes], ['other', 3])
  accepted(await w.manage(P.sib, TOOL.update, { id: T1.sib, watch: { prompt: PROMPT } }))
  for (const args of [{ watch: { prompt: 'mine' } }, { watch: null }, { action: 'found', armId: w.watch(T1.sib).id, text: 'x' }]) {
    const before = w.frozen()
    assert.equal((await own(w, T1.sib, args, T1.own)).ok, false, json(args))
    assert.equal(w.frozen(), before)
  }
  accepted(await own(w, T1.own, { action: 'found', armId: w.watch(T1.own).id, text: 'done' }))
  assert.deepEqual([w.watch(T1.own).state, w.task(T1.own).latestReport.text, w.task(T1.own).status], [STATE.fired, 'done', S.inProgress])
  accepted(await own(w, T1.own, { watch: null }))
  assert.equal(w.watch(T1.own), undefined)
})

test('SW-RGT-12 taskboard_watch_own takes exactly one use, no target, no other action, and a hook on an old card only', async (t) => {
  const w = await start(t)
  accepted(await own(w, T1.own, { watch: { prompt: PROMPT } }))
  const armId = w.watch(T1.own).id
  const hook = { title: 'fbtest', kind: 'timer', delayMs: 60_000 }
  const found = { action: 'found', armId, text: 'x' }
  for (const [label, args] of Object.entries({
    none: {}, 'watch and action': { watch: { prompt: 'x' }, ...found }, 'watch and hook': { watch: { prompt: 'x' }, hook }, 'hook and action': { hook, ...found },
    'target task': { watch: { prompt: 'x', target: 'task' } }, 'target project': { watch: { prompt: 'x', target: 'project' } },
    pause: { action: 'pause' }, resume: { action: 'resume' },
  })) await nothing(w, () => own(w, T1.own, args), CODE.invalid, label)
  await nothing(w, () => own(w, T1.own, { ...found, armId: 'wa_before' }), CODE.conflict, 'another arm')
  for (const [label, args] of Object.entries({ 'hook on a watch with a prompt': { hook }, 'no text': { action: 'found', armId } })) {
    const before = w.frozen()
    assert.equal((await own(w, T1.own, args)).ok, false, label)
    assert.equal(w.frozen(), before, label)
  }
})

test('SW-RGT-13 the session of a watching task changes and finishes its watch, but cannot end it with null; once its watch wakes the Project it cannot report it', async (t) => {
  const w = await start(t)
  const id = await w.running(P.own, { everyMinutes: 5 })
  accepted(await own(w, id, { watch: { everyMinutes: 10 } }))
  assert.deepEqual([w.watch(id).everyMinutes, w.watch(id).dueAt], [10, Date.now() + 10 * MINUTE])
  await nothing(w, () => own(w, id, { watch: null }), CODE.invalid, 'null')
  accepted(await w.manage(P.own, TOOL.update, { id, watch: { target: 'project' } }))
  await nothing(w, () => own(w, id, { action: 'found', armId: w.watch(id).id, text: 'x' }), [CODE.conflict, CODE.taskNotOwned], 'for the Project')
  accepted(await act(w, P.own, 'found', id, { armId: w.watch(id).id, text: 'the Project found it' }))
})

// --------------------------------------------------------------------------------------------- the owner, and the surfaces

test('SW-RGT-14 the owner creates, edits, pauses, resumes and drops watches in every Project', async (t) => {
  const w = await start(t)
  for (const [name, project] of Object.entries(PLACES)) {
    const { id } = accepted(await w.ownerPost(ROUTE.save, { project, prompt: PROMPT, everyMinutes: 60 }), name).created[0]
    const version = () => w.task(id).version
    accepted(await w.ownerPost(ROUTE.save, { taskId: id, prompt: 'edited', everyMinutes: 30, expectedVersion: version() }))
    accepted(await w.ownerPost(ROUTE.pause, { taskId: id, expectedVersion: version() }))
    accepted(await w.ownerPost(ROUTE.resume, { taskId: id, expectedVersion: version() }))
    assert.deepEqual([w.task(id).project_id, w.watch(id).prompt, w.watch(id).state], [project, 'edited', STATE.armed])
    accepted(await w.ownerPost(ROUTE.drop, { taskId: id, expectedVersion: version() }))
    assert.equal(w.task(id).status, S.dropped)
  }
})

test('SW-RGT-15 the tools: main and Project sessions have taskboard_watch, a task session taskboard_watch_own; the retired watch tools are nowhere', async (t) => {
  const w = await start(t)
  const surfaces = { main: await w.infoOf(P.default), project: await w.infoOf(P.own), task: await w.taskInfoOf(T1.own) }
  const has = (surface, name) => surfaces[surface].tools.has(name)
  assert.deepEqual([has('main', TOOL.watch), has('project', TOOL.watch), has('task', TOOL.watch)], [true, true, false])
  assert.deepEqual([has('main', TOOL.own), has('project', TOOL.own), has('task', TOOL.own)], [false, false, true])
  for (const surface of Object.keys(surfaces)) for (const name of ['taskboard_watch_pause', 'taskboard_watch_resume', 'taskboard_watch_convert', 'watch_finish']) assert.equal(has(surface, name), false, surface + ' ' + name)
})
