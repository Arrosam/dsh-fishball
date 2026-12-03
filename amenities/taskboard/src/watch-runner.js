/** Run a foreground Bash check through DSH’s native tool policy and process services. */
import { isAbsolute, join } from 'node:path'
import { validPollScript } from './watches.js'

const RUN = Object.freeze({
  tool: 'bash', callType: 'tool-call', callPrefix: 'taskboard_poll_',
  description: 'Read the armed Task Board condition', unavailable: 'Task Board poll Bash confinement is unavailable.',
  readOnly: 'read-only', workspaceWrite: 'workspace-write', enforcement: 'full', foreground: 'foreground',
  timeoutMs: 10_000, maxVerdictBytes: 256, maxStderrBytes: 4096, graceMs: 1000, cleanupMs: 4000,
  verdict: '{"matched":true}',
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

const policyKey = (policy) => policy && JSON.stringify([
  policy.mode, policy.workspaceRoot, policy.sessionId, policy.additionalWritableRoots,
])
// Track the provider, not the board binding. A rebind must not overlap a draining check or retry
// against a provider that could not establish whether its previous process range was emptied.
const occupiedProviders = new WeakSet()
const unavailableProviders = new WeakSet()
const serviceIdentity = (service, symbols) => service?.[symbols.original] ?? service

async function readForeground(subprocess, identity, confinement, cwd, env, signal, policy, classify) {
  occupiedProviders.add(identity)
  try {
    const child = subprocess.spawn({ argv: confinement.argv, cwd, env, signal, graceMs: RUN.graceMs,
      stdio: { stdin: 'ignore', stdout: { maxBytes: RUN.maxVerdictBytes }, stderr: { maxBytes: RUN.maxStderrBytes } } })
    let outcome
    try { outcome = await child.done }
    catch { throw new Error(RUN.unavailable) }
    finally {
      try {
        child.terminate()
        if (!await child.waitForExit(AbortSignal.timeout(RUN.cleanupMs))) unavailableProviders.add(identity)
      } catch { unavailableProviders.add(identity) }
    }
    if (unavailableProviders.has(identity) || signal.aborted) throw new Error(RUN.unavailable)
    const stdout = child.collected.stdout?.readFrom(0)
    const stderr = child.collected.stderr?.readFrom(0)
    const denied = !stderr || stderr.lossy || classify(outcome.exitCode, stderr.text, confinement.denialSignatures)
    const value = { kind: RUN.foreground, cwd, ...outcome, timeoutMs: RUN.timeoutMs, timedOut: false, aborted: false,
      stdout: { text: stdout?.text ?? '', truncated: stdout?.lossy !== false },
      stderr: { text: stderr?.text ?? '', truncated: stderr?.lossy !== false },
      sandbox: { mode: policy.mode, denied, enforcement: confinement.enforcement } }
    // Only a canonical verdict crosses the tool presentation and observers; neither raw stream spills.
    if (!matched(value, policy)) throw new Error(RUN.unavailable)
    return { ...value, stdout: { text: RUN.verdict, truncated: false }, stderr: { text: '', truncated: false } }
  } finally { occupiedProviders.delete(identity) }
}

async function executeNative(ctx, request, policy, stillCurrent) {
  const [{ ToolExecutionPipeline, executeToolBatch }, { matchesSignature }, { ENV_OVERRIDES }, { symbols }] = await Promise.all([
    import('@deepseek-ai/dsh-tools/pipeline'), import('@deepseek-ai/dsh-sandbox'), import('@deepseek-ai/dsh-bash-local'),
    import('@deepseek-ai/cordis'),
  ])
  if (request.signal.aborted) return undefined
  const [call] = request.calls
  const expected = JSON.parse(call.arguments)
  const sandbox = ctx.get('sandbox')
  const subprocess = ctx.get('subprocess')
  const sandboxIdentity = serviceIdentity(sandbox, symbols)
  const processIdentity = serviceIdentity(subprocess, symbols)
  const permitted = policyKey(policy)
  if (!sandbox || !subprocess || !stillCurrent() || unavailableProviders.has(processIdentity)) return undefined
  let verified = false
  // Run the registered Bash capability through the same lookup, pre/approval, scoped guards,
  // around and post policies as native model calls. Hand DSH's exact confined Bash argv to
  // its managed foreground process service; interactive Bash can instead publish a Job.
  // An unattended check must not make a prompt if a manager turn opens while pre-policy awaits.
  // DSH's pipeline treats an ask with no approval channel as a denial, never as permission.
  const nonInteractive = {
    tools: ctx.tools, events: ctx.events, logger: ctx.logger,
    waterfall: (...args) => ctx.waterfall(...args),
    get: (service) => service === 'approval' ? undefined : ctx.get(service),
  }
  const pipeline = new ToolExecutionPipeline(nonInteractive, { get(name, scope, toolSet) {
    const bash = ctx.tools.executable(name, scope, toolSet)
    if (name !== RUN.tool || scope !== request.agent || !bash) return undefined
    return { ...bash, async execute(args, exec) {
      const current = policyFor(ctx, request.agent)
      if (exec.agent !== request.agent || exec.callId !== call.id || !args
          || Object.keys(args).length !== Object.keys(expected).length
          || Object.keys(expected).some((key) => args[key] !== expected[key])
          || !stillCurrent() || policyKey(current) !== permitted) throw new Error(RUN.unavailable)
      const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
      const confinement = await sandbox.confine(['bash', '-c', expected.command], current, exec.signal)
      const env = { ...ENV_OVERRIDES, ...ctx.shellEnv.collect(exec) }
      exec.signal.throwIfAborted()
      if (confinement.enforcement !== RUN.enforcement || serviceIdentity(ctx.get('sandbox'), symbols) !== sandboxIdentity
          || serviceIdentity(ctx.get('subprocess'), symbols) !== processIdentity
          || occupiedProviders.has(processIdentity) || unavailableProviders.has(processIdentity)
          || !stillCurrent() || policyKey(policyFor(ctx, request.agent)) !== permitted) throw new Error(RUN.unavailable)
      const result = await readForeground(subprocess, processIdentity, confinement, cwd, env, exec.signal, current, matchesSignature)
      verified = true
      return result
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
      const stillCurrent = () => context()?.agent === agent && !current.signal?.aborted
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(RUN.timeoutMs), ...(current.signal ? [current.signal] : [])])
      const batch = await execute(ctx, { agent, signal: bounded, calls: [{
        type: RUN.callType, id: newId(RUN.callPrefix), name: RUN.tool,
        arguments: JSON.stringify({ description: RUN.description, command: commandFor(armId, script, policy), timeoutMs: RUN.timeoutMs, run_in_background: false }),
      }] }, policy, stillCurrent)
      const result = batch?.results?.[0]?.result
      return !bounded.aborted && stillCurrent() && result?.isError === false && matched(result.value, policy)
    } catch { return false }
  }
}
