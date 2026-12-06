/**
 * HT-RBD (manager service): createManagerService(ctx, opts).participants = [notices, mail-wake]
 * (src/manager/service.js; ARCHITECTURE.md §4 "notify queue" and "mail wake" rows, §5.1), composed as core's main
 * row composes it (service → manager session → bind → start) over the in-process DSH of ../manager/inproc.mjs.
 * Observed: the participants, the manager's notify / mailWakeStatus / resumeMailWakeAfterOwnerStop, the session
 * log and the documented journal <profile home>/notify-keys.jsonl (one JSON record per line, the last record of a
 * dedupeKey wins; the owner Stop record has kind 'mail-owner-stop'). Crash cuts are seeded at rest as
 * ../manager/mail-wake-world.mjs seeds them. Requirements (the block's interface spec):
 * - notices.blockers(managerId): rebind-notice-pending for an ordinary notice durably pending (not yet accepted);
 *   rebind-notice-held for an accepted held notice not yet injected; mail notices without a terminal delivery bound
 *   to managerId (or to no session) are reconciled first and give rebind-mail-unresolved when unresolved; mail
 *   notices of another session and accepted / delivered ordinary notices never block;
 * - notices.rebind(change): non-terminal mail notices of change.from get sessionId change.to and sessionCreatedAt
 *   change.createdAt durably; terminal ones, ordinary notices and other sessions' are unchanged; idempotent;
 * - mailWake.blockers(): rebind-mail-stop-locked while the owner Stop record is locked;
 * - mailWake.rebind(change): an unlocked Stop of change.from becomes {sessionId: to, createdAt, seq:
 *   successorSeqOf(seqMap, from, oldSeq), locked: false}, persisted (read by a restarted service); a locked Stop,
 *   another session's Stop or no Stop is unchanged; idempotent.
 *
 * - mailWake.blockers(): rebind-mail-handoff while a mail hand-off is in flight (until the turn it starts ends and
 *   its flush settles); the gate admits a hand-off only when the service is ready (markReady), one policy allows
 *   it, no locked Stop, the live agent was published and guarded, idle with an empty inbox (the lead, 2026-12-06).
 *
 * Techniques: EP (notice kind × owner), DT (Stop state × owner → rewritten or kept; old seq exact / floor), ST
 * (pending → delivered; held → injected; Stop locked → resumed; rebind → restart → rebind).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep } from 'fishball-test-helpers/wait'
import { INPROC, coreModule, eventually, openInproc } from '../manager/inproc.mjs'
import { MAIL_WORLD } from '../manager/mail-wake-fixture.mjs'
import { busyOn, userTurn } from '../manager/reminder-fixture.mjs'
import { CORE, CREATED_AT, ID, REQ, changeOf, fileState, assertNotWritten } from './b5-fixtures.mjs'

const T = { timeout: 120000 }
const t = (id, row, title, fn) => caseTest(id, row, title, T, fn)
const MANAGER = path.join(CORE, 'src', 'manager')
const B = REQ.blocker
const BUSY_TEXT = 'FBTEST rbd busy turn'

/** A notice of the mail amenity, and an ordinary one (any other plugin). */
const mail = (key) => ({ pluginId: REQ.mailPluginId, dedupeKey: REQ.mailPluginId + ':' + key, text: 'FBTEST rbd mail ' + key, wake: true })
const ordinary = (key, wake) => ({ pluginId: MAIL_WORLD.legacyId, dedupeKey: 'fbtest-rbd-' + key, text: 'FBTEST rbd notice ' + key, wake })
/** One journal record of `notice` at `state` (as ../manager/mail-wake-world.mjs seeds a crash cut). */
function recordOf(notice, state, extra = {}) {
  const message = { id: randomUUID(), role: 'user', content: [{ type: 'text', text: notice.text }], source: { kind: MAIL_WORLD.noticeKind, form: 'plugin', pluginId: notice.pluginId } }
  return { ...notice, message, state, ...extra }
}

