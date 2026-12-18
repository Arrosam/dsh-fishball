/**
 * Black-box verification suite for split task F01 ("retire Fishball's local reminder engine").
 *
 * Proves against a real booted standalone DSH with fishball-core installed (no mocked core
 * behavior, isolated test homes, live FS/timer/tool/wake tracing loaded before runProfile):
 * - F01-1: Sentinel due fishball/reminders.json across startup, readiness, and crossing due
 *          timestamp -> zero FS accesses, untouched bytes/SHA-256, zero reminder timers, zero
 *          origin:'schedule' or sentinel-marker wakes enqueued or delivered.
 * - F01-2: Corrupted fishball/reminders.json across a crash restore of the same manager session +
 *          ordinary owner direct reply + historical fbr_ occurrence vs bare/mismatched/non-fbr/
 *          stamped-notice/routine replay boundaries + restored inbox (stamped pending occurrence
 *          dropped, native schedule kept, ledger-owned connector copy stripped) + an inert durable
 *          origin:'schedule' queue record + non-reminder wakes.
 *          Queue/driver-level rows for durable schedule records and restored composite copies
 *          carrying a schedule member live in wake-queue.test.mjs ("F01: ...").
 * - F01-3: Registration tracing (tool registrations by implementation source & wake driver
 *          origins), forced invocations of schedule_create/list/update/delete (both direct tool
 *          execution and scripted model turns), native DSH schedule source attribution, and
 *          manager persona check.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { FAKE_DSH, startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { sleep, until } from 'fishball-test-helpers/wait'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { NATIVE_MANAGER, bootCore, post } from './support/core-world.mjs'
import { DIRECT_REPLY_ORACLE, admitScripted, eventsOf, selectedReplies, step } from './support/direct-reply-oracle.mjs'
import { RETIRE_F01 as F } from './support/retire-reminders-constants.mjs'
import { SEAM_TARGETS, connectorTools, credentialNamesOf } from './support/targets-oracle.mjs'

const OPTIONS = Object.freeze({ timeout: F.timing.testTimeoutMs })
const sha256 = (buf) => createHash(F.storage.hashAlgorithm).update(buf).digest(F.storage.hashEncoding)

/** LIFO cleanup helper (node:test t.after runs FIFO; DSH child must stop before fake target and home removal). */
function cleanupStack(t) {
  const fns = []
  t.after(async () => {
    for (const fn of fns.splice(0).reverse()) await fn().catch(() => {})
  })
  return (fn) => fns.push(fn)
}

function makeHome(defer, prefix) {
  const home = newHome(prefix)
  defer(async () => removeHome(home, prefix))
  return home
}

function remindersFilePath(home) {
  return path.join(home, F.remindersStore.dir, F.remindersStore.file)
}

async function readQueue(h) {
  const file = await h.call('readWakeQueueFile')
  assert.ok(Array.isArray(file?.state?.global?.pending), 'expected a durable wake queue with a pending array')
  return file
}

const turns = (journal) => eventsOf(journal, DIRECT_REPLY_ORACLE.turnStart).length

function writeProbe(home) {
  const probeFile = path.join(home, F.remindersStore.dir, F.remindersStore.probeFile)
  fs.mkdirSync(path.dirname(probeFile), { recursive: true })
  fs.writeFileSync(probeFile, F.remindersStore.probeContent, F.storage.encoding)
  return probeFile
}

/** Positive control: the tracer installed in this boot records a real read of a decoy beside reminders.json. */
async function assertFsTraceLive(h, probeFile) {
  const { fsProbeAccesses } = await h.call('probeFsTrace', { filePath: probeFile })
  assert.ok(fsProbeAccesses.length > 0, 'file tracer missed the control read')
  return fsProbeAccesses.length
}

/**
 * The core timers whose firing lands within the tolerance of `dueAtMs` (an interval at any repetition
 * up to `untilMs`). A Fishball reminder timer would be armed for exactly that instant.
 */
function timersFiringNear(timers, dueAtMs, untilMs) {
  const { dueToleranceMs, intervalKind } = F.timing
  return timers.filter(({ probe, kind, at, delay }) => {
    if (probe) return false
    const period = Math.max(delay, F.timing.minTimerMs)
    for (let fireAt = at + delay; fireAt <= untilMs + dueToleranceMs; fireAt += period) {
      if (Math.abs(fireAt - dueAtMs) <= dueToleranceMs) return true
      if (kind !== intervalKind) break
    }
    return false
  })
}

