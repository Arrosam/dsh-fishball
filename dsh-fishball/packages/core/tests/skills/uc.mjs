/**
 * T-SK Use Cases (written first): Fishball's private Skills, UC-25–28 plus lifecycle and
 * no-user-UI stories. Requirements: S1–S8, SK-SEAM decisions 1–4, Fishball answers Q1–Q6
 * (docs/test-design/private-skills.md). Every case runs against the SK implementation (owner SK)
 * through scenarios.mjs, on the current DSH. The two old `todo` ids whose oracle was a live
 * manager→worker delivery (SK-UC-25-M, SK-UC-25-E2) are not registered (README.md).
 */
import { skCases } from './fixtures.mjs'
import * as S from './scenarios.mjs'

const USE_CASES = [
  // UC-25 — Fishball applies its experience to a worker's task (S1/S2/S6/S7).
  ['SK-UC-25-A1', 'A skill exists only in main ~/.dsh/skills. Fishball\'s list and load do not return it, and the tool reports not-found. Nothing is copied or imported into the child.'],
  ['SK-UC-25-A2', 'A worker has its own same-named skill. Fishball\'s handoff message carries Fishball\'s private body, the worker\'s own skill file and catalog are unchanged, and the private skill never appears in the worker\'s catalog.'],
  ['SK-UC-25-E1', 'Fishball loads a name it does not have. The tool returns the real not-found outcome, Fishball keeps working and the worker gains no library access.'],
  // UC-26 — Fishball saves a useful pattern without interrupting Samuel (S1/S3–S8).
  ['SK-UC-26-M', 'Fishball decides on its own to create a valid skill. No approval or review card appears. Exactly one complete native document lands at <child home>/skills/<name>/SKILL.md, and the following list, read and load show it with no restart.'],
  // UC-27 — Samuel changes a rule and Fishball revises its experience (S2/S3/S4/S7/S8).
  ['SK-UC-27-M', 'Fishball updates an existing skill with a complete new version. The next load returns the new body, while text already in Fishball\'s or a worker\'s conversation is not rewritten.'],
  ['SK-UC-27-A2', 'Fishball creates a name that already exists. The result is an explicit conflict, the existing document is byte-identical, and no silent overwrite or merge happens.'],
  ['SK-UC-27-E1', 'Fishball removes an existing skill. Later loads and lists do not resolve it, and already-delivered text stays where it is.'],
  // UC-28 — a skill write fails without damaging the library (S4–S8).
  ['SK-UC-28-M', 'An update hits a filesystem fault before commit. The clear error names the update and says nothing was committed. The previous complete version stays loadable and byte-identical, and no approval flow appears.'],
  ['SK-UC-28-A1', 'A create hits a fault before commit. No loadable partial skill exists, native discovery finds no new skill, and a later create of the same name is not blocked by a leftover.'],
  ['SK-UC-28-A2', 'A write commits but the catalog refresh fails. The tool returns a distinct committed-but-not-refreshed outcome, an explicit reload then succeeds and shows the new state, and a retried create gets a conflict, not a duplicate.'],
  ['SK-UC-28-A3', 'A call is cancelled. Before commit, the prior state remains and the result says not committed. After commit, the committed state remains and is reported as committed, never as "aborted, nothing written".'],
  ['SK-UC-28-E1', 'Fishball tries an ordinary write, edit or shell command on the skills folder. It is still denied by read-only, with no approval offered, and the dedicated tool remains the only write path.'],
  ['SK-UC-28-E2', 'Two concurrent Fishball creates or updates target one name. Both settle; the final SKILL.md equals exactly one caller\'s complete document, never torn or mixed; each caller\'s result truthfully matches what happened to its write.'],
  // Lifecycle: the library is Fishball's own and survives restarts (S1/S7, SK-SEAM decision 2).
  ['SK-UC-LIFE-M', 'After the child restarts or the manager resumes, the dedicated tool is available again to the singleton manager only, and earlier committed skills list and load unchanged.'],
  // No user UI obligation (S3/S8, SK-SEAM decision 3).
]

const SCENARIOS = {
  'SK-UC-25-A1': S.mainHomeExcluded,
  'SK-UC-25-A2': S.workerOwnSameName,
  'SK-UC-25-E1': S.absentNotFound,
  'SK-UC-26-M': S.createPublishes,
  'SK-UC-27-M': S.updatePublishes,
  'SK-UC-27-A2': S.createConflict,
  'SK-UC-27-E1': S.removeLeavesOthers,
  'SK-UC-28-M': S.updatePreCommitFault,
  'SK-UC-28-A1': S.createPreCommitFault,
  'SK-UC-28-A2': S.refreshFailure,
  'SK-UC-28-A3': S.cancellationTruthful,
  'SK-UC-28-E1': S.ordinaryRouteDenied,
  'SK-UC-28-E2': S.concurrencyOneWinner,
  'SK-UC-LIFE-M': S.restartKeepsLibrary,
}

export function registerSkillUcCases() {
  skCases(USE_CASES, SCENARIOS)
}
