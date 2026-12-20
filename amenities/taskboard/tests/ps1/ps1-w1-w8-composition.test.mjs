/**
 * PS1 W1 + W8 real-composition tests (owner decisions 2026-12-19). Written from the requirements only.
 *
 * The board is composed from fishball-taskboard's real service/scheduler/store (../tb2b/world.mjs
 * openTb2b) and its real registered board port (service.taskPort). Real fishball-core wake-queue
 * recipients, task admission and task standing validation are loaded through the workspace package
 * catalogue and the DSH-bound importer, then read the board's real port directly (never a hand-built
 * fake port). Covers:
 * - W1: taskStanding/taskProjectId name the committed Project for open, Default, moved and closed
 *   tasks; real core recipient acceptance and task admission over that real port; closed task-stamped
 *   facts rejected while closed completion/Project-level stamps are accepted.
 * - W8 owner Drop: non-Default Drop addressed to the owning Project lane (never main), Default Drop
 *   resolving p_default to main through real core, one waking ordinary drop notice; interrupted Drop
 *   recovery preserves the Project address and wakes the Project once.
 * - W8 move: old-Project facts withdrawn and never delivered; one destination move fact stamped to the
 *   task and accepted by real core; a post-move follow-up fact also accepted.
 * - B05a (owner decision 2026-12-20): a bound task's own Session ending a turn 'interrupted' gives one
 *   follow-up through enqueueForProject(task.project_id, events, taskId); real core records a non-Default
 *   one on that Project's lane (target kind project, stamp {projectId, taskId}, accepted by that Project's
 *   standing, rejected by main's) and resolves a Default one to main's target (accepted by main).
 *
 * By design there is no give-up/abnormal-exit failure fact (owner decision, 2026-12-20): a task
 * error or abnormal exit takes the board's normal follow-up path, which can wake the task's owner.
 * No failure fact is expected here.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { importBound } from 'fishball-test-helpers/bind'
import { packageByName } from 'fishball-test-helpers/packages'
import { openTb2b, TB2B, STATUS, json } from '../tb2b/world.mjs'
import { ids } from '../unit/scheduler.mjs'

const coreSrc = path.join(packageByName('fishball-core').abs, 'src')
const loadCore = (file) => importBound(path.join(coreSrc, file))
const { createWakeRecipients } = await loadCore('wake-queue/recipients.js')
const { MAIN_TARGET, projectTarget } = await loadCore('wake-queue/store.js')
const { createTaskAdmission, validTaskStanding, TASK_ADMISSION } = await loadCore('task-admission.js')

const A = TB2B.project.a.id
const B = TB2B.project.b.id
const P_DEFAULT = TB2B.defaultProject
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
const eventsOf = (calls) => calls.flatMap((call) => (call.events ?? []).map((event) => ({ call, event })))
const flatten = (calls) => calls.flatMap((call) => (Array.isArray(call) ? call : [call]))
const projectEventsFor = (calls, key) => eventsOf(calls).filter(({ event }) => event.key === key)
const DROP_NOTICE_PREFIX = 'Task board: the owner dropped task '
const dropFactsFor = (calls, taskId) => eventsOf(calls).filter(({ event }) => String(event.summary ?? '').startsWith(DROP_NOTICE_PREFIX + taskId + ' '))

/** Real core recipients over the board's real registered port, with a recording queue/driver. */
function realCore(port) {
  const enqueued = []
  const retired = []
  const activations = []
  const driver = {
    retireDelivery(target, delivery, reason) {
      retired.push({ target, delivery, reason })
      return { pending: [], continuation: false }
    },
  }
  const queue = { async enqueue(records) { enqueued.push(...clone([records].flat())) } }
  const recipients = createWakeRecipients({
    driver, queue, port: () => port,
    activateMain: async () => { activations.push(MAIN_TARGET); return { kind: 'main' } },
    activateProject: async (target) => { activations.push(target); return { kind: 'project', target } },
    archived: () => false,
    logger: { warn() {}, error() {}, info() {}, debug() {} },
  })
  async function enqueue(projectId, event, taskId, label) {
    const before = enqueued.length
    await recipients.enqueueForProject(projectId, event, taskId)
    const added = enqueued.slice(before)
    assert.equal(added.length, 1, label + ': real core enqueueForProject records one input')
    return added[0]
  }
  return { recipients, enqueued, retired, activations, enqueue }
}

