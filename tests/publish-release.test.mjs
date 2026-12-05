import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { RELEASE, distTagFor, repositoryOf, verify } from '../scripts/publish-release.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../scripts/publish-release.mjs', import.meta.url));
const EXIT = Object.freeze({ ok: 0, failed: 1, pending: 2, usage: 64 });
// The 11 release packages in publish order (owner decision 2026-12-05: the amenities umbrellas are gone,
// their members are dependencies of the host packages, so the members come before their hosts).
const ORDER = Object.freeze(['dsh-connector-shared', 'fishball-shared', 'dsh-connector-adapter', 'dsh-connector-watchdog',
  'dsh-agent-connector', 'fishball-heartbeat', 'fishball-taskboard', 'fishball-consultant', 'fishball-core',
  'dsh-instance', 'dsh-fishball-bundle']);
// Each release package's folder, for the dependency-order check against the real manifests.
const FOLDERS = Object.freeze({
  'dsh-connector-shared': 'dsh-connector/packages/dsh-connector-shared',
  'fishball-shared': 'dsh-fishball/packages/shared',
  'dsh-connector-adapter': 'dsh-connector/packages/dsh-connector-adapter',
  'dsh-connector-watchdog': 'amenities/watchdog',
  'dsh-agent-connector': 'dsh-connector/packages/dsh-connector',
  'fishball-heartbeat': 'amenities/heartbeat',
  'fishball-taskboard': 'amenities/taskboard',
  'fishball-consultant': 'amenities/consultant',
  'fishball-core': 'dsh-fishball/packages/core',
  'dsh-instance': 'dsh-fishball-instance/packages/dsh-instance',
  'dsh-fishball-bundle': '.',
});
const C = Object.freeze({
  tempPrefix: 'publish-release-',
  version: Object.freeze({ alpha: '1.2.0-alpha.1', plain: '1.2.0', rc: '1.2.0-rc.2', other: '1.2.1' }),
  tag: Object.freeze({ latest: 'latest', alpha: 'alpha', next: 'next' }),
  repository: 'github.com/Arrosam/dsh-fishball',
  repositoryUrl: 'git+https://github.com/Arrosam/dsh-fishball.git',
  wrongRepositoryUrl: 'git+https://github.com/arrosam/dsh-fishball.git',
  outsider: 'left-pad',
  stray: 'stray-1.0.0.tgz',
  tgz: '.tgz',
  manifest: 'package.json',
  packageFolder: 'package',
  fakeShasum: '0'.repeat(40),
  fakeIntegrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
  staged: 'npm error 409 Conflict - previously staged version cannot be republished',
  stop: 'STOP:',
  skip: 'skip',
  host: '127.0.0.1',
  status: Object.freeze({ ok: 200, missing: 404, broken: 500 }),
  // Small timings keep the suite fast; the visibility delays sit on either side of the wait limit.
  env: Object.freeze({ RELEASE_POLL_MS: '20', RELEASE_DEPENDENCY_WAIT_MS: '500' }),
  delay: Object.freeze({ withinWait: 150, beyondWait: 3_000 }),
  npmConfig: 'fake-npm.json',
  npmLog: 'npm-log.jsonl',
  npmScript: 'npm',
  eol: '\n',
  timeoutMs: 30_000,
});
// Fixture dependency graph, shaped as the real one (hosts depend on their members): every dependency
// field kind, an outside package, and a devDependency on a later package that must not count.
const DEPS = Object.freeze({
  'dsh-connector-adapter': { dependencies: ['dsh-connector-shared'] },
  'dsh-connector-watchdog': { peerDependencies: ['dsh-connector-shared'] },
  'dsh-agent-connector': { dependencies: ['dsh-connector-adapter', 'dsh-connector-watchdog', 'dsh-connector-shared'] },
  'fishball-heartbeat': { dependencies: ['fishball-shared'] },
  'fishball-taskboard': { optionalDependencies: ['fishball-shared'] },
  'fishball-consultant': { dependencies: ['fishball-shared'] },
  'fishball-core': { dependencies: ['fishball-heartbeat', 'fishball-taskboard', 'fishball-consultant', 'fishball-shared', C.outsider] },
  'dsh-instance': { dependencies: ['fishball-core'], devDependencies: ['dsh-fishball-bundle'] },
  'dsh-fishball-bundle': { dependencies: ['dsh-agent-connector', 'dsh-instance'] },
});
const releaseDeps = (name) => Object.entries(DEPS[name] ?? {}).filter(([field]) => field !== 'devDependencies')
  .flatMap(([, names]) => names).filter((dep) => ORDER.includes(dep)).sort();

