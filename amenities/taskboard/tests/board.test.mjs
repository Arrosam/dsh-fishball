// System rows of the board (C §3, §3.1, §4): tools only in the manager's scope, attach and its verification refusals
// (R3-P1-3: an earlier or partial inventory never authorizes attach or review filing), the host-derived in_progress
// (running forces and locks it, unknown locks it), detach and release, the owner's zone, the withdrawn routes and the
// manager guide. The manual status table is status-table.test.mjs. One booted DSH with the fake core; see
// system/USE-CASES.md (TBS-*).
import assert from 'node:assert/strict'
import { APPROVE, AUTHORED, BOARD_EXTRA_KEYS, CLOSING, CODE, FIXTURE, INVENTORY, NTW, OWNER, ROUTE, ROUTINE, RUN_ROWS, SESSION_STATE, STATUS, TARGET, TOOL, TOOLS, WITHDRAWN } from './system/constants.mjs'
import { inputs, listPage, refused, refusedWith, row, sessionOf, setWorker, statusChange, worker } from './system/cases.mjs'
import { unchanged } from './system/owner.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-board')
const READ_KEYS = Object.freeze(['memos', 'ok', 'paused', 'revision', 'targets', 'tasks', 'timeZone'])
const NOT_TODO = Object.freeze([STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped])
const sameRevision = async (tb, before) => assert.equal((await tb.read()).revision, before, 'a refused write changes no revision')
const stateIs = (sessionId, state) => (t) => sessionOf(t, sessionId)?.state === state
const sorted = (list) => [...list].sort()
const add = (tb, label) => tb.addOne(FIXTURE.title(label))
/**
 * ST31: a session lock refuses every manual change of the in_progress task but closing with `code`, allowed [done,
 * dropped]; `running`, when given, is the running session the refusal names.
 */
async function assertLocked(tb, id, code, targets, running) {
  await inputs(targets.map((to) => ['→ ' + to, to]), async (label, to) => {
    const out = await tb.tool(TOOL.update, statusChange(id, to))
    refused(out, code, { taskId: id, from: STATUS.inProgress, to })
    assert.deepEqual(sorted(out.allowed), sorted(CLOSING), 'allowed: ' + json(out.allowed))
    if (running !== undefined) assert.deepEqual((out.sessions ?? []).map((x) => x.sessionId), [running])
  })
}

row(world, 'TBS-EP-01', 'scope', '(updated, TBP3) the board tools, taskboard_project, taskboard_procedure and taskboard_step included, are visible in the Fishball manager\'s scope and in no other DSH session', async (tb) => {
  for (const [sessionId, visible] of [[tb.manager, true], [await tb.session(), false]]) {
    assert.deepEqual(await tb.call('visibleTools', { sessionId, names: TOOLS }), Object.fromEntries(TOOLS.map((n) => [n, visible])))
  }
})
row(world, 'TBS-EP-02', 'read', '(updated, TBP3) taskboard_read answers the contract members; GET board adds updater, defaultProjectId, projects, home and procedures; neither has a reviews list; without a routine wake.reason equals wake.state', async (tb) => {
  const id = await add(tb, 'plain')
  const [read, board] = [await tb.read(), await tb.board()]
  for (const key of READ_KEYS) assert.ok(Object.hasOwn(read, key), 'read has ' + key + ': ' + json(Object.keys(read)))
  for (const key of [...READ_KEYS, ...BOARD_EXTRA_KEYS]) assert.ok(Object.hasOwn(board, key), 'GET board has ' + key)
  // C §3 (e72c10de): no review queue, so neither view carries a reviews list.
  for (const view of [read, board]) assert.ok(!Object.hasOwn(view, WITHDRAWN.readKey), json(Object.keys(view)))
  const { wake } = read.tasks.find((t) => t.id === id)
  assert.equal(wake?.reason, wake?.state, json(wake))
})
row(world, 'TBS-EP-03', 'initial status', 'taskboard_add with initial status ' + NOT_TODO.join(' / ') + ' is refused INITIAL_STATUS_MUST_BE_TODO and writes nothing; with todo (or none) it creates todo tasks at version 1', async (tb) => {
  await inputs(NOT_TODO.map((status) => [status]), async (status) => {
    const before = (await tb.read()).revision
    refused(await tb.tool(TOOL.add, { tasks: [{ title: FIXTURE.title('initial'), status }] }), CODE.initialTodo)
    await sameRevision(tb, before)
  })
  const { created } = await tb.ok(TOOL.add, { tasks: [{ title: FIXTURE.title('explicit'), status: STATUS.todo }, { title: FIXTURE.title('implicit') }] })
  for (const c of created) { const t = await tb.task(c.id); assert.deepEqual([t.status, t.version], [STATUS.todo, 1]) }
})

