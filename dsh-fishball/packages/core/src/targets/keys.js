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

/**
 * `(targetId, other) => boolean`: whether what is known under the target `other` is about the DSH `targetId` names now. A DSH
 * removed from the list and added again is another target, though its sessions are the same ones: only a target that is
 * gone, while the asking one is listed, can have become it (the board's `lastWork` has the same rule). It serves to tell whose
 * a session is, never to let anyone control it. `listed()`: the target ids in the list now.
 */
export const sameDshIn = (listed) => (targetId, other) => {
  if (targetId === other) return true
  const ids = listed()
  return ids.includes(targetId) && !ids.includes(other)
}
