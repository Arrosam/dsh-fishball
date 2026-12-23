/**
 * CUI1 — the ask deck in Project conversations and with the global viewer-scoped frame, black box on the live
 * deck page (./support/deck-live.mjs) from the contract alone.
 *
 * Every frame is a global asks frame ({managerSessionId, deckId, queuedCount, decks, cards, projects, viewers?,
 * projectSessions?}) delivered by this file (so deck-live keeps its explicit deckId, including null; the absent-deckId
 * rows use deliverRaw, which does not stamp). Replies are always explicit ({ok, queued, closed}) because deck-live
 * simulates rounds for the main manager only; deck-close goes through this file's recording stand-in (closed:true).
 *
 * Covers:
 * - Project conversations work with frame.deckId null or absent and answer each card at its issuer session + issuer
 *   round: root/child Project-issued cards and a grandchild task card, from the root Project conversation, the child
 *   Project conversation and main (all cards); Project cards and review rows never leak to another subtree;
 * - viewer visibility decision table across main, root/child/grandchild/sibling/unrelated Project sessions, task
 *   sessions and an unknown session, including a task conversation mounted from the frame onward rendering nothing;
 * - contributed rows (answerable:false, kind review) filtered to the viewer's Project subtree and drawn by the row slot;
 * - the Project chip on Project-issued cards (hook data-fishball-deck-project, value projectId; PS1-WORKER, owner
 *   2026-12-20: it shows the Project's name, never its id, so these nameless frame entries read the generic en/zh word),
 *   a task card has its Project's chip and a task chip that reads only "Task" (RV6-F4), and main cards neither;
 * - per-viewing-session draft bindings in localStorage (fishball-asks:drafts.<viewing session>), composer isolation and
 *   restoration, and no binding for a task viewing session;
 * - per-viewing-session pending answer: a held answer in a Project conversation does not block main's own answer, each
 *   posted at its issuer session + round;
 * - close (dismissal after a held answer) posts the issuer session + issuer round, never the viewing session or main;
 * - window lock follows only the front card's deckId: a Project card with a listed round is unlocked while frame.deckId
 *   is null, a missing round locks it, a frame listing that round unlocks it, and a round closed by an accepted answer
 *   locks its remaining card until the next round frame;
 * - a refused (stale/duplicate) answer returns the card answerable with the refusal; the accepted retry settles it once
 *   when the frame drops it, so both main and the Project conversation no longer show it.
 *
 * Techniques: DT (viewer session × visible cards; viewer × card issuer × posted body; card kind × chips; viewer session ×
 * close pair), ST (viewer session switches, draft bind then switch then restore, lock → unlock, refusal → retry →
 * settled), EP (frame.deckId null / absent; task / unknown viewers).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, MANAGER, STORE, contributedRow, entryKey, free, qCard, single, wireAnswer } from './support/deck-cards.mjs'
import { QUIET_MS, assertDraft, closeDeck, confirmBy, deckCase, dshSaw, order, show, sleep, switchTo, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())

const P = Object.freeze({ root: 'p_root', child: 'p_child', grand: 'p_grand', sib: 'p_sib', other: 'p_other', def: 'p_default' })
const SESSION = Object.freeze({
  main: MANAGER,
  root: 'fbtest-cui1-project-root', child: 'fbtest-cui1-project-child', grand: 'fbtest-cui1-project-grand',
  sib: 'fbtest-cui1-project-sib', other: 'fbtest-cui1-project-other',
  taskGrand: 'fbtest-cui1-task-grand', taskOther: 'fbtest-cui1-task-other', taskDefault: 'fbtest-cui1-task-default',
})
const TASK = Object.freeze({ grand: 'T-CUI1G', other: 'T-CUI1O', default: 'T-CUI1D' })
const ROUND = Object.freeze({
  main: 'fbtest-cui1-round-main.1',
  root: 'fbtest-cui1-round-root.1', rootNext: 'fbtest-cui1-round-root.2',
  child: 'fbtest-cui1-round-child.1', grandProject: 'fbtest-cui1-round-grand-project.1',
  taskGrand: 'fbtest-cui1-round-grand-task.1', sib: 'fbtest-cui1-round-sib.1',
  other: 'fbtest-cui1-round-other.1', taskOther: 'fbtest-cui1-round-other-task.1', default: 'fbtest-cui1-round-default.1',
})
const PROJECTS = Object.freeze([
  { id: P.root, parent_project_id: null, projectSessionId: SESSION.root },
  { id: P.child, parent_project_id: P.root, projectSessionId: SESSION.child },
  { id: P.grand, parent_project_id: P.child, projectSessionId: SESSION.grand },
  { id: P.sib, parent_project_id: P.root, projectSessionId: SESSION.sib },
  { id: P.other, parent_project_id: null, projectSessionId: SESSION.other },
  { id: P.def, parent_project_id: null, projectSessionId: null },
])
const PROJECT_HOOK = 'data-fishball-deck-project'
const TASK_HOOK = 'data-fishball-deck-task'
const SUBMISSION = '<a submission id>'
const REPLY = Object.freeze({
  held: Object.freeze({ status: 200, json: Object.freeze({ ok: true, queued: true, closed: false }) }),
  closed: Object.freeze({ status: 200, json: Object.freeze({ ok: true, queued: true, closed: true }) }),
  refused: Object.freeze({ status: 409, json: Object.freeze({ ok: false, code: 'fbtest-stale-or-duplicate' }) }),
})

const AT = Date.UTC(2026, 11, 19, 10, 0)
const at = (minutes) => AT + minutes * 60_000
function freeCard(id, fields, minutes, text) {
  return qCard([free('q1', text)], { cardId: id, askedAt: at(minutes), ...fields })
}
function choiceCard(id, fields, minutes, text) {
  return qCard([single('q1', text, ['Yes', 'No'])], { cardId: id, askedAt: at(minutes), ...fields })
}
const CARDS = Object.freeze({
  main: freeCard('fbtest-cui1-main-card', { sessionId: MANAGER }, 1, 'FBTEST-CUI1 main question?'),
  otherTask: freeCard('fbtest-cui1-other-task-card', { sessionId: SESSION.taskOther, taskId: TASK.other, projectId: P.other }, 2, 'FBTEST-CUI1 other project task question?'),
  root: freeCard('fbtest-cui1-root-card', { sessionId: SESSION.root, projectId: P.root }, 3, 'FBTEST-CUI1 root project question?'),
  child: freeCard('fbtest-cui1-child-card', { sessionId: SESSION.child, projectId: P.child }, 4, 'FBTEST-CUI1 child project question?'),
  grandTask: freeCard('fbtest-cui1-grand-task-card', { sessionId: SESSION.taskGrand, taskId: TASK.grand, projectId: P.grand }, 5, 'FBTEST-CUI1 grandchild task question?'),
  sib: freeCard('fbtest-cui1-sib-card', { sessionId: SESSION.sib, projectId: P.sib }, 6, 'FBTEST-CUI1 sibling project question?'),
  defaultTask: freeCard('fbtest-cui1-default-task-card', { sessionId: SESSION.taskDefault, taskId: TASK.default, projectId: P.def }, 7, 'FBTEST-CUI1 default task question?'),
})
const ALL_CARDS = Object.freeze([CARDS.main, CARDS.otherTask, CARDS.root, CARDS.child, CARDS.grandTask, CARDS.sib, CARDS.defaultTask])

const rootDeck = (deckId = ROUND.root, queuedCount = 0) => ({ sessionId: SESSION.root, projectId: P.root, deckId, queuedCount })
function defaultDecks() {
  return [
    rootDeck(),
    { sessionId: SESSION.child, projectId: P.child, deckId: ROUND.child, queuedCount: 0 },
    { sessionId: SESSION.grand, projectId: P.grand, deckId: ROUND.grandProject, queuedCount: 0 },
    { sessionId: SESSION.taskGrand, taskId: TASK.grand, projectId: P.grand, deckId: ROUND.taskGrand, queuedCount: 0 },
    { sessionId: SESSION.sib, projectId: P.sib, deckId: ROUND.sib, queuedCount: 0 },
    { sessionId: SESSION.other, projectId: P.other, deckId: ROUND.other, queuedCount: 0 },
    { sessionId: SESSION.taskOther, taskId: TASK.other, projectId: P.other, deckId: ROUND.taskOther, queuedCount: 0 },
    { sessionId: SESSION.taskDefault, taskId: TASK.default, projectId: P.def, deckId: ROUND.default, queuedCount: 0 },
  ]
}
function frameOf(cards, { rows, decks = defaultDecks(), deckId = null, omitDeckId = false, queuedCount = 0 } = {}) {
  return {
    managerSessionId: MANAGER, ...(omitDeckId ? {} : { deckId }), queuedCount, decks, cards, projects: PROJECTS,
    ...(rows ? { rows } : {}),
  }
}
const rawPosts = (d) => d.run('deckProbe.posts.map((p) => p.body)')
const checked = (body) => (typeof body?.submissionId === 'string' && body.submissionId.trim() ? { ...body, submissionId: SUBMISSION } : body)
const postsChecked = async (d) => (await rawPosts(d)).map(checked)
const bodyOf = (card, deckId, text) => ({
  sessionId: card.sessionId, deckId, submissionId: SUBMISSION,
  cards: [{ cardId: card.cardId, version: card.version, answers: [wireAnswer(card.questions[0], [], text)] }],
})
async function assertPostsChecked(d, bodies, note) {
  await untilValue(() => postsChecked(d), (list) => list.length >= bodies.length)
  await sleep(QUIET_MS)
  assert.deepEqual(await postsChecked(d), bodies, note)
}
async function assertNoPosts(d, note) {
  await sleep(QUIET_MS)
  assert.deepEqual(await rawPosts(d), [], note + ': nothing posted')
}
async function ensureDeck(d) {
  if (!(await d.state()).deck) await d.openDeck()
  return d.state()
}
async function pageWith(t, frame, { session = MANAGER, open = false, rowSlot = false, omitDeckId = false, ...options } = {}) {
  const d = await live.open(t, { session, ...(rowSlot ? { rowSlot: true } : {}), ...options })
  if (omitDeckId) await d.deliverRaw(JSON.stringify(frame))
  else await d.deliver(frame)
  if (open) await d.openDeck()
  return d
}

/** Page-side: a recording deck-close stand-in for CUI1 (answers {ok:true, closed:true} to every close). */
const CLOSE_ROUTE = String(function installCui1Close(route) {
  const fake = window.__cui1 ?? (window.__cui1 = { closes: [] })
  const base = window.fetch
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), document.baseURI)
    if (!url.pathname.endsWith('/' + route)) return base(input, init)
    let body
    try { body = JSON.parse(String(init.body)) } catch { body = String(init.body) }
    fake.closes.push(body)
    return new Response(JSON.stringify({ ok: true, closed: true }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return true
})
const installClose = (d) => d.run('(' + CLOSE_ROUTE + ')(' + JSON.stringify(DECK_LIVE.closeRoute) + ')')
const closeBodies = (d) => d.run('window.__cui1 ? window.__cui1.closes : []')
const pairOf = (body) => ({ sessionId: body?.sessionId, deckId: body?.deckId })

