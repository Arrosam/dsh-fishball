// Task Board v4 wakes (README §5.1, "Decisions taken in the build"; LEAD): new in_progress work wakes until a session
// runs; a pending hook is quiet and a resolved one wakes; a fired watching task wakes with its content until it is
// re-armed or dropped; Reopen and Send back wake at once with the owner's instruction and repeat while the unit awaits
// Fishball; an unstaffed step "Needs a session". Unit rows: the service and scheduler over an in-memory board, each
// stop a settled Fishball turn after the wake gap. Updated, A04 (2026-12-19): a fired watching task bound to its own
// task Session gets the fire notice on its own lane only (never main), and main's stops never wake for it.
import assert from 'node:assert/strict'
import test from 'node:test'
import { BLOCK, HOOK_DEF, PROCEDURE, REVIEW, SESSION_STATE, START, STATUS, WAKE, TEST_INTERVAL_MS, WATCH_STATE, answer, json, refused, stepNamed, v4World } from './v4-support.mjs'

/** The entries of task id in the wakes from mark; asserts there are count of those wakes. */
function entriesOf(w, id, mark, count) {
  const texts = w.wakesOf(id, mark)
  assert.equal(texts.length, count, count + ' wake(s) naming ' + id + ': ' + json(texts))
  return texts.map((text) => WAKE.entryOf(text, id).join('\n'))
}
/**
 * (updated, FIX-WAKELOOP) A turn that handled task id (its note edited): a manager-lane wake answered by a turn that
 * changes nothing about the task is an ineffective answer and backs off (docs/design/wake-loop-guard), so a wake that
 * repeats at every stop is one whose task the manager touches in between.
 */
let handledCount = 0
const handled = (w, id) => w.ok({ id, note: 'fbtest handled ' + ++handledCount })
/** Each of two later stops wakes id again (persistent, (updated, FIX-WAKELOOP) each after a handled turn), or none does. */
async function stopsWake(w, id, wakes, label) {
  for (let i = 0; i < 2; i += 1) {
    if (wakes) await handled(w, id)
    const mark = w.notices.length
    await w.stop()
    assert.equal(w.wakesOf(id, mark).length, wakes ? 1 : 0, label + ', stop ' + (i + 1) + ': ' + json(w.wakesOf(id, mark)))
  }
}

test('TB4-WK-ST-01: a new in_progress task wakes after every stop until a session runs; running, waiting (now blocked) and unknown sessions keep it quiet; an idle one (attended) wakes again', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wk new')
  await handled(w, id) // (updated, FIX-WAKELOOP) the turn handled it; see handled()
  const mark = w.notices.length
  await w.stop()
  const [entry] = entriesOf(w, id, mark, 1)
  assert.ok(entry.startsWith(WAKE.head(id, 'fbtest wk new', STATUS.inProgress)), entry)
  await stopsWake(w, id, true, 'unattended')
  const session = await w.attach(id, { state: SESSION_STATE.running })
  await stopsWake(w, id, false, 'running')
  for (const state of [SESSION_STATE.waiting, SESSION_STATE.unknown]) {
    w.states[session] = state
    await w.tick()
    await stopsWake(w, id, false, state)
  }
  w.states[session] = SESSION_STATE.idle
  await w.tick()
  assert.equal(w.task(id).status, STATUS.inProgress, 'the wait ended')
  await stopsWake(w, id, true, 'idle')
})

test('TB4-WK-ST-02: a blocked task with a pending hook is quiet; its time hook resolving unlocks it in place and it wakes ("blocked"); a re-block with a new pending hook makes it quiet again', async (t) => {
  const w = await v4World(t)
  const due = new Date(START + 3 * TEST_INTERVAL_MS).toISOString()
  const id = await w.addOne('fbtest wk blocked', { status: STATUS.blocked, block: BLOCK.time(due) })
  await stopsWake(w, id, false, 'pending hook')
  const mark = w.notices.length
  await w.stop()
  assert.deepEqual([w.task(id).status, w.task(id).block.unlockedAt !== undefined], [STATUS.blocked, true], json(w.task(id)))
  const [entry] = entriesOf(w, id, mark, 1)
  assert.ok(entry.startsWith(WAKE.head(id, 'fbtest wk blocked', STATUS.blocked)), entry)
  await stopsWake(w, id, true, 'unlocked')
  await w.ok({ id, status: STATUS.blocked, block: BLOCK.time() })
  await stopsWake(w, id, false, 're-blocked')
})

