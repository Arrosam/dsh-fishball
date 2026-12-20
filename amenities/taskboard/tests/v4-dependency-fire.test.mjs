// A dependency on a watching task (README "Decisions taken in the build", §2.4; LEAD): it resolves when the watch
// fires (timer, time, taskDone, poll), in the fire's own commit and wake; blocking on a fired (not re-armed) watch is
// refused like blocking on a done task; a re-arm does not block unlocked dependents again; a dropped watching task
// leaves them pending. Unit rows over the scheduler and the service. Updated, A02: the arms and re-arms these rows
// need are seeded (./watch-seed.mjs), since only a watching card's own task Session may arm it. Updated, A04
// (2026-12-19): a fire notice now goes only to the card's own task Session's lane (by card id), never to main; a
// dependent unlocked by the fire still wakes main in its own entry naming the fire.
import assert from 'node:assert/strict'
import test from 'node:test'
import { BLOCK, CODE, EVIDENCE, HOOK_DEF, KIND, REVIEW, START, STATUS, WAKE, TEST_INTERVAL_MS, WATCH_CAUSE, WATCH_STATE, answer, json, refused, v4World } from './v4-support.mjs'

/** (updated, FIX-WAKELOOP) The wake-loop guard's first backoff (docs/design/wake-loop-guard: 5 min). */
const BACKOFF_FIRST_MS = 300_000
/** A watching task with a dependent blocked on it and a bystander blocked on a far time hook. */
async function watched(w, hook, extra = {}) {
  const watchId = await w.watching('fbtest df watch', hook, { note: 'fbtest react' }, extra)
  const session = await w.bindTask(watchId)
  const dependent = await w.addOne('fbtest df dependent', { status: STATUS.blocked, block: BLOCK.dependency(watchId) })
  const bystander = await w.addOne('fbtest df bystander', { status: STATUS.blocked, block: BLOCK.time() })
  return { watchId, dependent, bystander, session, armId: w.task(watchId).watch.id }
}
/** The fire's commit: the first commit with the arm fired; its dependents unlocked in it, by a fired dependency. */
function assertFiredWithDependents(w, { watchId, dependent, bystander, armId }, evidence) {
  const at = w.commits.findIndex((doc) => doc.tasks.find((t) => t.id === watchId)?.watch?.state === WATCH_STATE.fired)
  assert.ok(at >= 0, 'the watch fired: ' + json(w.task(watchId)))
  const doc = w.commits[at]
  const [fired, unlocked, other] = [watchId, dependent, bystander].map((id) => doc.tasks.find((t) => t.id === id))
  assert.deepEqual([fired.status, fired.watch.id, fired.watch.evidence, typeof fired.watch.firedAt], [STATUS.watching, armId, evidence, 'number'], json(fired.watch))
  assert.equal(unlocked.status, STATUS.blocked, 'the dependent stays blocked, unlocked in place')
  assert.ok(unlocked.block.unlockedAt != null, 'unlocked in the fire\'s own commit: ' + json(unlocked.block))
  assert.deepEqual(unlocked.block.resolution, { kind: 'dependency', at: unlocked.block.resolution?.at, taskId: watchId, fired: true }, json(unlocked.block))
  assert.equal(typeof unlocked.block.resolution.at, 'number')
  assert.equal(other.block.unlockedAt, undefined, 'a bystander stays pending')
}
/**
 * A04: one fire cause "watch:<armId>" reserved in its commit; its notice is delivered once, only to the watching
 * card's own task Session's lane, carrying what it watched, how it fired, the task and the reaction note. The main
 * wake at the same fire carries only the dependent (its own entry names the fired watch), never a watching-task entry
 * or the stand-alone fire sentence.
 */
