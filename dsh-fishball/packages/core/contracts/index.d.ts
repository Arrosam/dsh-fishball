/**
 * fishball-core's frozen contracts for plugins of the same Fishball DSH (task K3; design §5a, §6.4;
 * R-INT-01, R-FB-09, R-FB-11). Types only here; the runtime values are the data-only
 * `constants.js` beside this file (K3 amendment 2026-11-14); the prose freeze is `README.md`.
 *
 * - `fishballInstance.events`: the interception service (`events.d.ts`). `fishballInstance` keeps
 *   its X1–X19 members; `apiVersion` is 2 since MULTI-0 (below; design §1.2 had 1); K3 freezes only its `events` member.
 * - `fishballSettingsSections` is withdrawn (F-SETTINGS; requirements 1.34 item 4, R-HOST-11): core's
 *   settings are its own plugin settings page, with no settings-section extension point.
 * - Fishball's own question cards (`ask-card.d.ts`; the target-bound permission `AskCard` and the
 *   managed question cards are removed, 2026-11-30) and the bundle reorder outcome (`guards.d.ts`).
 * - gate K3a (requirements 1.39–1.41): the link's status and the hosted import's published names
 *   (`link.d.ts`), Connect (`connect.d.ts`), the fishball-ui seam `fishballInstance.ui` (`ui.d.ts`),
 *   and core's own copy of the connector's MCP surface (`constants.js` `MCP`; values only).
 * - MULTI-0 (2026-11-18): multiple targets (`targets.d.ts`, `constants.js` `TARGETS`,
 *   `fishball-shared/ui-seam` `SEAM_TARGETS`); `fishballInstance.bridge` / `attention` become
 *   target-bound (`FishballTargetBound`), `apiVersion` 2.
 * - Wake queue (2026-12-14, docs/design/wake-queue, card A): the wake event, the composite message's
 *   items, turn facts and `manager.enqueueWake` / `manager.onTurnEnd` (below). Runtime values:
 *   `fishball-shared/wake-source` (wire words, decoder) and `constants.js` `WAKE_QUEUE` (core's delay).
 * - Required task start (2026-12-16): `fishballInstance.taskPort` and the task board's port, its
 *   pre-check and its attach after a start (below). Runtime values: `constants.js` `TASK_START`.
 * - Bound task ids (2026-12-18, S02): `fishballInstance.taskTools`, the one registration of a task
 *   session's guarded tools (below). Runtime values: `constants.js` `TASK_TOOL`.
 * - A task's own work sessions (2026-12-18, W01): `fishballInstance.taskTools.mountWork` and the board
 *   port's `workSession` (below). Runtime values: `constants.js` `TASK_WORK`. W03 adds the port's `workOwner`
 *   and the task's two answer tools.
 * - Role setup (S03, 2026-12-18): `fishballInstance.taskSessions`, `SessionIdentity` and the role
 *   setup registrations `FishballRoleSetups` (below).
 * - A task's first input (2026-12-18, S04): `taskSessions.create` binds the card and hands the Session its
 *   brief (below). Runtime values: `constants.js` `TASK_BRIEF`.
 * - Own schedules (2026-12-18, F06): no member. Core registers each role's `own_schedule_*` tools through
 *   its own role setups (main: `registerSetup`; task: `registerTaskSetup` behind `taskTools`).
 * - Hand-over identity (2026-12-18, Q04): the board port's `taskStanding`, re-read before every hand-over to a task.
 * - Withdraw before closing (2026-12-19, C07): `fishballInstance.taskCards`, the board's withdrawal of a closing task's cards (below).
 * - Approved close archive (2026-12-19, L03): `taskSessions.archive`, the board-only native archive of a task's own Session.
 * - Controlled reopen (2026-12-19, L07/L08): `taskSessions.reopen`, the board-only unarchive and same-id resume of a closed
 *   task's original Session before the board commits its new generation and instruction.
 * - Project sessions (PS1, 2026-12-19): `SESSION_ROLE.project`, project identities `{role:'project', sessionId, projectId}`
 *   (main never stores a root Project id; `p_default` resolves to main's current session id at call time), the third role
 *   setup ledger `registerProjectSetup`, `fishballInstance.projectSessions`, the board's Project handoff port, Project card
 *   scope/issuer types and the exact `fishball-project-message` source (below). Runtime values: `constants.js` `PROJECT_SESSION`,
 *   `PROJECT_BRIEF`, `PROJECT_REFUSAL`, `PROJECT_MESSAGE`, `PROJECT_CARD`.
 * - Main identity (project icon, 2026-12-20; amenities/taskboard/docs/project-icon.md): `fishballInstance.mainIcon`,
 *   the board's latest p_default self-drawn icon (below).
 */
export type {
  FishballInstanceEvents, InterceptRegistration, InterceptHandler, InterceptControl, InterceptedEvent,
  CommitSendResult, CommitResult,
} from './events.js'
export type {
  FishballQuestion, FishballQuestionCard, FishballQuestionReply, AskCardFrame,
} from './ask-card.js'
export type { ReorderOutcome } from './guards.js'
export type { LinkState, LinkCode, LinkStatus, HostedImportNames } from './link.js'
export type {
  ConnectState, ConnectConfigurationCode, ConnectStatus, ConnectBegin, OAuthClientOptions, OAuthClient, CreateOAuthClient,
  FishballConnect,
} from './connect.js'
export type { FishballUi, UiPairingView, UiResult, Dispose } from './ui.js'
export type {
  TargetId, EndpointEpoch, TargetKind, TargetState, TargetIdentityState, TargetSource, TargetRecord, TargetView,
  TargetsSnapshot, TargetActionResult, FishballTargets, FishballTargetBound, SetStatus, StatusSnapshot, BrandStatus,
  TargetCredentialBinding, TargetSelector,
} from './targets.js'

import type { FishballInstanceEvents } from './events.js'
import type { FishballUi } from './ui.js'
import type { EndpointEpoch, FishballTargetBound, TargetId } from './targets.js'

/**
 * The `fishballInstance` service as far as K3 and K3a freeze it: `apiVersion`, the `events`
 * member and the `ui` member (K3a: what fishball-ui draws, `ui.d.ts`). Its other members are the
 * X1–X19 contract and are not restated here; K3b withdraws the Watchdog-only ones.
 */
/** An owner-facing row projected from another service's durable state. */
export interface WaitingRow {
  /** Stable identity for this pending decision; unique within the source. */
  readonly id: string
  readonly title: string
  readonly [field: string]: unknown
}