/** The committed Project named by the real board port's standing read (taskStanding.projectId and/or taskProjectId). */
function standingProjectOf(port, taskId, label) {
  const standing = port.taskStanding(taskId)
  assert.ok(standing && typeof standing === 'object', label + ': taskStanding answer: ' + json(standing))
  assert.equal(validTaskStanding(standing), true, label + ': real core validTaskStanding over real TB port read: ' + json(standing))
  const fromStanding = typeof standing.projectId === 'string' && standing.projectId !== '' ? standing.projectId : null
  let fromRead = null
  if (typeof port.taskProjectId === 'function') {
    fromRead = port.taskProjectId(taskId)
    if (fromRead !== null && fromRead !== undefined) assert.equal(typeof fromRead, 'string', label + ': taskProjectId type')
  }
  assert.notEqual(fromStanding ?? fromRead ?? null, null, label + ': taskStanding.projectId and/or taskProjectId names the committed Project: ' + json(standing))
  if (fromStanding !== null && fromRead !== null && fromRead !== undefined) assert.equal(fromStanding, fromRead, label + ': taskStanding.projectId and taskProjectId agree')
  return { standing, projectId: fromStanding ?? fromRead }
}

function assertDropNotice(event, { taskId, title }, label) {
  assert.equal(event.wake, true, label + ': drop fact is waking')
  assert.equal(event.source, 'fishball-taskboard', label + ': drop fact source')
  assert.ok(typeof event.key === 'string' && event.key.startsWith('owner:'), label + ': drop fact keeps owner:<id> key: ' + json(event.key))
  const summary = String(event.summary)
  assert.ok(summary.startsWith(DROP_NOTICE_PREFIX + taskId + ' ' + JSON.stringify(title)), label + ': drop notice text prefix: ' + summary)
  assert.ok(summary.includes('(was in_progress)'), label + ': drop notice names the source status: ' + summary)
  assert.ok(summary.includes('Do not continue it'), label + ': drop notice keeps its ordinary instruction marker: ' + summary)
  for (const phrase of ['Review approved', 'Task is done', 'information only']) assert.equal(summary.includes(phrase), false, label + ': drop notice is not an approval/completion fact (' + phrase + '): ' + summary)
}

test('PS1-W1-STANDING-01 board port taskStanding/taskProjectId name the committed Project for open, Default and closed tasks; real core admission reads the same port', async (t) => {
  const w = await openTb2b(t)
  const port = w.service.taskPort
  const openId = await w.add(A, TB2B.title('standing open A'))
  const boundSession = await w.bindTask(openId, TB2B.taskSession('standing-open'))
  const defaultId = await w.add(P_DEFAULT, TB2B.title('standing default'))
  await w.tick()
  await w.flush()

  // Unknown or blank task ids answer null from both reads.
  for (const blank of ['', '   ', 't_20000000-0000-4000-8000-999999999999']) {
    assert.equal(port.taskStanding(blank), null, 'taskStanding unknown/blank ' + JSON.stringify(blank))
    if (typeof port.taskProjectId === 'function') assert.equal(port.taskProjectId(blank), null, 'taskProjectId unknown/blank ' + JSON.stringify(blank))
  }

  const open = standingProjectOf(port, openId, 'open A task')
  assert.equal(open.projectId, A, 'open task names its owning Project A')
  assert.equal(open.standing.open, true, 'open task open true')
  assert.deepEqual([open.standing.taskSessionId, open.standing.generation, open.standing.closing === true], [boundSession, 1, false], 'standing keeps session/generation/closing: ' + json(open.standing))
  const defaultRead = standingProjectOf(port, defaultId, 'Default task')
  assert.equal(defaultRead.projectId, P_DEFAULT, 'Default task names p_default')
  assert.equal(defaultRead.standing.open, true)

  // Real core task admission over the real port: open bound task Session admitted.
  const admission = createTaskAdmission({ port: () => port, archived: () => false })
  const admitted = admission.admitSession(boundSession)
  assert.equal(admitted.ok, true, 'real core admits open task Session through real TB port: ' + json(admitted))
  assert.equal(admitted.taskId, openId)
  assert.equal(admitted.bindingId, boundSession)
  assert.equal(admitted.generation, 1)
  assert.equal(admission.isTaskSession(boundSession), true, 'real core recognizes bound task Session')

  // Close the task: open false while still naming the committed Project A; admission refuses closed.
  assert.equal((await w.drop(openId))?.ok, true, 'drop open task')
  await w.tick()
  await w.flush()
  const closed = standingProjectOf(port, openId, 'closed A task')
  assert.equal(closed.projectId, A, 'closed task still names its Project A')
  assert.equal(closed.standing.open, false, 'closed task open false')
  assert.equal(closed.standing.closing === true, false, 'closed task not closing')
  const refused = admission.admitSession(boundSession)
  assert.deepEqual([refused.ok, refused.reason, refused.taskId], [false, TASK_ADMISSION.reason.closed, openId], 'real core refuses a closed task Session: ' + json(refused))
})

