// TBWN: the board wake as a wake notice (the wake prompt optimization, the lead 2026-12-08: the board part of its
// requirements, D3; design docs/design/wake-prompt-optimization §8.2–§8.5), at the scheduler seam (src/scheduler.js
// createScheduler over an in-memory board built with the board's own operations, an injected clock, mocked timers).
// Black box from those requirements only (expected values: ../system/constants/wake.mjs BOARD_WAKE, WAKE_ENTRY; the
// status table of C §3.1 in unit/constants.mjs TABLE; ages by fishball-shared ageText's rule, worked out by hand):
// - one turn, one notice (the owner's mixed presentation, 2026-12-15): a turn only one task woke keeps that task's own
//   notice unchanged (headline "Task board: 1 task needs your follow-up.", or a watch's fire as its one sentence); two or
//   more woken tasks get one summary heading "Task board: <n> tasks need your follow-up." and one entry per task, never
//   numbered, each head with "; woken <w>×" only when w ≥ 2 and "; unprocessed for <age>" (now − its first queued wake of
//   the unhandled run). Core's part (one message per turn; each member sees its board siblings) is core's
//   wake-group-present rows; this seam renders the board's members as core hands them over; "Why now: ";
//   "Clears when: " saying ending the turn does NOT stop it and (the wake idle trigger, 2026-12-10) that the board wakes
//   Fishball again as soon as it is idle after each of its turns, with no 30 s wording; the quiet exit naming blocked / watching;
// - per entry: id, JSON-quoted title, status, its age in that status, the tally above when grouped, session lines, a
//   "Why:" line, lettered options listing every move allowedTargets permits now (and no move it refuses) and the actions
//   of the unit kind (no session: taskboard_attach; an idle session: prompt it; a fired watch: its watch named);
// - the streak wakes[unitId].streak = {since, count}: +1 per admitted wake (since kept: the first wake's queue time),
//   removed when the unit is no longer due, persisted (a scheduler restart keeps it); wake timing unchanged.
// See USE-CASES.md (TBWN-*).
import assert from 'node:assert/strict'
import { WORK_BRIEF } from './work-brief.mjs'
import test from 'node:test'
import { addTasks, updateTask } from '../src/board.js'
import { attach, closeBindings } from '../src/tasks.js'
import { emptyDoc } from '../src/store.js'
import { saveWatch } from '../src/watches.js'
import { BOARD_WAKE, HOSTILE_TITLE, SESSION_STATE, STATUS, TABLE, WAKE_ENTRY, TEST_INTERVAL_MS, WATCH_TABLE } from './unit/constants.mjs'
import { START, WATCH, addArmedWatching, boardScheduler, ids, schedulerFixture } from './unit/scheduler.mjs'
import { WATCH as WATCH_TEXT, WATCH_WAKE } from './system/constants.mjs'

/** Harness: mocked timers; test data: the target, the sessions, the clock steps and the hook's delay. */
const SEAM = Object.freeze({ mockApis: Object.freeze(['setTimeout']), closed: 'closed', hookMs: 1_000 })
const TARGET = Object.freeze({ targetId: 't-fbtest-notice', endpointEpoch: 1 })
const MINUTE = 60_000
/** Ages by ageText's rule: the largest unit and the next when non-zero, down to minutes. */
const AGE = Object.freeze({ zero: '0s', gap: '30s', twoGaps: '1m', fiveMinutes: '5m', interval: '1m' })
const L = BOARD_WAKE.label
const json = (value) => JSON.stringify(value)

/**
 * A board of `specs` [{title, session, kind}]: each task created in_progress (v4: the status is explicit) and attached
 * to its session at START; kind 'unattended' then closes that binding (no session), 'unlocked' also blocks it on a time
 * hook SEAM.hookMs ahead.
 */
