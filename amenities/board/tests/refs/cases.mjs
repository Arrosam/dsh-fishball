/**
 * REFS black-box cases: target-qualified session refs on the board (REFS-0, the user's decision of
 * 2026-11-28: one Fishball manages several DSH targets, so a session ref is
 * `ses:<targetId>:<sessionId>`). Written from that requirement, fishball-core's target id contract
 * (contracts/targets.d.ts `TargetId`, constants.js `TARGETS`) and the board's tool contract; no file
 * of the board's src/ or index.js was read. Values and their sources: constants.mjs.
 *
 * Techniques:
 * - EP: REFS-EP-01 (waitingOn: 'user', qualified refs with `parent` / `t-<16>` and opaque session
 *   ids, and the refused forms: bare legacy, 'ses:', unknown or case-folded target words, characters
 *   outside the lowercase base32 alphabet); REFS-EP-02 (session links: the relation must be 'about');
 * - BVA: REFS-BVA-01 (target id 't-' + 15 / 16 / 17 characters, for waitingOn and a link);
 *   REFS-BVA-02 (session id of 0 vs 1 character);
 * - DT: REFS-DT-01, ref form (qualified / bare legacy) × value (new to the card / already stored on
 *   it, restated or omitted) → accepted / waiting-target / link-invalid; row 10 is the all-or-nothing
 *   rule (one invalid item refuses the whole call);
 * - ST: REFS-ST-01, a legacy waiting card: restate unchanged → ok; to in_progress → ok, waitingOn
 *   dropped; back to waiting with the same bare ref → refused (no longer stored); with a qualified ref → ok;
 * - REFS-DOC-01: the registered board_write parameter descriptions name the new form (REFS-0 point 5;
 *   a direct check, no partitioning).
 *
 * Level: in-process, the peers world (../peers/world.mjs): the board's real row with a fake
 * fishballInstance (apiVersion 2), tools run as the manager. A pre-change card is seeded by writing
 * `<home>/fishball-board/board.json` before the row loads (REFS-0 point 4's layout).
 * Oracles: "accepted" = board_write returns no `ok: false` and lists the card, and board_read returns
 * the stored value verbatim; "refused <code>" = `{ok: false, code}` and board_read unchanged.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { caseName } from 'fishball-test-helpers/cases'
import { BOARD, FIXTURE, PLUGIN, WAIT } from '../peers/constants.mjs'
import { fakeClock } from '../peers/subject.mjs'
import { worldFor } from '../peers/world.mjs'
import { CODE, DESCRIPTION, LEGACY, LINK_EP, OUTCOME, RELATION, SESSION_LENGTH_BVA, STATUS, TARGET_LENGTH_BVA, TITLE, WAITING_EP } from './constants.mjs'

const T = { timeout: WAIT.testMs }
const ID = Object.freeze({ ep01: 'REFS-EP-01', ep02: 'REFS-EP-02', bva01: 'REFS-BVA-01', bva02: 'REFS-BVA-02', dt01: 'REFS-DT-01', st01: 'REFS-ST-01', doc01: 'REFS-DOC-01' })
const json = (value) => JSON.stringify(value)

function row(id, part, title, fn) { test(caseName(id, part, title), T, fn) }

// ------------------------------------------------------------------------------------------------
// Helpers

/** A board world with core; `seed` cards are written to board.json before the row loads. */
async function boardWorld(t, seed) {
  fakeClock(t, FIXTURE.epochMs)
  const w = await worldFor(t, { core: true })
  if (seed) {
    const file = path.join(w.home, ...LEGACY.file)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, json({ v: LEGACY.version, cards: seed, archiveBytes: 0 }))
  }
  await w.load(PLUGIN.board)
  assert.ok(w.active(PLUGIN.board), 'the board row is up')
  return w
}

const legacyWorld = (t) => boardWorld(t, [structuredClone(LEGACY.card)])

async function readCards(w) {
  const result = await w.call(BOARD.tool.read, {})
  assert.ok(Array.isArray(result?.cards), 'board_read answers {cards}: ' + json(result))
  return result.cards
}

async function cardOf(w, id) {
  const card = (await readCards(w)).find((c) => c.id === id)
  assert.ok(card, `board_read has ${id}`)
  return card
}

/** board_write accepted: no refusal, the item's title is in the answer; returns that card's id. */
function acceptedId(result, title) {
  assert.notEqual(result?.ok, false, 'accepted: ' + json(result))
  const card = result?.cards?.find((c) => c.title === title)
  assert.ok(card?.id, `the answer lists "${title}": ${json(result)}`)
  return card.id
}

