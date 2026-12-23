// Round 7 (2026-12-23): the review of 157645dbb, board side, written from the required behaviour. T4 a start notice withdrawn by an
// archive is given again; T5 what a first turn ended with during a failed deletion is recorded at once; T6 facts of a Project that was
// archived a while go right after its start; Row 2 a refused start of an archived Project writes nothing;
// Row 3 whether a Project can be archived while its start settles.
// World: ./ps1-worker/world.mjs; fixtures and readers: ./ps1-worker/unstarted.mjs.
// Techniques: state transition (archived <-> open -> started), decision table (how the turn ended). A never started Project has no session, so nothing can archive it.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { BRIEF, CODE, ROUTE, X, XT, created, deliverable, failFirst, heldDeletion, led, project, reread, start, standing, stir, toMain, toProject, unstarted } from './ps1-worker/unstarted.mjs'
import { P, accepted, clone, json, until, world } from './ps1-worker/world.mjs'

const PS = TB2A.session.status
/** After a start its waiting facts arrive well before the board's first retry. */
const SOON_MS = 2_000
/** A world whose Project X is archived while w.archive(true). */
async function archivable(t, doc) {
  let now = false
  const w = await world(t, { doc, member: (core) => ({ ...core, projectSessions: { ...core.projectSessions, archived: (id) => now && id === X } }) })
  w.archive = async (on) => { now = on; await stir(w) }
  return w
}

for (const [what, doc, ask] of [
  ['a task that needs its manager', () => unstarted(PS.startFailed), async () => {}],
  ['a worker\'s event core holds', () => unstarted(PS.startFailed, { waiting: false }), async (w) => accepted(await w.port().projectWaiting({ projectId: X }))],
]) {
  test('T4 the unread start notice of a Project that failed to start was withdrawn by its archive; unarchived, ' + what + ' tells main once', async (t) => {
    const w = await archivable(t, doc())
    await ask(w)
    await until(() => toMain(w).length > 0, 'the first notice')
    await w.archive(true)
    await ask(w)
    await stir(w)
    assert.deepEqual(deliverable(w).map((r) => r.summary), [], 'withdrawn, and none while archived')
    await w.archive(false)
    for (let i = 0; i < 3; i += 1) { await ask(w); await stir(w) }
    const got = []
    for (let i = 0; i < 3; i += 1) got.push(...(await w.projectTurn(P.default)).filter((r) => r.text.includes(X)))
    assert.equal(got.length, 1, json(got.map((r) => r.text)))
  })
}

for (const [label, ends, expected] of [
  ['completed', (w, id) => w.projectTurn(id), [PS.active, undefined]],
  ['ended with an error', (w, id) => failFirst(w, id), [PS.startFailed, CODE]],
  ['completed and the next ended with an error', async (w, id) => { await w.projectTurn(id); await failFirst(w, id) }, [PS.active, undefined]],
]) {
  test('T5 a Project\'s first turn ' + label + ' while its deletion ran; when the deletion fails the record is right at once, with no other board write, and stays so over a restart', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    const held = await heldDeletion(w, id)
    await ends(w, id)
    assert.equal((await held.fail()).ok, false, 'precondition: the deletion failed')
    const settled = clone(w.doc())
    const record = settled.projects.find((p) => p.id === id)
    assert.deepEqual(standing(w, id), expected)
    assert.equal(record.firstTurn, expected[0] === PS.active ? undefined : 'failed')
    const later = await world(t, { doc: settled })
    await stir(later)
    assert.deepEqual(standing(later, id), expected, 'after a restart')
    if (expected[0] !== PS.active) return
    await failFirst(later, id)
    assert.deepEqual(standing(later, id), expected, 'it had its first turn: a later error is no failed start')
  })
}

test('T6 a start-failed Project archived for a while with something waiting: nothing is tried meanwhile; unarchived and started, it is delivered within ' + SOON_MS + ' ms', async (t) => {
  const w = await archivable(t, unstarted(PS.startFailed))
  const tried = () => w.queueCalls.enqueueForProject.filter((call) => call.projectId === X).length
  await w.archive(true)
  for (let i = 0; i < 4; i += 1) await reread(w)
  assert.equal(tried(), 0, 'nothing tried while archived')
  await w.archive(false)
  assert.equal(tried(), 0, 'nor before the start')
  accepted(await start(w))
  await until(() => toProject(w).some((r) => r.wake && json(r).includes(XT)), 'delivered soon', SOON_MS)
})

for (const [who, starts] of [['main', (w) => start(w)], ['the owner', (w) => w.ownerPost(ROUTE.start, { projectId: X })]]) {
  test('R7-2 ' + who + '\'s start of an archived start-failed Project is refused and its record, first turn included, is unchanged', async (t) => {
    const w = await archivable(t, unstarted(PS.startFailed, { waiting: false }))
    await w.archive(true)
    const before = json(project(w))
    const ensures = w.projectCalls.ensure.length
    assert.equal((await starts(w))?.ok, false)
    await w.settle(12)
    assert.equal(json(project(w)), before)
    assert.equal(w.projectCalls.ensure.length, ensures, 'core was not asked')
  })
}

/** From now on core's ensure waits: before it did anything (first) or with its answer alone. Answers {entered, release}. */
function holdEnsure(w, { first }) {
  const member = w.core.instance.projectSessions
  const { ensure } = member
  const entered = Promise.withResolvers()
  const gate = Promise.withResolvers()
  member.ensure = async (request) => {
    const answer = first ? undefined : await ensure(request)
    entered.resolve(request.projectId)
    await gate.promise
    return first ? ensure(request) : answer
  }
  return { entered: entered.promise, release: () => { gate.resolve(); member.ensure = ensure } }
}
const ARCHIVE = '/api/fishball-taskboard/project/archive'

test('R7-3a a Project that is active already can be archived while its start is still settling', async (t) => {
  const w = await led(t)
  w.planEnsure(() => ({ admitted: true, briefAdmitted: true }))
  const held = holdEnsure(w, { first: false })
  const creating = w.manage(P.default, TB2A.tool.project, { action: 'create', name: 'fbtest settling', parent_project_id: P.own, ...BRIEF })
  const id = await held.entered
  await w.settle(12)
  assert.equal(standing(w, id)[0], PS.active, 'precondition: active before core answered')
  const before = w.projectCalls.archive.length
  accepted(await w.ownerPost(ARCHIVE, { projectId: id }), 'archived')
  assert.equal(w.projectCalls.archive.length, before + 1, 'by core')
  held.release()
  await creating
})

test('R7-3b a Project that failed to start cannot be archived while it is being started: refused, core not asked, and the start goes on', async (t) => {
  const w = await world(t, { doc: unstarted(PS.startFailed, { waiting: false }) })
  const held = holdEnsure(w, { first: true })
  const starting = start(w)
  assert.equal(await held.entered, X)
  const [record, before] = [json(project(w)), w.projectCalls.archive.length]
  assert.equal((await w.ownerPost(ARCHIVE, { projectId: X }))?.ok, false)
  assert.deepEqual([json(project(w)), w.projectCalls.archive.length], [record, before])
  held.release()
  accepted(await starting, 'the start')
  await w.settle(12)
  assert.equal(standing(w, X)[0], PS.active)
})
