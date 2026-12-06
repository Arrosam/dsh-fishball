import { SETTINGS, hasBinding, normalizeConfig, plainText } from './config-values.js'

const QUIET = Object.freeze({ enabled: false, from: '22:00', to: '07:00' })
const QUIET_FIELDS = Object.keys(QUIET)
const ROUTE_KEYS = Object.freeze(['provider', 'model'])
/** The owner settings record, exactly as the page saves it. */
export const SETTING_KEYS = Object.freeze(['revision', 'enabled', 'route', 'modelTimeoutSeconds', 'pollIntervalSeconds', 'digestTime', 'timeZone',
  'digestEnabled', 'quietHours', 'alwaysWakeSenders'])
export const recordWith = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

/** Saved ▸ plugin config ▸ default. A store migrated from v1 has no saved timeout. */
export const modelTimeoutSeconds = (saved, config) => saved?.modelTimeoutSeconds ?? config?.modelTimeoutSeconds ?? SETTINGS.modelTimeoutSeconds

export function settingsFields(saved, config) {
  return {
    digestEnabled: saved?.digestEnabled ?? (hasBinding(config) && Boolean((saved ?? config)?.timeZone)),
    quietHours: QUIET,
    alwaysWakeSenders: [],
  }
}

/** One check of the owner settings, shared by the Save route and the store reader. Switching on needs a model; the digest needs a zone. */
export function validSettingsFields({ enabled, route, modelTimeoutSeconds, pollIntervalSeconds, digestTime, timeZone, digestEnabled, quietHours, alwaysWakeSenders }) {
  if (typeof enabled !== 'boolean' || typeof digestEnabled !== 'boolean' || (digestEnabled && !timeZone) || (enabled && !route) ||
      !(route === null || recordWith(route, ROUTE_KEYS) && ROUTE_KEYS.every(key => plainText(route[key]))) ||
      // Do not accept a setting that the wake admission path cannot enforce.
      !(quietHours === undefined || recordWith(quietHours, QUIET_FIELDS) && QUIET_FIELDS.every(key => quietHours[key] === QUIET[key])) ||
      !(alwaysWakeSenders === undefined || Array.isArray(alwaysWakeSenders) && alwaysWakeSenders.length === 0)) return false
  try { normalizeConfig({ pollIntervalSeconds, digestTime, modelTimeoutSeconds, timeZone: timeZone === null ? undefined : timeZone }); return true }
  catch { return false }
}
