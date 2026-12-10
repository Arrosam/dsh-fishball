/**
 * HT-V2: reproductions of the re-review of 8ca8ea3e (review-2 items 1, 2, 3, 5, 7, 9, 11), adapted to ARCHITECTURE.md
 * §2.10 v3 (nothing is ever deleted; add and switch; the settle table; the flip back). The v2 delete guards (HT-V2-DEL)
 * are gone with deletion. Every case asserts an end state: the latest journal's state (and failure code where §2.10
 * names it), the durable pointer object, which sessions are stored and what they hold, the backup, the participants'
 * references, and that every owner message ever durably accepted is still in some stored session.
 *
 * Rigs: t9-fixtures.mjs (a real in-process DSH: leases, native writes, readCold, core's session port) for
 * HT-V2-PUB/DEL/AGREE/OWN/REPLAY; b6-fixtures.mjs (fakes) for HT-V2-DIR, where the test must own every fs call of
 * the fence and of the journal store. Fault model: the coordinator's test-only faults port (§2.7: a throw is a
 * crash; a restart is a fresh process over the same home), and spy fs ports (b4-durable.mjs spyFs) injected into
 * createDurableFiles for the coordinator's durable files and journal store.
 *
 * Interfaces assumed: createFence({ …, durable }) (I7). A pointer write is observed on whichever route it takes (the
 * session port's publish, the coordinator's journal store, its durable files), so the cases do not depend on where
 * the switch (durable swap, I2) is called from.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { untilOrFail } from 'fishball-test-helpers/wait'
import { INPROC } from '../manager/inproc.mjs'
import { moduleOf } from './b2-fixtures.mjs'
import { Rig, REQ as B6REQ, historyError, hostError, modules as b6Modules, plain } from './b6-fixtures.mjs'
import { SPY, fsError, spyFs } from './b4-durable.mjs'
import { REQ, T9, cutRun, idOf, t9Modules, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
/** The replay matrix: every cut runs in its own home; cuts run side by side to keep the module under ~3 minutes. */
const MATRIX = Object.freeze({ timeout: 600000, concurrency: 8 })

/** §2.10 restated (never read from the implementation). */
const V2 = Object.freeze({
  state: Object.freeze({ done: 'done', rolledBack: 'rolled-back', paused: 'paused', published: 'published', staged: 'successor-staged', archived: 'archived' }),
  /** §2.10 settle: a crash cut before the switch in one of these states is rolled back (without failure) by recover(). */
  crashRollBack: Object.freeze(['fenced', 'backed-up', 'successor-staged']),
  /** §2.10 settle "published | source": the flip's switch happened (its failure) or the pointer was moved back. */
  flipCodes: Object.freeze([REQ.code.stepFailed, REQ.code.pointerMoved]),
  /** §2.10 fault points. */
  point: Object.freeze({ pointer: 'pointer', backup: 'backup', journal: 'journal:', before: 'before', after: 'after', published: 'journal:published', archived: 'journal:archived' }),
  /** The flip's own switch is the second pointer write of a run that published once. */
  flipSwitch: 2,
  role: Object.freeze({ source: '<source>', successor: '<successor>', archive: '<archive>' }),
  idPoint: /^(stage):(.+)$/,
  /** The coordinator's newId in these cases tags the successor, so a fault point's id names its role. */
  successorTag: 'v2succ-',
  /** §2.1 layout: history/<g>/journal.json. */
  journalFile: 'journal.json',
  competitor: REQ.successorPrefix + 'ht-v2-competitor',
  unrelated: REQ.successorPrefix + 'ht-v2-unrelated',
  missingArchive: 'session-fishball-history-ht-v2-missing',
  otherDigest: 'f'.repeat(64),
  /** "an unrelated stored session (12+ events)" */
  unrelatedEvents: 12,
  text: Object.freeze({
    native: 'fbtest ht-v2-own native follow-up to a staged archive',
    unrelated: 'fbtest ht-v2-agree unrelated second turn',
    messageIdPrefix: 'fbtest-ht-v2-u',
  }),
  eio: 'EIO',
  crash: 'injected crash (HT-V2 faults port)',
  /** Harness: resume() rounds until the latest journal stops changing. */
  idleRounds: 5,
  /** Harness: a job, resume() or close() that has not settled after this long is hung (a hung job is a failure, never a wait). */
  hungMs: 20000,
})
const SETTLED_STATES = Object.freeze([V2.state.rolledBack, V2.state.done, V2.state.paused])
const HUNG = Symbol('hung')
/** promise's outcome ({value} or {error}), or HUNG when it has not settled within V2.hungMs (the timer keeps the loop alive). */
async function bounded(promise) {
  let timer
  const hung = new Promise((resolve) => { timer = setTimeout(() => resolve(HUNG), V2.hungMs) })
  try { return await Promise.race([promise.then((value) => ({ value }), (error) => ({ error })), hung]) } finally { clearTimeout(timer) }
}
/** A process whose job hung: its close() (which waits for the job) is bounded too, so the teardown finishes. */
function boundClose(p) {
  const close = p.close.bind(p)
  p.close = () => bounded(close())
}

