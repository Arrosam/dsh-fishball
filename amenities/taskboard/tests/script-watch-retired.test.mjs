// Script watches (kind "poll") are retired when the board starts on a stored board that still holds them: the backup and
// the one write, the read-only marker, who is told, what a retired card may still do, and that a failure leaves the board
// as it was. Written from the approved requirements alone (docs/design/remove-script-watch).
// Techniques: EP (arm: armed, checking, no kind, no definition, fired, dropped, claimed), decision tables (who is told;
// who may change a retired card), state transitions (start, restart, failed start, drop, reopen), BVA (0 waiters / 1).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { FAKE_CORE, WAIT } from './system/constants.mjs'
import { Taskboard, worldOptions } from './system/world.mjs'
import { TB2A, clone, evaluateContexts, indexWorld } from './tb2a/world.mjs'
import { P, T1, W1, accepted, json, procedureTask, refused, settle, until, work, world } from './ps1-worker/world.mjs'
import { ROUTE, heldDeletion } from './ps1-worker/unstarted.mjs'
import { move } from './ps1-worker/failures.mjs'
import { coordinatorHarness, makeWatchInput } from './watch-slice-a/helpers.mjs'
import {
  DOMAIN, FAR, LANE, NOTICE, POLL_DEF, REFUSED, RETIRED, SECRET, armOf, at, awayFrom, blockIn, blockOn, board, boardOf, card, firedOf, holding, laneOf, lose, markerOf,
  noticeId, notices, pollHook, remembering, restarted, route, sessionOf, start, stepOf, storedBoard, textOf, timerHook, unsent, upgraded, viewOf, waiter,
} from './script-watch/world.mjs'

const S = TB2A.status
const T = TB2A.tool
const [H1, H2, H3, H4, H5] = [1, 2, 3, 4, 5].map((n) => pollHook(n))
const TIMER = timerHook(1)
/** One armed script watch on card 1, and what a case adds to it. */
const one = (options = {}, tasks = []) => ({ hooks: [H1], tasks: [card(1, armOf(H1), options), ...tasks] })
const activity = (w, id) => w.doc().activity[id] ?? []
const isRetired = (watch) => watch?.kind === 'poll' && watch.state === RETIRED
function assertRetired(watch, arm, label) {
  assert.deepEqual([watch?.id, watch?.title, watch?.armedAt, watch?.kind, watch?.state], [arm.id, arm.title, arm.armedAt, 'poll', RETIRED], label + ': ' + json(watch))
  assert.ok(Number.isFinite(watch.retiredAt), label + ': when it was retired: ' + json(watch))
  assert.deepEqual(['hookId', 'dueAt', 'attemptId', 'reopened'].filter((key) => Object.hasOwn(watch, key)), [], label)
}
/** The one write that removed the scripts: the board before and after it, and the file's bytes it replaced. */
function retiringWrite(w, disk) {
  const index = w.writes().findIndex((doc) => !json(doc).includes(SECRET))
  assert.ok(index >= 0, 'some write removes the scripts')
  const bytes = disk.states[index]
  return { index, bytes, before: JSON.parse(bytes).global, after: w.writes()[index] }
}
/** What the row logged that says definitions were removed, and how many writes stood then. */
const saysRemoved = (w) => w.state.logs.map(({ line, writes }) => ({ text: line.map(String).join(' '), writes })).filter(({ text }) => /definition/i.test(text) && /\bremov/i.test(text) && !/\b(?:not|nothing)\b[^.;]*\bremov|\bno\b[^.;]*definition/i.test(text))
const without = ({ watch: _watch, updatedAt: _updated, ...task }) => task

// ------------------------------------------------------------------------------------------------ R2: the upgrade
for (const [label, content] of [
  ['an empty board', {}],
  ['a board whose only watches are timers', { hooks: [TIMER], tasks: [card(1, armOf(TIMER), { led: true }), card(2, undefined)] }],
]) {
  test('SW-U1 ' + label + ' is not migrated: no backup, no arm, definition or activity changes over two starts', async (t) => {
    const { w, disk } = await upgraded(t, content)
    const next = await restarted(t, w, disk)
    assert.deepEqual(disk.files(), [DOMAIN + '.json'])
    assert.deepEqual(next.doc().watchHooks, content.hooks ?? [])
    for (const task of content.tasks ?? []) assert.deepEqual([next.task(task.id).watch, activity(next, task.id)], [task.watch, []])
    assert.deepEqual(notices(next), [])
  })
}

const NO_KIND = (() => { const { kind: _kind, ...arm } = armOf(H4); return arm })()
const LOST = armOf({ id: 'wh_fbtest_lost', title: 'fbtest lost hook', kind: 'poll' })
/** [what, its arm, the card's other fields]: every arm that had not fired, two of them of one definition. */
const UNFIRED = Object.freeze([
  ['armed', armOf(H1), { led: true }], ['another card of the same definition', armOf(H1, { id: 'wa_fbtest_shared' })], ['being checked', armOf(H2, { attemptId: 'wp_fbtest' })],
  ['an arm without its own kind', NO_KIND], ['an arm whose definition is gone', LOST], ['dropped', armOf(H2, { id: 'wa_fbtest_dropped' }), { status: S.dropped, closedAt: 1 }],
])
const FIRED = firedOf(H3, { attemptId: 'wp_fbtest_late' })
const MIXED = Object.freeze({
  hooks: [H1, TIMER, H2, H3, H4, H5],
  tasks: [...UNFIRED.map(([, arm, more], i) => card(i + 1, arm, { version: i + 3, ...more })), card(7, FIRED, { version: 9 }), card(8, armOf(TIMER), { led: true })],
})

test('SW-U2 one write behind one byte-exact backup removes every definition and retires every unfired arm; version, status and all else stay', async (t) => {
  const { w, disk } = await upgraded(t, MIXED)
  const { index, bytes, before, after } = retiringWrite(w, disk)
  for (const doc of w.writes().slice(0, index)) assert.deepEqual([doc.watchHooks, doc.tasks.map((x) => x.watch)], [before.watchHooks, before.tasks.map((x) => x.watch)], 'nothing is retired before that write')
  const backups = disk.backups()
  assert.equal(backups.length, 1, json(disk.files()))
  assert.ok(disk.backup(backups[0]) === bytes, 'the backup is the file as it was, byte for byte')
  assert.deepEqual(after.watchHooks, [TIMER], 'shared and orphan definitions are gone, the timer stays')
  const task = (doc, n) => doc.tasks.find((x) => x.id === at(n))
  UNFIRED.forEach(([label, arm], i) => assertRetired(task(after, i + 1).watch, arm, label))
  for (const old of before.tasks) assert.deepEqual(without(after.tasks.find((x) => x.id === old.id)), without(old), 'only its arm changes')
  assert.deepEqual(task(after, 8), task(before, 8), 'the timer card is untouched')
  const { hookId: _hook, dueAt: _due, attemptId: _attempt, ...kept } = FIRED
  assert.deepEqual(task(after, 7).watch, kept, 'a fired arm loses only what could run')
  const said = saysRemoved(w)
  assert.equal(said.length, 1, 'one log line says so: ' + json(w.state.logs))
  assert.ok(said[0].writes > index, 'and only after the write')
})