// ============================================================================ Project conversations answer at their issuer round
/** DT: viewing conversation × target card → posted {sessionId, deckId} even when frame.deckId is null or absent. */
const ANSWER_DT = Object.freeze([
  ['root Project viewer answers the root Project card (frame.deckId null)', SESSION.root, '3', CARDS.root, ROUND.root, false],
  ['root Project viewer answers the child Project card (frame.deckId null)', SESSION.root, '3', CARDS.child, ROUND.child, false],
  ['root Project viewer answers the grandchild task card (frame.deckId null)', SESSION.root, '3', CARDS.grandTask, ROUND.taskGrand, false],
  ['child Project viewer answers the child Project card (frame.deckId null)', SESSION.child, '2', CARDS.child, ROUND.child, false],
  ['child Project viewer answers the grandchild task card (frame.deckId absent)', SESSION.child, '2', CARDS.grandTask, ROUND.taskGrand, true],
  ['main viewer answers the root Project card (frame.deckId main round)', MANAGER, '5', CARDS.root, ROUND.root, 'main'],
  ['main viewer answers the child Project card (frame.deckId main round)', MANAGER, '5', CARDS.child, ROUND.child, 'main'],
])
for (const [label, viewer, count, card, round, mode] of ANSWER_DT) {
  const omit = mode === true
  deckCase('CUI1-DECK-ANSWER-DT-01', label, 'CUI1: ' + label + ' → the pile counts ' + count + ' in-scope cards; the oldest is in front; answering the card posts exactly {sessionId: its issuer session, deckId: its issuer round, submissionId, cards: [that card only, its answer]} — never the viewer or main', async (t) => {
    const frame = frameOf([CARDS.main, CARDS.otherTask, CARDS.root, CARDS.child, CARDS.grandTask], { omitDeckId: omit, ...(mode === 'main' ? { deckId: ROUND.main } : {}) })
    const d = await pageWith(t, frame, { session: viewer, omitDeckId: omit })
    const s = await until(d, (x) => x.pile?.count === count)
    assert.equal(s.pile?.count, count, label + ': pile count')
    await d.openDeck()
    const oldest = viewer === SESSION.root ? CARDS.root : viewer === SESSION.child ? CARDS.child : CARDS.main
    assert.equal((await d.state()).deck?.front?.key, entryKey(oldest), label + ': oldest in-scope card in front')
    await switchTo(d, entryKey(card))
    await d.reply(REPLY.held)
    const text = 'FBTEST-CUI1 answer ' + label
    await d.setDraft(text)
    await confirmBy(d, () => d.enter())
    await assertPostsChecked(d, [bodyOf(card, round, text)], label)
  })
}

