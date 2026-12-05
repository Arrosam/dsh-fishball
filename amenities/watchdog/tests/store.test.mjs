/**
 * src/store.js: persistence across a reopen and a corrupt file (a real temp dir); the watermark's
 * progress through core.js judgements (tests/world.mjs, counted writes). Sources: the user,
 * 2026-11-20 ("persist them per session"); notes §2.6; R3 review #4. Techniques: ST, EP, BVA.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { openBriefStore } from '../src/store.js'
import { ALLOW, flush, msgs, ROOT, watchdogWorld } from './world.mjs'

const tempDir = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-store-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const open = (dir, logs = []) => openBriefStore({ dir, logger: { warn: (...args) => logs.push(args) }, write: fs.promises.writeFile })

test('ST: briefs persist — a reopened store has each brief as it was last changed', async (t) => {
  const dir = tempDir(t)
  const w = await watchdogWorld(t, { dir })
  await w.brief({ scope: 'tests' })
  await w.store.update(ROOT, { paused: true })
  await w.store.drain()
  assert.deepEqual((await open(dir)).list(), [{ ...w.store.get(ROOT), paused: true }])
})

test('EP: a corrupt briefs file is logged and read as empty', async (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'briefs.json'), '{not json')
  const logs = []
  assert.deepEqual([(await open(dir, logs)).list(), logs.length], [[], 1])
})

/** One judgement of messages 1..3 answered with answer: the world and whether decide resolved or rejected. */
async function judgedOnce(t, answer) {
  const w = await watchdogWorld(t, { messages: msgs(1, 3) })
  await w.brief()
  const decided = w.decide().then(() => 'resolved', () => 'rejected')
  await w.answer(0, answer)
  const outcome = await decided
  await w.store.drain()
  return { w, outcome }
}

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
  const { w } = await judgedOnce(t, ALLOW)
  assert.equal(w.watermark(), 3)
  const before = w.state.writes
  const second = w.decide()
  await w.answer(1, ALLOW); await second; await w.store.drain()
  assert.equal(w.state.writes, before, 'an unchanged watermark was persisted')
})

test('EP: an unreadable answer still advances the watermark', async (t) => {
  const { w, outcome } = await judgedOnce(t, undefined)
  assert.deepEqual([outcome, w.watermark()], ['rejected', 3])
})
