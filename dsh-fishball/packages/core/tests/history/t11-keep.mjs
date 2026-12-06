/**
 * HT-V3: failing-first regressions for the review-3 blockers, black box from ARCHITECTURE.md §2.10 "Nothing is ever
 * deleted (v3)" (invariants I1–I8, the state table, the settle table, the flip). One case group per item:
 * PUB (I2 compare-and-swap publication), MOVED (I5 the disk pointer is the authority), OWN (I3 owner-message
 * conservation), AGREE (I4 ownership before any reference moves), DUR (I7 durability is fsync), OCC (I8 occurrence
 * identity), PAGE (I5: X1 after an ordinary roll back), LATE (I6 late writes to the old session).
 *
 * Every case states its exact end state: the journal's state and failure code, the durable chat.json, which sessions are
 * stored (nothing is ever deleted) and what they hold, the participants' references and the owner messages stored.
 *
 * Rigs: t9-fixtures.mjs (a real in-process DSH: JSONL persistence, workspace, sqlite search, core's session.js and its
 * historyPort(), history's SessionStore, journal, durable files, fence and createRotation) for every scenario with
 * sessions; b4-durable.mjs's spy fs port for the pure file protocol (durable.swap, makeDirectory, journal.writePointer).
 * Faults: the coordinator's test-only faults port ({point, phase}), spy fs ports injected into createDurableFiles, and
 * decorators of the session port / journal store the coordinator gets (route-agnostic: a pointer write is observed on
 * whichever of the two it takes).
 *
 * v3 public API assumed (the lead's contract): durable.js createDurableFiles(fs?, { root }?) with swap(file, value,
 * expected, check?) and no remove; journal.js writePointer(pointer, expected, check?) and repairPointer(); session.js
 * historyPort().publish(next, expected, check); verify.js verifyOwners; HISTORY states … → published → done.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { untilOrFail } from 'fishball-test-helpers/wait'
import { INPROC } from '../manager/inproc.mjs'
import { FIX, Log, text } from './b1-log.mjs'
import { moduleOf } from './b2-fixtures.mjs'
import { SPY, contentOf, fsError, rejectsHistory, spyFs, tempCase } from './b4-durable.mjs'
import { hostError, plain } from './b6-fixtures.mjs'
import { CORE } from './b5-fixtures.mjs'
import { projectQuestions } from './b5-questions.mjs'
import { answerOf, managerCards } from './t10-card.mjs'
import { GoalScript } from './q11-successor-state.mjs'
import { splitTurn } from './b3-fixtures.mjs'
import { LOG, Rig } from './b6-fixtures.mjs'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { importBound } from 'fishball-test-helpers/bind'
import { settleFor } from 'fishball-test-helpers/wait'
import { REQ, T9, idOf, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })

/** §2.10 restated (never read from the implementation). */
const V3 = Object.freeze({
  state: Object.freeze({
    archiveVerified: 'archive-verified', fenced: 'fenced', staged: 'successor-staged', published: 'published',
    done: 'done', rolledBack: 'rolled-back', paused: 'paused',
  }),
  code: Object.freeze({
    ...REQ.code, pointerMoved: 'history-pointer-moved', ownerGap: 'history-owner-gap', reopenFailed: 'history-reopen-failed',
  }),
  reason: Object.freeze({ pointerMoved: 'pointer-moved', owners: 'owners' }),
  point: Object.freeze({ journal: 'journal:', pointer: 'pointer', rebind: 'rebind', before: 'before', after: 'after' }),
  /** I2: history's temp and the aside copy of chat.json during a swap. */
  tempSuffix: '.tmp',
  prevSuffix: '.prev',
  /** A test-side writer's own temp name beside chat.json (never history's). */
  foreignSuffix: '.fbtest-foreign',
  link: 'link',
  competitor: REQ.successorPrefix + 'ht-v3-competitor',
  unrelated: REQ.successorPrefix + 'ht-v3-unrelated',
  /** The coordinator's newId in these cases tags the successor. */
  successorTag: 'v3succ-',
  services: Object.freeze({ workspaces: 'workspaceRegistry' }),
  crash: 'injected crash (HT-V3 faults port)',
  eio: 'EIO',
  journalFile: 'journal.json',
  generationFolder: Object.freeze(['history', '7']),
  /** Injected fs errors (fs/promises patched process-wide for one case). */
  errno: Object.freeze({ eio: 'EIO', eperm: 'EPERM' }),
  /** A due one-shot reminder in core's store (manager/reminders.js: <home>/fishball/reminders.json, version 1). */
  reminder: Object.freeze({
    store: Object.freeze(['fishball', 'reminders.json']), version: 1, status: 'active', kind: 'at',
    id: 'fbtest-ht-v3-r4-reminder', title: 'fbtest ht-v3-r4 reminder', prompt: 'fbtestHtV3R4ReminderDuringTheFlip', overdueMs: 1000,
  }),
  ok: Object.freeze({ ok: true }),
  /** Harness: a microtask-free pause so a queued card task reaches its activation wait. */
  queueMs: 100,
  /** The owner's decision after review 4: no backup copy; the source log file's length and digest are journaled in frozen. */
  noBackup: Object.freeze({ field: 'backup', folder: 'backup', withdrawnState: 'backed-up', withdrawnPoint: 'backup', digest: 'sha256', encoding: 'hex' }),
  /** NB-TAMPER: a header byte of the stored log (outside every event, so the events' digest cannot see it) is changed. */
  tamper: Object.freeze({ marker: '"agentPreset":"', from: 'f', to: 'g' }),
  /** Round 6 (Astra's review of 524e6cb8). */
  r6: Object.freeze({ busy: 'busy' }),
  /** Round 5 (Astra's review of ddbb7c0e). */
  r5: Object.freeze({ prose: 'prose', deferred: 'deferred', legacyState: 'backed-up', rotations: 2, participants: Object.freeze(['t9-first', 't9-second', 't9-third']), successorWrite: 'fbtest ht-v3-r5 the successor accepted this', directReply: 'plugin:fishball/direct-reply', planMode: 'plan/mode', verifyFailed: 'history-verify-failed', blocker: 'rebind-card-open', message: 'fbtest ht-v3-r5 an owner message after the deferred switch', stepMs: 400, notJson: '{"sessionId": ', noSession: '{"note":"not a pointer"}\n', changed: ' (edited)', damaged: '{"sessionId":"session-fishball-ht-v3-damaged","generation":-1}\n' }),
  busyTurn: 'fbtest ht-v3-r4 a turn the successor manager is running',
  unrelatedTurn: 'fbtest ht-v3-agree unrelated second turn',
  /** "an unrelated stored session (12+ events)" */
  unrelatedEvents: 12,
  /** A synthetic compaction whose checkpoint shadows one owner message and whose end carries data.error (review-3 item 2). */
  failedCompaction: Object.freeze({
    idPrefix: 'fbtest-ht-v3-own-', summary: 'fbtest ht-v3-own synthetic checkpoint', error: 'fbtest ht-v3-own: the compaction failed',
    event: Object.freeze({ start: 'compaction/start', summary: 'compaction/summary', end: 'compaction/end' }),
    checkpoint: 'compact-checkpoint', replace: 'replace', tokens: 1,
  }),
  /** Harness: resume() rounds until the latest journal stops changing. */
  idleRounds: 5,
  /** Harness: how long history may take to settle after an activation notified it. */
  settleMs: 20000,
  /** Harness: a job, resume() or close() that has not settled after this long is hung (a failure, never a wait). */
  hungMs: 30000,
})
const S = V3.state

// ---------------------------------------------------------------- harness: bounded waits
const HUNG = Symbol('hung')
/** promise's outcome ({value} or {error}), or HUNG when it has not settled within V3.hungMs. */
async function bounded(promise) {
  let timer
  const hung = new Promise((resolve) => { timer = setTimeout(() => resolve(HUNG), V3.hungMs) })
  try { return await Promise.race([promise.then((value) => ({ value }), (error) => ({ error })), hung]) } finally { clearTimeout(timer) }
}
/** A process whose job hung: its close() (which waits for the job) is bounded too, so the teardown finishes. */
function boundClose(p) {
  const close = p.close.bind(p)
  p.close = () => bounded(close())
}
/** resume() once, bounded, then quiet. */
async function resumeOnce(p) {
  const settled = await bounded(p.coordinator.resume())
  if (settled === HUNG) boundClose(p)
  await p.quiet()
  return settled
}

// ---------------------------------------------------------------- harness: the T9 rig
const show = (value) => JSON.stringify(value)
const sourceOf = (s) => s.home.seeded.header.id
const taggedId = (prefix) => (typeof prefix === 'string' ? prefix : REQ.successorPrefix + V3.successorTag) + randomUUID()
/** The session ids a journal names (archives and successor). */
const idsOf = (j) => [...(j?.archives ?? []).map((a) => a.sessionId), ...(j?.successor ? [j.successor.sessionId] : [])]
const reopenHome = (s, options = {}) => s.open({ coordinator: 'rotation', newId: taggedId, ...options })

/**
 * A seeded rotation process (newId tags the successor). hook(arg, p) is awaited at every faults-port call; setup(p)
 * runs before ready() (activation, then resume(): the job runs to its end). Answers {p, outcome, frozen, frozenFile}: the
 * source's events and its stored log file's bytes under the fence (right after the 'fenced' journal write).
 */
async function seededRun(s, { hook, setup, options = {} } = {}) {
  const at = { frozen: undefined, frozenFile: undefined }
  let p
  const faults = async (arg) => {
    if (arg.point === V3.point.journal + S.fenced && arg.phase === V3.point.after && !at.frozen) {
      at.frozen = await p.events(sourceOf(s))
      at.frozenFile = await bytesOf(p, sourceOf(s))
    }
    await hook?.(arg, p)
  }
  p = await s.open({ coordinator: 'rotation', seed: true, newId: taggedId, faults, ...options })
  await setup?.(p)
  const settled = await bounded(p.ready())
  if (settled === HUNG) boundClose(p)
  await p.quiet()
  return { p, outcome: settled === HUNG ? HUNG : settled.error, frozen: at.frozen, frozenFile: at.frozenFile }
}

/** resume() until the latest journal stops changing (no activation: a fail-closed start must stay unactivated). */
async function runIdle(s, p) {
  let last
  for (let i = 0; i < V3.idleRounds; i++) {
    if (await resumeOnce(p) === HUNG) return
    const j = await s.home.latest()
    const key = show([j?.generation, j?.state])
    if (key === last) return
    last = key
  }
}

/** Something other than Fishball replaces chat.json (atomically, under its own temp name); answers the bytes written. */
function foreignPointer(home, pointer) {
  const temp = home.pointerFile + V3.foreignSuffix
  fs.writeFileSync(temp, JSON.stringify(pointer) + '\n')
  fs.renameSync(temp, home.pointerFile)
  return fs.readFileSync(home.pointerFile, 'utf8')
}

async function assertStored(p, ids, what = 'session') {
  for (const id of ids) assert.ok(await p.exists(id), what + ' ' + id + ' was deleted (I1)')
}
/** Whether a log holds a user/message whose text blocks include text. */
const holdsText = (events, value) => events.some((e) => e.type === T9.event.user && (e.data?.content ?? []).some((b) => b.type === T9.textBlock && b.text.includes(value)))
/** The stored log file's bytes of a session. */
const bytesOf = async (p, id) => fsp.readFile((await p.ctx.sessionPersistence.stat(id)).location.path)

/** Every participant's accepted rebinds (a change whose rebind threw is not accepted), across processes. */
const acceptedOf = (procs, i) => procs.flatMap((p) => p.participants[i].changes).filter((c) => !c.failed)
/** The participants' current reference: the last accepted rebind's `to`, none → initial. */
function assertReferences(procs, expected, initial) {
  for (let i = 0; i < T9.participants.length; i++) {
    assert.equal(acceptedOf(procs, i).at(-1)?.to ?? initial, expected, T9.participants[i] + ' names another session than ' + expected)
  }
}
function assertUntouched(procs) {
  for (let i = 0; i < T9.participants.length; i++) assert.deepEqual(acceptedOf(procs, i), [], T9.participants[i] + ' was rebound')
}
/** The second participant's forward rebind fails once (a non-crash failure after publication). */
function failForward(p) {
  const participant = p.participants[1]
  participant.fail = (change) => {
    if (change.from !== p.home.seeded.header.id || p.failedOnce) return undefined
    p.failedOnce = true
    participant.changes.at(-1).failed = true
    return hostError()
  }
}

/**
 * Wraps the pointer writers the coordinator may use (the session port's publish, the journal store's writePointer) so
 * that, on the first write whose next pointer satisfies isTarget, inject() runs at the latest moment a caller lets a
 * test reach: inside the caller's compare-and-swap check (after the temp is synced, right before the aside rename,
 * §2.10 I2), or just before the write when no check is passed. Answers T9Process's portWrap and filesWrap.
 */
function atSwitch(isTarget, inject) {
  const once = { done: false }
  const fire = () => { if (!once.done) { once.done = true; inject() } }
  const lateCheck = (arg) => (typeof arg === 'function' ? async (...x) => { const out = await arg(...x); fire(); return out } : arg)
  const wrap = (write) => async (next, ...rest) => {
    if (once.done || !isTarget(next)) return write(next, ...rest)
    if (!rest.some((arg) => typeof arg === 'function')) fire()
    return write(next, ...rest.map(lateCheck))
  }
  return {
    fired: () => once.done,
    portWrap: (port) => Object.freeze({ ...port, publish: wrap(port.publish) }),
    filesWrap: (files) => Object.freeze({ ...files, writePointer: wrap(files.writePointer) }),
  }
}

// ---------------------------------------------------------------- harness: the pure file protocol
const POINTERS = Object.freeze({
  old: Object.freeze({ sessionId: 'session-fishball-ht-v3-old' }),
  next: Object.freeze({ sessionId: 'session-fishball-ht-v3-next', generation: 1, manifest: 'history/1/manifest.json' }),
  theirs: Object.freeze({ sessionId: 'session-fishball-ht-v3-theirs' }),
})
const line = (value) => JSON.stringify(value) + '\n'
const parsed = async (file) => { const text = await contentOf(file); return text === undefined ? undefined : JSON.parse(text) }
/** A write's own temp beside file (<file>.<unique>.tmp; round 4: every write fills its own), never chat.json, its aside copy or a lock. */
const isTempOf = (file, name) => path.dirname(String(name)) === path.dirname(file) && path.basename(String(name)).startsWith(path.basename(file) + '.') && String(name).endsWith(V3.tempSuffix)
/** The temps beside file whose pointer satisfies accepts (the switches being made now). */
const pendingTemps = (file, accepts) => fs.readdirSync(path.dirname(file)).map((name) => path.join(path.dirname(file), name)).filter((name) => isTempOf(file, name) && accepts(tempPointer(name) ?? {}))
/** durable files (root = the temp folder) over a spy port, for <root>/chat.json; fail(op, target, args, world) may act and inject. */
async function swapWorld(root, fail) {
  const file = path.join(root, T9.dirs.pointer)
  const world = { file, prev: file + V3.prevSuffix, root }
  const spy = spyFs({ fail: (op, target, args) => fail?.(op, target, args, world) })
  world.durable = (await moduleOf('durable')).createDurableFiles(spy.port, { root })
  world.log = spy.log
  world.journal = async () => (await moduleOf('journal')).createJournalStore({ directory: root, pointerFile: file, files: world.durable })
  return world
}
/** Another writer installs POINTERS.theirs as file (atomically, under its own temp name). */
const installTheirs = (file) => { fs.writeFileSync(file + V3.foreignSuffix, line(POINTERS.theirs)); fs.renameSync(file + V3.foreignSuffix, file) }
/** chat.json renamed aside to chat.json.prev (I2). */
const isAside = (op, args, file) => op === SPY.rename && String(args[0]) === file && String(args[1]) === file + V3.prevSuffix
/** A rename or link whose target is file. */
const isOnto = (op, args, file) => [SPY.rename, V3.link].includes(op) && String(args[1]) === file

export function registerKeepCases() {
  const t = (id, row, title, fn, options = CASE) => caseTest(id, row, title, options, fn)
  registerPub(t)
  registerMoved(t)
  registerOwn(t)
  registerAgree(t)
  registerDur(t)
  registerOcc()
  registerPage(t)
  registerLate(t)
  registerR4Back(t)
  registerR4FlipPause(t)
  registerR4SameTarget(t)
  registerR4Temp(t)
  registerR4Repair(t)
  registerR4OldPointer(t)
  registerR4Deadlock(t)
  registerNbNoCopy(t)
  registerNbRecord(t)
  registerNbLate(t)
  registerNbTamper(t)
  registerNbApi()
  registerR5Cas(t)
  registerR5Fence(t)
  registerR5State(t)
  registerR5Partial(t)
  registerR5Restart(t)
  registerR5LateIo(t)
  registerR6Window()
  registerR6Wait(t)
}

