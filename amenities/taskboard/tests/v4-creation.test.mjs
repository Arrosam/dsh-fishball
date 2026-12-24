// taskboard_add in Task Board v4 (README §3, §9; LEAD): the status × block × kind decision table, the refusal shapes,
// whole-batch atomicity with no revision on refusal, the batch-local dependency's item boundaries (-1, 0, i-1, i,
// i+1, non-integer) and a procedure given with either status. System rows on the real manager tool.
import assert from 'node:assert/strict'
import { withBrief } from './work-brief.mjs'
import { inputs, row } from './system/cases.mjs'
import { TOOL } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'
import { BLOCK, CODE, INITIAL_ALLOWED, KIND, PROCEDURE, REMOVED, STATUS, json, stepsOf } from './v4-support.mjs'

const world = sharedWorld('tb-v4-creation')
let n = 0
/** Test data: a unique title. */
const title = (label) => 'fbtest v4 add ' + label + ' ' + Date.now().toString(36) + '-' + ++n
const add = (tb, tasks, project) => tb.tool(TOOL.add, { ...(project === undefined ? {} : { project }), tasks: tasks.map(withBrief) })
/** A refused add wrote nothing: the same revision and the same task ids. */
async function refusedWhole(tb, tasks, check) {
  const before = await tb.read()
  const out = await add(tb, tasks)
  check(out)
  const after = await tb.read()
  assert.equal(after.revision, before.revision, 'no revision: ' + json(out))
  assert.deepEqual(after.tasks.map((t) => t.id), before.tasks.map((t) => t.id), 'nothing created')
  return out
}
function initialRefusal(out, code, index, to) {
  assert.deepEqual([out?.ok, out?.code, out?.field, out?.from, out?.to], [false, code, 'tasks[' + index + '].status', null, to], json(out))
  assert.deepEqual(out.allowed, INITIAL_ALLOWED, 'allowed: ' + json(out))
  assert.ok(typeof out.hint === 'string' && out.hint.length > 0, 'hint: ' + json(out))
}

/** README §3 status column: missing → REQUIRED; every other value (the removed and the non-initial ones) → NOT_ALLOWED. */
const BAD_STATUS = Object.freeze([
  ['todo (removed)', REMOVED.todo], ['watching (now a kind)', STATUS.watching], ['awaiting_review', STATUS.awaitingReview],
  ['done', STATUS.done], ['dropped', STATUS.dropped], ['IN_PROGRESS (case differs)', 'IN_PROGRESS'], ['empty string', ''],
])
row(world, 'TB4-CR-EP-01', 'status', 'a task without status is INITIAL_STATUS_REQUIRED {field tasks[0].status, from null, to null, allowed [in_progress, blocked], hint}; ' + BAD_STATUS.map(([l]) => l).join(', ') + ' are INITIAL_STATUS_NOT_ALLOWED with to = the value; nothing is created and no revision is made', async (tb) => {
  await refusedWhole(tb, [{ title: title('no status') }], (out) => initialRefusal(out, CODE.initialRequired, 0, null))
  await inputs(BAD_STATUS, (label, status) => refusedWhole(tb, [{ title: title(label), status }], (out) => initialRefusal(out, CODE.initialNotAllowed, 0, status)))
})

row(world, 'TB4-CR-EP-02', 'whole batch', 'one bad item anywhere refuses the whole batch and names its index: a missing status at index 2 (after two valid items), a blocked item 1 without block, (updated, A01) a watching kind with status in_progress at index 1 (INITIAL_STATUS_NOT_ALLOWED on its status); nothing of the batch is created', async (tb) => {
  const ok = (label) => ({ title: title(label), status: STATUS.inProgress })
  await refusedWhole(tb, [ok('b0'), ok('b1'), { title: title('b2') }], (out) => initialRefusal(out, CODE.initialRequired, 2, null))
  await refusedWhole(tb, [ok('c0'), { title: title('c1'), status: STATUS.blocked }], (out) => assert.deepEqual([out.code, out.field], [CODE.invalidInput, 'tasks[1].block'], json(out)))
  await refusedWhole(tb, [ok('d0'), { title: title('d1'), status: STATUS.inProgress, kind: KIND.watching, watch: { prompt: 'fbtest look' } }], (out) => assert.deepEqual([out.code, out.field], [CODE.initialNotAllowed, 'tasks[1].status'], json(out)))
})

