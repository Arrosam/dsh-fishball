/**
 * Vocabulary of the exposure area: the hosted Fishball's own port and Exposed URL (README "Fishball
 * port and Exposed URL"; docs/design/settings-redesign/IMPLEMENTATION.md "Instance" and its Fishball
 * side, which names core's settings). Product values come from those requirements; fixture values are
 * recognisable test data.
 */
import { NO_PORT } from '../support/constants.mjs'

export { NO_PORT }

/** Core's published setting the child-side row reads (row fishball-core, exposure.url; a leftover exposure.port is not read). */
export const CORE = Object.freeze({ ns: 'fishball-core', describeOptions: Object.freeze({ redactSecrets: true }) })
/** DSH's events after which a settings document may read differently (describe's update, a volatile change). */
export const SETTINGS_EVENTS = Object.freeze({ document: 'settings/document-updated', volatile: 'loader/volatile-update' })

/** The authenticated lifecycle wire channel: the child asks, the host answers. */
export const CHANNEL = Object.freeze({
  name: 'child-exposure',
  op: Object.freeze({ report: 'report', restart: 'restart' }),
  ok: Object.freeze({ ok: true }),
})

/** The child's own routes (owner-only, on DSH's Connection fetch registry) and their answers. */
export const CHILD_ROUTE = Object.freeze({
  launch: '/api/dsh-instance-child/launch',
  restart: '/api/dsh-instance-child/restart',
  get: 'GET',
  post: 'POST',
  version: 1,
  refusal: Object.freeze({ busy: 'busy', recovery: 'recovery-required', notReady: 'not-ready', failed: 'operation-failed' }),
})

/** <home>/fishball/runtime/exposure.json, private, {format: 1, exposedUrl} (a stray `port` in an older file is ignored). */
export const KEPT = Object.freeze({ dirs: Object.freeze(['fishball', 'runtime']), file: 'exposure.json', format: 1, mode: 0o600, dirMode: 0o700 })

/** The child-side row and its config field with the launch's requested port. */
export const CHILD_ROW = Object.freeze({ file: 'child-row.js', name: 'dsh-instance-child', requestedPort: 'requestedPort', trustedHost: 'trustedHost', targetUrl: 'targetUrl', entryKey: 'hostedEntryKey' })

/** What a launch passes: the child binds this host only, an automatic port is 0, a trusted host its own flag. */
export const LAUNCH_ARGS = Object.freeze({
  host: '--host', loopback: '127.0.0.1', port: '--port', automatic: 0, trustedHost: '--trusted-host', patch: '--patch',
  /** Debugger flags the host may run with; none may reach the child (README "Hosted child permissions"). */
  debuggerPlants: Object.freeze(['--inspect=0', '--inspect-brk']),
  debugger: /^--(?:inspect|debug)/,
  /** DSH's own TLS flags (dsh-web-app startup); Node's runtime TLS options the host runs with are not the child's TLS. */
  tls: /^--(?:tls-cert|tls-key|with-tls)(?:=|$)/,
})
/** The overlay rows a launch writes (README "How it starts"): the child's web server and its own row; the connection row is never patched. */
export const OVERLAY_ROW = Object.freeze({ webserver: 'webserver', child: 'dsh-instance-child', connection: 'connection' })

/** The SDK's YAML parser, for the launch overlay a start writes (a --patch file). */
export const YAML = Object.freeze({ package: 'yaml', entry: 'dist/index.js' })

/** The Fishball port's bounds (BVA; the instance's row config childPort) and test ports. */
export const PORT = Object.freeze({ min: 1024, max: 65535, belowMin: 1023, aboveMax: 65536, fraction: 8080.5, asText: '8080', zero: 0, negative: -1, fixed: 47123, other: 52011 })

/**
 * Exposed URLs under core's rule (README): https, or http only on localhost / 127.0.0.1 / [::1]; no
 * user or password; no `?` or `#`. Accepted ones are written as kept (normalized); a refused one
 * counts as unset. A loopback host adds no trusted host.
 */
export const URLS = Object.freeze({
  plain: 'https://fb.example.com/',
  withPort: 'https://fb.example.com:8443/fishball/',
  plainAuthority: 'fb.example.com',
  withPortAuthority: 'fb.example.com:8443',
  loopback: Object.freeze(['http://localhost:8080/', 'http://127.0.0.1:9000/', 'http://[::1]:9000/']),
  refused: Object.freeze({
    scheme: 'ftp://fb.example.com/',
    'plain http off loopback': 'http://fb.example.com:8080/',
    relative: 'fb.example.com/fishball',
    user: 'https://owner@fb.example.com/',
    password: 'https://owner:pw@fb.example.com/',
    query: 'https://fb.example.com/?view=chat',
    fragment: 'https://fb.example.com/#chat',
    'not text': 42,
  }),
})

/** The worlds' fixture: the child's own web origin port, a ticket-free child ctx, and the host's ids. */
export const FIXTURE = Object.freeze({
  childPort: 47001,
  childOrigin: 'http://127.0.0.1:47001',
  hostOrigin: 'http://127.0.0.1:47000',
  webOrigin: 'http://127.0.0.1:47000',
  hostId: 'fbtest-exposure-runtime',
  generation: 'fbtest-exposure-generation',
  launchToken: 'FBTEST-EXPOSURE-LAUNCH',
  invalidJson: '{',
  tempPrefix: 'dshi-test-exposure-',
  /** The instance page's status route (README "Settings page"). */
  statusRoute: '/api/dsh-instance/status',
  /** The instance's state while switched off (README "Ready"). */
  disabled: 'disabled',
  /** The fake connector's hosted entries (support/fakes.mjs fakeTokens). */
  tokens: Object.freeze({ entryPrefix: 'fbtest-exposure-entry-', label: 'Fishball (hosted)', planted: 'dsht_FBTEST-EXPOSURE-PLANTED-' }),
})
