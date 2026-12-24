// Empty-board next steps, the round's state machine (the lead's requirements of 2026-12-22, SUG 1–5, 9–11): what empties the
// board, one request per round after 3 s of an empty board, archive, late answers and withdrawn sources (restarts, an older
// board and failed writes: suggestions-restart). State transitions, decision tables, boundary values; the fake model counts every request.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { CODE, FAKE_CORE, FIXTURE, KIND, PROJECT, ROUTE, STATUS, TOOL, WAIT } from './system/constants.mjs'
import { inputs, keysDeep, worker } from './system/cases.mjs'
import { reviewTask } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { archiveRoute, createSettledProject, entryOf, renameRoute, unarchiveRoute } from './ps1/system-helpers.mjs'
import { SUG, SUG_WAIT } from './suggestions/names.mjs'
import {
  SUG_WORLD, answerOf, callCount, callsWhen, close, epochOf, getSuggestions, heldRound, memo, oneOf, openTask, pickOf, projectSettled, round, settled, shown, slot,
  stillCalls, stored, storedWhen, suggestRow, taskSlot, titlesOf,
} from './suggestions/world.mjs'

const world = sharedWorld('tb-suggest', SUG_WORLD)
const { phase: PHASE, stored: STORED, source: SOURCE, kind: KINDS } = SUG
/** The page's view once it reads `phase` in round `epoch` and the board has stored that (archive and restore reach it through core). */
async function shownWhen(tb, epoch, phase) {
  let view
  assert.ok(await until(async () => { view = await shown(tb); return view.epoch === epoch && view.phase === phase && (phase !== PHASE.active || (await stored(tb)).phase === STORED.active) }, WAIT.untilMs, WAIT.pollMs), phase + ' in round ' + epoch + ': ' + json(view))
}
const okRoute = (r) => { assert.equal(r.status, ROUTE.status.ok, r.text); return r.json }

suggestRow(world, 'TBNS-ST-01', 'fresh board', 'SUG 3: a brand-new empty board reads none with no items and makes no request', async (tb) => {
  assert.equal((await shown(tb)).phase, PHASE.none)
  await stillCalls(tb, 0, 0, 'no request for a board that was never emptied')
  assert.equal((await shown(tb)).phase, PHASE.none)
})

/** [label, make(tb) → id of the one open task, the status that closes it]. */
const OPEN = Object.freeze([
  ['in_progress', async (tb) => (await openTask(tb, 'alone')).id, STATUS.done],
  ['blocked', (tb) => tb.addBlocked(FIXTURE.title('alone')), STATUS.done],
  ['awaiting_review', (tb) => reviewTask(tb, 'alone'), STATUS.dropped],
  ['watching', (tb) => tb.addOne(FIXTURE.title('alone'), { kind: KIND.watching }), STATUS.dropped],
])
suggestRow(world, 'TBNS-DT-01', 'open statuses', 'SUG 1, 2: with exactly one task left, ' + OPEN.map(([l]) => l).join(' / ') + ' alone keeps the board non-empty (active, the same epoch, no request); closing it is the non-zero → zero edge: epoch + 1 and loading', async (tb) => {
  await inputs(OPEN, async (_label, make, closing) => {
    const mate = await openTask(tb, 'mate')
    const id = await make(tb)
    const [epoch, from] = [await epochOf(tb), await callCount(tb)]
    await close(tb, mate.id)
    await stillCalls(tb, from, 0, 'one open task is left')
    assert.deepEqual(await shown(tb), { ok: true, epoch, phase: PHASE.active, items: [] })
    await close(tb, id, closing)
    assert.deepEqual(await shown(tb), { ok: true, epoch: epoch + 1, phase: PHASE.loading, items: [] })
  })
})
suggestRow(world, 'TBNS-DT-02', 'zero → zero', 'SUG 1, 2: done and dropped tasks, a memo and an unassigned session do not count: the board empties beside them; a memo added, a done task dropped and a session listed afterwards start no round and no second request', async (tb) => {
  await memo(tb, FIXTURE.title('memo'))
  await worker(tb)
  const other = await openTask(tb, 'other')
  await close(tb, other.id)
  const { task, record, from } = await round(tb, oneOf('fbtest keep going'))
  assert.equal(record.phase, PHASE.ready, json(record))
  await memo(tb, FIXTURE.title('later memo'))
  await close(tb, other.id, STATUS.dropped)
  await worker(tb)
  await stillCalls(tb, from, 1, 'still the one request')
  assert.deepEqual([(await stored(tb)).epoch, (await stored(tb)).phase, (await tb.task(task.id)).status], [record.epoch, PHASE.ready, STATUS.done])
})

