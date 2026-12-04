// V3 Projects through the real registered manager tools (docs/design/taskboard-v3/README.md "Model and owner API" and
// "Acceptance criteria"; the lead's contract of 2026-12-04): taskboard_project create / rename / list, taskboard_add's
// project, the removed task-tree language refused at the tool boundary, moves, taskboard_read's project filter and the
// board view's Projects. Techniques: BVA (names, the old depth five), EP (project selectors, removed keys), DT (create
// refusals, move + other fields), ST (moves from every status, rename). No implementation file was read.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, CODE, DEFAULT_DESTINATION, FAKE_CORE, FIXTURE, GUIDE_V3, OWNER, PROJECT, REMOVED, SESSION_STATE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { inProgressUnattached, keysDeep, refusedWith, row, sessionOf, setWorker, sortedKeys, statusChange, worker } from './system/cases.mjs'
import { closedTask, openTask, sessionOps, unchanged } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-projects')
const { action, code, field } = PROJECT
const pathOf = (...names) => names.join(PROJECT.separator)
const zero = () => Object.fromEntries(Object.values(STATUS).map((s) => [s, 0]))
/** All seven status counts, `byStatus` over zero. */
const counts = (byStatus = {}) => ({ ...zero(), ...byStatus })
const create = (tb, args) => tb.project({ action: action.create, ...args })
const rename = (tb, args) => tb.project({ action: action.rename, ...args })
const titled = (label) => [{ title: FIXTURE.title(label) }]
/** A refused call changed nothing: the same revision, project count and task count, and no new notice. */
async function nothingChanged(tb, before, mark, why) {
  await unchanged(tb, before)
  assert.equal((await tb.read()).tasks.length, before.tasks.length, why + ': no task created')
  assert.equal((await tb.projects()).size, before.projectCount, why + ': no Project created')
  assert.equal(await tb.noticeMark(), mark, why + ': no notice')
}
async function snapshot(tb) { return { ...(await tb.read()), projectCount: (await tb.projects()).size } }

// ================================================================= the Default Project
row(world, 'TBP-EP-01', 'Default', 'the list starts with the reserved Default Project (id, name, root, path, all seven counts); an add that omits project lands there', async (tb) => {
  const list = await tb.ok(TOOL.project, { action: action.list })
  const [first] = list.projects
  assert.deepEqual([first.id, first.name, first.parent_project_id, first.project_path], [PROJECT.defaultId, PROJECT.defaultName, null, PROJECT.defaultName], json(first))
  assert.deepEqual(sortedKeys(first), PROJECT.entryKeys)
  for (const scope of ['direct', 'subtree']) assert.deepEqual(sortedKeys(first[scope]), sortedKeys(zero()), scope + ' counts every status')
  const added = await tb.ok(TOOL.add, { tasks: titled('omitted project') })
  assert.deepEqual(added.project, DEFAULT_DESTINATION)
  assert.equal(added.created[0].project_id, PROJECT.defaultId)
})

