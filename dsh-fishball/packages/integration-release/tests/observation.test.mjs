/**
 * Black-box regression cases for the release oracles' own observation helpers (tests/support): runTool,
 * parseTarball, the INSTALL.md add-command readers, parseFiles and observePackages. Written from the
 * requirements only; the helpers are driven through their exports.
 *
 * Techniques: EP (A exit vs failure classes, B tar entry kinds and malformed classes, C line kinds,
 * D parse outcomes), BVA (exit codes 0/1/255, data sizes 0/512/513, PAX lengths 0 / below prefix /
 * past body, a version that only starts with VERSION), DT (C options, quotes and operators; the
 * operand tables of onlineLineIndex and unreleasedAddOperands).
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after } from 'node:test'
import zlib from 'node:zlib'
import { caseTest } from 'fishball-test-helpers/cases'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { VERSION } from './constants.mjs'
import { addCommand, onlineLineIndex, parseTarball, runTool, unreleasedAddOperands } from './support/release.mjs'
import { observePackages, parseFiles } from './support/scan.mjs'

const F = Object.freeze({
  id: 'REL-ORACLE', options: Object.freeze({ timeout: 10000 }), prefix: 'fbtest-int-release-obs-',
  env: Object.freeze({ PATH: process.env.PATH ?? '/usr/bin:/bin' }),
  run: Object.freeze({
    missing: '/nonexistent/fbtest-no-such-tool', out: 'fbtest-out', err: 'fbtest-err', codes: [0, 1, 3, 255], timeoutMs: 200,
    hang: 'setTimeout(()=>{},60000)', selfKill: "process.kill(process.pid, 'SIGKILL')",
  }),
  tar: Object.freeze({
    bin: '/usr/bin/tar', list: '-tzf', listEnv: Object.freeze({ LC_ALL: 'en_US.UTF-8' }), file: 'archive.tgz', block: 512, endBlocks: 2,
    layout: Object.freeze({ name: [0, 100], mode: [100, 8], uid: [108, 8], gid: [116, 8], size: [124, 12], mtime: [136, 12], chksum: [148, 8], type: [156, 1], linkname: [157, 100], magic: [257, 6], version: [263, 2], prefix: [345, 155] }),
    fixed: Object.freeze({ mode: '0000644\0', uid: '0000000\0', gid: '0000000\0', mtime: '00000000000\0', magic: 'ustar\0', version: '00' }),
    sumBlank: ' '.repeat(8), sumDigits: 6, sumTail: '\0 ', octal: 8,
    type: Object.freeze({ file: '0', nul: '\0', hard: '1', symlink: '2', dir: '5', pax: 'x', global: 'g', longName: 'L', longLink: 'K' }),
    paxName: 'PaxHeader', gnuName: '././@LongLink', nul: '\0', badSize: '0000000001x\0', truncatedSize: 1000,
    long: 'package/' + 'n'.repeat(120) + '.js', utf8: 'package/ñandú-魚.js', target: 'package/' + 't'.repeat(120) + '.js',
  }),
  doc: Object.freeze({
    add: 'dsh plugin --profile web add', fence: '```', opts: '--offline --store-dir="$FISHBALL_STORE" --cache-dir="$PWD/pnpm-cache" --registry=https://registry.npmjs.org',
    optNames: ['--offline', '--store-dir', '--cache-dir', '--registry'],
    released: ['fishball-shared', 'fishball-core', 'fishball-heartbeat', 'fishball-taskboard', 'fishball-consultant', 'fishball-amenities'],
    core: 'fishball-core', heartbeat: 'fishball-heartbeat', ui: 'fishball-ui', board: 'fishball-board', leftPad: 'left-pad', otherVersion: '1.0.0', older: '1.1.0-alpha.0',
    scoped: '@scope/pkg', storeLine: 'FISHBALL_STORE="$(node "$PWD/offline-store.mjs" "$PWD/pnpm-store" "$(dsh plugin --profile web root --silent)" "$(dsh plugin --profile web store path --silent)")" &&',
  }),
  js: Object.freeze({
    esm: 'import "./dep.js"\nexport const a = 1\n', dep: './dep.js', script: 'with (Math) { max(1, 2) }\n', bad: 'export const = ;\n', bad2: 'function (\n',
    pkg: 'fbtest-obs-pkg', manifest: 'package.json', index: 'index.js', libBad: 'lib/bad.js', rootBad: 'bad2.js', good: 'export const a = 1\n',
  }),
})
const { tar: TAR, doc: DOC, js: JS } = F
const dirs = new TempDirsHelper()
after(() => dirs.removeAll())
const row = (part, title, fn) => caseTest(F.id, part, title, F.options, fn)

/** Rejects (sync throw or rejected promise) with an Error whose message contains every needle. */
const rejectsNaming = (fn, ...needles) => assert.rejects(async () => fn(), (e) => {
  assert.ok(e instanceof Error, `not an Error: ${e}`)
  for (const n of needles) assert.ok(e.message.includes(n), `message ${JSON.stringify(e.message)} lacks ${JSON.stringify(n)}`)
  return true
})
const writeFiles = (dir, files) => Object.entries(files).forEach(([rel, text]) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text)
})

