/**
 * Fixed vocabulary of oauth-mcp-proxy: the provider profiles, the Keychain item, the MCP/JSON-RPC
 * wire values and the CLI. Behaviour code reads only these names.
 */

const GMAIL_SCOPE = Object.freeze({
  readonly: 'https://www.googleapis.com/auth/gmail.readonly',
  drafts: 'https://www.googleapis.com/auth/gmail.drafts.create',
  organize: 'https://www.googleapis.com/auth/gmail.messages.modify',
})

export const JSONRPC = Object.freeze({
  version: '2.0',
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  /** JSON types a request id may have (MCP forbids null). */
  idTypes: Object.freeze(['string', 'number']),
})

export const MCP = Object.freeze({
  initialize: 'initialize',
  initialized: 'notifications/initialized',
  ping: 'ping',
  toolsList: 'tools/list',
  toolsCall: 'tools/call',
  notificationPrefix: 'notifications/',
  // HTTP header names are case-insensitive; one spelling serves for reading and writing.
  header: Object.freeze({ session: 'Mcp-Session-Id', protocol: 'MCP-Protocol-Version', contentType: 'Content-Type', accept: 'Accept', authorization: 'Authorization' }),
  bearer: 'Bearer ',
  post: 'POST',
  accept: 'application/json, text/event-stream',
  json: 'application/json',
  eventStream: 'text/event-stream',
  /** SSE: events end at a blank line; a line ends in CRLF, LF or CR; the data field's name. */
  sse: Object.freeze({ line: /\r\n|\r|\n/, field: 'data', separator: ':' }),
  accepted: 202,
  unauthorized: 401,
  /** An expired or unknown Mcp-Session-Id. */
  sessionGone: 404,
  // Above DSH's default per-tool-call timeout (60 s), so DSH, not the proxy, decides a slow call.
  upstreamTimeoutMs: 120 * 1000,
})
/** The only request methods forwarded; everything else is answered locally with methodNotFound. */
export const FORWARDED = Object.freeze([MCP.initialize, MCP.ping, MCP.toolsList, MCP.toolsCall])

/**
 * Remote servers this proxy knows. A profile is data only: the endpoints, the only scopes a sign-in may
 * hold and, per scope, the tools it unlocks. A tool that is in no list is never forwarded, so a tool the
 * provider adds later stays blocked until it is reviewed and listed here (fail closed).
 */
export const PROFILES = Object.freeze({
  gmailSelf: Object.freeze({
    id: 'gmail-self',
    // Google's Gmail MCP "self" endpoint: it has no send_message, reply or forward tool at all.
    upstream: 'https://gmailmcp.googleapis.com/mcp/v1self',
    authEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    revokeEndpoint: 'https://oauth2.googleapis.com/revoke',
    // offline + consent: Google returns a refresh token on every sign-in, also for a repeated one.
    authParams: Object.freeze({ access_type: 'offline', prompt: 'consent' }),
    // Sent without a token first (a 401 falls back to the token): Google answers these unauthenticated
    // (checked 2026-12-01), so a client's startup handshake needs no Keychain read and so no Keychain
    // prompt. The secret is read when the first tool call needs it.
    anonymousMethods: Object.freeze([MCP.initialize, MCP.initialized, MCP.ping, MCP.toolsList]),
    scopes: GMAIL_SCOPE,
    /** Always requested at login. */
    requiredScope: 'readonly',
    /** Requested only with the login flag of the same name (--drafts, --organize). */
    optionalScopes: Object.freeze(['drafts', 'organize']),
    // gmail.send, gmail.compose, gmail.drafts, gmail.modify and mail.google.com are deliberately absent:
    // each of them lets a token send mail. Tool-to-scope mapping: the per-tool protected-resource
    // metadata Google serves under /.well-known/oauth-protected-resource/<tool> (checked 2026-12-01).
    tools: Object.freeze({
      [GMAIL_SCOPE.readonly]: Object.freeze(['search_threads', 'get_thread', 'get_message', 'list_labels', 'list_drafts', 'get_draft', 'list_filters']),
      [GMAIL_SCOPE.drafts]: Object.freeze(['create_draft']),
      [GMAIL_SCOPE.organize]: Object.freeze(['label_thread', 'unlabel_thread', 'label_message', 'unlabel_message', 'update_message_labels']),
    }),
  }),
})

export const KEYCHAIN = Object.freeze({
  command: '/usr/bin/security',
  // The real user's login keychain, from os.userInfo(): a DSH child runs with a private HOME, where
  // `security` has no default keychain.
  loginKeychain: Object.freeze(['Library', 'Keychains', 'login.keychain-db']),
  service: 'oauth-mcp-proxy',
  defaultAccount: PROFILES.gmailSelf.id,
  // `security` exits with errSecItemNotFound (-25300) truncated to a byte.
  notFoundExit: 44,
  // Reported when `security` ended on a signal (no exit code).
  signalledExit: -1,
  // Values are written into a `security -i` command line inside double quotes.
  unsafeValue: /["\\\r\n]/,
  itemVersion: 1,
  /** The comment attribute (`-j`) in `find-generic-password` output (without `-w`). */
  commentAttribute: /^\s*"icmt"<blob>="([^"]*)"\s*$/m,
  /** `add-generic-password` option: an empty trusted-application list (see keychain.js). */
  trustNone: '-T ""',
  /** `security` subcommands; `-i` reads commands from stdin. */
  find: 'find-generic-password',
  add: 'add-generic-password',
  delete: 'delete-generic-password',
  interactive: '-i',
  printSecret: '-w',
})

export const OAUTH = Object.freeze({
  callbackPath: '/callback',
  loopbackHost: '127.0.0.1',
  randomBytes: 32,
  challengeMethod: 'S256',
  digest: 'sha256',
  form: 'application/x-www-form-urlencoded',
  loginTimeoutMs: 5 * 60 * 1000,
  // A cached access token is renewed this long before Google says it expires.
  expirySkewMs: 60 * 1000,
  tokenTimeoutMs: 30 * 1000,
  msPerSecond: 1000,
  loopbackScheme: 'http://',
  grant: Object.freeze({ code: 'authorization_code', refresh: 'refresh_token' }),
  responseType: 'code',
  scopeSeparator: ' ',
  browser: '/usr/bin/open',
})

export const URLS = Object.freeze({
  secure: 'https:',
  plain: 'http:',
  // Plain http only for local test servers.
  loopbackHosts: Object.freeze(['127.0.0.1', '[::1]', 'localhost']),
})

/** The login listener's answers to the browser. */
export const HTTP = Object.freeze({
  ok: 200,
  badRequest: 400,
  notFound: 404,
  pageHeaders: Object.freeze({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }),
})

export const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2 })