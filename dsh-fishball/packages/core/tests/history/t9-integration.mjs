/**
 * T9 integration (ARCHITECTURE.md §2.3–§2.5, §4, §5.2) over the T9 rig: HT-PORT (the quiesce slot), HT-T9-L1/L2/L3
 * (the old lease kept to the end, the replaced id resolving to the manager, end-seed is not a write), HT-INT (the
 * real trigger, createHistory, a second process's lease), HT-REV (a pointer moved by hand, a second process mid-generation).
 * Techniques: DT (layer-2 resolution, release paths, recovery pairings), ST (quiesce → fn → reopen; a generation across
 * restarts), BVA (the lease window from the first post-publication write to the done write). HT-INT-08 (review round 9
 * P1 R4): core's plugin reload while a job waits for whenIdle.
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { settleFor } from 'fishball-test-helpers/wait'
import { nth, hostError } from './b6-fixtures.mjs'
import { HUNG, REQ, T9, barrier, bounded, cutRun, gate, holdLease, idOf, spawnChild, t9Modules, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
const VALUE = Object.freeze({ fnResult: 'fbtest-ht-t9-quiesce-value', unrelated: 'session-fbtest-ht-t9-unrelated', next: 'fbtest-ht-t9-next' })
/** The text of the next reply. */
const TEXT = Object.freeze({ reply: 'fbtest ht-t9 next reply' })
const ALL = REQ.terminal
/** HT-REV-06: how long process B may take to start before it counts as waiting for A (harness bound). */
const SECOND = Object.freeze({ startMs: 15000, archivePoint: 'stage:' + REQ.successorPrefix + 'history-' })

const scope = t9Scope
/** A seeded rotation process brought to the app's ready point; setup(p) runs before (the job runs inside ready()). */
async function seeded(s, options = {}, setup) {
  const p = await s.open({ coordinator: 'rotation', seed: true, ...options })
  await setup?.(p)
  return { p, ready: p.ready() }
}
const cut = cutRun
/** Whether an error (or one of its causes) is DSH's SessionAlreadyOwnedError. */
const owned = (error) => { for (let e = error; e; e = e.cause) if (e.name === REQ.ownedError || e.constructor?.name === REQ.ownedError) return true; return false }
const refusesResume = (p, id, what) => assert.rejects(p.resumeElsewhere(id).then((h) => h.dispose()), (e) => owned(e) || assert.fail(what + ': not SessionAlreadyOwnedError: ' + (e?.name + ' ' + e?.message)), what)
/** The source can be leased again (a stale tab's resume would succeed): the lease is released. */
const leaseFree = async (p, id, what) => { const lease = await p.store.lease(id).catch((e) => assert.fail(what + ': the old lease is still held (' + e?.name + ')')); await lease.release() }
/** A spy for resolveAgent's `next` (the default resolution). */
const nextSpy = () => { const calls = []; return { calls, next: async (...args) => { calls.push(args); return VALUE.next } } }

export function registerT9IntegrationCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, CASE, fn)
  registerPort(t)
  registerLayer1(t)
  registerLayer2(t)
  registerLayer3(t)
  registerIntegration(t)
  registerReload(t)
  registerReview(t)
}

// ================================================================= HT-PORT: session.js historyPort() (§2.7)
function registerPort(t) {
  t('HT-PORT-ST-01', 'idle owned', 'quiesce of an idle owned manager: disposed and X1 absent during fn, fn gets the pointer id, activate() waits and gets the reopened manager, quiesce settles with fn\'s value', async (tc) => {
    const s = scope(tc)
    const p = await s.open({ coordinator: 'none' })
    const id = idOf(await p.manager.activate())
    const seen = {}
    let waiting
    const value = await p.port.quiesce(async (frozen) => {
      Object.assign(seen, { frozen: { ...frozen }, live: p.port.live(), agent: p.ctx.agents.get(id), x1: p.manager.sessionId() })
      waiting = p.manager.activate()
      let settled = false
      waiting.then(() => { settled = true }, () => { settled = true })
      await settleFor(T9.wait.quietMs)
      seen.settledDuringFn = settled
      return VALUE.fnResult
    })
    assert.equal(value, VALUE.fnResult, 'quiesce did not settle with fn\'s value')
    assert.deepEqual(seen.frozen, { id }, 'fn argument')
    assert.equal(seen.live, undefined, 'live() during fn')
    assert.equal(seen.agent, undefined, 'the manager was not disposed during fn')
    assert.equal(seen.x1, undefined, 'X1 sessionId() during fn')
    assert.equal(seen.settledDuringFn, false, 'an activation during fn did not wait for the slot')
    assert.equal(idOf(await waiting), id, 'the waiting activation did not get the reopened manager')
    assert.equal(idOf(p.port.live()), id)
  })
}

