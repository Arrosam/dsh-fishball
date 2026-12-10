/**
 * A contributed `tools/call` (design §13.5; R-EXT-06…10; spike V3-S5 C1/C2, L3).
 *
 * Before `execute` (each refusal is the connector's code, and the contributor's code never runs):
 * 1. the name resolves to a visible registration, else `undefined` (the MCP layer answers
 *    JSON-RPC -32602 "unknown tool"; a quarantined tool is unknown too);
 * 2. the argument JSON fits the endpoint element limit and min(declared, ceiling) bytes, else `limit-exceeded`;
 * 3. the arguments are valid against `inputSchema`, else `invalid-arguments`, its `message` naming
 *    every missing or invalid field (schema-value/refusal.js, as for core tools);
 * 4. fewer than TOOL_LIMITS.contributorInFlightCalls calls of the contributor are running, else
 *    `queue-full`. There is no per-contributor call rate (K2).
 * Authentication, pair-only filtering and the per-principal limits are the MCP layer's (C-HTTP,
 * C-TOOLS; Fishball 2026-11-14, F).
 *
 * After `execute`, every failure is exactly `{ok: false, code: 'contributor-failed'}` and counts
 * toward the quarantine (Fishball 2026-11-14, #2). The failures are a throw or rejection, a
 * timeout (the signal's reason is `timeout`), a result that is not the ContributedResult shape,
 * data over min(declared, ceiling) bytes, and data failing `outputSchema`.
 * Uncounted endings: the tool's withdrawal (`tool-withdrawn`), and the client's cancel, disconnect
 * or revocation (`operation-failed`, which the client no longer waits for; Fishball 2026-11-14).
 *
 * A shadow (registry.js; docs/design/override-name-shadowing ARCH §3.3) runs the same pipeline
 * through `callShadow`, standing in for a built-in tool, so it must not refuse what the built-in
 * accepts nor hide the built-in's answers:
 * - its argument bytes are not capped (a declared `limits.argumentBytes` is ignored; the endpoint
 *   and element limits still apply). The built-in's payload rules are not applied here: a stand-in
 *   that starts through `dshConnectorSessions.start` gets them there. Its input refusal takes the
 *   built-in's `advice` / `emptyArrays`;
 * - it may answer K1's refusal codes as they are, besides its own and K2's shared ones;
 * - a withdrawal drains its running calls (registry.js) instead of aborting them;
 * - a call keeps its in-flight slot until `execute` settles. Its timeout still answers
 *   `contributor-failed` and counts as a failure at once, like a K2 tool's; the late outcome is
 *   only logged, never counted (owner ruling on audit M1: a hung or always-late stand-in must still
 *   reach the quarantine that brings the built-in back, ARCH §3.3). It does not fall back to the
 *   built-in either: its `execute` may still be running, and a second start could duplicate it;
 * - when every slot of its package is held by such overdue calls, the `queue-full` refusal counts
 *   as a failure too (FAILURE_KIND.stalled), so calls that never settle still reach the quarantine.
 * These differences are the registration's CALL_POLICY (constants.js).
 */
import { REFUSAL, okResult, refusalResult } from '../../mcp-schema/index.js'
import { ABORT_REASON, CALL_CODE, SCHEMA_SUBSET, SHARED_CODES, TOOL_LIMITS, TOOLS_API } from '../../tools/index.js'
import { redact } from 'dsh-connector-shared/redact'
import { FAILURE_KIND, LOG, RESULT_FIELD, RESULT_KEYS, SHADOW } from './constants.js'
import { byteLength, snapshotJson } from './json.js'
import { validateValue } from '../schema-value/index.js'
import { argumentsRefusal } from '../schema-value/refusal.js'
import { exceedsToolInputLimit } from '../schema-value/tool-input.js'