export interface WaitingRowProvider {
  list(): readonly WaitingRow[]
  /** Notify once per committed snapshot change. */
  onChange(fn: () => void): () => void
  /** Project a live owner decision into the standard question-card reply and recovery pipeline. */
  readonly questions?: {
    list(): readonly {
      readonly cardId: string
      readonly askedAt: number
      readonly question: {
        readonly id: string
        readonly question: string
        readonly header?: string
        readonly options?: readonly { readonly label: string; readonly description?: string }[]
        readonly multi_select?: boolean
      }
      /**
       * The answer is not for the session whose deck shows the card: core gives it to `onAnswer` at once, and neither records
       * it on nor wakes that session (a manager's escalated question is its Task's to hear). Text only, no attachments.
       */
      readonly direct?: boolean
    }[]
    /** Called after durable manager admission, or at once for a `direct` card. Must fence by card identity and tolerate replay. */
    onAnswer(answer: { readonly cardId: string; readonly questionId: string; readonly selected: readonly string[]; readonly custom?: string }): Promise<void>
  }
}

export interface FishballInstance extends FishballTargetBound {
  /** MULTI-0: 2, because `ui`, `bridge` and `attention` changed shape; a reader of 1 attaches nothing. */
  readonly apiVersion: 2
  readonly events: FishballInstanceEvents
  readonly ui: FishballUi
  /** Additive in v2. Register under an amenity ID; disposal withdraws its rows without a notice. */
  readonly waiting?: { register(source: string, provider: WaitingRowProvider): () => void }
  /**
   * Additive in v2 (required task start): the task board registers its port here; the returned
   * function withdraws it. Core holds at most one port: a registration while one is held throws a
   * `TypeError` and registers nothing. While none is held, every guarded start
   * (`TASK_START.tools`) is refused `board-not-loaded`, which is retryable; it is never let through.
   */
  readonly taskPort?: { register(port: FishballTaskPort): () => void }
  /**
   * Additive in v2 (PS1): the board's Project-session capability. Reserve/ensure a Project's own
   * ordinary Session under its single committed handoff/brief record, read standing/archive state,
   * archive/unarchive bound Project Sessions and deliver a guarded coordinator message. Only the
   * Project board producer may call it (its traced caller must be the board producer, else `wake-invalid`).
   */
  readonly projectSessions?: FishballProjectSessions
  /**
   * Additive in v2 (project icon): the task board sets main's (p_default's) self-drawn icon whenever its
   * `drawnIcon`, `iconColor` or `iconRevision` change and on attach. Core keeps the latest value in memory,
   * reports it as the page stream `strip` frame's `mainIcon` (null when none) and offers it to every connected
   * target through embed-UI's `identity.set({icon: {drawnIcon, iconColor, revision} | null})`, withheld from the
   * model. A value without `drawnIcon` is none: `null`, or with an `iconRevision` the board's versioned clear (kept
   * and offered as `{drawnIcon: null, iconColor: null, revision}`, so a replay of the cleared icon is stale); a
   * malformed value is ignored. Absent on an older core: skip it.
   */
  readonly mainIcon?: { set(value: MainIcon | null): void }
  /**
   * Additive in v2 (C04, C07, DESIGN §41.2): the board's task question cards.
   * - `isOpen` (C04): answers whether question `questionId` of card `cardId` still waits in the owner's deck for
   *   exactly the issuer `{sessionId, taskId}`: a stored card (ask_user) that task Session filed for that task, not
   *   settled, with that question neither answered, withdrawn nor holding a queued answer. Synchronous, reads only;
   *   false for anything else, malformed input included. The task board asks it before a task's own block waits on it.
   * - `withdrawTask` (C07): only for the task board (its traced caller must be the board producer, else `wake-invalid`
   *   before anything is read). Before a whole task closes, while the board still binds its Session, `withdrawTask`
   *   withdraws every still-open question of the task's own Fishball cards (as `ask_user_withdraw` withdraws one
   *   card's, without completing any round, so it delivers and wakes nothing) and resolves once that is durable:
   *   `{ok: true, taskId, cards}`, one `TaskCardWithdrawal` per stored card of the task (repeats report the same ids
   *   and write nothing). `{ok: false, code}`: `invalid-arguments` (blank id), `task-not-owned` (an open card whose
   *   issuing Session the board's binding does not confirm now; nothing is written) or `operation-failed` (a write
   *   failed; a retry repeats only what is missing). Answered, queued and skipped questions stand.
   */
  readonly taskCards?: {
    isOpen(query: TaskQuestion): boolean
    withdrawTask(taskId: string): Promise<
      { readonly ok: true; readonly taskId: string; readonly cards: readonly TaskCardWithdrawal[] } | { readonly ok: false; readonly code: string }
    >
  }
  /**
   * Additive in v2 (S03, S04): hand a new board task to its one ordinary Session, only for the task board
   * (its traced caller must be the board producer, else `wake-invalid`). `taskId` must be one non-blank path
   * segment and `brief` a non-empty array of content blocks (TypeError before any Session exists). Core creates
   * the Session in `<home>/fishball/tasks/<taskId>`; every `manager.registerTaskSetup` setup runs once on it
   * with `{role: 'task', sessionId, taskId}` (main-only setups never do). Core then binds the card through the
   * held port's `bindTaskSession` and, once bound, hands the Session `brief` as its first ordinary user message
   * (`TASK_BRIEF`), resolving without waiting for that turn. A bind that fails (no port: `task-session-unavailable`;
   * a port refusal: its code; anything else: `task-session-unbound`) rejects with that `code` after disposing the
   * new Agent, which gets no brief. A brief DSH refuses after the bind rejects `task-brief-undelivered`, leaving the
   * card bound. `handle.dispose()` (DSH's AgentHandle) releases that task's setups and no other session's.
   * L00 additive `withdrawInput(taskId)`: board-only (the same traced caller check); suspends the task Session's
   * pending inbox input for a whole-task close (handed queue work returns to pending, parked foreign input is held for
   * the close outcome) and answers how many inbox messages were suspended (0 for a cold or unknown task Session); a
   * blank task id is `wake-invalid`. `restoreInput(taskId, restore = true)` is board-only too: `true` returns the held
   * same-generation foreign input on a refused or overtaken close, `false` discards it when the close stands; a
   * non-boolean `restore` is `wake-invalid`.
   * L06 additive `stopActivity(taskId)`: board-only (same traced caller check); stops the task's original Session's
   * current live activity (a running Agent is cancelled with a hook cause and its inbox discarded, then idleness is
   * awaited, up to `TASK_SESSIONS.stopWaitMs`, else `{ok: false, code: 'task-stop-timeout'}`) without starting a turn, and
   * answers `{ok: true, taskId, sessionId, stopped}`: `stopped` true when a
   * running Agent was cancelled, false for an idle or cold Session; `sessionId` is null when the task has no bound
   * Session or its Session is cold (no live Agent), and the bound Session id when a live Agent answered.
   * `archiveTask(taskId)`: board-only; first retires this task generation's pending wake records and awaiting
   * continuation in core's wake queue (stamped with `{taskId, generation}`; other tasks, generations and main stay),
   * then force-archives the task's original Session through DSH's native `workspaceRegistry.archiveSession(sessionId,
   * {stopActivity: true})` and reports whether DSH's `archivedSessionIds` now names it: `{ok: true, taskId, sessionId,
   * generation, cleared: {pending, continuation}, archive: {attempted, archived, code?}}`; a rejected/failed archive or
   * a missing id in the archive list is `archived: false` with a code, and no registry or no bound Session is
   * `attempted: false`. Both validate a non-blank task id (`wake-invalid` otherwise) and refuse a non-board caller
   * `wake-invalid` before any read or effect.
   * L03 additive `archive({taskId, sessionId})`: board-only (the same traced caller check, else `wake-invalid` before
   * any registry call); blank ids are `wake-invalid`. It archives the task's original committed Session id with DSH's
   * workspaceRegistry `archiveSession(sessionId, {stopActivity: true})` and then verifies `archivedSessionIds` names
   * that id. Resolution is `{ok: true, taskId, sessionId, archived: true}` only after that verification; otherwise
   * `{ok: false, code, taskId, sessionId}` with `archive-unavailable` (no registry), `archive-failed` (the call
   * rejected) or `archive-unverified` (the id is not listed afterwards). DSH's forced archive stops the Session's
   * running turn, jobs, subagents and active matching schedules; paused and ended schedules keep their native state.
   * L07/L08 controlled reopen is documented on `reopen` below.
   */
  readonly taskSessions?: {
    /** S04a: deterministic reserved Session id of one item (`requestId`, `position`) of one host request; pure. */
    reserve(request: { readonly requestId: string; readonly position: number }): { readonly sessionId: string }
    create(request: { readonly taskId: string; readonly brief: readonly TaskBriefBlock[] }): Promise<{ readonly sessionId: string; readonly handle: { readonly agent: { readonly id: string }; dispose(): Promise<void> } }>
    /**
     * One check of a watch (board-only; optional, an older core has none): a new Session of its own, read-only, never asking for a
     * permission, with file reading, commands and one result tool. `text` is its first message, before core's own rules. It resolves
     * once that Session is closed and rejects only a non-board caller or a blank `taskId`/`text` (`wake-invalid`): a Session that could
     * not be made, a failed turn, no answer, ten minutes without one and an aborted `signal` all answer `failed` with a code.
     */
    runCheck?(request: { readonly taskId: string; readonly text: string; readonly signal?: AbortSignal }): Promise<
      { readonly status: 'nothing'; readonly note?: string } | { readonly status: 'found'; readonly text: string; readonly note?: string }
      | { readonly status: 'failed'; readonly code: string }
    >
    withdrawInput?(taskId: string): number
    restoreInput?(taskId: string, restore?: boolean): number
    stopActivity?(taskId: string): Promise<{ readonly ok: true; readonly taskId: string; readonly sessionId: string | null; readonly stopped: boolean }>
    archiveTask?(taskId: string): Promise<{
      readonly ok: true
      readonly taskId: string
      readonly sessionId: string | null
      readonly generation: number
      readonly cleared: { readonly pending: number; readonly continuation: boolean }
      readonly archive: { readonly attempted: boolean; readonly archived: boolean; readonly code?: string }
    }>
    archive?(request: { readonly taskId: string; readonly sessionId: string }): Promise<
      { readonly ok: true; readonly taskId: string; readonly sessionId: string; readonly archived: true }
      | { readonly ok: false; readonly code: string; readonly taskId: string; readonly sessionId: string }
    >
    /**
     * L07/L08: board-only controlled owner reopen of a closed task's original committed Session. `taskId`,
     * `sessionId` and `generation` are the closed card's binding and generation the owner saw; the held board
     * must still name exactly that pair and generation, not closing. Core verifies the stored original log (its
     * header, task folder and first-brief credential) before unarchiving, unarchives through DSH's native
     * `workspaceRegistry.unarchiveSession`, then explicitly resumes that same ID (never creating a replacement),
     * applying main's current model selection before resolving. An Agent still live from before the close is
     * disposed first so the persisted log is loaded again. The next generation is `generation + 1`; ordinary
     * delivery remains refused while restoration is in doubt because the board has not committed the open card.
     * Resolves `{ok: true, taskId, sessionId, generation}` after the explicit resume succeeded, or
     * `{ok: false, taskId, sessionId, code}` with a `TASK_SESSIONS.reopenError` code; it never creates a
     * replacement Session or queues input. A missing/mismatched log fails before unarchiving; a failed resume
     * later restores the native archive it lifted. Non-board callers are `wake-invalid` before any read or effect;
     * blank ids or an invalid generation are `wake-invalid` too. This shared capability serves both accepted (L07)
     * and dropped (L08) closed tasks; the board's own later commit sends the instruction and opens the card.
     */
    reopen?(request: { readonly taskId: string; readonly sessionId: string; readonly generation: number }): Promise<
      { readonly ok: true; readonly taskId: string; readonly sessionId: string; readonly generation: number }
      | { readonly ok: false; readonly taskId: string; readonly sessionId: string; readonly code: string }
    >
    /**
     * S04a: reentrant handoff of one journaled item under its reserved `sessionId` (`reserve` of the same
     * `requestId`/`position`). It reads the actual Session store and history: an admitted brief (its exact
     * message id, source and content in persisted `user/message` history) answers `admitted: true` without
     * creating or resuming anything; otherwise it verifies the stored Session belongs to this task, binds the
     * card idempotently, resumes that same Session (or creates it only when absent) and queues the brief once
     * as its first input, answering `queued`. It never appends a second brief while one is admitted or pending.
     */
    ensure(request: { readonly taskId: string; readonly sessionId: string; readonly requestId: string; readonly position: number; readonly brief: readonly TaskBriefBlock[] }): Promise<{ readonly sessionId: string; readonly admitted: boolean; readonly state: 'admitted' | 'queued' }>
  }
  /**
   * Additive in v2 (bound task ids, DESIGN §41.1): register a tool of a task session's role. `tools` is
   * the DSH `tools` service of the scope it belongs to (a task Agent's `agentCtx.tools`); the returned
   * function is that registration's disposer. The registered copy declares `TASK_TOOL.argument`
   * (`taskId`) as a required string, and its `execute` refuses a call, before the definition's own
   * `execute` runs, unless that argument is exactly the task the calling Agent's session is bound to
   * (`FishballTaskSessionPort.taskIdForSession` of the port held now). A refusal is thrown as a DSH
   * HarnessError named `TaskToolRefusal` whose `code` is one of `TASK_TOOL.refusal`. An accepted call
   * runs the definition's `execute` once with the same arguments and returns its result unchanged.
   * Only an own data property `taskId` counts (a getter or an inherited one reads as absent).
   * A definition without an `execute` function or a `parameters` object throws a `TypeError` and
   * registers nothing.
   */
  readonly taskTools?: {
    register(tools: { register(definition: TaskToolDefinition): () => void }, definition: TaskToolDefinition): () => void
    /**
     * W01: offer a task scope's work-session tools. For every current target epoch, and every later one while
     * mounted, the target's `TASK_WORK.tools` as its connector lists them, under the model names main's scope
     * gets for them, each registered through `register` above (so `taskId` is required and must be the
     * caller's own task) and each declaring an optional `stepId`. Nothing else of a target is offered.
     * - the start is the required task start (`TASK_START`): checked, sent, then attached to the caller's task
     *   on that target epoch, or undone; one answered after that epoch's connection was stopped or retired is refused
     *   `unknown-target` with its `sessionId`, neither attached nor undone (W02);
     * - a follow-up (message, read, stop) asks the held port's `workSession` with the tool's own target epoch
     *   and the call's `sessionId` before anything is sent; only `{ok: true}` sends it, without `taskId` and
     *   `stepId`. Otherwise it answers the port's refusal unchanged, `board-not-loaded` while the held port has no
     *   `workSession`, or `operation-failed` for a port that throws or answers malformed. With no port at all the
     *   guard above refuses first (`task-not-owned`: no binding can be read). Stopping a
     *   worker is only the connector's stop: it neither detaches the binding nor closes the task;
     * - W03: an answer (`approval_answer`, `question_answer`) is a follow-up on the worker that raised the request,
     *   and after `workSession` admits it, it must name the latest offer Fishball received of a request routed to the
     *   caller's task under the binding `workSession` admitted, and not yet answered, settled or retired
     *   (`TASK_WORK.answers`), else `expired` or
     *   `already-settled` with nothing sent. Fishball's high-risk gate applies to it as to main's.
     * Returns the disposer that withdraws every tool this call registered.
     */
    mountWork(tools: { register(definition: TaskToolDefinition): () => void }): () => void
  }
}

