/**
 * Version checks and exact updates of the child's own registry plugins (design:
 * docs/proposals/child-plugin-updates, approved third version). Everything runs through DSH's own
 * plugin manager mounted for the child profile (child-plugins.js mountManager): `listVersions` for
 * the check, `updateBundle` for the update. Nothing here talks to a registry or parses SemVer.
 *
 * Safety gate: the child manager's scope isolates the parent's `hmr` service, so DSH's
 * `ownerContext.get('hmr')` is undefined inside it and `updateBundle` takes its no-HMR path
 * (install over the saved dependency; no removeBundle, no reconcileProfile). The manager records
 * at construction whether that lookup still saw an HMR; if it did, updates stay unavailable rather
 * than falling back to anything else.
 *
 * An update only changes files on disk. It never restarts the child or the main DSH: it is
 * "staged" until the child's next start (host.js calls started()). While staged updates wait and
 * the instance is on, the other package operations refuse `restart-pending` (child-plugins.js),
 * so no automatic restart applies them behind the owner's back. The staged list is kept in memory:
 * a reload of this row stops and restarts the child, which applies them anyway.
 *
 * Recovery: before each item the child's package.json and pnpm-lock.yaml bytes, the resolved
 * version of every direct dependency and the bundle selection are recorded. DSH restores its files
 * on a failed install; this module then compares against that baseline and, only if it differs,
 * writes the two files back and reinstalls the frozen lockfile with DSH's runner, then compares
 * again. Only an equal comparison is reported as rolled back; otherwise recovery is required and
 * further updates are refused until the owner repairs the child.
 */
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

