// TBWN: the board wake as a wake notice (the wake prompt optimization, the lead 2026-12-08: the board part of its
// requirements, D3; design docs/design/wake-prompt-optimization §8.2–§8.5), at the scheduler seam (src/scheduler.js
// createScheduler over an in-memory board built with the board's own operations, an injected clock, mocked timers).
// Black box from those requirements only (expected values: ../system/constants/wake.mjs BOARD_WAKE, WAKE_ENTRY; the
// status table of C §3.1 in unit/constants.mjs TABLE; ages by fishball-shared ageText's rule, worked out by hand):
// - the headline "Task board: <n> task(s) need(s) you; the longest-standing has woken you <k>× over <age>." (k the
//   highest per-unit streak count among the woken units, age = now − the earliest streak since); "Why now: ";
//   "Clears when: " saying ending the turn does NOT stop it and (the wake idle trigger, 2026-12-10) that the board wakes
//   Fishball again as soon as it is idle after each of its turns, with no 30 s wording; the quiet exit naming blocked / watching;
// - per entry: id, JSON-quoted title, status, its age in that status, "woken <w>× since <age> ago", session lines, a
//   "Why:" line, lettered options listing every move allowedTargets permits now (and no move it refuses) and the actions
//   of the unit kind (no session: taskboard_attach; an idle session: prompt it; a fired watch: its watch named);
// - the streak wakes[unitId].streak = {since, count}: +1 per reserved wake (since kept), removed when the unit is no
//   longer due, persisted (a scheduler restart keeps it); wake timing unchanged (wake-persist, TBPS-BVA-01).
// See USE-CASES.md (TBWN-*).
import assert from 'node:assert/strict'
import test from 'node:test'
import { addTasks, armWatchingTask, updateTask } from '../src/board.js'
import { attach, closeBindings } from '../src/tasks.js'
import { emptyDoc } from '../src/store.js'
import { saveWatch } from '../src/watches.js'
import { BOARD_WAKE, HOSTILE_TITLE, SESSION_STATE, STATUS, TABLE, WAKE_ENTRY, TEST_INTERVAL_MS, WATCH_TABLE } from './unit/constants.mjs'
import { START, WATCH, boardScheduler, ids, schedulerFixture } from './unit/scheduler.mjs'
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
  let doc = addTasks(emptyDoc(), { tasks: specs.map(({ title }) => ({ title, status: STATUS.inProgress })) }, START, newId).doc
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

