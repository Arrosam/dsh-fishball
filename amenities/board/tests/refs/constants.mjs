/**
 * Oracle values of the REFS cases (target-qualified session refs on the board), taken from the
 * requirement and the contracts only, no file of the board's src/ or index.js:
 * - REFS-0, the user's decision of 2026-11-28 (one Fishball manages several DSH targets, so a
 *   session ref carries the DSH target id): a session ref is `ses:<targetId>:<sessionId>`;
 *   `waitingOn` (required exactly when status is `waiting`) is `user` or such a ref, anything else
 *   is refused `waiting-target`; a link to a session ref needs relation `about`, a malformed or bare
 *   legacy one (or the wrong relation) is refused `link-invalid`; a value already stored on that
 *   card (a bare legacy `ses:<id>` written before the change) stays readable and may be restated
 *   or omitted (kept); only a value new to that card follows the new grammar; board_write's
 *   waitingOn/links parameter descriptions name `ses:<targetId>:<sessionId>`;
 * - fishball-core's target id (contracts/targets.d.ts `TargetId`, contracts/constants.js
 *   `TARGETS.parentId` / `TARGETS.id`): exactly `parent`, or `t-` and 16 characters of the
 *   lowercase RFC 4648 base32 alphabet. Restated, not imported, so the board's tests need no core;
 * - the board's tool contract (§12.6 of instance-extension-points.md and the board design):
 *   board_write `{cards}` lists every open card, one invalid item refuses the whole call with
 *   `{ok: false, code}` and changes nothing; board_read returns the full stored cards;
 * - the store's file layout for seeding a pre-change card (`<profile home>/fishball-board/board.json`,
 *   `{v: 1, cards, archiveBytes}`, card id `bd_<9 base36>_<6 hex>`, epoch-ms times), as the
 *   requirement states it.
 */
import { FIXTURE as PEERS_FIXTURE, RETENTION } from '../peers/constants.mjs'

/** TARGETS.parentId / TARGETS.id (fishball-core contracts/constants.js). */
const TARGET_ID = Object.freeze({ parent: 'parent', prefix: 't-', chars: 16, alphabet: 'abcdefghijklmnopqrstuvwxyz234567' })

/** A valid 16-character body: every character from the alphabet, digits 2–7 included. */
const BODY = 'a2b3c4d5e6f7ghij'
if (BODY.length !== TARGET_ID.chars || [...BODY].some((c) => !TARGET_ID.alphabet.includes(c))) throw new Error('fixture target id body is off-grammar')

/** `ses:<targetId>:<sessionId>`, and the bare legacy `ses:<sessionId>`. */
const SES = 'ses:'
const qualified = (targetId, sessionId) => `${SES}${targetId}:${sessionId}`
const bare = (sessionId) => SES + sessionId
/** `t-` + `body`; `body` with its first character replaced by `char`. */
const tid = (body = BODY) => TARGET_ID.prefix + body
const withChar = (char) => tid(char + BODY.slice(1))

/** Test values: session ids and target ids (not product values). */
export const VALUE = Object.freeze({
  user: 'user',
  session: 'session-1',
  otherSession: 'session-2',
  oneChar: 'x',
  /** sessionId is opaque: it may contain ':'; no trimming or case folding. */
  withColon: 'a:b',
  untrimmed: ' Mixed Case ',
  parent: TARGET_ID.parent,
  remote: tid(),
  qualified,
  bare,
})

/** The refusal codes and relations (REFS-0). */
export const CODE = Object.freeze({ waiting: 'waiting-target', link: 'link-invalid' })
export const RELATION = Object.freeze({ about: 'about', source: 'source', blocks: 'blocks' })
export const STATUS = Object.freeze({ todo: 'todo', inProgress: 'in_progress', waiting: 'waiting' })

/** Expected outcomes: `ok` accepted, else the refusal code. */
const OK = 'accepted'
export const OUTCOME = Object.freeze({ ok: OK, waiting: CODE.waiting, link: CODE.link })

