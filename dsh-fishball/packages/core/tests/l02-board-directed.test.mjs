/**
 * L02 (返回评审反馈 / return review feedback to its issuer; DESIGN §41.1 L02, §41.2), core's half: the board-only member
 * fishballInstance.boardQueue.enqueueForTask(taskId, events). Written from the lead's requirements of 2026-12-19 only
 * (core's src/ is a black box; wake-queue/board.js was not read).
 *
 * Requirement facts restated:
 * - Only the board producer (traced caller package fishball-taskboard) may call it, like boardQueue.open / setSource:
 *   any other caller is refused WakeRefusal 'wake-invalid'.
 * - events is one wake input or an array; each is checked as manager.enqueueWake checks an extension input: only the
 *   fields source, key, wake, summary, payloadRef; source must be the caller (fishball-taskboard); board origin. An input
 *   carrying its own target or delivery (or any other field) is 'wake-invalid'.
 * - Then it is queued through Q03's recipients.enqueueForTask: the destination is the board port's committed binding
 *   (taskSessionIdFor), each record stamped with delivery {taskId, generation} from taskStanding; an unknown or unbound
 *   task or a blank id is 'wake-invalid' (never main); no port is 'wake-unavailable'. It resolves once durably recorded,
 *   all or none. Nothing is ever queued on main's lane by it.
 *
 * Level: system. A booted DSH 0.3 with core (../w03/fixture.mjs boot options, child ./l02/world.mjs over ./w03/world.mjs):
 * the board is a stand-in port (preset bindings, taskStanding generation 1) and traced rows of fishball-taskboard and of
 * another plugin; task Sessions A and B created as the board creates them. Observation points: core's wake queue file
 * (every record ever seen with its target and delivery), each Session's admitted wake items and turn starts.
 * Techniques: EP over callers and over input shapes, decision table of the task id (bound / unbound / unknown / blank /
 * non-string) and the port (held / none), all-or-none of an array.
 *
 * Case matrix:
 * L02-C1 the board, A bound, one input → resolves; recorded at once; every record on A's task lane with delivery
 *   {taskId: A, generation 1}; A admits it once; main and B admit nothing; no main record.
 * L02-C2 an array of two → both on A's lane, stamped; an array with one invalid member → wake-invalid, neither recorded.
 * L02-C3 another plugin's row, the board's member detached, the service seen from the harness context → wake-invalid,
 *   nothing recorded.
 * L02-C4 inputs with another source, no source, origin, target, delivery, an extra field, no key, a non-boolean wake, a
 *   non-string summary, a non-record payloadRef, null → wake-invalid, nothing recorded.
 * L02-C5 task ids unbound, unknown, '', blank, null, a number, absent → wake-invalid, nothing recorded (never main).
 * L02-C6 no port held → wake-unavailable, nothing recorded; the port back → accepted again.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { HARNESS, W03_WORLD as WW, isTaskTarget, json, marker, recordsOf } from './w03/fixture.mjs'
import { L02_WORLD as LW } from './l02/names.mjs'

/** The L02 oracle (the lead's requirements of 2026-12-19; contracts WAKE_REFUSAL). */
const L02 = Object.freeze({
  refusal: Object.freeze({ invalid: 'wake-invalid', unavailable: 'wake-unavailable' }),
  /** A task never recorded a generation: the stand-in's taskStanding answers 1 (Q04). */
  generation: 1,
})
/** Test data. */
const TASK = Object.freeze({ A: 't_l02_core_A', B: 't_l02_core_B', unbound: 't_l02_core_unbound', unknown: 't_00000000-0000-4000-8000-000000000l02' })
const OPTIONS = Object.freeze({ timeout: 300_000 })
const EXTENSION = path.join(import.meta.dirname, 'l02', 'world.mjs')

const H = {}
before(async () => {
  H.h = await bootCore(undefined, { extension: EXTENSION, overlay: HARNESS.overlay, profileConfig: HARNESS.profileConfig })
  H.main = (await H.h.call('ensure')).id
  assert.deepEqual(await H.h.call('w03PortRegister', { kind: WW.port.full }), { ok: true }, 'harness: the stand-in is the only port')
  await H.h.call('w03WatchStart')
  H.A = await createTask(H.h, TASK.A)
  H.B = await createTask(H.h, TASK.B)
  assert.equal(new Set([H.main, H.A, H.B]).size, 3, 'harness: three distinct Sessions')
  assert.deepEqual(await H.h.call('l02BoardReady'), { ok: true }, 'harness: the board opened its queue and registered its view')
})
after(() => H.h?.stop())

