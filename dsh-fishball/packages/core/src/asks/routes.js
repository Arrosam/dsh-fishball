/**
 * The ask cards' owner-only Fetch routes in the Fishball DSH (task F-ASKCARD; R-FB-11; Q-U2). The
 * browser half (fishball-ui's client.asks.js) draws the cards from them in Fishball's own
 * conversation. DSH's `connection.fetch` is owner-only and applies its Host/Origin fence first, as for core's other
 * routes; F-WIRE calls this from core's row in the Fishball DSH only, never in a main DSH.
 * They are core's published routes, the seam fishball-ui's card reads (F-UI, R-FB-14).
 *
 * - GET `ASK_ROUTE.events`: an SSE stream; each frame is `{managerSessionId, cards}`, the first at
 *   once and then one per change of the card list or of the manager session's id. The manager id
 *   tells the page which conversation is Fishball's, so the card shows there only; a frame on its
 *   change is what shows cards already stored when the page connected before the manager existed.
 *   Its lifetime is core's `StreamingRouteHelper` (http/routes.js).
 * - POST `ASK_ROUTE.answer` `{cards: [{cardId, answers}], attachments?}`: `service.answer` (Fishball's own
 *   question cards, questions.js): one send, all or nothing, delivered to Fishball as one message,
 *   carrying the composer's `attachments` after its text (attachments.js);
 *   the older one-card body `{cardId, answers}` is that send with one card. 200 `{ok: true}`, 404
 *   for `unknown-target`, 409 for another refusal, 400 for an unreadable body or
 *   `invalid-arguments`. Nothing is sent to a target. There are no permission or managed cards
 *   (the user, 2026-11-30: only Fishball asks the user), so a body with neither field is
 *   `invalid-arguments`.
 * - GET `ASK_ROUTE.image` `?card=<cardId>&n=<n>`: `service.image`, core's copy of a pending card's
 *   image n (1-based) with the type core sniffed, nosniff and a private cache header; 404 for an
 *   unknown card or index, a settled card or a copy gone from disk.
 */
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { MCP } from '../../contracts/constants.js'
import { HTTP, jsonResponse as json, StreamingRouteHelper } from '../http/routes.js'
import { ASK_HTTP, ASK_ROUTE } from './constants.js'

const REFUSAL = MCP.refusal

const statusOf = (result) => {
  if (result.ok === true) return ASK_HTTP.ok
  if (result.code === SEAM_TARGETS.refusal.unknownTarget) return ASK_HTTP.notFound
  return result.code === REFUSAL.invalidArguments ? ASK_HTTP.badRequest : ASK_HTTP.conflict
}

/**
 * @param {object} ctx a Cordis context with DSH's `connection.fetch`
 * @param {object} options
 * @param {object} options.service the question cards (questions.js `createQuestionCards`: `list`, `onChange`, `answer`)
 * @param {() => string | undefined} options.managerSessionId the manager session's id once it exists
 * @param {(fn: () => void) => () => void} [options.onManagerChange] calls `fn` after the manager
 *   session's id changes and returns its disposer (F-WIRE binds it to the chat row's manager); without
 *   it a frame follows card changes only
 * @param {() => object} [options.frame] shared snapshot when served alongside the page stream
 * @param {(fn: () => void) => () => void} [options.onChange] shared snapshot subscription
 * @returns {() => Promise<void>} withdraws the routes (DSH's disposers are async) and closes every
 *   open stream
 */
export function registerAskRoutes(ctx, { service, managerSessionId, onManagerChange,
  frame = () => ({ managerSessionId: managerSessionId() ?? null, cards: service.list() }),
  onChange = (push) => {
    const offCards = service.onChange(push)
    const offManager = onManagerChange?.(push)
    return () => { offCards(); offManager?.() }
  },
}) {
  const routes = new StreamingRouteHelper(ctx.connection.fetch)
  const events = (request) => routes.stream(request, (send, close) => {
    // A frame that cannot be built ends this stream, never the card store's listener.
    const push = () => { try { send(JSON.stringify(frame())) } catch { close() } }
    const unsubscribe = onChange(push)
    push()
    return unsubscribe
  })

  async function image(request) {
    const query = new URL(request.url).searchParams
    const found = await service.image(query.get(ASK_ROUTE.imageQuery.card), Number(query.get(ASK_ROUTE.imageQuery.n)))
    if (found === undefined) return new Response(null, { status: ASK_HTTP.notFound })
    return new Response(found.bytes, { status: ASK_HTTP.ok, headers: ASK_ROUTE.imageHeaders(found.type) })
  }

  async function answer(request) {
    let body
    try { body = await request.json() } catch { return json(ASK_HTTP.badRequest, { ok: false, code: REFUSAL.invalidArguments }) }
    if (body === null || typeof body !== 'object') return json(ASK_HTTP.badRequest, { ok: false, code: REFUSAL.invalidArguments })
    const cards = Object.hasOwn(body, ASK_ROUTE.cardsField) ? body[ASK_ROUTE.cardsField]
      : Object.hasOwn(body, ASK_ROUTE.cardIdField) ? [{ cardId: body.cardId, answers: body.answers }] : undefined
    const result = cards === undefined ? { ok: false, code: REFUSAL.invalidArguments } : await service.answer(cards, body[ASK_ROUTE.attachmentsField])
    return json(statusOf(result), result)
  }

  return routes.install([
    { path: ASK_ROUTE.events, methods: [HTTP.get], fetch: events },
    { path: ASK_ROUTE.answer, methods: [HTTP.post], fetch: answer },
    { path: ASK_ROUTE.image, methods: [HTTP.get], fetch: image },
  ])
}
