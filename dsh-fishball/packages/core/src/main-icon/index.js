/**
 * Main's self-drawn icon in core (amenities/taskboard/docs/project-icon.md "Main identity to core and
 * the connector"): the taskboard calls `fishballInstance.mainIcon.set(value)` whenever p_default's
 * `{drawnIcon, iconColor, iconRevision}` change and on attach; core keeps the latest value in memory
 * only (the board persists it, so a restart republishes), reports it in the status snapshot (the
 * page stream's `strip` frame `mainIcon`) and offers it to every target (targets/offer.js, embed-UI's
 * `identity.set`), with main's look where the connector takes one (look.js).
 *
 * `set` checks the shape defensively and ignores a malformed value (the previous one stays). The
 * board already holds the icon to the strict SVG whitelist, and every drawer (the connector, the
 * Fishball page) re-checks it before creating SVG nodes, so core does not restate that whitelist.
 * A value without a drawn icon is none: `null` when it has no revision (none was ever drawn, or the
 * board detached), else the board's versioned clear (a built-in icon was picked), kept with its
 * revision (`{drawnIcon: null, iconColor: null, iconRevision}`) so a connector can refuse a replay of
 * the cleared icon as stale (docs/project-icon.md "Clearing").
 *
 * Without a board nothing is known: after a start its first `set` may come after the links connect, and when Fishball
 * stops the board detaches (null after a drawing) while they are still up. `heard()` tells "no drawing" from "no board
 * to tell", so a look that uses the drawing is not replaced by the fish then (look.js); after MAIN_ICON.boardWaitMs
 * (`awaitBoard`) there is no board, and no drawing.
 */
import { isRecord } from '../asks/question-shape.js'
import { emitIsolated, subscribe } from '../link/index.js'
import { MAIN_ICON } from './constants.js'

const isShape = (shape) => isRecord(shape) && typeof shape.tag === 'string' && isRecord(shape.attrs)
  && Object.values(shape.attrs).every((value) => typeof value === 'string')
const isDrawnIcon = (icon) => isRecord(icon) && Array.isArray(icon.viewBox) && icon.viewBox.length === MAIN_ICON.viewBoxLength
  && icon.viewBox.every(Number.isFinite) && Array.isArray(icon.shapes) && icon.shapes.length > 0 && icon.shapes.every(isShape)
const isRevision = (value) => Number.isSafeInteger(value) && value > 0

/** The value `set` keeps: `null` (none), a frozen copy of the three fields (a versioned clear has `drawnIcon: null`), or `undefined` for a malformed value. */
function normalised(value) {
  if (value === null) return null
  if (!isRecord(value) || Object.keys(value).some((key) => !MAIN_ICON.fields.includes(key))) return undefined
  const { drawnIcon, iconColor = null, iconRevision } = value
  if (drawnIcon === undefined || drawnIcon === null) {
    if (iconRevision === undefined || iconRevision === null) return null
    // A colour means nothing without a drawing (the board clears both), so a clear never carries one.
    return isRevision(iconRevision) ? Object.freeze({ drawnIcon: null, iconColor: null, iconRevision }) : undefined
  }
  if (!isDrawnIcon(drawnIcon) || (iconColor !== null && !MAIN_ICON.colors.includes(iconColor)) || !isRevision(iconRevision)) return undefined
  // A copy, so a caller that changes its object later never changes what core reports or offers.
  return Object.freeze({ drawnIcon: structuredClone(drawnIcon), iconColor, iconRevision })
}

/**
 * @returns {{set(value: object | null): void, value(): object | null, offered(): object | null, heard(): boolean, board(): string, awaitBoard(): void, dispose(): void, onChange(fn: Function): () => void}}
 *   `value()` is the kept `{drawnIcon, iconColor, iconRevision}` or null; `offered()` the same as
 *   embed-UI's `identity.set` argument `icon` (`{drawnIcon, iconColor, revision}` or null).
 */
export function createMainIcon() {
  const listeners = new Set()
  let current = null
  let offered = null
  const { spoken, awaited, absent } = MAIN_ICON.board
  let board = awaited
  let timer
  /** Nothing more is waited for, which counts as a change even when the value stays null. */
  function settle(word) {
    clearTimeout(timer)
    if (board === word) return
    board = word
    emitIsolated(listeners, current)
  }
  function awaitBoard() {
    clearTimeout(timer)
    if (board === awaited) timer = setTimeout(settle, MAIN_ICON.boardWaitMs, absent)
  }
  return Object.freeze({
    set(value) {
      const next = normalised(value)
      if (next === undefined) return
      if (JSON.stringify(next) === JSON.stringify(current)) { settle(spoken); return }
      // An unversioned null after a drawing or its clear is the board leaving.
      board = next === null ? awaited : spoken
      awaitBoard()
      current = next
      offered = next === null ? null : Object.freeze({ drawnIcon: next.drawnIcon, iconColor: next.iconColor, revision: next.iconRevision })
      emitIsolated(listeners, current)
    },
    value: () => current,
    offered: () => offered,
    /** Whether a board has spoken and is still attached, or the wait for one has ended. */
    heard: () => board !== awaited,
    /** The board behind the value (MAIN_ICON.board). */
    board: () => board,
    /** Starts the wait's time, unless a board has spoken. */
    awaitBoard,
    dispose() { clearTimeout(timer) },
    /** Calls `fn(value)` after each change. Returns its disposer. */
    onChange: (fn) => subscribe(listeners, fn),
  })
}

export { MAIN_ICON } from './constants.js'
export { identityArguments } from './look.js'
