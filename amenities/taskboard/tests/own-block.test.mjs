/**
 * B03 "A task may only block itself with one explicit wait" (split task B03, DESIGN §41.1 B03; docs/plugins/fishball-taskboard.md
 * Roles "Own block" and "Authored blocks"): the lead's requirements of 2026-12-18. Written from the requirements alone (no
 * product source of the new operation read); techniques: EP, BVA, decision tables and state transitions, each named on
 * its case. Two harnesses: the system world (a real DSH with this package and the fake core offering registerSetup,
 * registerTaskSetup, taskTools with the S02 guard and taskPort) for the acceptance rows, and the v4 unit harness (the
 * board's real service, store and scheduler with an injected clock) driving the task table's own entries for the exact
 * boundaries (now, now + 1 ms, 500/501 code points) and the hook resolution.
 *
 * Case matrix (measured input → observation points → expected result):
 * B03-1 (acceptance B03-1; ST in_progress → blocked → unlocked) A's task Session: a time hook at the caller's now and in
 *   the past → invalid-input block.hook.at, nothing written; reason "等窗口开放" with a near-future ISO +13:00 instant →
 *   {ok, task} only, task = taskboard_read_own's card: blocked, same reason and instant, block id "block:…", version + 1,
 *   an "in_progress → blocked" activity line; the hook unlocks in place once its time passes.
 * B03-2 (acceptance B03-2; DT) A waits on unfinished B → only A's record changes in the stored board, no notice names A
 *   while pending; A on itself, A on a done task, then B (blocked) waiting on A (mutual) → refused, nothing written.
 * B03-3 (acceptance B03-3; EP invalid) whitespace reason, missing hook, a hook array, a time hook with a dependency field,
 *   the outer taskId of B (impersonation), no taskId → refused; A's version, activity, wake and notices unchanged.
 * B03-4 (tools) A's declaration {taskId, block, expectedVersion?}; a task sees exactly taskboard_read_own,
 *   taskboard_block_own and (since L02) taskboard_submit_own, main the ten tools and no own tool; taskTools.register
 *   names exactly those three.
 * B03-5 (BVA reason) '' / blank / non-string / missing / 501 code points refused block.reason; 1 and 500 code points
 *   (astral characters, surrounded by blanks) accepted and stored trimmed.
 * B03-6 (BVA/EP time) at now, now − 1, ISO of now, no offset, date only, malformed, nonexistent dates, a fractional ms
 *   → refused block.hook.at; now + 1 ms (integer and ISO Z) and an ISO +13:00 instant accepted, stored as epoch ms.
 * B03-7 (DT shape) block not a record, extra block key, hook missing / null / array / string → block; userFeedback,
 *   unknown or missing kind, a time hook with taskId, a dependency hook with at → block.hook; outer extra keys status,
 *   id, note, hooks → invalid-input naming the key (done/dropped status: refused on status).
 * B03-8 (DT dependency) unknown, non-string, empty, done or fired-watching target → block.hook.taskId; self, direct and
 *   indirect cycles → DEPENDENCY_CYCLE block.hook.taskId; a chain without A and an armed watching task accepted.
 * B03-9 (ST card state) stale expectedVersion (v − 1, v + 1) → stale; the read version accepted; done / dropped card
 *   → TASK_CLOSED taskId; a running work session → SESSIONS_STILL_RUNNING; awaiting_review →
 *   STATUS_TRANSITION_NOT_ALLOWED; a blocked (and an unlocked) card re-blocks with a new hook, no unlockedAt.
 * B03-10 (ST resolution) pending time / dependency hooks: no wake entry for A across a stop; the time passing, the
 *   target done and an armed watching target firing each unlock A in place (blocked, unlockedAt, resolution).
 * B03-11 (the owner, 2026-12-18; ST pending → answered) main blocks A on a userFeedback question: A's own block with a
 *   valid time or dependency hook, a userFeedback hook or an invalid block → OWNER_QUESTION_PENDING taskId, nothing
 *   written (block id, version, activity, wake, notices) and the question still listed; the owner answers → A's own
 *   time block succeeds.
 * B03-12 (EP) a host-held waiting_for_owner block (a waiting worker) is no owner question: A's own valid time block
 *   succeeds ({ok, task} = the own read) and the stored block carries the new trimmed reason and the hook.
 * B03-13 (DT check order) card lookup (stale, TASK_CLOSED) → OWNER_QUESTION_PENDING → hook kind (block.hook) → the
 *   status table, block shape, reason, time, dependency and cycle; the entry guard (task-not-owned, extra key) first.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { inputs, row, worker } from './system/cases.mjs'
import { FAKE_CORE, FIXTURE, STATUS, TARGET, TOOL, TOOLS } from './system/constants.mjs'
import { whenBlocked } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { BLOCK, HOOK_DEF, REVIEW, SESSION_STATE, WAKE, WATCH_STATE, v4World } from './v4-support.mjs'

// The table module imports DSH's own packages (peers), so it is imported bound to the current DSH like the row.
const { taskEntries } = await importBound(path.join(import.meta.dirname, '..', 'src', 'task-entries.js'))

/** The B03 oracle (the lead's requirements; docs Roles "Own block", "Authored blocks"). */
const B03 = Object.freeze({
  tool: 'taskboard_block_own', read: 'taskboard_read_own', submit: 'taskboard_submit_own',
  /** A02: the task table's fourth entry, the own watch of a watching task. */
  watch: 'taskboard_watch_own',
  /** B06: the task table's fifth entry, the own ordered requirement addition. */
  append: 'taskboard_append_own',
  /** U12: the task table's report entry, the task's own latest report. */
  report: 'taskboard_report_own',
  /** PS1-WORKER (2026-12-22): the task's request to its manager. */
  ask: 'taskboard_ask_project',
  /** G1 (2026-12-23): the task's give-up. */
  giveUp: 'taskboard_give_up_own',
  /** B07: the task table's sixth entry, the restricted own step sharing main's taskboard_step name. */
  step: 'taskboard_step',
  parameters: Object.freeze(['block', 'expectedVersion', 'taskId']), required: 'taskId', optional: 'expectedVersion',
  code: Object.freeze({
    invalidInput: 'invalid-input', cycle: 'DEPENDENCY_CYCLE', stale: 'stale', closed: 'TASK_CLOSED', selfClose: 'SELF_CLOSE_NOT_ALLOWED',
    required: 'task-id-required', notOwned: 'task-not-owned', stillRunning: 'SESSIONS_STILL_RUNNING', notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
    /** The owner's decision of 2026-12-18: a task may not replace main's still-unanswered userFeedback block. */
    ownerQuestion: 'OWNER_QUESTION_PENDING',
  }),
  field: Object.freeze({
    block: 'block', hook: 'block.hook', reason: 'block.reason', at: 'block.hook.at', dependsOn: 'block.hook.taskId',
    expectedVersion: 'expectedVersion', taskId: 'taskId', status: 'status',
  }),
  kind: Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' }),
  blockIdPrefix: 'block:', reasonMax: 500,
  answerKeys: Object.freeze(['ok', 'task']),
  /** B02's board shell: none of it in an own answer. */
  shell: Object.freeze(['revision', 'managerSessionId', 'timeZone', 'now', 'paused', 'updater', 'targets', 'unassigned', 'unfinished', 'memos', 'watchHooks', 'defaultProjectId', 'projects', 'procedures', 'home', 'scope', 'tasks']),
  /** The activity line of a status change (the board's existing "<from> → <to>"). */
  statusLine: (from, to) => from + ' → ' + to,
})
/** Test data and harness switches only. */
const DATA = Object.freeze({
  worldEnv: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' }),
  reason: '等窗口开放', otherReason: 'fbtest b03 wait for B',
  session: Object.freeze({ prefix: 'session-fbtest-b03-' }), callId: 'fbtest-b03-call',
  hourMs: 3_600_000, minuteMs: 60_000, pastMs: 60_000,
  /** System world: how far ahead the unlocking time hook lies (long enough for the write to arrive first). */
  unlockMs: 4_000,
  offset: Object.freeze({ text: '+13:00', ms: 13 * 3_600_000 }),
  /** An astral character: one code point, two UTF-16 units. */
  astral: '😀',
  turnText: 'fbtest b03 turn',
  unknownTask: FIXTURE.oldId(3),
  /** Main's userFeedback block on A and the owner's answer (the board's feedback waiting source). */
  feedback: Object.freeze({ source: 'fishball-taskboard:feedback', reason: 'fbtest b03 ask the owner', question: 'fbtest b03 may A go ahead?', option: 'fbtest b03 yes', custom: 'fbtest b03 go' }),
})

