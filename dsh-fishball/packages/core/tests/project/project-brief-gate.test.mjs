/**
 * PS1 independent tests: manager/project-brief-gate.js (exact once-only brief credential, watch, prepare,
 * settle, close) and a regression guard that task-brief-gate.js keeps its exports and behaviour.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { PROJECT_BRIEF, TASK_BRIEF } from '../../contracts/constants.js'

const SRC = path.join(import.meta.dirname, '..', '..', 'src')
const load = (rel) => importBound(path.join(SRC, rel))
const json = (value) => JSON.stringify(value)

const PROJECT_ID = 'proj-1'
const SESSION_ID = 'session-fishball-project-abc'
const MESSAGE_ID = PROJECT_BRIEF.messageIdPrefix + PROJECT_ID
const BRIEF = Object.freeze([{ type: 'text', text: 'Build the thing' }])
const OTHER_SESSION = 'session-fishball-project-other'

const clone = (value) => structuredClone(value)
const projectRecord = (over = {}) => ({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF), ...over })
function message({ id = MESSAGE_ID, role = 'user', content = clone(BRIEF), kind = PROJECT_BRIEF.sourceKind, projectId = PROJECT_ID } = {}) {
  return { id, role, content, source: { kind, projectId } }
}
const eventOf = (messageData, type = 'user/message') => ({ type, data: messageData })
const runtimeEvent = () => ({ type: 'user/message', data: { id: 'rt-1', role: 'user', content: [{ type: 'text', text: 'runtime' }], source: { kind: 'runtime-context' } } })
const queued = (id, text = id) => ({ id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })

function fakeAgentCtx() {
  const listeners = []
  return {
    listeners,
    on(event, fn, options) { listeners.push({ event, fn, options }); return () => {} },
  }
}
function makeInbox({ nextStep = [], nextTurn = [] } = {}) {
  const laneOf = (lane) => (lane === 'next-step' ? 'nextStep' : 'nextTurn')
  return {
    nextStep: [...nextStep], nextTurn: [...nextTurn], ops: [],
    remove(id) {
      let removed = false
      for (const lane of ['nextStep', 'nextTurn']) {
        const before = this[lane].length
        this[lane] = this[lane].filter((item) => item?.id !== id)
        if (before !== this[lane].length) removed = true
      }
      this.ops.push({ op: 'remove', id, removed })
      return removed
    },
    prepend(lane, item) { this[laneOf(lane)].unshift(item); this.ops.push({ op: 'prepend', lane, id: item.id }) },
    append(lane, item) { this[laneOf(lane)].push(item); this.ops.push({ op: 'append', lane, id: item.id }) },
  }
}
function makeLive({ events = [], inbox = makeInbox() } = {}) {
  return { id: SESSION_ID, session: { id: SESSION_ID, snapshotEvents: () => events }, inbox }
}

test('PS1 project brief gate exports: PROJECT_BRIEF_GATE frozen; projectBriefMessage exact id/role/source/content, frozen; task exports preserved', async () => {
  const gate = await load('manager/project-brief-gate.js')
  const taskGate = await load('manager/task-brief-gate.js')
  for (const name of ['PROJECT_BRIEF_GATE', 'projectBriefMessage', 'projectBriefAdmittedIn', 'projectBriefCredentialIn', 'createProjectBriefGate']) {
    assert.ok(name in gate, 'project-brief-gate exports ' + name)
  }
  assert.equal(Object.isFrozen(gate.PROJECT_BRIEF_GATE), true)
  for (const name of ['TASK_BRIEF_GATE', 'taskBriefMessage', 'briefEventIs', 'briefAdmittedIn', 'briefCredentialIn', 'createTaskBriefGate']) {
    assert.ok(name in taskGate, 'task-brief-gate still exports ' + name)
  }
  assert.equal(Object.isFrozen(taskGate.TASK_BRIEF_GATE), true)
  const input = clone(BRIEF)
  const message = gate.projectBriefMessage({ projectId: PROJECT_ID, messageId: MESSAGE_ID, brief: input })
  assert.deepEqual({ id: message.id, role: message.role, content: message.content, source: { ...message.source } }, {
    id: MESSAGE_ID, role: 'user', content: BRIEF, source: { kind: 'fishball-project-brief', projectId: PROJECT_ID },
  })
  assert.equal(Object.isFrozen(message), true)
  assert.equal(Object.isFrozen(message.content), true)
  assert.equal(Object.isFrozen(message.source), true)
  input.push({ type: 'text', text: 'mutated' })
  assert.deepEqual(message.content, BRIEF, 'message clones the brief blocks')
})

test('PS1 projectBriefAdmittedIn EP/DT: only an exact user/message with id + source + deep-equal content matches; mismatches are rejected', async () => {
  const { projectBriefAdmittedIn } = await load('manager/project-brief-gate.js')
  const record = projectRecord()
  assert.equal(projectBriefAdmittedIn([eventOf(message())], record), true, 'exact event')
  assert.equal(projectBriefAdmittedIn([runtimeEvent(), eventOf(message())], record), true, 'unrelated events may precede')
  assert.equal(projectBriefAdmittedIn([eventOf(message()), runtimeEvent()], record), true, 'exact event then others')
  const negatives = [
    ['empty events', []], ['undefined events', undefined], ['null events', null], ['non-array events', {}],
    ['wrong event type', [eventOf(message(), 'assistant/message')]],
    ['role not user', [eventOf(message({ role: 'assistant' }))]],
    ['wrong source kind', [eventOf(message({ kind: TASK_BRIEF.sourceKind }))]],
    ['generic user source', [eventOf(message({ kind: 'user' }))]],
    ['different message id', [eventOf(message({ id: 'fb_project_brief_other' }))]],
    ['different projectId', [eventOf(message({ projectId: 'proj-2' }))]],
    ['changed text', [eventOf({ ...message(), content: [{ type: 'text', text: 'changed' }] })]],
    ['extra block', [eventOf({ ...message(), content: [...BRIEF, { type: 'text', text: 'extra' }] })]],
    ['empty content', [eventOf({ ...message(), content: [] })]],
    ['missing data', [{ type: 'user/message' }]], ['null data', [{ type: 'user/message', data: null }]], ['null event', [null]],
  ]
  for (const [label, events] of negatives) assert.equal(projectBriefAdmittedIn(events, record), false, label)
  assert.equal(projectBriefAdmittedIn([eventOf(message())], { ...record, messageId: 'other' }), false, 'record messageId compared')
  assert.equal(projectBriefAdmittedIn([eventOf(message())], { ...record, projectId: 'other' }), false, 'record projectId compared')
  assert.equal(projectBriefAdmittedIn([eventOf(message())], { ...record, brief: [{ type: 'text', text: 'other' }] }), false, 'record brief compared')
})

test('PS1 projectBriefCredentialIn EP/DT: id prefix+projectId and project source kind/projectId suffice without content; anything else is not this credential', async () => {
  const { projectBriefCredentialIn } = await load('manager/project-brief-gate.js')
  assert.equal(projectBriefCredentialIn([eventOf(message())], PROJECT_ID), true)
  assert.equal(projectBriefCredentialIn([eventOf(message({ content: [{ type: 'text', text: 'different snapshot' }] }))], PROJECT_ID), true, 'credential ignores content')
  assert.equal(projectBriefCredentialIn([runtimeEvent(), eventOf(message())], PROJECT_ID), true)
  const negatives = [
    ['empty', [], PROJECT_ID], ['undefined', undefined, PROJECT_ID], ['non-array', 'x', PROJECT_ID],
    ['wrong type', [eventOf(message(), 'assistant/message')], PROJECT_ID],
    ['not user', [eventOf(message({ role: 'assistant' }))], PROJECT_ID],
    ['task brief kind', [eventOf(message({ kind: TASK_BRIEF.sourceKind }))], PROJECT_ID],
    ['user kind', [eventOf(message({ kind: 'user' }))], PROJECT_ID],
    ['id of another project', [eventOf(message({ id: TASK_BRIEF.messageIdPrefix + 'proj-1' }))], PROJECT_ID],
    ['id of another id', [eventOf(message({ id: PROJECT_BRIEF.messageIdPrefix + 'proj-2' }))], PROJECT_ID],
    ['source projectId of another project', [eventOf(message({ projectId: 'proj-2' }))], PROJECT_ID],
    ['other project id checked against proj-2', [eventOf(message())], 'proj-2'],
    ['missing data', [{ type: 'user/message' }], PROJECT_ID],
  ]
  for (const [label, events, projectId] of negatives) assert.equal(projectBriefCredentialIn(events, projectId), false, label)
})

test('PS1 role isolation: task and project brief credentials do not cross; task gate still admits only its own exact credential', async () => {
  const projectGate = await load('manager/project-brief-gate.js')
  const taskGate = await load('manager/task-brief-gate.js')
  const taskId = 'task-1'
  const taskMessageId = TASK_BRIEF.messageIdPrefix + taskId
  const taskRecord = { taskId, sessionId: 'session-fishball-task-abc', messageId: taskMessageId, brief: clone(BRIEF) }
  const taskEvent = eventOf({ id: taskMessageId, role: 'user', content: clone(BRIEF), source: { kind: TASK_BRIEF.sourceKind, taskId } })
  const projectEvent = eventOf(message())
  assert.equal(taskGate.briefAdmittedIn([taskEvent], taskRecord), true)
  assert.equal(taskGate.briefCredentialIn([taskEvent], taskId), true)
  assert.equal(taskGate.briefAdmittedIn([projectEvent], taskRecord), false, 'task gate refuses a project brief event')
  assert.equal(taskGate.briefCredentialIn([projectEvent], taskId), false)
  assert.equal(projectGate.projectBriefAdmittedIn([taskEvent], projectRecord()), false, 'project gate refuses a task brief event')
  assert.equal(projectGate.projectBriefCredentialIn([taskEvent], PROJECT_ID), false)
  const taskMessage = taskGate.taskBriefMessage({ taskId, messageId: taskMessageId, brief: clone(BRIEF) })
  assert.deepEqual({ id: taskMessage.id, role: taskMessage.role, content: taskMessage.content, source: { ...taskMessage.source } }, {
    id: taskMessageId, role: 'user', content: BRIEF, source: { kind: 'fishball-task-brief', taskId },
  })
  assert.equal(Object.isFrozen(taskMessage), true)
  const taskAgentCtx = fakeAgentCtx()
  const taskLive = { id: taskRecord.sessionId, session: { id: taskRecord.sessionId, snapshotEvents: () => [] }, inbox: makeInbox() }
  const taskArmed = taskGate.createTaskBriefGate()
  taskArmed.arm(taskRecord)
  taskArmed.watch(taskAgentCtx, taskLive)
  const preStep = taskAgentCtx.listeners.find((listener) => listener.event === 'agent/pre-step')
  assert.ok(preStep, 'task gate still watches preStep')
  const decision = await preStep.fn({ agent: taskLive }, async () => ({ kind: 'enter', messages: [queued('task-other')] }))
  assert.deepEqual(decision.messages[0], taskMessage, 'task preStep still prepends its own brief')
})

test('PS1 project gate arm/holding/disarm/settle: frozen cloned record, once-only onAdmitted, gate cleared before callback, foreign record ignored, throwing onAdmitted logged and cleared, close clears', async () => {
  const { createProjectBriefGate } = await load('manager/project-brief-gate.js')
  const admitted = []
  const warns = []
  const logger = { warn: (...args) => warns.push(args) }
  const gate = createProjectBriefGate({ onAdmitted: (record, agent) => { admitted.push({ record, agent, holding: gate.holding(record.sessionId) }); throw new Error('admitted boom') }, logger })
  assert.equal(gate.holding(SESSION_ID), false)
  const brief = clone(BRIEF)
  const record = gate.arm({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief })
  brief.push({ type: 'text', text: 'mutated after arm' })
  assert.equal(Object.isFrozen(record), true)
  assert.deepEqual(record, projectRecord(), 'record is cloned and frozen')
  assert.equal(gate.holding(SESSION_ID), true)
  assert.equal(gate.holding(OTHER_SESSION), false)
  assert.equal(gate.settle(projectRecord(), { id: 'foreign' }), false, 'a different record object does not settle the armed one')
  assert.equal(gate.holding(SESSION_ID), true)
  assert.equal(admitted.length, 0)
  const agent = { id: SESSION_ID }
  assert.equal(gate.settle(record, agent), true)
  assert.equal(admitted.length, 1)
  assert.equal(admitted[0].record, record)
  assert.equal(admitted[0].agent, agent)
  assert.equal(admitted[0].holding, false, 'gate cleared before onAdmitted runs')
  assert.equal(warns.length, 1, 'onAdmitted failure logged')
  assert.equal(gate.holding(SESSION_ID), false)
  assert.equal(gate.settle(record, agent), false, 'second settle is a no-op')
  assert.equal(admitted.length, 1)
  const gate2 = createProjectBriefGate()
  const r2 = gate2.arm({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) })
  assert.equal(gate2.holding(SESSION_ID), true)
  gate2.disarm(SESSION_ID)
  assert.equal(gate2.holding(SESSION_ID), false)
  assert.equal(gate2.settle(r2, agent), false, 'disarmed record cannot settle')
  assert.equal(gate2.settle(r2, agent), false)
  const r3 = gate2.arm({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) })
  gate2.close()
  assert.equal(gate2.holding(SESSION_ID), false)
  assert.equal(gate2.settle(r3, agent), false)
})

test('PS1 project gate admittedIn: reads live.session.snapshotEvents; exact event true, absent session/events false', async () => {
  const { createProjectBriefGate } = await load('manager/project-brief-gate.js')
  const gate = createProjectBriefGate()
  const record = gate.arm({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) })
  assert.equal(gate.admittedIn(makeLive({ events: [eventOf(message())] }), record), true)
  assert.equal(gate.admittedIn(makeLive({ events: [] }), record), false)
  assert.equal(gate.admittedIn({ id: SESSION_ID }, record), false)
  assert.equal(gate.admittedIn(undefined, record), false)
})

test('PS1 project gate watch session/event: exact event settles once; other session/kind/content ignored; no second admission', async () => {
  const { createProjectBriefGate, projectBriefMessage } = await load('manager/project-brief-gate.js')
  const admitted = []
  const gate = createProjectBriefGate({ onAdmitted: (record, live) => admitted.push({ record, live }) })
  const record = gate.arm({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) })
  const live = makeLive()
  const agentCtx = fakeAgentCtx()
  gate.watch(agentCtx, live)
  const listeners = agentCtx.listeners.filter((listener) => listener.event === 'session/event')
  assert.ok(listeners.length >= 1, 'watch registers a session/event listener')
  const emit = (session, event) => { for (const listener of listeners) listener.fn(session, event) }
  emit({ id: OTHER_SESSION }, eventOf(message()))
  assert.equal(admitted.length, 0, 'another session is ignored')
  emit(live.session, eventOf(message({ content: [{ type: 'text', text: 'wrong' }] })))
  assert.equal(admitted.length, 0, 'wrong content is ignored')
  emit(live.session, eventOf(message({ kind: 'user' })))
  assert.equal(admitted.length, 0, 'wrong source kind is ignored')
  assert.equal(gate.holding(SESSION_ID), true)
  emit(live.session, eventOf(message()))
  assert.equal(admitted.length, 1)
  assert.equal(admitted[0].record, record)
  assert.equal(admitted[0].live, live)
  assert.equal(gate.holding(SESSION_ID), false)
  emit(live.session, eventOf(message()))
  assert.equal(admitted.length, 1, 'an admitted brief settles only once')
  assert.equal(typeof projectBriefMessage, 'function')
})

test('PS1 project gate watch preStep: while armed and unadmitted, prepends the exact brief first, removes an existing copy, preserves other messages; foreign agent, non-enter, admitted and disarmed decisions unchanged', async () => {
  const { createProjectBriefGate, projectBriefMessage } = await load('manager/project-brief-gate.js')
  const gate = createProjectBriefGate()
  const record = gate.arm({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) })
  const live = makeLive()
  const agentCtx = fakeAgentCtx()
  gate.watch(agentCtx, live)
  const preSteps = agentCtx.listeners.filter((listener) => listener.event === 'agent/pre-step')
  assert.ok(preSteps.length >= 1, 'watch registers an agent/pre-step listener')
  const run = async (payload, decision) => {
    let result = decision
    for (const listener of [...preSteps].reverse()) {
      const next = async () => result
      result = await listener.fn(payload, next)
    }
    return result
  }
  const a = queued('msg-a'), b = queued('msg-b'), duplicate = { ...projectBriefMessage({ projectId: PROJECT_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) }), content: [{ type: 'text', text: 'stale copy' }] }
  const decision = { kind: 'enter', messages: [a, duplicate, b] }
  const result = await run({ agent: live }, decision)
  assert.equal(result.kind, 'enter')
  assert.equal(result.messages.length, 3, 'existing copy is replaced, no duplicate')
  const expectedBrief = projectBriefMessage({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) })
  assert.deepEqual(result.messages[0], { id: MESSAGE_ID, role: 'user', content: BRIEF, source: { kind: PROJECT_BRIEF.sourceKind, projectId: PROJECT_ID } }, 'brief is first')
  assert.equal(result.messages[0].id, MESSAGE_ID)
  assert.equal(result.messages.filter((message) => message.id === MESSAGE_ID).length, 1)
  assert.equal(result.messages[1], a, 'other messages preserved in order')
  assert.equal(result.messages[2], b)
  const foreignDecision = { kind: 'enter', messages: [a] }
  assert.deepEqual(await run({ agent: { id: 'other-agent' } }, foreignDecision), foreignDecision, 'foreign agent payload untouched')
  const reject = { kind: 'reject', messages: [] }
  assert.deepEqual(await run({ agent: live }, reject), reject, 'non-enter decision untouched')
  // Admission observed in session history settles and leaves the next decision alone.
  const admitted = []
  const gate2 = createProjectBriefGate({ onAdmitted: (r) => admitted.push(r) })
  const record2 = gate2.arm({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) })
  const live2 = makeLive({ events: [eventOf(message())] })
  const ctx2 = fakeAgentCtx()
  gate2.watch(ctx2, live2)
  const listener2 = ctx2.listeners.find((listener) => listener.event === 'agent/pre-step').fn
  const admittedDecision = { kind: 'enter', messages: [a] }
  const admittedResult = await listener2({ agent: live2 }, async () => admittedDecision)
  assert.deepEqual(admittedResult, admittedDecision, 'already admitted: no second brief')
  assert.equal(admitted.length, 1)
  assert.equal(admitted[0], record2)
  assert.equal(gate2.holding(SESSION_ID), false)
  gate.disarm(SESSION_ID)
  const disarmedDecision = { kind: 'enter', messages: [a] }
  assert.deepEqual(await run({ agent: live }, disarmedDecision), disarmedDecision, 'disarmed: no injection')
  assert.equal(typeof record, 'object')
})

test('PS1 project gate prepare: restored queued inputs put the brief first on next-step (or next-turn when no next-step), removes a misplaced copy; empty, already-first, admitted and disarmed inboxes are left alone', async () => {
  const { createProjectBriefGate } = await load('manager/project-brief-gate.js')
  const expectedBrief = { id: MESSAGE_ID, role: 'user', content: BRIEF, source: { kind: PROJECT_BRIEF.sourceKind, projectId: PROJECT_ID } }
  const fresh = async ({ inbox: inboxInit, events = [], arm = true } = {}) => {
    const admitted = []
    const gate = createProjectBriefGate({ onAdmitted: (record) => admitted.push(record) })
    const live = makeLive({ events, inbox: makeInbox(inboxInit) })
    const record = arm ? gate.arm({ projectId: PROJECT_ID, sessionId: SESSION_ID, messageId: MESSAGE_ID, brief: clone(BRIEF) }) : undefined
    return { gate, live, admitted, record }
  }
  // Empty inbox: nothing queued to restore, nothing prepended.
  {
    const { gate, live } = await fresh()
    gate.prepare(live)
    assert.deepEqual(live.inbox.ops, [])
    assert.deepEqual(live.inbox.nextStep, [])
    assert.deepEqual(live.inbox.nextTurn, [])
    assert.equal(gate.holding(SESSION_ID), true)
  }
  // nextTurn only: brief goes to the front of next-turn.
  {
    const { gate, live } = await fresh({ inbox: { nextTurn: [queued('turn-1')] } })
    gate.prepare(live)
    assert.deepEqual(live.inbox.nextTurn.map((m) => m.id), [MESSAGE_ID, 'turn-1'])
    assert.deepEqual(live.inbox.nextTurn[0], expectedBrief)
    assert.equal(live.inbox.ops.filter((op) => op.op === 'prepend').length, 1)
    assert.equal(live.inbox.ops.find((op) => op.op === 'prepend').lane, 'next-turn')
  }
  // nextStep present: brief goes to the front of next-step.
  {
    const { gate, live } = await fresh({ inbox: { nextStep: [queued('step-1')], nextTurn: [queued('turn-1')] } })
    gate.prepare(live)
    assert.deepEqual(live.inbox.nextStep.map((m) => m.id), [MESSAGE_ID, 'step-1'])
    assert.deepEqual(live.inbox.nextStep[0], expectedBrief)
    assert.deepEqual(live.inbox.nextTurn.map((m) => m.id), ['turn-1'])
    assert.equal(live.inbox.ops.find((op) => op.op === 'prepend').lane, 'next-step')
  }
  // Already first in nextStep: no duplicate, no change.
  {
    const briefFirst = { id: MESSAGE_ID, role: 'user', content: clone(BRIEF), source: { kind: PROJECT_BRIEF.sourceKind, projectId: PROJECT_ID } }
    const { gate, live } = await fresh({ inbox: { nextStep: [briefFirst, queued('step-1')] } })
    const before = [...live.inbox.nextStep]
    gate.prepare(live)
    assert.deepEqual(live.inbox.ops, [])
    assert.equal(live.inbox.nextStep.length, 2)
    assert.equal(live.inbox.nextStep[0], briefFirst)
    assert.deepEqual(live.inbox.nextStep, before)
  }
  // Copy in nextTurn while nextStep is waiting: moved to the front of next-step exactly once.
  {
    const stale = { id: MESSAGE_ID, role: 'user', content: [{ type: 'text', text: 'stale' }], source: { kind: PROJECT_BRIEF.sourceKind, projectId: PROJECT_ID } }
    const { gate, live } = await fresh({ inbox: { nextStep: [queued('step-1')], nextTurn: [stale, queued('turn-1')] } })
    gate.prepare(live)
    assert.deepEqual(live.inbox.nextStep.map((m) => m.id), [MESSAGE_ID, 'step-1'])
    assert.deepEqual(live.inbox.nextStep[0], expectedBrief)
    assert.deepEqual(live.inbox.nextTurn.map((m) => m.id), ['turn-1'])
    const all = [...live.inbox.nextStep, ...live.inbox.nextTurn]
    assert.equal(all.filter((m) => m.id === MESSAGE_ID).length, 1)
    assert.ok(live.inbox.ops.some((op) => op.op === 'remove' && op.id === MESSAGE_ID))
    assert.ok(live.inbox.ops.some((op) => op.op === 'prepend' && op.lane === 'next-step'))
  }
  // Copy behind another nextStep message: removed and re-prepended at index 0.
  {
    const stale = { id: MESSAGE_ID, role: 'user', content: [{ type: 'text', text: 'stale' }], source: { kind: PROJECT_BRIEF.sourceKind, projectId: PROJECT_ID } }
    const { gate, live } = await fresh({ inbox: { nextStep: [queued('step-1'), stale] } })
    gate.prepare(live)
    assert.deepEqual(live.inbox.nextStep.map((m) => m.id), [MESSAGE_ID, 'step-1'])
    assert.deepEqual(live.inbox.nextStep[0], expectedBrief)
    assert.equal(live.inbox.nextStep.filter((m) => m.id === MESSAGE_ID).length, 1)
  }
  // Already admitted in history: settles; restored inbox is untouched.
  {
    const { gate, live, admitted, record } = await fresh({ inbox: { nextStep: [queued('step-1')] }, events: [eventOf(message())] })
    const before = [...live.inbox.nextStep]
    gate.prepare(live)
    assert.deepEqual(live.inbox.ops, [])
    assert.deepEqual(live.inbox.nextStep, before)
    assert.equal(admitted.length, 1)
    assert.equal(admitted[0], record)
    assert.equal(gate.holding(SESSION_ID), false)
  }
  // Disarmed/no pending record: prepare does nothing.
  {
    const { gate, live } = await fresh({ inbox: { nextTurn: [queued('turn-1')] }, arm: false })
    const before = [...live.inbox.nextTurn]
    gate.prepare(live)
    assert.deepEqual(live.inbox.ops, [])
    assert.deepEqual(live.inbox.nextTurn, before)
  }
})