/** Main's self-drawn icon as the board stores it on p_default (amenities/taskboard/docs/project-icon.md). */
export interface MainIcon {
  readonly drawnIcon?: { readonly viewBox: readonly [number, number, number, number]; readonly shapes: readonly { readonly tag: string; readonly attrs: { readonly [name: string]: string } }[] } | null
  readonly iconColor?: 'blue' | 'amber' | 'violet' | 'mint' | null
  readonly iconRevision?: number
}

/** One card's part of `taskCards.withdrawTask`: its question ids by what they are now (as `ask_user_withdraw` reports). */
export interface TaskCardWithdrawal {
  readonly ok: true
  readonly cardId: string
  readonly withdrawn: readonly string[]
  readonly answered: readonly string[]
  readonly skipped: readonly string[]
  readonly unknown: readonly string[]
}

/** One DSH content block of a task's brief (`@deepseek-ai/dsh-llm` `ContentBlock`), passed to DSH unchanged. */
export type TaskBriefBlock = { readonly type: string; readonly [field: string]: unknown }

/**
 * `TASK_BRIEF.refusal`: the `code` of a rejected `taskSessions.create` (besides a port refusal's own code, passed
 * on unchanged, and DSH's creation errors).
 */
export type TaskBriefRefusalCode = 'task-session-unavailable' | 'task-session-unbound' | 'task-brief-undelivered' | 'task-session-mismatch'