// Every boot is torn down here so its trace covers disposal too. Timers are judged by F01-1's
// due-time check (the retired modules no longer exist to name in a stack); the old-store file
// trace and the queue's enqueue trace are the guards for every case.
async function stopWithTrace(h) {
  const traceFile = await h.call('captureExitTrace')
  await h.stop()
  assert.deepEqual(h.exited, { code: 0, signal: null }, 'expected clean shutdown')
  const trace = JSON.parse(fs.readFileSync(traceFile, F.storage.encoding))
  assert.deepEqual(trace.fsAccesses, [], 'no reminder access through disposal')
  assert.deepEqual(trace.wakeSources.filter((item) => item.origin === F.retiredWakeOrigin), [])
  assert.deepEqual(trace.enqueuedWakes.filter((item) => item.origin === F.retiredWakeOrigin), [])
  return trace
}

// Plant an already due Fishball occurrence in the stopped profile, independent of
// reminders.json. Its retention policy is immaterial; it must never reach main.
function seedPendingSchedule(queuePath, sessionId) {
  const state = JSON.parse(fs.readFileSync(queuePath, F.storage.encoding))
  const queue = state.global
  assert.deepEqual(queue.pending, [])
  assert.ok(Number.isSafeInteger(queue.nextSeq))
  const marker = randomUUID()
  const origin = F.retiredWakeOrigin
  const source = F.retiredWakeSource
  const summary = F.remindersStore.sentinelMarker + marker
  const occurrenceId = F.directReply.legacyPrefix + marker
  const payloadRef = { occurrenceId, reminderId: F.remindersStore.pendingTaskId }
  const timeMs = Date.now() - F.remindersStore.pastDueOffsetMs
  queue.pending.push({
    target: F.storage.mainTarget, seq: queue.nextSeq++, origin, class: F.storage.wakeClass, source,
    key: sessionId + F.remindersStore.queueKeySeparator + occurrenceId, summary, payloadRef, timeMs, dueAtMs: timeMs,
    print: sha256(JSON.stringify([origin, F.storage.wakeClass, summary, payloadRef])),
  })
  fs.writeFileSync(queuePath, JSON.stringify(state))
  const { pending } = JSON.parse(fs.readFileSync(queuePath, F.storage.encoding)).global
  assert.deepEqual(pending, queue.pending)
  return { marker, pendingBefore: pending.length }
}

function writeSentinelReminders(home, sessionId) {
  const store = F.remindersStore
  const marker = store.sentinelMarker + randomUUID()
  const now = Date.now()
  const nearDueAt = now + store.nearDueOffsetMs
  const pastDueAt = now - store.pastDueOffsetMs
  function task(id, suffix, dueAt) {
    const stamp = new Date(dueAt - store.afterSeconds * F.timing.msPerSecond).toISOString()
    return {
      sessionId, status: store.statusActive, createdAt: stamp, updatedAt: stamp,
      record: {
        id, title: id, kind: store.kindAfter, prompt: marker + suffix,
        scheduledAt: new Date(dueAt).toISOString(), afterSeconds: store.afterSeconds,
      },
    }
  }
  const pending = task(store.pendingTaskId, store.suffixPending, pastDueAt)
  pending.pending = { messageId: store.pendingOccurrenceId, occurrenceAt: pending.record.scheduledAt }
  const payload = {
    version: store.version,
    tasks: [task(store.pastTaskId, store.suffixPast, pastDueAt), task(store.nearTaskId, store.suffixNear, nearDueAt), pending],
  }
  const filePath = remindersFilePath(home)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const raw = Buffer.from(JSON.stringify(payload, null, 2) + '\n', F.storage.encoding)
  fs.writeFileSync(filePath, raw)
  return { filePath, raw, checksum: sha256(raw), nearDueAt, marker }
}

async function openManager(h) {
  const opened = await post(h, F.route.session)
  assert.ok(opened.status >= F.route.okMin && opened.status < F.route.okMax, opened.text)
  const { sessionId, directReply } = opened.json
  assert.ok(sessionId, 'manager sessionId must be returned')
  return { sessionId, directReply }
}

/** Admits one input under its own message id (the historical id is what the oracle recognises). */
const admitWithId = (h, sessionId, { id, source, text, scripts }) =>
  admitScripted(h, sessionId, scripts, () => h.call('steerMessage', { sessionId, id, source, text }))

/** A non-reminder plugin wake through the real queue, delivered to the manager (scripted reply). */
async function deliverPluginWake(h, sessionId) {
  const LC = F.legacyConnector
  await h.call('queue', { sessionId, scripts: [step(LC.wakeNoticeReply)] })
  const receipt = await h.call('managerNotify', { pluginId: LC.wakeNoticePlugin, dedupeKey: LC.wakeNoticeKey, text: LC.wakeNoticeText, wake: true })
  assert.equal(receipt.status, LC.wakeQueuedStatus, 'non-reminder plugin wake must queue')
  const delivered = await until(async () => {
    const events = await h.call('logEvents', { sessionId })
    return events.some((event) => event.type === F.directReply.userMessage && JSON.stringify(event.data).includes(LC.wakeNoticeText))
  }, F.timing.settleWaitMs, F.timing.pollMs)
  assert.ok(delivered, 'non-reminder plugin wake must be delivered')
  await h.call('idle', { sessionId })
  return receipt
}

