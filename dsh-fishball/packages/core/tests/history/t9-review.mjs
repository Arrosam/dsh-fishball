/**
 * HT-REV: regression cases for the independent review of the history trim (P1-1 … P3-12), black box from the
 * review's "Test:" lines and ARCHITECTURE.md §2.6–2.8. The principle every case checks: when the disk pointer, the
 * journal or ownership is uncertain, both copies are preserved and the rotation stops; nothing is deleted on a cached
 * or in-memory belief. Rig: t9-fixtures.mjs (real in-process DSH, core's manager session and port, real
 * SessionStore, journal, fence, coordinator).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { LOG, Rig, historyError, hostError } from './b6-fixtures.mjs'
import { REQ as RBD } from './b5-fixtures.mjs'
import { cardWorld } from './b5-questions.mjs'
import { FIX, text } from './b1-log.mjs'
import { SourceLog, baseOptions, successorModule } from './b3-fixtures.mjs'
import { moduleOf } from './b2-fixtures.mjs'
import { SPY as FS, spyFs } from './b4-durable.mjs'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { settleFor } from 'fishball-test-helpers/wait'
import { REQ, T9, barrier, cutRun, idOf, spawnChild, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
/** A one-letter change inside a stored text block (the JSON line stays valid). */
const DAMAGE = Object.freeze({ textKey: '"text":"', letter: /[a-z]/, from: 'a', to: 'b', blocker: 'rebind-question-open' })
/** Changes one letter of the first text block in a stored session file. */
async function damageText(file) {
  const text = await fsp.readFile(file, 'utf8')
  const at = text.indexOf(DAMAGE.textKey) + DAMAGE.textKey.length
  const i = text.slice(at).search(DAMAGE.letter) + at
  await fsp.writeFile(file, text.slice(0, i) + (text[i] === DAMAGE.from ? DAMAGE.to : DAMAGE.from) + text.slice(i + 1))
}
const locationOf = async (p, id) => (await p.ctx.sessionPersistence.stat(id)).location.path
/**
 * A second writer (a stale tab's POST: DSH resumes the session and stores the owner's message); answers whether
 * the message was accepted. A refused resume (the session is leased) accepts nothing.
 */
async function staleWrite(p, id, text) {
  const handle = await p.resumeElsewhere(id).catch(() => undefined)
  if (!handle) return false
  await p.turn(handle.agent, text).catch(() => {})
  await handle.dispose()
  return true
}
/** Whether text is stored in any session the persistence lists (a cold read of each). */
async function storedSomewhere(p, text) {
  for (const id of await p.listed()) if (JSON.stringify(await p.events(id).catch(() => [])).includes(text)) return true
  return false
}
/** HT-REV-06: how long process B may take to start before it counts as waiting for A (harness bound). */
const SECOND = Object.freeze({ startMs: 15000, archivePoint: 'stage:' + REQ.successorPrefix + 'history-' })
/** HT-REV-10's split turn: the delivered nested send and the private sibling result of the compacted program call. */
const SPLIT = Object.freeze({
  send: 'fbtest ht-rev-10 the one delivered send', private: 'fbtest ht-rev-10 private sibling payload', code: 'await tools.message_user({})', calling: 'calling',
  asks: Object.freeze(['fbtest ht-rev-10 first ask', 'fbtest ht-rev-10 second ask', 'fbtest ht-rev-10 third ask']),
  replies: Object.freeze(['first reply', 'second reply', 'third reply']),
  dispatch: Object.freeze(['tool/ptc-dispatch-start', 'tool/ptc-dispatch']), privatePath: Object.freeze({ path: 'fbtest-private' }),
})
/**
 * Turn 2 holds a program step (run_code) whose nested dispatches are a delivered message_user send and a private
 * read; a compaction between turns shadows turn 1 through that step's result (the turn is split after its tool
 * step), turn 3 follows. Built with b3's SourceLog (DSH surface rules kept).
 */
