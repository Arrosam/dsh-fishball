import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test, { after } from 'node:test';
import { areaProblems, changedAreas, pickAreas } from '../scripts/test-areas.mjs';
import { ALL, TEST_AREAS } from '../scripts/test-area-map.mjs';
import { ROOT, suites, workspaces } from '../scripts/test-workspaces.mjs';

// A caller's Git worktree variables must not redirect the fixture repositories.
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key];
Object.assign(process.env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull });

const MAP_FILE = 'scripts/test-area-map.mjs';
const CLI = 'scripts/test.mjs';
const RELEASE_CLI = 'scripts/test-release.mjs';
const SUITE = '.test.mjs';
const TIMEOUT_MS = 30_000;
// What the runner imports from outside scripts/ when it really runs tests (--list needs none of it).
const RUNTIME = [
  ...['config', 'constants'].map((name) => `dsh-connector/packages/dsh-connector-test-helpers/src/${name}.mjs`),
  'dsh-fishball-instance/packages/test-helpers/src/constants.mjs',
];
const GHOST = 'ghost';
const USAGE = 'Usage';
const EDITED = 'export const changed = true;\n';
const BRANCH = Object.freeze({ base: 'staging', feature: 'feature' });

const BOARD = Object.freeze({ name: 'fishball-taskboard', dir: 'amenities/taskboard' });
const CORE = Object.freeze({ name: 'fishball-core', dir: 'dsh-fishball/packages/core' });
const UI = Object.freeze({ name: 'fishball-ui', dir: CORE.dir + '/ui' });
const SHARED = Object.freeze({ name: 'fishball-shared', dir: 'dsh-fishball/packages/shared' });
const HELPERS = Object.freeze({ name: 'fishball-test-helpers', dir: 'dsh-fishball/packages/test-helpers' });
const SUPPORT = Object.freeze({ name: 'dsh-test-support', dir: 'test-support' });
// Outside the product folders: its real runs need no installed DSH.
const PLAIN = Object.freeze({ name: '@fixture/plain', dir: 'packages/plain' });
const SUITE_ONLY = Object.freeze({ name: 'fishball-integration-suite', dir: 'dsh-fishball/packages/integration-suite' });
const at = (pkg, file) => pkg.dir + '/' + file;
const testFile = (name) => 'tests/' + name + SUITE;
const command = (pkg, ...areas) => [`node ${CLI} ${pkg.name}`, ...areas.map((area) => '--area=' + area)].join(' ');

// Different counts per package and area, so a count on stderr can only mean one selection.
const STEMS = Object.freeze({
  [BOARD.name]: { alpha: ['alpha-one', 'alpha-two'], beta: ['beta-one', 'sub/deep'], gamma: ['gamma'] },
  [CORE.name]: { one: ['core-a', 'core-b', 'core-c'], two: ['core-d'] },
});
const PLAIN_STEMS = ['left-one', 'left-two', 'right-one'];
const plainTest = (stem) => `import test from 'node:test';\ntest('ran ${stem}', () => {});\n`;
const FAST = ['alpha-one', 'beta-one'];
const BOARD_STEMS = Object.values(STEMS[BOARD.name]).flat();
const CORE_STEMS = Object.values(STEMS[CORE.name]).flat();
const BOARD_AREAS = Object.keys(STEMS[BOARD.name]);
const CORE_AREAS = Object.keys(STEMS[CORE.name]);