/** REFS-EP-01: waitingOn partitions. */
export const WAITING_EP = Object.freeze([
  { row: 1, label: "'user'", value: VALUE.user, outcome: OK },
  { row: 2, label: 'ses:parent:<id>', value: qualified(VALUE.parent, VALUE.session), outcome: OK },
  { row: 3, label: 'ses:t-<16>:<id>', value: qualified(VALUE.remote, VALUE.session), outcome: OK },
  { row: 4, label: "session id containing ':'", value: qualified(VALUE.remote, VALUE.withColon), outcome: OK },
  { row: 5, label: 'session id with spaces and capitals, kept verbatim', value: qualified(VALUE.parent, VALUE.untrimmed), outcome: OK },
  { row: 6, label: 'bare legacy ses:<id>', value: bare(VALUE.session), outcome: CODE.waiting },
  { row: 7, label: "'ses:'", value: SES, outcome: CODE.waiting },
  { row: 8, label: 'unknown target word ses:other:x', value: qualified('other', VALUE.oneChar), outcome: CODE.waiting },
  { row: 9, label: 'case-folded parent ses:PARENT:x', value: qualified(VALUE.parent.toUpperCase(), VALUE.oneChar), outcome: CODE.waiting },
  { row: 10, label: "uppercase prefix 'T-'", value: qualified(tid().toUpperCase().slice(0, 2) + BODY, VALUE.oneChar), outcome: CODE.waiting },
  { row: 11, label: 'uppercase letter in the 16 chars', value: qualified(withChar('A'), VALUE.oneChar), outcome: CODE.waiting },
  { row: 12, label: "digit '0' in the 16 chars", value: qualified(withChar('0'), VALUE.oneChar), outcome: CODE.waiting },
  { row: 13, label: "digit '1' in the 16 chars", value: qualified(withChar('1'), VALUE.oneChar), outcome: CODE.waiting },
  { row: 14, label: "digit '8' in the 16 chars", value: qualified(withChar('8'), VALUE.oneChar), outcome: CODE.waiting },
  { row: 15, label: "digit '9' in the 16 chars", value: qualified(withChar('9'), VALUE.oneChar), outcome: CODE.waiting },
  { row: 16, label: "uppercase scheme 'SES:'", value: SES.toUpperCase() + VALUE.parent + ':' + VALUE.oneChar, outcome: CODE.waiting },
  { row: 17, label: 'a target id with no session part (ses:t-<16>)', value: bare(VALUE.remote), outcome: CODE.waiting },
  { row: 18, label: "neither 'user' nor a ref", value: 'nobody', outcome: CODE.waiting },
  // §3: waitingOn is required exactly when status is waiting (the review's B1, 2026-11-28).
  { row: 19, label: 'absent (no waitingOn field)', value: undefined, outcome: CODE.waiting },
].map(Object.freeze))

/** REFS-EP-02: links whose `to` is a session ref. */
export const LINK_EP = Object.freeze([
  { row: 1, label: 'about → ses:parent:<id>', link: { to: qualified(VALUE.parent, VALUE.session), relation: RELATION.about }, outcome: OK },
  { row: 2, label: "about → ses:t-<16>:<id with ':'>", link: { to: qualified(VALUE.remote, VALUE.withColon), relation: RELATION.about }, outcome: OK },
  { row: 3, label: 'about → bare legacy ses:<id>', link: { to: bare(VALUE.session), relation: RELATION.about }, outcome: CODE.link },
  { row: 4, label: "about → 'ses:'", link: { to: SES, relation: RELATION.about }, outcome: CODE.link },
  { row: 5, label: 'about → ses:other:x', link: { to: qualified('other', VALUE.oneChar), relation: RELATION.about }, outcome: CODE.link },
  { row: 6, label: 'about → uppercase letter in the target id', link: { to: qualified(withChar('A'), VALUE.oneChar), relation: RELATION.about }, outcome: CODE.link },
  { row: 7, label: 'source → a valid qualified ref', link: { to: qualified(VALUE.parent, VALUE.session), relation: RELATION.source }, outcome: CODE.link },
  { row: 8, label: 'blocks → a valid qualified ref', link: { to: qualified(VALUE.remote, VALUE.oneChar), relation: RELATION.blocks }, outcome: CODE.link },
].map(Object.freeze))

