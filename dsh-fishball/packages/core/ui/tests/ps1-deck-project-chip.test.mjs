/**
 * PS1-WORKER — the ask deck's Project chip names its Project and opens its Project session, black box on the live deck
 * page (./support/deck-live.mjs) from the owner's requirement of 2026-12-20 alone (「这里要显示 Project 名和头像，不要显示 ID，人类
 * 看不懂 ID 号的。同时如果是其他非当前浏览的 Project 发来的请求，要可以按一下这个头像+名称的按钮跳转到对应会话」).
 *
 * Every frame is a global asks frame whose `projects` entries carry id, parent_project_id, projectSessionId, name, icon,
 * projectSessionStatus and archived (core ASK_FRAME, U1). The Fishball page's view service `fishballPageView` is a
 * recording stand-in this file installs on the page's context before fishball-ui loads (or leaves out): projectRecord
 * (the live record, undefined for an unknown id), projectIcon (a React element for a Project and the chip's sizes: its
 * self-drawn look by id, else a distinct test path per icon id, folder's for an unknown one) and openProjectSession (resolves true, rejects or throws as a case says), each call recorded.
 *
 * Covers:
 * - U2 chip content: the chip [data-fishball-deck-project="<projectId>"] reads the Project's name (live record first, else
 *   the frame entry's), never the id; the generic 'Project' / '项目' while no name is known; the icon as an inline
 *   aria-hidden svg drawing projectIcon's path (live record icon first, else the frame icon), no svg without the service or
 *   without an icon;
 * - U3 button vs plain: decision table over the viewing conversation (main / parent Project / the Project's own), the
 *   frame entry's projectSessionId, projectSessionStatus (exactly 'active'), archived and the service offering
 *   openProjectSession; the button's type, [data-fishball-deck-project-open] hook and accessible name (aria-label and
 *   title) in en and zh; state transitions as later frames change the entry;
 * - U4 click: exactly one openProjectSession({projectId, sessionId, name, icon}) and nothing else (no answer, no
 *   deck-close, no other fetch, no navigation, the card stays in front, DSH's composer untouched); a rejecting or throwing
 *   openProjectSession leaves the deck working (the card still answers at its issuer round).
 *
 * - W3 (the live run of 24d678ca3) an open card follows the board's records with no new asks frame: the page view service's
 *   onProjects(listener) tells of each new list, projectRecord then answers {name, icon, archived}; an archived Project's chip is plain.
 *
 * Techniques: DT (viewer × entry fields × service → button / span; name and icon source), EP (status values, archived
 * true / false / absent, service present / without openProjectSession / absent), BVA ('active' vs 'ACTIVE' / 'pending' /
 * null; blank name → generic), ST (frame updates span ↔ button; en ↔ zh; open fails → deck still answers).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, entryKey, free, qCard, wireAnswer } from './support/deck-cards.mjs'
import { QUIET_MS, closeDeck, confirmBy, deckCase, show, sleep, switchTo, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())

const CHIP = Object.freeze({ hook: 'data-fishball-deck-project', open: 'data-fishball-deck-project-open', task: 'data-fishball-deck-task' })
const SERVICE = 'fishballPageView'
/** The requirement's words: the generic chip text and the button's accessible name. */
const WORD = Object.freeze({
  en: Object.freeze({ generic: 'Project', open: (name) => 'Open the Project session of ' + name }),
  zh: Object.freeze({ generic: '项目', open: (name) => '打开项目「' + name + '」的会话' }),
})
/** The stand-in projectIcon's paths: one distinct path per icon id (test data, not the built-in drawings). */
const ICON_PATH = Object.freeze({
  folder: 'M1 1h10v10H1z', flag: 'M2 2h10v10H2z', rocket: 'M3 3h10v10H3z', book: 'M4 4h10v10H4z', wrench: 'M5 5h10v10H5z', flask: 'M6 6h10v10H6z',
})
const OPEN_FAILURE = 'fbtest-ps1-chip open refused'

const P = Object.freeze({
  parent: 'p_ps1chip_parent', kid: 'p_ps1chip_kid', pending: 'p_ps1chip_pending', nullStatus: 'p_ps1chip_nostatus',
  upper: 'p_ps1chip_upper', archived: 'p_ps1chip_archived', unflagged: 'p_ps1chip_unflagged', sessionless: 'p_ps1chip_sessionless',
  live: 'p_ps1chip_live', frameOnly: 'p_ps1chip_frameonly', nameless: 'p_ps1chip_nameless', liveIconOnly: 'p_ps1chip_liveicon',
})
const S = Object.freeze({
  parent: 'fbtest-ps1chip-parent', kid: 'fbtest-ps1chip-kid', pending: 'fbtest-ps1chip-pending', nullStatus: 'fbtest-ps1chip-nostatus',
  upper: 'fbtest-ps1chip-upper', archived: 'fbtest-ps1chip-archived', unflagged: 'fbtest-ps1chip-unflagged',
  orphan: 'fbtest-ps1chip-orphan-issuer', live: 'fbtest-ps1chip-live', frameOnly: 'fbtest-ps1chip-frameonly',
  nameless: 'fbtest-ps1chip-nameless', liveIconOnly: 'fbtest-ps1chip-liveicon', task: 'fbtest-ps1chip-task',
})
/** Display names that never contain their Project id. */
const NAME = Object.freeze({
  parent: 'Parent Atelier', kid: 'Kid Garden', pending: 'Pending Harbour', nullStatus: 'Quiet Meadow', upper: 'Loud Canyon',
  archived: 'Old Archive', unflagged: 'Plain Orchard', sessionless: 'Lonely Island', live: 'Live Lighthouse',
  liveFrame: 'Stale Frame Name', frameOnly: 'Frame Only Forest',
})

