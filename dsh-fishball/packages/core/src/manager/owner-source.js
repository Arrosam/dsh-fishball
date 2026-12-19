/**
 * The one reading of "this message came from the profile's owner", shared by direct-reply's transcript
 * selection and owner-input so they cannot drift apart.
 *
 * DSH rc.3 stamps a prompt's source in `dsh-api-session-controller` `prompt()`: `{ kind, rpcId,
 * clientTimeZone?, ...principal }`, where `principal` comes from `dsh-typert-protocol` `principalOf`,
 * which returns `undefined` for the owner and the caller's principal otherwise. So an owner message
 * carries NO `principal`, and any present `principal` (whatever its `kind`) is a non-owner caller.
 * Fishball's own question-card answers (asks `replySource` `{kind: 'user'}`) are sent from the owner's
 * page and count as the owner's too.
 */
import { HOST } from '../events/constants.js'
import { PROJECT_MESSAGE } from '../../contracts/constants.js'

/** `kind` is `HOST.userSource` for a typed message; direct-reply also asks for DSH's `retry` source. */
export const isOwnerSource = (message, kind = HOST.userSource) => message?.source?.kind === kind
  && message.source.principal === undefined

/**
 * Main's coordinator message to a Project session (PS1): its own exact source kind, never
 * DSH's owner `user` source, so it is excluded from owner words and direct-reply reportability.
 */
export const isProjectMessageSource = (message) => message?.source?.kind === PROJECT_MESSAGE.sourceKind
