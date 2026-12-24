/**
 * One pnpm for the child profile (dsh-fishball DESIGN §28): the main DSH's pnpm invocation
 * (mainPackageManager), its private file for each launch, and what the child makes of it.
 *
 * mainPackageManager(installation, childEnv) → {command, args, env}, decision table:
 *
 * | Case | supplied packageManager | command, args | env |
 * |---|---|---|---|
 * | PM-DT-01 rule 1 | none | DSH's default pnpm command, [] | main's scrubbed, child-only names null |
 * | PM-DT-01 rule 2 | command only | the command, [] | the same |
 * | PM-DT-01 rule 3 | command, args | both | the same |
 * | PM-DT-01 rule 4 | command, args, env | both | the same, the supplied entries over everything |
 *
 * | Case | Technique | What |
 * |---|---|---|
 * | PM-EP-01 | EP | main names kept (home, npm, proxy) and dropped (each secret-like word, DSH_) |
 * | PM-EP-02 | EP, BVA (no names) | a child name the main has / lacks / only DSH's scrub removed; an empty child environment |
 * | PM-ST-01 | ST | start → 0600 file; stop → gone; second start → its own file; stop → gone |
 * | PM-UC-01 | UC | the child sets profileContext.packageManager before it is ready; its own environment stays private |
 *
 * PM-ST-01 and PM-UC-01 run the real runtime and the real lifecycle row; only DSH is replaced
 * (child-driver.mjs). A real DSH child installing with it: integration/hosted-child child-installs.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { cleanups } from '@dsh-instance/test-helpers/scratch'
import { importSdk } from '@dsh-instance/test-helpers/sdk'
import { CHILD_ENV, DSH, FILE, MAIN_ENV, SUPPLIED, UNDEFINED } from './constants.mjs'
import { installationOf, startWorld, useMainEnv } from './world.mjs'

const { command, args, env } = SUPPLIED
const READY = 'ready'

eachSdk((sdk) => {
  /** DSH's own answers now: its default pnpm command and its scrubbed environment. */
  const dshAnswers = async () => {
    const [{ PluginManager }, { scrubbedParentEnv }] = await Promise.all([importSdk(sdk, DSH.manager), importSdk(sdk, DSH.subprocess)])
    return { pnpm: PluginManager.Config({}).pnpmCommand, scrubbed: scrubbedParentEnv() }
  }
  /** {got, pnpm, base}: mainPackageManager's answer under MAIN_ENV, and the env expected without a supplied one. */
  const answerOf = async (t, packageManager, childEnv = CHILD_ENV) => {
    useMainEnv(cleanups(t))
    const { mainPackageManager, installation } = await installationOf(sdk)
    const { pnpm, scrubbed } = await dshAnswers()
    const unset = Object.fromEntries(Object.keys(childEnv).filter((name) => !Object.hasOwn(scrubbed, name)).map((name) => [name, null]))
    return { got: await mainPackageManager({ ...installation, packageManager }, childEnv), pnpm, base: { ...scrubbed, ...unset } }
  }

  for (const [rule, title, supplied, expected] of [
    [1, 'none supplied → DSH\'s default pnpm command, no arguments', undefined, (pnpm) => ({ command: pnpm, args: [], extra: {} })],
    [2, 'a command alone → that command, no arguments', { command }, () => ({ command, args: [], extra: {} })],
    [3, 'command and arguments → both as supplied', { command, args }, () => ({ command, args, extra: {} })],
    [4, 'command, arguments and env → the supplied env entries win over the main\'s, over null and over DSH\'s scrub', SUPPLIED, () => ({ command, args, extra: env })],
  ]) {
    caseTest(sdk, 'PM-DT-01', rule, title + '; survives JSON', async (t) => {
      const { got, pnpm, base } = await answerOf(t, supplied)
      const want = expected(pnpm)
      const value = { command: want.command, args: [...want.args], env: { ...base, ...want.extra } }
      assert.deepEqual({ ...got, args: [...got.args], env: { ...got.env } }, value)
      assert.deepEqual(JSON.parse(JSON.stringify(got)), value, 'changed by a JSON round trip')
    })
  }

  caseTest(sdk, 'PM-EP-01', 'main names', 'the main\'s home, npm and proxy settings are in it; secret-like and DSH_ names are not', async (t) => {
    const { got } = await answerOf(t, undefined, {})
    for (const [name, value] of Object.entries(MAIN_ENV.kept)) assert.equal(got.env[name], value, name)
    for (const name of Object.keys(MAIN_ENV.dropped)) assert.equal(Object.hasOwn(got.env, name), false, name)
  })
  caseTest(sdk, 'PM-EP-02', 'child names', 'a child name the main has carries the main\'s value; one it lacks, or DSH scrubs from it, is null; no child value is in it', async (t) => {
    const { got } = await answerOf(t, undefined)
    assert.equal(got.env.HOME, MAIN_ENV.kept.HOME)
    assert.equal(got.env.XDG_FBTEST_HOME, null)
    assert.equal(got.env.DSH_FBTEST, null)
    for (const value of Object.values(CHILD_ENV)) assert.equal(Object.values(got.env).includes(value), false, value)
  })
  caseTest(sdk, 'PM-EP-02', 'no child names', 'an empty child environment → no null entry', async (t) => {
    const { got } = await answerOf(t, undefined, {})
    assert.deepEqual(Object.values(got.env).filter((value) => value === null), [])
  })

  caseTest(sdk, 'PM-ST-01', 'start and stop, twice', 'each start writes mainPackageManager\'s answer, private, in its own launch folder; it is gone once the child has stopped', async (t) => {
    const world = await startWorld(t, sdk, { packageManager: SUPPLIED })
    const { mainPackageManager, installation } = await installationOf(sdk)
    const files = []
    for (const round of ['first', 'second']) {
      assert.equal((await world.runtime.start()).state, READY, round)
      const { file, mode, value } = world.written()
      const spawned = world.atSpawn.at(-1)
      assert.equal(spawned.exists, true, round + ': written after the child was spawned')
      assert.equal(mode, FILE.mode, round + ': not private')
      assert.deepEqual(value, JSON.parse(JSON.stringify(await mainPackageManager({ ...installation, packageManager: SUPPLIED }, spawned.childEnv))), round)
      assert.equal(path.dirname(path.dirname(file)), world.launches, round + ': not in the launch folder')
      files.push(file)
      await world.runtime.stop()
      assert.equal(fs.existsSync(file), false, round + ': left after the stop')
      assert.deepEqual(world.leftover(), [], round)
    }
    assert.notEqual(files[0], files[1])
  })

  for (const [part, packageManager] of [['the main\'s PATH pnpm', undefined], ['a packaged pnpm', SUPPLIED]]) {
    caseTest(sdk, 'PM-UC-01', part, 'before the child is ready its profileContext.packageManager is the file\'s value, null as undefined; the child process keeps its private environment', async (t) => {
      const world = await startWorld(t, sdk, { packageManager })
      assert.equal((await world.runtime.start()).state, READY)
      const { value } = world.written()
      const { own, ...set } = world.report()
      assert.deepEqual(set, { ...value, env: Object.fromEntries(Object.entries(value.env).map(([name, entry]) => [name, entry ?? UNDEFINED])) })
      assert.ok(Object.values(value.env).includes(null), 'precondition: the child has a name the main lacks')
      const { childEnv } = world.atSpawn.at(-1)
      assert.deepEqual(Object.fromEntries(Object.keys(childEnv).map((name) => [name, own[name]])), { ...childEnv }, 'the child\'s own environment changed')
      assert.notEqual(own.HOME, MAIN_ENV.kept.HOME)
      for (const name of [...Object.keys(MAIN_ENV.kept).filter((name) => !Object.hasOwn(childEnv, name)), ...Object.keys(MAIN_ENV.dropped)]) assert.equal(own[name], undefined, name + ' reached the child process')
      await world.runtime.stop()
    })
  }
})
