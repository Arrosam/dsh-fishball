/**
 * R4: the carrier's delivery and language (CONN-SYS-UC-01, EP-05…07, ST-01…04). A fake amenity topic
 * beside the built-ins; ST over change / same value / registered while open / throwing / disposed. Each
 * positive step waits for its own message; negative ones need a later message as their barrier (no
 * repeat: ST-03's n=2 frame on the same ordered stream; nothing after dispose: the survivor's frame).
 */
import assert from 'node:assert/strict'
import { CARRIER, LANG, TOPIC, TOPICS, fakeFrame } from '../constants.mjs'
import { frameOf, framesOf, hasTopics, quiet, show, withWire, zone } from '../support/wire.mjs'
import { StreamArea } from './area.mjs'

const fake = (i) => TOPIC.fake(i)
const sent = (topic, n) => (m) => m.some((x) => x?.topic === topic && x.frame?.n === n)

export class CarrierArea extends StreamArea {
  constructor() { super('carrier') }

  async collect(h, f) {
    const change = (i, n) => h.call('pageChange', { topic: fake(i), value: fakeFrame(i, n) })
    await h.call('pageRegister', { topic: fake(0), value: fakeFrame(0) })
    await withWire(h, LANG.en, async (en) => {
      f.wireStatus = { status: en.status, type: en.type }
      await en.wait((m) => hasTopics(m, TOPICS.open))
      await quiet()
      f.atOpen = [...en.messages]
      f.urls = await h.call('pageUrls', { topic: fake(0) })
      await change(0, 1)
      await en.wait(sent(fake(0), 1))
      // Told twice: the same value again, then another listener call with nothing changed.
      await h.call('pageTouch', { topic: fake(0) })
      await change(0, 1)
      await quiet()
      f.afterChange = framesOf(en.messages, fake(0))
      f.late = await h.call('pageRegister', { topic: fake(1), value: fakeFrame(1) })
      await en.wait((m) => hasTopics(m, [fake(1)]))
      f.lateFrames = framesOf(en.messages, fake(1))
      await h.call('pageThrow', { topic: fake(1), throws: true })
      await change(1, 1)
      await change(0, 2)
      await en.wait(sent(fake(0), 2))
      await quiet()
      f.throwing = { thrower: framesOf(en.messages, fake(1)), other: framesOf(en.messages, fake(0)) }
      f.zhAtOpen = await withWire(h, LANG.zh, async (zh) => { await zh.wait((m) => hasTopics(m, TOPICS.open)); await quiet(); return [...zh.messages] })
      await h.call('pageThrow', { topic: fake(1), throws: false })
      await h.call('pageDispose', { topic: fake(0) })
      const before = framesOf(en.messages, fake(0))
      await change(0, 3)
      await change(1, 2)
      // The survivor's new frame is the barrier: a silent carrier must not pass for "nothing more sent".
      const survived = Boolean(await en.wait(sent(fake(1), 2)))
      await quiet()
      f.afterDispose = { survived, before, after: framesOf(en.messages, fake(0)) }
    })
  }

  rows() {
    this.test('CONN-SYS-UC-01', 'open', `GET ${CARRIER.path}?lang&tz → 200 text/event-stream; at open exactly one {topic, frame} message per registered topic (asks, strip, the taskboard topic and the fake one)`, async () => {
      const f = await this.read('wireStatus', 'atOpen')
      assert.equal(f.wireStatus.status, 200)
      assert.match(String(f.wireStatus.type), /^text\/event-stream/)
      for (const m of f.atOpen) assert.deepEqual(Object.keys(m ?? {}).sort(), [...TOPIC.wireKeys], 'not {topic, frame}: ' + show(m))
      assert.deepEqual(f.atOpen.map((m) => m.topic).sort(), [...TOPICS.open], 'not one message per topic')
    })
    this.test('CONN-SYS-EP-05', 'built-in frames', 'asks frame is {managerSessionId: the manager, cards: [...]}; strip frame carries on and mainIcon, no brandStyle', async () => {
      const f = await this.read('atOpen', 'manager')
      const asks = frameOf(f.atOpen, TOPIC.asks)
      const strip = frameOf(f.atOpen, TOPIC.strip)
      assert.equal(asks?.managerSessionId, f.manager)
      assert.ok(Array.isArray(asks?.cards), show(asks))
      assert.equal(typeof strip?.on, 'boolean', show(strip))
      assert.ok(Object.hasOwn(strip ?? {}, 'mainIcon'), 'no mainIcon in the strip frame')
      assert.equal(Object.hasOwn(strip, 'brandStyle'), false, 'the retired brandStyle in the strip frame')
    })
    this.test('CONN-SYS-EP-06', 'frame(url)', "a provider is asked frame(url) with the carrier's request URL: its path and the lang and tz it was opened with", async () => {
      const f = await this.read('urls')
      assert.ok(f.urls.length > 0, 'frame(url) was never called')
      const url = new URL(f.urls[0])
      assert.equal(url.pathname, CARRIER.path)
      assert.equal(url.searchParams.get(CARRIER.langParam), LANG.en)
      assert.equal(url.searchParams.get(CARRIER.tzParam), zone)
    })
    this.test('CONN-SYS-EP-07', 'strip in the language', "the strip frame is drawn in the carrier's language: the zh carrier's strip frame differs from the en one", async () => {
      const f = await this.read('atOpen', 'zhAtOpen')
      const en = frameOf(f.atOpen, TOPIC.strip)
      const zh = frameOf(f.zhAtOpen, TOPIC.strip)
      assert.ok(en && zh, 'a strip frame is missing')
      assert.notDeepEqual(zh, en)
    })
    this.test('CONN-SYS-ST-01', 'change, no repeat', 'onChange with a new value → one message with it; onChange with the same value (told twice) → no message', async () => {
      assert.deepEqual((await this.read('afterChange')).afterChange, [fakeFrame(0), fakeFrame(0, 1)])
    })
    this.test('CONN-SYS-ST-02', 'registered while open', 'a topic registered while the carrier is open is sent to it at once', async () => {
      const f = await this.read('late', 'lateFrames')
      assert.equal(f.late.ok, true)
      assert.deepEqual(f.lateFrames, [fakeFrame(1)])
    })
    this.test('CONN-SYS-ST-03', 'a throwing provider', "a provider whose frame() throws: that topic is skipped, another topic's change still arrives; a carrier opened meanwhile still sends the other topics", async () => {
      const f = await this.read('throwing', 'zhAtOpen')
      assert.deepEqual(f.throwing.thrower, [fakeFrame(1)], 'the throwing topic sent something')
      // The whole sequence after the n=2 barrier: also the barrier ST-01's "no repeat" lacks on its own.
      assert.deepEqual(f.throwing.other, [fakeFrame(0), fakeFrame(0, 1), fakeFrame(0, 2)], 'the other topic stopped or repeated')
      assert.ok(hasTopics(f.zhAtOpen, TOPICS.open), show(f.zhAtOpen.map((m) => m.topic)))
      assert.equal(hasTopics(f.zhAtOpen, [fake(1)]), false, 'the throwing topic was sent at open')
    })
    this.test('CONN-SYS-ST-04', 'disposed topic', 'after its dispose a topic sends nothing more, while another still does', async () => {
      const f = await this.read('afterDispose')
      assert.equal(f.afterDispose.survived, true, 'the surviving topic sent no new frame: ' + show(f.afterDispose))
      assert.deepEqual(f.afterDispose.after, f.afterDispose.before, 'the disposed topic sent after its dispose')
    })
  }
}
