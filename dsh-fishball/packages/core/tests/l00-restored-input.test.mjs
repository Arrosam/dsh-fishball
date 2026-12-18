/**
 * L00 second-review gap: valid current-generation restored input on a reopened task survives a restart/resume, while
 * old-generation restored input is dropped. Written from the lead's L00 review requirements only.
 *
 * Scenario (one DSH home across three boots):
 * 1. gen-1 open: a busy gen-1 turn; an old gen-1 owner input is parked in nextTurn and persisted; process killed.
 * 2. Preset reopen gen 2 (open, generation 2, closing false): the Session resumes; the old gen-1 restored input is
 *    dropped. Gen 2 is busy; a current-generation owner instruction is parked in nextTurn (tagged with gen-2 identity),
 *    persisted; process killed while gen 2 stays open.
 * 3. The still-open gen-2 Session resumes: the valid gen-2 input is NOT purged (still in the inbox), then a wake trigger
 *    admits it exactly once; old gen-1 input never reaches an admission or a model request.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from './support/core-world-names.mjs'
import { corePackages } from './support/core-world.mjs'
import { L00 } from './l00/names.mjs'

const D = L00.dsh
const json = (value) => JSON.stringify(value)
const marker = (label) => 'l00-c6:' + label + ':' + randomUUID()
const TASK = 't_l00_c6_restored'
const OPTIONS = Object.freeze({ timeout: L00.budget.testMs })
const WORLD = Object.freeze({
  packages: corePackages(),
  extension: path.join(import.meta.dirname, 'l00', 'world.mjs'),
  overlay: [L00.boardOff],
  env: Object.freeze({ [CORE_WORLD.env.profileConfig]: JSON.stringify({ wake: { quietWindowSeconds: L00.quietWindowSeconds } }) }),
})
const call = (h, op, args) => h.call(op, args)
const observeA = async (h, A) => (await call(h, 'l00Observe', { sessionIds: [A] }))[0]
const requestsOf = (h, A, from = 0) => call(h, 'requests', { sessionId: A, from })
const timelineOf = (h, A, marks) => call(h, 'l00Timeline', { sessionId: A, marks })
const carrying = (requests, mark) => requests.filter((r) => json(r).includes(mark))

const run = scenario('l00-restored-input', [
  async (boot, f) => {
    const h = await boot()
    f.h = h
    await call(h, 'ensure')
    const { tasks } = await call(h, 'setup', { taskIds: [TASK] })
    const A = tasks[TASK]
    f.A = A
    const busy1 = marker('gen1-busy')
    await call(h, 'startTurn', { sessionId: A, holdAt: 1, text: busy1 })
    assert.ok(await until(() => call(h, 'held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: gen-1 busy turn held')
    const oldGen1 = marker('old-gen1-input')
    f.oldGen1 = oldGen1
    const parked = await call(h, 'l00AgentInput', { sessionId: A, marker: oldGen1, how: 'followup' })
    assert.equal(parked.invoked, true, 'precondition: old gen-1 input parked while busy: ' + json(parked))
    assert.ok((await observeA(h, A)).nextTurn.some((m) => m.text.includes(oldGen1)), 'precondition: old gen-1 input sits in nextTurn')
    assert.equal(await call(h, 'l00Flush', { sessionId: A }), true, 'precondition: gen-1 parked input persisted')
    await h.kill()
  },
  async (boot, f) => {
    const h = await boot()
    await call(h, 'ensure')
    const { A, oldGen1 } = f
    const standing = await call(h, 'l00RegisterPort', { taskId: TASK, sessionId: A, generation: L00.generation.reopened, open: true, closing: false })
    assert.deepEqual([standing.open, standing.generation, standing.closing], [true, L00.generation.reopened, false], 'preset reopen gen 2')
    const resumed = await call(h, 'l00AgentsResume', { sessionId: A, token: 'c6-gen2-resume-1' })
    assert.equal(resumed.outcome?.ok, true, 'the reopened gen-2 Session resumes: ' + json(resumed))
    await sleep(L00.budget.settleMs)
    const afterResume = await observeA(h, A)
    assert.ok(![...afterResume.nextTurn, ...afterResume.nextStep].some((m) => m.text.includes(oldGen1)), 'the old gen-1 restored input is dropped on the reopened resume: ' + json(afterResume))
    let timeline = await timelineOf(h, A, [oldGen1])
    assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(oldGen1)).length, 0, 'the old gen-1 restored input is never admitted')
    assert.deepEqual(carrying(await requestsOf(h, A), oldGen1), [], 'no request carries the old gen-1 input')

    // While gen 2 is open and busy, park a current-generation owner instruction in nextTurn (gen-2 tagged).
    const busy2 = marker('gen2-busy')
    await call(h, 'startTurn', { sessionId: A, holdAt: 1, text: busy2 })
    assert.ok(await until(() => call(h, 'held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: gen-2 busy turn held')
    const validGen2 = marker('valid-gen2-instruction')
    f.validGen2 = validGen2
    const parked2 = await call(h, 'l00AgentInput', { sessionId: A, marker: validGen2, how: 'followup' })
    assert.equal(parked2.invoked, true, 'precondition: current-generation owner instruction parked: ' + json(parked2))
    assert.ok((await observeA(h, A)).nextTurn.some((m) => m.text.includes(validGen2)), 'precondition: gen-2 instruction sits in nextTurn')
    assert.equal(await call(h, 'l00Flush', { sessionId: A }), true, 'precondition: gen-2 parked input persisted')
    assert.equal((await call(h, 'l00Standing', { taskId: TASK })).generation, L00.generation.reopened, 'gen 2 stays open')
    await h.kill()
  },
  async (boot, f) => {
    const h = await boot()
    await call(h, 'ensure')
    const { A, oldGen1, validGen2 } = f
    const standing = await call(h, 'l00RegisterPort', { taskId: TASK, sessionId: A, generation: L00.generation.reopened, open: true, closing: false })
    assert.deepEqual([standing.open, standing.generation], [true, L00.generation.reopened], 'still-open gen 2 binding')
    const resumed = await call(h, 'l00AgentsResume', { sessionId: A, token: 'c6-gen2-resume-2' })
    assert.equal(resumed.outcome?.ok, true, 'the still-open gen-2 Session resumes again: ' + json(resumed))
    await sleep(L00.budget.settleMs)
    const afterResume = await observeA(h, A)
    assert.ok([...afterResume.nextTurn, ...afterResume.nextStep].some((m) => m.text.includes(validGen2)), 'the valid gen-2 restored input is NOT purged by the resume: ' + json(afterResume))
    assert.ok(![...afterResume.nextTurn, ...afterResume.nextStep].some((m) => m.text.includes(oldGen1)), 'the old gen-1 input is still absent: ' + json(afterResume))
    let timeline = await timelineOf(h, A, [validGen2])
    let admittedBeforeWake = timeline.filter((e) => e.type === D.userMessage && e.marks.includes(validGen2)).length
    assert.ok(admittedBeforeWake <= 1, 'the valid restored input was not admitted twice on resume')
    if (admittedBeforeWake === 0) {
      const wake = marker('wake-trigger')
      const steered = await call(h, 'l00AgentInput', { sessionId: A, marker: wake, how: 'steer' })
      assert.equal(steered.invoked, true, 'harness: wake trigger sent to the resumed Agent: ' + json(steered))
      assert.ok(await until(async () => {
        timeline = await timelineOf(h, A, [validGen2])
        return timeline.filter((e) => e.type === D.userMessage && e.marks.includes(validGen2)).length > 0 && carrying(await requestsOf(h, A), validGen2).length > 0
      }, L00.budget.deliverMs, L00.budget.pollMs), 'the valid current-generation restored input is admitted once')
      await sleep(L00.budget.settleMs)
    }
    timeline = await timelineOf(h, A, [oldGen1, validGen2])
    assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(validGen2)).length, 1, 'the valid gen-2 input is admitted exactly once')
    assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(oldGen1)).length, 0, 'the old gen-1 input is never admitted')
    assert.equal(carrying(await requestsOf(h, A), validGen2).length, 1, 'the valid gen-2 input reaches exactly one request')
    assert.deepEqual(carrying(await requestsOf(h, A), oldGen1), [], 'no request carries the old gen-1 input')
    assert.equal((await call(h, 'l00Standing', { taskId: TASK })).generation, L00.generation.reopened, 'still generation 2')
  },
], WORLD)

test('L00-C6 preset reopen gen 2 across restarts: a current-generation instruction parked while gen 2 is open and busy survives resume and is admitted once; old gen-1 restored input is dropped', OPTIONS, async () => {
  const f = await run()
  assert.ifError(f.error)
})
