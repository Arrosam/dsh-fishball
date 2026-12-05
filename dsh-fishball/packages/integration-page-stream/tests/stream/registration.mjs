/**
 * R3: core's Host registration `fishballInstance.page.register(topic, provider)` (CONN-SYS-EP-01…04).
 * EP over the topic and provider arguments; names new / taken (built-ins included).
 */
import assert from 'node:assert/strict'
import { TOPIC, TOPICS, fakeFrame } from '../constants.mjs'
import { show } from '../support/wire.mjs'
import { StreamArea } from './area.mjs'

/** `{label: await call(value)}` over `[label, value]` pairs, called in order. */
async function each(pairs, call) {
  const answers = {}
  for (const [label, value] of pairs) answers[label] = await call(value)
  return answers
}
const assertTypeErrors = (answers) => { for (const [label, answer] of Object.entries(answers)) assert.equal(answer?.name, TOPIC.typeError, label + ': ' + show(answer)) }

export class RegistrationArea extends StreamArea {
  constructor() { super('registration') }

  async collect(h, f) {
    f.face = await h.call('pageFace')
    f.badTopics = await each(TOPIC.badTopics, (topic) => h.call('pageRegisterRaw', { topic, provider: TOPIC.validProvider }))
    f.badProviders = await each(TOPIC.badProviders.map((shape) => [shape, shape]), (shape) => h.call('pageRegisterRaw', { topic: TOPIC.fake('bad-' + shape), provider: shape }))
    f.first = await h.call('pageRegister', { topic: TOPIC.fake(0), value: fakeFrame(0) })
    f.duplicate = await h.call('pageRegister', { topic: TOPIC.fake(0), value: fakeFrame(0, 1) })
    f.builtinDuplicate = await each(TOPICS.builtIn.map((name) => [name, name]), (topic) => h.call('pageRegister', { topic, value: null }))
  }

  rows() {
    this.test('CONN-SYS-EP-01', 'face', `ctx.get('${TOPIC.service}') is apiVersion ${TOPIC.apiVersion} with page.register a function; register answers a dispose function`, async () => {
      const f = await this.read('face', 'first')
      assert.deepEqual(f.face, { apiVersion: TOPIC.apiVersion, register: 'function' })
      assert.deepEqual(f.first, { ok: true, dispose: 'function' })
    })
    this.test('CONN-SYS-EP-02', 'topics', `a topic that is ${TOPIC.badTopics.map(([label]) => label).join(', ')} → TypeError`, async () => {
      assertTypeErrors((await this.read('badTopics')).badTopics)
    })
    this.test('CONN-SYS-EP-03', 'providers', `a provider that is ${TOPIC.badProviders.join(', ')} (not {frame(url), onChange(fn)}) → TypeError`, async () => {
      assertTypeErrors((await this.read('badProviders')).badProviders)
    })
    this.test('CONN-SYS-EP-04', 'duplicate', 'registering a topic name already registered throws (a fake topic twice, and each built-in name, including the taskboard topic)', async () => {
      const f = await this.read('duplicate', 'builtinDuplicate')
      assert.equal(f.duplicate.ok, false, show(f.duplicate))
      for (const [name, answer] of Object.entries(f.builtinDuplicate)) assert.equal(answer.ok, false, name + ': ' + show(answer))
    })
  }
}
