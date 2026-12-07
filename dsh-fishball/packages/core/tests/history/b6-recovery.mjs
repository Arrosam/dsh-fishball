/**
 * HT-REC and HT-CRASH (ARCHITECTURE.md §2.0 settle, §5.3) over the B6 rig. REC-DT-01: the settle table, one row per
 * (state, chat.json) class, reached by a real run cut at a faults-port point. REC-ST-02: a published generation changed
 * by hand. REC-ST-03 (review round 8 P2): chat.json deleted at every point before the switch → recover() resolves,
 * the attempt is abandoned, nothing refuses the start. CRASH-ST-01: a crash at every faults-port point of a successful
 * run → one live pointer naming a stored session, every history session recorded by a journal, the retry reuses the
 * crashed attempt's ids (one archive and one successor in all), nothing deleted.
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { B6, LOG, REQ, assertNothingDeleted, hostError, modules, nth, refusingLock, rejectsHistory, rigOf } from './b6-fixtures.mjs'

const CONTINUE_MS = 20000
/**
 * Review round 9 P1 R2: recover()'s pause on a busy process lock (passed as recoverBackoffMs), the timer slack allowed
 * on a gap, the tries when HISTORY.rotation.recover.tries is not there yet (the base commit), a job's settle bound.
 */
const BUSY = Object.freeze({ backoffMs: 30, slackMs: 5, fallbackTries: 5, settleMs: 8000 })

/** One successful run with a recording faults port: its points (normalized) and the ids to normalize with. */
let recorded
const recording = () => (recorded ??= (async () => {
  const rig = await rigOf()
  const proc = await rig.start()
  await rig.until([REQ.done])
  const journal = await rig.latest()
  const ids = { '<archive>': journal.archives[0]?.sessionId, '<successor>': journal.successor?.sessionId }
  const normalize = (point) => Object.entries(ids).reduce((p, [name, id]) => (id ? p.split(id).join(name) : p), String(point))
  await proc.rotation.close()
  const points = []
  for (const f of proc.faultLog) if (!points.some((p) => p.point === normalize(f.point) && p.phase === f.phase)) points.push({ point: normalize(f.point), phase: f.phase })
  return { normalize, points }
})())

/** Points before the switch's rename (§2.0: the attempt is not published yet). */
const prePublish = (points) => points.slice(0, points.findIndex((p) => p.point === 'pointer' && p.phase === 'after'))

/** Every session the rig stores beyond the source and the unrelated one, and every id a journal records (I1, §2.0). */
async function recordedIds(rig) {
  const files = await rig.files()
  const ids = new Set()
  for (const g of await files.generations()) {
    const j = await files.readJournal(g)
    for (const a of j?.archives ?? []) ids.add(a.sessionId)
    if (j?.successor) ids.add(j.successor.sessionId)
  }
  return { stored: rig.store.ids().filter((id) => id !== rig.source && id !== B6.unrelated), recorded: [...ids] }
}
async function assertAllRecorded(rig, at = '') {
  const { stored, recorded: ids } = await recordedIds(rig)
  assert.deepEqual(stored.filter((id) => !ids.includes(id)), [], at + 'a stored history session no journal records')
}

