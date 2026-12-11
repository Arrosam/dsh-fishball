/**
 * A raw HTTP/1.1 exchange over one TCP connection, for the door rows (R2): the request-target, every header line and
 * duplicates are sent exactly as given (node:http would normalise them). The response is parsed (status, headers with
 * repeated names as arrays, body by Content-Length or chunked, else to the end of the connection) and the socket is
 * then destroyed. Harness only.
 */
import net from 'node:net'

const CRLF = '\r\n'
const HEAD_END = '\r\n\r\n'

/** Decodes a chunked body; undefined while incomplete. */
function unchunk(buf) {
  const out = []
  let at = 0
  for (;;) {
    const lineEnd = buf.indexOf(CRLF, at)
    if (lineEnd < 0) return undefined
    const size = parseInt(buf.subarray(at, lineEnd).toString('latin1'), 16)
    if (Number.isNaN(size)) return undefined
    if (size === 0) return Buffer.concat(out)
    const start = lineEnd + CRLF.length
    if (buf.length < start + size + CRLF.length) return undefined
    out.push(buf.subarray(start, start + size))
    at = start + size + CRLF.length
  }
}

/** The response in `buf`, or undefined while incomplete (`ended`: the peer closed). */
function parse(buf, ended) {
  const headEnd = buf.indexOf(HEAD_END)
  if (headEnd < 0) return undefined
  const [statusLine, ...lines] = buf.subarray(0, headEnd).toString('latin1').split(CRLF)
  const headers = {}
  for (const line of lines) {
    const colon = line.indexOf(':')
    const name = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    headers[name] = headers[name] === undefined ? value : [].concat(headers[name], value)
  }
  const rest = buf.subarray(headEnd + HEAD_END.length)
  let body
  if (headers['content-length'] !== undefined) {
    const n = Number(headers['content-length'])
    if (rest.length < n) return undefined
    body = rest.subarray(0, n)
  } else if (String(headers['transfer-encoding'] ?? '').toLowerCase() === 'chunked') {
    body = unchunk(rest)
    if (body === undefined) return undefined
  } else {
    if (!ended) return undefined
    body = rest
  }
  return { status: Number(statusLine.split(' ')[1]), headers, text: body.toString('utf8') }
}

/**
 * Sends one request to 127.0.0.1:`port`. `headers` is a list of [name, value] lines, in order. Resolves the parsed
 * response; rejects when the connection ends without one (`error.closed` true). `contentLength` (default: the body's
 * byte length) is the Content-Length sent, so a case can declare a body it never sends; `onSocket` receives the
 * client socket, so a case can abort the request.
 */
export function rawExchange(port, { method = 'POST', target, headers = [], body = '', contentLength = Buffer.byteLength(body), onSocket }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1')
    let buf = Buffer.alloc(0)
    let done = false
    const finish = (fn, value) => { if (!done) { done = true; socket.destroy(); fn(value) } }
    socket.on('data', (c) => {
      buf = Buffer.concat([buf, c])
      const r = parse(buf, false)
      if (r) finish(resolve, r)
    })
    socket.on('end', () => {
      const r = parse(buf, true)
      if (r) finish(resolve, r)
      else finish(reject, Object.assign(new Error('the connection ended without a response: ' + JSON.stringify(buf.toString('latin1'))), { closed: true }))
    })
    socket.on('close', () => finish(reject, Object.assign(new Error('the connection closed without a response'), { closed: true })))
    socket.on('error', (e) => finish(reject, Object.assign(e, { closed: true })))
    onSocket?.(socket)
    const head = [`${method} ${target} HTTP/1.1`, ...headers.map(([k, v]) => `${k}: ${v}`), `Content-Length: ${contentLength}`]
    socket.write(head.join(CRLF) + HEAD_END + body)
  })
}