test('TB4-WK-ST-03: README §9: M0 in_progress and M1–M7 blocked on {item: i-1}: only M0 wakes', async (t) => {
  const w = await v4World(t)
  const out = await w.add(Array.from({ length: 8 }, (_, i) => (i === 0 ? { title: 'fbtest M0', status: STATUS.inProgress } : { title: 'fbtest M' + i, status: STATUS.blocked, block: BLOCK.item(i - 1) })))
  assert.equal(out.ok, true, json(out))
  const mark = w.notices.length
  const ids = out.created.map((c) => c.id)
  // (updated, FIX-WAKELOOP) each stop follows a turn that handled M0 (see handled()); M1–M7 are left alone.
  await handled(w, ids[0])
  await w.stop()
  await handled(w, ids[0])
  await w.stop()
  assert.deepEqual(ids.map((id) => w.wakesOf(id, mark).length), [2, 0, 0, 0, 0, 0, 0, 0])
})

test('TB4-WK-ST-04 (updated, A04): an armed watching task bound to its own task Session is quiet; when it fires, main is not woken and the card\'s own task lane gets the fire notice (the watch, how it fired, the task, its reaction note); later main stops add no generic follow-up wake; a re-arm makes the old notice stale and quiet until it fires again on the same lane; a drop ends it', async (t) => {
  const w = await v4World(t)
  const hook = HOOK_DEF.timer('Unread notice from dispatch', 3 * TEST_INTERVAL_MS)
  const id = await w.watching('Release notice', hook, { note: 'Then follow up with the release notes.' })
  const SESSION = await w.bindTask(id)
  const armId = w.task(id).watch.id
  await stopsWake(w, id, false, 'armed')
  assert.deepEqual(w.laneOf(id), [], 'armed: no fire notice yet')
  const mark = w.notices.length
  await w.stop()
  const task = w.task(id)
  assert.deepEqual([task.status, task.watch.state, task.watch.evidence, typeof task.watch.firedAt], [STATUS.watching, WATCH_STATE.fired, 'the timer reached its deadline', 'number'], json(task.watch))
  assert.equal(task.watch.id, armId, 'the same arm fired')
  assert.equal(w.notices.length, mark, 'the fire does not wake main')
  const lane = w.laneOf(id)
  assert.equal(lane.length, 1, 'one fire notice on the card\'s own task lane: ' + json(lane))
  const [notice] = lane
  assert.deepEqual([notice.wake, notice.target.sessionId, notice.delivery.taskId, w.isCurrent(notice), w.isObsolete(notice)], [true, SESSION, id, true, false], 'directed to the card\'s task Session: ' + json(notice))
  assert.equal(w.present(notice), WAKE.fireNotice({ hookTitle: hook.title, hookKind: hook.kind, evidence: 'the timer reached its deadline', id, title: 'Release notice', note: 'Then follow up with the release notes.' }), 'the fire notice: what it watched, how it fired, the task, the reaction note')
  // Main\'s later stops add no generic follow-up wake beside the fire notice, and the notice stays current while fired.
  for (let i = 0; i < 2; i += 1) {
    await w.stop()
    assert.equal(w.notices.length, mark, 'main\'s stop adds no wake for the bound fired watch')
    assert.equal(w.laneOf(id).length, 1, 'no extra lane record beside the fire notice')
    assert.equal(w.isCurrent(notice), true, 'still the one current fire notice')
  }
  // Updated, A02: only the card\'s own task Session may arm it; the re-arm, a precondition here, is seeded.
  await w.seedArm(id, { hookId: task.watch.hookId })
  assert.equal(w.task(id).watch.state, WATCH_STATE.armed)
  assert.deepEqual([w.isCurrent(notice), w.isObsolete(notice)], [false, true], 'the old fire notice is stale after the re-arm')
  await stopsWake(w, id, false, 're-armed (due after three gaps)')
  await w.stop()
  assert.equal(w.task(id).watch.state, WATCH_STATE.fired, 'it fires again')
  const second = w.laneOf(id)
  assert.equal(second.length, 2, 'the second fire adds one notice on the same task lane: ' + json(second))
  assert.deepEqual([second[1].wake, second[1].target.sessionId, second[1].delivery.taskId, second[1].key !== notice.key, w.isCurrent(second[1]), w.isCurrent(notice), w.isObsolete(notice)], [true, SESSION, id, true, true, false, true], 'the new notice is current, the old one stale')
  assert.equal(w.notices.length, mark, 'the second fire does not wake main either')
  await stopsWake(w, id, false, 'fired again')
  await w.ok({ id, status: STATUS.dropped })
  await stopsWake(w, id, false, 'dropped')
  assert.equal(w.laneOf(id).length, 2, 'a dropped watching task fires no new notice')
  assert.deepEqual([w.isCurrent(second[1]), w.isObsolete(second[1])], [false, true], 'the dropped watch\'s notice is stale')
})

