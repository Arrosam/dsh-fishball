// For every board tool an archived Project, and all below it, is not there, unless the read asks for archived ones (the owner, 2026-12-25;
// requirement only). The board stays whole for the owner's page and for the restore. A name is free again once its Project is archived, and
// the restored one gives way. Level: the real board row over ./project-archive/world.mjs (ROOT > OWN > CHILD, SIB beside OWN).
// Techniques: decision table (each tool x target), state transition (archived -> restored, by the page and by DSH itself), EP (who asks).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, evaluateContexts, projectRecord, taskRecord, tid } from './tb2a/world.mjs'
import { P, T1, accepted, fixture, json, refused, work } from './ps1-worker/world.mjs'
import { project } from './ps1-worker/unstarted.mjs'
import { LED, archive, archiveWorld, natively } from './project-archive/world.mjs'

const { read: READ, add: ADD, update: UPDATE, projectMessage: MESSAGE, project: PROJECT, projectExchange: ASK, projectSearch: SEARCH } = TB2A.tool
const WATCH = 'taskboard_watch'
const NOT_FOUND = 'project-not-found'
const HINT = /archived[^.]*left out[^]*archived: true/
const BRIEF = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
const PROMPT = Object.freeze({ prompt: 'fbtest look', everyMinutes: 60 })
const OWN_PATH = 'fbtest ps1w Root/fbtest ps1w Own'
const main = (w, tool, args) => w.manage(P.default, tool, args)
const ids = (rows) => rows.map(({ id }) => id).sort()
const read = async (w, args = {}, from = P.default) => accepted(await w.manage(from, READ, args), 'read ' + json(args))
const contexts = async (w, from) => evaluateContexts(await w.infoOf(from)).map(({ text }) => text).join('\n')
const create = (w, args) => w.manage(P.default, PROJECT, { action: 'create', ...BRIEF, ...args }, { callId: 'call-fbtest-' + json(args) })
/** OWN, with CHILD, is in the archive; `before` runs first. */
async function gone(t, before = async () => {}, options) {
  const w = await archiveWorld(t, options)
  await before(w)
  await archive(w, P.own)
  assert.deepEqual([P.own, P.child].map(w.archived), [true, true], 'precondition')
  return w
}
/** The call answers `code` with the hint, and neither the board nor a session hears of it. */
async function unseen(w, call, code, label) {
  const before = w.frozen()
  const out = refused(await call(), code, undefined, label)
  assert.match(String(out.hint), HINT, label)
  assert.equal(w.frozen(), before, label + ': nothing written or sent')
}

test('ARCHIVED-UNSEEN-EP-01 the reads: main\'s index, its counts and the parent\'s own read leave out an archived Project with its sub-Project and their tasks; `archived: true` shows exactly those; after the restore all is back', async (t) => {
  const w = await gone(t)
  const board = await read(w)
  assert.deepEqual([ids(board.projects), ids(board.tasks)], [[P.default, P.root, P.sib].sort(), [T1.def, T1.sib].sort()])
  assert.deepEqual([board.unfinished, board.home.in_progress, board.projects.find(({ id }) => id === P.root).subtree.in_progress], [2, 2, 1], 'counts')
  const old = await read(w, { archived: true })
  assert.deepEqual([ids(old.projects), ids(old.tasks)], [[P.child, P.own].sort(), [T1.child, T1.done, T1.dropped, T1.own, T1.own2].sort()])
  assert.equal(old.projects.find(({ id }) => id === P.own).project_path, OWN_PATH, 'its whole path')
  assert.deepEqual(ids((await read(w, { archived: true, project: OWN_PATH })).tasks), [T1.done, T1.dropped, T1.own, T1.own2].sort())
  const parent = await read(w, {}, P.root)
  assert.deepEqual([ids(parent.projects), parent.scope.subtree.in_progress], [[P.root, P.sib].sort(), 1])
  assert.deepEqual(ids((await read(w, { archived: true }, P.root)).projects), [P.child, P.own].sort())
  accepted(await w.restore(P.own))
  assert.deepEqual([(await read(w)).projects.length, (await read(w, { archived: true })).projects], [5, []])
})
test('ARCHIVED-UNSEEN-EP-02 a card asked for by an id main still holds: no card, and the hint; with `archived: true` the card', async (t) => {
  const w = await gone(t)
  const out = await read(w, { taskIds: [T1.own, T1.def] })
  assert.deepEqual(ids(out.tasks), [T1.def])
  assert.match(out.hint, HINT)
  const full = await read(w, { taskIds: [T1.own], archived: true })
  assert.deepEqual([full.tasks.map(({ id, goal }) => [id, goal]), full.hint], [[[T1.own, w.task(T1.own).goal]], undefined])
  assert.equal((await read(w, { taskIds: [T1.def] })).hint, undefined)
  refused(await main(w, READ, { archived: 'yes' }), 'invalid-input', 'archived')
})

