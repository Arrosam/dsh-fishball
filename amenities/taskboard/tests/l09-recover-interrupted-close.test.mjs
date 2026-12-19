/**
 * L09 (recover an interrupted close / 恢复未完成关闭), fishball-taskboard package tests.
 * Written from the lead's L09 requirements alone, through the real store/service/routes-bound owner and
 * tool operations over fake core/instance boundary objects (./l09/world.mjs). No browser/runtime acceptance.
 *
 * Requirement facts restated:
 * - L09-1: an owner approval of a task with its own task Session that is force-quit between worker closure
 *   and archive completes on startup recovery: the original taskSessionId is archived, the task stays done
 *   with its old card invalid (not open), main receives exactly one completion notification (no duplicate),
 *   and the old generation gets zero turns/inputs.
 * - L09-2: an owner Drop with open cards, force-quit after card withdrawal before archive, recovers without
 *   rolling the cards back: cards stay withdrawn, the original task Session is archived, and main receives
 *   exactly one notification whose text identifies the task and the owner Drop source.
 * - L09-3: main's own discard (taskboard_update -> dropped) force-quit in the same window and restarted
 *   twice: archive completes, the old generation gets zero turns, main gets zero notifications (no self-wake
 *   or cleanup context for normal success), and no cleanup result/activity/notification is duplicated.
 * - Robustness: startup recovery reads persisted close intent/identity/generation; a mismatched binding or
 *   generation, or an archive that is unavailable/unverified/failed, preserves the unfinished closing
 *   journal with no notification and no old-card resurrection; a later restart with a working archive
 *   completes and records exactly once. The stable/original notice key is reused. Other tasks' independent
 *   S05 recovery state/wakes/facts survive recovering one close. Step close never archives the task Session;
 *   a deleted Project's claimed close is left to deletion recovery.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { CORE_MODE, L09, answer, createCoreState, json, openL09, wakeEvents } from './l09/world.mjs'
import { STATUS } from './v4-support.mjs'

const countOf = (text, needle) => String(text).split(needle).length - 1
const clone = (value) => (value === undefined || value === null ? value : JSON.parse(JSON.stringify(value)))
const completionKey = (reviewId) => 'owner:' + reviewId

/** Let the board's publisher, main hand-over and scheduler derive settle after a recovery call. */
async function settleWorld(w) { await w.tick(); await w.settle(); await w.tick() }

/** A task with its own task Session, an idle attached worker, optional open cards and a filed final review. */
async function ownedTask(w, label, { cards = false, review = false } = {}) {
  const id = await w.add(L09.title(label))
  const own = await w.bindTask(id, L09.taskSession(label))
  if (cards) w.seedCards(id, [L09.card(label + '-1'), L09.card(label + '-2')])
  const worker = L09.worker(label)
  const bindingId = await w.attach(id, worker)
  const reviewId = review ? await w.fileReview(id, L09.review(label)) : undefined
  await w.tick()
  await w.settle()
  return { id, own, worker, bindingId, reviewId }
}

/** Crash an owner Drop with open cards after withdrawal but before the detach commit (early closing intent). */
async function earlyDropCrash(t, label) {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const task = await ownedTask(w1, label, { cards: true })
  w1.core.options.withdrawTask.mode = CORE_MODE.holdAfterWithdraw
  const pending = w1.drop(task.id)
  pending.catch(() => {})
  await w1.waitForCall('withdrawTask', task.id)
  const snapshot = clone(w1.doc())
  assert.ok(snapshot.closing, 'precondition: an early closing intent is persisted: ' + json(snapshot.closing))
  assert.equal(snapshot.closing.taskId, task.id)
  assert.equal(snapshot.closing.phase, 'closing', 'precondition: early closing intent phase: ' + json(snapshot.closing))
  assert.equal(snapshot.closing.taskSessionId, task.own, 'precondition: early intent carries the original taskSessionId')
  assert.equal(snapshot.closing.generation, 1, 'precondition: early intent carries the generation')
  assert.equal(snapshot.tasks.find((item) => item.id === task.id).status, STATUS.inProgress, 'precondition: crash before detach commit')
  assert.ok(w1.cardsOf(task.id).every((card) => card.status !== 'open'), 'precondition: cards withdrawn before crash')
  assert.equal(state.archived.has(task.own), false, 'precondition: archive not applied')
  w1.dispose()
  return { ...task, state, snapshot }
}

/**
 * Crash an approval between worker closure and archive: the archive answer never arrives, so the persisted
 * board document has the committed close journal with the archive still unapplied. Returns the snapshot and
 * abandons that world (simulated force quit).
 */
async function approvalCrash(t, label) {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const task = await ownedTask(w1, label, { review: true })
  const before = w1.task(task.id)
  assert.equal(before.status, STATUS.awaitingReview, 'precondition: awaiting review')
  w1.core.options.archive.mode = CORE_MODE.hold
  const pending = w1.approve(task.id, task.reviewId)
  pending.catch(() => {})
  await w1.waitForCall('archive', task.id)
  const snapshot = clone(w1.doc())
  const journal = snapshot.closing
  assert.ok(journal, 'precondition: a close journal exists between worker closure and archive: ' + json(snapshot.closing))
  assert.equal(journal.taskId, task.id, 'precondition: journal names the task')
  assert.equal(journal.taskSessionId, task.own, 'precondition: journal carries the original taskSessionId')
  assert.equal(journal.generation, 1, 'precondition: journal carries generation 1')
  assert.equal(journal.archive?.sessionId, task.own, 'precondition: journal archive names the original Session')
  assert.notEqual(journal.archive?.outcome, 'archived', 'precondition: archive not yet confirmed')
  assert.equal(snapshot.tasks.find((item) => item.id === task.id).status, STATUS.done, 'precondition: approval committed before archive')
  assert.equal(state.archived.has(task.own), false, 'precondition: core has not applied the archive')
  w1.dispose()
  return { ...task, state, snapshot }
}

/**
 * Crash an owner Drop with open cards after withdrawal and before archiveTask answers (committed journal
 * with detach done, archive unapplied). The fake archiveTask never answers; the world is abandoned.
 */
async function dropCrash(t, label) {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const task = await ownedTask(w1, label, { cards: true })
  assert.deepEqual(w1.cardsOf(task.id).map((card) => card.status), ['open', 'open'], 'precondition: cards open before Drop')
  w1.core.options.archiveTask.mode = CORE_MODE.hold
  const pending = w1.drop(task.id)
  pending.catch(() => {})
  await w1.waitForCall('archiveTask', task.id)
  const snapshot = clone(w1.doc())
  const journal = snapshot.closing
  assert.ok(journal, 'precondition: close journal exists before archiveTask answers: ' + json(snapshot.closing))
  assert.equal(journal.taskId, task.id, 'precondition: journal names the dropped task')
  assert.equal(journal.taskSessionId, task.own, 'precondition: journal carries the original taskSessionId')
  assert.equal(journal.generation, 1, 'precondition: journal carries generation 1')
  assert.equal(typeof journal.noticeId, 'string', 'precondition: committed journal has its stable notice key: ' + json(journal))
  assert.equal(snapshot.tasks.find((item) => item.id === task.id).status, STATUS.dropped, 'precondition: Drop committed before archive')
  assert.equal(state.archived.has(task.own), false, 'precondition: core has not applied the archive')
  assert.ok(w1.cardsOf(task.id).every((card) => card.status !== 'open'), 'precondition: cards already withdrawn in core')
  w1.dispose()
  return { ...task, state, snapshot }
}

/** Crash main's own tool discard (taskboard_update -> dropped) between detach/release and archiveTask. */
async function toolDropCrash(t, label) {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const task = await ownedTask(w1, label, { cards: true })
  w1.core.options.archiveTask.mode = CORE_MODE.hold
  const pending = w1.update({ id: task.id, status: STATUS.dropped })
  pending.catch(() => {})
  await w1.waitForCall('archiveTask', task.id)
  const snapshot = clone(w1.doc())
  assert.ok(snapshot.closing, 'precondition: close journal exists before archiveTask answers: ' + json(snapshot.closing))
  assert.equal(snapshot.closing.taskId, task.id)
  assert.equal(snapshot.closing.taskSessionId, task.own)
  assert.equal(snapshot.closing.generation, 1)
  assert.equal(snapshot.tasks.find((item) => item.id === task.id).status, STATUS.dropped, 'precondition: task dropped before archive')
  assert.equal(state.archived.has(task.own), false, 'precondition: core has not applied the archive')
  assert.ok(w1.cardsOf(task.id).every((card) => card.status !== 'open'), 'precondition: cards withdrawn')
  w1.dispose()
  return { ...task, state, snapshot }
}

/** Assert main woke exactly once for `key`, with `text` naming the task and matching `phrase`. */
function assertOneMainNotice(w, { key, id, title, phrase, label }) {
  const events = wakeEvents(w.mainCalls)
  assert.equal(events.length, 1, label + ': exactly one main wake fact/attempt: ' + json(events))
  assert.equal(events[0].key, key, label + ': original stable notice key reused: ' + json(events[0]))
  assert.equal(events[0].wake, true, label + ': waking notice: ' + json(events[0]))
  assert.equal(events[0].summary, w.notices[0]?.text, label + ': event summary equals delivered text')
  assert.equal(w.notices.length, 1, label + ': exactly one notification delivered to main: ' + json(w.notices))
  const notice = w.notices[0]
  assert.equal(notice.wake, true, label + ': notice wakes main: ' + json(notice))
  assert.deepEqual(notice.keys, [key], label + ': notice carries exactly the original key: ' + json(notice.keys))
  assert.equal(countOf(notice.text, id), 1, label + ': notification names the task once: ' + notice.text)
  assert.ok(notice.text.includes(title), label + ': notification identifies the task title: ' + notice.text)
  assert.ok(notice.text.includes(phrase), label + ': notification identifies the source/kind (' + phrase + '): ' + notice.text)
  return notice
}

