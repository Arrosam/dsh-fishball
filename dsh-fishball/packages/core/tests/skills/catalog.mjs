/**
 * Catalog and isolation: who sees the private library and its tools (manager only, never a worker,
 * main home or the global view), the handoff material the manager reads, catalog freshness and the
 * manager lifecycle. Rows: [ids, oracle, scenario] (SkillsCaseHelper).
 */
import * as S from './scenarios.mjs'

export const CATALOG = Object.freeze([
  // Visibility and callers (S1/S2/S7, DT-SK-01).
  [['SK-EP-19-01', 'SK-UC-28-E1'], 'Fishball\'s own private skill lists, reads and loads, while an ordinary write, edit or shell command on the skills folder is still denied by read-only with no approval offered; the dedicated tool remains the only write path.', S.ordinaryRouteDenied],
  [['SK-UC-25-A1', 'SK-EP-19-02'], 'Main-home sources (~/.dsh/skills, ~/.agents/skills, main project .dsh/skills and .agents/skills, main customSkillDirs), each holding a uniquely named skill: none appear in Fishball\'s list, load or model catalog, the tool reports not-found, and nothing is copied or imported into the child.', S.mainHomeExcluded],
  [['SK-EP-19-03'], 'Partition: a name collision, where main ~/.dsh/skills has the same name as a private skill. Expect: Fishball loads the private body, never the main one (main sources are absent).', S.mainCollisionPrivateWins],
  [['SK-UC-25-E1'], 'Fishball loads a name it does not have. The tool returns the real not-found outcome, Fishball keeps working and the worker gains no library access.', S.absentNotFound],
  [['SK-EP-19-06', 'SK-ST-12-T4'], 'A worker caller (native subagent, managed worker session, a worker under the manager\'s standing preset) and the global view: the private skill is absent from each catalog, none has the dedicated tool, and every call as a worker is refused before I/O.', S.workerIsolated],
  [['SK-EP-20-08', 'SK-DT-01-R5'], 'A non-manager caller (worker, side agent, look-alike, no agent, or a dispatch nested inside a worker turn that names the dedicated operation) invoking any of the six operations is refused before any read or write; identity comes from the live receiving agent, not from names or model-supplied flags.', S.nonManagerRefused],
  [['SK-EP-20-09'], 'Partition: an attempt to widen permissions (/permission workspace-write, danger-full-access, a saved setting, a denied-retry escalation). Expect: effective read-only is unchanged and the dedicated tool still works only on its own root.', S.wideningIneffective],
  // Handoff material (S2/S7): what the manager can pass on is the text it reads.
  [['SK-UC-25-A2'], 'The manager reads handoff material while a worker has its own same-named skill: the read is Fishball\'s complete private body with no path, the worker\'s own skill file and catalog are unchanged, and the private skill never appears in the worker\'s catalog. (No message is sent here: delivery is not observed.)', S.workerOwnSameName],
  [['SK-EP-20-02', 'SK-DT-02-R9'], 'read + present, by the manager: the selected skill\'s complete current document fields; nothing is written.', S.readCurrent],
  // Catalog freshness (decision 3, ST-SK-11).
  [['SK-EP-20-06'], 'Partition: reload. Expect: invalidation, then a fresh complete manager-scoped catalog. The result reports success only if the catalog is complete.', S.reloadFresh],
  [['SK-ST-11-T1'], 'After a successful mutation, the next list and load and the next model step\'s catalog reflect it; no restart or watcher is required.', S.nextCallFresh],
  [['SK-ST-11-T3'], 'The host watcher is off: a bypass edit is not promised to appear until an explicit reload (Q1, "it is what it is"); after reload, the bypass safety rules still apply.', S.watcherOffBypass],
  [['SK-ST-11-T4'], 'An in-flight model request keeps its inputs; invalidation schedules no wake or turn.', S.noWakeOnInvalidate],
  // Manager lifecycle (decision 2, ST-SK-12).
  [['SK-UC-LIFE-M', 'SK-ST-12-T3'], 'After the child restarts or the manager resumes (a new generation), registration happens again exactly once, for the singleton manager only, with no duplicate provider or tool, and earlier committed skills list and load unchanged.', S.restartKeepsLibrary],
  [['SK-ST-12-T2'], 'Manager disposal: the registration is released; a stale-generation call cannot list or mutate.', S.disposalFences],
])
