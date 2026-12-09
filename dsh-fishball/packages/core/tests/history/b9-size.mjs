/**
 * HT-SIZE: HISTORY-SIZE (owner, 2026-12-09). A completed compaction switches the manager to a successor only while the
 * manager's stored log (DSH's sessionPersistence.stat(id).sizeBytes, read in the attempt after the log is flushed) is
 * strictly larger than thresholdBytes(); at or below it nothing switches (no journal or generation, no archive, no
 * successor, the same manager) and the next completed compaction asks again. A size DSH does not report is not larger.
 * The threshold is core's main-row setting historyTrim.thresholdMB (a whole number >= 1, default 50, MB = 1,000,000
 * bytes; absent / non-integer / < 1 / non-number reads as 50), read live at each attempt.
 *
 * Levels: pure (history/config.js thresholdBytes, HISTORY_SIZE; main/config.js Config; main/constants.js
 * MAIN.setting.historyTrim) and the B6 rig (rotation.js over the fake session store, whose stat reports the size of the
 * session's real file). Techniques: BVA (size - 1 / size / size + 1; thresholdMB 0 / 1), EP (stored partitions; size
 * reported / absent), ST (threshold raised or lowered between attempts; a log that grows past the threshold; asked again
 * at every compaction).
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { CORE, moduleOf } from './b2-fixtures.mjs'
import { LOG, REQ as B6REQ, rigOf } from './b6-fixtures.mjs'

/** The requirements, restated (never read from the implementation). */
const REQ = Object.freeze({
  setting: 'historyTrim',
  field: 'thresholdMB',
  path: Object.freeze(['historyTrim', 'thresholdMB']),
  defaultMB: 50,
  minMB: 1,
  bytesPerMB: 1_000_000,
  defaultBytes: 50_000_000,
  settled: Object.freeze([B6REQ.done, B6REQ.abandoned]),
})

const historyConfig = () => moduleOf('config')
const mainConfig = () => importBound(path.join(CORE, 'src', 'main', 'config.js'))
const mainConstants = () => importBound(path.join(CORE, 'src', 'main', 'constants.js'))

/** Stored thresholdMB values outside the rule (each reads as the default). */
const INVALID = Object.freeze([
  ['0', 0], ['-1', -1], ['1.5', 1.5], ['"3" (a string)', '3'], ['null', null], ['NaN', Number.NaN], ['true', true],
])

/** The source's physical log size, as the fake store's stat reports it (the file's bytes). */
const sizeOf = async (rig) => (await fsp.stat(rig.store.fileOf(rig.source))).size

/** One completed compaction and its first settled model attempt, observed on the live manager (the trigger). */
function compaction(proc, bound) {
  const live = proc.manager.live()
  proc.rotation.observe(live, bound.end)
  proc.rotation.observe(live, bound.settled)
}

/** Nothing switched: no generation, the pointer and live manager on the source, no session staged, nobody rebound. */
async function assertStayed(rig, proc, idsBefore, label = '') {
  await rig.quiet()
  assert.deepEqual(await rig.generations(), [], label + 'a generation was started')
  assert.equal((await rig.pointer())?.sessionId, rig.source, label + 'chat.json moved')
  assert.equal(proc.manager.live()?.id, rig.source, label + 'the live manager changed')
  assert.deepEqual(rig.store.ids(), idsBefore, label + 'a session was staged')
  assert.ok(!rig.timeline.includes('manager:quiesce'), label + 'the manager was quiesced')
  for (const p of rig.participants) assert.deepEqual(p.changes, [], label + p.id + ' was rebound')
}

/** Switched: the latest generation is done, chat.json and the live manager on its successor. */
async function assertSwitched(rig, proc, label = '') {
  await rig.until(REQ.settled)
  const journal = await rig.latest()
  assert.equal(journal.state, B6REQ.done, label + 'the generation ended ' + journal.state)
  assert.equal(journal.sourceSessionId, rig.source)
  const successor = journal.successor?.sessionId
  assert.ok(successor && successor !== rig.source, label + 'no successor')
  assert.equal((await rig.pointer())?.sessionId, successor, label + 'chat.json does not name the successor')
  assert.equal(proc.manager.live()?.id, successor, label + 'the live manager is not the successor')
}

/** A started rig (over events, default the whole fixture) whose coordinator reads the threshold get() at each attempt. */
async function started(get, events) {
  const rig = await rigOf(events ? { events } : undefined)
  const proc = await rig.start({ thresholdBytes: () => get() })
  await rig.quiet()
  return { rig, proc }
}