// ================================================================= L09-1: approval interrupted before archive
test('L09-1 approval force-quit between worker closure and archive: recovery archives the original Session, old card stays done/invalid, main gets one completion notice, old generation zero turns/inputs', async (t) => {
  const crashed = await approvalCrash(t, 'approve')
  const { id, own, reviewId, state, snapshot } = crashed
  const title = snapshot.tasks.find((item) => item.id === id).title
  const w = await openL09(t, { doc: snapshot, state, options: { archive: { mode: CORE_MODE.ok } } })
  await w.recoverClose()
  await settleWorld(w)

  assert.equal(state.archived.has(own), true, 'recovery archived the original task Session')
  assert.equal(w.core.calls.archive.length, 1, 'one archive call on recovery: ' + json(w.core.calls.archive))
  assert.deepEqual({ taskId: w.core.calls.archive[0].taskId, sessionId: w.core.calls.archive[0].sessionId }, { taskId: id, sessionId: own }, 'archive request names the original task and Session')
  const after = w.doc()
  assert.equal(after.closing ?? null, null, 'closing journal cleared only after archive and record: ' + json(after.closing))
  const task = w.task(id)
  assert.equal(task.status, STATUS.done, 'task stays done: ' + json({ status: task.status }))
  assert.deepEqual([task.taskSessionId, task.generation ?? 1], [own, 1], 'task keeps its original Session and first (implicit) generation')
  assert.equal(w.standing(id).open, false, 'old card is not open: ' + json(w.standing(id)))
  assert.equal(w.standing(id).closing, false, 'no close remains in flight')
  assert.equal(w.core.calls.reopen.length, 0, 'recovery is not a reopen')
  assert.deepEqual(w.host.laneCalls.filter((call) => call.taskId === id), [], 'old generation gets zero task-addressed turns')
  assert.equal(state.inputWithdrawn.has(id), true, 'old generation input was withdrawn and stays withdrawn')
  assert.deepEqual(w.core.calls.restoreInput.filter((call) => call.taskId === id && call.overtaken === true), [], 'old generation input is not resurrected')

  const key = completionKey(reviewId)
  const notice = assertOneMainNotice(w, { key, id, title, phrase: 'Review approved', label: 'L09-1' })
  assert.ok(notice.text.includes('Task is done'), 'notification is the completion fact: ' + notice.text)

  // Repeated recovery in the same world and a further restart add no archive, turn, or duplicate notification.
  await w.recoverClose()
  await settleWorld(w)
  assert.equal(w.core.calls.archive.length, 1, 'repeat recovery does not archive again')
  assert.equal(wakeEvents(w.mainCalls).length, 1, 'repeat recovery does not notify again')
  assert.equal(w.notices.length, 1, 'repeat recovery delivers no second notice')
  const saved = clone(w.doc())
  const later = await openL09(t, { doc: saved, state })
  await later.recoverClose()
  await settleWorld(later)
  assert.equal(later.core.calls.archive.length, 0, 'a later restart archives nothing again')
  assert.equal(later.core.calls.archiveTask.length, 0, 'a later restart calls no archiveTask')
  assert.equal(wakeEvents(later.mainCalls).length, 0, 'a later restart sends no main fact')
  assert.equal(later.notices.length, 0, 'a later restart delivers no notice')
  assert.equal(later.doc().closing ?? null, null, 'a later restart finds no unfinished close')
  assert.deepEqual(later.task(id), saved.tasks.find((item) => item.id === id), 'a later restart leaves the task row unchanged')
  assert.deepEqual(later.doc().facts ?? {}, saved.facts ?? {}, 'a later restart publishes/records no duplicate fact')
  assert.equal(state.archived.has(own), true)
})

// ================================================================= L09-2: owner Drop interrupted after withdrawal
test('L09-2 owner Drop with open cards, force-quit after withdrawal before archive: cards stay withdrawn, original Session archived, main gets one owner-Drop notice with task and source', async (t) => {
  const crashed = await dropCrash(t, 'owner-drop')
  const { id, own, state, snapshot } = crashed
  const title = snapshot.tasks.find((item) => item.id === id).title
  const originalKey = snapshot.closing.noticeId
  const w = await openL09(t, { doc: snapshot, state, options: { archiveTask: { mode: CORE_MODE.ok } } })
  await w.recoverClose()
  await settleWorld(w)

  assert.equal(state.archived.has(own), true, 'recovery archived the original task Session')
  assert.ok(w.core.calls.archiveTask.some((call) => call.taskId === id && call.sessionId === own), 'archiveTask names the original Session: ' + json(w.core.calls.archiveTask))
  const cards = w.cardsOf(id)
  assert.equal(cards.length, 2, 'core still holds the task cards')
  assert.ok(cards.every((card) => card.status === 'withdrawn'), 'cards stay withdrawn, never rolled back: ' + json(cards))
  const after = w.doc()
  assert.equal(after.closing ?? null, null, 'closing journal cleared after archive and record: ' + json(after.closing))
  const task = w.task(id)
  assert.equal(task.status, STATUS.dropped, 'task stays dropped')
  assert.deepEqual([task.taskSessionId, task.generation ?? 1], [own, 1], 'task keeps its original Session and first (implicit) generation')
  assert.equal(w.standing(id).open, false, 'old card is not open')
  assert.equal(after.bindings.filter((binding) => binding.taskId === id && binding.endedAt === null).length, 0, 'worker bindings stay detached')
  assert.deepEqual(w.host.laneCalls.filter((call) => call.taskId === id), [], 'old generation gets zero turns')
  assert.equal(state.inputWithdrawn.has(id), true)
  assert.deepEqual(w.core.calls.restoreInput.filter((call) => call.taskId === id && call.overtaken === true), [], 'input is not resurrected')

  const notice = assertOneMainNotice(w, { key: originalKey, id, title, phrase: 'the owner dropped task', label: 'L09-2' })
  assert.ok(notice.text.includes('(was in_progress)'), 'owner-Drop notice identifies the Drop source: ' + notice.text)
  assert.ok(!notice.text.includes('Review approved'), 'Drop notice is not an approval completion fact: ' + notice.text)

  await w.recoverClose()
  await settleWorld(w)
  assert.equal(wakeEvents(w.mainCalls).length, 1, 'repeat recovery does not duplicate the Drop notice')
  assert.equal(w.notices.length, 1)
  const saved = clone(w.doc())
  const later = await openL09(t, { doc: saved, state })
  await later.recoverClose()
  await settleWorld(later)
  assert.equal(later.core.calls.archiveTask.length, 0, 'later restart archives nothing again')
  assert.equal(wakeEvents(later.mainCalls).length, 0, 'later restart does not duplicate the Drop notice')
  assert.equal(later.notices.length, 0)
  assert.equal(later.doc().closing ?? null, null, 'later restart finds no unfinished close')
  assert.deepEqual(later.task(id), saved.tasks.find((item) => item.id === id), 'later restart leaves the dropped task unchanged')
  assert.deepEqual(later.doc().facts ?? {}, saved.facts ?? {}, 'later restart records no duplicate fact')
  assert.equal(state.archived.has(own), true)
})

test('L09-2 early closing intent: owner Drop force-quit after cards were withdrawn but before the detach commit; recovery completes without rolling back withdrawal, archives the original Session, sends one owner-Drop notice', async (t) => {
  const crashed = await earlyDropCrash(t, 'drop-early')
  const { id: taskId, own, state, snapshot } = crashed
  const w = await openL09(t, { doc: snapshot, state, options: { archiveTask: { mode: CORE_MODE.ok } } })
  await w.recoverClose()
  await settleWorld(w)
  const after = w.doc()
  const title = after.tasks.find((item) => item.id === taskId).title
  assert.ok(w.cardsOf(taskId).every((card) => card.status === 'withdrawn'), 'recovered cards stay withdrawn: ' + json(w.cardsOf(taskId)))
  assert.equal(w.task(taskId).status, STATUS.dropped, 'recovery completes the Drop: ' + w.task(taskId).status)
  assert.equal(after.bindings.filter((binding) => binding.taskId === taskId && binding.endedAt === null).length, 0, 'worker bindings ended')
  assert.equal(after.closing ?? null, null, 'early closing intent cleared after archive and record: ' + json(after.closing))
  assert.equal(state.archived.has(own), true, 'original task Session archived after resumed close')
  assert.ok(w.core.calls.archiveTask.some((call) => call.taskId === taskId && call.sessionId === own), 'archiveTask targets the original Session: ' + json(w.core.calls.archiveTask))
  assert.equal(w.standing(taskId).open, false, 'old card is not open')
  assert.deepEqual(w.host.laneCalls.filter((call) => call.taskId === taskId), [], 'old generation gets zero turns')
  assert.equal(state.inputWithdrawn.has(taskId), true)
  const events = wakeEvents(w.mainCalls)
  assert.equal(events.length, 1, 'one owner-Drop notification after resumed close: ' + json(events))
  assert.equal(events[0].wake, true)
  assert.equal(events[0].key, w.notices[0]?.keys?.[0], 'notice event key matches delivered key')
  const notice = w.notices[0]
  assert.ok(notice, 'main receives the owner-Drop notice')
  assert.equal(notice.wake, true)
  assert.equal(countOf(notice.text, taskId), 1, 'notice names the task once: ' + notice.text)
  assert.ok(notice.text.includes(title), 'notice identifies the task title: ' + notice.text)
  assert.ok(notice.text.includes('the owner dropped task'), 'notice identifies owner Drop source: ' + notice.text)
  await w.recoverClose()
  await settleWorld(w)
  assert.equal(wakeEvents(w.mainCalls).length, 1, 'repeat recovery does not duplicate the notice')
  assert.equal(w.notices.length, 1)
})

