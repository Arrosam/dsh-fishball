/**
 * The listen streams of the MCP endpoint (task C-HTTP; design §3.3; R-EVT-04, R-ID-06, R-TOK-05,
 * R-EVS-03; EVT-EP-04 rows 3–4; spike V3-S1 F2, S7 §4.4).
 *
 * One SDK handler, with its own event bus, per pair: the SDK's listen router fans every bus event
 * out to every stream of its handler and never sees who opened it (S1 F2), so a shared handler
 * would wake every agent for one pair's commit. These handlers serve `subscriptions/listen` only:
 * closing one (a revocation) then ends exactly that pair's streams and aborts no ordinary request,
 * which must complete once past the token check (AUTH-DT-04 row 2a, R-TOK-05).
 *
 * The registry is also the one `Presence` (K1 CONNECTED: connected = at least one open stream whose
 * filter names `dsh-agent://events`) and the K1 `HintSink` C-MAILBOX calls after each commit.
 *
 * A stream lives no longer than the access token that opened it (security review 2026-12-08 F2):
 * it ends when that token expires (`Caller.expiresAt`) and when the token's refresh chain is
 * revoked (`closeChains`: refresh-token reuse, a replayed code, or a reconnect on the approval
 * page), besides the entry revocation that closes the whole pair (`closeEntry`). Otherwise a
 * stolen token could keep receiving hints and hold the principal's stream slots after it stopped
 * being valid. Such a stream is ended on its own: the SDK's stream is cancelled (its subscription
 * is torn down) and the HTTP response then completes, so the client reconnects with a current
 * bearer. The SDK offers no per-stream graceful close; its "complete" frame is sent only when the
 * whole handler closes, so a stream ended alone carries none.
 */
import { createMcpHandler } from '@modelcontextprotocol/server'
import { CONNECTED, ENDPOINT_LIMITS } from '../../../mcp-schema/index.js'
import { diagnosticOf } from '../../errors.js'
import { HTTP_HEADER, LOG, MEDIA_TYPE, STREAM_END } from './constants.js'

/** Whether a listen request's filter names the event resource (the CONNECTED definition). */
export const listensForEvents = (message) => {
  const uris = message?.params?.notifications?.resourceSubscriptions
  return Array.isArray(uris) && uris.includes(CONNECTED.listenResource)
}

/**
 * `body` behind a stream this module can end on its own: `end()` cancels `body` (the SDK tears its
 * subscription down) and closes the returned stream, so the HTTP response completes.
 * @returns `{stream, end}`
 */
function endable(body) {
  const reader = body.getReader()
  let ended = false
  let controller
  const stream = new ReadableStream({
    start(streamController) { controller = streamController },
    async pull() {
      let read
      try {
        read = await reader.read()
      } catch (error) {
        // The stream errors with it; `end()` must not then close it (a throw in a timer).
        ended = true
        throw error
      }
      const { done, value } = read
      // `end()` may have closed the stream while this read was pending.
      if (ended) return
      if (done) {
        ended = true
        controller.close()
        return
      }
      controller.enqueue(value)
    },
    cancel(reason) {
      ended = true
      return reader.cancel(reason)
    },
  })
  function end() {
    if (ended) return
    ended = true
    try { controller.close() } catch { /* already closed or errored by its reader: nothing to end */ }
    // A cancel that fails leaves nothing to clean up here: the response is already complete.
    reader.cancel().catch(() => {})
  }
  return { stream, end }
}

/**
 * @param {object} ports
 * @param {(ctx: object) => object} ports.factory the endpoint's McpServer factory (same surface as every request)
 * @param {object} ports.handlerOptions createMcpHandler options shared with the request handler
 * @param {() => number} ports.now injected clock, for a stream's expiry
 * @param {{setTimeout: Function, clearTimeout: Function}} [ports.timers] the expiry timers (default: the global ones)
 * @param {{warn(...args: unknown[]): void}} ports.logger
 */
