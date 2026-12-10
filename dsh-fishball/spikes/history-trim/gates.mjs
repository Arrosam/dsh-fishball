/**
 * G0 host gates (ARCHITECTURE.md §7), run inside one booted DSH by probe-row.mjs. Two phases, each in
 * its own process so the second one is a cold restart:
 * - stage: G0-2 (successor context and turn numbering) and G0-1 (stage cold, resume as a live agent),
 *   then three archive sessions in the manager's cwd for G0-3/G0-4 and the agent search path;
 * - cold: after a restart, the archives are listed, searchable, openable and not live (G0-3 server
 *   side, G0-4), G0-5 (remove a session folder, then list and the SQLite index) and G0-6 (the lease
 *   against an in-process writer, a resume and a second process; the archived gate).
 * Results are data only: ids, booleans, counts, error names and codes; never message text beyond the
 * synthetic probes.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { importRuntime, RUNTIME } from '../../packages/test-helpers/runtime.mjs'
import { FAKE, FAKE_LLM, model } from '../../packages/test-helpers/fake-llm.mjs'
import { ARCHIVE_TURNS, SPIKE } from './constants.mjs'
import { archiveEvents, successorEvents } from './builders.mjs'

const { Session, SESSION_FORMAT_VERSION, KNOWN_SESSION_EVENT_TYPES } = await importRuntime('dsh-session')
const { restoreReleasedV4Artifact, assertReleasedV4Relationships } = await importRuntime('dsh-session-format-v3-to-v4')
const { createUserMessage } = await importRuntime('dsh-llm')
const { setSandboxMode } = await importRuntime('dsh-sandbox-policy')
const { setApprovalPolicy } = await importRuntime('dsh-user-approval')
const run = promisify(execFile)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(test, ms = SPIKE.wait.turnMs) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await test()) return true; await sleep(SPIKE.wait.stepMs) }
  return Boolean(await test())
}
const newId = (kind) => SPIKE.idPrefix + kind + '-' + randomUUID()
const errorOf = (error) => ({ name: error?.name, code: error?.code, message: String(error?.message ?? error).slice(0, 400) })
async function attempt(fn) { try { return { ok: true, value: await fn() } } catch (error) { return { ok: false, error: errorOf(error) } } }
const signal = () => new AbortController().signal
const comparable = (messages) => messages.filter((m) => m.role !== 'system').map((m) => JSON.stringify({ role: m.role, content: m.content, source: m.source, toolCallId: m.toolCallId, isError: m.isError }))
const turnsOf = (events) => events.filter((e) => e.type === 'turn/start').map((e) => e.data.turn)
const assistantBlocks = (events) => events.filter((e) => e.type === 'assistant/message').flatMap((e) => e.data.message.content.filter((b) => b.type === 'text').map((b) => b.text))
const userBlocks = (events) => events.filter((e) => e.type === 'user/message').flatMap((e) => e.data.content.filter((b) => b.type === 'text').map((b) => b.text))
const toolResults = (events) => events.filter((e) => e.type === 'tool/result').map((e) => ({ isError: e.data.message.isError === true, text: e.data.message.content.map((b) => b.text ?? '').join('') }))

/** The manager's record, its exact stored cwd (when its log exists) and the spike's second cwd. */
async function environment(ctx) {
  const home = ctx.get('profileContext').home
  const dir = path.join(home, SPIKE.managerRecord.directory)
  const managerId = await fs.readFile(path.join(dir, SPIKE.managerRecord.file), 'utf8').then((raw) => JSON.parse(raw).sessionId, () => undefined)
  const stored = managerId === undefined ? undefined : await ctx.sessionPersistence.stat(managerId).catch(() => undefined)
  const managerCwd = stored?.header.cwd ?? path.join(dir, SPIKE.managerRecord.cwd)
  const spikeCwd = path.join(dir, SPIKE.spikeFolder)
  await fs.mkdir(managerCwd, { recursive: true })
  await fs.mkdir(spikeCwd, { recursive: true })
  return { home, managerId, managerCwd, managerCwdFromLog: stored !== undefined, spikeCwd }
}

