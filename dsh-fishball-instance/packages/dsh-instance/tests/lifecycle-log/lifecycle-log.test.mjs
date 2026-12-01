/**
 * lifecycleLog(paths, code, limit, reason) (src/native-runtime/files.js), black box from its
 * requirement: one JSON line {time, code[, reason]} appended to <paths.root>/lifecycle.log.
 *
 *   LOG-EP-01..04   EP: allowed / refused codes; kept / dropped reasons (with the 1 and 64/65 bounds)
 *   LOG-ST-05       appends keep earlier lines in order
 *   LOG-CONC-06..08 no line lost under Promise.all (roomy cap and a cap the lines exactly fill), nor
 *                   with a second Node process writing the same file at the same time; under a cap
 *                   that forces trims, every line stays complete and the file within the cap
 *   LOG-BVA-09      the call that makes the file exactly `limit` bytes, and `limit + 1`, trims nothing;
 *                   at `limit - 1` it trims to about RUNTIME.logKeptShare of the cap, newest kept
 *   LOG-ST-10       after a trim the next append does not trim again; over many calls the file is
 *                   always within the cap and a contiguous run of the newest lines
 *   LOG-EP-11..12   an existing file far over the cap, one unterminated garbage line, or a garbage first
 *                   line comes back under the cap, ending with this call's line
 *   LOG-EP-13..16   created 0600; a symlink, a group/other mode bit or a non-regular file (FIFO,
 *                   directory) is refused
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { modeOf } from '@dsh-instance/test-helpers/scratch'
import { settle } from '@dsh-instance/test-helpers/wait'
import { packageFile } from '../support/instance.mjs'
import { ALLOWED_CODES, BOUNDARY_LINES, CONCURRENT, DROPPED_REASONS, KEPT_REASONS, LOG, MODES, OVERSIZE, REFUSED_CODES, ROOMY, SEQ, UNSAFE, tag } from './constants.mjs'
import { FILES_MODULE, appendSeq, keptShareOf, lifecycleLogOf, lineBytes, parsedLines, plant, readOr, scratchLog, sizeOf, validLines } from './subject.mjs'

/** The system tool that makes a FIFO (Node has no API for it). */
const MKFIFO = '/usr/bin/mkfifo'

const octal = (mode) => '0o' + mode.toString(8)
const reasons = (file) => parsedLines(file).map((line) => line.reason)
const range = (prefix, from, to) => Array.from({ length: to - from }, (_, i) => tag(prefix, from + i))

/** One line's exact shape: {time, code} or {time, code, reason}, time a valid timestamp. */
function assertLine(line, code, reason) {
  assert.deepEqual(Object.keys(line).sort(), reason === undefined ? ['code', 'time'] : ['code', 'reason', 'time'])
  assert.equal(line.code, code)
  if (reason !== undefined) assert.equal(line.reason, reason)
  assert.ok(Number.isFinite(Date.parse(line.time)), 'time is not a timestamp: ' + JSON.stringify(line.time))
}

/** After a trimming call: within the cap, every line complete, and a contiguous run of the newest ending at `last`. */
function assertNewestRun(file, limit, prefix, last) {
  assert.ok(sizeOf(file) <= limit, `the file is ${sizeOf(file)} bytes, over the cap ${limit}`)
  const kept = reasons(file)
  assert.ok(kept.length > 0, 'the trim kept nothing, not even the newest line')
  const first = last + 1 - kept.length
  assert.deepEqual(kept, range(prefix, first, last + 1), 'not the newest lines in order')
  return kept
}

/** The tags `log` wrote, sorted, for comparing an unordered concurrent burst. */
const sortedReasons = (file) => reasons(file).sort()

/** Start the second process of a concurrency case; resolves once it is ready to write. */
async function secondWriter(t, root, prefix, count, limit) {
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'writer.mjs'), packageFile(FILES_MODULE), root, prefix, String(count), String(limit)], { stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(() => { if (child.exitCode === null) child.kill() })
  const exited = once(child, 'exit')
  const lines = readline.createInterface({ input: child.stdout })
  for await (const line of lines) if (line === CONCURRENT.ready) break
  return { go: () => child.stdin.write(CONCURRENT.go), exited }
}

