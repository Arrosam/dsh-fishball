import { lstat, realpath } from 'node:fs/promises'
import path from 'node:path'

export const PREFLIGHT = Object.freeze({
  runtimeParts: ['fishball', 'runtime'],
  nodeModules: 'node_modules',
  git: '.git',
})

export class NativePreflightError extends Error {
  constructor(code, message) { super(message); this.name = 'NativePreflightError'; this.code = code }
}
const fail = (code, message) => { throw new NativePreflightError(code, message) }
export const within = (root, candidate) => {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}
async function existing(read, file) {
  try { return await read(file) } catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
}
const stat = (file) => existing(lstat, file)
function absolute(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) fail('PREFLIGHT_PATH', 'Preflight paths must be absolute.')
  return path.resolve(value)
}
async function canonical(file) {
  absolute(file)
  const info = await stat(file)
  if (!info) fail('PREFLIGHT_PATH', 'Preflight requires initialized paths: ' + file)
  return realpath(file)
}
async function assertOwnedPath(root, candidate) {
  candidate = absolute(candidate)
  if (!within(root, candidate)) fail('PREFLIGHT_CONTAINMENT', 'Path leaves attached runtime: ' + candidate)
  let current = root
  for (const part of path.relative(root, candidate).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    const info = await stat(current)
    if (!info || info.isSymbolicLink() || !info.isDirectory()) fail('PREFLIGHT_CONTAINMENT', 'Missing, symlinked or non-directory private path: ' + current)
  }
  if (await realpath(candidate) !== candidate) fail('PREFLIGHT_CONTAINMENT', 'Private paths must be canonical.')
}
async function inspectAncestors(start, privateRoot, installRoot) {
  for (let current = start; ; current = path.dirname(current)) {
    const git = await stat(path.join(current, PREFLIGHT.git))
    if (git && !within(privateRoot, current)) fail('PREFLIGHT_GIT_ANCESTOR', 'External Git ancestor can redirect instruction/skill discovery: ' + current)
    const modules = path.join(current, PREFLIGHT.nodeModules)
    if (await stat(modules)) {
      const target = await realpath(modules)
      if (!within(privateRoot, target) && !within(installRoot, target)) fail('PREFLIGHT_NODE_ANCESTOR', 'External Node fallback directory is reachable: ' + modules)
    }
    if (path.dirname(current) === current) break
  }
}

/** Pure filesystem/package metadata inspection; never imports profile plugins or follows their code. */
export async function preflight({ mainHome, runtimeRoot, workspace, mainWorkspaces = [], installRoot, profileDir, resolution, liveLinks = new Map() }) {
  const main = await canonical(mainHome)
  const root = await canonical(runtimeRoot)
  const install = await canonical(installRoot)
  const expected = path.join(main, ...PREFLIGHT.runtimeParts)
  if (absolute(runtimeRoot) !== expected || root !== expected) fail('PREFLIGHT_CONTAINMENT', 'Runtime must be the canonical attached fishball/runtime directory.')
  await assertOwnedPath(main, expected)
  await assertOwnedPath(root, workspace)
  await assertOwnedPath(root, profileDir)
  if (within(main, install) || within(install, main)) fail('PREFLIGHT_INSTALL', 'Immutable installation and main home must not overlap.')
  const warnings = []
  for (const candidate of mainWorkspaces) {
    const opened = await canonical(candidate)
    if (within(opened, root) || within(root, opened)) warnings.push({ code: 'NESTED_WORKSPACE_VISIBLE', path: opened, message: 'This workspace exposes the attached runtime to filename discovery and explicit file access; it is not a security boundary.' })
  }
  await inspectAncestors(workspace, root, install)
  await inspectAncestors(profileDir, root, install)
  /*
   * The installed plugins themselves are not inspected, as in DSH: a plugin, or a folder pnpm
   * manages (@scope), may be a link to anywhere, of any size (the user, 2026-12-25). An enabled
   * plugin that cannot load is named by its own check (PROFILE_INCOMPATIBLE).
   *
   * No core-identity (PREFLIGHT_CORE_SHADOW) check. Maintainer decision (2026-11-11, V2 e2e round 2,
   * bug 1, decision A): a plugin that brings its own copy of a DSH core package is no longer refused
   * here. If that copy breaks DSH, the child fails to start and the existing start-failure detail
   * reports the cause.
   * Why it went: the child profile is a DSH profile (nodeLinker: hoisted), so a plugin that depends
   * on an `@deepseek-ai/*` package (dsh-idle-compact@0.3.0 on `@deepseek-ai/schemastery`, a
   * Recommended entry) gets that copy hoisted into the profile's top-level node_modules, and the
   * check then refused every later start. A plugin's dependency and a hand-placed copy look the
   * same on disk, and the user chose no allow-list, version rule or install override. So such a
   * copy is accepted as it is: DSH resolves it as it does in any profile, and a child that then
   * fails to boot reports that through the start failure's own code and detail (host.js).
   * Revisit only on a new decision by the user.
   */
  for (const entry of resolution?.entries ?? []) {
    const target = await canonical(entry.packageDir)
    if (entry.scope === 'installation') {
      if (!within(install, target)) fail('PREFLIGHT_RESOLUTION', 'Installation entry escapes its selected installation: ' + entry.name)
    } else if (liveLinks.has(entry.name) && liveLinks.get(entry.name) !== target && [...liveLinks.values()].includes(path.dirname(entry.declarer))) {
      // The selected Fishball checkout must use its own packages; a folder plugin may bring its own copy.
      fail('PREFLIGHT_RESOLUTION', 'Fishball checkout package is shadowed by another copy: ' + entry.name)
    }
  }
  return { warnings }
}