function presetSetup(ctx, policies) {
  return async (agentCtx, live) => {
    if (policies) { setSandboxMode(live.session, SPIKE.policy.sandbox); setApprovalPolicy(live.session, SPIKE.policy.approval) }
    await ctx.agentPresets.mount(agentCtx, SPIKE.preset)
  }
}
const createAgent = (ctx, id, cwd) => ctx.agents.create({ sessionId: id, meta: { cwd, agentPreset: SPIKE.preset }, agentOptions: { ...FAKE }, setup: presetSetup(ctx, true) })
const resumeAgent = (ctx, id) => ctx.agents.resume({ resumeSessionId: id, agentOptions: { ...FAKE }, setup: presetSetup(ctx, false) })

/** One owner message, then wait for the turn it starts to end. */
async function drive(agent, line) {
  const before = turnsOf(agent.session.snapshotEvents()).length
  agent.steer(createUserMessage({ content: [{ type: 'text', text: line }], source: { kind: 'user' } }))
  return until(() => turnsOf(agent.session.snapshotEvents()).length > before && agent.status === 'idle')
}

/**
 * DSH's stored-V4 validation (what a cold read runs), before anything is written: Session.create alone
 * accepted a successor whose cold read then failed, and one unreadable stored log made every content
 * search of the profile fail (first local run, README).
 */
function assertStorable(header, events) {
  const artifact = structuredClone({ header, inheritedEventCount: 0, events })
  restoreReleasedV4Artifact(artifact, KNOWN_SESSION_EVENT_TYPES)
  assertReleasedV4Relationships(artifact, KNOWN_SESSION_EVENT_TYPES)
}

/** The importer's cold write (dsh-deepseek-chat-import importer.ts writeSession + attachSession). */
async function stageCold(ctx, header, events) {
  assertStorable(header, events)
  Session.create(header.id, events, header)
  const handle = await ctx.sessionPersistence.create(header)
  try { await handle.append(events); await handle.flush() } finally { await handle.close() }
  ctx.get('sessionProjectionCache')?.coldSnapshot(header, 0, events)
  const workspace = await ctx.workspaceRegistry.create(header.cwd)
  await workspace.attachSession(header.id)
}

/** Both server-side search paths: the sidebar's controller route and sessionQuery with the route's filters. */
async function searchBoth(ctx, query) {
  const route = await attempt(async () => (await ctx.sessionController.search({ query }, signal())).items.map((i) => i.sessionId))
  const provider = await attempt(async () => (await ctx.sessionQuery.searchSessions({ query, eventFilters: [{ kind: 'type', values: ['user/message', 'assistant/message'] }, { kind: 'surface', values: ['current'] }], limit: 10 }, { signal: signal() })).items.map((i) => i.header.id))
  return { route, provider }
}

async function stageArchives(ctx, env) {
  const ids = {}
  const parity = {}
  for (const key of Object.keys(ARCHIVE_TURNS)) {
    const id = newId(SPIKE.kinds[key])
    const events = archiveEvents(ARCHIVE_TURNS[key], { modelSource: { provider: FAKE.provider, model: FAKE.model }, time: Date.now(), title: SPIKE.title })
    const header = { version: SESSION_FORMAT_VERSION, id, createdAt: Date.now(), cwd: env.managerCwd, isSeeded: false, delegationDepth: 0 }
    const staged = await attempt(() => stageCold(ctx, header, events))
    const read = staged.ok ? await attempt(() => ctx.sessionQuery.readSession(id)) : staged
    parity[key] = {
      staged: staged.ok ? true : staged.error,
      users: read.ok && JSON.stringify(userBlocks(read.value.events)) === JSON.stringify(ARCHIVE_TURNS[key].map((t) => t.user)),
      assistant: read.ok && JSON.stringify(assistantBlocks(read.value.events)) === JSON.stringify(ARCHIVE_TURNS[key].flatMap((t) => t.assistant)),
      events: read.ok ? read.value.events.length : read.error,
    }
    ids[key] = id
  }
  return { ids, parity }
}