/** The names in `order` that come after a package they depend on (by deps(name)), as "dependent → dependency". */
const orderProblems = (order, deps) => order.flatMap((name, at) => deps(name)
  .filter((dep) => order.indexOf(dep) > at).map((dep) => name + ' → ' + dep));
const realReleaseDeps = (name) => {
  const manifest = JSON.parse(readFileSync(join(REPO, FOLDERS[name], C.manifest), 'utf8'));
  return [...new Set(RELEASE.dependencyFields.flatMap((field) => Object.keys(manifest[field] ?? {})))].filter((dep) => ORDER.includes(dep));
};

function scratch(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), C.tempPrefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const json = (value) => JSON.stringify(value) + C.eol;
const tarballName = (name, version) => name + '-' + version + C.tgz;
const asRanges = (names, version) => Object.fromEntries(names.map((dep) => [dep, version]));

function manifestOf(name, version) {
  const fields = Object.fromEntries(Object.entries(DEPS[name] ?? {}).map(([field, names]) => [field, asRanges(names, version)]));
  return { name, version, license: 'MIT', repository: { type: 'git', url: C.repositoryUrl }, ...fields };
}

/** Packs manifest as npm pack would (package/package.json in a gzip tar) into dir/file. */
function packInto(t, dir, file, manifest) {
  const stage = scratch(t);
  mkdirSync(join(stage, C.packageFolder));
  writeFileSync(join(stage, C.packageFolder, C.manifest), json(manifest));
  execFileSync('tar', ['-czf', join(dir, file), '-C', stage, C.packageFolder], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
}

/** A release folder; patch(name) gives manifest overrides, omit/extra change the file set. */
function releaseDir(t, { version = C.version.alpha, patch = () => ({}), omit = [], extra = {} } = {}) {
  const dir = scratch(t);
  for (const name of ORDER.filter((name) => !omit.includes(name))) {
    packInto(t, dir, tarballName(name, version), { ...manifestOf(name, version), ...patch(name) });
  }
  for (const [file, manifest] of Object.entries(extra)) packInto(t, dir, file, manifest);
  return dir;
}

function digestsOf(file) {
  const bytes = readFileSync(file);
  return { shasum: createHash('sha1').update(bytes).digest('hex'),
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') };
}

// ---- the release set and its order ---------------------------------------------------------

test('RELEASE.order is the 11 release packages in publish order', () => {
  assert.deepEqual(RELEASE.order, ORDER);
});

test('the real manifests: each release package is published after every release package it depends on', () => {
  assert.deepEqual(realReleaseDeps('dsh-fishball-bundle').sort(), ['dsh-agent-connector', 'dsh-instance'], 'fixture: the bundle\'s release dependencies');
  assert.deepEqual(orderProblems(RELEASE.order, realReleaseDeps), []);
});

test('the fixture graph keeps dependencies before dependents too', () => {
  assert.deepEqual(orderProblems(ORDER, releaseDeps), []);
});

// ---- distTagFor: equivalence partitions and boundaries --------------------------------------

const DIST_TAGS = [
  [C.version.plain, C.tag.latest], ['1.2.0-alpha', C.tag.alpha], [C.version.rc, C.tag.next],
  // The first identifier must be exactly alpha.
  ['1.2.0-alphabet.1', C.tag.next], ['1.2.0-pre.alpha', C.tag.next],
];
for (const [version, tag] of DIST_TAGS) {
  test('distTagFor(' + JSON.stringify(version) + ') is ' + tag, () => assert.equal(distTagFor(version), tag));
}
for (const version of ['v1.0.0', '1.0', '1.0.0-', '1.0.0-alpha.1+build']) {
  test('distTagFor(' + JSON.stringify(version) + ') throws', () => assert.throws(() => distTagFor(version)));
}

// ---- repositoryOf ---------------------------------------------------------------------------

const REPOSITORIES = [
  ['git+ssh://git@ url', { repository: { url: 'git+ssh://git@github.com/Arrosam/dsh-fishball.git' } }, C.repository],
  ['string repository', { repository: 'https://github.com/Arrosam/dsh-fishball.git' }, C.repository],
  ['case preserved', { repository: { url: 'git+https://github.com/arrosam/DSH-Fishball.git' } }, 'github.com/arrosam/DSH-Fishball'],
  ['missing repository', {}, undefined],
];
for (const [name, manifest, expected] of REPOSITORIES) {
  test('repositoryOf: ' + name, () => assert.equal(repositoryOf(manifest), expected));
}

// ---- verify (imported) ----------------------------------------------------------------------

test('verify: a valid folder gives the tag and the packages in order with digests and release dependencies', (t) => {
  const dir = releaseDir(t);
  const { tag, packages } = verify(dir, C.version.alpha);
  assert.equal(tag, C.tag.alpha);
  assert.deepEqual(packages.map(({ name }) => name), ORDER);
  for (const pkg of packages) {
    const { shasum, integrity } = digestsOf(join(dir, tarballName(pkg.name, C.version.alpha)));
    assert.equal(pkg.shasum, shasum, pkg.name);
    assert.equal(pkg.integrity, integrity, pkg.name);
    assert.deepEqual([...pkg.dependsOn].sort(), releaseDeps(pkg.name), pkg.name);
  }
});

const TARGET = ORDER[6];
const only = (fields) => (name) => (name === TARGET ? fields : {});
test('verify: reports tarball-set and manifest problems together', (t) => {
  const [privateOne, versionOne, missingOne, nameOne, provenanceOne, noRepoOne] = ORDER;
  const patches = {
    [privateOne]: { private: true },
    [versionOne]: { version: C.version.other },
    [nameOne]: { name: C.outsider },
    [provenanceOne]: { repository: { url: C.wrongRepositoryUrl } },
    [noRepoOne]: { repository: undefined },
  };
  const dir = releaseDir(t, {
    omit: [missingOne],
    extra: { [C.stray]: manifestOf(C.outsider, C.version.alpha) },
    patch: (name) => patches[name],
  });
  assert.throws(() => verify(dir, C.version.alpha), (error) => {
    const expected = [
      'missing ' + tarballName(missingOne, C.version.alpha), 'unexpected ' + C.stray,
      privateOne + ' is private', versionOne + ' is version ' + C.version.other,
      tarballName(nameOne, C.version.alpha) + ' holds ' + C.outsider,
      ...[provenanceOne, noRepoOne].map((name) => name + ' repository.url does not name ' + C.repository),
    ];
    for (const diagnostic of expected) assert.ok(error.message.includes(diagnostic), error.message);
    return true;
  });
});

// ---- the CLI against a fake registry and a fake npm -----------------------------------------

/** A fake registry: GET serves stored entries (404 otherwise or before visibleAt), PUT stores {dist, delayMs}. */
async function fakeRegistry(t) {
  const entries = new Map();
  const failures = new Map();
  const server = createServer(async (request, response) => {
    const key = decodeURIComponent(new URL(request.url, 'http://' + C.host).pathname.slice(1));
    const send = (status, body) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
    if (request.method === 'PUT') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const { dist, delayMs = 0 } = JSON.parse(body);
      entries.set(key, { dist, visibleAt: Date.now() + delayMs });
      return send(C.status.ok, {});
    }
    if (failures.has(key)) return send(failures.get(key), {});
    const entry = entries.get(key);
    if (!entry || entry.visibleAt > Date.now()) return send(C.status.missing, {});
    const [name, version] = key.split('/');
    return send(C.status.ok, { name, version, dist: entry.dist });
  });
  await new Promise((resolve) => server.listen(0, C.host, resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const key = (name, version) => name + '/' + version;
  return {
    url: 'http://' + C.host + ':' + server.address().port,
    live: (name, version, dist) => entries.set(key(name, version), { dist, visibleAt: 0 }),
    fail: (name, version, status) => failures.set(key(name, version), status),
    has: (name, version) => entries.has(key(name, version)),
  };
}

// The fake npm reads its behaviour from a JSON file beside it, so it does not depend on the script forwarding env.
const fakeNpmSource = (config, log) => [
  '#!/usr/bin/env node',
  "import { appendFileSync, readFileSync } from 'node:fs';",
  "import { createHash } from 'node:crypto';",
  "import { execFileSync } from 'node:child_process';",
  'const args = process.argv.slice(2);',
  'appendFileSync(' + JSON.stringify(log) + ', JSON.stringify(args) + "\\n");',
  'const config = JSON.parse(readFileSync(' + JSON.stringify(config) + ', "utf8"));',
  'const file = args[1];',
  "const registry = args[args.indexOf('--registry') + 1];",
  "const { name, version } = JSON.parse(execFileSync('tar', ['-xzOf', file, 'package/package.json'], { encoding: 'utf8' }));",
  "if ((config.fail ?? []).includes(name)) { console.error('npm error 500 boom'); process.exit(1); }",
  'if ((config.staged ?? []).includes(name)) { console.error(config.stagedMessage); process.exit(1); }',
  'const bytes = readFileSync(file);',
  "let dist = { shasum: createHash('sha1').update(bytes).digest('hex'), integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') };",
  'if ((config.wrong ?? []).includes(name)) dist = { shasum: config.fakeShasum };',
  "const response = await fetch(registry.replace(/\\/$/, '') + '/' + encodeURIComponent(name) + '/' + version, { method: 'PUT',",
  '  body: JSON.stringify({ dist, delayMs: (config.delayMs ?? {})[name] ?? 0 }) });',
  'process.exit(response.ok ? 0 : 1);',
].join(C.eol) + C.eol;

function fakeNpm(t, behaviour = {}) {
  const dir = scratch(t);
  const [config, log, script] = [C.npmConfig, C.npmLog, C.npmScript].map((file) => join(dir, file));
  const configure = (next) => writeFileSync(config, json({ stagedMessage: C.staged, fakeShasum: C.fakeShasum, ...next }));
  configure(behaviour);
  writeFileSync(script, fakeNpmSource(config, log));
  chmodSync(script, 0o755);
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').split(C.eol).filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { script, configure, calls };
}

function runCli(args) {
  const env = { ...process.env, ...C.env };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: REPO, env });
    const out = { stdout: '', stderr: '' };
    child.stdout.on('data', (chunk) => { out.stdout += chunk; });
    child.stderr.on('data', (chunk) => { out.stderr += chunk; });
    const timer = setTimeout(() => child.kill(), C.timeoutMs);
    child.on('error', reject);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, ...out, output: out.stderr + out.stdout });
    });
  });
}

