// WLG: the wake-loop guard (FIX-WAKELOOP, the owner's decision of 2026-12-20; design docs/design/wake-loop-guard and the
// lead's requirements 1-8 of 2026-12-20). Black box from those requirements only: a manager lane (main's turn ends for a
// Default Project task, a Project session's turn ends carrying its projectId for a task of that Project) that answers a
// unit's admitted wake by changing nothing counts an ineffective answer; the unit then backs off, its next wake is
// strengthened, and at the block threshold a blockable unit is blocked on a projected owner question card (no waking
// fact); a watching task that cannot be blocked stops after the hard cap. Subjects: the board's real store, service and
// scheduler with core faked at its published boundary (./tb2b/world.mjs: wakes are admitted as core hands them over,
// wakeSource.settle(record, 'admitted'); turn ends are core turn-end facts {sessionId, seq, outcome: 'completed',
// projectId?}), the feedback questions provider (src/panels.js) and the registered guide sections (src/prompt.js,
// src/project-prompt.js). ./v4-support.mjs v4World is used where a session's observed state matters (a running worker).
//
// | id            | technique                  | subject                                                                           |
// |---------------|----------------------------|-----------------------------------------------------------------------------------|
// | WLG-EP-00     | EP (oracle)                | STALL in src/constants/scheduling.js carries the owner-approved values            |
// | WLG-DT-01..06 | decision table (req 1)     | admitted wake x change between (none / note / attach / handled / other lane)      |
// | WLG-ST-01     | state transition (req 1)   | a change while a stall stands (note, attach, detach) resets it to 0               |
// | WLG-BVA-01    | BVA (req 2), both lanes    | follow-up queued only once judged time + firstMs passes; lane turn ends add none  |
// | WLG-EP-01     | EP (req 2)                 | another eligible task in the same lane keeps its per-turn follow-up               |
// | WLG-EP-02     | EP (req 3), both lanes     | strengthened line from promptAfter on, options unchanged; none at 0               |
// | WLG-ST-02     | state transition (req 4)   | blockable partitions (in_progress both lanes, unlocked re-block, step): card,      |
// |               |                            | no waking fact, one card per stall, answer unlocks and wakes plainly              |
// | WLG-ST-03     | state transition, BVA (5)  | unarmed watching task: 5/10/20 min backoff, cap at 4, no card, change resumes     |
// | WLG-EP-03     | EP (req 6)                 | a running attached session keeps the task quiet: no wake, no stall                |
// | WLG-REG-01    | regression (req 7)         | 'hold off': first wake, one strengthened wake, card; nothing more, ever           |
// | WLG-PROMPT-01 | EP (req 8)                 | main and Project board guides carry the hold-off rule                             |
// | WLG-RG-01..03 | decision table (review 1)  | a wake admitted into a turn that ends stopped / interrupted / teardown (main, and  |
// |               |                            | a Project lane stop) is not counted; the next completed turn wakes normally        |
// | WLG-RG-04     | state transition (rev. 2)  | restart: a stalled step's backoff queues nothing for its sibling step on non-turn |
// |               |                            | evaluations (at most the restart's one recovery, never repeated, never S1)        |
// | WLG-RG-04b    | state transition (rev. 2)  | restart: an inherited admission is not judged at the first completed turn         |
// | WLG-RG-05     | state transition (rev. 3)  | the owner's Stop pause: an elapsed backoff queues no waking fact until it lifts   |
// | WLG-RG-06/07  | EP (review 4)              | a Send back / Reopen instruction reaching the auto-block: the card quotes the     |
// |               |                            | owner's own words only, never the notice wording                                  |
// | WLG-EP-02     | EP (review 5)              | the count-1 strengthened line says "if this wake also ends"                       |
// | WLG-M1-01     | state transition (M1)      | a reopened running procedure's task: strengthened follow-up keeps the instruction, |
// |               |                            | offers only step work and drop, never blocked/review/done; never auto-blocked      |
// | WLG-M1-02     | EP (M1, audit)             | a resolved-but-blocked step's strengthened wake: with no session it never offers  |
// |               |                            | prompting its session, only a start or an attach; an idle session's step does     |
// | WLG-M1-03     | EP (M1, audit), renderer   | the parent's strengthened entry (procedureStallEntry) over a hand-built in_progress |
// |               |                            | parent whose resolved-but-blocked step has no session: no session prompt           |
// | WLG-M2-01     | state transition (M2)      | a passed deadline across a turn-end reschedule before its timer ran still fires;  |
// |               |                            | a later deadline fires only once it passes                                         |
// | WLG-M2-02/03  | BVA (M2)                   | paused board / hard cap: no follow-up and no zero-delay timer re-arming           |
// | WLG-LONG-01   | state transition, both     | turns longer than the quiet window: a notice replaced at the turn end is read      |
// |               | lanes, three tasks         | anyway; count, backoff, strengthened notice and card come as with short turns      |
// | WLG-LONG-02..04 | EP                       | a replaced notice not read, one of an older edge, an older one read late: no change |
import assert from 'node:assert/strict'
import test from 'node:test'
import { addTasks } from '../src/board.js'
import { NAMESPACE } from '../src/constants/host.js'
import { STALL } from '../src/constants/scheduling.js'
import { registerPanels } from '../src/panels.js'
import { registerProjectPrompt } from '../src/project-prompt.js'
import { registerPrompt } from '../src/prompt.js'
import { emptyDoc } from '../src/store.js'
import { attach } from '../src/tasks.js'
import { procedureStallEntry } from '../src/wake.js'
import { LANE, LANE_DATA, laneWorld, settle } from './task-lane/world.mjs'
import { START as SEAM_START, boardScheduler, ids } from './unit/scheduler.mjs'
import { seedLegacyWatching } from './watch-seed.mjs'
import { WORK_BRIEF } from './work-brief.mjs'
import { TB2B, STATUS, json, openTb2b } from './tb2b/world.mjs'
import { SESSION_STATE, v4World } from './v4-support.mjs'

/** Oracle: the owner-approved guard values (requirement 2), written out here, not read from the subject. */
const GUARD = Object.freeze({ promptAfter: 1, blockAfter: 2, maxIneffective: 4, taskReminders: 3, backoff: Object.freeze({ firstMs: 300_000, factor: 2, maxMs: 3_600_000 }) })
/** Requirement 2: the delay after the n-th ineffective answer. */
const delayAfter = (n) => Math.min(GUARD.backoff.maxMs, GUARD.backoff.firstMs * GUARD.backoff.factor ** (n - 1))
/** Requirement 3: the strengthened line's start, and what it names when blocking is valid. */
const STILL = Object.freeze({ start: 'Still waking you', hook: 'userFeedback', card: 'question card', lastChance: 'if this wake also ends' })
/** Requirement 8: the hold-off rule's words. */
const RULE = Object.freeze({ trigger: 'hold off', status: 'blocked', when: 'before ending the turn', hooks: Object.freeze(['userFeedback', 'time', 'dependency']) })
/** Test data: the clock beyond every backoff, an owner answer, a far time hook and a two-stage procedure. */
const TEST = Object.freeze({
  hours: 2 * 3_600_000, answer: 'fbtest go ahead now', far: '2099-01-01T00:00:00Z', hookMs: 60_000,
  procedure: Object.freeze({ name: 'fbtest wlg procedure', stages: [{ steps: [{ name: 'S1' }] }, { steps: [{ name: 'S2' }] }] }),
})
const FEEDBACK_KEY = NAMESPACE + ':feedback'
const A = TB2B.project.a.id
const P_DEFAULT = TB2B.defaultProject
/** Requirement 6: both manager lanes. */
const LANES = Object.freeze([
  Object.freeze({ label: 'Default Project (main turn ends)', project: P_DEFAULT }),
  Object.freeze({ label: 'Project A (its Project session turn ends)', project: A }),
])

/** One completed turn end of the manager lane of `project` (main for Default, the Project session with its projectId). */
const turnEnd = (w, project) => (project === P_DEFAULT ? w.stop() : w.projectTurn(project))
/** The other manager lane (its turn ends never judge this lane's units). */
const otherLane = (project) => (project === P_DEFAULT ? A : P_DEFAULT)
const namesTask = (call, event, taskId) => call.taskId === taskId || (event.payloadRef?.taskIds ?? []).includes(taskId)
/** The facts core received for taskId since mark: waking and non-waking (with the lane they were published to), and main's. */
function factsFor(w, mark, taskId) {
  const since = w.since(mark)
  const events = since.projectCalls.flatMap((call) => call.events.filter((event) => namesTask(call, event, taskId)).map((event) => ({ projectId: call.projectId, event })))
  return {
    waking: events.filter(({ event }) => event.wake === true),
    info: events.filter(({ event }) => event.wake !== true),
    main: since.mainCalls.flat().filter((event) => (event?.payloadRef?.taskIds ?? []).includes(taskId)),
  }
}
/** The waking records of taskId core handed to its manager since mark, as presented (wakeSource.present). */
const handedFor = (w, mark, taskId) => w.since(mark).projectHanded.filter((record) => record.taskId === taskId && record.wake === true).map((record) => record.text)
const stillLines = (text) => String(text).split('\n').map((line) => line.trim()).filter((line) => line.startsWith(STILL.start))
const optionLines = (text) => String(text).split('\n').filter((line) => /^\s+[A-Z]\. /.test(line)).map((line) => line.trim())
const stallOf = (w, unitId) => w.doc().wakes?.[unitId]?.stall
const countOf = (w, unitId) => stallOf(w, unitId)?.count ?? 0
/** The unit's record: the task itself, or the step unitId of its procedure. */
const unitOf = (w, taskId, unitId) => (unitId === taskId ? w.task(taskId) : (w.task(taskId)?.procedure?.stages ?? []).flatMap((stage) => stage.steps).find((step) => step.id === unitId))

