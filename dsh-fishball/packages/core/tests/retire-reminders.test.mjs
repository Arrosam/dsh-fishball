/**
 * Black-box verification suite for split task F01 ("retire Fishball's local reminder engine").
 *
 * Proves against a real booted standalone DSH with fishball-core installed (no mocked core
 * behavior, isolated test homes, live FS/timer/tool/wake tracing loaded before runProfile):
 * - F01-1: Sentinel due fishball/reminders.json across startup, readiness, and crossing due
 *          timestamp -> zero FS accesses, untouched bytes/SHA-256, zero reminder timers, zero
 *          origin:'schedule' or sentinel-marker wakes enqueued or delivered.
 * - F01-2: Corrupted fishball/reminders.json across session restore + ordinary owner direct
 *          reply + historical fbr_ occurrence vs bare/mismatched/non-fbr/routine replay
 *          boundaries + connector legacy copy cleanup (removeLegacyCopies) and non-reminder wakes.
 * - F01-3: Registration tracing (tool registrations by implementation source & wake driver
 *          origins), forced invocations of schedule_create/list/update/delete (both direct tool
 *          execution and scripted model turns), native DSH schedule source attribution, and
 *          manager persona check.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { FAKE_DSH, startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { sleep, until } from 'fishball-test-helpers/wait'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { NATIVE_MANAGER, bootCore, post } from './support/core-world.mjs'
import { RETIRE_F01 as F } from './support/retire-reminders-constants.mjs'
import { SEAM_TARGETS, connectorTools, credentialNamesOf } from './support/targets-oracle.mjs'

const OPTIONS = Object.freeze({ timeout: F.timing.testTimeoutMs })
const step = (...texts) => texts.map((text) => ({ text }))
const sha256 = (buf) => createHash(F.storage.hashAlgorithm).update(buf).digest(F.storage.hashEncoding)
const eventsOf = (journal, type) => journal.filter((event) => event.type === type)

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

function writeSentinelReminders(home) {
  const now = Date.now()
  const stamp = new Date(now - F.remindersStore.createdOffsetMs).toISOString()
  const pastDueAt = new Date(now - F.remindersStore.pastDueOffsetMs).toISOString()
  const nearDueAt = now + F.remindersStore.nearDueOffsetMs
  const nearDueIso = new Date(nearDueAt).toISOString()
  const payload = {
    version: F.remindersStore.version,
    tasks: [
      {
        sessionId: F.remindersStore.sentinelSessionId,
        status: F.remindersStore.statusActive,
        createdAt: stamp,
        updatedAt: stamp,
        record: {
          id: F.remindersStore.pastTaskId,
          kind: F.remindersStore.kindAfter,
          title: F.remindersStore.pastTaskId,
          prompt: F.remindersStore.sentinelMarker + F.remindersStore.suffixPast,
          scheduledAt: pastDueAt,
          afterSeconds: F.remindersStore.afterSeconds,
        },
      },
      {
        sessionId: F.remindersStore.sentinelSessionId,
        status: F.remindersStore.statusActive,
        createdAt: stamp,
        updatedAt: stamp,
        record: {
          id: F.remindersStore.nearTaskId,
          kind: F.remindersStore.kindAfter,
          title: F.remindersStore.nearTaskId,
          prompt: F.remindersStore.sentinelMarker + F.remindersStore.suffixNear,
          scheduledAt: nearDueIso,
          afterSeconds: F.remindersStore.afterSeconds,
        },
      },
      {
        sessionId: F.remindersStore.sentinelSessionId,
        status: F.remindersStore.statusActive,
        createdAt: stamp,
        updatedAt: stamp,
        record: {
          id: F.remindersStore.pendingTaskId,
          kind: F.remindersStore.kindAfter,
          title: F.remindersStore.pendingTaskId,
          prompt: F.remindersStore.sentinelMarker + F.remindersStore.suffixPending,
          scheduledAt: pastDueAt,
          afterSeconds: F.remindersStore.afterSeconds,
        },
        pending: {
          messageId: F.remindersStore.pendingOccurrenceId,
          occurrenceAt: pastDueAt,
        },
      },
    ],
  }
  const filePath = remindersFilePath(home)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const raw = Buffer.from(JSON.stringify(payload, null, 2) + '\n', F.storage.encoding)
  fs.writeFileSync(filePath, raw)
  return { filePath, raw, checksum: sha256(raw), nearDueAt }
}

function selectedReplies(journal) {
  const DR = F.directReply
  return eventsOf(journal, DR.marker).map(({ seq, data: { turn, assistantSeq } }) => {
    const ended = eventsOf(journal, DR.turnEnd).find((event) => event.data.turn === turn)
    assert.equal(ended?.data.reason.kind, DR.completed, 'only completed turns can have a direct-reply marker')
    const terminal = eventsOf(journal, DR.assistant).filter((event) => event.data.turn === turn).at(-1)
    assert.ok(assistantSeq === terminal?.seq && assistantSeq < ended.seq && ended.seq < seq, 'marker must follow turn completion and point to terminal step')
    return terminal.data.message.content.filter(({ type }) => type === DR.textBlockType).map(({ text }) => text)
  })
}

async function openManager(h) {
  const opened = await post(h, F.route.session)
  assert.ok(opened.status >= F.route.okMin && opened.status < F.route.okMax, opened.text)
  const { sessionId, directReply } = opened.json
  assert.ok(sessionId, 'manager sessionId must be returned')
  return { sessionId, directReply }
}

async function admitWithId(h, sessionId, { id, source, text, scripts }) {
  const before = (await h.call('requests', { sessionId })).length
  await h.call('queue', { sessionId, scripts })
  await h.call('steerMessage', { sessionId, id, source, text })
  await h.call('idle', { sessionId })
  const requests = await h.call('requests', { sessionId, from: before })
  assert.ok(requests.length > 0, 'admitted input must trigger a model turn: ' + text)
  return requests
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
    sequence: 1,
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
  const sentinel = writeSentinelReminders(home)
  const probeFile = path.join(home, F.remindersStore.dir, F.remindersStore.probeFile)
  fs.writeFileSync(probeFile, F.remindersStore.probeContent, F.storage.encoding)

  const h = await bootCore(home, {
    extension: F.extensionPath,
    profileConfig: { ...NATIVE_MANAGER, wake: { quietWindowSeconds: 0 } },
  })
  defer(() => h.stop())

  const { sessionId } = await openManager(h)
  const queueBefore = await h.call('readWakeQueueFile')

  // Cross well past the near-future sentinel due timestamp.
  const remainingMs = Math.max(0, sentinel.nearDueAt - Date.now())
  await sleep(remainingMs + F.timing.crossDueWaitMs)
  await h.call('idle', { sessionId })

  const snapshot = await h.call('traceSnapshot', { sessionId })
  const queueAfter = await h.call('readWakeQueueFile')
  const inboxAfter = await h.call('managerInboxIds')
  const journalAfter = await h.call('logEvents', { sessionId })
  const requestsAfter = await h.call('requests', { sessionId })
  const bytesAfter = fs.readFileSync(sentinel.filePath)
  const checksumAfter = sha256(bytesAfter)

  // Confirm sentinel was planted at the exact profileHome path core would use.
  assert.equal(snapshot.remindersPath, sentinel.filePath, 'sentinel must live at profileHome/fishball/reminders.json')

  // 1. Zero filesystem accesses to fishball/reminders.json and identical bytes/checksum.
  assert.deepEqual(snapshot.fsAccesses, [], 'expected zero FS accesses to reminders.json: ' + JSON.stringify(snapshot.fsAccesses))
  assert.equal(checksumAfter, sentinel.checksum, 'reminders.json SHA-256 checksum changed')
  assert.ok(bytesAfter.equals(sentinel.raw), 'reminders.json bytes changed')

  // 2. Zero Fishball reminder timers scheduled or fired.
  assert.deepEqual(snapshot.coreTimers.filter((item) => item.reminderModule), [], 'retired reminder module scheduled a timer')
  assert.deepEqual(snapshot.coreTimersFired.filter((item) => item.reminderModule), [], 'retired reminder module fired a timer')

  // 3. Zero origin:'schedule' or sentinel-marker wakes enqueued or delivered.
  assert.deepEqual(snapshot.enqueuedWakes.filter((item) => item.origin === F.retiredWakeOrigin), [], 'schedule-origin wake was enqueued')
  assert.deepEqual(
    snapshot.enqueuedWakes.filter((item) => JSON.stringify(item).includes(F.remindersStore.sentinelMarker)),
    [],
    'sentinel marker reached wake queue',
  )
  assert.deepEqual(queueBefore?.state?.global?.pending ?? [], [], 'wake queue had unexpected pending items before crossing due time')
  assert.deepEqual(queueAfter?.state?.global?.pending ?? [], [], 'wake queue gained pending items after crossing due time')
  assert.equal(
    Object.hasOwn(queueAfter?.state?.global?.migration?.sources ?? {}, F.retiredMigrationSource),
    false,
    'retired schedule-occurrences migration source must not appear in wake queue state',
  )
  assert.deepEqual(inboxAfter, [], 'manager inbox must remain empty')
  assert.equal(JSON.stringify(journalAfter).includes(F.remindersStore.sentinelMarker), false, 'sentinel marker reached session log')
  assert.equal(JSON.stringify(requestsAfter).includes(F.remindersStore.sentinelMarker), false, 'sentinel marker reached model requests')

  // Positive control: prove the real FS tracer catches an actual fs.promises.readFile call without touching reminders.json.
  const probeResult = await h.call('probeFsTrace', { filePath: probeFile })
  assert.ok(probeResult.fsProbeAccesses.length >= 1, 'FS tracer control probe must capture real readFile call')
  const afterProbe = await h.call('traceSnapshot', { sessionId })
  assert.deepEqual(afterProbe.fsAccesses, [], 'reminders.json must still have zero FS accesses')
  t.diagnostic(JSON.stringify({
    case: 'F01-1',
    remindersFsAccesses: afterProbe.fsAccesses.length,
    probeFsAccesses: probeResult.fsProbeAccesses.length,
    checksumBefore: sentinel.checksum,
    checksumAfter,
    reminderTimersScheduled: snapshot.coreTimers.filter((item) => item.reminderModule).length,
    reminderTimersFired: snapshot.coreTimersFired.filter((item) => item.reminderModule).length,
    queuePendingBefore: (queueBefore?.state?.global?.pending ?? []).length,
    queuePendingAfter: (queueAfter?.state?.global?.pending ?? []).length,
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
    'only owner turn and valid historical fbr_ occurrence should qualify for direct reply before restart',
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

  await bootA.stop()
  bootAStopped = true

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
  assert.equal(liveInboxAfterRestore.includes(staged.legacyId), false, 'removeLegacyCopies must strip stale connector copy from restored inbox')

  // Send ordinary owner input after restore -> normal direct reply.
  await bootB.call('turn', { sessionId, text: DR.ownerPrompt, scripts: [step(DR.ownerReply)] })

  // A fresh bare {kind:'schedule'} notice after restore must still never be promoted as a due reminder.
  await admitWithId(bootB, sessionId, {
    id: DR.bareScheduleId + DR.bareAfterSuffix,
    source: { kind: DR.scheduleKind },
    text: DR.bareSchedulePrompt + DR.bareAfterPromptSuffix,
    scripts: [step(DR.bareScheduleReply)],
  })

  // Non-reminder wake source (plugin notice) must still queue and deliver normally after restore.
  await bootB.call('queue', { sessionId, scripts: [step(LC.wakeNoticeReply)] })
  const receipt = await bootB.call('managerNotify', {
    pluginId: LC.wakeNoticePlugin,
    dedupeKey: LC.wakeNoticeKey,
    text: LC.wakeNoticeText,
    wake: true,
  })
  assert.equal(receipt.status, LC.wakeQueuedStatus, 'non-reminder plugin wake must still queue after restore')
  const wakeDelivered = await until(async () => {
    const events = await bootB.call('logEvents', { sessionId })
    return events.some((event) => event.type === DR.userMessage && JSON.stringify(event.data).includes(LC.wakeNoticeText))
  }, F.timing.settleWaitMs, F.timing.pollMs)
  assert.ok(wakeDelivered, 'non-reminder plugin wake must deliver cleanly after restore')
  await bootB.call('idle', { sessionId })

  const journalAfterRestore = await bootB.call('logEvents', { sessionId })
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
  const snapshotB = await bootB.call('traceSnapshot', { sessionId })
  const corruptAfter = fs.readFileSync(corruptPath)
  assert.deepEqual(snapshotB.fsAccesses, [], 'expected zero FS reads/writes/repairs on corrupted reminders.json: ' + JSON.stringify(snapshotB.fsAccesses))
  assert.equal(sha256(corruptAfter), corruptChecksumBefore, 'corrupted reminders.json checksum changed')
  assert.ok(corruptAfter.equals(corruptBefore), 'corrupted reminders.json bytes were modified or repaired')
  t.diagnostic(JSON.stringify({
    case: 'F01-2',
    remindersFsAccesses: snapshotB.fsAccesses.length,
    corruptBytesLength: corruptAfter.length,
    checksumBefore: corruptChecksumBefore,
    checksumAfter: sha256(corruptAfter),
    restoredSessionId: restored.sessionId,
    legacyCopyStripped: !liveInboxAfterRestore.includes(staged.legacyId),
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
  const queueState = await h.call('readWakeQueueFile')

  // 1. Tool registration tracing (name + implementation source).
  const retiredSet = new Set(F.retiredTools)
  const fishballRetiredRegs = snapshotBeforeForced.toolRegistrations.filter(
    (entry) => entry.fromFishballCore && retiredSet.has(entry.name),
  )
  const allRetiredRegs = snapshotBeforeForced.toolRegistrations.filter((entry) => retiredSet.has(entry.name))
  assert.deepEqual(fishballRetiredRegs, [], 'Fishball core must register zero retired reminder tools')
  assert.deepEqual(allRetiredRegs, [], 'default Fishball profile must register zero retired schedule tools')
  for (const name of F.retiredTools) {
    assert.equal(snapshotBeforeForced.managerTools.includes(name), false, 'manager tools must exclude ' + name)
    assert.equal(snapshotBeforeForced.globalTools.includes(name), false, 'global tools must exclude ' + name)
    assert.equal(initialRequest.tools.includes(name), false, 'model-visible tools must exclude ' + name)
  }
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
  for (const expectedOrigin of F.expectedWakeOrigins) {
    assert.ok(registeredOrigins.includes(expectedOrigin), 'expected wake origin still registered: ' + expectedOrigin)
  }
  assert.equal(
    Object.hasOwn(queueState?.state?.global?.migration?.sources ?? {}, F.retiredMigrationSource),
    false,
    'wake queue migration must not contain schedule-occurrences',
  )

  // 3a. Force-invoke all 4 retired tools directly through the manager's real tool executor.
  const directOutcomes = await h.call('executeManagerTools', {
    sessionId,
    calls: F.retiredTools.map((name) => ({ name, args: F.forcedCalls.args[name] })),
  })
  assert.equal(directOutcomes.length, F.retiredTools.length)
  for (const outcome of directOutcomes) {
    assert.equal(outcome.isError, true, 'forced direct execution of ' + outcome.name + ' must fail as unknown')
  }

  // 3b. Force-invoke all 4 retired tools from scripted model turns.
  for (const name of F.retiredTools) {
    const turnRequests = await h.call('turn', {
      sessionId,
      scripts: [[{ tool: name, args: F.forcedCalls.args[name] }], step(F.forcedCalls.recoveryText)],
    })
    assert.equal(turnRequests.length, 2, 'forced model tool call for ' + name + ' must return an error tool result and recover')
    const toolMessages = turnRequests[1].last.filter((msg) => msg.role === F.forcedCalls.toolRole)
    assert.ok(toolMessages.some((msg) => msg.isError), 'forced model call to ' + name + ' must yield isError tool result')
  }

  // Verify zero side effects and zero reminders.json creation or FS access after all forced calls.
  const snapshotAfterForced = await h.call('traceSnapshot', { sessionId })
  assert.deepEqual(snapshotAfterForced.fsAccesses, [], 'forced schedule calls must never access reminders.json')
  assert.equal(fs.existsSync(remindersFilePath(home)), false, 'forced schedule calls must never create fishball/reminders.json')
  assert.deepEqual(snapshotAfterForced.enqueuedWakes.filter((item) => item.origin === F.retiredWakeOrigin), [], 'forced calls must enqueue zero schedule wakes')

  // 4. Manager persona and live system prompt must not recommend schedule_create or any retired reminder tool.
  const persona = await h.call('readPersonaExports')
  for (const name of F.retiredTools) {
    assert.equal(persona.role.includes(name), false, 'PERSONA_ROLE must not mention ' + name)
    assert.equal(persona.firstOwnerContext.includes(name), false, 'FIRST_OWNER_CONTEXT must not mention ' + name)
    assert.equal(initialRequest.system.includes(name), false, 'live manager system prompt must not mention ' + name)
  }
  t.diagnostic(JSON.stringify({
    case: 'F01-3',
    fishballCoreRegisteredTools: snapshotBeforeForced.toolRegistrations.filter((e) => e.fromFishballCore).map((e) => e.name),
    managerTools: snapshotBeforeForced.managerTools,
    nativeScheduleServicePresent: snapshotBeforeForced.nativeScheduleServicePresent,
    registeredWakeOrigins: registeredOrigins,
    forcedDirectIsError: directOutcomes.map((o) => ({ name: o.name, isError: o.isError })),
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
  assert.ok(scheduleRegs.length > 0, 'precondition: explicitly mounted native DSH schedule plugin should register native schedule tools')
  for (const entry of scheduleRegs) {
    assert.equal(entry.fromFishballCore, false, 'schedule tool must not come from Fishball core: ' + JSON.stringify(entry))
    assert.equal(entry.fromNativeDshSchedule, true, 'schedule tool must be attributed to native DSH schedule plugin: ' + JSON.stringify(entry))
  }
  // Fishball-only retired tool names (schedule_update, schedule_delete) are never registered even when native DSH schedule tools are present.
  for (const fishballOnly of F.fishballOnlyRetiredTools) {
    assert.equal(scheduleRegs.some((entry) => entry.name === fishballOnly), false, 'retired Fishball-only tool must stay absent: ' + fishballOnly)
  }
  // Fishball's wake driver still registers zero origin:'schedule' wake sources and performs zero reminders.json FS access.
  assert.equal(snapshot.wakeSources.some((entry) => entry.origin === F.retiredWakeOrigin), false, 'wake driver must still exclude origin:schedule')
  assert.deepEqual(snapshot.fsAccesses, [], 'expected zero FS accesses to reminders.json')
  t.diagnostic(JSON.stringify({
    case: 'F01-3-native-attribution',
    scheduleRegistrations: scheduleRegs.map((e) => ({ name: e.name, fromFishballCore: e.fromFishballCore, fromNativeDshSchedule: e.fromNativeDshSchedule })),
    registeredWakeOrigins: snapshot.wakeSources.map((e) => e.origin),
    remindersFsAccesses: snapshot.fsAccesses.length,
  }))
})