/** `TASK_TOOL.refusal`: the `code` of a thrown `TaskToolRefusal`. */
export type TaskToolRefusalCode = 'task-id-required' | 'task-not-owned'

/** The part of a DSH ToolDefinition (`@deepseek-ai/dsh-tools`) the task-tool guard reads; the rest is kept as given. */
export interface TaskToolDefinition {
  readonly name: string
  readonly parameters: { readonly properties?: object; readonly required?: readonly string[] }
  execute(args: unknown, exec: { readonly agent?: { readonly id: string } }): Promise<unknown>
  readonly [member: string]: unknown
}

// ------------------------------------------------------------------------- role setup (S03)

/** The identity every setup callback receives as its third argument; the task/Project id is the creator's. */
export type SessionIdentity =
  | { readonly role: 'main'; readonly sessionId: string }
  | { readonly role: 'task'; readonly sessionId: string; readonly taskId: string }
  | { readonly role: 'project'; readonly sessionId: string; readonly projectId: string }

/** A setup callback: compose in `agentCtx` (its own child scope); an optional cleanup runs on release. */
export type RoleSetup = (agentCtx: unknown, agent: { readonly id: string }, identity: SessionIdentity) =>
  void | (() => unknown) | Promise<void | (() => unknown)>

/**
 * The role setup registrations of `fishballInstance.manager`. Both require the traced caller's own
 * package id and a function (else `wake-invalid`; `wake-closed` once core closes) and return a
 * disposer; unloading the caller withdraws them. `registerSetup` runs for main only, on create and
 * every resume; `registerTaskSetup` runs once per task Session Agent (`taskSessions`), never for main.
 */
export interface FishballRoleSetups {
  registerSetup(pluginId: string, fn: RoleSetup): () => void
  registerTaskSetup(pluginId: string, fn: RoleSetup): () => void
  /** PS1: runs only for Project Session Agents (`projectSessions`), with `{role:'project', sessionId, projectId}`. */
  registerProjectSetup(pluginId: string, fn: RoleSetup): () => void
}

// ------------------------------------------------------------------------- required task start

/** `TASK_START.refusal`: the codes core's guard and the task board's port share. */
export type TaskStartRefusal = 'board-not-loaded' | 'not-found' | 'TASK_CLOSED' | 'STEP_REQUIRED' | 'SESSION_ALREADY_BOUND'

/**
 * The arguments `session_start` requires for a guarded start
 * (`TASK_START.args`): `taskId` required, `stepId` optional, each with the rules of
 * taskboard_attach's argument of the same name (a task with an unfinished procedure needs a step).
 */
export interface TaskStartArgs {
  readonly taskId: string
  readonly stepId?: string
  /**
   * `PROJECT_WORK` (owner, 2026-12-21): present only on a Project session's call, its own non-Default Project. The task
   * must then be a direct task of exactly that Project, read inside the check and the attach write, else
   * `task-not-in-project` (field `taskId`) and nothing is written. Absent on main's and a task's calls: unscoped.
   */
  readonly projectId?: string
}

/** The attach after a start: the task and step of the pre-check, and the session the start created. */
export interface TaskStartAttach extends TaskStartArgs {
  readonly targetId: TargetId
  readonly endpointEpoch: EndpointEpoch
  readonly sessionId: string
}

/**
 * A refusal by the attach rules. `code` is a shared `TaskStartRefusal` or another code of
 * taskboard_attach's own rules (such as `STEP_NOT_OPEN`), passed on unchanged; `field` names the
 * argument it concerns, as taskboard_attach's refusal does.
 */
export interface TaskPortRefusal {
  readonly ok: false
  readonly code: TaskStartRefusal | TaskWorkRefusal | (string & {})
  readonly field?: string
}

export type TaskPortCheck = { readonly ok: true } | TaskPortRefusal
export type TaskPortAttach = { readonly ok: true; readonly bindingId: string } | TaskPortRefusal

