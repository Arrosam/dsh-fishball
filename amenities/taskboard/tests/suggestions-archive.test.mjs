// Empty-board next steps while DSH's session archive cannot be read (the lead's review requirement R3, 2026-12-22): the round
// stays hidden and waits, nothing polls, and Cordis telling that the registry is there lets it ask once, without archived
// records. State transitions and a decision table on a mocked clock; a restart in a real DSH.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { sleep } from 'fishball-test-helpers/wait'
import { createSettledProject, entryOf } from './ps1/system-helpers.mjs'
import { inputs } from './system/cases.mjs'
import { FIXTURE, STATUS, WAIT } from './system/constants.mjs'
import { SUG, SUG_ENV, SUG_WAIT } from './suggestions/names.mjs'
import { OWN, UNREADABLE, pickOwn, project, readable, task, unitFor } from './suggestions/unit.mjs'
import { bootBoard, callsWhen, close, oneOf, openTask, settled, shown, stillCalls, stored, titlesOf } from './suggestions/world.mjs'

const { phase: PHASE, stored: STORED } = SUG
const HOUR = 3_600_000
const [VISIBLE, HIDDEN] = [project('visible'), project('archived')]
const DONE = [task('visible', { project: VISIBLE.id }), task('archived', { project: HIDDEN.id })]
const ANSWER = JSON.stringify({ suggestions: [pickOwn('fbtest continued')] })

/** A board whose round began and whose archive then turned unreadable, at the end of the wait; answers the unit and the round's epoch. */
async function waiting(t, archive = UNREADABLE.missing) {
  const u = await unitFor(t, { projects: [VISIBLE, HIDDEN], tasks: DONE, archive: readable(HIDDEN.projectSessionId), answer: () => ANSWER })
  await u.empty()
  const { epoch } = u.record()
  u.archive = archive
  await u.pass(SUG.emptyMs)
  return { u, epoch }
}
/** Not asked, not failed, not shown: pending in the store, active on the page. */
async function assertWaits(u, epoch, label) {
  assert.deepEqual([u.record().epoch, u.record().phase, u.calls.length], [epoch, STORED.pending, 0], label)
  const { phase, items } = await u.read()
  assert.deepEqual([phase, items], [PHASE.active, []], label)
}
/** The archive readable with HIDDEN archived, the round asks once at the end of a new wait and shows its answer. */
async function assertContinues(u, epoch) {
  await u.pass(SUG.emptyMs - 1)
  assert.equal(u.calls.length, 0, 'the wait starts again')
  await u.pass(1)
  assert.equal(u.calls.length, 1, 'asked once')
  const { phase, items } = await u.read()
  assert.deepEqual([u.record().epoch, phase, items.map((item) => item.title)], [epoch, PHASE.ready, ['fbtest continued']])
}
/** Nothing of the archived Project is in the one request; the visible work is. */
function assertSent(u) {
  const request = JSON.stringify(u.calls[0][1])
  assert.deepEqual([OWN.title, DONE[0].title, VISIBLE.name, DONE[1].title, HIDDEN.name].map((text) => request.includes(text)), [true, true, true, false, false], request)
}

