// Regressions of the taskboard code review (2026-12-12, relayed by the lead; TBRR-B-*), written failing-first from the
// lead's requirement, not the implementation: the v3.2 → v4 migration (migrateV32) must not turn a task into a
// watch-only task while another task's taskDone watch names it (an incoming completion reference): a watching task can
// never be done, so that watch could never fire. Such a task takes the existing split instead (its work ID stays a work
// task, blocked with a dependency hook on a new watching task holding its arm). The migrated board is then driven over
// the board's own services (v4-support.mjs) to show the chain A → B → C works: a fire is not a completion; A done
// fires B exactly once and releases C. Techniques: a decision table (referenced × staffed → watching or split, one
// split each), the report counters, state transitions (armed → fired, blocked → released). Updated, A04 (2026-12-19):
// a watch fire notice goes only to the card's own task Session's lane, never main; the released dependent keeps its
// own main wake naming the fire.
import assert from 'node:assert/strict'
import test from 'node:test'
import { migrateV32 } from '../src/migration.js'
import { emptyDoc } from '../src/store.js'
import { ids } from './unit/scheduler.mjs'
import { EVIDENCE, KIND, KIND_STATUSES, START, STATUS, WAKE, WATCH_CAUSE, WATCH_STATE, json, v4World } from './v4-support.mjs'

/** v4-migration.test.mjs's oracle (LEAD): the report keys and the split's activity line and reason. */
const MIGRATION = Object.freeze({
  from: 'v3_2', reportKeys: Object.freeze(['fired', 'split', 'steps', 'todo', 'unchanged', 'watching']),
  line: (from, to) => 'v4 migration: ' + from + ' → ' + to,
  splitReason: (title) => 'Waits for watch ' + JSON.stringify(title) + ' (v4 migration)',
})
const AT = START + 1000
/** Test data: A's timer is due one minute after START (the v4 world's clock). */
const DUE_MS = 60_000

// ---- Test data: the v3.2 board (ids t_rr_<row>)
const ID = Object.freeze({
  a: 't_rr_a', b: 't_rr_b', c: 't_rr_c',
  free: 't_rr_free', staffed: 't_rr_staffed', both: 't_rr_both', onBoth: 't_rr_on_both',
})
const HOOKS = Object.freeze({
  timer: { id: 'wh_rr_timer', title: 'fbtest rr release', kind: 'timer', delayMs: DUE_MS },
  later: { id: 'wh_rr_later', title: 'fbtest rr later', kind: 'timer', delayMs: 3_600_000 },
  done: { id: 'wh_rr_done', title: 'fbtest rr after A', kind: 'taskDone' },
})
const arm = (id, hook, extra = {}) => ({ id, hookId: hook.id, title: hook.title, kind: hook.kind, state: 'armed', armedAt: START - 9000, ...extra })
const timerArm = (id, hook = HOOKS.timer) => arm(id, hook, { dueAt: START + hook.delayMs })
const doneArm = (id, taskId) => arm(id, HOOKS.done, { taskId })
const binding = (bindingId, taskId, sessionId) => ({ bindingId, taskId, targetId: 't-fbtestaaaaaaaaaaaa', endpointEpoch: 'e-fbtestaaaaaaaaaaaa', sessionId, title: 'fbtest worker', stepId: null, attachedAt: START - 5000, endedAt: null, endReason: null })
const task = (id, status, extra = {}) => ({ id, project_id: 'p_default', title: 'fbtest ' + id, note: 'fbtest note ' + id, status, version: 3, createdAt: START - 10_000, updatedAt: START - 10_000, ...extra })
/**
 * A: unstaffed timer watch, named by B's taskDone watch. B: watching (taskDone on A). C: blocked on B.
 * The decision table's other rows: free (unreferenced, unstaffed), staffed (unreferenced, staffed), both (referenced by
 * on_both's taskDone watch and staffed); on_both is an unreferenced unstaffed taskDone watch.
 */
