import assert from 'node:assert/strict'
import { CODE, FAKE_CORE, FIXTURE, OWNER, ROUTE, ROUTINE, STATUS, TARGET, TOOL, codePoints } from './system/constants.mjs'
import { row, worker } from './system/cases.mjs'
import { activityHas, bodyOf, closedTask, drop, dropAnswer, openTask, refusedRoute, reopen, reopenBodyOf, sessionOps, unchanged } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner')
const OPEN = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview])
const CLOSED = Object.freeze([STATUS.done, STATUS.dropped])
const wakesNaming = async (tb, id, from) => (await tb.noticesOf(id, from)).filter((n) => n.wake === true)
const heldNaming = async (tb, id, from) => (await tb.noticesOf(id, from)).filter((n) => n.wake !== true)

// ================================================================= E: Drop — refusals (EP, BVA)
const BAD_DROP_BODIES = Object.freeze([
  ['body null', () => null, undefined],
  ['body an array', () => [], undefined],
  ['body a string', () => 'fbtest', undefined],
  ['taskId missing', (b) => ({ expectedVersion: b.expectedVersion }), OWNER.field.taskId],
  ['taskId a number', (b) => ({ ...b, taskId: 42 }), OWNER.field.taskId],
  ['expectedVersion missing', (b) => ({ taskId: b.taskId }), OWNER.field.expectedVersion],
  ['expectedVersion 1.5', (b) => ({ ...b, expectedVersion: 1.5 }), OWNER.field.expectedVersion],
  ['expectedVersion "1"', (b) => ({ ...b, expectedVersion: String(b.expectedVersion) }), OWNER.field.expectedVersion],
  ['expectedVersion MAX_SAFE_INTEGER + 1', (b) => ({ ...b, expectedVersion: Number.MAX_SAFE_INTEGER + 1 }), OWNER.field.expectedVersion],
  ['expectedVersion null', (b) => ({ ...b, expectedVersion: null }), OWNER.field.expectedVersion],
])
// B (the user, 2026-11-30): a reopen body always carries a valid instruction here, so each row tests its own field.
for (const [route, call, bodyFor, extra] of [['drop', drop, bodyOf, {}], ['reopen', reopen, reopenBodyOf, { instruction: OWNER.instruction('refused') }]]) {
  for (const [label, make, field] of BAD_DROP_BODIES) {
    row(world, route === 'drop' ? 'TBO-EP-01' : 'TBO-EP-11', label, 'POST ' + route + ' with ' + label + ' is 400 invalid-input' + (field ? ' (field ' + field + ' when named)' : '') + '; nothing changes', async (tb) => {
      const id = route === 'drop' ? await tb.addOne(FIXTURE.title(route + ' bad')) : await closedTask(tb, route + ' bad', STATUS.done)
      const before = await tb.read()
      refusedRoute(await call(tb, make(await bodyFor(tb, id))), ROUTE.status.badRequest, CODE.invalidInput, field)
      await unchanged(tb, before, id)
    })
  }
  // BVA around the task's version: a safe integer that differs is stale (0, -1, v - 1, v + 1, MAX_SAFE_INTEGER).
  for (const [label, at] of [['version - 1', (v) => v - 1], ['version + 1', (v) => v + 1], ['0', () => 0], ['-1', () => -1], ['MAX_SAFE_INTEGER', () => Number.MAX_SAFE_INTEGER]]) {
    row(world, route === 'drop' ? 'TBO-BVA-01' : 'TBO-BVA-11', label, 'POST ' + route + ' with expectedVersion ' + label + ' (a safe integer ≠ the version) is 409 stale; nothing changes', async (tb) => {
      const id = route === 'drop' ? await openTask(tb, route + ' stale', STATUS.blocked) : await closedTask(tb, route + ' stale', STATUS.done)
      const before = await tb.read()
      const { version } = before.tasks.find((t) => t.id === id)
      refusedRoute(await call(tb, { taskId: id, expectedVersion: at(version), ...extra }), ROUTE.status.conflict, CODE.stale)
      await unchanged(tb, before, id)
    })
  }
  row(world, route === 'drop' ? 'TBO-EP-02' : 'TBO-EP-12', 'unknown task', 'POST ' + route + ' of an unknown task id is 404 not-found', async (tb) => {
    const before = await tb.read()
    refusedRoute(await call(tb, { taskId: FIXTURE.oldId(999), expectedVersion: 1, ...extra }), ROUTE.status.notFound, CODE.notFound)
    await unchanged(tb, before)
  })
}
for (const status of CLOSED) {
  row(world, 'TBO-EP-03', status, 'POST drop of a ' + status + ' task is 409 STATUS_TRANSITION_NOT_ALLOWED; nothing changes, no session touched', async (tb) => {
    const id = await closedTask(tb, 'drop closed', status)
    const before = await tb.read()
    const mark = await tb.call('coreBridgeCount')
    refusedRoute(await drop(tb, await bodyOf(tb, id)), ROUTE.status.conflict, CODE.notAllowed)
    await unchanged(tb, before, id)
    assert.deepEqual(await sessionOps(tb, mark), [], 'no session_stop / session_release')
  })
}

