import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { types } from 'node:util'
import { importDsh } from 'fishball-test-helpers/dsh'
import { CORE_WORLD } from '../support/core-world-names.mjs'

const INSTANCE = CORE_WORLD.services.instance
const LOADER = 'loader'
const BUILTIN = 'cordis:builtin'

/** Negative control only: the former receiver, including its working effect. */
const inlineReceiver = (name) => ({ ctx: { fiber: { entry: { options: { name } } } } })
export function impersonator(pkg) {
  const effects = new Set()
  const ctx = {
    ...inlineReceiver(pkg).ctx,
    effect(fn) { const cleanup = fn(); effects.add(cleanup); return () => { if (effects.delete(cleanup)) cleanup() } },
  }
  return { ctx, unload: () => { for (const cleanup of [...effects]) { effects.delete(cleanup); cleanup() } } }
}

/** Load a real path row. The package name comes from its manifest, not from plugin code. */
export async function loadCaller(host, name) {
  const loader = host.get(LOADER, false)
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wake-row-'))
  host.effect(() => () => rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'index.mjs')
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name }))
  await writeFile(file, 'export function apply() {}')
  if (name === BUILTIN) loader.builtins.builtin = { apply() {} }
  const id = await loader.create({ name: name === BUILTIN ? name : pathToFileURL(file).href })
  await loader.await()
  const entry = loader.resolve(id)
  const ctx = entry.fiber.ctx
  assert.ok([...loader.entries()].includes(entry))
  assert.equal(ctx.fiber.entry, entry)
  const instance = ctx.get(INSTANCE)
  assert.ok(types.isProxy(instance))
  return { ctx, instance, unload: () => loader.remove(id) }
}

/** DSH 0.3 (Cordis 4.2) exposes the root context through Context.root, not ctx.root. */
export async function rootContext(ctx) {
  const { Context } = await importDsh('cordis')
  return ctx[Context.root]
}

export async function installLoader(ctx) {
  const { Loader } = await importDsh('cordis-plugin-loader')
  await ctx.plugin(Loader, { baseUrl: import.meta.url })
}

/** Match core's nested, tracked accessors. Cordis traces both levels. */
export async function callerHost(t) {
  const { Context } = await importDsh('cordis')
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await installLoader(ctx)
  const load = (name) => loadCaller(ctx, name)
  return { ctx, publish: (services) => publishInstance(ctx, services), load }
}

export function publishInstance(ctx, services) {
  const instance = { [Symbol.for('cordis.tracker')]: { property: 'ctx', noShadow: true } }
  for (const [key, service] of Object.entries(services)) Object.defineProperty(instance, key, { get: () => service })
  ctx.provide(INSTANCE, Object.freeze(instance))
}

/** Keep the service and input fixed; only the caller varies. Use the very same
 * service in the foreign root, so a different target cannot explain rejection. */
export async function rejectedCalls(t, host, name, key, service, method, ...args) {
  const local = await host.load(name)
  const traced = local.instance[key]
  const detached = traced[method]
  const foreign = await callerHost(t)
  foreign.publish({ [key]: service })
  const other = await foreign.load(name)
  // A real registered fiber with a writable entry, but no row in the loader.
  const fake = await host.ctx.plugin({ apply(ctx) { ctx.fiber.entry = { options: { name } } } })
  assert.equal(fake.ctx.fiber.entry.options.name, name)
  assert.ok(![...host.ctx.get(LOADER, false).entries()].includes(fake.ctx.fiber.entry))
  const declared = fake.ctx.get(INSTANCE)[key]
  assert.ok(types.isProxy(declared))
  const stale = await host.load(name)
  const disposed = stale.instance[key]
  await stale.unload()
  const trap = new Proxy({}, { get() { throw new Error('untrusted metadata') } })
  return {
    untraced: () => service[method](...args),
    inline: () => service[method].call(inlineReceiver(name), ...args),
    plain: () => service[method].call(impersonator(name), ...args),
    declared: () => declared[method](...args),
    foreign: () => other.instance[key][method](...args),
    detached: () => detached(...args),
    disposed: () => disposed[method](...args),
    trap: () => service[method].call(trap, ...args),
  }
}
