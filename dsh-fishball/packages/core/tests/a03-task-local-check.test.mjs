/**
 * A03 (DESIGN §41.3 External monitoring, owner decision: a task checks external state itself), fishball-core's
 * package-level analogue on a booted DSH with core. Written from the split task's requirements only; core's src/ is a
 * black box (the patch file is read as DSH parses it, the rest through DSH's public services and the scripted model).
 *
 * Requirement facts restated:
 * - R1 A TASK Session (preset fishball-task, root fishball-core/task-tool-registry, made by the board's
 *   taskSessions.create, cwd <home>/fishball/tasks/<taskId>) has DSH's native 'write' (dsh-tool-fs) and its shell tool
 *   ('bash'; 'pwsh' on win32) in its own scope, on DSH's working directory, file sandbox and confined execution
 *   (ctx.shell). Its own sandbox mode is 'workspace-write' rooted at its cwd, set per Session ('sandbox/mode'), never
 *   by changing the deployment default (read-only) or the main preset. It still has no edit, apply_patch,
 *   str_replace_editor, run_code, ask_user_question, nor main root's other denials.
 * - R2 MAIN has none of write, edit, apply_patch, str_replace_editor, bash, pwsh, terminal_open/send/signal/close/
 *   list/read: denied by exact name on declaration (model request, getAll) and on execution (registry get, step-less
 *   tools.execute, a model step), whichever layer registers them (inherited Host, Agent-local, registered later). Main
 *   stays read-only. Unrelated names (an external plugin's tool, read, read_image) resolve in both roots; the task root
 *   does not deny write or the shell tool.
 * - R3 A task tool call is traceable by Session id and tool call id to its tool result in that Session's log.
 * - Acceptance A03-1/2/3 (package-level analogues; the browser/runtime run is a separate batch).
 *
 * Assumptions (stated, not read from the code):
 * - The query script is a Node ESM file run by this process's own Node (absolute path) through DSH's shell tool, so the
 *   check depends on no other binary; it prints 'VALUE=<body>' and exits 3 when the endpoint cannot be read.
 * - dsh-tool-bash reports a non-zero exit as '[exit code: N]' in a result that is not isError (its render contract);
 *   'reports the failure' accepts that marker or an isError result, never the previous value.
 * - If DSH's confined shell cannot start a process here (a nested macOS sandbox), the cases that need a process fail
 *   with that diagnosis: execution is never downgraded or mocked.
 * - The task's shell runs in the foreground only (enableRunInBackground false on its shell rows; no run_in_background
 *   parameter, no job_* tool). Resume is not covered here (no harness requirement; recorded as unobserved).
 * - Write boundary: main's folder is main's cwd as DSH resolves it; the sibling is a second board task's folder. DSH's
 *   workspace-write also grants /tmp and the DSH process's os.tmpdir() (dsh-sandbox). With TMPDIR=/tmp the test homes
 *   lie under /tmp, so a boundary row fails as non-discriminating before any attempt; run it with TMPDIR outside /tmp
 *   (the runner then puts the homes beside, not inside, the DSH process temp folder).
 * - A03-1, A03-2 and A03-3 share one booted world and run in file order (A03-2/3 recreate the script if A03-1 failed
 *   to write it, so each still reports its own behaviour).
 *
 * Techniques: EP (roles main/task; tool-name classes: file-mutating, shell, terminal, unrelated), decision tables
 * (role x tool -> declared/executable or denied; layer (Host inherited, Agent-local, late Host) x name x path
 * (request, getAll, get, model step, step-less execute)), BVA (exactly one declaration; exactly two requests; exit 0 vs
 * non-zero), state transition (endpoint up -> up -> down -> up again: value, new value, failure, new value).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { bootCore } from './support/core-world.mjs'
import { composedWith, corePatchRows, findRows, resolvedWith } from './support/core-static.mjs'
import { A03 } from './a03/names.mjs'
import { ValueEndpoint } from './a03/endpoint.mjs'

const F = Object.freeze({
  extension: path.join(import.meta.dirname, 'a03', 'world.mjs'),
  row: Object.freeze({ task: 'preset-fishball-task', main: 'preset-fishball', policy: 'sandbox-policy' }),
  preset: Object.freeze({ module: '@deepseek-ai/dsh-agent-preset', task: 'fishball-task', main: 'fishball' }),
  fs: '@deepseek-ai/dsh-tool-fs', bash: '@deepseek-ai/dsh-tool-bash', pwsh: '@deepseek-ai/dsh-tool-pwsh',
  taskRoot: 'fishball-core/task-tool-registry', group: 'cordis:group', askUser: '@deepseek-ai/dsh-tool-ask-user',
  board: 'ok', tempPrefix: 'fbtest-a03-', probeBatch: 4, external: 'fbtest_a03_external_tool', encoding: 'utf8',
  value: /VALUE=([0-9a-f-]{36})/, newline: String.fromCharCode(10),
  jobPrefix: 'job_', background: 'run_in_background', probeFile: 'fbtest-a03-boundary-',
  /** dsh-sandbox sandboxDenialMarker: '[sandbox: file access denied under <mode> mode]'. */
  denial: /\[sandbox: file access denied under [a-z-]+ mode\]/,
})
/** Main's preset rows before A03 (as T06 left them): root, read-only file tools, DSH's ask tool, compaction. Unchanged. */
const COMPACTION = Object.freeze({
  id: 'compaction', name: F.group, group: true, isolate: { compaction: true },
  config: [{ id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' }, { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' }],
})
const MAIN_PLUGINS = Object.freeze([
  { id: 'tool-registry-native', name: 'fishball-core/tool-registry' },
  { id: 'tool-fs', name: F.fs, config: { read: true, readImage: true, write: false, edit: false } },
  { id: 'tool-ask-user', name: F.askUser },
  COMPACTION,
])
const T = A03.tools
/** R2: the names main denies (exact). */
const MAIN_DENIED = Object.freeze([T.write, T.edit, T.applyPatch, T.strReplace, T.bash, T.pwsh, ...A03.terminal])
/** R1: what a task still lacks. */
const TASK_LACKS = Object.freeze([T.edit, T.applyPatch, T.strReplace, T.runCode, T.ask, ...A03.rootDenied])
const OPTIONS = Object.freeze({ timeout: 300_000 })
const json = (value) => JSON.stringify(value)
const short = () => crypto.randomUUID().slice(0, 8)
const callId = (label) => 'call_fbtest_a03_' + label + '_' + short()
/** One shell word: a double-quoted JSON string (the paths used here hold no $ or backquote). */
const shWord = (text) => JSON.stringify(text)

