import { ImapFlow } from 'imapflow'
import { MailParser } from 'mailparser'
import { abortRace } from './abort.js'
import { LIMITS as TRIAGE, SETTINGS, TIME, bodyTextBytes, boundedInteger } from './config-values.js'

const INBOX = SETTINGS.mailbox
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost'])
// The watcher's page size, the decoded excerpt (src/config-values.js bodyTextBytes) and the operation deadline
// come from the one config source; only this transport's own wire and protocol bounds are kept here.
const LIMITS = Object.freeze({
  uid: TRIAGE.uid,
  headerRange: TRIAGE.scope,
  // One raw message read and its parse input: a memory bound of this transport, above the largest excerpt.
  bodyWireBytes: 64 * 1024,
  responseBytes: 128 * 1024,
  operationMs: TIME.operationMs,
  // Servers end IDLE after ~29 min (RFC 2177); imapflow re-issues it after this long.
  idleRestartMs: 25 * 60_000,
})
const PUSH = Object.freeze({ capability: 'IDLE', arrival: 'exists', drop: 'close' })
const ERROR_MESSAGES = Object.freeze({
  auth: 'IMAP authentication is unavailable',
  tls: 'IMAP server certificate verification failed',
  'rate-limited': 'IMAP server is rate limiting requests',
  unavailable: 'IMAP read is unavailable',
  'epoch-changed': 'Inbox UIDVALIDITY changed',
})
const TLS_ERRORS = /^(?:ERR_TLS_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_|INVALID_CA$|HOSTNAME_MISMATCH$)/
const RATE_LIMIT = /(?:rate[ -]?limit|too many (?:simultaneous )?(?:connections|requests|logins)|throttl|bandwidth (?:limit|exceeded))/i
// Reject malformed or ambiguous server-parsed addresses; the coordinator owns display placeholders.
const ADDRESS = /^[^@\s\p{Cc}\p{Cf}]+@[^@\s\p{Cc}\p{Cf}]+$/u
const HEADER_CONTROLS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu
const MIME_OPTIONS = Object.freeze({
  skipImageLinks: true,
  skipTextToHtml: true,
  ignoreEmbedded: true,
  checksumAlgo: false,
  maxHtmlLengthToParse: LIMITS.bodyWireBytes,
})

class ImapReadError extends Error {
  constructor(code, retryAfterMs) {
    super(ERROR_MESSAGES[code])
    this.code = code
    if (Number.isSafeInteger(retryAfterMs) && retryAfterMs > 0) this.retryAfterMs = retryAfterMs
  }
}

function safeError(error) {
  if (error instanceof ImapReadError) return error
  // Never retain raw SDK errors or response lines in errors crossing this port.
  if (TLS_ERRORS.test(error?.code ?? '')) return new ImapReadError('tls')
  const responseCode = error?.serverResponseCode ?? error?.response?.attributes?.[0]?.section?.[0]?.value
  if (error?.code === 'ETHROTTLE' || String(responseCode).toUpperCase() === 'LIMIT' ||
      [error?.responseText, error?.reason, error?.message].some(value => RATE_LIMIT.test(value ?? ''))) {
    return new ImapReadError('rate-limited', error?.throttleReset)
  }
  return new ImapReadError(error?.authenticationFailed ? 'auth' : 'unavailable')
}

const isUid = value => boundedInteger(value, 1, LIMITS.uid)

function textExcerpt(value, maxBytes) {
  let text = ''
  let bytes = 0
  for (const char of value.trim()) {
    bytes += Buffer.byteLength(char)
    if (bytes > maxBytes) return { text, truncated: true }
    text += char
  }
  return { text, truncated: !text || text.includes('\uFFFD') }
}

