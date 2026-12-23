// A Project archived during its first turn (live check, 2026-12-24), written from the rule alone. Archiving, by the board or by DSH itself,
// cancels that turn; when its end arrives, or at the latest before core unarchives it without an instruction, the Project is recorded as
// failed to start (project-first-turn-archived). Main is not told while it is archived, once afterwards; the page offers Retry start and
// nothing runs by itself, wherever Fishball stops on the way. A retry goes on in the same session, without a second brief.
// World: ./ps1-worker/world.mjs; fixtures and readers: ./ps1-worker/unstarted.mjs.
// Techniques: state transition (first turn -> archived -> open -> retried -> completed), decision table (what the Project had done x how
// it was unarchived), EP (root, descendant, never archived), BVA (three notices).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, evaluateContexts } from './tb2a/world.mjs'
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
/** The owner archives the Project; core reports the end of each running turn, cancelled (none: Fishball stopped before it heard of it). */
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
  test('AF-1 archived in its first turn (brief ' + (admitted ? '' : 'not ') + 'taken in): start-failed with its reason once that turn ends, main not told while it is archived; unarchived main is told once and nothing runs; ' + who + ' goes on in the same session, and a completed turn ends it for good', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted })
    const { projectSessionId: session, brief } = project(w, id)
    await archive(w, id)
    await reread(w)
    assert.deepEqual([standing(w, id), occurrences([w], id)], [FAILED, 0], 'archived')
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
  test('AF-6 (updated, 2026-12-24) an unarchive that core ' + label + ': still archived, its lost first turn may be recorded already, nobody is told; the next one that succeeds tells main once', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    await archive(w, id)
    const member = w.core.instance.projectSessions
    const { unarchive: real } = member
    member.unarchive = answer
    for (let n = 0; n < 2; n += 1) {
      assert.equal((await unarchive(w, id))?.ok, false)
      await reread(w)
      assert.deepEqual([(await pageEntry(w, id)).archived, occurrences([w], id)], [true, 0], 'try ' + n)
    }
    member.unarchive = real
    accepted(await unarchive(w, id))
    await reread(w)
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

// --------------------------------------------------------- Fishball stops, or the board cannot write, on the way

const toStart = async (w) => {
  const found = evaluateContexts(await w.infoOf(P.default)).map((c) => c.text).join('\n').match(/\{"watching".*\}/)
  return (found ? JSON.parse(found[0]).projectsToStart : undefined) ?? []
}
/** Fishball started again over doc; archived: whether core still has Project id archived then. */
async function restarted(t, doc, id, archived) {
  let now = archived
  const w = await world(t, { doc: clone(doc), member: (core) => ({
    ...core,
    projectSessions: { ...core.projectSessions, archived: (projectId) => now && projectId === id, async unarchive(request) { const out = await core.projectSessions.unarchive(request); now = false; return out } },
  }) })
  await reread(w)
  return w
}
/** What a Project left so must be like: failed to start, on main's live board, not run by itself; a retry goes on where it was. */
async function recovers(w, id, { session, brief }) {
  assert.deepEqual(standing(w, id), FAILED)
  assert.deepEqual([(await pageEntry(w, id)).startError, (await pageEntry(w, id)).archived], [LOST, false], 'the page')
  assert.deepEqual((await toStart(w)).map(({ projectId, code }) => [projectId, code]), [[id, LOST]], 'main\'s live board')
  assert.deepEqual([ensures(w, id).length, toProject(w, id).length], [0, 0], 'nothing runs by itself')
  w.planEnsure(() => ({ admitted: true, briefAdmitted: true }))
  accepted(await w.ownerPost(ROUTE.start, { projectId: id }), 'Retry start')
  await w.settle(12)
  assert.deepEqual(ensures(w, id).map((call) => call.request.sessionId), [session])
  assert.deepEqual(project(w, id).brief, brief)
  assert.equal(goOns(w, id).length, 1, 'told to go on, the brief is there')
  await w.projectTurn(id)
  await w.settle(12)
  assert.deepEqual([standing(w, id), await toStart(w)], [RUNS, []])
}
/** A Project archived in its first turn, whose end the board never heard of; what core's unarchive finds and leaves in the stored board. */
async function cutUnarchive(t, during = () => {}) {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  const { projectSessionId: session, brief } = project(w, id)
  await archive(w, id, [])
  const member = w.core.instance.projectSessions
  const { unarchive: real } = member
  const stored = {}
  member.unarchive = async (request) => { stored.before = clone(w.doc()); const out = await real(request); stored.after = clone(w.doc()); during(w); return out }
  return { w, id, session, brief, stored }
}

test('AF-9 Fishball stops right after core unarchived it: after the restart it has failed to start, main\'s live board lists it, nothing runs by itself, and Retry start goes on in the same session', async (t) => {
  const { w, id, stored, ...was } = await cutUnarchive(t)
  await unarchive(w, id)
  await recovers(await restarted(t, stored.after, id, false), id, was)
})

test('AF-10 the board cannot write any more right after core unarchived it: the same after a restart', async (t) => {
  const { w, id, stored: _stored, ...was } = await cutUnarchive(t, (made) => { made.domain.global.set = async () => { throw new Error('fbtest disk full') } })
  await unarchive(w, id)
  await recovers(await restarted(t, w.doc(), id, false), id, was)
})

test('AF-11 Fishball stops before core unarchived it: still archived, and nobody is told; unarchived again it has failed to start, main is told once', async (t) => {
  const { w, id, stored, ...was } = await cutUnarchive(t)
  await unarchive(w, id)
  const later = await restarted(t, stored.before, id, true)
  assert.deepEqual([standing(later, id), (await pageEntry(later, id)).archived, occurrences([later], id), await toStart(later)], [FAILED, true, 0, []])
  accepted(await unarchive(later, id))
  await reread(later)
  assert.equal(occurrences([later], id), 1)
  await recovers(later, id, was)
})

test('AF-12 the board cannot write before core is asked: the owner gets the refusal, core is not asked, nothing changed', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await archive(w, id, [])
  const [doc, asked] = [json(w.doc()), w.projectCalls.unarchive.length]
  w.domain.global.set = async () => { throw new Error('fbtest disk full') }
  const out = await unarchive(w, id)
  assert.equal(out?.ok, false)
  assert.ok(out.code, json(out))
  assert.deepEqual([w.projectCalls.unarchive.length, json(w.doc()), (await pageEntry(w, id)).archived], [asked, doc, true])
  assert.equal(occurrences([w], id), 0)
})

