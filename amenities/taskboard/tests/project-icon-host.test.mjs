// Main identity sync of the self-drawn icon (docs/project-icon.md "Main identity to core"), in the booted DSH world:
// the board calls fishballInstance.mainIcon.set({drawnIcon, iconColor, iconRevision}) on attach and whenever
// p_default's icon changes, null when main never had a drawing, {drawnIcon: null, iconColor: null, iconRevision} after a
// built-in pick clears one (docs/project-icon.md "Clearing (versioned)"), never again when unchanged; a core
// without mainIcon still binds. Also the page frame's Project entry fields. Written from the requirements only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, WAIT } from './system/constants.mjs'
import { Taskboard, sharedWorld, worldOptions } from './system/world.mjs'
import { iconRoute } from './ps1/system-helpers.mjs'
import { MAIN_ICON_LOG_ENV } from './project-icon-core.mjs'

const ICON = Object.freeze({ tool: 'set_project_icon', defaultId: 'p_default', ns: 'http://www.w3.org/2000/svg', builtIns: Object.freeze(['rocket', 'flag']) })
const SYNC = Object.freeze({ untilMs: 10_000, pollMs: 25, settleMs: 750 })
const svg = (children = '<rect x="2" y="2" width="20" height="20"/>') => '<svg xmlns="' + ICON.ns + '" viewBox="0 0 24 24">' + children + '</svg>'
const json = (value) => JSON.stringify(value)

const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbtest-main-icon-'))
const logFile = path.join(logDir, 'main-icon.jsonl')
const label = 'tb-project-icon-host'
let world
let home
after(async () => { await world?.then((tb) => tb.w.stop()).catch(() => {}); removeHome(home, label); fs.rmSync(logDir, { recursive: true, force: true }) })
/** A world whose fake core offers mainIcon (./project-icon-core.mjs) instead of the plain fake core. */
function iconWorld() {
  return (world ??= (async () => {
    home = newHome(label)
    const options = worldOptions({ env: { [MAIN_ICON_LOG_ENV]: logFile } })
    options.overlay = options.overlay.map((row) => (row.insert ? { insert: row.insert.map((item) => (item.id === FAKE_CORE.row ? { ...item, name: path.join(import.meta.dirname, 'project-icon-core.mjs') } : item)) } : row))
    const tb = new Taskboard(await bootWorld(home, options))
    await tb.startManager()
    return tb
  })())
}
const sent = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
async function nextSent(count, why) {
  assert.ok(await until(() => sent().length > count, SYNC.untilMs, SYNC.pollMs), why + ': mainIcon.set called; sent ' + json(sent()))
  return sent()
}
const drawAsMain = (tb, args) => tb.call('tool', { sessionId: tb.manager, name: ICON.tool, args })
const storedDefault = async (tb) => (await tb.storedBoard()).projects.find((p) => p.id === ICON.defaultId)

