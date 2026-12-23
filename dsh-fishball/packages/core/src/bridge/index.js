/**
 * `fishball-core`'s bridge façade (task F-FACADE; design §6.3, §6.4, §13.4, §13.6; requirements
 * R-EXT-05/13/14/20, R-FN-01, R-REM-04; extension points X8, X9 (the Fishball branch), X12, X19).
 *
 * The one path from Fishball's DSH to its target connector's tools, over core's link and only its
 * public API (`status()`, `tools()`, `onTools`, `callTool`; the link is F-PAIR's to edit in W3):
 * - `mount(tools)`: every listed tool, core and contributed, offered to the model unfiltered
 *   (R-EXT-14) except a session start (`MAIN_SCOPE`, PS1-WORKER), under a local DSH tool name, never a raw `mcp__…` one (names.js), re-offered after
 *   every `tools/list` the link makes (`list_changed`, reconnect; design §13.4);
 * - `mountWork(tools)`: a task scope's work-session tools only (W01; see below), named and re-offered alike;
 * - `mountProject(tools, projectOf)`: a Project scope's work-session tools only (`PROJECT`, `projectTask`), alike;
 * - `bridge(pluginId, operations)`: X12, a scoped client for feature plugins;
 * - `attention.signal(pluginId, {important})`: X8 over embed-UI's contributed tool (Q-14);
 * - `contributedCount()` / `onChange`: the number of contributed tools on offer, for F-STATUS;
 * - `present(event)`: the model-facing content of an event on the Fishball branch, the port
 *   F-INTERCEPT's delivery list calls (Q-11).
 *
 * Every call goes through `call()`, in this order, and nothing leaves the process on a refusal:
 * 1. the link is not connected → `disconnected` (`LINK.disconnected`; the offer waits at the
 *    connector, R-REM-04);
 * 2. the tool is not listed now → `unsupported-operation` (D3, R-FN-01);
 * 3. a manager→session send (`FACADE.sendTools`) is judged by the X19 send gate;
 * 4. for the model, a tool that brings images in is refused `images-unsupported` when Fishball's
 *    model declares no image input (the V2 Q2 rule);
 * 5. `link.callTool`.
 * Two core policies wrap some tools' calls before step 1, so a model's call and a plugin's scoped
 * client pass them alike: the high-risk `guard` (its own tools), and, outside it, the required task
 * start (`TASK.tools`, `startTask`): a start names a task (offered in those tools' schemas: `taskId` required,
 * `stepId` optional, `TASK.schema`), the task board's port checks it before the
 * start and attaches the new session after it, and a refused attach is undone (stop, then release).
 * A task scope (`mountWork`, W01) is offered only `WORK.offered`: the start with that same policy, and follow-ups on a
 * worker, each sent only after the task port's `workSession` admits the worker as the task's own on this façade's
 * target epoch (`workTask`); an answer to a worker's request is then also checked by core's `workAnswers` (W03,
 * `answerTask`). The caller's identity is not the façade's: `mountWork`'s `tools` registers through
 * core's task-tool guard (S02), which refuses any `taskId` but the calling session's own before `execute` runs.
 * A failure in steps 1–4 sent nothing (`operation-failed`, "not sent"); a failure of step 5 may
 * have reached the connector, and the model is told to check before repeating it.
 * For the model, an image tool's successful result is shown as an image (image.js, R-FIX F13): the
 * call prepares the content, and the tool's `projectContent` (DSH ToolRuntime, both SDKs) hands it
 * to the model in place of the JSON text, which never carries the image's base64.
 * Mounting, the wiring of the gate and of the model lookup are F-WIRE's (it mounts nothing here).
 *
 * MULTI-1 (PLAN-MULTI §4.3, §4.4): one façade per target epoch, over that target's link only, so a
 * call (one in flight included) can only ever reach the link it was offered for. The target's
 * collection passes `naming`:
 * - `finalName(facade, rawName)`: the target-qualified model name (`targets/names.js` `toolNameOf`);
 * - `admit(offered)`: whether the name may be registered (its binding is free or this tuple's own;
 *   a name bound, or once bound, to another tuple is refused and logged, never overwritten);
 * - `label()`: `{name, targetId}`: the target's resolved name, shown first in each description as
 *   JSON-quoted untrusted data (`TARGETS.text.toolSource`).
 * `rename()` re-derives every name after the target's name changed: the old set is withdrawn and the
 * new one registered in the same synchronous turn; if any of the new registrations fails, every one
 * of that generation is disposed again, so the target's tools are unavailable rather than half
 * renamed (other targets are untouched). `close()` (removal, URL edit) withdraws everything, and a
 * call reaching a closed façade sends nothing.
 */
