/**
 * What embed-UI and the connector's own marks part (client.marks.js, DESIGN.md §28) draw, owned
 * here (requirements 1.34: "connector当后端，embed UI当前端"): the
 * attention latch, the notify prompt, and the snapshot that joins them with the hand-over
 * service's marks and Hand over targets. Neither browser part keeps any of it.
 *
 * - **Latch** (design §13.6, D3 behaviour, owner moved to the connector by R-EXT-13 amended 1.34):
 *   0/1 with importance; a signal sets it, the window's opening clears it once, and it resets when
 *   embed-UI's contribution ends. No timer. C-WIRE-2 withdrew design §13.6's reset "on loss of the
 *   designated Fishball principal's connection" with the designated agent (the user's answer q5,
 *   2026-11-17: "Remove agentToken entirely").
 * - **Notice** (R-FN-01): the newest notify message, its importance and how many arrived since the
 *   user last clicked the prompt or opened the window. A newer notice replaces the text.
 * - **Snapshot**: `marks` is `managed()` as it is, so names always match it; `targets` is what the
 *   Hand over control lists (R-UI-10: enabled and paired, online or not, in `principals()` order);
 *   `light` is the fish's light, on for a set latch or a pending notice; `windows` is who gets a
 *   sidebar entry of their own (windows.js): an enabled, paired and online principal whose token
 *   entry a window source names, in `principals()` order, so the entries keep the settings order;
 *   `quickAccess` the online agents' quick access rows (quick-access.js `effective`) and `hosted`
 *   the hosted Fishball entry's `{show, url, name}` (`hostedSidebar`; null without a hosted entry).
 *   A sidebar row's `name` is the owner's Display name when set, else the agent's.
 *   `hosted.key` is its principal key (null while unpaired), so the shell can draw that agent's icon.
 * - **Icons** (amenities/taskboard/docs/project-icon.md): each principal's self-drawn icon, set by its
 *   own `identity.set` call, keyed by its principal key: `icons: {[principalKey]: {drawnIcon, iconColor,
 *   revision}}`. A lower revision than the stored one is refused `stale` and changes nothing; an equal
 *   one changes nothing. Two clears: a versioned clear `{drawnIcon: null, iconColor: null, revision}`
 *   (the board picked a built-in icon; its revision is above the cleared icon's) removes the icon and
 *   admits afterwards only an icon above its revision, so a replay of the cleared icon is stale; an
 *   unversioned null (the agent has no icon to report, e.g. its board detached) removes the icon and
 *   admits it again at the same revision, so a restart that republishes it recovers. The two states
 *   differ: "never set" admits anything, "cleared" keeps a floor. A disconnect or the end of embed-UI's
 *   contribution keeps them: the agent sends them again on its next connect, and a stale frame never wins.
 * - **Looks** (docs/design/connected-look): each principal's main session look, `appearances: {[principalKey]:
 *   {icon, color}}`, from the same call and so in the same frame as its icon. The icon's geometry is then drawn in
 *   the look's colour. A stale icon refuses the look with it; at an equal revision the look still changes. A call
 *   without a look comes from an older Fishball: it removes the look, and the icon's own colour counts again.
 * - Unpairing drops a principal's icon, revision floor and look (`prune`); nothing could ever update them again.
 * Nothing here is stored: the latch, the notice, the icons and the looks are in memory, as V2's latch was (D3).
 */
import { LATCH, UI_CODE, UI_ICON } from './constants.js'
import { isClear } from './icon.js'

const freezeAll = (rows) => Object.freeze(rows.map((row) => Object.freeze(row)))
/** The clear latch: count 0, not important. Frozen, so every clear shares it. */
const CLEARED = Object.freeze({ count: LATCH.clear, important: false })
/** `setIdentity`'s two answers. */
const IDENTITY_SET = Object.freeze({ ok: true })
const IDENTITY_STALE = Object.freeze({ ok: false, code: UI_CODE.stale })

/**
 * @param {object} deps
 * @param deps.handover - K3 `DshConnectorHandover` (`managed`, `principals`)
 * @param deps.pairs - K1 `PairStore` (`byPrincipal`): a principal's token entry, which window sources
 *   name. Optional: a backend built without one (a world that draws marks only) resolves no entry,
 *   so it lists no window and keeps every other field as before.
 * @param deps.windows - the window offers (windows.js `claims`)
 * @param deps.changed - called after every change of the latch or the notice
 */