const cut = (point, phase = 'after') => async (rig) => { const r = await rig.crashRun(point, phase, { normalize: (await recording()).normalize }); await r.proc.rotation.close() }
const full = (setup) => async (rig) => { const proc = await rig.start({}, setup); await rig.until([REQ.done, 'abandoned']); await rig.quiet(); await proc.rotation.close() }
const other = (rig) => rig.writePointer({ sessionId: B6.other })
const toSource = (rig) => rig.writePointer({ sessionId: rig.source })
const remove = (rig) => rig.removePointer()
const damage = (rig) => fsp.writeFile(rig.pointerFile, '{"sessionId":')
/** [row, reach, change, the latest state after recover() (undefined: no journal), whether recover() changes the journal]. */
const ROWS = [
  ['none, the source', async () => {}, undefined, undefined],
  ['none, no chat.json', async () => {}, remove, undefined],
  ['done, the successor', full(), undefined, REQ.done],
  ['done, moved back to the source', full(), toSource, REQ.done],
  ['done, no chat.json', full(), remove, REQ.done],
  ['abandoned with a failure, the source', full((rig) => { rig.store.fail.stage = nth(1, hostError()) }), undefined, 'abandoned'],
  ['staging, the source', cut('stage:<archive>'), undefined, 'abandoned', true],
  ['staging, no chat.json', cut('stage:<successor>'), remove, 'abandoned', true],
  ['staging, another session', cut('manifest'), other, 'abandoned', true],
  ['staging, damaged chat.json', cut('pointer', 'before'), damage, 'abandoned', true],
  ['staging, the successor (the rename happened)', cut('pointer'), undefined, 'published', true],
  ['published, the successor', cut('journal:published'), undefined, 'published'],
  ['published, another session', cut('journal:published'), other, REQ.done, true],
  ['published, moved back to the source', cut('journal:published'), toSource, REQ.done, true],
  ['published, no chat.json', cut('journal:published'), remove, REQ.done, true],
]