/** The notice's parts (BOARD_WAKE): headline groups, labelled lines, entries by task id. */
function parse(text) {
  const lines = text.split('\n')
  const match = BOARD_WAKE.headline.exec(lines[0])
  const labelled = (label) => lines.find((line) => line.startsWith(label))
  return {
    text, headline: lines[0], n: Number(match?.[1]), k: Number(match?.[3]), age: match?.[4],
    why: labelled(L.why), clears: labelled(L.clears), quiet: labelled(L.quiet),
    entry: (id) => WAKE_ENTRY.ofTask(text, id)[0] ?? [],
  }
}
/** The whole-notice parts every board wake carries. */
function assertShape(notice, { n, k, age }) {
  assert.ok(BOARD_WAKE.headline.test(notice.headline), 'the headline: ' + json(notice.headline))
  assert.deepEqual([notice.n, notice.k, notice.age], [n, k, age], 'n, k, age in ' + json(notice.headline))
  assert.ok(notice.headline.startsWith(BOARD_WAKE.headlineStart(n)), 'pluralized: ' + notice.headline)
  assert.ok(notice.why, 'no "Why now:" line: ' + notice.text)
  assert.ok(notice.clears && BOARD_WAKE.notStopped.test(notice.clears) && notice.clears.includes(BOARD_WAKE.idleRule), 'Clears when: ending the turn does NOT stop it, back as soon as idle: ' + json(notice.clears))
  assert.deepEqual(BOARD_WAKE.oldGaps.filter((old) => (typeof old === 'string' ? notice.clears.includes(old) : old.test(notice.clears))), [], 'no fixed-wait wording: ' + json(notice.clears))
  assert.ok(notice.quiet && BOARD_WAKE.quietChoices.every((word) => notice.quiet.includes(word)), 'the quiet exit names blocked and watching: ' + json(notice.quiet))
}
/** One entry: head (id, quoted title, status), "woken <w>× since <age> ago", a Why line, options for exactly `allowed`. */
function assertEntry(notice, task, { status, woken, since, allowed, refused = [], tools = [], also = [] }) {
  const lines = notice.entry(task.id)
  assert.ok(lines.length, 'no entry for ' + task.id + ': ' + notice.text)
  const text = lines.join('\n')
  assert.ok(lines[0].startsWith(WAKE_ENTRY.head(task.id, task.title, status)), 'the head: ' + lines[0])
  assert.ok(text.includes(BOARD_WAKE.woken(woken, since)), json(BOARD_WAKE.woken(woken, since)) + ' missing: ' + text)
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

test('TBWN-UC-01: one stop 5 minutes after two tasks went in_progress (one with no session, one with an idle session) wakes once: the headline "2 tasks need you; … woken you 1× over 0s.", Why now, Clears when (NOT stopped by ending the turn, back as soon as idle after each turn), the quiet exit, and per task its head, age in status, "woken 1× since 0s ago", Why, options for every allowed move (taskboard_attach without a session, the session to prompt with one) and waiting for an outside event (taskboard_write_watch_hook)', async (t) => {
  const f = seam(t, [{ title: 'fbtest no session', session: 's-fbtest-gone', kind: 'unattended' }, { title: 'fbtest idle session', session: 's-fbtest-idle', kind: 'attached' }])
  f.advance(5 * MINUTE)
  await f.evaluate('s1')
  assert.equal(f.notices.length, 1, json(f.notices))
  assert.equal(f.notices[0].wake, true)
  const notice = parse(f.notices[0].text)
  assertShape(notice, { n: 2, k: 1, age: AGE.zero })
  const [none, idle] = f.taskIds.map((id) => taskOf(f, id))
  const common = { status: STATUS.inProgress, woken: 1, since: AGE.zero, allowed: TABLE[STATUS.inProgress], also: [AGE.fiveMinutes] }
  assertEntry(notice, none, { ...common, tools: [BOARD_WAKE.attachTool, WAIT_FOR_EVENT] })
  assertEntry(notice, idle, { ...common, tools: ['s-fbtest-idle', WAIT_FOR_EVENT] })
  assert.ok(WAKE_ENTRY.sessionLines(notice.entry(idle.id)).some((line) => line.includes('s-fbtest-idle')), 'the idle session\'s line')
  assert.deepEqual(WAKE_ENTRY.sessionLines(notice.entry(none.id)), [], 'no session line without a session')
})

test('TBWN-DT-01: a blocked task whose time hook resolved: its entry (status blocked, "woken 1×") offers every move the table allows from blocked (awaiting_review, done, dropped) and not watching', async (t) => {
  const f = seam(t, [{ title: 'fbtest unlocked', session: 's-fbtest-unlocked', kind: 'unlocked' }])
  f.advance(TEST_INTERVAL_MS)
  await f.evaluate('s1')
  const task = taskOf(f, f.taskIds[0])
  assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'precondition: the hook resolved in place: ' + json(task))
  const notice = parse(f.notices.at(-1)?.text ?? '')
  assertShape(notice, { n: 1, k: 1, age: AGE.zero })
  assertEntry(notice, task, { status: STATUS.blocked, woken: 1, since: AGE.zero, allowed: TABLE[STATUS.blocked], refused: [STATUS.watching] })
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

test('TBWN-DT-01: a watching task whose poll watch fired (status still watching, no note, no session): its entry quotes the watch, its kind, age and evidence, says it has no reaction note, and offers React now (taskboard_attach), keep watching (re-arm) and dropped only', async (t) => {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const fixture = schedulerFixture(t, { run: async () => true })
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate('s1')
  const task = fixture.read()
  assert.deepEqual([task.kind, task.status, task.watch?.state], ['watching', STATUS.watching, 'fired'], 'precondition: the watch fired: ' + json(task))
  const notice = parse(fixture.notices.at(-1)?.text ?? '')
  assertShape(notice, { n: 1, k: 1, age: AGE.zero })
  assertEntry(notice, task, {
    status: STATUS.watching, woken: 1, since: AGE.zero, allowed: WATCH_TABLE[STATUS.watching], refused: FIRED.workMoves,
    tools: [OPTION.react, OPTION.keep, OPTION.drop],
    // Created armed at START, fired an interval later: watching for that long.
    also: [STATUS.watching + ' for ' + AGE.interval, FIRED.why(WATCH.title, WATCH.kind, AGE.zero, WATCH_TEXT.evidence.poll) + WATCH_WAKE.noNote],
  })
})

test('TBWN-DT-02: one fire, one wake: the fired watching task (a reaction note, an idle session) quotes its reaction and offers to prompt that session; the work task blocked on it by a dependency unlocks in the same commit and rides in the same notice ("the constraint you set was lifted … (watching task <id> fired)")', async (t) => {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const newId = ids()
  const saved = saveWatch(emptyDoc(), WATCH, { at: START, newId })
  const armed = armWatchingTask(saved.doc, { task: { title: 'fbtest release mail', note: FIRED.note } }, saved.hook, START, newId)
  const watcherId = armed.task.id
  let doc = attach(armed.doc, { taskId: watcherId, ...TARGET, sessionId: 's-fbtest-watcher', title: '' }, { at: START, newId }).doc
  const added = addTasks(doc, { tasks: [{ title: 'fbtest publish', status: STATUS.blocked, block: { reason: 'fbtest waits for the mail', hook: { kind: 'dependency', taskId: watcherId } } }] }, START, newId)
  doc = added.doc
  const dependentId = added.created[0].id
  const f = boardScheduler(t, doc, { newId, runPoll: async () => true })
  assert.equal(f.store.read().tasks.find((x) => x.id === watcherId).status, STATUS.watching, 'precondition: an idle session leaves the armed task watching')
  f.advance(WATCH.intervalMs)
  await f.evaluate('s1')
  const [watcher, dependent] = [taskOf(f, watcherId), taskOf(f, dependentId)]
  assert.deepEqual([watcher.status, watcher.watch?.state], [STATUS.watching, 'fired'], 'the watch fired: ' + json(watcher))
  assert.equal(dependent.status, STATUS.blocked, 'the dependent stays blocked: ' + json(dependent))
  assert.deepEqual([dependent.block?.resolution?.kind, dependent.block?.resolution?.taskId, dependent.block?.resolution?.fired], ['dependency', watcherId, true], 'unlocked by the fire: ' + json(dependent.block))
  const wakes = f.notices.filter((n) => n.wake)
  assert.equal(wakes.length, 1, 'one wake carries both: ' + json(f.notices))
  const notice = parse(wakes[0].text)
  assertShape(notice, { n: 2, k: 1, age: AGE.zero })
  assertEntry(notice, watcher, {
    status: STATUS.watching, woken: 1, since: AGE.zero, allowed: WATCH_TABLE[STATUS.watching], refused: FIRED.workMoves,
    tools: [OPTION.reactPrompt(['s-fbtest-watcher']), OPTION.keep, OPTION.drop],
    also: [FIRED.why(WATCH.title, WATCH.kind, AGE.zero, WATCH_TEXT.evidence.poll), WATCH_WAKE.reaction(FIRED.note)],
  })
  assert.ok(!notice.entry(watcherId).join('\n').includes(WATCH_WAKE.noNote.trim()), 'a note is quoted, not reported missing')
  assertEntry(notice, dependent, { status: STATUS.blocked, woken: 1, since: AGE.zero, allowed: TABLE[STATUS.blocked], refused: [OPTION.keep], also: [WATCH_WAKE.lifted, WATCH_WAKE.liftedBy(watcherId)] })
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
    await f.evaluate(index + 1)
    assert.equal(f.notices.length, index + 1)
    const { text } = f.notices.at(-1)
    assert.ok(text.includes(id) && text.includes(STATUS.inProgress + ' for ' + age + ')'), text)
    assert.equal(history().lastAt, f.now())
    assert.ok(history().lastSeq > lastSeq)
    lastSeq = history().lastSeq
  }
})

test('TBWN-ST-01: the streak: wakes at 0, +30 s, (restart) +60 s count 1, 2, 3 with since kept (stored {since, count}); a second task due at +60 s gets its own 1 and the headline takes the highest count and the earliest since (2 tasks, 3× over 1m); the first task running is no longer due: its streak is removed and no wake names it; idle again, its streak restarts at 1', async (t) => {
  const f = seam(t, [{ title: 'fbtest streak', session: 's-fbtest-streak', kind: 'unattended' }, { title: 'fbtest late', session: 's-fbtest-late', kind: 'attached' }])
  const [a, b] = f.taskIds
  // B is not due until +60 s: its session runs.
  f.states['s-fbtest-late'] = SESSION_STATE.running
  const streak = (id) => f.store.read().wakes?.[id]?.streak
  const step = async (stop, { n, k, age, entries }) => {
    await f.evaluate(stop)
    const notice = parse(f.notices.at(-1).text)
    assertShape(notice, { n, k, age })
    for (const [id, woken, since] of entries) assertEntry(notice, taskOf(f, id), { status: STATUS.inProgress, woken, since, allowed: TABLE[STATUS.inProgress] })
    return notice
  }
  const t0 = f.now()
  await step('s1', { n: 1, k: 1, age: AGE.zero, entries: [[a, 1, AGE.zero]] })
  assert.deepEqual(streak(a), { since: t0, count: 1 })
  f.advance(TEST_INTERVAL_MS)
  await step('s2', { n: 1, k: 2, age: AGE.gap, entries: [[a, 2, AGE.gap]] })
  assert.deepEqual(streak(a), { since: t0, count: 2 })
  f.restart()
  f.advance(TEST_INTERVAL_MS)
  f.states['s-fbtest-late'] = SESSION_STATE.idle
  await step('s3', { n: 2, k: 3, age: AGE.twoGaps, entries: [[a, 3, AGE.twoGaps], [b, 1, AGE.zero]] })
  assert.deepEqual([streak(a), streak(b)], [{ since: t0, count: 3 }, { since: f.now(), count: 1 }], 'persisted across the restart')
  // A gets a running session: no longer due.
  await f.store.change((doc) => ({ doc: attach(doc, { taskId: a, ...TARGET, sessionId: 's-fbtest-again', title: '' }, { at: f.now(), newId: f.newId }).doc }))
  f.states['s-fbtest-again'] = SESSION_STATE.running
  f.advance(TEST_INTERVAL_MS)
  const without = await step('s4', { n: 1, k: 2, age: AGE.gap, entries: [[b, 2, AGE.gap]] })
  assert.deepEqual(without.entry(a), [], 'A is not named while its session runs')
  assert.equal(streak(a), undefined, 'A\'s streak is removed once it is no longer due')
  f.states['s-fbtest-again'] = SESSION_STATE.idle
  f.advance(TEST_INTERVAL_MS)
  await step('s5', { n: 2, k: 3, age: AGE.twoGaps, entries: [[a, 1, AGE.zero], [b, 3, AGE.twoGaps]] })
  assert.deepEqual(streak(a), { since: f.now(), count: 1 }, 'A\'s streak restarts')
})