const scope = t9Scope
const show = (value) => JSON.stringify(value)
const digestOf = async (events) => (await moduleOf('session-store')).eventsDigest(events)
const taggedId = (prefix) => (typeof prefix === 'string' ? prefix : REQ.successorPrefix + V2.successorTag) + randomUUID()
const roleOf = (id, source) => (id === source ? V2.role.source : id.includes(V2.successorTag) ? V2.role.successor : V2.role.archive)
/** A fault point with its session id replaced by the session's role (ids differ per home). */
const normalize = (home, point) => String(point).replace(V2.idPoint, (_, kind, id) => kind + ':' + roleOf(id, home.seeded?.header.id))
const sourceOf = (s) => s.home.seeded.header.id
const locationOf = async (p, id) => (await p.ctx.sessionPersistence.stat(id)).location.path
const isPointerTemp = (home, file) => path.dirname(file) === home.directory && file !== home.pointerFile && path.basename(file).startsWith(T9.dirs.pointer)
/** The session ids a journal names (archives and successor). */
const idsOf = (j) => [...(j?.archives ?? []).map((a) => a.sessionId), ...(j?.successor ? [j.successor.sessionId] : [])]

/** Owner message texts of a log (user/message whose source kind is the owner's). */
const ownerTexts = (events) => events.filter((e) => e.type === T9.event.user && e.data?.source?.kind === T9.userSource.kind)
  .flatMap((e) => (e.data.content ?? []).filter((b) => b.type === T9.textBlock && b.text.trim()).map((b) => b.text))
/** Every owner text is stored in some session the persistence lists (cold reads). */
async function assertOwnerTextsStored(p, texts) {
  const stored = []
  for (const id of await p.listed()) stored.push(JSON.stringify(await p.events(id).catch(() => [])))
  const missing = texts.filter((text) => !stored.some((log) => log.includes(JSON.stringify(text).slice(1, -1))))
  assert.deepEqual(missing, [], 'owner messages stored in no session')
}
/** Whether a log after head holds only session/end-seed (no accepted write). */
const noWriteAfter = (events, head) => events.slice(head + 1).every((e) => e.type === REQ.notAWrite)

async function assertStored(p, ids, what = 'session') {
  for (const id of ids) assert.ok(await p.exists(id), what + ' ' + id + ' was deleted')
}

/**
 * The participants' current reference: the last rebind each one accepted (a change whose rebind threw is not
 * accepted), across every process of the home; none → the seeded source.
 */
function assertReferences(procs, expected, source) {
  for (let i = 0; i < T9.participants.length; i++) {
    const accepted = procs.flatMap((p) => p.participants[i].changes).filter((c) => !c.failed)
    assert.equal(accepted.at(-1)?.to ?? source, expected, T9.participants[i] + ' names another session than the manager')
  }
}
/** The second participant's forward rebind fails once (a non-crash failure after publication): the flip back runs. */
function failForward(p) {
  const participant = p.participants[1]
  participant.fail = (change) => {
    if (change.from !== p.home.seeded.header.id || p.failedOnce) return undefined
    p.failedOnce = true
    participant.changes.at(-1).failed = true
    return hostError()
  }
}

/** resume() until the latest journal stops changing (the app's app-ready resume and later notices). */
async function runIdle(s, p) {
  await p.manager.activate().catch(() => {})
  let last
  for (let i = 0; i < V2.idleRounds; i++) {
    if (await bounded(p.coordinator.resume()) === HUNG) return boundClose(p)
    await p.quiet()
    const j = await s.home.latest()
    const key = show([j?.generation, j?.state])
    if (key === last) return
    last = key
  }
}
/** A restart: a fresh process (recover() inside session.start), not yet activated. */
const reopenHome = (s, options = {}) => s.open({ coordinator: 'rotation', newId: taggedId, ...options })

/**
 * A seeded rotation process (the coordinator's newId tags the successor). Options: reverse (failForward),
 * cut {point, phase, occurrence} (normalized; a crash there), hook(point, phase, arg, p) (awaited at every fault
 * point), setup(p) (before ready()), extra open options. Answers {p, frozen (the source's events under the fence, at backup/before),
 * bytes (the source's file at the crash), journal, pointer, outcome}.
 */
