// Task Board v4 wakes (README §5.1, "Decisions taken in the build"; LEAD): new in_progress work wakes until a session
// runs; a pending hook is quiet and a resolved one wakes; a fired watching task wakes with its content until it is
// re-armed or dropped; Reopen and Send back wake at once with the owner's instruction and repeat while the unit awaits
// Fishball; an unstaffed step "Needs a session". Unit rows: the service and scheduler over an in-memory board, each
// stop a settled Fishball turn after the wake gap.
import assert from 'node:assert/strict'
import test from 'node:test'
import { BLOCK, HOOK_DEF, PROCEDURE, REVIEW, SESSION_STATE, START, STATUS, WAKE, TEST_INTERVAL_MS, WATCH_STATE, answer, json, refused, stepNamed, v4World } from './v4-support.mjs'

/** The entries of task id in the wakes from mark; asserts there are count of those wakes. */
function entriesOf(w, id, mark, count) {
  const texts = w.wakesOf(id, mark)
  assert.equal(texts.length, count, count + ' wake(s) naming ' + id + ': ' + json(texts))
  return texts.map((text) => WAKE.entryOf(text, id).join('\n'))
}
/** Each of two later stops wakes id again (persistent), or none does. */
async function stopsWake(w, id, wakes, label) {
  for (let i = 0; i < 2; i += 1) {
    const mark = w.notices.length
    await w.stop()
    assert.equal(w.wakesOf(id, mark).length, wakes ? 1 : 0, label + ', stop ' + (i + 1) + ': ' + json(w.wakesOf(id, mark)))
  }
}

test('TB4-WK-ST-01: a new in_progress task wakes after every stop until a session runs; running, waiting (now blocked) and unknown sessions keep it quiet; an idle one (attended) wakes again', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wk new')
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
  await w.stop()
  await w.stop()
  const ids = out.created.map((c) => c.id)
  assert.deepEqual(ids.map((id) => w.wakesOf(id, mark).length), [2, 0, 0, 0, 0, 0, 0, 0])
})

test('TB4-WK-ST-04: an armed watching task is quiet; when it fires, alone, it wakes with its one sentence (what it watched, how it fired, the task, its reaction note); from the next stop its follow-up entry carries what it watched for, its reaction note (exact pieces) and the three options, after every stop; a re-arm makes it quiet until it fires again; a drop ends it', async (t) => {
  const w = await v4World(t)
  const hook = HOOK_DEF.timer('Unread mail from dispatch', 3 * TEST_INTERVAL_MS)
  const id = await w.watching('Release mail', hook, { note: 'Then follow up with the release notes.' })
  const armId = w.task(id).watch.id
  await stopsWake(w, id, false, 'armed')
  const mark = w.notices.length
  await w.stop()
  const task = w.task(id)
  assert.deepEqual([task.status, task.watch.state, task.watch.evidence, typeof task.watch.firedAt], [STATUS.watching, WATCH_STATE.fired, 'the timer reached its deadline', 'number'], json(task.watch))
  assert.equal(task.watch.id, armId, 'the same arm fired')
  // The owner's mixed presentation (2026-12-15): the fire woke Fishball for this task alone, so it is the unchanged sentence.
  assert.deepEqual(w.wakesOf(id, mark), [WAKE.fireNotice({ hookTitle: hook.title, hookKind: hook.kind, evidence: 'the timer reached its deadline', id, title: 'Release mail', note: 'Then follow up with the release notes.' })])
  const followUp = w.notices.length
  await w.stop()
  const [entry] = entriesOf(w, id, followUp, 1)
  for (const part of [WAKE.head(id, 'Release mail', STATUS.watching), WAKE.firedWhy(hook.title, hook.kind), WAKE.evidence('the timer reached its deadline'), WAKE.reaction('Then follow up with the release notes.'), WAKE.reactNow, WAKE.keepWatching, WAKE.dropIt]) {
    assert.ok(entry.includes(part), 'the fired entry has ' + json(part) + ':\n' + entry)
  }
  await stopsWake(w, id, true, 'fired')
  // Updated, A02: only the card's own task Session may arm it; the re-arm, a precondition here, is seeded.
  await w.seedArm(id, { hookId: task.watch.hookId })
  assert.equal(w.task(id).watch.state, WATCH_STATE.armed)
  await stopsWake(w, id, false, 're-armed (due after three gaps)')
  await w.stop()
  assert.equal(w.task(id).watch.state, WATCH_STATE.fired, 'it fires again')
  await stopsWake(w, id, true, 'fired again')
  await w.ok({ id, status: STATUS.dropped })
  await stopsWake(w, id, false, 'dropped')
})