// ============================================================================ viewer visibility decision table
deckCase('CUI1-DECK-VIEWER-DT-01', 'main / Projects / task / unknown', 'CUI1: the same global frame (7 cards across main, Default task, root/child/grandchild/sibling/other Projects) shown in each conversation → main 7; root Project 4 (root, child, grandchild task, sibling); child Project 2 (child, grandchild task); grandchild Project 1 (its task card); sibling 1; unrelated Project 1 (other task, never Default); task and unknown sessions nothing (no pile, no deck, also when a deck was open); the deck orders oldest first and the child never sees the parent card', async (t) => {
  const d = await pageWith(t, frameOf(ALL_CARDS, { deckId: ROUND.main }), { session: MANAGER })
  const SIZES = Object.freeze([[MANAGER, '7'], [SESSION.root, '4'], [SESSION.child, '2'], [SESSION.grand, '1'], [SESSION.sib, '1'], [SESSION.other, '1'], [MANAGER, '7']])
  for (const [session, count] of SIZES) {
    await d.showSession(session)
    const s = await until(d, (x) => x.pile?.count === count)
    assert.equal(s.pile?.count, count, session + ': pile count')
    assert.equal(s.deck, null, session + ': no window without opening')
  }
  for (const session of [SESSION.taskGrand, SESSION.taskDefault, 'fbtest-cui1-unknown-session']) {
    await d.showSession(session)
    await sleep(QUIET_MS)
    const s = await d.state()
    assert.equal(s.pile, null, session + ': no pile')
    assert.equal(s.deck, null, session + ': no deck')
  }
  await d.showSession(MANAGER)
  await until(d, (x) => x.pile?.count === '7')
  await d.openDeck()
  assert.ok((await d.state()).deck, 'main deck opened over all seven cards')
  await d.showSession(SESSION.taskGrand)
  await sleep(QUIET_MS)
  const hidden = await d.state()
  assert.equal(hidden.pile, null, 'task session while a deck was open: no pile')
  assert.equal(hidden.deck, null, 'task session while a deck was open: no deck')
  await d.showSession(SESSION.root)
  await until(d, (x) => x.pile?.count === '4')
  const s = await ensureDeck(d)
  assert.deepEqual(order(s), [CARDS.root, CARDS.child, CARDS.grandTask, CARDS.sib].map((card) => entryKey(card)), 'root Project subtree cards only, oldest first')
})
deckCase('CUI1-DECK-TASK-EP-01', 'task session from the first frame', 'CUI1: a page showing a task session from the start, the global frame with cards for main and Projects delivered → nothing drawn: no pile and no deck', async (t) => {
  const d = await pageWith(t, frameOf(ALL_CARDS), { session: SESSION.taskGrand })
  await sleep(QUIET_MS)
  const s = await d.state()
  assert.equal(s.pile, null, 'task session: no pile')
  assert.equal(s.deck, null, 'task session: no deck')
})

