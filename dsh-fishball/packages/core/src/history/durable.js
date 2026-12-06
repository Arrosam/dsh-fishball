/**
 * Crash-durable files for history trim (ARCHITECTURE.md §1.2, §2.4; block B4). DSH's
 * `writeFileAtomic` renames atomically but leaves fsync out ("crash durability is out of scope"), so
 * history's commit points (journal, manifest, pointer) need this small layer: write a temp sibling,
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
import { createHash, randomUUID } from 'node:crypto'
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

/** The names a switch leaves beside the pointer, newest first: a take-back's, then the aside copy. */
const SPARE = Object.freeze([HISTORY.files.takenSuffix, HISTORY.files.asideSuffix])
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
  /** A name of this write only (never shared with another writer, so no two writers fill one temp). */
  const own = (file) => file + '.' + randomUUID() + HISTORY.files.tempSuffix
  /** Whether a pointer file's text is `expected`: its exact text, or a value it parses to. */
  const holds = (text, expected) => (typeof expected === 'string' ? text === expected : isDeepStrictEqual(parsed(text), expected))
  const parsed = (text) => { try { return JSON.parse(text) } catch { return undefined } }
  const textOf = (file) => fs.readFile(file, HISTORY.files.encoding).catch((error) => { ignoreMissing(error) })

  /**
   * Put `from` back as `file` with a link (create-if-absent: a pointer another writer installed meanwhile is never
   * overwritten; then the ownership is uncertain and the caller stops) and drop the `from` name, so the two names
   * never share one file (a later rename onto an alias would do nothing).
   * @throws {HistoryError} pointer-unknown when it cannot be put back; else `cause` (publish-failed), if any
   */
  async function putBack(file, from, cause) {
    try {
      await fs.link(from, file)
      await fs.rm(from, { force: true })
      await syncDirectory(path.dirname(file))
    } catch (failed) {
      throw new HistoryError(HISTORY.logCode.pointerUnknown, undefined, failed)
    }
    if (cause !== undefined) throw cause instanceof HistoryError ? cause : new HistoryError(HISTORY.logCode.publishFailed, undefined, cause)
  }

  /**
   * §2.10 I2: replace `file` by `value` only while it holds `expected` (undefined: no file; a string: exactly that text),
   * never overwriting a pointer anyone else wrote. Every write fills its own temp. The current file is renamed aside
   * (`<file>.prev`: exactly the file present now, kept afterwards) and compared; the temp is hard-linked in its place
   * (create-if-absent) and the folder fsynced. Holding `value` already, the pointer is the switch done. After a failed
   * folder fsync the installed file is taken back only while it is ours; another writer's stays and the caller stops.
   * Callers serialize their writes (journal.js's pointer lock). `check` runs right before the switch.
   * @throws {HistoryError} publish-failed (`moved`: not `expected`, or a competitor); pointer-unknown when uncertain
   */
  async function swap(file, value, expected, check) {
    const directory = path.dirname(file)
    const temp = own(file)
    const aside = file + HISTORY.files.asideSuffix
    await makeDirectory(directory)
    await tidy(file)
    try {
      await fillJson(value)(temp)
      await check?.()
      if (expected !== undefined) {
        try { await fs.rename(file, aside) } catch (error) { if (isMissing(error)) throw moved(error); return await putBack(file, aside, error) }
        const current = await textOf(aside)
        if (!holds(current, expected)) return await putBack(file, aside, holds(current, value) ? undefined : moved())
      }
      try {
        await fs.link(temp, file)
      } catch (error) {
        const current = await textOf(file)
        if (current === undefined && expected === undefined) throw new HistoryError(HISTORY.logCode.publishFailed, undefined, error)
        if (current === undefined) return await putBack(file, aside, error)
        if (!holds(current, value)) throw holds(current, expected) ? new HistoryError(HISTORY.logCode.publishFailed, undefined, error) : moved(error)
      }
      try { await syncDirectory(directory) } catch (error) { await takeBack(file, value, expected === undefined ? undefined : aside, error) }
    } finally {
      // Best effort: the switch is decided by now; a temp that cannot be dropped is only a stray name.
      await fs.rm(temp, { force: true }).catch(() => {})
    }
  }

  /**
   * A switch whose folder fsync failed: the file goes back to `aside` only while it is ours, else it stays (uncertain).
   * It is taken under the fixed `.taken` name and dropped only once known to be ours, so a crash at any point leaves a
   * state repair reads back: no `file` beside `.taken` (put back first), or beside the aside copy alone.
   */
  async function takeBack(file, value, aside, cause) {
    const taken = file + HISTORY.files.takenSuffix
    try { await fs.rename(file, taken) } catch (failed) { throw new HistoryError(HISTORY.logCode.pointerUnknown, undefined, failed) }
    if (aside === undefined || !holds(await textOf(taken), value)) {
      await putBack(file, taken)
      throw new HistoryError(HISTORY.logCode.pointerUnknown, undefined, cause)
    }
    await fs.rm(taken, { force: true })
    await putBack(file, aside, cause)
  }

  /** The (dev, inode) of a name, or undefined when it is absent. */
  const inode = (name) => fs.stat(name).then(({ dev, ino }) => dev + ':' + ino, ignoreMissing)

  /**
   * Before every switch and repair (§2.10 I2): a crash between a put-back's link and its unlink left two names on one
   * file, so the extra name goes (a rename onto an alias does nothing, and repair would skip the pair); a `.taken` beside
   * a distinct `file` (another writer's pointer won) is no longer the pointer and moves to a temp name of its own (kept).
   */
  async function tidy(file) {
    const [current, ...others] = await Promise.all([file, ...SPARE.map((suffix) => file + suffix)].map(inode))
    if (current === undefined) return
    for (const [at, suffix] of SPARE.entries()) {
      if (others[at] === current) await fs.rm(file + suffix, { force: true })
      else if (others[at] !== undefined && suffix === HISTORY.files.takenSuffix) await fs.rename(file + suffix, own(file))
    }
  }

  /**
   * After a crash inside a switch (§2.10 I2): no `file`, so the newest copy goes back (no alias): the one a take-back
   * moved off it, else the aside copy; never the aside copy while a taken one exists.
   */
  async function repair(file) {
    await tidy(file)
    if (await textOf(file) !== undefined) return
    for (const suffix of SPARE) if (await textOf(file + suffix) !== undefined) return putBack(file, file + suffix)
  }

  /** Parsed JSON of a file's `raw` text, or undefined when it is absent; a file we could not have written is corrupt. */
  function parseJson(raw, { maxChars } = {}) {
    if (raw === undefined) return undefined
    if (maxChars !== undefined && raw.length > maxChars) throw new HistoryError(HISTORY.logCode.corrupt, DURABLE.read.tooLarge)
    try { return JSON.parse(raw) } catch (cause) { throw new HistoryError(HISTORY.logCode.corrupt, DURABLE.read.notJson, cause) }
  }
  const readJson = async (file, options) => parseJson(await textOf(file), options)

  /**
   * Byte length and sha256 of a streamed read of `file`, or of its first `length` bytes (a manager log is tens of MB; it is
   * never held in memory). The rotation journals a source log's at the fence (§2.10 I4, I6).
   */
  async function digestOf(file, length) {
    const handle = await fs.open(file, DURABLE.flag.read)
    try {
      const hash = createHash(DURABLE.digest)
      let bytes = 0
      // A stream's `end` is inclusive, so an empty prefix reads nothing at all.
      const chunks = length === 0 ? [] : handle.createReadStream({ autoClose: false, ...(length === undefined ? {} : { end: length - 1 }) })
      for await (const chunk of chunks) {
        hash.update(chunk)
        bytes += chunk.length
      }
      return { bytes, sha256: hash.digest(DURABLE.digestEncoding) }
    } finally {
      await handle.close()
    }
  }

  /** Entry names of a folder; an absent folder has none. */
  async function list(directory) {
    try { return await fs.readdir(directory) } catch (error) { ignoreMissing(error); return [] }
  }

  return Object.freeze({ writeJson, readJson, parseJson, readText: textOf, swap, repair, makeDirectory, syncDirectory, digestOf, list })
}
