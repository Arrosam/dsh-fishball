/**
 * Requirement B, the delivery of the Exposed URL: core calls set_page_url({url | null}) on its PARENT target only
 * (a hosted child's instance target; never an added target), on connect and whenever the URL in force changes;
 * a stored URL the rule refuses counts as null. set_access_url (the quick access URL) still goes to every
 * target. GET api/fishball/exposure answers {version: 1, url, delivery: {state, target}}: none without a URL or
 * without a parent; sent once the parent's connector accepted on this connection; refused on a refusal code;
 * waiting while not connected, the tool is not listed, or the call failed; target = the parent's name.
 *
 * System level: a real Fishball DSH with core (../wire/world.mjs) and fake target DSHs
 * (fishball-test-helpers/fake-connector), the parent connected through the instance's handoff token.
 *
 * Techniques: ST (connected with a URL → URL changed → refused stored URL → refusal → parent dropped), DT
 * (parent × tool listed × URL → delivery state), EP (parent vs added target).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { SEAM_TARGETS, TARGETS, connectorTools } from '../support/targets-oracle.mjs'
import { fakeTarget } from '../wire/world.mjs'
import { DELIVERY, FIXTURE, HARNESS, REFUSAL, ROUTE, SETTING, TOOL } from './constants.mjs'
import { exposureWorld, readExposure, setSetting } from './world.mjs'

const T = { timeout: HARNESS.boot * 2 + HARNESS.connectMs * 8 }
const show = (v) => JSON.stringify(v)
const argsOf = (fake, tool) => fake.callsOf(tool).map((c) => c.args)
const snapshot = (url, state, target) => ({ version: ROUTE.version, url, delivery: { state, target } })

/** Waits (harness) until predicate holds; fails naming what was awaited and the last value seen. */
async function eventually(read, predicate, what) {
  let last
  const ok = await until(async () => { last = await read(); return predicate(last) }, HARNESS.connectMs, HARNESS.pollMs)
  assert.ok(ok, what + ': ' + show(last))
  return last
}
const readJson = (w) => async () => (await readExposure(w)).json
const lastPageUrl = (fake) => () => argsOf(fake, TOOL.pageUrl).at(-1)

/**
 * The connector's success for the two offer tools is {ok: true} and nothing else (K1 set_access_url /
 * set_page_url), unlike the fake's generic answer; a fake refuses set_page_url while its refusePage is set.
 */
const offers = (fake) => (name) => (name === TOOL.accessUrl || (name === TOOL.pageUrl && !fake.refusePage) ? {} : undefined)
async function offerTarget(options) {
  const fake = await fakeTarget({ ...options, onTool: (name) => offers(fake)(name) })
  const base = fake.defaultTool.bind(fake)
  fake.defaultTool = (name, args) => (name === TOOL.pageUrl && fake.refusePage ? K1.refusalResult(REFUSAL.forbidden) : base(name, args))
  return fake
}

/** A hosted child whose parent (a fake named FIXTURE.parentName, listing tools) connected through the handoff. */
async function hostedWith({ url, tools } = {}) {
  const parent = await offerTarget({ name: FIXTURE.parentName, ...(tools ? { tools } : {}) })
  const entry = parent.addEntry()
  const w = await exposureWorld(url)({ child: { targetUrl: parent.url() }, handoff: entry.secret, expect: 1 })
  await w.until(TARGETS.parentId, (v) => v.state === SEAM_TARGETS.state.connected, 'the parent connected')
  return { w, parent }
}

export function registerDeliveryCases() {
  caseTest('EXPOSE-DLV-ST-01', 'parent only', 'hosted child with an Exposed URL stored, an added target beside the parent: on connect set_page_url({url}) reaches the parent (normalised) and GET says sent to the parent\'s name; a new URL is sent again; a stored URL the rule refuses is sent as null and reads none; the quick access URL still reaches both targets; a refusal reads refused; the parent dropped reads waiting; the added target never gets set_page_url', T, async () => {
    const { w, parent } = await hostedWith({ url: FIXTURE.url })
    const added = await offerTarget({ name: FIXTURE.remoteName })
    await w.connect(added)
    await eventually(lastPageUrl(parent), (args) => args?.url === FIXTURE.urlNormalised, 'set_page_url on connect')
    assert.deepEqual(argsOf(parent, TOOL.pageUrl), [{ url: FIXTURE.urlNormalised }], 'more than the one delivery on connect')
    await eventually(readJson(w), (s) => show(s) === show(snapshot(FIXTURE.urlNormalised, DELIVERY.sent, FIXTURE.parentName)), 'sent')

    await setSetting(w, SETTING.url, FIXTURE.otherUrl)
    await eventually(lastPageUrl(parent), (args) => args?.url === FIXTURE.otherUrl, 'the changed URL delivered')
    await eventually(readJson(w), (s) => show(s) === show(snapshot(FIXTURE.otherUrl, DELIVERY.sent, FIXTURE.parentName)), 'sent after the change')

    await setSetting(w, SETTING.url, FIXTURE.rejectedUrl)
    await eventually(lastPageUrl(parent), (args) => args !== undefined && args.url === null, 'a refused stored URL delivered as null')
    await eventually(readJson(w), (s) => show(s) === show(snapshot(null, DELIVERY.none, FIXTURE.parentName)), 'none for a refused stored URL')

    await setSetting(w, SETTING.quickAccess, FIXTURE.quickAccess)
    for (const fake of [parent, added]) await eventually(async () => argsOf(fake, TOOL.accessUrl).at(-1), (args) => args?.url === FIXTURE.quickAccess, 'set_access_url on ' + fake.state.name)

    parent.refusePage = true
    await setSetting(w, SETTING.url, FIXTURE.url)
    await eventually(readJson(w), (s) => show(s) === show(snapshot(FIXTURE.urlNormalised, DELIVERY.refused, FIXTURE.parentName)), 'refused')

    parent.revokeAll()
    await eventually(readJson(w), (s) => s?.delivery?.state === DELIVERY.waiting, 'waiting once the parent is not connected')
    assert.deepEqual(argsOf(added, TOOL.pageUrl), [], 'an added target got set_page_url')
  })

  const allTools = connectorTools(K1.TOOLS)
  for (const [part, url, tools, expected, delivered] of [
    ['no URL', undefined, allTools, snapshot(null, DELIVERY.none, FIXTURE.parentName), (args) => args.every((a) => a.url === null)],
    ['tool not listed', FIXTURE.url, allTools.filter((tool) => tool.name !== TOOL.pageUrl), snapshot(FIXTURE.urlNormalised, DELIVERY.waiting, FIXTURE.parentName), (args) => args.length === 0],
  ]) {
    caseTest('EXPOSE-DLV-DT-01', part, 'hosted child, parent connected, ' + part + ': GET reads ' + show(expected) + '; the parent never receives a URL it was not given', T, async () => {
      const { w, parent } = await hostedWith({ url, tools })
      await eventually(readJson(w), (s) => show(s) === show(expected), expected.delivery.state)
      assert.ok(delivered(argsOf(parent, TOOL.pageUrl)), show(argsOf(parent, TOOL.pageUrl)))
    })
  }}