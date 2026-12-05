/**
 * The host keeps every report for the next launch (README "Fishball port and Exposed URL"): a
 * `{op: 'report', port, exposedUrl}` on the `child-exposure` channel is always answered `{ok: true}`
 * and kept with each value checked on its own; an invalid one counts as unset (null). Port: an
 * integer 1024–65535. Exposed URL: core's rule (https, or http only on localhost / 127.0.0.1 /
 * [::1]; no user or password; no ? or #). The runtime keeps it privately in
 * <home>/fishball/runtime/exposure.json `{format: 1, port, exposedUrl}`.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | XK-DT-01 ×5 | DT + BVA (both valid) | port 1024 / 65535 / null × URL https / https with port / loopback http / null | {ok: true}; kept as sent |
 * | XK-DT-02 ×4 | DT + BVA (port invalid) | 1023 / 65536 / 8080.5 / '8080', with a valid URL | {ok: true}; port null, URL kept |
 * | XK-DT-03 ×8 | DT + EP (URL invalid) | ftp / http off loopback / relative / user / user:password / ? / # / not text, with a valid port | {ok: true}; port kept, URL null |
 * | XK-DT-04 | DT | both invalid | {ok: true}; both null |
 * | XK-ST-05 | ST | a valid report, then a newer one | the newer one is kept last |
 * | XK-EP-06 | EP (persistence) | the runtime keeps two exposures in turn | exposure.json is private and holds the latest {format: 1, port, exposedUrl} |
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { modeOf } from '@dsh-instance/test-helpers/scratch'
import { MODULE } from '../support/constants.mjs'
import { importInstance } from '../support/instance.mjs'
import { CHANNEL, KEPT, PORT, URLS } from './constants.mjs'
import { ask, homeOf, hostWorld } from './world.mjs'

const exposure = (port, exposedUrl) => ({ port, exposedUrl })
/** [case id, part, reported, kept]. */
const REPORTS = Object.freeze([
  ...[
    ['min port, https', exposure(PORT.min, URLS.plain)],
    ['max port, no URL', exposure(PORT.max, null)],
    ['no port, loopback http', exposure(null, URLS.loopback[0])],
    ['no port, no URL', exposure(null, null)],
    ['port, https with port and path', exposure(PORT.fixed, URLS.withPort)],
  ].map(([part, value]) => ['XK-DT-01', part, value, value]),
  ...[PORT.belowMin, PORT.aboveMax, PORT.fraction, PORT.asText]
    .map((port) => ['XK-DT-02', 'port ' + JSON.stringify(port), exposure(port, URLS.plain), exposure(null, URLS.plain)]),
  ...Object.entries(URLS.refused)
    .map(([kind, url]) => ['XK-DT-03', 'URL ' + kind, exposure(PORT.fixed, url), exposure(PORT.fixed, null)]),
  ['XK-DT-04', 'both invalid', exposure(PORT.aboveMax, URLS.refused.user), exposure(null, null)],
])
/** One report on the ready host's newest wire, played from the child's end. */
const reportOn = (host, value) => ask(host.wire().child, { op: CHANNEL.op.report, ...value })

eachSdk((sdk) => {
  for (const [id, part, reported, kept] of REPORTS) {
    caseTest(sdk, id, part, `report ${JSON.stringify(reported)} → {ok: true}, kept ${JSON.stringify(kept)}`, async (t) => {
      const host = await hostWorld(t, sdk)
      assert.deepEqual(await reportOn(host, reported), CHANNEL.ok)
      assert.deepEqual(host.ctl.saved, [kept])
    })
  }

  caseTest(sdk, 'XK-ST-05', 'newer report', 'a newer report is kept after the earlier one', async (t) => {
    const host = await hostWorld(t, sdk)
    const values = [exposure(PORT.min, URLS.plain), exposure(null, null)]
    for (const value of values) assert.deepEqual(await reportOn(host, value), CHANNEL.ok)
    assert.deepEqual(host.ctl.saved, values)
  })

  caseTest(sdk, 'XK-EP-06', 'exposure.json', 'the runtime keeps the latest exposure privately in <home>/fishball/runtime/exposure.json {format: 1, port, exposedUrl}', async (t) => {
    const home = homeOf(t)
    // A report only comes from a running child, so its runtime root exists (laid out as a start does).
    const { prepareLayout } = await importInstance(sdk, MODULE.files)
    await prepareLayout(home)
    const { createNativeRuntime } = await importInstance(sdk, MODULE.runtime)
    const runtime = createNativeRuntime({ mainHome: home })
    const file = path.join(home, ...KEPT.dirs, KEPT.file)
    for (const value of [exposure(PORT.fixed, URLS.withPort), exposure(PORT.max, null)]) {
      await runtime.saveExposure(value)
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { format: KEPT.format, ...value })
      assert.equal(modeOf(file), KEPT.mode)
    }
  })
})
