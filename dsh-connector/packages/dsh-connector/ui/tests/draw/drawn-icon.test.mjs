/**
 * PROJECT-ICON, embed-UI's drawing half (task t_c2c8b057; amenities/taskboard/docs/project-icon.md "Main identity to
 * core and the connector" and "Palette"; host-services/ui.d.ts UiSnapshot.icons / hosted.key). From the requirements:
 * FishballIcon (the hosted sidebar fish) and FrameChrome (the hosted window's header) draw the principal's self-drawn
 * icon when the snapshot has a valid one for hosted.key: with a colour a rounded tile in the palette's surface colour
 * and the glyph in its ink colour (2/3 of the seat), without one the glyph in currentColor and no palette colour;
 * otherwise the fish. Data that is not valid falls back to the fish and never makes script / foreignObject / style
 * nodes, on* / href / style attributes, or HTML.
 *
 * Techniques: a decision table over (icon for hosted.key: none, another principal's, colour, no colour; hosted.key
 * null) × the two seats; a state transition none → set → replaced → cleared over the live stream; EP over invalid data
 * the page receives (a tampered snapshot: the connector never publishes such data, so the page's own whitelist is the
 * one under test). Level: integration in the U-DRAW world (world.mjs): the real UI backend and C-EXT, the real client.
 * Not checked: the exact 2/3 geometry (no layout engine in the scripted page).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FISH } from 'dsh-connector-test-helpers/static/icon-set'
import { mountHostedFish, mountMain, routePathOf, world } from './cases.mjs'
import { BACKEND, FIXTURE, TAG, WAIT } from './constants.mjs'
import { byTag, subtreeOf } from './world.mjs'
import { findAll } from 'dsh-connector-test-helpers/page/react-shim'

/** The contract's palette ("Palette": [seed, lightSurface, lightInk, darkSurface, darkInk]) and fixture drawings. */
const DRAWN = Object.freeze({
  tool: BACKEND.tools.identity,
  palette: Object.freeze({
    mint: Object.freeze(['#009579', '#c9f2e6', '#006452', '#123f38', '#7fe4c6']),
    blue: Object.freeze(['#3974ed', '#d8e7ff', '#2253b6', '#1d375e', '#a7caff']),
    amber: Object.freeze(['#d78017', '#ffebca', '#924700', '#513519', '#ffce82']),
    violet: Object.freeze(['#8756cb', '#eddefd', '#7136af', '#412858', '#dcb3ff']),
  }),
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

const draw = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)
const json = (value) => JSON.stringify(value)
const glyph = (d = DRAWN.d) => ({ tag: 'path', attrs: { d, fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' } })
const iconOf = (over = {}, drawn = {}) => ({ drawnIcon: { viewBox: [0, 0, 24, 24], shapes: [glyph()], ...drawn }, iconColor: 'blue', revision: 1, ...over })
const hostedOf = (key) => ({ show: true, url: null, name: null, key })

/** identity.set through C-EXT by `principal` (the real tool; call.principal.key selects the entry). */
async function setIcon(w, principal, icon) {
  const result = await w.registry.call(w.publicName(DRAWN.tool), { icon }, { principal: { key: principal.key, name: principal.name } })
  assert.equal(result?.structuredContent?.ok, true, 'identity.set refused: ' + json(result))
}

/** The nodes of `view` (or of its header for 'header'). */
const seatNodes = (view, seat) => {
  if (seat === 'fish') return findAll(view.tree(), () => true)
  const [header] = byTag(view.tree(), 'header')
  return header ? subtreeOf(header) : []
}
const hasFish = (nodes) => nodes.some((n) => n.tag === 'path' && n.props?.d === FISH.body)
const glyphNodes = (nodes, d = DRAWN.d) => nodes.filter((n) => n.tag === 'path' && n.props?.d === d)
/** Every string prop value under `nodes`, lower-cased (where colours and styles show). */
const textValues = (nodes) => nodes.flatMap((n) => Object.values(n.props ?? {}).flatMap((v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' && !Array.isArray(v) && !v.$$typeof ? Object.values(v).filter((x) => typeof x === 'string') : []))).map((v) => v.toLowerCase())
const anyHex = (nodes, hexes) => { const values = textValues(nodes); return hexes.some((h) => values.some((v) => v.includes(h))) }
const allPaletteHexes = Object.values(DRAWN.palette).flatMap((tones) => tones.slice(1))
/**
 * Whether a node other than the glyph's own shapes carries palette colour `color` (its surface hex inline, or its
 * key in a class / attribute: the page may paint the tile from a stylesheet, which the scripted page cannot resolve).
 */
const tileOf = (nodes, color) => nodes.filter((n) => !(n.tag === 'path' && n.props?.d === DRAWN.d)).some((n) => { const v = textValues([n]); return v.some((x) => DRAWN.surface.some((i) => x.includes(DRAWN.palette[color][i])) || x.split(/[^a-z0-9]+/).includes(color)) })
const anyColour = (nodes) => Object.keys(DRAWN.palette).some((c) => tileOf(nodes, c))

async function mountSeat(page, seat) {
  if (seat === 'fish') return mountHostedFish(page)
  const view = await mountMain(page)
  assert.ok(await page.waitFor(() => byTag(view.tree(), 'header').length > 0), 'no window header')
  return view
}
/** Waits until the seat draws the fish (`want` 'fish') or the glyph (`want` 'icon'), the other absent. */
async function expectSeat(page, view, seat, want, d = DRAWN.d) {
  const ok = await page.waitFor(() => { const nodes = seatNodes(view, seat); return want === 'fish' ? hasFish(nodes) && glyphNodes(nodes, d).length === 0 : glyphNodes(nodes, d).length > 0 && !hasFish(nodes) })
  const nodes = seatNodes(view, seat)
  assert.ok(ok, `${seat}: expected the ${want}; fish ${hasFish(nodes)}, glyph ${glyphNodes(nodes, d).length}`)
  return nodes
}

/** No forbidden node or attribute, no hostile marker, anywhere on the page. */
function assertNothingHostile(page) {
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
function tamperedPage(tamper) {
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

const SEATS = Object.freeze(['fish', 'header'])

export function registerDrawnIconCases(sdk) {
  // ICON-DRAW-DT: [label, hosted.key, whose icon (null: none), the icon, what the seat draws].
  const RULES = [
    ['no icon', DRAWN.hostedKey, null, null, 'fish'],
    ['an icon of another principal only', DRAWN.hostedKey, FIXTURE.navigator, iconOf(), 'fish'],
    ['hosted.key null', null, FIXTURE.fishball, iconOf(), 'fish'],
    ['the hosted principal\'s icon, colour blue', DRAWN.hostedKey, FIXTURE.fishball, iconOf(), 'icon'],
    ['the hosted principal\'s icon, no colour', DRAWN.hostedKey, FIXTURE.fishball, iconOf({ iconColor: null }), 'icon'],
  ]
  for (const seat of SEATS) {
    for (const [label, key, owner, icon, want] of RULES) {
      draw(sdk, 'ICON-DRAW-DT-02', seat + ': ' + label, `${seat === 'fish' ? 'FishballIcon (hosted sidebar fish)' : 'FrameChrome (hosted window header)'}: ${label} → the ${want}`, async (t) => {
        const { w, page } = await world(t, sdk, { host: { hosted: hostedOf(key) } })
        if (owner) await setIcon(w, owner, icon)
        const view = await mountSeat(page, seat)
        const nodes = await expectSeat(page, view, seat, want)
        if (want === 'icon') {
          const tones = icon.iconColor ? DRAWN.palette[icon.iconColor] : null
          if (tones) {
            assert.ok(tileOf(nodes, icon.iconColor), 'no tile in the ' + icon.iconColor + ' palette colour: ' + json(textValues(nodes)))
          } else {
            assert.ok(!anyHex(nodes, allPaletteHexes) && !anyColour(nodes), 'a palette colour without iconColor: ' + json(textValues(nodes)))
            const [shape] = glyphNodes(nodes)
            assert.equal(String(shape.props.stroke), 'currentColor', 'the uncoloured glyph is not in currentColor')
          }
        }
        assertNothingHostile(page)
      })
    }
  }

  // Lead's rule (2026-12-20): in the drawers an unknown iconColor reads as no colour (as the taskboard and fishball-ui
  // drawers); the backend refuses it, so the page sees it only from tampered data.
  for (const seat of SEATS) {
    draw(sdk, 'ICON-DRAW-DT-03', seat + ': iconColor not in the palette', `${seat}: the snapshot gives hosted.key an icon whose iconColor is unknown → the glyph without a tile or palette colour; the colour text never reaches the page`, async (t) => {
      const tamper = (state) => ({ ...state, hosted: hostedOf(DRAWN.hostedKey), icons: { [DRAWN.hostedKey]: iconOf({ iconColor: DRAWN.marker }) } })
      const { page } = await world(t, sdk, { host: { hosted: hostedOf(DRAWN.hostedKey) }, page: tamperedPage(tamper) })
      const view = await mountSeat(page, seat)
      const nodes = await expectSeat(page, view, seat, 'icon')
      assert.ok(!anyHex(nodes, allPaletteHexes) && !anyColour(nodes), 'a palette colour for an unknown iconColor: ' + json(textValues(nodes)))
      assertNothingHostile(page)
    })
  }

  for (const seat of SEATS) {
    draw(sdk, 'ICON-DRAW-ST-02', seat, `${seat}: fish → icon set (r1) → replaced (r2, another glyph) → cleared (null) → fish, live over the stream`, async (t) => {
      const { w, page } = await world(t, sdk, { host: { hosted: hostedOf(DRAWN.hostedKey) } })
      const view = await mountSeat(page, seat)
      await expectSeat(page, view, seat, 'fish')
      await setIcon(w, FIXTURE.fishball, iconOf())
      await expectSeat(page, view, seat, 'icon')
      await setIcon(w, FIXTURE.fishball, iconOf({ revision: 2, iconColor: 'mint' }, { shapes: [glyph(DRAWN.d2)] }))
      const nodes = await expectSeat(page, view, seat, 'icon', DRAWN.d2)
      assert.equal(glyphNodes(nodes).length, 0, 'the replaced glyph is still drawn')
      await setIcon(w, FIXTURE.fishball, null)
      await expectSeat(page, view, seat, 'fish', DRAWN.d2)
    })
  }

  // ICON-DRAW-EP-03: invalid data the page receives for hosted.key → the fish, nothing hostile created.
  const M = DRAWN.marker
  const withShape = (shape) => iconOf({}, { shapes: [glyph(), shape] })
  const BAD = [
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
  ]
  for (const seat of SEATS) {
    for (const [label, bad] of BAD) {
      draw(sdk, 'ICON-DRAW-EP-03', seat + ': ' + label, `${seat}: the snapshot gives hosted.key ${label} → the fish; no script/foreignObject/style node, no on*/href/style attribute, no injected text`, async (t) => {
        const tamper = (state) => ({ ...state, hosted: hostedOf(DRAWN.hostedKey), icons: { [DRAWN.hostedKey]: bad } })
        const { page } = await world(t, sdk, { host: { hosted: hostedOf(DRAWN.hostedKey) }, page: tamperedPage(tamper) })
        const view = await mountSeat(page, seat)
        await page.waitFor(() => false, WAIT.quietMs)
        assertNothingHostile(page)
        await expectSeat(page, view, seat, 'fish')
      })
    }
  }
}

forEachVersion((version) => {
  registerDrawnIconCases(version)
})