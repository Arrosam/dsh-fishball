/**
 * Remote page URL of the hosted Fishball window (R1–R5, feat/connector-ui-remote-page-url): the
 * services field and its one warning, the window's decision table (page hostname loopback? ×
 * remotePageUrl set?), the remote frame's readiness contract, Refresh / Open again / language, and
 * the client's fallback. One test per row of USE-CASES.md "Remote page URL". Derived from the
 * requirements alone; no production code of the feature was read.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { readWithWorker } from 'dsh-connector-test-helpers/static/worker'
import { assertNotReady, mountMain, world } from './cases.mjs'
import { windowView } from './frame-ready-cases.mjs'
import { ATTR, CHILD, EMBED, EXPECT, FRAME_READY, HTTP, LOOPBACK, PAGE_HOST, POLISH, REMOTE, ROUTE, TAG, TEXT, WAIT } from './constants.mjs'
import { HOST_CONSTANTS } from '../shell/constants.mjs'
import { byTag, hostWorld, press, textIn, until, withAttr } from './world.mjs'

const [en, zh] = TEXT.langs
const NON_LOOPBACK = Object.freeze([PAGE_HOST.tunnel, REMOTE.edgeHost])
const setting = (row) => REMOTE.settings.find((s) => s.row === row)
const remote = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)
/** Host options configuring embed-UI's row with `value` (undefined = the field absent). */
const configured = (value, host = {}) => (value === undefined ? host : { ...host, embedConfig: { [REMOTE.key]: value } })

// --------------------------------------------------------------------------------------------- readers

async function servicesAnswer(w) {
  const answer = await w.request('GET', ROUTE.services)
  assert.equal(answer.status, HTTP.ok, answer.text)
  return answer.json
}
const withoutRemote = ({ [REMOTE.key]: _remote, ...rest }) => rest
const rowWarnings = (w) => w.logs.filter((l) => l.name === REMOTE.logger && l.type === REMOTE.warnType)
const admitPosts = (page) => page.posts(ROUTE.admit)
/** Whether any request body or admission the child saw names the remote page. */
const remoteSentToAdmit = (page, w) => [...admitPosts(page).map((r) => r.body ?? ''), ...w.child.admissions.map((a) => JSON.stringify(a))].some((text) => text.includes(REMOTE.hostname))
const framesNaming = (nodes, needle) => byTag(nodes, TAG.iframe).filter((f) => String(f.props.src ?? '').includes(needle))
const refreshButton = (view) => byTag(view.tree(), TAG.button).find((b) => textIn(b) === POLISH.refresh.en)

/** The hosted window on a page at `host`, embed-UI configured with `value`, readiness scripted (frame-ready-cases.mjs). */
async function remoteWindow(t, sdk, host, { value = REMOTE.page, page = {} } = {}) {
  const w = await hostWorld(t, sdk, configured(value))
  return { w, ...(await windowView(t, w, { ...page, host })) }
}

