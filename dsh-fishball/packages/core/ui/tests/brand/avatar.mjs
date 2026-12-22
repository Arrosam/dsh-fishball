/**
 * GENTLE-TOOLS avatar rows' harness: fishball-page's real client (../support/nav-page.mjs navPage)
 * with core's settings form (main's appearance since 2026-12-21; the logo theme before), then the page's own style rules laid out in a headless
 * Chromium (motion.mjs evaluateHtml) over a minimal conversation inside data-slot main.conversation.
 * MSG-USER re-baseline: 'reply' is Fishball's message row (data-chat-flow-kind fishball-message >
 * conversation.chat.node > div[data-fishball-message], the bubble > the Markdown block); 'expanded' is a
 * native reply seat (assistant-step / response), which must stay out of layout even when DSH opens it;
 * 'other-part' is a reasoning step. Outside main.conversation, 'outside' (a message row) and 'plain' (an
 * assistant reply) are rows the rules must not reach; 'plain' is the unstyled baseline. The <html>
 * attributes and inline custom properties are the ones the page set on the scripted <html>; a dark case adds DSH's
 * body[data-ds-dark-theme].
 *
 * The configForms face is DSH's ConfigForm (dsh-client-ui-settings config-form-types.d.ts):
 * get(entryId) -> {getSnapshot(), subscribe(fn) -> dispose}; the snapshot's value is core's section.
 * Only 'fishball-core' is served; any other entry id answers undefined (the LITE harness does so too).
 */
import { navPage } from '../support/nav-page.mjs'
import { AVATAR } from '../support/brand.mjs'
import { inlineStyle, noDrawingStream, recordWrites, servePageStream } from '../support/appearance-page.mjs'
import { HOOK } from '../main-appearance/constants.mjs'
import { evaluateHtml } from './motion.mjs'
import { Node } from './hide.mjs'

/** A served ConfigForm whose value a case can change (every listener is told, as DSH does). */
function coreForm(value) {
  const listeners = new Set()
  const snap = (v) => Object.freeze({ status: AVATAR.form.ready, value: v, base: undefined, user: v, revision: AVATAR.form.revision, writable: true })
  let snapshot = snap(value)
  return {
    face: { getSnapshot: () => snapshot, subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) } },
    set(next) { snapshot = snap(next); for (const fn of [...listeners]) fn() },
    get listeners() { return listeners.size },
  }
}

/**
 * A settings-section-like element carrying core's settings hook (AVATAR.settingsHook), put in the
 * document the page queries: document.querySelector / querySelectorAll answer it for any simple
 * selector it matches (hide.mjs's Node), so a page that looked the hook up would find it.
 */
function settingsSection(sandbox) {
  const body = new Node('div')
  const section = new Node(AVATAR.settingsSection.tag, { [AVATAR.settingsHook]: AVATAR.settingsSection.value })
  body.appendChild(section)
  const writes = new Set()
  recordWrites(section, writes)
  const doc = sandbox.document
  const [ownAll, ownOne] = [doc.querySelectorAll.bind(doc), doc.querySelector.bind(doc)]
  doc.querySelectorAll = (selector) => [...ownAll(selector), ...body.querySelectorAll(selector)]
  doc.querySelector = (selector) => ownOne(selector) ?? body.querySelector(selector)
  return { element: section, writes }
}

/**
 * One Fishball page. Options: 'settings' core's stored section (e.g. {appearance}, {brandStyle}), 'forms' false
 * for a client without configForms, 'value' false for a served form with no value yet, 'section' true
 * to put a settings-section-like [data-fishball-brand] element in the same document (`p.section`),
 * 'page' further navPage options (`owner`, `react`). Main has no drawing (its first strip frame has come).
 */