/** Target ids of 15, 16 and 17 alphabet characters after 't-' (BVA on TARGETS.id.randomChars). */
const LENGTHS = Object.freeze([
  { chars: TARGET_ID.chars - 1, id: tid(BODY.slice(1)), ok: false },
  { chars: TARGET_ID.chars, id: tid(), ok: true },
  { chars: TARGET_ID.chars + 1, id: tid(BODY + 'k'), ok: false },
])
/** REFS-BVA-01: rows 1–3 waitingOn, rows 4–6 an about link. */
export const TARGET_LENGTH_BVA = Object.freeze([
  ...LENGTHS.map((l, i) => ({ row: i + 1, field: 'waitingOn', label: `t- + ${l.chars} chars`, value: qualified(l.id, VALUE.oneChar), outcome: l.ok ? OK : CODE.waiting })),
  ...LENGTHS.map((l, i) => ({ row: LENGTHS.length + i + 1, field: 'links', label: `t- + ${l.chars} chars`, value: qualified(l.id, VALUE.oneChar), outcome: l.ok ? OK : CODE.link })),
].map(Object.freeze))

/** REFS-BVA-02: session id of 0 vs 1 character. */
export const SESSION_LENGTH_BVA = Object.freeze([
  { row: 1, field: 'waitingOn', label: 'ses:parent: (empty)', value: qualified(VALUE.parent, ''), outcome: CODE.waiting },
  { row: 2, field: 'waitingOn', label: 'ses:parent:x (1 char)', value: qualified(VALUE.parent, VALUE.oneChar), outcome: OK },
  { row: 3, field: 'waitingOn', label: 'ses:t-<16>: (empty)', value: qualified(VALUE.remote, ''), outcome: CODE.waiting },
  { row: 4, field: 'waitingOn', label: 'ses:t-<16>:x (1 char)', value: qualified(VALUE.remote, VALUE.oneChar), outcome: OK },
  { row: 5, field: 'links', label: 'about → ses:parent: (empty)', value: qualified(VALUE.parent, ''), outcome: CODE.link },
  { row: 6, field: 'links', label: 'about → ses:parent:x (1 char)', value: qualified(VALUE.parent, VALUE.oneChar), outcome: OK },
].map(Object.freeze))

/** Seeded a day before the fake clock starts (written before the change). */
const SEED_AT = PEERS_FIXTURE.epochMs - RETENTION.dayMs
/** The pre-change card seeded into board.json (REFS-0 point 4's layout); waiting on a bare ref, with a bare about link. */
export const LEGACY = Object.freeze({
  card: Object.freeze({
    id: 'bd_0legacy01_a1b2c3',
    title: 'fbtest legacy card',
    note: '',
    status: STATUS.waiting,
    links: Object.freeze([Object.freeze({ to: bare(VALUE.session), relation: RELATION.about })]),
    createdAt: SEED_AT,
    updatedAt: SEED_AT,
    waitingOn: bare(VALUE.session),
  }),
  /** A second bare value, never stored. */
  otherBare: bare(VALUE.otherSession),
  /** A valid new value. */
  qualified: qualified(VALUE.remote, VALUE.session),
  file: Object.freeze(['fishball-board', 'board.json']),
  version: 1,
})

/** The board_write parameter descriptions that must name the new form (REFS-0 point 5). */
export const DESCRIPTION = Object.freeze({ form: 'ses:<targetId>:<sessionId>', fields: Object.freeze(['waitingOn', 'links']) })

export const TITLE = Object.freeze({ subject: 'fbtest refs subject', companion: 'fbtest refs companion' })