// ================================================================= create, list, a deep chain (BVA over the old depth five)
row(world, 'TBP-BVA-01', 'deep chain', 'a chain of ' + PROJECT.deepLevels + ' levels (beyond the old depth five) is created empty and listed in preorder; a task added by exact path counts directly at the deepest level and in every ancestor\'s subtree, the same in the tool and the board view', async (tb) => {
  const names = Array.from({ length: PROJECT.deepLevels }, (_, i) => FIXTURE.name('level ' + (i + 1)))
  const revision = (await tb.read()).revision
  const chain = await tb.chain(names)
  chain.forEach((p, i) => {
    assert.ok(p.id.startsWith(PROJECT.idPrefix), 'a p_ id: ' + json(p))
    assert.deepEqual([p.name, p.parent_project_id, p.project_path], [names[i], i ? chain[i - 1].id : null, pathOf(...names.slice(0, i + 1))], json(p))
  })
  assert.ok((await tb.read()).revision > revision, 'creating folders raises the revision')
  const empty = await tb.projects()
  for (const p of chain) assert.deepEqual([empty.get(p.id)?.direct, empty.get(p.id)?.subtree], [zero(), zero()], 'the empty chain is listed: ' + p.project_path)
  const deepest = chain.at(-1)
  const added = await tb.ok(TOOL.add, { project: deepest.project_path, tasks: titled('deep') })
  assert.deepEqual(added.project, { id: deepest.id, project_path: deepest.project_path })
  assert.equal(added.created[0].project_id, deepest.id)
  const list = await tb.projects()
  const order = [...list.keys()]
  chain.slice(1).forEach((p, i) => assert.ok(order.indexOf(p.id) > order.indexOf(chain[i].id), 'preorder: a parent before its child'))
  chain.forEach((p, i) => {
    const e = list.get(p.id)
    assert.deepEqual(sortedKeys(e), PROJECT.entryKeys)
    assert.deepEqual(e.subtree, counts({ todo: 1 }), 'subtree of ' + p.project_path)
    assert.deepEqual(e.direct, i === chain.length - 1 ? counts({ todo: 1 }) : zero(), 'direct of ' + p.project_path)
  })
  const board = await tb.board()
  assert.equal(board.defaultProjectId, PROJECT.defaultId)
  for (const p of chain) assert.deepEqual(board.projects.find((x) => x.id === p.id), list.get(p.id), 'the board view agrees with the list')
  const t = board.tasks.find((x) => x.id === added.created[0].id)
  assert.deepEqual([t.project_id, t.project_path], [deepest.id, deepest.project_path])
})

// ================================================================= create refusals (DT) and names (BVA, EP)
const CREATE_ROWS = Object.freeze([
  ['missing parent', async () => ({ args: { name: FIXTURE.name('orphan'), parent_project_id: PROJECT.missingId }, refusal: [code.notFound, field.parent] })],
  ['a path as parent', async (tb) => {
    const p = await tb.createProject(FIXTURE.name('path parent'))
    return { args: { name: FIXTURE.name('child'), parent_project_id: p.project_path }, refusal: [code.notFound, field.parent] }
  }],
  ['sibling at Home', async (tb) => ({ args: { name: (await tb.createProject(FIXTURE.name('root twin'))).name }, refusal: [code.nameTaken, field.name] })],
  ['the Default name at Home', async () => ({ args: { name: PROJECT.defaultName }, refusal: [code.nameTaken, field.name] })],
  ['sibling under a parent', async (tb) => {
    const [p, c] = await tb.chain([FIXTURE.name('parent'), FIXTURE.name('twin')])
    return { args: { name: c.name, parent_project_id: p.id }, refusal: [code.nameTaken, field.name] }
  }],
  ['NFD spelling of an NFC sibling', async (tb) => {
    const p = await tb.createProject(FIXTURE.name('unicode'))
    const nfc = FIXTURE.name(PROJECT.nfc)
    await tb.createProject(nfc, p.id)
    return { args: { name: nfc.replace(PROJECT.nfc, PROJECT.nfd), parent_project_id: p.id }, refusal: [code.nameTaken, field.name] }
  }],
  ['the same name in another branch', async (tb) => {
    const [, c] = await tb.chain([FIXTURE.name('branch one'), FIXTURE.name('shared name')])
    const other = await tb.createProject(FIXTURE.name('branch two'))
    return { args: { name: c.name, parent_project_id: other.id }, accepted: c.name }
  }],
  ['a case variant of a sibling', async (tb) => {
    const p = await tb.createProject(FIXTURE.name('case'))
    const name = FIXTURE.name('Work')
    await tb.createProject(name, p.id)
    return { args: { name: name.toLowerCase(), parent_project_id: p.id }, accepted: name.toLowerCase() }
  }],
])
for (const [label, setup] of CREATE_ROWS) {
  row(world, 'TBP-DT-01', label, 'create with ' + label + ': ' + 'refused with no partial write, or accepted', async (tb) => {
    const { args, refusal, accepted } = await setup(tb)
    const [before, mark] = [await snapshot(tb), await tb.noticeMark()]
    const out = await create(tb, args)
    if (refusal) { refusedWith(out, ...refusal); await nothingChanged(tb, before, mark, label); return }
    assert.equal(out?.ok, true, json(out))
    assert.equal(out.project.name, accepted)
    assert.ok(out.revision > before.revision)
  })
}
const BAD_NAMES = Object.freeze([
  ['empty', ''], ['blank', '   '], ['201 code points', 'x'.repeat(PROJECT.nameMax + 1)], ['a slash', 'fbtest a/b'],
  ['a dot', '.'], ['two dots', '..'], ['the Default id', PROJECT.defaultId], ['a p_<uuid> id', PROJECT.uuidId],
  ['a number', 42], ['null', null],
])
row(world, 'TBP-BVA-02', 'refused names', 'create (and rename) with a name that is ' + BAD_NAMES.map(([l]) => l).join(', ') + ' is invalid-input field name; nothing is written', async (tb) => {
  const parent = await tb.createProject(FIXTURE.name('names'))
  const [before, mark] = [await snapshot(tb), await tb.noticeMark()]
  for (const [label, name] of BAD_NAMES) {
    refusedWith(await create(tb, { name, parent_project_id: parent.id }), CODE.invalidInput, field.name)
    refusedWith(await rename(tb, { id: parent.id, name }), CODE.invalidInput, field.name)
    await nothingChanged(tb, before, mark, label)
  }
})
const GOOD_NAMES = Object.freeze([
  ['1 code point', 'y', 'y'], ['200 code points', 'z'.repeat(PROJECT.nameMax), 'z'.repeat(PROJECT.nameMax)],
  ['200 emoji (400 UTF-16 units)', OWNER.emoji.repeat(PROJECT.nameMax), OWNER.emoji.repeat(PROJECT.nameMax)],
  ['padded with spaces', '  fbtest padded  ', 'fbtest padded'],
])
row(world, 'TBP-BVA-02', 'accepted names', 'create accepts a name of ' + GOOD_NAMES.map(([l]) => l).join(', ') + ' (stored trimmed) and its path is that name under the parent', async (tb) => {
  const parent = await tb.createProject(FIXTURE.name('names ok'))
  for (const [label, name, stored] of GOOD_NAMES) {
    const out = await create(tb, { name, parent_project_id: parent.id })
    assert.equal(out?.ok, true, label + ': ' + json(out))
    assert.deepEqual([out.project.name, out.project.project_path], [stored, pathOf(parent.name, stored)], label)
  }
})

