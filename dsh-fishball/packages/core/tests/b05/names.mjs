/** B05 core world names, data only: shared by ../b05-task-turn-ends.test.mjs (parent) and ./world.mjs (child). */
export const B05_WORLD = Object.freeze({
  /** The board producer: the only package whose traced row may call fishballInstance.boardQueue members. */
  board: 'fishball-taskboard',
  /** Another plugin's traced row (a caller that is not the board). */
  other: 'fbtest-b05-other',
  /** How a caller reaches onTaskTurnEnd: a member of its own fishballInstance, detached from it, or core's service seen from the harness. */
  how: Object.freeze({ member: 'member', detached: 'detached', root: 'root' }),
  /** Values that are not a listener. */
  notFunction: Object.freeze({ null: null, undefined, string: 'fbtest-b05-listener', object: Object.freeze({}), number: 42 }),
  thrown: 'fbtest b05 listener throws',
  turnEnd: 'turn/end',
})
