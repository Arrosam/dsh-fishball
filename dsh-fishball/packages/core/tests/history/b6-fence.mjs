/**
 * HT-FEN: fence.js createFence({ lockFile, store, registry, lock }) → { hold(id, minHead, fn) } (block B6;
 * ARCHITECTURE.md §2.7 "createFence", §2.3 "Preconditions at fenced"). Black box over the rig's FakeSessions
 * (lease, readCold), the real RebindRegistry with recording participants, and either a recording lock or
 * dsh-atomic-write's default withFileLock on a temp folder.
 *
 * Techniques: DT (each refusal in order: lock, blockers, lease, head → HistoryError history-deferred with the
 * documented reason, fn not run, nothing held), BVA (minHead at H - 1, H, H + 1, 0), ST (held while fn runs,
 * released after it resolves and after it rejects; the outcome propagates). HT-V2-DIR (§2.10 I7): the lock's folder is
 * made durable through the fence's durable port before the lock file is created in it.
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { settleFor } from 'fishball-test-helpers/wait'
import { REQ, Rig, hostError, modules, plain, rejectsHistory } from './b6-fixtures.mjs'
import { SPY, spyFs } from './b4-durable.mjs'

const FEN = Object.freeze({ mkdir: 'mkdir', blocker: 'rebind-card-open', other: 'rebind-notice-held', timeout: 'atomic-write: timed out waiting for the writer lock (HT-B6 stand-in)', result: 'fn-result', nested: 'nested', waitMs: 100, polls: 20 })

/** A one-holder-at-a-time stand-in for withFileLock(file, op) (not re-entrant): callers queue in order; log records each take and release. */
function mutexLock() {
  const lock = { log: [], tail: Promise.resolve() }
  lock.run = (file, op) => {
    const run = lock.tail.then(async () => { lock.log.push('lock'); try { return await op() } finally { lock.log.push('unlock') } })
    lock.tail = run.catch(() => {})
    return run
  }
  return lock
}

/** A recording stand-in for withFileLock(file, op): refuse = cannot be taken. */
function recordingLock({ refuse = false } = {}) {
  const lock = { held: 0, files: [] }
  lock.run = async (file, op) => {
    lock.files.push(file)
    if (refuse) throw new Error(FEN.timeout)
    lock.held++
    try { return await op() } finally { lock.held-- }
  }
  return lock
}

/** One fence over a fresh rig: {rig, lock, fence, lockFile, H, calls(op)}. */
async function fenceRig({ refuse, realLock = false, lock: given } = {}) {
  const M = await modules()
  const rig = await Rig.create()
  const registry = M.rebind.createRebindRegistry()
  for (const p of rig.participants) registry.register(p)
  const lockFile = path.join(rig.directory, REQ.lock.folder, REQ.lock.file)
  await fsp.mkdir(path.dirname(lockFile), { recursive: true })
  const lock = recordingLock({ refuse })
  const fence = M.fence.createFence({ lockFile, store: rig.store, registry, ...(realLock ? {} : { lock: (given ?? lock).run }) })
  const H = rig.store.archives.get(rig.source).events.at(-1).seq
  const calls = (op) => rig.store.calls.filter(([o, id]) => o === op && id === rig.source).length
  return { rig, lock, fence, lockFile, H, calls }
}

/** Nothing of the source is held: every lease taken was released, the lock is down. */
function assertNothingHeld({ rig, lock, calls }) {
  assert.equal(lock.held, 0, 'lock still held')
  assert.equal(calls('release'), calls('lease') - (rig.leaseRefused ? 1 : 0), 'every lease taken is released')
  assert.equal(rig.store.held.has(rig.source), Boolean(rig.preHeld), 'only another holder\'s lease remains')
}