// ============================================================================ contributed rows by scope
deckCase('CUI1-DECK-ROWS-EP-01', 'root Project rows only', 'CUI1: cards and rows in the global frame; root Project viewer → its question card then only rows whose projectId is root or child (rowRoot, rowChild) in frame order; main row, other Project row and Default row are excluded; the row in front is drawn by the row slot and Enter is DSH\'s own, nothing posted', async (t) => {
  const rowMain = contributedRow('fbtest-cui1-row-main', 'FBTEST-CUI1 main row')
  const rowRoot = contributedRow('fbtest-cui1-row-root', 'FBTEST-CUI1 root row', { projectId: P.root })
  const rowChild = contributedRow('fbtest-cui1-row-child', 'FBTEST-CUI1 child row', { projectId: P.child })
  const rowOther = contributedRow('fbtest-cui1-row-other', 'FBTEST-CUI1 other row', { projectId: P.other })
  const rowDefault = contributedRow('fbtest-cui1-row-default', 'FBTEST-CUI1 default row', { projectId: P.def })
  const d = await pageWith(t, frameOf([CARDS.root], { rows: [rowMain, rowRoot, rowChild, rowOther, rowDefault] }), { session: SESSION.root, rowSlot: true })
  await d.openDeck()
  const rowKey = (row) => JSON.stringify([row.source, row.id])
  assert.deepEqual(order(await d.state()), [entryKey(CARDS.root), rowKey(rowRoot), rowKey(rowChild)], 'question then in-scope valid rows only')
  const atRow = await switchTo(d, rowKey(rowRoot))
  assert.deepEqual(atRow.deck.front.rows, [rowRoot.id], 'the root row in front')
  await d.setDraft('FBTEST-CUI1 typed at a project row')
  await d.enter()
  assert.equal(await dshSaw(d, 'key'), 1, 'Enter with a contributed row in front is DSH\'s own')
  await assertNoPosts(d, 'contributed row')
})

// ============================================================================ Project chip and language
const frontHooks = (d, attr) => d.run('(() => { const f = document.querySelector(' + JSON.stringify(HOOK.front) + '); if (!f) return []; return [f, ...f.querySelectorAll("*")].filter((el) => el.hasAttribute(' + JSON.stringify(attr) + ')).map((el) => ({ value: el.getAttribute(' + JSON.stringify(attr) + '), text: (el.textContent || "").trim(), shown: el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" })) })()')
/** PS1-WORKER (owner, 2026-12-20): a chip names its Project, never its id; these frame entries carry no name. */
const GENERIC = Object.freeze({ en: 'Project', zh: '项目' })
const noId = (hooks) => hooks.every((h) => !h.text.includes(P.root))
deckCase('CUI1-DECK-CHIP-DT-01', 'project / task / main × en / zh', 'CUI1 + PS1-WORKER: main, Project-issued and task cards in one deck → the Project-issued card shows the project chip [' + PROJECT_HOOK + '="p_root"]; its frame entry has no name, so it reads the generic "Project" in en and "项目" in zh after a live language switch, never the id p_root (no task chip); the task card has a task chip [' + TASK_HOOK + '="' + TASK.grand + '"] reading "Task" and its Project\'s chip (RV6-F4); the main card shows neither chip', async (t) => {
  const d = await pageWith(t, frameOf([CARDS.main, CARDS.root, CARDS.grandTask], { deckId: ROUND.main }), { session: MANAGER })
  await d.openDeck()
  assert.equal((await d.state()).deck?.front?.key, entryKey(CARDS.main), 'precondition: main card in front')
  assert.deepEqual(await frontHooks(d, PROJECT_HOOK), [], 'main card: no project chip')
  assert.deepEqual(await frontHooks(d, TASK_HOOK), [], 'main card: no task chip')
  await switchTo(d, entryKey(CARDS.root))
  const project = await frontHooks(d, PROJECT_HOOK)
  assert.ok(project.length > 0, 'Project-issued card: a project chip')
  assert.deepEqual([...new Set(project.map((h) => h.value))], [P.root], 'project chip value is the card\'s projectId')
  assert.ok(project.some((h) => h.shown && h.text === GENERIC.en), 'en project chip text: ' + show(project))
  assert.ok(noId(project), 'en project chip never shows the Project id: ' + show(project))
  assert.deepEqual(await frontHooks(d, TASK_HOOK), [], 'Project-issued card: no task chip')
  await switchTo(d, entryKey(CARDS.grandTask))
  const task = await frontHooks(d, TASK_HOOK)
  assert.ok(task.length > 0, 'task card: keeps a task chip')
  assert.deepEqual([...new Set(task.map((h) => h.value))], [TASK.grand], 'task chip value is the card\'s taskId')
  assert.ok(task.some((h) => h.shown && h.text === 'Task'), 'task chip text (RV6-F4): ' + show(task))
  assert.equal(task.some((h) => h.text.includes(TASK.grand)), false, 'never the task id: ' + show(task))
  const its = await frontHooks(d, PROJECT_HOOK)
  assert.deepEqual([...new Set(its.map((h) => h.value))], [P.grand], 'task card: its Project\'s chip')
  assert.ok(its.some((h) => h.shown && h.text === GENERIC.en), 'its Project has no name in the frame: ' + show(its))
  await switchTo(d, entryKey(CARDS.root))
  await d.setLang('zh')
  const zh = await untilValue(() => frontHooks(d, PROJECT_HOOK), (hooks) => hooks.some((h) => h.text === GENERIC.zh))
  assert.ok(zh.some((h) => h.shown && h.text === GENERIC.zh), 'zh project chip text: ' + show(zh))
  assert.equal(zh.some((h) => h.text.includes(GENERIC.en)), false, 'zh chip has no English label')
  assert.ok(noId(zh), 'zh project chip never shows the Project id: ' + show(zh))
  assert.deepEqual(await frontHooks(d, TASK_HOOK), [], 'zh Project card still has no task chip')
  await d.setLang('en')
  const en = await untilValue(() => frontHooks(d, PROJECT_HOOK), (hooks) => hooks.some((h) => h.text === GENERIC.en))
  assert.ok(en.some((h) => h.shown && h.text === GENERIC.en), 'en project chip text restored: ' + show(en))
  assert.ok(noId(en), 'restored en chip never shows the Project id: ' + show(en))
})

