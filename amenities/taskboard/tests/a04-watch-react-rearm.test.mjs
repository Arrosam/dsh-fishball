/**
 * A04 "the same watch reacts and re-arms" (split task A04; DESIGN §41.3 External monitoring, owner decision;
 * A04 acceptance A04-1..A04-3 and the boundaries the lead listed on 2026-12-19). Written from the requirements only:
 * the board row is a black box over the fake core of ./task-lane/world.mjs (real row apply, real scheduler, watches,
 * board projection, store and task tools; mocked clock; the fake restates core's queue/port/taskSessions contracts).
 *
 * Requirement facts restated:
 * - A04-1: a watching task A (its own bound task Session, armed watch) reaches its first deadline: the board fires it
 *   (status still watching, watch.state fired, firedAt and the evidence) and publishes the trigger fact ONLY to A's
 *   original task Session, resolved by card id (boardQueue.enqueueForTask(A, event)), never to main. The delivered text
 *   carries the trigger evidence and the card's reaction/response requirement (its note). A's response (its check of
 *   the external fixture, its result write, its one taskboard_watch_own) leaves the persistent board with exactly one
 *   new valid armed trigger (new arm id, old arm state replaced) and the same task/Session binding.
 * - A04-2: replaying the old trigger notification (old watchId/key) after the re-arm, and repeatedly observing/planning
 *   the board before the new deadline, does not deliver or execute again, adds no schedule/arm and never overwrites the
 *   new trigger id: watchNoticeCurrent-style currentness (a stale old watchId is not current, is obsolete).
 * - A04-3: after the external fixture changes, the second expiry reaches the SAME task Session once (a new trigger id,
 *   new key, delivered); the two responses stay in order; main and an unrelated bound task B have zero enqueues and
 *   zero new turns.
 * - Boundaries: armed before the deadline vs at/after it; a fired watch has no arm; an invalid or stale re-arm is
 *   refused and writes nothing while a valid one succeeds once; old trigger replay after re-arm; no fallback to main
 *   when the task Session binding is missing or core's directed enqueue fails; no extra generic follow-up wake
 *   alongside the fire notice (the duplicate-check/duplicate-rearm risk).
 *
 * Techniques: state transitions (armed -> fired -> re-armed -> fired -> re-armed; task Session unchanged), BVA (clock at
 * dueAt - 1, dueAt, dueAt + 1; timer and absolute-time arms), decision tables (binding present / missing / core refuses;
 * re-arm refused by main / by invalid hook / by stale version / accepted), EP (trigger ids and keys, fixture values).
 *
 * The external endpoint is a test-owned loopback HTTP fixture; the test driver performs A's model turn (admit the fire
 * notice, read the endpoint, write the result file, call A's own taskboard_watch_own, end the turn) - the task's own
 * native check capability is A03's. Everything under test (fire, publication, projection/currentness, tool write,
 * persistence, lanes) is the real package.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { LANE, LANE_DATA, iso, laneWorld, settle, show } from './task-lane/world.mjs'
import { BLOCK, START, STATUS, WATCH_STATE, json } from './v4-support.mjs'
import { WATCH } from './system/constants.mjs'

const DATA = Object.freeze({
  dueMs: 60_000,
  nextMs: 120_000,
  farMs: 30 * 24 * 3_600_000,
  retryMs: 30_000,
  note: 'fbtest a04 read the fixture, write the value to result.txt and re-arm once.',
  noteB: 'fbtest a04 task B reaction',
  watchTitle: 'fbtest a04 watch one',
  watchTitle2: 'fbtest a04 watch two',
  watchTitle3: 'fbtest a04 watch three',
  tool: Object.freeze({ add: 'taskboard_add', update: 'taskboard_update', read: 'taskboard_read', watchOwn: 'taskboard_watch_own' }),
  code: Object.freeze({ invalid: LANE.invalid, taskNotOwned: 'task-not-owned', invalidInput: 'invalid-input', stale: 'stale' }),
  value: Object.freeze({ first: '甲', second: '乙' }),
})

// ---------------------------------------------------------------------------------------------- test-owned fixture

/** A mutable loopback HTTP endpoint: answers the current value and logs every value it served (in request order). */
async function startEndpoint(initial = DATA.value.first) {
  let value = initial
  const requests = []
  const server = http.createServer((req, res) => {
    requests.push(value)
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
    res.end(value)
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address()
  return {
    url: 'http://127.0.0.1:' + port + '/fixture', requests,
    set(next) { value = next },
    async stop() { await new Promise((resolve) => server.close(resolve)) },
  }
}
/** The result file A writes in its response (test-owned temp file; the lane world has no task folder). */
function resultFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbtest-a04-'))
  const file = path.join(dir, 'result.txt')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return {
    file,
    append(value) { fs.appendFileSync(file, value + '\n', 'utf8') },
    lines() { return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [] },
  }
}

// ------------------------------------------------------------------------------------------- board/task-lane helpers

const cardText = async (w, id) => { const card = await w.card(id); assert.ok(card, 'card ' + id + ' reads on the board'); return card }
const storedCard = (w, id) => w.domain.stored().tasks.find((task) => task.id === id)
const storedHooks = (w) => w.domain.stored().watchHooks ?? []
/** One watching card created through taskboard_add, with its own bound task Session. */
async function watchingTask(w, name, extra = {}) {
  const id = await w.add(name, { kind: 'watching', status: STATUS.watching, ...extra })
  const sessionId = w.core.sessionOf(id)
  assert.ok(sessionId, 'precondition: taskboard_add bound ' + name + ' to its own task Session: ' + json(await cardText(w, id)))
  return { id, sessionId }
}
/** A quiet bound bystander: a work task blocked on a far time hook with its own task Session. */
async function bystander(w, name = 'B bystander') {
  const id = await w.add(name, { status: STATUS.blocked, block: BLOCK.time(iso(START + DATA.farMs)) })
  assert.ok(w.core.sessionOf(id), 'precondition: B has its own task Session')
  return id
}
/** A's own taskboard_watch_own call, executed in its task Session's scope (the registered tool, real service write). */
async function armOwn(w, id, hook, extra = {}) {
  const sessionId = w.core.sessionOf(id)
  assert.ok(sessionId, 'precondition: ' + id + ' is bound to a task Session')
  return w.tool(DATA.tool.watchOwn, { taskId: id, hook, ...extra }, sessionId)
}
const timerHook = (title, delayMs) => ({ title, kind: 'timer', delayMs })

/**
 * A's response turn after the fire notice reached its lane: admit the fire record to A's Session, read the external
 * fixture once, write the result, call A's own taskboard_watch_own once with hook, then end A's turn completed.
 * Answers the value read, the re-arm answer and what the turn published since before the re-arm.
 */
async function respond(w, A, fireItem, { endpoint, results, hook }) {
  assert.equal(w.core.view.isCurrent(fireItem), true, 'precondition: the fire notice is current for A before A responds')
  fireItem.handed = LANE.settled.admitted
  await w.core.view.settle(fireItem, LANE.settled.admitted)
  await settle()
  const value = await (await fetch(endpoint.url)).text()
  results.append(value)
  const before = w.mark()
  const out = await armOwn(w, A.id, hook)
  assert.equal(out?.ok, true, 'A re-arms its own watch: ' + json(out))
  await w.taskTurn(A.id, { admit: false })
  return { value, out, after: w.since(before) }
}
/**
 * The fire record on A's lane: exactly one new waking board record, addressed to A's original task Session, carrying
 * the old arm's watchId; main and every other lane are untouched. Answers it.
 */
function fireOnA(w, s, A, arm, label) {
  const list = s.lane(A.id)
  assert.equal(list.length, 1, label + ": exactly one record on A's lane: " + show(s))
  const [item] = list
  assert.equal(item.wake, true, label + ': the fire notice wakes A: ' + json(item))
  assert.equal(item.source, LANE.producer, label + ': from the board: ' + json(item))
  assert.equal(item.target?.sessionId, A.sessionId, label + ": addressed to A's original task Session: " + json(item))
  assert.equal(item.payloadRef?.watchId, arm.id, label + ': the trigger is arm ' + arm.id + ': ' + json(item.payloadRef))
  assert.ok(json(item.payloadRef).includes(A.id), label + ': payloadRef names the card: ' + json(item.payloadRef))
  assert.equal(typeof item.key, 'string', label + ': a fact key: ' + json(item.key))
  assert.notEqual(item.key, '', label + ': nonblank key')
  assert.deepEqual(s.mainEvents, [], label + ': never manager.enqueueWake / main: ' + show(s))
  return item
}
/** The delivered fire text carries the card, the watch, the evidence and the card's reaction (note). */
function assertFireText(text, A, arm, note, label) {
  for (const part of [A.id, arm.title, WATCH.evidence.timer, note]) {
    assert.ok(text.includes(part), label + ': delivered text carries ' + json(part) + ': ' + text)
  }
}
/** The persistent board after A's re-arm: exactly one new valid armed trigger, old state replaced, binding kept. */
async function assertRearmed(w, A, oldArm, newHook, label) {
  const card = await cardText(w, A.id)
  const stored = storedCard(w, A.id)
  for (const [where, view] of [['board view', card], ['stored card', stored]]) {
    assert.deepEqual([view.kind, view.status, view.watch?.state], ['watching', STATUS.watching, WATCH_STATE.armed], label + ' (' + where + '): ' + json(view))
    assert.notEqual(view.watch?.id, oldArm.id, label + ' (' + where + '): a new arm id: ' + json(view.watch))
    assert.ok(String(view.watch?.id).startsWith('wa_'), label + ' (' + where + '): arm id: ' + json(view.watch))
    assert.notEqual(view.watch?.hookId, oldArm.hookId, label + ' (' + where + '): its own new definition: ' + json(view.watch))
    assert.deepEqual([view.watch?.kind, view.watch?.title], [newHook.kind, newHook.title], label + ' (' + where + '): ' + json(view.watch))
    assert.ok(Number.isFinite(view.watch?.dueAt) && view.watch.dueAt > Date.now(), label + ' (' + where + '): a valid future deadline: ' + json(view.watch))
    assert.ok(!json(view.watch).includes(oldArm.id), label + ' (' + where + '): the old arm id is replaced: ' + json(view.watch))
    if ('taskSessionId' in view) assert.equal(view.taskSessionId, A.sessionId, label + ' (' + where + '): the same task Session binding')
  }
  assert.equal(stored.taskSessionId, A.sessionId, label + ': the persisted task Session binding is unchanged')
  assert.equal(card.watch.dueAt, Date.now() + newHook.delayMs, label + ': dueAt = now + delayMs')
  assert.equal(card.watch.dueAt, stored.watch.dueAt, label + ': view and stored dueAt agree')
  assert.ok(storedHooks(w).some((hook) => hook.id === card.watch.hookId), label + ': the new definition is persisted')
  assert.equal(w.core.sessionOf(A.id), A.sessionId, label + ": core's binding still names A's original Session")
  assert.equal(w.core.taskSessions.get(A.sessionId), A.id, label + ': the Session still belongs to A')
  return card
}

// ================================================================================================ acceptance A04-1

test("A04-1 (ST armed -> fired -> re-armed, A04-1): at the first due deadline the watching task A fires, stays watching with the evidence, and the trigger fact goes only to A's original task Session (never main); the delivered text carries the evidence and A's reaction note; A's check, result write and own re-arm leave exactly one new armed trigger and the same binding", async (t) => {
  const endpoint = await startEndpoint(DATA.value.first)
  t.after(() => endpoint.stop())
  const results = resultFile(t)
  const w = await laneWorld(t)
  const A = await watchingTask(w, 'A watch', { note: DATA.note })
  const b = await bystander(w)
  const firstHook = timerHook(DATA.watchTitle, DATA.dueMs)
  const armed1 = await armOwn(w, A.id, firstHook)
  assert.equal(armed1?.ok, true, 'precondition: A armed its watch: ' + json(armed1))
  const firstArm = (await cardText(w, A.id)).watch
  assert.deepEqual([firstArm.state, firstArm.kind, firstArm.dueAt], [WATCH_STATE.armed, 'timer', START + DATA.dueMs], json(firstArm))
  const hooksBefore = storedHooks(w).length
  const sessionsBefore = w.core.sessionCount
  await settle()
  const mark = w.mark()

  // BVA: 1 ms before the deadline: still armed, quiet everywhere.
  await w.advance(DATA.dueMs - 1)
  await w.observeTargets()
  assert.equal(Date.now(), firstArm.dueAt - 1, 'test data: 1 ms before the deadline')
  let s = w.since(mark)
  assert.deepEqual([s.lanes, s.mainEvents], [[], []], 'before the deadline: nothing delivered: ' + show(s))
  assert.equal((await cardText(w, A.id)).watch.state, WATCH_STATE.armed, 'still armed 1 ms before')

  // At the deadline: the board fires it; the fire fact goes to A only.
  await w.advance(1)
  assert.equal(Date.now(), firstArm.dueAt, 'test data: at the deadline')
  await w.observeTargets()
  s = w.since(mark)
  const fire1 = fireOnA(w, s, A, firstArm, 'first expiry')
  assert.deepEqual(s.lane(b), [], 'B gets nothing: ' + show(s))
  const fired = await cardText(w, A.id)
  assert.deepEqual([fired.status, fired.kind, fired.watch?.state, fired.watch?.id], [STATUS.watching, 'watching', WATCH_STATE.fired, firstArm.id], 'the watch fired in place: ' + json(fired))
  assert.equal(fired.watch.firedAt, firstArm.dueAt, 'firedAt is the deadline')
  assert.ok(fired.watch.evidence, 'evidence recorded: ' + json(fired.watch))
  assert.equal(fired.watch.evidence, WATCH.evidence.timer, 'the trigger evidence')
  const text1 = w.present(fire1)
  assertFireText(text1, A, firstArm, DATA.note, 'first expiry')
  // No extra generic follow-up wake alongside the fire notice: one record only, also after main's completed turn.
  assert.equal(s.lane(A.id).filter((r) => r.wake).length, 1, 'exactly one waking record for the fire: ' + show(s))
  const afterFire = w.mark()
  await w.mainTurn()
  let extra = w.since(afterFire)
  assert.deepEqual([extra.lanes, extra.mainEvents], [[], []], "main's completed turn adds no generic follow-up beside the fire: " + show(extra))
  assert.equal((await cardText(w, A.id)).watch.id, firstArm.id, 'still the fired arm before A responds')

  // A responds: check the fixture, write the result, re-arm once (its own tool), end its turn completed.
  const response = await respond(w, A, fire1, { endpoint, results, hook: timerHook(DATA.watchTitle2, DATA.nextMs) })
  assert.equal(response.value, DATA.value.first, 'A read the current fixture value')
  assert.deepEqual(results.lines(), [DATA.value.first], 'A wrote the result')
  assert.deepEqual(response.after.lanes, [], 'the response turn adds no extra lane record or generic follow-up')
  assert.deepEqual(response.after.mainEvents, [], 'the response turn tells main nothing')
  const newArm = (await cardText(w, A.id)).watch
  assert.equal(newArm.id, response.out.task.watch.id, 'the answer carries the new arm')
  await assertRearmed(w, A, firstArm, timerHook(DATA.watchTitle2, DATA.nextMs), 'after the first response')
  assert.equal(storedHooks(w).length, hooksBefore + 1, 'exactly one new definition saved')
  assert.equal(w.core.sessionCount, sessionsBefore, 'no new task Session was created')
  assert.equal(w.core.taskSessions.size, sessionsBefore, 'A and B keep their one task Session each')
  assert.equal(w.core.view.isCurrent(fire1), false, 'the old fire notice is no longer current after the re-arm')
  assert.equal(w.core.view.isObsolete(fire1), true, 'the old fire notice is obsolete after the re-arm')
})

// ================================================================================================ acceptance A04-2

test('A04-2 (ST replay + repeated observation, A04-2): after the re-arm, replaying the old trigger notification (old watchId/key) and repeatedly observing/planning the board before the new deadline neither delivers nor re-executes, adds no arm and never overwrites the new trigger id', async (t) => {
  const endpoint = await startEndpoint(DATA.value.first)
  t.after(() => endpoint.stop())
  const results = resultFile(t)
  const w = await laneWorld(t)
  const A = await watchingTask(w, 'A replay', { note: DATA.note })
  const b = await bystander(w)
  const firstHook = timerHook(DATA.watchTitle, DATA.dueMs)
  assert.equal((await armOwn(w, A.id, firstHook))?.ok, true, 'precondition: first arm')
  const firstArm = (await cardText(w, A.id)).watch
  const hooksAfterFirst = storedHooks(w).length
  await settle()
  const origin = w.mark()
  await w.advance(DATA.dueMs)
  await w.observeTargets()
  let s = w.since(origin)
  const fire1 = fireOnA(w, s, A, firstArm, 'first expiry')
  const firstKey = fire1.key
  const secondHook = timerHook(DATA.watchTitle2, DATA.nextMs)
  const response = await respond(w, A, fire1, { endpoint, results, hook: secondHook })
  assert.equal(response.value, DATA.value.first, 'precondition: first response read the fixture')
  const secondArm = (await cardText(w, A.id)).watch
  assert.notEqual(secondArm.id, firstArm.id, 'precondition: new arm id')
  assert.equal(secondArm.state, WATCH_STATE.armed, 'precondition: armed again')
  const secondDue = secondArm.dueAt
  assert.equal(storedHooks(w).length, hooksAfterFirst + 1, 'precondition: one new definition only')
  const version = storedCard(w, A.id).version
  await settle()
  const mark = w.mark()

  // Replaying the old trigger notification: the stale old watchId/key is not current and is obsolete.
  assert.equal(w.core.view.isCurrent(fire1), false, 'the old fire record (old key/watchId) is not current')
  assert.equal(w.core.view.isObsolete(fire1), true, 'the old fire record is obsolete')
  const replay = { ...fire1, seq: fire1.seq + 10_000, handed: null }
  assert.equal(w.core.view.isCurrent(replay), false, 'a replayed old trigger notification is not current')
  assert.equal(w.core.view.isObsolete(replay), true, 'a replayed old trigger notification is obsolete')
  const replayText = w.present(replay)
  for (const part of [A.id, firstArm.title, DATA.note]) assert.ok(!replayText.includes(part), 'the replay presents nothing deliverable: ' + replayText)
  assert.equal(fire1.key, firstKey, 'the old record keeps its key')
  assert.equal(storedCard(w, A.id).watch.id, secondArm.id, 'the replay leaves the new arm id untouched')

  // Repeated observation/planning before the new deadline: no delivery, no new arm, same new trigger id and binding.
  const observe = async (label) => {
    s = w.since(mark)
    assert.deepEqual(s.lanes, [], label + ': no delivery: ' + show(s))
    assert.deepEqual(s.mainEvents, [], label + ': main gets nothing: ' + show(s))
    const card = await cardText(w, A.id)
    const stored = storedCard(w, A.id)
    assert.deepEqual([card.watch?.id, card.watch?.state, card.watch?.dueAt], [secondArm.id, WATCH_STATE.armed, secondDue], label + ': same new trigger: ' + json(card.watch))
    assert.deepEqual([stored.watch?.id, stored.watch?.state, stored.watch?.dueAt, stored.version], [secondArm.id, WATCH_STATE.armed, secondDue, version], label + ': persisted card unchanged')
    assert.equal(storedHooks(w).length, hooksAfterFirst + 1, label + ': no extra schedule/arm definition')
    assert.equal(stored.taskSessionId, A.sessionId, label + ': binding unchanged')
    assert.equal(w.core.view.isCurrent(fire1), false, label + ': old trigger still not current')
    assert.equal(w.core.view.isObsolete(fire1), true, label + ': old trigger still obsolete')
  }
  for (const [i, step] of [10_000, 0, 20_000, 0, 30_000].entries()) {
    const left = secondDue - 1 - Date.now()
    await w.advance(Math.min(step, left))
    await w.observeTargets()
    if (i === 2) await w.restart()
    await w.tool(DATA.tool.read, { taskIds: [A.id] })
    await observe('observation ' + (i + 1))
  }
  await w.advance(secondDue - 1 - Date.now())
  await w.observeTargets()
  assert.equal(Date.now(), secondDue - 1, 'test data: 1 ms before the new deadline')
  await observe('1 ms before the new deadline')
  assert.equal((await cardText(w, A.id)).watch.state, WATCH_STATE.armed, 'still armed just before the new deadline')
})

// ================================================================================================ acceptance A04-3

test('A04-3 (ST second expiry, fixture change, A04-3): after the fixture changes from 甲 to 乙, the second expiry delivers a new trigger id once to the SAME task Session; both responses are in order; main and the unrelated bound task B have zero enqueues and zero new turns', async (t) => {
  const endpoint = await startEndpoint(DATA.value.first)
  t.after(() => endpoint.stop())
  const results = resultFile(t)
  const w = await laneWorld(t)
  const A = await watchingTask(w, 'A two rounds', { note: DATA.note })
  const B = await watchingTask(w, 'B bystander watch', { note: DATA.noteB })
  assert.equal((await armOwn(w, A.id, timerHook(DATA.watchTitle, DATA.dueMs)))?.ok, true, 'precondition: A armed')
  assert.equal((await armOwn(w, B.id, timerHook(DATA.watchTitle3, DATA.farMs)))?.ok, true, 'precondition: B armed far away')
  const armA1 = (await cardText(w, A.id)).watch
  const armB = (await cardText(w, B.id)).watch
  assert.notEqual(A.sessionId, B.sessionId, 'precondition: two tasks, two task Sessions')
  const sessionsBefore = w.core.sessionCount
  await settle()
  const mark = w.mark()
  const laneCallsBefore = w.core.laneCalls.length
  const mainCallsBefore = w.core.main.calls.length
  const mainRecordsBefore = w.core.main.records.length

  // First expiry: fire 1 to A only.
  await w.advance(DATA.dueMs)
  await w.observeTargets()
  let s = w.since(mark)
  const fire1 = fireOnA(w, s, A, armA1, 'first expiry')
  assert.deepEqual(s.lane(B.id), [], 'B gets nothing at the first expiry: ' + show(s))
  const fired1 = await cardText(w, A.id)
  assert.deepEqual([fired1.status, fired1.watch?.state, fired1.watch?.id, fired1.watch?.evidence], [STATUS.watching, WATCH_STATE.fired, armA1.id, WATCH.evidence.timer], json(fired1))
  assertFireText(w.present(fire1), A, armA1, DATA.note, 'first expiry')

  // A responds to 甲 and re-arms once; then the external fixture changes to 乙.
  const hook2 = timerHook(DATA.watchTitle2, DATA.nextMs)
  const r1 = await respond(w, A, fire1, { endpoint, results, hook: hook2 })
  assert.equal(r1.value, DATA.value.first, 'first response read 甲')
  const armA2 = (await cardText(w, A.id)).watch
  assert.notEqual(armA2.id, armA1.id, 'a new trigger id after the first response')
  await assertRearmed(w, A, armA1, hook2, 'after first response')
  endpoint.set(DATA.value.second)

  // No delivery before the second deadline, then the second expiry reaches the SAME Session once with the new trigger.
  const mark2 = w.mark()
  const due2 = armA2.dueAt
  await w.advance(due2 - 1 - Date.now())
  await w.observeTargets()
  s = w.since(mark2)
  assert.deepEqual([s.lanes, s.mainEvents], [[], []], 'before the second deadline: nothing: ' + show(s))
  await w.advance(1)
  assert.equal(Date.now(), due2, 'test data: at the second deadline')
  await w.observeTargets()
  s = w.since(mark2)
  const fire2 = fireOnA(w, s, A, armA2, 'second expiry')
  assert.notEqual(fire2.key, fire1.key, 'the second trigger has its own key')
  assert.equal(fire2.target.sessionId, A.sessionId, 'the second expiry reaches the SAME task Session')
  assert.deepEqual(s.lane(B.id), [], 'B gets nothing at the second expiry: ' + show(s))
  const fired2 = await cardText(w, A.id)
  assert.deepEqual([fired2.status, fired2.watch?.state, fired2.watch?.id, fired2.watch?.evidence], [STATUS.watching, WATCH_STATE.fired, armA2.id, WATCH.evidence.timer], json(fired2))
  assertFireText(w.present(fire2), A, armA2, DATA.note, 'second expiry')

  // A responds to 乙 and re-arms once more: responses stay in order.
  const hook3 = timerHook(DATA.watchTitle3, DATA.nextMs)
  const r2 = await respond(w, A, fire2, { endpoint, results, hook: hook3 })
  assert.equal(r2.value, DATA.value.second, 'second response read 乙')
  assert.deepEqual(endpoint.requests, [DATA.value.first, DATA.value.second], 'the external fixture was read in order 甲 then 乙')
  assert.deepEqual(results.lines(), [DATA.value.first, DATA.value.second], 'the results were written in order')
  const armA3 = (await cardText(w, A.id)).watch
  assert.notEqual(armA3.id, armA2.id, 'a third valid arm after the second response')
  await assertRearmed(w, A, armA2, hook3, 'after second response')

  // Whole run: only A's lane received the two fire notices; main and B got zero enqueues and zero new turns.
  const all = w.since(mark)
  assert.deepEqual(all.lane(A.id).map((r) => r.payloadRef.watchId), [armA1.id, armA2.id], 'A got exactly the two fire notices in order: ' + show(all))
  assert.equal(all.lanes.filter((r) => r.delivery.taskId !== A.id).length, 0, 'no record on any other lane: ' + show(all))
  assert.equal(all.lane(B.id).length, 0, 'B got zero records/turns')
  assert.deepEqual(all.mainEvents, [], 'main got zero enqueues: ' + show(all))
  assert.equal(w.core.main.calls.length, mainCallsBefore, 'zero new manager.enqueueWake calls')
  assert.equal(w.core.main.records.length, mainRecordsBefore, 'zero new main records')
  const newLaneCalls = w.core.laneCalls.slice(laneCallsBefore)
  assert.ok(newLaneCalls.length > 0 && newLaneCalls.every((c) => c.taskId === A.id), 'every directed call went to A by card id: ' + json(newLaneCalls.map((c) => c.taskId)))
  assert.equal(w.core.sessionCount, sessionsBefore, 'no new task Session or turn was created')
  assert.equal(w.core.taskSessions.get(A.sessionId), A.id, 'A keeps its original Session')
  assert.equal(w.core.taskSessions.get(B.sessionId), B.id, 'B keeps its original Session')
  assert.equal(storedCard(w, B.id).watch.id, armB.id, "B's own watch is untouched")
  assert.equal(storedCard(w, B.id).watch.state, WATCH_STATE.armed, 'B stays armed')
})

// ============================================================================================== boundaries / decisions

for (const kind of ['timer', 'time']) {
  test('A04-BVA (' + kind + '): armed before due vs at/after due; a fired watch has no arm and keeps status watching with the fired evidence; no fire before due, exactly one at due, none after', async (t) => {
    const w = await laneWorld(t)
    const A = await watchingTask(w, 'A bva ' + kind, { note: DATA.note })
    const hook = kind === 'timer'
      ? timerHook(DATA.watchTitle, DATA.dueMs)
      : { title: DATA.watchTitle, kind: 'time', at: iso(START + DATA.dueMs) }
    assert.equal((await armOwn(w, A.id, hook))?.ok, true, 'precondition: armed')
    const arm = (await cardText(w, A.id)).watch
    assert.equal(arm.dueAt, START + DATA.dueMs, 'due at the deadline for both kinds')
    const mark = w.mark()
    await w.advance(DATA.dueMs - 1)
    await w.observeTargets()
    let s = w.since(mark)
    assert.deepEqual([s.lanes, s.mainEvents], [[], []], 'before due: nothing')
    assert.deepEqual([(await cardText(w, A.id)).watch.state, (await cardText(w, A.id)).watch.id], [WATCH_STATE.armed, arm.id], 'still armed before due')
    await w.advance(1)
    await w.observeTargets()
    s = w.since(mark)
    const fire = fireOnA(w, s, A, arm, kind + ' at due')
    const fired = await cardText(w, A.id)
    assert.deepEqual([fired.status, fired.watch?.state, fired.watch?.id, fired.watch?.evidence, fired.watch?.firedAt], [STATUS.watching, WATCH_STATE.fired, arm.id, WATCH.evidence.timer, arm.dueAt], 'fired in place: ' + json(fired.watch))
    assert.notEqual(fired.watch?.state, WATCH_STATE.armed, 'a fired watch has no arm')
    assert.deepEqual(fired.watch?.dueAt, arm.dueAt, 'the fired arm keeps its history, not a new schedule')
    assertFireText(w.present(fire), A, arm, DATA.note, kind + ' at due')
    // At/after due: no second fire or new deadline while the watch stays fired.
    const later = w.mark()
    await w.advance(1)
    await w.observeTargets()
    await w.advance(DATA.dueMs)
    await w.observeTargets()
    s = w.since(later)
    assert.deepEqual([s.lanes, s.mainEvents], [[], []], 'after due, a fired watch does not fire again: ' + show(s))
    const still = await cardText(w, A.id)
    assert.deepEqual([still.status, still.watch?.state, still.watch?.id, still.watch?.firedAt], [STATUS.watching, WATCH_STATE.fired, arm.id, arm.dueAt], 'still the same fired watch')
  })
}

test("A04-ST re-arm decision table: after the fire main's re-arm is refused task-not-owned, A's invalid hook and stale version are refused, nothing is written; A's valid own re-arm succeeds once with a new id and one new definition", async (t) => {
  const w = await laneWorld(t)
  const A = await watchingTask(w, 'A refusals', { note: DATA.note })
  const firstHook = timerHook(DATA.watchTitle, DATA.dueMs)
  assert.equal((await armOwn(w, A.id, firstHook))?.ok, true, 'precondition: armed')
  const arm1 = (await cardText(w, A.id)).watch
  await w.advance(DATA.dueMs)
  await w.observeTargets()
  const fired = await cardText(w, A.id)
  assert.deepEqual([fired.status, fired.watch?.state, fired.watch?.id], [STATUS.watching, WATCH_STATE.fired, arm1.id], 'precondition: fired')
  const rawArm = (view) => ({ id: view.id, hookId: view.hookId, title: view.title, kind: view.kind, state: view.state, dueAt: view.dueAt, firedAt: view.firedAt, evidence: view.evidence })
  const keep = { version: fired.version, view: fired.watch, raw: storedCard(w, A.id).watch, hooks: storedHooks(w).length }
  const mark = w.mark()
  const unchanged = async (label) => {
    const card = await cardText(w, A.id)
    assert.deepEqual([card.version, rawArm(card.watch), storedCard(w, A.id).watch], [keep.version, rawArm(keep.view), keep.raw], label + ': the fired card is unchanged')
    assert.equal(storedHooks(w).length, keep.hooks, label + ': no definition saved')
    const s = w.since(mark)
    assert.deepEqual([s.lanes, s.mainEvents], [[], []], label + ': nothing published: ' + show(s))
  }
  const mainOut = await w.tool(DATA.tool.update, { id: A.id, status: STATUS.watching, watch: { hookId: arm1.hookId } }, LANE_DATA.main)
  assert.equal(mainOut?.ok, false, "main's re-arm is refused: " + json(mainOut))
  assert.equal(mainOut.code, DATA.code.taskNotOwned, "main is not the card's task Session")
  await unchanged('main re-arm')
  const badHook = await armOwn(w, A.id, timerHook('fbtest a04 bad', 0))
  assert.deepEqual([badHook?.ok, badHook?.code], [false, DATA.code.invalidInput], 'invalid hook refused: ' + json(badHook))
  await unchanged('invalid hook')
  const stale = await armOwn(w, A.id, timerHook(DATA.watchTitle2, DATA.nextMs), { expectedVersion: fired.version - 1 })
  assert.deepEqual([stale?.ok, stale?.code], [false, DATA.code.stale], 'stale expectedVersion refused: ' + json(stale))
  await unchanged('stale re-arm')
  const hook2 = timerHook(DATA.watchTitle2, DATA.nextMs)
  const good = await armOwn(w, A.id, hook2, { expectedVersion: fired.version })
  assert.equal(good?.ok, true, "A's valid re-arm succeeds: " + json(good))
  await assertRearmed(w, A, arm1, hook2, 'valid re-arm')
  assert.equal(storedHooks(w).length, keep.hooks + 1, 'one new definition saved')
  const s = w.since(mark)
  assert.deepEqual([s.lanes, s.mainEvents], [[], []], 'a re-arm alone publishes no fire notice: ' + show(s))
})

test('A04-EP no binding: a watching task with no task Session binding that fires records the fire but delivers no trigger to main (no fallback) or another lane, also across retries/observations', async (t) => {
  const w = await laneWorld(t)
  const A = await watchingTask(w, 'A unbound', { note: DATA.note })
  const b = await bystander(w)
  assert.equal((await armOwn(w, A.id, timerHook(DATA.watchTitle, DATA.dueMs)))?.ok, true, 'precondition: armed')
  const arm = (await cardText(w, A.id)).watch
  // Remove the card's task Session binding from the persisted board (a failed/missing handoff) and remount.
  const doc = JSON.parse(json(w.domain.stored()))
  const entry = doc.tasks.find((task) => task.id === A.id)
  delete entry.taskSessionId
  const live = w.domain.stored()
  for (const key of Object.keys(live)) delete live[key]
  Object.assign(live, doc)
  await w.restart()
  assert.equal(w.core.sessionOf(A.id), null, 'precondition: the board no longer resolves a task Session for A')
  await settle()
  const mark = w.mark()
  await w.advance(DATA.dueMs)
  await w.observeTargets()
  let s = w.since(mark)
  const fired = await cardText(w, A.id)
  assert.deepEqual([fired.status, fired.watch?.state, fired.watch?.id, fired.watch?.evidence], [STATUS.watching, WATCH_STATE.fired, arm.id, WATCH.evidence.timer], 'the fire is recorded: ' + json(fired))
  assert.deepEqual(s.mainEvents, [], 'no fallback to main when the binding is missing: ' + show(s))
  assert.deepEqual(s.lane(b), [], 'B gets nothing: ' + show(s))
  assert.ok(s.lanes.every((r) => r.delivery.taskId === A.id), 'no record was routed to another task')
  const attemptsAtFire = w.core.laneCalls.length
  assert.ok(attemptsAtFire >= 1, 'precondition: a directed publication was attempted at the fire: ' + json(w.core.laneCalls))
  // Through the retry window and repeated observations, still never main.
  await w.advance(DATA.retryMs)
  await w.observeTargets()
  await w.observeTargets()
  s = w.since(mark)
  assert.deepEqual(s.mainEvents, [], 'still no fallback to main after the retry window: ' + show(s))
  const attemptsAfterRetry = w.core.laneCalls.length
  assert.ok(attemptsAfterRetry > attemptsAtFire, 'the board retried the refused publication on its timer to the same card id: ' + json({ attemptsAtFire, attemptsAfterRetry }))
  assert.ok(w.core.laneCalls.every((call) => call.taskId === A.id), "every directed attempt named A's card id: " + json(w.core.laneCalls.map((c) => c.taskId)))
  assert.ok(w.core.laneCalls.every((call) => call.events.some((event) => event.key === 'watch:' + arm.id)), 'every retry carries the same fired trigger key: ' + json(w.core.laneCalls.map((c) => c.events.map((e) => e.key))))
  assert.deepEqual([(await cardText(w, A.id)).status, (await cardText(w, A.id)).watch?.state], [STATUS.watching, WATCH_STATE.fired], 'the watch stays fired')
})

test("A04-EP core refusal: when core's directed enqueue for A fails transiently, the fire is retried to A only and never falls back to main", async (t) => {
  const w = await laneWorld(t)
  const A = await watchingTask(w, 'A core fail', { note: DATA.note })
  assert.equal((await armOwn(w, A.id, timerHook(DATA.watchTitle, DATA.dueMs)))?.ok, true, 'precondition: armed')
  const arm = (await cardText(w, A.id)).watch
  const attempts = []
  const queue = w.core.instance.boardQueue
  const original = queue.enqueueForTask
  queue.enqueueForTask = async (taskId, event) => {
    attempts.push({ taskId, event: structuredClone(event) })
    throw Object.assign(new Error('fbtest wake-unavailable'), { code: 'wake-unavailable' })
  }
  t.after(() => { queue.enqueueForTask = original })
  const mark = w.mark()
  await w.advance(DATA.dueMs)
  await w.observeTargets()
  let s = w.since(mark)
  const fired = await cardText(w, A.id)
  assert.deepEqual([fired.status, fired.watch?.state, fired.watch?.id, fired.watch?.evidence], [STATUS.watching, WATCH_STATE.fired, arm.id, WATCH.evidence.timer], 'the fire is recorded: ' + json(fired))
  assert.ok(attempts.length >= 1, 'precondition: a directed publication was attempted')
  assert.ok(attempts.every((attempt) => attempt.taskId === A.id), "every attempt was addressed to A's card id: " + json(attempts.map((a) => a.taskId)))
  assert.ok(attempts.every((attempt) => attempt.event?.payloadRef?.watchId === arm.id), 'every attempt carries the fired arm: ' + json(attempts.map((a) => a.event?.payloadRef)))
  assert.deepEqual(s.mainEvents, [], 'a refused directed publication never falls back to main: ' + show(s))
  assert.deepEqual(s.lanes, [], 'nothing delivered by the refused attempt')
  await w.advance(DATA.retryMs)
  await w.observeTargets()
  s = w.since(mark)
  assert.ok(attempts.length >= 2, 'precondition: the board retried by its timer: ' + json(attempts.length))
  assert.deepEqual(s.mainEvents, [], 'the retry still never goes to main: ' + show(s))
  assert.ok(attempts.every((attempt) => attempt.taskId === A.id), 'all retries stay on A')
})

// ================================================================================ duplicate-notice regression (A04)

for (const workerState of ['running', 'waiting']) {
  test('A04-REG (' + workerState + ' -> idle): a bound watching task with an attached worker ' + workerState + ' when the watch fires keeps the fire notice as its one current waking record when the worker goes idle; no generic follow-up is derived on its task lane; main and B stay untouched; re-arming replaces the fire notice without a second record', async (t) => {
    const w = await laneWorld(t)
    const A = await watchingTask(w, 'A worker ' + workerState, { note: DATA.note })
    const B = await watchingTask(w, 'B bystander ' + workerState, { note: DATA.noteB })
    assert.equal((await armOwn(w, A.id, timerHook(DATA.watchTitle, DATA.dueMs)))?.ok, true, 'precondition: A armed')
    assert.equal((await armOwn(w, B.id, timerHook(DATA.watchTitle3, DATA.farMs)))?.ok, true, 'precondition: B armed far away')
    const armA = (await cardText(w, A.id)).watch
    const armB = (await cardText(w, B.id)).watch
    const workerId = 'session-fbtest-a04-worker-' + workerState
    await w.attach(A.id, workerId, workerState)
    assert.equal((await cardText(w, A.id)).status, STATUS.watching, 'precondition: armed watching task with a ' + workerState + ' worker stays watching')
    await settle()
    const mark = w.mark()

    // Fire while the attached worker is running / waiting.
    await w.advance(DATA.dueMs)
    await w.observeTargets()
    let s = w.since(mark)
    const fire = fireOnA(w, s, A, armA, 'fire with a ' + workerState + ' worker')
    assert.deepEqual(s.lane(B.id), [], 'B gets nothing at the fire: ' + show(s))
    assert.deepEqual(s.mainEvents, [], 'main gets nothing at the fire: ' + show(s))
    const fired = await cardText(w, A.id)
    assert.deepEqual([fired.status, fired.watch?.state, fired.watch?.id, fired.watch?.evidence], [STATUS.watching, WATCH_STATE.fired, armA.id, WATCH.evidence.timer], json(fired))
    assert.equal(w.core.view.isCurrent(fire), true, 'precondition: the fire notice is current')
    assertFireText(w.present(fire), A, armA, DATA.note, 'fire with a ' + workerState + ' worker')

    // The worker goes idle: the fire notice stays the ONE current waking record on A's lane.
    const idleMark = w.mark()
    await w.setState(workerId, 'idle')
    await w.observeTargets()
    s = w.since(idleMark)
    assert.deepEqual(s.lanes, [], workerState + ' -> idle: no second wake is derived on the task lane: ' + show(s))
    assert.deepEqual(s.mainEvents, [], workerState + ' -> idle: main gets nothing: ' + show(s))
    let lane = w.laneOf(A.id)
    assert.equal(lane.length, 1, workerState + ' -> idle: exactly one record on A\'s lane (the fire notice): ' + json(lane.map((r) => ({ key: r.key, wake: r.wake, payloadRef: r.payloadRef }))))
    assert.equal(lane[0].key, fire.key, workerState + ' -> idle: the one record is the fire notice')
    assert.equal(lane[0].wake, true, workerState + ' -> idle: it is a waking record')
    assert.deepEqual([w.core.view.isCurrent(fire), w.core.view.isObsolete(fire)], [true, false], workerState + ' -> idle: the fire notice is still current')
    const text = w.present(fire)
    assert.ok(!text.includes('Task board: 1 task needs your follow-up.'), workerState + ' -> idle: no generic follow-up text is derived: ' + text)
    assertFireText(text, A, armA, DATA.note, workerState + ' -> idle: still the fire notice')
    // Further observations before the task turn add nothing either.
    await w.observeTargets()
    await w.advance(1000)
    await w.observeTargets()
    s = w.since(idleMark)
    assert.deepEqual([s.lanes, s.mainEvents], [[], []], workerState + ' -> idle: repeated observations still derive nothing: ' + show(s))
    assert.equal(w.laneOf(A.id).length, 1, workerState + ' -> idle: still one record')
    assert.deepEqual(s.lane(B.id), [], 'B stays untouched')
    assert.equal(storedCard(w, B.id).watch.id, armB.id, 'B keeps its own arm id')
    assert.equal(storedCard(w, B.id).watch.state, WATCH_STATE.armed, 'B stays armed')
    // The task re-arms (its response): the old fire notice becomes stale, no second record is added.
    const rearmHook = timerHook(DATA.watchTitle2, DATA.nextMs)
    const rearmed = await armOwn(w, A.id, rearmHook)
    assert.equal(rearmed?.ok, true, 'A re-arms: ' + json(rearmed))
    assert.equal(w.laneOf(A.id).length, 1, 're-arming adds no fire record: ' + json(w.laneOf(A.id)))
    assert.deepEqual([w.core.view.isCurrent(fire), w.core.view.isObsolete(fire)], [false, true], 'the old fire notice is stale after the re-arm')
    await assertRearmed(w, A, armA, rearmHook, 'after re-arm following ' + workerState + ' -> idle')
    const end = w.since(idleMark)
    assert.deepEqual(end.mainEvents, [], 'main remains untouched through re-arm: ' + show(end))
    assert.deepEqual(end.lane(B.id), [], 'B remains untouched through re-arm: ' + show(end))
  })
}

test('A04-REG (own turn end): after a running worker goes idle the fire notice is the one current record; the task\'s own completed turn then follows up the unhandled fire on its lane once (generic follow-up, never main or B)', async (t) => {
  const w = await laneWorld(t)
  const A = await watchingTask(w, 'A own turn', { note: DATA.note })
  const B = await watchingTask(w, 'B own turn bystander', { note: DATA.noteB })
  assert.equal((await armOwn(w, A.id, timerHook(DATA.watchTitle, DATA.dueMs)))?.ok, true, 'precondition: A armed')
  assert.equal((await armOwn(w, B.id, timerHook(DATA.watchTitle3, DATA.farMs)))?.ok, true, 'precondition: B armed far away')
  const armA = (await cardText(w, A.id)).watch
  const workerId = 'session-fbtest-a04-worker-own-turn'
  await w.attach(A.id, workerId, 'running')
  await settle()
  const mark = w.mark()
  await w.advance(DATA.dueMs)
  await w.observeTargets()
  let s = w.since(mark)
  const fire = fireOnA(w, s, A, armA, 'fire before own turn')
  await w.setState(workerId, 'idle')
  await w.observeTargets()
  assert.equal(w.laneOf(A.id).length, 1, 'before the task turn: only the fire notice')
  assert.deepEqual([w.core.view.isCurrent(fire), w.core.view.isObsolete(fire)], [true, false], 'the fire notice is still current')
  // The task's own completed turn end (no re-arm yet): follows up the unhandled fire on A's lane only.
  const turnMark = w.mark()
  await w.taskTurn(A.id, { admit: false })
  s = w.since(turnMark)
  assert.deepEqual(s.mainEvents, [], 'the task\'s own turn end never wakes main: ' + show(s))
  assert.deepEqual(s.lane(B.id), [], 'the task\'s own turn end never wakes B: ' + show(s))
  assert.equal(s.lane(A.id).length, 1, 'one follow-up record on A\'s lane for the unhandled fire: ' + show(s))
  const [followUp] = s.lane(A.id)
  assert.equal(followUp.wake, true, 'the follow-up wakes the task: ' + json(followUp))
  assert.equal(followUp.target.sessionId, A.sessionId, 'addressed to A\'s task Session')
  assert.equal(followUp.payloadRef?.watchId, undefined, 'the follow-up is not a second fire notice: ' + json(followUp.payloadRef))
  assert.equal(w.laneOf(A.id).length, 2, 'the lane holds the fire notice and the one follow-up')
  assert.equal(w.laneOf(A.id).filter((record) => record.payloadRef?.watchId).length, 1, 'still exactly one fire notice')
  assert.deepEqual([w.core.view.isCurrent(fire), w.core.view.isObsolete(fire)], [true, false], 'the fire notice remains current while the fire is unhandled')
});
