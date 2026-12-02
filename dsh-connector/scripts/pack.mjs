#!/usr/bin/env node
/**
 * REL-PACK: one command that turns a clean checkout into the V3 release (task REL-PACK items 2,
 * 3, 5, 6; the user's release brief of 2026-11-17).
 *
 *   node scripts/pack.mjs [--out <dir>]               pack the tarballs, the checksums, the
 *                                                     offline pnpm store and the two documents
 *   node scripts/pack.mjs --check [--out <dir>]       re-verify an existing release, offline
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
import { CLI, DIST_TAG, HOSTED_SET, ISOLATION, LAYOUT, MANIFEST, MONOREPO, PACKAGES, RELEASE_ROOT, SCRATCH, SET_CARRIER } from './release/constants.mjs'
import { isolate } from './release/tools.mjs'
import { bundledNames } from './release/stage.mjs'
import * as config from './release/constants.mjs'
import { writeDocuments } from './release/documents.mjs'
import { buildRelease, packTools, readJson, readPackArgs, reportPack } from './release/pack-tools.mjs'

const { verifyTarballs, verifyHosted, tarballsIn, replaceable, missingArtifacts } = packTools({ LAYOUT, ISOLATION })

/** Every package with its checkout manifest, keyed as PACKAGES. */
function catalogue() {
  return Object.fromEntries(PACKAGES.map((entry) => {
    const root = path.join(MONOREPO, entry.folder)
    const file = path.join(root, SCRATCH.manifest)
    const manifest = readJson(file)
    // Versions become path components before npm validates them as semver.
    if (typeof manifest.version !== 'string' || !MANIFEST.versionSegment.test(manifest.version)) throw new Error(file + ' has an invalid version')
    return [entry.key, { ...entry, root, manifest }]
  }))
}

/**
 * The manifest a package ships with. The checkout's manifest is the source: REL-PACK sets the
 * release fields there (the user's 2026-11-17 list), so this refuses a manifest that drifted from
 * them rather than rewriting it silently.
 */
function releaseManifest(entry, byName) {
  const manifest = entry.manifest
  const problems = []
  if (manifest.private) problems.push('private')
  if (!manifest.description) problems.push('description')
  if (manifest.license !== MANIFEST.license) problems.push('license')
  if (manifest.repository?.url !== MANIFEST.repository.url || manifest.repository?.directory !== entry.folder) problems.push('repository')
  if (manifest.publishConfig?.tag !== DIST_TAG) problems.push('publishConfig.tag')
  if (manifest.engines?.node !== MANIFEST.engines.node) problems.push('engines.node')
  if (!entry.library && manifest.engines?.dsh !== MANIFEST.engines.dsh) problems.push('engines.dsh')
  if (entry.library && manifest.engines?.dsh !== undefined) problems.push('engines.dsh on a library')
  for (const [dependency, range] of Object.entries(manifest.dependencies ?? {})) {
    const local = byName.get(dependency)
    if (local && range !== local.manifest.version) problems.push('dependency ' + dependency + '@' + range)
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
function build(out, packages) {
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), SCRATCH.prefix))
  try {
    const env = isolate(scratch)
    const byName = new Map(Object.values(packages).map((entry) => [entry.manifest.name, entry]))
    return buildRelease(out, scratch, packages, env, {
      lookup: (name) => byName.get(name), isLocal: (name) => byName.has(name),
      validate: (entry) => releaseManifest(entry, byName), writeDocuments,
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
function check(out, packages) {
  if (!fs.existsSync(out)) return ['no release at ' + out]
  const tarball = (key) => LAYOUT.tarball(packages[key].manifest)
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
  const packages = catalogue()
  // The connector labels the release; the other packages keep their own versions.
  const out = path.resolve(values[CLI.out] ?? path.join(RELEASE_ROOT, packages.connector.manifest.version))
  if (values[CLI.check]) return reportPack(out, check(out, packages), CLI.exit)
  if (!replaceable(out)) {
    process.stderr.write(CLI.refuseOut(out))
    return CLI.exit.usage
  }
  const files = build(out, packages)
  return reportPack(out, check(out, packages), CLI.exit, files)
}

process.exitCode = main(process.argv.slice(2))
