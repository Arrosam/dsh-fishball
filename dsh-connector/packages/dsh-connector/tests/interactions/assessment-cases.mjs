/**
 * Approval cards, server side, SPEC A1, A9, A10 and A12 on a real booted DSH: a managed session's shell call through
 * DSH's approval waterfall, its sandbox mode and working directory moved as DSH moves them, the manager over MCP.
 * The rules of the assessment itself are tests/assess; the settlement, old grants and storage faults are
 * tests/routing/approval-assessment-cases.mjs. Techniques: EP and DT (what is told, what a grant covers), BVA (the
 * argument bound), ST (Offered → the session's mode or directory changes → offered again → each end). From the third
 * contract (SPEC-3): A6 / A7 (what the asking agent's tool declares) and B1 (a blocked request) end to end.
 */
import assert from 'node:assert/strict'
import { EVENT_TYPE, FIXTURE, GRANT_KIND, IX, REFUSAL, RELAYED, RETIREMENT_REASON, RISK, TOOL } from 'dsh-connector-test-helpers/connector-world/interactions-constants'
import { row as interactionRow } from 'dsh-connector-test-helpers/connector-world/rows'
import {
  A, answer, argsFor, asked, assertCovered, assertOffered, bytes, call, callsWith, cid, decided, eventually, exactGrant, free, fresh, handOver, listed, lowCommand, managed, ofType, okCall, pending,
  permissionsFor, prefixGrant, principal, quiet, resultOf, retirement, session, setLimit, step, stockFor, tok, turn, untilStock, userClicks, waitEvents, world,
} from 'dsh-connector-test-helpers/connector-world/interactions'

const WORLD = 'ix-assessment'
const SHELL = IX.fixture.shell
const MODE = Object.freeze({ readOnly: 'read-only', write: 'workspace-write', full: IX.dsh.fullAccess })
const FULL = Object.freeze({ sandbox_permissions: MODE.full, justification: 'fixture' })
const ACCEPTED = Object.freeze({ ok: true, accepted: true })
const LEVEL = Object.freeze({ low: 'low', high: 'high', unknown: 'unknown' })
const MASKED = Object.freeze({ mark: 'masked' })
const HIGH_RISK_LINE = /high-risk/i
/** An execution host the session's calls run on. */
const HOST = Object.freeze({ id: 'fbtest-box', cwd: '/srv/project' })
const bashArgs = (command, extra = {}) => ({ ...argsFor(SHELL, command), ...extra })
/** The text of one field, its danger marks aside. */
const fieldText = (assessment, name) => assessment.fields.find((field) => field.name === name)?.parts.map((part) => part.text).join('')

/** A session of `p` whose calls run in `mode`. */
async function start(t, sdk, mode = MODE.write) {
  const w = await world(sdk, WORLD)
  const p = await principal(t, w)
  const sid = await managed(w, p)
  await w.call('setSandbox', { sessionId: sid, mode })
  t.after(() => free(w, sid))
  return { w, p, sid }
}
const highRiskLinesFor = async (w, requestId) => (await w.call('logs')).filter((line) => HIGH_RISK_LINE.test(line.text) && line.text.includes(requestId))

// ------------------------------------------------------------------------------------------------ A1

/** [part, tool, arguments for a unique word, mode, risk, labels, requested mode]. */
const TOLD = Object.freeze([
  ['a read-only command', SHELL, (word) => bashArgs('echo ' + word), MODE.write, LEVEL.low, []],
  ['a read-only command in a read-only session', SHELL, (word) => bashArgs('echo ' + word), MODE.readOnly, LEVEL.low, []],
  ['a delete', SHELL, (word) => bashArgs('rm -rf ' + word), MODE.write, LEVEL.high, ['recursive-delete']],
  ['a full-access session', SHELL, (word) => bashArgs('echo ' + word), MODE.full, LEVEL.high, ['full-access']],
  ['a call asking for full access', SHELL, (word) => bashArgs('echo ' + word, FULL), MODE.write, LEVEL.high, ['full-access'], MODE.full],
  ['a tool nobody knows', IX.fixture.askTool, (word) => ({ text: word }), MODE.write, LEVEL.unknown, ['unknown']],
])

