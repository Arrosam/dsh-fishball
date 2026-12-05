// R3 P2 (the review of 2026-12-06; TBP3 §1: taskboard_update sets a task's procedure only "before the task ever had a
// binding", else PROCEDURE_STARTED): having been attached is a fact of the task, not of the board's bounded history of
// closed bindings (BINDING_HISTORY), so neither Drop / Reopen nor that history's pruning lets a once-staffed task
// replace or erase its procedure snapshot. This file has its own world so the staffed task's binding is the board's
// first, hence the oldest one pruned. Techniques: BVA (200 and 201 closed bindings), ST (staffed → dropped → reopened
// todo → history full → pruned), EP (once staffed vs never attached). No implementation file was read.
import assert from 'node:assert/strict'
import { BINDING_HISTORY, FIXTURE, PROCEDURE, ROUTE, STATUS, STORE, TARGET, TOOL } from './system/constants.mjs'
import { refusedWith, row, worker } from './system/cases.mjs'
import { bodyOf as ownerBodyOf, drop, reopen, reopenBodyOf } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { bodyOf, createProcedure, procedureTask, staff } from './system/procedures.mjs'

const world = sharedWorld('tb-procedure-history')
/** BVA: the history holds exactly its size, then one more binding closes than it holds. */
const CHECKPOINTS = Object.freeze([BINDING_HISTORY.closedBindings, BINDING_HISTORY.closedBindings + 1])
/** Test data: the library procedure a task starts from and the one it would be replaced with (one step each). */
const SPEC = Object.freeze({ start: Object.freeze([['A']]), other: Object.freeze([['B']]) })

/** The stored board's bindings (C §2 Binding; harness observation of the storage unit). */
async function storedBindings(tb) {
  const raw = await tb.call('storageUnit', { domain: STORE.domain })
  return raw === null ? [] : JSON.parse(raw).global?.bindings ?? []
}
/** Closes one more binding: attaches `s` to `filler` and detaches it. */
async function closeOne(tb, filler, s) {
  const { bindingId } = await tb.attach(filler, s, TARGET.a.targetId)
  await tb.ok(TOOL.detach, { taskId: filler, bindingId })
}
/** taskboard_update of the task's procedure: `next` a library ID, or null to remove it. */
const setProcedure = (tb, id, next) => tb.tool(TOOL.update, { id, procedure: next })
/** Two library procedures: the one tasks start from and its replacement. */
const libraryOf = async (tb) => ({ start: await createProcedure(tb, bodyOf('history start', SPEC.start)), other: await createProcedure(tb, bodyOf('history other', SPEC.other)) })

row(world, 'R3-P2-never-attached:', 'once staffed', 'a procedure task staffed once, dropped and reopened to todo: at 200 and at 201 closed bindings on the board (the second prunes its binding from the history), replacing its procedure and removing it are each PROCEDURE_STARTED and change nothing', async (tb) => {
  const lib = await libraryOf(tb)
  const id = await procedureTask(tb, 'once staffed', lib.start.id)
  const { bindingId } = await staff(tb, id, 'A')
  assert.equal((await drop(tb, await ownerBodyOf(tb, id))).status, ROUTE.status.ok, 'precondition: the owner drops the task')
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok, 'precondition: the owner reopens it')
  let closed = (await storedBindings(tb)).filter((b) => b.endedAt).length
  assert.deepEqual([closed, (await tb.task(id)).status], [1, STATUS.todo], 'precondition: its one closed binding is the board\'s first')
  const [filler, s] = [await tb.addOne(FIXTURE.title('history filler')), await worker(tb)]
  for (const checkpoint of CHECKPOINTS) {
    for (; closed < checkpoint; closed += 1) await closeOne(tb, filler, s)
    const kept = (await storedBindings(tb)).some((b) => b.bindingId === bindingId)
    assert.equal(kept, checkpoint <= BINDING_HISTORY.closedBindings, 'precondition at ' + checkpoint + ': the history ' + (kept ? 'keeps' : 'pruned') + ' the staffed binding')
    for (const next of [lib.other.id, null]) {
      const before = await tb.task(id)
      refusedWith(await setProcedure(tb, id, next), PROCEDURE.code.started)
      const after = await tb.task(id)
      assert.deepEqual([after.version, after.procedure], [before.version, before.procedure], checkpoint + ' closed, procedure ' + json(next) + ': unchanged')
    }
  }
})
row(world, 'R3-P2-never-attached:', 'never attached', 'contrast, with the history past its size: a procedure todo task that never had a binding may still replace its procedure and remove it', async (tb) => {
  const lib = await libraryOf(tb)
  assert.ok((await storedBindings(tb)).filter((b) => b.endedAt).length >= BINDING_HISTORY.closedBindings, 'precondition: the history is full')
  const id = await procedureTask(tb, 'never attached', lib.start.id)
  await tb.ok(TOOL.update, { id, procedure: lib.other.id })
  assert.equal((await tb.task(id)).procedure?.source?.id, lib.other.id)
  await tb.ok(TOOL.update, { id, procedure: null })
  assert.equal((await tb.task(id)).procedure ?? null, null)
})
