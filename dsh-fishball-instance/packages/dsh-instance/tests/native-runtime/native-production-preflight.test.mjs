import assert from 'node:assert/strict'
import { mkdir, readFile, readlink, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { describe, it } from 'node:test'
import { cleanups, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { preflight } from '../../src/native-preflight.js'
import { pathsFor } from '../../src/native-runtime/files.js'

const FIXTURE = Object.freeze({
  home: 'main-home', install: 'program', outside: 'outside', alias: 'alias', internalAlias: 'internal-alias', missing: 'missing', other: '-other',
  git: '.git', gitDirPrefix: 'gitdir: ', modules: 'node_modules', manifest: 'package.json', linkedManifest: 'manifest.json',
  package: 'fixture-package', core: '@deepseek-ai/schemastery', coreSlot: '@deepseek-ai/dsh-core', linked: 'linked-plugin',
  version: '1.0.0', privateVersion: '2.0.0', invalidJson: '{',
  legacy: ['fishball', 'assistant'], marker: 'sentinel.txt', sentinel: 'existing synthetic data',
  manifestBytes: 1024 * 1024, entries: 200_000, fileBatch: 512, filePrefix: 'entry-', manifestPadding: ' ',
})
const CODE = Object.freeze({
  path: 'PREFLIGHT_PATH', containment: 'PREFLIGHT_CONTAINMENT', install: 'PREFLIGHT_INSTALL',
  git: 'PREFLIGHT_GIT_ANCESTOR', node: 'PREFLIGHT_NODE_ANCESTOR', visible: 'NESTED_WORKSPACE_VISIBLE',
  resolution: 'PREFLIGHT_RESOLUTION', link: 'PREFLIGHT_LINK', manifest: 'PREFLIGHT_MANIFEST', limit: 'PREFLIGHT_LIMIT',
})
const SCOPE = Object.freeze({ installation: 'installation', profile: 'profile' })
/** The folders pnpm manages as a whole in the child profile's node_modules. */
const MANAGED = Object.freeze(['@fbtest', '.bin', '.pnpm'])
const OWNED_PATHS = Object.freeze(['workspace', 'profileDir'])

async function layoutFor(t) {
  const scratch = tempRoot(cleanups(t))
  const mainHome = join(scratch, FIXTURE.home)
  const { root: runtimeRoot, workspace, profile: profileDir } = pathsFor(mainHome)
  const installRoot = join(scratch, FIXTURE.install)
  await Promise.all([workspace, profileDir, installRoot].map(directory => mkdir(directory, { recursive: true })))
  return { scratch, mainHome, runtimeRoot, workspace, profileDir, installRoot }
}

const accept = async options => assert.deepEqual((await preflight(options)).warnings, [])
const refuse = (options, code) => assert.rejects(() => preflight(options), { code })
const slot = (owner, name) => join(owner, FIXTURE.modules, name)
const packageManifest = (name, version = FIXTURE.version) => JSON.stringify({ name, version })
const packageEntry = (scope, name, packageDir) => ({ scope, name, packageDir })
const linkedRoot = (name, realPath) => ({ name, realPath })

async function write(f, content) {
  await mkdir(dirname(f), { recursive: true })
  await writeFile(f, content)
  return f
}
const writeManifest = (directory, content) => write(join(directory, FIXTURE.manifest), content)
const sentinel = directory => write(join(directory, FIXTURE.marker), FIXTURE.sentinel)
const assertPreserved = async (...files) => {
  for (const file of files) assert.equal(await readFile(file, 'utf8'), FIXTURE.sentinel, file)
}

async function directoryLink(target, link) {
  await mkdir(dirname(link), { recursive: true })
  await symlink(target, link, 'dir')
}

/** `count` empty files in `directory`, which is created. */
async function fillEntries(directory, count) {
  await mkdir(directory, { recursive: true })
  for (let start = 0; start < count; start += FIXTURE.fileBatch) {
    const size = Math.min(count - start, FIXTURE.fileBatch)
    await Promise.all(Array.from({ length: size }, (_, offset) => writeFile(join(directory, FIXTURE.filePrefix + (start + offset)), '')))
  }
}

async function assertVisibility(layout, mainWorkspaces, paths) {
  const { warnings } = await preflight({ ...layout, mainWorkspaces })
  assert.deepEqual(warnings.map(({ code, path }) => ({ code, path })), paths.map(path => ({ code: CODE.visible, path })))
  for (const { message } of warnings) assert.ok(message.length > 0)
}

describe('native preflight paths and ancestry', () => {
  it('accepts a clean attached tree and preserves existing data on acceptance and refusal', async t => {
    const layout = await layoutFor(t)
    const legacy = join(layout.mainHome, ...FIXTURE.legacy)
    const files = await Promise.all([legacy, layout.workspace, layout.profileDir].map(sentinel))
    await accept(layout)
    await assertPreserved(...files)
    const gitMarker = await sentinel(join(layout.mainHome, FIXTURE.git))
    await refuse(layout, CODE.git)
    await assertPreserved(...files, gitMarker)
  })

  it('refuses a Git worktree marker file without altering it', async t => {
    const layout = await layoutFor(t)
    const gitDir = join(layout.scratch, FIXTURE.outside)
    await mkdir(gitDir)
    const content = FIXTURE.gitDirPrefix + gitDir + '\n'
    const marker = await write(join(layout.mainHome, FIXTURE.git), content)
    await refuse(layout, CODE.git)
    assert.equal(await readFile(marker, 'utf8'), content)
  })

  it('requires an absolute and initialized main home', async t => {
    const layout = await layoutFor(t)
    for (const mainHome of [FIXTURE.home, join(layout.scratch, FIXTURE.missing)]) {
      await refuse({ ...layout, mainHome }, CODE.path)
    }
  })

  it('refuses runtime paths reached through a main home alias', async t => {
    const layout = await layoutFor(t)
    const mainHome = join(layout.scratch, FIXTURE.alias)
    await directoryLink(layout.mainHome, mainHome)
    const { root: runtimeRoot, workspace, profile: profileDir } = pathsFor(mainHome)
    await refuse({ ...layout, mainHome, runtimeRoot, workspace, profileDir }, CODE.containment)
  })

  for (const [marker, code] of [[FIXTURE.git, CODE.git], [FIXTURE.modules, CODE.node]]) {
    it('refuses an ambient ' + marker + ' directory without altering it', async t => {
      const layout = await layoutFor(t)
      const file = await sentinel(join(layout.mainHome, marker))
      await refuse(layout, code)
      await assertPreserved(file)
    })
  }

  it('warns for ancestors, the runtime itself, private descendants and their canonical aliases', async t => {
    const layout = await layoutFor(t)
    const alias = join(layout.scratch, FIXTURE.alias)
    await directoryLink(layout.mainHome, alias)
    const exposed = [layout.scratch, layout.runtimeRoot, layout.workspace]
    await assertVisibility(layout, [...exposed, alias], [...exposed, layout.mainHome])
  })

  it('does not mistake unrelated or sibling-prefix workspaces for exposure', async t => {
    const layout = await layoutFor(t)
    const sibling = layout.runtimeRoot + FIXTURE.other
    await mkdir(sibling)
    await assertVisibility(layout, [sibling, layout.installRoot], [])
  })

  for (const field of OWNED_PATHS) {
    it('requires a canonical in-runtime ' + field + ', not a sibling-prefix path or link', async t => {
      const layout = await layoutFor(t)
      const outside = layout.runtimeRoot + FIXTURE.other
      const file = await sentinel(outside)
      await refuse({ ...layout, [field]: outside }, CODE.containment)
      const link = join(layout.runtimeRoot, FIXTURE.alias)
      await directoryLink(outside, link)
      await refuse({ ...layout, [field]: link }, CODE.containment)
      const internalLink = join(layout.runtimeRoot, FIXTURE.internalAlias)
      await directoryLink(layout[field], internalLink)
      await refuse({ ...layout, [field]: internalLink }, CODE.containment)
      await assertPreserved(file)
    })
  }

  it('refuses installation/home overlap in both directions but accepts a sibling prefix', async t => {
    const layout = await layoutFor(t)
    const nested = join(layout.mainHome, FIXTURE.install)
    const sibling = layout.mainHome + FIXTURE.other
    await Promise.all([nested, sibling].map(directory => mkdir(directory)))
    for (const installRoot of [nested, layout.scratch]) await refuse({ ...layout, installRoot }, CODE.install)
    await accept({ ...layout, installRoot: sibling })
  })
})

describe('native preflight dependency resolution and links', () => {
  it('enforces installation and profile inventory scopes against canonical package locations', async t => {
    const layout = await layoutFor(t)
    const name = FIXTURE.package
    const installed = slot(layout.installRoot, name)
    const attached = slot(layout.profileDir, name)
    const fallback = join(layout.mainHome, FIXTURE.outside, name)
    const external = join(layout.scratch, FIXTURE.outside, name)
    for (const [directory, version] of [[installed, FIXTURE.version], [attached, FIXTURE.privateVersion], [fallback, FIXTURE.version], [external, FIXTURE.version]]) {
      await writeManifest(directory, packageManifest(name, version))
    }
    const installedAlias = join(layout.installRoot, FIXTURE.alias)
    await directoryLink(attached, installedAlias)
    // The profile may use its own version, the installation's, or that of a plugin in an outside folder.
    for (const [scope, directory, code] of [
      [SCOPE.installation, installed], [SCOPE.profile, attached], [SCOPE.profile, installed],
      [SCOPE.installation, attached, CODE.resolution], [SCOPE.installation, external, CODE.resolution],
      [SCOPE.installation, installedAlias, CODE.resolution],
      [SCOPE.profile, fallback], [SCOPE.profile, external],
    ]) {
      const options = { ...layout, resolution: { entries: [packageEntry(scope, name, directory)] } }
      if (code) await refuse(options, code)
      else await accept(options)
    }
  })

  it('accepts private core copies without a package-identity comparison', async t => {
    const layout = await layoutFor(t)
    const core = FIXTURE.core
    const declared = slot(layout.profileDir, core)
    await writeManifest(slot(layout.installRoot, core), packageManifest(core))
    for (const owner of [layout.profileDir, layout.workspace, layout.runtimeRoot]) {
      await writeManifest(slot(owner, core), packageManifest(core, FIXTURE.privateVersion))
    }
    await writeManifest(slot(layout.workspace, FIXTURE.coreSlot), packageManifest(FIXTURE.package))
    await accept(layout)
    await accept({ ...layout, resolution: { entries: [packageEntry(SCOPE.profile, core, declared)] } })
  })

  it('accepts a package link into the installation and to an external folder', async t => {
    const layout = await layoutFor(t)
    const installed = slot(layout.installRoot, FIXTURE.package)
    await writeManifest(installed, packageManifest(FIXTURE.package))
    await directoryLink(installed, slot(layout.profileDir, FIXTURE.coreSlot))
    await accept(layout)
    const external = join(layout.scratch, FIXTURE.outside, FIXTURE.core)
    await writeManifest(external, packageManifest(FIXTURE.core))
    await directoryLink(external, slot(layout.profileDir, FIXTURE.core))
    await accept(layout)
  })

  for (const [part, parent] of [['outside', 'scratch'], ['in the runtime', 'runtimeRoot'], ['in the workspace', 'workspace']]) it('accepts a linked plugin ' + part + ' without inspecting its contents', async t => {
    const layout = await layoutFor(t)
    const name = FIXTURE.linked
    const folder = join(layout[parent], FIXTURE.outside, name)
    const dependency = slot(folder, FIXTURE.package)
    await writeManifest(folder, packageManifest(name))
    await writeManifest(dependency, packageManifest(FIXTURE.package))
    // Each of these is refused in a private package.
    await writeManifest(slot(dependency, FIXTURE.core), FIXTURE.invalidJson)
    await writeManifest(slot(dependency, FIXTURE.coreSlot), FIXTURE.manifestPadding.repeat(FIXTURE.manifestBytes + 1))
    await symlink(join(dependency, FIXTURE.manifest), slot(dependency, FIXTURE.manifest))
    await fillEntries(join(folder, FIXTURE.modules, FIXTURE.other), FIXTURE.entries + 1)
    const profileSlot = slot(layout.profileDir, name)
    await directoryLink(folder, profileSlot)
    const resolution = {
      entries: [packageEntry(SCOPE.profile, name, folder), packageEntry(SCOPE.profile, FIXTURE.package, dependency)],
      linkedRoots: [linkedRoot(name, folder)],
    }
    await accept({ ...layout, resolution })
    assert.equal(await readlink(profileSlot), folder)
  })

  it('accepts a dangling package link but leaves it untouched', async t => {
    const layout = await layoutFor(t)
    const profileSlot = slot(layout.profileDir, FIXTURE.linked)
    const target = relative(dirname(profileSlot), join(layout.scratch, FIXTURE.missing))
    await directoryLink(target, profileSlot)
    await accept(layout)
    assert.equal(await readlink(profileSlot), target)
  })

  for (const entry of MANAGED) {
    for (const [part, folder, code, dangling] of [
      ['into the runtime', layout => join(layout.runtimeRoot, FIXTURE.package)],
      ['into the installation', layout => join(layout.installRoot, FIXTURE.package)],
      ['outside', layout => join(layout.scratch, FIXTURE.outside), CODE.link],
      ['outside, dangling', layout => join(layout.scratch, FIXTURE.missing), CODE.link, true],
    ]) {
      it((code ? 'refuses' : 'accepts') + ' a link in place of the profile\'s node_modules/' + entry + ' that leads ' + part, async t => {
        const layout = await layoutFor(t)
        const target = folder(layout)
        if (!dangling) await mkdir(target)
        const managed = slot(layout.profileDir, entry)
        await directoryLink(target, managed)
        if (code) await refuse(layout, code)
        else await accept(layout)
        assert.equal(await readlink(managed), target)
      })
    }

    it('accepts a workspace plugin whose own node_modules/' + entry + ' leads outside, dangling or not', async t => {
      const layout = await layoutFor(t)
      const name = FIXTURE.linked
      const plugin = join(layout.workspace, name)
      const outside = join(layout.scratch, FIXTURE.outside)
      await writeManifest(plugin, packageManifest(name))
      await directoryLink(plugin, slot(layout.profileDir, name))
      await directoryLink(outside, slot(plugin, entry))
      const options = { ...layout, resolution: { entries: [packageEntry(SCOPE.profile, name, plugin)], linkedRoots: [linkedRoot(name, plugin)] } }
      await accept(options)
      await mkdir(outside)
      await accept(options)
    })
  }

  for (const owner of ['profileDir', 'workspace']) it('inspects the nested manifests of a real private package under ' + owner, async t => {
    const layout = await layoutFor(t)
    const nested = slot(slot(layout[owner], FIXTURE.package), FIXTURE.core)
    await writeManifest(nested, packageManifest(FIXTURE.core))
    await accept(layout)
    await writeManifest(nested, FIXTURE.invalidJson)
    await refuse(layout, CODE.manifest)
  })

  it('accepts an external linked root with or without its inventory entry', async t => {
    const layout = await layoutFor(t)
    const name = FIXTURE.linked
    const plugin = join(layout.scratch, name)
    await writeManifest(plugin, packageManifest(name))
    const linkedRoots = [linkedRoot(name, plugin)]
    await accept({ ...layout, resolution: { linkedRoots } })
    await accept({ ...layout, resolution: { entries: [packageEntry(SCOPE.profile, name, plugin)], linkedRoots } })
  })
})

describe('native preflight manifest and tree limits', () => {
  it('refuses a symlinked manifest even when its target is valid JSON inside the runtime', async t => {
    const layout = await layoutFor(t)
    const directory = slot(layout.profileDir, FIXTURE.package)
    const target = await write(join(layout.runtimeRoot, FIXTURE.linkedManifest), packageManifest(FIXTURE.package))
    await mkdir(directory, { recursive: true })
    await symlink(target, join(directory, FIXTURE.manifest))
    await refuse(layout, CODE.manifest)
  })

  for (const [owner, name] of [['profileDir', FIXTURE.core], ['workspace', FIXTURE.package]]) {
    it('accepts exactly 1 MiB of manifest bytes and refuses one more under ' + owner, async t => {
      const layout = await layoutFor(t)
      const directory = slot(layout[owner], name)
      const text = packageManifest(name)
      // Trailing spaces keep the manifest valid JSON at both sizes.
      const atLimit = text.padEnd(FIXTURE.manifestBytes, FIXTURE.manifestPadding)
      assert.equal(Buffer.byteLength(atLimit), FIXTURE.manifestBytes)
      await writeManifest(directory, atLimit)
      await accept(layout)
      await writeManifest(directory, atLimit + FIXTURE.manifestPadding)
      await refuse(layout, CODE.limit)
    })
  }

  it('accepts 200,000 dependency entries across scan roots and refuses one more', async t => {
    const layout = await layoutFor(t)
    const roots = [layout.workspace, layout.profileDir].map(owner => join(owner, FIXTURE.modules))
    // Split the entries so the overflow checks the aggregate cap, not a single-directory cap.
    const perRoot = FIXTURE.entries / roots.length
    for (const root of roots) await fillEntries(root, perRoot)
    await accept(layout)
    await writeFile(join(roots[0], FIXTURE.filePrefix + perRoot), '')
    await refuse(layout, CODE.limit)
  })
})
