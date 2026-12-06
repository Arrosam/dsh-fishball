/**
 * History trim T9 end to end on a real-sized fixture (ARCHITECTURE.md §5.4, §8.1 step 5, §2.10 v3),
 * black box: one throwaway DSH home with the T1 generator's manager log installed as the Fishball
 * manager's log, cold starts before and after one real rotation, DSH's stored-format check on the
 * successor and the archives, everything the rotation keeps (§2.10: nothing is ever deleted: the old log, the
 * archives and the successor; no copy of the old log is made, the journal's frozen measure names its bytes), and the manager's session-query tools on the archive.
 *
 * Release only (integration-release). Light by default (the unit fixture, N = 1); FBTEST_HEAVY=1 runs the
 * manager-28mb fixture with N = 3 and judges the §5.4 acceptance "reproducibly faster usable chat".
 * FBTEST_E2E_REPORT=<file> writes the numbers as markdown (./E2E-RESULTS.md holds the heavy run's).
 *
 * Techniques: ST (the journal's success path), EP (stored-format partitions, traces of the old id, cold
 * open reads per run, disk parts), DT (caller cwd × tool), UC (cold start before/after, acceptance).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { caseTest } from 'fishball-test-helpers/cases'
import { DSH_VERSION } from 'fishball-test-helpers/dsh'
import { everyPartition, show } from '../support/report.mjs'
import { CASE, E2E } from './constants.mjs'
import { coldMetrics, diskMetrics, renderReport, sideSummary, summary, trimMetrics } from './report.mjs'
import { MODE, e2eFacts } from './world.mjs'

const OPTIONS = Object.freeze({ timeout: E2E.budget.testMs })
/** The scenario's facts; a failed step fails every case with its own error. */
async function facts() {
  const f = await e2eFacts()
  if (f.error) throw f.error
  return f
}
/** One row over a whole table: every partition checked, each failing one named. */
const table = (id, title, partitions) => caseTest(id, MODE.name, title, OPTIONS, async () => {
  const f = await facts()
  await everyPartition(partitions(f), ([, check]) => check(f), ([name]) => name)
})
const sessionsIn = (reads, ids) => reads.filter((r) => ids.some((id) => r.file.includes(id))).reduce((n, r) => n + r.bytes, 0)
const archiveIds = (f) => f.facts.manifest.archives.map((a) => a.sessionId)
/** Bytes each after-trim cold open read from the logs of idsOf(f, run). */
const openBytes = (f, idsOf) => f.after.map((r) => sessionsIn(r.openReads, idsOf(f, r)))

// ---- ST: the journal's success path (§2.10) and the pointer it publishes (§2.1)
table(CASE.state, 'the rotation runs pending → … → done in the success order; before runs (opted out) start none; the pointer names the successor', () => [
  ['the restart boundary scan starts the rotation (§2.3, §8.1 step 2: no new compaction needed)', (f) => assert.equal(f.trim.scanStarted, true, 'no generation within ' + E2E.budget.startMs + ' ms of the activation; the rotation ran only after a live compaction ' + show(f.trim.trigger))],
  ['before runs start no generation', (f) => assert.deepEqual(f.before.map((r) => r.history), f.before.map(() => null))],
  ['the latest journal ends done without failure', (f) => assert.deepEqual([f.trim.journal?.state, f.trim.journal?.failure ?? null], [E2E.done, null], show(f.trim.logs))],
  ['states seen in success order', (f) => {
    const seen = Object.entries(f.trim.seen).sort(([, a], [, b]) => a - b).map(([s]) => s)
    assert.deepEqual(seen.filter((s) => !E2E.states.includes(s)), [], 'non-success states seen')
    assert.deepEqual(seen, [...seen].sort((a, b) => E2E.states.indexOf(a) - E2E.states.indexOf(b)))
  }],
  ['pointer = {successor, generation, manifest}', (f) => assert.deepEqual(f.facts.pointer, { sessionId: f.facts.manifest.current, generation: f.facts.generation, manifest: E2E.files.history + '/' + f.facts.generation + '/' + E2E.files.manifest })],
  ['manifest.previous is the fixture', (f) => assert.equal(f.facts.manifest.previous, f.fixture.id)],
  ['the reopened manager is the successor', (f) => assert.equal(f.trim.managerId, f.facts.manifest.current)],
])

