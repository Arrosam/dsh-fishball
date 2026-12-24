/**
 * Values the cases check. Guard policy: core's contract README "Guards" (the guard rows are read from
 * core's patch by guards.mjs, since bafdd900 removed them from contracts/guards.d.ts); launch overlay: the instance README ("How it
 * starts": DSH's own hmr row untouched, the two instance rows, the isolation; "No guard row and no token") and design
 * §6.2 (R-HOST-04); placement: README "Placement" (core alone, last; fishball-ui retired as a
 * standalone bundle, the amenity members supplied by core, which bundles them since 2026-12-05).
 */
export const OVERLAY = Object.freeze({
  hmr: 'hmr',
  /** The two instance rows a launch overlay inserts (README "How it starts"), both required. */
  runtimeRows: Object.freeze(['fishball-native-child', 'dsh-instance-child']),
  /** DSH's own isolation rows (README: isolation of the child's instructions and skills). */
  isolation: Object.freeze({ instructions: 'agent-instructions', instructionsField: 'projectRootMarkers', skills: 'skill-filesystem', skillsField: 'includeDefaultRoots' }),
  presetRow: /^preset-/,
})

/** DSH's own policy rows the guards set. */
export const DSH_ROW = Object.freeze({ sandbox: 'sandbox-policy', approval: 'approval', permission: 'permission', agentPresetRegistry: 'agent-preset-registry' })
/**
 * The policy core's patch sets (core contracts/README.md "Guards": sandbox read-only, approval ask,
 * permission presets [read-only] with default read-only; "Offered preset": fishball, the default).
 * It was guards.d.ts's IntendedPolicy until bafdd900 removed it with the override report.
 */
export const POLICY = Object.freeze({
  sandbox: 'read-only',
  approval: 'ask',
  permissionPresets: Object.freeze(['read-only']),
  defaultPermissionPreset: 'read-only',
  defaultAgentPreset: 'fishball',
})
/** The DSH-shipped agent presets core's patch switches off, not deleted (core contracts/README.md "Guards"; chat since DSH 0.3). */
export const SHIPPED_PRESETS = Object.freeze(['preset-standard', 'preset-chat', 'preset-ptc', 'preset-cordis', 'preset-minimal'])
/** A stored owner preference wider than read-only (SET-EP-12 input; DSH's own mode name). */
export const WIDER = 'workspace-write'

/** HOST-EP-03 row 7: core's patch rows (core's manifest and patch; F-WIRE re-baseline: no slim rows). */
export const CORE_ROWS = Object.freeze({
  guardsRow: 'fishball-core-guards',
  slim: Object.freeze(['session-tools', 'approvals', 'app', 'inbox'].map((n) => 'fishball-native-' + n)),
  main: Object.freeze({ id: 'fishball-core', name: 'fishball-core/main' }),
  /**
   * The Fishball UI component's rows, part of core since the unified bundle (dsh-fishball 117cb2a2
   * "Combine fishball-core + fishball-ui components"; this repo 8fdd0ef "place unified fishball-core
   * bundle"): path rows into core's own ui/ sub-packages, each with its own package.json.
   */
  uiPackageRows: Object.freeze(['fishball-page', 'fishball-recommend-plugins']),
})

/** Core's rows a hosted child was once told apart by (only the notice still is; DESIGN §28 of dsh-fishball), and the instance's launch file (a start's one --patch file, in launches/<instance id>). */
export const MODE = Object.freeze({
  launchFile: 'launch.patch.yml', removed: 'fishball-child-plugins', recommend: 'fishball-recommend-plugins',
  settings: 'ui-settings-general', notice: 'welcomeNoticeVersion', noticeVersion: '2026-09-28.1',
})

/**
 * The placed set (README "Placement"): fishball-core alone since the owner's decision of 2026-12-05;
 * an amenity member (heartbeat) is a dependency core bundles, not a selected bundle.
 */
export const SET = Object.freeze({ placed: Object.freeze(['fishball-core']), retired: 'fishball-ui', member: 'fishball-heartbeat' })

/** SHIP-UC-01: npm pack's own file list of fishball-core (dry run, isolated), less what placement never ships. */
export const PACK = Object.freeze({
  args: Object.freeze(['pack', '--dry-run', '--json', '--ignore-scripts']),
  /** npm always adds the README; placement copies the manifest's files only (Q-21; fab3837). */
  npmOnly: Object.freeze(['README.md']),
  excluded: 'ui/tests/',
  mustShip: 'ui/client.js',
})
