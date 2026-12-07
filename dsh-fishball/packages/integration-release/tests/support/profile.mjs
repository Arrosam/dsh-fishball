/**
 * DSH profiles installed offline with the current DSH's real CLI, each in a fresh DSH_HOME under a
 * scratch folder. OfflineProfileHelper is the common home, environment and CLI; DocProfileHelper is
 * the profile INSTALL.md is run against as written (`dsh` on PATH, network through a counting proxy).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { BUDGET, DSH, INSTALL_DOC, ISOLATION, PACK, RELEASE, VERSION } from '../constants.mjs'
import { isolatedEnv, runTool } from './process.mjs'
import { copyRelease, dshModule, readJson, releaseStore, resolveIn, tarballPath } from './release.mjs'
import { show, tail } from './report.mjs'

/** The current DSH's real `dsh` CLI, asserted to exist (a missing CLI must never pass a "must fail" row). */
export function checkedCli() {
  const bin = path.join(DSH_RUNTIME, DSH.bin)
  assert.ok(fs.existsSync(bin), 'DSH CLI is missing at ' + bin)
  return bin
}
const bundlesOf = (manifest) => DSH.bundlesPath.reduce((v, k) => v?.[k], manifest) ?? []

export class OfflineProfileHelper {
  proxy = ISOLATION.deadProxy

  constructor(scratch) {
    this.scratch = scratch
    this.home = path.join(scratch, ISOLATION.dshHomeDir)
    this.profileDir = DSH.profileDir(this.home, DSH.profile)
  }

  env() { return isolatedEnv(this.scratch, { DSH_HOME: this.home }, this.proxy) }
  run(file, args, cwd = this.scratch) { return runTool(file, args, { env: this.env(), cwd, timeoutMs: BUDGET.installCaseMs }) }
  cli(args) { return this.run(checkedCli(), args) }
  installedDir(name) { return path.join(this.profileDir, PACK.nodeModules, name) }

  /**
   * `dsh plugin --profile web add <names' tarballs…>` offline from `where` (default: the release's warmed
   * store and cache); asserts exit 0 and no install problem. The tarballs and store come from a copy of the
   * release in this scratch folder: pnpm names a store index file after the tarball's path from the
   * working folder, which from a deep checkout exceeds the file-name limit (ENAMETOOLONG), and the copy
   * leaves the release's own store unwritten.
   */
  async add(names, { bundles }, where) {
    const copy = copyRelease(this.scratch)
    const { store, cache } = where ?? releaseStore(copy)
    const r = await this.cli(DSH.pluginArgs(DSH.profile, names.map((n) => tarballPath(n, copy)), store, cache))
    assert.equal(r.code, DSH.okExit, tail(r.output))
    assert.deepEqual(this.problems(names, { bundles }), [], tail(r.output))
  }

  /** What the profile lacks for `names`: a dependency, an installed copy at VERSION, and (when asked) a bundles entry. */
  problems(names, { bundles }) {
    const profile = readJson(path.join(this.profileDir, PACK.manifest))
    if (profile === null) return ['no profile package.json at ' + this.profileDir]
    return names.flatMap((name) => {
      const version = readJson(path.join(this.installedDir(name), PACK.manifest))?.version
      return [
        Object.hasOwn(profile.dependencies ?? {}, name) ? [] : ['profile dependencies lack ' + name],
        !bundles || bundlesOf(profile).includes(name) ? [] : [DSH.bundlesPath.join('.') + ' lacks ' + name],
        version === VERSION ? [] : [`installed ${name} version ${show(version)}`],
      ].flat()
    })
  }

  /** `dep` resolves, by Node's lookup from the installed `owner`, to a copy inside the owner's own bundle at `dep.version`. */
  assertFromOwnBundle(owner, dep) {
    const from = this.installedDir(owner)
    const found = resolveIn(fs.existsSync, from, dep.name, this.profileDir)
    assert.ok(found, dep.name + ' does not resolve from ' + from)
    assert.ok(found.startsWith(path.join(from, PACK.nodeModules) + path.sep), `${dep.name} resolves outside ${owner}'s bundle: ${found}`)
    assert.equal(readJson(found).version, dep.version)
  }

  /** The pnpm store the profile's node_modules is linked to (undefined before any install). */
  storeDir() {
    const file = path.join(this.profileDir, ...INSTALL_DOC.modulesYaml)
    // pnpm 10 writes the file as JSON (a YAML subset); the yaml DSH ships reads both.
    return fs.existsSync(file) ? dshModule('yaml').parse(fs.readFileSync(file, 'utf8'))?.[INSTALL_DOC.storeDirKey] : undefined
  }
}

export class DocProfileHelper extends OfflineProfileHelper {
  constructor(scratch, proxy) {
    super(scratch)
    this.proxy = proxy
    this.bin = path.join(scratch, INSTALL_DOC.binDir)
    fs.mkdirSync(this.bin, { recursive: true })
    fs.symlinkSync(checkedCli(), path.join(this.bin, INSTALL_DOC.cliName))
  }

  /** INSTALL.md calls `dsh` by name, so the current DSH's CLI leads PATH. */
  env() {
    const env = super.env()
    return { ...env, PATH: this.bin + path.delimiter + env.PATH }
  }

  runBlock(block, cwd) { return this.run(INSTALL_DOC.shell, [...INSTALL_DOC.shellArgs, block.lines.join(RELEASE.lineBreak)], cwd) }
}
