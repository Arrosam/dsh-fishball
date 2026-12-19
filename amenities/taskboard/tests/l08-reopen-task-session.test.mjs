/**
 * L08 (owner Reopen of a dropped task that has its own task Session), fishball-taskboard's half.
 * Black box, derived from the L08 requirements and the published contract only. The fake core offers the
 * board-only taskSessions.reopen member and records what the board asks before its final commit; the board's
 * stored document and view are the observables.
 *
 * Restated facts:
 * - A dropped bound task (taskSessionId, generation, no unfinished closing journal) at expectedVersion with a
 *   valid one-line instruction calls taskSessions.reopen({taskId, sessionId, generation: current}) exactly once,
 *   before the final commit; while the member is held the card stays dropped and no instruction is queued.
 * - Success commits in_progress, version+1, generation+1, the owner activity line and one task-addressed
 *   instruction fact carrying the instruction, leaving taskSessionId, ownerWords, brief and note unchanged; the
 *   card's standing becomes open at the new generation. A replay (the same body or an already-open card) is refused
 *   and queues no second instruction.
 * - Failure of the member (refusal with or without code, throw, rejection, undefined, absent or not a function)
 *   answers TASK_REOPEN_FAILED, writes nothing, leaves the card dropped and not open, queues no instruction and
 *   wakes no one; a missing closing journal precondition refuses likewise without calling the member.
 * - Legacy unbound tasks (no taskSessionId) keep the old reopen behavior: no core reopen call, status in_progress,
 *   the owner's instruction wake to main.
 * - Invalid instruction, stale version and a not-dropped bound task are refused before calling the member.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { row } from './system/cases.mjs'
import { CODE, DSH, FAKE_CORE, FIXTURE, OWNER, ROUTE, STATUS, SUBJECT, TOOL, WAIT, unique } from './system/constants.mjs'
import { activityHas, drop, refusedRoute, reopen } from './system/owner.mjs'
import { Taskboard, json, pick } from './system/world.mjs'
import { L08_BOARD as B } from './l08/names.mjs'

const FIELDS = Object.freeze(['goal', 'criteria', 'background', 'note', 'ownerWords'])
const instructionOf = (label) => 'fbtest L08 ' + label + ' ' + unique()

function l08World(label) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir],
      extension: path.join(import.meta.dirname, 'l08', 'ext.mjs'),
      overlay: [
        { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'l08', 'fake-core.mjs') }] },
        { id: SUBJECT.name, config: { taskSessions: true } },
      ],
    }
    const t = new Taskboard(await bootWorld(home, options))
    await t.startManager()
    return t
  })())
}
const world = l08World('tb-l08')
function l08Row(id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    await tb.call('l08SyncPort')
    try { await fn(tb) } finally {
      await tb.call('l08Reset')
      await tb.call('l08ClearClosing').catch(() => {})
      await tb.call('s04Script', { entries: [] })
      await tb.call('s04Release', {})
    }
  })
}

/** A bound work task created in an owner turn (ownerWords stored), with a non-empty brief and note. */
async function ownTask(tb, label, extra = {}) {
  const marker = unique()
  const title = FIXTURE.title('l08 ' + label)
  const item = {
    title, status: STATUS.inProgress,
    goal: 'fbtest goal ' + marker, criteria: 'fbtest criteria ' + marker,
    background: 'fbtest background ' + marker, note: 'fbtest note ' + marker, ...extra,
  }
  const callId = 'fbtest-l08-call-' + marker.replace(/[^a-z0-9]/gi, '')
  const ownerWords = 'owner words ' + marker
  const out = await tb.call('scriptedTurn', {
    sessionId: tb.manager,
    scripts: [[{ tool: TOOL.add, id: callId, args: { tasks: [item] } }]],
    content: [{ type: DSH.textBlock, text: ownerWords }],
  })
  const result = out.results.find((r) => r.callId === callId)
  assert.ok(result, 'precondition: taskboard_add ran: ' + json(out))
  const value = JSON.parse(result.text)
  assert.equal(value?.ok, true, 'precondition: taskboard_add succeeded: ' + result.text)
  const id = value.created[0].id
  const own = await tb.call('s04Bound', { taskId: id })
  assert.equal(typeof own, 'string', 'precondition: the card has its own task Session: ' + json(own))
  const card = await tb.task(id)
  return { id, own, item, ownerWords: [{ type: DSH.textBlock, text: ownerWords }], card }
}