test('TB4-WK-ST-05 (updated, A04): a fired watching task without a note gets on its own task lane "React as its title says." with the evidence; main\'s wake at the same stop carries only the unattended work task (with its own outside-event option and no "watching" status), not the watching task; a running session on the watching task keeps it watching and quiet; idle again, main is still not woken for it and the task lane still holds exactly one current record, the fire notice (no derived generic follow-up)', async (t) => {
  const w = await v4World(t)
  const hook = HOOK_DEF.timer('fbtest bare hook', 60_000)
  const id = await w.watching('fbtest bare', hook)
  const SESSION = await w.bindTask(id)
  const work = await w.addOne('fbtest wk work')
  const session = await w.attach(id)
  await w.stop()
  await handled(w, work) // (updated, FIX-WAKELOOP) main handled the work task in its turn; see handled()
  let mark = w.notices.length
  await w.stop()
  assert.equal(w.task(id).watch.state, WATCH_STATE.fired, 'precondition: the timer fired')
  const lane = w.laneOf(id)
  assert.equal(lane.length, 1, 'one fire notice on the card\'s lane: ' + json(lane))
  assert.deepEqual([lane[0].target.sessionId, lane[0].delivery.taskId, w.isCurrent(lane[0])], [SESSION, id, true])
  const fireText = w.present(lane[0])
  assert.ok(fireText.includes('the timer reached its deadline') && fireText.includes('React as its title says.'), 'the no-note fire notice: ' + fireText)
  // Only the unattended work task wakes main now (one task, so its own notice, not the watching task\'s entry).
  const [text] = w.wakesOf(work, mark)
  assert.ok(text && text.startsWith(WAKE.heading(1) + '\n'), 'one heading for the work task alone: ' + text)
  assert.equal(WAKE.entryOf(text, id).length, 0, 'no watching-task entry in main\'s wake: ' + text)
  const [workEntry] = entriesOf(w, work, mark, 1)
  assert.ok(workEntry.includes(WAKE.mustWait), workEntry)
  // Updated, A01: the outside-event option itself names a new watching card\'s "kind and status" (taskboard_add); apart
  // from it, nothing offers to move this work task to status "watching".
  assert.ok(!workEntry.replace(WAKE.mustWait, '').includes('status "watching"'), 'no watching option on a work task: ' + workEntry)
  w.states[session] = SESSION_STATE.running
  await w.tick()
  assert.equal(w.task(id).status, STATUS.watching, 'its session never moves it')
  await stopsWake(w, id, false, 'a running session')
  w.states[session] = SESSION_STATE.idle
  await w.tick()
  await handled(w, work) // (updated, FIX-WAKELOOP) as above
  mark = w.notices.length
  await w.stop()
  assert.ok(w.wakesOf(work, mark).length >= 1, 'the work task still wakes main: ' + json(w.wakesOf(work, mark)))
  assert.equal(w.wakesOf(id, mark).filter((t) => WAKE.entryOf(t, id).length).length, 0, 'main is still not woken for the fired watching task')
  const afterIdle = w.laneOf(id)
  assert.equal(afterIdle.length, 1, 'the worker going idle derives no generic follow-up: still exactly one record (the fire notice): ' + json(afterIdle))
  assert.equal(afterIdle[0].key, lane[0].key, 'the one record is the fire notice')
  assert.deepEqual([w.isCurrent(afterIdle[0]), w.isObsolete(afterIdle[0])], [true, false], 'the fire notice is still current after the worker goes idle')
  assert.ok(!w.present(afterIdle[0]).includes('Task board: 1 task needs your follow-up.'), 'it is the fire notice, not a generic follow-up: ' + w.present(afterIdle[0]))
})

