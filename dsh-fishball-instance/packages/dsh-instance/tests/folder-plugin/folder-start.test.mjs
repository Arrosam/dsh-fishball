/**
 * What a start does with links in the child profile (composedProfile, no pnpm and no child): which it
 * keeps or removes, and which enabled bundles still block it.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { rowOf, writeFolderPlugin } from '@dsh-instance/test-helpers/folder-plugin'
import { TOGGLE } from '../host/constants.mjs'
import { pluginWorld, scratch } from '../host/worlds.mjs'
import { CHILD, CODE, FAKE_REPO, MANIFEST } from '../placement/constants.mjs'
import { writeFile } from '../placement/subject.mjs'
import { FOLDER, absent, folderWorld, guard, linkAt, moveAway, plantLink } from './world.mjs'

const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies']
const SCOPE = path.posix.dirname(FOLDER.scoped)
/** The folders pnpm manages as a whole in the profile's node_modules. */
const MANAGED = [SCOPE, FOLDER.binFolder, '.pnpm']
const editManifest = (folder, change) => {
  const file = path.join(folder, MANIFEST)
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  change(manifest)
  writeFile(file, manifest)
}
/** How an enabled plugin that is there cannot load: [part, damage(folder)]. */
const DAMAGE = [
  ['invalid package.json', (folder) => fs.writeFileSync(path.join(folder, MANIFEST), '{')],
  ['no package.json', (folder) => fs.rmSync(path.join(folder, MANIFEST))],
  ['not a bundle', (folder) => editManifest(folder, (manifest) => { delete manifest.dsh })],
  ['no patch file', (folder) => fs.rmSync(path.join(folder, FOLDER.patch))],
  ['wrong DSH version', (folder) => editManifest(folder, (manifest) => { manifest.engines = { dsh: FAKE_REPO.impossibleEngine } })],
]
const blocked = (name) => (error) => {
  assert.deepEqual([error.code, error.plugin], [CODE.incompatible, name], error.message)
  return true
}

/** A folder an owner linked by hand, holding a link of its own that a clean-up through the first would reach. */
function handMade(root) {
  const outside = path.join(root, FOLDER.owner)
  writeFile(path.join(outside, FOLDER.source), '')
  plantLink(writeFolderPlugin(path.join(root, FOLDER.sources), FOLDER.scoped), path.join(outside, path.posix.basename(FOLDER.scoped)))
  return outside
}
/** Put a link to `target` in place of `<modules>/<entry>`. */
function replaceManaged(modules, entry, target) {
  const link = path.join(modules, entry)
  assert.ok(MANAGED.includes(entry) && path.basename(modules) === CHILD.copyDirs[1])
  fs.rmSync(link, { recursive: true, force: true })
  plantLink(target, link)
  return { link, to: linkAt(link) }
}

