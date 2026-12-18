/**
 * A03 world names (data only): shared by ../a03-task-local-check.test.mjs (parent) and ./world.mjs (child).
 * DSH 0.3.0-rc.2 names restated from its public packages: the native tool names (dsh-tool-fs, dsh-tool-bash,
 * dsh-tool-pwsh, dsh-tool-str-replace-editor, dsh-tool-terminal), the sandbox modes and the `sandbox/mode` session
 * event (dsh-sandbox-policy), the session-log event types of a tool call and its result (dsh-agent-loop), and the
 * bash tool's model-facing exit marker (dsh-tool-bash render: non-zero exits are reported, not errored).
 */
export const A03 = Object.freeze({
  /** DSH's shell tool on this platform: `bash`, and `pwsh` on win32 (DSH's own preset convention). */
  shellTool: process.platform === 'win32' ? 'pwsh' : 'bash',
  tools: Object.freeze({
    write: 'write', edit: 'edit', applyPatch: 'apply_patch', strReplace: 'str_replace_editor', read: 'read', readImage: 'read_image',
    bash: 'bash', pwsh: 'pwsh', ask: 'ask_user_question', runCode: 'run_code',
  }),
  terminal: Object.freeze(['terminal_open', 'terminal_send', 'terminal_signal', 'terminal_close', 'terminal_list', 'terminal_read']),
  /** Main root's existing denials a task scope keeps (S01/F04a), besides ask_user_question and run_code. */
  rootDenied: Object.freeze(['subagent', 'subagent_fork', 'list_agents', 'send_message', 'wait_agent', 'skill', 'cua']),
  mode: Object.freeze({ readOnly: 'read-only', workspaceWrite: 'workspace-write' }),
  event: Object.freeze({ sandboxMode: 'sandbox/mode', assistant: 'assistant/message', toolResult: 'tool/result', toolCall: 'tool-call' }),
  services: Object.freeze({ policy: 'sandboxPolicy', shell: 'shell', fs: 'fs' }),
  toolRole: 'tool',
  /** dsh-sandbox's workspace-write temp grants: '/tmp' and (null) the DSH process's os.tmpdir(). */
  tempAreas: Object.freeze(['/tmp', null]),
  /** dsh-tool-bash renders a non-zero exit as this marker after the output. */
  exitMarker: /\[exit code: (-?\d+)\]/,
  /** What DSH answers when its confined shell cannot start a process here (dsh-sandbox SANDBOX_UNAVAILABLE, a
   *  refused sandbox-exec, dsh-tool-bash's unconfinable-host hint). Not a product outcome: the environment's. */
  sandboxUnavailable: /SANDBOX_UNAVAILABLE|sandbox-exec: |sandbox_apply|no confined mode can run commands/i,
  /** The query script's own output contract (test data). */
  script: Object.freeze({ name: 'fbtest-a03-query.mjs', valuePrefix: 'VALUE=', failurePrefix: 'QUERY FAILED: ', failureExit: 3 }),
})
