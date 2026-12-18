/**
 * S06 "清空主会话不动任务": the owner's Clear rotates ONLY main's identity. Black-box rows from the S06 requirements alone,
 * in the in-process DSH of ./inproc.mjs (real agents, sessions, JSONL persistence, core's manager session, manager
 * service, wake queue and driver) with fakes only for host services: dsh-workspace's registry (./clear-session.mjs
 * fakeRegistry) and the model adapter. Task Sessions are ordinary DSH Sessions made through DSH's own `agents.create`
 * under task ids, bound to their own wake lanes (`taskTarget(id)`) as their publication does.
 * Partitions: main idle | running; tasks idle | running with a held request; workspace members {} | {old} | {tasks} |
 * {old, tasks, unknown, old}; archive outcome of the old main ok | unknown-session | ordinary failure (once, twice,
 * across a restart); record write committed-but-failed | not committed; clear single | concurrent | repeated.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { INPROC, T, busyOn, coreModule, eventually, gate, name, userTurn } from './inproc.mjs'
import { CLEAR, activated, clearWorld, idOf, recordPath, recordedId, spyAgent } from './clear-session.mjs'

const { MAIN_TARGET, taskTarget } = await coreModule(path.join(import.meta.dirname, '..', '..', 'src', 'wake-queue', 'store.js'))

/** Test data and harness words (requirement facts restated, never read from the implementation). */
const K = Object.freeze({
  task: Object.freeze({ a: 'session-fishball-task-fbtest-s06-a', b: 'session-fishball-task-fbtest-s06-b' }),
  unknownMember: 'fbtest-s06-unknown-member',
  cwd: 'fbtest-s06-tasks',
  text: Object.freeze({ mainHistory: 'FBTEST-S06 main history', history: 'FBTEST-S06 history ', held: 'FBTEST-S06 held request ', mainHeld: 'FBTEST-S06 main held', brief: 'FBTEST-S06 first brief ', during: 'FBTEST-S06 during clear ', after: 'FBTEST-S06 after clear ', again: 'FBTEST-S06 after second clear ' }),
  wake: Object.freeze({ source: 'fbtest-s06-source' }),
  userMessage: 'user/message',
  turnEnd: 'turn/end',
  completed: 'completed',
  running: 'running',
  /** A clear that waited for a held task turn would never settle; this budget proves it did not wait. */
  clearBudgetMs: 15000,
  timedOut: 'fbtest-s06 timed out',
  writeFault: 'fbtest-s06 record write fault',
  outcome: Object.freeze({ ok: 'archived', unknown: CLEAR.unknownSession, failed: CLEAR.otherFailure }),
})
const TASK_IDS = Object.freeze(Object.values(K.task))
const sorted = (ids) => [...ids].sort()
const archivedIds = (fake, from = 0) => fake.archived().slice(from).map((a) => a.id)

/** user/message events of `agent`'s session carrying `marker`. */
const admissions = (agent, marker) => agent.session.snapshotEvents().filter((e) => e.type === K.userMessage && JSON.stringify(e.data).includes(marker)).length

/** One completed user turn on `agent` (history before any clear). */
async function completedTurn(w, agent, text) {
  userTurn(w, agent, text)
  await eventually(() => admissions(agent, text) === 1)
  await agent.whenIdle()
}

/** Model holds for several agents at once: each held request waits until released (teardown releases all). */
function holds(w) {
  const list = []
  w.state.onRequest = async (options) => {
    for (const h of list) { const r = await h.onRequest(options); if (r !== undefined) return r }
    return undefined
  }
  return async function hold(agent, text) {
    const busy = busyOn(text)
    list.push(busy)
    w.defer(() => busy.release())
    userTurn(w, agent, text)
    await busy.reached
    assert.equal(agent.status, K.running, 'harness: ' + agent.id + ' is not running')
    return busy
  }
}

/**
 * A world over the fake registry with core's service and real driver; the service's turn port records every
 * pauseDispatch (with the id the record names at that moment) and forwards it to the real driver.
 */
async function serviceWorld(t, registryOptions = {}, worldOptions = {}) {
  const pauses = []
  const holder = {}
  const turns = (driver) => ({ ...driver, pauseDispatch(paused, target) {
    pauses.push({ paused, target, recorded: holder.root && fs.existsSync(recordPath(holder.root)) ? JSON.parse(fs.readFileSync(recordPath(holder.root), CLEAR.encoding)).sessionId : undefined })
    return driver.pauseDispatch(paused, target)
  } })
  const { w, fake } = await clearWorld(t, registryOptions, { ...worldOptions, service: true, turns })
  holder.root = w.root
  return { w, fake, pauses }
}