// ============================================================== HT-V3-PUB: I2 publication is a compare-and-swap
function registerPub(t) {
  /** [row, flip (the post-publication flip back) or the forward switch]. */
  const SWITCHES = [['forward switch', false], ['flip back to the source', true]]
  for (const [row, flip] of SWITCHES) {
    t('HT-V3-PUB-DT-01', row, 'a competing chat.json written at the moment of the ' + row + ' (after the CAS check, before the aside rename) is never overwritten: chat.json keeps its bytes, the generation is rolled-back (history-publish-failed) or stopped, never done; nothing deleted; a restart changes neither', async (tc) => {
      const s = t9Scope(tc)
      const box = {}
      const isTarget = (next) => (flip ? next?.sessionId === sourceOf(s) : next?.sessionId !== undefined && next.sessionId !== sourceOf(s))
      const sw = atSwitch(isTarget, () => { box.bytes = foreignPointer(s.home, { sessionId: V3.competitor }) })
      const { p, frozen } = await seededRun(s, {
        setup: async (proc) => {
          await proc.createSession(V3.competitor)
          box.competitor = await bytesOf(proc, V3.competitor)
          if (flip) failForward(proc)
        },
        options: { portWrap: sw.portWrap, filesWrap: sw.filesWrap },
      })
      assert.ok(sw.fired(), 'harness: the ' + row + ' was not reached')
      const j = await s.home.latest()
      assert.equal(await s.home.pointerBytes(), box.bytes, 'the competing chat.json was overwritten')
      const stopped = flip ? S.published : S.staged
      assert.ok((j.state === S.rolledBack && j.failure?.code === V3.code.publishFailed) || j.state === stopped,
        'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back (history-publish-failed) or stopped at ' + stopped)
      await assertStored(p, [sourceOf(s), V3.competitor, ...idsOf(j)])
      assert.ok((await bytesOf(p, V3.competitor)).equals(box.competitor), 'the competitor session changed')
      assert.ok(frozen?.length > 0, 'harness: no frozen source snapshot')
      assert.deepEqual((await p.events(sourceOf(s))).slice(0, frozen.length), frozen, 'the source lost its frozen prefix')
      if (!flip) assertUntouched([p])
      const journalBytes = await fsp.readFile(await s.home.journalPath(j.generation), 'utf8')
      await p.close()
      const next = await reopenHome(s)
      await runIdle(s, next)
      assert.equal(await s.home.pointerBytes(), box.bytes, 'the restart moved the competing pointer')
      if (j.state !== S.rolledBack) assert.equal(await fsp.readFile(await s.home.journalPath(j.generation), 'utf8'), journalBytes, 'the restart advanced the stopped generation')
      await assertStored(next, [sourceOf(s), V3.competitor, ...idsOf(j)], 'after the restart')
    })
  }

  t('HT-V3-PUB-ST-02', 'first record vs another writer', "the first manager's record expects no pointer (I2): a chat.json another writer wrote after start() read none is never overwritten; the activation opens the session the disk names (I5)", async (tc) => {
    const s = t9Scope(tc)
    const p = await s.open({ coordinator: 'rotation', newId: taggedId })
    assert.equal(await s.home.pointerBytes(), undefined, 'harness: the home has a pointer')
    await p.createSession(V3.competitor)
    const before = await bytesOf(p, V3.competitor)
    const bytes = foreignPointer(s.home, { sessionId: V3.competitor })
    const activated = await bounded(p.manager.activate())
    assert.equal(await s.home.pointerBytes(), bytes, "the first record overwrote another writer's chat.json")
    assert.notEqual(activated, HUNG, 'the activation hung')
    assert.equal(activated.error, undefined, 'the activation failed: ' + activated.error?.message)
    assert.equal(idOf(activated.value), V3.competitor, 'the activation did not open the session the disk names')
    await assertStored(p, [V3.competitor])
    assert.ok((await bytesOf(p, V3.competitor)).subarray(0, before.length).equals(before), 'the session the disk names lost its log')
  })

  // ---------------------------------------------------------------- durable.swap over a spy fs port
  const { old: OLD, next: NEXT, theirs: THEIRS } = POINTERS
  /** [row, prior chat.json, expected, inject(op, args, world) → true once it acted]. */
  const COMPETING = [
    ['a competitor replaces chat.json right before the aside rename', OLD, OLD, (op, args, w) => isAside(op, args, w.file) && (fs.writeFileSync(w.file, line(THEIRS)), true)],
    ['a competitor creates chat.json between the aside rename and the link (EEXIST)', OLD, OLD, (op, args, w) => op === V3.link && String(args[1]) === w.file && (fs.writeFileSync(w.file, line(THEIRS)), true)],
    ['chat.json already holds another pointer than expected', THEIRS, OLD, () => false],
    ['expected none (a first record) but chat.json exists', THEIRS, undefined, () => false],
  ]
  for (const [row, prior, expected, inject] of COMPETING) {
    tempCase('HT-V3-PUB-DT-03', row, 'durable.swap: ' + row + ' → HistoryError history-publish-failed (reason pointer-moved); chat.json holds the other pointer, never ours', async (root) => {
      const acted = { done: false }
      const w = await swapWorld(root, (op, file, args, world) => { if (!acted.done && inject(op, args, world)) acted.done = true })
      await fsp.writeFile(w.file, line(prior))
      await rejectsHistory(w.durable.swap(w.file, NEXT, expected), V3.code.publishFailed, V3.reason.pointerMoved)
      assert.deepEqual(await parsed(w.file), THEIRS, 'chat.json does not hold the competing pointer')
      if (row.includes('EEXIST')) assert.deepEqual(await parsed(w.prev), OLD, 'the expected pointer is not kept aside (I1)')
    })
  }
  tempCase('HT-V3-PUB-ST-04', 'swap order', 'durable.swap(chat.json, next, old): the temp fsynced, then check(), then chat.json renamed aside to chat.json.prev, then the temp hard-linked to chat.json, then the folder fsynced; chat.json holds next', async (root) => {
    const w = await swapWorld(root)
    await fsp.writeFile(w.file, line(OLD))
    const checks = []
    await w.durable.swap(w.file, NEXT, OLD, async () => { checks.push(w.log.length) })
    assert.deepEqual(await parsed(w.file), NEXT, 'chat.json')
    const synced = w.log.findIndex((e) => e.op === SPY.sync && isTempOf(w.file, e.file))
    const aside = w.log.findIndex((e) => isAside(e.op, e.args, w.file))
    const linked = w.log.findIndex((e) => e.op === V3.link && isTempOf(w.file, e.args[0]) && String(e.args[1]) === w.file)
    const folder = w.log.findIndex((e, i) => i > linked && e.op === SPY.sync && e.file === root)
    assert.equal(checks.length, 1, 'check() did not run once')
    assert.ok(synced >= 0 && synced < checks[0], 'the temp is not fsynced before check()')
    assert.ok(aside >= checks[0], 'chat.json is not renamed aside after check()')
    assert.ok(linked > aside, 'the temp is not hard-linked to chat.json after the aside rename')
    assert.equal(w.log.some((e) => e.op === SPY.rename && String(e.args[1]) === w.file), false, 'a rename (not a link) replaced chat.json')
    assert.ok(folder > linked, 'the folder is not fsynced after the link')
  })
  tempCase('HT-V3-PUB-DT-05', 'check rejects', 'durable.swap: a rejecting check() → the same error, chat.json unchanged and never renamed aside', async (root) => {
    const w = await swapWorld(root)
    await fsp.writeFile(w.file, line(OLD))
    const refusal = new Error('fbtest ht-v3 check refused')
    await assert.rejects(w.durable.swap(w.file, NEXT, OLD, async () => { throw refusal }), (error) => error === refusal)
    assert.deepEqual(await parsed(w.file), OLD)
    assert.equal(w.log.some((e) => isAside(e.op, e.args, w.file)), false, 'chat.json was renamed aside')
  })
  tempCase('HT-V3-PUB-DT-05', 'first record, no file', 'durable.swap with expected none and no chat.json → linked into place; chat.json holds the value', async (root) => {
    const w = await swapWorld(root)
    await w.durable.swap(w.file, OLD, undefined)
    assert.deepEqual(await parsed(w.file), OLD)
  })
  tempCase('HT-V3-PUB-DT-05', 'journal first record', 'journal.writePointer(pointer, undefined) over an existing chat.json → history-publish-failed (pointer-moved), chat.json unchanged', async (root) => {
    const w = await swapWorld(root)
    await fsp.writeFile(w.file, line(THEIRS))
    await rejectsHistory((await w.journal()).writePointer(OLD, undefined), V3.code.publishFailed, V3.reason.pointerMoved)
    assert.deepEqual(await parsed(w.file), THEIRS)
  })
  tempCase('HT-V3-PUB-DT-05', 'repair after a cut between aside and link', 'journal.repairPointer(): chat.json absent beside chat.json.prev → chat.json holds the .prev pointer again (linked back), readPointer answers it', async (root) => {
    const w = await swapWorld(root)
    await fsp.writeFile(w.prev, line(OLD))
    const files = await w.journal()
    await files.repairPointer()
    assert.deepEqual(await parsed(w.file), OLD)
    assert.deepEqual(plain(await files.readPointer()), OLD)
  })
}

// ============================================================== HT-V3-MOVED: I5 the disk pointer is the authority
/** Waits (harness) until generation g is in one of states; answers its journal either way. */
async function settled(s, g, states) {
  await untilOrFail(async () => states.includes((await s.home.journalOf(g))?.state), V3.settleMs, 'generation ' + g + ' ' + states.join('|')).catch(() => {})
  return s.home.journalOf(g)
}
/** I5 end state: rolled-back with one of codes, chat.json as moved, the live manager and every participant on the source, nothing deleted, no new rotation in this process. */
async function expectFollowedSource(s, p, { g, codes, bytes, frozen }) {
  const source = sourceOf(s)
  const j = await s.home.journalOf(g)
  assert.equal(j.state, S.rolledBack, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back')
  if (codes) assert.ok(codes.includes(j.failure?.code), 'failure ' + j.failure?.code + ' is not one of ' + codes.join(', '))
  else assert.ok(Object.values(V3.code).includes(j.failure?.code), 'no history failure code: ' + show(j.failure))
  assert.equal(await s.home.pointerBytes(), bytes, 'chat.json was rewritten')
  assert.equal(idOf(p.port.live()), source, 'the live manager is not the session the disk names')
  assert.equal(p.manager.sessionId(), source, 'X1 does not name the session the disk names')
  assertReferences([p], source, source)
  await assertStored(p, [source, ...idsOf(j)])
  assert.deepEqual((await p.events(source)).slice(0, frozen.length), frozen, 'the source lost its frozen prefix')
  // no new rotation in this process, even at the next completed boundary
  const generations = await s.home.generations()
  await p.boundary(p.port.live() ?? await p.manager.activate())
  await resumeOnce(p)
  assert.deepEqual(await s.home.generations(), generations, 'a new rotation started after the pointer moved')
}

function registerMoved(t) {
  /** [row, moment the pointer moves to the source, trigger that must reconcile]. */
  const MOVES = [
    ['after done, then the next activation', S.done, 'activation'],
    ['after done, then the next job', S.done, 'job'],
    ['after the forward rebind (before done), then the next activation', V3.point.rebind, 'activation'],
    ["right after journal 'published' (the job then finishes)", S.published, 'job'],
  ]
  for (const [row, moment, trigger] of MOVES) {
    t('HT-V3-MOVED-DT-01', row, 'chat.json moved back to the source by something else ' + row + ': the live manager, X1 and every participant follow the disk to the source, the generation is rolled-back (' + (moment === S.done ? 'history-pointer-moved' : 'the finishing step\'s failure, else history-pointer-moved') + '), nothing deleted, no new rotation in this process', async (tc) => {
      const s = t9Scope(tc)
      const box = {}
      const move = (arg) => { box.g = arg?.generation; box.bytes = foreignPointer(s.home, { sessionId: sourceOf(s) }) }
      const hook = async (arg) => {
        if (box.bytes !== undefined || arg.phase !== V3.point.after) return
        if (moment === V3.point.rebind && arg.point === V3.point.rebind) move()
        if (moment === S.published && arg.point === V3.point.journal + S.published) move()
      }
      const { p, frozen } = await seededRun(s, { hook })
      const j = await s.home.latest()
      if (moment === S.done) {
        assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }) + ', not done')
        move()
      }
      assert.ok(box.bytes !== undefined, 'harness: the moment ' + moment + ' was not reached')
      const g = j.generation
      const successor = j.successor?.sessionId
      if (trigger === 'activation') {
        const a = await bounded(p.manager.activate())
        assert.notEqual(a, HUNG, 'the activation hung')
        assert.equal(idOf(a.value), sourceOf(s), 'the next activation did not open the session the disk names (' + (a.error?.message ?? idOf(a.value)) + ')')
        await settled(s, g, [S.rolledBack, S.paused])
        // harness: the notified job journals rolled-back before it ends (its quiesce reopens the manager); wait for the job, not the write
        await untilOrFail(() => p.port.live() !== undefined, V3.settleMs, 'a live manager after the notified job').catch(() => {})
        await p.quiet()
      } else {
        await resumeOnce(p)
        assert.notEqual(idOf(p.port.live()), successor, 'after the job the live manager is still the successor')
        assert.notEqual(p.manager.sessionId(), successor, 'after the job X1 still names the successor')
        assert.equal(idOf((await bounded(p.manager.activate())).value), sourceOf(s), 'the next activation did not open the session the disk names')
      }
      // §2.10 settle: published + source → rolled-back with its failure, else history-pointer-moved; done + source → pointer-moved
      const codes = moment === S.done ? [V3.code.pointerMoved] : undefined
      await expectFollowedSource(s, p, { g, codes, bytes: box.bytes, frozen })
    })
  }
}

// ============================================================== HT-V3-OWN: I3 owner-message conservation (and HT-V3-R5-PARITY)
const FC = V3.failedCompaction
/** A genuine owner message (source kind user, no principal, non-empty text) appended to the surface. */
const isOwnerMessage = (e) => e.type === T9.event.user && e.surfaceOp === 'append' && e.data?.source?.kind === T9.userSource.kind
  && e.data.source.principal === undefined && (e.data.content ?? []).some((b) => b.type === T9.textBlock && b.text.trim() !== '')
/** The text blocks of a user/message or assistant/message event. */
const textsOf = (e) => (e.data?.content ?? e.data?.message?.content ?? []).filter((b) => b.type === T9.textBlock).map((b) => b.text)
/** What a failed checkpoint shadows: [name, predicate(event, events)] — an owner message, or an assistant reply a direct-reply marker names. */
const SHADOWED = Object.freeze({
  owner: ['an owner message', (e) => isOwnerMessage(e)],
  reply: ['a direct-reply-marked assistant reply', (e, events) => e.type === T9.event.assistant && textsOf(e).some((x) => x.trim() !== '')
    && events.some((m) => m.type === V3.r5.directReply && m.data?.assistantSeq === e.seq)],
})
/**
 * On the live manager agent: a compaction/start, its summary, a checkpoint (replace over the latest surface node after the
 * last completed compaction/end that \`shadowed\` accepts, source compact-checkpoint) and a compaction/end with data.error,
 * flushed (the review-3 trace). Answers the shadowed node's text.
 */