// ============================================================================ per-viewing-session drafts and bindings
deckCase('CUI1-DECK-DRAFT-ST-01', 'main ↔ Project ↔ task', 'CUI1: main viewer types a draft on main\'s card and switches card → fishball-asks:drafts.<main> keeps it; switching to the root Project conversation shows its own subtree with an empty composer and no main draft; typing a Project draft on root\'s card and switching card keeps it under fishball-asks:drafts.<root project session>, neither key holding the other\'s text; switching back to main restores main\'s draft on its card and back to root restores the Project draft; a task viewing session draws nothing and creates no draft binding; main still restores after the task session', async (t) => {
  const d = await pageWith(t, frameOf([CARDS.main, CARDS.root, CARDS.child], { deckId: ROUND.main }), { session: MANAGER })
  await d.openDeck()
  assert.equal((await d.state()).deck?.front?.key, entryKey(CARDS.main), 'precondition: main card in front')
  const MAIN_TEXT = 'FBTEST-CUI1 main viewer draft'
  const PROJECT_TEXT = 'FBTEST-CUI1 project viewer draft'
  await d.setDraft(MAIN_TEXT)
  await assertDraft(d, MAIN_TEXT, 'main draft typed')
  await switchTo(d, entryKey(CARDS.child))
  const mainRaw = await d.local(STORE.drafts(MANAGER))
  assert.equal(typeof mainRaw, 'string', 'main binding key written')
  assert.ok(mainRaw.includes(MAIN_TEXT), 'main binding holds main draft: ' + mainRaw)
  assert.equal(mainRaw.includes(PROJECT_TEXT), false, 'main binding does not hold project draft')
  await d.showSession(SESSION.root)
  await ensureDeck(d)
  await switchTo(d, entryKey(CARDS.root))
  assert.equal((await d.input()).draft, '', 'root Project composer starts empty, never main\'s draft')
  await d.setDraft(PROJECT_TEXT)
  await assertDraft(d, PROJECT_TEXT, 'Project draft typed')
  await switchTo(d, entryKey(CARDS.child))
  const projectRaw = await d.local(STORE.drafts(SESSION.root))
  assert.equal(typeof projectRaw, 'string', 'root Project binding key written')
  assert.ok(projectRaw.includes(PROJECT_TEXT), 'Project binding holds Project draft: ' + projectRaw)
  assert.equal(projectRaw.includes(MAIN_TEXT), false, 'Project binding does not hold main draft')
  const mainAfter = await d.local(STORE.drafts(MANAGER))
  assert.ok(mainAfter.includes(MAIN_TEXT), 'main binding still holds main draft')
  assert.equal(mainAfter.includes(PROJECT_TEXT), false, 'main binding still does not hold Project draft')
  await d.showSession(MANAGER)
  await ensureDeck(d)
  await switchTo(d, entryKey(CARDS.main))
  await assertDraft(d, MAIN_TEXT, 'main draft restored from its own binding')
  await d.showSession(SESSION.root)
  await ensureDeck(d)
  await switchTo(d, entryKey(CARDS.root))
  await assertDraft(d, PROJECT_TEXT, 'Project draft restored from its own binding')
  await d.showSession(SESSION.taskGrand)
  await sleep(QUIET_MS)
  const hidden = await d.state()
  assert.equal(hidden.pile, null, 'task session: no pile')
  assert.equal(hidden.deck, null, 'task session: no deck')
  assert.equal(await d.local(STORE.drafts(SESSION.taskGrand)), null, 'task session: no draft binding written')
  await d.showSession(MANAGER)
  await ensureDeck(d)
  await switchTo(d, entryKey(CARDS.main))
  await assertDraft(d, MAIN_TEXT, 'main draft still restored after the task session')
})

// ============================================================================ per-viewing-session pending answers
deckCase('CUI1-DECK-PENDING-ST-01', 'Project answer held, main answers meanwhile', 'CUI1: root Project viewer\'s answer to the root card is held in flight (no reply yet); switching to main, main\'s answer to the child Project card posts at once (pending is per viewing session, not global) → {sessionId: child session, deckId: child round}; releasing the held answer completes the root answer at {sessionId: root session, deckId: root round}; both posted once', async (t) => {
  const d = await pageWith(t, frameOf([CARDS.main, CARDS.root, CARDS.child], { deckId: ROUND.main }), { session: SESSION.root })
  await d.openDeck()
  assert.equal((await d.state()).deck?.front?.key, entryKey(CARDS.root), 'precondition: root card in front')
  const ROOT_TEXT = 'FBTEST-CUI1 root pending answer'
  const MAIN_TEXT = 'FBTEST-CUI1 main answer while root pending'
  await d.reply({ hold: true, ...REPLY.held })
  await d.setDraft(ROOT_TEXT)
  await confirmBy(d, () => d.enter())
  await untilValue(() => rawPosts(d), (list) => list.length >= 1)
  await d.showSession(MANAGER)
  await ensureDeck(d)
  await switchTo(d, entryKey(CARDS.child))
  await d.reply(REPLY.closed)
  await d.setDraft(MAIN_TEXT)
  await confirmBy(d, () => d.enter())
  await untilValue(() => rawPosts(d), (list) => list.length >= 2)
  assert.equal(await d.release(), true, 'release() resolves the held route')
  await sleep(QUIET_MS)
  assert.deepEqual(await postsChecked(d), [bodyOf(CARDS.root, ROUND.root, ROOT_TEXT), bodyOf(CARDS.child, ROUND.child, MAIN_TEXT)], 'both answers posted once at their own issuer round')
})