test('SW-U3 each card\'s activity names the backup and the number of definitions removed, once; no script text is left anywhere', async (t) => {
  const { w, disk } = await upgraded(t, MIXED)
  const [backup] = disk.backups()
  assert.ok(backup, 'a backup was made: ' + json(disk.files()))
  for (let n = 1; n <= 7; n += 1) {
    const lines = activity(w, at(n)).filter((line) => line.text.includes(backup))
    assert.equal(lines.length, 1, 'card ' + n + ': ' + json(activity(w, at(n))))
    assert.match(lines[0].text.replace(backup, ''), /\b5\b/, 'the definitions removed')
  }
  assert.deepEqual(activity(w, at(8)), [], 'the timer card has no such line')
  const answers = {
    file: disk.bytes(), page: w.state.page.spec.frame(), route: await board(w), main: await w.manage(P.default, W1.read, {}), project: await w.manage(P.own, W1.read, {}),
    own: await w.own(at(1), 'taskboard_read_own', { taskId: at(1) }), prompt: evaluateContexts(await w.infoOf(P.own)), queued: [...w.io.task, ...w.io.project],
  }
  for (const [name, answer] of Object.entries(answers)) assert.ok(!json(answer).includes(SECRET), name + ' shows a script')
  assert.equal(answers.own.ok, true, 'precondition: ' + json(answers.own))
})

test('SW-U4 a definition no card uses is removed behind a backup, and nobody is told', async (t) => {
  const { w, disk } = await upgraded(t, { hooks: [H5] })
  assert.deepEqual([disk.backups().length, w.doc().watchHooks, notices(w)], [1, [], []])
})

test('SW-U5 a second and a third start change nothing more: one backup, one activity line, no new notice', async (t) => {
  let { w, disk } = await upgraded(t, one({ led: true }, [waiter(2, at(1))]))
  assert.equal(notices(w).length, 2, 'precondition: both were told at the first start')
  const [watch, backups, lines] = [w.task(at(1)).watch, disk.backups(), activity(w, at(1)).length]
  assert.equal(backups.length, 1)
  for (let i = 0; i < 2; i += 1) {
    w = await restarted(t, w, disk)
    assert.deepEqual([w.task(at(1)).watch, disk.backups(), activity(w, at(1)).length, notices(w)], [watch, backups, lines, []])
  }
})

test('SW-U6 a stored board of the version before is upgraded first, with its own backup', async (t) => {
  const disk = storedBoard(t, boardOf(one()))
  fs.writeFileSync(disk.file, disk.bytes().replace('"version":2', '"version":1'))
  const w = await start(t, disk)
  assert.ok(isRetired(w.task(at(1)).watch), json(w.task(at(1)).watch))
  assert.deepEqual([disk.files().filter((name) => name.includes('.pre-watch-v2-')).length, disk.backups().length], [1, 1])
})

/** A card of Project CHILD whose timer is replaced by a script while `hold(w)` keeps its closing half done; answers that stored board. */
async function claimed(t, hold) {
  const w = await world(t, { doc: boardOf({ hooks: [TIMER], tasks: [card(1, armOf(TIMER), { projectId: P.child, led: true })] }) })
  await hold(w)
  const doc = clone(w.doc())
  w.stopRow()
  return { ...doc, watchHooks: [H1], tasks: doc.tasks.map((x) => (x.id === at(1) ? { ...x, watch: armOf(H1) } : x)) }
}
for (const [label, hold, holds] of [
  ['a Project deletion', (w) => heldDeletion(w, P.child), (doc) => doc.deletion?.task_ids.includes(at(1))],
  ['a close', async (w) => {
    w.core.instance.taskCards.withdrawTask = () => new Promise(() => {})
    void w.ownerPost(ROUTE.drop, { taskId: at(1), expectedVersion: w.task(at(1)).version })
    await until(() => w.doc().closing?.taskId === at(1), 'the close is in progress')
  }, (doc) => doc.closing?.taskId === at(1)],
]) {
  test('SW-U7 a card claimed by ' + label + ' in progress is retired like any other', async (t) => {
    const doc = await claimed(t, hold)
    assert.ok(holds(doc), 'precondition: claimed: ' + json([doc.deletion, doc.closing]))
    const disk = storedBoard(t, doc)
    const w = await start(t, disk)
    const { after } = retiringWrite(w, disk)
    assert.ok(holds(after), 'the claim stands')
    assertRetired(after.tasks.find((x) => x.id === at(1)).watch, armOf(H1), label)
    assert.equal(disk.backups().length, 1)
    await until(() => w.task(at(1)).status === S.dropped, 'the restart finishes what held it')
    await w.settle(12)
    assert.deepEqual([await readers(w, at(1), true), holding(w), unsent(w.doc())], [[], [], []], 'held, then closed: nobody reads it and nothing of it is stored')
  })
}

/** A start that is expected to leave the board unavailable; answers what it showed. */
async function failedStart(t, disk) {
  const w = await indexWorld(t, { disk, attaches: false })
  await until(() => w.warnings.length > 0 || w.state.mainSetups.length > 0, 'the start ended')
  await settle(12)
  const { status, body } = await route(w, 'GET', 'board')
  w.stopRow()
  return { w, status, code: body.code }
}
const root = process.getuid?.() === 0
for (const [label, breaks, mends, backups] of [
  ['the backup cannot be written', (disk) => fs.chmodSync(disk.dir, 0o555), (disk) => fs.chmodSync(disk.dir, 0o755), 0],
  ['the write fails', (disk) => { disk.refuse = (next) => !json(next).includes(SECRET) }, (disk) => { disk.refuse = () => false }, 1],
]) {
  test('SW-U8 when ' + label + ' the stored board stays as it was, the board is unavailable, says so and runs nothing; the next start upgrades it', { skip: root && 'root writes anywhere' }, async (t) => {
    const disk = storedBoard(t, boardOf(MIXED))
    const { tasks, watchHooks } = disk.read()
    breaks(disk)
    let failed
    try { failed = await failedStart(t, disk) } finally { mends(disk) }
    assert.deepEqual([failed.status, failed.code], [503, 'board-unavailable'])
    assert.deepEqual([disk.read().tasks, disk.read().watchHooks], [tasks, watchHooks], 'the stored board')
    assert.deepEqual([failed.w.state.mainSetups.length, failed.w.queueCalls.enqueueForTask.length + failed.w.queueCalls.enqueueForProject.length], [0, 0], 'no tool, nobody told')
    assert.match(json(failed.w.warnings), /script watch|upgrade|migrat|retire/i)
    assert.equal(disk.backups().length, backups)
    assert.deepEqual(saysRemoved(failed.w), [], 'no line says that definitions were removed')
    const w = await start(t, disk)
    assert.ok(isRetired(w.task(at(1)).watch))
    assert.equal(disk.backups().length, backups + 1, 'a new backup of its own')
  })
}