// ---- EP: DSH's stored-format check (stored V4 reader, restoreReleasedV4Artifact with KNOWN_SESSION_EVENT_TYPES, Session.create)
table(CASE.stored, 'the successor and every archive pass DSH\'s stored-V4 check, in the manager\'s cwd; the successor resumes cold', () => [
  ['successor', (f) => { const s = f.facts.stored[f.facts.manifest.current]; assert.equal(s?.ok, true, show(s?.error)); assert.equal(s.header.cwd, f.facts.cwd); assert.equal(s.header.isSeeded, false) }],
  ['archives', (f) => {
    assert.ok(archiveIds(f).length > 0, 'no archive')
    for (const id of archiveIds(f)) { const s = f.facts.stored[id]; assert.equal(s?.ok, true, id + ' ' + show(s?.error)); assert.equal(s.header.cwd, f.facts.cwd) }
  }],
  ['cold resume after trim names the successor', (f) => assert.deepEqual(f.after.map((r) => r.managerId), f.after.map(() => f.facts.manifest.current))],
])

// ---- EP: what the rotation keeps (§2.10 "What is kept", I1, I2: add and switch only, nothing is ever deleted)
/** The fence's journaled measure of the old log file (§2.10 frozen.bytes/sha256) as {exists, bytes, sha256}. */
const journaled = (f) => ({ exists: true, bytes: f.facts.journal.frozen?.bytes, sha256: f.facts.journal.frozen?.sha256 })
table(CASE.kept, 'the old id is kept: stored, listed, queried, still a workspace member, not archived, its log byte-identical to the journal\'s frozen measure; no backup copy; archives and successor listed; nothing deleted', () => [
  ['persistence.stat', (f) => assert.equal(f.facts.old.stat, true)],
  ['persistence.list', (f) => assert.equal(f.facts.old.listed, true)],
  ['sessionQuery by id', (f) => assert.equal(f.facts.old.queried, 1)],
  ['workspace membership', (f) => assert.equal(f.facts.old.member, true)],
  ['no retire: the old session is not archived', (f) => assert.equal(f.facts.old.archived, false)],
  ['log folder', (f) => assert.equal(f.facts.old.folder, true)],
  ['the journal\'s frozen records the old log file (bytes, sha256)', (f) => assert.ok(f.facts.journal.frozen?.bytes > 0 && typeof f.facts.journal.frozen.sha256 === 'string', show(f.facts.journal.frozen))],
  ['old log byte-identical to the frozen measure journaled at the fence', (f) => assert.deepEqual(f.facts.old.log, journaled(f))],
  ['old log unchanged after the later cold processes', (f) => assert.deepEqual(f.search.oldLog, journaled(f))],
  ['no backup: the journal has no backup field, history/<g>/ has no backup folder and no copy of the log file', (f) => {
    assert.equal(f.facts.journal.hasBackup, false)
    const named = (name) => f.facts.generationFiles.filter((file) => file.split('/').includes(name))
    assert.deepEqual([...named(E2E.files.backup), ...named(f.facts.logName)], [], show(f.facts.generationFiles))
  }],
  ['archives and successor listed', (f) => assert.deepEqual([f.facts.archivesListed, f.facts.listed.includes(f.facts.manifest.current)], [true, true])],
  ['nothing deleted: every session listed before the rotation is listed after it and after the later cold processes', (f) => {
    for (const listed of [f.facts.listed, f.search.listed]) assert.deepEqual(f.trim.listedBefore.filter((id) => !listed.includes(id)), [])
  }],
  ['DSH\'s own search in the manager\'s cwd still reads the kept old session', (f) => assert.equal(f.search.direct.old, true)],
])

// ---- EP: what a cold open reads (§5.4 acceptance: no reads of replaced logs or archives on a normal cold open)
table(CASE.coldReads, 'every cold open after trim reads its own log and no archive or replaced (kept) log', () => [
  // Harness check: the recorder saw each cold open read the manager's own log.
  ['own log read', (f) => { const own = openBytes(f, (_, r) => [r.managerId]); assert.ok(own.every((b) => b > 0), show(own)) }],
  ['no archive bytes', (f) => assert.deepEqual(openBytes(f, archiveIds), f.after.map(() => 0))],
  // §2.10 I6: every job (the activation scan's included) sizes the kept source log, and DSH's persistence.stat reads its
  // generation header to locate it. So a cold open may read what one stat reads, never the log's content.
  ['replaced log: no content read (at most one DSH stat of it, far below its size)', (f) => {
    const bound = f.facts.old.statReadBytes
    assert.ok(bound < f.facts.journal.frozen?.bytes, show({ bound, log: f.facts.journal.frozen?.bytes }))
    const read = openBytes(f, (x) => [x.fixture.id])
    assert.ok(read.every((b) => b <= bound), show({ read, bound }))
  }],
])

