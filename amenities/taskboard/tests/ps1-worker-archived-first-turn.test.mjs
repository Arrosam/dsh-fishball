// A Project archived during its first turn (live check, 2026-12-24), written from the rule alone. Archiving cancels that turn and writes
// nothing; unarchived without an instruction, the Project has failed to start (project-first-turn-archived): its page offers Retry
// start, main is told once, and nothing runs by itself. A retry goes on in the same session, without a second brief.
// World: ./ps1-worker/world.mjs; fixtures and readers: ./ps1-worker/unstarted.mjs.
// Techniques: state transition (first turn -> archived -> open -> retried -> completed), decision table (what the Project had done x how
// it was unarchived), EP (root, descendant, never archived), BVA (three notices).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { BRIEF, CODE, ROUTE, created, deliverable, ensures, failFirst, led, occurrences, pageEntry, project, reread, shown, standing, start, stir, toMain, toProject } from './ps1-worker/unstarted.mjs'
import { P, W1, accepted, clone, json, next, world } from './ps1-worker/world.mjs'

const PS = TB2A.session.status
const O = W1.outcome
const LOST = 'project-first-turn-archived'
const MOST = 3
const ARCHIVE = '/api/fishball-taskboard/project/archive'
const UNARCHIVE = '/api/fishball-taskboard/project/unarchive'
const FAILED = Object.freeze([PS.startFailed, LOST])
const RUNS = Object.freeze([PS.active, undefined])
const RETRIES = Object.freeze({ 'main\'s start': (w, id) => start(w, {}, id), 'the owner\'s Retry start': (w, id) => w.ownerPost(ROUTE.start, { projectId: id }) })
const goOns = (w, id) => toProject(w, id).filter((r) => r.wake)
/** The owner archives the Project; its running turn, if any, ends cancelled. */
async function archive(w, id, running = [id]) {
  accepted(await w.ownerPost(ARCHIVE, { projectId: id }), 'archive')
  for (const each of running) await w.projectTurn(each, O.stopped)
  await w.settle(12)
}
const unarchive = async (w, id, more = {}) => { const out = await w.ownerPost(UNARCHIVE, { projectId: id, ...more }); await w.settle(12); return out }
async function child(w, parent) {
  const out = accepted(await w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('child'), parent_project_id: parent, ...BRIEF }), 'child')
  return out.project.id
}

for (const admitted of [false, true]) for (const [who, retry] of Object.entries(RETRIES)) {
  test('AF-1 archived in its first turn (brief ' + (admitted ? '' : 'not ') + 'taken in): archiving writes nothing; unarchived it is start-failed with its reason, main is told once and nothing runs; ' + who + ' goes on in the same session, and a completed turn ends it for good', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted })
    const { projectSessionId: session, brief } = project(w, id)
    const record = json(project(w, id))
    await archive(w, id)
    assert.equal(json(project(w, id)), record, 'archiving writes nothing')
    const before = ensures(w, id).length
    accepted(await unarchive(w, id), 'unarchive')
    assert.deepEqual(standing(w, id), FAILED)
    const entry = await pageEntry(w, id)
    assert.deepEqual([entry.projectSessionStatus, entry.startError, entry.archived], [PS.startFailed, LOST, false], 'the page')
    await reread(w)
    assert.deepEqual([ensures(w, id).length - before, toProject(w, id).length], [0, 0], 'nothing runs by itself')
    const later = await world(t, { doc: clone(w.doc()) })
    await reread(later)
    assert.deepEqual([ensures(later, id).length, toProject(later, id).length, standing(later, id)], [0, 0, FAILED], 'nor after a restart')
    assert.equal(occurrences([w, later], id), 1, 'told once')
    assert.ok(shown(w, toMain(w, id)[0]).includes(LOST), shown(w, toMain(w, id)[0]))
    accepted(await retry(w, id), 'the retry')
    await w.settle(12)
    assert.deepEqual([ensures(w, id).length - before, project(w, id).projectSessionId], [1, session])
    assert.deepEqual(project(w, id).brief, brief)
    assert.deepEqual(deliverable(w, id).map((r) => r.summary), [], 'main\'s unread notice is withdrawn')
    const told = goOns(w, id)
    assert.equal(told.length, admitted ? 1 : 0, 'told to go on, when the brief is there already')
    if (admitted) assert.match(shown(w, told[0]), /^Your first turn did not finish, /)
    await w.projectTurn(id)
    await w.settle(12)
    assert.deepEqual(standing(w, id), RUNS)
    await archive(w, id)
    accepted(await unarchive(w, id))
    assert.deepEqual(standing(w, id), RUNS, 'archived again later, it has had its first turn')
    assert.equal(occurrences([w], id), 1)
  })
}