const journalFile = (root) => path.join(root, REQ.notifyJournal)
const journalLines = (root) => fs.existsSync(journalFile(root)) ? fs.readFileSync(journalFile(root), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
const appendJournal = (root, records) => fs.appendFileSync(journalFile(root), records.map((r) => JSON.stringify(r) + '\n').join(''))
/** The last journal record of `dedupeKey`. */
const lastOf = (root, dedupeKey) => journalLines(root).filter((r) => r.dedupeKey === dedupeKey).at(-1)
/** The last owner Stop record. */
const stopOf = (root) => journalLines(root).filter((r) => r.kind === REQ.ownerStopKind).at(-1)

/**
 * Core's manager service and session over one in-process DSH (a new root, or `root` again: a restart), composed as
 * main/index.js composes them; `beforeStart(root)` runs before the service starts (a seed at rest). The manager
 * session is started and activated by `activate()` only, so a case can read the service before it.
 */
async function serviceWorld(t, { root, onRequest, beforeStart } = {}) {
  const w = await openInproc(t, { root, onRequest })
  // The world's own manager session is replaced by the main row's composition below.
  w.manager.close()
  await beforeStart?.(w.root)
  const { createManagerService } = await coreModule(path.join(MANAGER, 'service.js'))
  const { createManagerSession } = await coreModule(path.join(MANAGER, 'session.js'))
  const { hasManagerMailGuard } = await coreModule(path.join(MANAGER, 'mail-guard.js'))
  const service = createManagerService(w.ctx, { hasMailGuard: hasManagerMailGuard })
  const session = createManagerSession(w.ctx, { setup: service.setup, published: service.published, prepareMailWake: service.prepareMailWake, model: () => undefined })
  service.bind(session)
  await service.start()
  // main/index.js marks the generation ready at DSH's app ready; until then every mail hand-off is held.
  service.markReady()
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    service.close()
    session.close()
    await w.close()
  }
  w.defer(close)
  const [notices, mailWake] = service.participants ?? []
  return {
    w, root: w.root, service, session, notices, mailWake, close,
    manager: service.manager,
    async activate() {
      await session.start()
      const agent = await session.activate()
      await agent.whenIdle()
      return agent
    },
    /** The texts of the manager's admitted user messages. */
    async admitted(agent) {
      await w.ctx.sessions.flush(agent.session)
      const reader = await w.ctx.sessionPersistence.open(agent.id, 'read')
      try { return (await reader.read()).events.filter((e) => e.type === INPROC.userMessage).map((e) => e.data.content.map((p) => p.text).join('')) } finally { await reader.close() }
    },
  }
}
/** A manager that existed once (its id and createdAt), then `seed({id, createdAt})` appended journal records at rest; the reopened world. */
async function seededWorld(t, seed, arrange = async () => {}) {
  const first = await serviceWorld(t)
  const agent = await first.activate()
  const manager = { id: agent.id, createdAt: agent.session.header.createdAt }
  await arrange(first, agent)
  await first.close()
  appendJournal(first.root, seed(manager))
  const world = await serviceWorld(t, { root: first.root })
  return { ...world, managerId: manager.id, manager: world.manager, createdAt: manager.createdAt }
}
/** A world whose manager was stopped by its owner in a turn (the Stop record is locked). */
async function stoppedWorld(t) {
  const busy = busyOn(BUSY_TEXT)
  const s = await serviceWorld(t, { onRequest: busy.onRequest })
  const agent = await s.activate()
  userTurn(s.w, agent, BUSY_TEXT)
  await busy.reached
  agent.cancel(INPROC.userCancel)
  busy.release()
  await agent.whenIdle()
  assert.ok(await eventually(() => stopOf(s.root) !== undefined), 'harness: the owner Stop was not recorded')
  return { ...s, agent }
}
/** A world whose manager was stopped, then resumed by its owner (the Stop record is unlocked). */
async function resumedWorld(t) {
  const s = await stoppedWorld(t)
  await s.manager.resumeMailWakeAfterOwnerStop()
  assert.ok(await eventually(() => stopOf(s.root)?.locked === false), 'harness: the owner resume did not unlock the Stop')
  return s
}

/**
 * HT-V2-MAILWAKE: a rotation's successor of the manager, as far as reopen: the source's stored log copied under a new
 * id (its carried history, so the owner's Stop turn too; a full copy, so the SeqMap is the identity; the source's
 * id inside records replaced by the successor's), published
 * through core's history port and reopened. Answers the successor's id, createdAt and SeqMap.
 */
