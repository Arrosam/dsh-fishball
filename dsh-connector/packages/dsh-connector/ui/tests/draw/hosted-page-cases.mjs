/**
 * The hosted Fishball window's page URL and sidebar row (constants.mjs REMOTE; the settings redesign): the
 * connector snapshot's `hosted: {show, url}`, followed live. Techniques: a decision table (page hostname loopback?
 * × hosted url set?), BVA on the hostname (127.0.0.1 vs 127.0.0.2), a state transition of the url while the window
 * is open, the remote frame's readiness contract (origin, deadline, Refresh, language, the child becoming ready),
 * a state transition of `show` (the sidebar row only; the panel and Hand over stay), and the removed setting.
 * The host world's quick access service states the hosted entry (world.mjs `options.hosted`, `publishHosted`).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { readWithWorker } from 'dsh-connector-test-helpers/static/worker'
import { assertNotReady, handOverButtons, mountHeader, mountMain, world } from './cases.mjs'
import { windowView } from './frame-ready-cases.mjs'
import { ATTR, CHILD, EMBED, EXPECT, FRAME_READY, LOOPBACK, PAGE_HOST, POLISH, PORTAL, REMOTE, ROUTE, SLOT, TAG, TEXT, WAIT } from './constants.mjs'
import { HOST_CONSTANTS } from '../shell/constants.mjs'
import { byTag, hostWorld, press, textIn, withAttr } from './world.mjs'

const [en, zh] = TEXT.langs
const NON_LOOPBACK = Object.freeze([PAGE_HOST.tunnel, REMOTE.edgeHost])
const PAGE = Object.freeze({ show: true, url: REMOTE.page })
const rowCase = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)

const admitPosts = (page) => page.posts(ROUTE.admit)
const framesNaming = (nodes, needle) => byTag(nodes, TAG.iframe).filter((f) => String(f.props.src ?? '').includes(needle))
const refreshButton = (view) => byTag(view.tree(), TAG.button).find((b) => textIn(b) === POLISH.refresh.en)
const hostedRow = (page) => page.entries(SLOT.fish).filter((e) => e.options.id === PORTAL.panelId)
const hostedPanel = (page) => page.entries(SLOT.main).filter((e) => e.options.key === PORTAL.panelId)

/** The hosted window on a page at `host`, the snapshot stating `hosted`, readiness scripted (frame-ready-cases.mjs). */
async function remoteWindow(t, sdk, host, { hosted = PAGE, page = {} } = {}) {
  const w = await hostWorld(t, sdk, { hosted })
  return { w, ...(await windowView(t, w, { ...page, host })) }
}
function assertNoAdmission({ page, w }) {
  assert.deepEqual(admitPosts(page), [], 'the window POSTed the admit route beside a hosted page URL')
  assert.deepEqual(w.child.admissions, [], 'an admission was minted beside a hosted page URL')
}
/** The remote frame: src is the page URL with the view/lang fragment; the window never asked for an admission. */
async function assertRemoteFrame(v, framed = REMOTE.framed(en)) {
  assert.ok(await v.page.waitFor(() => v.frame()?.props.src === framed), 'frame src: ' + v.frame()?.props.src)
  assert.equal(byTag(v.view.tree(), TAG.iframe).length, EXPECT.once, 'frames in the window')
  assert.deepEqual(withAttr(v.view.tree(), ATTR.hostnameRefused), [], 'the hostname refusal beside a remote page')
  assertNoAdmission(v)
}
/** The loopback behaviour: one admit POST, the frame is its one-time url; the page URL is neither sent to admit nor framed. */
async function assertAdmittedFrame(v) {
  assert.ok(await v.page.waitFor(() => v.w.child.admissions.length > 0 && v.frame()?.props.src === v.w.child.admissions.at(-1).url), 'frame src: ' + v.frame()?.props.src)
  assert.equal(admitPosts(v.page).length, EXPECT.once, 'admit POSTs')
  assert.ok(![...admitPosts(v.page).map((r) => r.body ?? ''), ...v.w.child.admissions.map((a) => JSON.stringify(a))].some((text) => text.includes(REMOTE.hostname)), 'the page URL reached the admit route')
  assert.deepEqual(framesNaming(v.view.tree(), REMOTE.hostname), [], 'the page URL was framed on a loopback page')
}
/** The non-loopback behaviour without a page URL: the window POSTs admit and shows the hostname refusal, no frame. */
async function assertAdmitRefused(page, view) {
  assert.ok(await page.waitFor(() => admitPosts(page).length > 0), 'the window did not POST the admit route')
  assert.ok(await page.waitFor(() => withAttr(view.tree(), ATTR.hostnameRefused).length > 0), 'no hostname refusal: ' + textIn(view.tree()))
  assert.deepEqual(byTag(view.tree(), TAG.iframe), [], 'a frame beside the refusal')
}
/** A fresh frame (new browsing context) at `framed`, hidden until its own readiness; the old frame's message cannot reveal it. */
async function assertFreshRemoteFrame(v, stale, framed) {
  assert.ok(await v.page.waitFor(() => v.source() && v.source() !== stale), 'no fresh browsing context')
  await assertRemoteFrame(v, framed)
  assert.ok(v.hidden(), 'the fresh frame showed before its readiness')
  await v.signal({ source: stale, origin: REMOTE.origin })
  assert.ok(v.hidden(), "the old frame's readiness revealed the fresh one")
  await v.signal({ origin: REMOTE.origin })
  assert.equal(v.hidden(), false, 'readiness from the fresh frame left it hidden')
  assertNoAdmission(v)
}
/** A ready remote frame (revealed by its readiness), and its browsing context. */
async function readyRemote(v) {
  await assertRemoteFrame(v)
  await v.signal({ origin: REMOTE.origin })
  assert.equal(v.hidden(), false)
  return v.source()
}