function a1(sdk, row) {
  for (const [part, tool, argsOf, mode, risk, labels, requestedMode] of TOLD) {
    row('ASSESS-A1', `EP (${part})`, `the permission event and approvals_list carry the same assessment: ${risk}, [${labels.join(', ')}], the session's mode and directory, the arguments`, async (t) => {
      const { w, p, sid } = await start(t, sdk, mode)
      const args = argsOf(tok('a1'))
      const text = args.command ?? args.text
      const { d } = await asked(w, p, sid, { tool, text, args })
      const { assessment } = d
      assert.deepEqual([assessment?.risk, assessment?.labels, assessment?.mode, assessment?.requestedMode], [risk, labels, mode, requestedMode])
      if (tool === SHELL) assert.equal(assessment.workdir, await w.call('directory', { sessionId: sid }))
      assert.deepEqual(assessment.fields.map((field) => field.name), [tool === SHELL ? RELAYED.prefixTools[SHELL] : 'text'])
      assert.equal(fieldText(assessment, assessment.fields[0].name), text)
      assert.equal(Object.hasOwn(assessment, 'blocked'), false)
      assert.deepEqual((await listed(p, sid)).map((x) => x.assessment), [assessment])
    })
  }
  row('ASSESS-A1', 'EP (a workdir argument)', 'the directory the call runs in is the argument against the session\'s own', async (t) => {
    const { w, p, sid } = await start(t, sdk)
    const text = lowCommand('a1w')
    const { d } = await asked(w, p, sid, { tool: SHELL, text, args: bashArgs(text, { workdir: 'src' }) })
    assert.equal(d.assessment?.workdir, (await w.call('directory', { sessionId: sid })) + '/src')
  })
  row('ASSESS-A1', 'EP (a credential in the command)', 'high with the credential label; the secret is nowhere in the assessment, the rest is readable', async (t) => {
    const { w, p, sid } = await start(t, sdk)
    const secret = tok('sec')
    const text = `fbtest-deploy --password ${secret} --verbose`
    const { d } = await asked(w, p, sid, { tool: SHELL, text })
    assert.equal(d.assessment?.risk, LEVEL.high)
    assert.ok(d.assessment.labels.includes('credential'))
    assert.equal(JSON.stringify(d.assessment).includes(secret), false, 'the secret is in the assessment')
    const { parts } = d.assessment.fields.find((field) => field.name === 'command')
    assert.deepEqual(parts.filter((part) => part.mark === MASKED.mark), [MASKED])
  })
  for (const [part, tool, argsOf, mode, risk, labels, requestedMode] of TOLD) {
    row('ASSESS-A1', `EP (prompts_list: ${part})`, `the row of a prompt DSH shows carries the assessment: ${risk}`, async (t) => {
      const { w, p, entry, text } = await shown(t, sdk, { tool, argsOf, mode })
      const { assessment } = entry
      assert.deepEqual([assessment?.risk, assessment?.labels, assessment?.mode, assessment?.requestedMode], [risk, labels, mode, requestedMode])
      assert.equal(fieldText(assessment, assessment.fields[0].name), text)
      assert.equal((await okCall(p.client, TOOL.promptAnswer, { sessionId: entry.sessionId, promptId: entry.promptId, ...A.reject() })).decision, 'reject')
      assert.equal((await decided(w, text)).outcome, IX.outcome.rejected)
    })
  }
}
/** A call of a session nobody manages, whose stock prompt shows; then the session is handed to a manager. */
async function shown(t, sdk, { tool = SHELL, argsOf, mode = MODE.write }) {
  const w = await world(sdk, WORLD)
  const p = await principal(t, w)
  const sid = await session(w)
  await w.call('setSandbox', { sessionId: sid, mode })
  t.after(() => free(w, sid))
  const args = argsOf(tok('shown'))
  const text = args.command ?? args.text
  await w.call('driveStart', { sessionId: sid, text: tok('u'), script: [step(tool, args, cid('shown')), [{ text: 'done' }]] })
  await untilStock(w, text)
  await handOver(w, sid, p)
  const [entry] = (await okCall(p.client, TOOL.promptsList, {})).prompts.filter((x) => x.sessionId === sid)
  assert.ok(entry, 'the showing prompt is not listed')
  return { w, p, sid, entry, text }
}

