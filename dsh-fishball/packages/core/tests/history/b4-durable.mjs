/**
 * HT-DUR: durable files (block B4, src/history/durable.js; ARCHITECTURE.md §2.4 "backed-up", §2.6
 * "disk-full, a bad checksum … stop the step and leave source and backup intact", §3 "durable.js adds
 * only fsync and directory sync"; §2.10 v3: I1 nothing is ever deleted (no remove, a mismatched copy is
 * kept), I2 the pointer switch `swap`, I7 makeDirectory fsyncs every ancestor up to the root). Black box: the module is imported with fishball-test-helpers/bind and
 * driven through its exports only; its fs port is a spy around node:fs/promises that logs every call,
 * injects faults and can flip a byte of a re-read. Real temp folders under the OS temp folder.
 *
 * HistoryError comes from src/history/errors.js (its own module; durable.js does not re-export it).
 *
 * Techniques: EP (DURABLE data, error class, read outcomes), BVA (maxChars at N / N+1, characters vs
 * bytes, free space F-1 / F / F+1, empty and one-byte files), DT (fault × prior content for writeJson,
 * fault for copyWithDigest, swap per stored pointer × expected), ST/order (temp open → temp sync → close →
 * rename → directory sync; swap: temp sync → aside rename → link → directory sync; makeDirectory per call).
 *
 * The spy, the order check and the small helpers are exported for b4-journal.mjs (HT-JNL).
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { frozenData } from 'fishball-test-helpers/frozen'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'

/** fishball-core's folder (tests/history/ is two levels below it). */
const CORE = path.join(import.meta.dirname, '..', '..')
export const historyModule = (name) => importBound(path.join(CORE, 'src', 'history', name + '.js'))

/** The B4 requirements as the interface spec states them; never read from the implementation. */
export const REQ = Object.freeze({
  errorName: 'HistoryError',
  durable: Object.freeze({ fileMode: 0o600, directoryMode: 0o700, digest: 'sha256', read: Object.freeze({ tooLarge: 'too-large', notJson: 'not-json', shape: 'shape' }) }),
  code: Object.freeze({ noSpace: 'history-no-space', corrupt: 'history-corrupt', publishFailed: 'history-publish-failed' }),
  reason: Object.freeze({ transition: 'transition', pointerMoved: 'pointer-moved' }),
  tempSuffix: '.tmp',
  /** swap renames the replaced file aside to <file>.prev (§2.10 I2). */
  prevSuffix: '.prev',
  newline: '\n',
  encoding: 'utf8',
  permissionBits: 0o777,
  hex: /^[0-9a-f]{64}$/,
  methods: Object.freeze(['writeJson', 'readJson', 'makeDirectory', 'syncDirectory', 'digestOf', 'copyWithDigest', 'freeBytes', 'ensureSpace', 'list', 'swap']),
  /** §2.10 I1: no remove operation exists. */
  withdrawn: Object.freeze(['remove']),
  /** The directory fsync is skipped on win32. */
  syncsDirectories: process.platform !== 'win32',
})

/** Test-side names: spy op names and the fs errors to inject. */
export const SPY = Object.freeze({
  handle: 'handle.',
  open: 'open', rename: 'rename', link: 'link', mkdir: 'mkdir', statfs: 'statfs', readFile: 'readFile', read: 'read', createReadStream: 'createReadStream',
  sync: 'handle.sync', close: 'handle.close',
  /** Every port write a file's bytes can go through. */
  writes: Object.freeze(['writeFile', 'appendFile', 'copyFile', 'handle.writeFile', 'handle.write', 'handle.appendFile']),
  /** Ops whose target is their second argument. */
  secondArgTarget: Object.freeze(['rename', 'copyFile', 'link']),
  errno: Object.freeze({ ENOSPC: 'ENOSPC', EIO: 'EIO', EACCES: 'EACCES', ENOENT: 'ENOENT', EISDIR: 'EISDIR' }),
  flipMask: 0xff,
})
const FIXTURE = Object.freeze({
  prefix: 'ht-b4-',
  old: Object.freeze({ v: 'old' }),
  next: Object.freeze({ v: 'next', list: [1, 2, 3], nested: { ok: true } }),
  copyText: 'archive log line\nzweite Zeile — 第三行\n',
  limit: 64,
  stat: Object.freeze({ bavail: 1000, bsize: 4096 }),
  /** makeDirectory's target below the root: three levels. */
  nested: Object.freeze(['a', 'b', 'c']),
  pointer: Object.freeze({ mine: Object.freeze({ sessionId: 'succ-1', generation: 1 }), theirs: Object.freeze({ sessionId: 'other-1' }), stored: Object.freeze({ sessionId: 'src-1' }) }),
})