/** Calls each name once through the manager's real tool executor; each must fail (no handler exists). */
async function forceCalls(h, sessionId, names) {
  const outcomes = await h.call('executeManagerTools', { sessionId, calls: names.map((name) => ({ name, args: F.forcedCalls.args[name] })) })
  assert.deepEqual(outcomes.map(({ name }) => name), names)
  for (const outcome of outcomes) assert.equal(outcome.isError, true, 'forced execution of ' + outcome.name + ' must fail')
  return outcomes
}

async function connectFakeTarget(h, fake) {
  const added = await h.call('targetAction', { op: F.legacyConnector.connectOp, args: [fake.url()] })
  assert.equal(added.ok, true, 'add fake target failed: ' + JSON.stringify(added))
  const list = await h.call('targets')
  const view = list.targets.find((item) => item.targetId === added.targetId)
  const entry = fake.addEntry()
  await h.call('credSet', { ref: credentialNamesOf(view).tokenRef, value: entry.secret })
  let current
  const ok = await until(async () => {
    const latest = await h.call('targets')
    current = latest.targets.find((item) => item.targetId === added.targetId)
    return current?.state === SEAM_TARGETS.state.connected && current?.name !== null
  }, F.timing.settleWaitMs, F.timing.pollMs)
  assert.ok(ok, 'fake target never reached connected state: ' + JSON.stringify(current))
  return { fake, targetId: added.targetId, view: current }
}

function makeConnectorEvent(eventId, text) {
  const payload = { text, images: [] }
  return {
    type: K1.EVENT_TYPE.message,
    eventId,
    mailboxGeneration: FAKE_DSH.generation,
    sequence: F.legacyConnector.firstSequence,
    at: Date.now(),
    sourceSessionId: null,
    correlationId: null,
    payload,
    payloadDigest: sha256(Buffer.from(JSON.stringify(payload), F.storage.encoding)),
  }
}

test('F01-1: sentinel due fishball/reminders.json has zero FS accesses, untouched bytes, no reminder timers, and no schedule wakes across due time', OPTIONS, async (t) => {
  const defer = cleanupStack(t)
  const home = makeHome(defer, F.homePrefix.f01_1)
  const { quietWindowSeconds, msPerSecond, crossDueWaitMs } = F.timing
  const config = { extension: F.extensionPath, profileConfig: { ...NATIVE_MANAGER, wake: { quietWindowSeconds } } }
  const seed = await bootCore(home, config)
  defer(() => seed.stop())
  const { sessionId } = await openManager(seed)
  await seed.stop()
  const sentinel = writeSentinelReminders(home, sessionId)
  const probeFile = writeProbe(home)
  const h = await bootCore(home, config)
  defer(() => h.stop())
  assert.equal((await openManager(h)).sessionId, sessionId)
  const startup = await h.call('traceSnapshot', { sessionId })
  assert.equal(startup.remindersPath, sentinel.filePath)
  assert.deepEqual(startup.fsAccesses, [])

  async function idleState() {
    await h.call('idle', { sessionId })
    const queue = (await readQueue(h)).state.global
    const journal = await h.call('logEvents', { sessionId })
    const requests = await h.call('requests', { sessionId })
    assert.deepEqual(queue.pending, [])
    assert.equal(Object.hasOwn(queue.migration?.sources ?? {}, F.retiredMigrationSource), false)
    assert.deepEqual(await h.call('managerInboxIds'), [])
    assert.equal(turns(journal), 0)
    assert.equal(JSON.stringify([journal, requests, queue]).includes(sentinel.marker), false)
    return { at: Date.now(), pending: queue.pending.length, turns: turns(journal), requests: requests.length }
  }

  // A slow startup must fail rather than silently skip the due boundary.
  const before = await idleState()
  const due = sentinel.nearDueAt
  const quietEnds = due + quietWindowSeconds * msPerSecond
  assert.ok(before.at < due, 'manager must be idle before the sentinel is due')
  await sleep(quietEnds - before.at + crossDueWaitMs)
  assert.ok(Date.now() > quietEnds)
  const after = await idleState()
  // Timers armed up to here are the window the sentinel crossed; later ones belong to the controls.
  const crossed = (await h.call('traceSnapshot', { sessionId })).coreTimers
  await assertFsTraceLive(h, probeFile)
  // Positive control: a plugin wake makes core's own queue driver arm its quiet-window timer.
  await deliverPluginWake(h, sessionId)
  const snapshot = await stopWithTrace(h)
  assert.ok(snapshot.coreTimers.some((item) => item.probe), 'timer tracer missed the control timer')
  assert.ok(snapshot.coreTimersFired.some((item) => item.probe), 'timer tracer missed the control firing')
  assert.ok(snapshot.coreTimers.slice(crossed.length).some((item) => !item.probe), 'timer tracer missed core\'s own quiet-window timer')
  // No core timer was armed for the near-due record's instant (the retired engine's own timer).
  const nearDue = timersFiringNear(crossed, due, after.at)
  assert.deepEqual(nearDue, [], 'a core timer fires at the sentinel due time')
  assert.equal(JSON.stringify(snapshot.enqueuedWakes).includes(sentinel.marker), false)
  const bytesAfter = fs.readFileSync(sentinel.filePath)
  const checksumAfter = sha256(bytesAfter)
  assert.equal(checksumAfter, sentinel.checksum)
  assert.ok(bytesAfter.equals(sentinel.raw))
  t.diagnostic(JSON.stringify({
    case: 'F01-1', sessionId, marker: sentinel.marker, before, due, quietEnds, after, exit: h.exited,
    remindersFsAccesses: snapshot.fsAccesses.length, probeFsAccesses: snapshot.fsProbeAccesses.length,
    checksumBefore: sentinel.checksum, checksumAfter,
    timerProbeFired: snapshot.coreTimersFired.filter((item) => item.probe).length,
    coreTimersAcrossDue: crossed.length, coreTimersNearDue: nearDue.length,
    coreTimersWithControls: snapshot.coreTimers.filter((item) => !item.probe).length,
    coreTimerDelays: [...new Set(snapshot.coreTimers.filter((item) => !item.probe).map((item) => item.kind + ':' + item.delay))],
    enqueuedScheduleWakes: snapshot.enqueuedWakes.filter((item) => item.origin === F.retiredWakeOrigin).length,
  }))
})

