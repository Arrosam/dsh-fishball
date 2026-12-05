/**
 * The package's one SDK peer for the suites that load Config (src/config.js): the runner gives this
 * package no DSH profile (it is a plain package), so a module resolve hook maps
 * '@deepseek-ai/schemastery' to the installed DSH's real schemastery (fishball-test-helpers'
 * SDK-optional discovery), so Config parsing is the real one. Only when no DSH is installed does it map
 * to an inert double; parsing cases then skip (SDK.real false). Import this module before any package
 * module that reaches Config, and import those dynamically after it: static imports are resolved before
 * the hook is registered.
 */
import { register } from 'node:module'
import { optionalDshUrl } from 'fishball-test-helpers/sdk-location'

const PEER = Object.freeze({ specifier: '@deepseek-ai/schemastery', dshName: 'schemastery' })
/** Every property and call of the double is the double; 'then' is absent so it is never a thenable. */
const DOUBLE_SOURCE = 'const chain = new Proxy(function () {}, { get: (t, key) => key === "then" ? undefined : chain, apply: () => chain });'
  + 'export default chain'

const realPeer = optionalDshUrl(PEER.dshName)
/** real: the peer is the installed DSH's schemastery (parsing can be verified); skip: a case's skip option without one. */
export const SDK = Object.freeze({ real: realPeer !== undefined, skip: realPeer ? false : 'no installed DSH' })

const dataModule = (source) => 'data:text/javascript,' + encodeURIComponent(source)
register(dataModule('let modules; export function initialize(data) { modules = data }'
  + 'export function resolve(name, context, next) {'
  + 'return Object.hasOwn(modules, name) ? { url: modules[name], shortCircuit: true } : next(name, context) }'),
{ parentURL: import.meta.url, data: { [PEER.specifier]: realPeer ?? dataModule(DOUBLE_SOURCE) } })