/** The instant `ms` as ISO 8601 with DATA.offset (e.g. 2026-12-24T13:00:00.000+13:00). */
const isoWithOffset = (ms) => new Date(ms + DATA.offset.ms).toISOString().replace('Z', DATA.offset.text)
/** Any instant representation (epoch ms or ISO) as epoch ms. */
const instant = (value) => new Date(value).getTime()
const timeHook = (at) => ({ kind: B03.kind.time, at })
const dependencyHook = (taskId) => ({ kind: B03.kind.dependency, taskId })
const statusLines = (task, from, to) => (task?.activity ?? []).filter((a) => String(a.text ?? '').includes(B03.statusLine(from, to))).length
/**
 * The board document without `id`'s record and activity, the revision and the wake bookkeeping: what A's write may not
 * touch. Wake state is not a card: the existing dependency latch records, on a task waiting on A, that A's status moved.
 */
function othersOf(doc, id) {
  const { revision: _revision, wakes: _wakes, tasks = [], activity = {}, ...rest } = JSON.parse(json(doc))
  delete activity[id]
  return { ...rest, tasks: tasks.filter((t) => t.id !== id), activity }
}
/** A refusal {ok: false, code, field?}; `code` may list the accepted codes, null skips it; no card record. */
function assertRefusal(value, code, field) {
  assert.equal(value?.ok, false, 'refused: ' + json(value))
  if (Array.isArray(code)) assert.ok(code.includes(value.code), 'code one of ' + json(code) + ': ' + json(value))
  else if (code !== null) assert.equal(value.code, code, 'code: ' + json(value))
  if (field !== undefined) assert.equal(value.field, field, 'field: ' + json(value))
  assert.ok(!Object.hasOwn(value, 'task'), 'no card in a refusal: ' + json(value))
}
/** The success answer: exactly {ok: true, task}, no board shell. */
function assertAnswer(value) {
  assert.equal(value?.ok, true, 'accepted: ' + json(value))
  assert.deepEqual(Object.keys(value).sort(), [...B03.answerKeys].sort(), 'only ok and task: ' + json(Object.keys(value)))
  for (const key of B03.shell) assert.ok(!Object.hasOwn(value, key), 'no board shell key ' + key)
}
/** The stored block: id "block:…", the trimmed reason, `hook` exactly, and not unlocked. */
function assertStoredBlock(task, reason, hook) {
  assert.equal(task.status, STATUS.blocked, json(task))
  assert.ok(String(task.block?.id).startsWith(B03.blockIdPrefix), 'block id: ' + json(task.block))
  assert.equal(task.block.reason, reason)
  assert.deepEqual(task.block.hook, hook)
  assert.equal(task.block.unlockedAt ?? undefined, undefined, 'a new block is pending: ' + json(task.block))
}

// ---------------------------------------------------------------------------------------- system world (acceptance)

const world = sharedWorld('tb-own-block', { env: DATA.worldEnv })

/** A task Session as core makes one: a new DSH session bound to `taskId` through the board's port, its task setups run. */
async function taskSession(tb, taskId) {
  const sessionId = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId, taskId })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session: ' + json(bound))
  return sessionId
}
/** One own tool executed in `sessionId`'s scope: {value} or {threw} (the S02 guard throws its refusal). */
async function own(tb, sessionId, name, args) {
  const out = await tb.call('tool', { sessionId, name, args })
  assert.ok(!out.missing, name + ' is registered in the task Session')
  return out
}
const blockOwn = (tb, sessionId, args) => own(tb, sessionId, B03.tool, args)
async function readOwn(tb, sessionId, taskId) {
  const out = await own(tb, sessionId, B03.read, { taskId })
  assert.equal(out.value?.ok, true, 'own read: ' + json(out))
  return out.value.task
}
/** A thrown S02 refusal or a returned one. */
function refusedOut(out, code, field) {
  if (out.threw) return assert.equal(out.threw.code, code, 'thrown refusal: ' + json(out.threw))
  assertRefusal(out.value, code, field)
}
/** What a refusal may not change: the stored board, A's card (version, activity, wake) and the notices naming A. */
async function snapshot(tb, sessionId, id) {
  const card = await readOwn(tb, sessionId, id)
  return { stored: json(await tb.storedBoard()), card: { version: card.version, status: card.status, block: card.block ?? null, activity: card.activity, wake: card.wake } }
}
/** Each row [label, sessionId, args, code, field] is refused and changes nothing, per call and after a quiet spell. */
async function refusedRows(tb, s, rows) {
  await tb.quiet()
  const [initial, mark] = [await snapshot(tb, s.taskA, s.a), await tb.noticeMark()]
  await inputs(rows, async (label, sessionId, args, code, field) => {
    const before = await snapshot(tb, s.taskA, s.a)
    refusedOut(await blockOwn(tb, sessionId, args), code, field)
    assert.deepEqual(await snapshot(tb, s.taskA, s.a), before, 'nothing written')
  })
  await tb.quiet()
  assert.deepEqual(await snapshot(tb, s.taskA, s.a), initial, 'nothing written after all refusals')
  assert.deepEqual(await tb.noticesOf(s.a, mark), [], 'no notice names A')
}