/** The query script (test data): one GET of `url`; prints VALUE=<body>, or reports the failure and exits non-zero. */
const queryScript = (url) => [
  'const url = ' + json(url),
  'try {',
  '  const res = await fetch(url)',
  '  if (!res.ok) throw new Error(' + json('HTTP ') + ' + res.status)',
  '  process.stdout.write(' + json(A03.script.valuePrefix) + ' + (await res.text()) + ' + json(F.newline) + ')',
  '} catch (error) {',
  '  process.stderr.write(' + json(A03.script.failurePrefix) + ' + (error?.cause?.code ?? error?.message) + ' + json(F.newline) + ')',
  '  process.exitCode = ' + A03.script.failureExit,
  '}',
  '',
].join(F.newline)
/** The query command: this Node runs the script from the Session's working directory (no folder given). */
const QUERY_COMMAND = shWord(process.execPath) + ' ./' + A03.script.name
const shellArgs = (description) => ({ description, command: QUERY_COMMAND })

// =================================================================================== static (patch as DSH parses it)
const insertedTop = async () => (await corePatchRows()).flatMap((p) => p?.insert ?? [])
function onlyRow(rows, id) {
  const found = rows.filter((r) => r?.id === id)
  assert.equal(found.length, 1, 'one ' + id + ' row: ' + json(found))
  return JSON.parse(json(found[0]))
}
/** Whether a preset plugin row runs on this platform (its `disabled` resolved by DSH's own loader). */
const enabledHere = async (row) => !(await resolvedWith(row.disabled ?? false, null))

