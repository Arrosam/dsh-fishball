/**
 * The board's caps as the owner's settings: the table config.js turns into the row's Config, and the
 * reader of their current values. Kept apart from config.js so the store needs no schema library.
 * `field`: the config key; `defaultValue` also answers a host that passes no parsed config (a direct apply).
 */
export const LIMIT_SETTINGS = Object.freeze({
  openTasks: Object.freeze({
    field: 'maxOpenTasks', defaultValue: 500, min: 1,
    description: 'Most open (not done or dropped) tasks on the board; adding past it is refused.',
  }),
  closedTasks: Object.freeze({
    field: 'maxClosedTasks', defaultValue: 500, min: 1,
    description: 'Most done or dropped tasks kept; past it the oldest closed tasks nothing still references are removed.',
  }),
  watchHooks: Object.freeze({
    field: 'maxWatchHooks', defaultValue: 500, min: 1,
    description: 'Most saved watch hooks; past it the oldest hooks no task uses are removed, else a new hook is refused.',
  }),
})

/** A volatile field's current value; a plain value is accepted too. */
export const settingValue = (field) => (typeof field?.get === 'function' ? field.get() : field)

/**
 * The caps now, keyed as LIMIT_SETTINGS (`{openTasks, closedTasks, watchHooks}`); an unset or
 * malformed value reads as its default, so the board is never left uncapped.
 */
export function boardLimits(config) {
  return Object.freeze(Object.fromEntries(Object.entries(LIMIT_SETTINGS).map(([key, { field, defaultValue, min }]) => {
    const value = settingValue(config?.[field])
    return [key, Number.isSafeInteger(value) && value >= min ? value : defaultValue]
  })))
}

/** The caps with no settings given: the one default every seam falls back to. */
export const DEFAULT_LIMITS = boardLimits()
export const defaultLimits = () => DEFAULT_LIMITS