// ============================================================================ close posts issuer session + issuer round
/** DT: target issuer × dismissal after own held answer → one deck-close naming the issuer, never the viewer. */
const CLOSE_DT = Object.freeze([
  ['root Project-issued card', CARDS.root, CARDS.child, ROUND.root],
  ['child Project-issued card', CARDS.child, CARDS.root, ROUND.child],
  ['grandchild task-issued card', CARDS.grandTask, CARDS.root, ROUND.taskGrand],
])
for (const [label, target, other, round] of CLOSE_DT) {
  deckCase('CUI1-DECK-CLOSE-ST-01', label, 'CUI1: root Project viewer sees the card and another card; ' + label + ' answered and held (closed:false), then the window dismissed (a click outside) → exactly one deck-close {sessionId: the card\'s issuer session, deckId: its issuer round} (' + target.sessionId + ', ' + round + '); never the viewer\'s session and never main', async (t) => {
    const d = await pageWith(t, frameOf([target, other]), { session: SESSION.root })
    await d.openDeck()
    await switchTo(d, entryKey(target))
    await d.reply(REPLY.held)
    const text = 'FBTEST-CUI1 held close ' + label
    await d.setDraft(text)
    await confirmBy(d, () => d.enter())
    await assertPostsChecked(d, [bodyOf(target, round, text)], label + ': answer posted at issuer round')
    await installClose(d)
    await closeDeck(d)
    const list = await untilValue(() => closeBodies(d), (bodies) => bodies.length > 0)
    await sleep(QUIET_MS)
    assert.deepEqual((await closeBodies(d)).filter((body) => body && typeof body === 'object').map(pairOf), [{ sessionId: target.sessionId, deckId: round }], label + ': one deck-close at the issuer round: ' + show(list))
  })
}

// ============================================================================ window lock follows the front card's deckId only
deckCase('CUI1-DECK-LOCK-ST-01', 'missing round locks, listed round unlocks, frame.deckId null', 'CUI1: frame.deckId null; a root Project card with its listed round in front is unlocked (options enabled, Skip enabled); a grandchild Project card whose issuer round is not listed has deckId null and is locked (options and Skip disabled, nothing posted on Enter); a frame that lists the grandchild round (frame.deckId still null) unlocks it and its answer posts at the grandchild issuer session and round', async (t) => {
  const lockRoot = choiceCard('fbtest-cui1-lock-root', { sessionId: SESSION.root, projectId: P.root }, 1, 'FBTEST-CUI1 lock root choice?')
  const lockGrand = choiceCard('fbtest-cui1-lock-grand', { sessionId: SESSION.grand, projectId: P.grand }, 2, 'FBTEST-CUI1 lock grandchild choice?')
  const d = await pageWith(t, frameOf([lockRoot, lockGrand], { decks: [rootDeck()], deckId: null }), { session: SESSION.root })
  await d.openDeck()
  const s0 = await d.state()
  assert.equal(s0.deck?.front?.key, entryKey(lockRoot), 'precondition: root card in front')
  assert.ok(s0.deck.front.options.every((o) => o.disabled === false), 'listed root round is unlocked although frame.deckId is null')
  assert.equal(s0.deck.front.skip?.disabled, false, 'root card Skip enabled')
  await switchTo(d, entryKey(lockGrand))
  const locked = await d.state()
  assert.ok(locked.deck.front.options.every((o) => o.disabled === true), 'missing issuer round: options locked')
  assert.equal(locked.deck.front.skip?.disabled, true, 'missing issuer round: Skip locked')
  await d.setDraft('FBTEST-CUI1 locked words')
  await d.enter()
  await assertNoPosts(d, 'locked card')
  const decks = [rootDeck(), { sessionId: SESSION.grand, projectId: P.grand, deckId: ROUND.grandProject, queuedCount: 0 }]
  await d.deliver(frameOf([lockRoot, lockGrand], { decks, deckId: null }))
  const unlocked = await until(d, (x) => x.deck?.front?.key === entryKey(lockGrand) && x.deck.front.options.every((o) => o.disabled === false))
  assert.equal(unlocked.deck.front.skip?.disabled, false, 'listed grandchild round: Skip enabled')
  const text = 'FBTEST-CUI1 unlocked answer'
  await d.reply(REPLY.closed)
  await d.setDraft(text)
  await confirmBy(d, () => d.enter())
  await assertPostsChecked(d, [bodyOf(lockGrand, ROUND.grandProject, text)], 'unlocked grandchild card answers at its issuer round')
})
deckCase('CUI1-DECK-LOCK-ST-02', 'closed round locks its remaining card until the next round', 'CUI1: two root Project cards in root round .1, frame.deckId null; the first answered with an accepted closed:true reply → the remaining card in that closed round is locked (options and Skip disabled, nothing posted); core\'s next frame names root round .2 for the remaining card, frame.deckId still null → it unlocks and its answer posts at round .2', async (t) => {
  const first = choiceCard('fbtest-cui1-closed-first', { sessionId: SESSION.root, projectId: P.root }, 1, 'FBTEST-CUI1 closed first?')
  const second = choiceCard('fbtest-cui1-closed-second', { sessionId: SESSION.root, projectId: P.root }, 2, 'FBTEST-CUI1 closed second?')
  const d = await pageWith(t, frameOf([first, second], { decks: [rootDeck(ROUND.root)], deckId: null }), { session: SESSION.root })
  await d.openDeck()
  await d.reply(REPLY.closed)
  const firstText = 'FBTEST-CUI1 closes round one'
  await d.setDraft(firstText)
  await confirmBy(d, () => d.enter())
  const locked = await until(d, (x) => x.deck?.front?.key === entryKey(second))
  assert.equal(locked.deck?.front?.key, entryKey(second), 'second card remains in front')
  assert.ok(locked.deck.front.options.every((o) => o.disabled === true), 'remaining card of the closed round: options locked')
  assert.equal(locked.deck.front.skip?.disabled, true, 'remaining card of the closed round: Skip locked')
  await d.setDraft('FBTEST-CUI1 not while closed')
  await d.enter()
  await sleep(QUIET_MS)
  assert.deepEqual(await postsChecked(d), [bodyOf(first, ROUND.root, firstText)], 'only the first answer posted')
  await d.deliver(frameOf([second], { decks: [rootDeck(ROUND.rootNext)], deckId: null }))
  const next = await until(d, (x) => x.deck?.front?.key === entryKey(second) && x.deck.front.options.every((o) => o.disabled === false))
  assert.equal(next.deck.front.skip?.disabled, false, 'next round frame unlocks the card')
  await d.reply(REPLY.closed)
  const secondText = 'FBTEST-CUI1 answers round two'
  await d.setDraft(secondText)
  await confirmBy(d, () => d.enter())
  await assertPostsChecked(d, [bodyOf(first, ROUND.root, firstText), bodyOf(second, ROUND.rootNext, secondText)], 'second card answers in the new round')
})

