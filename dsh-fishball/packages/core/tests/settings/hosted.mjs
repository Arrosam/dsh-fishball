/**
 * Requirement (5), a hosted child only (the instance's dsh-instance-child namespace served): the Exposed URL card
 * on Connections ([data-fishball-exposed-url], Test [data-fishball-exposed-test] with its four results, the
 * delivery tag Sent to {name} / Waiting / Local default from GET api/fishball/exposure), the Fishball port
 * ([data-fishball-port]: Automatic / Listening on {p} / '{p} in use · on {q}' from GET
 * api/dsh-instance-child/launch {requestedPort, port, busy}), the tunnel target http://127.0.0.1:<port>/
 * ([data-fishball-tunnel]), and the Restart needed bar ([data-settings-restart]) while the saved port differs
 * from launch.requestedPort, whose button POSTs api/dsh-instance-child/restart. Not hosted: none of these.
 * The Exposed URL follows rule A (https, http only on loopback, no user or password, no ? or #, a trailing slash
 * added, empty = the local default) and the port 1024–65535 (empty = automatic); both are staged in one card.
 *
 * Techniques: DT (host → cards; stored URL × delivery → tag; saved port × launch → port tag and bar; Test
 * answer → result), BVA / EP (URL and port partitions on Save), ST (port typed → tunnel target).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CARD, CORE, FIXTURE, MARK, PATH, ROUTE, TAB, WORD } from './constants.mjs'
import { loadSettings, set, settingsWorld, show, unset } from './page.mjs'

const exposure = (url, state, target = null) => ({ version: 1, url, delivery: { state, target } })
const launch = (requestedPort, port = requestedPort, busy = false) => ({ requestedPort, port, busy })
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
  const bar = () => page.byAttr(MARK.restart).find((n) => page.shown(n))
  return { page, card, input, bar, text: () => page.text([card()]) }
}

export function registerHostedCases() {
  for (const [part, hosted] of [['hosted child', true], ['not hosted', false]]) {
    caseTest('SET4-HOST-DT-01', part, part + ': the Exposed URL card, its URL field, the Fishball port and the restart bar are ' + (hosted ? 'present' : 'absent'), async (t) => {
      const h = await hostedPage(t, { hosted, core: stored(undefined, FIXTURE.port), start: launch(FIXTURE.otherPort) })
      assert.deepEqual([Boolean(h.card()), Boolean(h.input(MARK.exposedUrl)), Boolean(h.input(MARK.port)), Boolean(h.bar())], [hosted, hosted, hosted, hosted])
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

  // Save: the URL rule's page side (rule A's partitions are exposure/rules.mjs) and the port bounds; both fields
  // in one mutate, an empty field unset.
  for (const [part, mark, value, expected] of [
    ['URL https, slash added', MARK.exposedUrl, 'https://fb.example', set(PATH.exposedUrl, 'https://fb.example/')],
    ['URL empty (local default)', MARK.exposedUrl, '', unset(PATH.exposedUrl)],
    ['URL http on a public host', MARK.exposedUrl, 'http://fb.example/', WORD.invalid.useHttps],
    ['URL with a query', MARK.exposedUrl, 'https://fb.example/?a=1', WORD.invalid.noQuery],
    ['port 1023', MARK.port, '1023', WORD.invalid.port],
    ['port 1024', MARK.port, '1024', set(PATH.port, 1024)],
    ['port 65535', MARK.port, '65535', set(PATH.port, 65535)],
    ['port 65536', MARK.port, '65536', WORD.invalid.port],
    ['port not a number', MARK.port, 'abc', WORD.invalid.port],
    ['port empty (automatic)', MARK.port, '', unset(PATH.port)],
  ]) {
    const valid = typeof expected === 'object'
    caseTest('SET4-HOST-BVA-01', part, show(value) + ' then Save → ' + (valid ? 'one mutate holding ' + show(expected) : 'the phrase ' + show(expected) + ', nothing written'), async (t) => {
      const h = await hostedPage(t, { core: stored(FIXTURE.exposedUrl, FIXTURE.otherPort) })
      await h.page.type(h.input(mark), value)
      await h.page.press(h.page.control(h.card(), MARK.save))
      if (valid) {
        assert.equal(h.page.writes().length, 1, show(h.page.writes()))
        assert.equal(h.page.writes()[0].ns, CORE.namespace)
        assert.deepEqual(h.page.writes()[0].ops.filter((op) => op.path.join('.') === expected.path.join('.')), [expected])
        assert.equal(h.page.writes()[0].ops.length, 2, 'not both fields in the one mutate')
      } else {
        assert.deepEqual(h.page.writes(), [])
        assert.deepEqual(h.page.phrases(h.card()), [expected])
      }
    })
  }

  for (const [part, port, start, tag] of [
    ['automatic', undefined, launch(null, 53000), WORD.automatic],
    ['listening', FIXTURE.port, launch(FIXTURE.port), WORD.listening(FIXTURE.port)],
    ['busy', FIXTURE.port, launch(FIXTURE.port, FIXTURE.busyPort, true), WORD.portBusy(FIXTURE.port, FIXTURE.busyPort)],
  ]) {
    caseTest('SET4-HOST-DT-04', part, 'saved port ' + show(port) + ', launch ' + show(start) + ' → the port shows ' + show(tag), async (t) => {
      const h = await hostedPage(t, { core: stored(undefined, port), start })
      assert.ok(h.text().includes(tag), h.text())
    })
  }
  caseTest('SET4-HOST-ST-01', 'tunnel target', 'typing port 47650 shows the tunnel target http://127.0.0.1:47650/', async (t) => {
    const h = await hostedPage(t)
    await h.page.type(h.input(MARK.port), String(FIXTURE.port))
    const tunnel = h.page.byAttr(MARK.tunnel)[0]
    assert.ok(h.page.shown(tunnel), 'no tunnel target shown')
    assert.equal(h.page.text([tunnel]), 'http://127.0.0.1:' + FIXTURE.port + '/')
  })

  for (const [part, port, requested, shown] of [
    ['same port', FIXTURE.port, FIXTURE.port, false],
    ['another port', FIXTURE.otherPort, FIXTURE.port, true],
    ['automatic both', undefined, null, false],
    ['automatic saved, fixed requested', undefined, FIXTURE.port, true],
    ['fixed saved, automatic requested', FIXTURE.port, null, true],
  ]) {
    caseTest('SET4-HOST-DT-05', part, 'saved port ' + show(port) + ', launch.requestedPort ' + show(requested) + ' → Restart needed bar ' + (shown ? 'shown, its Restart Fishball POSTs the restart route once' : 'hidden'), async (t) => {
      const h = await hostedPage(t, { core: stored(undefined, port), start: launch(requested, requested ?? FIXTURE.busyPort) })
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