suggestRow(world, 'TBNS-BVA-01', 'three seconds', 'SUG 4: the request comes only once the board has stayed empty for ' + SUG.emptyMs + ' ms (loading meanwhile), once, however often pages in either language read it before, during and after the call', async (tb) => {
  const task = await openTask(tb, 'delay')
  await tb.call('judgeAnswers', { answers: [{ script: [{ text: oneOf('fbtest once')(task) }], hold: true }] })
  const from = await callCount(tb)
  const readMany = () => Promise.all(['en', 'zh', 'en', 'zh'].map((lang) => shown(tb, { lang })))
  const before = Date.now()
  await close(tb, task.id)
  const after = Date.now()
  for (const view of await readMany()) assert.equal(view.phase, PHASE.loading)
  const [call] = await callsWhen(tb, from, 1)
  assert.ok(call.at >= before + SUG.emptyMs && call.at <= after + SUG.emptyMs + SUG_WAIT.slackMs, 'asked ' + (call.at - before) + ' ms after the board emptied')
  for (const view of await readMany()) assert.equal(view.phase, PHASE.loading)
  await tb.call('judgeRelease')
  await settled(tb, await epochOf(tb))
  for (const view of await readMany()) assert.deepEqual(titlesOf(view), ['fbtest once'])
  await stillCalls(tb, from, 1, 'reads never ask')
})
suggestRow(world, 'TBNS-ST-02', '1 → 0 → 1 → 0', 'SUG 2, 4: two emptyings within the delay are two rounds and one request, ' + SUG.emptyMs + ' ms after the last one', async (tb) => {
  const first = await openTask(tb, 'flip one')
  const [epoch, from] = [await epochOf(tb), await callCount(tb)]
  await close(tb, first.id)
  const second = await openTask(tb, 'flip two')
  assert.equal((await stored(tb)).phase, STORED.active)
  await tb.call('judgeAnswers', { answers: [oneOf('fbtest last round')(second)] })
  const last = Date.now()
  await close(tb, second.id)
  const record = await settled(tb, epoch + 2)
  assert.equal(record.phase, PHASE.ready, json(record))
  const [call] = await callsWhen(tb, from, 1)
  assert.ok(call.at >= last + SUG.emptyMs, 'counted from the last emptying: ' + (call.at - last))
  await stillCalls(tb, from, 1, 'the first round never asks')
})
suggestRow(world, 'TBNS-ST-03', 'late answer', 'SUG 5: a task appearing while the request is in flight ends the round at once (active, no items) and aborts the request; its late answer is dropped, and the next round shows only its own', async (tb) => {
  const held = await heldRound(tb, oneOf('fbtest late'))
  const next = await openTask(tb, 'interrupts')
  assert.deepEqual(await shown(tb), { ok: true, epoch: held.epoch, phase: PHASE.active, items: [] })
  assert.ok(await until(async () => (await callsWhen(tb, held.from, 1))[0].aborted, WAIT.untilMs, WAIT.pollMs), 'the request was aborted')
  await tb.call('judgeRelease')
  await tb.quiet()
  assert.equal((await shown(tb)).phase, PHASE.active, 'the late answer changes nothing')
  await tb.call('judgeAnswers', { answers: [oneOf('fbtest own')(next)] })
  await close(tb, next.id)
  await settled(tb, held.epoch + 1)
  assert.deepEqual(titlesOf(await shown(tb)), ['fbtest own'])
})

