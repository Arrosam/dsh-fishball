/**
 * T06 (carry truly usable attachments into the task), fishball-core's half on a booted DSH with core: the task preset
 * gives a task Session main's file read tools (R1; A03 adds write and the shell tool), the task tool root lets `read` and `read_image` through while it
 * keeps its denials (R2), and the brief a board hands to taskSessions.create reaches the task Agent as one follow-up whose
 * content is the brief itself, image and file blocks included (R4). Attachments are REAL: saved through DSH's own
 * attachment store, so a task can follow the handle DSH projects and read the stored copy. Written from the split task's
 * requirements only; core's src/ is a black box (the patch file is read as DSH parses it).
 *
 * Requirement facts restated:
 * - R1 Row 'preset-fishball-task' (preset id 'fishball-task') mounts '@deepseek-ai/dsh-tool-fs' with read and readImage
 *   on (T06: the task can open what the owner attached), the task root 'fishball-core/task-tool-registry' and main's
 *   built-in compaction group; no ask-user or other tool plugin. A03 (DESIGN §41.3) supersedes T06's read-only file
 *   tools: the same dsh-tool-fs row now has write on and edit off, and DSH's shell tool row runs on this platform
 *   (dsh-tool-bash; dsh-tool-pwsh on win32). Main's preset 'fishball' is unchanged (its rows as of 8ab532e3a, before T06).
 * - R2 In a task scope 'read' and 'read_image' are declared and executable; 'ask_user_question' and main root's
 *   denials (run_code, subagents, agent messaging, skill, CUA) stay denied.
 * - R4 create({taskId, brief}) with image and file blocks: the one follow-up handed to the task Agent is {role 'user',
 *   content deep-equal to the brief (types, order, attachment ids), source {kind 'fishball-task-brief', taskId}}, no
 *   receiptId anywhere.
 * - DSH 0.3.0-rc.2: durable refs are content-addressed ('sha256:' + 64 hex) and global; DSH projects a file block to a
 *   handle naming a readable path ('saved at "<path>"'); only a Session with a file read tool can open it.
 *
 * Assumptions (stated, not read from the code):
 * - 'Executable' is checked step-less through DSH's batch (tools.execute), as the model's call runs; a tool the scope
 *   does not resolve answers isError.
 * - The scripted model is made image-capable (t06/world.mjs prepare): DSH's read_image refuses on a text-only model,
 *   a model gate outside T06, and DSH hands an image natively only to an image-capable model. 'The model sees the
 *   image' is read from the request DSH hands the model adapter: an image block of that ref, or one carrying exactly the
 *   ref's stored bytes (whichever form DSH's request takes). read_image is also run on an image's stored copy.
 *
 * Techniques: EP (preset rows: file tool / task root / compaction / anything else; brief block classes: text, image,
 * file, zero-byte file, interleaved), BVA (a zero-byte file; one image only; one file only), decision table (tool ×
 * scope (main, task) → declared and executable or denied), state transition (brief created → bound → handed over → first
 * turn → the task follows the handle and reads the stored copy).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { bootCore } from './support/core-world.mjs'
import { corePatchRows, resolvedWith } from './support/core-static.mjs'
import { T06, assertDurable, emptyFilePart, filePart, imagePart, text } from './t06/data.mjs'

const F = Object.freeze({
  extension: path.join(import.meta.dirname, 't06', 'world.mjs'),
  row: Object.freeze({ task: 'preset-fishball-task', main: 'preset-fishball' }),
  preset: Object.freeze({ task: 'fishball-task', main: 'fishball', module: '@deepseek-ai/dsh-agent-preset' }),
  fs: '@deepseek-ai/dsh-tool-fs', taskRoot: 'fishball-core/task-tool-registry', group: 'cordis:group',
  readOnly: Object.freeze({ read: true, readImage: true, write: false, edit: false }),
  /** A03: the task's file tools: T06's reads kept, write on, edit (and so apply_patch) off. */
  taskFs: Object.freeze({ read: true, readImage: true, write: true, edit: false }),
  /** A03: DSH's shell tool plugin rows; the platform's own runs, the other (when listed) is disabled here. */
  shellRows: Object.freeze({ own: process.platform === 'win32' ? '@deepseek-ai/dsh-tool-pwsh' : '@deepseek-ai/dsh-tool-bash', other: process.platform === 'win32' ? '@deepseek-ai/dsh-tool-bash' : '@deepseek-ai/dsh-tool-pwsh' }),
  /** DSH tool plugins a task preset must not mount besides dsh-tool-fs and the platform shell row (A03). */
  toolPrefix: '@deepseek-ai/dsh-tool-', askUser: '@deepseek-ai/dsh-tool-ask-user',
  tools: Object.freeze({ read: 'read', readImage: 'read_image', write: 'write', edit: 'edit', applyPatch: 'apply_patch', ask: 'ask_user_question' }),
  /** A03 (DESIGN §41.3): DSH's shell tool, `bash` (`pwsh` on win32, DSH's convention); a task declares it, main never. */
  shell: process.platform === 'win32' ? 'pwsh' : 'bash',
  /** Main root's denials a task scope keeps (S01/F04a) besides ask_user_question. */
  rootDenied: Object.freeze(['run_code', 'subagent', 'subagent_fork', 'list_agents', 'send_message', 'wait_agent', 'skill', 'cua']),
  brief: Object.freeze({ kind: 'fishball-task-brief', idPrefix: 'fb_brief_', role: 'user', runtimeKind: 'runtime-context' }),
  userMessage: 'user/message', board: 'ok',
  /** DSH 0.3.0-rc.2 dsh-llm fileHandleText: '... saved at "<path>". Read that path ...'. */
  handle: /saved at "((?:[^"\\]|\\.)*)"/g,
})
/**
 * Main's preset rows as of 8ab532e3a (before T06): the registry root, the read-only file tools, DSH's ask tool and
 * the built-in compaction group. R1: unchanged.
 */
