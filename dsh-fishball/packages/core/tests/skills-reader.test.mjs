import assert from 'node:assert/strict'
import { cp, link, mkdir, symlink, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'

const SOURCE = path.join(import.meta.dirname, '../src')
const { createSkillStore } = await importBound(path.join(SOURCE, 'manager/skills-store.js'))
const { FileSystemSkillProvider } = await importDsh('dsh-skill-filesystem')
const FIXTURE = Object.freeze({
  prefix: 'skill-readers-', package: 'fishball-core', skills: 'src/skills', module: 'standard-reader.js',
  name: 'fishball-task-dispatch', provider: 'fishball-standard', file: 'SKILL.md',
  standard: 'Instructions from the package.', private: 'Instructions from the private library.',
  home: 'child', linked: 'linked-skills', escape: 'escape', alias: 'alias',
})
const NOT_FOUND = Object.freeze({ code: 'FS_NOT_FOUND' })
const skillFile = (root) => path.join(root, FIXTURE.name, FIXTURE.file)
const document = (body) => `---\nname: ${FIXTURE.name}\ndescription: A fixture.\n---\n${body}\n`

async function assertUnsafeFile(fs, target) {
  assert.equal((await fs.stat(target)).type, 'other')
  await assert.rejects(fs.readText(target), NOT_FOUND)
}

/** Install the reader itself in a throwaway package, without a production root override. */
function fixture(run) {
  return () => new TempDirsHelper().within(FIXTURE.prefix, async (dir) => {
    const root = path.join(dir, FIXTURE.package, FIXTURE.skills)
    const home = path.join(dir, FIXTURE.home)
    const linked = path.join(dir, FIXTURE.linked)
    const modules = path.join(SOURCE, 'skills')
    await cp(modules, root, { recursive: true, filter: (file) => file === modules || file.endsWith('.js') })
    await symlink(root, linked, 'dir')
    await mkdir(path.dirname(skillFile(root)))
    await writeFile(skillFile(root), document(FIXTURE.standard))
    await mkdir(home)
    const store = createSkillStore({ home })
    await store.create(FIXTURE.name, document(FIXTURE.private))
    const { createStandardSkillReader } = await import(pathToFileURL(path.join(linked, FIXTURE.module)))
    await run({ dir, root, store, reader: createStandardSkillReader() })
  })
}

caseTest('SK-READER-EP', 'linked package', 'native discovery loads the package document with only read operations', fixture(async ({ reader, root }) => {
  assert.equal(await reader.root(), root)
  assert.deepEqual(Object.keys(reader).sort(), ['fileSystem', 'root'])
  assert.deepEqual(Object.keys(reader.fileSystem).sort(), ['listDir', 'processPath', 'readText', 'resolve', 'stat'])
  const ignore = () => {}
  // No execHosts service in this read-only fixture: its optional injection stays dormant.
  const ctx = { inject: () => ignore, get: (name) => name === 'fs' ? reader.fileSystem : undefined, logger: { debug: ignore, info: ignore, warn: ignore } }
  const lifetime = new AbortController()
  const provider = new FileSystemSkillProvider(ctx, { signal: lifetime.signal, invalidate: ignore }, {
    providerName: FIXTURE.provider, includeDefaultRoots: false, customSkillDirs: [await reader.root()], watch: false,
  })
  try {
    const candidates = await provider.list({})
    assert.deepEqual(candidates.map(({ name }) => name), [FIXTURE.name])
    const [candidate] = candidates
    const loaded = await provider.get(candidate, {})
    assert.equal(loaded.content, FIXTURE.standard)
    assert.equal(loaded.provider, FIXTURE.provider)
  } finally {
    lifetime.abort()
    await provider.dispose()
  }
}))

caseTest('SK-READER-DT', 'both directions', 'same-name libraries reject each other’s paths, targets and directory links', fixture(async ({ reader, store }) => {
  for (const [own, foreign, body] of [[reader, store, FIXTURE.standard], [store, reader, FIXTURE.private]]) {
    const fs = own.fileSystem
    const root = await own.root()
    const other = await foreign.root()
    assert.equal(await fs.readText(await fs.resolve(skillFile(root))), document(body))
    await assert.rejects(fs.resolve(skillFile(other)), NOT_FOUND)
    const target = await foreign.fileSystem.resolve(skillFile(other))
    assert.equal(await fs.stat(target), undefined)
    await assert.rejects(fs.readText(target), NOT_FOUND)
    await assert.rejects(fs.listDir(await foreign.fileSystem.resolve(other)), NOT_FOUND)
    const escape = path.join(root, FIXTURE.escape)
    await symlink(other, escape, 'dir')
    await assert.rejects(fs.listDir(await fs.resolve(escape)), NOT_FOUND)
    await assert.rejects(fs.readText(await fs.resolve(skillFile(escape))), NOT_FOUND)
  }
}))

caseTest('SK-READER-BVA', 'one to two links', 'a resolved package document stops being readable while hardlinked', fixture(async ({ dir, reader, root }) => {
  const fs = reader.fileSystem
  const target = await fs.resolve(skillFile(root))
  const alias = path.join(dir, FIXTURE.alias)
  assert.equal((await fs.stat(target)).type, 'file')
  await link(skillFile(root), alias)
  await assertUnsafeFile(fs, target)
  await unlink(alias)
  assert.equal(await fs.readText(target), document(FIXTURE.standard))
}))

caseTest('SK-READER-ST', 'file replaced', 'a final symlink cannot redirect an already resolved document', fixture(async ({ reader, root, store }) => {
  const fs = reader.fileSystem
  const file = skillFile(root)
  const target = await fs.resolve(file)
  await unlink(file)
  await symlink(skillFile(await store.root()), file)
  await assertUnsafeFile(fs, target)
}))