export function registerRecoveryCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, { timeout: 180000 }, fn)

  for (const [row, reach, change, state, changes = false] of ROWS) {
    t('HT-REC-DT-01', row, 'recover() of ' + row + ' resolves → ' + (state ?? 'no journal') + '; nothing deleted, every history session recorded', async () => {
      const rig = await rigOf()
      await reach(rig)
      await change?.(rig)
      const before = { journal: await rig.latest(), pointer: await fsp.readFile(rig.pointerFile, 'utf8').catch(() => undefined), kept: await rig.kept() }
      const proc = await rig.boot()
      await proc.rotation.recover()
      const after = await rig.latest()
      assert.equal(after?.state, state)
      if (!changes) assert.deepEqual(after, before.journal, 'recovery changed the journal')
      else assert.deepEqual({ ...after, state: undefined, updatedAt: undefined }, { ...before.journal, state: undefined, updatedAt: undefined }, 'recovery changed more than the state')
      assert.deepEqual(after?.failure, before.journal?.failure, 'settle recorded a failure')
      assert.equal(await fsp.readFile(rig.pointerFile, 'utf8').catch(() => undefined), before.pointer, 'recovery wrote chat.json')
      assert.deepEqual(rig.participants.flatMap((p) => p.changes).filter((c) => c.to !== after?.successor?.sessionId), [], 'a participant moved elsewhere')
      await assertNothingDeleted(rig, before.kept)
      await assertAllRecorded(rig)
      await proc.rotation.close()
    })
  }
  t('HT-REC-DT-01', 'a corrupt journal', 'recover() of a corrupt journal fails closed (history-corrupt) and changes nothing', async () => {
    const rig = await rigOf()
    await cut('journal:staging')(rig)
    const file = (await rig.files()).paths(1).journal
    await fsp.writeFile(file, '{"version":1,"generation')
    const proc = await rig.boot()
    await rejectsHistory(proc.rotation.recover(), REQ.code.corrupt)
    assert.equal(await fsp.readFile(file, 'utf8'), '{"version":1,"generation')
  })

  // ================================================================= a busy process lock at recover() (review round 9 P1 R2, BVA)
  /** [row, takes refused out of tries, whether recover() settles the staging journal]. */
  for (const [row, refused, settles] of [
    ['busy for tries − 1 takes', (tries) => tries - 1, true],
    ['busy for all tries', (tries) => tries, false],
  ]) {
    const outcome = settles
      ? 'the last take succeeds: staging (chat.json the source) → abandoned without failure'
      : 'recover() resolves without settling (the journal unchanged), logs HISTORY.log.recoverBusy as a warning, the coordinator is not stopped: once the lock is free a later job settles it first'
    t('HT-REC-BVA-01', row, 'R2: recover() over a process lock ' + row + ' never rejects; it takes the lock up to HISTORY.rotation.recover.tries times, recoverBackoffMs apart; ' + outcome, async () => {
      const rig = await rigOf()
      const cutAt = await rig.crashRun('journal:staging', 'after')
      await cutAt.proc.rotation.close()
      const staging = await rig.latest()
      assert.equal(staging?.state, 'staging', 'harness: no staging journal')
      const { HISTORY } = (await modules()).constants
      const tries = HISTORY.rotation.recover?.tries ?? BUSY.fallbackTries
      const lock = refusingLock((n) => n <= refused(tries))
      const proc = await rig.boot({ lock: lock.run, recoverBackoffMs: BUSY.backoffMs, enabled: () => false })
      try {
        const error = await proc.rotation.recover().then(() => undefined, (e) => e)
        assert.equal(error, undefined, 'recover() rejected: ' + error?.message)
        assert.equal(lock.takes.length, tries, 'process-lock takes')
        const gaps = lock.takes.slice(1).map((at, i) => at - lock.takes[i])
        assert.ok(gaps.every((gap) => gap >= BUSY.backoffMs - BUSY.slackMs), 'takes closer than recoverBackoffMs (' + BUSY.backoffMs + ' ms): ' + gaps.join(', '))
        if (settles) {
          const latest = await rig.latest()
          assert.deepEqual([latest.state, latest.failure], [REQ.abandoned, undefined])
          return
        }
        assert.deepEqual(await rig.latest(), staging, 'recover() changed the journal without the lock')
        const busy = HISTORY.log.recoverBusy
        assert.ok(busy && proc.log.entries.some((e) => e.level === 'warn' && e.args.includes(busy)), 'no HISTORY.log.recoverBusy warning')
        lock.refuses = () => false
        await proc.manager.load()
        proc.rotation.notice(LOG().trigger)
        await rig.until([REQ.abandoned], 'abandoned', BUSY.settleMs)
        assert.equal(proc.log.count(HISTORY.log.stopped), 0, 'the coordinator stopped')
      } finally { await proc.rotation.close() }
    })
  }

  // ================================================================= published, then changed by hand (review round 7 P3)
  /** [row, the change after a cut at journal:published, what the next start does]. */
  const BY_HAND = [
    ['the source removed', async (rig) => { rig.store.archives.delete(rig.source); await fsp.rm(rig.store.fileOf(rig.source)) }, 'finished forward: done, every participant on the successor (a missing source contradicts no ownership)'],
    ['the source rewritten', (rig) => fsp.writeFile(rig.store.fileOf(rig.source), '{"rewritten":true}\n'), 'fails closed (documented): history-corrupt before any participant moves, still published'],
  ]
  for (const [row, change, outcome] of BY_HAND) {
    t('HT-REC-ST-02', 'published, ' + row + ' by hand', 'published with ' + row + ' by hand: ' + outcome, async () => {
      const rig = await rigOf()
      await cut('journal:published')(rig)
      await change(rig)
      const proc = await rig.boot()
      await proc.rotation.recover()
      await proc.manager.load()
      const resumed = proc.rotation.resume()
      const changes = () => rig.participants.flatMap((p) => p.changes)
      if (row === BY_HAND[1][0]) {
        await rejectsHistory(resumed, REQ.code.corrupt)
        assert.equal((await rig.latest()).state, 'published')
        assert.deepEqual(changes(), [])
      } else {
        await resumed
        await rig.until([REQ.done], 'done', CONTINUE_MS)
        const j = await rig.latest()
        for (const p of rig.participants) assert.equal(p.changes.at(-1)?.to, j.successor.sessionId, p.id)
      }
      await proc.rotation.close()
    })
  }

  // ================================================================= chat.json deleted before the switch (review round 8 P2)
  caseTest('HT-REC-ST-03', 'every pre-publish point', 'chat.json deleted after a crash at each point before the switch: recover() resolves, the attempt is abandoned (or never recorded), no session is created or deleted, no manager is activated on a history session', { timeout: 300000 }, async () => {
    const rec = await recording()
    const wrong = []
    for (const { point, phase } of prePublish(rec.points)) {
      const at = point + '/' + phase + ': '
      const rig = await rigOf()
      const run = await rig.crashRun(point, phase, { normalize: rec.normalize })
      await run.proc.rotation.close()
      if (!run.crash.thrown) { wrong.push(at + 'not reached'); continue }
      await rig.removePointer()
      const kept = await rig.kept()
      const ids = rig.store.ids()
      const proc = await rig.start()
      await rig.quiet()
      const latest = await rig.latest()
      if (latest !== undefined && latest.state !== 'abandoned') wrong.push(at + 'journal ' + latest.state)
      if (latest?.failure !== undefined) wrong.push(at + 'a failure recorded')
      if (proc.manager.live() !== undefined) wrong.push(at + 'a manager was activated without chat.json')
      if (JSON.stringify(rig.store.ids()) !== JSON.stringify(ids)) wrong.push(at + 'sessions changed')
      await assertNothingDeleted(rig, kept, at)
      await assertAllRecorded(rig, at)
      await proc.rotation.close()
    }
    assert.deepEqual(wrong, [])
  })

  // ================================================================= crash points (§5.3)
  caseTest('HT-CRASH-ST-01', 'every faults-port point', 'a crash before or after every faults-port point of a successful run: the crash propagates, a fresh process recovers and reaches done in one generation reusing the crashed ids; one live pointer on a stored session, one archive and one successor in all, every session recorded, nothing deleted', { timeout: 600000 }, async () => {
    const rec = await recording()
    assert.ok(rec.points.length >= 12, 'faults port points: ' + rec.points.length)
    const wrong = []
    for (const { point, phase } of rec.points) {
      const at = point + '/' + phase + ': '
      const rig = await rigOf()
      const original = await rig.sourceDigest()
      const run = await rig.crashRun(point, phase, { normalize: rec.normalize })
      if (run.outcome !== run.crash.error) wrong.push(at + 'resume() did not reject with the crash')
      await run.proc.rotation.close()
      const crashed = { journal: await rig.latest(), kept: await rig.kept() }
      if (crashed.journal?.failure) wrong.push(at + 'a failure policy ran')
      const proc = await rig.start()
      await rig.until([REQ.done], at + 'done', CONTINUE_MS).catch((e) => wrong.push(at + e.message))
      proc.rotation.notice(LOG().trigger)
      await rig.quiet()
      const j = await rig.latest()
      const pointer = await rig.pointer()
      if (j.state !== REQ.done || j.generation !== 1) wrong.push(at + 'generation ' + j.generation + ' ' + j.state)
      if (pointer?.sessionId !== j.successor.sessionId || proc.manager.live()?.id !== pointer?.sessionId) wrong.push(at + 'pointer / live manager')
      const history = rig.store.ids().filter((id) => id !== rig.source && id !== B6.unrelated)
      if (JSON.stringify(history) !== JSON.stringify([j.archives[0].sessionId, j.successor.sessionId].sort())) wrong.push(at + 'history sessions ' + history)
      if (crashed.journal?.successor && crashed.journal.successor.sessionId !== j.successor.sessionId) wrong.push(at + 'the crashed successor id was not reused')
      for (const p of rig.participants) if (p.changes.at(-1)?.to !== j.successor.sessionId) wrong.push(at + p.id + ' not rebound')
      if (JSON.stringify(await rig.sourceDigest()) !== JSON.stringify(original)) wrong.push(at + 'the source log changed')
      await assertNothingDeleted(rig, crashed.kept, at)
      await assertAllRecorded(rig, at)
      await proc.rotation.close()
    }
    assert.deepEqual(wrong, [])
  })
}
