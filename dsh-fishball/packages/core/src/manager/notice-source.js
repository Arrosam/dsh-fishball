import { WAKE_SOURCE } from 'fishball-shared/wake-source'

/**
 * Durable source metadata of a plugin notice admitted via Fishball's manager before the wake queue.
 * Its words are fishball-shared/wake-source's `WAKE_SOURCE.legacy`, the one record of them, so the
 * decoder and this writer cannot drift.
 */
export const PLUGIN_NOTICE_SOURCE = Object.freeze({ kind: WAKE_SOURCE.legacy.notice, form: WAKE_SOURCE.legacy.noticeForm })

/** Whether `message` is exactly one legacy plugin notice of `pluginId` (its outer source only). */
export function isPluginNoticeFrom(message, pluginId) {
  const source = message?.source
  return source?.kind === PLUGIN_NOTICE_SOURCE.kind && source.form === PLUGIN_NOTICE_SOURCE.form
    && source.pluginId === pluginId
}