// ================================================================= §2.8 layer 1: the old lease is kept to the end of the job
function registerLayer1(t) {
  // BVA over the window: the first post-publication write and the done write.
  for (const [point, phase] of [['journal:published', 'after'], ['journal:done', 'before']]) {
    t('HT-T9-L1-BVA-01', point + ' ' + phase, 'held at ' + point + ' (' + phase + '): a resume of the old id is refused (SessionAlreadyOwnedError) and its lease is held; released, the generation is done, the old log kept and its lease free', async (tc) => {
      const s = scope(tc)
      const hold = barrier(point, phase)
      const { p, ready } = await seeded(s, { faults: hold.faults })
      await hold.reached
      const source = s.home.seeded.header.id
      await refusesResume(p, source, 'a stale resume of the old id')
      await assert.rejects(p.store.lease(source), 'the old id could be leased')
      hold.open()
      await ready
      assert.equal((await s.home.until(ALL)).state, REQ.done)
      assert.equal(await p.exists(source), true, 'the old log was deleted')
      await leaseFree(p, source, 'after the job')
    })
  }
  /** [row, run(s) → p, check(p, source)]: a job that ends before done releases the old lease (after close() the source resumes as the manager). */
  const sourceResumes = (what) => async (p, source) => assert.equal(idOf(p.port.live() ?? await p.manager.activate()), source, what + ': the source did not resume as the manager')
  const RELEASES = [
    ['a finish failure after publication (a participant rejects once; R1: it stays published)', async (s) => {
      const { p, ready } = await seeded(s, {}, (proc) => { proc.participants[1].fail = nth(1, hostError()) })
      await ready
      assert.equal((await s.home.latest()).state, REQ.success.at(-2), 'harness: the generation is not published')
      return p
    }, (p, source) => leaseFree(p, source, 'finish failure')],
    // Held right after the staging journal write (inside the fence, before publication): close() makes the attempt end
    // before the switch (abandoned); the quiesce ends with the manager back on the source, which needs the fence's lease gone.
    ['close() during the job', async (s) => {
      const hold = barrier('journal:staging', 'after')
      const { p, ready } = await seeded(s, { faults: hold.faults })
      await hold.reached
      const closing = p.coordinator.close()
      hold.open()
      await closing
      await ready.catch(() => {})
      return p
    }, sourceResumes('close')],
  ]
  for (const [row, run, check] of RELEASES) {
    t('HT-T9-L1-DT-01', row, 'the old lease is released when ' + row + ' ends the job before done', async (tc) => {
      const s = scope(tc)
      const p = await run(s)
      // §2.7 wiring: on close() a running job finishes its current step and nothing new starts; none of these reaches done.
      assert.notEqual((await s.home.latest()).state, REQ.done, 'the job ran on to done')
      await check(p, s.home.seeded.header.id)
    })
  }
}