/**
 * The task board's port. Both methods run the one validation function taskboard_attach's own path
 * runs (unknown task, closed task, missing or unusable step, already bound); no second copy of the
 * rules exists. A refusal resolves as `TaskPortRefusal`; neither method rejects for one.
 * - `check`: the pre-check before a start, against the board as it is now. It writes nothing: no
 *   binding, no step claim, no opened procedure, no version, no activity. It reserves nothing either,
 *   so the attach after the start checks again;
 * - `attach`: after a successful start, taskboard_attach's attach of the started session to the
 *   checked task and step. A refusal leaves the board unchanged, and the started session is then
 *   undone by `TASK_START.cleanup` (stop, then release).
 *   W02: the attach is on exactly `targetId`'s epoch `endpointEpoch`, the one that started the session, never
 *   the target resolved again: unless that epoch is the target's current one, before any read and again
 *   at the write, it is refused `TARGET_UNAVAILABLE` (field `target`) and nothing is written. Core asks no
 *   attach (and undoes nothing) for a start answered after its epoch's connection was stopped or retired: that
 *   start is refused `unknown-target` with its `sessionId`. An attach the board accepted stands even if the
 *   epoch retires before core reads the answer (it was written while the epoch was current).
 */
export interface FishballTaskPort {
  check(args: TaskStartArgs): Promise<TaskPortCheck>
  attach(args: TaskStartAttach): Promise<TaskPortAttach>
}

/** The board registers this host capability through taskPort; worker starts need only FishballTaskPort. */
export interface FishballTaskSessionPort extends FishballTaskPort {
  /** Bind an open card to an ordinary DSH session once. Retrying the pair is a no-op, even after closure. */
  bindTaskSession(args: { readonly taskId: string; readonly taskSessionId: string }): Promise<
    { readonly ok: true; readonly revision: number } | TaskPortRefusal
  >
  /** Committed ownership only, never worker bindings. Unknown or unbound IDs return null. */
  taskSessionIdFor(taskId: string): string | null
  taskIdForSession(taskSessionId: string): string | null
  /**
   * Q04: what core re-reads before every hand-over to `taskId`'s Session (DESIGN §41.2 Q04), as the board is now:
   * its committed Session, its generation and whether it still takes deliveries. Synchronous, reads only; null for an
   * unknown task. Core delivers nothing to a task's Session without it.
   */
  taskStanding(taskId: string): TaskStanding | null
  /**
   * PS1: the task's current committed Project id (p_default for Default/legacy tasks), or null for an
   * unknown/blank task id. Reads only. Core asks it when accepting a task-stamped Project-lane fact;
   * an older board without it is read through taskStanding(taskId).projectId instead.
   */
  taskProjectId?(taskId: string): string | null
  /**
   * W01: whether the worker `sessionId` on `targetId`'s epoch `endpointEpoch` is an active work binding of
   * `taskId` on exactly the call's step: a binding on a step needs that `stepId` on every call, and a binding
   * without one takes none (absent or null). Reads only: no write, no remote call. Any other worker, an ended or
   * detached binding, another target or epoch, or an unknown task is `TASK_WORK.refusal.notBound` (field
   * `sessionId`; field `stepId` for a missing, extra or different step), so
   * the answer never tells one task about another's workers. A malformed `sessionId` is refused as
   * taskboard_attach refuses it.
   */
  workSession(args: TaskWorkTarget): Promise<TaskPortWork>
  /**
   * W03: the task whose one active work binding holds the worker `sessionId` on exactly `targetId`'s epoch
   * `endpointEpoch`, as the board is now; null for no such binding (none, ended or detached, another target or
   * epoch) and for malformed arguments. Reads only. Core asks it once per connector event it delivers, to route
   * the event to that task's own Session (DESIGN §41.1, W03). Optional: a port without it routes every work event
   * to main, as before W03.
   */
  workOwner?(args: { readonly targetId: TargetId; readonly endpointEpoch: EndpointEpoch; readonly sessionId: string }): TaskWorkOwner | null
  /**
   * PS1-WORKER: the task whose ended binding held that worker last (the newest ended one whose task the board still has),
   * and when it ended; null without one. Reads only. Core asks it for an event of a worker no task holds now, so a
   * non-Default task's worker never falls to main. The exact epoch first; else the newest binding of the same target and
   * session under another epoch (the DSH's address changed), active or ended (`endedAt`: when it was attached). Optional: without it such an event is main's, as before.
   */
  lastWork?(args: { readonly targetId: TargetId; readonly endpointEpoch: EndpointEpoch; readonly sessionId: string }): (TaskWorkOwner & { readonly endedAt: number }) | null
  /**
   * C04: core's report that the owner's answer to a task's card question was admitted in the Session that filed it,
   * sent before the card settles and again on a replay of that outcome (so a repeat must change nothing). The board
   * unlocks the block of that task, still bound to that Session, that waits on exactly that question, with the answer
   * as its evidence and without a wake of its own (the delivered answer already continued the task), and answers
   * `resolved`. Anything else changes nothing (`resolved: false`). A refusal, a rejection, or no port at all leaves the
   * outcome unapplied, so the question stays claimed and the report is retried when a port is registered and at start.
   * Optional: without it a task's answer settles as before C04.
   */
  feedbackAnswered?(args: TaskQuestion & { readonly answer: { readonly id: string; readonly selected: readonly string[]; readonly custom?: string } }): Promise<
    { readonly ok: true; readonly resolved: boolean } | TaskPortRefusal
  >
  /**
   * PS1-WORKER: the owner sent the answers to that task's own cards. The board lifts any Stop of the task
   * (`TaskStanding.stopped`), whose held lane would never take them in; nothing else changes. (The owner's message there
   * lifts it as the board sees it admitted.) Optional: without it a stopped task stays stopped.
   */
  ownerContinued?(args: { readonly taskId: string; readonly sessionId: string }): Promise<{ readonly ok: true; readonly resumed: boolean } | TaskPortRefusal>
  /**
   * C05: the card's current title, null for an unknown task. Reads only. Core asks it when a task's card round is
   * sent, to name the task in main's silent copy of that question and answer. Optional: without it a copy's title is null.
   */
  taskTitle?(taskId: string): string | null
  /**
   * Whether a plugin's news must wait although the task's standing is open: the owner's Stop of main pauses the board, or a
   * deletion of its Project claimed the task. Reads only. Optional: without it no plugin can wake a task.
   */
  taskHeld?(taskId: string): boolean
  /**
   * S04a: core verified that the task's first brief was admitted into its bound Session history (same message
   * id, source and content as the journaled credential). The board settles that handoff item as admitted; a
   * repeat or another pair writes nothing. Optional: without it the board settles on its next recovery check.
   */
  briefAdmitted?(args: { readonly taskId: string; readonly sessionId: string; readonly messageId: string }): Promise<
    { readonly ok: true; readonly settled: boolean } | TaskPortRefusal
  >
}

/** One question of a task's own card: the issuing task Session, its task, the card and the question (C04). */
export interface TaskQuestion {
  readonly sessionId: string
  readonly taskId: string
  readonly cardId: string
  readonly questionId: string
}