function boardOf(specs) {
  const newId = ids()
  let doc = addTasks(emptyDoc(), { tasks: specs.map(({ title }) => ({ ...WORK_BRIEF, title, status: STATUS.inProgress })) }, START, newId).doc
  const taskIds = doc.tasks.map(({ id }) => id)
  specs.forEach(({ session, kind }, i) => {
    doc = attach(doc, { taskId: taskIds[i], ...TARGET, sessionId: session, title: '' }, { at: START, newId }).doc
    if (kind === 'attached') return
    doc = closeBindings(doc, (binding) => binding.sessionId === session, SEAM.closed, START)
    if (kind === 'unlocked') doc = updateTask(doc, { id: taskIds[i], status: STATUS.blocked, block: { reason: 'fbtest wait', hook: { kind: 'time', at: START + SEAM.hookMs } } }, START, () => [], { newId }).doc
  })
  return { doc, newId, taskIds }
}
function seam(t, specs) {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const built = boardOf(specs)
  return { ...boardScheduler(t, built.doc, { newId: built.newId }), taskIds: built.taskIds, newId: built.newId }
}

/** The notice's parts (BOARD_WAKE): headline, labelled lines (each with how often it occurs), entries by task id. */
function parse(text) {
  const lines = text.split('\n')
  const labelled = (label) => lines.filter((line) => line.startsWith(label))
  return {
    text, headline: lines[0], headings: lines.filter((line) => BOARD_WAKE.headingLine.test(line)),
    why: labelled(L.why)[0], clears: labelled(L.clears)[0], quiet: labelled(L.quiet)[0],
    labels: [L.why, L.clears, L.quiet].map((label) => labelled(label).length),
    entry: (id) => WAKE_ENTRY.ofTask(text, id)[0] ?? [],
  }
}
/** The whole-notice parts every board wake carries, once: the heading for `n` tasks first, Why now, Clears when, the quiet exit. */
function assertShape(notice, { n }) {
  assert.equal(notice.headline, BOARD_WAKE.heading(n), 'the one heading line: ' + json(notice.text))
  assert.deepEqual(notice.headings, [BOARD_WAKE.heading(n)], 'one heading for the whole turn, none per task: ' + json(notice.text))
  assert.deepEqual(notice.labels, [1, 1, 1], 'Why now, Clears when and the quiet exit once each: ' + json(notice.text))
  assert.ok(!BOARD_WAKE.numbered.test(notice.text), 'no numbered entries: ' + notice.text)
  assert.ok(notice.why, 'no "Why now:" line: ' + notice.text)
  assert.ok(notice.clears && notice.clears.includes(BOARD_WAKE.idleRule), 'Clears when: back after every completed turn until handled: ' + json(notice.clears))
  assert.ok(notice.quiet && notice.quiet.includes(BOARD_WAKE.notStopped), 'the quiet exit: ending the turn does NOT stop it: ' + json(notice.quiet))
  assert.deepEqual(BOARD_WAKE.oldGaps.filter((old) => (typeof old === 'string' ? notice.clears.includes(old) : old.test(notice.clears))), [], 'no fixed-wait wording: ' + json(notice.clears))
  assert.ok(notice.quiet && BOARD_WAKE.quietChoices.every((word) => notice.quiet.includes(word)), 'the quiet exit names blocked and watching: ' + json(notice.quiet))
}
/**
 * One entry: head (id, quoted title, status) with its tally — `tally` {woken, age} when grouped (the count only from
 * BOARD_WAKE.tally.countFrom on), none when its task woke Fishball alone — a Why line, options for exactly `allowed`.
 */