/** The waiting-deck providers registered by src/panels.js over the world's store (as tb2b-panels.test.mjs wires them). */
function feedbackProvider(t, w) {
  const waiting = new Map()
  const instance = {
    waiting: { register(key, provider) { waiting.set(key, provider); return () => { if (waiting.get(key) === provider) waiting.delete(key) } } },
    ui: { targets: { list: () => [] } },
    bridge: () => ({ call: async () => ({ ok: true }) }),
  }
  const disposers = registerPanels({
    instance, current: () => instance, store: w.store, onBoard: (fn) => w.store.onChange(() => fn()),
    stateOf: () => 'idle', now: w.now, logger: { warn: () => {} }, owner: () => w.service,
  })
  t.after(() => { for (const release of disposers) { try { release?.() } catch { /* disposed */ } } })
  const feedback = waiting.get(FEEDBACK_KEY)
  assert.ok(feedback?.questions, 'precondition: the feedback questions provider is registered')
  return feedback.questions
}

/**
 * One world with one unit in `project` whose first wake core admitted: `extra(w)` adds task fields, `ready(w)` brings the
 * unit due (an unlocked hook), `unit(task)` names it (the task, or a step). Answers the handles and the first wake text.
 */
async function unitWorld(t, { project = P_DEFAULT, label = 'unit', extra = () => ({}), ready = async () => {}, unit = (task) => task.id } = {}) {
  const w = await openTb2b(t)
  const questions = feedbackProvider(t, w)
  const mark = w.mark()
  const id = await w.add(project, TB2B.title('wlg ' + label), extra(w))
  await w.tick()
  await ready(w)
  const first = handedFor(w, mark, id)
  assert.equal(first.length, 1, 'precondition: the unit\'s first wake was admitted once: ' + json(w.since(mark).projectHanded))
  return { w, questions, id, unitId: unit(w.task(id)), project, first: first[0] }
}

/** One lane turn end that changes nothing; answers its time (the judged turn end) and the facts it produced. */
async function idleTurn(f) {
  const mark = f.w.mark()
  await turnEnd(f.w, f.project)
  return { judgedAt: f.w.now(), facts: factsFor(f.w, mark, f.id) }
}

/**
 * Requirement 2 at its boundary: after the n-th ineffective answer judged at judgedAt, an evaluation 1 ms before
 * judgedAt + delayAfter(n) queues nothing for the unit and one 1 ms after it queues exactly one waking follow-up
 * (the exact instant is "passes", not pinned here). Answers that follow-up's presented text.
 */
async function backoffFollowUp(f, n, judgedAt) {
  const due = judgedAt + delayAfter(n)
  const stall = stallOf(f.w, f.unitId)
  if (stall?.dueAt !== undefined) assert.equal(stall.dueAt, due, 'stall.dueAt after ineffective answer ' + n + ': ' + json(stall))
  let mark = f.w.mark()
  await f.w.tick(due - 1 - f.w.now())
  assert.deepEqual(factsFor(f.w, mark, f.id).waking, [], 'no follow-up 1 ms before the backoff of answer ' + n + ' (' + delayAfter(n) + ' ms) passes')
  mark = f.w.mark()
  await f.w.tick(2)
  const { waking } = factsFor(f.w, mark, f.id)
  assert.equal(waking.length, 1, 'one follow-up once the backoff of answer ' + n + ' passed: ' + json(f.w.since(mark).projectCalls))
  assert.equal(waking[0].projectId, f.project, 'the follow-up goes to the unit\'s manager lane')
  const texts = handedFor(f.w, mark, f.id)
  assert.equal(texts.length, 1, 'precondition: core admitted the follow-up: ' + json(f.w.since(mark).projectHanded))
  return texts[0]
}

test('WLG-EP-00: STALL (src/constants/scheduling.js) carries the owner-approved guard values', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(STALL)), JSON.parse(JSON.stringify(GUARD)))
})

// Requirement 1, decision table: (admitted wake of the unit before the turn end) x (what happened in between).
const JUDGE_ROWS = Object.freeze([
  { row: 'WLG-DT-01', label: 'nothing about the task changed', change: async () => {}, count: 1, followUp: false },
  { row: 'WLG-DT-02', label: 'its note was edited (a version bump)', change: (f) => f.w.update({ id: f.id, note: 'fbtest owner said later' }), count: 0, followUp: true },
  { row: 'WLG-DT-03', label: 'an idle session was attached (the active bindings changed)', change: (f) => f.w.attach(f.id, TB2B.worker('wlg-dt-03')), count: 0, followUp: true },
  { row: 'WLG-DT-04', label: 'it was handled: blocked with a time hook', change: (f) => f.w.update({ id: f.id, status: STATUS.blocked, block: { reason: 'fbtest later', hook: { kind: 'time', at: TEST.far } } }), count: 0, followUp: false, cleared: true },
  { row: 'WLG-DT-05', label: 'it was handled: blocked on an owner question (userFeedback hook)', change: (f) => f.w.update({ id: f.id, status: STATUS.blocked, block: { reason: 'fbtest ask', hook: { kind: 'userFeedback', question: { question: 'fbtest go?' } } } }), count: 0, followUp: false, cleared: true },
])
for (const lane of LANES) {
  for (const { row, label, change, count, followUp, cleared } of JUDGE_ROWS) {
    test(row + ' (' + lane.label + '): an admitted wake, then ' + label + ', then the lane\'s completed turn end: ineffective count ' + count + (followUp ? ', ordinary follow-up at that turn end' : ', no waking follow-up at that turn end'), async (t) => {
      const f = await unitWorld(t, { project: lane.project, label: row })
      await change(f)
      const { facts } = await idleTurn(f)
      assert.equal(countOf(f.w, f.unitId), count, 'stall count: ' + json(f.w.doc().wakes[f.unitId]))
      assert.equal(facts.waking.length, followUp ? 1 : 0, 'waking follow-ups at the judged turn end: ' + json(facts.waking))
      assert.deepEqual(facts.main, [], 'no wake through main\'s enqueueWake')
      if (cleared) {
        assert.equal(stallOf(f.w, f.unitId), undefined, 'a handled task keeps no stall record')
        for (let i = 0; i < 3; i += 1) {
          const mark = f.w.mark()
          await turnEnd(f.w, f.project)
          await f.w.tick(TEST.hours)
          assert.deepEqual(factsFor(f.w, mark, f.id).waking, [], 'a handled task stays quiet, turn ' + (i + 2))
          assert.equal(stallOf(f.w, f.unitId), undefined, 'no stall arises for a handled task')
        }
      }
    })
  }
  test('WLG-DT-06 (' + lane.label + '): a turn end of the other manager lane judges nothing for the unit; its own lane\'s next turn end does', async (t) => {
    const f = await unitWorld(t, { project: lane.project, label: 'other lane' })
    const mark = f.w.mark()
    await turnEnd(f.w, otherLane(f.project))
    assert.equal(countOf(f.w, f.unitId), 0, 'the other lane\'s turn end judged the unit: ' + json(stallOf(f.w, f.unitId)))
    assert.deepEqual(factsFor(f.w, mark, f.id).waking, [], 'the other lane\'s turn end follows nothing up for the unit')
    await idleTurn(f)
    assert.equal(countOf(f.w, f.unitId), 1, 'its own lane\'s turn end judges the admitted wake')
  })
}

test('WLG-ST-01 (Default Project): a change while a stall stands resets it: note edit, then attach, then detach each bring the count back to 0 with an ordinary follow-up at the next turn end; an unchanged answer after that counts 1 again', async (t) => {
  const f = await unitWorld(t, { label: 'reset' })
  await idleTurn(f)
  assert.equal(countOf(f.w, f.unitId), 1, 'precondition: one ineffective answer')
  let binding
  const changes = [
    ['a note edit', () => f.w.update({ id: f.id, note: 'fbtest new detail' })],
    ['an idle session attached', async () => { binding = await f.w.attach(f.id, TB2B.worker('wlg-st-01')) }],
    ['that session detached', async () => { const out = await f.w.service.detach({ taskId: f.id, bindingId: binding }); assert.equal(out?.ok, true, 'precondition: detach: ' + json(out)); await f.w.tick() }],
  ]
  for (const [label, change] of changes) {
    await change()
    assert.equal(countOf(f.w, f.unitId), 0, label + ' (outside a judged turn) resets the stall: ' + json(stallOf(f.w, f.unitId)))
    const { facts } = await idleTurn(f)
    assert.equal(facts.waking.length, 1, 'after ' + label + ' the next turn end follows up at once (no backoff): ' + json(facts.waking))
    assert.equal(countOf(f.w, f.unitId), 0, 'that turn end judged a changed task (no stall): ' + label)
    const again = await idleTurn(f)
    assert.equal(countOf(f.w, f.unitId), 1, 'an unchanged answer to that follow-up counts 1 again after ' + label)
    assert.deepEqual(again.facts.waking, [], 'and backs off: no follow-up at its turn end')
  }
})

