/**
 * The card "Connected tools for watch checks" (Approvals tab; docs/design/simple-watch): core's setting `checkTools`, the exact names of
 * the connected (MCP) tools a watch's check may use. Requirements: one switch for each tool connected now (GET api/fishball/check-tools)
 * and for each named one that is not, marked as not connected; a switch writes the whole list at once; names are never typed; without any
 * tool, and when the list cannot be read, the card says so. Techniques: DT (connected x named), ST (on, off), EP (en, zh; stored values).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CORE, MARK, TAB } from './constants.mjs'
import { loadSettings, set, settingsWorld, textOf } from './page.mjs'

const CARD_KEY = 'fb.card.checkTools'
const ITEM = 'data-fishball-check-tool'
const PATH = 'api/fishball/check-tools'
const [SEARCH, SEND, GONE] = ['mcp__mail__search', 'mcp__mail__send_email', 'mcp__gone__tool']
const WORDS = Object.freeze({
  en: { title: 'Connected tools for watch checks', warns: /without asking you/, gone: /not connected/i, none: /No external tools are connected/, unavailable: /unavailable/i },
  zh: { title: '观察检查可用的外部工具', warns: /都不会询问你/, gone: /未连接/, none: /没有已连接的外部工具/, unavailable: /不可用|无法/ },
})
async function open(t, { tools, stored, lang = 'en', answer = { status: 200, json: { tools } } }) {
  const world = settingsWorld({ lang, core: stored === undefined ? {} : { checkTools: stored } })
  world.route(PATH, () => answer, { method: 'GET' })
  const page = await loadSettings(t, world)
  await page.openPlugin()
  await page.selectTab(TAB.approvals)
  await page.settled()
  return page
}
const card = (page) => page.card(CARD_KEY)
const items = (page) => page.within(card(page), (n) => n.props?.[ITEM] !== undefined)
const switchOf = (page, name) => items(page).filter((n) => n.props[ITEM] === name).flatMap((item) => page.within(item, (n) => n.props[MARK.primitive] === MARK.switch))[0]
/** [name, on, marked as not connected] of each line. */
const lines = (page, gone) => items(page).map((n) => [n.props[ITEM], switchOf(page, n.props[ITEM]).props.checked, gone.test(textOf(n))])

export function registerCheckToolsCases() {
  for (const [lang, words] of Object.entries(WORDS)) {
    caseTest('SET-CHECKTOOLS-DT-01', 'connected x named, ' + lang, 'every connected tool and every named one has one line, sorted; the named ones are on, one that is not connected is marked and can still be switched off; nothing is typed or written by itself', async (t) => {
      const page = await open(t, { tools: [SEND, SEARCH], stored: [SEND, GONE], lang })
      assert.deepEqual(lines(page, words.gone), [[GONE, true, true], [SEARCH, false, false], [SEND, true, false]])
      const text = textOf(card(page))
      assert.ok(text.includes(words.title), text)
      assert.match(text, words.warns)
      assert.deepEqual([page.within(card(page), (n) => n.tag === 'input' && n.props.type !== 'checkbox').length, page.writes()], [0, []])
    })
    caseTest('SET-CHECKTOOLS-EP-01', 'nothing to show, ' + lang, 'without a connected or named tool the card says there is none; when the list cannot be read it says so, and the named ones stay to be switched off without being called not connected', async (t) => {
      assert.match(textOf(card(await open(t, { tools: [], lang }))), words.none)
      for (const answer of [{ status: 500, json: { ok: false } }, { status: 200, json: { tools: 'mcp__x' } }]) {
        const page = await open(t, { answer, lang })
        assert.match(textOf(card(page)), words.unavailable)
        assert.doesNotMatch(textOf(card(page)), words.none)
      }
      assert.deepEqual(lines(await open(t, { answer: { status: 500, json: {} }, stored: [GONE], lang }), words.gone), [[GONE, true, false]])
    })
  }
  caseTest('SET-CHECKTOOLS-ST-01', 'on and off', 'each switch writes the whole new list at once, in core alone: on adds the exact name, off takes that name off and leaves the others, connected or not', async (t) => {
    const page = await open(t, { tools: [SEARCH, SEND], stored: [GONE] })
    const writes = []
    for (const [name, on, list] of [[SEND, true, [GONE, SEND]], [SEARCH, true, [GONE, SEND, SEARCH]], [GONE, false, [SEND, SEARCH]], [SEND, false, [SEARCH]], [SEARCH, false, []]]) {
      switchOf(page, name).props.onChange(on)
      writes.push({ ns: CORE.namespace, ops: [set(['checkTools'], list)] })
      assert.ok(await page.until(() => JSON.stringify(page.coreValue().checkTools) === JSON.stringify(list)), name + ' ' + on + ': ' + JSON.stringify(page.coreValue()))
      assert.equal(switchOf(page, name)?.props.checked ?? false, on)
    }
    assert.deepEqual(page.writes(), writes)
    assert.deepEqual(items(page).map((n) => n.props[ITEM]), [SEARCH, SEND], 'one that is not connected and off is gone')
  })
  caseTest('SET-CHECKTOOLS-EP-03', 'other names', 'a stored name that is no connected tool\'s (it does not start with mcp__) gives a check nothing and has no line; the others keep theirs', async (t) => {
    const page = await open(t, { tools: [SEARCH], stored: ['write', GONE, 'MCP__mail__search', 'mcp_mail', SEARCH] })
    assert.deepEqual(lines(page, WORDS.en.gone), [[GONE, true, true], [SEARCH, true, false]])
    assert.match(textOf(card(await open(t, { tools: [], stored: ['write'] }))), WORDS.en.none)
  })
  caseTest('SET-CHECKTOOLS-EP-02', 'stored value', 'a stored value that is no list, or holds something that is no text, shows as nothing named', async (t) => {
    for (const stored of ['mcp__mail__search', { 0: SEARCH }, null, [7, null]]) assert.deepEqual(lines(await open(t, { tools: [SEARCH], stored }), WORDS.en.gone), [[SEARCH, false, false]], JSON.stringify(stored))
  })
}