async function decodeBody({ source, size, partialOrigins }, maxTextBytes) {
  const offset = partialOrigins?.get('') ?? 0
  if (!Buffer.isBuffer(source) || source.length > LIMITS.bodyWireBytes || offset !== 0 ||
      !Number.isSafeInteger(size) || size < source.length) throw new ImapReadError('unavailable')
  // MailParser decodes transfer encodings/charsets locally. Drain attachment streams without
  // buffering or exposing them; input including any MIME overhead is already bounded on the wire.
  const parsed = await new Promise((resolve, reject) => {
    const parser = new MailParser(MIME_OPTIONS)
    let body
    parser.on('data', part => {
      if (part.type === 'attachment') part.release()
      if (part.type === 'text') body = part
    })
    parser.once('error', reject)
    parser.once('end', () => resolve(body))
    parser.end(source)
  }).catch(() => null)
  const excerpt = textExcerpt(parsed?.text ?? '', maxTextBytes)
  return { text: excerpt.text, truncated: excerpt.truncated || source.length !== size || !!parsed?.textConversionError }
}

function header(row) {
  const receivedAt = row.internalDate instanceof Date ? row.internalDate.getTime() : NaN
  const from = row.envelope?.from?.[0]?.address ?? ''
  const subject = (row.envelope?.subject ?? '').replace(HEADER_CONTROLS, ' ').trim()
  // A bad time hint must not hide this UID or stall the rest of the page.
  return {
    uid: row.uid, sender: ADDRESS.test(from) ? from : '', subject,
    ...(Number.isFinite(receivedAt) ? { receivedAt } : {}),
  }
}

/**
 * Read-only Inbox transport. The optional fixture CA is only accepted for a loopback server. The connection stays
 * open in IDLE (imapflow's auto-IDLE, or its NOOP fallback when the server lacks IDLE); `onChange` is called when the
 * server announces new mail and when an established connection drops, so the watcher reads the Inbox only then.
 */
