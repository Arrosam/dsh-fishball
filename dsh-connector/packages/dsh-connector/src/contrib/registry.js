/**
 * The contribution registry of one connector activation (task C-EXT; design §13.2–§13.5;
 * R-EXT-01…05, R-EXT-09, R-EXT-12, R-EXT-15, R-EXT-19; spike V3-S5 `8f2788e`).
 *
 * It owns the tool table, the namespace claims (TQ-13), the in-flight calls and the list-change
 * notification. It answers who may register, what `tools/list` shows and which registration a
 * `tools/call` reaches. The call and emit pipelines (calls.js, emit.js) run on top of it. The
 * activation records it reads belong to the contributors (activation.js), so they outlive it.
 *
 * Visibility (R-EXT-04, S5 Q4): a registration is listed and callable only while
 * - it is not disposed;
 * - its owner fiber is loading or active;
 * - its activation is current and not quarantined;
 * - this registry is open.
 * Every request evaluates it, so a contributor that is being disposed is invisible before its
 * disposers run. The table itself changes synchronously (design §13.4 step 1).
 *
 * Shadows (docs/design/override-name-shadowing ARCH §2): registrations under a built-in tool's bare
 * name (SHADOW.names), made through `dshConnectorToolOverrides`. They are kept here, not in a
 * table of their own, so a shadow shares its package's identity, namespace claim, activation and
 * quarantine with its K2 tools. Each name has a stack ordered by a registry-wide sequence number;
 * the exposed shadow is the newest visible one, computed per request (never stored), and with none
 * the built-in is exposed. A shadow is never listed among the contributed tools nor reachable under
 * a `<namespace>.<name>` public name. A withdrawn shadow's running calls are not aborted but drained
 * (ARCH §3.3: a session_start stand-in may already have created its session); `close()` still aborts.
 */
import {
  CONTRIBUTOR_META_KEY, REGISTER_REFUSAL, REGISTRATION_STATE, SCHEMA_SUBSET, ToolContributionError, ABORT_REASON,
  defineTool, effectiveLimits, isReservedNamespace, publicNameOf,
} from '../../tools/index.js'
import { refusalSchema } from '../../mcp-schema/index.js'
import { activationOf, isCurrent, recordOutcome, retireCommitted } from './activation.js'
import { CALL_POLICY, HOST, LOG, REGISTRATION_KIND, RESULT_FIELD, SHADOW } from './constants.js'
import { contributorOf, isLive } from './identity.js'

const refusal = (code) => new ToolContributionError(code)
/** `ok: true` in the advertised success branch (the same node K1's core-tool schemas use). */
const OK_TRUE = Object.freeze({ type: SCHEMA_SUBSET.type.boolean, const: true })

/**
 * The `outputSchema` advertised in `tools/list`, the same way the core tools advertise theirs
 * (Fishball 2026-11-14, C): `oneOf` the contributor's data schema extended with `ok: true`, and
 * K1's refusal envelope, so a client that checks `structuredContent` against it accepts both what
 * the connector sends on success (`{...data, ok: true}`) and every refusal. A data schema that
 * declares `ok` itself cannot be extended without changing its meaning, so it is refused
 * `tool-invalid` (PROPOSED, Fishball 2026-11-14: K2 has no more specific code).
 * @returns {object | undefined}
 */
function advertisedOutputSchema(dataSchema) {
  if (dataSchema === undefined) return undefined
  const properties = dataSchema.properties ?? {}
  if (Object.hasOwn(properties, RESULT_FIELD.ok)) throw refusal(REGISTER_REFUSAL.toolInvalid)
  const success = {
    ...dataSchema,
    properties: { ...properties, [RESULT_FIELD.ok]: OK_TRUE },
    required: [...(dataSchema.required ?? []), RESULT_FIELD.ok],
  }
  return { oneOf: [success, refusalSchema()] }
}

/** The MCP `Tool` object of a registration (R-EXT-12, S5-Q3). */
function toolEntry(publicName, def, who) {
  const hints = def.annotations !== undefined && Object.keys(def.annotations).length > 0 ? def.annotations : undefined
  const outputSchema = advertisedOutputSchema(def.outputSchema)
  return Object.freeze({
    name: publicName,
    ...(def.title === undefined ? {} : { title: def.title }),
    description: def.description,
    inputSchema: def.inputSchema,
    ...(outputSchema === undefined ? {} : { outputSchema }),
    ...(hints === undefined ? {} : { annotations: hints }),
    _meta: { [CONTRIBUTOR_META_KEY]: { plugin: who.pkg, version: who.version } },
  })
}

