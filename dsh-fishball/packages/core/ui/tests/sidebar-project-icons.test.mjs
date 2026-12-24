/**
 * Sidebar Project tree: the row icon (the owner-approved requirement 6, relayed by the lead on 2026-12-21, with the
 * lead's DOM contract correction: the preset key sits on the icon wrapper, the tile carries its colour key). Black-box
 * rows over ./support/tree-page.mjs (the real fishball-page client in LITE's Chromium on DSH's real sidebar frame);
 * fishball-page/client.js is not read. Fixtures and hostile payloads are the project-icon rows' own
 * (./project-icon/constants.mjs); the palette inks are the contract's (amenities/taskboard/docs/project-icon.md).
 *
 * Techniques:
 * - decision table: drawnIcon (valid / none / invalid) x iconColor (palette key / none / not a key) -> drawn-color
 *   (20px tile, glyph in the palette ink) | drawn (16px glyph, no tile) | color (20px tile, preset glyph at 2/3) |
 *   preset (16px glyph);
 * - EP: preset keys (six, unknown, missing, not a string); colour keys (four, unknown, upper case, empty, null,
 *   number); hostile drawn icons (every MALICIOUS payload, with and without a colour); light and dark inks; rail;
 * - state transitions: preset -> drawn-color -> another colour -> drawn -> changed shapes -> colour only -> cleared;
 *   the regression: clearing drawnIcon and iconColor (null or absent) falls back to the preset glyph.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { stopFrameEnvironment } from './package/narrow-frame.mjs'
import { COLORS, ICON, INJECTED, MALICIOUS } from './project-icon/constants.mjs'
import { TREE, forest, hexChannels, node, pid, channels, treePage } from './support/tree-page.mjs'

after(stopFrameEnvironment)

const C = TREE.combo
const show = (v) => JSON.stringify(v)
/** The requirement's sizes (px): tile 20, glyph 16, a glyph on a tile 2/3 of the tile; layout tolerance. */
const SIZE = Object.freeze({ tile: 20, mainTile: 26, glyph: 16, onTile: 20 * 2 / 3, epsilon: 0.5 })
const PRESETS = Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask'])
const FALLBACK_PRESET = 'folder'
/** The palette's inks (light, dark) by colour key (project-icon.md Palette). */
const INK = Object.freeze({
  light: Object.freeze({ mint: '#006452', blue: '#2253b6', amber: '#924700', violet: '#7136af' }),
  dark: Object.freeze({ mint: '#7fe4c6', blue: '#a7caff', amber: '#ffce82', violet: '#dcb3ff' }),
})
/** The SVG attribute names a drawn shape carries (the contract's whitelist). */
const SHAPE_TAGS = Object.freeze(['path', 'circle', 'rect', 'line', 'polyline', 'polygon'])

async function page(c, projects, options) {
  const p = await treePage(c, projects, options)
  if (!p) c.skip('no Chromium on this machine')
  return p
}
const byKey = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]))
const near = (a, b) => Math.abs(a - b) <= SIZE.epsilon
const square = (rect, side) => Boolean(rect) && near(rect.w, side) && near(rect.h, side)
const sameInk = (colour, hex) => { const got = channels(colour); return Boolean(got) && hexChannels(hex).every((v, i) => Math.abs(v - got[i]) <= 1) }
/** Leaf records keyed by row, each with `fields` over the record (icon fields). */
const leaves = (rows) => forest(rows.map(([key, fields]) => node(key, fields)))

