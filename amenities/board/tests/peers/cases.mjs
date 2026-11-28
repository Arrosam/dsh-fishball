/**
 * FEAT-PEERS black-box cases (.runtime/reports/v3-w3-briefs.md "Test-session brief (FEAT-PEERS)";
 * v3-tasks.md row FEAT-PEERS, wave W3). Written from the requirements (R-FB-06, R-BRD-01/02),
 * the cases (docs/test-design/v3/11-platform.md PLAT-EP-04 row 1, PLAT-UC-06, PLAT-BVA-01), and
 * the contracts (K3 `fishballInstance`, X1/X2 and §12.6/§12.7 of
 * docs/plugins/instance-extension-points.md) and MULTI-0 (2026-11-28: core publishes apiVersion 2;
 * the board binds exactly 2 and treats any other instance as no core). No file of the board package (packages/board/ then)
 * outside package.json, README.md and cordis.patch.yml was read. Board is V3's only feature plugin (REMOVE-WD, design
 * §1.0), so the other plugins' rows (EXT-UC-04 A1, PLAT-EP-04 rows 2 and 4, PEERS-DT-01) are gone.
 *
 * **The user dropped the board export (2026-11-15).** There is no `board_export` tool and no export
 * on uninstall; uninstalling the board deletes its data. So PLAT-UC-06 E2 (the standalone
 * `board_export` manager tool and its README note) and E1 (the hosted uninstall offer, which Q-23
 * had moved to I-HOST) have no row here, and the brief's oracle "`board_export` is a manager tool
 * in standalone mode" is dropped. R-BRD-02 and R-HOST-02's export clause need the matching edit
 * (a spec gap reported to Fishball). Every other board rule stands.
 *
 * Techniques, Use Cases first: UC (PLAT-UC-06 main and A1: one test per flow), EP (PLAT-EP-04 row
 * 1, plus PEERS-EP-01, the "with a compatible fake fishballInstance" partition the brief's seam
 * names, and PEERS-EP-02, an instance without apiVersion) and BVA (PLAT-BVA-01 rows 1–3; PEERS-BVA-01
 * rows 1–2, the neighbours 1 and 3 of the one valid apiVersion 2, whose on-point is PEERS-EP-01 row
 * 1). Read as a decision table, the seam has one rule per outcome: instance present AND apiVersion
 * === 2 → the manager setup; otherwise (no instance, apiVersion 1, 3 or absent) → no core. No case of
 * this task has states to walk, so there is no ST row. PEERS-ROW-01 is a direct check of the row
 * surface (the user, 2026-11-28: no Config, B5 cancelled). PEERS-* ids are this suite's own.
 *
 * Level: integration, in-process (world.mjs): the board's real row on a loader of the current DSH,
 * with and without a fake `fishballInstance` (`apiVersion: 2`, or an older one) and a fake clock for the board
 * (node:test MockTimers on `Date`). No DSH process and no child is launched. The board over core's
 * real instance would need fishball-core beside it: not this package's tests (see PEERS-EP-01 below).
 *
 * Oracles:
 * - "boot ok" = the row's fiber is ACTIVE; "does nothing beyond logging" = no tool in DSH's global
 *   registry nor in the manager scope, no manager setup and no file under the home (R-FB-06);
 * - "the manager setup" = a setup registered under pluginId `fishball-board` (X2) whose callback puts
 *   board_write, board_read, board_search and the `fishball-board-search` prompt section in the manager scope,
 *   and nothing in the global registry (MULTI-0);
 * - "visible" = `board_search`'s `onBoard` (§12.7: the id is in the visibility projection);
 *   "archived" = not on the board and still found by `board_search`;
 * - "no record is deleted" = the archive file only grows: every earlier read is a prefix of the
 *   later one (§12.6, append-only).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { rowModule } from 'fishball-test-helpers/bind'
import { caseName } from 'fishball-test-helpers/cases'
import { BOARD, CORE_MISSING, FIXTURE, INSTANCE, PLUGIN, RETENTION, ROW, WAIT } from './constants.mjs'
import { fakeClock } from './subject.mjs'
import { worldFor } from './world.mjs'

const T = { timeout: WAIT.testMs }
const ID = Object.freeze({ uc06: 'PLAT-UC-06', ep04: 'PLAT-EP-04', ep01: 'PEERS-EP-01', ep02: 'PEERS-EP-02', bva01: 'PLAT-BVA-01', peersBva01: 'PEERS-BVA-01', row01: 'PEERS-ROW-01' })

/** One test per case row on the current DSH: `<ID> <row> [DSH <version>] <title>`. */
function row(id, part, title, fn) { test(caseName(id, part, title), T, fn) }

// ------------------------------------------------------------------------------------------------
// Board helpers