// ================================================================= E: Drop — the commit (EP over open statuses)
for (const status of OPEN) {
  row(world, 'TBO-EP-04', status, 'POST drop of a ' + status + ' task: 200, the task dropped at version + 1, activity "' + status + ' → dropped" and an owner line, no active attachment', async (tb) => {
    const id = await openTask(tb, 'drop ' + status, status)
    const before = await tb.task(id)
    assert.equal(before.status, status, 'precondition: ' + json(before))
    const r = await drop(tb, { taskId: id, expectedVersion: before.version })
    const outcomes = dropAnswer(r, id)
    assert.equal(outcomes.size, before.sessions.length, 'one session entry per active binding: ' + r.text)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.sessions.length], [STATUS.dropped, before.version + 1, 0], json(after))
    assert.ok(r.json.revision > 0 && (await tb.read()).revision === r.json.revision, 'the answer\'s revision is the board\'s')
    assert.ok(activityHas(after, OWNER.statusLine(status, STATUS.dropped)), 'status line: ' + json(after.activity))
    assert.ok((after.activity ?? []).some((a) => a.kind === OWNER.ownerKind), 'an owner line: ' + json(after.activity))
  })
}
row(world, 'TBO-EP-05', 'subtasks', 'dropping a parent changes none of its subtasks (status, version)', async (tb) => {
  const parent = await tb.addOne(FIXTURE.title('drop parent'))
  const { created } = await tb.ok(TOOL.add, { parentId: parent, tasks: [{ title: FIXTURE.title('drop child') }] })
  const child = await tb.task(created[0].id)
  dropAnswer(await drop(tb, await bodyOf(tb, parent)), parent)
  const after = await tb.task(child.id)
  assert.deepEqual([after.status, after.version], [child.status, child.version], json(after))
})

// ================================================================= E: Drop — no wake (ST open → dropped)
row(world, 'TBO-ST-01', 'never wakes', 'a dropped task never wakes Fishball: no wake at the drop, none at a later manager stop', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('drop quiet'))
  await tb.quiet()
  const mark = await tb.noticeMark()
  dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  await tb.quiet()
  await tb.ownerTurn()
  assert.deepEqual(await wakesNaming(tb, id, mark), [], 'no wake naming the dropped task')
})

// ================================================================= F: Reopen — refusals
for (const status of OPEN) {
  row(world, 'TBO-EP-13', status, 'POST reopen of an open (' + status + ') task is 409 STATUS_TRANSITION_NOT_ALLOWED; nothing changes', async (tb) => {
    const id = await openTask(tb, 'reopen open', status)
    const before = await tb.read()
    refusedRoute(await reopen(tb, await reopenBodyOf(tb, id)), ROUTE.status.conflict, CODE.notAllowed)
    await unchanged(tb, before, id)
  })
}
const longOf = (n, unit = 'x') => unit.repeat(n)
const INVALID_INSTRUCTIONS = Object.freeze([
  ['501 code points', longOf(OWNER.instructionMax + 1)],
  ['501 emoji (1002 UTF-16 units)', longOf(OWNER.instructionMax + 1, OWNER.emoji)],
  ['a line feed inside', 'fbtest a\nb'],
  ['a carriage return inside', 'fbtest a\rb'],
  ['a number', 42],
])
// B (the user, 2026-11-30): the instruction is required; absent, null, empty or blank is refused like the rows above.
const MISSING_INSTRUCTIONS = Object.freeze([
  ['absent', {}],
  ['null', { instruction: null }],
  ['empty ""', { instruction: '' }],
  ['blank (spaces only)', { instruction: OWNER.blank }],
])
for (const [id, label, extra] of [
  ...INVALID_INSTRUCTIONS.map(([label, instruction]) => ['TBO-BVA-12', 'an instruction of ' + label, { instruction }]),
  ...MISSING_INSTRUCTIONS.map(([label, extra]) => ['TBO-BVA-14', 'the instruction ' + label, extra]),
]) {
  row(world, id, label, 'POST reopen with ' + label + ' is 400 invalid-input field instruction; nothing changes, no wake', async (tb) => {
    const task = await closedTask(tb, 'reopen bad text', STATUS.done)
    await tb.quiet()
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    refusedRoute(await reopen(tb, await bodyOf(tb, task, extra)), ROUTE.status.badRequest, CODE.invalidInput, OWNER.field.instruction)
    await unchanged(tb, before, task)
    await tb.quiet()
    assert.deepEqual(await wakesNaming(tb, task, mark), [], 'a refused reopen wakes nothing')
  })
}

