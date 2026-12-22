#!/usr/bin/env node
/**
 * Side-chunk stamps. DSH's client modules (dsh-client-modules `artifactRevision`, the same from
 * 0.2.1-rc.2 to 0.2.2-rc.5) give a package one rev, taken from the stat (mtime, ctime, size) of its
 * `client.js` alone, and serve every package-local `client.<name>.js` beside it only at
 * `?rev=<that rev>`, cached as immutable. A change to a chunk alone keeps its URL, so a browser
 * keeps the old chunk until a hard reload. This is DSH's rule and the chunk URL is DSH's, so the
 * packages work around it: a chunked package's client.js ends with a stamp of its chunks' names and
 * bytes. A chunk change then changes client.js too, so git checkout and npm/pnpm installs rewrite it,
 * and DSH gives every chunk a new rev.
 *
 * The same command first refreshes the generated copies: whole chunks (CLIENT_COPIES) and shared
 * regions of classic modules (REGION_COPIES).
 *
 * `node scripts/client-stamps.mjs` refreshes every stamp in the repository; the test runner refuses
 * to test a package whose stamp is stale (scripts/test.mjs).
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const STAMP = Object.freeze({
  /** dsh-client-modules CLIENT_CHUNK, and the `client.node.*` names its route refuses. */
  chunk: /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/,
  nodeChunk: 'client.node.',
  /** The stamp is the last line of client.js: a comment, so the client's behaviour is unchanged. */
  prefix: '/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): ',
  suffix: ' */',
  eol: '\n',
  hash: 'sha256',
  digestLength: 16,
  /** Frames each chunk's name and bytes so no byte can move across a boundary unnoticed. */
  separator: '\0',
  manifest: 'package.json',
  clientExport: './client',
  /** Test and spike fixtures are not served packages; installed dependencies are not ours. */
  skipped: Object.freeze(['node_modules', 'tests', 'spikes']),
  command: 'node scripts/client-stamps.mjs',
})

const ROOT = path.resolve(import.meta.dirname, '..')
const SETTINGS_CHUNK = 'client.fishball-settings.js'
// The settings kit (docs/design/settings-redesign): authored once in fishball-core, copied into every package
// whose settings page uses it.
const KIT_CHUNK = 'client.settings-kit.js'
const KIT_SOURCE = 'dsh-fishball/packages/core/' + KIT_CHUNK
const kitCopy = (dir, toId) => Object.freeze({ from: KIT_SOURCE, to: dir + '/' + KIT_CHUNK, fromId: 'fishball-core', toId })
// DSH serves only package-local chunks. These shipped copies are checked byte-for-byte, with
// only ModuleLoader's package/chunk identity replaced. There is no runtime cross-package import.
const CLIENT_COPIES = Object.freeze([
  Object.freeze({ from: 'dsh-fishball-instance/packages/dsh-instance/' + SETTINGS_CHUNK,
    to: 'dsh-fishball/packages/core/' + SETTINGS_CHUNK, fromId: 'dsh-instance', toId: 'fishball-core' }),
  // The connector's own "Fishball connector" section in DSH's Settings window uses the same shell.
  Object.freeze({ from: 'dsh-fishball-instance/packages/dsh-instance/' + SETTINGS_CHUNK,
    to: 'dsh-connector/packages/dsh-connector/' + SETTINGS_CHUNK, fromId: 'dsh-instance', toId: 'dsh-agent-connector' }),
  Object.freeze({ from: 'dsh-connector/packages/dsh-connector/client.amenities.js', to: 'client.amenities.js',
    fromId: 'dsh-agent-connector', toId: 'dsh-fishball-bundle' }),
  kitCopy('dsh-connector/packages/dsh-connector', 'dsh-agent-connector'),
  // The root bundle's copy of client.amenities.js draws its cards with the kit too.
  kitCopy('.', 'dsh-fishball-bundle'),
  kitCopy('amenities/heartbeat', 'fishball-heartbeat'),
  kitCopy('amenities/consultant', 'fishball-consultant'),
])

