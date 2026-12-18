/**
 * The owner's routes (contract §4) on DSH's owner-only `connection.fetch`. Without a compatible
 * Fishball core every route answers 503 `board-unavailable`.
 */
import { ROUTE } from './constants/host.js'
import { CODE } from './constants/transitions.js'
import { isRecord, refusal, refusalValue } from './input.js'

/** Each owner write's route key → the service method it calls. */
const OWNER_WRITES = Object.freeze({ drop: 'drop', approve: 'approve', sendBack: 'sendBack', reopen: 'reopen', reopenMessage: 'reopenMessage', settings: 'settings', projectDelete: 'deleteProject', procedure: 'ownerProcedure' })
const statusOf = (status, codes) => codes.map((code) => [code, status])
const STATUS_OF = Object.freeze(Object.fromEntries([
  ...statusOf(ROUTE.status.badRequest, [CODE.invalidInput, CODE.limitReached, CODE.defaultProject]),
  ...statusOf(ROUTE.status.notFound, [CODE.notFound, CODE.projectNotFound, CODE.procedureNotFound]),
  ...statusOf(ROUTE.status.unavailable, [CODE.unavailable, CODE.archiveIncomplete, CODE.reopenFailed]),
]))
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: ROUTE.json })
// Transition refusals and stale answers are conflicts with the board's current state.
const refused = (error) => { const value = refusalValue(error); return json(STATUS_OF[value.code] ?? ROUTE.status.conflict, value) }
const bodyOf = async (request) => {
  try { const body = await request.json(); if (!isRecord(body)) throw new Error(); return body } catch { throw refusal(CODE.invalidInput) }
}

export function registerRoutes(ctx, { service, models, onBoard }) {
  const streams = new Set()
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
  const post = (method) => route(async (request, current) => {
    const body = await bodyOf(request)
    return current[method](body)
  })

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
      { path: ROUTE.board, methods: [ROUTE.get], fetch: route(async (_request, current) => current.view()) },
      { path: ROUTE.events, methods: [ROUTE.get], fetch: events },
      ...Object.entries(OWNER_WRITES).map(([route, method]) => ({ path: ROUTE[route], methods: [ROUTE.post], fetch: post(method) })),
      { path: ROUTE.models, methods: [ROUTE.get], fetch: route(async () => ({ ok: true, models: await models() })) },
      { path: ROUTE.taskSession, methods: [ROUTE.get], fetch: route(async (request, current) => current.taskSession({ taskId: new URL(request.url).searchParams.get(ROUTE.taskIdParam) })) },
    ]) disposers.push(ctx.connection.fetch.register({ ...entry, requestBody: ROUTE.requestBody }))
  } catch (error) {
    // A path another row claimed: withdraw what was registered, so no half-registered set remains.
    void dispose().catch(() => {})
    throw error
  }
  return dispose
}
