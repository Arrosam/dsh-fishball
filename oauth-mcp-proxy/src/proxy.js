/**
 * The stdio side of `serve`: newline-delimited JSON-RPC from the MCP client, forwarded as Streamable
 * HTTP POSTs to the one upstream server. The allowlist is enforced here twice: tools/call for a tool
 * outside the allowed set is answered locally and never reaches the upstream, and tools/list results
 * are filtered so the client only ever sees allowed tools. Only FORWARDED request methods and
 * notifications go upstream; every other request is answered locally.
 */
import { FORWARDED, JSONRPC, MCP } from './constants.js'
import { MESSAGES } from './messages.js'

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const hasId = (message) => Object.hasOwn(message, 'id')

class UpstreamError extends Error {}

/** One JSON-RPC message per SSE event: the event's data lines, joined (WHATWG event-stream rules). */
function parseEventStream(text) {
  const messages = []
  let data = []
  for (const line of text.split(MCP.sse.line)) {
    if (line === '') {
      if (data.length) messages.push(data.join('\n'))
      data = []
      continue
    }
    const colon = line.indexOf(MCP.sse.separator)
    const field = colon < 0 ? line : line.slice(0, colon)
    if (field === MCP.sse.field) data.push(colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, ''))
  }
  if (data.length) messages.push(data.join('\n'))
  return messages
}

export class McpProxy {
  /**
   * @param {object} options
   * @param {string} options.upstream - the remote MCP endpoint.
   * @param {string[]} [options.anonymousMethods] - methods first sent without a token (profile data).
   * @param {object} options.tokens - TokenSource: accessToken(force?) and allowedTools().
   * @param {(message: object) => void} options.send - writes one message to the client.
   * @param {(text: string) => void} [options.log] - diagnostics (stderr); never given a secret.
   */
  constructor({ upstream, tokens, send, anonymousMethods = [], log = () => {} }) {
    Object.assign(this, { upstream, tokens, send, anonymousMethods, log })
    this.sessionId = undefined
    this.protocolVersion = undefined
    /** Settles when the latest initialize finished (resolved or failed). */
    this.initializing = undefined
  }

  error(id, code, message) { this.send({ jsonrpc: JSONRPC.version, id, error: { code, message } }) }

  /** Handle one raw line from the client. Resolves once its reply (if any) was sent. */
  async receive(line) {
    if (line.trim() === '') return
    let message
    try { message = JSON.parse(line) } catch { return this.error(null, JSONRPC.parseError, MESSAGES.parseError) }
    if (!isObject(message)) return this.error(null, JSONRPC.invalidRequest, MESSAGES.invalidRequest)
    if (typeof message.method !== 'string') return // a client response: the proxy sends the client no requests
    if (!hasId(message)) {
      if (message.method.startsWith(MCP.notificationPrefix)) await this.forward(message).catch((error) => this.log(error.message))
      return
    }
    // MCP forbids a null id; an object id could not be matched to its response reliably.
    if (!JSONRPC.idTypes.includes(typeof message.id)) return this.error(null, JSONRPC.invalidRequest, MESSAGES.invalidId)
    if (!FORWARDED.includes(message.method)) return this.error(message.id, JSONRPC.methodNotFound, MESSAGES.methodNotFound + message.method)
    if (message.method === MCP.toolsCall && !this.callAllowed(message)) return this.refuseCall(message)
    const forwarding = this.forward(message)
    // Later messages wait for initialize: they need the session id and protocol version it returns
    // (clients normally wait anyway; this keeps a pipelining client correct).
    if (message.method === MCP.initialize) this.initializing = forwarding.catch(() => {})
    try { await forwarding } catch (error) { this.error(message.id, JSONRPC.internalError, error.message) }
  }

  callAllowed(message) {
    const name = message.params?.name
    return typeof name === 'string' && this.tokens.allowedTools().has(name)
  }

  refuseCall(message) {
    const name = message.params?.name
    // JSON text, not String(): a client-sent object may have no usable toString.
    this.error(message.id, JSONRPC.invalidParams, MESSAGES.notAllowed + (typeof name === 'string' ? name : JSON.stringify(name ?? null)))
  }

  /** A token for this message; a tools/call is checked again because a refresh can narrow the scopes. */
  async authorize(message, force) {
    const token = await this.tokens.accessToken(force)
    return message.method === MCP.toolsCall && !this.callAllowed(message) ? undefined : token
  }

  async forward(message) {
    if (message.method !== MCP.initialize) await this.initializing
    let token
    if (!this.anonymousMethods.includes(message.method)) {
      token = await this.authorize(message, false)
      if (token === undefined) return this.refuseCall(message)
    }
    let response = await this.post(message, token)
    // 401: an anonymous attempt gets a token; a token gets one forced refresh. One retry either way.
    if (response.status === MCP.unauthorized) {
      token = await this.authorize(message, token !== undefined)
      if (token === undefined) return this.refuseCall(message)
      response = await this.post(message, token)
    }
    if (response.status === MCP.sessionGone && this.sessionId) {
      // The client must initialize again; a stale id would make every later request fail the same way.
      this.sessionId = undefined
      throw new UpstreamError(MESSAGES.sessionGone)
    }
    if (response.status === MCP.accepted) {
      if (hasId(message)) throw new UpstreamError(MESSAGES.noResponse)
      return
    }
    if (!response.ok) throw new UpstreamError(MESSAGES.upstreamHttp + response.status)
    const session = response.headers.get(MCP.header.session)
    if (session) this.sessionId = session
    const type = response.headers.get(MCP.header.contentType) ?? ''
    const body = await response.text()
    const raw = type.includes(MCP.eventStream) ? parseEventStream(body) : body.trim() ? [body] : []
    // The request's own method decides the filtering, never an id the upstream echoes back: a
    // mismatched or duplicate id must not let an unfiltered tools/list through.
    for (const text of raw) this.deliver(text, message.method)
  }

  post(message, token) {
    const headers = { [MCP.header.contentType]: MCP.json, [MCP.header.accept]: MCP.accept }
    if (token !== undefined) headers[MCP.header.authorization] = MCP.bearer + token
    if (this.protocolVersion) headers[MCP.header.protocol] = this.protocolVersion
    if (this.sessionId) headers[MCP.header.session] = this.sessionId
    return fetch(this.upstream, { method: MCP.post, headers, body: JSON.stringify(message), signal: AbortSignal.timeout(MCP.upstreamTimeoutMs) })
      .catch((error) => { throw new UpstreamError(MESSAGES.upstreamFailed + (error.cause?.code ?? error.name)) })
  }

  /**
   * Pass one upstream message to the client, filtered by the method of the request it answers;
   * server-to-client requests are dropped.
   */
  deliver(text, method) {
    let message
    try { message = JSON.parse(text) } catch { return this.log(MESSAGES.upstreamFailed + MESSAGES.parseError) }
    if (!isObject(message)) return
    if (typeof message.method === 'string') {
      if (!hasId(message)) this.send(message)
      return
    }
    if (isObject(message.result)) {
      if (method === MCP.initialize) {
        if (typeof message.result.protocolVersion === 'string') this.protocolVersion = message.result.protocolVersion
        // Advertise tools only: the proxy forwards no resources, prompts, logging or completions.
        message.result.capabilities = { tools: message.result.capabilities?.tools ?? {} }
      } else if (method === MCP.toolsList) {
        const allowed = this.tokens.allowedTools()
        message.result.tools = Array.isArray(message.result.tools) ? message.result.tools.filter((tool) => allowed.has(tool?.name)) : []
      }
    }
    this.send(message)
  }
}