suggestRow(world, 'TBNS-ST-04', 'archive', 'SUG 1, 2, 5, 7: archiving the last Project with open work (in DSH\'s own session list: the board refuses it) empties the board (epoch + 1); a descendant only below an archived ancestor is out too, and nothing archived is sent; restoring it makes the board active and aborts the request in flight', async (tb) => {
  const visible = await openTask(tb, 'visible')
  const parent = await createSettledProject(tb, FIXTURE.name('next archived'))
  const child = await createSettledProject(tb, FIXTURE.name('next child'), parent.id)
  const hidden = [await openTask(tb, 'archived done', {}, parent.id), await openTask(tb, 'child done', {}, child.id)]
  for (const task of hidden) await close(tb, task.id)
  const [open, childOpen] = [await openTask(tb, 'archived open', {}, parent.id), await openTask(tb, 'child open', {}, child.id)]
  await close(tb, visible.id)
  const [epoch, from] = [await epochOf(tb), await callCount(tb)]
  await tb.call('judgeAnswers', { answers: [answerOf(pickOf('fbtest visible work', taskSlot(visible)))] })
  const { projectSessionId: sessionId } = await entryOf(tb, parent.id)
  const archiveParent = () => tb.call('corePs1ArchiveSession', { sessionId })
  await archiveParent()
  await shownWhen(tb, epoch + 1, PHASE.loading)
  assert.equal((await entryOf(tb, child.id)).archived, false, 'precondition: the child itself is not archived')
  await settled(tb, epoch + 1)
  const [call] = await callsWhen(tb, from, 1)
  for (const text of [...hidden, open, childOpen].map((t) => t.title).concat(parent.name, child.name)) assert.ok(!call.user.includes(text), 'not sent: ' + text)
  assert.deepEqual(titlesOf(await shown(tb)), ['fbtest visible work'])
  okRoute(await unarchiveRoute(tb, { projectId: parent.id }))
  await shownWhen(tb, epoch + 1, PHASE.active)
  await tb.call('judgeAnswers', { answers: [{ script: [{ text: answerOf() }], hold: true }] })
  const second = await callCount(tb)
  await archiveParent()
  await callsWhen(tb, second, 1)
  okRoute(await unarchiveRoute(tb, { projectId: parent.id }))
  assert.ok(await until(async () => (await callsWhen(tb, second, 1))[0].aborted, WAIT.untilMs, WAIT.pollMs), 'restoring aborts the request')
  await shownWhen(tb, epoch + 2, PHASE.active)
  for (const task of [open, childOpen]) await close(tb, task.id)
  for (const { id } of [child, parent]) okRoute(await archiveRoute(tb, { projectId: id }))
})

suggestRow(world, 'TBNS-ST-09', 'archive unread', 'SUG 1, 2, 5: with no page reading, archiving the last open Project in DSH\'s own session list (the board\'s route refuses open work) still asks once, and restoring it by the route or there ends the round and aborts the request in flight', async (tb) => {
  const visible = await openTask(tb, 'visible')
  const project = await createSettledProject(tb, FIXTURE.name('next native'))
  const open = await openTask(tb, 'native open', {}, project.id)
  await close(tb, visible.id)
  const { projectSessionId: sessionId } = await entryOf(tb, project.id)
  await inputs([
    ['restored by the route', async () => okRoute(await unarchiveRoute(tb, { projectId: project.id }))],
    ['restored in DSH\'s session list', () => tb.call('sugNativeUnarchive', { sessionId })],
  ], async (_label, restore) => {
    const [epoch, from] = [await epochOf(tb), await callCount(tb)]
    await tb.call('judgeAnswers', { answers: [{ script: [{ text: answerOf() }], hold: true }] })
    await tb.call('corePs1ArchiveSession', { sessionId })
    await callsWhen(tb, from, 1)
    await restore()
    await storedWhen(tb, (s) => s.epoch === epoch + 1 && s.phase === STORED.active, 'the restored task ends the round')
    assert.ok(await until(async () => (await callsWhen(tb, from, 1))[0].aborted, WAIT.untilMs, WAIT.pollMs), 'the request was aborted')
  })
  await close(tb, open.id)
  okRoute(await archiveRoute(tb, { projectId: project.id }))
})

