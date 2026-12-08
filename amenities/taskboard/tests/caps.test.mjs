// Caps on the board (R1-R3, black-box from the requirements): the open-task cap, the closed-task retention cap and
// which closed tasks survive it, and the saved watch-definition cap. Small caps (3) stand for the 500 defaults.
// Names the stage-2 notes must confirm are all in unit/caps.mjs. Techniques: BVA (cap-1, cap, cap+1), equivalence
// partitions, a decision table (closed task referenced by a dependency / an armed watch / nothing), state transitions.
import assert from 'node:assert/strict'
import test from 'node:test'
import { CAP, LIMITS, LIMIT_REACHED, board as boardWith } from './unit/caps.mjs'

/** R2 rows overflow the closed cap, so they need open room for the tasks they close: a wide open cap. */
const WIDE = Object.freeze({ ...LIMITS, maxOpenTasks: 100 })
const board = (limits = WIDE) => boardWith(limits)
const TAXDONE = { kind: 'taskDone', title: 'when done' }
/** n open (in_progress) tasks. */
const openTasks = (b, n) => Array.from({ length: n }, (_, i) => b.task('open ' + i))
/** n closed tasks, oldest first. */
const closedTasks = (b, n) => Array.from({ length: n }, (_, i) => b.close(b.task('closed ' + i)))

// ---- R1: only open tasks count against the task cap
test('R1 BVA: open cap-1 accepts one more, cap refuses the next with limit-reached and writes nothing', () => {
  const b = board(LIMITS)
  openTasks(b, CAP.open - 1)
  assert.equal(b.add().code, null, 'cap-1 open + 1 = cap is accepted')
  const before = b.doc
  assert.equal(b.add().code, LIMIT_REACHED)
  assert.deepEqual(b.doc, before, 'a refused add writes nothing')
})
test('R1 partition: closed tasks never count — a full set of closed tasks and no open one accepts an add; cap closed + cap-1 open too', () => {
  const b = board(LIMITS)
  closedTasks(b, CAP.closed)
  assert.equal(b.openCount(), 0)
  assert.equal(b.add().code, null)
  openTasks(b, CAP.open - 1)
  assert.equal(b.openCount(), CAP.open)
  assert.equal(b.add().code, LIMIT_REACHED, 'now the open ones are at the cap')
})
test('R1 BVA: one add of several tasks that would exceed the cap is refused whole; exactly reaching the cap is accepted', () => {
  const b = board(LIMITS)
  openTasks(b, CAP.open - 2)
  assert.equal(b.add(3).code, LIMIT_REACHED, 'cap+1 in one call')
  assert.equal(b.openCount(), CAP.open - 2, 'nothing of it was written')
  assert.equal(b.add(2).code, null, 'exactly cap')
  assert.equal(b.openCount(), CAP.open)
})
test('R1 partition (v4): an open watching task counts toward the cap; at the cap creating one is refused limit-reached and saves nothing; a dropped one makes room', () => {
  const b = board(LIMITS)
  const hook = b.saveWatch({}).hook.id
  const watching = b.watching(hook)
  openTasks(b, CAP.open - 1)
  assert.equal(b.add().code, LIMIT_REACHED, 'the watching task is open')
  const before = b.doc
  assert.equal(b.addWatching(hook).code, LIMIT_REACHED)
  assert.deepEqual(b.doc, before, 'a refused watching task writes nothing')
  b.update(watching, { status: 'dropped' })
  assert.equal(b.add().code, null)
})
test('R1 state transition: at the cap an add is refused; closing one open task makes room; reopening is not needed', () => {
  const b = board(LIMITS)
  const [first] = openTasks(b, CAP.open)
  assert.equal(b.add().code, LIMIT_REACHED)
  b.close(first)
  assert.equal(b.add().code, null)
  assert.equal(b.add().code, LIMIT_REACHED)
})