row(world, 'B03-1', 'time block', 'ST: A blocks itself with reason "等窗口开放" and a future time: re-read shows the same reason and instant (blocked, version + 1, activity line); a time at now or in the past is refused; the hook unlocks once its time passes', async (tb) => {
  const a = await tb.addOne(FIXTURE.title('b03 A'))
  const s = { a, taskA: await taskSession(tb, a) }
  await refusedRows(tb, s, [
    ['at now (epoch ms)', s.taskA, { taskId: a, block: { reason: DATA.reason, hook: timeHook(Date.now()) } }, B03.code.invalidInput, B03.field.at],
    ['at in the past (ISO Z)', s.taskA, { taskId: a, block: { reason: DATA.reason, hook: timeHook(new Date(Date.now() - DATA.pastMs).toISOString()) } }, B03.code.invalidInput, B03.field.at],
  ])
  const before = await readOwn(tb, s.taskA, a)
  const at = Date.now() + DATA.unlockMs
  const out = await blockOwn(tb, s.taskA, { taskId: a, block: { reason: DATA.reason, hook: timeHook(isoWithOffset(at)) } })
  assert.ok(!out.threw, 'not refused: ' + json(out.threw))
  assertAnswer(out.value)
  const after = await readOwn(tb, s.taskA, a)
  assert.deepEqual(out.value.task, after, 'the answer is the card taskboard_read_own shows')
  assert.equal(after.status, STATUS.blocked)
  assert.equal(after.version, before.version + 1, 'version + 1')
  assert.ok(String(after.block?.id).startsWith(B03.blockIdPrefix), json(after.block))
  assert.deepEqual([after.block.reason, after.block.hook.kind, instant(after.block.hook.at)], [DATA.reason, B03.kind.time, at], 'same reason and instant: ' + json(after.block))
  assert.equal(statusLines(after, STATUS.inProgress, STATUS.blocked), statusLines(before, STATUS.inProgress, STATUS.blocked) + 1, 'one status line: ' + json(after.activity))
  await tb.ownerTurn()
  const unlocked = await tb.taskWhen(a, (t) => t.status === STATUS.blocked && Boolean(t.block?.unlockedAt), 'the time hook unlocks in place')
  assert.ok(unlocked.block.unlockedAt >= at, 'not before its time: ' + json(unlocked.block))
  assert.equal(unlocked.block.id, after.block.id)
})

row(world, 'B03-2', 'dependency block', 'DT: A waits on unfinished B: only A changes, nothing wakes for A while pending; A on itself, A on a done task and B waiting on A (mutual) are refused and write nothing', async (tb) => {
  const a = await tb.addOne(FIXTURE.title('b03 A'))
  const b = await tb.addBlocked(FIXTURE.title('b03 B'))
  const d = await tb.addOne(FIXTURE.title('b03 done'))
  await tb.ok(TOOL.update, { id: d, status: STATUS.done })
  const s = { a, b, taskA: await taskSession(tb, a), taskB: await taskSession(tb, b) }
  const wait = (taskId) => ({ reason: DATA.otherReason, hook: dependencyHook(taskId) })
  await refusedRows(tb, s, [
    ['A waits on itself', s.taskA, { taskId: a, block: wait(a) }, B03.code.cycle, B03.field.dependsOn],
    ['A waits on a done task', s.taskA, { taskId: a, block: wait(d) }, B03.code.invalidInput, B03.field.dependsOn],
  ])
  await tb.quiet()
  const [storedBefore, bBefore] = [await tb.storedBoard(), await tb.task(b)]
  const out = await blockOwn(tb, s.taskA, { taskId: a, block: wait(b) })
  assert.ok(!out.threw, 'not refused: ' + json(out.threw))
  assertAnswer(out.value)
  const mark = await tb.noticeMark()
  const storedAfter = await tb.storedBoard()
  assertStoredBlock(storedAfter.tasks.find((t) => t.id === a), DATA.otherReason, dependencyHook(b))
  assert.deepEqual(othersOf(storedAfter, a), othersOf(storedBefore, a), 'only A\'s record changes')
  assert.deepEqual(await tb.task(b), bBefore, 'B is untouched')
  await tb.ownerTurn()
  assert.deepEqual(await tb.noticesOf(a, mark), [], 'a pending dependency wakes nobody')
  assert.equal((await tb.task(a)).block.unlockedAt ?? undefined, undefined, 'still pending')
  // Mutual: B (blocked on its far time) re-blocks on A, which waits on B.
  const bState = json(await tb.storedBoard())
  refusedOut(await blockOwn(tb, s.taskB, { taskId: b, block: wait(a) }), B03.code.cycle, B03.field.dependsOn)
  assert.equal(json(await tb.storedBoard()), bState, 'the mutual dependency writes nothing')
})

