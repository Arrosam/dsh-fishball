/**
 * Contract constants for scheduled Watch checks (approved docs/design/watch-redesign/README.md,
 * adjusted by HOST-SPIKE.md). Slice A owns using these in the live board/migration; this module
 * stays data-only so every slice and the UI tests share one vocabulary.
 */
import { TOOL } from '../constants/host.js'
import { STORE } from '../constants/persistence.js'

/** Board domain version and read-model markers (slice A owns the actual migration/version bump). */
export const WATCH_DOMAIN = Object.freeze({
  name: STORE.domain,
  schemaVersion: 2,
  previousVersion: 1,
  compatibleVersions: Object.freeze([1]),
  legacyModel: 'legacy',
  scheduledModel: 'scheduled',
})

export const WATCH_SCHEMA_VERSION = WATCH_DOMAIN.schemaVersion
export const WATCH_LEGACY_MARKER = Object.freeze({ model: WATCH_DOMAIN.legacyModel })
export const WATCH_PRESET = 'fishball-watch'

/** Existing taskboard names plus the Watch coordinator tools; watch_finish belongs to the watch preset. */
export const WATCH_TOOL = Object.freeze({
  add: TOOL.add,
  update: TOOL.update,
  watchOwn: TOOL.watchOwn,
  writeWatchHook: TOOL.writeWatchHook,
  pause: 'taskboard_watch_pause',
  resume: 'taskboard_watch_resume',
  convert: 'taskboard_watch_convert',
  finish: 'watch_finish',
})

/** Host-scope port provided by the taskboard row; B owns the provider, A owns the coordinator. */
export const WATCH_HOST_PORT = Object.freeze({
  service: 'fishballWatch',
  methods: Object.freeze({ finish: 'finish', inspect: 'inspect', reconcile: 'reconcile' }),
})

/** Handoff surface between taskboard slices: A exposes `service.watch` + owner methods for C's routes. */
export const WATCH_SERVICE_SURFACE = Object.freeze({
  coordinator: 'watch',
  methods: WATCH_HOST_PORT.methods,
  owner: Object.freeze({ pause: 'watchPause', resume: 'watchResume', convert: 'watchConvert' }),
})

export const WATCH_PLUGIN = Object.freeze({
  toolRoot: 'fishball-watch-tool-root',
  finish: 'fishball-watch-finish',
  subpaths: Object.freeze({ toolRoot: './watch-tool-root', finish: './watch-finish' }),
})

export const WATCH_ROUTE = Object.freeze({
  pause: '/api/fishball-taskboard/watch/pause',
  resume: '/api/fishball-taskboard/watch/resume',
})

export const WATCH_CADENCES = Object.freeze([15, 30, 60, 120, 180, 240, 360, 720])

export const WATCH_LIMITS = Object.freeze({
  instructionChars: 4000,
  promptBytes: 16384,
  excerptChars: 1000,
  recentRuns: 20,
  notifiedFingerprints: 100,
  pendingNotifications: 100,
})

export const WATCH_LIFECYCLE = Object.freeze({
  states: Object.freeze({ starting: 'starting', active: 'active', paused: 'paused', stopped: 'stopped', error: 'error' }),
  reasons: Object.freeze({
    created: 'created', owner: 'owner', replyReceived: 'reply_received', taskClosed: 'task_closed',
    dateReached: 'date_reached', dropped: 'dropped', scheduleLost: 'schedule_lost',
    scheduleCreateFailed: 'schedule_create_failed', sourceUnavailable: 'source_unavailable',
  }),
})

export const WATCH_RUN_STATE = Object.freeze({ succeeded: 'succeeded', error: 'error' })
export const WATCH_OUTCOME = Object.freeze({ found: 'found', none: 'none', duplicate: 'duplicate', error: 'error' })

/** Source references are `kind:ref` (for example `gmail:personal`). */
export const WATCH_SOURCE_KINDS = Object.freeze({ gmail: 'gmail', slack: 'slack', calendar: 'calendar' })
export const WATCH_SOURCE_HEALTH = Object.freeze({
  available: 'available', unavailable: 'unavailable', unclassified: 'unclassified', missing: 'missing',
})
export const WATCH_SOURCE_REF_PATTERN = '^[a-z][a-z0-9-]*:[A-Za-z0-9][A-Za-z0-9._-]*$'

/**
 * Spike snapshot of the Fishball child profile (read-only inspection, 2026-12-19): only the
 * `gmail-imap` MCP server is configured. Slack and calendar are absent, so those sources are
 * unavailable until their MCP servers and vetted manifests exist; B owns the live manifests.
 */
export const WATCH_PROFILE_SOURCES = Object.freeze({
  connectedMcpServerKeys: Object.freeze(['gmail-imap']),
  absentSourceKinds: Object.freeze([WATCH_SOURCE_KINDS.slack, WATCH_SOURCE_KINDS.calendar]),
})

/** Selected sources are prompt-level; the preset root is the fixed union of vetted read-only tools. */
export const WATCH_SOURCE_POLICY = Object.freeze({
  root: 'union-of-vetted-read-only-mcp-tools-plus-watch-finish',
  selection: 'prompt-selects-watch-sources',
  validation: 'watch-finish-and-coordinator-validate-source-and-coverage-within-selected',
  missingOrUnclassified: 'fail-closed',
})

/** Fixed coordinator decisions from the spike corrections (slice A/B must honor them). */
export const WATCH_COORDINATOR_RULES = Object.freeze({
  presetPrecheck: 'agentPresets.resolve',
  scheduleActor: 'omit-actorSessionId',
  promptMarker: 'watch_id-first-line',
  sourcePolicy: WATCH_SOURCE_POLICY,
  scheduleMessageFormat: 'dsh-schedule-reminder-text-lines-v1',
  runtimeContext: 'standard-snapshot-accepted',
})