// ---- R2: closed tasks are kept up to their own cap; oldest unreferenced pruned first; open never pruned
test('R2 BVA: closed cap-1 and cap keep every closed task; cap+1 prunes exactly the oldest', () => {
  const b = board()
  const first = closedTasks(b, CAP.closed)
  assert.deepEqual(b.closedIds(), first, 'at the cap nothing is pruned')
  const extra = closedTasks(b, 1)
  assert.deepEqual(b.closedIds(), [...first.slice(1), ...extra], 'the oldest closed task is gone, the rest kept in order')
})
test('R2 partition: dropped tasks are closed too and count toward the closed cap', () => {
  const b = board()
  const ids = Array.from({ length: CAP.closed + 1 }, (_, i) => { const id = b.task('d' + i); b.update(id, { status: 'dropped' }); return id })
  assert.equal(b.closedIds().length, CAP.closed)
  assert.ok(!b.has(ids[0]) && ids.slice(1).every((id) => b.has(id)))
})
test('R2: open tasks are never pruned, however many closed ones overflow', () => {
  const b = board()
  const open = openTasks(b, CAP.open)
  closedTasks(b, CAP.closed * 3)
  assert.ok(open.every((id) => b.has(id)))
  assert.equal(b.closedIds().length, CAP.closed)
})
test('R2 decision table: the oldest closed task is pruned when nothing references it', () => {
  const b = board()
  const [oldest, ...rest] = closedTasks(b, CAP.closed + 1)
  assert.ok(!b.has(oldest) && rest.every((id) => b.has(id)))
})
test('R2 decision table: the oldest closed task survives while an open task depends on it; the next oldest is pruned instead', () => {
  const b = board()
  const target = b.task('dependency target')
  const waiter = b.task('waiter')
  b.dependOn(waiter, target)
  b.close(target)
  const fillers = closedTasks(b, CAP.closed)
  assert.ok(b.has(target), 'referenced by an open task\'s dependency')
  assert.ok(!b.has(fillers[0]), 'the oldest unreferenced one went instead')
  assert.ok(b.has(waiter), 'the open waiter is never pruned')
  assert.ok(fillers.slice(1).every((id) => b.has(id)))
})
test('R2 decision table: the oldest closed task survives while an armed taskDone watch names it', () => {
  const b = board()
  const target = b.task('watched target')
  const hook = b.saveWatch(TAXDONE).hook
  const watcher = b.watching(hook.id, target)
  b.close(target)
  const fillers = closedTasks(b, CAP.closed)
  assert.ok(b.has(target), 'referenced by an armed watch')
  assert.ok(!b.has(fillers[0]))
  assert.ok(b.has(watcher))
})
test('R2 decision table: both referenced and unreferenced closed tasks beyond the cap — only the unreferenced are pruned, oldest first', () => {
  const b = board()
  const dep = b.task('dep'); const wait = b.task('wait'); b.dependOn(wait, dep)
  const watched = b.task('watched'); const watcher = b.watching(b.saveWatch(TAXDONE).hook.id, watched)
  b.close(dep); b.close(watched)
  const fillers = closedTasks(b, CAP.closed + 1)
  assert.ok(b.has(dep) && b.has(watched))
  assert.deepEqual(fillers.map((id) => b.has(id)), fillers.map((_, i) => i >= 3), 'closed total is cap+3 (two referenced + cap+1 fillers), so the three oldest unreferenced go and the referenced two count toward the cap')
  assert.ok(b.has(wait) && b.has(watcher))
})
test('R2 equivalence: when every closed task over the cap is referenced, none is pruned (referenced tasks outrank the cap)', () => {
  const b = board()
  const targets = Array.from({ length: CAP.closed + 1 }, (_, i) => { const t = b.task('t' + i); b.dependOn(b.task('w' + i), t); return t })
  targets.forEach((t) => b.close(t))
  assert.ok(targets.every((t) => b.has(t)))
})
test('R2 state transition: once the open task that depended on it is closed, a later overflow can prune the former target', () => {
  const b = board()
  const target = b.task('target'); const waiter = b.task('waiter'); b.dependOn(waiter, target)
  b.close(target)
  closedTasks(b, CAP.closed)
  assert.ok(b.has(target))
  b.close(waiter)
  closedTasks(b, CAP.closed)
  assert.ok(!b.has(target), 'no open task references it any more')
})

// ---- R3: saved watch-hook definitions are capped
const POLL = {}
const saveAll = (b, n) => Array.from({ length: n }, () => b.saveWatch(POLL).hook.id)
test('R3 BVA: cap-1 and cap definitions are kept as written; cap+1 prunes exactly the oldest unreferenced one', () => {
  const b = board()
  const first = saveAll(b, CAP.hooks)
  assert.deepEqual(b.hookIds(), first)
  const [added] = saveAll(b, 1)
  assert.deepEqual(b.hookIds(), [...first.slice(1), added])
})
test('R3 decision table: an arm-referenced oldest definition is skipped, the next oldest is pruned', () => {
  const b = board()
  const hooks = saveAll(b, CAP.hooks)
  b.watching(hooks[0])
  const [added] = saveAll(b, 1)
  assert.deepEqual(b.hookIds(), [hooks[0], hooks[2], added])
})
test('R3 decision table: every definition referenced — the write is refused limit-reached and changes nothing', () => {
  const b = board()
  const hooks = saveAll(b, CAP.hooks)
  hooks.forEach((id) => b.watching(id))
  const before = b.doc
  assert.equal(b.saveWatch(POLL).code, LIMIT_REACHED)
  assert.deepEqual(b.doc, before)
})
test('R3 state transition: re-arming a watching task on another definition releases the old one, which can then be pruned so the write succeeds', () => {
  const b = board()
  const hooks = saveAll(b, CAP.hooks)
  const armed = hooks.map((id) => b.watching(id))
  assert.equal(b.saveWatch(POLL).code, LIMIT_REACHED)
  // "Arm or replace a watch": the second arm of a task replaces its first, so hooks[1] has no arm left once armed[1] moves to hooks[0].
  b.arm(armed[1], hooks[0])
  assert.equal(b.saveWatch(POLL).code, null)
  assert.ok(!b.hookIds().includes(hooks[1]) && b.hookIds().includes(hooks[0]) && b.hookIds().includes(hooks[2]))
})
test('R3 equivalence (confirmed with the lead): a closed (dropped) watching task that still carries its watch keeps the definition protected from pruning', () => {
  const b = board()
  const hooks = saveAll(b, CAP.hooks)
  const holder = b.watching(hooks[0])
  b.update(holder, { status: 'dropped' })
  const [added] = saveAll(b, 1)
  assert.deepEqual(b.hookIds(), [hooks[0], hooks[2], added], 'the oldest definition is still named by a task, so the next oldest went')
})