import { SETTINGS, hasBinding, normalizeConfig, plainText } from './config-values.js'

const ROUTE_KEYS = Object.freeze(['provider', 'model'])
/** The owner settings record, exactly as the page saves it. */
export const SETTING_KEYS = Object.freeze(['revision', 'enabled', 'route', 'modelTimeoutSeconds', 'pollIntervalSeconds', 'digestTime', 'timeZone',
  'digestEnabled'])
export const recordWith = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

/** Saved ▸ plugin config ▸ default. A store migrated from v1 has no saved timeout. */
export const modelTimeoutSeconds = (saved, config) => saved?.modelTimeoutSeconds ?? config?.modelTimeoutSeconds ?? SETTINGS.modelTimeoutSeconds

export function settingsFields(saved, config) {
  return { digestEnabled: saved?.digestEnabled ?? (hasBinding(config) && Boolean((saved ?? config)?.timeZone)) }
}

/** One check of the owner settings, shared by the Save route and the store reader. Switching on needs a model; the digest needs a zone. */
export function validSettingsFields({ enabled, route, modelTimeoutSeconds, pollIntervalSeconds, digestTime, timeZone, digestEnabled }) {
  if (typeof enabled !== 'boolean' || typeof digestEnabled !== 'boolean' || (digestEnabled && !timeZone) || (enabled && !route) ||
      !(route === null || recordWith(route, ROUTE_KEYS) && ROUTE_KEYS.every(key => plainText(route[key])))) return false
  try { normalizeConfig({ pollIntervalSeconds, digestTime, modelTimeoutSeconds, timeZone: timeZone === null ? undefined : timeZone }); return true }
  catch { return false }
}
