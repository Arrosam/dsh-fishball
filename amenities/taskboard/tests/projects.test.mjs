// V3 Projects through the manager tools (docs/design/taskboard-v3/README.md; the lead's contract of 2026-12-04): create,
// rename, list, add by project, the removed task-tree language, moves, the read filter, the board view and the guide.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { CODE, DEFAULT_DESTINATION, FAKE_CORE, FIXTURE, GUIDE_V3, OWNER, PROJECT, REMOVED, SESSION_STATE, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { inProgressUnattached, inputs, keysDeep, refusedWith, row, sessionOf, setWorker, sortedKeys } from './system/cases.mjs'
import { closedTask, openTask, sessionOps, unchanged } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-projects')
const { action, code, field } = PROJECT
const pathOf = (...names) => names.join(PROJECT.separator)
/** All seven status counts, `byStatus` over zero. */
const counts = (byStatus = {}) => ({ ...Object.fromEntries(Object.values(STATUS).map((s) => [s, 0])), ...byStatus })
const create = (tb, args) => tb.project({ action: action.create, ...args })
const rename = (tb, args) => tb.project({ action: action.rename, ...args })
const titled = (label) => [{ title: FIXTURE.title(label) }]
const snapshot = async (tb) => ({ ...(await tb.read()), projectCount: (await tb.projects()).size, mark: await tb.noticeMark() })
/** A refused call changed nothing: the same revision, project and task counts, and no new notice. */
async function nothingChanged(tb, before, why) {
  await unchanged(tb, before)
  assert.deepEqual([(await tb.read()).tasks.length, (await tb.projects()).size, await tb.noticeMark()], [before.tasks.length, before.projectCount, before.mark], why)
}

row(world, 'TBP-BVA-01', 'Default and a deep chain', 'the list starts with the reserved Default Project (an add without project lands there); a chain of ' + PROJECT.deepLevels + ' levels (beyond the old depth five) is created empty and listed in preorder; a task added by exact path counts directly at the deepest level and in every subtree, the same in the board view', async (tb) => {
  const [first] = (await tb.ok(TOOL.project, { action: action.list })).projects
  assert.deepEqual([first.id, first.name, first.parent_project_id, first.project_path, sortedKeys(first), sortedKeys(first.subtree)], [PROJECT.defaultId, PROJECT.defaultName, null, PROJECT.defaultName, PROJECT.entryKeys, sortedKeys(counts())])
  assert.deepEqual((await tb.ok(TOOL.add, { tasks: titled('omitted project') })).project, DEFAULT_DESTINATION)
  const names = Array.from({ length: PROJECT.deepLevels }, (_, i) => FIXTURE.name('level ' + (i + 1)))
  const revision = (await tb.read()).revision
  const chain = await tb.chain(names)
  chain.forEach((p, i) => assert.deepEqual([p.id.startsWith(PROJECT.idPrefix), p.name, p.parent_project_id, p.project_path], [true, names[i], i ? chain[i - 1].id : null, pathOf(...names.slice(0, i + 1))], json(p)))
  assert.ok((await tb.read()).revision > revision, 'creating folders raises the revision')
  const deepest = chain.at(-1)
  const added = await tb.ok(TOOL.add, { project: deepest.project_path, tasks: titled('deep') })
  assert.deepEqual([added.project, added.created[0].project_id], [{ id: deepest.id, project_path: deepest.project_path }, deepest.id])
  const list = await tb.projects()
  const order = [...list.keys()]
  const board = await tb.board()
  chain.forEach((p, i) => {
    const e = list.get(p.id)
    assert.deepEqual([e.subtree, e.direct, board.projects.find((x) => x.id === p.id)], [counts({ todo: 1 }), i === chain.length - 1 ? counts({ todo: 1 }) : counts(), e], p.project_path)
    if (i) assert.ok(order.indexOf(p.id) > order.indexOf(chain[i - 1].id), 'preorder')
  })
  assert.equal(board.defaultProjectId, PROJECT.defaultId)
})

