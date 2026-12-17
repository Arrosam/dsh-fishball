/** Shipped skill acceptance, through the actual Fishball manager and DSH's public surfaces. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { stat, symlink, unlink } from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { WORKSPACE_ROOT } from 'fishball-test-helpers/packages'
import { catalogs, combined, CORE, invokeSkill, packageCopy } from './skills/combined.mjs'
import { CASE, CONTRACT, FIXTURE, LAYOUT, SAMPLE } from './skills/constants.mjs'
import { placeSkill, placeSymlinkedSkill, skillDocument } from './skills/fixtures.mjs'
import { inodeOf, traced } from './skills/fs-trace.mjs'
import { assertCommitted, childBase, names, readsThrough, skModules, TOOL_NAMES, tree, within } from './skills/harness.mjs'
import { nativeSkill } from './skills/native-oracle.mjs'

// Contract literals are independent of the production name declaration: renaming both
// the persona and the registration together must not silently change the expected name.
const SHIPPED = Object.freeze({
  name: 'fishball-task-dispatch', provider: 'fishball-standard', root: 'src/skills',
})
const { name } = SHIPPED
const relativeFile = path.posix.join(SHIPPED.root, name, LAYOUT.file)
const rootOf = (dir) => path.join(dir, SHIPPED.root)
const PRIVATE = Object.freeze({ ...SAMPLE, name: name + '-x' })
const COLLISION = Object.freeze({ name, description: FIXTURE.leak, body: FIXTURE.leakMarker })
const PROMPT = Object.freeze({
  program: 'run_code', persona: 'deployment:persona-prefix',
  skill: /skill/i,
})
const PACK = Object.freeze({ command: 'npm', args: Object.freeze(['pack', '--dry-run', '--json', '--ignore-scripts', '-w', CORE.name]) })
const check = (id, title, run) => caseTest('STD-' + id, '', title, run)
const put = (dirs, skill) => placeSkill(dirs.root, skill.name, skillDocument(skill))
const sameName = (item) => item.name === name

async function shipped() {
  const definition = await nativeSkill(rootOf(CORE.abs), name)
  assert.ok(definition?.content?.trim(), 'no native, non-empty ' + relativeFile)
  return definition
}

async function expectWinner(manager) {
  const loaded = await manager.load(name)
  assert.equal(loaded.provider, SHIPPED.provider)
  assert.equal(loaded.name, name)
  assert.equal(loaded.content, (await shipped()).content)
}

async function expectCatalog(manager, expected) {
  const { skills, complete } = await manager.snapshot()
  assert.equal(complete, true)
  assert.deepEqual(names(skills), expected.sort())
  const summary = skills.find(sameName)
  assert.equal(summary.provider, SHIPPED.provider)
  assert.ok(summary.description.trim())
  assert.equal(summary.description, (await shipped()).description)
  for (const entry of skills) assert.equal(entry.content, undefined)
  assert.deepEqual(await catalogs(manager.agent), [])
}

check('EP-catalog', 'two host providers and on-demand bodies without a model catalog', async (t) => {
  const { mount } = await combined(t)
  const manager = await mount()
  const args = { name: PRIVATE.name, document: skillDocument(PRIVATE) }
  assertCommitted(await manager.call('create', args), PRIVATE.name)
  await expectCatalog(manager, [name, PRIVATE.name])
  const privateLoad = await manager.load(PRIVATE.name)
  assert.equal(privateLoad.provider, CONTRACT.provider)
  assert.equal(privateLoad.content, PRIVATE.body)
  await expectWinner(manager)
  for (const target of [name, PRIVATE.name]) {
    assert.equal((await invokeSkill(manager.agent, target)).isError, true, target)
  }
  const key = { name: PRIVATE.name }
  assert.deepEqual(await manager.call('read', key), { ok: true, ...PRIVATE })
  const document = skillDocument({ ...PRIVATE, body: CASE.revisedBody })
  assertCommitted(await manager.call('update', { ...key, document }), PRIVATE.name)
  assert.equal((await manager.load(PRIVATE.name)).content, CASE.revisedBody)
  assertCommitted(await manager.call('remove', key), PRIVATE.name)
  assert.equal(await manager.load(PRIVATE.name), undefined)
  await expectCatalog(manager, [name])
})

check('BVA-empty', 'no private library: shipped skill loads without seeding the home', async (t) => {
  const { dirs, mount } = await combined(t)
  const manager = await mount()
  await expectWinner(manager)
  assert.deepEqual(await tree(dirs.root), {})
  await expectCatalog(manager, [name])
})

check('EP-readonly', 'no standard mutation path or private management of the shipped document', async (t) => {
  const packageDir = await packageCopy(t)
  const root = rootOf(packageDir)
  const before = await tree(root)
  const { mount, dirs } = await combined(t, { packageDir })
  const { calls, value: manager } = await traced(async () => {
    const manager = await mount()
    const { tools } = await manager.prompt()
    assert.deepEqual(names(tools.filter((tool) => PROMPT.skill.test(tool.name))), [...TOOL_NAMES].sort())
    for (const op of ['list', 'reload']) {
      const result = await manager.call(op)
      assert.equal(result.ok, true)
      assert.deepEqual(result.skills, [])
    }
    for (const op of ['read', 'update', 'remove']) {
      const result = await manager.call(op, op === 'update' ? { name, document: skillDocument(COLLISION) } : { name })
      assert.equal(result.ok, false, op)
      assert.equal(result.committed, false, op)
    }
    assert.deepEqual(await tree(dirs.root), {})
    return manager
  })
  assert.deepEqual(calls.filter((c) => c.write && [c.path, c.to].some((p) => p && within(root, p))), [])
  assert.deepEqual(await tree(root), before)
  await expectWinner(manager)
})

// The decision is about DSH's winner, not whether a competing private name is reserved.
// A file already on disk must survive discovery, invalidation and manager teardown verbatim.
for (const when of ['before-mount', 'after-mount']) {
  check('DT-' + when, 'same-name private document survives; shipped summary and body win', async (t) => {
    const { mount, dirs } = await combined(t)
    await put(dirs, PRIVATE)
    if (when === 'before-mount') await put(dirs, COLLISION)
    const before = await tree(dirs.root)
    const manager = await mount()
    assert.deepEqual(await tree(dirs.root), before)
    if (when === 'after-mount') {
      await expectCatalog(manager, [PRIVATE.name, name]) // prime discovery before the out-of-band edit
      await put(dirs, COLLISION)
    }
    const seeded = await tree(dirs.root)
    assert.equal((await manager.call('reload')).ok, true)
    try {
      await expectCatalog(manager, [PRIVATE.name, name])
      await expectWinner(manager)
    } finally {
      await manager.dispose()
      assert.deepEqual(await tree(dirs.root), seeded)
    }
  })
}

check('DT-create', 'private create cannot shadow the shipped skill or replace an existing document', async (t) => {
  const { mount, dirs } = await combined(t)
  const manager = await mount()
  const result = await manager.call('create', { name, document: skillDocument(COLLISION) })
  if (result.ok) {
    assertCommitted(result, name)
    assert.equal((await nativeSkill(dirs.root, name)).content, COLLISION.body)
  } else {
    assert.equal(result.committed, false)
    assert.deepEqual(await tree(dirs.root), {})
    await put(dirs, COLLISION)
  }
  const seeded = await tree(dirs.root)
  const duplicate = await manager.call('create', { name, document: skillDocument({ ...PRIVATE, name }) })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.committed, false)
  assert.deepEqual(await tree(dirs.root), seeded)
  await expectWinner(manager)
})

// A plausible native document in the opposite root, not a traversal-name rejection.
// Trace the inode too: opening the link and then discarding the result is still a leak.
async function noCrossRead(link, target, read) {
  const inode = inodeOf(await stat(target))
  const { calls, value } = await traced(read)
  assert.deepEqual(readsThrough(calls, link, [inode]), [])
  assert.deepEqual(readsThrough(calls, target, []), [])
  return value
}

check('EP-private-link', 'private reader cannot follow a link to the standard document', async (t) => {
  const { dirs, mount } = await combined(t)
  const target = path.join(CORE.abs, relativeFile)
  await placeSymlinkedSkill(dirs.root, name, target)
  const manager = await mount()
  await expectWinner(manager)
  const link = path.join(dirs.root, name, LAYOUT.file)
  // The registry loads the winning standard definition before the tool filters by provider.
  // Check delivery separately, then trace only the private reader against the same link.
  const result = await manager.call('read', { name })
  assert.equal(result.ok, false)
  assert.equal(result.body, undefined)
  const { store } = await skModules()
  const { fileSystem } = store.createSkillStore({ home: dirs.home })
  await noCrossRead(link, target, async () => {
    const resolved = await fileSystem.resolve(link)
    await assert.rejects(fileSystem.readText(resolved), { code: 'FS_NOT_FOUND' })
  })
})

check('EP-standard-link', 'shipped reader cannot follow a link into the private library', async (t) => {
  const packageDir = await packageCopy(t)
  const { dirs, ctx, mount } = await combined(t, { packageDir })
  const link = path.join(packageDir, relativeFile)
  await shipped()
  // A loose file rather than a second discoverable skill: only the escaping reader can load it.
  const target = await placeSkill(dirs.home, LAYOUT.root, skillDocument(COLLISION))
  await unlink(link)
  await symlink(target, link)
  const loaded = await noCrossRead(link, target, async () => {
    const { agent } = await mount()
    return ctx.skills.get(name, { scope: agent })
  })
  assert.equal(loaded, undefined)
})

check('PKG', 'npm dry-run lists the shipped native document', async (t) => {
  const { base } = await childBase(t)
  const output = execFileSync(PACK.command, PACK.args, {
    cwd: WORKSPACE_ROOT, env: { ...process.env, npm_config_cache: base },
  })
  const [pack] = JSON.parse(output)
  assert.equal(pack.name, CORE.name)
  assert.ok(pack.files.some((file) => file.path === relativeFile), 'pack omits ' + relativeFile)
})

check('PROMPT-native', 'no dispatch trigger, additional skill section or embedded workflow', async (t) => {
  const { mount } = await combined(t)
  const manager = await mount()
  const { tools, sections } = await manager.prompt()
  assert.equal(names(tools).includes(PROMPT.program), false, 'wrong executor')
  const text = sections.map((s) => s.text).join('\n')
  assert.ok(sections.find((s) => s.name === PROMPT.persona)?.text.trim())
  assert.ok(!text.includes(name), name)
  assert.deepEqual(names(sections.filter((s) => PROMPT.skill.test(s.name))), [CONTRACT.section.name])
  const { content } = await shipped()
  for (const paragraph of content.trim().split(/\n\s*\n/)) {
    assert.ok(!text.includes(paragraph.trim()), 'workflow paragraph present in system prompt')
  }
})

check('ST-control', 'ordinary skill catalog and native calls survive Fishball mount and disposal', async (t) => {
  const { ctx, dirs, mount } = await combined(t)
  ctx.skills.register({ name: SAMPLE.name, description: SAMPLE.description, source: CORE.name, content: FIXTURE.leakMarker })
  const worker = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: dirs.home } })
  const observe = async () => {
    const messages = await catalogs(worker.agent)
    assert.equal(messages.length, 1)
    const [catalog] = messages
    assert.deepEqual(names(catalog.source.entries), [SAMPLE.name])
    const text = catalog.content.map((block) => block.text).join('\n')
    assert.ok(text.includes(SAMPLE.name))
    assert.ok(!text.includes(FIXTURE.leakMarker))
    const result = await invokeSkill(worker.agent, SAMPLE.name)
    assert.equal(result.isError, false, JSON.stringify(result))
    assert.ok(result.content.some((block) => block.text?.includes(FIXTURE.leakMarker)))
    return { entries: catalog.source.entries, text, result }
  }
  const before = await observe()
  const manager = await mount()
  assert.deepEqual(await catalogs(manager.agent), [])
  assert.equal((await invokeSkill(manager.agent, SAMPLE.name)).isError, true)
  assert.deepEqual(await observe(), before)
  await manager.dispose()
  assert.deepEqual(await observe(), before)
  await worker.dispose()
})

check('ST-scope', 'only the live manager gets the standard provider, including after resume', async (t) => {
  const { ctx, dirs, mount } = await combined(t)
  const worker = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: dirs.home } })
  const visibility = async (scope) => {
    const options = { scope }
    const summaries = (await ctx.skills.list(options)).filter(sameName)
    const loaded = await ctx.skills.get(name, options)
    return { providers: summaries.map((s) => s.provider), loaded: loaded?.provider }
  }
  const absent = { providers: [], loaded: undefined }
  const present = { providers: [SHIPPED.provider], loaded: SHIPPED.provider }
  const outside = async () => {
    for (const scope of [undefined, worker.agent]) assert.deepEqual(await visibility(scope), absent)
  }
  await outside()
  let previous
  const observed = []
  for (const phase of ['mount', 'resume']) {
    const manager = await mount()
    if (previous) {
      assert.equal(manager.agent.id, previous.id)
      assert.notEqual(manager.agent, previous)
      assert.deepEqual(await visibility(previous), absent)
    }
    await outside()
    observed.push({ phase, ...await visibility(manager.agent) })
    await manager.dispose()
    previous = manager.agent
    assert.deepEqual(await visibility(previous), absent)
    await outside()
  }
  await worker.dispose()
  assert.deepEqual(observed, [{ phase: 'mount', ...present }, { phase: 'resume', ...present }])
})
