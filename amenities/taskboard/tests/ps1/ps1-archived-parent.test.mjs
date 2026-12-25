// A sub-Project under an archived Project, from the requirements only: archiving takes the sub-Projects along (the owner, 2026-12-24), so
// none is created or started there meanwhile. One that never had a session has none an archive could take: it rests with its parent, and
// may start once that is restored. One that was restored alone counts by itself. While a sub-Project is still being started its parent
// is not archived, or the new session would be left at work.
// Level: the real store and service over ./world.mjs. Techniques: decision table (parent archived / archive in core / restored x create, each
// kind of start), state transition (restore, restart), EP (never bound, restored alone, grandchild).
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { PS1_DEFAULTS, domainWithProjects, json, openPs1, refused, standingRecord } from './world.mjs'

const ARCHIVED = 'project-archived'
/** What main's create is told: an archived Project is not there for its tools (the owner, 2026-12-25). */
const UNSEEN = 'project-not-found'
const { status: STATUS, handoff: HANDOFF } = PS1_DEFAULTS
const record = (name, status, state, parent = null) => standingRecord({ id: 'p_fbtest_under_' + name, status, state, parent })
const PARENT = record('parent', STATUS.active, HANDOFF.admitted)
const FAILED = record('failed', STATUS.startFailed, HANDOFF.failed, PARENT.id)
const BOUND = record('bound', STATUS.startFailed, HANDOFF.bound, PARENT.id)
const CHILD = record('child', STATUS.active, HANDOFF.admitted, PARENT.id)
const open = (t, projects = [PARENT, FAILED]) => openPs1(t, { domain: domainWithProjects(projects) })
const ok = (out, label) => { assert.equal(out?.ok, true, label + ': ' + json(out)); return out }
const ensured = (w) => w.calls().ensure.length
const waitHeld = async (w) => assert.ok(await until(() => w.core.held.length === 1, 5_000, 2), 'precondition: core holds the call')
/** `attempt` is refused: no core call, no write. */
async function refusedQuietly(w, attempt, label, code = ARCHIVED) {
  const before = [w.domain.doc(), ensured(w)]
  refused(await attempt(), code)
  assert.deepEqual([w.domain.doc() === before[0], ensured(w)], [true, before[1]], label + ': nothing written or started')
}
const TRIES = Object.freeze({
  'main creates a sub-Project': (w) => w.create('fbtest late', { parent_project_id: PARENT.id }),
  'main starts a sub-Project that never started': (w) => w.start({ id: FAILED.id }),
  'the owner\'s Retry start of it': (w) => w.startRoute({ projectId: FAILED.id }),
})
for (const [how, attempt] of Object.entries(TRIES)) {
  test('PS1-UNDER-DT-01 ' + how + ' is refused while the Project above is archived, and works once that is restored', async (t) => {
    const w = await open(t)
    ok(await w.archive(PARENT.id), 'archive')
    await refusedQuietly(w, () => attempt(w), how, how.startsWith('main creates') ? UNSEEN : ARCHIVED)
    ok(await w.unarchive(PARENT.id), 'restore')
    ok(await attempt(w), how)
    assert.equal(ensured(w), 1)
  })
  test('PS1-UNDER-DT-02 ' + how + ' is refused while core still archives the Project above', async (t) => {
    const w = await open(t)
    w.core.ps1.archive.push({ hold: true })
    const archiving = w.archive(PARENT.id)
    await waitHeld(w)
    await refusedQuietly(w, () => attempt(w), how)
    w.core.release(1)
    ok(await archiving, 'archive')
  })
}
test('PS1-UNDER-EP-01 a sub-Project restored alone counts by itself: its failed session is started; for main it stays as unseen as the Project above', async (t) => {
  const w = await open(t, [PARENT, BOUND, CHILD])
  ok(await w.archive(PARENT.id), 'archive')
  for (const { id } of [BOUND, CHILD]) ok(await w.unarchive(id), 'restore ' + id)
  ok(await w.start({ id: BOUND.id }), 'start')
  await refusedQuietly(w, () => w.create('fbtest below', { parent_project_id: CHILD.id }), 'create', UNSEEN)
})
test('PS1-UNDER-EP-02 a sub-Project below one that never started rests with the archived Project above both', async (t) => {
  const below = record('below', STATUS.startFailed, HANDOFF.failed, FAILED.id)
  const w = await open(t, [PARENT, FAILED, below])
  ok(await w.archive(PARENT.id), 'archive')
  await refusedQuietly(w, () => w.start({ id: below.id }), 'start')
  await refusedQuietly(w, () => w.create('fbtest lower', { parent_project_id: FAILED.id }), 'create', UNSEEN)
})
test('PS1-UNDER-ST-01 a start an interruption left before the session was there is passed by while the Project above is archived, and goes on after the restore', async (t) => {
  const starting = record('starting', STATUS.starting, HANDOFF.reserved, PARENT.id)
  const w = await open(t, [PARENT, starting])
  ok(await w.archive(PARENT.id), 'archive')
  await w.recoverProjects()
  assert.equal(ensured(w), 0)
  ok(await w.unarchive(PARENT.id), 'restore')
  await w.recoverProjects()
  assert.equal(w.stored(starting.id).projectSessionStatus, STATUS.active)
})
test('PS1-UNDER-ST-02 while core starts a sub-Project that has no session yet, the archive of the Project above is refused; after the start it takes both', async (t) => {
  const w = await open(t)
  w.core.ps1.ensure = [{ action: 'wait' }]
  const starting = w.start({ id: FAILED.id })
  await waitHeld(w)
  refused(await w.archive(PARENT.id), 'project-session-unavailable')
  assert.equal(w.calls().archive.length, 0)
  w.core.release(1)
  ok(await starting, 'start')
  ok(await w.archive(PARENT.id), 'archive')
  assert.deepEqual([PARENT, FAILED].map(({ projectSessionId }) => w.core.ps1.archived.has(projectSessionId)), [true, true])
})