/** One board_write; asserts it is accepted or refused with `outcome` and, when refused, nothing changed. Returns the result. */
async function writeExpecting(w, cards, outcome) {
  const before = await readCards(w)
  const result = await w.call(BOARD.tool.write, { cards })
  if (outcome === OUTCOME.ok) {
    assert.notEqual(result?.ok, false, 'accepted: ' + json(result))
  } else {
    assert.deepEqual(result, { ok: false, code: outcome }, `refused ${outcome}`)
    assert.deepEqual(await readCards(w), before, 'a refused call changes nothing')
  }
  return result
}

/** A new waiting card on `waitingOn`; when accepted, board_read returns it verbatim. */
async function newWaiting(t, waitingOn, outcome) {
  const w = await boardWorld(t)
  // An absent target is left out of the item: a present key holding undefined is not lossless JSON.
  const item = { title: TITLE.subject, status: STATUS.waiting, ...(waitingOn === undefined ? {} : { waitingOn }) }
  const result = await writeExpecting(w, [item], outcome)
  if (outcome === OUTCOME.ok) assert.equal((await cardOf(w, acceptedId(result, TITLE.subject))).waitingOn, waitingOn, 'waitingOn stored verbatim')
}

/** A new todo card with the one `link`; when accepted, board_read returns it verbatim. */
async function newLinked(t, link, outcome) {
  const w = await boardWorld(t)
  const result = await writeExpecting(w, [{ title: TITLE.subject, status: STATUS.todo, links: [link] }], outcome)
  if (outcome === OUTCOME.ok) assert.deepEqual((await cardOf(w, acceptedId(result, TITLE.subject))).links, [link], 'the link stored verbatim')
}

const aboutLink = (to) => ({ to, relation: RELATION.about })
/** Runs one BVA value through the field it names. */
const byField = (t, value) => (value.field === 'waitingOn' ? newWaiting(t, value.value, value.outcome) : newLinked(t, aboutLink(value.value), value.outcome))

/** The legacy card restated with `changes` (title and status kept unless changed). */
const legacyItem = (changes = {}) => ({ id: LEGACY.card.id, title: LEGACY.card.title, status: LEGACY.card.status, ...changes })
const legacyLink = LEGACY.card.links[0]

/** REFS-DT-01's rules: each writes `items()` over the seeded legacy card and checks `then(card)` when accepted. */
const DT_RULES = Object.freeze([
  { row: 1, label: 'stored bare waitingOn, restated', items: () => [legacyItem({ waitingOn: LEGACY.card.waitingOn })], outcome: OUTCOME.ok, then: (c) => assert.equal(c.waitingOn, LEGACY.card.waitingOn) },
  { row: 2, label: 'stored bare waitingOn, omitted (kept)', items: () => [legacyItem()], outcome: OUTCOME.ok, then: (c) => assert.equal(c.waitingOn, LEGACY.card.waitingOn) },
  { row: 3, label: 'stored bare about link, restated', items: () => [legacyItem({ links: [legacyLink] })], outcome: OUTCOME.ok, then: (c) => assert.deepEqual(c.links, [legacyLink]) },
  { row: 4, label: 'stored bare about link, links omitted (kept)', items: () => [legacyItem()], outcome: OUTCOME.ok, then: (c) => assert.deepEqual(c.links, [legacyLink]) },
  { row: 5, label: 'new bare waitingOn (another session)', items: () => [legacyItem({ waitingOn: LEGACY.otherBare })], outcome: OUTCOME.waiting },
  { row: 6, label: 'new qualified waitingOn', items: () => [legacyItem({ waitingOn: LEGACY.qualified })], outcome: OUTCOME.ok, then: (c) => assert.equal(c.waitingOn, LEGACY.qualified) },
  { row: 7, label: 'stored bare link kept + a new bare about link', items: () => [legacyItem({ links: [legacyLink, aboutLink(LEGACY.otherBare)] })], outcome: OUTCOME.link },
  { row: 8, label: 'stored bare link kept + a new qualified about link', items: () => [legacyItem({ links: [legacyLink, aboutLink(LEGACY.qualified)] })], outcome: OUTCOME.ok, then: (c) => assert.deepEqual(c.links, [legacyLink, aboutLink(LEGACY.qualified)]) },
  { row: 9, label: "stored bare link's to with a new relation (source)", items: () => [legacyItem({ links: [{ to: legacyLink.to, relation: RELATION.source }] })], outcome: OUTCOME.link },
  { row: 10, label: 'one invalid item (a new card on a bare ref) beside a valid legacy restatement', items: () => [legacyItem(), { title: TITLE.companion, status: STATUS.waiting, waitingOn: LEGACY.otherBare }], outcome: OUTCOME.waiting },
  { row: 11, label: "a new card waiting on the bare value stored on another card (not stored on this one)", items: () => [legacyItem(), { title: TITLE.companion, status: STATUS.waiting, waitingOn: LEGACY.card.waitingOn }], outcome: OUTCOME.waiting },
  { row: 12, label: 'a new card with the bare about link stored on another card', items: () => [legacyItem(), { title: TITLE.companion, status: STATUS.todo, links: [legacyLink] }], outcome: OUTCOME.link },
].map(Object.freeze))