import { createHmac, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { LINK, TARGETS } from '../../contracts/constants.js'
import { isEventType } from '../link/schema.js'
import { CODE, FACADE, LOG, MAIN_SCOPE, MARKER, MISUSE, PROJECT, TASK, TEXT, TOOL_OUTPUT, TOOL_TEXT, WORK } from './constants.js'
import { imageContent } from './image.js'
import { offerOf } from './names.js'
import { withProperties, withRequired, withoutProperty } from '../tool-schema.js'
import { QUESTION_CARD } from '../asks/constants.js'
import { HIGH_RISK } from '../asks/high-risk.js'

export { FACADE, MODEL_NAME, TEXT as FACADE_TEXT, TOOL_TEXT } from './constants.js'
export { modelNameOf, offerOf } from './names.js'

const ALLOW = Object.freeze({ ok: true })
const EMPTY_OFFER = Object.freeze({ offered: Object.freeze([]), refused: Object.freeze([]) })

/** X19 while no supervision feeds it: effective off, every send passes (U7, §2.5). */
const OPEN_GATE = Object.freeze({ send: () => ALLOW })

const refusal = (code, extra) => Object.freeze({ ...extra, ok: false, code })

/** A call on a façade whose epoch is retired (`close`): nothing is sent (MULTI-0 `unknown-target`). */
const RETIRED = refusal(CODE.unknownTarget)

const isPortLink = (link) => FACADE.linkMembers.every((member) => typeof link?.[member] === 'function')

const textBlock = (text) => [{ type: TOOL_OUTPUT.blockType, text }]

/** One JSON text block of a result, as session-tools.js renders its own. */
const render = (_args, value) => textBlock(JSON.stringify(value, null, TOOL_OUTPUT.jsonIndent))

/** An image tool's text rendering: its result without the image's chunks (image.js shows the image). */
const renderWithoutChunks = (args, value) => render(args, value?.ok === true ? { ...value, [FACADE.imageChunksField]: undefined } : value)

/**
 * An event as the model reads it: a permission's `assessment` without its `fields`, which are the call's `arguments` once
 * more, cut up for the owner's card.
 */
function shownEvent(event) {
  if (event?.payload?.assessment === undefined) return event
  const { fields: _shown, ...assessment } = event.payload.assessment ?? {}
  return { ...event, payload: { ...event.payload, assessment } }
}

/** What a failure contributes to the log: its code or name, never its message (R-SEC-02). */
const codeOf = (error) => String(error?.code ?? error?.name ?? typeof error)

/** A connector-supplied name as the log shows it: JSON-quoted and bounded (LOG.nameChars). */
const logName = (name) => JSON.stringify(String(name).slice(0, LOG.nameChars))

function assertPluginId(pluginId) {
  if (typeof pluginId !== 'string' || pluginId.trim() === '') throw new TypeError(MISUSE.pluginId)
}

/**
 * The X19 verdict as the façade answers it. The gate's documented refusal is `{code, reason}`
 * (instance-extension-points X19); it becomes a K1-shaped refusal, and anything that is not
 * `{ok: true}` and names no code refuses `operation-failed`, so no gate answer reaches the model raw.
 */
function gateRefusal(verdict) {
  if (verdict?.ok === true) return undefined
  const code = typeof verdict?.code === 'string' ? verdict.code : CODE.failed
  return refusal(code, typeof verdict?.reason === 'string' ? { reason: verdict.reason } : undefined)
}

/** The turn stopped waiting for a step-5 send (the send itself is not cancelled; see raced()). */
class Cancelled extends Error {}

/**
 * `promise`, or a rejection with Cancelled once `signal` aborts. Only the turn stops waiting: the
 * link's request keeps running, and the answer is the post-send one, because the request may still
 * reach the connector. The user's decision (2026-11-15): stopping Fishball's turn never cancels work
 * already sent, so the turn's signal is not passed to `link.callTool`, although F-PAIR's link
 * accepts `{signal}` (dev/v3-f-pair `a5ec0bfd`).
 */
function raced(promise, signal) {
  if (signal === undefined) return promise
  if (signal.aborted) return Promise.reject(new Cancelled())
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Cancelled())
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/** `schema` with a guard's own optional argument added (the connector never sees it: the guard strips it), and without the one only it fills in. */
const withArgument = (schema, guard) => withProperties(withoutProperty(schema, guard.omit), { [guard.argument]: guard.schema })

/**
 * `schema` with the task start's own arguments added (`TASK.schema`): `taskId` joins the listed `required` names,
 * `stepId` stays optional. The connector never sees them: `withoutTaskArguments` strips both before the call.
 */
const withTaskArguments = (schema) => withRequired(schema, TASK.schema.properties, TASK.schema.required)

/** `args` without the task start's own arguments: the connector never sees them. */
const withoutTaskArguments = ({ [TASK.args.taskId]: _taskId, [TASK.args.stepId]: _stepId, ...rest }) => rest

const isTaskPort = (port) => typeof port?.check === 'function' && typeof port?.attach === 'function'
/** A port that can answer a task's follow-up on a worker (contracts `FishballTaskSessionPort.workSession`). */
const isWorkPort = (port) => typeof port?.workSession === 'function'
/** A port that can name a task's Project (contracts `taskProjectId`): a Project scope's calls need it. */
const isProjectPort = (port) => typeof port?.taskProjectId === 'function'
/** A port that can name a worker's task (contracts `workOwner`): a Project scope's list filters by it. */
const isOwnerPort = (port) => typeof port?.workOwner === 'function'

/** `schema` with only the task id a Project scope's list names (`TASK.schema`'s `taskId`, required; no step). */
const withTaskIdArgument = (schema) => withRequired(schema, { [TASK.args.taskId]: TASK.schema.properties[TASK.args.taskId] }, TASK.schema.required)

/** A façade of one link with no namespace (a single-link caller): the façade names, all admitted, no label. */
const BARE_NAMING = Object.freeze({ finalName: undefined, admit: () => true, label: () => undefined })

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Text as code points, so a cut never splits a surrogate pair. */
const charsOf = (text) => [...text]

/** A listed input schema's length as `schemaChars` measures it: its JSON, in code points. */
const schemaChars = (tool) => charsOf(JSON.stringify(tool.inputSchema ?? null)).length

/**
 * The bounds `toolText()` gives, each one that is not a whole number at least its `TOOL_TEXT.bounds` read as its
 * default: an absent or malformed value from any caller of this seam never lifts a bound.
 */
function limitsOf(given) {
  const valid = (key) => Number.isSafeInteger(given?.[key]) && given[key] >= TOOL_TEXT.bounds[key]
  return Object.fromEntries(Object.keys(TOOL_TEXT.defaults).map((key) => [key, valid(key) ? given[key] : TOOL_TEXT.defaults[key]]))
}

/**
 * SEC-M1: a listed input schema split in two: `schema`, the same schema without its free-text keywords
 * (`TOOL_TEXT.annotations`) at any schema position, given to the model as the tool's parameters; and `words`, each
 * keyword taken out with the path where it stood, which `describe` shows inside the fenced block. It fails closed:
 * every value is walked as a schema except a name map's names (`TOOL_TEXT.subschemas.map`, so a property that is
 * itself named `description` keeps its place) and the values that are data, not schemas (`subschemas.verbatim`).
 * So a keyword outside DSH's subset (`anyOf`, `not`, …) loses its words too, whatever the host then accepts.
 */
function splitSchema(schema, at = [], words = []) {
  if (Array.isArray(schema)) return { schema: schema.map((item, index) => splitSchema(item, [...at, index], words).schema), words }
  if (!isPlainObject(schema)) return { schema, words }
  const { map, verbatim } = TOOL_TEXT.subschemas
  const kept = {}
  const taken = {}
  for (const [key, value] of Object.entries(schema)) {
    if (TOOL_TEXT.annotations.includes(key)) taken[key] = value
    else if (verbatim.includes(key)) kept[key] = value
    else if (map.includes(key) && isPlainObject(value)) {
      kept[key] = Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, splitSchema(sub, [...at, key, name], words).schema]))
    } else kept[key] = splitSchema(value, [...at, key], words).schema
  }
  // Pushed after the nested words, so they are listed deepest first; the order carries no meaning.
  if (Object.keys(taken).length > 0) words.push({ [TOOL_TEXT.wordsAt]: at, ...taken })
  return { schema: kept, words }
}

/**
 * A tool's description (MULTI-0 security amendment; SEC-M1, security review 2026-12-08). Everything a server wrote
 * is untrusted data inside a marker block, with one marker per target and tool that the server cannot predict
 * (`markerOf`), so no server text can close a block or imitate core's own lines:
 * - with a label, first the server's name: `TARGETS.text.toolSource` over its JSON-quoted value in a block;
 *   before any discovery there is no server text at all, so no block: a trusted line names the target by its
 *   state instead (`TEXT.unnamedTarget`); then a trusted line gives the local target id, which tells two equal
 *   names apart and matches the event header (`TEXT.eventSource`);
 * - then, with or without a label, the trusted `TEXT.toolText` line and a block holding the server's description,
 *   JSON-quoted and cut to `descriptionChars` code points (the bound applies before quoting: JSON escapes may make
 *   the quoted text longer), and the schema words `splitSchema` took out of the parameters (`words`); a trusted
 *   line after the block says when the description was cut. The schema's length is bounded before this, by
 *   `offerFor`. Only the words, not the whole schema, are shown again, so the schema's structure is sent once.
 */
