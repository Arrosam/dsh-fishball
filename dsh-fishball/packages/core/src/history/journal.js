/**
 * History trim's files under `<home>/fishball/` (ARCHITECTURE.md §2.1): the pointer `chat.json` and each generation's
 * journal, manifest and seqmap. The only module that knows their layout; writes are durable.js's, reads are validated
 * by schema.js and fail closed. A journal write may only follow a HISTORY.transitions edge, so a coordinator defect
 * cannot skip a step. Generations are write-once and never removed (§2.5 I1).
 */
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { HISTORY } from './constants.js'
import { JournalSchema, ManifestSchema, PointerSchema, SeqMapSchema } from './schema.js'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { createDurableFiles, DURABLE, serialize } from './durable.js'
import { HistoryError } from './errors.js'

const { state: STATE, logCode: CODE } = HISTORY

const JOURNAL = Object.freeze({
  // chat.json holds a session id and two short fields; anything larger is not ours (session.js's
  // established limit, which older cores still apply when they read the extended pointer).
  pointerChars: 4096,
  /** Journal fields fixed for a generation's whole life. */
  identity: Object.freeze(['version', 'generation', 'sourceSessionId', 'trigger']),
  // HistoryError reasons.
  refused: 'transition',
  ownership: 'ownership',
  pointerFields: 'pointer-fields',
  generationName: /^(0|[1-9]\d*)$/,
  message: Object.freeze({ paths: 'history journal: directory and pointerFile must be absolute paths' }),
})

/** §2.3: the same or next state, the retry back to `planned` before the fence or to `archive-verified` from inside it, or a rollback before publication. */
export function legalTransition(from, to) {
  const row = Object.hasOwn(HISTORY.transitions, from) ? HISTORY.transitions[from] : undefined
  if (row === undefined) return false
  if (to === from || to === row.next) return true
  if (to === STATE.planned && HISTORY.recovery.reuseArchives.includes(from)) return true
  if (to === STATE.archiveVerified && HISTORY.recovery.fenced.includes(from)) return true
  return to === STATE.rolledBack && from !== STATE.published
}

export const generationOf = (pointer) => pointer.generation ?? HISTORY.firstGeneration

function validated(schema, value, code, reason = DURABLE.read.shape) {
  try { return schema(value) } catch (cause) { throw new HistoryError(code, reason, cause) }
}

/** A usable id beside invalid history fields is a damaged pointer: session.js fails closed, never makes a second manager. */
const pointerReason = (raw) => typeof raw?.[HISTORY.pointer.sessionId] === 'string' && raw[HISTORY.pointer.sessionId] !== '' ? JOURNAL.pointerFields : DURABLE.read.shape

function admits(stored, next) {
  if (stored === undefined) return next.state === STATE.pending
  return legalTransition(stored.state, next.state) && JOURNAL.identity.every((key) => isDeepStrictEqual(stored[key], next[key]))
}

/** `directory` is `<home>/fishball`, `pointerFile` its chat.json (both owned by session.js). */
export function createJournalStore({ directory, pointerFile, files = createDurableFiles(undefined, { root: directory }), now = Date.now, lock = withFileLock } = {}) {
  if (![directory, pointerFile].every((value) => typeof value === 'string' && path.isAbsolute(value))) throw new TypeError(JOURNAL.message.paths)
  const historyFolder = path.join(directory, HISTORY.files.directory)

  function paths(generation) {
    const folder = path.join(historyFolder, String(generation))
    const { journal, manifest, seqMap } = HISTORY.files
    return { folder, journal: path.join(folder, journal), manifest: path.join(folder, manifest), seqMap: path.join(folder, seqMap) }
  }

  /** One read rule for every history file: absent is undefined, anything else must match its schema. */
  const valueOf = (raw, schema, reasonOf) => (raw === undefined ? undefined : validated(schema, raw, CODE.corrupt, reasonOf?.(raw)))
  const read = async (file, schema) => valueOf(await files.readJson(file), schema)

  async function write(file, schema, value, code = CODE.corrupt) {
    const valid = validated(schema, value, code)
    await files.writeJson(file, valid)
    return valid
  }

  /** A journal outside its own generation's folder or naming one session twice is corrupt: nothing acts on its word. */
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
    const valid = validated(PointerSchema, pointer, CODE.publishFailed)
    if (serialize(valid).length > JOURNAL.pointerChars) throw new HistoryError(CODE.publishFailed, DURABLE.read.tooLarge)
    return valid
  }

  /** §2.5 I2: one lock on chat.json serializes every pointer write in any process; each still compares before it writes. */
  const locked = async (fn) => {
    await files.makeDirectory(directory)
    return lock(pointerFile, fn)
  }

  /** The rotation's switch (§2.5 I2): chat.json becomes `pointer` only while it holds `expected`. */
  async function writePointer(pointer, expected, check) {
    const valid = pointerOf(pointer)
    await locked(() => files.swap(pointerFile, valid, expected, check))
    return valid
  }

  /** The pointer chat.json's `text` holds (undefined: no file); text that is not one throws its HistoryError. */
  const pointerIn = (text) => valueOf(files.parseJson(text, { maxChars: JOURNAL.pointerChars }), PointerSchema, pointerReason)
  /** Whether `text` is no file, or one readRecord ignores (DURABLE.read: too large, not JSON, names no session). */
  const ignorable = (text) => {
    try { return pointerIn(text) === undefined } catch (error) { return Object.values(DURABLE.read).includes(error?.reason) }
  }

  /**
   * The first manager's record (session.js): create-if-absent, or over `foreign`, the exact text of a file readRecord
   * ignored. Under the lock the same bytes read once are classified, compared with `foreign` and expected by the swap:
   * a read error, any pointer (a damaged one too) or other bytes are never replaced.
   */
  async function recordPointer(pointer, foreign) {
    const valid = pointerOf(pointer)
    await locked(async () => {
      const text = await files.readText(pointerFile)
      if (text !== foreign || !ignorable(text)) throw new HistoryError(CODE.publishFailed, HISTORY.rotation.moved)
      await files.swap(pointerFile, valid, text)
    })
    return valid
  }

  const readPointer = async () => pointerIn(await files.readText(pointerFile))

  return Object.freeze({
    /** `<home>/fishball`: the topmost folder history makes durable (durable.js makeDirectory). */
    directory,
    paths,
    lockFile: path.join(historyFolder, HISTORY.files.lock),
    manifestRef: (generation) => path.posix.join(HISTORY.files.directory, String(generation), HISTORY.files.manifest),
    readPointer,
    /** chat.json's text as it is (readRecord classifies it with pointerIn and keeps an ignored file's for the first record). */
    readPointerText: () => files.readText(pointerFile),
    pointerIn,
    writePointer,
    recordPointer,
    readJournal,
    writeJournal,
    generations,
    latestJournal,
    nextGeneration,
    readManifest: (generation) => read(paths(generation).manifest, ManifestSchema),
    writeManifest: (manifest) => write(paths(manifest?.generation).manifest, ManifestSchema, manifest),
    readSeqMap: (generation) => read(paths(generation).seqMap, SeqMapSchema),
    writeSeqMap: (generation, seqMap) => write(paths(generation).seqMap, SeqMapSchema, seqMap),
  })
}