for (const lane of LANES) {
  test('WLG-BVA-01 (' + lane.label + '): after the first ineffective answer the unit is not followed up at the lane\'s later turn ends (which judge nothing), and exactly one follow-up is queued only once judged time + ' + GUARD.backoff.firstMs + ' ms passes', async (t) => {
    const f = await unitWorld(t, { project: lane.project, label: 'backoff' })
    const { judgedAt, facts } = await idleTurn(f)
    assert.equal(countOf(f.w, f.unitId), 1, 'precondition: one ineffective answer')
    assert.deepEqual(facts.waking, [], 'no follow-up at the judging turn end')
    for (let i = 0; i < 3; i += 1) {
      const turn = await idleTurn(f)
      assert.deepEqual(turn.facts.waking, [], 'no follow-up at a later lane turn end ' + (i + 1) + ' during the backoff')
      assert.equal(countOf(f.w, f.unitId), 1, 'a turn end with no newly admitted wake judges nothing (turn ' + (i + 1) + ')')
    }
    await backoffFollowUp(f, 1, judgedAt)
    assert.equal(countOf(f.w, f.unitId), 1, 'the follow-up itself counts nothing')
  })
}

test('WLG-EP-01 (Default Project): the backoff is the stalled unit\'s only: another task of the same lane that is handled each turn keeps its ordinary follow-up at every turn end', async (t) => {
  const f = await unitWorld(t, { label: 'stalled' })
  const other = await f.w.add(P_DEFAULT, TB2B.title('wlg handled each turn'))
  await f.w.tick()
  await idleTurn(f)
  assert.equal(countOf(f.w, f.unitId), 1, 'precondition: the stalled unit backs off')
  for (let i = 0; i < 3; i += 1) {
    await f.w.update({ id: other, note: 'fbtest progress ' + i })
    const mark = f.w.mark()
    await turnEnd(f.w, P_DEFAULT)
    assert.equal(factsFor(f.w, mark, other).waking.length, 1, 'the other task is followed up at turn end ' + (i + 1) + ': ' + json(f.w.since(mark).projectCalls))
    assert.deepEqual(factsFor(f.w, mark, f.id).waking, [], 'the stalled unit is not, turn end ' + (i + 1))
    assert.equal(countOf(f.w, other), 0, 'the handled task has no stall')
  }
})

for (const lane of LANES) {
  test('WLG-EP-02 (' + lane.label + '): from ' + GUARD.promptAfter + ' ineffective answer on the wake carries one line starting "' + STILL.start + '" naming a userFeedback block and the question card, with the same options as before; the first wake (0 answers) has no such line', async (t) => {
    const f = await unitWorld(t, { project: lane.project, label: 'strengthened' })
    assert.deepEqual(stillLines(f.first), [], 'a unit with 0 ineffective answers has no strengthened line: ' + f.first)
    const { judgedAt } = await idleTurn(f)
    const text = await backoffFollowUp(f, 1, judgedAt)
    const lines = stillLines(text)
    assert.equal(lines.length, 1, 'one strengthened line: ' + text)
    assert.ok(lines[0].includes(STILL.hook), 'it names blocking with a userFeedback hook: ' + lines[0])
    assert.ok(lines[0].includes(STILL.card), 'it says the board blocks it on a question card: ' + lines[0])
    assert.ok(lines[0].includes(STILL.lastChance), 'review 5: at count 1 it says "' + STILL.lastChance + '": ' + lines[0])
    assert.ok(/turn/.test(lines[0]), 'it says the previous turn ended without a clearing action: ' + lines[0])
    assert.deepEqual(optionLines(text), optionLines(f.first), 'the options stay the currently valid ones: ' + text)
  })
}

/** Requirement 4: the blockable partitions (an unattended in_progress task in both lanes, an unlocked blocked task, a step). */
const BLOCKABLE = Object.freeze([
  ...LANES.map((lane) => ({ label: 'an unattended in_progress work task in ' + lane.label, project: lane.project })),
  {
    label: 'an unlocked blocked task in the Default Project (re-block)', project: P_DEFAULT,
    extra: (w) => ({ status: STATUS.blocked, block: { reason: 'fbtest wait a minute', hook: { kind: 'time', at: new Date(w.now() + TEST.hookMs).toISOString() } } }),
    ready: async (w) => { await w.tick(TEST.hookMs + 1) },
    precondition: (unit) => unit.status === STATUS.blocked && unit.block?.unlockedAt != null,
  },
  {
    label: 'an in-progress procedure step in the Default Project', project: P_DEFAULT,
    extra: () => ({ procedure: TEST.procedure }),
    unit: (task) => task.procedure.stages[0].steps[0].id,
    precondition: (unit) => unit.status === STATUS.inProgress,
  },
])
for (const kind of BLOCKABLE) {
  test('WLG-ST-02 (' + kind.label + '): wake, ineffective, backoff, strengthened wake, ineffective -> blocked on a projected userFeedback question in that commit with no waking fact (at most one non-waking fact to its manager); one card per stall; answering it unlocks and wakes plainly with count 0', async (t) => {
    const f = await unitWorld(t, { ...kind, label: 'card' })
    if (kind.precondition) assert.ok(kind.precondition(unitOf(f.w, f.id, f.unitId)), 'precondition: the unit is due: ' + json(unitOf(f.w, f.id, f.unitId)))
    const first = await idleTurn(f)
    assert.equal(countOf(f.w, f.unitId), 1)
    await backoffFollowUp(f, 1, first.judgedAt)
    const cardsBefore = f.questions.list().length
    const second = await idleTurn(f)
    assert.equal(GUARD.blockAfter, 2, 'oracle: the second ineffective answer blocks')
    const unit = unitOf(f.w, f.id, f.unitId)
    assert.equal(unit.status, STATUS.blocked, 'blocked at ' + GUARD.blockAfter + ' ineffective answers: ' + json(unit))
    const hook = unit.block?.hook
    assert.equal(hook?.kind, 'userFeedback', 'on a userFeedback hook: ' + json(unit.block))
    assert.ok(typeof hook.question?.question === 'string' && hook.question.question.trim() !== '', 'with a nonblank projected question: ' + json(hook))
    assert.ok(typeof hook.requestId === 'string' && hook.requestId !== '', 'with its requestId: ' + json(hook))
    assert.equal(unit.block.unlockedAt ?? undefined, undefined, 'the question is pending: ' + json(unit.block))
    assert.deepEqual(second.facts.waking, [], 'no waking fact for the blocked unit: ' + json(second.facts.waking))
    assert.ok(second.facts.info.length <= 1, 'at most one non-waking fact: ' + json(second.facts.info))
    for (const { projectId, event } of second.facts.info) assert.deepEqual([projectId, event.wake], [f.w.task(f.id).project_id, false], 'the non-waking fact goes to the owning manager: ' + json(event))
    assert.deepEqual(second.facts.main, [], 'nothing through main\'s enqueueWake')
    const cards = () => f.questions.list().filter((card) => card.cardId === hook.requestId)
    assert.equal(cards().length, 1, 'the card is listed by the feedback provider: ' + json(f.questions.list()))
    assert.equal(cards()[0].projectId, f.project, 'in the owning Project\'s deck')
    assert.equal(f.questions.list().length, cardsBefore + 1, 'one new card')
    // One card per stall: later turn ends and evaluations neither add a card nor replace the pending block.
    const block = structuredClone(unit.block)
    const mark = f.w.mark()
    for (let i = 0; i < 4; i += 1) {
      await turnEnd(f.w, f.project)
      await f.w.tick(TEST.hours)
    }
    assert.deepEqual(unitOf(f.w, f.id, f.unitId).block, block, 'the pending block is kept as it was')
    assert.equal(f.questions.list().length, cardsBefore + 1, 'no second card: ' + json(f.questions.list()))
    assert.deepEqual(factsFor(f.w, mark, f.id).waking, [], 'no waking fact while the question is pending')
    // The owner answers: an ordinary unlocked block that wakes the manager, with the stall reset.
    const answered = f.w.mark()
    await f.questions.onAnswer({ cardId: hook.requestId, questionId: hook.requestId, selected: [TEST.answer] })
    await f.w.flush()
    await f.w.tick()
    assert.ok(unitOf(f.w, f.id, f.unitId).block?.unlockedAt != null, 'the answer unlocks the block: ' + json(unitOf(f.w, f.id, f.unitId).block))
    const woken = factsFor(f.w, answered, f.id).waking
    assert.ok(woken.length >= 1 && woken.every(({ projectId }) => projectId === f.project), 'the unlocked unit wakes its manager: ' + json(f.w.since(answered).projectCalls))
    assert.equal(countOf(f.w, f.unitId), 0, 'stall count back at 0: ' + json(stallOf(f.w, f.unitId)))
    const texts = handedFor(f.w, answered, f.id)
    assert.ok(texts.length >= 1, 'precondition: core admitted the unlocked wake')
    assert.deepEqual(texts.flatMap(stillLines), [], 'the first wake after the answer has no strengthened line: ' + json(texts))
    assert.equal(f.questions.list().filter((card) => card.cardId === hook.requestId).length, 0, 'the answered card leaves the deck')
  })
}