test('SW-U9 a backup never overwrites a file that has its name', async (t) => {
  // Two boards started at one instant: the name the first one's backup got is taken at the second.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const taken = (await upgraded(t, one())).disk.backups()
  assert.equal(taken.length, 1, 'precondition: a name')
  const disk = storedBoard(t, boardOf(one()))
  for (const name of taken) fs.writeFileSync(path.join(disk.dir, name), 'fbtest ' + name)
  const w = await indexWorld(t, { disk, attaches: false })
  await until(() => disk.backups().length > taken.length || w.warnings.length > 0 || w.state.mainSetups.length > 0, 'the start ended')
  await settle(12)
  for (const name of taken) assert.equal(disk.backup(name), 'fbtest ' + name)
  const own = disk.backups().filter((name) => !taken.includes(name))
  // Either answer is allowed: a name of its own, or no upgrade at all.
  if (own.length === 0) assert.deepEqual([(await route(w, 'GET', 'board')).status, json(disk.read()).includes(SECRET)], [503, true])
  else assert.deepEqual([own.length, disk.backup(own[0]).includes(SECRET), isRetired(w.doc().tasks.find((x) => x.id === at(1)).watch)], [1, true, true])
})

test('SW-U10 a watch that fired before the upgrade still satisfies its dependents and its waiting notice is delivered once, under its own identity', async (t) => {
  const due = { ...armOf(TIMER), dueAt: 2000 }
  const first = await world(t, { doc: boardOf({ hooks: [TIMER], tasks: [card(1, due, { led: true })] }) })
  await until(() => first.task(at(1)).watch.state === 'fired', 'precondition: it fired')
  await first.settle(12)
  const key = 'watch:' + due.id
  const waiting = first.io.task.filter((r) => r.key === key && r.handed === null).map(clone)
  assert.equal(waiting.length, 1, 'precondition: its notice waits in core\'s queue')
  first.stopRow()
  const { outbox: _outbox, ...doc } = clone(first.doc())
  const asScript = (x) => ({ ...x, watch: { ...x.watch, hookId: H1.id, title: H1.title, kind: 'poll' } })
  const tasks = [...doc.tasks.map((x) => (x.id === at(1) ? asScript(x) : x)), waiter(2, at(1)), waiter(3, at(1), { step: true })]
  const w = await start(t, storedBoard(t, { ...doc, watchHooks: [H1], tasks }))
  w.io.task.unshift(...waiting)
  const { state, firedAt, evidence, id } = first.task(at(1)).watch
  const now = w.task(at(1)).watch
  assert.deepEqual([now.state, now.firedAt, now.evidence, now.id, Object.hasOwn(now, 'hookId')], [state, firedAt, evidence, id, false])
  for (const n of [2, 3]) assert.ok(blockIn(w.task(at(n))).unlockedAt, 'waiter ' + n + ' is released: ' + json(blockIn(w.task(at(n)))))
  assert.deepEqual(notices(w), [], 'nothing was retired unfired')
  const read = []
  for (let i = 0; i < 3; i += 1) read.push(...await w.taskTurn(at(1)))
  assert.equal(read.filter((r) => r.key === key).length, 1, json(read.map((r) => r.key)))
})

// ------------------------------------------------------------------------------------------------ R4: who is told
for (const [label, options, lane] of [
  ['its own task session', { led: true }, LANE.task(at(1))],
  ['its Project when it has none', {}, LANE.project(P.own)],
  ['main for Default Project', { projectId: P.default }, LANE.main],
]) {
  test('SW-N1 the retired card is told once to ' + label + ', and is never followed up by itself', async (t) => {
    const { w } = await upgraded(t, one(options))
    const got = notices(w)
    assert.deepEqual(got.map((r) => r.key), [noticeId(w, at(1), armOf(H1).id)])
    const [{ wake, payloadRef }] = got
    assert.deepEqual([wake, payloadRef.taskIds, payloadRef.retiredArmId, laneOf(got[0])], [true, [at(1)], armOf(H1).id, lane])
    if (lane[0] !== 'task') assert.equal(payloadRef.projectId, options.projectId ?? P.own)
    assert.deepEqual(['watchId', 'instruction'].filter((name) => payloadRef[name] !== undefined), [])
    const text = textOf(w, got[0])
    assert.ok(text.includes('fbtest watching card 1'), text)
    assert.match(text, /\b(?:stopp?ed|retired|no longer|ended)\b/i)
    assert.match(text, /\b(?:no|not|nothing|never)\b[^.]*\b(?:met|happened|matched|true)\b/i)
    const manager = options.projectId ?? P.own
    for (let i = 0; i < 4; i += 1) { if (options.led) await w.taskTurn(at(1)); await w.projectTurn(manager) }
    const about = [...w.io.task, ...w.io.project].filter((r) => r.wake && json(r.payloadRef).includes(at(1)))
    assert.deepEqual(about.map((r) => [r.key, r.handed]), [[got[0].key, 'admitted']], 'read once, and nothing else about the card')
  })
}

test('SW-N2 the card\'s notice lists by id and title who still waits in its Project, and only counts those elsewhere', async (t) => {
  const waits = [waiter(2, at(1)), waiter(3, at(1), { step: true, led: true })]
  const elsewhere = [waiter(4, at(1), { projectId: P.sib }), waiter(5, at(1), { projectId: P.child, step: true })]
  const over = [waiter(6, at(1), { status: S.dropped, closedAt: 1 }), waiter(7, at(1), { block: { ...blockOn(7, at(1)), unlockedAt: 5, resolution: { kind: 'dependency', at: 5 } } }), waiter(8, T1.own)]
  const { w } = await upgraded(t, one({ led: true }, [...waits, ...elsewhere, ...over]))
  const [told] = notices(w, at(1))
  assert.ok(told, 'the card\'s notice')
  const text = textOf(w, told)
  for (const { id, title } of waits) assert.ok(text.includes(id) && text.includes(title), title + ': ' + text)
  for (const { id, title } of [...elsewhere, ...over]) assert.ok(!text.includes(id) && !text.includes(title), title + ': ' + text)
  assert.match(text, /\b(?:2|two)\b/i, 'two wait elsewhere')
})

test('SW-N3 every task or step still waiting is told on its own session\'s lane, once; another Project\'s card is not named', async (t) => {
  const rows = [
    ['a task with a session', waiter(2, at(1), { led: true }), LANE.task(at(2)), true],
    ['a task without one', waiter(3, at(1)), LANE.project(P.own), true],
    ['a step', waiter(4, at(1), { step: true, led: true }), LANE.task(at(4)), true],
    ['a task of another Project', waiter(5, at(1), { projectId: P.sib }), LANE.project(P.sib), false],
    ['a step of Default Project', waiter(6, at(1), { projectId: P.default, step: true }), LANE.main, false],
  ]
  const closed = waiter(7, at(1), { status: S.dropped, closedAt: 1 })
  const { w } = await upgraded(t, one({ led: true }, [...rows.map(([, task]) => task), closed]))
  for (const [label, task, lane, named] of rows) {
    const block = blockIn(task)
    const got = notices(w, task.id)
    assert.deepEqual(got.map((r) => r.key), [noticeId(w, task.id, block.id)], label)
    const [{ wake, payloadRef }] = got
    assert.deepEqual([wake, payloadRef.taskIds, payloadRef.retiredArmId, payloadRef.blockId, laneOf(got[0])], [true, [task.id], armOf(H1).id, block.id, lane], label)
    const text = textOf(w, got[0])
    assert.match(text, /retired|no longer|stopp?ed/i, label)
    assert.match(text, /\bplan\b|\bchange\b|\breplan\b/i, label)
    assert.equal(text.includes('fbtest watching card 1'), named, label + ': ' + text)
  }
  assert.equal(notices(w).length, rows.length + 1, 'the card\'s own notice and no other: ' + json(notices(w).map((r) => r.key)))
})