/**
 * `taskStanding`'s answer (Q04):
 * - `taskSessionId`: the committed Session (`taskSessionIdFor`), null while unbound;
 * - `generation`: the task's generation, a safe integer a reopen advances (not a model turn, not a Session's
 *   creation time); a card that never recorded one is in generation 1;
 * - `open`: false while the task takes no deliveries: its card is done or dropped, or a whole-task close is in flight
 *   (L00: the board marks it closing after its checks and before the first asynchronous stop; a step's close leaves the
 *   task open);
 * - `closing`: optional L00 additive flag, true while that whole-task close is in flight before the card turns done or
 *   dropped (a card or port without the field reads as not closing).
 */
export interface TaskStanding {
  readonly taskSessionId: string | null
  readonly generation: number
  readonly open: boolean
  readonly closing?: boolean
  /** PS1-WORKER additive: the task's manager or the owner stopped it. Core holds its wake lane; the owner's direct input still enters. */
  readonly stopped?: boolean
  /**
   * PS1 additive: the task's current committed Project id (p_default for Default/legacy tasks), for the
   * Project-lane task-stamp check at hand-over. A board may answer it here or through taskProjectId.
   */
  readonly projectId?: string | null
}

/** `workOwner`'s answer: the owning task, the binding's step (null without one) and the binding. */
export interface TaskWorkOwner {
  readonly taskId: string
  readonly stepId: string | null
  readonly bindingId: string
}

/** A task's call on one of its work sessions: the caller's task and step, and the worker on one target epoch. */
export interface TaskWorkTarget {
  /** The call gives the worker new work (a message or a redirect): refused `TASK_STOPPED` while its task is stopped. */
  readonly order?: boolean
  readonly taskId: string
  /** The binding's own step; absent or null for a binding without one. */
  readonly stepId?: string | null
  readonly targetId: TargetId
  readonly endpointEpoch: EndpointEpoch
  readonly sessionId: string
  /** As `TaskStartArgs.projectId`: a Project session's follow-up names its Project, checked before the binding read. */
  readonly projectId?: string
}

/** `TASK_WORK.refusal`: the board's code for a worker that is not the task's own. */
export type TaskWorkRefusal = 'WORK_SESSION_NOT_BOUND'

export type TaskPortWork = { readonly ok: true; readonly bindingId: string; readonly stepId: string | null } | TaskPortRefusal


// ------------------------------------------------------------------------- Project sessions (PS1)

/** Lowercase Project refusal codes (PROJECT_REFUSAL); board routes/guards return these for new callers. */
export type ProjectRefusalCode =
  | 'default-project' | 'project-deleting' | 'project-not-found' | 'project-name-taken'
  | 'project-session-unavailable' | 'project-archived' | 'project-not-owned'
  | 'task-not-in-project' | 'project-not-allowed' | 'project-create-main-only' | 'invalid-input'

/** Legacy uppercase board spellings accepted through PROJECT_REFUSAL.legacy (mapped to ProjectRefusalCode). */
export type LegacyProjectRefusalCode = 'DEFAULT_PROJECT' | 'PROJECT_DELETING' | 'PROJECT_NOT_FOUND' | 'PROJECT_NAME_TAKEN'

/**
 * The trusted scope a Project board write guard pins: a Project session's own projectId, or main's
 * Default root pinned to `p_default`. Main's session identity stores no root id; the board resolves
 * `p_default` to main's current session id at call time (a Clear may change it) and pins the guard
 * by `role: 'main'`.
 */
export type ProjectBoardGuard =
  | { readonly role: 'project'; readonly projectId: string }
  | { readonly role: 'main'; readonly projectId: 'p_default' }

/** One DSH content block of a Project's first brief message, passed to DSH unchanged. */
export type ProjectBriefBlock = TaskBriefBlock

/**
 * The immutable brief stored on the Project record (design §2.1) and sent once as the Project
 * session's first ordinary user message. `goal`, `criteria` and `background` are required nonblank
 * strings; `ownerWords` are host-extracted for that turn (never a tool argument) and `attachments`
 * only admitted owner attachments. `messageId` is PROJECT_BRIEF.messageIdPrefix + projectId.
 */
export interface ProjectBrief {
  readonly goal: string
  readonly criteria: string
  readonly background: string
  readonly ownerWords: readonly ProjectBriefBlock[]
  /** The line sent above `ownerWords`; absent in a brief stored before 2026-12-24, which is sent with the line of then. */
  readonly ownerWordsLine?: string
  readonly attachments?: readonly unknown[]
  readonly messageId: string
  readonly createdAt: number
}

/** Project session lifecycle status stored on the Project record. */
export type ProjectSessionStatus = 'starting' | 'active' | 'start-failed'
/** Single Project handoff record states (the record is committed atomically with the Project and brief). */
export type ProjectHandoffStateName = 'reserved' | 'bound' | 'queued' | 'admitted' | 'failed'

/** The single handoff record on a Project: request id, state and optional last failure code. */
export interface ProjectHandoffRecord {
  readonly requestId: string
  readonly state: ProjectHandoffStateName
  readonly lastError?: string
}

/**
 * The Project handoff record core reads from the held board port on every ensure/resume
 * (`FishballProjectSessionPort.projectHandoffState`). It must name the committed reserved Session
 * (`sessionId`), the Project status, the single handoff record and the brief's `messageId`; a record
 * that does not match the request is refused (fail closed) and never replaced.
 */
export interface ProjectHandoffState {
  readonly projectId?: string
  readonly sessionId: string | null
  readonly status: ProjectSessionStatus
  readonly handoff: ProjectHandoffRecord | null
  /**
   * Optional committed-binding marker: true once bindProjectSession succeeded. Post-bind failures
   * keep handoff.state at bound/queued/admitted (or set this true); `failed`/`start-failed` is only
   * a failure before binding, so a lost log after binding can never be recreated.
   */
  readonly bound?: boolean
  readonly messageId: string
  readonly brief?: ProjectBrief
}

/** Board-side standing of a Project's session (read-only; null for an unknown Project). */
export interface ProjectStanding {
  readonly projectId?: string
  readonly projectSessionId: string | null
  readonly status: ProjectSessionStatus
  readonly handoff: ProjectHandoffRecord | null
}

/** One entry of the board's Project tree/session mapping for the global asks frame (PS1 W10). */
export interface ProjectTreeEntry {
  readonly id: string
  readonly parent_project_id: string | null
  /** The Project's 1:1 Session id (reserved at creation, or bound/active); null for Default and a legacy unbound Project. */
  readonly projectSessionId: string | null
}

/**
 * The Project-session members the board port (`taskPort`) also provides (design §5.1, §8). All
 * reads are synchronous and side-effect-free; writes are the board's own atomic commits.
 * - `projectHandoffState`: committed record read before every handoff/resume; null for unknown Project.
 * - `bindProjectSession`: bind a Project's reserved Session id before the brief is delivered (idempotent
 *   for the same reserved pair; refuses another binding/foreign project).
 * - `projectBriefAdmitted`: settle the handoff after core verified the exact brief credential in the
 *   Session history (idempotent; repeat writes nothing).
 * - `projectSessionIdFor`/`projectIdForSession`/`projectStanding`: committed 1:1 binding lookups.
 * - `projects`: the committed Project tree with each Project's Session binding for the asks frame's
 *   viewer scope (PS1 W10); a board without it leaves the frame without Project mapping.
 */
