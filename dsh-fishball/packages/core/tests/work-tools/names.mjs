/** W01 world names, data only: shared by ../work-tools.test.mjs (parent) and ./world.mjs (child). */
export const WORK_WORLD = Object.freeze({
  preset: 'fishball-task', callType: 'tool-call', toolResultEvent: 'tool/result',
  /** How a call reaches the tool: DSH's native ctx.tools.execute, or the resolved definition's own execute. */
  via: Object.freeze({ native: 'native', definition: 'definition' }),
  /** The definition path's exec: the caller's own Agent, or another session's Agent (e.g. main's). */
  exec: Object.freeze({ own: 'own', other: 'other-agent' }),
  /**
   * The board stand-in core holds (registered through fishballInstance.taskPort.register): the full port, one
   * without workSession, one whose workSession throws, rejects, answers a scripted value, or waits until released.
   */
  port: Object.freeze({ full: 'full', noWork: 'no-work-session', throws: 'throws', rejects: 'rejects', scripted: 'scripted', hold: 'hold' }),
  portFailure: 'fbtest: workSession failed',
  /** The port methods whose calls are logged; bindTaskSession is the harness's own seeding. */
  method: Object.freeze({ check: 'check', attach: 'attach', workSession: 'workSession', lookup: 'taskIdForSession' }),
  bindingPrefix: 'fbtest-w01-binding-',
})