/** A complete publish setup: fixture folder, registry and npm; publish() runs the CLI once. */
async function setup(t, { version = C.version.alpha, npm: behaviour, fixture } = {}) {
  const dir = releaseDir(t, { version, ...fixture });
  const registry = await fakeRegistry(t);
  const npm = fakeNpm(t, behaviour);
  const tgz = (name) => join(dir, tarballName(name, version));
  return {
    version, registry, npm, tgz,
    publish: () => runCli(['publish', '--dir', dir, '--version', version, '--registry', registry.url, '--npm', npm.script]),
    // Package names npm was asked to publish, in call order, from the given call index.
    published: (from = 0) => npm.calls().slice(from).map((args) => ORDER.find((name) => args[1] === tgz(name)) ?? args[1]),
  };
}

function assertExit(result, code) {
  assert.equal(result.signal, null, result.output);
  assert.equal(result.status, code, result.output);
}

async function assertUsage(args) {
  const result = await runCli(args);
  assertExit(result, EXIT.usage);
  assert.match(result.stderr, /^Usage:/, result.output);
}

test('CLI: an unknown command prints usage on stderr and exits 64', async () => {
  await assertUsage(['deploy', '--dir', '.', '--version', C.version.alpha]);
});

test('CLI: verify requires both --dir and --version', async () => {
  await assertUsage(['verify', '--version', C.version.alpha]);
  await assertUsage(['verify', '--dir', '.']);
});