const add = (tasks, args = {}) => [ADD, { ...args, tasks }]
const TARGETS = Object.freeze({
  'reads it by id': [P.default, [READ, { project: P.own }]],
  'reads it by path': [P.default, [READ, { project: OWN_PATH }]],
  'reads what is below it': [P.default, [READ, { project: P.child }]],
  'messages it': [P.default, [MESSAGE, { project: P.own, text: 'fbtest go on' }]],
  'messages it by path': [P.default, [MESSAGE, { project: OWN_PATH, text: 'fbtest go on' }]],
  'creates under it': [P.default, [PROJECT, { action: 'create', name: 'fbtest late', parent_project_id: P.own, ...BRIEF }]],
  'creates under what is below it': [P.default, [PROJECT, { action: 'create', name: 'fbtest late', parent_project_id: P.child, ...BRIEF }]],
  'starts it': [P.default, [PROJECT, { action: 'start', id: P.own }]],
  'adds a watch to it': [P.default, add([{ kind: 'watching', watch: PROMPT }], { project: P.own })],
  'asks it': [P.default, [ASK, { action: 'ask', projectId: P.own, text: 'fbtest?' }]],
  'searches it': [P.default, [SEARCH, { q: 'fbtest', projectId: P.child }]],
  'moves a task to it': [P.default, [UPDATE, { id: T1.def, project_id: P.own }]],
  'the parent archives it again': [P.root, [PROJECT, { action: 'archive', id: P.own }]],
  'a sibling moves a task below it': [P.sib, [UPDATE, { id: T1.sib, project_id: P.child }]],
})
for (const [label, [from, [tool, args]]] of Object.entries(TARGETS)) {
  test('ARCHIVED-UNSEEN-DT-01 a session that still holds its id or path ' + label + ': not found, with the hint, and nothing happens', async (t) => {
    const w = await gone(t)
    await unseen(w, () => w.manage(from, tool, args), NOT_FOUND, label)
  })
}
test('ARCHIVED-UNSEEN-DT-02 a watch in an archived Project: main neither pauses, changes nor drops it (not-found)', async (t) => {
  let id
  const w = await gone(t, async (each) => { id = accepted(await each.manage(P.own, ADD, { tasks: [{ kind: 'watching', watch: PROMPT }] })).created[0].id })
  for (const [tool, args] of [[WATCH, { action: 'pause', id }], [UPDATE, { id, watch: { everyMinutes: 5 } }], [UPDATE, { id, status: 'dropped' }]]) await unseen(w, () => main(w, tool, args), 'not-found', json(args))
  accepted(await w.restore(P.own))
  accepted(await main(w, WATCH, { action: 'pause', id }), 'after the restore')
})
test('ARCHIVED-UNSEEN-DT-03 no block waits for a task of an archived Project: refused with the hint, for a manager and for the task itself', async (t) => {
  const w = await gone(t)
  const block = { reason: 'fbtest wait', hook: { kind: 'dependency', taskId: T1.own } }
  await unseen(w, () => main(w, UPDATE, { id: T1.def, status: 'blocked', block }), 'invalid-input', 'manager')
  await unseen(w, () => w.own(T1.sib, 'taskboard_block_own', { taskId: T1.sib, block }), 'invalid-input', 'task')
})
test('ARCHIVED-UNSEEN-EP-03 the live snapshots: neither main\'s nor the parent\'s names an archived Project or its tasks; a task that waits for one there reads `archived`', async (t) => {
  const wait = (taskId) => ({ status: 'blocked', block: { reason: 'fbtest wait', hook: { kind: 'dependency', taskId } } })
  const w = await gone(t, async (each) => {
    accepted(await each.manage(P.own, ADD, { tasks: [{ kind: 'watching', title: 'fbtest hidden watch', watch: PROMPT }] }))
    accepted(await each.manage(P.own, UPDATE, { id: T1.own2, ...wait(T1.own) }))
    accepted(await each.manage(P.default, UPDATE, { id: T1.def, ...wait(T1.own) }))
    accepted(await each.manage(P.sib, UPDATE, { id: T1.sib, ...wait(T1.child) }))
  })
  const [forMain, forParent, forSibling] = [await contexts(w, P.default), await contexts(w, P.root), await contexts(w, P.sib)]
  for (const text of [forMain, forParent]) for (const word of ['fbtest hidden watch', T1.own2, P.own, P.child]) assert.equal(text.includes(word), false, word + ': ' + text)
  assert.match(forMain, new RegExp('"dependsOn":"' + T1.own + '","status":"archived"'))
  assert.match(forSibling, new RegExp('"dependsOn":"' + T1.child + '","status":"archived"'))
  accepted(await w.restore(P.own))
  assert.match(await contexts(w, P.default), new RegExp('"dependsOn":"' + T1.own + '","status":"in_progress"'))
})
test('ARCHIVED-UNSEEN-EP-04 a sub-Project restored alone goes on by itself: its session reads and changes its own tasks, while main and the parent above still see neither', async (t) => {
  const w = await gone(t)
  accepted(await w.restore(P.child))
  assert.deepEqual([w.archived(P.own), w.archived(P.child)], [true, false], 'precondition')
  assert.deepEqual(ids((await read(w, {}, P.child)).tasks), [T1.child])
  accepted(await w.manage(P.child, UPDATE, { id: T1.child, note: 'fbtest on' }))
  accepted(await w.manage(P.child, ADD, { tasks: [work()] }))
  assert.equal((await read(w)).projects.some(({ id }) => [P.own, P.child].includes(id)), false)
  await unseen(w, () => w.manage(P.child, ASK, { action: 'ask', projectId: P.own, text: 'fbtest?' }), NOT_FOUND, 'the archived one above')
  accepted(await w.manage(P.child, ASK, { action: 'ask', projectId: P.default, text: 'fbtest?' }), 'main above that')
})
test('ARCHIVED-UNSEEN-EP-05 a near match never names an archived Project', async (t) => {
  const w = await gone(t)
  const out = refused(await main(w, READ, { project: 'fbtest ps1w Root/fbtest nope' }), NOT_FOUND)
  assert.deepEqual([out.near_matches.map(({ id }) => id), out.hint], [[P.sib], undefined])
})
test('ARCHIVED-UNSEEN-EP-06 the owner\'s page keeps it: the board frame holds the archived Project with its tasks', async (t) => {
  const w = await gone(t)
  const route = '/api/fishball-taskboard/board'
  const page = await (await w.state.routes.get('GET ' + route)(new Request('http://localhost' + route))).json()
  assert.deepEqual([page.projects.find(({ id }) => id === P.own).archived, page.projects.length, page.tasks.some(({ id }) => id === T1.own)], [true, 5, true])
})