test('F01-2: corrupted fishball/reminders.json survives restore cleanly; owner direct reply, historical fbr_ replay boundaries, and connector legacy copy cleanup stay intact', OPTIONS, async (t) => {
  const DR = F.directReply
  const LC = F.legacyConnector
  const defer = cleanupStack(t)
  const home = makeHome(defer, F.homePrefix.f01_2)
  const coreConfig = { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0, classes: { [K1.EVENT_TYPE.message]: LC.wakeClassWake } } }

  // ---- Boot A: establish manager session, direct-reply history, and connector ledger state ----
  const fake = await startFakeDsh({ name: F.legacyConnector.targetName, tools: connectorTools(K1.TOOLS) })
  defer(() => fake.stop())
  const bootA = await bootCore(home, { extension: F.extensionPath, profileConfig: coreConfig })
  let bootAStopped = false
  defer(async () => { if (!bootAStopped) await bootA.stop() })

  const { sessionId, directReply } = await openManager(bootA)

  // Initial ordinary owner turn establishes introduced conversation.
  await bootA.call('turn', { sessionId, text: DR.ownerPromptBeforeRestart, scripts: [step(DR.ownerReplyBeforeRestart)] })

  // Historical pre-queue Fishball reminder occurrence (must be recognized as reportable without loading any reminder engine).
  await admitWithId(bootA, sessionId, {
    id: DR.historicalOccurrenceId,
    source: { kind: DR.scheduleKind, [DR.occurrenceField]: DR.historicalOccurrenceId },
    text: DR.historicalOccurrencePrompt,
    scripts: [step(DR.historicalOccurrenceReply)],
  })

  // Negative boundaries: bare native {kind:'schedule'} change notice, mismatched stamp, non-fbr_ id, and routine heartbeat notice.
  await admitWithId(bootA, sessionId, {
    id: DR.bareScheduleId,
    source: { kind: DR.scheduleKind },
    text: DR.bareSchedulePrompt,
    scripts: [step(DR.bareScheduleReply)],
  })
  await admitWithId(bootA, sessionId, {
    id: DR.mismatchedOccurrenceId,
    source: { kind: DR.scheduleKind, [DR.occurrenceField]: DR.mismatchedOccurrenceStamp },
    text: DR.mismatchedPrompt,
    scripts: [step(DR.mismatchedReply)],
  })
  await admitWithId(bootA, sessionId, {
    id: DR.nonPrefixId,
    source: { kind: DR.scheduleKind, [DR.occurrenceField]: DR.nonPrefixId },
    text: DR.nonPrefixPrompt,
    scripts: [step(DR.nonPrefixReply)],
  })
  // An ordinary plugin input is never a reminder occurrence, even with the private stamp copied onto it.
  await admitWithId(bootA, sessionId, {
    id: DR.stampedNoticeId,
    source: { kind: DR.noticeKind, form: DR.noticeForm, pluginId: DR.stampedNoticePlugin, [DR.occurrenceField]: DR.stampedNoticeId },
    text: DR.stampedNoticePrompt,
    scripts: [step(DR.stampedNoticeReply)],
  })
  await admitWithId(bootA, sessionId, {
    id: DR.routineId,
    source: { kind: DR.noticeKind, form: DR.noticeForm, pluginId: DR.heartbeatPlugin },
    text: DR.routinePrompt,
    scripts: [step(DR.routineReply)],
  })

  const journalBeforeRestart = await bootA.call('logEvents', { sessionId })
  const expectedBeforeRestart = [[DR.ownerReplyBeforeRestart], [DR.historicalOccurrenceReply]]
  assert.deepEqual(
    selectedReplies(journalBeforeRestart),
    expectedBeforeRestart,
    'only owner turn and valid historical fbr_ occurrence should qualify for direct reply before restart (not bare, mismatched, non-fbr, stamped-notice or routine inputs)',
  )

  // Deliver one real connector event so the real connector ledger owns its key, then stage a stale legacy inbox copy.
  const { targetId } = await connectFakeTarget(bootA, fake)
  await bootA.call('queue', { sessionId, scripts: [step(LC.eventReply)] })
  await fake.enqueue(makeConnectorEvent(LC.eventId, LC.eventText))
  const gotEvent = await until(async () => {
    const events = await bootA.call('logEvents', { sessionId })
    return events.some((event) => event.type === DR.userMessage && JSON.stringify(event.data).includes(LC.eventText))
  }, F.timing.settleWaitMs, F.timing.pollMs)
  assert.ok(gotEvent, 'connector event must be admitted into manager session')
  await bootA.call('idle', { sessionId })

  const eventsAfterConn = await bootA.call('logEvents', { sessionId })
  const connUserMsg = eventsAfterConn.find((event) => event.type === DR.userMessage && JSON.stringify(event.data).includes(LC.eventText))
  const connItem = connUserMsg?.data?.source?.items?.find((item) => item.origin === WAKE_ORIGIN.connector)
  assert.ok(connItem?.key, 'connector wake item key must be recorded in session log')

  const staged = await bootA.call('stageConnectorLegacyCopy', {
    sessionId,
    key: connItem.key,
    eventId: LC.eventId,
    targetId,
    type: K1.EVENT_TYPE.message,
    text: LC.staleCopyText,
  })
  assert.ok(staged.inboxAfterStage.includes(staged.legacyId), 'precondition: stale connector legacy copy must be in inbox before restart')

  // Never-admitted schedule messages in the restored inbox: a stamped pre-queue Fishball
  // occurrence (dropped from the stamp alone, the corrupt store never opened) beside a native one (kept).
  const pendingIds = [DR.pendingStampedId, DR.pendingNativeId]
  const pendingInbox = await bootA.call('stagePending', {
    sessionId,
    messages: [
      { id: DR.pendingStampedId, source: { kind: DR.scheduleKind, [DR.occurrenceField]: DR.pendingStampedId }, text: DR.pendingStampedPrompt },
      { id: DR.pendingNativeId, source: { kind: DR.scheduleKind }, text: DR.pendingNativePrompt },
    ],
  })
  assert.deepEqual(pendingInbox.filter((id) => pendingIds.includes(id)), pendingIds, 'precondition: both schedule messages pending before restart')

  const { path: queuePath } = await readQueue(bootA)
  const turnsBefore = turns(await bootA.call('logEvents', { sessionId }))
  // A crash, not an orderly stop: only then does DSH restore the never-admitted inbox (an orderly
  // stop left it empty, which would make every restored-inbox check below vacuous).
  await bootA.kill()
  bootAStopped = true
  const { marker: pendingMarker, pendingBefore } = seedPendingSchedule(queuePath, sessionId)
  const probeFile = writeProbe(home)

  // ---- Plant corrupted invalid bytes at <profileHome>/fishball/reminders.json while stopped ----
  const corruptPath = remindersFilePath(home)
  fs.mkdirSync(path.dirname(corruptPath), { recursive: true })
  const corruptBefore = Buffer.from(F.remindersStore.corruptBytes)
  const corruptChecksumBefore = sha256(corruptBefore)
  fs.writeFileSync(corruptPath, corruptBefore)

  // ---- Boot B: restore session with corrupted reminders.json and live FS tracing ----
  const bootB = await bootCore(home, { extension: F.extensionPath, profileConfig: coreConfig })
  defer(() => bootB.stop())

  const restored = await openManager(bootB)
  assert.equal(restored.sessionId, sessionId, 'restore must preserve the exact manager sessionId')
  assert.deepEqual(restored.directReply, directReply, 'direct-reply rollout boundary must survive restore')

  // Connector legacy copy cleanup (removeLegacyCopies) must still strip the ledger-owned legacy copy.
  const liveInboxAfterRestore = await bootB.call('liveInboxIds', { sessionId })
  await sleep(F.timing.crossDueWaitMs)
  const restoredLog = await bootB.call('logEvents', { sessionId })
  const pendingAfter = (await readQueue(bootB)).state.global.pending.length
  const markerDelivered = JSON.stringify(restoredLog).includes(pendingMarker)
  t.diagnostic(JSON.stringify({ pendingMarker, turnsBefore, turnsRestored: turns(restoredLog), pendingBefore, pendingAfter, markerDelivered }))
  assert.equal(markerDelivered, false, 'pre-existing reminder reached the restored session')
  assert.equal(turns(restoredLog), turnsBefore, 'recovery started an unsolicited turn')
  assert.equal(liveInboxAfterRestore.includes(staged.legacyId), false, 'removeLegacyCopies must strip stale connector copy from restored inbox')
  assert.deepEqual(liveInboxAfterRestore.filter((id) => pendingIds.includes(id)), [DR.pendingNativeId], 'restored inbox: stamped occurrence removed, native schedule kept: ' + JSON.stringify(liveInboxAfterRestore))
  const restoreTrace = await bootB.call('traceSnapshot', { sessionId })
  assert.deepEqual(restoreTrace.fsAccesses, [], 'inbox recovery consulted the old store')

  // Send ordinary owner input after restore -> normal direct reply.
  await bootB.call('turn', { sessionId, text: DR.ownerPrompt, scripts: [step(DR.ownerReply)] })
  const ownerLog = await bootB.call('logEvents', { sessionId })
  assert.equal(turns(ownerLog), turnsBefore + 1)
  assert.deepEqual(selectedReplies(ownerLog).at(-1), [DR.ownerReply])

  // A fresh bare {kind:'schedule'} notice after restore must still never be promoted as a due reminder.
  await admitWithId(bootB, sessionId, {
    id: DR.bareScheduleId + DR.bareAfterSuffix,
    source: { kind: DR.scheduleKind },
    text: DR.bareSchedulePrompt + DR.bareAfterPromptSuffix,
    scripts: [step(DR.bareScheduleReply)],
  })

  // Non-reminder wake source (plugin notice) must still queue and deliver normally after restore.
  const receipt = await deliverPluginWake(bootB, sessionId)

  const journalAfterRestore = await bootB.call('logEvents', { sessionId })
  const admittedText = JSON.stringify(eventsOf(journalAfterRestore, DR.userMessage))
  assert.equal(admittedText.includes(DR.pendingStampedPrompt), false, 'removed stamped occurrence was admitted after restore')
  assert.equal(admittedText.includes(DR.pendingNativePrompt), true, 'kept native schedule never reached the manager')
  assert.equal(JSON.stringify(journalAfterRestore).includes(pendingMarker), false)
  assert.equal(JSON.stringify(await bootB.call('requests', { sessionId })).includes(pendingMarker), false)
  assert.equal(
    eventsOf(journalAfterRestore, DR.userMessage).some((event) => event.data?.id === staged.legacyId || JSON.stringify(event.data).includes(LC.staleCopyText)),
    false,
    'stripped stale connector legacy copy must never be admitted as a user message after restore',
  )
  assert.deepEqual(
    selectedReplies(journalAfterRestore),
    [...expectedBeforeRestart, [LC.eventReply], [DR.ownerReply]],
    'restored replies must keep historical fbr_ occurrence, connector event, and new owner direct reply, and exclude bare/mismatched/non-fbr/routine/plugin inputs',
  )

  // Zero FS accesses to corrupted fishball/reminders.json, bytes and SHA-256 completely intact.
  const pendingFinal = (await readQueue(bootB)).state.global.pending.length
  const probeReads = await assertFsTraceLive(bootB, probeFile)
  const snapshotB = await stopWithTrace(bootB)
  assert.ok(snapshotB.enqueuedWakes.some(({ origin }) => origin === WAKE_ORIGIN.plugin), 'queue trace missed positive control')
  const corruptAfter = fs.readFileSync(corruptPath)
  assert.deepEqual(snapshotB.fsAccesses, [], 'expected zero FS reads/writes/repairs on corrupted reminders.json: ' + JSON.stringify(snapshotB.fsAccesses))
  assert.equal(sha256(corruptAfter), corruptChecksumBefore, 'corrupted reminders.json checksum changed')
  assert.ok(corruptAfter.equals(corruptBefore), 'corrupted reminders.json bytes were modified or repaired')
  t.diagnostic(JSON.stringify({
    case: 'F01-2',
    sessionId, ownerReply: selectedReplies(ownerLog).at(-1), ownerTurns: turns(ownerLog), pendingFinal,
    wakeStatus: receipt.status, exit: bootB.exited,
    remindersFsAccesses: snapshotB.fsAccesses.length, probeFsAccesses: probeReads,
    corruptBytesLength: corruptAfter.length,
    checksumBefore: corruptChecksumBefore,
    checksumAfter: sha256(corruptAfter),
    restoredSessionId: restored.sessionId,
    legacyCopyStripped: !liveInboxAfterRestore.includes(staged.legacyId),
    restoredInbox: liveInboxAfterRestore,
    selectedRepliesCount: selectedReplies(journalAfterRestore).length,
  }))
})