/** The drawn glyph equals the icon's shapes: same tags in order, every stored attribute with its value. */
function assertDrawn(icon, drawnIcon, what) {
  const shapes = icon.shapes.filter((s) => SHAPE_TAGS.includes(s.tag))
  assert.deepEqual(shapes.map((s) => s.tag), drawnIcon.shapes.map((s) => s.tag), what + ' drawn shapes')
  drawnIcon.shapes.forEach((shape, i) => {
    for (const [name, value] of Object.entries(shape.attrs)) assert.equal(shapes[i].attrs[name], value, what + ' shape ' + i + ' ' + name)
  })
  assert.ok(icon.shapes.every((s) => SHAPE_TAGS.includes(s.tag)), what + ' only whitelisted tags: ' + show(icon.shapes.map((s) => s.tag)))
}
/** The four outcomes of requirement 6. */
const EXPECT = Object.freeze({
  drawnColor(icon, drawn, colour, what) {
    assert.equal(icon.combo, C.drawnColor, what + ' combo')
    assert.equal(icon.tile, colour, what + ' tile colour')
    assert.ok(square(icon.tileRect, SIZE.tile), what + ' tile 20px: ' + show(icon.tileRect))
    assert.equal(icon.preset, null, what + ' no preset')
    assertDrawn(icon, drawn, what)
  },
  drawn(icon, drawn, what) {
    assert.equal(icon.combo, C.drawn, what + ' combo')
    assert.equal(icon.tile, null, what + ' no tile')
    assert.ok(square(icon.svgRect, SIZE.glyph), what + ' glyph 16px: ' + show(icon.svgRect))
    assert.equal(icon.preset, null, what + ' no preset')
    assertDrawn(icon, drawn, what)
  },
  color(icon, colour, preset, what) {
    assert.equal(icon.combo, C.color, what + ' combo')
    assert.equal(icon.tile, colour, what + ' tile colour')
    assert.ok(square(icon.tileRect, SIZE.tile), what + ' tile 20px: ' + show(icon.tileRect))
    assert.equal(icon.preset, preset, what + ' preset key')
    assert.ok(square(icon.svgRect, SIZE.onTile), what + ' glyph 2/3 of the tile: ' + show(icon.svgRect))
  },
  preset(icon, preset, what) {
    assert.equal(icon.combo, C.preset, what + ' combo')
    assert.equal(icon.tile, null, what + ' no tile')
    assert.equal(icon.preset, preset, what + ' preset key')
    assert.ok(square(icon.svgRect, SIZE.glyph), what + ' glyph 16px: ' + show(icon.svgRect))
  },
})

caseTest('ICON-DT-01', 'four combinations', 'drawnIcon + iconColor -> 20px palette tile with the drawn glyph in the palette ink; drawnIcon only -> 16px drawn glyph, no tile; iconColor only -> 20px tile with the preset glyph at 2/3; neither -> the 16px preset glyph', async (c) => {
  const colored = ICON.colored('mint', 1)
  const glyph = ICON.glyph(2)
  const ps = leaves([['dc', { ...colored, icon: 'book' }], ['d', { ...glyph, icon: 'book' }], ['col', { iconColor: 'blue', icon: 'rocket' }], ['pre', { icon: 'flask' }]])
  const p = await page(c, ps)
  if (!p) return
  const rows = byKey(await p.rows())
  EXPECT.drawnColor(rows[pid('dc')].icon, colored.drawnIcon, 'mint', 'drawn + colour')
  assert.ok(sameInk(rows[pid('dc')].icon.svgColor, INK.light.mint), 'glyph in the mint ink: ' + rows[pid('dc')].icon.svgColor)
  EXPECT.drawn(rows[pid('d')].icon, glyph.drawnIcon, 'drawn only')
  EXPECT.color(rows[pid('col')].icon, 'blue', 'rocket', 'colour only')
  EXPECT.preset(rows[pid('pre')].icon, 'flask', 'neither')
})

caseTest('ICON-EP-01', 'preset keys', 'the preset glyph key: folder, flag, rocket, book, wrench, flask as given; an unknown key, a missing icon or a non-string falls back to folder; the same keys on a colour tile', async (c) => {
  const rows = [...PRESETS.map((k) => ['p' + k, { icon: k }, k]), ['punknown', { icon: 'banana' }, FALLBACK_PRESET], ['pmissing', { icon: undefined }, FALLBACK_PRESET], ['pnumber', { icon: 5 }, FALLBACK_PRESET]]
  const tiles = rows.map(([k, f, e]) => ['t' + k, { ...f, iconColor: 'amber' }, e])
  const p = await page(c, leaves([...rows, ...tiles].map(([k, f]) => [k, f])))
  if (!p) return
  const seen = byKey(await p.rows())
  for (const [k, , e] of rows) EXPECT.preset(seen[pid(k)].icon, e, k)
  for (const [k, , e] of tiles) EXPECT.color(seen[pid(k)].icon, 'amber', e, k)
})