const temps = new TempDirsHelper()
export const fsError = (code) => Object.assign(new Error(code + ': injected by the HT-B4 spy'), { code })
export const exists = (file) => fsp.access(file).then(() => true, () => false)
/** A file's text, or undefined when it is absent. */
export const contentOf = (file) => fsp.readFile(file, REQ.encoding).catch((error) => error.code === SPY.errno.ENOENT ? undefined : Promise.reject(error))
export const modeOf = async (file) => (await fsp.stat(file)).mode & REQ.permissionBits
const sha256 = (data) => crypto.createHash(REQ.durable.digest).update(data).digest('hex')
export const logText = (log) => log.map((e) => e.op + ' ' + e.file).join(', ')

/** Rejects with a HistoryError of `code` (and `reason` when given); answers the error. */
export async function rejectsHistory(promise, code, reason) {
  let caught
  await assert.rejects(promise, (error) => { caught = error; return true })
  assert.ok(caught instanceof Error, 'not an Error: ' + caught)
  assert.equal(caught.name, REQ.errorName, 'error name (' + caught.message + ')')
  assert.equal(caught.code, code, 'error code (' + caught.message + ')')
  if (reason !== undefined) assert.equal(caught.reason, reason, 'error reason (' + caught.message + ')')
  return caught
}

/** A copy of data (Buffer or string) with its first byte or character changed. */
function flipped(data) {
  if (typeof data === 'string') return data.length === 0 ? data : String.fromCharCode(data.charCodeAt(0) ^ SPY.flipMask) + data.slice(1)
  const copy = Buffer.from(data)
  if (copy.length > 0) copy[0] ^= SPY.flipMask
  return copy
}

/**
 * A spy fs port around node:fs/promises. log holds {op, file, args} per call (FileHandle methods as
 * handle.<name> with the opened path). Options: fail(op, file) answers an error to inject; statfs
 * replaces statfs's answer; flip(file, log) says whether a read of file comes back with a flipped byte.
 */
export function spyFs({ fail, statfs, flip } = {}) {
  const log = []
  const call = (op, file, args) => {
    log.push({ op, file, args })
    return fail?.(op, file, args)
  }
  const shouldFlip = (file) => flip?.(file, log) === true
  const flipStream = (stream) => {
    let done = false
    const out = new Transform({
      transform(chunk, _encoding, callback) {
        if (!done && chunk.length > 0) { done = true; chunk = flipped(chunk) }
        callback(null, chunk)
      },
    })
    stream.on('error', (error) => out.destroy(error))
    return stream.pipe(out)
  }
  const readOffset = (args) => Buffer.isBuffer(args[0]) ? (typeof args[1] === 'number' ? args[1] : (args[1]?.offset ?? 0)) : (args[0]?.offset ?? 0)
  const handleOf = (handle, file) => {
    let readFlipped = false
    return new Proxy(handle, {
      get(target, key) {
        const value = Reflect.get(target, key, target)
        if (typeof value !== 'function') return value
        if (typeof key !== 'string') return value.bind(target)
        return (...args) => {
          const error = call(SPY.handle + key, file, args)
          if (key === SPY.createReadStream) {
            if (error) throw error
            const stream = value.apply(target, args)
            return shouldFlip(file) ? flipStream(stream) : stream
          }
          if (error) return Promise.reject(error)
          const out = value.apply(target, args)
          if (key === SPY.readFile) return out.then((data) => shouldFlip(file) ? flipped(data) : data)
          if (key !== SPY.read) return out
          return out.then((result) => {
            if (!readFlipped && result.bytesRead > 0 && shouldFlip(file)) { readFlipped = true; result.buffer[readOffset(args)] ^= SPY.flipMask }
            return result
          })
        }
      },
    })
  }
  const port = {}
  for (const [name, value] of Object.entries(fsp)) {
    if (typeof value !== 'function') { port[name] = value; continue }
    port[name] = async (...args) => {
      const file = String(args[SPY.secondArgTarget.includes(name) ? 1 : 0])
      const error = call(name, file, args)
      if (error) throw error
      if (name === SPY.statfs && statfs) return { ...statfs }
      const out = await value(...args)
      if (name === SPY.open) return handleOf(out, file)
      return name === SPY.readFile && shouldFlip(file) ? flipped(out) : out
    }
  }
  return { port: Object.freeze(port), log }
}

