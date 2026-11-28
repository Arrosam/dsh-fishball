/**
 * The package's one SDK peer for the black-box suites. The runner gives this package no DSH profile
 * (it is a plain package), so the installed DSH is found as the repository's other helpers find it:
 * FBTEST_DSH_RUNTIME when set, else the version the DSH launcher starts. A module resolve hook maps
 * '@deepseek-ai/schemastery' to that DSH's real schemastery, so Config parsing is the real one. Only
 * when no DSH is installed does it map to an inert double; parsing cases then skip (SDK.real false).
 * Import this module before any package module, and import package modules dynamically after it:
 * static imports are resolved before the hook is registered.
 */
import fs from 'node:fs'
import { register } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const DSH = Object.freeze({
  runtimeEnv: 'FBTEST_DSH_RUNTIME',
  data: Object.freeze(['Library', 'Application Support', 'DSH', 'data']),
  launcher: Object.freeze(['.bin', 'dsh']),
  launcherVersion: /versions\/([^/]+)\/node_modules\//,
  versions: 'versions',
  modules: 'node_modules',
  scope: '@deepseek-ai',
  manifest: 'package.json',
})
export const PEER = Object.freeze({ specifier: '@deepseek-ai/schemastery', dshName: 'schemastery' })

/** Every property and call of the double is the double; 'then' is absent so it is never a thenable. */
const DOUBLE_SOURCE = 'const chain = new Proxy(function () {}, { get: (t, key) => key === "then" ? undefined : chain, apply: () => chain });'
  + 'export default chain'

/** The installed DSH's node_modules folder, or undefined. HOME is a throwaway folder in a run, so os.userInfo(). */
function runtimeDir() {
  const fromEnv = process.env[DSH.runtimeEnv]
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv
  const data = path.join(os.userInfo().homedir, ...DSH.data)
  const launcher = path.join(data, ...DSH.launcher)
  if (!fs.existsSync(launcher)) return undefined
  const version = DSH.launcherVersion.exec(fs.readFileSync(launcher, 'utf8'))?.[1]
  const dir = version && path.join(data, DSH.versions, version, DSH.modules)
  return dir && fs.existsSync(path.join(dir, DSH.scope)) ? dir : undefined
}

/** A DSH package's ESM entry file, as its own manifest names it. */
function entryOf(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, DSH.manifest), 'utf8'))
  const root = manifest.exports?.['.'] ?? manifest.exports
  const pick = (target) => (typeof target === 'string' ? target : target?.import ?? target?.default)
  return path.join(dir, pick(root) ?? manifest.module ?? manifest.main)
}

const RUNTIME = runtimeDir()
const dshUrl = (name) => {
  const dir = RUNTIME && path.join(RUNTIME, DSH.scope, name)
  return dir && fs.existsSync(dir) ? pathToFileURL(entryOf(dir)).href : undefined
}
const realPeer = dshUrl(PEER.dshName)

/** real: the peer is the installed DSH's schemastery (parsing can be verified). */
export const SDK = Object.freeze({ real: realPeer !== undefined, skipParsing: realPeer ? false : 'no installed DSH: schemastery is a double' })

const dataModule = (source) => 'data:text/javascript,' + encodeURIComponent(source)
register(dataModule('let modules; export function initialize(data) { modules = data }'
  + 'export function resolve(name, context, next) {'
  + 'return Object.hasOwn(modules, name) ? { url: modules[name], shortCircuit: true } : next(name, context) }'),
{ parentURL: import.meta.url, data: { [PEER.specifier]: realPeer ?? dataModule(DOUBLE_SOURCE) } })

/** Imports one installed DSH package (e.g. dsh-app-boot), or undefined when no DSH is installed. */
export async function importDsh(name) {
  const url = dshUrl(name)
  return url ? import(url) : undefined
}