// ================================================================= §2.8 layer 2: the replaced id resolves to the manager
function registerLayer2(t) {
  /** [row, prepare(s) → {p, asked}, manager]: resolveAgent(asked, next) activates the manager, or leaves it to next. */
  const ROWS = [
    ['the replaced id, restart after publication before resume()', async (s) => {
      const { source } = await cut(s, 'rebind', 'before')
      return { p: await s.open({ coordinator: 'rotation' }), asked: source }
    }, true],
    ['an unrelated id, restart after publication', async (s) => {
      await cut(s, 'rebind', 'before')
      return { p: await s.open({ coordinator: 'rotation' }), asked: VALUE.unrelated }
    }, false],
    ['the replaced id when the manifest is unreadable', async (s) => {
      const { source, journal } = await cut(s, 'rebind', 'before')
      await fsp.writeFile((await s.home.files()).paths(journal.generation).manifest, '{"generation"')
      return { p: await s.open({ coordinator: 'none' }), asked: source }
    }, false],
  ]
  for (const [row, prepare, manager] of ROWS) {
    t('HT-T9-L2-DT-01', row, 'resolveAgent(' + row + ', next) → ' + (manager ? 'the manager on the pointer\'s session, next not called' : 'next'), async (tc) => {
      const s = scope(tc)
      const { p, asked } = await prepare(s)
      const spy = nextSpy()
      const got = await p.manager.resolveAgent(asked, spy.next)
      if (!manager) return assert.equal(got, VALUE.next)
      assert.equal(idOf(got), (await s.home.pointer()).sessionId, 'not the manager')
      assert.equal(spy.calls.length, 0, 'next was called')
      assert.equal(await p.exists(asked), true, 'harness: the old log is gone')
    })
  }
}

// ================================================================= §2.8 layer 3 / I6: not a late write
// An accepted owner message in the old log after done is HT-V3-LATE-DT-01 (t11-keep.mjs).
function registerLayer3(t) {
  t('HT-T9-L3-DT-01', 'a resume that leaves only session/end-seed', 'a resume of the old id of a done generation that leaves only session/end-seed after frozenHead is not a write: stays done on the successor, the old log kept', async (tc) => {
    const s = scope(tc)
    const { source } = await cut(s, 'journal:done', 'after')
    const p = await s.open({ coordinator: 'rotation' })
    await p.manager.activate()
    await (await p.resumeElsewhere(source)).dispose()
    const frozenHead = (await s.home.latest()).frozenHead
    const after = (await p.events(source)).filter((e) => e.seq > frozenHead).map((e) => e.type)
    assert.deepEqual(after.filter((type) => type !== REQ.notAWrite), [], 'harness: events after frozenHead ' + after.join(','))
    await p.coordinator.resume()
    await p.quiet()
    const j = await s.home.until(ALL)
    assert.equal(j.state, REQ.done)
    assert.equal((await s.home.pointer()).sessionId, j.successor.sessionId)
    assert.ok(await p.exists(source), 'the old log was deleted')
  })
}


