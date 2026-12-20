/**
 * A Project's self-drawn icon (docs/project-icon.md): the strict SVG whitelist, its canonical stored form and the
 * palette key. Pure: no state, no clock.
 *
 * The submitted text is never parsed by a general XML parser (no DTD, entity, network or namespace processing can
 * happen): a small scanner accepts exactly one <svg> root with flat empty primitive children and quoted attribute
 * values without '&' or '<', and refuses everything else. Every accepted value is then re-derived from parsed
 * numbers and keywords, so the stored form holds nothing the submitter wrote verbatim. The stored form is
 * re-checked by the same functions at every board write (assertForest), so a hand-edited board cannot smuggle a
 * value either.
 */
import { PROJECT_DRAWN as DRAWN } from './constants/projects.js'
import { CODE } from './constants/transitions.js'
import { isRecord, refusal } from './input.js'

const badSvg = () => { throw refusal(CODE.invalidSvg, DRAWN.fields.svg) }
// `\d+(?:\.\d*)?`, not `\d+\.?\d*`: the latter backtracks quadratically on a long digit run that fails to match.
const NUMBER = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y
const WHOLE_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const SEPARATOR = /[\s,]*/y
const LIST_SEPARATOR = /[\s,]+/
const SPACE = /\s*/y
// The XML declaration's own grammar (XML 1.0 §2.8 XMLDecl): version, then optional encoding and standalone, in that order.
const DECLARATION = /<\?xml\s+version\s*=\s*(?:"1\.[0-9]+"|'1\.[0-9]+')(?:\s+encoding\s*=\s*(?:"[A-Za-z][A-Za-z0-9._-]*"|'[A-Za-z][A-Za-z0-9._-]*'))?(?:\s+standalone\s*=\s*(?:"(?:yes|no)"|'(?:yes|no)'))?\s*\?>/y
const OPEN = /<([A-Za-z][A-Za-z0-9]*)/y
const ATTRIBUTE = /\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"<&]*)"|'([^'<&]*)')/y
const OPEN_END = /\s*(\/?)>/y
const CLOSE = /<\/([A-Za-z][A-Za-z0-9]*)\s*>/y
const FLAG = /[01]/y

/** One finite number from a whole attribute value, or invalid_svg. */
function numberOf(text) {
  if (typeof text !== 'string' || !WHOLE_NUMBER.test(text.trim())) badSvg()
  const value = Number(text.trim())
  if (!Number.isFinite(value)) badSvg()
  return value
}
/** A number's canonical text (no -0, no surplus digits). */
const canonical = (value) => String(Object.is(value, -0) ? 0 : value)
/** A sticky match at `at`, or null. */
function matchAt(pattern, text, at) {
  pattern.lastIndex = at
  return pattern.exec(text)
}

/** A list of finite numbers separated by whitespace and/or commas. */
function numberList(text) {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  if (trimmed === '') badSvg()
  return trimmed.split(LIST_SEPARATOR).map(numberOf)
}

/** The viewBox: four finite numbers, a square whose side is within the approved bounds. */
function viewBoxOf(text) {
  const box = numberList(text)
  if (box.length !== DRAWN.viewBoxLength || box[2] !== box[3] || box[2] < DRAWN.side.min || box[2] > DRAWN.side.max) badSvg()
  return box
}

/**
 * Path data re-serialised from its parsed commands, with its segment count. Implicit repeats are written out
 * (a moveto's extra pairs as lineto), arc flags may be written without separators as SVG allows.
 */
function pathOf(text) {
  if (typeof text !== 'string') badSvg()
  const out = []
  let at = matchAt(SEPARATOR, text, 0)[0].length
  let command = null
  // A command letter that still owes its first group of numbers ("M0 0L" ends short).
  let owed = false
  while (at < text.length) {
    const letter = text[at]
    if (Object.hasOwn(DRAWN.commands, letter.toLowerCase())) {
      if (owed) badSvg()
      command = letter
      owed = DRAWN.commands[command.toLowerCase()] > 0
      at += 1
      if (out.length === 0 && command.toLowerCase() !== DRAWN.moveTo) badSvg()
      if (DRAWN.commands[command.toLowerCase()] === 0) out.push(command)
    } else {
      // Numbers with no command before them, or after a closepath, are not path data.
      if (command === null || DRAWN.commands[command.toLowerCase()] === 0) badSvg()
      const count = DRAWN.commands[command.toLowerCase()]
      const values = []
      for (let index = 0; index < count; index += 1) {
        if (index > 0) at += matchAt(SEPARATOR, text, at)[0].length
        const pattern = command.toLowerCase() === DRAWN.arc && DRAWN.arcFlags.includes(index) ? FLAG : NUMBER
        const found = matchAt(pattern, text, at)
        if (found === null) badSvg()
        const value = Number(found[0])
        if (!Number.isFinite(value)) badSvg()
        values.push(canonical(value))
        at += found[0].length
      }
      out.push(command + values.join(' '))
      owed = false
      // A moveto's further pairs are linetos of the same case.
      if (command.toLowerCase() === DRAWN.moveTo) command = command === DRAWN.moveTo ? DRAWN.lineTo : DRAWN.lineTo.toUpperCase()
    }
    if (out.length > DRAWN.maxSegments) badSvg()
    at += matchAt(SEPARATOR, text, at)[0].length
  }
  if (out.length === 0 || owed) badSvg()
  return { d: out.join(' '), segments: out.length }
}