export function registerFenceCases() {
  const withRig = (options, fn) => async () => {
    const f = await fenceRig(options)
    try { await fn(f) } finally { f.rig.dispose() }
  }

  caseTest('HT-FEN-EP-01', 'exports', 'fence.js exports createFence; hold is a function; HISTORY carries the two B6 codes and the lock file name', async () => {
    const M = await modules()
    assert.equal(typeof M.fence.createFence, 'function')
    const { HISTORY } = M.constants
    assert.equal(HISTORY.logCode.deferred, REQ.code.deferred)
    assert.equal(HISTORY.logCode.stepFailed, REQ.code.stepFailed)
    assert.equal(HISTORY.files.lock, REQ.lock.file)
    await withRig({}, async ({ fence }) => assert.equal(typeof fence.hold, 'function'))()
  })

  // ============================================================== refusals in order (DT)
  for (const [row, options, setup, reason, reached] of [
    // reached: how far hold got = which later preconditions must not have been consulted
    ['the lock cannot be taken', { refuse: true }, () => {}, () => REQ.reason.lock, { blockers: false, lease: false, read: false }],
    ['one participant blocks', {}, ({ rig }) => { rig.participants[0].codes = [FEN.blocker] }, () => FEN.blocker, { blockers: true, lease: false, read: false }],
    ['two participants block (distinct codes, first-seen order)', {}, ({ rig }) => { rig.participants[0].codes = [FEN.blocker]; rig.participants[1].codes = [FEN.other, FEN.blocker] },
      () => [FEN.blocker, FEN.other].join(REQ.reason.separator), { blockers: true, lease: false, read: false }],
    ['the lease is held elsewhere', {}, ({ rig }) => { rig.store.held.add(rig.source); rig.preHeld = true; rig.leaseRefused = true }, () => REQ.reason.lease, { blockers: true, lease: true, read: false }],
    ['the lease rejects (host error)', {}, ({ rig }) => { rig.store.fail.lease = () => hostError(); rig.leaseRefused = true }, () => REQ.reason.lease, { blockers: true, lease: true, read: false }],
    ['the log is below minHead (H + 1)', {}, (f) => { f.minHead = f.H + 1 }, () => REQ.reason.head, { blockers: true, lease: true, read: true }],
  ]) {
    caseTest('HT-FEN-DT-01', row, 'hold refuses when ' + row + ': history-deferred with its reason, fn not run, later checks not run, nothing held', withRig(options, async (f) => {
      f.minHead = f.H
      setup(f)
      let ran = false
      await rejectsHistory(f.fence.hold(f.rig.source, f.minHead, async () => { ran = true }), REQ.code.deferred, reason())
      assert.equal(ran, false, 'fn ran')
      const consulted = f.rig.participants[0].blockerCalls.length > 0
      assert.equal(consulted, reached.blockers, 'blockers consulted')
      if (reached.blockers) assert.deepEqual(f.rig.participants.map((p) => p.blockerCalls), [[f.rig.source], [f.rig.source]])
      assert.equal(f.calls('lease') > 0, reached.lease, 'lease asked')
      assert.equal(f.calls('readCold') > 0, reached.read, 'log read')
      assertNothingHeld(f)
    }))
  }

  // ============================================================== head (BVA) and the held state while fn runs (ST)
  for (const [row, minHeadOf] of [['minHead = H', (H) => H], ['minHead = H - 1', (H) => H - 1], ['minHead = 0', () => 0]]) {
    caseTest('HT-FEN-BVA-01', row, 'hold with ' + row + ' runs fn once with the frozen log (seq 0 … H) while lock and lease are held; both are released after; hold answers fn\'s value', withRig({}, async (f) => {
      const seen = []
      const value = await f.fence.hold(f.rig.source, minHeadOf(f.H), async (arg) => {
        seen.push({ events: plain(arg.events), lock: f.lock.held, lease: f.rig.store.held.has(f.rig.source) })
        return FEN.result
      })
      assert.equal(value, FEN.result)
      assert.equal(seen.length, 1)
      assert.deepEqual(seen[0].events, plain(f.rig.store.archives.get(f.rig.source).events))
      assert.equal(seen[0].events.at(-1).seq, f.H)
      assert.deepEqual([seen[0].lock, seen[0].lease], [1, true], 'held during fn')
      assert.deepEqual(f.lock.files, [f.lockFile])
      assertNothingHeld(f)
    }))
  }
  caseTest('HT-FEN-ST-01', 'fn rejects', 'when fn rejects, hold rejects with the very same error and still releases the lease and the lock', withRig({}, async (f) => {
    const error = hostError()
    await assert.rejects(f.fence.hold(f.rig.source, f.H, async () => { throw error }), (caught) => caught === error)
    assertNothingHeld(f)
    assert.equal(f.calls('release'), 1)
  }))
  caseTest('HT-FEN-ST-02', 'twice', 'a second hold after the first settled takes lock and lease again (nothing was left held)', withRig({}, async (f) => {
    await f.fence.hold(f.rig.source, f.H, async () => {})
    await assert.rejects(f.fence.hold(f.rig.source, f.H, async () => { throw hostError() }))
    assert.equal(await f.fence.hold(f.rig.source, f.H, async () => FEN.result), FEN.result)
    assert.deepEqual([f.calls('lease'), f.calls('release')], [3, 3])
    assertNothingHeld(f)
  }))

  // ============================================================== exclusive: re-entrant within its own async chain only (R6)
  const mutex = mutexLock()
  caseTest('HT-FEN-ST-04', 'exclusive: nested vs a separate chain', 'R6: an exclusive() nested inside fn runs at once under the held lock (not taken again), while an unrelated exclusive() started from another async chain during fn waits for the first lock to be released: the two never overlap', withRig({ lock: mutex }, async (f) => {
    const events = []
    const gate = Promise.withResolvers()
    const first = f.fence.exclusive(async () => {
      events.push('first:start')
      events.push(await f.fence.exclusive(async () => FEN.nested))
      await gate.promise
      events.push('first:end')
    })
    for (let i = 0; i < FEN.polls && !events.includes(FEN.nested); i++) await settleFor(FEN.waitMs / FEN.polls)
    const nestedAtOnce = events.includes(FEN.nested)
    const second = f.fence.exclusive(async () => { events.push('second') })
    await settleFor(FEN.waitMs)
    const overlapped = events.includes('second')
    gate.resolve()
    await Promise.all([first, second])
    assert.ok(nestedAtOnce, 'the nested exclusive() did not run at once inside fn: ' + events.join(' → '))
    assert.equal(overlapped, false, 'an unrelated exclusive() ran while the first held the lock: ' + events.join(' → '))
    assert.deepEqual(events, ['first:start', FEN.nested, 'first:end', 'second'])
    assert.deepEqual(mutex.log, ['lock', 'unlock', 'lock', 'unlock'], 'the lock was not taken once per separate chain')
  }))

  // ============================================================== the default lock (dsh-atomic-write withFileLock)
  caseTest('HT-FEN-ST-03', 'default lock', 'without a lock option the fence takes withFileLock(<lockFile>): <lockFile>.lock exists while fn runs and is gone after', withRig({ realLock: true }, async (f) => {
    const lockPath = f.lockFile + REQ.lock.suffix
    let during
    await f.fence.hold(f.rig.source, f.H, async () => { during = await f.rig.exists(lockPath) })
    assert.equal(during, true)
    assert.equal(await f.rig.exists(lockPath), false)
  }))
  caseTest('HT-FEN-DT-02', 'default lock held by a live process', 'a lock file held by a live process (this one) → history-deferred (lock) after withFileLock gives up; fn not run; the other holder\'s lock file is kept', withRig({ realLock: true }, async (f) => {
    const lockPath = f.lockFile + REQ.lock.suffix
    await fsp.writeFile(lockPath, process.pid + '\n')
    let ran = false
    await rejectsHistory(f.fence.hold(f.rig.source, f.H, async () => { ran = true }), REQ.code.deferred, REQ.reason.lock)
    assert.equal(ran, false)
    assert.equal(await f.rig.exists(lockPath), true)
    assert.equal(f.calls('lease'), 0)
  }))

  // ============================================================== HT-V2-DIR: I7 the process-lock folder is durable
  caseTest('HT-V2-DIR', 'the process-lock folder', 'the fence on a home without fishball/history creates that folder through the durable port and fsyncs its parent before the lock file is created in it (I7)', async () => {
    const M = await modules()
    const rig = await Rig.create()
    try {
      const spy = spyFs()
      const durable = M.durable.createDurableFiles(spy.port, { root: rig.directory })
      const files = M.journal.createJournalStore({ directory: rig.directory, pointerFile: rig.pointerFile, files: durable })
      const registry = M.rebind.createRebindRegistry()
      for (const p of rig.participants) registry.register(p)
      const lockFile = path.join(rig.directory, REQ.lock.folder, REQ.lock.file)
      const folder = path.dirname(lockFile)
      let taken
      // A stand-in for withFileLock(file, op): it creates <file>.lock, the first file in the folder.
      const lock = async (file, op) => {
        taken = spy.log.length
        await fsp.writeFile(file + REQ.lock.suffix, String(process.pid))
        try { return await op() } finally { await fsp.rm(file + REQ.lock.suffix, { force: true }) }
      }
      assert.equal(await rig.exists(folder), false, 'harness: the history folder exists')
      await M.fence.createFence({ lockFile, store: rig.store, registry, lock, durable, files }).hold(rig.source, 0, async () => {})
      assert.ok(taken !== undefined, 'harness: the lock was not taken')
      const made = spy.log.findIndex((e, i) => i < taken && e.op === FEN.mkdir && (e.file === folder || e.file.startsWith(folder + path.sep)))
      const opened = spy.log.findIndex((e, i) => i > made && i < taken && e.op === SPY.open && e.file === rig.directory)
      const synced = opened < 0 ? -1 : spy.log.findIndex((e, i) => i > opened && i < taken && e.op === SPY.sync && e.file === rig.directory)
      assert.ok(made >= 0 && opened > made && synced > opened, 'the folder ' + folder + ' is not created and its parent fsynced before the lock file')
    } finally { rig.dispose() }
  })
}
