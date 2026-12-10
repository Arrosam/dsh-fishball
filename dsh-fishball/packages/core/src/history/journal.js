/**
 * History trim's own files under `<home>/fishball/` (ARCHITECTURE.md §1.2, §2.1, §2.3, §2.5; block
 * B4): the manager pointer `chat.json` and, per generation, `history/<g>/` with journal.json,
 * manifest.json, seqmap.json and the backup folder. The only module that knows these files' layout
 * and format; every write is durable.js's fsynced atomic write and every read is validated by
 * schema.js and fails closed (§5.1 HT-JNL): a truncated or corrupt journal never drives a step.
 *
 * The journal also guards its state machine: a write may only follow an edge of HISTORY.transitions
 * (see legalTransition), so a coordinator defect cannot skip a step or leave a terminal state.
 * Read-check-write is not atomic across writers; the coordinator is the journal's one writer and
 * holds the process lock (fence.js) while it writes.
 *
 * Generations are write-once and never removed (§2.10 I1): an attempt that ends rolled-back keeps its folder,
 * and the next attempt takes nextGeneration(). The pointer's `generation` is the published one.
 */
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { HISTORY } from './constants.js'
import { JournalSchema, ManifestSchema, PointerSchema, SeqMapSchema } from './schema.js'
import { createDurableFiles, DURABLE, serialize } from './durable.js'
import { HistoryError } from './errors.js'

const { state: STATE, onFailure: ON_FAILURE, logCode: CODE } = HISTORY

const JOURNAL = Object.freeze({
  // chat.json holds a session id and two short fields; anything larger is not ours (session.js's
  // established limit, which older cores still apply when they read the extended pointer).
  pointerChars: 4096,
  /** The failure edges each HISTORY.onFailure policy allows (§2.10); defer stays put. */
  failureEdges: Object.freeze({
    [ON_FAILURE.rollBack]: Object.freeze([STATE.rolledBack, STATE.paused]),
    [ON_FAILURE.rollBackUnlessWritten]: Object.freeze([STATE.rolledBack, STATE.paused]),
    // A deferral journals nothing; a failure that is not one (a stale plan's rebuild) still ends the generation.
    [ON_FAILURE.defer]: Object.freeze([STATE.rolledBack, STATE.paused]),
  }),
  /**
   * `done` is terminal for the table but still watched (§2.10 I5, I6): a pointer moved back to the source or a late
   * write to it ends the generation rolled-back (the flip) or paused.
   */
  doneEdges: Object.freeze([STATE.rolledBack, STATE.paused]),
  /** Journal fields fixed for a generation's whole life. */
  identity: Object.freeze(['version', 'generation', 'sourceSessionId', 'trigger']),
  /** HistoryError.reason of a write the state machine refuses. */
  refused: 'transition',
  /** HistoryError.reason of a journal outside its own folder or naming one session twice (review P1-7). */
  ownership: 'ownership',
  /** HistoryError.reason of a pointer with a usable id beside invalid history fields (fails closed). */
  pointerFields: 'pointer-fields',
  generationName: /^(0|[1-9]\d*)$/,
  message: Object.freeze({ paths: 'history journal: directory and pointerFile must be absolute paths' }),
})

/**
 * Whether the journal may go from `from` to `to`: the same state (flag updates, the fence's defer,
 * complete's forward-only retry), the table's next state, the failure policy's edges, or recovery's
 * retry from planned with reused archives (§2.5, HISTORY.recovery.reuseArchives). Terminal states
 * (no table row) admit nothing.
 */
export function legalTransition(from, to) {
  if (from === STATE.done) return JOURNAL.doneEdges.includes(to)
  const row = Object.hasOwn(HISTORY.transitions, from) ? HISTORY.transitions[from] : undefined
  if (row === undefined) return false
  if (to === from || to === row.next) return true
  if (to === STATE.planned && HISTORY.recovery.reuseArchives.includes(from)) return true
  return JOURNAL.failureEdges[row.onFailure].includes(to)
}

/** A pointer without `generation` is generation 0: what older cores wrote (never rotated). */
export const generationOf = (pointer) => pointer.generation ?? HISTORY.firstGeneration

/** Validate with a schema.js schema; a mismatch is a HistoryError with `code` and `reason`. */
function validated(schema, value, code, reason = DURABLE.read.shape) {
  try { return schema(value) } catch (cause) { throw new HistoryError(code, reason, cause) }
}

/**
 * A pointer naming a session beside invalid `generation`/`manifest` fields is history's, damaged:
 * its own reason, so session.js fails closed instead of ignoring it and creating a second manager
 * (owner, 2026-12-06). One without a usable id stays the legacy "names no session" shape.
 */
const pointerReason = (raw) => typeof raw?.[HISTORY.pointer.sessionId] === 'string' && raw[HISTORY.pointer.sessionId] !== '' ? JOURNAL.pointerFields : DURABLE.read.shape

function admits(stored, next) {
  if (stored === undefined) return next.state === STATE.pending
  return legalTransition(stored.state, next.state) && JOURNAL.identity.every((key) => isDeepStrictEqual(stored[key], next[key]))
}

/**
 * @param {{directory: string, pointerFile: string, files?: ReturnType<typeof createDurableFiles>, now?: () => number}} options
 *   `directory` is `<home>/fishball`, `pointerFile` its chat.json (both owned by session.js).
 */