/** A frame `projects` entry (U1 shape); `archived: undefined` leaves the field out. */
function entry(id, projectSessionId, { parent = null, name = null, icon = null, status = 'active', archived = false } = {}) {
  return { id, parent_project_id: parent, projectSessionId, name, icon, projectSessionStatus: status, ...(archived === undefined ? {} : { archived }) }
}
const ENTRY = Object.freeze({
  parent: entry(P.parent, S.parent, { name: NAME.parent, icon: 'flag' }),
  kid: entry(P.kid, S.kid, { parent: P.parent, name: NAME.kid, icon: 'rocket' }),
  pending: entry(P.pending, S.pending, { name: NAME.pending, icon: 'book', status: 'pending' }),
  nullStatus: entry(P.nullStatus, S.nullStatus, { name: NAME.nullStatus, icon: 'wrench', status: null }),
  upper: entry(P.upper, S.upper, { name: NAME.upper, icon: 'flask', status: 'ACTIVE' }),
  archived: entry(P.archived, S.archived, { name: NAME.archived, icon: 'folder', archived: true }),
  unflagged: entry(P.unflagged, S.unflagged, { name: NAME.unflagged, icon: 'flag', archived: undefined }),
  sessionless: entry(P.sessionless, null, { name: NAME.sessionless, icon: 'book' }),
  live: entry(P.live, S.live, { name: NAME.liveFrame, icon: 'flag' }),
  frameOnly: entry(P.frameOnly, S.frameOnly, { name: NAME.frameOnly, icon: 'wrench' }),
  nameless: entry(P.nameless, S.nameless, {}),
  liveIconOnly: entry(P.liveIconOnly, S.liveIconOnly, {}),
})
/** The stand-in's live records (projectRecord): undefined for every other id. */
const RECORDS = Object.freeze({
  [P.live]: { name: NAME.live, icon: 'book' },
  [P.liveIconOnly]: { name: null, icon: 'flask' },
})

const AT = Date.UTC(2026, 11, 20, 9, 0)
let minutes = 0
/** A Project-issued free-text card (no taskId), asked one minute after the previous one. */
function projectCard(key, sessionId = ENTRY[key].projectSessionId ?? S.orphan) {
  minutes += 1
  return qCard([free('q1', 'FBTEST-PS1CHIP ' + key + ' question?')], { cardId: 'fbtest-ps1chip-' + key, askedAt: AT + minutes * 60_000, sessionId, projectId: ENTRY[key].id })
}
const CARD = Object.freeze(Object.fromEntries(Object.keys(ENTRY).map((key) => [key, projectCard(key)])))
const MAIN_CARD = qCard([free('q1', 'FBTEST-PS1CHIP main question?')], { cardId: 'fbtest-ps1chip-main', askedAt: AT, sessionId: MANAGER })

const roundOf = (sessionId) => 'fbtest-ps1chip-round-' + sessionId + '.1'
function frameOf(cards, projects = Object.values(ENTRY)) {
  const decks = cards.map((card) => ({ sessionId: card.sessionId, ...(card.taskId ? { taskId: card.taskId } : {}), ...(card.projectId ? { projectId: card.projectId } : {}), deckId: roundOf(card.sessionId), queuedCount: 0 }))
  // Main's own round is named so main's conversation shows its deck (a frame without it asks main to refresh).
  return { managerSessionId: MANAGER, deckId: roundOf(MANAGER), queuedCount: 0, decks, cards, projects }
}

/** Page-side, before fishball-ui loads: the recording fetch wrapper and (per `cfg`) the fishballPageView stand-in. */
function installPageView(cfg) {
  const probe = window.__ps1chip = { opens: [], records: [], icons: [], fetches: [] }
  const base = window.fetch
  window.fetch = (input, init) => { probe.fetches.push(String(input?.url ?? input)); return base(input, init) }
  if (!cfg.service) return
  const view = {}
  view.projectRecord = (projectId) => { probe.records.push(projectId); const r = cfg.records[projectId]; return r === undefined ? undefined : { ...r } }
  // As the page: it draws the Project's own look by id (a self-drawn one here: cfg.drawn), else the built-in `icon`.
  view.projectIcon = (project, sizes) => {
    probe.icons.push(JSON.parse(JSON.stringify({ project, sizes })))
    const { createElement } = window.deckProbe.React.React
    return createElement('svg', { viewBox: '0 0 24 24', width: sizes.glyph, height: sizes.glyph, 'aria-hidden': 'true' },
      createElement('path', { d: cfg.drawn[project.id] ?? cfg.paths[project.icon] ?? cfg.paths.folder, fill: 'currentColor' }))
  }
  // The board's records changed: `probe.sync(records)` gives the new ones and tells whoever listens, as the page's syncProjects does.
  const listeners = new Set()
  probe.listeners = 0
  if (cfg.follow) view.onProjects = (listener) => { listeners.add(listener); probe.listeners = listeners.size; return () => { listeners.delete(listener); probe.listeners = listeners.size } }
  probe.sync = (records) => { Object.assign(cfg.records, records); for (const listener of [...listeners]) listener() }
  if (cfg.open) {
    view.openProjectSession = (target) => {
      probe.opens.push(JSON.parse(JSON.stringify(target ?? null)))
      if (cfg.open === 'throw') throw new Error(cfg.failure)
      if (cfg.open === 'reject') return Promise.reject(new Error(cfg.failure))
      return Promise.resolve(true)
    }
  }
  window.deckProbe.seams.ctx[cfg.name] = view
}
/** `service`: false (no fishballPageView), or true with `open`: 'ok' | 'reject' | 'throw' | false (no openProjectSession) and `follow`: false (an older page without onProjects). */
const beforeLoad = ({ service = true, open = 'ok', follow = true, records = RECORDS, drawn = {} } = {}) =>
  'function () { (' + installPageView + ')(' + JSON.stringify({ service, open, follow, records, drawn, paths: ICON_PATH, failure: OPEN_FAILURE, name: SERVICE }) + ') }'

