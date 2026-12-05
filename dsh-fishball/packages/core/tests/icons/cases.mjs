/**
 * Package-icon rows: fishball-core (the family reference) and every member it bundles declare a
 * manifest icon the current DSH's own reader accepts, that ships, is a valid self-contained SVG, shows
 * on light and dark themes in an <img>, keeps the ICON-SET base with a glyph of its own and differs
 * from every other one's; their library declares none (constants.mjs quotes the requirement).
 *
 * Techniques:
 * - Equivalence Partitioning over the packages (PI-EP-01…06): each subject is one partition of every
 *   per-icon rule; PI-EP-06 pairwise;
 * - Decision tables: package kind × icon (PI-DT-01: a plugin declares one, a library declares none
 *   and DSH reads none); the self-contained rule over synthetic SVGs (PI-DT-02, the oracle's own
 *   check); the visibility measure over controls (PI-DT-03);
 * - Boundary values on DSH's 256 KiB limit through DSH's reader (PI-BVA-01: max - 1, max, max + 1);
 * - State: an <img> under the light and the dark scheme (PI-RENDER-01), each a fresh tab;
 * - Consistency (PI-CONSIST): the reference draws the ICON-SET base and badge, every member keeps the
 *   reference's base and draws its own glyph; the glyph rule's own partitions.
 *
 * Not here: fishball-ui's icon (core's nested package, never loaded by core's tests).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import { BROWSER, chromeBinary, stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { CORE, LIBRARY, MEMBERS } from '../support/members.mjs'
import { packedFiles } from '../support/pack.mjs'
import { GLYPH_ORACLE, ID, LINT, RENDER, RULE, SIZE, SVG, VISIBLE } from './constants.mjs'
import { baseOf, containmentProblems, drawingOf, glyphPaths, glyphProblems, iconMismatch, parseXml, rootProblems } from './document.mjs'
import { IconMetaFixture, dataUrl, filesName, iconOf, readIcon, renderIcon, showsIcon } from './observe.mjs'

const json = (v) => JSON.stringify(v)
const temps = new TempDirsHelper()
/** The packages whose icons are core's concern: core itself (the reference) and the members it bundles. */
const SUBJECTS = Object.freeze([CORE, ...MEMBERS])
/** DSH reads from one root linking the subjects and their library. */
const meta = new IconMetaFixture([...SUBJECTS, LIBRARY], temps)
const label = (pkg) => (pkg === CORE ? pkg.name + ' (reference)' : pkg.name)
const glyphSvg = (paths) => `<svg xmlns="${SVG.namespace}">${paths === null ? '' : `<g>${paths}</g>`}</svg>`

/** A rendered row: skipped, saying so, where no Chromium exists. */
async function rendered(t, scheme, src) {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return null }
  return renderIcon(scheme, src)
}

function registerSubject(pkg) {
  caseTest(ID.manifest, label(pkg), `${pkg.name}: package.json icon is a relative .svg path with no scheme, a regular file inside the package after realpath`, () => {
    const { declared, file } = iconOf(pkg)
    assert.equal(typeof declared, 'string', pkg.name + ': no manifest icon (' + json(declared) + ')')
    assert.notEqual(declared.trim(), '', 'an empty icon')
    assert.doesNotMatch(declared, RULE.scheme, 'a URL, not a relative path')
    assert.ok(!declared.startsWith(RULE.slash), 'an absolute path')
    assert.ok(declared.toLowerCase().endsWith(RULE.extension), 'not an .svg file: ' + declared)
    assert.ok(fs.statSync(file, { throwIfNoEntry: false })?.isFile(), file + ' is not a regular file')
    assert.ok(fs.realpathSync(file).startsWith(pkg.dir + path.sep), 'the icon leaves the package: ' + fs.realpathSync(file))
  })
  caseTest(ID.shipped, label(pkg), `${pkg.name}: its "files" names the icon and npm pack --dry-run ships it`, async () => {
    const { rel } = iconOf(pkg)
    assert.ok(rel, pkg.name + ' declares no icon')
    assert.ok(filesName(pkg.manifest()[RULE.files], rel), rel + ' is not in files: ' + json(pkg.manifest()[RULE.files]))
    assert.ok((await packedFiles(pkg.dir)).includes(rel), 'npm pack does not ship ' + rel)
  })
  caseTest(ID.meta, label(pkg), `DSH's readPluginMeta(${pkg.name}) → no error, a data:image/svg+xml;base64 icon whose bytes are the shipped file, ≤ 256 KiB`, async () => {
    const read = await meta.read(pkg)
    assert.equal(read?.error, undefined, pkg.name + ': DSH reported ' + read?.error)
    assert.equal(typeof read?.icon, 'string', pkg.name + ': DSH read no icon')
    assert.ok(read.icon.startsWith(RULE.dataPrefix), 'not an SVG data URL')
    const bytes = Buffer.from(read.icon.slice(RULE.dataPrefix.length), 'base64')
    assert.ok(bytes.length > 0 && bytes.length <= RULE.maxBytes, bytes.length + ' bytes')
    assert.ok(bytes.equals(fs.readFileSync(iconOf(pkg).file)), "DSH's icon is not the declared file")
  })
  caseTest(ID.svg, label(pkg), `${pkg.name}: the icon is well-formed XML with one <svg> root in the SVG namespace and a viewBox of four numbers, positive width and height`, () => {
    assert.deepEqual(rootProblems(readIcon(pkg).svg), [])
  })
  caseTest(ID.contained, label(pkg), `${pkg.name}: the icon is self-contained for an <img>: no currentColor, no <script> or on* handler, no href / url() / @import leaving the document`, () => {
    const { svg, text } = readIcon(pkg)
    assert.deepEqual(containmentProblems(svg, text), [])
  })
  for (const scheme of RENDER.schemes) {
    caseTest(ID.render, label(pkg) + ' ' + scheme, `${pkg.name}: DSH's data URL decodes in an <img> under the ${scheme} scheme and draws visible pixels against the page`, async (t) => {
      const read = await meta.read(pkg)
      assert.equal(typeof read?.icon, 'string', pkg.name + ': DSH read no icon')
      const r = await rendered(t, scheme, read.icon)
      if (!r) return
      assert.ok(r.decoded, pkg.name + ': the <img> did not decode: ' + r.error)
      assert.ok(showsIcon(r), `${pkg.name}: nothing visible on the ${scheme} background ${r.background}`)
    })
  }
}