for (const read of [true, false]) {
  test('AF-13 archived and unarchived again after main was told, ' + (read ? 'which it had read: not told again of the same failure' : 'unread, so the archive withdrew it: told once more, and that does not count toward the ' + MOST), async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    await archive(w, id)
    accepted(await unarchive(w, id))
    if (read) await w.projectTurn(P.default)
    for (let i = 0; i < 2; i += 1) {
      await archive(w, id, [])
      await stir(w)
      assert.deepEqual(deliverable(w, id).map((r) => r.summary), [], 'none waits while it is archived')
      accepted(await unarchive(w, id))
      await reread(w)
      assert.deepEqual([standing(w, id), deliverable(w, id).length], [FAILED, read ? 0 : 1], 'round ' + i)
    }
    const given = [read ? 1 : 0]
    for (let i = 0; i < MOST + 2; i += 1) {
      given.push((await w.projectTurn(P.default)).filter((r) => r.wake && r.text.includes(id)).length)
      accepted(await start(w, {}, id))
      await failFirst(w, id)
    }
    assert.equal(given.reduce((sum, n) => sum + n, 0), MOST, 'read in all: ' + given.join(' '))
  })
}

// ------------------------------- an instruction runs the Project, also after an unarchive that did not go through

const INSTRUCTION = Object.freeze({ instruction: 'fbtest go on with this' })
const refuses = async () => ({ ok: false, code: 'fbtest-refused' })
/** Core refuses the next unarchive, asked with more. */
async function refused(w, id, more) {
  const member = w.core.instance.projectSessions
  const { unarchive: real } = member
  member.unarchive = refuses
  assert.equal((await unarchive(w, id, more))?.ok, false, 'precondition: refused')
  member.unarchive = real
}
const LEFT = Object.freeze({
  'core refused an unarchive without one': async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    await archive(w, id)
    await refused(w, id)
    return { w, id }
  },
  'Fishball stopped before core unarchived it': async (t) => {
    const { w, id, stored } = await cutUnarchive(t)
    await unarchive(w, id)
    return { w: await restarted(t, stored.before, id, true), id }
  },
})
for (const [label, leave] of Object.entries(LEFT)) for (const completes of [true, false]) {
  test('AF-14 ' + label + ', then the owner unarchives it with an instruction: it is active when core is asked, in its first turn again, and main is not told; ' + (completes ? 'a completed turn settles it' : 'a turn that ends with an error is a failed start, told once'), async (t) => {
    const { w, id } = await leave(t)
    assert.deepEqual(standing(w, id), FAILED, 'precondition: recorded')
    const member = w.core.instance.projectSessions
    const { unarchive: real } = member
    let asked
    member.unarchive = async (request) => { asked = [standing(w, id), request.instruction]; return real(request) }
    accepted(await unarchive(w, id, INSTRUCTION))
    await reread(w)
    assert.deepEqual(asked, [RUNS, INSTRUCTION.instruction], 'core resumes only an active Project')
    assert.deepEqual([standing(w, id), project(w, id).firstTurn, project(w, id).projectHandoff.state], [RUNS, 'awaited', 'admitted'])
    assert.deepEqual([occurrences([w], id), await toStart(w), ensures(w, id).length], [0, [], label.startsWith('core') ? 1 : 0], 'main is not told, no start of the board\'s own')
    if (completes) {
      await w.projectTurn(id)
      await w.settle(12)
      await failFirst(w, id)
      assert.deepEqual([standing(w, id), occurrences([w], id)], [RUNS, 0], 'a later error is no failed start')
    } else {
      await failFirst(w, id)
      await reread(w)
      assert.deepEqual([standing(w, id), occurrences([w], id)], [[PS.startFailed, CODE], 1])
    }
  })
}