/** Drop the task as the owner; answers the dropped card. */
async function dropOwn(tb, id) {
  const before = await tb.task(id)
  const r = await drop(tb, { taskId: id, expectedVersion: before.version })
  assert.equal(r.status, ROUTE.status.ok, 'precondition: owner Drop succeeds: ' + r.text)
  assert.equal(r.json?.ok, true, 'precondition: Drop answer: ' + r.text)
  return tb.task(id)
}

/** The task-addressed publications carrying an instruction fact for `taskId`. */
async function instructionPubs(tb, taskId) {
  return (await tb.call('coreTaskQueue', { from: 0 }))
    .filter((item) => item.taskId === taskId && (item.events ?? []).some((event) => event.payloadRef?.instruction === true))
}

l08Row('L08-TB-1', 'bound reopen success', 'owner Reopen of a dropped bound task at its version with a valid instruction calls taskSessions.reopen({taskId, sessionId: taskSessionId, generation: 1}) before the final commit, commits in_progress at version+1/generation+1 with the same ownerWords/brief/note and taskSessionId, and publishes exactly one task-addressed instruction fact; the main lane gets no wake', async (tb) => {
  const t = await ownTask(tb, 'reopen success')
  const beforeFields = pick(t.card, FIELDS)
  const dropped = await dropOwn(tb, t.id)
  assert.equal(dropped.status, STATUS.dropped, 'precondition: dropped')
  const droppedVersion = dropped.version
  const standingBefore = await tb.call('l08Standing', { taskId: t.id })
  assert.deepEqual(standingBefore, { taskSessionId: t.own, generation: 1, open: false, closing: false }, 'precondition: closed standing at generation 1')
  const storedBefore = (await tb.call('l08BoardDoc')).tasks.find((x) => x.id === t.id)
  assert.equal(storedBefore.taskSessionId, t.own, 'precondition: stored task session binding')
  await tb.quiet()
  const noticeMark = await tb.noticeMark()
  const callMark = await tb.call('l08CallCount')
  const instruction = instructionOf('改用方案 Y')
  const r = await reopen(tb, { taskId: t.id, expectedVersion: droppedVersion, instruction })
  assert.equal(r.status, ROUTE.status.ok, 'reopen succeeds: ' + r.text)
  assert.deepEqual([r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [true, 'number', t.id, STATUS.inProgress], 'answer: ' + r.text)
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.version], [STATUS.inProgress, droppedVersion + 1], 'card: ' + json(after))
  assert.deepEqual(pick(after, FIELDS), beforeFields, 'ownerWords, brief and note stay unchanged')
  assert.ok(activityHas(after, OWNER.reopenedLine(instruction), OWNER.ownerKind), 'owner activity line: ' + json(after.activity))
  const stored = (await tb.call('l08BoardDoc')).tasks.find((x) => x.id === t.id)
  assert.equal(stored.generation, 2, 'stored generation advanced to 2: ' + json(stored))
  assert.equal(stored.taskSessionId, t.own, 'task Session unchanged')
  const standingAfter = await tb.call('l08Standing', { taskId: t.id })
  assert.deepEqual(standingAfter, { taskSessionId: t.own, generation: 2, open: true, closing: false }, 'standing after commit: ' + json(standingAfter))

  const calls = await tb.call('l08Calls', { from: callMark })
  assert.equal(calls.length, 1, 'one taskSessions.reopen call: ' + json(calls))
  const call = calls[0]
  assert.equal(call.argCount, 1, 'reopen takes one request object')
  assert.deepEqual(call.request, { taskId: t.id, sessionId: t.own, generation: 1 }, 'reopen request: ' + json(call.request))
  assert.equal(call.board.task.status, STATUS.dropped, 'called while the card is still dropped: ' + json(call.board.task))
  assert.equal(call.board.task.version, droppedVersion, 'called before the final commit: ' + json(call.board.task))
  assert.equal(call.board.task.generation, null, 'called before the generation advance: ' + json(call.board.task))
  assert.equal(call.standing.open, false, 'called while standing closed')

  await until(async () => (await instructionPubs(tb, t.id)).length > 0, WAIT.untilMs, WAIT.pollMs)
  const queued = await instructionPubs(tb, t.id)
  assert.equal(queued.length, 1, 'one task-addressed instruction publication: ' + json(queued))
  const events = queued[0].events.filter((e) => e.payloadRef?.instruction === true)
  assert.equal(events.length, 1, 'exactly one instruction fact: ' + json(queued[0].events))
  const [event] = events
  assert.equal(queued[0].receipt, FAKE_CORE.receipt.queued, 'queued on the task lane: ' + json(queued[0]))
  assert.ok(String(event.summary).includes(instruction), 'the fact text carries the instruction: ' + event.summary)
  assert.ok(event.payloadRef.taskIds?.includes(t.id), 'the fact names the task: ' + json(event.payloadRef))
  await tb.quiet()
  assert.deepEqual(await tb.wakesOf(t.id, noticeMark), [], 'the bound task reopen wakes main for nothing')
})