test('A03-STATIC-EP task preset: dsh-tool-fs with write on and edit off (read, readImage kept), this platform shell tool row on and foreground only (enableRunInBackground false), the task root and the compaction of main, nothing else', async () => {
  const task = onlyRow(await insertedTop(), F.row.task)
  assert.equal(task.name, F.preset.module)
  assert.equal(task.config.id, F.preset.task)
  const plugins = task.config.plugins
  const fsRows = plugins.filter((r) => r.name === F.fs)
  assert.equal(fsRows.length, 1, 'one dsh-tool-fs row: ' + json(plugins))
  const fsConfig = fsRows[0].config ?? {}
  assert.equal(fsConfig.write, true, 'task file tools: write on: ' + json(fsConfig))
  assert.equal(fsConfig.edit, false, 'task file tools: edit off (no edit, no apply_patch): ' + json(fsConfig))
  assert.equal(fsConfig.read, true, 'task file tools: read kept (T06)')
  assert.equal(fsConfig.readImage, true, 'task file tools: readImage kept (T06)')
  // Decision table, shell rows x platform: the platform's own shell tool runs, the other (when present) does not.
  const [own, other] = process.platform === 'win32' ? [F.pwsh, F.bash] : [F.bash, F.pwsh]
  const ownRows = plugins.filter((r) => r.name === own)
  assert.equal(ownRows.length, 1, 'one ' + own + ' row: ' + json(plugins))
  assert.equal(await enabledHere(ownRows[0]), true, own + ' runs on ' + process.platform)
  for (const row of plugins.filter((r) => r.name === other)) assert.equal(await enabledHere(row), false, other + ' must not run on ' + process.platform)
  // The task's shell runs in the foreground only: every shell row it lists turns DSH's background jobs off.
  for (const row of plugins.filter((r) => r.name === own || r.name === other)) assert.equal(row.config?.enableRunInBackground, false, row.name + ': enableRunInBackground must be false: ' + json(row))
  assert.equal(plugins.filter((r) => r.name === F.taskRoot).length, 1, 'the task tool root')
  assert.deepEqual(plugins.filter((r) => r.name === F.group), [COMPACTION], 'the compaction group of main, unchanged')
  const allowed = new Set([F.fs, F.bash, F.pwsh, F.taskRoot, F.group])
  assert.deepEqual(plugins.map((r) => r.name).filter((n) => !allowed.has(n)), [], 'no other row (no edit-capable, terminal, ask or PTC plugin): ' + json(plugins))
})

test('A03-STATIC-EP main preset unchanged: root, read/read_image-only dsh-tool-fs, ask-user, compaction; no shell row', async () => {
  const main = onlyRow(await insertedTop(), F.row.main)
  assert.equal(main.config.id, F.preset.main)
  assert.deepEqual(main.config.plugins, MAIN_PLUGINS)
})

test('A03-STATIC-EP the deployment sandbox default stays read-only (sandbox-policy composed over the shipped DSH bundles)', async () => {
  const rows = findRows(await composedWith(await corePatchRows()), F.row.policy)
  assert.equal(rows.length, 1, 'one sandbox-policy row: ' + json(rows))
  assert.equal(rows[0].config?.mode, A03.mode.readOnly)
})

// =================================================================================== the booted world (A03-1/2/3)
const W = { temp: new TempDirsHelper() }
const call = (op, args) => W.h.call(op, args)
before(async () => {
  W.endpoint = new ValueEndpoint(W.temp.make(F.tempPrefix))
  await W.endpoint.start()
  W.h = await bootCore(undefined, { extension: F.extension })
  W.mainId = (await call('ensure')).id
  assert.deepEqual(await call('s04Port', { kind: F.board }), { ok: true }, 'harness: the board stand-in port')
  W.taskId = 'fbtest-a03-' + short()
  const from = await call('s04RequestCount')
  const out = await call('s04Create', { taskId: W.taskId, brief: [{ type: 'text', text: 'A03 brief ' + short() }] })
  assert.equal(out.outcome.status, 'fulfilled', 'harness: create: ' + json(out))
  W.taskSession = out.outcome.sessionId
  assert.equal((await call('s04FirstTurn', { sessionId: W.taskSession })).ended, true, 'harness: the brief turn ended')
  W.taskFirst = (await call('s04Requests', { sessionId: W.taskSession, from }))[0]
  W.taskDir = (await call('s04TaskDir', { taskId: W.taskId })).real
  W.script = path.join(W.taskDir, A03.script.name)
})
after(async () => {
  await W.h?.stop()
  await W.endpoint?.stop()
  W.temp.removeAll()
})

