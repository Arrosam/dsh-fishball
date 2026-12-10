/**
 * T9 integration (ARCHITECTURE.md §2.7 session port and wiring, §2.8, §5.2): HT-PORT, HT-INT, HT-T9-L1/L2/L3 and
 * HT-T9-RB over the T9 rig (t9-fixtures.mjs): a real in-process DSH, core's real manager session and its
 * historyPort(), the real SessionStore, journal, fence and coordinator; the model answers at once. Rotations are
 * triggered as in production: a seeded manager log (§8.1) scanned at resume(), or DSH's own compactNow followed
 * by a settled turn, observed through the manager's session/event hook.
 *
 * Techniques: DT (port refusals, layer-2 resolution, late write vs end-seed, release paths, recovery pairings),
 * ST (quiesce → fn → reopen; publish → reopen; generation life cycle across restarts), BVA (the lease window from
 * the first post-publication write to the complete write).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { settleFor } from 'fishball-test-helpers/wait'
import { rejectsHistory, nth, hostError } from './b6-fixtures.mjs'
import { REQ, T9, barrier, crashAt, cutRun, gate, holdLease, idOf, t9Modules, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
const VALUE = Object.freeze({ fnResult: 'fbtest-ht-t9-quiesce-value', fnError: 'fbtest-ht-t9-quiesce-error', unrelated: 'session-fbtest-ht-t9-unrelated', next: 'fbtest-ht-t9-next' })
/** A late owner message in the old log (§2.8 layer 3) and the text of a successor write (§2.6). */
const TEXT = Object.freeze({ late: 'fbtest ht-t9 a stale tab message', write: 'fbtest ht-t9 successor write', reply: 'fbtest ht-t9 next reply' })
const ALL = Object.freeze(['cleaned', 'rolled-back', 'paused'])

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
  registerInterrupted(t)
  registerIntegration(t)
}