// One refusal per code; accepted variants; a name bound pair (200 / 201 code points) and one refusal per name rule.
row(world, 'TBP-DT-01', 'create and names', 'create: a missing parent is PROJECT_NOT_FOUND, an NFD spelling of an NFC sibling PROJECT_NAME_TAKEN (no partial write); the same name in another branch and a case variant are accepted; a name that is blank, 201 code points, has a slash, is "..", a p_<uuid> id or a number is invalid-input on create and rename; 1 code point, 200 emoji (400 UTF-16 units) and a padded name (stored trimmed) are accepted', async (tb) => {
  const p = await tb.createProject(FIXTURE.name('names'))
  const [nfc, shared, work] = [FIXTURE.name(PROJECT.nfc), FIXTURE.name('shared'), FIXTURE.name('Work')]
  for (const name of [nfc, shared, work]) await tb.createProject(name, p.id)
  const other = await tb.createProject(FIXTURE.name('branch two'))
  await inputs([
    ['missing parent', { name: FIXTURE.name('orphan'), parent_project_id: PROJECT.missingId }, [code.notFound, field.parent]],
    ['NFD spelling of an NFC sibling', { name: nfc.replace(PROJECT.nfc, PROJECT.nfd), parent_project_id: p.id }, [code.nameTaken, field.name]],
    ...[['blank', '   '], ['201 code points', 'x'.repeat(PROJECT.nameMax + 1)], ['a slash', 'fbtest a/b'], ['two dots', '..'], ['a p_<uuid> id', PROJECT.uuidId], ['a number', 42]]
      .map(([label, name]) => [label, { name, parent_project_id: p.id }, [CODE.invalidInput, field.name]]),
  ], async (label, args, refusal) => {
    const before = await snapshot(tb)
    refusedWith(await create(tb, args), ...refusal)
    if (refusal[0] === CODE.invalidInput) refusedWith(await rename(tb, { id: p.id, name: args.name }), ...refusal)
    await nothingChanged(tb, before, label)
  })
  await inputs([
    ['the same name in another branch', shared, other], ['a case variant of a sibling', work.toLowerCase(), p], ['1 code point', 'y', p],
    ['200 emoji', OWNER.emoji.repeat(PROJECT.nameMax), p], ['padded', '  fbtest padded  ', p, 'fbtest padded'],
  ], async (label, name, parent, stored = name) => {
    const out = await create(tb, { name, parent_project_id: parent.id })
    assert.deepEqual([out?.ok, out?.project?.name, out?.project?.project_path], [true, stored, pathOf(parent.name, stored)], json(out))
  })
})