// ================================================================= rename (ST) and its refusals (EP)
row(world, 'TBP-ST-01', 'rename', 'renaming a middle folder changes only its name: descendant paths follow, the task keeps id, version and project_id; the old path then misses with near matches and creates nothing; the ID still works; renaming to the same name is a no-op', async (tb) => {
  const names = [FIXTURE.name('top'), FIXTURE.name('middle'), FIXTURE.name('leaf')]
  const [a, b, c] = await tb.chain(names)
  const id = await tb.addOne(FIXTURE.title('renamed path'), {}, c.id)
  const before = await tb.task(id)
  const revision = (await tb.read()).revision
  const renamedName = FIXTURE.name('middle renamed')
  const out = await rename(tb, { id: b.id, name: renamedName })
  assert.equal(out?.ok, true, json(out))
  assert.deepEqual(out.project, { id: b.id, name: renamedName, parent_project_id: a.id, project_path: pathOf(names[0], renamedName) })
  assert.ok(out.revision > revision, 'a rename raises the revision')
  assert.equal((await tb.projects()).get(c.id).project_path, pathOf(names[0], renamedName, names[2]))
  const after = await tb.task(id)
  assert.deepEqual([after.id, after.version, after.project_id, after.project_path], [id, before.version, c.id, pathOf(names[0], renamedName, names[2])], json(after))
  const [snap, mark] = [await snapshot(tb), await tb.noticeMark()]
  const miss = await tb.tool(TOOL.add, { project: pathOf(...names), tasks: titled('old path') })
  refusedWith(miss, code.notFound, field.project)
  assert.ok((miss.near_matches ?? []).some((m) => m.id === b.id && m.project_path === pathOf(names[0], renamedName)), 'near matches are the children of the longest exact prefix: ' + json(miss.near_matches))
  await nothingChanged(tb, snap, mark, 'the obsolete path')
  assert.ok(await tb.addOne(FIXTURE.title('by id'), {}, c.id), 'the ID still selects the folder')
  const same = await rename(tb, { id: b.id, name: renamedName })
  const now = (await tb.read()).revision
  assert.deepEqual([same?.ok, same?.revision], [true, now], 'the same name is a no-op: ' + json(same))
})
row(world, 'TBP-EP-02', 'rename and action refusals', 'rename of an unknown id (PROJECT_NOT_FOUND id), with parent_project_id (invalid-input), to a sibling\'s name (PROJECT_NAME_TAKEN name); an unknown action, list with an extra key and create without a name are invalid-input; none writes', async (tb) => {
  const [p, c] = await tb.chain([FIXTURE.name('rename parent'), FIXTURE.name('rename child')])
  const sibling = await tb.createProject(FIXTURE.name('rename sibling'), p.id)
  const [before, mark] = [await snapshot(tb), await tb.noticeMark()]
  refusedWith(await rename(tb, { id: PROJECT.missingId, name: FIXTURE.name('x') }), code.notFound, field.id)
  refusedWith(await rename(tb, { id: c.id, name: FIXTURE.name('x'), parent_project_id: sibling.id }), CODE.invalidInput, field.parent)
  refusedWith(await rename(tb, { id: c.id, name: sibling.name }), code.nameTaken, field.name)
  refusedWith(await tb.project({ action: 'fbtest-move' }), CODE.invalidInput, field.action)
  refusedWith(await tb.project({ action: action.list, id: c.id }), CODE.invalidInput, field.id)
  refusedWith(await tb.project({ action: action.create }), CODE.invalidInput, field.name)
  await nothingChanged(tb, before, mark, 'refusals')
})