// ================================================================= L09-3: main's own discard
test('L09-3 main-initiated discard force-quit before archive then two restarts: archive completes, old generation zero turns, main zero notifications, no duplicate cleanup result/activity/notification', async (t) => {
  const crashed = await toolDropCrash(t, 'tool-drop')
  const { id, own, state, snapshot } = crashed
  const taskBefore = clone(snapshot.tasks.find((item) => item.id === id))
  const activityBefore = clone((snapshot.activity ?? {})[id])
  const factsBefore = clone(snapshot.facts ?? {})
  const w = await openL09(t, { doc: snapshot, state, options: { archiveTask: { mode: CORE_MODE.ok } } })
  await w.recoverClose()
  await settleWorld(w)

  assert.equal(state.archived.has(own), true, 'archive of the original Session completed')
  assert.equal(w.core.calls.archiveTask.length, 1, 'one archiveTask on recovery: ' + json(w.core.calls.archiveTask))
  assert.equal(w.core.calls.archiveTask[0].sessionId, own, 'archiveTask names the original Session')
  const after = w.doc()
  assert.equal(after.closing ?? null, null, 'closing journal cleared: ' + json(after.closing))
  const task = w.task(id)
  assert.equal(task.status, STATUS.dropped, 'task stays dropped')
  assert.deepEqual([task.taskSessionId, task.generation ?? 1], [own, 1], 'task keeps its original Session and first (implicit) generation')
  assert.deepEqual(task, taskBefore, 'task row/activity/cleanup result not duplicated by recovery')
  assert.deepEqual((after.activity ?? {})[id], activityBefore, 'no duplicated activity/cleanup result')
  assert.equal(w.standing(id).open, false, 'old card not open')
  assert.deepEqual(w.host.laneCalls.filter((call) => call.taskId === id), [], 'old generation gets zero turns')
  assert.equal(state.inputWithdrawn.has(id), true)
  assert.deepEqual(w.core.calls.restoreInput.filter((call) => call.taskId === id && call.overtaken === true), [], 'old generation input not resurrected')
  assert.equal(w.core.calls.reopen.length, 0)
  assert.deepEqual(wakeEvents(w.mainCalls), [], 'main gets zero wake facts for a normal main-initiated discard: ' + json(w.mainCalls))
  assert.deepEqual(w.notices, [], 'main gets zero notifications: ' + json(w.notices))
  assert.deepEqual(after.facts ?? {}, factsBefore, 'no cleanup result/fact recorded for a normal success')

  // A second restart (after the first recovery settled) changes nothing and repeats no cleanup effect.
  const saved = clone(after)
  const again = await openL09(t, { doc: saved, state })
  await again.recoverClose()
  await settleWorld(again)
  assert.equal(again.core.calls.archiveTask.length, 0, 'second restart calls no archiveTask')
  assert.equal(again.core.calls.archive.length, 0, 'second restart calls no archive')
  assert.equal(again.core.calls.withdrawTask.length, 0, 'second restart withdraws no cards again')
  assert.equal(again.core.calls.bridge.length, 0, 'second restart controls no session again')
  assert.equal(again.core.calls.stopActivity.length, 0)
  assert.deepEqual(wakeEvents(again.mainCalls), [], 'second restart sends main zero facts')
  assert.deepEqual(again.notices, [], 'second restart sends main zero notices')
  assert.equal(again.doc().closing ?? null, null, 'second restart finds no unfinished close')
  assert.deepEqual(again.task(id), saved.tasks.find((item) => item.id === id), 'second restart leaves the dropped task row unchanged')
  assert.deepEqual((again.doc().activity ?? {})[id], activityBefore, 'activity still not duplicated')
  assert.deepEqual(again.doc().facts ?? {}, factsBefore, 'second restart records no duplicate/cleanup fact')
})

// ================================================================= L09 robustness: identity/generation mismatch
test('L09 robustness identity/generation mismatch: recovery preserves the unfinished closing journal and changes nothing on the card, archives nothing, sends no notification and resurrects no old card', async (t) => {
  const cases = [
    ['binding changed', (doc, id) => { doc.tasks.find((item) => item.id === id).taskSessionId = 'session-fbtest-l09-other-binding' }],
    ['generation advanced', (doc, id) => { const task = doc.tasks.find((item) => item.id === id); task.generation = 2 }],
    ['new open generation', (doc, id) => { const task = doc.tasks.find((item) => item.id === id); task.generation = 2; task.status = STATUS.inProgress; task.version += 1 }],
  ]
  for (const [label, mutate] of cases) {
    const crashed = await approvalCrash(t, 'mismatch-' + label.replace(/ /g, '-'))
    const mutated = clone(crashed.snapshot)
    mutate(mutated, crashed.id)
    const w = await openL09(t, { doc: mutated, state: crashed.state })
    const beforeTask = clone(w.task(crashed.id))
    const beforeClosing = clone(w.doc().closing)
    await w.recoverClose()
    await settleWorld(w)
    const after = w.doc()
    assert.ok(after.closing, label + ': unfinished closing journal preserved: ' + json(after.closing))
    assert.equal(after.closing.taskId, beforeClosing.taskId, label + ': journal still names its task: ' + json(after.closing))
    assert.equal(after.closing.taskSessionId, beforeClosing.taskSessionId, label + ': journal keeps its persisted taskSessionId: ' + json(after.closing))
    assert.equal(after.closing.generation, beforeClosing.generation, label + ': journal keeps its persisted generation: ' + json(after.closing))
    assert.notEqual(after.closing.archive?.outcome, 'archived', label + ': journal never claims a mismatched archive confirmed: ' + json(after.closing))
    assert.deepEqual(w.task(crashed.id), beforeTask, label + ': task row unchanged (no old-card resurrection)')
    assert.deepEqual(w.core.calls.archive, [], label + ': mismatch archives nothing')
    assert.deepEqual(w.core.calls.archiveTask, [], label + ': mismatch calls no archiveTask')
    assert.deepEqual(w.core.calls.withdrawTask, [], label + ': mismatch withdraws no cards')
    assert.equal(crashed.state.archived.has(crashed.own), false, label + ': original Session not archived on mismatch')
    assert.deepEqual(wakeEvents(w.mainCalls), [], label + ': mismatch sends no main fact: ' + json(w.mainCalls))
    assert.deepEqual(w.notices, [], label + ': mismatch delivers no notification')
    assert.equal(w.core.calls.reopen.length, 0, label + ': mismatch does not reopen')
    await w.recoverClose()
    await settleWorld(w)
    assert.ok(w.doc().closing, label + ': repeat recovery still preserves the journal')
    assert.equal(w.doc().closing.taskSessionId, beforeClosing.taskSessionId, label + ': repeat recovery keeps the journal identity')
    assert.equal(w.doc().closing.generation, beforeClosing.generation, label + ': repeat recovery keeps the journal generation')
    assert.deepEqual(wakeEvents(w.mainCalls), [], label + ': repeat recovery still sends nothing')
  }
})

// ================================================================= L09 robustness: archive cannot be confirmed (approval)
test('L09 robustness archive unavailable/unverified/unarchived/failed/thrown: unfinished journal preserved, no notification or old-card resurrection; later working restart completes and records exactly once under the original key', async (t) => {
  const crashed = await approvalCrash(t, 'archive-unconfirmed')
  const { id, own, reviewId, snapshot } = crashed
  const title = snapshot.tasks.find((item) => item.id === id).title
  const key = completionKey(reviewId)
  const modes = [
    ['unavailable (archive member absent)', { mode: CORE_MODE.absent }],
    ['unverified (archive-unverified)', { mode: CORE_MODE.unverified }],
    ['unverified (ok but archived false)', { mode: CORE_MODE.unarchived }],
    ['failed (archive-failed)', { mode: CORE_MODE.fail }],
    ['thrown', { mode: CORE_MODE.throw }],
  ]
  for (const [label, archive] of modes) {
    const state = createCoreState()
    const wFail = await openL09(t, { doc: snapshot, state, options: { archive } })
    await wFail.recoverClose()
    await settleWorld(wFail)
    const preserved = wFail.doc().closing
    assert.ok(preserved, label + ': unfinished closing journal preserved: ' + json(preserved))
    assert.equal(preserved.taskId, id, label + ': journal still names its task')
    assert.equal(preserved.archive?.sessionId, own, label + ': journal keeps the original Session identity')
    assert.notEqual(preserved.archive?.outcome, 'archived', label + ': archive not recorded as confirmed')
    assert.equal(state.archived.has(own), false, label + ': core archive not applied')
    assert.equal(wFail.task(id).status, STATUS.done, label + ': task stays done')
    assert.equal(wFail.standing(id).open, false, label + ': old card stays invalid/not open')
    assert.equal(wFail.core.calls.reopen.length, 0, label + ': old card not resurrected')
    assert.deepEqual(wakeEvents(wFail.mainCalls).filter((event) => event.wake === true), [], label + ': no completion notification while archive unconfirmed: ' + json(wFail.mainCalls))
    assert.deepEqual(wFail.notices.filter((notice) => notice.wake === true), [], label + ': nothing delivered to main while archive unconfirmed')
    assert.deepEqual(wFail.host.laneCalls.filter((call) => call.taskId === id), [], label + ': no task turn for old generation')
    for (const call of wFail.core.calls.archive) assert.equal(call.sessionId, own, label + ': recovery only targets the persisted original Session')

    // A later restart with a working archive completes the close and records once under the original key.
    const wOk = await openL09(t, { doc: clone(wFail.doc()), state, options: { archive: { mode: CORE_MODE.ok } } })
    await wOk.recoverClose()
    await settleWorld(wOk)
    assert.equal(state.archived.has(own), true, label + ': later working restart archives the original Session')
    assert.ok(wOk.core.calls.archive.some((call) => call.taskId === id && call.sessionId === own), label + ': archive request names the original identity')
    assert.equal(wOk.doc().closing ?? null, null, label + ': closing cleared after archive and record confirmed')
    assertOneMainNotice(wOk, { key, id, title, phrase: 'Review approved', label: label + ' later restart' })
    const facts = Object.values(wOk.doc().facts ?? {}).filter((fact) => fact.noticeId === key || (fact.taskIds ?? []).includes(id))
    assert.ok(facts.length <= 1, label + ': at most one completion fact under the original key: ' + json(facts))

    const saved = clone(wOk.doc())
    const wAgain = await openL09(t, { doc: saved, state })
    await wAgain.recoverClose()
    await settleWorld(wAgain)
    assert.equal(wAgain.core.calls.archive.length, 0, label + ': further restart archives nothing again')
    assert.deepEqual(wakeEvents(wAgain.mainCalls), [], label + ': further restart sends no duplicate notification')
    assert.deepEqual(wAgain.notices, [], label + ': further restart delivers no notice')
    assert.equal(wAgain.doc().closing ?? null, null, label + ': further restart finds no unfinished close')
    assert.deepEqual(wAgain.task(id), saved.tasks.find((item) => item.id === id), label + ': further restart leaves the task row unchanged')
    assert.deepEqual(wAgain.doc().facts ?? {}, saved.facts ?? {}, label + ': further restart records no duplicate fact')
  }
})

