/**
 * Vocabulary of the child plugin update cases. Every product value is taken from the requirements
 * (docs/proposals/child-plugin-updates, the package README "Updates", the host contract given for
 * createChildPlugins / child-plugin-routes / the Fishball tab) or from DSH's own published plugin
 * manager contract (listBundles, listVersions, updateBundle). Fixture names are test data.
 */
import path from 'node:path'

/**
 * SDK rows: updates need DSH's listVersions/updateBundle, which every supported DSH (>=0.3.0-rc.2 <0.3.1-0) has.
 * The no-update SDK row (0.2.1-rc.5) was dropped with that DSH's support (the user, 2026-12-01).
 */
export const SDKS = Object.freeze({
  updates: Object.freeze(['0.3.0-rc.2']),
  inventory: Object.freeze(['0.3.0-rc.2']),
})

/** createChildPlugins answers (host contract). */
export const CODE = Object.freeze({
  notReady: 'not-ready', busy: 'busy', unavailable: 'updates-unavailable', stale: 'stale-check',
  invalid: 'invalid-request', recovery: 'recovery-required', restartPending: 'restart-pending',
  noLockfile: 'no-lockfile', verification: 'verification-failed', forbidden: 'operation-failed',
})
export const APPLIES = Object.freeze({ restart: 'restart', nextStart: 'next-start' })
export const STATUS = Object.freeze({ update: 'update', current: 'current', unsure: 'unsure', failed: 'failed' })
export const ITEM = Object.freeze({ queued: 'queued', running: 'running', staged: 'staged', failed: 'failed', notAttempted: 'not-attempted' })
export const PHASES = Object.freeze(['checking', 'installing', 'verifying', 'restoring'])
export const RECOVERY = Object.freeze({ verified: 'verified', required: 'required' })
export const PROBLEMS = Object.freeze(['not-updatable', 'not-found', 'network', 'unknown'])
export const SOURCES = Object.freeze(['registry', 'local', 'link', 'git', 'tarball', 'shipped', 'unknown'])
/** The toggle answers the existing contract gives (child-plugins.js; tests/host TOGGLE). */
export const APPLIED = Object.freeze({ restarting: 'restarting', nextStart: 'next-start' })

/** Routes (owner-only, same-origin, JSON, no-store). */
export const ROUTES = Object.freeze({
  plugins: '/api/dsh-instance/plugins',
  updates: '/api/dsh-instance/plugins/updates',
  check: '/api/dsh-instance/plugins/check',
  update: '/api/dsh-instance/plugins/update',
  status: '/api/dsh-instance/status',
  toggle: '/api/dsh-instance/plugins/toggle',
  uninstall: '/api/dsh-instance/plugins/uninstall',
})
export const HTTP = Object.freeze({ ok: 200, badRequest: 400, forbidden: 403, noStore: 'no-store', json: /^application\/json/, crossOrigin: 'https://other.example' })

/** The tab's published handles (requirements "Client"), plus the existing ones. */
export const HOOK = Object.freeze({
  icon: 'data-fishball-icon', check: 'data-fishball-check', updateAll: 'data-fishball-update-all',
  line: 'data-fishball-updates-line', update: 'data-fishball-update', managed: 'data-fishball-managed',
  card: 'data-fishball-plugin', toggleWrap: 'data-fishball-toggle-wrap', uninstall: 'data-fishball-uninstall',
  installOpen: 'data-fishball-install-open', primitive: 'data-primitive',
})
/** DSH stock components the tab uses (stand-in names). */
export const STOCK = Object.freeze({ button: 'Button', switch: 'Switch', tag: 'Tag', artwork: 'PluginArtworkDefault' })
/** English words the requirements fix. */
export const WORDS = Object.freeze({
  updateTo: (target) => 'Update to ' + target,
  progress: ({ i, n, name, from, to }) => `Updating ${i} of ${n}: ${name} ${from} → ${to}`,
  rolledBack: (version) => 'Rolled back to ' + version,
  restartNeeded: /Restart needed/,
  nextStart: /applies at (?:the )?next (?:\w+ )?start/i,
  upToDate: /up to date/i,
  checking: /check/i,
  /** The line's words while a check runs, and for its outcomes (client.fishball.js updates.* in en). */
  checkingNow: 'Checking for updates…',
  none: /No registry plugins to update\./,
  availableOne: /1 update available/,
  failed: (name) => 'Update failed: ' + name,
  /** The busy refusal (code.busy). */
  busy: /Another Fishball plugin change is still running/,
  cjk: /[\u4e00-\u9fff]/,
})

/**
 * The Fishball tab's update-status poll: while the last answer says checking or job.running the tab
 * re-reads GET plugins/updates every pollMs (1000 ms), visible or hidden. quietMs spans several
 * intervals; polls are the boundary counts of reads until the Host reports completion (first poll,
 * after several).
 */
export const TAB_POLL = Object.freeze({ pollMs: 1000, quietMs: 3500, polls: Object.freeze([1, 3]), checkedAt: 1764450000000 })

/**
 * How the installation of `name` fails (fake-pnpm.mjs addMode): [part, scripted state]. In the last
 * row the run itself also adds `other`.
 */
export const failuresOf = (name, other) => Object.freeze([
  ['clean failure', { addMode: { [name]: 'clean' } }],
  ['failure after writing', { addMode: { [name]: 'dirty' } }],
  ['wrong version resolved', { addMode: { [name]: 'wrong' }, wrongVersion: '1.1.9' }],
  ['another dependency changed', { addMode: { [name]: 'other' }, other, otherVersion: '2.0.0' }],
])

/** The fixture registry and packages. */
export const FIX = Object.freeze({
  old: '1.0.0',
  mirror: 'https://registry.npmmirror.com/',
  npmjs: 'https://registry.npmjs.org/',
  /** DSH's default newest-20 window (versionListLimit). */
  window: 20,
  incompatible: Object.freeze({ dsh: '<0.0.1' }),
  sha: 'a'.repeat(40),
  icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#08f"/></svg>',
  iconFile: 'icon.svg',
  iconType: 'image/svg+xml',
  pollMs: 10,
  /** How long a case lets a serial check go on before saying a second lookup has not started (not a deadline). */
  serialGraceMs: 400,
  /** How long one side is left waiting for the lock the other holds, so that both really overlap (not a deadline). */
  overlapMs: 800,
  tempPrefix: 'dshi-test-cpu-',
  shipped: '@deepseek-ai/dsh-experimental-session-search',
  newSpec: 'fbtest-cpu-new@1.0.0',
  requestId: 'fbtest-cpu-request',
  mainProfile: Object.freeze(['profiles', 'default']),
})

/**
 * Fishball's own placed bundles (shown read-only as managed), the names never shown at all, and the
 * withdrawn umbrella (2026-12-05): still instance-owned (protected) until the next start removes it, so
 * never an ordinary bundle row; whether it shows as managed is not required.
 */
export const OWN = Object.freeze({
  managed: Object.freeze(['fishball-core', 'fishball-ui']),
  withdrawn: 'fishball-amenities',
  hidden: Object.freeze(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'fishball-heartbeat', 'fishball-shared', 'fishball-taskboard', 'dsh-instance']),
  vendor: (name) => 'file:./' + path.posix.join('vendor', name),
})