l08Row('L08-TB-2', 'held reopen order', 'while taskSessions.reopen is held the card stays dropped at its version/generation and no instruction is published; once released the commit opens the card at generation 2 with the one instruction', async (tb) => {
  const t = await ownTask(tb, 'held reopen')
  const dropped = await dropOwn(tb, t.id)
  await tb.quiet()
  const queueMark = await tb.call('coreTaskQueueCount')
  await tb.call('l08Set', { answer: { kind: B.answer.ok, hold: true } })
  const instruction = instructionOf('held')
  const body = { taskId: t.id, expectedVersion: dropped.version, instruction }
  const pending = tb.post(ROUTE.reopen, body)
  assert.ok(await until(async () => (await tb.call('l08Held')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: reopen member held')
  const during = await tb.task(t.id)
  assert.deepEqual([during.status, during.version], [STATUS.dropped, dropped.version], 'card not opened while restore is in flight: ' + json(during))
  assert.equal((await tb.call('l08BoardDoc')).tasks.find((x) => x.id === t.id).generation ?? null, null, 'no generation advance before restore answers')
  assert.equal(await tb.call('coreTaskQueueCount'), queueMark, 'no instruction published while held')
  await tb.call('l08Release')
  const r = await pending
  assert.equal(r.status, ROUTE.status.ok, 'released reopen succeeds: ' + r.text)
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.version], [STATUS.inProgress, dropped.version + 1], json(after))
  const stored = (await tb.call('l08BoardDoc')).tasks.find((x) => x.id === t.id)
  assert.equal(stored.generation, 2, 'generation advanced after restore')
})

l08Row('L08-TB-3', 'replay no second instruction', 'replaying the same reopen body after success is refused (stale/not allowed) and a second reopen of the already-open card is refused; neither calls taskSessions.reopen again nor publishes a second instruction', async (tb) => {
  const t = await ownTask(tb, 'replay')
  const dropped = await dropOwn(tb, t.id)
  await tb.quiet()
  const instruction = instructionOf('once')
  const body = { taskId: t.id, expectedVersion: dropped.version, instruction }
  const r = await tb.post(ROUTE.reopen, body)
  assert.equal(r.status, ROUTE.status.ok, 'first reopen succeeds: ' + r.text)
  await until(async () => (await instructionPubs(tb, t.id)).length > 0, WAIT.untilMs, WAIT.pollMs)
  const queueCount = (await instructionPubs(tb, t.id)).length
  assert.equal(queueCount, 1, 'first reopen publishes one instruction fact')
  const callCount = await tb.call('l08CallCount')
  const same = await tb.post(ROUTE.reopen, body)
  assert.equal(same.status, ROUTE.status.conflict, 'replayed body refused: ' + same.text)
  assert.ok([CODE.stale, CODE.notAllowed].includes(same.json?.code), 'replay refusal code: ' + same.text)
  const current = await tb.task(t.id)
  const again = await tb.post(ROUTE.reopen, { taskId: t.id, expectedVersion: current.version, instruction: instructionOf('second') })
  refusedRoute(again, ROUTE.status.conflict, CODE.notAllowed)
  await tb.quiet()
  assert.equal(await tb.call('l08CallCount'), callCount, 'taskSessions.reopen not called again: ' + json(await tb.call('l08Calls')))
  assert.equal((await instructionPubs(tb, t.id)).length, queueCount, 'no second instruction published')
  const instructions = (current.activity ?? []).filter((a) => String(a.text).includes(OWNER.reopenedLine('')))
  assert.equal(instructions.length, 1, 'one owner reopen activity line: ' + json(current.activity))
  await until(async () => !Object.values((await tb.call('l08BoardDoc')).facts ?? {}).some((fact) => fact.taskIds?.includes(t.id) && fact.instruction === true), WAIT.untilMs, WAIT.pollMs)
})

const FAILURES = Object.freeze([
  ['refused with a code', { member: B.member.present, answer: { kind: B.answer.refuse, code: B.code.failed } }, 1],
  ['refused without a code', { member: B.member.present, answer: { kind: B.answer.refuse } }, 1],
  ['thrown synchronously', { member: B.member.present, answer: { kind: B.answer.throw } }, 1],
  ['rejected promise', { member: B.member.present, answer: { kind: B.answer.reject } }, 1],
  ['resolves undefined', { member: B.member.present, answer: { kind: B.answer.undefinedValue } }, 1],
])

l08Row('L08-TB-4', 'restore failure leaves card closed', 'for every failed taskSessions.reopen answer (' + FAILURES.map(([l]) => l).join(' / ') + ') POST reopen answers a refusal TASK_REOPEN_FAILED, writes nothing, leaves the card dropped and not open at generation 1, publishes no instruction and wakes no one; once the member answers ok the retry succeeds', async (tb) => {
  for (const [label, setting, expectedCalls] of FAILURES) {
    const t = await ownTask(tb, 'fail ' + label)
    const dropped = await dropOwn(tb, t.id)
    const before = await tb.read()
    const storedBefore = (await tb.call('l08BoardDoc')).tasks.find((x) => x.id === t.id)
    await tb.quiet()
    const queueBefore = (await instructionPubs(tb, t.id)).length
    const noticeMark = await tb.noticeMark()
    await tb.call('l08Reset')
    await tb.call('l08Set', setting)
    const callMark = await tb.call('l08CallCount')
    const instruction = instructionOf(label)
    const r = await tb.post(ROUTE.reopen, { taskId: t.id, expectedVersion: dropped.version, instruction })
    assert.ok(r.status >= 400 && r.status < 600, label + ': failure status: ' + r.text)
    assert.deepEqual([r.json?.ok, r.json?.code], [false, B.code.reopenFailed], label + ': refusal value: ' + r.text)
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.version], [STATUS.dropped, dropped.version], label + ': card stays dropped at its version: ' + json(after))
    assert.ok(!activityHas(after, OWNER.reopenedLine('')), label + ': no reopen activity line')
    const afterRead = await tb.read()
    assert.equal(afterRead.revision, before.revision, label + ': refusal writes nothing')
    const storedAfter = (await tb.call('l08BoardDoc')).tasks.find((x) => x.id === t.id)
    assert.deepEqual([storedAfter.generation ?? null, storedAfter.taskSessionId], [storedBefore.generation ?? null, storedBefore.taskSessionId], label + ': generation and binding unchanged')
    const standing = await tb.call('l08Standing', { taskId: t.id })
    assert.deepEqual([standing.open, standing.generation, standing.closing], [false, 1, false], label + ': card stays not executable: ' + json(standing))
    assert.equal((await tb.call('l08CallCount')) - callMark, expectedCalls, label + ': member invocation count')
    await tb.quiet()
    assert.equal((await instructionPubs(tb, t.id)).length, queueBefore, label + ': no instruction published')
    assert.deepEqual(await tb.wakesOf(t.id, noticeMark), [], label + ': no main wake')
    // Recovery: the same card reopens once the member works.
    await tb.call('l08Set', { member: B.member.present, answer: { kind: B.answer.ok } })
    const retry = await tb.post(ROUTE.reopen, { taskId: t.id, expectedVersion: dropped.version, instruction })
    assert.equal(retry.status, ROUTE.status.ok, label + ': retry succeeds: ' + retry.text)
    assert.equal((await tb.task(t.id)).status, STATUS.inProgress, label + ': retry opens the card')
    await tb.quiet()
    await until(async () => (await instructionPubs(tb, t.id)).length === 1, WAIT.untilMs, WAIT.pollMs)
    await tb.call('l08Reset')
  }
})

