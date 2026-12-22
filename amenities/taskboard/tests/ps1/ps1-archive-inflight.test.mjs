// A1 (lead, 2026-12-23), written by the test subagent from the requirements only: while core still archives or unarchives
// a Project session, nothing starts that session. The owner's Retry start and the manager's start are refused
// project-archived without a core call or a write, and recovery passes the Project by; so for a bound child whose parent
// is being archived. An unrelated Project and a child that never bound are not blocked. The block ends with the last
// overlapping call; then core's result decides. The real routes' timing is PS1-ARCHIVE-INFLIGHT-ROUTE-*.
// Level: the real store and service over ps1/world.mjs. Techniques: decision table (archive | unarchive) x (own |
// parent) x (kind of start), EP of unblocked Projects, state transitions of the block's end, race over a start's icon write.
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { PS1_DEFAULTS, clone, domainWithProjects, json, openPs1, refused, standingRecord } from './world.mjs'

const WAIT = Object.freeze({ untilMs: 5_000, pollMs: 2 })
const STATUS = PS1_DEFAULTS.status
const HANDOFF = PS1_DEFAULTS.handoff
const ARCHIVED = 'project-archived'
const FAILS = Object.freeze({ action: 'refuse', code: 'fbtest-inflight-core-failed' })
const SUCCEEDS = Object.freeze({})
const SETTLES = Object.freeze({ admitted: true, briefAdmitted: true })
const PARENT = 'p_fbtest_inflight_parent'
const record = (name, status, state, parent = null) => standingRecord({ id: 'p_fbtest_inflight_' + name, status, state, parent })
const PROJECTS = Object.freeze({
  parent: record('parent', STATUS.active, HANDOFF.admitted),
  failed: record('failed', STATUS.startFailed, HANDOFF.bound, PARENT),
  interrupted: record('interrupted', STATUS.active, HANDOFF.queued, PARENT),
  // Never bound, so no archive takes their (only reserved) session.
  unboundFailed: record('unbound_failed', STATUS.startFailed, HANDOFF.failed, PARENT),
  unboundStarting: record('unbound_starting', STATUS.starting, HANDOFF.reserved, PARENT),
  otherFailed: record('other_failed', STATUS.startFailed, HANDOFF.bound),
  otherInterrupted: record('other_interrupted', STATUS.active, HANDOFF.queued),
})
const open = (t) => openPs1(t, { domain: domainWithProjects(Object.values(PROJECTS)) })
/** Call archive/unarchive and wait until core holds it; answers a function that lets core end it as `end`. */
async function hold(w, action, projectId, end = FAILS) {
  const count = w.core.held.length
  w.core.ps1[action].push({ ...end, hold: true })
  const running = w[action](projectId)
  assert.ok(await until(() => w.core.held.length === count + 1, WAIT.untilMs, WAIT.pollMs), 'precondition: ' + action + ' waits in core')
  // Core ends the oldest held call first.
  return async () => { w.core.release(1); return running }
}
const STARTS = Object.freeze([
  ['the owner\'s Retry start', (w, projectId) => w.startRoute({ projectId })],
  ['the manager\'s start', (w, id) => w.start({ id })],
  ['the manager\'s start with an icon', (w, id) => w.start({ id, icon: 'rocket' })],
])
async function assertRefused(w, start, id, label) {
  const doc = w.domain.doc()
  const ensures = w.calls().ensure.length
  refused(await start(w, id), ARCHIVED)
  assert.equal(w.calls().ensure.length, ensures, label + ': no ensure call')
  assert.equal(w.domain.doc(), doc, label + ': no board write, the handoff is unchanged')
}
async function assertStarts(w, start, id, label) {
  const out = await start(w, id)
  assert.equal(out?.ok, true, label + ': ' + json(out))
  assert.equal(w.stored(id).projectSessionStatus, STATUS.active, label)
}
/** Run recovery; answers the ids it ensured. */
async function recovered(w) {
  const from = w.calls().ensure.length
  await w.recoverProjects()
  return w.calls().ensure.slice(from).map((call) => call.request.projectId).sort()
}

