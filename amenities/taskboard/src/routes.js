/**
 * The owner's routes (contract §4) on DSH's owner-only `connection.fetch`. Without a compatible
 * Fishball core every route answers 503 `board-unavailable`.
 */
import { HOST, ROUTE } from './constants/host.js'
import { CODE, canonicalProjectCode } from './constants/transitions.js'
import { isRecord, refusal, refusalValue } from './input.js'
import { bindProjectRuntime } from './project-handoff.js'

/** Each owner write's route key → the service method it calls. */
const OWNER_WRITES = Object.freeze({
  drop: 'drop', approve: 'approve', sendBack: 'sendBack', reopen: 'reopen', reopenMessage: 'reopenMessage',
  watchSave: 'saveWatch', watchPause: 'pauseWatch', watchResume: 'resumeWatch',
  settings: 'settings', projectDelete: 'deleteProject', procedure: 'ownerProcedure',
  projectIcon: 'setProjectIcon', projectRename: 'renameProject', projectArchive: 'archiveProject', projectUnarchive: 'unarchiveProject',
  projectStart: 'startProjectRoute',
})
const statusOf = (status, codes) => codes.map((code) => [code, status])
const STATUS_OF = Object.freeze(Object.fromEntries([
  ...statusOf(ROUTE.status.badRequest, [CODE.invalidInput, CODE.limitReached, CODE.defaultProject]),
  ...statusOf(ROUTE.status.notFound, [CODE.notFound, CODE.projectNotFound, CODE.procedureNotFound]),
  ...statusOf(ROUTE.status.unavailable, [CODE.unavailable, CODE.archiveIncomplete, CODE.reopenFailed]),
]))
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: ROUTE.json })
// Transition refusals and stale answers are conflicts with the board's current state; legacy uppercase
// Project codes are canonicalized to lowercase before answering.
const refused = (error) => {
  const code = canonicalProjectCode(error?.code)
  // A typed core Project-session refusal (archive/unarchive) can carry a code outside the board's own
  // CODE table; preserve it as a conflict (the fallback status) instead of collapsing it to board-unavailable.
  if (!error?.transition && error?.projectRefusal === true && typeof code === 'string' && code !== '' && !Object.values(CODE).includes(code)) {
    return json(ROUTE.status.conflict, { ok: false, code, ...(error.field === undefined ? {} : { field: error.field }), ...(error.details ?? {}) })
  }
  const value = refusalValue(code === error?.code ? error : { ...error, code })
  return json(STATUS_OF[value.code] ?? ROUTE.status.conflict, value)
}
const bodyOf = async (request) => {
  try { const body = await request.json(); if (!isRecord(body)) throw new Error(); return body } catch { throw refusal(CODE.invalidInput) }
}

export function registerRoutes(ctx, { service, models, onBoard }) {
  // Project icon/archived/running view state and the board-only Project Session capability are read from
  // the live row context; the resolver is lazy so a core that binds after route registration is seen.
  const lookup = (name) => () => { try { return ctx.get(name) } catch { return undefined } }
  const archivedIds = () => {
    try { return ctx.get(HOST.workspaceRegistry)?.archivedSessionIds } catch { return undefined }
  }
  bindProjectRuntime({ core: lookup(HOST.service), agents: lookup(HOST.agents), archivedIds })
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
      { path: ROUTE.suggestions, methods: [ROUTE.get], fetch: route(async (request, current) => {
        const query = new URL(request.url).searchParams
        return current.suggestions({ sessionId: query.get(ROUTE.sessionIdParam), language: query.get(ROUTE.languageParam) })
      }) },
      { path: ROUTE.models, methods: [ROUTE.get], fetch: route(async () => ({ ok: true, models: await models() })) },
      { path: ROUTE.taskSession, methods: [ROUTE.get], fetch: route(async (request, current) => current.taskSession({ taskId: new URL(request.url).searchParams.get(ROUTE.taskIdParam) })) },
      { path: ROUTE.projectSession, methods: [ROUTE.get], fetch: route(async (request, current) => current.projectSession({ projectId: new URL(request.url).searchParams.get(ROUTE.projectIdParam) })) },
      { path: ROUTE.projectExchange, methods: [ROUTE.get], fetch: route(async (request, current) => current.readExchange(new URL(request.url).searchParams.get(ROUTE.exchangeIdParam))) },
    ]) disposers.push(ctx.connection.fetch.register({ ...entry, requestBody: ROUTE.requestBody }))
  } catch (error) {
    // A path another row claimed: withdraw what was registered, so no half-registered set remains.
    void dispose().catch(() => {})
    throw error
  }
  return dispose
}
