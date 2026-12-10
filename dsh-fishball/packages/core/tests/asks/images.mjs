/**
 * Hand-built image files of known pixel size for the card-image rows (content.mjs). Each builder returns the
 * bytes of a small, well-formed file; the dimensions are chosen so a byte-order or a width/height swap shows
 * (over 255, width ≠ height). Fixture data only: the formats' own header layouts, nothing of the implementation.
 */
import zlib from 'node:zlib'

const u16be = (n) => [(n >> 8) & 0xff, n & 0xff]
const u16le = (n) => [n & 0xff, (n >> 8) & 0xff]
const u24le = (n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff]
const u32be = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]
const u32le = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]
const ascii = (s) => [...Buffer.from(s, 'latin1')]

/** PNG chunk: length, type, data, CRC over type + data. */
function pngChunk(type, data) {
  const body = Buffer.from([...ascii(type), ...data])
  return Buffer.concat([Buffer.from(u32be(data.length)), body, Buffer.from(u32be(zlib.crc32(body)))])
}
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** PNG chunk framing: length + type + CRC. */
export const PNG_CHUNK_OVERHEAD = 12

/** A valid RGB PNG of width × height; `padTo` (bytes) grows it with a private ancillary chunk to exactly that size. */
export function png(width, height, { padTo } = {}) {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  const head = Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    pngChunk('IHDR', [...u32be(width), ...u32be(height), 8, 2, 0, 0, 0]),
    pngChunk('IDAT', [...zlib.deflateSync(raw)]),
  ])
  const end = pngChunk('IEND', [])
  if (padTo === undefined) return Buffer.concat([head, end])
  const fill = padTo - head.length - end.length - PNG_CHUNK_OVERHEAD
  if (fill < 0) throw new Error('fixture: padTo too small')
  return Buffer.concat([head, pngChunk('fbTs', Buffer.alloc(fill, 0x41)), end])
}

/** A GIF89a of width × height (two-colour table, one image block). */
export function gif(width, height) {
  return Buffer.from([
    ...ascii('GIF89a'), ...u16le(width), ...u16le(height), 0x80, 0, 0,
    0, 0, 0, 0xff, 0xff, 0xff,
    0x2c, 0, 0, 0, 0, ...u16le(width), ...u16le(height), 0,
    0x02, 0x02, 0x44, 0x01, 0x00,
    0x3b,
  ])
}

/** A JPEG whose frame header is `sof` (0xC0 baseline, 0xC2 progressive), after an APP0 and a DQT segment. */
export function jpeg(width, height, sof = 0xc0) {
  const segment = (marker, data) => [0xff, marker, ...u16be(data.length + 2), ...data]
  return Buffer.from([
    0xff, 0xd8,
    ...segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...segment(0xdb, [0, ...new Array(64).fill(1)]),
    ...segment(sof, [8, ...u16be(height), ...u16be(width), 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
    0xff, 0xd9,
  ])
}
export const JPEG_SOF = Object.freeze({ baseline: 0xc0, progressive: 0xc2 })

/** RIFF/WEBP around `chunks` (each [type, bytes], padded to even length). */
function riff(chunks) {
  const body = chunks.flatMap(([type, data]) => [...ascii(type), ...u32le(data.length), ...data, ...(data.length % 2 ? [0] : [])])
  return Buffer.from([...ascii('RIFF'), ...u32le(body.length + 4), ...ascii('WEBP'), ...body])
}
/** A lossy VP8 key frame header: frame tag, start code, 14-bit width / height (scale 0). */
const vp8Data = (width, height) => [0x50, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height), ...new Array(10).fill(0)]
/** WebP, simple lossy (VP8). */
export const webpVp8 = (width, height) => riff([['VP8 ', vp8Data(width, height)]])
/** WebP, lossless (VP8L): signature 0x2f, then (width-1) and (height-1) in 14 bits each, LSB first. */
export function webpVp8l(width, height) {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)
  return riff([['VP8L', [0x2f, ...u32le(bits), 0, 0, 0]]])
}
/** WebP, extended (VP8X): canvas (width-1) and (height-1) in 24 bits each, then the VP8 frame of the same size. */
export const webpVp8x = (width, height) => riff([
  ['VP8X', [0, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)]],
  ['VP8 ', vp8Data(width, height)],
])

/** A BMP header (a real image format, but not one of the four). */
export const bmp = (width, height) => Buffer.from([...ascii('BM'), ...u32le(62), 0, 0, 0, 0, ...u32le(54), ...u32le(40), ...u32le(width), ...u32le(height), 1, 0, 24, 0, ...new Array(32).fill(0)])

/** The served content types, by format (the requirement's list). */
export const MIME = Object.freeze({ png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' })
