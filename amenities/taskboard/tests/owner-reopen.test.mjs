// System rows of the owner's Reopen (the lead's requirements of 2026-11-30, F; B: the instruction is required): the
// refusals, the instruction's bounds, the commit and its one wake. The reopen wake's delivery (paused, ui.asks, retired,
// repeated) is owner-action-delivery.test.mjs; Drop is owner-drop.test.mjs. One booted DSH with the fake core; see
// USE-CASES.md (TBO-*).
import assert from 'node:assert/strict'
import { CODE, FIXTURE, OPEN_STATUSES, OWNER, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, codePoints } from './system/constants.mjs'
import { inputs, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { activityHas, assertOneReopenWake, assertStopThenRelease, bodyOf, closeAnswer, closedTask, drop, dropAnswer, openTask, refusedRoute, reopen, reopenBodyOf, sessionOps, unchanged, versionedWriteRefusals } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-reopen')
const { released } = OWNER.outcome

// ================================================================= F: Reopen — refusals
// B (the user, 2026-11-30): a reopen body always carries a valid instruction here, so each input tests its own field.
versionedWriteRefusals(world, {
  route: 'reopen', call: reopen, ids: { bodies: 'TBO-EP-11', stale: 'TBO-BVA-11', unknown: 'TBO-EP-12' },
  subject: (tb) => closedTask(tb, 'reopen refused', STATUS.done), body: (tb, id) => reopenBodyOf(tb, id, { instruction: OWNER.instruction('refused') }),
})
row(world, 'TBO-EP-13', 'open statuses', 'POST reopen of an open (' + OPEN_STATUSES.join(' / ') + ') task is 409 STATUS_TRANSITION_NOT_ALLOWED; nothing changes', async (tb) => {
  await inputs(OPEN_STATUSES.map((status) => [status]), async (status) => {
    const id = await openTask(tb, 'reopen open', status)
    const before = await tb.read()
    refusedRoute(await reopen(tb, await reopenBodyOf(tb, id)), ROUTE.status.conflict, CODE.notAllowed)
    await unchanged(tb, before, id)
  })
})
// Updated, ST31: Fishball's done while the session runs stops, detaches and releases it; the closed task has no
// session, so Reopen no longer refuses SESSIONS_STILL_RUNNING: it answers 200 todo with no binding.
row(world, 'TBO-DT-11', 'done × running', '(updated, ST31) Fishball sets done while its attached session runs: allowed, the session stopped then released (outcome released), no session left; the owner\'s Reopen then answers 200 todo with no binding (never SESSIONS_STILL_RUNNING)', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('reopen running'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === SESSION_STATE.running, 'the session runs')
  const from = await tb.call('coreBridgeCount')
  const closed = closeAnswer(await tb.tool(TOOL.update, { id, status: STATUS.done }), id, STATUS.done)
  assert.equal(closed.get(s)?.outcome, released, json([...closed.values()]))
  assertStopThenRelease(await sessionOps(tb, from, s), s)
  assert.deepEqual((await tb.task(id)).sessions, [], 'no session on the done task')
  const r = await reopen(tb, await reopenBodyOf(tb, id))
  assert.equal(r.status, ROUTE.status.ok, 'not SESSIONS_STILL_RUNNING: ' + r.text)
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.sessions], [STATUS.todo, []], json(after))
})
const longOf = (n, unit = 'x') => unit.repeat(n)
/** The instructions B refuses: beyond the bound (code points, not UTF-16 units), a line break inside, not a string. */
const INVALID_INSTRUCTIONS = Object.freeze([
  ['501 code points', { instruction: longOf(OWNER.instructionMax + 1) }],
  ['501 emoji (1002 UTF-16 units)', { instruction: longOf(OWNER.instructionMax + 1, OWNER.emoji) }],
  ['a line feed inside', { instruction: 'fbtest a\nb' }],
  ['a carriage return inside', { instruction: 'fbtest a\rb' }],
  ['a number', { instruction: 42 }],
])
// B (the user, 2026-11-30): the instruction is required; absent, null, empty or blank is refused like the rows above.
const MISSING_INSTRUCTIONS = Object.freeze([
  ['absent', {}],
  ['null', { instruction: null }],
  ['empty ""', { instruction: '' }],
  ['blank (spaces only)', { instruction: OWNER.blank }],
])
for (const [id, label, table] of [['TBO-BVA-12', 'invalid instruction', INVALID_INSTRUCTIONS], ['TBO-BVA-14', 'missing instruction', MISSING_INSTRUCTIONS]]) {
  row(world, id, label, 'POST reopen with an instruction ' + table.map(([input]) => input).join(' / ') + ' is 400 invalid-input field instruction; nothing changes, no wake', async (tb) => {
    const task = await closedTask(tb, 'reopen bad text', STATUS.done)
    await tb.quiet()
    const mark = await tb.noticeMark()
    await inputs(table, async (input, extra) => {
      const before = await tb.read()
      refusedRoute(await reopen(tb, await bodyOf(tb, task, extra)), ROUTE.status.badRequest, CODE.invalidInput, OWNER.field.instruction)
      await unchanged(tb, before, task)
    })
    await tb.quiet()
    assert.deepEqual(await tb.wakesOf(task, mark), [], 'a refused reopen wakes nothing')
  })
}