// ================================================================= HT-INT (§5.2, core in-process)
function registerIntegration(t) {
  t('HT-INT-01', 'compaction → settled turn → rotation → restart', 'DSH compactNow then a settled turn rotates through the session/event hook to done; the source stays stored and a workspace member; after a restart the manager resumes on the successor and answers the next turn there', async (tc) => {
    const s = scope(tc)
    const first = await s.open({ coordinator: 'rotation' })
    const agent = await first.ready()
    const source = idOf(agent)
    await first.boundary(agent)
    const j = await s.home.until(ALL)
    assert.equal(j.state, REQ.done)
    assert.equal(j.sourceSessionId, source)
    // §2.6 "What is kept": the source is not retired; it stays a member of the manager's workspace.
    assert.equal(await first.member(source), true, 'the source is no longer a workspace member (or archived)')
    assert.equal(idOf(first.port.live()), j.successor.sessionId, 'not reopened on the successor')
    await first.close()
    const second = await s.open({ coordinator: 'rotation' })
    const manager = await second.ready()
    assert.equal(idOf(manager), j.successor.sessionId, 'the restart did not resume the successor')
    await second.turn(manager, TEXT.reply)
    assert.ok((await second.events(j.successor.sessionId)).some((e) => e.type === T9.event.assistant && e.seq > j.successor.stagedHead), 'no reply in the successor')
    assert.equal(await second.exists(source), true, 'the old log was deleted')
  })

  // A blocker's deferral and the next boundary (HT-INT-03): HT-ROT-DT-03 'archive-verified: a participant blocks'; enabled
  // false (HT-INT-04): HT-ROT-DT-01; a duplicate or failed compaction/end (HT-INT-07): HT-ROT-ST-11, HT-ROT-ST-01.
  t('HT-INT-04', 'createHistory without the preset row', 'createHistory over the real port: no row → no new rotation (rowAbsent logged), but an interrupted generation still recovers and finishes', async (tc) => {
    const s = scope(tc)
    const { journal } = await cut(s, 'rebind', 'before')
    const p = await s.open({ coordinator: 'history' })
    await p.ready()
    const done = await s.home.until(ALL)
    assert.equal(done.state, REQ.done)
    assert.equal(done.generation, journal.generation)
    assert.equal(idOf(p.port.live()), journal.successor.sessionId)
    const generations = await s.home.generations()
    await p.boundary(p.port.live())
    await p.quiet()
    assert.deepEqual(await s.home.generations(), generations, 'a rotation started without the row')
  })

  t('HT-INT-05', 'a second process holds the old lease', 'another process leasing the old session makes the fence defer (lease): no journal, nothing staged, the source unchanged; once it lets go, the next notice rotates to done in generation 1', async (tc) => {
    const s = scope(tc)
    let holder
    // The other process takes the lease in the fence's own window: after quiesce disposed the manager and before
    // the fence leases (§2.7 order: lock, blockers, lease), from a blockers() call made while no manager is live
    // (the coordinator may also ask for blockers earlier, while the live manager itself holds the lease).
    const { p, ready } = await seeded(s, {}, (proc) => {
      const own = proc.participants[0].blockers.bind(proc.participants[0])
      proc.participants[0].blockers = async (id) => { if (!proc.port.live()) holder ??= await holdLease(s.home.root, id); return own(id) }
    })
    tc.after(() => holder?.stop())
    await ready.catch(() => {})
    const source = s.home.seeded.header.id
    const j = await s.home.latest()
    assert.ok(holder, 'harness: the fence never asked for blockers')
    assert.equal(j, undefined, 'the deferral left a journal')
    assert.ok(p.logText(REQ.reason.lease).length > 0, 'no deferred log with the lease reason')
    assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'published while another process held the lease')
    await holder.stop()
    await p.manager.activate()
    p.coordinator.notice()
    const done = await s.home.until(ALL)
    assert.deepEqual([done.state, done.generation], [REQ.done, 1])
  })
}

// ================================================================= HT-INT-08: core's plugin reload (review round 9 P1 R4)
function registerReload(t) {
  t('HT-INT-08', 'reload while a job waits for whenIdle', 'R4: A\'s job waits in live.whenIdle() (the manager stays busy across the reload); A.close() is called but not awaited, as core\'s reload does; B, a second core over the same home in the same process, starts: no recovery refusal at its start, its manager activates on chat.json\'s session and its coordinator is not stopped (its next job rotates to done)', async (tc) => {
    const s = scope(tc)
    const busy = gate()
    const waiting = Promise.withResolvers()
    // A's port answers a live manager whose whenIdle() stays pending (a turn that outlives the reload).
    const a = await s.open({
      coordinator: 'rotation', seed: true,
      portWrap: (port) => Object.freeze({ ...port, live: () => ({ id: s.home.seeded.header.id, whenIdle: async () => { waiting.resolve(); await busy.wait() } }) }),
    })
    const source = s.home.seeded.header.id
    let closingA
    try {
      a.coordinator.notice()
      assert.notEqual(await bounded(waiting.promise), HUNG, 'harness: A\'s job never waited for whenIdle')
      closingA = a.close()
      const b = await s.open({ coordinator: 'rotation' })
      assert.deepEqual(b.logText(REQ.startRefusal).map((l) => l.text), [], 'B\'s start refused')
      const activated = await bounded(b.manager.activate())
      assert.ok(activated !== HUNG && !activated.error, 'B\'s manager did not activate: ' + (activated === HUNG ? 'hung' : activated.error?.message))
      assert.equal(idOf(activated.value), source, 'B\'s manager is not chat.json\'s session')
      await b.coordinator.resume()
      const j = await s.home.until(ALL)
      assert.deepEqual([j.state, j.sourceSessionId], [REQ.done, source], 'B\'s rotation')
      assert.equal(idOf(b.port.live()), j.successor.sessionId, 'B\'s manager after its rotation')
      const stopped = (await t9Modules()).constants.HISTORY.log.stopped.split('%s')[0]
      assert.deepEqual(b.logText(stopped).map((l) => l.text), [], 'B\'s coordinator stopped')
    } finally {
      busy.open()
      if (closingA) await bounded(closingA)
    }
  })
}

