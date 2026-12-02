/** Name and content boundaries through the private skills tool (private-skills §4). */
import { CASE } from './constants.mjs'
import { skCases } from './fixtures.mjs'
import * as S from './scenarios.mjs'

const label = (value) => JSON.stringify(value)

// Retain stable IDs for the name-grammar partitions used by core.
const NAME_CASES = [
  [1, '', false, 'empty'],
  [2, 'a', true, 'one letter'],
  [4, 'a-b', true, 'separator between groups'],
  [7, 'a--b', false, 'empty group between separators'],
  [8, '0', true, 'digit'],
  [10, '/', false, 'path separator'],
  [15, 'A', false, 'uppercase'],
].map(([row, value, valid, boundary]) => ({
  id: `SK-BVA-12-${String(row).padStart(2, '0')}`,
  title: `name ${label(value)} (${boundary}): ${valid ? 'accepted' : 'refused before filesystem access'}`,
  scenario: S.nameBoundary([value, valid, boundary]),
}))

const CONTENT_CASES = [
  ['SK-BVA-D-02', 'description " " (length 1, whitespace only): refused (Q4, trim then nonempty), although native would accept it.'],
  ['SK-BVA-D-04', 'description " a " (surrounding whitespace, trimmed length 1): accepted. Whether the stored text keeps the spaces is not specified, so it is not asserted; trimmed it equals "a".'],
  ['SK-BVA-B-02', 'body " \\n\\t" (whitespace only): refused (Q3).'],
  ['SK-BVA-C-03', 'library with 2 skills: removing one leaves exactly the other, byte-identical.'],
]

const SCENARIOS = {
  ...Object.fromEntries(NAME_CASES.map(({id, scenario}) => [id, scenario])),
  'SK-BVA-D-02': S.invalidDocuments('blankDescription'),
  'SK-BVA-D-04': S.acceptedContent({ description: CASE.description.padded, trimmed: true }),
  'SK-BVA-B-02': S.invalidDocuments('whitespaceBody'),
  'SK-BVA-C-03': S.removeLeavesOthers,
}

export function registerSkillBvaCases() {
  skCases([...NAME_CASES.map(({id, title}) => [id, title]), ...CONTENT_CASES], SCENARIOS)
}
