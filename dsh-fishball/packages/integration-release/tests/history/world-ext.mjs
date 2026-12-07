/**
 * The e2e world's child side (fishball-test-helpers dsh-world 'extension'), loaded in the booted DSH's
 * process. It installs the T1 fixture as the Fishball manager's log, measures cold starts, follows a
 * rotation through the journal files and reads the facts the e2e cases judge. Every read goes through a
 * public surface: DSH's services (sessionPersistence, workspaceRegistry, sessionQuery, agents), core's
 * published 'fishballInstance' (K3 manager.sessionId / ensureSession) and the files ARCHITECTURE.md
 * documents (<home>/fishball/chat.json, history/<g>/journal.json and manifest.json).
 * v3 (§2.10): nothing is ever deleted and no copy of the old log is made, so the facts include what is kept (the
 * old log against the journal's frozen measure, the listing) and that no backup/ folder appears.
 *
 * The read recorder: node:fs/promises open/readFile and fs.readFileSync are wrapped before DSH opens any
 * session log, so every byte read from a file is recorded with its time; a cold open's reads are those
 * between the start and the end of the manager's activation. Writes are not touched.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { WORLD } from 'fishball-test-helpers/dsh-world'
import { assertStorable, generate, writeFixture } from 'fishball-test-helpers/session-fixture'
import { sleep } from 'fishball-test-helpers/wait'
import { E2E } from './constants.mjs'

const F = E2E.files
const D = E2E.dsh

// ---- the read recorder ----------------------------------------------------------------------------
const READS = []
const note = (file, bytes) => { if (bytes > 0) READS.push({ at: Date.now(), file: String(file), bytes }) }
const sizeOf = (value) => (typeof value === 'string' ? Buffer.byteLength(value) : value?.byteLength ?? 0)
function recordHandle(handle, file) {
  const read = handle.read.bind(handle)
  const readFile = handle.readFile.bind(handle)
  handle.read = async (...args) => { const r = await read(...args); note(file, r.bytesRead); return r }
  handle.readFile = async (...args) => { const r = await readFile(...args); note(file, sizeOf(r)); return r }
  return handle
}
{
  const { open, readFile } = fsp
  const { readFileSync } = fs
  fsp.open = async (file, ...rest) => recordHandle(await open(file, ...rest), file)
  fsp.readFile = async (file, ...rest) => { const r = await readFile(file, ...rest); if (typeof file === 'string') note(file, sizeOf(r)); return r }
  fs.readFileSync = (file, ...rest) => { const r = readFileSync(file, ...rest); if (typeof file === 'string') note(file, sizeOf(r)); return r }
  // Named ESM imports of the builtins (DSH's own) follow the wrapped functions from here on.
  syncBuiltinESMExports()
}
/** Bytes read per file in [from, to] (ms epoch). */
const readsBetween = (from, to) => Object.entries(READS.filter((r) => r.at >= from && r.at <= to)
  .reduce((byFile, r) => ({ ...byFile, [r.file]: (byFile[r.file] ?? 0) + r.bytes }), {})).map(([file, bytes]) => ({ file, bytes }))

// ---- files of the throwaway home -----------------------------------------------------------------
const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined)
const dirSize = (target) => {
  if (!fs.existsSync(target)) return 0
  const stat = fs.statSync(target)
  return stat.isDirectory() ? fs.readdirSync(target).reduce((n, name) => n + dirSize(path.join(target, name)), 0) : stat.size
}
/** A file's presence, byte length and digest (§2.10 Journal.frozen's bytes/sha256 measure): the kept old log. */
const fileFacts = (file) => {
  if (!fs.existsSync(file)) return { exists: false }
  const bytes = fs.readFileSync(file)
  return { exists: true, bytes: bytes.length, sha256: createHash(E2E.digest.algorithm).update(bytes).digest(E2E.digest.encoding) }
}
const countOf = (buffer, needle) => { let n = 0; for (let at = buffer.indexOf(needle); at >= 0; at = buffer.indexOf(needle, at + 1)) n += 1; return n }
const lineBytes = (value) => Buffer.byteLength(JSON.stringify(value)) + 1
const textBlocks = (event) => ((event.type === D.user ? event.data : event.data?.message)?.content ?? []).filter((b) => b?.type === D.text).map((b) => b.text)

const coreInstalled = () => JSON.parse(process.env[WORLD.env.packages] ?? '[]').some((p) => p.name === E2E.pkg.core)
/** Ready once core's instance is up; a setup world without core is ready at DSH's own app ready. */
export function ready({ ctx }) { return !coreInstalled() || Boolean(ctx.get(D.instance)) }