function describe(label, tool, words, { descriptionChars }, marker) {
  const fenced = (...lines) => [TEXT.untrustedOpen(marker), ...lines, TEXT.untrustedClose(marker)]
  const source = label === undefined ? [] : [
    ...(label.name === null ? [TEXT.unnamedTarget] : fenced(TARGETS.text.toolSource(JSON.stringify(label.name)))),
    TEXT.targetId(label.targetId),
  ]
  const description = charsOf(String(tool.description ?? TEXT.noDescription))
  const cut = description.length > descriptionChars
  const own = fenced(TEXT.descriptionField + JSON.stringify(description.slice(0, descriptionChars).join('')), TEXT.schemaField + JSON.stringify(words))
  return [...source, TEXT.toolText, ...own, ...(cut ? [TEXT.descriptionCut(descriptionChars)] : [])].join(TEXT.lineEnd)
}

/**
 * A tool's block marker (`MARKER`): stable for one key, target and raw tool name, unpredictable without the key.
 * @param {string} key the per-install marker key
 * @param {string | undefined} targetId the façade's target (none for a single-link façade)
 * @param {string} name the tool's raw (connector) name
 */
function markerOf(key, targetId, name) {
  const digest = createHmac(MARKER.hash, key).update(JSON.stringify([targetId ?? null, name])).digest().subarray(0, MARKER.uuidBytes)
  for (const { byte, keep, set } of [MARKER.version, MARKER.variant]) digest[byte] = (digest[byte] & keep) | set
  const hex = digest.toString(MARKER.hex)
  let at = 0
  return MARKER.hexGroups.map((length) => hex.slice(at, at += length)).join(MARKER.groupSeparator)
}

/**
 * The Fishball branch's content for one event (Q-11): a header naming its type and, since
 * MULTI-1, the trusted local id of the target it came from, then the whole event (its `source`
 * with the server-supplied names included) inside an untrusted block whose fence has a random
 * marker, so no payload or name text can close the block or imitate core's own framing (as the
 * connector's framing.js). Only a K1 event type (`isEventType`) and the local id are in the
 * header; any other value stays inside the block. One text block. `answerable` false (its target epoch was retired): the
 * header names no tools to answer it with.
 */
export function presentEvent(event, answerable = true) {
  const marker = randomUUID()
  const type = isEventType(event?.type) ? event.type : TEXT.unknownType
  const source = event?.source
  const header = typeof source?.targetId === 'string' ? [TEXT.eventHeader(type), (answerable ? TEXT.eventSource : TEXT.eventOrigin)(source.targetId)] : [TEXT.eventHeader(type)]
  return textBlock([...header, TEXT.untrustedOpen(marker), TEXT.eventFields + JSON.stringify(shownEvent(event)), TEXT.untrustedClose(marker)].join(TEXT.lineEnd))
}

/**
 * @param {object} options
 * @param {object} options.link core's link (link.js `McpLink`), public API only
 * @param {object} [options.ctx] a Cordis context with DSH's `tools` service: the offer is mounted
 *   into `ctx.tools` at once (the same as `mount(ctx.tools)`) and withdrawn by `close()`. Which
 *   context (the manager's agent scope) is the wiring's choice (F-WIRE)
 * @param {{send(operation: string, sessionId: unknown): {ok: true} | {code: string, reason?: string}}} [options.gate]
 *   the X19 send gate, asked with the V2 send operation (`session.message`, `session.redirect`) and
 *   the target session id; default: off (all pass)
 * @param {(exec: object) => boolean | Promise<boolean>} [options.imagesSupported] a function, asked
 *   at each model call with DSH's tool execution, whether the calling agent's current model takes
 *   image input (the model can change between turns, so it is never a fixed value); default: an
 *   unknown model takes them (as images.js judges it)
 * @param {() => ({saveImages: Function} | undefined)} [options.attachments] DSH's attachment store,
 *   looked up per call (it may load later); without one an image is shown as unavailable
 * @param {{info: Function, warn: Function}} [options.logger] the background log
 * @param {object} [options.naming] the target epoch's naming (see the header); default none
 * @param {{tools: readonly string[], argument: string, schema: object, omit?: string, guard(name: string, args: object, send: Function): Promise<object>}} [options.guard]
 *   one core policy wrapped around some tools' calls (asks/high-risk.js): it may refuse before
 *   sending, or send changed arguments; its own argument is added to those tools' schemas. It is
 *   applied inside `call`, so the model's calls and a plugin's scoped client (`bridge`) both pass it
 * @param {{port(): import('../../contracts/index.js').FishballTaskPort | undefined}} [options.taskStart] the
 *   required task start policy on `TASK.tools` only (`startTask`): `port()` is the task board's port held now,
 *   looked up per call (it registers and withdraws at any time). Without the policy, or while `port()` gives none,
 *   every start is refused `board-not-loaded`: a start is never let through unchecked
 * @param {{targetId: string, endpointEpoch: string}} [options.target] this façade's own target epoch, which an
 *   attach names; required with `taskStart`
 * @param {{check(request: object): {ok: true, key: string} | {ok: false, code: string}, answered(key: string): Promise<unknown>}} [options.workAnswers]
 *   W03: core's check of a task's answer (events/answers.js), asked with this façade's target epoch; without it a
 *   task's answer is refused `operation-failed` and nothing is sent
 * @param {() => {descriptionChars: number, schemaChars: number}} [options.toolText] SEC-M1: the bounds on a
 *   target's own tool text (`TOOL_TEXT`), read at each (re)registration of the offer (a tools list, a reconnect, a
 *   rename, a new mount); default `TOOL_TEXT.defaults`
 * @param {string} [options.markerKey] the per-install key every tool's block marker is derived from (`markerOf`);
 *   default: a fresh random key of this façade, so its markers are stable for the façade's life only
 * @param {(name: string, args: object, result: object) => void} [options.called] told of every
 *   call that reached the connector and answered, with the tool's raw name, its arguments and the
 *   answer (the target collection refreshes its running sessions after Fishball's own calls). A
 *   listener's failure is logged and never changes the answer.
 */