function assertEntry(notice, task, { status, tally, allowed, refused = [], tools = [], also = [] }) {
  const lines = notice.entry(task.id)
  assert.ok(lines.length, 'no entry for ' + task.id + ': ' + notice.text)
  const text = lines.join('\n')
  const T = BOARD_WAKE.tally
  assert.ok(lines[0].startsWith(WAKE_ENTRY.head(task.id, task.title, status)), 'the head: ' + lines[0])
  if (tally === undefined) assert.ok(!lines[0].includes(T.anyCount) && !lines[0].includes(T.anyAge), 'a lone task\'s entry is unchanged, no tally: ' + lines[0])
  else {
    assert.ok(lines[0].includes(T.unprocessed(tally.age) + ')'), json(T.unprocessed(tally.age)) + ' in the head: ' + lines[0])
    if (tally.woken >= T.countFrom) assert.ok(lines[0].includes(T.count(tally.woken) + T.anyAge), json(T.count(tally.woken)) + ' in the head: ' + lines[0])
    else assert.ok(!lines[0].includes(T.anyCount), 'no count below ' + T.countFrom + ': ' + lines[0])
  }
  assert.ok(WAKE_ENTRY.why(lines), 'a "Why:" line: ' + text)
  const options = WAKE_ENTRY.optionLines(lines)
  assert.deepEqual(options.map((line) => line.trim()[0]), [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].slice(0, options.length), 'lettered options A, B, …: ' + text)
  const offered = options.join('\n')
  for (const move of allowed) assert.ok(offered.includes(move), 'the allowed move ' + move + ' is offered: ' + text)
  for (const move of refused) assert.ok(!offered.includes(move), 'the refused move ' + move + ' is not offered: ' + text)
  for (const tool of tools) assert.ok(offered.includes(tool), 'the action ' + tool + ' is offered: ' + text)
  for (const part of also) assert.ok(text.includes(part), json(part) + ' in the entry: ' + text)
}
const taskOf = (f, id) => f.store.read().tasks.find((task) => task.id === id)
/**
 * (updated, FIX-WAKELOOP) Fishball's turn handled tasks `ids` (each note edited) before the next stop: a manager-lane wake
 * answered by a completed turn that changes nothing about the task backs off instead of waking at the next stop
 * (docs/design/wake-loop-guard). The rows below are about the notice's text and tallies across stops, so each stop
 * follows a handled turn.
 */
let handledNotes = 0
const handled = (f, ids) => f.store.change((doc) => {
  let next = doc
  for (const id of ids) next = updateTask(next, { id, note: 'fbtest handled ' + ++handledNotes }, f.now(), () => [], { newId: f.newId }).doc
  return { doc: next }
})

test('TBWN-UC-01: one stop 5 minutes after two tasks went in_progress (one with no session, one with an idle session) wakes once, grouped: the one heading "Task board: 2 tasks need your follow-up.", Why now, Clears when (NOT stopped by ending the turn, back as soon as idle after each turn), the quiet exit, once each, and per task (never numbered) its head, age in status, no count on a first wake, its unprocessed age, Why, options for every allowed move (taskboard_attach without a session, the session to prompt with one) and waiting for an outside event (taskboard_write_watch_hook)', async (t) => {
  const f = seam(t, [{ title: 'fbtest no session', session: 's-fbtest-gone', kind: 'unattended' }, { title: 'fbtest idle session', session: 's-fbtest-idle', kind: 'attached' }])
  f.advance(5 * MINUTE)
  await f.evaluate('s1')
  assert.equal(f.notices.length, 1, json(f.notices))
  assert.equal(f.notices[0].wake, true)
  const notice = parse(f.notices[0].text)
  assertShape(notice, { n: 2 })
  const [none, idle] = f.taskIds.map((id) => taskOf(f, id))
  // Both wakes were queued by this stop's evaluation and handed over at once: unprocessed for 0s.
  const common = { status: STATUS.inProgress, tally: { woken: 1, age: AGE.zero }, allowed: TABLE[STATUS.inProgress], also: [STATUS.inProgress + ' for ' + AGE.fiveMinutes] }
  assertEntry(notice, none, { ...common, tools: [BOARD_WAKE.attachTool, WAIT_FOR_EVENT] })
  assertEntry(notice, idle, { ...common, tools: ['s-fbtest-idle', WAIT_FOR_EVENT] })
  assert.ok(WAKE_ENTRY.sessionLines(notice.entry(idle.id)).some((line) => line.includes('s-fbtest-idle')), 'the idle session\'s line')
  assert.deepEqual(WAKE_ENTRY.sessionLines(notice.entry(none.id)), [], 'no session line without a session')
})

test('TBWN-DT-01: a blocked task whose time hook resolved wakes alone, so its notice is unchanged ("Task board: 1 task needs your follow-up.", no tally): its entry (status blocked) offers every move the table allows from blocked (awaiting_review, done, dropped) and not watching', async (t) => {
  const f = seam(t, [{ title: 'fbtest unlocked', session: 's-fbtest-unlocked', kind: 'unlocked' }])
  f.advance(TEST_INTERVAL_MS)
  await f.evaluate('s1')
  const task = taskOf(f, f.taskIds[0])
  assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'precondition: the hook resolved in place: ' + json(task))
  const notice = parse(f.notices.at(-1)?.text ?? '')
  assertShape(notice, { n: 1 })
  assertEntry(notice, task, { status: STATUS.blocked, allowed: TABLE[STATUS.blocked], refused: [STATUS.watching] })
})