function assertOneCause(w, armId, { watchId, dependent, session }, watch, mark = 0) {
  const items = w.commits.flatMap((d) => Object.values(d.facts))
  const carries = (item) => item.noticeId === WATCH_CAUSE(armId) || (item.causes ?? []).some((c) => c.watchId === armId)
  const own = items.find(carries)
  assert.ok(own, 'the fire reserved ' + WATCH_CAUSE(armId) + ': ' + json(items.map((i) => i.noticeId)))
  const lane = w.laneOf(watchId)
  const delivered = lane.filter((record) => record.key === own.noticeId)
  assert.equal(delivered.length, 1, 'delivered once to the card\'s own task lane: ' + json(lane.map((r) => r.key)))
  const [notice] = delivered
  assert.deepEqual([notice.wake, notice.target.sessionId, notice.delivery.taskId, w.isCurrent(notice)], [true, session, watchId, true], 'directed to the card\'s task Session: ' + json(notice))
  const noticeText = w.present(notice)
  for (const part of [watch.title, watch.kind, watch.evidence, 'fbtest react', watchId]) assert.ok(noticeText.includes(part), json(part) + ' in the fire notice: ' + noticeText)
  const fireNotice = WAKE.fireNotice({ hookTitle: watch.title, hookKind: watch.kind, evidence: watch.evidence, id: watchId, title: 'fbtest df watch', note: 'fbtest react' })
  for (const { text } of w.wakes(mark)) {
    assert.ok(!text.includes(fireNotice), 'the fire sentence is not on main: ' + text)
    assert.equal(WAKE.entryOf(text, watchId).length, 0, 'no watching-task entry on main: ' + text)
  }
  const main = w.wakes(mark).map((n) => n.text).filter((text) => text.includes(dependent))
  assert.ok(main.length >= 1, 'the dependent still wakes main: ' + json(w.wakes(mark)))
  assert.ok(main.some((text) => WAKE.entryOf(text, dependent).join('\n').includes(WAKE.firedDependency(watchId))), 'the dependent entry names the fire: ' + json(main))
}
/** One wake lists the dependent (the dependent's Why names the fire), never a watching-task entry. */
function assertOneWake(w, { watchId, dependent }, mark) {
  const both = w.wakes(mark).filter((n) => n.text.includes(watchId) && n.text.includes(dependent))
  assert.ok(both.length >= 1, 'the dependent wake names the fire: ' + json(w.wakes(mark).map((n) => n.text)))
  for (const { text } of both) {
    assert.equal(WAKE.entryOf(text, watchId).length, 0, 'no watching-task entry in main\'s wake: ' + text)
    const entry = WAKE.entryOf(text, dependent).join('\n')
    assert.ok(entry.includes(WAKE.unlockedByFire) && entry.includes(WAKE.firedDependency(watchId)), entry)
  }
}

test('TB4-DF-ST-01: a timer watch fires one interval after arming: in that one commit the watching task records the fire (still watching) and its dependent unlocks with resolution {dependency, at, taskId, fired: true}; one watch:<armId> cause; the dependent rides in the same wake', async (t) => {
  const w = await v4World(t)
  const hook = HOOK_DEF.timer('fbtest df timer', 2 * TEST_INTERVAL_MS)
  const f = await watched(w, hook)
  const mark = w.notices.length
  await w.stop()
  assert.equal(w.task(f.watchId).watch.state, WATCH_STATE.armed, 'one interval - 30 s: still armed')
  await w.stop()
  assertFiredWithDependents(w, f, EVIDENCE.timer)
  await w.stop()
  assertOneWake(w, f, mark)
  assertOneCause(w, f.armId, f, { ...hook, evidence: EVIDENCE.timer }, mark)
})

test('TB4-DF-ST-02: a taskDone watch fires when its source is marked done ("task <id> was marked done"), unlocking its dependent in the same commit and wake', async (t) => {
  const w = await v4World(t)
  const source = await w.addOne('fbtest df source')
  const hook = HOOK_DEF.taskDone('fbtest df done')
  const f = await watched(w, hook, { sourceTaskId: source })
  await w.stop()
  assert.equal(w.task(f.watchId).watch.state, WATCH_STATE.armed)
  const mark = w.notices.length
  await w.ok({ id: source, status: STATUS.done })
  await w.stop()
  assertFiredWithDependents(w, f, EVIDENCE.done(source))
  assertOneWake(w, f, mark)
  assertOneCause(w, f.armId, f, { ...hook, evidence: EVIDENCE.done(source) }, mark)
})

test('TB4-DF-ST-03: a time watch at an explicit instant and a poll watch whose check matches fire the same way and unlock their dependents', async (t) => {
  for (const [label, hook, evidence] of [
    ['time', HOOK_DEF.time('fbtest df time', START + 2 * TEST_INTERVAL_MS), EVIDENCE.timer],
    ['poll', HOOK_DEF.poll('fbtest df poll', 60_000), EVIDENCE.poll],
  ]) {
    await t.test(label, async (t) => {
      const w = await v4World(t, { runPoll: async () => true })
      const f = await watched(w, hook)
      const mark = w.notices.length
      for (let i = 0; i < 4 && w.task(f.watchId).watch.state !== WATCH_STATE.fired; i += 1) await w.stop()
      assertFiredWithDependents(w, f, evidence)
      await w.stop()
      assertOneWake(w, f, mark)
      assertOneCause(w, f.armId, f, { ...hook, evidence }, mark)
    })
  }
})

test('TB4-DF-EP-01: blocking on a watching task: armed is accepted; fired and not re-armed is refused invalid-input block.hook.taskId (taskboard_update and taskboard_add, like a done work task); re-armed it is accepted again', async (t) => {
  const w = await v4World(t)
  const watchId = await w.watching('fbtest df ep', HOOK_DEF.timer('fbtest df ep hook', TEST_INTERVAL_MS))
  const done = await w.addOne('fbtest df done task')
  await w.ok({ id: done, status: STATUS.done })
  const a = await w.addOne('fbtest df ep a')
  await w.ok({ id: a, status: STATUS.blocked, block: BLOCK.dependency(watchId) })
  await w.stop()
  assert.equal(w.task(watchId).watch.state, WATCH_STATE.fired, 'precondition: fired')
  const b = await w.addOne('fbtest df ep b')
  for (const target of [watchId, done]) {
    const before = w.doc()
    refused(await w.update({ id: b, status: STATUS.blocked, block: BLOCK.dependency(target) }), CODE.invalidInput, 'block.hook.taskId')
    refused(await w.add([{ title: 'fbtest df ep c', status: STATUS.blocked, block: BLOCK.dependency(target) }]), CODE.invalidInput, 'tasks[0].block.hook.taskId')
    assert.equal(w.doc(), before, 'nothing written')
  }
  // Updated, A02: only the card's own task Session may arm it (main's re-arm is refused task-not-owned); the re-arm,
  // a precondition here, is seeded in the stored board.
  await w.seedArm(watchId, { hookId: w.task(watchId).watch.hookId })
  await w.ok({ id: b, status: STATUS.blocked, block: BLOCK.dependency(watchId) })
  assert.equal(w.task(b).block.unlockedAt, undefined, 'pending on the re-armed watch')
})