export function registerRefsCases() {
  // REFS-EP-01: waitingOn partitions on a new waiting card.
  for (const value of WAITING_EP) {
    row(ID.ep01, value.row, `waitingOn ${value.label} (${json(value.value)}): ${value.outcome}`, (t) => newWaiting(t, value.value, value.outcome))
  }

  // REFS-EP-02: links to a session ref on a new card.
  for (const value of LINK_EP) {
    row(ID.ep02, value.row, `link ${value.label} (${json(value.link)}): ${value.outcome}`, (t) => newLinked(t, value.link, value.outcome))
  }

  // REFS-BVA-01: target id length 15 / 16 / 17 after 't-'.
  for (const value of TARGET_LENGTH_BVA) {
    row(ID.bva01, value.row, `${value.field} with ${value.label} (${json(value.value)}): ${value.outcome}`, (t) => byField(t, value))
  }

  // REFS-BVA-02: session id empty vs one character.
  for (const value of SESSION_LENGTH_BVA) {
    row(ID.bva02, value.row, `${value.field} ${value.label}: ${value.outcome}`, (t) => byField(t, value))
  }

  // REFS-DT-01 row 0 (the precondition every rule stands on): the seeded card reads back unchanged.
  row(ID.dt01, 0, 'a card stored before the change (bare waitingOn and about link) is returned unchanged by board_read', async (t) => {
    const w = await legacyWorld(t)
    assert.deepEqual(await cardOf(w, LEGACY.card.id), LEGACY.card)
  })

  for (const rule of DT_RULES) {
    row(ID.dt01, rule.row, `legacy card: ${rule.label}: ${rule.outcome}`, async (t) => {
      const w = await legacyWorld(t)
      await writeExpecting(w, rule.items(), rule.outcome)
      if (rule.then) rule.then(await cardOf(w, LEGACY.card.id))
    })
  }

  // REFS-ST-01: the legacy waiting card through its states.
  row(ID.st01, 1, 'legacy waiting card: restate → ok (bare kept); in_progress → ok, waitingOn dropped; waiting on the same bare ref → waiting-target; waiting with waitingOn omitted → waiting-target; waiting on a qualified ref → ok', async (t) => {
    const w = await legacyWorld(t)
    await writeExpecting(w, [legacyItem({ waitingOn: LEGACY.card.waitingOn })], OUTCOME.ok)
    assert.equal((await cardOf(w, LEGACY.card.id)).waitingOn, LEGACY.card.waitingOn, 'waiting: the bare ref is kept')

    await writeExpecting(w, [legacyItem({ status: STATUS.inProgress })], OUTCOME.ok)
    const moved = await cardOf(w, LEGACY.card.id)
    assert.equal(moved.status, STATUS.inProgress)
    assert.equal(moved.waitingOn, undefined, 'in_progress: waitingOn dropped')

    await writeExpecting(w, [legacyItem({ waitingOn: LEGACY.card.waitingOn })], CODE.waiting)
    assert.equal((await cardOf(w, LEGACY.card.id)).status, STATUS.inProgress, 'the refused transition left it in_progress')

    // §3 (the review's B1): waiting with waitingOn omitted, and none stored any more, is refused.
    await writeExpecting(w, [legacyItem()], CODE.waiting)
    assert.equal((await cardOf(w, LEGACY.card.id)).status, STATUS.inProgress, 'the refused transition left it in_progress')

    await writeExpecting(w, [legacyItem({ waitingOn: LEGACY.qualified })], OUTCOME.ok)
    const back = await cardOf(w, LEGACY.card.id)
    assert.equal(back.status, STATUS.waiting)
    assert.equal(back.waitingOn, LEGACY.qualified)
  })

  // REFS-DOC-01: board_write's registered parameter descriptions name the new form.
  for (const [i, field] of DESCRIPTION.fields.entries()) {
    row(ID.doc01, i + 1, `board_write's ${field} parameter description names ${DESCRIPTION.form}`, async (t) => {
      const w = await boardWorld(t)
      const definition = w.manager.scope.registry.tools.get(BOARD.tool.write)
      const description = definition?.parameters?.properties?.cards?.items?.properties?.[field]?.description
      assert.equal(typeof description, 'string', `board_write declares a ${field} description: ${json(definition?.parameters)}`)
      assert.ok(description.includes(DESCRIPTION.form), `${field}: ${json(description)}`)
    })
  }
}