test('PS1-W1-CORE-ACCEPT-01 real core Project-lane acceptance over the real TB port: open non-Default stamp accepted on its Project only; p_default resolves to main and task-stamped Default accepted; closed/Project-level completion stamps behave by standing', async (t) => {
  const w = await openTb2b(t)
  const port = w.service.taskPort
  const taskA = await w.add(A, TB2B.title('accept open A'))
  const taskDefault = await w.add(P_DEFAULT, TB2B.title('accept default'))
  await w.tick()
  await w.flush()
  const core = realCore(port)
  const targetA = projectTarget(w.project(A).projectSessionId)
  assert.deepEqual(targetA, { kind: 'project', sessionId: TB2B.project.a.sessionId }, 'Project A target names its Project session')
  assert.equal(core.recipients.targetOfProject(A).sessionId, TB2B.project.a.sessionId, 'real core targetOfProject(A)')

  // Non-Default open task: task-stamped Project fact accepted on Project A, rejected by main.
  const standingA = core.recipients.standing(targetA)
  assert.equal(standingA.state, 'current', 'Project A lane current: ' + json(standingA))
  const recordA = await core.enqueue(A, { source: 'fishball-taskboard', key: 'fbtest-fact-a', wake: true, summary: 'fbtest fact A', payloadRef: { taskIds: [taskA], projectId: A } }, taskA, 'non-Default fact')
  assert.deepEqual(recordA.target, targetA, 'real core enqueues fact A on Project A lane')
  assert.deepEqual(recordA.delivery, { projectId: A, taskId: taskA }, 'real core stamps Project A + task')
  assert.equal(standingA.accepts(recordA), true, 'Project A standing accepts task-stamped open fact over real TB port')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts(recordA), false, 'main standing rejects non-Default Project stamp')

  // Default open task: p_default resolves to main at call time and task-stamped Default fact accepted.
  assert.equal(core.recipients.targetOfProject(P_DEFAULT), MAIN_TARGET, 'p_default resolves to MAIN_TARGET through real core')
  const recordDefault = await core.enqueue(P_DEFAULT, { source: 'fishball-taskboard', key: 'fbtest-fact-default', wake: true, summary: 'fbtest fact default', payloadRef: { taskIds: [taskDefault], projectId: P_DEFAULT } }, taskDefault, 'Default fact')
  assert.deepEqual(recordDefault.target, MAIN_TARGET, 'real core enqueues p_default fact on main target')
  assert.deepEqual(recordDefault.delivery, { projectId: P_DEFAULT, taskId: taskDefault }, 'real core stamps p_default + task')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts(recordDefault), true, 'main standing accepts open p_default task stamp over real TB port')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts({ key: 'fbtest-default-project-level', delivery: { projectId: P_DEFAULT, taskId: null } }), true, 'main standing accepts p_default project-level stamp')

  // Closed Default task: task-stamped stamp rejected, Project-level stamp still accepted.
  assert.equal((await w.drop(taskDefault))?.ok, true, 'drop Default task')
  await w.tick()
  await w.flush()
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts({ key: 'fbtest-default-closed-task', delivery: { projectId: P_DEFAULT, taskId: taskDefault } }), false, 'closed Default task-stamped fact rejected by main standing')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts({ key: 'fbtest-default-closed-level', delivery: { projectId: P_DEFAULT, taskId: null } }), true, 'closed Default Project-level completion/stamp accepted by main standing')

  // Closed non-Default task: task-stamped stamp rejected, Project-level closure accepted.
  assert.equal((await w.drop(taskA))?.ok, true, 'drop Project A task')
  await w.tick()
  await w.flush()
  assert.equal(core.recipients.standing(targetA).accepts({ key: 'fbtest-a-closed-task', delivery: { projectId: A, taskId: taskA } }), false, 'closed A task-stamped fact rejected by Project A standing')
  assert.equal(core.recipients.standing(targetA).accepts({ key: 'fbtest-a-closed-level', delivery: { projectId: A, taskId: null } }), true, 'closed A Project-level completion/stamp accepted by Project A standing')

  // Real final-approval completion fact from the board: project-level stamp accepted by the owning Project, never main.
  const doneId = await w.add(A, TB2B.title('accept closed completion A'))
  const reviewId = await w.fileReview(doneId)
  await w.tick()
  await w.flush()
  const mark = w.mark()
  assert.equal((await w.approve(doneId, reviewId))?.ok, true, 'approve task for completion fact')
  await w.flush()
  await w.tick()
  await w.flush()
  const completionKey = 'owner:' + reviewId
  const completions = projectEventsFor(w.since(mark).projectCalls.filter((call) => call.projectId === A), completionKey)
  assert.equal(completions.length, 1, 'board records one completion fact on Project A: ' + json(w.since(mark).projectCalls))
  const { call: completionCall, event: completionEvent } = completions[0]
  assert.equal(completionCall.taskId, null, 'closed completion uses Project-level stamp')
  assert.equal(completionEvent.payloadRef?.closed, true, 'completion fact carries closed marker')
  const completionRecord = await core.enqueue(A, completionEvent, completionCall.taskId, 'completion fact')
  assert.deepEqual(completionRecord.target, targetA, 'completion queued on Project A target')
  assert.equal(core.recipients.standing(targetA).accepts(completionRecord), true, 'real core accepts closed completion Project-level fact over real TB port')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts(completionRecord), false, 'closed non-Default completion not accepted by main')
  assert.equal(standingProjectOf(port, doneId, 'closed completion task').projectId, A, 'closed done task still names Project A')
})