// ================================================================= F: Reopen — the commit and the wake
/** F: the reopen wake notices naming the task since `mark` (after quiet). */
async function reopenWakes(tb, id, mark) {
  await tb.quiet()
  const wakes = await wakesNaming(tb, id, mark)
  if (wakes.length || (await tb.read()).paused) return wakes
  // A spent idle cycle defers the explicit Reopen cause until the next coordinator stop.
  await tb.ownerTurn()
  return wakesNaming(tb, id, mark)
}
/** F: the entry of the todo wake for `task` inside `text`, and the owner's instruction on a line of its own. */
function assertReopenWake(text, task, instruction) {
  text = String(text)
  assert.ok(text.includes(task.id), 'the wake names the task id: ' + text)
  assert.ok(text.includes(JSON.stringify(task.title)), 'the title JSON-quoted: ' + text)
  assert.ok(text.includes(OWNER.wakeProgress(task.progress)), 'the "' + OWNER.wakeProgress(task.progress) + '" status part: ' + text)
  if (instruction === undefined) return
  const quoted = JSON.stringify(instruction)
  assert.ok(text.includes(quoted), "the notice quotes the owner’s instruction: " + text)
}
// B (2026-11-30): none / empty / blank moved to TBO-BVA-14 (now refused); every valid row carries its text.
const VALID_INSTRUCTIONS = Object.freeze([
  ['1 code point', 'y', 'y'],
  ['500 code points', longOf(OWNER.instructionMax), longOf(OWNER.instructionMax)],
  ['500 emoji (1000 UTF-16 units)', longOf(OWNER.instructionMax, OWNER.emoji), longOf(OWNER.instructionMax, OWNER.emoji)],
  ['500 code points padded with spaces', '  ' + longOf(OWNER.instructionMax) + '  ', longOf(OWNER.instructionMax)],
  ['quotes and markup', OWNER.hostileInstruction, OWNER.hostileInstruction],
])
for (const [label, instruction, effective] of VALID_INSTRUCTIONS) {
  row(world, 'TBO-BVA-13', label, 'POST reopen of a done task with instruction ' + label + ': 200 {ok, revision, task} todo at version + 1, activity status line and the owner line "reopened by the owner: <instruction>"; one wake with the todo entry and the instruction on its own line', async (tb) => {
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
    assert.ok(owner.length >= 1, 'an owner line: ' + json(after.activity))
    assert.ok(owner.some((a) => String(a.text).includes(OWNER.reopenedLine(effective))), 'the owner line "' + OWNER.reopenedLine('…') + '": ' + json(owner))
    const wakes = await reopenWakes(tb, id, mark)
    assert.equal(wakes.length, 1, 'one reopen wake: ' + json(wakes.map((n) => n.text)))
    assertReopenWake(wakes[0].text, after, effective)
  })
}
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
  const wakes = await reopenWakes(tb, id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, after, instruction)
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
// F: the existing delivery rules hold the reopen wake until Fishball may be told, then it is issued once.
row(world, 'TBO-ST-12', 'paused, then Resume', 'after an owner Stop the reopen wake is held (nothing naming the task wakes); Resume releases exactly one wake carrying the instruction', async (tb) => {
  const id = await closedTask(tb, 'reopen paused', STATUS.done)
  await tb.quiet()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('paused')
  assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
  assert.deepEqual(await reopenWakes(tb, id, mark), [], 'no wake while paused')
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  const wakes = await reopenWakes(tb, id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, await tb.task(id), instruction)
})
// Re-baselined by R6 (the user, 2026-11-30): delivery no longer depends on fishballInstance.ui.asks. Fishball idle
// and not owner-paused: the reopen wake is issued at once, whether core offers no ui.asks (as it now does) or an
// older core still lists an open card there.
for (const [label, offered] of [['no ui.asks', false], ['ui.asks with an open card', true]]) {
  row(world, 'TBO-ST-12', label, `idle, not paused, ${label}: exactly one reopen wake carrying the instruction is issued at once`, async (tb) => {
    const id = await closedTask(tb, 'reopen card ' + offered, STATUS.dropped)
    await tb.quiet()
    await tb.call('coreCards', { cards: offered ? [FIXTURE.questionCard(tb.manager)] : [], offered })
    const mark = await tb.noticeMark()
    const instruction = OWNER.instruction('card')
    assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
    const wakes = await reopenWakes(tb, id, mark)
    assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
    assertReopenWake(wakes[0].text, await tb.task(id), instruction)
  })
}
row(world, 'TBO-ST-13', 'one wake per episode', 'the reopen wake is one wake: with no manager turn started, no second wake for the task follows (only the one naming it)', async (tb) => {
  const id = await closedTask(tb, 'reopen once', STATUS.done, { progress: FIXTURE.progress })
  await tb.quiet()
  const mark = await tb.noticeMark()
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.quiet()
  const wakes = await reopenWakes(tb, id, mark)
  assert.equal(wakes.length, 1, 'exactly one wake: ' + json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, await tb.task(id))
  assert.deepEqual((await heldNaming(tb, id, mark)).map((n) => n.text), [], 'and no other notice naming it')
})

