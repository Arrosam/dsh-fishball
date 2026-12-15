/**
 * R1/R2/R7 on DSH's real Fishball page in headless Chromium (skipped without one): the EventSource
 * budget over 0 / 1 / 5 amenity topics, the Task board shown and hidden and the sends (BVA, DT), the
 * carrier never reopened, both sends leaving the composer within BUDGET.sendMs, and no budget warning.
 * Each count sample records whether its state was reached: a count in a state never reached proves nothing.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { BROWSER, chromeBinary, stopBrowser } from 'fishball-test-helpers/browser'
import { BUDGET, CARRIER, COUNT, NO_WARNING, TOPIC, UI, fakeFrame } from '../constants.mjs'
import { StreamTab } from '../support/page.mjs'
import { show, zone } from '../support/wire.mjs'
import { StreamArea } from './area.mjs'

/** The two sends: [case id, row, fact, precondition fact, what is sent]. */
const SENDS = Object.freeze([
  ['CONN-SYS-UC-02', 'send', 'send', null, 'a text send'],
  ['CONN-SYS-UC-03', 'send with an image', 'imageSend', 'imageAttached', "a send with an image attached through the composer's file input"],
])
const SAMPLE = Object.freeze({ topics: 'topics ' })
const withinSend = (ms) => typeof ms === 'number' && ms <= BUDGET.sendMs

export class PageArea extends StreamArea {
  browser = Boolean(chromeBinary())

  constructor() { super('page') }

  options() { return this.browser ? super.options() : { skip: BROWSER.skipNoChrome } }

  async collect(h, f, base) {
    if (!this.browser) return
    // DSH draws a conversation's header actions (the Task board's "Open task board" among them) only once
    // the conversation has a turn; an empty session shows the hero view without them.
    await h.call('turn', { sessionId: base.manager })
    const page = await StreamTab.open(h)
    try {
      const counts = {}
      const measure = async (label, reached) => { counts[label] = { reached, split: await page.settled((s) => s.fishball.length >= COUNT.fishball) } }
      /** Registers fake topics p<from>…p<to - 1>: true when every registration succeeded, else the answers. */
      const register = async (from, to) => {
        const answers = []
        for (let i = from; i < to; i++) answers.push(await h.call('pageRegister', { topic: TOPIC.fake('p' + i), value: fakeFrame(i) }))
        return answers.every((a) => a.ok) || show(answers)
      }
      f.pageReady = await page.ready()
      // One sample per boundary of COUNT.topics, each over a ready page with every registration done.
      let registered = 0
      for (const topics of COUNT.topics) {
        const done = await register(registered, topics)
        registered = topics
        await measure(SAMPLE.topics + topics, done === true ? f.pageReady : done)
      }
      f.boardOpened = await page.openTaskBoard()
      await measure('Task board shown', f.boardOpened)
      f.send = await page.send(UI.text)
      f.imageAttached = await page.attachImage()
      f.imageSend = await page.send(UI.imageText)
      await measure('after the sends', [f.send, f.imageSend].every((s) => typeof s.received === 'number') || show([f.send, f.imageSend]))
      await measure('Task board hidden', await page.collapseRight())
      await measure('topics withdrawn', await h.call('pageDisposeAll'))
      f.counts = counts
      f.ever = page.ever
      f.pageConsole = page.consoleLines
    } finally { await page.close() }
  }

  rows() {
    after(stopBrowser)
    this.test('CONN-SYS-DT-01', 'constant count', `DSH's real Fishball page with every panel: 0, 1, 5 amenity topics, the Task board shown, after two sends, the Task board hidden, topics withdrawn → each time exactly ${COUNT.origin} EventSource to the origin (the carrier), ${COUNT.fishball} of them Fishball's, beside DSH's own live channel on the same unchanged set of WebSockets`, async () => {
      const f = await this.read('counts')
      const [first] = Object.values(f.counts)
      for (const [label, { reached, split }] of Object.entries(f.counts)) {
        assert.equal(reached, true, label + ': the state was not reached: ' + show(reached))
        assert.equal(split.fishball.length, COUNT.fishball, label + ': ' + show(split))
        assert.equal(split.fishball[0].split('?')[0], CARRIER.path, label + ': ' + show(split))
        assert.equal(split.origin.length, COUNT.origin, label + ': ' + show(split))
        assert.ok(split.sockets.length >= COUNT.dshSocketsMin, label + ': no DSH live-channel WebSocket ' + show(split))
        assert.deepEqual([...split.sockets].sort(), [...first.split.sockets].sort(), label + ': the page\'s WebSockets changed ' + show(split))
        assert.deepEqual(split.other, [], label)
      }
    })
    this.test('CONN-SYS-ST-05', 'never reopened', 'over the whole page life (topics registered and withdrawn, Task board opened and hidden, sends) the carrier was opened once, and no retired route was ever opened', async () => {
      const urls = (await this.read('ever')).ever.map((u) => new URL(u))
      assert.deepEqual(urls.filter((u) => CARRIER.retired.includes(u.pathname)).map(String), [])
      const carriers = urls.filter((u) => u.pathname === CARRIER.path)
      assert.equal(carriers.length, 1, show(urls.map(String)))
      assert.ok(carriers.every((u) => u.searchParams.get(CARRIER.tzParam) === zone && u.searchParams.has(CARRIER.langParam)), show(carriers.map(String)))
    })
    for (const [id, row, key, attached, title] of SENDS) {
      this.test(id, row, `every panel mounted and the Task board tab open: ${title} reaches the model and the composer leaves its sending state (no [data-sending], editor empty) within ${BUDGET.sendMs} ms`, async () => {
        const f = await this.read(key, 'boardOpened', ...(attached ? [attached] : []))
        assert.equal(f.boardOpened, true, String(f.boardOpened))
        if (attached) assert.equal(f[attached], true, 'the image never reached the composer: ' + show(f[attached]))
        assert.ok(withinSend(f[key].received), 'the model did not receive the send within ' + BUDGET.sendMs + ' ms: ' + show(f[key]))
        assert.ok(withinSend(f[key].left), 'the composer did not leave sending within ' + BUDGET.sendMs + ' ms: ' + show(f[key]))
        assert.equal(f[key].carries, true, 'no model request of the send carries its text')
      })
    }
    this.test('CONN-SYS-EP-08', 'no budget warning', 'the page logs no connection-budget warning', async () => {
      const f = await this.read('pageConsole')
      assert.deepEqual(f.pageConsole.filter((l) => l.text.startsWith(NO_WARNING.prefix) || NO_WARNING.word.test(l.text)), [])
    })
  }
}
