/** Library, catalogue and manager transitions not already witnessed by the end-to-end skill cases. */
import { skCases } from './fixtures.mjs'
import * as S from './scenarios.mjs'

// ST-09 — Absent → Committed → Visible → (restart) Visible → Updated → Visible(new) → Removed → Absent.
const ST_09 = [
  ['SK-ST-09-T5', 'Absent (after remove) → create of the same name: allowed, and loads the newly created body, not the removed one.'],
]

// ST-10 — Valid(old) → Attempt → {PreCommitFailure → Valid(old)} | {Committed → RefreshFailed → Reload → Valid(new)}.
const ST_10 = [
  ['SK-ST-10-T4', 'RefreshFailed → explicit reload succeeds: Valid(new); list and load show the new version.'],
  ['SK-ST-10-T5', 'RefreshFailed → reload fails again: still RefreshFailed, reported truthfully; the file is unchanged; a later successful reload still converges.'],
]

// ST-SK-11 — catalog visibility (decision 3): Stale → invalidate → Fresh-on-next-call.
const ST_CATALOG = [
  ['SK-ST-11-T1', 'After a successful mutation, the next list and load and the next model step\'s catalog reflect it; no restart or watcher is required.'],
  ['SK-ST-11-T3', 'The host watcher is off: a bypass edit is not promised to appear until an explicit reload (Q1, "it is what it is"); after reload, the bypass safety rules still apply.'],
  ['SK-ST-11-T4', 'An in-flight model request keeps its inputs; invalidation schedules no wake or turn.'],
  ['SK-ST-11-T6', 'An incomplete discovery (rc.5 none published; rc.1 partial with a warning) is never reported as a successful reload.'],
]

// ST-SK-12 — manager lifecycle (decision 2): Unregistered → Registered(manager) → Disposed → Registered(new generation).
const ST_MANAGER = [
  ['SK-ST-12-T2', 'Manager disposal: the registration is released; a stale-generation call cannot list or mutate.'],
  ['SK-ST-12-T3', 'Resume or a new generation: registration happens again exactly once, with no duplicate provider or tool, and earlier skills stay visible.'],
  ['SK-ST-12-T4', 'Throughout, no worker composition, standing preset or main DSH gains the provider or the tool.'],
]

const SCENARIOS = {
  'SK-ST-09-T5': S.recreateAfterRemove,
  'SK-ST-10-T4': S.refreshFailure,
  'SK-ST-10-T5': S.refreshFailure,
  'SK-ST-11-T1': S.nextCallFresh,
  'SK-ST-11-T3': S.watcherOffBypass,
  'SK-ST-11-T4': S.noWakeOnInvalidate,
  'SK-ST-11-T6': S.incompleteNeverSuccess,
  'SK-ST-12-T2': S.disposalFences,
  'SK-ST-12-T3': S.restartKeepsLibrary,
  // Core's half: no worker, standing preset or global (main) view gains the provider or the tools.
  // The other half (the hosted child's overlay leaving <child home>/skills out of the stock provider
  // rows) was dsh-instance's launchOverlay, which left this repository (6b7c53bf): retired.
  'SK-ST-12-T4': S.workerIsolated,
}

export function registerSkillStCases() {
  skCases([...ST_09, ...ST_10, ...ST_CATALOG, ...ST_MANAGER], SCENARIOS)
}