export async function avatarPage(t, { settings = {}, forms = true, value = true, section: withSection = false, page: pageOptions = {} } = {}) {
  const form = coreForm(value ? settings : undefined)
  const names = new Set()
  const rootStyle = inlineStyle()
  let section = null
  const page = await navPage(t, {
    ...pageOptions,
    primitives: { FISH_LOGO_PATH: AVATAR.dshPath, FISH_LOGO_VIEWBOX: AVATAR.dshViewBox },
    prepare(sandbox, ctx) {
      sandbox.document.documentElement.style = rootStyle
      recordWrites(sandbox.document.documentElement, names)
      if (withSection) section = settingsSection(sandbox)
      servePageStream(ctx, noDrawingStream())
      // Every other namespace keeps nav-page's forms (DSH answers a form for each, the page reads `locale`).
      const native = ctx.configForms
      if (forms) ctx.configForms = { get: (entryId) => (entryId === AVATAR.namespace ? form.face : native.get(entryId)) }
    },
  })
  const htmlAttrs = () => [...names].filter((n) => page.html.hasAttribute(n)).map((n) => [n, page.html.getAttribute(n)])
  const root = () => ({ attrs: htmlAttrs(), style: rootStyle.cssText })
  return {
    page, form, section, rootStyle,
    /** Every attribute name the page ever wrote on <html>. */
    htmlWrites: () => [...names],
    /** <html data-fishball-main-icon> (the shown icon key). */
    mainIcon: () => page.html.getAttribute(HOOK.mainIcon),
    rootVar: (name) => rootStyle.getPropertyValue(name),
    /** Changes core's stored section live (a form notification), then lets the page react. */
    async configure(next) { form.set(next); await page.settle() },
    /** The computed pseudo-element styles of the conversation rows in Chromium (`dark`: DSH's body[data-ds-dark-theme]). */
    measure: ({ dark = false } = {}) => measureRows(root(), page.styles(), dark),
    measureChat: (reduced) => evaluateHtml(documentOf(root(), page.styles()), CHAT_PROBE, reduced, AVATAR.pageAttr),
    measureTail: (reduced) => evaluateHtml(documentOf(root(), [tailStyle, ...page.styles()], tail), TAIL_PROBE, reduced),
  }
}

/** The computed rows (PROBE) of a page whose <html> is `root` ({attrs, style}), in Chromium. Shared with ../main-appearance/page.mjs. */
export const measureRows = (root, styles, dark = false) => evaluateHtml(documentOf(root, styles, '', dark), PROBE)

const escapeAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
/** One chat row as DSH marks it: kind, an optional group part, the node slot, and its content (the message row's bubble carries its hook). */
const row = (role, kind, part) => '<div data-fbtest-row="' + role + '" data-chat-flow-kind="' + kind + '"' + (part ? ' data-chat-group-part="' + part + '"' : '') + ' data-chat-turn="1">' +
  '<div data-slot="' + AVATAR.row.node + '" style="display:contents"><div data-fbtest-bubble' + (kind === AVATAR.row.kind ? ' ' + AVATAR.row.bubble : '') + '><div><p>fbtest reply</p></div></div></div></div>'
const message = (role) => row(role, AVATAR.row.kind)
const reply = (role) => row(role, AVATAR.row.reply, AVATAR.row.part)
// Seed native seats without hidden attributes: closing a control by default must not pass.
const control = '<div data-fbtest-row="process" data-chat-flow-kind="turn-process" data-chat-turn="1">' +
  '<button data-turn-process="1" data-open aria-expanded="true">Show process</button></div>'
const step = '<div data-fbtest-row="step" data-step-process data-chat-turn="1">' +
  '<button data-process-activity="tool" aria-expanded="true">Called tools</button></div>'
const conversation = row('owner', 'user') + control + reply('expanded') + step +
  row('other-part', AVATAR.row.reply, AVATAR.row.otherPart) + row('tool', 'tool-call') + message('reply')
// The host flex rule competes with the browser's default [hidden] style.
const tailStyle = '[data-turn-tail] > [data-clock="end"] { display: flex }'
const tail = '<div data-chat-flow-kind="turn-tail" data-chat-turn="1"><div data-turn-tail>' +
  '<button>Copy</button><div data-clock="end" hidden><button>Time</button></div></div></div>'
/** The test document: <html> with the page's attributes and inline style, DSH's tokens, the page's sheets, the rows. */
function documentOf({ attrs, style }, styles, footer = '', dark = false) {
  const html = attrs.map(([n, v]) => ' ' + n + '="' + escapeAttr(v) + '"').join('') + (style ? ' style="' + escapeAttr(style) + '"' : '')
  // Distinct colours for the two DSH tokens the requirement names, so the painted colour is observable.
  const tokens = ':root{' + AVATAR.tokens.map(([name, colour]) => name + ':' + colour).join(';') + '}'
  return '<!doctype html><html' + html + '><head><meta charset="utf-8"><style>' + tokens + '</style>' +
    styles.map((s) => '<style>' + s + '</style>').join('') + '</head><body' + (dark ? ' data-ds-dark-theme' : '') + '>' +
    '<div data-slot="' + AVATAR.row.conversation + '">' + conversation + footer + '</div>' +
    '<div>' + message('outside') + reply('plain') + '</div></body></html>'
}

