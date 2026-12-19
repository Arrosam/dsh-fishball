/**
 * L04 batched completion facts (split task L04, DESIGN §41.2 L04/B04/L02; lead's requirements of 2026-12-19).
 * Written from the requirements only: a final owner approval publishes one completion fact addressed to main,
 * stably keyed owner:<reviewId> and tied to its task; send-back, step approval and submit-only are not final
 * completion facts; failed or superseded approvals publish none; repeats and retries keep the original key.
 * Observed through the board's real service, store, scheduler and its wake source view over the shared in-memory
 * test harness (fake core boundary: manager.enqueueWake / enqueueForTask and the view's presented text).
 */
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createScheduler } from '../src/scheduler.js'
import { createService } from '../src/service.js'
import { SCHEDULE } from '../src/constants/scheduling.js'
import { SESSION_STATE, START, STATUS, TEST_INTERVAL_MS, answer, json, memoryBoardStore } from './v4-support.mjs'
import { completed, ids, importFacts, wakeHost } from './unit/scheduler.mjs'
import { WORK_BRIEF } from './work-brief.mjs'

const DATA = Object.freeze({
  target: Object.freeze({ targetId: 't-fbtest-l04', endpointEpoch: 'e-fbtest-l04', name: 'fbtest-l04' }),
  manager: 'fbtest-l04-manager',
  caps: Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500 }),
  review: (marker = '') => ({
    whatToReview: 'fbtest l04 what ' + marker,
    howToVerify: 'fbtest l04 how ' + marker,
  }),
  /** Process markers: distinct per task, buried in brief, note, review, report and worker title content. */
  marker: (label) => 'fbtest-l04-process-' + label + '-9c41',
  /** Public follow-up wording/tool names that a completion fact must not carry. */
  followUp: Object.freeze([
    'Why now:', 'Clears when:', 'If nothing applies yet:', 'ending the turn',
    'taskboard_read', 'taskboard_attach', 'taskboard_write_watch_hook', 'taskboard_step', 'session_start', 'session_message',
  ]),
  retryMs: SCHEDULE.notifyRetry.firstMs,
})

const countOf = (text, needle) => String(text).split(needle).length - 1
const eventOf = (event) => JSON.parse(json(event))
const keyOf = (reviewId) => 'owner:' + reviewId