test('TB4-WK-ST-05: a fired watching task without a note says it has none (alone at its fire: "React as its title says."); at the next stop it and the unattended work task wake together under one heading for 2 tasks: its entry says it has no reaction note and, with an idle session attached, its option prompts that session; the work entry offers the outside-event option and no "watching" status; while its session runs it is quiet', async (t) => {
  const w = await v4World(t)
  const hook = HOOK_DEF.timer('fbtest bare hook', 60_000)
  const id = await w.watching('fbtest bare', hook)
  const work = await w.addOne('fbtest wk work')
  const session = await w.attach(id)
  await w.stop()
  let mark = w.notices.length
  await w.stop()
  assert.equal(w.task(id).watch.state, WATCH_STATE.fired, 'precondition: the timer fired')
  // The fire comes after this stop's work follow-up was handed over, so it wakes for this task alone: its sentence.
  assert.deepEqual(w.wakesOf(id, mark), [WAKE.fireNotice({ hookTitle: hook.title, hookKind: hook.kind, evidence: 'the timer reached its deadline', id, title: 'fbtest bare' })])
  mark = w.notices.length
  await w.stop()
  const [both] = w.wakesOf(id, mark)
  assert.ok(both?.startsWith(WAKE.heading(2) + '\n'), 'one heading for the two woken tasks: ' + both)
  const [entry] = entriesOf(w, id, mark, 1)
  assert.ok(entry.includes(WAKE.noReaction), entry)
  assert.ok(entry.includes(WAKE.reactWithSessions(session)), 'prompts its attached session: ' + entry)
  const [workEntry] = entriesOf(w, work, mark, 1)
  assert.ok(workEntry.includes(WAKE.mustWait), workEntry)
  // Updated, A01: the outside-event option itself names a new watching card's "kind and status" (taskboard_add); apart
  // from it, nothing offers to move this work task to status "watching".
  assert.ok(!workEntry.replace(WAKE.mustWait, '').includes('status "watching"'), 'no watching option on a work task: ' + workEntry)
  w.states[session] = SESSION_STATE.running
  await w.tick()
  assert.equal(w.task(id).status, STATUS.watching, 'its session never moves it')
  await stopsWake(w, id, false, 'a running session')
  w.states[session] = SESSION_STATE.idle
  await w.tick()
  mark = w.notices.length
  await w.stop()
  assert.equal(w.wakesOf(id, mark).length, 1, 'wakes again once the session stops')
})

/** The instruction's first wake comes at once (no stop) and quotes it; the next stops repeat it as repeat 1, 2. */
async function ownerInstruction(w, id, instruction, mark) {
  await w.tick()
  const first = w.wakesOf(id, mark)
  assert.equal(first.length, 1, 'the owner\'s instruction wakes at once: ' + json(w.notices.slice(mark)))
  assert.ok(first[0].includes(JSON.stringify(instruction)), 'it quotes the instruction: ' + first[0])
  for (const k of [1, 2]) {
    const at = w.notices.length
    await w.stop()
    const [text] = w.wakesOf(id, at)
    assert.ok(text?.includes(WAKE.repeat(k)) && text.includes(JSON.stringify(instruction)), 'repeat ' + k + ': ' + text)
    assert.ok(WAKE.entryOf(text, id).length >= 1, 'beside its own entry: ' + text)
  }
  return first[0]
}

