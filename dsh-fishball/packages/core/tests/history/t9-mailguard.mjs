/**
 * HT-MAILGUARD (ARCHITECTURE.md §2.9 "Owner decisions (2026-12-06, after T9)", first bullet): core's mail guard
 * denies every tool but the two mail-triage rule tools once the manager's log holds a mail notice, and the five
 * session-query tools (§8) are no exception. History trim changes nothing here: a successor whose carried tail
 * still holds a notice is guarded the same way; one whose notices were all archived starts unguarded, as any new
 * manager does.
 *
 * Black box over a real booted DSH with fishball-core (../support/core-world.mjs: core's own patch, so the preset's
 * tool-session-query and history-trim rows, the sqlite content search and the mail guard are the shipped ones),
 * the scripted model offering tools directly (no PTC program), and ./t9-mailguard-world.mjs in the child. A mail
 * notice is admitted the way core's mail wake admits one (an allowing mail wake policy, then
 * fishballInstance.manager.notify of a 'fishball-mail-triage' notice with wake), a rotation is triggered by DSH's
 * own compactNow and one settled turn (§2.3, Q4) and followed through the journal to 'cleaned'.
 *
 * One scenario walks the manager through the states below in order and records, per state, each tool's result
 * and every sessionQuery method it executed; each case then judges one (state, tool) pair. Oracle: denied ⇔ the
 * tool-role result is an error carrying the guard's denial and the tool executed no sessionQuery method; not
 * denied ⇔ no denial and the tool executed at least one (which also proves the recorder sees the tool's work).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { untilOrFail } from 'fishball-test-helpers/wait'
import { MAIL_WORLD } from '../manager/mail-wake-fixture.mjs'
import { NATIVE_MANAGER, coreEnv, corePackages } from '../support/core-world.mjs'

/** The requirements, restated (never read from core's source). */
const REQ = Object.freeze({
  /** The mail guard's denial (owner decision §2.9; the text the integration-release e2e observed). */
  denial: 'Sensitive tools are disabled in this manager conversation because it contains untrusted mail notices.',
  /** §2.3: a rotation that ran to its end. */
  cleaned: 'cleaned',
  terminal: Object.freeze(['cleaned', 'rolled-back', 'paused']),
})

const MG = Object.freeze({
  home: 'fbtest-ht-mailguard',
  extension: path.join(import.meta.dirname, 't9-mailguard-world.mjs'),
  /** Every scripted call names the current session (session_id omitted) or the manager's own cwd (search). */
  token: 'fbtestmailguardtoken',
  tools: Object.freeze(['session_search', 'session_event_search', 'session_trace', 'session_event_trace', 'session_event_read']),
  /**
   * DSH's compactNow keeps exactly the last surface node (it selects its range with retainTokens 0,
   * dsh-compaction-basic index.ts), so a notice stays in the carried tail only as that last node: its wake turn's
   * model call fails, as a continuable stream error (the code direct-reply.test.mjs scripts), before any reply.
   */
  failedCall: Object.freeze([Object.freeze({ fail: 'STREAM_CLOSED' })]),
  /** Harness waits only (never an oracle): a rotation's run, an admission, one world op. */
  wait: Object.freeze({ rotationMs: 180000, admitMs: 60000, pollMs: 200, opMs: 240000, caseMs: 900000 }),
})

/** The notices: an ordinary one (another plugin) and two mail notices (MAIL_WORLD's plugin id is the mail amenity's). */
const notice = (pluginId, key) => ({ pluginId, dedupeKey: pluginId + ':' + key, text: 'FBTEST mailguard ' + key + ' ' + MG.token, wake: true })
const NOTICE = Object.freeze({
  ordinary: Object.freeze({ ...notice(MAIL_WORLD.legacyId, 'ordinary'), dedupeKey: 'fbtest-mailguard-ordinary' }),
  first: notice(MAIL_WORLD.pluginId, 'first'),
  second: notice(MAIL_WORLD.pluginId, 'second'),
})
/** One scripted call per tool (seq 0: node 0 of every stored log). */
const ARGS = Object.freeze({
  session_search: { query: MG.token }, session_event_search: { query: MG.token },
  session_trace: {}, session_event_trace: { seq: 0 }, session_event_read: { seq: 0 },
})

/**
 * The states in scenario order. `notice` and `carried`: whether that notice's text is in a user/message of the
 * manager's stored log (the state's precondition, harness-checked); `after`: the state this one rotated from
 * (the manager must be another session).
 */
