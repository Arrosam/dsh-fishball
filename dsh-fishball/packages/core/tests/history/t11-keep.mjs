/**
 * HT-V3: the history-trim integration regressions (ARCHITECTURE.md §2: the states and settle tables, invariants I1–I8,
 * the round-6 narrowing R1–R7). Each case states its exact end state: journal state and failure code, the durable
 * chat.json, which sessions are stored (nothing is ever deleted), the participants' references and the owner messages.
 * Groups: PUB (I2 the pointer swap), MOVED (R3), OWN and PARITY (I3; the verifyOwners table is HT-VER-DT-05), AGREE (I4), DUR (I7, R5), OCC (I8), PAGE (R1),
 * LATE (R2), DEADLOCK (a card answer during the quiesce), NB-API (digestOf, the frozen record), CAS (the first record),
 * FENCE (a deferral inside the fenced span), STATE (R7: plan mode, the plan step's check).
 *
 * Rigs: t9-fixtures.mjs (a real in-process DSH with core's manager session and history's real modules) for every
 * scenario with sessions; b4-durable.mjs's spy fs port for the file protocol; b6-fixtures.mjs's rig for STATE's tables.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { settleFor, untilOrFail } from 'fishball-test-helpers/wait'
import { INPROC } from '../manager/inproc.mjs'
import { FIX, Log, text } from './b1-log.mjs'
import { moduleOf, show } from './b2-fixtures.mjs'
import { SPY, contentOf, fsError, logText, rejectsHistory, spyFs, tempCase } from './b4-durable.mjs'
import { LOG, hostError, lineOf, plain, rigOf } from './b6-fixtures.mjs'
import { projectQuestions } from './b5-questions.mjs'
import { answerOf, managerCards } from './t10-card.mjs'
import { GoalScript } from './q11-successor-state.mjs'
import { splitTurn } from './b3-fixtures.mjs'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { HUNG, REQ, T9, bounded, idOf, t9Scope, withTail } from './t9-fixtures.mjs'
import { importDsh } from 'fishball-test-helpers/dsh'

const CASE = Object.freeze({ timeout: 240000 })

/** §2 restated (never read from the implementation). */
const V3 = Object.freeze({
  state: Object.freeze({
    archiveVerified: 'archive-verified', fenced: 'fenced', staged: 'successor-staged', published: 'published',
    done: 'done', rolledBack: 'rolled-back',
  }),
  code: Object.freeze({
    ...REQ.code, ownerGap: 'history-owner-gap', reopenFailed: 'history-reopen-failed',
  }),
  reason: Object.freeze({ pointerMoved: 'pointer-moved' }),
  point: Object.freeze({ journal: 'journal:', pointer: 'pointer', rebind: 'rebind', before: 'before', after: 'after' }),
  /** I2: history's own temp beside chat.json during a swap; the ops that remove it. */
  tempSuffix: '.tmp',
  removals: Object.freeze(['rm', 'unlink']),
  /** A test-side writer's own temp name beside chat.json (never history's). */
  foreignSuffix: '.fbtest-foreign',
  link: 'link',
  unrelated: REQ.successorPrefix + 'ht-v3-unrelated',
  /** The coordinator's newId in these cases tags the successor. */
  successorTag: 'v3succ-',
  services: Object.freeze({ workspaces: 'workspaceRegistry' }),
  crash: 'injected crash (HT-V3 faults port)',
  eio: 'EIO',
  generationFolder: Object.freeze(['history', '7']),
  /** Injected fs errors. */
  errno: Object.freeze({ eio: 'EIO', eperm: 'EPERM' }),
  ok: Object.freeze({ ok: true }),
  /** Harness: a microtask-free pause so a queued card task reaches its activation wait. */
  queueMs: 100,
  /** The source log file's length and digest journaled in frozen. */
  sha: Object.freeze({ digest: 'sha256', encoding: 'hex' }),
  r5: Object.freeze({ verifyFailed: 'history-verify-failed', blocker: 'rebind-card-open', message: 'fbtest ht-v3-r5 an owner message after the deferred switch', stepMs: 400, notJson: '{"sessionId": ' }),
  unrelatedTurn: 'fbtest ht-v3-agree unrelated second turn',
  /** "an unrelated stored session (12+ events)" */
  unrelatedEvents: 12,
  /** A synthetic compaction whose checkpoint shadows one owner message and whose end carries data.error. */
  failedCompaction: Object.freeze({
    idPrefix: 'fbtest-ht-v3-own-', summary: 'fbtest ht-v3-own synthetic checkpoint', error: 'fbtest ht-v3-own: the compaction failed',
    event: Object.freeze({ start: 'compaction/start', summary: 'compaction/summary', end: 'compaction/end' }),
    checkpoint: 'compact-checkpoint', replace: 'replace', tokens: 1,
  }),
  /** Harness: resume() rounds until the latest journal stops changing. */
  idleRounds: 5,
  /** Harness: how long history may take to settle after an activation notified it. */
  settleMs: 20000,
})
const S = V3.state
/** R7: plan mode and goal rounds across a rotation, the plan step's own check. */
const R7 = Object.freeze({
  planMode: 'plan/mode', goalChange: 'goal/change', create: 'create', turnStart: 'turn/start', turnEnd: 'turn/end', planned: 'planned', stage: 'stage',
  goal: Object.freeze({ id: 'goal-ht-v3-r7', revision: 1, objective: 'fbtest ht-v3-r7 ship the report', phase: 'active', maxGoalRounds: 5 }),
  goalSource: 'goal', round: 'fbtest ht-v3-r7 the first goal round', compactions: 2,
})

// ---------------------------------------------------------------- harness: bounded waits
/** A process whose job hung: its close() (which waits for the job) is bounded too, so the teardown finishes. */
function boundClose(p) {
  const close = p.close.bind(p)
  p.close = () => bounded(close())
}
/** The live manager, activated (bounded) when there is none. */
const liveManager = async (p) => p.port.live() ?? (await bounded(p.manager.activate())).value
async function resumeOnce(p) {
  const settled = await bounded(p.coordinator.resume())
  if (settled === HUNG) boundClose(p)
  await p.quiet()
  return settled
}

