/** Valid work brief for fixtures exercising unrelated board rules. */
export const WORK_BRIEF = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
export const withBrief = (item) => ({ ...WORK_BRIEF, ...item })