async function failedCheckpoint(p, agent, [what, accepts] = SHADOWED.owner) {
  const session = agent.session
  const events = session.snapshotEvents()
  const lastEnd = events.findLast((e) => e.type === FC.event.end && e.data?.error === undefined)
  const target = [...session.surface.nodes].reverse().map((seq) => events[seq]).find((e) => e.seq > lastEnd.seq && accepts(e, events))
  assert.ok(target, 'harness: no ' + what + ' on the surface after the last completed compaction')
  const compactionId = FC.idPrefix + randomUUID()
  const blocks = [{ type: T9.textBlock, text: FC.summary }]
  const start = session.append(FC.event.start, { compactionId, turn: null })
  const summary = session.append(FC.event.summary, {
    compactionId, summary: blocks, shadowedRange: { start: target.seq, end: target.seq }, shadowedSeqs: [target.seq], shadowedTokenCount: FC.tokens,
    provider: INPROC.provider, model: INPROC.models.dshDefault,
  })
  session.append(T9.event.user, { id: randomUUID(), role: T9.role, content: blocks, source: { kind: FC.checkpoint, compactionId } },
    { surfaceOp: { op: FC.replace, startSeq: target.seq, endSeq: target.seq }, sourceEventSeqs: [start.seq, summary.seq, target.seq] })
  session.append(FC.event.end, { compactionId, turn: null, error: FC.error })
  await p.ctx.sessions.flush(session)
  return textsOf(target)[0]
}
/** One character of the first owner message's text in a stored archive log changed (its JSON line rewritten in place). */
async function changeArchivedOwnerText(p, id) {
  const file = (await p.ctx.sessionPersistence.stat(id)).location.path
  const lines = (await fsp.readFile(file, 'utf8')).split('\n')
  const at = lines.findIndex((l) => l.includes('"' + T9.event.user + '"') && l.includes('"role":"' + T9.role + '"') && l.includes('"' + T9.textBlock + '"'))
  assert.ok(at >= 0, 'harness: no owner message in the archive ' + id)
  const event = JSON.parse(lines[at])
  const block = event.data.content.find((b) => b.type === T9.textBlock)
  block.text = block.text.slice(0, -1) + (block.text.at(-1) === 'x' ? 'y' : 'x')
  lines[at] = JSON.stringify(event)
  await fsp.writeFile(file, lines.join('\n'))
}

