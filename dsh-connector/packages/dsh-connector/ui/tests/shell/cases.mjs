/**
 * U-SHELL black-box cases (v3-tasks.md W3 U-SHELL; .runtime/reports/v3-w3-briefs.md "U-SHELL test
 * brief"): UIM-UC-01 (integration part), UIM-UC-04 (U-SHELL's parts: one Fishball sidebar entry, no
 * `sidebar.brand.*` slot, no answer control), UIM-EP-01, UIM-EP-02, UIM-DT-01 rows 3, 7, 7b, and
 * R-EMBED's U-SHELL row. Requirements R-UI-01/02/03/04/06/08/09/11/12, R-ARCH-02/04, R-HOST-06,
 * S4-Q1 A; design §4.1–§4.2; the K3 freeze of `dshInstanceChild` and `dshConnectorHandover`.
 *
 * Techniques, Use Cases first: UC (UIM-UC-01, UIM-UC-04: each flow is a test), EP (UIM-EP-01 by
 * service availability, UIM-EP-02 by main-page hostname), BVA (the hostname set's edges: the case
 * variant `LOCALHOST` and the 127/8 neighbour `127.0.0.2`; exactly one `instance-missing` line),
 * decision table (UIM-DT-01 rows 3, 7, 7b: each column of a row is an assertion) and state
 * transition (UIM-UC-01 E1: failed → Retry → ready, framed again; A1: language change → a new
 * admission). Since the integration rows' withdrawal (below) these techniques survive only in the
 * skipped rows' names.
 *
 * Levels: unit (the split's file layout, the slot names and V2 answer route the shipped code must not name,
 * the host half's constants).
 * The integration rows (a real host DSH per scenario with embed-UI linked and the K3 services faked)
 * are withdrawn (WITHDRAWN_BY.legacyHost, the user's decision 2026-12-08): they needed the legacy
 * host and dsh-instance, which lives in the dsh-fishball-instance repository. They stay listed as
 * skipped under their names. Marks, the latch and the records are U-MARKS',
 * U-ATTN's and U-RECORDS'. Amended for U-DRAW (requirements 1.34, 1.38 Q-U1, 1.41 Q-G3 / Q-G4, #77):
 * no records, the Retry link instead of the Retry button and route, connector-missing without a
 * local connector, and the services answer's connector / page flags; each changed row names its
 * requirement in a comment.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ownFiles, tokensOf, unitOf } from 'dsh-connector-test-helpers/static/tokens'
import { assertParams, contracts, member, serviceMembers, vocabulary } from '../../../tests/contract/k3-host-services/contracts.mjs'
import { FOLDER } from '../../../tests/contract/k3-host-services/constants.mjs'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { WITHDRAWN_BY, withdrawnRow } from 'dsh-connector-test-helpers/withdrawn'
import { JS_FILE, V3 } from 'dsh-connector-test-helpers/static/constants'
import { HOST_CONSTANTS, HOST_TRICK, LOOPBACK, PAGE_NAME, REFUSAL_TEXT, ROUTE_REFUSAL, SCENARIO, SERVICE, SLOT, SPLIT, V2_ANSWER_ROUTE } from './constants.mjs'

const clientDir = () => path.join(V3.embed.dir, ...SPLIT.clientDir)

/** Embed-UI's shipped JS files with their tokens. */
async function embedTokens() {
  const unit = await unitOf(V3.embed.name)
  assert.ok(unit, V3.embed.name + ' is not packed')
  // Not shipped code: the cases' own texts name the slots they forbid (see embed/cases.mjs unitTokens).
  return tokensOf(fs.realpathSync(V3.embed.dir), ownFiles(unit).filter((f) => JS_FILE.test(f) && !f.split('/').includes('tests')))
}

/** K3's literal vocabulary of a type, by a member path from a service (`dshInstanceChild.admit` → request → field). */
const k3 = () => contracts(FOLDER.hostServices)
const admitField = (field) => {
  const [request] = assertParams(member(serviceMembers(k3(), SERVICE.child), 'admit'), { params: 1 })
  return [...vocabulary(k3(), k3().m.members(request.type).get(field).type).literals].sort()
}
const admitErrorCodes = () => [...vocabulary(k3(), 'AdmitErrorCode').literals].sort()

