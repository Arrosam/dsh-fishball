/**
 * DSH-WORKSPACE-CREATE black-box rows (K1 amendment, owner spec 2026-12-10), written from the
 * requirement, not from src/domain/dsh-workspace.js:
 * - workspace_create is a full-scope core tool listed right after workspaces_list; a pair-only
 *   caller neither lists nor may call it;
 * - input: the closed {path: string}; any other or extra argument → invalid-arguments;
 * - "DSH workspace folder" = join(<Documents>, 'deepseek-harness'), <Documents> being the DSH
 *   service workspaceController's config.documentsDirectory (set to a temp dir here);
 * - decision table, first matching row answers and nothing is created on a refusal:
 *   1 no workspaceController → feature-off; 2 path not absolute → forbidden (with a message);
 *   3 no Documents folder → feature-off; 4 not STRICTLY inside the folder (after '..' and the
 *   nearest existing ancestor's symlinks) → forbidden naming the folder; 5 an existing non-directory
 *   → conflict; 6 otherwise the directory is made (recursively) and workspaceController.create({path})
 *   is called with the lexically resolved absolute path; the answer is the registry entity's
 *   summary {workspaceId, title, path, available} and created (true new, false again, same id);
 *   7 create throws → operation-failed, no thrown text echoed.
 *
 * Level: integration. The real core tools on C-HTTP's real endpoint with the installed SDK's stock MCP
 * client (subject.mjs toolsWorld), over the connector's REAL session domain (createSessionDomain,
 * composed as C-WIRE composes it and as routing/presets-cases.mjs builds it) on a cordis context
 * where DSH's services are FAKED to their published API: workspaceController {config, create({path})
 * → {workspace, created}} mirroring DSH's WorkspaceCommands.create (resolveByPath, else registry
 * create), and workspaceRegistry {list, get, resolveByPath, create}. Files are real, in a throwaway
 * directory under the canonical temp dir (never a real Documents folder).
 *
 * Techniques: Equivalence Partitioning (caller power; argument shapes; inside / outside / boundary
 * paths; missing / existing directory), Boundary Value Analysis (the folder itself vs one level
 * inside; a sibling sharing the folder name's prefix; '..' that stays inside vs escapes), Decision
 * Table (rows 1–7 above, including precedence), State Transition (new → registered: created true then
 * false with the same id).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { INSTANCE } from 'dsh-connector-test-helpers/legacy'
import { importInstance } from 'dsh-connector-test-helpers/sdk'
import { SCOPE_HINT } from '../contract/k1-mcp-schema/constants.mjs'
import { sdkClient } from '../mcp-http/subject.mjs'
import { resolveRuntimePackages } from '../pairs/subject.mjs'
import { REVIEW_X as RX } from '../routing/constants.mjs'
import { routeWorld } from '../routing/subject.mjs'
import { assertRefusal, assertSuccess } from './cases.mjs'
import { FIXTURE, PAIR_ONLY, REFUSAL, SCOPE, TOOL } from './constants.mjs'
import { toolsWorld } from './subject.mjs'
import { WORKSPACE_CREATE as WC } from './workspace-create-constants.mjs'

const ID = Object.freeze({ ep: 'WSCREATE-EP', bva: 'WSCREATE-BVA', dt: 'WSCREATE-DT', st: 'WSCREATE-ST' })
const isDirectory = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const exists = (p) => { try { fs.lstatSync(p); return true } catch { return false } }
/** DSH's canonical spelling of a directory the fake registry stores (realpath when it exists). */
const canonical = (p) => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }

/** A fake DSH workspace registry (dsh-workspace's read API plus create), keyed by canonical path. */
function fakeRegistry() {
  const rows = []
  const creates = []
  return {
    rows, creates,
    list: () => rows,
    get: (id) => rows.find((r) => r.id === id),
    async resolveByPath(p) { return rows.find((r) => r.path === canonical(p)) },
    async create(p) {
      creates.push(p)
      const row = { id: WC.idPrefix + (rows.length + 1), title: path.basename(p), path: canonical(p), sessionIds: [] }
      rows.push(row)
      return row
    },
  }
}
/** DSH's workspaceController faked to its API, its create mirroring WorkspaceCommands.create; every call recorded. */
function fakeController(registry, documentsDirectory, { fail } = {}) {
  const calls = []
  const view = (w) => ({ workspaceId: w.id, title: w.title, path: w.path, sessionIds: [...w.sessionIds] })
  return {
    calls,
    config: { documentsDirectory },
    async create(request) {
      calls.push(structuredClone(request))
      if (fail) return fail()
      const existing = await registry.resolveByPath(request.path)
      if (existing !== undefined) return { workspace: view(existing), created: false }
      return { workspace: view(await registry.create(request.path)), created: true }
    },
  }
}

