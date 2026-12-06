/**
 * Crash-durable files for history trim (ARCHITECTURE.md §1.2, §2.4; block B4). DSH's
 * `writeFileAtomic` renames atomically but leaves fsync out ("crash durability is out of scope"), so
 * history's commit points (journal, pointer, backup) need this small layer: write a temp sibling,
 * fsync it, rename it over the target, fsync the directory. A crash then leaves either the old or the
 * new complete file, and a renamed file survives power loss. Every filesystem call goes through one
 * injected port (node:fs/promises by default) so tests can observe the fsync order and inject faults.
 *
 * The temp name is fixed (`<file>.tmp`, as session.js always wrote it), not random: a temp left by a
 * crash is overwritten by the next write instead of piling up. Writers are serialized by the
 * coordinator and its process lock (fence.js), never by this module. Nothing here deletes a file
 * (ARCHITECTURE.md §2.10 I1); the only names unlinked are this module's own temps.
 */
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import * as nodeFs from 'node:fs/promises'
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'

export const DURABLE = Object.freeze({
  // History files name sessions; like chat.json they are the profile owner's only.
  fileMode: 0o600,
  directoryMode: 0o700,
  // One digest for every history file and log (HISTORY.digest, shared with SessionStore's eventsDigest).
  digest: HISTORY.digest.algorithm,
  digestEncoding: HISTORY.digest.encoding,
  newline: '\n',
  /** HistoryError.reason for a file that exists but cannot be one we wrote. */
  read: Object.freeze({ tooLarge: 'too-large', notJson: 'not-json', shape: 'shape' }),
  flag: Object.freeze({ write: 'w', read: 'r', update: 'r+' }),
  errno: Object.freeze({ missing: 'ENOENT', noSpace: 'ENOSPC', exists: 'EEXIST' }),
  // Windows cannot open a directory to fsync it; NTFS journals the rename's metadata itself.
  noDirectorySync: 'win32',
})

/** JSON as every history file stores it: one line, newline-terminated (chat.json's established form). */
export const serialize = (value) => JSON.stringify(value) + DURABLE.newline

const isMissing = (error) => error?.code === DURABLE.errno.missing
const ignoreMissing = (error) => { if (!isMissing(error)) throw error }
/** ENOSPC means "no space" to the coordinator (§2.6), whichever write hit it. */
const spaceAware = (error) => error?.code === DURABLE.errno.noSpace ? new HistoryError(HISTORY.logCode.noSpace, undefined, error) : error

/**
 * @param {typeof nodeFs} [fs] - the node:fs/promises surface used: open, rename, link, mkdir, readFile,
 *   readdir, rm, copyFile, statfs.
 * @param {{root?: string}} [options] - `root`: the topmost folder makeDirectory makes durable (`<home>/fishball`)
 */