test('SW-N4 a dropped card\'s session is told nothing, but whoever waits on it is', async (t) => {
  const { w } = await upgraded(t, one({ status: S.dropped, closedAt: 1, led: true }, [waiter(2, at(1))]))
  assert.deepEqual(notices(w).map((r) => r.key), [noticeId(w, at(2), blockIn(waiter(2, at(1))).id)])
})

test('SW-N5 a notice core did not take at the first start is delivered at the next, once', async (t) => {
  const disk = storedBoard(t, boardOf(one({ led: true })))
  const first = await start(t, disk, { member: awayFrom(['enqueueForTask']) })
  assert.ok(isRetired(first.task(at(1)).watch), 'the upgrade itself stands')
  assert.deepEqual(notices(first), [], 'precondition: not taken')
  assert.equal(notices(await restarted(t, first, disk)).length, 1)
})

const TIMER_BLOCK = Object.freeze({ reason: 'fbtest look again later', hook: { kind: 'time', at: new Date(FAR).toISOString() } })
const ownTimer = Object.freeze({ title: 'fbtest new timer', kind: 'timer', delayMs: 3_600_000 })
const update = (w, id, args, manager = P.own) => w.manage(manager, T.update, { id, ...args })
/** [what changes, the board, whose notice, the change]. */
const OVER = Object.freeze([
  ['the card is armed again', [], 1, (w) => w.own(at(1), 'taskboard_watch_own', { taskId: at(1), hook: ownTimer })],
  ['the card is dropped', [], 1, (w) => update(w, at(1), { status: S.dropped })],
  ['the waiting task\'s block is replaced', [waiter(2, at(1))], 2, (w) => update(w, at(2), { status: S.blocked, block: TIMER_BLOCK })],
  ['the waiting task is dropped', [waiter(2, at(1))], 2, (w) => update(w, at(2), { status: S.dropped })],
  ['the waiting step is blocked anew', [waiter(2, at(1), { step: true })], 2, (w) => w.manage(P.own, T.step, { taskId: at(2), stepId: stepOf(2), action: 'block', block: TIMER_BLOCK })],
  ['the waiting step is skipped', [waiter(2, at(1), { step: true })], 2, (w) => w.manage(P.own, T.step, { taskId: at(2), stepId: stepOf(2), action: 'skip' })],
])
for (const [label, tasks, whose, change] of OVER) {
  test('SW-N6 a notice still waiting is withdrawn, and never read, once ' + label, async (t) => {
    const { w } = await upgraded(t, one({ led: true }, tasks))
    const [told] = notices(w, at(whose))
    assert.ok(told, 'precondition: told')
    assert.deepEqual([told.handed, w.io.view().isCurrent(told), w.io.view().isObsolete(told)], [null, true, false], 'precondition: it waits')
    accepted(await change(w), label)
    await w.settle(12)
    assert.equal(w.io.view().isObsolete(told), true)
    assert.deepEqual(await readers(w, at(whose), true), [])
    assert.deepEqual([told.handed, holding(w, at(whose)), unsent(w.doc(), at(whose))], ['discarded', [], []])
  })
}
test('SW-N7 a notice stands through a change that leaves the arm and the wait as they are', async (t) => {
  const { w } = await upgraded(t, one({}, [waiter(2, at(1))]))
  for (const n of [1, 2]) accepted(await update(w, at(n), { note: 'fbtest another note' }), 'note')
  assert.deepEqual(notices(w).map((r) => [w.io.view().isCurrent(r), w.io.view().isObsolete(r)]), [[true, false], [true, false]])
})

/** Told once and, while it leaves core's queue unread, three times more. */
const TOLD = 4
/** Harness timing only: longer than the board waits before it offers core a refused notice again. */
const RETRY_MS = 15_000
/** `list()` holds one record; it is lost unread, and every one told in its place, until nothing is told any more. */
async function loseAll(w, list, outcome) {
  const [first] = list()
  assert.ok(first, 'precondition: told')
  for (let round = 1; round <= TOLD; round += 1) {
    const waiting = list().filter((r) => r.handed === null)
    assert.equal(waiting.length, 1, 'round ' + round + ': ' + json(list().map((r) => [r.key, r.handed])))
    await lose(w, waiting[0], outcome)
  }
  const keys = list().map((r) => r.key)
  assert.equal(new Set(keys).size, TOLD, 'told ' + TOLD + ' times, each under a new id: ' + json(keys))
  assert.ok(keys.every((key) => key.startsWith(first.key)), json(keys))
  assert.ok(list().every((r) => r.wake && json(laneOf(r)) === json(laneOf(first))))
}
/** Whose notice: [the label, whose, the waiters, the card]. */
const MATTERS = Object.freeze([
  ['the card\'s session', 1, [], { led: true }],
  ['the card\'s Project', 1, [], {}],
  ['a waiting task\'s session', 2, [waiter(2, at(1), { led: true })], { led: true }],
  ['a waiting step\'s Project', 2, [waiter(2, at(1), { step: true })], { led: true }],
])
for (const outcome of ['dismissed', 'discarded']) for (const [label, whose, tasks, options] of MATTERS) {
  test('SW-N8 a notice to ' + label + ' that is ' + outcome + ' unread is told again three times at most, over a restart too', async (t) => {
    const { w, disk } = await upgraded(t, one(options, tasks))
    await loseAll(w, () => notices(w, at(whose)), outcome)
    assert.ok(notices(w, at(whose)).every((r) => r.payloadRef.retiredArmId === armOf(H1).id), 'each is the same matter')
    assert.deepEqual(notices(await restarted(t, w, disk), at(whose)), [])
  })
}
test('SW-N9 once one of them is read, nothing is told again', async (t) => {
  const { w, disk } = await upgraded(t, one({ led: true }))
  await lose(w, notices(w)[0])
  const read = []
  for (let i = 0; i < 3; i += 1) read.push(...await w.taskTurn(at(1)))
  assert.deepEqual([read.filter((r) => r.key.startsWith(NOTICE)).length, notices(w).length], [1, 2])
  assert.deepEqual(notices(await restarted(t, w, disk)), [])
})

// The owner's rule of 2026-12-24: what was part of a turn that ended in an error is dropped, read or not. BVA: the first, second and last telling.
for (const [label, whose, tasks, options] of MATTERS) for (const before of [0, 1, TOLD - 1]) {
  test('SW-N14 a notice to ' + label + ' whose turn ended in an error is never told again, after ' + before + ' lost without one', async (t) => {
    const { w, disk } = await upgraded(t, one(options, tasks))
    for (let i = 0; i < before; i += 1) await lose(w, holding(w, at(whose))[0], 'dismissed', false)
    const [last, ...others] = holding(w, at(whose))
    assert.deepEqual([last !== undefined, others], [true, []], 'precondition: one telling holds')
    await lose(w, last, 'dismissed', true)
    assert.equal(notices(w, at(whose)).length, before + 1)
    assert.deepEqual(unsent(w.doc(), at(whose)), [])
    assert.deepEqual(notices(await restarted(t, w, disk), at(whose)), [])
  })
}
test('SW-N17 a notice read in a turn that then ended in an error is not told again either', async (t) => {
  const { w, disk } = await upgraded(t, one({ led: true }))
  await lose(w, notices(w)[0], 'admitted', true)
  assert.equal(notices(w).length, 1)
  assert.deepEqual(notices(await restarted(t, w, disk)), [])
})