/** Two live task Sessions (DSH's own agents.create under task ids), each bound to its own wake lane. */
async function openTasks(w, { bind = true } = {}) {
  const agents = w.ctx.get(INPROC.services.agents)
  const cwd = path.join(w.root, K.cwd)
  fs.mkdirSync(cwd, { recursive: true })
  const tasks = {}
  for (const [key, sessionId] of Object.entries(K.task)) {
    const handle = await agents.create({ sessionId, meta: { cwd }, agentOptions: { provider: INPROC.provider, model: INPROC.models.dshDefault } })
    w.defer(() => handle.dispose())
    if (bind) w.wake.driver.bind(handle.agent, taskTarget(sessionId))
    tasks[key] = { id: sessionId, agent: handle.agent, cancels: spyCancel(handle.agent), disposed: spyDispose(handle) }
  }
  return tasks
}
function spyCancel(agent) {
  const cancels = []
  const base = agent.cancel.bind(agent)
  agent.cancel = (reason) => { cancels.push(reason); return base(reason) }
  return cancels
}
function spyDispose(handle) {
  const calls = { count: 0 }
  const base = handle.agent.dispose?.bind(handle.agent)
  if (base) handle.agent.dispose = (...args) => { calls.count++; return base(...args) }
  return calls
}

/** Enqueues one wake occurrence carrying `marker` on `target`'s lane through the real queue. */
const enqueue = (w, target, marker) => w.wake.queue.enqueue({ origin: WAKE_ORIGIN.plugin, source: K.wake.source, key: marker, wake: true, summary: marker, payloadRef: { key: marker }, target })

/** `promise`'s value, or K.timedOut once the budget passed (a clear that waits for a held task turn never settles). */
const within = (promise, ms = K.clearBudgetMs) => Promise.race([promise, sleep(ms).then(() => K.timedOut)])

/** The oracles every S06 clear keeps: a new main id is in effect, created (not resumed). */
async function assertNewMain(w, newId, oldId) {
  assert.equal(typeof newId, 'string', 'clear did not resolve to a session id')
  assert.notEqual(newId, oldId, 'the main id did not change')
  assert.equal(TASK_IDS.includes(newId), false, 'a task id became main')
  assert.equal(await recordedId(w.root), newId, 'chat.json sessionId')
  assert.equal(w.manager.sessionId(), newId, 'sessionId()')
  assert.equal(idOf(await w.manager.activate()), newId, 'activate()')
  assert.ok(w.calls.create.includes(newId), 'the new main was not created')
  assert.equal(w.calls.resume.includes(newId), false, 'the new main was resumed instead of created')
}
/** The tasks are untouched: same live Agents under their ids, never cancelled, never disposed. */
function assertTasksUntouched(w, tasks) {
  for (const task of Object.values(tasks)) {
    assert.equal(w.ctx.get(INPROC.services.agents).get(task.id), task.agent, task.id + ' is no longer the live Agent')
    assert.deepEqual(task.cancels, [], task.id + ' was cancelled')
    assert.equal(task.disposed.count, 0, task.id + ' was disposed')
  }
}
const noTaskArchived = (fake) => assert.deepEqual(archivedIds(fake).filter((id) => TASK_IDS.includes(id)), [], 'a task session was archived')

