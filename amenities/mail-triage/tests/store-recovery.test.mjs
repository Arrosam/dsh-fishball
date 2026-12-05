import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { openShadowStore } from '../src/store.js'
import { MAIL, temps, world } from './fixtures.mjs'

const SCHEMA_BYTES = Object.freeze({ rule: 1_024, confirmation: 256, oversizedConfirmation: 300 })
const MULTIBYTE = '会' // three UTF-8 bytes
const MULTIBYTE_BYTES = Buffer.byteLength(MULTIBYTE)
// A string of exactly `size` UTF-8 bytes, mostly multibyte so code-unit counts differ from byte counts.
const ofBytes = (size) => MULTIBYTE.repeat(Math.floor(size / MULTIBYTE_BYTES)) + 'x'.repeat(size % MULTIBYTE_BYTES)
const LEASE = Object.freeze({ acquired: 'acquired', released: 'released', release: 'release' })

async function message(child, expected) {
  const [value] = await once(child, 'message')
  assert.equal(value, expected)
}

test('only one writer in this process can open a store for the same binding', async (t) => {
  const w = await world(t)
  await assert.rejects(async () => {
    const overlap = await openShadowStore(w.directory, MAIL.binding)
    await overlap.close()
  }, { code: 'store-busy' })
  await w.reopen()
  assert.deepEqual((await w.tick()).cursor, { uidValidity: MAIL.epoch, uid: 0 }, 'closing releases the writer')
})

test('another process holding the account lease keeps this process out until it releases', { timeout: 10_000 }, async (t) => {
  const directory = temps.make('mail-triage-lease-')
  const child = fork(new URL('./lease-holder.mjs', import.meta.url), [directory, JSON.stringify(MAIL.binding)])
  t.after(() => { child.kill(); temps.remove(directory) })
  await message(child, LEASE.acquired)
  await assert.rejects(openShadowStore(directory, MAIL.binding), { code: 'store-busy' })
  child.send(LEASE.release)
  await message(child, LEASE.released)
  const store = await openShadowStore(directory, MAIL.binding)
  await store.close()
})

test('a syntactically valid but malformed store pauses recovery without overwriting saved bytes', async (t) => {
  const w = await world(t, { oldUids: [1] })
  await w.tick()
  await w.close()
  const paths = await readdir(w.directory, { recursive: true, withFileTypes: true })
  const [file, ...rest] = paths.filter((entry) => entry.isFile())
  assert.ok(file && rest.length === 0, 'fixture locates the persisted store after close')
  const path = join(file.parentPath, file.name)
  const malformed = '{"synthetic":"valid JSON but not mail triage state"}\n'
  await writeFile(path, malformed)
  await assert.rejects(w.reopen(), { code: 'store-corrupt' })
  assert.equal(await readFile(path, 'utf8'), malformed)
  assert.equal(w.calls.snapshot.length, 1, 'must not start from a new watermark')
})

for (const [label, set, limit, oversized] of [
  ['rule instruction', (draft, value) => { draft.rules.instruction = value }, SCHEMA_BYTES.rule, SCHEMA_BYTES.rule + 1],
  ['rule confirmation marker', (draft, value) => { draft.lastRuleConfirmation = value }, SCHEMA_BYTES.confirmation, SCHEMA_BYTES.oversizedConfirmation],
]) {
  test(`store refuses to commit a ${oversized}-byte ${label} and keeps the previous file readable`, async (t) => {
    const w = await world(t)
    await w.tick()
    const before = w.store.read()
    await assert.rejects(w.store.change((draft) => { set(draft, ofBytes(oversized)) }), { code: 'store-invalid' })
    assert.deepEqual(w.store.read(), before, 'a refused change leaves the live state unchanged')
    await w.reopen()
    assert.deepEqual(w.store.read(), before, 'the file still holds the previous readable state')
    await w.store.change((draft) => { set(draft, ofBytes(limit)) })
    const accepted = w.store.read()
    await w.reopen()
    assert.deepEqual(w.store.read(), accepted, `a ${limit}-byte ${label} still commits and reopens`)
  })
}
