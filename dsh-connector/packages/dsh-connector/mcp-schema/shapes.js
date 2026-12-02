/**
 * Shared JSON Schema shapes of the core tools and events (task K1). They restate the V2 domain's
 * payloads (contract 1.2 §4–§5; the vocabularies moved into constants.js with C-WIRE-2) as MCP tool
 * schemas, timer-free (no `expiresAt` on a descriptor, D1) and without the V2 watch fields
 * (R-WATCH-03). Bounds that the subset cannot express (lengths, counts, bytes) stay the domain's
 * checks against PAYLOAD_LIMITS and the connector settings, with the codes contract 1.2 names.
 */
import {
  ANSWER_DECISIONS, APPROVAL_FIELD_TEXT, APPROVAL_KIND, ARGUMENTS_STATUS, DECISION_KIND, DELEGATE_OUTCOME, DELIVERY, EVENT_TYPE, GRANT_KIND, IMAGE_TYPES, PLAN_REVIEW,
  PROMPT_DECISIONS, READ_ROLE, RETIREMENT_REASON, RISK, SETTLED_BY, SETTLEMENT_OUTCOME, TURN_PROVENANCE, TURN_OUTCOME, WORK_LIFECYCLE,
} from './constants.js'
import { anyValue, array, boolean, constant, integer, nullable, object, oneOfStrings, string } from './schema.js'

/** Milliseconds since the Unix epoch (WIRE). */
export const time = () => integer('milliseconds since the Unix epoch')
const sessionId = () => string('a main-DSH session id')

export const imageRef = () => object({
  attachmentId: string(), mediaType: oneOfStrings(IMAGE_TYPES), width: integer(), height: integer(), bytes: integer(),
})

export const questionItem = () => object(
  { id: string(), question: string() },
  {
    detail: string(),
    header: string(),
    options: array(object({ label: string() }, { description: string() })),
    multiSelect: boolean(),
    intent: object({ kind: constant(PLAN_REVIEW), approve: string() }, { callId: string() }),
  },
)

export const questionAnswerItem = () => object({ id: string(), selected: array(string()) }, { custom: string() })

/**
 * The live request a principal decides (contract 1.2 §5.1, timer-free). `offerId` is
 * `<approvalId>.r<revision>` (OFFER_ID); a `question` kind carries `questions`. A permission a
 * delegate claimed but did not decide carries `delegate` (DELEGATE_OUTCOME).
 */
export const descriptor = () => object(
  {
    approvalId: string(), offerId: string(), kind: oneOfStrings(Object.values(APPROVAL_KIND)), prompt: string(),
    choices: array(string()), title: string(), at: time(), toolName: string(), callId: nullable(string()),
    reason: string(), quotes: array(string()),
  },
  {
    arguments: string(), argumentsStatus: oneOfStrings(Object.values(ARGUMENTS_STATUS)), questions: array(questionItem()),
    delegate: object({ name: string(), outcome: oneOfStrings(Object.values(DELEGATE_OUTCOME)) }, { reason: string() }),
  },
)

/**
 * One managed session (sessions_list). `running`: the root's own turn; `runningSubagents`: how many
 * of its direct subagents run now (RUNNING-SUBAGENTS amendment, README), so a reader can show the
 * session busy exactly while DSH's sidebar spins for it.
 */
export const sessionSummary = () => object({
  sessionId: sessionId(), title: string(), workspaceId: nullable(string()), running: boolean(),
  runningSubagents: integer('how many of the session\'s direct subagents are running now'), pendingInteraction: boolean(),
})

/**
 * One registered DSH workspace (workspaces_list, DISCOVERY-TOOLS): `workspaceId` is what
 * session_start's `folder` takes; `path` is the registry's canonical absolute directory, and
 * `available` is false while that directory is gone (session_start then refuses the id).
 */
export const workspaceSummary = () => object({ workspaceId: string(), title: string(), path: string(), available: boolean() })

/** `<provider>/<model>`: the exact string session_start's `model` takes. */
const modelRoute = () => string('provider/model, as session_start takes it')