/** The board over its real store, service, scheduler and source view; the core boundary is the shared wakeHost stand-in. */
async function boardWorld(t, { archive = undefined, refusePublish = () => false, workerTitles = {} } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const newId = ids()
  const store = await memoryBoardStore()
  const notices = []
  const attempts = []
  const states = {}
  const stateOf = (binding) => states[binding.sessionId] ?? SESSION_STATE.idle
  let at = START
  let deliverable = true
  let view
  const taskSessionOf = (taskId) => store.read().tasks.find((task) => task.id === taskId)?.taskSessionId
  const base = wakeHost(notices, { attempts, refuse: refusePublish, deliverable: () => deliverable, now: () => at, taskSessionOf })
  const host = Object.freeze({ ...base, changed(current) { view = current; base.changed(current) } })
  await importFacts(store, stateOf, base.manager)
  let stops = 0
  const scheduler = createScheduler({ store, now: () => at, newId, stateOf, ...host, logger: { warn: () => {} }, runPoll: async () => false })
  t.after(() => scheduler.dispose())
  const archiveCalls = []
  const titles = { ...workerTitles }
  const instance = Object.freeze({
    manager: Object.freeze({ sessionId: () => DATA.manager }),
    bridge: () => Object.freeze({ call: async () => ({ ok: true }) }),
    taskCards: Object.freeze({ withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) }),
    taskSessions: Object.freeze({
      async archive(request) {
        archiveCalls.push(request)
        if (archive !== undefined) return archive(request)
        return { ok: true, taskId: request.taskId, sessionId: request.sessionId, archived: true }
      },
      withdrawInput: () => 0,
      restoreInput: () => 0,
    }),
  })
  const sessions = {
    targets: () => [{ ...DATA.target, state: 'connected' }],
    listed: () => [],
    refresh: async () => true,
    stateOf: () => SESSION_STATE.idle,
    memberTitle: (_targetId, _epoch, sessionId) => titles[sessionId] ?? 'fbtest worker',
    complete: () => true,
  }
  const service = createService({
    store, sessions, stateOf, scheduler, instance: () => instance, model: { has: async () => false }, now: () => at, limits: () => DATA.caps,
    taskSessions: () => true,
  })
  const flush = async () => { for (let i = 0; i < 8; i += 1) await setImmediate() }
  const w = {
    store, service, scheduler, notices, attempts, archiveCalls, states, laneCalls: base.laneCalls, titles,
    now: () => at,
    task: (id) => store.read().tasks.find((task) => task.id === id),
    view: (id) => service.view({ taskIds: [id] }).tasks[0],
    doc: () => store.read(),
    flush,
    /** Mark the observation point: only what happens after it counts. */
    mark() {
      w.attempts.length = 0
      w.notices.length = 0
      w.laneCalls.length = 0
    },
    elapse(ms) { t.mock.timers.tick(ms) },
    async tick(ms = 0) {
      at += ms
      if (ms) t.mock.timers.tick(ms)
      await scheduler.evaluate()
      await flush()
      await scheduler.evaluate()
      await flush()
    },
    async stop() {
      at += TEST_INTERVAL_MS
      await scheduler.evaluate(completed(++stops))
      await flush()
      await scheduler.evaluate()
      await flush()
    },
    async add(title, extra = {}) {
      const out = await answer(() => service.add({ tasks: [{ ...WORK_BRIEF, title, status: STATUS.inProgress, ...extra }] }))
      assert.equal(out?.ok, true, 'precondition: add ' + title + ': ' + json(out))
      await flush()
      return out.created[0].id
    },
    async bindTask(taskId, sessionId) {
      const out = await service.taskPort.bindTaskSession({ taskId, taskSessionId: sessionId })
      assert.equal(out?.ok, true, 'precondition: bind task Session: ' + json(out))
      return sessionId
    },
    async update(args) {
      const out = await answer(() => service.update(args))
      assert.equal(out?.ok, true, 'update ' + json(args) + ': ' + json(out))
      return out
    },
    async fileReview(taskId, review) {
      await w.update({ id: taskId, status: STATUS.awaitingReview, review })
      const task = w.task(taskId)
      assert.equal(task.status, STATUS.awaitingReview, 'precondition: awaiting review')
      assert.ok(task.review?.id, 'precondition: review id: ' + json(task))
      return task.review.id
    },
    approve(taskId, reviewId, extra = {}) {
      const task = w.task(taskId)
      return answer(() => service.approve({ taskId, expectedVersion: task.version, reviewId, ...extra }))
    },
    sendBack(taskId, reviewId, feedback) { return answer(() => service.sendBack({ taskId, reviewId, feedback })) },
    submitOwn(taskId, review) { return service.submitOwn({ taskId, review }) },
    async attach(taskId, sessionId, extra = {}) {
      const out = await answer(() => service.attach({ taskId, sessionId, target: DATA.target.targetId, ...extra }))
      assert.equal(out?.ok, true, 'precondition: attach ' + sessionId + ': ' + json(out))
      await w.tick()
      return out.bindingId
    },
    async deliver(enabled = true) {
      deliverable = enabled
      if (enabled) host.changed(view)
      await flush()
    },
  }
  return w
}

/** A task awaiting review with its process markers in brief, note, review, latest report and worker title. */
async function taskWithProcess(t, w, label, { bind = true, worker = true } = {}) {
  const marker = DATA.marker(label)
  const id = await w.add('L04 task ' + label, {
    goal: 'Goal ' + marker, criteria: 'Criteria ' + marker, background: 'Background ' + marker,
  })
  if (bind) await w.bindTask(id, 'session-fbtest-l04-task-' + label)
  if (worker) {
    const workerId = 'session-fbtest-l04-worker-' + label
    w.titles[workerId] = 'Worker transcript ' + marker
    await w.attach(id, workerId)
  }
  await w.update({ id, note: 'Chat note ' + marker })
  const out = await answer(() => w.service.reportOwn({ taskId: id, text: 'Tool/report output ' + marker }))
  assert.equal(out?.ok, true, 'precondition: latest report: ' + json(out))
  const reviewId = await w.fileReview(id, DATA.review(marker))
  // Drain setup facts; only the approval from here on is observed.
  await w.tick()
  await w.stop()
  await w.deliver(true)
  return { id, reviewId, marker }
}