// ---------------------------------------------------------------- harness: the T9 rig
const sourceOf = (s) => s.home.seeded.header.id
const taggedId = (prefix) => (typeof prefix === 'string' ? prefix : REQ.successorPrefix + V3.successorTag) + randomUUID()
/** The session ids a journal names (archives and successor). */
const idsOf = (j) => [...(j?.archives ?? []).map((a) => a.sessionId), ...(j?.successor ? [j.successor.sessionId] : [])]
const reopenHome = (s, options = {}) => s.open({ coordinator: 'rotation', newId: taggedId, ...options })

/** A seeded rotation run to its end: hook(arg, p) at every faults-port call, setup(p) before ready(); answers {p, outcome, frozen, frozenFile} (the source under the fence). */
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
/** Asserts journal j is in state (with failure code, when given); answers j. */
function assertEnded(j, state, code, what = 'the generation') {
  assert.equal(j?.state, state, what + ' is ' + show({ state: j?.state, failure: j?.failure }) + ', expected ' + state)
  if (code !== undefined) assert.equal(j.failure?.code, code, 'failure code')
  return j
}
const holdsText = (events, value) => events.some((e) => e.type === T9.event.user && (e.data?.content ?? []).some((b) => b.type === T9.textBlock && b.text.includes(value)))
const bytesOf = async (p, id) => fsp.readFile((await p.ctx.sessionPersistence.stat(id)).location.path)
/** The home's seeded fixture with log-only events appended to its tail: [type, data | (time) → data]. */
function tailed(s, entries) {
  const base = s.home.fixture.bind(s.home)
  s.home.fixture = (...args) => withTail(base(...args), entries)
}
/** The live manager runs one goal round: an owner turn whose user/message has source {kind goal, goalId, revision 1, round 1}. */
async function goalRound(p, agent) {
  const llm = await importDsh(INPROC.llm)
  const from = p.state.requests.length
  agent.followup(llm.freezeMessage({ id: 'fbtest-ht-v3-r7-' + randomUUID(), role: T9.role, content: [{ type: T9.textBlock, text: R7.round }],
    source: { kind: R7.goalSource, goalId: R7.goal.id, revision: R7.goal.revision, round: 1 } }))
  await untilOrFail(() => p.state.requests.length > from, V3.settleMs, 'the goal round\'s model request')
  await agent.whenIdle()
  await p.ctx.sessions.flush(agent.session)
}

/** Every participant's accepted rebinds (a change whose rebind threw is not accepted), across processes. */
const acceptedOf = (procs, i) => procs.flatMap((p) => p.participants[i].changes).filter((c) => !c.failed)
/** The participants' current reference: the last accepted rebind's `to`, none → initial. */
function assertReferences(procs, expected, initial) {
  for (let i = 0; i < T9.participants.length; i++) {
    assert.equal(acceptedOf(procs, i).at(-1)?.to ?? initial, expected, T9.participants[i] + ' names another session than ' + expected)
  }
}
/** No switch: chat.json still the source's generation-0 pointer, the source the manager, every output kept, no participant moved. */
async function assertOnSource(s, p, j) {
  assert.deepEqual(await s.home.pointer(), { sessionId: sourceOf(s) }, 'chat.json')
  assert.equal(idOf(p.port.live() ?? await p.manager.activate()), sourceOf(s), 'the manager is not the source')
  await assertStored(p, [sourceOf(s), ...idsOf(j)])
  assertUntouched([p])
}
/** The live manager reaches the next completed boundary; answers the later generation, which must be done. */
async function nextBoundaryDone(s, p, after) {
  await p.boundary(await liveManager(p))
  const next = await s.home.untilAfter(after, [S.done, S.rolledBack], V3.settleMs * 3).catch(() => s.home.latest())
  assert.ok(next.generation > after && next.state === S.done, 'the next boundary did not rotate: ' + show({ generation: next.generation, state: next.state, failure: next.failure }))
  return next
}
function assertUntouched(procs) {
  for (let i = 0; i < T9.participants.length; i++) assert.deepEqual(acceptedOf(procs, i), [], T9.participants[i] + ' was rebound')
}

// ---------------------------------------------------------------- harness: the pure file protocol
const POINTERS = Object.freeze({
  old: Object.freeze({ sessionId: 'session-fishball-ht-v3-old' }),
  next: Object.freeze({ sessionId: 'session-fishball-ht-v3-next', generation: 1, manifest: 'history/1/manifest.json' }),
  theirs: Object.freeze({ sessionId: 'session-fishball-ht-v3-theirs' }),
})
const { old: OLD, next: NEXT, theirs: THEIRS } = POINTERS
const parsed = async (file) => { const text = await contentOf(file); return text === undefined ? undefined : JSON.parse(text) }
/** A write's own temp beside file (<file>.<unique>.tmp: every write fills its own), never chat.json or a lock. */
const isTempOf = (file, name) => path.dirname(String(name)) === path.dirname(file) && path.basename(String(name)).startsWith(path.basename(file) + '.') && String(name).endsWith(V3.tempSuffix)
/** durable files (root = the temp folder) over a spy port, for <root>/chat.json (holding prior, a pointer or raw text, when given); fail(op, target, args, world) may act and inject. */
async function swapWorld(root, fail, prior) {
  const file = path.join(root, T9.dirs.pointer)
  const world = { file, root }
  const spy = spyFs({ fail: (op, target, args) => fail?.(op, target, args, world) })
  world.durable = (await moduleOf('durable')).createDurableFiles(spy.port, { root })
  world.log = spy.log
  world.journal = async () => (await moduleOf('journal')).createJournalStore({ directory: root, pointerFile: file, files: world.durable })
  if (prior !== undefined) await fsp.writeFile(file, typeof prior === 'string' ? prior : lineOf(prior))
  return world
}
/** A rename or link onto file. */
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
  registerR4Deadlock(t)
  registerNbApi(t)
  registerR5Cas(t)
  registerR5Fence(t)
  registerR5State(t)
}

