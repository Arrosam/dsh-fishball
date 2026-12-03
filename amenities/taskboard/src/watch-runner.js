/** Run a foreground Bash check through DSH's native tool policy and sandboxed shell. */
import { isAbsolute, join } from 'node:path'
import { validPollScript } from './watches.js'

const RUN = Object.freeze({
  tool: 'bash', callType: 'tool-call', callPrefix: 'taskboard_poll_',
  description: 'Read the armed Task Board condition', unavailable: 'Task Board poll Bash confinement is unavailable.',
  readOnly: 'read-only', workspaceWrite: 'workspace-write', enforcement: 'full', foreground: 'foreground',
  timeoutMs: 10_000, maxVerdictBytes: 256,
  stateDirectory: '.fishball-taskboard-watches', stateVariable: 'TASKBOARD_WATCH_STATE_DIR',
  armId: /^wa_[A-Za-z0-9_-]+$/, matched: /^[ \t\r\n]*\{[ \t\r\n]*"matched"[ \t\r\n]*:[ \t\r\n]*true[ \t\r\n]*\}[ \t\r\n]*$/,
})

const quote = (value) => "'" + value.replaceAll("'", "'\"'\"'") + "'"

function commandFor(armId, script, policy) {
  const lines = ['umask 077', 'unset ' + RUN.stateVariable]
  if (policy.mode === RUN.workspaceWrite) {
    // Linux may mount a fresh /tmp for each check. Use the standing workspace grant, without
    // extending it. This path separates scratch for cooperating scripts, not hostile code.
    const root = join(policy.workspaceRoot, RUN.stateDirectory)
    lines.push('root=' + quote(root), 'state=' + quote(join(root, armId)),
      '[ ! -L "$root" ] && mkdir -p -- "$root" && [ -O "$root" ] || exit 1',
      '[ ! -L "$state" ] && mkdir -p -- "$state" && [ -O "$state" ] || exit 1',
      'export ' + RUN.stateVariable + '="$state"')
  }
  lines.push('exec bash -e -o pipefail -c ' + quote(script) + ' </dev/null')
  return lines.join('\n')
}

function policyFor(ctx, agent) {
  const policy = ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
  if (!ctx.get('shell')?.sandboxMode) return undefined
  if (policy?.mode === RUN.readOnly || (policy?.mode === RUN.workspaceWrite
      && typeof policy.workspaceRoot === 'string' && isAbsolute(policy.workspaceRoot))) return policy
}

function matched(value, policy) {
  return value?.kind === RUN.foreground && value.exitCode === 0 && value.signal === null && !value.stopped
    && value.timedOut === false && value.aborted === false
    && value.sandbox?.mode === policy.mode && value.sandbox.denied === false
    && value.sandbox.enforcement === RUN.enforcement && !value.sandbox.runnerFailed
    && value.stdout?.truncated === false && value.stderr?.truncated === false
    && typeof value.stdout.text === 'string' && Buffer.byteLength(value.stdout.text) <= RUN.maxVerdictBytes
    && RUN.matched.test(value.stdout.text)
}

async function executeNative(ctx, request, policy) {
  const { ToolExecutionPipeline, executeToolBatch } = await import('@deepseek-ai/dsh-tools/pipeline')
  if (request.signal.aborted) return undefined
  const [call] = request.calls
  const expected = JSON.parse(call.arguments)
  const sandbox = ctx.get('sandbox')
  const shell = ctx.get('shell')
  if (!policy || !sandbox) return undefined
  let verified = false
  // Run the registered Bash capability through the same lookup, pre/approval, scoped guards,
  // around and post policies as native model calls. Use DSH's foreground shell path for the
  // body: the interactive Bash body can publish/promote a Job and expose its source/output.
  const pipeline = new ToolExecutionPipeline(ctx, { get(name, scope, toolSet) {
    const bash = ctx.tools.executable(name, scope, toolSet)
    if (name !== RUN.tool || scope !== request.agent || !bash) return undefined
    return { ...bash, async execute(args, exec) {
      const current = policyFor(ctx, request.agent)
      if (exec.agent !== request.agent || exec.callId !== call.id || !args
          || Object.keys(args).length !== Object.keys(expected).length
          || Object.keys(expected).some((key) => args[key] !== expected[key])
          || current?.mode !== policy.mode || current.workspaceRoot !== policy.workspaceRoot) throw new Error(RUN.unavailable)
      const workdir = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
      const confine = await sandbox.confine(['bash', '-c', expected.command], current, exec.signal)
      exec.signal.throwIfAborted()
      // No effect before full enforcement is confirmed. The foreground DSH shell enforces the
      // same exact standing policy again (no escalation or extra writable roots requested).
      if (confine.enforcement !== RUN.enforcement || ctx.get('sandbox') !== sandbox || ctx.get('shell') !== shell) throw new Error(RUN.unavailable)
      const latest = policyFor(ctx, request.agent)
      if (latest?.mode !== current.mode || latest.workspaceRoot !== current.workspaceRoot) throw new Error(RUN.unavailable)
      const spec = shell.resolve({ command: expected.command, workdir, timeoutMs: expected.timeoutMs,
        onExpiry: 'kill', stdoutMaxBytes: RUN.maxVerdictBytes, signal: exec.signal,
        dshEnv: ctx.shellEnv.collect(exec), sandboxPolicy: current })
      const result = await (await shell.execute(spec)).result()
      const value = { kind: RUN.foreground, cwd: spec.workdir, ...result }
      verified = matched(value, current)
      return value
    } }
  } })
  const batch = await executeToolBatch(request, pipeline, () => 1)
  // Around or post policy may veto an actual match, but never manufacture one from a failure.
  return verified ? batch : undefined
}

export function createWatchRunner({ context, newId, execute = executeNative }) {
  return async ({ armId, script, signal }) => {
    if (signal.aborted || typeof armId !== 'string' || !RUN.armId.test(armId) || !validPollScript(script)) return false
    try {
      const current = context()
      if (!current?.agent?.session || current.signal?.aborted) return false
      const { ctx, agent } = current
      const policy = policyFor(ctx, agent)
      if (!policy) return false
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(RUN.timeoutMs), ...(current.signal ? [current.signal] : [])])
      const batch = await execute(ctx, { agent, signal: bounded, calls: [{
        type: RUN.callType, id: newId(RUN.callPrefix), name: RUN.tool,
        arguments: JSON.stringify({ description: RUN.description, command: commandFor(armId, script, policy), timeoutMs: RUN.timeoutMs, run_in_background: false }),
      }] }, policy)
      const result = batch?.results?.[0]?.result
      return !bounded.aborted && context()?.agent === agent && result?.isError === false && matched(result.value, policy)
    } catch { return false }
  }
}