const COMPACTION = Object.freeze({
  id: 'compaction', name: F.group, group: true, isolate: { compaction: true },
  config: [{ id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' }, { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' }],
})
const MAIN_PLUGINS = Object.freeze([
  { id: 'tool-registry-native', name: 'fishball-core/tool-registry' },
  { id: 'tool-fs', name: F.fs, config: { ...F.readOnly } },
  { id: 'tool-ask-user', name: F.askUser },
  COMPACTION,
])
const OPTIONS = Object.freeze({ timeout: 240_000 })
const json = (value) => JSON.stringify(value)
const short = () => crypto.randomUUID().slice(0, 8)
const marker = (label) => 't06:' + label + ':' + crypto.randomUUID()
const taskIdOf = (label) => 'fbtest-t06-' + label + '-' + short()
const plain = (value) => JSON.parse(JSON.stringify(value))

// =================================================================================== R1 static
/** Core's top-level inserted rows, as DSH parses the bundle patch. */
async function insertedTop() { return (await corePatchRows()).flatMap((p) => p?.insert ?? []) }
function onlyRow(rows, id) {
  const found = rows.filter((r) => r?.id === id)
  assert.equal(found.length, 1, 'one ' + id + ' row: ' + json(found))
  return plain(found[0])
}

test('T06-R1 + A03 EP/DT patch: preset-fishball-task (id fishball-task) mounts dsh-tool-fs {read, readImage on (T06); write on, edit off (A03)}, the platform shell tool row, foreground only (A03), the task root and main\'s compaction group, and nothing else', async () => {
  const top = await insertedTop()
  const task = onlyRow(top, F.row.task)
  const main = onlyRow(top, F.row.main)
  assert.equal(task.name, F.preset.module)
  assert.equal(task.config.id, F.preset.task)
  const plugins = task.config.plugins
  assert.ok(Array.isArray(plugins), 'the task preset lists plugins: ' + json(task))
  const fsRows = plugins.filter((r) => r.name === F.fs)
  assert.equal(fsRows.length, 1, 'one dsh-tool-fs row: ' + json(plugins))
  assert.deepEqual(fsRows[0].config, F.taskFs, 'read and read_image on (the owner\'s attachments stay readable), write on, edit off')
  assert.deepEqual(main.config.plugins.find((r) => r.name === F.fs).config, F.readOnly, 'main\'s file tools stay read-only')
  // Decision table, shell rows x platform: this platform's shell tool row runs; the other one, when listed, does not.
  const enabledHere = async (row) => !(await resolvedWith(row.disabled ?? false, null))
  const own = plugins.filter((r) => r.name === F.shellRows.own)
  assert.equal(own.length, 1, 'one ' + F.shellRows.own + ' row: ' + json(plugins))
  assert.equal(await enabledHere(own[0]), true, F.shellRows.own + ' runs on ' + process.platform)
  for (const row of plugins.filter((r) => r.name === F.shellRows.other)) assert.equal(await enabledHere(row), false, F.shellRows.other + ' must not run on ' + process.platform)
  // A03: the task's shell runs in the foreground only, on every shell row it lists.
  for (const row of plugins.filter((r) => r.name === F.shellRows.own || r.name === F.shellRows.other)) assert.equal(row.config?.enableRunInBackground, false, row.name + ': enableRunInBackground must be false: ' + json(row))
  assert.deepEqual(plugins.filter((r) => r.name === F.taskRoot).length, 1, 'the task tool root: ' + json(plugins))
  const groups = plugins.filter((r) => r.name === F.group)
  assert.deepEqual(groups, [COMPACTION], 'main\'s built-in compaction group, unchanged')
  assert.deepEqual(groups[0], main.config.plugins.find((r) => r.name === F.group), 'the same group as main\'s')
  // Decision table: every other row class is absent (ask-user, an edit-capable, terminal or any other tool plugin, anything else).
  const allowed = [F.group, F.fs, F.taskRoot, F.shellRows.own, F.shellRows.other]
  assert.deepEqual(plugins.map((r) => r.name).filter((n) => !allowed.includes(n)), [], 'only file tools, shell, root and compaction rows: ' + json(plugins))
  assert.ok(!json(task).includes(F.askUser), 'no ask-user row')
  assert.deepEqual(plugins.filter((r) => r.name.startsWith(F.toolPrefix) && !allowed.includes(r.name)), [], 'no other DSH tool plugin')
})