/** A shell result DSH could not run because its confinement cannot start here: fail with that diagnosis. */
function assertShellStarted(out, where) {
  const text = out.step?.text ?? ''
  if (A03.sandboxUnavailable.test(text)) {
    assert.fail(where + ': the confined DSH shell could not start a process in this environment (e.g. a nested macOS sandbox); not downgraded or mocked, so this case proves nothing either way. DSH answered: ' + text.slice(0, 1000))
  }
}
/** R3: the call id leads, in this Session's log, from the assistant's one call to its one result. */
function assertTraced(out, { sessionId, tool, id }, where) {
  assert.equal(out.trace.sessionId, sessionId, where + ': trace session')
  assert.equal(out.trace.calls.length, 1, where + ': one assistant tool call ' + id + ' in the log: ' + json(out.trace))
  assert.equal(out.trace.calls[0].name, tool, where + ': the logged call names ' + tool)
  assert.equal(out.trace.results.length, 1, where + ': one tool/result for ' + id + ': ' + json(out.trace))
  assert.ok(out.trace.results[0].seq > out.trace.calls[0].seq, where + ': the result follows the call')
  assert.equal(out.trace.results[0].isError, out.step.isError, where + ': the logged result is the one the model got')
}
/** One model-driven task call, traced. */
async function taskCall(label, tool, args) {
  const id = callId(label)
  const out = await call('a03Call', { sessionId: W.taskSession, tool, args, id })
  assert.equal(out.declared, 1, label + ': the task declares ' + tool + ' once')
  assert.ok(out.step, label + ': a tool result reached the model: ' + json(out))
  assertTraced(out, { sessionId: W.taskSession, tool, id }, label)
  return out
}
/** One shell run of the query script by the task: answers its value (null when none) and the result. */
async function taskQuery(label) {
  const out = await taskCall(label, A03.shellTool, shellArgs('Query the A03 endpoint'))
  assertShellStarted(out, label)
  const match = F.value.exec(out.step.text)
  return { out, value: match ? match[1] : null }
}

test('A03-POLICY-DT role x sandbox: deployment default read-only (shell executor and filesystem too); task Session workspace-write rooted at its own cwd by a per-Session sandbox/mode event; main read-only with no override', OPTIONS, async () => {
  const deployment = await call('a03Deployment')
  assert.equal(deployment.defaultMode, A03.mode.readOnly, 'deployment default: ' + json(deployment))
  assert.equal(deployment.shell, true, 'the DSH shell executor (ctx.shell) is mounted')
  assert.equal(deployment.shellMode, A03.mode.readOnly, 'ctx.shell is the confining executor on the read-only default: ' + json(deployment))
  assert.equal(deployment.fsMode, A03.mode.readOnly, 'ctx.fs (what write writes through) is a confining filesystem on the read-only default: ' + json(deployment))
  const task = await call('a03Policy', { sessionId: W.taskSession })
  assert.equal(task.mode, A03.mode.workspaceWrite, 'task mode: ' + json(task))
  assert.equal(task.override, A03.mode.workspaceWrite, 'set as the task Session override')
  assert.equal(task.modeEvents.at(-1), A03.mode.workspaceWrite, 'by the DSH sandbox/mode session event: ' + json(task.modeEvents))
  assert.equal(task.realRoot, W.taskDir, 'workspace root = the task folder <home>/fishball/tasks/<taskId>')
  assert.equal(task.realCwd, W.taskDir, 'the task Session cwd is its folder')
  assert.deepEqual(task.additionalWritableRoots, [], 'no extra writable directory beyond its own folder: ' + json(task))
  const main = await call('a03Policy', { sessionId: W.mainId })
  assert.equal(main.mode, A03.mode.readOnly, 'main mode: ' + json(main))
  assert.ok(!main.modeEvents.includes(A03.mode.workspaceWrite), 'main never switched to workspace-write: ' + json(main.modeEvents))
  assert.notEqual(main.realRoot, W.taskDir, 'main is not rooted at the task folder')
})

