// Empty-board next steps while DSH's session archive cannot be read (the lead's review requirement R3, 2026-12-22): the round
// stays hidden and waits, nothing polls, and Cordis telling that the registry is there lets it ask once, without archived
// records. Work that shows or is gone whatever the archive says moves the round at once (requirement B, 2026-12-23), and a
// registry announced during a wait starts it again. State transitions and decision tables on a mocked clock; a restart in a
// real DSH.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { deferred, sleep } from 'fishball-test-helpers/wait'
import { createSettledProject, entryOf } from './ps1/system-helpers.mjs'
import { inputs } from './system/cases.mjs'
import { FIXTURE, STATUS, WAIT } from './system/constants.mjs'
import { SUG, SUG_ENV, SUG_WAIT } from './suggestions/names.mjs'
import { OWN, UNREADABLE, openUnit, pickOwn, plainProject, project, readable, task, unitFor } from './suggestions/unit.mjs'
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
/** Nothing of the archived Project is in the board's one request; the visible work is. */
function assertSent(u) {
  const request = JSON.stringify(u.boardCalls()[0][1])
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
caseTest('TBNS-ST-14', 'events while waiting', '(updated, B) events spread over the continued wait start it again each time, and with those over a request in flight still make one request', async (t) => {
  const { u, epoch } = await waiting(t)
  let answer
  u.answer = () => new Promise((resolve) => { answer = resolve })
  u.archive = readable(HIDDEN.projectSessionId)
  await u.announce()
  for (let i = 0; i < 10; i++) { await u.pass(SUG.emptyMs / 5); await u.announce() }
  await u.pass(SUG.emptyMs - 1)
  assert.equal(u.calls.length, 0, 'the last event started the wait again')
  await u.pass(1)
  assert.deepEqual([u.calls.length, u.record().phase], [1, STORED.running])
  await u.announce()
  answer(ANSWER)
  await u.pass(SUG.emptyMs)
  assert.deepEqual([u.calls.length, u.record().epoch, u.record().phase], [1, epoch, PHASE.ready])
})
caseTest('TBNS-DT-07', 'work opened meanwhile', '(updated, B: Default no longer waits for the archive; PNS 2: a Project emptied meanwhile has its own request, not counted here) R3, SUG 1: work opened while the archive is unreadable, in Default or in a Project that turns out visible, has ended the round without a request once the archive is readable, and emptying the board again is a new round; opened in a Project that turns out archived it does not count and the round goes on', async (t) => {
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
  assert.deepEqual([u.record().epoch, u.record().phase, u.boardCalls().length], [epoch, PHASE.ready, 1])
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

// ---------------------------------------------------------------- B: what needs no archive
/** Projects that show whatever the archive says (no session on them or above), and one under a Project with a session. */
const PLAIN = plainProject('plain')
const PLAIN_CHILD = plainProject('plain child', PLAIN.id)
const UNDER_SESSION = plainProject('under a session', VISIBLE.id)
const CERTAIN = Object.freeze([['Default', undefined], ['a Project without a session', PLAIN.id], ['its child', PLAIN_CHILD.id]])
const UNDECIDED = Object.freeze([['a Project with a session', VISIBLE.id], ['a Project under one', UNDER_SESSION.id]])
const B_PROJECTS = [VISIBLE, HIDDEN, PLAIN, PLAIN_CHILD, UNDER_SESSION]
const answerWith = (title) => JSON.stringify({ suggestions: [pickOwn(title)] })
const work = (projectId) => task('meanwhile', { project: projectId, status: STATUS.inProgress })
const closed = (opened) => ({ ...opened, status: STATUS.done, version: opened.version + 1 })
/** Each starts a round with the archive readable, brings it to a phase, and then makes the archive unreadable. */
const ROUNDS = Object.freeze([
  ['waiting', STORED.pending, async (u) => { u.archive = UNREADABLE.missing; await u.pass(SUG.emptyMs) }],
  ['in flight', STORED.running, async (u) => { u.answer = () => new Promise(() => {}); await u.pass(SUG.emptyMs); u.archive = UNREADABLE.missing }],
  ['answered', PHASE.ready, async (u) => { u.answer = () => answerWith('fbtest old'); await u.pass(SUG.emptyMs); u.archive = UNREADABLE.missing }],
])
/** A table of boards inside one case: each has its own clock and board, stopped before the next. */
async function onBoards(t, rows, fn) {
  await inputs(rows, async (_label, ...input) => {
    const u = await openUnit(t.mock.timers, { projects: B_PROJECTS, tasks: DONE, archive: readable(HIDDEN.projectSessionId) })
    try { await fn(u, ...input) } finally { await u.stop() }
  })
}
const cross = (left, right) => left.flatMap(([a, ...x]) => right.map(([b, ...y]) => [a + ', ' + b, ...x, ...y]))
async function startedRound(u, phase, bring) {
  await u.empty()
  const { epoch } = u.record()
  await bring(u)
  assert.deepEqual([u.record().epoch, u.record().phase], [epoch, phase], 'precondition')
  return { epoch, calls: u.calls.length }
}
const titlesRead = async (u) => { const { phase, items } = await u.read(); return [phase, items.map((item) => item.title)] }
/** The board's held round `epoch`, then the archive readable and announced: a full wait, one request, the new answer alone. */
async function assertHeldThenAsks(u, epoch, calls) {
  const reads = u.archiveReads
  await u.pass(HOUR)
  assert.deepEqual([u.record().epoch, u.record().phase, u.boardCalls().length], [epoch, STORED.pending, calls], 'held')
  await u.pass(HOUR)
  assert.ok(u.archiveReads - reads <= 1, 'no polling: ' + (u.archiveReads - reads))
  assert.deepEqual(await titlesRead(u), [PHASE.active, []])
  u.answer = () => answerWith('fbtest new')
  u.archive = readable(HIDDEN.projectSessionId)
  await u.announce()
  assert.deepEqual(await titlesRead(u), [PHASE.loading, []], 'the old answer never comes back')
  await u.pass(SUG.emptyMs - 1)
  assert.equal(u.boardCalls().length, calls, 'a full new wait')
  await u.pass(1)
  assert.equal(u.boardCalls().length, calls + 1, 'asked once')
  assert.deepEqual([u.record().epoch, ...await titlesRead(u)], [epoch, PHASE.ready, ['fbtest new']])
  await u.announce()
  await u.pass(HOUR)
  assert.equal(u.boardCalls().length, calls + 1, 'one request per emptying')
}
caseTest('TBNS-DT-08', 'certain work', 'B: while the archive is unreadable, work opened in ' + CERTAIN.map(([l]) => l).join(' / ') + ' ends a round that is ' + ROUNDS.map(([l]) => l).join(' / ') + ' at once: stored active, a request in flight aborted, nothing asked; closing it begins the next round (epoch + 1, pending), held and hidden until the archive is readable, then a full wait, one request of the board\'s own (a Project emptied with it asks for itself, PNS 2) and only the new answer', async (t) => {
  await onBoards(t, cross(ROUNDS, CERTAIN), async (u, phase, bring, projectId) => {
    const { epoch, calls } = await startedRound(u, phase, bring)
    const opened = work(projectId)
    await u.setTask(opened)
    assert.deepEqual([u.record().epoch, u.record().phase, ...await titlesRead(u)], [epoch, STORED.active, PHASE.active, []])
    if (phase === STORED.running) assert.equal(u.calls[0][2].aborted, true, 'the request is aborted')
    await u.pass(SUG.emptyMs * 2)
    assert.equal(u.calls.length, calls)
    await u.setTask(closed(opened))
    assert.deepEqual([u.record().epoch, u.record().phase], [epoch + 1, STORED.pending])
    await assertHeldThenAsks(u, epoch + 1, calls)
  })
})
caseTest('TBNS-DT-09', 'undecided work', 'B: while the archive is unreadable, work opened only in ' + UNDECIDED.map(([l]) => l).join(' / ') + ' leaves the round as it is (a request in flight not aborted) and the page active; readable, it ends the round when the Project shows, and when it is archived a waiting round asks once and an answered one is shown as it was', async (t) => {
  await onBoards(t, cross(cross(ROUNDS, UNDECIDED), [['shown', false], ['archived', true]]), async (u, phase, bring, projectId, archived) => {
    const { epoch, calls } = await startedRound(u, phase, bring)
    await u.setTask(work(projectId))
    assert.deepEqual([u.record().epoch, u.record().phase, ...await titlesRead(u), u.calls.length], [epoch, phase, PHASE.active, [], calls])
    if (phase === STORED.running) assert.equal(u.calls[0][2].aborted, false)
    u.answer = () => answerWith('fbtest new')
    u.archive = readable(HIDDEN.projectSessionId, ...(archived ? [VISIBLE.projectSessionId] : []))
    await u.announce()
    await u.pass(SUG.emptyMs)
    if (!archived) return assert.deepEqual([u.record().phase, ...await titlesRead(u), u.calls.length], [STORED.active, PHASE.active, [], calls])
    assert.equal(u.record().epoch, epoch)
    if (phase === STORED.running) return assert.deepEqual([u.calls.length, u.calls[0][2].aborted], [1, false])
    return assert.deepEqual([...await titlesRead(u), u.calls.length], phase === PHASE.ready ? [PHASE.ready, ['fbtest old'], 1] : [PHASE.ready, ['fbtest new'], 1])
  })
})
caseTest('TBNS-DT-10', 'no open task anywhere', 'B: closing the last open task while the archive is unreadable empties the board whichever Project it was in (' + [...CERTAIN, ...UNDECIDED].map(([l]) => l).join(' / ') + '): the next epoch, pending and held; several such emptyings ask once for the board, for the last (a Project emptied with it asks for itself, PNS 2)', async (t) => {
  await onBoards(t, [...CERTAIN, ...UNDECIDED], async (u, projectId) => {
    const opened = work(projectId)
    await u.setTask(opened)
    await u.empty()
    const { epoch, phase } = u.record()
    assert.equal(phase, STORED.active, 'precondition: the other task is open')
    u.archive = UNREADABLE.throwing
    await u.setTask(closed(opened))
    assert.deepEqual([u.record().epoch, u.record().phase], [epoch + 1, STORED.pending])
    await u.pass(SUG.emptyMs * 2)
    await u.empty()
    assert.deepEqual([u.record().epoch, u.record().phase, u.calls.length], [epoch + 2, STORED.pending, 0])
    await assertHeldThenAsks(u, epoch + 2, 0)
  })
})
/** [label, steps(u) over a wait that began at 0, when the one request is due]. */
const RESTARTS = Object.freeze([
  ['another service announced', async (u) => { await u.pass(2000); await u.announce('fbtestOther') }, SUG.emptyMs],
  ['the registry announced, readable all along', async (u) => { await u.pass(2000); await u.announce() }, 2000 + SUG.emptyMs],
  ['announced at the last moment', async (u) => { await u.pass(SUG.emptyMs - 1); await u.announce() }, 2 * SUG.emptyMs - 1],
  ['unreadable for a part nothing told of', async (u) => { await u.pass(1000); u.archive = UNREADABLE.missing; await u.pass(1000); u.archive = readable(HIDDEN.projectSessionId); await u.announce() }, 2000 + SUG.emptyMs],
])
caseTest('TBNS-BVA-05', 'announced during the wait', 'B: the registry announced during a running wait starts the ' + SUG.emptyMs + ' ms again from there, also when the archive was unreadable only for a part of it; another service does not: ' + RESTARTS.map(([l]) => l).join(' / '), async (t) => {
  await onBoards(t, RESTARTS, async (u, steps, due) => {
    u.answer = () => answerWith('fbtest new')
    await u.empty()
    const { epoch } = u.record()
    const start = Date.now()
    await steps(u)
    await u.pass(start + due - Date.now() - 1)
    assert.equal(u.calls.length, 0, 'not before ' + due)
    await u.pass(1)
    await u.pass(HOUR)
    assert.deepEqual([u.calls.length, u.record().epoch, ...await titlesRead(u)], [1, epoch, PHASE.ready, ['fbtest new']])
  })
})

// ---------------------------------------------------------------- D: the moment before a request leaves, and after
/** A round whose `running` record is being written: `durable()` lets the write end. */
async function writingRunning(u) {
  const disk = deferred()
  let writing = false
  u.write = (next) => { if (next.suggestions?.phase !== STORED.running) return undefined; writing = true; return disk.promise }
  await u.empty()
  await u.pass(SUG.emptyMs)
  assert.deepEqual([writing, u.calls.length], [true, 0], 'precondition: the write is out')
  return async () => { u.write = undefined; disk.resolve(); await u.pass(SUG.emptyMs) }
}
caseTest('TBNS-ST-15', 'round gone while it is recorded', 'D: nothing is sent when the round no longer stands once its running record is durable: the board unloaded while that write was out, or open work in an archived Project that turned visible, without any event, during the wait, so that the same commit stores active; left alone, the request goes out', async (t) => {
  await onBoards(t, [
    ['unloaded', (u) => u.suggestions.dispose(), 0], ['nothing happened', () => {}, 1],
  ], async (u, change, requests) => {
    await u.setTask(work(HIDDEN.id))
    const durable = await writingRunning(u)
    change(u)
    await durable()
    assert.equal(u.calls.length, requests, 'requests, now ' + JSON.stringify(u.record()))
  })
  await onBoards(t, [['turned visible during the wait']], async (u) => {
    await u.setTask(work(HIDDEN.id))
    await u.empty()
    await u.pass(SUG.emptyMs - 1)
    assert.equal(u.record().phase, STORED.pending, 'precondition')
    u.archive = readable()
    await u.pass(1)
    assert.deepEqual([u.calls.length, u.record().phase, (await u.read()).phase], [0, STORED.active, PHASE.active])
  })
})
caseTest('TBNS-ST-16', 'unloaded in flight', 'D: unloading the board while a request is in flight aborts its signal', async (t) => {
  const u = await unitFor(t, { answer: () => new Promise(() => {}) })
  await u.empty()
  await u.pass(SUG.emptyMs)
  const [[, , signal]] = u.calls
  assert.equal(signal.aborted, false, 'precondition')
  u.suggestions.dispose()
  assert.equal(signal.aborted, true)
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
