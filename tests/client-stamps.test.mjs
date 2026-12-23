import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STAMP, chunksOf, clientFiles, digestOf, staleMessage, staleStamps, stamped, writeStamps } from '../scripts/client-stamps.mjs';
import { regionOf } from './support/region.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const SCRIPTS = Object.freeze({
  stamps: fileURLToPath(new URL('../scripts/client-stamps.mjs', import.meta.url)),
  test: fileURLToPath(new URL('../scripts/test.mjs', import.meta.url)),
});
const C = Object.freeze({
  tempPrefix: 'client-stamps-',
  manifest: 'package.json',
  client: 'client.js',
  clientBody: 'export default function client() {}\n',
  clientEdited: 'export default function client() { return 1 }\n',
  noNewline: 'export default 1',
  chunk: Object.freeze({ a: 'client.a.js', b: 'client.b.js', side: 'client.side.js' }),
  // Same length, one letter swapped: the stat of a chunk keeps its size.
  body: Object.freeze({ before: 'export const side = "abc"\n', after: 'export const side = "abd"\n', one: '1\n', two: '2\n' }),
  validChunks: Object.freeze(['client.0.js', 'client.A.b-c_d.js', 'client.nodeX.js']),
  // No case variants (Client.a.js): on a case-insensitive file system they overwrite a real chunk.
  ignoredNames: Object.freeze(['clientX.js', 'client..js', 'client.js.map', 'client.-a.js', 'client._a.js', 'client.a.mjs',
    'xclient.a.js', 'client.a.js.map', 'client.node.js', 'client.node.a.js']),
  hex: /^[0-9a-f]+$/,
  eol: '\n',
  dshClient: Object.freeze({ platform: 'web' }),
  clientExport: './client',
  exportTarget: './client.js',
  nestedTarget: './dist/client.js',
  nestedClient: 'dist/client.js',
  missingTarget: './missing.js',
  skippedFolders: Object.freeze(['node_modules', 'tests', 'spikes', '.hidden']),
  timeoutMs: 60_000,
});
/** Fishball's regions main's look is told and drawn with outside fishball-ui, each with a text only that region holds, and the files that carry both. */
const REGIONS = Object.freeze([
  Object.freeze({ name: 'drawn-icon', source: 'dsh-fishball/packages/core/ui/src/drawn-icon.js', own: '#d8e7ff' }),
  Object.freeze({ name: 'main-appearance', source: 'dsh-fishball/packages/core/ui/src/main-appearance.js', own: 'magenta' }),
]);
const CARRIERS = Object.freeze({
  'the connector shell': 'dsh-connector/packages/dsh-connector/ui/src/client/client.shell.js',
  'fishball-core': 'dsh-fishball/packages/core/src/main-icon/appearance.js',
});
const RUNNER = Object.freeze({
  workspaces: Object.freeze(['packages/*']),
  app: Object.freeze({ name: '@fixture/stamped-app', dir: 'packages/app' }),
  other: Object.freeze({ name: '@fixture/stamped-other', dir: 'packages/other' }),
  version: '1.0.0',
  suite: 'tests/ok.test.mjs',
  marker: 'ran.txt',
});
const DSH = Object.freeze({
  // Supported DSH (>=0.3.0-rc.2 <0.3.1-0, the bundle's engines.dsh).
  versions: Object.freeze(['0.3.0-rc.2']),
  // Prefer the runner's SDK selection; use the installed compatibility matrix for ordinary runs.
  versionEnv: 'FBTEST_DSH_VERSION',
  versionsEnv: 'FBTEST_DSH_VERSIONS',
  // The repository runner replaces HOME, so the default SDK path uses the account home.
  versionsDir: 'Library/Application Support/DSH/data/versions',
  modules: 'node_modules',
  cordis: '@deepseek-ai/cordis/lib/index.js',
  clientModules: '@deepseek-ai/dsh-client-modules/lib/index.js',
  pkg: 'fx',
  loaderService: 'loader',
  baseFile: 'x.js',
  origin: 'http://x',
  ok: 200,
  missing: 404,
});