for (const [label, more] of [['the same tasks wait', []], ['another task waits by then', [waiter(4, at(1))]]]) for (const read of [true, false]) {
  test('SW-N18 the backup restored and upgraded again later, while core remembers the first notices (' + (read ? 'read' : 'unread') + '), and ' + label + ': everybody is told once again, and nothing stays in the store', async (t) => {
    const waits = [waiter(2, at(1), { led: true }), waiter(3, at(1), { step: true })]
    const { w: first, disk } = await upgraded(t, one({ led: true }, waits))
    if (read) for (const turn of [() => first.taskTurn(at(1)), () => first.taskTurn(at(2)), () => first.projectTurn(P.own)]) await turn()
    const told = notices(first)
    assert.deepEqual([told.length, told.every((r) => (r.handed === 'admitted') === read)], [3, true], 'precondition')
    first.stopRow()
    await first.settle(2)
    const restored = JSON.parse(disk.backup(disk.backups()[0])).global
    disk.write({ ...restored, tasks: [...restored.tasks, ...more] })
    const w = await start(t, disk, { member: remembering(told) })
    await w.settle(12)
    const ids = [at(1), ...[...waits, ...more].map(({ id }) => id)]
    assert.deepEqual(ids.map((id) => notices(w, id).length), ids.map(() => 1), json(notices(w).map((r) => r.key)))
    assert.ok(notices(w).every((r) => !told.some((old) => old.key === r.key)), 'under ids of their own')
    assert.deepEqual(unsent(w.doc()), [])
  })
}

for (const [label, whose, tasks] of [['the card', 1, []], ['a waiting task', 2, [waiter(2, at(1))]]]) for (const later of ['while the board runs on', 'at the next start']) {
  test('SW-N16 an unsent notice about ' + label + ' that is moved while the board runs goes to the present Project, once, when core takes it ' + later, async (t) => {
    const disk = storedBoard(t, boardOf(one({ led: whose !== 1 }, tasks)))
    const gate = { away: true }
    let w = await start(t, disk, { member: awayFrom(['enqueueForProject'], gate) })
    assert.deepEqual([unsent(w.doc(), at(whose)).map((fact) => fact.projectId), notices(w, at(whose))], [[P.own], []], 'precondition: stored for Own, unsent')
    accepted(await move(w, at(whose), P.own, P.child), 'move')
    await w.settle(12)
    gate.away = false
    if (later === 'at the next start') w = await restarted(t, w, disk)
    // The board tries again by itself after a delay of its own.
    await until(() => notices(w, at(whose)).length > 0, 'it is sent', RETRY_MS)
    assert.deepEqual((await readers(w, at(whose), false)).map(([who]) => who), [P.child])
    assert.deepEqual([notices(w, at(whose)).map(laneOf), unsent(w.doc(), at(whose))], [[LANE.project(P.child)], []])
  })
}

for (const [label, whose, tasks] of [['the card', 1, []], ['a waiting task', 2, [waiter(2, at(1))]]]) {
  test('SW-N15 an unsent notice stored for the Project ' + label + ' has left by now is sent to its present Project, once, and leaves the store', async (t) => {
    const disk = storedBoard(t, boardOf(one({ led: whose !== 1 }, tasks)))
    const first = await start(t, disk, { member: awayFrom(['enqueueForProject']) })
    first.stopRow()
    await first.settle(2)
    assert.deepEqual(unsent(disk.read(), at(whose)).map((fact) => fact.projectId), [P.own], 'precondition: stored for Own, unsent')
    // The board stopped after the move was written and before anything followed from it.
    const doc = disk.read()
    disk.write({ ...doc, tasks: doc.tasks.map((x) => (x.id === at(whose) ? { ...x, project_id: P.child } : x)) })
    const w = await start(t, disk)
    assert.deepEqual(notices(w, at(whose)).map(laneOf), [LANE.project(P.child)])
    assert.deepEqual(unsent(w.doc(), at(whose)), [], 'nothing of it is left in the store')
    assert.deepEqual((await readers(w, at(whose), false)).map(([who]) => who), [P.child])
    assert.deepEqual(notices(await restarted(t, w, disk), at(whose)), [])
  })
}

for (const refusedClose of [true, false]) {
  test('SW-N10 a notice lost to a close of the card is ' + (refusedClose ? 'told again once that close was refused, not before' : 'not told again when the card closed'), async (t) => {
    const { w } = await upgraded(t, one({ led: true }))
    const gate = Promise.withResolvers()
    const { withdrawTask } = w.core.instance.taskCards
    w.core.instance.taskCards.withdrawTask = async (id) => { await gate.promise; return refusedClose ? { ok: false, code: 'fbtest-refused' } : withdrawTask(id) }
    const closing = drop(w, 1)
    await until(() => w.doc().closing?.taskId === at(1), 'the close is in progress')
    await w.settle(12)
    for (const record of notices(w).filter((r) => r.handed === null)) await lose(w, record)
    assert.deepEqual(holding(w), [], 'nothing is told while the close holds the card')
    gate.resolve()
    assert.equal((await closing).ok, !refusedClose)
    await w.settle(12)
    assert.equal((await readers(w, at(1), true)).length, refusedClose ? 1 : 0, json([w.task(at(1)).status, notices(w).map((r) => [r.key, r.handed])]))
    assert.deepEqual(unsent(w.doc()), [])
  })
}
test('SW-N11 a notice lost while a Project deletion holds its task is told again only when the deletion failed', async (t) => {
  const { w } = await upgraded(t, one({ projectId: P.child, led: true }))
  const deletion = await heldDeletion(w, P.child)
  for (const record of notices(w).filter((r) => r.handed === null)) await lose(w, record)
  assert.deepEqual(holding(w), [], 'nothing is told while it holds the card')
  await deletion.fail()
  assert.equal(w.task(at(1)).status, S.watching, 'precondition: still open')
  assert.equal((await readers(w, at(1), true)).length, 1)
})

/** What the managers of Own and Child and the card's own session read about task `id` over their next turns: [who, text]. */
async function readers(w, id, led) {
  const read = []
  for (let i = 0; i < 2; i += 1) {
    for (const project of [P.own, P.child].filter((id) => w.doc().projects.some((p) => p.id === id))) read.push(...(await w.projectTurn(project)).map((r) => [project, r]))
    if (led) read.push(...(await w.taskTurn(at(1))).map((r) => ['task', r]))
  }
  return read.filter(([, r]) => r.key.startsWith(NOTICE + id)).map(([who, r]) => [who, r.text])
}
for (const [led, reader] of [[false, P.child], [true, 'task']]) {
  test('SW-N12 a card ' + (led ? 'with' : 'without') + ' a session moved before its notice was read: ' + (led ? 'that session' : 'the new Project alone') + ' reads it, once, with who waits in the present Project', async (t) => {
    const { w } = await upgraded(t, one({ led }, [waiter(2, at(1)), waiter(3, at(1), { projectId: P.child })]))
    accepted(await move(w, at(1), P.own, P.child), 'move')
    await w.settle(12)
    const read = await readers(w, at(1), led)
    assert.deepEqual(read.map(([who]) => who), [reader])
    const [[, text]] = read
    assert.deepEqual([at(3), at(2)].map((id) => text.includes(id)), [true, false], text)
  })
}
test('SW-N13 a waiting task moved before its notice was read: the new Project alone reads it, once', async (t) => {
  const { w } = await upgraded(t, one({ led: true }, [waiter(2, at(1))]))
  accepted(await move(w, at(2), P.own, P.child), 'move')
  await w.settle(12)
  assert.deepEqual((await readers(w, at(2), false)).map(([who]) => who), [P.child])
})

