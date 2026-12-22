/**
 * CUI1 — the ask deck's Q10 viewer scope model, black box from the contract alone (client.asks-model.js and
 * client.asks-resources.js loaded through the chunk loader in Node, no DOM and nothing of core runs).
 *
 * Covers:
 * - the resources vocabulary: ASKS_UI.viewerScope constants, ASKS_UI.hook.project and the chip's open hook (the chip's
 *   words are checked on the live deck, ps1-deck-project-chip.test.mjs: since PS1-WORKER it names a Project, never its id);
 * - viewerOf(frame, sessionId) decision table: manager / viewers entry (all, none, subtree, role forms, own projectId
 *   implied, unknown/null) / a Project session resolved from frame.projects (by projectSessionId or sessionId, parent →
 *   child → grandchild, sibling and unrelated subtrees) or frame.projectSessions / task and unknown sessions;
 * - entriesOf(frame, viewer) with a sessionId or a scope/role: all cards (main, Default task, every Project-issued
 *   and task-issued card) and rows sorted/ordered; subtree scopes own + listed projects only, main-issued cards and
 *   rows without a Project excluded, task cards following their live projectId; closed/non-question cards and invalid
 *   rows excluded; none / task / unknown / null viewers empty; question entry key/kind/title/index/of/answerable/deckId
 *   and contributed row key/kind/review/answerable:false;
 * - roundsOf / roundIdOf / queuedOf: frame.decks base, main legacy fallback appended only when missing and deckId
 *   present, no duplicate when main is listed, Project decks found when frame.deckId is null or absent, viewer filters
 *   (all unfiltered, subtree by round.projectId, main fallback and main listed excluded from subtree, none/task empty),
 *   safe-integer queuedCount sums.
 *
 * Techniques: decision tables for viewerOf, entriesOf and roundsOf; equivalence partitions of card issuers, scopes and
 * viewers; boundary values of queuedCount (0, valid positive, non-integer, string).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { asksModel, asksResources } from './support/asks-model.mjs'

const MANAGER = 'fbtest-cui1-manager'
const P = Object.freeze({ root: 'p_root', child: 'p_child', grand: 'p_grand', sib: 'p_sib', other: 'p_other', def: 'p_default', alias: 'p_alias', muted: 'p_muted' })
const S = Object.freeze({
  root: 'fbtest-cui1-ps-root', child: 'fbtest-cui1-ps-child', grand: 'fbtest-cui1-ps-grand', sib: 'fbtest-cui1-ps-sib', other: 'fbtest-cui1-ps-other',
  grandTask: 'fbtest-cui1-task-grand', otherTask: 'fbtest-cui1-task-other', defaultTask: 'fbtest-cui1-task-default', alias: 'fbtest-cui1-ps-alias', muted: 'fbtest-cui1-ps-muted',
})
const T = Object.freeze({ grand: 'T-CUI1G', other: 'T-CUI1O', default: 'T-CUI1D' })
const R = Object.freeze({
  main: 'fbtest-cui1-round-main.1', root: 'fbtest-cui1-round-root.1', child: 'fbtest-cui1-round-child.1',
  grandProject: 'fbtest-cui1-round-grand-project.1', grandTask: 'fbtest-cui1-round-grand-task.1',
  sib: 'fbtest-cui1-round-sib.1', other: 'fbtest-cui1-round-other.1', default: 'fbtest-cui1-round-default.1',
})
const ROUND_OF_SESSION = Object.freeze({
  [MANAGER]: R.main, [S.root]: R.root, [S.child]: R.child, [S.grand]: R.grandProject, [S.grandTask]: R.grandTask,
  [S.sib]: R.sib, [S.other]: R.other, [S.otherTask]: R.other, [S.defaultTask]: R.default,
})
const PROJECTS = Object.freeze([
  { id: P.root, parent_project_id: null, projectSessionId: S.root },
  { id: P.child, parent_project_id: P.root, projectSessionId: S.child },
  { id: P.grand, parent_project_id: P.child, projectSessionId: S.grand },
  { id: P.sib, parent_project_id: P.root, projectSessionId: S.sib },
  { id: P.other, parent_project_id: null, projectSessionId: S.other },
  { id: P.def, parent_project_id: null, projectSessionId: null },
  { id: P.alias, parent_project_id: null, sessionId: S.alias },
  { id: P.muted, parent_project_id: null, projectSessionId: S.muted },
])
const VIEWERS = Object.freeze({
  vAll: { kind: 'all' },
  vNone: { kind: 'none' },
  vSubRoot: { kind: 'subtree', projectId: P.root, projectIds: [P.child, P.grand, P.sib] },
  vOwnChild: { projectId: P.child },
  vRoleMain: { role: 'main' },
  vRoleTask: { role: 'task' },
  vRoleProject: { role: 'project', projectId: P.root, projectIds: [P.child, P.grand, P.sib] },
  vRoleProjectChild: { role: 'project', projectId: P.child, projectIds: [P.grand] },
  vBogus: { kind: 'bogus' },
  vNull: null,
  [S.muted]: { kind: 'none' },
})
const PROJECT_SESSIONS = Object.freeze({
  'fbtest-cui1-mapped-child': P.child,
  'fbtest-cui1-mapped-gone': 'p_unknown',
})
const scopeFrame = () => ({ managerSessionId: MANAGER, deckId: null, queuedCount: 0, decks: [], cards: [], projects: PROJECTS, viewers: VIEWERS, projectSessions: PROJECT_SESSIONS })

const sorted = (list) => [...(list ?? [])].sort()
function expectSubtree(scope, projectId, projectIds, note) {
  assert.equal(scope?.kind, 'subtree', note + ': kind')
  assert.equal(scope.projectId, projectId, note + ': projectId')
  assert.deepEqual(sorted(scope.projectIds), sorted(projectIds), note + ': projectIds own + listed/descendants')
}

caseTest('CUI1-MODEL-RES-01', 'resources vocabulary', 'ASKS_UI.viewerScope carries kind/all/subtree/none/projectId/projectIds; ASKS_UI.hook.project is data-fishball-deck-project and the hooks include data-fishball-deck-project-open (PS1-WORKER: the old "Project <id>" label is gone, the chip names the Project)', () => {
  const { ASKS_UI } = asksResources()
  const V = ASKS_UI.viewerScope
  assert.ok(V && typeof V === 'object', 'viewerScope constants')
  for (const [key, value] of [['kind', 'kind'], ['all', 'all'], ['subtree', 'subtree'], ['none', 'none'], ['projectId', 'projectId'], ['projectIds', 'projectIds']]) {
    assert.equal(V[key], value, 'viewerScope.' + key)
  }
  assert.equal(ASKS_UI.hook.project, 'data-fishball-deck-project', 'HOOK.project')
  assert.ok(Object.values(ASKS_UI.hook).includes('data-fishball-deck-project-open'), 'the chip button\'s open hook is a deck hook')
})

caseTest('CUI1-MODEL-VIEWER-01', 'viewerOf decision table', 'manager → all; viewers all/none/subtree/role forms normalized with own projectId + listed projectIds; unknown/null viewers → none; Project sessions resolve subtree from projects[].projectSessionId / projects[].sessionId / projectSessions with own + all descendants by parent_project_id; viewers entry overrides projects; task/unknown sessions → none', () => {
  const { viewerOf } = asksModel()
  const frame = scopeFrame()
  assert.equal(typeof viewerOf, 'function', 'viewerOf exported')
  assert.deepEqual(viewerOf(frame, MANAGER), { kind: 'all' }, 'manager session is all')
  assert.deepEqual(viewerOf(frame, 'vAll'), { kind: 'all' }, 'viewers all')
  assert.deepEqual(viewerOf(frame, 'vRoleMain'), { kind: 'all' }, 'role main normalizes to all')
  for (const [label, sessionId] of [['viewers none', 'vNone'], ['role task', 'vRoleTask'], ['bogus kind', 'vBogus'], ['null entry', 'vNull'], ['unknown session', 'fbtest-cui1-unknown'], ['task session', S.grandTask], ['null sessionId', null], ['undefined sessionId', undefined]]) {
    assert.deepEqual(viewerOf(frame, sessionId), { kind: 'none' }, label)
  }
  expectSubtree(viewerOf(frame, 'vSubRoot'), P.root, [P.root, P.child, P.grand, P.sib], 'viewers subtree scope')
  expectSubtree(viewerOf(frame, 'vOwnChild'), P.child, [P.child], 'projectId implies subtree and includes own projectId')
  expectSubtree(viewerOf(frame, 'vRoleProject'), P.root, [P.root, P.child, P.grand, P.sib], 'role project')
  expectSubtree(viewerOf(frame, 'vRoleProjectChild'), P.child, [P.child, P.grand], 'role project own + listed')
  expectSubtree(viewerOf(frame, S.root), P.root, [P.root, P.child, P.grand, P.sib], 'root project session subtree')
  expectSubtree(viewerOf(frame, S.child), P.child, [P.child, P.grand], 'child project session subtree')
  expectSubtree(viewerOf(frame, S.grand), P.grand, [P.grand], 'grandchild project session subtree')
  expectSubtree(viewerOf(frame, S.sib), P.sib, [P.sib], 'sibling project session subtree')
  expectSubtree(viewerOf(frame, S.other), P.other, [P.other], 'unrelated project session subtree')
  expectSubtree(viewerOf(frame, S.alias), P.alias, [P.alias], 'projects[].sessionId alias')
  assert.deepEqual(viewerOf(frame, S.muted), { kind: 'none' }, 'viewers entry overrides project session binding')
  expectSubtree(viewerOf(frame, 'fbtest-cui1-mapped-child'), P.child, [P.child, P.grand], 'projectSessions mapping to a project')
  expectSubtree(viewerOf(frame, 'fbtest-cui1-mapped-gone'), 'p_unknown', ['p_unknown'], 'projectSessions mapping to a project not listed')
})

const at = (minutes) => Date.UTC(2026, 11, 19, 9, 0) + minutes * 60_000
const freeQ = (id, text) => ({ id, question: text })
const makeCard = (cardId, fields, minutes, questions) => ({ kind: 'question', state: 'open', cardId, version: 'v-' + cardId, askedAt: at(minutes), questions, ...fields })
const mainCard = makeCard('cui1-main', { sessionId: MANAGER }, 1, [freeQ('q1', 'FBTEST-CUI1 main one?'), freeQ('q2', 'FBTEST-CUI1 main two?')])
const rootCard = makeCard('cui1-root', { sessionId: S.root, projectId: P.root }, 2, [freeQ('q1', 'FBTEST-CUI1 root?')])
const defaultTaskCard = makeCard('cui1-default-task', { sessionId: S.defaultTask, taskId: T.default, projectId: P.def }, 3, [freeQ('q1', 'FBTEST-CUI1 default task?')])
const childCard = makeCard('cui1-child', { sessionId: S.child, projectId: P.child }, 4, [freeQ('q1', 'FBTEST-CUI1 child?')])
const grandTaskCard = makeCard('cui1-grand-task', { sessionId: S.grandTask, taskId: T.grand, projectId: P.grand }, 5, [freeQ('q1', 'FBTEST-CUI1 grandchild task?')])
const sibCard = makeCard('cui1-sib', { sessionId: S.sib, projectId: P.sib }, 6, [freeQ('q1', 'FBTEST-CUI1 sibling?')])
const otherTaskCard = makeCard('cui1-other-task', { sessionId: S.otherTask, taskId: T.other, projectId: P.other }, 7, [freeQ('q1', 'FBTEST-CUI1 other task?')])
const closedRootCard = makeCard('cui1-closed-root', { sessionId: S.root, projectId: P.root, state: 'closed' }, 2, [freeQ('q1', 'FBTEST-CUI1 closed?')])
const nonQuestionCard = makeCard('cui1-not-a-question', { sessionId: S.root, projectId: P.root, kind: 'notice' }, 4, [freeQ('q1', 'FBTEST-CUI1 not a question card?')])
const row = (id, projectId, extra = {}) => ({ id, source: 'fbtest-cui1-amenity', title: 'FBTEST-CUI1 row ' + id, ...(projectId ? { projectId } : {}), ...extra })
const rowMain = row('r_main', null)
const rowRoot = row('r_root', P.root)
const rowChild = row('r_child', P.child)
const rowGrand = row('r_grand', P.grand)
const rowSib = row('r_sib', P.sib)
const rowOther = row('r_other', P.other)
const rowDefault = row('r_default', P.def)
const invalidRows = [null, {}, { id: 'no-source', title: 'FBTEST-CUI1 invalid' }, { source: 'fbtest-cui1-amenity', title: 'FBTEST-CUI1 invalid' }, { id: 'no-title', source: 'fbtest-cui1-amenity' }]
const deck = (sessionId, deckId, queuedCount, extra = {}) => ({ sessionId, deckId, queuedCount, ...extra })
const decks = [
  deck(MANAGER, R.main, 2),
  deck(S.root, R.root, 0, { projectId: P.root }),
  deck(S.child, R.child, 0, { projectId: P.child }),
  deck(S.grand, R.grandProject, 0, { projectId: P.grand }),
  deck(S.grandTask, R.grandTask, 0, { taskId: T.grand, projectId: P.grand }),
  deck(S.sib, R.sib, 0, { projectId: P.sib }),
  deck(S.other, R.other, 0, { projectId: P.other }),
  deck(S.otherTask, R.other, 0, { taskId: T.other, projectId: P.other }),
  deck(S.defaultTask, R.default, 0, { taskId: T.default, projectId: P.def }),
]
function entriesFrame() {
  return {
    managerSessionId: MANAGER, deckId: null, queuedCount: 0,
    cards: [sibCard, mainCard, grandTaskCard, closedRootCard, childCard, defaultTaskCard, nonQuestionCard, rootCard, otherTaskCard],
    rows: [rowOther, rowMain, invalidRows[0], rowChild, invalidRows[1], rowRoot, rowGrand, invalidRows[2], rowSib, invalidRows[3], rowDefault, invalidRows[4]],
    decks, projects: PROJECTS, viewers: VIEWERS, projectSessions: PROJECT_SESSIONS,
  }
}
function assertEntries(entries, cards, rows, note) {
  const pairs = cards.flatMap((card) => card.questions.map((question, index) => ({ card, question, index, of: card.questions.length })))
  const questions = entries.filter((entry) => entry.answerable === true)
  const contributions = entries.filter((entry) => entry.answerable === false)
  assert.equal(entries.length, pairs.length + rows.length, note + ': entry count')
  assert.deepEqual(questions.map((entry) => entry.key), pairs.map(({ card, question }) => JSON.stringify([card.cardId, question.id])), note + ': question keys oldest first')
  for (let i = 0; i < pairs.length; i += 1) {
    const entry = questions[i]
    const { card, question, index, of } = pairs[i]
    assert.equal(entry.card, card, note + ': card reference of ' + card.cardId)
    assert.equal(entry.question, question, note + ': question reference of ' + card.cardId)
    assert.equal(entry.kind, 'ask', note + ': question kind of ' + card.cardId)
    assert.equal(entry.index, index, note + ': question index of ' + card.cardId)
    assert.equal(entry.of, of, note + ': question count of ' + card.cardId)
    assert.equal(typeof entry.title, 'string', note + ': question title of ' + card.cardId)
    assert.equal(entry.answerable, true, note + ': question answerable of ' + card.cardId)
    assert.equal(entry.deckId, ROUND_OF_SESSION[card.sessionId], note + ': issuer round of ' + card.cardId)
  }
  assert.deepEqual(contributions.map((entry) => entry.row.id), rows.map((item) => item.id), note + ': contributed rows in frame order')
  for (let i = 0; i < rows.length; i += 1) {
    const entry = contributions[i]
    const item = rows[i]
    assert.equal(entry.key, JSON.stringify([item.source, item.id]), note + ': row key of ' + item.id)
    assert.equal(entry.kind, 'review', note + ': row kind of ' + item.id)
    assert.equal(entry.title, item.title, note + ': row title of ' + item.id)
    assert.equal(entry.answerable, false, note + ': row not answerable of ' + item.id)
    assert.equal(entry.index, 0, note + ': row index of ' + item.id)
    assert.equal(entry.of, 1, note + ': row of of ' + item.id)
  }
}

const ALL_CARDS = Object.freeze([mainCard, rootCard, defaultTaskCard, childCard, grandTaskCard, sibCard, otherTaskCard])
const ALL_ROWS = Object.freeze([rowOther, rowMain, rowChild, rowRoot, rowGrand, rowSib, rowDefault])
const ROOT_CARDS = Object.freeze([rootCard, childCard, grandTaskCard, sibCard])
const ROOT_ROWS = Object.freeze([rowChild, rowRoot, rowGrand, rowSib])
const CHILD_CARDS = Object.freeze([childCard, grandTaskCard])
const CHILD_ROWS = Object.freeze([rowChild, rowGrand])
const ENTRY_SCOPES = Object.freeze([
  ['manager session string', MANAGER, ALL_CARDS, ALL_ROWS],
  ['all scope', { kind: 'all' }, ALL_CARDS, ALL_ROWS],
  ['role main', { role: 'main' }, ALL_CARDS, ALL_ROWS],
  ['root project session', S.root, ROOT_CARDS, ROOT_ROWS],
  ['root explicit subtree scope', { kind: 'subtree', projectId: P.root, projectIds: [P.child, P.grand, P.sib] }, ROOT_CARDS, ROOT_ROWS],
  ['role project root', { role: 'project', projectId: P.root, projectIds: [P.child, P.grand, P.sib] }, ROOT_CARDS, ROOT_ROWS],
  ['root own projectId only', { kind: 'subtree', projectId: P.root }, [rootCard], [rowRoot]],
  ['child project session', S.child, CHILD_CARDS, CHILD_ROWS],
  ['child scope own implied by projectId with listed grandchild', { projectId: P.child, projectIds: [P.grand] }, CHILD_CARDS, CHILD_ROWS],
  ['role project child with listed grandchild', { role: 'project', projectId: P.child, projectIds: [P.grand] }, CHILD_CARDS, CHILD_ROWS],
  ['grandchild project session sees own task card', S.grand, [grandTaskCard], [rowGrand]],
  ['sibling project session', S.sib, [sibCard], [rowSib]],
  ['unrelated project session excludes Default', S.other, [otherTaskCard], [rowOther]],
])
for (const [label, viewer, cards, rows] of ENTRY_SCOPES) {
  caseTest('CUI1-MODEL-ENTRIES-DT-01', label, 'entriesOf(frame, ' + label + ') → ' + cards.length + ' question card(s) in askedAt order (answerable true, issuer round deckId) then ' + rows.length + ' valid contributed row(s) (answerable false, kind review); closed and non-question cards excluded', () => {
    const { entriesOf } = asksModel()
    assertEntries(entriesOf(entriesFrame(), viewer), cards, rows, label)
  })
}
const EMPTY_VIEWERS = Object.freeze([
  ['none scope', { kind: 'none' }], ['role task', { role: 'task' }], ['task session', S.grandTask],
  ['Default task session', S.defaultTask], ['unknown session', 'fbtest-cui1-unknown'], ['bogus scope kind', { kind: 'bogus' }],
  ['empty scope', {}], ['project role without projectId', { role: 'project' }], ['null viewer', null], ['undefined viewer', undefined],
])
for (const [label, viewer] of EMPTY_VIEWERS) {
  caseTest('CUI1-MODEL-ENTRIES-EP-01', label, 'entriesOf(frame, ' + label + ') → [] (no card, no row)', () => {
    const { entriesOf } = asksModel()
    assert.deepEqual(entriesOf(entriesFrame(), viewer), [], label)
  })
}

caseTest('CUI1-MODEL-ROUNDS-01', 'roundsOf base, fallback and viewer filters', 'frame.decks is the base; main legacy round {sessionId: manager, deckId: frame.deckId, queuedCount: frame.queuedCount ?? 0} is appended when main is not listed and frame.deckId is present; no viewer → legacy unfiltered; all/role main → unfiltered; subtree/role project → rounds whose projectId is in scope (main fallback and main listed excluded); none/task/unknown → []; main listed is not duplicated and wins over legacy fields', () => {
  const { roundsOf } = asksModel()
  const baseDecks = [
    deck(S.root, R.root, 1, { projectId: P.root }),
    deck(S.child, R.child, 3, { projectId: P.child }),
    deck(S.grandTask, R.grandTask, 0, { taskId: T.grand, projectId: P.grand }),
    deck(S.other, R.other, '2', { projectId: P.other }),
    deck(S.sib, R.sib, 1.5, { projectId: P.sib }),
  ]
  const frame = { managerSessionId: MANAGER, deckId: R.main, queuedCount: 2, decks: baseDecks, cards: [], projects: PROJECTS }
  const ids = (rounds) => sorted(rounds.map((round) => round.sessionId))
  const legacyMain = { sessionId: MANAGER, deckId: R.main, queuedCount: 2 }
  for (const [label, rounds] of [['no viewer', roundsOf(frame)], ['undefined viewer', roundsOf(frame, undefined)], ['manager session string', roundsOf(frame, MANAGER)], ['all scope', roundsOf(frame, { kind: 'all' })], ['role main', roundsOf(frame, { role: 'main' })]]) {
    assert.equal(rounds.length, baseDecks.length + 1, label + ': base decks plus main fallback')
    assert.deepEqual(ids(rounds), ids([...baseDecks, legacyMain]), label + ': all issuer rounds')
    assert.deepEqual(rounds.find((round) => round.sessionId === MANAGER), legacyMain, label + ': main legacy fallback')
  }
  const rootScope = [S.root, S.child, S.grandTask, S.sib]
  for (const [label, rounds] of [
    ['root project session', roundsOf(frame, S.root)],
    ['root explicit subtree', roundsOf(frame, { kind: 'subtree', projectId: P.root, projectIds: [P.child, P.grand, P.sib] })],
    ['role project root', roundsOf(frame, { role: 'project', projectId: P.root, projectIds: [P.child, P.grand, P.sib] })],
  ]) {
    assert.deepEqual(ids(rounds), sorted(rootScope), label + ': only rounds whose projectId is in scope')
    assert.equal(rounds.some((round) => round.sessionId === MANAGER), false, label + ': main fallback excluded')
  }
  assert.deepEqual(ids(roundsOf(frame, S.child)), sorted([S.child, S.grandTask]), 'child project session includes grandchild task round')
  assert.deepEqual(ids(roundsOf(frame, S.grand)), [S.grandTask], 'grandchild project session only its task round')
  assert.deepEqual(ids(roundsOf(frame, S.sib)), [S.sib], 'sibling project session only its round')
  assert.deepEqual(ids(roundsOf(frame, S.other)), [S.other], 'unrelated project session only its round')
  assert.deepEqual(ids(roundsOf(frame, { kind: 'subtree', projectId: P.root, projectIds: [P.child] })), sorted([S.root, S.child]), 'explicit scope does not add unlisted descendants')
  assert.deepEqual(ids(roundsOf(frame, { kind: 'subtree', projectId: P.child })), [S.child], 'projectId implies subtree own round')
  for (const [label, viewer] of [['none scope', { kind: 'none' }], ['role task', { role: 'task' }], ['task session', S.grandTask], ['unknown session', 'fbtest-cui1-unknown'], ['bogus scope', { kind: 'bogus' }], ['empty scope', {}]]) {
    assert.deepEqual(roundsOf(frame, viewer), [], label + ': no rounds')
  }
  const listedMain = { sessionId: MANAGER, deckId: 'fbtest-cui1-round-main.listed', queuedCount: 4 }
  const listedRoot = deck(S.root, R.root, 1, { projectId: P.root })
  const listed = { managerSessionId: MANAGER, deckId: 'fbtest-cui1-round-main.legacy', queuedCount: 9, decks: [listedMain, listedRoot], cards: [], projects: PROJECTS }
  for (const rounds of [roundsOf(listed), roundsOf(listed, MANAGER), roundsOf(listed, { kind: 'all' })]) {
    assert.equal(rounds.length, 2, 'main listed: no duplicate fallback')
    assert.deepEqual(rounds.find((round) => round.sessionId === MANAGER), listedMain, 'listed main round wins over legacy fields')
    assert.deepEqual(rounds.find((round) => round.sessionId === S.root), listedRoot, 'project round listed')
  }
  assert.deepEqual(roundsOf(listed, S.root).map((round) => round.sessionId), [S.root], 'subtree excludes listed main round without projectId')
  const noDecks = { managerSessionId: MANAGER, deckId: R.main, queuedCount: 0 }
  assert.deepEqual(roundsOf(noDecks), [{ sessionId: MANAGER, deckId: R.main, queuedCount: 0 }], 'missing decks: main fallback only')
  assert.deepEqual(roundsOf({ managerSessionId: MANAGER, decks: [listedRoot] }), [listedRoot], 'absent frame.deckId: no main fallback')
  assert.deepEqual(roundsOf({ managerSessionId: null, deckId: R.main, decks: [listedRoot] }), [listedRoot], 'no manager: no fallback')
})

caseTest('CUI1-MODEL-ROUNDS-02', 'Project rounds when frame.deckId is null or absent', 'a Project conversation works with frame.deckId null or absent: roundsOf returns the listed Project decks without a main fallback, roundIdOf finds the issuer Project round, entriesOf gives its cards that deckId and answerable true; main has no round (null)', () => {
  const { roundsOf, roundIdOf, entriesOf } = asksModel()
  const rootDeck = deck(S.root, R.root, 1, { projectId: P.root })
  for (const [label, frame] of [
    ['deckId null', { managerSessionId: MANAGER, deckId: null, queuedCount: 0, decks: [rootDeck], cards: [rootCard], projects: PROJECTS }],
    ['deckId absent', { managerSessionId: MANAGER, queuedCount: 0, decks: [rootDeck], cards: [rootCard], projects: PROJECTS }],
  ]) {
    assert.deepEqual(roundsOf(frame).map((round) => round.sessionId), [S.root], label + ': no main fallback')
    assert.deepEqual(roundsOf(frame, S.root), [rootDeck], label + ': root project round')
    assert.equal(roundIdOf(frame, S.root), R.root, label + ': roundIdOf unfiltered finds Project round')
    assert.equal(roundIdOf(frame, S.root, S.root), R.root, label + ': roundIdOf filtered by root viewer finds Project round')
    assert.equal(roundIdOf(frame, S.root, MANAGER), R.root, label + ': all viewer finds Project round')
    assert.equal(roundIdOf(frame, MANAGER, MANAGER), null, label + ': main has no round')
    assert.equal(roundIdOf(frame, MANAGER), null, label + ': main unfiltered round is null')
    assert.equal(roundIdOf(frame, S.child, S.root), null, label + ': unlisted child round is null')
    assert.equal(roundIdOf(frame, S.root, { kind: 'none' }), null, label + ': none viewer finds no round')
    const entries = entriesOf(frame, S.root)
    assert.equal(entries.length, 1, label + ': root viewer entry')
    assert.equal(entries[0].key, JSON.stringify([rootCard.cardId, rootCard.questions[0].id]), label + ': entry key')
    assert.equal(entries[0].answerable, true, label + ': entry answerable')
    assert.equal(entries[0].deckId, R.root, label + ': entry issuer round')
    assert.equal(entriesOf(frame, MANAGER)[0].deckId, R.root, label + ': main all viewer entry issuer round')
  }
})

caseTest('CUI1-MODEL-ROUNDS-03', 'roundIdOf and entriesOf fallback/missing rounds', 'roundIdOf respects the viewer filter (root sees child and grandchild task rounds; child excludes ancestor and other; task/none empty); entriesOf all uses main legacy fallback for main cards and issuer decks for Project/task cards; a card whose issuer has no listed round stays listed answerable with deckId null', () => {
  const { roundsOf, roundIdOf, entriesOf, queuedOf } = asksModel()
  const baseDecks = [
    deck(S.root, R.root, 1, { projectId: P.root }),
    deck(S.child, R.child, 3, { projectId: P.child }),
    deck(S.grandTask, R.grandTask, 0, { taskId: T.grand, projectId: P.grand }),
    deck(S.other, R.other, '2', { projectId: P.other }),
    deck(S.sib, R.sib, 1.5, { projectId: P.sib }),
  ]
  const frame = { managerSessionId: MANAGER, deckId: R.main, queuedCount: 2, decks: baseDecks, cards: [], projects: PROJECTS }
  assert.equal(roundIdOf(frame, S.root, S.root), R.root, 'root viewer finds own round')
  assert.equal(roundIdOf(frame, S.child, S.root), R.child, 'root viewer finds child round')
  assert.equal(roundIdOf(frame, S.grandTask, S.root), R.grandTask, 'root viewer finds grandchild task round')
  assert.equal(roundIdOf(frame, S.root, S.child), null, 'child viewer excludes parent round')
  assert.equal(roundIdOf(frame, S.child, S.child), R.child, 'child viewer finds own round')
  assert.equal(roundIdOf(frame, S.grandTask, S.child), R.grandTask, 'child viewer finds grandchild task round')
  assert.equal(roundIdOf(frame, S.child, S.other), null, 'unrelated viewer excludes child round')
  assert.equal(roundIdOf(frame, MANAGER, MANAGER), R.main, 'all viewer finds main legacy fallback')
  assert.equal(roundIdOf(frame, MANAGER, S.root), null, 'subtree excludes main fallback')
  assert.equal(roundIdOf(frame, S.root, { role: 'task' }), null, 'task role finds no round')
  assert.equal(roundIdOf(frame, S.grandTask, { kind: 'none' }), null, 'none scope finds no round')
  assert.equal(roundIdOf(frame, 'fbtest-cui1-unknown', MANAGER), null, 'unknown issuer round is null')
  assert.equal(queuedOf(frame), 6, 'queuedOf no viewer sums main 2 + root 1 + child 3 + grandTask 0; string/fraction ignored')
  assert.equal(queuedOf(frame, MANAGER), 6, 'queuedOf all sums every safe-integer count')
  assert.equal(queuedOf(frame, { kind: 'all' }), 6, 'queuedOf all scope')
  assert.equal(queuedOf(frame, { role: 'main' }), 6, 'queuedOf role main')
  assert.equal(queuedOf(frame, S.root), 4, 'queuedOf root subtree 1 + 3 + 0; sib fraction ignored')
  assert.equal(queuedOf(frame, { kind: 'subtree', projectId: P.root, projectIds: [P.child, P.grand, P.sib] }), 4, 'queuedOf root subtree scope')
  assert.equal(queuedOf(frame, S.child), 3, 'queuedOf child subtree 3 + 0')
  assert.equal(queuedOf(frame, S.grand), 0, 'queuedOf grandchild project only zero count')
  assert.equal(queuedOf(frame, S.other), 0, 'queuedOf non-integer count is ignored')
  assert.equal(queuedOf(frame, S.sib), 0, 'queuedOf fractional count is ignored')
  assert.equal(queuedOf(frame, { kind: 'subtree', projectId: P.root, projectIds: [P.child] }), 4, 'queuedOf explicit scope own + listed')
  for (const [label, viewer] of [['none', { kind: 'none' }], ['task role', { role: 'task' }], ['task session', S.grandTask], ['unknown', 'fbtest-cui1-unknown']]) {
    assert.equal(queuedOf(frame, viewer), 0, 'queuedOf ' + label + ' is zero')
  }
  assert.equal(queuedOf({ managerSessionId: MANAGER, deckId: R.main, queuedCount: 4, decks: [deck(MANAGER, 'fbtest-cui1-round-main.listed', 1), deck(S.root, R.root, 1, { projectId: P.root })] }), 2, 'main listed not duplicated in queued sum')
  const fallback = { managerSessionId: MANAGER, deckId: R.main, queuedCount: 2, decks: [deck(S.root, R.root, 0, { projectId: P.root })], cards: [mainCard, rootCard, grandTaskCard], projects: PROJECTS }
  const all = entriesOf(fallback, MANAGER)
  const deckOf = (card) => all.filter((entry) => entry.card === card).map((entry) => entry.deckId)
  assert.deepEqual(deckOf(mainCard), [R.main, R.main], 'main card questions use main legacy fallback round')
  assert.deepEqual(deckOf(rootCard), [R.root], 'root card uses root issuer deck')
  assert.deepEqual(deckOf(grandTaskCard), [null], 'task card whose issuer round is not listed has deckId null')
  assert.equal(all.filter((entry) => entry.card === grandTaskCard)[0].answerable, true, 'a card without a listed round is still listed, unlocked only by its deckId')
  const none = { managerSessionId: MANAGER, deckId: null, decks: [], cards: [rootCard, grandTaskCard], projects: PROJECTS }
  assert.deepEqual(entriesOf(none, S.root).map((entry) => [entry.card.cardId, entry.answerable, entry.deckId]), [[rootCard.cardId, true, null], [grandTaskCard.cardId, true, null]], 'no decks at all: cards listed with null deckId')
})

caseTest('CUI1-MODEL-VIEWER-02', 'viewerScopeOf: named kind is authoritative', 'a viewer scope with an explicit unknown kind is none even when role is main (core parity), never falling back to the role; an absent kind with role main is all; unknown kind with projectId is none; role task is none; role project with projectId is subtree own + listed; null/unknown is none', () => {
  const { viewerScopeOf } = asksModel()
  assert.equal(typeof viewerScopeOf, 'function', 'viewerScopeOf exported')
  assert.deepEqual(viewerScopeOf({ role: 'main' }), { kind: 'all' }, 'absent kind + role main is all')
  assert.deepEqual(viewerScopeOf({ kind: undefined, role: 'main' }), { kind: 'all' }, 'undefined kind + role main is all')
  assert.deepEqual(viewerScopeOf({ kind: 'bogus', role: 'main' }), { kind: 'none' }, 'unknown explicit kind + role main is none')
  assert.deepEqual(viewerScopeOf({ kind: 'bogus', role: 'task' }), { kind: 'none' }, 'unknown explicit kind + role task is none')
  assert.deepEqual(viewerScopeOf({ kind: 'bogus', projectId: P.root }), { kind: 'none' }, 'unknown explicit kind + projectId is none')
  assert.deepEqual(viewerScopeOf({ kind: 'all', role: 'task' }), { kind: 'all' }, 'explicit all kind wins')
  assert.deepEqual(viewerScopeOf({ kind: 'none', role: 'main' }), { kind: 'none' }, 'explicit none kind wins')
  assert.deepEqual(viewerScopeOf({ role: 'task' }), { kind: 'none' }, 'role task only is none')
  expectSubtree(viewerScopeOf({ role: 'project', projectId: P.child, projectIds: [P.grand] }), P.child, [P.child, P.grand], 'role project subtree own + listed')
  assert.deepEqual(viewerScopeOf({ role: 'project' }), { kind: 'none' }, 'role project without projectId is none')
  for (const value of [null, undefined, 'vAll', 42, []]) assert.deepEqual(viewerScopeOf(value), { kind: 'none' }, 'non-object viewer is none: ' + String(value))
})

function fakeArea() {
  const values = new Map()
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)) },
    removeItem: (key) => { values.delete(key) },
  }
}
caseTest('CUI1-MODEL-STORE-01', 'deckStore(scope) scoped persistence', 'two deckStore(scope) instances keep separate open / order / returned sessionStorage keys (fishball-asks:open|order|returned.<scope>), a new store reads its own state, closing one scope leaves the other untouched, no scope reads or writes the legacy no-scope keys, the legacy deckStore() still uses fishball-asks:open / order / returned unchanged, and returned answers adopted in one scope neither mark nor seed a draft in another scope', () => {
  const m = asksModel()
  const { ASKS_UI } = asksResources()
  const session = fakeArea()
  const local = fakeArea()
  const savedSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const savedLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const setGlobal = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  setGlobal('sessionStorage', session)
  setGlobal('localStorage', local)
  try {
    assert.equal(ASKS_UI.storage.openOf('s-main'), 'fishball-asks:open.s-main', 'scoped open key')
    assert.equal(ASKS_UI.storage.orderOf('s-main'), 'fishball-asks:order.s-main', 'scoped order key')
    assert.equal(ASKS_UI.storage.adoptedOf('s-main'), 'fishball-asks:returned.s-main', 'scoped returned key')
    const main = m.deckStore('s-main')
    const root = m.deckStore('s-root')
    const legacy = m.deckStore()
    assert.deepEqual([main.get().open, main.get().order, root.get().open, root.get().order, legacy.get().open, legacy.get().order], [false, [], false, [], false, []], 'fresh stores start closed and empty without legacy fallback')
    main.set({ open: true, order: ['keyA'] })
    assert.equal(session.getItem('fishball-asks:open.s-main'), '1', 'main open key')
    assert.equal(session.getItem('fishball-asks:order.s-main'), JSON.stringify(['keyA']), 'main order key')
    assert.equal(session.getItem('fishball-asks:open'), null, 'scoped store never writes legacy open')
    assert.equal(session.getItem('fishball-asks:order'), null, 'scoped store never writes legacy order')
    assert.equal(session.getItem('fishball-asks:open.s-root'), null, 'main scope never writes root open')
    root.set({ open: true, order: ['keyB1', 'keyB2'] })
    assert.equal(session.getItem('fishball-asks:open.s-root'), '1', 'root open key')
    assert.equal(session.getItem('fishball-asks:order.s-root'), JSON.stringify(['keyB1', 'keyB2']), 'root order key')
    assert.equal(session.getItem('fishball-asks:order.s-main'), JSON.stringify(['keyA']), 'root scope never overwrites main order')
    assert.equal(session.getItem('fishball-asks:open'), null, 'root scope never writes legacy open')
    const mainAgain = m.deckStore('s-main')
    const rootAgain = m.deckStore('s-root')
    const legacyAgain = m.deckStore()
    assert.deepEqual([mainAgain.get().open, mainAgain.get().order], [true, ['keyA']], 're-created main store reads its own open/order')
    assert.deepEqual([rootAgain.get().open, rootAgain.get().order], [true, ['keyB1', 'keyB2']], 're-created root store reads its own open/order')
    assert.deepEqual([legacyAgain.get().open, legacyAgain.get().order], [false, []], 'legacy store does not read scoped keys')
    legacyAgain.set({ open: true, order: ['keyLegacy'] })
    assert.equal(session.getItem('fishball-asks:open'), '1', 'legacy open key unchanged')
    assert.equal(session.getItem('fishball-asks:order'), JSON.stringify(['keyLegacy']), 'legacy order key unchanged')
    assert.equal(session.getItem('fishball-asks:open.s-main'), '1', 'legacy store never overwrites scoped open')
    assert.equal(session.getItem('fishball-asks:order.s-main'), JSON.stringify(['keyA']), 'legacy store never overwrites scoped order')
    mainAgain.set({ open: false })
    assert.equal(session.getItem('fishball-asks:open.s-main'), null, 'closing main removes its open key')
    assert.equal(session.getItem('fishball-asks:open.s-root'), '1', 'closing main leaves root open')
    assert.equal(session.getItem('fishball-asks:open'), '1', 'closing main leaves legacy open')
    const entry = {
      key: JSON.stringify(['fbtest-cui1-returned', 'q']), kind: 'ask', answerable: true,
      card: { sessionId: 'fbtest-cui1-returned-session', cardId: 'fbtest-cui1-returned', returnedAnswers: [{ id: 'q', selected: [], custom: 'FBTEST returned text', returnedAt: 1234 }] },
      question: { id: 'q', question: 'FBTEST returned question?', options: [] },
    }
    const adopted = JSON.stringify([JSON.stringify(['fbtest-cui1-returned-session', entry.key, 1234])])
    const adoptedA = m.deckStore('s-returned-a')
    adoptedA.adopt([entry])
    assert.equal(session.getItem('fishball-asks:returned.s-returned-a'), adopted, 'scope A returned key')
    assert.equal(adoptedA.get().drafts[entry.key]?.text, 'FBTEST returned text', 'scope A recovers the returned draft')
    assert.equal(session.getItem('fishball-asks:returned'), null, 'scoped adopt never writes legacy returned')
    assert.equal(session.getItem('fishball-asks:returned.s-returned-b'), null, 'scope A adopt never writes scope B returned')
    const adoptedB = m.deckStore('s-returned-b')
    adoptedB.adopt([entry])
    assert.equal(session.getItem('fishball-asks:returned.s-returned-b'), adopted, 'scope B returned key')
    assert.equal(session.getItem('fishball-asks:returned.s-returned-a'), adopted, 'scope B adopt never overwrites scope A returned')
    assert.equal(session.getItem('fishball-asks:returned'), null, 'scope B adopt never writes legacy returned')
    m.deckStore().adopt([entry])
    assert.equal(session.getItem('fishball-asks:returned'), adopted, 'legacy adopt writes legacy returned key')
    assert.equal(session.getItem('fishball-asks:returned.s-returned-a'), adopted, 'legacy adopt never overwrites scope A returned')
    const reread = m.deckStore('s-returned-a')
    reread.adopt([entry])
    assert.deepEqual(reread.get().drafts, {}, 're-created scope A remembers its returned answer and seeds no second draft')
    const rereadB = m.deckStore('s-returned-b')
    rereadB.adopt([entry])
    assert.deepEqual(rereadB.get().drafts, {}, 're-created scope B remembers its returned answer')
  } finally {
    if (savedSession) Object.defineProperty(globalThis, 'sessionStorage', savedSession)
    else delete globalThis.sessionStorage
    if (savedLocal) Object.defineProperty(globalThis, 'localStorage', savedLocal)
    else delete globalThis.localStorage
  }
})