test('PS1-W1-MOVE-STANDING-01 after a move the real TB port names the destination Project and real core accepts destination stamps while rejecting the old Project stamp', async (t) => {
  const w = await openTb2b(t)
  const port = w.service.taskPort
  const task = await w.add(A, TB2B.title('standing move A to B'))
  const session = await w.bindTask(task, TB2B.taskSession('standing-move'))
  await w.tick()
  await w.flush()
  const core = realCore(port)
  const targetA = projectTarget(w.project(A).projectSessionId)
  const targetB = projectTarget(w.project(B).projectSessionId)
  assert.equal(core.recipients.standing(targetA).accepts({ key: 'before-move', delivery: { projectId: A, taskId: task } }), true, 'before move Project A accepts its task stamp')
  assert.equal(standingProjectOf(port, task, 'before move').projectId, A, 'before move standing names A')

  assert.equal((await w.update({ id: task, project_id: B, expectedVersion: w.task(task).version }))?.ok, true, 'move A -> B')
  await w.tick()
  await w.flush()
  const moved = standingProjectOf(port, task, 'after move A -> B')
  assert.equal(moved.projectId, B, 'after move standing names destination Project B')
  assert.equal(moved.standing.open, true, 'moved task remains open')
  assert.deepEqual([moved.standing.taskSessionId, moved.standing.generation], [session, 1], 'move keeps task Session and generation')
  assert.equal(core.recipients.standing(targetA).accepts({ key: 'old-stamp', delivery: { projectId: A, taskId: task } }), false, 'old Project A standing rejects moved task stamp')
  assert.equal(core.recipients.standing(targetB).accepts({ key: 'new-stamp', delivery: { projectId: B, taskId: task } }), true, 'destination Project B standing accepts moved task stamp')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts({ key: 'main-stamp', delivery: { projectId: B, taskId: task } }), false, 'moved non-Default task never accepted by main')
  const admission = createTaskAdmission({ port: () => port, archived: () => false })
  assert.equal(admission.admitSession(session).ok, true, 'real core admission still admits moved open task Session')

  // Moving into Default: standing names p_default and main standing accepts the Default task stamp.
  assert.equal((await w.update({ id: task, project_id: P_DEFAULT, expectedVersion: w.task(task).version }))?.ok, true, 'move B -> Default')
  await w.tick()
  await w.flush()
  const intoDefault = standingProjectOf(port, task, 'after move B -> Default')
  assert.equal(intoDefault.projectId, P_DEFAULT, 'moved into Default standing names p_default')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts({ key: 'default-after-move', delivery: { projectId: P_DEFAULT, taskId: task } }), true, 'main standing accepts moved Default task stamp')
  assert.equal(core.recipients.standing(targetB).accepts({ key: 'old-b-stamp', delivery: { projectId: B, taskId: task } }), false, 'old Project B standing rejects task moved into Default')
})