// ================================================================== S06-1: tasks running through a clear
test(name('S06-1', 'running tasks', 'main, A and B all running with held requests: Clear resolves to a new main id without waiting for A/B; only the old main is cancelled (once, hook fishball-clear) and only it is archived although the workspace lists A, B and an unknown id; A and B keep their Agents, history and held request'), T, async (t) => {
  const { w, fake } = await serviceWorld(t)
  const tasks = await openTasks(w)
  const { old, oldId } = await activated(w)
  for (const id of [oldId, K.task.a, K.unknownMember, K.task.b, oldId]) await fake.workspace.attachSession(id)
  for (const task of Object.values(tasks)) await completedTurn(w, task.agent, K.text.history + task.id)
  const hold = holds(w)
  await hold(old, K.text.mainHeld)
  for (const task of Object.values(tasks)) await hold(task.agent, K.text.held + task.id)
  const mainCancels = spyAgent(fake, old)
  const before = Object.fromEntries(Object.values(tasks).map((task) => [task.id, JSON.stringify(task.agent.session.snapshotEvents())]))
  const from = fake.archived().length
  const newId = await within(w.service.clearSession())
  assert.notEqual(newId, K.timedOut, 'Clear did not settle while the tasks were running (refused or waited for them)')
  await assertNewMain(w, newId, oldId)
  assert.deepEqual(mainCancels, [CLEAR.stop], 'the old main cancel')
  const archives = fake.archived().slice(from)
  assert.deepEqual(archives.map((a) => a.id), [oldId], 'archive targets')
  for (const a of archives) assert.deepEqual({ ...a.options }, CLEAR.archive, 'archive options')
  assertTasksUntouched(w, tasks)
  for (const task of Object.values(tasks)) {
    assert.equal(task.agent.status, K.running, task.id + ' held request was stopped')
    assert.equal(JSON.stringify(task.agent.session.snapshotEvents()), before[task.id], task.id + ' history changed during the clear')
    assert.equal(admissions(task.agent, K.text.history + task.id), 1, task.id + ' history marker')
  }
})

test(name('S06-1', 'held request completes', 'after Clear, releasing A and B lets their held requests complete normally in their own sessions'), T, async (t) => {
  const { w, fake } = await serviceWorld(t)
  const tasks = await openTasks(w)
  const { oldId } = await activated(w)
  for (const id of TASK_IDS) await fake.workspace.attachSession(id)
  const hold = holds(w)
  const busy = []
  for (const task of Object.values(tasks)) busy.push(await hold(task.agent, K.text.held + task.id))
  await assertNewMain(w, await within(w.service.clearSession()), oldId)
  for (const b of busy) b.release()
  for (const task of Object.values(tasks)) {
    await task.agent.whenIdle()
    const ends = task.agent.session.snapshotEvents().filter((e) => e.type === K.turnEnd)
    assert.equal(ends.at(-1)?.data?.reason?.kind, K.completed, task.id + ' held turn did not complete: ' + JSON.stringify(ends.at(-1)?.data))
  }
  assertTasksUntouched(w, tasks)
  noTaskArchived(fake)
})

// ================================================================== archive targets: workspace membership partitions
const memberships = [
  ['empty', () => []],
  ['old main only', (oldId) => [oldId]],
  ['tasks only', () => [...TASK_IDS]],
  ['old + tasks + unknown (old twice)', (oldId) => [oldId, ...TASK_IDS, K.unknownMember, oldId]],
]
for (const [label, membersOf] of memberships) {
  test(name('S06-AT-EP', label, 'workspace members ' + label + ': Clear archives exactly the old main id once, never a task, unknown or the new id'), T, async (t) => {
    const { w, fake } = await clearWorld(t)
    const { oldId } = await activated(w)
    for (const id of membersOf(oldId)) await fake.workspace.attachSession(id)
    const fresh = await w.manager.clear()
    await assertNewMain(w, idOf(fresh), oldId)
    assert.deepEqual(archivedIds(fake), [oldId], 'archive targets')
  })
}
test(name('S06-AT-BVA', 'no previous main', 'a fresh home (no chat.json) whose workspace lists tasks and an unknown id: Clear opens a new main and archives nothing (no id is provably main)'), T, async (t) => {
  const { w, fake } = await clearWorld(t, { members: [...TASK_IDS, K.unknownMember] })
  assert.equal(await recordedId(w.root), undefined, 'harness: a record exists')
  const fresh = await w.manager.clear()
  await assertNewMain(w, idOf(fresh), undefined)
  assert.deepEqual(archivedIds(fake), [], 'archive targets')
})

// ================================================================== retry of failed main archives
/**
 * Decision table: the old main's archive outcome on clear 1 → clear 2's archive targets. Clear 1 always switches. Clear 2
 * must archive the then-current old main and, after an ordinary failure, the failed id again; after success or
 * unknown-session a re-attempt is allowed. Never a task or unknown member, never the newest id.
 */