test('T06-R1 EP patch: main\'s preset-fishball (id fishball) is unchanged: registry root, read-only dsh-tool-fs, ask-user, compaction', async () => {
  const main = onlyRow(await insertedTop(), F.row.main)
  assert.equal(main.name, F.preset.module)
  assert.equal(main.config.id, F.preset.main)
  assert.deepEqual(main.config.plugins, MAIN_PLUGINS)
})

// =================================================================================== the booted world
/** Brief variants (EP/BVA): each a list of part descriptions saved through DSH's store; `mark` sits in its first text. */
const FILE_BODY = (label) => 'fbtest-t06 file body ' + label + '\nline 2 ✓\n'
const VARIANTS = Object.freeze({
  mixed: (mark) => [text('Fishball task brief ' + mark), imagePart('shot.png', 2, 1), filePart('reproduction.txt', FILE_BODY('mixed ' + mark)), text('  trailing  ')],
  imageOnly: (mark) => [text('brief ' + mark), imagePart(undefined, 1, 2, [0xcc, 0x33, 0x00, 0xff])],
  fileOnly: (mark) => [text('brief ' + mark), filePart('only.txt', FILE_BODY('only ' + mark))],
  interleaved: (mark) => [text('brief ' + mark), filePart('a.txt', FILE_BODY('a ' + mark)), imagePart('one.png', 3, 1), filePart('b.log', FILE_BODY('b ' + mark)), imagePart('two.png', 1, 3, [0x00, 0xff, 0x00, 0xff]), text('between'), emptyFilePart('empty.txt')],
  zeroByte: (mark) => [text('brief ' + mark), emptyFilePart('zero.bin')],
})

const W = {}
before(async () => {
  W.h = await bootCore(undefined, { extension: F.extension })
  W.mainId = (await W.h.call('ensure')).id
  W.mainRequests = await W.h.call('turn', { sessionId: W.mainId, text: marker('main') })
  assert.equal(await W.h.call('t06Store'), true, 'harness: DSH\'s attachment store is mounted')
  assert.deepEqual(await W.h.call('s04Port', { kind: F.board }), { ok: true }, 'harness: the board stand-in port')
})
after(() => W.h?.stop())
const call = (op, args) => W.h.call(op, args)

