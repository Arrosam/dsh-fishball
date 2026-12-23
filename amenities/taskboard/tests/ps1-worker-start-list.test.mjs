// What main is told of a Project that needs a start comes to it once (live finding, 2026-12-24), written from the rule alone: while the
// start notice still waits to be read, main's live board does not list the Project (projectsToStart), or main would report it twice.
// However that notice ends, and when there is none, the Project is listed: it is never hidden for good.
// World: ./ps1-worker/world.mjs; fixtures and readers: ./ps1-worker/unstarted.mjs.
// Techniques: state transition (waiting -> each end of a notice), EP (no notice at all, older records), BVA (three notices, three
// redeliveries).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { BRIEF, CODE, ROUTE, SEEDED, X, X_NAME, created, deliverable, failFirst, heldDeletion, led, project, reread, start, stir, toMain, toStart, unstarted } from './ps1-worker/unstarted.mjs'
import { P, accepted, clone, next, until, world } from './ps1-worker/world.mjs'

const PS = TB2A.session.status
const MOST = 3
const listed = async (w, id) => (await toStart(w)).filter((entry) => entry.projectId === id).map(({ code }) => code)
/** A Project whose first turn failed and whose notice waits for main. */
async function waiting(t, options) {
  const w = await led(t, options)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  assert.equal(deliverable(w, id).length, 1, 'precondition: a notice waits')
  return { w, id }
}

test('LIST-1 while its start notice waits a failed Project is not on main\'s live board, over board changes and re-attaches; the turn that reads the notice puts it there, until it is started', async (t) => {
  const { w, id } = await waiting(t)
  assert.deepEqual(await listed(w, id), [], 'the notice waits')
  await reread(w)
  assert.deepEqual([await listed(w, id), deliverable(w, id).length], [[], 1], 'still')
  assert.equal((await w.projectTurn(P.default)).filter((r) => r.wake && r.text.includes(id)).length, 1, 'precondition: read')
  assert.deepEqual(await listed(w, id), [CODE])
  await reread(w)
  assert.deepEqual(await listed(w, id), [CODE], 'for as long as it needs a start')
  accepted(await start(w, {}, id))
  assert.deepEqual(await listed(w, id), [])
})

test('LIST-2 it failed again after a retry: hidden again until the new notice is read; the older notice read or withdrawn late does not bring it back early', async (t) => {
  const { w, id } = await waiting(t)
  const [old] = toMain(w, id)
  accepted(await start(w, {}, id))
  await failFirst(w, id, { error: true, errorCode: 'FBTEST_SECOND' })
  assert.deepEqual(await listed(w, id), [])
  for (const outcome of ['dismissed', 'admitted']) {
    await w.io.view().settle(old, outcome)
    await w.settle(12)
    assert.deepEqual(await listed(w, id), [], 'the old one ' + outcome)
  }
  await w.projectTurn(P.default)
  assert.deepEqual(await listed(w, id), ['FBTEST_SECOND'])
})

test('LIST-3 the notice was dropped with a failed turn of main: it is not given again, so the Project is listed', async (t) => {
  const { w, id } = await waiting(t)
  await w.drop(deliverable(w, id), { failed: true })
  await stir(w)
  assert.deepEqual([deliverable(w, id).length, await listed(w, id)], [0, [CODE]])
})

test('LIST-4 taken by turns of main that were stopped before it was read: hidden while it is given again, listed once it cannot be', async (t) => {
  const { w, id } = await waiting(t)
  for (let i = 0; i < MOST; i += 1) {
    await w.drop(deliverable(w, id))
    await stir(w)
    assert.deepEqual([deliverable(w, id).length, await listed(w, id)], [1, []], 'given again, ' + (i + 1))
  }
  await w.drop(deliverable(w, id))
  await stir(w)
  assert.deepEqual([deliverable(w, id).length, await listed(w, id)], [0, [CODE]], 'not again')
})

test('LIST-5 after the third notice in a row none is given: a Project that fails once more is listed at once', async (t) => {
  const { w, id } = await waiting(t)
  for (let i = 0; i < MOST; i += 1) {
    assert.deepEqual(await listed(w, id), [], 'notice ' + (i + 1) + ' waits')
    await w.projectTurn(P.default)
    accepted(await start(w, {}, id))
    await failFirst(w, id)
  }
  assert.deepEqual([deliverable(w, id).length, await listed(w, id)], [0, [CODE]])
})