l08Row('L08-TB-5', 'legacy unbound behavior', 'a dropped task without its own task Session keeps the old reopen behavior even with the reopen member present or absent: no taskSessions.reopen call, status in_progress at version+1, owner line and one main wake carrying the instruction', async (tb) => {
  for (const member of [B.member.present, B.member.absent, B.member.notFunction]) {
    await tb.call('l08Reset')
    await tb.call('l08Set', { member })
    const title = FIXTURE.title('l08 unbound ' + member)
    await tb.call('s04Script', { entries: [[title, { kind: 'reject', code: 'fbtest-l08-unbound' }]] })
    const id = await tb.addOne(title)
    assert.equal(await tb.call('s04Bound', { taskId: id }), null, 'precondition: no task Session: ' + member)
    const dropped = await dropOwn(tb, id)
    const callMark = await tb.call('l08CallCount')
    await tb.quiet()
    const noticeMark = await tb.noticeMark()
    const instruction = instructionOf('legacy ' + member)
    const r = await tb.post(ROUTE.reopen, { taskId: id, expectedVersion: dropped.version, instruction })
    assert.equal(r.status, ROUTE.status.ok, member + ': legacy reopen succeeds: ' + r.text)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version], [STATUS.inProgress, dropped.version + 1], member + ': card: ' + json(after))
    assert.ok(activityHas(after, OWNER.reopenedLine(instruction), OWNER.ownerKind), member + ': owner line')
    assert.equal(await tb.call('l08CallCount'), callMark, member + ': core reopen not called for an unbound task')
    await tb.quiet()
    const wakes = await tb.wakesOf(id, noticeMark)
    assert.equal(wakes.length, 1, member + ': one legacy main wake: ' + json(wakes))
    assert.ok(String(wakes[0].text).includes(instruction), member + ': wake carries the instruction')
  }
})