/** The instruction's first wake comes at once (no stop) and quotes it; the next stops repeat it as repeat 1, 2. */
async function ownerInstruction(w, id, instruction, mark) {
  await w.tick()
  const first = w.wakesOf(id, mark)
  assert.equal(first.length, 1, 'the owner\'s instruction wakes at once: ' + json(w.notices.slice(mark)))
  assert.ok(first[0].includes(JSON.stringify(instruction)), 'it quotes the instruction: ' + first[0])
  for (const k of [1, 2]) {
    await handled(w, id) // (updated, FIX-WAKELOOP) each repeat follows a turn that handled the task; see handled()
    const at = w.notices.length
    await w.stop()
    const [text] = w.wakesOf(id, at)
    assert.ok(text?.includes(WAKE.repeat(k)) && text.includes(JSON.stringify(instruction)), 'repeat ' + k + ': ' + text)
    assert.ok(WAKE.entryOf(text, id).length >= 1, 'beside its own entry: ' + text)
  }
  return first[0]
}

test('TB4-WK-ST-06 (L07): Reopen of a done work task with its own task Session: in_progress, one owner instruction addressed to that Session on its task lane in the new generation (never waking main); a running attached worker keeps the task quiet', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wk reopen')
  const own = await w.bindTask(id)
  await w.ok({ id, status: STATUS.done })
  const instruction = 'fbtest redo the tables'
  const mark = w.notices.length
  const out = await w.reopen(id, instruction)
  assert.equal(out.ok, true, json(out))
  assert.equal(w.task(id).status, STATUS.inProgress)
  await w.tick()
  assert.deepEqual(w.wakesOf(id, mark), [], 'the instruction does not wake main: ' + json(w.notices.slice(mark)))
  const records = w.laneOf(id).filter((record) => w.present(record).includes(JSON.stringify(instruction)))
  assert.equal(records.length, 1, 'one instruction on the task lane: ' + json(w.laneOf(id)))
  const [record] = records
  assert.deepEqual([record.target.sessionId, record.delivery.taskId, record.delivery.generation, w.isCurrent(record), w.isObsolete(record)], [own, id, 2, true, false], 'task-lane delivery identity: ' + json(record))
  assert.equal(w.laneCalls.filter((call) => call.taskId === id && call.events.some((event) => String(event.summary).includes(JSON.stringify(instruction)))).length, 1, 'one instruction publication to the task lane')
  const session = await w.attach(id, { state: SESSION_STATE.running })
  await stopsWake(w, id, false, 'a running session')
  assert.equal(w.task(id).status, STATUS.inProgress, 'a running worker keeps the task in_progress')
})

test('TB4-WK-ST-07 (L07): Reopen of a dropped watching task with its own task Session: watching with no arm, one owner instruction addressed to that Session on its task lane (never waking main); re-armed it stays quiet', async (t) => {
  const w = await v4World(t)
  const id = await w.watching('fbtest wk reopen watch', HOOK_DEF.timer('fbtest reopen hook', 86_400_000))
  const own = await w.bindTask(id)
  const hookId = w.task(id).watch.hookId
  await w.ok({ id, status: STATUS.dropped })
  const instruction = 'fbtest keep watching the notices'
  const mark = w.notices.length
  assert.equal((await w.reopen(id, instruction)).ok, true)
  const task = w.task(id)
  assert.deepEqual([task.kind, task.status, task.watch?.state === WATCH_STATE.armed], ['watching', STATUS.watching, false], json(task))
  await w.tick()
  assert.deepEqual(w.wakesOf(id, mark), [], 'the instruction does not wake main: ' + json(w.notices.slice(mark)))
  const records = w.laneOf(id).filter((record) => w.present(record).includes(JSON.stringify(instruction)))
  assert.equal(records.length, 1, 'one instruction on the task lane: ' + json(w.laneOf(id)))
  assert.deepEqual([records[0].target.sessionId, records[0].delivery.generation, w.isCurrent(records[0])], [own, 2, true], 'task-lane delivery identity: ' + json(records[0]))
  // Updated, A02: only the card's own task Session may arm it; the re-arm, a precondition here, is seeded.
  await w.seedArm(id, { hookId })
  await stopsWake(w, id, false, 're-armed')
})

