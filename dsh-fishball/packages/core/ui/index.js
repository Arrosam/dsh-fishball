/**
 * fishball-ui's Node row (requirements 1.38 Q-N2; R-FB-14). fishball-ui has no patch of its own: it
 * ships inside core's tarball and core's `cordis.patch.yml` inserts this row. It serves the
 * sidebar's DSH targets and their pairing status from core's status service (src/status/route.js).
 * Its browser half is client.js. It reads core only through published routes and services by the
 * names in `fishball-shared`, never through an import (Q-G2), and binds core's instance through
 * `FISHBALL_HOST`, the one host contract every Fishball row shares. It depends on no DSH-side package
 * (R-ARCH-10). fishball-page's `api/fishball/session` is core's own route (fishball-core
 * `src/session/route.js`, since I-HOST), in a hosted child and a standalone DSH alike.
 */
import { FISHBALL_HOST, followInstance } from 'fishball-shared/instance-follower'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { UI_PLUGIN } from './src/constants.js'
import { registerStripRoute, stripTopic } from './src/status/route.js'

export const name = UI_PLUGIN.name
/** The routes need DSH's connection channel (its owner-only exact Fetch routes). */
export const inject = ['connection']

export function apply(ctx) {
  ctx.effect(() => registerStripRoute(ctx), UI_PLUGIN.name + ': targets route')
  // The page reads the strip view as a topic of core's one page stream (SEAM_PAGE_STREAM).
  followInstance(ctx, FISHBALL_HOST, (bound) => bound[SEAM_PAGE_STREAM.member].register(SEAM_PAGE_STREAM.topic.strip, stripTopic(ctx)))
}
