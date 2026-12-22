/**
 * The release folder as written (requirements 1–7 of the user's release brief of 2026-11-17): its layout,
 * SHA256SUMS and PUBLISH.md, each tarball's manifest and contents. Every row reads all tarballs and
 * names each failing one, so a tarball is one partition of a row rather than a row of its own.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { caseTest } from 'fishball-test-helpers/cases'
import { WORKSPACE_ROOT, packageByName } from 'fishball-test-helpers/packages'
import { CASE, CORE_CLOSURE, FIELDS, FISHBALL, LIBRARIES, MANIFEST, PACK, PACK_SCRIPT, RELEASE, RELEASE_CATALOG, RELEASED, STAGED, TESTS_RULE, VERSION, tarballName } from '../constants.mjs'
import { describeEntry, isDirectory, isLink, isRegular, json, tarListing } from '../support/archive.mjs'
import { docLines, isJunk, releaseCase, releaseDir, resolveIn, sha256, tarball } from '../support/release.mjs'
import { everyPartition, show, tail } from '../support/report.mjs'
import { packedFiles } from '../support/scan.mjs'

const lines = (doc) => docLines(doc).filter((l) => l !== '')
/** Published package locations are Git-root-relative, not Fishball-component-relative. */
const repositoryDir = (name) => path.relative(WORKSPACE_ROOT, packageByName(name).abs).split(path.sep).join('/')
/** The release tarballs that list `lib` as a runtime dependency. */
const importersOf = (lib) => RELEASED.filter((n) => n !== lib && Object.hasOwn(tarball(n).manifest?.[FIELDS.runtime] ?? {}, lib))
/** `problemsOf(name, tarball)` over every release tarball, each problem prefixed with its tarball. */
const everyTarball = (problemsOf) => RELEASED.flatMap((name) => problemsOf(name, tarball(name)).map((p) => `${tarballName(name)}: ${p}`))

/** Requirements 1 and 2 and REL-DT-01 on a top-level manifest. */
function manifestProblems(name, m) {
  if (m === null) return ['no package/package.json']
  const peers = m[MANIFEST.peerField] ?? {}
  const dshRange = m.engines?.[MANIFEST.dshEngine]
  return [
    [m.name === name, `name ${show(m.name)} is not ${show(name)}`],
    [m.version === VERSION, `version ${show(m.version)} is not ${VERSION}`],
    [m.engines?.node === MANIFEST.enginesNode, `engines.node ${show(m.engines?.node)}`],
    // A library carries no engines.dsh; a plugin carries exactly the release's range (its BVA is in observation.test.mjs).
    [LIBRARIES.includes(name) ? dshRange === undefined : dshRange === MANIFEST.enginesDsh, `engines.dsh ${show(dshRange)}`],
    [m.license === MANIFEST.license, `license ${show(m.license)}`],
    [typeof m.description === 'string' && m.description.trim() !== '', 'description is empty'],
    [typeof m.repository?.url === 'string' && m.repository.url.includes(MANIFEST.repositoryUrlPart), `repository.url ${show(m.repository?.url)}`],
    // The folder every manifest names is the package's repository folder (the catalogue's, by name).
    [m.repository?.directory === repositoryDir(name), `repository.directory ${show(m.repository?.directory)} is not ${show(repositoryDir(name))}`],
    [m.publishConfig?.tag === MANIFEST.publishTag, `publishConfig.tag ${show(m.publishConfig?.tag)}`],
    [m.private !== true, 'private: true'],
    ...MANIFEST.zodForbiddenFields.map((f) => [!Object.hasOwn(m[f] ?? {}, MANIFEST.zod), `${MANIFEST.zod} in ${f}`]),
    ...(MANIFEST.mcpPins[name] ?? []).map(({ name: dep, version }) => [m.dependencies?.[dep] === version, `dependencies.${dep} ${show(m.dependencies?.[dep])}; expected ${version}`]),
    [!Object.hasOwn(peers, MANIFEST.zod) || peers[MANIFEST.zod] === MANIFEST.zodRange, `zod peer range ${show(peers[MANIFEST.zod])}`],
    ...Object.entries(peers).filter(([peer]) => peer.startsWith(MANIFEST.hostScope)).map(([peer, range]) => [range === MANIFEST.hostPeerRange, `peer ${peer} range ${show(range)}`]),
    // Requirement 2: every entry on another released package names exactly VERSION.
    ...MANIFEST.exactInternalFields.flatMap((f) => Object.entries(m[f] ?? {}).filter(([dep]) => RELEASED.includes(dep) && dep !== name).map(([dep, range]) => [range === VERSION, `${f}.${dep} = ${show(range)}`])),
  ].filter(([ok]) => !ok).map(([, what]) => what)
}
/** Requirement 3: each importer bundles a byte-identical real copy of the library's shipped files; no other package ships one. */
function libraryCopyProblems(lib) {
  const own = new Map([...tarball(lib).files].filter(([, e]) => isRegular(e)))
  const importers = importersOf(lib)
  const prefix = PACK.nodeModules + '/' + lib + '/'
  return everyTarball((name, { files, manifest }) => {
    if (name === lib) return []
    const copy = new Map([...files].filter(([rel]) => rel.startsWith(prefix)).map(([rel, e]) => [rel.slice(prefix.length), e]))
    if (!importers.includes(name)) return copy.size > 0 ? [`does not list ${lib} but ships ${prefix}`] : []
    return [
      ...(FIELDS.bundled.some((f) => (manifest[f] ?? []).includes(lib)) ? [] : [lib + ' is not bundled']),
      ...[...own].flatMap(([rel, e]) => {
        const c = copy.get(rel)
        if (c === undefined) return [`lacks ${prefix}${rel}`]
        if (!isRegular(c)) return [describeEntry(c) + ' is not a regular file']
        return c.data.equals(e.data) ? [] : [`${prefix}${rel} differs from ${tarballName(lib)}`]
      }),
      ...[...copy].filter(([rel, c]) => !isDirectory(c) && !own.has(rel)).map(([, c]) => `${describeEntry(c)} is not one of ${lib}'s files`),
    ]
  })
}
/** Requirement 4: every non-peer dependency of core and of every package it bundles resolves inside the tarball. */
function closureProblems(files) {
  const problems = []
  const seen = new Set()
  const queue = ['']
  while (queue.length) {
    const dir = queue.shift()
    const manifest = json(files.get(path.posix.join(dir, PACK.manifest)))
    for (const f of CORE_CLOSURE.walkFields) for (const name of Object.keys(manifest[f] ?? {})) {
      const found = resolveIn((rel) => files.has(rel), dir, name)
      if (found === null) { problems.push(`${dir || PACK.prefix}: ${f}.${name} is not bundled`); continue }
      const next = path.posix.dirname(found)
      if (!seen.has(next)) { seen.add(next); queue.push(next) }
    }
  }
  return problems
}

