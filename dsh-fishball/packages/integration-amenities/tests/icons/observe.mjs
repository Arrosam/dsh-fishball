/**
 * Observation layer of the family icon rows: manifests, the SVG files, the current DSH's own
 * readPluginMeta and the icon drawn by a real <img> in Chromium. Black box: no package module is
 * loaded; DSH reads the packages through throwaway node_modules links, so nothing in the checkout is
 * written. Packages are the catalogue records of support/packages.mjs (`{name, dir, manifest}`).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { attachTab, sharedBrowser } from 'fishball-test-helpers/browser'
import { importDsh } from 'fishball-test-helpers/dsh'
import { contrast, parseColour } from 'fishball-test-helpers/wcag'
import { RENDER, READER, RULE, TEMP } from './constants.mjs'
import { parseXml } from './document.mjs'

const posix = (p) => p.split(path.sep).join('/')

/** The declared icon, its package-relative POSIX path and its absolute file (undefined when none is declared). */
export function iconOf(pkg) {
  const declared = pkg.manifest[RULE.field]
  if (typeof declared !== 'string') return { declared }
  const file = path.resolve(pkg.dir, declared)
  return { declared, file, rel: posix(path.relative(pkg.dir, file)) }
}

/** Whether a manifest `files` list names `rel`: the file, a folder holding it, or a glob matching it (npm's forms). */
export function filesName(files, rel) {
  return (files ?? []).filter((e) => !e.startsWith(RULE.negated)).some((entry) => {
    const bare = entry.startsWith(RULE.dotSlash) ? entry.slice(RULE.dotSlash.length) : entry
    const folder = bare.replace(/\/+$/u, '')
    return bare === rel || rel.startsWith(folder + RULE.slash) || path.posix.matchesGlob(rel, bare) || path.posix.matchesGlob(rel, folder + RULE.anyBelow)
  })
}

/** Each package's icon document (`{text, svg}`), read and parsed once: the manifest icon's file. */
export class IconDocuments {
  #read = new Map()

  fileOf(pkg) { return iconOf(pkg).file }

  read(pkg) {
    if (!this.#read.has(pkg.name)) {
      const file = this.fileOf(pkg)
      assert.ok(file, pkg.name + ' declares no icon')
      const text = fs.readFileSync(file, 'utf8')
      this.#read.set(pkg.name, Object.freeze({ text, svg: parseXml(text) }))
    }
    return this.#read.get(pkg.name)
  }
}

/** The family's drawings: a package the family names an `asset` for (fishball-ui) is drawn from it, a manifest icon notwithstanding. */
export class FamilyIcons extends IconDocuments {
  fileOf(pkg) { return pkg.asset === undefined ? super.fileOf(pkg) : path.join(pkg.dir, pkg.asset) }
}

/**
 * The current DSH's readPluginMeta over one resolution root linking `pkgs` in node_modules, as a
 * profile's install would; the root is made on first read (under `temps`, the suite's cleanup) and
 * each package's metadata is read once.
 */
export class IconMetaFixture {
  #pkgs
  #temps
  #root
  #meta = new Map()

  constructor(pkgs, temps) { this.#pkgs = pkgs; this.#temps = temps }

  #parentUrl() {
    const root = this.#temps.make(TEMP.prefix)
    fs.writeFileSync(path.join(root, RULE.manifest), '{}')
    for (const p of this.#pkgs) {
      const at = path.join(root, TEMP.modules, p.name)
      fs.mkdirSync(path.dirname(at), { recursive: true })
      fs.symlinkSync(p.dir, at)
    }
    return pathToFileURL(path.join(root, RULE.manifest)).href
  }

  read(pkg) {
    if (!this.#meta.has(pkg.name)) {
      this.#root ??= this.#parentUrl()
      this.#meta.set(pkg.name, importDsh(READER.package).then((m) => m.readPluginMeta(pkg.name, this.#root)))
    }
    return this.#meta.get(pkg.name)
  }
}

/** Runs in the page: Canvas behind, the data URL in an <img>, decoded, then drawn over the background on a canvas. */
async function probe(arg) {
  document.documentElement.style.colorScheme = arg.colorScheme
  document.body.style.background = arg.background
  const background = getComputedStyle(document.body).backgroundColor
  const img = new Image()
  img.src = arg.src
  document.body.append(img)
  try { await img.decode() } catch (error) { return { decoded: false, error: String(error), background } }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = arg.px
  const g = canvas.getContext('2d')
  g.fillStyle = background
  g.fillRect(0, 0, arg.px, arg.px)
  g.drawImage(img, 0, 0, arg.px, arg.px)
  return { decoded: true, background, pixels: Array.from(g.getImageData(0, 0, arg.px, arg.px).data) }
}

/** The icon at `src` (a data URL) as an <img> in a fresh blank tab of the shared Chromium whose prefers-color-scheme is `scheme`; see probe. */
export async function renderIcon(scheme, src) {
  const { devtools } = await sharedBrowser()
  const tab = await attachTab(devtools)
  try {
    await tab.resize(RENDER.viewport.width, RENDER.viewport.height)
    await devtools.send('Emulation.setEmulatedMedia', { features: [{ name: RENDER.media, value: scheme }] }, tab.sessionId)
    return await tab.call(probe, { src, colorScheme: RENDER.colorScheme, background: RENDER.background, px: RENDER.canvasPx })
  } finally {
    await tab.close()
  }
}

const unitPixel = (pixels, i) => ({ r: pixels[i] / RENDER.channelMax, g: pixels[i + 1] / RENDER.channelMax, b: pixels[i + 2] / RENDER.channelMax })

/** Whether at least `RENDER.minVisiblePixels` drawn pixels reach RENDER.minContrast against the page background (WCAG 2.1 SC 1.4.11); stops counting there. */
export function showsIcon(result) {
  const bg = parseColour(result.background)
  let n = 0
  for (let i = 0; i < result.pixels.length && n < RENDER.minVisiblePixels; i += RENDER.channels) if (contrast(unitPixel(result.pixels, i), bg) >= RENDER.minContrast) n++
  return n >= RENDER.minVisiblePixels
}
