import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { EXIT, RELEASE, distTagFor, repositoryOf, verify } from '../scripts/publish-release.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../scripts/publish-release.mjs', import.meta.url));
const ORDER = Object.freeze(['dsh-connector-shared', 'fishball-shared', 'dsh-agent-connector', 'dsh-connector-adapter',
  'dsh-connector-watchdog', 'dsh-connector-amenities', 'fishball-core', 'fishball-heartbeat', 'fishball-taskboard',
  'fishball-consultant', 'fishball-amenities', 'dsh-instance', 'dsh-fishball-bundle']);
const C = Object.freeze({
  tempPrefix: 'publish-release-',
  version: Object.freeze({ alpha: '1.2.0-alpha.1', plain: '1.2.0', rc: '1.2.0-rc.2', other: '1.2.1' }),
  tag: Object.freeze({ latest: 'latest', alpha: 'alpha', next: 'next' }),
  repository: 'github.com/Arrosam/dsh-fishball',
  repositoryUrl: 'git+https://github.com/Arrosam/dsh-fishball.git',
  wrongRepositoryUrl: 'git+https://github.com/arrosam/dsh-fishball.git',
  otherRepository: 'https://github.com/Arrosam/other.git',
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
  token: 'token',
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
// Fixture dependency graph: every dependency field kind, an outside package, and a devDependency that must not count.
const DEPS = Object.freeze({
  'dsh-agent-connector': { dependencies: ['dsh-connector-shared'] },
  'dsh-connector-adapter': { dependencies: ['dsh-connector-shared'] },
  'dsh-connector-watchdog': { peerDependencies: ['dsh-connector-shared'] },
  'dsh-connector-amenities': { optionalDependencies: ['dsh-connector-shared'] },
  'fishball-core': { dependencies: ['fishball-shared', C.outsider] },
  'fishball-heartbeat': { dependencies: ['fishball-core'] },
  'fishball-taskboard': { dependencies: ['fishball-core'] },
  'fishball-consultant': { dependencies: ['fishball-core'] },
  'fishball-amenities': { optionalDependencies: ['fishball-core'], peerDependencies: ['dsh-connector-amenities'],
    devDependencies: ['dsh-instance'] },
  'dsh-instance': { dependencies: ['fishball-core', 'fishball-heartbeat', 'fishball-taskboard', 'fishball-consultant'] },
  'dsh-fishball-bundle': { dependencies: ['dsh-instance', 'dsh-agent-connector', 'dsh-connector-adapter'] },
});
const releaseDeps = (name) => Object.entries(DEPS[name] ?? {}).filter(([field]) => field !== 'devDependencies')
  .flatMap(([, names]) => names).filter((dep) => ORDER.includes(dep)).sort();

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

// ---- constants ------------------------------------------------------------------------------

test('RELEASE.order lists the 13 packages in publish order and RELEASE is frozen', () => {
  assert.deepEqual([...RELEASE.order], ORDER);
  assert.ok(Object.isFrozen(RELEASE));
});

test('EXIT codes', () => {
  assert.deepEqual({ ...EXIT }, { ok: 0, failed: 1, pending: 2, usage: 64 });
});

// ---- distTagFor: equivalence partitions and boundaries --------------------------------------

const DIST_TAGS = [
  ['1.2.0', C.tag.latest], ['0.0.0', C.tag.latest], ['10.20.30', C.tag.latest],
  ['1.2.0-alpha.1', C.tag.alpha], ['1.2.0-alpha', C.tag.alpha], ['1.2.0-alpha.0.x', C.tag.alpha],
  ['1.2.0-beta.1', C.tag.next], ['1.2.0-rc.2', C.tag.next], ['1.2.0-next.0', C.tag.next], ['1.2.0-0', C.tag.next],
  // The first identifier must be exactly alpha.
  ['1.2.0-alphabet.1', C.tag.next], ['1.2.0-pre.alpha', C.tag.next],
];
for (const [version, tag] of DIST_TAGS) {
  test('distTagFor(' + JSON.stringify(version) + ') is ' + tag, () => assert.equal(distTagFor(version), tag));
}
for (const version of ['v1.0.0', '1.0', '1.0.0-', '', '1.0.0+x', '1.0.0-alpha.1+build', '1.0.0.0', ' 1.0.0', 'latest']) {
  test('distTagFor(' + JSON.stringify(version) + ') throws', () => assert.throws(() => distTagFor(version)));
}

// ---- repositoryOf ---------------------------------------------------------------------------

const REPOSITORIES = [
  ['git+https url', { repository: { type: 'git', url: 'git+https://github.com/Arrosam/dsh-fishball.git' } }, C.repository],
  ['https url without .git', { repository: { url: 'https://github.com/Arrosam/dsh-fishball' } }, C.repository],
  ['git:// url', { repository: { url: 'git://github.com/Arrosam/dsh-fishball.git' } }, C.repository],
  ['ssh://git@ url', { repository: { url: 'ssh://git@github.com/Arrosam/dsh-fishball.git' } }, C.repository],
  ['git+ssh://git@ url', { repository: { url: 'git+ssh://git@github.com/Arrosam/dsh-fishball.git' } }, C.repository],
  ['string repository', { repository: 'https://github.com/Arrosam/dsh-fishball.git' }, C.repository],
  ['case preserved', { repository: { url: 'git+https://github.com/arrosam/DSH-Fishball.git' } }, 'github.com/arrosam/DSH-Fishball'],
  ['missing repository', {}, undefined],
  ['repository without url', { repository: { type: 'git' } }, undefined],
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

test('verify: the tag follows the version', (t) => {
  for (const [version, tag] of [[C.version.plain, C.tag.latest], [C.version.rc, C.tag.next]]) {
    assert.equal(verify(releaseDir(t, { version }), version).tag, tag);
  }
});

test('verify: a non-semver version throws', (t) => {
  assert.throws(() => verify(releaseDir(t), 'v' + C.version.alpha));
});

const TARGET = ORDER[6];
const only = (fields) => (name) => (name === TARGET ? fields : {});
const PROBLEMS = [
  { name: 'a missing tarball', options: { omit: [TARGET] } },
  { name: 'an unexpected extra .tgz', options: { extra: { [C.stray]: manifestOf(C.outsider, C.version.alpha) } } },
  { name: 'a manifest name differing from its file', options: { patch: only({ name: C.outsider }) } },
  { name: 'a manifest version differing from --version', options: { patch: only({ version: C.version.other }) } },
  { name: 'private: true', options: { patch: only({ private: true }) } },
  { name: 'a lower-case owner in repository', options: { patch: only({ repository: { type: 'git', url: C.wrongRepositoryUrl } }) } },
  { name: 'a missing repository', options: { patch: only({ repository: undefined }) } },
  { name: 'a different repository', options: { patch: only({ repository: C.otherRepository }) } },
];
for (const { name, options } of PROBLEMS) {
  test('verify: rejects ' + name, (t) => assert.throws(() => verify(releaseDir(t, options), C.version.alpha)));
}

test('verify: reports every problem together, naming each package', (t) => {
  const [privateOne, versionOne, missingOne] = [ORDER[1], ORDER[4], ORDER[9]];
  const dir = releaseDir(t, {
    omit: [missingOne],
    extra: { [C.stray]: manifestOf(C.outsider, C.version.alpha) },
    patch: (name) => ({ [privateOne]: { private: true }, [versionOne]: { version: C.version.other } }[name] ?? {}),
  });
  assert.throws(() => verify(dir, C.version.alpha), (error) => {
    for (const expected of [privateOne, versionOne, missingOne, C.stray]) assert.ok(error.message.includes(expected), error.message);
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
    liveAsBuilt: (name) => registry.live(name, version, digestsOf(tgz(name))),
    // Package names npm was asked to publish, in call order, from the given call index.
    published: (from = 0) => npm.calls().slice(from).map((args) => ORDER.find((name) => args[1] === tgz(name)) ?? args[1]),
  };
}

function assertExit(result, code) {
  assert.equal(result.signal, null, result.output);
  assert.equal(result.status, code, result.output);
}

const USAGE = [
  ['no arguments', []],
  ['an unknown command', ['deploy', '--dir', '.', '--version', C.version.alpha]],
  ['verify without --dir', ['verify', '--version', C.version.alpha]],
  ['verify without --version', ['verify', '--dir', '.']],
  ['publish without --dir', ['publish', '--version', C.version.alpha]],
  ['--dir without a value', ['verify', '--version', C.version.alpha, '--dir']],
];
for (const [name, args] of USAGE) {
  test('CLI: ' + name + ' prints usage on stderr and exits 64', async () => {
    const result = await runCli(args);
    assertExit(result, EXIT.usage);
    assert.ok(result.stderr.trim().length > 0, result.output);
  });
}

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

for (const [version, tag] of [[C.version.alpha, C.tag.alpha], [C.version.plain, C.tag.latest], [C.version.rc, C.tag.next]]) {
  test('publish ' + version + ': all 13 in order with --tag ' + tag + ' and the exact npm arguments', async (t) => {
    const s = await setup(t, { version });
    assertExit(await s.publish(), EXIT.ok);
    assert.deepEqual(s.published(), ORDER);
    for (const [index, args] of s.npm.calls().entries()) {
      assert.deepEqual(args, ['publish', s.tgz(ORDER[index]), '--tag', tag, '--access', 'public', '--registry', s.registry.url,
        '--ignore-scripts']);
      assert.ok(!args.some((arg) => arg.toLowerCase().includes(C.token)), args.join(' '));
    }
  });
}

test('state: published → a second run skips every package without calling npm', async (t) => {
  const s = await setup(t);
  assertExit(await s.publish(), EXIT.ok);
  const before = s.npm.calls().length;
  const again = await s.publish();
  assertExit(again, EXIT.ok);
  assert.equal(s.npm.calls().length, before);
  assert.ok(again.output.includes(C.skip), again.output);
});

test('publish: packages already live with the same bytes are skipped and the rest published', async (t) => {
  const s = await setup(t);
  ORDER.slice(0, 7).forEach(s.liveAsBuilt);
  const result = await s.publish();
  assertExit(result, EXIT.ok);
  assert.deepEqual(s.published(), ORDER.slice(7));
  assert.ok(result.output.includes(C.skip), result.output);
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

test('state: staged → pending with its dependent held (exit 2) → a later run publishes both (exit 0)', async (t) => {
  const [stagedOne, heldOne] = ['dsh-connector-amenities', 'fishball-amenities'];
  const s = await setup(t, { npm: { staged: [stagedOne] } });
  assertExit(await s.publish(), EXIT.pending);
  const firstRun = s.published();
  assert.ok(firstRun.includes(stagedOne));
  assert.deepEqual(firstRun.filter((name) => name !== stagedOne), ORDER.filter((name) => ![stagedOne, heldOne].includes(name)),
    'the run continues past the pending package and holds only its dependent');

  s.npm.configure({});
  const before = s.npm.calls().length;
  assertExit(await s.publish(), EXIT.ok);
  assert.deepEqual(s.published(before), [stagedOne, heldOne]);
});

test('publish: a staged package without dependents still ends with exit 2', async (t) => {
  const s = await setup(t, { npm: { staged: ['dsh-connector-watchdog'] } });
  assertExit(await s.publish(), EXIT.pending);
  assert.deepEqual(s.published(), ORDER);
});