function splitSendLog() {
  const b = new SourceLog()
  b.prelude()
  b.cutover()
  const t1 = b.open(SPLIT.asks[0])
  b.header()
  b.context()
  b.marker(b.close(SPLIT.replies[0]).reply)
  b.open(SPLIT.asks[1])
  const args = { code: SPLIT.code }
  b.say([text(SPLIT.calling), b.callBlock(FIX.tool.program, args)])
  const { callId, seq: call } = b.call(FIX.tool.program, args)
  b.ptc(callId, FIX.tool.send, { [FIX.tool.argument]: SPLIT.send }, { meta: { [FIX.tool.meta]: SPLIT.send } })
  b.ptc(callId, FIX.tool.other, SPLIT.privatePath)
  const result = b.result(callId, { content: SPLIT.private })
  b.events[result].sourceEventSeqs = [call]
  b.stepEnd()
  b.stepStart()
  b.marker(b.close(SPLIT.replies[1]).reply)
  b.between([t1.user, result])
  b.open(SPLIT.asks[2])
  b.marker(b.close(SPLIT.replies[2]).reply)
  return { events: b.events, callId }
}
/** HT-REV-11: a fresh generation's journal and backup (§2.1 shapes; generation 1 in an empty history folder). */
const FRESH = Object.freeze({
  prefix: 'fbtest-ht-rev-11-', fishball: 'fishball', pointer: 'chat.json', mkdir: 'mkdir', sourceFile: 'source.jsonl', sourceText: 'fbtest ht-rev-11 old log\n',
  journal: Object.freeze({ version: 1, generation: 1, state: 'pending', sourceSessionId: 'fbtest-rev-11-src', trigger: Object.freeze({ compactionId: 'fbtest-rev-11-cmp', endSeq: 1 }), archives: [], updatedAt: 1 }),
})
const freshTemps = new TempDirsHelper()
/**
 * Every folder the port's mkdir calls created under `within` (a recursive mkdir creates the whole chain) has its
 * parent opened and fsynced after that mkdir and before the rename that commits `file` (§2.2 durable.js: a directory
 * entry is durable only once its parent is synced).
 */
function assertChainDurable(log, file, within) {
  const rename = log.findIndex((e) => e.op === FS.rename && String(e.args[1]) === file)
  assert.ok(rename >= 0, 'harness: no rename onto ' + file)
  const made = log.map((e, i) => [e, i]).filter(([e, i]) => i < rename && e.op === FRESH.mkdir && e.file.startsWith(within))
  assert.ok(made.length > 0, 'harness: no folder was created for ' + file)
  for (const [e, at] of made) {
    for (let folder = e.file; folder !== within && folder.startsWith(within); folder = path.dirname(folder)) {
      const parent = path.dirname(folder)
      const opened = log.findIndex((x, i) => i > at && i < rename && x.op === FS.open && x.file === parent)
      const synced = log.findIndex((x, i) => i > opened && i < rename && x.op === FS.sync && x.file === parent)
      assert.ok(opened > at && synced > opened, 'the new folder ' + folder + ' is not made durable (no fsync of ' + parent + ') before ' + path.basename(file) + ' is committed')
    }
  }
}
/**
 * HT-REV-12: the event right after a completed compaction/end, and whether it settles the boundary (§2.2 B1, §2.7
 * trigger, Q4: the first assistant/message or assistant/attempt). Near misses: other events of the same turn.
 */
const SETTLES = Object.freeze([
  ['assistant/message', true], ['assistant/attempt', true],
  ['tool/result', false], ['user/message', false], ['turn/end', false], ['step/start', false],
])
const WRITE = Object.freeze({ forward: 'fbtest ht-rev-04 stale write during reopen', reverse: 'fbtest ht-rev-04 stale write before the undo deletes' })
const ALL = Object.freeze(['cleaned', 'rolled-back', 'paused'])