/** A throwaway tree <root>/{Documents, outside} under the canonical temp dir, removed after `t`. */
async function tempTree(t) {
  const tmp = await realpath(os.tmpdir())
  const root = await mkdtemp(path.join(tmp, WC.tempPrefix))
  t.after(async () => {
    // Guard the one recursive delete: only the directory this helper made under the canonical temp dir.
    assert.ok(path.dirname(root) === tmp && path.basename(root).startsWith(WC.tempPrefix), 'refusing to remove ' + root)
    await rm(root, { recursive: true, force: true })
  })
  const documents = path.join(root, WC.documents)
  const outside = path.join(root, WC.outside)
  fs.mkdirSync(documents)
  fs.mkdirSync(outside)
  return { root, documents, outside, folder: path.join(documents, WC.folderName) }
}

/**
 * P paired with a full token, over the real session domain on a context whose DSH services are the
 * fakes above. `controller: false` leaves workspaceController out (row 1); `fail` makes its create throw.
 */
async function world(t, sdk, { controller = true, fail } = {}) {
  const tree = await tempTree(t)
  const registry = fakeRegistry()
  const wc = fakeController(registry, tree.documents, { fail })
  resolveRuntimePackages()
  assert.ok(fs.existsSync(RX.domainEntry), RX.domainEntry + ' does not exist')
  const mod = await importInstance(sdk, path.relative(INSTANCE.dir, RX.domainEntry))
  const stubs = {
    sessions: { get: () => undefined },
    sessionController: { async create() { throw new Error('harness: sessionController.create reached') } },
    agents: { list: () => [] },
    [WC.dsh.registry]: registry,
  }
  const route = await routeWorld(t, sdk, { prepare: (ctx) => {
    for (const name of RX.dsh.services) ctx.provide(name, stubs[name])
    if (controller) ctx.provide(WC.dsh.controller, wc)
  } })
  const domain = await mod[RX.domainFactory](route.ctx, {
    storageDomain: route.helpers, readLimits: () => RX.readLimits, readSettings: () => RX.requestSettings, routing: route.routing, logger: route.logger,
  })
  route.beforeClose(() => domain.close())
  const w = await toolsWorld(t, sdk, { domain })
  const p = await w.full(FIXTURE.idP, FIXTURE.nameP)
  return { ...tree, w, registry, wc, client: await w.connect(p.token) }
}
const create = (client, args) => client.callTool({ name: TOOL.workspaceCreate, ...(args === undefined ? {} : { arguments: args }) })

/** A refusal that changed nothing: no create call, no registry row, `absent` paths still absent. */
function assertNothingCreated(x, absent = []) {
  assert.deepEqual(x.wc.calls, [], 'workspaceController.create was called by a refused call')
  assert.deepEqual(x.registry.creates, [], 'a workspace was registered by a refused call')
  for (const p of absent) assert.equal(exists(p), false, p + ' was created by a refused call')
}
/** Row 4: forbidden, with a message naming the DSH workspace folder. */
function assertOutside(result, folder) {
  const s = assertRefusal(result, REFUSAL.forbidden)
  assert.equal(typeof s.message, 'string', 'the forbidden refusal has no message')
  assert.ok(s.message.includes(folder), 'the message does not name the DSH workspace folder ' + folder + ': ' + s.message)
}
/** Row 6: the success answer for `input`, checked against the registry entity and the controller call. */
async function assertCreated(x, input, created) {
  const s = assertSuccess(await create(x.client, { path: input }))
  const target = path.resolve(input)
  assert.deepEqual(x.wc.calls.at(-1), { path: target }, 'workspaceController.create was not called with the lexically resolved absolute path')
  assert.ok(isDirectory(target), target + ' is not a directory')
  const entity = await x.registry.resolveByPath(target)
  assert.ok(entity, 'no registry entity for ' + target)
  assert.deepEqual(s, { ok: true, workspace: { workspaceId: entity.id, title: entity.title, path: entity.path, available: true }, created })
  return s
}

