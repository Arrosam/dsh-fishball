/**
 * A small independent DNS reader and query writer (RFC 1035 §4), so the mDNS cases check packets without the
 * module's own code. Harness code, not product values: the record type numbers live in zcp-constants.mjs MDNS.
 */
const POINTER = 0xc0
const HEADER_BYTES = 12

/** Reads a (possibly compressed) name at `offset`; answers {name, next}. */
function readName(buf, offset) {
  const labels = []
  let next
  let at = offset
  for (let hops = 0; hops < buf.length; hops += 1) {
    const len = buf[at]
    if ((len & POINTER) === POINTER) {
      if (next === undefined) next = at + 2
      at = ((len & ~POINTER) << 8) | buf[at + 1]
      continue
    }
    if (len === 0) return { name: labels.join('.'), next: next ?? at + 1 }
    labels.push(buf.subarray(at + 1, at + 1 + len).toString('utf8'))
    at += 1 + len
  }
  throw new Error('fbtest: name loop')
}

/** The packet's header and every resource record of every section, rdata decoded for PTR/SRV/TXT/A. */
export function readPacket(buf, TYPE) {
  const flags = buf.readUInt16BE(2)
  const counts = [4, 6, 8, 10].map((o) => buf.readUInt16BE(o))
  let at = HEADER_BYTES
  const questions = []
  for (let i = 0; i < counts[0]; i += 1) {
    const { name, next } = readName(buf, at)
    questions.push({ name, type: buf.readUInt16BE(next) })
    at = next + 4
  }
  const records = []
  for (let i = 0; i < counts[1] + counts[2] + counts[3]; i += 1) {
    const { name, next } = readName(buf, at)
    const type = buf.readUInt16BE(next)
    const ttl = buf.readUInt32BE(next + 4)
    const len = buf.readUInt16BE(next + 8)
    const start = next + 10
    const rdata = buf.subarray(start, start + len)
    let data
    if (type === TYPE.PTR) data = readName(buf, start).name
    else if (type === TYPE.SRV) data = { priority: rdata.readUInt16BE(0), weight: rdata.readUInt16BE(2), port: rdata.readUInt16BE(4), target: readName(buf, start + 6).name }
    else if (type === TYPE.TXT) { data = []; for (let p = 0; p < rdata.length;) { data.push(rdata.subarray(p + 1, p + 1 + rdata[p]).toString('utf8')); p += 1 + rdata[p] } }
    else if (type === TYPE.A) data = [...rdata].join('.')
    records.push({ name, type, ttl, data })
    at = start + len
  }
  return { id: buf.readUInt16BE(0), flags, counts, questions, records }
}

const label = (text) => { const b = Buffer.from(text, 'utf8'); return Buffer.concat([Buffer.from([b.length]), b]) }
/** A name's wire form (no compression). */
export const nameBytes = (name) => Buffer.concat([...name.split('.').filter(Boolean).map(label), Buffer.from([0])])
const header = (qd, flags = 0) => { const h = Buffer.alloc(HEADER_BYTES); h.writeUInt16BE(flags, 2); h.writeUInt16BE(qd, 4); return h }
const typeClass = (type) => { const b = Buffer.alloc(4); b.writeUInt16BE(type, 0); b.writeUInt16BE(1, 2); return b }

/** A query for [[name, type], ...] (no compression). */
export const queryOf = (questions) => Buffer.concat([header(questions.length), ...questions.flatMap(([name, type]) => [nameBytes(name), typeClass(type)])])
/** A query whose second question is a compression pointer to the first question's name. */
export const pointerQuery = (name, type) => Buffer.concat([header(2), nameBytes(name), typeClass(type), Buffer.from([POINTER, HEADER_BYTES]), typeClass(type)])
/** A query whose one name is a pointer to itself (a cycle). */
export const cycleQuery = (type) => Buffer.concat([header(1), Buffer.from([POINTER, HEADER_BYTES]), typeClass(type)])
/** A query cut inside its name. */
export const truncatedQuery = (name, type) => queryOf([[name, type]]).subarray(0, HEADER_BYTES + 3)
/** A response-flagged packet carrying one question. */
export const responseWithQuestion = (name, type, flags) => Buffer.concat([header(1, flags), nameBytes(name), typeClass(type)])
