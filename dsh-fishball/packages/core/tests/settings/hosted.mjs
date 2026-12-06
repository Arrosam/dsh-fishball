/**
 * Requirement (5) after the single sidebar URL (PLAN.md F3), on Connections: no Exposed URL card (removed with
 * GET api/fishball/exposure, which the page never asks); the Test ([data-fishball-exposed-test]) sits on the Quick
 * access URL row of the Sidebar links card on every profile (hosted or not, owner Q2), posts {url} of that field (a ?token= query kept) to the test route
 * and shows one of four results; a URL the rule refuses posts nothing. Fishball's settings neither show nor know
 * the child port: no port row, tunnel target or busy-port bar, whatever GET api/dsh-instance-child/launch
 * {requestedPort, port, busy, trustedHost} answers. The Restart needed bar ([data-settings-restart], its button
 * POSTs api/dsh-instance-child/restart) shows while the stored Quick access URL's non-loopback host[:port] (null
 * for blank, loopback or invalid) differs from launch.trustedHost; a stale exposure.url plays no part.
 *
 * Techniques: DT (hosted × card; Test answer → result; stored URL host × trustedHost → bar; launch → no port
 * elements), EP (URL with a token query / port / loopback / stale exposure.url only).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CARD, FIXTURE, MARK, PATH, ROUTE, TAB, WORD } from './constants.mjs'
import { loadSettings, settingsWorld, show } from './page.mjs'

const launch = (requestedPort, { port = requestedPort ?? FIXTURE.busyPort, busy = false, trustedHost = null } = {}) => ({ requestedPort, port, busy, trustedHost })
/** Core's stored settings: one value at a path (none for undefined). */
const stored = (path, value) => (value === undefined ? {} : path.reduceRight((inner, key) => ({ [key]: inner }), value))
const quickAccess = (url) => stored(PATH.quickAccessUrl, url)

/** A Connections page of a hosted child (or not) with the launch answer set before the page reads it. */
async function hostedPage(t, { hosted = true, core = {}, start } = {}) {
  const world = settingsWorld({ hosted, core })
  world.launch = start
  const page = await loadSettings(t, world)
  await page.openPlugin()
  await page.selectTab(TAB.connections)
  const links = () => page.card(CARD.links)
  const test = () => page.control(links(), MARK.exposedTest)
  const bar = () => page.byAttr(MARK.restart).find((n) => page.shown(n))
  return { page, links, test, bar }
}

