/**
 * Whether two JSON-shaped values serialise alike (key order included): the "same plan / same
 * service / same list again" check of state owners that skip a change equal to the current one.
 */
export const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)