test('WLG-ST-03 (Default Project): an unarmed watching task in main\'s lane cannot be blocked: it backs off 5, 10 and 20 minutes (strengthened, no question card), after ' + GUARD.maxIneffective + ' ineffective answers it is not followed up again, stays watching with no card; a change (attaching a session) resumes its follow-up', async (t) => {
  const w = await openTb2b(t)
  const questions = feedbackProvider(t, w)
  const mark = w.mark()
  const { result } = await w.store.change((doc) => {
    const seeded = seedLegacyWatching(doc, { ...WORK_BRIEF, title: TB2B.title('wlg unarmed watching') }, { at: w.now(), newId: w.newId, maxOpen: TB2B.caps.openTasks })
    return { doc: seeded.doc, task: seeded.task }
  })
  const id = result.task.id
  await w.tick()
  assert.deepEqual([w.task(id).kind, w.task(id).status, w.task(id).watch?.state === 'armed'], ['watching', STATUS.watching, false], 'precondition: an unarmed watching task')
  const first = handedFor(w, mark, id)
  assert.equal(first.length, 1, 'precondition: its first wake was admitted: ' + json(w.since(mark).projectHanded))
  const f = { w, id, unitId: id, project: P_DEFAULT }
  for (let n = 1; n < GUARD.maxIneffective; n += 1) {
    const turn = await idleTurn(f)
    assert.equal(countOf(w, id), n, 'ineffective answer ' + n)
    assert.deepEqual(turn.facts.waking, [], 'no follow-up at the judging turn end ' + n)
    const text = await backoffFollowUp(f, n, turn.judgedAt)
    const lines = stillLines(text)
    assert.equal(lines.length, 1, 'strengthened after ' + n + ': ' + text)
    assert.ok(!lines[0].includes(STILL.card), 'no question card is promised for a unit that cannot be blocked: ' + lines[0])
    assert.deepEqual(optionLines(text), optionLines(first[0]), 'only the currently valid options: ' + text)
  }
  const last = await idleTurn(f)
  assert.equal(countOf(w, id), GUARD.maxIneffective, 'the hard cap')
  assert.deepEqual(last.facts.waking, [], 'no follow-up at the capping turn end')
  const capped = w.mark()
  for (let i = 0; i < 4; i += 1) {
    await turnEnd(w, P_DEFAULT)
    await w.tick(TEST.hours)
  }
  assert.deepEqual(factsFor(w, capped, id).waking, [], 'no further follow-up after the cap: ' + json(w.since(capped).projectCalls))
  assert.deepEqual([w.task(id).status, w.task(id).block], [STATUS.watching, undefined], 'still watching, never blocked')
  assert.deepEqual(questions.list(), [], 'no card for a watching task')
  await w.attach(id, TB2B.worker('wlg-st-03'))
  assert.equal(countOf(w, id), 0, 'the change resets the stall')
  const resumed = w.mark()
  await turnEnd(w, P_DEFAULT)
  assert.equal(factsFor(w, resumed, id).waking.length, 1, 'the changed task is followed up again: ' + json(w.since(resumed).projectCalls))
})

test('WLG-EP-03 (Default Project): a running attached session keeps the task quiet: no wake and no stall over many turn ends', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest wlg running')
  await w.attach(id, { state: SESSION_STATE.running })
  const mark = w.notices.length
  for (let i = 0; i < 4; i += 1) {
    await w.stop()
    await w.tick(TEST.hours)
  }
  assert.deepEqual(w.wakesOf(id, mark), [], 'no wake while its session runs')
  assert.equal(w.doc().wakes?.[id]?.stall, undefined, 'no stall while its session runs: ' + json(w.doc().wakes?.[id]))
})

test('WLG-REG-01 (Default Project, the reported loop): the owner said "hold off" and main\'s turns keep ending without touching the task: exactly two waking facts (the first wake and one strengthened wake), then the task is blocked on one card and no waking fact follows over 30 turn ends and clock advances', async (t) => {
  const w = await openTb2b(t)
  const questions = feedbackProvider(t, w)
  const mark = w.mark()
  const id = await w.add(P_DEFAULT, TB2B.title('wlg hold off'))
  await w.tick()
  for (let i = 0; i < 30; i += 1) {
    await turnEnd(w, P_DEFAULT)
    await w.tick(10 * 60_000)
  }
  const { waking, main } = factsFor(w, mark, id)
  assert.equal(waking.length, 2, 'bounded: the first wake and one strengthened wake: ' + json(waking.map(({ event }) => event.key)))
  assert.deepEqual(main, [], 'never through main\'s enqueueWake')
  const texts = handedFor(w, mark, id)
  assert.deepEqual(texts.map((text) => stillLines(text).length), [0, 1], 'the second wake is the strengthened one: ' + json(texts))
  const task = w.task(id)
  assert.deepEqual([task.status, task.block?.hook?.kind], [STATUS.blocked, 'userFeedback'], 'blocked on an owner question: ' + json(task))
  assert.equal(questions.list().filter((card) => card.cardId === task.block.hook.requestId).length, 1, 'one card')
  assert.equal(questions.list().length, 1, 'and no other card')
})

/** The guide section a registration registers (a fake prompt registry; no live context is assembled). */
function sectionOf(register) {
  const sections = []
  const agentCtx = {
    systemPrompt: { section: ({ text }) => sections.push(text), context: () => {}, getSectionOrder: () => 0 },
    on: () => {}, logger: () => ({ warn: () => {} }),
  }
  register(agentCtx)
  assert.equal(sections.length, 1, 'one guide section')
  return String(sections[0])
}
const GUIDES = Object.freeze([
  ['the main board guide (registerPrompt)', () => sectionOf((ctx) => registerPrompt(ctx, { session: { snapshotEvents: () => [] } }, { read: () => emptyDoc() }))],
  ['the Project guide (registerProjectPrompt)', () => sectionOf((ctx) => registerProjectPrompt(ctx, { read: () => ({}) }, { projectId: A }))],
])
for (const [label, read] of GUIDES) {
  test('WLG-PROMPT-01: ' + label + ' carries the rule: when the owner says to wait / hold off on a task, or the manager decides not to act on it this turn, set it blocked with a hook (userFeedback, time or dependency) before ending the turn', () => {
    const text = read()
    const lines = text.split('\n').filter((line) => line.toLowerCase().includes(RULE.trigger))
    assert.ok(lines.length >= 1, 'a line names "' + RULE.trigger + '": ' + text)
    const rule = lines.find((line) => line.includes(RULE.status) && line.includes(RULE.when))
    assert.ok(rule, 'the hold-off line says "' + RULE.status + '" and "' + RULE.when + '": ' + json(lines))
    for (const hook of RULE.hooks) assert.ok(rule.includes(hook), 'the rule names the ' + hook + ' hook: ' + rule)
    assert.ok(/not to act|decide/i.test(rule), 'the rule also covers deciding not to act on it this turn: ' + rule)
  })
}

// ------------------------------------------------------------------------------- review regressions (the lead, 2026-12-20)

/** Main's Session id in the lane world. */
const LANE_MAIN = () => LANE_DATA.main
/** Test data: the owner typing in main (DSH's typed message: source kind user), which lifts main's Stop pause. */
const ownerMessage = () => ({ id: 'fbtest-wlg-owner-' + Math.random().toString(36).slice(2), role: 'user', content: [{ type: 'text', text: 'fbtest wlg owner words' }], source: { kind: LANE.ownerKind } })
/** The lane world's stored stall count of a unit. */
const storedCount = (w, unitId) => w.domain.stored().wakes?.[unitId]?.stall?.count ?? 0
/** Waking main events about id since mark (the lane world). */
const mainWaking = (w, mark, id) => w.since(mark).mainAbout(id).filter((event) => event.wake === true)
/** One main turn that admits main's handable records and then ends with outcome (core's fact, the outcome replaced). */
async function mainTurnEndingWith(w, outcome) {
  const fact = await w.core.mainTurnFact()
  assert.ok(fact.admitted.length >= 1, 'precondition: the turn admitted the wake: ' + json(fact))
  w.core.emitMain({ ...fact, outcome })
  await settle()
}

