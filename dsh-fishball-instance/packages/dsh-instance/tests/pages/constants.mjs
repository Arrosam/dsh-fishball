/**
 * Vocabulary of the pages area. Product values come from the requirements: the instance README
 * ("Settings page", "Plugins for Fishball", the states under "Ready"), DSH's plugin-manager README
 * (slot names and keys), DESIGN §28 as quoted by the README (the Restart confirmation). Fixture
 * names are test data. Data hooks (`data-fishball-*`, `data-dsh-instance-*`) are the page's own
 * published handles; `data-fbtest-*` / `data-primitive` are the helpers' stand-in handles.
 */
export const PAGE_UI = Object.freeze({
  id: 'dsh-instance',
  settingsSectionId: 'fishball',
  entry: 'client.js',
  chunks: Object.freeze(['client.status.js', 'client.models.js', 'client.fishball.js', 'client.onboarding.js', 'client.fishball-settings.js']),
  base: 'http://127.0.0.1:47000/',
  langs: Object.freeze(['en', 'zh']),
})

/** The instance's routes (README "Settings page", "Plugins for Fishball", "Model sync"). */
export const ROUTE = Object.freeze({
  status: '/api/dsh-instance/status',
  retry: '/api/dsh-instance/retry',
  restart: '/api/dsh-instance/restart',
  reconnect: '/api/dsh-instance/reconnect',
  open: '/api/dsh-instance/open',
  check: '/api/dsh-instance/models/check',
  add: '/api/dsh-instance/models/add',
  plugins: '/api/dsh-instance/plugins',
  use: '/api/dsh-instance/plugins/use',
  toggle: '/api/dsh-instance/plugins/toggle',
  uninstall: '/api/dsh-instance/plugins/uninstall',
})

/** The child's states (README "Ready"), plus what the status route answers for a state it cannot read. */
export const STATE = Object.freeze({ disabled: 'disabled', waiting: 'waiting', starting: 'starting', ready: 'ready', stopping: 'stopping', stopped: 'stopped', failed: 'failed', unavailable: 'unavailable' })

/**
 * Restart (README "Settings page"): shown while the instance is on and the child is ready, failed
 * or stopped; disabled while it starts or stops and while a Fishball plugin change runs (busy).
 */
export const RESTART = Object.freeze({
  shown: Object.freeze([STATE.ready, STATE.failed, STATE.stopped]),
  moving: Object.freeze([STATE.starting, STATE.stopping]),
  refusals: Object.freeze(['instance-disabled', 'busy']),
  otherRefusal: 'fbtest-other-refusal',
  /** The confirmation (README; DESIGN §28). */
  en: Object.freeze({ title: 'Restart Fishball?', body: 'Running work in Fishball stops and the Fishball window reloads.', restart: 'Restart', restarting: 'Restarting…', cancel: 'Cancel' }),
  body: '{}',
  attr: 'data-fishball-instance-restart',
  confirmAttr: 'data-fishball-instance-restart-confirm',
})

/** Slots (DSH plugin-manager README "Configuration pages", "Detail page extension points", "Page tabs", Add menu; the shell overlay). */
export const SLOT = Object.freeze({
  bundleConfig: 'plugins.bundle.config',
  rowConfig: 'plugins.row.config',
  settingsSection: 'settings.section',
  fishballEditor: 'fishball.settings.editor',
  tab: 'plugins.tab',
  addActions: 'plugins.add.actions',
  detailActions: 'plugins.detail.actions',
  overlay: 'shell.overlay',
})

export { PROTECTED } from '../support/constants.mjs'

/** The per-bundle buttons (README "Plugins for Fishball"). */
export const DETAIL = Object.freeze({ uninstall: 'Uninstall from Fishball', use: 'Use in Fishball', install: 'Install to Fishball' })

/** The page's own handles. */
export const HOOK = Object.freeze({
  state: 'data-fishball-instance-state', retry: 'data-fishball-instance-retry', port: 'data-fishball-instance-port', portBusy: 'data-fishball-instance-port-busy',
  open: 'data-dsh-instance-open', reconnect: 'data-dsh-instance-reconnect', target: 'data-dsh-instance-target',
  check: 'data-fishball-model-check', add: 'data-fishball-model-add', entry: 'data-fishball-model-entry',
  tab: 'data-fishball-tab', installOpen: 'data-fishball-install-open',
  card: 'data-fishball-plugin', toggleWrap: 'data-fishball-toggle-wrap', uninstall: 'data-fishball-uninstall',
})