/** fail for spyFs: error for every op in ops whose target satisfies match. */
export const failOn = (ops, match, error) => (op, file) => ops.includes(op) && match(file) ? error : undefined

/**
 * The durable write order for file in a spy log: the temp (temp, or whatever was renamed onto file)
 * is created, fsynced (and closed when closed) before the rename, and file's folder is opened and
 * fsynced after it.
 */
export function assertDurableOrder(log, file, { temp, closed = false } = {}) {
  const rename = log.findIndex((e) => e.op === SPY.rename && String(e.args[1]) === file && (temp === undefined || String(e.args[0]) === temp))
  assert.ok(rename >= 0, 'no rename onto ' + file + (temp ? ' from ' + temp : '') + ': ' + logText(log))
  const from = String(log[rename].args[0])
  const before = (pred) => log.findLastIndex((e, i) => i < rename && pred(e))
  const created = log.findIndex((e) => (e.op === SPY.open || SPY.writes.includes(e.op)) && e.file === from)
  const synced = before((e) => e.op === SPY.sync && e.file === from)
  assert.ok(created >= 0, 'the temp ' + from + ' was never created through the port')
  assert.ok(synced > created, 'the temp is not fsynced after it is created and before the rename: ' + logText(log))
  if (closed) assert.ok(before((e) => e.op === SPY.close && e.file === from) > synced, 'the temp is not closed between its fsync and the rename: ' + logText(log))
  if (!REQ.syncsDirectories) return
  const directory = path.dirname(file)
  const opened = log.findIndex((e, i) => i > rename && e.op === SPY.open && e.file === directory)
  const dirSynced = log.findIndex((e, i) => i > opened && e.op === SPY.sync && e.file === directory)
  assert.ok(opened > rename && dirSynced > opened, 'the folder ' + directory + ' is not opened and fsynced after the rename: ' + logText(log))
}

/** caseTest with the body run inside a fresh temp folder that is removed afterwards. */
export const tempCase = (id, row, title, fn) => caseTest(id, row, title, () => temps.within(FIXTURE.prefix, fn))

