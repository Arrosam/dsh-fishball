/**
 * Vocabulary of the exposure area (README.md here), restated from the single-sidebar-url PLAN.md, never read from
 * src/: Fishball has one address setting, the Quick access URL (core's quickAccessUrl), offered with
 * set_access_url to every target; the Exposed URL (exposure.url), GET api/fishball/exposure and set_page_url are
 * gone. The Test route POST api/fishball/exposure/test stays, its results and the headers it judges.
 */
import { MCP } from '../../contracts/constants.js'

/** Core's settings (row fishball-core) and their paths in its namespace. */
export const SETTING = Object.freeze({
  namespace: 'fishball-core',
  quickAccess: Object.freeze(['quickAccessUrl']),
  /** The removed Exposed URL: a value stored by an older Fishball, which nothing reads. */
  staleExposedUrl: Object.freeze(['exposure', 'url']),
})

/** set_access_url carries the Quick access URL; set_page_url is the removed tool core must never call. */
export const TOOL = Object.freeze({ accessUrl: MCP.tools.setAccessUrl, removedPageUrl: 'set_page_url' })

/** The removed read route and the kept Test route (owner-only). */
export const ROUTE = Object.freeze({
  read: '/api/fishball/exposure',
  test: '/api/fishball/exposure/test',
  ok: 200,
  badRequest: 400,
  notFound: 404,
  invalidUrl: 'invalid-url',
  post: 'POST',
})
export const RESULT = Object.freeze({ reachable: 'reachable', unreachable: 'unreachable', notFishball: 'not-fishball', blocksFraming: 'blocks-framing' })

/** HTTP words the fake site answers with and the Test must judge. */
export const HTTP = Object.freeze({
  csp: 'content-security-policy',
  frameOptions: 'x-frame-options',
  location: 'location',
  cookie: 'cookie',
  authorization: 'authorization',
  ok: 200,
  found: 302,
  notFound: 404,
  /** Gateway answers that mean the origin is down and their neighbours that do not. */
  gatewayDown: Object.freeze([502, 503, 504, 530]),
  otherErrors: Object.freeze([500, 501, 505]),
})

/** Test data. */
export const FIXTURE = Object.freeze({
  parentName: 'Parent-DSH',
  remoteName: 'Remote-DSH',
  /** Quick access URLs: the owner's token form (query kept unchanged) and a plain one. */
  tokenUrl: 'https://fb.example/?token=fbtest-owner-token',
  otherUrl: 'https://tunnel.example/fishball/',
  staleExposedUrl: 'https://exposed.example/',
  /** The Test's URL parts the probe must drop, and the page path the site serves. */
  query: '?token=fbtest-owner-token',
  fragment: '#view=chat',
  pagePath: '/p',
  /** A public http host that never resolves (RFC 2606 .invalid). */
  unresolvable: 'http://fbtest.invalid/',
  /** A redirect target on the fake site that a probe must never request. */
  elsewhere: '/fbtest-elsewhere',
  site: '127.0.0.1',
})

/** Harness waits only (a hanging site outlasts the Test's own bound). */
export const HARNESS = Object.freeze({ boot: 180000, connectMs: 60000, pollMs: 100, quietMs: 1500, hangBoundMs: 30000 })
