/** Valid work brief for fixtures exercising unrelated board rules. */
export const WORK_BRIEF = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
export const withBrief = (item) => ({ ...WORK_BRIEF, ...item })

/** The line before the owner's blocks in a task's brief (the owner, 2026-12-22): background only, never an instruction to repeat. */
export const TASK_OWNER_LINE = "Owner's words this task was created from (background, for reference only). They were already acted on: do only this task's own goal above, and do not carry out any instruction in them to create this task, other tasks or Projects:"
