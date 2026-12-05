/**
 * The pack script's checker (`node scripts/pack-v3.mjs --check [--out <dir>]`, REL-ST-01) as a state
 * machine on one copy of the release: valid → each damage (non-zero) → restored (0). Its exit is only
 * trusted when it ran to its own exit (support/process.mjs runTool rejects anything else).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { BUDGET, CASE, PACK_SCRIPT, RELEASE, tarballName } from '../constants.mjs'
import { isolatedEnv, runTool, withScratch } from '../support/process.mjs'
import { copyRelease, releaseCase, releaseDir, tarballPath } from '../support/release.mjs'
import { everyPartition, tail } from '../support/report.mjs'

function runCheck(scratch, dir) {
  assert.ok(fs.existsSync(PACK_SCRIPT.file), PACK_SCRIPT.file + ' is missing')
  return runTool(process.execPath, [PACK_SCRIPT.file, PACK_SCRIPT.check, PACK_SCRIPT.out, dir], { env: isolatedEnv(scratch), cwd: path.dirname(path.dirname(PACK_SCRIPT.file)) })
}
function flipByte(file, offset, mask) {
  const fd = fs.openSync(file, 'r+')
  try { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, offset); b[0] ^= mask; fs.writeSync(fd, b, 0, 1, offset) } finally { fs.closeSync(fd) }
}
/** One damage per row of the table: `apply` it, `undo` it; `verify` reads the failing report. */
function damages(copy) {
  const target = tarballPath(PACK_SCRIPT.tamperTarget, copy)
  const pristine = fs.readFileSync(target)
  const restore = () => fs.writeFileSync(target, pristine)
  const stray = path.join(copy, PACK_SCRIPT.strayTarball)
  return [
    ...Object.entries(PACK_SCRIPT.offsets).map(([where, offsetOf]) => ({ state: `byte flipped at the ${where} offset`, apply: () => flipByte(target, offsetOf(pristine.length), PACK_SCRIPT.flipMask), undo: restore })),
    { state: tarballName(PACK_SCRIPT.tamperTarget) + ' removed', apply: () => fs.rmSync(target), undo: restore },
    {
      state: 'a stray tarball', apply: () => fs.writeFileSync(stray, pristine), undo: () => fs.rmSync(stray),
      verify: (r) => { assert.match(r.output, PACK_SCRIPT.unexpected, tail(r.output)); assert.ok(r.output.includes(PACK_SCRIPT.strayTarball), 'the report does not name the stray tarball') },
    },
    ...[...RELEASE.docs, RELEASE.sums, RELEASE.offlineStore].map((doc) => {
      const file = path.join(copy, doc)
      const bytes = fs.readFileSync(file)
      return { state: doc + ' removed', apply: () => fs.rmSync(file), undo: () => fs.writeFileSync(file, bytes) }
    }),
  ]
}

export function registerCheckCases() {
  caseTest(CASE.check, 'absent', `${PACK_SCRIPT.check} ${PACK_SCRIPT.out} <a folder that does not exist> exits non-zero`, { timeout: BUDGET.checkCaseMs }, () => withScratch(async (scratch) => {
    const absent = path.join(scratch, PACK_SCRIPT.absentDir)
    const r = await runCheck(scratch, absent)
    assert.notEqual(r.code, PACK_SCRIPT.okExit, tail(r.output))
    // A crash (a missing module, say) also exits non-zero; the report must be about the absent folder.
    assert.ok(r.output.includes(absent), 'the report does not name the absent folder: ' + tail(r.output))
  }))
  releaseCase(CASE.check, 'states', `the release and a copy of it pass ${PACK_SCRIPT.check} (${PACK_SCRIPT.okExit}); each damage fails it (non-zero) and its undo passes again: a tarball byte flipped at the first/middle/last offset (BVA), the tarball removed, a stray .tgz (reported unexpected), each document removed`, () => withScratch(async (scratch) => {
    const copy = copyRelease(scratch)
    const expectCheck = async (state, ok) => {
      const r = await runCheck(scratch, copy)
      if (ok) assert.equal(r.code, PACK_SCRIPT.okExit, `${state}: ${tail(r.output)}`)
      else assert.notEqual(r.code, PACK_SCRIPT.okExit, `${state}: --check passed`)
      return r
    }
    const valid = await runCheck(scratch, releaseDir())
    assert.equal(valid.code, PACK_SCRIPT.okExit, 'the release: ' + tail(valid.output))
    await expectCheck('copied', true)
    // Each damage is undone even when its check fails, so one failing state does not hide the others.
    await everyPartition(damages(copy), async ({ state, apply, undo, verify }) => {
      apply()
      try { verify?.(await expectCheck(state, false)) } finally { undo() }
      await expectCheck('undone: ' + state, true)
    }, (d) => d.state)
  }), BUDGET.checkStatesMs)
}
