/**
 * Values of the Exposed URL feature (settings redesign, IMPLEMENTATION.md "Fishball side"): the hosted
 * Fishball's public page address, delivered to the parent DSH (`set_page_url`). Core owns the setting; the
 * instance reads it by these names. The port Fishball listens on is the instance's setting, not core's.
 */
import { OFFER } from '../targets/constants.js'

export const EXPOSURE = Object.freeze({
  /** Core's setting `exposure.url` ('' or absent = the local default). */
  setting: Object.freeze({ group: 'exposure', url: 'url' }),
  /** The removed `exposure.port` (cleanup.js) and DSH's config editor service that drops it. */
  stale: Object.freeze({ port: 'port', editor: 'configEditor', unavailable: 'config-editor-unavailable' }),
  /**
   * The URL rule (url.js): https, or http only on a loopback host; no user or password, no query or
   * fragment (`forbidden`, checked on the parsed href, where a literal `?` or `#` can only start
   * one); normalised with a trailing `/`. Hosts are spelled as WHATWG `URL.hostname` gives them.
   */
  url: Object.freeze({
    secure: 'https:',
    plain: 'http:',
    loopbackHosts: Object.freeze(['localhost', '127.0.0.1', '[::1]']),
    forbidden: Object.freeze(['?', '#']),
    trailing: '/',
  }),
  refusal: Object.freeze({ invalidUrl: 'invalid-url' }),
  /** The delivery to the parent: its offer's state (targets/offer.js), or `none` (no URL or no parent). */
  delivery: Object.freeze({ ...OFFER.state, none: 'none' }),
  /** The Test's answers (probe.js). */
  result: Object.freeze({ reachable: 'reachable', unreachable: 'unreachable', notFishball: 'not-fishball', blocksFraming: 'blocks-framing' }),
  /** Core's owner-only routes (routes.js); the browser half restates the paths. */
  route: Object.freeze({ read: '/api/fishball/exposure', test: '/api/fishball/exposure/test', field: 'url' }),
  snapshotVersion: 1,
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
