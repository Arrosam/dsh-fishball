/**
 * How the lifecycle.log cases reach lifecycleLog (src/native-runtime/files.js, by its exported
 * signature only) and read what it wrote. paths.root is a fresh private scratch folder per case.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempRoot, cleanups } from '@dsh-instance/test-helpers/scratch'
import { importInstance } from '../support/instance.mjs'
import { LOG, SEQ, tag } from './constants.mjs'

export const FILES_MODULE = 'src/native-runtime/files.js'
export const CONSTANTS_MODULE = 'src/native-runtime/constants.js'

export const lifecycleLogOf = async (sdk) => (await importInstance(sdk, FILES_MODULE)).lifecycleLog
export const keptShareOf = async (sdk) => (await importInstance(sdk, CONSTANTS_MODULE)).RUNTIME.logKeptShare

/** A fresh private paths.root and its log file. */
export function scratchLog(t) {
  const root = tempRoot(cleanups(t), LOG.tempPrefix)
  return { paths: { root }, file: path.join(root, LOG.file) }
}

export const readOr = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)
export const sizeOf = (file) => fs.statSync(file).size

/** The file's lines, each checked to be complete JSON ending in a newline. */
export function parsedLines(file) {
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text === '' || text.endsWith(LOG.newline), 'the file ends inside a line: ' + JSON.stringify(text.slice(-80)))
  return text.split(LOG.newline).slice(0, -1).map((line, index) => {
    try { return JSON.parse(line) } catch { assert.fail('line ' + index + ' is not complete JSON: ' + JSON.stringify(line.slice(0, 80))) }
  })
}

/** Write a private file (or one with `mode`) holding `text`. */
export function plant(file, text, mode) {
  fs.writeFileSync(file, text)
  fs.chmodSync(file, mode)
}

/** `head` followed by valid lines (an old timestamp, tagged SEQ.fill) until the text is at least `bytes` long. */
export function validLines(head, bytes) {
  let text = head
  for (let n = 0; Buffer.byteLength(text) < bytes; n++) text += JSON.stringify({ time: new Date(0).toISOString(), code: SEQ.code, reason: tag(SEQ.fill, n) }) + LOG.newline
  return text
}

/** Append lines tagged `prefix` from..to-1, one call after another, under `limit`. */
export async function appendSeq(log, paths, prefix, from, to, limit) {
  for (let n = from; n < to; n++) await log(paths, SEQ.code, limit, tag(prefix, n))
}

/** The byte length of one tagged line, measured from a real call in a scratch folder. */
export async function lineBytes(t, log) {
  const { paths, file } = scratchLog(t)
  await log(paths, SEQ.code, Number.MAX_SAFE_INTEGER, tag(SEQ.local, 0))
  return sizeOf(file)
}
