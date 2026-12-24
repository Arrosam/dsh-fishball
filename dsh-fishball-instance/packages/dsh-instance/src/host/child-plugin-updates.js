/**
 * Version checks and exact updates of the child's own registry plugins (design:
 * docs/proposals/child-plugin-updates, approved third version). Everything runs through DSH's own
 * plugin manager mounted for the child profile (child-plugins.js mountManager): `listVersions` for
 * the check, `updateBundle` for the update. Nothing here talks to a registry or parses SemVer.
 *
 * Safety gate: the child manager's scope isolates the parent's `hmr` and `pluginPackages`
 * services, so DSH's `ownerContext.get('hmr')` is undefined inside it and `updateBundle` takes its
 * no-HMR path (install over the saved dependency; no removeBundle, no reconcileProfile, no runtime
 * resolution publish). `supports` repeats that lookup before every check and update; if it ever
 * sees an HMR, updates stay unavailable rather than falling back to anything else.
 *
 * An update only changes files on disk. It never restarts the child or the main DSH: it is
 * "staged" until the child's next start (host.js marks a start and reports it when it settles).
 * While staged updates wait and the instance is on, the other package operations refuse
 * `restart-pending` (child-plugins.js), so no automatic restart applies them behind the owner's
 * back. The staged list is kept in memory: a reload of this row restarts the child, which loads the
 * staged files anyway.
 *
 * Recovery: before each item the child's package.json and pnpm-lock.yaml bytes, the resolved
 * version of every direct dependency and the bundle selection are recorded. DSH restores its files
 * on a failed install; this module then compares against that baseline and, only if it differs,
 * writes the two files back and reinstalls the frozen lockfile with DSH's runner, then compares
 * again. All of it runs under the one profile lock DSH takes for the update (child-plugins.js
 * `within`), so a change made on Fishball's own Plugins page falls before the record or after the
 * comparison and is never taken for the update's (design §28). Only an equal comparison is reported
 * as verified; otherwise recovery is required and package changes are refused until a later check
 * finds the tree equal to that baseline again, or repaired after Fishball's page changed the files.
 * The baseline is held in memory, not journalled to disk (a deviation from the design's journal):
 * after a reload of this row an unverified tree is no longer known.
 */
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { REFUSAL, RUNTIME } from '../native-runtime/constants.js'
import { removeLeftoverLinks } from '../native-runtime/placement.js'

export const CHILD_UPDATES = Object.freeze({
  /** One held check of a package: an exact recommendation, none, none established, or a refused list. */
  check: Object.freeze({ update: 'update', current: 'current', unsure: 'unsure', failed: 'failed' }),
  item: Object.freeze({ queued: 'queued', running: 'running', staged: 'staged', failed: 'failed', notAttempted: 'not-attempted' }),
  phase: Object.freeze({ checking: 'checking', installing: 'installing', verifying: 'verifying', restoring: 'restoring' }),
  /** DSH's own update steps (plugin-manager/update-state) shown as phases; `removing` never occurs without HMR. */
  dshStep: Object.freeze({ checking: 'checking', installing: 'installing', restoring: 'restoring' }),
  recovery: Object.freeze({ verified: 'verified', required: 'required' }),
  applies: Object.freeze({ restart: 'restart', nextStart: 'next-start' }),
  /** DSH's BundleInfo.update value of an own-name registry dependency, and its listVersions answer. */
  registry: 'registry',
  listed: 'listed',
  hmr: 'hmr',
  problem: Object.freeze({ unknown: 'unknown' }),
  files: Object.freeze({ manifest: 'package.json', lockfile: 'pnpm-lock.yaml', modules: 'node_modules', mode: RUNTIME.privateFileMode }),
  /**
   * Repairs the restored tree from the restored lockfile, as DSH's own runner does after a refused
   * run; the old tarballs are in the shared store, so the registry need not answer again.
   */
  repair: Object.freeze(['install', '--frozen-lockfile', '--prefer-offline']),
  code: Object.freeze({
    unavailable: 'updates-unavailable', stale: 'stale-check', noLockfile: 'no-lockfile', busy: 'busy', notReady: REFUSAL.notReady,
    verification: 'verification-failed', recovery: 'recovery-required', restartPending: 'restart-pending', operation: 'operation-error',
  }),
  log: Object.freeze({
    failed: 'child plugin update %s failed (%s)', recovery: 'child plugin update %s left unverified files',
    restore: 'child plugin update %s could not restore its files (%s)', check: 'child plugin check failed (%s)',
  }),
})
const U = CHILD_UPDATES
/**
 * The version DSH's own Plugins page offers first (dsh-client-ui-plugin-manager updateCandidate,
 * not exported): the highest returned version that declares a bundle, accepts the running DSH and
 * is neither deprecated nor a prerelease.
 */
