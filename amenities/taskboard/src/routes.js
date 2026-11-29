/**
 * The UI's routes (docs/plugins/fishball-taskboard.md §4) on DSH's owner-only `connection.fetch`,
 * each for one session named by `?session=`: read the board, follow it (SSE), save the user's edit,
 * resolve a completion review, and read or change the turn-end judge settings.
 * A save on the Fishball manager's own board still wakes Fishball once with what changed (§5),
 * through core's `manager.notify`; any other session's save is just saved.
 */
import { randomUUID } from 'node:crypto'
import { CODE, HOST, JUDGE_ROUTE_KEYS, LOG, NAMESPACE, ROUTE } from './constants.js'
import { isRecord, refusal, refusalValue, saveBoard, viewOf } from './board.js'
import { publicReviews, pruneReviews, resolveReview } from './reviews.js'
import { describeUserEdit } from './message.js'
import { JUDGE_LIMIT, ROUTE_FOLLOW } from './judge-constants.js'
import { modelRoute } from './judge-model.js'

const STATUS_OF = Object.freeze({
  [CODE.invalidInput]: ROUTE.status.badRequest,
  [CODE.limitReached]: ROUTE.status.badRequest,
  [CODE.notFound]: ROUTE.status.notFound,
  [CODE.noSession]: ROUTE.status.notFound,
  [CODE.stale]: ROUTE.status.conflict,
  [CODE.selfReview]: ROUTE.status.badRequest,
})

const json = (status, value) => new Response(JSON.stringify(value), { status, headers: ROUTE.json })
const refused = (error, extra) => {
  const value = { ...refusalValue(error), ...extra }
  return json(STATUS_OF[value.code] ?? ROUTE.status.unavailable, value)
}

/** The board view a session's page reads (GET board, the SSE frames, the page-stream topic). */
export const boardView = (store, sessionId, judgeVersion) => {
  const row = store.row(sessionId)
  return { ok: true, sessionId, ...viewOf(row.board), reviews: publicReviews(row.reviews), judgeVersion }
}

/** Fishball's manager when this session is it (looked up per call: core may come and go). */
function managerFor(ctx, sessionId) {
  const instance = ctx.get(HOST.fishball.service)
  const manager = instance?.apiVersion === HOST.fishball.apiVersion ? instance.manager : undefined
  return typeof manager?.notify === 'function' && manager.sessionId?.() === sessionId ? manager : undefined
}

async function tellFishball(ctx, sessionId, before, after) {
  const manager = managerFor(ctx, sessionId)
  if (manager === undefined) return false
  try {
    await manager.notify({ pluginId: NAMESPACE, dedupeKey: HOST.userEditKey + randomUUID(), text: describeUserEdit(before, after), wake: true })
    return true
  } catch (error) {
    ctx.logger(NAMESPACE).warn(LOG.notifyFailed, error?.code ?? error?.name)
    return false
  }
}

/**
 * @param ctx - the row's context.
 * @param deps.store - the per-session store; deps.automation - the turn-end driver;
 *   deps.model - the judge model port; deps.gates - the launch gates; deps.now - the clock.
 * @returns {() => Promise<void>} withdraws the routes and closes every open stream.
 */
