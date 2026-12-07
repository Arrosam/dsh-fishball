/**
 * R-SEC-02 / R10 leak sweep (FLS-EP-03): where any planted value appears. The sweep itself is
 * dsh-test-support's `./leaks` (`leakHits`; this file had a copy of it); only which temp
 * HOME the link-save world may sweep is decided here.
 */
import path from 'node:path'
import { canonicalTmp } from 'fishball-test-helpers/dsh-host'

export { leakHits } from 'dsh-test-support/leaks'

/** The temp HOME to sweep as well, only when it is a dedicated folder below the canonical temp dir (the runner's). */
export function sweepableHome() {
  const home = process.env.HOME
  const base = canonicalTmp()
  return home !== undefined && home.startsWith(base + path.sep) ? [home] : []
}