export function createListenStreams({ factory, handlerOptions, now, timers = globalThis, logger }) {
  /**
   * principalKey → {handler, entryKey, open, events (open streams on dsh-agent://events), reserved,
   * closed, streams (each open stream's `{chainId, end}`)}
   */
  const pairs = new Map()
  const listeners = new Set()
  // After `close()` (connector dispose) no listen opens: a stream on a handler nobody will close
  // again would outlive the connector.
  let disposed = false

  function notifyPresence(principalKey, connected) {
    for (const listener of [...listeners]) {
      try { listener(principalKey, connected) } catch (error) { logger.warn(LOG.format, LOG.presenceListenerFailed, diagnosticOf(error)) }
    }
  }

  function pairOf(principalKey, entryKey) {
    let pair = pairs.get(principalKey)
    if (pair === undefined) {
      pair = { handler: createMcpHandler(factory, handlerOptions), entryKey, open: 0, events: 0, reserved: 0, closed: false, streams: new Set() }
      pairs.set(principalKey, pair)
    }
    return pair
  }

  /**
   * Reserves one of the principal's ENDPOINT_LIMITS.listenStreamsPerPrincipal stream slots
   * (counting streams still being opened, so two racing listens cannot both take the last one).
   * @returns the reservation, or undefined at the cap or after `close()`
   */
  function reserve(principalKey, entryKey) {
    if (disposed) return undefined
    const pair = pairOf(principalKey, entryKey)
    if (pair.open + pair.reserved >= ENDPOINT_LIMITS.listenStreamsPerPrincipal) return undefined
    pair.reserved += 1
    let settled = false
    const release = () => {
      if (settled) return
      settled = true
      pair.reserved -= 1
    }
    return {
      /**
       * The SDK fetch face of this pair's handler. An answer that is an event stream counts as an
       * open stream until `res` closes; any other answer (a bad filter, a version refusal) opens
       * nothing and frees the slot.
       *
       * Three races end before the stream counts. The client may hang up while the SDK builds the
       * answer: `res` has then already closed and a late close listener would never fire, so the
       * stream would count as open forever. Or a revocation may close this pair's handler in the
       * same window: its router opened the stream after `closeAll`, so nobody would ever end it
       * (R-TOK-05). Or the bearer may have expired, or its chain been revoked, in that window
       * (`isCurrent()` re-verifies it; `closeChains` saw no stream to close). Each way the stream
       * is cancelled here and nothing is counted or announced.
       * @param grant `{chainId?, expiresAt}` of the access token that opened the stream (`Caller`)
       */
      fetch: async (request, options, { res, events, grant, isCurrent }) => {
        try {
          const response = await pair.handler.fetch(request, options)
          if (!response.headers.get(HTTP_HEADER.contentType)?.startsWith(MEDIA_TYPE.eventStream)) return response
          if (pair.closed || res.destroyed || res.writableFinished || !isCurrent()) {
            await response.body?.cancel()
            return response
          }
          const { stream, end } = endable(response.body)
          opened(principalKey, pair, events, res, { chainId: grant.chainId, end: endWithin(end, res) }, grant.expiresAt)
          return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers })
        } finally {
          release()
        }
      },
      release,
    }
  }

  /**
   * `end`, then `res` destroyed if it has not finished within STREAM_END.flushGraceMs (a client
   * that stopped reading would otherwise hold the slot past the token's life).
   */
  function endWithin(end, res) {
    let ending = false
    return () => {
      // Expiry and a chain revocation may both end one stream: one grace timer is enough.
      if (ending) return
      ending = true
      end()
      const grace = timers.setTimeout(() => { if (!res.writableFinished) res.destroy() }, STREAM_END.flushGraceMs)
      grace?.unref?.()
      res.once('close', () => timers.clearTimeout(grace))
    }
  }

  function opened(principalKey, pair, events, res, stream, expiresAt) {
    pair.open += 1
    pair.streams.add(stream)
    if (events) {
      pair.events += 1
      if (pair.events === 1) notifyPresence(principalKey, true)
    }
    // The token's expiry ends the stream (F2); `isCurrent()` has just checked it is still ahead.
    const expiry = timers.setTimeout(stream.end, Math.max(0, expiresAt - now()))
    // The timer must not keep DSH's process alive on its own.
    expiry?.unref?.()
    res.once('close', () => {
      timers.clearTimeout(expiry)
      pair.streams.delete(stream)
      pair.open -= 1
      if (!events) return
      pair.events -= 1
      // A closed pair already reported its offline edge; a newer handler of the same principal
      // owns presence from then on.
      if (pair.events === 0 && !pair.closed) notifyPresence(principalKey, false)
    })
  }

  /** K1 HintSink: a commit's hint goes to its own pair's streams only (R-EVT-04, EVT-EP-04). */
  const hints = Object.freeze({
    resourceUpdated(principalKey, uri) {
      pairs.get(principalKey)?.handler.notify.resourceUpdated(uri)
    },
  })

  /** K1 Presence. */
  const presence = Object.freeze({
    isConnected: (principalKey) => (pairs.get(principalKey)?.events ?? 0) > 0,
    onChange(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  })

  /** A shared resource changed: the SDK delivers only to streams subscribed to this exact URI. */
  function resourceChanged(uri) {
    for (const pair of pairs.values()) pair.handler.notify.resourceUpdated(uri)
  }

  /** `notifications/tools/list_changed` goes to every pair's streams that opted in (design §13.4). */
  function toolsChanged() {
    for (const pair of pairs.values()) pair.handler.notify.toolsChanged()
  }

  /** Ends a pair's handler: each of its open streams completes gracefully (AUTH-DT-04 row 1). */
  function closePair(principalKey, pair) {
    pairs.delete(principalKey)
    pair.closed = true
    if (pair.events > 0) notifyPresence(principalKey, false)
    pair.handler.close().catch((error) => logger.warn(LOG.format, LOG.closeFailed, diagnosticOf(error)))
  }

  /**
   * A revocation of `entryKey` (R-TOK-05): closes that entry's pair's listen streams and nobody
   * else's (EVT-EP-04 row 4). A later listen builds a fresh handler.
   */
  function closeEntry(entryKey) {
    for (const [principalKey, pair] of [...pairs]) if (pair.entryKey === entryKey) closePair(principalKey, pair)
  }

  /**
   * Chains were revoked (K1 `OAuthTokenStore.onChainsRevoked`, security review 2026-12-08 F2):
   * ends the open streams their access tokens opened. `{chainId}` names one chain; `{entryKey}`
   * every chain of that entry (a reconnect on the approval page). A stream a machine token opened
   * has no chain and stays, as that token does. The pair's handler stays: other streams live on.
   */
  function closeChains({ chainId, entryKey }) {
    for (const pair of pairs.values()) {
      if (entryKey !== undefined && pair.entryKey !== entryKey) continue
      for (const stream of [...pair.streams]) {
        if (stream.chainId !== undefined && (chainId === undefined || stream.chainId === chainId)) stream.end()
      }
    }
  }

  function close() {
    disposed = true
    for (const [principalKey, pair] of [...pairs]) closePair(principalKey, pair)
  }

  return Object.freeze({ reserve, hints, presence, resourceChanged, toolsChanged, closeEntry, closeChains, close })
}