for (const [row, outcome, lift] of [['WLG-RG-01', LANE.outcome.stopped, true], ['WLG-RG-02', LANE.outcome.interrupted, false], ['WLG-RG-02', LANE.outcome.teardown, false]]) {
  test(row + ' (review 1, main): a wake admitted into a main turn that ends ' + outcome + ' is not counted: ' + (lift ? 'after the owner\'s message to main lifts the pause, ' : '') + 'main\'s next completed turn follows the task up normally and its stall count stays 0', async (t) => {
    const w = await laneWorld(t)
    const c = await w.add('C wlg ' + outcome, {}, { ownSession: false })
    await mainTurnEndingWith(w, outcome)
    assert.equal(storedCount(w, c), 0, 'the ' + outcome + ' turn judged nothing')
    if (lift) {
      assert.ok((await w.board()).paused, 'precondition: main\'s Stop pauses the board')
      await w.say(LANE_MAIN(w), ownerMessage())
      assert.equal((await w.board()).paused ?? null, null, 'precondition: the owner\'s message to main lifts the pause')
    }
    const mark = w.mark()
    await w.mainTurn()
    assert.equal(storedCount(w, c), 0, 'the next completed turn does not judge the unanswered wake')
    assert.equal(mainWaking(w, mark, c).length, 1, 'it wakes normally at that completed turn: ' + json(w.since(mark).mainEvents))
  })
}

/** One turn end fact of the tb2b world's lane (sessionId, seq, outcome, projectId), then the host's draining evaluations. */
async function laneTurnEnd(w, fact) {
  w.advance(30_000)
  await w.scheduler.evaluate(fact)
  await w.tick()
}
test('WLG-RG-03 (review 1, Project lane): a wake admitted into a Project session turn that ends stopped (projectId set) is not counted: the Project\'s next completed turn follows the task up and the stall count stays 0', async (t) => {
  const f = await unitWorld(t, { project: A, label: 'project stop' })
  const sessionId = TB2B.project.a.sessionId
  await laneTurnEnd(f.w, { sessionId, seq: 1, outcome: LANE.outcome.stopped, projectId: A })
  assert.equal(countOf(f.w, f.unitId), 0, 'the stopped Project turn judged nothing')
  const mark = f.w.mark()
  await laneTurnEnd(f.w, { sessionId, seq: 2, outcome: 'completed', projectId: A })
  assert.equal(countOf(f.w, f.unitId), 0, 'the next completed Project turn does not judge the unanswered wake')
  const { waking } = factsFor(f.w, mark, f.id)
  assert.equal(waking.length, 1, 'it is followed up normally on its Project lane: ' + json(f.w.since(mark).projectCalls))
  assert.equal(waking[0].projectId, A)
})

test('WLG-RG-04 (review 2, restart): step S1 stalled and backing off, sibling step S2 woken and admitted; after a restart over the same store, non-turn evaluations inside S1\'s backoff queue at most the restart\'s one recovery follow-up, for S2 only, never repeated and never for S1; the next completed stop still does not follow S1 up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const newId = ids()
  let doc = addTasks(emptyDoc(), { tasks: [{ ...WORK_BRIEF, title: 'fbtest wlg siblings', status: STATUS.inProgress, procedure: { name: 'fbtest wlg two steps', stages: [{ steps: [{ name: 'S1' }, { name: 'S2' }] }] } }] }, SEAM_START, newId).doc
  const task = doc.tasks[0]
  const [s1, s2] = task.procedure.stages[0].steps.map(({ id }) => id)
  const worker = 's-fbtest-wlg-s2'
  doc = attach(doc, { taskId: task.id, targetId: 't-fbtest-wlg', endpointEpoch: 1, sessionId: worker, title: '', stepId: s2 }, { at: SEAM_START, newId }).doc
  const states = { [worker]: SESSION_STATE.running }
  const f = boardScheduler(t, doc, { newId, states })
  const names = (text, stepId) => String(text).split('\n').some((line) => line.trim().startsWith('· step ' + stepId))
  await f.evaluate('s1')
  assert.ok(f.notices.some((n) => names(n.text, s1)) && !f.notices.some((n) => names(n.text, s2)), 'precondition: S1 woke, S2 (running) did not: ' + json(f.notices.map((n) => n.text)))
  f.advance(30_000)
  await f.evaluate('s2')
  const stall = () => f.store.read().wakes?.[s1]?.stall
  assert.equal(stall()?.count, 1, 'precondition: S1 stalled: ' + json(f.store.read().wakes?.[s1]))
  const judgedAt = f.now()
  states[worker] = SESSION_STATE.idle
  await f.evaluate()
  assert.ok(f.notices.some((n) => names(n.text, s2)), 'precondition: S2 woke once its worker went idle: ' + json(f.notices.map((n) => n.text)))
  f.restart()
  const mark = f.notices.length
  const ofTask = () => f.notices.slice(mark).filter((n) => n.text.includes(task.id)).map((n) => n.text)
  f.advance(30_000)
  await f.evaluate()
  const recovered = ofTask()
  assert.ok(recovered.length <= 1, 'at most the restart\'s one recovery follow-up: ' + json(recovered))
  for (let i = 0; i < 6; i += 1) {
    f.advance(30_000)
    await f.evaluate()
  }
  assert.ok(f.now() < judgedAt + delayAfter(1), 'test data: still inside S1\'s backoff')
  assert.deepEqual(ofTask(), recovered, 'later non-turn evaluations after the restart queue nothing more for the task')
  assert.ok(!recovered.some((text) => names(text, s1)), 'nothing for the stalled S1: ' + json(recovered))
  f.advance(30_000)
  await f.evaluate('s3')
  assert.ok(!ofTask().some((text) => names(text, s1)), 'S1 still backs off at the completed stop: ' + json(ofTask()))
  assert.equal(stall()?.count, 1, 'S1 keeps its one ineffective answer')
})

test('WLG-RG-04b (review 2, restart): an admission inherited from before a restart (main\'s wake of a Default task, then a new board over the same stored document) is not judged at the first completed turn after it: with the lane holding the restart\'s new follow-up unadmitted, that turn end leaves the stall count at 0; released, the follow-up reaches main', async (t) => {
  const newId = ids()
  const first = await openTb2b(t, { newId })
  const id = await first.add(P_DEFAULT, TB2B.title('wlg inherited admission'))
  await first.tick()
  assert.equal(typeof first.doc().wakes[id]?.admission, 'number', 'precondition: the wake was admitted before the restart: ' + json(first.doc().wakes[id]))
  const snap = first.snapshot()
  first.dispose()
  // The lane is held so that no wake is admitted after the restart: a follow-up admitted then is a new admission, which
  // the next completed turn does judge (WLG-RG-04); this row is about the inherited one alone.
  const w = await openTb2b(t, { doc: snap, newId, holdProjects: [P_DEFAULT] })
  await w.tick()
  const mark = w.mark()
  await turnEnd(w, P_DEFAULT)
  assert.equal(countOf(w, id), 0, 'the inherited admission is not judged: ' + json(w.doc().wakes[id]))
  w.holdProject(P_DEFAULT, false)
  await w.tick()
  assert.ok(handedFor(w, mark, id).length >= 1, 'once the lane is released the task\'s follow-up reaches main: ' + json(w.since(mark).projectHanded))
})

test('WLG-RG-05 (review 3): while main\'s Stop pauses the board, a stalled task\'s elapsed backoff queues no waking fact; once the owner\'s message lifts the pause, its one follow-up is queued', async (t) => {
  const w = await laneWorld(t)
  const c = await w.add('C wlg paused backoff', {}, { ownSession: false })
  await w.mainTurn()
  assert.equal(storedCount(w, c), 1, 'precondition: main\'s completed turn answered C\'s wake without a change')
  await w.mainTurn(LANE.outcome.stopped)
  assert.ok((await w.board()).paused, 'precondition: main\'s Stop pauses the board')
  const mark = w.mark()
  await w.advance(delayAfter(1) + 1_000)
  await w.advance(TEST.hours)
  assert.deepEqual(mainWaking(w, mark, c), [], 'no waking fact while paused, although the backoff elapsed')
  await w.say(LANE_MAIN(w), ownerMessage())
  await w.advance(1_000)
  assert.equal((await w.board()).paused ?? null, null, 'precondition: lifted')
  assert.equal(mainWaking(w, mark, c).length, 1, 'one follow-up once the pause lifts: ' + json(w.since(mark).mainEvents))
})

/**
 * Review 4 (the lead, 2026-12-20): the standing owner instructions (Send back feedback, a Reopen instruction) and the
 * model-facing notice wording the card must never carry instead of the owner's own words.
 */