caseTest('ICON-EP-02', 'colour keys', 'each palette key colours the tile (with and without a drawn glyph; the drawn glyph in that key\u2019s ink); a colour that is not a palette key (red, MINT, empty, null, a number) is no colour', async (c) => {
  const glyph = ICON.glyph(2)
  const good = COLORS.flatMap((k) => [['c' + k, { iconColor: k, icon: 'flag' }], ['dc' + k, { ...glyph, iconColor: k, icon: 'flag' }]])
  const bad = [['red', 'red'], ['upper', 'MINT'], ['empty', ''], ['null', null], ['number', 5]]
  const badRows = bad.flatMap(([k, v]) => [['x' + k, { iconColor: v, icon: 'flag' }], ['dx' + k, { ...glyph, iconColor: v, icon: 'flag' }]])
  const p = await page(c, leaves([...good, ...badRows]))
  if (!p) return
  const seen = byKey(await p.rows())
  for (const k of COLORS) {
    EXPECT.color(seen[pid('c' + k)].icon, k, 'flag', k + ' alone')
    EXPECT.drawnColor(seen[pid('dc' + k)].icon, glyph.drawnIcon, k, k + ' drawn')
    assert.ok(sameInk(seen[pid('dc' + k)].icon.svgColor, INK.light[k]), k + ' ink: ' + seen[pid('dc' + k)].icon.svgColor)
  }
  for (const [k] of bad) {
    EXPECT.preset(seen[pid('x' + k)].icon, 'flag', k + ' alone')
    EXPECT.drawn(seen[pid('dx' + k)].icon, glyph.drawnIcon, k + ' drawn')
  }
})

caseTest('ICON-EP-03', 'hostile drawn icons', 'a drawnIcon outside the whitelist counts as none: with a palette colour the row shows the colour tile with the preset glyph, without one the preset glyph; nothing of the payload reaches the markup', async (c) => {
  const rows = MALICIOUS.flatMap(([, payload], i) => [['m' + i, { ...payload, iconColor: 'mint', icon: 'wrench' }], ['n' + i, { ...payload, iconColor: null, icon: 'wrench' }]])
  const p = await page(c, leaves(rows))
  if (!p) return
  const seen = byKey(await p.rows())
  MALICIOUS.forEach(([label], i) => {
    EXPECT.color(seen[pid('m' + i)].icon, 'mint', 'wrench', label + ' with colour')
    EXPECT.preset(seen[pid('n' + i)].icon, 'wrench', label + ' without colour')
    for (const key of ['m' + i, 'n' + i]) {
      const markup = seen[pid(key)].icon.markup
      for (const marker of Object.values(INJECTED)) assert.ok(!markup.includes(marker), label + ': ' + marker + ' reached the markup')
    }
  })
})

caseTest('ICON-ST-01', 'redraw', 'each change of drawnIcon, iconColor or iconRevision redraws the row at once: preset -> drawn violet -> amber (same revision) -> drawn only (revision 2) -> other shapes (same revision) -> colour only (blue) -> both cleared -> the preset glyph', async (c) => {
  const base = forest([node('a', { icon: 'book' })])[0]
  const p = await page(c, [base])
  if (!p) return
  const icon = async () => (await p.row(pid('a'))).icon
  const set = async (fields) => { await p.deliver([{ ...base, ...fields }]); await p.settle() }
  EXPECT.preset(await icon(), 'book', 'start')
  const violet = ICON.colored('violet', 1)
  await set(violet)
  EXPECT.drawnColor(await icon(), violet.drawnIcon, 'violet', 'drawn violet')
  await set({ ...violet, iconColor: 'amber' })
  EXPECT.drawnColor(await icon(), violet.drawnIcon, 'amber', 'colour changed, same revision')
  const glyph = ICON.glyph(2)
  await set(glyph)
  EXPECT.drawn(await icon(), glyph.drawnIcon, 'drawn only')
  const six = ICON.six(2)
  await set({ ...six, iconColor: null })
  EXPECT.drawn(await icon(), six.drawnIcon, 'other shapes, same revision')
  await set({ drawnIcon: null, iconColor: 'blue', iconRevision: 3 })
  EXPECT.color(await icon(), 'blue', 'book', 'colour only')
  await set({ drawnIcon: null, iconColor: null, iconRevision: 4 })
  EXPECT.preset(await icon(), 'book', 'cleared')
})

for (const [label, cleared] of [['null fields', { drawnIcon: null, iconColor: null }], ['absent fields', {}]]) {
  caseTest('ICON-REG-01', label, 'regression: a row drawn with drawnIcon + iconColor whose next frame clears both (' + label + ') falls back to the 16px preset glyph of its icon key: no tile, no drawn shape', async (c) => {
    const drawn = ICON.colored('mint', 5)
    const base = forest([node('a', { icon: 'wrench' })])[0]
    const p = await page(c, [{ ...base, ...drawn }])
    if (!p) return
    EXPECT.drawnColor((await p.row(pid('a'))).icon, drawn.drawnIcon, 'mint', 'precondition')
    await p.deliver([{ ...base, ...cleared }])
    await p.settle()
    const icon = (await p.row(pid('a'))).icon
    EXPECT.preset(icon, 'wrench', 'after clearing')
    assert.ok(!icon.shapes.some((s) => s.tag === 'circle' && s.attrs.r === drawn.drawnIcon.shapes[0].attrs.r), 'the drawn circle is still drawn')
  })
}