// ================================================================= F: Reopen — the commit and the wake
// B (2026-11-30): none / empty / blank moved to TBO-BVA-14 (now refused); every valid row carries its text.
const VALID_INSTRUCTIONS = Object.freeze([
  ['1 code point', 'y', 'y'],
  ['500 code points', longOf(OWNER.instructionMax), longOf(OWNER.instructionMax)],
  ['500 emoji (1000 UTF-16 units)', longOf(OWNER.instructionMax, OWNER.emoji), longOf(OWNER.instructionMax, OWNER.emoji)],
  ['500 code points padded with spaces', '  ' + longOf(OWNER.instructionMax) + '  ', longOf(OWNER.instructionMax)],
  ['quotes and markup', OWNER.hostileInstruction, OWNER.hostileInstruction],
])
row(world, 'TBO-BVA-13', 'valid instructions', 'POST reopen of a done task with an instruction of ' + VALID_INSTRUCTIONS.map(([label]) => label).join(' / ') + ': 200 {ok, revision, task} todo at version + 1, activity status line and the owner line "reopened by the owner: <instruction>"; one wake with the todo entry and the instruction on its own line', async (tb) => {
  await inputs(VALID_INSTRUCTIONS, async (label, instruction, effective) => {
    assert.ok(codePoints(effective) <= OWNER.instructionMax, 'test data within the bound')
    const id = await closedTask(tb, 'reopen ' + label, STATUS.done)
    await tb.quiet()
    const before = await tb.task(id)
    const mark = await tb.noticeMark()
    const r = await reopen(tb, await bodyOf(tb, id, { instruction }))
    assert.equal(r.status, ROUTE.status.ok, r.text)
    assert.deepEqual([r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [true, 'number', id, STATUS.todo], r.text)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version], [STATUS.todo, before.version + 1], json(after))
    assert.ok(activityHas(after, OWNER.statusLine(STATUS.done, STATUS.todo)), 'status line: ' + json(after.activity))
    const owner = (after.activity ?? []).filter((a) => a.kind === OWNER.ownerKind)
    assert.ok(owner.some((a) => String(a.text).includes(OWNER.reopenedLine(effective))), 'the owner line "' + OWNER.reopenedLine('…') + '": ' + json(owner))
    await assertOneReopenWake(tb, id, mark, effective)
  })
})
row(world, 'TBO-ST-11', 'open → dropped → todo', 'a todo task dropped by the owner and reopened is todo again (version +1 each), its activity holds both owner lines, and Fishball is woken once by the reopen', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('drop then reopen'))
  const v0 = (await tb.task(id)).version
  dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('after drop')
  const r = await reopen(tb, await bodyOf(tb, id, { instruction }))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version], [STATUS.todo, v0 + 2], json(after))
  assert.ok(activityHas(after, OWNER.statusLine(STATUS.dropped, STATUS.todo)), json(after.activity))
  assert.ok((after.activity ?? []).filter((a) => a.kind === OWNER.ownerKind).length >= 2, 'two owner lines: ' + json(after.activity))
  await assertOneReopenWake(tb, id, mark, instruction)
})
// Updated, ST31 (C §3.1 Reopen: "status todo with no session attached"): the done task's close detached its idle
// session (endReason closed), and the reopened task starts with no binding.
row(world, 'TBO-EP-14', 'no binding', '(updated, ST31) reopening a done task whose idle session was attached before it closed: todo with no binding (the close ended it with endReason closed; nothing is re-attached)', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('reopen bound'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, { id, status: STATUS.done })
  const r = await reopen(tb, await reopenBodyOf(tb, id))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.sessions], [STATUS.todo, []], json(after))
})