/**
 * F08: the private fishball-mail-triage package (amenities/mail-triage) is removed without replacement.
 * Requirements R1-R6 of the F08 brief: the folder is gone; no workspace list, lockfile record, manifest
 * dependency field, build inventory (client-stamps CLIENT_COPIES, the release PACKAGES / INSTALL_SETS) or
 * startup patch row names it; its third-party dependencies (imapflow, mailparser) left the lock with every
 * package only they needed. Every inventory also keeps the surviving packages (shared, heartbeat,
 * taskboard, consultant, core), so no case passes on an empty or unreadable inventory. Inventories that
 * export nothing public are read as text, as the root package's other checkout tests do.
 * R7 (wake-source's WAKE_PRODUCER key and the page's hidden mail pattern stay) is HOST-PARITY-06.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { INSTALL_SETS, PACKAGES } from '../dsh-fishball/scripts/release/constants.mjs'
import { constantOf, sourceOf } from './support/source-constants.mjs'

const REPO = path.join(import.meta.dirname, '..')

const REMOVED = Object.freeze({
  folder: 'amenities/mail-triage',
  name: 'fishball-mail-triage',
  /** Its own third-party dependencies (R3), which nothing else in the repository uses. */
  thirdParty: Object.freeze(['imapflow', 'mailparser']),
  /** Any startup row of a mail handler (R6), by its id or the package it loads. */
  mailRow: /mail/i,
})
/** The surviving Fishball packages: release key, folder, npm name. */
const SURVIVORS = Object.freeze([
  Object.freeze({ key: 'fishballShared', folder: 'dsh-fishball/packages/shared', name: 'fishball-shared' }),
  Object.freeze({ key: 'heartbeat', folder: 'amenities/heartbeat', name: 'fishball-heartbeat' }),
  Object.freeze({ key: 'taskboard', folder: 'amenities/taskboard', name: 'fishball-taskboard' }),
  Object.freeze({ key: 'consultant', folder: 'amenities/consultant', name: 'fishball-consultant' }),
  Object.freeze({ key: 'core', folder: 'dsh-fishball/packages/core', name: 'fishball-core' }),
])
const AMENITY_KEYS = Object.freeze(['heartbeat', 'taskboard', 'consultant'])

const MANIFEST = Object.freeze({
  file: 'package.json',
  /** npm's dependency fields; bundleDependencies has two spellings and may be an array (or true). */
  maps: Object.freeze(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']),
  bundles: Object.freeze(['bundleDependencies', 'bundledDependencies']),
  /** Not the repository's own manifests: installed packages, and dot folders (git, runtime output, agent worktrees). */
  skipped: (entry) => entry === 'node_modules' || entry.startsWith('.'),
})
/** The workspace lists (R2): each manifest and the folder its entries are relative to. */
const WORKSPACE_LISTS = Object.freeze([
  Object.freeze({ label: 'root package.json', manifest: 'package.json' }),
  Object.freeze({ label: 'dsh-fishball/package.json', manifest: 'dsh-fishball/package.json' }),
])
const INTEGRATION_RELEASE = Object.freeze({
  manifest: 'dsh-fishball/packages/integration-release/package.json',
  dependencies: Object.freeze(['fishball-core', 'fishball-ui', 'fishball-shared', 'fishball-heartbeat', 'fishball-taskboard', 'fishball-consultant']),
})
const LOCK = Object.freeze({
  file: 'package-lock.json',
  root: '',
  modules: 'node_modules/',
  nested: '/node_modules/',
  /** Edges npm installs for any package record; a workspace (or the root) also installs its devDependencies. */
  edges: Object.freeze(['dependencies', 'optionalDependencies', 'peerDependencies']),
  workspaceEdges: Object.freeze(['devDependencies']),
})
/** The client-stamps inventory (R5): CLIENT_COPIES is module-private, so its expression is read as text. */
const STAMPS = Object.freeze({
  script: 'scripts/client-stamps.mjs',
  constant: 'CLIENT_COPIES',
  helper: 'kitCopy',
  bareString: /\bconst (\w+) = '([^']*)'/g,
  /** The kit copies that remain (folder and ModuleLoader id). */
  kitCopies: Object.freeze([
    Object.freeze({ folder: 'amenities/heartbeat', toId: 'fishball-heartbeat' }),
    Object.freeze({ folder: 'amenities/consultant', toId: 'fishball-consultant' }),
    Object.freeze({ folder: 'dsh-connector/packages/dsh-connector', toId: 'dsh-agent-connector' }),
    Object.freeze({ folder: '.', toId: 'dsh-fishball-bundle' }),
  ]),
})
/**
 * The startup patches (R6). The root package has no yaml parser, so inserted rows are read from the
 * files' layout (as bundle-packaging.test.mjs does): an insert row sits at four spaces, as
 * `- id: X` with `name: Y` on the next line, or as a flow row `- { id: X, name: Y }`.
 */
