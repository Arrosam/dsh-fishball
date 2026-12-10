/**
 * DSH-WORKSPACE-CREATE system rows on a real DSH (worker.mjs, the SDK under test). Requirements (K1
 * amendment, owner spec 2026-12-10; not src/domain/dsh-workspace.js): workspace_create registers,
 * through DSH's own workspaceController.create({path}), a directory STRICTLY inside the DSH workspace
 * folder join(<Documents>, 'deepseek-harness') (<Documents> = workspaceController.config
 * .documentsDirectory), making it (recursively) when missing; it answers {ok, workspace: the registry
 * entity's {workspaceId, title, path, available}, created}; the same folder again is created false
 * with the same id; anything not strictly inside is forbidden with a message naming the folder and
 * creates nothing; an existing file is conflict. workspaces_list then lists the workspace as created.
 *
 * Oracles: DSH's own workspace registry (read by workspace-create-extension.mjs) and the real
 * filesystem under the throwaway DSH home. Techniques: Use Case (create, list, create again), State
 * Transition (new → registered), Equivalence Partitioning (inside / outside / boundary / file).
 * Each row gets its own <Documents>, so rows share the one booted DSH without sharing a folder.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { BUDGET, ENV, K1 } from 'dsh-connector-test-helpers/connector-world/constants'
import { fresh, okCall, paired, refusedCall } from 'dsh-connector-test-helpers/connector-world/steps'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { WSCREATE as WC } from './workspace-create-constants.mjs'

const { TOOL, REFUSAL } = K1
const row = (sdk, part, title, fn) => test(caseName(sdk, WC.id, part, title), { timeout: BUDGET.testMs }, fn)
const world = (sdk) => scenario(sdk, WC.scenario, { env: { [ENV.extension]: WC.extension } })
const isDirectory = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const exists = (p) => { try { fs.lstatSync(p); return true } catch { return false } }

/** A paired client over the one DSH, with this row's own <Documents> set on DSH's workspaceController. */
async function setup(t, sdk) {
  const w = await world(sdk)
  const { client } = await paired(t, w)
  const base = fresh(WC.documentsDir)
  const documents = path.join(fs.realpathSync(w.home), base)
  const outside = path.join(fs.realpathSync(w.home), fresh(WC.outsideDir))
  fs.mkdirSync(documents, { recursive: true })
  fs.mkdirSync(outside, { recursive: true })
  const set = await w.call('wsCreateDocuments', { dir: documents })
  assert.deepEqual(set, { present: true, documentsDirectory: documents }, 'DSH offers no workspaceController or its documentsDirectory cannot be set')
  return { w, client, documents, outside, folder: path.join(documents, WC.folderName) }
}
const create = (client, p) => okCall(client, TOOL.workspaceCreate, { path: p })

export function registerWorkspaceCreateWireCases(sdk) {
  row(sdk, 'create → again → workspaces_list (UC/ST)', 'a nested path inside a not-yet-existing folder is made and registered in DSH\'s registry (created true, the entity\'s summary); again → created false, same id; workspaces_list lists it exactly so', async (t) => {
    const x = await setup(t, sdk)
    const target = path.join(x.folder, 'a', 'b')
    assert.equal(exists(x.folder), false)
    const first = await create(x.client, target)
    assert.ok(isDirectory(target), 'the directory was not made')
    const registry = await x.w.call('wsCreateRegistry')
    const entity = registry.find((r) => r.id === first.workspace.workspaceId)
    assert.ok(entity, 'the workspace is not in DSH\'s registry')
    assert.equal(fs.realpathSync(entity.path), fs.realpathSync(target))
    assert.deepEqual(first, { ok: true, workspace: { workspaceId: entity.id, title: entity.title, path: entity.path, available: true }, created: true })
    const again = await create(x.client, target + path.sep)
    assert.deepEqual(again, { ...first, created: false })
    assert.equal((await x.w.call('wsCreateRegistry')).length, registry.length, 'a second registry row was made')
    const listed = (await okCall(x.client, TOOL.workspacesList, {})).workspaces
    assert.deepEqual(listed.find((y) => y.workspaceId === first.workspace.workspaceId), first.workspace)
  })
  row(sdk, 'outside (EP/BVA)', 'the folder itself, its parent, a prefix-sharing sibling, <folder>/../escape and a path through a symlink to outside → forbidden naming the folder; nothing made or registered', async (t) => {
    const x = await setup(t, sdk)
    fs.mkdirSync(x.folder)
    fs.symlinkSync(x.outside, path.join(x.folder, 'link'))
    const before = await x.w.call('wsCreateRegistry')
    const rows = [x.folder, x.documents, x.folder + '-evil', x.folder + path.sep + '..' + path.sep + 'escape', path.join(x.folder, 'link', 'p')]
    for (const p of rows) {
      const s = await refusedCall(x.client, TOOL.workspaceCreate, { path: p }, REFUSAL.forbidden)
      assert.ok(typeof s.message === 'string' && s.message.includes(x.folder), p + ': the message does not name ' + x.folder + ': ' + s.message)
    }
    for (const p of [x.folder + '-evil', path.join(x.documents, 'escape'), path.join(x.outside, 'p')]) assert.equal(exists(p), false, p + ' was made')
    assert.deepEqual(await x.w.call('wsCreateRegistry'), before)
  })
  row(sdk, 'conflict (DT row 5)', 'an existing file inside the folder → conflict; the file is untouched and nothing registered', async (t) => {
    const x = await setup(t, sdk)
    const file = path.join(x.folder, 'file.txt')
    fs.mkdirSync(x.folder)
    fs.writeFileSync(file, WC.fileText)
    const before = await x.w.call('wsCreateRegistry')
    await refusedCall(x.client, TOOL.workspaceCreate, { path: file }, REFUSAL.conflict)
    assert.equal(fs.readFileSync(file, 'utf8'), WC.fileText)
    assert.deepEqual(await x.w.call('wsCreateRegistry'), before)
  })
}