// ================================================================= taskboard_add's project (EP)
row(world, 'TBP-EP-03', 'add selectors', 'add by Project ID or exact path; null, "" or a number is invalid-input field project; a miss is PROJECT_NOT_FOUND with the children of the longest exact prefix (Home when none) and creates nothing; the batch is checked whole', async (tb) => {
  const [work, fishball] = await tb.chain([FIXTURE.name('Work'), FIXTURE.name('Fishball')])
  for (const project of [fishball.id, fishball.project_path]) {
    const out = await tb.ok(TOOL.add, { project, tasks: titled('selector') })
    assert.deepEqual([out.project, out.created[0].project_id], [{ id: fishball.id, project_path: fishball.project_path }, fishball.id], json(out))
  }
  const [before, mark] = [await snapshot(tb), await tb.noticeMark()]
  for (const project of [null, '', 42]) refusedWith(await tb.tool(TOOL.add, { project, tasks: titled('bad selector') }), CODE.invalidInput, field.project)
  const typo = await tb.tool(TOOL.add, { project: fishball.project_path.slice(0, -1), tasks: titled('typo') })
  refusedWith(typo, code.notFound, field.project)
  assert.deepEqual(typo.near_matches, [{ id: fishball.id, project_path: fishball.project_path }], 'the children of ' + work.project_path)
  const root = await tb.tool(TOOL.add, { project: FIXTURE.name('nowhere'), tasks: titled('root miss') })
  refusedWith(root, code.notFound, field.project)
  assert.ok(root.near_matches.some((m) => m.id === PROJECT.defaultId && m.project_path === PROJECT.defaultName) && root.near_matches.some((m) => m.id === work.id), 'Home\'s children: ' + json(root.near_matches))
  assert.ok(root.near_matches.every((m) => m.id !== fishball.id), 'only the children of Home')
  refusedWith(await tb.tool(TOOL.add, { project: PROJECT.missingId, tasks: titled('unknown id') }), code.notFound, field.project)
  refusedWith(await tb.tool(TOOL.add, { project: work.id, tasks: [...titled('batch ok'), { title: FIXTURE.title('batch done'), status: STATUS.done }] }), CODE.initialTodo)
  await nothingChanged(tb, before, mark, 'refused adds')
})

