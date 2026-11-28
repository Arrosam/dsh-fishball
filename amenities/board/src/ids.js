import { REFUSAL } from './constants.js'

const ID = Object.freeze({
  prefix: 'bd_',
  separator: '_',
  radix: 36,
  timestampWidth: 9,
  padding: '0',
  minimumTime: 0,
  suffix: /^[0-9a-f]{6}$/,
  board: /^bd_([0-9a-z]{9})_([0-9a-f]{6})$/,
  sessionPrefix: 'ses:',
  // 'ses:<targetId>:<sessionId>' (the user's decision 2026-11-28: one Fishball manages several DSH
  // targets since MULTI-0, so a bare session id no longer says which DSH it is on). <targetId> is
  // fishball-core's local target id, restated from its contract (contracts/targets.d.ts TargetId,
  // constants.js TARGETS.id: 'parent', or 't-' and 16 letters of its base32 alphabet), not imported:
  // this package loads without core (R-FB-06). It has no ':', so the first ':' after it ends it and
  // the opaque session id may contain more. The 's' flag lets that id hold any character, as before.
  session: /^ses:(parent|t-[a-z2-7]{16}):(.+)$/s,
  eventPrefix: 'ev:',
  eventSequence: /^(0|[1-9][0-9]*)$/,
  kind: Object.freeze({ board: 'board', session: 'session', event: 'event' }),
})

const matchesExactly = (pattern, value) => pattern.exec(value)?.[0] === value

/**
 * Format a board id from explicit epoch milliseconds and six lowercase hex digits.
 * Throws invalid-input for unrepresentable inputs. No clock, randomness, collision
 * retry or monotonicity policy lives here; those belong to the calling boundary.
 */
export function newId(epochMs, hexSuffix) {
  if (!Number.isSafeInteger(epochMs) || epochMs < ID.minimumTime ||
      epochMs >= ID.radix ** ID.timestampWidth ||
      typeof hexSuffix !== 'string' || !matchesExactly(ID.suffix, hexSuffix)) {
    throw Object.assign(new Error(REFUSAL.invalidInput), { code: REFUSAL.invalidInput })
  }
  return `${ID.prefix}${epochMs.toString(ID.radix).padStart(ID.timestampWidth, ID.padding)}${ID.separator}${hexSuffix}`
}

/**
 * Return {kind, id} (a session ref also has `targetId`), or null for an invalid reference.
 * Board ids remain complete; session/event ids omit their prefix (and a session id its target).
 * Parsing never resolves a target, session or event. Session ids are opaque nonempty strings;
 * event ids are canonical nonnegative safe-integer decimal strings (user clarification). No
 * trimming or case folding. References are identifiers, never filesystem paths.
 * A bare legacy 'ses:<sessionId>' is invalid here; a card that already stores one keeps it
 * (transitions.js), it is only never accepted as a new value.
 */
export function parseRef(value) {
  if (typeof value !== 'string') return null
  if (matchesExactly(ID.board, value)) return { kind: ID.kind.board, id: value }
  if (value.startsWith(ID.sessionPrefix)) {
    const [, targetId, id] = ID.session.exec(value) ?? []
    return id ? { kind: ID.kind.session, targetId, id } : null
  }
  if (value.startsWith(ID.eventPrefix)) {
    const id = value.slice(ID.eventPrefix.length)
    if (matchesExactly(ID.eventSequence, id) && Number.isSafeInteger(Number(id))) {
      return { kind: ID.kind.event, id }
    }
  }
  return null
}