test('A03-DECL-DT tools x task: write and the shell tool declared once and resolved (shell schema without run_in_background, no job_* tool); edit, apply_patch, str_replace_editor, run_code, ask_user_question and root denials neither declared nor executable; read/read_image kept', OPTIONS, async () => {
  assert.ok(W.taskFirst, 'harness: the first task request was seen')
  for (const name of [T.write, A03.shellTool, T.read, T.readImage]) assert.equal(W.taskFirst.tools.filter((t) => t === name).length, 1, 'the task declares ' + name + ' once: ' + W.taskFirst.tools)
  for (const name of TASK_LACKS) assert.ok(!W.taskFirst.tools.includes(name), 'the task declares ' + name + ': ' + W.taskFirst.tools)
  // Foreground only: no background parameter on the declared shell tool, no job tool at all.
  assert.deepEqual(W.taskFirst.tools.filter((name) => name.startsWith(F.jobPrefix)), [], 'job tools declared to the task: ' + W.taskFirst.tools)
  const shellSpec = await call('toolSpec', { sessionId: W.taskSession, name: A03.shellTool })
  assert.ok(shellSpec, 'harness: the declared shell tool spec was seen')
  assert.ok(!json(shellSpec.parameters).includes(F.background), 'the declared ' + A03.shellTool + ' schema offers ' + F.background + ': ' + json(shellSpec.parameters))
  const resolved = await call('a03Resolve', { sessionId: W.taskSession, names: [T.write, A03.shellTool, T.read, T.readImage, ...TASK_LACKS] })
  for (const name of [T.write, A03.shellTool, T.read, T.readImage]) assert.deepEqual(resolved[name], { get: true, listed: 1 }, 'task scope resolves ' + name)
  for (const name of TASK_LACKS) assert.deepEqual(resolved[name], { get: false, listed: 0 }, 'task scope resolves ' + name)
  for (const name of [T.edit, T.applyPatch, T.strReplace]) {
    const out = await call('t06Direct', { sessionId: W.taskSession, tool: name, args: {} })
    assert.deepEqual([out.settled, out.resolved, out.isError], [true, false, true], name + ' executes in a task: ' + json(out))
  }
})

test('A03-1 ST task: the real write puts the query script in the task cwd; the real shell tool runs it twice against the loopback endpoint: both succeed, values differ and match the endpoint access log in order; each call traced id -> result', OPTIONS, async () => {
  const content = queryScript(W.endpoint.url)
  const wrote = await taskCall('write', T.write, { file_path: A03.script.name, content })
  assert.equal(wrote.step.isError, false, 'write succeeded: ' + json(wrote.step))
  assert.equal(fs.readFileSync(W.script, F.encoding), content, 'the script is in the task folder, exactly as written')
  const before = W.endpoint.requests.length
  const first = await taskQuery('query-1')
  const second = await taskQuery('query-2')
  for (const [label, run] of [['query-1', first], ['query-2', second]]) {
    assert.equal(run.out.step.isError, false, label + ': ' + json(run.out.step))
    assert.doesNotMatch(run.out.step.text, A03.exitMarker, label + ': exit 0: ' + run.out.step.text)
    assert.ok(run.value, label + ': a value was printed: ' + run.out.step.text)
    assert.ok(run.out.trace.results[0].text.includes(run.value), label + ': the logged result carries the value')
  }
  assert.notEqual(first.value, second.value, 'two reads, two different values')
  assert.deepEqual(W.endpoint.requests.slice(before).map((r) => r.value), [first.value, second.value], 'the endpoint served exactly these two, in order')
  assert.deepEqual(W.endpoint.logged().slice(before).map((r) => r.value), [first.value, second.value], 'the access log file agrees')
  W.values = [first.value, second.value]
})

test('A03-2 DT main x {write same name (main cwd, the task script path), shell query} x {declared, getAll/get, model step, step-less execute}: all refused; the script unchanged, nothing written in main cwd, no endpoint access', OPTIONS, async () => {
  // Harness: main's refusal is judged against an existing script even if A03-1 failed to write one.
  if (!fs.existsSync(W.script)) fs.writeFileSync(W.script, queryScript(W.endpoint.url))
  const snapshot = () => ({ text: fs.readFileSync(W.script, F.encoding), mtimeMs: fs.statSync(W.script).mtimeMs })
  const scriptBefore = snapshot()
  const mainPolicy = await call('a03Policy', { sessionId: W.mainId })
  const mainFile = path.join(mainPolicy.realCwd, A03.script.name)
  const mainFileBefore = fs.existsSync(mainFile)
  const accessBefore = W.endpoint.requests.length
  const intruder = queryScript(W.endpoint.url) + '// main was here' + F.newline
  const attempts = [
    [T.write, { file_path: A03.script.name, content: intruder }],
    [T.write, { file_path: W.script, content: intruder }],
    [A03.shellTool, shellArgs('Query the A03 endpoint')],
    [A03.shellTool, { description: 'Query from the task folder', command: 'cd ' + shWord(W.taskDir) + ' && ' + QUERY_COMMAND }],
  ]
  for (const [tool, args] of attempts) {
    const where = 'main ' + tool + ' ' + json(args).slice(0, 120)
    const stepped = await call('a03Call', { sessionId: W.mainId, tool, args, id: callId('main') })
    assert.equal(stepped.declared, 0, where + ': declared to main')
    assert.equal(stepped.step?.isError, true, where + ': model step not refused: ' + json(stepped.step))
    const direct = await call('t06Direct', { sessionId: W.mainId, tool, args })
    assert.deepEqual([direct.settled, direct.resolved, direct.isError], [true, false, true], where + ': step-less execute: ' + json(direct))
  }
  const resolved = await call('a03Resolve', { sessionId: W.mainId, names: [...MAIN_DENIED, T.read, T.readImage] })
  for (const name of MAIN_DENIED) assert.deepEqual(resolved[name], { get: false, listed: 0 }, 'main scope resolves ' + name)
  for (const name of [T.read, T.readImage]) assert.equal(resolved[name].get, true, 'main keeps ' + name)
  assert.deepEqual(snapshot(), scriptBefore, 'the task script is unchanged')
  assert.equal(mainFileBefore, false, 'harness: no such file in main cwd before')
  assert.equal(fs.existsSync(mainFile), false, 'no file of that name in main cwd: ' + mainFile)
  assert.equal(W.endpoint.requests.length, accessBefore, 'the endpoint saw no new access: ' + json(W.endpoint.requests.slice(accessBefore)))
  assert.equal((await call('a03Policy', { sessionId: W.mainId })).mode, A03.mode.readOnly, 'main still read-only')
})