caseTest('ICON-DARK-EP-01', 'dark ink', 'under DSH\u2019s dark palette (body[data-ds-dark-theme]) a drawn glyph on a tile takes the palette\u2019s dark ink', async (c) => {
  const ps = leaves(COLORS.map((k) => ['d' + k, { ...ICON.colored(k, 1) }]))
  const p = await page(c, ps)
  if (!p) return
  await p.call('darkTheme', true)
  const seen = byKey(await p.rows())
  for (const k of COLORS) assert.ok(sameInk(seen[pid('d' + k)].icon.svgColor, INK.dark[k]), k + ' dark ink: ' + seen[pid('d' + k)].icon.svgColor)
})

caseTest('ICON-RAIL-EP-01', 'rail', 'the rail draws the same icon combinations for first-level rows', async (c) => {
  const colored = ICON.colored('violet', 1)
  const glyph = ICON.glyph(2)
  const p = await page(c, leaves([['dc', colored], ['d', glyph], ['col', { iconColor: 'mint', icon: 'flag' }], ['pre', { icon: 'rocket' }]]), { collapsed: true })
  if (!p) return
  const seen = byKey(await p.rows())
  assert.equal((await p.describe()).view, TREE.view.rail, 'precondition: rail')
  assert.equal(seen[pid('dc')].icon.combo, C.drawnColor)
  assert.equal(seen[pid('dc')].icon.tile, 'violet')
  assertDrawn(seen[pid('dc')].icon, colored.drawnIcon, 'rail drawn + colour')
  assert.equal(seen[pid('d')].icon.combo, C.drawn)
  assert.equal(seen[pid('col')].icon.combo, C.color)
  assert.equal(seen[pid('col')].icon.preset, 'flag')
  assert.equal(seen[pid('pre')].icon.combo, C.preset)
  assert.equal(seen[pid('pre')].icon.preset, 'rocket')
})

/** Main's tile and a coloured Project tile as laid out: each tile's and its glyph's box and its row's name start (null in the rail). */
const TILES = (key) => `(() => { const row = (at) => document.querySelector(at); const read = (el) => { const tile = el.querySelector('.fishball-tree-face').querySelector('span'); const box = (n) => { const r = n.getBoundingClientRect(); return { x: r.x - el.getBoundingClientRect().x, w: r.width, h: r.height } }; const name = el.querySelector('.fishball-session-name'); return { tile: box(tile), glyph: box(tile.querySelector('svg')), name: name ? box(name).x : null } }; return { main: read(row('[data-fishball-session-kind=main]')), project: read(row('[data-fishball-project="${key}"]')) } })()`
for (const [view, collapsed, side] of [['wide', false, SIZE.mainTile], ['rail', true, 24]]) {
  caseTest('ICON-MAIN-EP-01', view, view + ': main\u2019s appearance tile is ' + side + 'px with its glyph at 2/3, ' + (collapsed ? 'the size and place of a coloured Project\u2019s' : 'larger than a coloured Project\u2019s (the owner, 2026-12-25)') + ', and both names start at one x', async (c) => {
    const p = await page(c, leaves([['dc', ICON.colored('violet', 1)]]), { collapsed })
    if (!p) return
    await p.appearance({ icon: 'rocket', color: 'blue' })
    const { main, project } = await p.tab.evaluate(TILES(pid('dc')))
    assert.ok(near(main.tile.w, side) && near(main.tile.h, side) && near(main.glyph.w, side * 2 / 3), show(main))
    if (collapsed) for (const part of ['tile', 'glyph']) for (const at of ['x', 'w', 'h']) assert.ok(near(main[part][at], project[part][at]), part + ' ' + at + ': ' + show([main, project]))
    else assert.ok(main.tile.x < project.tile.x && main.tile.x + main.tile.w < main.name, 'the larger tile starts earlier and ends before the name: ' + show([main, project]))
    assert.equal(main.name !== null, view === 'wide')
    assert.ok(main.name === project.name || near(main.name, project.name), 'names: ' + show([main.name, project.name]))
  })
}
