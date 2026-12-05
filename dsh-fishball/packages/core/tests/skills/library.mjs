/**
 * What the library may hold: the name grammar (BVA-12, EP-21 path shapes), the document format
 * (EP-21, BVA-D/B), the tool's input shape, and the safety rules for bypass-made entries (DT-SK-04,
 * Q1/Q2). Rows: [ids, oracle, scenario] (SkillsCaseHelper).
 */
import { CASE, FIXTURE, HOSTILE, NAME_BVA } from './constants.mjs'
import * as S from './scenarios.mjs'

/** NAME_BVA row n is SK-BVA-12-<n> (two digits); one row per verdict, every boundary value kept. */
const nameRows = NAME_BVA.map(([value, valid, boundary], index) => ({ id: 'SK-BVA-12-' + String(index + 1).padStart(2, '0'), value, valid, boundary }))
const byVerdict = (valid) => nameRows.filter((row) => row.valid === valid)
const listed = (rows) => rows.map(({ value, boundary }) => `${JSON.stringify(value)} (${boundary})`).join(', ')

export const LIBRARY = Object.freeze([
  // Names (S5/S6 grammar `^[a-z0-9]+(?:-[a-z0-9]+)*$`).
  [byVerdict(true).map((row) => row.id), 'names ' + listed(byVerdict(true)) + ': accepted, native-loadable under the name, updated and removed', S.namesAccepted(byVerdict(true).map((row) => row.value))],
  [[...byVerdict(false).map((row) => row.id), 'SK-EP-21-03', 'SK-EP-21-05'], 'names ' + listed(byVerdict(false)) + ', traversal (../a, a/../../b, ..) and separators or aliases (a/b, a\\b, ., a%2Fb, a/, a NUL byte): refused by the grammar before any filesystem call; nothing outside the root is touched', S.namesRefused([...byVerdict(false).map((row) => row.value), ...HOSTILE.traversalNames, ...HOSTILE.aliasNames])],
  [['SK-EP-20-10'], 'Partition: an input carrying a root, path, command or extra file. Expect: refused or unsupported. The tool takes a name and a document only and has no ancillary-file writer.', S.extraInputRefused],
  // Documents (S6, Q3/Q4). DT-02-R6 (update + present + invalid document: the old version is byte-identical) is each invalid row's update half.
  [['SK-EP-21-01'], 'Partition: valid bundle (kebab name, nonempty trimmed description, nonempty body, directory equals name). Expect: accepted, and the stored bytes load natively with the same name, description and body.', S.validBundle],
  [['SK-EP-21-08', 'SK-DT-02-R6'], 'Partition: missing front matter or no closing ---. Expect: create/update refused with a validation error; the prior version is intact.', S.invalidDocuments('frontmatter')],
  [['SK-EP-21-09'], 'Partition: missing or non-string name/description. Expect: refused with a validation error.', S.invalidDocuments('missingFields')],
  [['SK-EP-21-10', 'SK-DT-02-R6'], 'Partition: front-matter name differs from the target name. Expect: refused; no mismatched pair is published.', S.invalidDocuments('mismatch')],
  [['SK-EP-21-11'], 'Partition: disable-model-invocation: true. Expect: refused (S6 keeps skills model-loadable). Absent or false is accepted.', S.disableModelInvocation],
  [['SK-EP-21-12'], 'Partition: legacy camelCase invocation keys (disableModelInvocation, modelInvocable, userInvocable). Expect: refused (S6 uses DSH spellings), not silently translated.', S.invalidDocuments('legacy')],
  [['SK-EP-21-13', 'SK-BVA-D-02', 'SK-DT-02-R6'], 'description " " (length 1, whitespace only) or "" (length 0): refused with a validation error naming description (Q4: trim, then require nonempty), although native would accept the blank one.', S.invalidDocuments('blankDescription', 'emptyDescription')],
  [['SK-EP-21-14', 'SK-BVA-B-02', 'SK-DT-02-R6'], 'body "" or " \\n\\t" (empty or whitespace only): refused with a validation error naming the body (Q3).', S.invalidDocuments('emptyBody', 'whitespaceBody')],
  [['SK-EP-21-15'], 'Partition: input that is not valid UTF-8 or YAML (e.g. an unparseable front matter). Expect: refused; the prior version is intact.', S.invalidDocuments('encoding')],
  [['SK-EP-21-16'], 'Partition: YAML-significant text in description or body (colon, #, a line that looks like a key, a repeated --- in the body). Expect: stored so that native load returns exactly the given description and body, with no injected key and no truncation.', S.acceptedContent({ description: FIXTURE.trickyDescription, body: FIXTURE.trickyBody })],
  [['SK-BVA-D-04'], 'description " a " (surrounding whitespace, trimmed length 1): accepted. Whether the stored text keeps the spaces is not specified, so it is not asserted; trimmed it equals "a".', S.acceptedContent({ description: CASE.description.padded, trimmed: true })],
  // Bypass-made entries (Q1/Q2: "it is what it is" except these safety rules).
  [['SK-EP-21-17', 'SK-DT-04-R5'], 'Bypass-only shapes (a hand-corrupted, name-mismatched, non-regular or hardlinked SKILL.md, stray files, an inside alias): the manager and tool stay usable, other skills still list and load, nothing outside is read or written; the entry\'s own result is unspecified.', S.bypassShapesSafe],
  [['SK-DT-04-R1'], 'SKILL.md is a symlink escaping the root: list/read/load refuse before reading the target; update/remove never write through it; the target is byte-identical.', S.escapingSymlink('file')],
  [['SK-DT-04-R2'], 'the <name> directory is a symlink escaping the root: same as R1; remove never deletes the target\'s contents.', S.escapingSymlink('dir')],
  [['SK-DT-04-R2', 'SK-DT-04-R4'], '<name>/ holds extra files besides SKILL.md and is removed: nothing outside <root>/<name>/ is touched (Q2); what happens to the extras is unspecified.', S.removeWithExtras],
])
