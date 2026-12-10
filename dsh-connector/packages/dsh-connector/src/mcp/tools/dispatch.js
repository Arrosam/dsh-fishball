/**
 * `tools/list` and `tools/call` on one caller's McpServer (task C-TOOLS; design §3.2, §13.5;
 * R-CON-02, R-WATCH-03, R-EXT-12, R-OA-04).
 *
 * **Why this module answers both methods itself** rather than through `McpServer.registerTool`:
 * the high-level SDK turns a failed input check into a prose-only `isError` result, and
 * it stamps `type: "object"` beside the root `oneOf` of every advertised output schema. The first
 * breaks R-CON-02 ("never just prose": an undeclared argument must be `invalid-arguments` in
 * `structuredContent`); the second changes K1's frozen output schemas into one DSH's subset
 * refuses ("cannot declare both type and oneOf"). So `tools/list` returns K1's TOOLS as frozen,
 * and `tools/call` runs the steps below. The SDK still validates the request and result wire
 * shapes around both handlers. The SDK's `projectCallToolResult` is not called: under C-HTTP's
 * `legacy: 'reject'` (2026-07-28 only) it is the identity for an object `structuredContent`, which
 * every K1 envelope is. A legacy-era mode would have to call it again.
 *
 * `tools/list`: K1's core tools in TOOLS order, then the contributed tools (`contributions.list()`,
 * C-EXT; core tools first, R-EXT-12). A pair-only caller gets `pair` only (PAIR_ONLY, R-OA-04).
 * A core tool a plugin shadows (docs/design/override-name-shadowing) is listed as the exposed
 * shadow's entry, in the core tool's slot, so the order does not change.
 *
 * `tools/call`, one refusal at the first failing step, each a K1 envelope:
 * 1. a name the caller's list does not hold (a removed watch tool, a quarantined contributed
 *    tool, any tool but `pair` for a pair-only caller) → JSON-RPC -32602, a protocol fault;
 * 2. a contributed name, or a full-power caller's core name with an exposed shadow → C-EXT's own
 *    pipeline (`contributions.call`, `contributions.shadows.call` with the core tool's argument
 *    options), and steps 3–6 do not run; a throw from it (C-EXT is built never to) is
 *    `operation-failed`, so no thrown message reaches the client. Routing is by name at call
 *    time: a client holding an old list reaches whatever is exposed now;
 * 3. the arguments against K1's closed `inputSchema` → `invalid-arguments` (an undeclared
 *    `notifyWhenFinished` included, R-WATCH-03), its `message` naming every missing or invalid
 *    field and what it expects (schema-value/refusal.js, the user's 2026-11-30 request);
 * 4. the payload rules (payload-rules.js: contract 1.2 §8's lengths, counts, bytes and required
 *    reasons) → their K1 code, an `invalid-arguments` one naming its field the same way;
 *    session_start's missing or empty `folder` adds the folder advice to either;
 * 5. the tool's body (handlers.js). A `{ok: false, code}` is that refusal; a code outside K1's
 *    REFUSAL is a wiring fault, logged by that code and answered `operation-failed`. A throw is a
 *    refusal only for a domain `RefusalError` whose code is in K1's REFUSAL (an `ArgumentRefusal`,
 *    session_start's preset, keeps its words naming the field); anything else
 *    (`PairStore.pair`'s `TypeError` for an invalid id, W3 brief F6, included) is
 *    `operation-failed`, logged by its error code or class only, never its message, so no id,
 *    argument or token reaches the client or the log;
 * 6. the envelope's `structuredContent` (success or refusal with its extras) is checked against
 *    the tool's `outputSchema`; a mismatch is `operation-failed`, so an answer that breaks K1 never
 *    reaches a client.
 * Nothing here starts a timer (R-CON-05).
 */
import { ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server'
import { PAIR_ONLY, REFUSAL, SCOPE, TOOL, TOOLS, okResult, refusalResult } from '../../../mcp-schema/index.js'
import { FolderRefusal, RefusalError, diagnosticOf, refusalDetail } from '../../errors.js'
import { validateValue } from '../../schema-value/index.js'
import { argumentsRefusal } from '../../schema-value/refusal.js'
import { exceedsToolInputLimit } from '../../schema-value/tool-input.js'
import { EMPTY_ARRAYS, ENVELOPE_KEYS, FOLDER_ADVICE, LOG, TOOLS_METHOD, UNKNOWN_TOOL } from './constants.js'
import { payloadRefusal } from './payload-rules.js'

/** The codes a refusal may carry: K1's vocabulary only (R-CON-02). */
const REFUSAL_CODES = new Set(Object.values(REFUSAL))

/**
 * The refusal branch of a K1 output schema: the one that admits K1's own refusal envelope
 * (`refusalResult`), whatever its position in the `oneOf`.
 */
const REFUSAL_PROBE = refusalResult(REFUSAL.operationFailed).structuredContent
const refusalBranch = (definition) => definition.outputSchema.oneOf.find((branch) => validateValue(branch, REFUSAL_PROBE).ok)

/** A refusal's extra fields its tool declares (K1: `pair`'s `bound` and `advice`); every other key is dropped. */
const declaredExtras = (definition) => Object.keys(refusalBranch(definition).properties).filter((key) => !ENVELOPE_KEYS.includes(key))

const CORE = new Map(TOOLS.map((definition) => [definition.name, Object.freeze({ definition, extras: declaredExtras(definition) })]))
const PAIR_ONLY_TOOLS = TOOLS.filter((definition) => PAIR_ONLY.tools.includes(definition.name))

const fullPower = (caller) => caller.scope === SCOPE.full

/** session_start's folder advice for arguments whose `folder` is missing, not a string, or empty. */
const folderAdvice = (name) => (name !== TOOL.sessionStart ? undefined
  : (args) => (typeof args?.folder !== 'string' || args.folder.length === 0 ? FOLDER_ADVICE : undefined))
const unknownTool = () => new ProtocolError(ProtocolErrorCode.InvalidParams, UNKNOWN_TOOL)

/** A domain refusal's code, when it is K1 vocabulary. */
const refusalCode = (error) => (error instanceof RefusalError && REFUSAL_CODES.has(error.code) ? error.code : undefined)

/**
 * @param {object} deps
 * @param {Readonly<Record<string, Function>>} deps.handlers handlers.js
 * @param {{list(): readonly object[], call(name: string, args: unknown, context: object): Promise<object | undefined>,
 *   shadows: {exposed(name: string): object | undefined, call(name: string, args: unknown, context: object, options: object): Promise<object | undefined>}}} [deps.contributions] C-EXT
 * @param {Pick<import('../../../mcp-schema/index.js').PairStore, 'byPrincipal'>} deps.pairs
 * @param {() => number} deps.now
 * @param {{warn(...args: unknown[]): void}} deps.logger
 */
export function createDispatch({ handlers, contributions, pairs, now, logger }) {
  const failed = (line, diagnostic) => {
    logger.warn(LOG.format, line, diagnostic)
    return refusalResult(REFUSAL.operationFailed)
  }

  /**
   * The caller as a plugin sees it (R-EXT-10), for contributed tools and shadows alike. A getter:
   * C-EXT reads it only once a name resolved, so a core call with no shadow never looks it up.
   */
  const contextOf = (caller, signal) => ({ signal, get principal() { return { key: caller.principalKey, name: pairs.byPrincipal(caller.principalKey)?.name ?? null } } })

  /** Step 5's refusal and step 6's check of a body's `{ok, …}` answer: its K1 envelope, or `operation-failed`. */
  function envelope(core, answer) {
    let result
    if (answer?.ok === true) result = okResult(answer)
    else if (!REFUSAL_CODES.has(answer?.code)) return failed(LOG.unknownCode, String(answer?.code))
    else result = refusalResult(answer.code, Object.fromEntries(core.extras.filter((key) => answer[key] !== undefined).map((key) => [key, answer[key]])))
    const checked = validateValue(core.definition.outputSchema, result.structuredContent)
    return checked.ok ? result : failed(LOG.outputInvalid, checked.path)
  }

  /** A body's throw: a K1 refusal for a domain RefusalError, else `operation-failed` (logged). */
  function thrown(error) {
    const code = refusalCode(error)
    if (code === undefined) return failed(LOG.toolFailed, diagnosticOf(error))
    return refusalResult(code, {}, error instanceof FolderRefusal ? FOLDER_ADVICE : refusalDetail(error))
  }

  /** Steps 3–4: the refusal of arguments K1's input schema or the payload rules refuse, or undefined. */
  function argumentRefusal(core, args) {
    const { name, inputSchema } = core.definition
    if (exceedsToolInputLimit(args)) return refusalResult(REFUSAL.limitExceeded)
    const refused = argumentsRefusal(inputSchema, args, { rule: (checked) => payloadRefusal(name, checked, now()), invalidCode: REFUSAL.invalidArguments, advice: folderAdvice(name), emptyArrays: EMPTY_ARRAYS })
    return refused === undefined ? undefined : refusalResult(refused.code, {}, refused.message)
  }

  /** Steps 3–6 for one core tool's built-in body. Never rejects. */
  async function callCore(core, args, caller) {
    try {
      const refused = argumentRefusal(core, args)
      if (refused !== undefined) return refused
      return envelope(core, await handlers[core.definition.name](args, { caller }))
    } catch (error) {
      return thrown(error)
    }
  }

  /** Step 2: one C-EXT pipeline call; undefined = nothing there (unknown, or no exposed shadow). */
  async function throughContributions(run) {
    if (contributions === undefined) return undefined
    try {
      return await run(contributions)
    } catch (error) {
      return failed(LOG.contributedFailed, diagnosticOf(error))
    }
  }
  const callContributed = (name, args, caller, signal) => throughContributions((c) => c.call(name, args, contextOf(caller, signal)))
  /** A shadow refuses bad arguments with the built-in's argument options (folder advice, `[]` hint). */
  const callShadow = (name, args, caller, signal) => throughContributions((c) => c.shadows.call(name, args, contextOf(caller, signal), { advice: folderAdvice(name), emptyArrays: EMPTY_ARRAYS }))

  /** Registers both handlers on `server` (an McpServer) for `caller`. */
  return function populate(server, caller) {
    server.server.setRequestHandler(TOOLS_METHOD.list, () => ({
      tools: fullPower(caller)
        ? [...TOOLS.map((tool) => contributions?.shadows.exposed(tool.name) ?? tool), ...(contributions?.list() ?? [])]
        : PAIR_ONLY_TOOLS,
    }))
    server.server.setRequestHandler(TOOLS_METHOD.call, async (request, ctx) => {
      const { name, arguments: args = {} } = request.params
      const core = CORE.get(name)
      const signal = ctx?.mcpReq?.signal
      // A pair-only caller reaches `pair` alone, which no plugin can shadow (SHADOW.names).
      if (core !== undefined && fullPower(caller)) return (await callShadow(name, args, caller, signal)) ?? callCore(core, args, caller)
      if (core !== undefined && PAIR_ONLY.tools.includes(name)) return callCore(core, args, caller)
      if (core === undefined && fullPower(caller)) {
        const result = await callContributed(name, args, caller, signal)
        if (result !== undefined) return result
      }
      throw unknownTool()
    })
  }
}
