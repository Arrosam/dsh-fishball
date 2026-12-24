/**
 * The approval card's one fixture, words and page reads (the approval cards' UI contract C1–C8, 2026-12-23, and D1–D5, 2026-12-24), shared by
 * approval-card-*.test.mjs and by every older row that needs an approval card. A card is an open question card whose frame
 * entry has `approval` (core/contracts/ask-card.d.ts ApprovalCardRequest), with core's one question. Every value is test data
 * in the contract's shape or a word of the contract; nothing comes from the asks chunks.
 */
import assert from 'node:assert/strict'
import { HOOK, WORDS, answerBody, deckFrame, entryKey, free, qCard, single } from './deck-cards.mjs'
import { QUIET_MS, allowReady, bodiesOf, openedWith, pickedLabels, show, sleep, until, untilValue } from './deck-steps.mjs'

/** Core's question on every approval card: its id and its two options, Allow once first. */
export const ASKED = Object.freeze({
  id: 'approval', allow: 'Allow once', reject: 'Reject',
  /** Core's own sentence: the card never shows it. */
  sentence: 'FBTEST-CORE-SENTENCE allow it once?',
})
export const { mark: MARK } = WORDS
/** A note or a reason the owner types. */
export const NOTE = 'FBTEST only this once'

// ------------------------------------------------------------------ the contract's words
export const FACE_WORDS = Object.freeze({
  en: Object.freeze({
    allow: 'Allow once', reject: 'Reject', needsReason: 'Reason required', chip: 'Approval needed', session: 'Session', request: 'Request', high: 'High risk', unknown: 'Risk unknown', nowhere: 'Unknown',
    reason: 'Reason · Written by session, unverified', masked: '⟦credential masked⟧', lines: (m, n) => m + ' / ' + n + ' lines', characters: (m, n) => m + ' / ' + n + ' characters',
    expand: 'Show all', collapse: 'Collapse', reviewed: 'I reviewed all details', review: 'Review required', rejects: 'Send rejection',
    incomplete: 'Incomplete arguments · Ask session to resubmit', hidden: 'The masked part may be what runs · Ask session to pass the credential another way',
    undelivered: 'Rejection not delivered · The request may still be waiting', extra: 'Argument named by session', expired: 'Expired · New request needed',
    unreadable: 'Request unreadable now · Try again later', update: 'That DSH needs an update',
    run: 'Run command', change: 'Change files', read: 'Read files', use: 'Use a tool',
    labels: Object.freeze({ 'full-access': 'Full access', 'recursive-delete': 'Recursive deletion', delete: 'Deletion', overwrite: 'Overwrite', publish: 'Publish', upload: 'Upload', system: 'System change', credential: 'Credential use', unknown: 'Risk unknown' }),
  }),
  zh: Object.freeze({
    allow: '允许一次', reject: '拒绝', needsReason: '需填写原因', chip: '待批准', session: '目标会话', request: '请求', high: '高危', unknown: '风险未明', nowhere: '未知',
    reason: '申请理由 · 会话写的，未经核实', masked: '⟦凭据已遮盖⟧', lines: (m, n) => m + ' / ' + n + ' 行', characters: (m, n) => m + ' / ' + n + ' 字符',
    expand: '展开全部', collapse: '收起', reviewed: '已核对全部内容', review: '待核对全文', rejects: '发送拒绝',
    incomplete: '参数不完整 · 请会话重新申请', hidden: '遮盖处可能是要执行的内容 · 请会话换方式传凭据',
    undelivered: '拒绝未送达 · 请求可能仍在等待', extra: '会话给出的参数', expired: '已失效 · 需要重新申请',
    unreadable: '暂时读不到请求 · 稍后再试', update: '该 DSH 需要更新',
    run: '执行命令', change: '修改文件', read: '读取文件', use: '使用工具',
    labels: Object.freeze({ 'full-access': '完全访问权限', 'recursive-delete': '递归删除', delete: '删除', overwrite: '覆盖', publish: '发布', upload: '上传', system: '改系统', credential: '使用凭据', unknown: '风险未明' }),
  }),
})
export const TAG = Object.freeze({ en: 'Approval', zh: '审批' })