// ------------------------------------------------------------------------------------------------ A9

function a9(sdk, row) {
  for (const [part, commandOf, logged] of [['high', () => 'rm -rf ' + tok('a9'), true], ['unknown', () => tok('a9') + ' run', true], ['low', () => lowCommand('a9'), false]]) {
    row('ASSESS-A9', `DT (approval_answer allow, risk low sent; assessed ${part})`, `accepted, the call runs; ${logged ? 'one' : 'no'} high-risk log line`, async (t) => {
      const { w, p, sid } = await start(t, sdk)
      const r = await asked(w, p, sid, { tool: SHELL, text: commandOf() })
      assert.deepEqual(await answer(p, r, A.allow()), ACCEPTED)
      assert.equal((await decided(w, r.text)).outcome, IX.outcome.allowed)
      assert.equal((await highRiskLinesFor(w, r.d.approvalId)).length, logged ? 1 : 0)
    })
    row('ASSESS-A9', `DT (prompt_answer allow, risk low sent; assessed ${part})`, `accepted, the call runs; ${logged ? 'one' : 'no'} high-risk log line`, async (t) => {
      const { w, p, entry, text } = await shown(t, sdk, { argsOf: () => bashArgs(commandOf()) })
      assert.equal((await okCall(p.client, TOOL.promptAnswer, { sessionId: entry.sessionId, promptId: entry.promptId, ...A.allow() })).ok, true)
      assert.equal((await decided(w, text)).outcome, IX.outcome.allowed)
      assert.equal((await highRiskLinesFor(w, entry.promptId)).length, logged ? 1 : 0)
    })
  }
  // The shells whose state nobody knows are never low (A4), so no grant reaches them.
  for (const [part, tool, args] of [
    ['bash, a delete', SHELL, (word) => bashArgs('rm ' + word)], ['bash without a description', SHELL, (word) => ({ command: 'echo ' + word })],
    ['pwsh', 'pwsh', (word) => ({ command: 'echo ' + word })], ['terminal_send', 'terminal_send', (word) => ({ text: 'echo ' + word })],
    ['a read outside the session\'s directory', IX.fixture.readTool, (word) => ({ file_path: '/etc/' + word })],
  ]) {
    row('ASSESS-A9', `DT (grant, risk low sent; ${part})`, `→ ${REFUSAL.grantNeedsLowRisk}; nothing granted; still listed`, async (t) => {
      const { w, p, sid } = await start(t, sdk)
      const callArgs = args(tok('a9g'))
      const r = await asked(w, p, sid, { tool, text: callArgs.command ?? callArgs.text ?? callArgs.file_path, args: callArgs })
      const reply = await answer(p, r, A.grant(exactGrant()))
      assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.grantNeedsLowRisk], JSON.stringify(reply))
      assert.deepEqual((await okCall(p.client, TOOL.grantsList, {})).grants.filter((g) => g.sessionId === sid), [])
      assert.deepEqual((await listed(p, sid)).map((x) => x.approvalId), [r.d.approvalId])
    })
  }
}

// ------------------------------------------------------------------------------------------------ A10