test('ICON-HOST-ST-01 mainIcon.set: attach (null without a drawing), each change of p_default, a versioned clear after a built-in pick, never for an unchanged value', { timeout: WAIT.testMs }, async () => {
  const tb = await iconWorld()
  const attached = await nextSent(0, 'on attach')
  assert.deepEqual(attached.map((e) => e.value), [null], 'attach with no drawing sends null once: ' + json(attached))
  assert.equal(attached[0].argCount, 1)

  const first = await drawAsMain(tb, { svg: svg(), color: 'mint' })
  assert.ok(!first.missing && !first.threw, json(first))
  assert.deepEqual([first.value?.ok, first.value?.projectId, first.value?.revision, first.value?.color], [true, ICON.defaultId, 1, 'mint'], json(first))
  const afterDraw = await nextSent(1, 'after the first drawing')
  const stored = await storedDefault(tb)
  assert.deepEqual(afterDraw.at(-1).value, { drawnIcon: stored.drawnIcon, iconColor: 'mint', iconRevision: 1 }, 'sends the stored three fields')
  assert.equal(afterDraw.length, 2, 'one call per change: ' + json(afterDraw))

  // The page frame's Project entry carries the same three fields.
  const frame = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
  const entry = frame?.board?.projects?.find((p) => p.id === ICON.defaultId)
  assert.deepEqual([entry?.drawnIcon, entry?.iconColor, entry?.iconRevision], [stored.drawnIcon, 'mint', 1], 'frame entry: ' + json(entry))

  // An identical drawing still bumps the revision, so it is a change.
  assert.equal((await drawAsMain(tb, { svg: svg() })).value?.revision, 2)
  const again = await nextSent(2, 'after the identical drawing')
  assert.deepEqual([again.at(-1).value?.iconRevision, again.at(-1).value?.iconColor], [2, 'mint'], 'colour kept on replacement: ' + json(again.at(-1)))

  // Refusals change nothing and send nothing.
  const count = sent().length
  assert.equal((await drawAsMain(tb, { svg: svg('<script/>') })).value?.code, 'invalid_svg')
  assert.equal((await drawAsMain(tb, { svg: svg(), color: 'red' })).value?.code, 'invalid_color')
  await sleep(SYNC.settleMs)
  assert.equal(sent().length, count, 'refusals send nothing: ' + json(sent().slice(count)))

  // A Project's own drawing or a non-Default change does not resend main's icon.
  const p = await tb.createProject('fbtest icon host project ' + Date.now())
  await iconRoute(tb, { projectId: p.id, icon: ICON.builtIns[0] })
  await sleep(SYNC.settleMs)
  assert.equal(sent().length, count, 'unrelated Project changes send nothing: ' + json(sent().slice(count)))

  // The owner's built-in pick clears main's drawing at the next revision (2 -> 3): the versioned clear is sent once;
  // a further pick (still no drawing, revision kept) sends nothing.
  const picked = await iconRoute(tb, { projectId: ICON.defaultId, icon: ICON.builtIns[0] })
  assert.equal(picked.status, 200, picked.text)
  const cleared = await nextSent(count, 'after the built-in pick')
  assert.equal(cleared.length, count + 1, 'one call for the clear: ' + json(cleared.slice(count)))
  assert.deepEqual(cleared.at(-1).value, { drawnIcon: null, iconColor: null, iconRevision: 3 }, 'versioned clear after a built-in pick: ' + json(cleared.at(-1)))
  assert.equal((await storedDefault(tb)).iconRevision, 3, 'the stored revision advanced with the clear')
  const afterPick = sent().length
  assert.equal((await iconRoute(tb, { projectId: ICON.defaultId, icon: ICON.builtIns[1] })).status, 200)
  await sleep(SYNC.settleMs)
  assert.equal(sent().length, afterPick, 'unchanged (still cleared) is not resent: ' + json(sent().slice(afterPick)))
  assert.equal((await storedDefault(tb)).iconRevision, 3, 'a pick without a drawing keeps the revision')

  // Drawing again after the pick: the revision continues at clear + 1, colour was cleared.
  const redraw = await drawAsMain(tb, { svg: svg() })
  assert.deepEqual([redraw.value?.ok, redraw.value?.revision, redraw.value?.color], [true, 4, null], json(redraw))
  const last = await nextSent(afterPick, 'after redrawing')
  assert.deepEqual([last.at(-1).value?.iconRevision, last.at(-1).value?.iconColor], [4, null], json(last.at(-1)))
  assert.ok(last.at(-1).value?.drawnIcon, 'the new drawing is sent: ' + json(last.at(-1)))
})

const plain = sharedWorld('tb-project-icon-no-main-icon')
test('ICON-HOST-EP-01 a core without mainIcon still binds: main sees set_project_icon and a drawing succeeds', { timeout: WAIT.testMs }, async () => {
  const tb = await plain()
  assert.deepEqual(await tb.call('visibleTools', { sessionId: tb.manager, names: [ICON.tool] }), { [ICON.tool]: true })
  const out = await drawAsMain(tb, { svg: svg(), color: 'blue' })
  assert.deepEqual([out.value?.ok, out.value?.projectId, out.value?.color], [true, ICON.defaultId, 'blue'], json(out))
  const stored = await storedDefault(tb)
  assert.deepEqual([stored.iconColor, stored.iconRevision], ['blue', 1])
})
