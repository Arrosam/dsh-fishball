/**
 * Main's self-drawn icon in core (amenities/taskboard/docs/project-icon.md "Main identity to core and
 * the connector"): the taskboard calls `fishballInstance.mainIcon.set(value)` whenever p_default's
 * `{drawnIcon, iconColor, iconRevision}` change and on attach; core keeps the latest value in memory
 * only (the board persists it, so a restart republishes), reports it in the status snapshot (the
 * page stream's `strip` frame `mainIcon`) and offers it to every target (targets/offer.js, embed-UI's
 * `identity.set`).
 *
 * `set` checks the shape defensively and ignores a malformed value (the previous one stays). The
 * board already holds the icon to the strict SVG whitelist, and every drawer (the connector, the
 * Fishball page) re-checks it before creating SVG nodes, so core does not restate that whitelist.
 * A value without a drawn icon (a built-in icon was picked, or none was ever drawn) is none: `null`.
 */
import { isRecord } from '../asks/question-shape.js'
import { emitIsolated, subscribe } from '../link/index.js'
import { MAIN_ICON } from './constants.js'

const isShape = (shape) => isRecord(shape) && typeof shape.tag === 'string' && isRecord(shape.attrs)
  && Object.values(shape.attrs).every((value) => typeof value === 'string')
const isDrawnIcon = (icon) => isRecord(icon) && Array.isArray(icon.viewBox) && icon.viewBox.length === MAIN_ICON.viewBoxLength
  && icon.viewBox.every(Number.isFinite) && Array.isArray(icon.shapes) && icon.shapes.length > 0 && icon.shapes.every(isShape)
const isRevision = (value) => Number.isSafeInteger(value) && value > 0

/** The value `set` keeps: `null` (none), a frozen copy of the three fields, or `undefined` for a malformed value. */
function normalised(value) {
  if (value === null) return null
  if (!isRecord(value) || Object.keys(value).some((key) => !MAIN_ICON.fields.includes(key))) return undefined
  const { drawnIcon, iconColor = null, iconRevision } = value
  if (drawnIcon === undefined || drawnIcon === null) return null
  if (!isDrawnIcon(drawnIcon) || (iconColor !== null && !MAIN_ICON.colors.includes(iconColor)) || !isRevision(iconRevision)) return undefined
  // A copy, so a caller that changes its object later never changes what core reports or offers.
  return Object.freeze({ drawnIcon: structuredClone(drawnIcon), iconColor, iconRevision })
}

/**
 * @returns {{set(value: object | null): void, value(): object | null, offered(): object | null, onChange(fn: Function): () => void}}
 *   `value()` is the kept `{drawnIcon, iconColor, iconRevision}` or null; `offered()` the same as
 *   embed-UI's `identity.set` argument `icon` (`{drawnIcon, iconColor, revision}` or null), one object
 *   per kept value, since the offer compares values by identity (targets/offer.js).
 */
export function createMainIcon() {
  const listeners = new Set()
  let current = null
  let offered = null
  return Object.freeze({
    set(value) {
      const next = normalised(value)
      if (next === undefined || JSON.stringify(next) === JSON.stringify(current)) return
      current = next
      offered = next === null ? null : Object.freeze({ drawnIcon: next.drawnIcon, iconColor: next.iconColor, revision: next.iconRevision })
      emitIsolated(listeners, current)
    },
    value: () => current,
    offered: () => offered,
    /** Calls `fn(value)` after each change. Returns its disposer. */
    onChange: (fn) => subscribe(listeners, fn),
  })
}

export { MAIN_ICON } from './constants.js'