function partitions(sdk) {
  caseTest(sdk, ID.ep, 'tools/list (full)', 'a full caller lists workspace_create right after workspaces_list, with the closed {path: string} input (path required) and an outputSchema', async (t) => {
    const { client } = await world(t, sdk)
    const listed = (await client.listTools()).tools
    const names = listed.map((x) => x.name)
    assert.equal(names.indexOf(TOOL.workspaceCreate), names.indexOf(TOOL.workspacesList) + 1, JSON.stringify(names))
    const tool = listed.find((x) => x.name === TOOL.workspaceCreate)
    assert.deepEqual(Object.keys(tool.inputSchema.properties), ['path'])
    assert.equal(tool.inputSchema.properties.path.type, 'string')
    assert.deepEqual(tool.inputSchema.required, ['path'])
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.ok(tool.outputSchema, 'no outputSchema')
  })
  caseTest(sdk, ID.ep, 'pair-only', 'a pair-only caller lists pair only; calling workspace_create is HTTP 403 insufficient_scope (not-paired); nothing created', async (t) => {
    const x = await world(t, sdk)
    const client = await x.w.connect(x.w.pairOnly(FIXTURE.idQ))
    assert.deepEqual((await client.listTools()).tools.map((y) => y.name), [...PAIR_ONLY.tools])
    const { InsufficientScopeError } = await sdkClient(sdk)
    await assert.rejects(create(client, { path: path.join(x.folder, 'p') }), (error) => {
      assert.ok(error instanceof InsufficientScopeError, `${error.name}: ${error.message}`)
      assert.equal(error.requiredScope, SCOPE.full)
      assert.equal(error.errorDescription, SCOPE_HINT.notPaired)
      return true
    })
    assertNothingCreated(x, [x.folder])
  })
  caseTest(sdk, ID.ep, 'arguments', `a missing, mistyped, other or extra argument → ${REFUSAL.invalidArguments}; nothing created`, async (t) => {
    const x = await world(t, sdk)
    const inside = path.join(x.folder, 'args')
    const rows = [undefined, {}, { path: 5 }, { path: null }, { path: true }, { path: [inside] }, { path: { inside } },
      { path: inside, title: 'T' }, { path: inside, workspaceId: 'ws' }, { folder: inside }]
    for (const args of rows) assertRefusal(await create(x.client, args), REFUSAL.invalidArguments)
    assertNothingCreated(x, [x.folder])
  })
  caseTest(sdk, ID.ep, 'workspaces_list unchanged', 'after a create, workspaces_list lists the registry rows as before, and the created workspace exactly as workspace_create answered it', async (t) => {
    const x = await world(t, sdk)
    const s = await assertCreated(x, path.join(x.folder, 'listed'), true)
    const listed = assertSuccess(await x.client.callTool({ name: TOOL.workspacesList, arguments: {} }))
    assert.deepEqual(listed, { ok: true, workspaces: x.registry.rows.map((r) => ({ workspaceId: r.id, title: r.title, path: r.path, available: isDirectory(r.path) })) })
    assert.deepEqual(listed.workspaces.find((y) => y.workspaceId === s.workspace.workspaceId), s.workspace)
  })
}

