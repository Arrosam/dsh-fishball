/**
 * Running-turn parent-side harness of ../request-in-running-turn.test.mjs: one booted core (./world.mjs), one fake target DSH, main and
 * fresh task Sessions, and a turn whose steps the case paces through the slow tool. The world it answers has the members
 * ../support/approval-cards.mjs reads. Harness only; every expected value is in the test file.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { sleep, until } from 'fishball-test-helpers/wait'
import { HARNESS, connect, createTaskSession, epochOf, isMainTarget, isTaskTarget, json, waitTools, workerId, workerTarget } from '../project/ps1-worker/fixture.mjs'
import { PS1W_WORLD } from '../project/ps1-worker/names.mjs'
import { bootCore } from '../support/core-world.mjs'
import { RUNNING } from './names.mjs'

export { RUNNING }
/** How a running turn is paced: `maxSteps` steps of `stepMs` are far beyond the 1 s quiet window of HARNESS.profileConfig. */
export const PACE = Object.freeze({ stepMs: 1_000, maxSteps: 10, plainSteps: 5, turnMs: 30_000 })
const SLOW = Object.freeze([Object.freeze({ tool: RUNNING.tool, args: Object.freeze({}) })])

export async function runningWorld(label) {
  const h = await bootCore(undefined, { extension: path.join(import.meta.dirname, 'world.mjs'), overlay: HARNESS.overlay, profileConfig: HARNESS.profileConfig })
  const w = { h, main: (await h.call('ensure')).id, on: { main: isMainTarget, task: (sessionId) => (target) => isTaskTarget(target, sessionId) } }
  assert.deepEqual(await h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the board stand-in')
  await h.call('w03WatchStart')
  w.fake = await workerTarget('fbtest-' + label)
  w.x = await connect(h, w.fake)
  await h.call('rtSlowTool', { sessionId: w.main })
  /** A Default task with its own idle Session, the slow tool and `tools`; answers {taskId, sessionId}. */
  w.task = async (name, tools) => {
    const taskId = 't_' + label + '_' + name
    await h.call('ps1wTask', { taskId, projectId: PS1W_WORLD.defaultProject, open: true, closing: false })
    const sessionId = await createTaskSession(h, taskId)
    await h.call('rtSlowTool', { sessionId })
    await waitTools(h, sessionId, tools, 'its tools')
    return { taskId, sessionId }
  }
  /** A managed work session of `asker` (main: held by no task); answers its id. */
  w.worker = async ({ taskId }) => {
    const sessionId = workerId(label)
    w.fake.box.workers.add(sessionId)
    if (taskId !== undefined) await h.call('ps1wSeed', { binding: { taskId, ...epochOf(w.x), stepId: null, sessionId } })
    return sessionId
  }
  w.admissions = (sessionId, needle) => h.call('rtAdmissions', { sessionId, needle })
  w.requests = (sessionId) => h.call('requests', { sessionId })
  w.stop = async () => { await h.stop(); await w.fake.stop().catch(() => {}) }
  return w
}

/** Starts a turn of `sessionId` that is inside the slow tool when this answers; see the members. */
export async function runningTurn(w, { sessionId }) {
  const { h } = w
  const slow = () => h.call('rtSlow', { sessionId })
  const inside = async (entered, where) => assert.ok(await until(async () => { const now = await slow(); return now.waiting && now.entered > entered }, PACE.turnMs, HARNESS.budget.pollMs), 'harness: the turn is inside the slow tool: ' + where)
  const { entered } = await slow()
  const { turns: before } = await w.admissions(sessionId, RUNNING.tool)
  await h.call('startTurn', { sessionId, scripts: [SLOW] })
  await inside(entered, 'started')
  const turn = {
    sessionId, nth: before.started + 1,
    /** The slow tool answers, the model makes `calls` one step each, then calls the slow tool again. */
    async step(...calls) {
      const { entered: n } = await slow()
      await h.call('queue', { sessionId, scripts: [...calls.map((call) => [call]), SLOW] })
      await h.call('rtRelease', { sessionId })
      await inside(n, 'next step')
    },
    /** Goes on step after step until `needle` is admitted or `steps` were made; answers the admissions while the turn still runs. */
    async goOn(needle, steps = PACE.maxSteps) {
      let seen
      for (let i = 0; i < steps; i += 1) {
        await sleep(PACE.stepMs)
        await turn.step()
        seen = await w.admissions(sessionId, needle)
        if (seen.items.length > 0) break
      }
      assert.deepEqual(seen.turns, { started: turn.nth, ended: turn.nth - 1 }, 'harness: the same turn is still running')
      return seen.items
    },
    /** The model ends the turn; waits until the Session is idle and nothing more comes. */
    async end() {
      await h.call('queue', { sessionId, scripts: [[{ text: RUNNING.final }]] })
      await h.call('rtRelease', { sessionId })
      await turn.over()
      await turn.settled()
    },
    async over() {
      const ok = await until(async () => (await w.admissions(sessionId, RUNNING.tool)).turns.ended >= turn.nth, PACE.turnMs, HARNESS.budget.pollMs)
      assert.ok(ok, 'harness: the turn ended')
    },
    async settled() {
      await sleep(HARNESS.budget.settleMs)
      assert.equal(await h.call('idle', { sessionId }), true, 'harness: idle')
    },
  }
  return turn
}
/** Waits until `needle` is admitted in `sessionId`, then until nothing more comes; answers {turns, items}. */
export async function delivered(w, { sessionId }, needle) {
  const seen = () => w.admissions(sessionId, needle)
  assert.ok(await until(async () => (await seen()).items.length > 0, HARNESS.budget.deliverMs, HARNESS.budget.pollMs), 'delivered after the turn: ' + json(await seen()))
  await sleep(HARNESS.budget.settleMs)
  await w.h.call('idle', { sessionId })
  return seen()
}