export async function stagePhase(ctx) {
  const env = await environment(ctx)
  const result = { env: { managerId: env.managerId ?? null, managerCwd: env.managerCwd, managerCwdFromLog: env.managerCwdFromLog, spikeCwd: env.spikeCwd } }

  // ---- source: three turns (one with a tool pair), an explicit compaction, a settled turn after it (Q4)
  const sourceId = newId(SPIKE.kinds.source)
  const source = await createAgent(ctx, sourceId, env.spikeCwd)
  model.queue(sourceId, [{ text: 'First reply.' }], [{ tool: 'working_directory', args: {} }], [{ text: 'Second reply, after a tool.' }], [{ text: 'Third reply.' }])
  const driven = [await drive(source.agent, 'First owner line.'), await drive(source.agent, 'Second owner line.'), await drive(source.agent, 'Third owner line.')]
  const engine = ctx.agentPresets.serviceFor(source.agent, 'compaction')
  const compacted = await attempt(async () => { const r = await engine.compactNow(source.agent, signal()); return r === null ? null : { shadowed: r.shadowedSeqs.length, endSeq: r.endSeq } })
  model.queue(sourceId, [{ text: 'Reply after compaction ' + SPIKE.probe.successor }])
  driven.push(await drive(source.agent, 'Fourth owner line, after the compaction.'))
  await source.dispose()
  const frozen = await ctx.sessionQuery.readSession(sourceId)
  const sourceSession = Session.create(sourceId, frozen.events, frozen.session)

  // ---- G0-2: build, validate, compare derived context, note turn numbers
  const built = await attempt(() => successorEvents(frozen.events, { surfaceNodes: [...sourceSession.surface.nodes] }))
  const successorId = newId(SPIKE.kinds.successor)
  const header = { ...frozen.session, id: successorId, createdAt: Date.now(), isSeeded: false }
  const storable = built.ok ? await attempt(() => assertStorable(header, built.value.events)) : built
  const validated = storable.ok ? await attempt(() => Session.create(successorId, built.value.events, header)) : storable
  const sameContext = validated.ok && JSON.stringify(comparable(validated.value.deriveMessages())) === JSON.stringify(comparable(sourceSession.deriveMessages()))
  result.g02 = {
    sourceDriven: driven, compacted, sourceEvents: frozen.events.length, sourceTurns: turnsOf(frozen.events),
    sourceHeaderKeys: Object.keys(frozen.session),
    sourceShape: frozen.events.map((e) => [e.seq, e.type, e.data?.turn ?? null, typeof e.surfaceOp === 'object' ? e.surfaceOp.op : e.surfaceOp ?? null, sourceSession.surface.nodes.includes(e.seq)].join(':')),
    built: built.ok ? { events: built.value.events.length, unmapped: built.value.unmapped, turnMap: built.value.turnMap, replaced: built.value.replaced, carriedTypes: [...new Set(built.value.events.map((e) => e.type))] } : built.error,
    validated: validated.ok ? true : validated.error,
    successorTurns: built.ok ? turnsOf(built.value.events) : null,
    sameDerivedContext: sameContext,
    derivedCounts: validated.ok ? { source: sourceSession.deriveMessages().length, successor: validated.value.deriveMessages().length } : null,
  }

  // ---- G0-1: stage the successor cold (importer's writer), then resume it as a live agent and run one turn
  if (validated.ok) {
    const staged = await attempt(() => stageCold(ctx, header, built.value.events))
    const resumed = staged.ok ? await attempt(() => resumeAgent(ctx, successorId)) : staged
    const g01 = { staged: staged.ok ? true : staged.error, resumed: resumed.ok ? true : resumed.error }
    if (resumed.ok) {
      const live = resumed.value.agent
      const atResume = live.session.snapshotEvents()
      g01.appendedOnResume = atResume.slice(built.value.events.length).map((e) => e.type)
      g01.statusAfterResume = live.status
      g01.sameContextAfterResume = JSON.stringify(comparable(live.session.deriveMessages())) === JSON.stringify(comparable(sourceSession.deriveMessages()))
      model.queue(successorId, [{ text: 'Successor reply.' }])
      g01.turnRan = await drive(live, 'First owner line on the successor.')
      const after = live.session.snapshotEvents()
      g01.newTurnNumber = turnsOf(after).at(-1)
      g01.expectedTurnNumber = Math.max(...turnsOf(frozen.events)) + 1
      g01.turnEnd = after.findLast((e) => e.type === 'turn/end')?.data.reason?.kind
      const request = model.requests.filter((r) => r.sessionId === successorId).at(-1)
      g01.requestSawCheckpoint = request?.texts.includes(FAKE_LLM.summaryText) ?? false
      g01.requestSawTail = request?.texts.includes(SPIKE.probe.successor) ?? false
      g01.requestSawShadowedTurn = request?.texts.includes('First owner line.') ?? false
      await resumed.value.dispose()
    }
    result.g01 = g01
  }

  // ---- archives (G0-3/G0-4/G0-5 fixtures) in the manager's exact cwd
  const archives = await stageArchives(ctx, env)
  const archivedFlag = await attempt(() => ctx.workspaceRegistry.archiveSession(archives.ids.archived))
  result.archives = { ...archives.parity, archivedFlag: archivedFlag.ok ? true : archivedFlag.error }
  result.searchHot = Object.fromEntries(await Promise.all(Object.entries({ archive: SPIKE.probe.archive, archived: SPIKE.probe.archived }).map(async ([k, q]) => [k, await searchBoth(ctx, q)])))

  // ---- agent path (Q2/G0-4): a preset-scoped dsh-tool-session-query in the same cwd, then in another cwd
  const archiveRead = await ctx.sessionQuery.readSession(archives.ids.archive)
  const assistantSeq = archiveRead.events.find((e) => e.type === 'assistant/message').seq
  const agentQuery = 'garden shed'
  const sameCwd = { id: newId(SPIKE.kinds.searcher), cwd: env.managerCwd }
  const otherCwd = { id: newId(SPIKE.kinds.foreign), cwd: env.spikeCwd }
  const agentPath = {}
  for (const [key, entry] of Object.entries({ sameCwd, otherCwd })) {
    const handle = await createAgent(ctx, entry.id, entry.cwd)
    model.queue(entry.id, [{ tool: 'session_search', args: { query: agentQuery } }], [{ tool: 'session_event_read', args: { session_id: archives.ids.archive, seq: assistantSeq } }], [{ text: 'done' }])
    await drive(handle.agent, 'Look up the earlier plan.')
    const results = toolResults(handle.agent.session.snapshotEvents())
    const tools = model.requests.filter((r) => r.sessionId === entry.id).at(-1)?.tools.map((t) => t.name) ?? []
    agentPath[key] = {
      toolsVisible: tools.filter((n) => n.startsWith('session_')),
      searchNamesArchive: results[0]?.text.includes(archives.ids.archive) ?? false, searchError: results[0]?.isError ?? null,
      // The tool renders the event as JSON, so the block appears string-escaped.
      readVerbatim: results[1]?.text.includes(JSON.stringify(ARCHIVE_TURNS.archive[0].assistant[0])) ?? false, readError: results[1]?.isError ?? null,
      readRefusal: results[1]?.isError ? results[1].text.slice(0, 200) : null,
    }
    await handle.dispose()
  }
  result.agentPath = agentPath
  return { result, state: { env, sourceId, successorId: validated.ok ? successorId : null, archives: archives.ids, assistantSeq } }
}

