/**
 * W02 (拦截失效目标 / reject stale target authority; DESIGN §41.1 W02 row), the task board's half: the board's task port
 * (fishballInstance.taskPort, core contracts index.d.ts FishballTaskPort.attach(TaskStartAttach)) attaches a started worker
 * only on the endpoint epoch core names, never by re-resolving the target. Written from the requirement only (black box;
 * src/ was not read for expectations).
 *
 * Requirement facts restated (the lead's contract of 2026-12-18, item E):
 * - Decision table (targetId is a current target? x endpointEpoch equals that target's current epoch?): only (yes, yes)
 *   proceeds to the membership read on THAT epoch and the write. Every other combination (unknown targetId, stale epoch,
 *   missing or non-string epoch) is refused {ok: false, code: 'TARGET_UNAVAILABLE', field: 'target'} with NO sessions_list
 *   call to any endpoint and no binding written. A target name, or the only connected target, never resolves the port's
 *   attach.
 * - If the epoch is replaced while the membership read is awaited (or before the write commits) the attach is refused
 *   TARGET_UNAVAILABLE and no binding is written, neither on the old nor on the new epoch.
 * - The written binding carries the given endpointEpoch.
 * - The current epoch of a target that is not connected is not refused up-front for epoch reasons: connected-ness is
 *   judged by the membership read, which is made on that epoch (it fails here, so nothing is written).
 * - The manual taskboard_attach tool (target by id, by name, or absent with one connected target) keeps working as before,
 *   but it too writes no binding when the epoch it resolved was replaced before the write.
 *
 * Level: system. A booted DSH with this package and the system rows' fake core (./system/fake-core.mjs, wrapped by
 * ./w02/fake-core-port.mjs so its fishballInstance also offers taskPort.register; the board registers its real port
 * there). The fake core's bridge records every call with the {targetId, endpointEpoch} it was made for and serves a
 * target only while that epoch is current; it can hold sessions_list calls in flight (the pause point). An epoch change
 * is the fake core's target list naming the same targetId with a new endpointEpoch.
 * Techniques: decision table (targetId class x epoch class), BVA on the epoch string (empty, case, padding), EP (stale,
 * another target's, missing, null, number), state transitions (read in flight -> epoch replaced -> answered).
 * Not separately observable here: a replacement after the membership read answered but before the commit (no public pause
 * point between them); the in-flight row covers the read window.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { row, worker } from './system/cases.mjs'
import { FAKE_CORE, FIXTURE, SUBJECT, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { Taskboard, connected, failed, json } from './system/world.mjs'

const CODE = Object.freeze({ unavailable: 'TARGET_UNAVAILABLE' })
const FIELD = Object.freeze({ target: 'target' })
const REFUSED = Object.freeze({ ok: false, code: CODE.unavailable, field: FIELD.target })
/** Test data: endpoint epochs of target a after one and two URL changes (TARGET.a's own epoch is then the stale one). */
const EPOCH = Object.freeze({ e1: 'e-fbtestwzerotwoeone', e2: 'e-fbtestwzerotwoetwo' })
const ID = 'W02-TB'
/** Harness timing only. */
const BRIDGE_QUIET_MS = 1000

const atEpoch = (target, endpointEpoch) => ({ ...target, endpointEpoch })
const A1 = atEpoch(TARGET.a, EPOCH.e1)
const A2 = atEpoch(TARGET.a, EPOCH.e2)

function w02World(label) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir], env: {},
      extension: path.join(import.meta.dirname, 'w02', 'ext.mjs'),
      overlay: [
        { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'w02', 'fake-core-port.mjs') }] },
        { id: SUBJECT.name, config: { taskSessions: true } },
      ],
    }
    const tb = new Taskboard(await bootWorld(home, options))
    await tb.startManager()
    return tb
  })())
}
const world = w02World('tb-w02')