test('PS1-W8-DROP-ROUTING-01 owner Drop in a non-Default Project is one waking ordinary fact on the owning Project lane (never main); Default Drop is one waking ordinary fact on the manager/main wake path (no Project-lane call)', async (t) => {
  const w = await openTb2b(t)
  const port = w.service.taskPort
  const core = realCore(port)

  async function checkDrop(projectId, label, { bind = false } = {}) {
    const title = TB2B.title(label)
    const taskId = await w.add(projectId, title)
    if (bind) await w.bindTask(taskId, TB2B.taskSession(label))
    await w.tick()
    await w.flush()
    const before = w.mark()
    const out = await w.drop(taskId)
    assert.equal(out?.ok, true, label + ': drop succeeds: ' + json(out))
    await w.flush()
    await w.tick()
    await w.flush()
    const since = w.since(before)
    assert.equal(w.task(taskId).status, STATUS.dropped, label + ': task is dropped')
    assert.equal(since.laneCalls.flatMap((lane) => lane.events ?? []).length, 0, label + ': Drop fact is manager-level, never task-lane')
    if (projectId === P_DEFAULT) {
      // Default Project keeps its existing synchronous main wake path (manager.enqueueWake), with no Project-lane call.
      const mainDropEvents = flatten(since.mainCalls).filter((event) => String(event?.summary ?? '').startsWith(DROP_NOTICE_PREFIX + taskId + ' '))
      assert.equal(mainDropEvents.length, 1, label + ': exactly one Default Drop event on TB main wake calls: ' + json(since.mainCalls))
      const event = mainDropEvents[0]
      assertDropNotice(event, { taskId, title }, label)
      assert.equal(flatten(since.mainCalls).filter((item) => item?.key === event.key).length, 1, label + ': main wake carries the Drop event exactly once')
      assert.equal(dropFactsFor(since.projectCalls, taskId).length, 0, label + ': Default Drop makes no Project-lane call: ' + json(since.projectCalls))
      assert.equal(eventsOf(since.projectCalls).filter(({ event: item }) => item.key === event.key).length, 0, label + ': no Project-lane dual copy of the Default Drop event')
      assert.equal(core.recipients.targetOfProject(P_DEFAULT), MAIN_TARGET, label + ': p_default still resolves to main through real core')
      assert.equal(core.recipients.standing(MAIN_TARGET).accepts(event), true, label + ': main standing accepts the unstamped Default Drop wake event')
      return { taskId, event }
    }
    const drops = dropFactsFor(since.projectCalls, taskId)
    assert.equal(drops.length, 1, label + ': exactly one owner Drop fact on Project lanes: ' + json(since.projectCalls))
    const { call, event } = drops[0]
    assert.equal(call.projectId, projectId, label + ': Drop fact addressed to owning Project')
    assert.equal(call.taskId, null, label + ': closed Drop fact uses Project-level taskId null stamp')
    assertDropNotice(event, { taskId, title }, label)
    assert.equal(since.mainCalls.length, 0, label + ': TB never also hands the Drop fact to main: ' + json(since.mainCalls))
    const record = await core.enqueue(projectId, event, call.taskId, label)
    const target = projectTarget(w.project(projectId).projectSessionId)
    assert.deepEqual(record.target, target, label + ': real core enqueues Drop fact on the owning Project session lane')
    assert.equal(record.target.kind, 'project', label + ': target is a Project target, not main')
    assert.equal(record.target.sessionId, w.project(projectId).projectSessionId, label + ': target names the Project session')
    assert.deepEqual(record.delivery, { projectId, taskId: null }, label + ': Project Drop stamp')
    assert.equal(core.recipients.standing(MAIN_TARGET).accepts(record), false, label + ': main standing rejects non-Default Drop fact')
    assert.equal(core.recipients.standing(target).accepts(record), true, label + ': owning Project standing accepts Project-level Drop fact')
    const beforeActivate = core.activations.length
    await core.recipients.activate(target)
    assert.deepEqual(core.activations.slice(beforeActivate), [target], label + ': activating the target wakes the Project lane, never main')
    return { taskId, event, call }
  }

  await checkDrop(A, 'drop A unbound')
  await checkDrop(A, 'drop A bound', { bind: true })
  await checkDrop(B, 'drop B unbound')
  await checkDrop(P_DEFAULT, 'drop Default')
})

