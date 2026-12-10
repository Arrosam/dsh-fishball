/**
 * A question card's images (the owner, 2026-12-10): Fishball names absolute local files in ask_user's
 * `images`; core checks each when the card is filed and keeps its own copy with the card, so a later
 * change or deletion of the original never reaches the card. Only PNG, JPEG, GIF and WebP are taken,
 * told apart by their magic bytes (never the extension); the width and height come from the header,
 * read by the small parsers below (no image library: core needs the size only, for the browser's layout).
 */
import { constants as FS } from 'node:fs'
import { mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { QUESTION_CARD, QUESTION_IMAGE } from './constants.js'
import { problemAt } from './question-shape.js'

const F = QUESTION_IMAGE.format
const RULE = QUESTION_CARD.invalid.rule
const { maxImageBytes } = QUESTION_CARD.limits
/** readImage's refusals, one each: the rule a named file breaks. */
const REFUSED = Object.freeze({
  missing: Object.freeze({ rule: RULE.imageMissing }),
  notFile: Object.freeze({ rule: RULE.imageNotFile }),
  tooLarge: Object.freeze({ rule: RULE.imageTooLarge(maxImageBytes / QUESTION_IMAGE.bytesPerMegabyte) }),
  type: Object.freeze({ rule: RULE.imageType }),
  size: Object.freeze({ rule: RULE.imageSize }),
})

const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length))
const startsWith = (bytes, magic) => magic.every((byte, index) => bytes[index] === byte)
/** A little-endian 24-bit integer (WebP's VP8X canvas size). */
const uint24le = (bytes, at) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)
const sized = (width, height) => ({ width, height })

/** JPEG: the first start-of-frame segment's size; segments are walked by their length fields. */
function jpegSize(bytes, view) {
  const J = F.jpeg
  const isFrame = (marker) => marker >= J.sof.first && marker <= J.sof.last && !J.sof.not.includes(marker)
  const standalone = (marker) => marker === J.standalone.tem || (marker >= J.standalone.first && marker <= J.standalone.last)
  let at = J.firstSegment
  while (at + J.markerBytes <= bytes.length) {
    if (bytes[at] !== J.markerPrefix) return undefined
    const marker = bytes[at + 1]
    // A run of 0xFF before a marker is fill: the marker is the first other byte.
    if (marker === J.markerPrefix) { at += 1; continue }
    if (isFrame(marker)) return sized(view.getUint16(at + J.width), view.getUint16(at + J.height))
    at += standalone(marker) ? J.markerBytes : J.markerBytes + view.getUint16(at + J.length)
  }
  return undefined
}

/** WebP: the size from its first chunk, in the lossy, lossless or extended layout. */
function webpSize(bytes, view) {
  const W = F.webp
  const chunk = ascii(bytes, W.chunkAt, W.fourCc)
  if (chunk === W.vp8.chunk) return sized(view.getUint16(W.vp8.width, true) & W.vp8.mask, view.getUint16(W.vp8.height, true) & W.vp8.mask)
  // VP8L and VP8X store each size minus one.
  if (chunk === W.vp8l.chunk) {
    const bits = view.getUint32(W.vp8l.bits, true)
    return sized((bits & W.vp8l.mask) + 1, ((bits >>> W.vp8l.sizeBits) & W.vp8l.mask) + 1)
  }
  if (chunk === W.vp8x.chunk) return sized(uint24le(bytes, W.vp8x.width) + 1, uint24le(bytes, W.vp8x.height) + 1)
  return undefined
}

/** Each accepted format: whether the bytes are of it, and its size from the header. */
const FORMATS = Object.freeze([
  { spec: F.png, is: (bytes) => startsWith(bytes, F.png.magic), size: (bytes, view) => sized(view.getUint32(F.png.width), view.getUint32(F.png.height)) },
  { spec: F.gif, is: (bytes) => F.gif.magic.includes(ascii(bytes, F.gif.magicAt, F.gif.magic[0].length)), size: (bytes, view) => sized(view.getUint16(F.gif.width, true), view.getUint16(F.gif.height, true)) },
  { spec: F.jpeg, is: (bytes) => startsWith(bytes, F.jpeg.magic), size: jpegSize },
  { spec: F.webp, is: (bytes) => ascii(bytes, F.webp.riffAt, F.webp.fourCc) === F.webp.riff && ascii(bytes, F.webp.webpAt, F.webp.fourCc) === F.webp.webp, size: webpSize },
])

/**
 * The type and pixel size of an image's bytes: `{type, width, height}`, `{type}` when the format is
 * known but its header is unreadable (truncated, or a zero size), or undefined for any other file.
 */
