/**
 * Watches (docs/design/simple-watch): who may set, change, pause, resume or drop which watch, from the requirement alone. A Project session
 * acts in its own Project; main there for Default and, for watches alone, in every Project; a task session on its own task; the owner
 * everywhere. Every refusal leaves the board, the lanes and the checks as they were. World: ./simple-watch/world.mjs.
 * Techniques: decision table (who x what x where), state transition (armed, paused, found), EP.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { heldDeletion } from './ps1-worker/unstarted.mjs'
import { pid, projectRecord } from './tb2a/world.mjs'
import { CODE, HOUR, MINUTE, OLD, P, PROMPT, ROUTE, S, START, STATE, T1, TOOL, accepted, board, found, json, nothing, oldCards, watchWorld } from './simple-watch/world.mjs'

const PLACES = Object.freeze({ Default: P.default, Own: P.own, Sibling: P.sib, Child: P.child })
const MANAGERS = Object.freeze({ main: P.default, 'the session of Own': P.own })
/** Whether `manager` may touch the watches of `place`: its own Project's, and main every one. */
const may = (manager, place) => manager === P.default || manager === place
const WORK = Object.freeze({ title: 'fbtest work', goal: 'g', criteria: 'c', background: 'b', status: S.inProgress })
const WATCHING = Object.freeze({ kind: 'watching', watch: { prompt: PROMPT } })
const start = (t) => watchWorld(t, { doc: board({ tasks: oldCards() }) })

for (const [who, manager] of Object.entries(MANAGERS)) {
  test('SW-RGT-01 ' + who + ' creates, changes, pauses, resumes and drops watches in its own Project, main in every one; elsewhere it is refused', async (t) => {
    const w = await start(t)
    for (const [name, project] of Object.entries(PLACES)) {
      const add = () => w.manage(manager, TOOL.add, { project, tasks: [WATCHING, WATCHING] })
      if (may(manager, project)) assert.deepEqual(accepted(await add(), name).created.map(({ id }) => w.task(id).project_id), [project, project])
      else await nothing(w, add, CODE.projectNotOwned, name)
      const { id } = await w.addWatch(P.default, {}, { project })
      for (const [what, call, done] of [
        ['change', () => w.change(id, { watch: { everyMinutes: 5 }, expectedVersion: w.task(id).version }, manager), () => w.watch(id).everyMinutes === 5],
        ['pause', () => w.steer('pause', id, manager), () => w.watch(id).state === STATE.paused],
        ['resume', () => w.steer('resume', id, manager, { expectedVersion: w.task(id).version }), () => w.watch(id).state === STATE.armed],
        ['drop', () => w.change(id, { status: S.dropped, expectedVersion: w.task(id).version }, manager), () => w.task(id).status === S.dropped],
      ]) {
        if (!may(manager, project)) await nothing(w, call, CODE.taskNotInProject, what + ' in ' + name)
        else { accepted(await call(), what + ' in ' + name); assert.ok(done(), what + ' in ' + name) }
      }
    }
  })
  test('SW-RGT-02 ' + who + ' sets, pauses, resumes and ends the watch of a work task: in its own Project, main in every one', async (t) => {
    const w = await start(t)
    for (const [project, id] of [[P.default, T1.def], [P.own, T1.own2], [P.sib, T1.sib]]) {
      const set = () => w.change(id, { watch: { prompt: PROMPT } }, manager)
      if (!may(manager, project)) { await nothing(w, set, CODE.taskNotInProject, project); continue }
      for (const call of [set, () => w.steer('pause', id, manager), () => w.steer('resume', id, manager)]) accepted(await call())
      assert.equal(w.watch(id).state, STATE.armed)
      accepted(await w.change(id, { watch: null }, manager))
      assert.equal(w.watch(id), undefined)
    }
  })
}

