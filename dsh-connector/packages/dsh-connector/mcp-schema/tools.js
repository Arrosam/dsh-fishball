/**
 * The core tools (task K1; design §3.2; R-CON-02, R-ID-03/04, R-NAME-02/06, R-CON-03).
 *
 * Each tool's `outputSchema` is an exact-one `oneOf` of its success shape(s) (`ok: true`) and its
 * refusal envelope (`ok: false`), so every output schema admits the refusal (R-CON-02). The
 * branches are disjoint because `ok` is a different constant in each and every object is closed.
 * The root is that `oneOf`, not `type: "object"`: [spec] 2026-07-28 tools § Output Schema allows any
 * JSON Schema (the page's own example has an array root), DSH's subset forbids `type` beside
 * `oneOf`, and one loose object would no longer admit exactly a success or a refusal. Both hosts'
 * `assertSupportedJsonSchema` (the check `dsh-mcp-client` applies to output schemas) accept it.
 * It is deliberately not an `isObjectRootSchema` schema: that is K2's rule for contributed tools.
 * The order of TOOLS is the `tools/list` order of the core tools, ahead of every contributed
 * tool (R-EXT-12).
 */
import { APPROVAL_FIELD_TEXT, APPROVAL_TOOL_TEXT, REFUSAL, RESYNC_REASON, TOOL, WORK_LIFECYCLE } from './constants.js'
import { array, boolean, constant, frozen, integer, nullable, object, oneOfStrings, string } from './schema.js'
import {
  approvalAnswer, riskField, defaultModel, delivery, descriptor, grantSummary, mailboxEvent, modelSummary, promptDecision, presetSummary, promptSummary,
  questionAnswerItem, readMessage, sessionSummary, time, unavailableProvider, workspaceSummary, workAssignment, workRun, workWatermark,
} from './shapes.js'

const OK = Object.freeze({ success: true, refusal: false })

/** `{ok: true, …fields}` */
const success = (required, optional) => object({ ok: constant(OK.success), ...required }, optional)

/**
 * `{ok: false, code, message?}`, plus the extra fields one refusal of that tool carries.
 * `message` is optional human text (K2's ContributedResult has the same shape); the code is the
 * contract, never the text.
 */
export const refusalSchema = (extra = {}) => object({ ok: constant(OK.refusal), code: string() }, { message: string(), ...extra })

const output = (...branches) => ({ oneOf: branches })
const tool = (name, description, input, ...successes) => ({ name, description, inputSchema: input, outputSchema: output(...successes, refusalSchema()) })

const attachments = () => array(string(), 'hostRefs from attachment_put, each used once')

/** `pair`'s refusals carry `bound` and `advice` for `already-paired` (R-ID-04). */
const pairBound = () => object({ idMatches: boolean(), boundId: string(), name: nullable(string()), pairedAt: time(), lastSeenAt: nullable(time()) })