export function sniffImage(bytes) {
  const format = FORMATS.find(({ is }) => is(bytes))
  if (format === undefined) return undefined
  let size
  // A header cut short makes DataView throw: that is an unreadable size, not a crash.
  try { size = format.size(bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)) } catch { size = undefined }
  const valid = size !== undefined && size.width > 0 && size.height > 0
  return { type: format.spec.type, ...(valid ? size : {}) }
}

/**
 * One named file's bytes, or the rule it breaks. The path is the model's: it is stat'ed before it is
 * opened, so a named pipe or device is refused instead of blocking the open; the open is
 * non-blocking and re-checked, in case the path changed in between; and at most one byte past the
 * cap is read, so a file that grew since the check cannot exceed it.
 */
async function readImage(file) {
  let stats
  try { stats = await stat(file) } catch { return REFUSED.missing }
  if (!stats.isFile()) return REFUSED.notFile
  if (stats.size > maxImageBytes) return REFUSED.tooLarge
  let handle
  try { handle = await open(file, FS.O_RDONLY | FS.O_NONBLOCK) } catch { return REFUSED.missing }
  try {
    if (!(await handle.stat()).isFile()) return REFUSED.notFile
    const buffer = new Uint8Array(maxImageBytes + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null)
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length > maxImageBytes) return REFUSED.tooLarge
    const bytes = buffer.slice(0, length)
    const sniffed = sniffImage(bytes)
    if (sniffed === undefined) return REFUSED.type
    if (sniffed.width === undefined) return REFUSED.size
    return { image: { bytes, ...sniffed } }
  } catch { return REFUSED.missing } finally { await handle.close() }
}

/**
 * ask_user's `images` (already shape-checked by question-shape.js `askProblems`), read: every
 * problem as "images[i].path: <rule>", or, when there is none, the images in order as
 * `{bytes, type, width, height, caption?}`.
 */
export async function readImages(images = []) {
  const read = await Promise.all(images.map(({ path: file }) => readImage(file)))
  const problems = read.flatMap(({ rule }, index) => (rule === undefined ? [] : [problemAt(`${QUESTION_IMAGE.field}[${index}].path`, rule)]))
  return { problems, images: problems.length > 0 ? [] : read.map(({ image }, index) => ({ ...image, ...(images[index].caption === undefined ? {} : { caption: images[index].caption }) })) }
}

/** `task`'s result, or undefined when the file or directory it reads is gone. */
async function unlessMissing(task) {
  try { return await task() } catch (error) {
    if (error?.code === QUESTION_IMAGE.missing) return undefined
    throw error
  }
}
const removeTree = (target) => rm(target, { recursive: true, force: true })

/**
 * Core's copies, one directory per card under `directory` (absolute; main passes
 * <profile home>/fishball/question-images), image n as the file `n`. A cardId is core's own
 * generated id, never caller text: callers look the card up before naming it here.
 */
export function createImageStore(directory) {
  // Without a directory (a host that gave none) no copy is ever kept: there is nothing to read, remove
  // or prune, and a save refuses with a clear error, so filing a card with images fails rather than
  // storing a card that names copies which do not exist.
  const kept = directory !== undefined
  const cardDirectory = (cardId) => path.join(directory, cardId)
  const fileOf = (cardId, n) => path.join(cardDirectory(cardId), String(n))
  return Object.freeze({
    /** Writes and syncs every copy, so a card the table holds never lists an image lost in a crash. */
    async save(cardId, images) {
      if (!kept) throw new Error(QUESTION_IMAGE.noDirectory)
      await mkdir(cardDirectory(cardId), { recursive: true, mode: QUESTION_IMAGE.directoryMode })
      await Promise.all(images.map(async ({ bytes }, index) => {
        const handle = await open(fileOf(cardId, index + 1), 'w', QUESTION_IMAGE.fileMode)
        try { await handle.writeFile(bytes); await handle.sync() } finally { await handle.close() }
      }))
    },
    /** Image n's bytes, or undefined when its copy is gone. */
    async read(cardId, n) {
      if (!kept) return undefined
      const bytes = await unlessMissing(() => readFile(fileOf(cardId, n)))
      return bytes === undefined ? undefined : new Uint8Array(bytes)
    },
    remove: async (cardId) => { if (kept) await removeTree(cardDirectory(cardId)) },
    /** Removes every card directory not in `keep` (copies a crash or an older settle left behind). */
    async prune(keep) {
      if (!kept) return
      const names = await unlessMissing(() => readdir(directory)) ?? []
      await Promise.all(names.filter((name) => !keep.has(name)).map((name) => removeTree(path.join(directory, name))))
    },
  })
}