for (const action of ['archive', 'unarchive']) for (const target of ['own', 'parent']) {
  const during = target + ' ' + action + ' in flight'
  const targetOf = (project) => (target === 'own' ? project.id : PROJECTS.parent.id)
  for (const [by, start] of STARTS) {
    test('PS1-ARCHIVE-INFLIGHT-DT-01 ' + during + ': ' + by + ' of the start-failed+bound Project is refused project-archived (no ensure, no write); an unrelated Project and a child that never bound start; after core fails it, the start works', async (t) => {
      const w = await open(t)
      const end = await hold(w, action, targetOf(PROJECTS.failed))
      await assertRefused(w, start, PROJECTS.failed.id, during)
      await assertStarts(w, start, PROJECTS.otherFailed.id, 'an unrelated Project')
      await assertStarts(w, start, PROJECTS.unboundFailed.id, 'a child that never bound')
      refused(await end(), FAILS.code)
      await assertStarts(w, start, PROJECTS.failed.id, 'after core failed the ' + action)
    })
  }
  test('PS1-ARCHIVE-INFLIGHT-DT-02 ' + during + ': recovery passes by the interrupted Project whose session it takes and still recovers the others; after core fails it, the next recovery continues that Project', async (t) => {
    const w = await open(t)
    w.core.ps1.ensure = [() => SETTLES]
    const end = await hold(w, action, targetOf(PROJECTS.interrupted))
    const before = clone(w.stored(PROJECTS.interrupted.id))
    assert.deepEqual(await recovered(w), [PROJECTS.otherInterrupted.id, PROJECTS.unboundStarting.id].sort(), 'only Projects whose session is not taken')
    assert.deepEqual(w.stored(PROJECTS.interrupted.id), before, 'its record is unchanged')
    refused(await end(), FAILS.code)
    assert.deepEqual(await recovered(w), [PROJECTS.interrupted.id], 'recovered once the block ended')
  })
}

for (const target of ['own', 'parent']) {
  const targetId = target === 'own' ? PROJECTS.failed.id : PROJECTS.parent.id
  test('PS1-ARCHIVE-INFLIGHT-ST-01 ' + target + ' archive that succeeds: the start stays refused project-archived, and works after unarchive', async (t) => {
    const w = await open(t)
    const [[, start]] = STARTS
    const end = await hold(w, 'archive', targetId, SUCCEEDS)
    await assertRefused(w, start, PROJECTS.failed.id, 'in flight')
    assert.equal((await end())?.ok, true, 'precondition: archived')
    await assertRefused(w, start, PROJECTS.failed.id, 'archived')
    assert.equal((await w.unarchive(targetId))?.ok, true, 'precondition: unarchived')
    await assertStarts(w, start, PROJECTS.failed.id, 'after unarchive')
  })
  test('PS1-ARCHIVE-INFLIGHT-ST-02 two overlapping archive calls (own, then ' + target + '): the start stays refused after the first one ends and works after the last', async (t) => {
    const w = await open(t)
    const [[, start]] = STARTS
    const endFirst = await hold(w, 'archive', PROJECTS.failed.id)
    const endLast = await hold(w, 'archive', targetId)
    refused(await endFirst(), FAILS.code)
    await assertRefused(w, start, PROJECTS.failed.id, 'one archive still in flight')
    refused(await endLast(), FAILS.code)
    await assertStarts(w, start, PROJECTS.failed.id, 'after the last one')
  })
}