/** A second OS process tries DSH's own kernel primitive (flock) on the session's lock file. */
async function secondProcessLock(lockPath) {
  const probe = path.join(import.meta.dirname, 'lease-probe.mjs')
  const { stdout } = await run(process.execPath, [probe, RUNTIME, lockPath])
  return JSON.parse(stdout)
}

export async function coldPhase(ctx, state) {
  const env = await environment(ctx)
  const ids = state.archives
  const result = {}
  const listed = new Set((await ctx.sessionPersistence.list()).map((s) => s.header.id))
  const queryListed = new Set((await ctx.sessionQuery.listSessions()).map((r) => r.header.id))
  result.afterRestart = {
    managerUnchanged: env.managerId === state.env.managerId,
    archives: Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([key, id]) => {
      const read = await attempt(() => ctx.sessionQuery.readSession(id))
      return [key, {
        listed: listed.has(id), queryListed: queryListed.has(id), live: ctx.agents.get(id) !== undefined,
        readable: read.ok, assistantVerbatim: read.ok && JSON.stringify(assistantBlocks(read.value.events)) === JSON.stringify(ARCHIVE_TURNS[key].flatMap((t) => t.assistant)),
        archivedFlag: ctx.workspaceRegistry.archivedSessionIds?.includes(id) ?? null,
      }]
    }))),
    successorListed: state.successorId ? listed.has(state.successorId) : null,
  }
  result.search = Object.fromEntries(await Promise.all(Object.entries({ archive: SPIKE.probe.archive, archived: SPIKE.probe.archived }).map(async ([k, q]) => [k, await searchBoth(ctx, q)])))

  // ---- G0-5: index opened by a first search, then the folder removed under the lease, then list and search again
  const removable = ids.removable
  const g05 = { before: await searchBoth(ctx, SPIKE.probe.removable) }
  const stat = await ctx.sessionPersistence.stat(removable)
  const folder = path.dirname(stat.location.path)
  g05.location = { kind: stat.location.kind, folderIsSessionDir: path.basename(folder).includes(removable) }
  const workspace = await ctx.workspaceRegistry.create(env.managerCwd)
  g05.detach = (await attempt(() => workspace.detachSession(removable))).ok
  const lease = await attempt(() => ctx.sessionPersistence.open(removable, 'write'))
  g05.leaseTaken = lease.ok ? true : lease.error
  g05.removed = (await attempt(() => fs.rm(folder, { recursive: true }))).ok
  g05.leaseClose = lease.ok ? await attempt(() => lease.value.close()).then((r) => (r.ok ? true : r.error)) : null
  g05.after = {
    persistenceListed: (await ctx.sessionPersistence.list()).some((s) => s.header.id === removable),
    stat: await attempt(() => ctx.sessionPersistence.stat(removable)).then((r) => (r.ok ? (r.value === undefined ? 'undefined' : 'present') : r.error.name)),
    queryListed: (await ctx.sessionQuery.listSessions()).some((r) => r.header.id === removable),
    read: await attempt(() => ctx.sessionQuery.readSession(removable)).then((r) => (r.ok ? 'readable' : r.error.name)),
    search: await searchBoth(ctx, SPIKE.probe.removable),
    otherArchiveStillFound: await searchBoth(ctx, SPIKE.probe.archive),
    controllerList: await attempt(async () => (await ctx.sessionController.list({}, signal())).items.some((i) => i.sessionId === removable)),
  }
  result.g05 = g05

  // ---- G0-6: the write lease against a second in-process writer, a resume (stale tab) and a second process
  const fenced = state.successorId ?? ids.archive
  const held = await ctx.sessionPersistence.open(fenced, 'write')
  const lockPath = path.join(path.dirname((await ctx.sessionPersistence.stat(fenced)).location.path), SPIKE.leaseFile)
  const g06 = {
    secondWriter: await attempt(() => ctx.sessionPersistence.open(fenced, 'write')).then((r) => (r.ok ? 'opened' : r.error.name)),
    resumeWhileHeld: await attempt(() => resumeAgent(ctx, fenced)).then(async (r) => { if (r.ok) { await r.value.dispose(); return 'resumed' } return r.error.name }),
    secondProcessWhileHeld: await attempt(() => secondProcessLock(lockPath)).then((r) => (r.ok ? r.value : r.error)),
    readerWhileHeld: await attempt(() => ctx.sessionQuery.readSession(fenced)).then((r) => r.ok),
  }
  await held.close()
  g06.secondProcessAfterRelease = await attempt(() => secondProcessLock(lockPath)).then((r) => (r.ok ? r.value : r.error))
  // The archived gate (Q5): an archived archive resumed and prompted must not reach the model.
  const archived = await attempt(() => resumeAgent(ctx, ids.archived))
  if (archived.ok) {
    const before = model.requests.filter((r) => r.sessionId === ids.archived).length
    archived.value.agent.steer(createUserMessage({ content: [{ type: 'text', text: 'Prompt typed into an archived archive.' }], source: { kind: 'user' } }))
    await sleep(SPIKE.wait.startMs)
    const events = archived.value.agent.session.snapshotEvents()
    g06.archivedGate = { resumed: true, modelRequests: model.requests.filter((r) => r.sessionId === ids.archived).length - before, lastTypes: events.slice(-6).map((e) => e.type), turnEnd: events.findLast((e) => e.type === 'turn/end')?.data.reason }
    await archived.value.dispose()
  } else {
    g06.archivedGate = { resumed: false, error: archived.error }
  }
  result.g06 = g06
  return { result }
}