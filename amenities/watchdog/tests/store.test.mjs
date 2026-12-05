/**
 * The briefs store (src/store.js): persistence across a reopen and recovery from a corrupt file
 * (a real temp directory), and the watermark's progress through core.js judgements (tests/world.mjs,
 * counted in-memory writes): it never goes backwards, an unchanged one is not written, an
 * unreadable answer still consumes its messages. Sources: the user's decision of 2026-11-20 ("persist
 * them per session"); notes §2.6; R3 review #4. Techniques: ST, EP, BVA.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { openBriefStore } from '../src/store.js'
import { ALLOW, flush, msgs, ROOT, watchdogWorld } from './world.mjs'

const STORE_FILE = 'briefs.json'
const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-store-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
const reopen = (dir, logger = { warn() {} }) => openBriefStore({ dir, logger, write: (file, text) => fs.promises.writeFile(file, text) })

test('ST: briefs persist — a reopened store has each brief as it was last changed', async (t) => {
  const dir = tempDir(t)
  const w = await watchdogWorld(t, { dir })
  await w.brief({ scope: 'tests' })
  await w.store.update(ROOT, { paused: true })
  await w.store.drain()
  const reopened = await reopen(dir)
  assert.deepEqual(reopened.list(), [w.store.get(ROOT)])
  assert.equal(reopened.get(ROOT).paused, true)
})

test('EP: a corrupt briefs file is logged and read as empty', async (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, STORE_FILE), '{not json')
  const logs = []
  const store = await reopen(dir, { warn: (...args) => logs.push(args) })
  assert.deepEqual(store.list(), [])
  assert.equal(logs.length, 1)
})

test('ST: the stored watermark never goes backwards (A reads up to 5, B up to 9; B completes first)', async (t) => {
  const w = await watchdogWorld(t, { messages: msgs(1, 5) })
  await w.brief()
  const a = w.decide()
  await flush()
  w.state.messages = msgs(1, 9)
  const b = w.decide()
  await w.answer(1, ALLOW); await b
  assert.equal(w.watermark(), 9)
  await w.answer(0, ALLOW); await a
  assert.equal(w.watermark(), 9, 'A\'s older watermark 5 overwrote 9')
})

test('BVA: a judgement with no message newer than the watermark (newest seq = watermark) writes nothing', async (t) => {
  const w = await watchdogWorld(t, { messages: msgs(1, 3) })
  await w.brief()
  const first = w.decide()
  await w.answer(0, ALLOW); await first; await w.store.drain()
  assert.equal(w.watermark(), 3)
  const before = w.state.writes
  const second = w.decide()
  await w.answer(1, ALLOW); await second; await w.store.drain()
  assert.equal(w.state.writes, before, 'an unchanged watermark was persisted')
})

test('EP: an unreadable answer still advances the watermark', async (t) => {
  const w = await watchdogWorld(t, { messages: msgs(1, 3) })
  await w.brief()
  const pending = w.decide()
  await w.answer(0, undefined)
  await assert.rejects(pending)
  assert.equal(w.watermark(), 3)
})