const PATCH = Object.freeze({
  row: /^ {4}- (?:\{ *id: *([^,}\s]+) *, *name: *([^,}]+?) *[,}]|id: *(\S+)\n {6}name: *(.+?) *$)/gm,
  quotes: /^(['"])(.*)\1$/,
  comment: /^\s*#/,
  eol: '\n',
  files: Object.freeze([
    Object.freeze({ label: 'fishball-core', file: 'dsh-fishball/packages/core/cordis.patch.yml', kept: Object.freeze(['fishball-heartbeat', 'fishball-taskboard', 'fishball-consultant']) }),
    Object.freeze({ label: 'root bundle', file: 'cordis.patch.yml', kept: Object.freeze(['dsh-connector', 'dsh-instance']) }),
  ]),
})

const readJson = (relative) => JSON.parse(sourceOf(relative))
const repoPath = (...parts) => path.posix.normalize(path.posix.join(...parts))

/** Every package.json of the repository (repo-relative), outside installed and dot folders. */
function manifests(dir = '') {
  return fs.readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
    if (MANIFEST.skipped(entry.name)) return []
    const relative = dir ? dir + '/' + entry.name : entry.name
    if (entry.isDirectory()) return manifests(relative)
    return entry.isFile() && entry.name === MANIFEST.file ? [relative] : []
  })
}

/** The dependency fields of one manifest that name `name`. */
function fieldsNaming(manifest, name) {
  const inMaps = MANIFEST.maps.filter((field) => Object.hasOwn(manifest[field] ?? {}, name))
  const inBundles = MANIFEST.bundles.filter((field) => Array.isArray(manifest[field]) && manifest[field].includes(name))
  return [...inMaps, ...inBundles]
}

/** A workspace list's entries as repo-relative folders, globs (`dir/prefix*`) expanded to the folders that hold a manifest. */
function workspaceFolders({ manifest }) {
  const base = path.posix.dirname(manifest)
  return readJson(manifest).workspaces.flatMap((entry) => {
    const folder = repoPath(base, entry)
    if (!folder.includes('*')) return [folder]
    const parent = path.posix.dirname(folder)
    const prefix = path.posix.basename(folder).split('*')[0]
    return fs.readdirSync(path.join(REPO, parent)).filter((name) => name.startsWith(prefix))
      .map((name) => parent + '/' + name).filter((dir) => fs.existsSync(path.join(REPO, dir, MANIFEST.file)))
  })
}

/** The record key `name` resolves to from record `from`, by Node's node_modules lookup. */
function resolveRecord(packages, from, name) {
  for (let base = from; ; ) {
    const key = (base ? base + '/' : '') + LOCK.modules + name
    if (Object.hasOwn(packages, key)) return key
    if (base === LOCK.root) return undefined
    const cut = base.lastIndexOf(LOCK.nested)
    base = cut >= 0 ? base.slice(0, cut) : LOCK.root
  }
}

/**
 * Lock records no installation reaches (what removing a dependent leaves behind). The roots are the
 * root, every workspace and the root node_modules link npm makes for each workspace.
 */
function orphanRecords(lock) {
  const { packages } = lock
  const workspaces = Object.keys(packages).filter((key) => !key.includes(LOCK.modules))
  const links = Object.keys(packages).filter((key) => packages[key].link === true && workspaces.includes(packages[key].resolved))
  const seen = new Set()
  const visit = (key) => {
    if (key === undefined || seen.has(key)) return
    seen.add(key)
    const record = packages[key]
    if (record.link) return visit(Object.hasOwn(packages, record.resolved) ? record.resolved : undefined)
    const fields = workspaces.includes(key) ? [...LOCK.edges, ...LOCK.workspaceEdges] : LOCK.edges
    for (const field of fields) for (const name of Object.keys(record[field] ?? {})) visit(resolveRecord(packages, key, name))
  }
  ;[...workspaces, ...links].forEach(visit)
  return Object.keys(packages).filter((key) => !seen.has(key))
}

/** The package name of a lock record key (`node_modules/@s/a/node_modules/b` -> `b`); undefined for a workspace. */
function recordName(key) {
  const at = key.lastIndexOf(LOCK.modules)
  return at < 0 ? undefined : key.slice(at + LOCK.modules.length)
}

/** Every place a lock names `name` (a record, a dependency) or its workspace `folder`, if any (one line each). */
function lockMentions(lock, name, folder) {
  const isFolder = (value) => folder !== undefined && value === folder
  const hits = []
  for (const [key, record] of Object.entries(lock.packages)) {
    if (isFolder(key) || recordName(key) === name) hits.push('record ' + JSON.stringify(key))
    if (isFolder(record.resolved)) hits.push('link ' + JSON.stringify(key) + ' -> ' + folder)
    for (const field of fieldsNaming(record, name)) hits.push(JSON.stringify(key) + ' ' + field)
    if ((record.workspaces ?? []).some((entry) => isFolder(repoPath(entry)))) hits.push(JSON.stringify(key) + ' workspaces')
  }
  return hits
}

