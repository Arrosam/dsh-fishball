import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { CODE, ROUTE } from './constants.js'
import { isRecord, refusalValue } from './board.js'
import { canonicalBoardHost, connectorOrigin } from './embed.js'

export const EMBED = Object.freeze({
  path: '/api/fishball-board-embed/', nonce: /^[A-Za-z0-9_-]{16,64}$/,
  ticket: /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/, token: /^[A-Za-z0-9_-]{43}$/,
  ttlMs: 10 * 60 * 1000, sessions: 128, pending: 16, bytes: 8192, bodyTimeoutMs: 5000,
  header: 'x-fishball-board', media: 'application/json',
})
const METHODS = new Set(['view', 'drop', 'approve', 'sendBack', 'feedback', 'reminder', 'reopen'])
const WRITE = new Set([...METHODS].filter((method) => method !== 'view'))
const PUBLIC_ERROR = Object.freeze({ unauthorized: 'board-admission-invalid', forbidden: 'board-admission-forbidden', unavailable: CODE.unavailable })
const esc = (value) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
const noCache = Object.freeze({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' })
const available = (base) => typeof base === 'string' && canonicalBoardHost(base) === base
const response = (res, status, content, type = EMBED.media, extra = {}) => {
  res.writeHead(status, { ...noCache, 'Content-Type': type + '; charset=utf-8', ...extra })
  res.end(type === EMBED.media ? JSON.stringify(content) : content)
}
const fail = (res, status, code) => response(res, status, { ok: false, code })
const unauthorized = (res) => fail(res, 401, PUBLIC_ERROR.unauthorized)
const forbidden = (res) => fail(res, 403, PUBLIC_ERROR.forbidden)
const keysAre = (value, required, optional = []) => isRecord(value) && required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => required.includes(key) || optional.includes(key))

async function bodyOf(req) {
  if (!req.headers['content-type']?.toLowerCase().match(/^application\/json(?:\s*;|$)/)) return undefined
  const iterator = req.iterator({ destroyOnReturn: false })
  const chunks = []
  let bytes = 0
  const timer = setTimeout(() => req.destroy(), EMBED.bodyTimeoutMs)
  timer.unref?.()
  try {
    for await (const chunk of iterator) {
      bytes += chunk.length
      if (bytes > EMBED.bytes) return undefined
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch { return undefined }
  finally { clearTimeout(timer) }
}

const pageOf = (parent, nonce) => '<!doctype html><html lang="en" data-parent-origin="' + esc(parent) + '" data-nonce="' + esc(nonce) + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Task board</title><link rel="stylesheet" href="board.css"></head><body><main id="task-board" aria-label="Task board"></main><script type="module" src="board.js"></script></body></html>'
const staticAssets = () => ({ script: readFileSync(new URL('../assets/board-embed/board.js', import.meta.url), 'utf8'), style: readFileSync(new URL('../assets/board-embed/board.css', import.meta.url), 'utf8') })
const projectBoard = ({ revision, timeZone, now, tasks, memos, unfinished, paused }) => ({ ok: true, revision, timeZone, now, tasks, memos, unfinished, paused })
const projectWrite = ({ ok, revision, task, sessions, code, field }) => ok ? { ok, revision, task, sessions } : { ok: false, code, ...(field === undefined ? {} : { field }) }

/** No owner middleware, cookie, full DSH app, or cross-origin API. Board scope is a separate capability. */
export function createBoardEmbed({ service, admission, now = Date.now, assets = staticAssets() }) {
  const sessions = new Map()
  let pending = 0
  let closed = false
  const prune = () => { for (const [token, session] of sessions) if (session.until <= now()) sessions.delete(token) }
  async function pass(req, res, handler) {
    if (pending >= EMBED.pending) return fail(res, 429, PUBLIC_ERROR.unavailable)
    pending++
    try { return await handler() } catch { if (!res.headersSent) return fail(res, 503, PUBLIC_ERROR.unavailable) }
    finally { pending-- }
  }
  const serve = (name, method, allow, handler) => ({ kind: 'exact', path: EMBED.path + name, handler(req, res) {
    const base = admission.base()
    if (closed || !available(base)) return fail(res, 404, PUBLIC_ERROR.unavailable)
    const dest = new URL(base)
    if (req.headers.host?.toLowerCase() !== dest.host) return forbidden(res)
    const url = new URL(req.url, dest.origin)
    if (url.origin !== dest.origin || ![EMBED.path + name, new URL(EMBED.path.slice(1) + name, dest).pathname].includes(url.pathname)) return forbidden(res)
    if (req.method !== method) return fail(res, 405, PUBLIC_ERROR.forbidden)
    if (!allow(url, req, dest)) return forbidden(res)
    return pass(req, res, () => handler(req, res, url, base))
  } })
  const noQuery = (url) => !url.search
  // Nested cross-site iframes still initiate a same-origin request from this document. Origin,
  // custom JSON header and a board bearer are required; no CORS response is sent.
  const framePost = (url, req, dest) => noQuery(url) && req.headers.origin === dest.origin && req.headers[EMBED.header] === '1'
  const routes = [
    serve('page', 'GET', (url) => {
      const parent = url.searchParams.get('parent')
      return url.searchParams.size === 2 && connectorOrigin(parent) === parent && EMBED.nonce.test(url.searchParams.get('nonce') ?? '') && admission.allowParent(parent)
    }, (_req, res, url) => {
      const parent = url.searchParams.get('parent')
      response(res, 200, pageOf(parent, url.searchParams.get('nonce')), 'text/html', {
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors " + parent,
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
      })
    }),
    serve('board.js', 'GET', noQuery, (_req, res) => response(res, 200, assets.script, 'text/javascript')),
    serve('board.css', 'GET', noQuery, (_req, res) => response(res, 200, assets.style, 'text/css')),
    serve('redeem', 'POST', framePost, async (req, res, _url, base) => {
      const data = await bodyOf(req)
      if (!keysAre(data, ['ticket', 'nonce', 'parentOrigin']) || typeof data.ticket !== 'string' || !EMBED.ticket.test(data.ticket) || typeof data.nonce !== 'string' || !EMBED.nonce.test(data.nonce)) return fail(res, 400, CODE.invalidInput)
      if (connectorOrigin(data.parentOrigin) !== data.parentOrigin || !admission.allowParent(data.parentOrigin)) return forbidden(res)
      prune()
      if (sessions.size >= EMBED.sessions) return fail(res, 429, PUBLIC_ERROR.unavailable)
      const grant = await admission.redeem({ ...data, base })
      if (!grant || closed || admission.base() !== base) return unauthorized(res)
      const token = randomBytes(32).toString('base64url')
      sessions.set(token, { grant, base, until: now() + EMBED.ttlMs })
      response(res, 200, { ok: true, token })
    }),
    serve('access', 'POST', framePost, async (req, res, _url, base) => {
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
      const session = token && sessions.get(token)
      if (!session || session.until <= now() || session.base !== base) { if (token) sessions.delete(token); return unauthorized(res) }
      const data = await bodyOf(req)
      if (!keysAre(data, ['method'], ['body']) || typeof data.method !== 'string') return fail(res, 400, CODE.invalidInput)
      if (!METHODS.has(data.method)) return forbidden(res)
      if (WRITE.has(data.method) ? !isRecord(data.body) : data.body !== undefined) return fail(res, 400, CODE.invalidInput)
      if (!await admission.valid(session.grant) || closed || session.until <= now() || admission.base() !== base) { sessions.delete(token); return unauthorized(res) }
      const board = service()
      if (!board) return fail(res, 503, CODE.unavailable)
      try {
        const result = data.method === 'view' ? projectBoard(await board.view()) : projectWrite(await board[data.method](data.body))
        response(res, result.ok ? 200 : statusOf(result.code), result)
      } catch (error) {
        const result = refusalValue(error)
        response(res, statusOf(result.code), result)
      }
    }),
  ]
  return Object.freeze({ routes, close() { closed = true; sessions.clear() } })
}
const statusOf = (code) => ({ [CODE.invalidInput]: ROUTE.status.badRequest, [CODE.notFound]: ROUTE.status.notFound,
  [CODE.unavailable]: ROUTE.status.unavailable, [CODE.limitReached]: ROUTE.status.badRequest })[code] ?? ROUTE.status.conflict