row(world, 'B03-3', 'refusals', 'EP invalid: whitespace reason, missing hook, a hook array, a time hook carrying a dependency field, B\'s taskId (impersonation) and no taskId all fail; A\'s version, activity, wake and notices are unchanged', async (tb) => {
  const a = await tb.addOne(FIXTURE.title('b03 A'))
  const b = await tb.addBlocked(FIXTURE.title('b03 B'))
  const s = { a, b, taskA: await taskSession(tb, a) }
  const future = isoWithOffset(Date.now() + DATA.hourMs)
  const valid = { reason: DATA.reason, hook: timeHook(future) }
  const bBefore = await tb.task(b)
  await refusedRows(tb, s, [
    ['whitespace reason', s.taskA, { taskId: a, block: { ...valid, reason: ' \t\n ' } }, B03.code.invalidInput, B03.field.reason],
    ['missing hook', s.taskA, { taskId: a, block: { reason: DATA.reason } }, B03.code.invalidInput, B03.field.block],
    ['a hook array', s.taskA, { taskId: a, block: { reason: DATA.reason, hook: [timeHook(future), dependencyHook(b)] } }, B03.code.invalidInput, B03.field.block],
    ['a time hook with a dependency field', s.taskA, { taskId: a, block: { reason: DATA.reason, hook: { ...timeHook(future), taskId: b } } }, B03.code.invalidInput, B03.field.hook],
    ['the outer taskId of B', s.taskA, { taskId: b, block: valid }, B03.code.notOwned],
    ['no outer taskId', s.taskA, { block: valid }, B03.code.required],
  ])
  assert.deepEqual(await tb.task(b), bBefore, 'B is untouched')
})

row(world, 'B03-4', 'declaration', 'A declares taskboard_block_own {taskId, block, expectedVersion?}; a task sees exactly the own read, the own block, (L02) the own submit, (A02) the own watch, (B06) the own append, (U12) the own report and (B07) the own step, main the eleven tools and none of the own-only ones; taskTools.register names exactly those and (PS1-WORKER) the request to its Project', async (tb) => {
  const a = await tb.addOne(FIXTURE.title('b03 A'))
  const taskA = await taskSession(tb, a)
  const params = await tb.call('toolParameters', { sessionId: taskA, name: B03.tool })
  assert.deepEqual(Object.keys(params?.properties ?? {}).sort(), [...B03.parameters], json(params))
  const required = params.required ?? []
  assert.ok(required.includes(B03.required) && !required.includes(B03.optional), 'taskId required, expectedVersion optional: ' + json(required))
  // L02 adds the own submit (taskboard_submit_own) as the task table's third entry, A02 the own watch as its fourth.
  const ownTools = [B03.read, B03.tool, B03.submit, B03.watch, B03.append, B03.report, B03.ask, B03.giveUp, B03.step]
  const names = [...new Set([...TOOLS, ...ownTools])]
  assert.deepEqual(await tb.call('visibleTools', { sessionId: taskA, names }), Object.fromEntries(names.map((n) => [n, ownTools.includes(n)])), 'a task: the own read, block, submit, (A02) watch, (B06) append, (U12) report and (B07) own step only')
  assert.deepEqual(await tb.call('visibleTools', { sessionId: tb.manager, names }), Object.fromEntries(names.map((n) => [n, TOOLS.includes(n)])), 'main: the eleven tools (own append and step included), no own-only tool')
  assert.deepEqual([...new Set((await tb.call('coreTaskRoles')).taskTools)].sort(), [...ownTools].sort(), 'every task tool registration')
  const offered = (await tb.call('turn', { sessionId: taskA, text: DATA.turnText }))[0]?.tools ?? []
  assert.ok(ownTools.every((n) => offered.includes(n)), 'A\'s model request offers every own tool: ' + json(offered))
  assert.deepEqual(offered.filter((n) => TOOLS.includes(n)), [B03.step], 'and no management tool (the own step shares main\'s name)')
})

// ------------------------------------------------------------------------- unit harness (injected clock, exact bounds)

const execOf = (agent) => ({ callId: DATA.callId, rootCallId: DATA.callId, agent, signal: new AbortController().signal })
/** One task entry's execute; a throw fails the case (the operation returns its refusals). */
async function execute(entry, args, agent) {
  try { return await entry.execute(args, execOf(agent)) } catch (error) { return assert.fail(entry.name + ' threw: ' + (error?.code ?? '') + ' ' + error?.message) }
}
/** The own entries of task `taskId` from the default task table, for a task Session bound (by identity) to it. */
function ownPort(w, taskId) {
  const agent = Object.freeze({ id: DATA.session.prefix + taskId })
  const identity = Object.freeze({ role: FAKE_CORE.role.task, sessionId: agent.id, taskId })
  const entries = taskEntries({ service: w.service, agent, identity })
  const entry = (name) => { const found = entries.find((e) => e.name === name); assert.ok(found, name + ' in the task table: ' + json(entries.map((e) => e.name))); return found }
  return {
    id: taskId,
    block: (args) => execute(entry(B03.tool), args, agent),
    async read() { const out = await execute(entry(B03.read), { taskId }, agent); assert.equal(out?.ok, true, json(out)); return out.task },
  }
}
/** A board with A (in_progress, its start wake delivered) and B (blocked on a far time: unfinished and quiet). */
async function ownBoard(t, options) {
  const w = await v4World(t, options)
  const a = await w.addOne('fbtest b03 A')
  const b = await w.addOne('fbtest b03 B', { status: STATUS.blocked, block: BLOCK.time() })
  await w.stop()
  return { w, a, b, A: ownPort(w, a), B: ownPort(w, b) }
}
const reasoned = (hook, reason = DATA.reason) => ({ reason, hook })
const far = (w) => timeHook(w.now() + DATA.hourMs)
const state = (w) => ({ doc: json(w.doc()), commits: w.commits.length, notices: w.notices.length })
/** `port.block(args)` is refused (code, field) with no commit, no notice and the board document unchanged. */
async function refusedUnit(w, port, args, code, field) {
  await w.tick()
  const before = state(w)
  assertRefusal(await port.block(args), code, field)
  await w.tick()
  assert.deepEqual(state(w), before, 'nothing written')
}
/** Each [label, args, code, field] row refused for `port`. */
const refusedTable = (w, port, rows) => inputs(rows, (label, args, code, field) => refusedUnit(w, port, args, code, field))
/**
 * `port.block(args)` succeeds: {ok, task} = the own read; stored blocked with the trimmed `reason` and `hook`, version + 1,
 * one more "<from> → blocked" line when it was not blocked, and nothing else on the board changed.
 */