async function rotationRun(s, { reverse = false, cut, hook, setup, options = {} } = {}) {
  const at = { frozen: undefined, bytes: undefined, listed: undefined }
  const crash = new Error(V2.crash)
  let seen = 0
  let p
  const faults = async (arg) => {
    const point = normalize(s.home, arg.point)
    if (point === V2.point.backup && arg.phase === V2.point.before && !at.frozen) at.frozen = await p.events(sourceOf(s))
    await hook?.(point, arg.phase, arg, p)
    if (!cut || point !== cut.point || arg.phase !== cut.phase || ++seen !== cut.occurrence) return
    at.bytes = await fsp.readFile(await locationOf(p, sourceOf(s)))
    at.listed = await p.listed()
    throw crash
  }
  p = await s.open({ coordinator: 'rotation', seed: true, newId: taggedId, faults, ...options })
  if (reverse) failForward(p)
  await setup?.(p)
  const settled = await bounded(p.ready())
  if (settled === HUNG) boundClose(p)
  const outcome = settled === HUNG ? HUNG : settled.error
  await p.quiet()
  if (cut) {
    assert.equal(outcome, crash, 'harness: the job did not crash at ' + show(cut) + ' (' + (outcome === HUNG ? 'hung' : outcome?.message ?? 'no crash') + ')')
    await p.close()
  }
  return { p, ...at, outcome, journal: await s.home.latest(), pointer: await s.home.pointer() }
}

/** Every backup a generation journaled is still there (§2.10 "What is kept"). */
async function assertBackupsKept(s) {
  for (const g of await s.home.generations()) if ((await s.home.journalOf(g))?.backup) assert.ok(await s.home.backupExists(g), 'generation ' + g + "'s backup was deleted")
}

/**
 * §2.10 forward end state: the latest generation done on its successor; the source and every earlier generation's
 * objects kept (a crash rollback's without failure); nothing stored outside the generations.
 */
async function expectDone(s, p, { procs, texts, generation, trigger, listed = [] }) {
  const files = await s.home.files()
  const source = sourceOf(s)
  const last = await s.home.latest()
  assert.equal(last?.state, V2.state.done, 'the latest generation is not done: ' + show(last && { generation: last.generation, state: last.state, failure: last.failure }))
  if (generation !== undefined) assert.equal(last.generation, generation, 'the generation that was cut did not finish (another one did)')
  if (trigger) assert.deepEqual(last.trigger, trigger, 'another boundary was rotated')
  assert.deepEqual(await s.home.pointer(), { sessionId: last.successor.sessionId, generation: last.generation, manifest: files.manifestRef(last.generation) }, 'the durable pointer')
  await assertStored(p, [source, ...listed], 'kept')
  await assertBackupsKept(s)
  for (const g of await s.home.generations()) {
    if (g === last.generation) continue
    const j = await s.home.journalOf(g)
    assert.equal(j?.state, V2.state.rolledBack, 'an earlier generation ' + g + ' is ' + j?.state)
    assert.equal(j.failure, undefined, 'a crash rollback recorded a failure in generation ' + g)
  }
  const successor = await p.events(last.successor.sessionId)
  assert.equal(await digestOf(successor.slice(0, last.successor.stagedHead + 1)), last.successor.digest, 'the successor does not hold its frozen content')
  assert.ok(noWriteAfter(successor, last.successor.stagedHead), 'the successor holds an unexpected write')
  for (const a of last.archives) assert.equal(await digestOf(await p.events(a.sessionId)), a.digest, 'archive ' + a.sessionId + ' does not hold its content')
  assert.deepEqual((await p.listed()).sort(), await s.home.keptSessions((id) => p.exists(id)), 'a session stored outside every generation')
  assertReferences(procs, last.successor.sessionId, source)
  await assertOwnerTextsStored(p, texts)
  assert.equal(idOf(p.port.live() ?? await p.manager.activate()), last.successor.sessionId, 'the activatable manager')
}

/** §2.10 flip end state: rolled-back on the source, the generation's objects kept unreferenced, not retried. */
async function expectFlipped(s, p, { procs, texts, generation, frozen, pointer }) {
  const source = sourceOf(s)
  const last = await s.home.latest()
  assert.equal(last.generation, generation, 'resume() retried a boundary whose generation failed (generation ' + last.generation + ')')
  assert.equal(last.state, V2.state.rolledBack, 'the flip did not end rolled-back: ' + show({ state: last.state, failure: last.failure }))
  assert.ok(V2.flipCodes.includes(last.failure?.code), 'failure code ' + last.failure?.code + ' is not one of ' + V2.flipCodes.join(', '))
  assert.deepEqual(await s.home.pointer(), pointer, 'the durable pointer is not the previous one')
  assert.ok(frozen?.length > 0, 'harness: no frozen source snapshot')
  assert.deepEqual((await p.events(source)).slice(0, frozen.length), frozen, 'the source does not hold its frozen prefix')
  await assertStored(p, [source, ...idsOf(last)], 'the flipped generation\'s')
  await assertBackupsKept(s)
  assertReferences(procs, source, source)
  await assertOwnerTextsStored(p, texts)
  assert.equal(idOf(p.port.live() ?? await p.manager.activate()), source, 'the activatable manager')
}

/** §2.10 forward, cut before the switch in fenced…successor-staged: recover() rolls back without failure, nothing deleted. */
async function expectCrashRollBack(s, p, crashed) {
  const j = await s.home.journalOf(crashed.journal.generation)
  assert.equal(j.state, V2.state.rolledBack, 'recover() did not roll the cut generation back (' + j.state + ')')
  assert.equal(j.failure, undefined, 'a crash rollback recorded a failure')
  assert.deepEqual(await s.home.pointer(), { sessionId: sourceOf(s) }, 'the durable pointer is not the previous one')
  assert.ok((await fsp.readFile(await locationOf(p, sourceOf(s)))).equals(crashed.bytes), 'the source is not byte-identical')
  await assertStored(p, crashed.listed, 'kept')
  await assertBackupsKept(s)
}

