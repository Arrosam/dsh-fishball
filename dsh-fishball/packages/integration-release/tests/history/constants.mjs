/**
 * History trim T9 end to end (docs/design/history-trim ARCHITECTURE.md §5.4, §8.1 step 5): the fixed
 * names, file layout and budgets of the e2e area. Data only: the world child (./world-ext.mjs) imports
 * it too, before DSH starts. Every product name restates the architecture (never read from core's
 * source): the pointer, journal, manifest and backup layout of §2.1/§2.7, the manager's cwd, the row ids
 * of §1.3/§8.2, the journal states of §2.10 (v3: nothing is ever deleted) and the session-query tool names of §8.2.
 */
export const E2E = Object.freeze({
  /** The heavy run (the manager-28mb fixture through DSH, many minutes), gated as the T1 generator gates it. */
  heavy: Object.freeze({ env: 'FBTEST_HEAVY', on: '1' }),
  /** Optional path of the markdown report (numbers only); unset: the report is printed, nothing is written. */
  reportEnv: 'FBTEST_E2E_REPORT',
  /**
   * The fixture per mode. Light: the unit profile without its open card (an unsettled card is a rotation
   * blocker, §4), one cold start each side. Heavy: the measured manager log, N = 3 cold starts each side.
   */
  modes: Object.freeze({
    light: Object.freeze({ name: 'light', profile: 'unit', overrides: Object.freeze({ openCards: 0 }), runs: 1 }),
    heavy: Object.freeze({ name: 'heavy', profile: 'manager-28mb', overrides: Object.freeze({}), runs: 3 }),
  }),
  seed: 1,
  homeLabel: 'ht-e2e',
  /** The world's packages (fishball-shared as a library, as DSH's native add links it) and core's rows. */
  pkg: Object.freeze({ core: 'fishball-core', shared: 'fishball-shared', manifest: 'package.json' }),
  row: Object.freeze({ core: 'fishball-core', preset: 'preset-fishball', trim: 'history-trim' }),
  /** Core's main-row config for every core boot: the manager is offered its tools directly (no PTC program). */
  coreConfig: Object.freeze({ ptc: false }),
  /** §1.3: '{ enabled: false }' in the preset row opts out (used only for the "before" cold starts). */
  trimOff: Object.freeze({ enabled: false }),
  patchFile: 'cordis.patch.yml',
  /** <home>/fishball/: the pointer, the manager's cwd and the history folders (§2.1, §2.7; the manager's cwd, SGL-02). */
  files: Object.freeze({
    fishball: 'fishball', pointer: 'chat.json', cwd: 'assistant', history: 'history',
    journal: 'journal.json', manifest: 'manifest.json', backup: 'backup',
    /** The harness's own notes inside the throwaway home (probe texts never leave it). */
    notes: 'fbtest-e2e', probes: 'probes.json',
  }),
  /**
   * §2.10 success order (v3, add and switch only: no 'reopened', 'rebound', 'retired', 'complete' or 'cleaned'
   * any more) and the two terminal non-success states.
   */
  states: Object.freeze(['pending', 'planned', 'archived', 'archive-verified', 'fenced', 'successor-staged',
    'published', 'done']),
  failed: Object.freeze(['rolled-back', 'paused']),
  /**
   * The trim pause: from 'fenced' until the successor is reopened. §2.10 reopens it inside published → done, so
   * 'done' is the first journal state after the reopen (an upper bound of the pause).
   */
  fence: Object.freeze({ from: 'fenced', to: 'done' }),
  done: 'done',
  /**
   * The source log file's measure at the fence (journal.frozen.bytes / sha256; owner decision after review 4: no backup
   * copy any more, history/<g>/backup is never written; older journals' backup is only read).
   */
  digest: Object.freeze({ algorithm: 'sha256', encoding: 'hex' }),
  generationDir: /^\d+$/,
  /** §8.2 tools, the scripted call ids and the manager's reply in a measured turn. */
  tool: Object.freeze({ search: 'session_search', read: 'session_event_read' }),
  callId: Object.freeze({ search: 'call_e2e_search', read: 'call_e2e_read', otherSearch: 'call_e2e_other_search', otherRead: 'call_e2e_other_read' }),
  replyText: 'ok',
  /**
   * §2.9 owner decision (HT-MAILGUARD): core's mail guard denies the session-query tools, with this text, exactly
   * while the manager's log holds a mail notice (a user/message from the mail amenity's plugin notice source).
   */
  mailGuard: Object.freeze({
    denial: 'Sensitive tools are disabled in this manager conversation because it contains untrusted mail notices.',
    source: Object.freeze({ kind: 'fishball-notice', pluginId: 'fishball-mail-triage' }),
  }),
  /** DSH names the child reads. */
  dsh: Object.freeze({
    instance: 'fishballInstance', compaction: 'compaction', read: 'read', toolResult: 'tool/result', toolCall: 'tool/call', text: 'text',
    cwdFilter: 'cwd', idFilter: 'id', user: 'user/message', assistant: 'assistant/message',
    /** Zstandard frame magic (RFC 8878): one per stored frame (the T1 helper counts frames the same way). */
    zstdMagic: Object.freeze([0x28, 0xb5, 0x2f, 0xfd]),
    /** DSH's header row of a decoded log ({type: 'session', ...header}), then one line per event. */
    headerRow: 'session',
  }),
  /** Harness budgets (waiting only, never an oracle). */
  budget: Object.freeze({
    installMs: 40 * 60_000, coldMs: 15 * 60_000, trimMs: 45 * 60_000,
    /** No journal at all this long after the manager's activation: the rotation never started (reported, not waited on). */
    startMs: 3 * 60_000, searchMs: 15 * 60_000, factsMs: 15 * 60_000,
    pollMs: 20, errorChars: 400, testMs: 3 * 60 * 60_000,
  }),
  units: Object.freeze({ mb: 1e6 }),
})

/** Case ids, one per technique table. */
export const CASE = Object.freeze({
  state: 'HT-E2E-ST-01', stored: 'HT-E2E-EP-01', kept: 'HT-E2E-EP-02', coldReads: 'HT-E2E-EP-03',
  search: 'HT-E2E-DT-01', cold: 'HT-E2E-UC-01', faster: 'HT-E2E-UC-02', disk: 'HT-E2E-EP-04',
})