test('TB4-WK-ST-08: Send back of a reviewed task: in_progress with its idle session still attached; the feedback wakes at once and repeats; while the reworking session runs it is quiet', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wk send back')
  const session = await w.attach(id)
  await w.ok({ id, status: STATUS.awaitingReview, review: REVIEW })
  await stopsWake(w, id, false, 'awaiting_review')
  const feedback = 'fbtest fix the totals'
  const mark = w.notices.length
  const out = await w.sendBack(id, feedback)
  assert.equal(out.ok, true, json(out))
  assert.equal(w.task(id).status, STATUS.inProgress)
  assert.ok(w.doc().bindings.some((b) => b.taskId === id && b.sessionId === session && b.endedAt === null), 'the idle session stays attached')
  await ownerInstruction(w, id, feedback, mark)
  w.states[session] = SESSION_STATE.running
  await w.tick()
  await stopsWake(w, id, false, 'rework running')
})

/**
 * A step's "Needs a session" entry (README §4; the card's label): the entry of that step alone, its step line with no
 * session, offering (PS1-WORKER, 2026-12-22) the start of its task session and taskboard_step skip.
 */
const stepNeedsSession = (text, stepId) => WAKE.entries(text).some((lines) => {
  const steps = lines.filter((l) => l.trim().startsWith('· step '))
  return steps.length === 1 && steps[0].includes(stepId) && steps[0].trim().endsWith(': no session')
    && lines.some((l) => l.includes(WAKE.leadTask)) && lines.some((l) => l.includes('taskboard_step skip'))
})
/** The same entry on a task's own lane (P01): task-callable session_start with stepId and taskboard_step skip. */
const taskStepNeedsSession = (text, stepId) => WAKE.entries(text).some((lines) => {
  const steps = lines.filter((l) => l.trim().startsWith('· step '))
  return steps.length === 1 && steps[0].includes(stepId) && steps[0].trim().endsWith(': no session')
    && lines.some((l) => l.includes('session_start') && l.includes('stepId'))
    && lines.some((l) => l.includes('taskboard_step') && l.includes('skip'))
})

test('TB4-WK-ST-09: a procedure task created in_progress: each stage-1 step with no session wakes "Needs a session"; a step with a running session is quiet; created blocked, it is quiet while its hook is pending and a stage-1 attach opens the stage', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wk proc', { status: STATUS.inProgress, procedure: PROCEDURE() })
  const [a, b] = ['A', 'B'].map((name) => stepNamed(w.task(id), name))
  await handled(w, id) // (updated, FIX-WAKELOOP) the turn handled the task; see handled()
  let mark = w.notices.length
  await w.stop()
  let [text] = w.wakesOf(id, mark)
  for (const step of [a, b]) assert.ok(stepNeedsSession(text, step.id), 'step ' + step.name + ' needs a session: ' + text)
  await w.attach(id, { stepId: a.id, state: SESSION_STATE.running })
  mark = w.notices.length
  await w.stop()
  text = w.wakesOf(id, mark)[0]
  assert.ok(stepNeedsSession(text, b.id), 'B still needs one: ' + text)
  assert.ok(!stepNeedsSession(text, a.id), 'A is staffed: ' + text)
  const held = await w.addOne('fbtest wk proc blocked', { status: STATUS.blocked, block: BLOCK.time(), procedure: PROCEDURE() })
  await stopsWake(w, held, false, 'unopened behind a pending hook')
  await w.attach(held, { stepId: stepNamed(w.task(held), 'A').id })
  assert.deepEqual(['A', 'B', 'C'].map((name) => stepNamed(w.task(held), name).status), [STATUS.inProgress, STATUS.inProgress, 'pending'], json(w.task(held).procedure))
})