const MAPS = Object.freeze({
  [BOARD.name]: {
    tests: { alpha: 'alpha-*', beta: 'beta-* sub/', gamma: 'gamma' },
    sources: [
      { files: 'src/local.js', areas: 'alpha' },
      { files: 'src/alpha.js', areas: 'alpha' },
      { files: 'src/beta.js', areas: 'beta gamma' },
      { files: 'src/shared/ package.json assets/icon.svg', areas: ALL },
      { files: 'tests/fixtures/data.json', areas: 'beta' },
      { files: 'tests/helper.mjs', areas: ALL },
      { files: 'docs/contract.md', areas: 'gamma' },
      { files: `/${at(CORE, 'src/named.js')} /${at(SHARED, 'README.md')}`, areas: 'beta' },
    ],
    fast: FAST.join(' '),
  },
  [CORE.name]: {
    tests: { one: 'core-a core-b core-c', two: 'core-*' },
    sources: [
      { files: 'src/ package.json', areas: ALL },
      { files: `/${at(UI, 'client.js')} /${at(UI, testFile('ui'))} /${at(BOARD, 'src/local.js')}`, areas: 'two' },
      { files: `/${at(SHARED, 'extra/')}`, areas: 'one' },
    ],
  },
  [PLAIN.name]: {
    tests: { left: 'left-*', right: 'right-*' },
    sources: [{ files: 'package.json index.js', areas: ALL }],
    fast: 'left-one right-one',
  },
});
const BOARD_MAP = MAPS[BOARD.name];
const DOC_NAMES = ['README.md', 'USE-CASES.md', 'LICENSE'];
const DOCS = [...DOC_NAMES, 'docs/guide.md', 'docs/deep/demo.js'];
// Inside a folder that a row covers, and in one that none covers.
const NESTED_DOCS = ['src/shared/', 'extra/'].flatMap((dir) => DOC_NAMES.map((name) => dir + name));
const PACKAGES = [
  [BOARD, { dependencies: [SHARED], devDependencies: [HELPERS] },
    ['src/local.js', 'src/alpha.js', 'src/beta.js', 'src/shared/store.js', 'assets/icon.svg', 'tests/fixtures/data.json', 'tests/helper.mjs',
      'docs/contract.md', ...DOCS, ...BOARD_STEMS.map(testFile)]],
  [CORE, { dependencies: [BOARD] }, ['src/core.js', 'src/named.js', ...CORE_STEMS.map(testFile)]],
  [UI, {}, ['client.js', 'other.js', testFile('ui')]],
  [SHARED, {}, ['index.js', 'README.md', 'extra/tool.js', 'extra/README.md', testFile('shared')]],
  [HELPERS, { devDependencies: [SUPPORT] }, ['wait.mjs']],
  [SUPPORT, {}, ['src/leaks.mjs']],
  [PLAIN, {}, ['index.js']],
  [SUITE_ONLY, { dependencies: [BOARD, CORE] }, ['src/run.js', testFile('all')]],
];

const catalogEntry = (catalog, { name }) => catalog.find((pkg) => pkg.name === name);
const absolute = (pkg, stems) => stems.map((stem) => join(pkg.abs, testFile(stem)));
const sorted = (values) => [...values].sort();

function run(cwd, command, args) {
  // The CLI starts its own Node test runner: it must not inherit this worker's context.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: TIMEOUT_MS });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

/** `line` is the command after `node scripts/test.mjs`, without quoting. */
const cli = (cwd, line, script = CLI) => run(cwd, process.execPath, [script, ...line.split(' ')]);

/** One subtest per case; a case starts with its name. */
async function each(t, cases, check) {
  for (const [name, ...row] of cases) await t.test(name, () => { check(name, ...row); });
}

/** A small repository with this repo's runner and its own map, one commit on staging, on a feature branch. */
function createRepo({ stagingFiles = [], maps = MAPS } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fishball-areas-')));
  after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, content = 'export {};\n') => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  const json = (file, value) => write(file, JSON.stringify(value) + '\n');
  const git = (...args) => {
    const { status, stderr } = run(root, 'git', args);
    assert.equal(status, 0, stderr);
  };

  json('package.json', { name: '@fixture/root', private: true, type: 'module', workspaces: PACKAGES.map(([{ dir }]) => dir) });
  write('.gitignore', 'ignored.js\n');
  for (const [pkg, uses, files] of PACKAGES) {
    const declared = Object.entries(uses).map(([field, list]) => [field, Object.fromEntries(list.map(({ name }) => [name, '*']))]);
    json(at(pkg, 'package.json'), { name: pkg.name, version: '1.0.0', type: 'module', ...Object.fromEntries(declared) });
    for (const file of files) write(at(pkg, file));
  }
  for (const file of readdirSync(join(ROOT, 'scripts'))) {
    if (file.endsWith('.mjs') && !file.endsWith(SUITE)) cpSync(join(ROOT, 'scripts', file), join(root, 'scripts', file));
  }
  for (const file of RUNTIME) cpSync(join(ROOT, file), join(root, file));
  for (const stem of PLAIN_STEMS) write(at(PLAIN, testFile(stem)), plainTest(stem));
  write(MAP_FILE, `export const ALL = ${JSON.stringify(ALL)}\nexport const TEST_AREAS = ${JSON.stringify(maps)}\n`);
  for (const file of stagingFiles) write(file);
  git('init', '--initial-branch', BRANCH.base, '--template=');
  git('config', 'user.name', 'Fishball Test Fixture');
  git('config', 'user.email', 'fishball-test@example.invalid');
  git('add', '--all');
  git('commit', '-m', 'Create fixture workspaces');
  git('switch', '-c', BRANCH.feature);
  return {
    root, write, git, catalog: workspaces(root),
    edit: (file) => write(file, EDITED),
    remove: (file) => rmSync(join(root, file)),
    cli: (line) => cli(root, line),
  };
}

