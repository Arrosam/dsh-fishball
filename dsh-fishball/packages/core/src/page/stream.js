/**
 * The Fishball page's one live connection (`SEAM_PAGE_STREAM`, fishball-shared's seam, which says
 * why there is only one): an owner-only SSE route on DSH's `connection.fetch`, as core's other
 * routes, carrying every registered topic. Core registers its ask cards here, fishball-ui its strip
 * view, and each amenity its own topics through `fishballInstance.page.register`, so a new panel or
 * amenity is a new topic on the same stream, never a new connection.
 *
 * A topic's provider is `{frame(url), onChange(fn) => dispose}`: `frame(url)` is the topic's view
 * for the reader of that stream (the request URL carries its language and time zone), computed for
 * each open stream; `onChange` says when it may have changed. A topic registered while streams are
 * open is sent to them at once; one withdrawn sends nothing more (a reader keeps its last frame, as
 * after any stream that stops talking).
 *
 * `watching()` / `onWatch(fn)` say whether any Fishball page holds the stream open: a view that is
 * only worth refreshing while someone looks at it (the targets' running sessions) polls only then.
 */
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { HTTP, StreamingRouteHelper } from '../http/routes.js'

export const PAGE_STREAM = Object.freeze({
  ...SEAM_PAGE_STREAM,
  misuse: Object.freeze({
    topic: 'fishball page stream: a topic is a non-empty string',
    provider: 'fishball page stream: a provider has frame(url) and onChange(fn)',
    taken: (topic) => `fishball page stream: topic ${JSON.stringify(topic)} is already registered`,
  }),
  /** Background log line (printf format): a provider that threw; its topic is skipped for that push. */
  log: 'page stream topic %s failed (%s)',
  /** The log line's subject for a watcher that threw. */
  watchTopic: '(watcher)',
})

/**
 * @param {object} ctx core's main row context (`connection`)
 * @param {{warn: Function}} [logger]
 * @returns {{register(topic: string, provider: {frame: Function, onChange: Function}): () => void,
 *   watching(): boolean, onWatch(fn: (watching: boolean) => void): () => void, dispose(): Promise<void>}}
 */
export function createPageStream(ctx, logger) {
  /** topic → provider */
  const topics = new Map()
  /** every open stream: `{push(topic), drop(topic)}` */
  const streams = new Set()
  const watchers = new Set()
  /** Tells the watchers when the first stream opens or the last one closes. */
  const watched = (before) => {
    const now = streams.size > 0
    if (now !== before) for (const fn of [...watchers]) { try { fn(now) } catch (error) { logger?.warn(PAGE_STREAM.log, PAGE_STREAM.watchTopic, error?.code ?? error?.name) } }
  }

  function register(topic, provider) {
    if (typeof topic !== 'string' || topic === '') throw new TypeError(PAGE_STREAM.misuse.topic)
    if (typeof provider?.frame !== 'function' || typeof provider?.onChange !== 'function') throw new TypeError(PAGE_STREAM.misuse.provider)
    if (topics.has(topic)) throw new Error(PAGE_STREAM.misuse.taken(topic))
    topics.set(topic, provider)
    const off = provider.onChange(() => { for (const stream of [...streams]) stream.push(topic) })
    for (const stream of [...streams]) stream.push(topic)
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (topics.get(topic) === provider) topics.delete(topic)
      for (const stream of [...streams]) stream.drop(topic)
      off?.()
    }
  }

  const routes = new StreamingRouteHelper(ctx.connection.fetch)
  const events = (request) => routes.stream(request, (send) => {
    // The last frame sent per topic on this stream: an unchanged view is not sent again.
    const sent = new Map()
    const push = (topic) => {
      const provider = topics.get(topic)
      if (provider === undefined) return
      let json
      try {
        json = JSON.stringify({ [PAGE_STREAM.field.topic]: topic, [PAGE_STREAM.field.frame]: provider.frame(request.url) })
      } catch (error) {
        logger?.warn(PAGE_STREAM.log, topic, error?.code ?? error?.name)
        return
      }
      if (sent.get(topic) === json) return
      sent.set(topic, json)
      send(json)
    }
    const stream = Object.freeze({ push, drop: (topic) => sent.delete(topic) })
    const before = streams.size > 0
    streams.add(stream)
    watched(before)
    for (const topic of [...topics.keys()]) push(topic)
    return () => { if (streams.delete(stream)) watched(true) }
  })

  const dispose = routes.install([{ path: PAGE_STREAM.route, methods: [HTTP.get], fetch: events }])
  return Object.freeze({
    register,
    watching: () => streams.size > 0,
    onWatch(fn) { watchers.add(fn); return () => watchers.delete(fn) },
    dispose,
  })
}