async function pageWith(t, frame, { session = MANAGER, view, lang } = {}) {
  const d = await live.open(t, { session, beforeLoad: beforeLoad(view), ...(lang ? { lang } : {}) })
  await d.deliver(frame)
  await d.openDeck()
  return d
}

/** Page-side: every element of the front card carrying the chip hook, as the user perceives it. */
const CHIP_READ = String(function readChips(front, hook, open) {
  const f = document.querySelector(front)
  if (!f) return null
  return [f, ...f.querySelectorAll('*')].filter((el) => el.hasAttribute(hook)).map((el) => {
    const svg = el.querySelector('svg')
    return {
      value: el.getAttribute(hook), tag: el.tagName.toLowerCase(), type: el.getAttribute('type'), open: el.hasAttribute(open),
      label: el.getAttribute('aria-label'), title: el.getAttribute('title'), text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
      shown: el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden', inButton: !!el.parentElement?.closest('button'),
      svg: svg ? { hidden: svg.getAttribute('aria-hidden'), paths: [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d')) } : null,
    }
  })
})
const chipsOf = (d, hook = CHIP.hook) => d.run('(' + CHIP_READ + ')(' + JSON.stringify(HOOK.front) + ', ' + JSON.stringify(hook) + ', ' + JSON.stringify(CHIP.open) + ')')
const probeOf = (d) => d.run('window.__ps1chip')

/**
 * The front card's one Project chip is as expected: its hook value, its visible text (the name or the generic word, never
 * the id), button or plain span, the accessible name of a button, the icon path or no svg.
 */
function assertChip(chips, { projectId, text, button, icon, path = ICON_PATH[icon], lang = 'en' }, note) {
  assert.equal(chips?.length, 1, note + ': exactly one Project chip: ' + show(chips))
  const [chip] = chips
  assert.equal(chip.value, projectId, note + ': hook value is the projectId')
  assert.equal(chip.shown, true, note + ': chip shown')
  assert.equal(chip.text, text, note + ': chip text')
  assert.equal(chip.text.includes(projectId), false, note + ': chip text never shows the Project id')
  if (button) {
    assert.deepEqual([chip.tag, chip.type, chip.open], ['button', 'button', true], note + ': a <button type=button> with the open hook: ' + show(chip))
    assert.equal(chip.label, WORD[lang].open(text), note + ': aria-label')
    assert.equal(chip.title, WORD[lang].open(text), note + ': title')
  } else {
    assert.deepEqual([chip.tag, chip.open, chip.inButton], ['span', false, false], note + ': a plain <span> chip, no button: ' + show(chip))
  }
  for (const words of [chip.label, chip.title]) if (words) assert.equal(words.includes(projectId), false, note + ': accessible name never shows the id')
  if (icon) {
    assert.ok(chip.svg, note + ': an inline svg icon')
    assert.equal(chip.svg.hidden, 'true', note + ': the icon svg is aria-hidden')
    assert.ok(chip.svg.paths.includes(path), note + ': the svg draws projectIcon(' + icon + '): ' + show(chip.svg))
  } else {
    assert.equal(chip.svg, null, note + ': no svg icon')
  }
}
async function chipAt(d, card) {
  await switchTo(d, entryKey(card))
  assert.equal((await d.state()).deck?.front?.key, entryKey(card), 'precondition: ' + card.cardId + ' in front')
  return chipsOf(d)
}

// ============================================================================ U3 button vs plain, main's conversation
/** DT: frame entry fields (viewer main, full service) → chip kind; the name and icon from the frame (no live record). */
const MAIN_DT = Object.freeze([
  ['active, bound, archived false → button', 'kid', true],
  ['active, bound, archived field absent → button', 'unflagged', true],
  ['status pending → plain', 'pending', false],
  ['status null → plain', 'nullStatus', false],
  ['status ACTIVE (not exactly active) → plain', 'upper', false],
  ['archived true → plain', 'archived', false],
  ['no projectSessionId → plain', 'sessionless', false],
])
deckCase('PS1-CHIP-MAIN-DT-01', 'main viewer × entry fields', 'PS1-WORKER U2/U3: in main\'s conversation with the full page view service, each Project-issued card\'s chip reads its frame name with its frame icon and never its id; it is a <button type=button> [' + CHIP.open + '] named "Open the Project session of <name>" only when the entry has a projectSessionId, projectSessionStatus exactly \'active\' and archived !== true; otherwise a plain <span>; nothing is opened by drawing', async (t) => {
  const cards = MAIN_DT.map(([, key]) => CARD[key])
  const d = await pageWith(t, frameOf(cards))
  for (const [label, key, button] of MAIN_DT) {
    assertChip(await chipAt(d, CARD[key]), { projectId: ENTRY[key].id, text: ENTRY[key].name, button, icon: ENTRY[key].icon }, label)
  }
  assert.deepEqual((await probeOf(d)).opens, [], 'drawing chips opens nothing')
})

// ============================================================================ U3 viewer decision table
/** DT: viewing conversation × card → chip kind (all entries active, bound, not archived; full service). */
const VIEWER_DT = Object.freeze([
  ['main sees the kid card', MANAGER, 'kid', true],
  ['main sees the parent card', MANAGER, 'parent', true],
  ['parent Project sees its child\'s card', S.parent, 'kid', true],
  ['parent Project sees its own card', S.parent, 'parent', false],
  ['kid Project sees its own card', S.kid, 'kid', false],
])
deckCase('PS1-CHIP-VIEWER-DT-01', 'main / parent Project / own Project', 'PS1-WORKER U3: the same frame shown in main\'s conversation, the parent Project\'s and the kid Project\'s → a card\'s chip is a button in main and in a parent Project\'s conversation that shows it in its subtree, and never a button in the issuing Project\'s own conversation (plain span there); the text is the Project name throughout', async (t) => {
  const d = await pageWith(t, frameOf([CARD.parent, CARD.kid]))
  for (const [label, viewer, key, button] of VIEWER_DT) {
    await d.showSession(viewer)
    if (!(await d.state()).deck) await d.openDeck()
    assertChip(await chipAt(d, CARD[key]), { projectId: ENTRY[key].id, text: ENTRY[key].name, button, icon: ENTRY[key].icon }, label)
  }
  assert.deepEqual((await probeOf(d)).opens, [], 'switching conversations opens nothing')
})

// ============================================================================ U3 the page view service partitions
deckCase('PS1-CHIP-SERVICE-EP-01', 'no service / no openProjectSession', 'PS1-WORKER U2/U3: an active, bound, unarchived Project\'s card in main\'s conversation → without the fishballPageView service the chip is a plain span reading the frame name with no svg; with a service that offers projectRecord and projectIcon but no openProjectSession it is a plain span reading the name with the icon drawn', async (t) => {
  const none = await pageWith(t, frameOf([CARD.kid]), { view: { service: false } })
  assertChip(await chipsOf(none), { projectId: P.kid, text: NAME.kid, button: false, icon: null }, 'no page view service')
  const noOpen = await pageWith(t, frameOf([CARD.kid]), { view: { open: false } })
  assertChip(await chipsOf(noOpen), { projectId: P.kid, text: NAME.kid, button: false, icon: 'rocket' }, 'service without openProjectSession')
})

// ============================================================================ U2 name and icon source
/** DT: live record × frame entry → shown name and icon (viewer main, full service; every entry active and bound). */
const SOURCE_DT = Object.freeze([
  ['live record name and icon win over the frame\'s', 'live', NAME.live, 'book'],
  ['no live record: the frame name and icon', 'frameOnly', NAME.frameOnly, 'wrench'],
  ['no live record, frame name and icon null: generic word, no svg', 'nameless', WORD.en.generic, null],
  ['live record with null name and an icon, frame blank: generic word, the live icon', 'liveIconOnly', WORD.en.generic, 'flask'],
])
deckCase('PS1-CHIP-SOURCE-DT-01', 'live record × frame entry', 'PS1-WORKER U2: the chip text is the live Project record\'s name (fishballPageView.projectRecord) when it has one, else the frame entry\'s name, else the generic "Project"; the icon is the live record\'s, else the frame\'s, drawn through projectIcon, and no svg without one; the id never shows', async (t) => {
  const d = await pageWith(t, frameOf(SOURCE_DT.map(([, key]) => CARD[key])))
  for (const [label, key, text, icon] of SOURCE_DT) {
    assertChip(await chipAt(d, CARD[key]), { projectId: ENTRY[key].id, text, button: true, icon }, label)
  }
})

/** A self-drawn icon's path: none of the built-in stand-ins. */
const DRAWN_PATH = 'M7 7h3v3H7z'
deckCase('PS1-CHIP-DRAWN-EP-01', 'self-drawn / built-in', 'PS1-WORKER U2 (2026-12-22): the chip asks the page to draw the Project by its id (with its built-in icon id as the fallback), so a Project with a self-drawn icon shows that drawing and not its built-in icon, as a button in main and as the plain chip in its own conversation; another Project beside it keeps its built-in icon', async (t) => {
  const d = await pageWith(t, frameOf([CARD.kid, CARD.parent]), { view: { drawn: { [P.kid]: DRAWN_PATH } } })
  const drawn = { projectId: P.kid, text: NAME.kid, icon: 'rocket', path: DRAWN_PATH }
  const own = await chipAt(d, CARD.kid)
  assertChip(own, { ...drawn, button: true }, 'self-drawn in main')
  assert.deepEqual(own[0].svg.paths, [DRAWN_PATH], 'only the drawing, no built-in glyph beside it')
  assertChip(await chipAt(d, CARD.parent), { projectId: P.parent, text: NAME.parent, icon: 'flag', button: true }, 'built-in beside it')
  const asked = (await probeOf(d)).icons
  assert.ok(asked.some(({ project }) => project.id === P.kid && project.icon === 'rocket'), 'asked by id and built-in icon: ' + show(asked[0]))
  await d.showSession(S.kid)
  if (!(await d.state()).deck) await d.openDeck()
  assertChip(await chipAt(d, CARD.kid), { ...drawn, button: false }, 'self-drawn in its own conversation')
})

// ============================================================================ U2/U3 language
deckCase('PS1-CHIP-LANG-ST-01', 'en → zh → en', 'PS1-WORKER U2/U3: a named Project\'s button chip is named "Open the Project session of Kid Garden" (aria-label and title) in en and "打开项目「Kid Garden」的会话" after a live switch to zh, its text the name in both; a nameless Project\'s chip reads "Project" in en and "项目" in zh; switching back restores the en words', async (t) => {
  const d = await pageWith(t, frameOf([CARD.kid, CARD.nameless]))
  for (const lang of ['en', 'zh', 'en']) {
    await d.setLang(lang)
    await switchTo(d, entryKey(CARD.kid))
    const named = await untilValue(() => chipsOf(d), (chips) => chips?.[0]?.label === WORD[lang].open(NAME.kid))
    assertChip(named, { projectId: P.kid, text: NAME.kid, button: true, icon: 'rocket', lang }, lang + ' named Project')
    await switchTo(d, entryKey(CARD.nameless))
    const generic = await untilValue(() => chipsOf(d), (chips) => chips?.[0]?.text === WORD[lang].generic)
    assertChip(generic, { projectId: P.nameless, text: WORD[lang].generic, button: true, icon: null, lang }, lang + ' nameless Project')
  }
})

// ============================================================================ U2 task and main cards
// RV6-F4 (the lead, 2026-12-23; the live run of c2168c123): a card a task session filed names its Project just as a card of that
// Project's own session does; its task chip reads only "Task", and no id shows anywhere on it.
const DEFAULT = entry('p_default', null, { name: 'Default Project', icon: 'book', status: null })
const TASK_WORD = Object.freeze({ en: 'Task', zh: '任务' })
const taskCard = (key, project, question = free('q1', 'FBTEST-PS1CHIP ' + key + ' task question?')) =>
  qCard([question], { cardId: 'fbtest-ps1chip-task-' + key, askedAt: AT + 900 * 60_000, sessionId: 'fbtest-ps1chip-task-session-' + key, taskId: 'T-PS1CHIP-' + key, projectId: project.id })
const TASKS = Object.freeze({
  kid: taskCard('kid', ENTRY.kid), parent: taskCard('parent', ENTRY.parent), archived: taskCard('archived', ENTRY.archived), pending: taskCard('pending', ENTRY.pending),
  live: taskCard('live', ENTRY.live), ofDefault: taskCard('default', DEFAULT),
  risk: taskCard('risk', ENTRY.kid, { id: 'q1', question: 'FBTEST-PS1CHIP allow it?', options: [{ label: 'Approve', approve: true }, { label: 'Decline' }], choiceRequired: true, request: { sessionId: 'fbtest-ps1chip-worker', requestId: 'apr_fbtest_chip' } }),
})
const WITH_DEFAULT = [...Object.values(ENTRY), DEFAULT]
/** Every word the front card shows or names itself by (text, title, aria-label). */
const frontWords = (d) => d.run('(() => { const f = document.querySelector(' + JSON.stringify(HOOK.front) + '); return [f.innerText, ...[f, ...f.querySelectorAll("*")].flatMap((el) => [el.getAttribute("title"), el.getAttribute("aria-label")])].filter(Boolean).join("\\n") })()')
/** A task's card in front: its Project's chip as `expected`, a task chip of the generic word, and no id in any word. */
async function assertTaskCard(d, card, expected, note, lang = 'en') {
  assertChip(await chipAt(d, card), { projectId: card.projectId, lang, ...expected }, note)
  const chips = await chipsOf(d, CHIP.task)
  assert.deepEqual(chips.map(({ value, text, shown }) => [value, text, shown]), [[card.taskId, TASK_WORD[lang], true]], note + ': the task chip')
  const words = await frontWords(d)
  for (const id of [card.taskId, card.projectId, card.sessionId]) assert.equal(words.includes(id), false, note + ': ' + id + ' shows nowhere: ' + words)
}
deckCase('RV6-F4-DT-01', 'viewer × task\'s Project', 'a task\'s card (an ordinary and a high-risk one) in main\'s conversation and in its parent Project\'s → its Project\'s icon and name as a button; in that Project\'s own conversation, or while its Project is archived or pending → the same without a link; a Default task\'s card in main → Default\'s icon and name without a link; the live record\'s name wins; no id in any word; a main card has neither chip', async (t) => {
  const d = await pageWith(t, frameOf([MAIN_CARD, ...Object.values(TASKS)], WITH_DEFAULT))
  const kid = { text: NAME.kid, icon: 'rocket', button: true }
  await assertTaskCard(d, TASKS.kid, kid, 'main')
  await assertTaskCard(d, TASKS.risk, kid, 'main, high risk')
  await assertTaskCard(d, TASKS.live, { text: NAME.live, icon: 'book', button: true }, 'main, live record')
  await assertTaskCard(d, TASKS.archived, { text: NAME.archived, icon: 'folder', button: false }, 'main, archived')
  await assertTaskCard(d, TASKS.pending, { text: NAME.pending, icon: 'book', button: false }, 'main, pending')
  await assertTaskCard(d, TASKS.ofDefault, { text: DEFAULT.name, icon: 'book', button: false }, 'main, Default')
  await switchTo(d, entryKey(MAIN_CARD))
  assert.deepEqual([await chipsOf(d), await chipsOf(d, CHIP.task)], [[], []], 'a main card')
  for (const [viewer, button] of [[S.parent, true], [S.kid, false]]) {
    await d.showSession(viewer)
    if (!(await d.state()).deck) await d.openDeck()
    await assertTaskCard(d, TASKS.kid, { ...kid, button }, viewer)
  }
  await assertTaskCard(d, TASKS.risk, { ...kid, button: false }, 'its own Project, high risk')
  assert.deepEqual((await probeOf(d)).opens, [], 'nothing opened')
})
deckCase('RV6-F4-ST-01', 'renamed, moved on, archived; en → zh', 'a task\'s card while its Project is renamed and gets another icon, then archived → the chip follows, a button then plain; in zh the button and the task chip are Chinese', async (t) => {
  const d = await pageWith(t, frameOf([TASKS.kid], WITH_DEFAULT))
  const renamed = { ...ENTRY.kid, name: 'New Garden', icon: 'flag' }
  await d.deliver(frameOf([TASKS.kid], [ENTRY.parent, renamed]))
  await untilValue(() => chipsOf(d), (chips) => chips?.[0]?.text === renamed.name)
  await assertTaskCard(d, TASKS.kid, { text: renamed.name, icon: 'flag', button: true }, 'renamed')
  await d.setLang('zh')
  await untilValue(() => chipsOf(d, CHIP.task), (chips) => chips?.[0]?.text === TASK_WORD.zh)
  await assertTaskCard(d, TASKS.kid, { text: renamed.name, icon: 'flag', button: true }, 'zh', 'zh')
  await d.deliver(frameOf([TASKS.kid], [ENTRY.parent, { ...renamed, archived: true }]))
  await untilValue(() => chipsOf(d), (chips) => chips?.[0]?.open === false)
  await assertTaskCard(d, TASKS.kid, { text: renamed.name, icon: 'flag', button: false }, 'archived', 'zh')
})

// ============================================================================ U3 state transitions
deckCase('PS1-CHIP-FRAME-ST-01', 'pending → active → archived → unarchived → unbound', 'PS1-WORKER U3: one Project\'s card in main\'s conversation as later frames change its entry → status pending: plain span; active: button; archived true: span; archived false again: button; projectSessionId null: span; the text stays its name and no open happens', async (t) => {
  const steps = [
    ['pending', { projectSessionStatus: 'pending' }, false],
    ['active', {}, true],
    ['archived', { archived: true }, false],
    ['unarchived', { archived: false }, true],
    ['unbound', { projectSessionId: null }, false],
  ]
  const [first, ...rest] = steps
  const frameWith = (patch) => frameOf([CARD.kid], [{ ...ENTRY.kid, ...patch }])
  const d = await pageWith(t, frameWith(first[1]))
  assertChip(await chipsOf(d), { projectId: P.kid, text: NAME.kid, button: first[2], icon: 'rocket' }, first[0])
  for (const [label, patch, button] of rest) {
    await d.deliver(frameWith(patch))
    const chips = await untilValue(() => chipsOf(d), (list) => list?.[0]?.open === button)
    assertChip(chips, { projectId: P.kid, text: NAME.kid, button, icon: 'rocket' }, label)
  }
  assert.deepEqual((await probeOf(d)).opens, [], 'frame updates open nothing')
})

// ============================================================================ W3 the board's records change under an open card
const syncRecords = (d, records) => d.run('window.__ps1chip.sync(' + JSON.stringify(records) + ')')
const listenersOf = async (d) => (await probeOf(d)).listeners
for (const [issuer, card] of [['Project-issued', CARD.kid], ['a task\'s', TASKS.kid]]) deckCase('W3-CHIP-ST-01', issuer + ' card, records only', 'an open card, no further asks frame: its Project is archived in the board\'s records → the chip is plain, name and icon kept; unarchived → a button again; renamed, then given another icon → each shows at once, the button named accordingly; a click opens it with the new name and icon', async (t) => {
  const d = await pageWith(t, frameOf([card], WITH_DEFAULT))
  const steps = [
    ['archived', { name: NAME.kid, icon: 'rocket', archived: true }, false],
    ['unarchived', { name: NAME.kid, icon: 'rocket', archived: false }, true],
    ['renamed', { name: 'Newest Garden', icon: 'rocket', archived: false }, true],
    ['another icon', { name: 'Newest Garden', icon: 'flask', archived: false }, true],
    ['archived again', { name: 'Newest Garden', icon: 'flask', archived: true }, false],
    ['unarchived again', { name: 'Newest Garden', icon: 'flask', archived: false }, true],
  ]
  assertChip(await chipsOf(d), { projectId: P.kid, text: NAME.kid, button: true, icon: 'rocket' }, 'before')
  for (const [label, record, button] of steps) {
    await syncRecords(d, { [P.kid]: record })
    const chips = await untilValue(() => chipsOf(d), ([chip]) => chip.open === button && chip.text === record.name && chip.svg.paths.includes(ICON_PATH[record.icon]))
    assertChip(chips, { projectId: P.kid, text: record.name, button, icon: record.icon }, label)
  }
  const click = await clickOpen(d, card)
  assert.deepEqual(click.opens, [{ projectId: P.kid, sessionId: S.kid, name: 'Newest Garden', icon: 'flask' }], show(click.opens))
})
deckCase('W3-CHIP-ST-02', 'listeners', 'an open card listens to the records; once the deck is closed, or the card is gone from the frame, nobody does; opened again it follows again', async (t) => {
  const d = await pageWith(t, frameOf([CARD.kid]))
  assert.ok(await untilValue(() => listenersOf(d), (n) => n > 0) > 0, 'an open card listens')
  await closeDeck(d)
  assert.equal(await untilValue(() => listenersOf(d), (n) => n === 0), 0, 'closed: no listener left')
  await syncRecords(d, { [P.kid]: { name: 'While Closed', icon: 'book', archived: true } })
  await d.openDeck()
  assertChip(await chipsOf(d), { projectId: P.kid, text: 'While Closed', button: false, icon: 'book' }, 'opened again')
  await syncRecords(d, { [P.kid]: { name: 'While Closed', icon: 'book', archived: false } })
  assertChip(await untilValue(() => chipsOf(d), ([chip]) => chip.open), { projectId: P.kid, text: 'While Closed', button: true, icon: 'book' }, 'follows again')
  await d.deliver(frameOf([]))
  assert.equal(await untilValue(() => listenersOf(d), (n) => n === 0), 0, 'the card is gone: no listener left')
})
for (const [label, view, icon, button] of [['no page view service', { service: false }, null, false], ['an older service without onProjects', { follow: false }, 'rocket', true]]) deckCase('W3-CHIP-EP-01', label, label + ' → the chip is drawn from the frame as before and nothing fails; a later asks frame still changes it', async (t) => {
  const d = await pageWith(t, frameOf([CARD.kid]), { view })
  assertChip(await chipsOf(d), { projectId: P.kid, text: NAME.kid, button, icon }, label)
  await d.deliver(frameOf([CARD.kid], [{ ...ENTRY.kid, name: 'Framed Garden' }]))
  assertChip(await untilValue(() => chipsOf(d), ([chip]) => chip.text === 'Framed Garden'), { projectId: P.kid, text: 'Framed Garden', button, icon }, label + ', a later frame')
  assert.deepEqual((await d.errors()).filter((line) => /onProjects|is not a function/.test(line)), [], 'no failure')
})

// ============================================================================ the keyboard focus when the chip changes (final review, 16)
/** The page has the keyboard or not, whatever window the test browser has in front. */
const keyboard = (d, has) => d.run('(() => { Object.defineProperty(document, "hasFocus", { configurable: true, value: () => ' + has + ' }); return true })()')
const focusOn = (d, selector) => d.run('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); el?.focus(); return !!el && document.activeElement === el })()')
/** Where the focus is: 'button' or 'plain' chip, 'body', else 'elsewhere'. */
const focusAt = (d) => d.run('(() => { const el = document.activeElement; if (!el || el === document.body) return "body"; if (!el.hasAttribute(' + JSON.stringify(CHIP.hook) + ')) return "elsewhere"; return el.hasAttribute(' + JSON.stringify(CHIP.open) + ') ? "button" : "plain" })()')
/** The records archive or unarchive the card's Project; done when its chip shows it. */
async function setArchived(d, archived) {
  await syncRecords(d, { [P.kid]: { name: NAME.kid, icon: 'rocket', archived } })
  const [chip] = await untilValue(() => chipsOf(d), ([one]) => one.open === !archived)
  assert.equal(chip.open, !archived, 'harness: the chip changed')
}
const PROJECT_BUTTON = HOOK.front + ' [' + CHIP.open + ']'
deckCase('W3-CHIP-FOCUS-ST-01', 'focus on the Project button', 'the keyboard focus is on a card\'s Project button and its Project is archived in the records: the focus is on the chip, now plain; unarchived: on the button again', async (t) => {
  const d = await pageWith(t, frameOf([CARD.kid]))
  await keyboard(d, true)
  assert.equal(await focusOn(d, PROJECT_BUTTON), true, 'harness: focused')
  await setArchived(d, true)
  assert.equal(await focusAt(d), 'plain', 'archived')
  await setArchived(d, false)
  assert.equal(await focusAt(d), 'button', 'unarchived')
})
for (const [where, focus] of [
  ['DSH\'s composer', (d) => d.focusEditor()],
  ['another control of the card', (d) => focusOn(d, HOOK.front + ' button:not([' + CHIP.open + '])')],
]) deckCase('W3-CHIP-FOCUS-EP-01', 'focus in ' + where, 'the focus is in ' + where + ' when the card\'s Project is archived, then unarchived: it stays there', async (t) => {
  const d = await pageWith(t, frameOf([CARD.kid]))
  await keyboard(d, true)
  await focus(d)
  assert.equal(await focusAt(d), 'elsewhere', 'harness: focused')
  await d.run('(() => { window.__fbtestFocused = document.activeElement; return true })()')
  for (const archived of [true, false]) {
    await setArchived(d, archived)
    assert.equal(await d.run('document.activeElement === window.__fbtestFocused'), true, 'archived: ' + archived)
  }
})
deckCase('W3-CHIP-FOCUS-EP-02', 'the page does not have the keyboard', 'the Project button was the focused element, but the page does not have the keyboard (document.hasFocus() is false): when the chip changes, the page focuses nothing', async (t) => {
  const d = await pageWith(t, frameOf([CARD.kid]))
  assert.equal(await focusOn(d, PROJECT_BUTTON), true, 'harness: focused')
  await keyboard(d, false)
  for (const archived of [true, false]) {
    await setArchived(d, archived)
    assert.equal(await focusAt(d), 'body', 'archived: ' + archived)
  }
})

// ============================================================================ U4 click
const OPEN_SELECTOR = HOOK.front + ' [' + CHIP.open + ']'
/** Clicks the front card's open button; answers what the click did besides openProjectSession. */
async function clickOpen(d, card) {
  await switchTo(d, entryKey(card))
  const before = { probe: await probeOf(d), href: await d.run('location.href'), draft: (await d.input()).draft }
  await d.clickOn(OPEN_SELECTOR)
  await untilValue(() => probeOf(d), (p) => p.opens.length > before.probe.opens.length)
  await sleep(QUIET_MS)
  const after = await probeOf(d)
  return { before, after, opens: after.opens.slice(before.probe.opens.length), fetches: after.fetches.slice(before.probe.fetches.length) }
}
async function assertNothingElse(d, card, { before, fetches }, note) {
  const s = await d.state()
  assert.equal(s.deck?.front?.key, entryKey(card), note + ': the card stays in front, not answered or closed')
  assert.deepEqual(await d.posts(), [], note + ': no answer posted')
  assert.deepEqual(await d.closes(), [], note + ': no deck-close posted')
  assert.deepEqual(fetches, [], note + ': no request of its own')
  assert.equal(await d.run('location.href'), before.href, note + ': no navigation of its own')
  assert.equal((await d.input()).draft, before.draft, note + ': DSH\'s draft untouched')
  assert.deepEqual(await d.dsh(), [], note + ': DSH\'s own composer saw no gesture')
  assert.equal(await d.submits(), 0, note + ': DSH\'s submit never called')
}
deckCase('RV6-F4-CLICK-01', 'main and parent Project viewers', 'clicking the Project chip of a task\'s card opens that Project\'s own session (never the task\'s) once and does nothing else', async (t) => {
  const d = await pageWith(t, frameOf([TASKS.kid], WITH_DEFAULT))
  for (const viewer of [MANAGER, S.parent]) {
    await d.showSession(viewer)
    if (!(await d.state()).deck) await d.openDeck()
    const click = await clickOpen(d, TASKS.kid)
    assert.deepEqual(click.opens, [{ projectId: P.kid, sessionId: S.kid, name: NAME.kid, icon: 'rocket' }], viewer + ': ' + show(click.opens))
    await assertNothingElse(d, TASKS.kid, click, viewer)
  }
})
deckCase('PS1-CHIP-CLICK-01', 'main and parent Project viewers', 'PS1-WORKER U4: clicking the kid Project\'s chip button in main\'s conversation calls fishballPageView.openProjectSession exactly once with {projectId, sessionId: the entry\'s projectSessionId, name, icon} and does nothing else (no answer, no deck-close, no other request, no navigation, the card stays in front, DSH\'s composer untouched); the same from the parent Project\'s conversation; a live record\'s name and icon are the ones passed', async (t) => {
  const d = await pageWith(t, frameOf([CARD.parent, CARD.kid, CARD.live]))
  const fromMain = await clickOpen(d, CARD.kid)
  assert.deepEqual(fromMain.opens, [{ projectId: P.kid, sessionId: S.kid, name: NAME.kid, icon: 'rocket' }], 'main: one open of the kid Project session: ' + show(fromMain.opens))
  await assertNothingElse(d, CARD.kid, fromMain, 'main')
  const fromLive = await clickOpen(d, CARD.live)
  assert.deepEqual(fromLive.opens, [{ projectId: P.live, sessionId: S.live, name: NAME.live, icon: 'book' }], 'main: the live record\'s name and icon are passed: ' + show(fromLive.opens))
  await d.showSession(S.parent)
  if (!(await d.state()).deck) await d.openDeck()
  const fromParent = await clickOpen(d, CARD.kid)
  assert.deepEqual(fromParent.opens, [{ projectId: P.kid, sessionId: S.kid, name: NAME.kid, icon: 'rocket' }], 'parent Project: one open of the kid Project session: ' + show(fromParent.opens))
  await assertNothingElse(d, CARD.kid, fromParent, 'parent Project')
  assert.equal((await probeOf(d)).opens.length, 3, 'three clicks, three opens in all')
})

/** EP: openProjectSession rejects / throws → one call, the deck keeps working. */
for (const mode of ['reject', 'throw']) {
  deckCase('PS1-CHIP-CLICK-FAIL-EP-01', 'openProjectSession ' + mode + 's', 'PS1-WORKER U4: openProjectSession ' + mode + 's on a click → it was called once, the card stays in front with its chip button, no unhandled failure escapes, nothing is posted; the card then answers normally at its issuer session and round', async (t) => {
    const d = await pageWith(t, frameOf([CARD.kid, CARD.parent]), { view: { open: mode } })
    const click = await clickOpen(d, CARD.kid)
    assert.equal(click.opens.length, 1, mode + ': openProjectSession called once')
    await assertNothingElse(d, CARD.kid, click, mode)
    assertChip(await chipsOf(d), { projectId: P.kid, text: NAME.kid, button: true, icon: 'rocket' }, mode + ': chip still a button')
    const escaped = (await d.errors()).filter((line) => line.includes(OPEN_FAILURE) && !/^(logger\.)?(warn|error): /.test(line))
    assert.deepEqual(escaped, [], mode + ': no unhandled failure escaped the deck')
    await d.reply({ status: 200, json: { ok: true, queued: true, closed: false } })
    const text = 'FBTEST-PS1CHIP answer after a failed open (' + mode + ')'
    await d.setDraft(text)
    await confirmBy(d, () => d.enter())
    const posts = await untilValue(() => d.run('deckProbe.posts.map((p) => p.body)'), (list) => list.length >= 1)
    assert.equal(posts.length, 1, mode + ': one answer posted')
    const [body] = posts
    assert.deepEqual([body.sessionId, body.deckId, body.cards?.map((c) => c.cardId)], [S.kid, roundOf(S.kid), [CARD.kid.cardId]], mode + ': posted at the issuer session and round: ' + show(body))
    assert.deepEqual(body.cards[0].answers, [wireAnswer(CARD.kid.questions[0], [], text)], mode + ': the typed answer')
  })
}

// ============================================================================ harness guard
deckCase('PS1-CHIP-PILE-01', 'every in-scope card counted', 'PS1-WORKER: precondition of this file — main\'s pile counts every Project-issued card of the frame (chips are only judged on cards the deck shows)', async (t) => {
  const d = await live.open(t, { beforeLoad: beforeLoad() })
  await d.deliver(frameOf(Object.values(CARD)))
  const s = await until(d, (x) => x.pile?.count === String(Object.keys(CARD).length))
  assert.equal(s.pile?.count, String(Object.keys(CARD).length), 'pile count: ' + show(s.pile))
})