// ============================================================== HT-V3-PUB: I2 publication is a compare-and-swap
function registerPub(t) {
  // ---------------------------------------------------------------- durable.swap: one decision table over the R5 order
  /** The swap's own commit onto chat.json: its temp renamed or linked there. */
  const commits = (op, args, w) => isOnto(op, args, w.file) && isTempOf(w.file, args[0])
  /** Another writer's chat.json right before the swap commits (after its read), once. */
  const competitorBeforeCommit = (op, file, args, w, state) => { if (!state.done && commits(op, args, w)) { state.done = true; fs.writeFileSync(w.file, lineOf(THEIRS)) } }
  const failCommit = (ops, errno) => (op, file, args, w, state) => (!state.done && ops.includes(op) && commits(op, args, w) ? ((state.done = true), fsError(errno)) : undefined)
  const failAfterCommit = (when, errno) => (op, file, args, w, state) => {
    if (commits(op, args, w)) state.committed = true
    return state.committed && !state.done && when(op, file, w) ? ((state.done = true), fsError(errno)) : undefined
  }
  const PRETTY = JSON.stringify(OLD, null, 2) + '\n'
  const MOVED = { code: V3.code.publishFailed, reason: V3.reason.pointerMoved }
  /**
   * [row, chat.json before (pointer, raw text or none), expected, fail(op, file, args, world, state), outcome]: {value} resolves,
   * {code, reason?, file} a HistoryError, {refused, file} check()'s error; file = chat.json after. No file beside chat.json but temps.
   */
  const SWAPS = [
    ['the expected pointer on disk (order)', OLD, OLD, undefined, { value: NEXT, order: true }],
    ['expected given as the exact text on disk', OLD, lineOf(OLD), undefined, { value: NEXT }],
    ['expected text, the same pointer spelled differently on disk', PRETTY, lineOf(OLD), undefined, { ...MOVED, file: OLD }],
    ['chat.json already holds the value (nothing written)', NEXT, OLD, undefined, { value: NEXT, unwritten: true }],
    ['chat.json holds another pointer', THEIRS, OLD, undefined, { ...MOVED, file: THEIRS }],
    ['check() rejects', OLD, OLD, undefined, { refused: true, file: OLD }],
    ['a competitor writes chat.json between the read and the rename (overwritten: accepted)', OLD, OLD, competitorBeforeCommit, { value: NEXT }],
    ['EIO on the rename', OLD, OLD, failCommit([SPY.rename], V3.eio), { code: V3.code.publishFailed, file: OLD }],
    ['EIO on the folder fsync after the rename', OLD, OLD, failAfterCommit((op, file, w) => op === SPY.sync && file === w.root, V3.eio), { code: V3.code.pointerUnknown, file: NEXT }],
    ['expected none, no chat.json (create-if-absent link)', undefined, undefined, undefined, { value: NEXT }],
    ['expected none, chat.json exists', THEIRS, undefined, undefined, { ...MOVED, file: THEIRS }],
    ['expected none, a competitor creates chat.json before the link (EEXIST)', undefined, undefined, competitorBeforeCommit, { ...MOVED, file: THEIRS }],
    ['expected none, EPERM removing the temp after the link', undefined, undefined, failAfterCommit((op, file, w) => V3.removals.includes(op) && isTempOf(w.file, file), V3.errno.eperm), { value: NEXT, temp: true }],
  ]
  for (const [row, prior, expected, fail, outcome] of SWAPS) {
    tempCase('HT-V3-PUB-DT-03', row, 'durable.swap(chat.json, next, expected): ' + row + ' → ' + (outcome.value ? 'resolves, chat.json holds next' : outcome.refused ? "check()'s error" : 'HistoryError ' + outcome.code + (outcome.reason ? ' (' + outcome.reason + ')' : '')), async (root) => {
      const state = {}
      const w = await swapWorld(root, fail && ((op, file, args, world) => fail(op, file, args, world, state)), prior)
      const checks = []
      const refusal = new Error('fbtest ht-v3 check refused')
      const swap = w.durable.swap(w.file, NEXT, expected, async () => { checks.push(w.log.length); if (outcome.refused) throw refusal })
      if (outcome.value) assert.equal(await swap, undefined)
      else if (outcome.refused) await assert.rejects(swap, (error) => error === refusal)
      else await rejectsHistory(swap, outcome.code, outcome.reason)
      assert.deepEqual(await parsed(w.file), plain(outcome.value ?? outcome.file), 'chat.json')
      assert.equal(checks.length, 1, 'check() did not run exactly once')
      const others = fs.readdirSync(root).filter((name) => name !== T9.dirs.pointer)
      assert.deepEqual(others.filter((name) => !isTempOf(w.file, path.join(root, name))), [], 'files beside chat.json')
      if (outcome.value && !outcome.temp) assert.deepEqual(others, [], 'a temp was left')
      if (outcome.unwritten) assert.equal(w.log.some((e) => isOnto(e.op, e.args, w.file)), false, 'chat.json was written')
      if (!outcome.order) return
      // the temp filled and fsynced → check() → chat.json read → the temp renamed over it → the folder fsynced
      const synced = w.log.findIndex((e) => e.op === SPY.sync && isTempOf(w.file, e.file))
      const read = w.log.findIndex((e, i) => i >= checks[0] && e.file === w.file && !isOnto(e.op, e.args, w.file))
      const renamed = w.log.findIndex((e) => e.op === SPY.rename && commits(e.op, e.args, w))
      const folder = w.log.findIndex((e, i) => i > renamed && e.op === SPY.sync && e.file === root)
      assert.ok(synced >= 0 && synced < checks[0], 'the temp is not fsynced before check()')
      assert.ok(read >= checks[0] && renamed > read, 'chat.json is not read between check() and the rename: ' + logText(w.log))
      assert.ok(folder > renamed, 'the folder is not fsynced after the rename')
    })
  }
}

