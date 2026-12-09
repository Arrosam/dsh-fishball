/**
 * A whole-number setting of one group (`{defaults, bounds}`, e.g. NOTICE_JOURNAL, HISTORY_SIZE) read at its user's
 * boundary. DSH saves a volatile setting without the row's schema (its settings service checks only that the path is
 * volatile), so a reader checks the stored value again with the rule the schema applies: a safe integer at or above
 * its bound, else the default.
 */
export const wholeSetting = (raw, key, { defaults, bounds }) => (Number.isSafeInteger(raw?.[key]) && raw[key] >= bounds[key] ? raw[key] : defaults[key])