// ------------------------------------------------------------------------------------------------ R3, R5, R6: a retired card
test('SW-C1 a retired card satisfies nobody: a waiting task and a waiting step stay blocked over turns and a restart', async (t) => {
  const waits = [waiter(2, at(1)), waiter(3, at(1), { step: true }), waiter(4, at(1), { projectId: P.sib })]
  let { w, disk } = await upgraded(t, one({ led: true }, waits))
  await w.taskTurn(at(1))
  for (const manager of [P.own, P.sib]) await w.projectTurn(manager)
  w = await restarted(t, w, disk)
  assert.ok(isRetired(w.task(at(1)).watch), json(w.task(at(1)).watch))
  for (const { id, ...old } of waits) assert.deepEqual([w.task(id).status, blockIn(w.task(id))], [S.blocked, blockIn(old)], id)
})

test('SW-C2 the board shows it as retired, on the page, to its managers and to itself; the prompt marks it for attention', async (t) => {
  const { w } = await upgraded(t, { hooks: [H1, H2], tasks: [card(1, armOf(H1), { led: true }), card(2, armOf(H2), { projectId: P.default })] })
  const reads = { page: await viewOf(w, at(1)), project: accepted(await w.manage(P.own, W1.read, { taskIds: [at(1)] })).tasks[0], own: accepted(await w.own(at(1), 'taskboard_read_own', { taskId: at(1) })).task }
  for (const [name, { status, watch }] of Object.entries(reads)) {
    assert.deepEqual([status, watch.model, watch.statusChip, watch.legacy], [S.watching, 'legacy', RETIRED, { hookTitle: H1.title, hookKind: 'poll', state: RETIRED, dueAt: null, firedAt: null }], name)
  }
  for (const [manager, n] of [[P.own, 1], [P.default, 2]]) {
    const text = evaluateContexts(await w.infoOf(manager)).map((context) => context.text).join('\n')
    for (const words of [at(n), /script watch/i, /retired/i, /attention/i]) assert.match(text, new RegExp(words))
  }
})

test('SW-C10 whatever still waits on a retired card shows the wake state watch-retired, a task or a step, of its Project or another; one waiting on a timer watch still waits', async (t) => {
  const waits = [waiter(2, at(1)), waiter(3, at(1), { step: true }), waiter(4, at(1), { projectId: P.sib }), waiter(5, at(6)), waiter(7, at(6), { step: true })]
  const { w } = await upgraded(t, { hooks: [H1, TIMER], tasks: [card(1, armOf(H1)), card(6, armOf(TIMER)), ...waits] })
  const states = []
  for (const n of [2, 3, 4, 5, 7]) { const view = await viewOf(w, at(n)); states.push((view.procedure?.stages[0].steps[0] ?? view).wake.state) }
  assert.deepEqual(states, ['watch-retired', 'watch-retired', 'watch-retired', 'waiting', 'waiting'])
})

/** A retired card on a running board; `tasks`, its waiters. */
const retiredBoard = (tasks) => boardOf({ hooks: [TIMER], tasks: [card(1, markerOf(1), { led: true }), ...tasks] })
const REARM = Object.freeze({
  'a timer': (h) => h.service.watchOwn({ taskId: at(1), hook: ownTimer }, sessionOf(at(1))),
  'a time': (h) => h.service.watchOwn({ taskId: at(1), hook: { title: 'fbtest instant', kind: 'time', at: new Date(FAR).toISOString() } }, sessionOf(at(1))),
  'a saved definition': (h) => h.service.update({ id: at(1), status: S.watching, watch: { hookId: TIMER.id } }, { agent: { id: sessionOf(at(1)) } }),
  'a scheduled Watch': (h) => h.service.watchConvert({ id: at(1), watch: makeWatchInput() }),
  'a scheduled Watch, by an update': (h) => h.service.update({ id: at(1), watch: makeWatchInput() }),
})
const WAITING = Object.freeze({
  'nobody waits': [[], true],
  'a task waits': [[waiter(2, at(1))], false],
  'a step waits': [[waiter(2, at(1), { step: true })], false],
  'only a task of another Project waits': [[waiter(2, at(1), { projectId: P.sib })], false],
  'the one that waited was dropped': [[waiter(2, at(1), { status: S.dropped, closedAt: 1 })], true],
  'the one that waited has another block': [[waiter(2, T1.own)], true],
})
const settled = async (fn) => { try { return await fn() } catch (error) { return { ok: false, code: error.code } } }
for (const [how, act] of Object.entries(REARM)) for (const [who, [tasks, allowed]] of Object.entries(WAITING)) {
  test('SW-C3 a retired card given ' + how + ' while ' + who + ': ' + (allowed ? 'accepted' : 'refused ' + REFUSED + ', nothing changes'), async (t) => {
    const h = await coordinatorHarness(t, { doc: retiredBoard(tasks) })
    const before = clone([h.doc().tasks, h.doc().watchHooks])
    const out = await settled(() => act(h))
    if (allowed) {
      accepted(out, how)
      const { watch } = h.task(at(1))
      assert.ok(watch.schema === 2 || watch.state === 'armed', json(watch))
    } else {
      refused(out, REFUSED)
      assert.deepEqual([h.doc().tasks, h.doc().watchHooks, h.callsOf('create').length], [...before, 0])
    }
  })
}

/** Every way to make something wait for card 1; answers the tool's answer. */
const dependOn = Object.freeze({
  taskboard_add: (w, block) => w.manage(P.own, T.add, { tasks: [work({ status: S.blocked, block })] }),
  taskboard_update: (w, block) => update(w, T1.own2, { status: S.blocked, block }),
  taskboard_block_own: (w, block) => w.own(T1.own, 'taskboard_block_own', { taskId: T1.own, block }),
  'a step block': async (w, block) => { const { id, left } = await procedureTask(w); return w.manage(P.own, T.step, { taskId: id, stepId: left, action: 'block', block }) },
})
for (const [how, act] of Object.entries(dependOn)) {
  const block = { reason: 'fbtest wait for the watch', hook: { kind: 'dependency', taskId: at(1) } }
  test('SW-C4 a new dependency on a retired card by ' + how + ' is refused ' + REFUSED + '; one on a card with a timer is taken', async (t) => {
    const kept = await world(t, { doc: boardOf({ hooks: [TIMER], tasks: [card(1, armOf(TIMER), { led: true })] }) })
    accepted(await act(kept, block), 'control')
    const w = await world(t, { doc: retiredBoard([]) })
    refused(await act(w, block), REFUSED)
    assert.ok(!json(w.doc().tasks.map((x) => [x.block, x.procedure])).includes(at(1)), 'nothing waits for it')
  })
}