// Who reads the main session's look: the sidebar brand, the page and the settings card, the connector's sidebar entry
// in a connected DSH (docs/design/connected-look), and core, which sends the look there and imports nothing of fishball-ui.
const LOOK_CLIENTS = Object.freeze(['dsh-fishball/packages/core/ui/client.brand.js', 'dsh-fishball/packages/core/ui/fishball-page/client.js',
  'dsh-fishball/packages/core/client.settings.js', 'dsh-connector/packages/dsh-connector/ui/src/client/client.shell.js',
  'dsh-fishball/packages/core/src/main-icon/appearance.js'])

/**
 * Shared regions of classic browser modules, which can import no package module: the text between
 * `// #region <name>` and `// #endregion <name>` in `from` (a plain module that exports the same
 * names for tests) replaces the same region of each `to`, re-indented to the target's marker.
 */
const REGION_COPIES = Object.freeze([
  // A self-drawn icon's whitelist, normalised value and palette tile (task t_c2c8b057).
  Object.freeze({ from: 'dsh-fishball/packages/core/ui/src/drawn-icon.js', region: 'drawn-icon',
    to: LOOK_CLIENTS }),
  // The main session's chosen icon and theme colour (docs/design/main-session-appearance); it reads the region above.
  Object.freeze({ from: 'dsh-fishball/packages/core/ui/src/main-appearance.js', region: 'main-appearance',
    to: LOOK_CLIENTS }),
  // How the page and the brand wait for the settings behind that look; core's settings card has its own form.
  Object.freeze({ from: 'dsh-fishball/packages/core/ui/src/main-appearance.js', region: 'appearance-settings',
    to: Object.freeze(['dsh-fishball/packages/core/ui/client.brand.js', 'dsh-fishball/packages/core/ui/fishball-page/client.js']) }),
])
const REGION = Object.freeze({ start: (name) => '// #region ' + name, end: (name) => '// #endregion ' + name })

/** `text`'s region `name`: its lines from the start marker to the end marker, with the start marker's indentation. */
function regionOf(text, name, file) {
  const lines = text.split(STAMP.eol)
  const start = lines.findIndex((line) => line.trim() === REGION.start(name))
  const end = lines.findIndex((line) => line.trim() === REGION.end(name))
  if (start < 0 || end < start) throw new Error('Missing region ' + name + ': ' + file)
  return { lines, start, end, indent: lines[start].slice(0, lines[start].indexOf(REGION.start(name))) }
}

function pendingRegions(root) {
  // A target may carry several regions: each one is applied to the text the previous ones produced, so one run
  // writes them all.
  const texts = new Map()
  for (const { from, region, to } of REGION_COPIES) {
    for (const target of to) {
      const source = path.join(ROOT, from)
      const client = path.join(ROOT, target)
      if (![source, client].some((file) => file.startsWith(root + path.sep)) || !fs.existsSync(source) || !fs.existsSync(client)) continue
      const shared = regionOf(fs.readFileSync(source, 'utf8'), region, from)
      const text = texts.get(client) ?? fs.readFileSync(client, 'utf8')
      const own = regionOf(text, region, target)
      const copied = shared.lines.slice(shared.start, shared.end + 1).map((line) => (line === '' ? line : own.indent + line.slice(shared.indent.length)))
      texts.set(client, [...own.lines.slice(0, own.start), ...copied, ...own.lines.slice(own.end + 1)].join(STAMP.eol))
    }
  }
  return [...texts].filter(([client, next]) => next !== fs.readFileSync(client, 'utf8')).map(([client, next]) => ({ client, next }))
}

function pendingCopies(root) {
  return [...CLIENT_COPIES.flatMap(({ from, to, fromId, toId }) => {
    const source = path.join(ROOT, from)
    const client = path.join(ROOT, to)
    if (![source, client].some((file) => file.startsWith(root + path.sep))) return []
    // The CLI also stamps isolated fixture trees that carry neither package.
    if (!fs.existsSync(source) && !fs.existsSync(client)) return []
    const text = fs.readFileSync(source, 'utf8')
    const header = (id, file) => "  id: '" + id + "',\n  chunk: '" + path.basename(file) + "',"
    const oldHeader = header(fromId, from)
    if (!text.includes(oldHeader)) throw new Error('Missing ModuleLoader header: ' + from)
    const next = '// Generated from ' + from + '; run ' + STAMP.command + '.\n' + text.replace(oldHeader, header(toId, to))
    return fs.existsSync(client) && fs.readFileSync(client, 'utf8') === next ? [] : [{ client, next }]
  }), ...pendingRegions(root)]
}

