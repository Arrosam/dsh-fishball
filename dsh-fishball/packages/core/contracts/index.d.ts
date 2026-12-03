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
import type { FishballTargetBound } from './targets.js'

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
    }[]
    /** Called after durable manager admission. Must fence by card identity and tolerate replay. */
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