/** polyline/polygon points: at least two pairs of finite numbers, with how many points they are. */
function pointsOf(text) {
  const values = numberList(text)
  if (values.length < DRAWN.minPoints * DRAWN.pointLength || values.length % DRAWN.pointLength !== 0) badSvg()
  const pairs = []
  for (let index = 0; index < values.length; index += DRAWN.pointLength) pairs.push(canonical(values[index]) + ',' + canonical(values[index + 1]))
  return { points: pairs.join(' '), segments: pairs.length }
}

/** One paint attribute's canonical value (keyword sets, or stroke-width as a non-negative number). */
function paintOf(name, value) {
  if (name === DRAWN.strokeWidth) {
    const width = numberOf(value)
    if (width < 0) badSvg()
    return canonical(width)
  }
  if (!DRAWN.paint[name].includes(value)) badSvg()
  return value
}
const isPaint = (name) => Object.hasOwn(DRAWN.paint, name) || name === DRAWN.strokeWidth

/**
 * One primitive in canonical form: its own geometry and paint over the root's inherited paint, with fill and
 * stroke always written out. Unknown attributes refuse; `segments` counts its path segments or its points (0 for
 * the rest), which share one cap.
 *
 * The canonical form can be longer than what was submitted (`1e-6` is written `0.000001`, implicit path commands
 * are written out), so the byte bound on the submitted text does not bound it. Each canonical value is held to
 * `maxValueChars` here, the same bound the connector's identity tool holds every value to (its UI_ICON): a
 * drawing this board stores is never one a connector refuses (docs/project-icon.md "Transfer bounds").
 */
function shapeOf(tag, attrs, inherited = {}) {
  if (!Object.hasOwn(DRAWN.geometry, tag) || !isRecord(attrs)) badSvg()
  const geometry = DRAWN.geometry[tag]
  const out = {}
  let segments = 0
  for (const [name, value] of Object.entries(attrs)) {
    if (typeof value !== 'string') badSvg()
    if (isPaint(name)) out[name] = paintOf(name, value)
    else if (!geometry.includes(name)) badSvg()
    else if (name === DRAWN.pathData) ({ d: out[name], segments } = pathOf(value))
    else if (name === DRAWN.points) ({ points: out[name], segments } = pointsOf(value))
    else {
      const number = numberOf(value)
      if (DRAWN.nonNegative.includes(name) && number < 0) badSvg()
      out[name] = canonical(number)
    }
  }
  if (DRAWN.required[tag].some((name) => !Object.hasOwn(out, name))) badSvg()
  const attrsOut = { ...DRAWN.defaults, ...inherited, ...out }
  if (Object.values(attrsOut).some((value) => value.length > DRAWN.maxValueChars)) throw refusal(CODE.svgTooLarge, DRAWN.fields.svg)
  // Geometry first in the declared order, then paint, so equal drawings store equal records.
  const ordered = Object.fromEntries([...geometry, ...Object.keys(DRAWN.paint), DRAWN.strokeWidth]
    .filter((name) => Object.hasOwn(attrsOut, name)).map((name) => [name, attrsOut[name]]))
  return { shape: { tag, attrs: ordered }, segments }
}

/** The scanner: one element's name, attributes (no duplicates) and whether it closed itself. */
function elementAt(text, at) {
  const open = matchAt(OPEN, text, at)
  if (open === null) badSvg()
  let cursor = at + open[0].length
  // A null-prototype map, so an attribute named __proto__ is kept (and then refused) like any other unknown name.
  const attrs = Object.create(null)
  for (let found = matchAt(ATTRIBUTE, text, cursor); found !== null; found = matchAt(ATTRIBUTE, text, cursor)) {
    if (Object.hasOwn(attrs, found[1])) badSvg()
    attrs[found[1]] = found[2] ?? found[3]
    cursor += found[0].length
  }
  const end = matchAt(OPEN_END, text, cursor)
  if (end === null) badSvg()
  return { tag: open[1], attrs, selfClosed: end[1] === '/', at: cursor + end[0].length }
}
/** The closing tag of `tag` at `at`, returning the position after it. */
function closeAt(text, at, tag) {
  const found = matchAt(CLOSE, text, at)
  if (found === null || found[1] !== tag) badSvg()
  return at + found[0].length
}
const skipSpace = (text, at) => at + matchAt(SPACE, text, at)[0].length

/**
 * The submitted SVG text → its canonical drawing `{viewBox, shapes}`. Refuses too_large over the byte bound,
 * invalid_svg for anything outside the whitelist (module header).
 */
