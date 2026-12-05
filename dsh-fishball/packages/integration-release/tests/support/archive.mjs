/**
 * Release tarballs read entry by entry (gzip + ustar/pax/GNU), so an entry's type and bytes are seen
 * exactly as packed; `tar -tzf` cross-checks the reader (REL-ORACLE). No pack-script code is loaded.
 */
import fs from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { ISOLATION } from '../constants.mjs'
import { runTool } from './process.mjs'

const TAR = Object.freeze({
  block: 512, name: [0, 100], size: [124, 136], checksum: [148, 156], type: 156, linkname: [157, 257], magic: [257, 263], prefix: [345, 500],
  magicPrefix: 'ustar', octal: 8, base256Flag: 0x80, checksumBlank: 0x20, octalField: /^[0-7]*$/, newline: 0x0a, paxSeparator: '=',
  regular: Object.freeze(['0', '7']), hardLink: '1', symlink: '2', directory: '5',
  paxLocal: 'x', paxGlobal: 'g', gnuLongName: 'L', gnuLongLink: 'K', paxPath: 'path', paxLinkpath: 'linkpath',
})
const NUL_TAIL = /\0.*$/s
// A PAX record starts '<decimal length> '; 32 bytes hold any length a tarball can carry.
const PAX_RECORD = /^(\d+) /
const PAX_HEAD_BYTES = 32
const field = (header, [from, to]) => header.subarray(from, to).toString('utf8').replace(NUL_TAIL, '')
/** An octal numeric header field (NUL- or space-padded; empty is 0); anything else is damage. */
function octal(header, at, fail) {
  const text = field(header, at).trim()
  if (!TAR.octalField.test(text)) fail(`non-octal header field ${JSON.stringify(text)}`)
  return parseInt(text || '0', TAR.octal)
}
/** The header checksum: every header byte summed, its own field counted as blanks. */
function checksumOf(header) {
  let sum = 0
  header.forEach((b, i) => { sum += i >= TAR.checksum[0] && i < TAR.checksum[1] ? TAR.checksumBlank : b })
  return sum
}
// Every record must advance and stay inside the body, so a damaged length cannot loop or read past it.
function parsePax(body, fail) {
  const out = {}
  for (let at = 0; at < body.length;) {
    const head = PAX_RECORD.exec(body.subarray(at, at + PAX_HEAD_BYTES).toString('utf8'))
    const length = head === null ? NaN : Number(head[1])
    if (!(length > head?.[0].length) || at + length > body.length) fail(`PAX record at byte ${at} has a bad length`)
    const record = body.subarray(at + head[0].length, at + length)
    if (record.at(-1) !== TAR.newline) fail(`PAX record at byte ${at} does not end in a newline`)
    const text = record.subarray(0, -1).toString('utf8')
    const eq = text.indexOf(TAR.paxSeparator)
    if (eq < 1) fail(`PAX record at byte ${at} has no key=value`)
    out[text.slice(0, eq)] = text.slice(eq + 1)
    at += length
  }
  return out
}
/**
 * Every entry of a .tgz: { path, type, linkname, data } in archive order. Throws (naming the file)
 * on any structural damage — a bad checksum, size or PAX record, an entry past the archive's end, a
 * missing end-of-archive block — so a damaged artifact fails its row instead of hanging the reader
 * or yielding partial entries.
 */
export function parseTarball(file) {
  const fail = (reason) => { throw new Error(`${file}: ${reason}`) }
  const buf = gunzipSync(fs.readFileSync(file))
  const entries = []
  let pax = {}
  let longName
  let longLink
  for (let at = 0; at + TAR.block <= buf.length;) {
    const header = buf.subarray(at, at + TAR.block)
    if (header.every((b) => b === 0)) return entries
    if (header[TAR.size[0]] & TAR.base256Flag) fail('base-256 size field is not supported by this parser')
    if (octal(header, TAR.checksum, fail) !== checksumOf(header)) fail(`header at byte ${at} has a bad checksum`)
    const size = octal(header, TAR.size, fail)
    const next = at + TAR.block + Math.ceil(size / TAR.block) * TAR.block
    if (next > buf.length) fail(`entry at byte ${at} (size ${size}) runs past the end of the archive`)
    const type = header[TAR.type] === 0 ? TAR.regular[0] : String.fromCharCode(header[TAR.type])
    const data = buf.subarray(at + TAR.block, at + TAR.block + size)
    at = next
    if (type === TAR.paxLocal) { pax = parsePax(data, fail); continue }
    if (type === TAR.paxGlobal) continue
    if (type === TAR.gnuLongName) { longName = data.toString('utf8').replace(NUL_TAIL, ''); continue }
    if (type === TAR.gnuLongLink) { longLink = data.toString('utf8').replace(NUL_TAIL, ''); continue }
    const prefix = field(header, TAR.magic).startsWith(TAR.magicPrefix) ? field(header, TAR.prefix) : ''
    entries.push({ path: pax[TAR.paxPath] ?? longName ?? (prefix ? prefix + '/' : '') + field(header, TAR.name), type, linkname: pax[TAR.paxLinkpath] ?? longLink ?? field(header, TAR.linkname), data })
    pax = {}
    longName = undefined
    longLink = undefined
  }
  return fail('no end-of-archive block')
}
export const isRegular = (e) => TAR.regular.includes(e.type)
export const isDirectory = (e) => e.type === TAR.directory
export const isLink = (e) => e.type === TAR.symlink || e.type === TAR.hardLink
export const describeEntry = (e) => `${e.path} (type ${e.type}${e.linkname ? ' -> ' + e.linkname : ''})`
export const json = (entry) => JSON.parse(entry.data.toString('utf8'))
/** The system tar's own listing of a .tgz (the independent oracle for parseTarball). */
export const tarListing = (file) => runTool(ISOLATION.tar, [ISOLATION.tarList, file], { env: { PATH: ISOLATION.path } })
