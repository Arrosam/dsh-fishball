/**
 * The child reports Fishball's port and Exposed URL (README "Fishball port and Exposed URL";
 * IMPLEMENTATION.md "Instance"): the child-side row reads core's settings `fishball-core`
 * `exposure.port` / `exposure.url` through `settings.describe()` and its update events, and sends
 * `{op: 'report', port, exposedUrl}` on the `child-exposure` channel of every new wire and at every
 * change. '' or an absent setting is null (the local default, an automatic port).
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | XR-EP-01 ×3 | EP over core's settings | both set / none / port only with url '' | one report on the new wire with those values, absent and '' as null |
 * | XR-ST-02 | ST over wires | wire 1, lost, wire 2 | each new wire gets its own report of the current values |
 * | XR-ST-03 ×2 | ST × EP over the event | change, then the document or volatile update event | a second report with the new values on the same wire |
 * | XR-ST-04 | ST | changes before any wire | nothing to send; the first wire's report carries the latest values |
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { until } from '@dsh-instance/test-helpers/wait'
import { CHANNEL, PORT, SETTINGS_EVENTS, URLS } from './constants.mjs'
import { childWorld } from './world.mjs'

const report = (port, exposedUrl) => ({ op: CHANNEL.op.report, port, exposedUrl })
/** Wait for `count` requests on one wire, then compare them all. */
async function expectAsked(asked, expected) {
  await until(() => asked.length >= expected.length)
  assert.deepEqual(asked, expected)
}

const SETTINGS = Object.freeze([
  ['both set', { port: PORT.fixed, url: URLS.withPort }, report(PORT.fixed, URLS.withPort)],
  ['none', {}, report(null, null)],
  ["port only, url ''", { port: PORT.min, url: '' }, report(PORT.min, null)],
])

eachSdk((sdk) => {
  for (const [part, core, expected] of SETTINGS) {
    caseTest(sdk, 'XR-EP-01', part, `core's settings ${JSON.stringify(core)} → one report ${JSON.stringify(expected)} on the new wire`, async (t) => {
      const child = await childWorld(t, sdk, { core })
      await expectAsked(child.connect().asked, [expected])
    })
  }

  caseTest(sdk, 'XR-ST-02', 'every wire', 'a lost wire and a new one: the new wire gets its own report of the current values', async (t) => {
    const child = await childWorld(t, sdk, { core: { port: PORT.fixed } })
    const first = child.connect()
    await expectAsked(first.asked, [report(PORT.fixed, null)])
    first.wire.lose()
    await expectAsked(child.connect().asked, [report(PORT.fixed, null)])
  })

  for (const event of Object.values(SETTINGS_EVENTS)) {
    caseTest(sdk, 'XR-ST-03', event, `a change followed by ${event} sends the new values on the current wire`, async (t) => {
      const child = await childWorld(t, sdk)
      const { asked } = child.connect()
      await expectAsked(asked, [report(null, null)])
      child.change({ port: PORT.max, url: URLS.plain }, event)
      await expectAsked(asked, [report(null, null), report(PORT.max, URLS.plain)])
    })
  }

  caseTest(sdk, 'XR-ST-04', 'before a wire', 'changes before any wire send nothing; the first wire reports the latest values', async (t) => {
    const child = await childWorld(t, sdk)
    child.change({ port: PORT.min }, SETTINGS_EVENTS.document)
    child.change({ port: PORT.fixed, url: URLS.loopback[0] }, SETTINGS_EVENTS.volatile)
    await expectAsked(child.connect().asked, [report(PORT.fixed, URLS.loopback[0])])
  })
})
