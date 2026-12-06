/**
 * The Quick access URL offer (single-sidebar-url PLAN.md F1, F4): core sends its quickAccessUrl with
 * set_access_url({url}) to every connected target, the hosted child's parent included, unchanged (a ?token= query
 * kept), and again whenever it changes. set_page_url is never called, even by a target that still lists it. A
 * value stored under the removed Exposed URL (exposure.url) is inert: nothing is offered from it and core runs.
 *
 * System level: a real Fishball DSH with core (../wire/world.mjs) and fake target DSHs
 * (fishball-test-helpers/fake-connector), the parent connected through the instance's handoff token.
 *
 * Techniques: ST (connect with a URL → URL changed), EP (parent vs added target; quickAccessUrl vs only a stale
 * exposure.url stored).
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { SEAM_TARGETS, TARGETS, connectorTools } from '../support/targets-oracle.mjs'
import { fakeTarget } from '../wire/world.mjs'
import { FIXTURE, HARNESS, SETTING, TOOL } from './constants.mjs'
import { exposureWorld, setSetting } from './world.mjs'

const T = { timeout: HARNESS.boot * 2 + HARNESS.connectMs * 6 }
const show = (v) => JSON.stringify(v)
const argsOf = (fake, tool) => fake.callsOf(tool).map((c) => c.args)
const OFFER_TOOLS = Object.freeze([TOOL.accessUrl, TOOL.removedPageUrl])

/**
 * A target that still lists set_page_url (an older connector), shaped like set_access_url; both offer tools
 * answer the connector's success, {ok: true} and nothing else.
 */
async function offerTarget(name) {
  const listed = connectorTools(K1.TOOLS).filter((tool) => tool.name !== TOOL.removedPageUrl)
  const pageTool = { ...listed.find((tool) => tool.name === TOOL.accessUrl), name: TOOL.removedPageUrl }
  return fakeTarget({ name, tools: [...listed, pageTool], onTool: (tool) => (OFFER_TOOLS.includes(tool) ? {} : undefined) })
}

/** A hosted child with `stored` settings whose parent connected through the handoff, and an added target. */
async function hostedWith(stored) {
  const parent = await offerTarget(FIXTURE.parentName)
  const w = await exposureWorld(stored)({ child: { targetUrl: parent.url() }, handoff: parent.addEntry().secret, expect: 1 })
  await w.until(TARGETS.parentId, (v) => v.state === SEAM_TARGETS.state.connected, 'the parent connected')
  const added = await offerTarget(FIXTURE.remoteName)
  await w.connect(added)
  return { w, targets: [parent, added] }
}

/** Waits (harness) until every target's last set_access_url carries `url`. */
async function offeredEverywhere(targets, url) {
  const last = () => targets.map((fake) => argsOf(fake, TOOL.accessUrl).at(-1)?.url)
  const ok = await until(() => last().every((got) => got === url), HARNESS.connectMs, HARNESS.pollMs)
  assert.ok(ok, 'set_access_url ' + show(url) + ' on every target: ' + show(last()))
}
const neverPageUrl = (targets) => assert.deepEqual(targets.map((fake) => argsOf(fake, TOOL.removedPageUrl)), targets.map(() => []), 'set_page_url was called')

export function registerOfferCases() {
  caseTest('EXPOSE-OFFER-ST-01', 'parent and added target', 'hosted child with the Quick access URL ' + FIXTURE.tokenUrl + ': set_access_url carries it unchanged to the parent and to an added target; a changed URL reaches both again; set_page_url is never called, though both list it', T, async () => {
    const { w, targets } = await hostedWith([[SETTING.quickAccess, FIXTURE.tokenUrl]])
    await offeredEverywhere(targets, FIXTURE.tokenUrl)
    await setSetting(w, SETTING.quickAccess, FIXTURE.otherUrl)
    await offeredEverywhere(targets, FIXTURE.otherUrl)
    neverPageUrl(targets)
  })
  caseTest('EXPOSE-OFFER-EP-02', 'only a stale exposure.url', 'hosted child with only exposure.url stored (removed setting): core runs and connects both targets; no URL is offered (no set_access_url with a URL) and set_page_url is never called', T, async () => {
    const { w, targets } = await hostedWith([[SETTING.staleExposedUrl, FIXTURE.staleExposedUrl]])
    await sleep(HARNESS.quietMs)
    assert.deepEqual(targets.map((fake) => argsOf(fake, TOOL.accessUrl).filter((args) => args?.url !== null)), targets.map(() => []), 'a URL was offered')
    neverPageUrl(targets)
    assert.equal((await w.list()).targets.length, targets.length)
  })
}