/** The client file a manifest serves to DSH (`dsh.client` plus `exports["./client"]`), if any. */
function clientOf(manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  if (manifest.dsh?.client === undefined) return undefined
  const target = manifest.exports?.[STAMP.clientExport]
  const relative = typeof target === 'string' ? target : target?.default
  return typeof relative === 'string' ? path.join(path.dirname(manifestPath), relative) : undefined
}

/** The chunk names DSH serves beside a client file, sorted. */
export function chunksOf(client) {
  return fs.readdirSync(path.dirname(client)).filter((name) => STAMP.chunk.test(name) && !name.startsWith(STAMP.nodeChunk)).sort()
}

/** The digest of a client file's chunks, or undefined when it has none (no stamp is needed). */
export function digestOf(client) {
  const chunks = chunksOf(client)
  if (!chunks.length) return undefined
  const hash = createHash(STAMP.hash)
  for (const name of chunks) hash.update(name).update(STAMP.separator).update(fs.readFileSync(path.join(path.dirname(client), name))).update(STAMP.separator)
  return hash.digest('hex').slice(0, STAMP.digestLength)
}

/** `text` with its stamp line replaced by the one for `digest` (removed when digest is undefined). */
export function stamped(text, digest) {
  const lines = (text.endsWith(STAMP.eol) ? text.slice(0, -STAMP.eol.length) : text).split(STAMP.eol)
  const hasStamp = lines.at(-1).startsWith(STAMP.prefix)
  // A client without chunks and without a stamp keeps its exact bytes (and so its DSH rev).
  if (!hasStamp && digest === undefined) return text
  if (hasStamp) lines.pop()
  if (digest !== undefined) lines.push(STAMP.prefix + digest + STAMP.suffix)
  return lines.join(STAMP.eol) + STAMP.eol
}

/** Every served client file under `dir`, outside the absolute folders in `skip`. */
export function clientFiles(dir, skip = []) {
  const found = []
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || STAMP.skipped.includes(entry.name)) continue
      const file = path.join(folder, entry.name)
      if (entry.isDirectory()) { if (!skip.includes(file)) walk(file) }
      else if (entry.name === STAMP.manifest) { const client = clientOf(file); if (client !== undefined && fs.existsSync(client)) found.push(client) }
    }
  }
  walk(dir)
  return found.sort()
}

/** Each client file whose stamp does not match its chunks, with the text it should have. */
function pending(dir, skip) {
  return clientFiles(dir, skip).flatMap((client) => {
    const text = fs.readFileSync(client, 'utf8')
    const next = stamped(text, digestOf(client))
    return next === text ? [] : [{ client, next }]
  })
}

/** The client files under `dir` whose stamp is stale or missing. */
export const staleStamps = (dir, skip = []) => [...pendingCopies(dir), ...pending(dir, skip)]
  .map(({ client }) => client).filter((client) => !skip.some((folder) => client.startsWith(folder + path.sep)))

/** Refresh every stale stamp under `dir`; returns the files written. */
export function writeStamps(dir, skip) {
  const copies = pendingCopies(dir).map(({ client, next }) => { fs.writeFileSync(client, next); return client })
  return [...copies, ...pending(dir, skip).map(({ client, next }) => { fs.writeFileSync(client, next); return client })]
}

/** Why the runner refuses a package with stale stamps, and the command that fixes it. */
export const staleMessage = (root, files) =>
  'stale side-chunk stamp (DSH would keep serving the old chunks at the same rev); run ' + STAMP.command + ':\n' +
  files.map((file) => '  ' + path.relative(root, file)).join('\n')

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  for (const file of writeStamps(ROOT)) console.log('stamped ' + path.relative(ROOT, file))
}