/** A task Session created as the board creates it (S04, with a brief), bound to taskId by the stand-in port. */
async function createTask(h, taskId) {
  const out = await h.call('l02CreateTask', { taskId })
  assert.equal(out?.ok, true, 'harness: the board creates the task Session of ' + taskId + ': ' + json(out))
  return out.sessionId
}

/** One board-origin wake input of key (test data); extra adds or overrides members. */
const input = (key, extra = {}) => ({ source: LW.board, key, wake: true, summary: 'fbtest l02 core ' + key, payloadRef: { taskId: TASK.A }, ...extra })
const enqueue = (args) => H.h.call('l02Enqueue', args)
function refused(out, code, label) {
  assert.equal(out?.ok, false, label + ': refused: ' + json(out))
  assert.equal(out.error?.code, code, label + ': code: ' + json(out))
}
/** The items with key that sessionId's log admitted (any origin). */
async function admitted(sessionId, key) {
  const { deliveries } = await H.h.call('w03Deliveries', { sessionId })
  return deliveries.flatMap((d) => d.all).filter((item) => json(item).includes(key))
}
/** After the settle window, no record of any of keys was ever seen in the queue file, nor admitted by a Session. */
async function nothingRecorded(keys, label) {
  await sleep(HARNESS.budget.settleMs)
  for (const key of keys) {
    assert.deepEqual(await recordsOf(H.h, key), [], label + ': no record of ' + key)
    for (const s of [H.main, H.A, H.B]) assert.deepEqual(await admitted(s, key), [], label + ': ' + s + ' admitted nothing of ' + key)
  }
}
/** key is recorded only on A's task lane, stamped {taskId: A, generation}, admitted by A once and by nobody else. */
async function onlyA(key, label) {
  let records = []
  assert.ok(await until(async () => { records = await recordsOf(H.h, key); return records.length > 0 }, HARNESS.budget.routeMs, HARNESS.budget.pollMs), label + ': recorded')
  for (const r of records) {
    assert.ok(isTaskTarget(r.target, H.A), label + ': only A\'s lane: ' + json(r.target))
    assert.deepEqual({ ...r.delivery }, { taskId: TASK.A, generation: L02.generation }, label + ': delivery stamp: ' + json(r))
  }
  assert.ok(await until(async () => (await admitted(H.A, key)).length > 0, HARNESS.budget.deliverMs, HARNESS.budget.pollMs), label + ': A admits it')
  await sleep(HARNESS.budget.settleMs)
  assert.equal((await admitted(H.A, key)).length, 1, label + ': A admits it once')
  for (const s of [H.main, H.B]) assert.deepEqual(await admitted(s, key), [], label + ': ' + s + ' admits nothing')
  assert.deepEqual((await recordsOf(H.h, key)).filter((r) => !isTaskTarget(r.target, H.A)), [], label + ': no record elsewhere (main)')
}

test('L02-C1 the board enqueues one input for bound task A: resolved once recorded, only on A\'s lane with delivery {A, 1}; A admits it once, main and B nothing', OPTIONS, async () => {
  const key = marker('l02-one')
  const mainTurns = (await H.h.call('w03Deliveries', { sessionId: H.main })).turns
  assert.deepEqual(await enqueue({ taskId: TASK.A, events: input(key) }), { ok: true })
  const now = (await H.h.call('w03Queue')).filter((r) => json(r).includes(key))
  assert.ok(now.length > 0 || (await admitted(H.A, key)).length > 0, 'durably recorded when it resolves: ' + json(now))
  await onlyA(key, 'one input')
  assert.equal((await H.h.call('w03Deliveries', { sessionId: H.main })).turns, mainTurns, 'main started no turn')
})

