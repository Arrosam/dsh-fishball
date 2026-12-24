/**
 * The update cases' host world: createChildPlugins (src/host/child-plugins.js, unread) on the SDK's
 * real plugin manager over a scratch main home whose child profile holds the fixture packages.
 * pnpm is fake-pnpm.mjs, named through the main profileContext.packageManager facts
 * {command, args, env} (the launcher facts DSH's manager prefers), so every pnpm run DSH makes for
 * the child, including its registry lookups, is recorded and played against a scripted registry.
 * otherSide() is the child's own process: a second writer that takes DSH's real lock (other-side.mjs).
 *
 * The main profile is a real directory <home>/profiles/default with its own package.json,
 * pnpm-lock.yaml, cordis.patch.yml and node_modules, as a DSH home lays it out; the child profile is
 * <home>/fishball/runtime/dsh-home/profiles/fishball (README "Plugins for Fishball").
 * Options: `hmr`/`pluginPackages` provide recording spies on the PARENT context (the safety gate).
 */
import { fork } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { cordisOf, runtimeOf } from '@dsh-instance/test-helpers/sdk'
import { cleanups, filesUnder, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { importInstance } from '../support/instance.mjs'
import { childProfile, installAnchor, writeFile } from '../placement/subject.mjs'
import { FIX, ITEM } from './constants.mjs'
import { lockMap, lockText } from './profile-files.mjs'

const MANIFEST = 'package.json'
const LOCK = 'pnpm-lock.yaml'
const PATCH = 'cordis.patch.yml'
const FAKE_PNPM = path.join(import.meta.dirname, 'fake-pnpm.mjs')
const OTHER_SIDE = path.join(import.meta.dirname, 'other-side.mjs')
const ATOMIC_WRITE = path.join('@deepseek-ai', 'dsh-atomic-write', 'lib', 'index.js')

const scopes = new WeakMap()
export function scopeOf(t) {
  if (!scopes.has(t)) scopes.set(t, cleanups(t))
  return scopes.get(t)
}

/** One package module bound to `sdk`. */
export const load = (sdk, file) => importInstance(sdk, file)
export const MODULES = Object.freeze({ plugins: 'src/host/child-plugins.js', routes: 'src/host/child-plugin-routes.js' })

/** Wait (polling, no deadline) until `cond()` holds; pnpm runs are real processes, so turns alone are not enough. */
export async function waitFor(cond) {
  for (;;) {
    const value = await cond()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, FIX.pollMs))
  }
}
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A registry package: `versions` maps a version to its facts ({bundle?, deprecated?, engines?}). */
export const published = (versions) => ({ versions: Object.fromEntries(Object.entries(versions).map(([v, facts]) => [v, { bundle: true, ...facts }])) })

/**
 * A child package: `spec` is its dependency value in the child package.json (undefined = not
 * declared), `version` its node_modules copy (null = no copy), `enabled` whether it is selected,
 * `icon` true for an ./icon.svg, a string for a raw manifest icon value.
 */
export const pkg = (spec, extra = {}) => ({ spec, version: FIX.old, enabled: true, ...extra })

const REGISTRY_VALUE = /^[~^]?\d/

function writeChild(profile, packages, lockfile) {
  const names = Object.keys(packages)
  const declared = names.filter((n) => packages[n].spec !== undefined)
  writeFile(path.join(profile, MANIFEST), {
    name: 'fishball-profile',
    dependencies: Object.fromEntries(declared.map((n) => [n, packages[n].spec])),
    dsh: { profile: { bundles: names.filter((n) => packages[n].enabled) } },
  })
  for (const name of names) {
    const { version, icon, description } = packages[name]
    if (version === null) continue
    const dir = path.join(profile, 'node_modules', name)
    const iconValue = icon === true ? './' + FIX.iconFile : icon
    writeFile(path.join(dir, MANIFEST), { name, version, ...(description ? { description } : {}), ...(iconValue ? { icon: iconValue } : {}), dsh: { bundle: { patch: './' + PATCH } } })
    writeFile(path.join(dir, PATCH), '[]\n')
    if (icon === true) writeFile(path.join(dir, FIX.iconFile), FIX.icon)
  }
  if (lockfile) {
    const locked = declared.filter((n) => REGISTRY_VALUE.test(packages[n].spec) && packages[n].version !== null)
    fs.writeFileSync(path.join(profile, LOCK), lockText(Object.fromEntries(locked.map((n) => [n, packages[n].version]))))
  }
}

function writeMain(dir) {
  writeFile(path.join(dir, MANIFEST), { name: 'fbtest-main-profile', dependencies: { 'fbtest-cpu-main': FIX.old }, dsh: { profile: { bundles: ['fbtest-cpu-main'] } } })
  fs.writeFileSync(path.join(dir, LOCK), lockText({ 'fbtest-cpu-main': FIX.old }))
  fs.writeFileSync(path.join(dir, PATCH), '[]\n')
  writeFile(path.join(dir, 'node_modules', 'fbtest-cpu-main', MANIFEST), { name: 'fbtest-cpu-main', version: FIX.old, dsh: { bundle: { patch: './' + PATCH } } })
  writeFile(path.join(dir, 'node_modules', 'fbtest-cpu-main', PATCH), '[]\n')
}