/** A board world with core: the fake clock started, the board loaded and its tools in the manager scope. */
async function boardWorld(t) {
  const clock = fakeClock(t, FIXTURE.epochMs)
  const w = await worldFor(t, { core: true })
  await w.load(PLUGIN.board)
  assert.ok(w.active(PLUGIN.board), 'the board row is up')
  return { w, clock }
}

/** Creates one open card and marks it done; returns its id (§3.2: create, then a transition). */
async function doneCard(w, n) {
  const title = FIXTURE.title(n)
  const created = await w.call(BOARD.tool.write, { cards: [{ title, status: BOARD.status.inProgress }] })
  const card = created?.cards?.find((c) => c.title === title)
  assert.ok(card?.id, 'board_write created the card: ' + JSON.stringify(created))
  const done = await w.call(BOARD.tool.write, { cards: [{ id: card.id, title, status: BOARD.status.done }] })
  assert.equal(done?.cards?.find((c) => c.id === card.id)?.status, BOARD.status.done, 'the card is done: ' + JSON.stringify(done))
  return card.id
}

/** The card's `board_search` hit by the fixture keyword; fails when the search finds no hit. */
async function hitOf(w, id) {
  const result = await w.call(BOARD.tool.search, { query: FIXTURE.keyword })
  assert.equal(result?.ok, true, 'board_search succeeded: ' + JSON.stringify(result))
  const hit = result.results.find((h) => h.card?.id === id)
  assert.ok(hit, `board_search finds ${id} by keyword`)
  return hit
}

/** Asserts the archive grew from `before` without losing a byte, and returns the new text. */
function archiveKept(w, before) {
  const now = w.readFile(BOARD.archive)
  assert.ok(now.startsWith(before), 'the archive lost no record (append-only)')
  return now
}

// ------------------------------------------------------------------------------------------------
// Feature plugins without core

/**
 * Loads `plugins` in a DSH without a usable core (no instance, or `version`'s older instance);
 * asserts each is up, logs exactly one core-missing line and does nothing else.
 */
async function withoutCore(t, plugins, version) {
  const w = await worldFor(t, version === undefined ? {} : { core: true, version: version.fields })
  for (const plugin of plugins) await w.load(plugin)
  for (const plugin of plugins) assert.ok(w.active(plugin), `${plugin.name} booted (its row is active)`)
  const lines = w.linesWith(CORE_MISSING)
  assert.equal(lines.length, plugins.length, `one ${CORE_MISSING} line per plugin: ${JSON.stringify(lines)}`)
  assert.deepEqual([...w.global.tools.keys()], [], 'no tool registered')
  assert.deepEqual(w.manager.setups, [], 'no manager setup registered')
  assert.deepEqual([...w.manager.scope.registry.tools.keys()], [], 'no tool in the manager scope')
  assert.deepEqual(w.files(), [], 'no file written')
}