function registerOwn(t) {
  /** When the failed checkpoint is appended: after archive verification (a faults-port hook) or before the plan (setup). */
  const after = (box, shadowed) => ({ hook: async (arg, p) => {
    if (box.text !== undefined || arg.point !== V3.point.journal + S.archiveVerified || arg.phase !== V3.point.after) return
    box.text = await failedCheckpoint(p, p.port.live() ?? await p.manager.activate(), shadowed)
  } })
  const before = (box, shadowed) => ({ setup: async (p) => { box.text = await failedCheckpoint(p, await p.manager.activate(), shadowed) } })
  /** [id, row, what is shadowed, when, the failure codes allowed (at fenced for the owner rows)]. */
  const ROWS = [
    ['HT-V3-OWN-ST-01', 'after archive verification', SHADOWED.owner, after, [V3.code.ownerGap]],
    ['HT-V3-OWN-ST-01', 'before the plan', SHADOWED.owner, before, [V3.code.ownerGap]],
    ['HT-V3-R5-PARITY-ST-02', 'a direct reply, after archive verification', SHADOWED.reply, after, [V3.code.ownerGap, V3.r5.verifyFailed]],
  ]
  for (const [id, row, shadowed, when, codes] of ROWS) {
    t(id, row, shadowed[0] + ' shadowed by a checkpoint whose compaction then failed (appended ' + row + '): no switch; the generation is rolled-back (' + codes.join(' or ') + '), chat.json still names the source, which still holds the text and is the manager; nothing deleted, no participant moved, the boundary is not retried', async (tc) => {
      const s = t9Scope(tc)
      const box = {}
      const { p } = await seededRun(s, when(box, shadowed))
      assert.ok(box.text, 'harness: the failed checkpoint was not appended')
      const source = sourceOf(s)
      const j = await s.home.latest()
      assert.equal(j.state, S.rolledBack, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back')
      assert.ok(codes.includes(j.failure?.code), 'failure ' + show(j.failure))
      if (shadowed === SHADOWED.owner) assert.equal(j.failure.at, S.fenced, 'failure.at')
      assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'chat.json')
      assert.ok((await p.events(source)).some((e) => textsOf(e).includes(box.text)), 'the shadowed text is not in the pointed-to session')
      assert.equal(idOf(p.port.live() ?? await p.manager.activate()), source, 'the manager is not the source')
      await assertStored(p, [source, ...idsOf(j)])
      assertUntouched([p])
      const generations = await s.home.generations()
      await resumeOnce(p)
      assert.deepEqual(await s.home.generations(), generations, 'the boundary was retried')
    })
  }
  /** [id, row, the journal write after which the output changes, the change (answers the changed session, if any)]. */
  const TAMPER = [
    ['HT-V3-R5-PARITY-ST-01', "an archive's owner text, after archive-verified", S.archiveVerified, async (p, j) => changeArchivedOwnerText(p, j.archives[0].sessionId)],
    // round 5: the written outputs are re-checked at the switch, not only before they are written
    ['HT-V3-R6-WRITTEN-ST-01', "an archive's owner text, after successor-staged", S.staged, async (p, j) => changeArchivedOwnerText(p, j.archives[0].sessionId)],
    ['HT-V3-R6-WRITTEN-ST-01', "the successor's carried owner text, after successor-staged", S.staged, async (p, j) => changeArchivedOwnerText(p, j.successor.sessionId)],
    ['HT-V3-R6-WRITTEN-ST-01', "the seqmap's first successorSeq, after successor-staged", S.staged, async (p, j, s) => {
      const file = generationFile(s.home, REQ.manifestRef(j.generation).replace(/manifest\.json$/, 'seqmap.json'))
      const map = JSON.parse(await fsp.readFile(file, 'utf8'))
      map.seqs[0].successorSeq += 1
      await editJson(file, map)
    }],
  ]
  for (const [id, row, at, change] of TAMPER) {
    t(id, row, row + ' changes by one character or number before the switch: no switch — rolled-back (history-verify-failed), chat.json still the source\'s, the source the manager, every output kept, no participant moved', async (tc) => {
      const s = t9Scope(tc)
      const box = {}
      const hook = async (arg, p) => {
        if (box.j || arg.point !== V3.point.journal + at || arg.phase !== V3.point.after) return
        box.j = await s.home.latest()
        await change(p, box.j, s)
      }
      const { p } = await seededRun(s, { hook })
      assert.ok(box.j, 'harness: nothing was changed')
      const j = await s.home.latest()
      assert.equal(j.state, S.rolledBack, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back')
      assert.equal(j.failure?.code, V3.r5.verifyFailed, 'failure code')
      assert.deepEqual(await s.home.pointer(), { sessionId: sourceOf(s) }, 'chat.json')
      assert.equal(idOf(p.port.live() ?? await p.manager.activate()), sourceOf(s), 'the manager is not the source')
      await assertStored(p, [sourceOf(s), ...idsOf(j)])
      assertUntouched([p])
    })
  }

  // ---------------------------------------------------------------- verifyOwners decision table (unit)
  const ASKS = Object.freeze(['fbtest ht-v3-own first ask', 'fbtest ht-v3-own second ask', 'fbtest ht-v3-own third ask'])
  /** R5-PARITY (order): one owner text at two seqs. */
  const SAME = Object.freeze(['approve', 'approve'])
  const OTHER = 'fbtest ht-v3-own a message by another principal'
  const ANSWER = 'fbtest ht-v3-own answer'
  /** One character changed (the last). */
  const changed = (value) => value.slice(0, -1) + (value.at(-1) === 'x' ? 'y' : 'x')
  /** How one owner message is accounted for. */
  const HOW = Object.freeze({
    archived: 'archived', previous: 'previous', carried: 'carried', none: 'none',
    archivedChanged: 'archived, one character changed', carriedChanged: 'carried, one character changed',
    carriedUnnamed: 'carried with equal text, not named by the SeqMap', archivedOtherRef: 'archived with equal text under another SourceRef',
    replyGap: 'archived, its reply in neither list',
    both: 'archived and carried (one SourceRef twice)', carriedTwice: 'carried twice under its SourceRef', archivedExtra: 'archived, beside an archived entry no source occurrence has',
  })
  /** Where the accounted copies are reversed (source order broken). */
  const REVERSED = Object.freeze({ archive: 'archive', successor: 'successor' })
  /** [id, row, owner texts, how each owner message is accounted for, ok, reversed?]. A principal's message is never accounted for. */
  const ROWS2 = [
    ['HT-V3-OWN-DT-02', 'archived, earlier coverage, carried', ASKS, [HOW.archived, HOW.previous, HOW.carried], true],
    ['HT-V3-OWN-DT-02', 'all archived (generation 0: no previous coverage)', ASKS, [HOW.archived, HOW.archived, HOW.archived], true],
    ['HT-V3-OWN-DT-02', 'all in earlier coverage', ASKS, [HOW.previous, HOW.previous, HOW.previous], true],
    ['HT-V3-OWN-DT-02', 'all carried', ASKS, [HOW.carried, HOW.carried, HOW.carried], true],
    ['HT-V3-OWN-DT-02', 'first: a gap', ASKS, [HOW.none, HOW.previous, HOW.carried], false],
    ['HT-V3-OWN-DT-02', 'last: a gap', ASKS, [HOW.archived, HOW.previous, HOW.none], false],
    ['HT-V3-OWN-DT-02', 'archived text changed by one character', ASKS, [HOW.archivedChanged, HOW.previous, HOW.carried], false],
    ['HT-V3-OWN-DT-02', 'carried text changed by one character', ASKS, [HOW.archived, HOW.previous, HOW.carriedChanged], false],
    ['HT-V3-OWN-DT-02', 'carried but not named by the SeqMap', ASKS, [HOW.archived, HOW.previous, HOW.carriedUnnamed], false],
    ['HT-V3-OWN-DT-02', 'archived under another SourceRef', ASKS, [HOW.archivedOtherRef, HOW.previous, HOW.carried], false],
    ['HT-V3-OWN-DT-02', 'an owner-visible reply a gap', ASKS, [HOW.replyGap, HOW.previous, HOW.carried], false],
    ['HT-V3-R5-PARITY-DT-03', 'two equal texts, both archived in order', SAME, [HOW.archived, HOW.archived], true],
    ['HT-V3-R5-PARITY-DT-03', 'two equal texts, both carried in order', SAME, [HOW.carried, HOW.carried], true],
    ['HT-V3-R5-PARITY-DT-03', 'two equal texts, the first a gap', SAME, [HOW.none, HOW.archived], false],
    ['HT-V3-R5-PARITY-DT-03', 'two equal texts, the second a gap', SAME, [HOW.archived, HOW.none], false],
    ['HT-V3-R5-PARITY-DT-03', 'two equal texts archived in reverse order', SAME, [HOW.archived, HOW.archived], false, REVERSED.archive],
    ['HT-V3-R5-PARITY-DT-03', 'two equal texts carried in reverse order', SAME, [HOW.carried, HOW.carried], false, REVERSED.successor],
    // round 5: multiplicity — nothing beside the source's occurrences, each copy once
    ['HT-V3-R6-OWNERS-DT-01', 'one message both archived and carried', ASKS, [HOW.both, HOW.previous, HOW.carried], false],
    ['HT-V3-R6-OWNERS-DT-01', 'one message carried twice', ASKS, [HOW.archived, HOW.previous, HOW.carriedTwice], false],
    ['HT-V3-R6-OWNERS-DT-01', 'an extra archived message', ASKS, [HOW.archivedExtra, HOW.previous, HOW.carried], false],
    ['HT-V3-R6-OWNERS-DT-01', 'two equal texts, one archived and both carried', SAME, [HOW.both, HOW.carried], false],
  ]
  /** The frozen source: one owner turn per text (its ask and the model's reply), then a turn whose user message is another principal's. */
  function sourceLog(asks) {
    const b = new Log()
    const owners = asks.map((ask) => b.exchange(ask, ANSWER))
    b.turnStart(); b.stepStart(); b.user(OTHER, FIX.source.principal)
    const last = b.say(ANSWER)
    b.stepEnd(); b.turnEnd()
    return { b, owners, last }
  }
  for (const [id, row, asks, how, ok, reversed] of ROWS2) {
    caseTest(id, row, 'verifyOwners: ' + how.join(' / ') + (reversed ? ' (' + reversed + ' order reversed)' : '') + ', every reply accounted with its turn → ' + (ok ? '{ ok: true }' : "{ ok: false, code: 'history-owner-gap', reason: 'owners' }"), {}, async () => {
      const { b, owners, last } = sourceLog(asks)
      const frozen = await b.valid()
      const ref = (seq) => ({ sessionId: FIX.session, seq })
      const reply = (seq) => ({ blocks: [text(ANSWER)], sources: [ref(seq)], kind: V3.r5.prose })
      const archived = []
      const carried = []
      const sources = []
      owners.forEach(({ user: seq, reply: replySeq }, i) => {
        const archive = (value, source = ref(seq)) => archived.push({ user: { blocks: [text(value)], source }, assistant: [reply(replySeq)], time: frozen[seq].time })
        const carry = (value, named = true) => carried.push([{ value, named, source: ref(seq) }, { reply: true, named: true, source: ref(replySeq) }])
        if (how[i] === HOW.none) archived.push({ assistant: [reply(replySeq)], time: frozen[replySeq].time })
        if ([HOW.archived, HOW.both, HOW.archivedExtra].includes(how[i])) archive(asks[i])
        if (how[i] === HOW.archivedExtra) archived.push({ user: { blocks: [text(asks[i])], source: ref(frozen.length) }, assistant: [], time: frozen[seq].time })
        if ([HOW.both, HOW.carriedTwice].includes(how[i])) carry(asks[i])
        if (how[i] === HOW.replyGap) archived.push({ user: { blocks: [text(asks[i])], source: ref(seq) }, assistant: [], time: frozen[seq].time })
        if (how[i] === HOW.archivedChanged) archive(changed(asks[i]))
        if (how[i] === HOW.archivedOtherRef) archive(asks[i], ref(seq + 1))
        if (how[i] === HOW.previous) sources.push({ sessionId: FIX.session, fromSeq: seq, toSeq: replySeq })
        if ([HOW.carried, HOW.carriedTwice].includes(how[i])) carry(asks[i])
        if (how[i] === HOW.carriedChanged) carry(changed(asks[i]))
        if (how[i] === HOW.carriedUnnamed) carry(asks[i], false)
      })
      const turns = reversed === REVERSED.archive ? archived.reverse() : archived
      const successor = new Log()
      const seqs = []
      successor.turnStart(); successor.stepStart(); successor.head()
      const items = (reversed === REVERSED.successor ? carried.reverse() : carried).flat()
      for (const { value, reply: isReply, named, source } of [...items, { reply: true, named: true, source: ref(last) }]) {
        const at = isReply ? successor.say(ANSWER) : successor.user(value)
        if (named) seqs.push({ successorSeq: at, source })
      }
      successor.stepEnd(); successor.turnEnd()
      const events = await successor.valid()
      const previous = sources.length > 0 ? { sources } : undefined
      const verdict = await (await moduleOf('verify')).verifyOwners(frozen, { origin: { sessionId: FIX.session }, previous, turns }, { events, seqMap: { seqs, turns: [] } })
      assert.deepEqual(plain(verdict), ok ? { ok: true } : { ok: false, code: V3.code.ownerGap, reason: V3.reason.owners })
    })
  }
}

// ============================================================== HT-V3-AGREE: I4 ownership before any reference moves
/** A stored session other than the manager with two owner turns. */
async function unrelatedSession(p, id) {
  const handle = await p.openSession(id)
  await p.turn(handle.agent, V3.unrelatedTurn)
  await p.ctx.sessions.flush(handle.agent.session)
  await handle.dispose()
}
/** A session's stored bytes and workspace membership. */
async function storedState(p, id) {
  const registry = p.ctx.get(V3.services.workspaces)
  const attached = (await registry.resolveByPath(p.home.cwd))?.sessionIds.includes(id) ?? false
  return { bytes: (await bytesOf(p, id)).toString('base64'), attached, archived: registry.archivedSessionIds.includes(id) }
}
/** A file of generation g's folder (§2.1 layout). */
const generationFile = (home, ref) => path.join(home.directory, ref)
const journalRef = (g) => REQ.manifestRef(g).replace(/manifest\.json$/, 'journal.json')
/** Rewrites one field of a stored JSON file (as an outside edit would). */
async function editJson(file, patch) {
  const value = JSON.parse(await fsp.readFile(file, 'utf8'))
  await fsp.writeFile(file, JSON.stringify({ ...value, ...patch }) + '\n')
}

function registerAgree(t) {
  /** [row, state the generation stopped in, file whose field changes, the field, where chat.json then points]. */
  const ROWS = [
    ['published: journal.sourceSessionId', S.published, 'journal', 'sourceSessionId', 'successor'],
    ['published: manifest.previous', S.published, 'manifest', 'previous', 'successor'],
    ['done: manifest.previous, chat.json moved back to the source', S.done, 'manifest', 'previous', 'source'],
    ['done: journal.sourceSessionId, chat.json moved to that session', S.done, 'journal', 'sourceSessionId', 'unrelated'],
  ]
  for (const [row, state, file, field, pointsTo] of ROWS) {
    t('HT-V3-AGREE-DT-01', row, 'a ' + state + ' generation whose ' + file + '.' + field + ' alone names an unrelated stored session (chat.json on the ' + pointsTo + '): after a restart no participant is rebound from or to anything, the unrelated session keeps its bytes and workspace membership, journal and chat.json unchanged, nothing deleted; recovery fails closed / the coordinator stops (history-corrupt)', async (tc) => {
      const s = t9Scope(tc)
      const crash = new Error(V3.crash)
      const hook = async (arg) => { if (state === S.published && arg.point === V3.point.journal + S.published && arg.phase === V3.point.after) throw crash }
      const first = await seededRun(s, { hook, setup: (p) => unrelatedSession(p, V3.unrelated) })
      const j = await s.home.latest()
      if (state === S.published) assert.equal(first.outcome, crash, 'harness: the job did not crash after journal published (' + (first.outcome?.message ?? show(j?.state)) + ')')
      assert.equal(j.state, state, 'harness: the generation is ' + show({ state: j.state, failure: j.failure }) + ', not ' + state)
      await first.p.close()
      const g = j.generation
      await editJson(generationFile(s.home, file === 'journal' ? journalRef(g) : REQ.manifestRef(g)), { [field]: V3.unrelated })
      if (pointsTo !== 'successor') foreignPointer(s.home, { sessionId: pointsTo === 'source' ? sourceOf(s) : V3.unrelated })
      const probe = await s.open({ coordinator: 'none', recover: false })
      const before = await storedState(probe, V3.unrelated)
      assert.ok((await probe.events(V3.unrelated)).length >= V3.unrelatedEvents, 'harness: the unrelated session is too short')
      await probe.close()
      const files = { journal: await fsp.readFile(generationFile(s.home, journalRef(g)), 'utf8'), pointer: await s.home.pointerBytes() }
      const p = await reopenHome(s)
      await runIdle(s, p)
      for (let i = 0; i < T9.participants.length; i++) assert.deepEqual(p.participants[i].changes, [], T9.participants[i] + ' was asked to rebind')
      assert.deepEqual(await storedState(p, V3.unrelated), before, 'the unrelated session changed (bytes or workspace membership)')
      assert.equal(await fsp.readFile(generationFile(s.home, journalRef(g)), 'utf8'), files.journal, 'the journal was rewritten')
      assert.equal(await s.home.pointerBytes(), files.pointer, 'chat.json was rewritten')
      await assertStored(p, [sourceOf(s), V3.unrelated, ...idsOf(j)])
      assert.ok(p.logs.some((l) => l.text.includes(V3.code.corrupt)), 'no history-corrupt refusal or stop was logged')
    })
  }
}

// ============================================================== HT-V3-DUR: I7 durability is fsync, not read-back
/**
 * Every route a coordinator write can take through a spy fs port sharing fail(op, file, args): its durable files, its
 * journal store, and the session port's publish (routed through that journal store's writePointer).
 */
async function spiedRoutes(s, fail) {
  const M = { durable: await moduleOf('durable'), journal: await moduleOf('journal') }
  const files = M.journal.createJournalStore({ directory: s.home.directory, pointerFile: s.home.pointerFile, files: M.durable.createDurableFiles(spyFs({ fail }).port, { root: s.home.directory }) })
  return {
    durablePort: { fail },
    filesWrap: () => files,
    portWrap: (port) => Object.freeze({ ...port, publish: (next, ...rest) => files.writePointer(next, ...rest) }),
  }
}

function registerDur(t) {
  t('HT-V3-DUR-ST-01', 'EIO on the folder fsync after the switch', "the pointer's parent-folder fsync fails (EIO) after the forward switch put the successor's chat.json in place: the switch is aborted, chat.json holds the old pointer again (its bytes), the generation is rolled-back (history-publish-failed), the source is the live manager, nothing deleted, no participant moved", async (tc) => {
    const s = t9Scope(tc)
    const inj = { committed: false, done: false }
    const fail = (op, file, args) => {
      // only the switch's own link of its temp (start-up recovery's repair links chat.json.prev, and fails on a fresh home)
      if (isOnto(op, args, s.home.pointerFile) && isTempOf(s.home.pointerFile, args[0])) inj.committed = true
      if (inj.committed && !inj.done && op === SPY.sync && file === s.home.directory) { inj.done = true; return fsError(V3.eio) }
      return undefined
    }
    const box = {}
    const { p } = await seededRun(s, { setup: async () => { box.bytes = await s.home.pointerBytes() }, options: await spiedRoutes(s, fail) })
    assert.ok(inj.done, 'harness: no folder fsync after the switch was failed')
    const j = await s.home.latest()
    assert.equal(j.state, S.rolledBack, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back')
    assert.equal(j.failure?.code, V3.code.publishFailed, 'failure code')
    assert.equal(await s.home.pointerBytes(), box.bytes, 'chat.json does not hold the old pointer')
    assert.equal(idOf(p.port.live() ?? await p.manager.activate()), sourceOf(s), 'the live manager is not the source')
    await assertStored(p, [sourceOf(s), ...idsOf(j)])
    assertUntouched([p])
  })

  t('HT-V3-DUR-ST-02', "the 'published' journal renamed, then EIO", "the 'published' journal write renames, then reports EIO: the coordinator stops (no read-back reconciliation): the journal on disk stays published, chat.json names the successor, no participant moves and another resume() writes nothing; a restart finishes the generation done with every participant on the successor, nothing deleted", async (tc) => {
    const s = t9Scope(tc)
    const inj = { done: false }
    const fail = (op, file, args) => {
      if (inj.done || op !== SPY.rename || path.basename(String(args[1])) !== V3.journalFile) return undefined
      let next
      try { next = JSON.parse(fs.readFileSync(String(args[0]), 'utf8')) } catch { return undefined }
      if (next.state !== S.published) return undefined
      inj.done = true
      fs.renameSync(String(args[0]), String(args[1]))
      return fsError(V3.eio)
    }
    const { p } = await seededRun(s, { options: await spiedRoutes(s, fail) })
    assert.ok(inj.done, "harness: the 'published' journal write was not reached")
    const j = await s.home.latest()
    assert.equal(j.state, S.published, 'the stopped generation moved on to ' + show({ state: j.state, failure: j.failure }))
    assert.deepEqual(await s.home.pointer(), { sessionId: j.successor.sessionId, generation: j.generation, manifest: REQ.manifestRef(j.generation) }, 'chat.json')
    assertUntouched([p])
    const journalBytes = await fsp.readFile(await s.home.journalPath(j.generation), 'utf8')
    await resumeOnce(p)
    assert.equal(await fsp.readFile(await s.home.journalPath(j.generation), 'utf8'), journalBytes, 'the stopped coordinator wrote the journal again')
    assertUntouched([p])
    await p.close()
    const next = await reopenHome(s)
    await bounded(next.manager.activate())
    await runIdle(s, next)
    const last = await s.home.latest()
    assert.equal(last.generation, j.generation, 'another generation ran')
    assert.equal(last.state, S.done, 'the restart did not finish: ' + show({ state: last.state, failure: last.failure }))
    assertReferences([p, next], j.successor.sessionId, sourceOf(s))
    await assertStored(next, [sourceOf(s), ...idsOf(j)])
  })

  // ---------------------------------------------------------------- the file protocol over a spy fs port
  const { old: OLD, next: NEXT } = POINTERS
  /** [row, extra fault on the restore (chat.json.prev renamed back), expected code]. */
  const AFTER_LINK = [['the restore succeeds', false, undefined], ['the restore fails too', true, V3.code.pointerUnknown]]
  for (const [row, restoreFails, code] of AFTER_LINK) {
    tempCase('HT-V3-DUR-DT-03', row, 'durable.swap: EIO on the folder fsync after the link, ' + row + ' → rejects' + (code ? ' with HistoryError ' + code + ' (the state is uncertain)' : ' and chat.json holds the expected pointer again'), async (root) => {
      const inj = { linked: false, synced: false }
      const w = await swapWorld(root, (op, file, args, world) => {
        if (isOnto(op, args, world.file)) inj.linked = true
        if (inj.linked && !inj.synced && op === SPY.sync && file === world.root) { inj.synced = true; return fsError(V3.eio) }
        if (restoreFails && inj.synced && op === V3.link && String(args[0]) === world.prev) return fsError(V3.eio)
        return undefined
      })
      await fsp.writeFile(w.file, line(OLD))
      if (code) await rejectsHistory(w.durable.swap(w.file, NEXT, OLD), code)
      else {
        await assert.rejects(w.durable.swap(w.file, NEXT, OLD))
        assert.deepEqual(await parsed(w.file), OLD, 'chat.json was not restored')
      }
      assert.ok(inj.synced, 'harness: the folder fsync after the link was not reached')
    })
  }
  tempCase('HT-V3-DUR-ST-04', 'makeDirectory retried', 'makeDirectory(<root>/history/7): the first call fails on a parent fsync (EIO); the retry, with every folder now existing, opens and fsyncs <root>/history and <root> again (I7: a retry never skips a directory because it exists)', async (root) => {
    const inj = { done: false }
    const w = await swapWorld(root, (op) => { if (!inj.done && op === SPY.sync) { inj.done = true; return fsError(V3.eio) } return undefined })
    const dir = path.join(root, ...V3.generationFolder)
    await assert.rejects(w.durable.makeDirectory(dir))
    assert.ok(inj.done, 'harness: no parent fsync was failed')
    const from = w.log.length
    await w.durable.makeDirectory(dir)
    const retry = w.log.slice(from)
    for (const parent of [path.dirname(dir), root]) {
      const opened = retry.findIndex((e) => e.op === SPY.open && e.file === parent)
      assert.ok(opened >= 0 && retry.some((e, i) => i > opened && e.op === SPY.sync && e.file === parent), 'the retry did not fsync ' + parent)
    }
  })
}

// ============================================================== HT-V3-OCC: I8 an UNKNOWN_TOOL retraction answers its own call occurrence
const OCC = Object.freeze({
  prelude: Object.freeze(['fbtest ht-v3-occ prelude ask', 'fbtest ht-v3-occ prelude answer']),
  asks: Object.freeze(['fbtest ht-v3-occ first ask', 'fbtest ht-v3-occ second ask']),
  sends: Object.freeze(['fbtest ht-v3-occ the first legacy send', 'fbtest ht-v3-occ the second legacy send']),
  legacySent: 'legacy-sent',
  delivered: Object.freeze({}),
  retracted: Object.freeze({ isError: true, error: FIX.error.retracted }),
})
/** One owner turn whose step calls the native message_user tool (legacy: before the cutover) as call number callIndex + 1. */
function legacyTurn(b, ask, message, callIndex, result) {
  b.turnStart(); b.stepStart(); b.user(ask)
  b.calls = callIndex // DSH stores the model's call id as given, so a later call may reuse an earlier one's
  const args = { [FIX.tool.argument]: message }
  b.say([b.callBlock(FIX.tool.send, args)])
  const call = b.call(FIX.tool.send, args)
  b.result(call.callId, result)
  b.stepEnd(); b.turnEnd()
  return call
}

function registerOcc() {
  const { delivered: OK, retracted: GONE } = OCC
  /** [row, first call's result, second call's result, the second reuses the first's id, the sends kept (indexes)]. */
  const ROWS = [
    ['reused id: first delivered, second answered UNKNOWN_TOOL', OK, GONE, true, [0]],
    ['distinct ids: first delivered, second answered UNKNOWN_TOOL (control)', OK, GONE, false, [0]],
    ['reused id: first answered UNKNOWN_TOOL, second delivered', GONE, OK, true, [1]],
    ['reused id: both delivered (control)', OK, OK, true, [0, 1]],
  ]
  for (const [row, first, second, reused, kept] of ROWS) {
    caseTest('HT-V3-OCC-DT-01', row, 'two legacy message_user calls (' + row + '): project keeps exactly the legacy sends ' + kept.map((i) => '#' + (i + 1)).join(' and ') + ', each from its own call; a retraction drops only the call it answers', {}, async () => {
      const b = new Log()
      b.exchange(...OCC.prelude)
      const from = b.next
      const calls = [legacyTurn(b, OCC.asks[0], OCC.sends[0], 0, first)]
      calls.push(legacyTurn(b, OCC.asks[1], OCC.sends[1], reused ? 0 : 1, second))
      assert.equal(calls[0].callId === calls[1].callId, reused, 'harness: call ids ' + calls.map((c) => c.callId).join(', '))
      b.cutover()
      const turns = (await moduleOf('projection')).project((await b.valid()).slice(from), { sessionId: FIX.session })
      const sends = turns.flatMap((turn) => turn.assistant).filter((entry) => entry.kind === OCC.legacySent)
      assert.deepEqual(plain(sends), kept.map((i) => ({ blocks: [text(OCC.sends[i])], sources: [{ sessionId: FIX.session, seq: calls[i].seq }], kind: OCC.legacySent })))
    })
  }
}

// ============================================================== HT-V3-PAGE: X1 names the manager again right after an ordinary roll back
function registerPage(t) {
  /** [row, arrange(p, box) → options for s.open: a non-crash failure after publication, the successor unwritten]. */
  const FAILURES = [
    ["a participant's forward rebind rejects", () => ({})],
    ['the reopen of the successor rejects', (box) => ({ portWrap: (port) => Object.freeze({ ...port, reopen: async (...args) => {
      if (box.reopenFailed) return port.reopen(...args)
      box.reopenFailed = true
      throw hostError()
    } }) })],
  ]
  for (const [row, arrange] of FAILURES) {
    t('HT-V3-PAGE-ST-01', row, row + ' after publication (successor unwritten): the flip ends the job rolled-back (history-step-failed) with chat.json on the source, and X1 (session.sessionId()) names the source right after the job, without another activateAttached; every participant on the source, nothing deleted', async (tc) => {
      const s = t9Scope(tc)
      const box = {}
      const p = await s.open({ coordinator: 'rotation', seed: true, newId: taggedId, ...arrange(box) })
      if (row.includes('rebind')) failForward(p)
      const source = sourceOf(s)
      await p.manager.activate()
      assert.equal(p.manager.sessionId(), source, 'harness: X1 does not name the source before the job')
      if (await resumeOnce(p) === HUNG) assert.fail('the job hung')
      if (!row.includes('rebind')) assert.ok(box.reopenFailed, 'harness: the reopen was not failed')
      else assert.ok(p.failedOnce, 'harness: the rebind was not failed')
      const j = await s.home.latest()
      assert.equal(j.state, S.rolledBack, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back')
      assert.equal(j.failure?.code, V3.code.stepFailed, 'failure code')
      assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'chat.json')
      assert.equal(p.manager.sessionId(), source, 'X1 does not name the source manager right after the job')
      assert.equal(idOf(p.port.live()), source, 'the live manager is not the source')
      assertReferences([p], source, source)
      await assertStored(p, [source, ...idsOf(j)])
    })
  }
}

// ============================================================== HT-V3-LATE: I6 late writes to the old session after the switch
const LATE = Object.freeze({
  source: 'fbtest ht-v3-late an owner message sent to the old session after the switch',
  successor: 'fbtest ht-v3-late an owner message the successor accepted',
})
/** A second writer (a stale tab's POST: DSH resumes the old id) stores an owner message in session id, flushed. */
async function lateWrite(p, id, text) {
  const handle = await p.resumeElsewhere(id)
  await p.turn(handle.agent, text)
  await p.ctx.sessions.flush(handle.agent.session)
  await handle.dispose()
}

function registerLate(t) {
  /** [row, the successor accepted an owner message first, detected by: 'job' (the next job in the process) | 'restart']. */
  const ROWS = [
    ['successor unwritten, the next job', false, 'job'],
    ['successor unwritten, a restart', false, 'restart'],
    ['successor written, the next job', true, 'job'],
    ['successor written, a restart', true, 'restart'],
  ]
  for (const [row, written, trigger] of ROWS) {
    const outcome = written ? 'paused (history-late-write): chat.json stays on the successor, which stays the manager; both sessions kept with their messages' : 'switched back: rolled-back (history-late-write), chat.json {sessionId: source}, the source (holding the late message) is the manager and every participant names it'
    t('HT-V3-LATE-DT-01', row, 'after done, an owner message is appended to the old session by a second writer (' + row + '): detected (source larger than frozen.bytes, an accepted write after frozen.head) → ' + outcome + '; nothing deleted', async (tc) => {
      const s = t9Scope(tc)
      const first = await seededRun(s)
      const source = sourceOf(s)
      const j = await s.home.latest()
      assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }) + ', not done')
      const successor = j.successor.sessionId
      if (written) {
        const live = first.p.port.live() ?? await first.p.manager.activate()
        assert.equal(idOf(live), successor, 'harness: the manager is not the successor')
        await first.p.turn(live, LATE.successor)
        await first.p.ctx.sessions.flush(live.session)
      }
      let p = first.p
      if (trigger === 'job') await lateWrite(p, source, LATE.source)
      else {
        await p.close()
        const probe = await s.open({ coordinator: 'none', recover: false })
        await lateWrite(probe, source, LATE.source)
        await probe.close()
        p = await reopenHome(s)
      }
      assert.ok(holdsText((await p.events(source)).slice((j.frozen?.head ?? j.frozenHead) + 1), LATE.source), 'harness: the late message is not stored in the old session')
      await bounded(p.manager.activate())
      await resumeOnce(p)
      const last = await s.home.journalOf(j.generation)
      const procs = trigger === 'job' ? [p] : [first.p, p]
      assert.equal(last.state, written ? S.paused : S.rolledBack, 'the generation is ' + show({ state: last.state, failure: last.failure }))
      assert.equal(last.failure?.code, V3.code.lateWrite, 'failure code')
      const keeper = written ? successor : source
      assert.deepEqual(await s.home.pointer(), written ? { sessionId: successor, generation: j.generation, manifest: REQ.manifestRef(j.generation) } : { sessionId: source }, 'chat.json')
      assert.equal(idOf(p.port.live() ?? await p.manager.activate()), keeper, 'the manager is not the session chat.json names')
      assertReferences(procs, keeper, source)
      assert.ok(holdsText(await p.events(source), LATE.source), 'the late message is no longer in the old session')
      if (written) assert.ok(holdsText(await p.events(successor), LATE.successor), "the successor lost its owner's message")
      await assertStored(p, [source, ...idsOf(j)])
    })
  }
}