test('AF-2 archived while its retried first turn ran: start-failed again, told once more', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  await w.projectTurn(P.default)
  accepted(await start(w, {}, id))
  await archive(w, id)
  accepted(await unarchive(w, id))
  await reread(w)
  assert.deepEqual(standing(w, id), FAILED)
  assert.equal(occurrences([w], id), 2)
  assert.deepEqual(deliverable(w, id).map((r) => shown(w, r).includes(LOST)), [true])
})

test('AF-3 archived along with its parent: each Project that had not completed its first turn is start-failed, told once each; the others are unchanged', async (t) => {
  const w = await led(t)
  const root = await created(w, { admitted: true })
  const [first, second, worked] = [await child(w, root), await child(w, root), await child(w, root)]
  await w.projectTurn(worked)
  await w.settle(12)
  const before = json(project(w, worked))
  await archive(w, root, [root, first, second])
  accepted(await unarchive(w, root))
  await reread(w)
  assert.deepEqual([root, first, second].map((id) => standing(w, id)), [FAILED, FAILED, FAILED])
  assert.deepEqual([root, first, second, worked].map((id) => occurrences([w], id)), [1, 1, 1, 0])
  assert.equal(json(project(w, worked)), before)
})

test('AF-4 the owner unarchives with an instruction: that Project runs and is no failed start; one archived along with it is', async (t) => {
  const w = await led(t)
  const root = await created(w, { admitted: true })
  const below = await child(w, root)
  await archive(w, root, [root, below])
  accepted(await unarchive(w, root, { instruction: 'fbtest go on with this' }))
  assert.deepEqual([standing(w, root), standing(w, below)], [RUNS, FAILED])
  assert.deepEqual([occurrences([w], root), occurrences([w], below)], [0, 1])
  await failFirst(w, root)
  assert.deepEqual(standing(w, root), [PS.startFailed, CODE], 'its first turn still counts: an error is a failed start')
})

for (const [label, prepare] of Object.entries({
  'has completed a turn': async (w, id) => { await w.projectTurn(id) },
  'had failed to start, main having read it': async (w, id) => { await failFirst(w, id); await w.projectTurn(P.default) },
  'is from before this version': null,
})) {
  test('AF-5 a Project that ' + label + ' is archived and unarchived: its record is unchanged and nobody is told', async (t) => {
    const w = await led(t)
    const id = prepare === null ? P.child : await created(w, { admitted: true })
    await prepare?.(w, id)
    await w.settle(12)
    const [record, told] = [json(project(w, id)), occurrences([w], id)]
    await archive(w, id, [])
    accepted(await unarchive(w, id))
    await reread(w)
    assert.deepEqual([json(project(w, id)), occurrences([w], id)], [record, told])
  })
}

for (const [label, answer] of Object.entries({ refuses: async () => ({ ok: false, code: 'fbtest-refused' }), fails: async () => { throw Object.assign(new Error('fbtest'), { code: 'fbtest-failed' }) } })) {
  test('AF-6 an unarchive that core ' + label + ' changes no record and tells nobody; the next one that succeeds does', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    await archive(w, id)
    const record = json(project(w, id))
    const member = w.core.instance.projectSessions
    const { unarchive: real } = member
    member.unarchive = answer
    assert.equal((await unarchive(w, id))?.ok, false)
    await stir(w)
    assert.deepEqual([json(project(w, id)), occurrences([w], id)], [record, 0])
    member.unarchive = real
    accepted(await unarchive(w, id))
    assert.deepEqual([standing(w, id), occurrences([w], id)], [FAILED, 1])
  })
}

test('AF-7 archived in its first turn again and again, main starting it each time: main is told ' + MOST + ' times in a row at most, the page keeps the reason', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  for (let i = 0; i < MOST + 2; i += 1) {
    await archive(w, id)
    accepted(await unarchive(w, id))
    await w.projectTurn(P.default)
    assert.deepEqual(standing(w, id), FAILED, 'round ' + i)
    if (i <= MOST) accepted(await start(w, {}, id))
  }
  assert.equal(occurrences([w], id), MOST)
})

test('AF-8 a Project that was not archived is not taken for one whose first turn an archive ended: an unarchive of it, or of its parent, while its first turn runs changes nothing of it', async (t) => {
  const w = await led(t)
  const alone = await created(w, { admitted: true })
  const root = await created(w, { admitted: true })
  await w.projectTurn(root)
  const below = await child(w, root)
  // Archived together; the child was unarchived and started again on its own, and works while its parent is unarchived.
  await archive(w, root, [below])
  accepted(await unarchive(w, below), 'the child alone')
  accepted(await start(w, {}, below))
  await w.settle(12)
  const before = [alone, below].map((id) => [json(project(w, id)), occurrences([w], id)])
  await unarchive(w, alone)
  accepted(await unarchive(w, root))
  await reread(w)
  assert.deepEqual([alone, below].map((id) => [json(project(w, id)), occurrences([w], id)]), before)
})
