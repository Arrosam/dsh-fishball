/**
 * Shared T-SK fixtures (registration-free): the row registrar, disposable fixture folders and the
 * native document builder used by the scenarios and the executable native-oracle premises.
 */
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { LAYOUT } from './constants.mjs'

/**
 * Registers the Skills rows on the current DSH: `<ID> <ID>… [DSH v] <oracle>`
 * (fishball-test-helpers/cases). A row is one distinct setup, input and expected result: it names
 * every requirement id whose oracle its scenario is, so `--test-name-pattern=<ID>` still selects
 * it, and a scenario registered on a second row is refused (merge the ids instead).
 */
export class SkillsCaseHelper {
  #scenarios = new Set()

  /** @param tables - lists of `[ids, oracle, scenario]` rows; `scenario` is `(t) => Promise`. */
  register(...tables) {
    for (const [ids, oracle, scenario] of tables.flat()) {
      const id = ids.join(' ')
      if (typeof scenario !== 'function') throw new Error(id + ' has no scenario')
      if (this.#scenarios.has(scenario)) throw new Error(id + ' repeats another row\'s scenario: name both ids on one row')
      this.#scenarios.add(scenario)
      caseTest(id, undefined, oracle, (t) => scenario(t))
    }
  }
}

/**
 * Fixture folders under the run's own temp directory, canonical (symlinks resolved), so the
 * containment checks compare real paths. Removal is limited to folders this helper made.
 */
const temp = new TempDirsHelper()
export const freshTempDir = () => temp.make(LAYOUT.tempPrefix)
export const removeTempDir = (dir) => temp.remove(dir)

/** YAML double-quoted scalar: JSON strings are valid YAML, so any text survives exactly. */
function scalar(value) {
  return JSON.stringify(value)
}

/** One native-format document (S6). `extra` adds raw front-matter keys with scalar values. */
export function skillDocument({ name, description, body, extra = {} }) {
  const lines = [LAYOUT.frontmatter]
  if (name !== undefined) lines.push(`name: ${scalar(name)}`)
  if (description !== undefined) lines.push(`description: ${scalar(description)}`)
  for (const [key, value] of Object.entries(extra)) lines.push(`${key}: ${scalar(value)}`)
  lines.push(LAYOUT.frontmatter, body ?? '')
  return lines.join('\n')
}

/** Write `<root>/<directory>/SKILL.md`; returns the file path. */
export async function placeSkill(root, directory, text) {
  const dir = path.join(root, directory)
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, LAYOUT.file)
  await writeFile(file, text)
  return file
}

/** Bypass fixture: `<root>/<directory>/SKILL.md` is a symlink to `target`. */
export async function placeSymlinkedSkill(root, directory, target) {
  const dir = path.join(root, directory)
  await mkdir(dir, { recursive: true })
  await symlink(target, path.join(dir, LAYOUT.file))
}

/** Bypass fixture: `<root>/<directory>` itself is a symlink to `targetDir`. */
export async function placeSymlinkedDirectory(root, directory, targetDir) {
  await symlink(targetDir, path.join(root, directory))
}