suggestRow(world, 'TBNS-EP-01', 'labels', 'SUG 8, 9: a ready answer lists {index, title, source {kind, id, project}}: for a task the name of the Project it is in, for a Project its own, for a memo none, and no `name` anywhere; whatever name the model wrote is ignored', async (tb) => {
  const project = await createSettledProject(tb, FIXTURE.name('next label'))
  const text = FIXTURE.title('label memo')
  const { id: memoId } = await memo(tb, text)
  const invented = { project: 'fbtest invented', name: 'fbtest invented', source: { kind: KINDS.project, name: 'fbtest invented' } }
  const first = await round(tb, (task) => answerOf(pickOf('fbtest a', taskSlot(task), invented), pickOf('fbtest b', slot(SOURCE.memo, text), invented)))
  assert.deepEqual((await shown(tb)).items, [
    { index: 0, title: 'fbtest a', source: { kind: KINDS.task, id: first.task.id, project: PROJECT.defaultName } },
    { index: 1, title: 'fbtest b', source: { kind: KINDS.memo, id: memoId } },
  ])
  const inProject = await openTask(tb, 'label in project', {}, project.id)
  await close(tb, inProject.id)
  // The Project emptied too and asks for itself first: the next scripted answer is the board's.
  await projectSettled(tb, project.id)
  await round(tb, answerOf(pickOf('fbtest c', slot(SOURCE.project, project.name), invented), pickOf('fbtest d', taskSlot(inProject), invented)))
  assert.deepEqual((await shown(tb)).items.map((item) => item.source), [
    { kind: KINDS.project, id: project.id, project: project.name }, { kind: KINDS.task, id: inProject.id, project: project.name },
  ])
  okRoute(await archiveRoute(tb, { projectId: project.id }))
})
suggestRow(world, 'TBNS-DT-03', 'sources change after the answer', 'SUG 10: a read withdraws an item whose memo was edited or deleted, whose task changed, whose Project was renamed or archived; the other item stays; with none left it reads none; the round keeps its epoch and never asks again', async (tb) => {
  const project = await createSettledProject(tb, FIXTURE.name('next source'))
  const text = FIXTURE.title('source memo')
  const { id: memoId } = await memo(tb, text)
  const kept = await openTask(tb, 'kept source')
  await close(tb, kept.id)
  const edit = async () => { await tb.ok(TOOL.memo, { id: memoId, text: FIXTURE.title('edited memo') }) }
  const renamed = FIXTURE.name('next renamed')
  await inputs([
    ['memo edited', slot(SOURCE.memo, text), edit],
    ['memo deleted', undefined, () => tb.ok(TOOL.memo, { id: memoId, delete: true })],
    ['Project renamed', slot(SOURCE.project, project.name), async () => okRoute(await renameRoute(tb, { projectId: project.id, name: renamed }))],
    ['Project archived', slot(SOURCE.project, renamed), async () => okRoute(await archiveRoute(tb, { projectId: project.id }))],
    ['task dropped', taskSlot(kept), () => close(tb, kept.id, STATUS.dropped)],
  ], async (_label, source, change) => {
    const cited = source ?? slot(SOURCE.memo, (await tb.read()).memos.find((m) => m.id === memoId).text)
    const { task, record, from } = await round(tb, (own) => answerOf(pickOf('fbtest gone', cited), pickOf('fbtest stays', taskSlot(own))))
    assert.deepEqual(titlesOf(await shown(tb)), ['fbtest gone', 'fbtest stays'], 'precondition: both shown: ' + json([record, await callsWhen(tb, from, 1)]))
    await change()
    assert.deepEqual([(await shown(tb)).epoch, titlesOf(await shown(tb))], [record.epoch, ['fbtest stays']])
    await close(tb, task.id, STATUS.dropped)
    assert.deepEqual(await shown(tb), { ok: true, epoch: record.epoch, phase: PHASE.none, items: [] })
    assert.equal(await callCount(tb), from + 1, 'nothing is generated again')
  })
})
suggestRow(world, 'TBNS-ST-05', 'sources change before the answer', 'SUG 10: a memo edited while the request is in flight: the item citing it is withdrawn when the answer lands and the other one kept; an answer citing only it settles as none', async (tb) => {
  await inputs([['beside a task', true], ['alone', false]], async (_label, beside) => {
    const text = FIXTURE.title('in flight memo')
    const { id } = await memo(tb, text)
    const cites = pickOf('fbtest stale', slot(SOURCE.memo, text))
    const { epoch } = await heldRound(tb, (task) => (beside ? answerOf(cites, pickOf('fbtest valid', taskSlot(task))) : answerOf(cites)))
    await tb.ok(TOOL.memo, { id, text: FIXTURE.title('edited in flight') })
    await tb.call('judgeRelease')
    await settled(tb, epoch)
    const view = await shown(tb)
    assert.deepEqual([view.phase, titlesOf(view)], beside ? [PHASE.ready, ['fbtest valid']] : [PHASE.none, []])
  })
})