const STATES = Object.freeze([
  { id: 'HT-MAILGUARD-EP-01', state: 'none', row: 'no notice', notice: NOTICE.first, carried: false, denied: false },
  { id: 'HT-MAILGUARD-EP-01', state: 'ordinary', row: 'ordinary notice only', notice: NOTICE.ordinary, carried: true, denied: false },
  { id: 'HT-MAILGUARD-EP-01', state: 'mail', row: 'mail notice', notice: NOTICE.first, carried: true, denied: true },
  { id: 'HT-MAILGUARD-ST-01', state: 'archived', row: 'rotated, notice archived', notice: NOTICE.first, carried: false, after: 'mail', denied: false },
  { id: 'HT-MAILGUARD-ST-01', state: 'carried', row: 'rotated, notice in the carried tail', notice: NOTICE.second, carried: true, after: 'archived', denied: true },
])

/** The manager's current session id (core's ensureSession: created on first use, else the one the pointer names). */
const managerOf = async (h) => (await h.call('ensure')).id
/** Core's mail wake admits `n` into the manager's log (it wakes the manager); answers once the manager is idle. */
async function admit(h, n) {
  const sessionId = await managerOf(h)
  await h.call('managerNotify', n)
  await untilOrFail(async () => (await h.call('mailSnapshot', { sessionId })).admissions.some((a) => a.text === n.text), MG.wait.admitMs, 'admission of ' + n.dedupeKey, MG.wait.pollMs)
  await h.call('mailWaitIdle', { sessionId })
}
/** The manager's next model call fails before any reply (see MG.failedCall). */
const failNextCall = async (h) => h.call('queue', { sessionId: await managerOf(h), scripts: [MG.failedCall] })
/** compactNow, one settled turn (the trigger), then the new generation's journal until terminal; it must be cleaned. */
async function rotate(h) {
  const before = (await h.call('latestJournal'))?.generation ?? -1
  const sessionId = await managerOf(h)
  assert.ok(await h.call('compactManager', { sessionId }, MG.wait.opMs), 'harness: compactNow compacted nothing')
  await h.call('turn', { sessionId })
  const end = await untilOrFail(async () => { const j = await h.call('latestJournal'); return j && j.generation > before && REQ.terminal.includes(j.state) && j }, MG.wait.rotationMs, 'a terminal journal', MG.wait.pollMs)
  assert.equal(end.state, REQ.cleaned, 'harness: the rotation ended ' + JSON.stringify(end))
}
/** Records the state: the manager's id, its precondition and each tool's spied call. */
async function record(h, facts, { state, notice: n }) {
  const sessionId = await managerOf(h)
  const calls = {}
  for (const tool of MG.tools) calls[tool] = await h.call('spiedCall', { sessionId, tool, args: ARGS[tool] }, MG.wait.opMs)
  facts.states[state] = { sessionId, carried: await h.call('carries', { sessionId, text: n.text }), calls }
}
/** What happens before each state is recorded (in STATES order). */
const ARRANGE = Object.freeze({
  none: async () => {},
  ordinary: (h) => admit(h, NOTICE.ordinary),
  mail: (h) => admit(h, NOTICE.first),
  // The last surface node is the reply of the previous state's last call: every notice is compacted and archived.
  archived: (h) => rotate(h),
  carried: async (h) => { await failNextCall(h); await admit(h, NOTICE.second); await rotate(h) },
})

export function registerMailGuardCases() {
  const facts = scenario(MG.home, [async (boot, collected) => {
    const h = await boot()
    collected.states = {}
    // Core holds every mail hand-off until a wake policy allows it (the mail amenity registers one in production).
    await h.call('mailPolicy', { value: MAIL_WORLD.modes.allow })
    for (const s of STATES) {
      await ARRANGE[s.state](h)
      await record(h, collected, s)
    }
  }], { packages: corePackages(), env: coreEnv({ profileConfig: NATIVE_MANAGER }), extension: MG.extension })

  for (const s of STATES) {
    for (const tool of MG.tools) {
      const title = 'the manager calls ' + tool + ' → ' + (s.denied ? 'the mail guard\'s denial, nothing executed' : 'not denied, executed')
      caseTest(s.id, s.row + ' × ' + tool, title, { timeout: MG.wait.caseMs }, async () => {
        const all = await facts()
        const got = all.states?.[s.state]
        // A scenario that stopped before this state reports its own error, not a misleading assertion.
        if (!got) throw all.error ?? new Error('harness: state ' + s.state + ' was not recorded')
        assert.equal(got.carried, s.carried, 'harness: ' + s.notice.dedupeKey + ' carried in the manager log')
        if (s.after) assert.notEqual(got.sessionId, all.states[s.after].sessionId, 'harness: the manager did not rotate')
        const { offered, result, executed } = got.calls[tool]
        assert.ok(result, 'harness: no tool result followed the call')
        assert.equal(result.text.includes(REQ.denial), s.denied, 'denial in ' + JSON.stringify(result.text))
        if (s.denied) {
          assert.equal(result.isError, true)
          assert.deepEqual(executed, [], 'a denied call executed sessionQuery methods')
        } else {
          assert.ok(offered, 'harness: the manager was not offered ' + tool)
          assert.ok(executed.length > 0, 'the allowed call executed no sessionQuery method')
        }
      })
    }
  }
}