// ================================================================= the removed language (EP / DT over tool × key × value)
async function assertRemovedRefusals(tb, rows) {
  const [before, mark] = [await snapshot(tb), await tb.noticeMark()]
  for (const [label, call, expected] of rows) refusedWith(await call(), CODE.invalidInput, expected)
  await tb.quiet()
  await nothingChanged(tb, before, mark, 'removed keys')
}
row(world, 'TBP-DT-02', TOOL.add, 'taskboard_add refuses ' + REMOVED.add.map(([l]) => l).join(', ') + ' with invalid-input naming the field (tasks[1].<key> for an item); no task, revision or wake', async (tb) => {
  const project = (await tb.createProject(FIXTURE.name('removed add'))).id
  await assertRemovedRefusals(tb, REMOVED.add.map(([label, where, key, value]) => [label, () => tb.tool(TOOL.add, where === 'top'
    ? { project, [key]: value, tasks: titled(label) }
    : { project, tasks: [...titled(label), { title: FIXTURE.title(label), [key]: value }] }), where === 'top' ? key : REMOVED.itemField(1, key)]))
})
row(world, 'TBP-DT-02', TOOL.update, 'taskboard_update refuses ' + REMOVED.update.map(([l]) => l).join(', ') + ' beside a valid title, naming the field, before anything else (an unknown task too); the task is unchanged', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('removed update'))
  const title = FIXTURE.title('never written')
  await assertRemovedRefusals(tb, [
    ...REMOVED.update.map(([label, key, value]) => [label, () => tb.tool(TOOL.update, { id, title, [key]: value }), key]),
    ...REMOVED.update.map(([label, key, value]) => [label + ' of an unknown task', () => tb.tool(TOOL.update, { id: FIXTURE.oldId(998), [key]: value }), key]),
  ])
  assert.notEqual((await tb.task(id)).title, title)
})
row(world, 'TBP-DT-02', TOOL.read, 'taskboard_read refuses ' + REMOVED.read.map(([l]) => l).join(', ') + ', naming the field', async (tb) => {
  await assertRemovedRefusals(tb, REMOVED.read.map(([label, key, value]) => [label, () => tb.tool(TOOL.read, { [key]: value }), key]))
})