row(world, 'TBO-NT-03', 'closed before delivery', 'NTW: reopened while Fishball is paused (owner Stop), then dropped by the owner before Resume: the reopen wake is retired unsent; Resume and a later stop wake nothing for the task', async (tb) => {
  const id = await closedTask(tb, 'reopen retired', STATUS.done)
  await tb.quiet()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  await tb.quiet()
  assert.deepEqual(await wakesNaming(tb, id, mark), [], 'held while paused')
  dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.ownerTurn()
  assert.deepEqual((await wakesNaming(tb, id, mark)).map((n) => n.text), [], 'the reopen wake was retired with the close')
})
// ================================================================= A 2: the withdrawn owner writes
// Updated: the legal change is todo → dropped (todo → blocked is no longer a manual move, the user's table of 2026-11-30).
row(world, 'TBO-EP-21', 'POST board', 'the withdrawn whole-board save (a legal todo → dropped) answers non-2xx and changes nothing', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('save withdrawn'))
  const before = await tb.read()
  const { response } = await tb.save((body) => ({ ...body, tasks: body.tasks.map((t) => (t.id === id ? { ...t, status: STATUS.dropped } : t)) }))
  assert.ok(!ROUTE.success(response.status), 'not a save: ' + response.status + ' ' + response.text)
  await unchanged(tb, before, id)
})
row(world, 'TBO-EP-21', 'POST routine', 'the withdrawn routine route (a valid daily routine) answers non-2xx and sets no routine', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('routine withdrawn'))
  const before = await tb.read()
  const r = await tb.post(ROUTE.routine, { taskId: id, expectedVersion: before.tasks.find((t) => t.id === id).version, routine: { maxWakesPerDay: ROUTINE.oneADay, unlimited: true } })
  assert.ok(!ROUTE.success(r.status), 'not a routine write: ' + r.status + ' ' + r.text)
  await unchanged(tb, before, id)
  assert.equal((await tb.task(id)).routine ?? null, null, 'no routine set')
})
row(world, 'TBO-EP-21', 'GET board ?tz', 'GET board?tz=… is unchanged: the board view with a valid zone stored', async (tb) => {
  assert.equal((await tb.board('?' + ROUTE.tzParam + '=' + encodeURIComponent(FIXTURE.tz))).timeZone, FIXTURE.tz)
})