/**
 * v4 "Decisions taken in the build" (Fired wake; text pieces WATCH_WAKE, evidence WATCH.evidence): a fired watching
 * task's Why and options, and a dependent unlocked by the fire. Test data: the reaction note.
 */
const FIRED = Object.freeze({
  why: (title, kind, age, evidence) => WATCH_WAKE.firedStart(title, kind) + age + WATCH_WAKE.firedEvidence(evidence),
  /** Work moves a watching task's options never offer (v4 §1.2: refused on a watching task). */
  workMoves: Object.freeze(['"done"', '"awaiting_review"', '"blocked"', '"in_progress"']),
  note: 'fbtest then follow up with the release notes',
})
const OPTION = WATCH_WAKE.option
/** v4 §5.2: a work task's way to wait for an outside event (no watching option on work). */
const WAIT_FOR_EVENT = WATCH_WAKE.workWaitOption

test('TBWN-DT-01 (updated, A04): a watching task bound to its own task Session whose poll watch fired keeps status watching and no arm; the fire notice goes only to that task Session\'s lane (its one sentence: watch, kind, evidence, task, no note), never to main; a later stop wakes main for nothing and adds no lane record', async (t) => {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const fixture = schedulerFixture(t, { run: async () => true })
  const taskId = fixture.taskIds[0]
  const SESSION = 'session-fbtest-task-watcher'
  await fixture.bind(taskId, SESSION)
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate('s1')
  const task = fixture.read()
  assert.deepEqual([task.kind, task.status, task.watch?.state], ['watching', STATUS.watching, 'fired'], 'precondition: the watch fired: ' + json(task))
  assert.equal(fixture.notices.length, 0, 'main is not woken by the fire: ' + json(fixture.notices))
  const lane = fixture.laneOf(taskId)
  assert.equal(lane.length, 1, 'one fire notice on the card\'s own task lane: ' + json(lane))
  const [notice] = lane
  assert.deepEqual([notice.wake, notice.target.sessionId, notice.delivery.taskId, fixture.isCurrent(notice)], [true, SESSION, taskId, true], 'directed to the card\'s own Session by card id: ' + json(notice))
  assert.equal(fixture.present(notice), WATCH_WAKE.notice({ hookTitle: WATCH.title, hookKind: WATCH.kind, evidence: WATCH_TEXT.evidence.poll, id: task.id, title: task.title }), 'the fire notice alone: its one sentence')
  assert.deepEqual([fixture.laneCalls.length, fixture.laneCalls[0].taskId], [1, taskId], 'one enqueueForTask by card id')
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s2')
  assert.equal(fixture.notices.length, 0, 'main gets no generic follow-up for the bound, fired watching task')
  assert.equal(fixture.laneOf(taskId).length, 1, 'no extra record on the task lane beside the fire notice')
})