function scratch(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), C.tempPrefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(dir, file, content) {
  const target = join(dir, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
}

const json = (value) => JSON.stringify(value) + C.eol;
const servedManifest = (fields = {}) => ({ name: DSH.pkg, version: RUNNER.version, type: 'module',
  exports: { [C.clientExport]: C.exportTarget, ['./' + C.manifest]: './' + C.manifest }, dsh: { client: C.dshClient }, ...fields });

/** A served package in dir: its manifest plus the given files; returns the client.js path. */
function servedPackage(dir, files = {}, manifest = servedManifest()) {
  put(dir, C.manifest, json(manifest));
  for (const [file, content] of Object.entries({ [C.client]: C.clientBody, ...files })) put(dir, file, content);
  return join(dir, C.client);
}

const read = (file) => readFileSync(file, 'utf8');
const lines = (text) => text.split(C.eol);
const stampCount = (text) => lines(text).filter((line) => line.startsWith(STAMP.prefix)).length;
const lastLine = (text) => lines(text).at(-2);

function assertStampedWith(text, digest) {
  assert.ok(text.endsWith(C.eol), text);
  assert.ok(lastLine(text).startsWith(STAMP.prefix), text);
  assert.ok(lastLine(text).includes(digest), text);
  assert.equal(stampCount(text), 1, text);
}

/** The digest of a package holding exactly these chunks, created in the given order. */
function digestFor(t, chunks) {
  return digestOf(servedPackage(scratch(t), Object.fromEntries(chunks)));
}

// ---- chunksOf -------------------------------------------------------------------------------

test('chunksOf: boundary names are chunks; client.node.* and non-matching names are not', (t) => {
  const all = [...C.validChunks].reverse().concat(C.ignoredNames);
  const client = servedPackage(scratch(t), Object.fromEntries(all.map((name) => [name, C.body.one])));
  assert.deepEqual(chunksOf(client), [...C.validChunks].sort());
});

// ---- digestOf -------------------------------------------------------------------------------

test('digestOf: renaming a chunk changes the digest', (t) => {
  assert.notEqual(digestFor(t, [[C.chunk.a, C.body.one]]), digestFor(t, [[C.chunk.b, C.body.one]]));
});

test('digestOf: tracks chunk-set growth and byte assignment, not creation order', (t) => {
  const chunks = [[C.chunk.a, C.body.one], [C.chunk.b, C.body.two]];
  const grown = digestFor(t, chunks);
  assert.notEqual(grown, digestFor(t, chunks.slice(0, 1)), 'adding a chunk to a nonempty set changes the digest');
  assert.equal(grown, digestFor(t, [...chunks].reverse()), 'creating the same chunks in reverse order keeps the digest');
  assert.notEqual(grown, digestFor(t, [[C.chunk.a, C.body.two], [C.chunk.b, C.body.one]]),
    'moving bytes between names changes the digest');
});

test('digestOf: client.js itself and ignored files do not take part', (t) => {
  const dir = scratch(t);
  const client = servedPackage(dir, { [C.chunk.a]: C.body.one });
  const before = digestOf(client);
  put(dir, C.client, C.clientEdited);
  for (const name of C.ignoredNames) put(dir, name, C.body.two);
  assert.equal(digestOf(client), before);
});

// ---- stamped --------------------------------------------------------------------------------

test('stamped: text without a trailing newline keeps its last line and gains the stamp after it', (t) => {
  const digest = digestFor(t, [[C.chunk.a, C.body.one]]);
  const text = stamped(C.noNewline, digest);
  assert.match(digest, C.hex);
  assert.equal(text, C.noNewline + C.eol + STAMP.prefix + digest + STAMP.suffix + C.eol);
});

// ---- clientFiles ----------------------------------------------------------------------------

test('clientFiles: lists only existing DSH client exports, in sorted order', (t) => {
  const dir = scratch(t);
  const plain = servedPackage(join(dir, 'b'));
  const nested = join(dir, 'a');
  servedPackage(nested, { [C.nestedClient]: C.clientBody },
    servedManifest({ exports: { [C.clientExport]: { default: C.nestedTarget } } }));
  servedPackage(join(dir, 'no-dsh-client'), {}, servedManifest({ dsh: {} }));
  servedPackage(join(dir, 'no-export'), {}, servedManifest({ exports: {} }));
  servedPackage(join(dir, 'missing-target'), {}, servedManifest({ exports: { [C.clientExport]: C.missingTarget } }));
  assert.deepEqual(clientFiles(dir), [join(nested, C.nestedClient), plain]);
});

test('clientFiles: skips node_modules, tests, spikes, dot-folders and the given absolute folders', (t) => {
  const dir = scratch(t);
  for (const folder of C.skippedFolders) servedPackage(join(dir, folder, DSH.pkg), { [C.chunk.a]: C.body.one });
  const skipped = join(dir, 'skipped');
  servedPackage(skipped, { [C.chunk.a]: C.body.one });
  const kept = servedPackage(join(dir, 'kept'));
  assert.deepEqual(clientFiles(dir, [skipped]), [kept]);
  assert.deepEqual(clientFiles(dir).sort(), [kept, join(skipped, C.client)].sort());
  assert.deepEqual(staleStamps(dir, [skipped]), []);
});

// ---- staleStamps / writeStamps: state transitions -----------------------------------------

test('a client without chunks or stamp is never stale and writeStamps leaves it byte-for-byte alone', (t) => {
  const dir = scratch(t);
  const client = servedPackage(dir, { [C.ignoredNames[0]]: C.body.one });
  assert.equal(digestOf(client), undefined);
  const { mtimeMs } = statSync(client);
  assert.deepEqual(staleStamps(dir), []);
  assert.deepEqual(writeStamps(dir), []);
  assert.equal(read(client), C.clientBody);
  assert.equal(statSync(client).mtimeMs, mtimeMs);
});

test('stamp lifecycle: unstamped → stamped → chunk edited → restamped → chunks removed → unstamped', (t) => {
  const dir = scratch(t);
  const client = servedPackage(dir, { [C.chunk.side]: C.body.before });
  assert.deepEqual(staleStamps(dir), [client]);
  assert.deepEqual(writeStamps(dir), [client]);
  const first = read(client);

  put(dir, C.chunk.side, C.body.after);
  assert.deepEqual(staleStamps(dir), [client]);
  writeStamps(dir);
  const next = read(client);
  assert.notEqual(next, first);
  assertStampedWith(next, digestOf(client));
  assert.deepEqual(staleStamps(dir), []);
  assert.deepEqual(writeStamps(dir), [], 'a second writeStamps writes nothing');

  rmSync(join(dir, C.chunk.side));
  writeStamps(dir);
  assert.equal(read(client), C.clientBody, 'removing every chunk removes the stamp');
});

// ---- the command and the runner guard -------------------------------------------------------

function spawnNode(args, cwd) {
  const env = { ...process.env };
  // The runner under test must start its own node --test rather than report into this one.
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: C.timeoutMs });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, output: result.stderr + result.stdout };
}