/** The settings page's section headings in page order (README order: actions, model sync, launch). */
export const HEADINGS = Object.freeze({ en: Object.freeze(['Fishball', 'Model for Fishball', 'Launch']), zh: Object.freeze(['Fishball', 'Fishball 的模型', '启动']) })
export const WORDS = Object.freeze({ open: Object.freeze({ en: 'Open Fishball', zh: '打开 Fishball' }), retry: Object.freeze({ en: 'Retry', zh: '重试' }), targetLabel: Object.freeze({ en: 'Remote target', zh: '远程目标' }) })

/**
 * The status card's Fishball port row (README "Fishball port and Exposed URL"; the design's copy): its
 * label and words, the busy-port notice's words, and the status's `launch` {requestedPort, port, busy, configuredPort} that drive
 * it; "Restart needed" beside Restart while running and configuredPort differs from requestedPort.
 */
export const PORT_ROW = Object.freeze({
  label: 'Fishball port',
  automatic: 'Automatic',
  listening: (p) => `Listening on ${p}`,
  busy: (p, q) => `${p} in use · on ${q}`,
  restartNeeded: 'Restart needed',
  requested: 8443,
  actual: 52011,
  other: 9000,
})

/**
 * The staged Launch form (README "Settings page"): Enabled and the Fishball port (row config
 * `childPort`, 1–65535, empty = unset), written by one Save as DSH ConfigForm ops; the full Plugins
 * page shows the field's hint under it, the compact Settings section hides it.
 */
export const PORT_FORM = Object.freeze({
  field: 'childPort',
  enabled: 'enabled',
  label: 'Fishball port',
  placeholder: 'Automatic',
  invalid: '1–65535',
  hint: "A fixed local port for Fishball's DSH, so a tunnel can point straight at it. Empty: automatic. Restart Fishball to apply; if the port is busy, Fishball starts on an automatic port and warns with the port it used. Sign-in stays required on this port.",
  min: 1,
  max: 65535,
  set: (path, value) => ({ op: 'set', path: [path], value }),
  unset: (path) => ({ op: 'unset', path: [path] }),
})

/** Stored-only Reconnect acknowledges storage without promising successful pairing. */
export const RECONNECT_COPY = Object.freeze({
  storedAnswer: Object.freeze({ ok: true, outcome: 'stored', code: 'pairing-not-confirmed' }),
  en: Object.freeze({ stored: /(?:stored|saved)/i, pairingBoundary: /(?:not|doesn['’]t|unconfirmed).*pair|pair.*(?:not|unconfirmed|pending)/i }),
  zh: Object.freeze({ stored: /(?:保存|存储)/, pairingBoundary: /(?:不|未).*配对|配对.*(?:不|未|待)/ }),
})

/** The model sync Check answer: three providers Fishball lacks. */
export const CHECK = Object.freeze({
  checkId: 'fbtest-pages-check',
  missing: Object.freeze([
    Object.freeze({ id: 'fbtest-p1', name: 'Provider One', models: Object.freeze(['m1']) }),
    Object.freeze({ id: 'fbtest-p2', name: 'Provider Two', models: Object.freeze([]) }),
    Object.freeze({ id: 'fbtest-p3', name: 'Provider Three', models: Object.freeze(['m3a', 'm3b']) }),
  ]),
  notOffered: Object.freeze([]),
  present: 0,
})

/** The hosted credential reference the page must never name (README "The hosted token"). */
export const CREDENTIAL_REF = 'DSH_AGENT_TOKEN'

/** The status cadence (README: status has no event; read once a second while mounted and visible). */
export const POLL = Object.freeze({ everyMs: 1000, windowMs: 2500, minReads: 2 })

/** Harness handles of the helpers' stand-ins. */
export const STAND = Object.freeze({ primitive: 'data-primitive', variant: 'data-fbtest-variant' })