// ================================================================= HT-REV: an uncertain pointer or a second process keeps every copy
function registerReview(t) {
  /** [row, cut point, pointer change]: a published generation whose chat.json was moved by hand (§2.0 settle). */
  const MOVED = [
    ['published, the pointer moved back to the source', 'journal:published', (source) => ({ sessionId: source })],
  ]
  for (const [row, point, pointerOf] of MOVED) {
    t('HT-REV-02', row, row + ': the start does not refuse; the generation ends done with nothing rebound, chat.json untouched and its session the manager, both sessions kept', async (tc) => {
      const s = t9Scope(tc)
      const { source, journal } = await cutRun(s, point, 'after')
      await fsp.writeFile(s.home.pointerFile, JSON.stringify(pointerOf(source)) + '\n')
      const before = await s.home.pointerBytes()
      const p = await s.open({ coordinator: 'rotation' })
      assert.deepEqual(p.logText(REQ.startRefusal), [], 'the start refused')
      assert.equal(idOf(await p.manager.activate()), pointerOf(source).sessionId, 'the manager is not chat.json\'s session')
      await p.coordinator.resume()
      await p.quiet()
      assert.equal((await s.home.journalOf(journal.generation)).state, REQ.done)
      assert.equal(await s.home.pointerBytes(), before, 'the pointer changed')
      assert.deepEqual(p.participants.flatMap((x) => x.changes), [], 'a participant was rebound')
      assert.ok(await p.exists(source), 'the source was deleted')
      assert.ok(await p.exists(journal.successor.sessionId), 'the successor was deleted')
    })
  }

  t('HT-REV-06', 'process B starts while A is between its archive stage and the journal update', 'A (a child process) is suspended right after staging its archive; B starts on the same home: B neither removes A\'s archive nor rewrites A\'s journal while A holds the generation', async (tc) => {
    const s = t9Scope(tc)
    await (await s.open({ coordinator: 'none', seed: true })).close()
    const a = spawnChild({ mode: T9.child.mode.rotate, root: s.home.root, point: SECOND.archivePoint, prefix: true, phase: 'after' })
    tc.after(() => a.kill())
    await a.next(T9.child.message.reached)
    const journal = await s.home.latest()
    const archive = journal.archives[0]?.sessionId
    assert.ok(archive, 'harness: A journaled no archive intent')
    const journalBytes = await fsp.readFile(await s.home.journalPath(journal.generation), 'utf8')
    // B: a whole start (recover inside session.start) and app-ready; it may also wait for A's lock.
    const b = (async () => { const p = await s.open({ coordinator: 'rotation' }); await p.manager.activate().catch(() => {}); await p.coordinator.resume().catch(() => {}) })()
    await Promise.race([b.catch(() => {}), settleFor(SECOND.startMs)])
    const probe = await s.open({ coordinator: 'none', recover: false })
    assert.ok(await probe.exists(archive), 'B removed the archive A had just staged')
    assert.equal(await fsp.readFile(await s.home.journalPath(journal.generation), 'utf8'), journalBytes, 'B rewrote A\'s journal')
  })
}