l08Row('L08-TB-6', 'precondition refusals', 'a bound dropped task is refused before any taskSessions.reopen call for every invalid instruction (501 code points, blank, line break, number, absent), a stale version, a not-dropped open card and an unfinished whole-task closing journal; nothing changes and no instruction is queued', async (tb) => {
  const t = await ownTask(tb, 'refusals')
  const dropped = await dropOwn(tb, t.id)
  await tb.quiet()
  const callMark = await tb.call('l08CallCount')
  const queueMark = await tb.call('coreTaskQueueCount')
  const invalid = [
    ['501 code points', { instruction: 'x'.repeat(OWNER.instructionMax + 1) }],
    ['blank', { instruction: OWNER.blank }],
    ['line break', { instruction: 'fbtest a\nb' }],
    ['number', { instruction: 42 }],
    ['absent', {}],
  ]
  for (const [label, extra] of invalid) {
    const before = await tb.read()
    const r = await tb.post(ROUTE.reopen, { taskId: t.id, expectedVersion: dropped.version, ...extra })
    assert.equal(r.status, ROUTE.status.badRequest, label + ': 400: ' + r.text)
    assert.deepEqual([r.json?.ok, r.json?.code], [false, CODE.invalidInput], label + ': code: ' + r.text)
    assert.equal((await tb.read()).revision, before.revision, label + ': nothing written')
  }
  for (const [label, version] of [['version - 1', dropped.version - 1], ['version + 1', dropped.version + 1]]) {
    const before = await tb.read()
    const r = await tb.post(ROUTE.reopen, { taskId: t.id, expectedVersion: version, instruction: instructionOf(label) })
    refusedRoute(r, ROUTE.status.conflict, CODE.stale)
    assert.equal((await tb.read()).revision, before.revision, label + ': nothing written')
  }
  assert.equal(await tb.call('l08CallCount'), callMark, 'refusals never call taskSessions.reopen')
  // A not-dropped bound card (in_progress after a successful reopen).
  const opened = await tb.post(ROUTE.reopen, { taskId: t.id, expectedVersion: dropped.version, instruction: instructionOf('open first') })
  assert.equal(opened.status, ROUTE.status.ok, 'precondition: card opens: ' + opened.text)
  await tb.quiet()
  const afterOpen = await tb.task(t.id)
  const callAfterOpen = await tb.call('l08CallCount')
  const openAgain = await tb.post(ROUTE.reopen, { taskId: t.id, expectedVersion: afterOpen.version, instruction: instructionOf('open again') })
  refusedRoute(openAgain, ROUTE.status.conflict, CODE.notAllowed)
  assert.equal(await tb.call('l08CallCount'), callAfterOpen, 'not-dropped card never calls reopen')
  // An unfinished closing journal on a dropped bound card.
  const t2 = await ownTask(tb, 'closing journal')
  const dropped2 = await dropOwn(tb, t2.id)
  await tb.call('l08SeedClosing', { taskId: t2.id })
  await tb.quiet()
  const callBeforeClosing = await tb.call('l08CallCount')
  const queuedForClosed = (await instructionPubs(tb, t2.id)).length
  const beforeDoc = await tb.call('l08BoardDoc')
  const closingRefusal = await tb.post(ROUTE.reopen, { taskId: t2.id, expectedVersion: dropped2.version, instruction: instructionOf('while closing') })
  assert.ok(closingRefusal.status >= 400 && closingRefusal.status < 600, 'closing journal refused: ' + closingRefusal.text)
  assert.equal(closingRefusal.json?.ok, false, 'closing refusal value: ' + closingRefusal.text)
  assert.equal(await tb.call('l08CallCount'), callBeforeClosing, 'closing journal never calls reopen')
  const afterDoc = await tb.call('l08BoardDoc')
  const task2 = afterDoc.tasks.find((x) => x.id === t2.id)
  assert.deepEqual([task2.status, task2.version], [STATUS.dropped, dropped2.version], 'card stays dropped: ' + json(task2))
  assert.deepEqual(afterDoc.closing, beforeDoc.closing, 'the unfinished closing journal is left as it was')
  assert.equal((await instructionPubs(tb, t2.id)).length, queuedForClosed, 'no instruction queued')
  await tb.call('l08ClearClosing')
})