test('L09 robustness owner-Drop archive unverified: journal preserved, no Drop notification until archive confirmed; later working restart sends exactly one owner-Drop notice', async (t) => {
  const crashed = await dropCrash(t, 'drop-unverified')
  const { id, own, state, snapshot } = crashed
  const title = snapshot.tasks.find((item) => item.id === id).title
  const originalKey = snapshot.closing.noticeId
  const wFail = await openL09(t, { doc: snapshot, state, options: { archiveTask: { mode: CORE_MODE.unverified } } })
  await wFail.recoverClose()
  await settleWorld(wFail)
  const preserved = wFail.doc().closing
  assert.ok(preserved, 'unfinished Drop close journal preserved: ' + json(preserved))
  assert.equal(preserved.taskId, id)
  assert.equal(preserved.taskSessionId, own, 'journal keeps the original Session identity')
  assert.notEqual(preserved.taskSession?.archive?.archived, true, 'journal does not claim the original Session archived: ' + json(preserved.taskSession))
  assert.equal(state.archived.has(own), false, 'archive not applied/confirmed')
  assert.ok(wFail.cardsOf(id).every((card) => card.status === 'withdrawn'), 'cards remain withdrawn')
  assert.equal(wFail.task(id).status, STATUS.dropped, 'task remains dropped')
  assert.deepEqual(wakeEvents(wFail.mainCalls).filter((event) => event.wake === true), [], 'no Drop notification while archive unconfirmed: ' + json(wFail.mainCalls))
  assert.deepEqual(wFail.notices.filter((notice) => notice.wake === true), [], 'nothing delivered to main while archive unconfirmed')

  const wOk = await openL09(t, { doc: clone(wFail.doc()), state, options: { archiveTask: { mode: CORE_MODE.ok } } })
  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(state.archived.has(own), true, 'later working restart archives the original Session')
  assert.equal(wOk.doc().closing ?? null, null, 'closing cleared after archive and record confirmed')
  const notice = assertOneMainNotice(wOk, { key: originalKey, id, title, phrase: 'the owner dropped task', label: 'drop unverified later restart' })
  assert.ok(notice.text.includes('(was in_progress)'), 'owner-Drop source preserved after recovery: ' + notice.text)
  assert.ok(wOk.cardsOf(id).every((card) => card.status === 'withdrawn'), 'cards still withdrawn after completion')
  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(wakeEvents(wOk.mainCalls).length, 1, 'no duplicate Drop notice on further recovery')
  assert.equal(wOk.notices.length, 1)
})

// ================================================================= L09 robustness: stable completion key across a refused publication
test('L09 robustness stable notice key: a refused first completion publication during recovery is retried on a later restart under the original owner:<reviewId> key, delivering exactly one notice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const crashed = await approvalCrash(t, 'retry-key')
  const { id, own, reviewId, state, snapshot } = crashed
  const title = snapshot.tasks.find((item) => item.id === id).title
  const key = completionKey(reviewId)
  const wFail = await openL09(t, { doc: snapshot, state, options: { archive: { mode: CORE_MODE.ok } } })
  let refusedAttempts = 0
  wFail.gate.refuse = (attempt) => { if (attempt === 1) { refusedAttempts += 1; return true } return false }
  await wFail.recoverClose()
  await settleWorld(wFail)
  assert.equal(refusedAttempts, 1, 'recovery attempted the completion publication and the first was refused')
  assert.equal(state.archived.has(own), true, 'archive completed despite the refused main publication')
  const failedEvents = wakeEvents(wFail.mainCalls)
  assert.ok(failedEvents.length >= 1, 'a completion publication was attempted: ' + json(failedEvents))
  assert.ok(failedEvents.every((event) => event.key === key), 'every attempt used the original owner:<reviewId> key: ' + json(failedEvents.map((event) => event.key)))
  assert.equal(failedEvents[0].wake, true)
  assert.equal(wFail.notices.length, 0, 'refused publication delivered nothing yet')
  const pendingFactKeys = Object.values(wFail.doc().facts ?? {}).filter((fact) => fact.noticeId === key).length
  assert.ok(pendingFactKeys <= 1, 'at most one stored completion fact for the original key: ' + json(wFail.doc().facts))
  const saved = clone(wFail.doc())
  wFail.dispose()

  // A later restart with a working main queue delivers the committed completion exactly once under the original key.
  const wOk = await openL09(t, { doc: saved, state, options: { archive: { mode: CORE_MODE.ok } } })
  await wOk.recoverClose()
  await settleWorld(wOk)
  const okEvents = wakeEvents(wOk.mainCalls)
  assert.ok(okEvents.length >= 1, 'the completion fact is published on the later restart: ' + json(okEvents))
  assert.ok(okEvents.every((event) => event.key === key), 'later restart reuses the original key: ' + json(okEvents.map((event) => event.key)))
  assert.equal(wOk.core.calls.archive.length, 0, 'already-confirmed archive is not repeated')
  const notice = assertOneMainNotice(wOk, { key, id, title, phrase: 'Review approved', label: 'retry later restart' })
  assert.ok(notice.text.includes('Task is done'), 'completion fact text preserved: ' + notice.text)
  assert.equal(wOk.doc().closing ?? null, null, 'closing journal settled')
  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(wOk.notices.length, 1, 'further recovery delivers no duplicate notice')
  assert.equal(wakeEvents(wOk.mainCalls).filter((event) => event.key === key).length >= 1, true)
})

// ================================================================= L09 robustness: other tasks' independent S05 recovery
test('L09 robustness independent recovery: recovering one task close preserves another task S05 recovery state/wakes/facts and its one task-addressed recovery follow-up; main hears only the close terminal fact', async (t) => {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  // B: own Session with an inherited admitted task-addressed wake, no pending item (the S05 restart condition).
  const B = await w1.add(L09.title('independent-b'))
  const ownB = await w1.bindTask(B, L09.taskSession('independent-b'))
  await w1.evaluateStop(1)
  await w1.settle()
  const bInitial = w1.host.laneOf(B).filter((record) => record.wake === true)
  assert.ok(bInitial.length >= 1, 'precondition: B got its initial task-addressed wake: ' + json(w1.host.laneCalls))
  for (const record of bInitial) await w1.host.settle(record, 'admitted')
  await w1.settle()
  assert.ok(w1.doc().wakes[B]?.admission !== undefined, 'precondition: B has an inherited admitted wake: ' + json(w1.doc().wakes[B]))
  // A: its own Session and review, interrupted between worker closure and archive.
  const A = await w1.add(L09.title('independent-a'))
  const ownA = await w1.bindTask(A, L09.taskSession('independent-a'))
  await w1.attach(A, L09.worker('independent-a'))
  const reviewA = await w1.fileReview(A, L09.review('independent-a'))
  await w1.tick()
  await w1.settle()
  const wakeBAtCrash = clone(w1.doc().wakes[B])
  const factsForB = Object.values(w1.doc().facts ?? {}).filter((fact) => (fact.taskIds ?? []).includes(B))
  assert.ok(wakeBAtCrash.edge && wakeBAtCrash.admission !== undefined && wakeBAtCrash.pendingKey === undefined, 'precondition: B wake is settled/admitted before crash: ' + json(wakeBAtCrash))
  w1.core.options.archive.mode = CORE_MODE.hold
  const pending = w1.approve(A, reviewA)
  pending.catch(() => {})
  await w1.waitForCall('archive', A)
  const snapshot = clone(w1.doc())
  assert.ok(snapshot.closing, 'precondition: A has an interrupted close journal')
  w1.dispose()

  const w = await openL09(t, { doc: snapshot, state, options: { archive: { mode: CORE_MODE.ok } } })
  const mark = w.mark()
  await w.recoverClose()
  await w.tick()
  await w.settle()
  const seen = w.since(mark)
  // A's close completed.
  assert.equal(state.archived.has(ownA), true, 'A original Session archived')
  assert.equal(w.doc().closing ?? null, null, 'A closing journal cleared')
  // B's independent recovery state/wakes/facts survive.
  const wakeBAfter = w.doc().wakes[B]
  assert.ok(wakeBAfter, 'B wake state preserved')
  assert.equal(wakeBAfter.admission, wakeBAtCrash.admission, 'B stored admission preserved: ' + json(wakeBAfter))
  assert.equal(wakeBAfter.edge, wakeBAtCrash.edge, 'B wake edge preserved')
  assert.equal(wakeBAfter.recipient, wakeBAtCrash.recipient, 'B recipient preserved')
  for (const fact of factsForB) assert.ok(w.doc().facts?.[fact.noticeId] !== undefined, 'B fact preserved: ' + fact.noticeId)
  // B still gets its independent S05 recovery follow-up on its own lane; main gets no B wake.
  const bCalls = seen.laneCalls.filter((call) => call.taskId === B)
  assert.equal(bCalls.length, 1, 'B gets exactly one recovery follow-up on its own lane: ' + json(seen.laneCalls))
  assert.equal(bCalls[0].events.some((event) => event.wake === true), true, 'B recovery follow-up is waking: ' + json(bCalls[0]))
  const bRecords = seen.laneRecords.filter((record) => record.delivery?.taskId === B && record.wake === true)
  assert.ok(bRecords.length >= 1, 'B recovery record targets its original Session: ' + json(seen.laneRecords))
  assert.equal(bRecords[0].target?.sessionId, ownB, 'B recovery targets its original task Session')
  const mainEvents = wakeEvents(seen.main)
  assert.equal(mainEvents.filter((event) => event.key === completionKey(reviewA)).length, 1, 'A completion fact reaches main once: ' + json(mainEvents))
  assert.ok(!mainEvents.some((event) => String(event.summary).includes(B)), 'main receives no B wake fact: ' + json(mainEvents))
  assert.ok(!seen.notices.some((notice) => String(notice.text).includes(B)), 'main receives no B notice: ' + json(seen.notices))
  assert.deepEqual(seen.laneCalls.filter((call) => call.taskId === A), [], 'A old generation gets zero turns')
})