// ---- A runTool -------------------------------------------------------------------------------------------
const node = (code, timeoutMs) => runTool(process.execPath, ['-e', code], { env: F.env, cwd: dirs.make(F.prefix), timeoutMs })
const R = F.run
R.codes.forEach((code, i) => row(`A${i + 1}`, `runTool resolves the numeric exit status ${code} with stdout and output`, async () => {
  const r = await node(`process.stdout.write(${JSON.stringify(R.out)}); process.stderr.write(${JSON.stringify(R.err)}); process.exit(${code})`)
  assert.deepEqual({ code: r.code, stdout: r.stdout, output: r.output }, { code, stdout: R.out, output: `${R.out}\n${R.err}` })
}))
;[
  ['missing executable', () => runTool(R.missing, [], { env: F.env, cwd: dirs.make(F.prefix) }), R.missing],
  ['killed after timeoutMs', () => node(R.hang, R.timeoutMs), process.execPath],
  ['killed by a signal', () => node(R.selfKill), process.execPath],
].forEach(([what, run, file], i) => row(`A${R.codes.length + i + 1}`, `runTool rejects naming the program: ${what}`, () => rejectsNaming(run, file)))

// ---- B parseTarball --------------------------------------------------------------------------------------
const octal = (n, width) => n.toString(TAR.octal).padStart(width - 1, '0') + TAR.nul
function header({ name, type = TAR.type.file, size = 0, linkname = '', prefix = '', sizeField = octal(size, TAR.layout.size[1]), badSum = false }) {
  const b = Buffer.alloc(TAR.block)
  const put = (key, value) => { const [at, len] = TAR.layout[key]; Buffer.from(value).copy(b, at, 0, len) }
  Object.entries({ ...TAR.fixed, name, size: sizeField, type, linkname, prefix, chksum: TAR.sumBlank }).forEach(([k, v]) => put(k, v))
  const sum = b.reduce((a, x) => a + x, 0) + (badSum ? 1 : 0)
  put('chksum', sum.toString(TAR.octal).padStart(TAR.sumDigits, '0') + TAR.sumTail)
  return b
}
const pad = (bytes) => Buffer.concat([bytes, Buffer.alloc((TAR.block - (bytes.length % TAR.block)) % TAR.block)])
const entry = (h, data = '') => { const bytes = Buffer.from(data); return Buffer.concat([header({ size: bytes.length, ...h }), pad(bytes)]) }
/** A PAX record '<len> <body>\n' whose len counts the bytes of the whole record, its own digits included. */
const paxLine = (body) => { const n = Buffer.byteLength(` ${body}\n`); for (let d = 1; ; d++) if (String(n + d).length === d) return `${n + d} ${body}\n` }
const pax = (records, type = TAR.type.pax) => entry({ name: TAR.paxName, type }, records)
const gnu = (type, value) => entry({ name: TAR.gnuName, type }, value + TAR.nul)
function tgz(parts, end = true) {
  const file = path.join(dirs.make(F.prefix), TAR.file)
  fs.writeFileSync(file, zlib.gzipSync(Buffer.concat([...parts, Buffer.alloc(end ? TAR.block * TAR.endBlocks : 0)])))
  return file
}
const e = (p, data = '', type = TAR.type.file, linkname = '') => ({ path: p, type, linkname, data })
const T = TAR.type
const nfc = (s) => s.normalize('NFC')
const VALID = [
  ['plain regular file', [entry({ name: 'package/index.js' }, 'hello')], [e('package/index.js', 'hello')]],
  ['NUL typeflag is reported as 0', [entry({ name: 'package/a.js', type: T.nul }, 'a')], [e('package/a.js', 'a')]],
  ['directory', [entry({ name: 'package/lib/', type: T.dir }), entry({ name: 'package/lib/x.js' }, 'x')], [e('package/lib/', '', T.dir), e('package/lib/x.js', 'x')]],
  ['ustar prefix + name', [entry({ prefix: 'package/deep/er', name: 'file.js' }, 'p')], [e('package/deep/er/file.js', 'p')]],
  ['PAX path overrides only the next entry', [pax(paxLine(`path=${TAR.long}`)), entry({ name: 'package/short.js' }, 'x'), entry({ name: 'package/after.js' }, 'y')], [e(TAR.long, 'x'), e('package/after.js', 'y')]],
  ['PAX path with a multi-byte UTF-8 value', [pax(paxLine(`path=${TAR.utf8}`)), entry({ name: 'package/u.js' }, 'u')], [e(TAR.utf8, 'u')]],
  ['PAX linkpath on a symlink', [pax(paxLine(`linkpath=${TAR.target}`)), entry({ name: 'package/link', type: T.symlink, linkname: 'package/x' })], [e('package/link', '', T.symlink, TAR.target)]],
  ['PAX global header is skipped', [pax(paxLine('comment=fbtest'), T.global), entry({ name: 'package/g.js' }, 'g')], [e('package/g.js', 'g')]],
  ['GNU long name', [gnu(T.longName, TAR.long), entry({ name: 'package/cut.js' }, 'c')], [e(TAR.long, 'c')]],
  ['GNU long link', [gnu(T.longLink, TAR.target), entry({ name: 'package/link', type: T.symlink, linkname: 'package/x' })], [e('package/link', '', T.symlink, TAR.target)]],
  ['hard link', [entry({ name: 'package/index.js' }, 'h'), entry({ name: 'package/hard', type: T.hard, linkname: 'package/index.js' })], [e('package/index.js', 'h'), e('package/hard', '', T.hard, 'package/index.js')]],
  ...[0, TAR.block, TAR.block + 1].map((size) => [`file of size ${size} then the next entry`, [entry({ name: 'package/sized' }, 's'.repeat(size)), entry({ name: 'package/next' }, 'n')], [e('package/sized', 's'.repeat(size)), e('package/next', 'n')]]),
]
VALID.forEach(([title, parts, expected], i) => row(`B${i + 1}`, `parseTarball reads ${title}`, async () => {
  const file = tgz(parts)
  const listed = execFileSync(TAR.bin, [TAR.list, file], { env: { ...F.env, ...TAR.listEnv } }).toString('utf8').split('\n').filter(Boolean)
  // The system tar may print names in another Unicode normalization form (macOS), so compare NFC forms.
  assert.deepEqual(listed.map(nfc), expected.map((x) => nfc(x.path)), 'fixture check: the system tar lists the expected paths')
  const entries = await parseTarball(file)
  assert.ok(entries.every((x) => Buffer.isBuffer(x.data)), 'data is a Buffer')
  assert.deepEqual(entries.map((x) => ({ path: x.path, type: x.type, linkname: x.linkname || '', data: x.data.toString('utf8') })), expected)
}))
const NEXT = entry({ name: 'package/next.js' }, 'n')
const MALFORMED = [
  ['a PAX record of declared length 0', [pax('0 path=x\n'), NEXT]],
  ['a PAX record shorter than its own length prefix', [pax('1 path=x\n'), NEXT]],
  ['a PAX record running past the PAX body', [pax('30 path=x\n'), NEXT]],
  ['a PAX record without =', [pax(paxLine('pathx')), NEXT]],
  ['a PAX record not ending in a newline', [pax(paxLine('path=x').replace(/\n$/, 'X')), NEXT]],
  ['entry data running past the end of the archive', [entry({ name: 'package/cut.js', size: TAR.truncatedSize }, 'x'.repeat(100))], false],
  ['a size field that is not octal', [entry({ name: 'package/s.js', sizeField: TAR.badSize }, 'x'), NEXT]],
  ['a header checksum that does not match', [entry({ name: 'package/c.js', badSum: true }, 'x'), NEXT]],
  ['no end-of-archive zero block', [entry({ name: 'package/a.js' }, 'a'), NEXT], false],
]
MALFORMED.forEach(([title, parts, end = true], i) => row(`B${VALID.length + i + 1}`, `parseTarball throws naming the file for ${title}`, () => {
  const file = tgz(parts, end)
  return rejectsNaming(() => parseTarball(file), file)
}))

