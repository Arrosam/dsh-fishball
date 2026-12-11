/**
 * Fixture values shared by the phone cases. The fakes of the removed named-tunnel supervisor and phone module
 * (spawn, files, clock, tunnel port) went with them (token-first item 5, R5.2).
 */
import { randomBytes } from 'node:crypto'
import { TOKEN_VALUE } from './constants.mjs'

/** A generated-shape token value (`dsht_` + 32 random bytes). */
export const tokenValue = () => TOKEN_VALUE.generatedPrefix + randomBytes(TOKEN_VALUE.generatedBytes).toString('base64url')