// Shared by every test that leaves the files as it found them.
const repo = createRepo();
const board = catalogEntry(repo.catalog, BOARD);
const core = catalogEntry(repo.catalog, CORE);
const real = workspaces(ROOT);
const mapped = real.filter(({ name }) => Object.hasOwn(TEST_AREAS, name));
const realAreas = ({ name }) => Object.keys(TEST_AREAS[name].tests);

function assertIncludes(text, tokens) {
  for (const token of tokens) assert.ok(text.includes(token), `expected ${JSON.stringify(token)} in:\n${text}`);
}

/** Every reported problem must be about the one seeded fault, and say what to add, remove or use instead. */
function assertProblems(problems, token, { name } = BOARD) {
  assert.ok(problems.length, `nothing reported for ${token}`);
  for (const problem of problems) {
    assertIncludes(problem, [token, name, MAP_FILE]);
    assert.match(problem, /\b(add|remove|use)\b/i);
  }
}

function withFile(file, check) {
  repo.write(file);
  try { check(); } finally { repo.remove(file); }
}

/** cases: [name, expected [file, npm name, areas][], files without an entry]; the packages of one file come in catalog order. */
function changedTable(t, catalog, cases, maps) {
  const plain = (rows) => rows.map(([file, name, areas]) => [file, name, sorted(areas).join(' ')].join(' | ')).sort();
  return each(t, cases, (_name, expected, silent = []) => {
    const files = [...new Set(expected.map(([file]) => file)), ...silent];
    const entries = changedAreas(catalog, files, maps);
    // `pkg` may be the workspace entry or its npm name.
    const rows = entries.map(({ file, pkg, areas }) => [file, pkg.name ?? pkg, areas]);
    assert.deepEqual(plain(rows), plain(expected));
    for (const file of files) {
      const names = rows.filter(([changed]) => changed === file).map(([, name]) => name);
      assert.deepEqual(names, catalog.map(({ name }) => name).filter((name) => names.includes(name)));
    }
    for (const { why } of entries) assert.ok(typeof why === 'string' && why.trim(), 'every entry needs a reason');
  });
}

function assertListed(result, pkg, files) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, [`${pkg.name}: ${files.length} test file(s)`, ...files.map((file) => '  ' + relative(pkg.root, file)), ''].join('\n'));
}

function assertRefused({ status, stdout, stderr }, tokens = []) {
  assert.equal(status, 1, stdout + stderr);
  assert.equal(stdout, '');
  assert.ok(stderr.trim(), 'expected a message on stderr');
  assertIncludes(stderr, tokens);
}

test('real map: every key is a workspace', () => {
  assert.deepEqual(sorted(mapped.map(({ name }) => name)), sorted(Object.keys(TEST_AREAS)));
});

for (const pkg of mapped) {
  test(`real map: ${pkg.name} is valid, and its areas hold every test file exactly once`, () => {
    assert.deepEqual(areaProblems(pkg), []);
    const all = suites(pkg);
    const union = realAreas(pkg).flatMap((area) => pickAreas(pkg, all, { area: [area] }));
    assert.deepEqual(sorted(union), sorted(all));
    assert.deepEqual(pickAreas(pkg, all, { area: realAreas(pkg) }), all);
  });
}

const assertValid = (pkg, map) => assert.deepEqual(areaProblems(pkg, map), []);