const drop = (w, n) => w.ownerPost(ROUTE.drop, { taskId: at(n), expectedVersion: w.task(at(n)).version })
const reopen = (w, n, instruction) => w.ownerPost('/api/fishball-taskboard/reopen', { taskId: at(n), expectedVersion: w.task(at(n)).version, instruction })
test('SW-C5 dropping a retired card releases nobody', async (t) => {
  const w = await world(t, { doc: retiredBoard([waiter(2, at(1)), waiter(3, at(1), { step: true })]) })
  accepted(await drop(w, 1), 'drop')
  await w.settle(12)
  assert.equal(w.task(at(1)).status, S.dropped)
  for (const n of [2, 3]) assert.deepEqual([w.task(at(n)).status, blockIn(w.task(at(n)))], [S.blocked, blockOn(n, at(1))])
})
/**
 * The owner reopens a retired card with words that follow the rules of every reopened watching card without an arm. So a
 * case plays one story on both and compares what is read: `fates` says what becomes of the words of each reopen (the card
 * is dropped before the next one), then `TURNS` quiet turns follow, then `end`, then three turns more.
 */
const TURNS = 6
const WORDS = ['fbtest first words', 'fbtest second words', 'fbtest third words']
const FATE = Object.freeze({
  read: W1.outcome.completed,
  /** The turn that took them is stopped, or ends in an error, before the session read them. */
  stopped: W1.outcome.stopped, error: W1.outcome.interrupted,
})
async function reopenStory(t, watch, { led, fates, end = async () => {} }) {
  const w = await world(t, { doc: boardOf({ hooks: [TIMER], tasks: [card(1, watch, { led, status: S.dropped, closedAt: 1 }), waiter(2, at(1)), waiter(3, at(1), { step: true })] }) })
  // The Drop's own notice tells the manager of the drop; it is no reminder of the card.
  const about = (r) => r.wake && r.payloadRef.outcome !== 'dropped' && json(r.payloadRef).includes(at(1))
  const waiting = () => [...w.io.task, ...w.io.project].filter((r) => r.handed === null && about(r) && !w.io.held(r) && w.io.view().isCurrent(r))
  const told = (r) => ({ lane: laneOf(r), wake: r.wake, words: WORDS.map((words, i) => (textOf(w, r).includes(words) ? i : -1)).filter((i) => i >= 0) })
  const turn = async (outcome, more) => {
    const got = await (led ? w.taskTurn(at(1), outcome, undefined, more) : w.projectTurn(P.own, outcome, more))
    await w.settle(12)
    return got.filter(about)
  }
  const story = []
  const texts = []
  const reads = async (label) => { const got = await turn(); texts.push(...got.map((r) => r.text)); story.push([label, got.map(told)]) }
  for (const [i, fate] of fates.entries()) {
    if (i > 0) { accepted(await drop(w, 1), 'drop'); await w.settle(12) }
    accepted(await reopen(w, 1, WORDS[i]), 'reopen')
    await w.settle(12)
    story.push(['reopened', w.task(at(1)).status, waiting().map(told)])
    if (FATE[fate] === FATE.read) { await reads(fate); continue }
    for (const record of waiting()) await lose(w, record, 'dismissed', FATE[fate] === FATE.error)
    await turn(FATE[fate], FATE[fate] === FATE.error ? { error: true, errorCode: 'QUOTA' } : {})
    story.push([fate, waiting().map(told)])
  }
  for (let i = 0; i < TURNS; i += 1) await reads('turn ' + i)
  // A reopen may add the board's own mark that it follows the card up again, and nothing else.
  const { reopened = true, ...arm } = w.task(at(1)).watch ?? {}
  const standing = { arm, reopened, waiters: [2, 3].map((n) => [w.task(at(n)).status, blockIn(w.task(at(n))).unlockedAt]) }
  await end(w)
  await w.settle(12)
  for (let i = 0; i < 3; i += 1) await reads('after ' + i)
  /** The reason each entry of the card gives. */
  const whys = texts.flatMap((text) => text.match(/^\s*Why: .*$/gm) ?? [])
  return { waiting, story, whys, standing }
}
const STORIES = Object.freeze([['read'], ['stopped'], ['error'], ['read', 'read'], ['stopped', 'read'], ['error', 'read'], ['read', 'stopped'], ['read', 'read', 'read'], ['stopped', 'error', 'read']])
for (const led of [true, false]) for (const fates of STORIES) {
  test('SW-C6 a retired card ' + (led ? 'with' : 'without') + ' a session, reopened with words that are ' + fates.join(', then ') + ': all that is read, and reminded of, is as for a card without an arm; it stays retired and releases nobody', async (t) => {
    const plain = await reopenStory(t, undefined, { led, fates })
    const { story, whys, standing } = await reopenStory(t, markerOf(1), { led, fates })
    const lane = led ? LANE.task(at(1)) : LANE.project(P.own)
    // The control itself follows the requirement: the words wait for the responsible session at once.
    fates.forEach((_, i) => assert.ok(plain.story.filter(([label]) => label === 'reopened')[i][2].some((r) => json(r.lane) === json(lane) && r.wake && r.words.includes(i)), 'precondition: ' + json(plain.story)))
    assert.deepEqual(story, plain.story)
    assert.deepEqual(standing, { arm: markerOf(1), reopened: true, waiters: [[S.blocked, undefined], [S.blocked, undefined]] })
    assert.equal(whys.length, plain.whys.length)
    for (const why of whys) {
      assert.match(why, /script watch[^.]*\bretired|retired script watch/i)
      assert.doesNotMatch(why, /\bfired\b|no armed watch/i)
    }
  })
}
for (const led of [true, false]) {
  test('SW-C11 a reopened retired card ' + (led ? 'with' : 'without') + ' a session shows the same watch as one never reopened: on the page, to its manager and to itself', async (t) => {
    const shown = async (more, act = async () => {}) => {
      const w = await world(t, { doc: boardOf({ tasks: [card(1, markerOf(1), { led, ...more })] }) })
      await act(w)
      await w.settle(12)
      const reads = [await viewOf(w, at(1)), accepted(await w.manage(P.own, W1.read, { taskIds: [at(1)] })).tasks[0], ...(led ? [accepted(await w.own(at(1), 'taskboard_read_own', { taskId: at(1) })).task] : [])]
      return reads.map(({ status, watch }) => ({ status, watch }))
    }
    const never = await shown({})
    assert.ok(never.every(({ watch }) => watch.statusChip === RETIRED), json(never))
    assert.deepEqual(await shown({ status: S.dropped, closedAt: 1 }, async (w) => accepted(await reopen(w, 1, WORDS[0]), 'reopen')), never)
  })
}
for (const [label, led, end] of [
  ['its session arms it again', true, (w) => update(w, at(2), { status: S.dropped }).then(() => update(w, at(3), { status: S.dropped })).then(() => w.own(at(1), 'taskboard_watch_own', { taskId: at(1), hook: ownTimer })).then((out) => accepted(out, 're-arm'))],
  ['its session\'s card is dropped', true, async (w) => accepted(await drop(w, 1), 'drop')],
  ['it is dropped without a session', false, async (w) => accepted(await drop(w, 1), 'drop')],
]) {
  test('SW-C8 the reminders of a reopened retired card end once ' + label, async (t) => {
    const { waiting, story } = await reopenStory(t, markerOf(1), { led, fates: ['read'], end })
    assert.deepEqual(story.slice(-3).map(([, read]) => read), [[], [], []])
    assert.deepEqual(waiting(), [])
  })
}
for (const led of [true, false]) {
  test('SW-C9 the words of a reopened retired card ' + (led ? 'with' : 'without') + ' a session end once it is converted to a scheduled Watch', async (t) => {
    const h = await coordinatorHarness(t, { doc: boardOf({ tasks: [card(1, markerOf(1), { led, projectId: P.default, status: S.dropped, closedAt: 1 })] }) })
    accepted(await h.reopen(at(1), WORDS[0]), 'reopen')
    await h.tick()
    const about = () => (led ? h.laneOf(at(1)).filter((r) => h.isCurrent(r)).length : h.wakesOf(at(1)).length)
    assert.ok(about() > 0, 'precondition: the words were sent')
    accepted(await h.convert({ id: at(1), watch: makeWatchInput() }), 'convert')
    const before = led ? 0 : about()
    for (let i = 0; i < 3; i += 1) await h.stop()
    assert.deepEqual([about(), h.task(at(1)).watch.schema], [before, 2])
  })
}
for (const [label, arm] of [['an armed timer', armOf(TIMER)], ['a script watch that had fired', firedOf(H1, { hookId: undefined, dueAt: undefined })]]) {
  test('SW-C7 a reopened card with ' + label + ' has no arm, as before', async (t) => {
    const w = await world(t, { doc: boardOf({ hooks: [TIMER], tasks: [card(1, arm, { led: true, status: S.dropped, closedAt: 1 })] }) })
    accepted(await reopen(w, 1, 'fbtest again'), 'reopen')
    assert.deepEqual([w.task(at(1)).status, w.task(at(1)).watch], [S.watching, undefined])
  })
}

