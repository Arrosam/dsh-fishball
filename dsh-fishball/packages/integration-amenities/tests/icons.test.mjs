/**
 * The package-icon family across packages (integration rows the fishball-amenities port left out,
 * port-amenities-mapping.tsv): fishball-core's icon is the family reference and passes the same rules
 * as the amenities' (PI-EP-01…05, PI-RENDER-01: a guard that the rules themselves are right on an icon
 * that predates them), every amenity keeps that reference's base exactly and draws its own glyph
 * (PI-CONSIST), and fishball-core's and fishball-ui's icons differ from each other and from every
 * amenity's (PI-EP-06). The per-amenity rows, the amenity-only pairs and the oracles' BVA rows are
 * fishball-amenities' own.
 *
 * Techniques: EP (the reference is one more partition of every per-icon rule; PI-EP-06 pairwise),
 * state (light and dark scheme), consistency (base equality with the reference); the glyph and asset
 * oracles pin their own partitions. Level: unit (manifests and SVGs), integration (DSH's
 * readPluginMeta, npm pack --dry-run), system (a real Chromium decoding DSH's data URL).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import { BROWSER, chromeBinary, stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { ID, RENDER, RULE, SVG } from './icons/constants.mjs'
import { baseOf, containmentProblems, drawingOf, glyphPaths, glyphProblems, parseXml, rootProblems } from './icons/document.mjs'
import { FamilyIcons, IconMetaFixture, filesName, iconOf, renderIcon, showsIcon } from './icons/observe.mjs'
import { packedFiles } from './support/pack.mjs'
import { PKG, REFERENCE, SUBJECTS } from './support/packages.mjs'

const json = (v) => JSON.stringify(v)
const temps = new TempDirsHelper()
const icons = new FamilyIcons()
/** DSH reads from one root linking the reference and the subjects (and the library they bundle). */
const meta = new IconMetaFixture([REFERENCE, ...SUBJECTS, PKG.shared], temps)
/** Only this suite sees core's and fishball-ui's icons, so PI-EP-06 compares every pair holding one of them. */
const ANCHORS = Object.freeze([REFERENCE, PKG.ui])
const DRAWN = Object.freeze([...ANCHORS, ...SUBJECTS])
const REF_LABEL = REFERENCE.name + ' (reference)'

/** The glyph rule's partitions: no glyph group, no path, missing / empty / blank data, drawn data (alone and beside a blank one). */
const GLYPH_ORACLE = Object.freeze([
  { paths: null, drawn: false },
  { paths: '', drawn: false },
  { paths: '<path/>', drawn: false },
  { paths: '<path d=""/>', drawn: false },
  { paths: '<path d=" "/>', drawn: false },
  { paths: '<path d="M1 1H2"/><path d=""/>', drawn: false },
  { paths: '<path d="M1 1H2"/>', drawn: true },
].map(Object.freeze))
const glyphSvg = (paths) => `<svg xmlns="${SVG.namespace}">${paths === null ? '' : `<g>${paths}</g>`}</svg>`
/** A package with both a manifest icon and a family asset, never read: only its file is chosen. */
const ASSET_ORACLE = Object.freeze({ name: 'asset-oracle', dir: '/package', manifest: Object.freeze({ [RULE.field]: 'manifest.svg' }), asset: 'asset.svg' })

after(async () => { try { await stopBrowser() } finally { temps.removeAll() } })

