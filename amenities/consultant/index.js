import { followInstance, reportCoreMissing } from 'fishball-shared/instance-follower'
import { readModel } from './src/config.js'
import { HOST, ID, SUBAGENT } from './src/constants.js'
import { createConsultant } from './src/consultant.js'
import { mountTools } from './src/host.js'

export { Config } from './src/config.js'
export const name = ID

export function apply(ctx, config) {
  // Looked up per ask, never injected: a DSH without the subagent service still loads this row,
  // and consultant_ask then answers UNAVAILABLE instead of the row failing to start.
  const consultant = createConsultant({ getModel: () => readModel(config), getSubagents: () => ctx.get(SUBAGENT.service), logger: ctx.logger(ID) })
  const binding = followInstance(ctx, HOST, (instance) => instance.manager.registerSetup(ID, (agentCtx) => mountTools(agentCtx, consultant)))
  reportCoreMissing(ctx, HOST, binding, () => ctx.logger(ID).warn('No compatible Fishball core: consultant manager tools were not registered.'))
}