export function registerHostedCases() {
  for (const [part, hosted] of [['hosted child', true], ['not hosted', false]]) {
    caseTest('SET4-HOST-DT-01', part, part + ': no Exposed URL card or field, GET api/fishball/exposure never asked; the Sidebar links card has the Test (every profile)', async (t) => {
      const h = await hostedPage(t, { hosted, core: quickAccess(FIXTURE.quickAccessUrl), start: launch(FIXTURE.port) })
      assert.deepEqual([h.page.cards(CARD.exposure).length, h.page.byAttr(MARK.exposedUrl).length], [0, 0])
      assert.deepEqual(h.page.world.fetches.filter((f) => f.path === new URL(ROUTE.exposure, FIXTURE.base).pathname), [])
      assert.ok(h.test(), 'no Test in the Sidebar links card')
    })
  }

  for (const result of Object.keys(WORD.test)) {
    caseTest('SET4-HOST-DT-03', result, 'Test posts {url} of the stored Quick access URL (query kept) to the test route; the answer ' + result + ' shows ' + show(WORD.test[result]) + ' in the Sidebar links card', async (t) => {
      const h = await hostedPage(t, { core: quickAccess(FIXTURE.quickAccessUrl) })
      h.page.world.answers[ROUTE.exposureTest] = () => ({ status: ROUTE.ok, json: { ok: true, result } })
      await h.page.press(h.test())
      assert.deepEqual(h.page.posts(ROUTE.exposureTest), [{ url: FIXTURE.quickAccessUrl }])
      const shown = Object.values(WORD.test).filter((word) => h.page.find((n) => h.page.text([n]).trim() === word, [h.links()]).length > 0)
      assert.deepEqual(shown, [WORD.test[result]])
    })
  }
  caseTest('SET4-HOST-DT-03', 'invalid URL', 'Test with a Quick access URL the rule refuses (a user and password) posts nothing and shows the phrase under the field', async (t) => {
    const h = await hostedPage(t)
    await h.page.type(h.page.field(h.links(), WORD.label.quickAccessUrl), FIXTURE.credentialsUrl)
    await h.page.press(h.test())
    assert.deepEqual(h.page.posts(ROUTE.exposureTest), [])
    assert.deepEqual(h.page.phrases(h.links()), [WORD.invalid.noUser])
  })

  // Whatever the launch answer, Connections draws no port element (rendered at all, shown or hidden).
  for (const [part, start] of [
    ['automatic', launch(null)],
    ['fixed', launch(FIXTURE.port)],
    ['busy', launch(FIXTURE.port, { port: FIXTURE.busyPort, busy: true })],
  ]) {
    caseTest('SET4-HOST-DT-04', part, 'launch ' + show(start) + ' → no port row, tunnel target or busy-port bar', async (t) => {
      const h = await hostedPage(t, { start })
      await h.page.until(() => h.page.world.fetches.some((f) => f.path === new URL(ROUTE.launch, FIXTURE.base).pathname))
      assert.ok(h.links(), 'the Sidebar links card')
      assert.deepEqual([MARK.port, MARK.tunnel, MARK.portBusy].filter((mark) => h.page.byAttr(mark).length > 0), [])
    })
  }

  // The bar: the stored Quick access URL's non-loopback host[:port] (null for none or loopback) against launch.trustedHost.
  for (const [part, core, trustedHost, shown] of [
    ['no URL, none trusted', {}, null, false],
    ['token URL, its host trusted', quickAccess(FIXTURE.quickAccessUrl), FIXTURE.quickAccessHost, false],
    ['URL with a port, host:port trusted', quickAccess(FIXTURE.portUrl), FIXTURE.portHost, false],
    ['loopback URL, none trusted', quickAccess(FIXTURE.loopbackUrl), null, false],
    ['only a stale exposure.url, none trusted', stored(PATH.staleExposedUrl, FIXTURE.otherUrl), null, false],
    ['URL saved, none trusted', quickAccess(FIXTURE.quickAccessUrl), null, true],
    ['another host trusted', quickAccess(FIXTURE.otherUrl), FIXTURE.quickAccessHost, true],
    ['URL with a port, its host alone trusted', quickAccess(FIXTURE.portUrl), FIXTURE.quickAccessHost, true],
    ['no URL, a host trusted', {}, FIXTURE.quickAccessHost, true],
    ['loopback URL, a host trusted', quickAccess(FIXTURE.loopbackUrl), FIXTURE.quickAccessHost, true],
  ]) {
    caseTest('SET4-HOST-DT-05', part, 'stored ' + show(core) + ', launch.trustedHost ' + show(trustedHost) + ' → Restart needed bar ' + (shown ? 'shown, its Restart Fishball POSTs the restart route once' : 'hidden'), async (t) => {
      const h = await hostedPage(t, { core, start: launch(FIXTURE.port, { trustedHost }) })
      assert.equal(Boolean(h.bar()), shown)
      if (!shown) return
      assert.ok(h.page.text([h.bar()]).includes(WORD.restartNeeded))
      const button = h.page.within(h.bar(), (n) => n.props[MARK.restartButton] !== undefined)[0]
      assert.equal(h.page.text([button]), WORD.restartFishball)
      await h.page.press(button)
      assert.equal(h.page.posts(ROUTE.restart).length, 1)
    })
  }
}