// R5 (lead, 2026-12-23): a start with an icon writes the board between its checks and core's ensure. What an archive or a
// deletion did during that write decides the start, not the checks before it.
const [, , [, ICON_START]] = STARTS
/** Hold the board's next writes (as if others were queued before them) until release(). */
function gateWrites(domain) {
  const store = domain.domain.global
  const set = store.set
  let release
  const gate = { waiting: false, release: () => { store.set = set; release() } }
  const opened = new Promise((resolve) => { release = resolve })
  store.set = async (next) => { gate.waiting = true; await opened; return set(next) }
  return gate
}
const writeWaits = async (gate, label) => assert.ok(await until(() => gate.waiting, WAIT.untilMs, WAIT.pollMs), 'precondition: ' + label + ' waits')
/** The failed Project's start with an icon, its checks passed and its icon write waiting; answers how to let it go on. */
async function pendingIconStart(w) {
  const gate = gateWrites(w.domain)
  const running = ICON_START(w, PROJECTS.failed.id)
  await writeWaits(gate, 'the icon write')
  return () => { gate.release(); return running }
}
/** The start was refused: no ensure, and the Project's start stands as it did. */
function assertNotStarted(w, out, code) {
  refused(out, code)
  assert.equal(w.calls().ensure.length, 0, 'no ensure call')
  const { projectSessionStatus: status, projectHandoff } = w.stored(PROJECTS.failed.id)
  assert.deepEqual([status, projectHandoff], [PROJECTS.failed.projectSessionStatus, PROJECTS.failed.projectHandoff], 'status and handoff unchanged')
}
for (const target of ['own', 'parent']) {
  const targetId = target === 'own' ? PROJECTS.failed.id : PROJECTS.parent.id
  test('PS1-ARCHIVE-ICONSTART-ST-01 ' + target + ' archive starts and finishes during the start\'s icon write: the start is refused project-archived with no ensure', async (t) => {
    const w = await open(t)
    const goOn = await pendingIconStart(w)
    assert.equal((await w.archive(targetId))?.ok, true, 'precondition: archived during the write')
    assertNotStarted(w, await goOn(), ARCHIVED)
  })
  test('PS1-ARCHIVE-ICONSTART-ST-02 ' + target + ' archive starts during the icon write and is still in core after it: the start is refused project-archived with no ensure', async (t) => {
    const w = await open(t)
    const goOn = await pendingIconStart(w)
    const end = await hold(w, 'archive', targetId)
    assertNotStarted(w, await goOn(), ARCHIVED)
    refused(await end(), FAILS.code)
  })
  test('PS1-ARCHIVE-ICONSTART-ST-03 ' + target + ' archive starts and fails during the icon write: the start goes on, with its icon', async (t) => {
    const w = await open(t)
    const goOn = await pendingIconStart(w)
    refused(await (await hold(w, 'archive', targetId))(), FAILS.code)
    assert.equal((await goOn())?.ok, true, 'the start goes on')
    assert.equal(w.calls().ensure.length, 1, 'one ensure')
    assert.deepEqual([w.stored(PROJECTS.failed.id).projectSessionStatus, w.stored(PROJECTS.failed.id).icon], [STATUS.active, 'rocket'])
  })
}
test('PS1-ARCHIVE-ICONSTART-ST-04 a deletion claims the Project after the start\'s checks and before its icon write: the start is refused project-deleting with no ensure', async (t) => {
  const w = await open(t)
  const { preview } = await w.service.deleteProject({ id: PROJECTS.failed.id })
  const gate = gateWrites(w.domain)
  w.core.ps1.archive = [{ hold: true }]
  // The claim is written first, but the start's checks still read the board without it.
  const deleting = w.service.deleteProject({ id: PROJECTS.failed.id, confirm_token: preview.confirm_token })
  await writeWaits(gate, 'the claim')
  const starting = ICON_START(w, PROJECTS.failed.id)
  gate.release()
  assertNotStarted(w, await starting, 'project-deleting')
  assert.ok(await until(() => w.core.held.length === 1, WAIT.untilMs, WAIT.pollMs), 'the deletion goes on to core')
  w.core.release(1)
  assert.equal((await deleting)?.ok, true, 'the deletion finishes')
  assert.equal(w.stored(PROJECTS.failed.id), null)
})
