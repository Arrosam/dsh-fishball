/**
 * Vocabulary of the project-icon area (README.md here), restated from the implementation contract
 * amenities/taskboard/docs/project-icon.md ("Main identity to core and the connector") and core's
 * contracts (index.d.ts `FishballInstance.mainIcon`, `MainIcon`); never read from src/.
 */
import { MCP } from '../../contracts/constants.js'

/** embed-UI's contributed identity tool and its one argument; the quick access offer kept beside it. */
export const TOOL = Object.freeze({
  identity: 'embed-ui.identity.set',
  identityArgument: 'icon',
  notify: 'embed-ui.notify',
  accessUrl: MCP.tools.setAccessUrl,
  accessArgument: 'url',
})

/** The status snapshot's member and the world ops this area adds (ext.mjs). */
export const MAIN_ICON = Object.freeze({
  member: 'mainIcon',
  snapshotKeys: Object.freeze(['fishball', 'set', 'targets', 'brand', 'mainIcon']),
  op: Object.freeze({ member: 'mainIconMember', set: 'mainIconSet', watch: 'mainIconWatch', emits: 'mainIconEmits' }),
  /** JSON cannot carry these; ext.mjs revives the marker strings into the values before `set`. */
  special: Object.freeze({ nan: '\u0000fbtest:NaN', infinity: '\u0000fbtest:Infinity', undefined: '\u0000fbtest:undefined' }),
})

/** Canonical stored icons (the contract's shape: viewBox [minX, minY, size, size], flat shapes, string attrs). */
const circle = Object.freeze({ tag: 'circle', attrs: Object.freeze({ cx: '12', cy: '12', r: '8', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }) })
const path = Object.freeze({ tag: 'path', attrs: Object.freeze({ d: 'M4 4 L20 20 Z', fill: 'currentColor', stroke: 'none' }) })
export const ICON = Object.freeze({
  a: Object.freeze({ drawnIcon: Object.freeze({ viewBox: Object.freeze([0, 0, 24, 24]), shapes: Object.freeze([circle]) }), iconColor: 'mint', iconRevision: 1 }),
  b: Object.freeze({ drawnIcon: Object.freeze({ viewBox: Object.freeze([0, 0, 32, 32]), shapes: Object.freeze([path, circle]) }), iconColor: null, iconRevision: 2 }),
  c: Object.freeze({ drawnIcon: Object.freeze({ viewBox: Object.freeze([-2, -2, 512, 512]), shapes: Object.freeze([path]) }), iconColor: 'violet', iconRevision: 3 }),
})
/** The offer's argument for a kept value: `{drawnIcon, iconColor, revision}` (revision = iconRevision) or null; a versioned
 * clear (drawnIcon null) is offered as `{drawnIcon: null, iconColor: null, revision}` (docs/project-icon.md "Clearing (versioned)"). */
export const offered = (value) => (value === null ? null : { drawnIcon: value.drawnIcon ?? null, iconColor: value.drawnIcon ? value.iconColor ?? null : null, revision: value.iconRevision })
/** The kept value of a versioned clear at revision `iconRevision`. */
export const clearAt = (iconRevision) => ({ drawnIcon: null, iconColor: null, iconRevision })

/** Test data and harness waits only. */
export const FIXTURE = Object.freeze({
  name: Object.freeze({ office: 'Office-DSH', lab: 'Lab-DSH' }),
  quickAccessUrl: 'https://fb.example/?token=fbtest-icon-owner',
  bridgePlugin: 'fbtest-project-icon-bridge',
  refusal: 'stale',
})
export const HARNESS = Object.freeze({ boot: 180000, connectMs: 60000, pollMs: 100, quietMs: 2000, listChanged: 'notifications/tools/list_changed', toolsList: 'tools/list' })