// ---- C INSTALL.md add commands ---------------------------------------------------------------------------
const at = (name, version = VERSION) => `${name}@${version}`
const tgzName = (name) => `${name}-${VERSION}.tgz`
const quoted = (name) => `"$PWD/${tgzName(name)}"`
const online = (...ops) => `${DOC.add} ${ops.join(' ')}`
const offline = (...names) => online(...names.map(quoted), DOC.opts)
const fenced = (...lines) => [DOC.fence + 'sh', ...lines, DOC.fence]
const spec = (name, version = VERSION) => ({ name, version })
const parsed = (specs = [], tarballs = [], options = []) => ({ specs, tarballs, options })
const CORE = at(DOC.core)
const ADD_ROWS = [
  ['prose', 'Install the packages with the commands below.', null],
  ['npm publish', `npm publish ${tgzName(DOC.core)}`, null],
  ['the store line', DOC.storeLine, null],
  ['an empty line', '', null],
  ['another plugin subcommand', 'dsh plugin --profile web remove fishball-core', null],
  ['one online spec', online(CORE), parsed([spec(DOC.core)])],
  ['bare and scoped operands', online(CORE, DOC.leftPad, at(DOC.scoped, DOC.otherVersion), DOC.scoped), parsed([spec(DOC.core), spec(DOC.leftPad, null), spec(DOC.scoped, DOC.otherVersion), spec(DOC.scoped, null)])],
  ['a double-quoted spec', online(`"${CORE}"`), parsed([spec(DOC.core)])],
  ['the offline form', offline(DOC.core, DOC.heartbeat), parsed([], [tgzName(DOC.core), tgzName(DOC.heartbeat)], DOC.optNames)],
  ['options kept in order', online(CORE, '--registry=https://registry.npmjs.org', '--offline'), parsed([spec(DOC.core)], [], ['--registry', '--offline'])],
]
ADD_ROWS.forEach(([title, line, expected], i) => row(`C${i + 1}`, `addCommand reads ${title}`, () => {
  const r = addCommand(line)
  assert.deepEqual(r && { specs: r.specs.map(({ name, version }) => ({ name, version })), tarballs: r.tarballs, options: r.options }, expected)
}))
const ADD_THROWS = [
  ['an unsupported option', online(CORE, '--force')],
  ['an unbalanced double quote', online(`"$PWD/${tgzName(DOC.core)}`)],
  ...[';', '|', '&&'].map((op) => [`the shell operator ${op}`, online(CORE, op, 'echo fbtest')]),
]
ADD_THROWS.forEach(([title, line], i) => row(`C${ADD_ROWS.length + i + 1}`, `addCommand throws naming the line for ${title}`, () => rejectsNaming(() => addCommand(line), line)))