// ------------------------------------------------------------------ the fixture
const asPart = (part) => (typeof part === 'string' ? { text: part } : part)
/** One argument of the call: `field('command', 'curl ', danger('-T x'), MASKED)`. */
export const field = (name, ...parts) => ({ name, parts: parts.map(asPart) })
/** An argument the session added, which the tool does not declare. */
export const extraField = (name, ...parts) => ({ ...field(name, ...parts), extra: true })
export const danger = (text) => ({ text, mark: 'danger' })
export const MASKED = Object.freeze({ mark: 'masked' })
const LOW = Object.freeze({ risk: 'low', labels: Object.freeze([]), mode: 'workspace-write', workdir: '/fbtest/work', fields: Object.freeze([field('command', 'ls -la src')]) })
let made = 0
/**
 * An approval card as core lists it: `request` overrides ApprovalCardRequest's fields, `request.assessment` the low-risk
 * `ls` of the fixture field by field (undefined leaves a field out), `card` the question card's own fields.
 */
export function approvalCard({ assessment = {}, ...request } = {}, card = {}) {
  made += 1
  const requestId = 'apr_' + made.toString(16).padStart(32, '0')
  const approval = JSON.parse(JSON.stringify({
    targetId: 't-fbtest-approval', endpointEpoch: 'e-fbtest-approval', target: 'FBTEST-DSH', sessionId: 'fbtest-worker-1', title: 'FBTEST-WORKER title',
    requestId, offerId: requestId + '.r1', toolName: 'bash', at: 1_700_000_000_000, reason: 'FBTEST-REASON list the sources', ...request, assessment: { ...LOW, ...assessment },
  }))
  const question = single(ASKED.id, ASKED.sentence, [{ label: ASKED.allow, approve: true }, { label: ASKED.reject, needsNote: true }],
    { choiceRequired: true, request: { sessionId: approval.sessionId, requestId: approval.requestId } })
  return qCard([question], { approval, ...card })
}
/** The approval card whose one field `command` is `parts`. */
export const commandCard = (...parts) => approvalCard({ assessment: { fields: [field('command', ...parts)] } })
/** `card` as core lists it once its request reads otherwise: the same card, a new version (its digest). */
export const changedCard = (card, assessment, version = card.version + '-changed') => ({ ...card, version, approval: { ...card.approval, assessment: { ...card.approval.assessment, ...assessment } } })
/** `card` with core's `unavailable` reason: a card's version does not cover it. */
export const unavailableCard = (card, reason) => ({ ...card, approval: { ...card.approval, unavailable: reason } })
/** The one body a send of an approval card posts: `clicked: true` on Allow once, never on Reject. */
export const allowBody = (card, custom) => answerBody(card, card.questions[0], [ASKED.allow], custom)
export const rejectBody = (card, custom) => answerBody(card, card.questions[0], [ASKED.reject], custom)
/** Distinct letters (Hangul syllables, none of them in the card's words): what of a text shows can be read off one by one. */
export const glyphs = (n, from = 0) => Array.from({ length: n }, (_x, i) => String.fromCodePoint(0xAC00 + from + i)).join('')
/** The same with letters outside the BMP: two UTF-16 units each. */
export const astral = (n, from = 0) => Array.from({ length: n }, (_x, i) => String.fromCodePoint(0x20000 + from + i)).join('')

