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
  return typeof value === 'string' && value.length <= UI_ICON.maxValueChars && (Array.isArray(rule) ? rule.includes(value) : rule.test(value))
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
  return Array.isArray(shapes) && shapes.length >= UI_ICON.shapes.min && shapes.length <= UI_ICON.shapes.max && shapes.every(validShape)
}

/**
 * Whether `icon` is a whitelisted `{drawnIcon, iconColor, revision}` (not null: null clears and is the
 * caller's to handle).
 */
export function validIcon(icon) {
  return hasKeys(icon, UI_ICON.keys.icon) && validDrawnIcon(icon.drawnIcon)
    && (icon.iconColor === null || UI_ICON.colors.includes(icon.iconColor))
    && Number.isSafeInteger(icon.revision) && icon.revision > 0
}