// ================================================================= HT-PORT: session.js historyPort() (§2.7)
function registerPort(t) {
  /** [row, reason, setup(s) → {p, agent, release}]: a live manager quiesce must refuse. */
  const REFUSALS = [
    ['busy (a turn is running)', REQ.reason.busy, async (s) => {
      const hold = gate()
      const p = await s.open({ coordinator: 'none', onRequest: () => hold.wait() })
      const agent = await p.manager.activate()
      await p.startTurn(agent, TEXT.write)
      return { p, agent, release: async () => { hold.open(); await agent.whenIdle() } }
    }],
    ['not-owned (the live manager was resumed by another owner)', REQ.reason.notOwned, async (s) => {
      const first = await s.open({ coordinator: 'none' })
      const id = idOf(await first.manager.activate())
      await first.close()
      const p = await s.open({ coordinator: 'none' })
      const handle = await p.resumeElsewhere(id)
      const agent = await p.manager.activate()
      assert.equal(idOf(agent), id, 'harness: the manager did not adopt the live session')
      return { p, agent, release: () => handle.dispose() }
    }],
  ]
  for (const [row, reason, setup] of REFUSALS) {
    t('HT-PORT-DT-01', row, 'quiesce with a ' + row + ' manager → history-deferred ' + reason + '; fn not run, manager live, pointer unchanged', async (tc) => {
      const s = scope(tc)
      const { p, agent, release } = await setup(s)
      const pointer = await s.home.pointerBytes()
      let ran = 0
      await rejectsHistory(p.port.quiesce(async () => { ran++ }), REQ.code.deferred, reason)
      assert.equal(ran, 0, 'fn ran')
      assert.equal(idOf(p.port.live()), idOf(agent), 'live() changed')
      assert.equal(idOf(p.ctx.agents.get(idOf(agent))), idOf(agent), 'the manager was disposed')
      assert.equal(await s.home.pointerBytes(), pointer, 'the pointer changed')
      await release()
    })
  }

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

  t('HT-PORT-ST-02', 'fn rejects', 'quiesce rejects with fn\'s own error and still reopens the manager on the pointer', async (tc) => {
    const s = scope(tc)
    const p = await s.open({ coordinator: 'none' })
    const id = idOf(await p.manager.activate())
    const error = new Error(VALUE.fnError)
    await assert.rejects(p.port.quiesce(async () => { throw error }), (e) => e === error)
    assert.equal(idOf(p.port.live() ?? await p.manager.activate()), id)
  })

  t('HT-PORT-ST-03', 'publish then reopen', 'publish inside quiesce writes and adopts the pointer; the slot reopens on it; reopen() returns the successor; the replaced id resolves to the manager (§2.8 layer 2)', async (tc) => {
    const s = scope(tc)
    const p = await s.open({ coordinator: 'none' })
    const old = idOf(await p.manager.activate())
    const successor = await p.createSession(REQ.successorPrefix + randomUUID())
    const next = { sessionId: successor, generation: 1, manifest: REQ.manifestRef(1) }
    let waiting
    await p.port.quiesce(async () => { await p.port.publish(next); waiting = p.manager.activate() })
    assert.deepEqual(p.port.recorded(), next, 'recorded()')
    assert.deepEqual(await s.home.pointer(), next, 'chat.json')
    assert.equal(idOf(await waiting), successor, 'a waiting activation got another session')
    assert.equal(idOf(await p.port.reopen()), successor, 'reopen()')
    const spy = nextSpy()
    assert.equal(idOf(await p.manager.resolveAgent(old, spy.next)), successor, 'resolveAgent(replaced id)')
    assert.equal(spy.calls.length, 0, 'the replaced id went to the default resolution')
    assert.equal(await p.manager.resolveAgent(VALUE.unrelated, spy.next), VALUE.next, 'an unrelated id')
  })

  t('HT-PORT-DT-02', 'invalid pointer', 'publish of a pointer journal.js refuses → history-publish-failed; recorded() and chat.json unchanged', async (tc) => {
    const s = scope(tc)
    const p = await s.open({ coordinator: 'none' })
    await p.manager.activate()
    const [before, bytes] = [p.port.recorded(), await s.home.pointerBytes()]
    await rejectsHistory(p.port.publish({ sessionId: idOf(p.port.live()), generation: -1 }), REQ.code.publishFailed)
    assert.deepEqual(p.port.recorded(), before)
    assert.equal(await s.home.pointerBytes(), bytes)
  })
}