/** The board port type a board implements: task-session and Project-session members together. */
export interface FishballBoardPort extends FishballTaskSessionPort, FishballProjectSessionPort {}

export interface FishballProjectSessionPort {
  /**
   * PS1-WORKER additive (optional): core holds work for a Project whose session does not run because its start failed or it
   * was never started. The board tells main once that it needs a start; it says nothing of what waits.
   */
  projectWaiting?(args: { readonly projectId: string }): Promise<{ readonly ok: true } | TaskPortRefusal>
  projectHandoffState(projectId: string): ProjectHandoffState | null | undefined
  bindProjectSession(args: { readonly projectId: string; readonly projectSessionId: string }): Promise<
    { readonly ok: true; readonly revision: number } | TaskPortRefusal
  >
  projectBriefAdmitted(args: { readonly projectId: string; readonly sessionId: string; readonly messageId: string }): Promise<
    { readonly ok: true; readonly settled: boolean } | TaskPortRefusal
  >
  projectSessionIdFor?(projectId: string): string | null
  projectIdForSession?(projectSessionId: string): string | null
  projectStanding?(projectId: string): ProjectStanding | null
  projects?(): readonly ProjectTreeEntry[] | null
}

/** Result of archiving/unarchiving the bound Project sessions of a Project subtree (design §6.2). */
export type ProjectArchiveResult =
  | { readonly ok: true; readonly projectId: string; readonly sessions: readonly string[] }
  | { readonly ok: false; readonly code: ProjectRefusalCode | (string & {}); readonly projectId: string }

/** Result of main's guarded coordinator message to a non-Default Project session (PROJECT_MESSAGE). */
export type ProjectMessageResult =
  | { readonly ok: true; readonly projectId: string; readonly sessionId: string; readonly state: 'queued' }
  | { readonly ok: false; readonly code: ProjectRefusalCode | (string & {}) }

/**
 * `fishballInstance.projectSessions` (PS1; board-only): the board's one capability over the core
 * Project-session foundation. `reserve` is pure and deterministic (same algorithm as task reserve
 * with the Project prefix); `ensure` is the reentrant fail-closed handoff under the committed
 * reserved id and brief; `standing`/`archived` read the committed binding and DSH's
 * `archivedSessionIds`; `archive`/`unarchive` act only on the given non-Default Project sessions
 * (Default refuses `default-project`), of an active Project or one whose start failed after binding; `message` is main's guarded communication to a non-Default
 * Project session (exact source `fishball-project-message`, never a board write).
 */
export interface FishballProjectSessions {
  reserve(request: { readonly requestId: string; readonly position: number }): { readonly sessionId: string }
  ensure(request: {
    readonly projectId: string
    readonly sessionId: string
    readonly requestId: string
    readonly position: number
    readonly brief: readonly ProjectBriefBlock[]
  }): Promise<{ readonly sessionId: string; readonly admitted: boolean; readonly state: 'admitted' | 'queued' }>
  /** `skipLost` (Project deletion): leave out a failed start's session DSH does not know, instead of `archive-failed`. */
  archive(request: { readonly projectId: string; readonly projectSessionIds: readonly string[]; readonly skipLost?: boolean }): Promise<ProjectArchiveResult>
  unarchive(request: { readonly projectId: string; readonly projectSessionIds: readonly string[]; readonly instruction?: string }): Promise<ProjectArchiveResult>
  standing(projectId: string): ProjectStanding | null
  archived(projectId: string): boolean
  message(request: { readonly projectId: string; readonly text: string }): Promise<ProjectMessageResult>
  /** What the owner and this Project (`p_default`: main) said to each other, oldest first. Read from the log alone, archived or not. */
  conversation(projectId: string): Promise<readonly VisibleMessage[]>
}

/** One text the owner's conversation page shows as a bubble: the owner's own words or the session's reply. */
export interface VisibleMessage {
  /** The log's sequence number of the event that carries the text. */
  readonly seq: number
  /** Epoch milliseconds. */
  readonly at: number
  readonly speaker: 'owner' | 'project'
  readonly text: string
}

/**
 * Exact source of main's coordinator message to a Project session (design §3.2, Q4): coordinator
 * input, never owner input, never extracted as owner words and never reportable as an owner message.
 */
export interface ProjectMessageSource {
  readonly kind: 'fishball-project-message'
  readonly projectId: string
  readonly fromSessionId: string
}

/** Card issuer fields for a Project-issued card: its Project and issuing Project session, no taskId. */
export interface ProjectCardIssuer {
  readonly sessionId: string
  readonly projectId: string
}

/**
 * Viewer scope of a Fishball card deck (design §4, Q10): main sees and answers all cards; a Project
 * conversation sees and answers only its own Project and descendant Projects' cards.
 */
export type ProjectCardViewerScope =
  | { readonly kind: 'all' }
  | { readonly kind: 'subtree'; readonly projectId: string; readonly projectIds: readonly string[] }

/** A Project-issued card's project binding, stored with the issuer at issue. */
export interface ProjectCardBinding {
  readonly projectId: string
  readonly approvalProof: false
}

// ------------------------------------------------------------------------- the wake queue

/** `fishball-shared/wake-source` `WAKE_CLASS`: ordinary restarts the delay, immediate (0 s) ends it, context never wakes. */
export type WakeClass = 'ordinary' | 'immediate' | 'context'
/** `WAKE_ORIGIN`: derived by core from the trusted source, never named by a caller. */
export type WakeOrigin = 'connector' | 'board' | 'pending-request' | 'schedule' | 'heartbeat' | 'owner' | 'channel'
  | 'plugin' | 'card-answer' | 'deck-close'
/** `TURN_OUTCOME`: only `completed` is a completed turn (Stop, teardown and other ends are not). */
export type TurnOutcome = 'completed' | 'stopped' | 'teardown' | 'interrupted'
/** `WAKE_REFUSAL`: the `code` of an `enqueueWake` rejection. */
export type WakeRefusal = 'wake-invalid' | 'wake-conflict' | 'wake-closed' | 'wake-unavailable'
/** The further codes of `enqueueWake({taskId, key})`: a granted task that does not exist, or is done or dropped. */
export type TaskWakeRefusal = WakeRefusal | 'not-found' | 'TASK_CLOSED'

type WakeJson = null | boolean | number | string | readonly WakeJson[] | { readonly [key: string]: WakeJson }
/** Durable detail a source needs to render and settle its item; resolvable until settlement. */
export type WakePayloadRef = { readonly [field: string]: WakeJson }

