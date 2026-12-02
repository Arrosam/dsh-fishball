import { LIMITS, validTime } from './config-values.js'

const QUIET = Object.freeze({ enabled: false, from: '22:00', to: '07:00' })
export const EXTRA_FIELDS = Object.freeze(['digestEnabled', 'quietHours', 'alwaysWakeSenders'])
const QUIET_FIELDS = Object.keys(QUIET)
const ADDRESS = /^[^@\s<>\p{Cc}\p{Cf}]+@[^@\s<>\p{Cc}\p{Cf}]+$/u
export const recordWith = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

export function settingsFields(saved, config) {
  return {
    digestEnabled: saved?.digestEnabled ?? Boolean(config?.user && config?.credentialRef && config?.timeZone),
    quietHours: saved?.quietHours ?? QUIET,
    alwaysWakeSenders: saved?.alwaysWakeSenders ?? [],
  }
}

export function validSettingsFields({ digestEnabled, quietHours, alwaysWakeSenders, timeZone }) {
  return typeof digestEnabled === 'boolean' && (!digestEnabled || !!timeZone) &&
    recordWith(quietHours, QUIET_FIELDS) && typeof quietHours.enabled === 'boolean' &&
    [quietHours.from, quietHours.to].every(value => typeof value === 'string' && validTime.test(value)) &&
    (!quietHours.enabled || !!timeZone && quietHours.from !== quietHours.to) &&
    Array.isArray(alwaysWakeSenders) && alwaysWakeSenders.every(value =>
      typeof value === 'string' && Buffer.byteLength(value) <= LIMITS.senderBytes && ADDRESS.test(value))
}