/** CLIENT_COPIES as rows `{folder, toId}`: kit copies through a recorder of the helper's arguments. */
function clientCopies() {
  const source = sourceOf(STAMPS.script)
  const strings = Object.fromEntries([...source.matchAll(STAMPS.bareString)].map((match) => [match[1], match[2]]))
  const scope = { ...strings, [STAMPS.helper]: (folder, toId) => ({ folder, toId }) }
  return constantOf(source, STAMPS.constant, scope).map((copy) => ({ folder: copy.folder ?? path.posix.dirname(copy.to), toId: copy.toId }))
}

/** The rows a patch inserts, `{id, name}`, read from its layout (comments dropped first). */
function insertedRows(file) {
  const text = sourceOf(file).split(PATCH.eol).filter((line) => !PATCH.comment.test(line)).join(PATCH.eol)
  const unquote = (value) => value.replace(PATCH.quotes, '$2')
  return [...text.matchAll(PATCH.row)].map((m) => ({ id: m[1] ?? m[3], name: unquote(m[2] ?? m[4]) }))
}

// ---- the oracles' own decision tables (synthetic inputs, no repository file) ----

test('F08-ORACLE-01 fieldsNaming: each dependency field kind is a partition; prose and bundle-all are not', () => {
  const n = REMOVED.name
  const cases = [
    { input: { dependencies: { [n]: '1' } }, expected: ['dependencies'] },
    { input: { devDependencies: { [n]: '1' } }, expected: ['devDependencies'] },
    { input: { peerDependencies: { [n]: '*' } }, expected: ['peerDependencies'] },
    { input: { optionalDependencies: { [n]: '1' } }, expected: ['optionalDependencies'] },
    { input: { bundleDependencies: [n] }, expected: ['bundleDependencies'] },
    { input: { bundledDependencies: [n] }, expected: ['bundledDependencies'] },
    { input: { bundleDependencies: true, dependencies: { other: '1' } }, expected: [] },
    { input: { description: n, dependencies: { [n + '-x']: '1' } }, expected: [] },
    { input: {}, expected: [] },
  ]
  for (const { input, expected } of cases) assert.deepEqual(fieldsNaming(input, n), expected, JSON.stringify(input))
})

test('F08-ORACLE-02 orphanRecords: reachability through deps, nesting, links, peers and workspace devDependencies only', () => {
  const lock = { packages: {
    '': { workspaces: ['ws', 'ws2'], dependencies: { a: '1' } },
    ws: { devDependencies: { d: '1' } },
    'node_modules/ws-link': { resolved: 'ws', link: true },
    ws2: { dependencies: { f: '1' } },
    'node_modules/ws2-link': { resolved: 'ws2', link: true },
    'ws2/node_modules/f': {},
    'node_modules/a': { dependencies: { b: '1' }, peerDependencies: { p: '1' } },
    'node_modules/a/node_modules/b': { dependencies: { c: '1' } },
    'node_modules/c': {},
    'node_modules/p': {},
    'node_modules/d': { devDependencies: { e: '1' } },
    'node_modules/e': {},
    'node_modules/orphan': { dependencies: { c: '1' } },
  } }
  assert.deepEqual(orphanRecords(lock).sort(), ['node_modules/e', 'node_modules/orphan'])
})

// ---- R1: the folder ----

test('F08-R1-01 amenities/mail-triage does not exist; its sibling amenities do', () => {
  assert.equal(fs.existsSync(path.join(REPO, REMOVED.folder)), false, REMOVED.folder)
  for (const key of AMENITY_KEYS) {
    const { folder } = SURVIVORS.find((s) => s.key === key)
    assert.ok(fs.existsSync(path.join(REPO, folder, MANIFEST.file)), folder)
  }
})

// ---- R2: both workspace lists ----

for (const list of WORKSPACE_LISTS) {
  test('F08-R2 ' + list.label + ': no mail-triage entry; every surviving package still listed', () => {
    const raw = readJson(list.manifest).workspaces
    assert.deepEqual(raw.filter((entry) => entry.includes(path.posix.basename(REMOVED.folder))), [], 'raw entries')
    const folders = workspaceFolders(list)
    assert.equal(folders.includes(REMOVED.folder), false, JSON.stringify(folders))
    assert.deepEqual(SURVIVORS.filter((s) => !folders.includes(s.folder)).map((s) => s.folder), [], 'missing survivors')
  })
}

// ---- R3: the lockfile ----

