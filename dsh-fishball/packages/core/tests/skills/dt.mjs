/** Independent caller, mutation, recovery and bypass decisions (private-skills §5). */
import { skCases } from './fixtures.mjs'
import * as S from './scenarios.mjs'

// DT-SK-01 — caller x route. Conditions: caller (singleton manager / worker / nested dispatch from a
// worker) and route (dedicated skill tool / ordinary write-edit-shell).
const DT_CALLER = [
  ['SK-DT-01-R5', 'a dispatch nested inside a worker turn that names the dedicated operation: refused; identity comes from the live receiving agent, not from names or model-supplied flags.'],
]

// DT-SK-02 — operation x target state x input validity. Valid name and document unless stated.
const DT_OPERATION = [
  ['SK-DT-02-R5', 'update + absent + valid: not-found (Q5); nothing created.'],
  ['SK-DT-02-R6', 'update + present + invalid document: validation error; the old version is byte-identical.'],
  ['SK-DT-02-R8', 'remove + absent: not-found (Q5); nothing changed.'],
  ['SK-DT-02-R9', 'read + present: the current complete document; no write.'],
]

// DT-SK-03 — commit x refresh x delivery. Conditions: commit (no / yes), refresh (n/a / ok / failed),
// result delivery (delivered / cancelled).
const DT_OUTCOME = [
  ['SK-DT-03-R4', 'commit + any refresh + cancelled delivery: the committed state is kept (no silent rollback), and a later list/read/reload reports it as committed.'],
  ['SK-DT-03-R5', 'commit + refresh failed, then an explicit reload: the reload succeeds and the catalog shows the committed state; a retried create reports a conflict, not a duplicate.'],
]

// DT-SK-04 — safety for bypass-produced states (Q1/Q2: "it is what it is" except these safety rules).
const DT_BYPASS = [
  ['SK-DT-04-R1', 'SKILL.md is a symlink escaping the root: list/read/load refuse before reading the target; update/remove never write through it; the target is byte-identical.'],
  ['SK-DT-04-R2', 'the <name> directory is a symlink escaping the root: same as R1; remove never deletes the target\'s contents.'],
  ['SK-DT-04-R4', '<name>/ holds extra files besides SKILL.md and is removed: nothing outside <root>/<name>/ is touched (Q2); what happens to the extras is unspecified.'],
  ['SK-DT-04-R5', 'a hand-corrupted, name-mismatched, non-regular or hardlinked SKILL.md: the manager and tool stay usable, other skills still list and load, nothing outside is written; the entry\'s own result is unspecified.'],
]

const SCENARIOS = {
  'SK-DT-01-R5': S.nonManagerRefused,
  'SK-DT-02-R5': S.mutateAbsentNotFound,
  'SK-DT-02-R6': S.updateInvalidKeepsOld,
  'SK-DT-02-R8': S.mutateAbsentNotFound,
  'SK-DT-02-R9': S.readCurrent,
  'SK-DT-03-R4': S.cancellationTruthful,
  'SK-DT-03-R5': S.refreshFailure,
  'SK-DT-04-R1': S.escapingSymlink('file'),
  'SK-DT-04-R2': S.all(S.escapingSymlink('dir'), S.removeWithExtras),
  'SK-DT-04-R4': S.removeWithExtras,
  'SK-DT-04-R5': S.bypassShapesSafe,
}

export function registerSkillDtCases() {
  skCases([...DT_CALLER, ...DT_OPERATION, ...DT_OUTCOME, ...DT_BYPASS], SCENARIOS)
}