test('F01-3: zero Fishball schedule tool or wake-source registrations, forced calls fail with zero side effects, and persona omits schedule_create', OPTIONS, async (t) => {
  const defer = cleanupStack(t)
  const home = makeHome(defer, F.homePrefix.f01_3)
  const h = await bootCore(home, {
    extension: F.extensionPath,
    profileConfig: { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0 } },
  })
  defer(() => h.stop())

  const { sessionId } = await openManager(h)
  const [initialRequest] = await h.call('turn', { sessionId, scripts: [step(F.directReply.readyReply)] })
  const snapshotBeforeForced = await h.call('traceSnapshot', { sessionId })
  const queueState = await readQueue(h)

  // 1. Tool registration tracing (name + implementation source). Native DSH may later offer main
  // same-named schedule tools (F06); F01 is about Fishball core's own implementations only.
  const retiredSet = new Set(F.retiredTools)
  const registrarsOf = (snapshot, name) => snapshot.toolRegistrations.filter((entry) => entry.name === name)
  const fishballRetired = (snapshot) => snapshot.toolRegistrations.filter((entry) => entry.fromFishballCore && retiredSet.has(entry.name))
  assert.deepEqual(fishballRetired(snapshotBeforeForced), [], 'Fishball core must register zero retired reminder tools')
  for (const name of F.retiredTools) {
    const visible = [snapshotBeforeForced.managerTools, snapshotBeforeForced.globalTools, initialRequest.tools].some((list) => list.includes(name))
    const registrars = registrarsOf(snapshotBeforeForced, name)
    // A visible same-named tool must have an implementing source, and that source is never Fishball core.
    if (visible) assert.ok(registrars.length > 0 && registrars.every((entry) => !entry.fromFishballCore), name + ' visible without a non-Fishball implementation')
  }
  // The names with no implementation at all in this profile. Fishball-only names must be among them
  // whatever DSH mounts; with the default profile (DSH's schedule tools row off) all four are.
  const unregistered = F.retiredTools.filter((name) => registrarsOf(snapshotBeforeForced, name).length === 0)
  for (const name of F.fishballOnlyRetiredTools) assert.ok(unregistered.includes(name), 'Fishball-only tool has an implementation: ' + name)
  for (const coreTool of F.expectedCoreTools) {
    assert.ok(
      snapshotBeforeForced.toolRegistrations.some((entry) => entry.name === coreTool && entry.fromFishballCore),
      'expected live Fishball core tool registration: ' + coreTool,
    )
    assert.ok(snapshotBeforeForced.managerTools.includes(coreTool), 'manager must still expose ' + coreTool)
  }
  // Native DSH schedule service may be present in the profile without exposing Fishball or unrestricted schedule tools.
  assert.equal(snapshotBeforeForced.nativeScheduleServicePresent, true, 'native DSH schedule service should remain present')

  // 2. Wake source registration tracing on Fishball's wake driver.
  const registeredOrigins = snapshotBeforeForced.wakeSources.map((entry) => entry.origin)
  assert.equal(registeredOrigins.includes(F.retiredWakeOrigin), false, 'origin:schedule must not be registered on wake driver')
  assert.equal(registeredOrigins.includes(F.retiredMailWakeOrigin), false, 'origin:mail must not be registered on wake driver (F02)')
  for (const expectedOrigin of F.expectedWakeOrigins) {
    assert.ok(registeredOrigins.includes(expectedOrigin), 'expected wake origin still registered: ' + expectedOrigin)
  }
  assert.equal(
    Object.hasOwn(queueState?.state?.global?.migration?.sources ?? {}, F.retiredMigrationSource),
    false,
    'wake queue migration must not contain schedule-occurrences',
  )

  // 3a. Force-invoke every unimplemented retired name through the manager's real tool executor: no
  // handler runs, so the call fails. (A native same-named tool, when mounted, is DSH's and out of F01.)
  const directOutcomes = await forceCalls(h, sessionId, unregistered)

  // 3b. Force-invoke the same names from scripted model turns.
  const modelErrors = []
  for (const name of unregistered) {
    const turnRequests = await h.call('turn', {
      sessionId,
      scripts: [[{ tool: name, args: F.forcedCalls.args[name] }], step(F.forcedCalls.recoveryText)],
    })
    assert.equal(turnRequests.length, 2, 'forced model tool call for ' + name + ' must return an error tool result and recover')
    const toolMessages = turnRequests[1].last.filter((msg) => msg.role === F.forcedCalls.toolRole)
    assert.ok(toolMessages.some((msg) => msg.isError), 'forced model call to ' + name + ' must yield isError tool result')
    modelErrors.push(name)
  }

  // Verify zero side effects and zero reminders.json creation or FS access after all forced calls.
  const persona = await h.call('readPersonaExports')
  const snapshotAfterForced = await stopWithTrace(h)
  assert.deepEqual(fishballRetired(snapshotAfterForced), [])
  assert.deepEqual(snapshotAfterForced.fsAccesses, [], 'forced schedule calls must never access reminders.json')
  assert.equal(fs.existsSync(remindersFilePath(home)), false, 'forced schedule calls must never create fishball/reminders.json')
  assert.deepEqual(snapshotAfterForced.enqueuedWakes.filter((item) => item.origin === F.retiredWakeOrigin), [], 'forced calls must enqueue zero schedule wakes')

  // 4. Manager persona and live system prompt must not recommend schedule_create or any retired reminder tool.
  for (const name of F.retiredTools) {
    // P01: own_schedule_create/list/view/edit are V3 tools; match only the retired stock names as exact tokens.
    const retired = new RegExp('(?<!own_)\\b' + name + '\\b')
    assert.equal(retired.test(persona.role), false, 'PERSONA_ROLE must not mention retired ' + name)
    assert.equal(retired.test(persona.firstOwnerContext), false, 'FIRST_OWNER_CONTEXT must not mention retired ' + name)
    assert.equal(retired.test(initialRequest.system), false, 'live manager system prompt must not mention retired ' + name)
  }
  for (const line of F.retiredPersonaLines) {
    for (const text of [persona.role, persona.firstOwnerContext, initialRequest.system]) assert.doesNotMatch(text, line)
  }
  t.diagnostic(JSON.stringify({
    case: 'F01-3',
    fishballCoreRegisteredTools: snapshotBeforeForced.toolRegistrations.filter((e) => e.fromFishballCore).map((e) => e.name),
    managerTools: snapshotBeforeForced.managerTools,
    nativeScheduleServicePresent: snapshotBeforeForced.nativeScheduleServicePresent,
    registeredWakeOrigins: registeredOrigins,
    unregistered, directOutcomes, modelErrors,
    remindersFsAccesses: snapshotAfterForced.fsAccesses.length,
  }))
})

