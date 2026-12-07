import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { MAIL_WORLD as F } from './manager/mail-wake-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

// Requirement R2: the notify journal (notify-keys.jsonl) is not rewritten on every accepted notice once it holds more
// than `notifyKeys` keys: it compacts only after a slack margin (about 1.25x the limit) and trims back to the limit.
// Start-up reads are bounded; notices accepted before a restart are still deduplicated after it.
const NOTIFY = Object.freeze({
  // ASSUMPTION (confirm in stage 2): the default limit (docs/history/plugins/instance-extension-points.md 12.5: 10,000)
  // and no per-test way to lower it. Compaction is allowed to start between SLACK.min and SLACK.max times the limit.
  limit: 10_000, slack: { min: 1.2, max: 1.3 }, batch: 50,
  home: 'fbtest-notify-journal', timeout: 600_000, accepted: 'accepted', pending: 'pending',
  duplicate: { status: 'duplicate' }, held: { status: 'held' },
})
const options = { timeout: NOTIFY.timeout }
const noticeOf = (key) => ({ pluginId: F.legacyId, dedupeKey: key, text: 'FBTEST journal ' + key, wake: false })
const keyOf = (i) => `fbtest-journal:k${String(i).padStart(6, '0')}`
const recordOf = (key, state = NOTIFY.accepted) => JSON.stringify({
  ...noticeOf(key), state,
  message: { id: 'fbtest-id-' + key, role: 'user', content: [{ type: 'text', text: 'FBTEST journal ' + key }], source: { kind: F.noticeKind, form: 'plugin', pluginId: F.legacyId } },
}) + '\n'

/** The journal's key -> last state (an append-only log may hold a key twice: reserved, then accepted), in first-seen order. */
function readJournal(file) {
  const keys = new Map()
  const raw = fs.readFileSync(file, 'utf8')
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let record
    try { record = JSON.parse(line) } catch { continue }
    if (typeof record?.dedupeKey === 'string') keys.set(record.dedupeKey, record.state)
  }
  return { keys, first: keys.keys().next().value, size: raw.length }
}

async function fixture(t) {
  const home = newHome(NOTIFY.home)
  let child
  t.after(async () => { try { await child?.stop() } finally { removeHome(home, NOTIFY.home) } })
  const boot = async () => {
    child = await bootCore(home, { extension: path.join(import.meta.dirname, 'manager', 'mail-owner-world.mjs'), profileConfig: NATIVE_MANAGER })
    await child.call('ensure')
  }
  await boot()
  const file = await child.call('journalFile')
  const f = {
    file,
    notify: (notice) => child.call('managerNotify', notice),
    notifyBatch: (notices) => child.call('notifyBatch', { notices }),
    journal: () => readJournal(file),
    /** Replace the journal with `lines` while DSH is stopped, then boot again. */
    async reseed(lines) {
      await child.stop()
      fs.writeFileSync(file, lines.join(''), { mode: F.fileMode })
      await boot()
    },
    async reboot(crash = false) {
      if (crash) await child.kill(); else await child.stop()
      await boot()
    },
  }
  return f
}

const seed = (count, state) => Array.from({ length: count }, (_, i) => recordOf(keyOf(i), state))
const fresh = (from, count) => Array.from({ length: count }, (_, i) => noticeOf(`fbtest-journal:new${String(from + i).padStart(6, '0')}`))

test('NOTIFY-JOURNAL-BVA: below and at the limit nothing is trimmed, and the first notices above it do not rewrite the file', options, async (t) => {
  const f = await fixture(t)
  const { limit, batch } = NOTIFY
  // Just below the limit, then exactly at it.
  await f.reseed(seed(limit - 1))
  assert.deepEqual(await f.notify(noticeOf('fbtest-journal:below')), NOTIFY.held)
  assert.equal(f.journal().keys.size, limit)
  assert.equal(f.journal().first, keyOf(0), 'a journal at the limit was trimmed')
  // Just above the limit up to a tenth over: still no compaction (not a rewrite per notice).
  // ASSUMPTION: a whole-file rewrite goes through a temp file and rename, so it changes the inode.
  const inode = fs.statSync(f.file).ino
  const sizes = []
  for (let sent = 0; sent < limit / 10; sent += batch) {
    await f.notifyBatch(fresh(sent, batch))
    const { first, keys, size } = f.journal()
    assert.equal(first, keyOf(0), `rewritten after only ${keys.size - limit} keys over the limit`)
    sizes.push(size)
    assert.equal(fs.statSync(f.file).ino, inode, 'the journal file was replaced (rewritten) before the slack margin')
  }
  assert.ok(sizes.every((size, i) => i === 0 || size > sizes[i - 1]), 'the journal shrank or stalled before the slack margin')
  const { keys } = f.journal()
  assert.ok(keys.size > limit + limit / 10 - 1)
  assert.equal(keys.get(keyOf(0)), NOTIFY.accepted, 'the oldest accepted key was evicted before the slack margin')
})