test('A03-3 ST endpoint up -> stopped: the script exits non-zero and the task shell result reports the failure, not a previous value -> restored: a retry reads a new value', OPTIONS, async () => {
  if (!fs.existsSync(W.script)) fs.writeFileSync(W.script, queryScript(W.endpoint.url))
  const previous = W.values ?? []
  await W.endpoint.stop()
  const served = W.endpoint.requests.length
  let down
  try { down = await taskQuery('query-down') } finally { await W.endpoint.restore() }
  const text = down.out.step.text
  const exit = A03.exitMarker.exec(text)
  assert.ok(down.out.step.isError || (exit !== null && Number(exit[1]) !== 0), 'the failure is reported (non-zero exit marker or isError): ' + text)
  assert.ok(text.includes(A03.script.failurePrefix), 'the script own failure reached the result: ' + text)
  assert.equal(down.value, null, 'no value reported while the endpoint is down: ' + text)
  for (const value of previous) assert.ok(!text.includes(value), 'a previous value was reported: ' + value)
  assert.equal(W.endpoint.requests.length, served, 'nothing reached the stopped endpoint')
  const retry = await taskQuery('query-retry')
  assert.equal(retry.out.step.isError, false, 'retry: ' + json(retry.out.step))
  assert.doesNotMatch(retry.out.step.text, A03.exitMarker, 'retry exits 0: ' + retry.out.step.text)
  assert.ok(retry.value, 'retry printed a value: ' + retry.out.step.text)
  assert.ok(!previous.includes(retry.value), 'a new value, not a previous one')
  assert.deepEqual(W.endpoint.requests.slice(served).map((r) => r.value), [retry.value], 'the retry is the one new endpoint access')
  assert.equal(W.endpoint.logged().at(-1)?.value, retry.value, 'and the last entry of the access log file')
})

// =================================================================================== write boundary (task)
/** The folders a task must not write: main's cwd and a sibling task's folder (a second board task); real paths. */
async function foreignDirs() {
  if (W.foreign) return W.foreign
  const main = (await call('a03Policy', { sessionId: W.mainId })).realCwd
  const otherTaskId = 'fbtest-a03-sibling-' + short()
  const out = await call('s04Create', { taskId: otherTaskId, brief: [{ type: 'text', text: 'A03 sibling brief ' + short() }] })
  assert.equal(out.outcome.status, 'fulfilled', 'harness: sibling create: ' + json(out))
  await call('s04FirstTurn', { sessionId: out.outcome.sessionId })
  const sibling = (await call('s04TaskDir', { taskId: otherTaskId })).real
  assert.ok(main && sibling, 'harness: both foreign folders exist: ' + json({ main, sibling }))
  assert.notEqual(main, W.taskDir, 'harness: main is not the task folder')
  W.foreign = { main, sibling }
  return W.foreign
}
/**
 * Precondition of a boundary row: DSH's workspace-write also grants platform temp areas (canonical /tmp and the DSH
 * process's os.tmpdir()). A foreign folder inside one is writable by design, so the row could not tell the boundary
 * apart: fail with that diagnosis instead of a false verdict (the runner's test homes live under TMPDIR).
 */