function boundaries(sdk) {
  // Row 4 partitions: each `make(x)` answers the path; `prepare(x)` builds the files it needs first.
  const outsideRows = [
    ['the folder itself', (x) => x.folder, (x) => fs.mkdirSync(x.folder)],
    ['the folder itself with a trailing separator', (x) => x.folder + path.sep, (x) => fs.mkdirSync(x.folder)],
    ['the folder itself, not yet existing', (x) => x.folder],
    ['the folder spelled with an inner "x/.."', (x) => path.join(x.folder, 'x') + path.sep + '..'],
    ['its parent (<Documents>)', (x) => x.documents],
    ['a sibling <Documents>/other', (x) => path.join(x.documents, 'other')],
    ['a sibling whose name starts with the folder name', (x) => x.folder + '-evil'],
    ['a sibling\'s child sharing the prefix', (x) => path.join(x.folder + '-evil', 'p')],
    ['<folder>/../escape', (x) => x.folder + path.sep + '..' + path.sep + 'escape'],
    ['<folder>/a/../../escape', (x) => [x.folder, 'a', '..', '..', 'escape'].join(path.sep)],
    ['an absolute path with leading ".." segments that resolves outside', (x) => path.sep + ['..', '..', ...x.outside.split(path.sep).filter(Boolean), 'p'].join(path.sep)],
    ['a temp dir outside <Documents>', (x) => path.join(x.outside, 'p')],
    ['the filesystem root', () => path.parse(os.tmpdir()).root],
    ['through a symlink inside the folder pointing outside it', (x) => path.join(x.folder, 'link', 'p'), (x) => { fs.mkdirSync(x.folder); fs.symlinkSync(x.outside, path.join(x.folder, 'link')) }],
    ['a symlink inside the folder pointing at the folder\'s parent', (x) => path.join(x.folder, 'up', 'p'), (x) => { fs.mkdirSync(x.folder); fs.symlinkSync(x.documents, path.join(x.folder, 'up')) }],
  ]
  for (const [label, make, prepare] of outsideRows) {
    caseTest(sdk, ID.bva, `outside: ${label}`, `not strictly inside the DSH workspace folder → ${REFUSAL.forbidden} naming the folder; nothing created`, async (t) => {
      const x = await world(t, sdk)
      prepare?.(x)
      const target = make(x)
      const before = exists(target)
      assertOutside(await create(x.client, { path: target }), x.folder)
      assertNothingCreated(x)
      assert.equal(exists(target), before, target + ' was created or removed by a refused call')
      assert.equal(exists(path.join(x.outside, 'p')), false, 'a directory was made outside the folder')
    })
  }
  // Row 6 partitions (inside): the folder chain may not exist yet; '..' that stays inside is allowed.
  const insideRows = [
    ['one level inside, folder missing (the chain is created)', (x) => path.join(x.folder, 'proj')],
    ['one level inside, folder existing', (x) => path.join(x.folder, 'proj'), (x) => fs.mkdirSync(x.folder)],
    ['nested <folder>/a/b, nothing existing', (x) => path.join(x.folder, 'a', 'b')],
    ['a trailing separator', (x) => path.join(x.folder, 'trail') + path.sep],
    ['".." that stays inside (<folder>/x/../y)', (x) => [x.folder, 'x', '..', 'y'].join(path.sep)],
    ['re-entering through <folder>/../deepseek-harness/z', (x) => [x.folder, '..', WC.folderName, 'z'].join(path.sep)],
    ['a name that starts with ".." but is no parent segment', (x) => path.join(x.folder, '..proj')],
    ['through a symlink inside the folder pointing inside it', (x) => path.join(x.folder, 'alias', 'p'), (x) => { fs.mkdirSync(path.join(x.folder, 'real'), { recursive: true }); fs.symlinkSync(path.join(x.folder, 'real'), path.join(x.folder, 'alias')) }],
    ['an existing directory with contents (kept)', (x) => path.join(x.folder, 'old'), (x) => { fs.mkdirSync(path.join(x.folder, 'old'), { recursive: true }); fs.writeFileSync(path.join(x.folder, 'old', 'keep.txt'), WC.fileText) }],
  ]
  for (const [label, make, prepare] of insideRows) {
    caseTest(sdk, ID.bva, `inside: ${label}`, 'strictly inside → the directory exists, workspaceController.create gets the resolved absolute path once, created true with the registry entity\'s summary', async (t) => {
      const x = await world(t, sdk)
      prepare?.(x)
      const target = make(x)
      await assertCreated(x, target, true)
      assert.equal(x.wc.calls.length, 1)
      assert.equal(x.registry.rows.length, 1)
      const keep = path.join(x.folder, 'old', 'keep.txt')
      if (label.startsWith('an existing directory')) assert.equal(fs.readFileSync(keep, 'utf8'), WC.fileText)
    })
  }
}