export function registerDurableCases() {
  const t = tempCase
  const durable = () => historyModule('durable')
  const filesWith = async (options) => {
    const spy = spyFs(options)
    return { ...spy, files: (await durable()).createDurableFiles(spy.port) }
  }
  const listing = async (dir) => (await fsp.readdir(dir)).sort()

  // ============================================================== exports (EP)
  t('HT-DUR-EP-01', 'DURABLE', 'DURABLE is deep-frozen data holding {fileMode 0o600, directoryMode 0o700, digest sha256, read reasons}', async () => {
    const { DURABLE } = await durable()
    frozenData.assertDeepFrozen(DURABLE, 'DURABLE')
    // The spec names these fields; further module-owned constants beside them are the module's own vocabulary.
    const named = Object.fromEntries(Object.keys(REQ.durable).map((key) => [key, DURABLE[key]]))
    assert.deepEqual(JSON.parse(JSON.stringify(named)), JSON.parse(JSON.stringify(REQ.durable)))
  })
  t('HT-DUR-EP-02', 'HistoryError', 'errors.js exports HistoryError, an Error subclass, and the errors durable files throw are its instances', async (root) => {
    const { HistoryError } = await historyModule('errors')
    const { createDurableFiles } = await durable()
    assert.equal(typeof HistoryError, 'function')
    assert.ok(HistoryError.prototype instanceof Error)
    const file = path.join(root, 'bad.json')
    await fsp.writeFile(file, '{')
    assert.ok((await rejectsHistory(createDurableFiles().readJson(file), REQ.code.corrupt)) instanceof HistoryError)
  })
  t('HT-DUR-EP-09', 'no HistoryError export', 'durable.js does not export HistoryError (it lives in errors.js only)', async () => {
    assert.equal(Object.hasOwn(await durable(), REQ.errorName), false)
  })
  t('HT-DUR-EP-03', 'createDurableFiles', 'createDurableFiles() (default fs) answers a frozen object with the ten operations and no remove (§2.10 I1)', async () => {
    const files = (await durable()).createDurableFiles()
    assert.ok(Object.isFrozen(files))
    for (const name of REQ.methods) assert.equal(typeof files[name], 'function', name)
    for (const name of REQ.withdrawn) assert.equal(name in files, false, name)
  })

  // ============================================================== writeJson (EP, ST/order, DT faults)
  t('HT-DUR-EP-04', 'content', 'writeJson writes JSON.stringify(value)+newline with mode 0o600 and creates missing parents with 0o700; no temp is left', async (root) => {
    const { files } = await filesWith()
    const file = path.join(root, 'a', 'b', 'value.json')
    assert.equal(await files.writeJson(file, FIXTURE.next), undefined)
    assert.equal(await contentOf(file), JSON.stringify(FIXTURE.next) + REQ.newline)
    assert.equal(await modeOf(file), REQ.durable.fileMode)
    for (const dir of [path.join(root, 'a'), path.dirname(file)]) assert.equal(await modeOf(dir), REQ.durable.directoryMode, dir)
    assert.deepEqual(await listing(path.dirname(file)), [path.basename(file)])
  })
  t('HT-DUR-ST-01', 'order', 'writeJson: temp open → temp fsync → close → rename over the file → folder fsync, through the port', async (root) => {
    const { files, log } = await filesWith()
    const file = path.join(root, 'value.json')
    await files.writeJson(file, FIXTURE.next)
    assertDurableOrder(log, file, { temp: file + REQ.tempSuffix, closed: true })
  })
  // DT: fault × prior content → rejects (ENOSPC as history-no-space with the cause), temp removed, file unchanged.
  const WRITE_FAULTS = [
    ['ENOSPC on the temp write', SPY.writes, SPY.errno.ENOSPC, REQ.code.noSpace],
    ['ENOSPC on the temp fsync', [SPY.sync], SPY.errno.ENOSPC, REQ.code.noSpace],
    ['EIO on the temp fsync', [SPY.sync], SPY.errno.EIO, undefined],
    ['EACCES on the rename', [SPY.rename], SPY.errno.EACCES, undefined],
  ]
  for (const [fault, ops, errno, code] of WRITE_FAULTS) {
    for (const prior of [FIXTURE.old, undefined]) {
      const row = fault + (prior ? ', old file' : ', no file')
      // Whether a temp that never reached its rename is unlinked is not asserted (§2.10 I1 allows unlinking only
      // renamed or linked temps); what matters is that the file keeps its previous content.
      t('HT-DUR-DT-01', row, 'writeJson with ' + row + ': rejects' + (code ? ' as ' + code : '') + ' and the file keeps its previous content', async (root) => {
        const file = path.join(root, 'value.json')
        const temp = file + REQ.tempSuffix
        const before = prior === undefined ? undefined : JSON.stringify(prior) + REQ.newline
        if (before !== undefined) await fsp.writeFile(file, before)
        const injected = fsError(errno)
        const { files } = await filesWith({ fail: failOn(ops, (target) => target === temp || target === file, injected) })
        if (code) assert.equal((await rejectsHistory(files.writeJson(file, FIXTURE.next), code)).cause, injected, 'cause')
        else await assert.rejects(files.writeJson(file, FIXTURE.next))
        assert.equal(await contentOf(file), before)
      })
    }
  }

  // ============================================================== readJson (EP, BVA)
  const quoted = (char, length) => '"' + char.repeat(length - 2) + '"'
  const READS = [
    // [row, raw text (undefined: absent), maxChars, {value} | {reason}]
    ['absent file', undefined, undefined, { value: undefined }],
    ['object', JSON.stringify(FIXTURE.next) + REQ.newline, undefined, { value: FIXTURE.next }],
    ['length = maxChars', quoted('x', FIXTURE.limit), FIXTURE.limit, { value: JSON.parse(quoted('x', FIXTURE.limit)) }],
    ['length = maxChars + 1', quoted('x', FIXTURE.limit + 1), FIXTURE.limit, { reason: REQ.durable.read.tooLarge }],
    ['maxChars characters of 2-byte text (more bytes than maxChars)', quoted('é', FIXTURE.limit), FIXTURE.limit, { value: JSON.parse(quoted('é', FIXTURE.limit)) }],
    ['no maxChars, large text', quoted('y', FIXTURE.limit * FIXTURE.limit), undefined, { value: JSON.parse(quoted('y', FIXTURE.limit * FIXTURE.limit)) }],
    ['empty file', '', undefined, { reason: REQ.durable.read.notJson }],
    ['truncated JSON', JSON.stringify(FIXTURE.next).slice(0, -2), undefined, { reason: REQ.durable.read.notJson }],
    ['not JSON', 'sessionId=x', undefined, { reason: REQ.durable.read.notJson }],
  ]
  for (const [row, text, maxChars, expected] of READS) {
    const outcome = expected.reason ? 'HistoryError history-corrupt, reason ' + expected.reason : 'the parsed value'
    t('HT-DUR-BVA-01', row, 'readJson of ' + row + (maxChars ? ' (maxChars ' + maxChars + ')' : '') + ' answers ' + outcome, async (root) => {
      const { files } = await filesWith()
      const file = path.join(root, 'value.json')
      if (text !== undefined) await fsp.writeFile(file, text)
      const read = files.readJson(file, maxChars === undefined ? undefined : { maxChars })
      if (expected.reason) return void await rejectsHistory(read, REQ.code.corrupt, expected.reason)
      assert.deepEqual(await read, expected.value)
    })
  }
  t('HT-DUR-EP-05', 'other I/O error', 'readJson rethrows any other I/O error unchanged (a folder: EISDIR, not a HistoryError)', async (root) => {
    const { files } = await filesWith()
    await assert.rejects(files.readJson(root), (error) => error.code === SPY.errno.EISDIR && error.name !== REQ.errorName)
  })

  // ============================================================== syncDirectory, digestOf (EP, BVA)
  t('HT-DUR-ST-02', 'syncDirectory', 'syncDirectory opens the folder and fsyncs it through the port', async (root) => {
    const { files, log } = await filesWith()
    await files.syncDirectory(root)
    if (!REQ.syncsDirectories) return
    const opened = log.findIndex((e) => e.op === SPY.open && e.file === root)
    assert.ok(opened >= 0 && log.findIndex((e, i) => i > opened && e.op === SPY.sync && e.file === root) > opened, logText(log))
  })
  for (const [row, data] of [['empty file', ''], ['one byte', 'a'], ['multi-byte text', FIXTURE.copyText]]) {
    t('HT-DUR-BVA-02', row, 'digestOf(' + row + ') answers the byte length and lowercase hex sha256 node:crypto computes', async (root) => {
      const { files } = await filesWith()
      const file = path.join(root, 'data.bin')
      await fsp.writeFile(file, data)
      const digest = await files.digestOf(file)
      assert.deepEqual({ ...digest }, { bytes: Buffer.byteLength(data), sha256: sha256(data) })
      assert.match(digest.sha256, REQ.hex)
    })
  }

  // ============================================================== copyWithDigest (EP, ST/order, DT faults)
  const copyCase = (id, row, title, body) => t(id, row, title, async (root) => {
    const from = path.join(root, 'source.jsonl')
    const to = path.join(root, 'history', '1', 'backup', 'source.jsonl')
    await fsp.writeFile(from, FIXTURE.copyText)
    await body({ root, from, to })
  })
  /** No target was created, and the source is unchanged. */
  const assertNoCopy = async ({ from, to }) => {
    assert.equal(await exists(to), false, 'target created')
    assert.equal(await contentOf(from), FIXTURE.copyText, 'source changed')
  }
  copyCase('HT-DUR-EP-06', 'copy', 'copyWithDigest copies the bytes (parents created), answers {bytes, sha256} equal to node:crypto\'s and leaves no temp', async ({ from, to }) => {
    const { files } = await filesWith()
    const digest = await files.copyWithDigest(from, to)
    assert.deepEqual({ ...digest }, { bytes: Buffer.byteLength(FIXTURE.copyText), sha256: sha256(FIXTURE.copyText) })
    assert.equal(await contentOf(to), FIXTURE.copyText)
    assert.deepEqual(await listing(path.dirname(to)), [path.basename(to)])
    assert.equal(await contentOf(from), FIXTURE.copyText, 'source changed')
  })
  copyCase('HT-DUR-ST-03', 'order', 'copyWithDigest is durable: the temp sibling is fsynced before it is renamed onto the target, then the folder is fsynced', async ({ from, to }) => {
    const { files, log } = await filesWith()
    await files.copyWithDigest(from, to)
    assertDurableOrder(log, to)
  })
  /** Reads of file once something has been renamed onto to: the re-read after the durable copy. */
  const reReadOf = (file, to) => (read, log) => read === file && log.some((e) => e.op === SPY.rename && String(e.args[1]) === to)
  for (const [row, side] of [['flipped byte in the target re-read', 'to'], ['flipped byte in the source re-read', 'from']]) {
    copyCase('HT-DUR-DT-02', row, 'copyWithDigest with a ' + row + ': history-corrupt, the mismatched copy is kept (§2.10 I1: never removed), the source is intact', async (paths) => {
      const { files, log } = await filesWith({ flip: reReadOf(paths[side], paths.to) })
      await rejectsHistory(files.copyWithDigest(paths.from, paths.to), REQ.code.corrupt)
      assert.equal(await contentOf(paths.to), FIXTURE.copyText, 'the copy is not kept')
      assert.equal(await contentOf(paths.from), FIXTURE.copyText, 'source changed')
      assertNoUnlinkOf(log, [paths.to, paths.from])
    })
  }
  copyCase('HT-DUR-DT-02', 'ENOSPC', 'copyWithDigest with ENOSPC on the copy: history-no-space, no target, the source is intact', async (paths) => {
    const { files } = await filesWith({ fail: failOn(SPY.writes, (target) => target === paths.to || target === paths.to + REQ.tempSuffix, fsError(SPY.errno.ENOSPC)) })
    await rejectsHistory(files.copyWithDigest(paths.from, paths.to), REQ.code.noSpace)
    await assertNoCopy(paths)
  })
  copyCase('HT-DUR-DT-02', 'missing source', 'copyWithDigest of a missing source: the ENOENT error propagates and the target is not created', async ({ root, to }) => {
    const { files } = await filesWith()
    await assert.rejects(files.copyWithDigest(path.join(root, 'absent.jsonl'), to), (error) => error.code === SPY.errno.ENOENT)
    assert.equal(await exists(to), false)
  })

  // ============================================================== freeBytes, ensureSpace (BVA, DT)
  const free = FIXTURE.stat.bavail * FIXTURE.stat.bsize
  t('HT-DUR-EP-07', 'freeBytes', 'freeBytes(dir) answers statfs bavail × bsize', async (root) => {
    const { files } = await filesWith({ statfs: FIXTURE.stat })
    assert.equal(await files.freeBytes(root), free)
  })
  for (const [row, bytes, enough] of [['0 bytes', 0, true], ['free - 1', free - 1, true], ['free (equal)', free, true], ['free + 1', free + 1, false]]) {
    t('HT-DUR-BVA-03', row, 'ensureSpace(dir, ' + row + ') with ' + free + ' bytes free ' + (enough ? 'resolves' : 'throws history-no-space'), async (root) => {
      const { files } = await filesWith({ statfs: FIXTURE.stat })
      if (!enough) return void await rejectsHistory(files.ensureSpace(root, bytes), REQ.code.noSpace)
      assert.equal(await files.ensureSpace(root, bytes), undefined)
    })
  }

  // ============================================================== makeDirectory (ST: every call, every ancestor; §2.10 I7)
  /** Every directory from dir up to (not including) root has its parent opened and fsynced in log[from…]. */
  const assertAncestorsSynced = (log, root, dir, from = 0) => {
    if (!REQ.syncsDirectories) return
    const missing = []
    for (let d = dir; d !== root && d.startsWith(root); d = path.dirname(d)) {
      const parent = path.dirname(d)
      const opened = log.findIndex((e, i) => i >= from && e.op === SPY.open && e.file === parent)
      if (opened < 0 || log.findIndex((e, i) => i > opened && e.op === SPY.sync && e.file === parent) < 0) missing.push(parent)
    }
    assert.deepEqual(missing, [], 'parents not fsynced: ' + logText(log.slice(from)))
  }
  t('HT-DUR-ST-04', 'fresh', 'makeDirectory(dir) creates dir and its missing parents (0o700) and fsyncs the parent of every directory from dir up to the root', async (base) => {
    const root = path.join(base, 'fishball')
    await fsp.mkdir(root)
    const spy = spyFs()
    const files = (await durable()).createDurableFiles(spy.port, { root })
    const dir = path.join(root, ...FIXTURE.nested)
    await files.makeDirectory(dir)
    for (let d = dir; d !== root; d = path.dirname(d)) assert.equal(await modeOf(d), REQ.durable.directoryMode, d)
    assertAncestorsSynced(spy.log, root, dir)
  })
  t('HT-DUR-ST-04', 'existing', 'makeDirectory(dir) of an existing dir again fsyncs the parent of every directory up to the root (a retry never skips one)', async (base) => {
    const root = path.join(base, 'fishball')
    const dir = path.join(root, ...FIXTURE.nested)
    await fsp.mkdir(dir, { recursive: true })
    const spy = spyFs()
    const files = (await durable()).createDurableFiles(spy.port, { root })
    await files.makeDirectory(dir)
    assertAncestorsSynced(spy.log, root, dir)
    const second = spy.log.length
    await files.makeDirectory(dir)
    assertAncestorsSynced(spy.log, root, dir, second)
  })

  // ============================================================== swap: the pointer compare-and-swap (DT, ST; §2.10 I2)
  const P = FIXTURE.pointer
  const pointerText = (value) => JSON.stringify(value) + REQ.newline
  /** A swap case: <root>/chat.json holds stored (undefined: absent) before body runs. */
  const swapCase = (id, row, title, stored, body, options) => t(id, row, title, async (root) => {
    const file = path.join(root, 'chat.json')
    if (stored !== undefined) await fsp.writeFile(file, pointerText(stored))
    const spy = spyFs(options?.(file))
    await body({ file, files: (await durable()).createDurableFiles(spy.port, { root }), log: spy.log })
  })
  swapCase('HT-DUR-DT-03', 'no pointer, expected none', 'swap(file, value, undefined) with no file links a synced temp to the file: JSON+newline, 0o600, no .prev', undefined, async ({ file, files, log }) => {
    await files.swap(file, P.mine, undefined)
    assert.equal(await contentOf(file), pointerText(P.mine))
    assert.equal(await modeOf(file), REQ.durable.fileMode)
    assert.equal(await exists(file + REQ.prevSuffix), false, '.prev written although no pointer existed')
    assertSwapOrder(log, file, false)
  })
  swapCase('HT-DUR-DT-03', 'expected pointer', 'swap(file, value, expected) over the expected pointer: the file holds value, .prev holds the replaced pointer (kept), order temp fsync → aside → link → folder fsync', P.stored, async ({ file, files, log }) => {
    await files.swap(file, P.mine, P.stored)
    assert.equal(await contentOf(file), pointerText(P.mine))
    assert.deepEqual(JSON.parse(await contentOf(file + REQ.prevSuffix)), P.stored)
    assertSwapOrder(log, file, true)
  })
  swapCase('HT-DUR-DT-03', 'another pointer', 'swap over a pointer that is not the expected one: history-publish-failed / pointer-moved, theirs stays in the file', P.theirs, async ({ file, files }) => {
    await rejectsHistory(files.swap(file, P.mine, P.stored), REQ.code.publishFailed, REQ.reason.pointerMoved)
    assert.deepEqual(JSON.parse(await contentOf(file)), P.theirs)
  })
  swapCase('HT-DUR-DT-03', 'competitor, expected none', 'swap(file, value, undefined) when a pointer exists (a competitor created it): history-publish-failed / pointer-moved, theirs stays', P.theirs, async ({ file, files }) => {
    await rejectsHistory(files.swap(file, P.mine, undefined), REQ.code.publishFailed, REQ.reason.pointerMoved)
    assert.deepEqual(JSON.parse(await contentOf(file)), P.theirs)
  })
  swapCase('HT-DUR-DT-03', 'check rejects', 'swap whose check() rejects: the same error, the stored pointer unchanged', P.stored, async ({ file, files }) => {
    const refused = new Error('check refused (HT-DUR)')
    await assert.rejects(files.swap(file, P.mine, P.stored, () => { throw refused }), (error) => error === refused)
    assert.deepEqual(JSON.parse(await contentOf(file)), P.stored)
  })
  // Only the temp's link fails; the restore of the aside copy (however it is made) is not faulted.
  swapCase('HT-DUR-DT-03', 'link fails', 'swap whose link of the temp fails after the aside rename: rejects and the expected pointer is restored in the file', P.stored, async ({ file, files }) => {
    await assert.rejects(files.swap(file, P.mine, P.stored))
    assert.deepEqual(JSON.parse(await contentOf(file)), P.stored)
  }, (file) => ({ fail: (op, target, args) => (op === SPY.link && target === file && String(args[0]).endsWith(REQ.tempSuffix) ? fsError(SPY.errno.EIO) : undefined) }))
}