eachSdk((sdk) => {
  for (const field of FIELDS) for (const moved of [false, true]) {
    caseTest(sdk, 'FP-DT-03', field + (moved ? ', dangling' : ', folder present'), 'DT a link declared in ' + field + ' stays at every start, and so does an undeclared real folder', async (t) => {
      const w = await folderWorld(t, sdk)
      const folder = w.folder(FOLDER.scoped)
      const unchanged = guard(folder)
      const link = w.plant(folder, FOLDER.scoped, { field })
      const hoisted = writeFolderPlugin(w.slot(FOLDER.copy), FOLDER.copy)
      const back = moved ? moveAway(folder) : () => {}
      for (const step of ['start', 'restart']) {
        await w.start()
        assert.equal(linkAt(w.slot(FOLDER.scoped)), link, step)
        assert.ok(fs.existsSync(path.join(hoisted, MANIFEST)), step + ': the real folder stays')
      }
      back()
      unchanged('restart')
    })
  }

  for (const [part, damage] of DAMAGE) {
    caseTest(sdk, 'FP-DT-04', 'folder, ' + part, 'EP an enabled folder plugin whose folder exists but cannot load blocks the start, named', async (t) => {
      const w = await folderWorld(t, sdk)
      const folder = w.folder(FOLDER.name)
      w.plant(folder, FOLDER.name, { field: 'dependencies', enabled: true })
      damage(folder)
      await assert.rejects(w.start(), blocked(FOLDER.name))
    })
  }
  for (const [part, damage] of DAMAGE) {
    caseTest(sdk, 'FP-DT-04', 'private copy, ' + part, 'EP an enabled private copy that cannot load blocks the start, named', async (t) => {
      const w = await folderWorld(t, sdk)
      damage(writeFolderPlugin(w.slot(FOLDER.copy), FOLDER.copy))
      w.enable(FOLDER.copy)
      await assert.rejects(w.start(), blocked(FOLDER.copy))
    })
  }
  caseTest(sdk, 'FP-DT-04', 'missing without a link', 'an enabled bundle with nothing in node_modules blocks the start, named', async (t) => {
    const w = await folderWorld(t, sdk)
    w.enable(FOLDER.copy)
    await assert.rejects(w.start(), blocked(FOLDER.copy))
  })
  caseTest(sdk, 'FP-DT-04', 'dangling beside damaged', 'a dangling folder plugin does not hide a damaged one: the start is blocked, naming the damaged one only', async (t) => {
    const w = await folderWorld(t, sdk)
    const folder = w.folder(FOLDER.name)
    w.plant(folder, FOLDER.name, { field: 'dependencies', enabled: true })
    moveAway(folder)
    w.enable(FOLDER.copy)
    await assert.rejects(w.start(), (error) => blocked(FOLDER.copy)(error) && !error.message.includes(FOLDER.name))
  })

  for (const entry of MANAGED) for (const dangling of [false, true]) {
    caseTest(sdk, 'FP-DT-05', entry + (dangling ? ', dangling' : ', existing target'), 'DT a hand-made link out of the runtime in place of node_modules/' + entry + ' does not block the start; the link and what it leads to stay', async (t) => {
      const w = await folderWorld(t, sdk)
      const outside = handMade(w.root)
      const unchanged = guard(outside)
      const { link, to } = replaceManaged(w.modules, entry, outside)
      const back = dangling ? moveAway(outside) : () => {}
      for (const step of ['start', 'restart']) {
        await w.start()
        assert.equal(linkAt(link), to, step)
        assert.equal(absent(outside), dangling, step + ': nothing is created where the link leads')
      }
      back()
      unchanged('restart')
    })
  }
  caseTest(sdk, 'FP-DT-05', SCOPE + ', enabled plugin behind it', 'an enabled scoped plugin behind a hand-made @scope link out of the runtime loads at every start; the link and the folder stay', async (t) => {
    const w = await folderWorld(t, sdk)
    const outside = path.join(w.root, FOLDER.owner)
    writeFolderPlugin(path.join(outside, path.posix.basename(FOLDER.scoped)), FOLDER.scoped)
    const unchanged = guard(outside)
    const { link, to } = replaceManaged(w.modules, SCOPE, outside)
    w.enable(FOLDER.scoped)
    for (const step of ['start', 'restart']) {
      assert.ok((await w.start()).includes(rowOf(FOLDER.scoped)), step)
      assert.equal(linkAt(link), to, step)
      unchanged(step)
    }
  })

  for (const [part, run] of [
    ['install', (plugins, root) => plugins.install({ spec: writeFolderPlugin(path.join(root, FOLDER.packed), FOLDER.name), requestId: FOLDER.name })],
    ['uninstall', (plugins) => plugins.uninstall(TOGGLE.name)],
  ]) for (const entry of MANAGED) {
    caseTest(sdk, 'FP-DT-06', part + ', ' + entry, 'the clean-up of an ' + part + ' neither follows nor deletes a hand-made link in place of node_modules/' + entry, async (t) => {
      // The recording pnpm stand-in writes nothing, so any change is the instance's own.
      const w = await pluginWorld(t, sdk)
      const root = scratch(t)
      const outside = handMade(root)
      const unchanged = guard(outside)
      const { link, to } = replaceManaged(w.modules, entry, outside)
      await run(w.plugins, root)
      assert.equal(linkAt(link), to)
      unchanged(part)
    })
  }

  for (const [part, parent] of [['outside'], ['inside the workspace', (w) => path.join(w.mainHome, ...FOLDER.workspace)]]) caseTest(sdk, 'FP-EP-02', part, 'an invalid package.json deep in the folder\'s node_modules does not matter: the plugin loads', async (t) => {
    const w = await folderWorld(t, sdk)
    const folder = w.folder(FOLDER.name, { parent: parent?.(w) })
    writeFile(path.join(folder, CHILD.copyDirs[1], FOLDER.dependency.name, CHILD.copyDirs[1], FOLDER.other, MANIFEST), '{')
    w.plant(folder, FOLDER.name, { field: 'dependencies', enabled: true })
    assert.ok((await w.start()).includes(rowOf(FOLDER.name)))
  })
  caseTest(sdk, 'FP-EP-02', 'private copies', 'an invalid package.json of a copy that is not enabled, or deep in an enabled one, does not matter: the enabled one loads', async (t) => {
    const w = await folderWorld(t, sdk)
    const copy = writeFolderPlugin(w.slot(FOLDER.copy), FOLDER.copy)
    writeFile(path.join(copy, CHILD.copyDirs[1], FOLDER.dependency.name, CHILD.copyDirs[1], FOLDER.other, MANIFEST), '{')
    writeFile(path.join(w.slot(FOLDER.other), MANIFEST), '{')
    w.enable(FOLDER.copy)
    assert.ok((await w.start()).includes(rowOf(FOLDER.copy)))
  })
})
