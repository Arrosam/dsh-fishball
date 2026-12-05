import { hasBinding } from './config-values.js'

const QUIET = Object.freeze({ enabled: false, from: '22:00', to: '07:00' })
export const EXTRA_FIELDS = Object.freeze(['digestEnabled', 'quietHours', 'alwaysWakeSenders'])
const QUIET_FIELDS = Object.keys(QUIET)
export const recordWith = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

export function settingsFields(saved, config) {
  return {
    digestEnabled: saved?.digestEnabled ?? (hasBinding(config) && Boolean((saved ?? config)?.timeZone)),
    quietHours: QUIET,
    alwaysWakeSenders: [],
  }
}

export function validSettingsFields({ digestEnabled, quietHours, alwaysWakeSenders, timeZone }) {
  // Do not accept a setting that the live wake admission path cannot enforce.
  return typeof digestEnabled === 'boolean' && (!digestEnabled || !!timeZone) &&
    recordWith(quietHours, QUIET_FIELDS) && QUIET_FIELDS.every(key => quietHours[key] === QUIET[key]) &&
    Array.isArray(alwaysWakeSenders) && alwaysWakeSenders.length === 0
}