export const CHILD_UPDATES = Object.freeze({
  /** One held check of a package: an exact recommendation, none, none established, or a refused list. */
  check: Object.freeze({ update: 'update', current: 'current', unsure: 'unsure', failed: 'failed' }),
  item: Object.freeze({ queued: 'queued', running: 'running', staged: 'staged', failed: 'failed', notAttempted: 'not-attempted' }),
  phase: Object.freeze({ checking: 'checking', installing: 'installing', verifying: 'verifying', restoring: 'restoring' }),
  recovery: Object.freeze({ verified: 'verified', required: 'required' }),
  applies: Object.freeze({ restart: 'restart', nextStart: 'next-start' }),
  /** DSH's BundleInfo.update value of an own-name registry dependency, and its listVersions answer. */
  registry: 'registry',
  listed: 'listed',
  /** DSH's ChangeResult.application values that installed the target. */
  installed: Object.freeze(['applied', 'restart-required']),
  cancelled: 'cancelled',
  /** DSH's PluginUpdateResult.step that wrote nothing. */
  checkStep: 'check',
  problem: Object.freeze({ unknown: 'unknown' }),
  files: Object.freeze({ manifest: 'package.json', lockfile: 'pnpm-lock.yaml', modules: 'node_modules' }),
  /** Repairs the restored tree from the restored lockfile, as DSH's own runner does after a refused run. */
  repair: Object.freeze(['install', '--frozen-lockfile']),
  code: Object.freeze({
    unavailable: 'updates-unavailable', stale: 'stale-check', noLockfile: 'no-lockfile',
    verification: 'verification-failed', recovery: 'recovery-required', operation: 'operation-error',
  }),
  log: Object.freeze({ failed: 'child plugin update %s failed (%s)', recovery: 'child plugin update %s left unverified files' }),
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
 * @param options.runPnpm - (args) => Promise: DSH's runner in the child profile; rejects on failure.
 * @param options.atomicWrite - () => Promise of dsh-atomic-write ({withFileLock, writeFileAtomic}).
 * @param options.warn - logger.
 */
export function createChildPluginUpdates({ facts, manager, gate, profileReady, enabled, owned, runPnpm, atomicWrite, warn }) {
  /** Held checks by package name, from the last check. */
  let checks = new Map()
  let checkedAt = null
  let checking
  let job = null
  /** Verified updates waiting for the child's next start: {name, from, to}. */
  let staged = []
  /** Set when a failed item's files could not be verified; blocks further updates. */
  let recovery = null

  const refusal = (code) => ({ ok: false, code })
  const file = (name) => path.join(facts.dir, name)
  /** Whether DSH's manager can update here and took the no-HMR path (the safety gate). */
  const supports = (live) => typeof live.listVersions === 'function' && typeof live.updateBundle === 'function' && live.sharesParentHmr === false

  async function status() {
    if (!profileReady()) return refusal('not-ready')
    const live = await manager()
    return {
      ok: true,
      available: supports(live),
      checking: checking !== undefined,
      checkedAt,
      applies: enabled() ? U.applies.restart : U.applies.nextStart,
      rows: Object.fromEntries([...checks].map(([name, check]) => [name, publicCheck(check)])),
      job: job === null ? null : { ...job, items: job.items.map((item) => ({ ...item })) },
      staged: staged.map((entry) => ({ ...entry })),
      recovery,
    }
  }

  /** The child's own registry bundles DSH would update (registryUpdatable). */
  const eligible = async (live) => (await live.listBundles()).filter((bundle) => registryUpdatable(bundle) && !owned(bundle.name))

  async function runCheck(live) {
    try {
      checks = new Map()
      // Serial on purpose: DSH bounds each lookup, not a whole refresh, and a slow registry should
      // see one package's lookups at a time (DSH's own page checks serially too).
      for (const bundle of await eligible(live)) {
        let list
        try { list = await live.listVersions(bundle.name) } catch { list = undefined }
        checks.set(bundle.name, checkOf(list))
      }
      checkedAt = Date.now()
    } finally {
      checking = undefined
      gate.release()
    }
  }

  /** Start checking in the background; a check already running is this one. */
  async function check() {
    if (!profileReady()) return refusal('not-ready')
    const live = await manager()
    if (!supports(live)) return refusal(U.code.unavailable)
    if (checking === undefined) {
      if (!gate.claim()) return refusal('busy')
      // A finished job's report gives way to the fresh check (a retry starts from that check).
      if (job?.running === false) job = null
      checking = runCheck(live)
    }
    return status()
  }

  /** The child's package files and resolved direct dependencies, for comparison. */
  async function snapshot() {
    const read = async (name) => (existsSync(file(name)) ? readFile(file(name), 'utf8') : null)
    const [manifestText, lock] = await Promise.all([read(U.files.manifest), read(U.files.lockfile)])
    const manifest = manifestText === null ? {} : JSON.parse(manifestText)
    const names = Object.keys(manifest.dependencies ?? {}).sort()
    const resolved = {}
    for (const name of names) {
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

  /** Put the baseline back if the files differ from it, then verify. @returns whether the baseline is verified. */
  async function restore(base, item) {
    if (unchanged(await snapshot(), base)) return true
    item.phase = U.phase.restoring
    try {
      const { withFileLock, writeFileAtomic } = await atomicWrite()
      const live = await manager()
      await withFileLock(file(U.files.manifest), async () => {
        await writeFileAtomic(file(U.files.manifest), base.manifestText)
        await writeFileAtomic(file(U.files.lockfile), base.lock)
      }, { waitMs: live.lockWaitMs })
      await runPnpm([...U.repair])
    } catch { /* the comparison below decides */ }
    return unchanged(await snapshot(), base)
  }

  /** One item: precheck, DSH's update, verification; a failure ends with a verified baseline or recovery. */
  async function updateOne(live, item, held) {
    item.state = U.item.running
    item.phase = U.phase.checking
    const current = (await eligible(live)).find((bundle) => bundle.name === item.name)
    if (current === undefined || current.version !== item.from) return { code: U.code.stale, wrote: false }
    if (!existsSync(file(U.files.lockfile))) return { code: U.code.noLockfile, wrote: false }
    const base = await snapshot()
    item.phase = U.phase.installing
    let answer
    try { answer = await live.updateBundle(item.name, item.to, { registry: held.registry, requestId: randomUUID() }) } catch { answer = undefined }
    const application = answer?.result?.application
    const wrote = answer?.step !== U.checkStep
    item.phase = U.phase.verifying
    if (U.installed.includes(application) && installedExactly(await snapshot(), base, item.name, item.to)) return { ok: true }
    const code = U.installed.includes(application) ? U.code.verification : (answer?.result?.error?.code ?? (application === U.cancelled ? U.cancelled : U.code.operation))
    const verified = await restore(base, item)
    // A write DSH reported as none that still changed the files is a write.
    return { code, wrote: wrote || !verified, verified }
  }

  async function runJob(live, held) {
    try {
      for (const item of job.items) {
        let outcome
        try { outcome = await updateOne(live, item, held.get(item.name)) } catch { outcome = { code: U.code.operation, wrote: true, verified: false } }
        delete item.phase
        if (outcome.ok) {
          item.state = U.item.staged
          staged = [...staged.filter((entry) => entry.name !== item.name), { name: item.name, from: staged.find((entry) => entry.name === item.name)?.from ?? item.from, to: item.to }]
          checks.set(item.name, { status: U.check.current, installed: item.to })
          continue
        }
        warn(U.log.failed, item.name, outcome.code)
        item.state = U.item.failed
        item.code = outcome.code
        // A retry needs a fresh check (design: a stale check is never a new implicit target).
        checks.delete(item.name)
        if (outcome.verified === false) {
          item.recovery = U.recovery.required
          recovery = { name: item.name, code: outcome.code }
          warn(U.log.recovery, item.name)
        } else if (outcome.wrote) {
          // DSH wrote and the baseline compared equal again: a verified rollback.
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
    if (!profileReady()) return refusal('not-ready')
    const live = await manager()
    if (!supports(live)) return refusal(U.code.unavailable)
    if (recovery !== null) return refusal(U.code.recovery)
    const held = new Map(names.map((name) => [name, checks.get(name)]))
    if ([...held].some(([name, check]) => check?.status !== U.check.update || owned(name))) return refusal(U.code.stale)
    if (!gate.claim()) return refusal('busy')
    job = {
      id: randomUUID(),
      running: true,
      items: names.map((name) => ({ name, from: held.get(name).installed, to: held.get(name).target, state: U.item.queued })),
    }
    void runJob(live, held)
    return status()
  }

  /** A manager that did not mount answers its code (operation-error), as the other operations do. */
  const answered = (operation) => async (...args) => {
    try { return await operation(...args) } catch (error) { return refusal(typeof error?.code === 'string' ? error.code : U.code.operation) }
  }

  return Object.freeze({
    status: answered(status), check: answered(check), update: answered(update),
    /** Whether staged updates wait for a restart that an automatic one must not take (instance on). */
    restartPending: () => staged.length > 0 && enabled(),
    /** The child became ready after a start: whatever was staged is now running. */
    started() { staged = [] },
  })
}
