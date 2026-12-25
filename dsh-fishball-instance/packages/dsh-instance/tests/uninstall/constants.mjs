import { launchArgs } from '../native-runtime/recorded-launch.mjs'

/**
 * Vocabulary of the uninstall cases. Expected values come from the package README ("Uninstall": it
 * removes `<DSH_HOME>/fishball/runtime` and nothing else; refusal codes CHILD_RUNNING,
 * CHILD_STATE_UNKNOWN, …), the runtime's uninstall() JSDoc (a recorded child alive → CHILD_RUNNING;
 * its state unknown, no pid record or ps unreadable → CHILD_STATE_UNKNOWN; nothing removed) and the
 * user's B8 amendment (each cause of CHILD_STATE_UNKNOWN has its own message and remedy).
 */
export const CODE = Object.freeze({ running: 'CHILD_RUNNING', unknown: 'CHILD_STATE_UNKNOWN' })
/** The command's exit codes: done 0, refused 1. */
export const EXIT = Object.freeze({ done: 0, refused: 1 })
export const TEXT = Object.freeze({
  absent: 'Nothing to remove',
  /** The remedy that can never succeed for an unknown state. */
  retry: /wait a few seconds/i,
})

/** The two causes of CHILD_STATE_UNKNOWN and what the command's stderr must and must not say. */
export const UNKNOWN_CAUSES = Object.freeze([
  Object.freeze({
    cause: 'ps cannot be run', pid: true, psUnavailable: true,
    mustSay: Object.freeze([/could not (?:be )?check/i, /\/bin\/ps could not be run/i, /quit DSH/i, /run (?:this|the|it)[^.]*where[^.]*works/i]),
    namesRoot: false,
    mustNotSay: Object.freeze([/launch record/i]),
  }),
  Object.freeze({
    cause: 'no pid record', pid: false, psUnavailable: false,
    mustSay: Object.freeze([/cannot be confirmed/i, /launch record is missing/i, /nothing was removed/i, /stop DSH/i, /no Fishball child process is left running/i, /yourself/i]),
    // The folder the user deletes is the runtime root.
    namesRoot: true,
    mustNotSay: Object.freeze([/where[^.]*works/i, /\/bin\/ps/]),
  }),
])

/** The runtime tree under the main home. */
export const LAYOUT = Object.freeze({ runtime: Object.freeze(['fishball', 'runtime']) })

export const FIXTURE = Object.freeze({
  tempPrefix: 'dshi-uninstall-',
  homeDir: 'main',
  /** The recorded child's pid; only the fake ps is ever asked about it. */
  pid: 424242,
  /** The probe of the recorded child: its number, then its whole command line. */
  psArgs: (pid) => ['-ww', '-p', String(pid), '-o', 'pid=', '-o', 'args='],
  /** What it prints for a listed process; `command` empty: a number with no command text. */
  listed: (pid, command) => '  ' + pid + (command ? ' ' + command : '') + '\n',
  /** A ps that cannot exist anywhere, so its spawn fails with ENOENT. */
  missingPs: '/nonexistent/dshi-uninstall/ps',
  ps: '/bin/ps',
})

/** Command lines ps may list for the recorded number. */
const COMMAND = Object.freeze({
  launch: (instanceId) => ['/dshi/node', '/dshi/dsh/bin.js', ...launchArgs(instanceId), '--no-open'].join(' '),
  otherLaunch: '0b9d3a1e-6c2f-4b7a-9e15-3f2a8c4d5e6f',
  other: '/usr/bin/dshi-unrelated --serve',
})

/**
 * ps answers (decision table over how the probe ends × what it printed) and what B8 requires.
 * A probe is `{throws}` (spawn throws), `{error}` (an error event, then close with a negative
 * code, as a missing or forbidden executable gives) or `{exit, output}` (a normal run); `listed`
 * prints the recorded number with that command line, given the recorded launch's instanceId.
 * The child is alive only if the command line names its launch; no command text proves nothing.
 */
export const PS_ROWS = Object.freeze([
  Object.freeze({ row: 'alive: exit 0, command names the launch', probe: { exit: 0, listed: (instanceId) => COMMAND.launch(instanceId) }, outcome: 'running' }),
  Object.freeze({ row: 'alive: exit 0, no command text', probe: { exit: 0, listed: () => '' }, outcome: 'running' }),
  Object.freeze({ row: 'dead: exit 0, another program', probe: { exit: 0, listed: () => COMMAND.other }, outcome: 'removed' }),
  Object.freeze({ row: 'dead: exit 0, another launch', probe: { exit: 0, listed: () => COMMAND.launch(COMMAND.otherLaunch) }, outcome: 'removed' }),
  Object.freeze({ row: 'dead: exit 1, empty output', probe: { exit: 1, output: '' }, outcome: 'removed' }),
  Object.freeze({ row: 'cannot spawn: spawn throws', probe: { throws: true }, outcome: 'unknown' }),
  Object.freeze({ row: 'cannot spawn: error event', probe: { error: 'EPERM', exit: -1 }, outcome: 'unknown' }),
  Object.freeze({ row: 'fails: exit 2', probe: { exit: 2, output: '' }, outcome: 'unknown' }),
  Object.freeze({ row: 'unreadable: exit 0, empty output', probe: { exit: 0, output: '' }, outcome: 'unknown' }),
  Object.freeze({ row: 'unreadable: exit 0, garbage', probe: { exit: 0, output: 'not a pid\n' }, outcome: 'unknown' }),
  Object.freeze({ row: 'unreadable: exit 1, output', probe: { exit: 1, listed: (instanceId) => COMMAND.launch(instanceId) }, outcome: 'unknown' }),
])