test('F08-R3-01 package-lock.json: no workspace, record, link or dependency names fishball-mail-triage', () => {
  assert.deepEqual(lockMentions(readJson(LOCK.file), REMOVED.name, REMOVED.folder), [])
})

test('F08-R3-02 package-lock.json: imapflow and mailparser have no record at any depth, nor any dependent', () => {
  const lock = readJson(LOCK.file)
  const hits = REMOVED.thirdParty.flatMap((name) => lockMentions(lock, name, undefined).map((hit) => name + ': ' + hit))
  assert.deepEqual(hits, [])
})

test('F08-R3-03 package-lock.json: no record is left that only the removed package needed (no orphans)', () => {
  assert.deepEqual(orphanRecords(readJson(LOCK.file)), [])
})

test('F08-R3-04 package-lock.json: every root workspace keeps its record and its node_modules link', () => {
  const { packages } = readJson(LOCK.file)
  const folders = workspaceFolders(WORKSPACE_LISTS[0])
  assert.deepEqual(SURVIVORS.filter((s) => !folders.includes(s.folder)).map((s) => s.folder), [], 'control: survivors among the workspaces')
  const problems = folders.flatMap((folder) => {
    const { name } = readJson(folder + '/' + MANIFEST.file)
    const link = packages[LOCK.modules + name]
    return [
      ...(Object.hasOwn(packages, folder) ? [] : ['no record ' + folder]),
      ...(link?.link === true && link.resolved === folder ? [] : ['no link ' + LOCK.modules + name + ' -> ' + folder]),
    ]
  })
  assert.deepEqual(problems, [])
})

// ---- R4: manifests ----

test('F08-R4-01 no package.json outside node_modules names fishball-mail-triage in any dependency field', () => {
  const all = manifests()
  const required = [MANIFEST.file, ...SURVIVORS.map((s) => s.folder + '/' + MANIFEST.file), INTEGRATION_RELEASE.manifest]
  assert.deepEqual(required.filter((file) => !all.includes(file)), [], 'control: the walk reaches the known manifests')
  const hits = all.flatMap((file) => fieldsNaming(readJson(file), REMOVED.name).map((field) => file + ' ' + field))
  assert.deepEqual(hits, [])
})

test('F08-R4-02 fishball-integration-release depends on exactly the surviving Fishball packages', () => {
  const manifest = readJson(INTEGRATION_RELEASE.manifest)
  assert.deepEqual(fieldsNaming(manifest, REMOVED.name), [])
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}).sort(), [...INTEGRATION_RELEASE.dependencies].sort())
})

// ---- R5: build inventories ----

test('F08-R5-01 release PACKAGES: no mail package; shared, the three amenities and core, in their folders', () => {
  assert.deepEqual(PACKAGES.filter((p) => REMOVED.mailRow.test(p.key) || p.folder === REMOVED.folder).map((p) => p.key), [])
  assert.deepEqual(SURVIVORS.filter((s) => !PACKAGES.some((p) => p.key === s.key && p.folder === s.folder)).map((s) => s.key), [])
})

test('F08-R5-02 release INSTALL_SETS: no mail set or member; standalone core and each amenity alone remain', () => {
  const members = Object.entries(INSTALL_SETS).flatMap(([set, keys]) => [set, ...keys])
  assert.deepEqual(members.filter((key) => REMOVED.mailRow.test(key)), [])
  assert.deepEqual(INSTALL_SETS.standalone, ['core'])
  for (const key of AMENITY_KEYS) assert.deepEqual(INSTALL_SETS[key], [key], key)
})

test('F08-R5-03 client-stamps CLIENT_COPIES: no copy into amenities/mail-triage or for fishball-mail-triage; the other kit copies remain', () => {
  const copies = clientCopies()
  assert.deepEqual(copies.filter((c) => c.folder === REMOVED.folder || c.toId === REMOVED.name), [])
  assert.deepEqual(STAMPS.kitCopies.filter((want) => !copies.some((c) => c.folder === want.folder && c.toId === want.toId)), [], JSON.stringify(copies))
})

// ---- R6: startup rows ----

for (const patch of PATCH.files) {
  test('F08-R6 ' + patch.label + ' cordis.patch.yml inserts no mail row; ' + patch.kept.join(', ') + ' remain', () => {
    const rows = insertedRows(patch.file)
    assert.deepEqual(rows.filter((r) => REMOVED.mailRow.test(r.id) || REMOVED.mailRow.test(r.name)), [])
    assert.deepEqual(patch.kept.filter((id) => !rows.some((r) => r.id === id)), [], JSON.stringify(rows))
    const live = sourceOf(patch.file).split(PATCH.eol).filter((line) => !PATCH.comment.test(line))
    assert.deepEqual(live.filter((line) => line.includes(REMOVED.name)), [])
  })
}
