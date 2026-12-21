#!/usr/bin/env node
/**
 * Disposable real-DSH loader probe. DSH_HOME and every generated profile file
 * live in a fresh OS temporary directory. The child receives a minimal
 * environment (no ambient API-key variables). The headless task is expected
 * to stop at MISSING_CREDENTIAL after plugins activate; a test-only probe then
 * reports which compaction service the installed loader actually built.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const patch = path.join(root, 'tests/fixtures/profile-probe.patch.yml')
const probePackage = path.join(root, 'tests/fixtures/profile-probe')
const dshBin = process.env.DSH_BIN ?? 'dsh'
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fishball-continuity-profile-'))
try {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: temp,
    TMPDIR: os.tmpdir(),
    ...(process.env.LANG === undefined ? {} : { LANG: process.env.LANG }),
    ...(process.env.LC_ALL === undefined ? {} : { LC_ALL: process.env.LC_ALL }),
    DSH_HOME: temp,
    FISHBALL_CONTINUITY_PROBE_OUTPUT: path.join(temp, 'probe.json'),
  }
  const init = spawnSync(dshBin, ['--profile', 'headless', '--dump-config'], { env, encoding: 'utf8', timeout: 20_000 })
  if (init.error !== undefined) throw init.error
  if (init.status !== 0) throw new Error(`disposable profile init failed: ${init.stderr}`)
  const profileModules = path.join(temp, 'profiles/headless/node_modules')
  fs.mkdirSync(profileModules, { recursive: true })
  fs.symlinkSync(root, path.join(profileModules, 'dsh-fishball-continuity'), 'dir')
  fs.symlinkSync(probePackage, path.join(profileModules, 'dsh-fishball-continuity-profile-probe'), 'dir')
  const run = spawnSync(dshBin, ['--profile', 'headless', '--patch', patch, 'continuity profile probe'], {
    cwd: temp, env, encoding: 'utf8', timeout: 25_000,
  })
  if (run.error !== undefined && run.error.code !== 'ETIMEDOUT') throw run.error
  const marker = fs.existsSync(env.FISHBALL_CONTINUITY_PROBE_OUTPUT)
    ? JSON.parse(fs.readFileSync(env.FISHBALL_CONTINUITY_PROBE_OUTPUT, 'utf8'))
    : null
  const stderr = run.stderr ?? ''
  const missingCredential = /MISSING_CREDENTIAL: llm-deepseek: no API key/.test(stderr)
  const probeOk = marker?.engineName === 'SegmentCompactionEngine'
    && marker?.isContinuityEngine === true
    && marker?.thresholdRatio === 0.6
    && marker?.retainRatio === 0.22
    && marker?.auto === false
    && marker?.hasCompactNow === true
    && marker?.promptContinuity === 'dsh-fishball-continuity'
    && marker?.hasPendingReplay === true
  const report = {
    schema: 'dsh-fishball-continuity/profile-boot-1',
    generatedAt: new Date().toISOString(),
    mode: 'real dsh CLI child process with a fresh OS temporary DSH_HOME and minimal environment; no Fishball data directory is mounted',
    dsh: path.basename(dshBin),
    dshHome: '<disposable-temp-directory>',
    initExit: init.status,
    runExit: run.status,
    timedOut: run.error?.code === 'ETIMEDOUT',
    probe: marker,
    probeOk,
    expectedNoCredentialStop: missingCredential,
    missingCredentialObserved: missingCredential,
    unrelatedBaseWarning: /permission-presets.*match no preset/.test(stderr),
    stderrSummary: stderr.split('\n').filter(line => line.startsWith('dsh:') || line.startsWith('permission (')).map(line => line.replaceAll(temp, '<disposable-DSH_HOME>')).slice(0, 10),
    modelCallExpected: false,
  }
  console.log(JSON.stringify(report, null, 2))
  if (!probeOk) process.exitCode = 1
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