const INSTRUCTED = Object.freeze([
  {
    row: 'WLG-RG-06', label: 'sent back with feedback', words: 'fbtest redo the totals with the March figures',
    notice: Object.freeze(['Task board:', 'Review sent back']),
    async instruct(w, id, words) { const out = await w.sendBack(id, await w.fileReview(id), words); assert.equal(out?.ok, true, 'precondition: sent back: ' + json(out)) },
  },
  {
    row: 'WLG-RG-07', label: 'closed by the owner (Drop) and reopened with an instruction', words: 'fbtest reopen it and add the April sheet',
    notice: Object.freeze(['Task board:', 'The owner\'s instruction (their words, quoted)']),
    async instruct(w, id, words) {
      const dropped = await w.drop(id)
      assert.equal(dropped?.ok, true, 'precondition: closed: ' + json(dropped))
      await w.tick()
      const out = await w.reopen(id, words)
      assert.equal(out?.ok, true, 'precondition: reopened: ' + json(out))
      assert.equal(w.task(id).status, STATUS.inProgress, 'precondition: reopened in_progress')
    },
  },
])
for (const { row, label, words, notice, instruct } of INSTRUCTED) {
  test(row + ' (review 4): a Default task ' + label + ' that main keeps not handling is auto-blocked on a card whose question quotes the owner\'s own words only, never the notice wording (' + notice.join(', ') + ')', async (t) => {
    const w = await openTb2b(t)
    const questions = feedbackProvider(t, w)
    const id = await w.add(P_DEFAULT, TB2B.title('wlg ' + label))
    await instruct(w, id, words)
    await w.tick()
    const f = { w, id, unitId: id, project: P_DEFAULT }
    const first = await idleTurn(f)
    assert.equal(countOf(w, id), 1, 'precondition: the instruction\'s wake was answered without a change')
    await backoffFollowUp(f, 1, first.judgedAt)
    await idleTurn(f)
    const hook = w.task(id).block?.hook
    assert.deepEqual([w.task(id).status, hook?.kind], [STATUS.blocked, 'userFeedback'], 'precondition: auto-blocked: ' + json(w.task(id)))
    const question = String(hook.question?.question)
    assert.ok(question.includes(words), 'the card\'s question quotes the owner\'s words: ' + question)
    for (const part of notice) assert.ok(!question.includes(part), 'the card never carries the notice wording ' + json(part) + ': ' + question)
    assert.equal(questions.list().filter((card) => card.cardId === hook.requestId).length, 1, 'the card is listed')
  })
}

// ------------------------------------------------- FIX-WAKELOOP M1/M2 regressions (the lead's review, 2026-12-20)

/** Test data: the owner's Reopen instruction on a running procedure's task. */
const REOPEN_WORDS = 'fbtest wlg reopen and finish S1 first'
/** M1 oracle: the moves legal for a running procedure's own task, and the ones it must never be offered. */
const PARENT = Object.freeze({
  step: 'taskboard_step', start: 'taskboard_task {action: "start", taskId}', drop: 'status "dropped"',
  never: Object.freeze(['status "blocked"', '"awaiting_review"', 'status "done"']),
  stops: 'stops',
  /** M1-R1: wording that operates an existing step session, illegal while no session works on the step. */
  unstaffedNever: Object.freeze(['prompt a step\'s session', 'prompt session', 'prompt its session', 'taskboard_step redo']),
})
/** The entry of taskId in a presented notice: its "- Task <id>" line and the indented lines under it. */
function entryOf(text, taskId) {
  const lines = String(text).split('\n')
  const start = lines.findIndex((line) => line.startsWith('- ') && line.includes(taskId))
  if (start < 0) return ''
  const end = lines.findIndex((line, i) => i > start && !/^\s/.test(line))
  return lines.slice(start, end < 0 ? undefined : end).join('\n')
}

test('WLG-M1-01 (Default Project, procedure parent): a running procedure\'s task the owner closed and reopened with an instruction, answered by main\'s completed turn without a change (count 1), is followed up once its backoff passes with the instruction repeated, the strengthened line with its count, and only the moves legal for it (step work, dropping the whole task; never blocked, awaiting_review or done, no promised question card); a second ineffective answer never blocks the parent', async (t) => {
  const w = await openTb2b(t)
  const questions = feedbackProvider(t, w)
  const id = await w.add(P_DEFAULT, TB2B.title('wlg procedure parent'), { procedure: TEST.procedure })
  await w.tick()
  const dropped = await w.drop(id)
  assert.equal(dropped?.ok, true, 'precondition: the owner closed it: ' + json(dropped))
  await w.tick()
  const reopened = await w.reopen(id, REOPEN_WORDS)
  assert.equal(reopened?.ok, true, 'precondition: the owner reopened it with an instruction: ' + json(reopened))
  await w.tick()
  const steps = () => w.task(id).procedure.stages.flatMap((stage) => stage.steps)
  assert.ok(w.task(id).status === STATUS.inProgress && steps().some((step) => step.status === STATUS.inProgress), 'precondition: a running procedure: ' + json(w.task(id)))
  const f = { w, id, unitId: id, project: P_DEFAULT }
  const first = await idleTurn(f)
  assert.equal(countOf(w, id), 1, 'the task-level unit counts one ineffective answer: ' + json(w.doc().wakes[id]))
  const text = await backoffFollowUp(f, 1, first.judgedAt)
  // (a) the standing instruction is still repeated.
  assert.ok(text.includes(REOPEN_WORDS), '(a) the follow-up repeats the owner\'s instruction: ' + text)
  // (b) the strengthened line with its count, in the parent's own entry.
  const entry = entryOf(text, id)
  const lines = stillLines(entry)
  assert.equal(lines.length, 1, '(b) the parent\'s entry carries one strengthened line: ' + text)
  assert.ok(lines[0].includes(' ' + GUARD.promptAfter + ' turn'), '(b) the line names the count ' + GUARD.promptAfter + ': ' + lines[0])
  // (c) only the moves legal for a running procedure's task.
  const options = optionLines(entry)
  assert.ok(options.length >= 2, '(c) the entry lists its options: ' + entry)
  assert.ok(options.some((line) => line.includes(PARENT.step) && line.includes(PARENT.start)), '(c) step work is offered (taskboard_step, its task session\'s start): ' + json(options))
  assert.ok(options.some((line) => line.includes(PARENT.drop)), '(c) dropping the whole task is offered: ' + json(options))
  for (const move of PARENT.never) assert.ok(!entry.includes(move), '(c) the parent is never offered ' + move + ': ' + entry)
  assert.ok(!lines[0].includes(STILL.card) && !lines[0].includes(STILL.hook), '(c) no promised self-block on a question card: ' + lines[0])
  assert.ok(lines[0].includes(PARENT.stops), '(c) it says the board wakes less often and then stops: ' + lines[0])
  // (d) M1-R1: every current step is unstaffed (no session), so nothing may suggest prompting a step's session.
  assert.ok(entry.includes('no session'), 'precondition: its current step has no session: ' + entry)
  for (const bad of PARENT.unstaffedNever) assert.ok(!entry.includes(bad), '(d) an unstaffed step is never offered ' + json(bad) + ': ' + entry)
  // The parent cannot be blocked: a second ineffective answer leaves it unblocked with no card.
  const second = await idleTurn(f)
  assert.equal(countOf(w, id), GUARD.blockAfter, 'precondition: the parent\'s second ineffective answer: ' + json(w.doc().wakes[id]))
  const parentBlocked = () => w.task(id).status === STATUS.blocked || w.task(id).block !== undefined
  assert.ok(!parentBlocked(), 'the board never blocks the procedure\'s task itself: ' + json(w.task(id)))
  assert.deepEqual(questions.list(), [], 'no stall question card for the parent: ' + json(questions.list()))
  assert.ok(!second.facts.info.some(({ event }) => JSON.stringify(event).includes('itself')), 'no "the board blocked it" notice: ' + json(second.facts.info))
  await w.tick(delayAfter(GUARD.blockAfter) + 1)
  assert.ok(!parentBlocked(), 'still not blocked once its next backoff passed: ' + json(w.task(id)))
  assert.deepEqual(questions.list(), [], 'and still no card')
})

