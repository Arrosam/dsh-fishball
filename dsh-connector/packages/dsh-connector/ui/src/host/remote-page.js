/**
 * The `remotePageUrl` setting read once per row activation (constants.js REMOTE_PAGE). Pure: the
 * caller logs an invalid value, so the value itself never reaches a log line.
 */
import { REMOTE_PAGE } from './constants.js'

/**
 * @param value - the row config's `remotePageUrl`.
 * @returns the normalised href; null when unset or empty; undefined when set but not usable.
 */
export function parseRemotePageUrl(value) {
  if (value === undefined || value === null || value === '') return null
  const url = typeof value === 'string' ? URL.parse(value) : null
  return url && REMOTE_PAGE.protocols.includes(url.protocol) && !url.username && !url.password ? url.href : undefined
}
