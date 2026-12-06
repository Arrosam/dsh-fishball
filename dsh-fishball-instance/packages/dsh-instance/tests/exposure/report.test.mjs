/**
 * The child reports Fishball's Exposed URL (README "Fishball port and Exposed URL"; IMPLEMENTATION.md
 * "Instance"): the child-side row reads core's setting `fishball-core` `exposure.url` through
 * `settings.describe()` and its update events, and sends `{op: 'report', exposedUrl}` on the
 * `child-exposure` channel of every new wire and at every change. '' or an absent setting is null
 * (the local default). The Fishball port is the instance's own setting, so a leftover
 * `exposure.port` in core's row is never reported.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | XR-EP-01 ×3 | EP over core's settings | url set / none / url '' beside a leftover port | one report {exposedUrl} on the new wire, absent and '' as null, no port |
 * | XR-ST-02 | ST over wires | wire 1, lost, wire 2 | each new wire gets its own report of the current value |
 * | XR-ST-03 ×2 | ST × EP over the event | change, then the document or volatile update event | a second report with the new value on the same wire |
 * | XR-ST-04 | ST | changes before any wire | nothing to send; the first wire's report carries the latest value |
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { until } from '@dsh-instance/test-helpers/wait'
import { CHANNEL, PORT, SETTINGS_EVENTS, URLS } from './constants.mjs'
import { childWorld } from './world.mjs'

const report = (exposedUrl) => ({ op: CHANNEL.op.report, exposedUrl })
/** Wait for `count` requests on one wire, then compare them all. */
async function expectAsked(asked, expected) {
  await until(() => asked.length >= expected.length)
  assert.deepEqual(asked, expected)
}

const SETTINGS = Object.freeze([
  ['url set', { url: URLS.withPort }, report(URLS.withPort)],
  ['none', {}, report(null)],
  ["url '', a leftover port", { port: PORT.min, url: '' }, report(null)],
])

eachSdk((sdk) => {
  for (const [part, core, expected] of SETTINGS) {
    caseTest(sdk, 'XR-EP-01', part, `core's settings ${JSON.stringify(core)} → one report ${JSON.stringify(expected)} on the new wire`, async (t) => {
      const child = await childWorld(t, sdk, { core })
      await expectAsked(child.connect().asked, [expected])
    })
  }

  caseTest(sdk, 'XR-ST-02', 'every wire', 'a lost wire and a new one: the new wire gets its own report of the current value', async (t) => {
    const child = await childWorld(t, sdk, { core: { url: URLS.plain } })
    const first = child.connect()
    await expectAsked(first.asked, [report(URLS.plain)])
    first.wire.lose()
    await expectAsked(child.connect().asked, [report(URLS.plain)])
  })

  for (const event of Object.values(SETTINGS_EVENTS)) {
    caseTest(sdk, 'XR-ST-03', event, `a change followed by ${event} sends the new value on the current wire`, async (t) => {
      const child = await childWorld(t, sdk)
      const { asked } = child.connect()
      await expectAsked(asked, [report(null)])
      child.change({ url: URLS.plain }, event)
      await expectAsked(asked, [report(null), report(URLS.plain)])
    })
  }

  caseTest(sdk, 'XR-ST-04', 'before a wire', 'changes before any wire send nothing; the first wire reports the latest value', async (t) => {
    const child = await childWorld(t, sdk)
    child.change({ url: URLS.plain }, SETTINGS_EVENTS.document)
    child.change({ url: URLS.loopback[0] }, SETTINGS_EVENTS.volatile)
    await expectAsked(child.connect().asked, [report(URLS.loopback[0])])
  })
})