const recommended = (list) => list.versions.find((version) => version.bundle && version.incompatible === undefined && version.deprecated === undefined && !version.prerelease)

/**
 * One package's check from DSH's listVersions answer. A refused list is never "current"; with
 * omitted versions and no candidate, no recommendation is established ("unsure").
 */
function checkOf(list) {
  if (list?.status !== U.listed) return { status: U.check.failed, problem: list?.problem ?? U.problem.unknown }
  const target = recommended(list)
  if (target !== undefined) return { status: U.check.update, installed: list.installed, target: target.version, registry: list.registry }
  return { status: list.omitted > 0 ? U.check.unsure : U.check.current, installed: list.installed }
}

/**
 * DSH's own verdict that a listed bundle updates from a registry: `update: 'registry'` (0.2.2-rc.3
 * and later, which also lists Git copies as `'git'`), or 0.2.2-rc.1's `updatable: true`, which that
 * release grants only to an own-name registry dependency.
 */
export const registryUpdatable = (bundle) => (bundle.update === undefined ? bundle.updatable === true : bundle.update === U.registry)

/** A check as the browser sees it: the answering registry stays on the server for the update. */
const publicCheck = ({ registry: _registry, ...check }) => check

/**
 * @param options.facts - childProfileFacts() of child-plugins.js.
 * @param options.manager - () => Promise of the mounted child manager.
 * @param options.gate - {claim(): boolean, release()}: the one package operation slot of child-plugins.js.
 * @param options.profileReady - () => boolean.
 * @param options.enabled - () => boolean: the instance is switched on.
 * @param options.owned - (name) => boolean: instance-owned bundles are never checked or updated.
 * @param options.locked - (task) => Promise: runs `task` under DSH's profile lock.
 * @param options.runPnpm - (args) => Promise: DSH's runner in the child profile, for a caller that
 *   holds the profile lock; rejects on failure.
 * @param options.atomicWrite - () => Promise of dsh-atomic-write ({writeFileAtomic}).
 * @param options.onUpdateState - (listener({requestId, step})) => off: DSH's plugin-manager/update-state events.
 * @param options.outcome - child-plugins.js's reading of DSH's answers and its refusal shape:
 *   {installed(result), code(result), refusal(code), codeOf(error)}.
 * @param options.warn - logger.
 */