row(world, 'TBP-ST-01', 'rename', 'renaming a middle folder changes only its name: descendant paths follow, the task keeps id, version and project_id; the old path misses with near matches and creates nothing; the ID still works; the same name again is a no-op; an unknown id, a parent_project_id, a sibling\'s name or an unknown action are refused', async (tb) => {
  const names = [FIXTURE.name('top'), FIXTURE.name('middle'), FIXTURE.name('leaf')]
  const [a, b, c] = await tb.chain(names)
  const sibling = await tb.createProject(FIXTURE.name('rename sibling'), a.id)
  const id = await tb.addOne(FIXTURE.title('renamed path'), {}, c.id)
  const [before, revision, renamed] = [await tb.task(id), (await tb.read()).revision, FIXTURE.name('middle renamed')]
  const out = await rename(tb, { id: b.id, name: renamed })
  assert.deepEqual([out?.project, out?.revision > revision], [{ id: b.id, name: renamed, parent_project_id: a.id, project_path: pathOf(names[0], renamed) }, true], json(out))
  const after = await tb.task(id)
  assert.deepEqual([after.id, after.version, after.project_id, after.project_path], [id, before.version, c.id, pathOf(names[0], renamed, names[2])])
  const snap = await snapshot(tb)
  const miss = await tb.tool(TOOL.add, { project: pathOf(...names), tasks: titled('old path') })
  refusedWith(miss, code.notFound, field.project)
  assert.ok((miss.near_matches ?? []).some((m) => m.id === b.id), 'near matches: the children of the longest exact prefix: ' + json(miss.near_matches))
  refusedWith(await rename(tb, { id: PROJECT.missingId, name: FIXTURE.name('x') }), code.notFound, field.id)
  refusedWith(await rename(tb, { id: c.id, name: FIXTURE.name('x'), parent_project_id: a.id }), CODE.invalidInput, field.parent)
  refusedWith(await rename(tb, { id: b.id, name: sibling.name }), code.nameTaken, field.name)
  refusedWith(await tb.project({ action: 'fbtest-move' }), CODE.invalidInput, field.action)
  await nothingChanged(tb, snap, 'refusals')
  assert.ok(await tb.addOne(FIXTURE.title('by id'), {}, c.id), 'the ID still selects the folder')
  const now = (await tb.read()).revision
  assert.deepEqual((({ ok, revision }) => [ok, revision])(await rename(tb, { id: b.id, name: renamed })), [true, now], 'the same name is a no-op')
})

row(world, 'TBP-EP-03', 'add selectors', 'add by Project ID or exact path; null is invalid-input field project; a miss is PROJECT_NOT_FOUND with the children of the longest exact prefix (Home when none); a batch with one bad item is refused whole; nothing is written', async (tb) => {
  const [work, fishball] = await tb.chain([FIXTURE.name('Work'), FIXTURE.name('Fishball')])
  for (const project of [fishball.id, fishball.project_path]) assert.equal((await tb.ok(TOOL.add, { project, tasks: titled('selector') })).created[0].project_id, fishball.id)
  const before = await snapshot(tb)
  refusedWith(await tb.tool(TOOL.add, { project: null, tasks: titled('bad selector') }), CODE.invalidInput, field.project)
  const typo = await tb.tool(TOOL.add, { project: fishball.project_path.slice(0, -1), tasks: titled('typo') })
  refusedWith(typo, code.notFound, field.project)
  assert.deepEqual(typo.near_matches, [{ id: fishball.id, project_path: fishball.project_path }])
  const root = (await tb.tool(TOOL.add, { project: FIXTURE.name('nowhere'), tasks: titled('root miss') })).near_matches ?? []
  assert.ok(root.some((m) => m.id === PROJECT.defaultId) && root.some((m) => m.id === work.id) && root.every((m) => m.id !== fishball.id), 'Home\'s children: ' + json(root))
  refusedWith(await tb.tool(TOOL.add, { project: work.id, tasks: [...titled('batch ok'), { title: FIXTURE.title('batch done'), status: STATUS.done }] }), CODE.initialTodo)
  await nothingChanged(tb, before, 'refused adds')
})

row(world, 'TBP-DT-02', 'removed keys', 'taskboard_add (top and tasks[1]), taskboard_update (beside a valid title, an unknown task too) and taskboard_read refuse ' + REMOVED.keys.join(' / ') + ' with invalid-input naming the field; nothing is written and nothing wakes', async (tb) => {
  const project = (await tb.createProject(FIXTURE.name('removed add'))).id
  const id = await tb.addOne(FIXTURE.title('removed update'))
  const title = FIXTURE.title('never written')
  const before = await snapshot(tb)
  await inputs(REMOVED.keys.flatMap((key) => {
    const value = REMOVED.values[key]
    return [
      ['add ' + key, () => tb.tool(TOOL.add, { project, [key]: value, tasks: titled(key) }), key],
      ['add tasks[1].' + key, () => tb.tool(TOOL.add, { project, tasks: [...titled(key), { title: FIXTURE.title(key), [key]: value }] }), REMOVED.itemField(1, key)],
      ['update ' + key, () => tb.tool(TOOL.update, { id, title, [key]: value }), key],
      ['update of an unknown task ' + key, () => tb.tool(TOOL.update, { id: FIXTURE.oldId(998), [key]: value }), key],
      ['read ' + key, () => tb.tool(TOOL.read, { [key]: value }), key],
    ]
  }), async (label, call, expected) => refusedWith(await call(), CODE.invalidInput, expected))
  await tb.quiet()
  await nothingChanged(tb, before, 'removed keys')
})