async function blocksUnit(w, port, args, reason, hook) {
  await w.tick()
  const [doc, card] = [JSON.parse(json(w.doc())), await port.read()]
  const out = await port.block(args)
  assertAnswer(out)
  const after = await port.read()
  assert.deepEqual(out.task, after, 'the answer is the card taskboard_read_own shows')
  const stored = w.task(port.id)
  assertStoredBlock(stored, reason, hook)
  assert.equal(stored.version, card.version + 1, 'version + 1')
  if (card.status !== STATUS.blocked) assert.equal(statusLines(after, card.status, STATUS.blocked), statusLines(card, card.status, STATUS.blocked) + 1, 'one status line: ' + json(after.activity))
  assert.deepEqual(othersOf(w.doc(), port.id), othersOf(doc, port.id), 'only the caller\'s card changes')
  return stored
}

test('B03-5 BVA reason: empty, blank, non-string, missing and 501 code points are refused on block.reason; 1 and 500 code points (astral, blank-padded) are stored trimmed', async (t) => {
  const { w, A } = await ownBoard(t)
  const hook = far(w)
  await refusedTable(w, A, [
    ['empty', { taskId: A.id, block: reasoned(hook, '') }, B03.code.invalidInput, B03.field.reason],
    ['blank', { taskId: A.id, block: reasoned(hook, ' \t\n ') }, B03.code.invalidInput, B03.field.reason],
    ['a number', { taskId: A.id, block: reasoned(hook, 42) }, B03.code.invalidInput, B03.field.reason],
    ['null', { taskId: A.id, block: reasoned(hook, null) }, B03.code.invalidInput, B03.field.reason],
    ['an array', { taskId: A.id, block: reasoned(hook, [DATA.reason]) }, B03.code.invalidInput, B03.field.reason],
    ['missing', { taskId: A.id, block: { hook } }, B03.code.invalidInput, B03.field.reason],
    ['501 code points', { taskId: A.id, block: reasoned(hook, DATA.astral.repeat(B03.reasonMax + 1)) }, B03.code.invalidInput, B03.field.reason],
    ['501 code points, blank-padded', { taskId: A.id, block: reasoned(hook, ' ' + 'x'.repeat(B03.reasonMax + 1) + ' ') }, B03.code.invalidInput, B03.field.reason],
  ])
  const max = DATA.astral.repeat(B03.reasonMax)
  await inputs([['1 code point', 'x'], ['500 code points (1000 UTF-16 units)', max], ['500 code points, blank-padded', max]], async (label, reason) => {
    const padded = label.endsWith('padded') ? ' \t' + reason + '\n ' : reason
    await blocksUnit(w, A, { taskId: A.id, block: reasoned(hook, padded) }, reason, { kind: B03.kind.time, at: hook.at })
  })
})

test('B03-6 BVA/EP time: at must be an explicit instant strictly after the board clock; now + 1 ms accepted (epoch ms and ISO), stored as epoch ms', async (t) => {
  const { w, A } = await ownBoard(t)
  const now = w.now()
  const later = now + DATA.hourMs
  const at = (value) => ({ taskId: A.id, block: reasoned(timeHook(value)) })
  await refusedTable(w, A, [
    ['now (epoch ms)', at(now), B03.code.invalidInput, B03.field.at],
    ['now − 1 ms', at(now - 1), B03.code.invalidInput, B03.field.at],
    ['now (ISO Z)', at(new Date(now).toISOString()), B03.code.invalidInput, B03.field.at],
    ['now (ISO +13:00)', at(isoWithOffset(now)), B03.code.invalidInput, B03.field.at],
    ['an hour ago (ISO +13:00)', at(isoWithOffset(now - DATA.hourMs)), B03.code.invalidInput, B03.field.at],
    ['ISO without an offset', at(new Date(later).toISOString().slice(0, -1)), B03.code.invalidInput, B03.field.at],
    ['a date only', at('2099-01-01'), B03.code.invalidInput, B03.field.at],
    ['malformed text', at('tomorrow at noon'), B03.code.invalidInput, B03.field.at],
    ['an empty string', at(''), B03.code.invalidInput, B03.field.at],
    ['a nonexistent day (Feb 30)', at('2099-02-30T00:00:00Z'), B03.code.invalidInput, B03.field.at],
    ['a nonexistent month (13)', at('2099-13-01T00:00:00Z'), B03.code.invalidInput, B03.field.at],
    ['a nonexistent hour (25)', at('2099-01-01T25:00:00Z'), B03.code.invalidInput, B03.field.at],
    ['a fractional epoch ms', at(later + 0.5), B03.code.invalidInput, B03.field.at],
    // Not an instant at all: refused, field not pinned by the requirements.
    ['null', at(null), B03.code.invalidInput],
    ['a boolean', at(true), B03.code.invalidInput],
    ['missing at', { taskId: A.id, block: reasoned({ kind: B03.kind.time }) }, B03.code.invalidInput],
  ])
  await inputs([
    ['now + 1 ms (epoch ms)', now + 1, now + 1],
    ['now + 1 ms (ISO Z)', new Date(now + 1).toISOString(), now + 1],
    ['an hour ahead (ISO +13:00)', isoWithOffset(later), later],
    ['an hour ahead (ISO −05:30)', new Date(later - 5.5 * DATA.hourMs).toISOString().replace('Z', '-05:30'), later],
  ], (label, value, ms) => blocksUnit(w, A, at(value), DATA.reason, { kind: B03.kind.time, at: ms }))
})