// ------------------------------------------------------------------------------------------------ taskPort.taskHeld
test('SW-H1 taskHeld is true for every task while the owner has stopped main, and only then; it writes nothing', async (t) => {
  const w = await world(t, { doc: boardOf() })
  const held = (...ids) => ids.map((id) => w.port().taskHeld(id))
  assert.equal(typeof w.port().taskHeld, 'function')
  assert.deepEqual(held(T1.own, T1.def, T1.done, 't_fbtest_unknown'), [false, false, false, false])
  await w.taskTurn(T1.own, W1.outcome.stopped)
  assert.deepEqual(held(T1.own, T1.own2), [false, false], 'the owner\'s Stop of one task holds not the board')
  await w.projectTurn(P.default, W1.outcome.stopped)
  assert.ok(w.doc().paused, 'precondition: paused')
  const writes = w.writes().length
  assert.deepEqual(held(T1.own, T1.def), [true, true])
  await w.settle()
  assert.equal(w.writes().length, writes, 'it only reads')
  accepted(await w.ownerPost('/api/fishball-taskboard/settings', { resume: true }), 'resume')
  assert.deepEqual(held(T1.own, T1.def), [false, false])
})
test('SW-H2 taskHeld is true for the tasks a Project deletion has claimed, until it ends', async (t) => {
  const w = await world(t, { doc: boardOf() })
  const deletion = await heldDeletion(w, P.child)
  const held = () => [T1.child, T1.own].map((id) => w.port().taskHeld?.(id))
  assert.deepEqual(w.doc().deletion.task_ids, [T1.child], 'precondition: claimed')
  assert.deepEqual(held(), [true, false])
  await deletion.fail()
  assert.equal(w.doc().deletion, null, 'precondition: the claim is gone')
  assert.deepEqual(held(), [false, false])
})

// ------------------------------------------------------------------------------------------------ the real host
const MARK = 'fbtest-script-ran'
const hosted = scenario('tb-script-watch', [
  async (boot, f) => {
    const disk = path.join(f.home, 'storages', DOMAIN + '.json')
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.file = disk
  },
  async (boot, f) => {
    const unit = JSON.parse(fs.readFileSync(f.file, 'utf8'))
    f.mark = path.join(f.home, MARK)
    const script = 'touch ' + f.mark + '; ' + POLL_DEF.script
    unit.global.watchHooks.push({ ...H1, script })
    unit.global.tasks.push(card(1, armOf(H1), { projectId: P.default }), waiter(2, at(1), { projectId: P.default }))
    f.before = JSON.stringify(unit)
    fs.writeFileSync(f.file, f.before)
    f.first = await booted(boot, f)
  },
  async (boot, f) => { f.second = await booted(boot, f) },
])
async function booted(boot, f) {
  const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
  await tb.startManager(f.manager)
  const task = await tb.task(at(1))
  const names = fs.readdirSync(path.dirname(f.file)).filter((name) => name.includes('.pre-script-watch-'))
  return { task, waiter: await tb.task(at(2)), backups: names.map((name) => [name, fs.readFileSync(path.join(path.dirname(f.file), name), 'utf8')]), stored: fs.readFileSync(f.file, 'utf8') }
}
caseTest('SW-SYS-1', 'hosted upgrade', 'a real DSH started twice on a stored board with an overdue script watch: one byte-exact backup, the card retired, its dependent still blocked, no script stored and none run', { timeout: WAIT.testMs * 3 }, async () => {
  const f = await hosted(); assert.ifError(f.error)
  for (const start of [f.first, f.second]) {
    assert.deepEqual([start.task.watch.statusChip, start.waiter.status, start.waiter.block.unlockedAt], [RETIRED, S.blocked, undefined], json(start.task.watch))
    assert.ok(!start.stored.includes(SECRET))
    assert.equal(start.backups.length, 1)
    assert.ok(start.backups[0][1] === f.before, 'byte for byte')
  }
  assert.deepEqual(f.second.backups, f.first.backups)
  assert.equal(fs.existsSync(f.mark), false)
})

test('SW-C12 a dropped task whose step waited for the retired card is reopened while that card is converted: the conversion is refused and the step stays blocked', async (t) => {
  // From the second review of 2026-12-24 (N2): the task is still dropped when the conversion starts and open when it is saved.
  let h
  let reopening
  h = await coordinatorHarness(t, {
    doc: boardOf({ tasks: [card(1, markerOf(1), { led: true, projectId: P.default }), waiter(2, at(1), { step: true, projectId: P.default, status: 'dropped', closedAt: 1 })] }),
    async catalog(entries) {
      reopening ??= h.reopen(at(2), 'go on')
      while (h.task(at(2)).status === 'dropped') await new Promise((resolve) => setTimeout(resolve, 5))
      return entries
    },
  })
  const out = await h.convert({ id: at(1), watch: makeWatchInput() })
  accepted(await reopening, 'the reopen')
  assert.equal(out.code, 'SCRIPT_WATCH_RETIRED', json(out))
  assert.equal(h.task(at(1)).watch.state, 'retired', 'the card stays retired')
})