export function ops({ ctx, model, world }) {
  const home = world.home
  const dir = path.join(home, F.fishball)
  const at = Object.freeze({
    pointer: path.join(dir, F.pointer), cwd: path.join(dir, F.cwd), history: path.join(dir, F.history),
    notes: path.join(home, F.notes, F.probes),
  })
  const generationDir = (g) => path.join(at.history, String(g))
  const instance = () => ctx.get(D.instance)
  const managerId = () => instance()?.manager?.sessionId() ?? null
  const ensure = async () => { await instance().manager.ensureSession(); return managerId() }
  /** Bytes one DSH persistence.stat of a session reads from its files (DSH reads the log's generation header). */
  async function statReadBytes(id) {
    const from = Date.now()
    await ctx.sessionPersistence.stat(id)
    return readsBetween(from, Date.now()).filter((r) => r.file.includes(id)).reduce((n, r) => n + r.bytes, 0)
  }
  /** A stored session's log file size (0 when DSH has none). */
  const logSize = async (id) => dirSize((await ctx.sessionPersistence.stat(id))?.location.path ?? '')
  /** Total log bytes of the given sessions (the store's disk use, measured before and after the rotation). */
  const logBytes = async (ids) => (await Promise.all(ids.map(logSize))).reduce((n, b) => n + b, 0)
  const listedIds = async () => (await ctx.sessionPersistence.list()).map((s) => s.header.id)
  const notes = () => readJson(at.notes)
  const writeNotes = (value) => { fs.mkdirSync(path.dirname(at.notes), { recursive: true }); fs.writeFileSync(at.notes, JSON.stringify(value)) }

  /** The highest generation folder holding a journal, with that journal; undefined when none. */
  function latestJournal() {
    if (!fs.existsSync(at.history)) return undefined
    const generations = fs.readdirSync(at.history).filter((name) => E2E.generationDir.test(name)).map(Number).sort((a, b) => b - a)
    for (const g of generations) {
      const journal = readJson(path.join(generationDir(g), F.journal))
      if (journal) return { generation: g, journal }
    }
    return undefined
  }

  /** A stored log through DSH's own reader (cold): its header and events. */
  async function readStored(id) {
    const handle = await ctx.sessionPersistence.open(id, D.read)
    try { return { header: handle.header, events: (await handle.read()).events } } finally { await handle.close() }
  }

  /** The active log of a session: its file on disk, stored frames and decoded size (the T1 helper's measure). */
  async function logFacts(id) {
    const stat = await ctx.sessionPersistence.stat(id)
    const bytes = fs.readFileSync(stat.location.path)
    const { header, events } = await readStored(id)
    return {
      id, file: stat.location.path, diskBytes: bytes.length, frames: countOf(bytes, Buffer.from(D.zstdMagic)), events: events.length,
      decodedBytes: lineBytes({ type: D.headerRow, ...header }) + events.reduce((n, e) => n + lineBytes(e), 0),
    }
  }

  /** The tool results of the given call ids in a session's log: {callId: {isError, text}}. */
  async function toolResults(sessionId, callIds) {
    const events = await world.logEvents(sessionId)
    const results = events.filter((e) => e.type === D.toolResult && callIds.includes(e.data?.message?.toolCallId))
    return Object.fromEntries(results.map((e) => [e.data.message.toolCallId, { isError: e.data.message.isError === true, // A failed call's code, else the head of its error text (a host diagnostic, never a probe block).
      code: e.data.error?.code ?? e.data.error?.name ?? (e.data.message.isError === true ? JSON.stringify(e.data.message.content ?? []).slice(0, E2E.budget.errorChars) : null), text: JSON.stringify(e.data.message.content ?? []) + JSON.stringify(e.data.error ?? null) }]))
  }
  /** Whether a tool result carries a block verbatim (as written, or JSON-escaped inside a rendered event). */
  const carries = (text, block) => text.includes(block) || text.includes(JSON.stringify(block).slice(1, -1)) || text.includes(JSON.stringify(JSON.stringify(block)).slice(1, -1))
  const offered = (sessionId) => [...new Set(world.requestsOf(sessionId).flatMap((r) => r.tools))]
  /**
   * The live trigger (§2.3 observe): the preset's compaction engine compacts the idle manager, as
   * heartbeat's compactor does, and one settled turn follows (Q4). Answers when it ran, or its error.
   */
  async function liveTrigger() {
    try {
      const live = ctx.agents.get(managerId())
      await ctx.agentPresets.serviceFor(live, D.compaction).compactNow(live, new AbortController().signal)
      const at = Date.now()
      await world.turn(live.session.id, [[{ text: E2E.replyText }]])
      return { at }
    } catch (error) { return { error: world.errorInfo(error) } }
  }
  const scriptedTurn = (sessionId, calls) => world.turn(sessionId, [...calls.map(([tool, args, id]) => [{ tool, args, id }]), [{ text: E2E.replyText }]])

  return {
    /**
     * Setup (a DSH world without core): the T1 fixture written through DSH's persistence as the manager's
     * log in <home>/fishball/assistant, attached to that workspace, and named by chat.json. The probe
     * blocks stay in the home's notes; only counts and sizes are answered.
     */
    async installFixture({ profile, overrides, seed }) {
      fs.mkdirSync(at.cwd, { recursive: true })
      const fixture = generate({ seed, profile, cwd: at.cwd, ...overrides })
      await assertStorable(fixture)
      const { location } = await writeFixture(ctx.sessionPersistence, fixture)
      const workspace = (await ctx.workspaceRegistry.resolveByPath(at.cwd)) ?? (await ctx.workspaceRegistry.create(at.cwd))
      await workspace.attachSession(fixture.header.id)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(at.pointer, JSON.stringify({ sessionId: fixture.header.id }) + '\n', { mode: 0o600 })
      const probes = fixture.markers.probes.map((p) => ({ token: p.token, block: textBlocks(fixture.events[p.seq]).find((t) => t.includes(p.token)) }))
      writeNotes({ probes })
      return { id: fixture.header.id, cwd: at.cwd, location, stats: fixture.stats, compactions: fixture.markers.compactions.length, probes: probes.length }
    },

    latestJournal: () => latestJournal() ?? null,

    /** One cold start: the manager's activation (its cold open), then its first reply, then its log's facts. */
    async coldStart() {
      const ensureStart = Date.now()
      const id = await ensure()
      const ensureEnd = Date.now()
      await world.turn(id, [[{ text: E2E.replyText }]])
      const replyEnd = Date.now()
      return {
        origin: performance.timeOrigin, readyAt: world.ops.info().readyAt, ensureStart, ensureEnd, replyEnd, managerId: id,
        openReads: readsBetween(ensureStart, ensureEnd), startReads: readsBetween(0, ensureStart),
        pointer: readJson(at.pointer), active: await logFacts(id), history: latestJournal() ?? null,
      }
    },

    /**
     * The rotation, observed: the owner opens the manager (activation), then the journal is polled until a
     * terminal state. Answers the first time each state was seen, the time the manager read absent (X1)
     * after its activation, and the largest backup folder seen (§2.10: none is made, so 0).
     */
    async trimRun() {
      const listedBefore = await listedIds()
      const storeBefore = { logs: await logBytes(listedBefore), managerLog: await logSize(readJson(at.pointer).sessionId) }
      const start = Date.now()
      const activation = ensure()
      let active = false
      activation.then(() => { active = true }, () => {})
      const seen = {}
      let absentMs = 0
      let backupMax = 0
      // The DSH process's V8 heap, sampled at every poll (a lower bound of the true peak).
      let heapMax = process.memoryUsage().heapUsed
      let latest
      let trigger
      for (let last = Date.now(); Date.now() - start < E2E.budget.trimMs; last = Date.now()) {
        await sleep(E2E.budget.pollMs)
        latest = latestJournal()
        const state = latest?.journal.state
        if (state && !(state in seen)) seen[state] = Date.now()
        if (active && !managerId()) absentMs += Date.now() - last
        heapMax = Math.max(heapMax, process.memoryUsage().heapUsed)
        if (latest) backupMax = Math.max(backupMax, dirSize(path.join(generationDir(latest.generation), F.backup)))
        if (state === E2E.done || E2E.failed.includes(state)) break
        // No generation from the restart scan: the live trigger instead (the scan's own row fails on scanStarted).
        if (!latest && !trigger && active && Date.now() - start > E2E.budget.startMs) trigger = liveTrigger()
      }
      await activation
      return {
        start, listedBefore, storeBefore, seen, absentMs, backupMax, heapMax, scanStarted: trigger === undefined, trigger: trigger ? await trigger : null,
        generation: latest?.generation ?? null, journal: latest?.journal ?? null, managerId: managerId(),
        logs: world.logs.filter((l) => /histor/i.test(l.text + ' ' + l.name)).map((l) => ({ type: l.type, name: l.name, text: l.text })),
      }
    },

    /**
     * After the rotation: pointer, manifest, the successor and archives through DSH's stored-format check,
     * sizes, every trace of the old id (kept, §2.10), its log against the journal's frozen measure, the generation's files
     * (no backup), and the probe the search cases use (an archived block the
     * successor does not carry; kept in the notes, never answered).
     */
    async facts({ oldId, oldFile }) {
      const latest = latestJournal()
      const manifest = readJson(path.join(generationDir(latest.generation), F.manifest))
      const archives = manifest.archives.map((a) => a.sessionId)
      const stored = {}
      for (const id of [manifest.current, ...archives]) {
        try {
          const log = await readStored(id)
          await assertStorable(log)
          stored[id] = { ok: true, header: log.header, events: log.events.length }
        } catch (error) { stored[id] = { ok: false, error: world.errorInfo(error) } }
      }
      const listed = await listedIds()
      const successor = await readStored(manifest.current)
      const successorText = successor.events.flatMap(textBlocks).join('\n')
      let selected
      for (const probe of notes().probes) {
        if (selected || successorText.includes(probe.token)) continue
        for (const archiveId of archives) {
          const hit = (await readStored(archiveId)).events.find((e) => textBlocks(e).some((t) => t.includes(probe.token)))
          if (hit) { selected = { ...probe, archiveId, seq: hit.seq, parity: textBlocks(hit).includes(probe.block) }; break }
        }
      }
      writeNotes({ ...notes(), selected })
      const files = (dirPath) => fs.readdirSync(dirPath, { recursive: true }).map(String)
      return {
        generation: latest.generation, state: latest.journal.state, failure: latest.journal.failure ?? null, pointer: readJson(at.pointer),
        manifest: { previous: manifest.previous, current: manifest.current, frozenHead: manifest.frozenHead, archives: manifest.archives.map(({ sessionId, messages }) => ({ sessionId, messages })) },
        stored, cwd: at.cwd,
        sizes: { active: await logSize(manifest.current), archives: await Promise.all(archives.map(logSize)), logs: await logBytes(listed) },
        old: {
          stat: (await ctx.sessionPersistence.stat(oldId)) !== undefined, listed: listed.includes(oldId),
          member: ctx.workspaceRegistry.list().some((w) => w.sessionIds.includes(oldId)),
          queried: (await ctx.sessionQuery.filterSessions([{ kind: D.idFilter, values: [oldId] }])).length,
          folder: fs.existsSync(path.dirname(oldFile)),
          archived: ctx.workspaceRegistry.archivedSessionIds.includes(oldId),
          statReadBytes: await statReadBytes(oldId),
          log: fileFacts(oldFile),
        },
        // §2.10: the fence journals the old log file's measure in frozen; no copy, no 'backup' field, no backup/ folder.
        journal: { frozen: latest.journal.frozen ?? null, hasBackup: 'backup' in latest.journal },
        generationFiles: files(generationDir(latest.generation)), logName: path.basename(oldFile),
        listed,
        archivesListed: archives.every((id) => listed.includes(id)),
        probe: selected ? { found: true, parity: selected.parity } : { found: false },
      }
    },

    /**
     * Search through DSH and through the manager's tools (a cold process): the first content search's
     * latency, the manager's session_search and session_event_read called by the scripted model, the
     * same calls from a session in another cwd, and the old id in every answer.
     */
    async searchCheck({ oldId, oldFile }) {
      const { token, archiveId, seq, block } = notes().selected
      const t0 = Date.now()
      const page = await ctx.sessionQuery.searchSessions({ query: token, sessionFilters: [{ kind: D.cwdFilter, values: [at.cwd] }] })
      const firstSearchMs = Date.now() - t0
      const hits = page.items.map((hit) => hit.header.id)
      const { search, read } = E2E.tool
      const ids = E2E.callId
      const manager = await ensure()
      // Whether the manager's log (the successor: its carried tail) holds a mail notice before the tools run (§2.9).
      const mail = E2E.mailGuard.source
      const mailNotice = (await world.logEvents(manager)).some((e) => e.type === D.user && e.data?.source?.kind === mail.kind && e.data.source.pluginId === mail.pluginId)
      await scriptedTurn(manager, [[search, { query: token }, ids.search], [read, { session_id: archiveId, seq }, ids.read]])
      const own = await toolResults(manager, [ids.search, ids.read])
      const other = (await world.ops.create({})).sessionId
      await scriptedTurn(other, [[search, { query: token }, ids.otherSearch], [read, { session_id: archiveId, seq }, ids.otherRead]])
      const foreign = await toolResults(other, [ids.otherSearch, ids.otherRead])
      const judge = (result) => result && { isError: result.isError, code: result.code, archive: result.text.includes(archiveId), old: result.text.includes(oldId), token: result.text.includes(token), verbatim: carries(result.text, block), denied: result.text.includes(E2E.mailGuard.denial) }
      return {
        // The old log after every later cold process (§2.10: kept for ever, never written by history).
        oldLog: fileFacts(oldFile), listed: await listedIds(),
        firstSearchMs, direct: { archive: hits.includes(archiveId), old: hits.includes(oldId) },
        manager: { mailNotice, offered: offered(manager), search: judge(own[ids.search]), read: judge(own[ids.read]) },
        other: { offered: offered(other), search: judge(foreign[ids.otherSearch]), read: judge(foreign[ids.otherRead]) },
      }
    },
  }
}