test('areaProblems: the fixture maps are valid; documentation, ignored and nested-workspace files need no row, fast is optional', () => {
  for (const fast of [BOARD_MAP.fast, '', undefined]) assertValid(board, { ...BOARD_MAP, fast });
  assertValid(core, MAPS[CORE.name]);
  withFile(at(BOARD, 'src/ignored.js'), () => assertValid(board, BOARD_MAP));
  withFile(at(UI, 'src/new.js'), () => assertValid(core, MAPS[CORE.name]));
});

test('areaProblems: a relative pattern never matches a file of a nested workspace', () => {
  const { sources, ...map } = MAPS[CORE.name];
  assertProblems(areaProblems(core, { ...map, sources: [...sources, { files: 'ui/other.js', areas: 'two' }] }), 'ui/other.js', CORE);
});

test('areaProblems: a new file is owned only by an exact name, a prefix or a folder that really matches; documentation needs none', async (t) => {
  const accepted = [...['alpha-', 'alpha-x/deep', 'sub/deeper/still'].map(testFile), 'src/shared/deep/new.js', ...NESTED_DOCS];
  const unowned = [
    ...['delta', 'alpha', 'gamma-2', 'subway', 'nested/gamma'].map(testFile),
    'src/new.js', 'src/alpha.jsx', 'src/shared-new.js', 'assets/new.svg', 'SKILL.md', 'docs-new.md',
    'tests/new-helper.mjs', 'tests/fixtures/new.json',
  ];
  await each(t, accepted.map((file) => [file]), (file) => withFile(at(BOARD, file), () => assertValid(board, BOARD_MAP)));
  await each(t, unowned.map((file) => [file]), (file) => withFile(at(BOARD, file), () => {
    // A test may be named by its file or by its map name.
    const check = () => assertProblems(areaProblems(board, BOARD_MAP), file.replace(/^tests\//, '').replace(SUITE, ''));
    check(); // untracked
    repo.git('add', '--', at(BOARD, file));
    try { check(); } finally { repo.git('reset', '--quiet'); }
  }));
});

test('areaProblems: rejects a map row that owns nothing or names no real area', async (t) => {
  const tests = (changes) => ({ ...BOARD_MAP, tests: { ...BOARD_MAP.tests, ...changes } });
  const source = (files, areas = ALL) => ({ ...BOARD_MAP, sources: [...BOARD_MAP.sources, { files, areas }] });
  const alphaRow = (areas) => ({ ...BOARD_MAP, sources: BOARD_MAP.sources.with(1, { files: 'src/alpha.js', areas }) });
  const fast = (patterns) => ({ ...BOARD_MAP, fast: patterns });
  await each(t, [
    ['stale test pattern', tests({ alpha: 'alpha-* ' + GHOST }), GHOST],
    ['stale source name', source('src/ghost.js'), 'src/ghost.js'],
    ['stale source folder', source('ghost/'), 'ghost/'],
    ...['ghost.js', 'ghost/', 'ghost*'].map((file) => `/${at(CORE, file)}`).map((file) => [`stale pattern of another package: ${file}`, source(file), file]),
    ['the same file of another package in two rows', source('/' + at(CORE, 'src/named.js')), at(CORE, 'src/named.js')],
    ['stale fast name', fast('alpha-one ' + GHOST), GHOST],
    ['the same name twice in the fast list', fast('alpha-one beta-one alpha-one'), 'alpha-one'],
    ['a fast name shadowed by an earlier prefix', fast('alpha-* alpha-one'), 'alpha-one'],
    ['the same test pattern in two areas', tests({ beta: 'beta-* sub/ alpha-*' }), 'alpha-*'],
    ['a test name shadowed by an earlier prefix', tests({ beta: 'beta-* sub/ alpha-one' }), 'alpha-one'],
    ['the same source in two rows', source('src/alpha.js'), 'src/alpha.js'],
    ['a source shadowed by an earlier folder', source('src/shared/store.js'), 'src/shared/store.js'],
    ['an area without patterns', tests({ empty: '' }), 'empty'],
    ['an unknown area', alphaRow('alpha nowhere'), 'nowhere'],
    ['a source row without an area', alphaRow(''), 'src/alpha.js'],
  ], (_name, map, token) => assertProblems(areaProblems(board, map), token));
  await t.test('an area whose every test file is taken by an earlier one', () => {
    assertIncludes(areaProblems(board, tests({ late: 'alpha-one' })).join('\n'), ['late', 'alpha-one']);
  });
});

test('areaProblems: a deleted tracked file makes its own row stale instead of being asked for', () => {
  const file = at(BOARD, 'src/alpha.js');
  repo.remove(file);
  try { assertProblems(areaProblems(board, BOARD_MAP), 'src/alpha.js'); } finally { repo.write(file); }
});

test('pickAreas: keeps the given order and subset; rejects what selects nothing', async (t) => {
  const reversed = [...BOARD_STEMS].reverse();
  await each(t, [
    [BOARD_STEMS, { area: ['beta', 'alpha', 'alpha'] }, ['alpha-one', 'alpha-two', 'beta-one', 'sub/deep']],
    [reversed, { area: ['alpha', 'beta'] }, ['sub/deep', 'beta-one', 'alpha-two', 'alpha-one']],
    [['alpha-two', 'gamma'], { area: ['alpha'] }, ['alpha-two']],
    [reversed, { fast: true }, [...FAST].reverse()],
    [BOARD_STEMS, { area: ['alpha', 'gamma'], fast: true }, ['alpha-one']],
    [BOARD_STEMS, { area: ['alpha'], fast: false }, ['alpha-one', 'alpha-two']],
  ].map((row) => [JSON.stringify(row.slice(0, 2)), ...row]), (_name, stems, choice, expected) => {
    assert.deepEqual(pickAreas(board, absolute(board, stems), choice, BOARD_MAP), absolute(board, expected));
  });
  const broken = { ...BOARD_MAP, fast: GHOST };
  const shared = catalogEntry(repo.catalog, SHARED);
  await each(t, [
    ['unknown area', board, BOARD_STEMS, { area: ['alpha', 'nowhere'] }, BOARD_MAP, ['nowhere', ...BOARD_AREAS]],
    ['a name every object has', board, BOARD_STEMS, { area: ['toString'] }, BOARD_MAP, ['toString', ...BOARD_AREAS]],
    ['no fast file in the area', board, BOARD_STEMS, { area: ['gamma'], fast: true }, BOARD_MAP, []],
    ['no given file in the area', board, ['gamma'], { area: ['alpha'] }, BOARD_MAP, []],
    ['no files', board, [], { area: ['alpha'] }, BOARD_MAP, []],
    ['broken map', board, BOARD_STEMS, { area: ['alpha'] }, broken, areaProblems(board, broken)],
    ['package without a map', shared, ['shared'], { area: ['alpha'] }, undefined, [SHARED.name]],
  ], (_name, pkg, stems, choice, map, tokens) => {
    assert.throws(() => pickAreas(pkg, absolute(pkg, stems), choice, map), ({ message }) => {
      assert.ok(message.trim());
      assertIncludes(message, tokens);
      return true;
    });
  });
});

test('changedAreas: fixture decision table', async (t) => {
  const own = (file, areas = BOARD_AREAS) => [at(BOARD, file), BOARD.name, areas];
  const allCore = (file) => [file, CORE.name, CORE_AREAS];
  const withUser = (file, areas) => [own(file, areas), allCore(at(BOARD, file))];
  const usedByBoth = (pkg, file) => [[at(pkg, file), BOARD.name, BOARD_AREAS], allCore(at(pkg, file))];
  await changedTable(t, repo.catalog, [
    ['no change', []],
    ['a test file', [own(testFile('alpha-one'), ['alpha'])]],
    ['a mapped source and its user', withUser('src/beta.js', ['beta', 'gamma'])],
    ['a shared source', withUser('src/shared/store.js')],
    ['a user that names the source: its row instead of every area', [own('src/local.js', ['alpha']), [at(BOARD, 'src/local.js'), CORE.name, ['two']]]],
    ['the same through a folder', [[at(SHARED, 'extra/tool.js'), BOARD.name, BOARD_AREAS], [at(SHARED, 'extra/tool.js'), CORE.name, ['one']]], [at(SHARED, 'extra/README.md')]],
    ['a source named by a package that does not use its owner', [[at(CORE, 'src/named.js'), BOARD.name, ['beta']], allCore(at(CORE, 'src/named.js'))]],
    ['documentation named by another package', [[at(SHARED, 'README.md'), BOARD.name, ['beta']]]],
    ['test helper and fixture', [own('tests/helper.mjs'), own('tests/fixtures/data.json', ['beta'])]],
    ['documentation', [], DOCS.map((file) => at(BOARD, file))],
    ...NESTED_DOCS.map((file) => ['nested documentation ' + file, [], [at(BOARD, file)]]),
    ['documentation that a row names', [own('docs/contract.md', ['gamma'])]],
    ['a source with no row', withUser('src/gone.js')],
    ['a test and a test helper with no row', [own(testFile('gone')), own('tests/gone.mjs')]],
    ['a test renamed across areas', [own(testFile('alpha-old'), ['alpha']), own(testFile('beta-new'), ['beta'])]],
    ['a source renamed, old side gone from the map', [...withUser('src/gone.js'), ...withUser('src/alpha.js', ['alpha'])]],
    ['nested workspace files', [], ['other.js', 'gone.js', testFile('gone')].map((file) => at(UI, file))],
    ['a source and a test of a nested workspace named by the parent', ['client.js', testFile('ui')].map((file) => [at(UI, file), CORE.name, ['two']])],
    ['a used package without a map', usedByBoth(SHARED, 'index.js')],
    ['tests and documentation of a used package', [], [at(SHARED, testFile('shared')), at(SHARED, 'LICENSE')]],
    ['a direct helper', usedByBoth(HELPERS, 'wait.mjs')],
    ['a helper used through another helper', usedByBoth(SUPPORT, 'src/leaks.mjs')],
    ['the user itself, and an unmapped package', [allCore(at(CORE, 'src/core.js'))], [at(SUITE_ONLY, 'src/run.js')]],
  ], MAPS);
  const integration = { tests: { suite: 'all' }, sources: [{ files: 'src/ package.json', areas: ALL }] };
  await changedTable(t, repo.catalog, [['a mapped integration user', withUser('src/alpha.js', ['alpha'])]], { ...MAPS, [SUITE_ONLY.name]: integration });
  await t.test('the reason says that a path is not in the map', () => {
    assert.match(changedAreas(repo.catalog, [at(BOARD, testFile('gone'))], MAPS)[0].why, /\bnot\b.*\bmap/i);
  });
});

test('changedAreas: real map examples', async (t) => {
  const BOARD_DOC = 'dsh-fishball/docs/plugins/fishball-taskboard.md';
  const all = (pkg, file) => [file, pkg.name, realAreas(pkg)];
  const rowOf = (pkg, file, pattern = file) =>
    [at(pkg, file), pkg.name, TEST_AREAS[pkg.name].sources.find(({ files }) => files.split(' ').includes(pattern)).areas.split(' ')];
  await changedTable(t, real, [
    ['reviews', [rowOf(BOARD, 'src/reviews.js'), all(CORE, at(BOARD, 'src/reviews.js'))]],
    ['client chunk', [[at(BOARD, 'client.board.js'), BOARD.name, ['view', 'review', 'project', 'session', 'watch', 'suggestions']], [at(BOARD, 'client.board.js'), CORE.name, ['surface']]]],
    ['wake queue, read by the task board', [rowOf(CORE, 'src/wake-queue/store.js', 'src/wake-queue/'), [at(CORE, 'src/wake-queue/store.js'), BOARD.name, ['project', 'watch']]]],
    ['product documentation outside both packages', [[BOARD_DOC, BOARD.name, ['watch']]]],
    ['test', [[at(BOARD, testFile('rules')), BOARD.name, ['board']]]],
    ['ask model in the nested ui', [[at(CORE, 'ui/client.asks-model.js'), CORE.name, ['cards', 'project']]]],
    ['other nested ui file', [], [at(CORE, 'ui/client.strip.js')]],
    ['only the README that a row names', [[at(CORE, 'contracts/README.md'), CORE.name, ['surface']]], [at(CORE, 'README.md'), at(BOARD, 'README.md')]],
    ...[at(BOARD, 'src/store.js'), at(HELPERS, 'wait.mjs'), at(SHARED, 'wake-notice.js'), at(SUPPORT, 'src/wait.mjs')]
      .map((file) => ['every area of both for ' + file, [all(BOARD, file), all(CORE, file)]]),
  ]);
});

test('CLI --list: area, second area, file and fast decision table', async (t) => {
  await each(t, [
    // null: nothing is left, refused
    ['--list', BOARD_STEMS],
    ['--file=alpha-one --list', ['alpha-one']],
    ['--area=alpha --list', ['alpha-one', 'alpha-two']],
    ['--area=beta --area=alpha --list', ['alpha-one', 'alpha-two', 'beta-one', 'sub/deep']],
    ['--area=alpha --file=alpha-two --list', ['alpha-two']],
    ['--area=alpha --file=beta-one --list', null],
    ['--area=alpha --area=beta --file=beta-one --list', ['beta-one']],
    ['--fast --list', FAST],
    ['--fast --file=alpha-one --list', ['alpha-one']],
    ['--fast --file=alpha-two --list', null],
    ['--fast --area=alpha --list', ['alpha-one']],
    ['--fast --area=gamma --list', null],
    ['--fast --area=alpha --area=beta --list', FAST],
    ['--fast --area=alpha --area=beta --file=beta-one --list', ['beta-one']],
    ['--fast --area=alpha --file=beta-one --list', null],
    ['--fast --area=alpha --area=beta --file=alpha-two --list', null],
    [`--area=gamma --serial --against=${BRANCH.base} --list -- --test-name-pattern=x`, ['gamma']],
  ], (flags, stems) => {
    const result = repo.cli(`${BOARD.name} ${flags}`);
    if (stems) assertListed(result, board, sorted(absolute(board, stems)));
    else assertRefused(result);
  });
});

test('CLI refusals: exit 1 with a message and no output', async (t) => {
  await each(t, [
    [BOARD.name + ' --area=nowhere --list', ['nowhere', ...BOARD_AREAS]],
    [BOARD.name + ' --area=alpha --area=nowhere --list', ['nowhere', ...BOARD_AREAS]],
    [BOARD.name + ' --area= --list'],
    [SHARED.name + ' --area=alpha --list', [SHARED.name]],
    [SHARED.name + ' --fast --list', [SHARED.name]],
    [CORE.name + ' --fast --list', [CORE.name]],
    ['--changed --area=alpha --list', [USAGE]],
    ['--changed --area=alpha', [USAGE]],
    ['--changed --area=alpha --fast --list', [USAGE]],
  ], (line, tokens) => assertRefused(repo.cli(line), tokens));
  await each(t, [['--area=alpha --list', '--area'], ['--fast --list', '--fast']], (line, flag) => {
    const { status, stderr } = cli(ROOT, line, RELEASE_CLI);
    assert.notEqual(status, 0);
    assertIncludes(stderr, [flag]);
  });
});

test('CLI --list on the real repo: the full list is unchanged and an area is a part of it', async (t) => {
  await each(t, [
    ...[...mapped, catalogEntry(real, SHARED)].map((pkg) => [pkg.name + ' --list', pkg, suites(pkg)]),
    ...mapped.map((pkg) => [pkg, realAreas(pkg)[0]])
      .map(([pkg, area]) => [`${pkg.name} --area=${area} --list`, pkg, pickAreas(pkg, suites(pkg), { area: [area] })]),
  ], (line, pkg, files) => assertListed(cli(ROOT, line), pkg, files));
});

/** stdout holds the selected npm names only; the rest of the advice is on stderr. */
function assertSelected({ status, stdout, stderr }, names, tokens, expectedStatus = 0) {
  assert.equal(status, expectedStatus, stderr);
  assert.equal(stdout, names.map((name) => name + '\n').join(''));
  assertIncludes(stderr, tokens);
  return stderr;
}
const countOfFiles = (count) => new RegExp(`\\b${count}\\b[^\\n]*\\bfiles?\\b`);

test('CLI --changed --list: explains every changed path and selects the areas of its package and users', () => {
  const changed = createRepo();
  const source = at(BOARD, 'src/alpha.js');
  changed.edit(source);
  const stderr = assertSelected(changed.cli('--changed --list'), [CORE.name, BOARD.name],
    [source, command(BOARD, 'alpha'), command(CORE), ...changedAreas(changed.catalog, [source], MAPS).map(({ why }) => why)]);
  assert.match(stderr, countOfFiles(STEMS[BOARD.name].alpha.length));
  assert.match(stderr, countOfFiles(CORE_STEMS.length));
  assert.ok(!stderr.includes(command(CORE) + ' --area'), stderr);
  assert.doesNotMatch(stderr, /still selects whole packages/);

  const [from, to] = [testFile('alpha-two'), testFile('beta-two')].map((file) => at(BOARD, file));
  changed.git('mv', from, to);
  assertSelected(changed.cli('--changed --list'), [CORE.name, BOARD.name], [source, from, to, command(BOARD, 'alpha', 'beta')]);
});

test('CLI --changed --list: documentation selects no mapped package; a used package selects its users', async (t) => {
  const changed = createRepo();
  // Cumulative: each step changes one more file.
  await each(t, [
    ['documentation of a mapped package', at(BOARD, 'README.md'), [], []],
    ['documentation of a package without a map, read by one user', at(SHARED, 'README.md'), [SHARED, BOARD], [command(BOARD, 'beta')]],
    ['a source of a package without a map', at(SHARED, 'index.js'), [CORE, SHARED, BOARD], [command(CORE), command(BOARD)]],
  ], (_name, file, selected, commands) => {
    changed.edit(file);
    assertSelected(changed.cli('--changed --list'), selected.map(({ name }) => name), commands);
  });
});

test('CLI --changed --list: only the broken map of a touched package fails, after the names', () => {
  const unmapped = at(BOARD, 'src/unmapped.js');
  const changed = createRepo({ stagingFiles: [unmapped] });
  changed.edit(at(CORE, 'src/core.js'));
  assertSelected(changed.cli('--changed --list'), [CORE.name], [CORE.name]);
  changed.edit(unmapped);
  assertSelected(changed.cli('--changed --list'), [CORE.name, BOARD.name], ['src/unmapped.js', MAP_FILE], 1);
});

test('CLI --changed: a broken map of a touched package fails the run', () => {
  const changed = createRepo({ maps: { ...MAPS, [PLAIN.name]: { ...MAPS[PLAIN.name], fast: GHOST } } });
  changed.edit(at(PLAIN, 'index.js'));
  const { status, stdout, stderr } = changed.cli('--changed');
  assert.equal(status, 1, stdout + stderr);
  assertIncludes(stderr, [GHOST, MAP_FILE]);
});

for (const fast of ['', undefined]) {
  test(`CLI --changed --fast --list: advisory, names what is left out (core has fast: ${JSON.stringify(fast)})`, async (t) => {
    const changed = createRepo({ maps: { ...MAPS, [CORE.name]: { ...MAPS[CORE.name], fast } } });
    // Cumulative: each step changes one more package. Only the board has a fast list.
    await each(t, [
      ['a package with a fast list', at(BOARD, 'src/local.js'), []],
      ['and one without a map', at(SHARED, 'index.js'), [SHARED.name]],
      ['and a mapped one without a fast list', at(CORE, 'src/core.js'), [SHARED.name, CORE.name]],
    ], (_name, file, leftOut) => {
      changed.edit(file);
      const stderr = assertSelected(changed.cli('--changed --fast --list'), [BOARD.name], leftOut);
      assert.match(stderr, /advisory/i);
      assert.match(stderr, countOfFiles(BOARD_STEMS.length - FAST.length));
    });
  });
}

test('CLI without --list runs exactly the selected files', async (t) => {
  const changed = createRepo();
  const check = (line, expected) => {
    const { status, stdout, stderr } = changed.cli(line);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(PLAIN_STEMS.filter((stem) => stdout.includes('ran ' + stem)), expected, stdout);
  };
  changed.write(at(PLAIN, testFile('left-one')), plainTest('left-one') + EDITED);
  await each(t, [
    ['--changed', ['left-one', 'left-two']],
    ['--changed --fast', ['left-one', 'right-one']],
  ], check);
  changed.edit(at(PLAIN, 'index.js'));
  await each(t, [
    [PLAIN.name + ' --area=left', ['left-one', 'left-two']],
    [PLAIN.name + ' --area=left --fast', ['left-one']],
    [PLAIN.name, PLAIN_STEMS],
    ['--changed --fast', ['left-one', 'right-one']],
    ['--changed', PLAIN_STEMS],
  ], check);
});
