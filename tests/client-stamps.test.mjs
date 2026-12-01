import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STAMP, chunksOf, clientFiles, digestOf, staleMessage, staleStamps, stamped, writeStamps } from '../scripts/client-stamps.mjs';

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
  chunk: Object.freeze({ a: 'client.a.js', b: 'client.b.js', m: 'client.m.js', z: 'client.z.js', side: 'client.side.js' }),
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
const RUNNER = Object.freeze({
  workspaces: Object.freeze(['packages/*']),
  app: Object.freeze({ name: '@fixture/stamped-app', dir: 'packages/app' }),
  other: Object.freeze({ name: '@fixture/stamped-other', dir: 'packages/other' }),
  version: '1.0.0',
  suite: 'tests/ok.test.mjs',
  marker: 'ran.txt',
});
const DSH = Object.freeze({
  // Supported DSH (>=0.2.2-rc.3 <0.2.3-0; the user, 2026-12-01) and the newer release checked with it.
  versions: Object.freeze(['0.2.2-rc.3', '0.2.2-rc.5']),
  // The repository runner replaces HOME, so the installed DSH is found from the account's real home.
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

test('chunksOf: a client alone has no chunks, and client.js is never its own chunk', (t) => {
  assert.deepEqual(chunksOf(servedPackage(scratch(t))), []);
});

test('chunksOf: several chunks come back sorted whatever order they were created in', (t) => {
  const created = [C.chunk.z, C.chunk.a, C.chunk.m];
  const client = servedPackage(scratch(t), Object.fromEntries(created.map((name) => [name, C.body.one])));
  assert.deepEqual(chunksOf(client), [...created].sort());
});

test('chunksOf: boundary names are chunks; client.node.* and non-matching names are not', (t) => {
  const all = [...C.validChunks, ...C.ignoredNames];
  const client = servedPackage(scratch(t), Object.fromEntries(all.map((name) => [name, C.body.one])));
  assert.deepEqual(chunksOf(client), [...C.validChunks].sort());
});

// ---- digestOf -------------------------------------------------------------------------------

test('digestOf: undefined without chunks; a hex string with one chunk', (t) => {
  assert.equal(digestOf(servedPackage(scratch(t), { [C.ignoredNames[0]]: C.body.one })), undefined);
  assert.match(digestFor(t, [[C.chunk.a, C.body.one]]), C.hex);
});

test('digestOf: independent of file creation order', (t) => {
  const chunks = [[C.chunk.a, C.body.one], [C.chunk.b, C.body.two]];
  assert.equal(digestFor(t, chunks), digestFor(t, [...chunks].reverse()));
});

const DIGEST_CHANGES = [
  { name: 'renaming a chunk', from: [[C.chunk.a, C.body.one]], to: [[C.chunk.b, C.body.one]] },
  { name: 'an equal-size content change', from: [[C.chunk.side, C.body.before]], to: [[C.chunk.side, C.body.after]] },
  { name: 'swapping bytes between two chunks', from: [[C.chunk.a, C.body.one], [C.chunk.b, C.body.two]],
    to: [[C.chunk.a, C.body.two], [C.chunk.b, C.body.one]] },
  { name: 'adding a chunk', from: [[C.chunk.a, C.body.one]], to: [[C.chunk.a, C.body.one], [C.chunk.b, C.body.one]] },
];
for (const { name, from, to } of DIGEST_CHANGES) {
  test('digestOf: ' + name + ' changes the digest', (t) => {
    assert.notEqual(digestFor(t, from), digestFor(t, to));
  });
}

test('digestOf: client.js itself and ignored files do not take part', (t) => {
  const dir = scratch(t);
  const client = servedPackage(dir, { [C.chunk.a]: C.body.one });
  const before = digestOf(client);
  put(dir, C.client, C.clientEdited);
  for (const name of C.ignoredNames) put(dir, name, C.body.two);
  assert.equal(digestOf(client), before);
});

// ---- stamped --------------------------------------------------------------------------------

test('stamped: appends one stamp as the last line and keeps the text before it', (t) => {
  const digest = digestFor(t, [[C.chunk.a, C.body.one]]);
  const text = stamped(C.clientBody, digest);
  assertStampedWith(text, digest);
  assert.ok(text.startsWith(C.clientBody), text);
});

test('stamped: text without a trailing newline keeps its last line and gains the stamp after it', (t) => {
  const digest = digestFor(t, [[C.chunk.a, C.body.one]]);
  const text = stamped(C.noNewline, digest);
  assertStampedWith(text, digest);
  assert.ok(text.startsWith(C.noNewline + C.eol), text);
});

test('stamped: re-stamping is idempotent and a new digest replaces the old stamp', (t) => {
  const [first, second] = [C.body.one, C.body.two].map((body) => digestFor(t, [[C.chunk.a, body]]));
  const once = stamped(C.clientBody, first);
  assert.equal(stamped(once, first), once);
  const replaced = stamped(once, second);
  assertStampedWith(replaced, second);
  assert.ok(!replaced.includes(first), replaced);
  assert.equal(replaced, stamped(C.clientBody, second));
});

test('stamped: digest undefined removes a stamp and otherwise leaves the text unchanged', (t) => {
  const digest = digestFor(t, [[C.chunk.a, C.body.one]]);
  assert.equal(stamped(stamped(C.clientBody, digest), undefined), C.clientBody);
  assert.equal(stamped(C.clientBody, undefined), C.clientBody);
});

// ---- clientFiles ----------------------------------------------------------------------------

test('clientFiles: finds served clients by dsh.client plus exports ./client (string or {default}), sorted', (t) => {
  const dir = scratch(t);
  const plain = servedPackage(join(dir, 'b'));
  const nested = servedPackage(join(dir, 'a'), { [C.nestedClient]: C.clientBody },
    servedManifest({ exports: { [C.clientExport]: { default: C.nestedTarget } } }));
  assert.deepEqual(clientFiles(dir), [join(dirname(nested), C.nestedClient), plain].sort());
});

const NOT_SERVED = [
  { name: 'without dsh.client', manifest: servedManifest({ dsh: {} }) },
  { name: 'without a dsh field', manifest: { ...servedManifest(), dsh: undefined } },
  { name: 'without exports ./client', manifest: servedManifest({ exports: { ['./' + C.manifest]: './' + C.manifest } }) },
  { name: 'whose ./client export points at a missing file', manifest: servedManifest({ exports: { [C.clientExport]: C.missingTarget } }) },
];
for (const { name, manifest } of NOT_SERVED) {
  test('clientFiles: ignores a manifest ' + name, (t) => {
    const dir = scratch(t);
    servedPackage(dir, { [C.chunk.a]: C.body.one }, manifest);
    assert.deepEqual(clientFiles(dir), []);
    assert.deepEqual(staleStamps(dir), []);
  });
}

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
  const { mtimeMs } = statSync(client);
  assert.deepEqual(staleStamps(dir), []);
  assert.deepEqual(writeStamps(dir), []);
  assert.equal(read(client), C.clientBody);
  assert.equal(statSync(client).mtimeMs, mtimeMs);
});