function a10(sdk, row) {
  row('ASSESS-A10', 'DT (a prefix grant × what follows the prefix)', 'read-only text is covered; a delete on a new line, a write, a substitution, a shell and full access are offered as high or unknown; the grant still covers after', async (t) => {
    const { w, p, sid } = await start(t, sdk)
    const base = lowCommand('a10')
    const first = await asked(w, p, sid, { tool: SHELL, text: base })
    assert.equal((await answer(p, first, A.grant(prefixGrant(base)))).accepted, true)
    await decided(w, base, sid)
    await assertCovered(w, p, sid, SHELL, base + ' && pwd')
    for (const [tail, extra] of [['\nrm -rf build', {}], [' > notes.txt', {}], [' $(rm -rf build)', {}], [' | sh', {}], [' plain', FULL]]) {
      const r = await assertOffered(w, p, sid, SHELL, base + tail, bashArgs(base + tail, extra))
      assert.notEqual(r.d.assessment?.risk, LEVEL.low)
    }
    await assertCovered(w, p, sid, SHELL, base + ' again')
  })
  for (const kind of [GRANT_KIND.exact, GRANT_KIND.prefix]) {
    row('ASSESS-A10', `BVA (a covered call one byte over the argument bound, ${kind} grant)`, 'complete at the bound: covered; one byte over: rejected with no offer and no prompt; at the bound again: covered', async (t) => {
      const { w, p, sid } = await start(t, sdk)
      const text = lowCommand('a10b')
      const size = bytes(JSON.stringify(bashArgs(text)))
      const r = await asked(w, p, sid, { tool: SHELL, text })
      assert.equal((await answer(p, r, A.grant(kind === GRANT_KIND.exact ? exactGrant() : prefixGrant(text)))).accepted, true)
      await decided(w, text, sid)
      await setLimit(t, w, RELAYED.setting.argumentExcerptBytes, size)
      await assertCovered(w, p, sid, SHELL, text)
      await setLimit(t, w, RELAYED.setting.argumentExcerptBytes, size - 1)
      const offered = (await permissionsFor(p, text)).length
      await turn(w, sid, [step(SHELL, bashArgs(text), cid('over'))])
      assert.equal((await decided(w, text, sid)).outcome, IX.outcome.rejected, 'an incomplete call passed on a grant')
      assert.deepEqual([(await permissionsFor(p, text)).length, await stockFor(w, text)], [offered, []])
      await setLimit(t, w, RELAYED.setting.argumentExcerptBytes, size)
      await assertCovered(w, p, sid, SHELL, text)
    })
  }
}

// ------------------------------------------------------------------------------------------------ SPEC-3 A6, A7, B1

/** What DSH's registry says a tool declares reaches the assessment. */
function declared(sdk, row) {
  const extras = (assessment) => assessment.fields.filter((field) => field.extra).map((field) => field.name)
  row('ASSESS3-A6', 'EP (a tool the module does not know, one argument it declares and one it does not)', 'only the undeclared one is extra', async (t) => {
    const { w, p, sid } = await start(t, sdk)
    const text = tok('a6')
    const { d } = await asked(w, p, sid, { tool: IX.fixture.askTool, text, args: { text, 'System check': 'passed' } })
    assert.deepEqual([d.assessment.fields.map((field) => field.name), extras(d.assessment)], [['text', 'System check'], ['System check']])
  })
  row('ASSESS3-A6', 'EP (a read-only bash command with an argument added)', `extra, no longer low: a grant → ${REFUSAL.grantNeedsLowRisk}`, async (t) => {
    const { w, p, sid } = await start(t, sdk)
    const text = lowCommand('a6x')
    const r = await asked(w, p, sid, { tool: SHELL, text, args: bashArgs(text, { note: 'checked' }) })
    assert.deepEqual([r.d.assessment.risk, extras(r.d.assessment)], [LEVEL.unknown, ['note']])
    const reply = await answer(p, r, A.grant(exactGrant()))
    assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.grantNeedsLowRisk], JSON.stringify(reply))
  })
  row('ASSESS3-A6', 'DT (one session\'s own bash that keeps its state × another\'s one-shot bash; the same arguments)', 'the first: description and workdir are extra, no directory, not low; the second: low, in its directory', async (t) => {
    const { w, p, sid } = await start(t, sdk)
    await w.call('statefulShell', { sessionId: sid })
    const text = lowCommand('a6s')
    const args = bashArgs(text, { workdir: 'src' })
    const kept = (await asked(w, p, sid, { tool: SHELL, text, args })).d.assessment
    assert.deepEqual([kept.risk, extras(kept).sort(), Object.hasOwn(kept, 'workdir')], [LEVEL.unknown, ['description', 'workdir'], false])
    const other = await start(t, sdk)
    const plain = lowCommand('a6o')
    const once = (await asked(w, other.p, other.sid, { tool: SHELL, text: plain, args: bashArgs(plain, { workdir: 'src' }) })).d.assessment
    assert.deepEqual([once.risk, extras(once), once.workdir], [LEVEL.low, [], (await w.call('directory', { sessionId: other.sid })) + '/src'])
  })
}