// M1 audit: the strengthened wake offers only the operations legal now for each due step. A resolved step block
// (block.unlockedAt set, still blocked) with no session must not send Fishball to "prompt its session". The audit
// framed this on the parent (in_progress) of a running procedure, but the board derives a task blocked while any
// current step is blocked (TBPS-DT-02), and a reopen resets the steps, so that parent state never exists; the same
// step options are rendered on the step unit's own strengthened wake (and inlined "On step ..." in the parent's), so
// the row drives that reachable wake.
/** Oracle (PS1-WORKER, 2026-12-22): a manager staffs a step by its task's own session, and never prompts a work session. */
const STAFF_STEP = Object.freeze({
  lead: 'start its task session with taskboard_task {action: "start", taskId}',
  attach: 'taskboard_attach',
  promptAny: /prompt (its|a step's) session/,
})
/** The start of the task's own session is offered on the step (the options of a strengthened entry). */
function assertStaffOffered(options) {
  assert.ok(options.some((line) => line.includes(STAFF_STEP.lead)), 'the start of its task session is offered: ' + json(options))
}
/** A step that already has a session: an attach is refused STEP_ALREADY_STAFFED, so none is offered. */
function assertAttachNotOffered(options) {
  assert.ok(!options.some((line) => line.includes(STAFF_STEP.attach)), 'an attach of an existing session to a staffed step is never offered: ' + json(options))
}
/** A manager is never sent to prompt a session (the M1-R1 wordings and any "prompt its / a step's session"). */
function assertNoSessionPrompt(entry) {
  for (const bad of PARENT.unstaffedNever) assert.ok(!entry.includes(bad), 'a manager is never offered ' + json(bad) + ': ' + entry)
  assert.doesNotMatch(entry, STAFF_STEP.promptAny, 'a manager is never offered prompting a session')
}
/** The partitions: the resolved-but-blocked step has no session, or one idle (neither running nor waiting) session. */
const RESOLVED_STEP = Object.freeze([
  Object.freeze({ label: 'no session', worker: undefined, line: 'no session', staffed: false }),
  Object.freeze({ label: 'one idle attached session', worker: TB2B.worker('wlg-m1-02'), line: 'session ' + TB2B.worker('wlg-m1-02'), staffed: true }),
])
for (const kind of RESOLVED_STEP) {
  test('WLG-M1-02 (Default Project, procedure step, ' + kind.label + '): a step blocked on a time hook that resolved (unlockedAt set, still blocked), answered by main\'s completed turn without a change, is followed up strengthened with only the moves legal now: ' + 'its task session\'s start, never prompting a work session' + (kind.staffed ? ', never an attach (refused STEP_ALREADY_STAFFED)' : ''), async (t) => {
    const w = await openTb2b(t)
    const id = await w.add(P_DEFAULT, TB2B.title('wlg resolved step ' + kind.label), { procedure: TEST.procedure })
    await w.tick()
    const stepId = w.task(id).procedure.stages[0].steps[0].id
    if (kind.worker) await w.attach(id, kind.worker, { stepId })
    await w.step({ taskId: id, stepId, action: 'block', block: { reason: 'fbtest wait a minute', hook: { kind: 'time', at: new Date(w.now() + TEST.hookMs).toISOString() } } })
    await w.tick(TEST.hookMs + 1)
    const step = unitOf(w, id, stepId)
    assert.ok(step.status === STATUS.blocked && step.block?.unlockedAt != null, 'precondition: the step block resolved and the step is still blocked: ' + json(step))
    const f = { w, id, unitId: stepId, project: P_DEFAULT }
    const first = await idleTurn(f)
    assert.equal(countOf(w, stepId), GUARD.promptAfter, 'precondition: one ineffective answer: ' + json(stallOf(w, stepId)))
    const entry = entryOf(await backoffFollowUp(f, 1, first.judgedAt), id)
    assert.equal(stillLines(entry).length, 1, 'precondition: the strengthened wake: ' + entry)
    assert.ok(entry.includes('(blocked): ' + kind.line), 'precondition: the step line shows ' + json(kind.line) + ': ' + entry)
    const options = optionLines(entry)
    assertStaffOffered(options)
    assertNoSessionPrompt(entry)
    if (kind.staffed) assertAttachNotOffered(options)
  })
}

// The audit's own subject: the parent's strengthened entry. The store re-derives an in_progress procedure task to
// blocked as soon as a current step is blocked (see WLG-M1-02's note), so no board reaches this parent; the row
// hands the exported renderer (procedureStallEntry, as the board context calls it) a hand-built parent and so
// guards the renderer itself.
test('WLG-M1-03 (renderer, procedure parent): the strengthened entry of an in_progress parent whose current step is blocked on a resolved hook (unlockedAt set) with no session offers its task session\'s start on that step and never prompting its session', () => {
  const added = addTasks(emptyDoc(), { tasks: [{ ...WORK_BRIEF, title: 'fbtest wlg resolved parent', status: STATUS.inProgress, procedure: TEST.procedure }] }, SEAM_START, ids())
  const task = added.doc.tasks.find(({ id }) => id === added.created[0].id)
  const resolved = { id: 'block:fbtest-wlg-m1-03', reason: 'fbtest wait a minute', hook: { kind: 'time', at: SEAM_START }, unlockedAt: SEAM_START + 1, resolution: { kind: 'time', at: SEAM_START + 1 } }
  const [current, ...later] = task.procedure.stages
  const parent = { ...task, procedure: { ...task.procedure, stages: [{ ...current, steps: current.steps.map((step) => ({ ...step, status: STATUS.blocked, block: resolved })) }, ...later] } }
  const entry = procedureStallEntry({ task: parent, sessions: [], now: SEAM_START + TEST.hookMs, stall: { count: GUARD.promptAfter } })
  assert.equal(typeof entry, 'string', 'precondition: a strengthened parent renders an entry: ' + json(entry))
  assert.equal(stillLines(entry).length, 1, 'precondition: the strengthened line: ' + entry)
  assert.ok(entry.includes('(blocked): no session'), 'precondition: the step line shows it blocked with no session: ' + entry)
  assertStaffOffered(optionLines(entry))
  assertNoSessionPrompt(entry)
})

/** Test data: a main turn-end seq above every turn end the world's own stop() numbered; the clock's timer steps (ms). */
const RACE = Object.freeze({ seq: 1_000, gap: 60_000, step: 10_000, window: 40 })
/**
 * M2 harness: node's mock timers stand for the scheduler's setTimeout, so its timers run only when the test ticks them;
 * w.advance moves the board clock alone. Answers every delay armed through setTimeout from then on.
 */
function mockedTimers(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const delays = []
  const mocked = globalThis.setTimeout
  globalThis.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return mocked(fn, ms, ...rest) }
  t.after(() => { globalThis.setTimeout = mocked })
  return delays
}
/** Let ms pass on both clocks in steps, running only the timers that fall due (no evaluation of the test's own). */
async function elapse(t, w, ms) {
  for (let left = ms; left > 0; left -= RACE.step) {
    const step = Math.min(left, RACE.step)
    w.advance(step)
    t.mock.timers.tick(step)
    await w.flush()
  }
}
/** One Default task woken, admitted and answered by main's completed turn without a change; answers its due time. */
async function stalledDefault(w, label) {
  const id = await w.add(P_DEFAULT, TB2B.title('wlg ' + label))
  await w.tick()
  const f = { w, id, unitId: id, project: P_DEFAULT }
  const { judgedAt } = await idleTurn(f)
  assert.equal(countOf(w, id), 1, 'precondition: ' + label + ' backs off: ' + json(w.doc().wakes[id]))
  const due = judgedAt + delayAfter(1)
  const stall = stallOf(w, id)
  if (stall?.dueAt !== undefined) assert.equal(stall.dueAt, due, 'precondition: ' + label + '\'s deadline: ' + json(stall))
  return { ...f, due }
}
/**
 * The race's interleaving: the board clock moves by ms right after the store's next commit settles, i.e. after a turn
 * end's derive read the clock and before that evaluation reschedules the timer (wall time passing during its awaits).
 */
function advanceAfterNextCommit(w, ms) {
  let armed = true
  const stop = w.store.onChange(() => {
    if (!armed) return
    armed = false
    w.advance(ms)
  })
  return () => { stop?.(); return !armed }
}
/** The zero-delay timers armed since index mark. */
const zeroDelays = (delays, mark) => delays.slice(mark).filter((ms) => ms === 0 || ms === undefined).length

test('WLG-M2-01 (Default Project, deadline across a reschedule): A and B back off with different deadlines; the clock passes A\'s deadline before A\'s timer ran and a main turn-end fact reschedules: A\'s follow-up is still queued by the scheduler\'s own timer with no other event, B is not followed up before its deadline and is after it', async (t) => {
  mockedTimers(t)
  const w = await openTb2b(t)
  const a = await stalledDefault(w, 'deadline A')
  await w.tick(RACE.gap)
  const b = await stalledDefault(w, 'deadline B')
  assert.ok(b.due > a.due, 'test data: B is due later than A: ' + json([a.due, b.due]))
  const mark = w.mark()
  // The race: a main turn-end fact derives 1 ms before A's deadline, the clock passes the deadline before that
  // evaluation reschedules, and A's pending timer has not run (the mock timers stand still).
  w.advance(a.due - 1 - w.now())
  // A third task woken and admitted now gives that turn end something to judge, so its derive commits.
  const c = await w.add(P_DEFAULT, TB2B.title('wlg deadline C'))
  await w.flush()
  assert.equal(handedFor(w, mark, c).length, 1, 'precondition: C\'s wake was admitted: ' + json(w.since(mark).projectHanded))
  const moved = advanceAfterNextCommit(w, 2)
  await w.scheduler.evaluate({ sessionId: TB2B.main, seq: RACE.seq, outcome: LANE.outcome.completed })
  assert.equal(moved(), true, 'precondition: the turn end committed (its derive ran) and the clock moved after it')
  await w.flush()
  assert.ok(w.now() > a.due, 'test data: A\'s deadline passed during the reschedule: ' + json([w.now(), a.due]))
  assert.deepEqual(factsFor(w, mark, a.id).waking, [], 'precondition: the turn end (derived before the deadline) did not follow A up itself')
  await elapse(t, w, 1)
  assert.equal(factsFor(w, mark, a.id).waking.length, 1, 'A\'s follow-up was queued by the pending timer: ' + json(w.since(mark).projectCalls))
  assert.ok(w.now() < b.due, 'test data: still before B\'s deadline')
  assert.deepEqual(factsFor(w, mark, b.id).waking, [], 'B is not followed up before its deadline')
  await elapse(t, w, b.due - 1 - w.now())
  assert.deepEqual(factsFor(w, mark, b.id).waking, [], 'B is not followed up 1 ms before its deadline')
  await elapse(t, w, 2)
  assert.equal(factsFor(w, mark, b.id).waking.length, 1, 'B is followed up once its deadline passed: ' + json(w.since(mark).projectCalls))
  assert.equal(factsFor(w, mark, a.id).waking.length, 1, 'A was followed up once only')
})

