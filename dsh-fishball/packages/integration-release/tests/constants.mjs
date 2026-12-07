/**
 * Values of the release and package-boundary rows. Sources (never an implementation): the REL-PACK task
 * and the user's release brief of 2026-11-17 (old test/v3/release/pack constants), R-ARCH-08 / R-BND-01 /
 * F-UI / the amenities split (old test/v3/contract/package-boundaries constants), the user's decision of
 * 2026-11-21 (2e1dbfd4: the amenities ship with Fishball; core and fishball-ui name the board nowhere),
 * the user's decision of 2026-11-30 (fishball-board deleted from the repository), the owner's decision of
 * 2026-12-05 (the fishball-amenities umbrella is deleted; fishball-core depends on and bundles the
 * amenities and inserts their rows; the release packs fishballShared, heartbeat, taskboard, consultant,
 * core), and the test restructure
 * (docs/testing/README.md, 2026-11-22: tests/ folders never ship; fishball-test-helpers is private and no
 * package under test imports it). A value marked "harness" is a budget or plumbing, not an oracle.
 */
import path from 'node:path'
import { REPO } from 'fishball-test-helpers/packages'

export const VERSION = '1.2.0-alpha.1'

/** The Fishball packages (all of this repository's packages under test) and their roles. */
export const FISHBALL = Object.freeze({
  library: 'fishball-shared',
  core: 'fishball-core',
  ui: 'fishball-ui',
  heartbeat: 'fishball-heartbeat',
  taskboard: 'fishball-taskboard',
  consultant: 'fishball-consultant',
  mailTriage: 'fishball-mail-triage',
  helpers: 'fishball-test-helpers',
})
/** The private test tools no shipped file may reach: Fishball's helpers and the neutral dsh-test-support both sides use. */
export const TEST_TOOLS = Object.freeze([FISHBALL.helpers, 'dsh-test-support'])
/** Every package under test (fishball-test-helpers is a test tool, not one of them). */
// fishball-mail-triage imports fishball-shared (wall-clock), so the library-users rule (row 6) must see it.
export const NAMES = Object.freeze([FISHBALL.library, FISHBALL.core, FISHBALL.ui, FISHBALL.heartbeat, FISHBALL.taskboard, FISHBALL.consultant, FISHBALL.mailTriage])
/**
 * The amenities, the one list every rule reads (DESIGN.md: heartbeat, taskboard and consultant, each
 * its own package, depended on and bundled by fishball-core since 2026-12-05): each finds core only
 * through the optional `fishballInstance` service (design §9.1), never by import.
 */
const AMENITIES = Object.freeze([FISHBALL.heartbeat, FISHBALL.taskboard, FISHBALL.consultant])
/**
 * PLAT-EP-07 rows 1, 2, 3/7b and 7c as one expected policy (never derived from actual imports): each
 * rule names the packages it binds and what their code and manifests may never reach (a package never
 * counts against itself). fishball-core is the exception: only it may name the amenities (its manifest
 * depends on and bundles them).
 */
export const BOUNDARY_POLICY = Object.freeze([
  { row: '1', from: [FISHBALL.core], to: [FISHBALL.ui] },
  { row: '2', from: [FISHBALL.ui], to: [FISHBALL.core] },
  { row: '3/7b', from: [FISHBALL.library], to: NAMES, outside: true },
  { row: '7c', from: AMENITIES, to: [FISHBALL.core, FISHBALL.ui, ...AMENITIES] },
  { row: '7c', from: [FISHBALL.ui, FISHBALL.library], to: AMENITIES },
].map(Object.freeze))

/**
 * The release: one tarball per published package (scripts/release/constants.mjs PACKAGES is the pack's
 * own list; fishball-ui ships inside fishball-core's tarball, its manifest is private). `folder` is the
 * repository.directory every manifest names; it is read from the catalogue by name, never written here.
 */