test('stamp lifecycle: unstamped → stamped → chunk edited → restamped → chunks removed → unstamped', (t) => {
  const dir = scratch(t);
  const client = servedPackage(dir, { [C.chunk.side]: C.body.before });
  const restamp = () => {
    assert.deepEqual(staleStamps(dir), [client]);
    assert.deepEqual(writeStamps(dir), [client]);
    assert.deepEqual(staleStamps(dir), []);
    assert.deepEqual(writeStamps(dir), [], 'a second writeStamps writes nothing');
    assert.equal(read(client), stamped(C.clientBody, digestOf(client)));
  };

  restamp();
  assertStampedWith(read(client), digestOf(client));
  const firstDigest = digestOf(client);

  put(dir, C.chunk.side, C.body.after);
  restamp();
  assert.notEqual(digestOf(client), firstDigest);
  assert.equal(stampCount(read(client)), 1);

  rmSync(join(dir, C.chunk.side));
  restamp();
  assert.equal(read(client), C.clientBody, 'removing every chunk removes the stamp');
});

test('editing client.js above its stamp does not make it stale', (t) => {
  const dir = scratch(t);
  const client = servedPackage(dir, { [C.chunk.a]: C.body.one });
  writeStamps(dir);
  put(dir, C.client, stamped(C.clientEdited, digestOf(client)));
  assert.deepEqual(staleStamps(dir), []);
});