/** The fake core's targets now (each connected). */
const setTargets = (tb, targets) => tb.call('coreTargets', { targets: targets.map(connected) })
/** Waits until the fake core's bridge log is unchanged for BRIDGE_QUIET_MS; answers its length. */
async function bridgeQuiet(tb) {
  let last = -1
  let since = Date.now()
  const ok = await until(async () => {
    const n = await tb.call('coreBridgeCount')
    if (n !== last) { last = n; since = Date.now(); return false }
    return Date.now() - since >= BRIDGE_QUIET_MS
  }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, 'harness: the bridge settled')
  return last
}
const listsSince = async (tb, from) => (await tb.call('coreBridgeCalls', { from })).filter((c) => c.op === FAKE_CORE.sessionsList)
const refusalOf = (out) => ({ ok: out?.ok, code: out?.code, field: out?.field })
const attachArgs = (taskId, sessionId, where) => ({ taskId, sessionId, ...where })
/** The board's stored bindings of the session (any epoch), and its active sessions in taskboard_read. */
async function bindingsOf(tb, taskId, sessionId) {
  const stored = (await tb.storedBindings()).filter((b) => b.sessionId === sessionId)
  const read = ((await tb.task(taskId))?.sessions ?? []).filter((s) => s.sessionId === sessionId)
  return { stored, read }
}
async function assertNoBinding(tb, taskId, sessionId, where) {
  await sleep(WAIT.pollMs)
  const { stored, read } = await bindingsOf(tb, taskId, sessionId)
  assert.deepEqual(stored, [], where + ': no stored binding: ' + json(stored))
  assert.deepEqual(read, [], where + ': the task lists no such session: ' + json(read))
}
async function storedBinding(tb, bindingId) {
  let found
  const ok = await until(async () => { found = (await tb.storedBindings()).find((b) => b.bindingId === bindingId); return Boolean(found) }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, 'the binding ' + bindingId + ' is stored')
  return found
}
/** An open task and a fresh worker listed on target a (every epoch of a lists it: the replacement holds the same id). */
async function taskAndWorker(tb, label) {
  const taskId = await tb.addOne(FIXTURE.title(label))
  const sessionId = await worker(tb, { target: TARGET.a })
  return { taskId, sessionId }
}

row(world, ID + '-0', 'harness', 'the board registers its task port with a core that offers taskPort.register', async (tb) => {
  const port = await tb.call('w02Port')
  assert.equal(port.held, true, 'the board registered its port: ' + json(port))
})

row(world, ID + '-1', 'DT (yes, yes)', 'targetId current and endpointEpoch its current epoch: the membership read is made on that very epoch and the written binding carries the given endpointEpoch', async (tb) => {
  await setTargets(tb, [A1, TARGET.b])
  const { taskId, sessionId } = await taskAndWorker(tb, 'w02 tb yes yes')
  const from = await bridgeQuiet(tb)
  const out = await tb.call('w02Attach', { args: attachArgs(taskId, sessionId, { targetId: A1.targetId, endpointEpoch: EPOCH.e1 }) })
  assert.equal(out.value?.ok, true, 'attached: ' + json(out))
  const lists = await listsSince(tb, from)
  assert.ok(lists.length >= 1, 'the attach read the membership: ' + json(lists))
  for (const c of lists) assert.deepEqual(c.target, { targetId: A1.targetId, endpointEpoch: EPOCH.e1 }, 'each membership read names the given epoch: ' + json(c))
  const binding = await storedBinding(tb, out.value.bindingId)
  assert.deepEqual([binding.taskId, binding.targetId, binding.endpointEpoch, binding.sessionId], [taskId, A1.targetId, EPOCH.e1, sessionId], 'the binding carries the given epoch')
})