// ================================================================= moves (ST over the source status)
const WATCH_WRITE = Object.freeze({ instruction: 'Create a reusable hook which fires after another task is done', title: 'fbtest move watch', kind: 'taskDone' })
/** A watching task in `project`: a reusable taskDone hook authored once, armed on an open source task. */
async function watchingTask(tb, project) {
  const source = await inProgressUnattached(tb, 'move watch source')
  const id = await tb.addOne(FIXTURE.title('move watching'), {}, project)
  await tb.call('fakeWatchOutput', { output: { title: WATCH_WRITE.title, kind: WATCH_WRITE.kind } })
  const { hook } = await tb.ok(TOOL.writeWatchHook, { instruction: WATCH_WRITE.instruction })
  await tb.ok(TOOL.update, { id, status: STATUS.watching, watch: { hookId: hook.id, taskId: source } })
  return id
}
const MOVE_FROM = Object.freeze({
  todo: (tb, project) => openTask(tb, 'move todo', STATUS.todo, { project }),
  'in_progress (running)': async (tb, project) => {
    const id = await openTask(tb, 'move running', STATUS.inProgress, { project })
    const [{ sessionId }] = (await tb.task(id)).sessions
    await setWorker(tb, sessionId, { running: true })
    await tb.taskWhen(id, (t) => sessionOf(t, sessionId)?.state === SESSION_STATE.running, 'precondition: the session runs')
    return id
  },
  watching: watchingTask,
  blocked: (tb, project) => openTask(tb, 'move blocked', STATUS.blocked, { project }),
  awaiting_review: (tb, project) => openTask(tb, 'move review', STATUS.awaitingReview, { project }),
  done: (tb, project) => closedTask(tb, 'move done', STATUS.done, { project }),
  dropped: (tb, project) => closedTask(tb, 'move dropped', STATUS.dropped, { project }),
})
/** The facts a move must keep. */
const kept = (t) => ({ id: t.id, title: t.title, note: t.note, status: t.status, review: t.review ?? null, block: t.block ?? null, watch: t.watch ?? null, sessions: (t.sessions ?? []).map((s) => [s.bindingId, s.sessionId, s.state]) })
for (const [label, make] of Object.entries(MOVE_FROM)) {
  row(world, 'TBP-ST-02', label, 'moving a ' + label + ' task keeps its id, status, bindings, review, block and watch; only project_id and the version change; no session call, no notice; the counts move once; the same destination again is a no-op', async (tb) => {
    const [from, to] = [await tb.createProject(FIXTURE.name('move from')), await tb.createProject(FIXTURE.name('move to'))]
    const id = await make(tb, from.id)
    await tb.quiet()
    const before = await tb.task(id)
    const [mark, bridge] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const out = await tb.move(id, to.id)
    assert.equal(out?.ok, true, json(out))
    const after = await tb.task(id)
    assert.deepEqual(kept(after), kept(before), 'the move keeps the task\'s facts')
    assert.deepEqual([after.project_id, after.project_path, after.version], [to.id, to.project_path, before.version + 1], json(after))
    assert.deepEqual(await sessionOps(tb, bridge), [], 'no session_stop / session_release')
    await tb.quiet()
    assert.deepEqual((await tb.noticesOf(id, mark)).map((n) => [n.wake, n.text]), [], 'a move is no notice and no wake')
    const list = await tb.projects()
    assert.deepEqual([list.get(from.id).direct[before.status], list.get(to.id).direct[before.status]], [0, 1], 'the counts moved once')
    const revision = (await tb.read()).revision
    const again = await tb.move(id, to.id)
    assert.equal(again?.ok, true, json(again))
    assert.deepEqual([(await tb.task(id)).version, (await tb.read()).revision], [after.version, revision], 'the same destination is a no-op')
  })
}
row(world, 'TBP-DT-03', 'move + another field', 'a move combined with title, note, status, review, block or watch is invalid-input naming that field; a path or an unknown id as project_id is PROJECT_NOT_FOUND field project_id; nothing changes', async (tb) => {
  const to = await tb.createProject(FIXTURE.name('move refused'))
  const id = await tb.addOne(FIXTURE.title('move refused'))
  const before = await tb.task(id)
  const others = [['title', FIXTURE.title('x')], ['note', FIXTURE.title('x')], ['status', STATUS.dropped], ['review', AUTHORED.review], ['block', AUTHORED.block], ['watch', { hookId: 'fbtest', taskId: id }]]
  for (const [key, value] of others) refusedWith(await tb.move(id, to.id, { [key]: value }), CODE.invalidInput, key)
  for (const projectId of [to.project_path, PROJECT.missingId]) refusedWith(await tb.move(id, projectId), code.notFound, field.projectId)
  assert.deepEqual(await tb.task(id), before, 'the task is unchanged')
})
row(world, 'TBP-EP-04', 'one binding across Projects', 'a session bound to a live task in one Project cannot be attached to a task in another (SESSION_ALREADY_BOUND)', async (tb) => {
  const [a, b] = [await tb.createProject(FIXTURE.name('bound a')), await tb.createProject(FIXTURE.name('bound b'))]
  const first = await tb.addOne(FIXTURE.title('bound first'), {}, a.id)
  const second = await tb.addOne(FIXTURE.title('bound second'), {}, b.id)
  const s = await worker(tb)
  await tb.attach(first, s, TARGET.a.targetId)
  refusedWith(await tb.tool(TOOL.attach, { taskId: second, sessionId: s, target: TARGET.a.targetId }), CODE.alreadyBound)
  assert.deepEqual([(await tb.task(second)).status, (await tb.task(second)).sessions], [STATUS.todo, []])
})