/** README §3 decision table status × block (and kind): [label, item, expected code or null (created), field]. */
const DECISIONS = Object.freeze([
  ['in_progress, no block', { status: STATUS.inProgress }, null],
  ['in_progress with a block', { status: STATUS.inProgress, block: BLOCK.time() }, CODE.invalidInput, 'tasks[0].block'],
  ['blocked, no block', { status: STATUS.blocked }, CODE.invalidInput, 'tasks[0].block'],
  ['blocked, a time hook', { status: STATUS.blocked, block: BLOCK.time() }, null],
  ['blocked, a userFeedback hook', { status: STATUS.blocked, block: BLOCK.feedback() }, null],
  ['blocked, a time hook in the past', { status: STATUS.blocked, block: BLOCK.time('2000-01-01T00:00:00Z') }, CODE.invalidInput, 'tasks[0].block.hook.at'],
  ['blocked, a hook-less block', { status: STATUS.blocked, block: { reason: 'fbtest no hook' } }, CODE.invalidInput],
  ['blocked, a dependency on an unknown task', { status: STATUS.blocked, block: BLOCK.dependency('t_00000000-0000-4000-8000-00000000fb40') }, 'any'],
  ['kind work', { status: STATUS.inProgress, kind: KIND.work }, null],
  // Updated, A01: taskboard_add creates watching cards; a watching kind needs status watching.
  ['kind watching, status in_progress', { status: STATUS.inProgress, kind: KIND.watching, watch: { prompt: 'fbtest look' } }, CODE.initialNotAllowed, 'tasks[0].status'],
  ['kind watching, status watching without a watch', { status: STATUS.watching, kind: KIND.watching }, CODE.invalidInput, 'tasks[0].watch'],
])
row(world, 'TB4-CR-DT-01', 'status × block × kind', 'decision table: ' + DECISIONS.map(([l, , c]) => l + ' → ' + (c ?? 'created')).join('; ') + '; every refusal is whole and writes nothing; a created task is of the given kind (work when omitted) in the given status', async (tb) => {
  await inputs(DECISIONS, async (label, item, code, field) => {
    const tasks = [{ title: title(label), ...item }]
    if (code === null) {
      const out = await add(tb, tasks)
      assert.equal(out?.ok, true, json(out))
      const t = await tb.task(out.created[0].id)
      assert.deepEqual([t.kind, t.status, Boolean(t.block), t.watch ?? null], [item.kind ?? KIND.work, item.status, item.status === STATUS.blocked, null], json(t))
      return
    }
    const out = await refusedWhole(tb, tasks, (o) => assert.equal(o?.ok, false, json(o)))
    if (code !== 'any') assert.equal(out.code, code, json(out))
    if (field !== undefined) assert.equal(out.field, field, json(out))
  })
})

/** The batch item's boundaries for item i = 2 (two earlier items): [label, item value, accepted]. */
const ITEMS = Object.freeze([
  ['-1', -1, false], ['0 (first)', 0, true], ['i-1', 1, true], ['i (itself)', 2, false], ['i+1 (a later item)', 3, false],
  ['0.5', 0.5, false], ['"0" (a string)', '0', false],
])
row(world, 'TB4-CR-BVA-01', 'batch item', 'a blocked item 2 with {kind: "dependency", item}: ' + ITEMS.map(([l, , ok]) => l + (ok ? ' accepted' : ' invalid-input tasks[2].block.hook.item')).join(', ') + '; accepted, the hook is stored as the named item\'s new task id; refused, nothing of the batch is created', async (tb) => {
  await inputs(ITEMS, async (label, item, accepted) => {
    const tasks = [{ title: title(label + ' a'), status: STATUS.inProgress }, { title: title(label + ' b'), status: STATUS.blocked, block: BLOCK.time() }, { title: title(label + ' c'), status: STATUS.blocked, block: BLOCK.item(item) }, { title: title(label + ' d'), status: STATUS.inProgress }]
    if (!accepted) { await refusedWhole(tb, tasks, (out) => assert.deepEqual([out?.ok, out?.code, out?.field], [false, CODE.invalidInput, 'tasks[2].block.hook.item'], json(out))); return }
    const out = await add(tb, tasks)
    assert.equal(out?.ok, true, json(out))
    const dependent = await tb.task(out.created[2].id)
    assert.deepEqual([dependent.block.hook.kind, dependent.block.hook.taskId, Object.hasOwn(dependent.block.hook, 'item')], ['dependency', out.created[item].id, false], json(dependent.block))
  })
})

row(world, 'TB4-CR-ST-01', 'M0–M7 chain', 'README §9: M0 in_progress and M1–M7 blocked on {item: i-1} in one call make eight tasks (one revision) whose chain is stored by ID; done M0 unlocks only M1', async (tb) => {
  const before = await tb.read()
  const out = await add(tb, Array.from({ length: 8 }, (_, i) => (i === 0 ? { title: title('M0'), status: STATUS.inProgress } : { title: title('M' + i), status: STATUS.blocked, block: BLOCK.item(i - 1) })))
  assert.equal(out?.ok, true, json(out))
  assert.deepEqual([out.created.length, out.revision], [8, before.revision + 1], json(out))
  const ids = out.created.map((c) => c.id)
  const tasks = (await tb.read(ids)).tasks
  for (let i = 1; i < 8; i += 1) assert.equal(tasks.find((t) => t.id === ids[i]).block.hook.taskId, ids[i - 1], 'M' + i + ' depends on M' + (i - 1))
  await tb.ok(TOOL.update, { id: ids[0], status: STATUS.done })
  const m1 = await tb.taskWhen(ids[1], (t) => Boolean(t.block?.unlockedAt), 'M1 unlocks')
  assert.equal(m1.status, STATUS.blocked)
  assert.ok(!(await tb.task(ids[2])).block.unlockedAt, 'M2 still waits on M1')
})

row(world, 'TB4-CR-ST-02', 'procedure × status', 'a procedure on an in_progress task opens stage 1 (its steps in_progress, no session; later stages pending); on a blocked task it stays unopened (every step pending)', async (tb) => {
  const out = await add(tb, [{ title: title('proc ip'), status: STATUS.inProgress, procedure: PROCEDURE() }, { title: title('proc blocked'), status: STATUS.blocked, block: BLOCK.time(), procedure: PROCEDURE() }])
  assert.equal(out?.ok, true, json(out))
  const [ip, blocked] = await Promise.all(out.created.map((c) => tb.task(c.id)))
  assert.deepEqual(stepsOf(ip).map((s) => [s.name, s.status, s.sessions?.length ?? 0]), [['A', STATUS.inProgress, 0], ['B', STATUS.inProgress, 0], ['C', 'pending', 0]], json(ip.procedure))
  assert.deepEqual(stepsOf(blocked).map((s) => s.status), ['pending', 'pending', 'pending'], json(blocked.procedure))
  assert.equal(blocked.status, STATUS.blocked)
})