/** swap's durable order for file in a spy log (§2.10 I2): the temp is fsynced before the aside rename (when a pointer
 * existed), the aside rename precedes the hard link of the temp onto file, and the folder is fsynced after the link. */
export function assertSwapOrder(log, file, aside) {
  const linked = log.findIndex((e) => e.op === SPY.link && String(e.args[1]) === file)
  assert.ok(linked >= 0, 'no link onto ' + file + ': ' + logText(log))
  const temp = String(log[linked].args[0])
  const synced = log.findLastIndex((e, i) => i < linked && e.op === SPY.sync && e.file === temp)
  assert.ok(synced >= 0, 'the temp ' + temp + ' is not fsynced before the link: ' + logText(log))
  const renamed = log.findIndex((e) => e.op === SPY.rename && String(e.args[0]) === file && String(e.args[1]) === file + REQ.prevSuffix)
  if (aside) assert.ok(renamed > synced && renamed < linked, 'the aside rename is not between the temp fsync and the link: ' + logText(log))
  else assert.equal(renamed, -1, 'renamed aside although no pointer existed')
  if (!REQ.syncsDirectories) return
  const directory = path.dirname(file)
  const opened = log.findIndex((e, i) => i > linked && e.op === SPY.open && e.file === directory)
  assert.ok(opened > linked && log.findIndex((e, i) => i > opened && e.op === SPY.sync && e.file === directory) > opened, 'the folder is not fsynced after the link: ' + logText(log))
}

/** §2.10 I1: no unlink / rm / rmdir of any of files through the port. */
function assertNoUnlinkOf(log, files) {
  const removals = log.filter((e) => ['unlink', 'rm', 'rmdir'].includes(e.op) && files.includes(e.file))
  assert.deepEqual(removals.map((e) => e.op + ' ' + e.file), [], 'removed')
}