for (const [label, archive] of Object.entries(UNREADABLE)) {
  caseTest('TBNS-ST-12', 'archive ' + label, 'R3: the archive unreadable (' + label + ') when the ' + SUG.emptyMs + ' ms end: the round stays pending and the page reads active, with no request, also an hour later, and nothing reads the archive meanwhile', async (t) => {
    const { u, epoch } = await waiting(t, archive)
    await assertWaits(u, epoch, 'at the end of the wait')
    const reads = u.archiveReads
    for (let i = 0; i < 60; i++) await u.pass(HOUR / 60)
    assert.equal(u.archiveReads, reads, 'no polling')
    await assertWaits(u, epoch, 'an hour later')
  })
}
caseTest('TBNS-ST-13', 'readable again', 'R3: once the archive is readable, Cordis telling of the registry alone (no page read, no board write) continues the round: a new ' + SUG.emptyMs + ' ms, then one request without anything of the archived Project, however many events come before, during and after; an event while it is still unreadable changes nothing', async (t) => {
  const { u, epoch } = await waiting(t)
  await u.announce()
  await u.pass(SUG.emptyMs * 2)
  await assertWaits(u, epoch, 'still unreadable')
  u.archive = readable(HIDDEN.projectSessionId)
  for (let i = 0; i < 5; i++) await u.announce()
  await assertContinues(u, epoch)
  assertSent(u)
  for (let i = 0; i < 5; i++) { await u.announce(); await u.pass(SUG.emptyMs) }
  assert.deepEqual([u.calls.length, u.record().phase], [1, PHASE.ready], 'later events ask nothing')
})
caseTest('TBNS-ST-14', 'events while waiting', 'R3: events spread over the continued wait and over a request in flight still make one request', async (t) => {
  const { u, epoch } = await waiting(t)
  let answer
  u.answer = () => new Promise((resolve) => { answer = resolve })
  u.archive = readable(HIDDEN.projectSessionId)
  await u.announce()
  for (let i = 0; i < 10; i++) { await u.pass(SUG.emptyMs / 5); await u.announce() }
  await u.pass(SUG.emptyMs)
  assert.deepEqual([u.calls.length, u.record().phase], [1, STORED.running])
  answer(ANSWER)
  await u.pass(SUG.emptyMs)
  assert.deepEqual([u.calls.length, u.record().epoch, u.record().phase], [1, epoch, PHASE.ready])
})
caseTest('TBNS-DT-07', 'work opened meanwhile', 'R3, SUG 1: work opened while the archive is unreadable, in Default or in a Project that turns out visible, ends the round without a request once the archive is readable, and emptying the board again is a new round; opened in a Project that turns out archived it does not count and the round goes on', async (t) => {
  const { u, epoch: first } = await waiting(t)
  let epoch = first
  await inputs([['Default', undefined], ['a visible Project', VISIBLE.id]], async (_label, projectId) => {
    const opened = task('meanwhile', { project: projectId, status: STATUS.inProgress })
    const calls = u.calls.length
    await u.setTask(opened)
    u.archive = readable(HIDDEN.projectSessionId)
    await u.announce()
    await u.pass(SUG.emptyMs * 2)
    assert.deepEqual([u.record().phase, (await u.read()).phase, u.calls.length], [STORED.active, PHASE.active, calls])
    // The next round meets the unreadable archive as this one did.
    await u.setTask({ ...opened, status: STATUS.done, version: 2 })
    u.archive = UNREADABLE.missing
    await u.pass(SUG.emptyMs)
    epoch += 1
    await assertWaits(u, epoch, 'the next round')
  })
  await u.setTask(task('meanwhile', { project: HIDDEN.id, status: STATUS.inProgress }))
  u.archive = readable(HIDDEN.projectSessionId)
  await u.announce()
  await u.pass(SUG.emptyMs)
  assert.deepEqual([u.record().epoch, u.record().phase, u.calls.length], [epoch, PHASE.ready, 1])
  assertSent(u)
})
caseTest('TBNS-EP-14', 'no Project session', 'R3: the archive matters only to a Project with its own session: without one the unreadable archive holds nothing back', async (t) => {
  const u = await unitFor(t, { archive: UNREADABLE.throwing })
  assert.deepEqual(await u.answered(ANSWER), [PHASE.ready, ['fbtest continued']])
  assert.equal(u.calls.length, 1)
})
caseTest('TBNS-RS-04', 'restart', 'R3: a start that finds a pending round and an unreadable archive waits the same way, and continues the round with one request once Cordis tells of the registry', async (t) => {
  const { u, epoch } = await waiting(t)
  await u.restart()
  await u.pass(SUG.emptyMs * 2)
  await assertWaits(u, epoch, 'after the restart')
  u.archive = readable(HIDDEN.projectSessionId)
  await u.announce()
  await assertContinues(u, epoch)
  assertSent(u)
})

const restarted = scenario('tb-suggest-archive', [
  async (boot, f) => {
    const tb = await bootBoard(boot)
    f.manager = tb.manager
    const archived = await createSettledProject(tb, FIXTURE.name('next unread'))
    f.sessionId = (await entryOf(tb, archived.id)).projectSessionId
    const hidden = await openTask(tb, 'unread archived', {}, archived.id)
    f.task = await openTask(tb, 'unread visible')
    f.hidden = [archived.name, hidden.title]
    await close(tb, hidden.id)
    await close(tb, f.task.id)
    f.pending = await stored(tb)
    await tb.w.kill()
  },
  async (boot, f) => {
    const tb = await bootBoard(boot, { manager: f.manager, env: { [SUG_ENV.archiveUnreadable]: '1' } })
    await sleep(SUG.emptyMs + SUG_WAIT.slackMs)
    f.unread = { record: await stored(tb), calls: await tb.call('judgeCallCount'), view: await shown(tb) }
    await tb.call('judgeAnswers', { answers: [oneOf('fbtest read at last')(f.task)] })
    await tb.call('sugArchiveReadable', { sessionIds: [f.sessionId], times: 3 })
    ;[f.call] = await callsWhen(tb, 0, 1)
    f.record = await settled(tb, f.pending.epoch)
    f.titles = titlesOf(await shown(tb))
    await stillCalls(tb, 0, 1, 'one request in all')
  },
])
caseTest('TBNS-RS-05', 'restart in DSH', 'R3: a real DSH restarted with a pending round and an unreadable workspace registry keeps it pending and hidden without a request; the registry readable and announced three times, the same round asks once, without the archived Project', { timeout: WAIT.testMs * 2 }, async () => {
  const f = await restarted()
  assert.ifError(f.error)
  assert.equal(f.pending.phase, STORED.pending, 'precondition')
  assert.deepEqual([f.unread.record, f.unread.calls, f.unread.view], [f.pending, 0, { ok: true, epoch: f.pending.epoch, phase: PHASE.active, items: [] }])
  assert.deepEqual([f.record.phase, f.titles], [PHASE.ready, ['fbtest read at last']])
  assert.deepEqual([f.task.title, ...f.hidden].map((text) => f.call.user.includes(text)), [true, false, false], f.call.user)
})