// ---------------------------------------------------------------- attach
row(world, 'TBS-UC-01', 'attach todo', 'a verified attach of an idle session to a todo task records the binding and moves the task to in_progress in one revision; target may be the target name, or omitted when exactly one target is connected', async (tb) => {
  const id = await add(tb, 'attach')
  const s = await worker(tb)
  const before = (await tb.read()).revision
  const out = await tb.attach(id, s, TARGET.a.targetId)
  assert.deepEqual([out.revision, out.from, out.to, out.sessionState, typeof out.bindingId], [before + 1, STATUS.todo, STATUS.inProgress, SESSION_STATE.idle, 'string'], json(out))
  const task = await tb.task(id)
  const entry = sessionOf(task, s)
  assert.deepEqual([task.status, entry?.bindingId, entry?.targetId, entry?.endpointEpoch], [STATUS.inProgress, out.bindingId, TARGET.a.targetId, TARGET.a.endpointEpoch])
  for (const target of [TARGET.a.name, undefined]) assert.equal((await tb.attach(await add(tb, 'by ' + target), await worker(tb), target)).to, STATUS.inProgress)
})
row(world, 'TBS-UC-02', 'one binding', 'attaching an active pair again is a no-op (same bindingId, the task unchanged); another task\'s claim of the session is refused SESSION_ALREADY_BOUND (that task stays todo, no revision); detach closes the binding without rewinding the status (closed: true, then false); the session may then go to the other task with a new binding', async (tb) => {
  const [a, b] = [await add(tb, 'first claim'), await add(tb, 'second claim')]
  const s = await worker(tb)
  const first = await tb.attach(a, s, TARGET.a.targetId)
  const before = await tb.task(a)
  assert.equal((await tb.attach(a, s, TARGET.a.targetId)).bindingId, first.bindingId, 'the retry keeps the binding')
  const retried = await tb.task(a)
  assert.deepEqual([retried.version, retried.sessions], [before.version, before.sessions])
  const revision = (await tb.read()).revision
  refused(await tb.tool(TOOL.attach, { taskId: b, sessionId: s, target: TARGET.a.targetId }), CODE.alreadyBound)
  assert.deepEqual([(await tb.task(b)).status, (await tb.task(b)).sessions], [STATUS.todo, []], 'the rival claim is atomic')
  await sameRevision(tb, revision)
  assert.equal((await tb.ok(TOOL.detach, { taskId: a, bindingId: first.bindingId })).closed, true)
  assert.deepEqual([(await tb.task(a)).status, (await tb.task(a)).sessions], [STATUS.inProgress, []], 'detach never rewinds')
  assert.equal((await tb.ok(TOOL.detach, { taskId: a, bindingId: first.bindingId })).closed, false)
  assert.notEqual((await tb.attach(b, s, TARGET.a.targetId)).bindingId, first.bindingId, 'a new binding')
})
/** [label, the targets to publish (none: unchanged), the session to attach, the target argument, the refusal]. */
const REFUSED_ATTACH = Object.freeze([
  ['an unlisted session', null, () => FIXTURE.remoteSession(), TARGET.a.targetId, CODE.notManaged],
  ['a target that is not connected', [connected(TARGET.a), failed(TARGET.b)], (s) => s, TARGET.b.targetId, CODE.targetUnavailable],
  ['target omitted with two connected', [connected(TARGET.a), connected(TARGET.b)], (s) => s, undefined, CODE.targetAmbiguous],
])
row(world, 'TBS-EP-04', 'refused attach', 'attach of ' + REFUSED_ATTACH.map(([label, , , , code]) => label + ' is refused ' + code).join('; ') + ': no binding, the task stays todo, no revision', async (tb) => {
  await inputs(REFUSED_ATTACH, async (label, targets, session, target, code) => {
    const id = await add(tb, 'refused attach')
    const s = await worker(tb)
    if (targets) await tb.call('coreTargets', { targets })
    const before = (await tb.read()).revision
    refused(await tb.tool(TOOL.attach, { taskId: id, sessionId: session(s), ...(target === undefined ? {} : { target }) }), code)
    const task = await tb.task(id)
    assert.deepEqual([task.status, task.sessions.length], [STATUS.todo, 0])
    await sameRevision(tb, before)
  })
})