export function createUiState({ handover, pairs, windows, quickAccess, changed }) {
  let latch = CLEARED
  let notice = null
  /** principal key → its frozen icon `{drawnIcon, iconColor, revision}` (the module header's Icons). */
  const icons = new Map()
  /** principal key → the lowest revision admitted while it has no icon (set by a clear; absent: never set). */
  const floors = new Map()
  /** principal key → its frozen look `{icon, color}` (the module header's Looks). */
  const appearances = new Map()
  /**
   * Applies an already whitelisted `icon` (icon.js) or null to `principalKey` (the module header's Icons).
   * `recoloured`: the icon's own colour starts or stops counting, so an equal revision is stored again.
   * @returns whether the stored icon changed, or undefined for a stale one, which changes nothing.
   */
  function placeIcon(principalKey, icon, recoloured) {
    const stored = icons.get(principalKey)
    const floor = stored?.revision ?? floors.get(principalKey)
    const remove = (nextFloor) => {
      floors.set(principalKey, nextFloor)
      return icons.delete(principalKey)
    }
    // Unversioned: the cleared icon's own revision stays admissible (restart recovery), an older one is stale.
    if (icon === null) return stored !== undefined && remove(stored.revision)
    if (isClear(icon)) {
      // A clear takes the revision after the icon it clears, so one at or below the stored icon is a stale frame.
      if (stored !== undefined ? icon.revision <= stored.revision : floor !== undefined && icon.revision + UI_ICON.revision.step < floor) return undefined
      return remove(icon.revision + UI_ICON.revision.step)
    }
    if (floor !== undefined && icon.revision < floor) return undefined
    if (stored !== undefined && icon.revision === stored.revision && !recoloured) return false
    floors.delete(principalKey)
    icons.set(principalKey, Object.freeze({ drawnIcon: structuredClone(icon.drawnIcon), iconColor: icon.iconColor, revision: icon.revision }))
    return true
  }
  /** Applies a change. It publishes only if something changed, so a no-op sends no frame. */
  function update(nextLatch, nextNotice) {
    const same = nextLatch.count === latch.count && nextLatch.important === latch.important && nextNotice === notice
    latch = nextLatch
    notice = nextNotice
    if (!same) changed()
  }
  /** Clears the latch and the prompt. */
  const clearAll = () => update(CLEARED, null)
  const attention = () => Object.freeze({ ...latch })

  return Object.freeze({
    /** `attention.signal` (§13.6): count = 1, important ||= important. Stateless: nothing is replayed. */
    signal(important) {
      update(Object.freeze({ count: LATCH.set, important: latch.important || important }), notice)
    },
    /** `attention.state` (§13.6): read-only. */
    attention,
    /** `notify` (R-FN-01): the new text replaces the old; the count goes on until a dismiss or an open. */
    notify(message, important) {
      update(latch, Object.freeze({ message, important, count: (notice?.count ?? 0) + 1 }))
    },
    /** The user clicked the prompt: it goes; the latch is the window's to clear. */
    dismiss() { update(latch, null) },
    /** The window opened: the latch is cleared once (§13.6) and the prompt goes (R-FN-01). */
    opened: clearAll,
    /** Embed-UI's contribution ended (its unload): nothing it showed survives it (§13.6). */
    reset: clearAll,
    /**
     * `identity.set` for the caller `principalKey`: its checked `icon` or null (the module header's Icons) and its
     * checked `look` (icon.js `appearanceOf`), null when it sent none (Looks). Both apply, or neither.
     * @returns `{ok: true}` or `{ok: false, code: UI_CODE.stale}`
     */
    setIdentity(principalKey, icon, look) {
      const known = appearances.get(principalKey) ?? null
      const redrawn = placeIcon(principalKey, icon, (known === null) !== (look === null))
      if (redrawn === undefined) return IDENTITY_STALE
      if (look === null) appearances.delete(principalKey)
      else appearances.set(principalKey, look)
      if (redrawn || known?.icon !== look?.icon || known?.color !== look?.color) changed()
      return IDENTITY_SET
    },
    /** Forgets every principal that is no longer paired (the module header). It publishes nothing: its caller does. */
    prune() {
      if (pairs === undefined) return
      for (const held of [icons, floors, appearances]) {
        for (const principalKey of held.keys()) if (pairs.byPrincipal(principalKey) === undefined) held.delete(principalKey)
      }
    },
    snapshot() {
      const marks = freezeAll(handover.managed().map(({ sessionId, principal }) => ({ sessionId, principal: Object.freeze({ key: principal.key, name: principal.name, id: principal.id }) })))
      const listed = handover.principals().filter((row) => row.enabled && row.paired)
      const targets = freezeAll(listed.map(({ key, name, id, online }) => ({ key, name, id, online })))
      const hasWindow = (row) => row.online && windows.claims(pairs?.byPrincipal(row.key)?.entryKey)
      // A sidebar button shows the owner's Display name when set (quick-access.js `displayName`);
      // `targets` (the Hand over menus) and `marks` keep the agent's own name.
      const sidebarName = (key, name) => quickAccess?.displayName?.(key) ?? name
      const windowRows = freezeAll(listed.filter(hasWindow).map(({ key, name, id }) => ({ key, name: sidebarName(key, name), id })))
      // `hostedSidebar` is optional: a quick access port without it (a world that draws rows only)
      // states no `hosted`, which the shell reads as shown with the local default.
      const hosted = quickAccess?.hostedSidebar?.()
      const accessRows = quickAccess === undefined ? {} : {
        quickAccess: freezeAll(targets.flatMap(({ key, name, id, online }) => {
          const url = online ? quickAccess.effective(key) : undefined
          return url === undefined ? [] : [{ key, name: sidebarName(key, name), id, url }]
        })),
        ...(hosted === undefined ? {} : { hosted: hosted === null ? null : Object.freeze({ show: hosted.show, url: hosted.url, name: hosted.name ?? null, key: hosted.key ?? null }) }),
      }
      const light = Object.freeze({ on: latch.count === LATCH.set || notice !== null, important: latch.important || notice?.important === true })
      return Object.freeze({ marks, targets, windows: windowRows, ...accessRows, attention: attention(), notice, light, icons: Object.freeze(Object.fromEntries(icons)), appearances: Object.freeze(Object.fromEntries(appearances)) })
    },
  })
}