test('AF-15 core refuses the unarchive with an instruction too: still archived, nobody is told; a plain one that succeeds leaves it start-failed, told once', async (t) => {
  for (const before of [false, true]) {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    await archive(w, id)
    if (before) await refused(w, id)
    await refused(w, id, INSTRUCTION)
    await reread(w)
    assert.deepEqual([(await pageEntry(w, id)).archived, occurrences([w], id)], [true, 0])
    accepted(await unarchive(w, id))
    await reread(w)
    assert.deepEqual([standing(w, id), occurrences([w], id)], [FAILED, 1], 'refused before: ' + before)
  }
})

test('AF-16 a Project that failed to start for another reason, archived and unarchived with an instruction: its record is unchanged, nobody is told again', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await failFirst(w, id)
  await w.projectTurn(P.default)
  const record = json(project(w, id))
  await archive(w, id, [])
  accepted(await unarchive(w, id, INSTRUCTION))
  await reread(w)
  assert.deepEqual([standing(w, id), json(project(w, id)), occurrences([w], id)], [[PS.startFailed, CODE], record, 1])
})

test('AF-17 an unarchive with an instruction of a Project that is not archived any more (a stale page): core delivers no instruction then, so it stays start-failed with Retry start, and main is not told again', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await archive(w, id)
  accepted(await unarchive(w, id))
  await w.projectTurn(P.default)
  const record = json(project(w, id))
  await unarchive(w, id, INSTRUCTION)
  await reread(w)
  assert.deepEqual([standing(w, id), json(project(w, id)), occurrences([w], id)], [FAILED, record, 1])
})

