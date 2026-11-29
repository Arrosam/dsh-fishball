/**
 * The owner's routes (contract §4) on DSH's owner-only `connection.fetch`: read and follow the one
 * board, save the owner's edit, set a routine, decide a review, change the settings, list the
 * models the updater may use. Without a compatible Fishball core every route answers 503
 * `board-unavailable`: the board is Fishball's, and the general per-session routes are gone
 * (a stale client naming a session is never redirected to Fishball's board).
 */
import { CODE, ROUTE } from './constants.js'
import { isRecord, refusal, refusalValue } from './board.js'

const STATUS_OF = Object.freeze({
  [CODE.invalidInput]: ROUTE.status.badRequest,
  [CODE.limitReached]: ROUTE.status.badRequest,
  [CODE.notFound]: ROUTE.status.notFound,
  [CODE.unavailable]: ROUTE.status.unavailable,
})
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: ROUTE.json })
// Transition refusals and stale answers are conflicts with the board's current state.
const refused = (error) => { const value = refusalValue(error); return json(STATUS_OF[value.code] ?? ROUTE.status.conflict, value) }
const bodyOf = async (request) => {
  try { const body = await request.json(); if (!isRecord(body)) throw new Error(); return body } catch { throw refusal(CODE.invalidInput) }
}

/**
 * @param deps.service() - the bound board service (service.js), or undefined without core.
 * @param deps.models() - the updater's pickable models (cached by the caller).
 * @param deps.onBoard(fn) - follow board changes; returns its disposer.
 * @returns {() => Promise<void>} withdraws the routes and closes every open stream.
 */
export function registerRoutes(ctx, { service, models, onBoard }) {
  const streams = new Set()
  /** The bound service; the owner's zone from `?tz=` is stored on the way. */
  const bound = (request) => {
    const current = service()
    if (!current) throw refusal(CODE.unavailable)
    const zone = new URL(request.url).searchParams.get(ROUTE.zoneParam)
    if (zone) current.setZone(zone)
    return current
  }
  const route = (handler) => async (request) => {
    try { return json(ROUTE.status.ok, await handler(request, bound(request))) } catch (error) { return refused(error) }
  }
  const post = (action) => route(async (request, current) => action(current, await bodyOf(request)))

  const board = route(async (request, current) => request.method === ROUTE.get ? current.view() : current.saveOwner(await bodyOf(request)))

  async function events(request) {
    let current
    try { current = bound(request) } catch (error) { return refused(error) }
    const encoder = new TextEncoder()
    let close = () => {}
    const body = new ReadableStream({
      start(controller) {
        // A stream the browser already closed throws on enqueue; close it so it never breaks a commit.
        const send = (text) => { try { controller.enqueue(encoder.encode(text)) } catch { close() } }
        const push = () => { try { send(ROUTE.frame(JSON.stringify((service() ?? current).view()))) } catch { close() } }
        const off = onBoard(push)
        close = () => {
          if (!streams.delete(close)) return
          off()
          request.signal?.removeEventListener(ROUTE.abort, close)
          try { controller.close() } catch { /* already closed by the reader */ }
        }
        streams.add(close)
        request.signal?.addEventListener(ROUTE.abort, close)
        push()
      },
      cancel: () => close(),
    })
    return new Response(body, { status: ROUTE.status.ok, headers: ROUTE.eventStream })
  }

  const disposers = []
  const dispose = async () => {
    for (const close of [...streams]) close()
    await Promise.all(disposers.splice(0).map((withdraw) => withdraw?.()))
  }
  try {
    for (const entry of [
      { path: ROUTE.board, methods: [ROUTE.get, ROUTE.post], fetch: board },
      { path: ROUTE.events, methods: [ROUTE.get], fetch: events },
      { path: ROUTE.routine, methods: [ROUTE.post], fetch: post((current, body) => {
        // The owner's form names the version it edited, so a stale form never overwrites a newer routine.
        if (!Number.isSafeInteger(body.expectedVersion)) throw refusal(CODE.invalidInput, 'expectedVersion')
        const { routine, ...rest } = body
        return current.setRoutine(routine === null ? { ...rest, clear: true } : isRecord(routine) ? { ...rest, ...routine } : (() => { throw refusal(CODE.invalidInput, 'routine') })())
      }) },
      { path: ROUTE.review, methods: [ROUTE.post], fetch: post((current, body) => current.decideReview(body)) },
      { path: ROUTE.settings, methods: [ROUTE.post], fetch: post((current, body) => current.settings(body)) },
      { path: ROUTE.models, methods: [ROUTE.get], fetch: route(async () => ({ ok: true, models: await models() })) },
    ]) disposers.push(ctx.connection.fetch.register({ ...entry, requestBody: ROUTE.requestBody }))
  } catch (error) {
    // A path another row claimed: withdraw what was registered, so no half-registered set remains.
    void dispose().catch(() => {})
    throw error
  }
  return dispose
}