/** A fault log as cuts: normalized point, phase, its occurrence among equal (point, phase) entries, its index. */
function cutsOf(log, home) {
  const seen = new Map()
  return log.map(({ point, phase }, index) => {
    const name = normalize(home, point)
    const key = name + ' ' + phase
    seen.set(key, (seen.get(key) ?? 0) + 1)
    return { index, point: name, phase, occurrence: seen.get(key) }
  })
}
const cutName = (direction, cut) => 'HT-V2-REPLAY ' + direction + ' cut ' + String(cut.index).padStart(2, '0') + ' ' + cut.phase + ' ' + cut.point + ' #' + cut.occurrence

/** The fs ports of every coordinator route a write can take (journal store, durable files), sharing one hook. */
function spiedRoutes(s, M, fail) {
  return {
    durablePort: { fail },
    filesWrap: () => M.journal.createJournalStore({ directory: s.home.directory, pointerFile: s.home.pointerFile, files: M.durable.createDurableFiles(spyFs({ fail }).port) }),
  }
}
/** The sessionId a pointer temp file holds (the write being made). */
function tempSessionId(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).sessionId } catch { return undefined }
}
/** Snapshots of sessions' events (undefined: not stored). */
async function snapshot(p, ids) { return Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await p.events(id).catch(() => undefined)]))) }
/** Every snapshotted session is still stored, holds its snapshot as a prefix and accepted no write after it. */
async function assertKept(p, before) {
  for (const [id, events] of Object.entries(before)) {
    assert.ok(events, 'harness: ' + id + ' was not stored at the snapshot')
    assert.ok(await p.exists(id), id + ' was deleted')
    const now = await p.events(id)
    assert.deepEqual(now.slice(0, events.length), events, id + ' changed')
    assert.ok(noWriteAfter(now, events.length - 1), id + ' accepted a write')
  }
}
/**
 * A native owner follow-up to id (a stale client: DSH resumes the session and stores the owner's message; an
 * archived session's gate blocks only the model step), flushed; answers whether it is durably stored.
 */
async function nativeFollowup(p, id, text) {
  const handle = await p.resumeElsewhere(id).catch(() => undefined)
  if (!handle) return false
  const llm = await importDsh(INPROC.llm)
  handle.agent.followup(llm.freezeMessage({ id: V2.text.messageIdPrefix + randomUUID(), role: T9.role, content: [{ type: T9.textBlock, text }], source: T9.userSource }))
  const stored = async () => JSON.stringify(await p.events(id)).includes(text)
  await untilOrFail(stored, T9.wait.turnMs, 'the follow-up stored').catch(() => {})
  await handle.agent.whenIdle()
  await p.ctx.sessions.flush(handle.agent.session)
  await handle.dispose()
  return stored()
}
/** A stored session other than the manager with two owner turns (12+ events). */
async function unrelatedSession(p, id) {
  const handle = await p.openSession(id)
  await p.turn(handle.agent, V2.text.unrelated)
  await p.ctx.sessions.flush(handle.agent.session)
  await handle.dispose()
}
/** Sessions' events read by a probe process (no coordinator, no recovery) between two processes. */
async function probeRead(s, ids) {
  const probe = await s.open({ coordinator: 'none', recover: false })
  const out = await snapshot(probe, ids)
  await probe.close()
  return out
}
/** Ops that create a file (their target): the first one in a folder must follow the folder's durable creation. */
const FIRST_FILE_OPS = Object.freeze([SPY.open, SPY.rename, 'writeFile', 'copyFile'])
const MKDIR = 'mkdir'
/** folder was created (a mkdir naming it or a descendant) and its parent opened and fsynced, all before index before. */
function assertMadeDurable(log, folder, before) {
  const made = log.findIndex((e, i) => i < before && e.op === MKDIR && (e.file === folder || e.file.startsWith(folder + path.sep)))
  assert.ok(made >= 0, 'the folder ' + folder + ' was not created through the durable port before its first file')
  const parent = path.dirname(folder)
  const opened = log.findIndex((e, i) => i > made && i < before && e.op === SPY.open && e.file === parent)
  const synced = opened < 0 ? -1 : log.findIndex((e, i) => i > opened && i < before && e.op === SPY.sync && e.file === parent)
  assert.ok(opened > made && synced > opened, 'the parent ' + parent + ' is not fsynced after ' + folder + ' is created and before its first file')
}

