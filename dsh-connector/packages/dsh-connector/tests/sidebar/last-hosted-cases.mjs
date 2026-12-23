/**
 * The hosted entry while no hosted Fishball is connected (lead, 2026-12-23, found on the lab slot; the connected look's
 * C5 / C7: "while disconnected, the last look"). A reinstall whose succession is pending leaves older hosted entries,
 * paired, enabled and offline, ahead of the live one in settings order. Required of the UI snapshot's `hosted`:
 * - it stays the hosted Fishball last connected since the connector started (key, so its look; name; URL; show), not the
 *   first entry; its reconnecting changes nothing;
 * - none connected since the start → the first eligible entry; the last connected one deleted, disabled or succeeded →
 *   the first remaining eligible one; another one connecting becomes current and stays so when it leaves; a single entry
 *   never changes;
 * - it is recorded when a connection changes, not when somebody reads the snapshot (LAST-HOSTED-ST-04 reads nothing);
 * - the frame pushed for a connection change already names it (LAST-HOSTED-ST-05 judges the stream's frames alone).
 * Techniques: state transitions over connect / leave / reorder / restart, with the event stream watched for a moment of
 * another entry; a decision table of how the last connected entry stops being eligible. Real DSH, real MCP clients. The
 * drawn row is ../../ui/tests/layout/look-layout.test.mjs LOOK-LAYOUT-ST-01.
 */
import assert from 'node:assert/strict'
import { row } from 'dsh-connector-test-helpers/connector-world/rows'
import { BUDGET } from 'dsh-connector-test-helpers/connector-world/constants'
import { connect, fresh, saveTokens } from 'dsh-connector-test-helpers/connector-world/steps'
import { sleep } from 'dsh-connector-test-helpers/wait'
import { stream } from '../interactions/multi-agent-cases.mjs'
import { LOOK, drawn, preset } from '../ui/appearance-support.mjs'
import { K1, SIDEBAR, SURFACE, URLS } from './constants.mjs'
import { agent, changeItem, comeBack, eventually, expectSidebar, leave, listenOn, okCall, putFirst, setEnabled, sidebarWorld, snapshot, tokensOf } from './steps.mjs'

/** The hosted Fishballs' chosen names, in settings order: a leftover, and two that connect. */
const NAME = Object.freeze({ older: 'Hosted Older', one: 'Hosted One', two: 'Hosted Two' })
const statedOf = (a, over = {}) => ({ show: true, url: a.url ?? null, name: a.shownName, key: a.key, ...over })
async function expectHosted(w, a, what, over) {
  const want = statedOf(a, over)
  await eventually(async () => JSON.stringify((await snapshot(w)).hosted) === JSON.stringify(want))
  assert.deepEqual((await snapshot(w)).hosted, want, what)
}
/** A paired, not connected hosted Fishball that offered `url`. */
async function hostedAgent(t, w, name, url, options = {}) {
  const a = { ...(await agent(t, w, { hosted: true, name, ...options })), url }
  if (url) await okCall(a.client, K1.TOOL.setAccessUrl, { url })
  return a
}
/** Older, One and Two in that order, none connected yet. */
async function threeHosted(t, sdk) {
  const w = await sidebarWorld(sdk)
  const older = await hostedAgent(t, w, NAME.older, URLS.agent)
  const one = await hostedAgent(t, w, NAME.one, URLS.offer)
  const two = await hostedAgent(t, w, NAME.two, URLS.offerNewer)
  await putFirst(w, [older.entryKey, one.entryKey, two.entryKey])
  return { w, older, one, two }
}
/** One and Two alone, in that order. */
async function twoHosted(t, sdk) {
  const w = await sidebarWorld(sdk)
  const one = await hostedAgent(t, w, NAME.one, URLS.offer)
  const two = await hostedAgent(t, w, NAME.two, URLS.offerNewer)
  await putFirst(w, [one.entryKey, two.entryKey])
  return { w, one, two }
}
/** Every frame of `s` from the first naming `a` on names `a`. */
function assertNeverLeft(s, a, what) {
  const keys = s.all().map((frame) => frame.hosted?.key ?? null)
  assert.deepEqual([...new Set(keys.slice(keys.indexOf(a.key)))], [a.key], what)
}