// R3-P1-3 (the review of 2026-12-06; C §2 "Session state", §3 Attach): what an earlier read saw is history; only a fresh
// read proves a session is managed here. Left out of a shorter list it is not managed; left out of a full page it is
// unverifiable (TARGET_UNAVAILABLE, field sessionId); it never stays "idle" on the strength of the old read.
/** BVA at the page size: [label, sessions listed without the absent one, the refusal]. */
const OMITTED = Object.freeze([
  ['99 listed (a complete list)', INVENTORY.pageLimit - 1, CODE.notManaged],
  ['100 listed (a full page)', INVENTORY.pageLimit, CODE.targetUnavailable],
])
row(world, 'R3-P1-3:', 'attach', 'a session seen idle by a verified read, then left out of ' + OMITTED.map(([label, , code]) => label + ': ' + code).join('; ') + ' (field sessionId); no binding, the task stays todo, no revision', async (tb) => {
  await inputs(OMITTED, async (label, count, code) => {
    const id = await add(tb, 'stale inventory attach')
    const [s, beside] = [await worker(tb), await worker(tb)]
    await tb.attach(await add(tb, 'stale inventory beside'), beside, TARGET.a.targetId)
    const seen = (await tb.read()).unassigned.find((u) => u.sessionId === s)
    assert.equal(seen?.state, SESSION_STATE.idle, 'precondition: the session was seen idle: ' + json(seen))
    const page = await listPage(tb, count, [beside])
    try {
      const revision = (await tb.read()).revision
      refusedWith(await tb.tool(TOOL.attach, { taskId: id, sessionId: s, target: TARGET.a.targetId }), code, 'sessionId')
      const task = await tb.task(id)
      assert.deepEqual([task.status, task.sessions, (await tb.read()).revision], [STATUS.todo, [], revision], json(task))
    } finally { await page.restore() }
  })
})
row(world, 'R3-P1-3:', 'review, 100 listed (a full page)', 'an attached idle session left out of a full page reads unknown after a fresh read, so filing the review is refused SESSION_STATE_UNKNOWN; nothing changes', async (tb) => {
  const id = await add(tb, 'stale inventory review')
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  const page = await listPage(tb, INVENTORY.pageLimit)
  try {
    // A verified attach of a session on that page: a fresh read has seen it.
    await tb.attach(await add(tb, 'stale inventory fresh read'), page.ids[0], TARGET.a.targetId)
    const [before, revision] = [await tb.task(id), (await tb.read()).revision]
    assert.equal(sessionOf(before, s)?.state, SESSION_STATE.unknown, 'not verified idle by the old read: ' + json(before.sessions))
    refused(await tb.tool(TOOL.update, statusChange(id, STATUS.awaitingReview)), CODE.stateUnknown, { taskId: id, from: STATUS.inProgress, to: STATUS.awaitingReview })
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, (await tb.read()).revision], [STATUS.inProgress, before.version, revision], json(after))
  } finally { await page.restore() }
})