test('F01-3 (source attribution): when native DSH schedule tools plugin is explicitly mounted, registrations attribute to native DSH and never Fishball core', OPTIONS, async (t) => {
  const defer = cleanupStack(t)
  const home = makeHome(defer, F.homePrefix.f01_3Native)
  const h = await bootCore(home, {
    extension: F.extensionPath,
    profileConfig: { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0 } },
    overlay: [{ insert: [{ id: F.nativeSchedule.overlayRowId, name: F.nativeSchedule.toolsPlugin }] }],
  })
  defer(() => h.stop())

  const { sessionId } = await openManager(h)
  const snapshot = await h.call('traceSnapshot', { sessionId })
  const scheduleRegs = snapshot.toolRegistrations.filter((entry) => entry.name?.startsWith(F.scheduleToolPrefix))

  // Every schedule_* registration comes strictly from DSH's native schedule tools plugin, never Fishball core.
  for (const name of F.nativeSchedule.toolNames) {
    assert.ok(scheduleRegs.some((e) => e.name === name), 'missing native positive control: ' + name)
  }
  for (const entry of scheduleRegs) {
    assert.equal(entry.fromFishballCore, false, 'schedule tool must not come from Fishball core: ' + JSON.stringify(entry))
    assert.equal(entry.fromNativeDshSchedule, true, 'schedule tool must be attributed to native DSH schedule plugin: ' + JSON.stringify(entry))
  }
  // Fishball-only retired tool names (schedule_update, schedule_delete) are never registered even when native DSH schedule tools are present.
  for (const fishballOnly of F.fishballOnlyRetiredTools) {
    assert.equal(scheduleRegs.some((entry) => entry.name === fishballOnly), false, 'retired Fishball-only tool must stay absent: ' + fishballOnly)
  }
  // With native tools mounted, forcing the Fishball-only names still reaches no handler.
  const fishballOnlyOutcomes = await forceCalls(h, sessionId, F.fishballOnlyRetiredTools)
  const after = await h.call('traceSnapshot', { sessionId })
  // Fishball's wake driver still registers zero origin:'schedule' wake sources and performs zero reminders.json FS access.
  assert.equal(after.wakeSources.some((entry) => entry.origin === F.retiredWakeOrigin), false, 'wake driver must still exclude origin:schedule')
  assert.deepEqual(after.fsAccesses, [], 'expected zero FS accesses to reminders.json')
  assert.deepEqual(after.enqueuedWakes.filter((item) => item.origin === F.retiredWakeOrigin), [])
  t.diagnostic(JSON.stringify({
    case: 'F01-3-native-attribution',
    scheduleRegistrations: scheduleRegs.map((e) => ({ name: e.name, fromFishballCore: e.fromFishballCore, fromNativeDshSchedule: e.fromNativeDshSchedule })),
    registeredWakeOrigins: after.wakeSources.map((e) => e.origin),
    fishballOnlyOutcomes,
    remindersFsAccesses: after.fsAccesses.length,
  }))
})
