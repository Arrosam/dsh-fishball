import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bareName, specifiers, stripComments } from './module-specifiers.mjs'

const POLICY = Object.freeze({
  fishball: Object.freeze(['amenities/heartbeat', 'amenities/taskboard', 'amenities/consultant']),
  // amenities/watchdog was removed (owner decision, PS1-ADVISOR): the adapter is the connector side's one amenity.
  connector: Object.freeze(['dsh-connector/packages/dsh-connector-adapter']),
  environment: Object.freeze({ fishball: ['fishball-core', 'fishball-shared', 'fishball-ui', 'fishball-page', 'fishball-child-plugins', 'fishball-recommend-plugins'], connector: ['dsh-agent-connector', 'dsh-connector-shared'] }),
  manifest: 'package.json', installed: 'node_modules',
  dependencies: Object.freeze(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']),
  bundled: Object.freeze(['bundleDependencies', 'bundledDependencies']),
  npmAlias: /^npm:(@[^/]+\/[^@]+|[^@]+)(?:@.*)?$/,
  localDependency: /^(?:file|link|workspace):(?=\.|\/)/,
  source: /\.[cm]?[jt]sx?$/,
})

function* importTargets(target) {
  if (typeof target === 'string') yield target
  else if (target && typeof target === 'object') for (const entry of Object.values(target)) yield* importTargets(entry)
}

function* sourceFiles(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === POLICY.installed || entry.name.startsWith('.')) continue
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(file)
    else if (entry.isFile() && POLICY.source.test(file)) yield file
  }
}

/**
 * One-way boundary: an amenity must work without the other amenities. Its host (fishball-core or
 * dsh-agent-connector, which depends on and bundles it) is part of its side's environment.
 */
export function checkAmenity(root, directory) {
  const relative = path.relative(root, directory).split(path.sep).join('/')
  const side = ['fishball', 'connector'].find((key) => POLICY[key].includes(relative))
  if (!side) return []
  const forbiddenDirectories = [...POLICY.fishball, ...POLICY.connector].filter((dir) => dir !== relative)
  const forbiddenNames = new Set(Object.entries(POLICY.environment).flatMap(([key, names]) => key === side ? [] : names))
  for (const dir of forbiddenDirectories) {
    const file = path.join(root, dir, POLICY.manifest)
    if (fs.existsSync(file)) forbiddenNames.add(JSON.parse(fs.readFileSync(file, 'utf8')).name)
  }
  const manifestFile = path.join(directory, POLICY.manifest)
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
  const problems = []
  const checkName = (name) => forbiddenNames.has(name)
  const leaves = (base, target) => {
    const rel = path.relative(base, target)
    return rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)
  }
  const checkPath = (from, specifier) => {
    const target = specifier.startsWith('file://') ? fileURLToPath(specifier) : path.resolve(from, specifier)
    if (leaves(directory, target)) return true
    // A checked-in symlink is still a package crossing when its real destination is outside.
    return fs.existsSync(target) && leaves(fs.realpathSync(directory), fs.realpathSync(target))
  }
  const forbidden = (from, specifier) => specifier.startsWith('.') || path.isAbsolute(specifier) || specifier.startsWith('file:')
    ? checkPath(from, specifier) : checkName(bareName(specifier))
  const report = (file, line, text) => problems.push({ file: path.relative(root, file), line, text, why: manifest.name + ' may only use its own environment, not other amenities' })
  for (const field of POLICY.dependencies) {
    for (const [name, value] of Object.entries(manifest[field] ?? {})) {
      const alias = POLICY.npmAlias.exec(value)?.[1]
      const local = POLICY.localDependency.exec(value)?.[0]
      if (checkName(name) || checkName(alias) || (local && checkPath(directory, value.slice(local.length)))) report(manifestFile, 1, field + ': ' + name + ' = ' + value)
    }
  }
  for (const field of POLICY.bundled) {
    if (!Array.isArray(manifest[field])) continue
    for (const name of manifest[field]) if (checkName(name)) report(manifestFile, 1, field + ': ' + name)
  }
  for (const [alias, target] of Object.entries(manifest.imports ?? {})) {
    for (const specifier of importTargets(target)) if (forbidden(directory, specifier)) report(manifestFile, 1, 'imports: ' + alias + ' = ' + specifier)
  }
  for (const file of sourceFiles(directory)) {
    const code = stripComments(fs.readFileSync(file, 'utf8'))
    for (const match of specifiers(code, { commonJS: true })) {
      const specifier = match[2]
      if (forbidden(path.dirname(file), specifier)) report(file, code.slice(0, match.index).split('\n').length, specifier)
    }
  }
  return problems
}
