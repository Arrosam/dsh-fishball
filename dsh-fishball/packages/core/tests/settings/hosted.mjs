/**
 * Requirement (5), a hosted child only (the instance's dsh-instance-child namespace served): the Exposed URL card
 * on Connections ([data-fishball-exposed-url], Test [data-fishball-exposed-test] with its four results, the
 * delivery tag Sent to {name} / Waiting / Local default from GET api/fishball/exposure). The card stages the
 * Exposed URL only (rule A: https, http only on loopback, no user or password, no ? or #, a trailing slash added,
 * empty = the local default; Save writes one mutate of exposure.url alone). The Fishball port is not a Fishball
 * setting (owner, 2026-12-06): there is no port input. Read-only below the URL, from GET
 * api/dsh-instance-child/launch {requestedPort, port, busy, trustedHost}: the port row ([data-fishball-port]:
 * Automatic / Listening on {port} / '{requestedPort} in use · on {port}'; no launch answer, no row) and the tunnel
 * target http://127.0.0.1:<requestedPort>/ ([data-fishball-tunnel], only with a requestedPort). The Restart needed
 * bar ([data-settings-restart], its button POSTs api/dsh-instance-child/restart) shows while the saved Exposed
 * URL's non-loopback host (null for none or loopback) differs from launch.trustedHost; a stored exposure.port
 * plays no part. Not hosted: none of these.
 *
 * Techniques: DT (host → card; stored URL × delivery → tag; launch → port row and tunnel; saved URL host ×
 * trustedHost → bar; Test answer → result), BVA / EP (URL partitions on Save).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CARD, CORE, FIXTURE, MARK, PATH, ROUTE, TAB, WORD } from './constants.mjs'
import { loadSettings, set, settingsWorld, show, unset } from './page.mjs'

const exposure = (url, state, target = null) => ({ version: 1, url, delivery: { state, target } })
const launch = (requestedPort, { port = requestedPort ?? FIXTURE.busyPort, busy = false, trustedHost = null } = {}) => ({ requestedPort, port, busy, trustedHost })
/** Core's stored exposure group; port is a stored exposure.port left from before (no longer a setting). */
const stored = (url, port) => ({ exposure: { ...(url === undefined ? {} : { url }), ...(port === undefined ? {} : { port }) } })

/** A Connections page of a hosted child (or not) with the routes' answers set before the page reads them. */
async function hostedPage(t, { hosted = true, core = {}, read, start } = {}) {
  const world = settingsWorld({ hosted, core })
  Object.assign(world, { exposure: read, launch: start })
  const page = await loadSettings(t, world)
  await page.openPlugin()
  await page.selectTab(TAB.connections)
  const card = () => page.cards(CARD.exposure)[0]
  const input = (mark) => page.byAttr(mark).find((n) => n.tag === 'input')
  const shownBy = (mark) => page.byAttr(mark).find((n) => page.shown(n))
  const bar = () => shownBy(MARK.restart)
  return { page, card, input, shownBy, bar, text: () => page.text([card()]) }
}