export function createJournalStore({ directory, pointerFile, files = createDurableFiles(undefined, { root: directory }), now = Date.now } = {}) {
  if (![directory, pointerFile].every((value) => typeof value === 'string' && path.isAbsolute(value))) throw new TypeError(JOURNAL.message.paths)
  const historyFolder = path.join(directory, HISTORY.files.directory)

  function paths(generation) {
    const folder = path.join(historyFolder, String(generation))
    const { journal, manifest, seqMap, backup } = HISTORY.files
    return { folder, journal: path.join(folder, journal), manifest: path.join(folder, manifest), seqMap: path.join(folder, seqMap), backup: path.join(folder, backup) }
  }

  /** One read rule for every history file: absent is undefined, anything else must match its schema. */
  async function read(file, schema, options, reasonOf) {
    const raw = await files.readJson(file, options)
    return raw === undefined ? undefined : validated(schema, raw, CODE.corrupt, reasonOf?.(raw))
  }

  async function write(file, schema, value, code = CODE.corrupt) {
    const valid = validated(schema, value, code)
    await files.writeJson(file, valid)
    return valid
  }

  /**
   * A journal names its own generation's folder and distinct sessions (review P1-7): a shape-valid journal
   * that lists the source as an archive, or lies in another generation's folder, is corrupt, so nothing acts
   * on its word.
   */
  function owned(journal, generation) {
    const ids = [journal.sourceSessionId, journal.successor?.sessionId, ...journal.archives.map(({ sessionId }) => sessionId)].filter((id) => id !== undefined)
    if (journal.generation !== generation || new Set(ids).size !== ids.length) throw new HistoryError(CODE.corrupt, JOURNAL.ownership)
    return journal
  }

  const readJournal = async (generation) => {
    const journal = await read(paths(generation).journal, JournalSchema)
    return journal === undefined ? undefined : owned(journal, generation)
  }

  async function writeJournal(next) {
    const journal = owned(validated(JournalSchema, { ...next, updatedAt: now() }, CODE.corrupt), next?.generation)
    if (!admits(await readJournal(journal.generation), journal)) throw new HistoryError(CODE.corrupt, JOURNAL.refused)
    await files.writeJson(paths(journal.generation).journal, journal)
    return journal
  }

  async function generations() {
    const names = await files.list(historyFolder)
    return names.filter((name) => JOURNAL.generationName.test(name)).map(Number).sort((a, b) => a - b)
  }

  /** The newest generation's journal; a folder without one never started (its journal is written first). */
  async function latestJournal() {
    for (const generation of (await generations()).reverse()) {
      const journal = await readJournal(generation)
      if (journal !== undefined) return journal
    }
    return undefined
  }

  async function nextGeneration(pointer) {
    const published = pointer === undefined ? HISTORY.firstGeneration : generationOf(pointer)
    return Math.max(published, ...await generations()) + 1
  }

  /** A pointer chat.json may hold: valid, and within the limit older cores (which read only `sessionId`) apply. */
  function pointerOf(pointer) {
  }

    return valid
  }

  /**
   * The rotation's switch (§2.10 I2): chat.json becomes `pointer` only while it holds `expected` (durable.js swap);
   * `check` runs right before the switch.
   */
  async function writePointer(pointer, expected, check) {
    const valid = pointerOf(pointer)
    await files.swap(pointerFile, valid, expected, check)
    return valid
  }

  /**
   * The first manager's record (session.js): written only while no valid pointer exists, inside the manager's
   * activation slot, so it never races a rotation (which needs a pointer); a damaged file it replaces was never ours.
   */
  async function recordPointer(pointer) {
    const valid = pointerOf(pointer)
    await files.writeJson(pointerFile, valid)
   * The rotation's switch (§2.10 I2): chat.json becomes `pointer` only while it holds `expected` (durable.js swap);
   * `check` runs right before the switch.
   */
  async function writePointer(pointer, expected, check) {
    /** `<home>/fishball`: the topmost folder history makes durable (durable.js makeDirectory). */
    directory,
    const valid = pointerOf(pointer)
    await files.swap(pointerFile, valid, expected, check)
    return valid
  }

  /**
    recordPointer,
    /** A crash inside a switch left no chat.json: its aside copy goes back (start-up recovery, before any read). */
    repairPointer: () => files.repair(pointerFile),
   * The first manager's record (session.js): written only while no valid pointer exists, inside the manager's
   * activation slot, so it never races a rotation (which needs a pointer); a damaged file it replaces was never ours.
   */
  async function recordPointer(pointer) {
    const valid = pointerOf(pointer)
    await files.writeJson(pointerFile, valid)
    return valid
  }

  return Object.freeze({
    paths,
    /** The rotation's process lock (fence.js), beside the generation folders. */
    lockFile: path.join(historyFolder, HISTORY.files.lock),
    manifestRef: (generation) => path.posix.join(HISTORY.files.directory, String(generation), HISTORY.files.manifest),
    readPointer: () => read(pointerFile, PointerSchema, { maxChars: JOURNAL.pointerChars }, pointerReason),
    writePointer,
    recordPointer,
    /** A crash inside a switch left no chat.json: its aside copy goes back (start-up recovery, before any read). */
    repairPointer: () => files.repair(pointerFile),
    readJournal,
    writeJournal,
    generations,
    latestJournal,
    nextGeneration,
    readManifest: (generation) => read(paths(generation).manifest, ManifestSchema),
    writeManifest: (manifest) => write(paths(manifest?.generation).manifest, ManifestSchema, manifest),
    readSeqMap: (generation) => read(paths(generation).seqMap, SeqMapSchema),
    writeSeqMap: (generation, seqMap) => write(paths(generation).seqMap, SeqMapSchema, seqMap),
    backupPath: (generation, name) => path.join(paths(generation).backup, name),
  })
}