for (const outcome of Object.values(K.outcome)) {
  test(name('S06-RT-DT', outcome, 'old main archive on clear 1 → ' + outcome + ': clear 1 still switches; clear 2 archives only main ids' + (outcome === K.outcome.failed ? ' and retries the failed one' : '')), T, async (t) => {
    const failing = new Map()
    const { w, fake } = await clearWorld(t, { members: [...TASK_IDS, K.unknownMember], archiveFails: (id) => failing.get(id) })
    const { oldId } = await activated(w)
    if (outcome !== K.outcome.ok) failing.set(oldId, outcome)
    const first = idOf(await w.manager.clear())
    await assertNewMain(w, first, oldId)
    assert.deepEqual(archivedIds(fake), [oldId], 'clear 1 archive targets')
    failing.clear()
    const from = fake.archived().length
    const second = idOf(await w.manager.clear())
    await assertNewMain(w, second, first)
    const targets = archivedIds(fake, from)
    assert.ok(targets.includes(first), 'clear 2 did not archive the previous main ' + first)
    if (outcome === K.outcome.failed) assert.ok(targets.includes(oldId), 'clear 2 did not retry the failed main ' + oldId)
    assert.deepEqual(targets.filter((id) => ![oldId, first].includes(id)), [], 'clear 2 archived a non-main id')
    assert.equal(new Set(targets).size, targets.length, 'an id archived twice in one clear')
  })
}

test(name('S06-RT-ST', 'fails twice', 'the old main archive fails on clears 1 and 2 (ordinary error): clear 3 still retries it, with each later main, never tasks'), T, async (t) => {
  const failing = new Map()
  const { w, fake } = await clearWorld(t, { members: [...TASK_IDS], archiveFails: (id) => failing.get(id) })
  const { oldId } = await activated(w)
  failing.set(oldId, K.outcome.failed)
  const ids = [oldId]
  const marks = []
  for (let i = 0; i < 3; i++) {
    if (i === 2) failing.clear()
    marks.push(fake.archived().length)
    const next = idOf(await w.manager.clear())
    await assertNewMain(w, next, ids.at(-1))
    ids.push(next)
  }
  const third = archivedIds(fake, marks[2])
  assert.ok(third.includes(oldId), 'clear 3 did not retry ' + oldId)
  assert.ok(third.includes(ids[2]), 'clear 3 did not archive the previous main')
  assert.ok(archivedIds(fake, marks[1]).includes(oldId), 'clear 2 did not retry ' + oldId)
  assert.deepEqual(archivedIds(fake).filter((id) => !ids.slice(0, 3).includes(id)), [], 'a non-main id (or the newest) was archived')
})

test(name('S06-RT-ST', 'restart', 'the old main archive fails, DSH restarts: the fresh manager session over the same home retries it on its next clear, with the then-current main, never tasks'), T, async (t) => {
  const failing = new Map()
  const { w, fake } = await clearWorld(t, { members: [...TASK_IDS], archiveFails: (id) => failing.get(id) })
  const { oldId } = await activated(w)
  failing.set(oldId, K.outcome.failed)
  const first = idOf(await w.manager.clear())
  await assertNewMain(w, first, oldId)
  assert.deepEqual(archivedIds(fake), [oldId], 'harness: clear 1 attempted the old main')
  await w.close()
  const { w: second, fake: secondFake } = await clearWorld(t, { members: [...TASK_IDS, K.unknownMember] }, { root: w.root })
  // The restarted world closes in w's teardown, before w removes the shared home.
  w.defer(() => second.close())
  assert.equal(await recordedId(second.root), first, 'after restart chat.json names')
  const next = idOf(await second.manager.clear())
  await assertNewMain(second, next, first)
  assert.deepEqual(sorted(archivedIds(secondFake)), sorted([oldId, first]), 'archive targets after restart')
})

