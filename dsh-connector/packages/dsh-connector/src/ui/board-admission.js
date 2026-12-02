/** Process-local, owner-issued Board capabilities. No records leave this registry except a
 * ticket to the owner UI and a grant ID to the verified paired runtime. */
import { ENTRY_STATUS, REFUSAL, SCOPE, oauthUrls } from '../../mcp-schema/index.js'
import { digestOf, newOpaqueValue } from '../mcp/oauth/digest.js'

const BOARD = Object.freeze({
  offerId: /^[A-Za-z0-9_-]{22}$/u,
  secret: /^[A-Za-z0-9_-]{43}$/u,
  nonce: /^[A-Za-z0-9_-]{16,64}$/u,
  ticketSeparator: '.',
  baseLength: 2048,
  keyLength: 128,
  absolute: /^https?:\/\/[^/]+(\/.*)?$/u,
  unsafeUrl: /[\s\p{Cc}\\?#]/u,
  segment: /^[\p{L}\p{M}\p{N}._~-]+$/u,
  dotSegments: Object.freeze(['.', '..']),
  protocols: Object.freeze(['http:', 'https:']),
  loopback: Object.freeze(['localhost', '127.0.0.1', '[::1]']),
  http: 'http:',
  root: '/',
  pagePath: 'api/fishball-board-embed/page',
  parentQuery: 'parent',
  nonceQuery: 'nonce',
  offerLimit: 128,
  ticketsPerOffer: 32,
  grantsPerOffer: 32,
  ticketTtlMs: 60_000,
  grantTtlMs: 900_000,
  offerArgs: Object.freeze(['base', 'parentOrigin', 'offerId']),
  admitArgs: Object.freeze(['key', 'parentOrigin', 'nonce']),
  redeemArgs: Object.freeze(['ticket', 'nonce', 'parentOrigin', 'base', 'offerId']),
  validArgs: Object.freeze(['grantId', 'offerId']),
})

const fail = (code, reason) => Object.freeze({ ok: false, code, reason })
const INVALID = fail(REFUSAL.invalidArguments, 'Invalid board admission arguments.')
export const BOARD_UNAVAILABLE = fail('board-unavailable', 'Board admission is unavailable.')
const LIMITED = fail(REFUSAL.limitExceeded, 'Board admission capacity reached.')
const OK = Object.freeze({ ok: true })

const matches = (value, pattern) => typeof value === 'string' && pattern.test(value)
const bounded = (value, length) => typeof value === 'string' && value.length > 0 && value.length <= length
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
const ticketPrefix = (offerId) => offerId + BOARD.ticketSeparator

function browserOrigin(value) {
  if (!bounded(value, BOARD.baseLength)) return undefined
  const url = URL.parse(value)
  return url?.origin === value && BOARD.protocols.includes(url.protocol) ? value : undefined
}

/** Build a fixed route relative to a safe prefix. Never follow a URL or allow parser rewrites
 * of the authority or dot segments: the trusted address is the one actually advertised. */
function boardPage(base, parentOrigin) {
  if (!bounded(base, BOARD.baseLength) || BOARD.unsafeUrl.test(base)) return undefined
  const parts = BOARD.absolute.exec(base)
  if (!parts) return undefined
  const url = URL.parse(base)
  const path = parts[1] ?? ''
  if (!url || url.origin === parentOrigin || base !== url.origin + path) return undefined
  if (url.protocol === BOARD.http && !BOARD.loopback.includes(url.hostname)) return undefined
  const segments = path.split(BOARD.root).slice(1)
  if (segments.at(-1) === '') segments.pop()
  if (!segments.every((raw) => {
    try {
      const decoded = decodeURIComponent(raw)
      return BOARD.segment.test(decoded) && !BOARD.dotSegments.includes(decoded)
    } catch { return false }
  })) return undefined
  if (!url.pathname.endsWith(BOARD.root)) url.pathname += BOARD.root
  return new URL(BOARD.pagePath, url)
}

function sweepExpired(records, at) {
  for (const [key, record] of records) if (record.expiresAt <= at) records.delete(key)
}

/** One offer per live pairing. Owner admission, redeem and valid are synchronous so no
 * concurrent request can race a spend or cross a revoke within one registry operation. */
export function createBoardAdmission({ pairs, tokens, presence, now = Date.now, changed = () => {} }) {
  const offers = new Map()
  let closed = false
  let revision = 0

  function live(key) {
    if (closed || !presence.isConnected(key)) return undefined
    const pair = pairs.byPrincipal(key)
    if (!pair || pair.principalKey !== key) return undefined
    const entry = tokens.get(pair.entryKey)
    return entry?.enabled && entry.status === ENTRY_STATUS.ok
      ? { entryKey: pair.entryKey, clientId: pair.id, generation: entry.generation }
      : undefined
  }

  const samePair = (a, b) => a !== undefined && b !== undefined
    && a.entryKey === b.entryKey && a.clientId === b.clientId && a.generation === b.generation

  function current(key, pair = live(key)) {
    const offer = offers.get(key)
    return samePair(offer, pair) ? offer : undefined
  }

  function authenticated(caller, parentOrigin) {
    return caller?.scope === SCOPE.full && bounded(caller.principalKey, BOARD.keyLength)
      && parentOrigin !== undefined && caller.audience === oauthUrls(parentOrigin).resource
      ? live(caller.principalKey)
      : undefined
  }

  function removeWhere(predicate) {
    let removed = false
    for (const [key, offer] of offers) if (predicate(key, offer)) removed = offers.delete(key) || removed
    if (removed) changed()
  }

  const unfollow = [
    presence.onChange((key, connected) => { if (!connected && offers.delete(key)) changed() }),
    tokens.onRevoked((entryKey) => removeWhere((_, offer) => offer.entryKey === entryKey)),
    pairs.onChange(() => removeWhere((key, offer) => !samePair(offer, live(key)))),
  ]

  return Object.freeze({
    offer(args, caller) {
      if (!exact(args, BOARD.offerArgs) || !matches(args.offerId, BOARD.offerId)) return INVALID
      const parentOrigin = browserOrigin(args.parentOrigin)
      const pair = authenticated(caller, parentOrigin)
      if (!samePair(pair, caller)) return BOARD_UNAVAILABLE
      const key = caller.principalKey
      const existing = current(key, pair)
      if (args.base === null) {
        // Delayed withdrawal of a superseded offer cannot touch its replacement.
        if (existing?.offerId === args.offerId && existing.parentOrigin === parentOrigin && offers.delete(key)) changed()
        return OK
      }
      const page = boardPage(args.base, parentOrigin)
      if (!page) return INVALID
      if (existing?.offerId === args.offerId) {
        // An exact retry preserves issued tickets, but a changed audience/base needs a new ID.
        return existing.base === args.base && existing.parentOrigin === parentOrigin ? OK : INVALID
      }
      if ([...offers.values()].some((offer) => offer.offerId === args.offerId)) return BOARD_UNAVAILABLE
      if (!offers.has(key) && offers.size >= BOARD.offerLimit) return LIMITED
      offers.set(key, { ...pair, base: args.base, page, parentOrigin, offerId: args.offerId, revision: ++revision, tickets: new Map(), grants: new Map() })
      changed()
      return OK
    },
    has(key) { return current(key) !== undefined },
    // Publish a non-secret change marker, never the offer ID or any credential.
    revision(key) { return current(key)?.revision },
    admit(args) {
      if (!exact(args, BOARD.admitArgs) || !bounded(args.key, BOARD.keyLength) || !matches(args.nonce, BOARD.nonce)) return INVALID
      const offer = current(args.key)
      if (!offer || offer.parentOrigin !== args.parentOrigin) return BOARD_UNAVAILABLE
      const at = now()
      sweepExpired(offer.tickets, at)
      if (offer.tickets.size >= BOARD.ticketsPerOffer) return LIMITED
      const ticket = ticketPrefix(offer.offerId) + newOpaqueValue()
      offer.tickets.set(digestOf(ticket), { nonce: args.nonce, expiresAt: at + BOARD.ticketTtlMs })
      const url = new URL(offer.page)
      url.searchParams.set(BOARD.parentQuery, offer.parentOrigin)
      url.searchParams.set(BOARD.nonceQuery, args.nonce)
      return { ok: true, url: url.href, origin: url.origin, ticket }
    },
    redeem(args, caller) {
      if (!exact(args, BOARD.redeemArgs) || !matches(args.offerId, BOARD.offerId) || !matches(args.nonce, BOARD.nonce)
        || !bounded(args.base, BOARD.baseLength) || typeof args.ticket !== 'string') return INVALID
      const prefix = ticketPrefix(args.offerId)
      if (!args.ticket.startsWith(prefix) || !matches(args.ticket.slice(prefix.length), BOARD.secret)) return INVALID
      const pair = authenticated(caller, browserOrigin(args.parentOrigin))
      if (!samePair(pair, caller)) return BOARD_UNAVAILABLE
      const offer = current(caller.principalKey, pair)
      if (offer?.offerId !== args.offerId || offer.parentOrigin !== args.parentOrigin || offer.base !== args.base) return BOARD_UNAVAILABLE
      const at = now()
      sweepExpired(offer.tickets, at)
      const digest = digestOf(args.ticket)
      if (offer.tickets.get(digest)?.nonce !== args.nonce) return BOARD_UNAVAILABLE
      sweepExpired(offer.grants, at)
      if (offer.grants.size >= BOARD.grantsPerOffer) return LIMITED
      offer.tickets.delete(digest)
      const grantId = newOpaqueValue()
      offer.grants.set(digestOf(grantId), { expiresAt: at + BOARD.grantTtlMs })
      return { ok: true, grantId }
    },
    valid(args, caller) {
      if (!exact(args, BOARD.validArgs) || !matches(args.offerId, BOARD.offerId) || !matches(args.grantId, BOARD.secret)) return INVALID
      if (caller?.scope !== SCOPE.full || !bounded(caller.principalKey, BOARD.keyLength)) return BOARD_UNAVAILABLE
      const offer = current(caller.principalKey)
      if (offer?.offerId !== args.offerId || !samePair(offer, caller) || caller.audience !== oauthUrls(offer.parentOrigin).resource) return BOARD_UNAVAILABLE
      sweepExpired(offer.grants, now())
      return offer.grants.has(digestOf(args.grantId)) ? OK : BOARD_UNAVAILABLE
    },
    close() {
      if (closed) return
      closed = true
      offers.clear()
      for (const dispose of unfollow) dispose()
    },
  })
}
