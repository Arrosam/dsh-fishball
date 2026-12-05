/**
 * An icon as an XML document, pure: the saxes the current DSH ships parses it (nothing is installed in
 * this checkout), then the rules read the element tree: the root an <img> renders, self-containment,
 * the whole drawing, the ICON-SET base and the badge's glyph.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { CONTAINED, GLYPH, ICON, READER, RULE, SVG } from './constants.mjs'

/** A require resolving from the current DSH's runtime folder (`versions/<v>/node_modules`). */
const dshRequire = createRequire(path.join(DSH_RUNTIME, READER.package, RULE.manifest))

/**
 * Parse `text` as well-formed XML (throws on any error, e.g. an unterminated comment) into
 * `{tag, attrs, children}` elements; text and comments are dropped.
 */
export function parseXml(text) {
  const { SaxesParser } = dshRequire(READER.saxes)
  const parser = new SaxesParser()
  const root = { tag: null, attrs: {}, children: [] }
  const stack = [root]
  let failure = null
  parser.on('error', (e) => { failure ??= e })
  parser.on('opentag', (node) => {
    const el = { tag: node.name, attrs: { ...node.attributes }, children: [] }
    stack.at(-1).children.push(el)
    stack.push(el)
  })
  parser.on('closetag', () => { stack.pop() })
  parser.write(text).close()
  if (failure) throw failure
  if (root.children.length !== 1) throw new Error('not one root element: ' + root.children.length)
  return root.children[0]
}

/** Every element under `el`, depth first, `el` included. */
const walk = (el) => [el, ...el.children.flatMap(walk)]
/** The local name of a qualified XML name (`xlink:href` → `href`). */
const local = (name) => name.slice(name.lastIndexOf(SVG.qualified) + 1)
const isLocal = (ref) => CONTAINED.local.some((prefix) => ref.trim().startsWith(prefix))

/** What is wrong with the root as an SVG an <img> renders: the svg tag, its namespace and a viewBox of four numbers with a positive size. */
export function rootProblems(svg) {
  const out = []
  if (svg.tag !== SVG.root) out.push('root is <' + svg.tag + '>')
  if (svg.attrs[SVG.xmlnsAttr] !== SVG.namespace) out.push('xmlns is ' + JSON.stringify(svg.attrs[SVG.xmlnsAttr]))
  const box = (svg.attrs[SVG.viewBox] ?? '').trim().split(SVG.listSeparator).filter(Boolean).map(Number)
  if (box.length !== SVG.viewBoxNumbers || !box.every(Number.isFinite)) out.push('viewBox is ' + JSON.stringify(svg.attrs[SVG.viewBox]))
  else if (!(box[2] > 0 && box[3] > 0)) out.push('viewBox has no positive size: ' + box.join(' '))
  return out
}

/**
 * Why the icon is not self-contained in an <img> (none: it is): a currentColor, a script or event
 * handler, an href or CSS url()/@import leaving the document, or an xml-stylesheet instruction.
 * `text` is the raw source; comments are dropped first (they draw nothing), so only markup counts.
 */
export function containmentProblems(svg, text) {
  const markup = text.replace(CONTAINED.comment, '')
  const out = []
  if (CONTAINED.currentColor.test(markup)) out.push('uses currentColor')
  if (CONTAINED.cssImport.test(markup)) out.push('uses @import')
  if (CONTAINED.stylesheet.test(markup)) out.push('has an xml-stylesheet instruction')
  for (const [, , ref] of markup.matchAll(CONTAINED.cssUrl)) if (!isLocal(ref)) out.push('url(' + ref + ')')
  for (const el of walk(svg)) {
    if (local(el.tag) === CONTAINED.script) out.push('<' + el.tag + '>')
    for (const [name, value] of Object.entries(el.attrs)) {
      if (CONTAINED.eventAttr.test(local(name))) out.push(el.tag + ' ' + name)
      if (CONTAINED.hrefAttrs.includes(local(name)) && !isLocal(value)) out.push(el.tag + ' ' + name + '=' + JSON.stringify(value))
    }
  }
  return out
}

/** The drawing: every element under the root, tag and attributes (comments and whitespace are not drawn). */
const canonical = (el) => ({ tag: el.tag, attrs: Object.fromEntries(Object.entries(el.attrs).sort(([a], [b]) => (a < b ? -1 : 1))), children: el.children.map(canonical) })
export const drawingOf = (svg) => JSON.stringify(svg.children.map(canonical))

const isGlyph = (el) => el.tag === GLYPH.group
/** An icon's base, element by element: tag and attributes, the glyph group by its frame only. */
export const baseOf = (svg) => svg.children.map((e) => ({ tag: e.tag, attrs: isGlyph(e) ? Object.fromEntries(GLYPH.frame.map((k) => [k, e.attrs[k]])) : e.attrs }))
/** The glyph group's path data, in order. */
export const glyphPaths = (svg) => (svg.children.find(isGlyph)?.children ?? []).filter((e) => e.tag === GLYPH.path).map((e) => e.attrs.d)
/** Why the badge draws no glyph of its own: no path in the glyph group, or a path whose data is missing or blank. */
export function glyphProblems(svg) {
  const paths = glyphPaths(svg)
  if (paths.length === 0) return [GLYPH.none]
  return paths.filter((d) => typeof d !== 'string' || d.trim() === '').map(() => GLYPH.blank)
}

/** The differences between element `el` and the expected shape `want` (`tag` plus attributes). */
function shapeMismatch(el, want, what) {
  if (el?.tag !== want.tag) return [`${what}: <${el?.tag}> where <${want.tag}> was expected`]
  return Object.entries(want).filter(([k]) => k !== 'tag').flatMap(([k, v]) => {
    const got = el.attrs[k]
    return (ICON.numeric.includes(k) ? Number(got) === v : got === v) ? [] : [`${what}: ${k}=${JSON.stringify(got)}, want ${JSON.stringify(v)}`]
  })
}

/** The ICON-SET base-and-badge differences of one icon's top-level drawing: order, shapes, nothing else. */
export function iconMismatch(svg) {
  const drawn = svg.children
  const count = drawn.length === ICON.order.length ? [] : [`${drawn.length} top-level elements (${drawn.map((e) => e.tag).join(', ')}), want ${ICON.order.length}`]
  return [...count, ...ICON.order.flatMap((key, i) => shapeMismatch(drawn[i], ICON[key], key))]
}