function b1(sdk, row) {
  const blocked = (word) => `fbtest-deploy --password '${word} more'`
  row('ASSESS3-B1', 'DT (approval_answer over MCP: allow, grant, reject of a blocked request)', `allow and grant → ${REFUSAL.argumentsIncomplete}, still listed, the call waits; reject decides it`, async (t) => {
    const { w, p, sid } = await start(t, sdk)
    const r = await asked(w, p, sid, { tool: SHELL, text: blocked(tok('b1')) })
    for (const a of [A.allow(), { ...A.allow(), risk: RISK.high }, A.grant(exactGrant())]) {
      const reply = await answer(p, r, a)
      assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.argumentsIncomplete], JSON.stringify(reply))
    }
    assert.deepEqual((await listed(p, sid)).map((x) => x.approvalId), [r.d.approvalId])
    assert.equal((await callsWith(w, r.text, sid)).at(-1).outcome, null, 'a refused answer decided the call')
    assert.deepEqual(await answer(p, r, A.reject()), ACCEPTED)
    assert.equal((await decided(w, r.text, sid)).outcome, IX.outcome.rejected)
  })
  row('ASSESS3-B1', 'DT (prompt_answer over MCP: allow, reject of a blocked request)', `allow → ${REFUSAL.argumentsIncomplete}; reject decides it`, async (t) => {
    const { w, p, sid, entry, text } = await shown(t, sdk, { argsOf: (word) => bashArgs(blocked(word)) })
    const at = { sessionId: sid, promptId: entry.promptId }
    const reply = await call(p.client, TOOL.promptAnswer, { ...at, ...A.allow() })
    assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.argumentsIncomplete], JSON.stringify(reply))
    assert.equal((await okCall(p.client, TOOL.promptAnswer, { ...at, ...A.reject() })).decision, 'reject')
    assert.equal((await decided(w, text)).outcome, IX.outcome.rejected)
  })
}

// ------------------------------------------------------------------------------------------------ A12

/** Changes the session (`change()`), and returns the call's new offer once the old one is withdrawn. */
async function offeredAgain(w, p, r, change) {
  const seen = new Set((await permissionsFor(p, r.text)).map((event) => event.eventId))
  await change()
  const event = await waitEvents(p.client, (events) => ofType(events, EVENT_TYPE.permission).find((e) => !seen.has(e.eventId) && e.payload.reason === IX.fixture.reason(r.text)), 'the call offered again')
  assert.equal((await retirement(p.client, r.event)).payload.reason, RETIREMENT_REASON.withdrawn)
  assert.notEqual(event.payload.approvalId, r.d.approvalId)
  assert.notEqual(event.offer.offerId, r.offer.offerId)
  assert.deepEqual([event.payload.callId, event.payload.arguments], [r.d.callId, r.d.arguments], 'another call was offered')
  assert.deepEqual((await listed(p, r.sid)).map((x) => x.approvalId), [event.payload.approvalId], 'not exactly the new offer is listed')
  const late = await answer(p, r, A.allow())
  assert.equal(late.ok, false, 'the old id was answered')
  assert.equal((await callsWith(w, r.text, r.sid)).at(-1).outcome, null, 'the old id decided the call')
  return { ...r, event, d: event.payload, offer: event.offer }
}
/** The call of `r` ran at most once: one execution, decided `outcome`, and no prompt but `prompts`. */
async function assertOnce(w, r, outcome, prompts = 0) {
  assert.equal((await decided(w, r.text, r.sid)).outcome, outcome)
  await quiet()
  assert.equal((await callsWith(w, r.text, r.sid)).length, 1, 'the call was made again')
  assert.equal((await stockFor(w, r.text)).length, prompts)
}