// ============================================================== HT-V3-R4: the fourth review (a3ff148b)
// ---------------------------------------------------------------- R4-BACK: a pointer moved back while the manager is busy
/** Holds the next model request of process p (a turn stays running) until the returned release() is called. */
function holdNextRequest(p) {
  const held = Promise.withResolvers()
  const reached = Promise.withResolvers()
  const before = p.state.onRequest
  p.state.onRequest = async (options) => {
    p.state.onRequest = before
    reached.resolve()
    await held.promise
    return before?.(options)
  }
  return { reached: reached.promise, release: () => held.resolve() }
}

function registerR4Back(t) {
  t('HT-V3-R4-BACK-ST-01', 'moved back while a turn runs', 'after done, chat.json is moved back to the source by something else while the successor manager runs a turn (the quiesce defers): the job does not stop the coordinator; after the turn ends the next job moves every participant back: rolled-back (history-pointer-moved), chat.json as moved, the source the manager, nothing deleted', async (tc) => {
    const s = t9Scope(tc)
    const { p, frozen } = await seededRun(s)
    const j = await s.home.latest()
    assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }) + ', not done')
    const source = sourceOf(s)
    const live = p.port.live() ?? await p.manager.activate()
    assert.equal(idOf(live), j.successor.sessionId, 'harness: the manager is not the successor')
    const hold = holdNextRequest(p)
    await p.startTurn(live, V3.busyTurn)
    await hold.reached
    const bytes = foreignPointer(s.home, { sessionId: source })
    // a job while the manager is busy: the move back must wait, not stop history for the process
    await resumeOnce(p)
    assert.equal((await s.home.journalOf(j.generation)).state, S.done, 'harness: the busy job already settled the generation')
    hold.release()
    await live.whenIdle()
    await resumeOnce(p)
    const last = await s.home.journalOf(j.generation)
    assert.equal(last.state, S.rolledBack, 'after the turn the next job did not move the references back: ' + show({ state: last.state, failure: last.failure }))
    assert.equal(last.failure?.code, V3.code.pointerMoved, 'failure code')
    assert.equal(await s.home.pointerBytes(), bytes, 'chat.json was rewritten')
    assertReferences([p], source, source)
    assert.equal(idOf((await bounded(p.manager.activate())).value), source, 'the manager is not the session chat.json names')
    await assertStored(p, [source, ...idsOf(j)])
    assert.deepEqual((await p.events(source)).slice(0, frozen.length), frozen, 'the source lost its frozen prefix')
  })
}

// ---------------------------------------------------------------- R4-FLIPPAUSE: the flip's switch fails with the pointer restored
const builtinFs = createRequire(import.meta.url)('node:fs/promises')
/**
 * Replaces fs/promises' \`name\` for every module of this process (node:module syncBuiltinESMExports updates the ESM
 * bindings, so core's session.js, whose journal store uses the real fs, is reached too) until the case ends.
 * wrap(original) answers the replacement; it must call original for everything it does not inject.
 */
function patchFs(tc, name, wrap) {
  const original = builtinFs[name]
  builtinFs[name] = wrap(original)
  syncBuiltinESMExports()
  const restore = () => { if (builtinFs[name] === original) return; builtinFs[name] = original; syncBuiltinESMExports() }
  tc.after(restore)
  return restore
}
const errnoError = (code) => Object.assign(new Error(code + ': injected by HT-V3-R4'), { code })
/** The pointer a temp beside chat.json holds (the switch being made), or undefined. */
function tempPointer(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return undefined }
}

/** The flip's switch fails after its aside rename (EIO linking the temp of the previous pointer): answers {done} once it fired. */
function failFlipLink(tc, s) {
  const inj = { done: false }
  patchFs(tc, 'link', (link) => async (from, to, ...rest) => {
    const target = isTempOf(s.home.pointerFile, from) && tempPointer(String(from))
    if (!inj.done && String(to) === s.home.pointerFile && s.home.seeded && target?.sessionId === sourceOf(s) && target.generation === undefined) {
      inj.done = true
      throw errnoError(V3.errno.eio)
    }
    return link(from, to, ...rest)
  })
  return inj
}

function registerR4FlipPause(t) {
  t('HT-V3-R4-FLIPPAUSE-ST-01', 'EIO on the flip\'s link', "a participant's forward rebind fails (successor unwritten), then the flip's switch fails after the aside rename (EIO on linking the previous pointer into place; the expected pointer is restored): never paused with the references split — the generation stays published (chat.json the successor's, the job's lease released) and the next job rebinds by the disk pointer: done, every participant on the successor, the successor the manager; nothing deleted", async (tc) => {
    const s = t9Scope(tc)
    const inj = failFlipLink(tc, s)
    const { p } = await seededRun(s, { setup: (proc) => failForward(proc) })
    assert.ok(inj.done, "harness: the flip's link was not reached")
    const j = await s.home.latest()
    const successor = j.successor.sessionId
    assert.ok([S.published, S.done].includes(j.state), 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected published (or done by a later job)')
    assert.deepEqual(await s.home.pointer(), { sessionId: successor, generation: j.generation, manifest: REQ.manifestRef(j.generation) }, 'chat.json')
    // the job released the old source's lease (§2.8 layer 1)
    const lease = await p.store.lease(sourceOf(s)).catch((e) => assert.fail('the old lease is still held after the job (' + e?.name + ')'))
    await lease.release()
    await resumeOnce(p)
    assert.equal((await s.home.journalOf(j.generation)).state, S.done, 'the next job did not finish forward')
    assertReferences([p], successor, sourceOf(s))
    assert.equal(idOf(p.port.live() ?? (await bounded(p.manager.activate())).value), successor, 'the manager is not the successor')
    await assertStored(p, [sourceOf(s), ...idsOf(j)])
  })
}

// ---------------------------------------------------------------- R4-SAMETARGET: a competitor writes the flip's own target
function registerR4SameTarget(t) {
  t('HT-V3-R4-SAMETARGET-ST-01', "the flip's target written right before its aside rename", "a participant's forward rebind fails (successor unwritten); right before the flip's aside rename something else writes chat.json with exactly the flip's target (the previous pointer, byte-equal): that is the switch done — rolled-back, chat.json the source's, every participant and the manager (X1) on the source; a restart activates the source (no refusal), nothing deleted", async (tc) => {
    const s = t9Scope(tc)
    const box = {}
    patchFs(tc, 'rename', (rename) => async (from, to, ...rest) => {
      const flip = (pointer) => pointer.sessionId === sourceOf(s) && pointer.generation === undefined
      if (box.bytes === undefined && s.home.seeded && String(from) === s.home.pointerFile && String(to) === s.home.pointerFile + V3.prevSuffix
        && pendingTemps(s.home.pointerFile, flip).length > 0) box.bytes = foreignPointer(s.home, { sessionId: sourceOf(s) })
      return rename(from, to, ...rest)
    })
    const { p } = await seededRun(s, { setup: (proc) => failForward(proc) })
    assert.ok(box.bytes !== undefined, "harness: the flip's aside rename was not reached")
    const source = sourceOf(s)
    const j = await s.home.latest()
    assert.equal(j.state, S.rolledBack, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back')
    assert.ok([V3.code.stepFailed, V3.code.pointerMoved].includes(j.failure?.code), 'failure ' + show(j.failure))
    assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'chat.json')
    assertReferences([p], source, source)
    assert.equal(idOf(p.port.live() ?? (await bounded(p.manager.activate())).value), source, 'the manager is not the source')
    assert.equal(p.manager.sessionId(), source, 'X1 does not name the source')
    await p.close()
    const next = await reopenHome(s)
    const activated = await bounded(next.manager.activate())
    assert.equal(activated.error, undefined, 'after a restart the manager is not activated: ' + activated.error?.message)
    assert.equal(idOf(activated.value), source, 'after a restart the manager is not the source')
    assert.equal(next.logText(REQ.startRefusal).length, 0, 'the restart refused recovery')
    assert.equal((await s.home.journalOf(j.generation)).state, S.rolledBack, 'the restart changed the generation')
    await assertStored(next, [source, ...idsOf(j)])
  })
}

// ---------------------------------------------------------------- R4-TEMP: the temp's removal fails after a successful switch
/** Whether two paths name the same file (inode, hard links of one file), both existing. */
function sameFile(a, b) {
  try { const [x, y] = [fs.statSync(a), fs.statSync(b)]; return x.ino === y.ino && x.dev === y.dev } catch { return false }
}

function registerR4Temp(t) {
  t('HT-V3-R4-TEMP-ST-01', "EPERM removing the forward switch's temp", "the forward switch links the successor's pointer into chat.json, then removing its temp fails (EPERM): the switch is done — the generation ends done, chat.json the successor's pointer, the successor the live manager (X1, the next activation) without a restart, every participant on it", async (tc) => {
    const s = t9Scope(tc)
    const inj = { done: false }
    patchFs(tc, 'rm', (rm) => async (target, ...rest) => {
      if (!inj.done && isTempOf(s.home.pointerFile, target) && s.home.seeded && sameFile(String(target), s.home.pointerFile) && tempPointer(String(target))?.generation !== undefined) {
        inj.done = true
        throw errnoError(V3.errno.eperm)
      }
      return rm(target, ...rest)
    })
    const { p } = await seededRun(s)
    assert.ok(inj.done, "harness: the temp's removal after the link was not reached")
    const j = await s.home.latest()
    const successor = j.successor?.sessionId
    assert.equal(j.state, S.done, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected done')
    assert.deepEqual(await s.home.pointer(), { sessionId: successor, generation: j.generation, manifest: REQ.manifestRef(j.generation) }, 'chat.json')
    const activated = await bounded(p.manager.activate())
    assert.equal(activated.error, undefined, 'the next activation failed: ' + activated.error?.message)
    assert.equal(idOf(activated.value), successor, 'the next activation is not the successor')
    assert.equal(p.manager.sessionId(), successor, 'X1 does not name the successor')
    assertReferences([p], successor, sourceOf(s))
    await assertStored(p, [sourceOf(s), ...idsOf(j)])
  })

  const { old: OLD, next: NEXT } = POINTERS
  tempCase('HT-V3-R4-TEMP-DT-02', 'EPERM on the temp after the link', "durable.swap: the temp's removal after a successful link and folder fsync fails (EPERM) → the switch is done: swap resolves and chat.json holds the new pointer", async (root) => {
    const inj = { linked: false, done: false }
    const w = await swapWorld(root, (op, file, args, world) => {
      if (isOnto(op, args, world.file)) inj.linked = true
      if (inj.linked && !inj.done && op === 'rm' && isTempOf(world.file, file)) { inj.done = true; return errnoError(V3.errno.eperm) }
      return undefined
    })
    await fsp.writeFile(w.file, line(OLD))
    await w.durable.swap(w.file, NEXT, OLD)
    assert.ok(inj.done, "harness: the temp's removal after the link was not reached")
    assert.deepEqual(await parsed(w.file), NEXT)
  })
}

// ---------------------------------------------------------------- R4-REPAIR: chat.json.prev is repaired only for a live generation
const crashAfter = (point) => async (arg) => { if (arg.point === point && arg.phase === V3.point.after) throw new Error(V3.crash) }

function registerR4Repair(t) {
  /** [row, how the generation ends (setup of the seeded run), the state it ends in, repaired after a restart]. */
  const ROWS = [
    ['rolled-back (a completed flip)', (tc, s) => ({ setup: (p) => failForward(p) }), S.rolledBack, false],
    ['done', () => ({}), S.done, true],
    // a running generation's repair: HT-V3-R5-RESTART-ST-01 (a cut between the aside rename and the link, two more switches)
  ]
  for (const [row, arrange, state, repaired] of ROWS) {
    const outcome = repaired ? 'repairs it: chat.json holds the aside pointer again (the .prev name dropped, no alias) and the manager is its session' : 'does not resurrect it: no chat.json (the legacy path: the next activation creates a new manager), chat.json.prev kept'
    t('HT-V3-R4-REPAIR-DT-01', row, 'a generation ' + row + ', then chat.json absent beside chat.json.prev (removed by hand / a crash between aside and link): start-up recovery ' + outcome, async (tc) => {
      const s = t9Scope(tc)
      const { p } = await seededRun(s, arrange(tc, s))
      const j = await s.home.latest()
      assert.equal(j.state, state, 'harness: the generation ended ' + show({ state: j.state, failure: j.failure }) + ', not ' + state)
      await p.close()
      const prev = s.home.pointerFile + V3.prevSuffix
      // repaired rows: a crash between the aside rename and the link (chat.json moved aside); the others: removed by hand
      // beside an earlier switch's chat.json.prev (a failed flip drops its own aside name, so one is put there if none is left)
      if (repaired || await contentOf(prev) === undefined) await fsp.rename(s.home.pointerFile, prev)
      else await fsp.rm(s.home.pointerFile)
      const aside = await fsp.readFile(prev, 'utf8')
      const next = await reopenHome(s)
      await resumeOnce(next)
      if (repaired) {
        assert.equal(await contentOf(prev), undefined, 'chat.json.prev was kept beside the repaired chat.json')
        assert.equal(await s.home.pointerBytes(), aside, 'chat.json was not repaired from chat.json.prev')
        assert.equal(idOf((await bounded(next.manager.activate())).value), JSON.parse(aside).sessionId, 'the manager is not the repaired pointer\'s session')
        return
      }
      assert.equal(await fsp.readFile(prev, 'utf8'), aside, 'chat.json.prev changed or was deleted')
      assert.equal(await s.home.pointerBytes(), undefined, 'start-up recovery resurrected chat.json.prev (' + aside.trim() + ')')
      await bounded(next.manager.activate())
      const created = (await s.home.pointer())?.sessionId
      assert.ok(created !== undefined && ![sourceOf(s), ...idsOf(j)].includes(created), 'the legacy path did not create a new manager: ' + created)
      await assertStored(next, [sourceOf(s), ...idsOf(j)])
    })
  }
}

// ---------------------------------------------------------------- R4-OLDPTR: an older core rewrote chat.json without history's fields
function registerR4OldPointer(t) {
  t('HT-V3-R4-OLDPTR-ST-01', 'plain {sessionId} after a rotation', "after a done rotation chat.json is rewritten as a plain {sessionId: <current manager>} (an older core drops generation and manifest): the next completed boundary still rotates — a new generation ends done and publishes its pointer (no pointer-moved stop); the earlier generation stays done; every session and backup is kept", async (tc) => {
    const s = t9Scope(tc)
    const first = await seededRun(s)
    const j = await s.home.latest()
    assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }) + ', not done')
    await first.p.close()
    foreignPointer(s.home, { sessionId: j.successor.sessionId })
    const p = await reopenHome(s)
    const live = (await bounded(p.manager.activate())).value
    assert.equal(idOf(live), j.successor.sessionId, 'harness: the manager is not the successor')
    await p.boundary(live)
    await s.home.untilAfter(j.generation, [S.done, S.rolledBack, S.paused], V3.settleMs * 3).catch(() => {})
    const next = await s.home.latest()
    assert.ok(next.generation > j.generation, 'no new generation started')
    assert.equal(next.state, S.done, 'the next rotation is ' + show({ state: next.state, failure: next.failure }) + ', expected done')
    assert.deepEqual(await s.home.pointer(), { sessionId: next.successor.sessionId, generation: next.generation, manifest: REQ.manifestRef(next.generation) }, 'chat.json')
    assert.equal((await s.home.journalOf(j.generation)).state, S.done, 'the earlier generation changed')
    assertReferences([first.p, p], next.successor.sessionId, sourceOf(s))
    await assertStored(p, [sourceOf(s), ...idsOf(j), ...idsOf(next)])
  })
}

