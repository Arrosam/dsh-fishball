import { realpath } from 'node:fs/promises'
import { createConfinedSkillReader } from './confined-reader.js'

/**
 * The standard library lives beside this module in fishball-core's src/skills.
 * Resolve the installation link once, never a link inside a skill. Give the native
 * provider only fileSystem and [await root()] as its custom skill directories.
 */
export function createStandardSkillReader() {
  const { root, fileSystem } = createConfinedSkillReader(() => realpath(import.meta.dirname))
  return Object.freeze({ root, fileSystem })
}
