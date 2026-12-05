#!/usr/bin/env node
/**
 * The registry half of a release, run by .github/workflows/publish.yml (docs/RELEASING.md).
 *
 *   node scripts/publish-release.mjs verify  --dir <tarballs> --version <v>
 *   node scripts/publish-release.mjs publish --dir <tarballs> --version <v> [--registry <url>] [--npm <cmd>]
 *
 * verify (offline): the folder holds exactly the 11 release tarballs, each named, versioned and
 * linked to this repository as a provenance statement requires.
 * publish: verify, then publish in dependency order with npm trusted publishing (OIDC). npm is
 * never given a token; in GitHub Actions it exchanges the job's OIDC identity itself.
 * - A version already on the registry with the same bytes (shasum and integrity) is skipped, so a
 *   re-run after a partial release finishes it. Different bytes stop the run.
 * - Before a package is published, every release package its manifest depends on must be live.
 *   That is read straight from the registry over HTTP (no npm cache), polling up to a bound,
 *   because npm says a new version may take minutes to become available.
 * - npm 11 can hold a version as staged (409 "previously staged version"): that package and its
 *   dependents are reported pending and the run ends with EXIT.pending (approve on npmjs.com, re-run).
 */
import crypto from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

/** Every fixed value of the release publish, defined once. */
export const RELEASE = Object.freeze({
  /**
   * Publish order: every package after the release packages it depends on. The connector and
   * fishball-core depend on their amenities (docs/design/packaging-bundle), so those come first.
   */
  order: Object.freeze([
    'dsh-connector-shared', 'fishball-shared',
    'dsh-connector-adapter', 'dsh-connector-watchdog', 'dsh-agent-connector',
    'fishball-heartbeat', 'fishball-taskboard', 'fishball-consultant', 'fishball-core',
    'dsh-instance', 'dsh-fishball-bundle',
  ]),
  registry: 'https://registry.npmjs.org',
  npm: 'npm',
  /** The repository every manifest must name: npm signs provenance only when repository.url matches it, case-sensitively. */
  repository: 'github.com/Arrosam/dsh-fishball',
  // git+https://github.com/x/y.git, https://github.com/x/y, git://..., ssh://git@github.com/x/y.git
  repositoryPrefix: /^(?:git\+)?(?:https?|git|ssh):\/\/(?:git@)?/,
  repositorySuffix: /\.git$/,
  tarball: (name, version) => name + '-' + version + '.tgz',
  tarballSuffix: '.tgz',
  manifestMember: 'package/package.json',
  dependencyFields: Object.freeze(['dependencies', 'peerDependencies', 'optionalDependencies']),
  /** dist-tag by the first prerelease identifier; no prerelease is latest, any other prerelease is next. */
  distTags: Object.freeze({ alpha: 'alpha' }),
  stableTag: 'latest',
  otherPrereleaseTag: 'next',
  version: /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/,
  access: 'public',
  // npm's answer when a version is held as staged; see the header.
  stagedConflict: 'previously staged version',
  waitMs: Number(process.env.RELEASE_DEPENDENCY_WAIT_MS ?? 15 * 60 * 1000),
  pollMs: Number(process.env.RELEASE_POLL_MS ?? 15 * 1000),
  maxOutputBytes: 64 * 1024 * 1024,
  notFound: 404,
})

export const EXIT = Object.freeze({ ok: 0, failed: 1, pending: 2, usage: 64 })
const USAGE = 'Usage: node scripts/publish-release.mjs <verify|publish> --dir <tarballs> --version <version> [--registry <url>] [--npm <command>]\n'

const digest = (algorithm, bytes, encoding) => crypto.createHash(algorithm).update(bytes).digest(encoding)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The npm dist-tag a version publishes under, or an Error for a version that is not plain semver. */
export function distTagFor(version) {
  const match = RELEASE.version.exec(version)
  if (!match) throw new Error('not a release version: ' + version)
  if (match[4] === undefined) return RELEASE.stableTag
  return RELEASE.distTags[match[4].split('.')[0]] ?? RELEASE.otherPrereleaseTag
}

/** github.com/owner/repo from any npm repository spelling, case kept (npm's provenance check is case-sensitive). */
export function repositoryOf(manifest) {
  const url = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url
  if (typeof url !== 'string') return undefined
  return url.replace(RELEASE.repositoryPrefix, '').replace(RELEASE.repositorySuffix, '')
}

function readTarball(file) {
  const bytes = fs.readFileSync(file)
  const manifest = JSON.parse(execFileSync('tar', ['-xOzf', file, RELEASE.manifestMember], { encoding: 'utf8', maxBuffer: RELEASE.maxOutputBytes }))
  return { file, bytes, manifest, shasum: digest('sha1', bytes, 'hex'), integrity: 'sha512-' + digest('sha512', bytes, 'base64') }
}