export function registerPackageIconCases() {
  after(async () => { try { await stopBrowser() } finally { temps.removeAll() } })
  for (const pkg of SUBJECTS) registerSubject(pkg)

  caseTest(ID.family, label(CORE), `${CORE.name}: draws the ICON-SET base (tile, fish, ring, chip, glyph frame) in order and its own glyph`, () => {
    const { svg } = readIcon(CORE)
    assert.deepEqual(iconMismatch(svg), [], 'base and badge')
    assert.deepEqual(glyphProblems(svg), [], 'its own glyph')
  })
  for (const m of MEMBERS) {
    caseTest(ID.family, m.name, `${m.name}: keeps the family base of ${CORE.name}'s icon (tile, fish, ring, chip, glyph frame) and draws its own glyph`, () => {
      const { svg } = readIcon(m)
      assert.deepEqual(baseOf(svg), baseOf(readIcon(CORE).svg), "the base or the glyph frame differs from the reference's")
      assert.deepEqual(glyphProblems(svg), [], 'its own glyph')
    })
  }
  caseTest(ID.family, 'glyph oracle', 'the glyph rule refuses a badge with no glyph path or one whose data is missing or blank, and accepts drawn path data', () => {
    assert.deepEqual(GLYPH_ORACLE.map((row) => glyphProblems(parseXml(glyphSvg(row.paths))).length === 0), GLYPH_ORACLE.map((row) => row.drawn))
  })

  caseTest(ID.distinct, 'all icons', `the icons of ${SUBJECTS.map((p) => p.name).join(', ')} are pairwise different drawings and glyphs`, () => {
    const drawn = SUBJECTS.map((p) => ({ name: p.name, drawing: drawingOf(readIcon(p).svg), glyph: json(glyphPaths(readIcon(p).svg)) }))
    const same = drawn.flatMap((a, i) => drawn.slice(i + 1).flatMap((b) => {
      if (a.drawing === b.drawing) return [a.name + ' = ' + b.name + ' (drawing)']
      return a.glyph === b.glyph ? [a.name + ' = ' + b.name + ' (glyph)'] : []
    }))
    assert.deepEqual(same, [])
  })

  // Decision table, package kind × icon: rule 1 plugin → declares one (the rows above); rule 2 library → none.
  caseTest(ID.library, 'rule 2 ' + LIBRARY.name, `${LIBRARY.name} (a library, no dsh field) declares no icon, and DSH reads none for it`, async () => {
    const manifest = LIBRARY.manifest()
    assert.equal(manifest.dsh, undefined, LIBRARY.name + ' is not a library: it has a dsh field')
    assert.equal(manifest[RULE.field], undefined, LIBRARY.name + ' declares an icon')
    const read = await meta.read(LIBRARY)
    assert.equal(read?.error, undefined, 'DSH reported ' + read?.error)
    assert.equal(read?.icon, undefined, 'DSH read an icon')
  })
  for (const r of SIZE.rows) {
    caseTest(ID.size, r.partition, `DSH's readPluginMeta of a synthetic plugin whose icon is ${r.bytes} bytes → ${r.accepted ? 'its data URL' : 'an error and no icon'}`, async () => {
      const { meta: read, content } = await meta.ofSize(r.bytes)
      if (r.accepted) {
        assert.equal(read?.error, undefined, 'DSH reported ' + read?.error)
        assert.equal(read?.icon, dataUrl(content))
      } else {
        assert.equal(read?.icon, undefined, 'DSH read an oversize icon')
        assert.match(String(read?.error), SIZE.refusal)
      }
    })
  }

  caseTest(ID.lint, 'active-content', 'containment oracle distinguishes embedded content from active or external content', () => {
    const mismatches = LINT.filter(({ svg, flagged }) => (containmentProblems(parseXml(svg), svg).length > 0) !== flagged)
    assert.deepEqual(mismatches.map(({ partition }) => partition), [])
  })
  for (const c of VISIBLE) {
    for (const scheme of RENDER.schemes) {
      caseTest(ID.visible, `${c.partition} ${scheme}`, `oracle: a ${c.partition} reads as ${c[scheme] ? 'visible' : 'invisible'} on the ${scheme} background`, async (t) => {
        const r = await rendered(t, scheme, dataUrl(c.svg))
        if (!r) return
        assert.ok(r.decoded, r.error)
        assert.equal(showsIcon(r), c[scheme], 'visible on ' + r.background)
      })
    }
  }
}
