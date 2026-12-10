/**
 * Binds the zero-config pairing cases to the relayed modules (zcp-constants.mjs ZCP_SUBJECT), each bound to the
 * SDK under test as subject.mjs binds the M3 modules. Nothing else of src/phone/ is read.
 */
import { bound } from './subject.mjs'
import { ZCP_SUBJECT } from './zcp-constants.mjs'

/** The module `key` of ZCP_SUBJECT bound to `sdk`, its relayed exports required. */
export const zcp = (sdk, key) => bound(sdk, ZCP_SUBJECT[key].file, ZCP_SUBJECT[key].names)

/** `qrcode` (the QR drawer, a pinned dependency) resolves in this checkout, or the reason it does not. */
export async function qrcodeMissing() {
  try { await import('qrcode'); return undefined } catch (error) { return 'the qrcode package is not installed in this checkout (' + (error?.code ?? error?.message) + '): a known environment gap' }
}