test('CLI: --dir without a value prints usage on stderr and exits 64', async () => {
  await assertUsage(['verify', '--version', C.version.alpha, '--dir']);
});

test('CLI verify: exit 0 for a valid folder, 1 with STOP naming the problems otherwise', async (t) => {
  assertExit(await runCli(['verify', '--dir', releaseDir(t), '--version', C.version.alpha]), EXIT.ok);
  const bad = releaseDir(t, { omit: [ORDER[0]], patch: only({ private: true }) });
  const result = await runCli(['verify', '--dir', bad, '--version', C.version.alpha]);
  assertExit(result, EXIT.failed);
  for (const expected of [C.stop, ORDER[0], TARGET]) assert.ok(result.stderr.includes(expected), result.output);
});

test('publish: an invalid folder exits 1 without calling npm', async (t) => {
  const s = await setup(t, { fixture: { patch: only({ private: true }) } });
  assertExit(await s.publish(), EXIT.failed);
  assert.deepEqual(s.npm.calls(), []);
});

test('publish: exact ordered npm commands; replay of the same release is a no-op', async (t) => {
  const s = await setup(t);
  assertExit(await s.publish(), EXIT.ok);
  assert.deepEqual(s.npm.calls(), ORDER.map((name) => [
    'publish', s.tgz(name), '--tag', C.tag.alpha, '--access', 'public', '--registry', s.registry.url, '--ignore-scripts',
  ]));

  const before = s.npm.calls().length;
  const again = await s.publish();
  assertExit(again, EXIT.ok);
  assert.equal(s.npm.calls().length, before);
  assert.ok(again.output.includes(C.skip), again.output);
});

