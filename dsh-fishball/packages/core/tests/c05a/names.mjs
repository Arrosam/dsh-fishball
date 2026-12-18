/**
 * C05a names (copy ownership across main Clear; split task C05a): data only, shared by
 * ../c05a-copy-ownership-system.test.mjs and ./world.mjs. Product words are C05's (record type, native id prefix,
 * source kind, owner routes/results) through ./c05/names.mjs; the rest is fixture data and harness timing.
 */
import { C05 } from '../c05/names.mjs'
export const C05A = Object.freeze({
  base: C05,
  /** The well-known symbol of the test service shim (see ./wrappers/service.mjs). */
  symbols: Object.freeze({ service: 'fbtest.c05a.service' }),
  /** Harness timing only, never an oracle. */
  budget: Object.freeze({ writeMs: 5_000, quietMs: 2_500, turnMs: 60_000, frameMs: 10_000, pollMs: 100, testMs: 300_000 }),
})