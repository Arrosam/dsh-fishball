// Shared by the monorepo packers. Kept in Connector's release tree so its copied packer is self-contained.
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { npm, pnpm } from './tools.mjs'
import { bundleInto, bundledNames, stagePackage } from './stage.mjs'

export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

export function packTools({ LAYOUT, ISOLATION }) {
  const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const tarballsIn = (out) => fs.readdirSync(out).filter((name) => name.endsWith(LAYOUT.tarballSuffix)).sort()
  const tar = (args) => execFileSync(LAYOUT.tar, args, { maxBuffer: ISOLATION.maxOutputBytes })

  /** Pack a staged package into `out`; returns the tarball's path. */
  function pack(stage, out, env) {
    const [report] = JSON.parse(npm(['pack', '--json', '--pack-destination', out], { cwd: stage, env }))
    return path.join(out, report.filename)
  }

  /** Whether `out` may be replaced by a pack: missing, empty, or an earlier release (it holds SHA256SUMS). */
  function replaceable(out) {
    if (!fs.existsSync(out)) return true
    return fs.readdirSync(out).length === 0 || fs.existsSync(path.join(out, LAYOUT.sums))
  }

  /** SHA256SUMS over every tarball in `out`, one sorted line each. */
  function writeSums(out) {
    const lines = tarballsIn(out).map((name) => LAYOUT.sumLine(sha256(path.join(out, name)), name))
    fs.writeFileSync(path.join(out, LAYOUT.sums), lines.join('\n') + '\n')
  }

  function missingArtifacts(out, expected, present) {
    return [
      ...expected.filter((name) => !present.includes(name)).map((name) => 'missing ' + name),
      ...present.filter((name) => !expected.includes(name)).map((name) => 'unexpected ' + name),
      ...[LAYOUT.sums, LAYOUT.install, LAYOUT.publish, LAYOUT.offlineStore, LAYOUT.store, LAYOUT.cache].filter((name) => !fs.existsSync(path.join(out, name))).map((name) => 'missing ' + name),
    ]
  }

  function verifyTarballs(out, present, problems) {
    if (fs.existsSync(path.join(out, LAYOUT.sums))) {
      const sums = new Map()
      for (const line of fs.readFileSync(path.join(out, LAYOUT.sums), 'utf8').split('\n').filter(Boolean)) {
        const match = LAYOUT.sumPattern.exec(line)
        if (!match) problems.push('bad SHA256SUMS line: ' + line)
        else sums.set(match[2], match[1])
      }
      for (const name of present) if (sums.get(name) !== sha256(path.join(out, name))) problems.push('checksum mismatch ' + name)
      for (const name of sums.keys()) if (!present.includes(name)) problems.push('SHA256SUMS names a missing ' + name)
    }
    for (const name of present) {
      let listing
      try { listing = tar(['-tvzf', path.join(out, name)]).toString('utf8') } catch { problems.push('unreadable ' + name); continue }
      for (const line of listing.split('\n').filter((row) => LAYOUT.linkEntry.test(row))) problems.push('link in ' + name + ': ' + line)
    }
  }

  function verifyHosted(out, present, problems, { SET_CARRIER, HOSTED_SET, tarball }) {
    if (SET_CARRIER && present.includes(tarball(SET_CARRIER.key))) for (const key of HOSTED_SET) {
      const member = path.posix.join(LAYOUT.packageRoot, SET_CARRIER.folder, tarball(key))
      let bytes
      try { bytes = tar(['-xOzf', path.join(out, tarball(SET_CARRIER.key)), member]) } catch { problems.push('missing ' + member + ' in ' + tarball(SET_CARRIER.key)); continue }
      if (present.includes(tarball(key)) && !bytes.equals(fs.readFileSync(path.join(out, tarball(key))))) problems.push(member + ' differs from ' + tarball(key))
    }
  }

  return { sha256, tarballsIn, tar, pack, replaceable, writeSums, missingArtifacts, verifyTarballs, verifyHosted }
}

export function readPackArgs(argv, CLI, extra = {}) {
  try {
    return parseArgs({ args: argv, options: { [CLI.check]: { type: 'boolean' }, [CLI.out]: { type: 'string' }, ...extra }, strict: true }).values
  } catch {
    process.stderr.write(CLI.usage)
    return undefined
  }
}