test('LIST-6 a start that failed in main\'s own call gives no notice: listed at once; hidden while the notice brought by something waiting is unread', async (t) => {
  const w = await led(t)
  w.planEnsure(() => ({ reject: CODE }))
  const { id } = (await w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('refused'), parent_project_id: P.own, ...BRIEF })).project
  await stir(w)
  assert.deepEqual([toMain(w, id).length, await listed(w, id)], [0, [CODE]])
  accepted(await w.port().projectWaiting({ projectId: id }))
  await stir(w)
  assert.deepEqual([deliverable(w, id).length, await listed(w, id)], [1, []])
  await w.projectTurn(P.default)
  assert.deepEqual(await listed(w, id), [CODE])
})

for (const waits of [false, true]) {
  test('LIST-7 archived while the notice waited, unarchived by DSH itself, ' + (waits ? 'something waiting for it: told again, hidden until that is read' : 'nothing waiting: no notice, so it is listed'), async (t) => {
    const { w, id } = await waiting(t)
    w.archiveProject(id)
    await reread(w)
    assert.deepEqual([deliverable(w, id).length, await listed(w, id)], [0, []], 'archived: neither')
    w.state.archivedProjects.delete(id)
    await reread(w)
    assert.deepEqual([deliverable(w, id).length, await listed(w, id)], [0, [CODE]])
    if (!waits) return
    accepted(await w.port().projectWaiting({ projectId: id }))
    await stir(w)
    assert.deepEqual([deliverable(w, id).length, await listed(w, id)], [1, []])
    await w.projectTurn(P.default)
    assert.deepEqual(await listed(w, id), [CODE])
  })
}

test('LIST-8 its deletion began while the notice waited, and failed: main has the notice still, or the Project is listed; once read it is listed', async (t) => {
  const { w, id } = await waiting(t)
  const held = await heldDeletion(w, id)
  await stir(w)
  assert.equal((await held.fail()).ok, false, 'precondition')
  await reread(w)
  assert.equal(deliverable(w, id).length + (await listed(w, id)).length, 1, 'one of the two')
  await w.projectTurn(P.default)
  assert.deepEqual(await listed(w, id), [CODE])
})

for (const [label, ends, shown] of [
  ['still waits in core\'s queue: hidden until it is read', async () => {}, []],
  ['had been read: listed', (w) => w.projectTurn(P.default), [CODE]],
  ['had been dropped with a failed turn: listed', (w, id) => w.drop(deliverable(w, id), { failed: true }), [CODE]],
]) {
  test('LIST-9 Fishball started again; the notice ' + label, async (t) => {
    const { w: first, id } = await waiting(t)
    await ends(first, id)
    // Core's queue outlives a restart, this fake's does not: what waited there is carried over.
    const queue = first.io.project.filter((r) => r.handed === null).map(clone)
    const w = await world(t, { doc: clone(first.doc()) })
    w.io.project.unshift(...queue)
    await reread(w)
    assert.deepEqual(await listed(w, id), shown)
    await w.projectTurn(P.default)
    assert.deepEqual(await listed(w, id), [CODE])
  })
}

test('LIST-10 records of an earlier build, which did not note whether the notice was read, are listed as before: a failed Project, and a never started one main was told of', async (t) => {
  for (const [status, more, entry] of [
    [PS.startFailed, { startTold: 1 }, { projectId: X, name: X_NAME, code: SEEDED }],
    ['legacy', { startTold: 1 }, { projectId: X, name: X_NAME }],
  ]) {
    const doc = unstarted(status, { waiting: false })
    Object.assign(doc.projects.find((p) => p.id === X), more, { startNotice: { noticeId: 'project-start:' + X + ':fbtest-earlier' } })
    const w = await world(t, { doc })
    await stir(w)
    assert.deepEqual(await toStart(w), [entry], status)
  }
})

test('LIST-11 a never started Project: not listed before main was told, nor while that notice waits; listed once it was read or dropped with a failed turn', async (t) => {
  for (const failed of [false, true]) {
    const w = await world(t, { doc: unstarted('legacy', { waiting: false }) })
    await stir(w)
    assert.deepEqual(await toStart(w), [], 'main was not told')
    accepted(await w.port().projectWaiting({ projectId: X }))
    await until(() => deliverable(w).length > 0, 'the notice')
    await stir(w)
    assert.deepEqual(await toStart(w), [], 'the notice waits')
    if (failed) await w.drop(deliverable(w), { failed: true })
    else await w.projectTurn(P.default)
    assert.deepEqual(await toStart(w), [{ projectId: X, name: X_NAME }])
    w.planEnsure(() => ({ reject: CODE }))
    await w.ownerPost(ROUTE.start, { projectId: X, ...BRIEF })
    await w.settle(12)
    assert.deepEqual([project(w).projectSessionStatus, deliverable(w).length, await toStart(w)], [PS.startFailed, 1, []], 'its start failed: hidden until that notice is read')
    await w.projectTurn(P.default)
    assert.deepEqual(await listed(w, X), [CODE])
  }
})
