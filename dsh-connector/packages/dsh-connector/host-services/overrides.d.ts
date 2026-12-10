/**
 * `dshConnectorToolOverrides` v2: name shadowing (the owner, 2026-12-10: a plugin tool registered
 * under a built-in tool's name hides every other tool of that name, the built-in included; only
 * the last registered is exposed). Provided by dsh-connector (src/overrides over the contribution
 * registry). Types only; the rules are docs/design/override-name-shadowing/ARCH.md at the
 * repository root.
 *
 * v1 (wrap / replace / stages around a built-in's body) is gone: a consumer uses this service only
 * when `apiVersion === 2` and treats any other value as the service being absent.
 */
import type { Dispose } from './index.js'
import type { ContributedTool, RegisterRefusal } from '../tools/index.js'

/** K2's registration refusals: a shadow is refused as a contributed tool is. */
export type ShadowRefusalCode = RegisterRefusal

export interface DshConnectorToolOverrides {
  readonly apiVersion: 2
  /**
   * Registers `definition` under its bare name, which must be a built-in (K1 core) tool's name
   * other than `pair` (any other name is `tool-invalid`). Of all tools registered under one name
   * only the newest live one is exposed (`tools/list` in the built-in's slot, `tools/call` by that
   * name); the others, the built-in included, are not. When it leaves (dispose, unload, reload,
   * quarantine) the next newest, else the built-in, is exposed again. One live registration per
   * plugin and name (`tool-exists`). It ends with the disposer, the fiber that registered it, or
   * the connector.
   *
   * Its calls run the contributed-tool pipeline (K2 limits and quarantine, shared with the
   * plugin's K2 tools) with these differences: no argument-bytes cap (a declared
   * `limits.argumentBytes` is ignored), and the built-in's payload rules are not applied (a
   * stand-in calling `dshConnectorSessions.start` gets them there); an input refusal carries the
   * built-in's advice; K1's refusal codes are answered as they are; a withdrawal lets running calls
   * finish; a timeout answers `contributor-failed` and counts as a failure at once, while the call
   * keeps its in-flight slot until `execute` settles (a `queue-full` refused while every slot is
   * held by such calls counts too), so a hung tool is quarantined and the built-in comes back.
   * The connector does not check that the tool stays compatible with the built-in it shadows.
   * @throws an error whose `code` is a ShadowRefusalCode
   */
  register(definition: ContributedTool): Dispose
}
