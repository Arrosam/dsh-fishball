/**
 * Values of the Quick access URL Test (single sidebar URL): an anonymous probe of the address the main
 * DSH's Fishball entry frames (core's `quickAccessUrl`, which the instance also reads for its trusted host).
 */
export const EXPOSURE = Object.freeze({
  /** The Quick access rule the Test applies (routes.js): http(s), no user or password (URL protocols). */
  url: Object.freeze({ schemes: Object.freeze(['https:', 'http:']) }),
  refusal: Object.freeze({ invalidUrl: 'invalid-url' }),
  /** The Test's answers (probe.js). */
  result: Object.freeze({ reachable: 'reachable', unreachable: 'unreachable', notFishball: 'not-fishball', blocksFraming: 'blocks-framing' }),
  /** Core's owner-only route (routes.js); the browser half restates the path. */
  route: Object.freeze({ test: '/api/fishball/exposure/test', field: 'url' }),
  /** The Test's status for a refused URL (the other statuses are http/routes.js `HTTP`'s). */
  http: Object.freeze({ badRequest: 400 }),
  probe: Object.freeze({
    /** Each probe request's bound; the Test is a button press, so it answers within this. */
    timeoutMs: 5000,
    page: 'GET',
    marker: 'HEAD',
    /** Redirects are not followed (probe.js header): the probe sees what an anonymous first request sees. */
    redirect: 'manual',
    /** No cookie or credential of any kind travels with a probe. */
    credentials: 'omit',
    found: 200,
    /**
     * Gateway answers that mean the origin behind a proxy or tunnel is down: 502, 503, 504, and 530
     * (Cloudflare's "origin unreachable"). The implementer's choice: a tunnel that answers for a
     * stopped Fishball (for example a busy fixed port, Decision 1) reads as not reachable.
     */
    gatewayDown: Object.freeze([502, 503, 504, 530]),
    /** DSH's client-module registry and its graph row of core's own package (the marker, probe.js). */
    clientModules: 'clientModules',
  }),
  /** Framing headers (probe.js): CSP `frame-ancestors` wins over X-Frame-Options, as in browsers. */
  framing: Object.freeze({
    frameOptions: 'x-frame-options',
    blockingOptions: Object.freeze(['deny', 'sameorigin']),
    csp: 'content-security-policy',
    directive: 'frame-ancestors',
    /** Sources that allow no other origin. */
    ownOnly: Object.freeze(["'none'", "'self'"]),
    policySeparator: ',',
    directiveSeparator: ';',
  }),
})
