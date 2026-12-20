// C5 detach (docs/project-icon.md "Clearing (versioned)": null (unversioned) is sent when the board detaches): in the booted
// DSH world with the mainIcon fake core (./project-icon-core.mjs), disabling the taskboard row (the amenity disposes and
// leaves core) sends fishballInstance.mainIcon.set(null) once when the board had published a drawing; re-enabling it
// publishes main's stored value again. State-transition rows written from the requirements only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, SUBJECT, WAIT } from './system/constants.mjs'
import { Taskboard, worldOptions } from './system/world.mjs'
import { MAIN_ICON_LOG_ENV } from './project-icon-core.mjs'

const DET = Object.freeze({ tool: 'set_project_icon', defaultId: 'p_default', ns: 'http://www.w3.org/2000/svg', untilMs: 15_000, pollMs: 25, settleMs: 1_000 })
const svg = '<svg xmlns="' + DET.ns + '" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20"/></svg>'
const json = (value) => JSON.stringify(value)

const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbtest-main-icon-detach-'))
const logFile = path.join(logDir, 'main-icon.jsonl')
const label = 'tb-project-icon-detach'
let world
let home
after(async () => { await world?.then((tb) => tb.w.stop()).catch(() => {}); removeHome(home, label); fs.rmSync(logDir, { recursive: true, force: true }) })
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
async function settledFrom(from) {
  // Wait for the calls to stop arriving (no new line for one settle window).
  let n = -1
  while (sent().length !== n) { n = sent().length; await sleep(DET.settleMs) }
  return sent().slice(from)
}
async function rowEnabled(tb, enabled) {
  assert.equal(await tb.call('setRowEnabled', { id: SUBJECT.name, enabled }), true, 'setRowEnabled ' + enabled)
  const ok = await until(async () => (await tb.call('rows', { ids: [SUBJECT.name] }))[0]?.disabled === !enabled, DET.untilMs, DET.pollMs)
  assert.ok(ok, 'taskboard row ' + (enabled ? 'enabled' : 'disabled'))
}
const storedDefault = async (tb) => (await tb.storedBoard()).projects.find((p) => p.id === DET.defaultId)

test('C5-DETACH-ST-01 detach sends null once after a published drawing; re-attach republishes main\'s value', { timeout: WAIT.testMs }, async () => {
  const tb = await iconWorld()
  assert.ok(await until(() => sent().length > 0, DET.untilMs, DET.pollMs), 'attach publishes')
  const attach = await settledFrom(0)
  assert.deepEqual(attach.map((e) => e.value), [null], 'attach without a drawing: ' + json(attach))

  // State: attached, no drawing ever. Detach must not send a non-null value; record what it sends.
  let from = sent().length
  await rowEnabled(tb, false)
  const detachNoDrawing = await settledFrom(from)
  assert.ok(detachNoDrawing.every((e) => e.value === null), 'detach without a drawing sends no value other than null: ' + json(detachNoDrawing))
  assert.ok(detachNoDrawing.length <= 1, 'detach without a drawing sends at most one null: ' + json(detachNoDrawing))

  from = sent().length
  await rowEnabled(tb, true)
  await tb.startManager(tb.manager)
  const reattachEmpty = await settledFrom(from)
  assert.deepEqual(reattachEmpty.map((e) => e.value), [null], 're-attach without a drawing publishes null once: ' + json(reattachEmpty))

  // Draw as main: published once.
  from = sent().length
  const drawn = await tb.call('tool', { sessionId: tb.manager, name: DET.tool, args: { svg, color: 'amber' } })
  assert.equal(drawn.value?.ok, true, 'drawing as main: ' + json(drawn))
  const published = await settledFrom(from)
  const stored = await storedDefault(tb)
  const value = { drawnIcon: stored.drawnIcon, iconColor: 'amber', iconRevision: stored.iconRevision }
  assert.deepEqual(published.map((e) => e.value), [value], 'the drawing is published once')

  // Detach after a published drawing: exactly one null (one argument).
  from = sent().length
  await rowEnabled(tb, false)
  const detached = await settledFrom(from)
  assert.deepEqual(detached.map((e) => e.value), [null], 'detach sends mainIcon.set(null) once: ' + json(detached))
  assert.equal(detached[0].argCount, 1, 'one argument')

  // Re-attach: main's stored value again.
  from = sent().length
  await rowEnabled(tb, true)
  await tb.startManager(tb.manager)
  const reattached = await settledFrom(from)
  assert.deepEqual(reattached.map((e) => e.value), [value], 're-attach republishes {drawnIcon, iconColor, iconRevision}: ' + json(reattached))

  // A second detach cycle repeats the single null.
  from = sent().length
  await rowEnabled(tb, false)
  assert.deepEqual((await settledFrom(from)).map((e) => e.value), [null], 'second detach sends null once')
  await rowEnabled(tb, true)
})