// ------------------------------------------------------------------ what the page shows
/** Page-side: the front approval card's face by the contract's hooks. Texts are the visible ones, white space as drawn. */
const FACE = String(function face() {
  const front = document.querySelector('[data-fishball-deck-front]')
  if (!front) return null
  const seen = (el) => el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: false }) && [...el.getClientRects()].some((r) => r.width > 1 && r.height > 1)
  const text = (el) => {
    if (!el) return null
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let out = ''
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (seen(n.parentElement)) out += n.nodeValue
    return out
  }
  const one = (name, root = front) => root.querySelector('[data-fishball-deck-' + name + ']')
  const all = (name, root = front) => [...root.querySelectorAll('[data-fishball-deck-' + name + ']')].filter(seen)
  const risk = one('risk')
  const block = one('approval')
  const expand = one('expand')
  const hooked = one('reviewed')
  const box = hooked && (hooked.matches('input,[role=checkbox]') ? hooked : hooked.querySelector('input,[role=checkbox]') ?? hooked)
  const PLACES = ['chips', 'time', 'risk', 'approval', 'field', 'reason', 'expand', 'reviewed', 'approval-state', 'option', 'refused', 'skip']
  const place = (el) => (el.tagName === 'TIME' ? 'time' : PLACES.find((name) => el.hasAttribute('data-fishball-deck-' + name)))
  return {
    key: front.getAttribute('data-fishball-deck-card'), text: text(front),
    risk: risk && seen(risk) ? { value: risk.getAttribute('data-fishball-deck-risk'), text: text(risk) } : null,
    approval: text(block),
    fields: all('field').map((el) => ({ name: el.getAttribute('data-fishball-deck-field'), text: text(el), danger: all('danger', el).map(text), masked: all('masked', el).map(text), codes: all('code', el).map(text) })),
    reason: text(one('reason')), codes: all('code').map(text), masked: all('masked').map(text), danger: all('danger').map(text),
    state: text(one('approval-state')), refused: all('refused').map(text),
    expand: expand && seen(expand) ? { text: text(expand), expanded: expand.getAttribute('aria-expanded'), tag: expand.tagName } : null,
    reviewed: box && seen(box.closest('label') ?? box) ? { checked: box.checked ?? box.getAttribute('aria-checked') === 'true', text: text(box.labels?.[0] ?? box.closest('label') ?? hooked) || box.getAttribute('aria-label') } : null,
    options: all('option').map((el) => ({ label: el.getAttribute('data-fishball-deck-option'), text: text(el), role: el.getAttribute('role'), checked: el.getAttribute('aria-checked'), disabled: el.disabled || el.getAttribute('aria-disabled') === 'true' })),
    places: [...front.querySelectorAll('*')].filter(seen).map(place).filter(Boolean),
    /** Elements only markup makes, anywhere in what the request or the session wrote. */
    markup: [block, risk].filter(Boolean).flatMap((el) => [...el.querySelectorAll('a,img,script,iframe,object,embed,form,video,audio,h1,h2,h3,h4,li,em,strong,[data-fbtest-markdown]')]).map((el) => el.outerHTML.slice(0, 80)),
    scripts: window.__fbtestPwned ?? null,
  }
})
export const faceOf = (d) => d.run('(' + FACE + ')()')
/** Poll the face until check(face) holds; answers the last one. */
export const untilFace = (d, check) => untilValue(() => faceOf(d), (face) => face !== null && check(face))
/** White space collapsed, as the eye reads a line. */
export const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()
/** The letters of `source` that `text` shows, in the order it shows them. */
export const shownOf = (text, source) => { const known = new Set([...source].filter((c) => c.trim())); return [...String(text ?? '')].filter((c) => known.has(c)).join('') }
/** The raw session and request ids of `cards` that `text` shows: the card's text never has one (the owner, 2026-12-24). */
export const idsIn = (text, ...cards) => cards.flatMap(({ approval }) => [approval.sessionId, approval.requestId]).filter((id) => text.includes(id))
export const fieldOf = (face, name = 'command') => face?.fields.find((item) => item.name === name)
export const optionOf = (face, label) => face?.options.find((item) => item.label === label)