const NAME = 'fbtest ps1w Own'
const pathOf = async (w, id) => (await read(w)).projects.find((item) => item.id === id)?.project_path
for (const [how, restore] of Object.entries({ 'the page': async (w) => accepted(await w.restore(P.own)), 'DSH\'s own sidebar': (w) => natively(w, P.own, false) })) {
  test('ARCHIVED-NAME-ST-01 its name is free: a new Project beside it takes it and is the one the path means; restored by ' + how + ' the old one gets a number, and both are told apart', async (t) => {
    const w = await gone(t)
    const made = accepted(await create(w, { name: NAME, parent_project_id: P.root })).project
    assert.equal((await read(w, { project: OWN_PATH })).scope.project.id, made.id)
    await restore(w)
    // DSH only announces its restore, so the board looks a moment later.
    for (let i = 0; i < 100 && project(w, P.own).name === NAME; i += 1) await w.settle(2)
    assert.deepEqual([project(w, P.own).name, project(w, made.id).name], [NAME + ' (2)', NAME])
    assert.deepEqual([await pathOf(w, P.own), await pathOf(w, made.id)], [OWN_PATH + ' (2)', OWN_PATH])
  })
}
test('ARCHIVED-NAME-BVA-01 the number is the next free one, and a name at its longest is cut to fit; an untaken name comes back as it was', async (t) => {
  const LONG = 'fbtest ' + '长'.repeat(200 - 7)
  const LONE = 'p_10000000-0000-4000-8000-000000000071'
  const doc = fixture({ led: LED })
  const w = await archiveWorld(t, { doc: { ...doc, projects: [...doc.projects, projectRecord({ id: LONE, name: LONG })], tasks: [...doc.tasks, taskRecord({ id: tid(71), projectId: LONE })] } })
  const max = [...LONG].length
  await archive(w, LONE)
  accepted(await w.restore(LONE))
  assert.equal(project(w, LONE).name, LONG, 'untaken')
  await archive(w, LONE)
  accepted(await create(w, { name: LONG }))
  accepted(await create(w, { name: [...LONG].slice(0, max - 4).join('') + ' (2)' }))
  accepted(await w.restore(LONE))
  const { name } = project(w, LONE)
  assert.deepEqual([name.endsWith('长 (3)'), [...name].length], [true, max], name)
})
test('ARCHIVED-NAME-EP-01 a name an open Project has is still refused, for a create and for the owner\'s rename; the owner may give an open one an archived one\'s name', async (t) => {
  const w = await gone(t)
  refused(await create(w, { name: 'fbtest ps1w Sibling', parent_project_id: P.root }), 'project-name-taken')
  const rename = (projectId, name) => w.ownerPost('/api/fishball-taskboard/project/rename', { projectId, name })
  refused(await rename(P.own, 'fbtest ps1w Sibling'), 'project-name-taken')
  accepted(await rename(P.sib, NAME))
})
test('ARCHIVED-START-EP-01 main is not told that a sub-Project below an archived one needs a start; restored, it is', async (t) => {
  const LOST = 'p_10000000-0000-4000-8000-000000000072'
  const doc = fixture({ led: LED })
  const failed = { ...projectRecord({ id: LOST, name: 'fbtest lost', parent: P.own, status: 'start-failed' }), startNotice: { noticeId: 'project-start:fbtest' }, startTold: 1 }
  const w = await gone(t, undefined, { doc: { ...doc, projects: [...doc.projects, { ...failed, projectHandoff: { ...failed.projectHandoff, state: 'failed', lastError: 'fbtest-lost' } }] } })
  const lists = async () => (await contexts(w, P.default)).includes(LOST)
  assert.equal(await lists(), false)
  await unseen(w, () => main(w, PROJECT, { action: 'start', id: LOST }), NOT_FOUND, 'start')
  accepted(await w.restore(P.own))
  assert.equal(await lists(), true)
})
