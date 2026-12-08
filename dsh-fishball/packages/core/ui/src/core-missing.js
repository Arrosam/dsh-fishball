/**
 * fishball-ui without core (requirements 1.41 Q-G2 = A: "fishball-ui without core logs
 * `fishball-core-missing` and changes nothing"). Dormant: fishball-ui has no patch of its own since
 * it became a component of core (2026-11-20) and ships only inside core's tarball, so no patch row
 * inserts this row and fishball-ui never runs without core. It stays exported as `./core-missing`
 * (the package's export map) until a decision removes it. Its one job would be the one line, once
 * per start of the row.
 * It is a package subpath row (`fishball-ui/core-missing`), not a path row, so DSH serves no
 * fishball-ui browser code for it: without core the DSH shows no Fishball UI at all.
 */
import { UI_SEAM } from 'fishball-shared/ui-seam'
import { UI_PLUGIN } from './constants.js'

export const name = UI_PLUGIN.coreMissingRow

export function apply(ctx) {
  ctx.logger(UI_PLUGIN.name).warn(UI_SEAM.coreMissing)
}