/** Any lossless JSON object: what `data` must be before its own schema is checked (Fishball A). */
const ANY_OBJECT = Object.freeze({ type: SCHEMA_SUBSET.root })
/** The client-side abort reasons the MCP layer may give its signal; any other reason is `cancelled`. */
const CLIENT_REASONS = Object.freeze([ABORT_REASON.cancelled, ABORT_REASON.disconnected, ABORT_REASON.revoked])
const SETTLED = Object.freeze({ value: 'value', error: 'error', aborted: 'aborted' })
/** K1's refusal codes: a shadow answers them as the built-in it stands in for does. */
const K1_CODES = Object.freeze(Object.values(REFUSAL))

/** Whether `reg` may answer refusal `code` as it is (else it becomes `operation-failed`). */
const answers = (reg, code) => (reg.def.codes ?? []).includes(code) || SHARED_CODES.includes(code) || (reg.policy.k1Codes && K1_CODES.includes(code))

/** The secret-shape scrub first, then the cut to TOOL_LIMITS.messageChars code points (design §13.5). */
const safeMessage = (message) => [...redact(message)].slice(0, TOOL_LIMITS.messageChars).join('')

const hasOnly = (value, keys) => Object.keys(value).every((key) => keys.includes(key))
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The client envelope of a returned value, or a FAILURE_KIND. The value may be hostile (a getter
 * or a proxy): each top-level field is read once, and `data` is one snapshot (json.js) that is
 * then measured, checked and sent. Any throw is a bad shape.
 * @returns {{result: object} | {failure: string}}
 */