test('TBWN-DT-02 (updated, A04): one fire, two tasks: the watching task bound to its own task Session gets the fire notice on its own lane (the watch, its evidence and the reaction note), never main; its dependent work task (no own Session here) unlocks in the same commit and wakes main alone in its own entry naming the fire ("the constraint you set was lifted … (watching task <id> fired)"); no watching-task entry rides in main\'s notice', async (t) => {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const newId = ids()
  const saved = saveWatch(emptyDoc(), WATCH, { at: START, newId })
  const armed = addArmedWatching(saved.doc, { title: 'fbtest release notice', note: FIRED.note }, saved.hook, START, newId)
  const watcherId = armed.task.id
  const WATCHER_SESSION = 'session-fbtest-task-watcher'
  let doc = attach(armed.doc, { taskId: watcherId, ...TARGET, sessionId: WATCHER_SESSION, title: '' }, { at: START, newId }).doc
  doc = { ...doc, tasks: doc.tasks.map((task) => (task.id === watcherId ? { ...task, taskSessionId: WATCHER_SESSION } : task)) }
  const added = addTasks(doc, { tasks: [{ ...WORK_BRIEF, title: 'fbtest publish', status: STATUS.blocked, block: { reason: 'fbtest waits for the notice', hook: { kind: 'dependency', taskId: watcherId } } }] }, START, newId)
  doc = added.doc
  const dependentId = added.created[0].id
  const f = boardScheduler(t, doc, { newId, runPoll: async () => true })
  assert.equal(f.store.read().tasks.find((x) => x.id === watcherId).status, STATUS.watching, 'precondition: an idle task Session leaves the armed task watching')
  f.advance(WATCH.intervalMs)
  await f.evaluate('s1')
  const [watcher, dependent] = [taskOf(f, watcherId), taskOf(f, dependentId)]
  assert.deepEqual([watcher.status, watcher.watch?.state], [STATUS.watching, 'fired'], 'the watch fired: ' + json(watcher))
  assert.equal(dependent.status, STATUS.blocked, 'the dependent stays blocked: ' + json(dependent))
  assert.deepEqual([dependent.block?.resolution?.kind, dependent.block?.resolution?.taskId, dependent.block?.resolution?.fired], ['dependency', watcherId, true], 'unlocked by the fire: ' + json(dependent.block))
  // A04: the fire notice on the watching task's own lane, to its task Session; main is not handed it.
  const lane = f.laneOf(watcherId)
  assert.equal(lane.length, 1, 'one fire notice on the watching task\'s lane: ' + json(lane))
  const [notice] = lane
  assert.deepEqual([notice.wake, notice.target.sessionId, notice.delivery.taskId, f.isCurrent(notice)], [true, WATCHER_SESSION, watcherId, true])
  assert.ok(f.present(notice).includes(WATCH_TEXT.evidence.poll) && f.present(notice).includes(FIRED.note) && f.present(notice).includes('fbtest release notice'), f.present(notice))
  // The dependent (no own task Session) wakes main alone in its own entry naming the fire; no watching-task entry.
  const wakes = f.notices.filter((n) => n.wake)
  assert.equal(wakes.length, 1, 'one main wake: ' + json(f.notices))
  assert.ok(wakes[0].text.startsWith(BOARD_WAKE.heading(1) + '\n'), 'one heading for the dependent alone: ' + wakes[0].text)
  assert.equal(WAKE_ENTRY.ofTask(wakes[0].text, watcherId).length, 0, 'no watching-task entry in main\'s wake: ' + wakes[0].text)
  const entry = WAKE_ENTRY.ofTask(wakes[0].text, dependentId).flat().join('\n')
  assert.ok(entry.startsWith(WAKE_ENTRY.head(dependentId, 'fbtest publish', STATUS.blocked)) && entry.includes(WATCH_WAKE.lifted) && entry.includes(WATCH_WAKE.liftedBy(watcherId)), 'the dependent entry names the fire: ' + entry)
})

test('TBWN-EP-01: a hostile task title (quotes, a newline, an instruction) is JSON-quoted in its head and never starts a line', async (t) => {
  const f = seam(t, [{ title: HOSTILE_TITLE, session: 's-fbtest-hostile', kind: 'unattended' }])
  await f.evaluate('s1')
  const { text } = f.notices[0]
  assert.ok(text.includes(json(HOSTILE_TITLE)), text)
  assert.ok(!text.split('\n').some((line) => line.startsWith(HOSTILE_TITLE.split('\n')[1])), 'the title broke onto its own line: ' + text)
})

test('TBWN-ADMISSION-AGE: continuous unattended time and admission history survive restart', async (t) => {
  const f = seam(t, [{ title: 'Unattended since creation', session: 'initial', kind: 'unattended' }])
  const [id] = f.taskIds
  const history = () => f.store.read().wakes[id]
  let lastSeq = 0
  for (const [index, age] of [AGE.zero, AGE.gap, AGE.twoGaps].entries()) {
    if (index) f.advance(TEST_INTERVAL_MS)
    if (age === AGE.twoGaps) {
      const saved = structuredClone(history())
      f.restart()
      assert.deepEqual(history(), saved)
    }
    await handled(f, [id]) // (updated, FIX-WAKELOOP) see handled()
    await f.evaluate(index + 1)
    assert.equal(f.notices.length, index + 1)
    const { text } = f.notices.at(-1)
    assert.ok(text.includes(id) && text.includes(STATUS.inProgress + ' for ' + age + ')'), text)
    assert.equal(history().lastAt, f.now())
    assert.ok(history().lastSeq > lastSeq)
    lastSeq = history().lastSeq
  }
})