test('staleMessage names each file relative to the root and the fix command', (t) => {
  const dir = scratch(t);
  const files = [join(dir, RUNNER.app.dir, C.client), join(dir, RUNNER.other.dir, C.client)];
  const message = staleMessage(dir, files);
  assert.ok(message.includes(STAMP.command), message);
  for (const file of files) assert.ok(message.includes(relative(dir, file)), message);
  assert.ok(!message.includes(dir), message);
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

test('runner refuses a package whose own stamp is stale, before running any test file', (t) => {
  const { root, app, run } = runnerWorkspace(t);
  const { status, stderr, output } = run(app);
  assert.notEqual(status, 0, output);
  assert.ok(stderr.includes(relative(root, app.client)), output);
  assert.ok(stderr.includes(STAMP.command), output);
  assert.ok(!existsSync(app.marker), 'no test file ran');
});

test('runner tests a package once its stamp is fresh, even when a sibling package is stale', (t) => {
  const { app, other, run } = runnerWorkspace(t);
  assert.deepEqual(writeStamps(app.abs), [app.client]);
  const { status, output } = run(app);
  assert.equal(status, 0, output);
  assert.ok(existsSync(app.marker), output);
  assert.deepEqual(staleStamps(other.abs), [other.client], 'the sibling stayed stale');
});

test('repository: every committed chunked client.js is stamped', () => {
  const stale = staleStamps(REPO);
  assert.deepEqual(stale, [], staleMessage(REPO, stale));
});

// ---- end to end against the installed DSH ClientModuleRegistry ------------------------------

const runtimeOf = (version) => join(userInfo().homedir, DSH.versionsDir, version, DSH.modules);
const installed = (version) => existsSync(join(runtimeOf(version), DSH.clientModules));

/** Opens DSH's registry for the fixture package under base, as one DSH start would. */
async function dshRegistry(version) {
  const load = (module) => import(pathToFileURL(join(runtimeOf(version), module)).href);
  const [{ Context }, { ClientModuleRegistry }] = await Promise.all([load(DSH.cordis), load(DSH.clientModules)]);
  return (base) => {
    const ctx = new Context();
    const entry = { options: { name: DSH.pkg }, fiber: {}, disabled: false,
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

if (!DSH.versions.some(installed)) test('DSH registry end to end', { skip: 'none of ' + DSH.versions.join(', ') + ' is installed' }, () => {});
for (const version of DSH.versions.filter(installed)) {
  test('DSH ' + version + ': changing only a side chunk changes its served rev', async (t) => {
    const open = await dshRegistry(version);
    const base = scratch(t);
    const dir = join(base, DSH.modules, DSH.pkg);
    const client = servedPackage(dir, { [C.chunk.side]: C.body.before });
    // The fixture lives in node_modules (so DSH resolves it), which a repository walk skips: stamp its own folder.
    assert.deepEqual(writeStamps(dir), [client]);
    const first = open(base);
    await assertServes(first, C.chunk.side, C.body.before);

    assert.equal(C.body.after.length, C.body.before.length);
    put(dir, C.chunk.side, C.body.after);
    // Control (the DSH defect): client.js is not touched, so its stat (mtime, ctime, size) is identical
    // and DSH keeps the rev, serving the new bytes at the URL browsers cached as immutable.
    const unstamped = open(base);
    assert.equal(unstamped.rev, first.rev);

    assert.deepEqual(writeStamps(dir), [client]);
    const restarted = open(base);
    assert.notEqual(restarted.rev, first.rev);
    await assertServes(restarted, C.chunk.side, C.body.after);
    assert.equal((await restarted.fetch(C.chunk.side, first.rev)).status, DSH.missing);
  });
}