test('TB4-WK-ST-10 (updated, A04): a watching task bound to its own task Session, procedure is its reaction: unopened while armed (a step attach is refused STEP_NOT_OPEN), opened by the fire (steps in_progress) while the task stays watching; the fire notice goes only to the card\'s own task lane carrying the evidence, never to main', async (t) => {
  const w = await v4World(t)
  const hook = HOOK_DEF.timer('fbtest reaction hook', 60_000)
  const id = await w.watching('fbtest wk reaction', hook, { procedure: PROCEDURE([['R']]) })
  const SESSION = await w.bindTask(id)
  const step = stepNamed(w.task(id), 'R')
  assert.equal(step.status, 'pending')
  refused(await w.attachTool(id, { stepId: step.id }), 'STEP_NOT_OPEN')
  const mark = w.notices.length
  await w.stop()
  await w.stop()
  assert.deepEqual([w.task(id).status, stepNamed(w.task(id), 'R').status], [STATUS.watching, STATUS.inProgress])
  const lane = w.laneOf(id)
  const fires = lane.filter((record) => record.payloadRef?.watchId)
  assert.equal(fires.length, 1, 'one fire notice on the card\'s task lane: ' + json(lane))
  assert.deepEqual([fires[0].target.sessionId, fires[0].delivery.taskId, w.isCurrent(fires[0])], [SESSION, id, true])
  assert.ok(w.present(fires[0]).includes('the timer reached its deadline') && w.present(fires[0]).includes('React as its title says.'), w.present(fires[0]))
  // The opened reaction step is told on the task lane too (a derived fact, not a second fire notice).
  assert.ok(lane.some((record) => taskStepNeedsSession(w.present(record), step.id)), 'the task lane carries the unstaffed reaction step with task-callable options: ' + json(lane.map((record) => w.present(record))))
  assert.equal(w.notices.length, mark, 'main is not woken for the watching task\'s fire')
  await w.stop()
  assert.equal(w.wakesOf(id, mark).length, 0, 'main gets no follow-up for the bound fired watching task')
  assert.equal(w.laneOf(id).filter((record) => record.payloadRef?.watchId).length, 1, 'no second fire notice beside the first')
})
test('TB4-WK-ST-11: a step review\'s Approve never wakes by itself: it is told once with wake false, the step ends and the next stage opens; only that stage\'s unstaffed step (the gate) wakes, never the approved step', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wk step approve', { status: STATUS.inProgress, procedure: { name: 'fbtest review procedure', stages: [{ steps: [{ name: 'R', review: true }] }, { steps: [{ name: 'N' }] }] } })
  const r = stepNamed(w.task(id), 'R')
  await w.attach(id, { stepId: r.id })
  const filed = await answer(() => w.service.step({ taskId: id, stepId: r.id, action: 'done', review: REVIEW }))
  assert.equal(filed.ok, true, json(filed))
  const reviewId = stepNamed(w.task(id), 'R').review_record?.id
  assert.ok(reviewId, 'precondition: the step awaits the owner: ' + json(stepNamed(w.task(id), 'R')))
  await w.stop()
  const mark = w.notices.length
  const out = await answer(() => w.service.approve({ taskId: id, expectedVersion: w.task(id).version, reviewId }))
  assert.equal(out.ok, true, json(out))
  await w.tick()
  assert.deepEqual([stepNamed(w.task(id), 'R').status, stepNamed(w.task(id), 'N').status], [STATUS.done, STATUS.inProgress])
  const told = w.notices.slice(mark).filter((n) => n.text.includes(r.id))
  assert.equal(told.length, 1, 'the approval is told once: ' + json(w.notices.slice(mark)))
  assert.equal(told[0].wake, false, 'as information (wake false)')
  await w.stop()
  const texts = w.wakesOf(id, mark)
  assert.ok(texts.length > 0 && texts.every((text) => stepNeedsSession(text, stepNamed(w.task(id), 'N').id) && !text.includes(r.id)), 'only the next stage\'s gate wakes: ' + json(texts))
})