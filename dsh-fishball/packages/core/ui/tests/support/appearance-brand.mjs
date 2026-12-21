/**
 * The sidebar brand with core's settings form and main's drawing candidate (main-session appearance, 2026-12-21):
 * fishball-ui's real client in the scripted shell (./brand-shell.mjs). Core's config form `fishball-core` is the
 * scripted page's ConfigForm (`world.serve` / `world.unserve`, a live notification); the candidate is the strip
 * frame's `mainIcon`. Observations are the requirement's hooks only.
 */
import { findAll } from 'fishball-test-helpers/react-shim'
import { BRAND_FIXTURE, DSH_MARK } from './brand.mjs'
import { FISH_EYE, HOOK, NS } from '../main-appearance/constants.mjs'

/** A strip frame with `mainIcon` (absent when undefined) and any extra fields (e.g. a legacy brandStyle). */
export const stripOf = (mainIcon, extra = {}) => ({ on: true, ...extra, ...(mainIcon === undefined ? {} : { mainIcon }) })

/** Core's settings value served (a live form notification); `undefined` withdraws the namespace. */
export async function configure(p, settings) {
  if (settings === undefined) p.world.unserve(NS)
  else p.world.serve(NS, settings)
  await p.settle()
}

/**
 * The brand made ready: core's settings (`settings`, unserved when undefined), the asks topic with `cards` open cards,
 * the strip frame with `mainIcon` (absent when undefined; `strip` extra fields), then DSH's sessions list as once
 * loaded, so the brand has its full state.
 */
export async function shown(p, { settings, mainIcon, cards = 0, strip = {} } = {}) {
  if (settings !== undefined) await configure(p, settings)
  await p.deliver('asks', { managerSessionId: BRAND_FIXTURE.manager, cards: Array.from({ length: cards }, () => ({ state: 'open' })) })
  await p.deliver('strip', stripOf(mainIcon, strip))
  await p.setSessions({ phase: 'ready', byId: { [BRAND_FIXTURE.manager]: { id: BRAND_FIXTURE.manager, running: false, blank: false } } })
}

export const markNodes = (p) => (p.markRoot() ? findAll([p.markRoot()], () => true) : [])
const lower = (v) => (v === undefined || v === null ? v : String(v).toLowerCase())

/** What the mark and name show, by the requirement's hooks. */
export function brandLook(p) {
  const mark = p.markRoot()
  const nodes = markNodes(p)
  const tiles = nodes.filter((n) => n.props[HOOK.tile] !== undefined && n.props[HOOK.tile] !== false)
  const inTile = tiles.length ? findAll(tiles, () => true) : []
  return {
    art: mark?.props[HOOK.art],
    accent: mark?.props[HOOK.accent],
    revision: mark?.props[HOOK.revision],
    theme: mark?.props[HOOK.theme],
    markVar: lower(mark?.props.style?.[HOOK.accentVar]),
    nameVar: lower(p.nameRoot()?.props.style?.[HOOK.accentVar]),
    tiles: tiles.length,
    /** The svg sizes inside the tile ([width, height] strings). */
    glyphs: inTile.filter((n) => n.tag === 'svg').map((n) => [String(n.props.width), String(n.props.height)]),
    /** The svg inside the tile (its viewBox), for a drawing. */
    viewBoxes: inTile.filter((n) => n.tag === 'svg').map((n) => n.props.viewBox),
    fishLogos: nodes.filter((n) => n.props['data-primitive'] === DSH_MARK.primitive).length,
    /** Fill of every fish-eye path in the mark. */
    eyes: nodes.filter((n) => n.tag === 'path' && n.props.d === FISH_EYE).map((n) => lower(n.props.fill)),
  }
}