// ---- DT: caller cwd × tool × mail notice in the manager's log (§8.1 step 5, §8.2: the tools are scoped by the
// caller's cwd; §2.9 owner decision, HT-MAILGUARD: in the manager they are denied while its log holds a mail notice)
/** The manager's own calls: denied by the mail guard (nothing found or read) exactly while its log holds a mail notice. */
const managerRow = (found) => (r, s) => assert.deepEqual([r.isError, r.denied, r[found]], s.mailNotice ? [true, true, false] : [false, false, true], 'mail notice in the manager\'s log: ' + s.mailNotice)
const SEARCH_ROWS = Object.freeze([
  ['manager cwd × session_search → names the archive; denied while the log holds a mail notice', 'manager', 'search', managerRow('archive')],
  ['manager cwd × session_event_read → the verbatim block; denied while the log holds a mail notice', 'manager', 'read', managerRow('verbatim')],
  ['other cwd × session_search → no archive', 'other', 'search', (r) => assert.equal(r.archive, false)],
  ['other cwd × session_event_read → refused', 'other', 'read', (r) => assert.deepEqual([r.isError, r.token], [true, false])],
])
table(CASE.search, 'the manager\'s session-query tools find and read the archive for a planted probe (denied by the mail guard while the manager\'s log holds a mail notice); another cwd is refused', () => [
  ['harness: whether the manager\'s log holds a mail notice was observed', (f) => assert.equal(typeof f.search.manager.mailNotice, 'boolean')],
  ['probe planted in an archive, byte-equal to the fixture', (f) => assert.deepEqual(f.facts.probe, { found: true, parity: true })],
  ['DSH\'s own search in the manager\'s cwd names the archive', (f) => assert.equal(f.search.direct.archive, true)],
  ...SEARCH_ROWS.map(([name, caller, tool, check]) => [name, (f) => {
    assert.ok(f.search[caller].offered.includes(E2E.tool[tool]), caller + ' was not offered ' + E2E.tool[tool] + ': ' + show(f.search[caller].offered))
    assert.ok(f.search[caller][tool], 'no tool result')
    try { check(f.search[caller][tool], f.search[caller]) } catch (error) { throw new Error(error.message + ' (tool error code ' + show(f.search[caller][tool].code) + ')') }
  }]),
])

// ---- EP: disk parts (§5.4 measures active and archive separately; §2.10: no copy is made, nothing shrinks automatically)
table(CASE.disk, 'disk: the active log shrinks, archives exist, no backup at any time, the replaced log stays; growth = successor + archives', () => [
  ['active after < active before', (f) => { const d = diskMetrics(f); assert.ok(d.activeAfter < d.activeBefore, show(d)) }],
  ['archives > 0 bytes', (f) => assert.ok(diskMetrics(f).archives > 0)],
  ['no backup folder seen during the rotation', (f) => assert.equal(f.trim.backupMax, 0)],
  ['replaced log kept: the frozen bytes', (f) => assert.equal(diskMetrics(f).replacedKept, f.facts.journal.frozen?.bytes)],
  ['stored-log growth across the rotation = successor + archives (no copy of the old log)', (f) => { const d = diskMetrics(f); assert.equal(d.added, d.activeAfter + d.archives, show(d)) }],
])

// ---- UC: cold starts before and after, with the numbers
caseTest(CASE.cold, MODE.name, 'cold starts before (fixture) and after (successor) trim: the manager resumes the recorded id and replies; numbers reported', OPTIONS, async (t) => {
  const f = await facts()
  assert.deepEqual(f.before.map((r) => r.managerId), f.before.map(() => f.fixture.id), 'before: the manager is not the fixture')
  const numbers = { before: sideSummary(f.before), after: sideSummary(f.after), trim: trimMetrics(f.trim), firstSearchMs: f.search.firstSearchMs, disk: diskMetrics(f) }
  t.diagnostic(JSON.stringify(numbers))
  const report = renderReport({ mode: MODE, dshVersion: DSH_VERSION, f, date: new Date().toISOString() })
  console.log(report)
  if (process.env[E2E.reportEnv]) fs.writeFileSync(process.env[E2E.reportEnv], report)
})

// ---- UC: the acceptance (§5.4: reproducibly faster usable chat), on the real-sized fixture only
caseTest(CASE.faster, MODE.name, 'reproducibly faster: every after-trim run reaches the manager and its first reply sooner than every before-trim run', {
  ...OPTIONS, skip: MODE === E2E.modes.heavy ? false : 'acceptance is judged on the manager-28mb fixture (set ' + E2E.heavy.env + '=' + E2E.heavy.on + ')',
}, async () => {
  const f = await facts()
  const [before, after] = [f.before, f.after].map((runs) => runs.map(coldMetrics))
  for (const key of ['managerReadyMs', 'firstReplyMs']) {
    const slowestAfter = summary(after.map((m) => m[key])).max
    const fastestBefore = summary(before.map((m) => m[key])).min
    assert.ok(slowestAfter < fastestBefore, key + ': slowest after ' + slowestAfter + ' ms ≥ fastest before ' + fastestBefore + ' ms')
  }
})