export function registerFeatPeersCases() {
  // ============================================================================================
  // Use Cases

  // PLAT-UC-06 main: done → visible for 30 days → archived → found by keyword; nothing deleted.
  row(ID.uc06, 'main', 'a done item stays visible for 30 days, is then archived, and board_search finds it by keyword; no record deleted', async (t) => {
    const { w, clock } = await boardWorld(t)
    const id = await doneCard(w, 1)
    let archive = archiveKept(w, '')
    assert.equal((await hitOf(w, id)).onBoard, true, 'visible right after done')
    clock.advance(RETENTION.windowMs - RETENTION.secondMs)
    assert.equal((await hitOf(w, id)).onBoard, true, 'visible during the 30 days')
    archive = archiveKept(w, archive)
    clock.advance(RETENTION.secondMs)
    assert.equal((await hitOf(w, id)).onBoard, false, 'archived at 30 days')
    archive = archiveKept(w, archive)
    clock.advance(RETENTION.yearMs)
    assert.equal((await hitOf(w, id)).onBoard, false, 'stays archived, still found a year later')
    assert.ok(archiveKept(w, archive).includes(id), 'the archive still holds the card')
  })

  // PLAT-UC-06 A1: cleared early → archived at once, still searchable.
  row(ID.uc06, 'A1', 'a done item cleared early is archived at once and stays searchable; no record deleted', async (t) => {
    const { w, clock } = await boardWorld(t)
    const id = await doneCard(w, 1)
    const archive = archiveKept(w, '')
    const cleared = await w.call(BOARD.tool.write, { cards: [{ id, clear: true }] })
    assert.notEqual(cleared?.ok, false, 'clearing a done card is accepted: ' + JSON.stringify(cleared))
    assert.equal((await hitOf(w, id)).onBoard, false, 'archived at once')
    clock.advance(RETENTION.dayMs)
    assert.equal((await hitOf(w, id)).onBoard, false, 'stays archived inside the 30 days')
    assert.ok(archiveKept(w, archive).includes(id), 'the archive still holds the card')
  })

  // PLAT-UC-06 E1 and E2 (the export offer and `board_export`): dropped by the user, no row (header).

  // ============================================================================================
  // Equivalence Partitioning: PLAT-EP-04 (row 3 is F-STATUS's)

  row(ID.ep04, 1, 'board only, no core: one fishball-core-missing line; boot ok', (t) => withoutCore(t, [PLUGIN.board]))

  // PEERS-EP-01: the other partition of the seam: a compatible fake fishballInstance is present.
  for (const plugin of [PLUGIN.board]) {
    row(ID.ep01, 1, `${plugin.name} with a fake fishballInstance (${INSTANCE.compatible.label}): no fishball-core-missing line; boot ok; its manager setup registers its tools and prompt section in the manager scope only`, async (t) => {
      const w = await worldFor(t, { core: true })
      await w.load(plugin)
      assert.ok(w.active(plugin), `${plugin.name} booted`)
      assert.deepEqual(w.linesWith(CORE_MISSING), [], `no ${CORE_MISSING} line`)
      assert.deepEqual(w.manager.setups, [plugin.name], `${plugin.name} registered one manager setup under its package name (X2)`)
      const scoped = [...w.manager.scope.registry.tools.keys()]
      for (const name of Object.values(BOARD.tool)) assert.ok(scoped.includes(name), `${name} is in the manager scope: ${JSON.stringify(scoped)}`)
      assert.ok(w.manager.scope.sections.has(BOARD.section.search), `the ${BOARD.section.search} prompt section is in the manager scope: ${JSON.stringify([...w.manager.scope.sections.keys()])}`)
      assert.deepEqual([...w.global.tools.keys()], [], 'nothing in the global tool registry')
    })
  }

  // PEERS-ROW-01: the row surface after the settings removal (2026-11-28): exactly {name, inject, apply},
  // no Config; in the manager scope the board's only prompt contribution is fishball-board-search.
  row(ID.row01, 1, `the row module exports exactly {name: '${PLUGIN.board.name}', inject: ${JSON.stringify(ROW.inject)}, apply} (no ${ROW.config}); the manager scope gets no prompt section or context but ${BOARD.section.search}`, async (t) => {
    const mod = await rowModule(PLUGIN.board.entry)
    assert.equal(ROW.config in mod, false, `no ${ROW.config} export`)
    assert.deepEqual(Object.keys(mod).sort(), [...ROW.exports], 'exactly name, inject, apply')
    assert.equal(mod.name, PLUGIN.board.name)
    assert.deepEqual(mod.inject, [...ROW.inject])
    const w = await worldFor(t, { core: true })
    await w.load(PLUGIN.board)
    assert.ok(w.active(PLUGIN.board), 'the board row is up')
    assert.deepEqual([...w.manager.scope.sections.keys()], [BOARD.section.search], 'the only system-prompt section')
    assert.deepEqual([...w.manager.scope.contexts.keys()], [], 'no system-prompt context (B5 cancelled)')
  })

  // PEERS-BVA-01: the neighbours of the one valid apiVersion (2) are older instances, i.e. no core.
  for (const value of INSTANCE.bva) {
    row(ID.peersBva01, value.row, `board with a fake fishballInstance (${value.label}): same as no core: one fishball-core-missing line; boot ok; does nothing`, (t) => withoutCore(t, [PLUGIN.board], value))
  }

  // PEERS-EP-02: an instance without apiVersion is not version 2 either: no core.
  row(ID.ep02, 1, `board with a fake fishballInstance (${INSTANCE.missing.label}): same as no core: one fishball-core-missing line; boot ok; does nothing`, (t) => withoutCore(t, [PLUGIN.board], INSTANCE.missing))
  // PEERS-EP-01 row 3 (the board over core's real fishballInstance) was a todo for F-WIRE. It is not
  // ported: it needs fishball-core beside the board (an integration row, not this package's), and the
  // board is shelved (SHELVE-BOARD), so no such row is planned. (The board now binds core's
  // apiVersion 2, MULTI-0; the version mismatch that also blocked it is gone.)

  // ============================================================================================
  // Boundary Value Analysis: PLAT-BVA-01 (day = 86 400 s; archived at exactly 30 d, Q-24)
  // instance-extension-points.md §12.6 "Tests" says the opposite at the edge (on board at 30 d,
  // off at + 1 ms). The brief follows the case (Q-24), so row 2 expects archived; the conflict is
  // reported as a spec gap.

  for (const value of RETENTION.bva) {
    row(ID.bva01, value.row, `${value.label} since done: ${value.onBoard ? 'visible' : 'archived'}; searchable`, async (t) => {
      const { w, clock } = await boardWorld(t)
      const id = await doneCard(w, value.row)
      const archive = archiveKept(w, '')
      clock.advance(value.sinceDoneMs)
      assert.equal((await hitOf(w, id)).onBoard, value.onBoard, value.onBoard ? 'visible' : 'archived')
      archiveKept(w, archive)
    })
  }
}