/**
 * @param {object} ports
 * @param {{info: Function, warn: Function}} ports.logger
 * @param {() => void} [ports.onToolsChanged] called once per event-loop turn after the list changed
 *   (design §13.4 step 3); the MCP layer sends `notifications/tools/list_changed` from it.
 * @param {(act: object) => void} ports.retireEvents retires an activation's pending events through
 *   this connector activation's mailbox (emit.js); activation.js calls it on every attached registry.
 */
export function createRegistry({ logger, onToolsChanged, retireEvents }) {
  /** publicName → registration. */
  const table = new Map()
  /** Built-in name → its shadow registrations, oldest first (ascending `seq`, append only). */
  const shadows = new Map()
  /** Built-in name → the shadow clients were last told is exposed: change detection only. */
  const lastExposed = new Map()
  /** The registry-wide registration counter: a later registration (a reload included) is newer. */
  let seq = 0
  /** namespace → {pkg, acts}: the first package to reach the registry keeps it (TQ-13). */
  const claims = new Map()
  /** Running calls: {registration, abort(reason), overdue}; calls.js owns the records (see `track`). */
  const inFlight = new Set()
  /** Activations this registry is attached to. */
  const attached = new Set()
  let closed = false
  /**
   * The connector row's fiber, once `provide` bound the registry to it. Like a contributor's, it
   * turns UNLOADING before its effects run (S5 L2), so a call in that window is already
   * `registry-closed` (EXT-EP-01 #13), not answered as if the connector were still up.
   */
  let hostFiber
  const isClosed = () => closed || (hostFiber !== undefined && !isLive(hostFiber))
  let changeScheduled
  /** Contributors already refused because another package holds their namespace (TQ-13: logged once). */
  const loggedNamespaceClash = new Set()

  /** Coalesce list changes per event-loop turn into one notification (design §13.4 step 3). */
  function changed() {
    if (closed || changeScheduled !== undefined || onToolsChanged === undefined) return
    changeScheduled = setImmediate(() => {
      changeScheduled = undefined
      try { onToolsChanged() } catch (error) { logger.warn(LOG.listChangedFailed, error?.name) }
    })
  }

  /** Not withdrawn: what the owner's view lists (a quarantined registration included). */
  const isPresent = (reg) => !isClosed() && !reg.disposed && isLive(reg.owner) && isLive(reg.act.root) && isCurrent(reg.act)
  const isVisible = (reg) => isPresent(reg) && !reg.act.quarantined

  /** Abort the running calls a predicate selects, with `reason`. */
  function abortCalls(select, reason) {
    for (const call of [...inFlight]) if (select(call.registration)) call.abort(reason)
  }
  /** A withdrawal's abort: a draining registration's (a shadow's) running calls are left to finish (CALL_POLICY). */
  const withdrawCalls = (select) => abortCalls((reg) => !reg.policy.drains && select(reg), ABORT_REASON.withdrawn)

  /** The exposed shadow of a built-in name: the newest visible one, or undefined (the built-in). */
  const exposedReg = (name) => (shadows.get(name) ?? []).findLast(isVisible)

  /**
   * After any change that can move a name's exposure: when the exposed tool differs from what
   * clients were last told, log it and send one list change.
   */
  function reexpose(name) {
    const exposed = exposedReg(name)
    if (lastExposed.get(name) === exposed) return
    if (exposed === undefined) lastExposed.delete(name)
    else lastExposed.set(name, exposed)
    logger.info(LOG.exposed, name, exposed?.act.namespace ?? LOG.builtIn)
    changed()
  }
  /** Every registration: the table's and the stacks'. */
  const everyReg = () => [...table.values(), ...[...shadows.values()].flat()]
  const reexposeAll = () => { for (const name of new Set([...shadows.keys(), ...lastExposed.keys()])) reexpose(name) }

  /** Take the shadows a predicate selects off their stacks; returns the names whose stack changed. */
  function dropShadows(select) {
    const touched = []
    for (const [name, stack] of [...shadows]) {
      const kept = stack.filter((reg) => !select(reg))
      if (kept.length === stack.length) continue
      for (const reg of stack) if (select(reg)) reg.disposed = true
      if (kept.length === 0) shadows.delete(name)
      else shadows.set(name, kept)
      touched.push(name)
    }
    return touched
  }

  /**
   * Remove registrations from the table and the shadow stacks, abort their calls (a shadow's are
   * drained), and notify when one of them had been announced to clients. `reg.announced` is used
   * rather than `isVisible`, because a withdrawal normally runs inside a Cordis effect disposer,
   * when the owner fiber is already UNLOADING and the registration is no longer visible (S5 L2),
   * yet clients still hold it in their list. A shadow's notice is `reexpose`'s, left to the
   * caller: returns the built-in names whose stack changed.
   */
  function detachWhere(select) {
    let wasListed = false
    for (const [publicName, reg] of [...table]) {
      if (!select(reg)) continue
      wasListed ||= reg.announced
      reg.announced = false
      reg.disposed = true
      table.delete(publicName)
    }
    withdrawCalls(select)
    if (wasListed) changed()
    return dropShadows(select)
  }
  /** `detachWhere`, then the changed names' exposure notices. */
  const removeWhere = (select) => { for (const name of detachWhere(select)) reexpose(name) }

  /**
   * The caller as a contributor allowed to use the service, or a refusal code: the checks shared
   * by `register` and `emit`, in EMIT_CHECK_ORDER's order (registry-closed, contributor-unidentified,
   * namespace-reserved). The namespace is not claimed here: `claim` does that once the caller is
   * accepted. A namespace clash is logged here, once per contributor package (TQ-13), so its
   * result says `logged`.
   * @returns {{who: object} | {code: string, who?: object, logged?: boolean}}
   */
  function admit(ctx) {
    if (isClosed()) return { code: REGISTER_REFUSAL.registryClosed }
    const who = contributorOf(ctx)
    if (who === undefined) return { code: REGISTER_REFUSAL.contributorUnidentified }
    const holder = claims.get(who.namespace)
    if (isReservedNamespace(who.namespace) || (holder !== undefined && holder.pkg !== who.pkg)) {
      if (!loggedNamespaceClash.has(who.pkg)) {
        loggedNamespaceClash.add(who.pkg)
        logger.warn(LOG.refused, who.namespace, REGISTER_REFUSAL.namespaceReserved)
      }
      return { code: REGISTER_REFUSAL.namespaceReserved, who, logged: true }
    }
    // A caller whose own fiber is no longer loading or active (a handle kept past its unload) is
    // `inactive`: `register` refuses it `contributor-unidentified` (Fishball 2026-11-14, E:
    // `registry-closed` means the connector), `emit` answers `contributor-unavailable` (EXT-DT-01
    // rule 1, S5 D8).
    if (!isLive(who.fiber) || !isLive(who.root)) return { code: REGISTER_REFUSAL.contributorUnidentified, who, inactive: true }
    return { who }
  }

  /** The caller's activation, attached to this registry, with its namespace claimed; or undefined. */
  function claim(who) {
    const act = activationOf(who)
    if (act === undefined) return undefined
    act.registries.add(api)
    attached.add(act)
    const holder = claims.get(who.namespace) ?? { pkg: who.pkg, acts: new Set() }
    holder.acts.add(act)
    claims.set(who.namespace, holder)
    return act
  }

  /** Log a refusal and throw it (EXT-EP-01 #14: nothing registered, one log line). */
  function refuse(code, who, logged = false) {
    if (!logged) logger.info(LOG.refused, who?.namespace ?? LOG.unidentified, code)
    throw refusal(code)
  }

  /**
   * The registration steps shared by K2 tools and shadows (design §13.2; ARCH §2.4): admit the
   * caller, check the definition, refuse a live holder of the same name in the same package (a
   * holder whose owner fiber is gone or whose activation ended only waits for its disposer, and is
   * removed), claim the namespace, bind the registration to the calling fiber, insert it. What
   * differs is the `slot`: `name(who, def)` its published name (throws a ToolContributionError),
   * `holder(publicName, who)` the same package's registration of it, `insert(reg)` the table or
   * the stack, with its list notice, `policy` how its calls run (CALL_POLICY), `label` and
   * `registeredLog` its Cordis label and log line. Returns the idempotent disposer.
   * @throws {ToolContributionError} a REGISTER_REFUSAL code
   */
  function enroll(ctx, definition, slot) {
    const admitted = admit(ctx)
    if (admitted.code !== undefined) refuse(admitted.code, admitted.who, admitted.logged)
    const { who } = admitted
    let def, publicName, entry
    try {
      def = defineTool(definition)
      publicName = slot.name(who, def)
      entry = toolEntry(publicName, def, who)
    } catch (error) {
      refuse(error instanceof ToolContributionError ? error.code : REGISTER_REFUSAL.toolInvalid, who)
    }
    const holder = slot.holder(publicName, who)
    if (holder !== undefined && isLive(holder.owner) && !holder.act.ended) refuse(REGISTER_REFUSAL.toolExists, who)
    // A replaced holder's exposure notice waits until its successor is in: a reloaded plugin's new
    // shadow replacing its leftover one must not log "served by built-in" in between (audit m5).
    const replaced = holder === undefined ? [] : detachWhere((other) => other === holder)
    let reg, unbind
    const remove = () => {
      if (!reg.disposed) removeWhere((other) => other === reg)
    }
    try {
      const act = claim(who)
      if (act === undefined) refuse(REGISTER_REFUSAL.contributorUnidentified, who)
      reg = {
        policy: slot.policy, publicName, def, limits: effectiveLimits(def), entry, act,
        owner: who.fiber, plugin: who.pkg, version: who.version, seq: ++seq, disposed: false, announced: false,
      }
      // Bound to the *calling* fiber: an inject sub-scope that unloads disposes its own tools, even
      // when the contributor never calls the disposer (design §13.2). The effect's handle is kept,
      // so a manual dispose also leaves the fiber's effect list (no growth under register/dispose churn).
      try {
        unbind = who.ctx.effect(() => remove, slot.label)
      } catch {
        refuse(REGISTER_REFUSAL.contributorUnidentified, who)
      }
      slot.insert(reg)
    } finally {
      for (const name of replaced) reexpose(name)
    }
    logger.info(slot.registeredLog, who.namespace, def.name)
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      remove()
      unbind?.()
    }
  }

  /** A K2 tool: published as `<namespace>.<name>` in the table. */
  const TABLE_SLOT = Object.freeze({
    policy: CALL_POLICY[REGISTRATION_KIND.tool],
    label: HOST.labels.registration,
    registeredLog: LOG.registered,
    name: (who, def) => publicNameOf(who.namespace, def.name),
    holder: (publicName) => table.get(publicName),
    insert(reg) {
      table.set(reg.publicName, reg)
      // A quarantined activation's registration is accepted but not listed (EXT-ST-01 #6, K2).
      if (isVisible(reg)) {
        reg.announced = true
        changed()
      }
    },
  })

  /** A shadow: published under the bare built-in name, pushed on that name's stack (ARCH §2.2). */
  const SHADOW_SLOT = Object.freeze({
    policy: CALL_POLICY[REGISTRATION_KIND.shadow],
    label: HOST.labels.shadow,
    registeredLog: LOG.registeredShadow,
    name(who, def) {
      if (!SHADOW.names.includes(def.name)) throw refusal(REGISTER_REFUSAL.toolInvalid)
      return def.name
    },
    // The package's newest one: one live shadow per (package, name); older ones only await their disposer.
    holder: (name, who) => (shadows.get(name) ?? []).findLast((reg) => reg.act.namespace === who.namespace),
    insert(reg) {
      shadows.set(reg.publicName, [...(shadows.get(reg.publicName) ?? []), reg])
      reexpose(reg.publicName)
    },
  })

  /** `register(def)` for the caller context `ctx` (design §13.2). */
  const register = (ctx, definition) => enroll(ctx, definition, TABLE_SLOT)
  /** `dshConnectorToolOverrides.register(def)` for the caller context `ctx` (ARCH §2.4). */
  const registerShadow = (ctx, definition) => enroll(ctx, definition, SHADOW_SLOT)

  /**
   * The owner's view (ARCH §2.7, UI.md §2.3): one group per built-in name with at least one present
   * shadow, in K1 tools/list order; its plugin rows newest first, then the built-in row. Exactly
   * one row per group is `active`. A registration pending withdrawal is left out.
   */
  function shadowRows() {
    const groups = []
    for (const tool of SHADOW.names) {
      const present = (shadows.get(tool) ?? []).filter(isPresent)
      if (present.length === 0) continue
      const exposed = exposedReg(tool)
      const stateOf = (reg) => (reg.act.quarantined ? SHADOW.state.quarantined : reg === exposed ? SHADOW.state.active : SHADOW.state.shadowed)
      const rows = present.reverse().map((reg) => Object.freeze({ plugin: reg.plugin, version: reg.version, state: stateOf(reg) }))
      rows.push(Object.freeze({ builtIn: true, state: exposed === undefined ? SHADOW.state.active : SHADOW.state.shadowed }))
      groups.push(Object.freeze({ tool, rows: Object.freeze(rows) }))
    }
    return Object.freeze(groups)
  }

  /** The caller's registrations in its current activation (R-EXT-01 `mine`). */
  function mine(ctx) {
    const who = contributorOf(ctx)
    const act = who?.root[HOST.activationKey]
    if (act === undefined) return Object.freeze([])
    const state = act.quarantined ? REGISTRATION_STATE.quarantined : REGISTRATION_STATE.active
    return Object.freeze([...table.values()].filter((reg) => reg.act === act && !reg.disposed)
      .map((reg) => Object.freeze({ name: reg.def.name, publicName: reg.publicName, state })))
  }

  /** The listed contributed tools, sorted by public name (R-EXT-12; the core tools come first, in the MCP layer). */
  const list = () => [...table.values()].filter(isVisible).map((reg) => reg.entry)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  /** The registration a `tools/call` of `publicName` reaches, or undefined ("unknown tool", design §13.5 steps 1–2). */
  function resolve(publicName) {
    const reg = typeof publicName === 'string' ? table.get(publicName) : undefined
    return reg !== undefined && isVisible(reg) ? reg : undefined
  }

  /** The exposed shadow a `tools/call` of the built-in name reaches, or undefined (the built-in; ARCH §3.2). */
  const resolveShadow = (name) => exposedReg(name)
  /** The exposed shadow's MCP `Tool`, which takes the built-in's slot in `tools/list` (ARCH §3.1). */
  const exposed = (name) => exposedReg(name)?.entry

  /** Release the activation's namespace claim when no activation of that package holds it any more. */
  function release(act) {
    attached.delete(act)
    const holder = claims.get(act.namespace)
    if (holder === undefined) return
    holder.acts.delete(act)
    if (holder.acts.size === 0) claims.delete(act.namespace)
  }

  const api = Object.freeze({
    register,
    registerShadow,
    mine,
    list,
    resolve,
    resolveShadow,
    exposed,
    shadowRows,
    admit,
    claim,
    retireEvents,
    /** The in-flight call records of an activation (TOOL_LIMITS.contributorInFlightCalls bounds them). */
    callsOf: (act) => [...inFlight].filter((call) => call.registration.act === act),
    /**
     * Count one outcome toward the activation's quarantine (R-EXT-09, R-EXT-19). When it
     * quarantines, every registry attached to the activation withdraws it, and it is logged once.
     */
    count(act, failed) {
      if (!recordOutcome(act, failed)) return
      logger.warn(LOG.quarantined, act.namespace)
      retireCommitted(act)
      for (const registry of [...act.registries]) registry.activationQuarantined(act)
    },
    /**
     * Track a running call, so a withdrawal can abort it and it holds one in-flight slot. Returns
     * its untrack function. The record is the caller's (calls.js marks it `overdue`).
     */
    track(call) {
      inFlight.add(call)
      return () => inFlight.delete(call)
    },
    /**
     * The activation ended (its contributor was disabled, unloaded, reloaded or uninstalled): its
     * tools leave and its calls are withdrawn (R-EXT-04). activation.js retires its events.
     */
    activationEnded(act) {
      const held = everyReg().some((reg) => reg.act === act)
      removeWhere((reg) => reg.act === act)
      release(act)
      // One line per withdrawal (R-EXT-15): only the registry that held its tools writes it.
      if (held) logger.info(LOG.withdrawn, act.namespace)
    },
    /**
     * The activation was quarantined (R-EXT-09): its registrations stay in the table but are no
     * longer listed (`mine()` shows them `quarantined`), and its calls are aborted (a shadow's
     * drained). Its shadows stay on their stacks, no longer exposed: the next newest visible one, or
     * the built-in, is. `count` retires its events, once for all registries.
     */
    activationQuarantined(act) {
      let wasListed = false
      for (const reg of table.values()) {
        if (reg.act !== act) continue
        wasListed ||= reg.announced
        reg.announced = false
      }
      withdrawCalls((reg) => reg.act === act)
      if (wasListed) changed()
      reexposeAll()
    },
    /** Bind the registry's lifetime to the connector row's fiber (see `hostFiber`). */
    bindHost(fiber) { hostFiber = fiber },
    /**
     * Connector unload (EXT-ST-01 #10): later calls through a saved handle get `registry-closed`,
     * every running call is withdrawn, and the activations stay with their contributors.
     */
    close() {
      if (closed) return
      closed = true
      if (changeScheduled !== undefined) clearImmediate(changeScheduled)
      abortCalls(() => true, ABORT_REASON.withdrawn)
      for (const reg of everyReg()) reg.disposed = true
      table.clear()
      shadows.clear()
      lastExposed.clear()
      for (const act of attached) act.registries.delete(api)
      attached.clear()
      claims.clear()
    },
  })
  return api
}