test('AF-18 the end of the archived first turn was lost (Fishball stopped at that moment): after the restart the record is still active; the board\'s unarchive records the failed start, main is told once', async (t) => {
  const first = await led(t)
  const id = await created(first, { admitted: true })
  await archive(first, id, [])
  assert.deepEqual(standing(first, id), RUNS, 'precondition: nothing recorded yet')
  const w = await restarted(t, first.doc(), id, true)
  assert.deepEqual([standing(w, id), occurrences([w], id)], [RUNS, 0])
  accepted(await unarchive(w, id))
  await reread(w)
  assert.deepEqual([standing(w, id), occurrences([w], id), ensures(w, id).length], [FAILED, 1, 0])
})

// ------------------------------------------------------------------------- archived and unarchived in DSH itself

/** DSH's own archive of the Project's session: the board is not asked, and its session is archived before its turn stops. */
async function archivedByDsh(w, id, ends = () => w.projectTurn(id, O.stopped)) {
  w.archiveProject(id)
  await ends()
  await w.settle(12)
}
const unarchivedByDsh = async (w, id) => { w.state.archivedProjects.delete(id); await reread(w) }

test('AF-19 archived in its first turn and unarchived by DSH itself: start-failed with its reason and Retry start, on main\'s live board, nothing runs; main is told once when something waits for it, and Retry works', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  const { projectSessionId: session } = project(w, id)
  const before = ensures(w, id).length
  await archivedByDsh(w, id)
  assert.deepEqual([standing(w, id), occurrences([w], id)], [FAILED, 0], 'archived')
  await unarchivedByDsh(w, id)
  const entry = await pageEntry(w, id)
  assert.deepEqual([entry.projectSessionStatus, entry.startError, entry.archived], [PS.startFailed, LOST, false], 'the page')
  assert.deepEqual((await toStart(w)).map(({ projectId, code }) => [projectId, code]), [[id, LOST]])
  assert.deepEqual([ensures(w, id).length - before, toProject(w, id).length], [0, 0], 'nothing runs by itself')
  for (let i = 0; i < 3; i += 1) { accepted(await w.port().projectWaiting({ projectId: id })); await stir(w) }
  assert.equal(occurrences([w], id), 1, 'told once, however much waits')
  accepted(await w.ownerPost(ROUTE.start, { projectId: id }), 'Retry start')
  await w.settle(12)
  assert.deepEqual([ensures(w, id).slice(before).map((call) => call.request.sessionId), goOns(w, id).length], [[session], 1])
  await w.projectTurn(id)
  await w.settle(12)
  assert.deepEqual([standing(w, id), await toStart(w)], [RUNS, []])
})

for (const [label, prepare, outcome, archives] of [
  ['the owner stops its first turn, and it is not archived', async () => {}, O.stopped, false],
  ['its first turn is cut by a restart, and it is not archived', async () => {}, O.teardown, false],
  ['it had completed its first turn before it was archived', (w, id) => w.projectTurn(id), O.stopped, true],
]) {
  test('AF-20 ' + label + ': its record is unchanged, nobody is told', async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    await prepare(w, id)
    await w.settle(12)
    const record = json(project(w, id))
    if (archives) await archivedByDsh(w, id, () => w.projectTurn(id, outcome))
    else await w.projectTurn(id, outcome)
    await unarchivedByDsh(w, id)
    assert.deepEqual([json(project(w, id)), occurrences([w], id), await toStart(w)], [record, 0, []])
  })
}

test('AF-21 the turn end of a Project that is being deleted (its session archived by that) writes nothing of it; the deletion goes through and nobody is told', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  const member = w.core.instance.projectSessions
  const { archive: real } = member
  const record = json(project(w, id))
  let during
  member.archive = async (request) => {
    const out = await real(request)
    await w.projectTurn(id, O.stopped)
    await w.settle(12)
    during = json(project(w, id))
    return out
  }
  const remove = (more = {}) => w.ownerPost(ROUTE.remove, { id, ...more })
  const { preview } = accepted(await remove())
  accepted(await remove({ confirm_token: preview.confirm_token }), 'deleted')
  await stir(w)
  assert.deepEqual([during, project(w, id), occurrences([w], id)], [record, undefined, 0])
})