test('TB4-WK-ST-06: Reopen of a done work task: in_progress, its instruction wakes at once and repeats (repeat 1, 2) after each stop beside its entry; once a session runs on it the instruction ends (an idle session later wakes the plain entry)', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wk reopen')
  await w.ok({ id, status: STATUS.done })
  const instruction = 'fbtest redo the tables'
  const mark = w.notices.length
  const out = await w.reopen(id, instruction)
  assert.equal(out.ok, true, json(out))
  assert.equal(w.task(id).status, STATUS.inProgress)
  const first = await ownerInstruction(w, id, instruction, mark)
  assert.ok(WAKE.entryOf(first, id)[0]?.startsWith(WAKE.head(id, 'fbtest wk reopen', STATUS.inProgress)), first)
  const session = await w.attach(id, { state: SESSION_STATE.running })
  await stopsWake(w, id, false, 'a running session')
  w.states[session] = SESSION_STATE.idle
  await w.tick()
  const at = w.notices.length
  await w.stop()
  const [text] = w.wakesOf(id, at)
  assert.ok(text && !text.includes(JSON.stringify(instruction)), 'the instruction ended: ' + text)
})

test('TB4-WK-ST-07: Reopen of a dropped watching task: watching with no arm; it wakes at once with the instruction and "no armed watch", repeats, and a re-arm ends it', async (t) => {
  const w = await v4World(t)
  const id = await w.watching('fbtest wk reopen watch', HOOK_DEF.timer('fbtest reopen hook', 86_400_000))
  const hookId = w.task(id).watch.hookId
  await w.ok({ id, status: STATUS.dropped })
  const instruction = 'fbtest keep watching the mail'
  const mark = w.notices.length
  assert.equal((await w.reopen(id, instruction)).ok, true)
  const task = w.task(id)
  assert.deepEqual([task.kind, task.status, task.watch?.state === WATCH_STATE.armed], ['watching', STATUS.watching, false], json(task))
  const first = await ownerInstruction(w, id, instruction, mark)
  assert.ok(first.includes(WAKE.unarmedWhy), first)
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
 * session, offering taskboard_attach (with its stepId) and taskboard_step skip.
 */
const stepNeedsSession = (text, stepId) => WAKE.entries(text).some((lines) => {
  const steps = lines.filter((l) => l.trim().startsWith('· step '))
  return steps.length === 1 && steps[0].includes(stepId) && steps[0].trim().endsWith(': no session')
    && lines.some((l) => l.includes('taskboard_attach')) && lines.some((l) => l.includes('taskboard_step skip'))
})

test('TB4-WK-ST-09: a procedure task created in_progress: each stage-1 step with no session wakes "Needs a session"; a step with a running session is quiet; created blocked, it is quiet while its hook is pending and a stage-1 attach opens the stage', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wk proc', { status: STATUS.inProgress, procedure: PROCEDURE() })
  const [a, b] = ['A', 'B'].map((name) => stepNamed(w.task(id), name))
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

test('TB4-WK-ST-10: a watching task\'s procedure is its reaction: unopened while armed (a step attach is refused STEP_NOT_OPEN), opened by the fire (steps in_progress, "Needs a session") while the task stays watching', async (t) => {
  const w = await v4World(t)
  const id = await w.watching('fbtest wk reaction', HOOK_DEF.timer('fbtest reaction hook', 60_000), { procedure: PROCEDURE([['R']]) })
  const step = stepNamed(w.task(id), 'R')
  assert.equal(step.status, 'pending')
  refused(await w.attachTool(id, { stepId: step.id }), 'STEP_NOT_OPEN')
  const mark = w.notices.length
  await w.stop()
  await w.stop()
  assert.deepEqual([w.task(id).status, stepNamed(w.task(id), 'R').status], [STATUS.watching, STATUS.inProgress])
  const text = w.wakesOf(id, mark).at(-1)
  assert.ok(stepNeedsSession(text, step.id), text)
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