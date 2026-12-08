/**
 * A busy fixed Fishball port fails the start (owner's revised Decision 1, 2026-12-08; README "Fishball
 * port and Exposed URL"), through the real host row and native runtime up to the OS spawn boundary
 * (host/launch-world.mjs: a start that reaches the spawn is counted, no process starts).
 * - no fixed port: the launch's --port is the automatic 0; the status shows "Automatic";
 * - a fixed port that is free: --port and the overlay's webserver row name it; the status shows
 *   "Listening on {port}" for a ready child; `launch.busy` is false (kept for older readers);
 * - a fixed port another process holds on 127.0.0.1, or the OS refuses (EACCES): the start is `failed` with
 *   code CHILD_PORT_BUSY whose detail names the port; no spawn, so no child and no other port; `launch.busy`
 *   stays false and `launch.port` is null; the old "{p} in use · on {q}" warning never shows;
 * - the settings page shows a reason for the code in English and Chinese, with the detail and Retry;
 * - Retry once the port is free (or the saved port changed, or cleared) starts on it; no launch files of
 *   the refused start block it, and a refused start leaves none of its own behind;
 * - a port taken after a successful start: Retry/restart ends `failed` / CHILD_PORT_BUSY again.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | PB-DT-01 | DT | no childPort | spawn with --port 0, status launch {null, null, false, null} |
 * | PB-DT-02 | DT | childPort free | spawn with --port p; launch.busy false |
 * | PB-DT-03 ×2 | DT + BVA | childPort held by a listener: an OS-picked port / 65535 | failed CHILD_PORT_BUSY, detail names p, no spawn, launch {p, null, false, p} |
 * | PB-DT-05 | BVA (EACCES) | childPort 1 (refused by the OS to a non-root user, held by the case for root) | failed CHILD_PORT_BUSY, no spawn |
 * | PB-ST-04 ×3 | ST | busy → freed, Retry / busy → another free port saved, Retry / busy → childPort cleared, Retry | the Retry spawns with --port p / q / 0 |
 * | PB-ST-04b | ST | busy start, Retry still busy, then freed, Retry | failed twice with the same code, then starts; no spawn before |
 * | PB-ST-06 | ST | start on a free p, then another process takes p, Retry (a restart from failed) | failed CHILD_PORT_BUSY; no second spawn |
 * | PB-EP-07 ×2 | EP over the language | the settings page over failed / CHILD_PORT_BUSY, en / zh | a reason naming the port in words, the detail, Retry |
 * | PB-EP-08 | EP | the page's status with busy true from an older runtime, ready | no "in use" warning |
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { wordsOf } from '@dsh-instance/test-helpers/page'
import { importSdk } from '@dsh-instance/test-helpers/sdk'
import { nativeLaunchWorld } from '../host/launch-world.mjs'
import { fakeFishball, insertedOf, useFishballRepo } from '../placement/subject.mjs'
import { ROW_CONFIG } from '../support/constants.mjs'
import { PORT_ROW, STATE } from '../pages/constants.mjs'
import { scriptedInstance, statusOf } from '../pages/fakes.mjs'
import { openSettings } from '../pages/open.mjs'
import { LAUNCH_ARGS, NO_PORT, OVERLAY_ROW, PORT, YAML } from './constants.mjs'
import { freePort, holdPort } from './ports.mjs'
import { homeOf, scopeOf } from './world.mjs'

const CODE = 'CHILD_PORT_BUSY'
const flagValue = (args, flag) => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1] }
/** Words the reason must carry per language (the detail's own text excluded): a port, and what to do. */
const REASON = Object.freeze({ en: /port/i, zh: /端口/ })
const RETRY = Object.freeze({ en: 'Retry', zh: '重试' })

