/**
 * The one tuple encoding of every local key derived from a remote id (MULTI-0 `TARGETS.key`;
 * PLAN-MULTI §5). A key is `JSON.stringify([kind, targetId, endpointEpoch, remoteId])`: a JSON
 * array, so no delimiter inside a remote id can make two tuples meet. A handle (a manager message
 * id's tail) must be a plain token, so it is that JSON's UTF-8 in base64url.
 * Only the locally generated `targetId` / `endpointEpoch` route anything; server names never
 * enter a key. Pure.
 */
import { TARGETS } from '../../contracts/constants.js'

/** The key of `remoteId` of `kind` on one target epoch. */
export const keyOf = (kind, targetId, endpointEpoch, remoteId) => JSON.stringify([kind, targetId, endpointEpoch, remoteId])

/** The plain-token handle of a key. */
export const handleOf = (key) => Buffer.from(key, 'utf8').toString(TARGETS.key.encoding)
