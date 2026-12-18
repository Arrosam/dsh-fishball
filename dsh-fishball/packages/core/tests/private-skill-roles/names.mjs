/** K01 system world names, data only: shared by ../private-skill-roles-system.test.mjs (parent) and ./world.mjs (child). */
export const K01_WORLD = Object.freeze({
  /** DSH's skill registry service and its public catalog-change notification (dsh-skill). */
  skills: 'skills', change: 'skills/change',
  /** The private library under the child DSH home (DESIGN "Private Skills": <child DSH home>/skills). */
  root: 'skills',
  /** Every private skill tool name starts with this (the six private_skill_* tools). */
  prefix: 'private_skill_',
})
