// Script watches (kind "poll") are gone from the running board: no session can create, reuse or re-arm one, nothing runs a
// saved script, and no tool, prompt, export or dependency of the package speaks of one. Written from the approved
// requirements alone (docs/design/remove-script-watch). Stored boards that still hold one: script-watch-retired.test.mjs.
// Techniques: decision table (role x surface), EP (who defines or reuses a script; an arm's kind), BVA (an arm's due time).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { WATCH_TOOL } from '../src/watch/contract.js'
import { emptyDoc } from '../src/store.js'
import { saveWatch } from '../src/watches.js'
import { P, T1, json, refused, world } from './ps1-worker/world.mjs'
import { POLL_DEF, armOf, at, boardOf, card, pollHook, sessionOf, timerHook } from './script-watch/world.mjs'
import { TB2A, evaluateContexts, guideText } from './tb2a/world.mjs'
import { START, v4World } from './v4-support.mjs'

const WRITER = 'taskboard_write_watch_hook'
const INVALID = 'invalid-input'
const { tool: T, status: S } = TB2A
const PACKAGE = path.join(import.meta.dirname, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(PACKAGE, 'package.json'), 'utf8'))
const TIMER = timerHook(1)
const watching = () => boardOf({ hooks: [TIMER], tasks: [card(1, armOf(TIMER), { led: true })] })

/** What each role's session is given: its tools and every text of them and of its prompt. */
const ROLES = Object.freeze({
  main: (w) => w.infoOf(P.default),
  Project: (w) => w.infoOf(P.own),
  Task: (w) => w.taskInfoOf(T1.own),
  'watching Task': (w) => w.taskInfoOf(at(1)),
})
for (const taskSessions of [true, false]) for (const [role, infoOf] of Object.entries(ROLES)) {
  test('SR-1 ' + role + ' (taskSessions ' + taskSessions + ') has no tool that writes a watch hook, and no text that names it or asks for a check script', async (t) => {
    const info = await infoOf(await world(t, { doc: watching(), taskSessions }))
    assert.ok(info.tools.size > 0, 'precondition: the role has tools')
    assert.equal(info.tools.has(WRITER), false)
    const texts = [...[...info.tools.values()].map(({ name, description, parameters }) => name + ': ' + description + ' ' + json(parameters)), guideText(info), ...evaluateContexts(info).map(({ text }) => text)]
    for (const text of texts) {
      assert.ok(!text.includes(WRITER), text)
      assert.doesNotMatch(text, /\b(?:write|save|run)\b[^.]{0,40}\bscript|\bcheck script|\bintervalMs\b|"poll"/i)
    }
  })
}

test('SR-2 a Project session keeps its one refusal-only entry, taskboard_project', async (t) => {
  const w = await world(t, { doc: watching() })
  const before = json(w.doc())
  refused(await w.manage(P.own, T.project, { action: 'create', name: 'fbtest', goal: 'g', criteria: 'c', background: 'b' }), 'project-create-main-only')
  refused(await w.manage(P.own, T.project, { action: 'start', id: P.child }), 'project-not-allowed')
  assert.equal(json(w.doc()), before)
})

/** [who, what they try with a script]: every path that takes a watch or a definition. */
const own = (hook) => (w) => w.own(at(1), 'taskboard_watch_own', { taskId: at(1), hook })
const TRIES = Object.freeze([
  ['the task\'s own session', own(POLL_DEF), 'hook.kind'],
  ['the task\'s own session, with a timer\'s delay as well', own({ ...POLL_DEF, delayMs: 60_000 }), 'hook.kind'],
  ['a new watching task', (w) => w.manage(P.own, T.add, { tasks: [{ title: 'fbtest new', kind: 'watching', status: S.watching, watch: POLL_DEF }] })],
  ['a new watching task of main', (w) => w.manage(P.default, T.add, { tasks: [{ title: 'fbtest new', kind: 'watching', status: S.watching, watch: { schema: 2, ...POLL_DEF } }] })],
  ['a conversion', (w) => w.manage(P.own, T.watchConvert, { id: at(1), watch: POLL_DEF })],
])
for (const [who, act, field] of TRIES) {
  test('SR-3 a script definition from ' + who + ' is refused ' + INVALID + ' and changes nothing', async (t) => {
    const w = await world(t, { doc: watching() })
    const before = json([w.doc().tasks, w.doc().watchHooks])
    refused(await act(w), INVALID, field)
    assert.equal(json([w.doc().tasks, w.doc().watchHooks]), before)
  })
}
test('SR-4 no definition of a script is saved, whatever its interval', () => {
  for (const intervalMs of [59_999, 60_000, 86_400_000, 86_400_001]) {
    assert.throws(() => saveWatch(emptyDoc(), { ...POLL_DEF, intervalMs }, { at: START, newId: (prefix) => prefix + 1 }), { code: INVALID }, String(intervalMs))
  }
})
test('SR-5 the task\'s own session cannot arm a script by the id of a stored definition', async (t) => {
  const w = await v4World(t, { doc: boardOf({ hooks: [pollHook(1), TIMER], tasks: [card(1, armOf(TIMER), { led: true })] }) })
  const before = json([w.doc().tasks, w.doc().watchHooks])
  const rearm = (hookId) => w.service.update({ id: at(1), status: S.watching, watch: { hookId } }, { agent: { id: sessionOf(at(1)) } })
  await assert.rejects(rearm(pollHook(1).id))
  assert.equal(json([w.doc().tasks, w.doc().watchHooks]), before)
  assert.equal((await rearm(TIMER.id)).ok, true, 'control: a timer\'s is taken')
})

for (const [label, watch] of [
  ['a script', armOf(pollHook(1))], ['an unknown kind', { ...armOf(TIMER), kind: 'fbtest-later' }], ['no kind and no definition', { ...armOf(TIMER), kind: undefined, hookId: 'wh_fbtest_gone' }],
]) {
  test('SR-6 a stored arm of ' + label + ' never fires, at its due time or a day later; a timer\'s fires on time', async (t) => {
    const dueAt = START + 60_000
    const w = await v4World(t, { doc: boardOf({ hooks: [pollHook(1), TIMER], tasks: [card(1, { ...watch, dueAt }), card(2, { ...armOf(TIMER), dueAt })] }) })
    const states = () => [1, 2].map((n) => w.task(at(n)).watch.state)
    await w.tick(59_999)
    assert.deepEqual(states(), ['armed', 'armed'], '1 ms before')
    await w.tick(1)
    assert.deepEqual(states(), ['armed', 'fired'], 'due')
    await w.tick(86_400_000)
    assert.deepEqual(states(), ['armed', 'fired'], 'a day later')
  })
}

test('SR-7 the service, the watch contract and the package carry nothing that writes or runs a script', async (t) => {
  const { service } = await v4World(t)
  assert.deepEqual(['saveWatchHook', 'checkWatchHook'].filter((name) => Object.hasOwn(service, name)), [])
  assert.deepEqual([WATCH_TOOL.writeWatchHook, Object.values(WATCH_TOOL).includes(WRITER)], [undefined, false])
  assert.deepEqual(['src/watch-runner.js', 'examples'].filter((name) => fs.existsSync(path.join(PACKAGE, name))), [])
  assert.deepEqual(manifest.files.filter((name) => name.startsWith('examples')), [])
  const named = ['dsh-bash-local', 'dsh-sandbox', 'dsh-tools'].filter((name) => Object.hasOwn(manifest.peerDependencies, '@deepseek-ai/' + name))
  assert.deepEqual(named, ['dsh-tools'])
})