/**
 * One occurrence an extension enqueues (ARCH "Input contract"). Identity is `(origin's source, key)`.
 * - `source`: the producer's id (its plugin id); core derives the origin (`originOfProducer`) and
 *   refuses an origin whose rule is not `extension`;
 * - `key`: a stable occurrence key, unique within the source: never the text or a timestamp alone.
 *   The same identity again with the same occurrence is an idempotent success; with a different
 *   `wake`, `summary` or `payloadRef` it is refused `wake-conflict`;
 * - `wake`: false for non-waking context (D2); the origin decides the class (`wakeClassOf`);
 * - `summary`: the model-facing text or a safe caption;
 * - `payloadRef`: the durable detail to render and settle it.
 * No message id, priority, clock, delay, idle hint, owner identity or guard bypass is accepted.
 */
export interface WakeEventInput {
  readonly source: string
  readonly key: string
  readonly wake: boolean
  readonly summary: string
  readonly payloadRef?: WakePayloadRef
}

/** A plugin's news for one task, granted by the operator (README "Waking one task"): `key` is 1-128 characters of A-Z a-z 0-9 . _ : -. */
export interface TaskWakeInput {
  readonly taskId: string
  readonly key: string
}

/** What core's own producers and trusted adapters enqueue through the injected port: the origin is theirs to state. */
export interface CoreWakeInput extends WakeEventInput {
  readonly origin: WakeOrigin
}

/**
 * One item of the composite `fishball-wake` message source (`WAKE_SOURCE`), as stored and as
 * `decodeWakeSource` returns it. `legacy`: decoded from a pre-queue message (`class` then null).
 * `blocks`: its half-open range `[start, end)` of the message's content blocks.
 */
export interface WakeItem {
  readonly seq: number
  readonly origin: WakeOrigin
  readonly class: WakeClass | null
  readonly source: string
  readonly key: string
  readonly legacy: boolean
  readonly ref?: WakePayloadRef
  readonly blocks?: readonly [start: number, end: number]
}

/** The composite message's `source`: items in `seq` order. */
export interface WakeMessageSource {
  readonly kind: 'fishball-wake'
  readonly version: 1
  readonly items: readonly WakeItem[]
}

/**
 * The fact core publishes once per ended turn of the current manager session (ARCH "Board
 * repeats"): no idle state and no scheduling hint. `seq` is the `turn/end` event's sequence;
 * `startedAtMs` is null when core bound mid-turn. `admitted`: every item the turn admitted, decoded
 * (`isWorkItem` tells work).
 */
export interface ManagerTurnEnd {
  readonly sessionId: string
  readonly turn: number
  readonly seq: number
  readonly startedAtMs: number | null
  readonly endedAtMs: number
  readonly outcome: TurnOutcome
  /** PS1-WORKER additive: DSH's error code of a turn that ended with an error, when it is a plain code word; never its message. */
  readonly errorCode?: string
  /** PS1-WORKER additive: true when the turn ended in an error of its own (not a stop, a cancel or a teardown). */
  readonly error?: true
  readonly admitted: readonly WakeItem[]
}

/**
 * The wake members of `fishballInstance.manager`, and its session notice (the X10 surface is otherwise not restated).
 * - `enqueueWake`: resolves once every given occurrence is durably recorded (an idempotent replay
 *   included), never "activated", "delivered" or "seen". An array is recorded in one storage update,
 *   all or none, in its order. Rejects with a `WakeRefusal` `code`; after an uncertain failure,
 *   retry the same keys. A key starting with `fishball-task-wake:` is core's own and refused.
 * - `enqueueWake({taskId, key})` (additive in v2; an older core refuses it `wake-invalid`): one `TaskWakeInput`, never in an array.
 *   Resolves once recorded or already known; rejects with a `TaskWakeRefusal` `code` (each explained in the README).
 * - `onTurnEnd`: calls `listener` off the event-publication stack for every turn end of the current
 *   manager session, while subscribed. Facts are not replayed across a restart; a listener must be
 *   idempotent by `(sessionId, seq)`. Returns the unsubscribe.
 * - `onSessionChange` (additive in v2): calls `listener` with what `manager.sessionId()` now answers: main's id once
 *   main is attached (after every `registerSetup` callback), `undefined` when a clear replaces it. The value held at
 *   subscription is not reported. Core closing is not reported, nor is the host disposing main's Agent until main is
 *   opened again (`undefined`, then the id). Returns the unsubscribe. Refused `closed` once core has closed. Absent on
 *   an older core: skip it.
 */
export interface FishballWakeManager {
  enqueueWake(events: WakeEventInput | readonly WakeEventInput[]): Promise<void>
  enqueueWake(event: TaskWakeInput): Promise<void>
  onTurnEnd(listener: (fact: ManagerTurnEnd) => void): () => void
  onSessionChange?(listener: (sessionId: string | undefined) => void): () => void
}

/**
 * The owner-input member of `fishballInstance.manager` (T04; the task board stores it per created task, T05).
 * - `ownerInputBlocks`: the content blocks of the last owner input admitted in `turn` of `session` (a typed owner
 *   prompt or an admitted card answer, in their original order), or `[]` when that turn had none; never an
 *   earlier turn's. The session and turn come from the host, never from tool arguments. Session read errors reject.
 */
export interface FishballOwnerInput {
  ownerInputBlocks(session: { readonly id: string; readonly inheritedEventCount: number; readEvents(fromSeq?: number): Promise<readonly unknown[]> }, turn: number): Promise<readonly unknown[]>
}

/**
 * One task question and answer main learned silently (C05, DESIGN §41.2 Q8): `recordSeq` is the main log's durable
 * record written when the task's round was sent, `nativeSeq` the native user message it became before main's next
 * natural model request (null until then). `title` is the card's title at the send, null when the board gave none.
 */
export interface TaskAnswerCopy {
  readonly copyId: string
  readonly taskId: string
  readonly title: string | null
  readonly question: string
  readonly selected: readonly string[]
  readonly custom?: string
  readonly recordSeq: number
  readonly nativeSeq: number | null
}

/**
 * The silent-history member of `fishballInstance.manager` (C05).
 * - `answerCopies`: every task question and answer copied into `session`'s log, one item per copy in record order,
 *   its record and its native message merged. Reads only; session read errors reject.
 */
export interface FishballAnswerCopies {
  answerCopies(session: { readonly id: string; readonly inheritedEventCount: number; readEvents(fromSeq?: number): Promise<readonly unknown[]> }): Promise<readonly TaskAnswerCopy[]>
}

/**
 * The services as DSH declares its own: members of the cordis `Context`, injected by name.
 * `fishballInstance` is provided by core's app row (Node). A missing core must never fail
 * a plugin's load (R-FB-06), so a plugin looks it up at runtime (`ctx.get(name)` or a
 * `ctx.inject([name], …)` sub-scope) and does not list them in its own `inject`: Cordis treats a
 * trailing `?` literally on both SDKs. Resolving this augmentation needs
 * `@deepseek-ai/cordis` (a DSH peer) in the reader's types.
 */
declare module '@deepseek-ai/cordis' {
  interface Context {
    fishballInstance: FishballInstance
  }
}