export function registerSizeCases() {
  // ============================================================= pure: thresholdBytes(raw), HISTORY_SIZE
  caseTest('HT-SIZE-CON-01', 'HISTORY_SIZE', 'HISTORY_SIZE is {setting historyTrim, defaults {thresholdMB 50}, bounds {thresholdMB 1}, bytesPerMB 1,000,000}', async () => {
    const { HISTORY_SIZE } = await historyConfig()
    assert.equal(HISTORY_SIZE.setting, REQ.setting)
    assert.deepEqual({ ...HISTORY_SIZE.defaults }, { [REQ.field]: REQ.defaultMB })
    assert.deepEqual({ ...HISTORY_SIZE.bounds }, { [REQ.field]: REQ.minMB })
    assert.equal(HISTORY_SIZE.bytesPerMB, REQ.bytesPerMB)
  })
  for (const [row, raw, expected] of [
    ['absent historyTrim (never set)', undefined, REQ.defaultBytes],
    ['empty historyTrim', {}, REQ.defaultBytes],
    ['thresholdMB 1 (the bound)', { thresholdMB: 1 }, 1_000_000],
    ['thresholdMB 2', { thresholdMB: 2 }, 2_000_000],
    ['thresholdMB 50 (the default, stored)', { thresholdMB: 50 }, 50_000_000],
    ['thresholdMB 51', { thresholdMB: 51 }, 51_000_000],
    ['thresholdMB 4096', { thresholdMB: 4096 }, 4_096_000_000],
    ...INVALID.map(([label, value]) => ['thresholdMB ' + label, { thresholdMB: value }, REQ.defaultBytes]),
  ]) {
    caseTest('HT-SIZE-EP-01', row, 'thresholdBytes(' + row + ') is ' + expected + ' bytes (decimal MB; outside the rule: the default 50 MB)', async () => {
      assert.strictEqual((await historyConfig()).thresholdBytes(raw), expected)
    })
  }

  // ============================================================= core's main-row Config and MAIN.setting
  caseTest('HT-SIZE-CFG-01', 'MAIN.setting.historyTrim', 'MAIN.setting.historyTrim is {thresholdMB: [historyTrim, thresholdMB]}', async () => {
    const { MAIN } = await mainConstants()
    assert.deepEqual(JSON.parse(JSON.stringify(MAIN.setting.historyTrim)), { thresholdMB: [...REQ.path] })
  })
  caseTest('HT-SIZE-CFG-02', 'volatile', 'historyTrim.thresholdMB is a volatile field of core\'s Config (a save applies without a restart)', async () => {
    const group = (await mainConfig()).Config.dict?.[REQ.setting]
    assert.ok(group, 'Config has no historyTrim field')
    const node = group.dict?.[REQ.field]
    assert.ok(node, 'Config.historyTrim has no thresholdMB')
    assert.ok(node.meta?.volatile === true || group.meta?.volatile === true, 'historyTrim.thresholdMB is not volatile')
  })
  for (const [row, raw, expected] of [
    ['never set', {}, REQ.defaultMB],
    ['historyTrim empty', { historyTrim: {} }, REQ.defaultMB],
    ['1 (the bound)', { historyTrim: { thresholdMB: 1 } }, 1],
    ['2', { historyTrim: { thresholdMB: 2 } }, 2],
    ['200', { historyTrim: { thresholdMB: 200 } }, 200],
    ...INVALID.filter(([, v]) => !Number.isNaN(v)).map(([label, value]) => [label, { historyTrim: { thresholdMB: value } }, REQ.defaultMB]),
  ]) {
    caseTest('HT-SIZE-CFG-03', row, 'Config with historyTrim.thresholdMB ' + row + ' reads ' + expected + '; thresholdBytes of the field read is ' + expected * REQ.bytesPerMB, async () => {
      const { Config, valueAt } = await mainConfig()
      const read = valueAt(Config(raw), [...REQ.path])
      assert.strictEqual(read, expected)
      // The group as core reads a settings group: one value per field path (a volatile group is read field by field).
      assert.strictEqual((await historyConfig()).thresholdBytes({ [REQ.field]: read }), expected * REQ.bytesPerMB)
    })
  }

  // ============================================================= B6 rig: size against the threshold (BVA)
  for (const [row, delta, switches] of [
    ['threshold = size - 1 (the log one byte above)', -1, true],
    ['threshold = size (equal)', 0, false],
    ['threshold = size + 1 (the log one byte below)', 1, false],
    ['the default 50 MB (a log of a few KB)', undefined, false],
  ]) {
    caseTest('HT-SIZE-BVA-01', row, 'a completed compaction with ' + row + ' -> ' + (switches ? 'switched to a successor (done)' : 'nothing switches: no generation, no archive, no successor, the same manager'), async () => {
      let size
      const { rig, proc } = await started(() => (delta === undefined ? REQ.defaultBytes : size === undefined ? Number.MAX_SAFE_INTEGER : size + delta))
      size = await sizeOf(rig)
      const ids = rig.store.ids()
      compaction(proc, LOG().bounds.at(-1))
      if (switches) await assertSwitched(rig, proc)
      else await assertStayed(rig, proc, ids)
      await proc.rotation.close()
    })
  }

  // ============================================================= B6 rig: a size DSH does not report (EP)
  for (const [row, answer] of [
    ['sizeBytes absent', (found) => { const { sizeBytes, ...rest } = found; return rest }],
    ['sizeBytes undefined', (found) => ({ ...found, sizeBytes: undefined })],
  ]) {
    caseTest('HT-SIZE-EP-02', row, 'stat of the manager log answers ' + row + ' (threshold 0 bytes) -> not larger: nothing switches', async () => {
      const rig = await rigOf()
      const own = rig.store.stat.bind(rig.store)
      rig.store.stat = async (id) => { const found = await own(id); return id === rig.source && found ? answer(found) : found }
      const ids = rig.store.ids()
      const proc = await rig.start({ thresholdBytes: () => 0 })
      compaction(proc, LOG().bounds.at(-1))
      await assertStayed(rig, proc, ids)
      await proc.rotation.close()
    })
  }

  // ============================================================= B6 rig: the threshold read live (ST)
  caseTest('HT-SIZE-ST-01', 'raised before the attempt', 'the threshold is 0 when the coordinator is made and raised to the log size before the compaction -> nothing switches (read at the attempt, not at creation)', async () => {
    let threshold = 0
    const rig = await rigOf()
    const ids = rig.store.ids()
    const proc = await rig.start({ thresholdBytes: () => threshold }, async (r) => { threshold = await sizeOf(r) })
    compaction(proc, LOG().bounds.at(-1))
    await assertStayed(rig, proc, ids)
    await proc.rotation.close()
  })
  caseTest('HT-SIZE-ST-02', 'lowered between compactions', 'compaction 1 below a high threshold -> nothing; the threshold lowered below the grown log; compaction 2 -> switched (the grown log alone stays below the old threshold)', async () => {
    const fullSize = await sizeOf(await rigOf())
    let threshold = fullSize + REQ.bytesPerMB
    const { rig, proc } = await started(() => threshold, LOG().beforeLastCompaction)
    const ids = rig.store.ids()
    compaction(proc, LOG().bounds.at(-2))
    await assertStayed(rig, proc, ids, 'compaction 1: ')
    await rig.store.append(rig.source, LOG().events.slice(LOG().beforeLastCompaction.length))
    assert.equal(await sizeOf(rig), fullSize, 'harness: the grown log is not the whole fixture')
    threshold = fullSize - 1
    compaction(proc, LOG().bounds.at(-1))
    await assertSwitched(rig, proc, 'compaction 2: ')
    await proc.rotation.close()
  })
  caseTest('HT-SIZE-ST-03', 'the log grows past the threshold', 'a fixed threshold equal to the log at compaction 1 -> nothing; the log grows past it; compaction 2 -> switched', async () => {
    let threshold
    const { rig, proc } = await started(() => threshold ?? Number.MAX_SAFE_INTEGER, LOG().beforeLastCompaction)
    threshold = await sizeOf(rig)
    const ids = rig.store.ids()
    compaction(proc, LOG().bounds.at(-2))
    await assertStayed(rig, proc, ids, 'compaction 1: ')
    await rig.store.append(rig.source, LOG().events.slice(LOG().beforeLastCompaction.length))
    assert.ok(await sizeOf(rig) > threshold, 'harness: the log did not grow')
    compaction(proc, LOG().bounds.at(-1))
    await assertSwitched(rig, proc, 'compaction 2: ')
    await proc.rotation.close()
  })
  caseTest('HT-SIZE-ST-04', 'asked again at every compaction', 'two settled compactions at and below the threshold each leave the manager; the next one, after the threshold is lowered under the log, switches', async () => {
    let threshold = Number.MAX_SAFE_INTEGER
    const { rig, proc } = await started(() => threshold)
    const ids = rig.store.ids()
    for (const [n, delta] of [[1, 0], [2, REQ.bytesPerMB]]) {
      threshold = await sizeOf(rig) + delta
      compaction(proc, LOG().bounds.at(-1))
      await assertStayed(rig, proc, ids, 'compaction ' + n + ': ')
    }
    threshold = await sizeOf(rig) - 1
    compaction(proc, LOG().bounds.at(-1))
    await assertSwitched(rig, proc, 'compaction 3: ')
    await proc.rotation.close()
  })
}