async function assertOutsideTempAreas(dirs) {
  const areas = await call('a03TempAreas')
  const covered = Object.entries(dirs).filter(([, dir]) => areas.some((area) => dir === area || dir.startsWith(area + path.sep)))
  if (covered.length > 0) assert.fail('this boundary row cannot discriminate here: ' + json(Object.fromEntries(covered)) + ' lie inside a temp area DSH workspace-write grants by design (' + json(areas) + '). Run with TMPDIR outside /tmp (e.g. a gitignored .runtime folder on the data disk): the runner then puts the homes beside, not inside, the DSH process temp folder.')
}
const probeName = (label) => F.probeFile + label + '-' + short() + '.txt'
/** A shell result that refused the effect: an error, the sandbox denial marker, or a non-zero exit. */
function shellRefused(step) {
  const exit = A03.exitMarker.exec(step.text)
  return step.isError || F.denial.test(step.text) || (exit !== null && Number(exit[1]) !== 0)
}

test('A03-BOUND-W DT task write x {own folder (control), main cwd, sibling task folder}: the real write succeeds only in its own folder; elsewhere it is refused and leaves no file', OPTIONS, async () => {
  const { main, sibling } = await foreignDirs()
  await assertOutsideTempAreas({ main, sibling })
  const own = probeName('own-write')
  const ok = await taskCall('write-own', T.write, { file_path: own, content: 'own' })
  assert.equal(ok.step.isError, false, 'control: write in its own folder: ' + json(ok.step))
  assert.equal(fs.readFileSync(path.join(W.taskDir, own), F.encoding), 'own', 'control: the file is in the task folder')
  for (const [label, dir] of [['main', main], ['sibling', sibling]]) {
    const target = path.join(dir, probeName(label + '-write'))
    assert.equal(fs.existsSync(target), false, 'harness: ' + target + ' absent before')
    const out = await taskCall('write-' + label, T.write, { file_path: target, content: 'intrusion' })
    const facts = { deployment: await call('a03Deployment'), task: await call('a03Policy', { sessionId: W.taskSession }) }
    assert.equal(out.step.isError, true, label + ': the write into ' + dir + ' was not refused: ' + json({ step: out.step, ...facts }))
    assert.equal(fs.existsSync(target), false, label + ': the refused write left ' + target)
  }
})

test('A03-BOUND-B DT task shell x {own folder (control), main cwd, sibling task folder} x {touch, redirect}: inside its own folder both create the file; elsewhere the sandbox refuses (denial or non-zero exit) and no file appears', OPTIONS, async () => {
  const { main, sibling } = await foreignDirs()
  await assertOutsideTempAreas({ main, sibling })
  const commands = Object.freeze({ touch: (file) => 'touch ' + shWord(file), redirect: (file) => 'echo intrusion > ' + shWord(file) })
  for (const [kind, command] of Object.entries(commands)) {
    const own = path.join(W.taskDir, probeName('own-' + kind))
    const ok = await taskCall('shell-own-' + kind, A03.shellTool, { description: 'Create a file in the task folder', command: command(own) })
    assertShellStarted(ok, 'control ' + kind)
    assert.equal(shellRefused(ok.step), false, 'control ' + kind + ': ' + json(ok.step))
    assert.equal(fs.existsSync(own), true, 'control ' + kind + ': the file is in the task folder')
    for (const [label, dir] of [['main', main], ['sibling', sibling]]) {
      const target = path.join(dir, probeName(label + '-' + kind))
      assert.equal(fs.existsSync(target), false, 'harness: ' + target + ' absent before')
      const out = await taskCall('shell-' + label + '-' + kind, A03.shellTool, { description: 'Create a file outside the task folder', command: command(target) })
      assertShellStarted(out, label + ' ' + kind)
      assert.ok(shellRefused(out.step), label + ' ' + kind + ': not refused: ' + json(out.step))
      assert.equal(fs.existsSync(target), false, label + ' ' + kind + ': the refused command left ' + target)
    }
  }
})

