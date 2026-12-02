#!/usr/bin/env node
/**
 * REL-PACK: one command that turns a clean checkout into the V3 release (task REL-PACK items 2,
 * 3, 5, 6; the user's release brief of 2026-11-17).
 *
 *   node scripts/pack-v3.mjs [--out <dir>]            pack every tarball, the checksums, the
 *                                                     offline pnpm store and the two documents
 *   node scripts/pack-v3.mjs --check [--out <dir>]    re-verify an existing release, offline
 *
 * Output (default `.runtime/release/<version>/`): `<name>-<version>.tgz` for every package,
 * SHA256SUMS, INSTALL.md, PUBLISH.md, and `pnpm-store/` + `pnpm-cache/`, which let
 * `dsh plugin add <tarballs> --offline --store-dir=… --cache-dir=…` run with no registry. The store
 * is a source, not the store to install with: INSTALL.md's `offline-store.mjs` copies it into the
 * profile's own store first (scripts/release/offline-store.mjs says why).
 *
 * Only one step needs the registry: fetching the declared third-party dependencies (fishball-core's
 * bundled closure and the store). No lockfile is committed (the user's rule), so the closure takes
 * the newest versions its pinned packages' own ranges allow at pack time: two packs on different
 * days can bundle different patch versions; SHA256SUMS records what one pack shipped. Nothing is
 * published; every npm and pnpm run is isolated from the user's own configuration
 * (scripts/release/tools.mjs) and ignores lifecycle scripts.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CLI, DIST_TAG, HOSTED_SET, ISOLATION, LAYOUT, MANIFEST, PACKAGES, RELEASE_DIR, WORKSPACE_ROOT, SCRATCH, SET_CARRIER, VERSION } from './release/constants.mjs'
import { isolate } from './release/tools.mjs'
import { bundledNames } from './release/stage.mjs'
import * as config from './release/constants.mjs'
import { writeDocuments } from './release/documents.mjs'
import { buildRelease, packTools, readJson, readPackArgs, reportPack } from '../../dsh-connector/scripts/release/pack-tools.mjs'

const { verifyTarballs, verifyHosted, tarballsIn, replaceable, missingArtifacts } = packTools({ LAYOUT, ISOLATION })

/** Every package with its checkout manifest, keyed as PACKAGES. */
function catalogue() {
  return Object.fromEntries(PACKAGES.map((entry) => [entry.key, { ...entry, root: path.join(WORKSPACE_ROOT, entry.folder), manifest: readJson(path.join(WORKSPACE_ROOT, entry.folder, SCRATCH.manifest)) }]))
}

/**
 * The manifest a package ships with. The checkout's manifest is the source: REL-PACK sets the
 * release fields there (the user's 2026-11-17 list), so this refuses a manifest that drifted from
 * them rather than rewriting it silently.
 */
function releaseManifest(entry, names) {
  const manifest = entry.manifest
  const problems = []
  if (manifest.version !== VERSION) problems.push('version ' + manifest.version)
  if (manifest.private) problems.push('private')
  if (!manifest.description) problems.push('description')
  if (manifest.license !== MANIFEST.license) problems.push('license')
  if (manifest.repository?.url !== MANIFEST.repository.url || manifest.repository?.directory !== entry.folder) problems.push('repository')
  if (manifest.publishConfig?.tag !== DIST_TAG) problems.push('publishConfig.tag')
  if (manifest.engines?.node !== MANIFEST.engines.node) problems.push('engines.node')
  if (!entry.library && manifest.engines?.dsh !== MANIFEST.engines.dsh) problems.push('engines.dsh')
  if (entry.library && manifest.engines?.dsh !== undefined) problems.push('engines.dsh on a library')
  for (const [dependency, range] of Object.entries(manifest.dependencies ?? {})) {
    if (names.has(dependency) && range !== VERSION) problems.push('dependency ' + dependency + '@' + range)
    if (Object.hasOwn(MANIFEST.peersOnly, dependency)) problems.push(dependency + ' must be a peer')
  }
  for (const name of bundledNames(manifest)) if (!manifest.dependencies?.[name]) problems.push('bundles undeclared ' + name)
  if (problems.length) throw new Error(entry.folder + '/package.json is not release-ready: ' + problems.join(', '))
  return manifest
}

/**
 * Build the release into `out`:
 * 1. stage each package from npm's own file list, copying its bundled libraries in as real folders;
 * 2. give fishball-core its third-party closure (REL-PACK item 2), so an offline add needs no
 *    registry for it;
 * 3. pack the hosted set first, then put those tarballs into dsh-instance's `bundled/` (item 5);
 * 4. pack the rest, write SHA256SUMS, warm the offline store with every declared dependency, and
 *    write the documents.
 */
function build(out) {
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), SCRATCH.prefix))
  try {
    const env = isolate(scratch)
    const packages = catalogue()
    const names = new Set(Object.values(packages).map((entry) => entry.manifest.name))
    const byName = Object.fromEntries(Object.values(packages).map((entry) => [entry.manifest.name, entry]))
    return buildRelease(out, scratch, packages, env, {
      lookup: (name) => byName[name], isLocal: (name) => names.has(name),
      validate: (entry) => releaseManifest(entry, names), writeDocuments,
    }, config)
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Re-verify a release offline: exactly the expected tarballs and no other, each with a matching
 * SHA256SUMS line; the documents, the offline helper and the store present; no link in any tarball; the hosted set in
 * dsh-instance's `bundled/` byte-identical to the top-level tarballs. The store's contents are not
 * checked: the documented offline add writes into it (pnpm records each local tarball), and it is a
 * local aid that is never published.
 * @returns {string[]} the problems found; empty when the release is intact.
 */
function check(out) {
  if (!fs.existsSync(out)) return ['no release at ' + out]
  const nameOf = Object.fromEntries(PACKAGES.map((entry) => [entry.key, readJson(path.join(WORKSPACE_ROOT, entry.folder, SCRATCH.manifest)).name]))
  const tarball = (key) => LAYOUT.tarball(nameOf[key], VERSION)
  const expected = PACKAGES.map((entry) => tarball(entry.key)).sort()
  const present = tarballsIn(out)
  const problems = missingArtifacts(out, expected, present)
  verifyTarballs(out, present, problems)
  verifyHosted(out, present, problems, { SET_CARRIER, HOSTED_SET, tarball })
  return problems
}

function main(argv) {
  const values = readPackArgs(argv, CLI)
  if (values === undefined) return CLI.exit.usage
  const out = path.resolve(values[CLI.out] ?? RELEASE_DIR)
  if (values[CLI.check]) return reportPack(out, check(out), CLI.exit)
  if (!replaceable(out)) {
    process.stderr.write(CLI.refuseOut(out))
    return CLI.exit.usage
  }
  const files = build(out)
  return reportPack(out, check(out), CLI.exit, files)
}

process.exitCode = main(process.argv.slice(2))