export function registerUShellCases(sdk) {
  // ============================================================ UIM-UC-01: the user opens the hosted Fishball page
  withdrawnRow(sdk, 'UIM-UC-01', 'main 1', 'C + I + U: the hosted Fishball portal has a sidebar entry with no published URL', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-01', 'main 1 (portal)', 'the instance settings action selects the trusted main panel', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-01', 'main 2', "opening the hosted portal asks the locator for one admission and frames the child at the child's own origin", WITHDRAWN_BY.legacyHost)
  // #77, R-UI-03 amended: the window carries the child's state outside the frame; Retry is on the instance's own settings page.
  withdrawnRow(sdk, 'UIM-UC-01', 'main 3', 'the child state is drawn outside the frame; embed-UI draws no Retry button of its own (#77)', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-01', 'A1', 'the user changes the UI language → embed-UI asks for a new admission in that language', WITHDRAWN_BY.legacyHost)
  // #77, R-UI-03 amended: the Retry link opens the instance's settings page (pluginNavigation.openBundle); embed-UI never retries the child itself.
  withdrawnRow(sdk, 'UIM-UC-01', 'E1', 'the child is down → the status shows its code; the Retry link opens the instance settings page; embed-UI does not retry', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-01', 'E3', 'the host DSH opened as localhost → the frame is under localhost with the child\'s port', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-01', 'E4', 'the host DSH reached under a non-loopback name → no frame; "Open DSH at 127.0.0.1 to use Fishball"', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-01', 'post', 'no credential in the frame URL: neither the host\'s launch token nor its session cookie, and no token parameter', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-01', 'post', 'no ticket in any log line of the host DSH', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-01', 'post', 'embed-UI stores no secret: nothing it writes to page storage or cookies, and no file of the DSH home, holds a ticket or a host credential (R-UI-06)', WITHDRAWN_BY.legacyHost)

  // ============================================================ UIM-UC-04 (U-SHELL's parts): the one Fishball entry, no answer control
  withdrawnRow(sdk, 'UIM-UC-04', 'main 1', "C + I + U: the hosted sidebar entry leaves DSH's brand mark and name untouched (no sidebar.brand.* slot)", WITHDRAWN_BY.legacyHost)
  // Q-G4 = A (R-UI-12 amended, R-UI-13 withdrawn): embed-UI registers no ask_agent view and no record at all, so no answer control can exist.
  withdrawnRow(sdk, 'UIM-UC-04', 'main 2', 'embed-UI registers no tool.call.toolview and no conversation.chat.node entry (no records, no answer control; Q-G4)', WITHDRAWN_BY.legacyHost)
  caseTest(sdk, 'UIM-UC-04', 'main 2', "embed-UI's shipped code names no ask_agent answer route (the V2 Allow once / Reject path is gone; R-UI-12)", async () => {
    const hits = [...await embedTokens()].filter(([, t]) => t.strings.some((s) => s.includes(V2_ANSWER_ROUTE))).map(([file]) => file)
    assert.deepEqual(hits, [])
  })
  // Q-G4 = A: the former records rows (main 2 record row, main 3 answer, A1 records in C + U) are withdrawn; the row above covers their absence.
  // Re-baselined by entries by window (2026-11-21): no instance → no window here → no sidebar entry.
  withdrawnRow(sdk, 'UIM-UC-04', 'A1', 'C + U (no instance): no sidebar entry (no agent has a window here); the brand is unchanged', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'UIM-UC-04', 'A2', 'without embed-UI: no Fishball package registers anything in the host page, so S1 shows DSH\'s generic tool-call row', WITHDRAWN_BY.legacyHost)
  // UIM-UC-04 E1 (Fishball cannot decide → the card is in Fishball's own page only) is F-ASKCARD's: test/v3/fishball-core/asks/cases.mjs.
  caseTest(sdk, 'UIM-UC-04', 'post', "embed-UI's shipped code names no sidebar.brand.* slot", async () => {
    const hits = [...await embedTokens()].filter(([, t]) => t.strings.some((s) => SLOT.brand.includes(s))).map(([file]) => file)
    assert.deepEqual(hits, [])
  })
  for (const scenario of [SCENARIO.none, SCENARIO.child, SCENARIO.connector]) {
    withdrawnRow(sdk, 'UIM-UC-04', 'post', `no sidebar.brand.* registration with services "${scenario.label}"`, WITHDRAWN_BY.legacyHost)
  }

  // ============================================================ UIM-EP-01: what embed-UI registers by service availability
  // Q-U1 (requirements 1.38): with no service there is no local connector: one connector-missing error replaces instance-missing.
  withdrawnRow(sdk, 'UIM-EP-01', 1, 'no service → embed-UI registers nothing and logs exactly one connector-missing line, no instance-missing (Q-U1)', WITHDRAWN_BY.legacyHost)
  // Q-U1, R-UI-09 amended: an instance with no local connector → one error, nothing shown (the page, frame and card included).
  withdrawnRow(sdk, 'UIM-EP-01', 2, 'dshInstanceChild only → nothing drawn, no tools; one connector-missing line (Q-U1, R-UI-09)', WITHDRAWN_BY.legacyHost)
  // Re-baselined by entries by window (2026-11-21; was Q-G3's hint page): no instance → no entry and no Fishball page.
  withdrawnRow(sdk, 'UIM-EP-01', 3, 'connector services, no dshInstanceChild → no sidebar entry and no Fishball page; one instance-missing line', WITHDRAWN_BY.legacyHost)
  // Requirements 1.34: marks, Hand over, the fish light and the tools are covered by U-DRAW against the real UI backend.
  // #77: the ready window has no Retry button; Retry is on the instance's settings page.
  withdrawnRow(sdk, 'UIM-EP-01', 4, 'all services → the child frame, no Plugins card (V2 never deployed (U-WIRE)); no Retry button; no diagnostic', WITHDRAWN_BY.legacyHost)
  // Re-baselined by entries by window (2026-11-21): an older locator is "no instance": no entry, no page.
  withdrawnRow(sdk, 'UIM-EP-01', 5, 'an older locator (apiVersion 2) is treated as absent: no entry, no Fishball page, exactly one instance-missing line (K)', WITHDRAWN_BY.legacyHost)
  // Re-baselined by entries by window (2026-11-21): as #3, no entry and no page.
  withdrawnRow(sdk, 'UIM-EP-01', 6, 'the instance row disabled (no dshInstanceChild) with the connector services → as #3: no entry, no Fishball page, one instance-missing line', WITHDRAWN_BY.legacyHost)
  // Q-U1: the once-per-activation diagnostic is now connector-missing.
  withdrawnRow(sdk, 'UIM-EP-01', '1 (BVA)', 'opening the page twice in one process adds no second connector-missing line', WITHDRAWN_BY.legacyHost)

  // ============================================================ UIM-EP-02: main page hostname and the child frame
  for (const name of [PAGE_NAME.ipv4, PAGE_NAME.localhost, PAGE_NAME.ipv6, PAGE_NAME.upper]) {
    withdrawnRow(sdk, 'UIM-EP-02', name.row, `page opened as ${name.display} → the frame and its ticket use ${name.expected} with the child's port`, WITHDRAWN_BY.legacyHost)
  }
  for (const name of [PAGE_NAME.tunnel, PAGE_NAME.edge]) {
    withdrawnRow(sdk, 'UIM-EP-02', name.row, `page opened as ${name.display} → no frame; "${REFUSAL_TEXT}"; no ticket minted`, WITHDRAWN_BY.legacyHost)
  }

  // ============================================================ UIM-DT-01 rows 3, 7, 7b
  // Q-U1: U alone has no local connector: one connector-missing error replaces instance-missing.
  withdrawnRow(sdk, 'UIM-DT-01', 3, 'U alone: no page, marks, light or tools; connector-missing once (Q-U1)', WITHDRAWN_BY.legacyHost)
  // Q-U1, R-UI-09 amended: an instance with no local connector → one error and nothing shown; the child's page opens from the instance's settings page.
  withdrawnRow(sdk, 'UIM-DT-01', 7, 'I + U, remote target (no local connector): nothing drawn, no tools; connector-missing once (Q-U1, R-UI-09)', WITHDRAWN_BY.legacyHost)
  // Q-U1: a blank target means no local connector either, so embed-UI draws nothing; the target status is the instance's settings page's (R-UI-03 amended).
  withdrawnRow(sdk, 'UIM-DT-01', '7b', 'I + U, target blank (no local connector): nothing drawn; connector-missing once (Q-U1)', WITHDRAWN_BY.legacyHost)

  // ============================================================ R-EMBED's U-SHELL row, and the split's definition of done
  // Q-U1: with none it logs connector-missing; the one sidebar entry needs the connector (with the locator).
  withdrawnRow(sdk, 'R-EMBED', 'U-SHELL', 'the host row follows the services at runtime: with none it loads, draws nothing and logs one connector-missing; with the connector and the locator it draws the one sidebar entry, no brand override', WITHDRAWN_BY.legacyHost)
  // Q-G4 = A: client.records.js is gone from the split.
  caseTest(sdk, 'U-SHELL', 'split', 'the client is split into the flat parts client.shell.js, client.attention.js beside client.js (no folders); client.records.js and client.marks.js (DESIGN.md §28) are gone (Q-G4)', () => {
    const entries = fs.readdirSync(clientDir(), { withFileTypes: true })
    assert.deepEqual(entries.filter((e) => e.isDirectory()).map((e) => e.name), [], 'folders in ' + SPLIT.clientDir.join('/'))
    const names = entries.map((e) => e.name)
    for (const file of [SPLIT.entry, ...SPLIT.parts]) assert.ok(names.includes(file), 'missing ' + file)
    assert.ok(!names.includes(SPLIT.withdrawn), SPLIT.withdrawn + ' still exists')
    assert.ok(!names.includes(SPLIT.moved), SPLIT.moved + ' is still embed-UI\'s (DESIGN.md §28)')
  })
  caseTest(sdk, 'U-SHELL', 'split', "every file beside embed-UI's client entry is a chunk DSH serves (client.<name>.js)", () => {
    assert.deepEqual(fs.readdirSync(clientDir()).filter((f) => f !== SPLIT.entry && !SPLIT.chunk.test(f)), [])
  })
  caseTest(sdk, 'U-SHELL', 'split', 'every part is shipped in the embed-UI package', async () => {
    const files = ownFiles(await unitOf(V3.embed.name))
    for (const file of SPLIT.parts) assert.ok(files.includes([...SPLIT.clientDir, file].join('/')), 'not shipped: ' + file)
  })
  withdrawnRow(sdk, 'U-SHELL', 'O6', 'the status-line symlink keeps its name and target and still resolves to the instance\'s file', WITHDRAWN_BY.page)
  // V2 never deployed (U-WIRE): embed-UI has no Plugins card; model sync belongs to the instance.

  // ============================================================ the host half's constants equal the frozen contracts
  // Requirements 1.34: embed-UI follows dshConnectorUi (C-UI-BACKEND's UI_SERVICE), no longer dshConnectorHandover. Values are compared,
  // not member names, because the host half's own key names are not part of the contract.
  caseTest(sdk, 'U-SHELL', 'K3/K2', "the host half's restated service names and apiVersion equal K3's dshInstanceChild, C-UI-BACKEND's dshConnectorUi and K2's TOOLS_API; it names no dshConnectorHandover", async () => {
    const { SERVICE: own } = await import(pathToFileURL(HOST_CONSTANTS.file).href)
    const { TOOLS_API } = await import(pathToFileURL(HOST_CONSTANTS.tools).href)
    const { UI_SERVICE } = await import(pathToFileURL(HOST_CONSTANTS.ui).href)
    assert.ok(serviceMembers(k3(), SERVICE.child).get('apiVersion'), 'K3 declares ' + SERVICE.child)
    assert.equal(UI_SERVICE.name, SERVICE.ui)
    const names = Object.values(own)
    for (const name of [SERVICE.child, SERVICE.ui, TOOLS_API.service]) assert.ok(names.includes(name), 'the host half does not name ' + name)
    assert.ok(!names.includes(HOST_CONSTANTS.handoverService), 'the host half still names ' + HOST_CONSTANTS.handoverService)
    assert.equal(own.apiVersion, TOOLS_API.version)
    assert.deepEqual([...vocabulary(k3(), serviceMembers(k3(), SERVICE.child).get('apiVersion').type).literals], [String(own.apiVersion)], 'K3 apiVersion')
  })
  caseTest(sdk, 'U-SHELL', 'K3', "the host half's loopback names, admit views, langs and refusal codes equal K3's LoopbackHostname, AdmitView, AdmitLang and AdmitErrorCode", async () => {
    const { LOOPBACK: hostnames, ADMIT } = await import(pathToFileURL(HOST_CONSTANTS.file).href)
    assert.deepEqual([...hostnames.hostnames].sort(), admitField('hostname'))
    assert.deepEqual([...hostnames.hostnames].sort(), [...LOOPBACK].sort())
    assert.deepEqual([...ADMIT.views].sort(), admitField('view'))
    assert.deepEqual([...ADMIT.langs].sort(), admitField('lang'))
    assert.deepEqual(Object.values(ADMIT.code).sort(), admitErrorCodes())
  })

  // ============================================================ the host routes (relayed surface; design §4.2)
  // U-DRAW: availability is {connector, page} (no legacy flag: V2 never deployed (U-WIRE)); the handover and tools flags are gone; ui is {} without the connector.
  withdrawnRow(sdk, 'U-SHELL', 'routes', 'GET services answers which services are usable now, per UIM-EP-01 partition (connector ⇔ a v1 dshConnectorUi; page ⇔ a v1 locator; no handover or tools flag)', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'U-SHELL', 'routes', 'GET child/status re-serves the locator: {ok, status, target} with its state and code', WITHDRAWN_BY.legacyHost)
  // Q-U1: without a usable connector the child/* routes answer connector-missing; instance-missing is left for a connector without a usable locator.
  for (const [scenario, refusal] of [[SCENARIO.none, ROUTE_REFUSAL.connectorMissing], [SCENARIO.child, ROUTE_REFUSAL.connectorMissing], [SCENARIO.connector, ROUTE_REFUSAL.missing], [SCENARIO.older, ROUTE_REFUSAL.missing]]) {
    withdrawnRow(sdk, 'U-SHELL', 'routes', `${scenario.label}: every child/* route answers ${refusal.status} ${refusal.code}`, WITHDRAWN_BY.legacyHost)
  }
  for (const name of [PAGE_NAME.ipv4, PAGE_NAME.localhost, PAGE_NAME.ipv6, PAGE_NAME.upper]) {
    withdrawnRow(sdk, 'UIM-EP-02', name.row, `POST child/admit under ${name.display} → {ok, url} at ${name.expected} with the child's port; the locator got that hostname`, WITHDRAWN_BY.legacyHost)
  }
  for (const name of [PAGE_NAME.tunnel, PAGE_NAME.edge]) {
    withdrawnRow(sdk, 'UIM-EP-02', name.row, `POST child/admit under ${name.display} → 409 hostname-refused; the locator is not asked`, WITHDRAWN_BY.legacyHost)
  }
  for (const label of Object.keys(HOST_TRICK)) {
    withdrawnRow(sdk, 'UIM-EP-02', '4 (EP)', `a Host that names localhost only after parsing (${label}) → refused (409 hostname-refused, or DSH's own fence first); no ticket`, WITHDRAWN_BY.legacyHost)
  }
  for (const label of ['an extra hostname key', 'a missing lang', 'an unknown view', 'an unknown lang']) {
    withdrawnRow(sdk, 'U-SHELL', 'routes', `POST child/admit with ${label} → 400 invalid-request; no ticket`, WITHDRAWN_BY.legacyHost)
  }
  // #77, R-UI-03 amended: there is no child/retry route; the child stays failed until the instance's own Retry.
  withdrawnRow(sdk, 'UIM-UC-01', 'E1', 'POST child/admit while the child is down → 409 not-ready; there is no child/retry route; the locator is not retried', WITHDRAWN_BY.legacyHost)
  withdrawnRow(sdk, 'U-SHELL', 'routes', 'the routes are owner-only: without the owner\'s cookie, services and admit mint nothing', WITHDRAWN_BY.legacyHost)
  // Unchanged oracle; the scenario gained the connector (Q-U1) so the older locator is the only absent service.
  withdrawnRow(sdk, 'UIM-EP-01', 5, 'GET services with an older locator: page false, so the client registers no frame (apiVersion 2 is absent)', WITHDRAWN_BY.legacyHost)
}
