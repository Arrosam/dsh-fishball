/**
 * A harmless DSH plugin in a folder, as an owner develops one: its own dependency installed in
 * <folder>/node_modules and a command (`bin`). Its row serves one anonymous route that answers what
 * the loaded code is, so a hosted child can prove which copy runs. Also its published form: npm pack
 * and a minimal loopback npm registry (packument and tarball routes only).
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { promisify } from 'node:util'
import { modeOf } from './scratch.mjs'

const run = promisify(execFile)
const MANIFEST = 'package.json'
const PRIVATE_FILE = 0o644
const EXECUTABLE = 0o755

export const FOLDER_PLUGIN = Object.freeze({
  name: 'fbtest-folder-plugin',
  scoped: '@fbtest/folder-plugin',
  version: '1.0.0',
  published: '2.0.0',
  revision: 'first',
  dependency: Object.freeze({ name: 'fbtest-folder-dep', version: '1.0.0', word: 'own dependency' }),
  command: 'fbtest-folder-command',
  source: 'index.js',
  bin: 'cli.js',
  patch: 'cordis.patch.yml',
  route: '/fbtest-folder-plugin',
})

const write = (file, content, mode = PRIVATE_FILE) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n')
  fs.chmodSync(file, mode)
}
const F = FOLDER_PLUGIN
/** The plugin's row id: its package name without the characters of a scope. */
export const rowOf = (name) => name.replace(/[@/]+/g, '-').replace(/^-/, '')

/** (Re)write the plugin's source: what its route answers changes with `revision`. */
export function writePluginSource(folder, name, revision, version = F.version) {
  write(path.join(folder, F.source), [
    "import { word } from '" + F.dependency.name + "'",
    'const answer = JSON.stringify({ revision: ' + JSON.stringify(revision) + ', version: ' + JSON.stringify(version) + ', dependency: word })',
    'export const name = ' + JSON.stringify(rowOf(name)),
    "export const inject = ['webServer']",
    'export function apply(ctx) {',
    '  ctx.effect(() => ctx.webServer.register({',
    '    kind: ' + "'exact', auth: 'anonymous', path: " + JSON.stringify(F.route) + ',',
    "    handler: (_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(answer) },",
    '  }))',
    '}',
    '',
  ].join('\n'))
}

/** The plugin's dependency as a package folder. */
export function writeDependency(folder) {
  write(path.join(folder, MANIFEST), { name: F.dependency.name, version: F.dependency.version, type: 'module', exports: './index.js' })
  write(path.join(folder, 'index.js'), 'export const word = ' + JSON.stringify(F.dependency.word) + '\n')
}

/** Write the plugin into `folder`; `installed: false` leaves its node_modules out (a source to publish). */
export function writeFolderPlugin(folder, name, { version = F.version, revision = F.revision, installed = true, manifest = {} } = {}) {
  write(path.join(folder, MANIFEST), {
    name, version, type: 'module', exports: './' + F.source, bin: { [F.command]: './' + F.bin },
    dependencies: { [F.dependency.name]: F.dependency.version }, dsh: { bundle: { patch: './' + F.patch } }, ...manifest,
  })
  write(path.join(folder, F.patch), JSON.stringify([{ insert: [{ id: rowOf(name), name, config: {} }] }]) + '\n')
  // Already executable: pnpm's own chmod of a `bin` file at install time is then no change.
  write(path.join(folder, F.bin), '#!/usr/bin/env node\n', EXECUTABLE)
  writePluginSource(folder, name, revision, version)
  if (installed) writeDependency(path.join(folder, 'node_modules', F.dependency.name))
  return folder
}

/** Everything below `folder`: relative path, mode, and the content's hash, the link's target or "directory". */
export function treeState(folder) {
  return fs.readdirSync(folder, { recursive: true }).sort().map((relative) => {
    const file = path.join(folder, relative)
    const info = fs.lstatSync(file)
    const content = info.isSymbolicLink() ? 'link to ' + fs.readlinkSync(file)
      : info.isDirectory() ? 'directory' : createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    return [relative, info.isSymbolicLink() ? null : modeOf(file), content]
  })
}

/** npm pack (offline) `source` into `directory`; answers the tarball's path. */
export async function packFolder(source, directory) {
  fs.mkdirSync(directory, { recursive: true })
  const { stdout } = await run('npm', ['pack', source, '--offline', '--silent', '--pack-destination', directory])
  return path.join(directory, stdout.trim().split('\n').at(-1))
}

/**
 * A loopback npm registry that publishes `packages` ([{manifest, tarball}], one entry per version);
 * anything else is 404. Answers {url, close()}.
 */
export async function loopbackRegistry(packages) {
  const files = new Map(packages.map(({ tarball }) => ['/-/' + path.basename(tarball), fs.readFileSync(tarball)]))
  const packument = (name, origin) => {
    const entries = packages.filter(({ manifest }) => manifest.name === name)
    if (!entries.length) return undefined
    const versions = Object.fromEntries(entries.map(({ manifest, tarball }) => {
      const route = '/-/' + path.basename(tarball)
      const integrity = 'sha512-' + createHash('sha512').update(files.get(route)).digest('base64')
      return [manifest.version, { ...manifest, dist: { tarball: origin + route, integrity } }]
    }))
    return { name, 'dist-tags': { latest: entries.at(-1).manifest.version }, versions }
  }
  const server = http.createServer((request, response) => {
    const { pathname, origin } = new URL(request.url, 'http://' + request.headers.host)
    const file = files.get(pathname)
    const found = file ?? packument(decodeURIComponent(pathname.slice(1)), origin)
    response.writeHead(found ? 200 : 404, { 'content-type': file ? 'application/octet-stream' : 'application/json' })
    response.end(file ?? JSON.stringify(found ?? { error: 'not found' }))
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/',
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }),
  }
}