// ---------------------------------------------------------------- R4-DEADLOCK: participants' own queues vs the manager's quiesce
/** user/message events of a log whose text holds value. */
const messagesWith = (events, value) => events.filter((e) => e.type === T9.event.user && JSON.stringify(e.data?.content ?? []).includes(value)).length
/** core's reminders store holding one one-shot reminder for sessionId, already due. */
async function dueReminder(home, sessionId) {
  const R = V3.reminder
  const now = Date.now()
  const stamp = new Date(now).toISOString()
  const record = { id: R.id, kind: R.kind, title: R.title, prompt: R.prompt, scheduledAt: new Date(now - R.overdueMs).toISOString() }
  const file = path.join(home.root, ...R.store)
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await fsp.writeFile(file, JSON.stringify({ version: R.version, tasks: [{ sessionId, status: R.status, createdAt: stamp, updatedAt: stamp, record }] }) + '\n')
  return file
}

function registerR4Deadlock(t) {
  t('HT-V3-R4-DEADLOCK-ST-01', 'a reminder due during the flip', "core's reminders as the first participant; a participant's forward rebind fails (successor unwritten); while the flip holds the manager's quiesce a one-shot reminder is due: its delivery holds the reminders' lock and resolves the manager, while the flip rebinds the reminders → no deadlock: the job ends rolled-back with chat.json the source's, and the reminder fires exactly once, on the source", async (tc) => {
    const s = t9Scope(tc)
    const { createReminders } = await importBound(path.join(CORE, 'src', 'manager', 'reminders.js'))
    const box = { rebinds: 0 }
    tc.after(() => box.reminders?.close())
    // the flip's rebind back (the second 'rebind' point): the forward rebind moved the reminder to the successor
    const hook = async (arg, p) => {
      if (arg.point !== V3.point.rebind || arg.phase !== V3.point.before || ++box.rebinds !== 2) return
      box.store = await dueReminder(s.home, (await s.home.latest()).successor.sessionId)
      const entered = Promise.withResolvers()
      box.reminders = createReminders(p.ctx, { resolveAgent: (id, next) => { entered.resolve(); return p.manager.resolveAgent(id, next) } })
      await bounded(entered.promise)
    }
    const { p, outcome } = await seededRun(s, {
      hook,
      setup: (proc) => {
        failForward(proc)
        const stand = proc.participants[0]
        stand.blockers = async (id) => (await box.reminders?.participant.blockers(id)) ?? []
        stand.rebind = async (change) => { stand.changes.push(plain(change)); await box.reminders?.participant.rebind(change) }
      },
    })
    assert.ok(box.reminders, "harness: the flip's rebind was not reached")
    assert.notEqual(outcome, HUNG, 'the job hung: the reminder delivery and the flip wait on each other')
    const source = sourceOf(s)
    const j = await s.home.latest()
    assert.equal(j.state, S.rolledBack, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back')
    assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'chat.json')
    await untilOrFail(async () => messagesWith(await p.events(source), V3.reminder.prompt) > 0, V3.settleMs, 'the reminder on the source').catch(() => {})
    await p.quiet()
    assert.equal(messagesWith(await p.events(source), V3.reminder.prompt), 1, 'the reminder did not fire exactly once on the source')
    assert.equal(messagesWith(await p.events(j.successor.sessionId), V3.reminder.prompt), 0, 'the reminder fired on the rolled-back successor')
    await assertStored(p, [source, ...idsOf(j)])
  })

  t('HT-V3-R4-DEADLOCK-ST-02', 'a card answer as the quiesce starts', "core's question cards as the first participant; the moment the rotation's quiesce stands the manager down (inside its runMaintenance, X1 still naming it) an amenity question is projected and the owner answers it: the card task resolves the manager (waiting on the quiesce) while holding the cards' queue, and the switch re-checks the cards' blockers → no deadlock: the rotation defers (chat.json stays the source's, no participant moved), the answer is accepted and reaches the amenity once, and a later job rotates to done", async (tc) => {
    const s = t9Scope(tc)
    const box = {}
    // armed right before the fence action; fires inside the quiesce's stand-down of the manager
    const hook = async (arg, p) => {
      if (box.armed || arg.point !== V3.point.journal + S.archiveVerified || arg.phase !== V3.point.after) return
      box.armed = true
      const live = p.port.live()
      const runMaintenance = live.runMaintenance.bind(live)
      live.runMaintenance = async (...args) => {
        if (!box.answer) {
          box.amenity = projectQuestions(box.waiting)
          box.answer = box.cards.answer(answerOf())
          await settleFor(V3.queueMs)
        }
        return runMaintenance(...args)
      }
    }
    tc.after(() => box.amenity?.off())
    const { p, outcome } = await seededRun(s, { hook, setup: async (proc) => Object.assign(box, await managerCards(tc, proc)) })
    assert.ok(box.answer, "harness: the quiesce's stand-down was not reached")
    assert.notEqual(outcome, HUNG, "the job hung: the card answer and the switch's blockers re-check wait on each other")
    const source = sourceOf(s)
    assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'the pointer switched while a projected question was being answered')
    assert.deepEqual(p.participants[1].changes, [], 'a participant was rebound')
    const answered = await bounded(box.answer)
    assert.notEqual(answered, HUNG, 'the answer never settled')
    assert.deepEqual(plain(answered.value), V3.ok, 'the answer was refused')
    await untilOrFail(() => box.amenity.answers.length > 0, V3.settleMs, "the amenity's answer").catch(() => {})
    assert.equal(box.amenity.answers.length, 1, 'the amenity did not get the answer exactly once')
    await (p.port.live() ?? await p.manager.activate()).whenIdle()
    await resumeOnce(p)
    await resumeOnce(p)
    const done = await s.home.latest()
    assert.equal(done.state, S.done, 'no later rotation finished: ' + show({ state: done.state, failure: done.failure }))
    assert.equal((await s.home.pointer()).sessionId, done.successor.sessionId, 'chat.json is not the done successor')
  })
}

// ============================================================== HT-V3-NB: no backup copy; the source file's length and digest are journaled
const sha256Of = (bytes) => createHash(V3.noBackup.digest).update(bytes).digest(V3.noBackup.encoding)
/** Every file under folder (recursively) with its path relative to folder; every folder name on the way. */
async function walk(folder) {
  const out = { files: [], names: [] }
  for (const entry of await fsp.readdir(folder, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath ?? entry.path, entry.name)
    out.names.push(path.relative(folder, full))
    if (entry.isFile()) out.files.push(full)
  }
  return out
}
/** The journal states written and the fault points passed during a process's jobs (its faults-port log). */
const statesOf = (p) => [...new Set(p.faultLog.filter((f) => String(f.point).startsWith(V3.point.journal)).map((f) => String(f.point).slice(V3.point.journal.length)))]

function registerNbNoCopy(t) {
  t('HT-V3-NB-NOCOPY-ST-01', 'a full rotation', 'owner decision (no backup): a full rotation to done writes no backup — no folder or file named backup under <home>/fishball/history, no file there with the source log\'s bytes, no backup field in the journal; it never writes the backed-up state nor passes a backup fault point', async (tc) => {
    const s = t9Scope(tc)
    const { p, frozenFile } = await seededRun(s)
    const j = await s.home.latest()
    assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }))
    assert.ok(frozenFile?.length > 0, 'harness: no source file at the fence')
    assert.equal(Object.hasOwn(j, V3.noBackup.field), false, 'the journal has a backup field: ' + show(j.backup))
    const history = path.join(s.home.directory, T9.dirs.history)
    const { files, names } = await walk(history)
    assert.deepEqual(names.filter((name) => name.split(path.sep).includes(V3.noBackup.folder)), [], 'a backup folder or file was written')
    const copies = []
    for (const file of files) if (sha256Of(await fsp.readFile(file)) === sha256Of(frozenFile)) copies.push(path.relative(history, file))
    assert.deepEqual(copies, [], 'a copy of the source log was written under history/')
    assert.equal(statesOf(p).includes(V3.noBackup.withdrawnState), false, 'the journal passed ' + V3.noBackup.withdrawnState + ': ' + statesOf(p).join(' → '))
    assert.equal(p.faultLog.some((f) => f.point === V3.noBackup.withdrawnPoint), false, 'a backup fault point was passed')
    await assertStored(p, [sourceOf(s), ...idsOf(j)])
  })
}

function registerNbRecord(t) {
  t('HT-V3-NB-RECORD-ST-01', 'frozen bytes and sha256', "the fence journals the source session's stored log file as it is at the fence: journal.frozen = {head, bytes, sha256} (round 5: no unread event digest) with bytes its byte length and sha256 its hex digest; after done, with the source untouched, the file still has exactly those bytes and that digest", async (tc) => {
    const s = t9Scope(tc)
    const { p, frozen, frozenFile } = await seededRun(s)
    const j = await s.home.latest()
    assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }))
    assert.ok(frozenFile?.length > 0 && frozen?.length > 0, 'harness: no source snapshot at the fence')
    assert.equal(j.frozen?.head, frozen.length - 1, 'frozen.head is not the fenced head')
    assert.equal(j.frozen?.digest, undefined, 'frozen.digest (nothing reads it) is still written')
    assert.equal(j.frozen?.bytes, frozenFile.length, "frozen.bytes is not the source file's length at the fence")
    assert.equal(j.frozen?.sha256, sha256Of(frozenFile), "frozen.sha256 is not the source file's digest at the fence")
    const now = await bytesOf(p, sourceOf(s))
    assert.equal(now.length, j.frozen.bytes, 'the untouched source file no longer has frozen.bytes bytes')
    assert.equal(sha256Of(now), j.frozen.sha256, 'the untouched source file no longer hashes to frozen.sha256')
  })
}

function registerNbLate(t) {
  /** [row, legacy: the done journal is rewritten as an older core left it (backup {path, bytes, sha256} + its kept file; frozen without bytes/sha256)]. */
  const ROWS = [['a new journal (frozen.bytes)', false], ['a legacy journal with a kept backup file (backup.bytes)', true]]
  for (const [row, legacy] of ROWS) {
    t('HT-V3-NB-LATE-DT-01', row, 'after done, a second writer stores an owner message in the old session; with ' + row + ' I6 compares the source log size with ' + (legacy ? 'backup.bytes' : 'frozen.bytes') + ' → switched back (successor unwritten): rolled-back (history-late-write), chat.json {sessionId: source}, the late message in the source' + (legacy ? '; the kept backup file stays present and byte-identical' : '; the journal carries no backup'), async (tc) => {
      const s = t9Scope(tc)
      const first = await seededRun(s)
      const source = sourceOf(s)
      let j = await s.home.latest()
      assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }))
      let p = first.p
      const kept = {}
      if (legacy) {
        const file = (await p.ctx.sessionPersistence.stat(source)).location.path
        await p.close()
        const copy = path.join(s.home.directory, T9.dirs.history, String(j.generation), V3.noBackup.folder, path.basename(file))
        await fsp.mkdir(path.dirname(copy), { recursive: true })
        kept.bytes = await fsp.readFile(file)
        await fsp.writeFile(copy, kept.bytes)
        kept.path = copy
        const { bytes, sha256, ...frozen } = j.frozen
        j = { ...j, frozen, backup: { path: copy, bytes: kept.bytes.length, sha256: sha256Of(kept.bytes) } }
        await fsp.writeFile(path.join(s.home.directory, journalRef(j.generation)), JSON.stringify(j) + '\n')
        const probe = await s.open({ coordinator: 'none', recover: false })
        await lateWrite(probe, source, LATE.source)
        await probe.close()
        p = await reopenHome(s)
      } else {
        assert.equal(Object.hasOwn(j, V3.noBackup.field), false, 'the new journal carries a backup: ' + show(j.backup))
        assert.equal(typeof j.frozen?.bytes, 'number', 'the new journal carries no frozen.bytes')
        await lateWrite(p, source, LATE.source)
      }
      assert.ok(holdsText((await p.events(source)).slice(j.frozen.head + 1), LATE.source), 'harness: the late message is not stored in the old session')
      await bounded(p.manager.activate())
      await resumeOnce(p)
      const last = await s.home.journalOf(j.generation)
      assert.equal(last.state, S.rolledBack, 'the generation is ' + show({ state: last.state, failure: last.failure }))
      assert.equal(last.failure?.code, V3.code.lateWrite, 'failure code')
      assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'chat.json')
      assert.equal(idOf(p.port.live() ?? (await bounded(p.manager.activate())).value), source, 'the manager is not the source')
      assert.ok(holdsText(await p.events(source), LATE.source), 'the late message is no longer in the old session')
      await assertStored(p, [source, ...idsOf(j)])
      if (legacy) assert.ok((await fsp.readFile(kept.path).catch(() => Buffer.alloc(0))).equals(kept.bytes), 'the kept backup file changed or was deleted')
    })
  }
}

function registerNbTamper(t) {
  t('HT-V3-NB-TAMPER-ST-01', 'a header byte inside the recorded prefix', "after done one byte of the source's stored log file inside its recorded prefix is changed (a header byte: the events and their digest stay the same), then chat.json is moved back to the source: before any participant moves the ownership check compares the file prefix with frozen.bytes/sha256 → halt with history-corrupt: the journal stays done (bytes unchanged), no participant is rebound, chat.json as moved, every session kept", async (tc) => {
    const s = t9Scope(tc)
    const { p } = await seededRun(s)
    const j = await s.home.latest()
    assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }))
    const source = sourceOf(s)
    const file = (await p.ctx.sessionPersistence.stat(source)).location.path
    const bytes = await fsp.readFile(file)
    const at = bytes.indexOf(V3.tamper.marker) + V3.tamper.marker.length
    assert.ok(at > V3.tamper.marker.length - 1 && String.fromCharCode(bytes[at]) === V3.tamper.from, 'harness: no header byte to change')
    const events = await p.events(source)
    bytes[at] = V3.tamper.to.charCodeAt(0)
    await fsp.writeFile(file, bytes)
    assert.deepEqual(await p.events(source), events, 'harness: the change is visible in the events')
    const before = p.participants.map((x) => x.changes.length)
    const journalBytes = await fsp.readFile(path.join(s.home.directory, journalRef(j.generation)), 'utf8')
    const pointer = foreignPointer(s.home, { sessionId: source })
    await resumeOnce(p)
    assert.deepEqual(p.participants.map((x) => x.changes.length), before, 'a participant was asked to rebind after the source changed')
    assert.equal(await fsp.readFile(path.join(s.home.directory, journalRef(j.generation)), 'utf8'), journalBytes, 'the journal was rewritten')
    assert.ok(p.logs.some((l) => l.text.includes(V3.code.corrupt)), 'no history-corrupt halt was logged')
    assert.equal(await s.home.pointerBytes(), pointer, 'chat.json was rewritten')
    await assertStored(p, [source, ...idsOf(j)])
  })
}

// ---------------------------------------------------------------- NB-API: the contract without a backup
const NB_API = Object.freeze({
  /** The 10 states in success order, then the two non-success terminals. */
  states: Object.freeze(['pending', 'planned', 'archived', 'archive-verified', 'fenced', 'successor-staged', 'published', 'done', 'rolled-back', 'paused']),
  stepping: Object.freeze(['pending', 'planned', 'archived', 'archive-verified', 'fenced', 'successor-staged', 'published']),
  fenced: Object.freeze({ action: 'stageSuccessor', next: 'successor-staged' }),
  withdrawnAction: 'backUp',
  livePoints: Object.freeze(['journal:', 'stage:', 'seqmap', 'manifest', 'pointer', 'rebind']),
  recoveryFenced: Object.freeze(['fenced', 'successor-staged']),
  withdrawnDurable: Object.freeze(['copyWithDigest', 'ensureSpace', 'freeBytes']),
  digestText: 'fbtest ht-v3-nb digestOf 多语言 🐟 line',
  journal: Object.freeze({ version: 1, generation: 1, state: 'fenced', sourceSessionId: 'src-1', trigger: Object.freeze({ compactionId: 'cmp-1', endSeq: 100 }), archives: Object.freeze([]), updatedAt: 1765000000000 }),
  frozen: Object.freeze({ head: 120, digest: 'ab'.repeat(32) }),
  sha: 'cd'.repeat(32),
  legacyBackup: Object.freeze({ path: 'history/1/backup/session.v4.jsonl', bytes: 2048, sha256: 'ef'.repeat(32) }),
})

