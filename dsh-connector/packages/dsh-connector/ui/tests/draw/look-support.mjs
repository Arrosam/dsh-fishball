/** What the look rows share (look-draw.test.mjs, look-first-cases.mjs): the hooks, a drawing look, and what one seat draws. */
import assert from 'node:assert/strict'
import { LOOK, accentOf, lookOf } from '../../../tests/ui/appearance-support.mjs'
import { glyphNodes, hasFish, iconOf, json } from './drawn-icon-support.mjs'
import { attrOf } from './world.mjs'

export const HOOK = Object.freeze({ look: 'data-fishball-agent-look', accent: 'data-fishball-agent-accent', legacy: 'data-fishball-drawn-icon', dot: 'data-fishball-dot', wag: 'fb-wag' })
export const drawnLook = (color, revision = 1, d = undefined) => ({ icon: iconOf({ iconColor: null, revision }, d), appearance: lookOf(LOOK.drawing, color) })

/** Waits until `nodes()` draws exactly `look` ({icon, color}): one tile, its hooks, its glyph. Null: the plain fish and no look hook. */
export async function shows(page, nodes, look, what) {
  const tiles = () => nodes().filter((n) => n.props?.[HOOK.look] !== undefined)
  const read = () => tiles().map((n) => [attrOf(n, HOOK.look), attrOf(n, HOOK.accent)])
  const want = look ? [[look.icon, accentOf(look.color)]] : []
  const glyphRight = () => (look?.icon ?? 'fishball') === 'fishball' ? hasFish(nodes()) && !glyphNodes(nodes()).length : !hasFish(nodes()) && Boolean(glyphNodes(nodes()).length) === (look.icon === LOOK.drawing)
  assert.ok(await page.waitFor(() => json(read()) === json(want) && glyphRight()), `${what}: want ${json(want)}, got ${json(read())}, fish ${hasFish(nodes())}, drawing ${glyphNodes(nodes()).length}`)
  return tiles()[0]
}