const pkg = REFERENCE
caseTest(ID.manifest, REF_LABEL, `${pkg.name}: package.json icon is a relative .svg path with no scheme, a regular file inside the package after realpath`, () => {
  const { declared, file } = iconOf(pkg)
  assert.equal(typeof declared, 'string', pkg.name + ': no manifest icon (' + json(declared) + ')')
  assert.notEqual(declared.trim(), '', 'an empty icon')
  assert.doesNotMatch(declared, RULE.scheme, 'a URL, not a relative path')
  assert.ok(!declared.startsWith(RULE.slash), 'an absolute path')
  assert.ok(declared.toLowerCase().endsWith(RULE.extension), 'not an .svg file: ' + declared)
  assert.ok(fs.statSync(file, { throwIfNoEntry: false })?.isFile(), file + ' is not a regular file')
  assert.ok(fs.realpathSync(file).startsWith(pkg.dir + path.sep), 'the icon leaves the package: ' + fs.realpathSync(file))
})
caseTest(ID.shipped, REF_LABEL, `${pkg.name}: its "files" names the icon and npm pack --dry-run ships it`, async () => {
  const { rel } = iconOf(pkg)
  assert.ok(rel, pkg.name + ' declares no icon')
  assert.ok(filesName(pkg.manifest[RULE.files], rel), rel + ' is not in files: ' + json(pkg.manifest[RULE.files]))
  assert.ok((await packedFiles(pkg.dir)).includes(rel), 'npm pack does not ship ' + rel)
})
caseTest(ID.meta, REF_LABEL, `DSH's readPluginMeta(${pkg.name}) → no error, a data:image/svg+xml;base64 icon whose bytes are the shipped file, ≤ 256 KiB`, async () => {
  const read = await meta.read(pkg)
  assert.equal(read?.error, undefined, pkg.name + ': DSH reported ' + read?.error)
  assert.equal(typeof read?.icon, 'string', pkg.name + ': DSH read no icon')
  assert.ok(read.icon.startsWith(RULE.dataPrefix), 'not an SVG data URL')
  const bytes = Buffer.from(read.icon.slice(RULE.dataPrefix.length), 'base64')
  assert.ok(bytes.length > 0 && bytes.length <= RULE.maxBytes, bytes.length + ' bytes')
  assert.ok(bytes.equals(fs.readFileSync(iconOf(pkg).file)), "DSH's icon is not the declared file")
})
caseTest(ID.svg, REF_LABEL, `${pkg.name}: the icon is well-formed XML with one <svg> root in the SVG namespace and a viewBox of four numbers, positive width and height`, () => {
  assert.deepEqual(rootProblems(icons.read(pkg).svg), [])
})
caseTest(ID.contained, REF_LABEL, `${pkg.name}: the icon is self-contained for an <img>: no currentColor, no <script> or on* handler, no href / url() / @import leaving the document`, () => {
  const { svg, text } = icons.read(pkg)
  assert.deepEqual(containmentProblems(svg, text), [])
})
for (const scheme of RENDER.schemes) {
  caseTest(ID.render, REF_LABEL + ' ' + scheme, `${pkg.name}: DSH's data URL decodes in an <img> under the ${scheme} scheme and draws pixels at ≥ ${RENDER.minContrast}:1 against the page`, async (t) => {
    const read = await meta.read(pkg)
    assert.equal(typeof read?.icon, 'string', pkg.name + ': DSH read no icon')
    if (!chromeBinary()) return t.skip(BROWSER.skipNoChrome)
    const r = await renderIcon(scheme, read.icon)
    assert.ok(r.decoded, pkg.name + ': the <img> did not decode: ' + r.error)
    assert.ok(showsIcon(r), `${pkg.name}: nothing visible on the ${scheme} background ${r.background}`)
  })
}

for (const subject of SUBJECTS) {
  caseTest(ID.family, subject.name, `${subject.name}: keeps the family base of ${REFERENCE.name}'s icon (tile, fish, ring, chip, glyph frame) and draws its own glyph`, () => {
    const { svg } = icons.read(subject)
    assert.deepEqual(baseOf(svg), baseOf(icons.read(REFERENCE).svg), "the base or the glyph frame differs from the reference's")
    assert.deepEqual(glyphProblems(svg), [], 'its own glyph')
  })
}
caseTest(ID.family, 'glyph oracle', 'the glyph rule refuses a badge with no glyph path or one whose data is missing or blank, and accepts drawn path data', () => {
  assert.deepEqual(GLYPH_ORACLE.map((row) => glyphProblems(parseXml(glyphSvg(row.paths))).length === 0), GLYPH_ORACLE.map((row) => row.drawn))
})

caseTest(ID.distinct, 'all icons', `the icons of ${ANCHORS.map((p) => p.name).join(' and ')} each draw a glyph and differ, in drawing and glyph, from each other and from ${SUBJECTS.map((p) => p.name).join(', ')}`, () => {
  const drawn = DRAWN.map((p) => ({ name: p.name, svg: icons.read(p).svg }))
  // An empty glyph is trivially "different" from a drawn one, so every icon must draw one first.
  assert.deepEqual(drawn.flatMap((d) => glyphProblems(d.svg).map((problem) => d.name + ': ' + problem)), [])
  const signed = drawn.map((d) => ({ name: d.name, drawing: drawingOf(d.svg), glyph: json(glyphPaths(d.svg)) }))
  const same = signed.slice(0, ANCHORS.length).flatMap((a, i) => signed.slice(i + 1).flatMap((b) => {
    if (a.drawing === b.drawing) return [a.name + ' = ' + b.name + ' (drawing)']
    return a.glyph === b.glyph ? [a.name + ' = ' + b.name + ' (glyph)'] : []
  }))
  assert.deepEqual(same, [])
})
caseTest(ID.distinct, 'asset oracle', 'a package the family names an asset for is drawn from that asset, even beside a manifest icon; any other from its manifest icon', () => {
  assert.equal(icons.fileOf(ASSET_ORACLE), path.join(ASSET_ORACLE.dir, ASSET_ORACLE.asset))
  assert.equal(icons.fileOf({ ...ASSET_ORACLE, asset: undefined }), path.join(ASSET_ORACLE.dir, ASSET_ORACLE.manifest[RULE.field]))
})