test('PS1-W8-DROP-RECOVERY-01 interrupting an owner Drop in a non-Default Project preserves its Project address; restart recovery publishes one waking Project fact and never main', async (t) => {
  const first = await openTb2b(t)
  const taskId = await first.add(A, TB2B.title('drop recover'))
  const title = first.task(taskId).title
  const taskSession = await first.bindTask(taskId, TB2B.taskSession('drop-recover'))
  await first.attach(taskId, TB2B.worker('drop-recover'))
  await first.tick()
  await first.flush()
  let archiveTaskCalls = 0
  first.core.taskSessions.archiveTask = async (id) => { archiveTaskCalls += 1; assert.equal(id, taskId); return new Promise(() => {}) }
  const before = first.mark()
  const pending = first.drop(taskId)
  pending.catch(() => {})
  let stuck = false
  for (let i = 0; i < 1000; i += 1) {
    await setImmediate()
    const doc = first.doc()
    if (doc.closing && doc.closing.taskId === taskId && doc.closing.source === 'owner-drop') { stuck = true; break }
  }
  assert.equal(stuck, true, 'precondition: owner Drop persisted its closing journal while archiveTask is held')
  assert.equal(archiveTaskCalls, 1, 'precondition: archiveTask was called for the original task Session')
  const snapshot = first.snapshot()
  const journal = snapshot.closing
  assert.equal(snapshot.tasks.find((item) => item.id === taskId).status, STATUS.dropped, 'precondition: task already dropped')
  assert.equal(journal.taskSessionId, taskSession, 'precondition: journal carries original task Session')
  assert.equal(journal.noticeId.startsWith('owner:'), true, 'precondition: journal has stable owner notice key: ' + json(journal.noticeId))
  assert.equal(snapshot.tasks.find((item) => item.id === taskId).project_id, A, 'precondition: task committed in owning Project A before the interrupted Drop')
  const held = first.since(before)
  assert.equal(dropFactsFor(held.projectCalls, taskId).length, 0, 'precondition: Drop fact not published before archive/recovery: ' + json(held.projectCalls))
  assert.equal(held.mainCalls.length, 0, 'precondition: no main hand-over before recovery')
  const originalKey = journal.noticeId
  const originalGeneration = snapshot.tasks.find((item) => item.id === taskId).generation ?? 1
  first.dispose()

  // Restart on the persisted document; the archive capability now completes.
  const second = await openTb2b(t, { doc: snapshot, newId: ids() })
  const recoveredArchives = []
  second.core.taskSessions.archiveTask = async (id) => {
    recoveredArchives.push({ taskId: id, sessionId: second.task(id)?.taskSessionId ?? null })
    return { ok: true, taskId: id, sessionId: taskSession, generation: originalGeneration, cleared: { pending: 0, continuation: false }, archive: { attempted: true, archived: true } }
  }
  const beforeRecovery = second.mark()
  await second.recoverClose()
  await second.flush()
  await second.tick()
  await second.flush()
  const after = second.doc()
  assert.equal(after.closing ?? null, null, 'recovery clears the interrupted owner Drop journal')
  const task = second.task(taskId)
  assert.equal(task.status, STATUS.dropped, 'recovered task remains dropped')
  assert.deepEqual([task.taskSessionId, task.generation ?? 1], [taskSession, originalGeneration], 'recovery preserves task Session and generation')
  assert.deepEqual(recoveredArchives, [{ taskId, sessionId: taskSession }], 'recovery archives the original task Session once')

  const since = second.since(beforeRecovery)
  const drops = dropFactsFor(since.projectCalls, taskId)
  assert.equal(drops.length, 1, 'recovery publishes exactly one owner Drop fact on Project lanes: ' + json(since.projectCalls))
  const { call, event } = drops[0]
  assert.equal(call.projectId, A, 'recovered Drop fact keeps owning Project address A')
  assert.equal(call.taskId, null, 'recovered closed Drop fact uses Project-level stamp')
  assert.equal(event.key, originalKey, 'recovered Drop fact reuses the committed stable notice key')
  assertDropNotice(event, { taskId, title }, 'recovered Drop')
  assert.equal(since.mainCalls.length, 0, 'recovery never wakes main for a non-Default Drop: ' + json(since.mainCalls))
  assert.deepEqual(dropFactsFor(since.projectCalls.filter((item) => item.projectId === A), taskId), drops, 'no duplicate Project A Drop fact')

  // Real core acceptance over the restarted board's real port: Project lane only.
  const port = second.service.taskPort
  const core = realCore(port)
  const targetA = projectTarget(second.project(A).projectSessionId)
  const record = await core.enqueue(A, event, call.taskId, 'recovered Drop')
  assert.deepEqual(record.target, targetA, 'recovered Drop enqueued on Project A session lane')
  assert.equal(core.recipients.standing(targetA).accepts(record), true, 'owning Project standing accepts recovered Drop fact')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts(record), false, 'main standing rejects recovered non-Default Drop fact')
  assert.equal(core.activations.length, 0, 'no activation before explicit resolve')
  await core.recipients.activate(targetA)
  assert.deepEqual(core.activations, [targetA], 'resolving the recovered Drop wakes the Project lane, not main')

  // Repeat recovery is idempotent: no second archive, fact or main wake.
  const beforeRepeat = second.mark()
  await second.recoverClose()
  await second.flush()
  await second.tick()
  await second.flush()
  const repeat = second.since(beforeRepeat)
  assert.equal(repeat.projectCalls.length, 0, 'repeat recovery publishes no second Drop fact')
  assert.equal(repeat.mainCalls.length, 0, 'repeat recovery wakes nobody')
  assert.equal(recoveredArchives.length, 1, 'repeat recovery archives nothing again')
  assert.equal(second.doc().closing ?? null, null, 'repeat recovery finds no unfinished close')
})

