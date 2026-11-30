/**
 * The contrast rows' drawn documents: fishball-ui's real client alone in the scripted DSH page
 * (../support/ui-page.mjs), its ask card dock fed one `asks` frame (../support/ask-card.mjs), or its
 * sidebar target list (../support/b-sidebar.mjs); the rendered tree and the style sheets the page
 * mounted and still holds (`world.page.styleTexts()`), written into a DSH document
 * (../support/contrast.mjs `themedDocument`: DSH's page styles, its theme, then Fishball's sheets)
 * that a real headless Chromium lays out and styles. Chromium resolves `var(--dsw-…)`,
 * `color-mix()`, the cascade and `::placeholder` as DSH's page does, so the rows measure what a user
 * sees and need no CSS evaluator.
 */
import assert from 'node:assert/strict'
import { byAttr, textOf, walk } from 'fishball-test-helpers/react-shim'
import { STAND_IN } from 'fishball-test-helpers/dsh-primitives'
import { ASK, askCard, askFrame } from '../support/ask-card.mjs'
import { sidebarPage } from '../support/b-sidebar.mjs'
import { FIXTURE, SEAM_TARGETS, frameOf, targetView } from '../support/b-targets.mjs'
import { PROBE, dshSheetCount, measure, themedDocument } from '../support/contrast.mjs'
import { PAGE_STREAM } from '../support/page-stream.mjs'
import { uiPage } from '../support/ui-page.mjs'
import { ASK_BADGE, CARD_VARIANT, HOOK, NOT_LITERAL } from './constants.mjs'

const DOCK = Object.freeze({ slot: 'conversation.input.dock', key: 'fbtest-ask-dock-' })
const json = (v) => JSON.stringify(v)

/** One open card of `variant` in Fishball's conversation dock, drawn in `lang`: its tree and live sheets. */
export async function askDocument(t, variant, lang) {
  const p = await uiPage(t, { lang })
  await p.mountAll(DOCK.key, DOCK.slot, { sessionId: FIXTURE.managerSession })
  const card = askCard({ sessionId: FIXTURE.managerSession })
  card.questions = card.questions.map((q) => ({ ...q, ...CARD_VARIANT[variant] }))
  await p.deliver(PAGE_STREAM.topic.asks, askFrame([card], FIXTURE.managerSession))
  return { tree: p.world.shim.tree(), sheets: p.world.page.styleTexts() }
}

/**
 * MULTI-3: the sidebar target list on Fishball's page (requirement G: DSH tokens only, light and
 * dark), one target per public state, the first expanded: its tree and live sheets.
 */
export async function sidebarDocument(t, lang) {
  const p = await sidebarPage(t, { lang })
  const states = Object.values(SEAM_TARGETS.state)
  const frame = await frameOf(states.map((state, i) => targetView(i, { state })), lang)
  await p.deliver(frame)
  await p.toggle(frame.targets[0].name)
  assert.equal(p.rows().length, states.length, 'precondition: one row per state')
  return { tree: p.tree(), sheets: p.world.page.styleTexts() }
}

/** A copy of `nodes` with `attr` added to every element `pick` accepts (the written HTML's handle). */
const marked = (nodes, pick, attr) => nodes.map((n) => (typeof n === 'string' ? n
  : { ...n, props: pick(n) ? { ...n.props, [attr]: '' } : n.props, children: marked(n.children ?? [], pick, attr) }))
export const BADGE_TARGET = `[${ASK_BADGE.marker}]`
export const WARNING_CONTROL_TARGET = `[${ASK_BADGE.reference}]`

/** DSH's own warning Tag, drawn on the page background as the historical contrast control. */
export function warningControl({ sheets }) {
  const props = { [STAND_IN.primitive]: HOOK.tagPrimitive, 'data-tone': ASK_BADGE.openTone, [ASK_BADGE.reference]: '' }
  return { tree: [{ tag: 'span', props, children: [ASK_BADGE.referenceText] }], sheets }
}