test('L04-B1: two final approvals inside one window publish two main completion facts, keyed by review, rendered once each without process content', async (t) => {
  const w = await boardWorld(t)
  const A = await taskWithProcess(t, w, 'a')
  const B = await taskWithProcess(t, w, 'b')
  // Both markers exist in stored process content, and both tasks are bound to their own task Session.
  const stored = json(w.doc())
  for (const marker of [A.marker, B.marker]) assert.ok(stored.includes(marker), 'precondition: marker stored: ' + marker)
  assert.equal(w.task(A.id).taskSessionId, 'session-fbtest-l04-task-a')
  assert.equal(w.task(B.id).taskSessionId, 'session-fbtest-l04-task-b')
  w.mark()
  await w.deliver(false)
  const approvedA = await w.approve(A.id, A.reviewId)
  assert.equal(approvedA?.ok, true, 'approve A: ' + json(approvedA))
  const approvedB = await w.approve(B.id, B.reviewId)
  assert.equal(approvedB?.ok, true, 'approve B: ' + json(approvedB))
  await w.flush()
  assert.deepEqual([w.task(A.id).status, w.task(B.id).status], [STATUS.done, STATUS.done])
  assert.equal(w.attempts.length, 2, 'two main-target facts: ' + json(w.attempts))
  assert.deepEqual(w.attempts.map((event) => event.key).sort(), [keyOf(A.reviewId), keyOf(B.reviewId)].sort(), 'each key owner:<reviewId>')
  for (const [event, task] of [[w.attempts[0], A], [w.attempts[1], B]]) {
    assert.equal(event.source, 'fishball-taskboard')
    assert.equal(event.wake, true, 'a waking completion fact addressed to main')
    assert.equal(countOf(event.summary, task.id), 1, 'event ties to its task once: ' + event.summary)
    assert.ok(json(event).includes(task.id), 'event names its task: ' + json(event))
    for (const marker of [A.marker, B.marker]) assert.ok(!json(event).includes(marker), 'event carries no process marker: ' + marker)
  }
  assert.deepEqual(w.laneCalls, [], "final completion facts go to main, never the tasks' own lane")
  assert.equal(w.notices.length, 0, 'nothing delivered before the one window is handed over')
  // One batch of the two still-current approvals is presented together, as core hands siblings to the board view.
  await w.deliver(true)
  assert.equal(w.notices.length, 1, 'one main notice/message for the batch: ' + json(w.notices))
  const [notice] = w.notices
  assert.equal(notice.wake, true)
  assert.deepEqual(notice.keys.slice().sort(), [keyOf(A.reviewId), keyOf(B.reviewId)].sort(), 'both members in the one batch')
  const text = notice.text
  assert.equal(countOf(text, A.id), 1, 'task A once: ' + text)
  assert.equal(countOf(text, B.id), 1, 'task B once: ' + text)
  for (const marker of [A.marker, B.marker]) assert.ok(!text.includes(marker), 'rendered content has no process marker ' + marker + ': ' + text)
  for (const phrase of DATA.followUp) assert.ok(!text.includes(phrase), 'rendered content asks for no follow-up (' + phrase + '): ' + text)
})

test('L04-B2: submit-only publishes no final completion fact and wakes nobody', async (t) => {
  const w = await boardWorld(t)
  const id = await w.add('L04 submit only')
  await w.bindTask(id, 'session-fbtest-l04-task-submit')
  await w.tick()
  await w.stop()
  await w.deliver(true)
  const marker = DATA.marker('submit')
  w.mark()
  const out = await w.submitOwn(id, DATA.review(marker))
  assert.equal(out?.ok, true, 'submit accepted: ' + json(out))
  assert.equal(w.task(id).status, STATUS.awaitingReview)
  assert.ok(w.task(id).review?.id, 'a pending review id exists')
  await w.tick()
  await w.stop()
  assert.deepEqual(w.attempts, [], 'no completion fact or wake: ' + json(w.attempts))
  assert.deepEqual(w.notices, [], 'no notice delivered')
})