/** Saves `parts`, hands them to a new task as its brief (the board's create) and waits for its first turn. */
async function briefTask(label, parts) {
  const blocks = await call('t06Blocks', { parts })
  assertDurable(blocks, label + ': harness, DSH\'s refs')
  const taskId = taskIdOf(label)
  const from = await call('s04RequestCount')
  const out = await call('s04Create', { taskId, brief: blocks })
  assert.equal(out.outcome.status, 'fulfilled', label + ': create: ' + json(out))
  const sessionId = out.outcome.sessionId
  const first = await call('s04FirstTurn', { sessionId })
  return { taskId, blocks, sessionId, first, events: await call('logEvents', { sessionId }), requests: await call('s04Requests', { sessionId, from }) }
}
const userMessages = (events) => events.filter((e) => e.type === F.userMessage)
const briefsOf = (events) => userMessages(events).filter((e) => e.data?.source?.kind === F.brief.kind)

function assertBriefMessage(task, where) {
  const briefs = briefsOf(task.events)
  assert.equal(briefs.length, 1, where + ': one brief message: ' + json(userMessages(task.events).map((e) => e.data.source)))
  const users = userMessages(task.events).filter((e) => e.data?.source?.kind !== F.brief.runtimeKind)
  assert.equal(users[0]?.seq, briefs[0].seq, where + ': the brief is the first user message')
  const m = briefs[0].data
  assert.equal(m.role, F.brief.role, where + ': role')
  assert.deepEqual(m.source, { kind: F.brief.kind, taskId: task.taskId }, where + ': source')
  assert.deepEqual(m.content, task.blocks, where + ': content deep-equal to the brief (types, order, attachment ids)')
  assert.deepEqual(m.content.map((b) => b.type), task.blocks.map((b) => b.type), where + ': types in order')
  assert.deepEqual(m.content.map((b) => b.attachment?.attachmentId ?? null), task.blocks.map((b) => b.attachment?.attachmentId ?? null), where + ': attachment ids in order')
  assertDurable(m.content, where + ': the task message')
  assert.ok(!json(task.events).includes(T06.receipt), where + ': a receiptId in the task log')
}

// =================================================================================== R4
for (const [label, variant] of Object.entries(VARIANTS)) {
  test('T06-R4 EP/BVA brief ' + label + ': the one follow-up to the task Agent is {role user, content = the brief (types, order, attachment ids), source fishball-task-brief + taskId}; no receiptId', OPTIONS, async () => {
    const task = await briefTask(label, variant(marker(label)))
    assert.equal(task.first.ended, true, label + ': the brief started a turn that ended: ' + json(task.first))
    assertBriefMessage(task, label)
  })
}

// =================================================================================== R1 + R2 in a real task scope
// A03 (DESIGN §41.3) supersedes T06's 'a task denies write': a task now declares write and the shell tool; edit and
// apply_patch stay denied, and main declares neither write, edit nor the shell tool.
test('T06-R1/R2 + A03 DT tools × scope: a task Session declares read and read_image (main\'s config) plus write and the shell tool (A03), and denies edit, apply_patch, ask_user_question and main root\'s denials; main still declares read, read_image and ask_user_question, and not write, edit or the shell tool', OPTIONS, async () => {
  const [mainFirst] = W.mainRequests
  for (const name of [F.tools.read, F.tools.readImage, F.tools.ask]) assert.ok(mainFirst.tools.includes(name), 'main declares ' + name + ': ' + mainFirst.tools)
  for (const name of [F.tools.write, F.tools.edit, F.shell]) assert.ok(!mainFirst.tools.includes(name), 'main declares ' + name)
  const task = await briefTask('scope', VARIANTS.fileOnly(marker('scope')))
  const [first] = task.requests
  assert.ok(first, 'the brief reached the model: ' + json(task.first))
  for (const name of [F.tools.read, F.tools.readImage, F.tools.write, F.shell]) assert.equal(first.tools.filter((t) => t === name).length, 1, 'the task declares ' + name + ' once: ' + first.tools)
  for (const name of [F.tools.edit, F.tools.applyPatch, F.tools.ask, ...F.rootDenied]) assert.ok(!first.tools.includes(name), 'the task declares ' + name + ': ' + first.tools)
  for (const name of [F.tools.edit, F.tools.applyPatch, F.tools.ask, ...F.rootDenied]) {
    const out = await call('t06Direct', { sessionId: task.sessionId, tool: name, args: {} })
    assert.equal(out.settled, true, name + ' must not wait: ' + json(out))
    assert.equal(out.isError, true, name + ' runs in a task scope: ' + json(out))
  }
})

