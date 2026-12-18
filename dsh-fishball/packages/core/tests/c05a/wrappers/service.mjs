/**
 * C05a test loader shim: in a booted core the only path to the real S06 owner Clear is the private owner
 * reset (service.clearSession) that the main row keeps in its closure; fishballInstance.manager.clearSession()
 * always rejects (public reset cannot invoke it), and no HTTP/page surface exposes it. This shim is therefore
 * the necessary test seam: it redirects only the main row's existing import of ../manager/service.js and
 * keeps the returned service on a well-known symbol so the world extension can call the real clearSession.
 * Every export and all behavior are the real module's; a miss is reported by c05aClear as an explicit error.
 */
import * as real from '../../../src/manager/service.js'
export * from '../../../src/manager/service.js'
export function createManagerService(...args) {
  const service = real.createManagerService(...args)
  globalThis[Symbol.for('fbtest.c05a.service')] = service
  return service
}