// ================================================================= §2.8 layer 1: the old lease is kept until cleanup
function registerLayer1(t) {
  // BVA over the window: the first post-publication write, a participant step, retire, and the complete write.
  for (const [point, phase] of [['journal:published', 'after'], ['rebind', 'before'], ['retire', 'after'], ['journal:complete', 'after']]) {
    t('HT-T9-L1-BVA-01', point + ' ' + phase, 'held at ' + point + ' (' + phase + '): a resume of the old id is refused (SessionAlreadyOwnedError) and its lease is held; released, the generation is cleaned', async (tc) => {
      const s = scope(tc)
      const hold = barrier(point, phase)
      const { p, ready } = await seeded(s, { faults: hold.faults })
      await hold.reached
      const source = s.home.seeded.header.id
      await refusesResume(p, source, 'a stale resume of the old id')
      await assert.rejects(p.store.lease(source), 'the old id could be leased')
      hold.open()
      await ready
      assert.equal((await s.home.until(ALL)).state, 'cleaned')
      assert.equal(await p.exists(source), false, 'the old log was kept')
    })
  }
  /**
   * [row, run(s) → p, check(p, source)]: a job that ends without reaching cleaned releases the old lease. After the
   * undo the source is the live manager again (its own agent holds it, which needs the coordinator's lease gone);
   * otherwise nothing should hold it.
   */
  const RELEASES = [
    ['undo after publication (a participant rejects, no write)', async (s) => {
      const { p, ready } = await seeded(s, {}, (proc) => { proc.participants[1].fail = nth(1, hostError()) })
      await ready
      assert.equal((await s.home.latest()).state, REQ.rolledBack)
      return p
    }, async (p, source) => assert.equal(idOf(p.port.live() ?? await p.manager.activate()), source, 'the undo did not resume the source')],
    ['a crash at retire', async (s) => {
      const crash = crashAt('retire', 'before')
      const p = await s.open({ coordinator: 'rotation', seed: true, faults: crash.faults })
      await assert.rejects(p.ready(), (e) => e === crash.error)
      return p
    }, (p, source) => leaseFree(p, source, 'crash')],
    ['close() during the job', async (s) => {
      const hold = barrier('retire', 'before')
      const { p, ready } = await seeded(s, { faults: hold.faults })
      await hold.reached
      const closing = p.coordinator.close()
      hold.open()
      await closing
      await ready.catch(() => {})
      return p
    }, (p, source) => leaseFree(p, source, 'close')],
  ]
  for (const [row, run, check] of RELEASES) {
    t('HT-T9-L1-DT-01', row, 'the old lease is released when ' + row + ' ends the job before cleaned', async (tc) => {
      const s = scope(tc)
      const p = await run(s)
      // §2.7 wiring: on close() a running job finishes its current step and nothing new starts; none of these reaches cleaned.
      assert.notEqual((await s.home.latest()).state, 'cleaned', 'the job ran on to cleaned')
      await check(p, s.home.seeded.header.id)
    })
  }
  t('HT-T9-L1-DT-01', 'paused (the successor accepted a write)', 'a participant rejects after the successor accepted a write → paused, both logs kept, the old lease released', async (tc) => {
    const s = scope(tc)
    const hold = barrier('rebind', 'before')
    const { p, ready } = await seeded(s, { faults: hold.faults })
    await hold.reached
    p.participants[1].fail = nth(1, hostError())
    await p.turn(await p.manager.activate(), TEXT.write)
    hold.open()
    await ready
    const j = await s.home.until(ALL)
    assert.equal(j.state, REQ.paused)
    const source = s.home.seeded.header.id
    assert.ok(await p.exists(source) && await p.exists(j.successor.sessionId), 'both logs kept')
    await leaseFree(p, source, 'paused')
  })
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
    ['any old id under a generation-0 pointer', async (s) => {
      const p = await s.open({ coordinator: 'none', seed: true })
      return { p, asked: VALUE.unrelated }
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

// ================================================================= §2.8 layer 3: late-write guard before deletion
function registerLayer3(t) {
  /** [row, write(p, source)]: after a restart (no lease), something resumes the old id before cleanup. */
  const ROWS = [
    ['an owner message stored in the old log', async (p, source) => {
      const handle = await p.resumeElsewhere(source)
      await p.turn(handle.agent, TEXT.late).catch(() => {})
      await handle.dispose()
    }, true],
    ['a resume that leaves only session/end-seed', async (p, source) => { await (await p.resumeElsewhere(source)).dispose() }, false],
  ]
  for (const [row, write, accepted] of ROWS) {
    t('HT-T9-L3-DT-01', row, row + ' after frozenHead → ' + (accepted ? 'no deletion: complete → paused (history-late-write), both logs kept, trim paused' : 'not a write: cleanup removes the old log'), async (tc) => {
      const s = scope(tc)
      const { source } = await cut(s, 'journal:complete', 'after')
      const p = await s.open({ coordinator: 'rotation' })
      await p.manager.activate()
      await write(p, source)
      const frozenHead = (await s.home.latest()).frozenHead
      const after = (await p.events(source)).filter((e) => e.seq > frozenHead).map((e) => e.type)
      assert.equal(after.some((type) => type !== REQ.notAWrite), accepted, 'harness: events after frozenHead ' + after.join(','))
      await p.coordinator.resume()
      const j = await s.home.until(ALL)
      if (!accepted) {
        assert.equal(j.state, 'cleaned')
        return assert.equal(await p.exists(source), false, 'the old log was kept')
      }
      assert.equal(j.state, REQ.paused)
      assert.deepEqual(j.failure, { code: REQ.code.lateWrite, at: 'complete' })
      assert.ok(await p.exists(source), 'the old log was deleted')
      assert.ok(await p.exists(j.successor.sessionId), 'the successor was deleted')
      assert.ok((await p.events(source)).some((e) => JSON.stringify(e.data ?? {}).includes(TEXT.late)), 'the late message is not in the old log')
      assert.equal((await s.home.pointer()).sessionId, j.successor.sessionId)
      // trim stops: another boundary starts no generation
      const generations = await s.home.generations()
      await p.boundary(p.port.live() ?? await p.manager.activate())
      await p.quiet()
      assert.deepEqual(await s.home.generations(), generations, 'a paused trim started a generation')
    })
  }
}

// ================================================================= §2.8 interrupted rollback after publication
function registerInterrupted(t) {
  /** A post-publication undo (participant rejects, no write) cut at its own pointer write (the second one). */
  const interrupted = (s, phase = 'after') => cut(s, 'pointer', phase, { occurrence: 2, setup: (p) => { p.participants[1].fail = nth(1, hostError()) } })
  /**
   * [row, phase of the cut, the pointer then names]: either way the journal is past published with a failure. §2.10
   * "Consequences": a bare recovery.js recover() refuses (history-rollback-interrupted, nothing changed) only while the
   * intent still needs the flip (pointer on the successor); once the pointer names the source it finishes the roll back.
   */
  const CUTS = [['before the undo\'s pointer write', 'before', 'successor'], ['after the undo\'s pointer write', 'after', 'source']]
  const bareTitle = (names) => (names === 'source'
    ? 'a bare recovery.js recover() finishes the roll back: rolled-back with the failure, successor, archives and backup gone'
    : 'a bare recovery.js recover() refuses (history-rollback-interrupted) and changes nothing')

  for (const [row, phase, names] of CUTS) {
    t('HT-T9-RB-DT-01', row, 'undo cut ' + row + ' (pointer on the ' + names + '), intent journaled: ' + bareTitle(names) + '; the app\'s start ends rolled-back, one resumable manager on the source, never a damaged record', async (tc) => {
      const s = scope(tc)
      const { source, journal } = await interrupted(s, phase)
      assert.ok(REQ.recovery.forward.includes(journal.state), 'harness: journal ' + journal.state)
      assert.ok(journal.failure, 'the undo did not journal its intent (failure) first (§2.8)')
      const pointed = names === 'source' ? source : journal.successor.sessionId
      assert.equal((await s.home.pointer()).sessionId, pointed, 'harness: the pointer does not name the ' + names)
      const journalFile = await s.home.journalPath(journal.generation)
      const bytes = { pointer: await s.home.pointerBytes(), journal: await fsp.readFile(journalFile, 'utf8') }
      const bare = await s.open({ coordinator: 'none', recover: false })
      const M = await t9Modules()
      const recovered = M.recovery.recover({ files: await s.home.files(), store: bare.store, durable: M.durable.createDurableFiles() })
      if (names === 'source') {
        await recovered
        const done = await s.home.latest()
        assert.deepEqual([done.state, done.failure], [REQ.rolledBack, journal.failure], 'the bare recovery did not finish the roll back')
        assert.deepEqual(await s.home.pointer(), { sessionId: source })
        assert.equal(await bare.exists(journal.successor.sessionId), false, 'the successor was kept')
        for (const a of journal.archives) assert.equal(await bare.exists(a.sessionId), false, 'archive ' + a.sessionId + ' was kept')
        assert.equal(await s.home.backupExists(journal.generation), false, 'the backup was kept')
      } else {
        // No flip is available to a bare recovery.js recover(), so it fails closed.
        await rejectsHistory(recovered, REQ.code.rollbackInterrupted)
        assert.equal(await s.home.pointerBytes(), bytes.pointer)
        assert.equal(await fsp.readFile(journalFile, 'utf8'), bytes.journal)
      }
      await bare.close()
      const p = await s.open({ coordinator: 'rotation' })
      assert.equal((await s.home.latest()).state, REQ.rolledBack, 'the start did not replay the undo')
      assert.deepEqual(await s.home.pointer(), { sessionId: source })
      assert.equal(idOf(await p.manager.activate()), source, 'no resumable manager on the source')
      assert.equal(p.logs.filter((l) => l.text.toLowerCase().includes(REQ.damaged)).length, 0, 'logged as a damaged record')
    })
  }

  t('HT-T9-RB-DT-02', 'a participant rejects during the undo', 'any non-crash failure inside the post-publication undo ends the generation paused (failure kept), both sessions kept', async (tc) => {
    const s = scope(tc)
    const { p, ready } = await seeded(s, {}, (proc) => { proc.participants[1].fail = (change) => hostError() })
    await ready
    const j = await s.home.until(ALL)
    assert.equal(j.state, REQ.paused)
    assert.ok(j.failure, 'no failure journaled')
    assert.ok(await p.exists(s.home.seeded.header.id) && await p.exists(j.successor.sessionId), 'both sessions kept')
  })

  t('HT-T9-RB-ST-02', 'by hand', 'moving history/<g>/ out of history/ lets the next start resume the source', async (tc) => {
    const s = scope(tc)
    const { source, journal } = await interrupted(s)
    const folder = path.dirname(await s.home.journalPath(journal.generation))
    const parked = path.join(s.home.root, T9.dirs.parked)
    await fsp.mkdir(parked, { recursive: true })
    await fsp.rename(folder, path.join(parked, path.basename(folder)))
    const p = await s.open({ coordinator: 'rotation' })
    assert.equal(idOf(await p.manager.activate()), source)
  })

  t('HT-T9-RB-DT-03', 'published + source', 'published with the pointer on the source (rename lost) still rolls back: rolled-back, the manager resumes the source', async (tc) => {
    const s = scope(tc)
    const { source } = await cut(s, 'journal:published', 'after')
    await (await s.home.files()).writePointer({ sessionId: source })
    const p = await s.open({ coordinator: 'rotation' })
    assert.equal((await s.home.latest()).state, REQ.rolledBack)
    assert.equal(idOf(await p.manager.activate()), source)
  })
}

// ================================================================= HT-INT (§5.2, core in-process)
function registerIntegration(t) {
  t('HT-INT-01', 'compaction → settled turn → rotation → restart', 'DSH compactNow then a settled turn rotates through the session/event hook; after a restart the manager resumes on the successor and answers the next turn there', async (tc) => {
    const s = scope(tc)
    const first = await s.open({ coordinator: 'rotation' })
    const agent = await first.ready()
    const source = idOf(agent)
    await first.boundary(agent)
    const j = await s.home.until(ALL)
    assert.equal(j.state, 'cleaned')
    assert.equal(j.sourceSessionId, source)
    assert.equal(idOf(first.port.live()), j.successor.sessionId, 'not reopened on the successor')
    await first.close()
    const second = await s.open({ coordinator: 'rotation' })
    const manager = await second.ready()
    assert.equal(idOf(manager), j.successor.sessionId, 'the restart did not resume the successor')
    await second.turn(manager, TEXT.reply)
    assert.ok((await second.events(j.successor.sessionId)).some((e) => e.type === T9.event.assistant && e.seq > j.successor.stagedHead), 'no reply in the successor')
    assert.equal(await second.exists(source), false, 'the old log was kept')
  })

  t('HT-INT-03', 'a blocker defers, then the next boundary rotates', 'a participant blocker (an open card) defers at the fence: no publication, nothing lost; cleared, the next boundary finishes the generation', async (tc) => {
    const s = scope(tc)
    const p = await s.open({ coordinator: 'rotation' })
    const agent = await p.ready()
    p.participants[0].codes = ['rebind-question-open']
    await p.boundary(agent)
    await p.quiet()
    const j = await s.home.latest()
    assert.equal(j.state, 'archive-verified', 'the fence did not defer')
    assert.equal((await s.home.pointer()).sessionId, idOf(agent))
    p.participants[0].codes = []
    await p.boundary(p.port.live() ?? await p.manager.activate())
    const done = await s.home.until(ALL)
    assert.equal(done.state, 'cleaned')
    assert.equal(done.generation, j.generation, 'the deferred generation was not continued')
  })

  t('HT-INT-04', 'createHistory without the preset row', 'createHistory over the real port: no row → no new rotation (rowAbsent logged), but an interrupted generation still recovers and finishes', async (tc) => {
    const s = scope(tc)
    const { journal } = await cut(s, 'rebind', 'before')
    const p = await s.open({ coordinator: 'history' })
    await p.ready()
    const done = await s.home.until(ALL)
    assert.equal(done.state, 'cleaned')
    assert.equal(done.generation, journal.generation)
    assert.equal(idOf(p.port.live()), journal.successor.sessionId)
    const generations = await s.home.generations()
    await p.boundary(p.port.live())
    await p.quiet()
    assert.deepEqual(await s.home.generations(), generations, 'a rotation started without the row')
  })

  t('HT-INT-04', 'enabled false', 'enabled(live) false: a boundary starts no generation, silently', async (tc) => {
    const s = scope(tc)
    const p = await s.open({ coordinator: 'rotation', enabled: () => false })
    await p.boundary(await p.ready())
    await p.quiet()
    assert.deepEqual(await s.home.generations(), [])
  })

  /** [row, event(compactionEnd)] observed on the manager after a cleaned generation, then a settled assistant message. */
  const OBSERVED = [
    ['the same compaction/end again (duplicate)', (end) => end],
    ['a failed compaction/end', (end) => ({ ...end, data: { ...end.data, compactionId: randomUUID(), error: { message: 'fbtest ht-t9 failed' } } })],
  ]
  for (const [row, eventOf] of OBSERVED) {
    t('HT-INT-07', row, row + ' followed by a settled attempt creates no job', async (tc) => {
      const s = scope(tc)
      const p = await s.open({ coordinator: 'rotation' })
      const agent = await p.ready()
      await p.boundary(agent)
      await s.home.until(ALL)
      const live = p.port.live()
      const { trigger } = await s.home.latest()
      const generations = await s.home.generations()
      // The covered boundary's own end, as the manager's hook would see it again (the old log is already removed).
      p.coordinator.observe(live, eventOf({ type: T9.event.compactionEnd, seq: trigger.endSeq, time: Date.now(), data: { compactionId: trigger.compactionId } }))
      await p.turn(live, TEXT.reply)
      await p.quiet()
      assert.deepEqual(await s.home.generations(), generations)
    })
  }

  t('HT-INT-05', 'a second process holds the old lease', 'another process leasing the old session makes the fence defer (lease): nothing published, the source unchanged; once it lets go, the generation finishes', async (tc) => {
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
    assert.equal(j?.state, 'archive-verified', 'the fence did not defer')
    assert.ok(p.logText(REQ.reason.lease).length > 0, 'no deferred log with the lease reason')
    assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'published while another process held the lease')
    assert.equal(j.successor, undefined, 'a successor was staged')
    await holder.stop()
    await p.manager.activate()
    p.coordinator.notice({ sessionId: source, ...j.trigger })
    const done = await s.home.until(ALL)
    assert.equal(done.state, 'cleaned')
    assert.equal(done.generation, j.generation, 'the deferred generation was not continued')
  })
}