test('L04-B3: approving only a step review (not the final acceptance) publishes no final completion wake', async (t) => {
  const w = await boardWorld(t)
  const procedure = { name: 'fbtest l04 step procedure', stages: [{ steps: [{ name: 'R1', review: true }, { name: 'R2', review: true }] }] }
  const id = await w.add('L04 step approval', { procedure })
  await w.bindTask(id, 'session-fbtest-l04-task-step')
  const steps = w.task(id).procedure.stages[0].steps
  const reviews = {}
  for (const step of steps) {
    await w.attach(id, 'session-fbtest-l04-worker-' + step.name, { stepId: step.id })
    const filed = await answer(() => w.service.step({ taskId: id, stepId: step.id, action: 'done', review: DATA.review('step-' + step.name) }))
    assert.equal(filed?.ok, true, 'precondition: file step review ' + step.name + ': ' + json(filed))
    reviews[step.name] = w.task(id).procedure.stages[0].steps.find((candidate) => candidate.id === step.id).review_record?.id
    assert.ok(reviews[step.name], 'precondition: step review id')
  }
  assert.equal(w.task(id).status, STATUS.awaitingReview, 'precondition: both step reviews await the owner')
  await w.tick()
  await w.stop()
  await w.deliver(true)
  w.mark()
  const out = await w.approve(id, reviews.R1)
  assert.equal(out?.ok, true, 'step approval accepted: ' + json(out))
  const after = w.task(id)
  assert.equal(after.status, STATUS.awaitingReview, 'a step approval never completes the task')
  assert.deepEqual(after.procedure.stages[0].steps.map((step) => step.status), [STATUS.done, STATUS.awaitingReview], 'only R1 ended')
  await w.tick()
  await w.stop()
  assert.deepEqual(w.attempts.filter((event) => event.wake === true), [], 'no waking final completion fact: ' + json(w.attempts))
  assert.deepEqual(w.notices.filter((notice) => notice.wake === true), [], 'no final completion wake: ' + json(w.notices))
})