function registerNbApi() {
  const t = (id, row, title, fn) => caseTest(id, row, title, {}, fn)
  const history = async () => (await moduleOf('constants')).HISTORY
  t('HT-V3-NB-API-EP-01', 'states', 'HISTORY.state holds exactly the 10 states (no backed-up)', async () => {
    const values = Object.values((await history()).state)
    assert.deepEqual([...values].sort(), [...NB_API.states].sort())
    assert.equal(values.includes(V3.noBackup.withdrawnState), false)
  })
  t('HT-V3-NB-API-ST-02', 'transitions', 'HISTORY.transitions: one row per stepping state (pending … published), fenced → stageSuccessor → successor-staged, no backUp action, and next from pending walks the 8 success states to done', async () => {
    const { transitions } = await history()
    assert.deepEqual(Object.keys(transitions).sort(), [...NB_API.stepping].sort())
    assert.deepEqual({ action: transitions.fenced?.action, next: transitions.fenced?.next }, NB_API.fenced)
    assert.equal(Object.values(transitions).some((row) => row.action === NB_API.withdrawnAction), false, 'a backUp action remains')
    const visited = [NB_API.states[0]]
    while (transitions[visited.at(-1)] && visited.length <= NB_API.states.length) visited.push(transitions[visited.at(-1)].next)
    assert.deepEqual(visited, NB_API.states.slice(0, NB_API.stepping.length + 1))
  })
  t('HT-V3-NB-API-EP-03', 'fault points, space, recovery', 'HISTORY.rotation.fault names no backup point (journal:, stage:, seqmap, manifest, pointer, rebind remain); HISTORY.rotation has no spaceCopies; HISTORY.recovery.fenced is [fenced, successor-staged]', async () => {
    const h = await history()
    const points = Object.values(h.rotation.fault)
    assert.equal(points.includes(V3.noBackup.withdrawnPoint), false, 'a backup fault point remains')
    for (const point of NB_API.livePoints) assert.ok(points.includes(point), 'fault point ' + point + ' is missing')
    assert.equal(Object.hasOwn(h.rotation, 'spaceCopies'), false, 'spaceCopies remains')
    assert.deepEqual([...h.recovery.fenced], [...NB_API.recoveryFenced])
  })
  t('HT-V3-NB-API-EP-04', 'durable exports', 'createDurableFiles() has no copyWithDigest, ensureSpace or freeBytes; it has digestOf', async () => {
    const files = (await moduleOf('durable')).createDurableFiles()
    for (const name of NB_API.withdrawnDurable) assert.equal(Object.hasOwn(files, name), false, name + ' remains')
    assert.equal(typeof files.digestOf, 'function')
  })
  // digestOf(file, bytes?): the first bytes (BVA 0, 1, length - 1, length; omitted: the whole file)
  const whole = Buffer.from(NB_API.digestText)
  const LENGTHS = [['0 bytes', 0], ['1 byte', 1], ['length - 1', whole.length - 1], ['length', whole.length], ['omitted', undefined]]
  for (const [row, length] of LENGTHS) {
    tempCase('HT-V3-NB-API-BVA-05', row, 'digestOf(file, ' + row + ') answers {bytes, sha256} of the first ' + (length ?? 'all') + ' bytes', async (root) => {
      const file = path.join(root, 'log.jsonl')
      await fsp.writeFile(file, whole)
      const expected = whole.subarray(0, length ?? whole.length)
      const files = (await moduleOf('durable')).createDurableFiles()
      const out = length === undefined ? await files.digestOf(file) : await files.digestOf(file, length)
      assert.deepEqual(plain(out), { bytes: expected.length, sha256: sha256Of(expected) })
    })
  }
  // JournalSchema: frozen with and without bytes and sha256; the legacy backup stays readable
  const base = NB_API.journal
  const withFrozen = (patch, extra = {}) => ({ ...base, frozen: { ...NB_API.frozen, ...patch }, ...extra })
  const ROWS = [
    ['frozen {head, digest} (older journal)', withFrozen({}), true],
    ['frozen with bytes and sha256', withFrozen({ bytes: 2048, sha256: NB_API.sha }), true],
    ['frozen {head, bytes, sha256}, no digest (round 5)', { ...base, frozen: { head: NB_API.frozen.head, bytes: 2048, sha256: NB_API.sha } }, true],
    ['frozen bytes 0', withFrozen({ bytes: 0, sha256: NB_API.sha }), true],
    ['legacy backup beside frozen {head, digest}', withFrozen({}, { backup: NB_API.legacyBackup }), true],
    ['legacy backup beside frozen with bytes and sha256', withFrozen({ bytes: 2048, sha256: NB_API.sha }, { backup: NB_API.legacyBackup }), true],
    ['frozen bytes -1', withFrozen({ bytes: -1, sha256: NB_API.sha }), false],
    ['frozen bytes 1.5', withFrozen({ bytes: 1.5, sha256: NB_API.sha }), false],
    ['frozen bytes as a string', withFrozen({ bytes: '2048', sha256: NB_API.sha }), false],
    ['frozen sha256 empty', withFrozen({ bytes: 2048, sha256: '' }), false],
    ['frozen sha256 a number', withFrozen({ bytes: 2048, sha256: 7 }), false],
  ]
  for (const [row, value, ok] of ROWS) {
    t('HT-V3-NB-API-DT-06', row, 'JournalSchema ' + (ok ? 'accepts' : 'rejects') + ' a journal with ' + row, async () => {
      const { JournalSchema } = await moduleOf('schema')
      if (!ok) return assert.throws(() => JournalSchema(structuredClone(value)))
      const out = plain(JournalSchema(structuredClone(value)))
      assert.deepEqual(out.frozen, plain(value.frozen), 'frozen read back')
      assert.deepEqual(out.backup, plain(value.backup), 'backup read back')
    })
  }
}

// ============================================================== HT-V3-R5: Astra's round-4 review (ddbb7c0e)
// ---------------------------------------------------------------- R5-CAS: every pointer writer is a compare-and-swap
/**
 * fs/promises with hook(op, args) awaited before every call (FileHandle methods as 'handle.<name>' with the opened path
 * first): two journal stores over two such ports act as two writers whose steps a test interleaves.
 */
function gatedFs(hook) {
  const handleOf = (handle, file) => new Proxy(handle, {
    get(target, key) {
      const value = Reflect.get(target, key, target)
      if (typeof value !== 'function') return value
      if (typeof key !== 'string' || key === SPY.createReadStream) return value.bind(target)
      return async (...args) => { await hook(SPY.handle + key, [file, ...args]); return value.apply(target, args) }
    },
  })
  const port = {}
  for (const [name, fn] of Object.entries(fsp)) {
    port[name] = typeof fn !== 'function' ? fn : async (...args) => {
      await hook(name, args)
      const out = await fn(...args)
      return name === SPY.open ? handleOf(out, String(args[0])) : out
    }
  }
  return Object.freeze(port)
}
/** A promise and its resolver: a step of one writer another waits for (never longer than V3.r5.stepMs). */
function step() {
  const done = Promise.withResolvers()
  return { fire: () => done.resolve(), reached: () => Promise.race([done.promise, settleFor(V3.r5.stepMs)]) }
}

function registerR5Cas(t) {
  const { old: OLD, next: NEXT, theirs: THEIRS } = POINTERS
  const R = V3.r5
  tempCase('HT-V3-R5-CAS-ST-01', 'first record racing a swap', "a first manager's record (one process) and a rotation's swap old → next (another) interleaved step by step (the record fills its temp after the swap filled its own, the swap's aside rename waits for that, the record's commit waits for the swap): the swap never reports success while chat.json holds the record's value, and the record never replaces the valid pointer that existed", async (root) => {
    const file = path.join(root, T9.dirs.pointer)
    await fsp.writeFile(file, line(OLD))
    const [swapFilled, recordFilled, swapEnded] = [step(), step(), step()]
    const recordPort = gatedFs(async (op, args) => {
      if (op === SPY.open && isTempOf(file, String(args[0])) && /w/.test(String(args[1]))) await swapFilled.reached()
      if ([SPY.rename, V3.link].includes(op) && String(args[1]) === file) await swapEnded.reached()
    })
    const swapPort = gatedFs(async (op, args) => {
      if (op === SPY.close && isTempOf(file, String(args[0]))) swapFilled.fire()
      if (op === SPY.rename && String(args[0]) === file) await recordFilled.reached()
    })
    // the record's port also reports when its temp is filled (closed)
    const recordGated = Object.freeze(Object.fromEntries(Object.entries(recordPort).map(([name, fn]) => [name, typeof fn !== 'function' ? fn : async (...args) => {
      const out = await fn(...args)
      return name === SPY.open && isTempOf(file, String(args[0])) ? new Proxy(out, { get: (target, key) => (key === 'close' ? async () => { await target.close(); recordFilled.fire() } : Reflect.get(target, key, target)) }) : out
    }])))
    const store = async (port) => (await moduleOf('journal')).createJournalStore({ directory: root, pointerFile: file, files: (await moduleOf('durable')).createDurableFiles(port, { root }) })
    const [recorder, switcher] = await Promise.all([store(recordGated), store(swapPort)])
    const swap = switcher.writePointer(NEXT, OLD).finally(() => swapEnded.fire())
    const record = recorder.recordPointer(THEIRS)
    const [swapped] = await Promise.allSettled([swap, record])
    const now = await parsed(file)
    assert.notDeepEqual(now, plain(THEIRS), "the record replaced the pointer that existed (chat.json holds the record's value; the swap " + swapped.status + ')')
    if (swapped.status === 'fulfilled') assert.deepEqual(now, plain(NEXT), 'the swap reported success while chat.json holds ' + show(now))
  })

  /** [row, when the competitor installs its pointer: at the failed folder fsync / at the restore's own write onto chat.json]. */
  const RESTORES = [['before the restore', 'sync'], ['during the restore', 'restore']]
  for (const [row, when] of RESTORES) {
    tempCase('HT-V3-R5-CAS-DT-02', row, 'durable.swap old → next: the folder fsync after the link fails (EIO) and another writer installs its pointer ' + row + ': the restore never overwrites it (chat.json keeps theirs) and the swap rejects with HistoryError history-pointer-unknown (the coordinator stops)', async (root) => {
      const inj = { linked: false, failed: false, installed: false }
      const install = (target) => { inj.installed = true; installTheirs(target) }
      const w = await swapWorld(root, (op, target, args, world) => {
        if (!inj.failed && isOnto(op, args, world.file) && isTempOf(world.file, String(args[0]))) inj.linked = true
        if (inj.linked && !inj.failed && op === SPY.sync && target === world.root) {
          inj.failed = true
          if (when === 'sync') install(world.file)
          return fsError(V3.eio)
        }
        if (inj.failed && !inj.installed && when === 'restore' && isOnto(op, args, world.file)) install(world.file)
        return undefined
      })
      await fsp.writeFile(w.file, line(OLD))
      const outcome = w.durable.swap(w.file, NEXT, OLD)
      await outcome.catch(() => {})
      assert.ok(inj.installed, 'harness: the competitor was not installed')
      assert.deepEqual(await parsed(w.file), plain(THEIRS), "the restore overwrote the other writer's pointer")
      await rejectsHistory(outcome, V3.code.pointerUnknown)
    })
  }

  /** [row, chat.json before (undefined: none; a string: raw bytes), foreign (the raw text readRecord ignored), the record replaces it]. */
  const RECORDS = [
    ['no file', undefined, undefined, true],
    ['a valid pointer', line(THEIRS), undefined, false],
    ['a valid pointer, foreign given', line(THEIRS), line(THEIRS), false],
    ['not JSON, exactly the ignored bytes', R.notJson, R.notJson, true],
    ['names no session, exactly the ignored bytes', R.noSession, R.noSession, true],
    ['not JSON, changed since it was ignored', R.notJson + R.changed, R.notJson, false],
    ['not JSON, no foreign text given', R.notJson, undefined, false],
    // round 5: readRecord's bytes swapped for a damaged history pointer, given as foreign (the record must classify them)
    ['a damaged history pointer (generation -1), exactly the given bytes', R.damaged, R.damaged, false],
  ]
  for (const [row, before, foreign, replaces] of RECORDS) {
    tempCase('HT-V3-R5-CAS-DT-03', row, "journal.recordPointer (the first record, create-if-absent) with " + row + ': ' + (replaces ? 'chat.json becomes the record' : 'chat.json keeps its bytes'), async (root) => {
      const file = path.join(root, T9.dirs.pointer)
      if (before !== undefined) await fsp.writeFile(file, before)
      const store = (await moduleOf('journal')).createJournalStore({ directory: root, pointerFile: file })
      const outcome = await (foreign === undefined ? store.recordPointer(OLD) : store.recordPointer(OLD, foreign)).then(() => undefined, (error) => error)
      if (replaces) {
        assert.equal(outcome, undefined, 'the record was refused: ' + outcome?.message)
        return assert.deepEqual(await parsed(file), plain(OLD))
      }
      assert.equal(await contentOf(file), before, 'the record replaced ' + row)
    })
  }
}

// ---------------------------------------------------------------- R5-FENCE: a deferred switch leaves the fenced span and the job
function registerR5Fence(t) {
  t('HT-V3-R5-FENCE-ST-01', 'a blocker appears after successor-staged', "a participant's blocker appears right after the successor-staged journal write (once), so the switch's blockers re-check under the fence defers: the job ends there (no second switch attempt outside the fence, the manager live again on the source); an owner message the source accepts before the next attempt ends in the pointed-to session (the next successor once a generation is done)", async (tc) => {
    const s = t9Scope(tc)
    const gate = { armed: false, used: false, written: false }
    const writeMessage = async (p, live) => { gate.written = true; await p.turn(live, V3.r5.message); await p.ctx.sessions.flush(live.session) }
    const hook = async (arg, p) => {
      if (arg.point === V3.point.journal + S.staged && arg.phase === V3.point.after) gate.armed = true
      // a switch attempted while the manager is live again (outside the fence): the owner writes to the source first
      if (arg.point === V3.point.pointer && arg.phase === V3.point.before && gate.used && !gate.written && p.port.live()) await writeMessage(p, p.port.live())
    }
    const setup = (p) => { p.participants[1].blockers = async () => (gate.armed && !gate.used ? ((gate.used = true), [V3.r5.blocker]) : []) }
    const { p, outcome } = await seededRun(s, { hook, setup })
    assert.ok(gate.used, "harness: the switch's blockers re-check was not reached")
    assert.notEqual(outcome, HUNG, 'the job hung after the deferral')
    const source = sourceOf(s)
    if (!gate.written) {
      assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'the pointer switched while a blocker deferred the switch')
      const live = p.port.live() ?? (await bounded(p.manager.activate())).value
      assert.equal(idOf(live), source, 'harness: the source is not the manager after the deferral')
      await writeMessage(p, live)
    }
    await resumeOnce(p)
    await resumeOnce(p)
    const last = await s.home.latest()
    const pointer = await s.home.pointer()
    if (last.state === S.done) assert.equal(pointer.sessionId, last.successor.sessionId, 'harness: chat.json is not the done successor')
    else assert.equal(pointer.sessionId, source, 'the pointer left the source without a done generation')
    assert.ok(holdsText(await p.events(pointer.sessionId), V3.r5.message), 'the owner message is not in the pointed-to session (journal ' + show({ generation: last.generation, state: last.state }) + ')')
  })
}