const NAMES = [DOC.core, DOC.heartbeat]
const MATCH = online(CORE, at(DOC.heartbeat))
const docWith = (...lines) => ['# Install', ...fenced(offline(...NAMES), ...lines)]
const ONLINE_ROWS = [
  ['the exact online line', docWith(MATCH), 3],
  ['the first of two matches', docWith(MATCH, MATCH), 3],
  ['no online line (tarball form only)', docWith(), -1],
  ...[DOC.leftPad, at(DOC.leftPad, DOC.otherVersion), at(DOC.heartbeat, DOC.older)].map((x) => [`an extra operand ${x}`, docWith(online(CORE, at(DOC.heartbeat), x)), -1]),
  ['a version that only starts with VERSION', docWith(online(at(DOC.core, VERSION + '0'), at(DOC.heartbeat))), -1],
  ['a missing operand', docWith(online(CORE)), -1],
  ['a different order', docWith(online(at(DOC.heartbeat), CORE)), -1],
  ['an extra tarball', docWith(online(CORE, at(DOC.heartbeat), quoted(DOC.core))), -1],
]
ONLINE_ROWS.forEach(([title, lines, expected], i) => row(`C${ADD_ROWS.length + ADD_THROWS.length + i + 1}`, `onlineLineIndex: ${title}`, () => assert.equal(onlineLineIndex(lines, NAMES), expected)))