/** The launch world on a canonical home, with `childPort` the row's live config field (a later set changes the next launch). */
async function busyWorld(t, sdk, childPort) {
  const home = homeOf(t)
  useFishballRepo(scopeOf(t), fakeFishball(path.dirname(home)).repo)
  const { parse } = await importSdk(sdk, YAML.package, YAML.entry)
  let port = childPort
  const launches = []
  const world = await nativeLaunchWorld(t, sdk, home, {
    onSpawn: (command, args) => launches.push({ args, overlay: parse(fs.readFileSync(args[args.indexOf(LAUNCH_ARGS.patch) + 1], 'utf8')) }),
    config: { [ROW_CONFIG.childPort]: { get: () => port } },
  })
  return { ...world, home, launches, setChildPort: (next) => { port = next } }
}
const portOf = ({ args }) => flagValue(args, LAUNCH_ARGS.port)
const overlayPortOf = ({ overlay }) => overlay.find((op) => op?.id === OVERLAY_ROW.webserver)?.config?.port
const childRowOf = ({ overlay }) => insertedOf(overlay).find((row) => row.id === OVERLAY_ROW.child)

/** A failed start because of the port: its status says so, names `port`, and nothing started. */
function assertRefused(world, status, port) {
  assert.equal(status.state, 'failed', JSON.stringify(status))
  assert.equal(status.code, CODE)
  assert.match(String(status.detail), new RegExp(`\\b${port}\\b`), 'the detail names the port: ' + status.detail)
  assert.deepEqual(status.launch, { requestedPort: port, port: NO_PORT.port, busy: false, configuredPort: port })
  assert.equal(status.busy, false)
  assert.deepEqual(world.launches, [], 'a child was spawned although the port was busy')
  assert.deepEqual(world.spawns, [], 'a process was spawned although the port was busy')
}
/** A start that reached the spawn on `port` (the spawn boundary itself then refuses: no process in any case). */
function assertSpawnedOn(world, port) {
  const launch = world.launches.at(-1)
  assert.ok(launch, 'the start did not reach the spawn')
  assert.equal(portOf(launch), String(port))
  assert.equal(overlayPortOf(launch), port)
  assert.equal(childRowOf(launch).config.requestedPort, port === LAUNCH_ARGS.automatic ? null : port)
}