/** Mark the shared count, rather than a request-row count or a particular component primitive. */
export async function badgeDocument(t, variant, lang) {
  const { tree, sheets } = await askDocument(t, variant, lang)
  const [card] = byAttr(tree, ASK.card)
  assert.ok(card, 'precondition: the dock draws an ask card')
  const rowNodes = new Set([...walk([card])].map(({ node }) => node))
  const [badge] = [...walk(tree)].map(({ node }) => node).reverse().filter((node) =>
    !rowNodes.has(node) && textOf(node).trim() === ASK_BADGE.singleRequestCount)
  assert.ok(badge, 'precondition: the dock draws the total count outside the row')
  return { tree: marked(tree, (n) => n === badge, ASK_BADGE.marker), sheets }
}

/** Write the document for `theme` and probe `arg` in Chromium. */
export async function probed(drawn, theme, arg) {
  const html = themedDocument({ ...drawn, theme })
  const result = await measure(html, PROBE, { ownSheetsFrom: dshSheetCount(), notLiteral: NOT_LITERAL, ...arg })
  assert.equal(result.missing, undefined, `no element ${json(result.missing)} in the drawn card`)
  return result
}

/** The pending pile's public hooks (the whole-pile collapse, the user, 2026-11-28) and its title. */
export const PILE = Object.freeze({
  section: 'data-fishball-asks', toggle: 'data-fishball-asks-toggle', count: 'data-fishball-asks-count', rows: 'data-fishball-asks-rows',
  title: 'Waiting for you',
  /** Test-owned handle on the element whose own text is the heading title. */
  titleMarker: 'data-fbtest-pile-title',
})
export const PILE_TARGET = Object.freeze({
  root: `[${PILE.section}]`, toggle: `[${PILE.toggle}]`, count: `[${PILE.count}]`, title: `[${PILE.titleMarker}]`,
})

const ownsText = (node, text) => (node.children ?? []).some((child) => typeof child === 'string' && child.includes(text))

/**
 * The pending pile with `cards` open cards in Fishball's dock (en), folded as a fresh page shows it,
 * or unfolded with `open`: its tree (the heading title's element marked) and live sheets.
 */
export async function pileDocument(t, { cards = 1, open = false } = {}) {
  const p = await uiPage(t, { lang: 'en' })
  await p.mountAll(DOCK.key, DOCK.slot, { sessionId: FIXTURE.managerSession })
  await p.deliver(PAGE_STREAM.topic.asks, askFrame(Array.from({ length: cards }, () => askCard({ sessionId: FIXTURE.managerSession })), FIXTURE.managerSession))
  const toggleOf = () => byAttr(p.world.shim.tree(), PILE.toggle)[0]
  assert.ok(toggleOf(), 'precondition: the dock draws the pile toggle')
  if (open && String(toggleOf().props['aria-expanded']) !== 'true') {
    const node = toggleOf()
    const element = { ...node, focus() {}, blur() {} }
    node.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: element, target: element })
    await p.settle()
    assert.equal(String(toggleOf().props['aria-expanded']), 'true', 'precondition: the pile unfolded')
  }
  const tree = p.world.shim.tree()
  const [title] = [...walk(tree)].map(({ node }) => node).filter((node) => ownsText(node, PILE.title))
  assert.ok(title, 'precondition: the pile heading shows its title')
  return { tree: marked(tree, (n) => n === title, PILE.titleMarker), sheets: p.world.page.styleTexts() }
}

/** The dock with an empty `asks` frame (no pending rows). */
export async function emptyDockTree(t) {
  const p = await uiPage(t, { lang: 'en' })
  await p.mountAll(DOCK.key, DOCK.slot, { sessionId: FIXTURE.managerSession })
  await p.deliver(PAGE_STREAM.topic.asks, askFrame([], FIXTURE.managerSession))
  return p.world.shim.tree()
}