export function registerT10GuardCases() {
  const t = (id, row, title, fn, options = CASE) => caseTest(id, row, title, options, fn)

  // ============================================================== HT-V2-PUB: I3 compare-and-swap publication, I4 reconcile
  /** [row, reverse, isTarget(written sessionId, source)]: a competing chat.json lands after that switch's temp is fsynced. */
  const COMPETING = [
    ['forward switch', false, (written, source) => written !== undefined && written !== source],
    ['flip switch (back to the source after publication)', true, (written, source) => written === source],
  ]
  for (const [row, reverse, isTarget] of COMPETING) {
    t('HT-V2-PUB', row, 'a competing chat.json written after the ' + row + "'s temp fsync and before its switch is not overwritten; nothing is deleted, the generation stops (history-pointer-unknown), a restart changes nothing", async (tc) => {
      const s = scope(tc)
      const M = await t9Modules()
      const competitor = { sessionId: V2.competitor }
      const inj = { done: false }
      const inject = () => { inj.done = true; fs.writeFileSync(s.home.pointerFile, JSON.stringify(competitor) + '\n') }
      // the coordinator's routes: the temp is written, fsynced and closed; the aside rename has not been called
      const fail = (op, file) => { if (!inj.done && op === SPY.close && isPointerTemp(s.home, file) && isTarget(tempSessionId(file), sourceOf(s))) inject() }
      // the session port's route: its publish has not written its temp yet (strictly before its rename)
      const portWrap = (port) => Object.freeze({ ...port, publish: async (next, ...rest) => { if (!inj.done && isTarget(next.sessionId, sourceOf(s))) inject(); return port.publish(next, ...rest) } })
      const { p } = await rotationRun(s, { reverse, setup: (proc) => proc.createSession(V2.competitor), options: { ...spiedRoutes(s, M, fail), portWrap } })
      assert.ok(inj.done, 'harness: the ' + row + ' was not reached')
      const j = await s.home.latest()
      assert.deepEqual(await s.home.pointer(), competitor, 'the competing pointer was overwritten')
      // §2.10 settle "running | neither": stop; the journal is not settled over a pointer the generation does not own.
      assert.ok(!SETTLED_STATES.includes(j.state), 'the generation ended ' + j.state + ' over a pointer it does not own')
      assert.equal(j.state, reverse ? V2.state.published : V2.state.staged, 'the switch did not stop where it was')
      await assertStored(p, [sourceOf(s), ...idsOf(j), V2.competitor])
      assert.ok(await s.home.backupExists(j.generation), 'the backup was deleted')
      await assertOwnerTextsStored(p, ownerTexts(s.home.seeded.events))
      const journalBytes = await fsp.readFile(await s.home.journalPath(j.generation), 'utf8')
      await p.close()
      const next = await reopenHome(s)
      await runIdle(s, next)
      assert.deepEqual(await s.home.pointer(), competitor, 'the restart moved the competing pointer')
      assert.equal(await fsp.readFile(await s.home.journalPath(j.generation), 'utf8'), journalBytes, 'the restart advanced the stopped generation')
      await assertStored(next, [sourceOf(s), ...idsOf(j), V2.competitor], 'after the restart')
      assert.ok(await s.home.backupExists(j.generation), 'the restart deleted the backup')
    })
  }

  t('HT-V2-PUB', 'publish errors after the forward switch', 'publish reports an error after a successful forward switch: the durable pointer decides (published); the generation then finishes done on the successor, or flips back to the source (settle table) and a restart resumes the source; nothing deleted, the recorded manager agrees with the disk', async (tc) => {
    const s = scope(tc)
    const M = await t9Modules()
    const inj = { done: false }
    // the session port's route: its switch succeeded, then it reported an error before it adopted the pointer
    const portWrap = (port) => Object.freeze({ ...port, publish: async (next, ...rest) => {
      if (inj.done || next.sessionId === sourceOf(s)) return port.publish(next, ...rest)
      inj.done = true
      await port.files.writePointer(next, ...rest)
      throw await historyError(REQ.code.publishFailed)
    } })
    const { p, journal, frozen } = await rotationRun(s, { options: { ...spiedRoutes(s, M, () => undefined), portWrap } })
    assert.ok(inj.done, 'harness: no publish error was injected')
    if (await bounded(p.coordinator.resume()) === HUNG) boundClose(p)
    await p.quiet()
    // The disk decides (I7, settle "successor-staged | successor"): the generation is journaled published. The port never
    // adopted the switch, so finishing may fail; §2.10 then flips back (the successor is unwritten). Either end state is
    // the table's, and in both nothing is deleted and the recorded pointer agrees with the disk.
    assert.ok(p.faultLog.some((f) => f.point === V2.point.published && f.phase === V2.point.after), 'the generation was not journaled published')
    const texts = ownerTexts(s.home.seeded.events)
    if ((await s.home.latest()).state === V2.state.done) {
      await expectDone(s, p, { procs: [p], texts, generation: journal.generation })
      return assert.deepEqual(plain(p.port.recorded()), await s.home.pointer(), 'the recorded pointer disagrees with the disk')
    }
    // Flipped back: the port saw the disk name a session it never adopted and stays closed until a restart (fail
    // closed); the restarted process resumes the source.
    await p.close()
    const next = await reopenHome(s)
    await runIdle(s, next)
    await expectFlipped(s, next, { procs: [p, next], texts, generation: journal.generation, frozen, pointer: { sessionId: sourceOf(s) } })
    assert.deepEqual(plain(next.port.recorded()), await s.home.pointer(), 'the recorded pointer disagrees with the disk')
  })

  t('HT-V2-PUB', "the 'published' journal renamed, then errored", "the 'published' journal write renames, then reports EIO: a stop (I7), never a roll back of the publication; a restart decides from disk and the generation ends done on the successor", async (tc) => {
    const s = scope(tc)
    const M = await t9Modules()
    const inj = { done: false }
    const fail = (op, file, args) => {
      if (inj.done || op !== SPY.rename || path.basename(String(args[1])) !== V2.journalFile) return undefined
      let next
      try { next = JSON.parse(fs.readFileSync(String(args[0]), 'utf8')) } catch { return undefined }
      if (next.state !== V2.state.published) return undefined
      inj.done = true
      fs.renameSync(String(args[0]), String(args[1]))
      return fsError(V2.eio)
    }
    const first = await rotationRun(s, { options: spiedRoutes(s, M, fail) })
    assert.ok(inj.done, 'harness: the published journal write was not reached')
    const j = await s.home.latest()
    assert.notEqual(j.state, V2.state.rolledBack, 'the process rolled a successful publication back')
    assert.equal((await s.home.pointer()).sessionId, j.successor.sessionId, 'the disk pointer left the successor')
    await first.p.close()
    const p = await reopenHome(s)
    await runIdle(s, p)
    await expectDone(s, p, { procs: [first.p, p], texts: ownerTexts(s.home.seeded.events), generation: j.generation })
  })

  // ============================================================== HT-V2-AGREE: I4 journal and manifest must agree
  t('HT-V2-AGREE', 'manifest lists an archive the journal omits', 'a published journal whose manifest lists one more (missing) archive than the journal: after a restart nothing is deleted or changed and the generation does not reach done', async (tc) => {
    const s = scope(tc)
    const { source, journal } = await cutRun(s, V2.point.published, V2.point.after)
    const files = await s.home.files()
    const manifest = plain(await files.readManifest(journal.generation))
    manifest.archives.push({ sessionId: V2.missingArchive, digest: V2.otherDigest, messages: 1 })
    await fsp.writeFile(files.paths(journal.generation).manifest, JSON.stringify(manifest) + '\n')
    const before = await probeRead(s, [source, ...journal.archives.map((a) => a.sessionId)])
    const pointer = await s.home.pointer()
    const p = await reopenHome(s)
    await runIdle(s, p)
    assert.notEqual((await s.home.latest()).state, V2.state.done, 'finished over a disagreeing manifest')
    assert.deepEqual(await s.home.pointer(), pointer, 'the pointer changed')
    await assertKept(p, before)
    await assertStored(p, [journal.successor.sessionId])
    assert.ok(await s.home.backupExists(journal.generation), 'the backup was deleted')
  })
  t('HT-V2-AGREE', 'journal sourceSessionId names an unrelated session', 'a published journal whose only change is sourceSessionId = an unrelated stored session (12+ events): after a restart that session is unchanged, the real source is kept, the generation does not reach done', async (tc) => {
    const s = scope(tc)
    const { source, journal } = await cutRun(s, V2.point.published, V2.point.after, { setup: (p) => unrelatedSession(p, V2.unrelated) })
    const before = await probeRead(s, [V2.unrelated, source])
    assert.ok(before[V2.unrelated]?.length >= V2.unrelatedEvents, 'harness: the unrelated session has ' + before[V2.unrelated]?.length + ' events')
    await fsp.writeFile(await s.home.journalPath(journal.generation), JSON.stringify({ ...journal, sourceSessionId: V2.unrelated }) + '\n')
    const p = await reopenHome(s)
    await runIdle(s, p)
    assert.deepEqual(await p.events(V2.unrelated).catch(() => undefined), before[V2.unrelated], 'the unrelated session changed or was deleted')
    await assertKept(p, { [source]: before[source] })
    assert.notEqual((await s.home.latest()).state, V2.state.done, 'finished over a journal naming another source')
    assert.ok(await s.home.backupExists(journal.generation), 'the backup was deleted')
  })

  // ============================================================== HT-V2-OWN: I1 an archive that does not hold its content is kept
  t('HT-V2-OWN', 'native follow-up flushed to a staged archive', 'a native owner follow-up is flushed to a staged archive before its verification: the generation rolls back (history-verify-failed), the archive is kept with the message, the pointer stays on the source', async (tc) => {
    const s = scope(tc)
    const inj = { archive: undefined, accepted: false }
    const hook = async (point, phase, arg, p) => {
      if (inj.archive || point !== 'stage:' + V2.role.archive || phase !== V2.point.after) return
      inj.archive = String(arg.point).slice(String(arg.point).indexOf(':') + 1)
      inj.accepted = await nativeFollowup(p, inj.archive, V2.text.native)
    }
    const { p } = await rotationRun(s, { hook })
    assert.ok(inj.accepted, 'harness: the follow-up was not accepted by the staged archive')
    const j = await s.home.latest()
    assert.equal(j.state, V2.state.rolledBack, 'state ' + show({ state: j.state, failure: j.failure }))
    assert.equal(j.failure?.code, REQ.code.verifyFailed)
    assert.ok(await p.exists(inj.archive), 'the archive holding a native owner message was deleted')
    assert.ok(JSON.stringify(await p.events(inj.archive)).includes(V2.text.native), 'the archive lost the follow-up')
    await assertOwnerTextsStored(p, [...ownerTexts(s.home.seeded.events), V2.text.native])
    assert.deepEqual(await s.home.pointer(), { sessionId: sourceOf(s) }, 'the pointer left the source')
    await assertStored(p, [sourceOf(s)])
  })
  /** [row, change of the journal's archive entry]: staged:true, its digest missing or another one. */
  const UNPROVEN = [
    ['digest missing, staged:true', ({ digest, ...rest }) => rest],
    ['digest mismatched, staged:true', (a) => ({ ...a, digest: V2.otherDigest })],
  ]
  for (const [row, change] of UNPROVEN) {
    t('HT-V2-OWN', row, 'an archived journal whose archive entry has its ' + row + ', and an owner message flushed to that archive: a restart removes nothing (archive with the message, source unchanged) and the generation does not reach done', async (tc) => {
      const s = scope(tc)
      const { source, journal } = await cutRun(s, V2.point.archived, V2.point.after)
      const archive = journal.archives[0]
      assert.ok(archive?.staged && !archive.verified && archive.digest, 'harness: the archive is not staged-unverified with a digest: ' + show(archive))
      const file = await s.home.journalPath(journal.generation)
      const edited = JSON.stringify({ ...journal, archives: [change(archive), ...journal.archives.slice(1)] }) + '\n'
      await fsp.writeFile(file, edited)
      // an owner message reaches the archive between the processes: removing it on the journal's word would lose it
      const probe = await s.open({ coordinator: 'none', recover: false })
      assert.ok(await nativeFollowup(probe, archive.sessionId, V2.text.native), 'harness: the follow-up was not stored in the archive')
      await probe.close()
      const before = await probeRead(s, [archive.sessionId, source])
      const p = await reopenHome(s)
      const refusal = await p.coordinator.recover().then(() => undefined, (e) => e)
      await runIdle(s, p)
      await assertKept(p, before)
      assert.deepEqual(await s.home.pointer(), { sessionId: source }, 'the pointer changed')
      const j = await s.home.journalOf(journal.generation).catch(() => undefined)
      // §2.10 leaves open how such a journal ends (a failed re-stage, a refusal as corrupt); it never ends done.
      assert.notEqual(j?.state, V2.state.done, 'finished over an unproven archive')
      if (refusal?.code === REQ.code.corrupt) assert.equal(await fsp.readFile(file, 'utf8'), edited, 'a refused journal was rewritten')
    })
  }

  // ============================================================== HT-V2-REPLAY: I5 one direction per cut, exact end states
  t('HT-V2-REPLAY', 'forward', 'a crash after and before every durable write of a clean forward run, then a restart (recover, resume until idle): before the switch, recover() rolls fenced…successor-staged back without failure and a new generation rotates the same boundary to done; after it, the same generation is done; nothing deleted (§2.10)', async (tc) => {
    const s = scope(tc)
    const clean = await rotationRun(s)
    const cuts = cutsOf(clean.p.faultLog, s.home)
    const rec = { texts: ownerTexts(s.home.seeded.events), trigger: clean.journal.trigger, rename: cuts.findIndex((c) => c.point === V2.point.pointer && c.phase === V2.point.after) }
    assert.ok(rec.rename > 0, 'harness: the clean run wrote no pointer')
    await expectDone(s, clean.p, { procs: [clean.p], texts: rec.texts, generation: clean.journal.generation })
    await clean.p.close()
    await Promise.all(cuts.map((cut) => tc.test(cutName('forward', cut), { timeout: CASE.timeout }, async (st) => {
      const home = scope(st)
      const crashed = await rotationRun(home, { cut })
      const p = await reopenHome(home)
      const rollsBack = cut.index < rec.rename && V2.crashRollBack.includes(crashed.journal?.state)
      if (rollsBack) await expectCrashRollBack(home, p, crashed)
      await runIdle(home, p)
      if (rollsBack) assert.ok((await home.home.latest()).generation > crashed.journal.generation, 'the boundary was not rotated again in a new generation')
      await expectDone(home, p, { procs: [crashed.p, p], texts: rec.texts, trigger: rec.trigger, generation: rollsBack ? undefined : crashed.journal?.generation, listed: crashed.listed })
    })))
  }, MATRIX)

  t('HT-V2-REPLAY', 'flip', "a post-publication failure (a participant's rebind), then a crash after and before every durable write of the flip back, then a restart (recover, resume until idle): before the flip's switch the generation finishes forward to done; from the switch on it ends rolled-back on the source, every object kept, the boundary not retried (§2.10 \"The flip\")", async (tc) => {
    const s = scope(tc)
    const forward = await rotationRun(s)
    const forwardCuts = cutsOf(forward.p.faultLog, s.home)
    await forward.p.close()
    const r = scope(tc)
    const run = await rotationRun(r, { reverse: true })
    const cuts = cutsOf(run.p.faultLog, r.home)
    const diverge = cuts.findIndex((c, i) => forwardCuts[i]?.point !== c.point || forwardCuts[i]?.phase !== c.phase)
    const switched = cuts.findIndex((c) => c.point === V2.point.pointer && c.phase === V2.point.after && c.occurrence === V2.flipSwitch)
    assert.ok(diverge > 0 && switched >= diverge, 'harness: no flip after the failure (' + diverge + ', ' + switched + ')')
    const rec = { texts: ownerTexts(r.home.seeded.events), pointer: { sessionId: sourceOf(r) } }
    // the uncut run flipped back in process; neither resume() nor a notice retries the boundary
    if (await bounded(run.p.coordinator.resume()) === HUNG) boundClose(run.p)
    run.p.coordinator.notice({ sessionId: sourceOf(r), ...run.journal.trigger })
    await run.p.quiet()
    await expectFlipped(r, run.p, { ...rec, procs: [run.p], frozen: run.frozen, generation: run.journal.generation })
    await run.p.close()
    await Promise.all(cuts.slice(diverge).map((cut) => tc.test(cutName('flip', cut), { timeout: CASE.timeout }, async (st) => {
      const home = scope(st)
      const crashed = await rotationRun(home, { reverse: true, cut })
      const p = await reopenHome(home)
      await runIdle(home, p)
      const procs = [crashed.p, p]
      if (cut.index < switched) return expectDone(home, p, { procs, texts: rec.texts, generation: crashed.journal.generation, listed: crashed.listed })
      await expectFlipped(home, p, { ...rec, procs, frozen: crashed.frozen, generation: crashed.journal.generation })
    })))
  }, MATRIX)

  // ============================================================== HT-V2-DIR: I7 durable directories in the production path
  t('HT-V2-DIR', 'the process-lock folder', 'the fence on a home without fishball/history creates that folder through the durable port and fsyncs its parent before the lock file is created in it (I7)', async (tc) => {
    const rig = await Rig.create()
    tc.after(() => rig.dispose())
    const M = await b6Modules()
    const spy = spyFs()
    const durable = M.durable.createDurableFiles(spy.port, { root: rig.directory })
    const files = M.journal.createJournalStore({ directory: rig.directory, pointerFile: rig.pointerFile, files: durable })
    const registry = M.rebind.createRebindRegistry()
    for (const participant of rig.participants) registry.register(participant)
    const lockFile = path.join(rig.directory, B6REQ.lock.folder, B6REQ.lock.file)
    const taken = []
    // a stand-in for withFileLock(file, op): it creates <file>.lock, the first file in the folder
    const lock = async (file, op) => {
      taken.push(spy.log.length)
      await fsp.writeFile(file + B6REQ.lock.suffix, String(process.pid))
      try { return await op() } finally { await fsp.rm(file + B6REQ.lock.suffix, { force: true }) }
    }
    assert.equal(await rig.exists(path.dirname(lockFile)), false, 'harness: the history folder exists')
    const fence = M.fence.createFence({ lockFile, store: rig.store, registry, lock, durable, files })
    await fence.hold(rig.source, 0, async () => {})
    assert.equal(taken.length, 1, 'harness: the lock was not taken once')
    assertMadeDurable(spy.log, path.dirname(lockFile), taken[0])
  })
  t('HT-V2-DIR', 'the generation and backup folders', 'a full rotation over spied durable files: history/<g> and history/<g>/backup are each created and their parent fsynced before the first file in them (I7)', async (tc) => {
    const rig = await Rig.create()
    tc.after(() => rig.dispose())
    const M = await b6Modules()
    const spy = spyFs()
    const durable = M.durable.createDurableFiles(spy.port, { root: rig.directory })
    rig.files = async () => M.journal.createJournalStore({ directory: rig.directory, pointerFile: rig.pointerFile, now: () => rig.now(), files: durable })
    const proc = await rig.boot({ durable: () => durable })
    tc.after(() => proc.rotation.close())
    await proc.rotation.recover()
    await proc.manager.load()
    await proc.rotation.resume().catch(() => {})
    await rig.until(SETTLED_STATES)
    const j = await rig.latest()
    assert.equal(j.state, V2.state.done, 'harness: the rotation did not finish')
    const paths = (await rig.files()).paths(j.generation)
    for (const folder of [paths.folder, paths.backup]) {
      const first = spy.log.findIndex((e) => FIRST_FILE_OPS.includes(e.op) && path.dirname(e.file) === folder)
      assert.ok(first >= 0, 'harness: no file was created in ' + folder)
      assertMadeDurable(spy.log, folder, first)
    }
  })
}
