/**
 * CHILD-PLUGINS page rows: DESIGN.md §28, R2–R5. In an instance-run child (the instance's child-side row
 * `dsh-instance-child` is in a launch overlay) fishball-core's patch runs fishball-ui's
 * fishball-child-plugins row, whose client hides DSH's own install entries on the Plugins page and shows
 * a notice; standalone it does not run and DSH's page is unchanged. R1 (which row runs, by mode) is
 * fishball-core's own (packages/core/tests/child-plugins); here the mode only decides whether the row's
 * client is on the page, as DSH would serve it.
 *
 * Requirements (the only source of the expected outcomes):
 * - R2 instance-run, DSH's Plugins page: Add plugin and its "Choose how to add a plugin" menu anchor
 *      hidden; the Discover tab and its panel hidden; every Uninstall and Update on a bundle page hidden;
 *      nothing on the Host refuses an install.
 * - R3 Discover the only extra tab: the tab bar hidden, except while Discover is selected (Installed
 *      stays reachable). Another contributed tab present: only Discover hides.
 * - R4 a notice at the top of the Plugins page toolbar, en / zh word for word, following the active
 *      UI language.
 * - R5 the hiding follows DSH's own words in the active language (switching keeps controls hidden).
 *
 * Areas: ./install.mjs (R2), ./tabs.mjs (R3), ./language.mjs (R4, R5); shared steps in ./fixture.mjs. Each
 * mode is composed once per suite (ModeFixtureHelper); every case draws on a fresh child page.
 *
 * Level: integration, offline (./subject.mjs): DSH's dsh-app-boot composes core's patch with the launch
 * overlays and DSH's loader resolves the row; the row's public client runs in the scripted page after
 * DSH's real locale runtime and Plugins / Discover dictionaries; its sheets lie over a DOM drawn like
 * PluginManagerPage in headless Chromium. "Hidden" means Chromium's checkVisibility() is false.
 *
 * | Case | Req | Technique | Input / state | Expected |
 * |---|---|---|---|---|
 * | CP-R2-01…03 | R2 | EP, ST | instance-run, en, Installed: loaded; not loaded (Add plugin disabled); menu anchor aria-expanded=true | Add plugin group, button, menu anchor hidden; Refresh, title, toolbar visible |
 * | CP-R2-04 | R2 | EP, 5 values | bundle page: plain, scoped, quotes+backslash, CJK, not removable | Uninstall, Update hidden; crumb, title, switch, contributed action visible |
 * | CP-R2-05 | R2 | EP (control) | standalone (the row off), same DOM | every control visible, no notice |
 * | CP-R2-06 | R2 | EP | Host rows of plugin management, instance-run vs DSH alone | unchanged; the row's Node half reads no Host service |
 * | CP-R2-07 | R2 | DT, 2 rows × 6 | mode {instance-run, standalone} (a row each) × page {head Update; + Update to; + Versions list} × busy {no, yes} | instance-run: every Update hidden; standalone: all visible; kept controls visible |
 * | (CP-R2-08) | R2 | EP × language | full page in zh, ja, en → zh | asserted by CP-R5-01, -04, -02 (the full bundle page in each) |
 * | CP-R2-09 | R2 | BVA (look-alike) | contributed detail action reading "Update notes" (text) | visible; DSH's Update buttons hidden |
 * | CP-R3-01 | R3 | DT 1 | [Discover], Installed selected | bar hidden, Installed panel visible |
 * | CP-R3-02 | R3 | DT 2 | [Discover], Discover selected | bar and Installed visible; Discover tab and panel hidden |
 * | CP-R3-03…07 | R3 | DT 3–6, BVA (one row, 5 states) | [Discover, other] on Installed / other / Discover; Discover last; three extra tabs | bar, Installed, others visible; only Discover hides |
 * | CP-R3-08 | R3 | DT 7 | [other] alone | bar and every tab visible |
 * | CP-R3-09 | R3 | BVA (look-alike id), 2 rows | '…-discover' alone, and beside Discover | look-alike and bar visible |
 * | CP-R3-10 | R3 | ST | [Discover]: Installed → Discover → Installed | bar hidden → visible → hidden |
 * | (CP-R4-01) | R4 | EP | en | the en notice once: the first state of CP-R4-03 |
 * | CP-R4-02 | R4 | EP | zh from the start | the zh notice, no en |
 * | CP-R4-03 | R4 | EP, ST | en, then → zh → en | the en notice once, then it follows each switch |
 * | CP-R4-04 | R4 | EP | ja (DSH's fallback ends in en) | the en notice, no zh |
 * | CP-R5-01 | R5 | EP | zh from the start | R2 controls hidden in zh markup |
 * | CP-R5-02 | R5 | ST | en → zh | hidden after the redraw |
 * | CP-R5-03 | R5 | ST | zh → en | hidden |
 * | CP-R5-04 | R5 | EP | ja | hidden; [Discover] on Installed: bar hidden |
 *
 * Not ported: CP-R2-09 "aria-label" (an accepted limit registered as a todo: a contributed button whose
 * aria-label starts with DSH's words hides too, DESIGN §28 "hidden by DSH's words") and CP-R4-05 (a todo:
 * the notice's place in the toolbar is not specified observably).
 */
import { childPluginSuite } from './fixture.mjs'
import { registerInstallCases } from './install.mjs'
import { registerLanguageCases } from './language.mjs'
import { registerTabCases } from './tabs.mjs'

export function registerChildPluginPageCases() {
  const suite = childPluginSuite()
  registerInstallCases(suite)
  registerTabCases(suite)
  registerLanguageCases(suite)
}
