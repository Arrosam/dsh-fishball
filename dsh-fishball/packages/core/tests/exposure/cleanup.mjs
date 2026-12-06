/**
 * The one-time cleanup of a stored exposure.port (the lead's requirement, 2026-12-06): when core's main row starts
 * with exposure.port in its stored config, it removes that key once from its own profile entry through DSH's
 * configEditor service (entries() → the entry whose options.id is fishball-core; edit(entry, change), change(current)
 * answering the new config), after the row's fiber is active; exposure.url and every other field stay as stored.
 * With no stored exposure.port the editor is never called. An editor failure (edit rejects, no configEditor service,
 * no matching entry) is only logged and never stops the row.
 *
 * System level: a booted standalone Fishball DSH with core (../support/core-world.mjs, the wire area's world) and
 * ./cleanup-ext.mjs, which spies on DSH's own ConfigEditor and plays the editor's partition; missing isolates
 * configEditor for core's row by overlay (cordis's entry-local realm: core resolves no service).
 *
 * Technique: DT, stored exposure.port (present / absent) × editor (ok / rejects / missing / no entry), 8 rules.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep, until } from 'fishball-test-helpers/wait'
import { bootCore } from '../support/core-world.mjs'
import { wireHome } from '../wire/world.mjs'
import { CLEANUP, FIXTURE, HARNESS, ROUTE, SETTING } from './constants.mjs'
import { coreConfig, readExposure } from './world.mjs'

const T = { timeout: HARNESS.boot + HARNESS.connectMs }
const EXTENSION = path.join(import.meta.dirname, 'cleanup-ext.mjs')
const { ok, rejects, missing, noEntry } = CLEANUP.editor
const [group] = SETTING.url
const portKey = SETTING.legacyPort[1]

/** The stored config: core's world settings, an Exposed URL, Quick Access, and (port) the legacy exposure.port. */
const stored = (port) => {
  const base = { ...coreConfig(FIXTURE.urlNormalised), [SETTING.quickAccess[0]]: FIXTURE.quickAccess }
  return port ? { ...base, [group]: { ...base[group], [portKey]: CLEANUP.storedPort } } : base
}
/** A config without exposure.port, every other field as given. */
const withoutPort = (config) => { const { [portKey]: _, ...rest } = config[group]; return { ...config, [group]: rest } }

/** Boots core with the stored config and the editor partition; stopped after the case. */
async function boot(t, port, editor) {
  const h = await bootCore(wireHome(), {
    extension: EXTENSION,
    profileConfig: stored(port),
    env: { [CLEANUP.env]: editor },
    // No configEditor for core: its row's own isolate option (the loader's entry-local realm), so DSH's settings and
    // every other row keep theirs; turning DSH's config-editor row off would take settings and the sessions with it.
    overlay: editor === missing ? [{ id: CLEANUP.coreRow, isolate: { [CLEANUP.service]: true } }] : [],
  })
  t.after(() => h.stop())
  // Harness preconditions: DSH's editor is the spied one; core resolves it, or none when missing.
  assert.equal(await h.call('editorSpied'), true, 'the editor spy is not in force')
  assert.equal(await h.call('coreSeesEditor'), editor !== missing, 'core\'s view of configEditor is not the partition\'s')
  return h
}
/** The edit calls once `count` arrived (or the budget ran out), after a quiet period that would show more. */
async function editsAfter(h, count) {
  if (count > 0) await until(async () => (await h.call('editorCalls')).length >= count, HARNESS.connectMs, HARNESS.pollMs)
  await sleep(HARNESS.quietMs)
  return h.call('editorCalls')
}
/** The row still runs: its entry present and enabled, its fiber active, its Exposed URL answered as stored. */
async function assertRowRuns(h) {
  assert.deepEqual(await h.call('coreRow'), { present: true, disabled: false, fiberState: CLEANUP.fiberActive }, 'core\'s row stopped')
  const read = await readExposure({ h })
  assert.equal(read.status, ROUTE.ok, read.text)
  assert.equal(read.json?.url, FIXTURE.urlNormalised)
}

/** The failure was logged: a warning or error of core's own logger (its wording, and what of the error it names, are core's). */
async function assertLogged(h) {
  const warnings = (await h.call('logs')).filter((l) => CLEANUP.logTypes.includes(l.type))
  assert.ok(warnings.some((l) => l.name === CLEANUP.logger), 'the failure was not logged; warnings and errors: ' + JSON.stringify(warnings.map((l) => l.name + ': ' + l.text)))
}

/** Decision table: [stored port, editor, edits expected, extra check]. */
const RULES = Object.freeze([
  [true, ok, 1, async (h, [call]) => {
    assert.equal(call.id, CLEANUP.coreRow, 'edited another entry')
    assert.equal(call.fiberState, CLEANUP.fiberActive, 'edited before the row\'s fiber was active')
    assert.equal(call.current?.[group]?.[portKey], CLEANUP.storedPort, 'change(current) did not get the stored config')
    assert.deepEqual(call.next, withoutPort(call.current), 'change(current) changed more than exposure.port')
    const after = await h.call('storedConfig')
    assert.deepEqual(after, withoutPort(stored(true)), 'the stored config is not the old one without exposure.port')
  }],
  [true, rejects, 1, async (h, [call]) => {
    assert.equal(call.id, CLEANUP.coreRow, 'edited another entry')
    assert.equal(call.fiberState, CLEANUP.fiberActive, 'edited before the row\'s fiber was active')
    await assertLogged(h)
    assert.deepEqual(await h.call('storedConfig'), stored(true), 'the stored config changed')
  }],
  [true, missing, 0, assertLogged],
  [true, noEntry, 0, assertLogged],
  [false, ok, 0, async (h) => assert.deepEqual(await h.call('storedConfig'), stored(false), 'the stored config changed')],
  [false, rejects, 0],
  [false, missing, 0],
  [false, noEntry, 0],
])

export function registerCleanupCases() {
  for (const [port, editor, edits, check] of RULES) {
    const part = (port ? 'port stored' : 'no port') + ', editor ' + editor
    const expect = edits ? 'edit(fishball-core entry) once, after its fiber is active' : 'no edit call'
    caseTest('EXPOSE-PORT-CLEANUP-DT-01', part, 'core starts with ' + (port ? 'exposure.port ' + CLEANUP.storedPort : 'no exposure.port') + ' stored, editor ' + editor + ' → ' + expect + '; the row keeps running', T, async (t) => {
      const h = await boot(t, port, editor)
      const calls = await editsAfter(h, edits)
      assert.equal(calls.length, edits, 'edit calls: ' + JSON.stringify(calls))
      await check?.(h, calls)
      await assertRowRuns(h)
    })
  }
}