export function registerHostedPageCases(sdk) {
  // ============================================================ DT-01: page hostname × hosted url
  for (const host of LOOPBACK) {
    rowCase(sdk, REMOTE.id.dt, 'rule 1 ' + host, `loopback page ${host}, hosted url set → POST admit once and frame its one-time url; the page URL is never sent to admit`, async (t) => {
      await assertAdmittedFrame(await remoteWindow(t, sdk, host))
    })
  }
  rowCase(sdk, REMOTE.id.dt, 'rule 2', 'loopback page, hosted url null → POST admit and frame its one-time url', async (t) => {
    await assertAdmittedFrame(await remoteWindow(t, sdk, PAGE_HOST.loopback, { hosted: REMOTE.noPage[0][1] }))
  })
  for (const [label, hosted] of REMOTE.noPage) {
    rowCase(sdk, REMOTE.id.dt, 'rule 3 ' + label, `non-loopback page, ${label} → POST admit: the hostname refusal, no frame`, async (t) => {
      const { page } = await world(t, sdk, { host: { hosted }, page: { host: PAGE_HOST.tunnel }, quickAccess: false })
      await assertAdmitRefused(page, await mountMain(page))
    })
  }
  for (const host of NON_LOOPBACK) {
    rowCase(sdk, REMOTE.id.dt, 'rule 4 ' + host, `non-loopback page ${host}, hosted url set → no admit POST; the frame is the page URL with #view=chat&lang=en, hidden until ready`, async (t) => {
      const v = await remoteWindow(t, sdk, host)
      await assertRemoteFrame(v)
      assert.ok(v.hidden(), 'the remote frame showed before its readiness')
      await v.signal({ origin: REMOTE.origin })
      assert.equal(v.hidden(), false, 'readiness from the page URL\'s origin left the frame hidden')
      await v.page.settle()
      assertNoAdmission(v)
    })
  }

  // ============================================================ ST-02: the url followed live
  rowCase(sdk, REMOTE.id.live, 'live', 'non-loopback page, window open: url null (refusal) → set (the remote frame, no reload, no admit) → another url (a fresh frame there) → null (the admission again)', async (t) => {
    const { w, page } = await world(t, sdk, { host: { hosted: REMOTE.noPage[0][1] }, page: { host: PAGE_HOST.tunnel }, quickAccess: false })
    const view = await mountMain(page)
    await assertAdmitRefused(page, view)
    const posts = admitPosts(page).length
    const src = () => byTag(view.tree(), TAG.iframe)[0]?.props.src
    w.publishHosted(PAGE)
    assert.ok(await page.waitFor(() => src() === REMOTE.framed(en)), 'no remote frame after the url arrived: ' + textIn(view.tree()))
    w.publishHosted({ show: true, url: REMOTE.newer })
    assert.ok(await page.waitFor(() => src() === REMOTE.newerFramed(en)), 'the frame did not follow the new url: ' + src())
    assert.equal(admitPosts(page).length, posts, 'a page URL asked for an admission')
    w.publishHosted(REMOTE.noPage[0][1])
    assert.ok(await page.waitFor(() => admitPosts(page).length > posts && byTag(view.tree(), TAG.iframe).length === 0), 'the url left without the admission coming back')
  })

  // ============================================================ FR-01 / ST-01: the remote frame's readiness contract
  rowCase(sdk, REMOTE.id.ready, 'origin', "only a frame-ready message from the current remote frame AND the page URL's origin reveals it", async (t) => {
    const v = await remoteWindow(t, sdk, PAGE_HOST.tunnel)
    await assertRemoteFrame(v)
    for (const [label, origin] of REMOTE.otherOrigins) { await v.signal({ origin }); assert.ok(v.hidden(), label + ' revealed the remote frame') }
    await v.signal({ source: {}, origin: REMOTE.origin })
    assert.ok(v.hidden(), 'another frame at the remote origin revealed it')
    await v.signal({ origin: REMOTE.origin, data: { ...FRAME_READY.message, version: FRAME_READY.message.version + FRAME_READY.step } })
    assert.ok(v.hidden(), 'another version revealed it')
    await v.signal({ origin: REMOTE.origin })
    assert.equal(v.hidden(), false, 'valid readiness left the frame hidden')
  })
  rowCase(sdk, REMOTE.id.ready, 'timeout + Open again', `${FRAME_READY.deadlineMs - FRAME_READY.step} ms waiting; at ${FRAME_READY.deadlineMs} ms the recovery; Open again → a fresh remote frame, still no admit POST`, async (t) => {
    const v = await remoteWindow(t, sdk, PAGE_HOST.tunnel)
    await assertRemoteFrame(v)
    await v.tick(FRAME_READY.deadlineMs - FRAME_READY.step)
    assert.ok(!v.again() && !textIn(v.view.tree()).includes(FRAME_READY.timeout), 'recovery before the deadline')
    await v.tick(FRAME_READY.step)
    assert.ok(v.hidden() && textIn(v.view.tree()).includes(FRAME_READY.timeout) && v.again(), 'no recovery at the deadline')
    const stale = v.source()
    await press(v.page, v.again())
    await assertFreshRemoteFrame(v, stale, REMOTE.framed(en))
  })
  rowCase(sdk, REMOTE.id.st, 'Refresh', 'ready remote frame –Refresh→ a fresh document at the same src, hidden until its own readiness; no admit POST', async (t) => {
    const v = await remoteWindow(t, sdk, PAGE_HOST.tunnel)
    const stale = await readyRemote(v)
    assert.ok(await v.page.waitFor(() => refreshButton(v.view)), 'no Refresh button')
    await press(v.page, refreshButton(v.view))
    await assertFreshRemoteFrame(v, stale, REMOTE.framed(en))
  })
  rowCase(sdk, REMOTE.id.st, 'language', 'ready remote frame in en –the page switches to zh→ a new document at #view=chat&lang=zh, hidden until its own readiness', async (t) => {
    const v = await remoteWindow(t, sdk, PAGE_HOST.tunnel)
    const stale = await readyRemote(v)
    v.page.setLang(zh)
    await assertFreshRemoteFrame(v, stale, REMOTE.framed(zh))
  })
  rowCase(sdk, REMOTE.id.st, 'not ready → ready', 'non-loopback page, hosted url set, child failed → state, code and Retry link, no frame, no admit POST; the child becomes ready → the remote frame', async (t) => {
    const failed = CHILD.notReady.find((s) => s.code !== null)
    const { w, page } = await world(t, sdk, { host: { hosted: PAGE, child: { status: failed } }, page: { host: PAGE_HOST.tunnel }, quickAccess: false })
    const view = await mountMain(page)
    await assertNotReady(page, view, w, failed)
    assertNoAdmission({ page, w })
    w.child.set(CHILD.ready)
    assert.ok(await page.waitFor(() => byTag(view.tree(), TAG.iframe)[0]?.props.src === REMOTE.framed(en), WAIT.followMs), 'no remote frame once ready: ' + textIn(view.tree()))
    assertNoAdmission({ page, w })
  })
  rowCase(sdk, REMOTE.id.lang, zh, 'a page opened in zh → the remote frame carries #view=chat&lang=zh', async (t) => {
    await assertRemoteFrame(await remoteWindow(t, sdk, PAGE_HOST.tunnel, { page: { lang: zh } }), REMOTE.framed(zh))
  })
  rowCase(sdk, REMOTE.id.fallback, 'services read fails', 'the services read fails on a non-loopback page with a hosted url → nothing registered, nothing framed, no admit POST', async (t) => {
    const { w, page } = await world(t, sdk, { host: { hosted: PAGE }, page: { host: PAGE_HOST.tunnel, failServices: true }, quickAccess: false })
    assert.deepEqual(page.embedDrawn().map((r) => r.slot), [], 'embed-UI registered without its services')
    assertNoAdmission({ page, w })
  })

  // ============================================================ EP-06: the removed row setting
  rowCase(sdk, REMOTE.id.removed, 'ignored', `embed-UI's row configured with the removed ${REMOTE.removedKey} on a non-loopback page, no hosted url → the admission (hostname refusal), that address never framed or answered`, async (t) => {
    const { w, page } = await world(t, sdk, { host: { hosted: REMOTE.noPage[0][1], embedConfig: { [REMOTE.removedKey]: REMOTE.removedValue } }, page: { host: PAGE_HOST.tunnel }, quickAccess: false })
    await assertAdmitRefused(page, await mountMain(page))
    assert.deepEqual(framesNaming(page.tree(), REMOTE.removedHost), [], 'the removed setting was framed')
    assert.ok(!(await w.request('GET', ROUTE.services)).text.includes(REMOTE.removedHost), 'the services answer carries the removed setting')
  })

  // ============================================================ SHOW-ST-01: show hides the sidebar row only
  rowCase(sdk, REMOTE.id.show, 'shown → hidden → shown', 'show false removes the Fishball sidebar row only: its panel stays and Open Fishball still opens it, Hand over still offers the agent; show true brings the row back', async (t) => {
    const { w, page } = await world(t, sdk, { host: { hosted: { show: true, url: null } }, quickAccess: false })
    assert.ok(await page.waitFor(() => hostedRow(page).length === EXPECT.once), 'no Fishball row while shown')
    const header = await mountHeader(page)
    assert.ok(await page.waitFor(() => handOverButtons(header).length > 0), 'no Hand over while shown')
    w.publishHosted({ show: false, url: null })
    assert.ok(await page.waitFor(() => hostedRow(page).length === 0), 'the Fishball row stayed while hidden')
    assert.equal(hostedPanel(page).length, EXPECT.once, 'the hosted panel left with the row')
    assert.ok(handOverButtons(header).length > 0, 'Hand over lost the agent while its row is hidden')
    const view = await mountMain(page)
    assert.ok(await page.waitFor(() => byTag(view.tree(), TAG.iframe).length === EXPECT.once), 'Open Fishball did not open the hidden entry\'s panel')
    w.publishHosted({ show: true, url: null })
    assert.ok(await page.waitFor(() => hostedRow(page).length === EXPECT.once), 'the Fishball row did not come back')
  })

  // ============================================================ the browser half's loopback names equal the host half's
  rowCase(sdk, REMOTE.id.loopback, 'consistency', "client.shell.js's loopbackHostnames equal the host half's LOOPBACK.hostnames", async () => {
    const { LOOPBACK: host } = await import(pathToFileURL(HOST_CONSTANTS.file).href)
    const shell = path.join(EMBED.clientDir, REMOTE.shellChunk)
    const { [shell]: read } = await readWithWorker(new URL(REMOTE.namesWorker, import.meta.url), { files: [shell] })
    assert.deepEqual(read.lists, [[...host.hostnames]], read.error ?? 'loopbackHostnames in ' + REMOTE.shellChunk)
  })
}