// ================================================================== S06-2: wake lanes through a clear
test(name('S06-2', 'lanes', 'Clear pauses only main (pauseDispatch(true, MAIN) before the switch, (false, MAIN) after); A\'s lane delivers during the paused switch, A and B deliver after it, each marker once to its own Agent; first briefs are never re-delivered'), T, async (t) => {
  const { w, fake, pauses } = await serviceWorld(t)
  const tasks = await openTasks(w)
  const { old, oldId } = await activated(w)
  for (const id of TASK_IDS) await fake.workspace.attachSession(id)
  for (const task of Object.values(tasks)) {
    await enqueue(w, taskTarget(task.id), K.text.brief + task.id)
    await eventually(() => admissions(task.agent, K.text.brief + task.id) === 1)
    await task.agent.whenIdle()
  }
  const hold = holds(w)
  await hold(old, K.text.mainHeld)
  const idleHold = gate()
  spyAgent(fake, old, idleHold.wait())
  const clearing = w.service.clearSession()
  try {
    await eventually(() => pauses.some((p) => p.paused) && fake.order.some((o) => o.step === CLEAR.step.cancel))
    const during = K.text.during + K.task.a
    await enqueue(w, taskTarget(K.task.a), during)
    assert.ok(await eventually(() => admissions(tasks.a.agent, during) === 1).then(() => true, () => false), 'A\'s lane did not deliver while main\'s switch was paused')
    assert.equal(pauses.some((p) => !p.paused), false, 'harness: the switch was no longer paused when A delivered')
  } finally { idleHold.open() }
  const newId = await clearing
  await assertNewMain(w, newId, oldId)
  assert.deepEqual(pauses.map((p) => [p.paused, p.target]), [[true, MAIN_TARGET], [false, MAIN_TARGET]], 'pauseDispatch calls')
  assert.equal(pauses[0].recorded, oldId, 'paused after the record changed')
  assert.equal(pauses[1].recorded, newId, 'resumed before the record changed')
  for (const task of Object.values(tasks)) {
    await task.agent.whenIdle()
    await enqueue(w, taskTarget(task.id), K.text.after + task.id)
  }
  for (const task of Object.values(tasks)) await eventually(() => admissions(task.agent, K.text.after + task.id) === 1)
  await sleep(INPROC.wait.quietMs)
  const fresh = await w.manager.activate()
  const everyone = [old, fresh, ...Object.values(tasks).map((x) => x.agent)]
  const markers = [K.text.during + K.task.a, ...TASK_IDS.flatMap((id) => [K.text.brief + id, K.text.after + id])]
  for (const marker of markers) {
    const owner = Object.values(tasks).find((x) => marker.endsWith(x.id)).agent
    for (const agent of everyone) assert.equal(admissions(agent, marker), agent === owner ? 1 : 0, marker + ' delivered to ' + agent.id)
  }
  assertTasksUntouched(w, tasks)
  noTaskArchived(fake)
})


test(name('S06-2', 'model requests', 'after Clear, each task\'s next model request carries its own pre-clear history and its new marker, and none of the other task\'s or main\'s markers'), T, async (t) => {
  const { w, fake } = await serviceWorld(t)
  const tasks = await openTasks(w)
  const { old, oldId } = await activated(w)
  for (const id of TASK_IDS) await fake.workspace.attachSession(id)
  await completedTurn(w, old, K.text.mainHistory)
  for (const task of Object.values(tasks)) await completedTurn(w, task.agent, K.text.history + task.id)
  await assertNewMain(w, await w.service.clearSession(), oldId)
  const from = w.state.requests.length
  for (const task of Object.values(tasks)) await enqueue(w, taskTarget(task.id), K.text.after + task.id)
  const requestOf = (task) => w.state.requests.slice(from).find((r) => r.messages.includes(K.text.after + task.id))
  for (const task of Object.values(tasks)) await eventually(() => requestOf(task) !== undefined)
  for (const task of Object.values(tasks)) {
    const messages = requestOf(task).messages
    assert.ok(messages.includes(K.text.history + task.id), task.id + '\'s request lost its pre-clear history')
    const foreign = [K.text.mainHistory, ...Object.values(tasks).filter((x) => x !== task).flatMap((x) => [K.text.history + x.id, K.text.after + x.id])]
    assert.deepEqual(foreign.filter((m) => messages.includes(m)), [], task.id + '\'s request carries another session\'s markers')
  }
  assertTasksUntouched(w, tasks)
})

// ================================================================== S06-3: clear again
test(name('S06-3', 'clear twice', 'two Clears with live tasks: every archive target over both is a main id (each previous main), the tasks\' histories are unchanged and their lanes still deliver'), T, async (t) => {
  const { w, fake, pauses } = await serviceWorld(t)
  const tasks = await openTasks(w)
  const { oldId } = await activated(w)
  for (const id of [...TASK_IDS, K.unknownMember]) await fake.workspace.attachSession(id)
  for (const task of Object.values(tasks)) await completedTurn(w, task.agent, K.text.history + task.id)
  const before = Object.fromEntries(Object.values(tasks).map((task) => [task.id, JSON.stringify(task.agent.session.snapshotEvents())]))
  const first = await w.service.clearSession()
  await assertNewMain(w, first, oldId)
  const second = await w.service.clearSession()
  await assertNewMain(w, second, first)
  assert.deepEqual(sorted(archivedIds(fake)), sorted([oldId, first]), 'archive targets over both clears')
  assert.deepEqual(pauses.map((p) => p.target), [MAIN_TARGET, MAIN_TARGET, MAIN_TARGET, MAIN_TARGET], 'pause targets')
  for (const task of Object.values(tasks)) assert.equal(JSON.stringify(task.agent.session.snapshotEvents()), before[task.id], task.id + ' history changed')
  for (const task of Object.values(tasks)) {
    await enqueue(w, taskTarget(task.id), K.text.again + task.id)
    await eventually(() => admissions(task.agent, K.text.again + task.id) === 1)
  }
  assertTasksUntouched(w, tasks)
})