export function createDurableFiles(fs = nodeFs, { root } = {}) {
  /** Open, run `fn`, fsync and close: the one place a file's content is made durable. */
  async function synced(file, flag, fn) {
    const handle = await fs.open(file, flag, DURABLE.fileMode)
    try {
      await fn(handle)
      await handle.sync()
    } finally {
      await handle.close()
    }
  }

  async function syncDirectory(directory) {
    if (process.platform === DURABLE.noDirectorySync) return
    const handle = await fs.open(directory, DURABLE.flag.read)
    try { await handle.sync() } finally { await handle.close() }
  }

  /**
   * Create `directory` and any missing parent, then fsync the parent of every folder from `directory` up to `root`
   * (without a root: up to the first one created, else `directory` itself), on every call (review P2-11, §2.10 I7):
   * a new generation folder must survive power loss before the journal that names it, and a retry after a failed
   * sync must not skip a folder only because it now exists.
   */
  async function makeDirectory(directory) {
    const first = await fs.mkdir(directory, { recursive: true, mode: DURABLE.directoryMode })
    const top = root ?? first ?? directory
    for (let current = directory; ; current = path.dirname(current)) {
      await syncDirectory(path.dirname(current))
      if (current === top || path.dirname(current) === current) return
    }
  }

  /** The commit protocol of every write but the pointer's switch: `fill` leaves a synced temp, which then replaces `file`. */
  async function commit(file, fill) {
    const directory = path.dirname(file)
    const temp = file + HISTORY.files.tempSuffix
    await makeDirectory(directory)
    try {
      await fill(temp)
      await fs.rename(temp, file)
    } catch (error) {
      await fs.rm(temp, { force: true })
      throw spaceAware(error)
    }
    await syncDirectory(directory)
  }

  const fillJson = (value) => (temp) => synced(temp, DURABLE.flag.write, (handle) => handle.writeFile(serialize(value)))
  const writeJson = (file, value) => commit(file, fillJson(value))

  /** The pointer's compare-and-swap failure (§2.10 I2): the pointer on disk is not the one expected, or a competitor wrote one. */
  const moved = (cause) => new HistoryError(HISTORY.logCode.publishFailed, HISTORY.rotation.moved, cause)
  /** Link `from` to `to` unless `to` exists (a competitor's pointer is never overwritten). */
  const linkBack = (from, to) => fs.link(from, to).catch((error) => { if (error?.code !== DURABLE.errno.exists) throw error })

  /**
   * §2.10 I2: replace `file` by `value` only while it holds `expected`, never overwriting a pointer written by anyone
   * else. The current file is renamed aside (`<file>.prev`: exactly the file present now, kept afterwards), compared,
   * and the synced temp is hard-linked in its place (EEXIST: a competitor wrote one meanwhile, theirs stays), then the
   * folder is fsynced. Every error after the aside rename puts `expected` back. `check` runs right before the rename.
   * @throws {HistoryError} publish-failed (`moved` when the pointer was not `expected`); pointer-unknown when even the
   *   restore failed (the pointer on disk is uncertain)
   */
  async function swap(file, value, expected, check) {
    const directory = path.dirname(file)
    const temp = file + HISTORY.files.tempSuffix
    const aside = file + HISTORY.files.asideSuffix
    await makeDirectory(directory)
    // A temp may still be linked to the pointer after a crash: drop the name before writing, never write through it.
    await fs.rm(temp, { force: true })
    try {
      await fillJson(value)(temp)
      await check?.()
      // No pointer expected: the link alone is the compare-and-swap. A pointer that already holds `value` (someone wrote
      // the same switch) is the switch done: it is taken aside and put back.
      if (expected !== undefined && !await takeAside(file, aside, expected, value)) return
      await place(file, temp, value, expected, expected === undefined ? undefined : aside)
    } finally {
      // Best effort: the switch is decided by now, and a temp that cannot be dropped is overwritten next time.
      await fs.rm(temp, { force: true }).catch(() => {})
    }
  }

  /**
   * Move exactly the current pointer aside; true when it is `expected` (the switch goes on). Otherwise it is put back:
   * false when it already holds `value`, else moved. A rename that reports an error may still have moved it, so the
   * pointer is put back then too (I2: nothing reads an absent pointer).
   */
  async function takeAside(file, aside, expected, value) {
    try {
      await fs.rename(file, aside)
    } catch (error) {
      if (isMissing(error)) throw moved(error)
      await restore(file, () => linkBack(aside, file), error)
    }
    const current = await readJson(aside).catch(() => undefined)
    if (isDeepStrictEqual(current, expected)) return true
    const done = isDeepStrictEqual(current, value)
    await restore(file, () => linkBack(aside, file), done ? undefined : moved())
    return false
  }

  /**
   * The switch proper: link the temp in and make it durable, or put the aside pointer back (I2). Without one (no
   * pointer was expected) an undurable link cannot be undone without unlinking it, so it is uncertain.
   */
  async function place(file, temp, value, expected, aside) {
    try {
      await fs.link(temp, file)
    } catch (error) {
      if (error?.code !== DURABLE.errno.exists) await restore(file, aside && (() => linkBack(aside, file)), error)
      else await raced(file, value, expected, error)
    }
    try {
      await syncDirectory(path.dirname(file))
    } catch (error) {
      // Only our own pointer is replaced by the old one: a competitor's stays.
      await restore(file, aside && (async () => { if (isDeepStrictEqual(await readJson(file), value)) await fs.rename(aside, file) }), error)
    }
  }

  /**
   * Another writer created `file` between the aside rename and the link; it stays. Holding this very switch, the switch is
   * done (made durable by the caller); holding the expected pointer, nothing switched (a plain failure: the pointer is
   * as before); anything else is a competitor (moved).
   */
  async function raced(file, value, expected, error) {
    const current = await readJson(file).catch(() => undefined)
    if (isDeepStrictEqual(current, value)) return
    throw isDeepStrictEqual(current, expected) ? new HistoryError(HISTORY.logCode.publishFailed, undefined, error) : moved(error)
  }

  /** Put the expected pointer back after a failed switch; a restore that fails too (or none) leaves the pointer uncertain. */
  async function restore(file, putBack, cause) {
    try {
      if (putBack === undefined) throw cause ?? new Error()
      await putBack()
      await syncDirectory(path.dirname(file))
    } catch (failed) {
      throw new HistoryError(HISTORY.logCode.pointerUnknown, undefined, failed)
    }
    if (cause === undefined) return
    throw cause instanceof HistoryError ? cause : new HistoryError(HISTORY.logCode.publishFailed, undefined, cause)
  }

  /** After a crash between the aside rename and the link (§2.10 I2): no `file`, so its aside copy is linked back. */
  async function repair(file) {
    try {
      await fs.link(file + HISTORY.files.asideSuffix, file)
    } catch (error) {
      if (isMissing(error) || error?.code === DURABLE.errno.exists) return
      throw error
    }
    await syncDirectory(path.dirname(file))
  }

  /** Parsed JSON, or undefined when the file is absent; a file we could not have written is corrupt. */
  async function readJson(file, { maxChars } = {}) {
    let raw
    try {
      raw = await fs.readFile(file, HISTORY.files.encoding)
    } catch (error) {
      ignoreMissing(error)
      return undefined
    }
    if (maxChars !== undefined && raw.length > maxChars) throw new HistoryError(HISTORY.logCode.corrupt, DURABLE.read.tooLarge)
    try { return JSON.parse(raw) } catch (cause) { throw new HistoryError(HISTORY.logCode.corrupt, DURABLE.read.notJson, cause) }
  }

  /** Byte length and sha256 of a streamed read (a manager log is tens of MB; it is never held in memory). */
  async function digestOf(file) {
    const handle = await fs.open(file, DURABLE.flag.read)
    try {
      const hash = createHash(DURABLE.digest)
      let bytes = 0
      for await (const chunk of handle.createReadStream({ autoClose: false })) {
        hash.update(chunk)
        bytes += chunk.length
      }
      return { bytes, sha256: hash.digest(DURABLE.digestEncoding) }
    } finally {
      await handle.close()
    }
  }

  /**
   * The backup step (§2.4 backed-up): a durable copy whose re-read digest must equal the source's.
   * The source is the fenced old log, so it cannot change between the two reads.
   */
  async function copyWithDigest(from, to) {
    await commit(to, async (temp) => {
      await fs.copyFile(from, temp)
      // copyFile carries the source's mode; the backup holds the whole conversation, so owner-only.
      await synced(temp, DURABLE.flag.update, (handle) => handle.chmod(DURABLE.fileMode))
    })
    const [source, copy] = await Promise.all([digestOf(from), digestOf(to)])
    // A mismatched copy is kept (§2.10 I1: nothing is deleted); it is never journaled, so nothing relies on it.
    if (source.bytes !== copy.bytes || source.sha256 !== copy.sha256) throw new HistoryError(HISTORY.logCode.corrupt)
    return source
  }

  async function freeBytes(directory) {
    const { bavail, bsize } = await fs.statfs(directory)
    return bavail * bsize
  }

  async function ensureSpace(directory, bytes) {
    if (await freeBytes(directory) < bytes) throw new HistoryError(HISTORY.logCode.noSpace)
  }

  /** Entry names of a folder; an absent folder has none. */
  async function list(directory) {
    try { return await fs.readdir(directory) } catch (error) { ignoreMissing(error); return [] }
  }

  return Object.freeze({ writeJson, readJson, swap, repair, makeDirectory, syncDirectory, digestOf, copyWithDigest, freeBytes, ensureSpace, list })
}