/**
 * The child reports Fishball's Quick access URL (PLAN.md I1; the wire field keeps the name exposedUrl): the
 * child-side row reads core's setting `fishball-core` `quickAccessUrl` through `settings.describe()` and its
 * update events, and sends `{op: 'report', exposedUrl}` on the `child-exposure` channel of every new wire and
 * at every change. '' or an absent setting is null. A stored `exposure.url` (the removed Exposed URL) is ignored.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | XR-EP-01 ×5 | EP over core's settings | token URL / none / '' / only a stale exposure.url / a URL beside a stale one | one report {exposedUrl} on the new wire: the quickAccessUrl, else null |
 * | XR-ST-02 | ST over wires | wire 1, lost, wire 2 | each new wire gets its own report of the current value |
 * | XR-ST-03 ×2 | ST × EP over the event | change, then the document or volatile update event | a second report with the new value on the same wire |
 * | XR-ST-04 | ST | changes before any wire | nothing to send; the first wire's report carries the latest value |
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { until } from '@dsh-instance/test-helpers/wait'
import { CHANNEL, HARNESS, SETTINGS_EVENTS, URLS } from './constants.mjs'
import { childWorld } from './world.mjs'

const report = (exposedUrl) => ({ op: CHANNEL.op.report, exposedUrl })
/** Wait (bounded: a report that never comes fails) for `count` requests on one wire, then compare them all. */
async function expectAsked(asked, expected) {
  const deadline = Date.now() + HARNESS.reportMs
  await until(() => asked.length >= expected.length || Date.now() > deadline)
  assert.deepEqual(asked, expected)
}

const SETTINGS = Object.freeze([
  ['token URL', { url: URLS.token }, report(URLS.token)],
  ['none', {}, report(null)],
  ["url ''", { url: '' }, report(null)],
  ['only a stale exposure.url', { staleUrl: URLS.plain }, report(null)],
  ['a URL beside a stale exposure.url', { url: URLS.withPort, staleUrl: URLS.plain }, report(URLS.withPort)],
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
