/**
 * One rotation attempt's work (ARCHITECTURE.md §2.0): the plan in memory, the commit inside the fence (one staging
 * journal naming every id, then each object and the switch), finish after publication, and the late-write check.
 * Add and switch only (§2.5 I1, I2). A log produced by generation p is described by p's seqmap; each published
 * manifest holds the coverage p added. Generation 0 has neither.
 */
import { isDeepStrictEqual } from 'node:util'
import { coverage } from './coverage.js'
import { project } from './projection.js'
import { archiveEvents } from './archive-events.js'
import { physicalSeqMap, successorEvents } from './successor-events.js'
import { VERIFY, verifyArchive, verifyContext, verifyOwners } from './verify.js'
import { eventsDigest } from './session-store.js'
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { admit, deferred } from './fence.js'
import { selectionIn } from '../manager/session.js'

const { state: STATE, logCode: CODE, rotation: ROTATION, log: LOG, event: EVENT } = HISTORY
const { fault: FAULT } = ROTATION

/** A crash: the faults port's (`error` is what it threw) or an uncertain durable write's; no failure policy handles it. */
export class Crash extends Error {
  constructor(error) { super(error?.message); Object.assign(this, { name: 'Crash', error }) }
}

/**
 * The coordinator's durable writes: the test-only faults port cuts before and after each `durably(point, fn)`. A
 * journal.js refusal (shape, ownership, an illegal edge; nothing written) is the attempt's failure; any other journal
 * write error may have renamed without making it durable, and a read-back proves nothing (§2.5 I7): a crash.
 */
export function createWriter({ files, faults }) {
  const cut = async (point, phase) => { try { await faults?.({ point, phase }) } catch (error) { throw new Crash(error) } }
  async function durably(point, fn) {
    await cut(point, FAULT.before)
    const result = await fn()
    await cut(point, FAULT.after)
    return result
  }
  const refused = (error) => error instanceof HistoryError && error.code === CODE.corrupt
  const journal = (current, state, patch = {}) => durably(FAULT.journal + state, () => files.writeJournal({ ...current, ...patch, state }).catch((error) => {
    throw refused(error) ? error : new Crash(error)
  }))
  return Object.freeze({ durably, journal })
}

const required = (verdict) => { if (!verdict.ok) throw new HistoryError(verdict.code, verdict.reason) }

const messagesOf = (turns) => turns.reduce((count, { user, assistant }) => count + (user === undefined ? 0 : 1) + assistant.length, 0)

/** Whether a log accepted a write after `head` (I6): any event but a resume's session/end-seed. seq is the index. */
const acceptedWrite = (events, head) => events.slice(head + 1).some(({ type }) => type !== EVENT.endSeed)

/** Whether a log ends inside a turn (the live manager is mid-turn): never a valid successor. */
const openTurn = (events) => events.findLast(({ type }) => type === EVENT.turnStart || type === EVENT.turnEnd)?.type === EVENT.turnStart

/** A generation whose manifest the pointer took: its coverage is archived for good. */
const PUBLISHED = Object.freeze([STATE.published, STATE.done])