// ---------------------------------------------------------------- R5-STATE: a successor whose operational state differs is not published
function registerR5State(t) {
  /** [row, splitTurn hooks over a dsh-goal script (before: turn 2, compacted; edge: a whole turn before the cut; tail: carried), published, registry]. */
  const ROWS = [
    ['a goal created before the cut, its rounds in the tail (control)', (g) => ({ before: (b) => g.create(b), tail: (b) => { g.round(b) } }), true],
    ['plan mode entered in the tail (control)', () => ({ tail: (b) => b.push(V3.r5.planMode, { active: true }) }), true],
    ['an admitted goal round compacted away (roundsStarted 1 in the source)', (g) => ({ before: (b) => g.create(b), edge: (b) => { g.round(b) } }), false],
    ['plan mode active, entered before the cut', () => ({ before: (b) => b.push(V3.r5.planMode, { active: true }) }), false],
    // round 5: the native state (dsh-plan-mode's `entered` drives its exit tool), not the client view; no registry proves nothing
    ['plan mode entered and left before the cut', () => ({ before: (b) => { b.push(V3.r5.planMode, { active: true }); b.push(V3.r5.planMode, { active: false }) } }), false],
    ['no session projection registry (equivalence unprovable)', () => ({}), false, false],
  ]
  for (const [row, hooks, published, registry = true] of ROWS) {
    t('HT-V3-R5-STATE-DT-01', row, 'the B6 rig with DSH\'s projection registry (dsh-goal and dsh-plan-mode units) rotates a source log with ' + row + ': ' + (published ? 'the successor folds to the same goal / plan state, done' : "the successor's goal / plan state would differ from the source's → not published: rolled-back history-verify-failed, chat.json still the source's"), async (tc) => {
      const g = new GoalScript((await importRuntime('dsh-goal')).GOAL_CHANGE_VERSION)
      const { events } = splitTurn(hooks(g))
      // the Rig's default registers dsh-goal's and dsh-plan-mode's units (b6-fixtures operationalRegistry)
      const rig = await Rig.create({ events, header: { ...LOG().header, id: FIX.session }, ...(registry ? {} : { operational: null }) })
      tc.after(() => rig.dispose())
      const proc = await rig.start()
      tc.after(() => proc.rotation.close())
      await rig.until([S.done, S.rolledBack, S.paused])
      const j = await rig.latest()
      if (published) return assert.equal(j.state, S.done, 'the control did not rotate: ' + show({ state: j.state, failure: j.failure }))
      assert.equal(j.state, S.rolledBack, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected rolled-back')
      assert.equal(j.failure?.code, V3.r5.verifyFailed, 'failure code')
      assert.deepEqual(await rig.pointer(), { sessionId: FIX.session }, 'chat.json left the source')
    }, CASE)
  }
}

// ---------------------------------------------------------------- R5-PARTIAL: a partial forward rebind finishes forward
function registerR5Partial(t) {
  t('HT-V3-R5-PARTIAL-ST-01', 'the 2nd of 3 participants fails once, the successor written', "three participants; after publication the successor accepts an owner message, then the second participant's forward rebind fails once: the generation does not pause with the references split [successor, source, source]; it stays published (chat.json the successor's) and the next job completes the forward rebind: done, all three on the successor", async (tc) => {
    const s = t9Scope(tc)
    const box = {}
    const hook = async (arg, p) => {
      if (box.written || arg.point !== V3.point.rebind || arg.phase !== V3.point.before) return
      box.written = true
      await p.turn(p.port.live(), V3.r5.successorWrite)
    }
    const { p } = await seededRun(s, { hook, setup: (proc) => failForward(proc), options: { participants: V3.r5.participants } })
    assert.ok(box.written && p.failedOnce, 'harness: the successor write or the failed rebind did not happen')
    const j = await s.home.latest()
    const successor = j.successor.sessionId
    const references = () => p.participants.map((x, i) => acceptedOf([p], i).at(-1)?.to ?? sourceOf(s))
    assert.notEqual(j.state, S.paused, 'paused with the references ' + show(references()))
    assert.equal(j.state, S.published, 'the generation is ' + show({ state: j.state, failure: j.failure }) + ', expected published')
    assert.deepEqual(await s.home.pointer(), { sessionId: successor, generation: j.generation, manifest: REQ.manifestRef(j.generation) }, 'chat.json')
    await resumeOnce(p)
    const last = await s.home.journalOf(j.generation)
    assert.equal(last.state, S.done, 'the next job did not finish forward: ' + show({ state: last.state, failure: last.failure }))
    assert.deepEqual(references(), p.participants.map(() => successor), 'not every participant names the successor')
    assert.ok(holdsText(await p.events(successor), V3.r5.successorWrite), "the successor lost the owner's message")
  })
}

// ---------------------------------------------------------------- R5-RESTART: a cut inside a switch, an earlier build's journal

function registerR5Restart(t) {
  t('HT-V3-R5-RESTART-ST-01', 'a cut between the aside rename and the link', "a crash right before the forward switch, its aside rename done (chat.json moved to chat.json.prev), then a restart: the repaired chat.json is not a hard link of chat.json.prev (no alias), and the next two rotations still switch (no EEXIST, no no-op rename): each ends done with chat.json its successor's pointer", async (tc) => {
    const s = t9Scope(tc)
    const first = await seededRun(s, { hook: async (arg) => { if (arg.point === V3.point.pointer && arg.phase === V3.point.before) throw new Error(V3.crash) } })
    const cut = await s.home.latest()
    assert.equal(cut.state, S.staged, 'harness: the cut generation is ' + cut.state)
    await first.p.close()
    const prev = s.home.pointerFile + V3.prevSuffix
    await fsp.rename(s.home.pointerFile, prev)
    const p = await reopenHome(s)
    assert.deepEqual(await s.home.pointer(), { sessionId: sourceOf(s) }, 'chat.json was not repaired')
    assert.equal(sameFile(s.home.pointerFile, prev), false, 'the repaired chat.json is a hard link of chat.json.prev')
    let live = (await bounded(p.manager.activate())).value
    for (let round = 0; round < V3.r5.rotations; round++) {
      const before = (await s.home.latest()).generation
      if (round > 0) await p.boundary(live)
      await resumeOnce(p)
      await s.home.untilAfter(round > 0 ? before : cut.generation, [S.done, S.rolledBack, S.paused], V3.settleMs * 3).catch(() => {})
      const j = await s.home.latest()
      assert.equal(j.state, S.done, 'rotation ' + (round + 1) + ' after the repair did not switch: ' + show({ generation: j.generation, state: j.state, failure: j.failure }))
      assert.deepEqual(await s.home.pointer(), { sessionId: j.successor.sessionId, generation: j.generation, manifest: REQ.manifestRef(j.generation) }, 'chat.json after rotation ' + (round + 1))
      live = p.port.live() ?? (await bounded(p.manager.activate())).value
    }
  })

  /** [row, the earlier build's journal: running (backed-up, pointer on the source) or terminal (rolled-back at backed-up)]. */
  const LEGACY = [['running backed-up, the pointer on the source', S.rolledBack], ['a terminal journal failed at backed-up', undefined]]
  for (const [row, settlesTo] of LEGACY) {
    t('HT-V3-R5-RESTART-DT-02', row, "an earlier build's journal (" + row + ', with its backup folder) does not make start-up refuse the manager: ' + (settlesTo ? 'rolled-back without failure' : 'left as it is') + ', the backup folder byte-identical, the manager activates', async (tc) => {
      const s = t9Scope(tc)
      const first = await seededRun(s, { hook: crashAfter(V3.point.journal + S.fenced) })
      const fenced = await s.home.latest()
      assert.equal(fenced.state, S.fenced, 'harness: the cut generation is ' + fenced.state)
      const log = (await first.p.ctx.sessionPersistence.stat(sourceOf(s))).location.path
      await first.p.close()
      const bytes = await fsp.readFile(log)
      const copy = path.join(s.home.directory, T9.dirs.history, String(fenced.generation), V3.noBackup.folder, path.basename(log))
      await fsp.mkdir(path.dirname(copy), { recursive: true })
      await fsp.writeFile(copy, bytes)
      const frozen = { head: fenced.frozen.head, digest: NB_API.frozen.digest }
      const legacy = { ...fenced, frozen, backup: { path: copy, bytes: bytes.length, sha256: sha256Of(bytes) },
        ...(settlesTo ? { state: V3.r5.legacyState } : { state: S.rolledBack, failure: { code: V3.code.stepFailed, at: V3.r5.legacyState } }) }
      const file = path.join(s.home.directory, journalRef(fenced.generation))
      await fsp.writeFile(file, JSON.stringify(legacy) + '\n')
      const written = await fsp.readFile(file, 'utf8')
      const p = await reopenHome(s)
      assert.equal(p.logText(REQ.startRefusal).length, 0, 'start-up refused the manager: ' + p.logText(REQ.startRefusal).map((l) => l.text).join('; '))
      const activated = await bounded(p.manager.activate())
      assert.equal(activated.error, undefined, 'the manager was not activated: ' + activated.error?.message)
      const j = await s.home.journalOf(fenced.generation)
      if (settlesTo) {
        assert.equal(j.state, settlesTo, 'the running legacy journal settled to ' + j.state)
        assert.equal(j.failure, undefined, 'a crash rollback recorded a failure')
      } else assert.equal(await fsp.readFile(file, 'utf8'), written, 'the terminal legacy journal was rewritten')
      assert.ok((await fsp.readFile(copy)).equals(bytes), 'the backup file changed or was deleted')
    })
  }
}

// ---------------------------------------------------------------- R5-LATE-IO: a failed size check is not "no growth"
function registerR5LateIo(t) {
  /** [row, DSH's stat of the source as history queries it: an I/O error (EIO) or gone (removed by hand)]. */
  const ROWS = [['EIO on the size check', V3.eio], ['ENOENT: the source removed by hand (control)', undefined]]
  for (const [row, errno] of ROWS) {
    t('HT-V3-R5-LATE-IO-DT-01', row, 'after done the old session accepts a late owner message and the successor reaches a new completed boundary; the late-write size check of the source log gets ' + row + ': ' + (errno ? 'not taken for "no growth": the check defers (logged), the done generation stays and no new rotation starts; once the stat works again the late write is found (the successor written: paused, history-late-write)' : 'nothing to check: the next rotation runs to done'), async (tc) => {
      const s = t9Scope(tc)
      const { p } = await seededRun(s)
      const j = await s.home.latest()
      assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }))
      const source = sourceOf(s)
      const log = (await p.ctx.sessionPersistence.stat(source)).location.path
      await lateWrite(p, source, LATE.source)
      // the whole host query fails: DSH's stat of the source (round 5: it was outside the retry)
      const broken = { now: Boolean(errno) }
      const stat = p.store.stat.bind(p.store)
      p.store.stat = async (id, ...rest) => { if (broken.now && id === source) throw errnoError(errno); return stat(id, ...rest) }
      if (!errno) await fsp.rm(path.dirname(log), { recursive: true, force: true })
      const generations = await s.home.generations()
      await p.boundary(p.port.live() ?? (await bounded(p.manager.activate())).value)
      await resumeOnce(p)
      if (!errno) {
        const next = await s.home.untilAfter(j.generation, [S.done, S.rolledBack, S.paused], V3.settleMs * 3).catch(() => s.home.latest())
        assert.equal((await s.home.journalOf(j.generation)).state, S.done, 'the done generation changed')
        return assert.equal(next.state, S.done, 'the next rotation did not run to done: ' + show({ generation: next.generation, state: next.state, failure: next.failure }))
      }
      assert.equal((await s.home.journalOf(j.generation)).state, S.done, 'the done generation changed while its check could not run')
      assert.deepEqual(await s.home.generations(), generations, 'a new rotation started while the late-write check could not run (' + show(p.logs.filter((l) => /history trim/.test(l.text)).map((l) => l.text)) + ')')
      assert.ok(p.logs.some((l) => l.text.includes(V3.r5.deferred)), 'the deferred check was not logged')
      broken.now = false
      await resumeOnce(p)
      const last = await s.home.journalOf(j.generation)
      assert.equal(last.state, S.paused, 'the late write was not found once the stat worked: ' + show({ state: last.state, failure: last.failure }))
      assert.equal(last.failure?.code, V3.code.lateWrite, 'failure code')
    })
  }
}

// ============================================================== HT-V3-R6: Astra's round-5 review (524e6cb8)
// ---------------------------------------------------------------- R6-WINDOW: a crash inside a switch's take-back
/**
 * durable.swap old → next whose folder fsync after the link fails (EIO); diesAfter(op, args, world) names the op right
 * after which the process dies (every later op fails). Answers the world after the swap settled, with a restarted port.
 */
async function crashedSwap(root, diesAfter, onSync = () => {}) {
  const { old: OLD, next: NEXT } = POINTERS
  const inj = { linked: false, failed: false, dying: false, crashed: false }
  const w = await swapWorld(root, (op, target, args, world) => {
    inj.crashed ||= inj.dying
    if (inj.crashed) return fsError(V3.crash)
    if (!inj.failed && isOnto(op, args, world.file) && isTempOf(world.file, String(args[0]))) inj.linked = true
    if (inj.linked && !inj.failed && op === SPY.sync && target === world.root) {
      inj.failed = true
      onSync(world)
      return fsError(V3.eio)
    }
    inj.dying = inj.failed && diesAfter(op, args, world)
    return undefined
  })
  await fsp.writeFile(w.file, line(OLD))
  await w.durable.swap(w.file, NEXT, OLD).catch(() => {})
  assert.ok(inj.crashed, 'harness: the crash point was not reached')
  w.restarted = (await moduleOf('durable')).createDurableFiles(undefined, { root })
  return w
}

function registerR6Window() {
  const { old: OLD, next: NEXT, theirs: THEIRS } = POINTERS
  tempCase('HT-V3-R6-WINDOW-DT-01', 'theirs installed, crash after the take-back moved it', "durable.swap old → next: another writer installs theirs, the folder fsync fails (EIO) and the process dies right after the take-back moved chat.json off its name: a restart's repair puts theirs back as chat.json (never old from chat.json.prev alone), under no other name", async (root) => {
    const w = await crashedSwap(root, (op, args, world) => op === SPY.rename && String(args[0]) === world.file, (world) => installTheirs(world.file))
    await w.restarted.repair(w.file)
    assert.deepEqual(await parsed(w.file), plain(THEIRS), 'chat.json after the repair')
    const names = fs.readdirSync(root).filter((name) => path.join(root, name) !== w.file && fs.readFileSync(path.join(root, name), 'utf8') === line(THEIRS))
    assert.deepEqual(names, [], 'theirs is also kept under ' + names)
  })
  tempCase('HT-V3-R6-WINDOW-DT-02', 'crash after the put-back link', "durable.swap old → next: the folder fsync fails (EIO), the take-back links chat.json.prev back and the process dies before dropping that name (two names, one file): after a restart's repair no alias is left and the next two switches (old → next, next → theirs) succeed", async (root) => {
    const w = await crashedSwap(root, (op, args, world) => op === V3.link && String(args[0]) === world.prev)
    await w.restarted.repair(w.file)
    assert.equal(sameFile(w.file, w.prev), false, 'chat.json is still a hard link of chat.json.prev')
    await w.restarted.swap(w.file, NEXT, OLD)
    await w.restarted.swap(w.file, THEIRS, NEXT)
    assert.deepEqual(await parsed(w.file), plain(THEIRS), 'chat.json after the two switches')
  })
}

// ---------------------------------------------------------------- R6-WAIT: a deferred switch back keeps the job waiting
function registerR6Wait(t) {
  t('HT-V3-R6-WAIT-ST-01', 'late write, the switch back deferred', "B6 rig: after done the old source accepts a late owner message while the manager is busy (the flip's quiesce defers): the job waits — the done generation stays the latest and no new generation is even considered (enabled() not asked), so the late write stays watched; once idle the next job switches back: rolled-back (history-late-write)", async (tc) => {
    const rig = await Rig.create()
    tc.after(() => rig.dispose())
    const proc = await rig.start()
    tc.after(() => proc.rotation.close())
    await rig.until([S.done, S.rolledBack, S.paused])
    const j = await rig.latest()
    assert.equal(j.state, S.done, 'harness: the rotation ended ' + show({ state: j.state, failure: j.failure }))
    await rig.store.append(rig.source, [LOG().events.find((e) => e.type === T9.event.user)])
    proc.manager.refuse = V3.r6.busy
    const asked = proc.enabledCalls.length
    await proc.rotation.resume()
    const waiting = await rig.latest()
    assert.deepEqual([waiting.generation, waiting.state], [j.generation, S.done], 'the latest generation after the deferred switch back')
    assert.equal(proc.enabledCalls.length, asked, 'a new generation was considered while the late write waits')
    proc.manager.refuse = undefined
    await proc.rotation.resume()
    const last = await rig.latest()
    assert.deepEqual([last.generation, last.state, last.failure?.code], [j.generation, S.rolledBack, V3.code.lateWrite], 'once idle')
  })
}
