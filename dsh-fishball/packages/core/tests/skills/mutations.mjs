/**
 * Mutations and their outcomes: create, update and remove publishing with no restart (S3/S4/S8),
 * conflicts and not-found (Q5), pre-commit faults, refresh failure and recovery, cancellation and
 * concurrency (DT-SK-03, ST-10). Rows: [ids, oracle, scenario] (SkillsCaseHelper).
 */
import * as S from './scenarios.mjs'

export const MUTATIONS = Object.freeze([
  // Publishing (UC-26/27, ST-09).
  [['SK-UC-26-M'], 'Fishball decides on its own to create a valid skill. No approval or review card appears. Exactly one complete native document lands at <child home>/skills/<name>/SKILL.md, and the following list, read and load show it with no restart.', S.createPublishes],
  [['SK-UC-27-M'], 'Fishball updates an existing skill with a complete new version. The next load returns the new body, while text already in Fishball\'s or a worker\'s conversation is not rewritten.', S.updatePublishes],
  [['SK-UC-27-E1', 'SK-BVA-C-03'], 'A library with 2 skills: removing one leaves exactly the other, byte-identical; later loads and lists do not resolve the removed one, and already-delivered text stays where it is.', S.removeLeavesOthers],
  [['SK-ST-09-T5'], 'Absent (after remove) → create of the same name: allowed, and loads the newly created body, not the removed one.', S.recreateAfterRemove],
  // Conflicts and absent targets (Q5, DT-SK-02).
  [['SK-UC-27-A2'], 'Fishball creates a name that already exists. The result is an explicit conflict, the existing document is byte-identical, and no silent overwrite or merge happens.', S.createConflict],
  [['SK-DT-02-R5', 'SK-DT-02-R8'], 'update or remove + absent: not-found (Q5); nothing created or changed.', S.mutateAbsentNotFound],
  // Faults before commit (UC-28, ST-10).
  [['SK-UC-28-M'], 'An update hits a filesystem fault before commit. The clear error names the update and says nothing was committed. The previous complete version stays loadable and byte-identical, and no approval flow appears.', S.updatePreCommitFault],
  [['SK-UC-28-A1'], 'A create hits a fault before commit. No loadable partial skill exists, native discovery finds no new skill, and a later create of the same name is not blocked by a leftover.', S.createPreCommitFault],
  // Refresh failure and recovery: one trajectory through RefreshFailed, a failing reload and a recovering one.
  [['SK-UC-28-A2', 'SK-DT-03-R5', 'SK-ST-10-T4', 'SK-ST-10-T5'], 'A write commits but the catalog refresh fails: a distinct committed-but-not-refreshed outcome. A reload that fails again stays RefreshFailed, reported truthfully, with the file unchanged; an explicit reload after recovery succeeds and shows the new state, and a retried create gets a conflict, not a duplicate.', S.refreshFailure],
  [['SK-ST-11-T6'], 'An incomplete discovery (rc.5 none published; rc.1 partial with a warning) is never reported as a successful reload.', S.incompleteNeverSuccess],
  // Cancellation and concurrency.
  [['SK-UC-28-A3', 'SK-DT-03-R4'], 'A call is cancelled at every step. Before commit, the prior state remains and the result says not committed. After commit, the committed state is kept (no silent rollback) and reported as committed by the result and by a later read, never as "aborted, nothing written".', S.cancellationTruthful],
  [['SK-UC-28-E2'], 'Two concurrent Fishball creates or updates target one name. Both settle; the final SKILL.md equals exactly one caller\'s complete document, never torn or mixed; each caller\'s result truthfully matches what happened to its write.', S.concurrencyOneWinner],
])