/**
 * One model of DSH's live catalog (models_list, DISCOVERY-TOOLS). `reasoningEfforts` are the ids
 * session_start's `reasoningEffort` accepts for this model, in catalog order (empty: none);
 * `defaultReasoningEffort` is present only when the catalog names one.
 */
export const modelSummary = () => object(
  { model: modelRoute(), provider: string(), providerName: string(), name: string(), reasoningEfforts: array(string()) },
  { defaultReasoningEffort: string() },
)

/** The model a session starts on when session_start names none. */
export const defaultModel = () => object({ model: modelRoute() }, { reasoningEffort: string() })

/**
 * One DSH agent preset (presets_list, SESSION-PRESETS): `id` is what session_start's `preset`
 * takes. A preset composes a session's plugins (persona, tools, prompt sections, skills); it
 * carries no model, so `plugins` (the module of each enabled or conditional row, in order, once
 * each) is its summary. `usable` is false while DSH cannot compose it (its diagnostic is not
 * passed on); session_start refuses such an id.
 */
export const presetSummary = () => object(
  { id: string(), default: boolean(), usable: boolean(), plugins: array(string()) },
  { name: string(), description: string() },
)

/** A provider whose catalog could not be read now; its error text is never passed on. */
export const unavailableProvider = () => object({ provider: string(), providerName: string() })

export const readMessage = () => object({
  seq: integer(), role: oneOfStrings(Object.values(READ_ROLE)), author: string(), text: string(), images: array(imageRef()),
})

export const grantSpec = () => object(
  { kind: oneOfStrings(Object.values(GRANT_KIND)), expiresAt: time() },
  { prefix: string() },
)

/**
 * `approval_answer`'s answer. The decisions a principal may send are APPROVAL_DECISION without
 * `ask`, and there is no `question` field (X-SEC X-02; the user's answer, 2026-11-17: an `ask` is
 * refused; there is no ask_agent to carry it back): a schema-level `invalid-arguments`.
 * `risk` and `reason` carry what a connected agent must supply (HIGH-RISK-APPROVAL): annotations
 * only, inside DSH's schema subset.
 */
export const riskField = () => oneOfStrings(Object.values(RISK), APPROVAL_FIELD_TEXT.risk)
export const approvalAnswer = () => object(
  { decision: oneOfStrings(ANSWER_DECISIONS) },
  { risk: riskField(), reason: string(APPROVAL_FIELD_TEXT.reason), grant: grantSpec() },
)

export const promptSummary = () => object({
  promptId: string(), sessionId: sessionId(), title: string(), toolName: string(),
  argumentsStatus: oneOfStrings(Object.values(ARGUMENTS_STATUS)), since: time(), managed: boolean(),
})

export const grantSummary = () => object(
  {
    grantId: string(), sessionId: sessionId(), toolName: string(), kind: oneOfStrings(Object.values(GRANT_KIND)),
    expiresAt: time(), uses: integer(), paused: boolean(),
  },
  { prefix: string(), lastUsedAt: time() },
)

export const delivery = () => oneOfStrings(Object.values(DELIVERY))
export const promptDecision = () => oneOfStrings(PROMPT_DECISIONS)

/** The pending summary of the caller's own mailbox (design §3.3): `resources/read dsh-agent://events`. */
export const mailboxSummary = () => object({ pending: integer(), headSequence: integer(), mailboxGeneration: string() })

/**
 * One mailbox event (R-EVT-02, design §3.4). `type` is an EVENT_TYPE or
 * `contributed:<namespace>.<event>`; `payload` follows EVENT_PAYLOAD_SCHEMA for its type.
 * `sequence` grows by one per commit within one `mailboxGeneration`. `offer` is present exactly on
 * the answerable types (ANSWERABLE_TYPES). A replay has the same `eventId` and `payloadDigest`.
 */
export const mailboxEvent = () => object(
  {
    eventId: string(), mailboxGeneration: string(), sequence: integer(), type: string(), at: time(),
    sourceSessionId: nullable(sessionId()), correlationId: nullable(string()), payload: anyValue(), payloadDigest: string(),
  },
  { offer: object({ offerId: string(), revision: integer(), decisionKind: oneOfStrings(Object.values(DECISION_KIND)) }) },
)