test('TB4-DF-ST-04: a re-arm does not block an unlocked dependent again: it stays unlocked and keeps waking', async (t) => {
  const w = await v4World(t)
  const f = await watched(w, HOOK_DEF.timer('fbtest df rearm', TEST_INTERVAL_MS))
  await w.stop()
  const unlockedAt = w.task(f.dependent).block.unlockedAt
  assert.ok(unlockedAt != null, 'precondition: unlocked')
  // Updated, A02: only the card's own task Session may arm it (main's re-arm is refused task-not-owned); the re-arm,
  // a precondition here, is seeded in the stored board.
  await w.seedArm(f.watchId, { hookId: w.task(f.watchId).watch.hookId })
  const mark = w.notices.length
  await w.stop()
  assert.equal(w.task(f.dependent).block.unlockedAt, unlockedAt)
  // (updated, FIX-WAKELOOP) that stop answered the dependent's wake without changing it, so its next wake comes after
  // the first backoff (docs/design/wake-loop-guard), not at the stop: it is still due and wakes then.
  await w.tick(BACKOFF_FIRST_MS + 1)
  assert.equal(w.wakesOf(f.dependent, mark).length, 1, 'it still wakes')
})

test('TB4-DF-ST-05: dropping an armed watching task leaves its dependents pending and quiet, even past the time the timer would have fired', async (t) => {
  const w = await v4World(t)
  const f = await watched(w, HOOK_DEF.timer('fbtest df drop', TEST_INTERVAL_MS))
  await w.ok({ id: f.watchId, status: STATUS.dropped })
  const mark = w.notices.length
  await w.stop()
  await w.stop()
  assert.deepEqual([w.task(f.dependent).status, w.task(f.dependent).block.unlockedAt], [STATUS.blocked, undefined], json(w.task(f.dependent).block))
  assert.deepEqual(w.wakesOf(f.dependent, mark), [])
})

test('TB4-DF-ST-06: a dependency on a work task still resolves only on done: awaiting_review and dropped leave it pending; done unlocks it', async (t) => {
  const w = await v4World(t)
  const target = await w.addOne('fbtest df work target')
  const dependent = await w.addOne('fbtest df work dependent', { status: STATUS.blocked, block: BLOCK.dependency(target) })
  for (const [status, extra] of [[STATUS.awaitingReview, { review: REVIEW }], [STATUS.dropped, {}]]) {
    await w.ok({ id: target, status, ...extra })
    await w.stop()
    assert.equal(w.task(dependent).block.unlockedAt, undefined, status + ' leaves it pending')
  }
  await w.ok({ id: target, status: STATUS.done })
  await w.stop()
  assert.ok(w.task(dependent).block.unlockedAt != null, 'done unlocks it')
})

test('TB4-DF-EP-02: a taskDone watch cannot take a watching task as its source (invalid-input watch.taskId), neither at creation nor at a re-arm; nothing is saved', async (t) => {
  const w = await v4World(t)
  const other = await w.watching('fbtest df source watching')
  const id = await w.watching('fbtest df rearm target')
  const hook = await w.saveHook(HOOK_DEF.taskDone('fbtest df bad source'))
  // Updated, A01: creation is taskboard_add of an unarmed card; its first arm by write_watch_hook {taskId} stands for
  // the creation path the old {task} argument had.
  const created = await w.watching('fbtest df bad')
  // Updated, A02: main may arm no watching card, so main's paths are refused task-not-owned before the source is looked
  // at; no tool arms a taskDone watch any more, so the source rule is shown on the board's own arm (the seeded arm).
  for (const args of [{ taskId: created, sourceTaskId: other }, { taskId: id, sourceTaskId: other }]) {
    const before = w.doc()
    refused(await w.writeWatch(args, HOOK_DEF.taskDone('fbtest df bad source 2')), CODE.taskNotOwned)
    assert.equal(w.doc(), before, json(args))
  }
  refused(await w.update({ id, status: STATUS.watching, watch: { hookId: hook.id, taskId: other } }), CODE.taskNotOwned)
  for (const target of [created, id]) {
    const before = w.doc()
    refused(await answer(() => w.seedArm(target, { hookId: hook.id, sourceTaskId: other })), CODE.invalidInput, 'watch.taskId')
    assert.equal(w.doc(), before, 'nothing saved: ' + target)
  }
})