// ============================================================================ refusal, retry and settlement across viewers
deckCase('CUI1-DECK-SETTLE-ST-01', 'stale/duplicate refused then accepted settles both decks', 'CUI1: root Project viewer sees the child Project card and a root card; the child card\'s first answer is refused (409, a stale/duplicate refusal) → the card returns in front with the refusal shown and nothing closed or settled; the retry accepted closed:true posts at the child issuer round and leaves the deck; core\'s frame without the child card arrives → both main and the root Project conversation no longer show it, and no deck-close was posted', async (t) => {
  const child = CARDS.child
  const other = CARDS.root
  const d = await pageWith(t, frameOf([other, child]), { session: SESSION.root })
  await d.openDeck()
  await switchTo(d, entryKey(child))
  await d.reply(REPLY.refused)
  const refusedText = 'FBTEST-CUI1 refused answer'
  await d.setDraft(refusedText)
  await d.enter()
  const back = await until(d, (x) => x.deck?.front?.key === entryKey(child) && (x.deck.front.refused?.length ?? 0) > 0)
  assert.equal(back.deck?.front?.key, entryKey(child), 'refused card returns in front')
  assert.ok(back.deck.front.refused.some((line) => line.includes(REPLY.refused.json.code)), 'the refusal is shown: ' + show(back.deck.front.refused))
  await sleep(QUIET_MS)
  assert.deepEqual(await postsChecked(d), [bodyOf(child, ROUND.child, refusedText)], 'one refused post at the child issuer round')
  assert.deepEqual(await closeBodies(d), [], 'no deck-close after a refusal')
  const acceptedText = 'FBTEST-CUI1 accepted retry'
  await d.reply(REPLY.closed)
  await d.setDraft(acceptedText)
  await confirmBy(d, () => d.enter())
  const settled = await until(d, (x) => !x.deck || (x.deck.front?.key !== entryKey(child) && x.deck.backs.every((b) => b.key !== entryKey(child))))
  assert.equal(settled.deck?.front?.key ?? null, entryKey(other), 'accepted child card leaves the root Project deck')
  assert.deepEqual(await postsChecked(d), [bodyOf(child, ROUND.child, refusedText), bodyOf(child, ROUND.child, acceptedText)], 'the retry posted once at the child issuer round')
  await d.showSession(MANAGER)
  await d.deliver(frameOf([other], { decks: defaultDecks(), deckId: ROUND.main }))
  const main = await until(d, (x) => x.pile?.count === '1')
  assert.equal(main.pile?.count, '1', 'main shows only the remaining card')
  if (!main.deck) await d.openDeck()
  assert.deepEqual(order(await d.state()), [entryKey(other)], 'main no longer shows the settled child card')
  await d.showSession(SESSION.root)
  await sleep(QUIET_MS)
  const root = await d.state()
  assert.equal(root.pile?.count, '1', 'root Project conversation shows only the remaining card')
  if (root.deck) assert.deepEqual(order(root).filter((key) => key === entryKey(child)), [], 'root Project deck no longer shows the settled child card')
  assert.deepEqual(await closeBodies(d), [], 'no deck-close was posted')
})