const scope = t9Scope
/** Runs fn once: the first call's outcome, later calls pass through to fallback. */
const once = (fn, fallback) => { let done = false; return (...args) => (done ? fallback(...args) : (done = true, fn(...args))) }
/** Settles a job: ready() (the job runs inside resume()), its outcome swallowed; answers the latest journal. */
async function settle(s, p) {
  await p.ready().catch(() => {})
  await p.quiet()
  return s.home.latest()
}
/** A seeded rotation process; setup(p) runs before ready() (the job runs inside it). */
async function seededReady(s, setup, options = {}) {
  const p = await s.open({ coordinator: 'rotation', seed: true, ...options })
  await setup?.(p)
  return { p, ready: p.ready() }
}
/** A restart as the app does it (recover in start, activation, resume); answers the new process. */
async function restart(s) {
  const p = await s.open({ coordinator: 'rotation' })
  await p.manager.activate().catch(() => {})
  await p.coordinator.resume().catch(() => {})
  await p.quiet()
  return p
}

/** HT-REV-09 (P2-9) [row, options]: one failure that rolls the first generation back. Shared with HT-STRESS. */
export const LEAKS = Object.freeze([
  ['seqmap.json persistence fails', { filesWrap: (files) => Object.freeze({ ...files, writeSeqMap: once(async () => { throw hostError() }, (...a) => files.writeSeqMap(...a)) }) }],
  ['retirement fails', { storeWrap: (store) => new Proxy(store, { get: (target, key) => (key === 'retire' ? once(async () => { throw hostError() }, (...a) => target.retire(...a)) : typeof target[key] === 'function' ? target[key].bind(target) : target[key]) }) }],
])
/**
 * HT-REV-09's scenario on scope s (t9Scope), shared with HT-STRESS (t9-flush.mjs): a seeded rotation with one
 * LEAKS failure rolls back without leftovers; after a reboot the next real boundary rotates and cleans.
 */
export async function leakRun(s, options) {
  const first = await s.open({ coordinator: 'rotation', seed: true, ...options })
  const failed = await settle(s, first)
  assert.ok(['rolled-back', 'paused'].includes(failed.state), 'harness: the generation did not fail (' + failed.state + ')')
  assert.equal(await s.home.backupExists(failed.generation), false, 'the failed generation kept its backup')
  for (const a of failed.archives) assert.equal(await first.exists(a.sessionId), false, 'the failed generation kept archive ' + a.sessionId)
  await first.close()
  const p = await restart(s)
  // A boundary that failed is not retried (§2.7); the next one is: a real compaction and a settled turn.
  await p.boundary(p.port.live() ?? await p.manager.activate())
  // The next rotation is a later generation; the latest journal is the failed one until its job writes.
  assert.equal((await s.home.untilAfter(failed.generation, ALL)).state, 'cleaned', 'no later rotation finished')
  assert.deepEqual((await p.listed()).sort(), await s.home.expectedSessions(), 'orphan or duplicate sessions')
  for (const g of await s.home.generations()) assert.equal(await s.home.backupExists(g), false, 'obsolete backup in generation ' + g)
}