// ============================================================== HT-V3-MOVED: R3 a done generation never follows the pointer
// The other pointer rows: HT-REC-DT-01 (done + any pointer: nothing), HT-REV-02 (published + source or another: refused).
function registerMoved(t) {
  t('HT-V3-MOVED-DT-01', 'done, chat.json deleted by hand', 'R3: after a done rotation chat.json is deleted by hand, then a restart: start-up recovery leaves the generation done (journal byte-identical) and writes no chat.json, no participant is rebound, and the activation creates a new manager session (neither the source, the successor nor an archive); every session kept', async (tc) => {
    const s = t9Scope(tc)
    const first = await seededRun(s)
    const j = assertEnded(await s.home.latest(), S.done, undefined, 'harness: the rotation')
    await first.p.close()
    await fsp.rm(s.home.pointerFile)
    const journal = await fsp.readFile(await s.home.journalPath(j.generation), 'utf8')
    const p = await reopenHome(s)
    assert.equal(await s.home.pointerBytes(), undefined, 'start-up recovery wrote chat.json back')
    const activated = await bounded(p.manager.activate())
    assert.equal(activated.error, undefined, 'the activation failed: ' + activated.error?.message)
    await resumeOnce(p)
    const created = (await s.home.pointer())?.sessionId
    assert.ok(created !== undefined && ![sourceOf(s), ...idsOf(j)].includes(created), 'no new manager session: chat.json names ' + created)
    assert.equal(idOf(activated.value), created, 'the activated manager is not the new session')
    assert.equal(await fsp.readFile(await s.home.journalPath(j.generation), 'utf8'), journal, 'the done journal was rewritten')
    assertUntouched([p])
    await assertStored(p, [sourceOf(s), ...idsOf(j)])
  })
}

// ============================================================== HT-V3-OWN: I3 owner-message conservation (and HT-V3-R5-PARITY)
const FC = V3.failedCompaction
/** A genuine owner message (source kind user, no principal, non-empty text) appended to the surface. */
const isOwnerMessage = (e) => e.type === T9.event.user && e.surfaceOp === 'append' && e.data?.source?.kind === T9.userSource.kind
  && e.data.source.principal === undefined && (e.data.content ?? []).some((b) => b.type === T9.textBlock && b.text.trim() !== '')
