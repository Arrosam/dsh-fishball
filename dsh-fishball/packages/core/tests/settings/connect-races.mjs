/**
 * R-FIX-FUI F5 (only the newest status read publishes; nothing settles after unmount) and F6 (a press's refusal
 * notice lasts until the status changes) on a target card's Connect ([data-fishball-connect-begin], posting
 * {targetId} to the connect route; the status is the card's view from GET api/fishball/targets). The settings
 * redesign kept this behaviour; the rows run on card A (folded open) with card B beside it, never pressed. Every
 * list read and every press is held by the case and answered by hand, so the case chooses the order.
 *
 * Techniques: ST CONNECT-ST-01…04 (read vs newer read, read vs press, settle after unmount, latest press wins);
 * DT CONNECT-DT-01 (press refusal × statuses after it → the alert shown or gone).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CONNECT, DSH, FIXTURE, MARK, OPEN, OUTCOME, ROUTE, TAB, TARGET, viewOf } from './constants.mjs'
import { settingsPage, textOf } from './page.mjs'

/** A card's public state for its Connect state (a fixture choice following SEAM_TARGETS.state). */
const PUBLIC_OF = Object.freeze({
  [CONNECT.state.authorized]: TARGET.state.connected, [CONNECT.state.authorizing]: TARGET.state.connecting, [CONNECT.state.failed]: TARGET.state.failed,
  [CONNECT.state.needsAuthorization]: TARGET.state.notSet, [CONNECT.state.needsConfiguration]: TARGET.state.notSet,
})
const S = CONNECT.state
const C = CONNECT.configuration
const status = (state, code = null) => ({
  status: ROUTE.ok,
  json: { version: TARGET.snapshotVersion, targets: [viewOf(TARGET.idA, { state: PUBLIC_OF[state], connect: { state, code }, line: { kind: state, code } }), viewOf(TARGET.idB, { order: 2 })] },
})

/** Holds every list GET and every connect POST until the case answers it. */
async function racePage(t) {
  const gets = []
  const posts = []
  const held = (list) => () => new Promise((resolve) => { list.push(resolve) })
  const page = await settingsPage(t, {}, null)
  page.world.targets = held(gets)
  page.world.answers[ROUTE.targets.connect] = held(posts)
  await page.selectTab(TAB.connections)
  const card = () => page.byAttr(MARK.target, TARGET.idA)[0]
  const p = {
    page, gets, posts,
    async get(i, answer) { gets[i](answer); await page.settled() },
    async post(i, answer) { posts[i](answer); await page.settled() },
    /** Card A's shown public state. */
    state: () => card()?.props[MARK.targetState],
    alerts: () => (card() ? page.alerts([card()]) : []),
    press: () => page.press(page.within(card(), (n) => n.props[MARK.begin] !== undefined)[0]),
    async focus() { page.world.dispatchWindow(DSH.focus); await page.settled() },
    /** The list answered: card A is drawn and folded open. */
    async list(answer) {
      await p.get(gets.length - 1, answer)
      const head = page.within(card(), (n) => n.props['aria-expanded'] === false)[0]
      head?.props.onKeyDown({ key: 'Enter', preventDefault() {} })
      await page.settled()
    },
  }
  return p
}