test('B03-7 DT shape: one {reason, hook} record with exactly one time or dependency hook of only its fields; no outer argument but taskId, block and expectedVersion', async (t) => {
  const { w, a, b, A } = await ownBoard(t)
  const hook = far(w)
  const args = (block) => ({ taskId: a, block })
  await refusedTable(w, A, [
    ['block missing', { taskId: a }, B03.code.invalidInput, B03.field.block],
    ['block null', args(null), B03.code.invalidInput, B03.field.block],
    ['block a string', args(DATA.reason), B03.code.invalidInput, B03.field.block],
    ['block an array', args([reasoned(hook)]), B03.code.invalidInput, B03.field.block],
    ['block a number', args(42), B03.code.invalidInput, B03.field.block],
    ['block with an extra key', args({ ...reasoned(hook), note: DATA.reason }), B03.code.invalidInput, B03.field.block],
    ['block with hooks beside hook', args({ ...reasoned(hook), hooks: [hook] }), B03.code.invalidInput, B03.field.block],
    ['hook missing', args({ reason: DATA.reason }), B03.code.invalidInput, B03.field.block],
    ['hook null', args(reasoned(null)), B03.code.invalidInput, B03.field.block],
    ['hook an empty array', args(reasoned([])), B03.code.invalidInput, B03.field.block],
    ['hook an array of one', args(reasoned([hook])), B03.code.invalidInput, B03.field.block],
    ['hook an array of two', args(reasoned([hook, dependencyHook(b)])), B03.code.invalidInput, B03.field.block],
    ['hook a string', args(reasoned(B03.kind.time)), B03.code.invalidInput, B03.field.block],
    ['userFeedback hook', args(reasoned({ kind: B03.kind.feedback, question: { question: 'fbtest b03 go?' } })), B03.code.invalidInput, B03.field.hook],
    ['an unknown kind', args(reasoned({ kind: 'timer', delayMs: DATA.minuteMs })), B03.code.invalidInput, B03.field.hook],
    ['no kind', args(reasoned({ at: hook.at })), B03.code.invalidInput, B03.field.hook],
    ['time with a dependency taskId', args(reasoned({ ...hook, taskId: b })), B03.code.invalidInput, B03.field.hook],
    ['dependency with a time at', args(reasoned({ ...dependencyHook(b), at: hook.at })), B03.code.invalidInput, B03.field.hook],
    ['dependency with a batch item', args(reasoned({ ...dependencyHook(b), item: 0 })), B03.code.invalidInput, B03.field.hook],
    ['outer status blocked', { ...args(reasoned(hook)), status: STATUS.blocked }, B03.code.invalidInput, B03.field.status],
    ['outer id of A', { ...args(reasoned(hook)), id: a }, B03.code.invalidInput, 'id'],
    ['outer id of B', { ...args(reasoned(hook)), id: b }, B03.code.invalidInput, 'id'],
    ['outer note', { ...args(reasoned(hook)), note: DATA.reason }, B03.code.invalidInput, 'note'],
    ['outer hooks', { ...args(reasoned(hook)), hooks: [hook] }, B03.code.invalidInput, 'hooks'],
    // The lead: the existing guard's SELF_CLOSE_NOT_ALLOWED; docs/B01-8: an undeclared status is invalid-input. Either way on status.
    ['outer status done', { ...args(reasoned(hook)), status: STATUS.done }, [B03.code.selfClose, B03.code.invalidInput], B03.field.status],
    ['outer status dropped', { ...args(reasoned(hook)), status: STATUS.dropped }, [B03.code.selfClose, B03.code.invalidInput], B03.field.status],
    ['outer taskId of B', { taskId: b, block: reasoned(hook) }, B03.code.notOwned],
  ])
  await blocksUnit(w, A, args(reasoned(hook)), DATA.reason, { kind: B03.kind.time, at: hook.at })
})

test('B03-8 DT dependency: the target must exist, be unmet and close no cycle; a chain without A and an armed watching task are accepted', async (t) => {
  const { w, a, b, A, B } = await ownBoard(t)
  const wait = (taskId) => ({ taskId: a, block: reasoned(dependencyHook(taskId)) })
  const done = await w.addOne('fbtest b03 done')
  await w.ok({ id: done, status: STATUS.done })
  const fired = await w.watching('fbtest b03 fired', HOOK_DEF.timer('fbtest b03 fired hook', DATA.minuteMs))
  await w.tick(DATA.minuteMs)
  assert.equal(w.task(fired).watch.state, WATCH_STATE.fired, 'precondition: the watch fired')
  const armed = await w.watching('fbtest b03 armed', HOOK_DEF.timer('fbtest b03 armed hook', DATA.hourMs))
  // C waits on B; B (re-blocked by main) waits on A: A → C is indirect, A → B direct.
  const c = await w.addOne('fbtest b03 C', { status: STATUS.blocked, block: BLOCK.dependency(b) })
  await w.ok({ id: b, status: STATUS.blocked, block: BLOCK.dependency(a) })
  // E waits on F (neither waits on A): no cycle.
  const f = await w.addOne('fbtest b03 F')
  const e = await w.addOne('fbtest b03 E', { status: STATUS.blocked, block: BLOCK.dependency(f) })
  await refusedTable(w, A, [
    ['an unknown task', wait(DATA.unknownTask), B03.code.invalidInput, B03.field.dependsOn],
    ['a number', wait(42), B03.code.invalidInput, B03.field.dependsOn],
    ['null', wait(null), B03.code.invalidInput, B03.field.dependsOn],
    ['empty', wait(''), B03.code.invalidInput, B03.field.dependsOn],
    ['a done task', wait(done), B03.code.invalidInput, B03.field.dependsOn],
    ['a fired watching task', wait(fired), B03.code.invalidInput, B03.field.dependsOn],
    ['itself', wait(a), B03.code.cycle, B03.field.dependsOn],
    ['B, which waits on A (direct cycle)', wait(b), B03.code.cycle, B03.field.dependsOn],
    ['C, which waits on B, which waits on A (indirect cycle)', wait(c), B03.code.cycle, B03.field.dependsOn],
  ])
  await inputs([['E (waits on F, not on A)', e], ['an armed watching task', armed]], (label, target) => blocksUnit(w, A, wait(target), DATA.reason, dependencyHook(target)))
  // B's own Session (B waits on A) re-blocking on C, which waits on B: a cycle through B.
  await refusedUnit(w, B, { taskId: b, block: reasoned(dependencyHook(c)) }, B03.code.cycle, B03.field.dependsOn)
})

