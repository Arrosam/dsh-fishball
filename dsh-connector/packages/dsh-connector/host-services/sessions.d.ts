/**
 * `dshConnectorSessions`: what a main-DSH plugin needs to act for the agent that manages a session
 * (the user, 2026-11-20, for dsh-connector-watchdog: a generic connector feature instead of a
 * Watchdog hook; watchdog-project-notes.md §4). Provided by dsh-connector (src/wire/domain.js).
 * Types only. dsh-connector-watchdog itself was removed (owner decision, PS1-ADVISOR, 2026-12-22): the
 * service stays as a generic extension point, with no bundled consumer.
 *
 * Planned, not provided yet (the user's order, 2026-11-20: delegates first, then Watchdog, then
 * this): `backends`, hosted session backends (a Claude Code or Codex subagent run as a managed-only
 * session, read-only in the user's sidebar, reachable only through its manager), whose permission
 * requests enter the same delegate → grant → offer path as a DSH session's.
 */
import type { Dispose } from './index.js'

/** The K1 descriptor of a permission request, as the manager's `permission` offer would carry it. */
export interface DelegatedDescriptor {
  readonly approvalId: string
  readonly offerId: string
  readonly kind: 'approval'
  readonly prompt: string
  readonly title: string
  readonly at: number
  readonly toolName: string
  readonly callId: string | null
  readonly reason: string
  readonly arguments: string
  readonly argumentsStatus: 'complete' | 'truncated' | 'unavailable'
}

export interface DelegatedRequest {
  /** The root session the request belongs to (a subagent asks for its root). */
  readonly sessionId: string
  readonly descriptor: DelegatedDescriptor
}

/**
 * - `allow` / `reject`: decides this one call (never a standing grant); `reason` must be non-empty.
 *   A reject's reason is what the session's agent reads. The manager gets `settlement {by: 'delegate',
 *   delegate: {name, toolName, reason}}`.
 * - `pass`: the request goes on to the manager; its offer carries `delegate {name, outcome: 'passed',
 *   reason?}` (the optional reason, trimmed, when non-empty).
 * A throw or any other answer also goes on to the manager, as `delegate {name, outcome: 'failed',
 * reason}`: the thrown error's `code` (else its `name`), or `invalid-verdict`. It is logged; there
 * is no other failure state.
 */
export type DelegateVerdict =
  | { readonly verdict: 'allow' | 'reject'; readonly reason: string }
  | { readonly verdict: 'pass'; readonly reason?: string }

export interface PermissionDelegate {
  /** [a-z][a-z0-9-]{0,47}, unique; shown to the manager in the settlement. */
  readonly name: string
  /** Synchronous: whether this delegate decides the root session's permission requests now. */
  claims(sessionId: string): boolean
  /**
   * Asked after the connector's standing-grant check and before any offer, for managed sessions
   * only. The first registered delegate that claims the session is the only one asked. `signal`
   * aborts when the call ends (Stop, the turn ended); the call is then cancelled whatever is answered.
   * Questions and plan reviews never reach a delegate.
   */
  decide(request: DelegatedRequest, options: { readonly signal?: AbortSignal }): Promise<DelegateVerdict>
}

export interface SessionReadMessage {
  readonly seq: number
  readonly role: 'user' | 'assistant' | 'principal' | 'agent' | 'context'
  readonly author: string
  readonly text: string
}

/** session_start's arguments (K1 `TOOLS` session_start `inputSchema`; `startInput` is that schema). */
export interface SessionStartArgs {
  readonly folder: string
  readonly title: string
  readonly message: string
  readonly attachments: readonly string[]
  readonly model?: string
  readonly reasoningEffort?: string
  /** A usable DSH preset id (presets_list); omitted: DSH's default. An unknown or unusable id is `invalid-arguments`. */
  readonly preset?: string
}

/**
 * session_start's answer: its K1 success fields, or a K1 refusal code. An `invalid-arguments`
 * refusal carries `message`, naming each missing or invalid field and what it expects, in the
 * `session_start` tool's words; the other codes (`limit-exceeded`, …) name their bound and carry none.
 */
export type SessionStartResult =
  | { readonly ok: true; readonly sessionId: string; readonly managed: boolean; readonly running: boolean; readonly titleError?: string; readonly workspaceError?: string }
  | { readonly ok: false; readonly code: string; readonly message?: string }

export interface DshConnectorSessions {
  readonly apiVersion: 1
  readonly delegates: {
    /** Throws for an invalid definition, a taken name, or a closing connector. */
    register(delegate: PermissionDelegate): Dispose
  }
  /** The root session a session belongs to (itself unless it is a subagent's). */
  rootOf(sessionId: string): string
  /** The principal key managing the session's root, or undefined when nobody manages it. */
  managerOf(sessionId: string): string | undefined
  /** `session_read`'s bounded read (newest messages kept, the connector's caps apply). */
  read(input: { sessionId: string; maxMessages: number; maxBytes: number }): Promise<{ messages: readonly SessionReadMessage[]; truncated: boolean }>
  /**
   * The Stop button: ends the running turn, if any. The session still takes messages afterwards.
   * With a non-empty `reason` the turn is cancelled with DSH's `{kind: 'hook', reason}` cause
   * instead of the user's, so the manager's `turn-finished` reads `stop {kind: 'aborted', message:
   * 'the turn was cancelled (hook: <reason>)'}` and tells this plugin's stop from the user's.
   */
  stop(input: { sessionId: string; reason?: string }): Promise<void>
  /** session_start's K1 input schema, for a plugin tool that takes the same arguments. Frozen. */
  readonly startInput: Readonly<Record<string, unknown>>
  /**
   * session_start's K1 success schema without `ok` (the contributed tool's data schema; the
   * connector adds `ok`), for a plugin tool that answers what session_start answers. Frozen.
   */
  readonly startOutput: Readonly<Record<string, unknown>>
  /** session_start's K1 description, for a plugin tool that extends it. */
  readonly startDescription: string
  /**
   * `session_start` for `principalKey` (the principal a contributed tool's call came from): the
   * same schema check, payload rules and start, and the new session is managed by that principal.
   * `afterManaged(sessionId, managed)` is awaited after the session is managed and before its first
   * message is sent, so whatever the plugin sets up there (such as a delegate's claim)
   * holds from the session's first turn (the user, 2026-11-21). A throw from it is logged and the
   * start still answers. Refusals are K1 codes (`invalid-arguments`, `limit-exceeded`, …).
   * The session gets the native start's tracked-work assignment, so `session_read`'s `checkTurn`
   * holds for it. This is not a tool call, so a shadow of `session_start` (overrides.d.ts) never
   * runs here: a shadow may call it without recursion.
   */
  start(input: {
    principalKey: string
    args: SessionStartArgs
    afterManaged?: (sessionId: string, managed: boolean) => Promise<void>
  }): Promise<SessionStartResult>
}
