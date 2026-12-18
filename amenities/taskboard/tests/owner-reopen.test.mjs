// System rows of the owner's Reopen (the lead's requirements of 2026-11-30, F; B: the instruction is required): the
// refusals, the instruction's bounds and the commit with its one wake. Updated, Task Board v4: a reopened work task is
// in_progress; a reopened watching task is watching with no arm and wakes with the owner's instruction. Reopen after a Drop of a task with sessions is
// owner-waiting.test.mjs TBOW-ST-01; the wake's delivery is owner-action-delivery.test.mjs. See USE-CASES.md (TBO-*).
import assert from 'node:assert/strict'
import { CODE, FAKE_CORE, FIXTURE, KIND, OPEN_STATUSES, OWNER, ROUTE, STATUS, TOOL, WAKE_ENTRY, WATCH, WATCH_WAKE, codePoints } from './system/constants.mjs'
import { inputs, row } from './system/cases.mjs'
import { activityHas, bodyOf, closedTask, ensureTaskSession, openTask, refusedRoute, reopen, reopenBodyOf, unchanged, versionedWriteRefusals } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-reopen')
const longOf = (n, unit = 'x') => unit.repeat(n)

// ================================================================= F: Reopen — refusals
// B (the user, 2026-11-30): a reopen body always carries a valid instruction here, so each input tests its own field.
versionedWriteRefusals(world, {
  id: 'TBO-EP-11', route: 'reopen', call: reopen,
  subject: (tb) => closedTask(tb, 'reopen refused', STATUS.done), body: (tb, id) => reopenBodyOf(tb, id, { instruction: OWNER.instruction('refused') }),
})
row(world, 'TBO-EP-13', 'open statuses', 'POST reopen of an open (' + OPEN_STATUSES.join(' / ') + ', and a watching task armed or fired) task is 409 STATUS_TRANSITION_NOT_ALLOWED; nothing changes', async (tb) => {
  const watching = async (fired) => (fired ? (await tb.firedWatchTask({ title: FIXTURE.title('reopen fired') })).id : (await tb.watchTask({ title: FIXTURE.title('reopen armed') })).id)
  await inputs([...OPEN_STATUSES.map((status) => [status, () => openTask(tb, 'reopen open', status)]), ['watching (armed)', () => watching(false)], ['watching (fired)', () => watching(true)]], async (label, make) => {
    const id = await make()
    const before = await tb.read()
    refusedRoute(await reopen(tb, await reopenBodyOf(tb, id)), ROUTE.status.conflict, CODE.notAllowed)
    await unchanged(tb, before, id)
  })
})
/**
 * The instructions B refuses: beyond the bound (code points, not UTF-16 units), a line break inside, not a string; and
 * (B: the instruction is required) absent, null, empty or blank.
 */
const BAD_INSTRUCTIONS = Object.freeze([
  ['501 code points', { instruction: longOf(OWNER.instructionMax + 1) }],
  ['501 emoji (1002 UTF-16 units)', { instruction: longOf(OWNER.instructionMax + 1, OWNER.emoji) }],
  ['a line feed inside', { instruction: 'fbtest a\nb' }],
  ['a carriage return inside', { instruction: 'fbtest a\rb' }],
  ['a number', { instruction: 42 }],
  ['absent', {}],
  ['null', { instruction: null }],
  ['empty ""', { instruction: '' }],
  ['blank (spaces only)', { instruction: OWNER.blank }],
])
row(world, 'TBO-BVA-12', 'bad instruction', 'POST reopen with an instruction ' + BAD_INSTRUCTIONS.map(([input]) => input).join(' / ') + ' is 400 invalid-input field instruction; nothing changes, no wake', async (tb) => {
  const task = await closedTask(tb, 'reopen bad text', STATUS.done)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await inputs(BAD_INSTRUCTIONS, async (input, extra) => {
    const before = await tb.read()
    refusedRoute(await reopen(tb, await bodyOf(tb, task, extra)), ROUTE.status.badRequest, CODE.invalidInput, OWNER.field.instruction)
    await unchanged(tb, before, task)
  })
  await tb.quiet()
  assert.deepEqual(await tb.wakesOf(task, mark), [], 'a refused reopen wakes nothing')
})