test('B03-9 ST card state: stale expectedVersion, a closed card, a running work session and awaiting_review refuse; the read version and a re-block (also after an unlock) are accepted', async (t) => {
  const { w, a, b, A } = await ownBoard(t)
  const v = w.task(a).version
  const block = reasoned(far(w))
  await refusedTable(w, A, [
    ['expectedVersion v − 1', { taskId: a, block, expectedVersion: v - 1 }, B03.code.stale, B03.field.expectedVersion],
    ['expectedVersion v + 1', { taskId: a, block, expectedVersion: v + 1 }, B03.code.stale, B03.field.expectedVersion],
    // Not an integer version: refused, code and field not pinned by the requirements.
    ['expectedVersion fractional', { taskId: a, block, expectedVersion: v + 0.5 }, null],
  ])
  await blocksUnit(w, A, { taskId: a, block, expectedVersion: v }, DATA.reason, block.hook)

  // Same-status re-block with a new hook; then a pending time hook that unlocks, re-blocked again (no unlockedAt).
  await blocksUnit(w, A, { taskId: a, block: reasoned(dependencyHook(b), DATA.otherReason) }, DATA.otherReason, dependencyHook(b))
  const soon = timeHook(w.now() + DATA.minuteMs)
  await blocksUnit(w, A, { taskId: a, block: reasoned(soon) }, DATA.reason, soon)
  await w.tick(DATA.minuteMs)
  assert.ok(w.task(a).block.unlockedAt != null, 'precondition: unlocked: ' + json(w.task(a).block))
  const next = far(w)
  await blocksUnit(w, A, { taskId: a, block: reasoned(next, DATA.otherReason) }, DATA.otherReason, next)

  const closed = []
  for (const status of [STATUS.done, STATUS.dropped]) {
    const id = await w.addOne('fbtest b03 ' + status)
    await w.ok({ id, status })
    closed.push([status + ' card', ownPort(w, id), B03.code.closed, B03.field.taskId])
  }
  const running = await w.addOne('fbtest b03 running')
  await w.attach(running, { state: SESSION_STATE.running })
  const review = await w.addOne('fbtest b03 review')
  await w.ok({ id: review, status: STATUS.awaitingReview, review: REVIEW })
  await inputs([
    ...closed,
    ['a running work session', ownPort(w, running), B03.code.stillRunning, undefined],
    ['awaiting_review', ownPort(w, review), B03.code.notAllowed, undefined],
  ], (label, port, code, field) => refusedUnit(w, port, { taskId: port.id, block: reasoned(far(w)) }, code, field))
})

test('B03-10 ST resolution: a pending own hook wakes nobody; the time passing, the target done and an armed watching target firing unlock the card in place', async (t) => {
  const { w, a, b, A } = await ownBoard(t)
  const entriesOfA = (from) => w.wakes(from).flatMap((n) => WAKE.entryOf(n.text, a))

  const at = w.now() + DATA.hourMs
  await blocksUnit(w, A, { taskId: a, block: reasoned(timeHook(at)) }, DATA.reason, timeHook(at))
  let mark = w.notices.length
  await w.stop()
  assert.deepEqual(entriesOfA(mark), [], 'a pending time hook: no wake entry for A')
  assert.equal(w.task(a).block.unlockedAt ?? undefined, undefined, 'pending before its time')
  await w.tick(DATA.hourMs)
  const timed = w.task(a)
  assert.equal(timed.status, STATUS.blocked, 'unlocked in place')
  assert.ok(timed.block.unlockedAt >= at, 'unlocked at its time: ' + json(timed.block))
  assert.equal(timed.block.resolution?.kind, B03.kind.time, json(timed.block))

  await blocksUnit(w, A, { taskId: a, block: reasoned(dependencyHook(b)) }, DATA.reason, dependencyHook(b))
  mark = w.notices.length
  await w.stop()
  assert.deepEqual(entriesOfA(mark), [], 'a pending dependency: no wake entry for A')
  await w.ok({ id: b, status: STATUS.done })
  await w.tick()
  const met = w.task(a)
  assert.deepEqual([met.status, met.block.unlockedAt != null, met.block.resolution?.kind, met.block.resolution?.taskId], [STATUS.blocked, true, B03.kind.dependency, b], json(met.block))

  const watching = await w.watching('fbtest b03 watch', HOOK_DEF.timer('fbtest b03 watch hook', DATA.hourMs))
  await blocksUnit(w, A, { taskId: a, block: reasoned(dependencyHook(watching)) }, DATA.reason, dependencyHook(watching))
  await w.tick(DATA.hourMs)
  assert.equal(w.task(watching).watch.state, WATCH_STATE.fired, 'precondition: the watch fired')
  const fired = w.task(a)
  assert.deepEqual([fired.status, fired.block.unlockedAt != null, fired.block.resolution?.taskId], [STATUS.blocked, true, watching], json(fired.block))
})

// --------------------------------------------------------------------- the owner's pending question (2026-12-18)

const feedbackBlock = () => ({ reason: DATA.feedback.reason, hook: { kind: B03.kind.feedback, question: { question: DATA.feedback.question, options: [{ label: DATA.feedback.option }] } } })
/** The owner's open question card for main's block on A (the board's feedback waiting source), or undefined. */
const openQuestion = async (tb) => (await tb.call('coreWaitingQuestions', { source: DATA.feedback.source })).find((c) => c.question?.question === DATA.feedback.question)

row(world, 'B03-11', 'owner question', 'ST: while main\'s userFeedback block on A is unanswered, A\'s own block (valid time or dependency, userFeedback, invalid) is OWNER_QUESTION_PENDING on taskId and writes nothing, the question stays open; once the owner answers, A blocks itself', async (tb) => {
  const a = await tb.addOne(FIXTURE.title('b03 A'))
  const b = await tb.addBlocked(FIXTURE.title('b03 B'))
  const s = { a, b, taskA: await taskSession(tb, a) }
  await tb.ok(TOOL.update, { id: a, status: STATUS.blocked, block: feedbackBlock() })
  const question = await openQuestion(tb)
  assert.ok(question, 'precondition: the owner\'s question for A is open')
  const future = isoWithOffset(Date.now() + DATA.hourMs)
  const pending = (label, args) => [label, s.taskA, { taskId: a, ...args }, B03.code.ownerQuestion, B03.field.taskId]
  await refusedRows(tb, s, [
    pending('a valid time hook', { block: { reason: DATA.reason, hook: timeHook(future) } }),
    pending('a valid dependency hook', { block: { reason: DATA.reason, hook: dependencyHook(b) } }),
    pending('a valid hook at the read version', { block: { reason: DATA.reason, hook: timeHook(future) }, expectedVersion: (await tb.task(a)).version }),
    pending('a userFeedback hook', { block: feedbackBlock() }),
    pending('a whitespace reason', { block: { reason: ' \t ', hook: timeHook(future) } }),
    pending('a hook array', { block: { reason: DATA.reason, hook: [timeHook(future)] } }),
    pending('a past time', { block: { reason: DATA.reason, hook: timeHook(Date.now() - DATA.pastMs) } }),
    pending('itself as dependency', { block: { reason: DATA.reason, hook: dependencyHook(a) } }),
  ])
  const still = await openQuestion(tb)
  assert.deepEqual([still?.cardId, still?.question?.id], [question.cardId, question.question.id], 'the owner\'s question is still open and the same')

  await tb.call('coreWaitingAnswer', { source: DATA.feedback.source, cardId: still.cardId, questionId: still.question.id, selected: [DATA.feedback.option], custom: DATA.feedback.custom })
  const answered = await tb.taskWhen(a, (t) => t.status === STATUS.blocked && Boolean(t.block?.unlockedAt), 'the owner\'s answer unlocks main\'s block')
  const at = Date.now() + DATA.hourMs
  const out = await blockOwn(tb, s.taskA, { taskId: a, block: { reason: DATA.reason, hook: timeHook(isoWithOffset(at)) } })
  assert.ok(!out.threw, 'not refused: ' + json(out.threw))
  assertAnswer(out.value)
  assertStoredBlock((await tb.storedBoard()).tasks.find((t) => t.id === a), DATA.reason, timeHook(at))
  assert.equal(out.value.task.version, answered.version + 1, 'version + 1')
})