// ================================================================= taskboard_read's project filter (EP)
row(world, 'TBP-EP-05', 'read by project', 'read {project} answers only the folder\'s direct tasks (closed included), intersected with taskIds, with scope {project, direct, subtree}; memos, targets and hooks equal the whole read; every TaskView names project_id and project_path; a miss is PROJECT_NOT_FOUND', async (tb) => {
  const [a, child] = await tb.chain([FIXTURE.name('read a'), FIXTURE.name('read child')])
  const open = await tb.addOne(FIXTURE.title('read open'), {}, a.id)
  const closed = await closedTask(tb, 'read closed', STATUS.dropped, { project: a.id })
  const nested = await tb.addOne(FIXTURE.title('read nested'), {}, child.id)
  const elsewhere = await tb.addOne(FIXTURE.title('read default'))
  await tb.tool(TOOL.memo, { text: FIXTURE.memo })
  const whole = await tb.read()
  const scoped = await tb.ok(TOOL.read, { project: a.id })
  assert.deepEqual(scoped.tasks.map((t) => t.id).sort(), [open, closed].sort())
  assert.deepEqual(scoped.scope, { project: { id: a.id, project_path: a.project_path }, direct: counts({ todo: 1, dropped: 1 }), subtree: counts({ todo: 2, dropped: 1 }) })
  for (const key of ['memos', 'targets', 'watchHooks', 'unassigned']) assert.deepEqual(scoped[key], whole[key], key + ' are unaffected by the filter')
  assert.deepEqual((await tb.ok(TOOL.read, { project: a.project_path, taskIds: [open, nested] })).tasks.map((t) => t.id), [open], 'taskIds intersect the folder')
  assert.deepEqual((await tb.ok(TOOL.read, { project: child.project_path })).tasks.map((t) => t.id), [nested])
  for (const [id, p] of [[open, a], [nested, child], [elsewhere, DEFAULT_DESTINATION]]) {
    const t = whole.tasks.find((x) => x.id === id)
    assert.deepEqual([t.project_id, t.project_path], [p.id, p.project_path], json(t))
  }
  refusedWith(await tb.tool(TOOL.read, { project: FIXTURE.name('read nowhere') }), code.notFound, field.project)
})

// ================================================================= the board view and its frame (EP)
row(world, 'TBP-EP-06', 'board view', 'creating an empty folder raises the revision and publishes one more fishball-taskboard frame whose board lists it; the view has defaultProjectId, projects and home (every task by status), and no progress, parentId or subtasks key anywhere', async (tb) => {
  assert.ok(await tb.call('coreWatch', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic }), 'the topic offers onChange')
  const before = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
  const p = await tb.createProject(FIXTURE.name('empty frame'))
  assert.ok(await until(async () => (await tb.call('coreWatchCount', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })) > 0, WAIT.untilMs, WAIT.pollMs), 'the topic notified a change')
  const frame = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
  assert.equal(frame.managerSessionId, tb.manager)
  assert.ok(frame.board.revision > before.board.revision, 'a new revision')
  assert.deepEqual(frame.board.projects.find((x) => x.id === p.id)?.subtree, zero(), 'the empty folder is in the frame')
  await tb.addOne(FIXTURE.title('view task'), {}, p.id)
  const board = await tb.board()
  assert.equal(board.defaultProjectId, PROJECT.defaultId)
  assert.deepEqual(board.home, counts(Object.fromEntries(Object.values(STATUS).map((s) => [s, board.tasks.filter((t) => t.status === s).length]))), 'home counts every task on the board')
  const keys = keysDeep(board)
  assert.deepEqual(REMOVED.keys.filter((k) => keys.has(k)), [], 'no removed key in the view')
})

// ================================================================= the guide and the tool descriptions (EP)
row(world, 'TBP-EP-07', 'guide', 'the manager\'s fishball-taskboard section carries the Projects sentence verbatim; neither it nor the descriptions of taskboard_add / _read / _update / _project teach subtasks, parentId, progress or children', async (tb) => {
  const section = (await tb.call('promptSections', { sessionId: tb.manager })).find((x) => x.name === OWNER.guideSection)
  assert.ok(section?.text.includes(GUIDE_V3.projects), 'the Projects sentence: ' + section?.text)
  const texts = [['guide', section.text], ...await Promise.all([TOOL.add, TOOL.read, TOOL.update, TOOL.project].map(async (name) => [name, await tb.call('toolDescription', { sessionId: tb.manager, name })]))]
  for (const [name, text] of texts) {
    assert.ok(typeof text === 'string' && text.length > 0, name + ' is described')
    for (const pattern of GUIDE_V3.gone) assert.ok(!pattern.test(text), name + ' no longer says ' + pattern + ': ' + text)
  }
})