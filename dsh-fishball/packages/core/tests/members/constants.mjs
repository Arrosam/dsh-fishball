/**
 * Oracle values of the members area (AM-*), from the owner decision of 2026-12-05 the lead relayed:
 * "the umbrella packages fishball-amenities and dsh-connector-amenities are deleted. Instead the host
 * packages depend on and bundle their members, and the host's own cordis.patch.yml inserts the member
 * rows with unchanged row ids: fishball-core -> fishball-heartbeat, fishball-taskboard,
 * fishball-consultant (+ existing @modelcontextprotocol/client, fishball-shared), all in
 * bundleDependencies; pins = version." (fishball-consultant was removed since: the owner, 2026-12-22, PS1-ADVISOR) and the earlier split rules it keeps (2026-11-21: every member its own package and bundle,
 * only a package with browser code carries dsh.client; members never import each other). The roster
 * is ../support/members.mjs. Only manifests, patches and shipped files are read.
 */

/** Manifest vocabulary (npm's and DSH's own field names). */
export const MANIFEST = Object.freeze({
  version: 'version',
  dependencies: 'dependencies',
  /** npm reads both spellings. */
  bundled: Object.freeze(['bundleDependencies', 'bundledDependencies']),
  /** Every field a manifest names another package in. */
  depFields: Object.freeze(['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']),
  exports: 'exports',
  dsh: 'dsh',
  client: 'client',
  clientPlatform: 'web',
  clientExport: './client',
  clientFile: 'client.js',
})

/** The library's module for the members, and the module it already had for fishball-core and fishball-ui. */
export const LIBRARY_EXPORTS = Object.freeze({
  follower: Object.freeze({ exportKey: './instance-follower', exportFile: './instance-follower.js', specifier: 'fishball-shared/instance-follower' }),
  seam: Object.freeze({ exportKey: './ui-seam', exportFile: './ui-seam.js' }),
})

/** Every folder name a member had or has: its package name and its short folder (fishball-heartbeat → heartbeat). */
export const MEMBER_FOLDERS = (name) => [name, name.replace(/^fishball-/, '')]

/**
 * The task-scope cutover (docs/plugins/fishball-taskboard.md §1; cutover.md; the lead, 2026-11-29):
 * no patch may carry an entry for these native Goal row ids.
 */
export const NATIVE_GOAL_ROW_IDS = Object.freeze(['goal-round-driver', 'ui-goal'])

/**
 * Core's own patch as it was before the members joined it ("all previous core rows/guards unchanged"):
 * the top-level rows it inserts, and the ids of its other entries (the guard, policy and Preview
 * Notice rows) in patch order. Their values are other areas' rows (wire, child-plugins, status).
 * Sidebar Project sessions (2026-12-20) adds core's own last-message-time projection row
 * (fishball-core-session-activity, its value checked in ../session-activity.test.mjs).
 */
export const CORE_OWN = Object.freeze({
  inserted: Object.freeze(['preset-fishball', 'preset-fishball-task', 'preset-fishball-project', 'preset-fishball-watch', 'fishball-core-guards', 'fishball-core', 'fishball-core-session', 'fishball-core-session-activity', 'fishball-ui', 'fishball-page', 'fishball-recommend-plugins', 'fishball-child-plugins']),
  entries: Object.freeze([
    // F05 inherits the shipped scheduler; the global schedule UI stays guarded below.
    'open-in-app', 'terminal-controller', 'dsh-instance',
    // RC4-CUA: computer use off through the Web ui-cua row's config (ui-cua-guard area).
    'ui-cua',
    // DSH 0.3 ships a fifth preset, chat (dsh-web-app/presets/chat.patch.yml); core switches it off like the others.
    'preset-standard', 'preset-chat', 'preset-ptc', 'preset-cordis', 'preset-minimal',
    'sandbox-policy', 'approval', 'permission', 'agent-preset-registry',
    'ui-subagent', 'ui-schedule', 'ui-permission', 'ui-agent-preset', 'entry-customization', 'ui-open-in-app', 'ui-sidebar-terminal', 'ui-sidebar-files', 'ui-model-selection',
    'ui-settings-general',
  ]),
})

/** Shipped JavaScript; a bundled copy (node_modules) is another package's. */
export const SOURCE = Object.freeze({ js: /\.(?:c|m)?js$/, skip: 'node_modules' })