export function createBridge({ link, ctx, gate = OPEN_GATE, imagesSupported = async () => true, attachments = () => undefined, logger, naming = BARE_NAMING, guard, taskStart, target, workAnswers, toolText = () => TOOL_TEXT.defaults, markerKey = randomUUID(), called }) {
  if (!isPortLink(link)) throw new TypeError(MISUSE.link)
  // Checked here so a wrong port fails at wiring time, not as a refused call at the model's turn.
  if (typeof gate?.send !== 'function') throw new TypeError(MISUSE.gate)
  if (typeof imagesSupported !== 'function') throw new TypeError(MISUSE.imagesSupported)
  if (typeof toolText !== 'function') throw new TypeError(MISUSE.toolText)
  // An empty key would make every marker public (an HMAC anyone can compute).
  if (typeof markerKey !== 'string' || markerKey === '') throw new TypeError(MISUSE.markerKey)
  if (taskStart !== undefined && (typeof taskStart?.port !== 'function' || typeof target?.targetId !== 'string' || typeof target.endpointEpoch !== 'string')) {
    throw new TypeError(MISUSE.taskStart)
  }
  if (workAnswers !== undefined && (typeof workAnswers?.check !== 'function' || typeof workAnswers.answered !== 'function')) throw new TypeError(MISUSE.workAnswers)
  const mounts = new Set()
  // C06: main's and plugin clients' guarded calls carry their target epoch so the gate can ask the board
  // whether an active task owns the request's worker; a task scope adds its admitted task/binding.
  const baseCaller = Object.freeze(target === undefined ? {} : {
    [HIGH_RISK.caller.targetId]: target.targetId,
    [HIGH_RISK.caller.endpointEpoch]: target.endpointEpoch,
  })
  const listeners = new Set()
  // Connector names already logged as not offered: each is logged once, not on every re-list.
  // Per façade, which is per process in production (F-WIRE makes one); a test's own façade
  // starts with none.
  const reported = new Set()
  let offer
  let closed = false
  // The last atomic (re)registration failed: the target's tools are withdrawn until one succeeds.
  let renameFailed = false

  const listed = (name) => link.tools().some((tool) => tool.name === name)

  /** Steps 1–4 of the header: a refusal, or `undefined` when the call may be sent. Sends nothing. */
  async function check(name, args, exec) {
    if (closed) return RETIRED
    if (link.status()?.state !== LINK.state.connected) return refusal(CODE.disconnected)
    if (!listed(name)) return refusal(CODE.unsupported)
    if (Object.hasOwn(FACADE.sendOperations, name)) {
      const refused = gateRefusal(gate.send(FACADE.sendOperations[name], args?.[FACADE.sessionArgument]))
      if (refused !== undefined) return refused
    }
    if (exec !== undefined && FACADE.imageTools.includes(name) && !(await imagesSupported(exec))) return refusal(CODE.imagesUnsupported)
    // W02: the await above can span this epoch's retirement, so the façade's currency is read again just before sending.
    return closed ? RETIRED : undefined
  }

  /**
   * One call of a connector tool. It never rejects: it resolves to the tool's `structuredContent`
   * or to a refusal. A failure before sending is `operation-failed` with `TEXT.notSent`; one after
   * sending is `operation-failed` with `TEXT.maybeSent` (link.js `callTool`: whether it reached
   * the connector is then unknown, so the caller must check before repeating it).
   * @param {object} [exec] the DSH tool execution, present only for the model's own calls
   */
  function call(name, args, exec, caller = baseCaller, projectId) {
    const guarded = (sent) => (guard?.tools.includes(name) ? guard.guard(name, sent, (out) => send(name, out, exec), caller) : send(name, sent, exec))
    if (!TASK.tools.includes(name)) return guarded(args)
    // A cancelled turn (a manager's or the owner's Stop) stops waiting for a start, but the start itself is followed to its
    // end: the session it still creates is attached or undone, never left with nobody. So only the outer wait is raced.
    const started = startTask(args, (sent) => send(name, sent, exec === undefined ? undefined : { ...exec, signal: undefined }), projectId)
    return raced(started, exec?.signal).catch((error) => {
      if (!(error instanceof Cancelled)) throw error
      return refusal(CODE.failed, { message: TASK.text.cancelled })
    })
  }

  /** The task port held now when `usable`, or undefined (none, unusable, or a lookup that failed: all refuse the call). */
  function taskPort(usable) {
    try {
      const port = taskStart?.port()
      return usable(port) ? port : undefined
    } catch (error) {
      logger?.warn(LOG.portFailed, LOG.portLookup, codeOf(error))
      return undefined
    }
  }

  /**
   * One answer of the task port: `{ok: true, …}`, or its refusal passed on unchanged (contracts
   * `TaskPortRefusal`). It never rejects: a throw or an answer that is neither is logged and refused
   * `operation-failed` with `failedExtra`.
   */
  async function askPort(method, ask, failedExtra) {
    let answer
    try { answer = await ask() } catch (error) {
      logger?.warn(LOG.portFailed, method, codeOf(error))
      return refusal(CODE.failed, failedExtra)
    }
    if (answer?.ok === true) return answer
    if (typeof answer?.code === 'string') return refusal(answer.code, answer)
    logger?.warn(LOG.portFailed, method, LOG.malformed)
    return refusal(CODE.failed, failedExtra)
  }

  /**
   * Steps 1–2 of `startTask`, shared by `workTask`: `{refused}`, or the `task` the call names (`taskId`, and `stepId`
   * when given) with the `usable` port to ask about it. A Project scope's call adds its Project (`projectId`), which
   * every port method it reaches re-checks the task against; main's and a task's calls never carry one.
   */
  function taskRequest(args, usable, projectId) {
    const taskId = args?.[TASK.args.taskId]
    if (typeof taskId !== 'string' || taskId.trim() === '') {
      return { refused: refusal(CODE.invalidArguments, { field: TASK.args.taskId, message: TASK.text.taskIdRequired }) }
    }
    const port = taskPort(usable)
    if (port === undefined) return { refused: refusal(TASK.refusal.boardNotLoaded, { message: TASK.text.boardNotLoaded }) }
    const task = args[TASK.args.stepId] === undefined ? { taskId } : { taskId, stepId: args[TASK.args.stepId] }
    return { port, task: projectId === undefined ? task : { ...task, [PROJECT.projectArgument]: projectId } }
  }

  /**
   * The required task start (contracts `TASK_START`), in this order; the first refusal ends it:
   * 1. a missing or blank `taskId` → `invalid-arguments` on that field, before the port is asked;
   * 2. no task port → `board-not-loaded` (retryable): no policy and no port refuse alike;
   * 3. `port.check` → its refusal, unchanged; nothing was started, so nothing is undone;
   * 4. the start, without `taskId` and `stepId` (`send`, through the high-risk guard as any call);
   * 5. an answer with a session id → `port.attach` of that session to the checked task and step, on this
   *    façade's target epoch. An answer without one (a refusal, a failure) is returned as it is: there is
   *    no session to attach or undo;
   * 6. a refused attach → `undoStart`.
   * W02: an epoch retired while step 4 or 5 was awaited (`closed`) ends the start with `staleStart` instead of
   * steps 5 or 6, so the old answer is never attached or undone afterwards (see there).
   * The check reserves nothing (contracts `FishballTaskPort`), so the attach checks again and can refuse
   * what the check let pass. A start whose turn was cancelled is followed to its end all the same (`call`).
   */
  async function startTask(args, start, projectId) {
    const { refused, port, task } = taskRequest(args, isTaskPort, projectId)
    if (refused !== undefined) return refused
    const checked = await askPort(LOG.portCheck, () => port.check(task), { message: TEXT.notSent })
    if (checked.ok !== true) return checked
    // From here until the attach is decided, core holds this target's unowned events (events/starts.js).
    const end = taskStart.begin?.(target, task[TASK.args.taskId], args?.[TASK.titleArgument])
    const outcome = {}
    try {
      const result = await start(withoutTaskArguments(args))
      const sessionId = result?.[TASK.startedSession]
      if (typeof sessionId !== 'string' || sessionId === '') {
        if (result?.ok !== false || result.message !== TEXT.maybeSent) return result
        outcome.answerLost = true
        return refusal(result.code, { message: TASK.text.answerLost })
      }
      if (closed) {
        outcome.undoneSessionId = sessionId
        return staleStart(sessionId)
      }
      const attached = await askPort(LOG.portAttach, () => port.attach({ ...task, targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId }))
      // An attach the board accepted was written while this epoch was still current (the board checks it at the write),
      // so the start stands even if the epoch retired since: that binding is the retired epoch's, as any other is then.
      if (attached.ok === true) return result
      // The session already works for another task: nothing of this start is left to undo, and it is not this task's to stop.
      if (attached.code === TASK.boundElsewhere) return refusal(attached.code, { ...attached, sessionId })
      outcome.undoneSessionId = sessionId
      return closed ? staleStart(sessionId) : await undoStart(attached, sessionId)
    } finally { end?.(outcome) }
  }

  /**
   * W02: a start the old endpoint accepted (it answered `sessionId`) after this façade was closed: its epoch retired
   * (removal, URL change), or its runtime stopped otherwise (the parent no longer hosted, a failed renewal, shutdown). The start
   * is refused `unknown-target`, naming the session, and nothing more is tried: the attach would ask the board about a
   * target whose replacement endpoint may hold a session of the same id, which proves nothing about this start, and
   * an undo has no endpoint left to reach (this façade's link is the old one's, and it is stopped). The log records
   * that the start was sent to, and accepted by, the retired epoch.
   */
  function staleStart(sessionId) {
    logger?.warn(LOG.staleStart, target.targetId)
    return refusal(CODE.unknownTarget, { sessionId, message: TASK.text.staleStart })
  }

  /**
   * A start whose attach was refused is undone by `TASK.cleanup` (stop, then release), each tried
   * whatever the one before answered: the connector is unchanged in this release, so nothing else
   * ends a session the task board will not hold. The answer keeps the attach's refusal (its code)
   * and names the session, with what each cleanup call answered.
   */
  async function undoStart(attached, sessionId) {
    const cleanup = []
    for (const tool of TASK.cleanup) {
      const answer = await call(tool, { [FACADE.sessionArgument]: sessionId, [TASK.reasonArgument]: TASK.cleanupReason })
      cleanup.push(Object.freeze({ tool, ok: answer?.ok === true, ...(answer?.ok === true ? {} : { code: answer?.code }) }))
    }
    const undone = cleanup.every((step) => step.ok)
    if (!undone) logger?.warn(LOG.cleanupFailed, attached.code)
    return refusal(attached.code, { ...attached, sessionId, cleanup: Object.freeze(cleanup), message: undone ? TASK.text.undone : TASK.text.leftover })
  }

  /**
   * A task's follow-up on one of its workers (`WORK`, W01), in this order; the first refusal ends it:
   * 1–2. as `startTask`, with a port that has `workSession`;
   * 3. `port.workSession` with this façade's own target epoch and the call's `sessionId` → its refusal, unchanged;
   * 4. an answer (`WORK.answers`): `answerTask`; any other follow-up: `call` without `taskId` and `stepId`.
   * Nothing leaves the process before step 4: the board answers from its own record of the task's bindings, so a
   * worker that is not the task's own is refused without any connector call, a query included.
   */
  async function workTask(name, args, exec, projectId) {
    const { refused, port, task } = taskRequest(args, isWorkPort, projectId)
    if (refused !== undefined) return refused
    const worker = { ...task, targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: args[FACADE.sessionArgument] }
    const admitted = await askPort(LOG.portWork, () => port.workSession(MAIN_SCOPE.orders.includes(name) ? { ...worker, order: true } : worker), { message: TEXT.notSent })
    if (admitted.ok !== true) return admitted
    const sent = withoutTaskArguments(args)
    // C06 invariant: every guarded tool offered to a task (WORK.offered) must also be in WORK.answers so it
    // reaches answerTask with the task caller context; a guarded follow-up sent through call() is evaluated
    // as main's caller (baseCaller) and must not exist.
    return Object.hasOwn(WORK.answers, name) ? answerTask(name, { taskId: task.taskId, bindingId: admitted.bindingId }, sent, exec) : call(name, sent, exec)
  }

  /**
   * W03: a task's answer to a request of a worker `workTask` admitted as its own (`owner`: the task and the binding the
   * board admitted). Core's `workAnswers` checks it on this façade's target epoch first (the latest offer of a request
   * routed to this task under that binding, not yet answered, settled or retired; events/answers.js), and its refusal
   * (`expired`, `already-settled`) ends the call with nothing sent. Then `call`, so Fishball's high-risk gate still
   * judges an allow. An answer the connector accepted is recorded, so a repeat is refused here; a failure to record it
   * is only logged. Two answers to one offer in flight at once both pass the check: the connector settles the first
   * and refuses the second `already-settled` itself (its offers are first-answer-wins).
   */
  async function answerTask(name, owner, args, exec) {
    let checked
    try {
      checked = workAnswers?.check({
        ...owner, targetId: target.targetId, endpointEpoch: target.endpointEpoch,
        sessionId: args[FACADE.sessionArgument], requestId: args[WORK.answers[name]], offerId: args[WORK.offerArgument],
      })
    } catch (error) { logger?.warn(LOG.answerCheckFailed, codeOf(error)) }
    if (checked?.ok !== true) {
      return typeof checked?.code === 'string' ? refusal(checked.code, { message: WORK.text[checked.code] }) : refusal(CODE.failed, { message: TEXT.notSent })
    }
    // C06: the caller context binds this call to the task, its task Session and admitted binding once the
    // board's workSession and core's pending-offer check passed; the gate never trusts bare ids in the args.
    const caller = Object.freeze({
      ...baseCaller,
      [HIGH_RISK.caller.task]: Object.freeze({ [HIGH_RISK.caller.taskId]: owner.taskId }),
      [HIGH_RISK.caller.bindingId]: owner.bindingId,
      [HIGH_RISK.caller.taskSessionId]: exec?.agent?.id,
      [HIGH_RISK.caller.workerSessionId]: args[FACADE.sessionArgument],
      [HIGH_RISK.caller.requestId]: args[WORK.answers[name]],
      [HIGH_RISK.caller.offerId]: args[WORK.offerArgument],
    })
    const result = await call(name, args, exec, caller)
    if (result?.ok === true) {
      try { await workAnswers.answered(checked.key) } catch (error) { logger?.warn(LOG.answerRecordFailed, codeOf(error)) }
    }
    return result
  }

  /** The refusal when `args` names no task that is a direct task of `projectId` now; undefined when it does. */
  function notInProject(args, projectId) {
    const { refused, port, task } = taskRequest(args, isProjectPort, projectId)
    if (refused !== undefined) return refused
    let owner
    try { owner = port.taskProjectId(task.taskId) } catch (error) {
      logger?.warn(LOG.portFailed, LOG.portProject, codeOf(error))
      return refusal(CODE.failed, { message: TEXT.notSent })
    }
    return owner === projectId ? undefined : projectRefusal(PROJECT.refusal.notInProject)
  }

  /**
   * A Project scope's call (`PROJECT`, `mountProject`; owner, 2026-12-21), in this order; the first refusal ends it and
   * nothing is sent before it:
   * 1. the calling Agent's Project now (`projectOf(exec)`, core's wiring) → `notProject` without one;
   * 2. the call needs `taskId`, and the
   *    held port's `taskProjectId` must name exactly that Project → `notInProject` (another Project's, Default's, an
   *    unknown or a moved-away task alike), so a foreign task is refused before the port's own check or any connector call;
   * 3. the list: `listProject`; stop and release: `workTask`. Each hands the Project to the port, which re-checks the
   *    task against it inside its binding read, so a task moved away between steps 2 and 3 is still refused.
   * The identity is core's reading of the caller, never an argument: `projectOf` sees only DSH's execution.
   */
  async function projectTask(name, args, exec, projectOf) {
    let projectId
    try { projectId = projectOf(exec) } catch (error) { logger?.warn(LOG.portFailed, LOG.portProject, codeOf(error)) }
    if (typeof projectId !== 'string' || projectId === '') return projectRefusal(PROJECT.refusal.notProject)
    const refused = notInProject(args, projectId)
    if (refused !== undefined) return refused
    if (name === PROJECT.list) return listProject(name, args, exec, projectId)
    return workTask(name, args, exec, projectId)
  }

  const projectRefusal = (code) => refusal(code, { message: PROJECT.text[code] })

  /**
   * A Project scope's `sessions_list` for one of its tasks: the connector's list at its maximum (`PROJECT.listLimit`),
   * kept only where the board's `workOwner` names that task as the worker's owner on this façade's target epoch, then cut
   * to the caller's own limit when it gave one. Another task's or Project's sessions, and unbound ones, never show; a
   * worker whose owner cannot be read is left out. A refusal or an answer of another shape is returned as it is.
   */
  async function listProject(name, args, exec, projectId) {
    const { refused, port, task } = taskRequest(args, isOwnerPort, projectId)
    if (refused !== undefined) return refused
    const { [PROJECT.limitArgument]: limit, ...rest } = withoutTaskArguments(args)
    if (limit !== undefined && !(Number.isSafeInteger(limit) && limit >= 0)) return refusal(CODE.invalidArguments, { field: PROJECT.limitArgument })
    const result = await call(name, { ...rest, [PROJECT.limitArgument]: PROJECT.listLimit }, exec)
    const listed = result?.[PROJECT.listField]
    if (result?.ok !== true || !Array.isArray(listed)) return result
    const ownerOf = (session) => {
      try {
        return port.workOwner({ targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId: session?.[FACADE.sessionArgument] })?.taskId
      } catch (error) { logger?.warn(LOG.portFailed, LOG.portOwner, codeOf(error)) }
      return undefined
    }
    const own = listed.filter((session) => ownerOf(session) === task.taskId)
    // The task may have moved to another Project while the connector answered: its sessions are then no longer shown here.
    const moved = notInProject(args, projectId)
    if (moved !== undefined) return moved
    return { ...result, [PROJECT.listField]: limit === undefined ? own : own.slice(0, limit) }
  }

  /** `call` past the guard. */
  async function send(name, args, exec) {
    let refused
    try { refused = await check(name, args, exec) } catch (error) {
      logger?.warn(LOG.checkFailed, logName(name), codeOf(error))
      return refusal(CODE.failed, { message: TEXT.notSent })
    }
    if (refused !== undefined) return refused
    let result
    try {
      result = (await raced(link.callTool(name, args), exec?.signal)) ?? TOOL_OUTPUT.absent
    } catch (error) {
      logger?.warn(LOG.callFailed, logName(name), codeOf(error))
      return refusal(CODE.failed, { message: TEXT.maybeSent })
    }
    try { called?.(name, args, result) } catch (error) { logger?.warn(LOG.calledFailed, logName(name), codeOf(error)) }
    return result
  }

  /** The DSH tool definition of one offered tool (dsh-mcp-client's raw form, both SDKs). */
  function definitionOf({ name, modelName, tool }) {
    const label = naming.label()
    const { schema, words } = splitSchema(tool.inputSchema)
    // Core's own arguments are added after the server's words are taken out: their text is core's. The task
    // start's go first, so the guard (on other tools today) still adds its argument over whatever schema it gets.
    const own = TASK.tools.includes(name) ? withTaskArguments(schema) : schema
    const definition = {
      name: modelName,
      description: describe(label, tool, words, limitsOf(toolText()), markerOf(markerKey, label?.targetId, name)),
      parameters: guard?.tools.includes(name) ? withArgument(own, guard) : own,
      output: { schema: TOOL_OUTPUT.schema, render },
      execute: (args, exec) => call(name, args, exec),
    }
    return FACADE.imageTools.includes(name) ? withImageProjection(definition) : definition
  }

  /**
   * A task scope's definition of a `WORK.offered` tool: the start is main's own (`TASK`'s policy, its arguments
   * already declared); a follow-up declares the same task arguments and runs `workTask`. Replacing `execute` is
   * sound only while no follow-up is an image tool (`FACADE.imageTools`), whose projection `definitionOf` wraps
   * around `execute`: revisit this if that list ever names one. A high-risk guard tool (W03: `approval_answer`)
   * keeps its gate, since the gate runs inside `call` and its argument is already in `definitionOf`'s parameters.
   */
  function workDefinitionOf(entry) {
    const definition = definitionOf(entry)
    if (TASK.tools.includes(entry.name)) return definition
    // A listing names the caller's own task to core's guard only; it concerns no worker, so the board is not asked.
    if (WORK.discovery.includes(entry.name)) return { ...definition, execute: (args, exec) => call(entry.name, withoutTaskArguments(args), exec) }
    return { ...definition, parameters: withTaskArguments(definition.parameters), execute: (args, exec) => workTask(entry.name, args, exec) }
  }

  /**
   * Whether main may address `sessionId` (`MAIN_SCOPE.orders` and `answers`): undefined when it may, else the refusal.
   * Whose session it is must be certain, since an order or an answer cannot be taken back:
   * 1. the board's port is held and names no task as its holder. A missing port (the board starting, rebinding or switched
   *    off) or a failed read tells nothing about who holds it, so it refuses;
   * 2. the connector named it as a managed root in an event of its own (`knownRoot`), or lists it among the sessions this Fishball manages. The connector resolves a subagent's id to its root
   *    session, which the board may know as a task's worker; an id it does not list is not a managed root, so its owner is
   *    not known. The board is asked again after that read, which can span an attach.
   */
  async function mainAddress(sessionId) {
    if (taskStart === undefined) return undefined
    const held = () => {
      const port = taskPort(isOwnerPort)
      if (port === undefined) return refusal(TASK.refusal.boardNotLoaded, { message: MAIN_SCOPE.ownerUnknown })
      try {
        const owner = port.workOwner({ targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId })
        if (owner !== null && owner !== undefined) return refusal(CODE.forbidden, { taskId: owner.taskId, message: MAIN_SCOPE.text })
        if (workAnswers?.uncertain?.({ targetId: target.targetId, sessionId }) === true) return refusal(CODE.forbidden, { message: MAIN_SCOPE.uncertain })
        // A worker is one task's one-time executor: detached, or cut off by a new address, it is still not main's to use.
        const former = workAnswers?.formerWork?.({ targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId }) ?? null
        return former === null ? undefined : refusal(CODE.forbidden, { taskId: former.taskId, message: MAIN_SCOPE.former })
      } catch (error) {
        logger?.warn(LOG.portFailed, LOG.portOwner, codeOf(error))
        return refusal(CODE.failed, { message: MAIN_SCOPE.ownerUnknown })
      }
    }
    const refused = held()
    if (refused !== undefined) return refused
    if (workAnswers?.knownRoot?.({ targetId: target.targetId, endpointEpoch: target.endpointEpoch, sessionId }) === true) return undefined
    const listed = await send(PROJECT.list, { [PROJECT.limitArgument]: PROJECT.listLimit })
    if (!Array.isArray(listed?.[PROJECT.listField])) return listed?.ok === false ? listed : refusal(CODE.failed, { message: MAIN_SCOPE.ownerUnknown })
    const entry = listed[PROJECT.listField].find((item) => item?.[FACADE.sessionArgument] === sessionId)
    if (entry !== undefined && taskStart.maybeLost?.(target, entry[TASK.titleArgument]) === true) return refusal(CODE.forbidden, { message: MAIN_SCOPE.uncertain })
    if (entry === undefined) {
      // A full page is cut there, so a missing id proves nothing.
      return listed[PROJECT.listField].length < PROJECT.listLimit ? refusal(CODE.forbidden, { message: MAIN_SCOPE.notManagedRoot }) : refusal(CODE.failed, { message: MAIN_SCOPE.listFull })
    }
    return held()
  }

  /**
   * Main's definition. An order (`MAIN_SCOPE.orders`) goes only to a session certainly held by no task (`mainAddress`). An
   * answer (`answers`) goes only to a managed session, by core's one owner rule for approvals and questions alike
   * (`workAnswers.mainMay`): one request has one settler, and a Default task without its own Session is main's.
   */
  function mainDefinitionOf(entry) {
    const definition = definitionOf(entry)
    const order = MAIN_SCOPE.orders.includes(entry.name)
    if (!order && !MAIN_SCOPE.answers.includes(entry.name)) return definition
    return { ...definition, async execute(args, exec) {
      const refused = await mainAddress(args?.[FACADE.sessionArgument])
      const answerable = !order && refused?.code === CODE.forbidden && refused.taskId !== undefined
      if (refused !== undefined && !answerable) return refused
      if (!order && workAnswers?.mainMay !== undefined) {
        let verdict
        try {
          verdict = await workAnswers.mainMay({ [QUESTION_CARD.requestFields.sessionId]: args?.[FACADE.sessionArgument], [QUESTION_CARD.requestFields.requestId]: args?.[WORK.answers[entry.name]] }, baseCaller)
        } catch (error) { logger?.warn(LOG.answerCheckFailed, codeOf(error)) }
        if (verdict?.ok !== true) return refusal(verdict?.code ?? CODE.failed, { message: verdict?.code === CODE.forbidden ? MAIN_SCOPE.answerText : MAIN_SCOPE.ownerUnknown })
      }
      return definition.execute.call(definition, args, exec)
    } }
  }

  /**
   * A Project scope's definition of a `PROJECT.offered` tool: every call runs `projectTask` for the caller `projectOf`
   * reads. The list declares only `taskId` (it has no step), and a follow-up declares the task arguments as in a task scope. Replacing `execute` is sound only while no offered tool is
   * an image tool (`FACADE.imageTools`), as for `workDefinitionOf`.
   */
  function projectDefinitionOf(entry, projectOf) {
    const definition = definitionOf(entry)
    const parameters = entry.name === PROJECT.list ? withTaskIdArgument(definition.parameters) : withTaskArguments(definition.parameters)
    return { ...definition, parameters, execute: (args, exec) => projectTask(entry.name, args, exec, projectOf) }
  }

  /**
   * What one mount offers: `offers(entry)`, whether a listed tool is offered there, and `define(entry)`, its DSH
   * definition. Main's scope gets every offered tool but a session start (`MAIN_SCOPE`, `mainDefinitionOf`); a task scope only its work tools (`mountWork`); a Project scope
   * only its Project work tools (`projectKind`, one per mount since it carries that mount's `projectOf`).
   */
  const MOUNT_KIND = Object.freeze({
    main: Object.freeze({ offers: (entry) => !MAIN_SCOPE.withheld.includes(entry.name), define: mainDefinitionOf }),
    work: Object.freeze({ offers: (entry) => WORK.offered.includes(entry.name), define: workDefinitionOf }),
  })
  const projectKind = (projectOf) => Object.freeze({
    offers: (entry) => PROJECT.offered.includes(entry.name),
    define: (entry) => projectDefinitionOf(entry, projectOf),
  })

  /**
   * An image tool: its successful result's model content is prepared during the call, keyed by
   * the execution, and handed over by `projectContent` only for that very value (as dsh-mcp-client
   * does), so a result a later policy replaced keeps its own rendering.
   */
  function withImageProjection(definition) {
    const projections = new WeakMap()
    return {
      ...definition,
      output: { ...definition.output, render: renderWithoutChunks },
      async execute(args, exec) {
        const value = await definition.execute(args, exec)
        if (exec !== undefined && value?.ok === true) projections.set(exec, { value, content: await imageContent(value, attachments()) })
        return value
      },
      projectContent(exec, result) {
        const projection = projections.get(exec)
        projections.delete(exec)
        return projection === undefined || result.isError || !isDeepStrictEqual(result.value, projection.value) ? undefined : projection.content
      },
    }
  }

  /** Withdraw one mount's tools; a disposer that throws (a scope already gone) stops no other. */
  function withdraw(mount) {
    mount.snapshot = null
    for (const dispose of mount.disposers.splice(0)) {
      try { dispose() } catch (error) { logger?.warn(LOG.withdrawFailed, codeOf(error)) }
    }
  }

  /**
   * Register the current offer into one mount, replacing what it had. Tools are registered one by
   * one, and one that DSH refuses is logged and skipped: unlike dsh-mcp-client, which rolls a
   * failed generation back to zero tools, the façade is Fishball's only path to the connector, so
   * one bad contributed tool must not take the core tools away with it.
   */
  function sync(mount, atomic = false) {
    const next = offer.offered.filter(mount.kind.offers).map((entry) => ({ entry, definition: mount.kind.define(entry) }))
    const snapshot = next.map(({ entry, definition }) => ({
      name: entry.name,
      modelName: definition.name,
      description: definition.description,
      parameters: definition.parameters,
    }))
    // A re-list that changes nothing the model sees (a reconnect's) keeps the registered tools: withdrawing and
    // registering them again would at best change nothing and at worst reorder the manager's tool list, a prompt change.
    if (!atomic && mount.snapshot !== null && isDeepStrictEqual(mount.snapshot, snapshot)) return
    withdraw(mount)
    let failed = false
    for (const { entry, definition } of next) {
      try { mount.disposers.push(mount.tools.register(definition)) }
      catch (error) {
        failed = true
        logger?.warn(LOG.registerFailed, logName(entry.modelName), codeOf(error))
        // A rename registers all of its new names or none (see the header): no mixed set. The
        // target's tools stay unavailable, the failure shows in its view (`renameFailed`), and every
        // later list or rename tries the whole set again, atomically, until one succeeds.
        // `renameFailed` is the façade's, not this mount's: one task scope's failure re-registers every mount (main's
        // included) atomically on the next refresh. Accepted (W01): it only retries what failed, at a re-list's cost.
        if (atomic) { withdraw(mount); renameFailed = true; return }
      }
    }
    // After a failed registration the next re-list registers the whole offer again, so the failed tool is retried.
    mount.snapshot = failed ? null : snapshot
  }

  /**
   * The offer for `tools`: the namespaced names, minus any whose binding is another tuple's. Nothing
   * while the target refuses the credential (PLAN-MULTI §4.3: an auth refusal tears the link down and
   * withdraws its tools); the last list comes back on the next connect.
   */
  function offerFor(tools) {
    if (link.status()?.state === LINK.state.refused) return EMPTY_OFFER
    const computed = offerOf(tools, naming.finalName)
    const notOffered = (reason) => (entry) => Object.freeze({ name: entry.name, modelName: entry.modelName, reason })
    // SEC-M1: measured before `admit`, so a tool that is not offered binds no model name. offerOf has already
    // counted its name as taken, so a later tool with the same model name is still refused as a duplicate.
    const limit = limitsOf(toolText()).schemaChars
    const fits = (entry) => schemaChars(entry.tool) <= limit
    const sized = computed.offered.filter(fits)
    const oversized = computed.offered.filter((entry) => !fits(entry)).map(notOffered(LOG.reason.schemaTooLarge))
    const admitted = sized.filter((entry) => naming.admit(entry))
    const bound = sized.filter((entry) => !admitted.includes(entry)).map(notOffered(LOG.reason.bound))
    return Object.freeze({ offered: Object.freeze(admitted), refused: Object.freeze([...computed.refused, ...oversized, ...bound]) })
  }

  /** A new offer, logged, synced into every mount, then announced. */
  function refresh(tools, rename = false) {
    const atomic = rename || renameFailed
    if (atomic) renameFailed = false
    offer = offerFor(tools)
    for (const { name, modelName, reason } of offer.refused) {
      const seen = JSON.stringify([name, modelName])
      if (reported.has(seen)) continue
      reported.add(seen)
      logger?.warn(reason === LOG.reason.schemaTooLarge ? LOG.schemaTooLarge : LOG.notOffered, logName(name), logName(modelName), reason)
    }
    for (const mount of mounts) sync(mount, atomic)
    for (const fn of [...listeners]) { try { fn() } catch { /* a listener owns its failure */ } }
  }
  refresh(link.tools())
  const offTools = link.onTools((tools) => { if (!closed) refresh(tools) })
  // A refusal withdraws the offer, and its end restores it (`offerFor`); other status changes keep it.
  let refused = link.status()?.state === LINK.state.refused
  const offStatus = typeof link.onStatus === 'function' ? link.onStatus((status) => {
    const now = status?.state === LINK.state.refused
    if (closed || now === refused) return
    refused = now
    refresh(link.tools())
  }) : () => {}

  /**
   * X12: a client limited to `operations` (K1 or contributed tool names). A name outside the list
   * answers `forbidden` and sends nothing (X12, U9). The link's own tools (`FACADE.withheld`) are
   * never in scope, whatever the list says: a plugin's `inbox_ack` would bypass core's ledger
   * exactly as a model's would (R-INT-08).
   */
  function bridge(pluginId, operations) {
    assertPluginId(pluginId)
    if (!Array.isArray(operations) || !operations.every((operation) => typeof operation === 'string')) throw new TypeError(MISUSE.operations)
    // A copy: changing the caller's list later never widens the handle.
    const allowed = new Set(operations.filter((operation) => !FACADE.withheld.includes(operation)))
    return Object.freeze({
      /** Whether `name` is in scope and listed now (whether the link is up is `call`'s answer). */
      supports: (name) => allowed.has(name) && listed(name),
      call: (name, args = {}) => (allowed.has(name) ? call(name, args) : Promise.resolve(refusal(CODE.forbidden))),
    })
  }

  const isAttentionInput = (input) => typeof input?.important === 'boolean'
    && Object.keys(input).length === FACADE.attentionKeys.length && FACADE.attentionKeys.every((key) => Object.hasOwn(input, key))

  const attention = Object.freeze({
    /**
     * X8 (Q-14): `{ok: true, accepted: true}` only when embed-UI accepted it; otherwise a refusal,
     * `unsupported-operation` when the target lists no attention tool. Stateless and never retried
     * or replayed. A missing plugin id is a programming error and throws; an input other than
     * exactly `{important: boolean}` is refused `invalid-arguments` without a send (§3.1: an
     * invalid payload is a refusal, never a thrown or fabricated acceptance).
     */
    async signal(pluginId, input) {
      assertPluginId(pluginId)
      if (!isAttentionInput(input)) return refusal(CODE.invalidArguments)
      return call(FACADE.attentionTool, { important: input.important })
    },
  })

  /** Offer the `kind` (`MOUNT_KIND`) of tools into one DSH `tools` service (an agent scope); returns its disposer. */
  function mountAs(tools, kind) {
    if (closed) return () => {}
    const entry = { tools, kind, disposers: [], snapshot: null }
    mounts.add(entry)
    sync(entry)
    return () => { if (mounts.delete(entry)) withdraw(entry) }
  }
  const mount = (tools) => mountAs(tools, MOUNT_KIND.main)
  if (ctx !== undefined) mount(ctx.tools)

  return Object.freeze({
    mount,
    /**
     * W01: offer a task scope's work-session tools (`WORK.offered`, as listed) into `tools`; returns its disposer.
     * `tools` must register through core's task-tool guard (S02), which binds each call to the caller's own task.
     */
    mountWork: (tools) => mountAs(tools, MOUNT_KIND.work),
    /**
     * Offer a Project scope's work-session tools (`PROJECT.offered`, as listed) into `tools`; returns its disposer.
     * `projectOf(exec)` answers the calling Agent's own non-Default Project now, or nothing (every call is then refused).
     */
    mountProject(tools, projectOf) {
      if (typeof projectOf !== 'function') throw new TypeError(MISUSE.projectOf)
      return mountAs(tools, projectKind(projectOf))
    },
    bridge,
    attention,
    /** The Fishball branch's content of one event (`presentEvent`, the delivery list's port, Q-11). */
    present: presentEvent,
    /** The name the model sees for the listed tool `rawName` now, or undefined when it is not on offer. */
    offeredName: (rawName) => offer.offered.find((entry) => entry.name === rawName)?.modelName,
    /** How many contributed tools are on offer to the model now (R-EXT-14's status note). */
    contributedCount: () => offer.offered.filter((entry) => entry.contributed).length,
    /** Calls `fn()` after each refresh of the offer. Returns its disposer. */
    onChange(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    /** The target's name changed: every model name is derived again, atomically (see the header). */
    rename() { if (!closed) refresh(link.tools(), true) },
    /** Whether the last atomic registration failed, so the target's tools are not on offer (PLAN-MULTI §4.3). */
    renameFailed: () => renameFailed,
    /** Withdraw every offered tool and stop following the link. */
    close() {
      closed = true
      try { offTools(); offStatus() } catch (error) { logger?.warn(LOG.withdrawFailed, codeOf(error)) }
      for (const mount of mounts) withdraw(mount)
      mounts.clear()
      listeners.clear()
    },
  })
}