export function createImap({ config, resolvePassword, fixture, onChange }) {
  const { host = SETTINGS.host, port = SETTINGS.port, user, mailbox = INBOX, credentialRef } = config
  if (mailbox !== INBOX || (fixture && !LOOPBACK.has(host))) throw new ImapReadError('unavailable')
  const disposal = new AbortController()
  let current
  let pending = Promise.resolve()

  function disconnect() {
    const session = current
    current = undefined
    // Do not use IMAP CLOSE (which can expunge); destroy the connection instead.
    session?.client.close()
  }

  async function connect(signal) {
    if (current?.client.usable) return current
    disconnect()
    let password
    try {
      password = await resolvePassword(credentialRef)
    } catch {
      throw new ImapReadError('auth')
    }
    signal.throwIfAborted()
    if (typeof password !== 'string' || !password) throw new ImapReadError('auth')
    const client = new ImapFlow({
      host, port, secure: true, auth: { user, pass: password },
      tls: { rejectUnauthorized: true, ...(fixture?.ca ? { ca: fixture.ca } : {}) },
      logger: false, maxIdleTime: LIMITS.idleRestartMs, disableAutoEnable: true, disableCompression: true,
      maxLiteralSize: LIMITS.bodyWireBytes, maxLineSize: LIMITS.responseBytes, maxResponseSize: LIMITS.responseBytes,
    })
    const session = { client }
    current = session
    client.on('error', error => { session.error = safeError(error) })
    client.on(PUSH.arrival, () => onChange?.())
    client.on(PUSH.drop, () => { if (session.established && current === session) onChange?.() })
    // ImapFlow 2.9.1 only updates mailbox.uidValidity from EXAMINE. Its response-code
    // dispatcher lets us also catch unsolicited UIDVALIDITY during a read, before any data escapes.
    client.sectionHandlers.UIDVALIDITY = fields => {
      const value = Number(fields[0]?.value)
      if (session.expectedEpoch !== undefined && value !== session.expectedEpoch) session.epochChanged = true
    }
    client.sectionHandlers.CLOSED = () => {
      if (session.expectedEpoch !== undefined) session.epochChanged = true
    }
    client.sectionHandlers.UIDNOTSTICKY = () => { session.unstableUids = true }
    client.sectionHandlers['READ-WRITE'] = () => { session.readWrite = true }
    await client.connect()
    session.established = true
    return session
  }

  function run(signal, task) {
    const callerSignal = AbortSignal.any(signal ? [disposal.signal, signal] : [disposal.signal])
    const operation = pending.then(async () => {
      callerSignal.throwIfAborted()
      const deadline = AbortSignal.timeout(LIMITS.operationMs)
      const active = AbortSignal.any([callerSignal, deadline])
      try {
        return await abortRace(active, () => task(active), disconnect)
      } catch (error) {
        const socketError = current?.error
        disconnect()
        callerSignal.throwIfAborted()
        throw safeError(socketError ?? error)
      }
    })
    pending = operation.then(() => {}, () => {})
    // Cancellation of a queued request must not close the connection of the current read.
    return abortRace(callerSignal, () => operation)
  }

  async function examine(signal, expectedEpoch) {
    const session = await connect(signal)
    // Re-EXAMINE even on a reused connection. A previous selection or reconnect never proves
    // that the UID supplied by the caller still belongs to this Inbox epoch.
    session.expectedEpoch = undefined
    session.epochChanged = false
    session.unstableUids = false
    session.readWrite = false
    const selected = await session.client.mailboxOpen(INBOX, { readOnly: true })
    const uidValidity = Number(selected?.uidValidity)
    const uidNext = selected?.uidNext
    signal.throwIfAborted()
    if (selected?.readOnly !== true || selected.path !== INBOX || !isUid(uidValidity) ||
        !(isUid(uidNext) || uidNext === LIMITS.uid + 1)) {
      throw new ImapReadError('unavailable')
    }
    if (expectedEpoch !== undefined && uidValidity !== expectedEpoch) throw new ImapReadError('epoch-changed')
    session.expectedEpoch = uidValidity
    checkSelection(session)
    return { session, uidValidity, uidNext }
  }

  function checkSelection(session) {
    if (session.epochChanged) throw new ImapReadError('epoch-changed')
    if (session.unstableUids || session.readWrite || !session.client.usable) throw new ImapReadError('unavailable')
  }

  async function* fetchRows(session, range, query) {
    checkSelection(session)
    try {
      for await (const row of session.client.fetch(range, query, { uid: true })) yield row
    } catch (error) {
      if (session.epochChanged) throw new ImapReadError('epoch-changed')
      throw error
    }
    checkSelection(session)
  }

  return {
    snapshot(signal) {
      return run(signal, async active => {
        const { session, uidValidity, uidNext } = await examine(active)
        return { uidValidity, uidNext, push: session.client.capabilities.has(PUSH.capability) }
      })
    },
    headers({ from, to, uidValidity, signal }) {
      return run(signal, async active => {
        if (!isUid(from) || !isUid(to) || to < from || to - from >= LIMITS.headerRange || !isUid(uidValidity)) {
          throw new ImapReadError('unavailable')
        }
        const { session, uidNext } = await examine(active, uidValidity)
        if (to >= uidNext) throw new ImapReadError('unavailable')
        const rows = new Map()
        for await (const row of fetchRows(session, from + ':' + to, { uid: true, envelope: true, internalDate: true })) {
          // An unsolicited flag update may also have a UID. Never treat it as a header row.
          if (isUid(row.uid) && row.uid >= from && row.uid <= to && (row.envelope || row.internalDate !== undefined)) {
            rows.set(row.uid, header(row))
          }
        }
        return [...rows.values()].sort((a, b) => a.uid - b.uid)
      })
    },
    body({ uid, uidValidity, signal }) {
      return run(signal, async active => {
        if (!isUid(uid) || !isUid(uidValidity)) throw new ImapReadError('unavailable')
        const { session, uidNext } = await examine(active, uidValidity)
        if (uid >= uidNext) return null
        let match
        for await (const row of fetchRows(session, uid, {
          uid: true, size: true, source: { start: 0, maxLength: LIMITS.bodyWireBytes },
        })) {
          if (row.uid === uid && (row.size !== undefined || row.source !== undefined)) match = row
        }
        if (!match) return null
        const body = await decodeBody(match, bodyTextBytes(config))
        checkSelection(session)
        return body
      })
    },
    /** Switched off: no connection until the next read. */
    disconnect,
    close() {
      disposal.abort(new ImapReadError('unavailable'))
      disconnect()
    },
  }
}