export function registerArtifactCases() {
  caseTest(CASE.catalog, 'catalog', 'release packs fishball-shared, the amenities, then core that bundles them (no umbrella, no consultant); core installs everything, each amenity alone', async () => {
    const { PACKAGES, INSTALL_SETS } = await import(pathToFileURL(PACK_SCRIPT.catalog).href)
    const { members, carrier, packages, installSets } = RELEASE_CATALOG
    assert.deepEqual(PACKAGES.map((pkg) => pkg.key), packages)
    const atCarrier = PACKAGES.findIndex((pkg) => pkg.key === carrier)
    for (const member of members) {
      const atMember = PACKAGES.findIndex((pkg) => pkg.key === member)
      assert.ok(atMember < atCarrier, member + ' must precede core in publish order')
      assert.equal(PACKAGES[atMember].folder, repositoryDir(FISHBALL[member]))
    }
    assert.deepEqual(JSON.parse(JSON.stringify(INSTALL_SETS)), installSets)
  })
  releaseCase(CASE.oracle, 'tar', 'the parsed entries of every release tarball are exactly what tar -tzf lists', async () => {
    await everyPartition(RELEASED, async (name) => {
      const { file, entries } = tarball(name)
      const r = await tarListing(file)
      assert.equal(r.code, 0, tail(r.output))
      assert.deepEqual(entries.map((e) => e.path).sort(), r.stdout.split(RELEASE.lineBreak).filter(Boolean).sort())
    }, tarballName)
  })
  releaseCase(CASE.layout, 'files', `the release holds every package tarball as a file, ${[...RELEASE.docs, RELEASE.offlineStore].join(', ')} non-empty and the warmed ${RELEASE.store}/ and ${RELEASE.cache}/ non-empty`, () => {
    const at = (name) => path.join(releaseDir(), name)
    assert.deepEqual([
      ...RELEASED.map(tarballName).filter((t) => !fs.existsSync(at(t)) || !fs.statSync(at(t)).isFile()).map((t) => t + ' is not a file'),
      ...[...RELEASE.docs, RELEASE.offlineStore].filter((d) => !fs.existsSync(at(d)) || fs.statSync(at(d)).size === 0).map((d) => d + ' is missing or empty'),
      ...[RELEASE.store, RELEASE.cache].filter((d) => !fs.existsSync(at(d)) || !fs.statSync(at(d)).isDirectory() || fs.readdirSync(at(d)).length === 0).map((d) => d + '/ is missing or empty'),
    ], [])
  })
  releaseCase(CASE.extras, 'tgz', `the release holds exactly the ${RELEASED.length} package tarballs and no other .tgz`, () => {
    assert.deepEqual(fs.readdirSync(releaseDir()).filter((f) => f.endsWith(RELEASE.tarballSuffix)).sort(), RELEASED.map(tarballName).sort())
  })
  releaseCase(CASE.sums, 'lines', `every ${RELEASE.sums} line is "<64 lowercase hex>  <file name>", one per tarball, each matching the file's sha256`, () => {
    const all = lines(RELEASE.sums)
    assert.deepEqual(all.filter((l) => !RELEASE.sumLine.test(l)), [])
    const named = all.map((l) => RELEASE.sumLine.exec(l)).map(([, digest, name]) => ({ digest, name }))
    assert.deepEqual(named.map((n) => n.name).sort(), RELEASED.map(tarballName).sort())
    assert.deepEqual(named.filter((n) => sha256(fs.readFileSync(path.join(releaseDir(), n.name))) !== n.digest).map((n) => n.name), [])
  })
  releaseCase(CASE.publish, 'lines', 'PUBLISH.md has exactly one npm publish line per release tarball, with the alpha tag, each library before its importers', () => {
    const text = docLines(RELEASE.publish).filter((l) => RELEASE.publishLine.test(l))
    const published = text.map((l) => RELEASE.publishLine.exec(l)[1])
    assert.deepEqual([...published].sort(), RELEASED.map(tarballName).sort())
    assert.deepEqual(text.filter((l) => !l.includes('--tag ' + MANIFEST.publishTag)), [], 'publish lines without --tag ' + MANIFEST.publishTag)
    const early = LIBRARIES.flatMap((lib) => importersOf(lib).filter((n) => published.indexOf(tarballName(lib)) > published.indexOf(tarballName(n))).map((n) => `${n} before ${lib}`))
    assert.deepEqual(early, [])
  })
  releaseCase(CASE.manifest, 'tarballs', `every tarball's package.json: name, version, engines (${CASE.engines}: engines.dsh on plugins only), license, description, repository, publishConfig, not private, zod and host peers, internal deps exactly ${VERSION} (${CASE.peers})`, () => {
    assert.deepEqual(everyTarball((name, { manifest }) => manifestProblems(name, manifest)), [])
  })
  releaseCase(CASE.links, 'tarballs', 'no tarball holds a symlink or hard-link entry', () => {
    assert.deepEqual(everyTarball((name, { entries }) => entries.filter(isLink).map(describeEntry)), [])
  })
  releaseCase(CASE.junk, 'tarballs', `no tarball holds test or runtime junk, bundled node_modules included (${CASE.tests}: no tests/ folder; fishball-core's ui/tests must not ship)`, () => {
    assert.deepEqual(everyTarball((name, { files }) => [...files.keys()].filter((f) => isJunk(f) || TESTS_RULE.folder.test(f))), [])
  })
  releaseCase(CASE.dryRun, 'tarballs', "npm pack --dry-run of each package's folder lists its tarball's paths (less the staged node_modules/)", async () => {
    await everyPartition(RELEASED, async (name) => {
      const packed = [...tarball(name).files].filter(([rel, e]) => rel !== '' && (isRegular(e) || isLink(e)) && !STAGED.some((re) => re.test(rel))).map(([rel]) => rel).sort()
      assert.deepEqual(await packedFiles(name), packed)
    }, tarballName)
  })
  for (const lib of LIBRARIES) {
    releaseCase(CASE.bundling, lib, `every package listing ${lib} in dependencies bundles a byte-identical real copy of its shipped files; no other package ships one`, () => {
      assert.ok(importersOf(lib).length > 0, 'no release tarball lists ' + lib)
      assert.deepEqual(libraryCopyProblems(lib), [])
    })
  }
  releaseCase(CASE.closure, CORE_CLOSURE.owner, `${tarballName(CORE_CLOSURE.owner)} bundles ${CORE_CLOSURE.mcpClient.name} ${CORE_CLOSURE.mcpClient.version} and every non-peer dependency of itself and of every package it bundles`, () => {
    const { files } = tarball(CORE_CLOSURE.owner)
    const entry = files.get(path.posix.join(PACK.nodeModules, CORE_CLOSURE.mcpClient.name, PACK.manifest))
    assert.equal(entry && json(entry).version, CORE_CLOSURE.mcpClient.version, CORE_CLOSURE.mcpClient.name + ' is not bundled at its pin')
    assert.deepEqual(closureProblems(files), [])
  })
}