test('L04-B4: send-back stays distinct from completion; a later approval under a new review key is its own completion fact', async (t) => {
  const w = await boardWorld(t)
  const feedbackMarker = 'fbtest-l04-sendback-feedback'
  // Bound task: its send-back goes to the task's own lane, never main; approval goes to main.
  const bound = await w.add('L04 send back bound')
  await w.bindTask(bound, 'session-fbtest-l04-task-bound')
  const r1 = await w.fileReview(bound, DATA.review('bound'))
  await w.tick()
  await w.stop()
  await w.deliver(true)
  w.mark()
  const sent = await w.sendBack(bound, r1, 'Please revisit ' + feedbackMarker)
  assert.equal(sent?.ok, true, 'send back accepted: ' + json(sent))
  await w.tick()
  assert.equal(w.task(bound).status, STATUS.inProgress, 'send back leaves the task in progress')
  assert.equal(w.laneCalls.length, 1, 'send-back goes only to the task lane: ' + json(w.laneCalls))
  assert.equal(w.laneCalls[0].taskId, bound)
  const laneEvent = w.laneCalls[0].events[0]
  assert.equal(laneEvent.key, keyOf(r1))
  assert.equal(laneEvent.wake, true)
  assert.ok(json(laneEvent).includes(feedbackMarker), 'send-back carries the owner feedback')
  assert.deepEqual(w.attempts.filter((event) => event.key === keyOf(r1)), [], 'send-back is not a main completion fact')
  // Resubmit and approve: a new decision key publishes one completion fact to main, not to the lane.
  const r2 = (await w.submitOwn(bound, DATA.review('bound-resubmit'))).task.review.id
  assert.notEqual(r2, r1, 'a new review id is a new decision key')
  const approved = await w.approve(bound, r2)
  assert.equal(approved?.ok, true, 'approval after resubmission: ' + json(approved))
  await w.tick()
  assert.equal(w.task(bound).status, STATUS.done)
  const mainFacts = w.attempts.filter((event) => event.key === keyOf(r2))
  assert.equal(mainFacts.length, 1, 'one main completion fact under the new key: ' + json(w.attempts))
  assert.equal(mainFacts[0].wake, true)
  assert.equal(countOf(mainFacts[0].summary, bound), 1)
  assert.ok(!json(mainFacts[0]).includes(feedbackMarker), 'the completion fact carries no send-back feedback')
  assert.equal(w.laneCalls.length, 1, 'approval never uses the task-lane entry')
  // Unbound task: send-back is an instruction on main naming the feedback, not a done completion fact.
  await w.deliver(true)
  const plain = await w.add('L04 send back unbound')
  const p1 = await w.fileReview(plain, DATA.review('plain'))
  await w.tick()
  await w.stop()
  await w.deliver(true)
  w.mark()
  const returned = await w.sendBack(plain, p1, 'Please revisit ' + feedbackMarker)
  assert.equal(returned?.ok, true, 'send back of unbound task: ' + json(returned))
  await w.tick()
  assert.equal(w.task(plain).status, STATUS.inProgress)
  const instruction = w.attempts.filter((event) => event.key === keyOf(p1))
  assert.equal(instruction.length, 1, 'one main fact for send back')
  assert.ok(json(instruction[0]).includes(feedbackMarker), 'send-back instruction names the owner feedback')
})

test('L04-B5: superseded, stale and repeated approvals are refused and publish no completion fact', async (t) => {
  const w = await boardWorld(t)
  const id = await w.add('L04 superseded approval')
  await w.bindTask(id, 'session-fbtest-l04-task-superseded')
  const r1 = await w.fileReview(id, DATA.review('first'))
  const refiled = await w.submitOwn(id, DATA.review('second'))
  const r2 = refiled.task.review.id
  assert.notEqual(r2, r1, 'resubmission files a new review id')
  await w.tick()
  await w.stop()
  await w.deliver(true)
  w.mark()
  const superseded = await w.approve(id, r1)
  assert.equal(superseded?.ok, false, 'the replaced review is refused: ' + json(superseded))
  assert.equal(superseded.code, 'REVIEW_REPLACED')
  const task = w.task(id)
  const stale = await answer(() => w.service.approve({ taskId: id, expectedVersion: task.version + 1, reviewId: r2 }))
  assert.equal(stale?.ok, false, 'a stale version is refused: ' + json(stale))
  assert.equal(stale.code, 'stale')
  await w.tick()
  assert.deepEqual(w.attempts, [], 'refused approvals publish nothing: ' + json(w.attempts))
  assert.deepEqual(w.notices, [], 'refused approvals queue no notice')
  assert.equal(w.task(id).status, STATUS.awaitingReview, 'card still awaiting review')
  const accepted = await w.approve(id, r2)
  assert.equal(accepted?.ok, true, 'the current review is approved: ' + json(accepted))
  await w.tick()
  assert.equal(w.task(id).status, STATUS.done)
  assert.deepEqual(w.attempts.map((event) => event.key), [keyOf(r2)], 'only the valid decision publishes')
  const published = w.attempts.length
  const repeatedOld = await w.approve(id, r1)
  const repeatedNew = await w.approve(id, r2)
  assert.equal(repeatedOld?.ok, false, 'old decision stays refused after done: ' + json(repeatedOld))
  assert.equal(repeatedNew?.ok, false, 'repeated approval is refused: ' + json(repeatedNew))
  await w.tick()
  assert.equal(w.attempts.length, published, 'neither refusal publishes a second fact')
})