/** Check the release folder; returns { tag, packages (in publish order) } or throws with every problem. */
export function verify(dir, version) {
  const tag = distTagFor(version)
  const expected = RELEASE.order.map((name) => RELEASE.tarball(name, version))
  const present = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith(RELEASE.tarballSuffix)) : []
  const problems = [
    ...expected.filter((name) => !present.includes(name)).map((name) => 'missing ' + name),
    ...present.filter((name) => !expected.includes(name)).map((name) => 'unexpected ' + name),
  ]
  const packages = []
  for (const name of RELEASE.order) {
    const file = path.join(dir, RELEASE.tarball(name, version))
    if (!fs.existsSync(file)) continue
    let entry
    try { entry = readTarball(file) } catch (error) { problems.push('unreadable ' + path.basename(file) + ': ' + error.message); continue }
    if (entry.manifest.name !== name) problems.push(path.basename(file) + ' holds ' + entry.manifest.name)
    if (entry.manifest.version !== version) problems.push(name + ' is version ' + entry.manifest.version + ', the tag says ' + version)
    if (entry.manifest.private) problems.push(name + ' is private')
    if (repositoryOf(entry.manifest) !== RELEASE.repository) problems.push(name + ' repository.url does not name ' + RELEASE.repository)
    packages.push({ name, ...entry, dependsOn: [...new Set(RELEASE.dependencyFields.flatMap((field) => Object.keys(entry.manifest[field] ?? {})))].filter((dep) => RELEASE.order.includes(dep)) })
  }
  if (problems.length) throw new Error('release ' + dir + ' is not publishable:\n  ' + problems.join('\n  '))
  return { tag, packages }
}

/** The registry's dist of name@version, read fresh (no cache); undefined while it is not live. */
async function liveDist(registry, name, version) {
  const response = await fetch(registry.replace(/\/$/, '') + '/' + encodeURIComponent(name) + '/' + encodeURIComponent(version), { headers: { 'cache-control': 'no-cache', accept: 'application/json' }, cache: 'no-store' })
  if (response.status === RELEASE.notFound) return undefined
  if (!response.ok) throw new Error('registry answered ' + response.status + ' for ' + name + '@' + version)
  return (await response.json()).dist
}

const sameBytes = (dist, entry) => dist?.shasum === entry.shasum && (dist.integrity === undefined || dist.integrity === entry.integrity)

/** Wait until name@version is live with the release's bytes; false after RELEASE.waitMs. */
async function waitLive(registry, entry, version, log) {
  const deadline = Date.now() + RELEASE.waitMs
  for (let first = true; ; first = false) {
    const dist = await liveDist(registry, entry.name, version)
    if (dist && !sameBytes(dist, entry)) throw new Error(entry.name + '@' + version + ' is live with different bytes')
    if (dist) return true
    if (Date.now() >= deadline) return false
    if (first) log('    waiting for ' + entry.name + '@' + version + ' to go live')
    await sleep(RELEASE.pollMs)
  }
}

export async function publish({ dir, version, registry = RELEASE.registry, npm = RELEASE.npm, log = console.log }) {
  const { tag, packages } = verify(dir, version)
  const byName = Object.fromEntries(packages.map((entry) => [entry.name, entry]))
  const pending = new Set()
  log('publishing ' + packages.length + ' packages at ' + version + ' under dist-tag ' + tag)
  for (const entry of packages) {
    const dist = await liveDist(registry, entry.name, version)
    if (dist) {
      if (!sameBytes(dist, entry)) throw new Error(entry.name + '@' + version + ' is already on the registry with different bytes (shasum ' + dist.shasum + ', release ' + entry.shasum + ')')
      log('skip ' + entry.name + '@' + version + ' (live, same bytes)')
      continue
    }
    const held = entry.dependsOn.find((dep) => pending.has(dep))
    if (held) { log('HOLD ' + entry.name + ': it depends on pending ' + held); pending.add(entry.name); continue }
    for (const dep of entry.dependsOn) {
      if (!(await waitLive(registry, byName[dep], version, log))) throw new Error(entry.name + ' needs ' + dep + '@' + version + ', still not live after ' + RELEASE.waitMs + ' ms; re-run later')
    }
    log('==> npm publish ' + path.basename(entry.file) + ' --tag ' + tag)
    // No token anywhere: npm authenticates through the job's OIDC identity (trusted publishing).
    const run = spawnSync(npm, ['publish', entry.file, '--tag', tag, '--access', RELEASE.access, '--registry', registry, '--ignore-scripts'], { encoding: 'utf8', maxBuffer: RELEASE.maxOutputBytes, shell: false })
    process.stdout.write(run.stdout ?? '')
    process.stderr.write(run.stderr ?? '')
    if (run.status === 0) continue
    if ((run.stdout + run.stderr).includes(RELEASE.stagedConflict)) { log('PENDING ' + entry.name + '@' + version + ': npm holds it as a staged version'); pending.add(entry.name); continue }
    throw new Error('npm publish of ' + entry.name + ' failed' + (run.error ? ': ' + run.error.message : ' with exit ' + run.status))
  }
  if (pending.size) {
    log('Pending: ' + [...pending].join(', ') + '. Approve the staged versions on npmjs.com (or npm stage approve), then re-run.')
    return EXIT.pending
  }
  return EXIT.ok
}

export async function main(argv) {
  let values, positionals
  try {
    ({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { dir: { type: 'string' }, version: { type: 'string' }, registry: { type: 'string' }, npm: { type: 'string' } } }))
  } catch { process.stderr.write(USAGE); return EXIT.usage }
  const [command] = positionals
  if (positionals.length !== 1 || !['verify', 'publish'].includes(command) || !values.dir || !values.version) { process.stderr.write(USAGE); return EXIT.usage }
  try {
    const dir = path.resolve(values.dir)
    if (command === 'verify') {
      const { tag, packages } = verify(dir, values.version)
      console.log('release ' + dir + ': ' + packages.length + ' tarballs at ' + values.version + ', dist-tag ' + tag)
      return EXIT.ok
    }
    return await publish({ dir, version: values.version, registry: values.registry, npm: values.npm })
  } catch (error) {
    console.error('STOP: ' + error.message)
    return EXIT.failed
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exitCode = await main(process.argv.slice(2))
