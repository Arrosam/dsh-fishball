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
  /** Beside it: whether null means "no drawing" (contracts README "Main identity"). */
  boardMember: 'mainIconBoard',
  board: Object.freeze({ awaited: 'awaited', spoken: 'spoken', absent: 'absent' }),
  snapshotKeys: Object.freeze(['fishball', 'set', 'targets', 'brand', 'mainIcon', 'mainIconBoard']),
  op: Object.freeze({ member: 'mainIconMember', set: 'mainIconSet', watch: 'mainIconWatch', emits: 'mainIconEmits', provided: 'mainIconProvidedAt' }),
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

/** The offer's drawing beside an appearance: the geometry and its revision, never its own colour. */
export const geometry = (value) => ({ ...offered(value), iconColor: null })

/** The main-session look on the wire (`appearance: {icon, color}`): the names and preset hexes of the requirements. */
export const LOOK = Object.freeze({
  argument: 'appearance',
  icons: Object.freeze(['fishball', 'chat', 'folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
  drawing: 'drawing',
  colors: Object.freeze({ magenta: '#EC0A6E', coral: '#DE5946', amber: '#D78017', leaf: '#579538', mint: '#009579', blue: '#3974ED', violet: '#8756CB', slate: '#697991' }),
  hex: /^#[0-9a-f]{6}$/,
  /** A drawing's own palette colours. */
  palette: Object.freeze(['mint', 'blue', 'amber', 'violet']),
  legacy: Object.freeze({ style: 'deepseek', hex: '#4d6bfe' }),
})
/** The arguments a connector with `appearance` in its schema gets; `icon` is `geometry(...)`, `offered(clearAt(n))` or null. */
export const look = (icon, color, payload = null) => ({ [TOOL.identityArgument]: payload, [LOOK.argument]: { icon, color } })

/** A saved choice; the retired Logo setting; a versioned clear and its offer; what a connector without `appearance` gets. */
export const stored = (icon, color) => ({ appearance: { icon, color } })
export const DEEPSEEK = Object.freeze({ brandStyle: LOOK.legacy.style })
export const CLEAR = Object.freeze({ value: clearAt(5), payload: offered(clearAt(5)) })
export const legacy = (value) => ({ [TOOL.identityArgument]: offered(value) })

/** After `fishballInstance` is provided, or a board detaches, how long core waits for a board's word before it does without. */
export const FIRST_WORD_MS = 5000

/** Test data and harness waits only. `starts`: how often a case starts core at most to look within its wait (world.mjs `withinWait`). */
export const FIXTURE = Object.freeze({
  name: Object.freeze({ office: 'Office-DSH', lab: 'Lab-DSH' }),
  quickAccessUrl: 'https://fb.example/?token=fbtest-icon-owner',
  bridgePlugin: 'fbtest-project-icon-bridge',
  refusal: 'stale',
  invalid: 'invalid-arguments',
  boardRow: 'fbtest-board-row',
})
export const HARNESS = Object.freeze({ boot: 180000, connectMs: 60000, pollMs: 100, quietMs: 2000, noTimerMs: 10000, holdMs: 1200, starts: 5, earlyMs: 5, lateMs: 1500, listChanged: 'notifications/tools/list_changed', toolsList: 'tools/list' })
/** Whether something `late` ms from a wait's end came at that end. The wait's timer and the timestamps read different clocks, so a few ms before it still count. */
export const atWaitEnd = (late) => late >= -HARNESS.earlyMs && late < HARNESS.lateMs