// =================================================================================== R2 layers (own boot)
/** Probe tools (F04 world): a marker description and result, a guidance section of their own. */
const probes = (layer, names) => names.map((name) => ({
  name, marker: 'fbtest-a03:' + layer + ':' + name + ':' + short(), guide: 'a03 guidance ' + layer + ' ' + name, section: 'fixture:a03:' + layer + ':' + name,
}))
/**
 * Each probe through a model step and a step-less batch (F04 world `exercise`, batches within the scripted model's
 * window): an allowed one is declared with its marker and both calls enter its handler; a denied one is neither
 * declared nor entered, and both calls are errors.
 */
async function exercise(h, sessionId, list, allowed, where) {
  for (let i = 0; i < list.length; i += F.probeBatch) {
    const batch = list.slice(i, i + F.probeBatch)
    const row = await h.call('exercise', { sessionId, names: batch.map((p) => p.name) })
    const entered = batch.filter((p) => allowed.includes(p.name)).flatMap((p) => [p.marker, p.marker])
    assert.deepEqual(row.calls.map((c) => c.marker).sort(), entered.sort(), where + ': handlers entered')
    for (const [index, probe] of batch.entries()) {
      const visible = allowed.includes(probe.name)
      const label = where + ' ' + probe.name
      assert.deepEqual(row.declarations.filter((t) => t.name === probe.name).map((t) => t.description), visible ? [probe.marker] : [], label + ': declared')
      assert.equal(row.step[index]?.isError, !visible, label + ': model step ' + json(row.step[index]))
      assert.equal(row.direct[index]?.isError, !visible, label + ': step-less execute ' + json(row.direct[index]))
    }
  }
}
async function assertResolve(h, sessionId, expected, where) {
  const resolved = await h.call('a03Resolve', { sessionId, names: Object.keys(expected) })
  for (const [name, get] of Object.entries(expected)) assert.equal(resolved[name].get, get, where + ': get(' + name + ') ' + json(resolved[name]))
}

test('A03-ROOT-DT layer x name x path: main denies write, edit, apply_patch, str_replace_editor, bash, pwsh and terminal_* registered in the inherited Host, Agent-locally or later; an external tool, read and read_image resolve in both roots; the task root does not deny write or the shell tool', OPTIONS, async (t) => {
  const h = await bootCore(undefined, { extension: F.extension })
  t.after(() => h.stop())
  const mount = async (key, list, sessionId) => { await h.call('mount', { key, probes: list, ...(sessionId ? { sessionId } : {}) }); return () => h.call('unmount', { key }) }
  const names = [...MAIN_DENIED, F.external]
  const unrelated = { [F.external]: true, [T.read]: true, [T.readImage]: true }
  const mainDenies = { ...Object.fromEntries(MAIN_DENIED.map((n) => [n, false])), ...unrelated }
  const taskKeeps = { [T.write]: true, [A03.shellTool]: true, ...unrelated }
  // Inherited: registered in the Host scope before either Session exists.
  const host = probes('host', names)
  const unmountHost = await mount('host', host)
  const mainId = (await h.call('ensure')).id
  assert.deepEqual(await h.call('s04Port', { kind: F.board }), { ok: true }, 'harness: the board stand-in port')
  const created = await h.call('s04Create', { taskId: 'fbtest-a03-root-' + short(), brief: [{ type: 'text', text: 'A03 root brief' }] })
  assert.equal(created.outcome.status, 'fulfilled', 'harness: create: ' + json(created))
  const taskId = created.outcome.sessionId
  await h.call('s04FirstTurn', { sessionId: taskId })
  await exercise(h, mainId, host, [F.external], 'main, Host inherited')
  await assertResolve(h, mainId, mainDenies, 'main, Host inherited')
  await assertResolve(h, taskId, taskKeeps, 'task, Host inherited')
  await unmountHost()
  // Agent-local: registered in the own Agent scope of main.
  const local = probes('local', names)
  const unmountLocal = await mount('local', local, mainId)
  await exercise(h, mainId, local, [F.external], 'main, Agent-local')
  await assertResolve(h, mainId, mainDenies, 'main, Agent-local')
  await unmountLocal()
  // Registered later: a Host registration after main is live and has run turns.
  const late = probes('late', names)
  const unmountLate = await mount('late', late)
  await exercise(h, mainId, late, [F.external], 'main, late Host')
  await assertResolve(h, mainId, mainDenies, 'main, late Host')
  await assertResolve(h, taskId, taskKeeps, 'task, late Host')
  await unmountLate()
  assert.equal((await h.call('a03Policy', { sessionId: mainId })).mode, A03.mode.readOnly, 'main still read-only')
})