test('WLG-M2-02 (no zero-delay spin while paused): a stalled task whose deadline passes while main\'s Stop pauses the board is not followed up, and over a long window the scheduler arms at most one zero-delay timer', async (t) => {
  const delays = mockedTimers(t)
  const w = await openTb2b(t)
  const a = await stalledDefault(w, 'paused spin')
  await w.scheduler.evaluate({ sessionId: TB2B.main, seq: RACE.seq, outcome: LANE.outcome.stopped })
  await w.flush()
  assert.ok(w.doc().paused, 'precondition: main\'s Stop pauses the board: ' + json(w.doc().paused))
  const mark = w.mark()
  const armed = delays.length
  w.advance(a.due + 1 - w.now())
  for (let i = 0; i < RACE.window; i += 1) await elapse(t, w, RACE.step)
  assert.deepEqual(factsFor(w, mark, a.id).waking, [], 'no follow-up while paused')
  assert.ok(zeroDelays(delays, armed) <= 1, 'no zero-delay re-arming while paused: ' + json(delays.slice(armed)))
})

test('WLG-M2-03 (no zero-delay spin at the hard cap): an unarmed watching task at ' + GUARD.maxIneffective + ' ineffective answers is not followed up, and over a long window the scheduler arms at most one zero-delay timer', async (t) => {
  const delays = mockedTimers(t)
  const w = await openTb2b(t)
  const { result } = await w.store.change((doc) => {
    const seeded = seedLegacyWatching(doc, { ...WORK_BRIEF, title: TB2B.title('wlg capped spin') }, { at: w.now(), newId: w.newId, maxOpen: TB2B.caps.openTasks })
    return { doc: seeded.doc, task: seeded.task }
  })
  const id = result.task.id
  await w.tick()
  const f = { w, id, unitId: id, project: P_DEFAULT }
  for (let n = 1; n < GUARD.maxIneffective; n += 1) {
    const turn = await idleTurn(f)
    await backoffFollowUp(f, n, turn.judgedAt)
  }
  await idleTurn(f)
  assert.equal(countOf(w, id), GUARD.maxIneffective, 'precondition: the hard cap')
  const mark = w.mark()
  const armed = delays.length
  for (let i = 0; i < RACE.window; i += 1) await elapse(t, w, RACE.step)
  w.advance(TEST.hours)
  for (let i = 0; i < RACE.window; i += 1) await elapse(t, w, RACE.step)
  assert.deepEqual(factsFor(w, mark, id).waking, [], 'no follow-up at the cap')
  assert.ok(zeroDelays(delays, armed) <= 1, 'no zero-delay re-arming at the cap: ' + json(delays.slice(armed)))
})

// ------------------------------------------ turns longer than the queue's quiet window (measured, 2026-12-24)

/** Units of one manager lane whose notices the case hands over itself. */
async function longWorld(t, lane, count = 1) {
  const w = await openTb2b(t, { holdProjects: [lane.project] })
  const questions = feedbackProvider(t, w)
  const taskIds = []
  for (let i = 0; i < count; i += 1) taskIds.push(await w.add(lane.project, TB2B.title('wlg long ' + i)))
  await w.tick()
  return { w, questions, taskIds, project: lane.project }
}
/** The waking notices waiting now, which core would hand over. */
const waitingNotices = (f) => [...f.w.projectRecords.values()].filter((record) => !record.handed && record.wake === true && f.w.viewOf().isCurrent(record))
/** What is judged and waits; the tally of how often and when the task was told (lastAt, streak) counts every reading. */
const judgement = (f) => json(Object.values(f.w.doc().wakes).map(({ edge, pendingKey, admission, admittedMark, judgedSeq, stall }) => ({ edge, pendingKey, admission, admittedMark, judgedSeq, stall })))
const read = async (f, record) => { record.handed = 'admitted'; await f.w.viewOf().settle(record, 'admitted'); await f.w.flush() }
/** One lane turn that outlasts the quiet window: core took the waiting notices while it ran; the board hears of its end first. */
async function longTurn(f) {
  const taken = waitingNotices(f)
  for (const record of taken) record.text = f.w.viewOf().present(record, [record]).map((part) => part.text).join('\n')
  await turnEnd(f.w, f.project)
  const judgedAt = f.w.now()
  for (const record of taken) await read(f, record)
  await f.w.tick()
  return { taken, judgedAt }
}
const counts = (f) => f.taskIds.map((id) => countOf(f.w, id))
const statuses = (f) => f.taskIds.map((id) => f.w.task(id).status)
const strengthened = (records) => records.map((record) => stillLines(record.text).length)

for (const lane of LANES) {
  test('WLG-LONG-01 (' + lane.label + '): three tasks and turns that end before the board hears of the reading: end 2 counts 1 for each, the notice read during the backoff does not count, after ' + GUARD.backoff.firstMs + ' ms one strengthened notice each, then the card', async (t) => {
    const f = await longWorld(t, lane, 3)
    const all = (value) => f.taskIds.map(() => value)
    const first = await longTurn(f)
    assert.deepEqual([strengthened(first.taken), counts(f)], [all(0), all(0)], 'the first notice is read after end 1')
    const second = await longTurn(f)
    assert.deepEqual([strengthened(second.taken), counts(f)], [all(0), all(1)], 'end 2 judges the first; the one written before is read too')
    for (let i = 0; i < 3; i += 1) {
      const quiet = await longTurn(f)
      assert.deepEqual([quiet.taken.length, counts(f), statuses(f)], [0, all(1), all(STATUS.inProgress)], 'backing off, end ' + (i + 3))
    }
    await f.w.tick(second.judgedAt + delayAfter(1) - 1 - f.w.now())
    assert.equal(waitingNotices(f).length, 0, 'not 1 ms before the backoff ends')
    await f.w.tick(2)
    assert.equal(waitingNotices(f).length, 3, 'one each after it')
    const third = await longTurn(f)
    assert.deepEqual([strengthened(third.taken), counts(f), statuses(f)], [all(1), all(1), all(STATUS.inProgress)], 'strengthened, read after that end')
    assert.equal(f.questions.list().length, 0, 'no card before it was read')
    await longTurn(f)
    assert.deepEqual([statuses(f), f.questions.list().length], [all(STATUS.blocked), 3], 'the turn that read it changed nothing: one card each')
    for (let i = 0; i < 3; i += 1) { await longTurn(f); await f.w.tick(TEST.hours) }
    assert.deepEqual([waitingNotices(f).length, f.questions.list().length], [0, 3], 'and quiet')
  })

  test('WLG-LONG-02 (' + lane.label + '): a notice replaced at a turn end and not read changes nothing: the next turn judges nothing for it', async (t) => {
    const f = await longWorld(t, lane)
    const [old] = waitingNotices(f)
    await turnEnd(f.w, f.project)
    const before = judgement(f)
    old.handed = 'discarded'
    await f.w.viewOf().settle(old, 'discarded')
    await f.w.flush()
    assert.equal(judgement(f), before)
    assert.equal(waitingNotices(f).length, 1, 'its successor still waits')
    await turnEnd(f.w, f.project)
    assert.deepEqual(counts(f), [0])
  })

  test('WLG-LONG-03 (' + lane.label + '): a notice of an older edge (the task waited and went on since) read late changes nothing', async (t) => {
    const f = await longWorld(t, lane)
    const [id] = f.taskIds
    const [old] = waitingNotices(f)
    await f.w.update({ id, status: STATUS.blocked, block: { reason: 'fbtest later', hook: { kind: 'time', at: new Date(f.w.now() + TEST.hookMs).toISOString() } } })
    await f.w.tick(TEST.hookMs + 1)
    assert.ok(f.w.task(id).block?.unlockedAt, 'precondition: the wait is over')
    assert.equal(waitingNotices(f).length, 1, 'precondition: a notice of the new edge waits')
    const before = judgement(f)
    await read(f, old)
    assert.equal(judgement(f), before)
    await turnEnd(f.w, f.project)
    assert.deepEqual(counts(f), [0])
  })

  test('WLG-LONG-04 (' + lane.label + '): an older notice the board hears of after a newer one was read changes nothing: that turn counts once', async (t) => {
    const f = await longWorld(t, lane)
    const [old] = waitingNotices(f)
    await turnEnd(f.w, f.project)
    const [newer] = waitingNotices(f)
    assert.ok(newer.seq > old.seq, 'precondition')
    await read(f, newer)
    const before = judgement(f)
    await read(f, old)
    assert.equal(judgement(f), before)
    await turnEnd(f.w, f.project)
    assert.deepEqual(counts(f), [1])
  })
}
