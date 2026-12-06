/**
 * Vocabulary of the exposure area (README.md here): the hosted Fishball's Exposed URL (the Fishball port
 * is not a Fishball setting any more, owner 2026-12-06)
 * (settings redesign, docs/design/settings-redesign/IMPLEMENTATION.md "Fishball side"; the approved design
 * README §6). Restated from the requirements, never read from src/exposure/: the settings, the URL rule, the
 * delivery states, the routes and their answers, the Test's results and the headers it judges.
 */
import { MCP } from '../../contracts/constants.js'

/** Core's settings (row fishball-core) and their paths in its namespace. */
export const SETTING = Object.freeze({
  namespace: 'fishball-core',
  url: Object.freeze(['exposure', 'url']),
  /** No longer a setting (owner, 2026-12-06): a stored value left from before, which core ignores. */
  legacyPort: Object.freeze(['exposure', 'port']),
  quickAccess: Object.freeze(['quickAccessUrl']),
})

/** The connector tools the delivery uses: set_page_url to the parent only; set_access_url to every target. */
export const TOOL = Object.freeze({ pageUrl: MCP.tools.setPageUrl, accessUrl: MCP.tools.setAccessUrl })

/** GET api/fishball/exposure and POST api/fishball/exposure/test (owner-only routes). */
export const ROUTE = Object.freeze({
  read: '/api/fishball/exposure',
  test: '/api/fishball/exposure/test',
  version: 1,
  ok: 200,
  badRequest: 400,
  invalidUrl: 'invalid-url',
  post: 'POST',
})
export const DELIVERY = Object.freeze({ none: 'none', sent: 'sent', waiting: 'waiting', refused: 'refused' })
export const RESULT = Object.freeze({ reachable: 'reachable', unreachable: 'unreachable', notFishball: 'not-fishball', blocksFraming: 'blocks-framing' })
/** The connector's refusal codes for set_page_url (IMPLEMENTATION.md "Connector"). */
export const REFUSAL = Object.freeze({ forbidden: 'forbidden', invalidArguments: 'invalid-arguments' })

/** HTTP words the fake site answers with and the Test must judge. */
export const HTTP = Object.freeze({
  csp: 'content-security-policy',
  frameOptions: 'x-frame-options',
  location: 'location',
  cookie: 'cookie',
  authorization: 'authorization',
  head: 'HEAD',
  get: 'GET',
  ok: 200,
  found: 302,
  notFound: 404,
  /** Gateway answers that mean the origin is down (requirement C) and their neighbours that do not. */
  gatewayDown: Object.freeze([502, 503, 504, 530]),
  otherErrors: Object.freeze([500, 501, 505]),
})

/** Test data. */
export const FIXTURE = Object.freeze({
  parentName: 'Parent-DSH',
  remoteName: 'Remote-DSH',
  url: 'https://fb.example',
  urlNormalised: 'https://fb.example/',
  otherUrl: 'https://tunnel.example/fishball/',
  rejectedUrl: 'ftp://fb.example/',
  quickAccess: 'https://links.example/',
  /** A redirect target on the fake site that a probe must never request. */
  elsewhere: '/fbtest-elsewhere',
  site: '127.0.0.1',
})

/**
 * The one-time cleanup of a stored exposure.port (the lead's requirement, 2026-12-06): core's main row removes it
 * once from its own profile entry (options.id fishball-core) through DSH's configEditor service, after the row's
 * fiber is active; a failure is only logged. The editor stand-ins of the cleanup rows (./cleanup-ext.mjs), chosen
 * per boot by env.
 */
export const CLEANUP = Object.freeze({
  env: 'FBTEST_EXPOSURE_EDITOR',
  editor: Object.freeze({ ok: 'ok', rejects: 'rejects', missing: 'missing', noEntry: 'no-entry' }),
  service: 'configEditor',
  coreRow: 'fishball-core',
  /** Core's own cordis logger. */
  logger: 'fishball-core',
  /** cordis FiberState.ACTIVE (types/fiber.d.ts). */
  fiberActive: 2,
  refusal: 'fbtest: the config editor refused the edit',
  storedPort: 47650,
  logTypes: Object.freeze(['warn', 'error']),
})

/** Harness waits only (a hanging site outlasts the Test's own bound). */
export const HARNESS = Object.freeze({ boot: 180000, connectMs: 60000, pollMs: 100, quietMs: 1500, hangBoundMs: 30000 })