test('TBWN-ST-01: the streak: wakes at 0, +30 s, (restart) +60 s count 1, 2, 3 with since kept (stored {since, count}); alone, A\'s notice stays unchanged (no tally); at +60 s B is due too: grouped, A "woken 3×; unprocessed for 1m", B (its own first wake) no count, "unprocessed for 0s"; A running is no longer due: its streak is removed, no wake names it and B alone is unchanged again; idle again, A\'s streak restarts (no count, 0s) beside B "woken 3×; unprocessed for 1m"', async (t) => {
  const f = seam(t, [{ title: 'fbtest streak', session: 's-fbtest-streak', kind: 'unattended' }, { title: 'fbtest late', session: 's-fbtest-late', kind: 'attached' }])
  const [a, b] = f.taskIds
  // B is not due until +60 s: its session runs.
  f.states['s-fbtest-late'] = SESSION_STATE.running
  const streak = (id) => f.store.read().wakes?.[id]?.streak
  // entries: [id, tally] (tally undefined: the task woke alone and its entry is unchanged).
  // (updated, FIX-WAKELOOP) handle: the tasks whose earlier wake this stop's turn answered, handled in it (see handled()).
  const step = async (stop, { n, entries, handle = [] }) => {
    await handled(f, handle)
    await f.evaluate(stop)
    const notice = parse(f.notices.at(-1).text)
    assertShape(notice, { n })
    for (const [id, tally] of entries) assertEntry(notice, taskOf(f, id), { status: STATUS.inProgress, tally, allowed: TABLE[STATUS.inProgress] })
    return notice
  }
  const t0 = f.now()
  await step('s1', { n: 1, entries: [[a]] })
  assert.deepEqual(streak(a), { since: t0, count: 1 })
  f.advance(TEST_INTERVAL_MS)
  await step('s2', { n: 1, entries: [[a]], handle: [a] })
  assert.deepEqual(streak(a), { since: t0, count: 2 })
  f.restart()
  f.advance(TEST_INTERVAL_MS)
  f.states['s-fbtest-late'] = SESSION_STATE.idle
  await step('s3', { n: 2, handle: [a], entries: [[a, { woken: 3, age: AGE.twoGaps }], [b, { woken: 1, age: AGE.zero }]] })
  assert.deepEqual([streak(a), streak(b)], [{ since: t0, count: 3 }, { since: f.now(), count: 1 }], 'persisted across the restart')
  // A gets a running session: no longer due.
  await f.store.change((doc) => ({ doc: attach(doc, { taskId: a, ...TARGET, sessionId: 's-fbtest-again', title: '' }, { at: f.now(), newId: f.newId }).doc }))
  f.states['s-fbtest-again'] = SESSION_STATE.running
  f.advance(TEST_INTERVAL_MS)
  const without = await step('s4', { n: 1, entries: [[b]], handle: [b] })
  assert.deepEqual(without.entry(a), [], 'A is not named while its session runs')
  assert.equal(streak(a), undefined, 'A\'s streak is removed once it is no longer due')
  // (updated, FIX-WAKELOOP) B's wake of s4 is answered by a handled turn; handled before A turns idle, so that commit
  // does not itself wake A ahead of the stop.
  await handled(f, [b])
  f.states['s-fbtest-again'] = SESSION_STATE.idle
  f.advance(TEST_INTERVAL_MS)
  await step('s5', { n: 2, entries: [[a, { woken: 1, age: AGE.zero }], [b, { woken: 3, age: AGE.twoGaps }]] })
  assert.deepEqual(streak(a), { since: f.now(), count: 1 }, 'A\'s streak restarts')
})
