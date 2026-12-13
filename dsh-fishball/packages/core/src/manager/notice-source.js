import { WAKE_SOURCE, decodeWakeSource } from 'fishball-shared/wake-source'

/**
 * Durable source metadata of a plugin notice admitted via Fishball's manager before the wake queue
 * (and of mail's own hand-off until card L converts it). Its words are fishball-shared/wake-source's
 * `WAKE_SOURCE.legacy`, the one record of them, so the decoder and this writer cannot drift.
 */
export const PLUGIN_NOTICE_SOURCE = Object.freeze({ kind: WAKE_SOURCE.legacy.notice, form: WAKE_SOURCE.legacy.noticeForm })

/** Whether `message` is exactly one legacy plugin notice of `pluginId` (its outer source only). */
export function isPluginNoticeFrom(message, pluginId) {
  const source = message?.source
  return source?.kind === PLUGIN_NOTICE_SOURCE.kind && source.form === PLUGIN_NOTICE_SOURCE.form
    && source.pluginId === pluginId
}

/**
 * Whether `message` carries anything from `pluginId`: a legacy notice of it, or a member of a
 * composite `fishball-wake` message whose producer it is (PLAN "Message classification": decode the
 * trusted members, not just the outer kind). For readers of mixed history, such as mail exposure.
 */
export const carriesNoticeFrom = (message, pluginId) => decodeWakeSource(message).some((item) => item.source === pluginId)
