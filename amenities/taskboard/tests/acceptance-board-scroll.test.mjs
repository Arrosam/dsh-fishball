// Owner close actions leave the board scroll container in place across their next frame.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AP, FIXTURE, HARNESS, HOOK, Q } from './view/constants.mjs'
import { board, boardTab, task } from './view/page.mjs'

const SCROLL_TOP = 240
const ACTIVE = 4
const CASES = [
  { action: AP.action, route: AP.route, from: 'awaiting_review', to: 'done' },
  { action: Q.action.drop, confirm: Q.action.confirmDrop, route: Q.route.drop, from: 'todo', to: 'dropped' },
]
for (const { action, confirm, route, from, to } of CASES) {
  test('TBPICK-CLOSE-SCROLL: ' + action + ' does not jump the native task board to the top', async (t) => {
    const tab = await boardTab(t, { hostRefs: true })
    const active = task(ACTIVE, { status: from })
    const nearby = [1, 2, 3, 5, 6, 7].map((n) => task(n, { status: from }))
    await tab.deliver(board([...nearby, active]))
    const viewport = () => tab.world.dom.hosted().find((e) => e.hasAttribute(HOOK.root))
    const start = viewport()
    assert.ok(start, 'the board exposes its mounted scroll container')
    Object.assign(start, { scrollTop: SCROLL_TOP, clientHeight: 350, scrollHeight: 1_000 })
    const updated = { ...active, status: to, version: active.version + 1 }
    tab.answer(route, () => ({ status: HARNESS.ok, json: { ok: true, revision: 2, task: updated, sessions: [] } }))
    const card = () => tab.byAttr(Q.hook.task, FIXTURE.id(ACTIVE))
    await tab.press(tab.action(action, card())[0], action)
    if (confirm) await tab.press(tab.action(confirm, card())[0], confirm)
    assert.equal(tab.fetches().filter((call) => call.path === route).length, 1, 'one close mutation')
    await tab.deliver({ ...board([...nearby, updated]), revision: 2 })
    assert.equal(viewport(), start, 'the mounted scroll container survives the next board frame')
    assert.ok(viewport().scrollTop > 0, 'the owner remains by the action rather than jumping to the board top')
  })
}