l08Row('L08-TB-7', 'Stop latch cleared by reopen', 'a task own Session turn stopped by the owner (B05 latch wakes[taskId].paused) survives until the owner Drop; a verified owner Reopen clears that old-generation Stop latch and publishes the new instruction Y at generation 2 where the board view judges it current (not held), delivered once to the original Session', async (tb) => {
  const t = await ownTask(tb, 'stop latch reopen')
  assert.ok(await until(async () => (await tb.call('l08TaskTurnListeners')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: board subscribed to task turn ends')
  // Task own Session turn ends 'stopped' (the owner's Stop): B05 latches the stop for this task only.
  const fact = await tb.call('l08TaskTurnEnd', { taskId: t.id, sessionId: t.own, outcome: 'stopped' })
  assert.ok(fact?.fact?.taskId === t.id, 'harness: stopped task turn fact: ' + json(fact))
  assert.ok(await until(async () => (await tb.call('l08BoardDoc'))?.wakes?.[t.id]?.paused != null, WAIT.untilMs, WAIT.pollMs), 'precondition: the owner Stop latch is stored for the task')
  assert.equal((await tb.task(t.id)).wake?.state, 'paused', 'precondition: the card reads paused while the task Session is stopped')
  // Drop, then a verified owner Reopen with instruction Y.
  const dropped = await dropOwn(tb, t.id)
  await tb.quiet()
  const instruction = instructionOf('stop-latch Y')
  const r = await tb.post(ROUTE.reopen, { taskId: t.id, expectedVersion: dropped.version, instruction })
  assert.equal(r.status, ROUTE.status.ok, 'verified reopen succeeds: ' + r.text)
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.version], [STATUS.inProgress, dropped.version + 1], 'card reopened: ' + json(after))
  assert.notEqual(after.wake?.state, 'paused', 'the reopened card is not paused by the old Stop: ' + json(after.wake))
  const stored = await tb.call('l08BoardDoc')
  assert.equal(stored.wakes?.[t.id]?.paused ?? null, null, 'the old-generation Stop latch is cleared on verified reopen: ' + json(stored.wakes?.[t.id]))
  assert.equal(stored.tasks.find((x) => x.id === t.id).generation, 2, 'new generation committed')
  await until(async () => (await instructionPubs(tb, t.id)).length === 1, WAIT.untilMs, WAIT.pollMs)
  const queued = await instructionPubs(tb, t.id)
  assert.equal(queued.length, 1, 'one instruction publication: ' + json(queued))
  assert.equal(queued[0].receipt, FAKE_CORE.receipt.queued, 'instruction handed to the task lane: ' + json(queued[0]))
  const events = queued[0].events.filter((e) => e.payloadRef?.instruction === true)
  assert.equal(events.length, 1, 'exactly one instruction fact: ' + json(queued[0].events))
  assert.ok(String(events[0].summary).includes(instruction), 'instruction Y carried: ' + events[0].summary)
  const lane = (await tb.call('coreTaskLane', { taskId: t.id })).filter((record) => record.wake === true && record.text?.includes(instruction))
  assert.equal(lane.length, 1, 'the new instruction is the one waking record on the task lane: ' + json(await tb.call('coreTaskLane', { taskId: t.id })))
  const [record] = lane
  assert.deepEqual([record.current, record.obsolete], [true, false], 'the new generation instruction is current, not held by the old Stop latch: ' + json(record))
  assert.equal(record.delivery?.generation, 2, 'instruction addressed to the new generation: ' + json(record.delivery))
  assert.equal(record.target?.sessionId, t.own, 'instruction addressed to the original task Session')
  assert.ok(record.text.includes(instruction), 'lane text carries Y once: ' + record.text)
  assert.equal(record.text.split(instruction).length - 1, 1, 'Y appears exactly once in the delivery text')
})