test('L04-B6: a failed archive approval publishes no completion fact', async (t) => {
  const w = await boardWorld(t, { archive: (request) => ({ ok: false, code: 'archive-failed', taskId: request.taskId, sessionId: request.sessionId }) })
  const id = await w.add('L04 failed archive')
  await w.bindTask(id, 'session-fbtest-l04-task-archive')
  const reviewId = await w.fileReview(id, DATA.review('archive'))
  await w.tick()
  await w.stop()
  await w.deliver(true)
  w.mark()
  const failed = await w.approve(id, reviewId)
  assert.equal(failed?.ok, false, 'approval rejects on archive failure: ' + json(failed))
  assert.equal(failed.code, 'TASK_ARCHIVE_INCOMPLETE')
  assert.equal(w.archiveCalls.length, 1, 'the archive was attempted once')
  await w.flush()
  await w.tick()
  await w.stop()
  w.elapse(DATA.retryMs * 2)
  await w.flush()
  await w.tick()
  assert.deepEqual(w.attempts.filter((event) => event.key === keyOf(reviewId)), [], 'no completion fact for a failed approval: ' + json(w.attempts))
  assert.deepEqual(w.attempts.filter((event) => event.wake === true), [], 'no wake for a failed approval')
  assert.deepEqual(w.notices, [], 'no notice delivered for a failed approval')
})

test('L04-B7: a transient publication failure retries the original owner:<reviewId> key once it succeeds', async (t) => {
  let refuseNext = false
  const w = await boardWorld(t, { refusePublish: () => { if (!refuseNext) return false; refuseNext = false; return true } })
  const task = await taskWithProcess(t, w, 'retry')
  w.mark()
  refuseNext = true
  const out = await w.approve(task.id, task.reviewId)
  assert.equal(out?.ok, true, 'approval itself stands: ' + json(out))
  await w.flush()
  assert.equal(w.task(task.id).status, STATUS.done)
  assert.equal(w.attempts.length, 1, 'first publication attempt failed: ' + json(w.attempts))
  assert.equal(w.attempts[0].key, keyOf(task.reviewId))
  assert.equal(w.notices.length, 0, 'nothing accepted yet')
  w.elapse(DATA.retryMs)
  await w.flush()
  await w.tick()
  assert.equal(w.attempts.length, 2, 'the board retried the failed publication')
  const [first, retry] = w.attempts.map(eventOf)
  assert.equal(retry.key, keyOf(task.reviewId), 'retry reuses the original decision key')
  assert.deepEqual({ ...retry, key: undefined }, { ...first, key: undefined }, 'retry carries the same fact and task binding')
  assert.equal(w.notices.length, 1, 'accepted once: ' + json(w.notices))
  assert.deepEqual(w.notices[0].keys, [keyOf(task.reviewId)], 'accepted under the original key once')
  assert.equal(w.notices[0].wake, true)
  assert.equal(countOf(w.notices[0].text, task.id), 1)
  assert.ok(!w.notices[0].text.includes(task.marker), 'retried completion fact carries no process marker')
  w.elapse(DATA.retryMs * 4)
  await w.flush()
  await w.tick()
  assert.equal(w.attempts.length, 2, 'a published fact is not published again')
  assert.equal(w.notices.length, 1)
})