export function registerConnectRaceCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  t('CONNECT-ST-01', 'older read after newer', 'read 1 (mount) pending → focus starts read 2 → read 2 answers authorized → read 1 answers needs-configuration late: the state stays authorized', async (c) => {
    const p = await racePage(c)
    assert.equal(p.gets.length, 1, 'precondition: the mount read')
    await p.focus()
    assert.equal(p.gets.length, 2)
    await p.get(1, status(S.authorized))
    assert.equal(p.state(), PUBLIC_OF[S.authorized])
    await p.get(0, status(S.needsConfiguration, C.metadataUrlMissing))
    assert.equal(p.state(), PUBLIC_OF[S.authorized], 'an older read published')
    assert.deepEqual(p.alerts(), [])
  })
  t('CONNECT-ST-02', 'read before a press', 'list answered → refocus read pending → Connect pressed → the older read answers failed: ignored; the read after the press answers authorized: shown', async (c) => {
    const p = await racePage(c)
    await p.list(status(S.needsAuthorization))
    await p.focus()
    assert.equal(p.gets.length, 2, 'precondition: the refocus read')
    await p.press()
    assert.equal(p.posts.length, 1)
    await p.get(1, status(S.failed))
    assert.notEqual(p.state(), PUBLIC_OF[S.failed], 'a read started before the press published')
    await p.post(0, { status: ROUTE.ok, json: { outcome: OUTCOME.authorized } })
    assert.equal(p.gets.length, 3, 'no read after the press')
    await p.get(2, status(S.authorized))
    assert.equal(p.state(), PUBLIC_OF[S.authorized])
  })
  t('CONNECT-ST-03', 'press settles after unmount', 'press pending → the page unmounts → the POST answers approval-url: no window.open, no follow-up GET, no state update', async (c) => {
    const p = await racePage(c)
    await p.list(status(S.needsAuthorization))
    await p.press()
    await p.page.closeConfig()
    const stale = p.page.world.staleUpdates
    const gets = p.gets.length
    await p.post(0, { status: ROUTE.ok, json: { outcome: OUTCOME.approval, url: FIXTURE.approvalUrl } })
    assert.deepEqual(p.page.world.opened, [])
    assert.equal(p.gets.length, gets, 'a GET after unmount')
    assert.equal(p.page.world.staleUpdates, stale, 'a state update after unmount')
  })
  t('CONNECT-ST-04', 'latest press opens', 'press 1 pending → press 2 answers approval URL B → press 1 answers approval URL A late: only B is opened, once, with _blank and noopener', async (c) => {
    const p = await racePage(c)
    await p.list(status(S.needsAuthorization))
    await p.press()
    await p.press()
    assert.equal(p.posts.length, 2)
    const other = FIXTURE.approvalUrl + '-second'
    await p.post(1, { status: ROUTE.ok, json: { outcome: OUTCOME.approval, url: other } })
    await p.post(0, { status: ROUTE.ok, json: { outcome: OUTCOME.approval, url: FIXTURE.approvalUrl } })
    assert.deepEqual(p.page.world.opened, [[other, OPEN.target, OPEN.features]])
  })

  /** [rule, press answer (null: unavailable), first status after the press, later statuses (each after a focus) → alert shown, final state, the alert's text changes]. */
  const configuration = (code) => ({ outcome: OUTCOME.configuration, code })
  for (const [rule, press, first, later, finalState, codeChange] of [
    ['missing → corrected → authorized', configuration(C.metadataUrlMissing), status(S.needsConfiguration, C.metadataUrlMissing), [[status(S.authorized), false]], S.authorized],
    ['missing → corrected → needs-authorization', configuration(C.metadataUrlMissing), status(S.needsConfiguration, C.metadataUrlMissing), [[status(S.needsAuthorization), false]], S.needsAuthorization],
    ['unchanged status on refocus', configuration(C.metadataUrlMissing), status(S.needsConfiguration, C.metadataUrlMissing), [[status(S.needsConfiguration, C.metadataUrlMissing), true], [status(S.needsConfiguration, C.metadataUrlMissing), true]], S.needsConfiguration],
    ['another code of the same state', configuration(C.metadataUrlMissing), status(S.needsConfiguration, C.metadataUrlMissing), [[status(S.needsConfiguration, C.metadataUrlNotHttps), true]], S.needsConfiguration, true],
    ['web-callback-insecure, status needs-authorization', configuration(C.webCallbackInsecure), status(S.needsAuthorization), [[status(S.needsAuthorization), true], [status(S.authorized), false]], S.authorized],
    ['unavailable press, status unchanged then changed', null, status(S.needsAuthorization), [[status(S.needsAuthorization), true], [status(S.failed), false]], S.failed],
  ]) {
    t('CONNECT-DT-01', rule, 'press refused → first status after it → ' + later.map(([, shown]) => 'alert ' + (shown ? 'shown' : 'gone')).join(' → '), async (c) => {
      const p = await racePage(c)
      await p.list(first)
      await p.press()
      await p.post(0, press === null ? { status: ROUTE.unavailable.status, json: ROUTE.unavailable.body } : { status: ROUTE.ok, json: press })
      assert.equal(p.gets.length, 2, 'no read after the press')
      await p.get(1, first)
      assert.equal(p.alerts().length, 1, 'no notice after the press')
      const pressText = textOf(p.alerts()[0])
      for (const [i, [answer, shown]] of later.entries()) {
        await p.focus()
        await p.get(2 + i, answer)
        assert.equal(p.alerts().length, shown ? 1 : 0, 'after status ' + (i + 1))
      }
      assert.equal(p.state(), PUBLIC_OF[finalState])
      if (codeChange) assert.notEqual(textOf(p.alerts()[0]), pressText)
    })
  }
}