/** Spies for the parent's hmr and pluginPackages services; `calls` lists every mutating call. */
export function parentSpies({ hmr: withHmr = true } = {}) {
  const calls = []
  const hmr = {
    runExclusive: (fn) => { calls.push('hmr.runExclusive'); return fn() },
    reconcileProfile: async () => { calls.push('hmr.reconcileProfile') },
    reload: async () => { calls.push('hmr.reload') },
  }
  const pluginPackages = {
    resolution: {},
    refresh: async () => { calls.push('pluginPackages.refresh') },
    packageOf: () => undefined,
    metaOf: () => undefined,
  }
  return { calls, hmr: withHmr ? hmr : undefined, pluginPackages }
}

/**
 * The child's own process on `profile` (other-side.mjs). `change(steps)` is one whole operation of the
 * child's page: lock, write each [op, facts], release; it resolves once the lock was asked for and
 * answers {done}, a promise of the end. Step by step: `lock()`, `write(op, facts)`, then `release()` or
 * `die()`, which ends the process without releasing.
 */
async function otherSide(scope, sdk, profile) {
  const child = fork(OTHER_SIDE, [path.join(runtimeOf(sdk), ATOMIC_WRITE), profile], { execArgv: [] })
  const exited = once(child, 'exit')
  scope.defer(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await exited })
  const answers = []
  const waiting = []
  const settle = () => {
    for (const [i, { word, resolve }] of [...waiting.entries()].reverse()) {
      const at = answers.indexOf(word)
      if (at >= 0) { answers.splice(at, 1); waiting.splice(i, 1); resolve() }
    }
  }
  child.on('message', (word) => { answers.push(word); settle() })
  const answered = (word) => {
    const answer = new Promise((resolve, reject) => {
      waiting.push({ word, resolve })
      exited.then(([code, signal]) => reject(new Error('the other side ended (' + (signal ?? code) + ') before "' + word + '"')))
      settle()
    })
    // A case that failed first leaves its answer unread when the cleanup ends the process.
    answer.catch(() => {})
    return answer
  }
  await answered('up')
  const send = (word, message) => { child.send(message); return answered(word) }
  return {
    lock: () => send('locked', { op: 'lock' }),
    write: (op, facts) => send('done', { op, ...facts }),
    release: () => send('released', { op: 'release' }),
    die: () => { child.send({ op: 'die' }); return exited },
    async change(steps) { await send('asked', { op: 'change', steps }); return { done: answered('changed') } },
  }
}

/**
 * Open the world. `packages` (name → pkg()), `registry` (name → published()), `enabled` (the
 * instance is on), `restart` (what the child's restart returns), `lockfile` (the child has a
 * pnpm-lock.yaml), `profile` (false = no child profile), `registries` (the parent manager's
 * configuredRegistries), `spies` (parentSpies(): provided on the parent context), `state`
 * (extra fake-pnpm state).
 */