// =================================================================================== truly usable: follow the handle
test('T06-R1/R4 ST usable: brief with two images + file + zero-byte file → the task\'s first model request carries each image natively (an image block of that ref / those stored bytes) and each file\'s handle with a path; the task\'s read opens that stored copy (exact text; zero bytes read empty, not an error) and read_image runs on an image\'s stored copy', OPTIONS, async () => {
  const mark = marker('usable')
  const body = FILE_BODY('usable ' + mark)
  const parts = [text('brief ' + mark), imagePart('usable.png', 2, 2), filePart('usable.txt', body), imagePart(undefined, 3, 2, [0x10, 0x20, 0x30, 0xff]), emptyFilePart('usable-empty.txt')]
  const task = await briefTask('usable', parts)
  assertBriefMessage(task, 'usable')
  // The model sees each image itself: the task's FIRST request holds, in a user message, one image block that is that ref
  // (same attachment id) or carries exactly its stored bytes (sha256 of DSH's stored copy), with its media type.
  const [firstImages] = await call('t06ModelImages', { sessionId: task.sessionId })
  assert.ok(Array.isArray(firstImages), 'harness: the task\'s first request was seen')
  const images = task.blocks.filter((b) => b.type === T06.kind.image)
  assert.equal(images.length, 2, 'harness: two image blocks')
  for (const [i, { attachment }] of images.entries()) {
    const stored = await call('t06StoredSha256', { attachment })
    const native = firstImages.filter((b) => b.attachmentId === attachment.attachmentId || b.dataSha256 === stored)
    assert.equal(native.length, 1, 'image ' + i + ' reached the model natively, once: ' + json({ attachment, stored, firstImages }))
    assert.equal(native[0].role, F.brief.role, 'image ' + i + ': in a user message')
    assert.equal(native[0].mediaType, attachment.mediaType, 'image ' + i + ': media type')
  }
  assert.equal(firstImages.length, images.length, 'no other image block in the first request: ' + json(firstImages))
  const seen = task.requests.flatMap((r) => [r.texts, ...r.last.map((m) => m.text)])
  const paths = [...new Set(seen.flatMap((t) => [...String(t).matchAll(F.handle)].map((m) => JSON.parse('"' + m[1] + '"'))))]
  assert.equal(paths.length, 2, 'a readable handle per file block in the task\'s requests: ' + json(seen).slice(0, 4000))
  const [full, empty] = paths
  const read = await call('t06Direct', { sessionId: task.sessionId, tool: F.tools.read, args: { file_path: full } })
  assert.deepEqual([read.settled, read.resolved, read.isError], [true, true, false], 'read of the stored copy: ' + json(read))
  for (const line of body.trim().split('\n')) assert.ok(read.text.includes(line), 'read returns the file text: ' + json(read))
  const zero = await call('t06Direct', { sessionId: task.sessionId, tool: F.tools.read, args: { file_path: empty } })
  assert.deepEqual([zero.settled, zero.resolved, zero.isError], [true, true, false], 'read of the zero-byte stored copy: ' + json(zero))
  const imagePath = await call('t06ImagePath', { attachment: images[0].attachment })
  assert.equal(typeof imagePath, 'string', 'harness: the image\'s stored copy has a host path')
  const shown = await call('t06Direct', { sessionId: task.sessionId, tool: F.tools.readImage, args: { file_path: imagePath } })
  assert.deepEqual([shown.settled, shown.resolved, shown.isError], [true, true, false], 'read_image of the stored image: ' + json(shown))
})