test('PS1-W8-MOVE-01 moving an open task A -> B withdraws old-Project facts that never deliver, publishes one task-stamped destination move fact accepted by real core, and a post-move follow-up fact also passes core acceptance', async (t) => {
  const w = await openTb2b(t, { holdProjects: [A] })
  const task = await w.add(A, TB2B.title('move A to B acceptance'))
  await w.tick()
  await w.flush()
  const oldRecord = [...w.projectRecords.values()].find((record) => record.delivery.projectId === A && record.delivery.taskId === task)
  assert.ok(oldRecord, 'precondition: a task-stamped old-Project A fact is queued: ' + json([...w.projectRecords.values()].map((item) => item.delivery)))
  assert.equal(oldRecord.handed, undefined, 'precondition: old A fact not yet delivered')
  assert.equal(w.viewOf().isCurrent(oldRecord), true, 'precondition: old A fact current before move')
  const before = w.mark()

  assert.equal((await w.update({ id: task, project_id: B, expectedVersion: w.task(task).version }))?.ok, true, 'move task A -> B')
  await w.tick()
  await w.flush()
  const since = w.since(before)
  assert.equal(w.task(task).project_id, B, 'task committed to destination Project B')
  assert.ok(w.withdrawCalls.some((call) => call.projectId === A && call.taskId === task), 'withdrawProjectTask(A, task) requested: ' + json(w.withdrawCalls))
  assert.equal(w.viewOf().isCurrent(oldRecord), false, 'old A fact is not current after move')
  assert.equal(w.viewOf().isObsolete(oldRecord), true, 'old A fact is obsolete after move')

  // Release the held old lane: the old fact is discarded, never delivered to Project A or main.
  w.holdProject(A, false)
  await w.flush()
  await w.tick()
  await w.flush()
  assert.equal(oldRecord.handed, 'discarded', 'old A record settled discarded after move')
  assert.equal(w.projectHanded.some((item) => item.projectId === A && item.key === oldRecord.key), false, 'old A fact never handed to Project A')
  assert.equal(w.projectHanded.some((item) => item.key === oldRecord.key), false, 'old A fact never handed anywhere')
  assert.equal(eventsOf(since.projectCalls.filter((call) => call.projectId === A)).some(({ event }) => event.key === oldRecord.key), false, 'no old-lane publication after move')

  // Destination Project B: exactly one manager-level move fact stamped to the task.
  const destEvents = eventsOf(since.projectCalls.filter((call) => call.projectId === B))
    .filter(({ event }) => (event.payloadRef?.taskIds ?? []).includes(task))
  assert.equal(destEvents.length, 1, 'exactly one destination Project B fact for the moved task: ' + json(since.projectCalls))
  const { call: moveCall, event: moveEvent } = destEvents[0]
  assert.equal(moveCall.taskId, task, 'destination move fact stamped to the task')
  assert.equal(moveEvent.wake, true, 'destination move fact wakes destination manager')
  assert.equal(moveEvent.source, 'fishball-taskboard')
  assert.equal(moveEvent.payloadRef?.projectId, B, 'destination move payloadRef projectId B')
  assert.deepEqual(moveEvent.payloadRef?.taskIds, [task], 'destination move names moved task')
  assert.ok(moveEvent.key.startsWith('move:') && moveEvent.key.includes(task), 'destination move fact uses move key: ' + json(moveEvent.key))
  assert.ok(String(moveEvent.summary).includes(task) && /moved from Project/.test(String(moveEvent.summary)), 'destination move fact is a manager-level move notice: ' + moveEvent.summary)
  assert.deepEqual(since.mainCalls, [], 'moving a non-Default task never wakes main')
  assert.deepEqual(since.laneCalls, [], 'move fact is manager-level, never task lane')
  const delivered = w.projectHanded.filter((item) => item.projectId === B && item.key === moveEvent.key)
  assert.equal(delivered.length, 1, 'destination Project B receives the move fact once: ' + json(w.projectHanded))
  assert.deepEqual([delivered[0].target.kind, delivered[0].target.sessionId, delivered[0].delivery], ['project', TB2B.project.b.sessionId, { projectId: B, taskId: task }], 'destination delivery target/stamp')

  // Real core over the real restarted TB port: old stamp rejected, destination move fact accepted, withdrawal retires old A delivery.
  const port = w.service.taskPort
  const core = realCore(port)
  const targetA = projectTarget(w.project(A).projectSessionId)
  const targetB = projectTarget(w.project(B).projectSessionId)
  assert.equal(core.recipients.standing(targetA).accepts({ key: oldRecord.key, delivery: { projectId: A, taskId: task } }), false, 'real core Project A standing rejects old fact stamp after move')
  assert.deepEqual(await core.recipients.withdrawForProjectTask(A, task), { pending: [], continuation: false }, 'real core withdrawForProjectTask completes over real TB port')
  assert.equal(core.retired.length, 1, 'real core retirement invoked driver once: ' + json(core.retired))
  assert.deepEqual(core.retired[0].target, targetA, 'real core retires records on old Project A target')
  assert.deepEqual(core.retired[0].delivery, { projectId: A, taskId: task }, 'real core retires old Project A task stamp')
  const moveRecord = await core.enqueue(B, moveEvent, moveCall.taskId, 'move fact')
  assert.deepEqual(moveRecord.target, targetB, 'real core enqueues destination move fact on Project B session lane')
  assert.deepEqual(moveRecord.delivery, { projectId: B, taskId: task }, 'real core stamps destination move fact B + task')
  assert.equal(core.recipients.standing(targetB).accepts(moveRecord), true, 'real core Project B standing accepts destination move fact over real TB port')
  assert.equal(core.recipients.standing(targetA).accepts(moveRecord), false, 'old Project A standing rejects destination move fact')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts(moveRecord), false, 'main rejects non-Default destination move fact')

  // A follow-up fact after the move (final approval completion on B) also passes real core acceptance.
  const reviewId = await w.fileReview(task)
  await w.tick()
  await w.flush()
  const followupMark = w.mark()
  assert.equal((await w.approve(task, reviewId))?.ok, true, 'approve moved task for post-move follow-up fact')
  await w.flush()
  await w.tick()
  await w.flush()
  const followupKey = 'owner:' + reviewId
  const followups = projectEventsFor(w.since(followupMark).projectCalls.filter((call) => call.projectId === B), followupKey)
  assert.equal(followups.length, 1, 'post-move completion fact queued on destination Project B: ' + json(w.since(followupMark).projectCalls))
  const { call: followupCall, event: followupEvent } = followups[0]
  assert.equal(followupCall.taskId, null, 'post-move completion fact uses Project-level stamp')
  const followupRecord = await core.enqueue(B, followupEvent, followupCall.taskId, 'post-move follow-up fact')
  assert.deepEqual(followupRecord.target, targetB, 'post-move follow-up queued on Project B target')
  assert.equal(core.recipients.standing(targetB).accepts(followupRecord), true, 'real core accepts post-move Project B follow-up fact')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts(followupRecord), false, 'post-move non-Default follow-up never accepted by main')
  assert.equal(standingProjectOf(port, task, 'moved then done task').projectId, B, 'closed moved task still names destination Project B')
  assert.equal(standingProjectOf(port, task, 'moved then done task').standing.open, false, 'moved done task reports open false')
})