// ---------------------------------------------------------------- host-derived in_progress
row(world, 'TBS-ST-02', 'running lock', '(updated, ST31) another session attached to a blocked task records the binding only (to = blocked); when it runs it forces the task in_progress, and while it runs every manual change but closing is SESSIONS_STILL_RUNNING naming it (allowed [done, dropped]); stopped, the task stays in_progress and may leave', async (tb) => {
  const id = await add(tb, 'running')
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.update, statusChange(id, STATUS.blocked))
  const s = await worker(tb)
  const out = await tb.attach(id, s, TARGET.a.targetId)
  assert.deepEqual([out.from, out.to], [STATUS.blocked, STATUS.blocked], json(out))
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(id, (t) => t.status === STATUS.inProgress && stateIs(s, SESSION_STATE.running)(t), 'running forces in_progress')
  await assertLocked(tb, id, CODE.stillRunning, [STATUS.blocked, STATUS.awaitingReview, STATUS.todo], s)
  await setWorker(tb, s, { running: false })
  const idle = await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'the session is idle again')
  assert.equal(idle.status, STATUS.inProgress, 'stopping never rewinds the status')
  refused(await tb.tool(TOOL.update, { id, status: STATUS.todo }), CODE.notAllowed)
  assert.equal((await tb.ok(TOOL.update, { id, status: STATUS.done })).task.status, STATUS.done)
})
row(world, 'TBS-DT-02', 'running by subagents', 'RUN: ' + RUN_ROWS.map((r) => r.label + ' → ' + r.state).join('; ') + ': attach and taskboard_read report that state, and the attach starts the todo task either way', async (tb) => {
  await inputs(RUN_ROWS.map((r) => [r.label, r]), async (label, r) => {
    const id = await add(tb, 'run state')
    const s = await worker(tb, { running: r.running, runningSubagents: r.runningSubagents })
    assert.equal((await tb.attach(id, s, TARGET.a.targetId)).sessionState, r.state, 'attach sessionState')
    const t = await tb.taskWhen(id, stateIs(s, r.state), 'taskboard_read reports ' + r.state)
    assert.equal(t.status, STATUS.inProgress, 'attaching starts a todo task either way (rule 3)')
  })
})
row(world, 'TBS-ST-03', 'unknown lock', 'a disconnected target makes the session unknown: every manual change but closing is SESSION_STATE_UNKNOWN (allowed [done, dropped]), nothing switches; after detach it may leave', async (tb) => {
  const id = await add(tb, 'unknown')
  const s = await worker(tb)
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  assert.equal((await tb.taskWhen(id, stateIs(s, SESSION_STATE.unknown), 'the session is unknown')).status, STATUS.inProgress)
  await assertLocked(tb, id, CODE.stateUnknown, [STATUS.blocked, STATUS.todo])
  assert.equal((await tb.ok(TOOL.detach, { taskId: id, bindingId })).closed, true)
  assert.equal((await tb.ok(TOOL.update, statusChange(id, STATUS.blocked))).task.status, STATUS.blocked)
})
row(world, 'TBS-ST-05', 'release', 'a session the managed-sessions read no longer lists is released: its binding closes, the status stays', async (tb) => {
  const id = await add(tb, 'release')
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { gone: true })
  assert.equal((await tb.taskWhen(id, (x) => sessionOf(x, s) === undefined, 'the binding is closed')).status, STATUS.inProgress)
})
row(world, 'TBS-ST-06', 'direct', '(updated, ST31) Fishball\'s in_progress → awaiting_review / blocked with an idle session applies at once (the revision rises, the task\'s version once); the read and the board agree on the review card', async (tb) => {
  await inputs([[STATUS.awaitingReview], [STATUS.blocked]], async (status) => {
    const id = await add(tb, 'direct ' + status)
    await tb.attach(id, await worker(tb), TARGET.a.targetId)
    const [before, version] = [(await tb.read()).revision, (await tb.task(id)).version]
    const out = await tb.ok(TOOL.update, statusChange(id, status))
    assert.ok(out.revision > before, 'revision rises: ' + json(out))
    assert.deepEqual([out.task?.status, (await tb.task(id)).version], [status, version + 1], json(out))
    for (const view of [await tb.read(), await tb.board()]) {
      const card = view.tasks.find((t) => t.id === id).review
      if (status === STATUS.blocked) { assert.equal(card, undefined); continue }
      assert.ok(card?.id, 'the review is addressable')
      assert.deepEqual([card.whatToReview, card.howToVerify], [AUTHORED.review.whatToReview, AUTHORED.review.howToVerify])
    }
  })
})