export function registerHostedCases() {
  for (const [part, hosted] of [['hosted child', true], ['not hosted', false]]) {
    caseTest('SET4-HOST-DT-01', part, part + ': the Exposed URL card, its URL field and the Fishball port row are ' + (hosted ? 'present' : 'absent') + '; the card has no other input (no port input)', async (t) => {
      const h = await hostedPage(t, { hosted, start: launch(FIXTURE.port) })
      assert.deepEqual([Boolean(h.card()), Boolean(h.input(MARK.exposedUrl)), Boolean(h.shownBy(MARK.port))], [hosted, hosted, hosted])
      assert.equal(h.input(MARK.port), undefined, 'a port input')
      if (hosted) assert.deepEqual(h.page.within(h.card(), (n) => n.tag === 'input'), [h.input(MARK.exposedUrl)])
    })
  }

  for (const [part, url, read, tag] of [
    ['no URL', undefined, exposure(null, 'none'), WORD.localDefault],
    ['sent', FIXTURE.exposedUrl, exposure(FIXTURE.exposedUrl, 'sent', FIXTURE.parentName), WORD.sentTo(FIXTURE.parentName)],
    ['waiting', FIXTURE.exposedUrl, exposure(FIXTURE.exposedUrl, 'waiting', FIXTURE.parentName), WORD.waiting],
  ]) {
    caseTest('SET4-HOST-DT-02', part, 'stored Exposed URL ' + show(url) + ', delivery ' + read.delivery.state + ' → the delivery tag ' + show(tag), async (t) => {
      const h = await hostedPage(t, { core: stored(url), read })
      assert.ok(h.text().includes(tag), h.text())
      for (const other of [WORD.localDefault, WORD.sentTo(FIXTURE.parentName), WORD.waiting].filter((w) => w !== tag)) assert.equal(h.text().includes(other), false, 'also ' + other)
    })
  }

  for (const result of Object.keys(WORD.test)) {
    caseTest('SET4-HOST-DT-03', result, 'Test posts {url} to the test route; the answer ' + result + ' shows ' + show(WORD.test[result]), async (t) => {
      const h = await hostedPage(t, { core: stored(FIXTURE.exposedUrl) })
      h.page.world.answers[ROUTE.exposureTest] = () => ({ status: ROUTE.ok, json: { ok: true, result } })
      await h.page.press(h.page.byAttr(MARK.exposedTest)[0])
      assert.deepEqual(h.page.posts(ROUTE.exposureTest), [{ url: FIXTURE.exposedUrl }])
      const shown = Object.values(WORD.test).filter((word) => h.page.find((n) => h.page.text([n]).trim() === word, [h.card()]).length > 0)
      assert.deepEqual(shown, [WORD.test[result]])
    })
  }
  caseTest('SET4-HOST-DT-03', 'invalid URL', 'Test with an Exposed URL the rule refuses (http on a public host) posts nothing and shows the phrase under the field', async (t) => {
    const h = await hostedPage(t)
    await h.page.type(h.input(MARK.exposedUrl), 'http://fb.example/')
    await h.page.press(h.page.byAttr(MARK.exposedTest)[0])
    assert.deepEqual(h.page.posts(ROUTE.exposureTest), [])
    assert.deepEqual(h.page.phrases(h.card()), [WORD.invalid.useHttps])
  })

  // Save: the URL rule's page side (rule A's partitions are exposure/rules.mjs); one mutate of exposure.url alone,
  // even with a stored exposure.port left from before.
  for (const [part, value, expected] of [
    ['URL https, slash added', 'https://fb.example', set(PATH.exposedUrl, 'https://fb.example/')],
    ['URL empty (local default)', '', unset(PATH.exposedUrl)],
    ['URL http on a public host', 'http://fb.example/', WORD.invalid.useHttps],
    ['URL with a query', 'https://fb.example/?a=1', WORD.invalid.noQuery],
  ]) {
    const valid = typeof expected === 'object'
    caseTest('SET4-HOST-BVA-01', part, show(value) + ' then Save → ' + (valid ? 'one mutate holding only ' + show(expected) : 'the phrase ' + show(expected) + ', nothing written'), async (t) => {
      const h = await hostedPage(t, { core: stored(FIXTURE.otherExposedUrl, FIXTURE.port) })
      await h.page.type(h.input(MARK.exposedUrl), value)
      await h.page.press(h.page.control(h.card(), MARK.save))
      if (valid) {
        assert.equal(h.page.writes().length, 1, show(h.page.writes()))
        assert.equal(h.page.writes()[0].ns, CORE.namespace)
        assert.deepEqual(h.page.writes()[0].ops, [expected])
      } else {
        assert.deepEqual(h.page.writes(), [])
        assert.deepEqual(h.page.phrases(h.card()), [expected])
      }
    })
  }

  // The read-only port row and tunnel target, from the launch answer only.
  for (const [part, start, tag, tunnel] of [
    ['automatic', launch(null), WORD.automatic, null],
    ['listening', launch(FIXTURE.port), WORD.listening(FIXTURE.port), WORD.tunnel(FIXTURE.port)],
    ['busy', launch(FIXTURE.port, { port: FIXTURE.busyPort, busy: true }), WORD.portBusy(FIXTURE.port, FIXTURE.busyPort), WORD.tunnel(FIXTURE.port)],
    ['no launch answer', undefined, null, null],
  ]) {
    caseTest('SET4-HOST-DT-04', part, 'launch ' + show(start) + ' → the port row ' + (tag === null ? 'absent' : show(tag)) + ', the tunnel target ' + (tunnel === null ? 'absent' : show(tunnel)), async (t) => {
      const h = await hostedPage(t, { core: stored(undefined, FIXTURE.otherPort), start })
      const row = h.shownBy(MARK.port)
      if (tag === null) assert.equal(row, undefined, 'a port row')
      else assert.ok(row && h.page.text([row]).includes(tag), row && h.page.text([row]))
      const target = h.shownBy(MARK.tunnel)
      if (tunnel === null) assert.equal(target, undefined, 'a tunnel target')
      else assert.equal(target && h.page.text([target]), tunnel)
    })
  }

  // The bar: the saved Exposed URL's non-loopback host (null for none or loopback) against launch.trustedHost.
  for (const [part, core, trustedHost, shown] of [
    ['no URL, none trusted', stored(undefined), null, false],
    ['same host', stored(FIXTURE.exposedUrl), FIXTURE.exposedHost, false],
    ['loopback URL, none trusted', stored(FIXTURE.loopbackExposedUrl), null, false],
    ['stored port differs from requestedPort', stored(undefined, FIXTURE.otherPort), null, false],
    ['URL saved, none trusted', stored(FIXTURE.exposedUrl), null, true],
    ['another host', stored(FIXTURE.otherExposedUrl), FIXTURE.exposedHost, true],
    ['no URL, a host trusted', stored(undefined), FIXTURE.exposedHost, true],
    ['loopback URL, a host trusted', stored(FIXTURE.loopbackExposedUrl), FIXTURE.exposedHost, true],
  ]) {
    caseTest('SET4-HOST-DT-05', part, 'stored ' + show(core.exposure) + ', launch.trustedHost ' + show(trustedHost) + ' → Restart needed bar ' + (shown ? 'shown, its Restart Fishball POSTs the restart route once' : 'hidden'), async (t) => {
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
