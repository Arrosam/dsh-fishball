/** Durable source metadata for notices admitted via Fishball's manager. */
export const PLUGIN_NOTICE_SOURCE = Object.freeze({ kind: 'fishball-notice', form: 'plugin' })

export function isPluginNoticeFrom(message, pluginId) {
  const source = message?.source
  return source?.kind === PLUGIN_NOTICE_SOURCE.kind && source.form === PLUGIN_NOTICE_SOURCE.form
    && source.pluginId === pluginId
}