export function registerLastHostedCases(sdk) {
  row(sdk, 'LAST-HOSTED-ST-01', 'connect → leave → back', 'none connected → the first, Older → Two (last in the list) connects with its look and URL → Two → it leaves → still Two: key, look, drawing, name, URL → One moved first, another agent connects → still Two → hidden while away → show false, still Two → back → Two; no frame in between names another entry', async (t) => {
    const { w, older, one, two } = await threeHosted(t, sdk)
    await expectHosted(w, older, 'none connected yet')
    const s = await stream(t, w)
    await listenOn(t, w, two)
    const look = drawn(LOOK.custom)
    await okCall(two.client, LOOK.publicTool, look)
    await okCall(older.client, LOOK.publicTool, preset('rocket', 'violet'))
    const expectTwo = async (what, over) => {
      await expectHosted(w, two, what, over)
      const snap = await snapshot(w)
      assert.deepEqual([snap.appearances[snap.hosted.key], snap.icons[snap.hosted.key]], [look.appearance, look.icon], what + ': the look')
    }
    await expectTwo('connected')
    await leave(w, two)
    await expectTwo('left')
    await expectSidebar(w, two.entryKey, { url: two.url, source: SIDEBAR.source.agent }, 'left: its settings row')
    await expectSidebar(w, older.entryKey, { url: null, source: SIDEBAR.source.local }, 'left: the older entry\'s settings row')
    await putFirst(w, [one.entryKey])
    await agent(t, w, { listen: true })
    await expectTwo('reordered, another agent connected')
    await changeItem(w, two.entryKey, (item) => ({ ...item, sidebar: false }))
    await expectTwo('hidden while away', { show: false })
    await comeBack(t, w, two)
    await expectTwo('back', { show: false })
    assertNeverLeft(s, two, 'a frame named another hosted entry')
  })

  row(sdk, 'LAST-HOSTED-ST-02', 'another one connects', 'Two connects and leaves → Two → One connects → One → One leaves → still One, neither Two nor Older → both connected, One leaves → Two, still there → Two leaves too → still Two', async (t) => {
    const { w, one, two } = await threeHosted(t, sdk)
    await listenOn(t, w, two)
    await leave(w, two)
    await expectHosted(w, two, 'Two left')
    await listenOn(t, w, one)
    await expectHosted(w, one, 'One connected')
    await leave(w, one)
    await expectHosted(w, one, 'One left')
    // Which of two connected ones is current is not this requirement's; who remains when one leaves is.
    await comeBack(t, w, one)
    await comeBack(t, w, two)
    await leave(w, one)
    await expectHosted(w, two, 'only Two connected')
    await leave(w, two)
    await expectHosted(w, two, 'both left, Two last')
  })

  // How the last connected entry stops being eligible: [label, step(w, last, successor)].
  const GONE = [
    ['deleted', async (w, last) => assert.equal((await saveTokens(w, (await tokensOf(w)).filter((item) => item.key !== last.entryKey))).ok, true)],
    ['disabled', (w, last) => setEnabled(w, last.entryKey, false)],
    ['succeeded', async (w, last, successor) => assert.deepEqual((await w.service(SURFACE.service.tokens, 'retire', last.entryKey, successor.entryKey)).value, { ok: true })],
  ]
  for (const [label, step] of GONE) {
    row(sdk, 'LAST-HOSTED-DT-01', label, 'settings order: never paired, disabled, Older, Two, and Two\'s paired successor; Two connected last and left → Two; Two ' + label + ' → Older, the first remaining eligible entry', async (t) => {
      const w = await sidebarWorld(sdk)
      const instance = fresh(SIDEBAR.instance)
      const unpaired = await agent(t, w, { hosted: true, pair: false })
      const off = await hostedAgent(t, w, NAME.one)
      await setEnabled(w, off.entryKey, false)
      const older = await hostedAgent(t, w, NAME.older, URLS.agent)
      const two = await hostedAgent(t, w, NAME.two, URLS.offerNewer, { instance })
      const successor = await hostedAgent(t, w, undefined, URLS.offer, { instance })
      await putFirst(w, [unpaired, off, older, two, successor].map((a) => a.entryKey))
      await expectHosted(w, older, 'none connected yet')
      await listenOn(t, w, two)
      await leave(w, two)
      await expectHosted(w, two, 'left')
      await step(w, two, successor)
      await expectHosted(w, older, label)
    })
  }

  row(sdk, 'LAST-HOSTED-ST-03', 'connector restart', 'Two connects and leaves → Two → the connector restarts, nobody connected since → the first eligible, Older → Two connects and leaves again → Two', async (t) => {
    const { w, older, two } = await threeHosted(t, sdk)
    await listenOn(t, w, two)
    await leave(w, two)
    await expectHosted(w, two, 'left')
    await w.restart()
    // Offered URLs are held in memory, as looks are.
    await expectHosted(w, older, 'restarted', { url: null })
    await comeBack(t, w, two)
    await leave(w, two)
    await expectHosted(w, two, 'connected since the restart', { url: null })
  })

  row(sdk, 'LAST-HOSTED-BVA-01', 'a single entry', 'one hosted Fishball: the same hosted entry paired, connected, left and back, in every frame', async (t) => {
    const w = await sidebarWorld(sdk)
    const a = await hostedAgent(t, w, NAME.one, URLS.offer)
    await expectHosted(w, a, 'paired')
    const s = await stream(t, w)
    for (const [what, step] of [['connected', () => listenOn(t, w, a)], ['left', () => leave(w, a)], ['back', () => comeBack(t, w, a)]]) {
      await step()
      await expectHosted(w, a, what)
    }
    for (const frame of s.all()) assert.deepEqual(frame.hosted, statedOf(a))
  })

  // Nobody looks (lead, 2026-12-23): no DSH page, state route or stream reads anything between a Fishball connecting and
  // leaving, so what the first read afterwards names can only come from the connection itself. `unseen` is the client's side only.
  const unseen = {
    /** The agent's stream is open and the connector answered it. */
    async connect(t, w, a) {
      a.client = await connect(t, w, a)
      a.sub = await a.client.listen({ resourceSubscriptions: [K1.RESOURCE.events.uri] }, { timeout: BUDGET.rpcMs })
      await okCall(a.client, K1.TOOL.sessionsList, { limit: 1 })
    },
    /** Its process goes away; long enough for the connector to notice. The first read asserts that it did. */
    async leave(a) { await a.client.close(); await sleep(BUDGET.quietMs) },
  }
  /** The first read since: one snapshot in which `a` is current, and offline. */
  async function firstRead(w, a, what) {
    const snap = await snapshot(w)
    assert.equal(snap.targets.find((target) => target.key === a.key)?.online, false, 'harness: still online at the first read')
    assert.deepEqual(snap.hosted, statedOf(a, { url: null }), what)
  }
  /** Older first, One and Two behind it, on a connector started after all of them paired and read by nobody since. */
  async function unreadWorld(t) {
    const three = await threeHosted(t, sdk)
    const other = await agent(t, three.w, {})
    for (const a of [three.older, three.one, three.two, other]) await a.client.close()
    await three.w.restart()
    return { ...three, other }
  }
  /** [label, steps(world), who is current at the first read]. */
  const UNSEEN = [
    ['the live one', ['+two', '-two'], 'two'],
    ['another agent afterwards', ['+two', '-two', '+other', '-other'], 'two'],
    ['another agent all along', ['+other', '+two', '-two', '-other'], 'two'],
    ['two connected, One leaves first', ['+one', '+two', '-one', '-two'], 'two'],
    ['two connected, Two leaves first', ['+one', '+two', '-two', '-one'], 'one'],
    ['one after the other', ['+two', '-two', '+one', '-one'], 'one'],
    ['back again', ['+one', '-one', '+two', '-two', '+two', '-two'], 'two'],
  ]
  for (const [label, steps, current] of UNSEEN) {
    row(sdk, 'LAST-HOSTED-ST-04', label, 'an older offline hosted entry first, the connector restarted and nothing read since: ' + steps.join(' ') + ' → the first read names ' + current, async (t) => {
      const world = await unreadWorld(t)
      for (const step of steps) await (step[0] === '+' ? unseen.connect(t, world.w, world[step.slice(1)]) : unseen.leave(world[step.slice(1)]))
      await firstRead(world.w, world[current], steps.join(' '))
    })
  }

  // A DSH page is open: what it is pushed must already be right (lead, 2026-12-23). The oracle is the stream's frames alone;
  // the state route is read only after they are judged, to show that a read agrees.
  /** [label, steps, who is current after each (null: both connected, which of them is not this requirement's)]. */
  const PUSHED = [
    ['one alone', ['+two', '-two'], ['two', 'two']],
    ['A leaves, then B', ['+one', '+two', '-one', '-two'], ['one', null, 'two', 'two']],
    ['B leaves, then A', ['+one', '+two', '-two', '-one'], ['one', null, 'one', 'one']],
    ['B connected first, A leaves, then B', ['+two', '+one', '-one', '-two'], ['two', null, 'two', 'two']],
    ['B connected first, B leaves, then A', ['+two', '+one', '-two', '-one'], ['two', null, 'one', 'one']],
    ['one after the other', ['+two', '-two', '+one', '-one'], ['two', 'two', 'one', 'one']],
  ]
  for (const olderFirst of [false, true]) {
    for (const [label, steps, current] of PUSHED) {
      const list = (olderFirst ? 'an older offline entry, ' : '') + 'A, B'
      row(sdk, 'LAST-HOSTED-ST-05', label + (olderFirst ? ', older first' : ''), 'settings order ' + list + ' (A one, B two), the event stream open: ' + steps.join(' ') + ' → every frame pushed for a change names ' + current.map((who) => who ?? 'either').join(', '), async (t) => {
        const world = olderFirst ? await threeHosted(t, sdk) : await twoHosted(t, sdk)
        const { w } = world
        const s = await stream(t, w)
        assert.ok(await eventually(() => s.all().length > 0), 'no first frame')
        const connected = new Set()
        const onlineIn = (frame) => ['one', 'two'].filter((who) => frame.targets.find((target) => target.key === world[who].key)?.online)
        const wrong = []
        for (const [i, step] of steps.entries()) {
          const before = s.all().length, who = step.slice(1)
          if (step[0] === '+') { await unseen.connect(t, w, world[who]); connected.add(who) } else { await unseen.leave(world[who]); connected.delete(who) }
          /** The frames pushed since that already state this step's connections. */
          const pushed = () => s.all().slice(before).filter((frame) => JSON.stringify(onlineIn(frame)) === JSON.stringify([...connected].sort()))
          assert.ok(await eventually(() => pushed().length > 0), step + ': no frame states the change; online in the frames since: ' + JSON.stringify(s.all().slice(before).map(onlineIn)))
          await sleep(BUDGET.quietMs)
          if (current[i] === null) continue
          const want = statedOf(world[current[i]])
          for (const [n, frame] of pushed().entries()) {
            if (JSON.stringify(frame.hosted) !== JSON.stringify(want)) wrong.push(`${step}: frame ${n + 1} of ${pushed().length} names ${frame.hosted?.name ?? null}, not ${want.name}`)
          }
        }
        assert.deepEqual(wrong, [])
        assert.deepEqual((await snapshot(w)).hosted, statedOf(world[current.at(-1)]), 'a read afterwards')
      })
    }
  }
}
