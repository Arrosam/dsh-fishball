/**
 * Open in new window (constants.mjs OPEN_WINDOW; PLAN.md Q7, U8). Techniques: a decision table over the window —
 * the hosted row framing a url (H1, loopback and other page names), its admission (H3), the hostname refusal (H4),
 * the child not ready (H6), no instance; a quick access row (A1) with and without credentialless support — giving
 * the button present or absent; EP of the language (the en / zh label and the opened url's lang); a click opens
 * exactly once, with the frame's url.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { mainEntries, mountMain, openThenLoseInstance, world } from './cases.mjs'
import { windowView } from './frame-ready-cases.mjs'
import { ATTR, CHILD, OPEN_WINDOW as O, PAGE_HOST, REMOTE, SLOT, TAG, TEXT, WAIT, WINDOW } from './constants.mjs'
import { byTag, hostWorld, press, textIn, withAttr } from './world.mjs'

const [en, zh] = TEXT.langs
const URL_SET = Object.freeze({ show: true, url: REMOTE.page })
const NO_URL = REMOTE.noPage[0][1]
const rowCase = (sdk, part, title, fn) => test(caseName(sdk, O.id, part, title), { timeout: WAIT.testMs }, fn)
const openButtons = (view, lang) => byTag(view.tree(), TAG.button).filter((b) => [b.props[ATTR.ariaLabel], b.props.title, textIn(b)].includes(O.label[lang]))
/** One button labelled in `lang`; its click calls window.open(url, target, features) exactly once. */
async function assertOpens(page, view, url, lang = en) {
  assert.ok(await page.waitFor(() => openButtons(view, lang).length === 1), 'no single Open in new window button: ' + textIn(view.tree()))
  await press(page, openButtons(view, lang)[0])
  assert.deepEqual(page.opened, [[url, O.target, O.features]])
}
/** Once `shown` holds, the window has no Open in new window button in either language. */
async function assertNoOpen(page, view, shown) {
  assert.ok(await page.waitFor(shown), 'the window did not reach its state: ' + textIn(view.tree()))
  assert.deepEqual(TEXT.langs.flatMap((lang) => openButtons(view, lang)), [], 'an Open in new window button')
}
const quickAccessView = (page) => page.mount(SLOT.main, {}, (entry) => entry === mainEntries(page)[0])

export function registerOpenWindowCases(sdk) {
  for (const [host, lang] of [[PAGE_HOST.loopback, en], [PAGE_HOST.tunnel, zh]]) {
    rowCase(sdk, 'H1 ' + host + ' ' + lang, `the hosted row framing its url on ${host} in ${lang} → "${O.label[lang]}" opens the frame's src (#view=chat&lang=${lang}) once`, async (t) => {
      const v = await windowView(t, await hostWorld(t, sdk, { hosted: URL_SET }), { host, lang })
      await v.signal({ origin: REMOTE.origin })
      assert.equal(v.frame().props.src, REMOTE.framed(lang))
      await assertOpens(v.page, v.view, REMOTE.framed(lang), lang)
    })
  }
  for (const [part, host, hosted, child, shown] of [
    ['H3 admission', PAGE_HOST.loopback, NO_URL, CHILD.ready, (view) => byTag(view.tree(), TAG.iframe).length > 0],
    ['H4 hostname refused', PAGE_HOST.tunnel, NO_URL, CHILD.ready, (view) => withAttr(view.tree(), ATTR.hostnameRefused).length > 0],
    ['H6 child not ready', PAGE_HOST.tunnel, URL_SET, CHILD.notReady[1], (view) => withAttr(view.tree(), ATTR.embedState).length > 0],
  ]) {
    rowCase(sdk, part, `${part}: no Open in new window`, async (t) => {
      const { page } = await world(t, sdk, { host: { hosted, child: { status: child } }, page: { host }, quickAccess: false })
      const view = await mountMain(page)
      await assertNoOpen(page, view, () => shown(view))
    })
  }
  rowCase(sdk, 'no instance', 'the hint (the instance gone): no Open in new window', async (t) => {
    const { w, page } = await world(t, sdk, { host: { hosted: NO_URL }, quickAccess: false })
    const view = await openThenLoseInstance(page, w)
    await assertNoOpen(page, view, () => withAttr(view.tree(), ATTR.noInstance).length > 0)
  })

  rowCase(sdk, 'A1', `a quick access row → its frame keeps sandbox ${O.quickAccessSandbox} and credentialless; "${O.label.en}" opens the row's url once`, async (t) => {
    const { page } = await world(t, sdk)
    const view = await quickAccessView(page)
    assert.ok(await page.waitFor(() => withAttr(view.tree(), WINDOW.frame).length > 0), 'no quick access frame')
    const { props } = withAttr(view.tree(), WINDOW.frame)[0]
    assert.deepEqual([props.sandbox, ![undefined, false].includes(props.credentialless)], [O.quickAccessSandbox, true], JSON.stringify(props))
    await assertOpens(page, view, WINDOW.url)
  })
  rowCase(sdk, 'A1 without credentialless', `a browser without credentialless → no quick access frame, "${O.label.en}" still opens the row's url once`, async (t) => {
    const prepare = ({ sandbox, window }) => { sandbox.HTMLIFrameElement = window.HTMLIFrameElement = class {} }
    const { page } = await world(t, sdk, { page: { prepare } })
    const view = await quickAccessView(page)
    await assertOpens(page, view, WINDOW.url)
    assert.deepEqual(withAttr(view.tree(), WINDOW.frame), [], 'a quick access frame without credentialless support')
  })
}