const textsOf = (e) => (e.data?.content ?? e.data?.message?.content ?? []).filter((b) => b.type === T9.textBlock).map((b) => b.text)
/** What a failed checkpoint shadows: [name, predicate(event, events)]. */
const SHADOWED = Object.freeze({ owner: ['an owner message', (e) => isOwnerMessage(e)] })
/** On the live manager: a compaction whose checkpoint replaces the latest `shadowed` surface node and whose end carries data.error; answers that node's text. */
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
/** One character changed (the last). */
const changed = (value) => value.slice(0, -1) + (value.at(-1) === 'x' ? 'y' : 'x')
/** One character of the first owner message's text in a stored archive log changed (its JSON line rewritten in place). */
async function changeArchivedOwnerText(p, id) {
  const file = (await p.ctx.sessionPersistence.stat(id)).location.path
  const lines = (await fsp.readFile(file, 'utf8')).split('\n')
  const at = lines.findIndex((l) => l.includes('"' + T9.event.user + '"') && l.includes('"role":"' + T9.role + '"') && l.includes('"' + T9.textBlock + '"'))
  assert.ok(at >= 0, 'harness: no owner message in the archive ' + id)
  const event = JSON.parse(lines[at])
  const block = event.data.content.find((b) => b.type === T9.textBlock)
  block.text = changed(block.text)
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
  ]
  for (const [id, row, shadowed, when, codes] of ROWS) {
    t(id, row, shadowed[0] + ' shadowed by a checkpoint whose compaction then failed (appended ' + row + '): no switch; the generation is rolled-back (' + codes.join(' or ') + '), chat.json still names the source, which still holds the text and is the manager; nothing deleted, no participant moved, the boundary is not retried', async (tc) => {
      const s = t9Scope(tc)
      const box = {}
      const { p } = await seededRun(s, when(box, shadowed))
      assert.ok(box.text, 'harness: the failed checkpoint was not appended')
      const source = sourceOf(s)
      const j = await s.home.latest()
      assertEnded(j, S.rolledBack)
      assert.ok(codes.includes(j.failure?.code), 'failure ' + show(j.failure))
      // R7: the plan step checks the owners before anything is staged; after archive verification the fence re-checks
      if (when === before) {
        const staged = []
        for (const a of j.archives) if (await p.exists(a.sessionId)) staged.push(a.sessionId)
        assertDeclinedAtPlan(j, j.failure?.code, staged, p.faultLog.some((f) => f.point === V3.point.journal + R7.planned))
      }
      else if (shadowed === SHADOWED.owner) assert.equal(j.failure.at, S.fenced, 'failure.at')
      await assertOnSource(s, p, j)
      assert.ok((await p.events(source)).some((e) => textsOf(e).includes(box.text)), 'the shadowed text is not in the pointed-to session')
      const generations = await s.home.generations()
      await resumeOnce(p)
      assert.deepEqual(await s.home.generations(), generations, 'the boundary was retried')
    })
  }
  /** [id, row, the journal write after which the output changes, the change (answers the changed session, if any)]. */
  const TAMPER = [
    ['HT-V3-R5-PARITY-ST-01', "an archive's owner text, after archive-verified", S.archiveVerified, async (p, j) => changeArchivedOwnerText(p, j.archives[0].sessionId)],
    ['HT-V3-R6-WRITTEN-ST-01', "the successor's carried owner text, after successor-staged", S.staged, async (p, j) => changeArchivedOwnerText(p, j.successor.sessionId)],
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
      assertEnded(j, S.rolledBack, V3.r5.verifyFailed)
      await assertOnSource(s, p, j)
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
/** Rewrites one field of a stored JSON file (as an outside edit would). */
async function editJson(file, patch) {
  const value = JSON.parse(await fsp.readFile(file, 'utf8'))
  await fsp.writeFile(file, JSON.stringify({ ...value, ...patch }) + '\n')
}

function registerAgree(t) {
  t('HT-V3-AGREE-DT-01', 'published: manifest.previous', 'a published generation whose manifest.previous alone names an unrelated stored session (chat.json on the successor): after a restart no participant is rebound from or to anything, the unrelated session keeps its bytes and workspace membership, journal and chat.json unchanged, nothing deleted; recovery fails closed / the coordinator stops (history-corrupt)', async (tc) => {
    const s = t9Scope(tc)
    const crash = new Error(V3.crash)
    const hook = async (arg) => { if (arg.point === V3.point.journal + S.published && arg.phase === V3.point.after) throw crash }
    const first = await seededRun(s, { hook, setup: (p) => unrelatedSession(p, V3.unrelated) })
    const j = await s.home.latest()
    assert.equal(first.outcome, crash, 'harness: the job did not crash after journal published (' + (first.outcome?.message ?? show(j?.state)) + ')')
    await first.p.close()
    const journalFile = await s.home.journalPath(j.generation)
    await editJson(path.join(s.home.directory, REQ.manifestRef(j.generation)), { previous: V3.unrelated })
    const probe = await s.open({ coordinator: 'none', recover: false })
    const before = await storedState(probe, V3.unrelated)
    assert.ok((await probe.events(V3.unrelated)).length >= V3.unrelatedEvents, 'harness: the unrelated session is too short')
    await probe.close()
    const files = { journal: await fsp.readFile(journalFile, 'utf8'), pointer: await s.home.pointerBytes() }
    const p = await reopenHome(s)
    await runIdle(s, p)
    for (let i = 0; i < T9.participants.length; i++) assert.deepEqual(p.participants[i].changes, [], T9.participants[i] + ' was asked to rebind')
    assert.deepEqual(await storedState(p, V3.unrelated), before, 'the unrelated session changed (bytes or workspace membership)')
    assert.equal(await fsp.readFile(journalFile, 'utf8'), files.journal, 'the journal was rewritten')
    assert.equal(await s.home.pointerBytes(), files.pointer, 'chat.json was rewritten')
    await assertStored(p, [sourceOf(s), V3.unrelated, ...idsOf(j)])
    assert.ok(p.logs.some((l) => l.text.includes(V3.code.corrupt)), 'no history-corrupt refusal or stop was logged')
  })
}

// ============================================================== HT-V3-DUR: I7 durability is fsync, not read-back
/** Every coordinator write route (durable files, journal store, the port's publish) over one spy fs port with fail(op, file, args). */
async function spiedRoutes(s, fail) {
  const M = { durable: await moduleOf('durable'), journal: await moduleOf('journal') }
  const files = M.journal.createJournalStore({ directory: s.home.directory, pointerFile: s.home.pointerFile, files: M.durable.createDurableFiles(spyFs({ fail }).port, { root: s.home.directory }) })
  return {
    durablePort: { fail },
    filesWrap: () => files,
    portWrap: (port) => Object.freeze({ ...port, publish: (next, ...rest) => files.writePointer(next, ...rest) }),
  }
}

const builtinFs = createRequire(import.meta.url)('node:fs/promises')
/** Replaces fs/promises' `name` process-wide (ESM bindings included) until the case ends; wrap(original) answers the replacement. */
function patchFs(tc, name, wrap) {
  const original = builtinFs[name]
  builtinFs[name] = wrap(original)
  syncBuiltinESMExports()
  tc.after(() => { builtinFs[name] = original; syncBuiltinESMExports() })
}

function registerDur(t) {
  /** [row, chat.json reverted to the source before the restart, the generation's end state after it]. */
  const UNKNOWN = [['the restart as it is', false, S.done], ['chat.json reverted to the source before the restart', true, S.rolledBack]]
  for (const [row, revert, end] of UNKNOWN) {
    t('HT-V3-DUR-ST-01', row, "R5: the pointer's folder fsync fails (EIO) right after the switch renamed the successor's pointer over chat.json → history-pointer-unknown: the coordinator stops (no rollback in process: the journal stays successor-staged, chat.json the successor's, another resume() writes nothing); the next start decides from disk (" + row + ' → ' + end + '), nothing deleted', async (tc) => {
      const s = t9Scope(tc)
      const inj = { committed: false, done: false }
      const fail = (op, file, args) => {
        if (isOnto(op, args, s.home.pointerFile) && isTempOf(s.home.pointerFile, args[0])) inj.committed = true
        if (inj.committed && !inj.done && op === SPY.sync && file === s.home.directory) { inj.done = true; return fsError(V3.eio) }
        return undefined
      }
      const { p } = await seededRun(s, { options: await spiedRoutes(s, fail) })
      assert.ok(inj.done, 'harness: no folder fsync after the switch was failed')
      const j = await s.home.latest()
      assert.equal(j.state, S.staged, 'the generation moved on in process: ' + show({ state: j.state, failure: j.failure }))
      assert.deepEqual(await s.home.pointer(), { sessionId: j.successor.sessionId, generation: j.generation, manifest: REQ.manifestRef(j.generation) }, 'chat.json')
      const journalBytes = await fsp.readFile(await s.home.journalPath(j.generation), 'utf8')
      await resumeOnce(p)
      assert.equal(await fsp.readFile(await s.home.journalPath(j.generation), 'utf8'), journalBytes, 'the stopped coordinator wrote the journal again')
      assertUntouched([p])
      await p.close()
      if (revert) foreignPointer(s.home, { sessionId: sourceOf(s) })
      const next = await reopenHome(s)
      await bounded(next.manager.activate())
      await runIdle(s, next)
      const last = await s.home.journalOf(j.generation)
      assert.equal(last.state, end, 'after the restart: ' + show({ state: last.state, failure: last.failure }))
      // a crash rollback retries its boundary at once: a later done generation may own chat.json by now
      const latest = await s.home.latest()
      const owner = end === S.done ? j.successor.sessionId : latest.generation > j.generation && latest.state === S.done ? latest.successor.sessionId : sourceOf(s)
      assert.equal((await s.home.pointer()).sessionId, owner, 'chat.json after the restart')
      assertReferences([p, next], owner, sourceOf(s))
      await assertStored(next, [sourceOf(s), ...idsOf(j)])
    })
  }

  t('HT-V3-DUR-ST-03', 'EIO on the rename at the switch', "R5: the rename at the publish switch fails once (EIO, chat.json unchanged) → history-publish-failed: the generation is rolled-back with that failure, the source stays the manager and the coordinator keeps running: the next completed boundary rotates to done", async (tc) => {
    const s = t9Scope(tc)
    const inj = { done: false }
    // the first rename touching chat.json, whatever its order (an older switch renamed chat.json aside first), on every route
    patchFs(tc, 'rename', (rename) => async (from, to, ...rest) => {
      if (!inj.done && [String(from), String(to)].includes(s.home.pointerFile)) { inj.done = true; throw fsError(V3.eio) }
      return rename(from, to, ...rest)
    })
    const { p } = await seededRun(s)
    assert.ok(inj.done, 'harness: the switch was not reached')
    const j = await s.home.latest()
    assertEnded(j, S.rolledBack, V3.code.publishFailed)
    await assertOnSource(s, p, j)
    const next = await nextBoundaryDone(s, p, j.generation)
    assert.deepEqual(await s.home.pointer(), { sessionId: next.successor.sessionId, generation: next.generation, manifest: REQ.manifestRef(next.generation) }, 'chat.json after the next boundary')
    await assertStored(p, [sourceOf(s), ...idsOf(j), ...idsOf(next)])
  })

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

// ============================================================== HT-V3-PAGE: R1 a finish failure stays published
// A participant's failed forward rebind: HT-ROT-DT-03 (b6-rotation.mjs).
function registerPage(t) {
  t('HT-V3-PAGE-ST-01', 'the reopen of the successor rejects once', "after publication the successor's reopen rejects once (successor unwritten): R1, no flip back — the job leaves the generation published with chat.json the successor's pointer and no participant rebound to the source; the next job finishes forward: done, every participant and the live manager (X1) on the successor, nothing deleted", async (tc) => {
    const s = t9Scope(tc)
    const box = {}
    const portWrap = (port) => Object.freeze({ ...port, reopen: async (...args) => {
      if (box.reopenFailed) return port.reopen(...args)
      box.reopenFailed = true
      throw hostError()
    } })
    const p = await s.open({ coordinator: 'rotation', seed: true, newId: taggedId, portWrap })
    const source = sourceOf(s)
    await p.manager.activate()
    if (await resumeOnce(p) === HUNG) assert.fail('the job hung')
    assert.ok(box.reopenFailed, 'harness: the reopen was not failed')
    const j = await s.home.latest()
    const successor = j.successor?.sessionId
    assertEnded(j, S.published)
    const pointer = { sessionId: successor, generation: j.generation, manifest: REQ.manifestRef(j.generation) }
    assert.deepEqual(await s.home.pointer(), pointer, 'chat.json')
    const back = () => p.participants.flatMap((x) => x.changes).filter((c) => c.to === source)
    assert.deepEqual(back(), [], 'a participant was rebound back to the source')
    await resumeOnce(p)
    assertEnded(await s.home.journalOf(j.generation), S.done, undefined, 'the next job')
    assert.deepEqual(await s.home.pointer(), pointer, 'chat.json after the next job')
    assert.deepEqual(back(), [], 'a participant was rebound back to the source')
    assertReferences([p], successor, source)
    assert.equal(idOf(await liveManager(p)), successor, 'the live manager is not the successor')
    assert.equal(p.manager.sessionId(), successor, 'X1 does not name the successor')
    await assertStored(p, [source, ...idsOf(j)])
  })
}

// ============================================================== HT-V3-LATE: R2 a late write to the old session is only logged
const LATE = Object.freeze({
  source: 'fbtest ht-v3-late an owner message sent to the old session after the switch',
  again: 'fbtest ht-v3-late a second late owner message',
})
/** A second writer (a stale tab's POST: DSH resumes the old id) stores an owner message in session id, flushed. */
async function lateWrite(p, id, text) {
  const handle = await p.resumeElsewhere(id)
  await p.turn(handle.agent, text)
  await p.ctx.sessions.flush(handle.agent.session)
  await handle.dispose()
}
/** The session ids of the stored sessions in cwd whose content holds text (DSH's session search). */
async function searchIds(p, cwd, text) {
  const result = await p.ctx.get(T9.services.query).searchSessions({ query: text, sessionFilters: [{ kind: 'cwd', values: [cwd] }] })
  return result.items.map((h) => h.header.id)
}

function registerLate(t) {
  t('HT-V3-LATE-DT-01', 'after done, then a new boundary', 'R2: after done a second writer stores an owner message in the old session: the next job only logs it (warn, once for this size of the source log; a second late message logs once more), the generation stays done, chat.json and every reference stay on the successor; the next completed boundary rotates normally (a new generation done); the late messages stay in the old session, found by session search', async (tc) => {
    const s = t9Scope(tc)
    const { p } = await seededRun(s)
    const source = sourceOf(s)
    const j = assertEnded(await s.home.latest(), S.done, undefined, 'harness: the rotation')
    const successor = j.successor.sessionId
    const format = (await moduleOf('constants')).HISTORY.log.lateWrite
    const logged = () => p.logText(format.replace('%d', j.generation).replace('%s', source)).length
    const pointer = await s.home.pointerBytes()
    await lateWrite(p, source, LATE.source)
    const live = await liveManager(p)
    assert.equal(idOf(live), successor, 'harness: the manager is not the successor')
    await resumeOnce(p)
    await resumeOnce(p)
    assert.equal(logged(), 1, 'the late write is not logged exactly once for one source size')
    await lateWrite(p, source, LATE.again)
    await resumeOnce(p)
    assert.equal(logged(), 2, 'a new source size is not logged once more')
    assertEnded(await s.home.journalOf(j.generation), S.done, undefined, 'the late-written generation')
    assert.equal(await s.home.pointerBytes(), pointer, 'chat.json changed')
    assertReferences([p], successor, source)
    const next = await nextBoundaryDone(s, p, j.generation)
    const events = await p.events(source)
    for (const text of [LATE.source, LATE.again]) {
      assert.ok(holdsText(events, text), 'the late message is no longer in the old session')
      assert.ok((await searchIds(p, p.home.cwd, text)).includes(source), 'session search does not find the late message in the old session')
    }
    await assertStored(p, [source, ...idsOf(j), ...idsOf(next)])
  })
}

// ============================================================== HT-V3-R4-DEADLOCK: participants' own queues vs the manager's quiesce
function registerR4Deadlock(t) {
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

// ============================================================== HT-V3-NB-API: digestOf and the journal's frozen record
const sha256Of = (bytes) => createHash(V3.sha.digest).update(bytes).digest(V3.sha.encoding)
const NB_API = Object.freeze({
  digestText: 'fbtest ht-v3-nb digestOf 多语言 🐟 line',
  journal: Object.freeze({ version: 1, generation: 1, state: 'fenced', sourceSessionId: 'src-1', trigger: Object.freeze({ compactionId: 'cmp-1', endSeq: 100 }), archives: Object.freeze([]), updatedAt: 1765000000000 }),
  frozen: Object.freeze({ head: 120 }),
  sha: 'cd'.repeat(32),
})

function registerNbApi(t) {
  // digestOf(file, bytes?): the first bytes (BVA 0, length - 1; omitted: the whole file)
  const whole = Buffer.from(NB_API.digestText)
  const LENGTHS = [['0 bytes', 0], ['length - 1', whole.length - 1], ['omitted', undefined]]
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
  // JournalSchema: frozen with and without bytes and sha256
  const withFrozen = (patch) => ({ ...NB_API.journal, frozen: { ...NB_API.frozen, ...patch } })
  const ROWS = [
    ['frozen {head}', withFrozen({}), true],
    ['frozen {head, bytes, sha256}', withFrozen({ bytes: 2048, sha256: NB_API.sha }), true],
    ['frozen bytes 0', withFrozen({ bytes: 0, sha256: NB_API.sha }), true],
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
      assert.deepEqual(plain(JournalSchema(structuredClone(value))).frozen, plain(value.frozen), 'frozen read back')
    })
  }
}

// ---------------------------------------------------------------- R5-CAS: every pointer writer is a compare-and-swap
/** fs/promises with hook(op, args) awaited before every call (FileHandle methods as 'handle.<name>'): two such ports are two interleaved writers. */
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
  const R = V3.r5
  tempCase('HT-V3-R5-CAS-ST-01', 'first record racing a swap', "a first manager's record (one process) and a rotation's swap old → next (another) interleaved step by step (the record fills its temp after the swap filled its own, the swap's rename waits for that, the record's commit waits for the swap): the swap never reports success while chat.json holds the record's value, and the record never replaces the valid pointer that existed", async (root) => {
    const file = path.join(root, T9.dirs.pointer)
    await fsp.writeFile(file, lineOf(OLD))
    const [swapFilled, recordFilled, swapEnded] = [step(), step(), step()]
    const recordPort = gatedFs(async (op, args) => {
      if (op === SPY.open && isTempOf(file, String(args[0])) && /w/.test(String(args[1]))) await swapFilled.reached()
      if ([SPY.rename, V3.link].includes(op) && String(args[1]) === file) await swapEnded.reached()
    })
    const swapPort = gatedFs(async (op, args) => {
      if (op === SPY.close && isTempOf(file, String(args[0]))) swapFilled.fire()
      if (op === SPY.rename && String(args[1]) === file) await recordFilled.reached()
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

  /** [row, chat.json before (undefined: none; a string: raw bytes), foreign (the raw text readRecord ignored), the record replaces it]. */
  const RECORDS = [
    ['no file', undefined, undefined, true],
    ['a valid pointer', lineOf(THEIRS), undefined, false],
    ['not JSON, exactly the ignored bytes', R.notJson, R.notJson, true],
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
      const live = await liveManager(p)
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

// ---------------------------------------------------------------- R5-STATE (R7): the successor's operational state, checked at the plan step
/** One goal/change create as dsh-goal's strict fold reads it (event time = createdAt = updatedAt). */
const goalCreate = (version, time) => ({ kind: R7.goalChange, version, operation: R7.create, goal: { ...R7.goal }, roundsStarted: 0, createdAt: time, updatedAt: time })
/** The plan step declined: rolled-back with code, no 'planned' journal write and no archive staged (rig: the B6 FakeSessions; p: a T9 process). */
function assertDeclinedAtPlan(j, code, staged, planned) {
  assertEnded(j, S.rolledBack, code)
  assert.equal(planned, false, "the generation journaled 'planned' before its check")
  assert.deepEqual(staged, [], 'an archive was staged before the check')
}
/** dsh-plan-mode's plan projection folded over events. */
const planOf = async (events) => { const { planProjectionDefinition: plan } = await importRuntime('dsh-plan-mode'); return plain(events.reduce(plan.apply, plan.init())) }

function registerR5State(t) {
  /** [row, splitTurn hooks over a dsh-goal script (before: turn 2, compacted; edge: a whole turn before the cut; tail: carried), published, registry]. */
  const ROWS = [
    ['a goal created before the cut, its rounds in the tail (control)', (g) => ({ before: (b) => g.create(b), tail: (b) => { g.round(b) } }), true],
    ['plan mode entered in the tail (control)', () => ({ tail: (b) => b.planMode(true) }), true],
    ['plan mode active, entered before the cut', () => ({ before: (b) => b.planMode(true) }), true],
    ['plan mode entered and left before the cut', () => ({ before: (b) => { b.planMode(true); b.planMode(false) } }), true],
    ['an admitted goal round compacted away (roundsStarted 1 in the source)', (g) => ({ before: (b) => g.create(b), edge: (b) => { g.round(b) } }), false],
    ['no session projection registry (equivalence unprovable)', () => ({}), false, false],
  ]
  for (const [row, hooks, published, registry = true] of ROWS) {
    t('HT-V3-R5-STATE-DT-01', row, 'the B6 rig with DSH\'s projection registry (dsh-goal and dsh-plan-mode units) rotates a source log with ' + row + ': ' + (published ? 'the successor folds to the same goal / plan state, done' : "the successor's goal / plan state would differ from the source's → declined at the plan step (R7): rolled-back history-verify-failed, no 'planned' journal, no archive staged, chat.json still the source's"), async (tc) => {
      const g = new GoalScript((await importRuntime('dsh-goal')).GOAL_CHANGE_VERSION)
      const { events } = splitTurn(hooks(g))
      // the Rig's default registers dsh-goal's and dsh-plan-mode's units (b6-fixtures operationalRegistry)
      const rig = await rigOf({ events, header: { ...LOG().header, id: FIX.session }, ...(registry ? {} : { operational: null }) })
      const proc = await rig.start()
      tc.after(() => proc.rotation.close())
      await rig.until([S.done, S.rolledBack])
      const j = await rig.latest()
      if (published) return assert.equal(j.state, S.done, 'the control did not rotate: ' + show({ state: j.state, failure: j.failure }))
      assertDeclinedAtPlan(j, V3.r5.verifyFailed, rig.store.calls.filter(([op]) => op === R7.stage), rig.journalWrites.some((w) => w.state === R7.planned))
      assert.deepEqual(await rig.pointer(), { sessionId: FIX.session }, 'chat.json left the source')
    }, CASE)
  }

  t('HT-V3-R5-STATE-ST-02', 'a turn still open at the plan step', "R7, B6 rig: the manager's log ends in an open turn (a turn/start after the last turn/end) → the plan step defers (history-deferred logged): no 'planned' journal, nothing staged; once the turn ends the next notice rotates to done", async (tc) => {
    const base = LOG().events
    const start = base.findLast((e) => e.type === R7.turnStart)
    const end = base.findLast((e) => e.type === R7.turnEnd)
    const turn = start.data.turn + 1
    const rig = await rigOf({ events: [...base, { ...start, seq: base.length, time: base.at(-1).time + 1, data: { ...start.data, turn } }] })
    const proc = await rig.start()
    tc.after(() => proc.rotation.close())
    await rig.quiet()
    const deferred = (await moduleOf('constants')).HISTORY.log.deferred
    assert.ok(proc.log.entries.some((e) => e.args.includes(deferred)), 'no deferral was logged')
    assert.equal(rig.journalWrites.some((w) => w.state === R7.planned), false, "'planned' was journaled over an open turn")
    assert.deepEqual(rig.store.calls.filter(([op]) => op === R7.stage), [], 'something was staged over an open turn')
    await rig.store.append(rig.source, [{ ...end, time: rig.now(), data: { ...end.data, turn } }])
    proc.rotation.notice(LOG().trigger)
    await rig.until([S.done, S.rolledBack])
    assertEnded(await rig.latest(), S.done, undefined, 'once the turn ended')
  }, CASE)

  /** [row, plan/mode values appended to the seeded log's tail (carried by generation 1, compacted by generation 2)]. */
  const PLAN = [['still in plan mode', [true]]]
  for (const [row, modes] of PLAN) {
    t('HT-V3-R5-STATE-ST-03', row, 'R7, T9 rig with DSH\'s real goal and plan projection units: plan mode ' + row + ' in a manager log that a second rotation compacts (the plan/mode events then lie before its cut) → the second rotation ends done and the successor\'s plan projection (active, wanted, running, activeAtLastHeader, entered) equals the source\'s', async (tc) => {
      const s = t9Scope(tc)
      tailed(s, modes.map((active) => [R7.planMode, { active }]))
      const { p } = await seededRun(s)
      const first = assertEnded(await s.home.latest(), S.done, undefined, 'harness: the first rotation')
      const j = await nextBoundaryDone(s, p, first.generation)
      const source = (await p.events(j.sourceSessionId)).slice(0, j.frozen.head + 1)
      const successor = (await p.events(j.successor.sessionId)).slice(0, j.successor.stagedHead + 1)
      assert.deepEqual(await planOf(successor), await planOf(source), 'the plan projection differs')
    })
  }

  t('HT-V3-R5-STATE-ST-04', 'a goal round compacted away', "R7, T9 rig with DSH's real goal unit: a goal created in the manager's log, its first round's user/message (source kind goal) compacted away → declined at the plan step: rolled-back history-verify-failed, no 'planned' journal, no session staged (no archive, no successor, no extra search hit); a second compaction with the same condition again stages nothing (no growth per compaction)", async (tc) => {
    const s = t9Scope(tc)
    const { GOAL_CHANGE_VERSION } = await importRuntime('dsh-goal')
    tailed(s, [[R7.goalChange, (time) => goalCreate(GOAL_CHANGE_VERSION, time)]])
    const { p } = await seededRun(s)
    const first = assertEnded(await s.home.latest(), S.done, undefined, 'harness: the first rotation')
    const live = await liveManager(p)
    await goalRound(p, live)
    let after = first.generation
    for (let round = 1; round <= R7.compactions; round++) {
      const stored = (await p.listed()).sort()
      const faults = p.faultLog.length
      await p.boundary(await liveManager(p))
      const j = await s.home.untilAfter(after, [S.done, S.rolledBack], V3.settleMs * 3).catch(() => s.home.latest())
      assert.ok(j.generation > after, 'compaction ' + round + ': no generation started')
      after = j.generation
      const added = (await p.listed()).filter((id) => !stored.includes(id))
      assertDeclinedAtPlan(j, V3.r5.verifyFailed, added, p.faultLog.slice(faults).some((f) => f.point === V3.point.journal + R7.planned))
      assert.deepEqual((await searchIds(p, p.home.cwd, R7.round)).filter((id) => !stored.includes(id)), [], 'compaction ' + round + ': a new session holds the goal round')
    }
  })
}