export function reportPack(out, problems, exit, files) {
  for (const problem of problems) process.stderr.write(problem + '\n')
  if (files !== undefined) process.stdout.write('packed ' + files.length + ' tarballs into ' + out + '\n' + files.map((name) => '  ' + name).join('\n') + '\n')
  else if (!problems.length) process.stdout.write('release ' + out + ' is intact\n')
  return problems.length ? exit.failed : exit.ok
}

/** One map of third-party dependencies; two packages asking for one name at different ranges is refused. */
function mergeDependencies(sets) {
  const merged = {}
  for (const [owner, dependencies] of sets) for (const [name, range] of Object.entries(dependencies)) {
    if (merged[name] !== undefined && merged[name] !== range) throw new Error(owner + ' asks for ' + name + '@' + range + ', another package for ' + merged[name])
    merged[name] = range
  }
  return merged
}

/**
 * Install `dependencies` (third-party only) into the project `directory` with pnpm, laid out as a
 * DSH profile (SCRATCH.workspaceText), filling `store` and `cache`, with no lockfile.
 */
function installThirdParty(directory, dependencies, { store, cache, env }, SCRATCH, COMMAND) {
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(path.join(directory, SCRATCH.manifest), JSON.stringify({ name: SCRATCH.projectName, private: true, dependencies }, null, 2) + '\n')
  fs.writeFileSync(path.join(directory, SCRATCH.workspace), SCRATCH.workspaceText)
  pnpm(['install', COMMAND.registry, '--store-dir=' + store, '--cache-dir=' + cache, COMMAND.noLockfile], { cwd: directory, env })
  return path.join(directory, SCRATCH.modules)
}

/** Every installed package folder in a hoisted node_modules, by name (scoped names included). */
function installedPackages(modules, SCRATCH) {
  return fs.readdirSync(modules).filter((name) => !name.startsWith(SCRATCH.hidden)).flatMap((name) =>
    name.startsWith(SCRATCH.scope) ? fs.readdirSync(path.join(modules, name)).map((inner) => name + '/' + inner) : [name])
}

/** Stage and pack the configured release; package selection and validation belong to the caller. */
export function buildRelease(out, scratch, packages, env, { lookup, isLocal, validate, writeDocuments }, config) {
  const { HOSTED_SET, SET_CARRIER, LAYOUT, SCRATCH, COMMAND } = config
  const { pack, writeSums } = packTools(config)
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  const shared = { store: path.join(out, LAYOUT.store), cache: path.join(out, LAYOUT.cache), env }
  const stages = {}
  for (const entry of Object.values(packages)) {
    const manifest = validate(entry)
    const stage = path.join(scratch, SCRATCH.stage, entry.key)
    stagePackage(entry.root, stage, manifest, env)
    const thirdParty = {}
    for (const name of bundledNames(manifest)) {
      const bundled = lookup(name)
      if (bundled) stagePackage(bundled.root, path.join(stage, SCRATCH.modules, name), validate(bundled), env)
      else thirdParty[name] = manifest.dependencies[name]
    }
    // A bundled third-party package brings its closure, flattened beside it as npm reads it.
    if (Object.keys(thirdParty).length) {
      const modules = installThirdParty(path.join(scratch, SCRATCH.closure, entry.key), thirdParty, shared, SCRATCH, COMMAND)
      for (const name of installedPackages(modules, SCRATCH)) bundleInto(stage, name, path.join(modules, name))
    }
    stages[entry.key] = stage
  }
  const tarballs = {}
  for (const key of HOSTED_SET) tarballs[key] = pack(stages[key], out, env)
  if (SET_CARRIER && HOSTED_SET.length) {
    const carrier = path.join(stages[SET_CARRIER.key], SET_CARRIER.folder)
    fs.mkdirSync(carrier, { recursive: true })
    for (const key of HOSTED_SET) fs.copyFileSync(tarballs[key], path.join(carrier, path.basename(tarballs[key])))
  }
  for (const key of Object.keys(packages)) tarballs[key] ??= pack(stages[key], out, env)
  writeSums(out)
  // The store: every declared third-party dependency of every package, as a DSH profile resolves
  // them, so the documented offline add finds them (the user's answer Q5, 2026-11-17).
  const declared = mergeDependencies(Object.values(packages).map((entry) => [entry.manifest.name, Object.fromEntries(Object.entries(entry.manifest.dependencies ?? {}).filter(([name]) => !isLocal(name)))]))
  installThirdParty(path.join(scratch, SCRATCH.closure, SCRATCH.storeProject), declared, shared, SCRATCH, COMMAND)
  writeDocuments(out, packages)
  return Object.values(tarballs).map((file) => path.basename(file)).sort()
}
