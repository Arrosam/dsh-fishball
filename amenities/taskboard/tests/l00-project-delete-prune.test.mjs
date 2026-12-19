/**
 * L00: a Project deletion's whole-task close carries its deletion claim (operationId) through the early closing
 * marker and its rollback write, including when the closed-task cap is reached so prune runs in the same commit.
 * Black box, written from the lead's L00 review requirements only.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | L00-TB-5 | BVA/ST | maxClosedTasks = 2, two closed tasks already at the cap; Project deletion of Project P with an own-Session open task | confirm succeeds under the deletion claim, the task is dropped and its early marker cleared, prune removes the oldest closed task in the same commit (2 closed kept, the project's task among them) |
 * | L00-TB-6 | DT/ST | same closed cap; Project deletion while core refuses withdrawTask task-not-owned | confirm refused, the task stays open with closing cleared (standing open true, closing false, no whole-task marker), no stop; after core recovers the deletion resume/retry succeeds and closes the task |
 * Level: system, booted DSH with this package, its row config maxClosedTasks=2, the C07 fake core row and the read-only
 * standing op ./l00/ext.mjs.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { row, worker } from './system/cases.mjs'
import { FAKE_CORE, FIXTURE, PROJECT, STATUS, SUBJECT, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { closedTask } from './system/owner.mjs'
import { sessionOps } from './system/owner.mjs'
import { Taskboard, json } from './system/world.mjs'
import { C07_BOARD as C } from './c07/names.mjs'

const CAP = 2
let world
let home
after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, 'tb-l00-prune') })
const worldOf = () => (world ??= (async () => {
  home = newHome('tb-l00-prune')
  const options = {
    packages: [SUBJECT.dir], extension: path.join(import.meta.dirname, 'l00', 'ext.mjs'),
    overlay: [
      { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'c07', 'fake-core-cards.mjs') }] },
      { id: SUBJECT.name, config: { maxClosedTasks: CAP, taskSessions: true } },
    ],
  }
  const t = new Taskboard(await bootWorld(home, options))
  await t.startManager()
  return t
})())

function pruneRow(id, part, title, fn) {
  row(worldOf, id, part, title, async (tb) => {
    try { await fn(tb) } finally { await tb.call('c07Reset'); await tb.call('s04Script', { entries: [] }); await tb.call('s04Release', {}); await tb.call('coreSessionOpsReset') }
  })
}
const standingOf = (tb, taskId) => tb.call('l00Standing', { taskId })
const noWholeClosing = (stored, taskId) => !(stored?.closing?.taskId === taskId && stored.closing.step !== true)
const closedIdsNow = async (tb) => (await tb.storedBoard()).tasks.filter((t) => t.status === STATUS.done || t.status === STATUS.dropped).map((t) => t.id)

async function ownTask(tb, label, project) {
  const id = await tb.addOne(FIXTURE.title(label), {}, project)
  const own = await tb.call('s04Bound', { taskId: id })
  assert.equal(typeof own, 'string', 'precondition: the task has its own Session: ' + json(own))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId, own }
}
async function previewDelete(tb, projectId) {
  return (await tb.ok(TOOL.project, { action: PROJECT.action.delete, id: projectId })).preview
}

pruneRow('L00-TB-5', 'closed-task cap prune', 'a Project deletion whose close reaches the closed-task cap (prune runs in the same commit) still completes under its deletion claim: the task is dropped, its closing marker clears, and the oldest closed task is pruned while the project task remains', async (tb) => {
  // Reach the closed-task cap (2) before the deletion so the project task's close triggers prune in its own commit.
  const old1 = await closedTask(tb, 'l00 prune oldest', STATUS.done)
  const old2 = await closedTask(tb, 'l00 prune second', STATUS.done)
  const atCap = await closedIdsNow(tb)
  assert.deepEqual(atCap, [old1, old2], 'precondition: the closed cap is reached (2 closed tasks kept): ' + json(atCap))
  const project = await tb.createProject(FIXTURE.name('l00 prune project'))
  const t = await ownTask(tb, 'l00 prune project task', project.id)
  await tb.quiet()
  const preview = await previewDelete(tb, project.id)
  const out = await tb.project({ action: PROJECT.action.delete, id: project.id, confirm_token: preview.confirm_token })
  assert.equal(out?.ok, true, 'the Project deletion completes under its claim with prune in the same commit: ' + json(out))
  assert.ok(Array.isArray(out.deleted?.task_ids) && out.deleted.task_ids.includes(t.id), 'the receipt names the closed project task: ' + json(out.deleted))
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], 'the project task is dropped and unbound: ' + json(after))
  assert.deepEqual([(await standingOf(tb, t.id))?.open, (await standingOf(tb, t.id))?.closing === true], [false, false], 'the project task standing is closed, not closing')
  assert.ok(noWholeClosing(await tb.storedBoard(), t.id), 'the early closing marker was cleared by the completed close')
  const closed = await closedIdsNow(tb)
  assert.equal(closed.length, CAP, 'the closed cap holds exactly ' + CAP + ' closed tasks: ' + json(closed))
  assert.ok(closed.includes(t.id), 'the newly closed project task survives prune: ' + json(closed))
  assert.ok(!closed.includes(old1), 'the oldest closed task was pruned in the same commit: ' + json(closed))
})

pruneRow('L00-TB-6', 'deletion claim rollback', 'a Project deletion whose close is refused by core\'s withdrawTask (closed-task cap reached too) fails without leaving the task closing: standing returns open true / closing false, no whole-task marker remains and no session stops; once core recovers the deletion retry completes and drops the task', async (tb) => {
  const old1 = await closedTask(tb, 'l00 rollback oldest', STATUS.done)
  const old2 = await closedTask(tb, 'l00 rollback second', STATUS.done)
  const project = await tb.createProject(FIXTURE.name('l00 rollback project'))
  const t = await ownTask(tb, 'l00 rollback project task', project.id)
  await tb.quiet()
  const preview = await previewDelete(tb, project.id)
  const bridgeFrom = await tb.call('coreBridgeCount')
  await tb.call('c07Set', { answer: { kind: C.answer.refuse, code: C.coreCode.notOwned } })
  let refused
  try {
    refused = await tb.project({ action: PROJECT.action.delete, id: project.id, confirm_token: preview.confirm_token })
  } finally { await tb.call('c07Reset') }
  assert.notEqual(refused?.ok, true, 'the Project deletion confirm is refused while core refuses the withdrawal: ' + json(refused))
  await tb.quiet()
  const afterRefusal = await tb.task(t.id)
  assert.deepEqual([afterRefusal.status, afterRefusal.sessions.map((x) => x.bindingId)], [STATUS.inProgress, [t.bindingId]], 'the task remains open and bound after the refused close: ' + json(afterRefusal))
  const standing = await standingOf(tb, t.id)
  assert.deepEqual([standing?.open, standing?.closing === true], [true, false], 'rollback under the deletion claim cleared the early closing state: ' + json(standing))
  assert.ok(noWholeClosing(await tb.storedBoard(), t.id), 'no whole-task closing marker remains after the refused deletion close: ' + json((await tb.storedBoard())?.closing))
  assert.deepEqual(await sessionOps(tb, bridgeFrom, t.s), [], 'no session was stopped by the refused close')
  assert.ok((await tb.projects()).has(project.id), 'the Project remains after the refused deletion')

  let retried = await tb.project({ action: PROJECT.action.delete, id: project.id, confirm_token: preview.confirm_token })
  if (retried?.ok !== true) {
    const fresh = await previewDelete(tb, project.id)
    retried = await tb.project({ action: PROJECT.action.delete, id: project.id, confirm_token: fresh.confirm_token })
  }
  assert.equal(retried?.ok, true, 'the resumed/retried deletion completes after core recovers: ' + json(retried))
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.sessions], [STATUS.dropped, []], 'the task is dropped and unbound by the retried deletion: ' + json(after))
  assert.ok(!(await tb.projects()).has(project.id), 'the Project is removed')
  const closed = await closedIdsNow(tb)
  assert.ok(closed.length <= CAP && closed.includes(t.id), 'the closed cap holds the retried task and at most ' + CAP + ': ' + json(closed))
  assert.ok(![old1, old2].every((id) => closed.includes(id)), 'prune ran on the retried close: ' + json(closed))
})
