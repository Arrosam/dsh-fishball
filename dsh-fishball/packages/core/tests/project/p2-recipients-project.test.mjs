/**
 * P2 recipients tests: project target addressing, activation, enqueue/withdraw stamping, project
 * agent lifecycle, and main/project standing decision tables with record acceptance.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_ORIGIN, WAKE_REFUSAL, decodeWakeSource } from 'fishball-shared/wake-source'
import { until } from 'fishball-test-helpers/wait'
import { REASON } from '../../contracts/constants.js'
import {
  storeModule, driverModule, recipientsModule,
  openWorld, boardPort, agentScope, taskTarget, MAIN_TARGET, WAKE_STORE, WAKE_DRIVER,
  SESSION, DSH, CLOCK, dueAfter, pendingKeys,
} from './p2-wake-world.mjs'

const projectTarget = storeModule.projectTarget
const { WAKE_RECIPIENTS } = recipientsModule
const OUTCOME = WAKE_STORE.outcome
const WHY = WAKE_RECIPIENTS.reason
const STANDING = WAKE_DRIVER.standing
const INVALID = WAKE_REFUSAL.invalid
const UNAVAILABLE = WAKE_REFUSAL.unavailable
const isRefusal = (code, label) => (error) => {
  assert.equal(error?.name, WAKE_STORE.errorName, label + ': WakeRefusal')
  if (Array.isArray(code)) assert.ok(code.includes(error.code), label + ': code ' + error.code + ' in ' + JSON.stringify(code))
  else assert.equal(error.code, code, label + ': code')
  return true
}
const wakeInput = (key, overrides = {}) => ({ origin: WAKE_ORIGIN.plugin, source: 'fbtest-p2', key, wake: true, summary: 'summary ' + key, payloadRef: { key }, ...overrides })
const viewStanding = (answer) => ({ state: answer?.state, reason: answer?.reason, identity: answer?.identity === undefined ? undefined : (answer.identity.projectId !== undefined ? { projectId: answer.identity.projectId } : { taskId: answer.identity.taskId, generation: answer.identity.generation }) })
const HELD = (reason) => ({ state: STANDING.held, reason, identity: undefined })
const RETIRED_UNBOUND = { state: STANDING.retired, reason: WHY.unbound, identity: undefined }
const CURRENT_PROJECT = (projectId) => ({ state: STANDING.current, reason: undefined, identity: { projectId } })

const PROJECTS = {
  'proj-A': { sessionId: SESSION.projectA, status: 'active', handoff: { requestId: 'req-A', state: 'queued' }, messageId: 'fb_project_brief_proj-A' },
  'proj-B': { sessionId: SESSION.projectB, status: 'active', handoff: { requestId: 'req-B', state: 'admitted' }, messageId: 'fb_project_brief_proj-B' },
  'proj-starting': { sessionId: 'session-fishball-project-starting', status: 'starting', handoff: { requestId: 'req-S', state: 'reserved' } },
  'proj-failed': { sessionId: 'session-fishball-project-failed', status: 'start-failed', handoff: { requestId: 'req-F', state: 'failed' } },
  'proj-handoff-failed': { sessionId: 'session-fishball-project-hf', status: 'active', handoff: { requestId: 'req-H', state: 'failed' } },
}
const TASKS = {
  't-open': { taskSessionId: 'task-open', projectId: 'proj-A', open: true },
  't-closing': { taskSessionId: 'task-closing', projectId: 'proj-A', open: true, closing: true },
  't-closed': { taskSessionId: 'task-closed', projectId: 'proj-A', open: false },
  't-moved': { taskSessionId: 'task-moved', projectId: 'proj-B', open: true },
  't-other': { taskSessionId: 'task-other', projectId: 'proj-A', open: true },
  't-main': { taskSessionId: 'task-main', projectId: 'p_default', open: true },
  't-main-other': { taskSessionId: 'task-main-other', projectId: 'p_default', open: true },
}
const portWith = (change = {}) => boardPort({ projects: structureClone(PROJECTS), tasks: structureClone(TASKS), ...change })
function structureClone(value) { return JSON.parse(JSON.stringify(value)) }

// ---------------------------------------------------------------------------
// targetOfProject

test('P2-recipients targetOfProject: p_default resolves to MAIN_TARGET at call time and never stores/falls back; invalid ids are wake-invalid', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  assert.equal(w.recipients.targetOfProject('p_default'), MAIN_TARGET)
  w.holder.port = undefined
  assert.equal(w.recipients.targetOfProject('p_default'), MAIN_TARGET, 'p_default needs no port and is never stored')
  w.holder.port = { projectSessionIdFor() { throw new Error('unused') } }
  assert.equal(w.recipients.targetOfProject('p_default'), MAIN_TARGET)
  for (const projectId of [undefined, null, '', '   ', '\t', 0, 42, true, false, {}, [], ['proj-A']]) {
    assert.throws(() => w.recipients.targetOfProject(projectId), isRefusal(INVALID, 'targetOfProject(' + JSON.stringify(projectId) + ')'))
  }
})

test('P2-recipients targetOfProject: active bound Project answers a frozen project target; unbound/inactive/malformed refuse never main; unavailable port is wake-unavailable', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  const target = w.recipients.targetOfProject('proj-A')
  assert.deepEqual(target, { kind: 'project', sessionId: SESSION.projectA })
  assert.ok(Object.isFrozen(target))
  assert.deepEqual(w.recipients.targetOfProject('proj-B'), { kind: 'project', sessionId: SESSION.projectB })
  assert.notEqual(target, MAIN_TARGET)
  // State transitions read on each call.
  const port = w.holder.port
  port.setProject('proj-A', { sessionId: '', status: 'starting' })
  assert.throws(() => w.recipients.targetOfProject('proj-A'), isRefusal([INVALID, UNAVAILABLE], 'unbound starting'))
  port.setProject('proj-A', { sessionId: '   ', status: 'active' })
  assert.throws(() => w.recipients.targetOfProject('proj-A'), isRefusal([INVALID, UNAVAILABLE], 'blank session'))
  port.setProject('proj-A', { sessionId: SESSION.projectA, status: 'start-failed' })
  assert.throws(() => w.recipients.targetOfProject('proj-A'), isRefusal([INVALID, UNAVAILABLE], 'start-failed'))
  port.setProject('proj-A', { sessionId: SESSION.projectA, status: 'active', handoff: { state: 'failed' } })
  assert.throws(() => w.recipients.targetOfProject('proj-A'), isRefusal([INVALID, UNAVAILABLE], 'handoff failed'))
  port.setProject('proj-A', { sessionId: SESSION.projectA, status: 'active', handoff: { state: 'queued' } })
  assert.deepEqual(w.recipients.targetOfProject('proj-A'), target, 'active again')
  assert.throws(() => w.recipients.targetOfProject('unknown-project'), isRefusal([INVALID, UNAVAILABLE], 'unknown project'))
  // Unavailable ports/answers.
  for (const [label, held, codes] of [
    ['no port', undefined, UNAVAILABLE], ['null port', null, UNAVAILABLE], ['empty port', {}, UNAVAILABLE],
    ['projectStanding not function', { projectHandoffState: () => null, projectSessionIdFor: () => null, projectIdForSession: () => null, projectStanding: 'x' }, [INVALID, UNAVAILABLE]],
    ['projectSessionIdFor throws', { projectHandoffState: () => null, projectSessionIdFor() { throw new Error('read') }, projectIdForSession() { throw new Error('read') }, projectStanding() { throw new Error('read') } }, [INVALID, UNAVAILABLE]],
  ]) {
    w.holder.port = held
    assert.throws(() => w.recipients.targetOfProject('proj-A'), isRefusal(codes, label))
  }
})

// ---------------------------------------------------------------------------
// activate / activateProject

test('P2-recipients activate: project target goes to activateProject (default awaitBinding), never activateMain; main still uses activateMain', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  const seen = []
  const sentinel = { marker: 'activated-project' }
  const w2 = await openWorld(t, {
    port: portWith(), activateProject: (target) => { seen.push(target); return sentinel },
  })
  const target = projectTarget(SESSION.projectA)
  assert.equal(await w2.recipients.activate(target), sentinel)
  assert.deepEqual(seen, [target])
  assert.deepEqual(w2.mainActivations, [], 'activateMain was not called for a project target')
  assert.equal(await w.recipients.activate(target), WAKE_DRIVER.awaitBinding, 'default activateProject waits')
  assert.equal(await w.recipients.activate(projectTarget(SESSION.main)), WAKE_DRIVER.awaitBinding, 'a project target naming main session is still a project lane')
  assert.deepEqual(w.mainActivations, [])
  assert.equal(await w.recipients.activate(MAIN_TARGET), w.main, 'main target uses activateMain')
  assert.equal(w.mainActivations.length, 1)
  assert.deepEqual(seen, [target])
})

// ---------------------------------------------------------------------------
// enqueueForProject

test('P2-recipients enqueueForProject: stamps target and delivery {projectId, taskId ?? null} for one input or an array', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  const keys = { one: 'proj-one', many: ['proj-m1', 'proj-m2'], task: 'proj-task', def: 'proj-def', main: 'main-default', mainTask: 'main-task' }
  await w.recipients.enqueueForProject('proj-A', wakeInput(keys.one))
  await w.recipients.enqueueForProject('proj-A', keys.many.map((key) => wakeInput(key)))
  await w.recipients.enqueueForProject('proj-A', wakeInput(keys.task), 't-open')
  await w.recipients.enqueueForProject('proj-B', wakeInput(keys.def), undefined)
  const targetA = projectTarget(SESSION.projectA)
  const targetB = projectTarget(SESSION.projectB)
  const stored = () => w.store.read().pending
  const byKey = new Map(stored().map((r) => [r.key, r]))
  for (const key of [keys.one, ...keys.many, keys.task]) {
    assert.deepEqual(byKey.get(key).target, targetA, key + ' target')
    assert.equal(byKey.get(key).delivery.projectId, 'proj-A')
  }
  for (const key of [keys.one, ...keys.many]) assert.equal(byKey.get(key).delivery.taskId, null, key + ' null taskId')
  assert.equal(byKey.get(keys.task).delivery.taskId, 't-open', 'explicit taskId stamped')
  assert.deepEqual(byKey.get(keys.def).target, targetB)
  assert.equal(byKey.get(keys.def).delivery.projectId, 'proj-B')
  assert.equal(byKey.get(keys.def).delivery.taskId, null, 'omitted taskId defaults null')
  // p_default resolves to main's lane with a p_default stamp; needs no Project port.
  w.holder.port = undefined
  await w.recipients.enqueueForProject('p_default', wakeInput(keys.main))
  await w.recipients.enqueueForProject('p_default', wakeInput(keys.mainTask), 't-main')
  const after = new Map(stored().map((r) => [r.key, r]))
  assert.deepEqual(after.get(keys.main).target, MAIN_TARGET)
  assert.deepEqual({ ...after.get(keys.main).delivery }, { projectId: 'p_default', taskId: null })
  assert.deepEqual(after.get(keys.mainTask).target, MAIN_TARGET)
  assert.deepEqual({ ...after.get(keys.mainTask).delivery }, { projectId: 'p_default', taskId: 't-main' })
})

test('P2-recipients enqueueForProject refusals: bad projectId/taskId, own target/delivery, unresolved target and queue refusal all-or-none, never main fallback', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  const empty = JSON.stringify(w.store.read().pending)
  for (const bad of [undefined, null, '', '   ', 0, true, {}, []]) {
    await assert.rejects(w.recipients.enqueueForProject(bad, wakeInput('bad-proj')), isRefusal(INVALID, 'projectId ' + JSON.stringify(bad)), 'bad projectId ' + JSON.stringify(bad))
  }
  for (const badTask of ['', '   ', 0, true, {}, []]) {
    await assert.rejects(w.recipients.enqueueForProject('proj-A', wakeInput('bad-task'), badTask), isRefusal(INVALID, 'taskId ' + JSON.stringify(badTask)), 'bad taskId ' + JSON.stringify(badTask))
  }
  const ownTargets = [MAIN_TARGET, taskTarget('session-t'), projectTarget(SESSION.projectA), { kind: 'project', sessionId: 'session-x' }]
  for (const target of ownTargets) {
    await assert.rejects(w.recipients.enqueueForProject('proj-A', wakeInput('own-target', { target })), isRefusal(INVALID, 'own target ' + JSON.stringify(target)))
    await assert.rejects(w.recipients.enqueueForProject('proj-A', [wakeInput('arr-ok'), wakeInput('own-target', { target })]), isRefusal(INVALID, 'array own target'))
  }
  for (const delivery of [null, {}, { projectId: 'proj-A', taskId: null }, { projectId: 'p_default', taskId: null }, 'delivery']) {
    await assert.rejects(w.recipients.enqueueForProject('proj-A', wakeInput('own-delivery', { delivery })), isRefusal(INVALID, 'own delivery ' + JSON.stringify(delivery)))
    await assert.rejects(w.recipients.enqueueForProject('p_default', wakeInput('own-delivery-main', { delivery })), isRefusal(INVALID, 'own delivery main ' + JSON.stringify(delivery)))
  }
  // Queue refusal propagates and records nothing; conflict too.
  await assert.rejects(w.recipients.enqueueForProject('proj-A', [wakeInput('q-ok'), wakeInput('q-bad', { wake: 'yes' })]), isRefusal(INVALID, 'queue refusal'))
  assert.equal(JSON.stringify(w.store.read().pending), empty, 'nothing recorded by refusals')
  await w.recipients.enqueueForProject('proj-A', wakeInput('conflict-key', { summary: 'first text' }))
  await assert.rejects(w.recipients.enqueueForProject('proj-A', wakeInput('conflict-key', { summary: 'second text' })), (error) => error?.code === 'wake-conflict')
  assert.equal(w.store.read().pending.filter((r) => r.key === 'conflict-key').length, 1)
  assert.equal(w.store.read().pending.find((r) => r.key === 'conflict-key').summary, 'first text')
  // Content never selects a destination.
  await w.recipients.enqueueForProject('proj-A', wakeInput('content-marker', {
    summary: 'for proj-B p_default main ' + SESSION.projectB,
    payloadRef: { projectId: 'proj-B', taskId: 't-moved', sessionId: SESSION.projectB },
  }))
  const marked = w.store.read().pending.find((r) => r.key === 'content-marker')
  assert.deepEqual(marked.target, projectTarget(SESSION.projectA))
  assert.equal(marked.delivery.projectId, 'proj-A')
  // Unresolved target propagates its refusal.
  w.holder.port = portWith()
  w.holder.port.setProject('proj-A', { sessionId: '', status: 'starting' })
  await assert.rejects(w.recipients.enqueueForProject('proj-A', wakeInput('unresolved')), isRefusal([INVALID, UNAVAILABLE], 'unresolved project'))
  w.holder.port = undefined
  await assert.rejects(w.recipients.enqueueForProject('proj-A', wakeInput('no-port')), isRefusal(UNAVAILABLE, 'no port'))
})

// ---------------------------------------------------------------------------
// withdrawForProjectTask

test('P2-recipients withdrawForProjectTask: resolves target and retires only matching {projectId, taskId} records as delivery-retired, returning {pending, continuation}', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  await w.recipients.enqueueForProject('proj-A', [wakeInput('w-a1'), wakeInput('w-a2')], 't-open')
  await w.recipients.enqueueForProject('proj-A', wakeInput('w-other'), 't-other')
  await w.recipients.enqueueForProject('proj-A', wakeInput('w-null'))
  // Also a project message record with taskId null on the same lane must not be withdrawn.
  const pm = {
    origin: WAKE_ORIGIN.projectMessage, source: 'fishball-core', target: projectTarget(SESSION.projectA),
    delivery: { projectId: 'proj-A', taskId: null }, payloadRef: { projectId: 'proj-A', fromSessionId: SESSION.main },
    key: 'w-pm', wake: true, summary: 'project message',
  }
  await w.queue.enqueue([pm])
  const result = await w.recipients.withdrawForProjectTask('proj-A', 't-open')
  assert.ok(result && typeof result === 'object', 'returns an object')
  assert.ok(Object.hasOwn(result, 'pending') && Object.hasOwn(result, 'continuation'), 'returns {pending, continuation}: ' + JSON.stringify(Object.keys(result)))
  const remaining = w.store.read().pending.filter((r) => r.target.kind === 'project').map((r) => r.key).sort()
  assert.deepEqual(remaining, ['w-null', 'w-other', 'w-pm'].sort(), 'only matching task records withdrawn')
  await until(() => ['w-a1', 'w-a2'].every((key) => w.settles.some((s) => s.key === key && s.outcome === OUTCOME.dismissed && s.reason === REASON.deliveryRetired)), 2_000)
  // p_default: target is MAIN_TARGET; only p_default-stamped matching task records are retired.
  await w.recipients.enqueueForProject('p_default', wakeInput('m-unstamped'))
  await w.recipients.enqueueForProject('p_default', [wakeInput('m-t1'), wakeInput('m-t2')], 't-main')
  await w.recipients.enqueueForProject('p_default', wakeInput('m-other'), 't-main-other')
  const mainResult = await w.recipients.withdrawForProjectTask('p_default', 't-main')
  assert.ok(Object.hasOwn(mainResult, 'pending') && Object.hasOwn(mainResult, 'continuation'))
  const mainKeys = w.store.read().pending.filter((r) => r.target.kind === 'main').map((r) => r.key).sort()
  assert.deepEqual(mainKeys, ['m-other', 'm-unstamped'].sort(), 'unstamped and other-task main records remain')
  // Invalid arguments refuse before effects.
  for (const [projectId, taskId] of [['', 't-open'], ['proj-A', ''], ['proj-A', '   '], ['proj-A', 7], [null, null]]) {
    await assert.rejects(w.recipients.withdrawForProjectTask(projectId, taskId), isRefusal(INVALID, 'withdraw invalid'))
  }
  w.holder.port = undefined
  await assert.rejects(w.recipients.withdrawForProjectTask('proj-A', 't-open'), isRefusal([INVALID, UNAVAILABLE], 'withdraw no port'))
})

// ---------------------------------------------------------------------------
// prepareProject / publishProject / isProjectAgent

test('P2-recipients project Agent lifecycle: prepare+publish binds a project lane, isProjectAgent reports it, dispose unbinds; old/new Agent of one lane', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  const target = projectTarget(SESSION.projectA)
  const live = w.agent(SESSION.projectA)
  const scope = agentScope()
  assert.equal(w.recipients.isProjectAgent(live), false, 'an unprepared Agent is not a project Agent')
  assert.equal(w.recipients.isProjectAgent(w.main), false, 'main is not a project Agent')
  w.recipients.prepareProject(scope, live)
  w.recipients.publishProject(live)
  assert.equal(w.recipients.isProjectAgent(live), true, 'published project Agent')
  await w.recipients.enqueueForProject('proj-A', wakeInput('life-1'))
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(live.followups.length, 1)
  assert.deepEqual(decodeWakeSource(live.followups[0]).map(({ key }) => key), ['life-1'])
  const { admitted } = await live.completeTurn([live.followups[0]])
  assert.deepEqual(admitted.flatMap((m) => decodeWakeSource(m).map(({ key }) => key)), ['life-1'])
  await sleep(50)
  await w.clock.flush()
  await until(() => !w.store.read().pending.some((r) => r.key === 'life-1'), 2_000)
  // Older Agent disposed, newer Agent keeps the lane.
  const newer = w.project(SESSION.projectA)
  await scope.dispose()
  assert.equal(w.recipients.isProjectAgent(live), false, 'disposed Agent is no longer a project Agent')
  const key2 = 'life-2'
  await w.recipients.enqueueForProject('proj-A', wakeInput(key2))
  await w.clock.advanceTo(w.clock.now() + CLOCK.windowMs)
  assert.equal(live.followups.length, 1, 'disposed older Agent gets nothing more')
  assert.equal(newer.live.followups.length, 1, 'newer Agent keeps the lane')
  assert.deepEqual(decodeWakeSource(newer.live.followups[0]).map(({ key }) => key), [key2])
  assert.equal(live.followups.length, 1)
  // An unprepared publish binds nothing; prepared-but-unpublished waits.
  const strayLive = w.agent('session-project-stray')
  assert.doesNotThrow(() => w.recipients.publishProject(strayLive))
  assert.equal(w.recipients.isProjectAgent(strayLive), false)
  const prepared = w.recipients
  const preparedLive = w.agent(SESSION.projectB)
  const preparedScope = agentScope()
  prepared.prepareProject(preparedScope, preparedLive)
  assert.equal(prepared.isProjectAgent(preparedLive), true, 'prepared project Agent recognized')
  await w.recipients.enqueueForProject('proj-B', wakeInput('prepared-only'))
  await w.clock.advanceTo(w.clock.now() + CLOCK.windowMs)
  assert.equal(preparedLive.followups.length, 0, 'prepared but unpublished receives nothing')
  w.recipients.publishProject(preparedLive)
  await w.clock.flush()
  assert.equal(preparedLive.followups.length, 1, 'published later receives it')
  assert.deepEqual(decodeWakeSource(preparedLive.followups[0]).map(({ key }) => key), ['prepared-only'])
})

// ---------------------------------------------------------------------------
// standing(MAIN_TARGET) and p_default stamps

test('P2-recipients standing(MAIN_TARGET): current with no identity (accepts ignored by view), accepts unstamped and valid p_default stamps, checks board for taskId', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  const mainTarget = w.recipients.standing(MAIN_TARGET)
  assert.deepEqual(viewStanding(mainTarget), { state: STANDING.current, reason: undefined, identity: undefined })
  assert.equal(typeof mainTarget.accepts, 'function', 'main standing carries accepts')
  assert.equal(mainTarget.accepts({ key: 'unstamped' }), true, 'unstamped records accepted')
  // Unstamped still accepted when the port is absent or throws.
  w.holder.port = undefined
  assert.deepEqual(viewStanding(w.recipients.standing(MAIN_TARGET)), { state: STANDING.current, reason: undefined, identity: undefined })
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'unstamped-no-port' }), true)
  w.holder.port = portWith()
  assert.equal(mainTarget.accepts({ key: 'p-default-null', delivery: { projectId: 'p_default', taskId: null } }), true, 'p_default project-level record')
  assert.equal(mainTarget.accepts({ key: 'p-default-task-open', delivery: { projectId: 'p_default', taskId: 't-main' } }), true, 'open p_default task')
  const port = w.holder.port
  port.setTask('t-main', { closing: true })
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'closing', delivery: { projectId: 'p_default', taskId: 't-main' } }), false, 'closing task withdraws')
  port.setTask('t-main', { closing: false, open: false })
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'closed', delivery: { projectId: 'p_default', taskId: 't-main' } }), false, 'closed task withdraws')
  port.setTask('t-main', { open: true, projectId: 'proj-A' })
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'moved', delivery: { projectId: 'p_default', taskId: 't-main' } }), false, 'task moved to another Project withdraws')
  port.setTask('t-main', { open: true, projectId: 'p_default' })
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'unknown-task', delivery: { projectId: 'p_default', taskId: 'nope' } }), false, 'unknown task withdraws')
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'other-project', delivery: { projectId: 'proj-A', taskId: null } }), false, 'non-p_default stamp is not accepted on main')
  // Unreadable board holds (undefined).
  w.holder.port = { taskStanding() { throw new Error('unreadable') }, taskProjectId() { throw new Error('unreadable') } }
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'hold-throw', delivery: { projectId: 'p_default', taskId: 't-main' } }), undefined, 'unreadable board holds')
  w.holder.port = { taskStanding: () => ({ taskSessionId: 's', generation: 1, open: true, closing: false, projectId: 'p_default' }) }
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'fallback-standing', delivery: { projectId: 'p_default', taskId: 't-main' } }), true, 'taskStanding.projectId suffices when taskProjectId is absent')
  w.holder.port = { taskStanding: () => ({ taskSessionId: 's', generation: 1, open: true, closing: false }) }
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: 'hold-missing', delivery: { projectId: 'p_default', taskId: 't-main' } }), undefined, 'no taskProjectId and no standing projectId is unreadable/hold')
  // Without an archived option/port weirdness main stays current.
  w.holder.archivedFn = () => { throw new Error('archive unreadable') }
  assert.deepEqual(viewStanding(w.recipients.standing(MAIN_TARGET)), { state: STANDING.current, reason: undefined, identity: undefined })
})

// ---------------------------------------------------------------------------
// standing(project target)

test('P2-recipients standing(project target) decision table: held unavailable / retired unbound / held archived / current {projectId}', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  const target = projectTarget(SESSION.projectA)
  const check = (label, expected) => {
    let answer
    assert.doesNotThrow(() => { answer = w.recipients.standing(target) }, label + ': standing never throws')
    assert.deepEqual(viewStanding(answer), expected, label)
    return answer
  }
  const current = check('bound active queued', CURRENT_PROJECT('proj-A'))
  assert.equal(typeof current.accepts, 'function', 'current project standing carries accepts')
  // Port missing/unreadable/malformed -> held unavailable.
  w.holder.port = undefined; check('no port', HELD(WHY.unavailable))
  w.holder.port = null; check('null port', HELD(WHY.unavailable))
  w.holder.port = {}; check('empty port', HELD(WHY.unavailable))
  w.holder.port = { ...portWith(), projectIdForSession() { throw new Error('read') } }; check('projectIdForSession throws', HELD(WHY.unavailable))
  w.holder.port = { ...portWith(), projectHandoffState() { throw new Error('read') } }; check('projectHandoffState throws', HELD(WHY.unavailable))
  w.holder.port = { ...portWith(), projectSessionIdFor() { throw new Error('read') } }
  const sessionThrow = viewStanding(w.recipients.standing(target))
  assert.ok(sessionThrow.state === STANDING.current || (sessionThrow.state === STANDING.held && sessionThrow.reason === WHY.unavailable), 'projectSessionIdFor throw: ' + JSON.stringify(sessionThrow))
  w.holder.port = { ...portWith(), projectStanding() { throw new Error('read') } }
  // The standing may be read from projectHandoffState/projectSessionIdFor; projectStanding throwing alone need not fail.
  assert.doesNotThrow(() => w.recipients.standing(target))
  w.holder.port = { ...portWith(), projectIdForSession: () => 42 }
  {
    const malformed = viewStanding(w.recipients.standing(target))
    assert.ok(JSON.stringify(malformed) === JSON.stringify(HELD(WHY.unavailable)) || JSON.stringify(malformed) === JSON.stringify(RETIRED_UNBOUND), 'malformed projectIdForSession is held unavailable or retired unbound: ' + JSON.stringify(malformed))
  }
  w.holder.port = { ...portWith(), projectHandoffState: () => 'bad' }
  {
    const malformed = viewStanding(w.recipients.standing(target))
    assert.ok(JSON.stringify(malformed) === JSON.stringify(HELD(WHY.unavailable)) || JSON.stringify(malformed) === JSON.stringify(RETIRED_UNBOUND), 'malformed handoff record refuses: ' + JSON.stringify(malformed))
  }
  // Retired unbound.
  w.holder.port = { ...portWith(), projectIdForSession: () => null }; check('session not any Project', RETIRED_UNBOUND)
  w.holder.port = { ...portWith(), projectIdForSession: () => undefined }; check('session unknown', RETIRED_UNBOUND)
  const mismatched = (sessionId) => {
    const port = portWith()
    const row = port.projects.get('proj-A')
    port.projects.set('proj-A', { ...row, sessionId, projectSessionId: sessionId })
    port.projectStanding = (projectId) => ({ projectId, projectSessionId: sessionId, status: 'active', handoff: { state: 'queued' } })
    return port
  }
  w.holder.port = mismatched('session-other')
  check('record names another session', RETIRED_UNBOUND)
  w.holder.port = mismatched(null)
  check('record names no session', RETIRED_UNBOUND)
  // Status/handoff unavailable.
  w.holder.port = portWith()
  w.holder.port.setProject('proj-A', { status: 'starting', handoff: { requestId: 'r', state: 'reserved' } }); check('status starting', HELD(WHY.unavailable))
  w.holder.port.setProject('proj-A', { status: 'start-failed', handoff: { requestId: 'r', state: 'failed' } }); check('status start-failed', HELD(WHY.unavailable))
  w.holder.port.setProject('proj-A', { status: 'active', handoff: { requestId: 'r', state: 'failed' } }); check('handoff failed', HELD(WHY.unavailable))
  w.holder.port.setProject('proj-A', { status: 'active', handoff: { requestId: 'r', state: 'reserved' } })
  // Active/reserved may be unavailable; active/queued and active/admitted are current.
  const reservedView = viewStanding(w.recipients.standing(target))
  assert.ok([JSON.stringify(CURRENT_PROJECT('proj-A')), JSON.stringify(HELD(WHY.unavailable))].includes(JSON.stringify(reservedView)), 'active/reserved: ' + JSON.stringify(reservedView))
  w.holder.port.setProject('proj-A', { status: 'active', handoff: { requestId: 'r', state: 'queued' } })
  check('active queued again', CURRENT_PROJECT('proj-A'))
  w.holder.port.setProject('proj-A', { status: 'active', handoff: { requestId: 'r', state: 'admitted' } })
  check('active admitted', CURRENT_PROJECT('proj-A'))
  // Archived.
  w.holder.archivedFn = (sessionId) => sessionId === SESSION.projectA
  check('archived', HELD(WHY.archived))
  w.holder.archivedFn = () => { throw new Error('archive registry unreadable') }
  check('archive registry throws', HELD(WHY.unavailable))
  w.holder.archivedFn = undefined
  // Another project target is unaffected.
  w.holder.port.setProject('proj-A', { status: 'active', handoff: { state: 'queued' } })
  assert.deepEqual(viewStanding(w.recipients.standing(projectTarget(SESSION.projectB))), CURRENT_PROJECT('proj-B'))
})

test('P2-recipients project standing.accepts: project match, taskId null, task standing open/not closing and current project; moved/closed false, unreadable hold', async (t) => {
  const w = await openWorld(t, { port: portWith() })
  const target = projectTarget(SESSION.projectA)
  const view = () => w.recipients.standing(target)
  assert.equal(typeof view().accepts, 'function')
  assert.equal(view().accepts({ key: 'null-task', delivery: { projectId: 'proj-A', taskId: null } }), true, 'taskId null accepted')
  assert.equal(view().accepts({ key: 'open-task', delivery: { projectId: 'proj-A', taskId: 't-open' } }), true, 'open task in the project')
  assert.equal(view().accepts({ key: 'other-project', delivery: { projectId: 'proj-B', taskId: null } }), false, 'projectId must match')
  assert.equal(view().accepts({ key: 'missing-delivery' }), false, 'no delivery cannot match a project')
  assert.equal(view().accepts({ key: 'other-task-project', delivery: { projectId: 'proj-A', taskId: 't-moved' } }), false, 'task moved to another Project withdraws')
  assert.equal(view().accepts({ key: 'closing-task', delivery: { projectId: 'proj-A', taskId: 't-closing' } }), false, 'closing task withdraws')
  assert.equal(view().accepts({ key: 'closed-task', delivery: { projectId: 'proj-A', taskId: 't-closed' } }), false, 'closed task withdraws')
  assert.equal(view().accepts({ key: 'unknown-task', delivery: { projectId: 'proj-A', taskId: 'unknown' } }), false, 'unknown task withdraws')
  // Moved state transition is read live.
  const port = w.holder.port
  port.setTask('t-open', { projectId: 'proj-B' })
  assert.equal(view().accepts({ key: 'moved-live', delivery: { projectId: 'proj-A', taskId: 't-open' } }), false)
  port.setTask('t-open', { projectId: 'proj-A' })
  assert.equal(view().accepts({ key: 'back-live', delivery: { projectId: 'proj-A', taskId: 't-open' } }), true)
  port.setTask('t-open', { closing: true })
  assert.equal(view().accepts({ key: 'closing-live', delivery: { projectId: 'proj-A', taskId: 't-open' } }), false)
  port.setTask('t-open', { closing: false, open: false })
  assert.equal(view().accepts({ key: 'closed-live', delivery: { projectId: 'proj-A', taskId: 't-open' } }), false)
  port.setTask('t-open', { open: true })
  // Board reads unreadable/missing/malformed -> undefined hold.
  w.holder.port = { ...port, taskStanding() { throw new Error('unreadable') } }
  assert.equal(view().accepts({ key: 'hold-throw', delivery: { projectId: 'proj-A', taskId: 't-open' } }), undefined)
  w.holder.port = { ...port }
  delete w.holder.port.taskStanding
  assert.equal(view().accepts({ key: 'hold-missing', delivery: { projectId: 'proj-A', taskId: 't-open' } }), undefined)
  w.holder.port = { ...port, taskStanding: () => 'bad' }
  assert.equal(view().accepts({ key: 'hold-malformed', delivery: { projectId: 'proj-A', taskId: 't-open' } }), undefined)
  w.holder.port = { ...port, taskStanding: () => ({ taskSessionId: 's', generation: 1, open: 'yes', closing: false, projectId: 'proj-A' }) }
  assert.equal(view().accepts({ key: 'hold-open-type', delivery: { projectId: 'proj-A', taskId: 't-open' } }), undefined)
  // Task project resolution: taskProjectId when available, else taskStanding.projectId.
  w.holder.port = portWith({ omitTaskProjectId: true })
  assert.equal(view().accepts({ key: 'from-standing', delivery: { projectId: 'proj-A', taskId: 't-open' } }), true, 'uses taskStanding.projectId when taskProjectId is absent')
  w.holder.port = portWith()
  w.holder.port.taskStanding = () => ({ taskSessionId: 'task-open', generation: 1, open: true, closing: false })
  assert.equal(view().accepts({ key: 'from-taskProjectId', delivery: { projectId: 'proj-A', taskId: 't-open' } }), true, 'uses port.taskProjectId when taskStanding carries no projectId')
})

test('PS1W-STOP-DT-01 standing(task target) over taskStanding.stopped: true holds the lane; false or absent is current; a non-boolean is an unreadable standing (held unavailable); cleared, it is current again; another task and main are untouched', async (t) => {
  const own = taskTarget('session-task-stop')
  const other = taskTarget('session-task-other')
  const row = { projectId: 'proj-A', open: true, generation: 3 }
  const port = boardPort({ tasks: { 't-stop': { ...row, taskSessionId: 'session-task-stop' }, 't-other': { ...row, taskSessionId: 'session-task-other' } }, projects: structureClone(PROJECTS) })
  const read = port.taskStanding
  let stopped
  port.taskStanding = (taskId) => { const answer = read(taskId); return taskId === 't-stop' && stopped !== undefined ? { ...answer, stopped } : answer }
  const w = await openWorld(t, { port })
  const current = { state: STANDING.current, reason: undefined, identity: { taskId: 't-stop', generation: 3 } }
  const view = () => viewStanding(w.recipients.standing(own))
  for (const value of [undefined, false]) { stopped = value; assert.deepEqual(view(), current, 'stopped ' + value) }
  stopped = true
  assert.equal(view().state, STANDING.held, 'stopped true holds the lane')
  assert.notEqual(view().reason, WHY.unavailable, 'a stop is a known state, not an unreadable one')
  assert.deepEqual(viewStanding(w.recipients.standing(other)), { ...current, identity: { taskId: 't-other', generation: 3 } }, 'another task is untouched')
  assert.equal(w.recipients.standing(MAIN_TARGET).state, STANDING.current, 'main is untouched')
  for (const value of ['true', 1, 0, null, {}, []]) { stopped = value; assert.deepEqual(view(), HELD(WHY.unavailable), 'stopped ' + JSON.stringify(value)) }
  stopped = false
  assert.deepEqual(view(), current, 'cleared')
})

test('P2-recipients standing(task target) and main remain unchanged controls', async (t) => {
  const w = await openWorld(t, {
    port: boardPort({ tasks: { 't-open': { taskSessionId: 'session-task-ctrl', projectId: 'proj-A', open: true, generation: 3 } }, projects: structureClone(PROJECTS) }),
  })
  const answer = w.recipients.standing(taskTarget('session-task-ctrl'))
  assert.deepEqual(viewStanding(answer), { state: STANDING.current, reason: undefined, identity: { taskId: 't-open', generation: 3 } })
  w.holder.port.setTask('t-open', { open: false })
  assert.deepEqual(viewStanding(w.recipients.standing(taskTarget('session-task-ctrl'))), HELD(WHY.closed))
  w.holder.archived.add('session-task-ctrl')
  w.holder.port.setTask('t-open', { open: true })
  assert.deepEqual(viewStanding(w.recipients.standing(taskTarget('session-task-ctrl'))), HELD(WHY.archived))
})
