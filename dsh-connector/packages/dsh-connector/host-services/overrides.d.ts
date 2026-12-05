/**
 * `dshConnectorToolOverrides`: a plugin wraps or replaces the body of one of the connector's
 * built-in (K1 core) tools (the owner's decision, 方案 B: any built-in tool, not only
 * session_start). Provided by dsh-connector (src/overrides). Types only; the rules are
 * docs/design/connector-tool-override/README.md at the repository root.
 *
 * The MCP contract does not change: names and schemas stay K1's, the input checks run before any
 * hook, and every answer a hook produces must fit the tool's K1 output schema.
 */
import type { Dispose } from './index.js'

/** A tool's structured answer: what the MCP result's `structuredContent` carries. */
export type ToolAnswer =
  | ({ readonly ok: true } & Readonly<Record<string, unknown>>)
  | ({ readonly ok: false; readonly code: string; readonly message?: string } & Readonly<Record<string, unknown>>)

export interface OverrideCall {
  /** The K1 core tool name. */
  readonly tool: string
  /** A copy of the arguments as they stand at this hook. */
  readonly args: Readonly<Record<string, unknown>>
  /** The calling principal, as a contributed tool sees it. */
  readonly principal: { readonly key: string; readonly name: string | null }
  /** Aborts on the hook timeout and on the client's cancel. */
  readonly signal: AbortSignal
}

/** session_start's `afterManaged` stage: after the session is managed, before its first message. */
export interface AfterManagedStage {
  readonly sessionId: string
  readonly managed: boolean
}

interface OverrideBase {
  /** A K1 core tool name (`session_start`, `session_read`, …); contributed tools cannot be overridden. */
  readonly tool: string
  /** The inner points the tool's body offers; only session_start offers one, `afterManaged`. */
  readonly stages?: { readonly afterManaged?: (input: AfterManagedStage, call: OverrideCall) => unknown }
  /** `open` (default): a failing hook is skipped. `closed`: the call answers `operation-failed`. Stage failures never block. */
  readonly failure?: 'open' | 'closed'
}

export interface WrapOverride extends OverrideBase {
  /** New arguments (checked again against the tool's input schema and payload rules), or undefined to keep them. */
  readonly before?: (args: Readonly<Record<string, unknown>>, call: OverrideCall) => unknown
  /** A new answer (checked against the tool's output schema), or undefined to keep it. */
  readonly after?: (answer: ToolAnswer, call: OverrideCall) => unknown
  readonly replace?: undefined
}

export interface ReplaceOverride extends OverrideBase {
  /**
   * The body in place of the built-in. `next(args?)` runs the built-in once (a second call fails
   * the replacement). Only the first enabled replacement of a tool, in namespace order, runs.
   */
  readonly replace: (args: Readonly<Record<string, unknown>>, call: OverrideCall, next: (args?: Readonly<Record<string, unknown>>) => Promise<ToolAnswer>) => unknown
  readonly before?: undefined
  readonly after?: undefined
}

export type ToolOverride = WrapOverride | ReplaceOverride

export type OverrideRefusalCode = 'override-invalid' | 'override-exists' | 'contributor-unidentified' | 'registry-closed'

export interface DshConnectorToolOverrides {
  readonly apiVersion: 1
  /**
   * One override per plugin and tool, id `<plugin namespace>:<tool>`. It ends with the disposer,
   * with the fiber that registered it, or with the connector. The owner can switch it off in the
   * connector's settings (`disabledOverrides`).
   * @throws an error whose `code` is an OverrideRefusalCode
   */
  override(definition: ToolOverride): Dispose
}