function decisionTable(sdk) {
  caseTest(sdk, ID.dt, 'row 1: no workspaceController', `DSH offers no workspaceController → ${REFUSAL.featureOff}, before any path check (a relative or outside path too); nothing created`, async (t) => {
    const x = await world(t, sdk, { controller: false })
    for (const p of [path.join(x.folder, 'proj'), 'proj', path.join(x.outside, 'p')]) assertRefusal(await create(x.client, { path: p }), REFUSAL.featureOff)
    assertNothingCreated(x, [x.folder, path.join(x.outside, 'p')])
  })
  for (const p of ['proj', WC.folderName + '/proj', './proj', '../proj', '']) {
    caseTest(sdk, ID.dt, `row 2: relative path ${JSON.stringify(p)}`, `a path that is not absolute → ${REFUSAL.forbidden} with a message; nothing created`, async (t) => {
      const x = await world(t, sdk)
      const s = assertRefusal(await create(x.client, { path: p }), REFUSAL.forbidden)
      assert.equal(typeof s.message, 'string', 'the refusal has no message')
      assert.ok(s.message.length > 0)
      assertNothingCreated(x, [x.folder])
    })
  }
  // Row 3 needs a host whose OS Documents lookup fails; the fake controller can only leave
  // documentsDirectory unset, and then the OS folder (the developer's real one) would be consulted.
  test.todo(`[SDK ${sdk}] ${ID.dt} row 3: no Documents folder resolvable → ${REFUSAL.featureOff} (needs a host whose OS Documents lookup fails; not reachable without touching the real Documents)`)
  caseTest(sdk, ID.dt, 'row 5: a file inside the folder', `the path is an existing file → ${REFUSAL.conflict}; the file is untouched, nothing registered`, async (t) => {
    const x = await world(t, sdk)
    const file = path.join(x.folder, 'file.txt')
    fs.mkdirSync(x.folder)
    fs.writeFileSync(file, WC.fileText)
    assertRefusal(await create(x.client, { path: file }), REFUSAL.conflict)
    assert.equal(fs.readFileSync(file, 'utf8'), WC.fileText)
    assertNothingCreated(x)
  })
  caseTest(sdk, ID.dt, 'row 4 before row 5: a file outside the folder', `an existing file outside → ${REFUSAL.forbidden} (row 4 answers first)`, async (t) => {
    const x = await world(t, sdk)
    const file = path.join(x.outside, 'file.txt')
    fs.writeFileSync(file, WC.fileText)
    assertOutside(await create(x.client, { path: file }), x.folder)
    assertNothingCreated(x)
  })
  caseTest(sdk, ID.dt, 'row 2 before row 4: a relative path naming no folder', `a relative path is ${REFUSAL.forbidden} even when it would resolve inside from some cwd`, async (t) => {
    const x = await world(t, sdk)
    assertRefusal(await create(x.client, { path: path.relative(process.cwd(), path.join(x.folder, 'rel')) }), REFUSAL.forbidden)
    assertNothingCreated(x, [x.folder])
  })
  for (const [label, fail] of [['throws an Error', () => { throw new Error(WC.secret) }], ['rejects with a non-Error', () => Promise.reject(WC.secret)]]) {
    caseTest(sdk, ID.dt, `row 7: create ${label}`, `workspaceController.create fails → ${REFUSAL.operationFailed}; its text is not echoed; nothing registered`, async (t) => {
      const x = await world(t, sdk, { fail })
      const target = path.join(x.folder, 'boom')
      assertRefusal(await create(x.client, { path: target }), REFUSAL.operationFailed, [WC.secret])
      assert.deepEqual(x.wc.calls, [{ path: target }])
      assert.deepEqual(x.registry.creates, [])
    })
  }
}

function transitions(sdk) {
  caseTest(sdk, ID.st, 'new → registered → again', 'the first call registers (created true); the same folder again → created false, the same workspaceId and summary; one registry row', async (t) => {
    const x = await world(t, sdk)
    const target = path.join(x.folder, 'twice')
    const first = await assertCreated(x, target, true)
    const second = await assertCreated(x, target, false)
    assert.deepEqual(second.workspace, first.workspace)
    // The same folder spelled differently (trailing separator, inner '..') is the same workspace.
    const third = await assertCreated(x, [x.folder, 'twice', '..', 'twice'].join(path.sep) + path.sep, false)
    assert.equal(third.workspace.workspaceId, first.workspace.workspaceId)
    assert.equal(x.registry.rows.length, 1)
    assert.equal(x.wc.calls.length, 3)
  })
  caseTest(sdk, ID.st, 'an existing workspace folder', 'a folder already registered by DSH (outside this tool) → created false with its existing id', async (t) => {
    const x = await world(t, sdk)
    const target = path.join(x.folder, 'pre')
    fs.mkdirSync(target, { recursive: true })
    const pre = await x.registry.create(target)
    x.registry.creates.length = 0
    const s = await assertCreated(x, target, false)
    assert.equal(s.workspace.workspaceId, pre.id)
    assert.deepEqual(x.registry.creates, [])
  })
}

/** Every DSH-WORKSPACE-CREATE row of the mcp-tools suite for `sdk`. */
export function registerWorkspaceCreateCases(sdk) {
  partitions(sdk)
  boundaries(sdk)
  decisionTable(sdk)
  transitions(sdk)
}