const DEFINITIONS = [
  tool(TOOL.sessionsList, 'List the main-DSH sessions you manage. Sessions nobody manages and sessions another principal manages are omitted.',
    object({ limit: integer() }, { workspaceId: string() }),
    success({ sessions: array(sessionSummary()) })),
  // DISCOVERY-TOOLS: what session_start's folder, model and reasoningEffort accept, read live from DSH.
  tool(TOOL.workspacesList, 'List the workspaces registered in this DSH: their workspaceId (pass it as session_start\'s folder), title, absolute path, and whether that directory exists now.',
    object({}),
    success({ workspaces: array(workspaceSummary()) })),
  tool(TOOL.modelsList, 'List the models this DSH can start a session on now. Pass a model\'s exact model string (provider/model) as session_start\'s model, and optionally one of its reasoningEfforts as reasoningEffort.',
    object({}),
    success({ models: array(modelSummary()), defaultModel: defaultModel(), unavailableProviders: array(unavailableProvider()) })),
  // SESSION-PRESETS: what session_start's preset accepts, read live from DSH's preset registry.
  tool(TOOL.presetsList, 'List the DSH presets a session can start with: id (pass it as session_start\'s preset), name if any, whether it is the default, whether it is usable now, and the plugins it composes.',
    object({}),
    success({ presets: array(presetSummary()) })),
  tool(TOOL.sessionStart, 'Start a session and attempt to manage it and send its first message. Set folder to a registered workspace ID or an absolute path to an existing directory, not a display name. Use the workspace ID or its registered directory for workspace placement. An unregistered directory starts the session under Ungrouped. workspaces_list, models_list and presets_list list the accepted folder, model, reasoningEffort and preset values. Omit preset for DSH\'s default; an explicit model or reasoningEffort overrides the preset\'s.',
    object({ folder: string(), title: string(), message: string(), attachments: attachments() }, { model: string(), reasoningEffort: string(), preset: string() }),
    success({ sessionId: string(), managed: boolean(), running: boolean() }, { titleError: string(), workspaceError: string() })),
  tool(TOOL.sessionMessage, 'Send a message to a session you manage. An unconfirmed delivery is never retried.',
    object({ sessionId: string(), message: string(), attachments: attachments() }),
    success({ status: delivery(), running: boolean() })),
  tool(TOOL.sessionRedirect, 'Cancel the running turn of a session you manage, with its subagents and background jobs, and send a new message.',
    object({ sessionId: string(), message: string(), attachments: attachments() }),
    success({ status: delivery(), running: boolean() })),
  tool(TOOL.sessionStop, 'Stop a session you manage: its running turn, its subagents and its background jobs.',
    object({ sessionId: string() }, { reason: string() }),
    success({ stopped: constant(true) })),
  tool(TOOL.sessionRead, 'Read the latest messages of a session you manage, within the given bounds.',
    object({ sessionId: string(), maxMessages: integer(), maxBytes: integer() },
      { checkTurn: object({ assignmentId: string(), turnSeq: integer('Root turn/end journal sequence, not an assistant message sequence') }, {}, 'Set both message bounds to zero to check ordinary-work root turn provenance without returning history.') }),
    success({ messages: array(readMessage()), truncated: boolean() }),
    success({ current: boolean() })),
  tool(TOOL.sessionRelease, 'Give a session you manage back to the user, with a reason.',
    object({ sessionId: string(), reason: string() }),
    success({ sessionId: string(), managed: constant(false) })),
  tool(TOOL.sessionLifecycle, 'Set or read the non-waking work lifecycle opt-in for a managed root and obtain an attachment watermark.',
    object({ sessionId: string() }, { enabled: boolean() }),
    success({ assignment: workAssignment(), watermark: workWatermark(), running: boolean() }, { run: workRun() })),
  tool(TOOL.sessionWatchGrant, 'Delegate permitted settlement selectors for one managed root and binding.',
    object({ sessionId: string(), assignmentId: string(), taskId: string(), bindingId: string(), selectors: array(oneOfStrings(Object.values(WORK_LIFECYCLE.selector))) }),
    success({ grantId: string() })),
  tool(TOOL.sessionWatchRevoke, 'Revoke a worker settlement grant.',
    object({ sessionId: string(), assignmentId: string(), grantId: string() }),
    success({ revoked: constant(true) })),
  tool(TOOL.sessionCleanup, 'Stop and release a root only if its management assignment still matches.',
    object({ sessionId: string(), assignmentId: string(), operationId: string() }, { expectedWatermark: workWatermark() }),
    success({ stopped: constant(true), released: constant(true) })),
  tool(TOOL.approvalsList, 'List the live permission requests, questions and plan reviews of a session you manage.',
    object({ sessionId: string() }),
    success({ approvals: array(descriptor()) })),
  tool(TOOL.approvalAnswer, APPROVAL_TOOL_TEXT.approvalAnswer,
    object({ sessionId: string(), approvalId: string(), offerId: string(), answer: approvalAnswer() }),
    success({ accepted: constant(true) }, { grantId: string(), expiresAt: time() })),
  tool(TOOL.questionAnswer, 'Answer a question or plan review by its current offer id; questionId is its approvalId.',
    object({ sessionId: string(), questionId: string(), offerId: string() },
      { answers: array(questionAnswerItem()), approve: boolean(), feedback: string() }),
    success({ accepted: constant(true) })),
  tool(TOOL.promptsList, 'List the permission prompts the user is being shown in sessions you manage.',
    object({}),
    success({ prompts: array(promptSummary()) })),
  tool(TOOL.promptAnswer, APPROVAL_TOOL_TEXT.promptAnswer,
    object({ sessionId: string(), promptId: string(), decision: promptDecision(), reason: string(APPROVAL_FIELD_TEXT.reason) }, { risk: riskField() }),
    success({ promptId: string(), decision: promptDecision(), managed: boolean() })),
  tool(TOOL.grantsList, 'List your standing grants.',
    object({}),
    success({ grants: array(grantSummary()) })),
  tool(TOOL.grantRevoke, 'Revoke one of your standing grants, with a reason.',
    object({ grantId: string(), reason: string() }),
    success({ grantId: string(), revoked: constant(true) })),
  tool(TOOL.attachmentPut, 'Upload one image or file in base64 chunks; returns a single-use hostRef for a message.',
    object({ transferId: string(), total: integer(), sha256: string(), mediaType: string(), chunks: array(string()) }, { name: string() }),
    success({ hostRef: string(), expiresAt: time() })),
  tool(TOOL.attachmentRead, 'Read an image a session references, in base64 chunks.',
    object({ sessionId: string(), attachmentId: string() }),
    success({ attachmentId: string(), mediaType: string(), total: integer(), sha256: string(), chunks: array(string()) })),
  tool(TOOL.inboxPoll, 'Read the next page of your pending events. Reading does not acknowledge; use inbox_ack.',
    object({}, { cursor: string(), limit: integer() }),
    success({ events: array(mailboxEvent()), nextCursor: string(), hasMore: boolean() }),
    success({ resync: object({ reason: oneOfStrings(Object.values(RESYNC_REASON)), headSequence: integer() }) })),
  tool(TOOL.inboxAck, 'Acknowledge events you have durably taken, with their payloadDigest. All receipts or none.',
    object({ receipts: array(object({ eventId: string(), payloadDigest: string() })) }),
    success({ acked: integer() })),
  {
    name: TOOL.pair,
    description: 'Bind your client id to your token, once per token, optionally with a name. A second pair always fails with already-paired.',
    inputSchema: object({}, { name: string() }),
    outputSchema: output(
      success({ paired: constant(true), id: string(), name: nullable(string()) },
        { nameAssigned: boolean(), nameRefused: oneOfStrings([REFUSAL.nameTaken, REFUSAL.nameInvalid]) }),
      refusalSchema({ bound: pairBound(), advice: string() }),
    ),
  },
  // The user's decision, 2026-11-21: a clear (null) gives a generated name, so no agent is shown as "ID: <id>".
  tool(TOOL.setName, 'Set your display name, or pass null for a generated one. Names are unique per connector, compared without letter case.',
    object({ name: nullable(string()) }),
    success({ name: nullable(string()) })),
]

/** The core tools in `tools/list` order. Frozen schema data. */
export const TOOLS = frozen(DEFINITIONS)
export const TOOL_NAMES = Object.freeze(TOOLS.map((definition) => definition.name))
export const toolDefinition = (name) => TOOLS.find((definition) => definition.name === name)