export async function updateWorld(t, sdk, { packages = {}, registry = {}, enabled = false, restart, lockfile = true, profile: makeProfile = true, registries, spies, state = {} } = {}) {
  const scope = scopeOf(t)
  const Context = await cordisOf(sdk)
  const { createChildPlugins } = await load(sdk, MODULES.plugins)
  const home = tempRoot(scope, FIX.tempPrefix)
  const mainDir = path.join(home, ...FIX.mainProfile)
  writeMain(mainDir)
  const profile = childProfile(home)
  if (makeProfile) writeChild(profile, packages, lockfile)
  const stateFile = path.join(home, 'fbtest-cpu-state.json')
  const logFile = path.join(home, 'fbtest-cpu-log.jsonl')
  let current = { registry: FIX.npmjs, packages: registry, ...state }
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(current))
  save()

  const ctx = new Context()
  scope.defer(() => ctx.fiber.dispose())
  ctx.provide('loader', { config: [], entries: () => [], list: () => [] })
  ctx.provide('pluginManager', { pnpmCommand: process.execPath, ...(registries ? { configuredRegistries: registries } : {}) })
  if (spies?.hmr) ctx.provide('hmr', spies.hmr)
  if (spies) ctx.provide('pluginPackages', spies.pluginPackages)
  ctx.provide('profileContext', {
    name: 'default', home, cwd: mainDir, dir: mainDir, patchPath: path.join(mainDir, PATCH),
    installAnchor: installAnchor(sdk), startedBundles: [], overlayPaths: [], telemetryDisabledEnv: '1',
    packageManager: { command: process.execPath, args: [FAKE_PNPM], env: { FBTEST_CPU_STATE: stateFile, FBTEST_CPU_LOG: logFile } },
  })
  const warnings = []
  let restarts = 0
  const flags = { enabled }
  const plugins = createChildPlugins({ ctx, enabled: () => flags.enabled, restart: () => { restarts++; return restart?.() }, warn: (...args) => warnings.push(args) })
  // A job still running when a case ends must not outlive the scratch home. Cleanups run last-in
  // first-out, so this runs after the case's own: it first releases every held pnpm step (a case's
  // own release registered with t.after may run later), then waits until the service is idle.
  const releases = []
  scope.defer(async () => { for (const release of releases) release(); await waitFor(async () => !plugins.busy()) })

  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined)
  const runs = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).argv) : [])
  const positional = (argv) => argv.filter((a) => !a.startsWith('-'))
  const w = {
    plugins, home, mainDir, profile, warnings, flags,
    restarts: () => restarts,
    runs,
    /** Version-list lookups (`pnpm view <name> versions …`) for `name`. */
    listings: (name) => runs().filter((a) => positional(a)[0] === 'view' && positional(a)[1] === name),
    /** `pnpm add` runs, as [spec, registry flag]. */
    adds: () => runs().filter((a) => positional(a)[0] === 'add').map((a) => [positional(a)[1], a.find((x) => x.startsWith('--registry='))]),
    childManifest: () => JSON.parse(read(path.join(profile, MANIFEST))),
    childText: () => [read(path.join(profile, MANIFEST)), read(path.join(profile, LOCK))],
    resolved: (name) => JSON.parse(read(path.join(profile, 'node_modules', name, MANIFEST)) ?? 'null')?.version,
    /** The lockfile's resolved versions, by name. */
    locked: () => lockMap(read(path.join(profile, LOCK)) ?? ''),
    /** What the child profile says of `name`: declared spec, locked and installed version, selected. */
    stateOf: (name) => {
      const manifest = w.childManifest()
      return { spec: manifest.dependencies[name], locked: w.locked()[name], installed: w.resolved(name), selected: manifest.dsh.profile.bundles.includes(name) }
    },
    otherSide: () => otherSide(scope, sdk, profile),
    /** Whether pnpm was asked `command` for `spec` (`install` has none). */
    ran: (command, spec) => runs().filter((a) => positional(a)[0] === command && (spec === undefined || positional(a)[1] === spec)).length,
    /** Every regular file under the main profile, as [relative path, bytes]. */
    mainFiles: () => filesUnder(mainDir).map(([f, text]) => [path.relative(mainDir, f), text]).sort(([a], [b]) => (a < b ? -1 : 1)),
    setState(patch) { current = { ...current, ...patch }; save() },
    /** Hold the fake pnpm at `key` ('list:<name>', 'view:<name>', 'add:<name>', 'remove:<name>', 'install') until release(key). */
    hold(key) {
      const file = path.join(home, 'fbtest-cpu-hold-' + encodeURIComponent(key))
      current = { ...current, hold: { ...current.hold, [key]: file } }
      save()
      // A release after the scratch home is gone (a case's own t.after runs after the world's cleanup) does nothing.
      const release = () => { if (fs.existsSync(home) && !fs.existsSync(file)) fs.writeFileSync(file, '') }
      releases.push(release)
      return release
    },
    /** Rewrite a child package as another process would (version on disk and in package.json). */
    drift(name, { spec, version }) {
      const manifest = JSON.parse(read(path.join(profile, MANIFEST)))
      manifest.dependencies[name] = spec
      fs.writeFileSync(path.join(profile, MANIFEST), JSON.stringify(manifest, null, 2))
      if (version) writeFile(path.join(profile, 'node_modules', name, MANIFEST), { name, version, dsh: { bundle: { patch: './' + PATCH } } })
    },
    /** Put a resolved copy at `version` (as an owner's manual repair would), leaving package.json alone. */
    setResolved(name, version) { writeFile(path.join(profile, 'node_modules', name, MANIFEST), { name, version, dsh: { bundle: { patch: './' + PATCH } } }) },
    /** Make the child package.json unreadable, so DSH's listBundles fails; returns the undo. */
    /** Write back child package.json / pnpm-lock.yaml texts taken with childText(). */
    restoreText([manifest, lock]) { fs.writeFileSync(path.join(profile, MANIFEST), manifest); if (lock !== undefined) fs.writeFileSync(path.join(profile, LOCK), lock) },
    corrupt() { const file = path.join(profile, MANIFEST); const text = read(file); fs.writeFileSync(file, '{not json'); return () => fs.writeFileSync(file, text) },
    updates: async () => await plugins.updates(),
    /** check(), then wait until the check finished; answers the final updates(). */
    async checked() {
      const started = await plugins.check()
      await waitFor(async () => (await plugins.updates()).checking === false)
      return { started, after: await plugins.updates() }
    },
    /** update(), then wait until its job stopped running; answers the final updates(). */
    async updated(names) {
      const started = await plugins.update({ names })
      return { started, after: started?.ok === false ? await plugins.updates() : await settled(w) }
    },
  }
  return w
}

/** Wait until the running update job of `w` stopped; answers the final updates(). */
export async function settled(w) {
  await waitFor(async () => (await w.updates()).job?.running === false)
  return w.updates()
}

/** Item states of a job, by name. */
export const itemStates = (job) => Object.fromEntries((job?.items ?? []).map((item) => [item.name, item.state]))
export const STAGED = ITEM.staged