export function registerT9ReviewCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, CASE, fn)

  // ============================================================== P1-1: a successful rename is a publication
  /** [row, options(s) for the first process]: the rename itself succeeds; what follows it fails. */
  const AFTER_RENAME = [
    ['the published journal write fails', () => ({
      filesWrap: (files) => {
        const write = once(async (j) => { if (j.state === 'published') throw hostError(); return files.writeJournal(j) }, (j) => files.writeJournal(j))
        return Object.freeze({ ...files, writeJournal: (j) => (j.state === 'published' ? write(j) : files.writeJournal(j)) })
      },
    })],
    ['the pointer read-back fails', () => ({
      portWrap: (port) => Object.freeze({ ...port, publish: once(async (next) => { await port.publish(next); throw await historyError(REQ.code.publishFailed) }, (next) => port.publish(next)) }),
    })],
  ]
  for (const [row, optionsOf] of AFTER_RENAME) {
    t('HT-REV-01', row, 'the pointer rename succeeded but ' + row + ': no rolled-back journal over a published pointer, source, successor and backup kept until cleanup; after a restart the successor is the manager', async (tc) => {
      const s = scope(tc)
      const p = await s.open({ coordinator: 'rotation', seed: true, ...optionsOf(s) })
      const j = await settle(s, p)
      const successor = j.successor?.sessionId
      assert.ok(successor, 'harness: no successor was staged')
      assert.equal((await s.home.pointer()).sessionId, successor, 'harness: the rename did not happen')
      assert.ok(await p.exists(successor), 'the pointed-to successor was deleted')
      assert.notEqual(j.state, REQ.rolledBack, 'the journal says rolled-back while the pointer names the successor')
      if (j.state !== 'cleaned') {
        assert.ok(await p.exists(s.home.seeded.header.id), 'the source was deleted before cleanup')
        assert.ok(await s.home.backupExists(j.generation), 'the backup was deleted before cleanup')
      }
      await p.close()
      const next = await restart(s)
      assert.equal((await s.home.pointer()).sessionId, successor, 'the restart moved the pointer')
      assert.equal(idOf(next.port.live()), successor, 'the rightful manager is not live after the restart')
    })
  }
  t('HT-REV-01', 'the disk pointer was replaced, the cached one was not', 'chat.json names another session while the port still caches the source: the rotation does not overwrite it and deletes nothing', async (tc) => {
    const s = scope(tc)
    const other = { sessionId: REQ.successorPrefix + 'ht-rev-01-other' }
    let replaced = false
    const p = await s.open({
      coordinator: 'rotation', seed: true,
      // just before the publication: the owner (or another core) moved the pointer on disk
      faults: async ({ point, phase }) => { if (!replaced && point === 'pointer' && phase === 'before') { replaced = true; await p.createSession(other.sessionId); await (await s.home.files()).writePointer(other) } },
    })
    const j = await settle(s, p)
    assert.ok(replaced, 'harness: the publication was not reached')
    assert.deepEqual(await s.home.pointer(), other, 'the disk pointer was overwritten')
    assert.ok(await p.exists(s.home.seeded.header.id), 'the source was deleted')
    assert.ok(await p.exists(j.successor.sessionId), 'the successor was deleted')
    assert.ok(await p.exists(other.sessionId), 'the pointed-to session was deleted')
  })

  // ============================================================== P1-2: app-ready keeps a fail-closed recovery closed
  /** [row, cut point, pointer change, the recovery code]: pairings recovery refuses (§2.5, §2.8). */
  const REFUSED = [
    ['complete, the pointer on the source', 'journal:complete', (src) => ({ sessionId: src }), REQ.code.rollbackInterrupted],
    ['retired, a pointer naming another session', 'journal:retired', () => ({ sessionId: REQ.successorPrefix + 'ht-rev-02-other' }), REQ.code.pointerUnknown],
  ]
  for (const [row, point, pointerOf, code] of REFUSED) {
    t('HT-REV-02', row, row + ': recovery refuses (' + code + '); app-ready resume() and a later notice advance nothing: pointer, journal, both sessions and the backup unchanged', async (tc) => {
      const s = scope(tc)
      const { source, journal } = await cutRun(s, point, 'after')
      await (await s.home.files()).writePointer(pointerOf(source))
      const journalFile = await s.home.journalPath(journal.generation)
      const before = { pointer: await s.home.pointerBytes(), journal: await fsp.readFile(journalFile, 'utf8'), backup: await s.home.backupExists(journal.generation) }
      assert.ok(before.backup, 'harness: no backup at ' + journal.state)
      const p = await s.open({ coordinator: 'rotation' })
      const refusal = await p.coordinator.recover().then(() => undefined, (e) => e)
      assert.equal(refusal?.code, code, 'harness: recovery did not refuse')
      await p.manager.activate().catch(() => {})
      await p.coordinator.resume().catch(() => {})
      p.coordinator.notice({ sessionId: source, ...journal.trigger })
      await p.quiet()
      assert.equal(await s.home.pointerBytes(), before.pointer, 'the pointer changed')
      assert.equal(await fsp.readFile(journalFile, 'utf8'), before.journal, 'the journal advanced')
      assert.ok(await p.exists(source), 'the source was deleted')
      assert.ok(await p.exists(journal.successor.sessionId), 'the successor was deleted')
      assert.ok(await s.home.backupExists(journal.generation), 'the backup was deleted')
    })
  }

  // ============================================================== P1-3: cleanup verifies the stored copies
  t('HT-REV-03', 'the successor\'s disk image damaged after reopen', 'the live successor stays intact but its stored seed is damaged: cleanup does not delete the source or the backup', async (tc) => {
    const s = scope(tc)
    let p
    const hold = barrier('rebind', 'before', { onReach: async () => damageText(await locationOf(p, (await s.home.latest()).successor.sessionId)) })
    p = await s.open({ coordinator: 'rotation', seed: true, faults: hold.faults })
    const ready = p.ready()
    await hold.reached
    hold.open()
    await ready.catch(() => {})
    await p.quiet()
    const j = await s.home.latest()
    assert.notEqual(j.state, 'cleaned', 'cleaned over a damaged stored successor')
    assert.ok(await p.exists(s.home.seeded.header.id), 'the source was deleted')
    assert.ok(await s.home.backupExists(j.generation), 'the backup was deleted')
  })
  t('HT-REV-03', 'an archive removed during a deferral', 'an archive verified before a deferral is gone when the job continues: no generation is cleaned without its stored archives; otherwise source and backup are kept', async (tc) => {
    const s = scope(tc)
    const { p, ready } = await seededReady(s, (proc) => { proc.participants[0].codes = [DAMAGE.blocker] })
    await ready
    const deferred = await s.home.latest()
    assert.equal(deferred.state, 'archive-verified', 'harness: the fence did not defer')
    const archive = deferred.archives[0].sessionId
    await fsp.rm(path.dirname(await locationOf(p, archive)), { recursive: true, force: true })
    p.participants[0].codes = []
    p.coordinator.notice({ sessionId: s.home.seeded.header.id, ...deferred.trigger })
    // A fixed implementation may stay 'complete' (copies kept), so this wait is bounded and its timeout is not a failure.
    await s.home.until(ALL, SECOND.startMs).catch(() => {})
    await p.quiet()
    const j = await s.home.latest()
    if (j.state === 'cleaned') {
      for (const a of j.archives) assert.ok(await p.exists(a.sessionId), 'cleaned while archive ' + a.sessionId + ' is not stored')
      return
    }
    assert.ok(await p.exists(s.home.seeded.header.id), 'the source was deleted')
    if (j.backup) assert.ok(await s.home.backupExists(j.generation), 'the backup was deleted')
  })

  // ============================================================== P1-4: no write between verification and deletion
  /** [row, barrier (point, phase), the session written, setup(p)]: a second writer at that moment. */
  const WRITERS = [
    ['the old log during reopen (forward)', (point) => point === 'rebind', 'before', (j) => j.sourceSessionId, WRITE.forward, () => {}],
    ['the successor just before the undo deletes it (reverse)', (point) => point.startsWith('remove:' + REQ.successorPrefix) && !point.includes('history'), 'before', (j) => j.successor.sessionId, WRITE.reverse,
      (p) => { p.participants[1].fail = (change) => (change.to !== p.home.seeded?.header.id ? hostError() : undefined) }],
  ]
  for (const [row, match, phase, target, text, setup] of WRITERS) {
    t('HT-REV-04', row, 'a second writer appends a unique owner message to ' + row + ': if it was accepted, its durable copy survives the job', async (tc) => {
      const s = scope(tc)
      let p
      let accepted
      const hold = barrier(match, phase, { onReach: async () => { accepted = await staleWrite(p, target(await s.home.latest()), text) } })
      p = await s.open({ coordinator: 'rotation', seed: true, faults: hold.faults })
      await setup(p)
      const ready = p.ready()
      await hold.reached
      hold.open()
      await ready.catch(() => {})
      await p.quiet()
      if (accepted) assert.ok(await storedSomewhere(p, text), 'the accepted message was deleted (state ' + (await s.home.latest()).state + ')')
    })
  }

  // ============================================================== P1-5: a post-publication rollback can be finished
  /** The forward rebind of the second participant fails once (no successor write): the post-publication undo runs. */
  const failForward = (p) => { p.participants[1].fail = (change) => (change.from === p.home.seeded.header.id && !p.failedOnce ? (p.failedOnce = true, hostError()) : undefined) }
  const isSuccessorRemoval = (point) => point.startsWith('remove:' + REQ.successorPrefix) && !point.includes('history')
  /**
   * [row, point, phase, occurrence]: every reverse write of the undo. The forward run passed 'rebind' before (its
   * rebind then failed, so no 'rebind' after) and the pointer before and after once.
   */
  const REVERSE = [
    ['the inverse rebind, before', 'rebind', 'before', 2], ['the inverse rebind, after', 'rebind', 'after', 1],
    ['the previous pointer, before its rename', 'pointer', 'before', 2], ['the previous pointer, after its rename', 'pointer', 'after', 2],
    ['the successor removal, before', isSuccessorRemoval, 'before', 1], ['the successor removal, after', isSuccessorRemoval, 'after', 1],
    ['the rolled-back journal, before', 'journal:rolled-back', 'before', 1],
  ]
  for (const [row, point, phase, occurrence] of REVERSE) {
    t('HT-REV-05', row, 'a crash at ' + row + ' of the post-publication undo, then a restart: one resumable manager on a stored session, and every reference names it', async (tc) => {
      const s = scope(tc)
      const { proc } = await cutRun(s, point, phase, { occurrence, setup: failForward })
      const p = await restart(s)
      const pointer = await s.home.pointer()
      assert.ok(await p.exists(pointer.sessionId), 'the pointer names no stored session')
      assert.equal(idOf(await p.manager.activate().catch(() => undefined)), pointer.sessionId, 'no resumable manager after the restart')
      for (const [i, participant] of p.participants.entries()) {
        const last = [...proc.participants[i].changes, ...participant.changes].at(-1)
        assert.equal(last?.to ?? s.home.seeded.header.id, pointer.sessionId, participant.id + ' names another session than the manager')
      }
    })
  }
  t('HT-REV-05', 'corrupt old bytes', 'a post-publication failure while the old log no longer matches its backup keeps the good successor as the manager', async (tc) => {
    const s = scope(tc)
    let p
    const hold = barrier('rebind', 'before', { onReach: async () => damageText(await locationOf(p, s.home.seeded.header.id)) })
    p = await s.open({ coordinator: 'rotation', seed: true, faults: hold.faults })
    failForward(p)
    const ready = p.ready()
    await hold.reached
    hold.open()
    await ready.catch(() => {})
    await p.quiet()
    const j = await s.home.latest()
    assert.equal((await s.home.pointer()).sessionId, j.successor.sessionId, 'switched back to a corrupt source')
    assert.ok(await p.exists(j.successor.sessionId), 'the good successor was deleted')
    assert.equal(idOf(p.port.live() ?? await p.manager.activate()), j.successor.sessionId)
  })

  // ============================================================== P1-7: an intent id is not proof of ownership
  /** The events of id before, then: id still stored with every one of them unchanged. */
  const unchanged = async (p, id, before, what) => {
    assert.ok(await p.exists(id), what + ' was deleted')
    assert.deepEqual((await p.events(id)).slice(0, before.length), before, what + ' changed')
  }
  t('HT-REV-07', 'archive intent collides with an unrelated session', 'the archive id the generation intends already names an unrelated stored session: stage refuses it and the rollback leaves that session untouched', async (tc) => {
    const s = scope(tc)
    const unrelated = REQ.successorPrefix + 'ht-rev-07-unrelated'
    const p = await s.open({ coordinator: 'rotation', seed: true, newId: (prefix) => (typeof prefix === 'string' ? unrelated : REQ.successorPrefix + randomUUID()) })
    await p.createSession(unrelated)
    const before = await p.events(unrelated)
    await p.ready().catch(() => {})
    await p.quiet()
    assert.equal((await s.home.latest())?.archives?.[0]?.sessionId, unrelated, 'harness: the intent is not the colliding id')
    await unchanged(p, unrelated, before, 'the unrelated session')
  })
  t('HT-REV-07', 'a shape-valid journal lists the source as an archive', 'restart over an archived journal whose archive id is the source: recovery does not remove the pointer target', async (tc) => {
    const s = scope(tc)
    const { source, journal } = await cutRun(s, 'journal:archived', 'after')
    const file = await s.home.journalPath(journal.generation)
    await fsp.writeFile(file, JSON.stringify({ ...journal, archives: journal.archives.map((a) => ({ ...a, sessionId: source })) }) + '\n')
    const probe = await s.open({ coordinator: 'none', recover: false })
    const before = await probe.events(source)
    await probe.close()
    const p = await restart(s)
    await unchanged(p, source, before, 'the source (the pointer target)')
  })

  // ============================================================== P1-6: one process-lock owner for a generation's writers
  t('HT-REV-06', 'process B starts while A is between its archive stage and the journal update', 'A (a child process) is suspended right after staging its archive; B starts on the same home: B neither removes A\'s archive nor rewrites A\'s journal while A holds the generation', async (tc) => {
    const s = scope(tc)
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

  // ============================================================== P1-8: the fenced card check keeps its manager id
  /**
   * [row, arrange(w)]: the questions participant (b5-questions' card world: a real card table, the waiting rows)
   * asked by the fence with the recorded manager id while X1 is absent (quiesce disposed the manager, so the page's
   * managerSessionId() is undefined). A provider question pending for that manager must block.
   */
  const FENCED = [
    ['pending before the pre-check', async (w) => { w.project(); w.setManager(undefined) }],
    ['arriving after the pre-check', async (w) => {
      assert.deepEqual(await w.blockers(), [], 'harness: the pre-check found a blocker')
      w.setManager(undefined)
      w.project()
    }],
  ]
  for (const [row, arrange] of FENCED) {
    t('HT-REV-08', row, 'a projected provider question ' + row + ', X1 absent: blockers(recorded manager id) holds ' + RBD.blocker.questionWaiting + ' (no publication until it is settled)', async (tc) => {
      const w = await cardWorld(tc)
      await arrange(w)
      assert.ok((await w.blockers()).includes(RBD.blocker.questionWaiting), 'the fenced check does not see the pending question')
    })
  }

  // ============================================================== P2-9: a rollback leaves no searchable leftovers
  for (const [row, options] of LEAKS) {
    t('HT-REV-09', row, row + ' → rolled back; after a reboot and a new rotation: no orphan successor or archive, no obsolete backup, each archived prose stored once', async (tc) => leakRun(scope(tc), options))
  }

  // ============================================================== P2-10: a split tool turn keeps one visible send
  t('HT-REV-10', 'split after a program step with a delivered send', 'the successor carries no nested dispatch of the dropped root call: the send is visible once (archived), and neither the send nor the private sibling payload stays in the successor', async () => {
    const { events, callId } = splitSendLog()
    const origin = { sessionId: FIX.session }
    const covered = (await moduleOf('coverage')).coverage(events, undefined, origin)
    const archived = (await moduleOf('projection')).project(covered.covered, origin)
      .flatMap((turn) => turn.assistant).filter((entry) => entry.blocks.some((block) => block.text === SPLIT.send))
    const successor = (await successorModule()).successorEvents(events, baseOptions()).events
    const dangling = successor.filter((e) => SPLIT.dispatch.includes(e.type) && e.data?.rootCallId === callId)
    const shown = successor.filter((e) => JSON.stringify(e.data ?? {}).includes(SPLIT.send))
    assert.equal(archived.length, 1, 'harness: the archive does not hold the send once')
    assert.deepEqual(dangling.map((e) => e.type), [], 'nested dispatches of the compacted root call were carried')
    assert.equal(shown.length, 0, 'the archived send is still in the successor')
    assert.equal(JSON.stringify(successor).includes(SPLIT.private), false, 'the private sibling payload is in the successor')
  })

  // ============================================================== P2-11: a new generation folder is itself durable
  /** [row, write(store, files, root) → the committed file]: the first file of a fresh folder chain. */
  const CHAINS = [
    ['a fresh generation\'s first journal', async (store) => { await store.writeJournal(structuredClone(FRESH.journal)); return store.paths(FRESH.journal.generation).journal }],
    ['a fresh backup folder\'s copy', async (store, files, root) => {
      const source = path.join(root, FRESH.sourceFile)
      await fsp.writeFile(source, FRESH.sourceText)
      const target = store.backupPath(FRESH.journal.generation, FRESH.sourceFile)
      await files.copyWithDigest(source, target)
      return target
    }],
  ]
  for (const [row, write] of CHAINS) {
    t('HT-REV-11', row, row + ': every folder created on the way is made durable (its parent fsynced) before the file is committed', async () => {
      await freshTemps.within(FRESH.prefix, async (root) => {
        const M = await moduleOf('journal')
        const spy = spyFs()
        const files = (await moduleOf('durable')).createDurableFiles(spy.port)
        const directory = path.join(root, FRESH.fishball)
        await fsp.mkdir(directory)
        const store = M.createJournalStore({ directory, pointerFile: path.join(directory, FRESH.pointer), now: () => FRESH.journal.updatedAt, files })
        const file = await write(store, files, root)
        assertChainDurable(spy.log, file, directory)
      })
    })
  }

  // ============================================================== P3-12: one eligibility rule for live triggers and restart scans
  for (const [type, settles] of SETTLES) {
    t('HT-REV-12', type, type + ' right after a completed compaction/end: the live trigger (observe → notice) and the restart scan (coverage) agree that it ' + (settles ? 'settles' : 'does not settle') + ' the boundary', async (tc) => {
      const { events, header } = LOG()
      const end = events.findLast((e) => e.type === REQ.event.compactionEnd && !e.data?.error)
      const next = { type, seq: end.seq + 1, time: end.time + 1, data: {} }
      // restart scan: the log as stored up to the end, then the one event
      const scanned = (await moduleOf('coverage')).coverage([...events.slice(0, end.seq + 1), next], undefined, { sessionId: header.id }) !== undefined
      // live trigger: the manager's session/event hook sees the end, then the event; a notice starts a job (enabled is asked)
      const rig = await Rig.create()
      tc.after(() => rig.dispose())
      const proc = await rig.boot()
      tc.after(() => proc.rotation.close())
      // The app's start without app-ready's resume() (which would scan the log itself): recovery, then the live manager.
      await proc.rotation.recover()
      await proc.manager.load()
      const live = { id: rig.source }
      proc.rotation.observe(live, end)
      proc.rotation.observe(live, next)
      await rig.quiet()
      const triggered = proc.enabledCalls.length > 0
      assert.equal(triggered, scanned, 'live trigger ' + triggered + ' vs restart scan ' + scanned)
      assert.equal(scanned, settles, 'not the §2.2 rule')
    })
  }
}
