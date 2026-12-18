/**
 * T06 test data (shared by ../t06-attachments.test.mjs and ../t06-owner-input.test.mjs): real image and file payloads
 * DSH's attachment store accepts, and the oracles every T06 row applies to a durable block. Test data only.
 */
import assert from 'node:assert/strict'
import zlib from 'node:zlib'

export const T06 = Object.freeze({
  /** DSH 0.3.0-rc.2's durable ref id: 'sha256:' and 64 lowercase hex digits (content-addressed, global). */
  attachmentId: /^sha256:[0-9a-f]{64}$/,
  /** The composer's temporary wire field that must never reach a card, a brief or a task message. */
  receipt: 'receiptId',
  png: 'image/png', encoding: 'base64',
  kind: Object.freeze({ text: 'text', image: 'image', file: 'file' }),
})

const PNG = Object.freeze({ signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], bitDepth: 8, rgba: 6 })
function chunk(type, data) {
  const head = Buffer.alloc(4)
  head.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(zlib.crc32(body))
  return Buffer.concat([head, body, crc])
}
/** A valid RGBA PNG of `width` × `height` filled with one colour (different sizes/colours → different content ids). */
export function png(width, height, rgba = [0x33, 0x99, 0xcc, 0xff]) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([PNG.bitDepth, PNG.rgba, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: width }, () => Buffer.from(rgba)))])
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([Buffer.from(PNG.signature), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString(T06.encoding)
}

export const text = (value) => ({ type: T06.kind.text, text: value })
/** Part descriptions (the worlds save them through DSH's store): an image, a file (utf8 text), a zero-byte file. */
export const imagePart = (name, width = 1, height = 1, rgba) => ({ type: T06.kind.image, mediaType: T06.png, data: png(width, height, rgba), ...(name === undefined ? {} : { name }) })
export const filePart = (name, body) => ({ type: T06.kind.file, name, data: Buffer.from(body, 'utf8').toString(T06.encoding) })
export const emptyFilePart = (name) => ({ type: T06.kind.file, name, data: '' })

/**
 * One part description → its durable block through DSH's attachment store `attachments` (an AttachmentStore):
 * text as is, an image through saveImage, a file through saveFile. The one helper both T06 worlds use.
 */
export async function storedBlock(attachments, part) {
  if (part.type === T06.kind.text) return text(part.text)
  const data = new Uint8Array(Buffer.from(part.data, T06.encoding))
  const named = part.name === undefined ? {} : { name: part.name }
  if (part.type === T06.kind.image) return { type: T06.kind.image, attachment: await attachments.saveImage({ data, mediaType: part.mediaType, ...named }) }
  return { type: T06.kind.file, attachment: await attachments.saveFile({ data, ...named }) }
}
/** `parts` in order → their durable blocks (saved one after another). */
export async function storedBlocks(attachments, parts) {
  const blocks = []
  for (const part of parts) blocks.push(await storedBlock(attachments, part))
  return blocks
}

/** Every image/file block is durable: {type, attachment} with a sha256 content id, a size, and no receipt anywhere. */
export function assertDurable(blocks, where) {
  assert.ok(Array.isArray(blocks), where + ': blocks')
  assert.ok(!JSON.stringify(blocks).includes(T06.receipt), where + ': a receiptId in ' + JSON.stringify(blocks))
  for (const [i, block] of blocks.entries()) {
    if (block.type === T06.kind.text) continue
    assert.deepEqual(Object.keys(block).sort(), ['attachment', 'type'], where + ' [' + i + ']: ' + JSON.stringify(block))
    assert.match(block.attachment.attachmentId, T06.attachmentId, where + ' [' + i + '] attachmentId')
    assert.ok(Number.isInteger(block.attachment.bytes) && block.attachment.bytes >= 0, where + ' [' + i + '] bytes')
  }
}