function shape(reg, value) {
  try {
    if (!isRecord(value)) return { failure: FAILURE_KIND.shape }
    const ok = value[RESULT_FIELD.ok]
    if (ok === true) {
      if (!hasOnly(value, RESULT_KEYS.success)) return { failure: FAILURE_KIND.shape }
      const text = value[RESULT_FIELD.text]
      const data = snapshotJson(value[RESULT_FIELD.data], ANY_OBJECT)
      // `text` is accepted and dropped: the text block is always the same JSON (Fishball B).
      // A `data` with its own `ok` would be overwritten by the envelope's (Fishball G).
      if ((text !== undefined && typeof text !== 'string') || data === undefined || Object.hasOwn(data.value, RESULT_FIELD.ok)) {
        return { failure: FAILURE_KIND.shape }
      }
      if (byteLength(data.text) > reg.limits.resultBytes) return { failure: FAILURE_KIND.oversize }
      if (reg.def.outputSchema !== undefined && !validateValue(reg.def.outputSchema, data.value).ok) return { failure: FAILURE_KIND.outputSchema }
      return { result: okResult(data.value) }
    }
    if (ok !== false || !hasOnly(value, RESULT_KEYS.refusal)) return { failure: FAILURE_KIND.shape }
    const code = value[RESULT_FIELD.code]
    const message = value[RESULT_FIELD.message]
    if (typeof code !== 'string' || (message !== undefined && typeof message !== 'string')) return { failure: FAILURE_KIND.shape }
    return { result: refusalResult(answers(reg, code) ? code : CALL_CODE.operationFailed, {}, message === undefined ? undefined : safeMessage(message)) }
  } catch {
    return { failure: FAILURE_KIND.shape }
  }
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./registry.js').createRegistry>} deps.registry
 * @param {{warn: Function}} deps.logger
 */
export function createCalls({ registry, logger }) {
  /** Log `line` (namespace, tool name, `detail`) once per activation and `key` (R-EXT-08). */
  function logOnce(reg, key, line, detail) {
    const { act } = reg
    if (act.loggedFailures.has(key)) return
    act.loggedFailures.add(key)
    logger.warn(line, act.namespace, reg.def.name, detail)
  }

  /** Count one failure of `kind` toward the quarantine, logged once per (activation, kind) (R-EXT-08, R-EXT-09). */
  function countFailure(reg, kind) {
    logOnce(reg, kind, LOG.failed, kind)
    registry.count(reg.act, true)
  }

  /** `contributor-failed`, counted (see `countFailure`). */
  function failed(reg, kind) {
    countFailure(reg, kind)
    return refusalResult(CALL_CODE.contributorFailed)
  }

  /**
   * `queue-full` when the activation's in-flight slots are taken. When every one is held by a call
   * past its timeout (only a draining registration's can be: CALL_POLICY), the refusal counts as a
   * failure (FAILURE_KIND.stalled; module comment).
   */
  function queueRefusal(reg) {
    const running = registry.callsOf(reg.act)
    if (running.length < TOOL_LIMITS.contributorInFlightCalls) return undefined
    if (running.every((record) => record.overdue)) countFailure(reg, FAILURE_KIND.stalled)
    return refusalResult(CALL_CODE.queueFull)
  }

  /**
   * The checks before `execute` (steps 2–4 above): a refusal result, or undefined to run. The
   * arguments come from the MCP layer as parsed JSON, so they are measured as given; the schema
   * check needs no snapshot. `options` are a shadow's built-in argument options (`advice`,
   * `emptyArrays`; schema-value/refusal.js); a shadow's bytes are not capped (module comment).
   * A stalled `queue-full` is counted (`queueRefusal`).
   */
  function precheck(reg, args, options) {
    if (exceedsToolInputLimit(args)) return refusalResult(CALL_CODE.limitExceeded)
    let text
    try { text = JSON.stringify(args) } catch { return refusalResult(CALL_CODE.invalidArguments) }
    if (text === undefined) return refusalResult(CALL_CODE.invalidArguments)
    if (reg.policy.capsArgumentBytes && byteLength(text) > reg.limits.argumentBytes) return refusalResult(CALL_CODE.limitExceeded)
    const refused = argumentsRefusal(reg.def.inputSchema, args, { ...options, invalidCode: CALL_CODE.invalidArguments })
    if (refused !== undefined) return refusalResult(refused.code, {}, refused.message)
    return queueRefusal(reg)
  }

  /**
   * Run `execute` under the timeout and the abort signal. Its late result after an abort is
   * dropped (design §13.4 step 2). The in-flight bound counts calls the connector still waits for:
   * a contributor that ignores its signal can keep work running after the abort, which the
   * connector cannot stop (in-process code, design §13.5 "what containment does not cover").
   * A draining registration's call (CALL_POLICY) instead keeps its slot, and its timer, until
   * `execute` settles: the timer marks it `overdue` even after a client abort, so a hung call
   * always ends up overdue (`queueRefusal`). An aborted outcome carries `late`, the still-running
   * `execute`'s own outcome promise (absent when it never started), for its late-result log.
   * @returns {Promise<{settled: string, value?: unknown, reason?: string, late?: Promise<object>}>}
   */
  async function run(reg, args, principal, clientSignal) {
    const controller = new AbortController()
    const abort = (reason) => { if (!controller.signal.aborted) controller.abort(reason) }
    const onClientAbort = () => abort(CLIENT_REASONS.includes(clientSignal.reason) ? clientSignal.reason : ABORT_REASON.cancelled)
    const record = { registration: reg, abort, overdue: false }
    const untrack = registry.track(record)
    const timer = setTimeout(() => {
      record.overdue = true
      abort(ABORT_REASON.timeout)
    }, reg.limits.timeoutMs)
    // A pending contributor call never keeps the DSH process alive on its own.
    timer.unref?.()
    const release = () => {
      clearTimeout(timer)
      untrack()
    }
    let executed
    clientSignal?.addEventListener('abort', onClientAbort, { once: true })
    if (clientSignal?.aborted) onClientAbort()
    try {
      const call = Object.freeze({
        principal: Object.freeze({ key: principal.key, name: principal.name ?? null }),
        protocolVersion: TOOLS_API.protocolVersion,
        signal: controller.signal,
      })
      // A synchronous return or throw is contained like a promise (K2 README); not started once aborted.
      executed = controller.signal.aborted ? undefined : Promise.resolve().then(() => reg.def.execute(args, call))
        .then((value) => ({ settled: SETTLED.value, value }), () => ({ settled: SETTLED.error }))
      const aborted = new Promise((resolve) => {
        if (controller.signal.aborted) resolve()
        controller.signal.addEventListener('abort', resolve, { once: true })
      }).then(() => ({ settled: SETTLED.aborted, reason: controller.signal.reason, late: executed }))
      return await (executed === undefined ? aborted : Promise.race([executed, aborted]))
    } finally {
      clientSignal?.removeEventListener('abort', onClientAbort)
      // `executed` never rejects (both outcomes are mapped above).
      if (reg.policy.drains && executed !== undefined) void executed.then(release)
      else release()
    }
  }

  /**
   * A settled `execute` outcome (not aborted): its failure kind, or undefined with its result.
   * @returns {{failure?: string, result?: object}}
   */
  const settledOutcome = (reg, outcome) => (outcome.settled === SETTLED.error ? { failure: FAILURE_KIND.threw } : shape(reg, outcome.value))

  /**
   * A draining registration's timed-out call that settles later: its outcome is logged once per
   * activation and never counted, the timeout already was (module comment). A failure of the log
   * itself must not become an unhandled rejection, which ends the process.
   */
  function logLate(reg, late) {
    late?.then((outcome) => logOnce(reg, SHADOW.lateKey, LOG.lateResult, settledOutcome(reg, outcome).failure ?? SHADOW.lateSuccess))
      .catch(() => {})
  }

  /** A timeout: `contributor-failed`, counted at once (module comment). */
  function timedOut(reg, late) {
    if (reg.policy.drains) logLate(reg, late)
    return failed(reg, FAILURE_KIND.timeout)
  }

  /** The pipeline of one resolved registration (steps 2–4, `execute`, the result's shape). */
  async function invoke(reg, args, context, options) {
    const input = args ?? {}
    const refused = precheck(reg, input, options)
    if (refused !== undefined) return refused
    const outcome = await run(reg, input, context.principal, context.signal)
    if (outcome.settled === SETTLED.aborted) {
      if (outcome.reason === ABORT_REASON.withdrawn) return refusalResult(CALL_CODE.toolWithdrawn)
      if (outcome.reason === ABORT_REASON.timeout) return timedOut(reg, outcome.late)
      return refusalResult(CALL_CODE.operationFailed)
    }
    const shaped = settledOutcome(reg, outcome)
    if (shaped.failure !== undefined) return failed(reg, shaped.failure)
    registry.count(reg.act, false)
    return shaped.result
  }

  /**
   * One contributed `tools/call`. `context.principal` is read only once the name resolved, so the
   * MCP layer may pass it as a getter.
   * @param {string} publicName
   * @param {unknown} args the request's `arguments` (an absent one is `{}`)
   * @param {{principal: {key: string, name: string | null}, signal?: AbortSignal}} context
   * @returns {Promise<object | undefined>} a CallToolResult, or undefined for an unknown tool
   */
  async function call(publicName, args, context) {
    const reg = registry.resolve(publicName)
    return reg === undefined ? undefined : invoke(reg, args, context)
  }

  /**
   * A `tools/call` of built-in name `name` through its exposed shadow (ARCH §3.2), or undefined
   * when none is exposed (the MCP layer runs the built-in). One resolution per call, so there is no
   * window between "is it shadowed" and "call it".
   * @param {object} options the built-in's argument options (`advice`, `emptyArrays`)
   */
  async function callShadow(name, args, context, options) {
    const reg = registry.resolveShadow(name)
    return reg === undefined ? undefined : invoke(reg, args, context, options)
  }

  return Object.freeze({ call, callShadow })
}