export function createChildPluginUpdates({ facts, manager, gate, profileReady, enabled, owned, locked, runPnpm, atomicWrite, onUpdateState, outcome, warn }) {
  /** Held checks by package name, from the last check. */
  let checks = new Map()
  let checkedAt = null
  let checking
  let job = null
  /** Verified updates waiting for the child's next start: {name, from, to, mark}. */
  let staged = []
  /** Increases with every staged update; a settled start clears only what was staged before it began. */
  let marks = 0
  /** Set when a failed item's files could not be verified; a later check releases it (recover). */
  let recovery = null
  /** What `recover` needs: {base: the recorded baseline, left: the files as the failed restore left them}. */
  let unverified = null

  const { refusal } = outcome
  const file = (name) => path.join(facts.dir, name)
  /**
   * Whether DSH's manager can update here and still sees no HMR (the safety gate): DSH reads
   * `this.ownerContext.get('hmr')` on each operation, so the same lookup is made here each time.
   */
  const supports = (live) => typeof live.listVersions === 'function' && typeof live.updateBundle === 'function'
    && typeof live.ownerContext?.get === 'function' && live.ownerContext.get(U.hmr) === undefined

  async function status() {
    if (!profileReady()) return refusal(U.code.notReady)
    const live = await manager()
    return {
      ok: true,
      available: supports(live),
      checking: checking !== undefined,
      checkedAt,
      applies: enabled() ? U.applies.restart : U.applies.nextStart,
      rows: Object.fromEntries([...checks].map(([name, check]) => [name, publicCheck(check)])),
      job: job === null ? null : { ...job, items: job.items.map((item) => ({ ...item })) },
      staged: staged.map(({ name, from, to }) => ({ name, from, to })),
      recovery,
    }
  }

  /** The child's own registry bundles DSH would update (registryUpdatable). */
  const eligible = async (live) => (await live.listBundles()).filter((bundle) => registryUpdatable(bundle) && !owned(bundle.name))
  /** The child's package files and resolved direct dependencies, for comparison. */
  async function snapshot() {
    const read = async (name) => (existsSync(file(name)) ? readFile(file(name), 'utf8') : null)
    const [manifestText, lock] = await Promise.all([read(U.files.manifest), read(U.files.lockfile)])
    const manifest = manifestText === null ? {} : JSON.parse(manifestText)
    const resolved = {}
    for (const name of Object.keys(manifest.dependencies ?? {}).sort()) {
      try {
        const own = JSON.parse(await readFile(path.join(facts.dir, U.files.modules, name, U.files.manifest), 'utf8'))
        resolved[name] = { name: own.name, version: own.version }
      } catch { resolved[name] = null }
    }
    return { manifestText, lock, resolved, selection: JSON.stringify(manifest.dsh?.profile?.bundles ?? []) }
  }

  const sameResolved = (a, b, except) => {
    const keys = Object.keys(a).filter((name) => name !== except)
    return keys.length === Object.keys(b).filter((name) => name !== except).length
      && keys.every((name) => JSON.stringify(a[name]) === JSON.stringify(b[name]))
  }
  const unchanged = (now, base) => now.manifestText === base.manifestText && now.lock === base.lock && sameResolved(now.resolved, base.resolved)
  /** The update installed exactly `name@to` and changed no other dependency or the selection. */
  const installedExactly = (now, base, name, to) => now.resolved[name]?.name === name && now.resolved[name]?.version === to
    && now.selection === base.selection && sameResolved(now.resolved, base.resolved, name)

  async function runCheck(live) {
    try {
      checks = new Map()
      // An unverified tree is repaired first, and released only when verified.
      if (unverified !== null && await recover()) { recovery = null; unverified = null }
      // Serial on purpose: DSH bounds each lookup, not a whole refresh, and a slow registry should
      // see one package's lookups at a time (DSH's own page checks serially too).
      for (const bundle of await eligible(live)) {
        let list
        try { list = await live.listVersions(bundle.name) } catch { list = undefined }
        checks.set(bundle.name, checkOf(list))
      }
      checkedAt = Date.now()
    } catch (error) {
      // The inventory itself could not be read: no check is held (never "up to date"), and the
      // rejection must not escape: DSH ends its process on an unhandled one.
      checks = new Map()
      checkedAt = null
      warn(U.log.check, outcome.codeOf(error))
    } finally {
      checking = undefined
      gate.release()
    }
  }

  /** Start checking in the background; a check already running is this one. */
  async function check() {
    if (!profileReady()) return refusal(U.code.notReady)
    const live = await manager()
    if (!supports(live)) return refusal(U.code.unavailable)
    if (checking === undefined) {
      if (!gate.claim()) return refusal(U.code.busy)
      // A finished job's report gives way to the fresh check (a retry starts from that check).
      if (job?.running === false) job = null
      checking = runCheck(live)
    }
    return status()
  }

  /**
   * Put the baseline back if the files differ from it, then verify. The caller holds the profile lock.
   * @returns {{verified: boolean, rewrote: boolean, left: object}} rewrote: the files had to be
   *   written back here; left: the profile afterwards (snapshot).
   */
  async function restore(base, item) {
    const now = await snapshot()
    if (unchanged(now, base)) return { verified: true, rewrote: false, left: now }
    item.phase = U.phase.restoring
    try {
      const { writeFileAtomic } = await atomicWrite()
      const options = { mode: U.files.mode }
      await writeFileAtomic(file(U.files.manifest), base.manifestText, options)
      await writeFileAtomic(file(U.files.lockfile), base.lock, options)
      await runPnpm([...U.repair])
    } catch (error) { warn(U.log.restore, item.name, outcome.codeOf(error)) }
    const left = await snapshot()
    return { verified: unchanged(left, base), rewrote: true, left }
  }

  /**
   * Repair the tree a failed restore left unverified: toward its baseline, by the same restore; or, when
   * Fishball's own Plugins page changed the files since, from the files as they are now, so that change
   * stays. The second counts as verified once every declared package is installed.
   * @returns {Promise<boolean>} verified
   */
  async function recover() {
    const { base, left } = unverified
    const { name } = recovery
    try {
      return await locked(async () => {
        const now = await snapshot()
        if (unchanged(now, base) || (now.manifestText === left.manifestText && now.lock === left.lock)) {
          const restored = await restore(base, { name })
          unverified = { base, left: restored.left }
          return restored.verified
        }
        await runPnpm([...U.repair])
        return Object.values((await snapshot()).resolved).every((own) => own !== null)
      })
    } catch (error) {
      warn(U.log.restore, name, outcome.codeOf(error))
      return false
    }
  }

  /** One item: precheck, DSH's update, verification; a failure ends with a verified baseline or recovery. */
  async function updateOne(live, item, held) {
    item.state = U.item.running
    item.phase = U.phase.checking
    try {
      const current = (await eligible(live)).find((bundle) => bundle.name === item.name)
      if (current === undefined || current.version !== item.from) return { code: U.code.stale }
      if (!existsSync(file(U.files.lockfile))) return { code: U.code.noLockfile }
    } catch (error) { return { code: outcome.codeOf(error) } }
    const requestId = randomUUID()
    // DSH's own steps name the phase the owner sees (checking, installing, restoring).
    const off = onUpdateState(({ requestId: id, step } = {}) => { if (id === requestId && Object.hasOwn(U.dshStep, step)) item.phase = U.dshStep[step] })
    /** What became of the profile under the lock; undefined when DSH refused before it took the lock. */
    let under
    /** Record, install, compare and, on a failure, restore: DSH calls it holding the profile lock. */
    const verified = async (operation) => {
      const base = await snapshot()
      // Changed on Fishball's own page while this update asked the registry or waited for the lock.
      if (base.resolved[item.name]?.version !== item.from) {
        under = { stale: true }
        throw Object.assign(new Error(U.code.stale), { code: U.code.stale })
      }
      under = { verified: false, base, left: base }
      await removeLeftoverLinks(facts.dir)
      let done
      let failure
      try { done = await operation() } catch (error) { failure = { error } }
      item.phase = U.phase.verifying
      if (failure === undefined && installedExactly(await snapshot(), base, item.name, item.to)) under = { ok: true }
      else under = { base, ...await restore(base, item) }
      if (failure !== undefined) throw failure.error
      return done
    }
    let answer
    try {
      answer = await live.within(verified, () => live.updateBundle(item.name, item.to, { registry: held.registry, requestId }))
    } catch { answer = undefined } finally { off() }
    if (under?.ok) return { ok: true }
    if (under?.stale) return { code: U.code.stale }
    const installed = answer !== undefined && outcome.installed(answer.result)
    const code = installed ? U.code.verification : outcome.code(answer?.result)
    // Refused before the lock: nothing was written. An install that never came through `verified` was not checked.
    if (under === undefined) return { code, verified: !installed, wrote: false }
    // Written: pnpm ran (DSH's packageResult) or the files had to be put back here.
    return { code, ...under, wrote: answer?.result?.packageResult !== undefined || under.rewrote }
  }

  /** The running job's end, awaited by a start so it never reads a tree pnpm is writing. */
  let jobDone = Promise.resolve()

  async function runJob(live, held) {
    try {
      for (const item of job.items) {
        let result
        try { result = await updateOne(live, item, held.get(item.name)) } catch (error) { result = { code: outcome.codeOf(error), verified: false } }
        delete item.phase
        if (result.ok) {
          item.state = U.item.staged
          const earlier = staged.find((entry) => entry.name === item.name)
          staged = [...staged.filter((entry) => entry !== earlier), { name: item.name, from: earlier?.from ?? item.from, to: item.to, mark: ++marks }]
          checks.set(item.name, { status: U.check.current, installed: item.to })
          continue
        }
        warn(U.log.failed, item.name, result.code)
        item.state = U.item.failed
        item.code = result.code
        // A retry needs a fresh check (design: a stale check is never a new implicit target).
        checks.delete(item.name)
        if (result.verified === false) {
          item.recovery = U.recovery.required
          recovery = { name: item.name, code: result.code }
          unverified = result.base === undefined ? null : { base: result.base, left: result.left }
          warn(U.log.recovery, item.name)
        } else if (result.wrote) {
          // Something was written and the baseline compared equal again: a verified rollback.
          item.recovery = U.recovery.verified
          item.restored = item.from
        }
        for (const later of job.items) if (later.state === U.item.queued) later.state = U.item.notAttempted
        break
      }
    } finally {
      job.running = false
      gate.release()
    }
  }

  /**
   * Update the named packages, in order, to the targets the last check holds. Names, versions and
   * registries are frozen here; the batch stops at the first failure.
   */
  async function update({ names }) {
    if (!profileReady()) return refusal(U.code.notReady)
    const live = await manager()
    if (!supports(live)) return refusal(U.code.unavailable)
    if (recovery !== null) return refusal(U.code.recovery)
    // A running check is rebuilding the held checks: busy, not stale.
    if (checking !== undefined) return refusal(U.code.busy)
    const held = new Map(names.map((name) => [name, checks.get(name)]))
    if ([...held].some(([name, check]) => check?.status !== U.check.update || owned(name))) return refusal(U.code.stale)
    // Claimed before the inventory is read, so no other change can land between the read and the job.
    if (!gate.claim()) return refusal(U.code.busy)
    let current
    try {
      // The child as it is now must still be what each check saw: eligible and at the checked
      // version. A change on disk since the check (another writer, a manual edit) needs a fresh check.
      const now = new Map((await eligible(live)).map((bundle) => [bundle.name, bundle.version]))
      current = [...held].every(([name, check]) => now.get(name) === check.installed)
    } catch (error) { gate.release(); throw error }
    if (!current) { gate.release(); return refusal(U.code.stale) }
    job = {
      id: randomUUID(),
      running: true,
      items: names.map((name) => ({ name, from: held.get(name).installed, to: held.get(name).target, state: U.item.queued })),
    }
    jobDone = runJob(live, held)
    return status()
  }

  /** A manager that did not mount answers its code (operation-error), as the other operations do. */
  const answered = (operation) => async (...args) => {
    try { return await operation(...args) } catch (error) { return refusal(outcome.codeOf(error)) }
  }

  return Object.freeze({
    status: answered(status), check: answered(check), update: answered(update),
    /**
     * Why another package change must wait, or undefined: unverified files, or verified updates
     * waiting for the owner's restart while the instance is on (that change would restart Fishball).
     */
    blocking: () => (recovery !== null ? U.code.recovery : staged.length > 0 && enabled() ? U.code.restartPending : undefined),
    /** Another package change succeeded: the held checks describe a tree that no longer exists. */
    invalidate() { checks = new Map(); checkedAt = null },
    /** Whether a failed update left unverified files (the instance's Restart and Retry wait for them too). */
    recoveryRequired: () => recovery !== null,
    /**
     * A start is about to read the profile: waits for a running update job to end (it writes the
     * child's tree). @returns Promise of the mark of the last update that start loads.
     */
    beginStart: async () => { await jobDone; return marks },
    /**
     * That start settled, ready or failed: the updates staged before it are now loaded (a failed
     * start leaves the owner free to switch off or remove the plugin that broke it). Without a mark,
     * everything staged is.
     */
    started(mark = Infinity) { staged = staged.filter((entry) => entry.mark > mark) },
  })
}
