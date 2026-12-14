/** Confined, read-only subset of DSH's FileSystem for a single skill library. */
import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import path from 'node:path'

export const SKILL_FILE = Object.freeze({
  encoding: 'utf-8',
  singleLink: 1,
})

/** Error codes the native provider reads as "absent" or "not text"; anything else is a failure. */
const NATIVE_FS_CODE = Object.freeze({ notFound: 'FS_NOT_FOUND', notText: 'FS_NOT_TEXT' })
/** The store's own failure for a library root that is not a real directory (mapped to unsafe-entry). */
export const UNSAFE_ROOT_CODE = 'SKILLS_ROOT_UNSAFE'
/** Node errno codes the store branches on. */
export const ERRNO = Object.freeze({ absent: 'ENOENT', notDirectory: 'ENOTDIR', exists: 'EEXIST' })
/** The service name the native provider reads its filesystem from. */
export const FS_SERVICE = 'fs'
export const FS_TYPE = Object.freeze({ file: 'file', directory: 'directory', other: 'other' })
/** The stat `version` of an entry with no inode of its own to describe (the virtual draft, the root). */
export const UNVERSIONED = ''
export const ENTRY = Object.freeze({ absent: 'absent', link: 'link', directory: 'directory', file: 'file', other: 'other' })

const MESSAGE = Object.freeze({
  unsafeRoot: 'the skills root is not a real directory',
  outside: 'outside the skills root',
  notFile: 'not a confined skill file',
  changed: 'the skill file changed while it was opened',
  notText: 'the skill file is not UTF-8 text',
  notDirectory: 'not a confined directory',
})

function fsError(code, message) {
  return Object.assign(new Error(message), { code })
}

/** Lexical containment only: no link is resolved. */
const inside = (root, file) => {
  const relative = path.relative(root, file)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

const absentCode = (error) => error?.code === ERRNO.absent || error?.code === ERRNO.notDirectory
/** A regular file with exactly one name: a hardlink could alias a file outside the root. */
const isSingleLinkFile = (info) => info.isFile() && info.nlink === SKILL_FILE.singleLink

async function lstatOrAbsent(file) {
  try { return await lstat(file) } catch (error) { if (absentCode(error)) return undefined; throw error }
}

function kindOf(info) {
  if (info === undefined) return ENTRY.absent
  if (info.isSymbolicLink()) return ENTRY.link
  if (info.isDirectory()) return ENTRY.directory
  if (info.isFile()) return ENTRY.file
  return ENTRY.other
}

/**
 * Bind one library lazily. The caller chooses which ancestors to canonicalize; the returned
 * absolute root itself and every component below it must pass lstat. Only fileSystem goes
 * to the native provider. The private writer also uses walk for its pre-commit checks.
 * @param {() => Promise<string>} resolveRoot - trusted anchor, retried only on failure.
 */
export function createConfinedSkillReader(resolveRoot) {
  let anchored
  function root() {
    anchored ??= resolveRoot().catch((error) => { anchored = undefined; throw error })
    return anchored
  }

  /**
   * Walk `file` from the root with lstat. The root must be a real directory; any component that
   * is a link stops the walk as ENTRY.link, so nothing behind it is touched.
   * @returns {Promise<{kind: string, info?: import('node:fs').Stats}>}
   */
  async function walk(file) {
    const base = await root()
    // A caller can supply a foreign target without resolve(). Never check a normalized path
    // and then open a different one (for example a symlink followed by a parent segment).
    if (!path.isAbsolute(file) || path.normalize(file) !== file || !inside(base, file)) return { kind: ENTRY.absent }
    const rootKind = kindOf(await lstatOrAbsent(base))
    if (rootKind === ENTRY.absent) return { kind: ENTRY.absent }
    if (rootKind !== ENTRY.directory) throw fsError(UNSAFE_ROOT_CODE, MESSAGE.unsafeRoot)
    let current = base
    let info
    for (const segment of path.relative(base, file).split(path.sep).filter(Boolean)) {
      if (info !== undefined && !info.isDirectory()) return { kind: ENTRY.absent }
      current = path.join(current, segment)
      info = await lstatOrAbsent(current)
      const kind = kindOf(info)
      if (kind === ENTRY.absent || kind === ENTRY.link) return { kind }
    }
    return { kind: info === undefined ? ENTRY.directory : kindOf(info), info }
  }

  const target = (file) => Object.freeze({ targetKey: file, displayPath: file })
  const safeFile = (walked) => walked.kind === ENTRY.file && isSingleLinkFile(walked.info)

  /** Read one confined regular file without following a final link; the open must be the walked inode. */
  async function readConfined(file, signal) {
    signal?.throwIfAborted()
    const walked = await walk(file)
    if (!safeFile(walked)) throw fsError(NATIVE_FS_CODE.notFound, MESSAGE.notFile)
    // O_NONBLOCK: a FIFO swapped in after the walk must not block the open; the inode check refuses it.
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await handle.stat()
      if (!isSingleLinkFile(info) || info.ino !== walked.info.ino) throw fsError(NATIVE_FS_CODE.notFound, MESSAGE.changed)
      const bytes = await handle.readFile({ signal })
      try { return new TextDecoder(SKILL_FILE.encoding, { fatal: true }).decode(bytes) }
      catch { throw fsError(NATIVE_FS_CODE.notText, MESSAGE.notText) }
    } finally { await handle.close() }
  }

  /** The restricted reader the native provider uses instead of the stock Node reader. */
  const fileSystem = Object.freeze({
    async resolve(file) {
      const resolved = path.resolve(file)
      if (!inside(await root(), resolved)) throw fsError(NATIVE_FS_CODE.notFound, MESSAGE.outside)
      return target(resolved)
    },
    processPath: (resolved) => resolved.displayPath,
    async stat(resolved, signal) {
      signal?.throwIfAborted()
      const walked = await walk(resolved.displayPath)
      if (walked.kind === ENTRY.absent) return undefined
      const type = walked.kind === ENTRY.directory ? FS_TYPE.directory : safeFile(walked) ? FS_TYPE.file : FS_TYPE.other
      return { type, version: walked.info ? `${walked.info.ino}:${walked.info.mtimeMs}:${walked.info.size}` : UNVERSIONED, size: walked.info?.size }
    },
    readText: (resolved, signal) => readConfined(resolved.displayPath, signal),
    async listDir({ displayPath }, signal) {
      signal?.throwIfAborted()
      const walked = await walk(displayPath)
      if (walked.kind !== ENTRY.directory) throw fsError(NATIVE_FS_CODE.notFound, MESSAGE.notDirectory)
      // Dirents describe the entry itself, never a link target: a link lists as "other" and
      // native discovery skips it without opening it. At the root only directories count: the
      // library is `<name>/SKILL.md` (S5), so a stray flat `*.md` there is never a skill that
      // update and remove could not address. Order is left to native discovery, which sorts.
      const atRoot = displayPath === await root()
      const entries = await readdir(displayPath, { withFileTypes: true })
      return entries.map((entry) => ({
        name: entry.name,
        type: entry.isDirectory() ? FS_TYPE.directory : entry.isFile() && !atRoot ? FS_TYPE.file : FS_TYPE.other,
        target: target(path.join(displayPath, entry.name)),
      }))
    },
  })

  return Object.freeze({ root, fileSystem, walk })
}
