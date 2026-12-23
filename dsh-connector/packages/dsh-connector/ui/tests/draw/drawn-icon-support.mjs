/**
 * What the self-drawn icon and the connected look rows share (drawn-icon.test.mjs, look-draw.test.mjs): the drawing
 * vocabulary, identity.set through C-EXT, the two seats and their readers, the page whose snapshots a case tampers with,
 * and the check that nothing hostile was created.
 */
import assert from 'node:assert/strict'
import { FISH } from 'dsh-connector-test-helpers/static/icon-set'
import { findAll } from 'dsh-connector-test-helpers/page/react-shim'
import { PALETTE } from '../../../tests/ui/appearance-support.mjs'
import { mountHostedFish, mountMain, routePathOf } from './cases.mjs'
import { BACKEND, FIXTURE, TAG } from './constants.mjs'
import { byTag, subtreeOf } from './world.mjs'

/** The contract's palette ("Palette": [seed, lightSurface, lightInk, darkSurface, darkInk]) and fixture drawings. */
export const DRAWN = Object.freeze({
  tool: BACKEND.tools.identity,
  palette: PALETTE,
  surface: Object.freeze([1, 3]),
  d: 'M4 4L20 20M20 4L4 20',
  d2: 'M2 12L22 12',
  /** Every injected hostile value carries this marker, so its appearance anywhere in the page is found. */
  marker: 'fbtestevil',
  /** Never created anywhere on the page; inside an svg also no other element that loads or links content. */
  forbiddenTags: Object.freeze(['script', 'foreignobject', 'style']),
  forbiddenInSvg: Object.freeze(['iframe', 'img', 'image', 'use', 'a', 'animate', 'set']),
  forbiddenAttrs: Object.freeze(['href', 'xlink:href', 'xlinkHref', 'style', 'dangerouslySetInnerHTML', 'srcdoc', 'src']),
  hostedKey: FIXTURE.fishball.key,
})