suggestRow(world, 'TBNS-DT-04', 'who may read', 'server interface: without a sessionId, with another session\'s or an unknown one the route answers 409 not-manager and nothing else; a Project session\'s (PNS interface) reads its own Project alone, here none, never the board\'s suggestions', async (tb) => {
  const project = await createSettledProject(tb, FIXTURE.name('next reader'))
  await round(tb, oneOf('fbtest private'))
  await inputs([
    ['missing', null], ['empty', ''], ['another session', await tb.session()], ['unknown', 'session-fbtest-nobody'],
  ], async (_label, sessionId) => {
    const r = await getSuggestions(tb, { sessionId })
    assert.deepEqual([r.status, r.json?.ok, r.json?.code, r.text.includes('fbtest private')], [ROUTE.status.conflict, false, SUG.notManager, false], r.text)
  })
  const own = await shown(tb, { sessionId: (await entryOf(tb, project.id)).projectSessionId })
  assert.deepEqual([own.phase, own.items], [PHASE.none, []])
  okRoute(await archiveRoute(tb, { projectId: project.id }))
})
suggestRow(world, 'TBNS-UC-01', 'isolation', 'SUG 7, 11: from the emptied board to the shown answer the board\'s revision, tasks and sessions, main\'s session log, prompt sections and notices stay as they were, and page listeners are told when it lands; neither the record nor its text is in taskboard_read, the board route, the page frame, a Project\'s read or main\'s prompt', async (tb) => {
  const project = await createSettledProject(tb, FIXTURE.name('next isolated'))
  const facts = async () => {
    const view = await tb.read()
    return {
      revision: view.revision, tasks: view.tasks.map((t) => [t.id, t.version]), sessions: (await tb.call('sessions')).sort(),
      log: await tb.call('eventTypes', { sessionId: tb.manager }), prompt: await tb.call('promptSections', { sessionId: tb.manager }), notices: await tb.noticeMark(),
    }
  }
  const title = 'fbtest isolated suggestion'
  const { epoch } = await heldRound(tb, oneOf(title))
  await tb.quiet()
  const before = await facts()
  const topic = { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic }
  assert.ok(await tb.call('coreWatch', topic), 'precondition: the page topic offers onChange')
  await tb.call('judgeRelease')
  await settled(tb, epoch)
  assert.deepEqual(titlesOf(await shown(tb)), [title])
  assert.ok(await tb.call('coreWatchCount', topic) > 0, 'the page is told to read again')
  assert.deepEqual(await facts(), before)
  const views = {
    read: await tb.read(), route: await tb.board(), frame: await tb.call('coreFrame', { topic: FAKE_CORE.topic }),
    project: await tb.tool(TOOL.read, {}, await tb.projectSession(project.id)),
    prompt: [await tb.call('promptSections', { sessionId: tb.manager }), await tb.call('promptContexts', { sessionId: tb.manager })],
  }
  for (const [name, view] of Object.entries(views)) assert.deepEqual([keysDeep(view).has('suggestions'), json(view).includes(title)], [false, false], name)
  okRoute(await archiveRoute(tb, { projectId: project.id }))
})

const inert = sharedWorld('tb-suggest-inert', { ...SUG_WORLD, core: false })
caseTest('TBNS-EP-02', 'no core', 'server interface: without a core the route answers 503 board-unavailable', { timeout: WAIT.testMs }, async () => {
  const r = await getSuggestions(await inert(), { sessionId: 'session-fbtest-any' })
  assert.deepEqual([r.status, r.json?.code], [ROUTE.status.unavailable, CODE.unavailable], r.text)
})