/** The remote frame: src is the remote page with the view/lang fragment; the window never asked for an admission. */
async function assertRemoteFrame(v, lang = en) {
  assert.ok(await v.page.waitFor(() => v.frame()?.props.src === REMOTE.framed(lang)), 'frame src: ' + v.frame()?.props.src)
  assert.equal(byTag(v.view.tree(), TAG.iframe).length, EXPECT.once, 'frames in the window')
  assert.deepEqual(withAttr(v.view.tree(), ATTR.hostnameRefused), [], 'the hostname refusal beside a remote page')
  assertNoAdmission(v)
}
function assertNoAdmission({ page, w }) {
  assert.deepEqual(admitPosts(page), [], 'the window POSTed the admit route beside a remote page')
  assert.deepEqual(w.child.admissions, [], 'an admission was minted beside a remote page')
}
/** Today's loopback behaviour: one admit POST, the frame is its one-time url; the remote page is neither sent to admit nor framed. */
async function assertAdmittedFrame(v) {
  assert.ok(await v.page.waitFor(() => v.w.child.admissions.length > 0 && v.frame()?.props.src === v.w.child.admissions.at(-1).url), 'frame src: ' + v.frame()?.props.src)
  assert.equal(admitPosts(v.page).length, EXPECT.once, 'admit POSTs')
  assert.equal(remoteSentToAdmit(v.page, v.w), false, 'the configured page reached the admit route')
  assert.deepEqual(framesNaming(v.view.tree(), REMOTE.hostname), [], 'the configured page was framed on a loopback page')
}
/** A page fetch that answers the services read with `rewrite(answer)` (the host half as another version would answer). */
const servicesRewritten = (rewrite) => async (pathname, _signal, send) => {
  const reply = await send()
  if (pathname !== ROUTE.services) return reply
  return new Response(JSON.stringify(rewrite(await reply.json())), { status: reply.status, headers: reply.headers })
}
/** Today's non-loopback behaviour: the window POSTs admit and shows the hostname refusal, no frame. */
async function assertAdmitRefused(page) {
  const view = await mountMain(page)
  assert.ok(await page.waitFor(() => admitPosts(page).length > 0), 'the window did not POST the admit route')
  assert.ok(await page.waitFor(() => withAttr(view.tree(), ATTR.hostnameRefused).length > 0), 'no hostname refusal: ' + textIn(view.tree()))
  assert.deepEqual(byTag(view.tree(), TAG.iframe), [], 'a frame beside the refusal')
}
/** A fresh frame (new browsing context) at the remote src for `lang`, hidden until its own readiness; the old frame's message cannot reveal it. */
async function assertFreshRemoteFrame(v, stale, lang = en) {
  assert.ok(await v.page.waitFor(() => v.source() && v.source() !== stale), 'no fresh browsing context')
  await assertRemoteFrame(v, lang)
  assert.ok(v.hidden(), 'the fresh frame showed before its readiness')
  await v.signal({ source: stale, origin: REMOTE.origin })
  assert.ok(v.hidden(), "the old frame's readiness revealed the fresh one")
  await v.signal({ origin: REMOTE.origin })
  assert.equal(v.hidden(), false, 'readiness from the fresh frame left it hidden')
  assertNoAdmission(v)
}

