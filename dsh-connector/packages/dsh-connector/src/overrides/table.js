/**
 * The override table of one connector activation (docs/design/connector-tool-override "Ordering
 * and ownership"). It owns who may override, which overrides of a tool run and in what order, and
 * the owner's view; chain.js runs them.
 *
 * - Identity is the contribution service's (contrib/identity.js): the caller's loader entry
 *   package. One override per (namespace, tool): its id is `<namespace>:<tool>`.
 * - An override is live while it is not disposed, its owner fiber and that fiber's entry root are
 *   loading or active, and the table is open. It is bound to the calling fiber's effects, so an
 *   unloading plugin's overrides leave with it even if it never calls the disposer.
 * - Order is by namespace (code-point order), never by load order, so a reload or a different
 *   start order cannot reorder the hooks of a tool.
 * - `disabled()` is the owner's live list of disabled ids, read on every plan.
 */
import { ToolContributionError } from '../../tools/index.js'
import { contributorOf, isLive } from '../contrib/identity.js'
import { LABEL, LOG, OVERRIDE_ID, OVERRIDE_MODE, OVERRIDE_REFUSAL, OVERRIDE_STATE } from './constants.js'
import { defineOverride } from './definition.js'

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const idOf = (namespace, tool) => namespace + OVERRIDE_ID.separator + tool

/** The namespace and tool of a disabled id no live override holds (either null when unreadable). */
function partsOf(id) {
  const at = id.indexOf(OVERRIDE_ID.separator)
  return at < 0 ? { namespace: null, tool: null } : { namespace: id.slice(0, at), tool: id.slice(at + OVERRIDE_ID.separator.length) }
}

/**
 * @param deps.logger - `{info, warn}`
 * @param deps.disabled - `() => string[]`: the owner's disabled override ids, read live
 */
export function createOverrideTable({ logger, disabled }) {
  /** id → entry `{id, namespace, plugin, version, def, owner, root, disposed, logged}`. */
  const table = new Map()
  let closed = false
  /** The connector row's fiber once provided: an unloading row is closed before its effects run. */
  let hostFiber
  const isClosed = () => closed || (hostFiber !== undefined && !isLive(hostFiber))
  const isLiveEntry = (entry) => !isClosed() && !entry.disposed && isLive(entry.owner) && isLive(entry.root)
  // The settings read owns the field's shape (strings only, settings/index.js).
  const disabledIds = () => new Set(disabled())

  function refuse(code, who) {
    logger.info(LOG.refused, who?.namespace ?? LOG.unidentified, code)
    throw new ToolContributionError(code)
  }

  /**
   * `override(definition)` for the traced caller `ctx`. Returns the idempotent disposer.
   * @throws ToolContributionError an OVERRIDE_REFUSAL code
   */
  function register(ctx, definition) {
    if (isClosed()) refuse(OVERRIDE_REFUSAL.registryClosed)
    const who = contributorOf(ctx)
    if (who === undefined || !isLive(who.fiber) || !isLive(who.root)) refuse(OVERRIDE_REFUSAL.contributorUnidentified, who)
    let def
    try { def = defineOverride(definition) } catch (error) { refuse(error.code ?? OVERRIDE_REFUSAL.invalid, who) }
    const id = idOf(who.namespace, def.tool)
    const holder = table.get(id)
    // A holder that is no longer live (its fiber is gone) only waits for its disposer; it holds no id.
    if (holder !== undefined && isLiveEntry(holder)) refuse(OVERRIDE_REFUSAL.exists, who)
    if (holder !== undefined) holder.disposed = true
    const entry = { id, namespace: who.namespace, plugin: who.pkg, version: who.version, def, owner: who.fiber, root: who.root, disposed: false, logged: new Set() }
    const remove = () => {
      entry.disposed = true
      if (table.get(id) === entry) table.delete(id)
    }
    let unbind
    try { unbind = who.ctx.effect(() => remove, LABEL.override) } catch { refuse(OVERRIDE_REFUSAL.contributorUnidentified, who) }
    table.set(id, entry)
    logger.info(LOG.registered, id, def.mode)
    return () => {
      if (entry.disposed) return
      remove()
      unbind?.()
    }
  }

  /** Live overrides of `tool` in namespace order. */
  const liveOf = (tool) => [...table.values()].filter((entry) => entry.def.tool === tool && isLiveEntry(entry))
    .sort((a, b) => byCodePoint(a.namespace, b.namespace))

  /** Each live override of `tool` with its state, in namespace order. */
  function statesOf(tool, off = disabledIds()) {
    let replaced = false
    return liveOf(tool).map((entry) => {
      if (off.has(entry.id)) return { entry, state: OVERRIDE_STATE.disabled }
      if (entry.def.mode !== OVERRIDE_MODE.replace) return { entry, state: OVERRIDE_STATE.active }
      const state = replaced ? OVERRIDE_STATE.shadowed : OVERRIDE_STATE.active
      replaced = true
      return { entry, state }
    })
  }

  /**
   * What runs for one call of `tool`: the active wraps and the active replacement (or undefined),
   * each in namespace order; empty when nothing overrides it.
   * @returns `{wraps: entry[], replacement: entry | undefined, active: entry[]}`
   */
  function plan(tool) {
    const active = statesOf(tool).filter(({ state }) => state === OVERRIDE_STATE.active).map(({ entry }) => entry)
    return {
      active,
      wraps: active.filter((entry) => entry.def.mode === OVERRIDE_MODE.wrap),
      replacement: active.find((entry) => entry.def.mode === OVERRIDE_MODE.replace),
    }
  }

  /** The owner's view: every live override and every disabled id, sorted by tool, then namespace. */
  function list() {
    const off = disabledIds()
    const tools = new Set([...table.values()].map((entry) => entry.def.tool))
    const rows = [...tools].flatMap((tool) => statesOf(tool, off)).map(({ entry, state }) => Object.freeze({
      id: entry.id, namespace: entry.namespace, plugin: entry.plugin, version: entry.version, tool: entry.def.tool, mode: entry.def.mode, state,
    }))
    const held = new Set(rows.map((row) => row.id))
    for (const id of off) {
      if (!held.has(id)) rows.push(Object.freeze({ id, ...partsOf(id), plugin: null, version: null, mode: null, state: OVERRIDE_STATE.disabled }))
    }
    return Object.freeze(rows.sort((a, b) => byCodePoint(a.tool ?? '', b.tool ?? '') || byCodePoint(a.namespace ?? a.id, b.namespace ?? b.id)))
  }

  return Object.freeze({
    register,
    plan,
    list,
    bindHost(fiber) { hostFiber = fiber },
    close() {
      closed = true
      for (const entry of table.values()) entry.disposed = true
      table.clear()
    },
  })
}