/** Decision-table rows refused before any read: label and the target part of the attach arguments (absent keys omitted). */
const REFUSED_ROWS = Object.freeze([
  ['current target, stale epoch (its epoch before the URL change)', { targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch }],
  ['current target, another target\'s current epoch', { targetId: TARGET.a.targetId, endpointEpoch: TARGET.b.endpointEpoch }],
  ['unknown targetId, a current epoch', { targetId: 't-fbtestwzerotwounkn', endpointEpoch: EPOCH.e1 }],
  ['another target\'s id with this epoch', { targetId: TARGET.b.targetId, endpointEpoch: EPOCH.e1 }],
  ['the target\'s name as targetId, its current epoch', { targetId: TARGET.a.name, endpointEpoch: EPOCH.e1 }],
  ['targetId absent, a current epoch', { endpointEpoch: EPOCH.e1 }],
  ['current target, endpointEpoch absent', { targetId: TARGET.a.targetId }],
  ['current target, endpointEpoch null', { targetId: TARGET.a.targetId, endpointEpoch: null }],
  ['current target, endpointEpoch a number', { targetId: TARGET.a.targetId, endpointEpoch: 42 }],
  ['current target, endpointEpoch empty', { targetId: TARGET.a.targetId, endpointEpoch: '' }],
  ['current target, endpointEpoch upper case', { targetId: TARGET.a.targetId, endpointEpoch: EPOCH.e1.toUpperCase() }],
  ['current target, endpointEpoch padded', { targetId: TARGET.a.targetId, endpointEpoch: ' ' + EPOCH.e1 }],
  ['current target, endpointEpoch one character short', { targetId: TARGET.a.targetId, endpointEpoch: EPOCH.e1.slice(0, -1) }],
])

row(world, ID + '-DT', 'DT (no, *) / (*, no)', 'every other combination of targetId and endpointEpoch is refused TARGET_UNAVAILABLE (field target) with no sessions_list to any endpoint and no binding written', async (tb) => {
  await setTargets(tb, [A1, TARGET.b])
  for (const [label, where] of REFUSED_ROWS) {
    const { taskId, sessionId } = await taskAndWorker(tb, 'w02 tb dt')
    const from = await bridgeQuiet(tb)
    const out = await tb.call('w02Attach', { args: attachArgs(taskId, sessionId, where) })
    assert.deepEqual(refusalOf(out.value), REFUSED, label + ': ' + json(out))
    assert.deepEqual(await listsSince(tb, from), [], label + ': no membership read on any endpoint')
    await assertNoBinding(tb, taskId, sessionId, label)
  }
})

row(world, ID + '-ONLY', 'DT only connected target', 'with a single connected target, an attach that does not name it (targetId absent, epoch absent or current) is still refused TARGET_UNAVAILABLE with no read and no binding', async (tb) => {
  await setTargets(tb, [A1])
  for (const [label, where] of [['targetId and epoch absent', {}], ['targetId absent, its current epoch', { endpointEpoch: EPOCH.e1 }], ['targetId null', { targetId: null, endpointEpoch: EPOCH.e1 }]]) {
    const { taskId, sessionId } = await taskAndWorker(tb, 'w02 tb only')
    const from = await bridgeQuiet(tb)
    const out = await tb.call('w02Attach', { args: attachArgs(taskId, sessionId, where) })
    assert.deepEqual(refusalOf(out.value), REFUSED, label + ': ' + json(out))
    assert.deepEqual(await listsSince(tb, from), [], label + ': no membership read')
    await assertNoBinding(tb, taskId, sessionId, label)
  }
})

/*
 * Whether the board reaches the bridge for a target its list shows disconnected is not specified (its connected-ness
 * may be judged from the list's own read of the target, as taskboard_attach refused a not-connected target before W02):
 * the row checks only what both readings share: refused TARGET_UNAVAILABLE as before, nothing written, and any membership
 * read on that very epoch, none on another endpoint.
 */
row(world, ID + '-DISC', 'DT (yes, yes) not connected', 'the current epoch of a target that is not connected: refused TARGET_UNAVAILABLE (field target) as a not-connected target was before; nothing written; a membership read, if any, only on that very epoch', async (tb) => {
  await tb.call('coreTargets', { targets: [failed(A1), connected(TARGET.b)] })
  const { taskId, sessionId } = await taskAndWorker(tb, 'w02 tb disconnected')
  const from = await bridgeQuiet(tb)
  const out = await tb.call('w02Attach', { args: attachArgs(taskId, sessionId, { targetId: A1.targetId, endpointEpoch: EPOCH.e1 }) })
  assert.deepEqual(refusalOf(out.value), REFUSED, 'refused as unavailable: ' + json(out))
  const lists = await listsSince(tb, from)
  for (const c of lists) assert.deepEqual(c.target, { targetId: A1.targetId, endpointEpoch: EPOCH.e1 }, 'each membership read names the given epoch: ' + json(c))
  await assertNoBinding(tb, taskId, sessionId, 'disconnected')
})