// ============================================================================ per-conversation controller state and cleanup
deckCase('CUI1-DECK-EXPANDED-ST-01', 'main → root Project → main', 'CUI1: main opens its deck on two main cards then Project cards; the first main card is answered closed:true (its round locks the remaining main card), main expands the locked main card and its order is [main2, root, child]; switching to root Project shows the Project subtree and expands root\'s child card ([child, root]); switching back to main preserves main\'s expanded locked card and order [main2, root, child] and the closed-round lock (options and Skip disabled), not root\'s expansion', async (t) => {
  const mainFirst = choiceCard('fbtest-cui1-per-main-1', { sessionId: MANAGER }, 1, 'FBTEST-CUI1 per-main first?')
  const mainSecond = choiceCard('fbtest-cui1-per-main-2', { sessionId: MANAGER }, 2, 'FBTEST-CUI1 per-main second?')
  const frame = frameOf([mainFirst, mainSecond, CARDS.root, CARDS.child], { deckId: ROUND.main })
  const d = await pageWith(t, frame, { session: MANAGER })
  await d.openDeck()
  assert.equal((await d.state()).deck?.front?.key, entryKey(mainFirst), 'precondition: main first card in front')
  await d.reply(REPLY.closed)
  const text = 'FBTEST-CUI1 closes main round'
  await d.setDraft(text)
  await confirmBy(d, () => d.enter())
  const mainLocked = await until(d, (x) => x.deck?.front?.key === entryKey(mainSecond) && x.deck.front.options.every((o) => o.disabled === true))
  assert.ok(mainLocked.deck.front.options.every((o) => o.disabled === true), 'precondition: main second card locked by main\'s closed round')
  assert.equal(mainLocked.deck.front.skip?.disabled, true, 'precondition: main second card Skip locked')
  assert.deepEqual(order(mainLocked), [mainSecond, CARDS.root, CARDS.child].map((card) => entryKey(card)), 'precondition: main order')
  await d.showSession(SESSION.root)
  await until(d, (x) => x.pile?.count === '2')
  await ensureDeck(d)
  const rootFront = await until(d, (x) => x.deck?.front?.key === entryKey(CARDS.root))
  assert.equal(rootFront.deck?.front?.key, entryKey(CARDS.root), 'root Project starts at its own oldest card, not main\'s expanded card')
  await switchTo(d, entryKey(CARDS.child))
  assert.deepEqual(order(await d.state()), [CARDS.child, CARDS.root].map((card) => entryKey(card)), 'root Project expands its child card in its own order')
  await d.showSession(MANAGER)
  await ensureDeck(d)
  const mainBack = await until(d, (x) => x.deck?.front?.key === entryKey(mainSecond))
  assert.equal(mainBack.deck?.front?.key, entryKey(mainSecond), 'main returns to its own expanded card')
  assert.deepEqual(order(mainBack), [mainSecond, CARDS.root, CARDS.child].map((card) => entryKey(card)), 'main keeps its own order, not root\'s')
  assert.ok(mainBack.deck.front.options.every((o) => o.disabled === true), 'main keeps its closed-round lock on the expanded card')
  assert.equal(mainBack.deck.front.skip?.disabled, true, 'main keeps Skip locked on the closed-round card')
})
deckCase('CUI1-DECK-CLEANUP-ST-01', 'root answer completed while main is shown', 'CUI1: root Project viewer answers its first card and the route is held; the owner switches to main and the held route completes while main is shown → returning to root finds no pending key, no Retry, the root composer draft cleared (and no kept draft with the sent text), nothing replayed (the single original post); the next root card answers normally at its issuer round', async (t) => {
  const frame = frameOf([CARDS.root, CARDS.child], { deckId: ROUND.main })
  const d = await pageWith(t, frame, { session: SESSION.root })
  await d.openDeck()
  assert.equal((await d.state()).deck?.front?.key, entryKey(CARDS.root), 'precondition: root card in front')
  const text = 'FBTEST-CUI1 root answer completed away'
  const pendingKey = 'fishball-asks:pending.' + SESSION.root
  await d.reply({ hold: true, ...REPLY.held })
  await d.setDraft(text)
  await confirmBy(d, () => d.enter())
  await untilValue(() => rawPosts(d), (list) => list.length >= 1)
  const stored = await untilValue(() => d.stored(pendingKey), (value) => typeof value === 'string' && value.length > 0)
  assert.ok(typeof stored === 'string' && stored.length > 0, 'precondition: root pending key persisted while held')
  await d.showSession(MANAGER)
  await until(d, (x) => x.pile?.count === '2')
  assert.equal(await d.release(), true, 'the held root route completes while main is shown')
  await d.showSession(SESSION.root)
  const clearedPending = await untilValue(() => d.stored(pendingKey), (value) => value === null)
  assert.equal(clearedPending, null, 'root pending key removed after the held answer settled')
  const clearedDraft = await untilValue(async () => (await d.input(SESSION.root)).draft, (value) => value === '')
  assert.equal(clearedDraft, '', 'root composer draft cleaned up')
  const binding = await d.local(STORE.drafts(SESSION.root))
  assert.equal(binding === null || !binding.includes(text), true, 'no kept draft still holds the sent text: ' + show(binding))
  assert.equal(await d.run('document.querySelector(' + JSON.stringify(HOOK.answerRetry) + ') === null'), true, 'no Retry offered for the settled root answer')
  await sleep(QUIET_MS)
  assert.deepEqual(await postsChecked(d), [bodyOf(CARDS.root, ROUND.root, text)], 'the original root post is posted once, no stale replay')
  await ensureDeck(d)
  assert.equal((await d.state()).deck?.front?.key, entryKey(CARDS.child), 'remaining root card in front')
  const nextText = 'FBTEST-CUI1 next root answer'
  await d.reply(REPLY.closed)
  await d.setDraft(nextText)
  await confirmBy(d, () => d.enter())
  await assertPostsChecked(d, [bodyOf(CARDS.root, ROUND.root, text), bodyOf(CARDS.child, ROUND.child, nextText)], 'next root card answers normally at its child issuer round')
})