/** A watching task in `project`: a reusable taskDone hook authored once, armed on an open source task. */
async function watchingTask(tb, project) {
  const source = await inProgressUnattached(tb, 'move watch source')
  const id = await tb.addOne(FIXTURE.title('move watching'), {}, project)
  await tb.call('fakeWatchOutput', { output: { title: 'fbtest move watch', kind: 'taskDone' } })
  const { hook } = await tb.ok(TOOL.writeWatchHook, { instruction: 'Create a reusable hook which fires after another task is done' })
  await tb.ok(TOOL.update, { id, status: STATUS.watching, watch: { hookId: hook.id, taskId: source } })
  return id
}
async function runningTask(tb, project) {
  const id = await openTask(tb, 'move running', STATUS.inProgress, { project })
  const [{ sessionId }] = (await tb.task(id)).sessions
  await setWorker(tb, sessionId, { running: true })
  await tb.taskWhen(id, (t) => sessionOf(t, sessionId)?.state === SESSION_STATE.running, 'precondition: the session runs')
  return id
}
/** The facts a move must keep. */
const kept = (t) => ({ id: t.id, title: t.title, note: t.note, status: t.status, review: t.review ?? null, block: t.block ?? null, watch: t.watch ?? null, sessions: (t.sessions ?? []).map((s) => [s.bindingId, s.sessionId, s.state]) })
row(world, 'TBP-ST-02', 'moves', 'moving an in_progress (running), watching, blocked or done task keeps its facts (status, bindings, block, watch); only project_id and the version change; no session call, no notice; the counts move once; the same destination again is a no-op; a move with another field is invalid-input naming it, a path as project_id PROJECT_NOT_FOUND', async (tb) => {
  await inputs([
    ['in_progress (running)', runningTask], ['watching', watchingTask],
    ['blocked', (tb, project) => openTask(tb, 'move blocked', STATUS.blocked, { project })], ['done', (tb, project) => closedTask(tb, 'move done', STATUS.done, { project })],
  ], async (label, make) => {
    const [from, to] = [await tb.createProject(FIXTURE.name('move from')), await tb.createProject(FIXTURE.name('move to'))]
    const id = await make(tb, from.id)
    await tb.quiet()
    const [before, mark, bridge] = [await tb.task(id), await tb.noticeMark(), await tb.call('coreBridgeCount')]
    assert.equal((await tb.move(id, to.id))?.ok, true)
    const after = await tb.task(id)
    assert.deepEqual([kept(after), after.project_id, after.project_path, after.version, await sessionOps(tb, bridge)], [kept(before), to.id, to.project_path, before.version + 1, []])
    await tb.quiet()
    const list = await tb.projects()
    assert.deepEqual([await tb.noticesOf(id, mark), list.get(from.id).direct[before.status], list.get(to.id).direct[before.status]], [[], 0, 1])
    const revision = (await tb.read()).revision
    assert.equal((await tb.move(id, to.id))?.ok, true)
    assert.deepEqual([(await tb.task(id)).version, (await tb.read()).revision], [after.version, revision], 'the same destination is a no-op')
  })
  const to = await tb.createProject(FIXTURE.name('move refused'))
  const id = await tb.addOne(FIXTURE.title('move refused'))
  const before = await tb.task(id)
  refusedWith(await tb.move(id, to.id, { status: STATUS.dropped }), CODE.invalidInput, field.status)
  refusedWith(await tb.move(id, to.project_path), code.notFound, field.projectId)
  assert.deepEqual(await tb.task(id), before)
})