/**
 * The membership read of an attach is held; meanwhile target a moves from E1 to E2 (its replacement lists the same session
 * id); released. Answers what the attach settled to.
 */
async function replacedDuringRead(tb, start) {
  await tb.call('coreListHold', { value: true })
  try {
    const held = await tb.call('coreListHeld')
    await start()
    assert.ok(await until(async () => (await tb.call('coreListHeld')) > held, WAIT.untilMs, WAIT.pollMs), 'harness: the attach\'s membership read is in flight')
    await setTargets(tb, [A2, TARGET.b])
  } finally { await tb.call('coreListHold', { value: false }) }
}

row(world, ID + '-ST', 'ST read in flight', 'the epoch is replaced while the port\'s membership read is awaited: refused TARGET_UNAVAILABLE, no binding on the old or the new epoch', async (tb) => {
  await setTargets(tb, [A1, TARGET.b])
  const { taskId, sessionId } = await taskAndWorker(tb, 'w02 tb in flight')
  await bridgeQuiet(tb)
  await replacedDuringRead(tb, () => tb.call('w02AttachStart', { key: 'port', args: attachArgs(taskId, sessionId, { targetId: A1.targetId, endpointEpoch: EPOCH.e1 }) }))
  const out = await tb.call('w02Settled', { key: 'port' })
  assert.deepEqual(refusalOf(out.value), REFUSED, json(out))
  await bridgeQuiet(tb)
  await assertNoBinding(tb, taskId, sessionId, 'replaced during the read')
})

row(world, ID + '-TOOL', 'manual attach', 'taskboard_attach by target id, by target name, and without a target while one target is connected still attaches on the current epoch; when the epoch it resolved is replaced during its read it writes no binding; afterwards it attaches on the new epoch', async (tb) => {
  await setTargets(tb, [A1, TARGET.b])
  for (const [label, target] of [['by id', A1.targetId], ['by name', A1.name]]) {
    const { taskId, sessionId } = await taskAndWorker(tb, 'w02 tb tool ' + label)
    const out = await tb.tool(TOOL.attach, { taskId, sessionId, target })
    assert.equal(out?.ok, true, label + ': ' + json(out))
    const { stored } = await bindingsOf(tb, taskId, sessionId)
    const found = stored.length ? stored : [await storedBinding(tb, out.bindingId)]
    assert.deepEqual(found.map((b) => [b.targetId, b.endpointEpoch, b.endedAt ?? null]), [[A1.targetId, EPOCH.e1, null]], label + ': bound on the current epoch')
  }
  await setTargets(tb, [A1])
  {
    const { taskId, sessionId } = await taskAndWorker(tb, 'w02 tb tool no target')
    const out = await tb.tool(TOOL.attach, { taskId, sessionId })
    assert.equal(out?.ok, true, 'target absent, one connected target: ' + json(out))
    const binding = await storedBinding(tb, out.bindingId)
    assert.deepEqual([binding.targetId, binding.endpointEpoch], [A1.targetId, EPOCH.e1], 'target absent: bound on the only target\'s current epoch')
  }
  await setTargets(tb, [A1, TARGET.b])
  const { taskId, sessionId } = await taskAndWorker(tb, 'w02 tb tool replaced')
  await bridgeQuiet(tb)
  await replacedDuringRead(tb, () => tb.call('w02ToolStart', { key: 'tool', sessionId: tb.manager, name: TOOL.attach, args: { taskId, sessionId, target: A1.targetId } }))
  const out = await tb.call('w02Settled', { key: 'tool' })
  assert.equal(out.threw, undefined, 'the tool answers, never throws: ' + json(out))
  assert.equal(out.value?.ok, false, 'refused once its epoch was replaced: ' + json(out))
  await bridgeQuiet(tb)
  await assertNoBinding(tb, taskId, sessionId, 'tool, replaced during the read')
  const again = await tb.tool(TOOL.attach, { taskId, sessionId, target: A2.targetId })
  assert.equal(again?.ok, true, 'afterwards it attaches: ' + json(again))
  const binding = await storedBinding(tb, again.bindingId)
  assert.deepEqual([binding.targetId, binding.endpointEpoch], [A2.targetId, EPOCH.e2], 'on the new epoch')
})
