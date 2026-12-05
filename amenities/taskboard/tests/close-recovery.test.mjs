// R3-P1-1 (review fishball-taskboard-v2 P1-1, relayed by the lead 2026-12-06; design taskboard-v3 "Recover": "If a
// stop/release outcome is unknown, reconcile current ownership/epoch/generation; do not retry an uncertain remote effect
// blindly. Surface unresolved outcomes for operator attention."): a crash in the middle of a close's releases. Fishball
// closes an in_progress task with three attached idle sessions; every stop succeeds and the close commits; the releases
// run in attach order: the first completes, the second is held in flight, the third is not yet called; then the host
// crashes (killed, no shutdown). After the restart the close is reconciled once: the completed release is not repeated,
// each session whose release is unknown or never made is released at most once or reported to Fishball (a wake:false
// notice naming it, never a wake); a further restart reconciles nothing again. Technique: ST over one scenario home
// (crash → restart → restart). The fake core's state is per process, so each boot lists again the sessions it still
// manages.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, FIXTURE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { worker } from './system/cases.mjs'
import { sessionOps } from './system/owner.mjs'
import { Taskboard, json, worldOptions } from './system/world.mjs'

/** Harness: three boots and a reconciliation wait run inside the case. */
const T = { timeout: WAIT.testMs * 2 }
/** Test data: the attached sessions in attach order; the middle one's release is held when the host crashes. */
const SESSIONS = 3
const HELD = 1
const releasesOf = (ops, s) => ops.filter((c) => c.op === FAKE_CORE.sessionRelease && c.args?.sessionId === s)
const noticesNaming = (notices, s) => notices.filter((n) => String(n.text).includes(s))

/** A boot on the scenario home with the same manager, listing `sessions` idle before the setup (as wake-restart). */
async function restart(boot, f, sessions) {
  const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
  for (const sessionId of sessions) await worker(tb, { sessionId })
  await tb.startManager(f.manager)
  return tb
}
/** What a boot did to the close's sessions: every session op and every notice (its process's whole record). */
async function record(tb) { await tb.quiet(); return { ops: await sessionOps(tb, 0), notices: await tb.notices() } }

const crashed = scenario('tb-close-recovery', [
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.task = await tb.addOne(FIXTURE.title('crash mid release'))
    f.sessions = []
    for (let i = 0; i < SESSIONS; i += 1) {
      const s = await worker(tb)
      await tb.attach(f.task, s, TARGET.a.targetId)
      f.sessions.push(s)
    }
    await tb.quiet()
    await tb.call('coreSessionOps', { sessionId: f.sessions[HELD], answers: { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.hold } })
    tb.tool(TOOL.update, { id: f.task, status: STATUS.done }).catch(() => {})
    f.held = await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs)
    const ops = await sessionOps(tb, 0)
    f.completed = f.sessions.filter((s) => s !== f.sessions[HELD] && releasesOf(ops, s).length > 0)
    f.unresolved = f.sessions.filter((s) => !f.completed.includes(s))
    f.crashOps = ops
    await tb.w.kill()
  },
  async (boot, f) => {
    const tb = await restart(boot, f, f.unresolved)
    const settled = async () => {
      const [ops, notices] = [await sessionOps(tb, 0), await tb.notices()]
      return f.unresolved.every((s) => releasesOf(ops, s).length > 0 || noticesNaming(notices, s).length > 0)
    }
    await until(settled, WAIT.untilMs, WAIT.pollMs)
    f.first = { ...(await record(tb)), task: await tb.task(f.task) }
  },
  async (boot, f) => {
    const tb = await restart(boot, f, f.unresolved.filter((s) => releasesOf(f.first.ops, s).length === 0))
    f.second = await record(tb)
  },
])

/** The scenario's facts after its preconditions: the crash came after one completed release and before the last one. */
async function facts() {
  const f = await crashed()
  assert.ifError(f.error)
  assert.ok(f.held, 'precondition: a release was in flight at the crash: ' + json(f.crashOps))
  assert.deepEqual(f.completed, [f.sessions[0]], 'precondition: releases run in attach order; only the first completed: ' + json(f.crashOps))
  return f
}

caseTest('R3-P1-1', 'crash during releases', 'after the restart the closed task stays done with no session; the session whose release completed before the crash gets no session op at all; each session whose release was in flight or never made is released at most once and reconciled: released once or named in one wake:false notice to Fishball (never a wake); a further restart releases, stops and reports none of them again', T, async () => {
  const f = await facts()
  assert.deepEqual([f.first.task?.status, f.first.task?.sessions], [STATUS.done, []], 'the committed close stands: ' + json(f.first.task))
  assert.deepEqual(f.first.ops.filter((c) => f.completed.includes(c.args?.sessionId)), [], 'the completed release is not replayed')
  for (const s of f.unresolved) {
    const [released, named] = [releasesOf(f.first.ops, s).length, noticesNaming(f.first.notices, s)]
    assert.ok(released <= 1, 'at most one release of ' + s + ': ' + json(f.first.ops))
    assert.ok(released === 1 || named.length > 0, 'reconciled: ' + s + ' released or reported: ' + json({ ops: f.first.ops, notices: f.first.notices.map((n) => [n.wake, n.text]) }))
    assert.ok(named.length <= 1 && named.every((n) => n.wake === false), 'at most one report, never a wake: ' + json(named))
  }
  assert.deepEqual(f.second.ops.filter((c) => f.sessions.includes(c.args?.sessionId)), [], 'no session op after a further restart')
  assert.deepEqual(f.sessions.flatMap((s) => noticesNaming(f.second.notices, s)).map((n) => n.text), [], 'no report after a further restart')
})