test('PS1-B05A-COMPOSE-01 (DT Project Default / non-Default) an interrupted turn end of a bound task\'s own Session yields one Project fact that real core\'s enqueueForProject records on the owning Project lane (non-Default) or resolves to main (Default), with the {projectId, taskId} stamp its standing accepts', async (t) => {
  const w = await openTb2b(t)
  const port = w.service.taskPort
  const core = realCore(port)
  let seq = 20_000
  async function interruptedFact(projectId, label) {
    const taskId = await w.add(projectId, TB2B.title(label))
    const sessionId = await w.bindTask(taskId, TB2B.taskSession(label))
    await w.tick()
    // Its own Session took its first notice (B04), so the task is eligible for a turn-end follow-up.
    for (const record of w.laneOf(taskId).filter((item) => item.wake === true)) await w.settle(record, 'admitted')
    await w.tick()
    const mark = w.mark()
    w.advance(30_000)
    await w.scheduler.evaluate({ sessionId, seq: ++seq, outcome: 'interrupted', taskId, admitted: [] })
    await w.flush()
    await w.tick()
    const since = w.since(mark)
    const facts = eventsOf(since.projectCalls).filter(({ event }) => (event.payloadRef?.taskIds ?? []).includes(taskId))
    assert.equal(facts.length, 1, label + ': one Project fact for the interrupted turn end: ' + json(since.projectCalls))
    const { call, event } = facts[0]
    assert.deepEqual([call.projectId, call.taskId, event.wake, event.payloadRef?.interrupted], [projectId, taskId, true, true], label + ': enqueueForProject(owning Project, waking interrupted event, taskId): ' + json({ call: { projectId: call.projectId, taskId: call.taskId }, event }))
    assert.deepEqual(since.laneCalls.filter((item) => item.taskId === taskId), [], label + ': nothing on the task lane')
    assert.deepEqual(since.mainCalls, [], label + ': no manager.enqueueWake')
    assert.equal(standingProjectOf(port, taskId, label).projectId, projectId, label + ': the real port names the same owning Project')
    return { taskId, call, event }
  }

  const inA = await interruptedFact(A, 'b05a compose A')
  const targetA = projectTarget(w.project(A).projectSessionId)
  const recordA = await core.enqueue(A, inA.event, inA.call.taskId, 'non-Default interrupted fact')
  assert.deepEqual(recordA.target, targetA, 'real core records it on Project A\'s session lane')
  assert.equal(recordA.target.kind, 'project', 'a Project target, not main')
  assert.deepEqual(recordA.delivery, { projectId: A, taskId: inA.taskId }, 'real core stamps {A, task}')
  assert.equal(core.recipients.standing(targetA).accepts(recordA), true, 'Project A standing accepts it over the real TB port')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts(recordA), false, 'main standing rejects it')
  await core.recipients.activate(targetA)
  assert.deepEqual(core.activations, [targetA], 'activating its target wakes Project A, never main')

  const inDefault = await interruptedFact(P_DEFAULT, 'b05a compose default')
  const recordDefault = await core.enqueue(P_DEFAULT, inDefault.event, inDefault.call.taskId, 'Default interrupted fact')
  assert.deepEqual(recordDefault.target, MAIN_TARGET, 'real core resolves p_default to main\'s target at call time')
  assert.deepEqual(recordDefault.delivery, { projectId: P_DEFAULT, taskId: inDefault.taskId }, 'real core stamps {p_default, task}')
  assert.equal(core.recipients.standing(MAIN_TARGET).accepts(recordDefault), true, 'main standing accepts the open Default task stamp')
  assert.equal(core.recipients.standing(targetA).accepts(recordDefault), false, 'Project A standing rejects the Default fact')
})