/** The released packages, in publish order: the library, the amenities, then core, which bundles them. */
export const RELEASED = Object.freeze([FISHBALL.library, FISHBALL.heartbeat, FISHBALL.taskboard, FISHBALL.consultant, FISHBALL.core])
export const LIBRARIES = Object.freeze([FISHBALL.library])
/**
 * A package shipped inside another's tarball (fishball-core's manifest `files` lists `ui/`; fishball-ui is
 * private): Node resolves its bare imports from the carrier's bundled node_modules, so the carrier's
 * manifest is the one that must depend on and bundle what it imports.
 */
export const CARRIED = Object.freeze({ [FISHBALL.ui]: FISHBALL.core })
export const tarballName = (name) => name + '-' + VERSION + '.tgz'

/** Manifest and dependency vocabulary (npm's and DSH's own field names). */
export const FIELDS = Object.freeze({
  deps: Object.freeze(['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']),
  dev: 'devDependencies',
  runtime: 'dependencies',
  bundled: Object.freeze(['bundleDependencies', 'bundledDependencies']),
  peersMeta: 'peerDependenciesMeta',
  dsh: 'dsh', client: 'client', exports: 'exports', private: 'private',
})

/** npm pack and the tarball layout. */
export const PACK = Object.freeze({
  command: 'npm', manifest: 'package.json', nodeModules: 'node_modules', prefix: 'package/',
  dryRunArgs: Object.freeze(['pack', '--dry-run', '--json', '--ignore-scripts']),
  env: Object.freeze({ npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' }),
  jsonStart: /^\[/m,
  maxStdoutBytes: 64 * 1024 * 1024,
})

/** The parse worker (harness). */
export const SCAN = Object.freeze({
  worker: path.join(import.meta.dirname, 'support', 'parse-worker.mjs'),
  execArgv: Object.freeze(['--expose-internals', '--no-warnings']),
  js: /\.(?:c|m)?js$/,
  digest: 'sha256',
  unparsed: 'shipped JS that does not parse: ', workerExit: 'the parse worker exited without its results, code ',
})

/** The test restructure (2026-11-22): what never ships and what no package under test imports. */
export const TESTS_RULE = Object.freeze({
  /** A tests/ (or test/, __tests__/) folder segment anywhere in a shipped path. */
  folder: /(?:^|\/)(?:tests?|__tests__)\//,
  samples: Object.freeze({
    hit: Object.freeze(['tests/a.test.mjs', 'ui/tests/x/README.md', 'node_modules/z/test/a.js', '__tests__/a.js']),
    clean: Object.freeze(['src/testing.js', 'contest.js', 'tests.js', 'src/attest/x.js', 'latest/x.js']),
  }),
  /** The controlled world: a synthetic package with a nested folder holding tests (as fishball-core holds ui/). */
  sample: Object.freeze({ prefix: 'fbtest-int-release-tests-', name: 'fbtest-tests-sample', version: '0.0.0', file: 'ui/tests/a.test.mjs', kept: 'ui/index.js' }),
  controlled: Object.freeze([
    Object.freeze({ partition: 'folder only', files: Object.freeze(['ui/']), ships: true }),
    Object.freeze({ partition: 'folder with !ui/tests/', files: Object.freeze(['ui/', '!ui/tests/']), ships: false }),
  ]),
})

/** R-ARCH-08 rule (5) read strictly (Fishball, 2026-11-16): every library module has at least this many users. */
export const MIN_LIBRARY_USERS = 2
/** REMOVE-V2b: fishball-shared's single-user modules moved into their one user, fishball-core. */
export const MOVED_INTO_CORE = Object.freeze(['files', 'oauth-client'].map((module) => Object.freeze({ module, file: module + '.js', specifier: FISHBALL.library + '/' + module })))
/** R-SHARED (3): core's private Skills store, which since REMOVE-V2b takes no helper from the library. */
export const SHARED_READER = 'skills-store.js'
/** Row 6 self-check of the counting rule on synthetic importer tables (no package is read). */
export const USERS_RULE = Object.freeze({
  module: 'fbtest-module.js', reexport: 'fbtest-reexport.js', selfFile: 'fbtest-self-', importerFile: 'fbtest-',
  cases: Object.freeze([
    { partition: 'BVA no importer', direct: [], via: [], pass: false },
    { partition: 'BVA one importer', direct: [FISHBALL.core], via: [], pass: false },
    { partition: 'BVA two importers', direct: [FISHBALL.core, FISHBALL.ui], via: [], pass: true },
    { partition: 'EP three importers', direct: [FISHBALL.core, FISHBALL.ui, FISHBALL.heartbeat], via: [], pass: true },
    { partition: 'EP one package importing it from two files counts once', direct: [FISHBALL.core, FISHBALL.core], via: [], pass: false },
    { partition: 'EP the library importing its own module does not count', direct: [FISHBALL.core, FISHBALL.library], via: [], pass: false },
    { partition: 'EP two packages reaching it only through a re-exporting library module', direct: [], via: [FISHBALL.core, FISHBALL.ui], pass: true },
  ].map(Object.freeze)),
})

/**
 * SHELVE-BOARD's code half, still standing after 2e1dbfd4 (its message: "SHELVE-BOARD's rule that core
 * and fishball-ui never name the board still holds"): no identifier or string of their shipped JS, no
 * shipped data file (READMEs and licences are prose) and no manifest field names the board. Since
 * fishball-board was deleted (the user, 2026-11-30) the rule guards that core keeps no special case
 * for it; the name is a literal here because the package no longer exists.
 *
 * The Task Board (fishball-taskboard) is a live feature and is not that board (the owner, 2026-12-05):
 * "Task Board" / "task-board" / "TASK_BOARD", and core's RETIRED_BOARD_EVENT (the retired Task Board v2
 * event types core discards), are its names, so `liveTaskBoard` samples must pass while the deleted
 * package's spellings (`hit`) are still caught.
 */
export const SHELVED_BOARD = Object.freeze({
  pkg: 'fishball-board',
  holders: Object.freeze([FISHBALL.core, FISHBALL.ui]),
  mention: /fishball-board|(?<![a-z])(?<!task[\s_-]?)(?<!retired_)board(?![a-z])/i,
  prose: /(?:^|\/)(?:README|LICENSE|THIRD_PARTY_NOTICES)[^/]*$/i,
  samples: Object.freeze({
    hit: Object.freeze(['fishball-board', '/api/fishball/board', 'board_search', 'Board', 'open the board', 'the retired board', 'BOARD_EVENT']),
    clean: Object.freeze(['dashboard', 'clipboard-write', 'onboarding', 'keyboard', 'settings.onboarding', 'fishball-taskboard', 'taskboard']),
  }),
  liveTaskBoard: Object.freeze(['Task Board wakes', 'the task board', 'retired-task-board-event', 'TASK_BOARD', 'RETIRED_BOARD_EVENT']),
  /**
   * Core's Fishball settings draw the Task Board's add-on card from fishball-taskboard's public routes
   * (core bundles the task board, 850350ec; the card's model re-read, 3b3ac424), so core's shipped JS names
   * that board's route and the `board` view it answers (a key and a variable). Exactly these values pass;
   * every other mention, the deleted package's spellings included, is still caught.
   */
  liveTaskBoardRefs: Object.freeze(['board', 'api/fishball-taskboard/board']),
})
/** A package with browser code ships a client entry (the amenities split: only such a package carries dsh.client). */
export const CLIENT = Object.freeze({ file: /^client(?:\.[\w-]+)?\.js$/ })

/** DSH's own path inspection (the Plugins page's add) refuses a package with no dsh.bundle with this problem. */
export const INSPECT = Object.freeze({ manager: 'dsh-plugin-manager', refused: 'refused', notABundle: 'not-a-bundle', profileName: 'fbtest-inspect-profile', manifest: 'package.json', anchor: 'anchor.json' })

/** The release folder (written beforehand by `node scripts/pack-v3.mjs`; FBTEST_RELEASE_DIR moves it). */
export const RELEASE = Object.freeze({
  env: 'FBTEST_RELEASE_DIR',
  /** FBTEST_RELEASE_REQUIRED=1: a missing release fails instead of skipping (the old release-check gate). */
  requiredEnv: 'FBTEST_RELEASE_REQUIRED', requiredOn: '1',
  dir: path.resolve(process.env.FBTEST_RELEASE_DIR ?? path.join(REPO, '.runtime', 'release', VERSION)),
  skipReason: 'release folder missing: run `node scripts/pack-v3.mjs` first (.runtime/release/' + VERSION + '; FBTEST_RELEASE_DIR moves it)',
  tarballSuffix: '.tgz', sums: 'SHA256SUMS', install: 'INSTALL.md', publish: 'PUBLISH.md', offlineStore: 'offline-store.mjs',
  docs: Object.freeze(['INSTALL.md', 'PUBLISH.md']),
  store: 'pnpm-store', cache: 'pnpm-cache',
  sumLine: /^([0-9a-f]{64}) {2}(\S(?:.*\S)?)$/,
  sumSamples: Object.freeze({
    valid: Object.freeze(['a'.repeat(64) + '  x.tgz', '0123456789abcdef'.repeat(4) + '  fishball-core-1.0.0-alpha.1.tgz']),
    invalid: Object.freeze(['a'.repeat(63) + '  x.tgz', 'a'.repeat(65) + '  x.tgz', 'a'.repeat(64) + ' x.tgz', 'a'.repeat(64) + '   x.tgz',
      'A'.repeat(64) + '  x.tgz', 'a'.repeat(64) + '\tx.tgz', 'a'.repeat(64) + '  ', 'g'.repeat(64) + '  x.tgz']),
  }),
  publishLine: /^\s*npm publish\s+\S*?([\w.-]+\.tgz)\b/,
  publishSamples: Object.freeze({
    hit: Object.freeze(['npm publish ./fishball-core-1.0.0-alpha.1.tgz --tag alpha', '  npm publish fishball-shared-1.0.0-alpha.1.tgz']),
    clean: Object.freeze(['npm view fishball-core@1.0.0-alpha.1 version', '# npm publish', 'shasum -a 256 -c SHA256SUMS']),
  }),
  lineBreak: '\n',
})

/** Requirement 1: every top-level manifest in a tarball. */
export const MANIFEST = Object.freeze({
  enginesNode: '>=22.14', enginesDsh: '>=0.2.2-rc.3 <0.2.3-0', dshEngine: 'dsh', license: 'MIT',
  repositoryUrlPart: 'github.com/Arrosam/dsh-fishball', publishTag: 'alpha',
  zod: 'zod', zodRange: '*', zodForbiddenFields: Object.freeze(['dependencies', 'optionalDependencies', 'devDependencies']),
  peerField: 'peerDependencies', hostScope: '@deepseek-ai/', hostPeerRange: '*',
  exactInternalFields: Object.freeze(['dependencies', 'optionalDependencies']),
  dshSemverOptions: Object.freeze({ includePrerelease: true }),
  /** BVA around `>=0.2.2-rc.3 <0.2.3-0`: the prerelease just below the floor. */
  dshBelowBound: '0.2.2-rc.2',
  /** Supported DSH releases inside the range (the newest 0.2.2 build included). */
  dshInside: Object.freeze(['0.2.2-rc.3', '0.2.2-rc.5']),
  /** Above the cap: every 0.2.3 prerelease and the final are refused (the user, 2026-12-01). */
  dshAboveCap: Object.freeze(['0.2.3-alpha.1', '0.2.3-alpha.3', '0.2.3']),
  /** Fishball's release pin of its own MCP client (old mcp-pins.mjs; core's manifest note: pinned at 2.4.0). */
  mcpPins: Object.freeze({ [FISHBALL.core]: Object.freeze([Object.freeze({ name: '@modelcontextprotocol/client', version: '2.4.0' })]) }),
  semver: 'semver',
})

/** Requirement 6: no tests or runtime junk anywhere in a tarball (bundled node_modules included). */
export const JUNK = Object.freeze({
  dirSegments: Object.freeze(['test', 'tests', '__tests__', 'spikes', '.runtime', 'coverage']),
  fileNames: Object.freeze([/\.test\./, /\.log$/, /^\.DS_Store$/, /^\.env$/, /\.sqlite/, /\.db$/, /^\.npmrc$/, /^pnpm-lock\.yaml$/, /^package-lock\.json$/]),
  samples: Object.freeze({
    junk: Object.freeze(['test/a.js', 'lib/tests/a.js', 'node_modules/z/__tests__/x.js', 'spikes/s.js', '.runtime/x.json', 'coverage/lcov.info',
      'a.test.js', 'src/b.test.mjs', 'debug.log', 'lib/.DS_Store', '.env', 'data.sqlite', 'data.sqlite-wal', 'x.db', '.npmrc', 'pnpm-lock.yaml', 'node_modules/q/package-lock.json']),
    clean: Object.freeze(['testing/a.js', 'contest.js', 'lib/test.js', 'tests.js', 'latest/x.js', 'src/attest/x.js', 'log.txt', 'db.js',
      'catalog.json', 'node_modules/q/package.json', 'environment.js', 'logger.mjs']),
  }),
})

/** Requirement 4: fishball-core bundles its runtime closure, its MCP client among it. */
export const CORE_CLOSURE = Object.freeze({ owner: FISHBALL.core, mcpClient: MANIFEST.mcpPins[FISHBALL.core][0], walkFields: Object.freeze(['dependencies']) })
/** Requirement 7: the pack script stages bundled packages into node_modules/; every other path matches the folder's own listing. */
export const STAGED = Object.freeze([/^node_modules\//])

/** The pack script's checker (`--check`, `--out <dir>`; exit 0 = intact). */
export const PACK_SCRIPT = Object.freeze({
  catalog: path.join(REPO, 'scripts', 'release', 'constants.mjs'),
  file: path.join(REPO, 'scripts', 'pack-v3.mjs'), check: '--check', out: '--out', okExit: 0,
  absentDir: 'no-such-release', flipMask: 0xff,
  offsets: Object.freeze({ first: () => 0, middle: (size) => Math.floor(size / 2), last: (size) => size - 1 }),
  tamperTarget: FISHBALL.core, strayTarball: 'fbtest-stray-' + VERSION + '.tgz', unexpected: /unexpected/i,
})

/** DSH's CLI and profile (the release documents use the web profile). */
export const DSH = Object.freeze({
  bin: path.join('.bin', 'dsh'), profile: 'web', okExit: 0,
  profileDir: (home, profile) => path.join(home, 'profiles', profile),
  bundlesPath: Object.freeze(['dsh', 'profile', 'bundles']),
  cacheArgs: (cache) => ['--cache-dir=' + cache, '--registry=https://registry.npmjs.org'],
  pluginArgs: (profile, tarballs, store, cache) => ['plugin', '--profile', profile, 'add', ...tarballs, '--offline', '--store-dir=' + store, ...DSH.cacheArgs(cache), '--ignore-scripts'],
  /** A later install with no --store-dir (INSTALL.md: keep the folder; a later --offline add needs its cache and the registry). */
  laterArgs: (profile, tarball, cache) => ['plugin', '--profile', profile, 'add', tarball, '--offline', ...DSH.cacheArgs(cache)],
})

/**
 * INSTALL.md's install sets (scripts/release/constants.mjs INSTALL_SETS: standalone = core, which
 * installs everything, each amenity alone), each with an `other` plugin of the release installed later
 * from outside the folder (REL-ST-02; one with no third-party dependency of its own, as the old rows
 * chose). The standalone set has none: every other released plugin is already inside core's tarball.
 */
export const SETS = Object.freeze([
  Object.freeze({ key: 'standalone', pkgs: Object.freeze([FISHBALL.core]), other: null }),
  Object.freeze({ key: 'heartbeat', pkgs: Object.freeze([FISHBALL.heartbeat]), other: FISHBALL.taskboard }),
  Object.freeze({ key: 'taskboard', pkgs: Object.freeze([FISHBALL.taskboard]), other: FISHBALL.heartbeat }),
  Object.freeze({ key: 'consultant', pkgs: Object.freeze([FISHBALL.consultant]), other: FISHBALL.heartbeat }),
])
export const INSTALL_DOC = Object.freeze({
  fence: /^\s*```/,
  /** The documented add command; what follows it is parsed word by word (support/install-doc.mjs addCommand). */
  addCommand: /\bdsh plugin --profile web add(?=\s|$)/,
  /** Any call of `dsh … add`: inside a fenced block it must be the documented form. */
  anyDshAdd: /\bdsh\b.*\sadd(?=\s|$)/,
  releaseFolder: '$PWD',
  /** The only options the documented forms use (scripts/release/document-tools.mjs); any other is refused. */
  options: Object.freeze(['--offline', '--store-dir', '--cache-dir', '--registry']),
  optionStart: '--', optionValue: '=', quote: '"',
  quoted: /"[^"]*"/g, word: /(?:[^\s"]+|"[^"]*")+/g,
  /** Shell syntax the documented add line never carries after `add` (a chained or redirected command). */
  operator: /[;|&<>()`]/,
  spec: /^(@?[^@\s]+)(?:@([^@\s]+))?$/,
  offlineFlag: '--offline',
  shell: '/bin/bash', shellArgs: Object.freeze(['-e', '-c']),
  binDir: 'bin', cliName: 'dsh', laterDir: 'later', runs: 2,
  unexpectedStore: /ERR_PNPM_UNEXPECTED_STORE/,
  modulesYaml: Object.freeze(['node_modules', '.modules.yaml']), storeDirKey: 'storeDir',
})

/** Isolation of every child process (harness): a scratch HOME and caches, no user npm config, a dead proxy. */
export const ISOLATION = Object.freeze({
  path: '/opt/homebrew/bin:/usr/bin:/bin', userconfig: '/dev/null', globalconfigFile: 'globalrc',
  deadProxy: 'http://127.0.0.1:9', proxyScheme: 'http://', proxyHost: '127.0.0.1',
  proxyVars: Object.freeze(['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'npm_config_https_proxy', 'npm_config_proxy']),
  homeDir: 'home', npmCacheDir: 'npm-cache', dshHomeDir: 'dsh-home', emptyStoreDir: 'empty-store', emptyCacheDir: 'empty-cache', copyDir: 'release-copy',
  tempPrefix: 'fbtest-int-release-', tar: '/usr/bin/tar', tarList: '-tzf',
})
/** Harness budgets (waiting only). */
export const BUDGET = Object.freeze({ toolMs: 300000, checkCaseMs: 1800000, checkStatesMs: 3600000, installCaseMs: 600000, docCaseMs: 1200000, maxOutputBytes: 64 * 1024 * 1024, tailChars: 4000 })

/** Case ids: the old suites' families. */
/**
 * The pack script's catalogue (scripts/release/constants.mjs), as the 2026-12-05 decision fixes it:
 * PACKAGES keys in publish order (each amenity before core, which bundles it) and INSTALL_SETS
 * (core's set installs everything; each amenity can be installed alone).
 */
export const CONSULTANT_RELEASE = Object.freeze({
  member: 'consultant',
  carrier: 'core',
  packages: Object.freeze(['fishballShared', 'heartbeat', 'taskboard', 'consultant', 'core']),
  installSets: Object.freeze({ standalone: Object.freeze(['core']), heartbeat: Object.freeze(['heartbeat']), taskboard: Object.freeze(['taskboard']), consultant: Object.freeze(['consultant']) }),
})

export const CASE = Object.freeze({
  consultant: 'REL-CONSULTANT',
  plat: 'PLAT-EP-07', host: 'HOST-EP-03', shelve: 'SHELVE-EP-01', tests: 'REL-TESTS', helpers: 'REL-HELPERS',
  oracle: 'REL-ORACLE', layout: 'REL-EP-01', sums: 'REL-EP-02', extras: 'REL-EP-03', manifest: 'REL-EP-04', engines: 'REL-DT-01', peers: 'REL-DT-02',
  links: 'REL-EP-05', bundling: 'REL-DT-03', closure: 'REL-EP-06', junk: 'REL-EP-08', dryRun: 'REL-EP-09', check: 'REL-ST-01',
  standalone: 'REL-SYS-02', alone: 'REL-SYS-03', emptyStore: 'REL-DT-04', docOrder: 'REL-EP-10', docFresh: 'REL-ST-02', publish: 'REL-EP-14',
})