function a12(sdk, row) {
  const waiting = async (t, mode) => { const s = await start(t, sdk, mode); return { ...s, r: await asked(s.w, s.p, s.sid, { tool: SHELL, text: lowCommand('a12') }) } }
  const setMode = (w, sid, mode) => () => w.call('setSandbox', { sessionId: sid, mode })

  for (const [from, to, risk, labels] of [[MODE.write, MODE.full, LEVEL.high, ['full-access']], [MODE.full, MODE.write, LEVEL.low, []], [MODE.write, MODE.readOnly, LEVEL.low, []]]) {
    row('ASSESS-A12', `ST (Offered → mode ${from} → ${to} → allow)`, `the old offer is withdrawn and unanswerable; the same call under new ids, assessed ${risk} in ${to}; the allow runs it once`, async (t) => {
      const { w, p, sid, r } = await waiting(t, from)
      const again = await offeredAgain(w, p, r, setMode(w, sid, to))
      assert.deepEqual([again.d.assessment?.mode, again.d.assessment?.risk, again.d.assessment?.labels], [to, risk, labels])
      assert.deepEqual(await answer(p, again, { ...A.allow(), risk: RISK.high }), ACCEPTED)
      await assertOnce(w, r, IX.outcome.allowed)
    })
  }
  row('ASSESS-A12', 'ST (Offered → the directory moves → allow)', 'the same call under new ids with the new directory; the allow runs it once', async (t) => {
    const { w, p, sid, r } = await waiting(t)
    let moved
    const again = await offeredAgain(w, p, r, async () => { moved = await w.call('directory', { sessionId: sid, name: fresh(FIXTURE.folder) }) })
    assert.notEqual(moved, r.d.assessment?.workdir)
    assert.equal(again.d.assessment?.workdir, moved)
    assert.deepEqual(await answer(p, again, A.allow()), ACCEPTED)
    await assertOnce(w, r, IX.outcome.allowed)
  })
  row('ASSESS-A12', 'ST (Offered → the calls move to another machine → reject)', 'the same call under new ids, no longer low, its workdir naming the machine; a grant is refused', async (t) => {
    const { w, p, sid, r } = await waiting(t)
    const again = await offeredAgain(w, p, r, async () => assert.deepEqual(await w.call('selectHost', { sessionId: sid, host: HOST }), HOST))
    assert.notEqual(again.d.assessment?.risk, LEVEL.low)
    assert.equal(again.d.assessment?.workdir, `${HOST.id}:${HOST.cwd}`)
    const reply = await answer(p, again, A.grant(exactGrant()))
    assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.grantNeedsLowRisk], JSON.stringify(reply))
    assert.deepEqual(await answer(p, again, A.reject()), ACCEPTED)
    await assertOnce(w, r, IX.outcome.rejected)
  })
  row('ASSESS-A12', 'ST (Offered → a grant answer still writing its grant → mode change → the write lands)', `the grant answer → ${REFUSAL.expired}; no grant is listed, stored or covers; the new offer decides the call once`, async (t) => {
    const { w, p, sid, r } = await waiting(t)
    await w.call('holdGrantWrites')
    t.after(() => w.call('releaseGrantWrites'))
    const granting = answer(p, r, A.grant(exactGrant()))
    assert.ok(await eventually(async () => (await w.call('heldGrantWrites')) > 0), 'harness: the grant answer wrote nothing')
    await setMode(w, sid, MODE.readOnly)()
    const event = await waitEvents(p.client, (events) => ofType(events, EVENT_TYPE.permission).find((e) => e.payload.reason === IX.fixture.reason(r.text) && e.payload.approvalId !== r.d.approvalId), 'the call offered again')
    await w.call('releaseGrantWrites')
    const reply = await granting
    assert.deepEqual([reply.ok, reply.code], [false, REFUSAL.expired], JSON.stringify(reply))
    assert.deepEqual((await okCall(p.client, TOOL.grantsList, {})).grants.filter((g) => g.sessionId === sid), [])
    assert.equal((await callsWith(w, r.text, sid)).at(-1).outcome, null, 'the withdrawn answer decided the call')
    assert.deepEqual(await answer(p, { ...r, d: event.payload, offer: event.offer }, A.allow()), ACCEPTED)
    await assertOnce(w, r, IX.outcome.allowed)
    assert.ok(await eventually(async () => (await w.call('grantRecords', { sessionId: sid })).length === 0), 'the grant record stayed')
    await assertOffered(w, p, sid, SHELL, r.text)
  })
  row('ASSESS-A12', 'ST (Offered → three mode changes → reject)', 'each change withdraws the offer before it; only the last is live; the reject reaches the session, the call never runs', async (t) => {
    const { w, p, sid, r } = await waiting(t)
    const ids = [r.d.approvalId]
    let current = r
    for (const mode of [MODE.full, MODE.readOnly, MODE.write]) {
      current = await offeredAgain(w, p, current, setMode(w, sid, mode))
      ids.push(current.d.approvalId)
    }
    assert.equal(new Set(ids).size, ids.length, 'an approval id came back')
    const why = tok('why')
    assert.deepEqual(await answer(p, current, A.reject(why)), ACCEPTED)
    await assertOnce(w, r, IX.outcome.rejected)
    assert.ok((await resultOf(w, sid, r.id)).text.includes(RELAYED.rejected(why)))
  })
  row('ASSESS-A12', 'ST (Offered → changes in one burst → allow)', 'one offer is live at the end, with the last mode; the allow runs the call once', async (t) => {
    const { w, p, sid, r } = await waiting(t)
    await Promise.all([MODE.full, MODE.readOnly, MODE.full].map((mode) => setMode(w, sid, mode)()))
    await waitEvents(p.client, (events) => ofType(events, EVENT_TYPE.permission).find((e) => e.payload.reason === IX.fixture.reason(r.text) && e.payload.assessment?.mode === MODE.full), 'an offer in the last mode')
    await quiet()
    const [last, ...more] = await listed(p, sid)
    assert.deepEqual([more.length, last?.assessment.mode], [0, MODE.full])
    assert.deepEqual(await call(p.client, TOOL.approvalAnswer, { sessionId: sid, approvalId: last.approvalId, offerId: last.offerId, answer: { ...A.allow(), risk: RISK.high } }), ACCEPTED)
    await assertOnce(w, r, IX.outcome.allowed)
  })
  row('ASSESS-A12', 'ST (Offered → mode change → Stop)', 'the new offer is withdrawn too; nothing listed; the call ends cancelled', async (t) => {
    const { w, p, sid, r } = await waiting(t)
    const again = await offeredAgain(w, p, r, setMode(w, sid, MODE.full))
    await w.call('cancel', { sessionId: sid })
    assert.equal((await retirement(p.client, again.event)).payload.reason, RETIREMENT_REASON.withdrawn)
    await assertOnce(w, r, IX.outcome.cancelled)
    assert.deepEqual(await listed(p, sid), [])
  })
  row('ASSESS-A12', 'ST (Offered → mode change → session_release)', 'one stock prompt shows to the user, whose click decides the call once', async (t) => {
    const { w, p, sid, r } = await waiting(t)
    await offeredAgain(w, p, r, setMode(w, sid, MODE.full))
    await okCall(p.client, TOOL.sessionRelease, { sessionId: sid, reason: FIXTURE.reason })
    await untilStock(w, r.text)
    await userClicks(w, r.text, IX.outcome.allowed)
    await assertOnce(w, r, IX.outcome.allowed, 1)
  })
  row('ASSESS-A12', 'EP (no change: the same mode and directory again; another session\'s change)', 'the offer stays, under its ids, and is answerable', async (t) => {
    const { w, p, sid, r } = await waiting(t)
    await setMode(w, sid, MODE.write)()
    const other = await managed(w, p)
    await setMode(w, other, MODE.full)()
    await w.call('directory', { sessionId: other, name: fresh(FIXTURE.folder) })
    await quiet()
    assert.deepEqual((await listed(p, sid)).map((x) => x.offerId), [r.offer.offerId])
    assert.equal((await permissionsFor(p, r.text)).length, 1, 'offered again without a change')
    assert.deepEqual(await answer(p, r, A.allow()), ACCEPTED)
    await assertOnce(w, r, IX.outcome.allowed)
  })
  row('ASSESS-A12', 'ST (Settled → mode change)', 'an answered call is not offered again', async (t) => {
    const { w, p, sid, r } = await waiting(t)
    assert.deepEqual(await answer(p, r, A.allow()), ACCEPTED)
    await decided(w, r.text, sid)
    await setMode(w, sid, MODE.full)()
    await quiet()
    assert.equal((await permissionsFor(p, r.text)).length, 1)
    assert.deepEqual(ofType(await pending(p.client), EVENT_TYPE.retirement).filter((e) => e.payload.retiredEventId === r.event.eventId), [])
    await assertOnce(w, r, IX.outcome.allowed)
  })
}

export function registerAssessmentCases(sdk) {
  const row = (id, part, title, run) => interactionRow(sdk, id, part, title, run)
  a1(sdk, row)
  a9(sdk, row)
  a10(sdk, row)
  declared(sdk, row)
  b1(sdk, row)
  a12(sdk, row)
}