eachSdk((sdk) => {
  // ---------------------------------------------------------------- LOG-EP-01..04: codes and reasons
  for (const code of ALLOWED_CODES) {
    caseTest(sdk, 'LOG-EP-01', code, 'an allowed code writes exactly one line {time, code}', async (t) => {
      const log = await lifecycleLogOf(sdk)
      const { paths, file } = scratchLog(t)
      await log(paths, code, ROOMY)
      const lines = parsedLines(file)
      assert.equal(lines.length, 1)
      assertLine(lines[0], code)
    })
  }
  for (const { label, value } of REFUSED_CODES) {
    caseTest(sdk, 'LOG-EP-02', label, 'a code outside the allowed set writes nothing', async (t) => {
      const log = await lifecycleLogOf(sdk)
      const { paths, file } = scratchLog(t)
      await settle(() => log(paths, value, ROOMY))
      assert.ok([null, ''].includes(readOr(file)), 'written: ' + JSON.stringify(readOr(file)))
    })
  }
  for (const { label, value } of KEPT_REASONS) {
    caseTest(sdk, 'LOG-EP-03', label, 'a reason matching /^[A-Z][A-Z0-9_]{0,63}$/ is kept', async (t) => {
      const log = await lifecycleLogOf(sdk)
      const { paths, file } = scratchLog(t)
      await log(paths, SEQ.code, ROOMY, value)
      const [line, ...rest] = parsedLines(file)
      assert.deepEqual(rest, [])
      assertLine(line, SEQ.code, value)
    })
  }
  for (const { label, value } of DROPPED_REASONS) {
    caseTest(sdk, 'LOG-EP-04', label, 'any other reason is dropped: the line is written as {time, code}', async (t) => {
      const log = await lifecycleLogOf(sdk)
      const { paths, file } = scratchLog(t)
      await log(paths, SEQ.code, ROOMY, value)
      const [line, ...rest] = parsedLines(file)
      assert.deepEqual(rest, [])
      assertLine(line, SEQ.code)
    })
  }

  // ---------------------------------------------------------------- LOG-ST-05: append
  caseTest(sdk, 'LOG-ST-05', 'append', 'each call appends after the earlier lines, in call order', async (t) => {
    const log = await lifecycleLogOf(sdk)
    const { paths, file } = scratchLog(t)
    await log(paths, 'START', ROOMY)
    await log(paths, 'FAILED', ROOMY, 'START_FAILED')
    await log(paths, 'STOP', ROOMY)
    const lines = parsedLines(file)
    assert.equal(lines.length, 3)
    assertLine(lines[0], 'START')
    assertLine(lines[1], 'FAILED', 'START_FAILED')
    assertLine(lines[2], 'STOP')
  })

  // ---------------------------------------------------------------- LOG-CONC-06..08: concurrent writers
  caseTest(sdk, 'LOG-CONC-06', 'Promise.all, roomy cap', `${CONCURRENT.calls} concurrent calls, ${CONCURRENT.rounds} rounds: every line is in the file, complete`, async (t) => {
    const log = await lifecycleLogOf(sdk)
    const { paths, file } = scratchLog(t)
    const expected = []
    for (let round = 0; round < CONCURRENT.rounds; round++) {
      const from = round * CONCURRENT.calls
      await Promise.all(range(SEQ.local, from, from + CONCURRENT.calls).map((reason) => log(paths, SEQ.code, ROOMY, reason)))
      expected.push(...range(SEQ.local, from, from + CONCURRENT.calls))
      assert.deepEqual(sortedReasons(file), [...expected].sort(), 'round ' + round + ' lost or duplicated a line')
    }
  })

  caseTest(sdk, 'LOG-CONC-06', 'Promise.all, exact cap', `${CONCURRENT.calls} concurrent calls under a cap they exactly fill: all of them are kept`, async (t) => {
    const log = await lifecycleLogOf(sdk)
    const limit = CONCURRENT.calls * await lineBytes(t, log)
    const { paths, file } = scratchLog(t)
    await Promise.all(range(SEQ.local, 0, CONCURRENT.calls).map((reason) => log(paths, SEQ.code, limit, reason)))
    assert.deepEqual(sortedReasons(file), range(SEQ.local, 0, CONCURRENT.calls))
    assert.equal(sizeOf(file), limit)
  })

  caseTest(sdk, 'LOG-CONC-07', 'two processes', `this process and a second Node process each append ${CONCURRENT.calls} lines at the same time, ${CONCURRENT.rounds} rounds: none is lost`, async (t) => {
    const log = await lifecycleLogOf(sdk)
    const { paths, file } = scratchLog(t)
    const expected = []
    for (let round = 0; round < CONCURRENT.rounds; round++) {
      // Each round uses its own tags so a line lost in any round shows in the comparison.
      const local = SEQ.local + round
      const other = SEQ.other + round
      const writer = await secondWriter(t, paths.root, other, CONCURRENT.calls, ROOMY)
      writer.go()
      await Promise.all(range(local, 0, CONCURRENT.calls).map((reason) => log(paths, SEQ.code, ROOMY, reason)))
      const [exitCode] = await writer.exited
      assert.equal(exitCode, 0, 'the second writer failed')
      expected.push(...range(local, 0, CONCURRENT.calls), ...range(other, 0, CONCURRENT.calls))
      assert.deepEqual(sortedReasons(file), [...expected].sort(), 'round ' + round + ' lost or duplicated a line')
    }
  })

  caseTest(sdk, 'LOG-CONC-08', 'two processes, trimming cap', 'two processes bursting under a cap that forces trims: the file stays within the cap and every line is complete JSON', async (t) => {
    const log = await lifecycleLogOf(sdk)
    const limit = (CONCURRENT.calls / 4) * await lineBytes(t, log)
    const { paths, file } = scratchLog(t)
    const writer = await secondWriter(t, paths.root, SEQ.other, CONCURRENT.calls, limit)
    writer.go()
    await Promise.all(range(SEQ.local, 0, CONCURRENT.calls).map((reason) => log(paths, SEQ.code, limit, reason)))
    assert.equal((await writer.exited)[0], 0, 'the second writer failed')
    assert.ok(sizeOf(file) <= limit, `the file is ${sizeOf(file)} bytes, over the cap ${limit}`)
    const lines = parsedLines(file)
    assert.ok(lines.length > 0)
    for (const line of lines) assertLine(line, SEQ.code, line.reason)
  })

  // ---------------------------------------------------------------- LOG-BVA-09: the cap's boundary
  /** The file after BOUNDARY_LINES - 1 earlier lines and one boundary call under `limit`. */
  async function boundaryCall(t, log, limitOf) {
    const bytes = await lineBytes(t, log)
    const limit = limitOf(BOUNDARY_LINES * bytes)
    const { paths, file } = scratchLog(t)
    await appendSeq(log, paths, SEQ.local, 0, BOUNDARY_LINES - 1, ROOMY)
    await log(paths, SEQ.code, limit, tag(SEQ.local, BOUNDARY_LINES - 1))
    return { paths, file, limit, bytes }
  }
  for (const [label, delta] of [['exactly limit', 0], ['limit + 1', 1]]) {
    caseTest(sdk, 'LOG-BVA-09', label, `the call whose line brings the file to ${label === 'exactly limit' ? 'exactly' : 'one byte under'} the cap trims nothing`, async (t) => {
      const log = await lifecycleLogOf(sdk)
      const { file, limit } = await boundaryCall(t, log, (full) => full + delta)
      assert.deepEqual(reasons(file), range(SEQ.local, 0, BOUNDARY_LINES))
      assert.equal(sizeOf(file), limit - delta)
    })
  }
  caseTest(sdk, 'LOG-BVA-09', 'limit - 1', 'one byte over the cap: the oldest lines are dropped, the newest (with this call) kept, to about RUNTIME.logKeptShare of the cap', async (t) => {
    const log = await lifecycleLogOf(sdk)
    const share = await keptShareOf(sdk)
    const { file, limit, bytes } = await boundaryCall(t, log, (full) => full - 1)
    const kept = assertNewestRun(file, limit, SEQ.local, BOUNDARY_LINES - 1)
    const target = share * limit
    // "About" the kept share: within one line of it on either side, whether or not the share counts the new line.
    assert.ok(sizeOf(file) > target - bytes && sizeOf(file) <= target + bytes, `kept ${sizeOf(file)} bytes (${kept.length} lines), expected about ${target}`)
  })

  // ---------------------------------------------------------------- LOG-ST-10: after a trim
  caseTest(sdk, 'LOG-ST-10', 'next append', 'the append after a trim does not trim again: the earlier lines stay', async (t) => {
    const log = await lifecycleLogOf(sdk)
    const { paths, file, limit } = await boundaryCall(t, log, (full) => full - 1)
    const before = reasons(file)
    await log(paths, SEQ.code, limit, tag(SEQ.local, BOUNDARY_LINES))
    assert.deepEqual(reasons(file), [...before, tag(SEQ.local, BOUNDARY_LINES)])
  })
  caseTest(sdk, 'LOG-ST-10', 'many calls', 'over many calls under a small cap the file is after every call within the cap, a run of the newest lines ending with that call', async (t) => {
    const log = await lifecycleLogOf(sdk)
    const limit = BOUNDARY_LINES * await lineBytes(t, log)
    const { paths, file } = scratchLog(t)
    for (let n = 0; n < BOUNDARY_LINES * 4; n++) {
      await log(paths, SEQ.code, limit, tag(SEQ.local, n))
      assertNewestRun(file, limit, SEQ.local, n)
    }
  })

  // ---------------------------------------------------------------- LOG-EP-11..12: existing oversize files
  /** Plant `text` as an existing private lifecycle.log, make one call, and check it came back under the cap. */
  async function recovers(t, text) {
    const log = await lifecycleLogOf(sdk)
    const limit = OVERSIZE.capLines * await lineBytes(t, log)
    const { paths, file } = scratchLog(t)
    plant(file, typeof text === 'function' ? text(limit) : text, MODES.created)
    await log(paths, SEQ.code, limit, tag(SEQ.local, 0))
    assert.ok(sizeOf(file) <= limit, `the file is ${sizeOf(file)} bytes, over the cap ${limit}`)
    const lines = parsedLines(file)
    assertLine(lines.at(-1), SEQ.code, tag(SEQ.local, 0))
  }
  caseTest(sdk, 'LOG-EP-11', 'far over the cap', `an existing file ${OVERSIZE.times} times the cap of valid lines is brought under the cap, ending with this call's line`, async (t) => {
    await recovers(t, (limit) => validLines('', limit * OVERSIZE.times))
  })
  // The requirement says "any size": an unterminated blob far over the cap, and one the new line just tips over.
  for (const [label, size] of [['one huge unterminated line', (limit) => limit * OVERSIZE.times], ['unterminated, tipped over by this line', (limit) => limit - 1]]) {
    caseTest(sdk, 'LOG-EP-11', label, 'an existing file that is one garbage line with no newline is brought under the cap, ending with this call\'s line', async (t) => {
      await recovers(t, (limit) => OVERSIZE.garbage.repeat(size(limit)))
    })
  }
  caseTest(sdk, 'LOG-EP-12', 'one huge garbage line', 'an existing file that is one newline-terminated garbage line far over the cap is brought under the cap, ending with this call\'s line', async (t) => {
    await recovers(t, (limit) => OVERSIZE.garbage.repeat(limit * OVERSIZE.times) + LOG.newline)
  })
  caseTest(sdk, 'LOG-EP-12', 'garbage first line', 'an over-cap file whose first line is a cut JSON head is brought under the cap; every remaining line is complete JSON', async (t) => {
    await recovers(t, (limit) => validLines(OVERSIZE.garbageHead + LOG.newline, limit * 2))
  })

  // ---------------------------------------------------------------- LOG-EP-13..16: file safety
  caseTest(sdk, 'LOG-EP-13', 'created', `a new lifecycle.log is created ${octal(MODES.created)}`, async (t) => {
    const log = await lifecycleLogOf(sdk)
    const { paths, file } = scratchLog(t)
    await log(paths, SEQ.code, ROOMY)
    assert.equal(modeOf(file), MODES.created, 'mode ' + octal(modeOf(file)))
  })
  for (const [label, existing] of [['dangling', false], ['to an existing file', true]]) {
    caseTest(sdk, 'LOG-EP-14', label, 'a symlink at the log path is refused: the call rejects and the target is neither created nor changed', async (t) => {
      const log = await lifecycleLogOf(sdk)
      const { paths, file } = scratchLog(t)
      const target = path.join(paths.root, 'target.log')
      if (existing) plant(target, '', MODES.created)
      fs.symlinkSync(target, file)
      const outcome = await settle(() => log(paths, SEQ.code, ROOMY))
      assert.ok(outcome.error, 'the call resolved through a symlink')
      assert.equal(readOr(target), existing ? '' : null)
      assert.ok(fs.lstatSync(file).isSymbolicLink(), 'the link was replaced')
    })
  }
  for (const mode of MODES.accepted) {
    caseTest(sdk, 'LOG-EP-15', octal(mode), 'an existing file with no group/other bit is appended to', async (t) => {
      const log = await lifecycleLogOf(sdk)
      const { paths, file } = scratchLog(t)
      plant(file, '', mode)
      await log(paths, SEQ.code, ROOMY)
      assert.equal(parsedLines(file).length, 1)
    })
  }
  for (const mode of MODES.refused) {
    caseTest(sdk, 'LOG-EP-15', octal(mode), `an existing file with a group/other bit is refused with ${UNSAFE} and left unchanged`, async (t) => {
      const log = await lifecycleLogOf(sdk)
      const { paths, file } = scratchLog(t)
      plant(file, '', mode)
      const outcome = await settle(() => log(paths, SEQ.code, ROOMY))
      assert.equal(outcome.error?.code, UNSAFE, JSON.stringify(outcome))
      assert.equal(readOr(file), '')
      assert.equal(modeOf(file), mode)
    })
  }
  caseTest(sdk, 'LOG-EP-16', 'fifo', `a FIFO at the log path is not a regular file: refused with ${UNSAFE}`, async (t) => {
    const log = await lifecycleLogOf(sdk)
    const { paths, file } = scratchLog(t)
    execFileSync(MKFIFO, ['-m', MODES.created.toString(8), file])
    // A reader holds the FIFO open, so opening it for writing cannot block the case: only the refusal is under test.
    const reader = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK)
    t.after(() => fs.closeSync(reader))
    const outcome = await settle(() => log(paths, SEQ.code, ROOMY))
    assert.equal(outcome.error?.code, UNSAFE, JSON.stringify(outcome))
    assert.ok(fs.lstatSync(file).isFIFO(), 'the FIFO was replaced')
  })
  caseTest(sdk, 'LOG-EP-16', 'directory', `a directory at the log path is not a regular file: refused with ${UNSAFE}`, async (t) => {
    const log = await lifecycleLogOf(sdk)
    const { paths, file } = scratchLog(t)
    fs.mkdirSync(file, { mode: MODES.directory })
    const outcome = await settle(() => log(paths, SEQ.code, ROOMY))
    assert.equal(outcome.error?.code, UNSAFE, JSON.stringify(outcome))
    assert.deepEqual(fs.readdirSync(file), [])
  })
})
