/**
 * The carrier read from Node with the owner's cookie (fishball-test-helpers JsonSseProbe: a read failure
 * other than its own close fails `wait`), always closed by its scope, and the message views the stream
 * rows compare. Topic filtering and the carrier URL are this suite's; parsing is the shared probe's.
 */
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { sleep } from 'fishball-test-helpers/wait'
import { BUDGET, CARRIER, LANG } from '../constants.mjs'

export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
export const show = (v) => JSON.stringify(v)
/** The bounded quiet window of negative and duplicate assertions: a late or extra message lands first. */
export const quiet = () => sleep(BUDGET.quietMs)
export const of = (messages, topic) => messages.filter((m) => m?.topic === topic)
export const framesOf = (messages, topic) => of(messages, topic).map((m) => m.frame)
export const frameOf = (messages, topic) => framesOf(messages, topic)[0]
export const topicsOf = (messages) => [...new Set(messages.map((m) => m?.topic))].sort()
export const hasTopics = (messages, wanted) => wanted.every((topic) => of(messages, topic).length > 0)

/** `fn(wire)` on a carrier opened in `lang` and the local zone; the carrier is closed even when `fn` throws. */
export async function withWire(h, lang, fn) {
  const wire = await JsonSseProbe.world(h, CARRIER.path + '?' + new URLSearchParams({ [CARRIER.langParam]: lang, [CARRIER.tzParam]: zone }))
  try { return await fn(wire) } finally { await wire.close() }
}

/** `{status, type, messages}` of a carrier at open: once the `want` topics arrived, plus the quiet window. */
export const atOpen = (h, want, lang = LANG.en) => withWire(h, lang, async (wire) => {
  await wire.wait((m) => hasTopics(m, want))
  await quiet()
  return { status: wire.status, type: wire.type, messages: [...wire.messages] }
})
