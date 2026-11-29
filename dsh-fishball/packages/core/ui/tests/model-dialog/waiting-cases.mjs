/**
 * Waiting managed sessions under a target's row (the user's requirement of 2026-11-30, relayed by the
 * lead, "W-B"). Rules under test:
 * - frame (targetsView): each session is {sessionId, title, state}; title falls back to the untitled
 *   word; state 'running' and 'waiting' pass through, any other word (or none) reads 'running';
 *   the view words gain `waiting`: en "Waiting for you", zh "等待你处理";
 * - sidebar (client.strip.js through fishball-ui's client): a waiting session is drawn with DSH's
 *   StateDot state 'warning' (no spinner), a running one with 'ongoing'; each session item carries
 *   data-fishball-target-session-state="running" | "waiting".
 * Techniques: EP (state words: running, waiting, unknown, '', absent, a non-string), DT (state → dot ×
 * hook), ST (one session running → waiting → running across frames), BVA (a list of one waiting /
 * mixed running and waiting). Levels: unit (the real targetsView), component (fishball-ui's real
 * client alone in the scripted page, ../support/b-sidebar.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { sidebarPage } from '../support/b-sidebar.mjs'
import { FIXTURE, FRAME, plain, snapshotOf, targetView, viewModule } from '../support/b-targets.mjs'

const zone = FIXTURE.zones[0]
const HOOK = Object.freeze({ item: 'data-fishball-target-session', state: 'data-fishball-target-session-state' })
/** W-B: the entry states and DSH StateDot's states for them (dsh-client-ui-primitives). */
const STATE = Object.freeze({ running: 'running', waiting: 'waiting' })
const DOT = Object.freeze({ [STATE.running]: 'ongoing', [STATE.waiting]: 'warning' })
const WORDS = Object.freeze({
  waiting: Object.freeze({ en: 'Waiting for you', zh: '等待你处理' }),
  untitled: Object.freeze({ en: 'Untitled session', zh: '未命名会话' }),
})
const S = Object.freeze({ idPrefix: 'fbtest-waiting-', titlePrefix: 'Wait task ' })
const session = (i, state, title = S.titlePrefix + i) => ({ sessionId: S.idPrefix + i, title, ...(state === undefined ? {} : { state }) })
const frameOf = async (targets, lang = FRAME.langs[0]) => (await viewModule()).targetsView(snapshotOf(targets), lang, zone)
const below = (node) => (typeof node === 'string' ? [] : [node, ...(node.children ?? []).flatMap(below)])

export function registerWaitingSessionsCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  // ====================================================================== frame (unit)
  t('WAIT-VIEW-EP-01', 'pass through', 'running and waiting sessions → sessions {sessionId, title, state} in core\'s order, states kept', async () => {
    const list = [session(0, STATE.waiting), session(1, STATE.running), session(2, STATE.waiting)]
    const [v] = plain((await frameOf([targetView(0, { runningSessions: list })])).targets)
    assert.deepEqual(v.sessions, list)
  })
  for (const [label, value] of [['an unknown word', 'fbtest-paused'], ['the empty string', ''], ['absent', undefined], ['a number', 7], ['null', null], ['other case "Waiting"', 'Waiting']]) {
    t('WAIT-VIEW-EP-02', label, `a session whose state is ${label} reads 'running'`, async () => {
      const entry = value === undefined ? session(0) : { ...session(0), state: value }
      const [v] = plain((await frameOf([targetView(0, { runningSessions: [entry] })])).targets)
      assert.deepEqual(v.sessions, [session(0, STATE.running)])
    })
  }
  for (const lang of FRAME.langs) {
    t('WAIT-VIEW-EP-03', `words ${lang}`, `(${lang}) words.waiting is ${JSON.stringify(WORDS.waiting[lang])}; an untitled waiting session reads the untitled word and stays waiting`, async () => {
      const frame = await frameOf([targetView(0, { runningSessions: [session(0, STATE.waiting, '')] })], lang)
      assert.equal(frame.words.waiting, WORDS.waiting[lang])
      assert.deepEqual(plain(frame.targets[0].sessions), [session(0, STATE.waiting, WORDS.untitled[lang])])
    })
  }
  t('WAIT-VIEW-EP-04', 'not connected', 'a failed target with a waiting session → sessions [] (as for running ones)', async () => {
    const [v] = (await frameOf([targetView(0, { state: 'failed', runningSessions: [session(0, STATE.waiting)] })])).targets
    assert.deepEqual(plain(v.sessions), [])
  })

  // ====================================================================== sidebar (component)
  const items = (p) => p.byHook(HOOK.item, p.sidebarNodes())
  const dotsOf = (node) => below(node).filter((n) => n.props?.['data-state'] !== undefined).map((n) => n.props['data-state'])
  function assertDrawn(p, expected, why) {
    const drawn = items(p)
    assert.deepEqual(drawn.map((n) => n.props[HOOK.item]), expected.map((s) => s.sessionId), why + ': items')
    for (const [i, node] of drawn.entries()) {
      const state = expected[i].state
      assert.equal(node.props[HOOK.state], state, why + ': ' + HOOK.state + ' of ' + expected[i].sessionId)
      const dots = dotsOf(node)
      assert.ok(dots.includes(DOT[state]), why + ': no ' + DOT[state] + ' dot for a ' + state + ' session: ' + JSON.stringify(dots))
      const other = state === STATE.waiting ? DOT.running : DOT.waiting
      assert.ok(!dots.includes(other), why + ': a ' + state + ' session also shows ' + other + ': ' + JSON.stringify(dots))
    }
  }
  for (const lang of FRAME.langs) {
    t('WAIT-SB-DT-01', `mixed ${lang}`, `(${lang}) a waiting session is drawn with the warning dot and state "waiting", a running one with the ongoing dot and state "running"`, async (c) => {
      const p = await sidebarPage(c, { lang })
      const list = [session(0, STATE.running), session(1, STATE.waiting)]
      await p.deliver(await frameOf([targetView(0, { runningSessions: list })], lang))
      assertDrawn(p, list, 'mixed')
    })
  }
  t('WAIT-SB-BVA-01', 'one waiting', 'a list of only one waiting session is drawn (a waiting session alone shows the list)', async (c) => {
    const p = await sidebarPage(c)
    const list = [session(0, STATE.waiting)]
    await p.deliver(await frameOf([targetView(0, { runningSessions: list })]))
    assertDrawn(p, list, 'one waiting')
  })
  t('WAIT-SB-ST-01', 'running → waiting → running', 'one session across frames: ongoing → warning → ongoing, its state hook following', async (c) => {
    const p = await sidebarPage(c)
    for (const state of [STATE.running, STATE.waiting, STATE.running]) {
      const list = [session(0, state)]
      await p.deliver(await frameOf([targetView(0, { runningSessions: list })]))
      assertDrawn(p, list, 'frame ' + state)
    }
  })
}