function v32Board() {
  const base = emptyDoc()
  delete base.migration
  return {
    ...base, revision: 7, watchHooks: [HOOKS.timer, HOOKS.later, HOOKS.done],
    tasks: [
      task(ID.a, 'watching', { watch: timerArm('wa_rr_a') }),
      task(ID.b, 'watching', { watch: doneArm('wa_rr_b', ID.a) }),
      task(ID.c, 'blocked', { block: { id: 'block:rr_c', reason: 'fbtest after B', hook: { kind: 'dependency', taskId: ID.b } } }),
      task(ID.free, 'watching', { watch: timerArm('wa_rr_free', HOOKS.later) }),
      task(ID.staffed, 'watching', { watch: timerArm('wa_rr_staffed', HOOKS.later) }),
      task(ID.both, 'watching', { watch: timerArm('wa_rr_both', HOOKS.later) }),
      task(ID.onBoth, 'watching', { watch: doneArm('wa_rr_on_both', ID.both) }),
    ],
    bindings: [binding('b_rr_staffed', ID.staffed, 'session-fbtest-rr-1'), binding('b_rr_both', ID.both, 'session-fbtest-rr-2')],
    wakes: {}, outbox: [],
  }
}
const byId = (doc, id) => doc.tasks.find((t) => t.id === id)
const migrated = () => { const old = v32Board(); return { old, ...migrateV32(structuredClone(old), AT, ids()) } }
/** The split pair of a migrated task: it is a work task blocked on a new watching task holding its old arm. */
function assertSplit(doc, old, id, label) {
  const work = byId(doc, id)
  const before = byId(old, id)
  assert.deepEqual([work.kind, work.status, work.watch, work.block?.hook?.kind, work.block?.reason], [KIND.work, STATUS.blocked, undefined, 'dependency', MIGRATION.splitReason(before.watch.title)], label + ': the work ID stays a work task: ' + json(work))
  const watcher = byId(doc, work.block.hook.taskId)
  assert.ok(watcher && !old.tasks.some((t) => t.id === watcher.id), label + ': a new watching task: ' + json(watcher))
  assert.deepEqual([watcher.kind, watcher.status, watcher.watch], [KIND.watching, STATUS.watching, before.watch], label + ': it holds the arm')
  assert.deepEqual((doc.activity[id] ?? []).map((a) => a.text).filter((l) => l.startsWith('v4 migration')), [MIGRATION.line('watching', STATUS.blocked)], label + ': one activity line')
  return watcher
}

test('TBRR-B-DT-01: migrateV32 decision table (taskDone-referenced × staffed): referenced unstaffed A → split (A stays a work task blocked on a new watching task holding its timer arm); B and the other unreferenced unstaffed tasks → watching tasks with the same arm (B\'s arm still names A); unreferenced staffed → split; referenced and staffed → split once; C unchanged; the report counts split 3, watching 3, unchanged 1', () => {
  const { old, doc, report } = migrated()
  const watcherA = assertSplit(doc, old, ID.a, 'A (referenced, unstaffed)')
  assert.notEqual(watcherA.id, ID.a)
  for (const id of [ID.b, ID.free, ID.onBoth]) {
    const t = byId(doc, id)
    const { attemptId: _a, ...arm } = byId(old, id).watch
    assert.deepEqual([t.kind, t.status, t.watch], [KIND.watching, STATUS.watching, arm], id + ' (unreferenced, unstaffed) → a watching task: ' + json(t))
  }
  assert.deepEqual([byId(doc, ID.b).watch.taskId, byId(doc, ID.b).watch.state], [ID.a, WATCH_STATE.armed], 'B\'s arm still names A')
  assertSplit(doc, old, ID.staffed, 'unreferenced, staffed')
  assertSplit(doc, old, ID.both, 'referenced and staffed')
  assert.equal(byId(doc, ID.onBoth).watch.taskId, ID.both, 'its arm still names the split work ID')
  const { kind, ...c } = byId(doc, ID.c)
  assert.deepEqual([kind, c], [KIND.work, byId(old, ID.c)], 'C unchanged')
  assert.equal(doc.tasks.length, old.tasks.length + 3, 'one new watching task per split')
  assert.deepEqual(Object.fromEntries(MIGRATION.reportKeys.map((k) => [k, report[k]])), { fired: 0, split: 3, steps: 0, todo: 0, unchanged: 1, watching: 3 }, json(report))
  for (const t of doc.tasks) assert.ok(KIND_STATUSES[t.kind].includes(t.status), t.id + ': ' + t.kind + '/' + t.status)
})

/** The migrated board in a v4 world (the stamp as migrateBoard writes it), and the ids of the chain. */
async function migratedWorld(t) {
  const { doc } = migrated()
  const w = await v4World(t, { doc: { ...doc, migration: { from: MIGRATION.from, at: AT } } })
  const watcherA = byId(w.doc(), ID.a).block.hook.taskId
  return { w, watcherA, armB: byId(w.doc(), ID.b).watch.id }
}
/**
 * The distinct texts of an arm's watch cause reserved across all commits (its own watch:<armId> notice, or merged into a
 * reserved wake as a cause carrying the arm; one fire is one text however it is carried).
 */
function causesOf(w, armId) {
  const texts = w.commits.flatMap((d) => Object.values(d.facts)).flatMap((item) => [
    ...(item.noticeId === WATCH_CAUSE(armId) ? [item.text] : []),
    ...(item.causes ?? []).filter((c) => c.watchId === armId).map((c) => c.text),
  ])
  return [...new Set(texts)]
}
/** The notice ids reserved for an arm's watch cause (its own watch:<armId> notice, or a reserved wake carrying it). */
function causeKeysOf(w, armId) {
  const items = w.commits.flatMap((d) => Object.values(d.facts))
  return [...new Set(items.filter((item) => item.noticeId === WATCH_CAUSE(armId) || (item.causes ?? []).some((c) => c.watchId === armId)).map((item) => item.noticeId))]
}
const pending = (w, id) => assert.deepEqual([w.task(id).status, w.task(id).block?.unlockedAt], [STATUS.blocked, undefined], id + ' pending: ' + json(w.task(id).block))