test('AF-22 the first turn ends with an error of its own while its Project is archived: that reason stands, main is not told meanwhile and once after the board\'s unarchive', async (t) => {
  const w = await led(t)
  const id = await created(w, { admitted: true })
  await archive(w, id, [])
  await failFirst(w, id)
  await reread(w)
  assert.deepEqual([standing(w, id), occurrences([w], id)], [[PS.startFailed, CODE], 0])
  accepted(await unarchive(w, id))
  await reread(w)
  assert.deepEqual([standing(w, id), occurrences([w], id)], [[PS.startFailed, CODE], 1])
})

for (const read of [false, true]) {
  test('AF-23 a first turn that failed for another reason, its notice ' + (read ? 'read, then archived and unarchived twice: not told again' : 'unread, so the archive withdrew it: given at the unarchive though nothing waits, and that does not count toward the ' + MOST), async (t) => {
    const w = await led(t)
    const id = await created(w, { admitted: true })
    await failFirst(w, id)
    assert.equal(deliverable(w, id).length, 1, 'precondition: told')
    if (read) await w.projectTurn(P.default)
    for (let i = 0; i < 2; i += 1) {
      await archive(w, id, [])
      await stir(w)
      assert.equal(deliverable(w, id).length, 0, 'none waits while it is archived')
      accepted(await unarchive(w, id))
      await reread(w)
      assert.deepEqual([standing(w, id), deliverable(w, id).length], [[PS.startFailed, CODE], read ? 0 : 1], 'round ' + i)
    }
    let given = read ? 1 : 0
    for (let i = 0; i < MOST + 2; i += 1) {
      given += (await w.projectTurn(P.default)).filter((r) => r.wake && r.text.includes(id)).length
      accepted(await start(w, {}, id))
      await failFirst(w, id)
    }
    assert.equal(given, MOST, 'read in all')
  })
}

test('AF-24 a start that failed in main\'s own call, archived and unarchived: main knows it from its answer and is not told', async (t) => {
  const w = await led(t)
  w.planEnsure(() => ({ afterBindReject: CODE }))
  const out = await w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('refused'), parent_project_id: P.own, ...BRIEF })
  const { id } = out.project
  assert.deepEqual([standing(w, id), occurrences([w], id)], [[PS.startFailed, CODE], 0], 'precondition')
  const record = json(project(w, id))
  await archive(w, id, [])
  accepted(await unarchive(w, id))
  await reread(w)
  assert.deepEqual([json(project(w, id)), occurrences([w], id)], [record, 0])
})

// ------------------------------------------- Projects an archive or unarchive is not about (final review, round 3)

test('AF-P1 two independent Projects archived in their first turn: unarchiving one changes nothing of the other, which is told of once when it is unarchived itself', async (t) => {
  for (const ended of [true, false]) {
    const w = await led(t)
    const [one, other] = [await created(w, { admitted: true }), await created(w, { admitted: true })]
    for (const id of [one, other]) await archive(w, id, ended ? [id] : [])
    const before = json(project(w, other))
    accepted(await unarchive(w, one))
    await reread(w)
    assert.deepEqual([json(project(w, other)), occurrences([w], other)], [before, 0], 'the other one, still archived; end heard: ' + ended)
    accepted(await unarchive(w, other))
    await reread(w)
    assert.deepEqual([standing(w, other), occurrences([w], other)], [FAILED, 1])
  }
})

test('AF-P2 a child archived in its first turn, then its parent archived too: that writes nothing of the child; unarchived with its parent it is start-failed, told once', async (t) => {
  for (const ended of [true, false]) {
    const w = await led(t)
    const root = await created(w, { admitted: true })
    await w.projectTurn(root)
    const below = await child(w, root)
    await archive(w, below, ended ? [below] : [])
    const before = json(project(w, below))
    await archive(w, root, [])
    assert.equal(json(project(w, below)), before, 'archiving the parent; end heard: ' + ended)
    accepted(await unarchive(w, root))
    await reread(w)
    assert.deepEqual([standing(w, below), occurrences([w], below)], [FAILED, 1])
  }
})