test('L04-B8: a failed-archive completion stays unpublished across an unrelated Drop and a later close, without being confused with either', async (t) => {
  let failArchiveFor = null
  const w = await boardWorld(t, {
    archive: (request) => request.taskId === failArchiveFor
      ? { ok: false, code: 'archive-failed', taskId: request.taskId, sessionId: request.sessionId }
      : { ok: true, taskId: request.taskId, sessionId: request.sessionId, archived: true },
  })
  // A: bound task whose final approval will reject on archive failure.
  const A = await w.add('L04 A failed archive then closes')
  await w.bindTask(A, 'session-fbtest-l04-task-a-late')
  const reviewA = await w.fileReview(A, DATA.review('late-a'))
  // B: unrelated bound task with an idle worker, awaiting review and quiet, to be closed by the owner's Drop.
  const B = await w.add('L04 B unrelated drop')
  await w.bindTask(B, 'session-fbtest-l04-task-b-late')
  await w.attach(B, 'session-fbtest-l04-worker-b-late')
  await w.fileReview(B, DATA.review('late-b'))
  // C: a later approval/whole-task close whose archive succeeds.
  const C = await w.add('L04 C later approval')
  await w.bindTask(C, 'session-fbtest-l04-task-c-late')
  const reviewC = await w.fileReview(C, DATA.review('late-c'))
  await w.tick()
  await w.stop()
  await w.deliver(true)
  w.mark()
  const archiveBefore = w.archiveCalls.length
  failArchiveFor = A
  const failedA = await w.approve(A, reviewA)
  assert.equal(failedA?.ok, false, 'approve A rejects: ' + json(failedA))
  assert.equal(failedA.code, 'TASK_ARCHIVE_INCOMPLETE')
  assert.equal(w.archiveCalls.length, archiveBefore + 1, 'only A\'s archive was attempted')
  await w.flush()
  assert.deepEqual(w.attempts.filter((event) => event.key === keyOf(reviewA)), [], 'A\'s failed completion publishes nothing yet')
  // An unrelated whole-task close: owner Drop of B with its worker attached succeeds and runs the board's publisher.
  const dropped = await answer(() => w.service.drop({ taskId: B, expectedVersion: w.task(B).version }))
  assert.equal(dropped?.ok, true, 'unrelated Drop succeeds: ' + json(dropped))
  assert.equal(w.task(B).status, STATUS.dropped, 'B is dropped by its own close')
  assert.equal(w.doc().bindings.filter((binding) => binding.taskId === B && binding.endedAt === null).length, 0, 'B\'s worker was detached by its close')
  // A later whole-task close: approve C with a successful archive; its own completion fact publishes under its key.
  const approvedC = await w.approve(C, reviewC)
  assert.equal(approvedC?.ok, true, 'later approval succeeds: ' + json(approvedC))
  assert.equal(approvedC.archive?.outcome, 'archived', 'C\'s archive succeeded')
  assert.equal(w.task(C).status, STATUS.done)
  await w.flush()
  await w.tick()
  await w.stop()
  w.elapse(DATA.retryMs * 4)
  await w.flush()
  await w.tick()
  await w.stop()
  // A's failed-archive completion was never published, despite the later closes clearing the in-flight close journal.
  assert.deepEqual(w.attempts.filter((event) => event.key === keyOf(reviewA)), [], 'A\'s failed-archive completion is never published: ' + json(w.attempts))
  assert.deepEqual(w.notices.filter((notice) => (notice.keys ?? []).includes(keyOf(reviewA))), [], 'no notice carries A\'s failed-archive key')
  assert.ok(!w.notices.some((notice) => String(notice.text).includes(A)), 'no notice names A as a completion: ' + json(w.notices))
  // C's later close publishes its own completion once, not A's, and not B's close.
  const cFacts = w.attempts.filter((event) => event.key === keyOf(reviewC))
  assert.equal(cFacts.length, 1, 'C\'s completion is published once: ' + json(w.attempts))
  assert.equal(cFacts[0].wake, true)
  assert.equal(countOf(cFacts[0].summary, C), 1)
  assert.ok(!json(cFacts[0]).includes(A), 'C\'s completion does not carry A')
  const cNotices = w.notices.filter((notice) => (notice.keys ?? []).includes(keyOf(reviewC)))
  assert.equal(cNotices.length, 1, 'C appears in one notice once: ' + json(w.notices))
  assert.equal(countOf(cNotices[0].text, C), 1)
  assert.ok(!cNotices[0].text.includes(A), 'C\'s notice does not include A')
  // A remains unpublished after further retry-timer/scheduler windows; B and C keep their own outcomes.
  await w.tick()
  w.elapse(DATA.retryMs * 4)
  await w.flush()
  assert.deepEqual(w.attempts.filter((event) => event.key === keyOf(reviewA)), [], 'A stays unpublished')
  assert.ok(!w.notices.some((notice) => String(notice.text).includes(A)), 'no later notice names A')
  assert.equal(w.task(B).status, STATUS.dropped)
  assert.equal(w.task(C).status, STATUS.done)
})