// ------------------------------------------------------------------ steps
/** Hooks a case presses. */
export const PRESS = Object.freeze({
  allow: HOOK.option(ASKED.allow), reject: HOOK.option(ASKED.reject), skip: HOOK.skip,
  expand: HOOK.front + ' [data-fishball-deck-expand]', reviewed: HOOK.front + ' [data-fishball-deck-reviewed]',
})
/** Page-side: scroll the front card's own area (nothing around it: the tabs must stay put) until `selector` is inside; whether it exists. */
const REVEAL = String(function reveal(selector) {
  const el = document.querySelector(selector)
  const area = el?.closest('[data-fishball-deck-scroll]')
  if (area) {
    const [box, view] = [el.getBoundingClientRect(), area.getBoundingClientRect()]
    if (box.top < view.top || box.bottom > view.bottom) area.scrollTop += (box.top + box.bottom - view.top - view.bottom) / 2
  }
  return el !== null
})
/** Scroll `selector` into the card's view and click it (trusted), Allow once when it takes a press. A missing one is the case's failure, by name. */
export async function pressOn(d, selector) {
  const there = await untilValue(() => d.run('(' + REVEAL + ')(' + show(selector) + ')'), Boolean)
  assert.equal(there, true, 'the card has ' + selector)
  if (selector === PRESS.allow) await allowReady(d)
  await d.settle()
  await d.clickOn(selector)
}
/** Click Allow once and wait until it shows selected with the mark in the draft. */
export async function allow(d) {
  await pressOn(d, PRESS.allow)
  const s = await until(d, (x) => show(pickedLabels(x)) === show([ASKED.allow]))
  assert.deepEqual(pickedLabels(s), [ASKED.allow], 'Allow once clicked → selected')
  return s
}
export async function reject(d) {
  await pressOn(d, PRESS.reject)
  const s = await until(d, (x) => show(pickedLabels(x)) === show([ASKED.reject]))
  assert.deepEqual(pickedLabels(s), [ASKED.reject], 'Reject clicked → selected')
  return s
}
/** Show all, then tick the checkbox. */
export async function reviewAll(d) {
  if ((await faceOf(d)).expand?.expanded !== 'true') await pressOn(d, PRESS.expand)
  await pressOn(d, PRESS.reviewed)
  const face = await untilFace(d, (f) => f.reviewed?.checked === true)
  assert.equal(face.reviewed?.checked, true, 'the checkbox is ticked')
}
export const nextCard = (extra = {}) => qCard([free('q', 'FBTEST-AC next?')], extra)
/** A page with `card` in front and a plain question behind it. */
export async function openApproval(live, t, card = approvalCard(), options = {}) {
  const next = nextCard()
  const d = await openedWith(live)(t, deckFrame([card, next]), options)
  await untilValue(() => faceOf(d), (face) => face?.key === entryKey(card))
  return { d, card, next }
}
/** Show `card` alone in the open deck; answers its face. */
export async function showCard(d, card) {
  await d.deliver(deckFrame([card]))
  if ((await d.state()).deck === null) await d.openDeck()
  return untilFace(d, (face) => face.key === entryKey(card))
}
/** The draft as the owner reads it, and how many marks it holds. */
export const visible = (draft) => draft.replaceAll(MARK, '')
export const marksIn = (draft) => draft.split(MARK).length - 1
/** The answers posted so far that allow, or claim a click. */
export const allowsOf = async (d) => (await bodiesOf(d)).flatMap(({ cards }) => cards.flatMap((card) => card.answers)).filter((answer) => answer.selected.includes(ASKED.allow) || Object.hasOwn(answer, 'clicked'))
/** Nothing is chosen and a send posts nothing more; the text the owner reads is `text`. */
export async function assertNothingChosen(d, text, note) {
  await sleep(QUIET_MS)
  const before = (await bodiesOf(d)).length
  const s = await d.state()
  assert.deepEqual({ picked: pickedLabels(s), text: visible(s.draft) }, { picked: [], text }, note + ': the text is there, nothing is chosen')
  await d.enter()
  await sleep(QUIET_MS)
  assert.equal((await bodiesOf(d)).length, before, note + ': a send posts nothing')
}
/** Whatever the draft became, it never allows: not shown, not posted; with a mark in it a send posts nothing at all. */
export async function assertNeverAllows(d, note) {
  await sleep(QUIET_MS)
  const before = (await bodiesOf(d)).length
  const s = await d.state()
  assert.equal(pickedLabels(s).includes(ASKED.allow), false, note + ': Allow once is not selected: ' + show(s.draft))
  await d.enter()
  await sleep(QUIET_MS)
  assert.deepEqual(await allowsOf(d), [], note + ': nothing posted allows')
  if (s.draft.includes(MARK)) assert.deepEqual([pickedLabels(s), (await bodiesOf(d)).length], [[], before], note + ': a mark without a valid Allow chooses nothing and posts nothing')
}