async function reopenOnCopy(s, sourceId) {
  const persistence = s.w.ctx.sessionPersistence
  await s.w.ctx.sessions.flush(s.w.ctx.agents.get(sourceId).session)
  const reader = await persistence.open(sourceId, ROTATED.read)
  let header, events
  try { header = reader.header; events = (await reader.read()).events } finally { await reader.close() }
  const successor = { id: ROTATED.prefix + randomUUID(), createdAt: header.createdAt + 1 }
  const writer = await persistence.create({ ...header, ...successor })
  // Records naming the session (direct replies' cutover) name the successor, as a successor's own do (§2.4).
  try { await writer.append(JSON.parse(JSON.stringify(events).replaceAll(sourceId, successor.id))); await writer.flush() } finally { await writer.close() }
  const port = s.session.historyPort()
  // The switch expects the pointer the port recorded (§2.10 I2 compare-and-swap).
  const expected = port.recorded()
  await port.quiesce(() => port.publish({ sessionId: successor.id, generation: ROTATED.generation, manifest: ROTATED.manifest }, expected))
  assert.equal((await port.reopen())?.id, successor.id, 'harness: the reopened manager is not the successor')
  await sleep(INPROC.wait.quietMs)
  const seqMap = { seqs: events.map((e) => ({ successorSeq: e.seq, source: { sessionId: sourceId, seq: e.seq } })), turns: [] }
  return { ...successor, seqMap }
}
/** The successor of reopenOnCopy: core's successor prefix, generation 1 and its manifest path (§2.1). */
const ROTATED = Object.freeze({ prefix: 'session-fishball-fbtest-rbd-', generation: 1, manifest: 'history/1/manifest.json', read: 'read' })

