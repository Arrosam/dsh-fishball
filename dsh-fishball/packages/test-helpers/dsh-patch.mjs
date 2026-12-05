/** dsh-test-support's DshPatchHelper bound to the current DSH (./dsh); subclass it as before to add Context services. */
import { DshPatchHelper as UnboundPatchHelper } from 'dsh-test-support/dsh-patch'
import { dshPackageDir, importDsh } from './dsh.mjs'

export { DSH_PATCH } from 'dsh-test-support/dsh-patch'

export class DshPatchHelper extends UnboundPatchHelper {
  dshModule(name) { return importDsh(name) }
  dshPackageDir(name) { return dshPackageDir(name) }
}