test('TBRR-B-ST-01: after migration, A\'s timer firing alone does not fire B (firing is not completion): the new watching task fires and A\'s block unlocks, but B stays armed and C stays blocked and pending', async (t) => {
  const { w, watcherA, armB } = await migratedWorld(t)
  await w.tick(DUE_MS)
  await w.stop()
  assert.equal(w.task(watcherA).watch.state, WATCH_STATE.fired, 'precondition: A\'s timer fired')
  const a = w.task(ID.a)
  assert.deepEqual([a.kind, a.status], [KIND.work, STATUS.blocked], json(a))
  assert.deepEqual(a.block.resolution, { kind: 'dependency', at: a.block.resolution?.at, taskId: watcherA, fired: true }, 'A unlocked by the fire: ' + json(a.block))
  assert.deepEqual([w.task(ID.b).watch.id, w.task(ID.b).watch.state], [armB, WATCH_STATE.armed], 'B stays armed: ' + json(w.task(ID.b).watch))
  assert.deepEqual(causesOf(w, armB), [], 'no watch notice for B')
  pending(w, ID.c)
})

test('TBRR-B-ST-02: after migration, marking A done (after its timer fired, and also before) fires B exactly once ("task A was marked done", one watch:<armId> notice, delivered once), which releases C (resolution {dependency, taskId B, fired: true})', async (t) => {
  for (const [label, fireFirst] of [['after A\'s timer fired', true], ['before A\'s timer fired', false]]) {
    await t.test(label, async (t) => {
      const { w, armB } = await migratedWorld(t)
      const sessionB = await w.bindTask(ID.b)
      if (fireFirst) await w.tick(DUE_MS)
      pending(w, ID.c)
      const mark = w.notices.length
      await w.ok({ id: ID.a, status: STATUS.done })
      await w.stop()
      await w.stop()
      const b = w.task(ID.b)
      assert.deepEqual([b.kind, b.status, b.watch.id, b.watch.state, b.watch.evidence], [KIND.watching, STATUS.watching, armB, WATCH_STATE.fired, EVIDENCE.done(ID.a)], json(b.watch))
      const firedAt = b.watch.firedAt
      await w.stop()
      assert.equal(w.task(ID.b).watch.firedAt, firedAt, 'it fired once')
      const texts = causesOf(w, armB)
      assert.equal(texts.length, 1, 'one watch notice: ' + json(texts))
      // Updated, A04: the fire notice is delivered once to B's own task Session's lane, never to main.
      const keys = causeKeysOf(w, armB)
      const lane = w.laneOf(ID.b)
      assert.equal(lane.length, 1, 'one fire notice on B\'s lane: ' + json(lane))
      const [notice] = lane
      assert.ok(keys.includes(notice.key), 'the reserved watch cause is the lane notice: ' + json({ keys, key: notice.key }))
      assert.deepEqual([notice.wake, notice.target.sessionId, notice.delivery.taskId, w.isCurrent(notice)], [true, sessionB, ID.b, true], 'directed to B\'s task Session: ' + json(notice))
      const noticeText = w.present(notice)
      for (const part of [ID.b, b.title, b.watch.title, 'taskDone', EVIDENCE.done(ID.a)]) assert.ok(noticeText.includes(part), json(part) + ' in the fire notice: ' + noticeText)
      // Main is not handed the fire; C (no own Session here) wakes it alone in its own entry naming the fired watch.
      const main = w.wakes(mark)
      assert.equal(main.filter((n) => n.keys.some((key) => keys.includes(key))).length, 0, 'the fire notice is not delivered to main: ' + json(main.map((n) => n.keys)))
      const cText = main.map((n) => n.text).filter((text) => WAKE.entryOf(text, ID.c).length === 1)
      assert.ok(cText.length >= 1, 'C wakes main in its own entry: ' + json(main.map((n) => n.text)))
      for (const text of cText) {
        assert.ok(text.startsWith(WAKE.heading(1) + '\n'), 'one heading for C alone: ' + text)
        assert.equal(WAKE.entryOf(text, ID.b).length, 0, 'no B entry rides in main\'s wake: ' + text)
        assert.ok(WAKE.entryOf(text, ID.c).join('\n').includes(WAKE.firedDependency(ID.b)), 'C\'s entry names B\'s fire: ' + text)
      }
      const c = w.task(ID.c)
      assert.ok(c.block?.unlockedAt != null, 'C released: ' + json(c.block))
      assert.deepEqual(c.block.resolution, { kind: 'dependency', at: c.block.resolution.at, taskId: ID.b, fired: true }, json(c.block))
    })
  }
})