export function registerRemotePageCases(sdk) {
  // ============================================================ R1/R2: the setting → the services answer, the warning
  for (const s of REMOTE.settings) {
    remote(sdk, REMOTE.id.setting, s.row, `${s.label}: ${JSON.stringify(s.value)} → services remotePageUrl ${JSON.stringify(s.href)}; ${s.warns} warning(s) by ${REMOTE.logger}, never holding the value`, async (t) => {
      const w = await hostWorld(t, sdk, configured(s.value))
      const services = await servicesAnswer(w)
      assert.ok(Object.hasOwn(services, REMOTE.key), 'no remotePageUrl field: ' + JSON.stringify(services))
      assert.equal(services[REMOTE.key], s.href)
      assert.equal((await servicesAnswer(w))[REMOTE.key], s.href, 'a second read answers differently')
      await until(() => rowWarnings(w).length > s.warns, WAIT.quietMs)
      assert.equal(rowWarnings(w).length, s.warns, 'warnings: ' + JSON.stringify(rowWarnings(w)))
      if (s.warns) assert.deepEqual(w.logs.filter((l) => l.text.includes(REMOTE.marker)), [], 'a log line holds the configured value')
    })
  }
  remote(sdk, REMOTE.id.fields, 'unchanged', 'a valid setting adds remotePageUrl and leaves every other field of the services answer as without it', async (t) => {
    const unset = await servicesAnswer(await hostWorld(t, sdk))
    const set = await servicesAnswer(await hostWorld(t, sdk, configured(REMOTE.page)))
    assert.deepEqual(Object.keys(set).sort(), [...ROUTE.servicesKeys].sort())
    assert.deepEqual(withoutRemote(set), withoutRemote(unset))
    assert.equal(set[REMOTE.key], REMOTE.href)
  })
  for (const a of REMOTE.availability) {
    remote(sdk, REMOTE.id.availability, a.label, `${a.label}: a valid setting is still answered as its href`, async (t) => {
      const services = await servicesAnswer(await hostWorld(t, sdk, configured(REMOTE.page, a.host)))
      assert.equal(services[REMOTE.key], REMOTE.href)
    })
  }

  // ============================================================ R3 DT-01: page hostname × remotePageUrl
  for (const host of LOOPBACK) {
    remote(sdk, REMOTE.id.dt, 'rule 1 ' + host, `loopback page ${host}, remote page set → POST admit once and frame its one-time url; the remote URL is never sent to admit`, async (t) => {
      await assertAdmittedFrame(await remoteWindow(t, sdk, host))
    })
  }
  remote(sdk, REMOTE.id.dt, 'rule 2', 'loopback page, remotePageUrl null (credentials-bearing setting) → POST admit and frame its one-time url', async (t) => {
    await assertAdmittedFrame(await remoteWindow(t, sdk, PAGE_HOST.loopback, { value: setting(REMOTE.credentialsRow).value }))
  })
  for (const s of REMOTE.nullOnPage.map(setting)) {
    remote(sdk, REMOTE.id.dt, 'rule 3 ' + s.label, `non-loopback page, setting ${s.label} (remotePageUrl null) → POST admit as today: the hostname refusal, no frame`, async (t) => {
      const { page } = await world(t, sdk, { host: configured(s.value), page: { host: PAGE_HOST.tunnel }, quickAccess: false })
      await assertAdmitRefused(page)
      assert.deepEqual(framesNaming(page.tree(), REMOTE.marker), [], 'the configured value was framed')
    })
  }
  for (const host of NON_LOOPBACK) {
    remote(sdk, REMOTE.id.dt, 'rule 4 ' + host, `non-loopback page ${host}, remote page set → no admit POST; the frame is the remote page with #view=chat&lang=en, hidden until ready`, async (t) => {
      const v = await remoteWindow(t, sdk, host)
      await assertRemoteFrame(v)
      assert.ok(v.hidden(), 'the remote frame showed before its readiness')
      await v.signal({ origin: REMOTE.origin })
      assert.equal(v.hidden(), false, 'readiness from the remote origin left the frame hidden')
      await v.page.settle()
      assertNoAdmission(v)
    })
  }

  // ============================================================ R3: the remote frame's readiness contract
  remote(sdk, REMOTE.id.ready, 'origin', "only a frame-ready message from the current remote frame AND the remote page's origin reveals it", async (t) => {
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
  remote(sdk, REMOTE.id.ready, 'timeout + Open again', `${FRAME_READY.deadlineMs - FRAME_READY.step} ms waiting; at ${FRAME_READY.deadlineMs} ms the recovery and Open again; Open again → a fresh remote frame, still no admit POST`, async (t) => {
    const v = await remoteWindow(t, sdk, PAGE_HOST.tunnel)
    await assertRemoteFrame(v)
    await v.tick(FRAME_READY.deadlineMs - FRAME_READY.step)
    assert.ok(!v.again() && !textIn(v.view.tree()).includes(FRAME_READY.timeout), 'recovery before the deadline')
    await v.tick(FRAME_READY.step)
    assert.ok(v.hidden(), 'the timed-out frame is visible')
    assert.ok(textIn(v.view.tree()).includes(FRAME_READY.timeout), 'no timeout heading')
    assert.ok(v.again(), 'no enabled Open again button')
    const stale = v.source()
    await press(v.page, v.again())
    await assertFreshRemoteFrame(v, stale)
    assert.ok(!v.again(), 'the fresh frame kept the recovery')
  })

  // ============================================================ R4 ST-01: Refresh, language, the child becoming ready
  remote(sdk, REMOTE.id.st, 'Refresh', 'ready remote frame –Refresh→ a fresh document at the same src, hidden until its own readiness; no admit POST', async (t) => {
    const v = await remoteWindow(t, sdk, PAGE_HOST.tunnel)
    await assertRemoteFrame(v)
    await v.signal({ origin: REMOTE.origin })
    assert.equal(v.hidden(), false)
    const stale = v.source()
    assert.ok(await v.page.waitFor(() => refreshButton(v.view)), 'no Refresh button')
    await press(v.page, refreshButton(v.view))
    await assertFreshRemoteFrame(v, stale)
  })
  remote(sdk, REMOTE.id.st, 'language', 'ready remote frame in en –the page switches to zh→ a NEW document at #view=chat&lang=zh, hidden until its own readiness; no admit POST', async (t) => {
    const v = await remoteWindow(t, sdk, PAGE_HOST.tunnel)
    await assertRemoteFrame(v, en)
    await v.signal({ origin: REMOTE.origin })
    assert.equal(v.hidden(), false)
    const stale = v.source()
    v.page.setLang(zh)
    await assertFreshRemoteFrame(v, stale, zh)
  })
  remote(sdk, REMOTE.id.st, 'not ready → ready', 'non-loopback page, remote page set, child failed → state, code and Retry link, no frame, no admit POST; the child becomes ready → the remote frame, still no admit POST', async (t) => {
    const failed = CHILD.notReady.find((s) => s.code !== null)
    const { w, page } = await world(t, sdk, { host: configured(REMOTE.page, { child: { status: failed } }), page: { host: PAGE_HOST.tunnel }, quickAccess: false })
    const view = await mountMain(page)
    await assertNotReady(page, view, w, failed)
    assertNoAdmission({ page, w })
    w.child.set(CHILD.ready)
    assert.ok(await page.waitFor(() => byTag(view.tree(), TAG.iframe)[0]?.props.src === REMOTE.framed(en), WAIT.followMs), 'no remote frame once ready: ' + textIn(view.tree()))
    assertNoAdmission({ page, w })
  })

  // ============================================================ EP-04: the page language
  remote(sdk, REMOTE.id.lang, zh, 'a page opened in zh → the remote frame carries #view=chat&lang=zh', async (t) => {
    await assertRemoteFrame(await remoteWindow(t, sdk, PAGE_HOST.tunnel, { page: { lang: zh } }), zh)
  })

  // ============================================================ R5 EP-05: without the host half
  remote(sdk, REMOTE.id.fallback, 'services read fails', 'the services read fails on a non-loopback page with a remote page configured → nothing registered, nothing framed, no admit POST', async (t) => {
    const { w, page } = await world(t, sdk, { host: configured(REMOTE.page), page: { host: PAGE_HOST.tunnel, failServices: true }, quickAccess: false })
    assert.deepEqual(page.embedDrawn().map((r) => r.slot), [], 'embed-UI registered without its services')
    assertNoAdmission({ page, w })
  })
  // Field absent: assumption (R5), a host half older than this feature reads as remotePageUrl null.
  // Unparsable: a string the browser cannot parse as a URL is unset, and the window does not throw.
  for (const [part, rewrite] of [['field absent', withoutRemote], ['unparsable', (answer) => ({ ...answer, [REMOTE.key]: REMOTE.unparsable })]]) {
    remote(sdk, REMOTE.id.fallback, part, `a services answer with remotePageUrl ${part} on a non-loopback page → POST admit as today: the hostname refusal, no frame, no page error`, async (t) => {
      const { page } = await world(t, sdk, { host: configured(REMOTE.page), page: { host: PAGE_HOST.tunnel, interceptFetch: servicesRewritten(rewrite) }, quickAccess: false })
      await assertAdmitRefused(page)
      assert.deepEqual(page.errors, [], 'the page reported an error')
    })
  }

  // ============================================================ the browser half's loopback names equal the host half's
  remote(sdk, REMOTE.id.loopback, 'consistency', "client.shell.js's loopbackHostnames equal the host half's LOOPBACK.hostnames", async () => {
    const { LOOPBACK: host } = await import(pathToFileURL(HOST_CONSTANTS.file).href)
    const shell = path.join(EMBED.clientDir, REMOTE.shellChunk)
    const { [shell]: read } = await readWithWorker(new URL(REMOTE.namesWorker, import.meta.url), { files: [shell] })
    assert.deepEqual(read.lists, [[...host.hostnames]], read.error ?? 'loopbackHostnames in ' + REMOTE.shellChunk)
  })
}
