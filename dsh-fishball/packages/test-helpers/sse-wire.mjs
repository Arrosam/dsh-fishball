/**
 * A JSON Server-Sent Events stream read from Node, as a browser's EventSource would parse it: one
 * streaming UTF-8 decoder for the whole body (a character split across chunks survives), events
 * separated by a blank line (LF or CRLF), `data:` lines with one leading space removed and joined by
 * a newline, each event's data parsed as JSON (`{unparsable: text}` when it is not).
 *
 * `JsonSseProbe.open(url, {headers})` answers `{status, type, messages, error, wait(test, ms), close()}`;
 * `JsonSseProbe.world(h, route)` opens one on a ./dsh-world handle with its owner cookie and origin.
 * A read failure other than the probe's own close is kept as `error` and fails `wait`, never swallowed.
 */
import { WAIT, until } from './wait.mjs'

export const SSE_WIRE = Object.freeze({
  accept: 'text/event-stream', field: 'data', data: 'data:', leadingSpace: /^ /, eventEnd: /(?:\r\n|\r(?!\n)|\n){2}/, carriageReturn: '\r', lineEnd: /\r\n|\r|\n/, dataJoin: '\n',
  /** Harness budget for one expected message (not a product oracle). */
  waitMs: 10000, failed: 'the event stream failed: ',
})

/** The data of each complete event in `buffer`, and the incomplete rest. */
export function sseEvents(buffer) {
  // A trailing CR may be the first half of a CRLF still in flight: it stays in the rest.
  const held = buffer.endsWith(SSE_WIRE.carriageReturn) ? SSE_WIRE.carriageReturn : ''
  const blocks = buffer.slice(0, buffer.length - held.length).split(SSE_WIRE.eventEnd)
  const rest = blocks.pop() + held
  // A bare `data` line (no colon) is an empty data line.
  const data = blocks.map((block) => block.split(SSE_WIRE.lineEnd).filter((line) => line === SSE_WIRE.field || line.startsWith(SSE_WIRE.data))).filter((lines) => lines.length > 0)
    .map((lines) => lines.map((line) => line.slice(SSE_WIRE.data.length).replace(SSE_WIRE.leadingSpace, '')).join(SSE_WIRE.dataJoin))
  return { data, rest }
}

export class JsonSseProbe {
  messages = []
  error = null
  #controller = new AbortController()
  #pump = Promise.resolve()

  static async open(url, { headers = {} } = {}) {
    const probe = new JsonSseProbe()
    const res = await fetch(url, { headers: { accept: SSE_WIRE.accept, ...headers }, signal: probe.#controller.signal })
    probe.status = res.status
    probe.type = res.headers.get('content-type') ?? ''
    probe.#pump = probe.#read(res.body)
    return probe
  }

  /** A stream route of a booted world, read as its owner. */
  static world(h, route) { return JsonSseProbe.open(h.origin + route, { headers: { cookie: h.cookie, origin: h.origin } }) }

  async #read(body) {
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for await (const chunk of body) {
        const { data, rest } = sseEvents(buffer + decoder.decode(chunk, { stream: true }))
        buffer = rest
        for (const text of data) { try { this.messages.push(JSON.parse(text)) } catch { this.messages.push({ unparsable: text }) } }
      }
    } catch (error) {
      if (!this.#controller.signal.aborted) this.error = error
    }
  }

  /** `test(messages)` once truthy (its value), else falsy at the budget; throws when the stream failed first. */
  async wait(test, budgetMs = SSE_WIRE.waitMs) {
    const value = await until(() => this.error || test(this.messages), budgetMs, WAIT.pollMs)
    if (this.error) throw new Error(SSE_WIRE.failed + this.error.message, { cause: this.error })
    return value
  }

  async close() { this.#controller.abort(); await this.#pump }
}
