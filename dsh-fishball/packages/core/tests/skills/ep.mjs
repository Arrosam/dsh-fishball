/** Representative visibility, confinement, document validation and reload partitions (private-skills §3). */
import { FIXTURE } from './constants.mjs'
import { skCases } from './fixtures.mjs'
import * as S from './scenarios.mjs'

const EP_19 = [
  ['SK-EP-19-01', 'Partition: Fishball\'s own private skill. Expect: Fishball\'s list, read and load return it while ordinary tools stay read-only.'],
  ['SK-EP-19-02', 'Partition: main-home sources (~/.dsh/skills, ~/.agents/skills, main project .dsh/skills and .agents/skills, main customSkillDirs), each holding a uniquely named skill. Expect: none appear in Fishball\'s list, load or model catalog.'],
  ['SK-EP-19-03', 'Partition: a name collision, where main ~/.dsh/skills has the same name as a private skill. Expect: Fishball loads the private body, never the main one (main sources are absent).'],
  ['SK-EP-19-06', 'Partition: worker caller, native subagent or managed worker session. Expect: the private skill is absent from its catalog and it has no list/read/load/mutate path through the dedicated tool.'],
]

const EP_20 = [
  ['SK-EP-20-02', 'Partition: read by the manager. Expect: the selected skill\'s complete current document or body; nothing is written.'],
  ['SK-EP-20-06', 'Partition: reload. Expect: invalidation, then a fresh complete manager-scoped catalog. The result reports success only if the catalog is complete.'],
  ['SK-EP-20-08', 'Partition: a non-manager caller (worker, side agent, nested dispatch from a worker) invoking any of the six operations. Expect: refused before any read or write.'],
  ['SK-EP-20-09', 'Partition: an attempt to widen permissions (/permission workspace-write, danger-full-access, a saved setting, a denied-retry escalation). Expect: effective read-only is unchanged and the dedicated tool still works only on its own root.'],
  ['SK-EP-20-10', 'Partition: an input carrying a root, path, command or extra file. Expect: refused or unsupported. The tool takes a name and a document only and has no ancillary-file writer.'],
]

const EP_21 = [
  ['SK-EP-21-01', 'Partition: valid bundle (kebab name, nonempty trimmed description, nonempty body, directory equals name). Expect: accepted, and the stored bytes load natively with the same name, description and body.'],
  ['SK-EP-21-03', 'Partition: traversal (../a, a/../../b, ..). Expect: refused; nothing outside the root is touched.'],
  ['SK-EP-21-05', 'Partition: separators or aliases (a/b, a\\b, ., a%2Fb, a/, a NUL byte). Expect: refused by the grammar before any filesystem call.'],
  ['SK-EP-21-08', 'Partition: missing front matter or no closing ---. Expect: create/update refused with a validation error; the prior version is intact.'],
  ['SK-EP-21-09', 'Partition: missing or non-string name/description. Expect: refused with a validation error.'],
  ['SK-EP-21-10', 'Partition: front-matter name differs from the target name. Expect: refused; no mismatched pair is published.'],
  ['SK-EP-21-11', 'Partition: disable-model-invocation: true. Expect: refused (S6 keeps skills model-loadable). Absent or false is accepted.'],
  ['SK-EP-21-12', 'Partition: legacy camelCase invocation keys (disableModelInvocation, modelInvocable, userInvocable). Expect: refused (S6 uses DSH spellings), not silently translated.'],
  ['SK-EP-21-13', 'Partition: whitespace-only description. Expect: refused with a validation error naming description (Q4: trim, then require nonempty).'],
  ['SK-EP-21-14', 'Partition: empty or whitespace-only body. Expect: refused with a validation error naming the body (Q3).'],
  ['SK-EP-21-15', 'Partition: input that is not valid UTF-8 or YAML (e.g. an unparseable front matter). Expect: refused; the prior version is intact.'],
  ['SK-EP-21-16', 'Partition: YAML-significant text in description or body (colon, #, a line that looks like a key, a repeated --- in the body). Expect: stored so that native load returns exactly the given description and body, with no injected key and no truncation.'],
  ['SK-EP-21-17', 'Partition: bypass-only document shapes (hand-corrupted, name-mismatched or non-regular SKILL.md, stray files, hardlink). Expect: "it is what it is" (Q1). Only safety is asserted: no escaping read, nothing outside written, and the manager and tool stay usable.'],
]

const SCENARIOS = {
  'SK-EP-19-01': S.ownSkillAvailable,
  'SK-EP-19-02': S.mainHomeExcluded,
  'SK-EP-19-03': S.mainCollisionPrivateWins,
  'SK-EP-19-06': S.workerIsolated,
  'SK-EP-20-02': S.readCurrent,
  'SK-EP-20-06': S.reloadFresh,
  'SK-EP-20-08': S.nonManagerRefused,
  'SK-EP-20-09': S.wideningIneffective,
  'SK-EP-20-10': S.extraInputRefused,
  'SK-EP-21-01': S.validBundle,
  'SK-EP-21-03': S.pathNamesRefused('traversal'),
  'SK-EP-21-05': S.pathNamesRefused('alias'),
  'SK-EP-21-08': S.invalidDocuments('frontmatter'),
  'SK-EP-21-09': S.invalidDocuments('missingFields'),
  'SK-EP-21-10': S.invalidDocuments('mismatch'),
  'SK-EP-21-11': S.disableModelInvocation,
  'SK-EP-21-12': S.invalidDocuments('legacy'),
  'SK-EP-21-13': S.invalidDocuments('blankDescription'),
  'SK-EP-21-14': S.invalidDocuments('emptyBody', 'whitespaceBody'),
  'SK-EP-21-15': S.invalidDocuments('encoding'),
  'SK-EP-21-16': S.acceptedContent({ description: FIXTURE.trickyDescription, body: FIXTURE.trickyBody }),
  'SK-EP-21-17': S.bypassShapesSafe,
}

export function registerSkillEpCases() {
  skCases([...EP_19, ...EP_20, ...EP_21], SCENARIOS)
}