export function parseProjectSvg(text) {
  if (typeof text !== 'string') badSvg()
  if (Buffer.byteLength(text, 'utf8') > DRAWN.maxBytes) throw refusal(CODE.svgTooLarge, DRAWN.fields.svg)
  let at = skipSpace(text, 0)
  const declaration = matchAt(DECLARATION, text, at)
  if (declaration !== null) at = skipSpace(text, at + declaration[0].length)
  const root = elementAt(text, at)
  if (root.tag !== DRAWN.root || root.selfClosed) badSvg()
  const inherited = {}
  let viewBox
  for (const [name, value] of Object.entries(root.attrs)) {
    if (name === DRAWN.namespace.attribute) { if (value !== DRAWN.namespace.value) badSvg() }
    else if (name === DRAWN.viewBox) viewBox = viewBoxOf(value)
    else if (DRAWN.size.includes(name)) {
      const size = numberOf(value)
      if (size < DRAWN.side.min || size > DRAWN.side.max) badSvg()
    } else if (isPaint(name)) inherited[name] = paintOf(name, value)
    else badSvg()
  }
  if (viewBox === undefined) badSvg()
  const shapes = []
  let segments = 0
  at = skipSpace(text, root.at)
  while (!text.startsWith('</', at)) {
    const child = elementAt(text, at)
    at = child.selfClosed ? child.at : closeAt(text, skipSpace(text, child.at), child.tag)
    const { shape, segments: count } = shapeOf(child.tag, child.attrs, inherited)
    shapes.push(shape)
    segments += count
    if (shapes.length > DRAWN.maxShapes || segments > DRAWN.maxSegments) badSvg()
    at = skipSpace(text, at)
  }
  at = skipSpace(text, closeAt(text, at, DRAWN.root))
  if (at !== text.length || shapes.length === 0) badSvg()
  return { viewBox, shapes }
}

/** A palette key (blue | amber | violet | mint), or invalid_color. */
export function projectIconColor(value) {
  if (typeof value !== 'string' || !DRAWN.colors.includes(value)) throw refusal(CODE.invalidColor, DRAWN.fields.color)
  return value
}

/** Whether a stored drawing is exactly a canonical one (assertForest): every shape re-derives to itself. */
export function validDrawnIcon(value) {
  try {
    if (!isRecord(value) || !Array.isArray(value.viewBox) || !Array.isArray(value.shapes)) return false
    if (Object.keys(value).length !== 2 || value.shapes.length === 0 || value.shapes.length > DRAWN.maxShapes) return false
    if (!value.viewBox.every((item) => typeof item === 'number')) return false
    viewBoxOf(value.viewBox.map(canonical).join(' '))
    let segments = 0
    for (const shape of value.shapes) {
      if (!isRecord(shape) || Object.keys(shape).length !== 2) return false
      const again = shapeOf(shape.tag, shape.attrs)
      if (JSON.stringify(again.shape) !== JSON.stringify(shape)) return false
      segments += again.segments
    }
    return segments <= DRAWN.maxSegments
  } catch { return false }
}

/** The optional icon fields of a Project record are all absent or a valid drawing, colour and revision. */
export function validDrawnFields(project) {
  if (project.drawnIcon != null && !validDrawnIcon(project.drawnIcon)) return false
  if (project.iconColor != null && !DRAWN.colors.includes(project.iconColor)) return false
  if (project.iconRevision != null && !(Number.isSafeInteger(project.iconRevision) && project.iconRevision >= DRAWN.revision.first)) return false
  // A colour is only ever stored with a drawing (a built-in icon choice clears both).
  return !(project.iconColor != null && project.drawnIcon == null)
}

/** The live icon fields of an entry: the drawing, its colour and its revision (`revision.none` before the first drawing). */
export const drawnFieldsOf = (project) => ({
  drawnIcon: project?.drawnIcon ?? null,
  iconColor: project?.iconColor ?? null,
  iconRevision: project?.iconRevision ?? DRAWN.revision.none,
})

/** The revision after `project`'s current one: every drawing and every clear of one takes the next. */
const nextRevision = (project) => (project.iconRevision ?? DRAWN.revision.none) + DRAWN.revision.step

/** `project` with the drawing replaced (colour kept when omitted) and its revision advanced. */
export function withDrawnIcon(project, drawnIcon, color) {
  const iconColor = color ?? project.iconColor
  const next = { ...project, drawnIcon, iconRevision: nextRevision(project) }
  if (iconColor === undefined || iconColor === null) delete next.iconColor
  else next.iconColor = iconColor
  return next
}

/**
 * `project` back on a built-in icon: the drawing and its colour cleared. Clearing a drawing is itself a change of
 * the identity, so it advances the revision too: the clear is published with it (`{drawnIcon: null, revision}`,
 * docs/project-icon.md "Clearing"), and a connector then refuses a replay of the cleared drawing as stale. A
 * Project without a drawing keeps its revision (nothing to clear).
 */
export function withoutDrawnIcon(project) {
  const { drawnIcon: _drawn, iconColor: _color, ...rest } = project
  return project.drawnIcon == null ? rest : { ...rest, iconRevision: nextRevision(project) }
}