test('SW-RGT-03 main in another Project may change nothing but the watch: any further field, any other write, a work task or an old card is refused', async (t) => {
  const w = await start(t)
  const { id } = await w.addWatch(P.default, {}, { project: P.own })
  const no = (task, args, label) => nothing(w, () => w.change(task, args, P.default), CODE.taskNotInProject, label)
  const further = { title: 'x', note: 'x', status: S.dropped, block: { reason: 'x', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } }, review: { whatToReview: 'x', howToVerify: 'y' }, project_id: P.default, procedure: { name: 'x', stages: [{ steps: [{ name: 'A' }] }] } }
  for (const task of [id, T1.own]) for (const [field, value] of Object.entries(further)) {
    await no(task, { watch: { prompt: 'x' }, [field]: value }, 'watch and ' + field)
    if (field !== 'status') await no(task, { [field]: value }, field)
  }
  for (const more of [{ title: 'x' }, { note: 'x' }, { project_id: P.sib }]) await no(id, { status: S.dropped, ...more }, 'drop and ' + json(more))
  accepted(await w.change(T1.own, { watch: { prompt: PROMPT } }, P.default))
  for (const status of [S.dropped, S.done, S.blocked, S.awaitingReview]) await no(T1.own, { status }, 'a work task with a watch to ' + status)
  for (const old of Object.values(OLD)) await no(old, { status: S.dropped }, 'an old card')
  await nothing(w, () => w.manage(P.default, 'taskboard_append', { id, text: 'x' }), CODE.taskNotInProject, 'append')
  await nothing(w, () => w.act(P.default, 'start', { taskId: T1.own2 }), CODE.taskNotInProject, 'start')
  for (const tasks of [[WORK], [WORK, WATCHING], [WATCHING, WATCHING, WORK]]) await nothing(w, () => w.manage(P.default, TOOL.add, { project: P.own, tasks }), CODE.projectNotOwned, 'a batch with work')
})

/** Core never finishes starting a Project. */
const starting = (instance) => ({ ...instance, projectSessions: { ...instance.projectSessions, ensure: () => new Promise(() => {}) } })
test('SW-RGT-04 a Project that is not active takes no watch from main or the owner: never started, starting, failed to start, archived, being deleted', async (t) => {
  const doc = board()
  const status = { [pid(77)]: 'legacy', [pid(78)]: 'starting', [pid(79)]: 'start-failed' }
  const more = Object.entries(status).map(([id, state]) => ({ ...projectRecord({ id, name: 'fbtest ' + state, status: state }), ...(state === 'start-failed' ? { firstTurn: 'failed' } : {}) }))
  const w = await watchWorld(t, { doc: { ...doc, projects: [...doc.projects, ...more] }, member: starting })
  const both = async (project, code, label, forMain = code) => {
    await nothing(w, () => w.manage(P.default, TOOL.add, { project, tasks: [WATCHING] }), forMain, label)
    await nothing(w, () => w.ownerPost(ROUTE.save, { project, prompt: PROMPT, everyMinutes: 60 }), code, label + ', the owner')
  }
  for (const [id, state] of Object.entries(status)) await both(id, CODE.unavailable, state)
  w.archiveProject(P.child)
  await both(P.child, CODE.archived, 'archived', 'project-not-found')
  const held = await heldDeletion(w, P.sib)
  await both(P.sib, CODE.deleting, 'being deleted')
  await held.fail()
  accepted(await w.manage(P.default, TOOL.add, { project: P.sib, tasks: [WATCHING] }), 'the deletion was refused')
})