row(world, 'B03-12', 'host wait', 'EP: a host-held waiting_for_owner block (an attached worker waiting on the owner) is not an owner question: A re-blocks itself with a valid time hook, {ok, task} = its own read, the new reason and hook stored', async (tb) => {
  const a = await tb.addOne(FIXTURE.title('b03 A'))
  const taskA = await taskSession(tb, a)
  const waiting = await worker(tb, { pendingInteraction: true })
  await tb.attach(a, waiting, TARGET.a.targetId)
  await whenBlocked(tb, a, waiting)
  const at = Date.now() + DATA.hourMs
  const out = await blockOwn(tb, taskA, { taskId: a, block: { reason: ' ' + DATA.reason + ' ', hook: timeHook(isoWithOffset(at)) } })
  assert.ok(!out.threw, 'not thrown: ' + json(out.threw))
  assertAnswer(out.value)
  assert.deepEqual(out.value.task, await readOwn(tb, taskA, a), 'the answer is the card taskboard_read_own shows')
  assertStoredBlock((await tb.storedBoard()).tasks.find((t) => t.id === a), DATA.reason, timeHook(at))
})

test('B03-13 DT check order: card lookup (stale, TASK_CLOSED), then OWNER_QUESTION_PENDING, then the hook kind, then the status table and the block rules; the entry guard before all', async (t) => {
  const { w, a, b, A } = await ownBoard(t)
  const hook = far(w)
  const feedback = feedbackBlock()
  await w.ok({ id: a, status: STATUS.blocked, block: feedback })
  const v = w.task(a).version
  const own = (block, extra = {}) => ({ taskId: a, block, ...extra })
  // A with main's question pending: [label, args, code, field].
  await refusedTable(w, A, [
    ['B\'s taskId (entry guard)', { taskId: b, block: reasoned(hook) }, B03.code.notOwned],
    ['an extra key (entry guard)', own(reasoned(hook), { note: DATA.reason }), B03.code.invalidInput, 'note'],
    ['stale before the question', own(reasoned(hook), { expectedVersion: v - 1 }), B03.code.stale, B03.field.expectedVersion],
    ['stale userFeedback before the question', own(feedback, { expectedVersion: v + 1 }), B03.code.stale, B03.field.expectedVersion],
    ['a valid time at the read version', own(reasoned(hook), { expectedVersion: v }), B03.code.ownerQuestion, B03.field.taskId],
    ['a valid dependency', own(reasoned(dependencyHook(b))), B03.code.ownerQuestion, B03.field.taskId],
    ['question before hook kind: userFeedback', own(feedback), B03.code.ownerQuestion, B03.field.taskId],
    ['question before hook kind: unknown kind', own(reasoned({ kind: 'timer', delayMs: DATA.minuteMs })), B03.code.ownerQuestion, B03.field.taskId],
    ['question before shape: block missing', { taskId: a }, B03.code.ownerQuestion, B03.field.taskId],
    ['question before shape: hook array', own(reasoned([hook])), B03.code.ownerQuestion, B03.field.taskId],
    ['question before reason: blank', own(reasoned(hook, ' ')), B03.code.ownerQuestion, B03.field.taskId],
    ['question before time: past', own(reasoned(timeHook(w.now() - 1))), B03.code.ownerQuestion, B03.field.taskId],
    ['question before cycle: itself', own(reasoned(dependencyHook(a))), B03.code.ownerQuestion, B03.field.taskId],
  ])

  // No question pending: card lookup → hook kind → status table → block rules.
  const fresh = await w.addOne('fbtest b03 fresh')
  const closed = await w.addOne('fbtest b03 closed')
  await w.ok({ id: closed, status: STATUS.done })
  const running = await w.addOne('fbtest b03 running')
  await w.attach(running, { state: SESSION_STATE.running })
  const review = await w.addOne('fbtest b03 review')
  await w.ok({ id: review, status: STATUS.awaitingReview, review: REVIEW })
  const port = (id) => ownPort(w, id)
  await inputs([
    ['userFeedback with a stale version → stale', fresh, feedback, { expectedVersion: w.task(fresh).version + 1 }, B03.code.stale, B03.field.expectedVersion],
    ['userFeedback on a closed card → TASK_CLOSED', closed, feedback, {}, B03.code.closed, B03.field.taskId],
    ['unknown kind on a closed card → TASK_CLOSED', closed, reasoned({ kind: 'timer' }), {}, B03.code.closed, B03.field.taskId],
    ['userFeedback with a running session → block.hook', running, feedback, {}, B03.code.invalidInput, B03.field.hook],
    ['valid hook with a running session → status table', running, reasoned(hook), {}, B03.code.stillRunning, undefined],
    ['userFeedback on awaiting_review → block.hook', review, feedback, {}, B03.code.invalidInput, B03.field.hook],
    ['unknown kind on awaiting_review → block.hook', review, reasoned({ kind: 'timer' }), {}, B03.code.invalidInput, B03.field.hook],
    ['valid hook on awaiting_review → status table', review, reasoned(hook), {}, B03.code.notAllowed, undefined],
    ['userFeedback with a blank reason → block.hook', fresh, { ...feedback, reason: ' ' }, {}, B03.code.invalidInput, B03.field.hook],
    ['awaiting_review with a blank reason → status table', review, reasoned(hook, ' '), {}, B03.code.notAllowed, undefined],
  ], (label, id, block, extra, code, field) => refusedUnit(w, port(id), { taskId: id, block, ...extra }, code, field))
})