test('L02-C2 an array is recorded all or none: two valid inputs both on A\'s lane; one invalid member refuses the whole call', OPTIONS, async () => {
  const [k1, k2] = [marker('l02-arr-1'), marker('l02-arr-2')]
  assert.deepEqual(await enqueue({ taskId: TASK.A, events: [input(k1), input(k2)] }), { ok: true })
  await onlyA(k1, 'array member 1')
  await onlyA(k2, 'array member 2')
  const [ok, bad] = [marker('l02-arr-ok'), marker('l02-arr-bad')]
  refused(await enqueue({ taskId: TASK.A, events: [input(ok), input(bad, { target: { kind: 'task', sessionId: H.A } })] }), L02.refusal.invalid, 'an invalid member')
  await nothingRecorded([ok, bad], 'all or none')
})

test('L02-C3 only the board producer: another plugin, the board\'s member detached and the service seen from another context are wake-invalid and record nothing', OPTIONS, async () => {
  const keys = []
  for (const [label, args] of [
    ['another plugin\'s row', { caller: LW.other }],
    ['another plugin\'s row with its own source', { caller: LW.other, source: LW.other }],
    ['the board\'s member detached', { how: LW.how.detached }],
    ['the service from the harness context', { how: LW.how.root }],
  ]) {
    const key = marker('l02-auth')
    keys.push(key)
    const { source, ...call } = args
    refused(await enqueue({ ...call, taskId: TASK.A, events: input(key, source ? { source } : {}) }), L02.refusal.invalid, label)
  }
  await nothingRecorded(keys, 'refused callers')
})

test('L02-C4 EP input: only source, key, wake, summary and payloadRef, source the board; anything else is wake-invalid and records nothing', OPTIONS, async () => {
  const keys = []
  const rows = [
    ['another plugin as source', (key) => input(key, { source: LW.other })],
    ['core\'s heartbeat as source', (key) => input(key, { source: 'fishball-heartbeat' })],
    ['no source', (key) => { const { source: _s, ...rest } = input(key); return rest }],
    ['its own origin', (key) => input(key, { origin: 'board' })],
    ['its own target (main)', (key) => input(key, { target: { kind: 'main' } })],
    ['its own target (A\'s lane)', (key) => input(key, { target: { kind: 'task', sessionId: H.A } })],
    ['its own delivery', (key) => input(key, { delivery: { taskId: TASK.A, generation: L02.generation } })],
    ['an extra priority', (key) => input(key, { priority: 1 })],
    ['a non-boolean wake', (key) => input(key, { wake: 'true' })],
    ['a non-string summary', (key) => input(key, { summary: 42 })],
    ['a non-record payloadRef', (key) => input(key, { payloadRef: key })],
  ]
  for (const [label, make] of rows) {
    const key = marker('l02-input')
    keys.push(key)
    refused(await enqueue({ taskId: TASK.A, events: make(key) }), L02.refusal.invalid, label)
  }
  const { key: _key, ...keyless } = input(marker('l02-keyless'))
  refused(await enqueue({ taskId: TASK.A, events: keyless }), L02.refusal.invalid, 'no key')
  refused(await enqueue({ taskId: TASK.A, events: null }), L02.refusal.invalid, 'null')
  await nothingRecorded([...keys, keyless.summary], 'refused inputs')
})

test('L02-C5 DT task id: unbound, unknown, empty, blank, null, a number or absent is wake-invalid and records nothing, never on main', OPTIONS, async () => {
  const keys = []
  for (const [label, taskId] of [
    ['a task without a Session', TASK.unbound], ['an unknown task', TASK.unknown], ['empty', ''], ['blank', '   '],
    ['null', null], ['a number', 42], ['absent', undefined],
  ]) {
    const key = marker('l02-task')
    keys.push(key)
    refused(await enqueue({ taskId, events: input(key) }), L02.refusal.invalid, label)
  }
  await nothingRecorded(keys, 'refused task ids')
})

test('L02-C6 no port held: wake-unavailable, nothing recorded; with the port back the same input is accepted on A\'s lane', OPTIONS, async () => {
  const key = marker('l02-noport')
  try {
    await H.h.call('w03PortWithdraw')
    refused(await enqueue({ taskId: TASK.A, events: input(key) }), L02.refusal.unavailable, 'no port')
    await nothingRecorded([key], 'no port')
  } finally {
    assert.deepEqual(await H.h.call('w03PortRegister', { kind: WW.port.full }), { ok: true }, 'harness: the port is back')
  }
  assert.deepEqual(await enqueue({ taskId: TASK.A, events: input(key) }), { ok: true })
  await onlyA(key, 'with the port back')
})