const TAIL_PROBE = String(function probeTail() {
  const clock = document.querySelector('[data-turn-tail] > [data-clock="end"][hidden]')
  const copy = document.querySelector('[data-turn-tail] > button')
  const time = clock.querySelector('button')
  const snapshot = () => {
    copy.focus()
    const focused = document.activeElement === copy
    time.focus()
    return { focused, display: getComputedStyle(clock).display, timeFocused: document.activeElement === time }
  }
  const hidden = snapshot()
  clock.hidden = false
  const shown = snapshot()
  clock.hidden = true
  return { hidden, shown, hiddenAgain: snapshot() }
})

const CHAT_PROBE = String(function probeChat(pageAttr) {
  // A box at opacity zero still takes space and a transparent button can still take focus.
  const inLayout = (el) => el.getClientRects().length > 0
  const snapshot = () => {
    const rows = [...document.querySelectorAll('[data-fbtest-row]')]
    const boxes = rows.filter((el) => [el, ...el.querySelectorAll('*')].some(inLayout)).map((el) => el.dataset.fbtestRow)
    const focus = []
    for (const button of document.querySelectorAll('button')) {
      button.focus()
      if (document.activeElement === button) focus.push(button.closest('[data-fbtest-row]').dataset.fbtestRow)
    }
    return { boxes, focus }
  }
  // Also check the live interval before DSH adds the turn control and the final bubble.
  const process = document.querySelector('[data-fbtest-row="process"]')
  const bubble = document.querySelector('[data-fbtest-row="reply"]')
  const owner = document.querySelector('[data-fbtest-row="owner"]')
  process.remove()
  bubble.remove()
  const live = snapshot()
  owner.after(process)
  owner.parentElement.append(bubble)
  const chat = snapshot()
  document.documentElement.removeAttribute(pageAttr)
  return { live, chat, ordinary: snapshot() }
})

/** Every row's ::before and ::after, the row's own box and its content box (the bubble seat), by data-fbtest-row. */
const PROBE = String(function probe() {
  const decode = (value) => {
    const m = /url\("?(data:[^")]*)"?\)/.exec(value || '')
    if (!m) return null
    const url = m[1]
    const comma = url.indexOf(',')
    const body = url.slice(comma + 1)
    return /;base64$/.test(url.slice(0, comma)) ? atob(body) : decodeURIComponent(body)
  }
  const out = {}
  for (const el of document.querySelectorAll('[data-fbtest-row]')) {
    const before = getComputedStyle(el, '::before')
    const after = getComputedStyle(el, '::after')
    const own = getComputedStyle(el)
    const seat = el.querySelector('[data-fbtest-bubble]')
    const inner = seat ? getComputedStyle(seat) : null
    const mask = [before.maskImage, before.webkitMaskImage].find((v) => v && v !== 'none') || 'none'
    out[el.dataset.fbtestRow] = {
      before: { content: before.content, contentSvg: decode(before.content), mask, maskSvg: decode(mask), backgroundImage: before.backgroundImage, backgroundSvg: decode(before.backgroundImage), backgroundColor: before.backgroundColor,
        box: [before.position, before.left, before.top, before.width, before.height].join(' ') },
      after: { content: after.content, box: [after.position, after.top, after.left, after.color, after.font].join(' ') },
      row: [own.position, own.margin, own.padding].join(' '),
      bubble: inner && { backgroundColor: inner.backgroundColor, borderRadius: inner.borderRadius, padding: inner.padding, border: inner.borderTopWidth + ' ' + inner.borderTopStyle, boxShadow: inner.boxShadow },
    }
  }
  const probeColour = (colour) => { const d = document.createElement('div'); d.style.color = colour; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c }
  out.tokens = Object.fromEntries([...document.styleSheets[0].cssRules[0].style].map((name) => [name, probeColour(document.styleSheets[0].cssRules[0].style.getPropertyValue(name).trim())]))
  return out
})