// ---------------------------------------------------------------- the owner's routes and Fishball's guide
row(world, 'TBS-EP-06', 'tz', 'GET board?tz=<valid IANA> stores the owner\'s zone; an invalid one is not stored', async (tb) => {
  assert.equal((await tb.board('?' + ROUTE.tzParam + '=' + encodeURIComponent(FIXTURE.tz))).timeZone, FIXTURE.tz)
  await tb.get(ROUTE.board + '?' + ROUTE.tzParam + '=' + encodeURIComponent(FIXTURE.badTz))
  assert.equal((await tb.board()).timeZone, FIXTURE.tz)
})
// The lead's requirements of 2026-11-30, A 2 (Edit mode and routines withdrawn) and e72c10de (no review queue).
row(world, 'TBO-EP-21', 'withdrawn routes', 'the withdrawn whole-board save (a legal todo → dropped), routine route (a valid daily routine) and review route (a confirm) answer non-2xx and change nothing', async (tb) => {
  const id = await add(tb, 'withdrawn')
  const before = await tb.read()
  const { version, title } = before.tasks.find((t) => t.id === id)
  await inputs([
    ['POST board', ROUTE.board, { baseRevision: before.revision, tasks: [{ id, title, status: STATUS.dropped }], memos: [] }],
    ['POST routine', ROUTE.routine, { taskId: id, expectedVersion: version, routine: { maxWakesPerDay: ROUTINE.oneADay, unlimited: true } }],
    ['POST review', WITHDRAWN.reviewRoute, { reviewId: WITHDRAWN.reviewId, decision: WITHDRAWN.decision }],
  ], async (label, route, body) => {
    const r = await tb.post(route, body)
    assert.ok(!ROUTE.success(r.status), 'not a write: ' + r.status + ' ' + r.text)
    await unchanged(tb, before, id)
  })
  assert.equal((await tb.task(id)).routine ?? null, null, 'no routine set')
})
const sectionOf = async (tb, sessionId) => (await tb.call('promptSections', { sessionId })).find((s) => s.name === OWNER.guideSection)
// G, AP and NTW / PW (the user, 2026-12-02, 2026-12-05): the guide's facts, the Approve line and the wake lines.
row(world, 'TBO-EP-31', 'guide', '(updated, PW) only the manager\'s system prompt has the "fishball-taskboard" section: it names taskboard_read, quotes, id and title, drop and reopen; holds the Approve line verbatim; says "' + NTW.guide.wakes + '", "' + NTW.guide.persistent + '…" and "' + NTW.guide.reopen + '"; the old "' + NTW.guide.oldWakes + '" and "' + NTW.guide.oldReopen + '" are gone', async (tb) => {
  const text = (await sectionOf(tb, tb.manager))?.text ?? ''
  assert.deepEqual(OWNER.guide.filter(([, pattern]) => !pattern.test(text)).map(([what]) => what), [], 'the guide: ' + text)
  assert.ok(text.split('\n').some((l) => l.trim() === APPROVE.guideLine), 'the Approve line: ' + text)
  for (const line of [NTW.guide.wakes, NTW.guide.persistent, NTW.guide.reopen]) assert.ok(text.includes(line), 'the line "' + line + '": ' + text)
  for (const line of [NTW.guide.oldWakes, NTW.guide.oldReopen]) assert.ok(!text.includes(line), 'no old line "' + line + '": ' + text)
  assert.equal(await sectionOf(tb, await tb.session()), undefined, 'another session has no such section')
})
