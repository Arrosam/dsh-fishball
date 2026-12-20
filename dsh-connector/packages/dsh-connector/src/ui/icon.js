/**
 * The identity tool's icon check (amenities/taskboard/docs/project-icon.md; UI_ICON). The calling
 * Fishball sends its canonical form; the connector still holds every tag, attribute name and value
 * to the whitelist before storing it, because the browser creates SVG nodes from what is stored.
 * Pure: the same input always gives the same answer.
 */
import { UI_ICON } from './constants.js'

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
/** Exactly `keys`, no more, no fewer. */
const hasKeys = (record, keys) => isRecord(record) && Object.keys(record).length === keys.length && keys.every((key) => Object.hasOwn(record, key))

function allowedValue(name, value) {
  const rule = Object.hasOwn(UI_ICON.value, name) ? UI_ICON.value[name] : UI_ICON.number
  if (typeof value !== 'string' || value.length > UI_ICON.maxValueChars) return false
  if (UI_ICON.nonNegative.includes(name) && value.startsWith(UI_ICON.negativeSign)) return false
  return Array.isArray(rule) ? rule.includes(value) : rule.test(value)
}

/** A whitelisted shape's path segments or points (0 for the other tags), which share UI_ICON.maxSegments. */
function segmentsOf({ attrs }) {
  const { path, points, command, pointsSeparator } = UI_ICON.segment
  if (Object.hasOwn(attrs, path)) return attrs[path].match(command)?.length ?? 0
  if (Object.hasOwn(attrs, points)) return attrs[points].trim().split(pointsSeparator).length
  return 0
}

function validShape(shape) {
  if (!hasKeys(shape, UI_ICON.keys.shape) || !Object.hasOwn(UI_ICON.geometry, shape.tag) || !isRecord(shape.attrs)) return false
  const { required, optional = [] } = UI_ICON.geometry[shape.tag]
  const allowed = [...required, ...optional, ...UI_ICON.paint.required, ...UI_ICON.paint.optional]
  const names = Object.keys(shape.attrs)
  return names.every((name) => allowed.includes(name) && allowedValue(name, shape.attrs[name]))
    && [...required, ...UI_ICON.paint.required].every((name) => names.includes(name))
}

function validDrawnIcon(drawnIcon) {
  if (!hasKeys(drawnIcon, UI_ICON.keys.drawnIcon)) return false
  const { viewBox, shapes } = drawnIcon
  if (!Array.isArray(viewBox) || viewBox.length !== UI_ICON.viewBoxLength || !viewBox.every(Number.isFinite)) return false
  const [, , width, height] = viewBox
  if (width !== height || width < UI_ICON.size.min || width > UI_ICON.size.max) return false
  if (!Array.isArray(shapes) || shapes.length < UI_ICON.shapes.min || shapes.length > UI_ICON.shapes.max || !shapes.every(validShape)) return false
  return shapes.reduce((total, shape) => total + segmentsOf(shape), 0) <= UI_ICON.maxSegments
}

/**
 * Whether `icon` is a whitelisted `{drawnIcon, iconColor, revision}`, or a versioned clear
 * `{drawnIcon: null, iconColor: null, revision}` (isClear). Not null: an unversioned null clears and is
 * the caller's to handle.
 */
export function validIcon(icon) {
  if (!hasKeys(icon, UI_ICON.keys.icon) || !Number.isSafeInteger(icon.revision) || icon.revision < UI_ICON.revision.first) return false
  if (isClear(icon)) return icon.iconColor === null
  return validDrawnIcon(icon.drawnIcon) && (icon.iconColor === null || UI_ICON.colors.includes(icon.iconColor))
}

/** Whether a valid icon is a versioned clear: the caller's icon cleared at `revision` (no drawing). */
export const isClear = (icon) => icon.drawnIcon === null