test('node scripts/client-stamps.mjs stamps the repository it lives in, from any cwd', (t) => {
  const repo = scratch(t);
  const elsewhere = scratch(t);
  const script = join(repo, relative(REPO, SCRIPTS.stamps));
  mkdirSync(dirname(script), { recursive: true });
  copyFileSync(SCRIPTS.stamps, script);
  const client = servedPackage(join(repo, RUNNER.app.dir), { [C.chunk.a]: C.body.one });
  const { status, stdout, output } = spawnNode([script], elsewhere);
  assert.equal(status, 0, output);
  assert.ok(stdout.includes(relative(repo, client)), output);
  assert.deepEqual(staleStamps(repo), []);
  assertStampedWith(read(client), digestOf(client));
  assert.deepEqual(clientFiles(elsewhere), []);
});

for (const [carrier, file] of Object.entries(CARRIERS)) test('node scripts/client-stamps.mjs copies both Fishball regions into ' + carrier + ': a drifted copy of either is rewritten', (t) => {
  const sources = REGIONS.map(({ source }) => source);
  const original = read(join(REPO, file));
  for (const { name, own } of REGIONS) {
    const repo = scratch(t);
    for (const needed of [relative(REPO, SCRIPTS.stamps), ...sources]) put(repo, needed, read(join(REPO, needed)));
    const { text, begin, finish } = regionOf(join(REPO, file), name);
    const drifted = text.slice(begin, finish).replace(own, '');
    assert.notEqual(drifted, text.slice(begin, finish), 'control: ' + own + ' is in the region ' + name);
    const copy = put(repo, file, text.slice(0, begin) + drifted + text.slice(finish));
    const { status, output } = spawnNode([join(repo, relative(REPO, SCRIPTS.stamps))], repo);
    assert.equal(status, 0, output);
    assert.equal(read(copy), original, name);
  }
});

function runnerWorkspace(t) {
  const root = scratch(t);
  put(root, C.manifest, json({ name: '@fixture/root', private: true, workspaces: RUNNER.workspaces }));
  const packages = [RUNNER.app, RUNNER.other].map(({ name, dir }) => {
    const abs = join(root, dir);
    const client = servedPackage(abs, { [C.chunk.side]: C.body.before }, servedManifest({ name, version: RUNNER.version }));
    put(abs, RUNNER.suite, [
      "import { writeFileSync } from 'node:fs';",
      "import test from 'node:test';",
      "test('ok', () => writeFileSync(new URL('./" + RUNNER.marker + "', import.meta.url), ''));",
    ].join(C.eol) + C.eol);
    return { name, abs, client, marker: join(abs, dirname(RUNNER.suite), RUNNER.marker) };
  });
  const run = ({ name }) => spawnNode([SCRIPTS.test, name], root);
  return { root, app: packages[0], other: packages[1], run };
}

