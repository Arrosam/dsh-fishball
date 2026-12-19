/**
 * P2 project-message queue record, message construction, matching/digest, and driver delivery
 * (raw source exactness, solo handoff, idempotency/conflict, standing.accepts, cold/busy lanes).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
import { until } from 'fishball-test-helpers/wait'
import { REASON } from '../../contracts/constants.js'
import {
  storeModule, queueModule, messageModule, driverModule,
  openWorld, openWakeStore, createWakeQueue, MAIN_TARGET, WAKE_STORE, taskTarget,
  SESSION, DSH, boardPort, dueAfter, pendingKeys, storedKeys,
} from './p2-wake-world.mjs'

const { emptyQueueState } = storeModule
const projectTarget = storeModule.projectTarget
const projectMessageIdOf = storeModule.projectMessageIdOf ?? queueModule.projectMessageIdOf
const { buildProjectMessage, projectMessageMatches, wakeDigest, buildWakeMessage } = messageModule
const isProjectMessage = messageModule.isProjectMessage ?? messageModule.isProjectMessageMessage
const { WAKE_DRIVER } = driverModule
const OUTCOME = WAKE_STORE.outcome
const project = { projectId: 'proj-A', sessionId: SESSION.projectA, status: 'active', handoff: { requestId: 'req-A', state: 'queued' }, messageId: 'fb_project_brief_proj-A' }
const pmRecord = (target, key, overrides = {}) => ({
  origin: WAKE_ORIGIN.projectMessage,
  source: 'fishball-core',
  target,
  delivery: { projectId: 'proj-A', taskId: null },
  payloadRef: { projectId: 'proj-A', fromSessionId: SESSION.main },
  key,
  wake: true,
  summary: 'exact project text ' + key,
  ...overrides,
})
const pluginRecord = (target, key, overrides = {}) => ({
  origin: WAKE_ORIGIN.plugin, source: 'fbtest-p2', key, wake: true, summary: 'plugin ' + key, payloadRef: { key }, target, ...overrides,
})
const wakeInput = (key, overrides = {}) => ({ origin: WAKE_ORIGIN.plugin, source: 'fbtest-p2', key, wake: true, summary: 'summary ' + key, payloadRef: { key }, ...overrides })
const isProjectSource = (message) => message?.source?.kind === 'fishball-project-message'
const rawMessageFor = (target, record) => buildProjectMessage(projectMessageIdOf(target, record.key), record)

function fakeStorage() {
  const disk = { value: emptyQueueState() }
  const ctx = { storage: { domain: { open: async () => ({ global: {
    get: () => structuredClone(disk.value),
    async set(next) { disk.value = structuredClone(next) },
  }, close() {} }) } } }
  return { disk, ctx }
}

test('P2-queue project message: solo handoff id is projectMessageIdOf(target, key), never mixed with board/composite records; composite ids unchanged', async (t) => {
  const { disk, ctx } = fakeStorage()
  const store = await openWakeStore(ctx, { defineDomain: (spec) => spec })
  const queue = createWakeQueue({ store, now: () => 1_000_000, delaySeconds: () => 0 })
  t.after(() => queue.close())
  const target = projectTarget(SESSION.projectA)
  const caller = 'caller-solo'
  const solo = pmRecord(target, caller)
  await queue.enqueue([solo])
  const port = queue.forTarget(target)
  const handoff = port.take()
  assert.ok(handoff, 'a project message record is taken')
  assert.equal(handoff.messageId, projectMessageIdOf(target, caller))
  assert.deepEqual(port.pending(), [], 'handed to its own take')
  await port.settle(handoff.messageId, OUTCOME.admitted)
  assert.equal(store.read().pending.length, 0, 'settled')

  // Mixed with a plugin record on the same project lane: each is its own handoff and the
  // project message handoff never carries the plugin record (nor vice versa).
  const disk2 = { value: emptyQueueState() }
  const ctx2 = { storage: { domain: { open: async () => ({ global: {
    get: () => structuredClone(disk2.value), async set(next) { disk2.value = structuredClone(next) },
  }, close() {} }) } } }
  const store2 = await openWakeStore(ctx2, { defineDomain: (spec) => spec })
  const queue2 = createWakeQueue({ store: store2, now: () => 1_000_000, delaySeconds: () => 0 })
  t.after(() => queue2.close())
  const pluginKey = 'plugin-with-project-message'
  const pmKey = 'project-with-plugin'
  await queue2.enqueue([
    pluginRecord(target, pluginKey, { delivery: { projectId: 'proj-A', taskId: null } }),
    pmRecord(target, pmKey),
  ])
  const lane = queue2.forTarget(target)
  const first = lane.take()
  assert.ok(first)
  const pmId = projectMessageIdOf(target, pmKey)
  const inspectComposite = (copy) => decodeWakeSource(buildWakeMessage(copy.messageId, lane.members(copy.messageId))).map(({ key }) => key)
  let second
  if (first.messageId === pmId) {
    await lane.settle(first.messageId, OUTCOME.admitted)
    second = lane.take()
    assert.ok(second)
    assert.deepEqual(inspectComposite(second), [pluginKey], 'the plugin handoff carries no project message')
  } else {
    assert.deepEqual(inspectComposite(first), [pluginKey], 'the first handoff is the plugin alone')
    await lane.settle(first.messageId, OUTCOME.admitted)
    second = lane.take()
    assert.ok(second)
    assert.equal(second.messageId, pmId, 'the project message is handed separately under its deterministic id')
  }
  assert.notEqual(first.messageId, second.messageId)

  // Existing composite take and messageIdOf remain unchanged for ordinary plugin records.
  const disk3 = { value: emptyQueueState() }
  const ctx3 = { storage: { domain: { open: async () => ({ global: {
    get: () => structuredClone(disk3.value), async set(next) { disk3.value = structuredClone(next) },
  }, close() {} }) } } }
  const store3 = await openWakeStore(ctx3, { defineDomain: (spec) => spec })
  const queue3 = createWakeQueue({ store: store3, now: () => 1_000_000, delaySeconds: () => 0 })
  t.after(() => queue3.close())
  const taskLane = taskTarget('session-task')
  await queue3.enqueue([pluginRecord(taskLane, 'c1'), pluginRecord(taskLane, 'c2')])
  const taskPort = queue3.forTarget(taskLane)
  const composite = taskPort.take()
  const members = taskPort.members(composite.messageId)
  assert.deepEqual(decodeWakeSource(buildWakeMessage(composite.messageId, members)).map(({ key }) => key), ['c1', 'c2'])
  assert.equal(composite.messageId, queueModule.messageIdOf(members.map(({ seq }) => seq), taskLane))
})

test('P2-queue project message idempotency/conflict: same caller id+text one record; same id different text is wake-conflict and changes nothing', async (t) => {
  const { disk, ctx } = fakeStorage()
  const store = await openWakeStore(ctx, { defineDomain: (spec) => spec })
  const queue = createWakeQueue({ store, now: () => 1_000_000, delaySeconds: () => 0 })
  t.after(() => queue.close())
  const target = projectTarget(SESSION.projectA)
  const original = pmRecord(target, 'caller-same', { summary: 'the exact text' })
  await queue.enqueue([original])
  await queue.enqueue([structuredClone(original)])
  const stored = () => store.read().pending.filter((r) => r.origin === WAKE_ORIGIN.projectMessage)
  assert.equal(stored().length, 1, 'same caller id and text is idempotent')
  assert.equal(stored()[0].summary, 'the exact text')
  const before = structuredClone(disk.value)
  await assert.rejects(queue.enqueue([pmRecord(target, 'caller-same', { summary: 'different text' })]), (error) => error?.code === 'wake-conflict')
  assert.deepEqual(disk.value, before, 'conflict changes nothing')
  assert.equal(stored().length, 1)
  assert.equal(stored()[0].summary, 'the exact text')
})

test('P2-message API: message.js exports isProjectMessage(message)', () => {
  assert.equal(typeof messageModule.isProjectMessage, 'function')
})

test('P2-message buildProjectMessage/isProjectMessage/projectMessageMatches: exact frozen user message and exact source/content checks', () => {
  const target = projectTarget(SESSION.projectA)
  const key = 'caller-msg'
  const record = pmRecord(target, key, { summary: 'exact\ntext 🚀   ' })
  const messageId = projectMessageIdOf(target, key)
  const built = buildProjectMessage(messageId, record)
  assert.deepEqual(built, {
    id: messageId, role: 'user', content: [{ type: 'text', text: record.summary }],
    source: { kind: 'fishball-project-message', projectId: 'proj-A', fromSessionId: SESSION.main },
  })
  assert.deepEqual(Object.keys(built.source).sort(), ['fromSessionId', 'kind', 'projectId'], 'exact source keys only')
  assert.equal(Object.isFrozen(built), true)
  assert.equal(isProjectMessage(built), true)
  assert.equal(isProjectMessage(structuredClone(built)), true)
  assert.equal(isProjectMessage({ id: 'x', role: 'user', content: [{ type: 'text', text: 'x' }], source: { kind: 'user' } }), false)
  assert.equal(isProjectMessage({ source: { kind: 'fishball-wake', version: 1, items: [] } }), false)
  assert.equal(isProjectMessage({ source: { kind: 'fishball-project-brief', projectId: 'proj-A' } }), false)
  for (const bad of [null, undefined, 'project message', 7, {}]) assert.equal(isProjectMessage(bad), false)

  assert.equal(projectMessageMatches(record, built, messageId), true)
  const cloneMessage = () => structuredClone(built)
  const mismatch = [
    ['wrong expected id', () => built, messageId + 'x'],
    ['wrong message id', () => ({ ...cloneMessage(), id: 'other' }), messageId],
    ['wrong role', () => ({ ...cloneMessage(), role: 'assistant' }), messageId],
    ['different text', () => { const m = cloneMessage(); m.content[0].text = 'changed'; return m }, messageId],
    ['content type', () => { const m = cloneMessage(); m.content[0].type = 'image'; return m }, messageId],
    ['extra content block', () => { const m = cloneMessage(); m.content.push({ type: 'text', text: 'extra' }); return m }, messageId],
    ['extra source key', () => { const m = cloneMessage(); m.source.extra = true; return m }, messageId],
    ['source kind', () => { const m = cloneMessage(); m.source.kind = 'user'; return m }, messageId],
    ['source project', () => { const m = cloneMessage(); m.source.projectId = 'proj-other'; return m }, messageId],
    ['source from', () => { const m = cloneMessage(); m.source.fromSessionId = 'session-other'; return m }, messageId],
    ['message null', () => null, messageId],
    ['message undefined', () => undefined, messageId],
  ]
  for (const [label, make, expectedId] of mismatch) {
    assert.equal(projectMessageMatches(record, make(), expectedId), false, label)
  }
  assert.equal(projectMessageMatches(pmRecord(target, key, { summary: 'edited record' }), built, messageId), false, 'record summary differs')
  assert.equal(projectMessageMatches(pmRecord(target, key, { payloadRef: { projectId: 'proj-A', fromSessionId: 'session-other' } }), built, messageId), false, 'record fromSessionId differs')
  assert.equal(projectMessageMatches(pmRecord(target, key, { payloadRef: { projectId: 'proj-other', fromSessionId: SESSION.main } }), built, messageId), false, 'record projectId differs')
})

test('P2-message wakeDigest: stable raw project-message digest covers content and source', () => {
  const message = buildProjectMessage('msg-id', pmRecord(projectTarget(SESSION.projectA), 'caller', { summary: 'digest text' }))
  const digest = wakeDigest(message)
  assert.equal(typeof digest, 'string')
  assert.ok(digest.length > 0)
  assert.equal(wakeDigest(structuredClone(message)), digest, 'same content and source gives the same digest')
  const editedText = structuredClone(message)
  editedText.content[0].text += ' changed'
  assert.notEqual(wakeDigest(editedText), digest, 'content is covered')
  const editedProject = structuredClone(message)
  editedProject.source.projectId = 'proj-B'
  assert.notEqual(wakeDigest(editedProject), digest, 'source projectId is covered')
  const editedFrom = structuredClone(message)
  editedFrom.source.fromSessionId = 'session-other'
  assert.notEqual(wakeDigest(editedFrom), digest, 'source fromSessionId is covered')
})

// ---------------------------------------------------------------------------
// Driver: raw exact-source project messages and standing.accepts

function projectPort(extraTasks = {}) {
  return boardPort({
    projects: { 'proj-A': project },
    tasks: {
      'task-open': { taskSessionId: 'task-session-open', projectId: 'proj-A', open: true },
      'task-closed': { taskSessionId: 'task-session-closed', projectId: 'proj-A', open: false },
      'task-closing': { taskSessionId: 'task-session-closing', projectId: 'proj-A', open: true, closing: true },
      'task-moved': { taskSessionId: 'task-session-moved', projectId: 'proj-B', open: true },
      ...extraTasks,
    },
  })
}

test('P2-driver raw project message: idle project lane delivers the exact frozen raw message once, not composite, and settles it', async (t) => {
  const w = await openWorld(t, { port: projectPort() })
  const target = projectTarget(SESSION.projectA)
  const lane = w.project(SESSION.projectA)
  const caller = 'driver-caller-1'
  const record = pmRecord(target, caller, { summary: 'hello project\nexact text' })
  await w.queue.enqueue([record])
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(lane.live.followups.length, 1, 'delivered once')
  const delivered = lane.live.followups[0]
  assert.deepEqual(delivered, buildProjectMessage(projectMessageIdOf(target, caller), record))
  assert.equal(isProjectSource(delivered), true)
  assert.equal(delivered.source.kind === 'fishball-wake', false, 'raw, not composite')
  assert.equal(Object.isFrozen(delivered), true, 'delivered frozen')
  const { admitted } = await lane.live.completeTurn([delivered])
  assert.equal(admitted.length, 1)
  await sleep(50)
  await w.clock.flush()
  await until(() => !w.store.read().pending.some((r) => r.key === caller), 2_000)
  assert.equal(w.store.read().pending.some((r) => r.key === caller), false, 'admitted record settled')
  const terminal = w.store.read().terminal.filter((entry) => entry.key === caller)
  assert.ok(terminal.some((entry) => entry.outcome === OUTCOME.admitted), 'admitted terminal receipt')
  await w.clock.advance(w.clock.now() + 60_000)
  assert.equal(lane.live.followups.length, 1, 'never delivered twice')
  assert.equal(w.main.followups.length, 0, 'main never receives it')
  assert.deepEqual(w.mainActivations, [])
})

test('P2-driver cold project lane: default activateProject waits like awaitBinding, never main; publishing delivers the raw record once', async (t) => {
  const w = await openWorld(t, { port: projectPort(), withMain: false })
  assert.equal(await w.recipients.activate(projectTarget(SESSION.projectA)), WAKE_DRIVER.awaitBinding)
  const target = projectTarget(SESSION.projectA)
  const caller = 'cold-caller'
  await w.queue.enqueue([pmRecord(target, caller)])
  const due = dueAfter(w)
  await w.clock.advanceTo(due)
  assert.equal(w.clock.scheduled(), 0, 'cold project lane keeps no retry timer')
  assert.deepEqual(pendingKeys(w, target), [caller])
  assert.ok(w.store.read().pending.some((r) => r.key === caller), 'record stays durably pending')
  assert.deepEqual(w.mainActivations, [])
  await w.clock.advance(WAKE_DRIVER.retryMs * 2)
  assert.deepEqual(w.mainActivations, [], 'never main')
  const lane = w.project(SESSION.projectA)
  await w.clock.flush()
  assert.equal(lane.live.followups.length, 1)
  assert.deepEqual(lane.live.followups[0], rawMessageFor(target, pmRecord(target, caller)))
  assert.equal(w.main?.followups?.length ?? 0, 0)
})

test('P2-driver cold project lane activation: recipients.activate -> activateProject(target); custom activation can publish and receive delivery', async (t) => {
  const target = projectTarget(SESSION.projectA)
  let world
  const activated = []
  const created = []
  world = await openWorld(t, {
    port: projectPort(),
    activateProject: (asked) => {
      activated.push(asked)
      const lane = world.project(SESSION.projectA)
      created.push(lane.live)
      return lane.live
    },
  })
  // The direct recipients.activate path calls the option with the exact target and answers its agent.
  assert.equal(await world.recipients.activate(target), created[0])
  assert.deepEqual(activated, [target])
  // A fresh world with the option: a cold due record activates and delivers through the returned agent.
  let world2
  const activated2 = []
  const created2 = []
  world2 = await openWorld(t, {
    port: projectPort(), withMain: false,
    activateProject: (asked) => {
      activated2.push(asked)
      const lane = world2.project(SESSION.projectA)
      created2.push(lane.live)
      return lane.live
    },
  })
  await world2.queue.enqueue([pmRecord(target, 'activated-caller')])
  await world2.clock.advanceTo(dueAfter(world2))
  assert.deepEqual(activated2, [target], 'activateProject called with the project target')
  assert.equal(created2.length, 1, 'activated once')
  assert.equal(created2[0].followups.length, 1, 'the activated lane receives its record')
  assert.equal(isProjectSource(created2[0].followups[0]), true)
  assert.deepEqual(world.mainActivations, [])
  assert.deepEqual(world2.mainActivations, [])
})

test('P2-driver busy project lane: waits through the busy turn, then delivers once when idle (turn end)', async (t) => {
  const w = await openWorld(t, { port: projectPort() })
  const target = projectTarget(SESSION.projectA)
  const lane = w.project(SESSION.projectA)
  const caller = 'busy-caller'
  // Start a project turn and leave it running across the record's deadline.
  const owner = { id: 'owner-p2', role: 'user', source: DSH.ownerSource, content: [{ type: 'text', text: 'owner turn' }] }
  const decision = await lane.live.claim([owner])
  assert.equal(decision.kind, DSH.enterStep, 'the owner turn enters its step')
  await lane.live.admit(decision)
  await w.queue.enqueue([pmRecord(target, caller, { summary: 'busy project text' })])
  await w.clock.advanceTo(dueAfter(w) + 5_000)
  assert.equal(lane.live.followups.length, 0, 'a busy project lane is not interrupted')
  assert.deepEqual(pendingKeys(w, target), [caller], 'record stays pending')
  await lane.live.endTurn()
  await w.clock.advance(WAKE_DRIVER.retryMs * 2)
  assert.equal(lane.live.followups.length, 1, 'delivered after the turn ends')
  assert.deepEqual(lane.live.followups[0], rawMessageFor(target, pmRecord(target, caller, { summary: 'busy project text' })))
  assert.equal(w.main.followups.length, 0)
})

test('P2-driver standing.accepts isolation on a bound task agent: true delivered, false withdrawn, undefined held then delivered when accepted; no-accepts rows use identity equality', async (t) => {
  const target = taskTarget('session-accepts-2')
  const keyTrue = 'accepts2-true'
  const keyFalse = 'accepts2-false'
  const keyHold = 'accepts2-hold'
  const identity = { taskId: 'task-A', generation: 1 }
  const decisions = new Map([[keyTrue, true], [keyFalse, false], [keyHold, undefined]])
  const w = await openWorld(t, {
    standing: (asked) => asked.kind === 'task'
      ? { state: WAKE_DRIVER.standing.current, identity, accepts: (record) => decisions.get(record.key) }
      : { state: WAKE_DRIVER.standing.current },
  })
  const { live } = w.task('session-accepts-2')
  const record = (key, delivery = identity) => pluginRecord(target, key, { delivery })
  await w.queue.enqueue([record(keyTrue), record(keyFalse), record(keyHold)])
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(live.followups.length, 1, 'true delivered alone')
  const keysOf = (message) => decodeWakeSource(message).map(({ key }) => key)
  assert.deepEqual(keysOf(live.followups[0]), [keyTrue])
  assert.deepEqual(pendingKeys(w, target), [keyHold], 'false withdrawn, undefined held')
  await until(() => w.settles.some((s) => s.key === keyFalse && s.outcome === OUTCOME.dismissed && s.reason === REASON.deliveryRetired), 2_000)
  const { admitted } = await live.completeTurn([live.followups[0]])
  assert.deepEqual(admitted.flatMap(keysOf), [keyTrue])
  await sleep(50)
  await w.clock.flush()
  assert.equal(live.followups.length, 1, 'still held')
  // Change the record's verdict to true: the held record is now deliverable.
  decisions.set(keyHold, true)
  w.driver.recheck(target)
  await w.clock.flush()
  assert.equal(live.followups.length, 2, 'held record delivered once accepted')
  assert.deepEqual(keysOf(live.followups[1]), [keyHold])
  await live.completeTurn([live.followups[1]])
  await sleep(50)
  await w.clock.flush()
  assert.deepEqual(pendingKeys(w, target), [])

  // Deliberately false despite matching identity: withdraws (deliverable only true).
  const w2 = await openWorld(t, {
    standing: (asked) => asked.kind === 'task'
      ? { state: WAKE_DRIVER.standing.current, identity, accepts: () => false }
      : { state: WAKE_DRIVER.standing.current },
  })
  const second = w2.task('session-accepts-2')
  await w2.queue.enqueue([record('false-even-matching')])
  await w2.clock.advanceTo(dueAfter(w2))
  assert.equal(second.live.followups.length, 0)
  assert.deepEqual(pendingKeys(w2, target), [])
  await until(() => w2.settles.some((s) => s.key === 'false-even-matching' && s.outcome === OUTCOME.dismissed && s.reason === REASON.deliveryRetired), 2_000)
  // accepts true overrides a differing identity (project lanes rely on accepts, not deep equality).
  const w3 = await openWorld(t, {
    standing: (asked) => asked.kind === 'task'
      ? { state: WAKE_DRIVER.standing.current, identity, accepts: () => true }
      : { state: WAKE_DRIVER.standing.current },
  })
  const third = w3.task('session-accepts-2')
  await w3.queue.enqueue([record('true-other-identity', { taskId: 'task-A', generation: 9 })])
  await w3.clock.advanceTo(dueAfter(w3))
  assert.equal(third.live.followups.length, 1, 'accepts true delivers even with another identity')
  // No accepts: identity deep-equality decides.
  const w4 = await openWorld(t, {
    standing: (asked) => asked.kind === 'task'
      ? { state: WAKE_DRIVER.standing.current, identity }
      : { state: WAKE_DRIVER.standing.current },
  })
  const fourth = w4.task('session-accepts-2')
  await w4.queue.enqueue([record('identity-matches'), record('identity-differs', { taskId: 'task-A', generation: 2 })])
  await w4.clock.advanceTo(dueAfter(w4))
  assert.equal(fourth.live.followups.length, 1)
  assert.deepEqual(decodeWakeSource(fourth.live.followups[0]).map(({ key }) => key), ['identity-matches'])
  assert.deepEqual(pendingKeys(w4, target), [])
  await until(() => w4.settles.some((s) => s.key === 'identity-differs' && s.outcome === OUTCOME.dismissed && s.reason === REASON.deliveryRetired), 2_000)
})

// ---------------------------------------------------------------------------
// Regressions: per-record Project stamp re-evaluation at admission and withdrawal

const wakeKeysOf = (message) => decodeWakeSource(message).map(({ key }) => key)
const admittedWakeKeys = (admitted) => admitted.flatMap((message) => message?.source?.kind === 'fishball-wake' ? wakeKeysOf(message) : [])

async function deliverValidMemberLater(w, live, alreadyDelivered, validKey, staleKey) {
  const admitted = []
  let index = alreadyDelivered
  for (let attempt = 0; attempt < 12 && !admitted.includes(validKey); attempt += 1) {
    if (live.followups.length > index) {
      const message = live.followups[index]
      index += 1
      const keys = message?.source?.kind === 'fishball-wake' ? wakeKeysOf(message) : []
      assert.ok(!keys.includes(staleKey), 'the stale record is never re-handed')
      const turn = await live.completeTurn([message])
      admitted.push(...admittedWakeKeys(turn.admitted))
    } else {
      await w.clock.advance(WAKE_DRIVER.retryMs * 2)
    }
  }
  return admitted
}

async function assertStaleRetired(w, staleKey) {
  await until(() => w.settles.some((s) => s.key === staleKey && s.outcome === OUTCOME.dismissed && s.reason === REASON.deliveryRetired), 2_000)
  assert.ok(!w.store.read().pending.some((r) => r.key === staleKey), 'stale record is not pending')
}

function multiProjectPort() {
  return boardPort({
    projects: { 'proj-A': project },
    tasks: {
      't-stale': { taskSessionId: 'task-session-stale', projectId: 'proj-A', open: true },
      't-valid': { taskSessionId: 'task-session-valid', projectId: 'proj-A', open: true },
      't-other': { taskSessionId: 'task-session-other', projectId: 'proj-A', open: true },
    },
  })
}

for (const [variant, mutate] of [
  ['moved', (port, taskId) => port.setTask(taskId, { projectId: 'proj-B' })],
  ['closed', (port, taskId) => port.setTask(taskId, { open: false })],
]) {
  test('P2-driver pre-step ' + variant + ' Project task: a composite handed before the task ' + variant + ' admits the valid member only, withdraws the stale record and re-delivers the rest later', async (t) => {
    const w = await openWorld(t, { port: multiProjectPort() })
    const target = projectTarget(SESSION.projectA)
    const live = w.project(SESSION.projectA).live
    const staleKey = 'prestale-stale-' + variant
    const validKey = 'prestale-valid-' + variant
    await w.recipients.enqueueForProject('proj-A', wakeInput(staleKey), 't-stale')
    await w.recipients.enqueueForProject('proj-A', wakeInput(validKey), 't-valid')
    await w.clock.advanceTo(dueAfter(w))
    assert.equal(live.followups.length, 1, 'the two records were handed as one composite')
    const handed = live.followups[0]
    assert.deepEqual(wakeKeysOf(handed).sort(), [staleKey, validKey].sort())
    // Before pre-step the stale task moves or closes; accepts flips false for that record only.
    mutate(w.holder.port, 't-stale')
    assert.equal(w.recipients.standing(target).accepts({ key: staleKey, delivery: { projectId: 'proj-A', taskId: 't-stale' } }), false)
    assert.equal(w.recipients.standing(target).accepts({ key: validKey, delivery: { projectId: 'proj-A', taskId: 't-valid' } }), true)
    const turn = await live.completeTurn([handed])
    const admittedKeys = admittedWakeKeys(turn.admitted)
    assert.ok(!admittedKeys.includes(staleKey), 'stale record must never be admitted')
    assert.ok(!JSON.stringify(turn.admitted).includes(staleKey), 'stale key never in admitted messages')
    let allAdmitted = [...admittedKeys]
    if (!allAdmitted.includes(validKey)) {
      allAdmitted = allAdmitted.concat(await deliverValidMemberLater(w, live, 1, validKey, staleKey))
    }
    assert.ok(allAdmitted.includes(validKey), 'the remaining valid member is delivered and admitted later')
    assert.equal(allAdmitted.filter((key) => key === validKey).length, 1, 'valid member admitted once')
    assert.ok(!JSON.stringify(live.session.snapshotEvents().filter((e) => e.type === DSH.userMessage)).includes(staleKey), 'stale never entered the session log')
    await assertStaleRetired(w, staleKey)
  })
}

test('P2-driver pre-step p_default-stamped fact on main lane: task move/close after hand-over withholds the stale record from main and redelivers valid fact', async (t) => {
  const port = boardPort({
    projects: { 'proj-A': project },
    tasks: {
      't-main-stale': { taskSessionId: 'task-session-main-stale', projectId: 'p_default', open: true },
      't-main-valid': { taskSessionId: 'task-session-main-valid', projectId: 'p_default', open: true },
    },
  })
  const w = await openWorld(t, { port })
  const staleKey = 'main-prestale-stale'
  const validKey = 'main-prestale-valid'
  await w.recipients.enqueueForProject('p_default', wakeInput(staleKey), 't-main-stale')
  await w.recipients.enqueueForProject('p_default', wakeInput(validKey), 't-main-valid')
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(w.main.followups.length, 1, 'main was handed the p_default composite')
  const handed = w.main.followups[0]
  assert.deepEqual(wakeKeysOf(handed).sort(), [staleKey, validKey].sort())
  w.holder.port.setTask('t-main-stale', { projectId: 'proj-A' })
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: staleKey, delivery: { projectId: 'p_default', taskId: 't-main-stale' } }), false)
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts({ key: validKey, delivery: { projectId: 'p_default', taskId: 't-main-valid' } }), true)
  const turn = await w.main.completeTurn([handed])
  const admittedKeys = admittedWakeKeys(turn.admitted)
  assert.ok(!admittedKeys.includes(staleKey), 'stale p_default fact must not be admitted by main')
  assert.ok(!JSON.stringify(turn.admitted).includes(staleKey))
  let allAdmitted = [...admittedKeys]
  if (!allAdmitted.includes(validKey)) {
    allAdmitted = allAdmitted.concat(await deliverValidMemberLater(w, w.main, 1, validKey, staleKey))
  }
  assert.ok(allAdmitted.includes(validKey), 'valid p_default fact is delivered and admitted')
  assert.ok(!JSON.stringify(w.main.session.snapshotEvents().filter((e) => e.type === DSH.userMessage)).includes(staleKey), 'stale fact never entered main session log')
  await assertStaleRetired(w, staleKey)
})

test('P2-driver withdraw after hand-over (inbox): withdrawProjectTask removes the stale member from the handed copy, keeps valid members pending and delivers them later without it', async (t) => {
  const w = await openWorld(t, { port: multiProjectPort() })
  const target = projectTarget(SESSION.projectA)
  const live = w.project(SESSION.projectA).live
  const staleKey = 'withdraw-inbox-stale'
  const validKey = 'withdraw-inbox-valid'
  await w.recipients.enqueueForProject('proj-A', wakeInput(staleKey), 't-stale')
  await w.recipients.enqueueForProject('proj-A', wakeInput(validKey), 't-valid')
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(live.followups.length, 1)
  const handed = live.followups[0]
  assert.deepEqual(wakeKeysOf(handed).sort(), [staleKey, validKey].sort())
  const withdrawal = await w.recipients.withdrawForProjectTask('proj-A', 't-stale')
  assert.ok(withdrawal && typeof withdrawal === 'object')
  assert.ok(!w.store.read().pending.some((r) => r.key === staleKey))
  // The handed copy is removed from the inbox or tombstoned: no inbox copy may still carry the stale member.
  const inboxAfter = [...live.inbox.nextTurn]
  assert.ok(inboxAfter.every((message) => !wakeKeysOf(message).includes(staleKey)), 'no inbox copy still carries the stale record')
  let allAdmitted = []
  if (inboxAfter.some((message) => message.id === handed.id)) {
    // Tombstoned: the old copy may still be claimed, but its stale member must be stripped.
    const oldTurn = await live.completeTurn([handed])
    assert.ok(!admittedWakeKeys(oldTurn.admitted).includes(staleKey), 'stale member never admitted from tombstoned handed copy')
    assert.ok(!JSON.stringify(oldTurn.admitted).includes(staleKey))
    allAdmitted = admittedWakeKeys(oldTurn.admitted)
  }
  // Drain whatever valid-only handoff is present (or wait for the redelivery), never claiming a stale copy.
  const claimed = new Set()
  for (let attempt = 0; attempt < 12 && !allAdmitted.includes(validKey); attempt += 1) {
    const message = live.inbox.nextTurn.find((entry) => !claimed.has(entry.id))
    if (message) {
      claimed.add(message.id)
      assert.ok(!wakeKeysOf(message).includes(staleKey), 'redelivered inbox message never carries stale record')
      const turn = await live.completeTurn([message])
      allAdmitted.push(...admittedWakeKeys(turn.admitted))
    } else {
      await w.clock.advance(WAKE_DRIVER.retryMs * 2)
    }
  }
  assert.ok(allAdmitted.includes(validKey), 'valid member returned to pending and delivered later')
  assert.equal(allAdmitted.filter((key) => key === validKey).length, 1, 'valid member delivered once')
  assert.ok(!allAdmitted.includes(staleKey), 'stale member never admitted')
  assert.ok(!JSON.stringify(live.session.snapshotEvents().filter((e) => e.type === DSH.userMessage)).includes(staleKey))
  await assertStaleRetired(w, staleKey)
})

test('P2-driver withdraw after the message was claimed into a step: before pre-step it is tombstoned, stale member never admitted, valid member redelivered later', async (t) => {
  const w = await openWorld(t, { port: multiProjectPort() })
  const live = w.project(SESSION.projectA).live
  const staleKey = 'withdraw-claim-stale'
  const validKey = 'withdraw-claim-valid'
  await w.recipients.enqueueForProject('proj-A', wakeInput(staleKey), 't-stale')
  await w.recipients.enqueueForProject('proj-A', wakeInput(validKey), 't-valid')
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(live.followups.length, 1)
  const handed = live.followups[0]
  assert.deepEqual(wakeKeysOf(handed).sort(), [staleKey, validKey].sort())
  const decision = await live.claim([handed], {
    beforePreStep: async () => {
      await w.recipients.withdrawForProjectTask('proj-A', 't-stale')
    },
  })
  const admitted = await live.admit(decision)
  await live.endTurn()
  const admittedKeys = admittedWakeKeys(admitted)
  assert.ok(!admittedKeys.includes(staleKey), 'claimed stale member never admitted')
  let allAdmitted = [...admittedKeys]
  if (!allAdmitted.includes(validKey)) {
    allAdmitted = allAdmitted.concat(await deliverValidMemberLater(w, live, 1, validKey, staleKey))
  }
  assert.ok(allAdmitted.includes(validKey), 'valid member delivered later')
  assert.ok(!JSON.stringify(live.session.snapshotEvents().filter((e) => e.type === DSH.userMessage)).includes(staleKey))
  await assertStaleRetired(w, staleKey)
})

test('P2-driver normal composite Project delivery/admission control: all valid members of one handoff are admitted together and settled without retirement', async (t) => {
  const w = await openWorld(t, { port: multiProjectPort() })
  const live = w.project(SESSION.projectA).live
  await w.recipients.enqueueForProject('proj-A', [wakeInput('normal-one'), wakeInput('normal-two')], 't-valid')
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(live.followups.length, 1)
  assert.deepEqual(wakeKeysOf(live.followups[0]).sort(), ['normal-one', 'normal-two'])
  const { admitted } = await live.completeTurn([live.followups[0]])
  assert.deepEqual(admittedWakeKeys(admitted).sort(), ['normal-one', 'normal-two'])
  await sleep(50)
  await w.clock.flush()
  await until(() => ['normal-one', 'normal-two'].every((key) => !w.store.read().pending.some((r) => r.key === key)), 2_000)
  assert.deepEqual(w.settles.filter((s) => ['normal-one', 'normal-two'].includes(s.key) && s.outcome === OUTCOME.dismissed), [])
  assert.ok(['normal-one', 'normal-two'].every((key) => w.settles.some((s) => s.key === key && s.outcome === OUTCOME.admitted)))
})

test('P2-driver E2E p_default-stamped fact on main lane: standing.accepts true delivers the composite to main once and it is admitted', async (t) => {
  const port = boardPort({
    projects: { 'proj-A': project },
    tasks: { 't-main-ok': { taskSessionId: 'task-session-main-ok', projectId: 'p_default', open: true } },
  })
  const w = await openWorld(t, { port })
  const key = 'main-e2e-fact'
  await w.recipients.enqueueForProject('p_default', wakeInput(key), 't-main-ok')
  const [record] = w.store.read().pending.filter((r) => r.key === key)
  assert.deepEqual(record.target, MAIN_TARGET)
  assert.deepEqual({ ...record.delivery }, { projectId: 'p_default', taskId: 't-main-ok' })
  assert.equal(w.recipients.standing(MAIN_TARGET).accepts(record), true)
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(w.main.followups.length, 1, 'main receives the p_default composite once')
  assert.deepEqual(wakeKeysOf(w.main.followups[0]), [key])
  const { admitted } = await w.main.completeTurn([w.main.followups[0]])
  assert.deepEqual(admittedWakeKeys(admitted), [key])
  await sleep(50)
  await w.clock.flush()
  await until(() => !w.store.read().pending.some((r) => r.key === key), 2_000)
  assert.ok(w.settles.some((s) => s.key === key && s.outcome === OUTCOME.admitted))
  await w.clock.advance(60_000)
  assert.equal(w.main.followups.length, 1, 'delivered exactly once')
})
test('P2-driver withdraw p_default-stamped fact after hand-over on main lane: stale task record removed/tombstoned, valid fact delivered without it', async (t) => {
  const port = boardPort({
    projects: { 'proj-A': project },
    tasks: {
      't-main-stale': { taskSessionId: 'task-session-main-stale', projectId: 'p_default', open: true },
      't-main-valid': { taskSessionId: 'task-session-main-valid', projectId: 'p_default', open: true },
    },
  })
  const w = await openWorld(t, { port })
  const staleKey = 'main-withdraw-stale'
  const validKey = 'main-withdraw-valid'
  await w.recipients.enqueueForProject('p_default', wakeInput(staleKey), 't-main-stale')
  await w.recipients.enqueueForProject('p_default', wakeInput(validKey), 't-main-valid')
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(w.main.followups.length, 1)
  const handed = w.main.followups[0]
  assert.deepEqual(wakeKeysOf(handed).sort(), [staleKey, validKey].sort())
  const withdrawal = await w.recipients.withdrawForProjectTask('p_default', 't-main-stale')
  assert.ok(withdrawal && typeof withdrawal === 'object')
  const inboxAfter = [...w.main.inbox.nextTurn]
  assert.ok(inboxAfter.every((message) => !wakeKeysOf(message).includes(staleKey)), 'no main inbox copy still carries the stale fact')
  let allAdmitted = []
  if (inboxAfter.some((message) => message.id === handed.id)) {
    const oldTurn = await w.main.completeTurn([handed])
    assert.ok(!admittedWakeKeys(oldTurn.admitted).includes(staleKey), 'stale p_default fact never admitted from tombstoned copy')
    allAdmitted = admittedWakeKeys(oldTurn.admitted)
  }
  const claimed = new Set()
  for (let attempt = 0; attempt < 12 && !allAdmitted.includes(validKey); attempt += 1) {
    const message = w.main.inbox.nextTurn.find((entry) => !claimed.has(entry.id))
    if (message) {
      claimed.add(message.id)
      assert.ok(!wakeKeysOf(message).includes(staleKey), 'redelivered main inbox message never carries stale record')
      const turn = await w.main.completeTurn([message])
      allAdmitted.push(...admittedWakeKeys(turn.admitted))
    } else {
      await w.clock.advance(WAKE_DRIVER.retryMs * 2)
    }
  }
  assert.ok(allAdmitted.includes(validKey), 'valid p_default fact delivered later')
  assert.ok(!allAdmitted.includes(staleKey), 'stale p_default fact never admitted')
  await assertStaleRetired(w, staleKey)
})