test('NOTIFY-JOURNAL-ST: compaction happens once, between 1.2x and 1.3x the limit, trims back to the limit, keeps the newest keys and survives a restart', options, async (t) => {
  const f = await fixture(t)
  const { limit, batch, slack } = NOTIFY
  await f.reseed(seed(limit))
  const sent = []
  let compactions = 0
  let lastFirst = keyOf(0)
  for (let n = 0; n < Math.ceil(limit * (slack.max - 1) / batch) + 4 && compactions < 2; n++) {
    const notices = fresh(sent.length, batch)
    await f.notifyBatch(notices)
    sent.push(...notices.map(({ dedupeKey }) => dedupeKey))
    const { first, keys } = f.journal()
    if (first !== lastFirst) {
      compactions++
      lastFirst = first
      if (compactions === 1) {
        // Trimmed back to the limit (a compaction triggered by the batch's last notice leaves at most this batch over it).
        assert.ok(keys.size >= limit && keys.size <= limit + batch, `compaction left ${keys.size} keys, not the limit ${limit}`)
        assert.ok(sent.length + limit >= limit * slack.min - batch, `compacted too early, after ${sent.length} extra keys`)
        assert.equal(keys.has(keyOf(0)), false, 'the oldest key survived the trim')
        assert.equal(keys.has(sent.at(-1)), true, 'the newest key was trimmed')
      }
    }
  }
  assert.equal(compactions, 1, 'expected exactly one compaction while crossing the slack margin once')
  // Dedupe: the newest keys answer duplicate, in this process and after a crash restart; the evicted oldest one does not.
  const newest = sent.slice(-20)
  for (const key of newest) assert.deepEqual(await f.notify(noticeOf(key)), NOTIFY.duplicate, key)
  await f.reboot(true)
  for (const key of newest) assert.deepEqual(await f.notify(noticeOf(key)), NOTIFY.duplicate, 'after restart ' + key)
  assert.deepEqual(await f.notify(noticeOf(keyOf(0))), NOTIFY.held, 'an evicted key is a new notice again')
})

test('NOTIFY-JOURNAL-ST: a pending key is never evicted by compaction', options, async (t) => {
  const f = await fixture(t)
  const { limit, batch, slack } = NOTIFY
  const lines = seed(limit)
  lines[0] = recordOf(keyOf(0), NOTIFY.pending) // the oldest record is unfinished work
  await f.reseed(lines)
  for (let sent = 0; sent < Math.ceil(limit * (slack.max - 1) / batch) * batch + batch; sent += batch) await f.notifyBatch(fresh(sent, batch))
  const { keys } = f.journal()
  assert.equal(keys.has(keyOf(1)), false, 'compaction never happened, so this test proves nothing')
  assert.equal(keys.get(keyOf(0)), NOTIFY.pending, 'a pending key was evicted')
})

test('NOTIFY-JOURNAL-EP: a journal far over the limit at start-up still boots, and its newest keys are deduplicated', options, async (t) => {
  const f = await fixture(t)
  const { limit } = NOTIFY
  const total = limit * 3
  await f.reseed(seed(total))
  // The newest `limit` keys are within the design's durability guarantee; the older ones may be dropped by a bounded read.
  for (const i of [total - 1, total - 2, total - limit, total - limit + 1, total - Math.floor(limit / 2)]) {
    assert.deepEqual(await f.notify(noticeOf(keyOf(i))), NOTIFY.duplicate, keyOf(i))
  }
})

test('NOTIFY-JOURNAL-ST: notices accepted before a restart are deduplicated after a clean and after a crash restart', options, async (t) => {
  const f = await fixture(t)
  const notices = fresh(0, 40)
  for (const notice of notices) assert.deepEqual(await f.notify(notice), NOTIFY.held)
  for (const crash of [false, true]) {
    await f.reboot(crash)
    for (const notice of notices) assert.deepEqual(await f.notify(notice), NOTIFY.duplicate, notice.dedupeKey)
  }
})