test('runner blocks stale selected stamps before execution and ignores stale siblings after repair', (t) => {
  const { root, app, other, run } = runnerWorkspace(t);
  const { status, stderr, output } = run(app);
  assert.notEqual(status, 0, output);
  assert.ok(stderr.includes(relative(root, app.client)), output);
  assert.ok(stderr.includes(STAMP.command), output);
  assert.ok(!existsSync(app.marker), 'no test file ran');

  writeStamps(app.abs);
  const repaired = run(app);
  assert.equal(repaired.status, 0, repaired.output);
  assert.ok(existsSync(app.marker), repaired.output);
  assert.deepEqual(staleStamps(other.abs), [other.client], 'the sibling stayed stale');
});

test('repository: every committed chunked client.js is stamped', () => {
  const stale = staleStamps(REPO);
  assert.deepEqual(stale, [], staleMessage(REPO, stale));
});

// ---- end to end against the installed DSH ClientModuleRegistry ------------------------------

const versionsDir = process.env[DSH.versionsEnv] || join(userInfo().homedir, DSH.versionsDir);
const versions = process.env[DSH.versionEnv] ? [process.env[DSH.versionEnv]] : DSH.versions;
const runtimeOf = (version) => join(versionsDir, version, DSH.modules);
const installed = (version) => existsSync(join(runtimeOf(version), DSH.clientModules));

/** Opens DSH's registry for the fixture package under base, as one DSH start would. */
async function dshRegistry(version) {
  const load = (module) => import(pathToFileURL(join(runtimeOf(version), module)).href);
  const [{ Context }, { ClientModuleRegistry }] = await Promise.all([load(DSH.cordis), load(DSH.clientModules)]);
  return (base) => {
    const ctx = new Context();
    // DSH 0.3's registry reads a started entry's fiber (entry.fiber.ctx.fiber, the plugin's root fiber, for
    // its synced config): a real Cordis fiber of a no-op plugin, so the entry is started and has no Config.
    const fiber = ctx.plugin({ name: DSH.pkg, apply() {} });
    const entry = { options: { name: DSH.pkg }, fiber, disabled: false,
      parent: { tree: { ctx: { baseUrl: pathToFileURL(join(base, DSH.baseFile)).href } } } };
    ctx.provide(DSH.loaderService, { entries: () => [entry], internal: undefined });
    const registry = new ClientModuleRegistry(ctx);
    const { rev } = registry.graph().entries[0];
    const fetch = async (file, at = rev) => {
      const response = await registry.fetchBundle(new Request(DSH.origin + '/plugins/' + DSH.pkg + '/' + file + '?rev=' + at));
      return { status: response.status, body: await response.text() };
    };
    return { rev, fetch };
  };
}

async function assertServes(registry, file, body, at) {
  const response = await registry.fetch(file, at);
  assert.equal(response.status, DSH.ok, response.body);
  assert.ok(response.body.startsWith(body), response.body);
}

for (const version of versions) {
  const available = installed(version);
  // An explicitly selected SDK must be present; a default matrix row can be absent locally.
  const skip = !available && !process.env[DSH.versionEnv] ? 'DSH SDK is not installed' : false;
  test('DSH ' + version + ': changing only a side chunk changes its served rev', { skip }, async (t) => {
    const open = await dshRegistry(version);
    const base = scratch(t);
    const dir = join(base, DSH.modules, DSH.pkg);
    servedPackage(dir, { [C.chunk.side]: C.body.before });
    // The fixture lives in node_modules (so DSH resolves it), which a repository walk skips: stamp its own folder.
    writeStamps(dir);
    const first = open(base);
    await assertServes(first, C.chunk.side, C.body.before);

    assert.equal(C.body.after.length, C.body.before.length);
    put(dir, C.chunk.side, C.body.after);
    // Control (the DSH defect): client.js is not touched, so its stat (mtime, ctime, size) is identical
    // and DSH keeps the rev, serving the new bytes at the URL browsers cached as immutable.
    const unstamped = open(base);
    assert.equal(unstamped.rev, first.rev);

    writeStamps(dir);
    const restarted = open(base);
    assert.notEqual(restarted.rev, first.rev);
    await assertServes(restarted, C.chunk.side, C.body.after);
    assert.equal((await restarted.fetch(C.chunk.side, first.rev)).status, DSH.missing);
  });
}