// Decision table for a version already live: shasum × integrity.
const LIVE_MISMATCH = [
  { name: 'a different shasum', dist: (d) => ({ ...d, shasum: C.fakeShasum }) },
  { name: 'the same shasum but a different integrity', dist: (d) => ({ ...d, integrity: C.fakeIntegrity }) },
  { name: 'a different shasum and no integrity', dist: () => ({ shasum: C.fakeShasum }) },
];
for (const { name, dist } of LIVE_MISMATCH) {
  test('publish: a version live with ' + name + ' fails and publishes nothing from there on', async (t) => {
    const s = await setup(t);
    s.registry.live(TARGET, s.version, dist(digestsOf(s.tgz(TARGET))));
    assertExit(await s.publish(), EXIT.failed);
    assert.deepEqual(s.published(), ORDER.slice(0, ORDER.indexOf(TARGET)));
  });
}

test('publish: a version live with the same shasum and no integrity is skipped', async (t) => {
  const s = await setup(t);
  s.registry.live(TARGET, s.version, { shasum: digestsOf(s.tgz(TARGET)).shasum });
  assertExit(await s.publish(), EXIT.ok);
  assert.deepEqual(s.published(), ORDER.filter((name) => name !== TARGET));
});

test('publish: a non-404 registry error fails without publishing that package', async (t) => {
  const s = await setup(t);
  s.registry.fail(TARGET, s.version, C.status.broken);
  assertExit(await s.publish(), EXIT.failed);
  assert.ok(!s.published().includes(TARGET));
});

test('publish: a failing npm publish exits 1', async (t) => {
  const s = await setup(t, { npm: { fail: [TARGET] } });
  assertExit(await s.publish(), EXIT.failed);
  assert.ok(s.published().includes(TARGET));
  assert.ok(!s.registry.has(TARGET, s.version));
});

// Dependency waits: the visibility delay inside and beyond RELEASE_DEPENDENCY_WAIT_MS.
test('publish: waits for a dependency that becomes visible within the wait limit', async (t) => {
  const s = await setup(t, { npm: { delayMs: { 'fishball-shared': C.delay.withinWait } } });
  assertExit(await s.publish(), EXIT.ok);
  assert.deepEqual(s.published(), ORDER);
});

test('publish: a dependency not visible within the wait limit fails before its dependent is published', async (t) => {
  const s = await setup(t, { npm: { delayMs: { 'fishball-shared': C.delay.beyondWait } } });
  assertExit(await s.publish(), EXIT.failed);
  assert.ok(s.published().includes('fishball-shared'));
  assert.ok(!s.published().includes('fishball-core'), s.published().join(' '));
});

test('publish: a dependency that goes live with different bytes fails before its dependent is published', async (t) => {
  const s = await setup(t, { npm: { wrong: ['fishball-shared'] } });
  assertExit(await s.publish(), EXIT.failed);
  assert.ok(!s.published().includes('fishball-core'));
});

test('state: staged → pending with its dependents held (exit 2) → a later run publishes them all (exit 0)', async (t) => {
  // The watchdog's dependent is the connector, whose dependent is the bundle: both are held.
  const [stagedOne, ...heldOnes] = ['dsh-connector-watchdog', 'dsh-agent-connector', 'dsh-fishball-bundle'];
  const s = await setup(t, { npm: { staged: [stagedOne] } });
  assertExit(await s.publish(), EXIT.pending);
  const firstRun = s.published();
  assert.ok(firstRun.includes(stagedOne));
  assert.deepEqual(firstRun.filter((name) => name !== stagedOne), ORDER.filter((name) => ![stagedOne, ...heldOnes].includes(name)),
    'the run continues past the pending package and holds only its dependents');

  s.npm.configure({});
  const before = s.npm.calls().length;
  assertExit(await s.publish(), EXIT.ok);
  assert.deepEqual(s.published(before), [stagedOne, ...heldOnes]);
});

test('publish: a staged package without dependents still ends with exit 2', async (t) => {
  const s = await setup(t, { npm: { staged: [ORDER.at(-1)] } });
  assertExit(await s.publish(), EXIT.pending);
  assert.deepEqual(s.published(), ORDER);
});
