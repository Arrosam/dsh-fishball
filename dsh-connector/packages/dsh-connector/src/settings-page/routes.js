/**
 * The settings page's owner-only Fetch routes (design §5.9 steps 2–4; R-TOK-11). `create` is the
 * only route that ever answers a token value: once, in a JSON body sent `Cache-Control: no-store`,
 * never in a URL, a log or an error. A refusal carries a code only.
 */
import { API_CODE, HTTP, HTTP_METHOD, RESPONSE_HEADERS } from '../constants.js'
import { REFUSAL } from '../../mcp-schema/index.js'
import { parseAccessUrl } from '../ui/quick-access.js'
import { CREATE_ERROR } from '../tokens/index.js'
import { LOG, SETTINGS_PAGE } from './constants.js'

const json = (status, value) => new Response(JSON.stringify(value), { status, headers: RESPONSE_HEADERS.json })
const refused = (status, code) => json(status, { ok: false, code })
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * The create body, a JSON object, or undefined when it is unreadable, over the bound or not one.
 * Its `label` is passed on as it came: the registry owns the label rule and rejects a bad one with
 * a TypeError, which the route answers as a bad body.
 */
async function bodyOf(request) {
  let text
  try { text = await request.text() } catch { return undefined }
  if (Buffer.byteLength(text) > SETTINGS_PAGE.maxBodyBytes) return undefined
  let body
  try { body = JSON.parse(text) } catch { return undefined }
  return isRecord(body) ? body : undefined
}

/**
 * @param {{tokens: {create: (label: string) => Promise<{entryKey: string, label: string, value: string}>, notice: () => object | undefined}, logger: object}} options
 * @param [options.state] - `() => object`: the page's read-only state (C-WIRE); its route is
 *   registered only when it is given
 * @param [options.pairPhone] - `() => Promise<{ok: true, …} | {ok: false, code}>` (src/phone `pair`);
 *   its route is registered only when it is given
 * @returns {{path: string, methods: string[], fetch: (request: Request) => Promise<Response>}[]}
 */
export function routes({ tokens, state, setQuickAccess, pairPhone, logger }) {
  async function create(request) {
    const body = await bodyOf(request)
    if (body === undefined) return refused(HTTP.badRequest, API_CODE.badBody)
    let created
    // A failed write was logged by the registry with the label; the answer carries the code only.
    try { created = await tokens.create(body.label) } catch (error) {
      return error instanceof TypeError ? refused(HTTP.badRequest, API_CODE.badBody) : refused(HTTP.serverError, CREATE_ERROR.operationFailed)
    }
    logger.info(LOG.created, created.label)
    return json(HTTP.ok, { ok: true, entryKey: created.entryKey, label: created.label, value: created.value })
  }
  async function override(request) {
    const body = await bodyOf(request)
    if (!body || typeof body.entryKey !== 'string' || !Object.hasOwn(body, 'url') || Object.keys(body).length !== 2) {
      return refused(HTTP.badRequest, API_CODE.badBody)
    }
    const url = parseAccessUrl(body.url)
    if (url === undefined) return refused(HTTP.badRequest, REFUSAL.invalidArguments)
    try {
      const saved = await setQuickAccess(body.entryKey, url)
      return saved ? json(HTTP.ok, { ok: true }) : refused(HTTP.conflict, REFUSAL.forbidden)
    } catch { return refused(HTTP.serverError, REFUSAL.operationFailed) }
  }
  /**
   * **Pair phone** (docs/design/connector-mcp-qr §4.1): one new phone entry and its QR. Like
   * `create`, the one answer that carries the token (inside `payload` and `svg`), sent `no-store`.
   * Not ready → 409 with the reason; a failure → 500 `operation-failed`. Logs the label only.
   */
  async function phonePair() {
    let answer
    try { answer = await pairPhone() } catch { return refused(HTTP.serverError, CREATE_ERROR.operationFailed) }
    if (!answer.ok) return refused(answer.code === CREATE_ERROR.operationFailed ? HTTP.serverError : HTTP.conflict, answer.code)
    logger.info(LOG.created, answer.label)
    return json(HTTP.ok, answer)
  }
  return [
    { path: SETTINGS_PAGE.route.create, methods: [HTTP_METHOD.post], fetch: create },
    ...(pairPhone === undefined ? [] : [{ path: SETTINGS_PAGE.route.phonePair, methods: [HTTP_METHOD.post], fetch: phonePair }]),
    { path: SETTINGS_PAGE.route.notice, methods: [HTTP_METHOD.get], fetch: async () => json(HTTP.ok, { ok: true, notice: tokens.notice() ?? null }) },
    ...(setQuickAccess === undefined ? [] : [{ path: SETTINGS_PAGE.route.quickAccess, methods: [HTTP_METHOD.post], fetch: override }]),
    ...(state === undefined ? [] : [{ path: SETTINGS_PAGE.route.state, methods: [HTTP_METHOD.get], fetch: async () => json(HTTP.ok, { ok: true, ...state() }) }]),
  ]
}