export function registerRoutes(ctx, { store, automation, model, gates, now = Date.now }) {
  const streams = new Set()
  // The pinnable list prepares one call per model: reuse it briefly (the panel re-reads on every
  // judge event).
  let models = { at: Number.NEGATIVE_INFINITY, list: Promise.resolve([]) }
  const modelList = () => {
    if (now() - models.at > HOST.modelsCacheMs) models = { at: now(), list: model.models().catch(() => []) }
    return models.list
  }

  /** The session a request names, if it is one this DSH has (live, stored, or on disk). */
  async function sessionOf(request) {
    const id = new URL(request.url).searchParams.get(ROUTE.sessionParam)
    if (typeof id !== 'string' || !HOST.sessionIdPattern.test(id)) throw refusal(CODE.invalidInput, ROUTE.sessionParam)
    if (ctx.get(HOST.agents)?.get(id) !== undefined || store.hasRow(id)) return id
    const query = ctx.get(HOST.sessionQuery)
    let exists = false
    try { exists = typeof query?.inspectSession === 'function' && await query.inspectSession(id, (session) => session.header?.id === id) === true } catch { exists = false }
    if (!exists) throw refusal(CODE.noSession, ROUTE.sessionParam)
    return id
  }
  const bodyOf = async (request) => {
    try { const body = await request.json(); if (!isRecord(body)) throw new Error(); return body } catch { throw refusal(CODE.invalidInput) }
  }
  const route = (handler) => async (request) => {
    let sessionId
    try {
      sessionId = await sessionOf(request)
      return json(ROUTE.status.ok, await handler(request, sessionId))
    } catch (error) {
      // `stale` names the current revision, so the UI knows the draft's base is behind.
      return refused(error, error?.code === CODE.stale && sessionId ? { revision: store.row(sessionId).board.revision } : {})
    }
  }

  const board = route(async (request, sessionId) => {
    if (request.method === ROUTE.get) return boardView(store, sessionId, automation.version())
    const body = await bodyOf(request)
    const { before, after } = await store.change(sessionId, (row) => {
      const next = saveBoard(row.board, body, now())
      // A review of a task the user deleted or moved out of awaiting_review has nothing left to confirm.
      return next === row.board ? {} : { row: { ...row, board: next, reviews: pruneReviews(row.reviews, next) } }
    })
    const changed = after.board !== before.board
    return { ok: true, revision: after.board.revision, changed, notified: changed && await tellFishball(ctx, sessionId, before.board, after.board) }
  })

  const review = route(async (request, sessionId) => {
    const body = await bodyOf(request)
    // The owner's own decision (this route is owner-only): the only place a review is confirmed.
    const { after } = await store.change(sessionId, (row) => {
      // Confirm makes the task done; reject returns it to its status before the review.
      const resolved = resolveReview(row.board, row.reviews, body, { at: now(), owner: true })
      return { row: { ...row, board: resolved.board, reviews: resolved.reviews } }
    })
    return { ok: true, revision: after.board.revision }
  })

  const judge = route(async (_request, sessionId) => {
    const { control } = store.row(sessionId)
    const gate = gates()
    return {
      ok: true, sessionId,
      global: { enabled: store.settings().enabled },
      session: { enabled: control.enabled, route: control.route },
      models: await modelList(),
      mode: automation.automatic() ? JUDGE_ROUTE_KEYS.automatic : JUDGE_ROUTE_KEYS.manual,
      gates: gate,
      pause: control.pause,
      stall: { count: control.stall, limit: JUDGE_LIMIT.stallLimit },
      intent: control.intent && { state: control.intent.state, taskId: control.intent.taskId },
      last: control.last,
    }
  })

  const settings = route(async (request, sessionId) => {
    const body = await bodyOf(request)
    const keys = Object.keys(body)
    if (keys.length !== 1) throw refusal(CODE.invalidInput)
    const [key] = keys
    const value = body[key]
    if (key === JUDGE_ROUTE_KEYS.global && typeof value === 'boolean') await automation.setGlobal(value)
    else if (key === JUDGE_ROUTE_KEYS.enabled && typeof value === 'boolean') await automation.setSession(sessionId, value)
    else if (key === JUDGE_ROUTE_KEYS.route && (value === ROUTE_FOLLOW || modelRoute(value))) {
      await automation.setRoute(sessionId, value === ROUTE_FOLLOW ? value : { provider: value.provider, model: value.model })
    } else throw refusal(CODE.invalidInput, key)
    return { ok: true }
  })

  const resume = route(async (request, sessionId) => {
    const body = await bodyOf(request)
    if (Object.keys(body).length !== 0) throw refusal(CODE.invalidInput)
    await automation.resume(sessionId)
    return { ok: true }
  })

  async function events(request) {
    // The session is checked before the stream opens, so a bad id answers as every route does.
    let sessionId
    try { sessionId = await sessionOf(request) } catch (error) { return refused(error) }
    const encoder = new TextEncoder()
    let close = () => {}
    const body = new ReadableStream({
      start(controller) {
        // A stream the browser already closed throws on enqueue; close it so it never breaks a commit.
        const send = (text) => { try { controller.enqueue(encoder.encode(text)) } catch { close() } }
        const push = () => { try { send(ROUTE.frame(JSON.stringify(boardView(store, sessionId, automation.version())))) } catch { close() } }
        const offBoard = store.onChange((changed) => { if (changed === sessionId) push() })
        const offJudge = automation.onChange((changed, version) => {
          if (changed === sessionId || changed === undefined) send(ROUTE.namedFrame(ROUTE.judgeEvent, JSON.stringify({ sessionId, version })))
        })
        close = () => {
          if (!streams.delete(close)) return
          offBoard()
          offJudge()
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
      { path: ROUTE.review, methods: [ROUTE.post], fetch: review },
      { path: ROUTE.judge, methods: [ROUTE.get], fetch: judge },
      { path: ROUTE.judgeSettings, methods: [ROUTE.post], fetch: settings },
      { path: ROUTE.judgeResume, methods: [ROUTE.post], fetch: resume },
    ]) disposers.push(ctx.connection.fetch.register({ ...entry, requestBody: ROUTE.requestBody }))
  } catch (error) {
    // A path another row claimed: withdraw what was registered, so no half-registered set remains.
    void dispose().catch(() => {})
    throw error
  }
  return dispose
}