// ================================================================== regressions kept through S06
test(name('S06-RG', 'concurrent clears', 'two Clears started together with tasks in the workspace join into one switch: one new id created, the old main archived once, no task archived'), T, async (t) => {
  const { w, fake } = await serviceWorld(t)
  const tasks = await openTasks(w)
  const { oldId } = await activated(w)
  for (const id of TASK_IDS) await fake.workspace.attachSession(id)
  const createdBefore = w.calls.create.length
  const [a, b] = await Promise.all([w.service.clearSession(), w.service.clearSession()])
  assert.equal(a, b, 'the two clears switched to different ids')
  await assertNewMain(w, a, oldId)
  assert.deepEqual(w.calls.create.slice(createdBefore), [a], 'sessions created')
  assert.deepEqual(archivedIds(fake), [oldId], 'archive targets')
  assertTasksUntouched(w, tasks)
})

/** Fails the record's rename once: `committed` renames first (the new record is on disk) and then rejects. */
function failRecordRename(t, root, committed) {
  const file = recordPath(root)
  const original = fs.promises.rename
  const restore = () => { fs.promises.rename = original; syncBuiltinESMExports() }
  fs.promises.rename = async (from, to) => {
    if (to !== file) return original(from, to)
    restore()
    if (committed) await original(from, to)
    throw new Error(K.writeFault)
  }
  syncBuiltinESMExports()
  t.after(restore)
}
for (const committed of [true, false]) {
  test(name('S06-RG', committed ? 'write committed' : 'write not committed', committed
    ? 'the record write fails after its rename landed: the new id is in effect but Clear rejects with that write error; no task touched'
    : 'the record write fails before its rename: Clear rejects, the old id stays and nothing is archived; no task touched'), T, async (t) => {
    const { w, fake } = await serviceWorld(t)
    const tasks = await openTasks(w)
    const { oldId } = await activated(w)
    for (const id of TASK_IDS) await fake.workspace.attachSession(id)
    failRecordRename(t, w.root, committed)
    await assert.rejects(w.service.clearSession(), (e) => e?.message === K.writeFault, 'Clear did not reject with the write error')
    const recorded = await recordedId(w.root)
    if (committed) {
      assert.notEqual(recorded, oldId, 'the committed record still names the old main')
      assert.equal(idOf(await w.manager.activate()), recorded, 'the committed new id is not in effect')
    } else {
      assert.equal(recorded, oldId, 'the record changed')
      assert.equal(idOf(await w.manager.activate()), oldId, 'main changed')
      assert.deepEqual(archivedIds(fake), [], 'archived after an uncommitted write')
    }
    noTaskArchived(fake)
    assertTasksUntouched(w, tasks)
  })
}

test(name('S06-RG', 'legacy record', 'a legacy chat.json holding only {sessionId} is read: main resumes it, Clear archives exactly it and creates a new main'), T, async (t) => {
  const { w } = await clearWorld(t)
  const { oldId } = await activated(w)
  await w.close()
  fs.writeFileSync(recordPath(w.root), JSON.stringify({ sessionId: oldId }))
  const { w: second, fake } = await clearWorld(t, { members: [...TASK_IDS] }, { root: w.root })
  w.defer(() => second.close())
  assert.equal(idOf(await second.manager.activate()), oldId, 'the legacy record was not read')
  assert.equal(second.calls.create.includes(oldId), false, 'the legacy main was created instead of resumed')
  const fresh = await second.manager.clear()
  await assertNewMain(second, idOf(fresh), oldId)
  assert.deepEqual(archivedIds(fake), [oldId], 'archive targets')
})