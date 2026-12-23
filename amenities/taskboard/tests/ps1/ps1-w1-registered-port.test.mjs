/**
 * PS1 W1 real-composition row: the booted package's real index.js registers one combined board port with
 * the fake core. Creating a Project reserves/commits its handoff, core's projectSessions.ensure binds the
 * reserved session through that registered port (the held taskPort; no separate Project-only port), and
 * archive/unarchive then succeed over the same Project. Written from requirements only.
 */
import assert from 'node:assert/strict'
import { FIXTURE, PROJECT, ROUTE } from '../system/constants.mjs'
import { row } from '../system/cases.mjs'
import { json, sharedWorld } from '../system/world.mjs'
import { archiveRoute, createSettledProject, entryOf, firstTurnsDone, ps1Calls, resetPs1, sessionCalls, storedProject, unarchiveRoute } from './system-helpers.mjs'

const world = sharedWorld('tb-ps1-w1-registered-port')

row(world, 'PS1-W1-REGISTERED-PORT-01', 'real index composition', 'create Project -> handoff/bind -> archive -> unarchive succeeds through the board port registered with core (service.taskPort combined task+Project methods), with no separate Project port and with the bind call recorded on the held registered port', async (tb) => {
  try {
    const name = FIXTURE.name('ps1 w1 registered port')
    const created = await tb.project({ action: PROJECT.action.create, name, goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
    assert.equal(created?.ok, true, 'Project create through real index: ' + json(created))
    const p = created.project
    assert.equal(typeof p.projectSessionId, 'string', 'reserved Project session id: ' + json(p))
    assert.equal(p.projectSessionStatus, PROJECT.status.active, 'ensure settled active')
    assert.deepEqual(created.session, { sessionId: p.projectSessionId, status: PROJECT.status.active })
    assert.deepEqual(created.handoff, { ok: true, sessionId: p.projectSessionId }, 'handoff succeeds: ' + json(created.handoff))

    // Core's ensure bound the reserved Project session through the board's registered port.
    const calls = await ps1Calls(tb)
    const ensure = calls.ensure.find((call) => call.request.projectId === p.id)
    assert.ok(ensure, 'one ensure call for the created Project: ' + json(calls.ensure))
    assert.equal(ensure.request.sessionId, p.projectSessionId, 'ensure uses the reserved session')
    assert.equal(ensure.bound?.ok, true, 'ensure bound through registered board port: ' + json(ensure.bound))
    const stored = await storedProject(tb, p.id)
    assert.equal(stored.projectSessionId, p.projectSessionId)
    assert.equal(stored.projectSessionStatus, PROJECT.status.active)
    assert.ok([PROJECT.handoff.queued, PROJECT.handoff.admitted].includes(stored.projectHandoff.state), 'stored handoff advanced after bind/ensure: ' + json(stored.projectHandoff))

    await firstTurnsDone(tb, [p])
    // Archive the Project through the owner route and core's projectSessions archive.
    const archiveFrom = (await ps1Calls(tb)).archive.length
    const archived = await archiveRoute(tb, { projectId: p.id })
    assert.equal(archived.status, ROUTE.status.ok, 'archive succeeds: ' + archived.text)
    assert.deepEqual(archived.json, { ok: true, projectId: p.id, sessions: [p.projectSessionId] }, 'archive answer over committed session')
    const archiveCalls = (await ps1Calls(tb)).archive.slice(archiveFrom)
    assert.equal(archiveCalls.length, 1, 'one archive call: ' + json(archiveCalls))
    assert.deepEqual(archiveCalls[0].request, { projectId: p.id, projectSessionIds: [p.projectSessionId] }, 'archive request names the Project session')
    assert.equal((await entryOf(tb, p.id)).archived, true, 'view reads archived after archive')
    assert.ok((await tb.call('corePs1ArchivedIds')).includes(p.projectSessionId), 'core projectSessions holds the archived session')

    // Unarchive the same Project through the owner route and core's projectSessions unarchive.
    const unarchiveFrom = (await ps1Calls(tb)).unarchive.length
    const unarchived = await unarchiveRoute(tb, { projectId: p.id })
    assert.equal(unarchived.status, ROUTE.status.ok, 'unarchive succeeds: ' + unarchived.text)
    assert.deepEqual(unarchived.json, { ok: true, projectId: p.id, sessions: [p.projectSessionId] }, 'unarchive answer over committed session')
    const unarchiveCalls = (await ps1Calls(tb)).unarchive.slice(unarchiveFrom)
    assert.equal(unarchiveCalls.length, 1, 'one unarchive call: ' + json(unarchiveCalls))
    assert.deepEqual(unarchiveCalls[0].request, { projectId: p.id, projectSessionIds: [p.projectSessionId] }, 'unarchive request names the Project session')
    assert.equal((await entryOf(tb, p.id)).archived, false, 'view reads unarchived after unarchive')
    assert.equal((await tb.call('corePs1ArchivedIds')).includes(p.projectSessionId), false, 'core projectSessions no longer holds the session archived')

    // The handoff/recovery state stayed stable across archive/unarchive: no new reserve/bind happened.
    const finalCalls = await ps1Calls(tb)
    assert.equal(finalCalls.reserve.length, 1, 'only the original reserve call')
    assert.deepEqual([finalCalls.reserve, finalCalls.ensure], [calls.reserve, calls.ensure], 'archive/unarchive changed no handoff reserve/ensure calls')
    const finalStored = await storedProject(tb, p.id)
    assert.equal(finalStored.projectSessionId, p.projectSessionId, 'same committed session id after unarchive')
    assert.equal(finalStored.projectSessionStatus, PROJECT.status.active, 'Project remains active')
  } finally { await resetPs1(tb) }
})

row(world, 'PS1-W1-REGISTERED-PORT-02', 'real index composition child', 'a nested Project created under a settled Project also binds and archives via the same registered port, and archive covers both bound Project sessions', async (tb) => {
  try {
    const root = await createSettledProject(tb, FIXTURE.name('ps1 w1 port root'))
    const before = await ps1Calls(tb)
    const child = await tb.createProject(FIXTURE.name('ps1 w1 port child'), root.id)
    assert.equal(child.projectSessionStatus, PROJECT.status.active)
    const calls = await ps1Calls(tb)
    const ensure = calls.ensure.find((call) => call.request.projectId === child.id)
    assert.ok(ensure, 'child ensure call')
    assert.equal(ensure.bound?.ok, true, 'child bound through registered board port: ' + json(ensure.bound))
    assert.equal(calls.reserve.length, before.reserve.length + 1, 'one reserve for child')
    const archived = await archiveRoute(tb, { projectId: root.id })
    assert.equal(archived.status, ROUTE.status.ok, 'archive root+child: ' + archived.text)
    assert.deepEqual(archived.json.sessions.slice().sort(), [root.projectSessionId, child.projectSessionId].sort(), 'archive names both bound Project sessions')
    assert.equal((await entryOf(tb, root.id)).archived, true)
    assert.equal((await entryOf(tb, child.id)).archived, true)
  } finally { await resetPs1(tb) }
})