/**
 * Event payloads by type (R-EVS-02). Offers carry the descriptor the matching `approvals_list`
 * row has, so a client never needs a second read to decide. `turn-finished` (WAKE-REDUCE) is the
 * session's standstill and its report in one: `completed` with the last assistant text (bounded,
 * TURN_PROVENANCE), or `stopped` with why; a stop by the manager itself sends none. `state` keeps its
 * frozen shape with no producer (folded into the session tools' `running`). A `settlement` carries
 * `answers` for an answered session question or plan review, and a principal's `risk` and `reason`.
 */
export const workAssignment = () => object({ id: string(), purpose: constant(TURN_PROVENANCE.workPurpose) })
export const workWatermark = () => object({ generation: string(), sequence: integer(), runSequence: integer() })
export const workRun = () => object({ id: string(), sessionId: string() })
const workSource = () => ({ sessionId: sessionId(), assignment: workAssignment(), watermark: workWatermark() })
const turnReport = () => ({
  finalMessage: object({ text: string(), truncated: boolean() }), stop: object({ kind: string(), message: string() }),
  turnFinal: object({ version: { ...integer(), const: TURN_PROVENANCE.version }, turnId: string(), sequence: integer(), reason: string() },
    { message: object({ text: string(), truncated: boolean() }), messageSeq: integer() }),
})

export const EVENT_PAYLOAD_SHAPES = Object.freeze({
  [EVENT_TYPE.permission]: descriptor,
  [EVENT_TYPE.question]: descriptor,
  [EVENT_TYPE.planReview]: descriptor,
  [EVENT_TYPE.ask]: descriptor,
  [EVENT_TYPE.settlement]: () => object(
    { approvalId: string(), outcome: oneOfStrings(Object.values(SETTLEMENT_OUTCOME)), by: oneOfStrings(Object.values(SETTLED_BY)) },
    {
      answers: array(questionAnswerItem()), delegate: object({ name: string(), toolName: string(), reason: string() }),
      // HIGH-RISK-APPROVAL: a principal's allow, grant or reject records the risk it named and its reason.
      risk: oneOfStrings(Object.values(RISK)), reason: string(),
    },
  ),
  [EVENT_TYPE.retirement]: () => object({ retiredEventId: string(), reason: oneOfStrings(Object.values(RETIREMENT_REASON)) }),
  [EVENT_TYPE.turnFinished]: () => object(
    { sessionId: sessionId(), outcome: oneOfStrings(Object.values(TURN_OUTCOME)) },
    { ...turnReport(), assignment: workAssignment() },
  ),
  [EVENT_TYPE.workLifecycle]: () => object(
    { ...workSource(), kind: oneOfStrings(Object.values(WORK_LIFECYCLE.kind)) },
    { ...turnReport(), run: workRun(), outcome: string(), batchId: string() },
  ),
  [EVENT_TYPE.workArmRequest]: () => object({
    ...workSource(), kind: constant(WORK_LIFECYCLE.armKind), armId: string(), grantId: string(), taskId: string(), bindingId: string(),
    selector: oneOfStrings(Object.values(WORK_LIFECYCLE.selector)), run: workRun(), actorSessionId: sessionId(),
  }),
  [EVENT_TYPE.state]: () => object({ sessionId: sessionId(), running: boolean(), pendingInteraction: boolean() }),
  [EVENT_TYPE.message]: () => object({ text: string(), images: array(imageRef()) }),
  [EVENT_TYPE.handover]: () => object({ sessionId: sessionId(), note: string() }),
  [EVENT_TYPE.takeback]: () => object({ sessionId: sessionId(), note: string() }),
  [EVENT_TYPE.notice]: () => object({ code: string(), text: string() }),
})

/** A contributor event's payload (design §13.5a): the public event name, its data and summary. */
export const contributedPayload = () => object(
  { namespace: string(), event: string(), data: anyValue() },
  { summary: string() },
)