const ACTORS = Object.freeze({ manager: (w, action, id) => w.steer(action, id), main: (w, action, id) => w.steer(action, id, P.default), owner: (w, action, id) => w.ownerPost(ROUTE[action], { taskId: id, expectedVersion: w.task(id).version }) })
for (const [who, run] of Object.entries(ACTORS)) {
  test('SW-RGT-05 ' + who + ': pause fits a running watch only, resume a paused or a found one only; a resumed one has a new arm and a full interval', async (t) => {
    const w = await start(t)
    const { id } = await w.addWatch(P.own)
    const arms = new Set([w.watch(id).id])
    await nothing(w, () => run(w, 'resume', id), CODE.conflict, 'resume a running one')
    await w.pass(30 * MINUTE)
    accepted(await run(w, 'pause', id))
    assert.deepEqual([w.watch(id).state, w.watch(id).dueAt], [STATE.paused, undefined])
    await nothing(w, () => run(w, 'pause', id), CODE.conflict, 'pause a paused one')
    await w.pass(3 * HOUR)
    accepted(await run(w, 'resume', id))
    arms.add(w.watch(id).id)
    assert.deepEqual([w.watch(id).dueAt, w.runs.length], [START + 4.5 * HOUR, 0])
    await w.round(id, found('it is there'))
    await nothing(w, () => run(w, 'pause', id), CODE.conflict, 'pause a found one')
    accepted(await run(w, 'resume', id))
    arms.add(w.watch(id).id)
    assert.deepEqual([w.watch(id).state, w.watch(id).firedAt, w.watch(id).dueAt, arms.size], [STATE.armed, undefined, START + 5.5 * HOUR, 3])
  })
}
test('SW-RGT-06 taskboard_watch knows pause and resume alone: no session reports a find, no arm or text is taken; a stale version, an unknown task and one without a watch are refused', async (t) => {
  const w = await start(t)
  const { id } = await w.addWatch(P.own)
  for (const action of ['found', 'stop', '']) await nothing(w, () => w.steer(action, id, P.own, {}), CODE.invalid, String(action), 'action')
  for (const more of [{ armId: w.watch(id).id }, { text: 'x' }]) await nothing(w, () => w.steer('pause', id, P.own, more), CODE.invalid, json(more), Object.keys(more)[0])
  await nothing(w, () => w.steer('pause', id, P.own, { expectedVersion: w.task(id).version + 1 }), CODE.stale, 'stale')
  await nothing(w, () => w.steer('pause', 't_60000000-0000-4000-8000-000000000001'), [CODE.notFound, CODE.taskNotInProject], 'no such task')
  await nothing(w, () => w.steer('pause', T1.own), CODE.conflict, 'no watch')
})

const own = (w, taskId, args, session = taskId) => w.own(session, TOOL.own, { taskId, ...args })
test('SW-RGT-07 a task session sets, changes and ends the watch of its own task, and says so on it; never another task\'s; exactly one of watch and hook, the hook for old cards only', async (t) => {
  const w = await start(t)
  accepted(await own(w, T1.own, { watch: { prompt: PROMPT, everyMinutes: 3 } }))
  assert.deepEqual([w.watch(T1.own).own, w.watch(T1.own).state, w.watch(T1.own).dueAt], [true, STATE.armed, START + 3 * MINUTE])
  accepted(await own(w, T1.own, { watch: { prompt: 'other' } }))
  assert.deepEqual([w.watch(T1.own).prompt, w.watch(T1.own).everyMinutes], ['other', 3])
  const hook = { title: 'fbtest', kind: 'timer', delayMs: 60_000 }
  for (const [label, args] of Object.entries({ none: {}, both: { watch: { prompt: 'x' }, hook }, target: { watch: { prompt: 'x', target: 'task' } }, own: { watch: { prompt: 'x', own: false } }, hook: { hook } })) await nothing(w, () => own(w, T1.own, args), CODE.invalid, label)
  accepted(await w.change(T1.sib, { watch: { prompt: PROMPT } }, P.sib))
  for (const args of [{ watch: { prompt: 'mine' } }, { watch: null }]) await nothing(w, () => own(w, T1.sib, args, T1.own), [CODE.taskNotOwned, CODE.notFound], 'another task')
  accepted(await own(w, T1.own, { watch: null }))
  assert.equal(w.watch(T1.own), undefined)
})
test('SW-RGT-08 the tools: managers have taskboard_watch, a task session taskboard_watch_own; neither takes a found action or an armId, and the retired watch tools are nowhere', async (t) => {
  const w = await start(t)
  const surfaces = { main: await w.infoOf(P.default), project: await w.infoOf(P.own), task: await w.taskInfoOf(T1.own) }
  for (const [name, { tools }] of Object.entries(surfaces)) {
    assert.deepEqual([TOOL.watch, TOOL.own].filter((tool) => tools.has(tool)), [name === 'task' ? TOOL.own : TOOL.watch])
    for (const gone of ['taskboard_watch_pause', 'taskboard_watch_resume', 'taskboard_watch_convert', 'watch_finish', 'watch_result']) assert.equal(tools.has(gone), false, name + ' ' + gone)
    const fields = Object.keys(tools.get(name === 'task' ? TOOL.own : TOOL.watch).parameters?.properties ?? {})
    assert.ok(fields.includes(name === 'task' ? 'watch' : 'action'), 'harness: ' + fields)
    for (const field of ['armId', 'text', 'target']) assert.ok(!fields.includes(field), name + ' ' + field + ': ' + fields)
  }
})