// ================================================================= L09 boundary: Project deletion claim
test('L09 boundary project deletion: a deleted Project claimed task close is left untouched by recoverClose and completed by deletion recovery', async (t) => {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const created = await w1.project({ action: 'create', name: 'L09 project', goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
  assert.equal(created?.ok, true, 'precondition: project created: ' + json(created))
  const projectId = created.project.id
  const id = await w1.add(L09.title('project-task'), {}, projectId)
  const own = await w1.bindTask(id, L09.taskSession('project-task'))
  await w1.attach(id, L09.worker('project-task'))
  w1.seedCards(id, [L09.card('project-task')])
  await w1.tick()
  await w1.settle()
  const preview = await w1.deleteProject({ id: projectId })
  assert.equal(preview?.ok, true, 'precondition: deletion preview: ' + json(preview))
  const token = preview.preview?.confirm_token
  assert.equal(typeof token, 'string', 'precondition: confirm token')
  w1.core.options.archiveTask.mode = CORE_MODE.hold
  const pending = w1.deleteProject({ id: projectId, confirm_token: token })
  pending.catch(() => {})
  await w1.waitForCall('archiveTask', id)
  const snapshot = clone(w1.doc())
  assert.ok(snapshot.deletion, 'precondition: deletion claim exists: ' + json(snapshot.deletion))
  assert.equal(snapshot.deletion.token, token)
  assert.ok(snapshot.closing && snapshot.closing.taskId === id, 'precondition: claimed task has an interrupted close journal')
  assert.equal(snapshot.tasks.find((item) => item.id === id).status, STATUS.dropped, 'precondition: claimed task already dropped')
  assert.equal(state.archived.has(own), false, 'precondition: archive unapplied')
  w1.dispose()

  const w = await openL09(t, { doc: snapshot, state, options: { archiveTask: { mode: CORE_MODE.ok } } })
  await w.recoverClose()
  await settleWorld(w)
  const held = w.doc()
  assert.ok(held.deletion, 'deletion claim preserved by recoverClose: ' + json(held.deletion))
  assert.ok(held.closing && held.closing.taskId === id, 'claimed close left to deletion recovery: ' + json(held.closing))
  assert.equal(w.core.calls.archiveTask.length, 0, 'recoverClose archives no claimed task')
  assert.equal(state.archived.has(own), false, 'claimed task Session not archived by recoverClose')
  assert.equal(w.task(id).status, STATUS.dropped)
  assert.deepEqual(wakeEvents(w.mainCalls).filter((event) => event.wake === true), [], 'recoverClose wakes nobody for a claimed close: ' + json(w.mainCalls))

  await w.recoverDeletion()
  await settleWorld(w)
  const done = w.doc()
  assert.equal(done.deletion ?? null, null, 'deletion recovery finalized the claim: ' + json(done.deletion))
  assert.equal(done.closing ?? null, null, 'closing cleared after deletion recovery archived and recorded: ' + json(done.closing))
  assert.equal(done.projects.some((project) => project.id === projectId), false, 'project removed')
  assert.deepEqual(done.tasks.find((item) => item.id === id)?.project_id, 'p_default', 'dropped task kept in Default Project')
  assert.ok(done.deletions.some((receipt) => receipt.token === token), 'deletion receipt kept')
  assert.equal(state.archived.has(own), true, 'deletion recovery archived the original task Session')
})

// ================================================================= L09 boundary: step close
test('L09 boundary step close: ending a procedure step closes only that step sessions and never archives the task Session or opens a whole-task close', async (t) => {
  const w = await openL09(t)
  const procedure = { name: 'L09 procedure', stages: [{ steps: [{ name: 'A' }] }, { steps: [{ name: 'B' }] }] }
  const id = await w.add(L09.title('step-close'), { procedure })
  const own = await w.bindTask(id, L09.taskSession('step-close'))
  const stepId = w.task(id).procedure.stages[0].steps[0].id
  const workerSession = L09.worker('step-close')
  await w.attach(id, workerSession, { stepId })
  await w.tick()
  await w.settle()
  const out = await w.step({ taskId: id, stepId, action: 'done' })
  assert.equal(out?.ok, true, 'precondition: step close succeeds: ' + json(out))
  await w.tick()
  await w.settle()
  const after = w.task(id)
  assert.equal(after.status, STATUS.inProgress, 'task remains in progress after step close: ' + after.status)
  assert.equal(after.taskSessionId, own, 'task Session binding unchanged')
  assert.deepEqual(w.core.calls.archive, [], 'step close never calls taskSessions.archive')
  assert.deepEqual(w.core.calls.archiveTask, [], 'step close never calls taskSessions.archiveTask')
  assert.equal(w.state.archived.has(own), false, 'step close never archives the task Session')
  assert.equal(w.core.calls.withdrawTask.length, 0, 'step close withdraws no task cards')
  assert.equal(w.doc().closing ?? null, null, 'step close leaves no whole-task closing journal: ' + json(w.doc().closing))
  assert.equal(w.standing(id).open, true, 'task card remains open')
  assert.equal(w.standing(id).closing, false)
  const workerBindings = w.doc().bindings.filter((binding) => binding.taskId === id && binding.sessionId === workerSession)
  assert.ok(workerBindings.length >= 1 && workerBindings.every((binding) => typeof binding.endedAt === 'number'), 'precondition: the step worker binding was closed')
})
// ================================================================= L09 review fix: displaced unfinished journal
test('L09 review fix displaced journal: an unconfirmed recovery journal survives a later unrelated close, and a later working recovery completes it exactly once without duplicating the other task close', async (t) => {
  const crashed = await approvalCrash(t, 'displaced-a')
  const { id: A, own: ownA, reviewId: reviewA, state, snapshot } = crashed
  const titleA = snapshot.tasks.find((item) => item.id === A).title
  const wFail = await openL09(t, { doc: snapshot, state, options: { archive: { mode: CORE_MODE.unverified } } })
  await wFail.recoverClose()
  await settleWorld(wFail)
  assert.ok(wFail.doc().closing && wFail.doc().closing.taskId === A, 'precondition: A recovery left an unconfirmed journal: ' + json(wFail.doc().closing))
  assert.equal(state.archived.has(ownA), false, 'precondition: A archive still unconfirmed')

  // An unrelated task B closes normally (main tool drop) while A's unconfirmed journal is in the closing slot.
  const B = await wFail.add(L09.title('displaced-b'))
  const ownB = await wFail.bindTask(B, L09.taskSession('displaced-b'))
  await wFail.attach(B, L09.worker('displaced-b'))
  await wFail.tick()
  await wFail.settle()
  const markB = wFail.mark()
  const dropped = await wFail.update({ id: B, status: STATUS.dropped })
  assert.equal(dropped?.ok, true, 'precondition: unrelated close B succeeds: ' + json(dropped))
  await settleWorld(wFail)
  const mid = wFail.doc()
  const duringB = wFail.since(markB)
  assert.equal(wFail.task(B).status, STATUS.dropped, 'B is closed')
  assert.equal(state.archived.has(ownB), true, 'B archived its original Session')
  assert.equal(mid.closing ?? null, null, 'B close leaves the closing slot free')
  const displaced = (mid.closings ?? []).filter((journal) => journal.taskId === A)
  assert.equal(displaced.length, 1, 'A unconfirmed journal is kept displaced, never overwritten: ' + json({ closing: mid.closing, closings: mid.closings }))
  assert.equal(displaced[0].taskSessionId, ownA, 'displaced journal keeps A original taskSessionId')
  assert.equal(displaced[0].archive?.sessionId, ownA, 'displaced journal keeps A archive identity')
  assert.notEqual(displaced[0].archive?.outcome, 'archived', 'displaced A journal does not claim archive confirmed')
  assert.equal(wFail.task(A).status, STATUS.done, 'A stays done while its journal waits')
  assert.deepEqual(wakeEvents(duringB.main), [], 'normal B discard sends main no fact: ' + json(duringB.main))
  assert.deepEqual(duringB.notices, [], 'normal B discard sends main no notice')
  const saved = clone(mid)
  wFail.dispose()

  const wOk = await openL09(t, { doc: saved, state, options: { archive: { mode: CORE_MODE.ok } } })
  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(state.archived.has(ownA), true, 'later restart archives A original Session')
  assert.equal(wOk.core.calls.archive.length, 1, 'A archived exactly once on later recovery: ' + json(wOk.core.calls.archive))
  assert.deepEqual({ taskId: wOk.core.calls.archive[0].taskId, sessionId: wOk.core.calls.archive[0].sessionId }, { taskId: A, sessionId: ownA }, 'A archive names its original identity')
  assert.equal(wOk.core.calls.archiveTask.length, 0, 'later recovery does not repeat B archiveTask')
  const fin = wOk.doc()
  assert.equal(fin.closing ?? null, null, 'A journal cleared after recovery')
  assert.equal((fin.closings ?? []).length, 0, 'displaced queue empty after A completes: ' + json(fin.closings))
  assert.equal(wOk.task(B).status, STATUS.dropped, 'B remains closed')
  assert.deepEqual(wOk.task(A), saved.tasks.find((item) => item.id === A), 'A task row unchanged by recovery')
  assert.deepEqual(wOk.task(B), saved.tasks.find((item) => item.id === B), 'B task row unchanged, no duplicate cleanup result')
  assertOneMainNotice(wOk, { key: completionKey(reviewA), id: A, title: titleA, phrase: 'Review approved', label: 'displaced A recovery' })
  assert.ok(!wOk.notices.some((notice) => String(notice.text).includes(B)), 'no B notification is produced/duplicated: ' + json(wOk.notices))
  assert.deepEqual(Object.values(fin.facts ?? {}).filter((fact) => (fact.taskIds ?? []).includes(B)), [], 'normal B close records no fact')
  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(wOk.core.calls.archive.length, 1, 'repeat recovery archives A nothing again')
  assert.equal(wakeEvents(wOk.mainCalls).length, 1, 'repeat recovery notifies A nothing again')
  assert.equal(wOk.notices.length, 1)
  const again = await openL09(t, { doc: clone(fin), state })
  await again.recoverClose()
  await settleWorld(again)
  assert.equal(again.core.calls.archive.length, 0, 'another restart archives nothing')
  assert.equal(again.core.calls.archiveTask.length, 0, 'another restart calls no archiveTask')
  assert.deepEqual(wakeEvents(again.mainCalls), [], 'another restart sends no duplicated fact')
  assert.deepEqual(again.notices, [], 'another restart delivers no duplicated notice')
})

// ================================================================= L09 review fix: input suspension restored/discarded
test('L09 review fix input suspension: a standing recovered close calls restoreInput(taskId, false) once and an overtaken recovered close calls restoreInput(taskId, true) once', async (t) => {
  const crashed = await approvalCrash(t, 'restore-standing')
  const wStand = await openL09(t, { doc: crashed.snapshot, state: crashed.state, options: { archive: { mode: CORE_MODE.ok } } })
  await wStand.recoverClose()
  await settleWorld(wStand)
  assert.deepEqual(wStand.core.calls.restoreInput.filter((call) => call.taskId === crashed.id), [{ taskId: crashed.id, overtaken: false }], 'standing recovery restoresInput(taskId, false) once: ' + json(wStand.core.calls.restoreInput))
  await wStand.recoverClose()
  await settleWorld(wStand)
  assert.equal(wStand.core.calls.restoreInput.filter((call) => call.taskId === crashed.id).length, 1, 'repeat standing recovery does not restore input again')

  // An owner Drop is overtaken when the card's version changes while its stop is in flight; force-quit with release held.
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const task = await ownedTask(w1, 'restore-overtaken')
  w1.core.options.bridge.holdOps = ['session_stop']
  const pending = w1.drop(task.id)
  pending.catch(() => {})
  await w1.waitForBridge('session_stop')
  const changed = await w1.update({ id: task.id, note: 'changed while the close stops the worker' })
  assert.equal(changed?.ok, true, 'precondition: concurrent note update accepted: ' + json(changed))
  assert.equal(w1.task(task.id).status, STATUS.inProgress, 'precondition: task still open before the detach commit')
  w1.core.options.bridge.holdOps = ['session_release']
  w1.releaseBridge()
  await w1.waitForBridge('session_release')
  const snapshot = clone(w1.doc())
  assert.ok(snapshot.closing, 'precondition: overtaken close journal exists while release is in flight: ' + json(snapshot.closing))
  assert.equal(snapshot.closing.overtaken, true, 'precondition: journal records the close as overtaken: ' + json(snapshot.closing))
  assert.equal(snapshot.tasks.find((item) => item.id === task.id).status, STATUS.inProgress, 'precondition: overtaken close left the task open')
  w1.dispose()

  const wOver = await openL09(t, { doc: snapshot, state })
  await wOver.recoverClose()
  await settleWorld(wOver)
  assert.deepEqual(wOver.core.calls.restoreInput.filter((call) => call.taskId === task.id), [{ taskId: task.id, overtaken: true }], 'overtaken recovery restoresInput(taskId, true) once: ' + json(wOver.core.calls.restoreInput))
  assert.equal(wOver.doc().closing ?? null, null, 'overtaken recovered journal cleared')
  assert.equal(wOver.task(task.id).status, STATUS.inProgress, 'overtaken task stays in progress')
  await wOver.recoverClose()
  await settleWorld(wOver)
  assert.equal(wOver.core.calls.restoreInput.filter((call) => call.taskId === task.id).length, 1, 'repeat overtaken recovery does not restore input again')
})

// ================================================================= L09 review fix: malformed early intent
test('L09 review fix malformed intent: an early closing marker with a missing, unknown or malformed intent stays unfinished with no stops, withdrawal, archive or notices', async (t) => {
  const crashed = await earlyDropCrash(t, 'malformed')
  const variants = [
    ['missing intent', (closing) => { delete closing.intent }],
    ['unknown intent kind', (closing) => { closing.intent = { kind: 'fbtest-unknown-intent', taskId: crashed.id } }],
    ['malformed owner-drop intent', (closing) => { closing.intent = { kind: 'owner-drop', taskId: crashed.id } }],
  ]
  for (const [label, mutate] of variants) {
    const snapshot = clone(crashed.snapshot)
    mutate(snapshot.closing)
    const state = createCoreState()
    const w = await openL09(t, { doc: snapshot, state, options: { archiveTask: { mode: CORE_MODE.ok }, withdrawTask: { mode: CORE_MODE.ok } } })
    const beforeClosing = clone(w.doc().closing)
    const beforeTask = clone(w.task(crashed.id))
    await w.recoverClose()
    await settleWorld(w)
    const after = w.doc()
    assert.ok(after.closing, label + ': malformed/unknown intent leaves the early marker unfinished: ' + json(after.closing))
    assert.deepEqual(after.closing, beforeClosing, label + ': unfinished marker is unchanged: ' + json(after.closing))
    assert.deepEqual(w.task(crashed.id), beforeTask, label + ': task row unchanged')
    assert.equal(after.bindings.filter((binding) => binding.taskId === crashed.id && binding.endedAt === null).length, 1, label + ': worker binding stays active')
    assert.deepEqual(w.core.calls.bridge, [], label + ': no session stop/release')
    assert.deepEqual(w.core.calls.withdrawTask, [], label + ': no card withdrawal')
    assert.deepEqual(w.core.calls.archive, [], label + ': no approval archive')
    assert.deepEqual(w.core.calls.archiveTask, [], label + ': no abandonment archiveTask')
    assert.deepEqual(w.core.calls.withdrawInput, [], label + ': no input withdrawal')
    assert.deepEqual(w.core.calls.stopActivity, [], label + ': no task activity stop')
    assert.deepEqual(w.core.calls.restoreInput, [], label + ': no input restore')
    assert.equal(state.archived.size, 0, label + ': nothing archived')
    assert.deepEqual(wakeEvents(w.mainCalls), [], label + ': no main fact/notice')
    assert.deepEqual(w.notices, [], label + ': no notice delivered')
    await w.recoverClose()
    await settleWorld(w)
    assert.deepEqual(w.core.calls.bridge, [], label + ': repeat recovery still stops nothing')
    assert.deepEqual(wakeEvents(w.mainCalls), [], label + ': repeat recovery still sends nothing')
  }
})

// ================================================================= L09 review fix: interrupted release context vs normal tool drop
test('L09 review fix release outcome: a tool-drop crash during release records one non-waking context fact under the original journal noticeId, while a crash after releases (before archive) records zero main facts/notices', async (t) => {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const task = await ownedTask(w1, 'release-crash')
  w1.core.options.bridge.holdOps = ['session_release']
  const pending = w1.update({ id: task.id, status: STATUS.dropped })
  pending.catch(() => {})
  await w1.waitForBridge('session_release')
  const snapshot = clone(w1.doc())
  assert.ok(snapshot.closing, 'precondition: effective close journal exists while release is in flight: ' + json(snapshot.closing))
  const noticeId = snapshot.closing.noticeId
  assert.equal(typeof noticeId, 'string', 'precondition: original journal noticeId stored')
  assert.equal(snapshot.closing.sessions.find((item) => item.sessionId === task.worker)?.outcome, 'unknown', 'precondition: release outcome is unknown in the journal: ' + json(snapshot.closing.sessions))
  assert.equal(state.archived.has(task.own), false, 'precondition: archive not applied')
  w1.dispose()

  const w = await openL09(t, { doc: snapshot, state, options: { archiveTask: { mode: CORE_MODE.ok } } })
  await w.recoverClose()
  await settleWorld(w)
  assert.equal(w.doc().closing ?? null, null, 'recovery clears the interrupted close journal')
  assert.equal(state.archived.has(task.own), true, 'recovery completes the archive')
  const events = wakeEvents(w.mainCalls)
  assert.equal(events.length, 1, 'exactly one main context fact: ' + json(events))
  assert.equal(events[0].key, noticeId, 'context fact keeps the original journal noticeId: ' + json(events[0]))
  assert.equal(events[0].wake, false, 'context fact is non-waking: ' + json(events[0]))
  assert.ok(String(events[0].summary).includes(task.id), 'context names the task: ' + events[0].summary)
  assert.ok(String(events[0].summary).includes(task.worker), 'context names the interrupted worker: ' + events[0].summary)
  assert.match(String(events[0].summary), /unknown|interrupted|detached|stopped|failed/i, 'context carries inspectable cleanup detail: ' + events[0].summary)
  assert.equal(w.notices.length, 1, 'main receives the context notice once: ' + json(w.notices))
  assert.equal(w.notices[0].wake, false, 'main is not woken by the context: ' + json(w.notices[0]))
  assert.deepEqual(w.notices[0].keys, [noticeId])
  await w.recoverClose()
  await settleWorld(w)
  assert.equal(wakeEvents(w.mainCalls).length, 1, 'repeat recovery does not duplicate the context fact')
  assert.equal(w.notices.length, 1)
  const later = await openL09(t, { doc: clone(w.doc()), state })
  await later.recoverClose()
  await settleWorld(later)
  assert.equal(wakeEvents(later.mainCalls).length, 0, 'later restart does not duplicate the context fact')
  assert.equal(later.notices.length, 0)

  // Normal tool-drop crash after both releases completed and before archive: no cleanup context is due.
  const normal = await toolDropCrash(t, 'release-done')
  const wN = await openL09(t, { doc: normal.snapshot, state: normal.state, options: { archiveTask: { mode: CORE_MODE.ok } } })
  await wN.recoverClose()
  await settleWorld(wN)
  assert.equal(wN.doc().closing ?? null, null, 'normal crash recovery clears its journal')
  assert.equal(normal.state.archived.has(normal.own), true, 'normal crash recovery completes the archive')
  assert.deepEqual(wakeEvents(wN.mainCalls), [], 'normal tool-drop crash recovery records zero main facts: ' + json(wN.mainCalls))
  assert.deepEqual(wN.notices, [], 'normal tool-drop crash recovery delivers zero notices')
})
// ================================================================= L09 review fix: step close displaces a whole-task journal
test('L09 review fix step-close displacement: a step close displaces an unfinished whole-task journal into closings instead of overwriting it; later recovery completes A once and preserves B step result', async (t) => {
  const crashed = await approvalCrash(t, 'step-displace-a')
  const { id: A, own: ownA, reviewId: reviewA, state, snapshot } = crashed
  const titleA = snapshot.tasks.find((item) => item.id === A).title
  const wFail = await openL09(t, { doc: snapshot, state, options: { archive: { mode: CORE_MODE.unverified } } })
  await wFail.recoverClose()
  await settleWorld(wFail)
  assert.ok(wFail.doc().closing && wFail.doc().closing.taskId === A, 'precondition: A unfinished journal remains: ' + json(wFail.doc().closing))

  const procedure = { name: 'L09 step displacement procedure', stages: [{ steps: [{ name: 'S1' }] }, { steps: [{ name: 'S2' }] }] }
  const B = await wFail.add(L09.title('step-displace-b'), { procedure })
  await wFail.bindTask(B, L09.taskSession('step-displace-b'))
  const stepId = wFail.task(B).procedure.stages[0].steps[0].id
  await wFail.attach(B, L09.worker('step-displace-b'), { stepId })
  await settleWorld(wFail)
  const markB = wFail.mark()
  const stepOut = await wFail.step({ taskId: B, stepId, action: 'done' })
  assert.equal(stepOut?.ok, true, 'precondition: unrelated step close B succeeds: ' + json(stepOut))
  await settleWorld(wFail)
  const duringB = wFail.since(markB)
  const mid = wFail.doc()
  assert.equal(mid.closing ?? null, null, 'step close clears its own closing slot: ' + json(mid.closing))
  const displaced = (mid.closings ?? []).filter((journal) => journal.taskId === A)
  assert.equal(displaced.length, 1, 'A whole-task journal is displaced by the step close, never overwritten: ' + json({ closing: mid.closing, closings: mid.closings }))
  assert.equal(displaced[0].taskSessionId, ownA, 'displaced A journal keeps its original taskSessionId')
  assert.equal(displaced[0].archive?.sessionId, ownA, 'displaced A journal keeps its archive identity')
  assert.notEqual(displaced[0].archive?.outcome, 'archived', 'displaced A journal does not claim archive confirmed')
  assert.equal(state.archived.has(ownA), false, 'A archive remains unconfirmed')
  const taskB = wFail.task(B)
  assert.equal(taskB.status, STATUS.inProgress, 'B task remains in progress after step close')
  const stepB = taskB.procedure.stages[0].steps.find((step) => step.id === stepId)
  assert.equal(stepB.status, STATUS.done, 'B step result is done: ' + json(stepB))
  const standA = wFail.standing(A)
  assert.deepEqual([standA.open, standA.closing], [false, true], 'A task remains closing/not open while its displaced journal waits: ' + json(standA))
  assert.equal(wFail.core.calls.archiveTask.length, 0, 'step close archives no task Session')
  assert.deepEqual(wakeEvents(duringB.main), [], 'step close B sends main no fact: ' + json(duringB.main))
  assert.deepEqual(duringB.notices, [], 'step close B sends main no notice')
  const saved = clone(mid)
  wFail.dispose()

  const wOk = await openL09(t, { doc: saved, state, options: { archive: { mode: CORE_MODE.ok } } })
  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(state.archived.has(ownA), true, 'later working recovery archives A original Session')
  assert.equal(wOk.core.calls.archive.length, 1, 'A archived exactly once on recovery: ' + json(wOk.core.calls.archive))
  assert.deepEqual({ taskId: wOk.core.calls.archive[0].taskId, sessionId: wOk.core.calls.archive[0].sessionId }, { taskId: A, sessionId: ownA }, 'A archive names its original identity')
  assert.equal(wOk.core.calls.archiveTask.length, 0, 'recovering A calls no archiveTask')
  const fin = wOk.doc()
  assert.equal(fin.closing ?? null, null, 'A journal cleared after recovery')
  assert.equal((fin.closings ?? []).length, 0, 'no displaced journals remain after A recovery: ' + json(fin.closings))
  assert.deepEqual(wOk.task(A), saved.tasks.find((item) => item.id === A), 'A task row unchanged by recovery')
  assert.deepEqual(wOk.task(B), saved.tasks.find((item) => item.id === B), 'B task/step result intact, no duplicate cleanup result')
  assertOneMainNotice(wOk, { key: completionKey(reviewA), id: A, title: titleA, phrase: 'Review approved', label: 'step-close displaced A recovery' })
  assert.ok(!wOk.notices.some((notice) => String(notice.text).includes(B)), 'main receives no B notice: ' + json(wOk.notices))
  assert.deepEqual(Object.values(fin.facts ?? {}).filter((fact) => (fact.taskIds ?? []).includes(B)), [], 'no B fact recorded')
  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(wOk.core.calls.archive.length, 1, 'repeat recovery archives nothing again')
  assert.equal(wakeEvents(wOk.mainCalls).length, 1, 'repeat recovery notifies nothing again')
  assert.equal(wOk.notices.length, 1)
  const again = await openL09(t, { doc: clone(fin), state })
  await again.recoverClose()
  await settleWorld(again)
  assert.equal(again.core.calls.archive.length, 0, 'another restart archives nothing')
  assert.equal(again.core.calls.archiveTask.length, 0, 'another restart calls no archiveTask')
  assert.deepEqual(wakeEvents(again.mainCalls), [], 'another restart sends no duplicate fact')
  assert.deepEqual(again.notices, [], 'another restart delivers no duplicate notice')
})

// ================================================================= L09 review fix: deletion early-crash recovery supersedes its own stale journal
test('L09 review fix deletion early marker: recoverClose leaves a claimed early closing marker to deletion recovery, which completes without stale closings; a later restart has nothing to recover and reopen works', async (t) => {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const created = await w1.project({ action: 'create', name: 'L09 deletion early project', goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
  assert.equal(created?.ok, true, 'precondition: project created: ' + json(created))
  const projectId = created.project.id
  const id = await w1.add(L09.title('deletion-early'), {}, projectId)
  const own = await w1.bindTask(id, L09.taskSession('deletion-early'))
  await w1.attach(id, L09.worker('deletion-early'))
  w1.seedCards(id, [L09.card('deletion-early')])
  await w1.tick()
  await w1.settle()
  const preview = await w1.deleteProject({ id: projectId })
  assert.equal(preview?.ok, true, 'precondition: deletion preview: ' + json(preview))
  const token = preview.preview?.confirm_token
  assert.equal(typeof token, 'string', 'precondition: confirm token')
  w1.core.options.withdrawTask.mode = CORE_MODE.holdAfterWithdraw
  const pending = w1.deleteProject({ id: projectId, confirm_token: token })
  pending.catch(() => {})
  await w1.waitForCall('withdrawTask', id)
  const snapshot = clone(w1.doc())
  assert.ok(snapshot.deletion, 'precondition: deletion claim exists: ' + json(snapshot.deletion))
  assert.equal(snapshot.deletion.token, token)
  assert.ok(snapshot.closing, 'precondition: early closing marker exists: ' + json(snapshot.closing))
  assert.equal(snapshot.closing.taskId, id)
  assert.equal(snapshot.closing.phase, 'closing', 'precondition: early marker phase closing')
  assert.equal(snapshot.closing.intent ?? undefined, undefined, 'precondition: deletion early marker has no recoverable intent')
  assert.equal(snapshot.tasks.find((item) => item.id === id).status, STATUS.inProgress, 'precondition: crash before deletion detach commit')
  assert.equal(state.archived.has(own), false, 'precondition: archive not applied')
  assert.ok(w1.cardsOf(id).every((card) => card.status !== 'open'), 'precondition: cards withdrawn before crash')
  w1.dispose()

  const w = await openL09(t, { doc: snapshot, state, options: { archiveTask: { mode: CORE_MODE.ok }, withdrawTask: { mode: CORE_MODE.ok } } })
  await w.recoverClose()
  await settleWorld(w)
  const held = w.doc()
  assert.ok(held.deletion, 'deletion claim preserved by recoverClose: ' + json(held.deletion))
  assert.ok(held.closing && held.closing.taskId === id, 'claimed early marker left to deletion recovery: ' + json(held.closing))
  assert.equal(held.closing.phase, 'closing')
  assert.equal(held.closing.intent ?? undefined, undefined, 'claimed marker remains without intent')
  assert.deepEqual(w.core.calls.bridge, [], 'recoverClose stops nothing for a claimed task')
  assert.deepEqual(w.core.calls.withdrawTask, [], 'recoverClose withdraws no cards for a claimed task')
  assert.deepEqual(w.core.calls.archiveTask, [], 'recoverClose archives no claimed task')
  assert.deepEqual(w.core.calls.archive, [], 'recoverClose calls no approval archive')
  assert.equal(state.archived.has(own), false, 'claimed task Session not archived by recoverClose')
  assert.deepEqual(wakeEvents(w.mainCalls), [], 'recoverClose sends no main fact for a claimed marker')
  assert.deepEqual(w.notices, [], 'recoverClose delivers no notice for a claimed marker')

  await w.recoverDeletion()
  await settleWorld(w)
  const done = w.doc()
  assert.equal(done.deletion ?? null, null, 'deletion claim finalized: ' + json(done.deletion))
  assert.equal(done.closing ?? null, null, 'closing cleared after deletion recovery: ' + json(done.closing))
  assert.equal((done.closings ?? []).length, 0, 'same-task stale journal superseded, no stale closings left: ' + json(done.closings))
  assert.equal(state.archived.has(own), true, 'deletion recovery archived the original task Session')
  assert.equal(done.projects.some((project) => project.id === projectId), false, 'project removed')
  const task = done.tasks.find((item) => item.id === id)
  assert.equal(task?.status, STATUS.dropped, 'task dropped after deletion recovery')
  assert.equal(task?.project_id, 'p_default', 'dropped task kept in Default Project')
  assert.ok(done.deletions.some((receipt) => receipt.token === token), 'deletion receipt kept')
  const saved = clone(done)

  const wNext = await openL09(t, { doc: saved, state, options: { reopen: { mode: 'ok' } } })
  const markNext = wNext.mark()
  await wNext.recoverClose()
  await settleWorld(wNext)
  const nextSeen = wNext.since(markNext)
  assert.equal(wNext.doc().closing ?? null, null, 'subsequent restart recoverClose finds no closing')
  assert.equal((wNext.doc().closings ?? []).length, 0, 'subsequent restart recoverClose finds no stale closings')
  assert.deepEqual(wNext.core.calls.archive, [], 'subsequent restart archives nothing')
  assert.deepEqual(wNext.core.calls.archiveTask, [], 'subsequent restart calls no archiveTask')
  assert.deepEqual(wNext.core.calls.bridge, [], 'subsequent restart controls no session')
  assert.deepEqual(wNext.core.calls.withdrawTask, [], 'subsequent restart withdraws no cards')
  assert.deepEqual(wakeEvents(nextSeen.main).filter((event) => event.wake === true), [], 'subsequent restart sends no waking fact')
  assert.deepEqual(nextSeen.notices.filter((notice) => notice.wake === true), [], 'subsequent restart delivers no waking notice')
  assert.deepEqual(wNext.task(id), saved.tasks.find((item) => item.id === id), 'task stays dropped/unchanged after recovery')
  const reopened = await answer(() => wNext.service.reopen({ taskId: id, expectedVersion: wNext.task(id).version, instruction: 'reopen after deletion recovery' }))
  assert.equal(reopened?.ok, true, 'reopen after deletion recovery succeeds: ' + json(reopened))
  const reopenedTask = wNext.task(id)
  assert.equal(reopenedTask.status, STATUS.inProgress, 'reopened task is in progress')
  assert.equal(reopenedTask.generation ?? 1, 2, 'reopen advances the task generation')
  assert.equal(wNext.doc().closing ?? null, null, 'reopen leaves no closing journal')
  assert.equal((wNext.doc().closings ?? []).length, 0, 'reopen leaves no stale closings')
})
// ================================================================= L09 review fix: same-task re-close keeps an unrelated approval journal
test('L09 review fix same-task re-close: a Project deletion re-closing A displaces its unrelated approval journal, and later recovery still archives once and settles/publishes the original approval completion fact once', async (t) => {
  const state = createCoreState()
  const w1 = await openL09(t, { state })
  const created = await w1.project({ action: 'create', name: 'L09 reclose approval project', goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
  assert.equal(created?.ok, true, 'precondition: project created: ' + json(created))
  const projectId = created.project.id
  const id = await w1.add(L09.title('reclose-approval'), {}, projectId)
  const own = await w1.bindTask(id, L09.taskSession('reclose-approval'))
  await w1.attach(id, L09.worker('reclose-approval'))
  const reviewId = await w1.fileReview(id, L09.review('reclose-approval'))
  const title = w1.task(id).title
  await w1.tick()
  await w1.settle()
  w1.core.options.archive.mode = CORE_MODE.hold
  const pending = w1.approve(id, reviewId)
  pending.catch(() => {})
  await w1.waitForCall('archive', id)
  const snapshot = clone(w1.doc())
  assert.ok(snapshot.closing, 'precondition: approval close journal exists while archive is in flight: ' + json(snapshot.closing))
  assert.equal(state.archived.has(own), false, 'precondition: archive not applied')
  w1.dispose()
  const key = completionKey(reviewId)

  // Unverified archive recovery leaves the approval journal and its pending completion fact.
  const wFail = await openL09(t, { doc: snapshot, state, options: { archive: { mode: CORE_MODE.unverified } } })
  await wFail.recoverClose()
  await settleWorld(wFail)
  assert.ok(wFail.doc().closing && wFail.doc().closing.taskId === id, 'precondition: unconfirmed approval journal remains: ' + json(wFail.doc().closing))
  assert.equal(wFail.doc().closing.archive?.sessionId, own, 'precondition: journal names the original taskSessionId')
  assert.equal(wFail.doc().closing.source, 'owner-approve', 'precondition: journal is the owner approval')
  assert.equal(wFail.doc().facts?.[key]?.completionPending, true, 'precondition: approval completion fact still pending: ' + json(wFail.doc().facts))
  assert.equal(state.archived.has(own), false, 'precondition: archive still unconfirmed')

  // The owner deletes A's Project: deletion re-closes the same task A as dropped, but an unrelated earlier approval journal must be displaced, not superseded.
  const preview = await wFail.deleteProject({ id: projectId })
  assert.equal(preview?.ok, true, 'precondition: deletion preview: ' + json(preview))
  const token = preview.preview?.confirm_token
  assert.equal(typeof token, 'string', 'precondition: confirm token')
  const deleted = await wFail.deleteProject({ id: projectId, confirm_token: token })
  assert.equal(deleted?.ok, true, 'precondition: owner Project deletion succeeds: ' + json(deleted))
  await settleWorld(wFail)
  const closed = wFail.doc()
  assert.equal(closed.deletion ?? null, null, 'deletion finalized: ' + json(closed.deletion))
  assert.equal(wFail.task(id).status, STATUS.dropped, 'deleted project task is dropped')
  assert.equal(closed.closing ?? null, null, 'deletion close clears its own closing slot: ' + json(closed.closing))
  const displaced = (closed.closings ?? []).filter((journal) => journal.taskId === id && journal.source === 'owner-approve')
  assert.equal(displaced.length, 1, 'unrelated approval journal is displaced into closings, not dropped by the same-task deletion re-close: ' + json(closed.closings))
  assert.equal(displaced[0].taskSessionId, own, 'displaced approval journal keeps original taskSessionId')
  assert.equal(displaced[0].intent?.reviewId, reviewId, 'displaced approval journal keeps its original review identity')
  assert.equal(displaced[0].archive?.sessionId, own, 'displaced approval journal keeps its archive identity')
  assert.notEqual(displaced[0].archive?.outcome, 'archived', 'displaced approval journal does not claim archive confirmed')
  assert.equal(closed.projects.some((project) => project.id === projectId), false, 'project removed')
  assert.equal(closed.tasks.find((item) => item.id === id)?.project_id, 'p_default', 'task moved to Default Project')
  assert.ok(closed.deletions.some((receipt) => receipt.token === token), 'deletion receipt kept')
  assert.equal(closed.facts?.[key]?.completionPending, true, 'completion fact stays pending while its approval journal waits: ' + json(closed.facts))
  const saved = clone(closed)
  wFail.dispose()

  // Later working recovery completes the displaced approval archive and settles/publishes its one completion fact.
  const wOk = await openL09(t, { doc: saved, state, options: { archive: { mode: CORE_MODE.ok } } })
  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(wOk.core.calls.archive.length, 1, 'approval archive is called exactly once on later recovery: ' + json(wOk.core.calls.archive))
  assert.deepEqual({ taskId: wOk.core.calls.archive[0].taskId, sessionId: wOk.core.calls.archive[0].sessionId }, { taskId: id, sessionId: own }, 'approval archive names the original task and Session')
  assert.equal(wOk.core.calls.archiveTask.length, 0, 'later recovery does not repeat the deletion archiveTask')
  const fin = wOk.doc()
  assert.equal(fin.closing ?? null, null, 'approval journal cleared after archive and record: ' + json(fin.closing))
  assert.equal((fin.closings ?? []).length, 0, 'no displaced journals remain after approval recovery: ' + json(fin.closings))
  // The publisher delivers and removes a settled completion fact normally; observe settlement/publication through
  // the main event under the original key, and check no pending fact for that key survives in the stored board.
  const completionEvents = wakeEvents(wOk.mainCalls).filter((event) => event.key === key)
  assert.equal(completionEvents.length, 1, 'approval completion fact is published exactly once under the original key: ' + json(wOk.mainCalls))
  assert.equal(completionEvents[0].wake, true, 'published completion fact is waking: ' + json(completionEvents[0]))
  assert.ok(String(completionEvents[0].summary).includes(id) && String(completionEvents[0].summary).includes('Review approved'), 'published completion fact names the task and approval: ' + completionEvents[0].summary)
  const completionFacts = Object.values(fin.facts ?? {}).filter((item) => item.noticeId === key || (item.closed === true && (item.taskIds ?? []).includes(id)))
  assert.ok(completionFacts.length <= 1, 'at most one completion fact under the original key: ' + json(completionFacts))
  for (const item of completionFacts) {
    assert.equal(item.noticeId, key, 'remaining completion fact keeps the original key: ' + json(item))
    assert.notEqual(item.completionPending, true, 'remaining completion fact is settled: ' + json(item))
    assert.equal(item.wake, true, 'settled completion fact is waking: ' + json(item))
    assert.ok((item.taskIds ?? []).includes(id), 'completion fact names the approved task: ' + json(item))
  }
  assert.equal(Object.values(fin.facts ?? {}).filter((item) => item.noticeId === key && item.completionPending === true).length, 0, 'no pending completion fact remains for the original key: ' + json(fin.facts))
  assert.ok(wOk.notices.filter((notice) => (notice.keys ?? []).includes(key)).length <= 1, 'at most one completion notice under the original key: ' + json(wOk.notices))
  // Deletion and task state remain intact after the approval recovery.
  assert.equal(fin.deletion ?? null, null, 'deletion stays finalized')
  assert.equal(fin.projects.some((project) => project.id === projectId), false, 'project stays removed')
  assert.ok(fin.deletions.some((receipt) => receipt.token === token), 'deletion receipt stays kept')
  assert.equal(wOk.task(id).status, STATUS.dropped, 'task stays dropped')
  assert.equal(wOk.task(id).project_id, 'p_default', 'task stays in Default Project')
  assert.deepEqual(wOk.task(id), saved.tasks.find((item) => item.id === id), 'task row unchanged by approval recovery')
  const saved2 = clone(fin)

  await wOk.recoverClose()
  await settleWorld(wOk)
  assert.equal(wOk.core.calls.archive.length, 1, 'repeat recovery does not archive again')
  assert.equal(wakeEvents(wOk.mainCalls).filter((event) => event.key === key).length, 1, 'repeat recovery does not publish the completion fact again')
  const again = await openL09(t, { doc: saved2, state, options: { archive: { mode: CORE_MODE.ok } } })
  await again.recoverClose()
  await settleWorld(again)
  assert.equal(again.core.calls.archive.length, 0, 'later restart archives nothing')
  assert.equal(again.core.calls.archiveTask.length, 0, 'later restart calls no archiveTask')
  assert.deepEqual(wakeEvents(again.mainCalls).filter((event) => event.key === key), [], 'later restart publishes no duplicate completion fact')
  assert.equal(again.doc().closing ?? null, null, 'later restart finds no closing')
  assert.equal((again.doc().closings ?? []).length, 0, 'later restart finds no stale closings')
  assert.deepEqual(again.task(id), saved2.tasks.find((item) => item.id === id), 'later restart leaves the dropped task unchanged')
})
