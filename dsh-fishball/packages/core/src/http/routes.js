/**
 * Core's owner-only Fetch routes on DSH's `connection.fetch` share their lifetime rules here, so the
 * ask cards, the targets and the page stream cannot drift apart:
 * - `RouteRegistrationHelper` registers a set of routes all or nothing (a path another row claimed
 *   withdraws the ones already registered, then the synchronous failure is rethrown) and withdraws
 *   them together (DSH's disposers are async);
 * - `StreamingRouteHelper` adds SSE responses, each ended once (the reader's cancel, the request's
 *   abort, a failed enqueue, or the withdrawal, which closes every open stream before the routes go).
 * Route handlers and their statuses stay with each route's owner.
 */

export const HTTP = Object.freeze({
  get: 'GET',
  post: 'POST',
  requestBody: 'buffered',
  ok: 200,
  abort: 'abort',
  json: Object.freeze({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }),
  eventStream: Object.freeze({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' }),
  sse: (json) => `data: ${json}\n\n`,
})

/** A JSON response; `headers` defaults to core's no-store JSON headers. */
export const jsonResponse = (status, body, headers = HTTP.json) => new Response(JSON.stringify(body), { status, headers })

const encoder = new TextEncoder()

export class RouteRegistrationHelper {
  #disposers = []

  /** @param {{register(route: object): (() => Promise<void>) | undefined}} fetch DSH's `connection.fetch` */
  constructor(fetch) {
    this.fetch = fetch
  }

  /** Registers every route (`requestBody` defaults to buffered), or none; returns `withdraw`. */
  install(routes) {
    try {
      for (const route of routes) this.#disposers.push(this.fetch.register({ requestBody: HTTP.requestBody, ...route }))
    } catch (error) {
      void this.withdraw().catch(() => {})
      throw error
    }
    return () => this.withdraw()
  }

  async withdraw() {
    await Promise.all(this.#disposers.splice(0).map((withdraw) => withdraw?.()))
  }
}

export class StreamingRouteHelper extends RouteRegistrationHelper {
  /** The `close` of every open stream. */
  #streams = new Set()

  /**
   * One SSE response. `attach(send)` runs when the stream starts and returns its `detach`, called
   * once when the stream ends; `send(json)` writes one frame (a stream the browser already closed
   * throws on enqueue, which ends it, so it never breaks the caller's listener).
   */
  stream(request, attach) {
    let close = () => {}
    const body = new ReadableStream({
      start: (controller) => {
        let detach
        close = () => {
          if (!this.#streams.delete(close)) return
          detach?.()
          request.signal?.removeEventListener(HTTP.abort, close)
          try { controller.close() } catch { /* already closed by the reader */ }
        }
        this.#streams.add(close)
        request.signal?.addEventListener(HTTP.abort, close)
        const attached = attach((json) => { try { controller.enqueue(encoder.encode(HTTP.sse(json))) } catch { close() } })
        // Ended while attaching (its first frame failed): nothing may stay subscribed.
        if (this.#streams.has(close)) detach = attached
        else attached?.()
      },
      cancel: () => close(),
    })
    return new Response(body, { status: HTTP.ok, headers: HTTP.eventStream })
  }

  async withdraw() {
    for (const close of [...this.#streams]) close()
    await super.withdraw()
  }
}