const BOARD_TGZ = tgzName(DOC.board)
const UNRELEASED_ROWS = [
  ['a valid doc', [...fenced(online(...DOC.released.map((n) => at(n)))), ...fenced(offline(...DOC.released))], []],
  ...[at(DOC.core, VERSION + '0'), DOC.leftPad, at(DOC.ui)].map((x) => [`the operand ${x}`, fenced(online(CORE, x)), [x]]),
  ['an unreleased tarball', fenced(online(quoted(DOC.core), `"$PWD/${BOARD_TGZ}"`, DOC.opts)), [BOARD_TGZ]],
  ['two unreleased operands in order', fenced(online(DOC.leftPad, CORE, at(DOC.ui))), [DOC.leftPad, at(DOC.ui)]],
  ['add lines outside fences', [online(DOC.leftPad), ...fenced(online(CORE)), online(at(DOC.ui))], []],
  ['an indented fence', ['  ' + DOC.fence + 'sh', online(DOC.leftPad), '  ' + DOC.fence], [DOC.leftPad]],
]
const UNRELEASED_FROM = ADD_ROWS.length + ADD_THROWS.length + ONLINE_ROWS.length
// Operands are reported as written; a tarball's '$PWD/' folder is not part of the contract, so compare basenames.
UNRELEASED_ROWS.forEach(([title, lines, expected], i) => row(`C${UNRELEASED_FROM + i + 1}`, `unreleasedAddOperands: ${title}`, () => {
  assert.deepEqual(unreleasedAddOperands(lines).map((x) => path.posix.basename(x)), expected)
}))

// ---- D parseFiles / observePackages ----------------------------------------------------------------------
function jsFiles(names) {
  const dir = dirs.make(F.prefix)
  writeFiles(dir, Object.fromEntries(names.map((n) => [`${n}.js`, JS[n]])))
  return names.map((n) => path.join(dir, `${n}.js`))
}
row('D1', 'parseFiles resolves module and script files with refs, names and strings', async () => {
  const [esm, script] = jsFiles(['esm', 'script'])
  const r = await parseFiles([esm, script])
  assert.deepEqual(Object.keys(r).sort(), [esm, script].sort())
  for (const f of [esm, script]) for (const k of ['refs', 'names', 'strings']) assert.ok(k in r[f], `${f} lacks ${k}`)
  assert.ok(r[esm].refs.some((x) => x.specifier === JS.dep), 'the ESM import is a ref')
})
row('D2', 'parseFiles resolves {} for no files', async () => assert.deepEqual(await parseFiles([]), {}))
;[['one broken file among good ones', ['esm', 'bad', 'script'], ['bad']], ['every broken file', ['bad', 'esm', 'bad2'], ['bad', 'bad2']]].forEach(([title, names, broken], i) =>
  row(`D${3 + i}`, `parseFiles rejects naming ${title}`, () => {
    const files = jsFiles(names)
    return rejectsNaming(() => parseFiles(files), ...broken.map((b) => files[names.indexOf(b)]))
  }))

function pkg(files, manifest = {}) {
  const dir = dirs.make(F.prefix)
  writeFiles(dir, { [JS.manifest]: JSON.stringify({ name: JS.pkg, version: '0.0.0', ...manifest }), [JS.index]: JS.good, ...files })
  return [{ name: JS.pkg, dir }]
}
row('D5', 'observePackages resolves a valid package with its shipped JS', async () => {
  const units = await observePackages(pkg({}))
  assert.ok(units.get(JS.pkg).js.includes(JS.index))
})
row('D6', 'observePackages ignores a broken file that is not shipped', async () => {
  const units = await observePackages(pkg({ [JS.libBad]: JS.bad }, { files: [JS.index] }))
  assert.ok(units.get(JS.pkg).js.includes(JS.index))
  assert.ok(!units.get(JS.pkg).js.includes(JS.libBad))
})
;[['one broken shipped file', { [JS.libBad]: JS.bad }], ['every broken shipped file', { [JS.libBad]: JS.bad, [JS.rootBad]: JS.bad2 }]].forEach(([title, files], i) =>
  row(`D${7 + i}`, `observePackages rejects naming the package and ${title}`, () => {
    const pkgs = pkg(files)
    return rejectsNaming(() => observePackages(pkgs), JS.pkg, ...Object.keys(files))
  }))