export function createSteps(deps) {
  const { files, durable, store, manager, registry, query, projections, operational, newId, now, writer, logger, fence } = deps
  const { durably, journal: write } = writer

  /**
   * `origin`: `sessionId` with the SeqMap of the generation that produced it; `previous`: what every published generation
   * archived. Each manifest holds only its own ranges (no copy per generation) and SourceRefs are global, so their union
   * holds whichever session the pointer names (one moved back by hand included). Abandoned attempts never count.
   */
  async function lineageOf(sessionId) {
    const previous = { sources: [] }
    const origin = { sessionId }
    for (const generation of await files.generations()) {
      const manifest = await files.readManifest(generation)
      if (manifest === undefined || !PUBLISHED.includes((await files.readJournal(generation))?.state)) continue
      previous.sources.push(...manifest.coverage.sources)
      if (manifest.current !== sessionId) continue
      previous.lastCompactionId = manifest.coverage.lastCompactionId
      origin.seqMap = await files.readSeqMap(generation)
    }
    return { previous, origin }
  }

  /** What `events` of `sessionId` would archive now, with its lineage; undefined when nothing new is covered. */
  async function coverageOf(sessionId, events) {
    const lineage = await lineageOf(sessionId)
    const covered = coverage(events, lineage.previous, lineage.origin)
    return covered && { ...covered, lineage }
  }

  /**
   * The attempt's plan of `events` (§2.0 step 1), in memory only: the archive and the checked successor (§2.6, I3), so a
   * declined rotation writes nothing. `prior` is the latest abandoned attempt: its archive id is reused for the same
   * plannedDigest and its successor id and createdAt for the same head, so a retry rebuilds the very same sessions.
   */
  async function plan(sessionId, events, covered, prior) {
    if (openTurn(events)) throw deferred(ROTATION.defer.busy)
    const { boundary, lineage } = covered
    const turns = project(covered.covered, lineage.origin)
    const digest = eventsDigest([boundary, turns])
    const head = events.at(-1).seq
    const reuse = prior?.sourceSessionId === sessionId ? prior : undefined
    const { header: source } = await store.stat(sessionId)
    // Deterministic, so a reused id re-stages the same archive (SessionStore.stage).
    const header = { id: reuse?.plannedDigest === digest ? reuse.archives[0].sessionId : newId(HISTORY.archiveIdPrefix), cwd: source.cwd, createdAt: turns[0]?.time ?? events[boundary.endSeq].time }
    const kept = reuse?.frozen?.head === head ? reuse.successor : undefined
    // One clock read: the header's createdAt and the title's start (owner Q11) are the same instant.
    const successor = { id: kept?.sessionId ?? newId(), createdAt: kept?.createdAt ?? now() }
    const messageProjections = projections()
    const built = successorEvents(events, {
      sessionId: successor.id, origin: lineage.origin, policies: manager.policy, model: selectionIn(events), projections: messageProjections, createdAt: successor.createdAt,
    })
    required(await verifyContext(events, { id: successor.id, events: built.events }, messageProjections, operational?.()))
    required(verifyOwners(events, { origin: lineage.origin, previous: lineage.previous, turns }, { id: successor.id, ...built }))
    const archive = archiveEvents(turns, header)
    return {
      sessionId, head, boundary, turns, digest, lineage, source, header, archive, coverageAfter: covered.after, successor: { ...successor, built },
      segments: [{ sessionId: header.id, turnRange: [0, turns.length], digest: eventsDigest(archive) }],
    }
  }

  /**
   * The staging journal (§2.0 step 3): every id with its digest and the frozen log, before any of them is created. The
   * same attempt abandoned without failure (equal ids and frozen log) resumes in its own generation; else a new one.
   */
  async function record(plan, expected, prior) {
    const { id, createdAt, built } = plan.successor
    // No copy of the source is made (owner): its length and hash under the lease recognise it later (I4) and notice a late write (I6).
    const frozen = { head: plan.head, ...await durable.digestOf(await logOf(plan.sessionId)) }
    const intent = {
      version: HISTORY.journalVersion, sourceSessionId: plan.sessionId, trigger: { compactionId: plan.boundary.compactionId, endSeq: plan.boundary.endSeq },
      plannedDigest: plan.digest, frozen, archives: plan.segments.map(({ sessionId, digest }) => ({ sessionId, digest })),
      successor: { sessionId: id, createdAt, stagedHead: built.events.at(-1).seq, digest: eventsDigest(built.events) },
    }
    const same = prior?.state === STATE.abandoned && prior.failure === undefined && isDeepStrictEqual(intent, pick(prior, intent))
    return write(same ? prior : { ...intent, generation: await files.nextGeneration(expected) }, STATE.staging)
  }

  /**
   * The archive, its verification, the successor, seqmap and manifest, then the switch (§2.5 I2): the commit point.
   * `open()` throws once the coordinator closed, so a closing process never switches.
   */
  async function commit(journal, plan, expected, open) {
    await durably(FAULT.stage + plan.header.id, () => store.stage(plan.header, plan.archive))
    required(await verifyArchive(plan, { store, query, cwd: plan.header.cwd }))
    const { cwd, agentPreset } = plan.source
    const { id, createdAt, built } = plan.successor
    await durably(FAULT.stage + id, () => store.stage({ id, cwd, createdAt, ...(agentPreset === undefined ? {} : { agentPreset }) }, built.events))
    const written = {
      seqMap: await durably(FAULT.seqMap, () => files.writeSeqMap(journal.generation, built.seqMap)),
      // createdAt is the successor's: an attempt resumed in its generation rewrites the same bytes.
      manifest: await durably(FAULT.manifest, () => files.writeManifest({
        generation: journal.generation, previous: journal.sourceSessionId, current: id, frozenHead: plan.head,
        archives: journal.archives.map(({ sessionId, digest }) => ({ sessionId, digest, messages: messagesOf(plan.turns) })),
        seqMap: HISTORY.files.seqMap, coverage: plan.coverageAfter, createdAt,
      })),
    }
    // Blockers and the stored outputs are checked again right before the rename; an uncertain switch halts.
    const ready = async () => {
      open()
      await admit(registry, journal.sourceSessionId)
      await unchanged(journal, written)
    }
    const pointer = { sessionId: id, generation: journal.generation, manifest: files.manifestRef(journal.generation) }
    try {
      await durably(FAULT.pointer, () => manager.publish(pointer, expected, ready))
    } catch (error) {
      throw error?.code === CODE.pointerUnknown ? new Crash(error) : error
    }
    return write(journal, STATE.published)
  }

  /** I3 on the written outputs: archives and successor hold their journaled digests, seqmap and manifest what was written. */
  async function unchanged({ generation, archives, successor }, written) {
    const logs = await Promise.all([...archives, successor].map(async ({ sessionId, digest }) => eventsDigest(await store.readCold(sessionId)) === digest))
    const same = isDeepStrictEqual(await files.readSeqMap(generation), written.seqMap) && isDeepStrictEqual(await files.readManifest(generation), written.manifest)
    if (!same || logs.includes(false)) throw new HistoryError(CODE.verifyFailed, VERIFY.reason.parity)
  }

  /** Reopen the successor as the manager, then move every reference to it (both idempotent: a later job reruns this). */
  async function finish(journal) {
    const live = await manager.reopen()
    if (live?.id !== journal.successor.sessionId) throw new HistoryError(CODE.reopenFailed)
    // The process lock for the durable part only (§2.5 Locks): the reopen waits for an activation.
    return fence.exclusive(async () => {
      await rebind(journal)
      return write(journal, STATE.done)
    })
  }

  /** The stored log file of a session (undefined once the owner removed it by hand). */
  const logOf = async (sessionId) => (await store.stat(sessionId))?.location?.path

  /** Halt with every copy kept (a crash) unless `holds`. */
  const ownedOr = (holds) => { if (!holds) throw new Crash(new HistoryError(CODE.corrupt, ROTATION.ownership)) }

  /** §2.5 I4: before any reference moves, the manifest agrees with the journal and both sessions hold their prefixes. */
  async function owned(journal) {
    const { generation, sourceSessionId, successor, frozen, archives } = journal
    const manifest = await files.readManifest(generation).catch(() => undefined)
    const ids = (list) => list.map(({ sessionId, digest }) => [sessionId, digest])
    ownedOr(manifest?.generation === generation && manifest.previous === sourceSessionId && manifest.current === successor.sessionId
      && manifest.frozenHead === frozen.head && isDeepStrictEqual(ids(manifest.archives), ids(archives)))
    // The source: the first recorded bytes of its log file still hash as at the fence (later appends allowed). A source
    // the owner removed by hand (§2.6 clean-up) contradicts nothing.
    const log = await logOf(sourceSessionId)
    const prefix = log && await durable.digestOf(log, frozen.bytes).catch(() => undefined)
    ownedOr(log === undefined || (prefix?.bytes === frozen.bytes && prefix.sha256 === frozen.sha256))
    // The successor: its events 0…stagedHead still have the staged digest (later writes allowed).
    const staged = await store.readCold(successor.sessionId).catch(() => undefined)
    ownedOr(staged !== undefined && eventsDigest(staged.slice(0, successor.stagedHead + 1)) === successor.digest)
  }

  /** Move every participant's references from the source to the successor (I4 first): its createdAt, the physical SeqMap. */
  async function rebind(journal) {
    await owned(journal)
    const { sourceSessionId: from, successor: { sessionId: to }, generation } = journal
    const [{ header }, seqMap, { origin }] = await Promise.all([store.stat(to), files.readSeqMap(generation), lineageOf(from)])
    await durably(FAULT.rebind, () => registry.rebind({ from, to, createdAt: header.createdAt, seqMap: physicalSeqMap(seqMap, origin) }))
  }

  /** Per generation, the source log size last read for a late write: a grown log is read once per new size. */
  const lateRead = new Map()

  /** §2.5 I6 (owner Q12): a late write to the old source is only logged; a source DSH cannot stat or read is no finding. */
  async function late({ generation, sourceSessionId: source, frozen }) {
    const size = (await store.stat(source).catch(() => undefined))?.sizeBytes
    if (!(size > frozen?.bytes) || lateRead.get(generation) === size) return
    lateRead.set(generation, size)
    if (acceptedWrite(await store.readCold(source).catch(() => []), frozen.head)) logger?.warn(LOG.lateWrite, generation, source)
  }

  return Object.freeze({ coverageOf, plan, record, commit, finish, late })
}

/** `value`'s fields named by `shape`'s keys (the identity record() compares). */
const pick = (value, shape) => Object.fromEntries(Object.keys(shape).map((key) => [key, value[key]]))