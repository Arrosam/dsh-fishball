/** L02 core world names, data only: shared by ../l02-board-directed.test.mjs (parent) and ./world.mjs (child). */
export const L02_WORLD = Object.freeze({
  /** The board producer: the only package whose traced row may call fishballInstance.boardQueue members. */
  board: 'fishball-taskboard',
  /** Another plugin's traced row (a caller that is not the board). */
  other: 'fbtest-l02-other',
  /** How a caller reaches enqueueForTask: as a member of its own fishballInstance, detached from it, or core's own service seen from the harness extension. */
  how: Object.freeze({ member: 'member', detached: 'detached', root: 'root' }),
  /** The board view the traced board row registers (setSource): every record current, none obsolete, its summary as text. */
  textBlock: 'text',
  /** S04: the harness brief of a created task Session (test data, one text block naming the task). */
  brief: (taskId) => [{ type: 'text', text: 'fbtest l02 harness brief for task ' + JSON.stringify(taskId) }],
  turnEnd: 'turn/end',
  /** Harness timing: how long the brief's first turn may take, and the poll. */
  turnMs: 30_000, pollMs: 100,
})