eachSdk((sdk) => {
  caseTest(sdk, 'PB-DT-01', 'no fixed port', 'no childPort → --port 0 (automatic), launch {null, null, false, null}', async (t) => {
    const world = await busyWorld(t, sdk)
    const status = await world.start()
    assertSpawnedOn(world, LAUNCH_ARGS.automatic)
    assert.deepEqual(status.launch, { requestedPort: null, port: NO_PORT.port, busy: false, configuredPort: null })
  })

  caseTest(sdk, 'PB-DT-02', 'free port', 'a free childPort: the spawn names exactly it, launch.busy false', async (t) => {
    const port = await freePort()
    const world = await busyWorld(t, sdk, port)
    const status = await world.start()
    assertSpawnedOn(world, port)
    assert.equal(status.launch.busy, false)
    assert.equal(status.launch.requestedPort, port)
    assert.notEqual(status.code, CODE)
  })

  for (const [part, wanted] of [['OS-picked', PORT.zero], ['max 65535', PORT.max]]) {
    caseTest(sdk, 'PB-DT-03', part, 'a childPort another process holds on 127.0.0.1 → failed CHILD_PORT_BUSY naming it; nothing spawned, no other port', async (t) => {
      const held = await holdPort(t, wanted)
      const world = await busyWorld(t, sdk, held.port)
      assertRefused(world, await world.start(), held.port)
      // The status read again is the same failure (no later fallback start).
      assertRefused(world, await world.status(), held.port)
    })
  }

  caseTest(sdk, 'PB-DT-05', 'port 1', 'childPort 1 (below 1024: the OS refuses a non-root bind, or it is held) → failed CHILD_PORT_BUSY, nothing spawned', async (t) => {
    // A user who may bind port 1 gets EADDRINUSE-free ownership here, so the case holds it: busy either way.
    await holdPort(t, PORT.min)
    const world = await busyWorld(t, sdk, PORT.min)
    assertRefused(world, await world.start(), PORT.min)
  })

  for (const [part, next, expected] of [['freed', undefined, null], ['another free port saved', 'other', 'other'], ['childPort cleared', 'clear', LAUNCH_ARGS.automatic]]) {
    caseTest(sdk, 'PB-ST-04', part, `a busy start, then ${part} and Retry → the start spawns on ${expected === null ? 'the fixed port' : expected === 'other' ? 'the new port' : 'the automatic port'}`, async (t) => {
      const held = await holdPort(t)
      const world = await busyWorld(t, sdk, held.port)
      assertRefused(world, await world.start(), held.port)
      let port = held.port
      if (next === undefined) await held.release()
      else if (next === 'other') { port = await freePort(); world.setChildPort(port) }
      else { port = LAUNCH_ARGS.automatic; world.setChildPort(undefined) }
      const status = await world.retry()
      assertSpawnedOn(world, port)
      assert.notEqual(status.code, CODE, 'the retry fails on the port again: ' + JSON.stringify(status))
      assert.equal(status.launch.busy, false)
    })
  }

  caseTest(sdk, 'PB-ST-04b', 'still busy then freed', 'Retry while the port is still busy fails the same way; once freed the next Retry starts on it', async (t) => {
    const held = await holdPort(t)
    const world = await busyWorld(t, sdk, held.port)
    assertRefused(world, await world.start(), held.port)
    assertRefused(world, await world.retry(), held.port)
    await held.release()
    await world.retry()
    assertSpawnedOn(world, held.port)
  })

  caseTest(sdk, 'PB-ST-06', 'taken after a start', 'a start on a free p, then another process takes p and the instance restarts (Retry from failed) → failed CHILD_PORT_BUSY, never another port', async (t) => {
    const port = await freePort()
    const world = await busyWorld(t, sdk, port)
    await world.start()
    assertSpawnedOn(world, port)
    const before = world.launches.length
    const taker = await holdPort(t, port)
    assert.equal(taker.port, port)
    const status = await world.retry()
    assert.equal(status.state, 'failed')
    assert.equal(status.code, CODE)
    assert.equal(world.launches.length, before, 'a child was spawned on another port')
    assert.equal(status.launch.busy, false)
  })

  for (const lang of ['en', 'zh']) {
    caseTest(sdk, 'PB-EP-07', lang, `the settings page over failed / ${CODE} (${lang}) shows a reason, the detail naming the port, and Retry`, async (t) => {
      const detail = `${CODE}: Fishball port ${PORT.fixed} is in use or cannot be bound on 127.0.0.1.`
      const status = statusOf(STATE.failed, { code: CODE, detail, launch: { requestedPort: PORT.fixed, port: null, busy: false, configuredPort: PORT.fixed } })
      const { page, tree } = await openSettings(t, sdk, { lang, world: scriptedInstance({ status }) })
      await page.until(() => wordsOf(tree()).includes(String(PORT.fixed)))
      const words = wordsOf(tree())
      assert.ok(words.includes(detail), 'the detail is shown: ' + words)
      const withoutDetail = words.split(detail).join(' ')
      assert.match(withoutDetail, REASON[lang], 'a reason in ' + lang + ' beside the detail: ' + withoutDetail)
      assert.ok(words.includes(RETRY[lang]), 'Retry: ' + words)
      assert.ok(!words.includes(PORT_ROW.busy(PORT.fixed, PORT_ROW.actual)), 'the old warning')
      assert.deepEqual(page.errors, [])
    })
  }

  caseTest(sdk, 'PB-EP-08', 'legacy busy flag', 'an older runtime still answering busy true never brings back the "in use" warning', async (t) => {
    const status = statusOf(STATE.ready, { busy: false, launch: { requestedPort: PORT.fixed, port: PORT_ROW.actual, busy: true, configuredPort: PORT.fixed } })
    const { page, tree } = await openSettings(t, sdk, { world: scriptedInstance({ status }) })
    await page.until(() => wordsOf(tree()).includes(PORT_ROW.label))
    assert.ok(!/in use/i.test(wordsOf(tree())), wordsOf(tree()))
  })
})