row(world, 'TBP-EP-05', 'read by project', 'read {project} answers the folder\'s direct tasks (closed included), intersected with taskIds, with scope {project, direct, subtree}; memos, targets and hooks equal the whole read; every TaskView names project_id and project_path; a miss is PROJECT_NOT_FOUND', async (tb) => {
  const [a, child] = await tb.chain([FIXTURE.name('read a'), FIXTURE.name('read child')])
  const open = await tb.addOne(FIXTURE.title('read open'), {}, a.id)
  const closed = await closedTask(tb, 'read closed', STATUS.dropped, { project: a.id })
  const nested = await tb.addOne(FIXTURE.title('read nested'), {}, child.id)
  const elsewhere = await tb.addOne(FIXTURE.title('read default'))
  await tb.tool(TOOL.memo, { text: FIXTURE.memo })
  const whole = await tb.read()
  const scoped = await tb.ok(TOOL.read, { project: a.id })
  assert.deepEqual([scoped.tasks.map((t) => t.id).sort(), scoped.scope], [[open, closed].sort(), { project: { id: a.id, project_path: a.project_path }, direct: counts({ todo: 1, dropped: 1 }), subtree: counts({ todo: 2, dropped: 1 }) }])
  for (const key of ['memos', 'targets', 'watchHooks', 'unassigned']) assert.deepEqual(scoped[key], whole[key], key)
  assert.deepEqual((await tb.ok(TOOL.read, { project: a.project_path, taskIds: [open, nested] })).tasks.map((t) => t.id), [open], 'taskIds intersect the folder')
  for (const [id, p] of [[open, a], [nested, child], [elsewhere, DEFAULT_DESTINATION]]) {
    const t = whole.tasks.find((x) => x.id === id)
    assert.deepEqual([t.project_id, t.project_path], [p.id, p.project_path])
  }
  refusedWith(await tb.tool(TOOL.read, { project: FIXTURE.name('read nowhere') }), code.notFound, field.project)
})

row(world, 'TBP-EP-06', 'board view and guide', 'an empty folder publishes one more fishball-taskboard frame listing it; the view has home (every task by status) and no removed key anywhere; the guide carries the Projects sentence and neither it nor the add / read / update / project descriptions teach subtasks, parentId, progress or children', async (tb) => {
  assert.ok(await tb.call('coreWatch', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic }), 'the topic offers onChange')
  const before = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
  const p = await tb.createProject(FIXTURE.name('empty frame'))
  assert.ok(await until(async () => (await tb.call('coreWatchCount', { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic })) > 0, WAIT.untilMs, WAIT.pollMs), 'the topic notified a change')
  const frame = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
  assert.deepEqual([frame.managerSessionId, frame.board.revision > before.board.revision, frame.board.projects.find((x) => x.id === p.id)?.subtree], [tb.manager, true, counts()])
  const board = await tb.board()
  assert.deepEqual(board.home, counts(Object.fromEntries(Object.values(STATUS).map((s) => [s, board.tasks.filter((t) => t.status === s).length]))))
  assert.deepEqual(REMOVED.keys.filter((k) => keysDeep(board).has(k)), [], 'no removed key in the view')
  const section = (await tb.call('promptSections', { sessionId: tb.manager })).find((x) => x.name === OWNER.guideSection)
  assert.ok(section?.text.includes(GUIDE_V3.projects), 'the Projects sentence')
  for (const [name, text] of [['guide', section.text], ...await Promise.all([TOOL.add, TOOL.read, TOOL.update, TOOL.project].map(async (name) => [name, await tb.call('toolDescription', { sessionId: tb.manager, name })]))]) {
    assert.ok(text?.length > 0 && GUIDE_V3.gone.every((pattern) => !pattern.test(text)), name + ': ' + text)
  }
})