export function registerRebindManagerCases() {
  t('HT-RBD-EP-30', 'shape', 'createManagerService(...).participants is [notices, mail-wake], each {id, blockers, rebind}', async (t) => {
    const s = await serviceWorld(t)
    assert.ok(Array.isArray(s.service.participants), 'participants is not an array')
    assert.deepEqual(s.service.participants.map((p) => p.id), [REQ.participant.notices, REQ.participant.mailWake])
    for (const p of s.service.participants) assert.deepEqual([typeof p.blockers, typeof p.rebind], ['function', 'function'], p.id)
  })

  // ============================================================== notices.blockers: ordinary notices (EP, ST)
  t('HT-RBD-EP-31', 'no notice', 'a fresh manager with no notice → notices [] and mail-wake []', async (t) => {
    const s = await serviceWorld(t)
    const agent = await s.activate()
    assert.deepEqual(await s.notices.blockers(agent.id), [])
    assert.deepEqual(await s.mailWake.blockers(agent.id), [])
  })
  t('HT-RBD-ST-31', 'pending → delivered', 'an ordinary notice durably pending (journal only, before the manager starts) → [' + B.noticePending + ']; once the started manager admitted it → []', async (t) => {
    const notice = ordinary('pending', true)
    const s = await serviceWorld(t, { beforeStart: (root) => appendJournal(root, [recordOf(notice, MAIL_WORLD.state.pending)]) })
    assert.deepEqual(await s.notices.blockers(ID.from), [B.noticePending])
    const agent = await s.activate()
    assert.ok(await eventually(async () => (await s.admitted(agent)).includes(notice.text)), 'harness: the pending notice was never admitted')
    await agent.whenIdle()
    assert.deepEqual(await s.notices.blockers(agent.id), [])
  })
  t('HT-RBD-ST-31', 'held → injected', 'an ordinary notice without wake (held) → [' + B.noticeHeld + ']; a waking notice then carries it in: both admitted → []', async (t) => {
    const s = await serviceWorld(t)
    const agent = await s.activate()
    const held = ordinary('held', false)
    assert.deepEqual(await s.manager.notify(held), { status: 'held' }, 'harness: the notice was not held')
    assert.deepEqual(await s.notices.blockers(agent.id), [B.noticeHeld])
    const waking = ordinary('waking', true)
    await s.manager.notify(waking)
    assert.ok(await eventually(async () => { const texts = await s.admitted(agent); return texts.includes(held.text) && texts.includes(waking.text) }), 'harness: the notices were never admitted')
    await agent.whenIdle()
    assert.deepEqual(await s.notices.blockers(agent.id), [])
  })

  // ============================================================== notices.blockers: mail notices × owner (DT)
  for (const [row, seed, expected] of [
    ['unresolved, bound to the manager', (m) => [recordOf(mail('own'), MAIL_WORLD.state.accepted, { sessionId: m.id, sessionCreatedAt: m.createdAt })], [B.mailUnresolved]],
    ['unresolved, bound to no session', () => [recordOf(mail('none'), MAIL_WORLD.state.accepted)], [B.mailUnresolved]],
    ['unresolved, bound to another session', () => [recordOf(mail('other'), MAIL_WORLD.state.accepted, { sessionId: ID.other, sessionCreatedAt: CREATED_AT })], []],
  ]) {
    t('HT-RBD-DT-31', row, 'a mail notice accepted but never admitted (' + row + ') → notices.blockers(manager) ' + JSON.stringify(expected), async (t) => {
      const s = await seededWorld(t, seed)
      await s.activate()
      assert.deepEqual(await s.notices.blockers(s.managerId), expected)
    })
  }
  t('HT-RBD-DT-31', 'admitted before the crash', 'a mail notice journaled pending whose message the manager\'s log already admitted → reconciled admitted (terminal) → notices.blockers(manager) []', async (t) => {
    const notice = mail('admitted')
    const record = recordOf(notice, MAIL_WORLD.state.pending)
    const s = await seededWorld(t, (m) => [{ ...record, sessionId: m.id, sessionCreatedAt: m.createdAt }], async (first, agent) => {
      agent.session.append(MAIL_WORLD.event.message, record.message, { surfaceOp: 'append' })
      await first.w.ctx.sessions.flush(agent.session)
    })
    await s.activate()
    assert.deepEqual(await s.notices.blockers(s.managerId), [])
    assert.equal(await s.manager.mailWakeStatus(notice.dedupeKey), 'admitted', 'harness: the seeded admission was not reconciled')
  })

  // ============================================================== notices.rebind (DT, ST)
  t('HT-RBD-DT-32', 'what moves', 'rebind(manager → X): the unresolved mail notice of the manager gets sessionId X and sessionCreatedAt change.createdAt; another session\'s mail notice, an admitted one and an ordinary held one keep their records; blockers(manager) then holds only the held notice', async (t) => {
    const own = mail('own')
    const admitted = recordOf(mail('done'), MAIL_WORLD.state.pending)
    const held = ordinary('held', false)
    const s = await seededWorld(t, (m) => [
      recordOf(own, MAIL_WORLD.state.accepted, { sessionId: m.id, sessionCreatedAt: m.createdAt }),
      recordOf(mail('other'), MAIL_WORLD.state.accepted, { sessionId: ID.other, sessionCreatedAt: CREATED_AT }),
      { ...admitted, sessionId: m.id, sessionCreatedAt: m.createdAt },
    ], async (first, agent) => {
      agent.session.append(MAIL_WORLD.event.message, admitted.message, { surfaceOp: 'append' })
      await first.w.ctx.sessions.flush(agent.session)
    })
    await s.activate()
    assert.deepEqual(await s.manager.notify(held), { status: 'held' }, 'harness: the ordinary notice was not held')
    assert.deepEqual([...await s.notices.blockers(s.managerId)].sort(), [B.noticeHeld, B.mailUnresolved].sort(), 'the arranged blockers')
    const kept = [mail('other').dedupeKey, admitted.dedupeKey, held.dedupeKey].map((key) => lastOf(s.root, key))
    await s.notices.rebind(changeOf(s.managerId, ID.to))
    const moved = lastOf(s.root, own.dedupeKey)
    assert.deepEqual([moved.sessionId, moved.sessionCreatedAt], [ID.to, CREATED_AT])
    assert.deepEqual([mail('other').dedupeKey, admitted.dedupeKey, held.dedupeKey].map((key) => lastOf(s.root, key)), kept, 'a record that must not move changed')
    assert.deepEqual(await s.notices.blockers(s.managerId), [B.noticeHeld], 'the moved mail notice still blocks the old session')
  })
  t('HT-RBD-ST-32', 'rebind → restart → idempotent', 'after rebind(manager → X) and a restart the manager still has no mail blocker (X\'s notice is read as X\'s); a second rebind with the same change appends nothing to the journal', async (t) => {
    const s = await seededWorld(t, (m) => [recordOf(mail('own'), MAIL_WORLD.state.accepted, { sessionId: m.id, sessionCreatedAt: m.createdAt })])
    await s.activate()
    const change = changeOf(s.managerId, ID.to)
    await s.notices.rebind(change)
    const once = fileState(journalFile(s.root))
    await sleep(INPROC.wait.pollMs)
    await s.notices.rebind(change)
    assertNotWritten(journalFile(s.root), once, 'the second notices.rebind')
    await s.close()
    const again = await serviceWorld(t, { root: s.root })
    await again.activate()
    assert.deepEqual(await again.notices.blockers(s.managerId), [])
    assert.equal(lastOf(s.root, mail('own').dedupeKey).sessionId, ID.to)
  })

  // ============================================================== mail-wake: the owner Stop (ST, DT)
  t('HT-RBD-ST-35', 'hand-off in flight → settled', 'a mail notice queued under an allowing policy: while the turn it started is held at the model call → mail-wake holds ' + B.mailHandoff + '; once the turn ended and the log is flushed → []', async (t) => {
    const notice = mail('handoff')
    const reached = Promise.withResolvers()
    const gate = Promise.withResolvers()
    let held = false
    const s = await serviceWorld(t, {
      onRequest: async (options) => {
        if (held || !JSON.stringify(options.messages ?? []).includes(notice.text)) return undefined
        held = true
        reached.resolve()
        await gate.promise
        return undefined
      },
    })
    s.w.defer(() => gate.resolve())
    const agent = await s.activate()
    s.manager.registerMailWakePolicy(() => true)
    assert.deepEqual(await s.manager.notify(notice), { status: 'queued', delivery: 'pending' }, 'harness: the mail hand-off was not queued')
    await reached.promise
    assert.ok((await s.mailWake.blockers(agent.id)).includes(B.mailHandoff), 'no ' + B.mailHandoff + ' while the hand-off turn runs')
    gate.resolve()
    await agent.whenIdle()
    await s.w.ctx.sessions.flush(agent.session)
    assert.equal(await s.manager.mailWakeStatus(notice.dedupeKey), 'admitted', 'harness: the mail notice was not admitted')
    assert.deepEqual(await s.mailWake.blockers(agent.id), [])
  })
  t('HT-RBD-ST-33', 'Stop locked → resumed', 'an owner Stop → mail-wake [' + B.mailStopLocked + ']; the owner\'s resume unlocks it → []', async (t) => {
    const s = await stoppedWorld(t)
    assert.equal(stopOf(s.root).locked, true, 'harness: the Stop is not locked')
    assert.deepEqual(await s.mailWake.blockers(s.agent.id), [B.mailStopLocked])
    await s.manager.resumeMailWakeAfterOwnerStop()
    assert.ok(await eventually(() => stopOf(s.root)?.locked === false), 'harness: the resume did not unlock the Stop')
    assert.deepEqual(await s.mailWake.blockers(s.agent.id), [])
  })
  /** A SeqMap of the Stop's session around its seq: `offsets` (relative to the Stop's seq) map to successor 4, 5, 6… */
  const around = (from, seq, offsets) => ({ seqs: offsets.map((d, i) => ({ successorSeq: 4 + i, source: { sessionId: from, seq: seq + d } })), turns: [] })
  for (const [row, offsets, expected] of [['the Stop\'s seq carried', [-1, 0, 1], 5], ['the Stop\'s seq not carried (floor)', [-1, 2], 4]]) {
    t('HT-RBD-DT-33', row, 'an unlocked Stop of change.from, ' + row + ' → rebind writes {sessionId: to, createdAt, seq: ' + expected + ', locked: false}', async (t) => {
      const s = await resumedWorld(t)
      const old = stopOf(s.root)
      await s.mailWake.rebind(changeOf(old.sessionId, ID.to, { seqMap: around(old.sessionId, old.seq, offsets) }))
      assert.deepEqual({ ...stopOf(s.root), kind: undefined }, { kind: undefined, sessionId: ID.to, createdAt: CREATED_AT, seq: expected, locked: false })
    })
  }
  for (const [row, arrange, from] of [
    ['a locked Stop', stoppedWorld, (stop) => stop.sessionId],
    ['another session\'s Stop', resumedWorld, () => ID.other],
  ]) {
    t('HT-RBD-DT-33', row, row + ' → mail-wake.rebind resolves and writes nothing to the journal', async (t) => {
      const s = await arrange(t)
      const before = fileState(journalFile(s.root))
      const stop = stopOf(s.root)
      await s.mailWake.rebind(changeOf(from(stop), ID.to, { seqMap: around(from(stop), stop.seq, [0]) }))
      assertNotWritten(journalFile(s.root), before, 'mail-wake.rebind of ' + row)
    })
  }
  t('HT-RBD-DT-33', 'no Stop', 'no owner Stop → mail-wake.rebind resolves and records no Stop', async (t) => {
    const s = await serviceWorld(t)
    const agent = await s.activate()
    await s.mailWake.rebind(changeOf(agent.id, ID.to))
    assert.equal(stopOf(s.root), undefined)
  })
  t('HT-RBD-ST-34', 'rebind → idempotent → restart', 'an unlocked Stop: rebind(old → X), the same change again writes nothing; a restarted service reads X\'s Stop: rebind(X → Y) moves it again', async (t) => {
    const s = await resumedWorld(t)
    const old = stopOf(s.root)
    const change = changeOf(old.sessionId, ID.to, { seqMap: around(old.sessionId, old.seq, [0]) })
    await s.mailWake.rebind(change)
    const once = fileState(journalFile(s.root))
    await sleep(INPROC.wait.pollMs)
    await s.mailWake.rebind(change)
    assertNotWritten(journalFile(s.root), once, 'the second mail-wake.rebind')
    await s.close()
    const again = await serviceWorld(t, { root: s.root })
    const seqMap = { seqs: [{ successorSeq: 2, source: { sessionId: ID.to, seq: 0 } }], turns: [] }
    await again.mailWake.rebind({ from: ID.to, to: ID.other, createdAt: CREATED_AT + 1, seqMap })
    assert.deepEqual({ ...stopOf(s.root), kind: undefined }, { kind: undefined, sessionId: ID.other, createdAt: CREATED_AT + 1, seq: 2, locked: false })
  })

  // ============================================================== HT-V2-MAILWAKE: a restart between reopen and rebind (review-2 item 5)
  /**
   * DT [row, restart]: the owner's last decision is "resumed" (an unlocked Stop of the source). A rotation publishes a
   * successor whose carried history holds the owner's Stop turn and reopens it (core's history port: quiesce,
   * publish, the slot reopens the pointer's session); then rebind (source → successor) runs in the same process, or
   * only after a restart (recovery forward). Either way the Stop afterwards equals the owner's last decision:
   * unlocked, on the successor, and no rebind-mail-stop-locked blocker (§2.10 Always / §2.8: a restart never changes
   * what the owner decided).
   */
  for (const [row, restart] of [['rebind in the same process', false], ['a restart between reopen and rebind', true]]) {
    t('HT-V2-MAILWAKE-DT-01', row, 'an owner-resumed Stop, a successor carrying the Stop turn reopened, then ' + row + ': the Stop stays unlocked (moved to the successor), no ' + B.mailStopLocked, async (t) => {
      const s = await resumedWorld(t)
      const source = { id: s.agent.id, stop: stopOf(s.root) }
      const successor = await reopenOnCopy(s, source.id)
      let after = s
      if (restart) {
        await s.close()
        after = await serviceWorld(t, { root: s.root })
        assert.equal((await after.activate()).id, successor.id, 'harness: the restart does not resume the successor')
      }
      await after.mailWake.rebind({ from: source.id, to: successor.id, createdAt: successor.createdAt, seqMap: successor.seqMap })
      const stop = stopOf(s.root)
      assert.deepEqual([stop?.sessionId, stop?.locked], [successor.id, false], 'the Stop the owner resumed is not the successor\'s unlocked Stop: ' + JSON.stringify(stop))
      assert.deepEqual(await after.mailWake.blockers(successor.id), [], 'the resumed Stop blocks as locked')
    })
  }
}