export const json = (value) => JSON.stringify(value)
export const glyph = (d = DRAWN.d) => ({ tag: 'path', attrs: { d, fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' } })
export const iconOf = (over = {}, drawn = {}) => ({ drawnIcon: { viewBox: [0, 0, 24, 24], shapes: [glyph()], ...drawn }, iconColor: 'blue', revision: 1, ...over })
export const hostedOf = (key) => ({ show: true, url: null, name: null, key })

/** identity.set through C-EXT by `principal` (the real tool; call.principal.key selects the entry). */
export const setIcon = (w, principal, icon) => setIdentity(w, principal, { icon })
export async function setIdentity(w, principal, args) {
  const result = await w.registry.call(w.publicName(DRAWN.tool), args, { principal: { key: principal.key, name: principal.name } })
  assert.equal(result?.structuredContent?.ok, true, 'identity.set refused: ' + json(result))
}

/** The nodes of `view` (or of its header for 'header'). */
export const seatNodes = (view, seat) => {
  if (seat === 'fish') return findAll(view.tree(), () => true)
  const [header] = byTag(view.tree(), 'header')
  return header ? subtreeOf(header) : []
}
export const hasFish = (nodes) => nodes.some((n) => n.tag === 'path' && n.props?.d === FISH.body)
export const glyphNodes = (nodes, d = DRAWN.d) => nodes.filter((n) => n.tag === 'path' && n.props?.d === d)
/** Every string prop value under `nodes`, lower-cased (where colours and styles show). */
export const textValues = (nodes) => nodes.flatMap((n) => Object.values(n.props ?? {}).flatMap((v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' && !Array.isArray(v) && !v.$$typeof ? Object.values(v).filter((x) => typeof x === 'string') : []))).map((v) => v.toLowerCase())
export const anyHex = (nodes, hexes) => { const values = textValues(nodes); return hexes.some((h) => values.some((v) => v.includes(h))) }
export const allPaletteHexes = Object.values(DRAWN.palette).flatMap((tones) => tones.slice(1))
/**
 * Whether a node other than the glyph's own shapes carries palette colour `color` (its surface hex inline, or its
 * key in a class / attribute: the page may paint the tile from a stylesheet, which the scripted page cannot resolve).
 */
export const tileOf = (nodes, color) => nodes.filter((n) => !(n.tag === 'path' && n.props?.d === DRAWN.d)).some((n) => { const v = textValues([n]); return v.some((x) => DRAWN.surface.some((i) => x.includes(DRAWN.palette[color][i])) || x.split(/[^a-z0-9]+/).includes(color)) })
export const anyColour = (nodes) => Object.keys(DRAWN.palette).some((c) => tileOf(nodes, c))

export async function mountSeat(page, seat) {
  if (seat === 'fish') return mountHostedFish(page)
  const view = await mountMain(page)
  assert.ok(await page.waitFor(() => byTag(view.tree(), 'header').length > 0), 'no window header')
  return view
}
/** Waits until the seat draws the fish (`want` 'fish') or the glyph (`want` 'icon'), the other absent. */
export async function expectSeat(page, view, seat, want, d = DRAWN.d) {
  const ok = await page.waitFor(() => { const nodes = seatNodes(view, seat); return want === 'fish' ? hasFish(nodes) && glyphNodes(nodes, d).length === 0 : glyphNodes(nodes, d).length > 0 && !hasFish(nodes) })
  const nodes = seatNodes(view, seat)
  assert.ok(ok, `${seat}: expected the ${want}; fish ${hasFish(nodes)}, glyph ${glyphNodes(nodes, d).length}`)
  return nodes
}

/** No forbidden node or attribute, no hostile marker, anywhere on the page. */
export function assertNothingHostile(page) {
  const nodes = findAll(page.tree(), () => true)
  const svgish = nodes.filter((n) => typeof n.tag === 'string')
  assert.deepEqual(svgish.filter((n) => DRAWN.forbiddenTags.includes(n.tag.toLowerCase())).map((n) => n.tag), [], 'a forbidden node was created')
  const inSvg = byTag(page.tree(), TAG.svg).flatMap(subtreeOf).filter((n) => typeof n !== 'string')
  assert.deepEqual(inSvg.filter((n) => typeof n.tag === 'string' && DRAWN.forbiddenInSvg.includes(n.tag.toLowerCase())).map((n) => n.tag), [], 'a forbidden node was created in an svg')
  for (const n of inSvg) {
    for (const [name, value] of Object.entries(n.props ?? {})) {
      if (name === 'children') continue
      assert.ok(!/^on/i.test(name), `<${n.tag}> in an svg carries ${name}`)
      assert.ok(!DRAWN.forbiddenAttrs.includes(name), `<${n.tag}> in an svg carries ${name}`)
    }
  }
  assert.ok(!textValues(nodes).some((v) => v.includes(DRAWN.marker)), 'an injected value reached the page')
  assert.ok(!nodes.some((n) => n.props && Object.hasOwn(n.props, 'dangerouslySetInnerHTML')), 'HTML was injected')
}

/**
 * A page whose snapshots (stream frames and the state route) are rewritten by `tamper(state)`: the scripted page's
 * EventSource is wrapped before the client loads (openPage `prepare`) and the state route answer through interceptFetch.
 */
export function tamperedPage(tamper) {
  const rewrite = (text) => { try { const v = JSON.parse(text); return JSON.stringify(v && v.state ? { ...v, state: tamper(v.state) } : tamper(v)) } catch { return text } }
  return {
    prepare(sandbox) {
      const Base = sandbox.sandbox.EventSource
      class Tampered extends Base { emit(type, event) { return super.emit(type, type === 'message' ? { ...event, data: rewrite(event.data) } : event) } }
      sandbox.sandbox.EventSource = sandbox.window.EventSource = Tampered
    },
    async interceptFetch(pathname, _signal, send) {
      const response = await send()
      if (pathname !== routePathOf('state')) return response
      return new Response(rewrite(await response.text()), { status: response.status, headers: response.headers })
    },
  }
}

export const SEATS = Object.freeze(['fish', 'header'])

const M = DRAWN.marker
const withShape = (shape) => iconOf({}, { shapes: [glyph(), shape] })
/** [label, icon] the connector never publishes: the page's own whitelist refuses each. */
export const BAD_ICONS = Object.freeze([
  ['a script shape', withShape({ tag: 'script', attrs: { d: M } })],
  ['a foreignObject shape', withShape({ tag: 'foreignObject', attrs: { width: '24', height: '24', fill: 'none', stroke: 'none' } })],
  ['a style shape', withShape({ tag: 'style', attrs: { fill: 'none', stroke: 'none', d: M } })],
  ['an onload attribute', withShape({ tag: 'path', attrs: { ...glyph().attrs, onload: M + '()' } })],
  ['an onclick attribute', withShape({ tag: 'path', attrs: { ...glyph().attrs, onclick: M + '()' } })],
  ['an href attribute', withShape({ tag: 'path', attrs: { ...glyph().attrs, href: 'javascript:' + M } })],
  ['an xlink:href attribute', withShape({ tag: 'path', attrs: { ...glyph().attrs, 'xlink:href': 'javascript:' + M } })],
  ['a style attribute', withShape({ tag: 'path', attrs: { ...glyph().attrs, style: 'fill:url(' + M + ')' } })],
  ['d breaking out of the attribute', withShape({ tag: 'path', attrs: { ...glyph().attrs, d: 'M0 0"/><script>' + M + '</script>' } })],
  ['fill url(...)', withShape({ tag: 'path', attrs: { ...glyph().attrs, fill: 'url(#' + M + ')' } })],
  ['a not-square viewBox', iconOf({}, { viewBox: [0, 0, 24, 12] })],
  ['a viewBox side 513', iconOf({}, { viewBox: [0, 0, 513, 513] })],
  ['no shapes', iconOf({}, { shapes: [] })],
  ['drawnIcon a string', iconOf({ drawnIcon: '<svg onload="' + M + '"></svg>' })],
  ['the entry a string', '<svg><script>' + M + '</script></svg>'],
])