// ================================================================= F: Reopen — the commit and the wake
const VALID_INSTRUCTIONS = Object.freeze([
  ['1 code point', 'y', 'y'],
  ['500 code points', longOf(OWNER.instructionMax), longOf(OWNER.instructionMax)],
  ['500 emoji (1000 UTF-16 units)', longOf(OWNER.instructionMax, OWNER.emoji), longOf(OWNER.instructionMax, OWNER.emoji)],
  ['500 code points padded with spaces', '  ' + longOf(OWNER.instructionMax) + '  ', longOf(OWNER.instructionMax)],
  ['quotes and markup', OWNER.hostileInstruction, OWNER.hostileInstruction],
])
row(world, 'TBO-BVA-13', 'valid instructions', 'POST reopen of a done task with its own task Session and an instruction of ' + VALID_INSTRUCTIONS.map(([label]) => label).join(' / ') + ': 200 {ok, revision, task} in_progress (v4) at version + 1, activity status line and the owner line "reopened by the owner: <instruction>"; one instruction fact addressed to the task Session on its own lane (never main) with the new generation and the trimmed instruction quoted once', async (tb) => {
  await inputs(VALID_INSTRUCTIONS, async (label, instruction, effective) => {
    assert.ok(codePoints(effective) <= OWNER.instructionMax, 'test data within the bound')
    const id = await closedTask(tb, 'reopen ' + label, STATUS.done)
    const own = await ensureTaskSession(tb, id)
    await tb.quiet()
    const before = await tb.task(id)
    const [mark, queueFrom] = [await tb.noticeMark(), await tb.call('coreTaskQueueCount')]
    const r = await reopen(tb, await bodyOf(tb, id, { instruction }))
    assert.equal(r.status, ROUTE.status.ok, r.text)
    assert.deepEqual([r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [true, 'number', id, STATUS.inProgress], r.text)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.sessions], [STATUS.inProgress, before.version + 1, []], json(after))
    assert.ok(activityHas(after, OWNER.statusLine(STATUS.done, STATUS.inProgress)), 'status line: ' + json(after.activity))
    assert.ok(activityHas(after, OWNER.reopenedLine(effective), OWNER.ownerKind), 'the owner line "' + OWNER.reopenedLine('…') + '": ' + json(after.activity))
    await tb.quiet()
    assert.deepEqual((await tb.wakesOf(id, mark)).map((n) => n.text), [], 'an own-Session task\'s Reopen does not wake main')
    const calls = (await tb.call('coreTaskQueue', { from: queueFrom })).filter((c) => c.taskId === id)
    assert.equal(calls.length, 1, 'one task-lane instruction publication: ' + json(calls))
    assert.equal(calls[0].taskId, id, 'directed to the reopened task: ' + json(calls[0]))
    assert.equal(calls[0].events.length, 1, 'one instruction fact: ' + json(calls[0].events))
    const [event] = calls[0].events
    assert.equal(event.wake, true, 'the instruction is a waking fact: ' + json(event))
    assert.equal(String(event.summary).includes(JSON.stringify(effective)), true, 'the instruction JSON-quoted: ' + event.summary)
    assert.equal(String(event.summary).split(JSON.stringify(effective)).length - 1, 1, 'the instruction is quoted once: ' + event.summary)
    const record = (await tb.call('coreTaskLane', { taskId: id })).find((x) => x.key === event.key)
    assert.ok(record, 'the instruction sits on the task\'s own lane: ' + json(event.key))
    assert.deepEqual(record.target, { kind: FAKE_CORE.wake.taskLane, sessionId: own }, 'addressed to the task\'s original Session: ' + json(record.target))
    assert.deepEqual(record.delivery, { taskId: id, generation: 2 }, 'stamped with the reopened generation: ' + json(record.delivery))
    assert.equal(record.current, true, 'current on the reopened task: ' + json(record))
  })
})
// v4 "Decisions taken in the build": the owner may reopen a dropped watching task; it is watching with no arm and wakes
// Fishball with the instruction until Fishball re-arms or drops it.
row(world, 'TBO-ST-14', 'reopen watching', 'v4: POST reopen of a dropped watching task: 200, kind watching and status watching with no armed watch (watch absent or not armed), version + 1, the owner line; one wake whose entry is the watching head with the Why "' + WATCH_WAKE.unarmed + '" and the instruction; re-armed (updated, A02: a seeded re-arm, as only its own task Session may arm it) it is armed and wakes no more', async (tb) => {
  const made = await tb.watchTask({ title: FIXTURE.title('reopen watching') })
  const own = await ensureTaskSession(tb, made.id)
  await tb.ok(TOOL.update, { id: made.id, status: STATUS.dropped })
  await tb.quiet()
  const before = await tb.task(made.id)
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('watch again')
  const queueFrom = await tb.call('coreTaskQueueCount')
  const r = await reopen(tb, await bodyOf(tb, made.id, { instruction }))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  const after = await tb.task(made.id)
  assert.deepEqual([after.kind, after.status, after.version, after.watch?.state === WATCH.state.armed], [KIND.watching, STATUS.watching, before.version + 1, false], json(after))
  assert.ok(activityHas(after, OWNER.reopenedLine(instruction), OWNER.ownerKind), 'the owner line: ' + json(after.activity))
  await tb.quiet()
  assert.deepEqual((await tb.wakesOf(made.id, mark)).map((n) => n.text), [], 'a reopened own-Session watching task does not wake main')
  const calls = await tb.call('coreTaskQueue', { from: queueFrom })
  assert.equal(calls.length, 1, 'one instruction fact on the task lane: ' + json(calls))
  const [event] = calls[0].events
  assert.equal(event.wake, true, 'waking instruction: ' + json(event))
  const record = (await tb.call('coreTaskLane', { taskId: made.id })).find((x) => x.key === event.key)
  assert.ok(record, 'the instruction is on the task lane: ' + json(event.key))
  assert.deepEqual(record.target, { kind: FAKE_CORE.wake.taskLane, sessionId: own }, 'addressed to the watching task\'s Session')
  assert.equal(record.text.includes(JSON.stringify(instruction)), true, 'the instruction is in the rendered lane text: ' + record.text)
  // Updated, A02: only the card's own task Session may arm it (main's re-arm is refused task-not-owned); the re-arm, a
  // precondition here, is seeded in the stored board.
  await tb.rearmByHook(made.id, { hookId: made.hook.id })
  assert.equal((await tb.task(made.id)).watch?.state, WATCH.state.armed, 're-armed')
  await tb.quiet()
  const rearmed = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual(await tb.wakesOf(made.id, rearmed), [], 'an armed watching task is quiet')
})